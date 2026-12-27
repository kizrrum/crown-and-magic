// Ступень K1 — test/stats.test.js.
// Статистика завершённых партий: чистый server/stats.js (подсчёт, сохранение/загрузка,
// безопасный фолбэк на нули), GET /api/stats, событие stats_update (при подключении
// сокета и после game_over), плашка #lobby-stats в лобби.
// Сервер — дочерний процесс на PORT=0 (как в test/socket.test.js), клиент — встроенный
// WebSocket (Engine.IO v4 / Socket.IO v4). Временные файлы — в os.tmpdir(), не в data/.

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const stats = require('../server/stats');

const PROJECT_ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(PROJECT_ROOT, 'public');
const SERVER_DIR = path.join(PROJECT_ROOT, 'server');

// Глобальный WebSocket появился в Node 21+/22 без флага; на Node 20 сьюты пропускаются.
const WS_AVAILABLE = typeof globalThis.WebSocket === 'function';
const DEFAULT_TIMEOUT_MS = 5000;

function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
}

function readServer(name) {
  return fs.readFileSync(path.join(SERVER_DIR, name), 'utf8');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function zeros() {
  return { totalFinished: 0, pvpFinished: 0, aiHumanWins: 0, aiBotWins: 0 };
}

// Временная папка для stats.json (не homework/data/): удаляется после всех тестов файла.
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tbs-stats-'));
function tmpFile(name) {
  return path.join(TMP_DIR, name);
}

after(() => {
  try {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  } catch (err) {
    /* ignore */
  }
});

// ---------------------------------------------------------------------------
// 1. server/stats.js — подсчёт
// ---------------------------------------------------------------------------

describe('K1: server/stats.js — подсчёт счётчиков', () => {
  it('init на несуществующем файле даёт нули по всем счётчикам', () => {
    const file = tmpFile('count-empty.json');
    const loaded = stats.init({ filePath: file });
    assert.deepEqual(loaded, zeros());
    assert.deepEqual(stats.getStats(), zeros());
    assert.equal(stats.isDisabled(), false);
    assert.equal(stats.getFilePath(), file);
    assert.equal(fs.existsSync(file), false, 'отсутствующий файл не создаётся до первой партии');
  });

  it('recordGame: PvP, победы человека над ИИ и победы ИИ-стороны', () => {
    stats.init({ filePath: tmpFile('count-mix.json'), disabled: true });

    // PvP-партии (в т.ч. если герой погиб от монстра — это всё равно PvP)
    assert.deepEqual(stats.recordGame({ vsAi: false, winnerId: 'p1' }), {
      totalFinished: 1,
      pvpFinished: 1,
      aiHumanWins: 0,
      aiBotWins: 0,
    });
    assert.deepEqual(stats.recordGame({ vsAi: false, winnerId: 'neutral' }), {
      totalFinished: 2,
      pvpFinished: 2,
      aiHumanWins: 0,
      aiBotWins: 0,
    });

    // человек (p1) победил ИИ
    assert.deepEqual(stats.recordGame({ vsAi: true, winnerId: 'p1', humanId: 'p1' }), {
      totalFinished: 3,
      pvpFinished: 2,
      aiHumanWins: 1,
      aiBotWins: 0,
    });
    // humanId не передан — по умолчанию человек p1
    assert.deepEqual(stats.recordGame({ vsAi: true, winnerId: 'p1' }), {
      totalFinished: 4,
      pvpFinished: 2,
      aiHumanWins: 2,
      aiBotWins: 0,
    });
    // бот p2 победил
    assert.deepEqual(stats.recordGame({ vsAi: true, winnerId: 'p2', humanId: 'p1' }), {
      totalFinished: 5,
      pvpFinished: 2,
      aiHumanWins: 2,
      aiBotWins: 1,
    });
    // герой человека погиб от монстра в AI-партии — победа ИИ-стороны
    assert.deepEqual(stats.recordGame({ vsAi: true, winnerId: 'neutral', humanId: 'p1' }), {
      totalFinished: 6,
      pvpFinished: 2,
      aiHumanWins: 2,
      aiBotWins: 2,
    });
    // нестандартный humanId: сравнивается именно с ним
    assert.deepEqual(stats.recordGame({ vsAi: true, winnerId: 'p2', humanId: 'p2' }), {
      totalFinished: 7,
      pvpFinished: 2,
      aiHumanWins: 3,
      aiBotWins: 2,
    });
  });

  it('инвариант totalFinished = pvpFinished + aiHumanWins + aiBotWins; мусор не меняет счётчики', () => {
    stats.init({ filePath: tmpFile('count-invariant.json'), disabled: true });
    stats.recordGame({ vsAi: false, winnerId: 'p1' });
    stats.recordGame({ vsAi: true, winnerId: 'p1' });
    stats.recordGame({ vsAi: true, winnerId: 'p2' });
    const s = stats.getStats();
    assert.equal(s.totalFinished, 3);
    assert.equal(s.totalFinished, s.pvpFinished + s.aiHumanWins + s.aiBotWins);

    const before = stats.getStats();
    for (const bad of [null, undefined, 'pvp', 42, true, []]) {
      assert.deepEqual(stats.recordGame(bad), before, `мусорный вход ${String(bad)} игнорируется`);
    }
    // пустой объект — завершённая PvP-партия (счётчик totalFinished растёт, сумма сходится)
    assert.deepEqual(stats.recordGame({}), {
      totalFinished: 4,
      pvpFinished: 2,
      aiHumanWins: 1,
      aiBotWins: 1,
    });
  });

  it('getStats возвращает копию: внешняя мутация не меняет модуль', () => {
    stats.init({ filePath: tmpFile('count-copy.json'), disabled: true });
    stats.recordGame({ vsAi: false, winnerId: 'p1' });
    const copy = stats.getStats();
    copy.totalFinished = 999;
    copy.pvpFinished = 999;
    copy.aiHumanWins = 999;
    copy.aiBotWins = 999;
    assert.deepEqual(stats.getStats(), {
      totalFinished: 1,
      pvpFinished: 1,
      aiHumanWins: 0,
      aiBotWins: 0,
    });
  });

  it('normalizeCount: только неотрицательные целые, остальное — 0', () => {
    assert.equal(stats.normalizeCount(0), 0);
    assert.equal(stats.normalizeCount(5), 5);
    assert.equal(stats.normalizeCount(2.9), 2);
    assert.equal(stats.normalizeCount(-1), 0);
    assert.equal(stats.normalizeCount('7'), 0);
    assert.equal(stats.normalizeCount(null), 0);
    assert.equal(stats.normalizeCount(undefined), 0);
    assert.equal(stats.normalizeCount(Infinity), 0);
    assert.equal(stats.normalizeCount(NaN), 0);
    assert.deepEqual(stats.emptyStats(), zeros());
  });
});

// ---------------------------------------------------------------------------
// 2. server/stats.js — сохранение/загрузка и безопасный фолбэк
// ---------------------------------------------------------------------------

describe('K1: server/stats.js — сохранение и загрузка stats.json', () => {
  it('recordGame сразу пишет файл атомарно (tmp + rename) в формате version 1', () => {
    const file = tmpFile('save-format.json');
    stats.init({ filePath: file });

    stats.recordGame({ vsAi: true, winnerId: 'p1', humanId: 'p1' });
    stats.recordGame({ vsAi: true, winnerId: 'p2', humanId: 'p1' });
    stats.recordGame({ vsAi: false, winnerId: 'p2' });

    assert.equal(fs.existsSync(file), true);
    assert.equal(fs.existsSync(file + '.tmp'), false, 'временный .tmp после rename удалён');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(data.version, stats.STATS_VERSION);
    assert.ok(!Number.isNaN(Date.parse(data.savedAt)), 'savedAt — ISO-дата');
    assert.deepEqual(Object.keys(data).sort(), [
      'aiBotWins',
      'aiHumanWins',
      'pvpFinished',
      'savedAt',
      'totalFinished',
      'version',
    ]);
    assert.deepEqual(
      {
        totalFinished: data.totalFinished,
        pvpFinished: data.pvpFinished,
        aiHumanWins: data.aiHumanWins,
        aiBotWins: data.aiBotWins,
      },
      { totalFinished: 3, pvpFinished: 1, aiHumanWins: 1, aiBotWins: 1 }
    );
  });

  it('повторный init читает сохранённые счётчики (перезапуск сервера) и продолжает счёт', () => {
    const file = tmpFile('save-reload.json');
    stats.init({ filePath: file });
    stats.recordGame({ vsAi: false, winnerId: 'p2' });
    stats.recordGame({ vsAi: true, winnerId: 'p1', humanId: 'p1' });
    stats.recordGame({ vsAi: true, winnerId: 'p2', humanId: 'p1' });
    stats.recordGame({ vsAi: true, winnerId: 'neutral', humanId: 'p1' });

    assert.deepEqual(stats.init({ filePath: file }), {
      totalFinished: 4,
      pvpFinished: 1,
      aiHumanWins: 1,
      aiBotWins: 2,
    });
    assert.deepEqual(stats.getStats(), {
      totalFinished: 4,
      pvpFinished: 1,
      aiHumanWins: 1,
      aiBotWins: 2,
    });

    assert.deepEqual(stats.recordGame({ vsAi: true, winnerId: 'p1', humanId: 'p1' }), {
      totalFinished: 5,
      pvpFinished: 1,
      aiHumanWins: 2,
      aiBotWins: 2,
    });
    assert.deepEqual(stats.init({ filePath: file }), {
      totalFinished: 5,
      pvpFinished: 1,
      aiHumanWins: 2,
      aiBotWins: 2,
    });
  });

  it('disabled (SNAPSHOT_DISABLED=1): считает в памяти, но файл не пишет и не читает', () => {
    const file = tmpFile('save-disabled.json');
    assert.equal(fs.existsSync(file), false);

    assert.deepEqual(stats.init({ filePath: file, disabled: true }), zeros());
    assert.equal(stats.isDisabled(), true);
    assert.deepEqual(stats.recordGame({ vsAi: true, winnerId: 'p1', humanId: 'p1' }), {
      totalFinished: 1,
      pvpFinished: 0,
      aiHumanWins: 1,
      aiBotWins: 0,
    });
    assert.equal(fs.existsSync(file), false, 'disabled: файл не создаётся');
    assert.equal(fs.existsSync(file + '.tmp'), false);

    // даже если файл уже есть, disabled его не читает
    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, totalFinished: 50, pvpFinished: 50, aiHumanWins: 0, aiBotWins: 0 }),
      'utf8'
    );
    assert.deepEqual(stats.init({ filePath: file, disabled: true }), zeros(), 'disabled: файл не читается');
  });

  it('путь по умолчанию — data/stats.json; init без filePath возвращает его', () => {
    assert.equal(stats.DEFAULT_FILE_PATH, path.join(PROJECT_ROOT, 'data', 'stats.json'));
    stats.init({ disabled: true });
    assert.equal(stats.getFilePath(), stats.DEFAULT_FILE_PATH);
    assert.equal(stats.isDisabled(), true);
  });
});

