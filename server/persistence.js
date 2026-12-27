// Ступень B: персистентность комнат — файл-снапшот JSON (без БД и новых зависимостей).
// Снапшот пишется целиком и атомарно (tmp + rename) с дебаунсом после мутаций комнат;
// при завершении процесса и удалении комнаты — немедленный flush.
//
// Формат файла:
//   { "version": 1, "savedAt": "<ISO>", "rooms": [ { roomId, started, state, players: [{ id, sessionId }] } ] }
// Битый/несовместимый файл переименовывается в rooms.json.corrupt-<ts>.bak, старт с пустых комнат.

const fs = require('fs');
const path = require('path');
const rooms = require('./rooms');

const SNAPSHOT_VERSION = 1;
const DEFAULT_FILE_PATH = path.join(__dirname, '..', 'data', 'rooms.json');
const DEFAULT_DEBOUNCE_MS = 300;

let filePath = DEFAULT_FILE_PATH;
let debounceMs = DEFAULT_DEBOUNCE_MS;
let disabled = false;
let dirty = false;
let timer = null;
let exitHooksRegistered = false;

function log(message) {
  console.log(`[persist] ${message}`);
}

/**
 * Инициализация: читает снапшот (если есть) и восстанавливает комнаты.
 * Вызывать до server.listen и до приёма соединений.
 *
 * @param {{ filePath?: string, debounceMs?: number, disabled?: boolean }} [options]
 * @returns {{ restored: number, skipped: number, roomIds: string[] }}
 */
function init(options) {
  const opts = options || {};
  filePath =
    typeof opts.filePath === 'string' && opts.filePath !== ''
      ? opts.filePath
      : DEFAULT_FILE_PATH;
  debounceMs =
    Number.isFinite(opts.debounceMs) && opts.debounceMs >= 0
      ? opts.debounceMs
      : DEFAULT_DEBOUNCE_MS;
  disabled = Boolean(opts.disabled);

  if (disabled) {
    log('disabled (snapshot is not read or written)');
    return { restored: 0, skipped: 0, roomIds: [] };
  }

  registerExitHooks();
  return loadSnapshot();
}

function loadSnapshot() {
  if (!fs.existsSync(filePath)) {
    log(`no snapshot at ${filePath}, starting empty`);
    return { restored: 0, skipped: 0, roomIds: [] };
  }

  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    log(`read failed ${filePath}: ${err.message}, starting empty`);
    return { restored: 0, skipped: 0, roomIds: [] };
  }

  let data = null;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    quarantine(`invalid JSON: ${err.message}`);
    return { restored: 0, skipped: 0, roomIds: [] };
  }

  if (
    !data ||
    typeof data !== 'object' ||
    data.version !== SNAPSHOT_VERSION ||
    !Array.isArray(data.rooms)
  ) {
    quarantine(`unsupported snapshot shape/version=${data && data.version}`);
    return { restored: 0, skipped: 0, roomIds: [] };
  }

  const { restored, skipped } = rooms.importRooms(data.rooms);
  const roomIds = [];
  for (const item of data.rooms) {
    const id = item && typeof item.roomId === 'string' ? item.roomId.trim() : '';
    if (id && rooms.getRoom(id) && !roomIds.includes(id)) roomIds.push(id);
  }

  log(`restored rooms=${restored} skipped=${skipped} file=${filePath}`);
  return { restored, skipped, roomIds };
}

function quarantine(reason) {
  const backup = `${filePath}.corrupt-${Date.now()}.bak`;
  try {
    fs.renameSync(filePath, backup);
    log(`corrupt snapshot (${reason}), moved to ${backup}, starting empty`);
  } catch (err) {
    log(`corrupt snapshot (${reason}), backup failed: ${err.message}, starting empty`);
  }
}

/** Пометить снапшот «грязным» и запланировать запись через debounce. */
function markDirty() {
  if (disabled) return;
  dirty = true;
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    flushNow();
  }, debounceMs);
}

/**
 * Немедленная запись снапшота (если есть несохранённые изменения).
 * Ошибки записи логируются и не роняют сервер; изменения остаются «грязными».
 *
 * @returns {boolean} true, если всё сохранено (или сохранять нечего)
 */
function flushNow() {
  if (disabled) return true;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (!dirty) return true;
  dirty = false;

  const snapshot = {
    version: SNAPSHOT_VERSION,
    savedAt: new Date().toISOString(),
    rooms: rooms.exportRooms(),
  };
  const json = JSON.stringify(snapshot);
  const tmpPath = `${filePath}.tmp`;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(tmpPath, json, 'utf8');
    fs.renameSync(tmpPath, filePath);
    log(
      `saved rooms=${snapshot.rooms.length} bytes=${Buffer.byteLength(json)} file=${filePath}`
    );
    return true;
  } catch (err) {
    dirty = true; // попробуем ещё раз при следующей мутации или выходе
    log(`save failed ${filePath}: ${err.message}`);
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (cleanupErr) {
      /* ignore */
    }
    return false;
  }
}

function registerExitHooks() {
  if (exitHooksRegistered) return;
  exitHooksRegistered = true;

  const onSignal = (signal) => {
    flushNow();
    log(`flush on ${signal}, exiting`);
    process.exit(0);
  };
  // На Windows жёсткое убийство процесса (taskkill / TerminateProcess) обработчик
  // не вызывает — штатная запись идёт по debounce; хук страхует Ctrl+C в консоли.
  process.once('SIGINT', () => onSignal('SIGINT'));
  process.once('SIGTERM', () => onSignal('SIGTERM'));
}

function getFilePath() {
  return filePath;
}

module.exports = { init, markDirty, flushNow, getFilePath };
