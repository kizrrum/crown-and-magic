// Ступень N2: режим наблюдателя (spectator).
// 1. rooms.listLiveRooms() и наблюдатели комнаты (без слота игрока).
// 2. Сокет-протокол: join_room { spectate: true }, отказы spectator_readonly, leave_spectate,
//    независимость от animationLock / reap, liveRooms в /api/stats и stats_update.
// 3. Статика клиента, разметка, стили, словари RU/EN и причина отказа.

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const PROJECT_ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(PROJECT_ROOT, 'public');
const SERVER_DIR = path.join(PROJECT_ROOT, 'server');

// Модуль комнат в этом же процессе: юнит-тесты списка идущих партий и зрителей.
const rooms = require('../server/rooms');

const WS_AVAILABLE = typeof WebSocket === 'function';
const DEFAULT_TIMEOUT_MS = 5000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
}
function readServer(name) {
  return fs.readFileSync(path.join(SERVER_DIR, name), 'utf8');
}

// ---------------------------------------------------------------------------
// 1. rooms.listLiveRooms() и наблюдатели (юнит-тесты, без сокетов)
// ---------------------------------------------------------------------------

describe('N2: rooms.listLiveRooms() — список идущих партий', () => {
  it('на старте список пуст', () => {
    assert.deepEqual(rooms.listLiveRooms(), []);
  });

  it('комната в ожидании второго игрока в список не попадает', () => {
    const first = rooms.joinRoom('cm-n2-wait', 'sock-n2-1', 'sess-n2-1');
    assert.equal(first.waiting, true);
    assert.equal(rooms.listRooms().length, 1, 'комната в памяти есть');
    assert.deepEqual(rooms.listLiveRooms(), [], 'но партия ещё не идёт');
  });

  it('идущая PvP-комната попадает в список с цветами, ходом и фазой', () => {
    rooms.joinRoom('cm-n2-pvp', 'sock-n2-2', 'sess-n2-2');
    const second = rooms.joinRoom('cm-n2-pvp', 'sock-n2-3', 'sess-n2-3');
    assert.equal(second.waiting, false);
    assert.deepEqual(rooms.listLiveRooms(), [
      {
        roomId: 'cm-n2-pvp',
        vsAi: false,
        colors: { p1: 'blue', p2: 'red' },
        turnNumber: 1,
        phase: 'adventure',
      },
    ]);
  });

  it('цвета берутся из state, turnNumber и phase отражают партию (с фолбэком хода)', () => {
    const room = rooms.getRoom('cm-n2-pvp');
    room.state.players[0].color = 'green';
    room.state.turnNumber = 7;
    room.state.phase = 'battle';
    const [entry] = rooms.listLiveRooms();
    assert.equal(entry.colors.p1, 'green');
    assert.equal(entry.turnNumber, 7);
    assert.equal(entry.phase, 'battle');

    room.state.turnNumber = 'oops';
    room.state.phase = 'adventure';
    assert.equal(rooms.listLiveRooms()[0].turnNumber, 1, 'нечисловой ход → фолбэк 1');
    assert.equal(rooms.listLiveRooms()[0].phase, 'adventure');
  });

  it('завершённая партия (phase === gameOver) в список не попадает', () => {
    const room = rooms.getRoom('cm-n2-pvp');
    room.state.phase = 'gameOver';
    assert.deepEqual(rooms.listLiveRooms(), []);
    room.state.phase = 'adventure';
    assert.equal(rooms.listLiveRooms().length, 1, 'вернули фазу — снова идёт');
  });

  it('комната «Против ИИ» помечена vsAi: true', () => {
    const ai = rooms.joinRoom('cm-n2-ai', 'sock-n2-4', 'sess-n2-4', { vsAi: true });
    assert.equal(ai.waiting, false);
    const entry = rooms.listLiveRooms().find((r) => r.roomId === 'cm-n2-ai');
    assert.deepEqual(entry, {
      roomId: 'cm-n2-ai',
      vsAi: true,
      colors: { p1: 'blue', p2: 'red' },
      turnNumber: 1,
      phase: 'adventure',
      // Ступень T2: у AI-комнаты в списке идущих партий есть сложность бота (по умолчанию easy).
      difficulty: 'easy',
    });
  });

  it('listRooms() и exportRooms() не изменились: зрителей в снапшоте нет', () => {
    const list = rooms.listRooms();
    assert.ok(list.length > 0);
    for (const entry of list) {
      assert.deepEqual(Object.keys(entry).sort(), ['players', 'roomId', 'started']);
    }
    for (const entry of rooms.exportRooms()) {
      assert.equal('spectators' in entry, false, 'зрители — runtime-поле, не снапшот');
    }
  });

  it('зритель не занимает слот игрока и не мешает входу второго игрока', () => {
    rooms.joinRoom('cm-n2-obs', 'sock-n2-o1', 'sess-n2-o1');
    const waitingRoom = rooms.getRoom('cm-n2-obs');
    assert.equal(waitingRoom.spectators, undefined, 'Set зрителей ленивый');

    assert.equal(rooms.addSpectator('cm-n2-obs', 'sock-n2-spec'), true);
    assert.equal(rooms.addSpectator('cm-n2-missing', 'sock-n2-spec'), false);
    assert.equal(rooms.addSpectator('cm-n2-obs', ''), false);
    assert.equal(rooms.isSpectator('cm-n2-obs', 'sock-n2-spec'), true);
    assert.equal(rooms.isSpectator('cm-n2-obs', 'sock-n2-o1'), false);
    assert.equal(rooms.isSpectator('cm-n2-missing', 'sock-n2-spec'), false);
    assert.equal(waitingRoom.players.length, 1, 'зритель не в room.players');

    const second = rooms.joinRoom('cm-n2-obs', 'sock-n2-o2', 'sess-n2-o2');
    assert.equal(second.playerId, 'p2', 'слот p2 всё ещё свободен');
    assert.equal(second.waiting, false);
    assert.equal(waitingRoom.players.length, 2);
  });

  it('отключение зрителя не считается отключением игрока; removeSpectator чистит список', () => {
    assert.equal(rooms.markDisconnected('sock-n2-spec'), null, 'markDisconnected зрителя не видит');
    assert.equal(rooms.removeSpectator('sock-n2-spec'), 'cm-n2-obs');
    assert.equal(rooms.removeSpectator('sock-n2-spec'), null, 'повторно — нечего убирать');
    assert.equal(rooms.removeSpectator(''), null);
    assert.equal(rooms.isSpectator('cm-n2-obs', 'sock-n2-spec'), false);
    assert.equal(rooms.getRoom('cm-n2-obs').players.length, 2, 'слоты игроков не тронуты');
  });
});

