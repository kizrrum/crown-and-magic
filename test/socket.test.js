// Сокет-интеграция (ступень E, шаг E2) — test/socket.test.js.
// Без новых зависимостей: сервер поднимается как дочерний процесс `node server/server.js`
// на эфемерном порту (PORT=0, SNAPSHOT_DISABLED=1), клиент — встроенный WebSocket
// (Engine.IO v4 / Socket.IO v4 поверх ws) + fetch для проверки HTTP-готовности.
// Сценарии: join_room и отказы, реконнект по sessionId (state_sync), полный PvP-бой
// p1 vs p2 (fireball/атака → game_over), таймаут animationLock 3000 мс,
// бой с нейтральным стрелком (авто-ход на старте и battle_update.actions),
// ступень E5: heal и мана героя на карте, ступень E6: смешанный отряд нейтралов.

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const PROJECT_ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(PROJECT_ROOT, 'data');

// Глобальный WebSocket появился в Node 21+/22 без флага; на Node 20 тесты пропускаются.
const WS_AVAILABLE = typeof globalThis.WebSocket === 'function';

const DEFAULT_TIMEOUT_MS = 5000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Launcher: запускает server/server.js как есть (без правок server.js) на PORT=0
// и сообщает реальный занятый порт строкой TBS_PORT=<port>.
// server.listen(PORT) вызывается из server.js; патчим listen, чтобы поймать 'listening'.
const LAUNCHER = `
const http = require('http');
const originalListen = http.Server.prototype.listen;
http.Server.prototype.listen = function (...args) {
  this.once('listening', () => {
    process.stdout.write('TBS_PORT=' + this.address().port + '\\n');
  });
  return originalListen.apply(this, args);
};
require('./server/server.js');
`;

// Запуск сервера дочерним процессом. Возвращает порт, логи и функцию остановки.
function startServer(env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', LAUNCHER], {
      cwd: PROJECT_ROOT,
      env: {
        ...process.env,
        PORT: '0', // эфемерный порт: ОС выбирает свободный
        SNAPSHOT_DISABLED: '1', // снапшот не читаем и не пишем — data/ не появляется
        GRACE_MS: '60000',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill();
      } catch (err2) {
        /* ignore */
      }
      reject(err);
    };

    const timer = setTimeout(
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
        getErrors: () => stderr,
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
      fail(new Error(`сервер завершился до старта (code=${code})\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    });
  });
}

// Готовность сервера: fetch по HTTP (Express отдаёт /public/index.html) — заодно проверка статики.
async function waitForHttp(port, timeoutMs = 5000) {
  const url = `http://127.0.0.1:${port}/`;
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const html = await res.text();
        assert.match(html, /<html/i, 'index.html должен отдаваться Express-статикой');
        return;
      }
      lastError = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    await sleep(50);
  }
  throw new Error(`сервер не отвечает по ${url}: ${lastError && lastError.message}`);
}

// Сырой HTTP-запрос с путём «как есть»: fetch/undici нормализует URL, а интернет-сканеры
// шлют битый URI (/%E0%A4%A, /%zz) буквально — только так воспроизводится ответ 400.
function rawGet(port, rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: rawPath, method: 'GET' },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
      }
    );
    req.on('error', reject);
    req.end();
  });
}