describe('K1: server/stats.js — безопасный фолбэк на нули', () => {
  it('битый JSON → нули без исключения; следующая запись перезаписывает файл валидным', () => {
    const file = tmpFile('fallback-json.json');
    fs.writeFileSync(file, '{не json', 'utf8');
    assert.deepEqual(stats.init({ filePath: file }), zeros());

    assert.deepEqual(stats.recordGame({ vsAi: false, winnerId: 'p1' }), {
      totalFinished: 1,
      pvpFinished: 1,
      aiHumanWins: 0,
      aiBotWins: 0,
    });
    assert.deepEqual(stats.init({ filePath: file }), {
      totalFinished: 1,
      pvpFinished: 1,
      aiHumanWins: 0,
      aiBotWins: 0,
    });
  });

  it('неподдерживаемая форма/версия → нули; кривые значения нормализуются', () => {
    const file = tmpFile('fallback-shape.json');
    for (const raw of [
      'null',
      '[]',
      '"stats"',
      '42',
      JSON.stringify({ version: 2, totalFinished: 9, pvpFinished: 9, aiHumanWins: 9, aiBotWins: 9 }),
    ]) {
      fs.writeFileSync(file, raw, 'utf8');
      assert.deepEqual(stats.init({ filePath: file }), zeros(), `ожидались нули для ${raw}`);
    }

    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, totalFinished: '7', pvpFinished: -3, aiHumanWins: 2.9, aiBotWins: null }),
      'utf8'
    );
    assert.deepEqual(stats.init({ filePath: file }), {
      totalFinished: 0,
      pvpFinished: 0,
      aiHumanWins: 2,
      aiBotWins: 0,
    });

    // плоский объект без version (ручная правка) тоже читается
    fs.writeFileSync(
      file,
      JSON.stringify({ totalFinished: 5, pvpFinished: 4, aiHumanWins: 1, aiBotWins: 0 }),
      'utf8'
    );
    assert.deepEqual(stats.init({ filePath: file }), {
      totalFinished: 5,
      pvpFinished: 4,
      aiHumanWins: 1,
      aiBotWins: 0,
    });
  });

  it('ошибка чтения/записи не роняет сервер: счётчики остаются в памяти, .tmp убирается', () => {
    const dirAsFile = path.join(TMP_DIR, 'fallback-dir');
    fs.mkdirSync(dirAsFile, { recursive: true });

    // путь указывает на каталог: чтение падает → нули
    assert.deepEqual(stats.init({ filePath: dirAsFile }), zeros());
    // запись тоже падает (rename на каталог), но счётчик в памяти растёт
    assert.deepEqual(stats.recordGame({ vsAi: false, winnerId: 'p1' }), {
      totalFinished: 1,
      pvpFinished: 1,
      aiHumanWins: 0,
      aiBotWins: 0,
    });
    assert.equal(fs.existsSync(dirAsFile + '.tmp'), false, 'недописанный .tmp удалён');
    assert.deepEqual(stats.getStats(), {
      totalFinished: 1,
      pvpFinished: 1,
      aiHumanWins: 0,
      aiBotWins: 0,
    });
  });
});

