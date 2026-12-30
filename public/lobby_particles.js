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

// ---------------------------------------------------------------------------
// Ступень V2: разблокируемая тема частиц «Драконье пламя» (Dragonfire).
// Вторая, огненно-золотая палитра: открывается достижением veteran_slayer
// («Убийца Ветерана»). Выбор темы хранится в localStorage под ключом
// cm:particle-theme — сам модуль localStorage не читает (это делает client.js).
// ---------------------------------------------------------------------------

export const PARTICLE_THEMES = Object.freeze({ arcane: 'arcane', dragonfire: 'dragonfire' });
export const PARTICLE_THEME_ORDER = Object.freeze(['arcane', 'dragonfire']);
export const DEFAULT_PARTICLE_THEME = 'arcane';
export const PARTICLE_THEME_STORAGE_KEY = 'cm:particle-theme';
// Огненно-золотая палитра: расплавленное золото, пламя и уголёк.
export const DRAGONFIRE_COLORS = Object.freeze(['#ff7a18', '#ffb347', '#ff4d1a', '#ffe08a']);
// Палитры тем: arcane — исходная палитра Crown & Magic (ступень O1).
export const PARTICLE_THEME_COLORS = Object.freeze({
  arcane: Object.freeze([...PARTICLE_COLORS]),
  dragonfire: DRAGONFIRE_COLORS,
});
// Достижение, открывающее тему (null — тема доступна сразу).
export const PARTICLE_THEME_UNLOCKS = Object.freeze({ arcane: null, dragonfire: 'veteran_slayer' });
export const DRAGONFIRE_WAVE_COLOR = '#ffb347'; // цвет кольца ударной волны
export const DRAGONFIRE_LINK_COLOR = '#ff8c2b'; // цвет нитей-созвездий

// Тема частиц: 'arcane' | 'dragonfire'; мусор → arcane.
export function normalizeParticleTheme(value) {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return PARTICLE_THEME_ORDER.includes(raw) ? raw : DEFAULT_PARTICLE_THEME;
}

// Палитра темы (массив hex-строк).
export function particleThemeColors(theme) {
  return PARTICLE_THEME_COLORS[normalizeParticleTheme(theme)];
}

// id достижения, открывающего тему (null — доступна всем).
export function particleThemeUnlockId(theme) {
  return PARTICLE_THEME_UNLOCKS[normalizeParticleTheme(theme)] || null;
}

// Открыта ли тема: принимает список открытых достижений или профиль ({ unlocked }).
export function isParticleThemeUnlocked(theme, profileOrUnlocked) {
  const id = particleThemeUnlockId(theme);
  if (!id) return true;
  const list = Array.isArray(profileOrUnlocked)
    ? profileOrUnlocked
    : profileOrUnlocked && Array.isArray(profileOrUnlocked.unlocked)
      ? profileOrUnlocked.unlocked
      : [];
  return list.includes(id);
}

// Смена палитры у уже созданного поля: цвет каждой частицы берётся по её индексу
// в палитре (colorIndex), поэтому позиции, скорости и мерцание не меняются.
export function applyParticleTheme(field, theme) {
  if (!field || !Array.isArray(field.particles)) return field;
  const next = normalizeParticleTheme(theme);
  const palette = PARTICLE_THEME_COLORS[next];
  for (const p of field.particles) {
    if (!p || typeof p !== 'object') continue;
    let index = Number.isFinite(p.colorIndex) ? Math.floor(p.colorIndex) : PARTICLE_COLORS.indexOf(p.color);
    if (!Number.isFinite(index) || index < 0) index = 0;
    p.colorIndex = index % palette.length;
    p.color = palette[p.colorIndex];
  }
  field.theme = next;
  return field;
}

// ---------------------------------------------------------------------------
// Ступень O2: нити-созвездия, мягкие ореолы и шлейф, ударная волна по клику
// и переключатель плотности частиц (Мало / Средне / Много).
// ---------------------------------------------------------------------------

