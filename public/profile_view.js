// Ступень V1: чистая логика «Зала славы» (без DOM, таймеров и Math.random).
// client.js берёт отсюда список 8 достижений, иерархию титулов (синхронно с
// server/profiles.js), тексты карточек/строк Доски почёта и правило открытия/закрытия окна.
// Проверяется в Node (test/profiles.test.js).

import { t } from './i18n.js';

export const PROFILE_NAME_MAX_LENGTH = 20; // синхронно с MAX_NAME_LENGTH в server/profiles.js
export const PROFILE_ID_STORAGE_KEY = 'cm:profile-id';
export const PROFILE_LEADERBOARD_SIZE = 10; // синхронно с LEADERBOARD_SIZE в server/profiles.js
// Ступень V2: перенос профиля по ключу, локальный кэш и визуальные награды ранга.
export const PROFILE_ID_MAX_LENGTH = 64; // синхронно с MAX_PROFILE_ID_LENGTH в server/profiles.js
export const PROFILE_CACHE_STORAGE_KEY = 'cm:profile-cache';
export const PROFILE_RANK_FRAME_MIN_WINS = 1; // Следопыт и выше — золотая окантовка бейджа
export const PROFILE_RANK_AURA_MIN_WINS = 3; // Воевода и выше — золотое свечение ранга

// 8 каноничных достижений: id (как на сервере), иконка и ключи i18n.
export const PROFILE_ACHIEVEMENTS = Object.freeze([
  Object.freeze({ id: 'first_blood', icon: '🩸' }),
  Object.freeze({ id: 'veteran_slayer', icon: '⚔' }),
  Object.freeze({ id: 'relic_hunter', icon: '🏺' }),
  Object.freeze({ id: 'archmage', icon: '🔮' }),
  Object.freeze({ id: 'flawless', icon: '🛡' }),
  Object.freeze({ id: 'explorer', icon: '🧭' }),
  Object.freeze({ id: 'arena_champion', icon: '🏆' }),
  Object.freeze({ id: 'crown_legend', icon: '👑' }),
]);

export const PROFILE_ACHIEVEMENT_IDS = Object.freeze(PROFILE_ACHIEVEMENTS.map((a) => a.id));

// Иерархия титулов — дословная копия TITLE_TIERS из server/profiles.js
// (0 → Новобранец, 1–2 → Следопыт, 3–5 → Воевода, 6–9 → Полководец, 10+ → Великий Магистр).
export const PROFILE_TITLE_TIERS = Object.freeze([
  Object.freeze({ level: 1, id: 'recruit', minWins: 0 }),
  Object.freeze({ level: 2, id: 'pathfinder', minWins: 1 }),
  Object.freeze({ level: 3, id: 'warlord', minWins: 3 }),
  Object.freeze({ level: 4, id: 'commander', minWins: 6 }),
  Object.freeze({ level: 5, id: 'grand_marshal', minWins: 10 }),
]);

export const PROFILE_EVENTS = Object.freeze({
  TOGGLE: 'toggle', // кнопка «🏆 Зал славы» / клик по бейджу профиля
  CLOSE: 'close', // кнопка ×
  BACKDROP: 'backdrop', // клик по затемнённому фону
  ESCAPE: 'escape', // клавиша Escape
});

/** Титул по числу побед: { level, id } (как titleForWins на сервере). */
export function profileTitleForWins(wins) {
  const total = Number.isFinite(wins) && wins > 0 ? Math.floor(wins) : 0;
  let tier = PROFILE_TITLE_TIERS[0];
  for (const candidate of PROFILE_TITLE_TIERS) {
    if (total >= candidate.minWins) tier = candidate;
  }
  return { level: tier.level, id: tier.id };
}

/** Ключ i18n названия титула по id/уровню: 'title.warlord'. */
export function profileTitleKey(title) {
  if (title && typeof title === 'object') {
    const byId = PROFILE_TITLE_TIERS.find((tier) => tier.id === title.id);
    if (byId) return `title.${byId.id}`;
    const byLevel = PROFILE_TITLE_TIERS.find((tier) => tier.level === title.level);
    if (byLevel) return `title.${byLevel.id}`;
  }
  return 'title.recruit';
}

