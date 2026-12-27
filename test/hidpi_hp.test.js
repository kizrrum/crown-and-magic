// Автотесты ступени G3: резкая HD-графика (буферы Canvas под devicePixelRatio)
// и полоски HP/MP (модель public/hp_view.js, topHp в server/battle.js).
// Проверяют чистые модули public/canvas_scale.js, public/hp_view.js, рендеры
// render_map/render_battle/render_minimap на увеличенных канвах, hero_view.js,
// серверные фолбэки topHp и статическую связку с client.js/index.html/style.css.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const engine = require('../server/engine');
const battleLogic = require('../server/battle');

let scaleMod = null;
let hpMod = null;
let heroView = null;
let minimap = null;
let mapMod = null;
let battleMod = null;
try {
  scaleMod = require('../public/canvas_scale.js');
  hpMod = require('../public/hp_view.js');
  heroView = require('../public/hero_view.js');
  minimap = require('../public/render_minimap.js');
  mapMod = require('../public/render_map.js');
  battleMod = require('../public/render_battle.js');
} catch (err) {
  scaleMod = null;
  hpMod = null;
  heroView = null;
  minimap = null;
  mapMod = null;
  battleMod = null;
}

const SKIP =
  scaleMod && hpMod && heroView && minimap && mapMod && battleMod
    ? false
    : 'нужен Node 20.19+/22+ (require ES-модулей public/canvas_scale.js, hp_view.js, рендеров)';

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const readPublic = (name) => fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');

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
        getContext() {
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
const transforms = (log) => calls(log, 'setTransform');
const hasStyle = (log, prop, value) =>
  log.some((c) => c.m === 'set:' + prop && c.args[0] === value);

function makeUnit(over = {}) {
  return {
    id: 'p1_pikeman_0',
    owner: 'p1',
    type: 'pikeman',
    count: 7,
    initialCount: 10,
    pos: { x: 0, y: 0 },
    hp: 5,
    topHp: 5,
    damage: 5,
    attack: 5,
    defense: 5,
    moveRange: 3,
    range: 1,
    initiative: 6,
    hasMoved: false,
    hasActed: false,
    retaliated: false,
    defending: false,
    ...over,
  };
}

function makeBattle(units, currentUnitId) {
  return {
    attackerId: 'p1',
    defenderId: 'neutral',
    grid: { width: 8, height: 6 },
    round: 1,
    mana: { p1: 9, p2: 9 },
    currentUnitId: currentUnitId === undefined ? (units[0] && units[0].id) || null : currentUnitId,
    units,
  };
}

// ---------- 1. canvas_scale.js: чистые функции ----------
describe('G3: canvas_scale.js — масштаб буфера Canvas', { skip: SKIP }, () => {
  const {
    MAX_CANVAS_SCALE,
    normalizeDpr,
    readDevicePixelRatio,
    renderScale,
    bufferSize,
    canvasScaleOf,
    applyCanvasScale,
    logicalSizeOf,
    syncCanvasBuffer,
  } = scaleMod || {};

  it('normalizeDpr: dpr 2 → 2, мусор → 1, ниже 1 → 1, выше потолка → MAX_CANVAS_SCALE', () => {
    assert.equal(MAX_CANVAS_SCALE, 4);
    assert.equal(normalizeDpr(2), 2);
    assert.equal(normalizeDpr(1.5), 1.5);
    assert.equal(normalizeDpr(0.5), 1, 'дробное меньше 1 не уменьшает буфер');
    assert.equal(normalizeDpr(9), MAX_CANVAS_SCALE, 'потолок 4');
    for (const bad of [0, -2, NaN, null, undefined, 'abc', {}]) {
      assert.equal(normalizeDpr(bad), 1, `мусор ${String(bad)} → 1`);
    }
  });

  it('readDevicePixelRatio: без window и с мусором → 1, с dpr → значение', () => {
    assert.equal(readDevicePixelRatio(null), 1);
    assert.equal(readDevicePixelRatio(undefined), 1);
    assert.equal(readDevicePixelRatio({}), 1);
    assert.equal(readDevicePixelRatio({ devicePixelRatio: 2 }), 2);
    assert.equal(readDevicePixelRatio({ devicePixelRatio: 0 }), 1);
  });

  it('renderScale: dpr × растяжение CSS, скрытая канва → только dpr, потолок 4', () => {
    assert.equal(renderScale(512, 512, 2), 2, 'dpr 2 без растяжения');
    assert.equal(renderScale(512, 1024, 2), 4, 'dpr 2 × растяжение 2 = 4 (потолок)');
    assert.equal(renderScale(512, 1024, 1), 2);
    assert.equal(renderScale(512, 2048, 2), 4, 'ограничение MAX_CANVAS_SCALE');
    assert.equal(renderScale(512, 0, 2), 2, 'панель скрыта → только dpr');
    assert.equal(renderScale(512, NaN, 2), 2);
    assert.equal(renderScale(512, 256, 1), 1, 'меньше логического — не уменьшаем');
    assert.equal(renderScale(0, 512, 2), 2, 'битый логический размер → dpr');
  });

  it('bufferSize: logical × scale, минимум 1', () => {
    assert.equal(bufferSize(512, 2), 1024);
    assert.equal(bufferSize(160, 2), 320);
    assert.equal(bufferSize(96, 1.5), 144);
    assert.equal(bufferSize(0, 2), 1);
    assert.equal(bufferSize(512, NaN), 1);
  });

  it('canvasScaleOf: буфер / логический размер, фолбэк 1', () => {
    assert.equal(canvasScaleOf({ width: 1024 }, 512), 2);
    assert.equal(canvasScaleOf({ width: 512 }, 512), 1);
    assert.equal(canvasScaleOf({ width: 256 }, 512), 1, 'меньше логического → 1');
    assert.equal(canvasScaleOf({ width: 4096 }, 512), 4, 'потолок 4');
    assert.equal(canvasScaleOf(null, 512), 1);
    assert.equal(canvasScaleOf({ width: 512 }, 0), 1);
  });

  it('applyCanvasScale: scale 1 не трогает контекст, scale 2 → setTransform(2,0,0,2,0,0)', () => {
    const { canvas, log } = makeCanvas(512, 384);
    const ctx = canvas.getContext('2d');
    assert.equal(applyCanvasScale(ctx, 1), false);
    assert.equal(transforms(log).length, 0, 'при scale 1 лог вызовов не меняется');
    assert.equal(applyCanvasScale(ctx, 2), true);
    assert.deepEqual(transforms(log)[0].args, [2, 0, 0, 2, 0, 0]);
    assert.equal(applyCanvasScale(null, 2), false);
    assert.equal(applyCanvasScale({}, 2), false, 'без setTransform — безопасно');
  });

  it('logicalSizeOf: dataset важнее фолбэка, без dataset — фолбэк или сам буфер', () => {
    const withDs = { width: 1024, height: 768, dataset: { logicalWidth: '512', logicalHeight: '384' } };
    assert.deepEqual(logicalSizeOf(withDs), { width: 512, height: 384 });
    const noDs = { width: 512, height: 384 };
    assert.deepEqual(logicalSizeOf(noDs), { width: 512, height: 384 });
    assert.deepEqual(logicalSizeOf({ width: 1024, height: 768 }, 512, 384), { width: 512, height: 384 });
    assert.deepEqual(logicalSizeOf({ dataset: { logicalWidth: '160', logicalHeight: '120' } }), {
      width: 160,
      height: 120,
    });
  });

  it('syncCanvasBuffer: буфер = logical × scale, dataset логических размеров, повтор без изменений', () => {
    const canvas = { width: 512, height: 384, dataset: {} };
    const first = syncCanvasBuffer(canvas, 512, 384, 2, 512);
    assert.equal(first.scale, 2);
    assert.equal(canvas.width, 1024);
    assert.equal(canvas.height, 768);
    assert.equal(canvas.dataset.logicalWidth, '512');
    assert.equal(canvas.dataset.logicalHeight, '384');
    assert.equal(canvas.dataset.scale, '2');
    assert.equal(first.changed, true, 'буфер изменился');

    const second = syncCanvasBuffer(canvas, 512, 384, 2, 512);
    assert.equal(second.changed, false, 'повторный вызов не переписывает буфер');

    // растяжение CSS до 1024 px при dpr 2 → scale 4, буфер 2048×1536
    const stretched = syncCanvasBuffer(canvas, 512, 384, 2, 1024);
    assert.equal(stretched.scale, 4);
    assert.equal(canvas.width, 2048);
    assert.equal(canvas.height, 1536);
    assert.equal(stretched.changed, true);

    // пропорции сохраняются и при дробном масштабе (192×144 × 1.5 = 288×216)
    const mini = { width: 0, height: 0 };
    syncCanvasBuffer(mini, 192, 144, 1.5, 192);
    assert.equal(mini.width, 288);
    assert.equal(mini.height, 216);

    // битые аргументы не ломают канву
    assert.deepEqual(syncCanvasBuffer({ width: 512, height: 384 }, 0, 384, 2, 512), {
      width: 0,
      height: 0,
      scale: 1,
      changed: false,
    });
    assert.deepEqual(syncCanvasBuffer(null, 512, 384, 2, 512), {
      width: 0,
      height: 0,
      scale: 1,
      changed: false,
    });
  });
});

// ---------- 2. hp_view.js: модель HP стеков и полосок ----------
describe('G3: hp_view.js — HP стеков и полоски', { skip: SKIP }, () => {
  const {
    HERO_MAX_HP_HINT,
    HERO_MAX_MANA_HINT,
    BAR_COLORS,
    unitHp,
    unitTopHp,
    stackHp,
    stackMaxHp,
    hpRatio,
    barLevel,
    barColor,
    stackBar,
    valueBar,
  } = hpMod || {};

  it('UI-хинты синхронны с сервером: HP 100 (hero.hp старта), мана 9 (START_MANA)', () => {
    assert.equal(HERO_MAX_HP_HINT, 100);
    assert.equal(HERO_MAX_MANA_HINT, battleLogic.START_MANA);
    const state = engine.createInitialState('g3');
    assert.equal(state.players[0].hero.hp, HERO_MAX_HP_HINT, 'стартовое hp героя');
    assert.equal(state.players[0].hero.mana, HERO_MAX_MANA_HINT, 'стартовая мана героя');
  });

  it('unitHp/unitTopHp: фолбэки для старых и битых данных', () => {
    assert.equal(unitHp({ hp: 5 }), 5);
    assert.equal(unitHp({ hp: 0 }), 1);
    assert.equal(unitHp({ hp: 'x' }), 1);
    assert.equal(unitHp(null), 1);
    assert.equal(unitTopHp({ hp: 5, topHp: 3 }), 3);
    assert.equal(unitTopHp({ hp: 5 }), 5, 'без topHp — полное hp');
    assert.equal(unitTopHp({ hp: 5, topHp: 0 }), 5, 'topHp 0 невозможен для живого стека');
    assert.equal(unitTopHp({ hp: 5, topHp: 9 }), 5, 'topHp больше hp → hp');
    assert.equal(unitTopHp({ hp: 5, topHp: 2.5 }), 5, 'нецелый topHp → hp');
  });

  it('stackHp = (count − 1) × hp + topHp; stackMaxHp = max(count, initialCount) × hp', () => {
    assert.equal(stackHp(makeUnit({ count: 7, hp: 5, topHp: 5 })), 35);
    assert.equal(stackHp(makeUnit({ count: 7, hp: 5, topHp: 3 })), 33, 'верхнее существо ранено');
    assert.equal(stackHp(makeUnit({ count: 1, hp: 4, topHp: 1 })), 1);
    assert.equal(stackHp(makeUnit({ count: 0 })), 0, 'пустой стек');
    assert.equal(stackHp(null), 0);

    assert.equal(stackMaxHp(makeUnit({ count: 7, initialCount: 10, hp: 5 })), 50);
    assert.equal(stackMaxHp(makeUnit({ count: 12, initialCount: 10, hp: 5 })), 60, 'аномалия: count > initialCount');
    assert.equal(stackMaxHp({ count: 7, hp: 5 }), 35, 'без initialCount — потолок = count');
    assert.equal(stackMaxHp(makeUnit({ count: 0, initialCount: 10, hp: 5 })), 50);
    assert.equal(stackMaxHp(null), 0);
  });

  it('hpRatio и пороги цвета: 1.0 → high, 0.5 → mid, 0.1 → low', () => {
    assert.equal(hpRatio(makeUnit({ count: 10, initialCount: 10, hp: 5, topHp: 5 })), 1);
    assert.equal(hpRatio(makeUnit({ count: 5, initialCount: 10, hp: 5, topHp: 5 })), 0.5);
    assert.equal(hpRatio(makeUnit({ count: 1, initialCount: 10, hp: 5, topHp: 5 })), 0.1);
    assert.equal(hpRatio(null), 0);
    assert.equal(hpRatio({ count: 0 }), 0);

    assert.equal(barLevel(1), 'high');
    assert.equal(barLevel(0.6), 'high', 'граница 0.6 — ещё high');
    assert.equal(barLevel(0.59), 'mid');
    assert.equal(barLevel(0.3), 'mid', 'граница 0.3 — ещё mid');
    assert.equal(barLevel(0.29), 'low');
    assert.equal(barLevel(0), 'low');
    assert.equal(barLevel(NaN), 'low');
    assert.equal(barColor(1), BAR_COLORS.high);
    assert.equal(barColor(0.5), BAR_COLORS.mid);
    assert.equal(barColor(0.1), BAR_COLORS.low);
  });

  it('stackBar: hp/max/percent/level/color/text; valueBar нормализует и обрезает', () => {
    const mid = stackBar(makeUnit({ count: 5, initialCount: 10, hp: 5, topHp: 5 }));
    assert.deepEqual(mid, {
      hp: 25,
      max: 50,
      ratio: 0.5,
      percent: 50,
      level: 'mid',
      color: BAR_COLORS.mid,
      text: '25/50',
    });

    const hero = valueBar(100, 100);
    assert.equal(hero.percent, 100);
    assert.equal(hero.level, 'high');
    assert.equal(hero.text, '100/100');

    const partial = valueBar(3, 9);
    assert.equal(partial.percent, 33);
    assert.equal(partial.level, 'mid');

    const over = valueBar(150, 100);
    assert.equal(over.ratio, 1, 'доля обрезается до 1');
    assert.equal(over.percent, 100);

    const broken = valueBar(NaN, 0);
    assert.equal(broken.ratio, 0);
    assert.equal(broken.percent, 0);
    assert.equal(broken.text, '—');
    assert.equal(valueBar(-5, 9).ratio, 0, 'отрицательное значение → 0');
  });
});

// ---------- 3. server/battle.js: topHp и фолбэки ----------
describe('G3: server/battle.js — topHp в BattleUnit', { skip: SKIP }, () => {
  it('createBattle: topHp = hp у всех юнитов (стек полон)', () => {
    const state = engine.createInitialState('g3');
    const battle = battleLogic.createBattle(state, 'p1', 'neutral', {
      monster: { type: 'goblin', count: 3 },
    });
    assert.ok(battle.units.length >= 2);
    for (const unit of battle.units) {
      assert.equal(unit.topHp, unit.hp, `topHp = hp у ${unit.id}`);
    }
  });

  it('normalizeBattle: старый снапшот без topHp получает полное hp, идемпотентно', () => {
    const old = {
      attackerId: 'p1',
      defenderId: 'neutral',
      grid: { width: 8, height: 6 },
      mana: { p1: 9, p2: 9 },
      units: [
        {
          id: 'p1_pikeman_0',
          owner: 'p1',
          type: 'pikeman',
          count: 8,
          initialCount: 10,
          pos: { x: 0, y: 3 },
          hp: 5,
          damage: 5,
          attack: 5,
          defense: 5,
          initiative: 6,
          range: 1,
          moveRange: 3,
          hasMoved: false,
          hasActed: false,
          retaliated: false,
          defending: false,
        },
      ],
      currentUnitId: 'p1_pikeman_0',
      round: 1,
    };

    const normalized = battleLogic.normalizeBattle(old);
    assert.notEqual(normalized, old, 'снапшот без topHp нормализуется копией');
    assert.equal('topHp' in old.units[0], false, 'вход не мутируется');
    assert.equal(normalized.units[0].topHp, 5);
    assert.equal(battleLogic.normalizeBattle(normalized), normalized, 'идемпотентность');
  });

  it('normalizeBattle: валидный topHp сохраняется, битый — заменяется на hp', () => {
    const mk = (topHp) => ({
      attackerId: 'p1',
      defenderId: 'neutral',
      grid: { width: 8, height: 6 },
      mana: { p1: 9, p2: 9 },
      units: [makeUnit({ topHp })],
      currentUnitId: 'p1_pikeman_0',
      round: 1,
    });

    const ok = mk(3);
    assert.equal(battleLogic.normalizeBattle(ok), ok, 'валидный бой возвращается тем же объектом');
    assert.equal(battleLogic.normalizeBattle(mk(3)).units[0].topHp, 3);

    assert.equal(battleLogic.normalizeBattle(mk(9)).units[0].topHp, 5, 'topHp > hp → hp');
    assert.equal(battleLogic.normalizeBattle(mk(0)).units[0].topHp, 5, 'topHp 0 → hp');
    assert.equal(battleLogic.normalizeBattle(mk(undefined)).units[0].topHp, 5, 'нет topHp → hp');
  });

  it('heal поднимает верхнее существо до полного hp (topHp = hp)', () => {
    const battle = makeBattle([
      makeUnit({ count: 8, initialCount: 10, hp: 5, topHp: 2 }),
      makeUnit({ id: 'p2_pikeman_0', owner: 'p2', pos: { x: 7, y: 3 } }),
    ]);
    const res = battleLogic.applyBattleAction(battle, 'p1', {
      type: 'spell',
      unitId: 'p1_pikeman_0',
      spell: 'heal',
      targetId: 'p1_pikeman_0',
    });
    assert.equal(res.ok, true);
    const healed = res.battle.units.find((u) => u.id === 'p1_pikeman_0');
    assert.equal(healed.count, 10, 'стек вылечен до потолка initialCount');
    assert.equal(healed.topHp, 5, 'верхнее существо вылечено полностью');
    assert.equal(battle.units[0].topHp, 2, 'входной бой не мутирован');
  });
});

// ---------- 4. рендеры: масштаб буфера и полоска HP стека ----------
describe('G3: рендеры — буфер × scale и полоска HP', { skip: SKIP }, () => {
  const { renderBattle } = battleMod || {};
  const { renderMap } = mapMod || {};
  const { renderMinimap, renderHeroPortrait } = minimap || {};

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

  it('render_battle: буфер 1024×768 → setTransform(2) и clearRect в логических 512×384', () => {
    withFakeDocument((fake) => {
      const { canvas, log } = makeCanvas(1024, 768);
      const battle = makeBattle([makeUnit({ count: 7 })]);
      renderBattle(canvas, battle, 'p1', { hideHints: true });
      assert.deepEqual(transforms(log)[0].args, [2, 0, 0, 2, 0, 0], 'контекст отмасштабирован');
      const clears = calls(log, 'clearRect');
      assert.deepEqual(clears[0].args, [0, 0, 512, 384], 'очистка логического кадра, а не буфера');
      assert.equal(fake.canvases.length, 1, 'offscreen-сетка создана');
      assert.equal(fake.canvases[0].width, 1024, 'сетка в том же масштабе');
      assert.equal(fake.canvases[0].height, 768);
      const bgT = transforms(fake.canvases[0].log);
      assert.deepEqual(bgT[0].args, [2, 0, 0, 2, 0, 0], 'фон тоже рисуется с масштабом');
      // фон-кэш растянут из буфера 1024×768 в логические 512×384
      const blit = calls(log, 'drawImage')[0];
      assert.deepEqual(blit.args.slice(1), [0, 0, 512, 384]);
    });
  });

  it('render_battle: канва 512×384 (scale 1) — setTransform не вызывается (регресс старых тестов)', () => {
    withFakeDocument(() => {
      const { canvas, log } = makeCanvas(512, 384);
      renderBattle(canvas, makeBattle([makeUnit({ count: 7 })]), 'p1', { hideHints: true });
      assert.equal(transforms(log).length, 0);
      assert.deepEqual(calls(log, 'clearRect')[0].args, [0, 0, 512, 384]);
    });
  });

  it('render_battle: полоска HP над плашкой — полный стек, половина и цвет по порогам', () => {
    withFakeDocument(() => {
      // Полный стек: 10 из 10 существ → заливка на всю ширину, высокий уровень
      const full = makeCanvas(512, 384);
      renderBattle(full.canvas, makeBattle([makeUnit({ count: 10, initialCount: 10 })]), 'p1', {
        hideHints: true,
      });
      const barX = 32 - 20; // cx = 32, ширина полоски 40
      const barY = 32 + 32 - 14 - 2 - 4 - 2; // над плашкой (pillH 14, отступ 2)
      assert.equal(barY, 42);
      assert.equal(fillRectWithStyle(full.log, barX, barY, 40, 4, 'rgba(20, 24, 15, 0.8)'), true, 'тёмная подложка');
      assert.equal(fillRectWithStyle(full.log, barX, barY, 40, 4, '#5fd35f'), true, 'полная заливка high');
      const stroke = calls(full.log, 'strokeRect').find((c) => c.args[0] === barX + 0.5 && c.args[1] === barY + 0.5);
      assert.ok(stroke, 'рамка полоски');
      assert.deepEqual(stroke.args.slice(2), [39, 3]);

      // Половина стека: 5 из 10 → заливка 20 px, средний уровень
      const half = makeCanvas(512, 384);
      renderBattle(half.canvas, makeBattle([makeUnit({ count: 5, initialCount: 10 })]), 'p1', {
        hideHints: true,
      });
      assert.equal(fillRectWithStyle(half.log, barX, barY, 20, 4, '#ffd866'), true, 'половинная заливка mid');
      assert.equal(fillRectWithStyle(half.log, barX, barY, 40, 4, '#5fd35f'), false, 'полной заливки нет');

      // Раненое верхнее существо (topHp 1 из 5) при том же count: 21 из 50 → 17 px, mid
      const hurt = makeCanvas(512, 384);
      renderBattle(
        hurt.canvas,
        makeBattle([makeUnit({ count: 5, initialCount: 10, hp: 5, topHp: 1 })]),
        'p1',
        { hideHints: true }
      );
      assert.equal(fillRectWithStyle(hurt.log, barX, barY, 17, 4, '#ffd866'), true, 'topHp учитывается в доле');
    });
  });

  it('render_map: буфер 1024×768 → масштаб 2, фон кэшируется в том же масштабе', () => {
    withFakeDocument((fake) => {
      const state = engine.createInitialState('g3');
      const { canvas, log } = makeCanvas(1024, 768);
      renderMap(canvas, state, 'p1');
      assert.deepEqual(transforms(log)[0].args, [2, 0, 0, 2, 0, 0]);
      assert.deepEqual(calls(log, 'clearRect')[0].args, [0, 0, 512, 384]);
      assert.equal(fake.canvases.length, 1);
      assert.equal(fake.canvases[0].width, 1536, 'фон мира 24×18 в масштабе 2');
      assert.equal(fake.canvases[0].height, 1152);
      assert.deepEqual(transforms(fake.canvases[0].log)[0].args, [2, 0, 0, 2, 0, 0]);
      assert.deepEqual(calls(log, 'drawImage')[0].args.slice(1), [0, 0, 768, 576]);
    });
  });

  it('render_minimap / renderHeroPortrait: буфер ×2 → масштаб 2 и логические размеры', () => {
    const state = engine.createInitialState('g3');

    const mini = makeCanvas(384, 288);
    renderMinimap(mini.canvas, state, 'p1');
    assert.deepEqual(transforms(mini.log)[0].args, [2, 0, 0, 2, 0, 0]);
    assert.deepEqual(calls(mini.log, 'clearRect')[0].args, [0, 0, 192, 144]);

    const portrait = makeCanvas(192, 192);
    renderHeroPortrait(portrait.canvas, 'p1', 'blue');
    assert.deepEqual(transforms(portrait.log)[0].args, [2, 0, 0, 2, 0, 0]);
    assert.deepEqual(calls(portrait.log, 'clearRect')[0].args, [0, 0, 96, 96]);

    // scale 1 (логические канвы) — поведение прежнее, setTransform не вызывается
    const plainMini = makeCanvas(192, 144);
    renderMinimap(plainMini.canvas, state, 'p1');
    assert.equal(transforms(plainMini.log).length, 0);
    const plainPortrait = makeCanvas(96, 96);
    renderHeroPortrait(plainPortrait.canvas, 'p1', 'blue');
    assert.equal(transforms(plainPortrait.log).length, 0);
  });
});

// ---------- 5. hero_view.js: HP/мана героя и полоски стеков ----------
describe('G3: hero_view.js — полоски HP/маны', { skip: SKIP }, () => {
  const { getHeroView } = heroView || {};

  it('старт p1: HP 100/100 (high), мана 9/9 (high), полосок стеков вне боя нет', () => {
    const state = engine.createInitialState('g3');
    const view = getHeroView(state, 'p1');
    assert.equal(view.hp, 100);
    assert.equal(view.hpText, '100/100');
    assert.equal(view.hpBar.percent, 100);
    assert.equal(view.hpBar.level, 'high');
    assert.equal(view.mana, 9);
    assert.equal(view.manaText, '9/9');
    assert.equal(view.manaBar.percent, 100);
    assert.equal(view.army[0].hpBar, null, 'вне боя потери по стекам неизвестны');
  });

  it('раненый герой и пустая мана: проценты и уровни цветов', () => {
    const state = engine.createInitialState('g3');
    state.players[0].hero.hp = 20;
    state.players[0].hero.mana = 3;
    const view = getHeroView(state, 'p1');
    assert.equal(view.hpText, '20/100');
    assert.equal(view.hpBar.percent, 20);
    assert.equal(view.hpBar.level, 'low');
    assert.equal(view.manaText, '3/9');
    assert.equal(view.manaBar.percent, 33);
    assert.equal(view.manaBar.level, 'mid');
  });

  it('в бою мана берётся из battle.mana, а стеки получают hpBar', () => {
    const state = engine.createInitialState('g3');
    state.players[0].hero.mana = 9;
    state.phase = 'battle';
    state.battle = makeBattle([
      makeUnit({ id: 'p1_pikeman_0', count: 5, initialCount: 10, hp: 5, topHp: 5 }),
      makeUnit({ id: 'p2_pikeman_0', owner: 'p2', count: 9, initialCount: 10, hp: 5, topHp: 5, pos: { x: 7, y: 3 } }),
    ]);
    state.battle.mana = { p1: 6, p2: 9 };

    const view = getHeroView(state, 'p1');
    assert.equal(view.mana, 6, 'в бою показывается боевая мана');
    assert.equal(view.manaText, '6/9');
    assert.equal(view.army.length, 1, 'только свои стеки');
    const bar = view.army[0].hpBar;
    assert.ok(bar, 'полоска HP стека в бою');
    assert.equal(bar.hp, 25);
    assert.equal(bar.max, 50);
    assert.equal(bar.percent, 50);
    assert.equal(bar.level, 'mid');
    assert.equal(bar.text, '25/50');
  });

  it('битые данные героя: hpBar/manaBar = null, тексты «—»', () => {
    const state = engine.createInitialState('g3');
    delete state.players[0].hero.hp;
    delete state.players[0].hero.mana;
    const view = getHeroView(state, 'p1');
    assert.equal(view.hp, null);
    assert.equal(view.hpBar, null);
    assert.equal(view.hpText, '—');
    assert.equal(view.mana, null);
    assert.equal(view.manaBar, null);
    assert.equal(view.manaText, '—');
  });
});

// ---------- 6. статика: новые модули чистые, клиент/разметка/стили подключены ----------
describe('G3: статические проверки клиента', { skip: SKIP }, () => {
  it('canvas_scale.js и hp_view.js: без Math.random, часов и таймеров', () => {
    const BAD = /Math\.random\s*\(|Date\.now\s*\(|performance\.now\s*\(|setTimeout\s*\(|setInterval\s*\(/;
    assert.equal(BAD.test(readPublic('canvas_scale.js')), false, 'canvas_scale.js чистый');
    assert.equal(BAD.test(readPublic('hp_view.js')), false, 'hp_view.js чистый');
  });

  it('client.js: импорт новых модулей, syncCanvasBuffers в renderAll, tbsDebug.canvasScale', () => {
    const client = readPublic('client.js');
    assert.match(client, /from '\.\/canvas_scale\.js'/, 'импорт canvas_scale.js');
    assert.match(client, /from '\.\/hp_view\.js'/, 'импорт hp_view.js');
    assert.match(client, /function syncCanvasBuffers\(/, 'есть syncCanvasBuffers');
    assert.match(client, /function watchCanvasScale\(/, 'есть watchCanvasScale');
    assert.match(client, /get canvasScale\(\)/, 'tbsDebug.canvasScale');
    assert.match(client, /aria-valuenow/, 'полоски доступны для скринридеров');

    const renderAllStart = client.indexOf('function renderAll(');
    const renderAllBody = client.slice(renderAllStart, client.indexOf('function canvasPoint('));
    assert.match(renderAllBody, /syncCanvasBuffers\(\);/, 'renderAll пересобирает буферы перед рендером');

    const pointStart = client.indexOf('function canvasPoint(');
    const pointBody = client.slice(pointStart, client.indexOf('function myBattleUnit('));
    assert.match(pointBody, /logicalSizeOf\(canvas\)/, 'клик переводится в логические px');
    assert.doesNotMatch(pointBody, /canvas\.width \/ rect\.width/, 'старый DPR-смещённый расчёт удалён');
  });

  it('index.html: полоски HP/маны героя и маны в бою; атрибуты канв логические', () => {
    const html = readPublic('index.html');
    for (const id of [
      'hero-hp-bar',
      'hero-hp-fill',
      'hero-hp-text',
      'hero-mana-bar',
      'hero-mana-fill',
      'hero-mana-text',
      'battle-mana-bar',
      'battle-mana-fill',
    ]) {
      assert.match(html, new RegExp(`id="${id}"`), `в index.html есть #${id}`);
    }
    assert.match(html, /id="minimap-canvas"[^>]*width="192"[^>]*height="144"/, 'миникарта 192×144');
    assert.match(html, /id="hero-portrait"[^>]*width="96"[^>]*height="96"/, 'портрет 96×96');
    assert.match(html, /aria-valuemin="0"/, 'роль progressbar размечена');
    assert.match(html, /class="battle-mana-wrap"/, 'подпись маны в обёртке с полоской');
  });

  it('style.css: стили полосок HP/маны и полоски стека', () => {
    const css = readPublic('style.css');
    for (const cls of [
      '.hero-vitals',
      '.stat-bar',
      '.stat-bar-track',
      '.stat-bar-fill--high',
      '.stat-bar-fill--mid',
      '.stat-bar-fill--low',
      '.stat-bar-fill--mana',
      '.army-hp',
      '.battle-mana-wrap',
    ]) {
      assert.ok(css.includes(cls), `в style.css есть ${cls}`);
    }
    for (const color of ['#5fd35f', '#ffd866', '#ff5a4a']) {
      assert.ok(css.includes(color), `цвет ${color} синхронен с hp_view.js`);
    }
  });
});
