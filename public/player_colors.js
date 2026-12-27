// Ступень G1, шаг G1.2: палитра цветов игроков (blue, red, green, gold).
// Чистый модуль: без DOM, без Math.random, без таймеров и обращения ко времени.
// Сервер хранит только имя цвета (state.players[].color), а визуальные оттенки
// подбираются здесь. Для старых снапшотов без color — фолбэк p1: blue, p2: red.

export const PLAYER_COLOR_NAMES = Object.freeze(['blue', 'red', 'green', 'gold']);

export const DEFAULT_PLAYER_COLORS = Object.freeze({
  p1: 'blue',
  p2: 'red',
});

// Поля палитры:
//   base/light/dark — основные цвета спрайтов, иконок и героев (как в ступени F2);
//   shade.dark/light — тени и блики портрета/миникарты (как в ступени F1);
//   ui.background/text — фон и текст DOM-плашек игрока.
// blue и red сохраняют прежние значения — старые вызовы без цвета рисуются как раньше.
export const PLAYER_PALETTES = Object.freeze({
  blue: Object.freeze({
    base: '#4a7fd6',
    light: '#9fc0ff',
    dark: '#2c4f8f',
    shade: Object.freeze({ dark: '#2f5a9e', light: '#8fb4ec' }),
    ui: Object.freeze({ background: '#27457a', text: '#dbe8ff' }),
  }),
  red: Object.freeze({
    base: '#d64a4a',
    light: '#ff9f9f',
    dark: '#8f2c2c',
    shade: Object.freeze({ dark: '#9c3030', light: '#f08c8c' }),
    ui: Object.freeze({ background: '#7a2b2b', text: '#ffe1e1' }),
  }),
  green: Object.freeze({
    base: '#3f9e5c',
    light: '#9fe3b4',
    dark: '#256b3b',
    shade: Object.freeze({ dark: '#2f7a49', light: '#79cf93' }),
    ui: Object.freeze({ background: '#235238', text: '#d9f7df' }),
  }),
  gold: Object.freeze({
    base: '#d4a62c',
    light: '#ffe08a',
    dark: '#866614',
    shade: Object.freeze({ dark: '#96761e', light: '#ecc965' }),
    ui: Object.freeze({ background: '#5c4715', text: '#fff0c2' }),
  }),
});

export function isPlayerColor(value) {
  return typeof value === 'string' && PLAYER_COLOR_NAMES.includes(value);
}

// Валидное имя цвета или фолбэк для игрока p1/p2. Для остальных id без цвета — null.
export function normalizePlayerColor(value, playerId) {
  if (isPlayerColor(value)) return value;
  return DEFAULT_PLAYER_COLORS[playerId] || null;
}

// Палитра по имени цвета; при отсутствии/невалидном значении — фолбэк по playerId.
export function paletteForPlayer(color, playerId) {
  const name = normalizePlayerColor(color, playerId);
  return name ? PLAYER_PALETTES[name] : null;
}

// Имя цвета игрока из state (только чтение). Старые снапшоты без color получают blue/red.
// Для neutral/неизвестного id возвращается null.
export function playerColorFor(state, playerId) {
  if (playerId !== 'p1' && playerId !== 'p2') return null;
  const players = state && Array.isArray(state.players) ? state.players : [];
  const player = players.find((p) => p && p.id === playerId);
  return normalizePlayerColor(player ? player.color : null, playerId);
}

// Карта имён цветов обоих игроков: { p1: 'blue'|..., p2: 'red'|... }.
export function playerColorMap(state) {
  return {
    p1: playerColorFor(state, 'p1') || DEFAULT_PLAYER_COLORS.p1,
    p2: playerColorFor(state, 'p2') || DEFAULT_PLAYER_COLORS.p2,
  };
}

// Готовые палитры обоих игроков: { p1: <palette>, p2: <palette> }.
export function playerPaletteMap(state) {
  const colors = playerColorMap(state);
  return {
    p1: PLAYER_PALETTES[colors.p1],
    p2: PLAYER_PALETTES[colors.p2],
  };
}
