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
const engine = require('../server/engine');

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

// N1: полная v2-форма статистики (нули по всем счётчикам, включая расширенные).
function zeros() {
  return {
    totalFinished: 0,
    pvpFinished: 0,
    aiHumanWins: 0,
    aiBotWins: 0,
    p1Wins: 0,
    p2Wins: 0,
    winsByColor: { blue: 0, red: 0, green: 0, gold: 0 },
    totalTurns: 0,
    avgTurns: 0,
  };
}

// N1: ожидаемая статистика = нули + патч (вложенный winsByColor патчится целиком).
function fullStats(patch) {
  return { ...zeros(), ...(patch || {}) };
}

function colors(blue, red, green, gold) {
  return { blue: blue || 0, red: red || 0, green: green || 0, gold: gold || 0 };
}

// N1: payload /api/stats и stats_update = публичная статистика + activeRooms.
// N2: добавлен список идущих партий liveRooms (по умолчанию пустой — в этих сценариях
// идущих партий нет: комнаты либо ждут соперника, либо уже завершены).
function payloadStats(activeRooms, patch, liveRooms) {
  return {
    ...fullStats(patch),
    activeRooms: activeRooms || 0,
    liveRooms: Array.isArray(liveRooms) ? liveRooms : [],
  };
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

  it('recordGame: PvP, победы человека над ИИ и победы ИИ-стороны (K1-счётчики)', () => {
    stats.init({ filePath: tmpFile('count-mix.json'), disabled: true });

    // PvP-партии (в т.ч. если герой погиб от монстра — это всё равно PvP)
    assert.deepEqual(
      stats.recordGame({ vsAi: false, winnerId: 'p1' }),
      fullStats({ totalFinished: 1, pvpFinished: 1, p1Wins: 1 })
    );
    assert.deepEqual(
      stats.recordGame({ vsAi: false, winnerId: 'neutral' }),
      fullStats({ totalFinished: 2, pvpFinished: 2, p1Wins: 1 })
    );

    // человек (p1) победил ИИ
    assert.deepEqual(
      stats.recordGame({ vsAi: true, winnerId: 'p1', humanId: 'p1' }),
      fullStats({ totalFinished: 3, pvpFinished: 2, aiHumanWins: 1, p1Wins: 2 })
    );
    // humanId не передан — по умолчанию человек p1
    assert.deepEqual(
      stats.recordGame({ vsAi: true, winnerId: 'p1' }),
      fullStats({ totalFinished: 4, pvpFinished: 2, aiHumanWins: 2, p1Wins: 3 })
    );
    // бот p2 победил
    assert.deepEqual(
      stats.recordGame({ vsAi: true, winnerId: 'p2', humanId: 'p1' }),
      fullStats({
        totalFinished: 5,
        pvpFinished: 2,
        aiHumanWins: 2,
        aiBotWins: 1,
        p1Wins: 3,
        p2Wins: 1,
      })
    );
    // герой человека погиб от монстра в AI-партии — победа ИИ-стороны
    assert.deepEqual(
      stats.recordGame({ vsAi: true, winnerId: 'neutral', humanId: 'p1' }),
      fullStats({
        totalFinished: 6,
        pvpFinished: 2,
        aiHumanWins: 2,
        aiBotWins: 2,
        p1Wins: 3,
        p2Wins: 1,
      })
    );
    // нестандартный humanId: сравнивается именно с ним
    assert.deepEqual(
      stats.recordGame({ vsAi: true, winnerId: 'p2', humanId: 'p2' }),
      fullStats({
        totalFinished: 7,
        pvpFinished: 2,
        aiHumanWins: 3,
        aiBotWins: 2,
        p1Wins: 3,
        p2Wins: 2,
      })
    );
  });

  it('инвариант totalFinished = pvpFinished + aiHumanWins + aiBotWins; мусор не меняет счётчики', () => {
    stats.init({ filePath: tmpFile('count-invariant.json'), disabled: true });
    stats.recordGame({ vsAi: false, winnerId: 'p1' });
    stats.recordGame({ vsAi: true, winnerId: 'p1' });
    stats.recordGame({ vsAi: true, winnerId: 'p2' });
    const s = stats.getStats();
    assert.equal(s.totalFinished, 3);
    assert.equal(s.totalFinished, s.pvpFinished + s.aiHumanWins + s.aiBotWins);
    assert.ok(s.p1Wins + s.p2Wins <= s.totalFinished);

    const before = stats.getStats();
    for (const bad of [null, undefined, 'pvp', 42, true, []]) {
      assert.deepEqual(stats.recordGame(bad), before, `мусорный вход ${String(bad)} игнорируется`);
    }
    // пустой объект — завершённая PvP-партия (счётчик totalFinished растёт, сумма сходится)
    assert.deepEqual(
      stats.recordGame({}),
      fullStats({
        totalFinished: 4,
        pvpFinished: 2,
        aiHumanWins: 1,
        aiBotWins: 1,
        p1Wins: 2,
        p2Wins: 1,
      })
    );
  });

  it('getStats возвращает глубокую копию: внешняя мутация не меняет модуль', () => {
    stats.init({ filePath: tmpFile('count-copy.json'), disabled: true });
    stats.recordGame({ vsAi: false, winnerId: 'p1' });
    const copy = stats.getStats();
    copy.totalFinished = 999;
    copy.pvpFinished = 999;
    copy.aiHumanWins = 999;
    copy.aiBotWins = 999;
    copy.p1Wins = 999;
    copy.p2Wins = 999;
    copy.totalTurns = 999;
    copy.avgTurns = 999;
    copy.winsByColor.blue = 999;
    assert.deepEqual(
      stats.getStats(),
      fullStats({ totalFinished: 1, pvpFinished: 1, p1Wins: 1 })
    );
  });

  it('normalizeCount / normalizeWinsByColor / computeAvgTurns / emptyStats', () => {
    assert.equal(stats.normalizeCount(0), 0);
    assert.equal(stats.normalizeCount(5), 5);
    assert.equal(stats.normalizeCount(2.9), 2);
    assert.equal(stats.normalizeCount(-1), 0);
    assert.equal(stats.normalizeCount('7'), 0);
    assert.equal(stats.normalizeCount(null), 0);
    assert.equal(stats.normalizeCount(undefined), 0);
    assert.equal(stats.normalizeCount(Infinity), 0);
    assert.equal(stats.normalizeCount(NaN), 0);

    assert.deepEqual(stats.COLOR_KEYS, ['blue', 'red', 'green', 'gold']);
    assert.deepEqual(stats.normalizeWinsByColor(undefined), colors());
    assert.deepEqual(stats.normalizeWinsByColor('blue'), colors());
    assert.deepEqual(stats.normalizeWinsByColor([1, 2, 3]), colors());
    assert.deepEqual(
      stats.normalizeWinsByColor({ blue: 3, red: -2, green: 'x', gold: 1.7, purple: 5 }),
      { blue: 3, red: 0, green: 0, gold: 1 }
    );

    assert.equal(stats.computeAvgTurns(0, 0), 0, 'нет партий — 0 без деления на ноль');
    assert.equal(stats.computeAvgTurns(10, 0), 0);
    assert.equal(stats.computeAvgTurns(10, 4), 2.5);
    assert.equal(stats.computeAvgTurns(13, 7), 1.9);
    assert.equal(stats.computeAvgTurns(-5, 3), 0);

    assert.deepEqual(stats.emptyStats(), zeros());
  });
});

