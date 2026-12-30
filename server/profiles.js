// Ступень V1: мраморное серверное хранилище профилей полководцев, 8 достижений
// и Доска почёта (Топ-10). Без БД и новых зависимостей: только fs/os/path.
//
// Файл профилей лежит ВНЕ Git-репозитория — os.homedir()/.crown-and-magic/profiles.json
// (рядом со статистикой), переопределяется PROFILES_PATH; при SNAPSHOT_DISABLED=1
// файл не читается и не пишется — профили живут только в памяти (тесты/CI).
// Запись атомарная: profiles.json.tmp + renameSync. Битый/чужой файл не роняет сервер:
// профили стартуют с пустого набора и перезаписываются при первом сохранении.
//
// Формат файла (v1):
//   { "version": 1, "savedAt": "<ISO>", "profiles": { "<profileId>": { ...Profile } } }
//
// Profile:
//   { profileId, name, winsTotal, winsHardAi, winsPvp, winsRandomMap,
//     maxArtifactsInWin, flawlessWins, mageGuildWins, unlocked: [], updatedAt }
//
// Источник истины — сервер: счётчики и достижения открываются только здесь по итогам
// партии/боя (см. server/server.js), клиент лишь показывает то, что пришло в profile_update.

const fs = require('fs');
const os = require('os');
const path = require('path');

const PROFILES_VERSION = 1;
const MAX_NAME_LENGTH = 20; // имя полководца в UI: до 20 символов
const MAX_PROFILE_ID_LENGTH = 64;
const LEADERBOARD_SIZE = 10;
// «Охотник за реликвиями»: победа с 4 собранными артефактами (синхронно с ARTIFACT_IDS в engine.js).
const RELIC_HUNTER_ARTIFACTS = 4;
// «Легенда Короны»: 10 побед (порог совпадает с титулом «Великий Магистр»).
const CROWN_LEGEND_WINS = 10;

// Иерархия титулов: считается на сервере по числу побед (0 / 1–2 / 3–5 / 6–9 / 10+).
const TITLE_TIERS = Object.freeze([
  Object.freeze({ level: 1, id: 'recruit', minWins: 0 }),
  Object.freeze({ level: 2, id: 'pathfinder', minWins: 1 }),
  Object.freeze({ level: 3, id: 'warlord', minWins: 3 }),
  Object.freeze({ level: 4, id: 'commander', minWins: 6 }),
  Object.freeze({ level: 5, id: 'grand_marshal', minWins: 10 }),
]);

// 8 каноничных достижений (порядок важен — он же порядок сетки в «Зале славы»).
const ACHIEVEMENT_IDS = Object.freeze([
  'first_blood',
  'veteran_slayer',
  'relic_hunter',
  'archmage',
  'flawless',
  'explorer',
  'arena_champion',
  'crown_legend',
]);

function safeHomedir() {
  try {
    const home = os.homedir();
    if (typeof home === 'string' && home !== '') return home;
  } catch (err) {
    /* ignore */
  }
  return path.join(__dirname, '..');
}

const DEFAULT_FILE_PATH = path.join(safeHomedir(), '.crown-and-magic', 'profiles.json');

let filePath = DEFAULT_FILE_PATH;
let disabled = false;
let state = new Map(); // profileId -> Profile (внутренние объекты)

function log(message) {
  console.log(`[profiles] ${message}`);
}

