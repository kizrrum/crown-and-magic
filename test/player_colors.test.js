// Автотесты ступени G1, шаг G1.2: цвета игроков (blue, red, green, gold).
// Сервер: players[].color, действие choose_color, проверка color_taken/bad_action,
// фолбэк для старых снапшотов без color. Клиент: чистый public/player_colors.js,
// цвета из state в render_map/render_minimap/unit_art/render_battle и проводка client.js.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const engine = require('../server/engine');

let playerColors = null;
let mapMod = null;
let minimapMod = null;
let unitArt = null;
let battleRender = null;
try {
  playerColors = require('../public/player_colors.js');
  mapMod = require('../public/render_map.js');
  minimapMod = require('../public/render_minimap.js');
  unitArt = require('../public/unit_art.js');
  battleRender = require('../public/render_battle.js');
} catch (err) {
  playerColors = null;
}

const SKIP =
  playerColors && mapMod && minimapMod && unitArt && battleRender
    ? false
    : 'нужен Node 20.19+/22+ (require ES-модулей public/*.js)';
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function player(state, id) {
  return state.players.find((p) => p.id === id);
}

function tileAt(state, x, y) {
  return state.map.tiles[y * state.map.width + x];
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

const hasStyle = (log, prop, value) =>
  log.some((c) => c.m === 'set:' + prop && c.args[0] === value);

const countStyle = (log, prop, value) =>
  log.filter((c) => c.m === 'set:' + prop && c.args[0] === value).length;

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
      current === color
    ) {
      return true;
    }
  }
  return false;
}

