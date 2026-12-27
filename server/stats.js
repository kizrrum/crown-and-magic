// Ступень K1: статистика завершённых партий (без БД и новых зависимостей).
// Счётчики живут в памяти процесса, при каждом game_over увеличиваются в server/server.js
// (ровно один раз на партию через room.statsRecorded) и атомарно пишутся в data/stats.json
// (tmp + rename). При SNAPSHOT_DISABLED=1 файл не читается и не пишется — только память.
//
// Формат файла:
//   { "version": 1, "savedAt": "<ISO>", "totalFinished": 0, "pvpFinished": 0,
//     "aiHumanWins": 0, "aiBotWins": 0 }
// Битый/несовместимый файл не роняет сервер: счётчики начинаются с нулей и
// перезаписываются при следующем завершении партии.

const fs = require('fs');
const path = require('path');

const STATS_VERSION = 1;
const DEFAULT_FILE_PATH = path.join(__dirname, '..', 'data', 'stats.json');
const COUNTER_KEYS = ['totalFinished', 'pvpFinished', 'aiHumanWins', 'aiBotWins'];
const DEFAULT_HUMAN_ID = 'p1';

let filePath = DEFAULT_FILE_PATH;
let disabled = false;
let state = emptyStats();

function log(message) {
  console.log(`[stats] ${message}`);
}

function emptyStats() {
  return { totalFinished: 0, pvpFinished: 0, aiHumanWins: 0, aiBotWins: 0 };
}

/** Неотрицательное целое из значения файла; всё остальное — 0 (безопасный фолбэк). */
function normalizeCount(value) {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * Инициализация: сбрасывает счётчики и читает файл статистики (если он есть).
 * Вызывать до server.listen и до приёма соединений.
 *
 * @param {{ filePath?: string, disabled?: boolean }} [options]
 * @returns {{ totalFinished: number, pvpFinished: number, aiHumanWins: number, aiBotWins: number }}
 */
function init(options) {
  const opts = options || {};
  filePath =
    typeof opts.filePath === 'string' && opts.filePath !== '' ? opts.filePath : DEFAULT_FILE_PATH;
  disabled = Boolean(opts.disabled);
  state = emptyStats();

  if (disabled) {
    log('disabled (stats are not read or written)');
    return getStats();
  }

  load();
  return getStats();
}

function load() {
  if (!fs.existsSync(filePath)) {
    log(`no stats at ${filePath}, starting from zeros`);
    return;
  }

  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    log(`read failed ${filePath}: ${err.message}, starting from zeros`);
    return;
  }

  let data = null;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    log(`invalid JSON in ${filePath}: ${err.message}, starting from zeros`);
    return;
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    log(`unsupported stats shape in ${filePath}, starting from zeros`);
    return;
  }
  if (data.version !== undefined && data.version !== STATS_VERSION) {
    log(`unsupported stats version=${data.version} in ${filePath}, starting from zeros`);
    return;
  }

  state = {
    totalFinished: normalizeCount(data.totalFinished),
    pvpFinished: normalizeCount(data.pvpFinished),
    aiHumanWins: normalizeCount(data.aiHumanWins),
    aiBotWins: normalizeCount(data.aiBotWins),
  };
  log(
    `loaded totalFinished=${state.totalFinished} pvpFinished=${state.pvpFinished} ` +
      `aiHumanWins=${state.aiHumanWins} aiBotWins=${state.aiBotWins} file=${filePath}`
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
 * @param {{ vsAi?: boolean, winnerId?: string, humanId?: string }} result
 * @returns {{ totalFinished: number, pvpFinished: number, aiHumanWins: number, aiBotWins: number }}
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
  return {
    totalFinished: state.totalFinished,
    pvpFinished: state.pvpFinished,
    aiHumanWins: state.aiHumanWins,
    aiBotWins: state.aiBotWins,
  };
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
  COUNTER_KEYS,
  DEFAULT_HUMAN_ID,
  init,
  recordGame,
  getStats,
  getFilePath,
  isDisabled,
  normalizeCount,
  emptyStats,
};
