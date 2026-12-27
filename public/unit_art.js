// Ступень F, шаг F2: детализированная векторная графика юнитов — боевые спрайты,
// мини-иконки для очереди хода и панели героя, детерминированная idle-поза.
// Чистый Canvas 2D: без DOM-поиска, без Math.random и без обращения к времени —
// timeMs передаётся вызывающим кодом, поэтому кадр воспроизводим при том же timeMs.
// Модуль импортируется и в браузере (ES-модуль), и в Node для юнит-проверок.

import { hashString } from './fx.js';
import { paletteForPlayer } from './player_colors.js';

// Параметры лёгкой idle-анимации (дыхание/покачивание). Это ambient-анимация:
// она не связана с animationLock и не влияет на бюджеты анимаций действий.
export const IDLE = {
  periodMs: 2200,       // базовый период «дыхания» (мс), пикинёр
  archerPeriodMs: 1900, // стрелок чуть подвижнее
  goblinPeriodMs: 1500, // гоблин — самый быстрый
  cavalryPeriodMs: 1700, // H1: кавалерия — рысь коня
  magePeriodMs: 2400,    // H1: маг — плавное покачивание
  amplitudePx: 1.1,     // подъём/опускание корпуса, px
  swayRad: 0.03,        // лёгкое покачивание лука/оружия, рад
  earTwitchPx: 2.2,     // подёргивание ушей гоблина, px
};

// Нейтральная палитра монстров/неизвестного владельца; цвета p1/p2 приходят из
// public/player_colors.js (в state) с фолбэком blue/red для старых вызовов.
const NEUTRAL_PALETTE = { base: '#8a4a8a', light: '#c98cc9', dark: '#552a55' };

const COLORS = {
  outline: '#14180f',
  shadow: 'rgba(0, 0, 0, 0.30)',
  white: '#ffffff',
  steel: '#c8d2dc',
  steelLight: '#eef3f8',
  steelDark: '#7c8894',
  steelRim: '#3c444c',
  gold: '#ffd866',
  leather: '#8a5a34',
  leatherDark: '#4e3520',
  leatherLight: '#a4754a',
  skin: '#e2b48a',
  skinDark: '#b9855e',
  eyeDark: '#22110e',
  goblinSkin: '#7f9a52',
  goblinLight: '#a6c070',
  goblinDark: '#4f6632',
  goblinEarIn: '#c98b8b',
  goblinEye: '#ffd866',
  tooth: '#fff8e7',
  toothRim: '#3e1e3e',
  hood: '#4f6b3a',
  hoodDark: '#35492a',
  hoodLight: '#6c8c50',
  bowWood: '#c58a4a',
  bowString: '#f2ecd8',
  arrowShaft: '#e8dcc0',
  arrowTip: '#e8eef4',
  quiver: '#6b4326',
  feather: '#d64a4a',
  featherLight: '#f2ecd8',
  woodDark: '#5a3d25',
  spearShaft: '#d8b07a',
  clubHead: '#9aa0a6',
  clubRim: '#4c5155',
  iconBg: '#1b211a',
  iconFrame: 'rgba(255, 255, 255, 0.10)',
};

function ownerPalette(owner, color) {
  if (owner === 'p1' || owner === 'p2') return paletteForPlayer(color, owner);
  return NEUTRAL_PALETTE;
}

function normalizeType(type) {
  // H1: добавлены cavalry и mage
  return type === 'pikeman' ||
    type === 'archer' ||
    type === 'goblin' ||
    type === 'cavalry' ||
    type === 'mage'
    ? type
    : 'unknown';
}

/**
 * Детерминированная фаза idle-анимации юнита (рад, [0, 2π)) — из хеша id.
 * @param {object} unit
 * @returns {number}
 */
export function idlePhaseOf(unit) {
  const seed =
    unit && unit.id
      ? String(unit.id)
      : `${(unit && unit.type) || 'unit'}:${(unit && unit.owner) || 'neutral'}`;
  return ((hashString(seed) % 3600) / 3600) * Math.PI * 2;
}

/**
 * Поза idle-анимации на момент timeMs (мс). Чистая функция: без времени извне
 * и без случайности; при timeMs = 0 даёт детерминированный стартовый кадр.
 *
 * @param {object} unit
 * @param {number} [timeMs]
 * @returns {{ bob: number, sway: number, twitch: number, phase: number }}
 */
