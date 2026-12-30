// Ступень T, шаг T2 — test/ai_lobby.test.js.
// Выбор сложности ИИ в стартовом лобби и интеграция с комнатами:
// 1. rooms.js — room.difficulty, снапшот, «Реванш», список идущих партий.
// 2. server.js — difficulty в join_room, advanceBotTurn и payload'ах AI-комнаты.
// 3. Клиент — переключатель в #lobby, localStorage cm:ai-difficulty, подписи RU/EN.
// 4. Сокет-интеграция на дочернем сервере (PORT=0, SNAPSHOT_DISABLED=1).

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const PROJECT_ROOT = path.join(__dirname, '..');
const rooms = require('../server/rooms');

// Глобальный WebSocket есть в Node 21+/22; на Node 20 сокет-тесты пропускаются.
const WS_AVAILABLE = typeof globalThis.WebSocket === 'function';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readPublic(name) {
  return fs.readFileSync(path.join(PROJECT_ROOT, 'public', name), 'utf8');
}

function readServer(name) {
  return fs.readFileSync(path.join(PROJECT_ROOT, 'server', name), 'utf8');
}

// ===========================================================================
// 1. Комнаты: сложность бота в server/rooms.js
// ===========================================================================

describe('T2: rooms — сложность бота в AI-комнате', () => {
  it('joinRoom: difficulty сохраняется, без выбора — прежний easy, мусор → easy', () => {
    rooms.joinRoom('cm-t2-hard', 'sock-t2-1', 'sess-t2-1', { vsAi: true, difficulty: 'hard' });
    assert.equal(rooms.getRoom('cm-t2-hard').difficulty, 'hard');

    rooms.joinRoom('cm-t2-normal', 'sock-t2-2', 'sess-t2-2', { vsAi: true, difficulty: 'normal' });
    assert.equal(rooms.getRoom('cm-t2-normal').difficulty, 'normal');

    rooms.joinRoom('cm-t2-default', 'sock-t2-3', 'sess-t2-3', { vsAi: true });
    assert.equal(rooms.getRoom('cm-t2-default').difficulty, 'easy');

    rooms.joinRoom('cm-t2-bad', 'sock-t2-4', 'sess-t2-4', { vsAi: true, difficulty: 'pro' });
    assert.equal(rooms.getRoom('cm-t2-bad').difficulty, 'easy');
  });

  it('PvP-комната сложность не получает (difficulty в options игнорируется)', () => {
    rooms.joinRoom('cm-t2-pvp', 'sock-t2-5', 'sess-t2-5', { difficulty: 'hard' });
    const room = rooms.getRoom('cm-t2-pvp');
    assert.equal('difficulty' in room, false);
    assert.equal(rooms.roomDifficulty(room), 'easy');

    rooms.joinRoom('cm-t2-pvp', 'sock-t2-6', 'sess-t2-6');
    assert.equal('difficulty' in rooms.getRoom('cm-t2-pvp'), false);
    assert.equal(rooms.roomDifficulty(rooms.getRoom('cm-t2-pvp')), 'easy');
  });

  it('exportRooms/importRooms: difficulty только у AI-комнат, старый снапшот → easy', () => {
    const exported = rooms.exportRooms().find((entry) => entry.roomId === 'cm-t2-hard');
    assert.equal(exported.vsAi, true);
    assert.equal(exported.difficulty, 'hard');

    const pvp = rooms.exportRooms().find((entry) => entry.roomId === 'cm-t2-pvp');
    assert.equal('difficulty' in pvp, false, 'PvP-снапшот не меняется');

    const restored = rooms.importRooms([JSON.parse(JSON.stringify(exported))]);
    assert.equal(restored.restored, 1);
    assert.equal(restored.skipped, 0);
    assert.equal(rooms.getRoom('cm-t2-hard').difficulty, 'hard');

    // старый AI-снапшот без поля difficulty получает 'easy' (прежнее поведение)
    const legacy = rooms.importRooms([
      {
        roomId: 'cm-t2-legacy',
        started: true,
        vsAi: true,
        state: JSON.parse(JSON.stringify(rooms.getRoom('cm-t2-hard').state)),
        players: [
          { id: 'p1', sessionId: 'sess-t2-legacy', color: 'blue' },
          { id: 'p2', sessionId: null, color: 'red', isAi: true },
        ],
      },
    ]);
    assert.equal(legacy.restored, 1);
    assert.equal(rooms.getRoom('cm-t2-legacy').difficulty, 'easy');
  });

  it('restartRoom («Реванш») сохраняет сложность бота', () => {
    const room = rooms.getRoom('cm-t2-normal');
    room.state.phase = 'gameOver';
    room.state.winnerId = 'p1';
    const res = rooms.restartRoom('cm-t2-normal');
    assert.equal(res.error, undefined);
    assert.equal(room.vsAi, true);
    assert.equal(room.difficulty, 'normal');
    assert.equal(room.state.phase, 'adventure');
  });

  it('listLiveRooms: difficulty у AI-комнат, у PvP-комнат поля нет', () => {
    const list = rooms.listLiveRooms();
    const hard = list.find((entry) => entry.roomId === 'cm-t2-hard');
    assert.equal(hard.vsAi, true);
    assert.equal(hard.difficulty, 'hard');

    const normal = list.find((entry) => entry.roomId === 'cm-t2-normal');
    assert.equal(normal.difficulty, 'normal');

    const pvp = list.find((entry) => entry.roomId === 'cm-t2-pvp');
    assert.equal(pvp.vsAi, false);
    assert.equal('difficulty' in pvp, false, 'PvP-элемент списка прежний');
  });
});

