// Ступень H3: большая карта 24×18 (432 тайла), смешанные отряды с кавалерией/магом,
// камера 16×12 (512×384) с автоследованием/перетаскиванием/кликом по миникарте,
// миникарта 192×144 (клетка 8×8) с рамкой окна и туман на 432 клетки.
// Серверные контракты, чистые хелперы камеры, рендер и клиентская проводка.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const engine = require('../server/engine');

let mapMod = null;
let minimapMod = null;
let fogMod = null;
try {
  mapMod = require('../public/render_map.js');
  minimapMod = require('../public/render_minimap.js');
  fogMod = require('../public/fog.js');
} catch (err) {
  mapMod = null;
}

const SKIP =
  mapMod && minimapMod && fogMod
    ? false
    : 'нужен Node 20.19+/22+ (require ES-модулей public/*.js)';
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
}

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
    canvas: { width, height, getContext: () => ctx },
  };
}

function withFakeDocument(fn) {
  const created = [];
  const prev = global.document;
  global.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const log = [];
      const ctx = makeCtx(log);
      const canvas = {
        width: 0,
        height: 0,
        log,
        getContext: () => ctx,
      };
      created.push(canvas);
      return canvas;
    },
  };
  try {
    return fn(created);
  } finally {
    if (prev === undefined) delete global.document;
    else global.document = prev;
  }
}

const tileAt = (state, x, y) => state.map.tiles[y * state.map.width + x];
const mirror = (x, y, map) => ({ x: map.width - 1 - x, y: map.height - 1 - y });
const calls = (log, method) => log.filter((c) => c.m === method);