// ---------------------------------------------------------------------------
// 2. Сокет-обвязка (как в test/stats.test.js: дочерний сервер на PORT=0)
// ---------------------------------------------------------------------------

const LAUNCHER = `
const http = require('http');
const originalListen = http.Server.prototype.listen;
http.Server.prototype.listen = function (...args) {
  this.once('listening', () => process.stdout.write('TBS_PORT=' + this.address().port + '\\n'));
  return originalListen.apply(this, args);
};
require('./server/server.js');
`;

function startServer(env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', LAUNCHER], {
      cwd: PROJECT_ROOT,
      env: {
        ...process.env,
        PORT: '0',
        SNAPSHOT_DISABLED: '1',
        GRACE_MS: '60000',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer = null;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        child.kill();
      } catch (err2) {
        /* ignore */
      }
      reject(err);
    };

    timer = setTimeout(
      () => fail(new Error(`сервер не стартовал за 15 c\nstdout:\n${stdout}\nstderr:\n${stderr}`)),
      15000
    );

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      if (settled) return;
      const match = /TBS_PORT=(\d+)/.exec(stdout);
      if (!match) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        child,
        port: Number(match[1]),
        getLogs: () => stdout,
        stop: () =>
          new Promise((done) => {
            if (child.exitCode !== null) {
              done();
              return;
            }
            child.once('exit', () => done());
            child.kill();
            // страховка: не даём зависнуть, если процесс не завершился за 2 с
            setTimeout(() => {
              try {
                child.kill('SIGKILL');
              } catch (err) {
                /* ignore */
              }
              done();
            }, 2000).unref();
          }),
      });
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.once('exit', (code) => {
      fail(
        new Error(`сервер завершился до старта (code=${code})\nstdout:\n${stdout}\nstderr:\n${stderr}`)
      );
    });
  });
}

async function waitForHttp(port, timeoutMs = 5000) {
  const url = `http://127.0.0.1:${port}/`;
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
      lastError = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    await sleep(50);
  }
  throw new Error(`сервер не отвечает по ${url}: ${lastError && lastError.message}`);
}

async function getJson(url) {
  const res = await fetch(url);
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, body: JSON.parse(text) };
}

