// Ступень F, шаг F1: Canvas-рендер панели героя — портрет и миникарта 24×18 (H3).
// Чистый рендер: state только читается и не мутируется; Math.random и время не
// используются, поэтому повторная отрисовка даёт ту же картинку (без мерцания).
// Миникарта display-only: клики обрабатывает client.js (обзор камеры), рендер действий не шлёт.
// Ступень F3: необязательный fx.fog (снимок fogViewFor) скрывает неразведанное
// и детали explored-клеток (монстры, герой соперника); без fx.fog всё как раньше.

import { cellFog, FOG_STATE } from './fog.js';
import { paletteForPlayer, playerPaletteMap } from './player_colors.js';
import { applyCanvasScale, canvasScaleOf } from './canvas_scale.js';
import { MAP_TILE_SIZE, VIEW_WIDTH, VIEW_HEIGHT, clampCamera } from './render_map.js';
import { t } from './i18n.js';

// Ступень G3/H3: логические размеры канв панели героя (атрибуты width/height в index.html
// остаются такими же; буфер может быть увеличен под devicePixelRatio в client.js).
// H3: миникарта 192×144 — пропорции карты 24×18 (клетка ровно 8×8 px).
export const MINIMAP_WIDTH = 192;
export const MINIMAP_HEIGHT = 144;
export const PORTRAIT_SIZE = 96;

const COLORS = {
  bg: '#14180f',
  frame: '#3d4436',
  panel: '#1b241a',
  panelStroke: 'rgba(255, 255, 255, 0.08)',
  placeholder: 'rgba(201, 211, 184, 0.55)',
  grassA: '#4f7340',
  grassB: '#46683a',
  forest: '#23452c',
  forestLight: '#356b3f',
  mine: '#7f8487',
  mineDark: '#5d6266',
  gold: '#ffd866',
  townWall: '#e2d2a8',
  townRoof: '#a23f34',
  monster: '#c8463f',
  monsterDark: '#7c2523',
  // H2: сундук сокровищ на миникарте
  chestWood: '#8a5a2b',
  chestShade: '#5a3a1a',
  // M2: древнее святилище на миникарте
  shrineStone: '#9aa7a8',
  shrineDark: '#566166',
  shrineGlow: '#37d6c8',
  shrineGlowLight: '#d6fff8',
  neutral: '#6b7268',
  white: '#ffffff',
  heroShadow: 'rgba(0, 0, 0, 0.35)',
  helmet: '#e6edf5',
  helmetShade: '#aab7c6',
  crown: '#ffd866',
  crownDark: '#9a7420',
  eye: '#22110e',
  // Ступень F2: оттенки для объёма портрета/деталей; цвета p1/p2 приходят из player_colors.js
  neutralShade: { dark: '#454a43', light: '#a8b0a2' },
  townGate: '#5a3a22',
  townRoofLight: '#c25446',
  trunk: '#5a3d25',
  forestMid: '#2f5a37',
  mineDark2: '#4a4f53',
  goldLight: '#fff3b0',
  bow: '#f0dfb8',
  tooth: '#fff8e7',
  // Ступень F3: туман войны на миникарте (те же цвета, что на большой карте)
  fogUnseen: '#0c110d',
  fogVeil: 'rgba(8, 12, 9, 0.52)',
  fogGrid: 'rgba(255, 255, 255, 0.06)',
  // H3: рамка окна камеры на миникарте
  viewportFill: 'rgba(255, 255, 255, 0.08)',
  viewportStroke: '#ffffff',
};

// Ступень F2: тип первого стека охраны тайла (оба формата: { type } и { stacks }).
function firstGuardType(monster) {
  if (!monster || typeof monster !== 'object') return 'goblin';
  const raw = Array.isArray(monster.stacks) ? monster.stacks : [monster];
  const first = raw.find((s) => s && typeof s.type === 'string' && s.type !== '');
  return first ? first.type : 'goblin';
}

/**
 * Портрет героя (векторный, в стиле героя на карте): круг цвета игрока,
 * шлем с золотой полосой, глаза и корона. Без цвета — прежние blue/red по playerId.
 *
 * @param {HTMLCanvasElement|null} canvas
 * @param {string|null} playerId - "p1" | "p2" | null
 * @param {string|null} [color] - имя цвета из палитры (blue | red | green | gold)
 */