// ---------------------------------------------------------------------------
// N1. Расширенные метрики, миграция v1 → v2 и миграция пути файла статистики
// ---------------------------------------------------------------------------

describe('N1: server/stats.js — расширенные метрики', () => {
  it('p1Wins/p2Wins, winsByColor, totalTurns и вычисляемое avgTurns', () => {
    stats.init({ filePath: tmpFile('n1-extra.json'), disabled: true });

    // p1 синий, 10 ходов
    assert.deepEqual(
      stats.recordGame({ vsAi: false, winnerId: 'p1', winnerColor: 'blue', turns: 10 }),
      fullStats({
        totalFinished: 1,
        pvpFinished: 1,
        p1Wins: 1,
        winsByColor: colors(1),
        totalTurns: 10,
        avgTurns: 10,
      })
    );

    // победа монстра (neutral): ни стороны, ни цвета, turns не передан
    assert.deepEqual(
      stats.recordGame({ vsAi: false, winnerId: 'neutral' }),
      fullStats({
        totalFinished: 2,
        pvpFinished: 2,
        p1Wins: 1,
        winsByColor: colors(1),
        totalTurns: 10,
        avgTurns: 5,
      })
    );

    // p1 красный, 20 ходов → среднее (10 + 20) / 3 = 10
    assert.deepEqual(
      stats.recordGame({ vsAi: true, winnerId: 'p1', humanId: 'p1', winnerColor: 'red', turns: 20 }),
      fullStats({
        totalFinished: 3,
        pvpFinished: 2,
        aiHumanWins: 1,
        p1Wins: 2,
        winsByColor: colors(1, 1),
        totalTurns: 30,
        avgTurns: 10,
      })
    );

    // p2 зелёный, 15 ходов → среднее (30 + 15) / 4 = 11.3
    assert.deepEqual(
      stats.recordGame({ vsAi: true, winnerId: 'p2', humanId: 'p1', winnerColor: 'green', turns: 15 }),
      fullStats({
        totalFinished: 4,
        pvpFinished: 2,
        aiHumanWins: 1,
        aiBotWins: 1,
        p1Wins: 2,
        p2Wins: 1,
        winsByColor: colors(1, 1, 1),
        totalTurns: 45,
        avgTurns: 11.3,
      })
    );

    // neutral с цветом и ходами: цвет не учитывается (монстр — не сторона), ходы — да
    assert.deepEqual(
      stats.recordGame({ vsAi: true, winnerId: 'neutral', humanId: 'p1', winnerColor: 'gold', turns: 5 }),
      fullStats({
        totalFinished: 5,
        pvpFinished: 2,
        aiHumanWins: 1,
        aiBotWins: 2,
        p1Wins: 2,
        p2Wins: 1,
        winsByColor: colors(1, 1, 1),
        totalTurns: 50,
        avgTurns: 10,
      })
    );

    // мусорные winnerColor/turns не ломают счётчики
    assert.deepEqual(
      stats.recordGame({ vsAi: false, winnerId: 'p2', winnerColor: 'purple', turns: 'много' }),
      fullStats({
        totalFinished: 6,
        pvpFinished: 3,
        aiHumanWins: 1,
        aiBotWins: 2,
        p1Wins: 2,
        p2Wins: 2,
        winsByColor: colors(1, 1, 1),
        totalTurns: 50,
        avgTurns: 8.3,
      })
    );

    // p2 золотой, 13 ходов → среднее (50 + 13) / 7 = 9
    assert.deepEqual(
      stats.recordGame({ vsAi: true, winnerId: 'p2', humanId: 'p1', winnerColor: 'gold', turns: 13 }),
      fullStats({
        totalFinished: 7,
        pvpFinished: 3,
        aiHumanWins: 1,
        aiBotWins: 3,
        p1Wins: 2,
        p2Wins: 3,
        winsByColor: colors(1, 1, 1, 1),
        totalTurns: 63,
        avgTurns: 9,
      })
    );

    const s = stats.getStats();
    assert.equal(s.p1Wins + s.p2Wins, 5, 'победа монстра не входит в победы сторон');
    assert.equal(
      s.winsByColor.blue + s.winsByColor.red + s.winsByColor.green + s.winsByColor.gold,
      4,
      'учтены только валидные цвета побед сторон (purple и цвет монстра — мимо)'
    );
  });
});