// Минимальный клиент Socket.IO v4 поверх встроенного WebSocket (Engine.IO v4, transport=ws).
class IoSocket {
  constructor(port, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    this.timeoutMs = timeoutMs;
    this.messages = [];
    this.waiters = [];
    this.closedByTest = false;

    this.ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`);
    this.ready = new Promise((resolve, reject) => {
      this._readyResolve = resolve;
      this._readyReject = reject;
    });
    this.ready.catch(() => {});

    this.ws.addEventListener('message', (event) => this._handle(String(event.data)));
    this.ws.addEventListener('error', () => this._failAll(new Error('websocket error')));
    this.ws.addEventListener('close', () => {
      if (!this.closedByTest) this._failAll(new Error('websocket закрыт сервером'));
    });
  }

  _handle(data) {
    if (data.startsWith('0')) {
      this.ws.send('40');
      return;
    }
    if (data === '2') {
      this.ws.send('3');
      return;
    }
    if (data.startsWith('40')) {
      this._readyResolve();
      return;
    }
    if (data.startsWith('42')) {
      const [event, payload] = JSON.parse(data.slice(2));
      this._dispatch(event, payload);
    }
  }

  _dispatch(event, payload) {
    const index = this.waiters.findIndex(
      (w) => w.events.includes(event) && (!w.filter || w.filter(payload))
    );
    if (index === -1) {
      this.messages.push({ event, payload });
      return;
    }
    const [waiter] = this.waiters.splice(index, 1);
    clearTimeout(waiter.timer);
    waiter.resolve({ event, payload });
  }

  _failAll(error) {
    this._readyReject(error);
    for (const waiter of this.waiters.splice(0, this.waiters.length)) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  }

  nextAny(events, { timeoutMs = this.timeoutMs, filter = null } = {}) {
    const list = Array.isArray(events) ? events : [events];
    const index = this.messages.findIndex(
      (m) => list.includes(m.event) && (!filter || filter(m.payload))
    );
    if (index !== -1) {
      return Promise.resolve(this.messages.splice(index, 1)[0]);
    }
    return new Promise((resolve, reject) => {
      const waiter = { events: list, filter, resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        const i = this.waiters.indexOf(waiter);
        if (i !== -1) this.waiters.splice(i, 1);
        reject(new Error(`timeout ${timeoutMs} мс: не пришло ${list.join(' | ')}`));
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }

  async next(event, options = {}) {
    const message = await this.nextAny([event], options);
    return message.payload;
  }

  hasEvent(event) {
    return this.messages.some((m) => m.event === event);
  }

  emit(event, payload) {
    this.ws.send(`42${JSON.stringify([event, payload])}`);
  }

  async join(roomId, sessionId) {
    const payload = sessionId === undefined ? { roomId } : { roomId, sessionId };
    this.emit('join_room', payload);
    return this.nextAny(['room_joined', 'action_rejected']);
  }

  action(roomId, action) {
    this.emit('action', { roomId, action });
  }

  battleAction(roomId, action) {
    this.emit('battle_action', { roomId, action });
  }

  animationComplete(roomId, actionId) {
    this.emit('animation_complete', { roomId, actionId });
  }

  close() {
    this.closedByTest = true;
    try {
      this.ws.close();
    } catch (err) {
      /* ignore */
    }
  }
}

async function connect(port) {
  const client = new IoSocket(port);
  await client.ready;
  return client;
}

// Два игрока в одной комнате: p1 (клиент a) и p2 (клиент b) + ожидание game_start.
// Стартовый stats_update (приходит каждому сокету на connect) сразу вычитывается.
async function joinTwoPlayers(port, roomId) {
  const sessionA = `sess-${roomId}-a`;
  const sessionB = `sess-${roomId}-b`;

  const a = await connect(port);
  const b = await connect(port);

  await a.next('stats_update');
  await b.next('stats_update');

  const joinedA = await a.join(roomId, sessionA);
  assert.equal(joinedA.event, 'room_joined');
  assert.equal(joinedA.payload.playerId, 'p1');
  assert.equal(joinedA.payload.waiting, true);

  const startA = a.next('game_start');
  const startB = b.next('game_start');
  const joinedB = await b.join(roomId, sessionB);
  assert.equal(joinedB.event, 'room_joined');
  assert.equal(joinedB.payload.playerId, 'p2');
  assert.equal(joinedB.payload.waiting, false);

  const [gameA, gameB] = await Promise.all([startA, startB]);
  assert.equal(gameA.state.roomId, roomId);
  assert.equal(gameB.state.roomId, roomId);

  return { a, b, sessionA, sessionB };
}

// Вход наблюдателем: room_joined { role: 'spectator' } + state_sync { state }.
async function joinSpectator(port, roomId) {
  const spectator = await connect(port);
  const initialStats = await spectator.next('stats_update');
  spectator.emit('join_room', { roomId, spectate: true });
  const joined = await spectator.nextAny(['room_joined', 'action_rejected']);
  assert.equal(joined.event, 'room_joined', 'ожидался room_joined наблюдателя');
  const sync = await spectator.next('state_sync');
  return { spectator, joined, sync, initialStats };
}

const LOCK_CLEAR_REASONS = ['unknown_action', 'not_your_turn', 'wrong_phase'];

async function waitLockClear(roomId, client, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    client.action(roomId, { type: '__lock_probe__' });
    const { reason } = await client.next('action_rejected');
    if (LOCK_CLEAR_REASONS.includes(reason)) return;
    if (reason !== 'animation_in_progress') {
      throw new Error(`неожиданная причина на пробном действии: ${reason}`);
    }
    if (Date.now() > deadline) {
      throw new Error('animationLock не снялся за отведённое время');
    }
    await sleep(20);
  }
}

// Действие карты от имени actor: ждём state_update/game_over у всех, при state_update — ack.
async function gameAction(roomId, clients, actor, action) {
  const waits = clients.map((c) => c.nextAny(['state_update', 'game_over']));
  actor.action(roomId, action);
  const results = await Promise.all(waits);
  const first = results[0];
  for (const r of results) assert.equal(r.event, first.event, 'событие должно прийти всем в комнате');

  if (first.event === 'state_update') {
    for (const client of clients) client.animationComplete(roomId, first.payload.actionId);
    await waitLockClear(roomId, clients[0]);
  }
  return first;
}

// Боевое действие от имени actor: battle_update → ack; state_update/game_over — как есть.
async function battleAction(roomId, clients, actor, action) {
  const waits = clients.map((c) => c.nextAny(['battle_update', 'state_update', 'game_over']));
  actor.battleAction(roomId, action);
  const results = await Promise.all(waits);
  const first = results[0];
  for (const r of results) assert.equal(r.event, first.event, 'событие должно прийти всем в комнате');

  if (first.event !== 'game_over') {
    for (const client of clients) client.animationComplete(roomId, first.payload.actionId);
    await waitLockClear(roomId, clients[0]);
  }
  return first;
}

// ---------------------------------------------------------------------------
// 3. Интеграция: наблюдатель по сокетам
// ---------------------------------------------------------------------------

describe(
  'N2: вход наблюдателем и liveRooms в /api/stats и stats_update',
  { skip: WS_AVAILABLE ? false : 'нужен глобальный WebSocket (Node 22+)' },
  () => {
    let server = null;
    let port = 0;
    const openClients = [];

    before(async () => {
      server = await startServer({ SNAPSHOT_DISABLED: '1' });
      port = server.port;
      assert.ok(port > 0 && port !== 3000, `ожидался эфемерный порт, получен ${port}`);
      await waitForHttp(port);
    });

    after(async () => {
      for (const client of openClients) client.close();
      if (server) await server.stop();
    });

    it('GET /api/stats: старые поля на месте, liveRooms пуст на старте', async () => {
      const res = await getJson(`http://127.0.0.1:${port}/api/stats`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.equal(res.body.activeRooms, 0);
      assert.deepEqual(res.body.liveRooms, []);
      for (const key of [
        'totalFinished',
        'pvpFinished',
        'aiHumanWins',
        'aiBotWins',
        'p1Wins',
        'p2Wins',
        'winsByColor',
        'totalTurns',
        'avgTurns',
      ]) {
        assert.ok(Object.prototype.hasOwnProperty.call(res.body, key), `поле ${key} сохранено`);
      }
    });

    it('вход наблюдателем: room_joined { role: spectator } + state_sync, liveRooms в stats_update', async () => {
      const roomId = 'cm-n2-s1';
      const { a, b } = await joinTwoPlayers(port, roomId);
      openClients.push(a, b);

      const { spectator, joined, sync, initialStats } = await joinSpectator(port, roomId);
      openClients.push(spectator);

      assert.deepEqual(joined.payload, {
        role: 'spectator',
        roomId,
        waiting: false,
        reconnected: false,
      });
      assert.equal(sync.state.roomId, roomId);
      assert.equal(sync.state.phase, 'adventure');
      assert.equal(sync.state.players.length, 2, 'в партии по-прежнему два игрока');

      const live = initialStats.liveRooms.find((r) => r.roomId === roomId);
      assert.deepEqual(live, {
        roomId,
        vsAi: false,
        colors: { p1: 'blue', p2: 'red' },
        turnNumber: 1,
        phase: 'adventure',
      });
    });

    it('регресс: join_room без spectate в идущую комнату — room_already_started; зрителей может быть много', async () => {
      const roomId = 'cm-n2-s1';
      const stranger = await connect(port);
      openClients.push(stranger);
      await stranger.next('stats_update');
      const rejected = await stranger.join(roomId, 'sess-n2-stranger');
      assert.deepEqual(rejected, {
        event: 'action_rejected',
        payload: { reason: 'room_already_started' },
      });

      const { spectator } = await joinSpectator(port, roomId);
      openClients.push(spectator);
    });

    it('зритель получает те же state_update и не задерживает animationLock', async () => {
      const roomId = 'cm-n2-s3';
      const { a, b } = await joinTwoPlayers(port, roomId);
      openClients.push(a, b);
      const { spectator } = await joinSpectator(port, roomId);
      openClients.push(spectator);

      const watchFirst = spectator.next('state_update');
      const playerA = a.next('state_update');
      const playerB = b.next('state_update');
      a.action(roomId, { type: 'end_turn' });

      const [seen, pa, pb] = await Promise.all([watchFirst, playerA, playerB]);
      assert.equal(seen.state.actionSeq, pa.state.actionSeq, 'зрителю пришло то же состояние');
      assert.equal(pa.state.actionSeq, pb.state.actionSeq);
      assert.equal(seen.state.currentPlayerId, 'p2');

      // ack только от игроков: зритель в waitingFor не входит, поэтому lock снимается
      a.animationComplete(roomId, pa.actionId);
      b.animationComplete(roomId, pb.actionId);
      await waitLockClear(roomId, a);

      const watchSecond = spectator.next('state_update');
      await gameAction(roomId, [a, b], b, { type: 'end_turn' });
      const seenSecond = await watchSecond;
      assert.equal(seenSecond.state.currentPlayerId, 'p1', 'зритель видит и второй ход');
    });

    it('зритель не может действовать: action/battle_action/choose_color/restart_game → spectator_readonly', async () => {
      const roomId = 'cm-n2-s3';
      const { spectator } = await joinSpectator(port, roomId);
      openClients.push(spectator);

      spectator.action(roomId, { type: 'end_turn' });
      assert.deepEqual(await spectator.next('action_rejected'), { reason: 'spectator_readonly' });

      spectator.battleAction(roomId, { type: 'wait', unitId: 'p1_pikeman_0' });
      assert.deepEqual(await spectator.next('action_rejected'), { reason: 'spectator_readonly' });

      spectator.emit('choose_color', { roomId, color: 'green' });
      assert.deepEqual(await spectator.next('action_rejected'), { reason: 'spectator_readonly' });

      spectator.emit('restart_game', { roomId });
      assert.deepEqual(await spectator.next('action_rejected'), { reason: 'spectator_readonly' });

      const res = await getJson(`http://127.0.0.1:${port}/api/stats`);
      const live = res.body.liveRooms.find((r) => r.roomId === roomId);
      assert.ok(live, 'комната не перезапущена и осталась в списке идущих');
      assert.deepEqual(live.colors, { p1: 'blue', p2: 'red' }, 'цвета игроков не изменились');
    });

    it('leave_spectate: рассылка зрителю прекращается, игроки продолжают партию', async () => {
      const roomId = 'cm-n2-s2';
      const { a, b } = await joinTwoPlayers(port, roomId);
      openClients.push(a, b);
      const { spectator } = await joinSpectator(port, roomId);
      openClients.push(spectator);

      spectator.emit('leave_spectate', { roomId });
      await sleep(60);
      await gameAction(roomId, [a, b], a, { type: 'end_turn' });
      await sleep(150);
      assert.equal(spectator.hasEvent('state_update'), false, 'после выхода события не приходят');

      const res = await getJson(`http://127.0.0.1:${port}/api/stats`);
      assert.ok(res.body.liveRooms.some((r) => r.roomId === roomId), 'комната осталась идущей');
    });

    it('game_over: комната уходит из liveRooms, зрителю приходит game_over и stats_update', async () => {
      const roomId = 'cm-n2-end';
      const { a, b } = await joinTwoPlayers(port, roomId);
      openClients.push(a, b);
      const { spectator } = await joinSpectator(port, roomId);
      openClients.push(spectator);
      const clients = [a, b];

      // сближение героев (маршрут из test/stats.test.js; карта 24×18, 8 очков хода)
      await gameAction(roomId, clients, a, { type: 'move_hero', to: { x: 4, y: 3 } });
      await gameAction(roomId, clients, a, { type: 'move_hero', to: { x: 6, y: 4 } });
      await gameAction(roomId, clients, a, { type: 'end_turn' });
      await gameAction(roomId, clients, b, { type: 'move_hero', to: { x: 19, y: 14 } });
      await gameAction(roomId, clients, b, { type: 'move_hero', to: { x: 17, y: 13 } });
      await gameAction(roomId, clients, b, { type: 'end_turn' });
      await gameAction(roomId, clients, a, { type: 'move_hero', to: { x: 9, y: 5 } });
      await gameAction(roomId, clients, a, { type: 'move_hero', to: { x: 11, y: 7 } });
      await gameAction(roomId, clients, a, { type: 'end_turn' });
      await gameAction(roomId, clients, b, { type: 'move_hero', to: { x: 15, y: 11 } });
      await gameAction(roomId, clients, b, { type: 'move_hero', to: { x: 12, y: 10 } });
      await gameAction(roomId, clients, b, { type: 'end_turn' });
      const started = await gameAction(roomId, clients, a, { type: 'move_hero', to: { x: 12, y: 10 } });
      assert.equal(started.payload.state.phase, 'battle');

      // PvP-бой: сближение → fireball · fireball → добивающий удар
      await battleAction(roomId, clients, a, {
        type: 'move',
        unitId: 'p1_pikeman_0',
        to: { x: 3, y: 3 },
      });
      await battleAction(roomId, clients, b, {
        type: 'move',
        unitId: 'p2_pikeman_0',
        to: { x: 4, y: 3 },
      });
      await battleAction(roomId, clients, a, {
        type: 'spell',
        unitId: 'p1_pikeman_0',
        spell: 'fireball',
        targetId: 'p2_pikeman_0',
      });
      await battleAction(roomId, clients, b, {
        type: 'spell',
        unitId: 'p2_pikeman_0',
        spell: 'fireball',
        targetId: 'p1_pikeman_0',
      });
      const finish = await battleAction(roomId, clients, a, {
        type: 'attack',
        unitId: 'p1_pikeman_0',
        targetId: 'p2_pikeman_0',
      });
      assert.equal(finish.event, 'game_over');
      assert.equal(finish.payload.winnerId, 'p1');

      const seen = await spectator.next('game_over');
      assert.equal(seen.winnerId, 'p1');
      assert.equal(seen.state.phase, 'gameOver');

      const api = await getJson(`http://127.0.0.1:${port}/api/stats`);
      assert.equal(
        api.body.liveRooms.some((r) => r.roomId === roomId),
        false,
        'завершённая партия в списке идущих не остаётся'
      );

      const update = await spectator.next('stats_update');
      assert.equal(update.totalFinished, 1);
      assert.equal(update.liveRooms.some((r) => r.roomId === roomId), false);
    });

  }
);