// Плотность частиц: три пресета (как в Particle Love). Выбор хранится в localStorage
// под ключом cm:particles — сам модуль localStorage не читает (это делает client.js).
export const PARTICLE_QUALITIES = Object.freeze({ low: 220, medium: 450, high: 750 });
export const PARTICLE_QUALITY_ORDER = Object.freeze(['low', 'medium', 'high']);
export const DEFAULT_PARTICLE_QUALITY = 'medium';
export const PARTICLE_QUALITY_STORAGE_KEY = 'cm:particles';

// Нити-созвездия: близкие частицы соединяются тонкой полупрозрачной линией.
export const LINK_DISTANCE = 95;          // px: максимальная длина нити между частицами
export const CURSOR_LINK_DISTANCE = 140;  // px: нити от курсора к частицам рядом с ним
export const LINK_WIDTH = 0.7;            // px: толщина нити
export const LINK_MAX_ALPHA = 0.34;       // прозрачность нити у самой частицы
export const CURSOR_LINK_MAX_ALPHA = 0.5; // прозрачность нити от курсора
export const LINK_MIN_ALPHA = 0.004;      // слабее — не рисуем (почти невидимо, экономия кадров)
export const MAX_LINKS_PER_PARTICLE = 2;  // не больше двух нитей от частицы (бюджет 60 FPS)
export const MAX_LINKS = 700;             // общий потолок нитей на кадр
export const MAX_CURSOR_LINKS = 64;       // потолок нитей от курсора
export const LINK_COLORS = Object.freeze({ gold: '#d6a43a', azure: '#8fb4ec' });

// Мягкие ореолы и шлейф: у крупных частиц — широкий венец и короткий след по скорости.
export const HALO_RADIUS = 1.8;      // px: радиус ядра, с которого частица «крупная»
export const HALO_SCALE = 6.4;       // во сколько раз внешний ореол шире ядра
export const HALO_ALPHA = 0.07;      // прозрачность внешнего ореола
export const TRAIL_SECONDS = 0.09;   // с: длина следа = скорость × время
export const TRAIL_MAX_LENGTH = 26;  // px: потолок длины следа
export const TRAIL_MIN_SPEED = 12;   // px/s: медленные частицы след не рисуют
export const TRAIL_MAX_ALPHA = 0.5;  // прозрачность следа относительно яркости частицы

// Ударная волна по клику: расходящееся кольцо, которое толкает частицы от точки клика.
export const WAVE_LIFE = 0.85;       // с: сколько живёт волна
export const WAVE_RADIUS = 340;      // px: до какого радиуса расходится фронт
export const WAVE_BAND = 46;         // px: ширина фронта волны
export const WAVE_PUSH = 520;        // px/s: сила импульса на фронте
export const WAVE_DECAY = 0.32;      // с: затухание полученного импульса
export const MAX_WAVES = 6;          // одновременно активных волн
export const WAVE_COLOR = '#ffe39a'; // цвет кольца волны
export const WAVE_RING_WIDTH = 1.6;  // px: толщина кольца
export const WAVE_RING_ALPHA = 0.32; // прозрачность кольца в начале жизни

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

// Ступень O2: качество (плотность) частиц — 'low' | 'medium' | 'high'; мусор → medium.
export function normalizeParticleQuality(value) {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return PARTICLE_QUALITY_ORDER.includes(raw) ? raw : DEFAULT_PARTICLE_QUALITY;
}

// Сколько частиц соответствует качеству: 220 / 450 / 750.
export function particleCountForQuality(quality) {
  return PARTICLE_QUALITIES[normalizeParticleQuality(quality)];
}

// Тёплые (золотые) частицы — первая половина палитры, холодные (лазурные) — вторая.
// Ступень V2: цвета огненной темы «Драконье пламя» тоже считаются тёплыми.
export function isWarmColor(color) {
  return (
    color === PARTICLE_COLORS[0] ||
    color === PARTICLE_COLORS[1] ||
    DRAGONFIRE_COLORS.indexOf(color) >= 0
  );
}

