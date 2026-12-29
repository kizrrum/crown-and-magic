// Отрисовка боя на Canvas 2D: сетка 8×6, клетка 64×64 (canvas 512×384).
// Чистый рендер: battle только читается, ничего не мутируется и на сервер не отправляется.
// Текстура клеток детерминированная (хеш от координат), Math.random не используется.
// Ступень C: статическая сетка кэшируется в offscreen-canvas; юниты, hover, частицы,
// баннер раунда и тряска рисуются каждый кадр поверх кэша.
// Ступень F, F2: детализированные спрайты юнитов и idle-поза — в public/unit_art.js;
// время для idle приходит снаружи через fx.timeMs (по умолчанию 0 — статичный кадр),
// поэтому рендер остаётся детерминированным и не обращается к часам.

import { drawParticles } from './fx.js';
import { drawUnitSprite } from './unit_art.js';
import { paletteForPlayer } from './player_colors.js';
import { effectiveAttackRange, isBlockedInMelee } from './battle_plan.js';
import { applyCanvasScale, bufferSize, canvasScaleOf } from './canvas_scale.js';
import { barColor, stackBar } from './hp_view.js';

const CELL = 64;
// Ступень D: дальность хода и атаки — из статов юнита (unit.moveRange / unit.range);
// фолбэки — для боёв из старых снапшотов.
const DEFAULT_MOVE_RANGE = 3;

function moveRangeOf(unit) {
  return Number.isInteger(unit.moveRange) ? unit.moveRange : DEFAULT_MOVE_RANGE;
}

// Ступень G2: действующая дальность атаки считается в battle_plan.js
// (effectiveAttackRange: заблокированный в ближнем бою стрелок бьёт только вплотную).

