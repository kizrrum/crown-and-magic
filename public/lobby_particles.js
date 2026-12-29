// Ступень O1: интерактивный фон стартового лобби — магические частицы (Canvas 2D).
// Чистый ESM-модуль: без DOM, таймеров, системного времени и Math.random —
// координаты, размеры и скорости частиц берутся из детерминированного mulberry32,
// поэтому поле воспроизводимо (одинаковый seed → одинаковый кадр).
// Модуль импортируется и в браузере (ES-модуль), и в Node для юнит-проверок.

import { mulberry32 } from './fx.js';

export { mulberry32 };

// Палитра Crown & Magic: золотые искры и магический лазурный.
export const PARTICLE_COLORS = ['#d6a43a', '#ffe39a', '#4a7fd6', '#8fb4ec'];
export const PARTICLE_COUNT = 450;
export const PARTICLE_SEED = 0x0c0a11;
export const DEFAULT_WIDTH = 1280;
export const DEFAULT_HEIGHT = 720;

// Курсор мыши: радиус влияния и силы притяжения/завихрения (px/s на максимальной близости).
export const POINTER_RADIUS = 190;
export const POINTER_PULL = 95;
export const POINTER_SWIRL = 135;

// Поле течения: масштаб синусов (1/px) и скорость бега волн (рад/с).
export const FLOW_SCALE = 0.0045;
export const FLOW_TIME = 0.18;

// Предохранитель шага: после «проснувшейся» вкладки кадр не прыгает.
export const MAX_STEP_MS = 64;

function positiveOr(value, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return num;
}

