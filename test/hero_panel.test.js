// Автотесты ступени F, шаг F1: панель героя (портрет, армия, доход с шахт)
// и Canvas-миникарта 16×12; шаг G1.3: очки хода (movePoints, подсветка по бюджету).
// Проверяют чистые модули public/hero_view.js, public/render_minimap.js и public/render_map.js
// (ES-модули; в Node импортируются через require(esm) — Node 20.19+/22+):
// view-model, детерминизм рендера (без Math.random), статическую связку с client.js,
// index.html и style.css. Сервер и протокол не затрагиваются.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const engine = require('../server/engine');

let heroView = null;
let minimap = null;
let mapMod = null;
try {
  heroView = require('../public/hero_view.js');
  minimap = require('../public/render_minimap.js');
  mapMod = require('../public/render_map.js');
} catch (err) {
  heroView = null;
  minimap = null;
  mapMod = null;
}

const SKIP =
  heroView && minimap && mapMod
    ? false
    : 'нужен Node 20.19+/22+ (require ES-модулей public/hero_view.js, render_minimap.js, render_map.js)';
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
}

// ---------- fake Canvas 2D context с записью вызовов ----------
function makeCtx(log) {
  return new Proxy(
    {},
    {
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
    }
  );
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

// Заглушка document для offscreen-кэша фона render_map.js (шаг G1.3).
function withFakeDocument(fn) {
  const prev = global.document;
  global.document = {
    createElement() {
      return makeCanvas(0, 0).canvas;
    },
  };
  try {
    return fn();
  } finally {
    if (prev === undefined) delete global.document;
    else global.document = prev;
  }
}

const HIGHLIGHT_STYLE = 'rgba(255, 255, 255, 0.15)';

// Тайлы, залитые подсветкой хода (fillRect 32×32 цветом COLORS.highlight).
function highlightTiles(log) {
  const tiles = [];
  let current = null;
  for (const c of log) {
    if (c.m === 'set:fillStyle') current = c.args[0];
    else if (
      c.m === 'fillRect' &&
      current === HIGHLIGHT_STYLE &&
      c.args[2] === 32 &&
      c.args[3] === 32
    ) {
      tiles.push(`${c.args[0] / 32},${c.args[1] / 32}`);
    }
  }
  return tiles;
}

// Независимый эталон: не-лесные тайлы в манхэттен-радиусе от позиции героя.
function reachableTiles(state, heroPos, radius) {
  const res = [];
  for (const tile of state.map.tiles) {
    if (tile.terrain === 'forest') continue;
    const d = Math.abs(tile.x - heroPos.x) + Math.abs(tile.y - heroPos.y);
    if (d <= radius) res.push(`${tile.x},${tile.y}`);
  }
  return res.sort();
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

// Состояние после реального хода p1 на шахту (3,4).
function stateWithMine() {
  const s0 = engine.createInitialState('f1');
  const res = engine.applyAction(s0, 'p1', { type: 'move_hero', to: { x: 3, y: 4 } });
  assert.equal(res.ok, true);
  return res.state;
}

// ---------- 1. view-model ----------
describe('панель героя F1: getHeroView (public/hero_view.js)', { skip: SKIP }, () => {
  const { getHeroView, MINE_INCOME_HINT, UNIT_LABELS } = heroView || {};

  it('константы: MINE_INCOME_HINT = 100, подписи юнитов', () => {
    assert.equal(MINE_INCOME_HINT, 100);
    assert.deepEqual(UNIT_LABELS, { pikeman: 'Пикинёр', archer: 'Стрелок', goblin: 'Гоблин' });
  });

  it('нет состояния / нет игрока / неизвестный игрок → безопасная заглушка', () => {
    for (const [state, pid] of [
      [null, 'p1'],
      [undefined, 'p1'],
      [{}, 'p1'],
      [{ players: [] }, 'p1'],
      [{ players: [{ id: 'p1' }] }, null],
      [{ players: [{ id: 'p1' }] }, 'p3'],
    ]) {
      const view = getHeroView(state, pid);
      assert.equal(view.ready, false);
      assert.equal(view.goldText, '—');
      assert.equal(view.minesText, '—');
      assert.equal(view.incomeText, '—');
      assert.equal(view.movePoints, null);
      assert.equal(view.movePointsText, '—');
      assert.deepEqual(view.army, []);
      assert.equal(view.total, 0);
      assert.equal(view.armyEmpty, true);
      assert.equal(view.armyInBattle, false);
    }
    assert.equal(getHeroView({ players: [] }, null).playerId, null);
    assert.equal(getHeroView({ players: [] }, 'p2').playerId, 'p2');
  });

  it('стартовое состояние p1: gold 500, 0 шахт, доход 0, пикинёры ×10', () => {
    const state = engine.createInitialState('f1');
    const view = getHeroView(state, 'p1');
    assert.equal(view.ready, true);
    assert.equal(view.playerId, 'p1');
    assert.equal(view.gold, 500);
    assert.equal(view.goldText, '500');
    assert.equal(view.ownedMines, 0);
    assert.equal(view.minesText, '0');
    assert.equal(view.income, 0);
    assert.equal(view.incomeText, '0 / ход');
    assert.equal(view.movePoints, 8);
    assert.equal(view.movePointsText, '8/8');
    assert.deepEqual(view.army, [
      { type: 'pikeman', label: 'Пикинёр', count: 10, hpBar: null }, // ступень G3: вне боя полоски нет
    ]);
    assert.equal(view.total, 10);
    assert.equal(view.armyEmpty, false);
    assert.equal(view.armyInBattle, false);
  });

  it('захват шахты (3,4) → 1 шахта и +100 / ход; после end_turn золото p1 = 600', () => {
    const s1 = stateWithMine();
    assert.equal(s1.map.tiles[4 * 24 + 3].owner, 'p1');

    const beforeEnd = getHeroView(s1, 'p1');
    assert.equal(beforeEnd.gold, 500);
    assert.equal(beforeEnd.ownedMines, 1);
    assert.equal(beforeEnd.income, 100);
    assert.equal(beforeEnd.incomeText, '+100 / ход');

    const res = engine.applyAction(s1, 'p1', { type: 'end_turn' });
    assert.equal(res.ok, true);
    assert.equal(res.state.currentPlayerId, 'p2');
    const afterEnd = getHeroView(res.state, 'p1');
    assert.equal(afterEnd.gold, 600);
    assert.equal(afterEnd.ownedMines, 1);
    assert.equal(afterEnd.income, 100);

    // у p2 своей шахты нет; доход ему ещё не начислялся
    const p2View = getHeroView(res.state, 'p2');
    assert.equal(p2View.gold, 500);
    assert.equal(p2View.ownedMines, 0);
    assert.equal(p2View.incomeText, '0 / ход');
  });

  it('две свои шахты → +200 / ход; чужая и ничья шахты не считаются', () => {
    const state = stateWithMine();
    // (8,2) — вторая шахта p1, (12,7) — шахта p2
    state.map.tiles[2 * 24 + 8].owner = 'p1';
    state.map.tiles[7 * 24 + 12].owner = 'p2';
    const p1 = getHeroView(state, 'p1');
    assert.equal(p1.ownedMines, 2);
    assert.equal(p1.income, 200);
    assert.equal(p1.incomeText, '+200 / ход');
    const p2 = getHeroView(state, 'p2');
    assert.equal(p2.ownedMines, 1);
    assert.equal(p2.income, 100);

    // снять владельца у всех шахт — 0
    for (const t of state.map.tiles) if (t.object === 'mine') t.owner = null;
    assert.equal(getHeroView(state, 'p1').ownedMines, 0);
    assert.equal(getHeroView(state, 'p1').incomeText, '0 / ход');
  });

  it('несколько стеков армии: подписи, сумма, неизвестный тип', () => {
    const state = engine.createInitialState('f1');
    state.players[0].hero.army = [
      { type: 'pikeman', count: 8 },
      { type: 'archer', count: 4 },
      { type: 'dragon', count: 2 },
    ];
    const view = getHeroView(state, 'p1');
    assert.deepEqual(view.army, [
      { type: 'pikeman', label: 'Пикинёр', count: 8, hpBar: null }, // ступень G3
      { type: 'archer', label: 'Стрелок', count: 4, hpBar: null },
      { type: 'dragon', label: 'dragon', count: 2, hpBar: null },
    ]);
    assert.equal(view.total, 14);
    assert.equal(view.armyEmpty, false);
  });

  it('пустая армия и отсутствие hero.army / map.tiles не бросают', () => {
    const state = engine.createInitialState('f1');
    state.players[0].hero.army = [];
    const empty = getHeroView(state, 'p1');
    assert.deepEqual(empty.army, []);
    assert.equal(empty.total, 0);
    assert.equal(empty.armyEmpty, true);

    const noArmy = structuredClone(state);
    delete noArmy.players[0].hero.army;
    delete noArmy.map.tiles;
    const view = getHeroView(noArmy, 'p1');
    assert.equal(view.ready, true);
    assert.equal(view.ownedMines, 0);
    assert.equal(view.incomeText, '0 / ход');
    assert.equal(view.armyEmpty, true);
  });

  it('фаза battle: армия из state.battle.units своей стороны, а не устаревшая hero.army', () => {
    const state = engine.createInitialState('f1');
    state.players[0].hero.army = [
      { type: 'pikeman', count: 10 },
      { type: 'archer', count: 4 },
    ];
    state.phase = 'battle';
    state.battle = {
      units: [
        { id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 7 },
        { id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 9 },
        { id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3 },
      ],
    };
    const p1 = getHeroView(state, 'p1');
    assert.equal(p1.armyInBattle, true);
    // ступень G3: у стека без hp полоски нет (hpBar: null)
    assert.deepEqual(p1.army, [{ type: 'pikeman', label: 'Пикинёр', count: 7, hpBar: null }]);
    assert.equal(p1.total, 7);

    const p2 = getHeroView(state, 'p2');
    assert.deepEqual(p2.army, [{ type: 'pikeman', label: 'Пикинёр', count: 9, hpBar: null }]);

    // бой отсутствует/без units — фолбэк на hero.army
    state.battle = null;
    const fallback = getHeroView(state, 'p1');
    assert.equal(fallback.armyInBattle, false);
    assert.deepEqual(fallback.army, [
      { type: 'pikeman', label: 'Пикинёр', count: 10, hpBar: null },
      { type: 'archer', label: 'Стрелок', count: 4, hpBar: null },
    ]);
  });

  it('G1.3: ход на 5 → 3/8, end_turn → 8/8; очки соперника не меняются', () => {
    const s0 = engine.createInitialState('f1');
    const moved = engine.applyAction(s0, 'p1', { type: 'move_hero', to: { x: 6, y: 1 } });
    assert.equal(moved.ok, true);
    const p1 = getHeroView(moved.state, 'p1');
    assert.equal(p1.movePoints, 3);
    assert.equal(p1.movePointsText, '3/8');
    const p2 = getHeroView(moved.state, 'p2');
    assert.equal(p2.movePoints, 8);
    assert.equal(p2.movePointsText, '8/8');

    const ended = engine.applyAction(moved.state, 'p1', { type: 'end_turn' });
    assert.equal(ended.ok, true);
    const after = getHeroView(ended.state, 'p1');
    assert.equal(after.movePoints, 8);
    assert.equal(after.movePointsText, '8/8');
  });

  it('G1.3: старые снапшоты и невалидные очки → фолбэк 8, отрицательные → 0', () => {
    const base = engine.createInitialState('f1');
    const old = structuredClone(base);
    delete old.players[0].hero.movePoints;
    assert.equal(getHeroView(old, 'p1').movePoints, 8);
    assert.equal(getHeroView(old, 'p1').movePointsText, '8/8');

    const bad = structuredClone(base);
    bad.players[0].hero.movePoints = 'abc';
    assert.equal(getHeroView(bad, 'p1').movePoints, 8);
    assert.equal(getHeroView(bad, 'p1').movePointsText, '8/8');

    const negative = structuredClone(base);
    negative.players[0].hero.movePoints = -2;
    assert.equal(getHeroView(negative, 'p1').movePoints, 0);
    assert.equal(getHeroView(negative, 'p1').movePointsText, '0/8');
  });

  it('G1.3: в бою и gameOver очки хода не показываются (null / —)', () => {
    const base = engine.createInitialState('f1');
    const battle = structuredClone(base);
    battle.phase = 'battle';
    const bv = getHeroView(battle, 'p1');
    assert.equal(bv.movePoints, null);
    assert.equal(bv.movePointsText, '—');

    const over = structuredClone(base);
    over.phase = 'gameOver';
    over.winnerId = 'p2';
    const ov = getHeroView(over, 'p1');
    assert.equal(ov.movePoints, null);
    assert.equal(ov.movePointsText, '—');
  });

  it('G1.3: availableMovePoints нормализует значения как сервер', () => {
    const { availableMovePoints, MAX_MOVE_POINTS_HINT } = heroView || {};
    assert.equal(MAX_MOVE_POINTS_HINT, 8);
    assert.equal(availableMovePoints({ movePoints: 8 }), 8);
    assert.equal(availableMovePoints({ movePoints: 3 }), 3);
    assert.equal(availableMovePoints({ movePoints: 0 }), 0);
    assert.equal(availableMovePoints({ movePoints: -2 }), 0);
    assert.equal(availableMovePoints({ movePoints: 3.5 }), 8);
    assert.equal(availableMovePoints({ movePoints: 'abc' }), 8);
    assert.equal(availableMovePoints({}), 8);
    assert.equal(availableMovePoints(null), 8);
  });

  it('state не мутируется', () => {
    const state = stateWithMine();
    const before = JSON.stringify(state);
    getHeroView(state, 'p1');
    getHeroView(state, 'p2');
    assert.equal(JSON.stringify(state), before);
  });
});

// ---------- 2. портрет ----------
describe('панель героя F1: renderHeroPortrait (public/render_minimap.js)', { skip: SKIP }, () => {
  const { renderHeroPortrait } = minimap || {};

  it('детерминированный векторный портрет: два прогона совпадают', () => {
    const a = makeCanvas(96, 96);
    const b = makeCanvas(96, 96);
    renderHeroPortrait(a.canvas, 'p1');
    renderHeroPortrait(b.canvas, 'p1');
    assert.deepEqual(a.log, b.log);
    assert.ok(calls(a.log, 'arc').length > 0);
    assert.ok(calls(a.log, 'fillRect').length > 0);
    assert.ok(a.log.length > 30, 'портрет содержит достаточно деталей');
  });

  it('цвета игроков: p1 синий, p2 красный, неизвестный — нейтральный; шлем, корона, глаза', () => {
    const p1 = makeCanvas(96, 96);
    renderHeroPortrait(p1.canvas, 'p1');
    assert.equal(hasStyle(p1.log, 'fillStyle', '#4a7fd6'), true);
    assert.equal(hasStyle(p1.log, 'fillStyle', '#ffd866'), true, 'золотая корона/полоса');
    assert.equal(hasStyle(p1.log, 'fillStyle', '#e6edf5'), true, 'шлем');
    assert.equal(hasStyle(p1.log, 'fillStyle', '#22110e'), true, 'глаза');
    assert.equal(hasStyle(p1.log, 'strokeStyle', '#ffffff'), true, 'белая обводка');
    assert.ok(hasArc(p1.log, 48, 48, 24, 0.2), 'крупный круг-голова в центре');

    const p2 = makeCanvas(96, 96);
    renderHeroPortrait(p2.canvas, 'p2');
    assert.equal(hasStyle(p2.log, 'fillStyle', '#d64a4a'), true);
    assert.equal(hasStyle(p2.log, 'fillStyle', '#4a7fd6'), false);

    const anon = makeCanvas(96, 96);
    renderHeroPortrait(anon.canvas, null);
    assert.equal(hasStyle(anon.log, 'fillStyle', '#6b7268'), true);
    assert.equal(hasStyle(anon.log, 'fillStyle', '#d64a4a'), false);
  });

  it('null-canvas / canvas без контекста не бросают', () => {
    renderHeroPortrait(null, 'p1');
    renderHeroPortrait({ width: 96, height: 96, getContext: () => null }, 'p1');
  });

  it('Math.random не вызывается', () => {
    const realRandom = Math.random;
    Math.random = () => {
      throw new Error('Math.random вызван в renderHeroPortrait!');
    };
    try {
      const c = makeCanvas(96, 96);
      renderHeroPortrait(c.canvas, 'p1');
      assert.ok(c.log.length > 0);
    } finally {
      Math.random = realRandom;
    }
  });
});

// ---------- 3. миникарта ----------
describe('панель героя F1: renderMinimap (public/render_minimap.js)', { skip: SKIP }, () => {
  const { renderMinimap } = minimap || {};

  it('детерминированная отрисовка 24×18: два прогона совпадают, все 432 тайла покрыты', () => {
    const state = stateWithMine();
    const a = makeCanvas(192, 144);
    const b = makeCanvas(192, 144);
    renderMinimap(a.canvas, state, 'p1');
    renderMinimap(b.canvas, state, 'p1');
    assert.deepEqual(a.log, b.log);

    const covered = new Set();
    for (const c of calls(a.log, 'fillRect')) {
      if (c.args[2] === 8 && c.args[3] === 8 && c.args[0] % 8 === 0 && c.args[1] % 8 === 0) {
        covered.add(`${c.args[0]},${c.args[1]}`);
      }
    }
    assert.equal(covered.size, 24 * 18, 'все 432 тайла 8×8 отрисованы');
  });

  it('объекты и местность: трава, лес с ёлкой, шахта с золотом и флажком владельца, город, монстр', () => {
    const state = stateWithMine();
    // вторая шахта — p2 (20,13), третья остаётся ничьей
    state.map.tiles[13 * 24 + 20].owner = 'p2';
    const { canvas, log } = makeCanvas(192, 144);
    renderMinimap(canvas, state, 'p1');

    // трава — два оттенка, лес
    assert.equal(hasStyle(log, 'fillStyle', '#4f7340') || hasStyle(log, 'fillStyle', '#46683a'), true);
    assert.equal(hasStyle(log, 'fillStyle', '#23452c'), true, 'лес');
    assert.equal(hasStyle(log, 'fillStyle', '#356b3f'), true, 'ёлка');
    // шахта + золотой слиток
    assert.equal(hasStyle(log, 'fillStyle', '#7f8487'), true, 'шахта');
    assert.equal(hasStyle(log, 'fillStyle', '#ffd866'), true, 'золотой слиток');

    // полоска владельца у правого края тайла (8 px тайл, полоска 3×8)
    // шахта (3,4) → px=24, py=32; шахта (20,13) → px=160, py=104
    assert.equal(fillRectWithStyle(log, 29, 32, 3, 8, '#4a7fd6'), true, 'полоска p1 у шахты (3,4)');
    assert.equal(fillRectWithStyle(log, 165, 104, 3, 8, '#d64a4a'), true, 'полоска p2 у шахты (20,13)');
    // ничья шахта (8,2): px=64, py=16 — полоски владельца нет
    assert.equal(fillRectWithStyle(log, 69, 16, 3, 8), false, 'у ничьей шахты нет полоски');

    // город (1,0) и (22,17); монстр (4,2)
    assert.equal(hasStyle(log, 'fillStyle', '#e2d2a8'), true, 'стены города');
    assert.equal(hasStyle(log, 'fillStyle', '#a23f34'), true, 'крыша города');
    assert.equal(hasStyle(log, 'fillStyle', '#c8463f'), true, 'монстр');
    assert.equal(hasStyle(log, 'fillStyle', '#7c2523'), true, 'окантовка монстра');
  });

  it('герои: соперник рисуется первым, свой — поверх с доп. кольцом', () => {
    const state = engine.createInitialState('f1');
    const { canvas, log } = makeCanvas(192, 144);
    renderMinimap(canvas, state, 'p1');

    // p1 (1,1) → (12,12); p2 (22,16) → (180,132)
    const heroDots = calls(log, 'arc').filter((c) => Math.abs(c.args[2] - 3.8) < 0.001);
    assert.equal(heroDots.length, 2);
    assert.deepEqual(heroDots[0].args.slice(0, 2), [180, 132], 'первым — соперник p2');
    assert.deepEqual(heroDots[1].args.slice(0, 2), [12, 12], 'последним — свой герой p1');

    assert.ok(hasArc(log, 12, 12, 5.6, 0.01), 'доп. кольцо у своего героя');
    assert.equal(hasArc(log, 180, 132, 5.6, 0.01), false, 'у соперника доп. кольца нет');
    assert.equal(hasStyle(log, 'fillStyle', '#4a7fd6'), true);
    assert.equal(hasStyle(log, 'fillStyle', '#d64a4a'), true);
  });

  it('fx.heroPos двигает маркер героя в дробную позицию', () => {
    const state = engine.createInitialState('f1');
    const { canvas, log } = makeCanvas(192, 144);
    renderMinimap(canvas, state, 'p1', { heroPos: { p1: { x: 2.5, y: 4 } } });
    // (2.5 + 0.5) * 8 = 24; (4 + 0.5) * 8 = 36
    assert.ok(hasArc(log, 24, 36, 3.8, 0.01), 'свой герой в дробной позиции');
    assert.ok(hasArc(log, 180, 132, 3.8, 0.01), 'герой p2 без изменений');
    assert.equal(hasArc(log, 12, 12, 3.8, 0.01), false, 'старой позиции p1 нет');
  });

  it('без состояния рисует заглушку «Ожидание»; null-canvas не бросает', () => {
    const { canvas, log } = makeCanvas(192, 144);
    renderMinimap(canvas, null, 'p1');
    const text = calls(log, 'fillText').find((c) => c.args[0] === 'Ожидание');
    assert.ok(text, 'заглушка «Ожидание»');
    assert.deepEqual(text.args.slice(1), [96, 72]);

    renderMinimap(null, engine.createInitialState('f1'), 'p1');
    renderMinimap({ width: 192, height: 144, getContext: () => null }, null, 'p1');
  });

  it('state не мутируется; Math.random не вызывается', () => {
    const state = stateWithMine();
    const before = JSON.stringify(state);
    const realRandom = Math.random;
    Math.random = () => {
      throw new Error('Math.random вызван в renderMinimap!');
    };
    try {
      const a = makeCanvas(192, 144);
      renderMinimap(a.canvas, state, 'p1', { heroPos: { p1: { x: 1.5, y: 2.5 } } });
      assert.ok(a.log.length > 0);
    } finally {
      Math.random = realRandom;
    }
    assert.equal(JSON.stringify(state), before);
  });
});

// ---------- 4. шаг G1.3: подсветка хода по остатку очков ----------
describe('G1.3: подсветка хода по бюджету (public/render_map.js)', { skip: SKIP }, () => {
  const { renderMap, invalidateMapCache } = mapMod || {};

  function drawHighlighted(state) {
    const main = makeCanvas(512, 384);
    withFakeDocument(() => {
      invalidateMapCache();
      renderMap(main.canvas, state, 'p1');
    });
    return highlightTiles(main.log).sort();
  }

  it('полный запас 8 → радиус 5 (потолок MOVE_RANGE), лес не подсвечивается', () => {
    const state = engine.createInitialState('g13');
    const got = drawHighlighted(state);
    assert.deepEqual(got, reachableTiles(state, { x: 1, y: 1 }, 5));
    assert.equal(got.includes('6,1'), true, 'тайл (6,1) на расстоянии 5 подсвечен');
    assert.equal(got.includes('7,1'), false, 'тайл (7,1) на расстоянии 6 не подсвечен');
    assert.equal(got.includes('3,3'), false, 'лес (3,3) не подсвечивается');
  });

  it('ход на 5 → остаток 3: радиус сужается до 3; далее 3 → 0: только свой тайл', () => {
    const s0 = engine.createInitialState('g13');
    const first = engine.applyAction(s0, 'p1', { type: 'move_hero', to: { x: 6, y: 1 } });
    assert.equal(first.ok, true);
    const s3 = first.state;
    const got3 = drawHighlighted(s3);
    assert.deepEqual(got3, reachableTiles(s3, { x: 6, y: 1 }, 3));
    assert.equal(got3.includes('9,1'), true, '(9,1) на расстоянии 3 подсвечен');
    assert.equal(got3.includes('10,1'), false, '(10,1) на расстоянии 4 не подсвечен');

    const second = engine.applyAction(s3, 'p1', { type: 'move_hero', to: { x: 9, y: 1 } });
    assert.equal(second.ok, true);
    const s0points = second.state;
    assert.equal(s0points.players[0].hero.movePoints, 0);
    const got0 = drawHighlighted(s0points);
    assert.deepEqual(got0, ['9,1'], 'при 0 очков подсвечен только тайл героя');
  });

  it('старый снапшот без movePoints → фолбэк 8 → радиус 5; нецелое → 8; отрицательное → 0', () => {
    const base = engine.createInitialState('g13');
    const old = structuredClone(base);
    delete old.players[0].hero.movePoints;
    assert.deepEqual(drawHighlighted(old), reachableTiles(old, { x: 1, y: 1 }, 5));

    const bad = structuredClone(base);
    bad.players[0].hero.movePoints = 'abc';
    assert.deepEqual(drawHighlighted(bad), reachableTiles(bad, { x: 1, y: 1 }, 5));

    const negative = structuredClone(base);
    negative.players[0].hero.movePoints = -3;
    assert.deepEqual(drawHighlighted(negative), ['1,1'], 'отрицательное → 0 очков');
  });
});

// ---------- 5. статика: детерминизм и связка с UI ----------
describe('панель героя F1: статические проверки клиента', () => {
  it('Math.random() не используется в render_*.js и hero_view.js', () => {
    const CALL = /Math\.random\s*\(/;
    for (const name of fs.readdirSync(PUBLIC_DIR).filter((n) => /^render_.*\.js$/.test(n))) {
      assert.equal(CALL.test(readPublic(name)), false, `${name} не должен вызывать Math.random()`);
    }
    assert.equal(CALL.test(readPublic('hero_view.js')), false, 'hero_view.js не должен вызывать Math.random()');
  });

  it('client.js: Math.random только в loadOrCreateSessionId; есть renderHeroPanel и вызовы', () => {
    const client = readPublic('client.js');
    assert.match(client, /from '\.\/render_minimap\.js'/, 'импорт render_minimap.js');
    assert.match(client, /from '\.\/hero_view\.js'/, 'импорт hero_view.js');
    assert.match(client, /function renderHeroPanel\(/, 'есть renderHeroPanel');

    const renderAllStart = client.indexOf('function renderAll(');
    assert.ok(renderAllStart !== -1);
    const renderAllBody = client.slice(renderAllStart, client.indexOf('function canvasPoint('));
    assert.match(renderAllBody, /renderHeroPanel\(fx\);/, 'renderAll вызывает renderHeroPanel(fx)');

    const roomJoined = client.slice(client.indexOf("socket.on('room_joined'"), client.indexOf("socket.on('game_start'"));
    assert.match(roomJoined, /renderHeroPanel\(\);/, 'room_joined обновляет панель героя');
    assert.match(client.slice(-200), /renderStatus\(\);\s*renderHeroPanel\(\);/, 'инициализация панели при загрузке');

    const sessionStart = client.indexOf('function loadOrCreateSessionId');
    const sessionEnd = client.indexOf('const sessionId = loadOrCreateSessionId');
    assert.ok(sessionStart !== -1 && sessionEnd > sessionStart);
    let index = client.indexOf('Math.random');
    let count = 0;
    while (index !== -1) {
      count += 1;
      assert.ok(index > sessionStart && index < sessionEnd, 'Math.random допустим только в loadOrCreateSessionId');
      index = client.indexOf('Math.random', index + 1);
    }
    assert.equal(count, 1);
  });

  it('index.html и style.css: разметка и стили панели героя и миникарты на месте', () => {
    const html = readPublic('index.html');
    for (const id of [
      'hero-panel',
      'hero-owner',
      'hero-portrait',
      'hero-gold',
      'hero-mines',
      'hero-income',
      'hero-move-points',
      'hero-army',
      'hero-army-total',
      'minimap-canvas',
    ]) {
      assert.match(html, new RegExp(`id="${id}"`), `в index.html есть #${id}`);
    }
    assert.match(html, /id="minimap-canvas"[^>]*width="192"[^>]*height="144"/, 'миникарта 192×144');
    assert.match(html, /id="hero-portrait"[^>]*width="96"[^>]*height="96"/, 'портрет 96×96');
    assert.match(html, /Шаги: <span id="hero-move-points">—<\/span>/, 'строка «Шаги» в панели героя');
    // существующая разметка не потеряна
    for (const id of ['map-canvas', 'battle-canvas', 'status-panel', 'turn-badge', 'log']) {
      assert.match(html, new RegExp(`id="${id}"`), `#${id} сохранён`);
    }

    const css = readPublic('style.css');
    for (const cls of ['.hero-panel', '.hero-layout', '.hero-portrait', '.hero-army', '.minimap-canvas', '.minimap-legend']) {
      assert.ok(css.includes(cls), `в style.css есть ${cls}`);
    }
  });

  it('G1.3: client.js — «Шаги», view.movePoints в viewKey и бюджетный радиус hover', () => {
    const client = readPublic('client.js');
    assert.match(client, /import \{[^}]*availableMovePoints[^}]*\} from '\.\/hero_view\.js'/);
    assert.match(client, /const heroMovePointsEl = document\.getElementById\('hero-move-points'\)/);
    assert.match(client, /if \(heroMovePointsEl\) heroMovePointsEl\.textContent = view\.movePointsText;/);

    const panelStart = client.indexOf('function renderHeroPanel(');
    const panelEnd = client.indexOf('// Ступень F, шаг F3: клиентский туман войны', panelStart);
    assert.ok(panelStart !== -1 && panelEnd > panelStart);
    const panel = client.slice(panelStart, panelEnd);
    const keyStart = panel.indexOf('const viewKey = JSON.stringify([');
    const keyEnd = panel.indexOf('if (viewKey !== lastHeroViewKey)', keyStart);
    assert.ok(keyStart !== -1 && keyEnd > keyStart);
    assert.match(panel.slice(keyStart, keyEnd), /view\.movePoints,/, 'movePoints входит в viewKey');

    assert.match(client, /const MAP_MOVE_RANGE = 5;/);
    const reachStart = client.indexOf('function isReachableMapTile(');
    const reachEnd = client.indexOf('// Ступень D: цель на карте', reachStart);
    assert.ok(reachStart !== -1 && reachEnd > reachStart);
    const reach = client.slice(reachStart, reachEnd);
    assert.match(reach, /Math\.min\(availableMovePoints\(me\.hero\), MAP_MOVE_RANGE\)/);
    assert.doesNotMatch(reach, /<=\s*5\b/, 'жёсткого радиуса 5 в достижимости нет');
  });

  it('G1.3: hero_view.js и render_map.js — общий helper, потолок 5, без Math.random', () => {
    const hv = readPublic('hero_view.js');
    assert.match(hv, /export const MAX_MOVE_POINTS_HINT = 8;/);
    assert.match(hv, /export function availableMovePoints\(hero\)/);
    assert.match(hv, /Number\.isInteger\(hero\.movePoints\)/);
    assert.match(hv, /Math\.max\(0, hero\.movePoints\)/);
    assert.match(hv, /state\.phase === 'adventure'/);

    const rm = readPublic('render_map.js');
    assert.match(rm, /import \{ availableMovePoints \} from '\.\/hero_view\.js'/);
    assert.match(rm, /const MOVE_RANGE = 5;/);
    assert.match(rm, /Math\.min\(availableMovePoints\(hero\), MOVE_RANGE\)/);
    assert.match(rm, /isReachable\(me\.hero, tile\)/);
    assert.doesNotMatch(rm, /isReachable\(me\.hero\.pos, tile\)/);
  });
});