// ---------------------------------------------------------------------------
// 3. Статика: server.js, index.html, style.css, client.js
// ---------------------------------------------------------------------------

describe('K1: статика — сервер и плашка лобби', () => {
  it('server.js: /api/stats, stats_update на connect и после game_over, один учёт на партию', () => {
    const src = readServer('server.js');
    assert.match(src, /const stats = require\('\.\/stats'\);/);
    assert.match(src, /app\.get\('\/api\/stats', \(req, res\) => \{/);
    assert.match(src, /res\.set\('Cache-Control', 'no-store'\);/);
    assert.match(src, /res\.status\(200\)\.json\(statsPayload\(\)\);/);
    assert.match(
      src,
      /function statsPayload\(\) \{\s*return \{ \.\.\.stats\.getStats\(\), activeRooms: rooms\.listRooms\(\)\.length \};\s*\}/
    );
    assert.match(src, /function recordGameOver\(room\) \{/);
    assert.match(src, /if \(room\.statsRecorded\) return false;/);
    assert.match(src, /room\.statsRecorded = true;/);
    assert.match(
      src,
      /stats\.recordGame\(\{\s*vsAi,\s*winnerId: room\.state\.winnerId,\s*humanId: human \? human\.id : undefined,\s*\}\);/
    );
    assert.match(src, /io\.emit\('stats_update', statsPayload\(\)\);/);
    assert.equal(
      (src.match(/recordGameOver\(room\);/g) || []).length,
      3,
      'учёт ровно в трёх ветках game_over: бот, action, battle_action'
    );
    assert.match(src, /room\.statsRecorded = false;/, 'restart_game сбрасывает флаг новой партии');
    assert.match(
      src,
      /io\.on\('connection', \(socket\) => \{[\s\S]{0,400}?socket\.emit\('stats_update', statsPayload\(\)\);/
    );
    assert.match(
      src,
      /stats\.init\(\{\s*filePath: process\.env\.STATS_PATH,\s*disabled: process\.env\.SNAPSHOT_DISABLED === '1',\s*\}\);/
    );

    // payload'ы существующих событий game_over не изменились
    assert.match(
      src,
      /io\.to\(roomId\)\.emit\('game_over', \{ winnerId: room\.state\.winnerId, state: room\.state \}\);/
    );
    assert.match(
      src,
      /io\.to\(roomId\)\.emit\('game_over', \{\s*winnerId: room\.state\.winnerId,\s*state: room\.state,\s*finalBattle,\s*\}\);/
    );
    assert.match(
      src,
      /io\.to\(roomId\)\.emit\('game_over', \{\s*winnerId: event\.winnerId,\s*state: event\.state,\s*finalBattle: event\.finalBattle,\s*\}\);/
    );
  });

  it('index.html: плашка #lobby-stats в нижней части #lobby', () => {
    const html = readPublic('index.html');
    assert.match(
      html,
      /id="lobby-stats" class="lobby-stats"[^>]*>Сыграно партий: 0 · Побед над ИИ: 0 · Активных комнат: 0</
    );
    const lobbyStart = html.indexOf('<section id="lobby"');
    const lobbyEnd = html.indexOf('</section>', lobbyStart);
    assert.ok(lobbyStart >= 0 && lobbyEnd > lobbyStart, 'секция #lobby найдена');
    const lobby = html.slice(lobbyStart, lobbyEnd);
    assert.ok(lobby.includes('id="lobby-stats"'), '#lobby-stats внутри #lobby');
    assert.ok(
      lobby.indexOf('id="lobby-stats"') > lobby.indexOf('id="lobby-palette"'),
      'плашка ниже палитры цветов'
    );
    assert.ok(
      lobby.indexOf('id="lobby-stats"') > lobby.indexOf('id="lobby-hint"'),
      'плашка ниже подсказки лобби'
    );
  });

  it('style.css: .lobby-stats оформлена как компактная плашка', () => {
    const css = readPublic('style.css');
    assert.match(css, /\/\* Ступень K1:[\s\S]*?\.lobby-stats \{[^}]*\}/);
    const block = css.slice(css.indexOf('.lobby-stats {'));
    assert.match(block.slice(0, block.indexOf('}')), /padding:\s*6px 12px;/);
    assert.match(block.slice(0, block.indexOf('}')), /border-radius:\s*999px;/);
    assert.match(block.slice(0, block.indexOf('}')), /font-size:\s*12px;/);
  });

  it('client.js: stats_update обновляет #lobby-stats; Math.random не добавлен', () => {
    const client = readPublic('client.js');
    assert.match(client, /const lobbyStatsEl = document\.getElementById\('lobby-stats'\);/);
    assert.match(
      client,
      /let lobbyStats = \{ totalFinished: 0, pvpFinished: 0, aiHumanWins: 0, aiBotWins: 0, activeRooms: 0 \};/
    );
    assert.match(client, /function formatLobbyStats\(snapshot\) \{/);
    assert.match(client, /`Сыграно партий: \$\{statsCount\(s\.totalFinished\)\} · ` \+/);
    assert.match(client, /`Побед над ИИ: \$\{statsCount\(s\.aiHumanWins\)\} · ` \+/);
    assert.match(client, /`Активных комнат: \$\{statsCount\(s\.activeRooms\)\}`/);
    assert.match(client, /function renderLobbyStats\(\) \{/);
    assert.match(
      client,
      /socket\.on\('stats_update', \(payload\) => \{\s*if \(payload && typeof payload === 'object'\) lobbyStats = payload;\s*renderLobbyStats\(\);\s*\}\);/
    );
    assert.match(client, /renderLobbyPalette\(\);\s*renderLobbyStats\(\);/);
    assert.equal(
      (client.match(/Math\.random/g) || []).length,
      1,
      'Math.random — только в loadOrCreateSessionId'
    );
  });
});

// ---------------------------------------------------------------------------
// 4. Сокет-обвязка (как в test/socket.test.js: дочерний сервер на PORT=0)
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
      fail(new Error(`сервер завершился до старта (code=${code})\nstdout:\n${stdout}\nstderr:\n${stderr}`));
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

  assert.deepEqual(await a.next('stats_update'), {
    totalFinished: 0,
    pvpFinished: 0,
    aiHumanWins: 0,
    aiBotWins: 0,
    activeRooms: 0,
  });
  assert.deepEqual(await b.next('stats_update'), {
    totalFinished: 0,
    pvpFinished: 0,
    aiHumanWins: 0,
    aiBotWins: 0,
    activeRooms: 0,
  });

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
  assert.equal(gameB.state.roomId, roomId);

  return { a, b, sessionA, sessionB };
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

// ---------------------------------------------------------------------------
// 5. Интеграция: SNAPSHOT_DISABLED=1 — /api/stats и stats_update без записи на диск
// ---------------------------------------------------------------------------

describe(
  'K1: GET /api/stats и stats_update при подключении (SNAPSHOT_DISABLED=1)',
  { skip: WS_AVAILABLE ? false : 'нужен глобальный WebSocket (Node 22+)' },
  () => {
    let server = null;
    let port = 0;
    let lobby = null;
    const statsFile = tmpFile('integration-disabled-stats.json');

    before(async () => {
      server = await startServer({ SNAPSHOT_DISABLED: '1', STATS_PATH: statsFile });
      port = server.port;
      assert.ok(port > 0 && port !== 3000, `ожидался эфемерный порт, получен ${port}`);
      await waitForHttp(port);
    });

    after(async () => {
      if (lobby) lobby.close();
      if (server) await server.stop();
    });

    it('GET /api/stats: 200, no-store и нулевая статистика на старте', async () => {
      const res = await getJson(`http://127.0.0.1:${port}/api/stats`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') || '', /application\/json/);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.deepEqual(res.body, {
        totalFinished: 0,
        pvpFinished: 0,
        aiHumanWins: 0,
        aiBotWins: 0,
        activeRooms: 0,
      });
    });

    it('stats_update при подключении сокета; activeRooms растёт с комнатой в памяти', async () => {
      lobby = await connect(port);
      const first = await lobby.next('stats_update');
      assert.deepEqual(first, {
        totalFinished: 0,
        pvpFinished: 0,
        aiHumanWins: 0,
        aiBotWins: 0,
        activeRooms: 0,
      });

      // комната в ожидании второго игрока — activeRooms в /api/stats становится 1
      const joined = await lobby.join('k1-wait', 'sess-k1-wait-a');
      assert.equal(joined.event, 'room_joined');
      assert.equal(joined.payload.waiting, true);

      const res = await getJson(`http://127.0.0.1:${port}/api/stats`);
      assert.deepEqual(res.body, {
        totalFinished: 0,
        pvpFinished: 0,
        aiHumanWins: 0,
        aiBotWins: 0,
        activeRooms: 1,
      });
      assert.equal(fs.existsSync(statsFile), false, 'SNAPSHOT_DISABLED=1: stats.json не создаётся');
    });
  }
);

// ---------------------------------------------------------------------------
// 6. Интеграция: полная PvP-партия → game_over → stats.json → рестарт сервера
// ---------------------------------------------------------------------------

describe(
  'K1: game_over учитывается в статистике, пишется в stats.json и переживает рестарт',
  { skip: WS_AVAILABLE ? false : 'нужен глобальный WebSocket (Node 22+)' },
  () => {
    let server = null;
    let port = 0;
    const statsFile = tmpFile('integration-stats.json');
    const roomsFile = tmpFile('integration-rooms.json');
    const roomsFileAfterRestart = tmpFile('integration-rooms-restarted.json');
    const openClients = [];

    before(async () => {
      server = await startServer({
        SNAPSHOT_DISABLED: '0',
        SNAPSHOT_PATH: roomsFile,
        SNAPSHOT_DEBOUNCE_MS: '10',
        STATS_PATH: statsFile,
      });
      port = server.port;
      await waitForHttp(port);
      assert.equal(fs.existsSync(statsFile), false, 'на старте без партий файл статистики ещё не создан');
    });

    after(async () => {
      for (const client of openClients) {
        try {
          client.close();
        } catch (err) {
          /* ignore */
        }
      }
      if (server) await server.stop();
    });

    it('PvP-партия до game_over: счётчики, stats_update всем, stats.json, payload game_over прежний', async () => {
      // сторонний сокет «в лобби»: получает stats_update при подключении и после чужой партии
      const observer = await connect(port);
      openClients.push(observer);
      assert.deepEqual(await observer.next('stats_update'), {
        totalFinished: 0,
        pvpFinished: 0,
        aiHumanWins: 0,
        aiBotWins: 0,
        activeRooms: 0,
      });

      const roomId = 'k1-pvp';
      const { a, b } = await joinTwoPlayers(port, roomId);
      openClients.push(a, b);
      const clients = [a, b];

      // сближение героев (маршрут из test/socket.test.js; карта 24×18, 8 очков хода):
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
      assert.equal(finish.payload.state.phase, 'gameOver');
      // payload game_over прежний — без полей статистики
      assert.deepEqual(Object.keys(finish.payload).sort(), ['finalBattle', 'state', 'winnerId']);

      // stats_update после завершения партии: totalFinished +1, pvpFinished +1, activeRooms = 1
      const expected = {
        totalFinished: 1,
        pvpFinished: 1,
        aiHumanWins: 0,
        aiBotWins: 0,
        activeRooms: 1,
      };
      assert.deepEqual(await observer.next('stats_update'), expected);
      assert.deepEqual(await a.next('stats_update'), expected);
      assert.deepEqual(await b.next('stats_update'), expected);

      // GET /api/stats отдаёт те же значения
      const api = await getJson(`http://127.0.0.1:${port}/api/stats`);
      assert.equal(api.status, 200);
      assert.deepEqual(api.body, expected);

      // stats.json записан на диск в формате version 1
      assert.equal(fs.existsSync(statsFile), true, 'stats.json создан после первой завершённой партии');
      const onDisk = JSON.parse(fs.readFileSync(statsFile, 'utf8'));
      assert.equal(onDisk.version, 1);
      assert.ok(!Number.isNaN(Date.parse(onDisk.savedAt)));
      assert.deepEqual(
        {
          totalFinished: onDisk.totalFinished,
          pvpFinished: onDisk.pvpFinished,
          aiHumanWins: onDisk.aiHumanWins,
          aiBotWins: onDisk.aiBotWins,
        },
        { totalFinished: 1, pvpFinished: 1, aiHumanWins: 0, aiBotWins: 0 }
      );

      // завершённая партия не принимает действий → повторного учёта и stats_update нет
      a.action(roomId, { type: 'end_turn' });
      assert.deepEqual(await a.next('action_rejected'), { reason: 'wrong_phase' });
      await sleep(120);
      assert.equal(observer.hasEvent('stats_update'), false, 'повторного stats_update нет');
      const apiAfter = await getJson(`http://127.0.0.1:${port}/api/stats`);
      assert.equal(apiAfter.body.totalFinished, 1, 'счётчик не вырос повторно');

      a.close();
      b.close();
      observer.close();
    });

    it('рестарт сервера: /api/stats и stats_update читают сохранённые счётчики из stats.json', async () => {
      await server.stop();

      server = await startServer({
        SNAPSHOT_DISABLED: '0',
        SNAPSHOT_PATH: roomsFileAfterRestart,
        SNAPSHOT_DEBOUNCE_MS: '10',
        STATS_PATH: statsFile,
      });
      const port2 = server.port;
      await waitForHttp(port2);

      const api = await getJson(`http://127.0.0.1:${port2}/api/stats`);
      assert.equal(api.status, 200);
      assert.deepEqual(api.body, {
        totalFinished: 1,
        pvpFinished: 1,
        aiHumanWins: 0,
        aiBotWins: 0,
        activeRooms: 0,
      });

      const lobby = await connect(port2);
      openClients.push(lobby);
      assert.deepEqual(await lobby.next('stats_update'), {
        totalFinished: 1,
        pvpFinished: 1,
        aiHumanWins: 0,
        aiBotWins: 0,
        activeRooms: 0,
      });
    });
  }
);