// ---------------------------------------------------------------------------
// 4. Reap: зритель не удерживает комнату и не мешает её удалению
// ---------------------------------------------------------------------------

describe(
  'N2: reap и зрители (GRACE_MS=200)',
  { skip: WS_AVAILABLE ? false : 'нужен глобальный WebSocket (Node 22+)' },
  () => {
    let server = null;
    let port = 0;
    const openClients = [];

    before(async () => {
      server = await startServer({ SNAPSHOT_DISABLED: '1', GRACE_MS: '200' });
      port = server.port;
      await waitForHttp(port);
    });

    after(async () => {
      for (const client of openClients) client.close();
      if (server) await server.stop();
    });

    it('оба игрока ушли — комната удаляется, даже если зритель ещё смотрит', async () => {
      const roomId = 'cm-n2-reap';
      const { a, b } = await joinTwoPlayers(port, roomId);
      const { spectator } = await joinSpectator(port, roomId);
      openClients.push(spectator);

      a.close();
      b.close();
      await sleep(700);

      const res = await getJson(`http://127.0.0.1:${port}/api/stats`);
      assert.equal(res.body.activeRooms, 0, 'комната удалена, зритель reap не удержал');
      assert.deepEqual(res.body.liveRooms, []);
    });

    it('ушёл только зритель — комната с живыми игроками остаётся', async () => {
      const roomId = 'cm-n2-reap2';
      const { a, b } = await joinTwoPlayers(port, roomId);
      openClients.push(a, b);
      const { spectator } = await joinSpectator(port, roomId);

      spectator.close();
      await sleep(500);

      const res = await getJson(`http://127.0.0.1:${port}/api/stats`);
      assert.equal(res.body.activeRooms, 1);
      assert.ok(res.body.liveRooms.some((r) => r.roomId === roomId), 'партия всё ещё идёт');
    });
  }
);

