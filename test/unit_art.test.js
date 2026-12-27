// Автотесты ступени F, шаг F2: детализированные спрайты юнитов и idle-поза
// (public/unit_art.js), плашка числа существ и timeMs в render_battle.js,
// иконки в очереди хода и панели героя (client.js), детали портрета/миникарты
// (render_minimap.js) и объектов карты (render_map.js) с сохранением кэша.
// Чистые модули импортируются в Node через require(esm); DOM/Canvas подменяются
// лёгкими заглушками. Сервер и протокол не затрагиваются.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const engine = require('../server/engine');

let unitArt = null;
let battleMod = null;
let mapMod = null;
let minimapMod = null;
try {
  unitArt = require('../public/unit_art.js');
  battleMod = require('../public/render_battle.js');
  mapMod = require('../public/render_map.js');
  minimapMod = require('../public/render_minimap.js');
} catch (err) {
  unitArt = null;
}

const SKIP =
  unitArt && battleMod && mapMod && minimapMod
    ? false
    : 'нужен Node 20.19+/22+ (require ES-модулей public/*.js)';
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
}

// ---------- fake Canvas 2D context с записью вызовов ----------
function makeCtx(log) {
  const base = {
    measureText(text) {
      return { width: String(text).length * 6 };
    },
  };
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

function makeCanvas(width, height) {
  const log = [];
  const ctx = makeCtx(log);
  return {
    log,
    canvas: {
      width,
      height,
      getContext() {
        return ctx;
      },
    },
  };
}

// Заглушка document для offscreen-кэшей render_battle.js / render_map.js.
function makeFakeDocument() {
  const canvases = [];
  const doc = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const log = [];
      const ctx = makeCtx(log);
      const canvas = {
        width: 0,
        height: 0,
        log,
        contexts: 0,
        getContext() {
          canvas.contexts += 1;
          return ctx;
        },
      };
      canvases.push(canvas);
      return canvas;
    },
  };
  return { doc, canvases };
}

function withFakeDocument(fn) {
  const prev = global.document;
  const fake = makeFakeDocument();
  global.document = fake.doc;
  try {
    return fn(fake);
  } finally {
    if (prev === undefined) delete global.document;
    else global.document = prev;
  }
}

const calls = (log, method) => log.filter((c) => c.m === method);
const hasStyle = (log, prop, value) =>
  log.some((c) => c.m === 'set:' + prop && c.args[0] === value);
const hasArc = (log, x, y, r, eps = 0.01) =>
  log.some(
    (c) =>
      c.m === 'arc' &&
      Math.abs(c.args[0] - x) < eps &&
      Math.abs(c.args[1] - y) < eps &&
      Math.abs(c.args[2] - r) < eps
  );

function fillRectWithStyle(log, x, y, w, h, color) {
  let current = null;
  for (const c of log) {
    if (c.m === 'set:fillStyle') current = c.args[0];
    else if (
      c.m === 'fillRect' &&
      c.args[0] === x &&
      c.args[1] === y &&
      c.args[2] === w &&
      c.args[3] === h &&
      (color === undefined || current === color)
    ) {
      return true;
    }
  }
  return false;
}

function makeUnit(over = {}) {
  return {
    id: 'p1_pikeman_0',
    owner: 'p1',
    type: 'pikeman',
    count: 7,
    pos: { x: 0, y: 0 },
    moveRange: 3,
    range: 1,
    initiative: 6,
    ...over,
  };
}

function makeBattle(units, currentUnitId) {
  return {
    grid: { width: 8, height: 6 },
    round: 1,
    currentUnitId: currentUnitId === undefined ? (units[0] && units[0].id) || null : currentUnitId,
    units,
  };
}

function initialState() {
  return engine.createInitialState('f2');
}

// ---------- 1. idle-поза ----------
describe('F2: unit_art — idle-поза (public/unit_art.js)', { skip: SKIP }, () => {
  const { IDLE, idlePhaseOf, idlePose } = unitArt || {};

  it('константы IDLE: периоды 1500–2200 мс, малые амплитуды', () => {
    assert.ok(IDLE.periodMs >= 1800 && IDLE.periodMs <= 2600);
    assert.ok(IDLE.archerPeriodMs > 0 && IDLE.goblinPeriodMs > 0);
    assert.ok(IDLE.amplitudePx > 0 && IDLE.amplitudePx <= 2);
    assert.ok(IDLE.swayRad > 0 && IDLE.swayRad <= 0.06);
    assert.ok(IDLE.earTwitchPx > 0 && IDLE.earTwitchPx <= 3);
  });

  it('idlePhaseOf: детерминированная фаза [0, 2π) из id; разные id — разные фазы', () => {
    const a = makeUnit({ id: 'p1_pikeman_0' });
    const b = makeUnit({ id: 'p1_pikeman_1' });
    const p1 = idlePhaseOf(a);
    const p2 = idlePhaseOf(a);
    assert.equal(p1, p2);
    assert.ok(p1 >= 0 && p1 < Math.PI * 2 + 1e-9);
    assert.notEqual(idlePhaseOf(a), idlePhaseOf(b));
    // без id — фолбэк от типа/владельца, тоже детерминированный
    assert.equal(idlePhaseOf({ type: 'goblin', owner: 'neutral' }), idlePhaseOf({ type: 'goblin', owner: 'neutral' }));
  });

  it('idlePose: амплитуды в пределах IDLE, twitch только у гоблина', () => {
    for (const type of ['pikeman', 'archer', 'goblin']) {
      const unit = makeUnit({ id: `${type}_0`, type });
      for (const t of [0, 123, 500, 999, 1500, 2222, 5000]) {
        const pose = idlePose(unit, t);
        assert.ok(Math.abs(pose.bob) <= IDLE.amplitudePx + 1e-9);
        assert.ok(Math.abs(pose.sway) <= IDLE.swayRad + 1e-9);
        if (type === 'goblin') {
          assert.ok(Math.abs(pose.twitch) <= IDLE.earTwitchPx + 1e-9);
        } else {
          assert.equal(pose.twitch, 0);
        }
      }
    }
  });

  it('idlePose: чистка от времени — периодичность, timeMs=0/NaN безопасны', () => {
    const unit = makeUnit({ id: 'p1_archer_3', type: 'archer' });
    const a = idlePose(unit, 0);
    const b = idlePose(unit, IDLE.archerPeriodMs);
    assert.ok(Math.abs(a.bob - b.bob) < 1e-9, 'bob периодичен');
    assert.ok(Math.abs(a.sway - b.sway) < 1e-9, 'sway периодичен');
    assert.deepEqual(idlePose(unit, NaN), a);
    assert.deepEqual(idlePose(unit, undefined), a);
    // pose зависит от времени (кадры различаются)
    const c = idlePose(unit, 400);
    assert.notEqual(c.bob, a.bob);
    // и не мутирует unit
    const before = JSON.stringify(unit);
    idlePose(unit, 777);
    assert.equal(JSON.stringify(unit), before);
  });

  it('Math.random не вызывается в idlePose/idlePhaseOf', () => {
    const realRandom = Math.random;
    Math.random = () => {
      throw new Error('Math.random вызван в unit_art!');
    };
    try {
      const unit = makeUnit({ id: 'p1_goblin_2', type: 'goblin' });
      idlePhaseOf(unit);
      idlePose(unit, 1234);
    } finally {
      Math.random = realRandom;
    }
  });
});

