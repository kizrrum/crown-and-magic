// Ступень K1 + N1: статистика завершённых партий (без БД и новых зависимостей).
// Счётчики живут в памяти процесса, при каждом game_over увеличиваются в server/server.js
// (ровно один раз на партию через room.statsRecorded) и атомарно пишутся в файл статистики
// (tmp + rename). При SNAPSHOT_DISABLED=1 файл не читается и не пишется — только память.
//
// Ступень N1 — защита файла от затирания при коммитах/пересборке:
// - если STATS_PATH не задан явно, файл статистики лежит ВНЕ Git-репозитория:
//   os.homedir()/.crown-and-magic/stats.json (git clean, очистка data/ и пересборка
//   контейнера на хостинге накопленную статистику больше не затирают);
// - если нового файла ещё нет, а старый data/stats.json существует — при init() данные
//   автоматически переносятся в новый путь (миграция путей); старый файл не удаляется,
//   повторная миграция не срабатывает (новый файл уже есть).
//
// Формат файла (v2):
//   { "version": 2, "savedAt": "<ISO>", "totalFinished": 0, "pvpFinished": 0,
//     "aiHumanWins": 0, "aiBotWins": 0, "p1Wins": 0, "p2Wins": 0,
//     "winsByColor": { "blue": 0, "red": 0, "green": 0, "gold": 0 }, "totalTurns": 0 }
// Старый файл v1 (без p1Wins/p2Wins/winsByColor/totalTurns) читается без потерь:
// прежние счётчики сохраняются, новые поля начинаются с нулей.
// Битый/несовместимый файл не роняет сервер: счётчики начинаются с нулей и
// перезаписываются при следующем завершении партии.

const fs = require('fs');
const os = require('os');
const path = require('path');

const STATS_VERSION = 2;
// N1: старый путь внутри репозитория — только источник миграции.
const LEGACY_FILE_PATH = path.join(__dirname, '..', 'data', 'stats.json');
// N1: путь по умолчанию — вне Git-репозитория (домашняя папка пользователя).
function safeHomedir() {
  try {
    const home = os.homedir();
    if (typeof home === 'string' && home !== '') return home;
  } catch (err) {
    /* ignore */
  }
  return path.join(__dirname, '..');
}

const DEFAULT_FILE_PATH = path.join(safeHomedir(), '.crown-and-magic', 'stats.json');
const COUNTER_KEYS = ['totalFinished', 'pvpFinished', 'aiHumanWins', 'aiBotWins'];
const COLOR_KEYS = ['blue', 'red', 'green', 'gold']; // синхронно с PLAYER_COLORS (server/engine.js)
const DEFAULT_HUMAN_ID = 'p1';

let filePath = DEFAULT_FILE_PATH;
let legacyPath = null;
let disabled = false;
let state = emptyCounters();

function log(message) {
  console.log(`[stats] ${message}`);
}

/** Внутренний набор счётчиков v2 (без вычисляемого avgTurns). */
function emptyCounters() {
  return {
    totalFinished: 0,
    pvpFinished: 0,
    aiHumanWins: 0,
    aiBotWins: 0,
    p1Wins: 0,
    p2Wins: 0,
    winsByColor: { blue: 0, red: 0, green: 0, gold: 0 },
    totalTurns: 0,
  };
}

/** Публичный снимок статистики: счётчики + вычисляемое среднее и копия цветов. */
function publicStats(counters) {
  const src = counters && typeof counters === 'object' ? counters : emptyCounters();
  const totalFinished = normalizeCount(src.totalFinished);
  const totalTurns = normalizeCount(src.totalTurns);
  return {
    totalFinished,
    pvpFinished: normalizeCount(src.pvpFinished),
    aiHumanWins: normalizeCount(src.aiHumanWins),
    aiBotWins: normalizeCount(src.aiBotWins),
    p1Wins: normalizeCount(src.p1Wins),
    p2Wins: normalizeCount(src.p2Wins),
    winsByColor: normalizeWinsByColor(src.winsByColor),
    totalTurns,
    avgTurns: computeAvgTurns(totalTurns, totalFinished),
  };
}

