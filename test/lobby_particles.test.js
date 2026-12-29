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

const SKIP = particles ? false : 'нужен Node 20.19+/22+ (require ES-модулей public/*.js)';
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

    const clear = log.find((c) => c.m === 'clearRect');
    assert.deepEqual(clear.args, [0, 0, 640, 360], 'канва очищается в логических пикселях');
    const comp = log.find((c) => c.m === 'set:globalCompositeOperation');
    assert.equal(comp.args[0], 'lighter', 'аддитивное свечение');
    assert.equal(log.filter((c) => c.m === 'arc').length, 24, 'ореол + ядро на частицу');
    assert.equal(log.filter((c) => c.m === 'fill').length, 24);
    assert.ok(log.some((c) => c.m === 'save') && log.some((c) => c.m === 'restore'), 'состояние контекста сохраняется');
    assert.ok(log.some((c) => c.m === 'beginPath'));

    const prefixes = particles.PARTICLE_COLORS.map((hex) => {
      const { r, g, b } = particles.hexToRgb(hex);
      return `rgba(${r}, ${g}, ${b}, `;
    });
    const fills = log.filter((c) => c.m === 'set:fillStyle').map((c) => c.args[0]);
    assert.equal(fills.length, 24);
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
    assert.match(canvasBody, /createParticleField\(\{ width: size\.width, height: size\.height \}\)/);
    assert.match(canvasBody, /resizeParticleField\(lobbyParticleField, size\.width, size\.height\)/);
    const frameStart = client.indexOf('function renderLobbyParticleFrame(');
    const frameEnd = client.indexOf('function lobbyParticlesAllowed(');
    const frameBody = client.slice(frameStart, frameEnd);
    assert.match(frameBody, /canvasScaleOf\(lobbyBgCanvas, logical\.width\)/);
    assert.match(frameBody, /applyCanvasScale\(ctx, scale\)/);
    assert.match(frameBody, /drawParticles\(ctx, lobbyParticleField\)/);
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