describe('H3: серверная карта 24×18', () => {
  it('карта 24×18 (432 тайла), каждый тайл ровно из 6 полей', () => {
    const state = engine.createInitialState('H3');
    assert.equal(state.map.width, 24);
    assert.equal(state.map.height, 18);
    assert.equal(state.map.tiles.length, 432);
    state.map.tiles.forEach((tile, i) => {
      assert.deepEqual(Object.keys(tile).sort(), ['monster', 'object', 'owner', 'terrain', 'x', 'y']);
      assert.equal(tile.x, i % 24);
      assert.equal(tile.y, Math.floor(i / 24));
    });
  });

  it('старты, города и герои симметричны: (1,1)↔(22,16), (1,0)↔(22,17)', () => {
    const state = engine.createInitialState('H3');
    const p1 = state.players.find((p) => p.id === 'p1');
    const p2 = state.players.find((p) => p.id === 'p2');
    assert.deepEqual(p1.hero.pos, { x: 1, y: 1 });
    assert.deepEqual(p2.hero.pos, { x: 22, y: 16 });
    assert.deepEqual(p1.townPos, { x: 1, y: 0 });
    assert.deepEqual(p2.townPos, { x: 22, y: 17 });
    for (const player of state.players) {
      const start = tileAt(state, player.hero.pos.x, player.hero.pos.y);
      assert.equal(start.terrain, 'grass');
      assert.equal(start.object, null);
      const town = tileAt(state, player.townPos.x, player.townPos.y);
      assert.equal(town.object, 'town');
    }
    assert.equal(state.currentPlayerId, 'p1');
    assert.equal(state.phase, 'adventure');
  });

  it('6 шахт, 4 сундука, леса и монстры — зеркальные пары без пересечений', () => {
    const state = engine.createInitialState('H3');
    const tiles = state.map.tiles;
    const mines = tiles.filter((t) => t.object === 'mine');
    const chests = tiles.filter((t) => t.object === 'chest');
    const towns = tiles.filter((t) => t.object === 'town');
    const monsters = tiles.filter((t) => t.object === 'monster');
    const forests = tiles.filter((t) => t.terrain === 'forest');
    assert.equal(mines.length, 6);
    assert.equal(chests.length, 4);
    assert.equal(towns.length, 2);
    assert.equal(forests.length, 8);
    assert.ok(monsters.length >= 12);

    // Все шахты/сундуки/леса/монстры в парах относительно центра
    for (const list of [mines, chests, forests]) {
      for (const tile of list) {
        const m = mirror(tile.x, tile.y, state.map);
        const other = tileAt(state, m.x, m.y);
        assert.equal(other.object, tile.object === 'mine' ? 'mine' : tile.object);
        if (tile.terrain === 'forest') assert.equal(other.terrain, 'forest');
        assert.notDeepEqual({ x: tile.x, y: tile.y }, m);
      }
    }
    for (const tile of monsters) {
      const m = mirror(tile.x, tile.y, state.map);
      assert.equal(tileAt(state, m.x, m.y).object, 'monster');
    }

    // Старые координаты сохранены + новые зеркальные
    for (const pos of [{ x: 3, y: 4 }, { x: 8, y: 2 }, { x: 12, y: 7 }]) {
      assert.equal(tileAt(state, pos.x, pos.y).object, 'mine');
    }
    for (const pos of [{ x: 5, y: 5 }, { x: 10, y: 5 }]) {
      assert.equal(tileAt(state, pos.x, pos.y).object, 'chest');
    }
    assert.equal(new Set(mines.map((t) => `${t.x},${t.y}`)).size, mines.length);
    assert.equal(new Set(chests.map((t) => `${t.x},${t.y}`)).size, chests.length);
    assert.equal(new Set(monsters.map((t) => `${t.x},${t.y}`)).size, monsters.length);

    // Леса непроходимы и не совпадают с объектами (кроме монстров-стражей леса — таких нет)
    for (const tile of forests) {
      assert.equal(tile.object, null);
      assert.equal(tile.monster, null);
    }
    // Старый конфликт (12,8) с зеркалом (11,9) устранён: лес не на монстрах/шахтах/сундуках
    for (const pos of [{ x: 12, y: 8 }, { x: 11, y: 9 }]) {
      assert.equal(tileAt(state, pos.x, pos.y).terrain, 'grass');
    }
  });

  it('смешанные отряды H3 включают кавалерию и мага; старые отряды на месте', () => {
    const state = engine.createInitialState('H3');
    for (const pos of [{ x: 17, y: 8 }, { x: 6, y: 9 }]) {
      const tile = tileAt(state, pos.x, pos.y);
      assert.equal(tile.object, 'monster');
      assert.ok(Array.isArray(tile.monster.stacks));
      const types = tile.monster.stacks.map((s) => s.type);
      assert.deepEqual(types, ['goblin', 'cavalry', 'mage']);
      assert.deepEqual(tile.monster.stacks.map((s) => s.count), [4, 2, 1]);
    }
    // одиночные и смешанные старые стражи
    const oldSingle = tileAt(state, 4, 2);
    assert.deepEqual(oldSingle.monster, { type: 'goblin', count: 3 });
    const oldArcher = tileAt(state, 7, 4);
    assert.deepEqual(oldArcher.monster, { type: 'archer', count: 2 });
    const oldGuard = tileAt(state, 8, 3);
    assert.equal(oldGuard.monster.stacks.length, 2);
    const oldPass = tileAt(state, 8, 5);
    assert.deepEqual(oldPass.monster.stacks.map((s) => s.count), [3, 3, 2]);
    assert.equal(tileAt(state, 11, 9).object, 'monster');
  });

  it('бой с отрядом (goblin+cavalry+mage) стартует и параметры H1 сохранены', () => {
    const battleLogic = require('../server/battle');
    assert.equal(battleLogic.unitStats('cavalry').moveRange, 5);
    assert.equal(battleLogic.unitStats('mage').range, 4);

    const base = engine.createInitialState('H3');
    const state = structuredClone(base);
    const p1 = state.players.find((p) => p.id === 'p1');
    p1.hero.pos = { x: 6, y: 8 }; // рядом с отрядом (6,9)
    const res = engine.applyAction(state, 'p1', { type: 'move_hero', to: { x: 6, y: 9 } });
    assert.equal(res.ok, true, res.reason);
    const next = res.state;
    assert.equal(next.phase, 'battle');
    assert.ok(next.battle);
    assert.equal(next.battle.monsterTileIndex, 9 * 24 + 6);
    const neutral = next.battle.units.filter((u) => u.owner === 'neutral');
    const types = neutral.map((u) => u.type);
    assert.ok(types.includes('cavalry'));
    assert.ok(types.includes('mage'));
    assert.ok(types.includes('goblin'));
    assert.equal(neutral.length, 3);
    // герой остался на месте, очки движения списаны за дистанцию 1
    assert.deepEqual(next.players.find((p) => p.id === 'p1').hero.pos, { x: 6, y: 8 });
    // входное состояние не мутировано
    assert.deepEqual(p1.hero.pos, { x: 6, y: 8 });
  });
});

