// Автотесты ступени O1: интерактивный фон стартового лобби — магические частицы.
// Проверяются: чистый модуль public/lobby_particles.js (mulberry32, детерминизм поля,
// вихревое движение, притяжение/завихрение у курсора, отрисовка 'lighter', resize),
// отсутствие Math.random, разметка/стили #lobby-bg-canvas и проводка цикла в client.js
// (остановка при закрытии лобби, пауза на скрытой вкладке, статичный кадр при reduce-motion).
// Сервер и протокол не затрагиваются.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let particles = null;
try {
  particles = require('../public/lobby_particles.js');
} catch (err) {
  particles = null;
}

// Ступень O2: словарь i18n нужен для проверки подписей переключателя плотности частиц.
let i18n = null;
try {
  i18n = require('../public/i18n.js');
} catch (err) {
  i18n = null;
}

const SKIP = particles ? false : 'нужен Node 20.19+/22+ (require ES-модулей public/*.js)';
const SKIP_I18N = i18n ? false : 'нужен Node 20.19+/22+ (require ES-модулей public/*.js)';
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
}

// Снимок поля частиц для сравнения (обычные данные без ссылок на функции).
function snapshot(field) {
  return JSON.parse(JSON.stringify(field));
}

// ---------- fake Canvas 2D context с записью вызовов ----------
function makeCtx(log) {
  const base = {};
  return new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return (...args) => {
        log.push({ m: String(prop), args });
      };
    },
    set(target, prop, value) {
      target[prop] = value;
      log.push({ m: 'set:' + String(prop), args: [value] });
      return true;
    },
  });
}

// Одна частица с нулевой собственной скоростью — чистая проверка влияния курсора.
function oneParticleField() {
  const field = particles.createParticleField({ seed: 3, width: 400, height: 400, count: 1 });
  field.particles[0] = {
    x: 100,
    y: 100,
    radius: 1,
    speed: 0,
    phase: 0,
    swirl: 0,
    alpha: 0.5,
    twinkle: 1,
    color: '#ffe39a',
  };
  return field;
}

describe('O1: mulberry32 и поле частиц', { skip: SKIP }, () => {
  it('mulberry32 детерминирован, значения в [0, 1), другое зерно — другая последовательность', () => {
    const a = particles.mulberry32(12345);
    const b = particles.mulberry32(12345);
    const seqA = Array.from({ length: 8 }, () => a());
    const seqB = Array.from({ length: 8 }, () => b());
    assert.deepEqual(seqA, seqB, 'одинаковое зерно → одинаковая последовательность');
    for (const value of seqA) {
      assert.ok(Number.isFinite(value) && value >= 0 && value < 1, `значение ${value} в [0, 1)`);
    }
    const other = particles.mulberry32(54321);
    const seqOther = Array.from({ length: 8 }, () => other());
    assert.notDeepEqual(seqOther, seqA, 'другое зерно → другая последовательность');
  });

  it('createParticleField: 450 частиц, палитра Crown & Magic, детерминизм', () => {
    assert.equal(particles.PARTICLE_COUNT, 450);
    assert.deepEqual(particles.PARTICLE_COLORS, ['#d6a43a', '#ffe39a', '#4a7fd6', '#8fb4ec']);

    const field = particles.createParticleField();
    assert.equal(field.particles.length, 450);
    assert.equal(field.count, 450);
    assert.equal(field.seed, particles.PARTICLE_SEED);
    assert.equal(field.width, particles.DEFAULT_WIDTH);
    assert.equal(field.height, particles.DEFAULT_HEIGHT);
    assert.equal(field.time, 0);

    const colors = new Set();
    for (const p of field.particles) {
      colors.add(p.color);
      assert.ok(particles.PARTICLE_COLORS.includes(p.color), `цвет ${p.color} из палитры`);
      assert.ok(p.x >= 0 && p.x < field.width, 'x в границах канвы');
      assert.ok(p.y >= 0 && p.y < field.height, 'y в границах канвы');
      assert.ok(p.radius >= 0.7 && p.radius < 2.7, 'радиус ядра 0.7–2.7 px');
      assert.ok(p.speed >= 6 && p.speed < 26, 'скорость 6–26 px/s');
      assert.ok(p.phase >= 0 && p.phase <= Math.PI * 2, 'фаза в [0, 2π)');
      assert.ok(p.swirl >= 0 && p.swirl <= Math.PI * 2, 'фаза завихрения в [0, 2π)');
      assert.ok(p.alpha >= 0.25 && p.alpha < 0.8, 'альфа 0.25–0.8');
      assert.ok(p.twinkle >= 0.5 && p.twinkle < 2.1, 'мерцание 0.5–2.1 рад/с');
    }
    assert.equal(colors.size, particles.PARTICLE_COLORS.length, 'в поле есть все 4 цвета палитры');

    // Детерминизм: одинаковые параметры → одинаковое поле; другое зерно → другое поле.
    assert.deepEqual(snapshot(particles.createParticleField()), snapshot(field));
    assert.notDeepEqual(snapshot(particles.createParticleField({ seed: 7 })), snapshot(field));
    const small = particles.createParticleField({ seed: 1, width: 200, height: 100, count: 5 });
    assert.equal(small.particles.length, 5);
    assert.equal(small.width, 200);
    assert.equal(small.height, 100);
  });

  it('мусорные параметры поля — безопасные фолбэки', () => {
    const field = particles.createParticleField({
      seed: 'nope',
      width: 0,
      height: -5,
      count: 'abc',
    });
    assert.equal(field.width, particles.DEFAULT_WIDTH);
    assert.equal(field.height, particles.DEFAULT_HEIGHT);
    assert.equal(field.particles.length, particles.PARTICLE_COUNT);
    assert.equal(field.seed, 0);
    assert.equal(particles.createParticleField(null).particles.length, particles.PARTICLE_COUNT);
  });
});