/** Неотрицательное целое из значения файла; всё остальное — 0 (безопасный фолбэк). */
function normalizeCount(value) {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** Победы по цветам знамени: только blue/red/green/gold, остальное — нули. */
function normalizeWinsByColor(value) {
  const out = { blue: 0, red: 0, green: 0, gold: 0 };
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const color of COLOR_KEYS) {
      out[color] = normalizeCount(value[color]);
    }
  }
  return out;
}

/** Средняя длина партии в ходах (при totalFinished = 0 — 0, без деления на ноль). */
function computeAvgTurns(totalTurns, totalFinished) {
  const turns = normalizeCount(totalTurns);
  const games = normalizeCount(totalFinished);
  if (games <= 0) return 0;
  return Math.round((turns / games) * 10) / 10;
}

/** Нулевая публичная статистика (v2-форма). */
function emptyStats() {
  return publicStats(emptyCounters());
}

/**
 * Инициализация: сбрасывает счётчики и читает файл статистики (если он есть).
 * Вызывать до server.listen и до приёма соединений.
 *
 * @param {{ filePath?: string, legacyPath?: string | null, disabled?: boolean }} [options]
 * @returns {object} публичный снимок статистики
 */
function init(options) {
  const opts = options || {};
  filePath =
    typeof opts.filePath === 'string' && opts.filePath !== '' ? opts.filePath : DEFAULT_FILE_PATH;
  // N1: миграция из старого data/stats.json по умолчанию работает только для пути
  // по умолчанию; явный legacyPath (в т.ч. null) всегда главнее.
  const defaultLegacy = filePath === DEFAULT_FILE_PATH ? LEGACY_FILE_PATH : null;
  const chosenLegacy = opts.legacyPath !== undefined ? opts.legacyPath : defaultLegacy;
  legacyPath = typeof chosenLegacy === 'string' && chosenLegacy !== '' ? chosenLegacy : null;
  disabled = Boolean(opts.disabled);
  state = emptyCounters();

  if (disabled) {
    log('disabled (stats are not read or written)');
    return getStats();
  }

  load();
  return getStats();
}

/**
 * Чтение файла статистики (v1/v2) в счётчики.
 * Возвращает null при любой проблеме (файл не читается, битый JSON, неподдерживаемая форма).
 */
function readCountersFrom(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    log(`read failed ${file}: ${err.message}, starting from zeros`);
    return null;
  }

  let data = null;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    log(`invalid JSON in ${file}: ${err.message}, starting from zeros`);
    return null;
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    log(`unsupported stats shape in ${file}, starting from zeros`);
    return null;
  }
  // N1: версия 1 (и файл без version) конвертируется в v2 без потерь; прочие — нули.
  if (data.version !== undefined && data.version !== 1 && data.version !== STATS_VERSION) {
    log(`unsupported stats version=${data.version} in ${file}, starting from zeros`);
    return null;
  }

  return {
    totalFinished: normalizeCount(data.totalFinished),
    pvpFinished: normalizeCount(data.pvpFinished),
    aiHumanWins: normalizeCount(data.aiHumanWins),
    aiBotWins: normalizeCount(data.aiBotWins),
    p1Wins: normalizeCount(data.p1Wins),
    p2Wins: normalizeCount(data.p2Wins),
    winsByColor: normalizeWinsByColor(data.winsByColor),
    totalTurns: normalizeCount(data.totalTurns),
  };
}

function load() {
  if (fs.existsSync(filePath)) {
    const counters = readCountersFrom(filePath);
    if (!counters) return;
    state = counters;
    log(
      `loaded totalFinished=${state.totalFinished} pvpFinished=${state.pvpFinished} ` +
        `aiHumanWins=${state.aiHumanWins} aiBotWins=${state.aiBotWins} ` +
        `p1Wins=${state.p1Wins} p2Wins=${state.p2Wins} totalTurns=${state.totalTurns} file=${filePath}`
    );
    return;
  }

  // N1: нового файла ещё нет — пробуем перенести старый data/stats.json.
  if (legacyPath && fs.existsSync(legacyPath)) {
    migrateLegacy();
    return;
  }

  log(`no stats at ${filePath}, starting from zeros`);
}