describe('H3: камера и рендер карты', () => {
  it('хелперы окна 16×12 и пределов камеры', () => {
    assert.equal(mapMod.VIEW_WIDTH, 512);
    assert.equal(mapMod.VIEW_HEIGHT, 384);
    assert.equal(mapMod.MAP_TILE_SIZE, 32);
    const map = { width: 24, height: 18 };
    assert.deepEqual(mapMod.clampCamera({ x: -50, y: -1 }, map), { x: 0, y: 0 });
    assert.deepEqual(mapMod.clampCamera({ x: 999, y: 999 }, map), { x: 256, y: 192 });
    assert.deepEqual(mapMod.clampCamera({ x: 100, y: 50 }, map), { x: 100, y: 50 });
    assert.deepEqual(mapMod.clampCamera({ x: 100, y: 50 }, { width: 16, height: 12 }), { x: 0, y: 0 });
    assert.deepEqual(mapMod.clampCamera(undefined, map), { x: 0, y: 0 });
  });

  it('cameraForHero центрирует на своём герое и прижимается к краям мира', () => {
    const state = engine.createInitialState('H3');
    // p1 (1,1) у левого верхнего края → (0,0)
    assert.deepEqual(mapMod.cameraForHero(state, 'p1'), { x: 0, y: 0 });
    // p2 (22,16) у правого нижнего → (256,192)
    assert.deepEqual(mapMod.cameraForHero(state, 'p2'), { x: 256, y: 192 });
    // центр карты: (12.5*32-256, 8.5*32-192) = (144, 80)
    state.players[0].hero.pos = { x: 12, y: 8 };
    assert.deepEqual(mapMod.cameraForHero(state, 'p1'), { x: 144, y: 80 });
    // фолбэк без игроков/позиции
    assert.deepEqual(mapMod.cameraForHero({ map: { width: 24, height: 18 }, players: [] }, 'p1'), {
      x: 0,
      y: 0,
    });
  });

  it('renderMap рисует окно 512×384 со сдвигом камеры и кэшем мира 768×576', () => {
    const state = engine.createInitialState('H3');
    const main = makeCanvas(512, 384);
    withFakeDocument((created) => {
      mapMod.invalidateMapCache();
      mapMod.renderMap(main.canvas, state, 'p1', { camera: { x: 144, y: 80 } });
      assert.equal(created.length, 1);
      assert.equal(created[0].width, 768);
      assert.equal(created[0].height, 576);
    });
    const clear = calls(main.log, 'clearRect')[0];
    assert.deepEqual(clear.args, [0, 0, 512, 384]);
    const translate = calls(main.log, 'translate')[0];
    assert.deepEqual(translate.args, [-144, -80]);
    const image = calls(main.log, 'drawImage')[0];
    assert.equal(image.args[0].width, 768);
    assert.equal(image.args[0].height, 576);
    assert.deepEqual(image.args.slice(1), [0, 0, 768, 576]);

    // без камеры — сдвиг (0,0), обратная совместимость
    const noCam = makeCanvas(512, 384);
    withFakeDocument(() => {
      mapMod.renderMap(noCam.canvas, state, 'p2');
    });
    assert.deepEqual(calls(noCam.log, 'translate')[0].args, [0, 0]);
    assert.deepEqual(calls(noCam.log, 'clearRect')[0].args, [0, 0, 512, 384]);
  });

  it('renderMap при HiDPI (буфер 1024×768) кэширует мир в масштабе 2 и клипует окно 512×384', () => {
    const state = engine.createInitialState('H3');
    const main = makeCanvas(1024, 768);
    withFakeDocument((created) => {
      mapMod.invalidateMapCache();
      mapMod.renderMap(main.canvas, state, 'p2', { camera: { x: 256, y: 192 } });
      assert.equal(created.length, 1);
      assert.equal(created[0].width, 1536);
      assert.equal(created[0].height, 1152);
    });
    const clear = calls(main.log, 'clearRect')[0];
    assert.deepEqual(clear.args, [0, 0, 512, 384]);
    assert.deepEqual(calls(main.log, 'setTransform')[0].args, [2, 0, 0, 2, 0, 0]);
    assert.deepEqual(calls(main.log, 'translate')[0].args, [-256, -192]);
    const image = calls(main.log, 'drawImage')[0];
    assert.equal(image.args[0].width, 1536);
    assert.equal(image.args[0].height, 1152);
    assert.deepEqual(image.args.slice(1), [0, 0, 768, 576]);
  });
});