/** Название титула на текущем языке. */
export function profileTitleName(title) {
  return t(profileTitleKey(title));
}

/** Имя полководца для показа: пусто → «Гость» / «Guest» (i18n lobby.profileGuest). */
export function profileDisplayName(profile) {
  const raw =
    profile && typeof profile === 'object' && typeof profile.name === 'string'
      ? profile.name.trim()
      : '';
  return raw === '' ? t('lobby.profileGuest') : raw;
}

/** Открытые достижения профиля (только каноничные id, без дублей, в каноничном порядке). */
export function profileUnlocked(profile) {
  const set = new Set(profile && Array.isArray(profile.unlocked) ? profile.unlocked : []);
  return PROFILE_ACHIEVEMENT_IDS.filter((id) => set.has(id));
}

/** Карточки сетки 8 достижений: иконка, название, описание, открыто/закрыто. */
export function profileAchievementCards(profile) {
  const unlocked = new Set(profileUnlocked(profile));
  return PROFILE_ACHIEVEMENTS.map((a) => ({
    id: a.id,
    icon: a.icon,
    name: t(`achievement.${a.id}.name`),
    desc: t(`achievement.${a.id}.desc`),
    unlocked: unlocked.has(a.id),
  }));
}

/** Названия только что открытых достижений (для золотого тоста). */
export function achievementNames(ids) {
  const list = Array.isArray(ids) ? ids : [];
  const out = [];
  for (const id of list) {
    if (!PROFILE_ACHIEVEMENT_IDS.includes(id)) continue;
    out.push(t(`achievement.${id}.name`));
  }
  return out;
}

/** Текст золотого тоста «🏆 Достижение открыто: …» (пустой список → пустая строка). */
export function achievementToastText(ids) {
  const names = achievementNames(ids);
  if (names.length === 0) return '';
  return t('profile.achievementToast', { titles: names.join(', ') });
}

/** Строка ранга в окне: «Воевода · 3 победы · 2/8 достижений». */
export function profileRankText(profile) {
  const p = profile && typeof profile === 'object' ? profile : {};
  const wins = Number.isFinite(p.winsTotal) && p.winsTotal > 0 ? Math.floor(p.winsTotal) : 0;
  const unlocked = profileUnlocked(p).length;
  return t('profile.rankLine', {
    title: profileTitleName(p.title || profileTitleForWins(wins)),
    wins,
    achievements: unlocked,
    total: PROFILE_ACHIEVEMENT_IDS.length,
  });
}

/** Строки Доски почёта: место, имя, титул, победы, достижения, подсветка своей строки. */
export function leaderboardRows(leaderboard, myProfileId) {
  const list = Array.isArray(leaderboard) ? leaderboard : [];
  const rows = [];
  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    if (!entry || typeof entry !== 'object') continue;
    const wins =
      Number.isFinite(entry.winsTotal) && entry.winsTotal > 0 ? Math.floor(entry.winsTotal) : 0;
    const achievements =
      Number.isFinite(entry.achievements) && entry.achievements > 0
        ? Math.floor(entry.achievements)
        : 0;
    rows.push({
      rank: i + 1,
      profileId: typeof entry.profileId === 'string' ? entry.profileId : '',
      name: profileDisplayName(entry),
      title: profileTitleName(entry.title || profileTitleForWins(wins)),
      wins,
      winsText: t('profile.winsShort', { wins }),
      achievements,
      achievementsText: t('profile.achievementsShort', {
        achievements,
        total: PROFILE_ACHIEVEMENT_IDS.length,
      }),
      isMe: Boolean(myProfileId) && entry.profileId === myProfileId,
    });
  }
  return rows;
}