// Цвет нити: золото, если хотя бы один конец тёплый, иначе лазурь.
// Принимает частицы ({ color }) или сами строки цвета.
export function linkColorFor(a, b) {
  const first = a && typeof a === 'object' ? a.color : a;
  const second = b && typeof b === 'object' ? b.color : b;
  return isWarmColor(first) || isWarmColor(second) ? LINK_COLORS.gold : LINK_COLORS.azure;
}

// Ступень V2: цвет нити с учётом темы поля (у «Драконьего пламени» — огненный шов).
export function linkColorForTheme(field, a, b) {
  const theme = field && typeof field === 'object' && field.theme === 'dragonfire' ? 'dragonfire' : 'arcane';
  if (theme === 'dragonfire') return DRAGONFIRE_LINK_COLOR;
  return linkColorFor(a, b);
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
 * Частица: { x, y, radius, speed, phase, swirl, alpha, twinkle, color, vx, vy, pushX, pushY }.
 * Ступень O2: плотность можно задать пресетом `quality` ('low' | 'medium' | 'high'), явный
 * `count` важнее. Пресеты — префиксы одной последовательности mulberry32, поэтому при смене
 * плотности уже видимые звёзды остаются на своих местах (меняется только их число).
 * @param {object} [options]
 * @returns {object} поле { seed, width, height, count, time, particles, waves }
 */
export function createParticleField(options) {
  const o = options || {};
  const seed = (o.seed === undefined ? PARTICLE_SEED : o.seed) >>> 0;
  const width = positiveOr(o.width, DEFAULT_WIDTH);
  const height = positiveOr(o.height, DEFAULT_HEIGHT);
  const count = positiveInt(o.count, particleCountForQuality(o.quality));
  // Ступень V2: палитра выбирается темой поля (по умолчанию — исходная arcane).
  const theme = normalizeParticleTheme(o.theme);
  const palette = PARTICLE_THEME_COLORS[theme];
  const rng = mulberry32(seed);
  const particles = [];
  for (let i = 0; i < count; i++) {
    const colorIndex = Math.floor(rng() * palette.length) % palette.length;
    const color = palette[colorIndex];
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
      colorIndex, // V2: индекс цвета в палитре — для смены темы без пересборки поля
      vx: 0, // O2: вектор скорости последнего шага (для шлейфа)
      vy: 0,
      pushX: 0, // O2: импульс ударной волны, затухает со временем
      pushY: 0,
    });
  }
  return { seed, width, height, count, theme, time: 0, particles, waves: [] };
}

// Смена размера окна: частицы и кольца волн пропорционально переносятся в новый
// прямоугольник, seed/время/количество сохраняются (детерминизм не ломается).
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
  if (Array.isArray(field.waves)) {
    for (const wave of field.waves) {
      if (!wave) continue;
      wave.x *= sx;
      wave.y *= sy;
    }
  }
  field.width = nextWidth;
  field.height = nextHeight;
  return field;
}