describe('O1: вихревое движение и курсор мыши', { skip: SKIP }, () => {
  it('stepParticles детерминирован: одинаковые входы → одинаковые кадры', () => {
    const a = particles.createParticleField({ seed: 99, width: 800, height: 600 });
    const b = particles.createParticleField({ seed: 99, width: 800, height: 600 });
    const before = snapshot(a);
    const pointer = { x: 300, y: 200 };
    for (let i = 0; i < 60; i++) {
      particles.stepParticles(a, 16, pointer);
      particles.stepParticles(b, 16, pointer);
    }
    assert.deepEqual(snapshot(a), snapshot(b), 'поле не зависит от случайности');
    assert.notDeepEqual(snapshot(a), before, 'частицы сдвинулись');
    assert.ok(a.time > 0.9 && a.time < 1.0, `время поля ~0.96 с (${a.time})`);
    // Без курсора поле тоже детерминировано и отличается от поля с курсором.
    const c = particles.createParticleField({ seed: 99, width: 800, height: 600 });
    const d = particles.createParticleField({ seed: 99, width: 800, height: 600 });
    for (let i = 0; i < 60; i++) {
      particles.stepParticles(c, 16, null);
      particles.stepParticles(d, 16, null);
    }
    assert.deepEqual(snapshot(c), snapshot(d));
    assert.notDeepEqual(snapshot(c), snapshot(a), 'курсор меняет движение');
  });

  it('частицы заворачиваются за край и остаются в границах канвы', () => {
    const field = particles.createParticleField({ seed: 5, width: 320, height: 200, count: 60 });
    for (let i = 0; i < 400; i++) particles.stepParticles(field, 16, { x: 10, y: 10 });
    for (const p of field.particles) {
      assert.ok(p.x >= 0 && p.x < 320, `x=${p.x} в границах`);
      assert.ok(p.y >= 0 && p.y < 200, `y=${p.y} в границах`);
    }
  });

  it('курсор притягивает частицу и закручивает её по касательной', () => {
    const plain = oneParticleField();
    const nearPointer = oneParticleField();
    particles.stepParticles(plain, 50, null);
    particles.stepParticles(nearPointer, 50, { x: 140, y: 100 });
    const rest = plain.particles[0];
    const moved = nearPointer.particles[0];
    assert.ok(Math.abs(rest.x - 100) < 1e-9 && Math.abs(rest.y - 100) < 1e-9, 'без курсора частица стоит');
    assert.ok(moved.x > rest.x, 'притяжение тянет к курсору (по X)');
    assert.ok(moved.y > rest.y, 'завихрение уводит по касательной (вниз, по часовой)');
    assert.ok(moved.x < 140, 'за один короткий шаг частица не перескакивает курсор');
    assert.ok(Math.hypot(moved.x - 140, moved.y - 100) < Math.hypot(rest.x - 140, rest.y - 100), 'расстояние до курсора уменьшилось');
  });

  it('курсор вне радиуса влияния и мусорный курсор не меняют движение', () => {
    const a = oneParticleField();
    const b = oneParticleField();
    particles.stepParticles(a, 16, null);
    particles.stepParticles(b, 16, { x: 390, y: 390 }); // ~410 px > POINTER_RADIUS
    assert.deepEqual(snapshot(a), snapshot(b), 'далёкий курсор не влияет');

    const c = oneParticleField();
    const d = oneParticleField();
    particles.stepParticles(c, 16, null);
    particles.stepParticles(d, 16, { x: 'a', y: null });
    assert.deepEqual(snapshot(c), snapshot(d), 'мусорный курсор = без курсора');
    assert.ok(particles.POINTER_RADIUS > 0 && particles.POINTER_PULL > 0 && particles.POINTER_SWIRL > 0);
  });

  it('dt: мусор/ноль игнорируются, огромный шаг зажат предохранителем MAX_STEP_MS', () => {
    assert.equal(particles.stepSeconds(0), 0);
    assert.equal(particles.stepSeconds(-10), 0);
    assert.equal(particles.stepSeconds(NaN), 0);
    assert.equal(particles.stepSeconds(100000), particles.MAX_STEP_MS / 1000);

    const field = oneParticleField();
    assert.equal(particles.stepParticles(field, 0, null), field);
    particles.stepParticles(field, -5, null);
    particles.stepParticles(field, NaN, null);
    assert.equal(field.time, 0, 'мусорный dt не двигает время');
    assert.equal(particles.stepParticles(null, 16, null), null);

    const a = oneParticleField();
    const b = oneParticleField();
    particles.stepParticles(a, 5000, { x: 140, y: 100 });
    particles.stepParticles(b, particles.MAX_STEP_MS, { x: 140, y: 100 });
    assert.deepEqual(snapshot(a), snapshot(b), 'огромный dt равен MAX_STEP_MS');
    assert.ok(a.time <= particles.MAX_STEP_MS / 1000 + 1e-9, 'время не прыгает после «проснувшейся» вкладки');
  });

  it('resizeParticleField масштабирует позиции и сохраняет seed/время/количество', () => {
    const field = particles.createParticleField({ seed: 11, width: 800, height: 600, count: 20 });
    particles.stepParticles(field, 16, null);
    const time = field.time;
    const first = { x: field.particles[0].x, y: field.particles[0].y };
    particles.resizeParticleField(field, 1600, 300);
    assert.equal(field.width, 1600);
    assert.equal(field.height, 300);
    assert.equal(field.count, 20);
    assert.equal(field.seed, 11);
    assert.equal(field.time, time);
    assert.ok(Math.abs(field.particles[0].x - first.x * 2) < 1e-9, 'x масштабируется пропорционально');
    assert.ok(Math.abs(field.particles[0].y - first.y * 0.5) < 1e-9, 'y масштабируется пропорционально');
    assert.equal(particles.resizeParticleField(field, 1600, 300), field, 'те же размеры — без работы');
    particles.resizeParticleField(field, 0, 'x');
    assert.equal(field.width, 1600, 'мусорный размер — фолбэк на прежний');
    assert.equal(particles.resizeParticleField(null, 10, 10), null);
  });
});

