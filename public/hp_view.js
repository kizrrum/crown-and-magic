// Ступень G3: здоровье стека и полоски HP/MP — чистая модель без DOM, Math.random и времени.
//
// BattleUnit (server/battle.js): hp — здоровье ОДНОГО существа (5/4/3), count — число существ
// в стеке, initialCount — стартовый размер стека (потолок лечения), topHp — здоровье верхнего
// существа (ступень G3: целое 1..hp, по умолчанию hp; правила боя его пока не уменьшают).
// HP стека = (count − 1) × hp + topHp, максимум = max(count, initialCount) × hp.
// Старые снапшоты без topHp/initialCount считаются полными (фолбэки ниже).

// UI-хинт: синхронно с START_HP в server/engine.js (источник истины — сервер).
export const HERO_MAX_HP_HINT = 100;
// UI-хинт: синхронно с START_MANA в server/battle.js (источник истины — сервер).
export const HERO_MAX_MANA_HINT = 9;

// Пороги цвета полоски: >= 0.6 — высокий, >= 0.3 — средний, иначе — низкий.
export const BAR_THRESHOLDS = { high: 0.6, mid: 0.3 };

// Цвета заливки (одни и те же для DOM-полосок и для канвы боя; в CSS — те же значения).
export const BAR_COLORS = {
  high: '#5fd35f',
  mid: '#ffd866',
  low: '#ff5a4a',
};

function positiveInt(value) {
  return Number.isInteger(value) && value > 0 ? value : 0;
}

// Здоровье одного существа (фолбэк 1 для старых/битых данных).
export function unitHp(unit) {
  if (!unit) return 1;
  const hp = positiveInt(unit.hp);
  return hp > 0 ? hp : 1;
}

// Здоровье верхнего существа стека: 1..hp; отсутствующее/битое значение → полное hp.
export function unitTopHp(unit) {
  const hp = unitHp(unit);
  if (!unit) return hp;
  const top = unit.topHp;
  return Number.isInteger(top) && top >= 1 && top <= hp ? top : hp;
}

// Текущее HP стека: (count − 1) существ целиком + HP верхнего существа.
export function stackHp(unit) {
  if (!unit) return 0;
  const count = positiveInt(unit.count);
  if (count <= 0) return 0;
  return (count - 1) * unitHp(unit) + unitTopHp(unit);
}

// Максимум HP стека: стартовый размер (initialCount) × hp; без initialCount — count × hp.
export function stackMaxHp(unit) {
  if (!unit) return 0;
  const count = positiveInt(unit.count);
  const initial = positiveInt(unit.initialCount);
  const size = Math.max(count, initial);
  return size * unitHp(unit);
}

export function clampRatio(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

// Доля HP стека в [0, 1] (0 — нет данных/стек пуст).
export function hpRatio(unit) {
  const max = stackMaxHp(unit);
  if (!(max > 0)) return 0;
  return clampRatio(stackHp(unit) / max);
}

// Уровень полоски по доле: 'high' | 'mid' | 'low'.
export function barLevel(ratio) {
  if (!Number.isFinite(ratio) || ratio < BAR_THRESHOLDS.mid) return 'low';
  return ratio < BAR_THRESHOLDS.high ? 'mid' : 'high';
}

// Цвет заливки по доле (для канвы и для inline-стилей).
export function barColor(ratio) {
  return BAR_COLORS[barLevel(ratio)];
}

// Готовая полоска стека: { hp, max, ratio, percent, level, color, text }.
export function stackBar(unit) {
  const max = stackMaxHp(unit);
  const hp = stackHp(unit);
  const ratio = max > 0 ? clampRatio(hp / max) : 0;
  const level = barLevel(ratio);
  return {
    hp,
    max,
    ratio,
    percent: Math.round(ratio * 100),
    level,
    color: BAR_COLORS[level],
    text: max > 0 ? `${hp}/${max}` : '—',
  };
}

// Готовая полоска значения героя (HP или мана): то же представление, что у стека.
export function valueBar(value, max) {
  const safeMax = Number.isFinite(max) && max > 0 ? max : 0;
  const safeValue = Number.isFinite(value) && value > 0 ? value : 0;
  const ratio = safeMax > 0 ? clampRatio(safeValue / safeMax) : 0;
  const level = barLevel(ratio);
  return {
    value: safeValue,
    max: safeMax,
    ratio,
    percent: Math.round(ratio * 100),
    level,
    color: BAR_COLORS[level],
    text: safeMax > 0 ? `${safeValue}/${safeMax}` : '—',
  };
}