/** Неотрицательное целое из значения файла; всё остальное — 0. */
function normalizeCount(value) {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** Идентификатор профиля: непустая строка без управляющих символов, до 64 знаков. */
function normalizeProfileId(value) {
  if (typeof value !== 'string') return null;
  let out = '';
  for (const ch of value) {
    const code = ch.codePointAt(0);
    if (code < 32 || code === 127) continue;
    out += ch;
  }
  out = out.trim();
  if (out === '' || out.length > MAX_PROFILE_ID_LENGTH) return null;
  return out;
}

/** Имя полководца: строка без управляющих символов, trim, не длиннее 20 символов. */
function normalizeName(value) {
  if (typeof value !== 'string') return '';
  let out = '';
  for (const ch of value) {
    const code = ch.codePointAt(0);
    if (code < 32 || code === 127) continue;
    out += ch;
  }
  out = out.trim();
  if (out.length > MAX_NAME_LENGTH) out = out.slice(0, MAX_NAME_LENGTH).trim();
  return out;
}

/** Открытые достижения: только каноничные ID, без дублей, в каноничном порядке. */
function normalizeUnlocked(list) {
  const set = new Set(Array.isArray(list) ? list : []);
  return ACHIEVEMENT_IDS.filter((id) => set.has(id));
}

/** Пустой профиль (нулевые счётчики, пустые достижения). */
function emptyProfile(profileId) {
  return {
    profileId,
    name: '',
    winsTotal: 0,
    winsHardAi: 0,
    winsPvp: 0,
    winsRandomMap: 0,
    maxArtifactsInWin: 0,
    flawlessWins: 0,
    mageGuildWins: 0,
    unlocked: [],
    updatedAt: null,
  };
}

/** Нормализация записи профиля из файла/памяти (безопасные фолбэки на нули). */
function normalizeProfile(profileId, raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    profileId,
    name: normalizeName(src.name),
    winsTotal: normalizeCount(src.winsTotal),
    winsHardAi: normalizeCount(src.winsHardAi),
    winsPvp: normalizeCount(src.winsPvp),
    winsRandomMap: normalizeCount(src.winsRandomMap),
    maxArtifactsInWin: normalizeCount(src.maxArtifactsInWin),
    flawlessWins: normalizeCount(src.flawlessWins),
    mageGuildWins: normalizeCount(src.mageGuildWins),
    unlocked: normalizeUnlocked(src.unlocked),
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : null,
  };
}

/** Титул по числу побед: { level (1..5), id }. */
function titleForWins(wins) {
  const total = normalizeCount(wins);
  let tier = TITLE_TIERS[0];
  for (const candidate of TITLE_TIERS) {
    if (total >= candidate.minWins) tier = candidate;
  }
  return { level: tier.level, id: tier.id };
}

/** Какие достижения положены профилю по его счётчикам (каноничный порядок). */
function achievementsFor(profile) {
  const p = profile && typeof profile === 'object' ? profile : emptyProfile('');
  const out = [];
  if (normalizeCount(p.winsTotal) >= 1) out.push('first_blood');
  if (normalizeCount(p.winsHardAi) >= 1) out.push('veteran_slayer');
  if (normalizeCount(p.maxArtifactsInWin) >= RELIC_HUNTER_ARTIFACTS) out.push('relic_hunter');
  if (normalizeCount(p.mageGuildWins) >= 1) out.push('archmage');
  if (normalizeCount(p.flawlessWins) >= 1) out.push('flawless');
  if (normalizeCount(p.winsRandomMap) >= 1) out.push('explorer');
  if (normalizeCount(p.winsPvp) >= 1) out.push('arena_champion');
  if (normalizeCount(p.winsTotal) >= CROWN_LEGEND_WINS) out.push('crown_legend');
  return out;
}

/**
 * Открыть все положенные достижения. Возвращает список открытых СЕЙЧАС
 * (пустой массив, если всё уже было открыто — повторно ничего не «выпадает»).
 */
function unlockAchievements(profile) {
  const already = new Set(normalizeUnlocked(profile.unlocked));
  const newlyUnlocked = [];
  for (const id of achievementsFor(profile)) {
    if (already.has(id)) continue;
    already.add(id);
    newlyUnlocked.push(id);
  }
  profile.unlocked = ACHIEVEMENT_IDS.filter((id) => already.has(id));
  return newlyUnlocked;
}

/** Публичная часть профиля (для владельца: с unlocked, счётчиками и титулом). */
function publicProfile(profile) {
  const p = profile || emptyProfile('');
  const unlocked = normalizeUnlocked(p.unlocked);
  const title = titleForWins(p.winsTotal);
  return {
    profileId: p.profileId,
    name: p.name,
    winsTotal: p.winsTotal,
    winsHardAi: p.winsHardAi,
    winsPvp: p.winsPvp,
    winsRandomMap: p.winsRandomMap,
    maxArtifactsInWin: p.maxArtifactsInWin,
    flawlessWins: p.flawlessWins,
    mageGuildWins: p.mageGuildWins,
    unlocked,
    achievements: unlocked.length,
    title: { level: title.level, id: title.id },
    updatedAt: p.updatedAt,
  };
}

/**
 * Публичная запись Доски почёта: только публичная часть профиля,
 * никаких внутренних полей (счётчики «Безупречных»/Гильдии и т.п. остаются у владельца).
 */
function publicLeaderboardEntry(profile) {
  const p = profile || emptyProfile('');
  const unlocked = normalizeUnlocked(p.unlocked);
  const title = titleForWins(p.winsTotal);
  return {
    profileId: p.profileId,
    name: p.name,
    winsTotal: p.winsTotal,
    achievements: unlocked.length,
    title: { level: title.level, id: title.id },
  };
}