describe('O1: отрисовка частиц на Canvas 2D', { skip: SKIP }, () => {
  it('drawParticles: очистка, аддитивное свечение, ореол + ядро на каждую частицу', () => {
    const log = [];
    const ctx = makeCtx(log);
    const field = particles.createParticleField({ seed: 21, width: 640, height: 360, count: 12 });
    const drawn = particles.drawParticles(ctx, field);
    assert.equal(drawn, 12);

    // O2: у крупных частиц (radius >= HALO_RADIUS) добавляется широкий мягкий венец,
    // поэтому кругов на кадр больше: 2 на частицу + 1 венец на каждую крупную.
    const large = field.particles.filter((p) => p.radius >= particles.HALO_RADIUS).length;
    const expectedArcs = 24 + large;

    const clear = log.find((c) => c.m === 'clearRect');
    assert.deepEqual(clear.args, [0, 0, 640, 360], 'канва очищается в логических пикселях');
    const comp = log.find((c) => c.m === 'set:globalCompositeOperation');
    assert.equal(comp.args[0], 'lighter', 'аддитивное свечение');
    assert.equal(log.filter((c) => c.m === 'arc').length, expectedArcs, 'ореол (+ венец у крупных) + ядро на частицу');
    assert.equal(log.filter((c) => c.m === 'fill').length, expectedArcs);
    assert.ok(log.some((c) => c.m === 'save') && log.some((c) => c.m === 'restore'), 'состояние контекста сохраняется');
    assert.ok(log.some((c) => c.m === 'beginPath'));

    const prefixes = particles.PARTICLE_COLORS.map((hex) => {
      const { r, g, b } = particles.hexToRgb(hex);
      return `rgba(${r}, ${g}, ${b}, `;
    });
    const fills = log.filter((c) => c.m === 'set:fillStyle').map((c) => c.args[0]);
    assert.equal(fills.length, expectedArcs);
    for (const value of fills) {
      assert.ok(prefixes.some((p) => value.startsWith(p)), `цвет ${value} из палитры игры`);
      const alpha = Number(String(value).slice(0, -1).split(', ')[3]);
      assert.ok(alpha > 0 && alpha <= 1, `альфа ${alpha} в (0, 1]`);
    }
  });

  it('отрисовка детерминирована и мерцает со временем', () => {
    const field = particles.createParticleField({ seed: 4, width: 200, height: 120, count: 8 });
    const logA = [];
    const logB = [];
    particles.drawParticles(makeCtx(logA), field);
    particles.drawParticles(makeCtx(logB), field);
    assert.deepEqual(logA, logB, 'одинаковое поле → одинаковый лог вызовов');

    const before = logA.filter((c) => c.m === 'set:fillStyle').map((c) => c.args[0]);
    particles.stepParticles(field, 200, null);
    const logC = [];
    particles.drawParticles(makeCtx(logC), field);
    const after = logC.filter((c) => c.m === 'set:fillStyle').map((c) => c.args[0]);
    assert.notDeepEqual(after, before, 'яркость частиц мерцает со временем');
  });

  it('мусорные аргументы и хелперы цвета безопасны', () => {
    assert.equal(particles.drawParticles(null, null), 0);
    assert.equal(particles.drawParticles({}, null), 0);
    const log = [];
    assert.equal(particles.drawParticles(makeCtx(log), { width: 10, height: 10, time: 0, particles: [] }), 0);
    assert.deepEqual(particles.hexToRgb('#4a7fd6'), { r: 74, g: 127, b: 214 });
    assert.deepEqual(particles.hexToRgb('#d6a43a'), { r: 214, g: 164, b: 58 });
    assert.deepEqual(particles.hexToRgb('oops'), { r: 255, g: 255, b: 255 });
    assert.deepEqual(particles.hexToRgb(null), { r: 255, g: 255, b: 255 });
    assert.equal(particles.rgba('#000000', 5), 'rgba(0, 0, 0, 1.000)');
    assert.equal(particles.rgba('#ffffff', -1), 'rgba(255, 255, 255, 0.000)');
    assert.equal(particles.particleAlpha(null, 0), 0);
    const p = { alpha: 0.5, twinkle: 1, phase: 0 };
    assert.ok(Math.abs(particles.particleAlpha(p, 0) - 0.325) < 1e-9, 'в t=0 мерцание даёт 0.65 × альфу');
    assert.ok(particles.particleAlpha(p, 1.5707963) > particles.particleAlpha(p, 0), 'яркость растёт по синусу');
  });

  it('движение и отрисовка не вызывают Math.random', () => {
    const realRandom = Math.random;
    Math.random = () => {
      throw new Error('Math.random не должен вызываться в частицах лобби');
    };
    try {
      const field = particles.createParticleField({ seed: 5, width: 320, height: 200, count: 30 });
      for (let i = 0; i < 30; i++) particles.stepParticles(field, 16, { x: 100, y: 100 });
      particles.resizeParticleField(field, 640, 400);
      particles.drawParticles(makeCtx([]), field);
    } finally {
      Math.random = realRandom;
    }
  });

  it('lobby_particles.js — чистый модуль: без Math.random, DOM, таймеров и системного времени', () => {
    const src = readPublic('lobby_particles.js');
    assert.equal(/Math\.random\s*\(/.test(src), false, 'без вызовов Math.random()');
    assert.equal(/\bdocument\b|\bwindow\b/.test(src), false, 'без DOM');
    assert.equal(/setTimeout\s*\(|setInterval\s*\(|requestAnimationFrame\s*\(/.test(src), false, 'без таймеров');
    assert.equal(/Date\.now\s*\(|performance\.now\s*\(|new Date\s*\(/.test(src), false, 'без системного времени');
    assert.match(src, /from '\.\/fx\.js'/, 'mulberry32 берётся из общего fx.js');
    assert.match(src, /globalCompositeOperation = 'lighter'/, 'аддитивное свечение');
  });
});

describe('O1: интеграция в лобби (разметка, стили, проводка клиента)', () => {
  it('index.html: фоновая канва #lobby-bg-canvas с aria-hidden в начале body, id не дублируются', () => {
    const html = readPublic('index.html');
    assert.ok(
      html.includes('<canvas id="lobby-bg-canvas" aria-hidden="true"></canvas>'),
      'канва частиц с aria-hidden="true"'
    );
    const canvasPos = html.indexOf('id="lobby-bg-canvas"');
    assert.ok(canvasPos > html.indexOf('<body>'), 'канва внутри body');
    assert.ok(canvasPos < html.indexOf('<header'), 'канва до шапки — фон под интерфейсом');
    assert.ok(canvasPos < html.indexOf('id="lobby"'), 'канва вне секции лобби');
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, 'id в index.html не дублируются');
    assert.ok(ids.includes('lobby-bg-canvas'));
    // Прежние канвы и их логические размеры не тронуты.
    assert.ok(html.includes('id="map-canvas" width="512" height="384"'));
    assert.ok(html.includes('id="battle-canvas" width="512" height="384"'));
  });

  it('style.css: fixed/inset 0/pointer-events none/z-index 0, видна только при body.lobby-open', () => {
    const css = readPublic('style.css');
    const start = css.indexOf('#lobby-bg-canvas {');
    const end = css.indexOf('body.lobby-open #lobby-bg-canvas');
    assert.ok(start >= 0 && end > start, 'есть блок #lobby-bg-canvas');
    const block = css.slice(start, end);
    assert.match(block, /position: fixed;/);
    assert.match(block, /inset: 0;/);
    assert.match(block, /width: 100%;/);
    assert.match(block, /height: 100%;/);
    assert.match(block, /pointer-events: none;/, 'канва не перехватывает клики');
    assert.match(block, /z-index: 0;/);
    assert.match(block, /display: none;/, 'по умолчанию канва скрыта');
    assert.match(
      css,
      /body\.lobby-open #lobby-bg-canvas \{\s*display: block;\s*\}/,
      'канва видна только в открытом лобби'
    );
    assert.match(css, /\.topbar,\s*main \{[^}]*position: relative;[^}]*z-index: 1;/s, 'интерфейс поверх фона');
    // Прежние правила скрытия панелей в лобби сохранены.
    assert.match(css, /body\.lobby-open #map-panel,[\s\S]*?display: none;/);
  });
});

describe('O1: проводка цикла частиц в client.js', () => {
  it('client.js: импорт модуля, канва, DPR-буфер и аддитивный кадр', () => {
    const client = readPublic('client.js');
    assert.match(client, /from '\.\/lobby_particles\.js'/);
    for (const fn of ['createParticleField', 'resizeParticleField', 'stepParticles', 'drawParticles']) {
      assert.match(client, new RegExp(`\\b${fn}[,\\s]`), `импорт ${fn}`);
    }
    assert.match(client, /applyCanvasScale,/, 'масштаб DPR берётся из canvas_scale.js');
    assert.match(client, /getElementById\('lobby-bg-canvas'\)/);
    for (const fn of [
      'lobbyParticleSize',
      'syncLobbyParticleCanvas',
      'renderLobbyParticleFrame',
      'lobbyParticlesAllowed',
      'stopLobbyParticleLoop',
      'lobbyParticleTick',
      'syncLobbyParticles',
    ]) {
      assert.match(client, new RegExp(`function ${fn}\\(`), `есть ${fn}`);
    }
    const canvasStart = client.indexOf('function syncLobbyParticleCanvas(');
    const canvasEnd = client.indexOf('function renderLobbyParticleFrame(');
    const canvasBody = client.slice(canvasStart, canvasEnd);
    assert.match(
      canvasBody,
      /syncCanvasBuffer\(lobbyBgCanvas, size\.width, size\.height, readDevicePixelRatio\(window\), size\.width\)/,
      'буфер канвы растёт под devicePixelRatio'
    );
    assert.match(canvasBody, /createParticleField\(\{ width: size\.width, height: size\.height, count: particleCountForQuality\(lobbyParticleQuality\) \}\)/);
    assert.match(canvasBody, /resizeParticleField\(lobbyParticleField, size\.width, size\.height\)/);
    const frameStart = client.indexOf('function renderLobbyParticleFrame(');
    const frameEnd = client.indexOf('function lobbyParticlesAllowed(');
    const frameBody = client.slice(frameStart, frameEnd);
    assert.match(frameBody, /canvasScaleOf\(lobbyBgCanvas, logical\.width\)/);
    assert.match(frameBody, /applyCanvasScale\(ctx, scale\)/);
    // O2: курсор передаётся в отрисовку — от него тянутся нити к частицам рядом.
    assert.match(frameBody, /drawParticles\(ctx, lobbyParticleField, lobbyPointer\)/);
  });

  it('client.js: цикл идёт только в открытом лобби и на видимой вкладке, при reduce — статичный кадр', () => {
    const client = readPublic('client.js');
    const allowedStart = client.indexOf('function lobbyParticlesAllowed(');
    const allowedEnd = client.indexOf('function stopLobbyParticleLoop(');
    const allowed = client.slice(allowedStart, allowedEnd);
    for (const gate of ['lobbyOpen', '!reducedMotion', 'document.hidden']) {
      assert.ok(allowed.includes(gate), `гейт ${gate}`);
    }
    const tickStart = client.indexOf('function lobbyParticleTick(');
    const tickEnd = client.indexOf('function syncLobbyParticles(');
    const tick = client.slice(tickStart, tickEnd);
    assert.match(tick, /if \(!lobbyParticlesAllowed\(\)\) return;/, 'кадр не рисуется, когда цикл запрещён');
    assert.match(tick, /lobbyParticleRafId = requestFrame\(lobbyParticleTick\)/);
    assert.match(tick, /stepParticles\(lobbyParticleField, dt, lobbyPointer\)/, 'шаг частиц с курсором');
    assert.match(tick, /renderLobbyParticleFrame\(\)/);
    const syncStart = client.indexOf('function syncLobbyParticles(');
    const syncEnd = client.indexOf('// Курсор мыши (pointermove)');
    const sync = client.slice(syncStart, syncEnd);
    assert.match(
      sync,
      /if \(!lobbyOpen\) \{[\s\S]*?stopLobbyParticleLoop\(\);[\s\S]*?return;/,
      'закрытое лобби — цикл остановлен'
    );
    assert.match(
      sync,
      /if \(!lobbyParticlesAllowed\(\)\) \{[\s\S]*?stopLobbyParticleLoop\(\);[\s\S]*?renderLobbyParticleFrame\(\);/,
      'reduce-motion/скрытая вкладка — только статичный кадр'
    );
    assert.match(sync, /lobbyParticleRafId = requestFrame\(lobbyParticleTick\)/);
    // Статичный кадр рисуется один раз (без планирования rAF) после resize/reduce-motion.
    assert.match(client, /if \(!lobbyParticlesAllowed\(\)\) renderLobbyParticleFrame\(\);/);
  });

  it('client.js: остановка rAF при закрытии лобби (setLobbyOpen(false)) и пауза по visibilitychange', () => {
    const client = readPublic('client.js');
    const stopStart = client.indexOf('function stopLobbyParticleLoop(');
    const stopEnd = client.indexOf('function lobbyParticleTick(');
    const stop = client.slice(stopStart, stopEnd);
    assert.match(stop, /cancelFrame\(lobbyParticleRafId\)/, 'rAF отменяется');
    assert.match(stop, /lobbyParticleRafId = null;/, 'id цикла сбрасывается');
    assert.match(stop, /lobbyParticleLastMs = 0;/);

    const lobbyStart = client.indexOf('function setLobbyOpen(');
    const lobbyEnd = client.indexOf('function renderLobby(');
    const lobbyBody = client.slice(lobbyStart, lobbyEnd);
    assert.match(lobbyBody, /document\.body\.classList\.toggle\('lobby-open', lobbyOpen\)/);
    assert.match(lobbyBody, /syncLobbyParticles\(\);/, 'setLobbyOpen синхронизирует цикл частиц');
    // Вход в партию и в режим наблюдателя по-прежнему закрывают лобби.
    assert.match(client, /setLobbyOpen\(false\)/);
    assert.match(client, /document\.addEventListener\('visibilitychange', \(\) => syncLobbyParticles\(\)\);/);
    assert.match(client, /document\.addEventListener\('visibilitychange', \(\) => syncLobbyPoll\(\)\);/, 'старый обработчик на месте');
  });

  it('client.js: курсор (pointermove), reduced-motion, resize и отладка tbsDebug.lobbyParticles', () => {
    const client = readPublic('client.js');
    assert.match(client, /window\.addEventListener\(\s*'pointermove',/, 'курсор мыши слушается');
    assert.match(client, /const point = canvasPoint\(lobbyBgCanvas, event\)/);
    assert.match(client, /lobbyPointer = \{ x: point\.px, y: point\.py \}/);
    assert.match(client, /lobbyPointer = null;/, 'уход курсора/потеря фокуса гасят притяжение');
    assert.match(
      client,
      /window\.addEventListener\('resize', \(\) => \{[\s\S]*?syncLobbyParticleCanvas\(\);/,
      'resize пересобирает буфер'
    );
    const motionStart = client.indexOf('const onMotionPrefChange');
    const motionEnd = client.indexOf('if (typeof mq.addEventListener', motionStart);
    assert.match(
      client.slice(motionStart, motionEnd),
      /syncLobbyParticles\(\);/,
      'смена reduced-motion пересинхронизирует цикл'
    );
    assert.match(client, /get lobbyParticles\(\)/, 'tbsDebug.lobbyParticles');
    assert.equal((client.match(/Math\.random/g) || []).length, 1, 'Math.random остался только в sessionId');
  });
});






// ===========================================================================
// Ступень O2: нити-созвездия, ореолы и шлейф, ударная волна по клику,
// переключатель плотности частиц (Мало / Средне / Много).
// ===========================================================================

// Одна частица с заданными координатами/цветом и нулевой собственной скоростью.
function customParticle(x, y, color, radius) {
  return {
    x,
    y,
    radius: radius || 1.2,
    speed: 0,
    phase: 0,
    swirl: 0,
    alpha: 0.5,
    twinkle: 1,
    color: color || '#ffe39a',
    vx: 0,
    vy: 0,
    pushX: 0,
    pushY: 0,
  };
}

describe('O2: плотность частиц (Мало / Средне / Много)', { skip: SKIP }, () => {
  it('пресеты 220 / 450 / 750, по умолчанию medium, ключ localStorage cm:particles', () => {
    assert.deepEqual({ ...particles.PARTICLE_QUALITIES }, { low: 220, medium: 450, high: 750 });
    assert.deepEqual([...particles.PARTICLE_QUALITY_ORDER], ['low', 'medium', 'high']);
    assert.equal(particles.DEFAULT_PARTICLE_QUALITY, 'medium');
    assert.equal(particles.PARTICLE_QUALITY_STORAGE_KEY, 'cm:particles');
    assert.equal(particles.PARTICLE_COUNT, particles.PARTICLE_QUALITIES.medium, '450 — это «Средне»');
    assert.equal(particles.particleCountForQuality('low'), 220);
    assert.equal(particles.particleCountForQuality('medium'), 450);
    assert.equal(particles.particleCountForQuality('high'), 750);
    assert.equal(particles.normalizeParticleQuality(' HIGH '), 'high');
    assert.equal(particles.particleCountForQuality(undefined), 450, 'по умолчанию — средняя плотность');
    for (const garbage of ['nope', '', null, 42, {}, true]) {
      assert.equal(particles.normalizeParticleQuality(garbage), 'medium', `мусор → medium (${String(garbage)})`);
      assert.equal(particles.particleCountForQuality(garbage), 450);
    }
  });

  it('createParticleField({ quality }) задаёт плотность; пресеты — префиксы одного поля', () => {
    const low = particles.createParticleField({ width: 800, height: 600, quality: 'low' });
    const medium = particles.createParticleField({ width: 800, height: 600, quality: 'medium' });
    const high = particles.createParticleField({ width: 800, height: 600, quality: 'high' });
    assert.equal(low.particles.length, 220);
    assert.equal(medium.particles.length, 450);
    assert.equal(high.particles.length, 750);
    assert.deepEqual(low.waves, [], 'новое поле — без ударных волн');
    // Первые 220/450 частиц совпадают с «Много»: смена плотности не «переставляет» звёзды.
    assert.deepEqual(snapshot(low.particles), snapshot(high.particles.slice(0, 220)));
    assert.deepEqual(snapshot(medium.particles), snapshot(high.particles.slice(0, 450)));
    // Явный count важнее quality.
    assert.equal(particles.createParticleField({ count: 5, quality: 'high' }).particles.length, 5);
    for (const p of medium.particles) {
      assert.equal(p.vx, 0);
      assert.equal(p.vy, 0);
      assert.equal(p.pushX, 0);
      assert.equal(p.pushY, 0);
    }
  });
});

describe('O2: нити-созвездия (drawLinks)', { skip: SKIP }, () => {
  it('константы нитей: 95 px между частицами, 140 px от курсора, золото/лазурь', () => {
    assert.equal(particles.LINK_DISTANCE, 95);
    assert.equal(particles.CURSOR_LINK_DISTANCE, 140);
    assert.deepEqual({ ...particles.LINK_COLORS }, { gold: '#d6a43a', azure: '#8fb4ec' });
    assert.ok(particles.LINK_MAX_ALPHA > 0 && particles.LINK_MAX_ALPHA < 1);
    assert.ok(particles.CURSOR_LINK_MAX_ALPHA > 0 && particles.CURSOR_LINK_MAX_ALPHA <= 1);
    assert.ok(particles.MAX_LINKS > 0 && particles.MAX_LINKS <= 1000, 'потолок нитей держит 60 FPS');
    assert.ok(particles.MAX_LINKS_PER_PARTICLE >= 1 && particles.MAX_LINKS_PER_PARTICLE <= 3);
    assert.equal(particles.linkColorFor('#d6a43a', '#4a7fd6'), particles.LINK_COLORS.gold, 'тёплый конец → золото');
    assert.equal(particles.linkColorFor('#4a7fd6', '#8fb4ec'), particles.LINK_COLORS.azure, 'оба холодные → лазурь');
    assert.equal(particles.linkColorFor({ color: '#ffe39a' }, { color: '#8fb4ec' }), particles.LINK_COLORS.gold);
    assert.equal(particles.linkColorFor({ color: '#4a7fd6' }, { color: '#d6a43a' }), particles.LINK_COLORS.gold);
  });

  it('близкие частицы соединяются нитью, прозрачность плавно падает с расстоянием', () => {
    const near = particles.createParticleField({ width: 600, height: 400, count: 2 });
    near.particles[0] = customParticle(100, 100, '#ffe39a');
    near.particles[1] = customParticle(140, 100, '#4a7fd6');
    const log = [];
    assert.equal(particles.drawLinks(makeCtx(log), near, null), 1);
    assert.equal(log.filter((c) => c.m === 'stroke').length, 1, 'одна нить — один stroke');
    assert.ok(log.some((c) => c.m === 'moveTo' && c.args[0] === 100 && c.args[1] === 100));
    assert.ok(log.some((c) => c.m === 'lineTo' && c.args[0] === 140 && c.args[1] === 100));
    assert.equal(log.filter((c) => c.m === 'set:lineWidth').length, 1, 'тонкая линия');
    const styles = log.filter((c) => c.m === 'set:strokeStyle').map((c) => c.args[0]);
    assert.equal(styles.length, 1);
    assert.ok(styles[0].startsWith('rgba(214, 164, 58, '), 'тёплый конец → золотая нить');
    const alphaNear = Number(styles[0].slice(0, -1).split(', ')[3]);
    const expectedNear = (1 - 40 / particles.LINK_DISTANCE) * particles.LINK_MAX_ALPHA;
    assert.ok(Math.abs(alphaNear - expectedNear) < 0.002, `альфа ${alphaNear} ≈ ${expectedNear}`);

    const far = particles.createParticleField({ width: 600, height: 400, count: 2 });
    far.particles[0] = customParticle(100, 100, '#ffe39a');
    far.particles[1] = customParticle(190, 100, '#4a7fd6'); // 90 px
    const farLog = [];
    particles.drawLinks(makeCtx(farLog), far, null);
    const alphaFar = Number(farLog.find((c) => c.m === 'set:strokeStyle').args[0].slice(0, -1).split(', ')[3]);
    assert.ok(alphaFar < alphaNear, 'дальше — прозрачнее');

    const tooFar = particles.createParticleField({ width: 600, height: 400, count: 2 });
    tooFar.particles[0] = customParticle(100, 100, '#ffe39a');
    tooFar.particles[1] = customParticle(196, 100, '#4a7fd6'); // 96 px > 95
    const tooFarLog = [];
    assert.equal(particles.drawLinks(makeCtx(tooFarLog), tooFar, null), 0, 'дальше 95 px — нити нет');
    assert.equal(tooFarLog.filter((c) => c.m === 'stroke').length, 0);
  });
});

describe('O2: нити от курсора и потолок нитей', { skip: SKIP }, () => {
  it('курсор соединяется нитями с частицами рядом (< 140 px) и не дальше', () => {
    const field = particles.createParticleField({ width: 600, height: 400, count: 1 });
    field.particles[0] = customParticle(200, 100, '#4a7fd6');
    const nearLog = [];
    assert.equal(particles.drawLinks(makeCtx(nearLog), field, { x: 260, y: 100 }), 1);
    const style = nearLog.find((c) => c.m === 'set:strokeStyle').args[0];
    assert.ok(style.startsWith('rgba(143, 180, 236, '), 'холодная частица → лазурная нить');
    const expected = (1 - 60 / particles.CURSOR_LINK_DISTANCE) * particles.CURSOR_LINK_MAX_ALPHA;
    const alpha = Number(style.slice(0, -1).split(', ')[3]);
    assert.ok(Math.abs(alpha - expected) < 0.002, `альфа нити курсора ${alpha} ≈ ${expected}`);
    assert.ok(nearLog.some((c) => c.m === 'moveTo' && c.args[0] === 260 && c.args[1] === 100), 'нить идёт от курсора');

    const farLog = [];
    assert.equal(particles.drawLinks(makeCtx(farLog), field, { x: 360, y: 100 }), 0, '160 px > 140');
    assert.equal(farLog.filter((c) => c.m === 'stroke').length, 0);

    const noPointer = [];
    assert.equal(particles.drawLinks(makeCtx(noPointer), field, null), 0);
    const garbagePointer = [];
    assert.equal(particles.drawLinks(makeCtx(garbagePointer), field, { x: 'a', y: null }), 0);
  });

  it('потолок нитей держит кадр: на плотном поле не больше MAX_LINKS (+ нити курсора)', () => {
    const field = particles.createParticleField({ seed: 7, width: 640, height: 360, quality: 'high' });
    const log = [];
    const links = particles.drawLinks(makeCtx(log), field, null);
    assert.ok(links > 0, 'нити на плотном поле есть');
    assert.ok(links <= particles.MAX_LINKS, `нитей ${links} ≤ ${particles.MAX_LINKS}`);
    assert.equal(log.filter((c) => c.m === 'stroke').length, links);
    const cursorLog = [];
    const withCursor = particles.drawLinks(makeCtx(cursorLog), field, { x: 320, y: 180 });
    assert.ok(withCursor - links <= particles.MAX_CURSOR_LINKS, 'нити курсора ограничены отдельным потолком');
    assert.equal(cursorLog.filter((c) => c.m === 'stroke').length, withCursor);
    assert.equal(particles.drawLinks(null, field, null), 0);
    assert.equal(particles.drawLinks(makeCtx([]), null, null), 0);
    assert.equal(particles.drawLinks(makeCtx([]), { width: 10, height: 10, particles: [] }, null), 0);
  });
});


describe('O2: мягкие ореолы и шлейф по вектору скорости', { skip: SKIP }, () => {
  it('крупная частица получает широкий венец и след по скорости, мелкая — только ореол и ядро', () => {
    const field = particles.createParticleField({ width: 400, height: 300, count: 1 });
    field.particles[0] = customParticle(200, 150, '#ffe39a', 2.4);
    field.particles[0].alpha = 0.6;
    field.particles[0].vx = 60; // движение вправо → след тянется влево
    const log = [];
    particles.drawParticles(makeCtx(log), field);
    const arcs = log.filter((c) => c.m === 'arc');
    assert.equal(arcs.length, 3, 'широкий венец + ореол + ядро');
    assert.ok(Math.abs(arcs[0].args[2] - 2.4 * particles.HALO_SCALE) < 1e-9, 'венец × HALO_SCALE');
    assert.ok(Math.abs(arcs[1].args[2] - 2.4 * 3.2) < 1e-9, 'обычный ореол × 3.2');
    assert.ok(Math.abs(arcs[2].args[2] - 2.4) < 1e-9, 'ядро');
    const trail = log.find((c) => c.m === 'stroke');
    assert.ok(trail, 'шлейф нарисован');
    const line = log.find((c) => c.m === 'lineTo');
    assert.ok(line.args[0] < 200, `след позади частицы (${line.args[0]})`);
    assert.ok(Math.abs(line.args[1] - 150) < 1e-9, 'след идёт по оси движения');
    const length = 200 - line.args[0];
    const expectedLength = Math.min(particles.TRAIL_MAX_LENGTH, 60 * particles.TRAIL_SECONDS);
    assert.ok(Math.abs(length - expectedLength) < 1e-6, `длина следа ${length} ≈ ${expectedLength}`);
    assert.ok(log.some((c) => c.m === 'set:lineCap' && c.args[0] === 'round'), 'скруглённый след');
    assert.ok(particles.TRAIL_SECONDS > 0 && particles.TRAIL_SECONDS <= 0.2, 'след короткий');
    assert.ok(particles.HALO_RADIUS > 1 && particles.HALO_SCALE > 3.2);

    const small = particles.createParticleField({ width: 400, height: 300, count: 1 });
    small.particles[0] = customParticle(100, 100, '#4a7fd6', 1.0);
    const smallLog = [];
    particles.drawParticles(makeCtx(smallLog), small);
    assert.equal(smallLog.filter((c) => c.m === 'arc').length, 2, 'мелкая — ореол + ядро');
    assert.equal(smallLog.filter((c) => c.m === 'stroke').length, 0, 'медленная/мелкая — без следа');
  });

  it('stepParticles записывает вектор скорости, пригодный для шлейфа', () => {
    const field = particles.createParticleField({ seed: 12, width: 320, height: 200, count: 3 });
    for (const p of field.particles) assert.equal(p.vx, 0);
    particles.stepParticles(field, 16, null);
    for (const p of field.particles) {
      assert.ok(Number.isFinite(p.vx) && Number.isFinite(p.vy), 'скорость записана');
    }
    assert.ok(
      field.particles.some((p) => Math.hypot(p.vx, p.vy) > 0.5),
      'хотя бы одна частица движется по полю течения'
    );
  });
});


describe('O2: ударная волна по клику (pushParticleWave)', { skip: SKIP }, () => {
  it('pushParticleWave создаёт волну, не принимает мусор; активных волн не больше MAX_WAVES', () => {
    const field = particles.createParticleField({ seed: 3, width: 400, height: 400, count: 1 });
    assert.deepEqual(field.waves, []);
    const wave = particles.pushParticleWave(field, 120, 80);
    assert.ok(wave && field.waves.length === 1);
    assert.equal(wave.x, 120);
    assert.equal(wave.y, 80);
    assert.equal(wave.age, 0);
    assert.equal(wave.life, particles.WAVE_LIFE);
    assert.equal(wave.radius, particles.WAVE_RADIUS);
    assert.equal(wave.band, particles.WAVE_BAND);
    assert.equal(wave.strength, particles.WAVE_PUSH);
    assert.equal(particles.pushParticleWave(field, NaN, 80), null);
    assert.equal(particles.pushParticleWave(field, 10, 'x'), null);
    assert.equal(particles.pushParticleWave(null, 1, 1), null);
    assert.equal(particles.pushParticleWave({}, 1, 1), null);
    for (let i = 0; i < particles.MAX_WAVES + 4; i++) particles.pushParticleWave(field, i, i);
    assert.equal(field.waves.length, particles.MAX_WAVES, 'старые волны вытесняются');
    assert.ok(particles.MAX_WAVES > 0 && particles.MAX_WAVES <= 10);
    assert.ok(particles.WAVE_LIFE > 0 && particles.WAVE_LIFE <= 2, 'волна короткая');
    assert.ok(particles.WAVE_PUSH > 0 && particles.WAVE_RADIUS > 0);
  });

  it('частицу на фронте волны толкает радиально от точки клика, далёкую — нет', () => {
    const field = particles.createParticleField({ seed: 9, width: 1200, height: 400, count: 2 });
    field.particles[0] = customParticle(300, 200, '#ffe39a', 1); // 200 px от клика — фронт дойдёт
    field.particles[1] = customParticle(1000, 200, '#4a7fd6', 1); // 800 px — вне радиуса волны
    particles.pushParticleWave(field, 100, 200);
    let pushed = false;
    for (let i = 0; i < 40; i++) {
      const before = field.particles[0].x;
      particles.stepParticles(field, 16, null);
      if (field.particles[0].pushX > 1) pushed = true;
      assert.ok(field.particles[0].x >= before - 1e-9, 'импульс толкает от клика (вправо)');
    }
    assert.ok(pushed, 'фронт волны дошёл до частицы');
    assert.ok(field.particles[0].x > 300, 'частица сдвинулась от точки клика');
    assert.ok(Math.abs(field.particles[1].x - 1000) < 1e-9, 'далёкая частица не тронута');
    assert.ok(Math.abs(field.particles[1].pushX) < 1e-9);
  });

  it('волна стареет, гаснет и удаляется по истечении WAVE_LIFE; движение детерминировано', () => {
    const a = particles.createParticleField({ seed: 21, width: 500, height: 400, count: 24 });
    const b = particles.createParticleField({ seed: 21, width: 500, height: 400, count: 24 });
    particles.pushParticleWave(a, 250, 200);
    particles.pushParticleWave(b, 250, 200);
    for (let i = 0; i < 10; i++) {
      particles.stepParticles(a, 16, null);
      particles.stepParticles(b, 16, null);
    }
    assert.deepEqual(snapshot(a), snapshot(b), 'волна не вносит случайности');
    assert.equal(a.waves.length, 1);
    assert.ok(Math.abs(a.waves[0].age - 0.16) < 1e-9, 'волна стареет вместе с полем');
    const steps = Math.ceil(particles.WAVE_LIFE / 0.016) + 2;
    for (let i = 0; i < steps; i++) particles.stepParticles(a, 16, null);
    assert.equal(a.waves.length, 0, 'истёкшая волна удалена');
  });
});

describe('O2: отрисовка ударной волны', { skip: SKIP }, () => {
  it('кольцо волны рисуется и гаснет к концу жизни (drawWaves)', () => {
    const field = particles.createParticleField({ width: 400, height: 300, count: 0 });
    particles.pushParticleWave(field, 200, 150);
    const log = [];
    assert.equal(particles.drawWaves(makeCtx(log), field), 1);
    assert.equal(log.filter((c) => c.m === 'arc').length, 1, 'кольцо нарисовано');
    assert.equal(log.filter((c) => c.m === 'stroke').length, 1);
    const alphaOf = (entries) =>
      Number(entries.find((c) => c.m === 'set:strokeStyle').args[0].slice(0, -1).split(', ')[3]);
    const first = alphaOf(log);
    field.waves[0].age = field.waves[0].life * 0.5;
    const midLog = [];
    particles.drawWaves(makeCtx(midLog), field);
    assert.ok(alphaOf(midLog) < first, 'к середине жизни кольцо тусклее');
    field.waves[0].age = field.waves[0].life + 0.1;
    const deadLog = [];
    assert.equal(particles.drawWaves(makeCtx(deadLog), field), 0, 'истёкшая волна не рисуется');
    assert.equal(deadLog.filter((c) => c.m === 'stroke').length, 0);
    assert.equal(particles.drawWaves(null, field), 0);
    assert.equal(particles.drawWaves(makeCtx([]), null), 0);
  });

  it('drawParticles передаёт курсор в нити и рисует кольцо волны под частицами', () => {
    const field = particles.createParticleField({ width: 500, height: 400, count: 1 });
    field.particles[0] = customParticle(150, 100, '#ffe39a', 1);
    const withCursor = [];
    particles.drawParticles(makeCtx(withCursor), field, { x: 190, y: 100 });
    assert.equal(withCursor.filter((c) => c.m === 'stroke').length, 1, 'нить от курсора');
    const without = [];
    particles.drawParticles(makeCtx(without), field);
    assert.equal(without.filter((c) => c.m === 'stroke').length, 0, 'без курсора нитей нет');

    const ringed = [];
    particles.pushParticleWave(field, 200, 150);
    particles.drawParticles(makeCtx(ringed), field);
    const strokeAt = ringed.findIndex((c) => c.m === 'stroke');
    const fillAt = ringed.findIndex((c) => c.m === 'fill');
    assert.ok(strokeAt >= 0 && fillAt > strokeAt, 'кольцо волны рисуется до частиц');
  });

  it('волна, движение и отрисовка не вызывают Math.random', () => {
    const realRandom = Math.random;
    Math.random = () => {
      throw new Error('Math.random не должен вызываться в частицах лобби');
    };
    try {
      const field = particles.createParticleField({ seed: 5, width: 320, height: 200, quality: 'low' });
      particles.pushParticleWave(field, 160, 100);
      for (let i = 0; i < 30; i++) particles.stepParticles(field, 16, { x: 100, y: 100 });
      particles.drawParticles(makeCtx([]), field, { x: 120, y: 90 });
      particles.drawLinks(makeCtx([]), field, { x: 120, y: 90 });
      particles.drawWaves(makeCtx([]), field);
      particles.resizeParticleField(field, 640, 400);
    } finally {
      Math.random = realRandom;
    }
  });
});

describe('O2: интеграция в лобби (переключатель плотности и импульс по клику)', () => {
  it('index.html: переключатель #lobby-particles-switch в начале #lobby (Мало / Средне / Много)', () => {
    const html = readPublic('index.html');
    const lobbyAt = html.indexOf('id="lobby"');
    const formAt = html.indexOf('id="lobby-form"');
    assert.ok(lobbyAt >= 0 && formAt > lobbyAt, '#lobby-form идёт после заголовка лобби');
    const head = html.slice(lobbyAt, formAt);
    assert.ok(head.includes('id="lobby-particles-switch"'), 'переключатель в шапке лобби');
    assert.match(html, /id="lobby-particles-switch"[^>]*role="group"[^>]*aria-label="Плотность частиц фона"/);
    for (const id of ['lobby-particles-low', 'lobby-particles-medium', 'lobby-particles-high']) {
      assert.ok(html.includes(`id="${id}"`), `есть #${id}`);
    }
    assert.match(html, /id="lobby-particles-low"[^>]*data-quality="low"[^>]*aria-pressed="false"[^>]*data-i18n="lobby\.particlesLow"[^>]*>Мало</);
    assert.match(html, /id="lobby-particles-medium"[^>]*data-quality="medium"[^>]*aria-pressed="true"[^>]*data-i18n="lobby\.particlesMedium"[^>]*>Средне</);
    assert.match(html, /id="lobby-particles-high"[^>]*data-quality="high"[^>]*aria-pressed="false"[^>]*data-i18n="lobby\.particlesHigh"[^>]*>Много</);
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, 'id в index.html не дублируются');
  });

  it('style.css: переключатель в углу панели лобби (absolute, top/right) и активная кнопка', () => {
    const css = readPublic('style.css');
    assert.match(css, /Ступень O2:[\s\S]*?\.lobby-particles-switch \{[^}]*\}/, 'блок O2 с переключателем');
    const block = css.slice(css.indexOf('.lobby-particles-switch {'));
    const body = block.slice(0, block.indexOf('}'));
    assert.match(body, /position: absolute;/);
    assert.match(body, /top: \d+px;/);
    assert.match(body, /right: \d+px;/);
    assert.match(body, /border-radius: 999px;/);
    assert.match(css, /\.lobby-panel \{\s*position: relative;\s*\}/, 'панель лобби — точка отсчёта');
    assert.match(css, /\.lobby-particles-btn \{/);
    assert.match(css, /\.lobby-particles-btn\[aria-pressed="true"\] \{/);
    assert.match(css, /\.lobby-particles-label \{/);
  });

  it('client.js: пресеты, localStorage cm:particles, пересборка поля и актуальные кнопки', () => {
    const client = readPublic('client.js');
    for (const name of [
      'pushParticleWave',
      'normalizeParticleQuality',
      'particleCountForQuality',
      'PARTICLE_QUALITY_STORAGE_KEY',
      'DEFAULT_PARTICLE_QUALITY',
    ]) {
      assert.match(client, new RegExp(`\\b${name}[,\\s]`), `импорт ${name}`);
    }
    assert.match(client, /getElementById\('lobby-particles-switch'\)/);
    assert.match(client, /function readParticleQualityPref\(/);
    assert.match(client, /function saveParticleQualityPref\(/);
    assert.match(client, /window\.localStorage\.getItem\(PARTICLE_QUALITY_STORAGE_KEY\)/);
    assert.match(client, /window\.localStorage\.setItem\(PARTICLE_QUALITY_STORAGE_KEY, quality\)/);
    assert.match(client, /let lobbyParticleQuality = readParticleQualityPref\(\);/);
    assert.match(client, /function applyLobbyParticleQuality\(/);
    assert.match(client, /function updateLobbyParticleButtons\(/);
    assert.match(
      client,
      /createParticleField\(\{\s*width: size\.width,\s*height: size\.height,\s*count: particleCountForQuality\(next\),\s*\}\)/,
      'поле пересобирается под выбранную плотность'
    );
    assert.match(client, /lobbyParticleField\.time = time;/, 'время мерцания сохраняется');
    assert.match(client, /lobbyParticleField\.waves = waves;/, 'активные волны сохраняются');
    assert.match(client, /btn\.setAttribute\('aria-pressed', quality === lobbyParticleQuality \? 'true' : 'false'\)/);
    assert.match(client, /setTextById\('lobby-particles-low', 'lobby\.particlesLow'\)/);
    assert.match(client, /setTextById\('lobby-particles-medium', 'lobby\.particlesMedium'\)/);
    assert.match(client, /setTextById\('lobby-particles-high', 'lobby\.particlesHigh'\)/);
    assert.match(client, /setAttrById\('lobby-particles-switch'|particlesSwitch\.setAttribute\('aria-label', t\('lobby\.particlesAria'\)\)/);
    assert.match(client, /quality: lobbyParticleQuality,/, 'tbsDebug.lobbyParticles.quality');
    assert.match(client, /targetCount: particleCountForQuality\(lobbyParticleQuality\),/);
    assert.match(client, /setParticleQuality\(quality\) \{/, 'tbsDebug.setParticleQuality');
  });
});

describe('O2: клик по пустому месту (pointerdown) и переключатель в client.js', () => {
  it('client.js: pointerdown → ударная волна только по пустому месту открытого лобби', () => {
    const client = readPublic('client.js');
    assert.match(client, /function isLobbyBlankClick\(/);
    assert.match(client, /function triggerLobbyWave\(/);
    assert.match(client, /window\.addEventListener\('pointerdown', triggerLobbyWave, \{ passive: true \}\)/);
    const waveStart = client.indexOf('function triggerLobbyWave(');
    const waveEnd = client.indexOf('// Курсор мыши (pointermove)');
    const waveBody = client.slice(waveStart, waveEnd);
    assert.match(waveBody, /lobbyParticlesAllowed\(\)/, 'волна только в активном лобби');
    assert.match(waveBody, /isLobbyBlankClick\(event\.target\)/, 'только клик по пустому месту');
    assert.match(waveBody, /pushParticleWave\(lobbyParticleField, point\.px, point\.py\)/);
    assert.match(
      client,
      /return !target\.closest\('button, input, select, textarea, a, label, \.modal, \.toast'\);/,
      'кнопки/поля/модалки не запускают волну'
    );
    assert.match(client, /drawParticles\(ctx, lobbyParticleField, lobbyPointer\)/, 'курсор уходит в нити');
    assert.equal((client.match(/Math\.random/g) || []).length, 1, 'Math.random остался только в sessionId');
  });

  it('client.js: клик по кнопке переключателя меняет плотность и сохраняет выбор', () => {
    const client = readPublic('client.js');
    assert.match(
      client,
      /if \(lobbyParticlesSwitchEl\) \{\s*lobbyParticlesSwitchEl\.addEventListener\('click', \(event\) => \{[\s\S]*?closest\('\[data-quality\]'\)[\s\S]*?applyLobbyParticleQuality\(quality\);[\s\S]*?\}\);\s*\}/,
      'клик по кнопке переключателя меняет плотность'
    );
    assert.match(client, /const quality = btn\.dataset \? btn\.dataset\.quality : btn\.getAttribute\('data-quality'\)/);
    // Актуальная кнопка обновляется при открытии лобби и при смене плотности.
    assert.match(client, /function renderLobby\(\) \{[\s\S]*?updateLobbyParticleButtons\(\);[\s\S]*?\n\}/);
    const applyStart = client.indexOf('function applyLobbyParticleQuality(');
    const applyEnd = client.indexOf('function updateLobbyParticleButtons(');
    const applyBody = client.slice(applyStart, applyEnd);
    assert.match(applyBody, /saveParticleQualityPref\(next\)/);
    assert.match(applyBody, /updateLobbyParticleButtons\(\)/);
  });
});

describe('O2: локализация переключателя плотности (RU / EN)', { skip: SKIP_I18N }, () => {
  it('i18n.js: ключи плотности частиц есть в ru и en, наборы ключей совпадают', () => {
    const keys = [
      'lobby.particlesLabel',
      'lobby.particlesAria',
      'lobby.particlesLow',
      'lobby.particlesMedium',
      'lobby.particlesHigh',
    ];
    const ru = ['Частицы', 'Плотность частиц фона', 'Мало', 'Средне', 'Много'];
    const en = ['Particles', 'Background particle density', 'Low', 'Medium', 'High'];
    keys.forEach((key, i) => {
      assert.equal(i18n.t(key, {}, 'ru'), ru[i], `ru: ${key}`);
      assert.equal(i18n.t(key, {}, 'en'), en[i], `en: ${key}`);
    });
    const ruKeys = Object.keys(i18n.DICTIONARIES.ru).sort();
    const enKeys = Object.keys(i18n.DICTIONARIES.en).sort();
    assert.deepEqual(enKeys, ruKeys, 'наборы ключей ru и en совпадают');
    for (const key of keys) {
      assert.ok(ruKeys.includes(key), `ru: есть ключ ${key}`);
      assert.ok(enKeys.includes(key), `en: есть ключ ${key}`);
    }
  });
});