/** Новое состояние «открыто» после события (как rulesModalNext). */
export function profileModalNext(open, event) {
  switch (event) {
    case PROFILE_EVENTS.TOGGLE:
      return !open;
    case PROFILE_EVENTS.CLOSE:
    case PROFILE_EVENTS.BACKDROP:
    case PROFILE_EVENTS.ESCAPE:
      return false;
    default:
      return Boolean(open);
  }
}

/**
 * Клик по затемнённому фону окна «Зал славы»: сам оверлей #profile-modal,
 * .modal-backdrop или элемент с data-profile-close. Клик по карточке окно НЕ закрывает.
 */
export function isProfileBackdropClick(target) {
  if (!target || typeof target !== 'object') return false;
  if (target.id === 'profile-modal') return true;
  const dataset = target.dataset || {};
  if (dataset.profileClose !== undefined) return true;
  const cls = typeof target.className === 'string' ? target.className : '';
  return cls.split(/\s+/).includes('modal-backdrop');
}

/** Escape закрывает окно «Зал славы». */
export function isProfileEscape(event) {
  return Boolean(event && event.key === 'Escape');
}

// ---------------------------------------------------------------------------
// Ступень V2: визуальные награды ранга, локальный кэш и перенос профиля по ключу
// ---------------------------------------------------------------------------

/**
 * Визуальные награды ранга на бейдже профиля в лобби:
 * winsTotal >= 1 (Следопыт) — золотая окантовка, winsTotal >= 3 (Воевода и выше) — свечение.
 * @param {object|number} profileOrWins профиль или число побед
 * @returns {{wins:number, tier:string, frame:boolean, aura:boolean}}
 */
export function profileRankEffects(profileOrWins) {
  const raw =
    profileOrWins && typeof profileOrWins === 'object' ? profileOrWins.winsTotal : profileOrWins;
  const wins = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
  return {
    wins,
    tier: profileTitleForWins(wins).id,
    frame: wins >= PROFILE_RANK_FRAME_MIN_WINS,
    aura: wins >= PROFILE_RANK_AURA_MIN_WINS,
  };
}

/**
 * Идентификатор профиля из поля «Привязать ID с другого устройства»:
 * та же нормализация, что и на сервере (без управляющих символов, trim, 1…64 знака).
 * @param {string} value
 * @returns {string|null} нормализованный id или null, если ввод не годится
 */
export function normalizeProfileIdInput(value) {
  if (typeof value !== 'string') return null;
  let out = '';
  for (const ch of value) {
    const code = ch.codePointAt(0);
    if (code < 32 || code === 127) continue;
    out += ch;
  }
  out = out.trim();
  if (out === '' || out.length > PROFILE_ID_MAX_LENGTH) return null;
  return out;
}

/** Снимок профиля и Топ-10 для локального кэша (только чтение при рендере). */
export function profileCachePayload(profile, leaderboard) {
  const p = profile && typeof profile === 'object' ? profile : null;
  const board = Array.isArray(leaderboard) ? leaderboard : [];
  if (!p && board.length === 0) return null;
  return { profile: p, leaderboard: board };
}

/** Разбор локального кэша: битый/чужой JSON → null (окно работает без кэша). */
export function profileCacheFromJson(text) {
  if (typeof text !== 'string' || text.trim() === '') return null;
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const profile =
    parsed.profile && typeof parsed.profile === 'object' && !Array.isArray(parsed.profile)
      ? parsed.profile
      : null;
  const leaderboard = Array.isArray(parsed.leaderboard) ? parsed.leaderboard : [];
  return profileCachePayload(profile, leaderboard);
}

/** Сериализация кэша профиля (пустой кэш → пустая строка). */
export function profileCacheToJson(profile, leaderboard) {
  const payload = profileCachePayload(profile, leaderboard);
  if (!payload) return '';
  try {
    return JSON.stringify(payload);
  } catch (err) {
    return '';
  }
}

/** Строка статуса синхронизации в окне «Зал славы»: ожидание сервера или готово. */
export function profileSyncStatusText(pending) {
  return pending ? t('profile.syncing') : t('profile.synced');
}