const COLORS = {
  cellA: '#4b6b3b',
  cellB: '#436136',
  cellLight: 'rgba(200, 230, 150, 0.22)',
  cellDark: 'rgba(20, 45, 20, 0.20)',
  grid: 'rgba(0, 0, 0, 0.22)',
  neutral: '#8a4a8a',
  unitRim: 'rgba(15, 20, 12, 0.55)',
  unitShade: 'rgba(255, 255, 255, 0.16)',
  unitShadow: 'rgba(0, 0, 0, 0.28)',
  currentStroke: '#ffffff',
  currentCell: 'rgba(255, 246, 190, 0.14)',
  currentCellStroke: 'rgba(255, 255, 255, 0.55)',
  spearShaft: '#d8b07a',
  spearTip: '#e8eef4',
  spearTipRim: '#4a4a4a',
  ear: '#7a3f7a',
  earRim: '#3e1e3e',
  tooth: '#fff8e7',
  toothRim: '#3e1e3e',
  text: '#ffffff',
  textStroke: '#14180f',
  countPill: 'rgba(20, 24, 15, 0.88)',
  // Ступень G3: полоска HP стека под плашкой числа существ
  hpBack: 'rgba(20, 24, 15, 0.8)',
  hpStroke: 'rgba(10, 12, 8, 0.9)',
  floatDamage: '#ff8a70',
  reachable: 'rgba(255, 255, 255, 0.15)',
  attackTarget: '#e05050',
  // Ступень E5: подсветка целей выбранного заклинания (fireball — враги, heal — союзники)
  spellEnemy: 'rgba(255, 154, 60, 0.95)',
  spellEnemyFill: 'rgba(255, 154, 60, 0.16)',
  spellAlly: 'rgba(120, 232, 138, 0.95)',
  spellAllyFill: 'rgba(120, 232, 138, 0.16)',
  // M3: «Молния» — синие цели/разряд, «Ускорение» — золотистые
  spellLightning: 'rgba(110, 190, 255, 0.95)',
  spellLightningFill: 'rgba(110, 190, 255, 0.16)',
  spellHaste: 'rgba(255, 214, 102, 0.95)',
  spellHasteFill: 'rgba(255, 214, 102, 0.16)',
  hoverAlly: 'rgba(120, 232, 138, 0.9)',
  hoverAllyFill: 'rgba(120, 232, 138, 0.16)',
  bowWood: '#c58a4a',
  bowString: '#f2ecd8',
  arrowShaft: '#e8dcc0',
  arrowTip: '#e8eef4',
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

function unitColor(owner, color) {
  if (owner === 'p1' || owner === 'p2') return paletteForPlayer(color, owner).base;
  return COLORS.neutral;
}

// Травинки/точки на клетке, как трава на карте (детерминированно).
function drawCellTexture(ctx, px, py, x, y) {
  for (let i = 0; i < 8; i++) {
    const salt = i * 4;
    const gx = px + 3 + Math.floor(hash2(x, y, salt + 1) * (CELL - 7));
    const gy = py + 3 + Math.floor(hash2(x, y, salt + 2) * (CELL - 7));
    const light = hash2(x, y, salt + 3) > 0.5;
    const vertical = hash2(x, y, salt + 4) > 0.5;

    ctx.fillStyle = light ? COLORS.cellLight : COLORS.cellDark;
    if (vertical) {
      ctx.fillRect(gx, gy, 1, 3);
    } else {
      ctx.fillRect(gx, gy, 2, 1);
    }
  }
}

// Ступень F2: число существ — тёмная скруглённая плашка внизу клетки (под ногами),
// чтобы не закрывать доспехи; рамка плашки — цветом владельца.
function drawHitPoints(ctx, count, cx, cy, owner, color) {
  const text = String(count);
  ctx.save();
  ctx.font = 'bold 12px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let textWidth = text.length * 7;
  if (typeof ctx.measureText === 'function') {
    const measured = ctx.measureText(text);
    if (measured && Number.isFinite(measured.width)) textWidth = measured.width;
  }
  const pillW = Math.max(18, Math.round(textWidth) + 11);
  const pillH = 14;
  const pillX = cx - pillW / 2;
  const pillY = cy + CELL / 2 - pillH - 2;
  const r = 4;

  ctx.beginPath();
  ctx.moveTo(pillX + r, pillY);
  ctx.lineTo(pillX + pillW - r, pillY);
  ctx.quadraticCurveTo(pillX + pillW, pillY, pillX + pillW, pillY + r);
  ctx.lineTo(pillX + pillW, pillY + pillH - r);
  ctx.quadraticCurveTo(pillX + pillW, pillY + pillH, pillX + pillW - r, pillY + pillH);
  ctx.lineTo(pillX + r, pillY + pillH);
  ctx.quadraticCurveTo(pillX, pillY + pillH, pillX, pillY + pillH - r);
  ctx.lineTo(pillX, pillY + r);
  ctx.quadraticCurveTo(pillX, pillY, pillX + r, pillY);
  ctx.closePath();
  ctx.fillStyle = COLORS.countPill;
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = unitColor(owner, color);
  ctx.stroke();
  ctx.fillStyle = COLORS.text;
  ctx.fillText(text, cx, pillY + pillH / 2 + 0.5);
  ctx.restore();
}

// Ступень G3: полоска HP стека — сразу над плашкой числа существ (ширина 40, высота 4).
// Длина заливки — доля HP стека от максимума ((count−1)·hp + topHp) / (initialCount·hp),
// цвет — по порогам из hp_view.js; при 0 HP заливки нет. Детерминированно, без времени.
function drawStackHpBar(ctx, unit, cx, cy) {
  const bar = stackBar(unit);
  if (!(bar.max > 0)) return;
  const barW = 40;
  const barH = 4;
  const x = cx - barW / 2;
  const y = cy + CELL / 2 - 14 - 2 - barH - 2; // над плашкой (pillH 14, отступ 2)
  ctx.save();
  ctx.fillStyle = COLORS.hpBack;
  ctx.fillRect(x, y, barW, barH);
  const fillW = bar.ratio > 0 ? Math.max(1, Math.round(barW * bar.ratio)) : 0;
  if (fillW > 0) {
    ctx.fillStyle = barColor(bar.ratio);
    ctx.fillRect(x, y, fillW, barH);
  }
  ctx.lineWidth = 1;
  ctx.strokeStyle = COLORS.hpStroke;
  ctx.strokeRect(x + 0.5, y + 0.5, barW - 1, barH - 1);
  ctx.restore();
}

// Ступень G2: тактические маркеры в углах клетки (детерминированно, без времени и Math.random):
//   «Оборона» — синий щит (+2 к защите до начала следующего хода отряда);
//   заблокированный стрелок — тёмный кружок с красной перечёркивающей чертой (ближний бой).
function drawDefendBadge(ctx, cx, cy) {
  const x = cx - CELL / 2 + 10;
  const y = cy - CELL / 2 + 10;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x, y - 6);
  ctx.lineTo(x + 5.5, y - 3.5);
  ctx.lineTo(x + 5.5, y + 1.5);
  ctx.lineTo(x, y + 6.5);
  ctx.lineTo(x - 5.5, y + 1.5);
  ctx.lineTo(x - 5.5, y - 3.5);
  ctx.closePath();
  ctx.fillStyle = '#7ab0f0';
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = '#101a26';
  ctx.stroke();
  ctx.restore();
}