/** В Доску почёта попадают только профили с победами или заданным именем. */
function isLeaderboardEligible(profile) {
  if (!profile || typeof profile !== 'object') return false;
  return normalizeCount(profile.winsTotal) > 0 || normalizeName(profile.name) !== '';
}

function compareLeaderboard(a, b) {
  if (b.winsTotal !== a.winsTotal) return b.winsTotal - a.winsTotal;
  if (b.achievements !== a.achievements) return b.achievements - a.achievements;
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  if (a.profileId === b.profileId) return 0;
  return a.profileId < b.profileId ? -1 : 1;
}

/** Доска почёта: Топ-N (по умолчанию 10) по победам и числу достижений. */
function getLeaderboard(limit) {
  const size = Number.isInteger(limit) && limit > 0 ? limit : LEADERBOARD_SIZE;
  const entries = [];
  for (const profile of state.values()) {
    if (!isLeaderboardEligible(profile)) continue;
    entries.push(publicLeaderboardEntry(profile));
  }
  entries.sort(compareLeaderboard);
  return entries.slice(0, size);
}

/**
 * Инициализация: сбрасывает профили и читает файл (если он есть).
 * Вызывать до server.listen и до приёма соединений.
 */
function init(options) {
  const opts = options || {};
  filePath =
    typeof opts.filePath === 'string' && opts.filePath !== '' ? opts.filePath : DEFAULT_FILE_PATH;
  disabled = Boolean(opts.disabled);
  state = new Map();

  if (disabled) {
    log('disabled (profiles are not read or written)');
    return;
  }
  load();
}

function readProfilesFrom(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    log(`read failed ${file}: ${err.message}, starting empty`);
    return null;
  }

  let data = null;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    log(`invalid JSON in ${file}: ${err.message}, starting empty`);
    return null;
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    log(`unsupported profiles shape in ${file}, starting empty`);
    return null;
  }
  if (data.version !== undefined && data.version !== PROFILES_VERSION) {
    log(`unsupported profiles version=${data.version} in ${file}, starting empty`);
    return null;
  }
  const src = data.profiles;
  if (!src || typeof src !== 'object' || Array.isArray(src)) {
    log(`no profiles map in ${file}, starting empty`);
    return null;
  }

  const out = new Map();
  for (const [key, value] of Object.entries(src)) {
    const profileId = normalizeProfileId(key);
    if (!profileId) continue;
    out.set(profileId, normalizeProfile(profileId, value));
  }
  return out;
}

function load() {
  if (!fs.existsSync(filePath)) {
    log(`no profiles at ${filePath}, starting empty`);
    return;
  }
  const loaded = readProfilesFrom(filePath);
  if (!loaded) return;
  state = loaded;
  log(`loaded profiles=${state.size} file=${filePath}`);
}