describe('N1: engine.js — счётчик ходов turnNumber', () => {
  it('createInitialState → 1, каждый end_turn → +1, старый снапшот без поля → фолбэк', () => {
    const state = engine.createInitialState('n1-turns');
    assert.equal(state.turnNumber, 1);

    // move_hero и прочие действия счётчик ходов не двигают
    const moved = engine.applyAction(state, 'p1', { type: 'move_hero', to: { x: 2, y: 1 } });
    assert.equal(moved.ok, true, `move_hero: ${moved.reason}`);
    assert.equal(moved.state.turnNumber, 1);

    const afterP1 = engine.applyAction(state, 'p1', { type: 'end_turn' });
    assert.equal(afterP1.ok, true);
    assert.equal(afterP1.state.turnNumber, 2);
    assert.equal(afterP1.state.currentPlayerId, 'p2');
    assert.equal(state.turnNumber, 1, 'вход не мутируется');

    const afterP2 = engine.applyAction(afterP1.state, 'p2', { type: 'end_turn' });
    assert.equal(afterP2.state.turnNumber, 3);

    // старый снапшот без turnNumber: фолбэк — считаем с 1
    const legacy = JSON.parse(JSON.stringify(state));
    delete legacy.turnNumber;
    const legacyNext = engine.applyAction(legacy, 'p1', { type: 'end_turn' });
    assert.equal(legacyNext.ok, true);
    assert.equal(legacyNext.state.turnNumber, 2);

    // «Новая игра» начинается с первого хода
    const fresh = engine.createInitialState('n1-turns-restart');
    assert.equal(fresh.turnNumber, 1);
    assert.equal(fresh.actionSeq, 0);
  });
});