describe('H3: миникарта 192×144 и рамка окна', () => {
  it('размеры 192×144 и клетка ровно 8×8 px (24×18)', () => {
    assert.equal(minimapMod.MINIMAP_WIDTH, 192);
    assert.equal(minimapMod.MINIMAP_HEIGHT, 144);
    const state = engine.createInitialState('H3');
    const mm = makeCanvas(192, 144);
    minimapMod.renderMinimap(mm.canvas, state, 'p1');
    // тайл (3,4) шахта: fillRect(px, py, 8, 8) с цветом шахты
    assert.ok(
      mm.log.some(
        (c) =>
          c.m === 'fillRect' &&
          c.args[0] === 24 &&
          c.args[1] === 32 &&
          c.args[2] === 8 &&
          c.args[3] === 8
      )
    );
    // герои (1,1) и (22,16): центры (12,12) и (180,132) — круги радиуса 3.8
    assert.ok(mm.log.some((c) => c.m === 'arc' && c.args[0] === 12 && c.args[1] === 12 && c.args[2] === 3.8));
    assert.ok(mm.log.some((c) => c.m === 'arc' && c.args[0] === 180 && c.args[1] === 132 && c.args[2] === 3.8));
  });

  it('рамка окна 128×96 px: смещение x=cam.x/4, y=cam.y/4, поверх маркеров', () => {
    const state = engine.createInitialState('H3');
    const mm = makeCanvas(192, 144);
    minimapMod.renderMinimap(mm.canvas, state, 'p1', { camera: { x: 64, y: 48 } });
    // 64/768*192=16, 48/576*144=12; 512/768*192=128, 384/576*144=96
    const fillIdx = mm.log.findIndex(
      (c) => c.m === 'fillRect' && c.args[0] === 16 && c.args[1] === 12 && c.args[2] === 128 && c.args[3] === 96
    );
    assert.ok(fillIdx >= 0, 'заливка рамки окна');
    assert.ok(
      mm.log.some(
        (c) => c.m === 'strokeRect' && c.args[0] === 17 && c.args[1] === 13 && c.args[2] === 126 && c.args[3] === 94
      )
    );
    // рамка рисуется после героев (последние arc-вызовы раньше рамки)
    const lastHeroArc = mm.log.map((c) => c.m).lastIndexOf('arc');
    assert.ok(fillIdx > lastHeroArc, 'рамка поверх маркеров');
    // белая обводка
    assert.ok(mm.log.some((c) => c.m === 'set:strokeStyle' && c.args[0] === '#ffffff'));

    // прижатая камера (999,999) → (256,192) → x=64, y=48
    const clamped = makeCanvas(192, 144);
    minimapMod.renderMinimap(clamped.canvas, state, 'p1', { camera: { x: 999, y: 999 } });
    assert.ok(
      clamped.log.some(
        (c) => c.m === 'fillRect' && c.args[0] === 64 && c.args[1] === 48 && c.args[2] === 128 && c.args[3] === 96
      )
    );
  });

  it('без fx.camera рамка не рисуется (обратная совместимость)', () => {
    const state = engine.createInitialState('H3');
    const mm = makeCanvas(192, 144);
    minimapMod.renderMinimap(mm.canvas, state, 'p1');
    assert.equal(
      mm.log.some((c) => c.m === 'fillRect' && c.args[2] === 128 && c.args[3] === 96),
      false
    );
    assert.equal(mm.log.some((c) => c.m === 'strokeRect' && c.args[2] === 126), false);
  });

  it('index.html и style.css: миникарта 192×144, карта 512×384', () => {
    const html = readPublic('index.html');
    assert.match(html, /id="minimap-canvas"[^>]*width="192"[^>]*height="144"/);
    assert.match(html, /id="map-canvas" width="512" height="384"/);
    const css = readPublic('style.css');
    assert.match(css, /\.minimap-canvas\s*\{[^}]*width:\s*192px;[^}]*height:\s*144px;/s);
    assert.match(css, /#map-canvas\s*\{[^}]*touch-action:\s*none;/s);
  });
});