function save() {
  if (disabled) return false;

  const snapshot = {
    version: PROFILES_VERSION,
    savedAt: new Date().toISOString(),
    profiles: {},
  };
  for (const [profileId, profile] of state) {
    snapshot.profiles[profileId] = { ...profile, unlocked: normalizeUnlocked(profile.unlocked) };
  }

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

function touch(profile) {
  profile.updatedAt = new Date().toISOString();
}

/** Внутренняя запись профиля (создаёт при отсутствии). Возвращает объект или null. */
function ensureProfile(profileId) {
  const id = normalizeProfileId(profileId);
  if (!id) return null;
  let profile = state.get(id);
  if (!profile) {
    profile = emptyProfile(id);
    state.set(id, profile);
  }
  return profile;
}

/**
 * Синхронизация профиля клиента: создаёт при отсутствии, обновляет имя (если передано)
 * и сохраняет файл. Возвращает публичный профиль или null при некорректном profileId.
 *
 * @param {string} profileId
 * @param {string} [name] — undefined: имя не менять; строка: нормализуется (до 20 символов)
 * @returns {object | null}
 */
function syncProfile(profileId, name) {
  const profile = ensureProfile(profileId);
  if (!profile) return null;
  if (name !== undefined) profile.name = normalizeName(name);
  touch(profile);
  // Синхронизация не открывает новых достижений (они уже открыты по счётчикам), но чинит
  // рассинхрон, если файл правили руками.
  unlockAchievements(profile);
  save();
  return publicProfile(profile);
}

/**
 * Учесть победу в партии (вызывается ровно один раз на партию из server/server.js).
 *
 * @param {string} profileId
 * @param {{ vsAi?: boolean, difficulty?: string, randomMap?: boolean,
 *           artifacts?: number, hasMageGuild?: boolean }} [report]
 * @returns {{ profile: object, newlyUnlocked: string[] } | null}
 */
function recordWin(profileId, report) {
  const profile = ensureProfile(profileId);
  if (!profile) return null;
  const r = report && typeof report === 'object' && !Array.isArray(report) ? report : {};

  profile.winsTotal += 1;
  if (r.vsAi === true) {
    // Победа над ИИ: «Убийца Ветерана» — только над сложностью hard.
    if (r.difficulty === 'hard') profile.winsHardAi += 1;
  } else {
    // PvP: победа над живым соперником — «Чемпион арены».
    profile.winsPvp += 1;
  }
  if (r.randomMap === true) profile.winsRandomMap += 1;
  const artifacts = normalizeCount(r.artifacts);
  if (artifacts > profile.maxArtifactsInWin) profile.maxArtifactsInWin = artifacts;
  if (r.hasMageGuild === true) profile.mageGuildWins += 1;

  touch(profile);
  const newlyUnlocked = unlockAchievements(profile);
  save();
  return { profile: publicProfile(profile), newlyUnlocked };
}

/**
 * Учесть бой, выигранный без единой потери существ («Безупречный тактик»).
 *
 * @param {string} profileId
 * @returns {{ profile: object, newlyUnlocked: string[] } | null}
 */
function recordFlawless(profileId) {
  const profile = ensureProfile(profileId);
  if (!profile) return null;
  profile.flawlessWins += 1;
  touch(profile);
  const newlyUnlocked = unlockAchievements(profile);
  save();
  return { profile: publicProfile(profile), newlyUnlocked };
}

/**
 * Чистая проверка «безупречной» победы по снимку финального удара:
 * победившая сторона — игрок (p1/p2) и ни один её отряд не потерял существ
 * (count === initialCount; лечение не поднимает счётчик выше стартового).
 *
 * @param {{ battle?: object, ended?: string }} finalBattle
 * @returns {'p1' | 'p2' | null} id победителя-игрока или null
 */
function isFlawlessBattle(finalBattle) {
  if (!finalBattle || typeof finalBattle !== 'object') return null;
  const battle =
    finalBattle.battle && typeof finalBattle.battle === 'object' ? finalBattle.battle : null;
  const ended = typeof finalBattle.ended === 'string' ? finalBattle.ended : '';
  if (!battle || !Array.isArray(battle.units)) return null;
  let winnerId = null;
  if (ended === 'attacker_wins') winnerId = battle.attackerId;
  else if (ended === 'defender_wins') winnerId = battle.defenderId;
  if (winnerId !== 'p1' && winnerId !== 'p2') return null;

  const own = battle.units.filter((u) => u && u.owner === winnerId);
  if (own.length === 0) return null;
  for (const unit of own) {
    const count = normalizeCount(unit.count);
    if (count <= 0) return null;
    const initial = Number.isFinite(unit.initialCount) ? unit.initialCount : count;
    if (count < initial) return null;
  }
  return winnerId;
}

/** Публичный профиль по id (копия) или null. */
function getProfile(profileId) {
  const id = normalizeProfileId(profileId);
  if (!id) return null;
  const profile = state.get(id);
  return profile ? publicProfile(profile) : null;
}

/** Копия всей карты профилей (для тестов и отладки). */
function exportProfiles() {
  const out = {};
  for (const [profileId, profile] of state) out[profileId] = publicProfile(profile);
  return out;
}

function getFilePath() {
  return filePath;
}

function isDisabled() {
  return disabled;
}

module.exports = {
  PROFILES_VERSION,
  DEFAULT_FILE_PATH,
  MAX_NAME_LENGTH,
  MAX_PROFILE_ID_LENGTH,
  LEADERBOARD_SIZE,
  RELIC_HUNTER_ARTIFACTS,
  CROWN_LEGEND_WINS,
  TITLE_TIERS,
  ACHIEVEMENT_IDS,
  init,
  syncProfile,
  recordWin,
  recordFlawless,
  isFlawlessBattle,
  getProfile,
  getLeaderboard,
  exportProfiles,
  publicProfile,
  publicLeaderboardEntry,
  isLeaderboardEligible,
  titleForWins,
  achievementsFor,
  normalizeProfileId,
  normalizeName,
  normalizeCount,
  normalizeUnlocked,
  getFilePath,
  isDisabled,
};


