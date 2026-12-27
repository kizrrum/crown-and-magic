// Ступень G4 — test/lobby.test.js.
// Лобби: чистые помощники (public/lobby_view.js), комнаты (server/rooms.js: цвета знамён,
// «Новая игра»), сокет-сценарий choose_color / restart_game, тайтлы Crown & Magic.

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const PROJECT_ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(PROJECT_ROOT, 'public');
const WS_AVAILABLE = typeof globalThis.WebSocket === 'function';
const rooms = require('../server/rooms');
const engine = require('../server/engine');

function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let lobby = null;

before(async () => {
  lobby = await import(pathToFileURL(path.join(PUBLIC_DIR, 'lobby_view.js')).href);
});

describe('lobby_view.js — код комнаты и ссылка-приглашение', () => {
  it('normalizeRoomCode: trim, нижний регистр, невалидный ввод -> пустая строка', () => {
    assert.equal(lobby.normalizeRoomCode(' CM-4821 '), 'cm-4821');
    assert.equal(lobby.normalizeRoomCode('test'), 'test');
    assert.equal(lobby.normalizeRoomCode('cm-1111'), 'cm-1111');
    const bad = ['', '   ', 'a', '-abc', 'cm 4821', 'комната', 'cm_1', 'x'.repeat(25), null, undefined, 42, {}];
    for (const value of bad) {
      assert.equal(lobby.normalizeRoomCode(value), '', 'невалидный код: ' + String(value));
    }
  });


  it('isValidRoomCode: границы длины и допустимые символы', () => {
    assert.equal(lobby.isValidRoomCode('ab'), true);
    assert.equal(lobby.isValidRoomCode('cm-4821'), true);
    assert.equal(lobby.isValidRoomCode('a'.repeat(24)), true);
    assert.equal(lobby.isValidRoomCode('a'.repeat(25)), false);
    assert.equal(lobby.isValidRoomCode('a'), false);
    assert.equal(lobby.isValidRoomCode('9lives'), true);
    assert.equal(lobby.isValidRoomCode('-dash'), false);
    assert.equal(lobby.isValidRoomCode(null), false);
    assert.equal(lobby.isValidRoomCode(123), false);
  });

  it('roomCodeFromBytes: cm-XXXX из двух байт, устойчив к мусору', () => {
    assert.equal(lobby.roomCodeFromBytes([0x10, 0x10]), 'cm-5112');
    assert.equal(lobby.roomCodeFromBytes([0, 0]), 'cm-1000');
    assert.equal(lobby.roomCodeFromBytes([0xff, 0xff]), 'cm-3535');
    assert.equal(lobby.roomCodeFromBytes([]), 'cm-1000');
    assert.equal(lobby.roomCodeFromBytes(null), 'cm-1000');
    assert.equal(lobby.roomCodeFromBytes([0, Number.NaN]), 'cm-1000');
    for (const bytes of [[1, 2], [0x80, 0x00], [0xfe, 0xdc]]) {
      assert.match(lobby.roomCodeFromBytes(bytes), /^cm-\d{4}$/);
    }
  });

  it('generateRoomCode: детерминирован по rng и всегда cm-XXXX', () => {
    assert.equal(lobby.generateRoomCode(() => 0), 'cm-1000');
    assert.equal(lobby.generateRoomCode(() => 0.5), 'cm-5500');
    assert.equal(lobby.generateRoomCode(() => 0.999999), 'cm-9999');
    assert.equal(lobby.generateRoomCode(), 'cm-1000');
    assert.equal(lobby.generateRoomCode(() => 2), 'cm-1000');
    assert.equal(lobby.generateRoomCode(() => Number.NaN), 'cm-1000');
    assert.match(lobby.generateRoomCode(() => 0.123456), /^cm-[1-9]\d{3}$/);
    assert.equal(lobby.ROOM_CODE_PREFIX, 'cm-');
  });

  it('inviteUrl: origin + pathname + ?room=<code>', () => {
    const loc = { origin: 'http://localhost:3000', pathname: '/' };
    assert.equal(lobby.inviteUrl(loc, 'cm-4821'), 'http://localhost:3000/?room=cm-4821');
    assert.equal(lobby.inviteUrl(loc, ' CM-4821 '), 'http://localhost:3000/?room=cm-4821');
    assert.equal(lobby.inviteUrl(loc, ''), 'http://localhost:3000/');
    assert.equal(lobby.inviteUrl(loc, 'плохой код'), 'http://localhost:3000/');
    assert.equal(lobby.inviteUrl({}, 'cm-1'), '/?room=cm-1');
    assert.equal(lobby.inviteUrl(null, 'cm-1'), '/?room=cm-1');
  });

  it('roomRejectedMessage: явная подсказка для идущей и заполненной комнаты', () => {
    assert.equal(
      lobby.roomRejectedMessage('room_already_started', 'test'),
      'Комната “test” уже идёт. Создайте новую комнату или введите другой код.'
    );
    assert.equal(
      lobby.roomRejectedMessage('room_already_started', ' CM-4821 '),
      'Комната “cm-4821” уже идёт. Создайте новую комнату или введите другой код.'
    );
    assert.equal(
      lobby.roomRejectedMessage('room_full', 'test'),
      'Комната “test” заполнена. Создайте новую комнату или введите другой код.'
    );
    assert.equal(
      lobby.roomRejectedMessage('room_already_started', ''),
      'Комната уже идёт. Создайте новую комнату или введите другой код.'
    );
    assert.equal(
      lobby.roomRejectedMessage('room_full', null),
      'Комната заполнена. Создайте новую комнату или введите другой код.'
    );
    for (const reason of ['color_taken', 'bad_action', 'roomId is required', '', null, undefined]) {
      assert.equal(lobby.roomRejectedMessage(reason, 'test'), '', 'прочие причины: ' + String(reason));
    }
  });

  it('stripRoomFromLocation: убирает только ?room=, сохраняя путь, параметры и hash', () => {
    assert.equal(lobby.stripRoomFromLocation({ pathname: '/', search: '?room=test', hash: '' }), '/');
    assert.equal(
      lobby.stripRoomFromLocation({ pathname: '/', search: '?room=test&x=1', hash: '#h' }),
      '/?x=1#h'
    );
    assert.equal(
      lobby.stripRoomFromLocation({ pathname: '/game', search: '?foo=1&room=cm-4821&bar=2', hash: '#top' }),
      '/game?foo=1&bar=2#top'
    );
    assert.equal(lobby.stripRoomFromLocation({ pathname: '/', search: '?room=test' }), '/');
    assert.equal(lobby.stripRoomFromLocation({ pathname: '/', search: '', hash: '#x' }), '/#x');
    assert.equal(lobby.stripRoomFromLocation({ search: '?a=1' }), '/?a=1');
    assert.equal(lobby.stripRoomFromLocation(null), '/');
    assert.equal(lobby.stripRoomFromLocation(undefined), '/');
    assert.equal(lobby.stripRoomFromLocation({}), '/');
    // Исходный объект не мутируется
    const loc = { pathname: '/play', search: '?room=test&x=1', hash: '#h' };
    const before = JSON.stringify(loc);
    assert.equal(lobby.stripRoomFromLocation(loc), '/play?x=1#h');
    assert.equal(JSON.stringify(loc), before);
  });
});