describe('N1: server/stats.js — миграция v1 → v2 без потери счётчиков', () => {
  it('файл v1 читается: старые счётчики сохранены, новые поля — нули', () => {
    const file = tmpFile('n1-v1.json');
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        savedAt: '2026-12-27T00:00:00.000Z',
        totalFinished: 12,
        pvpFinished: 5,
        aiHumanWins: 4,
        aiBotWins: 3,
      }),
      'utf8'
    );

    assert.deepEqual(
      stats.init({ filePath: file }),
      fullStats({ totalFinished: 12, pvpFinished: 5, aiHumanWins: 4, aiBotWins: 3 })
    );

    // следующая партия дописывает расширенные метрики и переводит файл в v2
    const next = stats.recordGame({ vsAi: false, winnerId: 'p1', winnerColor: 'blue', turns: 8 });
    assert.deepEqual(
      next,
      fullStats({
        totalFinished: 13,
        pvpFinished: 6,
        aiHumanWins: 4,
        aiBotWins: 3,
        p1Wins: 1,
        winsByColor: colors(1),
        totalTurns: 8,
        avgTurns: 0.6,
      })
    );
    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(onDisk.version, 2);
    assert.equal(onDisk.p1Wins, 1);
    assert.deepEqual(onDisk.winsByColor, colors(1));
    assert.equal(onDisk.totalTurns, 8);
  });

  it('плоский файл без version (ручная правка) тоже читается как v1', () => {
    const file = tmpFile('n1-flat.json');
    fs.writeFileSync(
      file,
      JSON.stringify({ totalFinished: 5, pvpFinished: 4, aiHumanWins: 1, aiBotWins: 0 }),
      'utf8'
    );
    assert.deepEqual(
      stats.init({ filePath: file }),
      fullStats({ totalFinished: 5, pvpFinished: 4, aiHumanWins: 1 })
    );
  });

  it('v2 roundtrip: счётчики и winsByColor переживают перезапуск, avgTurns пересчитан', () => {
    const file = tmpFile('n1-v2-roundtrip.json');
    stats.init({ filePath: file });
    stats.recordGame({ vsAi: false, winnerId: 'p1', winnerColor: 'blue', turns: 7 });
    stats.recordGame({ vsAi: true, winnerId: 'p2', humanId: 'p1', winnerColor: 'gold', turns: 12 });

    const reloaded = stats.init({ filePath: file });
    assert.deepEqual(
      reloaded,
      fullStats({
        totalFinished: 2,
        pvpFinished: 1,
        aiHumanWins: 0,
        aiBotWins: 1,
        p1Wins: 1,
        p2Wins: 1,
        winsByColor: colors(1, 0, 0, 1),
        totalTurns: 19,
        avgTurns: 9.5,
      })
    );
    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(onDisk.version, 2);
    assert.ok(!Number.isNaN(Date.parse(onDisk.savedAt)), 'savedAt — ISO-дата');
    assert.deepEqual(Object.keys(onDisk).sort(), [
      'aiBotWins',
      'aiHumanWins',
      'p1Wins',
      'p2Wins',
      'pvpFinished',
      'savedAt',
      'totalFinished',
      'totalTurns',
      'version',
      'winsByColor',
    ]);
  });
});

