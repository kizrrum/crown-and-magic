// Ступень C: детерминированные визуальные эффекты (частицы, тряска, easing).
// Чистые функции без DOM и без Math.random: seed передаётся вызывающим кодом,
// поэтому кадры анимации воспроизводимы (перерисовка не «мигает»).
// Модуль импортируется и в браузере (ES-модуль), и в Node для юнит-проверок.

// Быстрый детерминированный PRNG (mulberry32): 0 <= rng() < 1.
export function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Строковый seed -> uint32 (FNV-1a).
export function hashString(str) {
  let h = 2166136261 >>> 0;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function easeOutCubic(t) {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

export function easeOutQuad(t) {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u;
}

function randRange(rng, min, max) {
  return min + rng() * (max - min);
}

/**
 * «Твин»-частицы: позиция каждой — чистая функция прошедшего времени.
 * Никакой мутации состояния между кадрами: evaluateBurst(list, elapsed)
 * всегда даёт один и тот же результат для одного и того же elapsed.
 * Единицы: скорость (speedMin/Max, vx, vy) — px/мс; гравитация — px/мс²; dur/delay — мс.
 *
 * @param {object} options
 * @returns {Array<object>}
 */
export function createBurst(options) {
  const o = options || {};
  const x = o.x === undefined ? 0 : o.x;
  const y = o.y === undefined ? 0 : o.y;
  const count = o.count === undefined ? 8 : o.count;
  const rng = mulberry32((o.seed === undefined ? 1 : o.seed) >>> 0);
  const colors = Array.isArray(o.colors) && o.colors.length ? o.colors : ['#ffffff'];
  const spread = o.spread === undefined ? 3 : o.spread;
  const speedMin = o.speedMin === undefined ? 0.01 : o.speedMin;
  const speedMax = o.speedMax === undefined ? 0.06 : o.speedMax;
  const angleMin = o.angleMin === undefined ? 0 : o.angleMin;
  const angleMax = o.angleMax === undefined ? Math.PI * 2 : o.angleMax;
  const gravity = o.gravity === undefined ? 0.00006 : o.gravity;
  const durMin = o.durMin === undefined ? 300 : o.durMin;
  const durMax = o.durMax === undefined ? 600 : o.durMax;
  const sizeMin = o.sizeMin === undefined ? 1.5 : o.sizeMin;
  const sizeMax = o.sizeMax === undefined ? 3.5 : o.sizeMax;
  const delayMax = o.delayMax === undefined ? 0 : o.delayMax;
  const shape = o.shape || 'dot';

  const list = [];
  for (let i = 0; i < count; i++) {
    const angle = randRange(rng, angleMin, angleMax);
    const speed = randRange(rng, speedMin, speedMax);
    list.push({
      x: x + randRange(rng, -spread, spread),
      y: y + randRange(rng, -spread, spread),
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      gravity,
      dur: randRange(rng, durMin, durMax),
      delay: randRange(rng, 0, delayMax),
      size: randRange(rng, sizeMin, sizeMax),
      color: colors[Math.floor(rng() * colors.length) % colors.length],
      shape,
    });
  }
  return list;
}

/**
 * Оценка частиц на момент elapsed (мс). Возвращает список для отрисовки.
 * @param {Array<object>} list
 * @param {number} elapsedMs
 * @returns {Array<object>}
 */
export function evaluateBurst(list, elapsedMs) {
  const out = [];
  if (!Array.isArray(list) || elapsedMs === undefined || elapsedMs === null) return out;
  for (const p of list) {
    const t0 = elapsedMs - p.delay;
    if (t0 < 0 || t0 > p.dur) continue;
    const k = t0 / p.dur;
    out.push({
      x: p.x + p.vx * t0,
      y: p.y + p.vy * t0 + 0.5 * p.gravity * t0 * t0,
      vx: p.vx,
      vy: p.vy + p.gravity * t0,
      alpha: 1 - k,
      size: p.size * (0.6 + 0.4 * (1 - k)),
      color: p.color,
      shape: p.shape,
    });
  }
  return out;
}

// Детерминированная тряска (sin/cos, без случайности): плавно затухает к нулю.
export function shakeOffset(elapsedMs, durationMs, amplitude) {
  if (!(durationMs > 0) || elapsedMs < 0 || elapsedMs >= durationMs) return { x: 0, y: 0 };
  const k = 1 - elapsedMs / durationMs;
  return {
    x: Math.sin(elapsedMs * 0.09) * amplitude * k,
    y: Math.cos(elapsedMs * 0.13) * amplitude * k * 0.75,
  };
}

// Отрисовка уже оценённых частиц (items из evaluateBurst) на Canvas 2D.
export function drawParticles(ctx, items) {
  if (!Array.isArray(items) || items.length === 0) return;
  ctx.save();
  for (const p of items) {
    const alpha = clamp(p.alpha === undefined ? 1 : p.alpha, 0, 1);
    if (alpha <= 0) continue;
    ctx.globalAlpha = alpha;
    if (p.shape === 'spark') {
      const sp = Math.hypot(p.vx || 0, p.vy || 0);
      const len = sp * 16 + p.size;
      const ang = Math.atan2(p.vy || 0, p.vx || 0);
      ctx.strokeStyle = p.color;
      ctx.lineWidth = Math.max(1, p.size * 0.6);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - Math.cos(ang) * len, p.y - Math.sin(ang) * len);
      ctx.stroke();
    } else {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(0.5, p.size), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}