describe('lobby_view.js — палитра цветов и чистота модуля', () => {
  it('свой цвет подсвечен, цвет соперника заблокирован', () => {
    const view = lobby.paletteView({ p1: 'blue', p2: 'red' }, 'p1');
    assert.equal(view.myColor, 'blue');
    assert.equal(view.opponentColor, 'red');
    assert.equal(view.swatches.length, 4);
    const byColor = {};
    for (const swatch of view.swatches) byColor[swatch.color] = swatch;
    assert.equal(byColor.blue.selected, true);
    assert.equal(byColor.blue.disabled, false);
    assert.equal(byColor.red.disabled, true);
    assert.equal(byColor.red.selected, false);
    assert.equal(byColor.green.disabled, false);
    assert.equal(byColor.gold.disabled, false);
    assert.equal(byColor.green.label, 'Зелёный');
    assert.equal(byColor.gold.label, 'Золотой');
    assert.deepEqual(view.swatches.map((s) => s.color), ['blue', 'red', 'green', 'gold']);
  });

  it('отсутствующий соперник не блокирует цвет (лобби ждёт второго игрока)', () => {
    const view = lobby.paletteView({ p1: 'blue', p2: null }, 'p1');
    assert.equal(view.opponentColor, null);
    assert.equal(view.swatches.some((s) => s.disabled), false);
    assert.equal(view.swatches.find((s) => s.color === 'blue').selected, true);
  });

  it('дефолты для пустой комнаты и игрок вне комнаты', () => {
    const p1 = lobby.paletteView({}, 'p1');
    assert.equal(p1.myColor, 'blue');
    assert.equal(p1.opponentColor, null);
    const p2 = lobby.paletteView({ p1: 'green', p2: 'red' }, 'p2');
    assert.equal(p2.myColor, 'red');
    assert.equal(p2.opponentColor, 'green');
    assert.equal(p2.swatches.find((s) => s.color === 'green').disabled, true);
    assert.equal(p2.swatches.find((s) => s.color === 'red').selected, true);
    const nobody = lobby.paletteView({ p1: 'blue', p2: 'red' }, null);
    assert.equal(nobody.myColor, null);
    assert.equal(nobody.opponentColor, null);
    assert.equal(nobody.swatches.some((s) => s.selected || s.disabled), false);
  });

  it('модуль чистый: без Math.random, DOM, таймеров и Date', () => {
    const src = readPublic('lobby_view.js');
    const banned = [/Math\s*\.\s*random/, /document\s*\./, /window\s*\./, /Date\s*\./, /setTimeout/, /setInterval/];
    for (const pattern of banned) {
      assert.equal(pattern.test(src), false, 'lobby_view.js не должен содержать ' + pattern);
    }
    assert.match(src, /from '\.\/player_colors\.js'/);
  });
});