/** N1: перенос статистики из старого пути в новый (старый файл остаётся на месте). */
function migrateLegacy() {
  const counters = readCountersFrom(legacyPath);
  if (!counters) return;
  state = counters;
  const saved = save();
  log(
    `migrated totalFinished=${state.totalFinished} pvpFinished=${state.pvpFinished} ` +
      `aiHumanWins=${state.aiHumanWins} aiBotWins=${state.aiBotWins} ` +
      `p1Wins=${state.p1Wins} p2Wins=${state.p2Wins} totalTurns=${state.totalTurns} ` +
      `from=${legacyPath} to=${filePath} saved=${saved}`
  );
}

/**
 * Учесть завершённую партию (вызывается ровно один раз на партию из server/server.js).
 *
 * Классификация:
 * - vsAi !== true → pvpFinished (завершённая PvP-партия, в т.ч. если герой погиб от монстра);
 * - vsAi === true и winnerId === humanId → aiHumanWins (человек победил ИИ);
 * - vsAi === true и победитель другой (бот p2 или монстр) → aiBotWins (победа ИИ-стороны).
 *
 * Расширенные метрики (N1):
 * - p1Wins/p2Wins — победы стороны p1/p2 (победа монстра не учитывается);
 * - winsByColor — победы по цвету знамени победителя (blue/red/green/gold);
 * - totalTurns — сумма ходов во всех завершённых партиях (avgTurns считается на лету).
 *
 * @param {{ vsAi?: boolean, winnerId?: string, humanId?: string, winnerColor?: string, turns?: number }} result
 * @returns {object} публичный снимок статистики
 */
function recordGame(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return getStats();

  const vsAi = result.vsAi === true;
  const winnerId = typeof result.winnerId === 'string' ? result.winnerId : '';
  const humanId =
    typeof result.humanId === 'string' && result.humanId !== ''
      ? result.humanId
      : DEFAULT_HUMAN_ID;

  state.totalFinished += 1;
  if (!vsAi) {
    state.pvpFinished += 1;
  } else if (winnerId === humanId) {
    state.aiHumanWins += 1;
  } else {
    state.aiBotWins += 1;
  }

  if (winnerId === 'p1') {
    state.p1Wins += 1;
  } else if (winnerId === 'p2') {
    state.p2Wins += 1;
  }

  const winnerColor = typeof result.winnerColor === 'string' ? result.winnerColor : '';
  // Цвет знамени победителя учитывается только для побед стороны p1/p2 (монстр — не сторона).
  if ((winnerId === 'p1' || winnerId === 'p2') && COLOR_KEYS.includes(winnerColor)) {
    state.winsByColor[winnerColor] += 1;
  }

  state.totalTurns += normalizeCount(result.turns);

  save();
  return getStats();
}

function save() {
  if (disabled) return false;

  const snapshot = {
    version: STATS_VERSION,
    savedAt: new Date().toISOString(),
    totalFinished: state.totalFinished,
    pvpFinished: state.pvpFinished,
    aiHumanWins: state.aiHumanWins,
    aiBotWins: state.aiBotWins,
    p1Wins: state.p1Wins,
    p2Wins: state.p2Wins,
    winsByColor: normalizeWinsByColor(state.winsByColor),
    totalTurns: state.totalTurns,
  };
  const tmpPath = `${filePath}.tmp`;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(snapshot), 'utf8');
    fs.renameSync(tmpPath, filePath);
    return true;
  } catch (err) {
    log(`save failed ${filePath}: ${err.message}`);
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (cleanupErr) {
      /* ignore */
    }
    return false;
  }
}

/** Копия счётчиков (вход/выход не дают мутировать внутреннее состояние). */
function getStats() {
  return publicStats(state);
}

function getFilePath() {
  return filePath;
}

function isDisabled() {
  return disabled;
}

module.exports = {
  STATS_VERSION,
  DEFAULT_FILE_PATH,
  LEGACY_FILE_PATH,
  COUNTER_KEYS,
  COLOR_KEYS,
  DEFAULT_HUMAN_ID,
  init,
  recordGame,
  getStats,
  getFilePath,
  isDisabled,
  normalizeCount,
  normalizeWinsByColor,
  computeAvgTurns,
  emptyStats,
};