function drawMeleeBlockBadge(ctx, cx, cy) {
  const x = cx + CELL / 2 - 10;
  const y = cy - CELL / 2 + 10;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, 6.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(20, 24, 15, 0.85)';
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = '#ff9a3c';
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - 3.5, y + 3.5);
  ctx.lineTo(x + 3.5, y - 3.5);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#ff5a4a';
  ctx.stroke();
  ctx.restore();
}

// --- Ступень C: кэш статической сетки боя ---
let bgCache = null; // { key: string, canvas: HTMLCanvasElement }

function drawBattleStatic(ctx, battle) {
  const width = battle.grid.width;
  const height = battle.grid.height;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x * CELL;
      const py = y * CELL;
      ctx.fillStyle = (x + y) % 2 === 0 ? COLORS.cellA : COLORS.cellB;
      ctx.fillRect(px, py, CELL, CELL);
      drawCellTexture(ctx, px, py, x, y);

      ctx.strokeStyle = COLORS.grid;
      ctx.lineWidth = 1;
      ctx.strokeRect(px + 0.5, py + 0.5, CELL - 1, CELL - 1);
    }
  }
}

function ensureBattleBackground(battle, scale = 1) {
  const logicalW = battle.grid.width * CELL;
  const logicalH = battle.grid.height * CELL;
  // Ступень G3: кэш сетки — в том же масштабе, что и канва (logical × scale).
  const width = bufferSize(logicalW, scale);
  const height = Math.max(1, Math.round((width * logicalH) / logicalW));
  const key = `${battle.grid.width}x${battle.grid.height}@${scale}`;
  if (bgCache && bgCache.key === key && bgCache.canvas.width === width && bgCache.canvas.height === height) {
    return bgCache.canvas;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const bgCtx = canvas.getContext('2d');
  applyCanvasScale(bgCtx, scale);
  drawBattleStatic(bgCtx, battle);
  bgCache = { key, canvas };
  return canvas;
}

/**
 * Полная перерисовка боя.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {object} battle - BattleState с сервера (только чтение)
 * @param {string} myPlayerId - "p1" | "p2" | null
 * @param {object} [fx] - необязательные параметры анимации/эффектов:
 *   fx.unitPos = { [unitId]: {x, y} } — дробные позиции юнитов для плавного перемещения;
 *   fx.offsets = { [unitId]: {dx, dy} } — пиксельное смещение (выпад при атаке);
 *   fx.floaters = [{ x, y, text, alpha, color?, size? }] — всплывающий текст урона;
 *   fx.flashes = [{ x, y, radius, alpha }] — золотые вспышки Удачи (ступень M1);
 *   fx.hideHints = true — не рисовать подсветку доступных клеток и врагов во время анимации;
 *   fx.hoverTile = { x, y, attack?, ally? } — клетка под курсором (UI-хинт; ally — цель лечения);
 *   fx.spellTargets = { kind: 'enemy'|'ally', ids: [unitId] } — цели выбранного заклинания (ступень E5);
 *   fx.particles = [{ x, y, alpha, size, color, shape }] — частицы (уже оценённые);
 *   fx.projectiles = [{ fromX, fromY, toX, toY, progress, kind }] — снаряды (arrow | spell), ступень D;
 *   fx.banner = { text, alpha } — баннер по центру (например, «Раунд N»);
 *   fx.viewOffset = { x, y } — визуальное смещение сцены (тряска);
 *   fx.timeMs — время для лёгкой idle-анимации юнитов (ступень F2); по умолчанию 0 (статичный кадр);
 *   fx.playerColors = { p1?: blue|red|green|gold, p2?: ... } — цвета игроков из state (шаг G1.2);
 *     без карты или при невалидном значении — фолбэк blue/red.
 */
export function renderBattle(canvas, battle, myPlayerId, fx = {}) {
  if (!canvas || !battle) return;

  const ctx = canvas.getContext('2d');
  const width = battle.grid.width;
  const height = battle.grid.height;
  const anim = fx || {};
  const timeMs = Number.isFinite(anim.timeMs) ? anim.timeMs : 0;
  const playerColors = anim.playerColors && typeof anim.playerColors === 'object' ? anim.playerColors : {};
  // Ступень G3: рисуем в логических пикселях (8×6 клеток по 64 px), буфер канвы может быть
  // увеличен под devicePixelRatio/растяжение CSS — масштаб берём из буфера.
  const logicalW = width * CELL;
  const logicalH = height * CELL;
  const scale = canvasScaleOf(canvas, logicalW);

  applyCanvasScale(ctx, scale);
  ctx.clearRect(0, 0, logicalW, logicalH);
  ctx.save();
  if (anim.viewOffset) ctx.translate(anim.viewOffset.x || 0, anim.viewOffset.y || 0);

  // 1. Статическая сетка (кэш offscreen-canvas в том же масштабе)
  ctx.drawImage(ensureBattleBackground(battle, scale), 0, 0, logicalW, logicalH);

  const current = battle.units.find((u) => u.id === battle.currentUnitId) || null;

  // 2. «Плашка» под текущим юнитом (лёгкая подсветка клетки)
  if (current) {
    const curPos = (anim.unitPos && anim.unitPos[current.id]) || current.pos;
    const px = curPos.x * CELL;
    const py = curPos.y * CELL;
    ctx.fillStyle = COLORS.currentCell;
    ctx.fillRect(px + 2, py + 2, CELL - 4, CELL - 4);
    ctx.strokeStyle = COLORS.currentCellStroke;
    ctx.lineWidth = 2;
    ctx.strokeRect(px + 3, py + 3, CELL - 6, CELL - 6);
  }

  // 3. Подсказки — только если сейчас ход юнита моего игрока.
  // Ступень E5: в режиме заклинания вместо хода/атаки подсвечиваются его цели.
  const myTurnHints = !anim.hideHints && current && myPlayerId && current.owner === myPlayerId;
  const spellTargets = anim.spellTargets && Array.isArray(anim.spellTargets.ids) ? anim.spellTargets : null;

  if (myTurnHints && spellTargets) {
    const ally = spellTargets.kind === 'ally';
    const ids = new Set(spellTargets.ids);
    let fillStyle = ally ? COLORS.spellAllyFill : COLORS.spellEnemyFill;
    let strokeStyle = ally ? COLORS.spellAlly : COLORS.spellEnemy;
    // M3: у заклинаний 2-го круга свои цвета подсветки целей
    if (spellTargets.spell === 'lightning') {
      fillStyle = COLORS.spellLightningFill;
      strokeStyle = COLORS.spellLightning;
    } else if (spellTargets.spell === 'haste') {
      fillStyle = COLORS.spellHasteFill;
      strokeStyle = COLORS.spellHaste;
    }
    ctx.fillStyle = fillStyle;
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = 3;
    for (const unit of battle.units) {
      if (!ids.has(unit.id)) continue;
      const px = unit.pos.x * CELL;
      const py = unit.pos.y * CELL;
      ctx.fillRect(px + 2, py + 2, CELL - 4, CELL - 4);
      ctx.strokeRect(px + 2.5, py + 2.5, CELL - 5, CELL - 5);
    }
  } else if (myTurnHints) {
    const occupied = new Set(battle.units.map((u) => `${u.pos.x},${u.pos.y}`));

    // достижимые пустые клетки (манхэттен <= 3)
    ctx.fillStyle = COLORS.reachable;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (occupied.has(`${x},${y}`)) continue;
        if (manhattan(current.pos, { x, y }) > moveRangeOf(current)) continue;
        ctx.fillRect(x * CELL, y * CELL, CELL, CELL);
      }
    }

    // враги в радиусе атаки (range юнита; у стрелка — 3) — красная рамка;
    // ступень G2: заблокированный в ближнем бою стрелок может бить только вплотную
    const attackRange = effectiveAttackRange(current, battle.units);
    ctx.strokeStyle = COLORS.attackTarget;
    ctx.lineWidth = 3;
    for (const unit of battle.units) {
      if (unit.owner === current.owner) continue;
      if (manhattan(current.pos, unit.pos) > attackRange) continue;
      ctx.strokeRect(unit.pos.x * CELL + 2.5, unit.pos.y * CELL + 2.5, CELL - 5, CELL - 5);
    }
  }

  // 3b. Hover-клетка под курсором (UI-хинт): красная — враг, зелёная — свой (heal), белая — ход
  if (anim.hoverTile && Number.isInteger(anim.hoverTile.x) && Number.isInteger(anim.hoverTile.y)) {
    const hx = anim.hoverTile.x * CELL;
    const hy = anim.hoverTile.y * CELL;
    const isAttack = Boolean(anim.hoverTile.attack);
    const isAlly = Boolean(anim.hoverTile.ally);
    ctx.fillStyle = isAttack
      ? 'rgba(232, 80, 80, 0.16)'
      : isAlly
        ? COLORS.hoverAllyFill
        : 'rgba(255, 255, 255, 0.10)';
    ctx.fillRect(hx + 2, hy + 2, CELL - 4, CELL - 4);
    ctx.strokeStyle = isAttack
      ? 'rgba(255, 120, 120, 0.9)'
      : isAlly
        ? COLORS.hoverAlly
        : 'rgba(255, 255, 255, 0.7)';
    ctx.lineWidth = 2;
    ctx.strokeRect(hx + 3, hy + 3, CELL - 6, CELL - 6);
  }

  // 4. Юниты (ступень F2): детализированные спрайты из unit_art.js + лёгкая idle-поза
  // по fx.timeMs; число существ — тёмная плашка внизу клетки.
  for (const unit of battle.units) {
    const gridPos = (anim.unitPos && anim.unitPos[unit.id]) || unit.pos;
    const off = (anim.offsets && anim.offsets[unit.id]) || { dx: 0, dy: 0 };
    const cx = gridPos.x * CELL + CELL / 2 + off.dx;
    const cy = gridPos.y * CELL + CELL / 2 + off.dy;
    const isCurrent = Boolean(current && current.id === unit.id);
    const ownerColor = playerColors[unit.owner];

    ctx.save();
    drawUnitSprite(ctx, unit, cx, cy, { timeMs, isCurrent, color: ownerColor });
    drawHitPoints(ctx, unit.count, cx, cy, unit.owner, ownerColor);
    // Ступень G3: полоска HP стека (над плашкой числа существ)
    drawStackHpBar(ctx, unit, cx, cy);
    // Ступень G2: маркеры тактики — «Оборона» (+2 к защите) и заблокированный стрелок
    if (unit.defending === true) drawDefendBadge(ctx, cx, cy);
    if (isBlockedInMelee(unit, battle.units)) drawMeleeBlockBadge(ctx, cx, cy);
    ctx.restore();
  }

  // 5. Частицы (искры удара, пыль перемещения)
  if (anim.particles) drawParticles(ctx, anim.particles);

  // 5b. Ступень D: снаряды — стрела (линия с наконечником) или светящийся файрбол
  if (Array.isArray(anim.projectiles)) {
    for (const proj of anim.projectiles) {
      if (!proj) continue;
      const t = Math.max(0, Math.min(1, proj.progress === undefined ? 1 : proj.progress));
      if (t <= 0) continue;
      const px = proj.fromX + (proj.toX - proj.fromX) * t;
      const py = proj.fromY + (proj.toY - proj.fromY) * t;
      if (proj.kind === 'lightning') {
        // M3: «Молния» — синяя ломаная с яркой сердцевиной; зигзаги детерминированы
        // координатами и прогрессом (без Math.random).
        const dx = px - proj.fromX;
        const dy = py - proj.fromY;
        const dist = Math.hypot(dx, dy) || 1;
        const nx = -dy / dist;
        const ny = dx / dist;
        const segs = 6;
        const phase = Math.floor(t * 24);
        const pts = [[proj.fromX, proj.fromY]];
        for (let i = 1; i < segs; i++) {
          const u = i / segs;
          const off = (hash2(i, phase, Math.round(dist)) - 0.5) * 16;
          pts.push([proj.fromX + dx * u + nx * off, proj.fromY + dy * u + ny * off]);
        }
        pts.push([px, py]);
        const traceBolt = () => {
          ctx.beginPath();
          ctx.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
          ctx.stroke();
        };
        ctx.save();
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(70, 150, 255, 0.4)';
        ctx.lineWidth = 8;
        traceBolt();
        ctx.strokeStyle = '#7cc4ff';
        ctx.lineWidth = 3;
        traceBolt();
        ctx.strokeStyle = '#f0faff';
        ctx.lineWidth = 1.4;
        traceBolt();
        const grad = ctx.createRadialGradient(px, py, 1, px, py, 14);
        grad.addColorStop(0, 'rgba(240, 250, 255, 0.95)');
        grad.addColorStop(0.45, 'rgba(110, 190, 255, 0.7)');
        grad.addColorStop(1, 'rgba(70, 150, 255, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (proj.kind === 'spell') {
        const grad = ctx.createRadialGradient(px, py, 1, px, py, 15);
        grad.addColorStop(0, 'rgba(255, 244, 190, 0.95)');
        grad.addColorStop(0.45, 'rgba(255, 150, 60, 0.75)');
        grad.addColorStop(1, 'rgba(255, 90, 40, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, 15, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff3b0';
        ctx.beginPath();
        ctx.arc(px, py, 4.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const dx = proj.toX - proj.fromX;
        const dy = proj.toY - proj.fromY;
        const tailT = Math.max(0, t - 0.18);
        ctx.strokeStyle = COLORS.arrowShaft;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(proj.fromX + dx * tailT, proj.fromY + dy * tailT);
        ctx.lineTo(px, py);
        ctx.stroke();
        ctx.fillStyle = COLORS.arrowTip;
        ctx.beginPath();
        ctx.arc(px, py, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // 5c. Ступень M1: золотая вспышка Удачи поверх строя
  if (Array.isArray(anim.flashes)) {
    for (const flash of anim.flashes) {
      if (!flash) continue;
      const alpha = flash.alpha === undefined ? 1 : Math.max(0, Math.min(1, flash.alpha));
      if (alpha <= 0) continue;
      const radius = Math.max(1, Number(flash.radius) || 20);
      const grad = ctx.createRadialGradient(flash.x, flash.y, 1, flash.x, flash.y, radius);
      grad.addColorStop(0, `rgba(255, 248, 190, ${0.95 * alpha})`);
      grad.addColorStop(0.45, `rgba(255, 214, 102, ${0.7 * alpha})`);
      grad.addColorStop(1, 'rgba(255, 190, 60, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(flash.x, flash.y, radius, 0, Math.PI * 2);
      ctx.fill();
      // M3: «Ускорение» — золотое кольцо поверх мягкой вспышки
      if (flash.kind === 'haste') {
        ctx.save();
        ctx.strokeStyle = `rgba(255, 224, 138, ${0.9 * alpha})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(flash.x, flash.y, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // 6. Баннер по центру (например, «Раунд N»)

  if (anim.banner && anim.banner.text) {
    const alpha = anim.banner.alpha === undefined ? 1 : Math.max(0, Math.min(1, anim.banner.alpha));
    if (alpha > 0) {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = 'bold 26px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(20, 24, 15, 0.9)';
      ctx.strokeText(String(anim.banner.text), logicalW / 2, 46);
      ctx.fillStyle = '#ffd866';
      ctx.fillText(String(anim.banner.text), logicalW / 2, 46);
      ctx.restore();
    }
  }

  // 7. Всплывающий урон поверх всего
  if (Array.isArray(anim.floaters)) {
    for (const floater of anim.floaters) {
      if (!floater) continue;
      const alpha = floater.alpha === undefined ? 1 : Math.max(0, Math.min(1, floater.alpha));
      if (alpha <= 0) continue;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `bold ${floater.size || 20}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = COLORS.textStroke;
      ctx.strokeText(String(floater.text), floater.x, floater.y);
      ctx.fillStyle = floater.color || COLORS.floatDamage;
      ctx.fillText(String(floater.text), floater.x, floater.y);
      ctx.restore();
    }
  }

  ctx.restore();
}