describe('N1: server/stats.js — файл статистики вне репозитория и миграция пути', () => {
  it('путь по умолчанию — os.homedir()/.crown-and-magic/stats.json (вне Git-репозитория)', () => {
    const expected = path.join(os.homedir(), '.crown-and-magic', 'stats.json');
    assert.equal(stats.DEFAULT_FILE_PATH, expected);
    assert.ok(
      !stats.DEFAULT_FILE_PATH.startsWith(PROJECT_ROOT + path.sep),
      'файл статистики по умолчанию лежит вне папки проекта'
    );
    assert.equal(stats.LEGACY_FILE_PATH, path.join(PROJECT_ROOT, 'data', 'stats.json'));

    stats.init({ disabled: true });
    assert.equal(stats.getFilePath(), stats.DEFAULT_FILE_PATH);
    assert.equal(stats.isDisabled(), true);
  });

  it('миграция: старого data/stats.json нет — нули, новый файл не создаётся', () => {
    const target = tmpFile('n1-migrate-empty.json');
    const legacy = tmpFile('n1-migrate-missing.json');
    assert.equal(fs.existsSync(legacy), false);

    assert.deepEqual(stats.init({ filePath: target, legacyPath: legacy }), zeros());
    assert.equal(fs.existsSync(target), false, 'до первой партии новый файл не создаётся');
  });

  it('миграция: новый файл создан из старого v1, старый не тронут, повторный init не удваивает', () => {
    const target = tmpFile('n1-migrate-target.json');
    const legacy = tmpFile('n1-migrate-legacy.json');
    const legacyRaw = JSON.stringify({
      version: 1,
      savedAt: '2026-12-29T02:23:50.653Z',
      totalFinished: 1,
      pvpFinished: 0,
      aiHumanWins: 0,
      aiBotWins: 1,
    });
    fs.writeFileSync(legacy, legacyRaw, 'utf8');

    const migrated = stats.init({ filePath: target, legacyPath: legacy });
    assert.deepEqual(migrated, fullStats({ totalFinished: 1, aiBotWins: 1 }));
    assert.equal(fs.existsSync(target), true, 'новый файл создан миграцией');
    assert.equal(fs.existsSync(target + '.tmp'), false, 'временный .tmp после rename удалён');
    assert.equal(fs.readFileSync(legacy, 'utf8'), legacyRaw, 'старый файл не изменён и не удалён');
    const onDisk = JSON.parse(fs.readFileSync(target, 'utf8'));
    assert.equal(onDisk.version, 2);
    assert.equal(onDisk.totalFinished, 1);

    // повторный init читает уже новый файл — счётчики те же (миграция не удваивает)
    assert.deepEqual(
      stats.init({ filePath: target, legacyPath: legacy }),
      fullStats({ totalFinished: 1, aiBotWins: 1 })
    );
  });

  it('миграция: существующий новый файл приоритетнее старого', () => {
    const target = tmpFile('n1-migrate-priority.json');
    const legacy = tmpFile('n1-migrate-old.json');
    stats.init({ filePath: target });
    stats.recordGame({ vsAi: false, winnerId: 'p1', winnerColor: 'blue', turns: 4 });
    fs.writeFileSync(
      legacy,
      JSON.stringify({ version: 1, totalFinished: 99, pvpFinished: 99, aiHumanWins: 0, aiBotWins: 0 }),
      'utf8'
    );

    assert.deepEqual(
      stats.init({ filePath: target, legacyPath: legacy }),
      fullStats({
        totalFinished: 1,
        pvpFinished: 1,
        p1Wins: 1,
        winsByColor: colors(1),
        totalTurns: 4,
        avgTurns: 4,
      }),
      'данные нового файла не перетираются старым'
    );
  });

  it('legacyPath по умолчанию не применяется к произвольному filePath (реальные data/ не читаются)', () => {
    const target = tmpFile('n1-no-legacy.json');
    // filePath не совпадает с DEFAULT_FILE_PATH → legacyPath по умолчанию null
    assert.deepEqual(stats.init({ filePath: target }), zeros());
    assert.equal(fs.existsSync(target), false);
  });

  it('disabled: миграции нет, новый файл не создаётся', () => {
    const target = tmpFile('n1-migrate-disabled.json');
    const legacy = tmpFile('n1-migrate-disabled-legacy.json');
    fs.writeFileSync(
      legacy,
      JSON.stringify({ version: 1, totalFinished: 3, pvpFinished: 3, aiHumanWins: 0, aiBotWins: 0 }),
      'utf8'
    );

    assert.deepEqual(stats.init({ filePath: target, legacyPath: legacy, disabled: true }), zeros());
    assert.equal(fs.existsSync(target), false, 'disabled: файл не создаётся даже при наличии legacy');
  });
});

// ---------------------------------------------------------------------------
// 2. server/stats.js — сохранение/загрузка и безопасный фолбэк
// ---------------------------------------------------------------------------