function positiveInt(value, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.floor(num);
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

// Шаг времени в секундах: мусор/ноль/отрицательное → 0, слишком большой → MAX_STEP_MS.
export function stepSeconds(dtMs) {
  const ms = Number(dtMs);
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.min(ms, MAX_STEP_MS) / 1000;
}

// #rrggbb → { r, g, b }; мусор → белый (частица всё равно останется видимой).
export function hexToRgb(hex) {
  const match = /^#([0-9a-f]{6})$/i.exec(String(hex === undefined || hex === null ? '' : hex).trim());
  if (!match) return { r: 255, g: 255, b: 255 };
  const value = parseInt(match[1], 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

// Строка rgba() для ctx.fillStyle (альфа зажимается в [0, 1]).
export function rgba(hex, alpha) {
  const { r, g, b } = hexToRgb(hex);
  const a = clamp(alpha, 0, 1);
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

// Яркость частицы в момент времени time (сек): плавное мерцание вокруг базовой альфы.
export function particleAlpha(particle, time) {
  if (!particle) return 0;
  const t = Number.isFinite(time) ? time : 0;
  const base = clamp(particle.alpha, 0, 1);
  const twinkle = 0.65 + 0.35 * Math.sin(t * particle.twinkle + particle.phase);
  return clamp(base * twinkle, 0, 1);
}

/**
 * Детерминированное поле частиц: одинаковый seed/размер/количество → одинаковые частицы.
 * Частица: { x, y, radius, speed, phase, swirl, alpha, twinkle, color }.
 * @param {object} [options]
 * @returns {object} поле { seed, width, height, count, time, particles }
 */
export function createParticleField(options) {
  const o = options || {};
  const seed = (o.seed === undefined ? PARTICLE_SEED : o.seed) >>> 0;
  const width = positiveOr(o.width, DEFAULT_WIDTH);
  const height = positiveOr(o.height, DEFAULT_HEIGHT);
  const count = positiveInt(o.count, PARTICLE_COUNT);
  const rng = mulberry32(seed);
  const particles = [];
  for (let i = 0; i < count; i++) {
    const color = PARTICLE_COLORS[Math.floor(rng() * PARTICLE_COLORS.length) % PARTICLE_COLORS.length];
    particles.push({
      x: rng() * width,
      y: rng() * height,
      radius: 0.7 + rng() * 2.0, // ядро свечения, px
      speed: 6 + rng() * 20, // базовая скорость вихря, px/s
      phase: rng() * Math.PI * 2, // фаза синуса течения
      swirl: rng() * Math.PI * 2, // фаза второго синуса (завихрение)
      alpha: 0.25 + rng() * 0.55, // базовая яркость
      twinkle: 0.5 + rng() * 1.6, // скорость мерцания, рад/с
      color,
    });
  }
  return { seed, width, height, count, time: 0, particles };
}

// Смена размера окна: частицы пропорционально переносятся в новый прямоугольник,
// seed/время/количество сохраняются (детерминизм не ломается).
export function resizeParticleField(field, width, height) {
  if (!field || !Array.isArray(field.particles)) return field;
  const nextWidth = positiveOr(width, field.width);
  const nextHeight = positiveOr(height, field.height);
  if (nextWidth === field.width && nextHeight === field.height) return field;
  const sx = field.width > 0 ? nextWidth / field.width : 1;
  const sy = field.height > 0 ? nextHeight / field.height : 1;
  for (const p of field.particles) {
    p.x *= sx;
    p.y *= sy;
  }
  field.width = nextWidth;
  field.height = nextHeight;
  return field;
}

/**
 * Один шаг анимации: вихревое синусоидальное поле + мягкое притяжение и завихрение
 * вокруг курсора. Мутирует поле на месте (без аллокаций на 450 частиц каждый кадр),
 * не использует Math.random/время: результат зависит только от поля, dt и курсора.
 * @param {object} field
 * @param {number} dtMs прошедшие миллисекунды (зажимаются в [0, MAX_STEP_MS])
 * @param {{x:number,y:number}|null} [pointer] курсор в логических пикселях канвы
 * @returns {object} то же поле
 */
export function stepParticles(field, dtMs, pointer) {
  if (!field || !Array.isArray(field.particles)) return field;
  const dt = stepSeconds(dtMs);
  if (dt <= 0) return field;
  field.time += dt;
  const t = field.time;
  const width = field.width;
  const height = field.height;
  const hasPointer =
    pointer && Number.isFinite(pointer.x) && Number.isFinite(pointer.y) ? pointer : null;
  const radius = POINTER_RADIUS;

  for (const p of field.particles) {
    // Плавные «течения»: два синуса на ось (без случайности).
    const kx = p.x * FLOW_SCALE;
    const ky = p.y * FLOW_SCALE;
    const flowX =
      Math.sin(ky + t * FLOW_TIME + p.phase) +
      0.55 * Math.cos(kx * 1.3 - t * FLOW_TIME * 0.8 + p.swirl);
    const flowY =
      Math.cos(kx + t * FLOW_TIME - p.phase) +
      0.55 * Math.sin(ky * 1.3 + t * FLOW_TIME * 0.7 + p.swirl);
    let vx = flowX * p.speed;
    let vy = flowY * p.speed;

    if (hasPointer) {
      const dx = hasPointer.x - p.x;
      const dy = hasPointer.y - p.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.001 && dist < radius) {
        const k = 1 - dist / radius;
        const strength = k * k;
        const nx = dx / dist;
        const ny = dy / dist;
        // Притяжение к курсору + закрутка по касательной (по часовой стрелке).
        vx += nx * strength * POINTER_PULL - ny * strength * POINTER_SWIRL;
        vy += ny * strength * POINTER_PULL + nx * strength * POINTER_SWIRL;
      }
    }

    let x = p.x + vx * dt;
    let y = p.y + vy * dt;
    // Мягкое заворачивание за край: частица выходит с противоположной стороны.
    if (width > 0) x = ((x % width) + width) % width;
    if (height > 0) y = ((y % height) + height) % height;
    p.x = x;
    p.y = y;
  }
  return field;
}

/**
 * Отрисовка поля на Canvas 2D в логических пикселях (масштаб DPR ставит вызывающий код).
 * Свечение — аддитивное (globalCompositeOperation = 'lighter'): широкий полупрозрачный
 * ореол + яркое ядро. Возвращает число нарисованных частиц.
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} field
 * @returns {number}
 */
export function drawParticles(ctx, field) {
  if (!ctx || !field || !Array.isArray(field.particles)) return 0;
  if (typeof ctx.clearRect === 'function') ctx.clearRect(0, 0, field.width, field.height);
  const canSave = typeof ctx.save === 'function';
  const canRestore = typeof ctx.restore === 'function';
  if (canSave) ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  let drawn = 0;
  for (const p of field.particles) {
    const alpha = particleAlpha(p, field.time);
    if (alpha <= 0.01) continue;
    // Ореол (мягкое свечение) и яркое ядро.
    ctx.fillStyle = rgba(p.color, alpha * 0.16);
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.radius * 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rgba(p.color, alpha);
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
    ctx.fill();
    drawn += 1;
  }
  if (canSave && canRestore) ctx.restore();
  else ctx.globalCompositeOperation = 'source-over';
  return drawn;
}