export function idlePose(unit, timeMs) {
  const t = Number.isFinite(timeMs) ? timeMs : 0;
  const type = unit && unit.type;
  // H1: периоды для кавалерии и мага; остальные типы — базовый период
  const period =
    type === 'goblin'
      ? IDLE.goblinPeriodMs
      : type === 'archer'
        ? IDLE.archerPeriodMs
        : type === 'cavalry'
          ? IDLE.cavalryPeriodMs
          : type === 'mage'
            ? IDLE.magePeriodMs
            : IDLE.periodMs;
  const phase = idlePhaseOf(unit);
  const w = (t / period) * Math.PI * 2 + phase;
  return {
    bob: Math.sin(w) * IDLE.amplitudePx,
    // покачивание — с тем же периодом, что и «дыхание», но со сдвигом фазы
    sway: Math.sin(w + 0.9) * IDLE.swayRad,
    twitch: type === 'goblin' ? Math.sin(w * 2 + phase) * IDLE.earTwitchPx : 0,
    phase,
  };
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

// Овальная подставка цвета владельца (сохраняет читаемость принадлежности);
// белая обводка — только у текущего юнита.
function drawBase(ctx, pal, isCurrent, rx, ry) {
  ctx.beginPath();
  ctx.ellipse(0, 16, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = pal.base;
  ctx.fill();
  ctx.lineWidth = isCurrent ? 2.6 : 1.4;
  ctx.strokeStyle = isCurrent ? COLORS.white : COLORS.outline;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(-rx * 0.35, 14.6, rx * 0.36, ry * 0.3, 0, 0, Math.PI * 2);
  ctx.fillStyle = pal.light;
  ctx.fill();
}

// Пикинёр: тяжёлая пехота — кираса, наплечники, круглый щит, длинное копьё, шлем с плюмажем.
function drawPikeman(ctx, pal, isCurrent) {
  drawBase(ctx, pal, isCurrent, 16, 5.2);

  // сапоги и стальные носки
  ctx.fillStyle = COLORS.leatherDark;
  ctx.fillRect(-8, 9, 5.5, 7);
  ctx.fillRect(2.5, 9, 5.5, 7);
  ctx.fillStyle = COLORS.leather;
  ctx.fillRect(-8, 9, 5.5, 1.6);
  ctx.fillRect(2.5, 9, 5.5, 1.6);
  ctx.fillStyle = COLORS.steelDark;
  ctx.beginPath();
  ctx.ellipse(-5.2, 15.4, 3.2, 1.6, 0, 0, Math.PI * 2);
  ctx.ellipse(5.2, 15.4, 3.2, 1.6, 0, 0, Math.PI * 2);
  ctx.fill();

  // табард цветом владельца
  ctx.beginPath();
  ctx.moveTo(-7, 1);
  ctx.lineTo(7, 1);
  ctx.lineTo(9.4, 12);
  ctx.lineTo(-9.4, 12);
  ctx.closePath();
  ctx.fillStyle = pal.base;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(1.5, 1);
  ctx.lineTo(7, 1);
  ctx.lineTo(9.4, 12);
  ctx.lineTo(3, 12);
  ctx.closePath();
  ctx.fillStyle = pal.dark;
  ctx.fill();
  ctx.fillStyle = pal.light;
  ctx.fillRect(-9.4, 10.4, 18.8, 1.6);

  // кираса
  ctx.beginPath();
  ctx.moveTo(-7.8, -9.5);
  ctx.quadraticCurveTo(-9.5, -3, -7, 2);
  ctx.lineTo(7, 2);
  ctx.quadraticCurveTo(9.5, -3, 7.8, -9.5);
  ctx.closePath();
  ctx.fillStyle = COLORS.steel;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = COLORS.steelRim;
  ctx.stroke();
  ctx.fillStyle = COLORS.steelLight;
  ctx.fillRect(-5.6, -7.4, 2.8, 6.2);
  ctx.fillStyle = COLORS.steelDark;
  ctx.fillRect(4.2, -7.4, 3, 7.2);

  // ремень с пряжкой
  ctx.fillStyle = COLORS.leatherDark;
  ctx.fillRect(-7.4, 0.6, 14.8, 2.4);
  ctx.fillStyle = COLORS.gold;
  ctx.fillRect(-1.5, 0.8, 3, 2);

  // наплечники с кантом владельца
  ctx.fillStyle = COLORS.steelDark;
  ctx.beginPath();
  ctx.ellipse(-9.4, -7.2, 4.2, 3.2, 0, 0, Math.PI * 2);
  ctx.ellipse(9.4, -7.2, 4.2, 3.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = COLORS.steelLight;
  ctx.beginPath();
  ctx.ellipse(-10, -8.2, 2.6, 1.4, -0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.base;
  ctx.fillRect(-13.2, -6.4, 6.8, 1.4);
  ctx.fillRect(6.4, -6.4, 6.8, 1.4);

  // голова и шлем
  ctx.fillStyle = COLORS.skinDark;
  ctx.fillRect(-2.4, -11.5, 4.8, 3);
  ctx.beginPath();
  ctx.arc(0, -14.5, 6, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.skin;
  ctx.fill();
  ctx.fillStyle = COLORS.eyeDark;
  ctx.fillRect(-4, -13.4, 2.2, 1.6);
  ctx.fillRect(1.8, -13.4, 2.2, 1.6);
  ctx.beginPath();
  ctx.arc(0, -14.5, 6.8, Math.PI, 0);
  ctx.closePath();
  ctx.fillStyle = COLORS.steel;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = COLORS.steelRim;
  ctx.stroke();
  ctx.fillStyle = COLORS.steelDark;
  ctx.fillRect(-6.9, -15, 2.2, 5);
  ctx.fillRect(4.7, -15, 2.2, 5);
  ctx.fillStyle = COLORS.steelLight;
  ctx.fillRect(-1.1, -15.2, 2.2, 6.2);
  ctx.fillStyle = COLORS.gold;
  ctx.fillRect(-6.8, -16.4, 13.6, 1.7);
  // плюмаж цветом владельца
  ctx.beginPath();
  ctx.moveTo(0.5, -21.2);
  ctx.quadraticCurveTo(-2.4, -27.6, -8.4, -25.4);
  ctx.quadraticCurveTo(-4.2, -24.2, -1.4, -20.4);
  ctx.closePath();
  ctx.fillStyle = pal.base;
  ctx.fill();
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = pal.dark;
  ctx.stroke();
  ctx.strokeStyle = pal.light;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(-1, -21.6);
  ctx.quadraticCurveTo(-3.4, -25.4, -6.6, -24.8);
  ctx.stroke();

  // копьё справа
  ctx.lineCap = 'round';
  ctx.strokeStyle = COLORS.woodDark;
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(11.5, 15.5);
  ctx.lineTo(16.6, -19.5);
  ctx.stroke();
  ctx.strokeStyle = COLORS.spearShaft;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(11.5, 15.5);
  ctx.lineTo(16.6, -19.5);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(17.4, -27.4);
  ctx.lineTo(13.3, -19);
  ctx.lineTo(20.9, -19.8);
  ctx.closePath();
  ctx.fillStyle = COLORS.steelLight;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = COLORS.steelRim;
  ctx.stroke();
  // рукавица на древке
  ctx.beginPath();
  ctx.ellipse(11.8, 2, 2.6, 2.9, 0, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.leatherDark;
  ctx.fill();
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = COLORS.outline;
  ctx.stroke();

  // щит слева
  ctx.beginPath();
  ctx.arc(-12.4, 2.6, 8.2, 0, Math.PI * 2);
  ctx.fillStyle = pal.base;
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = COLORS.steelLight;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-12.4, 2.6, 5.6, 0, Math.PI * 2);
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = pal.dark;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-12.4, 2.6, 2.4, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.steelLight;
  ctx.fill();
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = COLORS.steelRim;
  ctx.stroke();
}

// Стрелок: лёгкий силуэт — капюшон, кожаная куртка, перевязь, колчан и лук со стрелой.
function drawArcher(ctx, pal, pose, isCurrent) {
  drawBase(ctx, pal, isCurrent, 15.5, 5);

  // плащ цветом владельца за спиной
  ctx.beginPath();
  ctx.moveTo(-7.5, -7.5);
  ctx.lineTo(7.5, -7.5);
  ctx.lineTo(10.5, 12);
  ctx.lineTo(-10.5, 12);
  ctx.closePath();
  ctx.fillStyle = pal.dark;
  ctx.fill();

  // колчан со стрелами за правым плечом
  ctx.save();
  ctx.translate(6.8, -4.2);
  ctx.rotate(0.42);
  ctx.fillStyle = COLORS.quiver;
  ctx.fillRect(-2.2, -8.5, 4.4, 12);
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = COLORS.leatherDark;
  ctx.strokeRect(-2.2, -8.5, 4.4, 12);
  ctx.strokeStyle = COLORS.arrowShaft;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(-1.1, -8);
  ctx.lineTo(-2.2, -14.4);
  ctx.moveTo(0.9, -8);
  ctx.lineTo(0.6, -14.8);
  ctx.stroke();
  ctx.fillStyle = COLORS.feather;
  ctx.beginPath();
  ctx.moveTo(-2.2, -14.4);
  ctx.lineTo(-4.2, -12.8);
  ctx.lineTo(-2.6, -11.8);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = COLORS.featherLight;
  ctx.beginPath();
  ctx.moveTo(0.6, -14.8);
  ctx.lineTo(2.6, -13.2);
  ctx.lineTo(0.9, -12);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // сапоги
  ctx.fillStyle = COLORS.leatherDark;
  ctx.fillRect(-6, 9, 4.6, 7);
  ctx.fillRect(1.4, 9, 4.6, 7);
  ctx.fillStyle = COLORS.leather;
  ctx.fillRect(-6, 9, 4.6, 1.5);
  ctx.fillRect(1.4, 9, 4.6, 1.5);

  // куртка
  ctx.beginPath();
  ctx.moveTo(-6.4, -8);
  ctx.lineTo(6.4, -8);
  ctx.lineTo(7.6, 2.5);
  ctx.lineTo(5, 9);
  ctx.lineTo(-5, 9);
  ctx.lineTo(-7.6, 2.5);
  ctx.closePath();
  ctx.fillStyle = COLORS.leather;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = COLORS.leatherDark;
  ctx.stroke();
  ctx.fillStyle = COLORS.leatherLight;
  ctx.fillRect(-5.4, -6.2, 2.4, 5.4);
  ctx.fillStyle = COLORS.leatherDark;
  ctx.fillRect(3.8, -6.6, 2.6, 10.4);

  // перевязь цветом владельца
  ctx.strokeStyle = pal.base;
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.moveTo(5.8, -7.4);
  ctx.lineTo(-5.8, 8.4);
  ctx.stroke();
  ctx.strokeStyle = pal.light;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(5.4, -7.4);
  ctx.lineTo(-6.2, 8.4);
  ctx.stroke();

  // ремень с пряжкой
  ctx.fillStyle = COLORS.leatherDark;
  ctx.fillRect(-6.4, 2, 12.8, 2.2);
  ctx.fillStyle = COLORS.gold;
  ctx.fillRect(-1.4, 2.2, 2.8, 1.8);

  // плечи-капюшон
  ctx.beginPath();
  ctx.ellipse(0, -7.6, 8.6, 4.2, 0, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.hood;
  ctx.fill();
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = COLORS.hoodDark;
  ctx.stroke();

  // голова в капюшоне
  ctx.beginPath();
  ctx.arc(0, -14.6, 8, Math.PI, 0);
  ctx.closePath();
  ctx.fillStyle = COLORS.hood;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = COLORS.hoodDark;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-1.2, -22.4);
  ctx.quadraticCurveTo(-6.6, -19.2, -7.4, -15.6);
  ctx.lineTo(2.6, -17.4);
  ctx.closePath();
  ctx.fillStyle = COLORS.hood;
  ctx.fill();
  ctx.strokeStyle = COLORS.hoodDark;
  ctx.stroke();
  ctx.strokeStyle = COLORS.hoodLight;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(0, -14.6, 6.2, Math.PI * 1.08, Math.PI * 1.42);
  ctx.stroke();

  // лицо под капюшоном
  ctx.beginPath();
  ctx.arc(0, -13.2, 5, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.skin;
  ctx.fill();
  ctx.fillStyle = COLORS.skinDark;
  ctx.fillRect(-4.4, -17, 8.8, 1.8);
  ctx.fillStyle = COLORS.eyeDark;
  ctx.fillRect(-3.2, -13.8, 1.9, 1.5);
  ctx.fillRect(1.3, -13.8, 1.9, 1.5);

  // шарф цветом владельца
  ctx.fillStyle = pal.base;
  ctx.fillRect(-6.4, -9.2, 12.8, 2.4);
  ctx.fillStyle = pal.light;
  ctx.fillRect(-6.4, -9.2, 12.8, 0.8);

  // лук со стрелой справа (покачивается от idle-позы)
  ctx.save();
  ctx.translate(12, 2);
  ctx.rotate(pose.sway);
  ctx.lineCap = 'round';
  ctx.strokeStyle = COLORS.bowWood;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(0, 0, 10.5, -Math.PI * 0.46, Math.PI * 0.46);
  ctx.stroke();
  ctx.strokeStyle = COLORS.bowString;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(10.5 * Math.cos(-Math.PI * 0.46), 10.5 * Math.sin(-Math.PI * 0.46));
  ctx.lineTo(10.5 * Math.cos(Math.PI * 0.46), 10.5 * Math.sin(Math.PI * 0.46));
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0, 0, 2.3, 2.6, 0, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.leatherDark;
  ctx.fill();
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = COLORS.outline;
  ctx.stroke();
  ctx.strokeStyle = COLORS.arrowShaft;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-7, 0);
  ctx.lineTo(8.5, 0);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(12, 0);
  ctx.lineTo(8.5, -2.3);
  ctx.lineTo(8.5, 2.3);
  ctx.closePath();
  ctx.fillStyle = COLORS.arrowTip;
  ctx.fill();
  ctx.restore();
}

// Гоблин: низкий сгорбленный силуэт — зелёная кожа, большие уши, жёлтые глаза,
// клыки, повязка цветом владельца и дубина с шипами.
function drawGoblin(ctx, pal, pose, isCurrent) {
  drawBase(ctx, pal, isCurrent, 14.5, 4.8);
  const earDy = pose.twitch;

  // ступни и когти
  ctx.fillStyle = COLORS.goblinDark;
  ctx.beginPath();
  ctx.ellipse(-4.4, 14.4, 3.4, 2, 0, 0, Math.PI * 2);
  ctx.ellipse(4.4, 14.4, 3.4, 2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = COLORS.tooth;
  ctx.fillRect(-6.8, 14.8, 1.6, 1.4);
  ctx.fillRect(-4.6, 15.2, 1.6, 1.4);
  ctx.fillRect(3.2, 15.2, 1.6, 1.4);
  ctx.fillRect(5.4, 14.8, 1.6, 1.4);

  // ноги
  ctx.fillStyle = COLORS.goblinSkin;
  ctx.fillRect(-4.8, 7.4, 3.4, 6.4);
  ctx.fillRect(1.4, 7.4, 3.4, 6.4);
  ctx.fillStyle = COLORS.goblinDark;
  ctx.fillRect(-4.8, 12.4, 3.4, 1.4);
  ctx.fillRect(1.4, 12.4, 3.4, 1.4);

  // повязка цветом владельца
  ctx.beginPath();
  ctx.moveTo(-6.2, 4);
  ctx.lineTo(6.2, 4);
  ctx.lineTo(8.2, 11.6);
  ctx.lineTo(4.4, 10);
  ctx.lineTo(1.8, 12.6);
  ctx.lineTo(-1.8, 10);
  ctx.lineTo(-4.6, 12.6);
  ctx.lineTo(-8.2, 10.6);
  ctx.closePath();
  ctx.fillStyle = pal.base;
  ctx.fill();
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = pal.dark;
  ctx.stroke();

  // туловище
  ctx.beginPath();
  ctx.ellipse(0, 1, 8, 7.4, 0, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.goblinSkin;
  ctx.fill();
  ctx.lineWidth = 1.1;
  ctx.strokeStyle = COLORS.goblinDark;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(-1.8, 2.4, 4, 3, 0, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.goblinLight;
  ctx.fill();

  // правая рука с когтями
  ctx.strokeStyle = COLORS.goblinSkin;
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(7.2, -1);
  ctx.lineTo(10.8, 5);
  ctx.stroke();
  ctx.fillStyle = COLORS.tooth;
  ctx.beginPath();
  ctx.moveTo(10, 6.4);
  ctx.lineTo(11.6, 8.8);
  ctx.lineTo(12.4, 6);
  ctx.closePath();
  ctx.fill();

  // левая рука и дубина
  ctx.strokeStyle = COLORS.goblinSkin;
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(-7.2, -1);
  ctx.lineTo(-11, 4);
  ctx.stroke();
  ctx.strokeStyle = COLORS.woodDark;
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.moveTo(-11.4, 4.6);
  ctx.lineTo(-17.6, -7);
  ctx.stroke();
  ctx.save();
  ctx.translate(-18.6, -9.4);
  ctx.rotate(-0.35);
  ctx.beginPath();
  ctx.ellipse(0, 0, 4.6, 3.6, 0, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.clubHead;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = COLORS.clubRim;
  ctx.stroke();
  ctx.fillStyle = COLORS.steelLight;
  ctx.beginPath();
  ctx.moveTo(-1.6, -3.4);
  ctx.lineTo(0, -6.4);
  ctx.lineTo(1.6, -3.4);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(3.6, -1.6);
  ctx.lineTo(6.6, -0.6);
  ctx.lineTo(3.6, 1.4);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // уши за головой, подёргиваются от idle-позы
  ctx.fillStyle = COLORS.goblinSkin;
  ctx.strokeStyle = COLORS.goblinDark;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-8, -13);
  ctx.lineTo(-20.5, -16.4 + earDy);
  ctx.lineTo(-9.2, -6.2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(8, -13);
  ctx.lineTo(20.5, -16.4 + earDy);
  ctx.lineTo(9.2, -6.2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = COLORS.goblinEarIn;
  ctx.beginPath();
  ctx.moveTo(-10, -11);
  ctx.lineTo(-16.6, -13.6 + earDy * 0.7);
  ctx.lineTo(-10.4, -8);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(10, -11);
  ctx.lineTo(16.6, -13.6 + earDy * 0.7);
  ctx.lineTo(10.4, -8);
  ctx.closePath();
  ctx.fill();

  // голова
  ctx.beginPath();
  ctx.ellipse(0, -11, 8.8, 7.6, 0, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.goblinSkin;
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = COLORS.goblinDark;
  ctx.stroke();

  // бандана цветом владельца
  ctx.fillStyle = pal.base;
  ctx.fillRect(-8.6, -17.8, 17.2, 2.8);
  ctx.strokeStyle = pal.dark;
  ctx.lineWidth = 0.7;
  ctx.strokeRect(-8.6, -17.8, 17.2, 2.8);
  ctx.beginPath();
  ctx.moveTo(8.4, -17.2);
  ctx.lineTo(12.6, -18.8);
  ctx.lineTo(10.4, -15.8);
  ctx.closePath();
  ctx.fillStyle = pal.base;
  ctx.fill();
  ctx.stroke();

  // глаза и брови
  ctx.fillStyle = COLORS.goblinEye;
  ctx.beginPath();
  ctx.ellipse(-3.6, -12, 2.6, 2.2, 0, 0, Math.PI * 2);
  ctx.ellipse(3.6, -12, 2.6, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = COLORS.eyeDark;
  ctx.stroke();
  ctx.fillStyle = COLORS.eyeDark;
  ctx.beginPath();
  ctx.ellipse(-3.1, -11.8, 0.9, 1.7, 0, 0, Math.PI * 2);
  ctx.ellipse(4.1, -11.8, 0.9, 1.7, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = COLORS.goblinDark;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-6.6, -15.2);
  ctx.lineTo(-1.8, -13.8);
  ctx.moveTo(6.6, -15.2);
  ctx.lineTo(1.8, -13.8);
  ctx.stroke();

  // пасть и клыки
  ctx.strokeStyle = COLORS.goblinDark;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(-4.6, -6.4);
  ctx.quadraticCurveTo(0, -4.2, 4.6, -6.4);
  ctx.stroke();
  ctx.fillStyle = COLORS.tooth;
  ctx.strokeStyle = COLORS.toothRim;
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.moveTo(-4.1, -6.6);
  ctx.lineTo(-2.7, -10.2);
  ctx.lineTo(-1.3, -6.2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(1.3, -6.2);
  ctx.lineTo(2.7, -10.2);
  ctx.lineTo(4.1, -6.6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

// H1: Кавалерия — конь с попоной цветом владельца, всадник в кирасе с копьём.
function drawCavalry(ctx, pal, pose, isCurrent) {
  drawBase(ctx, pal, isCurrent, 19, 5.6);

  // хвост
  ctx.lineCap = 'round';
  ctx.strokeStyle = COLORS.leatherDark;
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(-14.5, 2.5);
  ctx.quadraticCurveTo(-20.5, 6, -18.5, 13.5);
  ctx.stroke();
  ctx.strokeStyle = COLORS.leather;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-14.5, 2.5);
  ctx.quadraticCurveTo(-20.5, 6, -18.5, 13.5);
  ctx.stroke();

  // ноги коня (дальние — темнее) и копыта
  ctx.fillStyle = COLORS.leatherDark;
  ctx.fillRect(-10.5, 8.5, 4, 9);
  ctx.fillRect(5.5, 8.5, 4, 9);
  ctx.fillStyle = COLORS.leather;
  ctx.fillRect(-12.5, 9, 4.4, 8.5);
  ctx.fillRect(3.6, 9, 4.4, 8.5);
  ctx.fillStyle = COLORS.eyeDark;
  ctx.fillRect(-12.5, 16, 4.4, 1.8);
  ctx.fillRect(3.6, 16, 4.4, 1.8);
  ctx.fillRect(-10.5, 16, 4, 1.8);
  ctx.fillRect(5.5, 16, 4, 1.8);

  // корпус коня
  ctx.beginPath();
  ctx.ellipse(-1, 4, 15, 7.4, 0, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.leather;
  ctx.fill();
  ctx.lineWidth = 1.1;
  ctx.strokeStyle = COLORS.woodDark;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(-1, 7.4, 12.6, 3.4, 0, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.leatherDark;
  ctx.fill();

  // шея и голова коня
  ctx.beginPath();
  ctx.moveTo(9, 0);
  ctx.lineTo(14.5, -9);
  ctx.lineTo(19.5, -7.5);
  ctx.lineTo(15.5, 3);
  ctx.closePath();
  ctx.fillStyle = COLORS.leather;
  ctx.fill();
  ctx.strokeStyle = COLORS.woodDark;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(14.2, -10.4);
  ctx.quadraticCurveTo(21.5, -12.6, 22.4, -6.6);
  ctx.quadraticCurveTo(22.6, -2.6, 18.2, -2.2);
  ctx.lineTo(14.6, -5);
  ctx.closePath();
  ctx.fillStyle = COLORS.leather;
  ctx.fill();
  ctx.strokeStyle = COLORS.woodDark;
  ctx.stroke();
  // ухо, глаз, грива
  ctx.beginPath();
  ctx.moveTo(14.6, -10.2);
  ctx.lineTo(15.2, -13.6);
  ctx.lineTo(17.4, -10.6);
  ctx.closePath();
  ctx.fillStyle = COLORS.leatherDark;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(19, -7.4, 1.1, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.eyeDark;
  ctx.fill();
  ctx.strokeStyle = COLORS.leatherDark;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(12.4, -8.6);
  ctx.quadraticCurveTo(8.6, -3.4, 7.4, 2);
  ctx.stroke();

  // попона цветом владельца
  ctx.beginPath();
  ctx.moveTo(-8.4, -1.6);
  ctx.lineTo(6.6, -1.6);
  ctx.quadraticCurveTo(8.4, 4, 6, 8.6);
  ctx.lineTo(-7.4, 8.6);
  ctx.quadraticCurveTo(-9.6, 3.6, -8.4, -1.6);
  ctx.closePath();
  ctx.fillStyle = pal.base;
  ctx.fill();
  ctx.lineWidth = 1.1;
  ctx.strokeStyle = pal.dark;
  ctx.stroke();
  ctx.fillStyle = pal.light;
  ctx.fillRect(-7.6, 6.6, 13.4, 1.6);
  ctx.fillStyle = pal.dark;
  ctx.fillRect(-1.2, -1.6, 2.4, 10.2);

  // нога всадника в стремени
  ctx.fillStyle = COLORS.leatherDark;
  ctx.fillRect(0.4, 0.6, 3.6, 7.4);
  ctx.fillStyle = COLORS.steelDark;
  ctx.fillRect(-1.2, 7, 6.4, 1.6);

  // кираса всадника
  ctx.beginPath();
  ctx.moveTo(-5.4, -10.4);
  ctx.quadraticCurveTo(-7, -4.6, -4.8, -0.4);
  ctx.lineTo(4.8, -0.4);
  ctx.quadraticCurveTo(7, -4.6, 5.4, -10.4);
  ctx.closePath();
  ctx.fillStyle = COLORS.steel;
  ctx.fill();
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = COLORS.steelRim;
  ctx.stroke();
  ctx.fillStyle = COLORS.steelLight;
  ctx.fillRect(-3.8, -8.8, 2.2, 5.4);
  ctx.fillStyle = pal.base;
  ctx.fillRect(-5.6, -6.2, 11.2, 1.6);

  // голова и шлем всадника
  ctx.beginPath();
  ctx.arc(0, -14.4, 5, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.skin;
  ctx.fill();
  ctx.fillStyle = COLORS.eyeDark;
  ctx.fillRect(-3.2, -13.4, 1.8, 1.4);
  ctx.fillRect(1.4, -13.4, 1.8, 1.4);
  ctx.beginPath();
  ctx.arc(0, -14.6, 5.8, Math.PI, 0);
  ctx.closePath();
  ctx.fillStyle = COLORS.steel;
  ctx.fill();
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = COLORS.steelRim;
  ctx.stroke();
  ctx.fillStyle = COLORS.gold;
  ctx.fillRect(-5.6, -15.4, 11.2, 1.4);
  // плюмаж владельца
  ctx.beginPath();
  ctx.moveTo(-0.6, -20.4);
  ctx.quadraticCurveTo(-3.4, -25.6, -8.6, -23.8);
  ctx.quadraticCurveTo(-4.6, -22.8, -2.2, -19.6);
  ctx.closePath();
  ctx.fillStyle = pal.base;
  ctx.fill();
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = pal.dark;
  ctx.stroke();

  // копьё всадника (лёгкое покачивание по pose.sway)
  const sway = Number.isFinite(pose && pose.sway) ? pose.sway : 0;
  ctx.lineCap = 'round';
  ctx.strokeStyle = COLORS.woodDark;
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.moveTo(8.6, 6.4);
  ctx.lineTo(19.4 + sway * 60, -21.4);
  ctx.stroke();
  ctx.strokeStyle = COLORS.spearShaft;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(8.6, 6.4);
  ctx.lineTo(19.4 + sway * 60, -21.4);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(20.6 + sway * 60, -28.4);
  ctx.lineTo(17.4 + sway * 60, -20.4);
  ctx.lineTo(23.4 + sway * 60, -20.6);
  ctx.closePath();
  ctx.fillStyle = COLORS.steelLight;
  ctx.fill();
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = COLORS.steelRim;
  ctx.stroke();

  // щит на левой руке
  ctx.beginPath();
  ctx.ellipse(-8.6, -4.4, 4.6, 6, -0.2, 0, Math.PI * 2);
  ctx.fillStyle = pal.base;
  ctx.fill();
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = COLORS.steelLight;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(-8.6, -4.4, 2.2, 3, -0.2, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.steelLight;
  ctx.fill();
}

// H1: Маг — мантия и остроконечная шляпа цветом владельца, посох с золотым шаром.
function drawMage(ctx, pal, pose, isCurrent) {
  drawBase(ctx, pal, isCurrent, 15.5, 5);

  // мантия (трапеция от плеч до подола)
  ctx.beginPath();
  ctx.moveTo(-6.4, -8.6);
  ctx.lineTo(6.4, -8.6);
  ctx.lineTo(11.4, 13.4);
  ctx.lineTo(-11.4, 13.4);
  ctx.closePath();
  ctx.fillStyle = pal.base;
  ctx.fill();
  ctx.lineWidth = 1.1;
  ctx.strokeStyle = pal.dark;
  ctx.stroke();
  // передняя пола и подол
  ctx.beginPath();
  ctx.moveTo(0.6, -8.6);
  ctx.lineTo(6.4, -8.6);
  ctx.lineTo(11.4, 13.4);
  ctx.lineTo(2.4, 13.4);
  ctx.closePath();
  ctx.fillStyle = pal.dark;
  ctx.fill();
  ctx.fillStyle = pal.light;
  ctx.fillRect(-11.4, 11.6, 22.8, 1.8);
  // пояс с пряжкой
  ctx.fillStyle = COLORS.leatherDark;
  ctx.fillRect(-6.6, -1.2, 13.2, 2.4);
  ctx.fillStyle = COLORS.gold;
  ctx.fillRect(-1.4, -1, 2.8, 2);
  // рукава
  ctx.fillStyle = pal.base;
  ctx.beginPath();
  ctx.moveTo(-6.4, -7.6);
  ctx.quadraticCurveTo(-12.6, -4.4, -11.4, 1.6);
  ctx.lineTo(-7.6, 1.2);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(6.4, -7.6);
  ctx.quadraticCurveTo(12.2, -5.4, 11.4, -0.6);
  ctx.lineTo(7.8, -1);
  ctx.closePath();
  ctx.fill();
  // кисти рук
  ctx.fillStyle = COLORS.skin;
  ctx.beginPath();
  ctx.arc(-9.8, 2.6, 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(9.6, -1.4, 2.2, 0, Math.PI * 2);
  ctx.fill();

  // голова и глаза
  ctx.beginPath();
  ctx.arc(0, -13.4, 5.2, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.skin;
  ctx.fill();
  ctx.fillStyle = COLORS.eyeDark;
  ctx.fillRect(-3.2, -13.6, 1.9, 1.5);
  ctx.fillRect(1.3, -13.6, 1.9, 1.5);
  // борода
  ctx.beginPath();
  ctx.moveTo(-4.6, -11);
  ctx.lineTo(4.6, -11);
  ctx.lineTo(0.8, 3.4);
  ctx.closePath();
  ctx.fillStyle = COLORS.steelLight;
  ctx.fill();
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = COLORS.steelDark;
  ctx.stroke();

  // остроконечная шляпа
  ctx.beginPath();
  ctx.moveTo(-8.6, -16.6);
  ctx.quadraticCurveTo(-3.4, -20, 0.8, -29.4);
  ctx.quadraticCurveTo(4.2, -21.4, 8.6, -16.6);
  ctx.closePath();
  ctx.fillStyle = pal.base;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = pal.dark;
  ctx.stroke();
  ctx.fillStyle = pal.dark;
  ctx.fillRect(-8, -18.4, 16, 2.4);
  ctx.fillStyle = COLORS.gold;
  ctx.fillRect(-1.6, -18.6, 3.2, 2.8);
  ctx.beginPath();
  ctx.ellipse(0, -16.2, 9.4, 2.6, 0, 0, Math.PI * 2);
  ctx.fillStyle = pal.dark;
  ctx.fill();

  // посох с шаром (лёгкое покачивание по pose.sway)
  const sway = Number.isFinite(pose && pose.sway) ? pose.sway : 0;
  ctx.lineCap = 'round';
  ctx.strokeStyle = COLORS.woodDark;
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.moveTo(12.4, 15.6);
  ctx.lineTo(13.6 + sway * 40, -16.4);
  ctx.stroke();
  ctx.strokeStyle = COLORS.spearShaft;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(12.4, 15.6);
  ctx.lineTo(13.6 + sway * 40, -16.4);
  ctx.stroke();
  // шар и свечение
  ctx.beginPath();
  ctx.arc(13.8 + sway * 40, -20.4, 5.6, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 216, 102, 0.28)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(13.8 + sway * 40, -20.4, 3.8, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.gold;
  ctx.fill();
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = COLORS.steelRim;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(12.6 + sway * 40, -21.6, 1.4, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.steelLight;
  ctx.fill();
  // искры
  ctx.fillStyle = COLORS.gold;
  ctx.beginPath();
  ctx.arc(19.4 + sway * 40, -24.6, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(8.6 + sway * 40, -25.4, 0.9, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(18.6 + sway * 40, -15.6, 0.9, 0, Math.PI * 2);
  ctx.fill();
}

// Неизвестный тип — нейтральный «новобранец» (шлем и щит), чтобы рендер не падал.
function drawRecruit(ctx, pal, isCurrent) {
  drawBase(ctx, pal, isCurrent, 15, 5);
  ctx.fillStyle = COLORS.leatherDark;
  ctx.fillRect(-6, 9, 4.5, 7);
  ctx.fillRect(1.5, 9, 4.5, 7);
  ctx.beginPath();
  ctx.ellipse(0, -1, 8, 9, 0, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.steel;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = COLORS.steelRim;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, -13, 6, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.skin;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, -13, 6.8, Math.PI, 0);
  ctx.closePath();
  ctx.fillStyle = COLORS.steel;
  ctx.fill();
  ctx.strokeStyle = COLORS.steelRim;
  ctx.stroke();
  ctx.fillStyle = COLORS.eyeDark;
  ctx.fillRect(-3.6, -12.4, 2, 1.5);
  ctx.fillRect(1.6, -12.4, 2, 1.5);
  ctx.beginPath();
  ctx.arc(-11, 2, 6, 0, Math.PI * 2);
  ctx.fillStyle = pal.base;
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = COLORS.steelLight;
  ctx.stroke();
}

/**
 * Боевой спрайт юнита в клетке 64×64 (координаты — центр клетки).
 * Рисует тень, подставку владельца, тело, доспехи и оружие; число существ
 * рисуется отдельно (render_battle.js) плашкой внизу клетки.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} unit - BattleUnit (type, owner, id) — только чтение
 * @param {number} cx - центр клетки по X
 * @param {number} cy - центр клетки по Y (без bob; bob учитывается внутри)
 * @param {object} [opts] - { timeMs?: number, isCurrent?: boolean, color?: blue|red|green|gold }
 */
export function drawUnitSprite(ctx, unit, cx, cy, opts = {}) {
  if (!ctx || !unit) return;
  const o = opts || {};
  const timeMs = Number.isFinite(o.timeMs) ? o.timeMs : 0;
  const isCurrent = Boolean(o.isCurrent);
  const type = normalizeType(unit.type);
  const pal = ownerPalette(unit.owner, o.color);
  const pose = idlePose(unit, timeMs);

  // тень на земле не «дышит» вместе с корпусом
  ctx.save();
  ctx.fillStyle = COLORS.shadow;
  ctx.beginPath();
  // H1: кавалерия шире (конь) — тень чуть больше
  const shadowRx = type === 'goblin' || type === 'unknown' ? 12.5 : type === 'cavalry' ? 18 : 15;
  ctx.ellipse(cx, cy + 17.5, shadowRx, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.translate(cx, cy + pose.bob);
  ctx.lineJoin = 'round';
  if (type === 'pikeman') drawPikeman(ctx, pal, isCurrent);
  else if (type === 'archer') drawArcher(ctx, pal, pose, isCurrent);
  else if (type === 'goblin') drawGoblin(ctx, pal, pose, isCurrent);
  else if (type === 'cavalry') drawCavalry(ctx, pal, pose, isCurrent); // H1
  else if (type === 'mage') drawMage(ctx, pal, pose, isCurrent);       // H1
  else drawRecruit(ctx, pal, isCurrent);
  ctx.restore();
}

// --- Мини-иконки юнитов (24×24, масштабируются под размер canvas) ---

function drawIconPikeman(ctx, pal) {
  ctx.lineJoin = 'round';
  // копьё
  ctx.lineCap = 'round';
  ctx.strokeStyle = COLORS.woodDark;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(17.4, 22);
  ctx.lineTo(18.4, 5);
  ctx.stroke();
  ctx.strokeStyle = COLORS.spearShaft;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(17.4, 22);
  ctx.lineTo(18.4, 5);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(18.6, 1.2);
  ctx.lineTo(15.8, 6);
  ctx.lineTo(21.2, 5.6);
  ctx.closePath();
  ctx.fillStyle = COLORS.steelLight;
  ctx.fill();
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = COLORS.steelRim;
  ctx.stroke();

  // шлем и лицо
  ctx.beginPath();
  ctx.arc(10, 12.4, 4.2, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.skin;
  ctx.fill();
  ctx.fillStyle = COLORS.eyeDark;
  ctx.fillRect(7.6, 12, 1.6, 1.3);
  ctx.fillRect(10.8, 12, 1.6, 1.3);
  ctx.beginPath();
  ctx.arc(10, 11.5, 5.4, Math.PI, 0);
  ctx.closePath();
  ctx.fillStyle = COLORS.steel;
  ctx.fill();
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = COLORS.steelRim;
  ctx.stroke();
  ctx.fillStyle = COLORS.steelLight;
  ctx.fillRect(9.2, 11.2, 1.6, 5);
  ctx.fillStyle = COLORS.steelDark;
  ctx.fillRect(5.2, 11, 2, 4.6);
  ctx.fillRect(12.8, 11, 2, 4.6);
  ctx.fillStyle = COLORS.gold;
  ctx.fillRect(4.6, 10.2, 10.8, 1.5);
  // плюмаж владельца
  ctx.beginPath();
  ctx.moveTo(9.6, 6.2);
  ctx.quadraticCurveTo(6.6, 1.4, 3.2, 3.4);
  ctx.quadraticCurveTo(6.2, 4.2, 8.2, 7.4);
  ctx.closePath();
  ctx.fillStyle = pal.base;
  ctx.fill();
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = pal.dark;
  ctx.stroke();

  // щит
  ctx.beginPath();
  ctx.arc(6, 17.6, 3.6, 0, Math.PI * 2);
  ctx.fillStyle = pal.base;
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = COLORS.steelLight;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(6, 17.6, 1.5, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.steelLight;
  ctx.fill();
}

function drawIconArcher(ctx, pal) {
  ctx.lineJoin = 'round';
  // лук и стрела
  ctx.lineCap = 'round';
  ctx.strokeStyle = COLORS.bowWood;
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  ctx.arc(15.4, 13.4, 5.6, -Math.PI * 0.45, Math.PI * 0.45);
  ctx.stroke();
  ctx.strokeStyle = COLORS.bowString;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(15.4 + 5.6 * Math.cos(-Math.PI * 0.45), 13.4 + 5.6 * Math.sin(-Math.PI * 0.45));
  ctx.lineTo(15.4 + 5.6 * Math.cos(Math.PI * 0.45), 13.4 + 5.6 * Math.sin(Math.PI * 0.45));
  ctx.stroke();
  ctx.strokeStyle = COLORS.arrowShaft;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(10.8, 13.4);
  ctx.lineTo(19.6, 13.4);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(21.8, 13.4);
  ctx.lineTo(19.2, 11.9);
  ctx.lineTo(19.2, 14.9);
  ctx.closePath();
  ctx.fillStyle = COLORS.arrowTip;
  ctx.fill();

  // капюшон
  ctx.beginPath();
  ctx.moveTo(9.6, 2.4);
  ctx.quadraticCurveTo(4.8, 5.6, 4.2, 10.2);
  ctx.lineTo(15, 10.2);
  ctx.quadraticCurveTo(14.4, 5.6, 9.6, 2.4);
  ctx.closePath();
  ctx.fillStyle = COLORS.hood;
  ctx.fill();
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = COLORS.hoodDark;
  ctx.stroke();
  // лицо и глаза
  ctx.beginPath();
  ctx.arc(9.6, 11.4, 3.8, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.skin;
  ctx.fill();
  ctx.fillStyle = COLORS.eyeDark;
  ctx.fillRect(7.5, 10.8, 1.5, 1.2);
  ctx.fillRect(10.3, 10.8, 1.5, 1.2);
  // плечи и шарф владельца
  ctx.beginPath();
  ctx.ellipse(9.6, 15.4, 5.4, 2.5, 0, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.hood;
  ctx.fill();
  ctx.fillStyle = pal.base;
  ctx.fillRect(5.2, 14, 8.8, 1.7);
  // колчан сбоку
  ctx.save();
  ctx.translate(15.4, 17.4);
  ctx.rotate(-0.25);
  ctx.fillStyle = COLORS.quiver;
  ctx.fillRect(-1.6, -4.6, 3.2, 8);
  ctx.strokeStyle = COLORS.arrowShaft;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-0.6, -4.4);
  ctx.lineTo(-0.8, -7.4);
  ctx.moveTo(0.8, -4.4);
  ctx.lineTo(1, -7.2);
  ctx.stroke();
  ctx.restore();
}

function drawIconGoblin(ctx, pal) {
  ctx.lineJoin = 'round';
  // уши
  ctx.beginPath();
  ctx.moveTo(6.4, 11.6);
  ctx.lineTo(2, 8.4);
  ctx.lineTo(6, 15.4);
  ctx.closePath();
  ctx.fillStyle = COLORS.goblinSkin;
  ctx.fill();
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = COLORS.goblinDark;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(17.6, 11.6);
  ctx.lineTo(22, 8.4);
  ctx.lineTo(18, 15.4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // голова
  ctx.beginPath();
  ctx.ellipse(12, 13, 6.4, 6, 0, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.goblinSkin;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = COLORS.goblinDark;
  ctx.stroke();
  // бандана владельца
  ctx.fillStyle = pal.base;
  ctx.fillRect(5.8, 8.2, 12.4, 2.4);
  ctx.strokeStyle = pal.dark;
  ctx.lineWidth = 0.6;
  ctx.strokeRect(5.8, 8.2, 12.4, 2.4);
  // глаза
  ctx.fillStyle = COLORS.goblinEye;
  ctx.beginPath();
  ctx.arc(9.4, 12.8, 1.9, 0, Math.PI * 2);
  ctx.arc(14.6, 12.8, 1.9, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = COLORS.eyeDark;
  ctx.beginPath();
  ctx.ellipse(9.8, 13, 0.7, 1.2, 0, 0, Math.PI * 2);
  ctx.ellipse(15, 13, 0.7, 1.2, 0, 0, Math.PI * 2);
  ctx.fill();
  // клыки
  ctx.fillStyle = COLORS.tooth;
  ctx.strokeStyle = COLORS.toothRim;
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  ctx.moveTo(9.6, 17.2);
  ctx.lineTo(10.6, 14.4);
  ctx.lineTo(11.6, 17.2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(12.6, 17.2);
  ctx.lineTo(13.6, 14.4);
  ctx.lineTo(14.6, 17.2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

// H1: иконка кавалерии — голова коня, попона владельца и копьё.
function drawIconCavalry(ctx, pal) {
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // копьё
  ctx.strokeStyle = COLORS.woodDark;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(20.4, 22);
  ctx.lineTo(14.6, 6.6);
  ctx.stroke();
  ctx.strokeStyle = COLORS.spearShaft;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(20.4, 22);
  ctx.lineTo(14.6, 6.6);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(13.6, 1.6);
  ctx.lineTo(11.8, 6.4);
  ctx.lineTo(16.6, 7.4);
  ctx.closePath();
  ctx.fillStyle = COLORS.steelLight;
  ctx.fill();
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = COLORS.steelRim;
  ctx.stroke();
  // голова коня
  ctx.beginPath();
  ctx.moveTo(6.6, 20.4);
  ctx.quadraticCurveTo(5.2, 12.4, 9, 8.6);
  ctx.quadraticCurveTo(13, 6.4, 15.4, 10.2);
  ctx.quadraticCurveTo(16.6, 13.4, 13.4, 14.4);
  ctx.lineTo(10.8, 14.2);
  ctx.quadraticCurveTo(11, 17.6, 11, 20.6);
  ctx.closePath();
  ctx.fillStyle = COLORS.leather;
  ctx.fill();
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = COLORS.woodDark;
  ctx.stroke();
  // ухо и глаз
  ctx.beginPath();
  ctx.moveTo(8.2, 8.4);
  ctx.lineTo(8.4, 4.6);
  ctx.lineTo(11, 7.6);
  ctx.closePath();
  ctx.fillStyle = COLORS.leatherDark;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(12.4, 11, 0.9, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.eyeDark;
  ctx.fill();
  // грива
  ctx.strokeStyle = COLORS.leatherDark;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(8.2, 8.2);
  ctx.quadraticCurveTo(5.4, 12.6, 6.4, 17.6);
  ctx.stroke();
  // попона владельца
  ctx.beginPath();
  ctx.moveTo(2.6, 16.6);
  ctx.lineTo(6.6, 15.4);
  ctx.lineTo(7.4, 21.6);
  ctx.lineTo(3, 22);
  ctx.closePath();
  ctx.fillStyle = pal.base;
  ctx.fill();
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = pal.dark;
  ctx.stroke();
}

// H1: иконка мага — остроконечная шляпа владельца, борода и посох с золотым шаром.
function drawIconMage(ctx, pal) {
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // посох и шар
  ctx.strokeStyle = COLORS.woodDark;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(19, 22.4);
  ctx.lineTo(19.6, 8);
  ctx.stroke();
  ctx.strokeStyle = COLORS.spearShaft;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(19, 22.4);
  ctx.lineTo(19.6, 8);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(19.8, 5.4, 3.4, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 216, 102, 0.3)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(19.8, 5.4, 2.2, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.gold;
  ctx.fill();
  ctx.lineWidth = 0.6;
  ctx.strokeStyle = COLORS.steelRim;
  ctx.stroke();
  // мантия
  ctx.beginPath();
  ctx.moveTo(6.6, 13.4);
  ctx.lineTo(13.4, 13.4);
  ctx.lineTo(16, 22.4);
  ctx.lineTo(4.2, 22.4);
  ctx.closePath();
  ctx.fillStyle = pal.base;
  ctx.fill();
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = pal.dark;
  ctx.stroke();
  ctx.fillStyle = pal.light;
  ctx.fillRect(4.2, 21, 11.8, 1.4);
  // лицо
  ctx.beginPath();
  ctx.arc(10, 12.6, 4, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.skin;
  ctx.fill();
  ctx.fillStyle = COLORS.eyeDark;
  ctx.fillRect(7.8, 12, 1.5, 1.3);
  ctx.fillRect(10.7, 12, 1.5, 1.3);
  // борода
  ctx.beginPath();
  ctx.moveTo(6.8, 14.4);
  ctx.lineTo(13.2, 14.4);
  ctx.lineTo(10.4, 20.6);
  ctx.closePath();
  ctx.fillStyle = COLORS.steelLight;
  ctx.fill();
  // шляпа
  ctx.beginPath();
  ctx.moveTo(4.6, 9.6);
  ctx.quadraticCurveTo(8.4, 7.6, 10.6, 1.6);
  ctx.quadraticCurveTo(12.8, 7.4, 15.6, 9.6);
  ctx.closePath();
  ctx.fillStyle = pal.base;
  ctx.fill();
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = pal.dark;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(10.2, 10.2, 6.6, 1.9, 0, 0, Math.PI * 2);
  ctx.fillStyle = pal.dark;
  ctx.fill();
  ctx.fillStyle = COLORS.gold;
  ctx.fillRect(9.2, 8.2, 2, 2.2);
}

function drawIconRecruit(ctx, pal) {
  ctx.beginPath();
  ctx.arc(12, 12, 5.6, Math.PI, 0);
  ctx.closePath();
  ctx.fillStyle = COLORS.steel;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = COLORS.steelRim;
  ctx.stroke();
  ctx.fillStyle = COLORS.steelLight;
  ctx.fillRect(11.2, 11.6, 1.6, 5);
  ctx.beginPath();
  ctx.arc(8, 17.6, 3.4, 0, Math.PI * 2);
  ctx.fillStyle = pal.base;
  ctx.fill();
  ctx.strokeStyle = COLORS.steelLight;
  ctx.stroke();
}

/**
 * Мини-иконка юнита на отдельном canvas (по умолчанию 24×24; в CSS показывается
 * 20 px в очереди хода и 18 px в панели героя). Детерминирована, без времени.
 *
 * @param {HTMLCanvasElement|null} canvas
 * @param {string} type - pikeman | archer | goblin | cavalry | mage (неизвестный тип — новобранец)
 * @param {object} [opts] - { owner?: 'p1' | 'p2' | 'neutral', color?: blue|red|green|gold } — цвет владельца
 */
export function renderUnitIcon(canvas, type, opts = {}) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const o = opts || {};
  const width = canvas.width || 24;
  const height = canvas.height || 24;
  const scale = Math.min(width, height) / 24;
  const pal = o.owner ? ownerPalette(o.owner, o.color) : null;
  const t = normalizeType(type);

  ctx.save();
  ctx.clearRect(0, 0, width, height);
  ctx.scale(scale, scale);

  // фон-плашка и рамка (цвет владельца, если он передан)
  roundRectPath(ctx, 0.5, 0.5, 23, 23, 5);
  ctx.fillStyle = COLORS.iconBg;
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = pal ? pal.base : COLORS.iconFrame;
  ctx.stroke();

  ctx.save();
  ctx.beginPath();
  ctx.rect(1.5, 1.5, 21, 21);
  ctx.clip();
  const accent = pal || NEUTRAL_PALETTE;
  if (t === 'pikeman') drawIconPikeman(ctx, accent);
  else if (t === 'archer') drawIconArcher(ctx, accent);
  else if (t === 'goblin') drawIconGoblin(ctx, accent);
  else if (t === 'cavalry') drawIconCavalry(ctx, accent); // H1
  else if (t === 'mage') drawIconMage(ctx, accent);       // H1
  else drawIconRecruit(ctx, accent);
  ctx.restore();

  ctx.restore();
}