// ---------------------------------------------------------------------------
// 5. Статика: сервер, разметка, стили, клиент и словари
// ---------------------------------------------------------------------------

describe('N2: статика — сервер, разметка, стили, клиент и словари', () => {
  it('server.js: spectate-ветка join_room, spectator_readonly в 4 обработчиках, leave_spectate, liveRooms', () => {
    const src = readServer('server.js');
    assert.match(src, /liveRooms: rooms\.listLiveRooms\(\),/);
    assert.match(src, /if \(payload && payload\.spectate === true\) \{/);
    assert.match(src, /socket\.join\(roomId\);\s*rooms\.addSpectator\(roomId, socket\.id\);/);
    assert.match(
      src,
      /socket\.emit\('room_joined', \{\s*role: 'spectator',\s*roomId,\s*waiting: false,\s*reconnected: false,\s*\}\);/
    );
    assert.match(src, /socket\.emit\('state_sync', \{ state: watched\.state \}\);/);
    assert.match(src, /socket\.on\('leave_spectate', \(payload\) => \{/);
    assert.match(src, /rooms\.removeSpectator\(socket\.id\);/);
    assert.equal(
      (src.match(/rooms\.isSpectator\(roomId, socket\.id\) \? 'spectator_readonly' : 'not_in_room'/g) || [])
        .length,
      4,
      'spectator_readonly в action, battle_action, choose_color, restart_game'
    );
  });

  it('rooms.js: экспорты listLiveRooms, addSpectator, removeSpectator, isSpectator', () => {
    const src = readServer('rooms.js');
    assert.match(src, /function listLiveRooms\(\) \{/);
    assert.match(src, /function addSpectator\(roomId, socketId\) \{/);
    assert.match(src, /function removeSpectator\(socketId\) \{/);
    assert.match(src, /function isSpectator\(roomId, socketId\) \{/);
    for (const name of ['listLiveRooms', 'addSpectator', 'removeSpectator', 'isSpectator']) {
      assert.match(src, new RegExp(`\\n  ${name},`), `экспорт ${name}`);
    }
    assert.match(src, /if \(room\.state\.phase === 'gameOver'\) continue;/);
  });

  it('index.html: список #lobby-rooms в лобби и плашка #spectator-bar в статусе', () => {
    const html = readPublic('index.html');
    assert.match(html, /id="lobby-rooms-wrap" class="lobby-rooms" hidden>/);
    assert.match(html, /id="lobby-rooms" class="lobby-rooms-list" aria-live="polite"/);
    assert.match(html, /data-i18n="lobby\.liveRooms">Идущие партии</);
    assert.match(html, /id="spectator-bar" class="spectator-bar" hidden>/);
    assert.match(html, /data-i18n="spectator\.badge">Режим наблюдателя</);
    assert.match(html, /id="spectator-leave" type="button" data-i18n="spectator\.leave">Выйти в лобби</);

    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, 'id в index.html не дублируются');
    assert.ok(ids.includes('lobby-rooms') && ids.includes('spectator-leave'));

    const lobbyStart = html.indexOf('<section id="lobby"');
    const lobbyEnd = html.indexOf('</section>', lobbyStart);
    const lobby = html.slice(lobbyStart, lobbyEnd);
    assert.ok(lobby.includes('id="lobby-rooms-wrap"'), 'список идущих партий внутри #lobby');
    assert.ok(
      lobby.indexOf('id="lobby-rooms-wrap"') > lobby.indexOf('id="lobby-stats-extra"'),
      'список ниже сводки статистики'
    );

    const statusStart = html.indexOf('<section id="status-panel"');
    const status = html.slice(statusStart, html.indexOf('</section>', statusStart));
    assert.ok(status.includes('id="spectator-bar"'), 'плашка наблюдателя в #status-panel');
  });

  it('style.css: строки списка, плашка наблюдателя и скрытие кнопок у зрителя', () => {
    const css = readPublic('style.css');
    assert.match(css, /Ступень N2: список идущих партий в лобби и режим наблюдателя/);
    for (const selector of ['.lobby-rooms {', '.lobby-room {', '.lobby-room-watch {', '.spectator-bar {', '#spectator-leave {']) {
      assert.ok(css.includes(selector), `есть селектор ${selector}`);
    }
    assert.match(css, /body\.spectator #action-bar,/);
    assert.match(css, /body\.spectator \.battle-controls,/);
    assert.match(css, /body\.spectator #reward-panel,/);
    assert.match(css, /body\.spectator #restart-btn \{\s*display: none;\s*\}/);
  });

  it('client.js: вход зрителем, revealAll, список идущих партий, опрос /api/stats и выход в лобби', () => {
    const client = readPublic('client.js');
    assert.match(client, /let spectateMode = params\.get\('spectate'\) === '1';/);
    assert.match(client, /let isSpectator = false;/);
    assert.match(client, /if \(spectateMode\) \{\s*socket\.emit\('join_room', \{ roomId, spectate: true, rulesVersion: 1 \}\);/);
    assert.match(client, /payload\.role === 'spectator'/);
    assert.match(client, /fogViewFor\(state, myPlayerId, null, \{ revealAll: true \}\)/);
    assert.match(client, /function enterSpectateRoom\(rawCode\) \{/);
    assert.match(client, /function leaveSpectate\(\) \{/);
    assert.match(client, /socket\.emit\('leave_spectate', \{ roomId: watched \}\)/);
    assert.match(client, /document\.body\.classList\.toggle\('spectator', Boolean\(on\)\)/);
    assert.match(client, /spectatorBarEl\.hidden = !isSpectator;/);
    assert.match(client, /function renderLobbyRooms\(\) \{/);
    assert.match(client, /const LOBBY_ROOMS_POLL_MS = 5000;/);
    assert.match(client, /setInterval\(pollLobbyStats, LOBBY_ROOMS_POLL_MS\)/);
    assert.match(client, /fetch\('\/api\/stats', \{ cache: 'no-store' \}\)/);
    assert.match(client, /document\.addEventListener\('visibilitychange', \(\) => syncLobbyPoll\(\)\);/);
    assert.match(client, /const need = lobbyOpen && !roomId && !hidden;/);
    assert.match(client, /get spectator\(\) \{/);
    assert.match(client, /isSpectator \|\| !state \|\| state\.phase !== 'adventure'/, 'действия карты зрителю закрыты');
    assert.match(client, /if \(!isSpectator\) socket\.emit\('animation_complete'/);

    // старый обработчик stats_update не менялся (его закрепляет test/stats.test.js)
    assert.match(
      client,
      /socket\.on\('stats_update', \(payload\) => \{\s*if \(payload && typeof payload === 'object'\) lobbyStats = payload;\s*renderLobbyStats\(\);\s*\}\);/
    );
    // Math.random по-прежнему только в loadOrCreateSessionId
    assert.equal((client.match(/Math\.random/g) || []).length, 1, 'Math.random не добавлен');
  });

  it('словари RU/EN: ключи наблюдателя есть в обоих языках, в EN нет кириллицы', async () => {
    const i18n = await import(pathToFileURL(path.join(PUBLIC_DIR, 'i18n.js')).href);
    const keys = [
      'lobby.liveRooms',
      'lobby.liveVsAi',
      'lobby.liveTurn',
      'lobby.watch',
      'spectator.badge',
      'spectator.leave',
      'spectator.connecting',
      'spectator.joined',
      'reject.spectator_readonly',
    ];
    for (const key of keys) {
      assert.ok(i18n.hasKey('ru', key), `ru: есть ключ ${key}`);
      assert.ok(i18n.hasKey('en', key), `en: есть ключ ${key}`);
      const ruText = i18n.t(key, { room: 'cm-1', turn: 1 }, 'ru');
      const enText = i18n.t(key, { room: 'cm-1', turn: 1 }, 'en');
      assert.ok(ruText && ruText !== key, `ru: перевод ${key}`);
      assert.ok(enText && enText !== key, `en: перевод ${key}`);
      assert.equal(/[А-Яа-яЁё]/.test(enText), false, `en ${key} без кириллицы: ${enText}`);
      assert.equal(
        /\{room\}|\{turn\}/.test(ruText),
        /\{room\}|\{turn\}/.test(enText),
        `${key}: одинаковые плейсхолдеры`
      );
    }
    assert.equal(i18n.t('lobby.liveRooms', {}, 'ru'), 'Идущие партии');
    assert.equal(i18n.t('lobby.watch', {}, 'ru'), 'Смотреть');
    assert.equal(i18n.t('spectator.badge', {}, 'ru'), 'Режим наблюдателя');
    assert.equal(i18n.t('spectator.leave', {}, 'ru'), 'Выйти в лобби');
    assert.equal(i18n.t('lobby.liveTurn', { turn: 4 }, 'ru'), 'ход 4');
    assert.equal(i18n.t('spectator.joined', { room: 'cm-7' }, 'ru'), 'Наблюдение за комнатой cm-7');
  });

  it('messages_ru: причина spectator_readonly переведена и совпадает с i18n', async () => {
    const messages = await import(pathToFileURL(path.join(PUBLIC_DIR, 'messages_ru.js')).href);
    const i18n = await import(pathToFileURL(path.join(PUBLIC_DIR, 'i18n.js')).href);
    const text = messages.REJECT_MESSAGES.spectator_readonly;
    assert.equal(typeof text, 'string');
    assert.equal(/[A-Za-z]/.test(text), false, 'без латиницы');
    assert.equal(messages.rejectMessage('spectator_readonly', { lang: 'ru' }), text);
    assert.equal(i18n.t('reject.spectator_readonly', {}, 'ru'), text);
    assert.match(i18n.t('reject.spectator_readonly', {}, 'en'), /Spectator/i);
  });

  it('lobby_view: stripRoomFromLocation убирает ?room= и ?spectate=, остальные параметры сохраняет', async () => {
    const lobby = await import(pathToFileURL(path.join(PUBLIC_DIR, 'lobby_view.js')).href);
    assert.equal(
      lobby.stripRoomFromLocation({ pathname: '/', search: '?room=cm-1&spectate=1', hash: '' }),
      '/'
    );
    assert.equal(
      lobby.stripRoomFromLocation({ pathname: '/play', search: '?room=cm-1&spectate=1&x=2', hash: '#h' }),
      '/play?x=2#h'
    );
    assert.equal(
      lobby.stripRoomFromLocation({ pathname: '/', search: '?spectate=1', hash: '' }),
      '/'
    );
  });

  it('Q2: в режиме наблюдателя панель героя показывает HP, ману, золото и армию state.currentPlayerId', async () => {
    const client = readPublic('client.js');
    const panelStart = client.indexOf('function renderHeroPanel(');
    const panelEnd = client.indexOf('function collectFx(', panelStart);
    assert.ok(panelStart !== -1 && panelEnd > panelStart);
    const panel = client.slice(panelStart, panelEnd);

    // Целевой игрок: наблюдатель → state.currentPlayerId (фолбэк — первый игрок), обычный игрок → myPlayerId.
    assert.match(panel, /const targetPlayerId =\s*isSpectator && state\s*\?[\s\S]*?state\.currentPlayerId[\s\S]*?state\.players\[0\][\s\S]*?: myPlayerId;/);
    assert.match(panel, /const view = getHeroView\(state, targetPlayerId\);/);
    assert.match(panel, /state\.players\.find\(\(p\) => p && p\.id === targetPlayerId\)/);
    // HP, мана, золото и армия в DOM берутся из view выбранного игрока.
    assert.match(panel, /if \(heroGoldEl\) heroGoldEl\.textContent = view\.goldText;/);
    assert.match(panel, /paintStatBar\(heroHpFillEl, heroHpBarEl, heroHpTextEl, view\.hpBar, HERO_MAX_HP_HINT\);/);
    assert.match(panel, /paintStatBar\(\s*heroManaFillEl,\s*heroManaBarEl,\s*heroManaTextEl,\s*view\.manaBar,/);
    assert.match(panel, /for \(const stack of view\.army\)/);
    // Портрет следует за view.playerId — то есть за целевым игроком.
    assert.match(panel, /const portraitOwner = view\.playerId \|\| null;/);
    assert.match(panel, /renderHeroPortrait\(heroPortraitEl, portraitOwner, portraitColor\)/);

    // При прямом вызове getHeroView с null (обычный игрок/совместимость) заглушка сохраняется,
    // а для state.currentPlayerId возвращаются его HP, мана, золото и армия.
    const heroView = await import(pathToFileURL(path.join(PUBLIC_DIR, 'hero_view.js')).href);
    const engine = require('../server/engine');
    const state = engine.createInitialState('cm-q2-obs');
    const active = state.players.find((p) => p.id === 'p2');
    active.gold = 777;
    active.hero.hp = 13;
    active.hero.mana = 4;
    active.hero.army = [{ type: 'archer', count: 3 }];
    state.currentPlayerId = 'p2';

    const view = heroView.getHeroView(state, state.currentPlayerId);
    assert.equal(view.ready, true);
    assert.equal(view.playerId, 'p2');
    assert.equal(view.gold, 777);
    assert.equal(view.hp, 13);
    assert.equal(view.mana, 4);
    assert.deepEqual(
      view.army.map((stack) => ({ type: stack.type, count: stack.count })),
      [{ type: 'archer', count: 3 }]
    );

    const placeholder = heroView.getHeroView(state, null);
    assert.equal(placeholder.ready, false);
    assert.equal(placeholder.goldText, '—');
    assert.equal(placeholder.hpText, '—');
    assert.equal(placeholder.manaText, '—');
    assert.deepEqual(placeholder.army, []);
  });

});





