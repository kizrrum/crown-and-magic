// Автотесты ступени F, шаг F3: клиентский туман войны.
// Модель public/fog.js (обзор, состояния клеток, память sessionStorage, gameOver),
// рендер карты и миникарты с опциональным fx.fog, статические проверки client.js.
// Старые вызовы без fx.fog остаются полностью совместимыми (инварианты F1/F2).

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const engine = require('../server/engine');

let fogMod = null;
let mapMod = null;
let minimapMod = null;
try {
  fogMod = require('../public/fog.js');
  mapMod = require('../public/render_map.js');
  minimapMod = require('../public/render_minimap.js');
} catch (err) {
  fogMod = null;
}

const SKIP =
  fogMod && mapMod && minimapMod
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

function initialState() {
  return engine.createInitialState('f3');
}

function fakeStorage() {
  const map = new Map();
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

function throwingStorage() {
  return {
    getItem() {
      throw new Error('storage denied');
    },
    setItem() {
      throw new Error('quota');
    },
    removeItem() {
      throw new Error('storage denied');
    },
  };
}

// ---------- 1. чистая модель тумана ----------
describe('F3: fog.js — обзор и состояния клеток', { skip: SKIP }, () => {
  const {
    FOG,
    FOG_STATE,
    sourcesOf,
    computeVisible,
    mergeExplored,
    fogViewFor,
    cellFog,
    isVisibleCell,
  } = fogMod || {};

  it('константы: радиусы герой 4, шахта 2, город 3; состояния 0/1/2', () => {
    assert.equal(FOG.heroRadius, 4);
    assert.equal(FOG.mineRadius, 2);
    assert.equal(FOG.townRadius, 3);
    assert.deepEqual({ ...FOG_STATE }, { unseen: 0, explored: 1, visible: 2 });
  });

  it('старт p1: свой герой, город и гоблин (4,2) видны; центр, шахта (3,4) и p2 — нет', () => {
    const state = initialState();
    const vis = computeVisible(state, 'p1');
    assert.equal(vis.length, 432);
    const at = (x, y) => vis[y * 24 + x];
    assert.equal(at(1, 1), 1, 'свой герой');
    assert.equal(at(1, 0), 1, 'свой стартовый город');
    assert.equal(at(4, 2), 1, 'гоблин (4,2) на расстоянии 4');
    assert.equal(at(3, 3), 1, 'лес (3,3) на расстоянии 4');
    assert.equal(at(3, 4), 0, 'шахта (3,4) на расстоянии 5 — ещё не видна');
    assert.equal(at(7, 4), 0, 'центральный стрелок не виден');
    assert.equal(at(8, 3), 0, 'страж (8,3) не виден');
    assert.equal(at(22, 16), 0, 'герой p2 не виден');
    assert.equal(at(12, 7), 0, 'центральная шахта не видна');
  });

  it('старт p2 симметричен: свой герой/город и гоблин (19,15) видны, p1 — нет', () => {
    const state = initialState();
    const vis = computeVisible(state, 'p2');
    const at = (x, y) => vis[y * 24 + x];
    assert.equal(at(22, 16), 1);
    assert.equal(at(22, 17), 1);
    assert.equal(at(19, 15), 1, 'гоблин (19,15) на расстоянии 4');
    assert.equal(at(20, 13), 0, 'своя шахта (20,13) на расстоянии 5 — не видна');
    assert.equal(at(1, 1), 0, 'герой p1 не виден');
    assert.equal(at(4, 2), 0);
  });

  it('граница манхэттена: dist == radius виден, radius + 1 нет (герой 4)', () => {
    const state = initialState();
    // герой p1 в (1,1); тайлы на расстоянии 4 и 5 вправо
    state.map.tiles.forEach((t) => {
      t.terrain = 'grass';
      t.object = null;
      t.owner = null;
      t.monster = null;
    });
    state.players[0].townPos = { x: 1, y: 1 };
    let vis = computeVisible(state, 'p1');
    assert.equal(vis[1 * 24 + 5], 1, '(5,1) на расстоянии 4 — виден');
    assert.equal(vis[1 * 24 + 6], 0, '(6,1) на расстоянии 5 — не виден');
    // сдвигаем героя в (2,1): (6,1) становится на расстоянии 4
    state.players[0].hero.pos = { x: 2, y: 1 };
    state.players[0].townPos = { x: 2, y: 1 };
    vis = computeVisible(state, 'p1');
    assert.equal(vis[1 * 24 + 6], 1);
    assert.equal(vis[1 * 24 + 7], 0);
  });

  it('источники обзора: своя шахта (радиус 2) расширяет обзор, чужая — нет', () => {
    const state = initialState();
    // (5,4) не виден p1 от героя (6) и города (8)
    assert.equal(computeVisible(state, 'p1')[4 * 24 + 5], 0);
    // захватываем шахту (3,4) игроком p1: (5,4) на расстоянии 2 → виден
    state.map.tiles[4 * 24 + 3].owner = 'p1';
    const vis = computeVisible(state, 'p1');
    assert.equal(vis[4 * 24 + 5], 1, 'шахта p1 открывает (5,4)');
    assert.equal(vis[4 * 24 + 6], 0, '(6,4) на расстоянии 3 — не виден');
    // для p2 чужая шахта (3,4) обзора не даёт
    assert.equal(computeVisible(state, 'p2')[4 * 24 + 5], 0);
    // своя шахта p2 (20,13) открывает (18,13) (до этого не виден)
    assert.equal(computeVisible(state, 'p2')[13 * 24 + 18], 0);
    state.map.tiles[13 * 24 + 20].owner = 'p2';
    assert.equal(computeVisible(state, 'p2')[13 * 24 + 18], 1);
  });

  it('sourcesOf: герой, город и свои шахты; входной state не мутируется', () => {
    const state = initialState();
    state.map.tiles[4 * 24 + 3].owner = 'p1';
    state.map.tiles[13 * 24 + 20].owner = 'p2';
    const before = JSON.stringify(state);
    const src = sourcesOf(state, 'p1');
    assert.deepEqual(
      src.map((s) => `${s.kind}:${s.x},${s.y}:${s.radius}`).sort(),
      ['hero:1,1:4', 'mine:3,4:2', 'town:1,0:3']
    );
    computeVisible(state, 'p1');
    fogViewFor(state, 'p1', null);
    assert.equal(JSON.stringify(state), before);
    assert.deepEqual(sourcesOf(null, 'p1'), []);
    assert.deepEqual(sourcesOf(state, 'nobody'), []);
  });

  it('mergeExplored: разведанное не забывается, входы не мутируются', () => {
    const explored = new Uint8Array([1, 0, 1, 0]);
    const visible = new Uint8Array([0, 1, 0, 0]);
    const beforeE = Array.from(explored);
    const beforeV = Array.from(visible);
    const merged = mergeExplored(explored, visible);
    assert.deepEqual(Array.from(merged), [1, 1, 1, 0]);
    assert.deepEqual(Array.from(explored), beforeE);
    assert.deepEqual(Array.from(visible), beforeV);
    const again = mergeExplored(merged, new Uint8Array(4));
    assert.deepEqual(Array.from(again), [1, 1, 1, 0]);
  });

  it('fogViewFor/cellFog: visible > explored > unseen; вне карты — unseen', () => {
    const state = initialState();
    const explored = new Uint8Array(432);
    explored[4 * 24 + 7] = 1; // (7,4) разведан, но не видим
    explored[1 * 24 + 1] = 1; // (1,1) видим — visible приоритетнее
    const view = fogViewFor(state, 'p1', explored);
    assert.equal(view.width, 24);
    assert.equal(view.height, 18);
    assert.equal(view.allVisible, false);
    assert.equal(cellFog(view, 1, 1), FOG_STATE.visible, 'видимая клетка — visible');
    assert.equal(cellFog(view, 7, 4), FOG_STATE.explored, 'разведанная — explored');
    assert.equal(cellFog(view, 8, 3), FOG_STATE.unseen, 'неразведанная — unseen');
    assert.equal(isVisibleCell(view, 4, 2), true);
    assert.equal(isVisibleCell(view, 7, 4), false);
    assert.equal(cellFog(view, -1, 5), FOG_STATE.unseen);
    assert.equal(cellFog(view, 24, 5), FOG_STATE.unseen);
    assert.equal(cellFog(view, 1.5, 1), FOG_STATE.unseen);
    assert.equal(cellFog(null, 1, 1), FOG_STATE.unseen);
    assert.equal(cellFog(fogViewFor(null, 'p1', null), 0, 0), FOG_STATE.unseen);
  });

  it('gameOver / winnerId / revealAll снимают туман полностью (432 visible)', () => {
    const explored = new Uint8Array(432);
    for (const makeState of [
      () => {
        const s = initialState();
        s.phase = 'gameOver';
        s.winnerId = 'p1';
        return s;
      },
      () => {
        const s = initialState();
        s.winnerId = 'neutral';
        return s;
      },
    ]) {
      const view = fogViewFor(makeState(), 'p1', explored);
      assert.equal(view.allVisible, true);
      assert.equal(view.cells.length, 432);
      assert.equal(view.cells.every((c) => c === FOG_STATE.visible), true);
    }
    const view = fogViewFor(initialState(), 'p1', explored, { revealAll: true });
    assert.equal(view.allVisible, true);
    assert.equal(view.cells.every((c) => c === FOG_STATE.visible), true);
  });

  it('модель детерминирована, не использует Math.random/время и не мутирует state', () => {
    const state = initialState();
    const before = JSON.stringify(state);
    const realRandom = Math.random;
    Math.random = () => {
      throw new Error('Math.random вызван в fog.js!');
    };
    try {
      const a = fogViewFor(state, 'p1', null);
      const b = fogViewFor(state, 'p1', null);
      assert.deepEqual(Array.from(a.cells), Array.from(b.cells));
      assert.deepEqual(Array.from(computeVisible(state, 'p1')), Array.from(computeVisible(state, 'p1')));
    } finally {
      Math.random = realRandom;
    }
    assert.equal(JSON.stringify(state), before);
  });
});

// ---------- 2. память sessionStorage ----------
describe('F3: fog.js — память разведанных клеток', { skip: SKIP }, () => {
  const {
    fogStorageKey,
    serializeExplored,
    parseExplored,
    loadFogMemory,
    saveFogMemory,
    clearFogMemory,
  } = fogMod || {};

  it('ключ памяти привязан к комнате и игроку', () => {
    assert.equal(fogStorageKey('room1', 'p1'), 'tbs:fog:room1:p1');
    assert.equal(fogStorageKey('room1', 'p2'), 'tbs:fog:room1:p2');
    assert.notEqual(fogStorageKey('a', 'p1'), fogStorageKey('b', 'p1'));
  });

  it('serialize/parse round-trip; мусор и неверная длина → нули', () => {
    const explored = new Uint8Array([1, 0, 0, 1, 1]);
    const raw = serializeExplored(explored);
    assert.equal(raw, '10011');
    assert.deepEqual(Array.from(parseExplored(raw, 5)), [1, 0, 0, 1, 1]);
    for (const bad of [null, undefined, '', '100', '10x11', 123, {}, '111111']) {
      const parsed = parseExplored(bad, 5);
      assert.equal(parsed.length, 5);
      assert.equal(parsed.every((v) => v === 0), true, `битые данные ${String(bad)} → нули`);
    }
    assert.equal(parseExplored('1', 0).length, 0);
  });

  it('save/load/clear: память переживает «F5», комнаты и игроки изолированы', () => {
    const storage = fakeStorage();
    const explored = new Uint8Array(432);
    explored[4 * 24 + 7] = 1;
    explored[3 * 24 + 3] = 1;
    const keyP1 = fogStorageKey('f3', 'p1');
    const keyP2 = fogStorageKey('f3', 'p2');
    assert.equal(saveFogMemory(storage, keyP1, explored), true);
    assert.equal(storage.map.get(keyP1).length, 432);
    assert.equal(storage.map.get(keyP2), undefined);

    const loaded = loadFogMemory(storage, keyP1, 432);
    assert.deepEqual(Array.from(loaded), Array.from(explored));
    const otherPlayer = loadFogMemory(storage, keyP2, 432);
    assert.equal(otherPlayer.every((v) => v === 0), true, 'у p2 своя память');
    const otherRoom = loadFogMemory(storage, fogStorageKey('other', 'p1'), 432);
    assert.equal(otherRoom.every((v) => v === 0), true, 'у другой комнаты своя память');

    assert.equal(clearFogMemory(storage, keyP1), true);
    assert.equal(storage.map.has(keyP1), false);
    assert.equal(loadFogMemory(storage, keyP1, 432).every((v) => v === 0), true);
  });

  it('недоступный storage (исключения) и null безопасны', () => {
    const bad = throwingStorage();
    const explored = new Uint8Array([1, 1, 0]);
    assert.equal(saveFogMemory(bad, 'k', explored), false);
    assert.deepEqual(Array.from(loadFogMemory(bad, 'k', 3)), [0, 0, 0]);
    assert.equal(clearFogMemory(bad, 'k'), false);
    assert.equal(saveFogMemory(null, 'k', explored), false);
    assert.deepEqual(Array.from(loadFogMemory(null, 'k', 3)), [0, 0, 0]);
    assert.equal(clearFogMemory(null, 'k'), false);
  });
});

// ---------- 3. render_map с туманом ----------
describe('F3: render_map — туман на карте', { skip: SKIP }, () => {
  const { renderMap, invalidateMapCache } = mapMod || {};
  const { computeVisible, mergeExplored, fogViewFor } = fogMod || {};

  function exploredWith(state, playerId, cells) {
    const explored = new Uint8Array(state.map.width * state.map.height);
    for (const [x, y] of cells) explored[y * state.map.width + x] = 1;
    return mergeExplored(explored, computeVisible(state, playerId));
  }

  it('unseen перекрыт непрозрачной тьмой; visible — без тумана; explored — вуаль', () => {
    invalidateMapCache();
    withFakeDocument(() => {
      const state = initialState();
      // (3,4) — шахта, разведана, но не видна; (7,4) — монстр, разведан, не виден
      // (шахту не делаем своей: своя шахта дала бы обзор и сделала бы тайл visible)
      const explored = exploredWith(state, 'p1', [
        [3, 4],
        [7, 4],
      ]);
      const view = fogViewFor(state, 'p1', explored);
      const main = makeCanvas(512, 384);
      renderMap(main.canvas, state, 'p1', { fog: view });
      const log = main.log;

      // (22,16) — неразведанный тайл p2: полная тьма 32×32
      assert.equal(fillRectWithStyle(log, 22 * 32, 16 * 32, 32, 32, '#0c110d'), true);
      // (4,2) — видимый гоблин: тьмы и вуали на тайле нет
      assert.equal(fillRectWithStyle(log, 4 * 32, 2 * 32, 32, 32, '#0c110d'), false);
      assert.equal(fillRectWithStyle(log, 4 * 32, 2 * 32, 32, 32, 'rgba(8, 12, 9, 0.52)'), false);
      // (3,4) — разведанная шахта: не тьма, а полупрозрачная вуаль (объект виден)
      assert.equal(fillRectWithStyle(log, 3 * 32, 4 * 32, 32, 32, '#0c110d'), false);
      assert.equal(fillRectWithStyle(log, 3 * 32, 4 * 32, 32, 32, 'rgba(8, 12, 9, 0.52)'), true);
      // (7,4) — разведанный монстр: затирается травой и накрывается вуалью
      assert.equal(fillRectWithStyle(log, 7 * 32, 4 * 32, 32, 32, '#6a8f4a'), true);
      assert.equal(fillRectWithStyle(log, 7 * 32, 4 * 32, 32, 32, 'rgba(8, 12, 9, 0.52)'), true);
    });
    invalidateMapCache();
  });

  it('герой соперника скрыт на невидимой клетке, виден на видимой и при allVisible', () => {
    invalidateMapCache();
    withFakeDocument(() => {
      const state = initialState();
      const fog = fogViewFor(state, 'p1', computeVisible(state, 'p1'));
      const hidden = makeCanvas(512, 384);
      renderMap(hidden.canvas, state, 'p1', { fog });
      const x2 = 22 * 32 + 16;
      const y2 = 16 * 32 + 16;
      const x1 = 1 * 32 + 16;
      const y1 = 1 * 32 + 16;
      assert.equal(hasArc(hidden.log, x1, y1, 8.5), true, 'свой герой виден всегда');
      assert.equal(hasArc(hidden.log, x2, y2, 8.5), false, 'герой p2 скрыт туманом');

      // p2 подошёл в зону обзора p1 (2,2) — расстояние 2
      state.players[1].hero.pos = { x: 2, y: 2 };
      const visFog = fogViewFor(state, 'p1', computeVisible(state, 'p1'));
      const shown = makeCanvas(512, 384);
      renderMap(shown.canvas, state, 'p1', { fog: visFog });
      assert.equal(hasArc(shown.log, 2 * 32 + 16, 2 * 32 + 16, 8.5), true, 'видимый герой p2 нарисован');
    });
    invalidateMapCache();
  });

  it('allVisible (gameOver) даёт тот же кадр, что вызов без fog', () => {
    invalidateMapCache();
    withFakeDocument(() => {
      const state = initialState();
      const plain = makeCanvas(512, 384);
      renderMap(plain.canvas, state, 'p1');
      const viewAll = fogViewFor(state, 'p1', null, { revealAll: true });
      assert.equal(viewAll.allVisible, true);
      const final = makeCanvas(512, 384);
      renderMap(final.canvas, state, 'p1', { fog: viewAll });
      assert.deepEqual(final.log, plain.log, 'при allVisible слой тумана пропускается');
      assert.equal(hasArc(final.log, 22 * 32 + 16, 16 * 32 + 16, 8.5), true, 'герой p2 виден в финале');
    });
    invalidateMapCache();
  });

  it('кэш фона не зависит от тумана: смена fog не перерисовывает offscreen', () => {
    invalidateMapCache();
    withFakeDocument((fake) => {
      const state = initialState();
      const viewA = fogViewFor(state, 'p1', null);
      const explored = new Uint8Array(432);
      explored[4 * 24 + 7] = 1;
      const viewB = fogViewFor(state, 'p1', explored);
      const main = makeCanvas(512, 384);
      renderMap(main.canvas, state, 'p1', { fog: viewA });
      assert.equal(fake.canvases.length, 1);
      assert.equal(fake.canvases[0].contexts, 1);
      renderMap(main.canvas, state, 'p1', { fog: viewB });
      renderMap(main.canvas, state, 'p1', { fog: null });
      assert.equal(fake.canvases[0].contexts, 1, 'туман не входит в подпись кэша');
    });
    invalidateMapCache();
  });

  it('hover: красная рамка атаки только на видимой клетке; на скрытой — белая', () => {
    invalidateMapCache();
    withFakeDocument(() => {
      const state = initialState();
      const explored = new Uint8Array(432);
      explored[4 * 24 + 7] = 1; // (7,4) разведан, монстр скрыт
      const view = fogViewFor(state, 'p1', explored, { revealAll: false });
      // гарантируем, что explored не перекрыт видимостью: (7,4) далеко от p1
      const hidden = makeCanvas(512, 384);
      renderMap(hidden.canvas, state, 'p1', {
        fog: view,
        hoverTile: { x: 7, y: 4, attack: true },
      });
      assert.equal(hasStyle(hidden.log, 'strokeStyle', 'rgba(255, 120, 120, 0.95)'), false);
      assert.equal(hasStyle(hidden.log, 'strokeStyle', 'rgba(255, 255, 255, 0.75)'), true);

      const visible = makeCanvas(512, 384);
      renderMap(visible.canvas, state, 'p1', {
        fog: view,
        hoverTile: { x: 4, y: 2, attack: true }, // видимый гоблин
      });
      assert.equal(hasStyle(visible.log, 'strokeStyle', 'rgba(255, 120, 120, 0.95)'), true);
    });
    invalidateMapCache();
  });

  it('с туманом state не мутируется и Math.random не вызывается', () => {
    invalidateMapCache();
    withFakeDocument(() => {
      const state = initialState();
      const before = JSON.stringify(state);
      const view = fogViewFor(state, 'p1', null);
      const realRandom = Math.random;
      Math.random = () => {
        throw new Error('Math.random вызван в renderMap!');
      };
      try {
        renderMap(makeCanvas(512, 384).canvas, state, 'p1', { fog: view });
      } finally {
        Math.random = realRandom;
      }
      assert.equal(JSON.stringify(state), before);
    });
    invalidateMapCache();
  });
});

// ---------- 4. render_minimap с туманом ----------
describe('F3: render_minimap — туман на миникарте', { skip: SKIP }, () => {
  const { renderMinimap } = minimapMod || {};
  const { computeVisible, mergeExplored, fogViewFor } = fogMod || {};

  function viewFor(state, playerId, cells, extra = {}) {
    const explored = new Uint8Array(state.map.width * state.map.height);
    for (const [x, y] of cells) explored[y * state.map.width + x] = 1;
    return fogViewFor(state, playerId, mergeExplored(explored, computeVisible(state, playerId)), extra);
  }

  it('432 тайла покрыты и при тумане; неразведанное — тьма; видимый монстр нарисован', () => {
    const state = initialState();
    const view = fogViewFor(state, 'p1', null);
    const { canvas, log } = makeCanvas(192, 144);
    renderMinimap(canvas, state, 'p1', { fog: view });

    const covered = new Set();
    for (const c of calls(log, 'fillRect')) {
      if (c.args[2] === 8 && c.args[3] === 8 && c.args[0] % 8 === 0 && c.args[1] % 8 === 0) {
        covered.add(`${c.args[0]},${c.args[1]}`);
      }
    }
    assert.equal(covered.size, 432, 'все 432 тайла 8×8 отрисованы');
    // тайл p2 (22,16) — тьма
    assert.equal(fillRectWithStyle(log, 176, 128, 8, 8, '#0c110d'), true);
    // видимый гоблин (4,2) → центр (36,20), радиус 2.4
    assert.equal(hasArc(log, 36, 20, 2.4), true, 'видимый гоблин нарисован');
    // невидимые стражи (8,3) → (68,28), (7,4) → (60,36)
    assert.equal(hasArc(log, 68, 28, 2.4), false, 'скрытый страж (8,3) не нарисован');
    assert.equal(hasArc(log, 60, 36, 2.4), false, 'скрытый стрелок (7,4) не нарисован');
  });

  it('герой соперника скрыт; свой герой с кольцом виден всегда', () => {
    const state = initialState();
    const { canvas, log } = makeCanvas(192, 144);
    renderMinimap(canvas, state, 'p1', { fog: fogViewFor(state, 'p1', null) });
    const dots = calls(log, 'arc').filter((c) => Math.abs(c.args[2] - 3.8) < 0.001);
    assert.equal(dots.length, 1, 'только свой герой');
    assert.deepEqual(dots[0].args.slice(0, 2), [12, 12]);
    assert.ok(hasArc(log, 12, 12, 5.6, 0.01), 'кольцо своего героя');
    assert.equal(hasArc(log, 180, 132, 5.6, 0.01), false);
    assert.equal(hasStyle(log, 'fillStyle', '#d64a4a'), false, 'скрытых объектов p2 нет');
  });

  it('explored: монстр скрыт, шахта/город и полоска владельца видны под вуалью', () => {
    const state = initialState();
    state.map.tiles[13 * 24 + 20].owner = 'p2'; // шахта p2 (20,13) → (160,104)
    const view = viewFor(state, 'p1', [
      [7, 4], // стрелок-монстр → (56,32)
      [20, 13], // шахта p2 → (160,104)
      [22, 17], // город p2 → (176,136)
    ]);
    const { canvas, log } = makeCanvas(192, 144);
    renderMinimap(canvas, state, 'p1', { fog: view });

    // (7,4) разведан: монстр не нарисован, но есть вуаль
    assert.equal(hasArc(log, 60, 36, 2.4), false, 'монстр в explored скрыт');
    assert.equal(fillRectWithStyle(log, 56, 32, 8, 8, 'rgba(8, 12, 9, 0.52)'), true);
    // (20,13) разведан: шахта и полоска владельца видны (полоска поверх вуали)
    assert.equal(fillRectWithStyle(log, 160, 104, 8, 8, '#7f8487'), true, 'шахта нарисована');
    assert.equal(fillRectWithStyle(log, 165, 104, 3, 8, '#d64a4a'), true, 'полоска p2 видна');
    // (22,17) разведан: город нарисован, герой p2 по-прежнему скрыт
    assert.equal(fillRectWithStyle(log, 176, 136, 8, 8, '#e2d2a8'), false, 'стены города рисуются не полным тайлом');
    assert.equal(hasStyle(log, 'fillStyle', '#e2d2a8'), true, 'город в explored виден');
    assert.equal(fillRectWithStyle(log, 176, 136, 8, 8, 'rgba(8, 12, 9, 0.52)'), true);
    assert.equal(hasArc(log, 180, 132, 3.8), false, 'герой p2 в explored скрыт');
  });

  it('allVisible (gameOver) даёт тот же кадр, что вызов без fog: оба героя и все объекты', () => {
    const state = initialState();
    const plain = makeCanvas(192, 144);
    renderMinimap(plain.canvas, state, 'p1');
    const final = makeCanvas(192, 144);
    renderMinimap(final.canvas, state, 'p1', { fog: fogViewFor(state, 'p1', null, { revealAll: true }) });
    assert.deepEqual(final.log, plain.log, 'при allVisible туман пропускается');
    const dots = calls(final.log, 'arc').filter((c) => Math.abs(c.args[2] - 3.8) < 0.001);
    assert.equal(dots.length, 2, 'в финале видны оба героя');
  });

  it('fx.heroPos двигает своего героя и при тумане; state не мутируется, Math.random нет', () => {
    const state = initialState();
    const before = JSON.stringify(state);
    const view = viewFor(state, 'p1', []);
    const realRandom = Math.random;
    Math.random = () => {
      throw new Error('Math.random вызван в renderMinimap!');
    };
    try {
      const { canvas, log } = makeCanvas(192, 144);
      renderMinimap(canvas, state, 'p1', { fog: view, heroPos: { p1: { x: 2.5, y: 4 } } });
      assert.ok(hasArc(log, 24, 36, 3.8, 0.01), 'свой герой в дробной позиции');
      assert.equal(hasArc(log, 12, 12, 3.8, 0.01), false);
      assert.equal(hasArc(log, 180, 132, 3.8, 0.01), false, 'герой p2 скрыт');
    } finally {
      Math.random = realRandom;
    }
    assert.equal(JSON.stringify(state), before);
  });
});

// ---------- 5. статические проверки ----------
describe('F3: статические проверки тумана', () => {
  it('fog.js — чистый модуль без Math.random/времени/DOM', () => {
    const src = readPublic('fog.js');
    assert.equal(/Math\.random\s*\(/.test(src), false, 'нет Math.random');
    assert.equal(/\bDate\.now\b|\bperformance\.now\b|setTimeout\s*\(|setInterval\s*\(/.test(src), false);
    assert.equal(/\b(?:document|window)\s*\./.test(src), false, 'без обращений к DOM/window');
    assert.match(src, /export function computeVisible\(/);
    assert.match(src, /export function fogViewFor\(/);
    assert.match(src, /export function fogStorageKey\(/);
    assert.match(src, /export function loadFogMemory\(/);
    assert.match(src, /export function saveFogMemory\(/);
    assert.match(src, /export function clearFogMemory\(/);
    assert.match(src, /tbs:fog:/);
  });

  it('render_*.js не используют Math.random; туман опционален (fx.fog)', () => {
    const CALL = /Math\.random\s*\(/;
    for (const name of fs.readdirSync(PUBLIC_DIR).filter((n) => /^render_.*\.js$/.test(n))) {
      assert.equal(CALL.test(readPublic(name)), false, `${name}: нет Math.random`);
    }
    assert.match(readPublic('render_map.js'), /drawFogPass\(ctx, state, fog\)/);
    assert.match(readPublic('render_map.js'), /fx\.fog/);
    assert.match(readPublic('render_map.js'), /fogCellAt\(fog, anim\.hoverTile\.x/);
    assert.match(readPublic('render_minimap.js'), /fx\.fog/);
    assert.match(readPublic('render_minimap.js'), /const fog = anim\.fog && !anim\.fog\.allVisible \? anim\.fog : null/);
  });

  it('client.js: импорт fog.js, память, передача fog, hover, gameOver, tbsDebug', () => {
    const client = readPublic('client.js');
    assert.match(client, /from '\.\/fog\.js'/);
    assert.match(client, /fogStorageKey\(roomId, myPlayerId\)/);
    assert.match(client, /updateFog\(\{ reset: true \}\)/, 'game_start сбрасывает память');
    assert.match(client, /updateFog\(\{ load: true \}\)/, 'state_sync восстанавливает память');
    const stateUpdate = client.slice(client.indexOf("socket.on('state_update'"), client.indexOf("socket.on('battle_started'"));
    assert.match(stateUpdate, /updateFog\(\);/, 'state_update дополняет память');
    const gameOver = client.slice(client.indexOf("socket.on('game_over'"), client.indexOf("socket.on('action_rejected'"));
    assert.match(gameOver, /updateFog\(\);/, 'game_over снимает туман');
    assert.match(client, /fog: fogView/, 'renderMinimap получает fog');
    assert.match(client, /fogView \? \{ fog: fogView \} : \{\}/, 'renderMap получает fog через fx');
    assert.match(client, /cellFog\(fogView, targetX, targetY\) !== FOG_STATE\.visible/, 'hover не атакует скрытых');
    assert.match(client, /get fog\(\)/);
    assert.match(client, /fogAt\(x, y\)/);
    assert.match(client, /getItem|sessionStorage/, 'sessionStorage используется через fog.js/');
  });

  it('client.js сохраняет инварианты F1/F2 (Math.random, renderAll, конец файла)', () => {
    const client = readPublic('client.js');
    const sessionStart = client.indexOf('function loadOrCreateSessionId');
    const sessionEnd = client.indexOf('const sessionId = loadOrCreateSessionId');
    let index = client.indexOf('Math.random');
    let count = 0;
    while (index !== -1) {
      count += 1;
      assert.ok(index > sessionStart && index < sessionEnd);
      index = client.indexOf('Math.random', index + 1);
    }
    assert.equal(count, 1);
    const renderAllBody = client.slice(client.indexOf('function renderAll('), client.indexOf('function canvasPoint('));
    assert.match(renderAllBody, /renderHeroPanel\(fx\);/);
    assert.match(client.slice(-200), /renderStatus\(\);\s*renderHeroPanel\(\);/);
  });
});