function styledCall(log, prop, value, method, checkArgs) {
  let current = null;
  for (const c of log) {
    if (c.m === 'set:' + prop) current = c.args[0];
    else if (c.m === method && current === value && checkArgs(c.args)) return true;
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

// ============================================================================
// 1. Сервер: цвета игроков и choose_color
// ============================================================================
describe('G1.2: сервер — цвета игроков и choose_color', () => {
  it('createInitialState: p1.color = blue, p2.color = red; палитра из 4 цветов', () => {
    const state = engine.createInitialState('pc-init');
    assert.equal(player(state, 'p1').color, 'blue');
    assert.equal(player(state, 'p2').color, 'red');
    assert.equal(state.players[0].color, 'blue');
    assert.equal(state.players[1].color, 'red');
  });

  it('успешная смена цвета: копия state, actionSeq += 1, герой и очки не меняются', () => {
    const state = engine.createInitialState('pc-ok');
    const before = clone(state);
    const res = engine.applyAction(state, 'p1', { type: 'choose_color', color: 'green' });
    assert.equal(res.ok, true, res.reason);
    assert.equal(res.state.players[0].color, 'green');
    assert.equal(res.state.players[1].color, 'red');
    assert.equal(res.state.actionSeq, 1);
    assert.notEqual(res.state, state);
    assert.notEqual(res.state.players[0], state.players[0]);
    assert.deepEqual(state, before);
    assert.deepEqual(res.state.players[0].hero, state.players[0].hero);
    assert.equal(res.state.players[0].hero.movePoints, 8);
  });

  it('повторный выбор своего цвета разрешён и увеличивает actionSeq', () => {
    const state = engine.createInitialState('pc-same');
    const res = engine.applyAction(state, 'p1', { type: 'choose_color', color: 'blue' });
    assert.equal(res.ok, true, res.reason);
    assert.equal(res.state.players[0].color, 'blue');
    assert.equal(res.state.actionSeq, 1);
  });

  it('цвет соперника занят: color_taken, state не мутирован; после освобождения цвет доступен', () => {
    let state = engine.createInitialState('pc-taken');
    const before = clone(state);
    const taken = engine.applyAction(state, 'p1', { type: 'choose_color', color: 'red' });
    assert.deepEqual(taken, { ok: false, reason: 'color_taken' });
    assert.deepEqual(state, before);

    state = engine.applyAction(state, 'p1', { type: 'choose_color', color: 'green' }).state;
    state = engine.applyAction(state, 'p1', { type: 'end_turn' }).state;
    assert.equal(state.currentPlayerId, 'p2');
    assert.deepEqual(
      engine.applyAction(state, 'p2', { type: 'choose_color', color: 'green' }),
      { ok: false, reason: 'color_taken' }
    );

    // p2 уходит с red на blue; p1 после своего хода может занять освободившийся red
    state = engine.applyAction(state, 'p2', { type: 'choose_color', color: 'blue' }).state;
    assert.equal(player(state, 'p2').color, 'blue');
    state = engine.applyAction(state, 'p2', { type: 'end_turn' }).state;
    const red = engine.applyAction(state, 'p1', { type: 'choose_color', color: 'red' });
    assert.equal(red.ok, true, red.reason);
    assert.equal(player(red.state, 'p1').color, 'red');
    assert.equal(player(red.state, 'p2').color, 'blue');
  });

  it('невалидный цвет: bad_action для отсутствующего, не-строки, неизвестного и с неверным регистром', () => {
    const state = engine.createInitialState('pc-bad');
    const before = clone(state);
    for (const action of [
      { type: 'choose_color' },
      { type: 'choose_color', color: null },
      { type: 'choose_color', color: '' },
      { type: 'choose_color', color: 'purple' },
      { type: 'choose_color', color: 'BLUE' },
      { type: 'choose_color', color: 123 },
      { type: 'choose_color', color: {} },
    ]) {
      assert.deepEqual(engine.applyAction(state, 'p1', action), {
        ok: false,
        reason: 'bad_action',
      });
    }
    for (const color of engine.PLAYER_COLORS) {
      assert.equal(typeof color, 'string');
      assert.equal(
        engine.applyAction(state, 'p1', { type: 'choose_color', color }).ok,
        color !== 'red'
      );
    }
    assert.deepEqual(state, before);
  });

  it('очередь хода и фаза: not_your_turn / wrong_phase', () => {
    const state = engine.createInitialState('pc-turn');
    assert.deepEqual(engine.applyAction(state, 'p2', { type: 'choose_color', color: 'green' }), {
      ok: false,
      reason: 'not_your_turn',
    });

    const battle = clone(state);
    battle.phase = 'battle';
    assert.deepEqual(engine.applyAction(battle, 'p1', { type: 'choose_color', color: 'green' }), {
      ok: false,
      reason: 'wrong_phase',
    });

    const over = clone(state);
    over.phase = 'gameOver';
    assert.deepEqual(engine.applyAction(over, 'p1', { type: 'choose_color', color: 'green' }), {
      ok: false,
      reason: 'wrong_phase',
    });
  });

  it('старый снапшот без color: занятость определяется фолбэками blue/red', () => {
    const state = engine.createInitialState('pc-legacy');
    delete state.players[0].color;
    delete state.players[1].color;

    assert.deepEqual(engine.applyAction(state, 'p1', { type: 'choose_color', color: 'red' }), {
      ok: false,
      reason: 'color_taken',
    });
    const p2Turn = clone(state);
    p2Turn.currentPlayerId = 'p2';
    assert.deepEqual(engine.applyAction(p2Turn, 'p2', { type: 'choose_color', color: 'blue' }), {
      ok: false,
      reason: 'color_taken',
    });

    const green = engine.applyAction(state, 'p1', { type: 'choose_color', color: 'green' });
    assert.equal(green.ok, true, green.reason);
    assert.equal(player(green.state, 'p1').color, 'green');
    assert.equal(player(green.state, 'p2').color, undefined);
    // p2 без color по-прежнему эффективно red и не может занять green
    const p2After = clone(green.state);
    p2After.currentPlayerId = 'p2';
    assert.deepEqual(engine.applyAction(p2After, 'p2', { type: 'choose_color', color: 'green' }), {
      ok: false,
      reason: 'color_taken',
    });
  });

  it('невалидный color в старом снапшоте трактуется как фолбэк blue/red для занятости', () => {
    const state = engine.createInitialState('pc-invalid-legacy');
    state.players[0].color = 'violet';
    state.players[1].color = 42;
    state.currentPlayerId = 'p2';
    assert.deepEqual(engine.applyAction(state, 'p2', { type: 'choose_color', color: 'blue' }), {
      ok: false,
      reason: 'color_taken',
    });
    const ok = engine.applyAction(state, 'p2', { type: 'choose_color', color: 'gold' });
    assert.equal(ok.ok, true, ok.reason);
    assert.equal(player(ok.state, 'p2').color, 'gold');
    // p1 с невалидным цветом всё ещё эффективно blue — red/green/gold свободны
    const next = clone(ok.state);
    next.currentPlayerId = 'p1';
    assert.equal(engine.applyAction(next, 'p1', { type: 'choose_color', color: 'green' }).ok, true);
  });

  it('выбор цвета не тратит очки движения и сохраняется после end_turn', () => {
    let state = engine.createInitialState('pc-move');
    const moved = engine.applyAction(state, 'p1', { type: 'move_hero', to: { x: 6, y: 1 } });
    assert.equal(moved.ok, true, moved.reason);
    assert.equal(player(moved.state, 'p1').hero.movePoints, 3);

    const chosen = engine.applyAction(moved.state, 'p1', { type: 'choose_color', color: 'gold' });
    assert.equal(chosen.ok, true, chosen.reason);
    assert.equal(player(chosen.state, 'p1').color, 'gold');
    assert.equal(player(chosen.state, 'p1').hero.movePoints, 3);

    const ended = engine.applyAction(chosen.state, 'p1', { type: 'end_turn' });
    assert.equal(ended.ok, true, ended.reason);
    assert.equal(player(ended.state, 'p1').color, 'gold');
    assert.equal(player(ended.state, 'p2').color, 'red');
    assert.equal(player(ended.state, 'p1').hero.movePoints, 8);
    assert.equal(ended.state.currentPlayerId, 'p2');
  });
});

// ============================================================================
// 2. Чистый модуль public/player_colors.js
// ============================================================================
describe('G1.2: public/player_colors.js — палитра и фолбэки', { skip: SKIP }, () => {
  const P = playerColors ? playerColors.PLAYER_PALETTES : {};

  it('список из 4 цветов синхронизирован с сервером; blue/red сохраняют старые значения', () => {
    assert.deepEqual([...playerColors.PLAYER_COLOR_NAMES], ['blue', 'red', 'green', 'gold']);
    assert.deepEqual([...playerColors.PLAYER_COLOR_NAMES], [...engine.PLAYER_COLORS]);
    assert.deepEqual({ ...playerColors.DEFAULT_PLAYER_COLORS }, { ...engine.DEFAULT_PLAYER_COLORS });
    assert.deepEqual({ ...playerColors.DEFAULT_PLAYER_COLORS }, { p1: 'blue', p2: 'red' });

    assert.equal(P.blue.base, '#4a7fd6');
    assert.equal(P.blue.light, '#9fc0ff');
    assert.equal(P.blue.dark, '#2c4f8f');
    assert.equal(P.blue.shade.dark, '#2f5a9e');
    assert.equal(P.blue.shade.light, '#8fb4ec');
    assert.equal(P.red.base, '#d64a4a');
    assert.equal(P.red.light, '#ff9f9f');
    assert.equal(P.red.dark, '#8f2c2c');
    assert.equal(P.red.shade.dark, '#9c3030');
    assert.equal(P.red.shade.light, '#f08c8c');
  });

  it('у всех 4 палитр есть base/light/dark/shade/ui и уникальный base', () => {
    const hex = /^#[0-9a-f]{6}$/i;
    const bases = new Set();
    for (const name of playerColors.PLAYER_COLOR_NAMES) {
      const pal = P[name];
      assert.ok(pal, name);
      for (const key of ['base', 'light', 'dark']) {
        assert.match(pal[key], hex, `${name}.${key}`);
      }
      assert.match(pal.shade.dark, hex, `${name}.shade.dark`);
      assert.match(pal.shade.light, hex, `${name}.shade.light`);
      assert.match(pal.ui.background, hex, `${name}.ui.background`);
      assert.match(pal.ui.text, hex, `${name}.ui.text`);
      bases.add(pal.base);
    }
    assert.equal(bases.size, 4, 'базовые цвета игроков различимы');
  });

  it('isPlayerColor / normalizePlayerColor / paletteForPlayer: валидация и фолбэки', () => {
    for (const name of ['blue', 'red', 'green', 'gold']) {
      assert.equal(playerColors.isPlayerColor(name), true);
      assert.equal(playerColors.normalizePlayerColor(name, 'p1'), name);
      assert.equal(playerColors.paletteForPlayer(name, 'p2'), P[name]);
    }
    for (const bad of [undefined, null, '', 'purple', 'BLUE', 123, {}]) {
      assert.equal(playerColors.isPlayerColor(bad), false);
      assert.equal(playerColors.normalizePlayerColor(bad, 'p1'), 'blue');
      assert.equal(playerColors.normalizePlayerColor(bad, 'p2'), 'red');
      assert.equal(playerColors.normalizePlayerColor(bad, 'neutral'), null);
    }
    assert.equal(playerColors.paletteForPlayer(null, 'p1'), P.blue);
    assert.equal(playerColors.paletteForPlayer('purple', 'p2'), P.red);
    assert.equal(playerColors.paletteForPlayer('green', null), P.green);
    assert.equal(playerColors.paletteForPlayer(null, null), null);
  });

  it('playerColorFor / playerColorMap / playerPaletteMap читают state с фолбэками', () => {
    const state = engine.createInitialState('pc-module');
    state.players[0].color = 'green';
    state.players[1].color = 'gold';
    const before = clone(state);
    assert.equal(playerColors.playerColorFor(state, 'p1'), 'green');
    assert.equal(playerColors.playerColorFor(state, 'p2'), 'gold');
    assert.equal(playerColors.playerColorFor(state, 'neutral'), null);
    assert.deepEqual(playerColors.playerColorMap(state), { p1: 'green', p2: 'gold' });
    assert.deepEqual(playerColors.playerPaletteMap(state), { p1: P.green, p2: P.gold });
    assert.deepEqual(state, before, 'state не мутируется');

    const legacy = engine.createInitialState('pc-module-legacy');
    delete legacy.players[0].color;
    delete legacy.players[1].color;
    assert.deepEqual(playerColors.playerColorMap(legacy), { p1: 'blue', p2: 'red' });
    assert.deepEqual(playerColors.playerPaletteMap(legacy), { p1: P.blue, p2: P.red });

    const invalid = engine.createInitialState('pc-module-invalid');
    invalid.players[0].color = 'violet';
    invalid.players[1].color = null;
    assert.deepEqual(playerColors.playerColorMap(invalid), { p1: 'blue', p2: 'red' });

    assert.deepEqual(playerColors.playerColorMap(null), { p1: 'blue', p2: 'red' });
    assert.deepEqual(playerColors.playerPaletteMap(undefined), { p1: P.blue, p2: P.red });
  });

  it('модуль чистый: без DOM, Math.random, таймеров и времени; нужные экспорты на месте', () => {
    const src = readPublic('player_colors.js');
    assert.equal(/Math\.random\s*\(/.test(src), false, 'без Math.random');
    assert.equal(/\bdocument\b/.test(src), false, 'без DOM');
    assert.equal(/\bwindow\b/.test(src), false, 'без window');
    assert.equal(/performance\.now\s*\(|Date\.now\s*\(/.test(src), false, 'без времени');
    assert.equal(/setTimeout\s*\(|setInterval\s*\(|requestAnimationFrame\s*\(/.test(src), false, 'без таймеров');
    assert.match(src, /export const PLAYER_COLOR_NAMES/);
    assert.match(src, /export const PLAYER_PALETTES/);
    assert.match(src, /export function normalizePlayerColor\(/);
    assert.match(src, /export function paletteForPlayer\(/);
    assert.match(src, /export function playerColorMap\(/);
    assert.match(src, /export function playerPaletteMap\(/);
  });
});

// ============================================================================
// 3. render_map.js — цвета из state и кэш фона
// ============================================================================
describe('G1.2: render_map — цвета героев и флагов из state', { skip: SKIP }, () => {
  const P = playerColors ? playerColors.PLAYER_PALETTES : {};

  function mapState(id) {
    const state = engine.createInitialState(id);
    tileAt(state, 3, 4).owner = 'p1';
    tileAt(state, 12, 7).owner = 'p2';
    return state;
  }

  it('герои и флаги шахт рисуются цветами p1/p2 из state', () => {
    mapMod.invalidateMapCache();
    withFakeDocument((fake) => {
      const state = mapState('pc-map-colors');
      state.players[0].color = 'green';
      state.players[1].color = 'gold';

      const main = makeCanvas(512, 384);
      mapMod.renderMap(main.canvas, state, 'p1', { disableHighlight: true });

      // Герои на основном canvas.
      assert.equal(hasStyle(main.log, 'fillStyle', P.green.base), true, 'герой p1 — green');
      assert.equal(hasStyle(main.log, 'fillStyle', P.gold.base), true, 'герой p2 — gold');
      assert.equal(hasStyle(main.log, 'fillStyle', P.blue.base), false, 'синий p1 не используется');
      assert.equal(hasStyle(main.log, 'fillStyle', P.red.base), false, 'красный p2 не используется');

      // Флаги владельцев шахт попали в статический фон offscreen-canvas.
      const bg = fake.canvases[0];
      assert.ok(bg, 'фон создан в offscreen-canvas');
      assert.equal(hasStyle(bg.log, 'fillStyle', P.green.base), true, 'флаг p1 — green');
      assert.equal(hasStyle(bg.log, 'fillStyle', P.gold.base), true, 'флаг p2 — gold');
    });
    mapMod.invalidateMapCache();
  });

  it('старый state без color: фолбэк blue/red для героев и флагов', () => {
    mapMod.invalidateMapCache();
    withFakeDocument((fake) => {
      const state = mapState('pc-map-legacy');
      delete state.players[0].color;
      delete state.players[1].color;

      const main = makeCanvas(512, 384);
      mapMod.renderMap(main.canvas, state, 'p1', { disableHighlight: true });
      assert.equal(hasStyle(main.log, 'fillStyle', P.blue.base), true, 'герой p1 — blue');
      assert.equal(hasStyle(main.log, 'fillStyle', P.red.base), true, 'герой p2 — red');
      assert.equal(hasStyle(main.log, 'fillStyle', P.green.base), false);
      assert.equal(hasStyle(main.log, 'fillStyle', P.gold.base), false);

      const bg = fake.canvases[0];
      assert.equal(hasStyle(bg.log, 'fillStyle', P.blue.base), true, 'флаг p1 — blue');
      assert.equal(hasStyle(bg.log, 'fillStyle', P.red.base), true, 'флаг p2 — red');
    });
    mapMod.invalidateMapCache();
  });

  it('смена цвета игрока сбрасывает кэш статического фона (флаг перерисовывается)', () => {
    mapMod.invalidateMapCache();
    withFakeDocument((fake) => {
      const state = mapState('pc-map-cache-color');
      tileAt(state, 12, 7).owner = null; // в фоне только флаг p1
      const main = makeCanvas(512, 384);
      mapMod.renderMap(main.canvas, state, 'p1', { disableHighlight: true });
      const bg = fake.canvases[0];
      assert.equal(hasStyle(bg.log, 'fillStyle', P.blue.base), true, 'сначала флаг p1 синий');
      assert.equal(hasStyle(bg.log, 'fillStyle', P.red.base), false, 'красного в фоне ещё нет');

      state.players[0].color = 'red';
      state.players[1].color = 'green';
      mapMod.renderMap(main.canvas, state, 'p1', { disableHighlight: true });
      assert.equal(hasStyle(bg.log, 'fillStyle', P.red.base), true, 'после смены цвета фон перерисован с red');
    });
    mapMod.invalidateMapCache();
  });

  it('смена владельца шахты p1 → p2 сбрасывает кэш фона (полный id владельца в подписи)', () => {
    mapMod.invalidateMapCache();
    withFakeDocument((fake) => {
      const state = mapState('pc-map-cache-owner');
      tileAt(state, 12, 7).owner = null; // только одна шахта p1
      const main = makeCanvas(512, 384);
      mapMod.renderMap(main.canvas, state, 'p1', { disableHighlight: true });
      const bg = fake.canvases[0];
      assert.equal(hasStyle(bg.log, 'fillStyle', P.blue.base), true);
      assert.equal(hasStyle(bg.log, 'fillStyle', P.red.base), false);

      tileAt(state, 3, 4).owner = 'p2';
      mapMod.renderMap(main.canvas, state, 'p1', { disableHighlight: true });
      assert.equal(hasStyle(bg.log, 'fillStyle', P.red.base), true, 'флаг p2 перерисован красным');
    });
    mapMod.invalidateMapCache();
  });
});

// ============================================================================
// 4. render_minimap.js — миникарта и портрет
// ============================================================================
describe('G1.2: render_minimap — цвета из state и портрет', { skip: SKIP }, () => {
  const P = playerColors ? playerColors.PLAYER_PALETTES : {};

  it('миникарта: полоски владельцев шахт и маркеры героев используют цвета state', () => {
    const state = engine.createInitialState('pc-minimap');
    state.players[0].color = 'green';
    state.players[1].color = 'gold';
    tileAt(state, 3, 4).owner = 'p1';
    tileAt(state, 20, 13).owner = 'p2';

    const view = makeCanvas(192, 144);
    minimapMod.renderMinimap(view.canvas, state, 'p1');
    assert.equal(fillRectWithStyle(view.log, 29, 32, 3, 8, P.green.base), true, 'полоска p1 — green');
    assert.equal(fillRectWithStyle(view.log, 165, 104, 3, 8, P.gold.base), true, 'полоска p2 — gold');
    assert.equal(fillRectWithStyle(view.log, 29, 32, 3, 8, P.blue.base), false);

    // Герои: p1 в (1,1) → (12,12), p2 в (22,16) → (180,132), радиус 3.8.
    assert.equal(
      styledCall(
        view.log,
        'fillStyle',
        P.green.base,
        'arc',
        (a) => Math.abs(a[0] - 12) < 0.01 && Math.abs(a[1] - 12) < 0.01 && Math.abs(a[2] - 3.8) < 0.01
      ),
      true,
      'маркер героя p1 — green'
    );
    assert.equal(
      styledCall(
        view.log,
        'fillStyle',
        P.gold.base,
        'arc',
        (a) => Math.abs(a[0] - 180) < 0.01 && Math.abs(a[1] - 132) < 0.01 && Math.abs(a[2] - 3.8) < 0.01
      ),
      true,
      'маркер героя p2 — gold'
    );
  });

  it('миникарта: старый state без color даёт blue/red', () => {
    const state = engine.createInitialState('pc-minimap-legacy');
    delete state.players[0].color;
    delete state.players[1].color;
    tileAt(state, 3, 4).owner = 'p1';
    tileAt(state, 20, 13).owner = 'p2';

    const view = makeCanvas(192, 144);
    minimapMod.renderMinimap(view.canvas, state, 'p1');
    assert.equal(fillRectWithStyle(view.log, 29, 32, 3, 8, P.blue.base), true, 'полоска p1 — blue');
    assert.equal(fillRectWithStyle(view.log, 165, 104, 3, 8, P.red.base), true, 'полоска p2 — red');
    assert.equal(hasStyle(view.log, 'fillStyle', P.green.base), false);
  });

  it('портрет: явный цвет задаёт base и shade; старый вызов без цвета — blue/red', () => {
    const green = makeCanvas(96, 96);
    minimapMod.renderHeroPortrait(green.canvas, 'p1', 'green');
    assert.equal(hasStyle(green.log, 'fillStyle', P.green.base), true, 'плюмаж/мантия/круг green');
    assert.equal(hasStyle(green.log, 'strokeStyle', P.green.shade.dark), true, 'кант green shade.dark');
    assert.equal(hasStyle(green.log, 'fillStyle', P.green.shade.light), true, 'блик green shade.light');
    assert.equal(hasStyle(green.log, 'fillStyle', P.blue.base), false);

    const gold = makeCanvas(96, 96);
    minimapMod.renderHeroPortrait(gold.canvas, 'p2', 'gold');
    assert.equal(hasStyle(gold.log, 'fillStyle', P.gold.base), true);
    assert.equal(hasStyle(gold.log, 'strokeStyle', P.gold.shade.dark), true);
    assert.equal(hasStyle(gold.log, 'fillStyle', P.gold.shade.light), true);

    const oldP1 = makeCanvas(96, 96);
    minimapMod.renderHeroPortrait(oldP1.canvas, 'p1');
    assert.equal(hasStyle(oldP1.log, 'fillStyle', P.blue.base), true);
    assert.equal(hasStyle(oldP1.log, 'strokeStyle', P.blue.shade.dark), true);
    assert.equal(hasStyle(oldP1.log, 'fillStyle', P.blue.shade.light), true);

    const oldP2 = makeCanvas(96, 96);
    minimapMod.renderHeroPortrait(oldP2.canvas, 'p2');
    assert.equal(hasStyle(oldP2.log, 'fillStyle', P.red.base), true);
    assert.equal(hasStyle(oldP2.log, 'fillStyle', P.blue.base), false);
  });

  it('портрет: невалидный цвет → blue для p1; null playerId → нейтральные цвета', () => {
    const bad = makeCanvas(96, 96);
    minimapMod.renderHeroPortrait(bad.canvas, 'p1', 'violet');
    assert.equal(hasStyle(bad.log, 'fillStyle', P.blue.base), true);
    assert.equal(hasStyle(bad.log, 'fillStyle', P.red.base), false);

    const anon = makeCanvas(96, 96);
    minimapMod.renderHeroPortrait(anon.canvas, null, 'green');
    // Для null игрока цвет не применяется (нейтральный #6b7268), зелёного нет.
    assert.equal(hasStyle(anon.log, 'fillStyle', P.green.base), false);
    assert.equal(hasStyle(anon.log, 'fillStyle', '#6b7268'), true);
  });
});

// ============================================================================
// 5. unit_art.js — спрайты и мини-иконки
// ============================================================================
describe('G1.2: unit_art — цвет владельца в спрайтах и иконках', { skip: SKIP }, () => {
  const P = playerColors ? playerColors.PLAYER_PALETTES : {};

  it('drawUnitSprite: opts.color для p1/p2; фолбэк blue/red без цвета', () => {
    const green = makeCanvas(8, 8);
    unitArt.drawUnitSprite(green.canvas.getContext('2d'), makeUnit({ owner: 'p1' }), 32, 32, {
      timeMs: 0,
      color: 'green',
    });
    assert.equal(hasStyle(green.log, 'fillStyle', P.green.base), true, 'p1 green base');
    assert.equal(hasStyle(green.log, 'fillStyle', P.blue.base), false);

    const gold = makeCanvas(8, 8);
    unitArt.drawUnitSprite(gold.canvas.getContext('2d'), makeUnit({ owner: 'p2', id: 'p2_pikeman_0' }), 32, 32, {
      timeMs: 0,
      color: 'gold',
    });
    assert.equal(hasStyle(gold.log, 'fillStyle', P.gold.base), true, 'p2 gold base');
    assert.equal(hasStyle(gold.log, 'fillStyle', P.red.base), false);

    const fallback = makeCanvas(8, 8);
    unitArt.drawUnitSprite(fallback.canvas.getContext('2d'), makeUnit({ owner: 'p1' }), 32, 32, { timeMs: 0 });
    assert.equal(hasStyle(fallback.log, 'fillStyle', P.blue.base), true, 'без цвета p1 — blue');
    const fallbackP2 = makeCanvas(8, 8);
    unitArt.drawUnitSprite(
      fallbackP2.canvas.getContext('2d'),
      makeUnit({ owner: 'p2', id: 'p2_pikeman_0' }),
      32,
      32,
      { timeMs: 0, color: 'purple' }
    );
    assert.equal(hasStyle(fallbackP2.log, 'fillStyle', P.red.base), true, 'невалидный цвет p2 — red');
  });

  it('drawUnitSprite: neutral не зависит от переданного цвета', () => {
    const neutral = makeCanvas(8, 8);
    unitArt.drawUnitSprite(
      neutral.canvas.getContext('2d'),
      makeUnit({ owner: 'neutral', id: 'neutral_goblin_0', type: 'goblin' }),
      32,
      32,
      { timeMs: 0, color: 'green' }
    );
    assert.equal(hasStyle(neutral.log, 'fillStyle', '#8a4a8a'), true, 'нейтральный цвет');
    assert.equal(hasStyle(neutral.log, 'fillStyle', P.green.base), false, 'green не применяется к neutral');
  });

  it('renderUnitIcon: opts.color меняет рамку и акценты; фолбэк без цвета — blue/red', () => {
    const green = makeCanvas(24, 24);
    unitArt.renderUnitIcon(green.canvas, 'pikeman', { owner: 'p1', color: 'green' });
    assert.equal(hasStyle(green.log, 'strokeStyle', P.green.base), true, 'рамка green');
    assert.equal(hasStyle(green.log, 'fillStyle', P.green.base), true, 'акцент green');
    assert.equal(hasStyle(green.log, 'strokeStyle', P.blue.base), false);

    const gold = makeCanvas(24, 24);
    unitArt.renderUnitIcon(gold.canvas, 'archer', { owner: 'p2', color: 'gold' });
    assert.equal(hasStyle(gold.log, 'strokeStyle', P.gold.base), true);
    assert.equal(hasStyle(gold.log, 'fillStyle', P.gold.base), true);

    const fallback = makeCanvas(24, 24);
    unitArt.renderUnitIcon(fallback.canvas, 'pikeman', { owner: 'p1' });
    assert.equal(hasStyle(fallback.log, 'strokeStyle', P.blue.base), true);

    const fallbackP2 = makeCanvas(24, 24);
    unitArt.renderUnitIcon(fallbackP2.canvas, 'pikeman', { owner: 'p2', color: 'purple' });
    assert.equal(hasStyle(fallbackP2.log, 'strokeStyle', P.red.base), true);

    const neutral = makeCanvas(24, 24);
    unitArt.renderUnitIcon(neutral.canvas, 'goblin', { owner: 'neutral', color: 'green' });
    assert.equal(hasStyle(neutral.log, 'strokeStyle', '#8a4a8a'), true);
    assert.equal(hasStyle(neutral.log, 'strokeStyle', P.green.base), false);
  });
});

// ============================================================================
// 6. render_battle.js — цвета из fx.playerColors
// ============================================================================
describe('G1.2: render_battle — цвета спрайтов и плашек', { skip: SKIP }, () => {
  const P = playerColors ? playerColors.PLAYER_PALETTES : {};

  function pvpBattle() {
    const state = engine.createInitialState('pc-battle-pvp');
    player(state, 'p2').hero.pos = { x: 2, y: 1 };
    const res = engine.applyAction(state, 'p1', { type: 'move_hero', to: { x: 2, y: 1 } });
    assert.equal(res.ok, true, res.reason);
    assert.equal(res.state.phase, 'battle');
    return res.state.battle;
  }

  function monsterBattle() {
    const state = engine.createInitialState('pc-battle-monster');
    const res = engine.applyAction(state, 'p1', { type: 'move_hero', to: { x: 4, y: 2 } });
    assert.equal(res.ok, true, res.reason);
    assert.equal(res.state.phase, 'battle');
    return res.state.battle;
  }

  it('PvP: playerColors меняет цвета спрайтов и рамок плашек обоих игроков', () => {
    const battle = pvpBattle();
    withFakeDocument(() => {
      const view = makeCanvas(512, 384);
      battleRender.renderBattle(view.canvas, battle, 'p1', {
        hideHints: true,
        playerColors: { p1: 'green', p2: 'gold' },
      });
      assert.equal(hasStyle(view.log, 'fillStyle', P.green.base), true, 'спрайт p1 — green');
      assert.equal(hasStyle(view.log, 'fillStyle', P.gold.base), true, 'спрайт p2 — gold');
      assert.equal(hasStyle(view.log, 'strokeStyle', P.green.base), true, 'рамка плашки p1 — green');
      assert.equal(hasStyle(view.log, 'strokeStyle', P.gold.base), true, 'рамка плашки p2 — gold');
      assert.equal(hasStyle(view.log, 'fillStyle', P.blue.base), false);
      assert.equal(hasStyle(view.log, 'fillStyle', P.red.base), false);
    });
  });

  it('бой с монстром: цвет p1 применяется, neutral остаётся нейтральным', () => {
    const battle = monsterBattle();
    withFakeDocument(() => {
      const view = makeCanvas(512, 384);
      battleRender.renderBattle(view.canvas, battle, 'p1', {
        hideHints: true,
        playerColors: { p1: 'green', p2: 'gold' },
      });
      assert.equal(hasStyle(view.log, 'fillStyle', P.green.base), true, 'p1 — green');
      assert.equal(hasStyle(view.log, 'strokeStyle', P.green.base), true, 'плашка p1 — green');
      assert.equal(hasStyle(view.log, 'fillStyle', '#8a4a8a'), true, 'монстр — нейтральный');
      assert.equal(hasStyle(view.log, 'fillStyle', P.gold.base), false, 'gold для отсутствующего p2 не нужен');
      assert.equal(hasStyle(view.log, 'fillStyle', P.blue.base), false, 'blue-фолбэк не используется');
    });
  });

  it('старый вызов без playerColors и невалидный цвет дают фолбэк blue/red', () => {
    const battle = pvpBattle();
    withFakeDocument(() => {
      const legacy = makeCanvas(512, 384);
      battleRender.renderBattle(legacy.canvas, battle, 'p1', { hideHints: true });
      assert.equal(hasStyle(legacy.log, 'fillStyle', P.blue.base), true, 'p1 — blue по умолчанию');
      assert.equal(hasStyle(legacy.log, 'fillStyle', P.red.base), true, 'p2 — red по умолчанию');

      const invalid = makeCanvas(512, 384);
      battleRender.renderBattle(invalid.canvas, battle, 'p1', {
        hideHints: true,
        playerColors: { p1: 'purple', p2: null },
      });
      assert.equal(hasStyle(invalid.log, 'fillStyle', P.blue.base), true, 'невалидный p1 — blue');
      assert.equal(hasStyle(invalid.log, 'fillStyle', P.red.base), true, 'пустой p2 — red');
    });
  });
});

// ============================================================================
// 7. client.js — проводка цветов из state
// ============================================================================
describe('G1.2: client.js — проводка цветов', { skip: SKIP }, () => {
  const src = readPublic('client.js');

  it('импортирует player_colors.js и добавляет playerColors в collectFx (включая idle-бой)', () => {
    assert.match(
      src,
      /import \{ paletteForPlayer, playerColorMap \} from '\.\/player_colors\.js'/
    );
    const fxStart = src.indexOf('function collectFx(');
    const fxEnd = src.indexOf('function renderAll(');
    assert.ok(fxStart !== -1 && fxEnd > fxStart);
    const fx = src.slice(fxStart, fxEnd);
    assert.match(fx, /\{ playerColors: playerColorMap\(state\) \}/, 'цвета из state в fx боя');
    assert.match(src, /collectFx\(null\)/, 'idle-кадр использует collectFx');
  });

  it('очередь боя: ключ кэша, inline-цвета чипов и color у renderUnitIcon', () => {
    const orderStart = src.indexOf('function renderBattleOrder(');
    const orderEnd = src.indexOf('function renderHeroPanel(');
    assert.ok(orderStart !== -1 && orderEnd > orderStart);
    const order = src.slice(orderStart, orderEnd);
    assert.match(order, /const playerColors = playerColorMap\(state\)/);
    assert.match(order, /playerColors\.p1,\s*playerColors\.p2/);
    assert.match(order, /styleOrderChip\(chip, unit\.owner\)/);
    assert.match(
      order,
      /renderUnitIcon\(icon, unit\.type, \{ owner: unit\.owner, color: playerColors\[unit\.owner\] \}\)/
    );

    const styleStart = src.indexOf('function styleOrderChip(');
    assert.ok(styleStart !== -1);
    const style = src.slice(styleStart, src.indexOf('// Полоса очереди хода'));
    assert.match(style, /el\.style\.borderColor = palette\.base/);
    assert.match(style, /el\.style\.color = palette\.light/);
  });

  it('панель героя: цвет в ключах кэша, иконках, плашке владельца и портрете', () => {
    const heroStart = src.indexOf('function renderHeroPanel(');
    const heroEnd = src.indexOf('function collectFx(');
    assert.ok(heroStart !== -1 && heroEnd > heroStart);
    const hero = src.slice(heroStart, heroEnd);
    assert.match(hero, /const playerColors = playerColorMap\(state\)/);
    assert.match(hero, /playerColors\[view\.playerId\] \|\| null/, 'цвет в viewKey');
    assert.match(hero, /styleHeroOwner\(heroOwnerEl, view\.playerId\)/);
    assert.match(hero, /color: playerColors\[view\.playerId\]/, 'цвет иконки стека');
    assert.match(hero, /const portraitKey = portraitOwner \? `\$\{portraitOwner\}:\$\{portraitColor\}` : null/);
    assert.match(hero, /renderHeroPortrait\(heroPortraitEl, portraitOwner, portraitColor\)/);

    const styleStart = src.indexOf('function styleHeroOwner(');
    assert.ok(styleStart !== -1);
    const style = src.slice(styleStart, styleStart + 800);
    assert.match(style, /el\.style\.borderColor = palette\.base/);
    assert.match(style, /el\.style\.backgroundColor = palette\.ui\.background/);
    assert.match(style, /el\.style\.color = palette\.ui\.text/);
    assert.match(style, /el\.style\.borderColor = ''/, 'сброс inline-стилей для none/neutral');
  });

  it('рендеры импортируют player_colors.js', () => {
    assert.match(readPublic('render_map.js'), /from '\.\/player_colors\.js'/);
    assert.match(readPublic('render_minimap.js'), /from '\.\/player_colors\.js'/);
    assert.match(readPublic('unit_art.js'), /from '\.\/player_colors\.js'/);
    assert.match(readPublic('render_battle.js'), /from '\.\/player_colors\.js'/);
  });
});