export function renderHeroPortrait(canvas, playerId, color = null) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Ступень G3: логический размер 96×96; буфер может быть увеличен под devicePixelRatio
  const width = PORTRAIT_SIZE;
  const height = PORTRAIT_SIZE;
  const scale = canvasScaleOf(canvas, width);
  const cx = width / 2;
  const cy = height / 2;
  const r = Math.min(width, height) * 0.25; // 24 px для 96×96
  const palette =
    playerId === 'p1' || playerId === 'p2' ? paletteForPlayer(color, playerId) : null;
  const heroColor = palette ? palette.base : COLORS.neutral;
  const shade = palette ? palette.shade : COLORS.neutralShade;

  applyCanvasScale(ctx, scale);
  ctx.clearRect(0, 0, width, height);
  ctx.save();

  // Фон-рамка
  ctx.fillStyle = COLORS.frame;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = COLORS.panel;
  ctx.fillRect(4, 4, width - 8, height - 8);
  ctx.strokeStyle = COLORS.panelStroke;
  ctx.lineWidth = 1;
  ctx.strokeRect(4.5, 4.5, width - 9, height - 9);
  // Лёгкая виньетка сверху и снизу панели (без градиентов)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
  ctx.fillRect(4, 4, width - 8, 9);
  ctx.fillRect(4, height - 13, width - 8, 9);

  // Ступень F2: плюмаж цветом игрока (позади шлема)
  ctx.beginPath();
  ctx.moveTo(cx + 1, cy - r * 0.92);
  ctx.quadraticCurveTo(cx - r * 0.2, cy - r * 1.92, cx - r * 1.38, cy - r * 1.52);
  ctx.quadraticCurveTo(cx - r * 0.72, cy - r * 1.34, cx - r * 0.34, cy - r * 0.84);
  ctx.closePath();
  ctx.fillStyle = heroColor;
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = shade.dark;
  ctx.stroke();

  // Плечи/мантия цветом игрока
  ctx.fillStyle = heroColor;
  ctx.beginPath();
  ctx.ellipse(cx, height - 8, r * 1.32, r * 0.56, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = COLORS.white;
  ctx.stroke();

  // Складки и светлый кант мантии
  ctx.strokeStyle = shade.dark;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.72, height - 12);
  ctx.quadraticCurveTo(cx - r * 0.58, height - 6, cx - r * 0.4, height - 4);
  ctx.moveTo(cx + r * 0.72, height - 12);
  ctx.quadraticCurveTo(cx + r * 0.58, height - 6, cx + r * 0.4, height - 4);
  ctx.stroke();
  ctx.strokeStyle = shade.light;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.16, height - 16);
  ctx.lineTo(cx - r * 0.2, height - 6);
  ctx.moveTo(cx + r * 0.16, height - 16);
  ctx.lineTo(cx + r * 0.2, height - 6);
  ctx.stroke();

  // Брошь-застёжка на груди
  ctx.beginPath();
  ctx.arc(cx, height - 22, 3.4, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.crown;
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = COLORS.crownDark;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, height - 22, 1.3, 0, Math.PI * 2);
  ctx.fillStyle = shade.dark;
  ctx.fill();

  // Тень под головой
  ctx.fillStyle = COLORS.heroShadow;
  ctx.beginPath();
  ctx.ellipse(cx, cy + r * 0.9, r * 0.82, r * 0.22, 0, 0, Math.PI * 2);
  ctx.fill();

  // Круг-голова цветом игрока с белой обводкой
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = heroColor;
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = COLORS.white;
  ctx.stroke();

  // Шлем (верхняя половина круга)
  ctx.beginPath();
  ctx.arc(cx, cy, r, Math.PI, 0);
  ctx.closePath();
  ctx.fillStyle = COLORS.helmet;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.stroke();

  // Ступень F2: объём шлема — тень у кромки и блик-дуга
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.97, Math.PI * 0.08, Math.PI * 0.92);
  ctx.strokeStyle = COLORS.helmetShade;
  ctx.lineWidth = r * 0.12;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.78, Math.PI * 1.1, Math.PI * 1.44);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Блик на шлеме (детерминированный, без градиентов)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.fillRect(cx - r * 0.62, cy - r * 0.74, r * 0.22, r * 0.34);

  // Золотая полоса шлема и наносник (с тенью под полосой)
  ctx.fillStyle = COLORS.crown;
  ctx.fillRect(cx - r, cy - r * 0.14, r * 2, r * 0.26);
  ctx.fillStyle = COLORS.crownDark;
  ctx.fillRect(cx - r, cy + r * 0.06, r * 2, r * 0.06);
  ctx.fillStyle = COLORS.helmetShade;
  ctx.fillRect(cx - r * 0.12, cy - r * 0.14, r * 0.24, r * 0.58);

  // Нащёчники и блик на левом
  ctx.fillStyle = COLORS.helmetShade;
  ctx.fillRect(cx - r * 0.9, cy - r * 0.04, r * 0.22, r * 0.56);
  ctx.fillRect(cx + r * 0.68, cy - r * 0.04, r * 0.22, r * 0.56);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
  ctx.fillRect(cx - r * 0.88, cy, r * 0.06, r * 0.44);

  // Глаза под шлемом
  ctx.fillStyle = COLORS.eye;
  ctx.fillRect(cx - r * 0.46, cy + r * 0.32, r * 0.2, r * 0.2);
  ctx.fillRect(cx + r * 0.26, cy + r * 0.32, r * 0.2, r * 0.2);
  // Блики в глазах
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.fillRect(cx - r * 0.44, cy + r * 0.33, r * 0.07, r * 0.07);
  ctx.fillRect(cx + r * 0.28, cy + r * 0.33, r * 0.07, r * 0.07);

  // Золотая корона-гребень сверху
  const k = r / 8.5;
  ctx.beginPath();
  ctx.moveTo(cx - 5 * k, cy - 7 * k);
  ctx.lineTo(cx - 5 * k, cy - 12 * k);
  ctx.lineTo(cx - 2.5 * k, cy - 9.5 * k);
  ctx.lineTo(cx, cy - 13 * k);
  ctx.lineTo(cx + 2.5 * k, cy - 9.5 * k);
  ctx.lineTo(cx + 5 * k, cy - 12 * k);
  ctx.lineTo(cx + 5 * k, cy - 7 * k);
  ctx.closePath();
  ctx.fillStyle = COLORS.crown;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = COLORS.crownDark;
  ctx.stroke();
  // Грани короны и самоцвет по центру
  ctx.strokeStyle = COLORS.crownDark;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx - 2.5 * k, cy - 9.5 * k);
  ctx.lineTo(cx - 2.5 * k, cy - 7 * k);
  ctx.moveTo(cx + 2.5 * k, cy - 9.5 * k);
  ctx.lineTo(cx + 2.5 * k, cy - 7 * k);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx, cy - 10.2 * k);
  ctx.lineTo(cx + 1.5 * k, cy - 8.6 * k);
  ctx.lineTo(cx, cy - 7 * k);
  ctx.lineTo(cx - 1.5 * k, cy - 8.6 * k);
  ctx.closePath();
  ctx.fillStyle = shade.light;
  ctx.fill();
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = COLORS.crownDark;
  ctx.stroke();

  ctx.restore();
}