describe('rooms.js — цвета знамён и «Новая игра»', () => {
  it('joinRoom: p1 ждёт соперника, цвет по умолчанию, p2 запускает партию', () => {
    const first = rooms.joinRoom('cm-g4-a', 'sock-a1', 'sess-a1');
    assert.equal(first.playerId, 'p1');
    assert.equal(first.waiting, true);
    assert.deepEqual(rooms.roomColors(first.room), { p1: 'blue', p2: null });

    const second = rooms.joinRoom('cm-g4-a', 'sock-a2', 'sess-a2');
    assert.equal(second.playerId, 'p2');
    assert.equal(second.waiting, false);
    assert.deepEqual(rooms.roomColors(second.room), { p1: 'blue', p2: 'red' });
    assert.deepEqual(
      second.room.state.players.map((p) => p.id + ':' + p.color + ':' + p.socketId),
      ['p1:blue:sock-a1', 'p2:red:sock-a2']
    );
  });

  it('chooseColor: выбор в лобби, color_taken, bad_action, no_room, not_in_room', () => {
    rooms.joinRoom('cm-g4-b', 'sock-b1', 'sess-b1');
    assert.deepEqual(rooms.chooseColor('cm-g4-b', 'p1', 'green'), {
      colors: { p1: 'green', p2: null },
      playerId: 'p1',
    });

    rooms.joinRoom('cm-g4-b', 'sock-b2', 'sess-b2');
    assert.deepEqual(rooms.chooseColor('cm-g4-b', 'p2', 'green'), { error: 'color_taken' });
    assert.deepEqual(rooms.chooseColor('cm-g4-b', 'p2', 'purple'), { error: 'bad_action' });
    assert.deepEqual(rooms.chooseColor('cm-g4-b', 'p2', null), { error: 'bad_action' });
    assert.deepEqual(rooms.chooseColor('cm-g4-b', 'p3', 'gold'), { error: 'not_in_room' });
    assert.deepEqual(rooms.chooseColor('cm-g4-missing', 'p1', 'gold'), { error: 'no_room' });
    assert.deepEqual(rooms.chooseColor('cm-g4-b', 'p2', 'gold'), {
      colors: { p1: 'green', p2: 'gold' },
      playerId: 'p2',
    });
    // Выбор в лобби не трогает state: в партии цвет меняется действием choose_color
    assert.equal(rooms.getRoom('cm-g4-b').state.players.find((p) => p.id === 'p2').color, 'red');
  });

  it('roomColors: пустая комната — null у обоих', () => {
    assert.deepEqual(rooms.roomColors(null), { p1: null, p2: null });
    assert.deepEqual(rooms.roomColors({ players: [] }), { p1: null, p2: null });
  });


  it('restartRoom: только после gameOver, цвета и сокеты сохраняются', () => {
    rooms.joinRoom('cm-g4-c', 'sock-c1', 'sess-c1');
    rooms.chooseColor('cm-g4-c', 'p1', 'gold');
    const second = rooms.joinRoom('cm-g4-c', 'sock-c2', 'sess-c2');
    const room = second.room;
    const oldState = room.state;

    assert.deepEqual(rooms.restartRoom('cm-g4-c'), { error: 'wrong_phase' });

    room.state.phase = 'gameOver';
    room.state.winnerId = 'p1';
    room.animationLock = { actionId: 7, waitingFor: new Set(['sock-c1']), timer: setTimeout(() => {}, 1000) };
    const restarted = rooms.restartRoom('cm-g4-c');
    assert.notEqual(restarted.state, oldState, 'новая партия — новый state');
    assert.equal(restarted.state.phase, 'adventure');
    assert.equal(restarted.state.actionSeq, 0);
    assert.ok(restarted.state.winnerId == null, 'победитель сброшен');
    assert.equal(restarted.state.currentPlayerId, 'p1');
    assert.equal(room.animationLock, null);
    assert.deepEqual(
      restarted.state.players.map((p) => p.id + ':' + p.color + ':' + p.socketId),
      ['p1:gold:sock-c1', 'p2:red:sock-c2']
    );
  });

  it('restartRoom: no_room и no_game для незапущенной комнаты', () => {
    rooms.joinRoom('cm-g4-d', 'sock-d1', 'sess-d1');
    assert.deepEqual(rooms.restartRoom('cm-g4-missing'), { error: 'no_room' });
    assert.deepEqual(rooms.restartRoom('cm-g4-d'), { error: 'no_game' });
  });

  it('exportRooms/importRooms: цвета переживают снапшот, старые снапшоты — дефолт', () => {
    rooms.joinRoom('cm-g4-e', 'sock-e1', 'sess-e1');
    rooms.chooseColor('cm-g4-e', 'p1', 'green');
    const exported = rooms.exportRooms().find((item) => item.roomId === 'cm-g4-e');
    assert.deepEqual(exported.players, [{ id: 'p1', sessionId: 'sess-e1', color: 'green' }]);

    const legacy = rooms.importRooms([
      { roomId: 'cm-g4-f', started: false, state: null, players: [{ id: 'p2', sessionId: 'sess-f2' }] },
    ]);
    assert.equal(legacy.restored, 1);
    assert.deepEqual(rooms.roomColors(rooms.getRoom('cm-g4-f')), { p1: null, p2: 'red' });

    const state = engine.createInitialState('cm-g4-g');
    state.players.find((p) => p.id === 'p2').color = 'gold';
    const restored = rooms.importRooms([
      {
        roomId: 'cm-g4-g',
        started: true,
        state,
        players: [
          { id: 'p1', sessionId: 'sess-g1', color: 'green' },
          { id: 'p2', sessionId: 'sess-g2', color: 'blue' },
        ],
      },
    ]);
    assert.equal(restored.restored, 1);
    // В запущенной партии источник истины по цвету — state, а не снапшот лобби
    assert.deepEqual(rooms.roomColors(rooms.getRoom('cm-g4-g')), { p1: 'blue', p2: 'gold' });
  });
});


