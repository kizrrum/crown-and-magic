// Отрисовка карты приключений на Canvas 2D (векторная графика, без спрайтов).
// Чистый рендер: state только читается, ничего не мутируется и на сервер не отправляется.
// Шум травы детерминированный (хеш от координат тайла), Math.random не используется:
// при перерисовке картинка не мигает.
// Подсветка доступных тайлов — UI-подсказка; окончательная валидация всегда на сервере.
// Ступень C: статический фон (тайлы/объекты/сетка) кэшируется в offscreen-canvas и
// перерисовывается только при изменении подписи карты; герои, hover и частицы — каждый кадр.

import { drawParticles } from './fx.js';
import { cellFog, FOG_STATE } from './fog.js';
import { playerPaletteMap } from './player_colors.js';
import { availableMovePoints } from './hero_view.js';
import { applyCanvasScale, bufferSize, canvasScaleOf } from './canvas_scale.js';

const TILE = 32;
const MOVE_RANGE = 5;

// Ступень H3: логическое окно карты остаётся 16×12 тайлов (512×384), а мир — 24×18 (768×576).
export const VIEW_COLS = 16;
export const VIEW_ROWS = 12;
export const VIEW_WIDTH = VIEW_COLS * TILE;
export const VIEW_HEIGHT = VIEW_ROWS * TILE;
export const MAP_TILE_SIZE = TILE;

// Камера в мировых пикселях (левый верхний угол окна): прижимаем к границам карты.
export function clampCamera(camera, map) {
  const width = map && Number.isFinite(map.width) ? map.width : VIEW_COLS;
  const height = map && Number.isFinite(map.height) ? map.height : VIEW_ROWS;
  const maxX = Math.max(0, width * TILE - VIEW_WIDTH);
  const maxY = Math.max(0, height * TILE - VIEW_HEIGHT);
  const rawX = camera && Number.isFinite(camera.x) ? camera.x : 0;
  const rawY = camera && Number.isFinite(camera.y) ? camera.y : 0;
  return {
    x: Math.max(0, Math.min(maxX, rawX)),
    y: Math.max(0, Math.min(maxY, rawY)),
  };
}

// Камера, центрированная на герое игрока (фолбэк — первый игрок / {0,0}).
export function cameraForHero(state, playerId) {
  const map = state && state.map;
  const players = state && Array.isArray(state.players) ? state.players : [];
  const me = players.find((p) => p && p.id === playerId) || players[0];
  const pos = me && me.hero && me.hero.pos;
  if (!map || !pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) {
    return { x: 0, y: 0 };
  }
  return clampCamera(
    {
      x: (pos.x + 0.5) * TILE - VIEW_WIDTH / 2,
      y: (pos.y + 0.5) * TILE - VIEW_HEIGHT / 2,
    },
    map
  );
}

const COLORS = {
  grass: '#6a8f4a',
  grassLight: 'rgba(205, 230, 150, 0.30)',
  grassDark: 'rgba(28, 58, 24, 0.22)',
  forestGround: '#4d6d3f',
  forestDark: '#1f3b24',
  forestMid: '#2a5230',
  forestLight: '#376a3d',
  trunk: '#5a3d25',
  mineBase: '#7f8487',
  mineLight: 'rgba(255, 255, 255, 0.16)',
  mineShadow: 'rgba(0, 0, 0, 0.18)',
  gold: '#ffd866',
  goldDark: '#b98a24',
  goldLight: '#fff3b0',
  wall: '#e2d2a8',
  wallShade: '#c4b184',
  roof: '#a23f34',
  roofLight: '#c25446',
  roofDark: '#6f2a22',
  door: '#5a3a22',
  window: '#ffe28a',
  flagPole: '#3a2a1a',
  townFlag: '#ffd866',
  monster: '#c8463f',
  monsterDark: '#7c2523',
  monsterLight: '#e56a5e',
  // H2: сундук сокровищ
  chestWood: '#8a5a2b',
  chestShade: '#5a3a1a',
  club: '#8a6a44',
  horn: '#f0dfb8',
  eyeWhite: '#fff8e7',
  eyeDark: '#22110e',
  tooth: '#fff8e7',
  heroStroke: '#ffffff',
  heroShadow: 'rgba(0, 0, 0, 0.28)',
  helmet: '#e6edf5',
  helmetShade: '#aab7c6',
  crown: '#ffd866',
  crownDark: '#9a7420',
  highlight: 'rgba(255, 255, 255, 0.15)',
  grid: 'rgba(0, 0, 0, 0.10)',
  // Ступень F3: туман войны (непрозрачная тьма и полупрозрачная вуаль разведанного)
  fogUnseen: '#0c110d',
  fogVeil: 'rgba(8, 12, 9, 0.52)',
  fogGrid: 'rgba(255, 255, 255, 0.06)',
};