// H3: рамка видимой области камеры (16×12 тайлов) поверх миникарты.
// camera — мировые пиксели; без camera рамка не рисуется (обратная совместимость).
function drawCameraFrame(ctx, camera, map, width, height) {
  if (!camera || !Number.isFinite(camera.x) || !Number.isFinite(camera.y)) return;
  const cam = clampCamera(camera, map);
  const worldW = map.width * MAP_TILE_SIZE;
  const worldH = map.height * MAP_TILE_SIZE;
  const fw = (VIEW_WIDTH / worldW) * width;
  const fh = (VIEW_HEIGHT / worldH) * height;
  const fx = (cam.x / worldW) * width;
  const fy = (cam.y / worldH) * height;
  ctx.fillStyle = COLORS.viewportFill;
  ctx.fillRect(fx, fy, fw, fh);
  ctx.strokeStyle = COLORS.viewportStroke;
  ctx.lineWidth = 2;
  ctx.strokeRect(fx + 1, fy + 1, fw - 2, fh - 2);
}

function drawMinimapPlaceholder(ctx, width, height) {
  ctx.save();
  ctx.fillStyle = COLORS.placeholder;
  ctx.font = 'bold 11px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(t('turn.waiting'), width / 2, height / 2);
  ctx.restore();
}

/**
 * Миникарта 24×18 (192×144, масштабируется под размеры карты из state).
 *
 * @param {HTMLCanvasElement|null} canvas
 * @param {object|null} state - GameState с сервера (только чтение)
 * @param {string|null} myPlayerId - "p1" | "p2" | null
 * @param {object} [fx] - необязательные параметры:
 *   fx.heroPos = { p1: {x, y}, p2: {x, y} } — дробные позиции героев (синхронно с картой);
 *   fx.fog = { width, height, cells, allVisible } — снимок тумана войны (fogViewFor);
 *     без fx.fog (или при allVisible) миникарта рисуется полностью, как раньше.
 *   fx.camera = { x, y } — камера окна в мировых пикселях (H3); рамка 16×12 тайлов.
 */