describe('Crown & Magic: тайтлы, разметка лобби и проводка', () => {
  it('index.html: title и h1 — Crown & Magic, чернового названия нет', () => {
    const html = readPublic('index.html');
    assert.match(html, /<title>Crown &amp; Magic<\/title>/);
    assert.match(html, /<h1>Crown &amp; Magic<\/h1>/);
    assert.equal(html.includes('Heroes MVP'), false, 'черновое название убрано');
  });

  it('index.html: лобби (код, создать/войти, палитра, приглашение) и кнопка «Новая игра»', () => {
    const html = readPublic('index.html');
    const ids = [
      'lobby',
      'lobby-form',
      'lobby-room-code',
      'lobby-create',
      'lobby-join',
      'lobby-waiting',
      'lobby-room-code-label',
      'lobby-invite-link',
      'lobby-copy-invite',
      'lobby-palette',
      'lobby-hint',
      'game-over-text',
      'restart-btn',
    ];
    for (const id of ids) {
      assert.ok(html.includes('id="' + id + '"'), 'нет #' + id);
    }
    for (const color of ['blue', 'red', 'green', 'gold']) {
      assert.ok(html.includes('data-color="' + color + '"'), 'нет кнопки цвета ' + color);
    }
    assert.match(html, /id="lobby-create"[^>]*>Создать комнату</);
    assert.match(html, /id="lobby-join"[^>]*>Войти</);
    assert.match(html, /id="lobby-copy-invite"[^>]*>Скопировать ссылку-приглашение</);
    assert.match(html, /id="restart-btn"[^>]*>Новая игра</);
  });

  it('style.css: экран лобби, палитра и кнопка «Новая игра»', () => {
    const css = readPublic('style.css');
    assert.match(css, /body\.lobby-open #map-panel/);
    assert.match(css, /body\.lobby-open #battle-panel/);
    assert.match(css, /\.lobby-panel\s*\{/);
    assert.match(css, /\.color-swatch\s*\{/);
    assert.match(css, /\.color-swatch\.is-selected/);
    assert.match(css, /\.color-swatch:disabled/);
    assert.match(css, /#restart-btn\s*\{/);
  });

  it('client.js: лобби, палитра и «Новая игра» подключены', () => {
    const client = readPublic('client.js');
    assert.match(client, /from '\.\/lobby_view\.js'/);
    assert.match(client, /normalizeRoomCode\(params\.get\('room'\)\)/);
    assert.match(client, /socket\.emit\('choose_color', \{ roomId, color \}\)/);
    assert.match(client, /socket\.emit\('restart_game', \{ roomId \}\)/);
    assert.match(client, /socket\.on\('room_colors'/);
    assert.match(client, /function setLobbyOpen\(/);
    assert.match(client, /function renderLobbyPalette\(/);
    assert.match(client, /function enterRoom\(/);
    assert.match(client, /function copyInviteLink\(/);
    assert.match(client, /body\.classList\.toggle\('lobby-open'/);
    assert.match(client, /setLobbyOpen\(false\)/);
    assert.match(client, /gameOverTextEl\.textContent/);
    assert.match(client, /get lobby\(\)/);
    assert.equal((client.match(/Math\.random/g) || []).length, 1, 'Math.random — только в loadOrCreateSessionId');
  });

  it('server.js: события choose_color, restart_game и рассылка room_colors', () => {
    const server = fs.readFileSync(path.join(PROJECT_ROOT, 'server', 'server.js'), 'utf8');
    assert.match(server, /socket\.on\('choose_color'/);
    assert.match(server, /socket\.on\('restart_game'/);
    assert.match(server, /io\.to\(roomId\)\.emit\('room_colors'/);
    assert.match(server, /rooms\.chooseColor\(/);
    assert.match(server, /rooms\.restartRoom\(/);
    assert.match(server, /emit\('game_start', \{ state: room\.state, restarted: true \}\)/);
  });

  it('client.js: отказ комнаты сохраняет код, чистит ?room= и держит сообщение', () => {
    const client = readPublic('client.js');
    assert.match(client, /roomRejectedMessage/);
    assert.match(client, /stripRoomFromLocation/);
    assert.match(client, /showLobbyHint\(`Комната \$\{roomId\}: ожидание соперника…`\)/);
    assert.match(client, /function clearRoomQuery\(/);
    assert.match(client, /history\.replaceState\(null, '', stripRoomFromLocation\(window\.location\)\)/);
    assert.match(client, /let lobbyNotice = ''/);
    assert.match(client, /if \(lobbyNotice\) return;/);
    assert.match(client, /function showLobbyRejection\(/);
    assert.match(client, /lobbyCodeInput\.value = rejectedRoom/);
    assert.match(client, /showLobbyRejection\(/);
    assert.match(client, /clearRoomQuery\(\);/);
    assert.match(client, /lobbyCodeInput\.addEventListener\('input'/);
  });

  it('server.js: отказы join_room логируются с причиной', () => {
    const server = fs.readFileSync(path.join(PROJECT_ROOT, 'server', 'server.js'), 'utf8');
    assert.match(server, /\[lobby\] rejected join room= socket=\$\{socket\.id\} reason=roomId is required/);
    assert.match(server, /\[lobby\] rejected join room=\$\{roomId\} socket=\$\{socket\.id\} reason=\$\{result\.error\}/);
  });
});


// --- Сокет-обвязка (как в test/socket.test.js: дочерний сервер на PORT=0) ---------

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

  async join(roomId, sessionId) {
    this.emit('join_room', sessionId === undefined ? { roomId } : { roomId, sessionId });
    return this.nextAny(['room_joined', 'action_rejected']);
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


describe('socket: лобби, choose_color и restart_game', { skip: !WS_AVAILABLE }, () => {
  let server = null;
  let port = 0;

  before(async () => {
    server = await startServer();
    port = server.port;
    await waitForHttp(port);
  });

  after(async () => {
    if (server) await server.stop();
  });

  it('лобби: room_colors, выбор цвета p1 и game_start с цветами для обоих', async () => {
    const roomId = 'cm-7001';
    const a = await connect(port);
    const b = await connect(port);
    try {
      const joinedA = await a.join(roomId, 'sess-g4-1a');
      assert.deepEqual(joinedA, {
        event: 'room_joined',
        payload: { playerId: 'p1', roomId, waiting: true, reconnected: false },
      });
      assert.deepEqual(await a.next('room_colors'), { colors: { p1: 'blue', p2: null } });

      a.emit('choose_color', { roomId, color: 'green' });
      assert.deepEqual(await a.nextAny(['room_colors', 'action_rejected']), {
        event: 'room_colors',
        payload: { colors: { p1: 'green', p2: null }, playerId: 'p1' },
      });

      const startA = a.next('game_start');
      const startB = b.next('game_start');
      const joinedB = await b.join(roomId, 'sess-g4-1b');
      assert.equal(joinedB.event, 'room_joined');
      assert.equal(joinedB.payload.playerId, 'p2');
      assert.equal(joinedB.payload.waiting, false);

      const colorOf = (state, id) => state.players.find((p) => p.id === id).color;
      const gameA = await startA;
      const gameB = await startB;
      assert.equal(colorOf(gameA.state, 'p1'), 'green');
      assert.equal(colorOf(gameA.state, 'p2'), 'red');
      assert.equal(colorOf(gameB.state, 'p1'), 'green');

      a.drain();
      b.drain();
      b.emit('choose_color', { roomId, color: 'green' });
      assert.deepEqual(await b.nextAny(['action_rejected', 'room_colors']), {
        event: 'action_rejected',
        payload: { reason: 'color_taken' },
      });
      b.emit('choose_color', { roomId, color: 'purple' });
      assert.deepEqual(await b.nextAny(['action_rejected']), {
        event: 'action_rejected',
        payload: { reason: 'bad_action' },
      });
    } finally {
      a.close();
      b.close();
    }
  });


  it('choose_color в свой ход — действие карты; restart_game в живой партии отклоняется', async () => {
    const roomId = 'cm-7002';
    const a = await connect(port);
    const b = await connect(port);
    const c = await connect(port);
    try {
      await a.join(roomId, 'sess-g4-2a');
      const startA = a.next('game_start');
      const startB = b.next('game_start');
      await b.join(roomId, 'sess-g4-2b');
      await startA;
      await startB;
      a.drain();
      b.drain();

      // Сейчас ход p1: выбор p2 сохраняется в комнате, но state не меняется
      b.emit('choose_color', { roomId, color: 'green' });
      assert.deepEqual(await b.next('room_colors'), {
        colors: { p1: 'blue', p2: 'green' },
        playerId: 'p2',
      });
      await assert.rejects(a.next('state_update', { timeoutMs: 200 }), /timeout/);

      // Свой ход: цвет применяется через правила engine (state_update + animationLock)
      a.emit('choose_color', { roomId, color: 'gold' });
      const update = await a.next('state_update');
      assert.equal(update.lastAction.type, 'choose_color');
      assert.equal(update.lastAction.color, 'gold');
      assert.equal(update.actionId, 1);
      assert.equal(update.state.actionSeq, 1);
      assert.equal(update.state.players.find((p) => p.id === 'p1').color, 'gold');
      assert.equal(update.state.players.find((p) => p.id === 'p2').color, 'red');
      const updateB = await b.next('state_update');
      assert.equal(updateB.state.players.find((p) => p.id === 'p1').color, 'gold');

      a.emit('animation_complete', { roomId, actionId: update.actionId });
      b.emit('animation_complete', { roomId, actionId: update.actionId });

      // «Новая игра» в идущей партии невозможна
      a.emit('restart_game', { roomId });
      assert.deepEqual(await a.nextAny(['action_rejected']), {
        event: 'action_rejected',
        payload: { reason: 'wrong_phase' },
      });

      // Сокет вне комнаты не может перезапустить чужую партию
      c.emit('restart_game', { roomId });
      assert.deepEqual(await c.nextAny(['action_rejected']), {
        event: 'action_rejected',
        payload: { reason: 'not_in_room' },
      });
      c.emit('restart_game', { roomId: 'cm-7003' });
      assert.deepEqual(await c.nextAny(['action_rejected']), {
        event: 'action_rejected',
        payload: { reason: 'no_room' },
      });
    } finally {
      a.close();
      b.close();
      c.close();
    }
  });

  it('join_room: отказ в идущую комнату логируется, старый sessionId по-прежнему переподключается', async () => {
    const roomId = 'cm-7004';
    const a = await connect(port);
    const b = await connect(port);
    const c = await connect(port);
    let a2 = null;
    try {
      await a.join(roomId, 'sess-g4-4a');
      const startA = a.next('game_start');
      const startB = b.next('game_start');
      await b.join(roomId, 'sess-g4-4b');
      await startA;
      await startB;

      // Новый игрок (чужой sessionId) в уже идущую комнату получает отказ и запись в логе сервера
      c.drain();
      const rejected = await c.join(roomId, 'sess-g4-4c');
      assert.deepEqual(rejected, {
        event: 'action_rejected',
        payload: { reason: 'room_already_started' },
      });
      assert.equal(
        await waitForOutput(
          server,
          new RegExp('\\[lobby\\] rejected join room=' + roomId + ' socket=\\S+ reason=room_already_started')
        ),
        true,
        'отказ room_already_started должен логироваться'
      );

      // Правила реконнекта не изменились: старый sessionId возвращается в свой слот
      a.close();
      await sleep(150);
      a2 = await connect(port);
      const rejoin = await a2.join(roomId, 'sess-g4-4a');
      assert.deepEqual(rejoin, {
        event: 'room_joined',
        payload: { playerId: 'p1', roomId, waiting: false, reconnected: true },
      });
      const sync = await a2.next('state_sync');
      assert.equal(sync.state.roomId, roomId);
      assert.equal(sync.state.phase, 'adventure');

      // Пустой roomId тоже отклоняется и логируется
      const empty = await c.join('', 'sess-g4-4d');
      assert.deepEqual(empty, {
        event: 'action_rejected',
        payload: { reason: 'roomId is required' },
      });
      assert.equal(
        await waitForOutput(server, /\[lobby\] rejected join room= socket=\S+ reason=roomId is required/),
        true,
        'отказ roomId is required должен логироваться'
      );
    } finally {
      if (a2) a2.close();
      b.close();
      c.close();
    }
  });
});