describe('K1: server/stats.js — сохранение и загрузка stats.json', () => {
  it('recordGame сразу пишет файл атомарно (tmp + rename) в формате version 2', () => {
    const file = tmpFile('save-format.json');
    stats.init({ filePath: file });

    stats.recordGame({ vsAi: true, winnerId: 'p1', humanId: 'p1' });
    stats.recordGame({ vsAi: true, winnerId: 'p2', humanId: 'p1' });
    stats.recordGame({ vsAi: false, winnerId: 'p2' });

    assert.equal(fs.existsSync(file), true);
    assert.equal(fs.existsSync(file + '.tmp'), false, 'временный .tmp после rename удалён');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(data.version, stats.STATS_VERSION);
    assert.equal(data.version, 2);
    assert.ok(!Number.isNaN(Date.parse(data.savedAt)), 'savedAt — ISO-дата');
    assert.deepEqual(Object.keys(data).sort(), [
      'aiBotWins',
      'aiHumanWins',
      'p1Wins',
      'p2Wins',
      'pvpFinished',
      'savedAt',
      'totalFinished',
      'totalTurns',
      'version',
      'winsByColor',
    ]);
    assert.deepEqual(
      {
        totalFinished: data.totalFinished,
        pvpFinished: data.pvpFinished,
        aiHumanWins: data.aiHumanWins,
        aiBotWins: data.aiBotWins,
        p1Wins: data.p1Wins,
        p2Wins: data.p2Wins,
        winsByColor: data.winsByColor,
        totalTurns: data.totalTurns,
      },
      {
        totalFinished: 3,
        pvpFinished: 1,
        aiHumanWins: 1,
        aiBotWins: 1,
        p1Wins: 1,
        p2Wins: 2,
        winsByColor: colors(),
        totalTurns: 0,
      }
    );
  });

  it('повторный init читает сохранённые счётчики (перезапуск сервера) и продолжает счёт', () => {
    const file = tmpFile('save-reload.json');
    stats.init({ filePath: file });
    stats.recordGame({ vsAi: false, winnerId: 'p2' });
    stats.recordGame({ vsAi: true, winnerId: 'p1', humanId: 'p1' });
    stats.recordGame({ vsAi: true, winnerId: 'p2', humanId: 'p1' });
    stats.recordGame({ vsAi: true, winnerId: 'neutral', humanId: 'p1' });

    assert.deepEqual(
      stats.init({ filePath: file }),
      fullStats({
        totalFinished: 4,
        pvpFinished: 1,
        aiHumanWins: 1,
        aiBotWins: 2,
        p1Wins: 1,
        p2Wins: 2,
      })
    );
    assert.deepEqual(
      stats.getStats(),
      fullStats({
        totalFinished: 4,
        pvpFinished: 1,
        aiHumanWins: 1,
        aiBotWins: 2,
        p1Wins: 1,
        p2Wins: 2,
      })
    );

    assert.deepEqual(
      stats.recordGame({ vsAi: true, winnerId: 'p1', humanId: 'p1' }),
      fullStats({
        totalFinished: 5,
        pvpFinished: 1,
        aiHumanWins: 2,
        aiBotWins: 2,
        p1Wins: 2,
        p2Wins: 2,
      })
    );
    assert.deepEqual(
      stats.init({ filePath: file }),
      fullStats({
        totalFinished: 5,
        pvpFinished: 1,
        aiHumanWins: 2,
        aiBotWins: 2,
        p1Wins: 2,
        p2Wins: 2,
      })
    );
  });

  it('disabled (SNAPSHOT_DISABLED=1): считает в памяти, но файл не пишет и не читает', () => {
    const file = tmpFile('save-disabled.json');
    assert.equal(fs.existsSync(file), false);

    assert.deepEqual(stats.init({ filePath: file, disabled: true }), zeros());
    assert.equal(stats.isDisabled(), true);
    assert.deepEqual(
      stats.recordGame({ vsAi: true, winnerId: 'p1', humanId: 'p1' }),
      fullStats({ totalFinished: 1, aiHumanWins: 1, p1Wins: 1 })
    );
    assert.equal(fs.existsSync(file), false, 'disabled: файл не создаётся');
    assert.equal(fs.existsSync(file + '.tmp'), false);

    // даже если файл уже есть, disabled его не читает
    fs.writeFileSync(
      file,
      JSON.stringify({ version: 2, totalFinished: 50, pvpFinished: 50, aiHumanWins: 0, aiBotWins: 0 }),
      'utf8'
    );
    assert.deepEqual(stats.init({ filePath: file, disabled: true }), zeros(), 'disabled: файл не читается');
  });
});