describe('H3: туман войны на 432 клетки', () => {
  it('обзор/видимость считаются по карте 24×18; старые 192-символьные записи сбрасываются', () => {
    const state = engine.createInitialState('H3');
    const visible = fogMod.computeVisible(state, 'p1');
    assert.equal(visible.length, 432);
    assert.equal(visible[1 * 24 + 1], 1);
    // старт p2 (22,16) вне радиуса героя/города p1
    assert.equal(visible[16 * 24 + 22], 0);
    const view = fogMod.fogViewFor(state, 'p1');
    assert.equal(view.width, 24);
    assert.equal(view.height, 18);
    assert.equal(view.cells.length, 432);
    assert.equal(view.cells[1 * 24 + 1], fogMod.FOG_STATE.visible);
    assert.equal(view.cells[16 * 24 + 22], fogMod.FOG_STATE.unseen);

    const explored = new Uint8Array(432);
    explored[1 * 24 + 1] = 1;
    explored[8 * 24 + 3] = 1;
    const raw = fogMod.serializeExplored(explored);
    assert.equal(raw.length, 432);
    assert.equal(raw[1 * 24 + 1], '1');
    assert.deepEqual(Array.from(fogMod.parseExplored(raw, 432)), Array.from(explored));

    // старая запись длины 192 при ожидаемых 432 → нули (безопасный сброс)
    const oldRaw = '1'.repeat(192);
    const parsed = fogMod.parseExplored(oldRaw, 432);
    assert.equal(parsed.length, 432);
    assert.ok(parsed.every((v) => v === 0));

    const storage = {
      value: oldRaw,
      getItem() {
        return this.value;
      },
      setItem(k, v) {
        this.value = v;
      },
    };
    const loaded = fogMod.loadFogMemory(storage, 'tbs:fog:H3:p1', 432);
    assert.equal(loaded.length, 432);
    assert.ok(loaded.every((v) => v === 0));
  });

  it('renderMap с туманом: unseen-клетки (22,16) и (12,8) перекрываются вуалью', () => {
    const state = engine.createInitialState('H3');
    const fog = fogMod.fogViewFor(state, 'p1');
    const main = makeCanvas(512, 384);
    withFakeDocument(() => {
      mapMod.invalidateMapCache();
      mapMod.renderMap(main.canvas, state, 'p1', { camera: { x: 0, y: 0 }, fog });
    });
    // unseen (22,16) — за пределами окна, тёмная заливка всё равно рисуется в мировых px
    assert.ok(
      main.log.some(
        (c) => c.m === 'fillRect' && c.args[0] === 22 * 32 && c.args[1] === 16 * 32 && c.args[2] === 32 && c.args[3] === 32
      )
    );
    assert.ok(main.log.some((c) => c.m === 'set:fillStyle' && c.args[0] === '#0c110d'));
    // герой p2 скрыт (невидимая клетка) — его круг цвета red не рисуется
    assert.equal(main.log.some((c) => c.m === 'set:fillStyle' && c.args[0] === '#e05a4f'), false);
  });
});

describe('H3: клиентская проводка камеры', () => {
  it('client.js: mapLogicalSize фиксирован 512×384, камера и клики по миникарте подключены', () => {
    const src = readPublic('client.js');
    assert.match(
      src,
      /function mapLogicalSize\(\)\s*\{[\s\S]{0,400}?return \{ width: VIEW_WIDTH, height: VIEW_HEIGHT \};/
    );
    assert.match(src, /cameraForHero\(state, myPlayerId\)/);
    assert.match(src, /clampCamera\(/);
    assert.match(src, /point\.px \+ camera\.x/);
    assert.match(src, /point\.py \+ camera\.y/);
    assert.match(src, /minimapCanvas\.addEventListener\('click', handleMinimapClick\)/);
    assert.match(src, /MAP_DRAG_THRESHOLD/);
    assert.match(src, /renderMap\(mapCanvas, state, myPlayerId, Object\.assign\(\{\}, outFx \|\| \{\}, \{ camera \}\)\)/);
    assert.match(src, /renderMinimap\(minimapCanvas, state, myPlayerId, \{[\s\S]{0,200}?camera/);
    assert.match(src, /get camera\(\)/);
    // новые state-события возвращают автоследование
    assert.match(src, /cameraFree = false; \/\/ H3: новая партия/);
    assert.match(src, /cameraFree = false; \/\/ H3: новое состояние/);
  });

  it('render_minimap.js не использует Math.random и не мутирует state', () => {
    const src = readPublic('render_minimap.js');
    assert.equal(/Math\.random\s*\(/.test(src), false);
    const state = engine.createInitialState('H3');
    const before = JSON.stringify(state);
    const mm = makeCanvas(192, 144);
    minimapMod.renderMinimap(mm.canvas, state, 'p1', { camera: { x: 50, y: 50 } });
    assert.equal(JSON.stringify(state), before);
  });
});