export function renderMinimap(canvas, state, myPlayerId, fx = {}) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Ступень G3: логический размер 160×120; буфер может быть увеличен под devicePixelRatio
  const width = MINIMAP_WIDTH;
  const height = MINIMAP_HEIGHT;
  const scale = canvasScaleOf(canvas, width);
  applyCanvasScale(ctx, scale);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, width, height);

  const map = state && state.map;
  if (!map || !Array.isArray(map.tiles) || !map.width || !map.height) {
    drawMinimapPlaceholder(ctx, width, height);
    return;
  }

  const anim = fx || {};
  const playerPalettes = playerPaletteMap(state);
  const heroPos = anim.heroPos && typeof anim.heroPos === 'object' ? anim.heroPos : null;
  // Ступень F3: при allVisible (gameOver) туман не рисуется вовсе — кадр как без fog.
  const fog = anim.fog && !anim.fog.allVisible ? anim.fog : null;
  const tw = width / map.width;
  const th = height / map.height;

  ctx.save();

  // 1. Тайлы: трава/лес/шахта/город/монстр (с учётом тумана)
  for (const tile of map.tiles) {
    if (!tile || !Number.isFinite(tile.x) || !Number.isFinite(tile.y)) continue;
    const px = tile.x * tw;
    const py = tile.y * th;
    const cell = fog ? cellFog(fog, tile.x, tile.y) : FOG_STATE.visible;

    // Неразведанная клетка: только тьма, без ландшафта/объектов/монстров.
    if (cell === FOG_STATE.unseen) {
      ctx.fillStyle = COLORS.fogUnseen;
      ctx.fillRect(px, py, tw, th);
      ctx.strokeStyle = COLORS.fogGrid;
      ctx.lineWidth = 1;
      ctx.strokeRect(px + 0.5, py + 0.5, tw - 1, th - 1);
      continue;
    }

    if (tile.terrain === 'forest') {
      ctx.fillStyle = COLORS.forest;
      ctx.fillRect(px, py, tw, th);
      // Ступень F2: двухъярусная ёлка со стволом
      ctx.fillStyle = COLORS.trunk;
      ctx.fillRect(px + tw * 0.44, py + th * 0.82, tw * 0.12, th * 0.14);
      ctx.fillStyle = COLORS.forestMid;
      ctx.beginPath();
      ctx.moveTo(px + tw * 0.5, py + th * 0.32);
      ctx.lineTo(px + tw * 0.86, py + th * 0.86);
      ctx.lineTo(px + tw * 0.14, py + th * 0.86);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = COLORS.forestLight;
      ctx.beginPath();
      ctx.moveTo(px + tw * 0.5, py + th * 0.12);
      ctx.lineTo(px + tw * 0.78, py + th * 0.56);
      ctx.lineTo(px + tw * 0.22, py + th * 0.56);
      ctx.closePath();
      ctx.fill();
      if (cell === FOG_STATE.explored) {
        ctx.fillStyle = COLORS.fogVeil;
        ctx.fillRect(px, py, tw, th);
      }
      continue;
    }

    // Трава — детерминированная шахматка из двух близких оттенков
    ctx.fillStyle = (tile.x + tile.y) % 2 === 0 ? COLORS.grassA : COLORS.grassB;
    ctx.fillRect(px, py, tw, th);

    if (tile.object === 'mine') {
      ctx.fillStyle = COLORS.mine;
      ctx.fillRect(px, py, tw, th);
      ctx.strokeStyle = COLORS.mineDark;
      ctx.lineWidth = 1;
      ctx.strokeRect(px + 0.5, py + 0.5, tw - 1, th - 1);
      // Ступень F2: скала со штольней (тёмный вход) и золотой слиток
      ctx.fillStyle = COLORS.mineDark2;
      ctx.beginPath();
      ctx.moveTo(px + tw * 0.22, py + th * 0.74);
      ctx.lineTo(px + tw * 0.22, py + th * 0.46);
      ctx.lineTo(px + tw * 0.5, py + th * 0.26);
      ctx.lineTo(px + tw * 0.78, py + th * 0.46);
      ctx.lineTo(px + tw * 0.78, py + th * 0.74);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = COLORS.mineDark;
      ctx.fillRect(px + tw * 0.38, py + th * 0.48, tw * 0.24, th * 0.28);
      ctx.fillStyle = COLORS.gold;
      ctx.fillRect(px + tw * 0.5 - 1.5, py + th * 0.5 - 1.5, 3, 3);
      ctx.fillStyle = COLORS.goldLight;
      ctx.fillRect(px + tw * 0.5 - 1, py + th * 0.5 - 1, 1.4, 1.2);
      // Полоска владельца у правого края тайла
      const ownerPalette = tile.owner && playerPalettes[tile.owner];
      const ownerColor = ownerPalette ? ownerPalette.base : null;
      if (ownerColor) {
        ctx.fillStyle = ownerColor;
        ctx.fillRect(px + tw - 3, py, 3, th);
      }
      if (cell === FOG_STATE.explored) {
        ctx.fillStyle = COLORS.fogVeil;
        ctx.fillRect(px, py, tw, th);
        // Шахта и её владелец остаются читаемыми в разведанной клетке.
        if (ownerColor) {
          ctx.fillStyle = ownerColor;
          ctx.fillRect(px + tw - 3, py, 3, th);
        }
      }
      continue;
    }

    if (tile.object === 'chest') {
      // H2: сундук сокровищ — коричневый короб, золотая крышка и замок
      ctx.fillStyle = COLORS.chestWood;
      ctx.fillRect(px + tw * 0.22, py + th * 0.38, tw * 0.56, th * 0.4);
      ctx.fillStyle = COLORS.chestShade;
      ctx.fillRect(px + tw * 0.22, py + th * 0.62, tw * 0.56, th * 0.16);
      ctx.fillStyle = COLORS.gold;
      ctx.fillRect(px + tw * 0.22, py + th * 0.34, tw * 0.56, th * 0.1);
      ctx.fillStyle = COLORS.goldLight;
      ctx.fillRect(px + tw * 0.46, py + th * 0.48, tw * 0.08, th * 0.12);
      if (cell === FOG_STATE.explored) {
        ctx.fillStyle = COLORS.fogVeil;
        ctx.fillRect(px, py, tw, th);
      }
      continue;
    }

    if (tile.object === 'shrine') {
      // M2: каменная арка с бирюзовой руной; в explored — под вуалью, в unseen не попадает
      const sx = px + tw * 0.22;
      const sy = py + th * 0.3;
      ctx.fillStyle = COLORS.shrineStone;
      ctx.fillRect(sx, sy + th * 0.22, tw * 0.12, th * 0.48);
      ctx.fillRect(px + tw * 0.66, sy + th * 0.22, tw * 0.12, th * 0.48);
      ctx.beginPath();
      ctx.moveTo(sx, sy + th * 0.24);
      ctx.lineTo(px + tw * 0.5, sy);
      ctx.lineTo(px + tw * 0.78, sy + th * 0.24);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = COLORS.shrineDark;
      ctx.fillRect(px + tw * 0.26, py + th * 0.78, tw * 0.48, th * 0.1);
      ctx.fillStyle = COLORS.shrineGlow;
      ctx.beginPath();
      ctx.arc(px + tw * 0.5, py + th * 0.56, tw * 0.13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = COLORS.shrineGlowLight;
      ctx.fillRect(px + tw * 0.47, py + th * 0.45, tw * 0.06, th * 0.22);
      if (cell === FOG_STATE.explored) {
        ctx.fillStyle = COLORS.fogVeil;
        ctx.fillRect(px, py, tw, th);
      }
      continue;
    }

    if (tile.object === 'town') {
      // Ступень F2: замок — зубчатые стены, ворота, крыша-башня с бликом и флажком
      ctx.fillStyle = COLORS.townWall;
      ctx.fillRect(px + tw * 0.2, py + th * 0.46, tw * 0.6, th * 0.4);
      ctx.fillRect(px + tw * 0.2, py + th * 0.36, tw * 0.14, th * 0.12);
      ctx.fillRect(px + tw * 0.43, py + th * 0.36, tw * 0.14, th * 0.12);
      ctx.fillRect(px + tw * 0.66, py + th * 0.36, tw * 0.14, th * 0.12);
      ctx.fillStyle = COLORS.townGate;
      ctx.fillRect(px + tw * 0.42, py + th * 0.6, tw * 0.16, th * 0.26);
      ctx.fillStyle = COLORS.townRoof;
      ctx.beginPath();
      ctx.moveTo(px + tw * 0.5, py + th * 0.1);
      ctx.lineTo(px + tw * 0.86, py + th * 0.44);
      ctx.lineTo(px + tw * 0.14, py + th * 0.44);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = COLORS.townRoofLight;
      ctx.beginPath();
      ctx.moveTo(px + tw * 0.5, py + th * 0.18);
      ctx.lineTo(px + tw * 0.34, py + th * 0.4);
      ctx.lineTo(px + tw * 0.5, py + th * 0.4);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = COLORS.trunk;
      ctx.fillRect(px + tw * 0.47, py + th * 0.02, tw * 0.06, th * 0.16);
      ctx.fillStyle = COLORS.gold;
      ctx.beginPath();
      ctx.moveTo(px + tw * 0.53, py + th * 0.04);
      ctx.lineTo(px + tw * 0.82, py + th * 0.1);
      ctx.lineTo(px + tw * 0.53, py + th * 0.18);
      ctx.closePath();
      ctx.fill();
      if (cell === FOG_STATE.explored) {
        ctx.fillStyle = COLORS.fogVeil;
        ctx.fillRect(px, py, tw, th);
      }
      continue;
    }

    if (tile.object === 'monster' && cell !== FOG_STATE.explored) {
      // Ступень F2: страж — красная голова с тёмной окантовкой; тип по первому стеку.
      const guardType = firstGuardType(tile.monster);
      const mx = px + tw * 0.5;
      const my = py + th * 0.5;
      ctx.fillStyle = COLORS.monsterDark;
      ctx.beginPath();
      ctx.arc(mx, my, tw * 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = COLORS.monster;
      ctx.beginPath();
      ctx.arc(mx, my, tw * 0.22, 0, Math.PI * 2);
      ctx.fill();

      if (guardType === 'archer') {
        // Стрелок-страж: капюшон и лук
        ctx.fillStyle = COLORS.monsterDark;
        ctx.beginPath();
        ctx.moveTo(mx, my - th * 0.42);
        ctx.lineTo(mx + tw * 0.3, my + th * 0.14);
        ctx.lineTo(mx - tw * 0.3, my + th * 0.14);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = COLORS.bow;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(mx + tw * 0.04, my + th * 0.04, tw * 0.28, -Math.PI * 0.42, Math.PI * 0.42);
        ctx.stroke();
        ctx.strokeStyle = COLORS.white;
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(
          mx + tw * 0.04 + tw * 0.28 * Math.cos(-Math.PI * 0.42),
          my + th * 0.04 + tw * 0.28 * Math.sin(-Math.PI * 0.42)
        );
        ctx.lineTo(
          mx + tw * 0.04 + tw * 0.28 * Math.cos(Math.PI * 0.42),
          my + th * 0.04 + tw * 0.28 * Math.sin(Math.PI * 0.42)
        );
        ctx.stroke();
      } else {
        // Гоблин-страж: уши и клыки
        ctx.fillStyle = COLORS.monster;
        ctx.beginPath();
        ctx.moveTo(mx - tw * 0.2, my - th * 0.1);
        ctx.lineTo(mx - tw * 0.48, my - th * 0.34);
        ctx.lineTo(mx - tw * 0.26, my + th * 0.08);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(mx + tw * 0.2, my - th * 0.1);
        ctx.lineTo(mx + tw * 0.48, my - th * 0.34);
        ctx.lineTo(mx + tw * 0.26, my + th * 0.08);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = COLORS.tooth;
        ctx.beginPath();
        ctx.moveTo(mx - tw * 0.16, my + th * 0.14);
        ctx.lineTo(mx - tw * 0.08, my + th * 0.36);
        ctx.lineTo(mx, my + th * 0.14);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(mx + tw * 0.04, my + th * 0.14);
        ctx.lineTo(mx + tw * 0.12, my + th * 0.36);
        ctx.lineTo(mx + tw * 0.2, my + th * 0.14);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Разведанная клетка без раннего continue (трава/монстр): вуаль поверх.
    // Монстр в explored не рисуется вовсе (условие выше), поэтому скрыт.
    if (cell === FOG_STATE.explored) {
      ctx.fillStyle = COLORS.fogVeil;
      ctx.fillRect(px, py, tw, th);
    }
  }

  // 2. Герои: сначала соперник(и), затем свой — поверх.
  // Ступень F3: герой соперника рисуется только на видимой клетке (или без тумана /
  // при allVisible в финале партии); свой герой виден всегда.
  const players = Array.isArray(state.players) ? state.players.filter((p) => p && p.hero) : [];
  const ordered = players.slice().sort((a, b) => {
    const am = a.id === myPlayerId ? 1 : 0;
    const bm = b.id === myPlayerId ? 1 : 0;
    return am - bm;
  });

  for (const player of ordered) {
    const animated = heroPos && heroPos[player.id];
    const pos = animated && Number.isFinite(animated.x) && Number.isFinite(animated.y)
      ? animated
      : player.hero.pos;
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) continue;

    const mx = (pos.x + 0.5) * tw;
    const my = (pos.y + 0.5) * th;
    const isMine = player.id === myPlayerId;
    if (!isMine && fog) {
      const tx = Math.round(pos.x);
      const ty = Math.round(pos.y);
      if (cellFog(fog, tx, ty) !== FOG_STATE.visible) continue;
    }

    // тень
    ctx.fillStyle = COLORS.heroShadow;
    ctx.beginPath();
    ctx.arc(mx, my + 1.5, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // дополнительное кольцо у своего героя
    if (isMine) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(mx, my, 5.6, 0, Math.PI * 2);
      ctx.stroke();
    }

    // круг цвета игрока с белой обводкой
    const heroPalette = playerPalettes[player.id];
    ctx.fillStyle = heroPalette ? heroPalette.base : COLORS.neutral;
    ctx.beginPath();
    ctx.arc(mx, my, 3.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = COLORS.white;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Ступень F2: маленькая золотая корона-маркер героя поверх круга
    ctx.beginPath();
    ctx.moveTo(mx - 2.6, my - 3.4);
    ctx.lineTo(mx - 2.6, my - 5.8);
    ctx.lineTo(mx - 1, my - 4.5);
    ctx.lineTo(mx, my - 6.3);
    ctx.lineTo(mx + 1, my - 4.5);
    ctx.lineTo(mx + 2.6, my - 5.8);
    ctx.lineTo(mx + 2.6, my - 3.4);
    ctx.closePath();
    ctx.fillStyle = COLORS.crown;
    ctx.fill();
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = COLORS.crownDark;
    ctx.stroke();
  }

  // H3: рамка текущего окна камеры — поверх тайлов, тумана и маркеров героев.
  drawCameraFrame(ctx, anim.camera, map, width, height);

  ctx.restore();
}