// ---------- 2. боевые спрайты ----------
describe('F2: unit_art — боевые спрайты (drawUnitSprite)', { skip: SKIP }, () => {
  const { drawUnitSprite } = unitArt || {};

  it('детерминированный спрайт: один timeMs — одинаковый лог', () => {
    for (const type of ['pikeman', 'archer', 'goblin']) {
      const unit = makeUnit({ id: `p1_${type}_0`, type });
      const a = makeCanvas(64, 64);
      const b = makeCanvas(64, 64);
      drawUnitSprite(a.canvas.getContext('2d'), unit, 32, 32, { timeMs: 500, isCurrent: false });
      drawUnitSprite(b.canvas.getContext('2d'), unit, 32, 32, { timeMs: 500, isCurrent: false });
      assert.deepEqual(a.log, b.log, `${type}: два прогона совпадают`);
      assert.ok(a.log.length > 40, `${type}: спрайт детализирован`);
    }
  });

  it('timeMs меняет позу (idle), а по умолчанию рисуется кадр timeMs = 0', () => {
    for (const type of ['pikeman', 'archer', 'goblin']) {
      const unit = makeUnit({ id: `p1_${type}_0`, type });
      const at0 = makeCanvas(8, 8);
      const atDef = makeCanvas(8, 8);
      const atT = makeCanvas(8, 8);
      drawUnitSprite(at0.canvas.getContext('2d'), unit, 32, 32, { timeMs: 0 });
      drawUnitSprite(atDef.canvas.getContext('2d'), unit, 32, 32);
      drawUnitSprite(atT.canvas.getContext('2d'), unit, 32, 32, { timeMs: 650 });
      assert.deepEqual(atDef.log, at0.log, `${type}: по умолчанию timeMs = 0`);
      assert.notDeepEqual(atT.log, at0.log, `${type}: кадр на 650 мс отличается`);
    }
  });

  it('три типа юнитов рисуются по-разному', () => {
    const logs = {};
    for (const type of ['pikeman', 'archer', 'goblin']) {
      const c = makeCanvas(8, 8);
      drawUnitSprite(c.canvas.getContext('2d'), makeUnit({ id: `${type}_x`, type }), 32, 32, { timeMs: 0 });
      logs[type] = c.log;
    }
    assert.notDeepEqual(logs.pikeman, logs.archer);
    assert.notDeepEqual(logs.pikeman, logs.goblin);
    assert.notDeepEqual(logs.archer, logs.goblin);
  });

  it('пикинёр: щит, копьё, шлем и плюмаж цветом владельца', () => {
    const c = makeCanvas(8, 8);
    drawUnitSprite(c.canvas.getContext('2d'), makeUnit({ owner: 'p1', type: 'pikeman' }), 32, 32, { timeMs: 0 });
    assert.equal(hasStyle(c.log, 'fillStyle', '#4a7fd6'), true, 'цвет p1');
    assert.equal(hasStyle(c.log, 'fillStyle', '#eef3f8'), true, 'сталь/наконечник');
    assert.equal(hasStyle(c.log, 'fillStyle', '#ffd866'), true, 'золото шлема');
    assert.equal(calls(c.log, 'arc').length >= 5, true, 'круглые детали (щит, умбон, шлем)');
    assert.ok(
      calls(c.log, 'arc').some(
        (a) => Math.abs(a.args[0] + 12.4) < 0.01 && Math.abs(a.args[1] - 2.6) < 0.01 && Math.abs(a.args[2] - 8.2) < 0.01
      ),
      'круглый щит слева'
    );
    // длинное копьё: линия от (11.5, 15.5) к (16.6, -19.5)
    assert.ok(
      calls(c.log, 'moveTo').some((x) => Math.abs(x.args[0] - 11.5) < 0.01 && Math.abs(x.args[1] - 15.5) < 0.01),
      'древко копья'
    );
  });

  it('стрелок: капюшон, колчан, лук и перевязь; гоблин: уши, клыки, дубина', () => {
    const archer = makeCanvas(8, 8);
    drawUnitSprite(archer.canvas.getContext('2d'), makeUnit({ id: 'p1_archer_0', type: 'archer' }), 32, 32, { timeMs: 0 });
    assert.equal(hasStyle(archer.log, 'fillStyle', '#4f6b3a'), true, 'капюшон');
    assert.equal(hasStyle(archer.log, 'fillStyle', '#6b4326'), true, 'колчан');
    assert.equal(hasStyle(archer.log, 'strokeStyle', '#c58a4a'), true, 'лук');
    assert.equal(hasStyle(archer.log, 'fillStyle', '#4a7fd6'), true, 'перевязь цветом владельца');
    assert.equal(hasStyle(archer.log, 'fillStyle', '#c8d2dc'), false, 'без стальной кирасы');

    const goblin = makeCanvas(8, 8);
    drawUnitSprite(goblin.canvas.getContext('2d'), makeUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin' }), 32, 32, { timeMs: 0 });
    assert.equal(hasStyle(goblin.log, 'fillStyle', '#7f9a52'), true, 'зелёная кожа');
    assert.equal(hasStyle(goblin.log, 'fillStyle', '#ffd866'), true, 'жёлтые глаза');
    assert.equal(hasStyle(goblin.log, 'fillStyle', '#fff8e7'), true, 'клыки/когти');
    assert.equal(hasStyle(goblin.log, 'fillStyle', '#8a4a8a'), true, 'повязка нейтрала');
    assert.equal(hasStyle(goblin.log, 'fillStyle', '#9aa0a6'), true, 'дубина');
    assert.equal(hasStyle(goblin.log, 'fillStyle', '#4a7fd6'), false, 'чужой цвет не используется');
  });

  it('цвета владельцев: p1 синий, p2 красный, нейтрал фиолетовый', () => {
    for (const [owner, color] of [
      ['p1', '#4a7fd6'],
      ['p2', '#d64a4a'],
      ['neutral', '#8a4a8a'],
    ]) {
      const c = makeCanvas(8, 8);
      drawUnitSprite(c.canvas.getContext('2d'), makeUnit({ id: `${owner}_pikeman_0`, owner, type: 'pikeman' }), 32, 32, { timeMs: 0 });
      assert.equal(hasStyle(c.log, 'fillStyle', color), true, `${owner}: цвет владельца`);
      // подставка под ногами — овальная, цветом владельца
      assert.ok(
        calls(c.log, 'ellipse').some((e) => e.args[0] === 0 && Math.abs(e.args[1] - 16) < 0.01),
        `${owner}: подставка под ногами`
      );
    }
  });

  it('белая обводка подставки — только у текущего юнита', () => {
    const cur = makeCanvas(8, 8);
    drawUnitSprite(cur.canvas.getContext('2d'), makeUnit({ type: 'pikeman' }), 32, 32, { timeMs: 0, isCurrent: true });
    assert.equal(hasStyle(cur.log, 'strokeStyle', '#ffffff'), true);
    const other = makeCanvas(8, 8);
    drawUnitSprite(other.canvas.getContext('2d'), makeUnit({ type: 'pikeman' }), 32, 32, { timeMs: 0, isCurrent: false });
    assert.equal(hasStyle(other.log, 'strokeStyle', '#ffffff'), false);
  });

  it('неизвестный тип — новобранец; null-аргументы и Math.random не бросают', () => {
    const realRandom = Math.random;
    Math.random = () => {
      throw new Error('Math.random вызван в drawUnitSprite!');
    };
    try {
      const c = makeCanvas(8, 8);
      drawUnitSprite(c.canvas.getContext('2d'), makeUnit({ id: 'x_dragon_0', type: 'dragon' }), 32, 32, { timeMs: 0 });
      assert.ok(c.log.length > 30, 'запасной спрайт нарисован');
      assert.equal(hasStyle(c.log, 'fillStyle', '#4a7fd6'), true);
      drawUnitSprite(null, makeUnit(), 32, 32);
      drawUnitSprite(c.canvas.getContext('2d'), null, 32, 32);
    } finally {
      Math.random = realRandom;
    }
  });
});

// ---------- 3. мини-иконки ----------
describe('F2: unit_art — мини-иконки (renderUnitIcon)', { skip: SKIP }, () => {
  const { renderUnitIcon } = unitArt || {};

  it('иконка 24×24 детерминирована и различается для pikeman / archer / goblin', () => {
    const logs = {};
    for (const type of ['pikeman', 'archer', 'goblin']) {
      const a = makeCanvas(24, 24);
      const b = makeCanvas(24, 24);
      renderUnitIcon(a.canvas, type, { owner: 'p1' });
      renderUnitIcon(b.canvas, type, { owner: 'p1' });
      assert.deepEqual(a.log, b.log, `${type}: детерминизм`);
      assert.ok(a.log.length > 25, `${type}: иконка детализирована`);
      logs[type] = a.log;
    }
    assert.notDeepEqual(logs.pikeman, logs.archer);
    assert.notDeepEqual(logs.pikeman, logs.goblin);
    assert.notDeepEqual(logs.archer, logs.goblin);
  });

  it('рамка и плюмаж/бандана иконки — цветом владельца', () => {
    for (const [owner, color] of [
      ['p1', '#4a7fd6'],
      ['p2', '#d64a4a'],
      ['neutral', '#8a4a8a'],
    ]) {
      const c = makeCanvas(24, 24);
      renderUnitIcon(c.canvas, 'pikeman', { owner });
      assert.equal(hasStyle(c.log, 'strokeStyle', color), true, `${owner}: рамка/плюмаж`);
      const g = makeCanvas(24, 24);
      renderUnitIcon(g.canvas, 'goblin', { owner });
      assert.equal(hasStyle(g.log, 'fillStyle', color), true, `${owner}: бандана гоблина`);
    }
    // без владельца — нейтральная рамка, без цветов игроков
    const anon = makeCanvas(24, 24);
    renderUnitIcon(anon.canvas, 'archer');
    assert.equal(hasStyle(anon.log, 'strokeStyle', '#4a7fd6'), false);
    assert.equal(hasStyle(anon.log, 'strokeStyle', '#d64a4a'), false);
    assert.equal(hasStyle(anon.log, 'strokeStyle', 'rgba(255, 255, 255, 0.10)'), true);
  });

  it('иконка масштабируется под размер canvas (24 → 48: scale 2), неизвестный тип безопасен', () => {
    const big = makeCanvas(48, 48);
    renderUnitIcon(big.canvas, 'dragon', { owner: 'p2' });
    assert.ok(
      big.log.some((c) => c.m === 'scale' && Math.abs(c.args[0] - 2) < 1e-9 && Math.abs(c.args[1] - 2) < 1e-9),
      'масштаб 2 для 48×48'
    );
    assert.equal(hasStyle(big.log, 'fillStyle', '#d64a4a'), true, 'запасная иконка с акцентом владельца p2');
    assert.equal(hasStyle(big.log, 'fillStyle', '#c8d2dc'), true, 'шлем новобранца');
  });

  it('null-canvas, canvas без контекста и Math.random не бросают', () => {
    const realRandom = Math.random;
    Math.random = () => {
      throw new Error('Math.random вызван в renderUnitIcon!');
    };
    try {
      renderUnitIcon(null, 'pikeman');
      renderUnitIcon({ width: 24, height: 24, getContext: () => null }, 'pikeman');
      const c = makeCanvas(24, 24);
      renderUnitIcon(c.canvas, 'goblin', { owner: 'neutral' });
      assert.ok(c.log.length > 0);
    } finally {
      Math.random = realRandom;
    }
  });
});

// ---------- 4. render_battle: спрайты, плашка, timeMs ----------
describe('F2: render_battle — спрайты, плашка числа существ, timeMs', { skip: SKIP }, () => {
  const { renderBattle } = battleMod || {};

  it('юнит рисуется спрайтом, число существ — тёмной плашкой внизу клетки с рамкой владельца', () => {
    withFakeDocument(() => {
      const { canvas, log } = makeCanvas(512, 384);
      const battle = makeBattle([makeUnit({ count: 7 })], 'p1_pikeman_0');
      renderBattle(canvas, battle, 'p1', { hideHints: true });
      // клетка (0,0): cx = 32, cy = 32; плашка: pillY = 32 + 32 - 14 - 2 = 48
      const label = calls(log, 'fillText').find((c) => c.args[0] === '7');
      assert.ok(label, 'число существ нарисовано');
      assert.deepEqual(label.args.slice(1), [32, 55.5], 'по центру внизу клетки');
      assert.equal(hasStyle(log, 'fillStyle', 'rgba(20, 24, 15, 0.88)'), true, 'тёмная плашка');
      assert.equal(hasStyle(log, 'strokeStyle', '#4a7fd6'), true, 'рамка плашки цветом владельца');
      assert.equal(hasStyle(log, 'font', 'bold 12px sans-serif'), true);
      // спрайт пикинёра (сталь/золото) присутствует
      assert.equal(hasStyle(log, 'fillStyle', '#eef3f8'), true);
      // старых примитивов (большой круг UNIT_RADIUS=17, число 20px по центру) нет
      assert.equal(hasStyle(log, 'font', 'bold 20px sans-serif'), false);
      assert.equal(hasArc(log, 32, 32, 17, 0.01), false);
    });
  });

  it('многозначное число существ помещается в плашку (ширина по measureText)', () => {
    withFakeDocument(() => {
      const { canvas, log } = makeCanvas(512, 384);
      const battle = makeBattle([makeUnit({ owner: 'p2', count: 12, id: 'p2_archer_0', type: 'archer', pos: { x: 2, y: 1 } })], 'p2_archer_0');
      renderBattle(canvas, battle, 'p1', { hideHints: true });
      // клетка (2,1): cx = 160, cy = 96
      const label = calls(log, 'fillText').find((c) => c.args[0] === '12');
      assert.ok(label, 'текст «12»');
      assert.deepEqual(label.args.slice(1), [160, 119.5]);
      assert.equal(hasStyle(log, 'strokeStyle', '#d64a4a'), true, 'рамка плашки p2');
    });
  });

  it('детерминизм: одинаковый timeMs → одинаковый лог; без fx == timeMs 0', () => {
    withFakeDocument(() => {
      const units = [
        makeUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', pos: { x: 1, y: 1 }, count: 7 }),
        makeUnit({ id: 'p2_archer_0', owner: 'p2', type: 'archer', pos: { x: 5, y: 2 }, count: 4 }),
        makeUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', pos: { x: 6, y: 4 }, count: 3 }),
      ];
      const battle = makeBattle(units, 'p1_pikeman_0');
      const a = makeCanvas(512, 384);
      const b = makeCanvas(512, 384);
      renderBattle(a.canvas, battle, 'p1', { timeMs: 700, hideHints: true });
      renderBattle(b.canvas, battle, 'p1', { timeMs: 700, hideHints: true });
      assert.deepEqual(a.log, b.log, 'кадр воспроизводим');

      const def = makeCanvas(512, 384);
      const zero = makeCanvas(512, 384);
      renderBattle(def.canvas, battle, 'p1', { hideHints: true });
      renderBattle(zero.canvas, battle, 'p1', { timeMs: 0, hideHints: true });
      assert.deepEqual(def.log, zero.log, 'по умолчанию timeMs = 0');

      const later = makeCanvas(512, 384);
      renderBattle(later.canvas, battle, 'p1', { timeMs: 950, hideHints: true });
      assert.notDeepEqual(later.log, zero.log, 'другой timeMs — другой кадр (idle)');
      // все три типа и владельца видны в одном кадре
      assert.equal(hasStyle(zero.log, 'fillStyle', '#4a7fd6'), true);
      assert.equal(hasStyle(zero.log, 'fillStyle', '#d64a4a'), true);
      assert.equal(hasStyle(zero.log, 'fillStyle', '#8a4a8a'), true);
    });
  });

  it('белая обводка текущего юнита: есть у currentUnitId, нет без текущего', () => {
    withFakeDocument(() => {
      const units = [makeUnit({ id: 'p1_pikeman_0', count: 7 })];
      const withCurrent = makeCanvas(512, 384);
      renderBattle(withCurrent.canvas, makeBattle(units, 'p1_pikeman_0'), 'p1', { hideHints: true, timeMs: 0 });
      assert.equal(hasStyle(withCurrent.log, 'strokeStyle', '#ffffff'), true);

      const noCurrent = makeCanvas(512, 384);
      renderBattle(noCurrent.canvas, makeBattle(units, 'missing_unit'), 'p1', { hideHints: true, timeMs: 0 });
      assert.equal(hasStyle(noCurrent.log, 'strokeStyle', '#ffffff'), false);
    });
  });

  it('state боя не мутируется; null-canvas/null-battle безопасны; Math.random не используется', () => {
    withFakeDocument(() => {
      const battle = makeBattle([
        makeUnit({ id: 'p1_pikeman_0', pos: { x: 1, y: 1 } }),
        makeUnit({ id: 'p2_archer_0', owner: 'p2', type: 'archer', pos: { x: 4, y: 2 }, count: 4 }),
        makeUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', pos: { x: 6, y: 3 }, count: 3 }),
      ]);
      const before = JSON.stringify(battle);
      const realRandom = Math.random;
      Math.random = () => {
        throw new Error('Math.random вызван в renderBattle!');
      };
      try {
        const { canvas, log } = makeCanvas(512, 384);
        renderBattle(canvas, battle, 'p1', { timeMs: 400 });
        assert.ok(log.length > 100);
        renderBattle(null, battle, 'p1');
        renderBattle(canvas, null, 'p1');
      } finally {
        Math.random = realRandom;
      }
      assert.equal(JSON.stringify(battle), before);
    });
  });
});

// ---------- 5. render_minimap: портрет и миникарта F2 ----------
describe('F2: render_minimap — детали портрета, миникарты и стражей', { skip: SKIP }, () => {
  const { renderHeroPortrait, renderMinimap } = minimapMod || {};

  it('портрет: сохранены инварианты F1 и добавлены объём/плюмаж/брошь/нащёчники', () => {
    const p1 = makeCanvas(96, 96);
    renderHeroPortrait(p1.canvas, 'p1');
    const again = makeCanvas(96, 96);
    renderHeroPortrait(again.canvas, 'p1');
    assert.deepEqual(p1.log, again.log, 'детерминизм');
    assert.equal(hasStyle(p1.log, 'fillStyle', '#4a7fd6'), true);
    assert.equal(hasStyle(p1.log, 'fillStyle', '#ffd866'), true);
    assert.equal(hasStyle(p1.log, 'fillStyle', '#e6edf5'), true);
    assert.equal(hasStyle(p1.log, 'fillStyle', '#22110e'), true);
    assert.equal(hasStyle(p1.log, 'strokeStyle', '#ffffff'), true);
    assert.ok(hasArc(p1.log, 48, 48, 24, 0.2), 'круг-голова');
    // новые детали: оттенки p1, блик-дуга шлема, складки мантии
    assert.equal(hasStyle(p1.log, 'strokeStyle', '#2f5a9e'), true, 'тень/кант p1');
    assert.equal(hasStyle(p1.log, 'fillStyle', '#8fb4ec'), true, 'самоцвет/светлый оттенок');
    assert.ok(calls(p1.log, 'quadraticCurveTo').length >= 4, 'плюмаж и складки');
    assert.ok(
      calls(p1.log, 'arc').some((c) => Math.abs(c.args[2] - 24 * 0.78) < 0.01),
      'блик-дуга на шлеме'
    );
    assert.ok(p1.log.length > 70, 'портрет стал детальнее');
  });

  it('портрет p2/нейтрала: чужие цвета игроков не используются', () => {
    const p2 = makeCanvas(96, 96);
    renderHeroPortrait(p2.canvas, 'p2');
    assert.equal(hasStyle(p2.log, 'fillStyle', '#d64a4a'), true);
    assert.equal(hasStyle(p2.log, 'fillStyle', '#4a7fd6'), false);
    assert.equal(hasStyle(p2.log, 'strokeStyle', '#2f5a9e'), false);
    assert.equal(hasStyle(p2.log, 'fillStyle', '#f08c8c'), true, 'светлый оттенок p2');

    const anon = makeCanvas(96, 96);
    renderHeroPortrait(anon.canvas, null);
    assert.equal(hasStyle(anon.log, 'fillStyle', '#6b7268'), true);
    assert.equal(hasStyle(anon.log, 'fillStyle', '#4a7fd6'), false);
    assert.equal(hasStyle(anon.log, 'fillStyle', '#d64a4a'), false);
    renderHeroPortrait(null, 'p1');
    renderHeroPortrait({ width: 96, height: 96, getContext: () => null }, 'p1');
  });

  it('миникарта: сохранены полоски владельца, 432 тайла, точки героев и кольцо', () => {
    const state = initialState();
    state.map.tiles[4 * 24 + 3].owner = 'p1';
    state.map.tiles[13 * 24 + 20].owner = 'p2';
    const { canvas, log } = makeCanvas(192, 144);
    renderMinimap(canvas, state, 'p1');

    const covered = new Set();
    for (const c of calls(log, 'fillRect')) {
      if (c.args[2] === 8 && c.args[3] === 8 && c.args[0] % 8 === 0 && c.args[1] % 8 === 0) {
        covered.add(`${c.args[0]},${c.args[1]}`);
      }
    }
    assert.equal(covered.size, 432);
    assert.equal(fillRectWithStyle(log, 29, 32, 3, 8, '#4a7fd6'), true, 'полоска p1 (3,4)');
    assert.equal(fillRectWithStyle(log, 165, 104, 3, 8, '#d64a4a'), true, 'полоска p2 (20,13)');
    assert.equal(fillRectWithStyle(log, 69, 16, 3, 8), false, 'ничья шахта (8,2) без полоски');

    const heroDots = calls(log, 'arc').filter((c) => Math.abs(c.args[2] - 3.8) < 0.001);
    assert.equal(heroDots.length, 2, 'ровно две точки героев r=3.8');
    assert.deepEqual(heroDots[0].args.slice(0, 2), [180, 132], 'сначала соперник');
    assert.deepEqual(heroDots[1].args.slice(0, 2), [12, 12], 'потом свой');
    assert.ok(hasArc(log, 12, 12, 5.6, 0.01), 'кольцо своего героя');
    assert.equal(hasArc(log, 180, 132, 5.6, 0.01), false, 'у соперника кольца нет');
  });

  it('миникарта: лес двухъярусный, у шахты тёмный вход, замок с зубцами и флажком', () => {
    const { canvas, log } = makeCanvas(192, 144);
    renderMinimap(canvas, initialState(), 'p1');
    // лес: фон, средний ярус, светлый ярус, ствол
    assert.equal(hasStyle(log, 'fillStyle', '#23452c'), true);
    assert.equal(hasStyle(log, 'fillStyle', '#2f5a37'), true);
    assert.equal(hasStyle(log, 'fillStyle', '#356b3f'), true);
    assert.equal(hasStyle(log, 'fillStyle', '#5a3d25'), true);
    // шахта: скала и тёмный вход
    assert.equal(hasStyle(log, 'fillStyle', '#7f8487'), true);
    assert.equal(hasStyle(log, 'fillStyle', '#4a4f53'), true);
    assert.equal(hasStyle(log, 'fillStyle', '#ffd866'), true, 'золото/флажок');
    assert.equal(hasStyle(log, 'fillStyle', '#fff3b0'), true, 'блик слитка');
    // город: стены, крыша, ворота, блик крыши
    assert.equal(hasStyle(log, 'fillStyle', '#e2d2a8'), true);
    assert.equal(hasStyle(log, 'fillStyle', '#a23f34'), true);
    assert.equal(hasStyle(log, 'fillStyle', '#5a3a22'), true);
    assert.equal(hasStyle(log, 'fillStyle', '#c25446'), true);
    // корона-маркер героя: p1 в (1,1) → (12,12), полигон начинается с (mx-2.6, my-3.4)
    assert.ok(
      calls(log, 'moveTo').some((c) => Math.abs(c.args[0] - 9.4) < 0.01 && Math.abs(c.args[1] - 8.6) < 0.01),
      'корона-маркер своего героя'
    );
    assert.ok(
      calls(log, 'moveTo').some((c) => Math.abs(c.args[0] - 177.4) < 0.01 && Math.abs(c.args[1] - 128.6) < 0.01),
      'корона-маркер соперника'
    );
  });

  it('миникарта: страж-стрелок отличается от гоблина (и по первому стеку смешанного отряда)', () => {
    // одиночный стрелок (7,4) → px=56, py=32; дуга лука r = 2.24 в (60.32, 36.32)
    const archerState = initialState();
    const a = makeCanvas(192, 144);
    renderMinimap(a.canvas, archerState, 'p1');
    assert.ok(hasArc(a.log, 60.32, 36.32, 2.24, 0.01), 'лук стража-стрелка');
    // одиночный гоблин (4,2) → px=32, py=16; дуги лука нет
    assert.equal(hasArc(a.log, 36.32, 20.32, 2.24, 0.01), false, 'у гоблина лука нет');

    // смешанный отряд (8,3) начинается с гоблина → лук не рисуется от него,
    // а (8,5) тоже с гоблина; меняем первый стек (8,3) на стрелка → появляется лук в (68.32, 28.32)
    const mixed = initialState();
    mixed.map.tiles[3 * 24 + 8].monster.stacks = [
      { type: 'archer', count: 2 },
      { type: 'goblin', count: 5 },
    ];
    const b = makeCanvas(192, 144);
    renderMinimap(b.canvas, mixed, 'p1');
    assert.ok(hasArc(b.log, 68.32, 28.32, 2.24, 0.01), 'стрелок первым стеком → лук');
    assert.notDeepEqual(b.log, a.log, 'картинка зависит от типа первого стека');

    // только гоблинские отряды без стрелков — ни одной дуги лука r = 2.24
    // (в H3 монстров 12: одиночные стрелки (7,4) и (16,13) тоже заменяются гоблинами)
    const goblinOnly = initialState();
    for (const t of goblinOnly.map.tiles) {
      if (t.object === 'monster' && t.monster) {
        if (Array.isArray(t.monster.stacks)) {
          t.monster = { type: 'goblin', count: 5 };
        } else {
          t.monster = { type: 'goblin', count: t.monster.count || 2 };
        }
      }
    }
    const g = makeCanvas(192, 144);
    renderMinimap(g.canvas, goblinOnly, 'p1');
    const bows = calls(g.log, 'arc').filter((c) => Math.abs(c.args[2] - 2.24) < 0.001);
    assert.equal(bows.length, 0, 'у гоблинов дуги лука нет');
  });

  it('миникарта: fx.heroPos двигает маркер, state не мутируется, Math.random не используется', () => {
    const state = initialState();
    const before = JSON.stringify(state);
    const realRandom = Math.random;
    Math.random = () => {
      throw new Error('Math.random вызван в renderMinimap!');
    };
    try {
      const { canvas, log } = makeCanvas(192, 144);
      renderMinimap(canvas, state, 'p1', { heroPos: { p1: { x: 2.5, y: 4 } } });
      assert.ok(hasArc(log, 24, 36, 3.8, 0.01), 'свой герой в дробной позиции');
      assert.equal(hasArc(log, 12, 12, 3.8, 0.01), false, 'старой позиции нет');
      // при движении корона-маркер следует за героем (полигон начинается от mx - 2.6 = 21.4)
      assert.ok(
        calls(log, 'moveTo').some((c) => Math.abs(c.args[0] - 21.4) < 0.01 && Math.abs(c.args[1] - 32.6) < 0.01),
        'корона-маркер на дробной позиции'
      );
    } finally {
      Math.random = realRandom;
    }
    assert.equal(JSON.stringify(state), before);
  });
});

// ---------- 6. render_map: замок, шахта, стражи, кэш ----------
describe('F2: render_map — детали объектов и сохранность кэша', { skip: SKIP }, () => {
  const { renderMap, invalidateMapCache } = mapMod || {};

  it('кэш фона: тот же state не перерисовывает фон; смена владельца/стеков — ровно одна перерисовка', () => {
    invalidateMapCache();
    withFakeDocument((fake) => {
      const state = initialState();
      const main1 = makeCanvas(512, 384);
      renderMap(main1.canvas, state, 'p1');
      assert.equal(fake.canvases.length, 1, 'создан один offscreen-фон');
      const off = fake.canvases[0];
      assert.equal(off.width, 768);
      assert.equal(off.height, 576);
      assert.equal(off.contexts, 1);

      const main2 = makeCanvas(512, 384);
      renderMap(main2.canvas, state, 'p1');
      assert.equal(fake.canvases.length, 1, 'новый offscreen не создавался');
      assert.equal(off.contexts, 1, 'фон не перерисовывался при той же подписи');
      assert.deepEqual(main1.log, main2.log, 'кадр карты детерминирован');

      // смена владельца шахты (3,4) → одна перерисовка фона
      state.map.tiles[4 * 24 + 3].owner = 'p1';
      renderMap(main1.canvas, state, 'p1');
      assert.equal(fake.canvases.length, 1);
      assert.equal(off.contexts, 2, 'фон перерисован один раз');
      const lenAfterOwner = off.log.length;

      // смена состава стража (8,3) → ещё одна перерисовка (monsterKey учитывает стеки)
      state.map.tiles[3 * 24 + 8].monster.stacks[0].count = 4;
      renderMap(main1.canvas, state, 'p1');
      assert.equal(off.contexts, 3, 'подпись карты учитывает стеки');
      assert.ok(off.log.length > lenAfterOwner);

      // invalidateMapCache → принудительная перерисовка в новом offscreen
      invalidateMapCache();
      renderMap(main1.canvas, state, 'p1');
      assert.equal(fake.canvases.length, 2, 'после сброса создан новый offscreen');
      assert.equal(fake.canvases[1].contexts, 1);
      assert.equal(off.contexts, 3, 'старый offscreen больше не трогается');
    });
  });

  it('статика карты: замок с башнями, шахта со штольней, гоблин с дубиной, бейджи 7 и 8', () => {
    invalidateMapCache();
    withFakeDocument((fake) => {
      const state = initialState();
      const main = makeCanvas(512, 384);
      renderMap(main.canvas, state, 'p1');
      const off = fake.canvases[0];
      const log = off.log;

      // замок: стены/крыши/решётка/флажки
      assert.equal(hasStyle(log, 'fillStyle', '#e2d2a8'), true, 'стены замка');
      assert.equal(hasStyle(log, 'fillStyle', '#a23f34'), true, 'крыши башен');
      assert.equal(hasStyle(log, 'fillStyle', '#c25446'), true, 'блики крыш');
      assert.equal(hasStyle(log, 'fillStyle', '#ffe28a'), true, 'окна-бойницы');
      // шахта: деревянная крепь, тёмный вход, золото
      assert.equal(hasStyle(log, 'fillStyle', '#5a3d25'), true, 'крепь штольни');
      assert.equal(hasStyle(log, 'fillStyle', '#7c2523'), true, 'тёмный вход/окантовка');
      assert.equal(hasStyle(log, 'fillStyle', '#ffd866'), true, 'золотой слиток');
      assert.equal(hasStyle(log, 'fillStyle', '#fff3b0'), true, 'блик слитка');
      // гоблин-страж: дубина, клыки, глаза
      assert.equal(hasStyle(log, 'fillStyle', '#8a6a44'), true, 'дубина гоблина');
      assert.equal(hasStyle(log, 'fillStyle', '#fff8e7'), true, 'клыки/зубы');
      // стрелок-страж (7,4): капюшон-треугольник и колчан
      assert.ok(calls(log, 'rotate').some((c) => Math.abs(c.args[0] - 0.28) < 0.001), 'колчан стрелка-стража');
      // бейджи только у смешанных отрядов: (8,3) → 7, (8,5) → 8; у одиночных нет
      const texts = calls(log, 'fillText').map((c) => String(c.args[0]));
      assert.ok(texts.includes('7'), 'бейдж отряда (8,3) = 7');
      assert.ok(texts.includes('8'), 'бейдж отряда (8,5) = 8');
      assert.equal(texts.includes('3'), false, 'у одиночного гоблина ×3 бейджа нет');
      assert.equal(texts.includes('2'), false, 'у одиночного стрелка ×2 бейджа нет');
    });
  });

  it('стрелок-страж и гоблин-страж рисуются по-разному (тип из первого стека)', () => {
    invalidateMapCache();
    const goblinState = initialState();
    for (const t of goblinState.map.tiles) {
      if (t.object === 'monster') t.monster = { type: 'goblin', count: 3 };
    }
    let goblinLog = null;
    withFakeDocument((fake) => {
      renderMap(makeCanvas(512, 384).canvas, goblinState, 'p1');
      goblinLog = fake.canvases[0].log;
    });
    invalidateMapCache();
    const mixedFirstArcher = initialState();
    mixedFirstArcher.map.tiles[3 * 24 + 8].monster = {
      stacks: [
        { type: 'archer', count: 2 },
        { type: 'goblin', count: 5 },
      ],
    };
    let archerLog = null;
    withFakeDocument((fake) => {
      renderMap(makeCanvas(512, 384).canvas, mixedFirstArcher, 'p1');
      archerLog = fake.canvases[0].log;
    });
    assert.ok(goblinLog && archerLog);
    assert.notDeepEqual(archerLog, goblinLog, 'разные типы стражей → разный фон');
    assert.equal(hasStyle(goblinLog, 'strokeStyle', '#f0dfb8'), false, 'у гоблинов нет лука');
    assert.equal(hasStyle(archerLog, 'strokeStyle', '#f0dfb8'), true, 'у стрелка-стража есть лук');
    assert.equal(hasStyle(archerLog, 'fillStyle', '#8a6a44'), true, 'у гоблинов в смешанном отряде всё ещё дубина');
  });

  it('динамический слой карты (герои) рисуется поверх кэша; fx.heroPos двигает героя', () => {
    invalidateMapCache();
    withFakeDocument(() => {
      const state = initialState();
      const a = makeCanvas(512, 384);
      renderMap(a.canvas, state, 'p1');
      assert.equal(hasArc(a.log, 32 + 16, 32 + 16, 8.5, 0.01), true, 'герой p1 в (1,1)');
      const b = makeCanvas(512, 384);
      renderMap(b.canvas, state, 'p1', { heroPos: { p1: { x: 2.5, y: 3 } }, disableHighlight: true });
      const cx = 2.5 * 32 + 16;
      const cy = 3 * 32 + 16;
      assert.equal(hasArc(b.log, cx, cy, 8.5, 0.01), true, 'герой в дробной позиции');
      assert.equal(hasArc(b.log, 32, 32, 8.5, 0.01), false, 'старой позиции нет');
    });
  });

  it('state не мутируется; Math.random и время в render_map.js не используются', () => {
    invalidateMapCache();
    withFakeDocument(() => {
      const state = initialState();
      const before = JSON.stringify(state);
      const realRandom = Math.random;
      Math.random = () => {
        throw new Error('Math.random вызван в renderMap!');
      };
      try {
        const { canvas, log } = makeCanvas(512, 384);
        renderMap(canvas, state, 'p1', { hoverTile: { x: 4, y: 2, attack: true } });
        assert.ok(log.length > 10);
      } finally {
        Math.random = realRandom;
      }
      assert.equal(JSON.stringify(state), before);
    });
  });
});

// ---------- 7. статические проверки клиента, стилей и детерминизма ----------
describe('F2: статические проверки', () => {
  it('unit_art.js: нет Math.random, часов, таймеров и DOM', () => {
    const src = readPublic('unit_art.js');
    assert.equal(/Math\.random\s*\(/.test(src), false, 'без Math.random');
    assert.equal(/performance\.now\s*\(/.test(src), false, 'без performance.now');
    assert.equal(/Date\.now\s*\(/.test(src), false, 'без Date.now');
    assert.equal(/setTimeout\s*\(|setInterval\s*\(|requestAnimationFrame\s*\(/.test(src), false, 'без таймеров');
    assert.equal(/\bdocument\./.test(src), false, 'без document');
    assert.equal(/\bwindow\./.test(src), false, 'без window');
    assert.match(src, /export function drawUnitSprite\(/);
    assert.match(src, /export function renderUnitIcon\(/);
    assert.match(src, /export function idlePose\(/);
    assert.match(src, /export function idlePhaseOf\(/);
  });

  it('render_battle.js: импорт unit_art, timeMs, плашка; старых примитивов и Math.random нет', () => {
    const src = readPublic('render_battle.js');
    assert.match(src, /import \{ drawUnitSprite \} from '\.\/unit_art\.js'/, 'импорт спрайтов');
    assert.match(src, /const timeMs = Number\.isFinite\(anim\.timeMs\) \? anim\.timeMs : 0;/, 'timeMs по умолчанию 0');
    assert.match(src, /drawUnitSprite\(ctx, unit, cx, cy, \{ timeMs, isCurrent, color: ownerColor \}\)/, 'вызов спрайта');
    assert.match(src, /drawHitPoints\(ctx, unit\.count, cx, cy, unit\.owner, ownerColor\)/, 'плашка с числом существ');
    assert.match(src, /countPill: 'rgba\(20, 24, 15, 0\.88\)'/, 'тёмная плашка');
    assert.equal(/function drawPikemanSpear|function drawGoblinEars|function drawGoblinTeeth|function drawArcherBow/.test(src), false);
    assert.equal(/Math\.random\s*\(/.test(src), false);
    assert.equal(/performance\.now\s*\(|Date\.now\s*\(/.test(src), false);
    // инварианты E5 (magic.test.js) на месте
    for (const token of ['spellTargets', 'spellAlly', 'spellEnemy', 'hoverAlly']) {
      assert.ok(src.includes(token), `render_battle.js сохраняет ${token}`);
    }
  });

  it('client.js: импорт иконок и иконки в очереди хода и панели героя', () => {
    const client = readPublic('client.js');
    assert.match(client, /import \{ renderUnitIcon \} from '\.\/unit_art\.js'/);
    const orderStart = client.indexOf('function renderBattleOrder(');
    const orderEnd = client.indexOf('function renderHeroPanel(');
    assert.ok(orderStart !== -1 && orderEnd > orderStart);
    const order = client.slice(orderStart, orderEnd);
    assert.match(order, /'order-icon'/, 'canvas иконки в чипе');
    assert.match(order, /renderUnitIcon\(icon, unit\.type, \{ owner: unit\.owner, color: playerColors\[unit\.owner\] \}\)/, 'иконка чипа по типу, владельцу и цвету');
    assert.match(order, /unit\.type \+ ' ' \+ unit\.count \+ ' \(' \+ unit\.owner \+ '\)'/, 'текст чипа сохранён');
    assert.match(order, /'order-chip-label'/);
    assert.match(order, /lastOrderKey/, 'кэш DOM очереди');
    assert.match(order, /order-chip--current/, 'подсветка текущего чипа сохранена');

    const heroStart = client.indexOf('function renderHeroPanel(');
    const heroEnd = client.indexOf('function collectFx(');
    assert.ok(heroStart !== -1 && heroEnd > heroStart);
    const hero = client.slice(heroStart, heroEnd);
    assert.match(hero, /'army-icon'/, 'canvas иконки в строке армии');
    assert.match(hero, /renderUnitIcon\(icon, stack\.type, \{\s*owner: view\.playerId,\s*color: playerColors\[view\.playerId\],\s*\}\)/, 'иконка стека по типу, игроку и цвету');
    assert.match(hero, /label\.textContent = stack\.label/, 'название стека сохранено');
    assert.match(hero, /lastHeroViewKey/, 'кэш панели героя сохранён');
  });

  it('client.js: idle-цикл — только бой, видимая вкладка, без reduced-motion и анимаций', () => {
    const client = readPublic('client.js');
    for (const fn of ['idleAllowed', 'stopIdleLoop', 'renderIdleFrame', 'idleTick', 'syncIdleLoop']) {
      assert.match(client, new RegExp(`function ${fn}\\(`), `есть ${fn}`);
    }
    const allowedStart = client.indexOf('function idleAllowed(');
    const allowedEnd = client.indexOf('function stopIdleLoop(');
    const allowed = client.slice(allowedStart, allowedEnd);
    for (const gate of [
      /state\.phase === 'battle'/,
      /state\.battle/,
      /!gameOver/,
      /!isAnimating/,
      /!decorFx/,
      /!reducedMotion/,
      /!document\.hidden/,
    ]) {
      assert.match(allowed, gate, `гейт ${gate}`);
    }
  });

  it('client.js: idle-кадр не трогает DOM/сервер и не поднимает animationLock', () => {
    const client = readPublic('client.js');
    const idleStart = client.indexOf('function renderIdleFrame(');
    const idleEnd = client.indexOf('function syncIdleLoop(');
    assert.ok(idleStart !== -1 && idleEnd > idleStart);
    const idle = client.slice(idleStart, idleEnd);
    assert.equal(/socket\.emit/.test(idle), false, 'idle не шлёт события');
    assert.equal(/renderAll\s*\(/.test(idle), false, 'idle не вызывает renderAll');
    assert.equal(/renderStatus\s*\(|renderHeroPanel\s*\(|renderBattleOrder\s*\(/.test(idle), false, 'idle не трогает панели');
    assert.equal(/isAnimating\s*=/.test(idle), false, 'idle не меняет isAnimating');
    assert.equal(/animation_complete/.test(idle), false);
    assert.match(idle, /renderBattle\(battleCanvas, state\.battle, myPlayerId, outFx \|\| undefined\)/, 'перерисовывается только бой');
    assert.match(idle, /collectFx\(null\)/);
    // синхронизация цикла встроена в жизненный цикл
    const renderAllStart = client.indexOf('function renderAll(');
    const renderAllEnd = client.indexOf('function canvasPoint(');
    assert.match(client.slice(renderAllStart, renderAllEnd), /syncIdleLoop\(\);/, 'renderAll синхронизирует idle');
    const cancelStart = client.indexOf('function cancelActiveAnimation(');
    const cancelEnd = client.indexOf('function beginAnimation(');
    assert.match(client.slice(cancelStart, cancelEnd), /stopIdleLoop\(\);/, 'отмена анимации останавливает idle');
    assert.match(client, /visibilitychange/, 'пересинхронизация при смене видимости вкладки');
    assert.match(client, /get idleRunning\(\)/, 'tbsDebug.idleRunning');
    assert.match(client, /get idleFrames\(\)/, 'tbsDebug.idleFrames');
  });

  it('client.js: timeMs для боя — now() или 0 при reduced-motion; collectFx в renderAll', () => {
    const client = readPublic('client.js');
    assert.match(client, /merged\.timeMs = reducedMotion \? 0 : now\(\);/, 'timeMs инжектится в бой');
    assert.match(client, /!Number\.isFinite\(merged\.timeMs\)/, 'явный timeMs не перетирается');
    const fxStart = client.indexOf('function collectFx(');
    const fxEnd = client.indexOf('function renderAll(');
    assert.ok(fxStart !== -1 && fxEnd > fxStart);
    const collect = client.slice(fxStart, fxEnd);
    assert.match(collect, /state\.phase === 'battle' && state\.battle/);
    assert.match(collect, /hoverFx && !fx \? \{ hoverTile: hoverFx \} : \{\}/, 'hover сохранён');
    // порядок «соперник → свой» и прочие инварианты F1 не сломаны
    assert.match(client.slice(-200), /renderStatus\(\);\s*renderHeroPanel\(\);/);
  });

  it('style.css: стили иконок очереди и панели героя добавлены, адаптив на месте', () => {
    const css = readPublic('style.css');
    for (const cls of ['.order-icon', '.order-chip-label', '.army-icon']) {
      assert.ok(css.includes(cls), `есть ${cls}`);
    }
    const chipBlock = css.slice(css.indexOf('.order-chip {'), css.indexOf('.order-chip--p1'));
    assert.match(chipBlock, /display:\s*inline-flex/);
    assert.match(chipBlock, /align-items:\s*center/);
    const nameBlock = css.slice(css.indexOf('.army-name {'), css.indexOf('.army-count'));
    assert.match(nameBlock, /display:\s*inline-flex/);
    assert.ok(css.includes('@media (max-width: 700px)'), 'адаптив сохранён');
  });
});