/**
 * Один шаг анимации: вихревое синусоидальное поле + мягкое притяжение и завихрение
 * вокруг курсора + импульс активных ударных волн. Мутирует поле на месте (без аллокаций
 * на частицу каждый кадр), не использует Math.random/время: результат зависит только
 * от поля, dt и курсора.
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

  // Ступень O2: волны стареют вместе с полем; истёкшие удаляются (без Math.random).
  const waves = Array.isArray(field.waves) ? field.waves : [];
  for (let i = waves.length - 1; i >= 0; i--) {
    const wave = waves[i];
    if (!wave) {
      waves.splice(i, 1);
      continue;
    }
    const life = positiveOr(wave.life, WAVE_LIFE);
    wave.age = (Number.isFinite(wave.age) ? wave.age : 0) + dt;
    if (wave.age >= life) waves.splice(i, 1);
  }
  const activeWaves = waves.length;
  // Затухание импульса, полученного от волны: за WAVE_DECAY секунд падает в e раз.
  const pushDecay = Math.exp(-dt / WAVE_DECAY);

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

    // Ступень O2: импульс ударной волны (радиально от точки клика) с затуханием.
    let pushX = (Number.isFinite(p.pushX) ? p.pushX : 0) * pushDecay;
    let pushY = (Number.isFinite(p.pushY) ? p.pushY : 0) * pushDecay;
    if (activeWaves > 0) {
      for (const wave of waves) {
        const life = positiveOr(wave.life, WAVE_LIFE);
        const progress = clamp(wave.age / life, 0, 1);
        const dx = p.x - wave.x;
        const dy = p.y - wave.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= 0.001) continue;
        const ring = progress * positiveOr(wave.radius, WAVE_RADIUS);
        // Фронт волны — узкое кольцо: частица получает толчок, когда кольцо её накрывает.
        const front = 1 - Math.abs(dist - ring) / positiveOr(wave.band, WAVE_BAND);
        if (front <= 0) continue;
        const strength = front * (1 - progress) * positiveOr(wave.strength, WAVE_PUSH);
        pushX += (dx / dist) * strength;
        pushY += (dy / dist) * strength;
      }
    }
    p.pushX = pushX;
    p.pushY = pushY;
    vx += pushX;
    vy += pushY;

    // Вектор скорости последнего шага — по нему drawParticles рисует шлейф.
    p.vx = vx;
    p.vy = vy;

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
 * Ступень O2: ударная волна в точке (x, y) — частицы получают радиальный импульс,
 * когда до них доходит расходящееся кольцо. Возвращает созданную волну или null.
 * @param {object} field
 * @param {number} x
 * @param {number} y
 * @param {{life?:number, radius?:number, band?:number, strength?:number}} [options]
 */
export function pushParticleWave(field, x, y, options) {
  if (!field || !Array.isArray(field.particles)) return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const o = options && typeof options === 'object' ? options : {};
  if (!Array.isArray(field.waves)) field.waves = [];
  const wave = {
    x,
    y,
    age: 0,
    life: positiveOr(o.life, WAVE_LIFE),
    radius: positiveOr(o.radius, WAVE_RADIUS),
    band: positiveOr(o.band, WAVE_BAND),
    strength: positiveOr(o.strength, WAVE_PUSH),
  };
  field.waves.push(wave);
  while (field.waves.length > MAX_WAVES) field.waves.shift();
  return wave;
}

/**
 * Ступень O2: нити-созвездия. Близкие частицы (дистанция < LINK_DISTANCE) и частицы
 * рядом с курсором (< CURSOR_LINK_DISTANCE) соединяются тонкими полупрозрачными
 * золотыми/лазурными линиями; прозрачность плавно падает с расстоянием.
 * Чтобы держать 60 FPS, пары ищутся через равномерную сетку (ячейка = LINK_DISTANCE),
 * а число нитей ограничено (MAX_LINKS_PER_PARTICLE / MAX_LINKS / MAX_CURSOR_LINKS).
 * Возвращает число нарисованных нитей.
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} field
 * @param {{x:number,y:number}|null} [pointer]
 * @returns {number}
 */