// ===========================================================================
// 2. Статика: сервер, клиент, разметка, стили и словари
// ===========================================================================

describe('T2: статика — проводка difficulty в сервере, клиенте и разметке', () => {
  it('server.js: difficulty читается в join_room, уходит в advanceBotTurn и payload AI-комнат', () => {
    const server = readServer('server.js');
    assert.match(server, /const difficulty = payload \? payload\.difficulty : undefined;/);
    assert.match(server, /const difficultyOptions = \{ vsAi, difficulty \};/);
    assert.match(server, /rooms\.joinRoom\(roomId, socket\.id, sessionId, difficultyOptions\)/);
    assert.match(server, /function botOptionsFor\(room\) \{/);
    assert.match(
      server,
      /return \{ \.\.\.battleOptionsFor\(room\), difficulty: room && room\.difficulty \};/
    );
    assert.match(server, /aiTurn\.advanceBotTurn\(room\.state, undefined, botOptionsFor\(room\)\)/);
    assert.match(
      server,
      /room\.vsAi === true \? \{ difficulty: rooms\.roomDifficulty\(room\) \} : \{\}/
    );
    assert.match(
      server,
      /if \(room\.vsAi === true\) startPayload\.difficulty = rooms\.roomDifficulty\(room\);/
    );
    assert.match(server, /\[lobby\] ai difficulty room=\$\{roomId\} difficulty=/);
    // PvP-ветки и прежние вызовы не сломаны
    assert.match(server, /rooms\.joinRoom\(roomId, socket\.id, sessionId, \{ vsAi \}\)/);
    assert.match(
      server,
      /room\.vsAi === true \? \{ state: room\.state, vsAi: true \} : \{ state: room\.state \}/
    );
    assert.match(server, /emit\('game_start', \{ state: room\.state, restarted: true \}\)/);
  });

  it('rooms.js: normalizeDifficulty из ai.js, поля difficulty только для AI-комнат', () => {
    const src = readServer('rooms.js');
    assert.match(src, /const ai = require\('\.\/ai'\)/);
    assert.match(src, /room\.difficulty = ai\.normalizeDifficulty\(options && options\.difficulty\)/);
    assert.match(
      src,
      /if \(room\.vsAi === true\) entry\.difficulty = ai\.normalizeDifficulty\(room\.difficulty\);/
    );
    assert.match(
      src,
      /if \(restoredRoom\.vsAi === true\) restoredRoom\.difficulty = ai\.normalizeDifficulty\(item\.difficulty\);/
    );
    assert.match(
      src,
      /if \(room\.vsAi === true\) room\.difficulty = ai\.normalizeDifficulty\(room\.difficulty\);/
    );
    assert.match(src, /function roomDifficulty\(room\) \{/);
    assert.match(src, /\n  roomDifficulty,/);
    // прежние инварианты I3/P1/N2
    assert.match(src, /if \(room\.vsAi === true\) entry\.vsAi = true;/);
    assert.match(src, /restoredRoom\.vsAi = true/);
  });

  it('index.html: переключатель сложности в #lobby, по умолчанию «Опытный» (normal)', () => {
    const html = readPublic('index.html');
    assert.match(html, /id="lobby-ai-difficulty"[^>]*role="group"[^>]*aria-label="Сложность ИИ"/);
    assert.match(html, /data-i18n="lobby\.difficultyLabel">Сложность ИИ</);
    assert.match(
      html,
      /id="lobby-ai-easy"[^>]*data-difficulty="easy"[^>]*aria-pressed="false"[^>]*data-i18n="lobby\.difficultyEasy"[^>]*>Новичок</
    );
    assert.match(
      html,
      /id="lobby-ai-normal"[^>]*data-difficulty="normal"[^>]*aria-pressed="true"[^>]*data-i18n="lobby\.difficultyNormal"[^>]*>Опытный</
    );
    assert.match(
      html,
      /id="lobby-ai-hard"[^>]*data-difficulty="hard"[^>]*aria-pressed="false"[^>]*data-i18n="lobby\.difficultyHard"[^>]*>Ветеран</
    );
    const formAt = html.indexOf('id="lobby-form"');
    const switchAt = html.indexOf('id="lobby-ai-difficulty"');
    const vsAiAt = html.indexOf('id="lobby-vs-ai"');
    assert.ok(formAt >= 0 && switchAt > formAt, 'переключатель внутри формы лобби');
    assert.ok(vsAiAt > switchAt, 'кнопка «Играть против ИИ» идёт после переключателя');
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, 'id в index.html не дублируются');
  });

  it('style.css: блок «Ступень T2» и активная кнопка сложности', () => {
    const css = readPublic('style.css');
    assert.match(css, /Ступень T2: переключатель сложности ИИ/);
    for (const selector of [
      '#lobby-ai-difficulty,',
      '.lobby-ai-difficulty {',
      '.lobby-ai-difficulty-label {',
      '.lobby-difficulty-btn {',
      '.lobby-difficulty-btn[aria-pressed="true"] {',
      '.lobby-difficulty-btn:focus-visible {',
    ]) {
      assert.ok(css.includes(selector), `есть селектор ${selector}`);
    }
  });

  it('client.js: localStorage cm:ai-difficulty, передача в join_room и подпись бота', () => {
    const client = readPublic('client.js');
    assert.match(
      client,
      /const lobbyAiDifficultyEl = document\.getElementById\('lobby-ai-difficulty'\)/
    );
    assert.match(client, /const AI_DIFFICULTY_STORAGE_KEY = 'cm:ai-difficulty';/);
    assert.match(client, /const AI_DIFFICULTY_DEFAULT = 'normal';/);
    assert.match(client, /function normalizeAiDifficulty\(value\) \{/);
    assert.match(client, /function readAiDifficultyPref\(\) \{/);
    assert.match(client, /function saveAiDifficultyPref\(difficulty\) \{/);
    assert.match(client, /window\.localStorage\.getItem\(AI_DIFFICULTY_STORAGE_KEY\)/);
    assert.match(client, /window\.localStorage\.setItem\(AI_DIFFICULTY_STORAGE_KEY, difficulty\)/);
    assert.match(client, /let aiDifficulty = readAiDifficultyPref\(\);/);
    assert.match(client, /function applyAiDifficulty\(value\) \{/);
    assert.match(client, /function updateLobbyDifficultyButtons\(\) \{/);
    assert.match(client, /function aiPlayerLabel\(\) \{/);
    assert.match(client, /if \(vsAiMode\) payload\.difficulty = aiDifficulty;/);
    assert.match(
      client,
      /if \(vsAiMode && activeId === 'p2'\) turnEl\.textContent = aiPlayerLabel\(\);/
    );
    assert.match(
      client,
      /t\('lobby\.liveVsAiDifficulty', \{ difficulty: aiDifficultyName\(info\.difficulty\) \}\)/
    );
    assert.match(
      client,
      /if \(payload\.difficulty\) aiDifficulty = normalizeAiDifficulty\(payload\.difficulty\);/
    );
    assert.match(client, /difficulty: aiDifficulty \}/);
    assert.match(client, /updateLobbyDifficultyButtons\(\);/);
    // старые инварианты лобби и статуса не сломаны
    assert.match(client, /if \(vsAiMode && activeId === 'p2'\) turnEl\.textContent = 'p2 \(ИИ\)'/);
    assert.match(client, /\{ roomId, sessionId: activeSessionId, vsAi: true \}/);
    assert.match(
      client,
      /if \(lobbyRandomMapInput && lobbyRandomMapInput\.checked\) payload\.randomMap = true;/
    );
  });

  it('i18n.js: ключи сложности RU/EN, подписи «Новичок/Опытный/Ветеран» и «p2 (ИИ · …)»', async () => {
    const i18n = await import(pathToFileURL(path.join(PROJECT_ROOT, 'public', 'i18n.js')).href);
    const keys = [
      'lobby.difficultyLabel',
      'lobby.difficultyAria',
      'lobby.difficultyEasy',
      'lobby.difficultyNormal',
      'lobby.difficultyHard',
      'lobby.liveVsAiDifficulty',
      'player.aiDifficulty',
    ];
    for (const key of keys) {
      assert.equal(i18n.hasKey('ru', key), true, `ru: ${key}`);
      assert.equal(i18n.hasKey('en', key), true, `en: ${key}`);
    }
    assert.deepEqual(
      Object.keys(i18n.DICTIONARIES.en).sort(),
      Object.keys(i18n.DICTIONARIES.ru).sort(),
      'наборы ключей ru и en совпадают'
    );

    assert.equal(i18n.t('lobby.difficultyEasy', {}, 'ru'), 'Новичок');
    assert.equal(i18n.t('lobby.difficultyNormal', {}, 'ru'), 'Опытный');
    assert.equal(i18n.t('lobby.difficultyHard', {}, 'ru'), 'Ветеран');
    assert.equal(i18n.t('lobby.difficultyEasy', {}, 'en'), 'Easy');
    assert.equal(i18n.t('lobby.difficultyNormal', {}, 'en'), 'Normal');
    assert.equal(i18n.t('lobby.difficultyHard', {}, 'en'), 'Hard');

    const ruHard = i18n.t('lobby.difficultyHard', {}, 'ru');
    const enHard = i18n.t('lobby.difficultyHard', {}, 'en');
    assert.equal(i18n.t('player.aiDifficulty', { difficulty: ruHard }, 'ru'), 'p2 (ИИ · Ветеран)');
    assert.equal(i18n.t('player.aiDifficulty', { difficulty: enHard }, 'en'), 'p2 (AI · Hard)');
    assert.equal(i18n.t('player.aiDifficulty', { difficulty: 'Hard' }, 'en'), 'p2 (AI · Hard)');
    assert.equal(
      i18n.t('lobby.liveVsAiDifficulty', { difficulty: ruHard }, 'ru'),
      'против ИИ · Ветеран'
    );
    assert.equal(
      i18n.t('lobby.liveVsAiDifficulty', { difficulty: enHard }, 'en'),
      'vs AI · Hard'
    );
    for (const key of keys) {
      assert.equal(/[А-Яа-яЁё]/.test(i18n.DICTIONARIES.en[key]), false, `en[${key}] без кириллицы`);
    }
  });
});

// ===========================================================================
// 3. Сокет-интеграция (дочерний сервер на PORT=0, как в test/ai_room.test.js)
// ===========================================================================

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
      env: { ...process.env, PORT: '0', SNAPSHOT_DISABLED: '1', GRACE_MS: '60000', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer = null;

    const fail = (error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        child.kill();
      } catch (err) {
        /* ignore */
      }
      reject(error);
    };

    timer = setTimeout(() => fail(new Error('сервер не стартовал за 15 c')), 15000);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      if (settled) return;
      const match = /TBS_PORT=(\d+)/.exec(stdout);
      if (!match) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        port: Number(match[1]),
        output: () => stdout,
        stop: () =>
          new Promise((done) => {
            if (child.exitCode !== null) {
              done();
              return;
            }
            child.once('exit', () => done());
            child.kill();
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

    child.once('exit', (code) => fail(new Error('сервер завершился до старта (code=' + code + '): ' + stderr)));
  });
}

async function waitForHttp(port, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch('http://127.0.0.1:' + port + '/');
      if (res.ok) return;
      lastError = new Error('HTTP ' + res.status);
    } catch (err) {
      lastError = err;
    }
    await sleep(50);
  }
  throw lastError || new Error('сервер не ответил по HTTP');
}

async function waitForOutput(server, pattern, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pattern.test(server.output())) return true;
    await sleep(30);
  }
  return pattern.test(server.output());
}

// Минимальный клиент Socket.IO v4 поверх встроенного WebSocket (Engine.IO v4, transport=ws).
class IoSocket {
  constructor(port, { timeoutMs = 5000 } = {}) {
    this.timeoutMs = timeoutMs;
    this.messages = [];
    this.waiters = [];
    this.closedByTest = false;
    this.ws = new WebSocket('ws://127.0.0.1:' + port + '/socket.io/?EIO=4&transport=websocket');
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
    const index = this.waiters.findIndex((w) => w.events.includes(event));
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

  nextAny(events, { timeoutMs = this.timeoutMs } = {}) {
    const list = Array.isArray(events) ? events : [events];
    const index = this.messages.findIndex((m) => list.includes(m.event));
    if (index !== -1) return Promise.resolve(this.messages.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = { events: list, resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        const i = this.waiters.indexOf(waiter);
        if (i !== -1) this.waiters.splice(i, 1);
        reject(new Error('timeout: не пришло ' + list.join(' | ')));
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }

  async next(event, options) {
    const message = await this.nextAny([event], options);
    return message.payload;
  }

  emit(event, payload) {
    this.ws.send('42' + JSON.stringify([event, payload]));
  }

  has(event) {
    return this.messages.some((m) => m.event === event);
  }

  drain() {
    this.messages.length = 0;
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

describe('socket: difficulty в join_room, payload AI-комнаты и liveRooms', { skip: !WS_AVAILABLE }, () => {
  let server = null;
  let port = 0;
  const clients = [];

  async function open() {
    const client = await connect(port);
    clients.push(client);
    return client;
  }

  async function apiStats() {
    const res = await fetch('http://127.0.0.1:' + port + '/api/stats', { cache: 'no-store' });
    assert.equal(res.ok, true);
    return res.json();
  }

  before(async () => {
    server = await startServer();
    port = server.port;
    await waitForHttp(port);
  });

  after(async () => {
    for (const client of clients) client.close();
    if (server) await server.stop();
  });

  it('join_room { vsAi: true, difficulty: "hard" } → room_joined, game_start и liveRooms со сложностью', async () => {
    const roomId = 'cm-t2-s1';
    const client = await open();
    client.emit('join_room', { roomId, sessionId: 'sess-t2-s1', vsAi: true, difficulty: 'hard' });
    const joined = await client.nextAny(['room_joined', 'action_rejected']);
    assert.equal(joined.event, 'room_joined', 'ожидался room_joined');
    assert.deepEqual(joined.payload, {
      playerId: 'p1',
      roomId,
      waiting: false,
      reconnected: false,
      vsAi: true,
      difficulty: 'hard',
    });
    await client.next('room_colors');
    const start = await client.next('game_start');
    assert.equal(start.vsAi, true);
    assert.equal(start.difficulty, 'hard');
    assert.equal(start.state.currentPlayerId, 'p1');

    const stats = await apiStats();
    const live = stats.liveRooms.find((entry) => entry.roomId === roomId);
    assert.equal(live.vsAi, true);
    assert.equal(live.difficulty, 'hard');

    assert.ok(
      await waitForOutput(server, /\[lobby\] ai difficulty room=cm-t2-s1 difficulty=hard/, 1500),
      'лог сложности бота в server.js'
    );
  });

  it('PvP: difficulty не попадает в room_joined/game_start/liveRooms (payload прежний)', async () => {
    const roomId = 'cm-t2-s2';
    const a = await open();
    a.emit('join_room', { roomId, sessionId: 'sess-t2-s2a' });
    const joinedA = await a.nextAny(['room_joined', 'action_rejected']);
    assert.deepEqual(joinedA.payload, {
      playerId: 'p1',
      roomId,
      waiting: true,
      reconnected: false,
    });
    await a.next('room_colors');

    const b = await open();
    // даже если клиент прислал difficulty в PvP-комнату, сервер её игнорирует
    b.emit('join_room', { roomId, sessionId: 'sess-t2-s2b', difficulty: 'hard' });
    const joinedB = await b.nextAny(['room_joined', 'action_rejected']);
    assert.deepEqual(joinedB.payload, {
      playerId: 'p2',
      roomId,
      waiting: false,
      reconnected: false,
    });

    const startA = await a.next('game_start');
    assert.equal('vsAi' in startA, false, 'PvP game_start без vsAi');
    assert.equal('difficulty' in startA, false, 'PvP game_start без difficulty');

    const stats = await apiStats();
    const live = stats.liveRooms.find((entry) => entry.roomId === roomId);
    assert.equal('difficulty' in live, false, 'PvP liveRooms без difficulty');
  });

  it('ход бота в комнате hard отрабатывает с переданной сложностью', async () => {
    const roomId = 'cm-t2-s3';
    const client = await open();
    client.emit('join_room', {
      roomId,
      sessionId: 'sess-t2-s3',
      vsAi: true,
      difficulty: 'hard',
      rulesVersion: 1,
    });
    const joined = await client.nextAny(['room_joined', 'action_rejected']);
    assert.equal(joined.event, 'room_joined');
    assert.equal(joined.payload.difficulty, 'hard');
    await client.next('room_colors');
    const start = await client.next('game_start');
    assert.equal(start.difficulty, 'hard');

    // Ход человека → бот отвечает (сложность пробрасывается в advanceBotTurn).
    client.emit('action', { roomId, action: { type: 'end_turn' } });
    const upd = await client.next('state_update');
    assert.equal(upd.state.currentPlayerId, 'p2');
    client.emit('animation_complete', { roomId, actionId: upd.actionId });

    const botEvent = await client.nextAny(['state_update', 'battle_update', 'game_over'], {
      timeoutMs: 8000,
    });
    if (botEvent.event === 'state_update') {
      assert.ok(
        Array.isArray(botEvent.payload.botActions) && botEvent.payload.botActions.length > 0,
        'бот отыграл ход'
      );
    }
    assert.ok(
      await waitForOutput(server, /\[ai\] room=cm-t2-s3 event=/, 2000),
      'лог шага бота'
    );
  });
});