// Детерминированный хеш (x, y, salt) -> [0, 1). Никакого Math.random.
function hash2(x, y, salt) {
  let h = (Math.imul(x + 1, 374761393) + Math.imul(y + 1, 668265263) + Math.imul(salt + 1, 2147483647)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

// UI-хинт (шаг G1.3): тайл, на который move_hero пройдёт валидацию
// (манхэттен <= min(остаток hero.movePoints, MOVE_RANGE), не forest).
// Ступень D: монстр и герой соперника на тайле — валидные цели (старт боя), тоже подсвечиваются.
function isReachable(hero, tile) {
  if (!hero || !hero.pos || tile.terrain === 'forest') return false;
  const radius = Math.min(availableMovePoints(hero), MOVE_RANGE);
  return manhattan(hero.pos, tile) <= radius;
}

// Детерминированные штрихи/точки 1–2 px на траве.
function drawGrassTexture(ctx, px, py, x, y) {
  for (let i = 0; i < 6; i++) {
    const salt = i * 4;
    const gx = px + 2 + Math.floor(hash2(x, y, salt + 1) * (TILE - 4));
    const gy = py + 2 + Math.floor(hash2(x, y, salt + 2) * (TILE - 4));
    const vertical = hash2(x, y, salt + 3) > 0.5;
    const light = hash2(x, y, salt + 4) > 0.45;

    ctx.fillStyle = light ? COLORS.grassLight : COLORS.grassDark;
    if (vertical) {
      ctx.fillRect(gx, gy, 1, 2);
    } else {
      ctx.fillRect(gx, gy, 2, 1);
    }
  }
}

// Ёлка: ствол + два яруса треугольников.
function drawFir(ctx, cx, baseY, h, w) {
  const trunkH = Math.max(2, Math.round(h * 0.22));
  const trunkW = Math.max(2, Math.round(w * 0.18));
  const topY = baseY - h;
  const foliageBottom = baseY - trunkH + 1;
  const foliageH = foliageBottom - topY;

  // ствол
  ctx.fillStyle = COLORS.trunk;
  ctx.fillRect(Math.round(cx - trunkW / 2), Math.round(baseY - trunkH), trunkW, trunkH);

  // нижний ярус (тёмный)
  ctx.fillStyle = COLORS.forestDark;
  ctx.beginPath();
  ctx.moveTo(cx, topY + foliageH * 0.22);
  ctx.lineTo(cx - w * 0.5, foliageBottom);
  ctx.lineTo(cx + w * 0.5, foliageBottom);
  ctx.closePath();
  ctx.fill();

  // верхний ярус (средний зелёный)
  ctx.fillStyle = COLORS.forestMid;
  ctx.beginPath();
  ctx.moveTo(cx, topY);
  ctx.lineTo(cx - w * 0.38, topY + foliageH * 0.68);
  ctx.lineTo(cx + w * 0.38, topY + foliageH * 0.68);
  ctx.closePath();
  ctx.fill();

  // светлый блик слева
  ctx.fillStyle = COLORS.forestLight;
  ctx.beginPath();
  ctx.moveTo(cx, topY + foliageH * 0.30);
  ctx.lineTo(cx - w * 0.26, topY + foliageH * 0.64);
  ctx.lineTo(cx - w * 0.06, topY + foliageH * 0.60);
  ctx.closePath();
  ctx.fill();
}

function drawForest(ctx, px, py) {
  // три ёлки: две поменьше по бокам и одна повыше в центре
  drawFir(ctx, px + 8.5, py + 25, 13, 10);
  drawFir(ctx, px + 23.5, py + 26, 14, 11);
  drawFir(ctx, px + 16, py + 29, 19, 14);
}

// Флажок владельца шахты в правом верхнем углу тайла.
function drawOwnerFlag(ctx, px, py, color) {
  ctx.fillStyle = COLORS.flagPole;
  ctx.fillRect(px + 24, py + 2, 2, 13);

  ctx.beginPath();
  ctx.moveTo(px + 25, py + 3);
  ctx.lineTo(px + 15, py + 6.5);
  ctx.lineTo(px + 25, py + 10);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.stroke();
}

// Шахта (ступень F2): скальный тайл с гранями (детерминированно), деревянной крепью,
// тёмным входом в штольню и золотым слитком; флажок владельца — как раньше.
function drawMine(ctx, tile, px, py, playerPalettes) {
  ctx.fillStyle = COLORS.mineBase;
  ctx.fillRect(px, py, TILE, TILE);

  for (let i = 0; i < 5; i++) {
    const salt = i * 3;
    const gx = px + 3 + Math.floor(hash2(tile.x, tile.y, salt + 1) * (TILE - 7));
    const gy = py + 3 + Math.floor(hash2(tile.x, tile.y, salt + 2) * (TILE - 7));
    const light = hash2(tile.x, tile.y, salt + 3) > 0.5;
    ctx.fillStyle = light ? COLORS.mineLight : COLORS.mineShadow;
    if (i % 2 === 0) {
      ctx.fillRect(gx, gy, 2, 1);
    } else {
      ctx.fillRect(gx, gy, 1, 2);
    }
  }

  // Грани скалы: положение и оттенок — из хеша координат тайла (без случайности).
  for (let i = 0; i < 3; i++) {
    const fx = px + 3 + Math.floor(hash2(tile.x, tile.y, 40 + i) * 18);
    const fy = py + 14 + Math.floor(hash2(tile.x, tile.y, 50 + i) * 9);
    ctx.fillStyle = i % 2 === 0 ? COLORS.mineLight : COLORS.mineShadow;
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(fx + 6, fy + 2);
    ctx.lineTo(fx + 2, fy + 6);
    ctx.closePath();
    ctx.fill();
  }

  // Деревянная крепь штольни
  ctx.fillStyle = COLORS.trunk;
  ctx.fillRect(px + 7, py + 9, 2.2, 13);
  ctx.fillRect(px + 22.8, py + 9, 2.2, 13);
  ctx.fillRect(px + 6, py + 8, 20, 2.4);
  ctx.fillStyle = COLORS.flagPole;
  ctx.fillRect(px + 8, py + 10.6, 1, 10);
  ctx.fillRect(px + 22, py + 10.6, 1, 10);

  // Тёмный вход в штольню
  ctx.fillStyle = COLORS.flagPole;
  ctx.fillRect(px + 10.5, py + 11, 11, 10);
  ctx.fillStyle = COLORS.monsterDark;
  ctx.fillRect(px + 12, py + 12.4, 8, 7.6);

  // золотой слиток (трапеция)
  const cx = px + 16;
  const cy = py + 19;
  ctx.beginPath();
  ctx.moveTo(cx - 7, cy + 5);
  ctx.lineTo(cx - 5.5, cy - 3);
  ctx.lineTo(cx + 5.5, cy - 3);
  ctx.lineTo(cx + 7, cy + 5);
  ctx.closePath();
  ctx.fillStyle = COLORS.gold;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = COLORS.goldDark;
  ctx.stroke();

  ctx.fillStyle = COLORS.goldLight;
  ctx.fillRect(cx - 4, cy - 2, 5, 2);
  ctx.fillStyle = COLORS.goldDark;
  ctx.fillRect(cx - 4.6, cy + 3, 9.2, 1);

  if (tile.owner) {
    const ownerPalette = playerPalettes && playerPalettes[tile.owner];
    if (ownerPalette) drawOwnerFlag(ctx, px, py, ownerPalette.base);
  }
}

// H2: сундук сокровищ — деревянный короб с выпуклой крышкой, золотыми обручами и замком.
function drawChest(ctx, px, py) {
  // тень под сундуком
  ctx.fillStyle = COLORS.heroShadow;
  ctx.beginPath();
  ctx.ellipse(px + 16, py + 27, 12, 3, 0, 0, Math.PI * 2);
  ctx.fill();

  // корпус и его тёмная нижняя часть
  ctx.fillStyle = COLORS.chestWood;
  ctx.fillRect(px + 6, py + 15, 20, 11);
  ctx.fillStyle = COLORS.chestShade;
  ctx.fillRect(px + 6, py + 22, 20, 4);

  // выпуклая крышка
  ctx.fillStyle = COLORS.chestWood;
  ctx.beginPath();
  ctx.moveTo(px + 6, py + 15);
  ctx.quadraticCurveTo(px + 16, py + 6, px + 26, py + 15);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = COLORS.chestShade;
  ctx.lineWidth = 1;
  ctx.stroke();

  // золотые обручи
  ctx.fillStyle = COLORS.gold;
  ctx.fillRect(px + 9, py + 10, 2, 16);
  ctx.fillRect(px + 21, py + 10, 2, 16);

  // замок и замочная скважина
  ctx.fillStyle = COLORS.gold;
  ctx.fillRect(px + 14, py + 17, 4, 5);
  ctx.fillStyle = COLORS.goldDark;
  ctx.fillRect(px + 15.5, py + 19, 1, 2);

  // блик на крышке
  ctx.fillStyle = COLORS.goldLight;
  ctx.fillRect(px + 12, py + 11, 3, 1.5);
}

// M2: древнее святилище — каменная арка с бирюзовой руной. Чистая отрисовка без Math.random.
function drawShrine(ctx, px, py) {
  // тень
  ctx.fillStyle = COLORS.heroShadow;
  ctx.beginPath();
  ctx.ellipse(px + 16, py + 27.5, 12, 3, 0, 0, Math.PI * 2);
  ctx.fill();

  // основание
  ctx.fillStyle = '#59646a';
  ctx.fillRect(px + 5, py + 23, 22, 4);
  ctx.fillStyle = '#3f484d';
  ctx.fillRect(px + 7, py + 26, 18, 2);

  // колонны
  ctx.fillStyle = '#8d999d';
  ctx.fillRect(px + 7, py + 12, 5, 12);
  ctx.fillRect(px + 20, py + 12, 5, 12);
  ctx.fillStyle = '#b9c4c4';
  ctx.fillRect(px + 8, py + 13, 2, 10);
  ctx.fillRect(px + 21, py + 13, 2, 10);
  ctx.fillStyle = '#626d72';
  ctx.fillRect(px + 7, py + 20, 5, 4);
  ctx.fillRect(px + 20, py + 20, 5, 4);

  // арка и фронтон
  ctx.fillStyle = '#758186';
  ctx.beginPath();
  ctx.moveTo(px + 6, py + 13);
  ctx.lineTo(px + 16, py + 6);
  ctx.lineTo(px + 26, py + 13);
  ctx.lineTo(px + 26, py + 16);
  ctx.lineTo(px + 6, py + 16);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#a9b5b5';
  ctx.beginPath();
  ctx.moveTo(px + 9, py + 13);
  ctx.lineTo(px + 16, py + 9);
  ctx.lineTo(px + 16, py + 13);
  ctx.closePath();
  ctx.fill();

  // светящаяся руна в проёме
  ctx.fillStyle = '#37d6c8';
  ctx.beginPath();
  ctx.arc(px + 16, py + 19, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#d6fff8';
  ctx.fillRect(px + 15.2, py + 16.8, 1.6, 4.4);
  ctx.fillStyle = '#1b7f7a';
  ctx.fillRect(px + 13.8, py + 18.4, 4.4, 1.2);
}

// Город (ступень F2): замок в тайле 32×32 — зубчатые стены, ворота с решёткой,
// две башни с коническими крышами и флажками, донжон с золотым знаменем.
function drawTown(ctx, px, py) {
  ctx.fillStyle = COLORS.heroShadow;
  ctx.beginPath();
  ctx.ellipse(px + 17, py + 28.5, 13, 3, 0, 0, Math.PI * 2);
  ctx.fill();

  // Боковые башни
  ctx.fillStyle = COLORS.wall;
  ctx.fillRect(px + 3, py + 12, 7, 15);
  ctx.fillRect(px + 22, py + 12, 7, 15);
  ctx.fillStyle = COLORS.wallShade;
  ctx.fillRect(px + 3, py + 23, 7, 4);
  ctx.fillRect(px + 22, py + 23, 7, 4);
  ctx.fillStyle = COLORS.wall;
  for (const tx of [3, 22]) {
    ctx.fillRect(px + tx, py + 10, 2.2, 2.5);
    ctx.fillRect(px + tx + 2.4, py + 10, 2.2, 2.5);
    ctx.fillRect(px + tx + 4.8, py + 10, 2.2, 2.5);
  }
  // Окна-бойницы
  ctx.fillStyle = COLORS.window;
  ctx.fillRect(px + 5.4, py + 15, 2, 3.4);
  ctx.fillRect(px + 24.4, py + 15, 2, 3.4);

  // Центральная стена с зубцами
  ctx.fillStyle = COLORS.wall;
  ctx.fillRect(px + 9, py + 15, 14, 12);
  ctx.fillStyle = COLORS.wallShade;
  ctx.fillRect(px + 9, py + 24, 14, 3);
  ctx.fillStyle = COLORS.wall;
  for (let i = 0; i < 4; i++) ctx.fillRect(px + 9 + i * 3.6, py + 13, 2.2, 2.5);

  // Ворота с решёткой
  ctx.fillStyle = COLORS.door;
  ctx.fillRect(px + 13, py + 20, 6, 7);
  ctx.fillRect(px + 13.8, py + 18.5, 4.4, 2);
  ctx.strokeStyle = COLORS.flagPole;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(px + 15, py + 20);
  ctx.lineTo(px + 15, py + 27);
  ctx.moveTo(px + 17, py + 20);
  ctx.lineTo(px + 17, py + 27);
  ctx.moveTo(px + 13, py + 22.5);
  ctx.lineTo(px + 19, py + 22.5);
  ctx.stroke();

  // Конические крыши башен с флажками
  for (const tx of [6.5, 25.5]) {
    ctx.beginPath();
    ctx.moveTo(px + tx, py + 3.5);
    ctx.lineTo(px + tx + 6, py + 11);
    ctx.lineTo(px + tx - 6, py + 11);
    ctx.closePath();
    ctx.fillStyle = COLORS.roof;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = COLORS.roofDark;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(px + tx, py + 5);
    ctx.lineTo(px + tx - 3.4, py + 10.4);
    ctx.lineTo(px + tx - 0.8, py + 10.4);
    ctx.closePath();
    ctx.fillStyle = COLORS.roofLight;
    ctx.fill();
    ctx.fillStyle = COLORS.flagPole;
    ctx.fillRect(px + tx - 0.6, py + 0.6, 1.2, 4);
    ctx.beginPath();
    ctx.moveTo(px + tx + 0.6, py + 1);
    ctx.lineTo(px + tx + 5.4, py + 2.4);
    ctx.lineTo(px + tx + 0.6, py + 4.2);
    ctx.closePath();
    ctx.fillStyle = COLORS.townFlag;
    ctx.fill();
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = COLORS.flagPole;
    ctx.stroke();
  }

  // Донжон над воротами и золотое знамя
  ctx.fillStyle = COLORS.wall;
  ctx.fillRect(px + 12, py + 7, 8, 8);
  ctx.fillStyle = COLORS.wallShade;
  ctx.fillRect(px + 12, py + 12.6, 8, 2.2);
  ctx.fillStyle = COLORS.window;
  ctx.fillRect(px + 15, py + 9, 2, 2.6);
  ctx.fillStyle = COLORS.flagPole;
  ctx.fillRect(px + 15.4, py + 1.5, 1.2, 6);
  ctx.beginPath();
  ctx.moveTo(px + 16.6, py + 1.8);
  ctx.lineTo(px + 22.4, py + 3.4);
  ctx.lineTo(px + 16.6, py + 5.6);
  ctx.closePath();
  ctx.fillStyle = COLORS.townFlag;
  ctx.fill();
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = COLORS.flagPole;
  ctx.stroke();
}

// Ступень D: монстр-стрелок — капюшон, лук и стрела (тайл 32x32).
function drawArcherMonster(ctx, px, py) {
  const cx = px + 16;
  const cy = py + 17;

  ctx.fillStyle = COLORS.heroShadow;
  ctx.beginPath();
  ctx.ellipse(cx, py + 27, 9, 3, 0, 0, Math.PI * 2);
  ctx.fill();

  // плащ-капюшон
  ctx.beginPath();
  ctx.moveTo(cx, cy - 12);
  ctx.lineTo(cx + 10, cy + 6);
  ctx.lineTo(cx - 10, cy + 6);
  ctx.closePath();
  ctx.fillStyle = COLORS.monsterDark;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = COLORS.monster;
  ctx.stroke();

  // голова в капюшоне
  ctx.beginPath();
  ctx.arc(cx, cy - 2, 6, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.monster;
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = COLORS.monsterDark;
  ctx.stroke();

  // глаза-щели
  ctx.fillStyle = COLORS.eyeWhite;
  ctx.fillRect(cx - 4, cy - 3.4, 2.6, 2.2);
  ctx.fillRect(cx + 1.4, cy - 3.4, 2.6, 2.2);
  ctx.fillStyle = COLORS.eyeDark;
  ctx.fillRect(cx - 3.2, cy - 3, 1.2, 1.4);
  ctx.fillRect(cx + 2.2, cy - 3, 1.2, 1.4);

  // лук слева
  ctx.strokeStyle = COLORS.horn;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(cx - 9, cy + 1, 8, -Math.PI * 0.42, Math.PI * 0.42);
  ctx.stroke();
  // тетива
  ctx.strokeStyle = COLORS.tooth;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(cx - 9 + 8 * Math.cos(-Math.PI * 0.42), cy + 1 + 8 * Math.sin(-Math.PI * 0.42));
  ctx.lineTo(cx - 9 + 8 * Math.cos(Math.PI * 0.42), cy + 1 + 8 * Math.sin(Math.PI * 0.42));
  ctx.stroke();
  // стрела
  ctx.strokeStyle = COLORS.tooth;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(cx - 13, cy + 1);
  ctx.lineTo(cx + 6, cy + 1);
  ctx.stroke();
  ctx.fillStyle = COLORS.horn;
  ctx.beginPath();
  ctx.moveTo(cx + 9, cy + 1);
  ctx.lineTo(cx + 5, cy - 2);
  ctx.lineTo(cx + 5, cy + 4);
  ctx.closePath();
  ctx.fill();

  // Ступень F2: колчан со стрелами за плечом
  ctx.save();
  ctx.translate(cx + 7.6, cy - 3.2);
  ctx.rotate(0.28);
  ctx.fillStyle = COLORS.flagPole;
  ctx.fillRect(-1.8, -6, 3.6, 9);
  ctx.strokeStyle = COLORS.monsterDark;
  ctx.lineWidth = 0.9;
  ctx.strokeRect(-1.8, -6, 3.6, 9);
  ctx.strokeStyle = COLORS.tooth;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-0.8, -6);
  ctx.lineTo(-1, -10);
  ctx.moveTo(0.8, -6);
  ctx.lineTo(0.9, -10.2);
  ctx.stroke();
  ctx.fillStyle = COLORS.monsterLight;
  ctx.beginPath();
  ctx.moveTo(-1, -10);
  ctx.lineTo(-2.8, -8.8);
  ctx.lineTo(-1.2, -8.2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// Монстр (ступень F2): гоблин-страж — ушастая красная морда с клыками, дубиной и
// щелевидными глазами; для type === 'archer' — стрелок в капюшоне с луком и колчаном.
function drawMonster(ctx, px, py, type) {
  if (type === 'archer') {
    drawArcherMonster(ctx, px, py);
    return;
  }
  const cx = px + 16;
  const cy = py + 17;

  ctx.fillStyle = COLORS.heroShadow;
  ctx.beginPath();
  ctx.ellipse(cx, py + 27, 10, 3, 0, 0, Math.PI * 2);
  ctx.fill();

  // Дубина в правой руке (позади головы)
  ctx.strokeStyle = COLORS.flagPole;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx + 7.5, cy + 8);
  ctx.lineTo(cx + 10.5, cy - 5);
  ctx.stroke();
  ctx.fillStyle = COLORS.club;
  ctx.strokeStyle = COLORS.monsterDark;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.ellipse(cx + 11, cy - 7.6, 4, 3.2, 0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = COLORS.horn;
  ctx.beginPath();
  ctx.moveTo(cx + 10.6, cy - 10.6);
  ctx.lineTo(cx + 12.8, cy - 13);
  ctx.lineTo(cx + 13.4, cy - 9.4);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = COLORS.monster;
  ctx.beginPath();
  ctx.ellipse(cx + 7.5, cy + 8, 2.6, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();

  // Большие уши
  ctx.fillStyle = COLORS.monster;
  ctx.strokeStyle = COLORS.monsterDark;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx - 7, cy - 5);
  ctx.lineTo(cx - 15.5, cy - 11.5);
  ctx.lineTo(cx - 8.5, cy);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx + 7, cy - 5);
  ctx.lineTo(cx + 15.5, cy - 11.5);
  ctx.lineTo(cx + 8.5, cy);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Внутренняя часть ушей
  ctx.fillStyle = COLORS.monsterLight;
  ctx.beginPath();
  ctx.moveTo(cx - 8.4, cy - 5);
  ctx.lineTo(cx - 13, cy - 9);
  ctx.lineTo(cx - 9, cy - 1.6);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx + 8.4, cy - 5);
  ctx.lineTo(cx + 13, cy - 9);
  ctx.lineTo(cx + 9, cy - 1.6);
  ctx.closePath();
  ctx.fill();

  // Голова
  ctx.beginPath();
  ctx.ellipse(cx, cy, 8.6, 8, 0, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.monster;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = COLORS.monsterDark;
  ctx.stroke();

  // Светлая морда
  ctx.beginPath();
  ctx.ellipse(cx, cy + 3.6, 5.4, 4.2, 0, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.monsterLight;
  ctx.fill();

  // Глаза с щелевидными зрачками
  ctx.fillStyle = COLORS.horn;
  ctx.beginPath();
  ctx.arc(cx - 3.8, cy - 2, 2.5, 0, Math.PI * 2);
  ctx.arc(cx + 3.8, cy - 2, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = COLORS.eyeDark;
  ctx.beginPath();
  ctx.ellipse(cx - 3.4, cy - 2, 0.9, 1.6, 0, 0, Math.PI * 2);
  ctx.ellipse(cx + 4.2, cy - 2, 0.9, 1.6, 0, 0, Math.PI * 2);
  ctx.fill();
  // Брови
  ctx.strokeStyle = COLORS.monsterDark;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(cx - 6.6, cy - 5.2);
  ctx.lineTo(cx - 1.8, cy - 4);
  ctx.moveTo(cx + 6.6, cy - 5.2);
  ctx.lineTo(cx + 1.8, cy - 4);
  ctx.stroke();

  // Пасть и клыки
  ctx.strokeStyle = COLORS.monsterDark;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(cx - 4.4, cy + 4);
  ctx.quadraticCurveTo(cx, cy + 6.4, cx + 4.4, cy + 4);
  ctx.stroke();
  ctx.fillStyle = COLORS.tooth;
  ctx.strokeStyle = COLORS.monsterDark;
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.moveTo(cx - 4.2, cy + 5.6);
  ctx.lineTo(cx - 2.8, cy + 2);
  ctx.lineTo(cx - 1.4, cy + 5.2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx + 1.4, cy + 5.2);
  ctx.lineTo(cx + 2.8, cy + 2);
  ctx.lineTo(cx + 4.2, cy + 5.6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

// Ступень E6/F2: бейдж смешанного отряда — тёмная скруглённая плашка в углу тайла
// с суммарным числом существ всех стеков (одиночные монстры рисуются без бейджа).
function drawGuardBadge(ctx, px, py, total) {
  const text = String(total);
  ctx.save();
  ctx.font = 'bold 9px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let textWidth = text.length * 6;
  if (typeof ctx.measureText === 'function') {
    const measured = ctx.measureText(text);
    if (measured && Number.isFinite(measured.width)) textWidth = measured.width;
  }
  const w = Math.max(12, Math.round(textWidth) + 6);
  const h = 11;
  const bx = px + TILE - w - 1;
  const by = py + TILE - h - 1;
  const r = 3;
  ctx.fillStyle = COLORS.monsterDark;
  ctx.strokeStyle = COLORS.monsterLight;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(bx + r, by);
  ctx.lineTo(bx + w - r, by);
  ctx.quadraticCurveTo(bx + w, by, bx + w, by + r);
  ctx.lineTo(bx + w, by + h - r);
  ctx.quadraticCurveTo(bx + w, by + h, bx + w - r, by + h);
  ctx.lineTo(bx + r, by + h);
  ctx.quadraticCurveTo(bx, by + h, bx, by + h - r);
  ctx.lineTo(bx, by + r);
  ctx.quadraticCurveTo(bx, by, bx + r, by);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = COLORS.tooth;
  ctx.fillText(text, bx + w / 2, by + h / 2 + 0.5);
  ctx.restore();
}

// Герой: круг цвета игрока + шлем и золотая корона.
function drawHero(ctx, cx, cy, color) {
  ctx.fillStyle = COLORS.heroShadow;
  ctx.beginPath();
  ctx.ellipse(cx, cy + 8, 8, 3, 0, 0, Math.PI * 2);
  ctx.fill();

  // круг цвета игрока с белой обводкой
  ctx.beginPath();
  ctx.arc(cx, cy, 8.5, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = COLORS.heroStroke;
  ctx.stroke();

  // шлем (верхняя половина круга)
  ctx.beginPath();
  ctx.arc(cx, cy, 8.5, Math.PI, 0);
  ctx.closePath();
  ctx.fillStyle = COLORS.helmet;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.stroke();

  // золотая полоса шлема и наносник
  ctx.fillStyle = COLORS.crown;
  ctx.fillRect(cx - 8, cy - 1, 16, 2);
  ctx.fillStyle = COLORS.helmetShade;
  ctx.fillRect(cx - 1, cy - 1, 2, 5);

  // глаза под шлемом
  ctx.fillStyle = COLORS.eyeDark;
  ctx.fillRect(cx - 4, cy + 3, 2, 2);
  ctx.fillRect(cx + 2, cy + 3, 2, 2);

  // золотая корона-гребень сверху
  ctx.beginPath();
  ctx.moveTo(cx - 5, cy - 7);
  ctx.lineTo(cx - 5, cy - 12);
  ctx.lineTo(cx - 2.5, cy - 9.5);
  ctx.lineTo(cx, cy - 13);
  ctx.lineTo(cx + 2.5, cy - 9.5);
  ctx.lineTo(cx + 5, cy - 12);
  ctx.lineTo(cx + 5, cy - 7);
  ctx.closePath();
  ctx.fillStyle = COLORS.crown;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = COLORS.crownDark;
  ctx.stroke();
}

// --- Ступень C: кэш статического фона карты ---
let bgCache = null; // { key: string, canvas: HTMLCanvasElement }

// Ступень E6: стеки охраны тайла в едином виде. Поддерживаются оба формата:
//   { type, count } — одиночный монстр (ступень D), { stacks: [{ type, count }, ...] } — отряд.
function monsterStacksOf(monster) {
  if (!monster || typeof monster !== 'object') return [];
  const raw = Array.isArray(monster.stacks) ? monster.stacks : [monster];
  return raw.filter((s) => s && typeof s.type === 'string' && s.type !== '');
}

// Подпись охраны для кэша: одиночный монстр — как раньше (type + count),
// смешанный отряд — 'S' + список стеков (бейдж зависит от суммы, она внутри списка).
function monsterKey(monster) {
  if (!monster) return '';
  if (!Array.isArray(monster.stacks)) return `${monster.type}${monster.count}`;
  return 'S' + monsterStacksOf(monster).map((s) => `${s.type}${s.count}`).join(',');
}

// Подпись карты: всё, что влияет на статический рисунок (terrain/object/owner/monster/цвета).
// Владелец входит полным id (p1/p2), чтобы смена владельца шахты сбрасывала кэш;
// цвета игроков входят в подпись, чтобы смена цвета перерисовывала флаги шахт.
function mapSignature(state, playerPalettes) {
  const map = state.map;
  const colors = `${playerPalettes.p1.base}:${playerPalettes.p2.base}`;
  let sig = `${map.width}x${map.height}|${colors}|`;
  for (const t of map.tiles) {
    sig +=
      (t.terrain === 'forest' ? 'F' : '.') +
      (t.object ? t.object[0] : '.') +
      (t.owner || '') +
      monsterKey(t.monster) +
      ';';
  }
  return sig;
}

function drawMapStatic(ctx, state, playerPalettes) {
  for (const tile of state.map.tiles) {
    const px = tile.x * TILE;
    const py = tile.y * TILE;

    if (tile.terrain === 'forest') {
      ctx.fillStyle = COLORS.forestGround;
      ctx.fillRect(px, py, TILE, TILE);
      drawGrassTexture(ctx, px, py, tile.x, tile.y);
      drawForest(ctx, px, py);
    } else if (tile.object === 'mine') {
      drawMine(ctx, tile, px, py, playerPalettes);
    } else {
      // трава — база для пустых тайлов, города и монстра
      ctx.fillStyle = COLORS.grass;
      ctx.fillRect(px, py, TILE, TILE);
      drawGrassTexture(ctx, px, py, tile.x, tile.y);

      if (tile.object === 'town') {
        drawTown(ctx, px, py);
      } else if (tile.object === 'monster') {
        // Ступень E6: иконка — по первому стеку отряда; у смешанного отряда — бейдж с суммой существ.
        const stacks = monsterStacksOf(tile.monster);
        const total = stacks.reduce((sum, s) => sum + (Number.isFinite(s.count) ? s.count : 0), 0);
        drawMonster(ctx, px, py, stacks.length > 0 ? stacks[0].type : 'goblin');
        if (stacks.length > 1) drawGuardBadge(ctx, px, py, total);
      } else if (tile.object === 'chest') {
        // H2: сундук сокровищ (после открытия object становится null — рисуется обычная трава)
        drawChest(ctx, px, py);
      } else if (tile.object === 'shrine') {
        // M2: древнее святилище с постоянным артефактом
        drawShrine(ctx, px, py);
      }

    }

    // тонкая сетка, чтобы тайлы читались
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
  }
}

// Ступень F3: слой тумана поверх кэша фона (кэш и его подпись не меняются —
// туман рисуется динамически на основном canvas).
//  - unseen: непрозрачная заливка тайла, скрывает ландшафт, объекты и монстров;
//  - explored: монстр из кэша затирается базой тайла (трава/лес), затем вуаль;
//    шахты, города и лес остаются видны под вуалью;
//  - visible: без изменений.
function drawFogPass(ctx, state, fog) {
  if (!fog || fog.allVisible) return;
  for (const tile of state.map.tiles) {
    if (!tile) continue;
    const cell = cellFog(fog, tile.x, tile.y);
    if (cell === FOG_STATE.visible) continue;
    const px = tile.x * TILE;
    const py = tile.y * TILE;

    if (cell === FOG_STATE.unseen) {
      ctx.fillStyle = COLORS.fogUnseen;
      ctx.fillRect(px, py, TILE, TILE);
      ctx.strokeStyle = COLORS.fogGrid;
      ctx.lineWidth = 1;
      ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
      continue;
    }

    // explored: скрываем монстра, нарисованного в статическом кэше
    if (tile.object === 'monster') {
      if (tile.terrain === 'forest') {
        ctx.fillStyle = COLORS.forestGround;
        ctx.fillRect(px, py, TILE, TILE);
        drawGrassTexture(ctx, px, py, tile.x, tile.y);
        drawForest(ctx, px, py);
      } else {
        ctx.fillStyle = COLORS.grass;
        ctx.fillRect(px, py, TILE, TILE);
        drawGrassTexture(ctx, px, py, tile.x, tile.y);
      }
      ctx.strokeStyle = COLORS.grid;
      ctx.lineWidth = 1;
      ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
    }
    ctx.fillStyle = COLORS.fogVeil;
    ctx.fillRect(px, py, TILE, TILE);
  }
}

// Видимость тайла с учётом необязательного fx.fog (без тумана всё видимо).
function fogCellAt(fog, x, y) {
  if (!fog || fog.allVisible) return FOG_STATE.visible;
  if (!Number.isInteger(x) || !Number.isInteger(y)) return FOG_STATE.unseen;
  return cellFog(fog, x, y);
}

function ensureMapBackground(state, playerPalettes, scale = 1) {
  const logicalW = state.map.width * TILE;
  const logicalH = state.map.height * TILE;
  // Ступень G3: фон кэшируется в буфере logical × scale (тот же масштаб, что у канвы),
  // поэтому ключ кэша включает масштаб — при смене DPR/растяжения фон перерисуется.
  const width = bufferSize(logicalW, scale);
  const height = Math.max(1, Math.round((width * logicalH) / logicalW));
  const key = `${mapSignature(state, playerPalettes)}@${scale}`;
  if (bgCache && bgCache.key === key) return bgCache.canvas;

  let canvas = bgCache ? bgCache.canvas : null;
  if (!canvas || canvas.width !== width || canvas.height !== height) {
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
  }
  const bgCtx = canvas.getContext('2d');
  applyCanvasScale(bgCtx, scale);
  bgCtx.clearRect(0, 0, logicalW, logicalH);
  drawMapStatic(bgCtx, state, playerPalettes);
  bgCache = { key, canvas };
  return canvas;
}

// Сброс кэша фона (обычно не нужен: подпись карты меняется сама при изменении тайлов).
export function invalidateMapCache() {
  bgCache = null;
}

/**
 * Полная перерисовка карты приключений.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {object} state - GameState с сервера (только чтение)
 * @param {string} myPlayerId - "p1" | "p2" | null
 * @param {object} [fx] - необязательные параметры анимации/эффектов:
 *   fx.heroPos = { p1: {x, y}, p2: {x, y} } — дробные позиции героев для плавного проезда;
 *   fx.disableHighlight = true — не рисовать подсветку доступных тайлов во время анимации;
 *   fx.hoverTile = { x, y } — рамка под курсором (UI-хинт);
 *   fx.fog = { width, height, cells, allVisible } — снимок тумана войны (fogViewFor);
 *     без fx.fog (или при allVisible) карта рисуется полностью, как раньше;
 *   fx.particles = [{ x, y, alpha, size, color, shape }] — частицы (уже оценённые);
 *   fx.floaters = [{ x, y, text, alpha, color, size }] — всплывающие тексты ("+100", "+1");
 *   fx.viewOffset = { x, y } — визуальное смещение сцены (тряска).
 *   fx.camera = { x, y } — камера в мировых пикселях (H3); без неё окно стоит в (0,0).
 */
export function renderMap(canvas, state, myPlayerId, fx = {}) {
  if (!canvas || !state) return;
  const ctx = canvas.getContext('2d');
  const tiles = state.map.tiles;
  const anim = fx || {};
  const playerPalettes = playerPaletteMap(state);
  // Ступень G3/H3: рисуем в логических пикселях окна 16×12 тайлов (512×384), а камера
  // сдвигает мир 24×18 (768×576); буфер канвы может быть увеличен под devicePixelRatio.
  const logicalW = VIEW_WIDTH;
  const logicalH = VIEW_HEIGHT;
  const scale = canvasScaleOf(canvas, logicalW);
  const camera = clampCamera(anim.camera, state.map);
  const worldW = state.map.width * TILE;
  const worldH = state.map.height * TILE;

  applyCanvasScale(ctx, scale);
  ctx.clearRect(0, 0, logicalW, logicalH);
  ctx.save();
  ctx.translate(
    -camera.x + (anim.viewOffset ? anim.viewOffset.x || 0 : 0),
    -camera.y + (anim.viewOffset ? anim.viewOffset.y || 0 : 0)
  );

  // 1. Статический фон (кэш offscreen-canvas всей карты в том же масштабе)
  ctx.drawImage(ensureMapBackground(state, playerPalettes, scale), 0, 0, worldW, worldH);

  // 2. Подсветка доступных тайлов — только для своего героя в свой ход
  // (во время анимации перемещения не рисуется, чтобы не мельтешила).
  if (!anim.disableHighlight && state.phase === 'adventure' && myPlayerId && state.currentPlayerId === myPlayerId) {
    const me = state.players.find((p) => p.id === myPlayerId);
    const other = state.players.find((p) => p.id !== myPlayerId);

    if (me && other) {
      ctx.fillStyle = COLORS.highlight;
      for (const tile of tiles) {
        if (!isReachable(me.hero, tile)) continue;
        ctx.fillRect(tile.x * TILE, tile.y * TILE, TILE, TILE);
      }
    }
  }

  // 2b. Ступень F3: туман войны (unseen/explored/visible) поверх кэша фона.
  // Подсветка хода нарисована раньше и на скрытых клетках перекрывается туманом.
  const fog = anim.fog || null;
  drawFogPass(ctx, state, fog);

  // 3. Hover-рамка под курсором (UI-хинт; клиент не передаёт её во время анимации)
  if (anim.hoverTile && Number.isInteger(anim.hoverTile.x) && Number.isInteger(anim.hoverTile.y)) {
    const hx = anim.hoverTile.x * TILE;
    const hy = anim.hoverTile.y * TILE;
    // Ступень D/F3: красная рамка — только для видимой цели боя (герой соперника
    // или монстр). На скрытом туманом тайле остаётся нейтральная белая рамка хода.
    const isAttack =
      Boolean(anim.hoverTile.attack) &&
      fogCellAt(fog, anim.hoverTile.x, anim.hoverTile.y) === FOG_STATE.visible;
    ctx.fillStyle = isAttack ? 'rgba(232, 80, 80, 0.18)' : 'rgba(255, 255, 255, 0.10)';
    ctx.fillRect(hx, hy, TILE, TILE);
    ctx.strokeStyle = isAttack ? 'rgba(255, 120, 120, 0.95)' : 'rgba(255, 255, 255, 0.75)';
    ctx.lineWidth = 2;
    ctx.strokeRect(hx + 1, hy + 1, TILE - 2, TILE - 2);
  }

  // 4. Герои поверх тайлов (во время анимации — в дробных координатах).
  // Свой герой виден всегда; герой соперника — только на видимой клетке
  // (или без тумана / при allVisible в финале партии).
  for (const player of state.players) {
    const pos = (anim.heroPos && anim.heroPos[player.id]) || player.hero.pos;
    const isMine = player.id === myPlayerId;
    if (!isMine && fogCellAt(fog, Math.round(pos.x), Math.round(pos.y)) !== FOG_STATE.visible) {
      continue;
    }
    const cx = pos.x * TILE + TILE / 2;
    const cy = pos.y * TILE + TILE / 2;
    const palette = playerPalettes[player.id];
    drawHero(ctx, cx, cy, palette ? palette.base : COLORS.heroStroke);
  }

  // 5. Частицы (пыль проезда, искры захвата шахты)
  if (anim.particles) drawParticles(ctx, anim.particles);

  // 6. Всплывающие тексты (доход "+100", найм "+1")
  if (Array.isArray(anim.floaters)) {
    for (const floater of anim.floaters) {
      if (!floater) continue;
      const alpha = floater.alpha === undefined ? 1 : Math.max(0, Math.min(1, floater.alpha));
      if (alpha <= 0) continue;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `bold ${floater.size || 12}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
      ctx.strokeText(String(floater.text), floater.x, floater.y);
      ctx.fillStyle = floater.color || COLORS.gold;
      ctx.fillText(String(floater.text), floater.x, floater.y);
      ctx.restore();
    }
  }

  ctx.restore();
}