describe('K1: server/stats.js — безопасный фолбэк на нули', () => {
  it('битый JSON → нули без исключения; следующая запись перезаписывает файл валидным', () => {
    const file = tmpFile('fallback-json.json');
    fs.writeFileSync(file, '{не json', 'utf8');
    assert.deepEqual(stats.init({ filePath: file }), zeros());

    assert.deepEqual(
      stats.recordGame({ vsAi: false, winnerId: 'p1' }),
      fullStats({ totalFinished: 1, pvpFinished: 1, p1Wins: 1 })
    );
    assert.deepEqual(
      stats.init({ filePath: file }),
      fullStats({ totalFinished: 1, pvpFinished: 1, p1Wins: 1 })
    );
  });

  it('неподдерживаемая форма/версия → нули; кривые значения нормализуются', () => {
    const file = tmpFile('fallback-shape.json');
    for (const raw of [
      'null',
      '[]',
      '"stats"',
      '42',
      JSON.stringify({ version: 99, totalFinished: 9, pvpFinished: 9, aiHumanWins: 9, aiBotWins: 9 }),
    ]) {
      fs.writeFileSync(file, raw, 'utf8');
      assert.deepEqual(stats.init({ filePath: file }), zeros(), `ожидались нули для ${raw}`);
    }

    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, totalFinished: '7', pvpFinished: -3, aiHumanWins: 2.9, aiBotWins: null }),
      'utf8'
    );
    assert.deepEqual(
      stats.init({ filePath: file }),
      fullStats({ totalFinished: 0, pvpFinished: 0, aiHumanWins: 2, aiBotWins: 0 })
    );

    // плоский объект без version (ручная правка) тоже читается
    fs.writeFileSync(
      file,
      JSON.stringify({ totalFinished: 5, pvpFinished: 4, aiHumanWins: 1, aiBotWins: 0 }),
      'utf8'
    );
    assert.deepEqual(
      stats.init({ filePath: file }),
      fullStats({ totalFinished: 5, pvpFinished: 4, aiHumanWins: 1, aiBotWins: 0 })
    );

    // v2 с кривыми расширенными полями нормализуется
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 2,
        totalFinished: 3,
        pvpFinished: 3,
        aiHumanWins: 0,
        aiBotWins: 0,
        p1Wins: 'два',
        p2Wins: 2.7,
        winsByColor: { blue: 'x', red: -1, green: 2.9, gold: null, purple: 8 },
        totalTurns: -4,
      }),
      'utf8'
    );
    assert.deepEqual(
      stats.init({ filePath: file }),
      fullStats({
        totalFinished: 3,
        pvpFinished: 3,
        p2Wins: 2,
        winsByColor: colors(0, 0, 2, 0),
      })
    );
  });

  it('ошибка чтения/записи не роняет сервер: счётчики остаются в памяти, .tmp убирается', () => {
    const dirAsFile = path.join(TMP_DIR, 'fallback-dir');
    fs.mkdirSync(dirAsFile, { recursive: true });

    // путь указывает на каталог: чтение падает → нули
    assert.deepEqual(stats.init({ filePath: dirAsFile }), zeros());
    // запись тоже падает (rename на каталог), но счётчик в памяти растёт
    assert.deepEqual(
      stats.recordGame({ vsAi: false, winnerId: 'p1' }),
      fullStats({ totalFinished: 1, pvpFinished: 1, p1Wins: 1 })
    );
    assert.equal(fs.existsSync(dirAsFile + '.tmp'), false, 'недописанный .tmp удалён');
    assert.deepEqual(
      stats.getStats(),
      fullStats({ totalFinished: 1, pvpFinished: 1, p1Wins: 1 })
    );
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
      /function statsPayload\(\) \{\s*return \{\s*\.\.\.stats\.getStats\(\),\s*activeRooms: rooms\.listRooms\(\)\.length,\s*liveRooms: rooms\.listLiveRooms\(\),\s*\};\s*\}/
    );
    assert.match(src, /function recordGameOver\(room\) \{/);
    assert.match(src, /if \(room\.statsRecorded\) return false;/);
    assert.match(src, /room\.statsRecorded = true;/);
    assert.match(
      src,
      /stats\.recordGame\(\{\s*vsAi,\s*winnerId: room\.state\.winnerId,\s*humanId: human \? human\.id : undefined,\s*winnerColor: winner \? winner\.color : undefined,\s*turns: Number\.isInteger\(room\.state\.turnNumber\) \? room\.state\.turnNumber : 0,\s*\}\);/
    );
    assert.match(
      src,
      /const winner = room\.state\.players\.find\(\(p\) => p\.id === room\.state\.winnerId\) \|\| null;/,
      'N1: цвет победителя берётся из state.players'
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
    // N1: расширенная сводка — отдельный элемент сразу после #lobby-stats
    assert.match(
      html,
      /id="lobby-stats-extra" class="lobby-stats-extra" aria-live="polite"><\/div>/
    );
    assert.ok(
      lobby.includes('id="lobby-stats-extra"'),
      '#lobby-stats-extra внутри #lobby'
    );
    assert.ok(
      lobby.indexOf('id="lobby-stats-extra"') > lobby.indexOf('id="lobby-stats"'),
      'расширенная сводка ниже базовой плашки'
    );
  });

  it('style.css: .lobby-stats оформлена как компактная плашка', () => {
    const css = readPublic('style.css');
    assert.match(css, /\/\* Ступень K1:[\s\S]*?\.lobby-stats \{[^}]*\}/);
    const block = css.slice(css.indexOf('.lobby-stats {'));
    assert.match(block.slice(0, block.indexOf('}')), /padding:\s*6px 12px;/);
    assert.match(block.slice(0, block.indexOf('}')), /border-radius:\s*999px;/);
    assert.match(block.slice(0, block.indexOf('}')), /font-size:\s*12px;/);

    // N1: расширенная сводка — своя пилюля, пустая скрыта
    assert.match(css, /\/\* Ступень N1:[\s\S]*?\.lobby-stats-extra \{[^}]*\}/);
    const extraBlock = css.slice(css.indexOf('.lobby-stats-extra {'));
    assert.match(extraBlock.slice(0, extraBlock.indexOf('}')), /padding:\s*6px 12px;/);
    assert.match(extraBlock.slice(0, extraBlock.indexOf('}')), /border-radius:\s*999px;/);
    assert.match(css, /\.lobby-stats-extra:empty \{\s*display: none;\s*\}/);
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

    // N1: расширенная сводка (лидер по цветам + средняя длина партии) в отдельном элементе
    assert.match(
      client,
      /const lobbyStatsExtraEl = document\.getElementById\('lobby-stats-extra'\);/
    );
    assert.match(client, /const STATS_COLOR_ORDER = \['blue', 'red', 'green', 'gold'\];/);
    assert.match(client, /function statsLeaderColor\(snapshot\) \{/);
    assert.match(client, /function statsAvgTurns\(snapshot\) \{/);
    assert.match(client, /function formatLobbyStatsExtra\(snapshot\) \{/);
    assert.match(client, /return t\('lobby\.statsExtra', \{/);
    assert.match(
      client,
      /if \(lobbyStatsExtraEl\) lobbyStatsExtraEl\.textContent = formatLobbyStatsExtra\(lobbyStats\);/
    );
  });

  it('N1: i18n — ключи lobby.statsExtra/lobby.noData есть в обоих словарях', () => {
    const i18n = readPublic('i18n.js');
    assert.equal(
      (i18n.match(/'lobby\.statsExtra':/g) || []).length,
      2,
      'lobby.statsExtra — в ru и en'
    );
    assert.equal((i18n.match(/'lobby\.noData':/g) || []).length, 2, 'lobby.noData — в ru и en');
    assert.match(i18n, /'lobby\.statsExtra': '[^']*\{leader\}[^']*\{avgTurns\}[^']*'/);
    const enPart = i18n.slice(i18n.indexOf("'lobby.statsExtra': '", i18n.indexOf('lobby.statsExtra') + 1));
    assert.ok(
      !/[а-яА-Я]/.test(enPart.slice(0, enPart.indexOf('\n'))),
      'английская строка lobby.statsExtra без кириллицы'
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

  assert.deepEqual(await a.next('stats_update'), payloadStats(0));
  assert.deepEqual(await b.next('stats_update'), payloadStats(0));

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
      assert.deepEqual(res.body, payloadStats(0));
    });

    it('stats_update при подключении сокета; activeRooms растёт с комнатой в памяти', async () => {
      lobby = await connect(port);
      const first = await lobby.next('stats_update');
      assert.deepEqual(first, payloadStats(0));

      // комната в ожидании второго игрока — activeRooms в /api/stats становится 1
      const joined = await lobby.join('k1-wait', 'sess-k1-wait-a');
      assert.equal(joined.event, 'room_joined');
      assert.equal(joined.payload.waiting, true);

      const res = await getJson(`http://127.0.0.1:${port}/api/stats`);
      assert.deepEqual(res.body, payloadStats(1));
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
    // N1: ожидаемые счётчики после PvP-партии (победитель p1 — синий, 4 end_turn → 5 ходов).
    const afterGame = {
      totalFinished: 1,
      pvpFinished: 1,
      p1Wins: 1,
      winsByColor: colors(1),
      totalTurns: 5,
      avgTurns: 5,
    };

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
      assert.deepEqual(await observer.next('stats_update'), payloadStats(0));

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
      // N1: победитель p1 (синий, цвет по умолчанию), 4 end_turn → turnNumber = 5
      const expected = payloadStats(1, afterGame);
      assert.deepEqual(await observer.next('stats_update'), expected);
      assert.deepEqual(await a.next('stats_update'), expected);
      assert.deepEqual(await b.next('stats_update'), expected);

      // GET /api/stats отдаёт те же значения
      const api = await getJson(`http://127.0.0.1:${port}/api/stats`);
      assert.equal(api.status, 200);
      assert.deepEqual(api.body, expected);

      // stats.json записан на диск в формате version 2 (N1: расширенные поля)
      assert.equal(fs.existsSync(statsFile), true, 'stats.json создан после первой завершённой партии');
      const onDisk = JSON.parse(fs.readFileSync(statsFile, 'utf8'));
      assert.equal(onDisk.version, 2);
      assert.ok(!Number.isNaN(Date.parse(onDisk.savedAt)));
      assert.deepEqual(
        {
          totalFinished: onDisk.totalFinished,
          pvpFinished: onDisk.pvpFinished,
          aiHumanWins: onDisk.aiHumanWins,
          aiBotWins: onDisk.aiBotWins,
          p1Wins: onDisk.p1Wins,
          p2Wins: onDisk.p2Wins,
          winsByColor: onDisk.winsByColor,
          totalTurns: onDisk.totalTurns,
        },
        {
          totalFinished: 1,
          pvpFinished: 1,
          aiHumanWins: 0,
          aiBotWins: 0,
          p1Wins: 1,
          p2Wins: 0,
          winsByColor: colors(1),
          totalTurns: 5,
        }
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
      assert.deepEqual(api.body, payloadStats(0, afterGame));

      const lobby = await connect(port2);
      openClients.push(lobby);
      assert.deepEqual(await lobby.next('stats_update'), payloadStats(0, afterGame));
    });
  }
);