// Минимальный клиент Socket.IO v4 поверх встроенного WebSocket (Engine.IO v4, transport=ws):
//   сервер → "0{...}" (open)  → клиент шлёт "40" (connect namespace "/") → сервер "40{...}"
//   события: "42[\"event\", payload]" в обе стороны; ping "2" → pong "3".
class IoSocket {
  constructor(port, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    this.timeoutMs = timeoutMs;
    this.messages = []; // уже пришедшие, но не обработанные события { event, payload }
    this.waiters = []; // ожидающие { events, filter, resolve, timer }
    this.closedByTest = false;

    this.ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`);
    this.ready = new Promise((resolve, reject) => {
      this._readyResolve = resolve;
      this._readyReject = reject;
    });
    this.ready.catch(() => {}); // отказ обработают waiters/тесты

    this.ws.addEventListener('message', (event) => this._handle(String(event.data)));
    this.ws.addEventListener('error', () => this._failAll(new Error('websocket error')));
    this.ws.addEventListener('close', () => {
      if (!this.closedByTest) this._failAll(new Error('websocket закрыт сервером'));
    });
  }

  _handle(data) {
    if (data.startsWith('0')) {
      // Engine.IO open → подключаемся к namespace "/"
      this.ws.send('40');
      return;
    }
    if (data === '2') {
      // Engine.IO ping → pong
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
      return;
    }
    // "41" (disconnect namespace), "44" (connect error), "1" (close) — в тестах не ожидаются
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

  // Ожидание любого из событий events (или уже пришедшего).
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

// --- Хелперы сценариев -------------------------------------------------------

async function connect(port) {
  const client = new IoSocket(port);
  await client.ready;
  return client;
}

// Два игрока в одной комнате: p1 (клиент a) и p2 (клиент b) + ожидание game_start.
async function joinTwoPlayers(port, roomId) {
  const sessionA = `sess-${roomId}-a`;
  const sessionB = `sess-${roomId}-b`;

  const a = await connect(port);
  const b = await connect(port);

  const joinedA = await a.join(roomId, sessionA);
  assert.deepEqual(joinedA, {
    event: 'room_joined',
    payload: { playerId: 'p1', roomId, waiting: true, reconnected: false },
  });

  const startA = a.next('game_start');
  const startB = b.next('game_start');
  const joinedB = await b.join(roomId, sessionB);
  assert.deepEqual(joinedB, {
    event: 'room_joined',
    payload: { playerId: 'p2', roomId, waiting: false, reconnected: false },
  });

  const [gameA, gameB] = await Promise.all([startA, startB]);
  assert.equal(gameA.state.roomId, roomId);
  assert.equal(gameA.state.actionSeq, 0);
  assert.equal(gameB.state.roomId, roomId);

  return { a, b, sessionA, sessionB, gameStart: gameA };
}

// Детерминированное ожидание снятия animationLock: пробное (заведомо невалидное)
// действие `action` сначала проверяет lock: animation_in_progress — lock ещё висит;
// если lock снят, доходит до правил и отклоняется по причине фазы/очереди/типа действия.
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

// Подтверждение анимации обоими игроками + ожидание снятия lock.
async function ackAnimation(roomId, clients, actionId) {
  for (const client of clients) client.animationComplete(roomId, actionId);
  await waitLockClear(roomId, clients[0]);
}

// Действие карты от имени actor: ждём state_update/game_over у всех, при state_update — ack.
async function gameAction(roomId, clients, actor, action) {
  const waits = clients.map((c) => c.nextAny(['state_update', 'game_over']));
  actor.action(roomId, action);
  const results = await Promise.all(waits);
  const first = results[0];
  for (const r of results) assert.equal(r.event, first.event, 'событие должно прийти всем в комнате');

  if (first.event === 'state_update') {
    await ackAnimation(roomId, clients, first.payload.actionId);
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
    await ackAnimation(roomId, clients, first.payload.actionId);
  }
  return first;
}

// --- Сценарии ----------------------------------------------------------------

describe(
  'сокет-интеграция (server.js): комнаты, реконнект, PvP-бой, animationLock, game_over',
  { skip: WS_AVAILABLE ? false : 'нужен глобальный WebSocket (Node 22+)' },
  () => {
    let server = null;
    let port = 0;
    let dataDirExistedBefore = false;

    before(async () => {
      dataDirExistedBefore = fs.existsSync(DATA_DIR);
      server = await startServer();
      port = server.port;
      assert.ok(port > 0 && port !== 3000, `ожидался эфемерный порт, получен ${port}`);
      await waitForHttp(port);
    });

    after(async () => {
      if (server) await server.stop();
      if (!dataDirExistedBefore) {
        assert.equal(
          fs.existsSync(DATA_DIR),
          false,
          'SNAPSHOT_DISABLED=1: каталог data/ не должен создаваться'
        );
      }
    });

    it('join_room: p1 ждёт, p2 запускает игру, game_start приходит обоим', async () => {
      const roomId = 'e2-join';
      const a = await connect(port);
      const b = await connect(port);

      const joinedA = await a.join(roomId, 'sess-e2-join-a');
      assert.deepEqual(joinedA, {
        event: 'room_joined',
        payload: { playerId: 'p1', roomId, waiting: true, reconnected: false },
      });
      // игра ещё не началась
      assert.equal(a.hasEvent('game_start'), false);

      const startA = a.next('game_start');
      const startB = b.next('game_start');
      const joinedB = await b.join(roomId, 'sess-e2-join-b');
      assert.deepEqual(joinedB, {
        event: 'room_joined',
        payload: { playerId: 'p2', roomId, waiting: false, reconnected: false },
      });

      const [startedA, startedB] = await Promise.all([startA, startB]);
      assert.deepEqual(startedA, startedB);
      assert.equal(startedA.state.phase, 'adventure');
      assert.equal(startedA.state.currentPlayerId, 'p1');
      assert.equal(startedA.state.roomId, roomId);
      assert.deepEqual(startedA.state.players.map((p) => p.id), ['p1', 'p2']);
      assert.equal(startedA.state.battle, null);
      assert.equal(startedA.state.map.width, 24);
      assert.equal(startedA.state.map.tiles.length, 432);

      a.close();
      b.close();
    });

    it('join_room/action: roomId is required, already_in_room, room_already_started, no_game, not_in_room', async () => {
      const c = await connect(port);

      // a) пустой roomId
      const empty = await c.join('   ');
      assert.deepEqual(empty, { event: 'action_rejected', payload: { reason: 'roomId is required' } });

      // b) повторный вход тем же сокетом без sessionId в незапущенную комнату
      const solo = await c.join('e2-solo');
      assert.equal(solo.event, 'room_joined');
      assert.equal(solo.payload.playerId, 'p1');
      assert.equal(solo.payload.waiting, true);

      const again = await c.join('e2-solo');
      assert.deepEqual(again, { event: 'action_rejected', payload: { reason: 'already_in_room' } });

      // c) action до старта игры (в комнате ещё нет state) — no_game
      c.action('e2-solo', { type: 'end_turn' });
      assert.deepEqual(await c.next('action_rejected'), { reason: 'no_game' });

      // d) третий игрок в запущенную комнату
      const { a, b } = await joinTwoPlayers(port, 'e2-full');
      const stranger = await connect(port);

      const late = await stranger.join('e2-full', 'sess-e2-full-late');
      assert.deepEqual(late, { event: 'action_rejected', payload: { reason: 'room_already_started' } });

      // e) action от сокета, который не состоит в комнате
      stranger.action('e2-full', { type: 'end_turn' });
      assert.deepEqual(await stranger.next('action_rejected'), { reason: 'not_in_room' });

      c.close();
      stranger.close();
      a.close();
      b.close();
    });

    it('реконнект по sessionId: room_joined(reconnected) + state_sync, партия продолжается', async () => {
      const roomId = 'e2-reconnect';
      const { a, b, sessionA } = await joinTwoPlayers(port, roomId);

      // p1 завершает ход, оба подтверждают анимацию
      const first = await gameAction(roomId, [a, b], a, { type: 'end_turn' });
      assert.equal(first.event, 'state_update');
      assert.equal(first.payload.state.currentPlayerId, 'p2');
      assert.equal(first.payload.state.actionSeq, 1);
      // обычный state_update (без боя) не несёт finalBattle
      assert.equal(first.payload.finalBattle, undefined);

      // p1 «нажал F5»: сокет закрывается, сервер помечает игрока отключённым
      a.close();
      await sleep(150);

      // новый сокет возвращается с тем же sessionId
      const a2 = await connect(port);
      const rejoin = await a2.join(roomId, sessionA);
      assert.deepEqual(rejoin, {
        event: 'room_joined',
        payload: { playerId: 'p1', roomId, waiting: false, reconnected: true },
      });

      const sync = await a2.next('state_sync');
      assert.equal(sync.state.currentPlayerId, 'p2');
      assert.equal(sync.state.actionSeq, 1);
      assert.equal(sync.state.phase, 'adventure');
      assert.deepEqual(sync.state.players.map((p) => p.id), ['p1', 'p2']);

      // второму игроку state_sync и повторный game_start не приходят
      assert.equal(b.hasEvent('state_sync'), false);
      assert.equal(b.hasEvent('game_start'), false);

      // партия продолжается: p2 завершает ход → ход снова у p1
      const second = await gameAction(roomId, [a2, b], b, { type: 'end_turn' });
      assert.equal(second.payload.state.currentPlayerId, 'p1');
      assert.equal(second.payload.state.actionSeq, 2);

      // p1 действует уже с нового сокета
      const third = await gameAction(roomId, [a2, b], a2, {
        type: 'move_hero',
        to: { x: 2, y: 1 },
      });
      assert.equal(third.payload.state.actionSeq, 3);
      assert.deepEqual(third.payload.state.players[0].hero.pos, { x: 2, y: 1 });

      a2.close();
      b.close();
    });

    it('полный цикл PvP-боя (p1 vs p2): сближение → бой → fireball/атака → game_over p1', async () => {
      const roomId = 'e2-pvp';
      const { a, b } = await joinTwoPlayers(port, roomId);
      const clients = [a, b];

      // 1) сближение героев с учётом бюджета G1.1 (MAX_MOVE_POINTS = 8 за ход) и карты H3 24×18:
      //    p1: (1,1) → (4,3) → (6,4) [5+3=8], end_turn;
      //    p2: (22,16) → (19,14) → (17,13) [5+3=8], end_turn;
      //    p1: (6,4) → (9,5) → (11,7) [4+4=8], end_turn;
      //    p2: (17,13) → (15,11) → (12,10) [4+4=8], end_turn;
      //    p1: (11,7) → (12,10) [4] — старт PvP-боя на тайле героя p2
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

      // 2) p1 заходит на тайл героя p2 → старт PvP-боя (state_update, phase = battle)
      const started = await gameAction(roomId, clients, a, { type: 'move_hero', to: { x: 12, y: 10 } });
      assert.equal(started.event, 'state_update');
      assert.equal(started.payload.state.phase, 'battle');
      assert.equal(started.payload.state.actionSeq, 13);

      const battle = started.payload.state.battle;
      assert.equal(battle.attackerId, 'p1');
      assert.equal(battle.defenderId, 'p2');
      assert.equal(battle.round, 1);
      assert.deepEqual(battle.mana, { p1: 9, p2: 9 });
      assert.deepEqual(
        battle.units.map((u) => [u.id, u.owner, u.count, u.pos]),
        [
          ['p1_pikeman_0', 'p1', 10, { x: 0, y: 3 }],
          ['p2_pikeman_0', 'p2', 10, { x: 7, y: 3 }],
        ]
      );
      assert.equal(battle.currentUnitId, 'p1_pikeman_0');

      // ступень E4: в BattleUnit приходит весь боевой профиль из единой таблицы сервера
      const p1Unit = battle.units.find((u) => u.id === 'p1_pikeman_0');
      assert.deepEqual([p1Unit.hp, p1Unit.damage, p1Unit.attack, p1Unit.defense], [5, 5, 5, 5]);
      assert.deepEqual([p1Unit.initiative, p1Unit.range, p1Unit.moveRange], [6, 1, 3]);
      const p2Unit = battle.units.find((u) => u.id === 'p2_pikeman_0');
      assert.deepEqual([p2Unit.hp, p2Unit.damage, p2Unit.attack, p2Unit.defense], [5, 5, 5, 5]);

      // 3) сближение в бою: p1 (0,3) → (3,3), p2 (7,3) → (4,3) — теперь они соседи
      const move1 = await battleAction(roomId, clients, a, {
        type: 'move',
        unitId: 'p1_pikeman_0',
        to: { x: 3, y: 3 },
      });
      assert.equal(move1.event, 'battle_update');
      assert.deepEqual(move1.payload.actions, [
        { type: 'move', unitId: 'p1_pikeman_0', to: { x: 3, y: 3 } },
      ]);
      assert.equal(move1.payload.battle.currentUnitId, 'p2_pikeman_0');
      assert.equal(move1.payload.battle.round, 1);
      assert.equal(move1.payload.finalBattle, undefined);

      const move2 = await battleAction(roomId, clients, b, {
        type: 'move',
        unitId: 'p2_pikeman_0',
        to: { x: 4, y: 3 },
      });
      assert.equal(move2.event, 'battle_update');
      assert.deepEqual(move2.payload.actions, [
        { type: 'move', unitId: 'p2_pikeman_0', to: { x: 4, y: 3 } },
      ]);
      // p2 — последний в раунде → раунд 2, ход снова у p1
      assert.equal(move2.payload.battle.currentUnitId, 'p1_pikeman_0');
      assert.equal(move2.payload.battle.round, 2);

      // 4) p1 кастует fireball по стеку p2 (мана 9 → 6, стек 10 → 7)
      const cast1 = await battleAction(roomId, clients, a, {
        type: 'spell',
        unitId: 'p1_pikeman_0',
        spell: 'fireball',
        targetId: 'p2_pikeman_0',
      });
      assert.equal(cast1.event, 'battle_update');
      assert.deepEqual(cast1.payload.actions, [
        { type: 'spell', unitId: 'p1_pikeman_0', spell: 'fireball', targetId: 'p2_pikeman_0' },
      ]);
      assert.deepEqual(cast1.payload.battle.mana, { p1: 6, p2: 9 });
      assert.equal(cast1.payload.battle.units.find((u) => u.id === 'p2_pikeman_0').count, 7);
      assert.equal(cast1.payload.battle.currentUnitId, 'p2_pikeman_0');
      assert.equal(cast1.payload.battle.round, 2);

      // 5) p2 отвечает fireball; p2 — последний в раунде → раунд 3, ход снова у p1
      const cast2 = await battleAction(roomId, clients, b, {
        type: 'spell',
        unitId: 'p2_pikeman_0',
        spell: 'fireball',
        targetId: 'p1_pikeman_0',
      });
      assert.equal(cast2.event, 'battle_update');
      assert.deepEqual(cast2.payload.battle.mana, { p1: 6, p2: 6 });
      assert.equal(cast2.payload.battle.units.find((u) => u.id === 'p1_pikeman_0').count, 7);
      assert.equal(cast2.payload.battle.currentUnitId, 'p1_pikeman_0');
      assert.equal(cast2.payload.battle.round, 3);

      // 6) p1 добивает соседа (дистанция 1): 7 × damage 5 × attack 5 = 175; цель: defense 5 × hp 5 = 25
      //    → floor(175 / 25) = 7 → 7 − 7 = 0 (ступень E4: формула f(count, atk, def))
      const finish = await battleAction(roomId, clients, a, {
        type: 'attack',
        unitId: 'p1_pikeman_0',
        targetId: 'p2_pikeman_0',
      });
      assert.equal(finish.event, 'game_over');
      assert.equal(finish.payload.winnerId, 'p1');
      assert.equal(finish.payload.state.phase, 'gameOver');
      assert.equal(finish.payload.state.winnerId, 'p1');
      assert.equal(finish.payload.state.battle, null);

      // Ступень E (E3): финальный удар PvP приходит опциональным полем finalBattle:
      // в state боя уже нет, поэтому снимок боя после удара отдаётся здесь.
      const pvpFinal = finish.payload.finalBattle;
      assert.ok(pvpFinal, 'game_over после финального удара должен содержать finalBattle');
      assert.equal(pvpFinal.ended, 'attacker_wins');
      assert.deepEqual(pvpFinal.actions, [
        { type: 'attack', unitId: 'p1_pikeman_0', targetId: 'p2_pikeman_0' },
      ]);
      assert.equal(pvpFinal.battle.attackerId, 'p1');
      assert.equal(pvpFinal.battle.defenderId, 'p2');
      assert.deepEqual(pvpFinal.battle.mana, { p1: 6, p2: 6 });
      assert.deepEqual(
        pvpFinal.battle.units.map((u) => [u.id, u.count, u.pos]),
        [['p1_pikeman_0', 7, { x: 3, y: 3 }]]
      );

      const p1 = finish.payload.state.players.find((p) => p.id === 'p1');
      const p2 = finish.payload.state.players.find((p) => p.id === 'p2');
      assert.deepEqual(p1.hero.army, [{ type: 'pikeman', count: 7 }]);
      assert.deepEqual(p2.hero.army, []);
      assert.deepEqual(p1.hero.pos, { x: 11, y: 7 });
      assert.deepEqual(p2.hero.pos, { x: 12, y: 10 });

      // 7) завершённая партия не принимает действий: wrong_phase, рассылки нет
      a.action(roomId, { type: 'end_turn' });
      assert.deepEqual(await a.next('action_rejected'), { reason: 'wrong_phase' });
      assert.equal(b.hasEvent('state_update'), false);
      assert.equal(b.hasEvent('battle_update'), false);

      a.close();
      b.close();
    });

    it('animationLock: animation_in_progress → ack одного игрока не снимает → таймаут 3000 мс снимает', async () => {
      const roomId = 'e2-lock';
      const { a, b } = await joinTwoPlayers(port, roomId);

      // p1 двигает героя; animation_complete НЕ отправляем
      const waitA = a.next('state_update');
      const waitB = b.next('state_update');
      a.action(roomId, { type: 'move_hero', to: { x: 2, y: 1 } });
      const update = await waitA;
      await waitB;
      const lockObservedAt = Date.now();
      assert.equal(update.actionId, 1);

      // 1) пока lock висит — действие отклоняется
      a.action(roomId, { type: 'end_turn' });
      assert.deepEqual(await a.next('action_rejected'), { reason: 'animation_in_progress' });

      // 2) подтверждение только от p1 lock не снимает (сервер ждёт и p2)
      a.animationComplete(roomId, update.actionId);
      await sleep(100);
      a.action(roomId, { type: 'end_turn' });
      assert.deepEqual(await a.next('action_rejected'), { reason: 'animation_in_progress' });

      // 3) страховочный таймаут 3000 мс снимает lock, даже если p2 не подтвердил
      const sleepMs = 3300 - (Date.now() - lockObservedAt);
      if (sleepMs > 0) await sleep(sleepMs);
      assert.ok(
        Date.now() - lockObservedAt >= 3000,
        'lock не должен сниматься раньше 3000 мс'
      );

      const waitA2 = a.next('state_update');
      const waitB2 = b.next('state_update');
      a.action(roomId, { type: 'move_hero', to: { x: 3, y: 1 } });
      const update2 = await waitA2;
      await waitB2;
      assert.equal(update2.actionId, 2);
      assert.deepEqual(update2.state.players[0].hero.pos, { x: 3, y: 1 });

      // после второго действия подтверждаем анимацию штатно
      await ackAnimation(roomId, [a, b], update2.actionId);

      a.close();
      b.close();
    });

    it('бой с нейтральным стрелком: авто-ход на старте, battle_update.actions из двух действий, победа → state_update', async () => {
      const roomId = 'e2-neutral';
      const { a, b } = await joinTwoPlayers(port, roomId);
      const clients = [a, b];

      // p1 идёт к монстру-стрелку (7,4) с учётом бюджета G1.1 (8 очков за ход):
      // (1,1) → (4,3) [5] → (5,4) [2] = 7; end_turn p1 и p2; (5,4) → (7,4) [3]
      await gameAction(roomId, clients, a, { type: 'move_hero', to: { x: 4, y: 3 } });
      await gameAction(roomId, clients, a, { type: 'move_hero', to: { x: 5, y: 4 } });
      await gameAction(roomId, clients, a, { type: 'end_turn' });
      await gameAction(roomId, clients, b, { type: 'end_turn' });
      const started = await gameAction(roomId, clients, a, { type: 'move_hero', to: { x: 7, y: 4 } });

      assert.equal(started.event, 'state_update');
      assert.equal(started.payload.state.phase, 'battle');
      assert.equal(started.payload.state.actionSeq, 5);

      const battle = started.payload.state.battle;
      assert.equal(battle.monsterTileIndex, 103); // 4 * 24 + 7
      assert.equal(battle.defenderId, 'neutral');
      // стрелок (initiative 8) отыграл авто-ход на старте: (7,3) → (4,3), ход у p1
      assert.equal(battle.currentUnitId, 'p1_pikeman_0');
      assert.deepEqual(battle.units.find((u) => u.id === 'neutral_archer_0').pos, { x: 4, y: 3 });
      // ступень E4: профиль стрелка приходит из таблицы (hp 4, damage 5, attack 6, defense 3)
      const neutralArcher = battle.units.find((u) => u.id === 'neutral_archer_0');
      assert.deepEqual(
        [neutralArcher.hp, neutralArcher.damage, neutralArcher.attack, neutralArcher.defense],
        [4, 5, 6, 3]
      );

      // p1 подходит к стрелку на 2 клетки (0,3) → (2,3): стрелок не в ближнем бою и стреляет штатно
      const step = await battleAction(roomId, clients, a, {
        type: 'move',
        unitId: 'p1_pikeman_0',
        to: { x: 2, y: 3 },
      });
      assert.equal(step.event, 'battle_update');
      assert.deepEqual(step.payload.actions, [
        { type: 'move', unitId: 'p1_pikeman_0', to: { x: 2, y: 3 } },
        { type: 'attack', unitId: 'neutral_archer_0', targetId: 'p1_pikeman_0' },
      ]);
      assert.equal(step.payload.battle.round, 2);
      assert.equal(step.payload.battle.currentUnitId, 'p1_pikeman_0');
      // выстрел стрелка 2: 2 × damage 5 × attack 6 = 60; пикинёр: defense 5 × hp 5 = 25 → floor(60 / 25) = 2 → 10 − 2 = 8
      assert.equal(step.payload.battle.units.find((u) => u.id === 'p1_pikeman_0').count, 8);
      assert.equal(step.payload.finalBattle, undefined);

      // Ступень G2: p1 подходит вплотную (2,3) → (3,3) — стрелок заблокирован в ближнем бою:
      // бьёт только вплотную и вполсилы: floor(2 × 5 × 6 / 25) = 2 → floor(2 / 2) = 1 → 8 − 1 = 7;
      // выживший пикинёр отвечает: floor(7 × 5 × 5 / (3 × 4)) = 14 ≥ 2 → стрелок погибает → победа
      const won = await battleAction(roomId, clients, a, {
        type: 'move',
        unitId: 'p1_pikeman_0',
        to: { x: 3, y: 3 },
      });
      assert.equal(won.event, 'state_update');
      assert.equal(won.payload.actionId, 6);
      assert.equal(won.payload.state.phase, 'adventure');
      assert.equal(won.payload.state.battle, null);

      // Ступень E (E3): финальный удар нейтрального боя — опциональное поле finalBattle
      // в state_update (старые поля state/actionId/lastAction не изменились).
      const neutralFinal = won.payload.finalBattle;
      assert.ok(neutralFinal, 'state_update после финального удара должен содержать finalBattle');
      assert.equal(neutralFinal.ended, 'attacker_wins');
      assert.deepEqual(neutralFinal.actions, [
        { type: 'move', unitId: 'p1_pikeman_0', to: { x: 3, y: 3 } },
        { type: 'attack', unitId: 'neutral_archer_0', targetId: 'p1_pikeman_0' },
      ]);
      assert.equal(neutralFinal.battle.defenderId, 'neutral');
      assert.equal(neutralFinal.battle.monsterTileIndex, 103);
      // снимок боя сразу после ответного удара: стрелок уже мёртв, пикинёр жив на (3,3)
      assert.deepEqual(
        neutralFinal.battle.units.map((u) => [u.id, u.count, u.pos]),
        [['p1_pikeman_0', 7, { x: 3, y: 3 }]]
      );
      assert.deepEqual(won.payload.lastAction, {
        type: 'move',
        unitId: 'p1_pikeman_0',
        to: { x: 3, y: 3 },
      });

      // тайл монстра (7,4) очищен, герой встал на него, армия пересчитана
      const tile = won.payload.state.map.tiles[4 * 24 + 7];
      assert.equal(tile.object, null);
      assert.equal(tile.monster, null);
      assert.deepEqual(won.payload.state.players[0].hero.pos, { x: 7, y: 4 });
      assert.deepEqual(won.payload.state.players[0].hero.army, [{ type: 'pikeman', count: 7 }]);

      a.close();
      b.close();
    });

    it('E5/G2: heal в бою — кап initialCount и мана (9 → 7), heal на врага — no_target, победа ответным ударом', async () => {
      const roomId = 'e5-heal';
      const { a, b } = await joinTwoPlayers(port, roomId);
      const clients = [a, b];

      // p1 идёт на гоблина (4,2): бой p1_pikeman_0 (0,3) vs neutral_goblin_0 (7,3), ход у p1
      const started = await gameAction(roomId, clients, a, { type: 'move_hero', to: { x: 4, y: 2 } });
      assert.equal(started.payload.state.phase, 'battle');
      const battle0 = started.payload.state.battle;
      assert.deepEqual(battle0.mana, { p1: 9, p2: 9 });
      assert.equal(battle0.currentUnitId, 'p1_pikeman_0');
      assert.equal(battle0.units.find((u) => u.id === 'p1_pikeman_0').initialCount, 10);

      // heal на врага запрещён: no_target, рассылки нет
      a.battleAction(roomId, {
        type: 'spell',
        unitId: 'p1_pikeman_0',
        spell: 'heal',
        targetId: 'neutral_goblin_0',
      });
      assert.deepEqual(await a.next('action_rejected'), { reason: 'no_target' });
      assert.equal(b.hasEvent('battle_update'), false);

      // heal на полный стек (10): 10 + 2 → потолок initialCount 10 (прироста нет), мана 9 → 7;
      // затем гоблин подходит (7,3) → (4,3), раунд 1 → 2, ход снова у пикинёра
      const heal = await battleAction(roomId, clients, a, {
        type: 'spell',
        unitId: 'p1_pikeman_0',
        spell: 'heal',
        targetId: 'p1_pikeman_0',
      });
      assert.equal(heal.event, 'battle_update');
      assert.deepEqual(heal.payload.actions[0], {
        type: 'spell',
        unitId: 'p1_pikeman_0',
        spell: 'heal',
        targetId: 'p1_pikeman_0',
      });
      assert.deepEqual(heal.payload.actions[1], {
        type: 'move',
        unitId: 'neutral_goblin_0',
        to: { x: 4, y: 3 },
      });
      assert.deepEqual(heal.payload.battle.mana, { p1: 7, p2: 9 });
      const healed = heal.payload.battle.units.find((u) => u.id === 'p1_pikeman_0');
      assert.equal(healed.count, 10, 'лечение на полный стек не превышает initialCount');
      assert.equal(healed.initialCount, 10);
      assert.equal(heal.payload.battle.currentUnitId, 'p1_pikeman_0');
      assert.equal(heal.payload.battle.round, 2);
      assert.equal(heal.payload.finalBattle, undefined);

      // гоблин подходит вплотную: (4,3) → (1,3)
      const wait2 = await battleAction(roomId, clients, a, { type: 'wait', unitId: 'p1_pikeman_0' });
      assert.deepEqual(wait2.payload.actions[1], {
        type: 'move',
        unitId: 'neutral_goblin_0',
        to: { x: 1, y: 3 },
      });

      // Ступень G2: гоблин бьёт вплотную (10 → 9), выживший пикинёр отвечает и убивает гоблина
      // (9 × 5 × 5 = 225; гоблин: defense 2 × hp 3 = 6 → 37 ≥ 3) → победа над нейтралом
      const won = await battleAction(roomId, clients, a, { type: 'wait', unitId: 'p1_pikeman_0' });
      assert.equal(won.event, 'state_update');
      assert.equal(won.payload.state.phase, 'adventure');
      assert.equal(won.payload.finalBattle.ended, 'attacker_wins');
      assert.deepEqual(won.payload.finalBattle.actions, [
        { type: 'wait', unitId: 'p1_pikeman_0' },
        { type: 'attack', unitId: 'neutral_goblin_0', targetId: 'p1_pikeman_0' },
      ]);
      // снимок боя после ответного удара: пикинёр жив (9), гоблин мёртв, мана боя 7
      assert.deepEqual(
        won.payload.finalBattle.battle.units.map((u) => [u.id, u.count]),
        [['p1_pikeman_0', 9]]
      );
      assert.equal(won.payload.finalBattle.battle.mana.p1, 7);
      // тайл (4,2) очищен, герой на нём, армия и мана героя пересчитаны
      const tile = won.payload.state.map.tiles[2 * 24 + 4];
      assert.equal(tile.object, null);
      assert.equal(tile.monster, null);
      assert.deepEqual(won.payload.state.players[0].hero.pos, { x: 4, y: 2 });
      assert.deepEqual(won.payload.state.players[0].hero.army, [{ type: 'pikeman', count: 9 }]);
      assert.equal(won.payload.state.players[0].hero.mana, 7);

      a.close();
      b.close();
    });

    it('E5: мана героя на карте — бой тратит её, end_turn возвращает +2 (не выше 9)', async () => {
      const roomId = 'e5-mana';
      const { a, b, gameStart } = await joinTwoPlayers(port, roomId);
      const clients = [a, b];

      // старт партии: мана героев 9 (ступень E5)
      assert.equal(gameStart.state.players[0].hero.mana, 9);
      assert.equal(gameStart.state.players[1].hero.mana, 9);

      // p1 идёт на гоблина (4,2) и добивает его файрболом: мана 9 → 6, победа → возврат на карту
      const started = await gameAction(roomId, clients, a, { type: 'move_hero', to: { x: 4, y: 2 } });
      assert.equal(started.payload.state.phase, 'battle');
      assert.deepEqual(started.payload.state.battle.mana, { p1: 9, p2: 9 });

      const won = await battleAction(roomId, clients, a, {
        type: 'spell',
        unitId: 'p1_pikeman_0',
        spell: 'fireball',
        targetId: 'neutral_goblin_0',
      });
      assert.equal(won.event, 'state_update');
      assert.equal(won.payload.state.phase, 'adventure');
      assert.equal(won.payload.state.actionSeq, 2);
      assert.deepEqual(won.payload.state.players[0].hero.mana, 6); // 9 − 3 (fireball)
      assert.deepEqual(won.payload.state.players[1].hero.mana, 9);
      assert.deepEqual(won.payload.finalBattle.battle.mana, { p1: 6, p2: 9 });

      // end_turn p1: мана героя 6 → 8, ход у p2
      const end1 = await gameAction(roomId, clients, a, { type: 'end_turn' });
      assert.equal(end1.payload.state.currentPlayerId, 'p2');
      assert.equal(end1.payload.state.players[0].hero.mana, 8);
      assert.equal(end1.payload.state.players[1].hero.mana, 9);

      // end_turn p2 (мана p2 уже 9 — остаётся 9), ход снова у p1
      const end2 = await gameAction(roomId, clients, b, { type: 'end_turn' });
      assert.equal(end2.payload.state.currentPlayerId, 'p1');
      assert.equal(end2.payload.state.players[0].hero.mana, 8);
      assert.equal(end2.payload.state.players[1].hero.mana, 9);

      // end_turn p1: 8 + 2 = 10 → потолок START_MANA 9
      const end3 = await gameAction(roomId, clients, a, { type: 'end_turn' });
      assert.equal(end3.payload.state.players[0].hero.mana, 9);
      assert.equal(end3.payload.state.actionSeq, 5);

      a.close();
      b.close();
    });

    it('E6: смешанный отряд нейтралов — несколько стеков, поочерёдный ход по инициативе, победа после гибели всех', async () => {
      const roomId = 'e6-mixed';
      const { a, b } = await joinTwoPlayers(port, roomId);
      const clients = [a, b];

      // Страж центральной шахты (8,3): гоблины 5 + стрелки 2.
      // G1.1: p1 идёт (1,1) → (4,3) [5], end_turn p1, end_turn p2, затем (4,3) → (8,3) [4]
      await gameAction(roomId, clients, a, { type: 'move_hero', to: { x: 4, y: 3 } });
      await gameAction(roomId, clients, a, { type: 'end_turn' });
      await gameAction(roomId, clients, b, { type: 'end_turn' });
      const started = await gameAction(roomId, clients, a, { type: 'move_hero', to: { x: 8, y: 3 } });

      assert.equal(started.event, 'state_update');
      assert.equal(started.payload.state.phase, 'battle');
      assert.equal(started.payload.state.actionSeq, 4);
      const battle0 = started.payload.state.battle;
      assert.equal(battle0.defenderId, 'neutral');
      assert.equal(battle0.monsterTileIndex, 80); // 3 * 24 + 8

      // Смешанный отряд: два нейтральных стека, id = neutral_<type>_<index>, колонка x = 7
      assert.deepEqual(
        battle0.units.map((u) => [u.id, u.owner, u.type, u.count]),
        [
          ['p1_pikeman_0', 'p1', 'pikeman', 10],
          ['neutral_goblin_0', 'neutral', 'goblin', 5],
          ['neutral_archer_1', 'neutral', 'archer', 2],
        ]
      );
      assert.deepEqual(battle0.units[1].pos, { x: 7, y: 3 });
      // стрелок (initiative 8) отыграл авто-ход на старте: (7,2) → (4,2), ход у p1
      assert.deepEqual(battle0.units[2].pos, { x: 4, y: 2 });
      assert.equal(battle0.currentUnitId, 'p1_pikeman_0');
      assert.equal(battle0.round, 1);
      assert.deepEqual(battle0.mana, { p1: 9, p2: 9 });

      // Файрбол по гоблинам (5 → 2): затем по очереди инициативы ходят ОБА нейтральных стека —
      // гоблин (initiative 4) подходит (7,3) → (4,3), стрелок (8) подходит (4,2) → (1,2)
      const cast1 = await battleAction(roomId, clients, a, {
        type: 'spell',
        unitId: 'p1_pikeman_0',
        spell: 'fireball',
        targetId: 'neutral_goblin_0',
      });
      assert.equal(cast1.event, 'battle_update');
      assert.deepEqual(cast1.payload.actions, [
        { type: 'spell', unitId: 'p1_pikeman_0', spell: 'fireball', targetId: 'neutral_goblin_0' },
        { type: 'move', unitId: 'neutral_goblin_0', to: { x: 4, y: 3 } },
        { type: 'move', unitId: 'neutral_archer_1', to: { x: 1, y: 2 } },
      ]);
      assert.deepEqual(cast1.payload.battle.mana, { p1: 6, p2: 9 });
      assert.deepEqual(
        cast1.payload.battle.units.map((u) => [u.id, u.count]),
        [
          ['p1_pikeman_0', 10],
          ['neutral_goblin_0', 2],
          ['neutral_archer_1', 2],
        ]
      );
      assert.equal(cast1.payload.battle.round, 2);
      assert.equal(cast1.payload.battle.currentUnitId, 'p1_pikeman_0');
      assert.equal(cast1.payload.finalBattle, undefined);

      // Второй файрбол добивает стек гоблинов (2 → 0), но бой продолжается: стрелки живы
      const cast2 = await battleAction(roomId, clients, a, {
        type: 'spell',
        unitId: 'p1_pikeman_0',
        spell: 'fireball',
        targetId: 'neutral_goblin_0',
      });
      assert.equal(cast2.event, 'battle_update');
      assert.deepEqual(cast2.payload.actions, [
        { type: 'spell', unitId: 'p1_pikeman_0', spell: 'fireball', targetId: 'neutral_goblin_0' },
        { type: 'attack', unitId: 'neutral_archer_1', targetId: 'p1_pikeman_0' },
      ]);
      // выстрел стрелков 2: floor(2 × 5 × 6 / (5 × 5)) = 2 → 10 − 2 = 8
      assert.deepEqual(
        cast2.payload.battle.units.map((u) => [u.id, u.count]),
        [
          ['p1_pikeman_0', 8],
          ['neutral_archer_1', 2],
        ]
      );
      assert.equal(cast2.payload.battle.round, 3);
      assert.deepEqual(cast2.payload.battle.mana, { p1: 3, p2: 9 });
      assert.equal(cast2.payload.battle.monsterTileIndex, 80);
      assert.equal(cast2.payload.finalBattle, undefined);

      // Третий файрбол добивает последний стек — только теперь победа и возврат на карту
      const won = await battleAction(roomId, clients, a, {
        type: 'spell',
        unitId: 'p1_pikeman_0',
        spell: 'fireball',
        targetId: 'neutral_archer_1',
      });
      assert.equal(won.event, 'state_update');
      assert.equal(won.payload.actionId, 5); // 2 × move_hero + 2 × end_turn (бюджет G1.1) + finishBattle
      assert.equal(won.payload.state.phase, 'adventure');
      assert.equal(won.payload.state.battle, null);
      assert.equal(won.payload.finalBattle.ended, 'attacker_wins');
      assert.deepEqual(won.payload.finalBattle.actions, [
        { type: 'spell', unitId: 'p1_pikeman_0', spell: 'fireball', targetId: 'neutral_archer_1' },
      ]);
      assert.deepEqual(
        won.payload.finalBattle.battle.units.map((u) => [u.id, u.count]),
        [['p1_pikeman_0', 8]]
      );

      // тайл стража (8,3) очищен целиком (весь смешанный отряд), герой встал на него
      const tile = won.payload.state.map.tiles[80];
      assert.equal(tile.object, null);
      assert.equal(tile.monster, null);
      assert.deepEqual(won.payload.state.players[0].hero.pos, { x: 8, y: 3 });
      assert.deepEqual(won.payload.state.players[0].hero.army, [{ type: 'pikeman', count: 8 }]);
      assert.equal(won.payload.state.players[0].hero.mana, 0); // 9 − 3 × 3 (три файрбола)

      // соседний страж (8,5) не затронут: его смешанный отряд на месте
      assert.deepEqual(won.payload.state.map.tiles[128].monster, {
        stacks: [
          { type: 'goblin', count: 3 },
          { type: 'goblin', count: 3 },
          { type: 'archer', count: 2 },
        ],
      });

      a.close();
      b.close();
    });

    it('битый URI от сканеров: тихий 400 без стектрейса, статика и /health живы', async () => {
      const broken = await rawGet(port, '/%E0%A4%A');
      assert.equal(broken.status, 400, 'битый процентный URI → 400');
      assert.equal(broken.body, '', 'тело ответа пустое');

      const truncated = await rawGet(port, '/%');
      assert.equal(truncated.status, 400, 'оборванный процентный URI → 400');

      const nonsense = await rawGet(port, '/%zz/index.html');
      assert.equal(nonsense.status, 400, 'недопустимая hex-пара → 400');

      // Сервер жив: health-check и статика отвечают как обычно.
      const health = await fetch(`http://127.0.0.1:${port}/health`);
      assert.equal(health.status, 200);
      assert.deepEqual(await health.json(), { status: 'ok' });
      const index = await fetch(`http://127.0.0.1:${port}/`);
      assert.equal(index.status, 200);

      // Error-middleware после express.static гасит ошибку молча: стектрейса в логах нет.
      await sleep(80);
      const errors = server.getErrors();
      assert.equal(/URIError/.test(errors), false, 'в stderr нет URIError');
      assert.equal(
        /at decode|at SendStream|at serveStatic/.test(errors),
        false,
        'в stderr нет стектрейса статики'
      );
    });

  }
);