export function drawLinks(ctx, field, pointer) {
  if (!ctx || !field || !Array.isArray(field.particles)) return 0;
  const particles = field.particles;
  const total = particles.length;
  if (total < 1) return 0;
  const width = positiveOr(field.width, DEFAULT_WIDTH);
  const height = positiveOr(field.height, DEFAULT_HEIGHT);
  const cell = LINK_DISTANCE;
  const cols = Math.max(1, Math.floor(width / cell) + 1);
  const rows = Math.max(1, Math.floor(height / cell) + 1);
  const cells = cols * rows;
  // Раскладка частиц по ячейкам: подсчёт → префиксные суммы → порядок (без объектов в куче).
  const starts = new Int32Array(cells + 1);
  const cellOf = new Int32Array(total);
  for (let i = 0; i < total; i++) {
    const p = particles[i];
    const cx = clamp(Math.floor(p.x / cell), 0, cols - 1);
    const cy = clamp(Math.floor(p.y / cell), 0, rows - 1);
    const idx = cy * cols + cx;
    cellOf[i] = idx;
    starts[idx + 1] += 1;
  }
  for (let i = 0; i < cells; i++) starts[i + 1] += starts[i];
  const order = new Int32Array(total);
  const fillAt = new Int32Array(starts.subarray(0, cells));
  for (let i = 0; i < total; i++) {
    const idx = cellOf[i];
    order[fillAt[idx]] = i;
    fillAt[idx] += 1;
  }
  const limit2 = LINK_DISTANCE * LINK_DISTANCE;
  ctx.lineWidth = LINK_WIDTH;
  let links = 0;
  for (let i = 0; i < total && links < MAX_LINKS; i++) {
    const p = particles[i];
    const idx = cellOf[i];
    const cx = idx % cols;
    const cy = (idx - cx) / cols;
    let own = 0;
    // Своя ячейка и «передние» соседи (справа / снизу-слева / снизу / снизу-справа):
    // каждая пара рассматривается один раз.
    for (let oy = 0; oy <= 1 && links < MAX_LINKS && own < MAX_LINKS_PER_PARTICLE; oy++) {
      const minOx = oy === 0 ? 0 : -1;
      for (let ox = minOx; ox <= 1 && links < MAX_LINKS && own < MAX_LINKS_PER_PARTICLE; ox++) {
        const nx = cx + ox;
        const ny = cy + oy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const nIdx = ny * cols + nx;
        const from = starts[nIdx];
        const to = starts[nIdx + 1];
        for (let k = from; k < to && links < MAX_LINKS && own < MAX_LINKS_PER_PARTICLE; k++) {
          const j = order[k];
          if (j <= i) continue;
          const q = particles[j];
          const dx = q.x - p.x;
          const dy = q.y - p.y;
          const d2 = dx * dx + dy * dy;
          if (d2 >= limit2) continue;
          const fade = 1 - Math.sqrt(d2) / LINK_DISTANCE;
          const alpha = fade * LINK_MAX_ALPHA;
          if (alpha < LINK_MIN_ALPHA) continue;
          ctx.strokeStyle = rgba(linkColorForTheme(field, p, q), alpha);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(q.x, q.y);
          ctx.stroke();
          links += 1;
          own += 1;
        }
      }
    }
  }
  // Нити от курсора к частицам рядом с ним (курсор — «яркая звезда» созвездия).
  const hasPointer = Boolean(pointer) && Number.isFinite(pointer.x) && Number.isFinite(pointer.y);
  if (hasPointer) {
    const cursorLimit2 = CURSOR_LINK_DISTANCE * CURSOR_LINK_DISTANCE;
    let cursorLinks = 0;
    for (let i = 0; i < total && cursorLinks < MAX_CURSOR_LINKS; i++) {
      const p = particles[i];
      const dx = p.x - pointer.x;
      const dy = p.y - pointer.y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= cursorLimit2) continue;
      const fade = 1 - Math.sqrt(d2) / CURSOR_LINK_DISTANCE;
      const alpha = fade * CURSOR_LINK_MAX_ALPHA;
      if (alpha < LINK_MIN_ALPHA) continue;
      ctx.strokeStyle = rgba(linkColorForTheme(field, p, p), alpha);
      ctx.beginPath();
      ctx.moveTo(pointer.x, pointer.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      links += 1;
      cursorLinks += 1;
    }
  }
  return links;
}

