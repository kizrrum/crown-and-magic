// Ступень G4: помощники стартового лобби (код комнаты, ссылка-приглашение, палитра цветов).
// Чистый модуль: без DOM, без своего генератора случайности, без таймеров и времени.
// Случайность для кода комнаты приходит снаружи: готовые байты (crypto) или функция rng.

import { PLAYER_COLOR_NAMES, DEFAULT_PLAYER_COLORS, isPlayerColor } from './player_colors.js';
// Ступень L1: подписи цветов и отказы комнаты — из общего словаря i18n (ru по умолчанию).
import { t } from './i18n.js';

export const ROOM_CODE_PREFIX = 'cm-';
export const ROOM_CODE_MIN_LENGTH = 2;
export const ROOM_CODE_MAX_LENGTH = 24;
export const ROOM_CODE_RE = /^[a-z0-9][a-z0-9-]*$/;
export const ROOM_CODE_RANGE_MIN = 1000;
export const ROOM_CODE_RANGE_MAX = 9999;
export const ROOM_CODE_SPAN = ROOM_CODE_RANGE_MAX - ROOM_CODE_RANGE_MIN + 1;

// Подписи для кнопок палитры (RU).
export const COLOR_LABELS = Object.freeze({
  blue: 'Синий',
  red: 'Красный',
  green: 'Зелёный',
  gold: 'Золотой',
});

// Код комнаты: 2..24 символа, латиница/цифры/дефис; первый символ — буква или цифра.
export function isValidRoomCode(value) {
  if (typeof value !== 'string') return false;
  const code = value.trim().toLowerCase();
  if (code.length < ROOM_CODE_MIN_LENGTH || code.length > ROOM_CODE_MAX_LENGTH) return false;
  return ROOM_CODE_RE.test(code);
}

// Нормализованный код комнаты или пустая строка для невалидного ввода.
export function normalizeRoomCode(value) {
  if (typeof value !== 'string') return '';
  const code = value.trim().toLowerCase();
  return isValidRoomCode(code) ? code : '';
}

// Один байт 0..255 из числа (без остатка от деления — чтобы не тащить его в шаблоны).
function byteOf(value) {
  if (!Number.isFinite(value)) return 0;
  const n = Math.abs(Math.trunc(value));
  return n - Math.floor(n / 256) * 256;
}

// 'cm-4821': четыре цифры из двух байт (b0 — старший). Детерминированно, без случайности извне.
export function roomCodeFromBytes(bytes) {
  const list = bytes && typeof bytes.length === 'number' ? Array.from(bytes) : [];
  const raw = (byteOf(list[0]) << 8) | byteOf(list[1]);
  const number = ROOM_CODE_RANGE_MIN + (raw - Math.floor(raw / ROOM_CODE_SPAN) * ROOM_CODE_SPAN);
  return ROOM_CODE_PREFIX + number;
}

// Генератор для тестов и любого источника случайности: random() -> [0, 1).
export function generateRoomCode(random) {
  const value = typeof random === 'function' ? Number(random()) : 0;
  const safe = Number.isFinite(value) && value >= 0 && value < 1 ? value : 0;
  return ROOM_CODE_PREFIX + (ROOM_CODE_RANGE_MIN + Math.floor(safe * ROOM_CODE_SPAN));
}

// Ссылка-приглашение: origin + pathname + '?room=<code>'.
export function inviteUrl(location, roomId) {
  const loc = location && typeof location === 'object' ? location : {};
  const origin = typeof loc.origin === 'string' ? loc.origin : '';
  const pathname = typeof loc.pathname === 'string' && loc.pathname !== '' ? loc.pathname : '/';
  const code = normalizeRoomCode(roomId);
  return origin + pathname + (code ? '?room=' + encodeURIComponent(code) : '');
}

// Шаг H3: текст отказа комнаты для лобби. room_already_started / room_full —
// явная подсказка с кодом комнаты; для прочих причин — пустая строка.
export function roomRejectedMessage(reason, roomId, lang = null) {
  const code =
    normalizeRoomCode(roomId) ||
    (typeof roomId === 'string' ? roomId.trim().toLowerCase() : '');
  const label = code ? ` “${code}”` : '';
  if (reason === 'room_already_started') {
    return t('lobby.roomAlreadyStarted', { label }, lang);
  }
  if (reason === 'room_full') {
    return t('lobby.roomFullRejected', { label }, lang);
  }
  return '';
}

// Шаг H3: адрес страницы без параметра ?room= (остальные параметры и #hash сохраняются).
// Ступень N2: вместе с комнатой убирается и ?spectate= — режим наблюдателя живёт только в ссылке.
// Чистая функция: принимает location-подобный объект (pathname, search, hash).
export function stripRoomFromLocation(location) {
  const loc = location && typeof location === 'object' ? location : {};
  const pathname = typeof loc.pathname === 'string' && loc.pathname !== '' ? loc.pathname : '/';
  const search = typeof loc.search === 'string' ? loc.search : '';
  const hash = typeof loc.hash === 'string' ? loc.hash : '';
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  params.delete('room');
  params.delete('spectate');
  const query = params.toString();
  return pathname + (query ? '?' + query : '') + hash;
}

// Палитра лобби: свой цвет подсвечен, цвет соперника заблокирован.
// colors = { p1: 'blue'|null, p2: 'red'|null } из комнаты (null — игрок ещё не вошёл),
// поэтому цвет отсутствующего соперника НЕ блокируется.
export function paletteView(colors, myPlayerId, lang = null) {
  const map = colors && typeof colors === 'object' ? colors : {};
  const mine = myPlayerId === 'p1' || myPlayerId === 'p2' ? myPlayerId : null;
  const otherId = mine === 'p1' ? 'p2' : mine === 'p2' ? 'p1' : null;
  const myColor = mine ? (isPlayerColor(map[mine]) ? map[mine] : DEFAULT_PLAYER_COLORS[mine]) : null;
  const opponentColor = otherId && isPlayerColor(map[otherId]) ? map[otherId] : null;
  const swatches = PLAYER_COLOR_NAMES.map((color) => ({
    color,
    label: t('color.' + color, {}, lang) || COLOR_LABELS[color] || color,
    selected: Boolean(myColor) && color === myColor,
    disabled: color === opponentColor && color !== myColor,
  }));
  return { myColor, opponentColor, swatches };
}