/**
 * Ступень O2: кольца активных ударных волн — расходящееся золотое кольцо,
 * прозрачность плавно гаснет к концу жизни волны. Возвращает число нарисованных колец.
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} field
 * @returns {number}
 */
export function drawWaves(ctx, field) {
  if (!ctx || !field || !Array.isArray(field.waves)) return 0;
  let drawn = 0;
  for (const wave of field.waves) {
    if (!wave) continue;
    const life = positiveOr(wave.life, WAVE_LIFE);
    const age = Number.isFinite(wave.age) ? wave.age : 0;
    const progress = clamp(age / life, 0, 1);
    if (progress >= 1) continue;
    const radius = Math.max(1, progress * positiveOr(wave.radius, WAVE_RADIUS));
    // Ступень V2: у огненной темы кольцо волны пламенное.
    const waveColor = field.theme === 'dragonfire' ? DRAGONFIRE_WAVE_COLOR : WAVE_COLOR;
    ctx.strokeStyle = rgba(waveColor, (1 - progress) * WAVE_RING_ALPHA);
    ctx.lineWidth = WAVE_RING_WIDTH;
    ctx.beginPath();
    ctx.arc(wave.x, wave.y, radius, 0, Math.PI * 2);
    ctx.stroke();
    drawn += 1;
  }
  return drawn;
}


// Ступень O2: короткий шлейф по вектору скорости (только для крупных и не медленных частиц).
function drawParticleTrail(ctx, p, alpha) {
  const vx = Number.isFinite(p.vx) ? p.vx : 0;
  const vy = Number.isFinite(p.vy) ? p.vy : 0;
  const speed = Math.hypot(vx, vy);
  if (speed < TRAIL_MIN_SPEED) return false;
  const length = Math.min(TRAIL_MAX_LENGTH, speed * TRAIL_SECONDS);
  ctx.strokeStyle = rgba(p.color, alpha * TRAIL_MAX_ALPHA);
  ctx.lineWidth = Math.max(0.6, p.radius * 0.9);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(p.x, p.y);
  ctx.lineTo(p.x - (vx / speed) * length, p.y - (vy / speed) * length);
  ctx.stroke();
  return true;
}

/**
 * Отрисовка поля на Canvas 2D в логических пикселях (масштаб DPR ставит вызывающий код).
 * Свечение — аддитивное (globalCompositeOperation = 'lighter'): нити-созвездия, кольца
 * ударных волн, мягкий ореол (у крупных частиц — дополнительный широкий венец), короткий
 * шлейф по вектору скорости и яркое ядро. Возвращает число нарисованных частиц.
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} field
 * @param {{x:number,y:number}|null} [pointer] курсор — для нитей от курсора к частицам
 * @returns {number}
 */
export function drawParticles(ctx, field, pointer) {
  if (!ctx || !field || !Array.isArray(field.particles)) return 0;
  if (typeof ctx.clearRect === 'function') ctx.clearRect(0, 0, field.width, field.height);
  const canSave = typeof ctx.save === 'function';
  const canRestore = typeof ctx.restore === 'function';
  if (canSave) ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  // Ступень O2: нити-созвездия и кольца волн — под частицами.
  drawLinks(ctx, field, pointer);
  drawWaves(ctx, field);
  let drawn = 0;
  for (const p of field.particles) {
    const alpha = particleAlpha(p, field.time);
    if (alpha <= 0.01) continue;
    // Крупная частица: дополнительный широкий мягкий венец + шлейф по скорости.
    const large = p.radius >= HALO_RADIUS;
    if (large) {
      ctx.fillStyle = rgba(p.color, alpha * HALO_ALPHA);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius * HALO_SCALE, 0, Math.PI * 2);
      ctx.fill();
    }
    // Ореол (мягкое свечение) и яркое ядро.
    ctx.fillStyle = rgba(p.color, alpha * 0.16);
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.radius * 3.2, 0, Math.PI * 2);
    ctx.fill();
    if (large) drawParticleTrail(ctx, p, alpha);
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
