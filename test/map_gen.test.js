// Ступень P1 — test/map_gen.test.js.
// Генератор случайных симметричных карт 24×18 (server/map_gen.js), его подключение
// в engine.createInitialState (options.mapSeed), комнаты (rooms.js: randomMap/mapSeed,
// crypto.randomInt, снапшот, «Реванш») и клиентский чекбокс #lobby-random-map.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const mapGen = require('../server/map_gen');
const engine = require('../server/engine');
const rooms = require('../server/rooms');
const ai = require('../server/ai');

const ROOT = path.join(__dirname, '..');
const W = 24;
const H = 18;

function readServer(name) {
  return fs.readFileSync(path.join(ROOT, 'server', name), 'utf8');
}

function readPublic(name) {
  return fs.readFileSync(path.join(ROOT, 'public', name), 'utf8');
}

function mapCounts(state) {
  const tiles = state.map.tiles;
  return {
    forests: tiles.filter((t) => t.terrain === 'forest').length,
    mines: tiles.filter((t) => t.object === 'mine').length,
    chests: tiles.filter((t) => t.object === 'chest').length,
    shrines: tiles.filter((t) => t.object === 'shrine').length,
    monsters: tiles.filter((t) => t.object === 'monster').length,
    towns: tiles.filter((t) => t.object === 'town').length,
  };
}

function tileAt(state, x, y) {
  return state.map.tiles[y * state.map.width + x];
}

// Зеркальная симметрия S(x, y) = (23 - x, 17 - y).
function assertMapSymmetric(state) {
  const tiles = state.map.tiles;
  const at = (x, y) => tiles[y * W + x];
  for (const tile of tiles) {
    const other = at(W - 1 - tile.x, H - 1 - tile.y);
    assert.equal(other.terrain, tile.terrain, `лес не зеркален (${tile.x},${tile.y})`);
    assert.equal(other.object, tile.object, `объект не зеркален (${tile.x},${tile.y})`);
    assert.deepEqual(other.monster, tile.monster, `отряд не зеркален (${tile.x},${tile.y})`);
  }
}

// BFS по траве (лес непроходим): все проходимые тайлы должны быть достижимы из (1,1).
function assertMapConnected(state) {
  const tiles = state.map.tiles;
  const visited = new Set();
  const startKey = 1 * W + 1;
  const stack = [startKey];
  visited.add(startKey);
  while (stack.length) {
    const key = stack.pop();
    const x = key % W;
    const y = (key - x) / W;
    const neighbors = [
      { x: x - 1, y },
      { x: x + 1, y },
      { x, y: y - 1 },
      { x, y: y + 1 },
    ];
    for (const n of neighbors) {
      if (n.x < 0 || n.y < 0 || n.x >= W || n.y >= H) continue;
      const nk = n.y * W + n.x;
      if (visited.has(nk)) continue;
      if (tiles[nk].terrain === 'forest') continue;
      visited.add(nk);
      stack.push(nk);
    }
  }
  for (const tile of tiles) {
    if (tile.terrain === 'forest') continue;
    assert.ok(visited.has(tile.y * W + tile.x), `тайл (${tile.x},${tile.y}) недостижим из (1,1)`);
  }
  assert.ok(visited.has(16 * W + 22), 'герой p2 (22,16) достижим');
}

// Города/герои и свободная зона радиуса 2 вокруг них — только трава без объектов
// (кроме самих городов в (1,0) и (22,17)).
function assertSafeZoneFree(state) {
  const anchors = [
    { x: 1, y: 0 },
    { x: 22, y: 17 },
    { x: 1, y: 1 },
    { x: 22, y: 16 },
  ];
  for (const tile of state.map.tiles) {
    const near = anchors.some((a) => Math.abs(tile.x - a.x) + Math.abs(tile.y - a.y) <= 2);
    if (!near) continue;
    const isTown =
      (tile.x === 1 && tile.y === 0) || (tile.x === 22 && tile.y === 17);
    assert.equal(tile.terrain, 'grass', `лес в свободной зоне (${tile.x},${tile.y})`);
    if (isTown) {
      assert.equal(tile.object, 'town', `город на (${tile.x},${tile.y})`);
    } else {
      assert.equal(tile.object, null, `объект в свободной зоне (${tile.x},${tile.y})`);
    }
    assert.equal(tile.monster, null, `отряд в свободной зоне (${tile.x},${tile.y})`);
  }
}

function monsterGroups(layout) {
  const groups = { goblinSingles: 0, archerSingles: 0, mixed: 0 };
  for (const m of layout.monsters) {
    if (Array.isArray(m.stacks)) groups.mixed += 1;
    else if (m.type === 'goblin') groups.goblinSingles += 1;
    else if (m.type === 'archer') groups.archerSingles += 1;
  }
  return groups;
}

function monsterSignature(m) {
  if (Array.isArray(m.stacks)) {
    return `s:${m.stacks.map((s) => `${s.type}x${s.count}`).join(',')}`;
  }
  return `${m.type}x${m.count}`;
}

describe('P1: чистота и детерминизм генератора (server/map_gen.js)', () => {
  it('исходник без Math.random, require, I/O и while (true); лимит попыток = 20', () => {
    const src = readServer('map_gen.js');
    // Комментарии не считаем: проверяем только исполняемый код.
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    assert.equal(/Math\.random\s*\(/.test(code), false, 'Math.random запрещён');
    assert.equal(/\brequire\s*\(/.test(code), false, 'генератор без внешних модулей и I/O');
    assert.equal(/while\s*\(\s*true\s*\)/.test(code), false, 'никаких while (true)');
    assert.equal(/\bDate\b|\bsetTimeout\b|\bprocess\b/.test(code), false, 'без времени и процессов');
    assert.equal(mapGen.MAX_ATTEMPTS, 20);
    assert.match(code, /for \(let i = 0; i < MAX_ATTEMPTS; i\+\+\)/);
  });

  it('одинаковый seed даёт одинаковую раскладку, разные seed — разные', () => {
    assert.deepEqual(mapGen.buildLayout(777), mapGen.buildLayout(777));
    assert.deepEqual(mapGen.generateLayout(42).layout, mapGen.generateLayout(42).layout);
    const variants = new Set(
      [1, 2, 3, 4, 5].map((seed) => JSON.stringify(mapGen.generateLayout(seed).layout))
    );
    assert.ok(variants.size > 1, 'раскладки от разных seed должны различаться');
  });

  it('seed подбирается не дольше MAX_ATTEMPTS, attempts >= 1', () => {
    for (const seed of [0, 1, 42, 100500, 2147483646]) {
      const res = mapGen.generateLayout(seed);
      assert.equal(res.ok, true, `seed=${seed}`);
      assert.ok(res.attempts >= 1 && res.attempts <= mapGen.MAX_ATTEMPTS);
      assert.ok(Number.isInteger(res.seed));
      assert.equal(mapGen.validateLayout(res.layout).ok, true);
    }
  });
});

describe('P1: симметрия, фиксированные точки и количества', () => {
  it("30 seed'ов: объекты зеркальны, количества 8/6/4/4/12, свободная зона пуста", () => {
    const fields = ['forests', 'mines', 'chests', 'shrines', 'monsters'];
    const fixedPoints = [
      { x: 1, y: 0 },
      { x: 22, y: 17 },
      { x: 1, y: 1 },
      { x: 22, y: 16 },
    ];
    for (let seed = 0; seed < 30; seed++) {
      const res = mapGen.generateLayout(seed);
      assert.equal(res.ok, true, `seed=${seed}`);
      const { layout } = res;
      assert.equal(layout.forests.length, 8, `леса seed=${seed}`);
      assert.equal(layout.mines.length, 6, `шахты seed=${seed}`);
      assert.equal(layout.chests.length, 4, `сундуки seed=${seed}`);
      assert.equal(layout.shrines.length, 4, `святилища seed=${seed}`);
      assert.equal(layout.monsters.length, 12, `отряды seed=${seed}`);

      for (const field of fields) {
        const keys = new Set(layout[field].map((t) => `${t.x}:${t.y}`));
        assert.equal(keys.size, layout[field].length, `${field}: дубли мест seed=${seed}`);
        for (const tile of layout[field]) {
          const mx = W - 1 - tile.x;
          const my = H - 1 - tile.y;
          assert.ok(keys.has(`${mx}:${my}`), `${field}: нет зеркала (${tile.x},${tile.y})`);
          assert.equal(mapGen.inSafeZone(tile.x, tile.y), false, `${field} в свободной зоне`);
          for (const p of fixedPoints) {
            assert.equal(tile.x === p.x && tile.y === p.y, false, `${field} занял (${p.x},${p.y})`);
          }
        }
      }
    }
  });

  it('составы охраны: одиночные гоблины, стрелки и смешанные отряды (зеркальные пары)', () => {
    for (let seed = 0; seed < 20; seed++) {
      const { layout } = mapGen.generateLayout(seed);
      // Пул из 6 отрядов раздаётся 6 парам: 2 пары гоблинов, 1 пара стрелков, 3 смешанные.
      assert.deepEqual(monsterGroups(layout), {
        goblinSingles: 4,
        archerSingles: 2,
        mixed: 6,
      });

      const byKey = new Map(layout.monsters.map((m) => [`${m.x}:${m.y}`, m]));
      for (const m of layout.monsters) {
        const mirrored = byKey.get(`${W - 1 - m.x}:${H - 1 - m.y}`);
        assert.ok(mirrored, `нет зеркального отряда для (${m.x},${m.y})`);
        assert.equal(monsterSignature(mirrored), monsterSignature(m));
        if (Array.isArray(m.stacks)) {
          assert.ok(m.stacks.length >= 2, 'смешанный отряд из 2+ стеков');
          for (const stack of m.stacks) {
            assert.ok(['goblin', 'archer', 'cavalry', 'mage'].includes(stack.type));
            assert.ok(Number.isInteger(stack.count) && stack.count > 0);
          }
        } else {
          assert.ok(['goblin', 'archer'].includes(m.type));
          assert.ok(Number.isInteger(m.count) && m.count > 0);
        }
      }
    }
  });
});

// Раскладка с намеренно изолированным тайлом (11,17): три соседа — леса.
// Остальные объекты — как на стандартной карте (симметрично, вне свободной зоны).
function brokenLayout() {
  return {
    forests: [
      { x: 10, y: 17 },
      { x: 13, y: 0 },
      { x: 12, y: 17 },
      { x: 11, y: 0 },
      { x: 11, y: 16 },
      { x: 12, y: 1 },
      { x: 5, y: 10 },
      { x: 18, y: 7 },
    ],
    mines: [
      { x: 3, y: 4 },
      { x: 20, y: 13 },
      { x: 8, y: 2 },
      { x: 15, y: 15 },
      { x: 12, y: 7 },
      { x: 11, y: 10 },
    ],
    chests: [
      { x: 5, y: 5 },
      { x: 18, y: 12 },
      { x: 10, y: 5 },
      { x: 13, y: 12 },
    ],
    shrines: [
      { x: 6, y: 2 },
      { x: 17, y: 15 },
      { x: 4, y: 8 },
      { x: 19, y: 9 },
    ],
    monsters: [
      { x: 4, y: 2, type: 'goblin', count: 3 },
      { x: 19, y: 15, type: 'goblin', count: 3 },
      { x: 7, y: 4, type: 'archer', count: 2 },
      { x: 16, y: 13, type: 'archer', count: 2 },
      { x: 11, y: 9, type: 'goblin', count: 3 },
      { x: 12, y: 8, type: 'goblin', count: 3 },
      { x: 8, y: 3, stacks: [{ type: 'goblin', count: 5 }, { type: 'archer', count: 2 }] },
      { x: 15, y: 14, stacks: [{ type: 'goblin', count: 5 }, { type: 'archer', count: 2 }] },
      { x: 8, y: 5, stacks: [{ type: 'goblin', count: 3 }, { type: 'archer', count: 2 }] },
      { x: 15, y: 12, stacks: [{ type: 'goblin', count: 3 }, { type: 'archer', count: 2 }] },
      { x: 17, y: 8, stacks: [{ type: 'cavalry', count: 2 }, { type: 'mage', count: 1 }] },
      { x: 6, y: 9, stacks: [{ type: 'cavalry', count: 2 }, { type: 'mage', count: 1 }] },
    ],
  };
}

describe('P1: BFS-связность и отказы валидатора', () => {
  it("40 seed'ов: все объекты и оба героя достижимы по траве", () => {
    for (let seed = 0; seed < 40; seed++) {
      const { layout } = mapGen.generateLayout(seed);
      assert.equal(mapGen.validateLayout(layout).ok, true, `seed=${seed}`);
      const state = engine.createInitialState(`p1-bfs-${seed}`, { mapSeed: seed });
      assertMapConnected(state);
    }
  });

  it('валидатор ловит изолированный тайл: (11,17) в кольце леса → disconnected', () => {
    const check = mapGen.validateLayout(brokenLayout());
    assert.equal(check.ok, false);
    assert.equal(check.reason, 'disconnected');
  });

  it('валидатор отклоняет битую, несимметричную и пересекающуюся раскладку', () => {
    assert.deepEqual(mapGen.validateLayout(null), { ok: false, reason: 'bad_layout' });

    const short = brokenLayout();
    short.monsters = short.monsters.slice(0, -1);
    assert.equal(mapGen.validateLayout(short).reason, 'bad_count:monsters');

    const asymmetric = brokenLayout();
    asymmetric.mines = asymmetric.mines.slice();
    asymmetric.mines[0] = { x: 0, y: 17 };
    assert.equal(mapGen.validateLayout(asymmetric).reason, 'asymmetric:mines');

    const badMonster = brokenLayout();
    badMonster.monsters = badMonster.monsters.slice();
    const keep = badMonster.monsters[0];
    badMonster.monsters[0] = { x: keep.x, y: keep.y, stacks: [] };
    assert.equal(mapGen.validateLayout(badMonster).reason, 'bad_monster');

    const overlap = brokenLayout();
    overlap.mines = overlap.mines.slice();
    const forest = overlap.forests[0];
    const forestMirror = { x: W - 1 - forest.x, y: H - 1 - forest.y };
    overlap.mines[0] = { x: forest.x, y: forest.y };
    overlap.mines[1] = { x: forestMirror.x, y: forestMirror.y };
    assert.equal(mapGen.validateLayout(overlap).reason, 'bad_tile:mines');
  });
});

describe('P1: защита от зависания — лимит попыток и фолбэк', () => {
  it('валидатор всегда против → ровно 20 попыток и fallback: true', () => {
    const res = mapGen.generateLayout(123, { validate: () => ({ ok: false, reason: 'test' }) });
    assert.equal(res.ok, false);
    assert.equal(res.fallback, true);
    assert.equal(res.attempts, 20);
    assert.equal('layout' in res, false);
  });

  it('первые две попытки отброшены → attempts = 3 и seed = base + 2', () => {
    let calls = 0;
    const res = mapGen.generateLayout(500, {
      validate: (layout) => {
        calls += 1;
        return calls <= 2 ? { ok: false } : mapGen.validateLayout(layout);
      },
    });
    assert.equal(res.ok, true);
    assert.equal(res.attempts, 3);
    assert.equal(res.seed, 502);
    assert.equal(calls, 3);
  });

  it('engine: при отказе генератора строится стандартная карта (без исключений)', () => {
    const original = mapGen.generateLayout;
    mapGen.generateLayout = () => ({ ok: false, fallback: true, attempts: 20 });
    try {
      const state = engine.createInitialState('p1-fallback', { mapSeed: 5 });
      const standard = engine.createInitialState('p1-fallback');
      assert.deepEqual(state, standard);
    } finally {
      mapGen.generateLayout = original;
    }
  });
});

const TILE_KEYS = ['monster', 'object', 'owner', 'terrain', 'x', 'y'];

describe('P1: движок — стандартная карта не изменилась', () => {
  it('createInitialState без опций (и с пустыми опциями) строит прежнюю карту', () => {
    const plain = engine.createInitialState('p1-default');
    assert.deepEqual(engine.createInitialState('p1-default', {}), plain);
    assert.deepEqual(engine.createInitialState('p1-default', { mapSeed: null }), plain);
    assert.deepEqual(engine.createInitialState('p1-default', { mapSeed: '42' }), plain);
    assert.equal(plain.map.width, 24);
    assert.equal(plain.map.height, 18);
    assert.equal(plain.map.tiles.length, 432);
    for (const tile of plain.map.tiles) {
      assert.deepEqual(Object.keys(tile).sort(), TILE_KEYS, 'тайл ровно из 6 полей');
    }
    assert.deepEqual(mapCounts(plain), {
      forests: 8,
      mines: 6,
      chests: 4,
      shrines: 4,
      monsters: 12,
      towns: 2,
    });
  });

  it('фиксированные объекты на прежних местах: шахты, сундуки, святилища, отряды, города', () => {
    const state = engine.createInitialState('p1-default-fixed');
    assert.equal(tileAt(state, 3, 4).object, 'mine');
    assert.equal(tileAt(state, 20, 13).object, 'mine');
    assert.equal(tileAt(state, 12, 7).object, 'mine');
    assert.equal(tileAt(state, 5, 5).object, 'chest');
    assert.equal(tileAt(state, 10, 5).object, 'chest');
    assert.equal(tileAt(state, 6, 2).object, 'shrine');
    assert.equal(tileAt(state, 4, 8).object, 'shrine');
    assert.equal(tileAt(state, 3, 3).terrain, 'forest');
    assert.equal(tileAt(state, 20, 14).terrain, 'forest');
    assert.deepEqual(tileAt(state, 4, 2).monster, { type: 'goblin', count: 3 });
    assert.deepEqual(tileAt(state, 7, 4).monster, { type: 'archer', count: 2 });
    assert.deepEqual(tileAt(state, 8, 3).monster, {
      stacks: [
        { type: 'goblin', count: 5 },
        { type: 'archer', count: 2 },
      ],
    });
    assert.deepEqual(tileAt(state, 17, 8).monster, {
      stacks: [
        { type: 'goblin', count: 4 },
        { type: 'cavalry', count: 2 },
        { type: 'mage', count: 1 },
      ],
    });
    assert.equal(tileAt(state, 1, 0).object, 'town');
    assert.equal(tileAt(state, 22, 17).object, 'town');
    assert.deepEqual(state.players.find((p) => p.id === 'p1').hero.pos, { x: 1, y: 1 });
    assert.deepEqual(state.players.find((p) => p.id === 'p2').hero.pos, { x: 22, y: 16 });
  });
});

describe('P1: движок — случайная карта по seed', () => {
  it('createInitialState(roomId, { mapSeed }) строит карту генератора', () => {
    for (const seed of [7, 42, 2026]) {
      const state = engine.createInitialState(`p1-random-${seed}`, { mapSeed: seed });
      const { layout } = mapGen.generateLayout(seed);
      assert.equal(state.map.tiles.length, 432);
      for (const tile of state.map.tiles) {
        assert.deepEqual(Object.keys(tile).sort(), TILE_KEYS, 'тайл ровно из 6 полей');
      }
      assert.deepEqual(mapCounts(state), {
        forests: 8,
        mines: 6,
        chests: 4,
        shrines: 4,
        monsters: 12,
        towns: 2,
      });
      assertMapSymmetric(state);
      assertSafeZoneFree(state);
      assertMapConnected(state);

      for (const pos of layout.forests) {
        assert.equal(tileAt(state, pos.x, pos.y).terrain, 'forest', `лес (${pos.x},${pos.y})`);
      }
      for (const pos of layout.mines) {
        assert.equal(tileAt(state, pos.x, pos.y).object, 'mine', `шахта (${pos.x},${pos.y})`);
      }
      for (const pos of layout.chests) {
        assert.equal(tileAt(state, pos.x, pos.y).object, 'chest', `сундук (${pos.x},${pos.y})`);
      }
      for (const pos of layout.shrines) {
        assert.equal(
          tileAt(state, pos.x, pos.y).object,
          'shrine',
          `святилище (${pos.x},${pos.y})`
        );
      }
      for (const m of layout.monsters) {
        const tile = tileAt(state, m.x, m.y);
        assert.equal(tile.object, 'monster');
        const expected = Array.isArray(m.stacks)
          ? { stacks: m.stacks }
          : { type: m.type, count: m.count };
        assert.deepEqual(tile.monster, expected);
      }

      // города, герои и стартовые параметры не зависят от карты
      assert.equal(tileAt(state, 1, 0).object, 'town');
      assert.equal(tileAt(state, 22, 17).object, 'town');
      const p1 = state.players.find((p) => p.id === 'p1');
      const p2 = state.players.find((p) => p.id === 'p2');
      assert.deepEqual(p1.hero.pos, { x: 1, y: 1 });
      assert.deepEqual(p2.hero.pos, { x: 22, y: 16 });
      assert.equal(p1.gold, 500);
      assert.deepEqual(p1.hero.army, [{ type: 'pikeman', count: 10 }]);
      assert.equal(p1.hero.level, 1);
      assert.deepEqual(p1.townPos, { x: 1, y: 0 });
      assert.deepEqual(p2.townPos, { x: 22, y: 17 });
    }
  });

  it('разные seed дают разные карты, отличные от стандартной; одинаковый — одинаковые', () => {
    const mapOf = (seed) =>
      JSON.stringify(engine.createInitialState('p1-diff', { mapSeed: seed }).map);
    assert.equal(mapOf(42), mapOf(42));
    assert.notEqual(mapOf(42), mapOf(43));
    assert.notEqual(mapOf(42), JSON.stringify(engine.createInitialState('p1-diff').map));
  });

  it('случайная карта играбельна: end_turn и стратегический ИИ p2 работают', () => {
    const state = engine.createInitialState('p1-play', { mapSeed: 42 });
    const end = engine.applyAction(state, 'p1', { type: 'end_turn' });
    assert.equal(end.ok, true, end.reason);
    const action = ai.chooseAiAdventureAction(end.state, 'p2');
    assert.ok(action && typeof action.type === 'string' && action.type.length > 0);
  });
});

describe('P1: комнаты — флаг randomMap, seed и снапшот (server/rooms.js)', () => {
  it('без флага: room без randomMap/mapSeed, state — стандартная карта', () => {
    const first = rooms.joinRoom('p1-room-default', 'sock-p1-d1', 'sess-p1-d1');
    assert.equal(first.error, undefined);
    assert.equal('randomMap' in first.room, false);
    assert.equal('mapSeed' in first.room, false);
    const second = rooms.joinRoom('p1-room-default', 'sock-p1-d2', 'sess-p1-d2');
    assert.equal(second.waiting, false);
    const room = second.room;
    assert.equal('randomMap' in room, false);
    assert.equal('mapSeed' in room, false);
    assert.deepEqual(room.state.map, engine.createInitialState('p1-room-default').map);
  });

  it('randomMap: true: seed из crypto.randomInt, карта по seed, второй вход seed не меняет', () => {
    const first = rooms.joinRoom('p1-room-rand', 'sock-p1-r1', 'sess-p1-r1', { randomMap: true });
    assert.equal(first.waiting, true);
    assert.equal(first.room.randomMap, true);
    assert.ok(Number.isInteger(first.room.mapSeed));
    assert.ok(first.room.mapSeed >= 0 && first.room.mapSeed < 0x7fffffff);
    assert.equal(first.room.state, null);
    const seed = first.room.mapSeed;

    const second = rooms.joinRoom('p1-room-rand', 'sock-p1-r2', 'sess-p1-r2');
    assert.equal(second.waiting, false);
    assert.equal(second.room.mapSeed, seed, 'seed не перегенерирован на втором входе');
    assert.deepEqual(
      second.room.state.map,
      engine.createInitialState('p1-room-rand', { mapSeed: seed }).map
    );
    assert.notDeepEqual(second.room.state.map, engine.createInitialState('p1-room-rand').map);

    // реконнект первого игрока: seed и карта те же
    const reconnect = rooms.joinRoom('p1-room-rand', 'sock-p1-r3', 'sess-p1-r1');
    assert.equal(reconnect.reconnected, true);
    assert.equal(reconnect.room.mapSeed, seed);
    assert.deepEqual(reconnect.room.state.map, second.room.state.map);
  });

  it('флаг вошедшего вторым включает случайную карту; в идущей комнате флаг игнорируется', () => {
    rooms.joinRoom('p1-room-late', 'sock-p1-l1', 'sess-p1-l1');
    const second = rooms.joinRoom('p1-room-late', 'sock-p1-l2', 'sess-p1-l2', { randomMap: true });
    assert.equal(second.room.randomMap, true);
    assert.ok(Number.isInteger(second.room.mapSeed));
    assert.deepEqual(
      second.room.state.map,
      engine.createInitialState('p1-room-late', { mapSeed: second.room.mapSeed }).map
    );

    const seedBefore = second.room.mapSeed;
    const mapBefore = JSON.stringify(second.room.state.map);
    const late = rooms.joinRoom('p1-room-late', 'sock-p1-l3', 'sess-p1-l3', { randomMap: true });
    assert.deepEqual(late, { error: 'room_already_started' });
    assert.equal(second.room.mapSeed, seedBefore);
    assert.equal(JSON.stringify(second.room.state.map), mapBefore);
  });

  it('режим «Против ИИ» + randomMap: комната стартует сразу со случайной картой', () => {
    const res = rooms.joinRoom('p1-room-ai', 'sock-p1-a1', 'sess-p1-a1', {
      vsAi: true,
      randomMap: true,
    });
    assert.equal(res.waiting, false);
    assert.equal(res.room.vsAi, true);
    assert.equal(res.room.randomMap, true);
    assert.deepEqual(
      res.room.state.map,
      engine.createInitialState('p1-room-ai', { mapSeed: res.room.mapSeed }).map
    );
  });
});

describe('P1: «Реванш» и снапшот случайной карты', () => {
  it('«Реванш» в случайной комнате генерирует новый seed; в обычной — стандартную карту', () => {
    const res = rooms.joinRoom('p1-room-restart', 'sock-p1-rs1', 'sess-p1-rs1', {
      randomMap: true,
    });
    rooms.joinRoom('p1-room-restart', 'sock-p1-rs2', 'sess-p1-rs2');
    const room = res.room;
    const oldSeed = room.mapSeed;
    const oldMap = JSON.stringify(room.state.map);
    room.state.phase = 'gameOver';
    const restarted = rooms.restartRoom('p1-room-restart');
    assert.equal(restarted.error, undefined);
    assert.equal(restarted.state.phase, 'adventure');
    assert.notEqual(room.mapSeed, oldSeed, 'новый seed на реванш');
    assert.ok(Number.isInteger(room.mapSeed));
    assert.deepEqual(
      restarted.state.map,
      engine.createInitialState('p1-room-restart', { mapSeed: room.mapSeed }).map
    );
    assert.notEqual(JSON.stringify(restarted.state.map), oldMap);

    const plainRes = rooms.joinRoom('p1-room-restart-plain', 'sock-p1-rp1', 'sess-p1-rp1');
    rooms.joinRoom('p1-room-restart-plain', 'sock-p1-rp2', 'sess-p1-rp2');
    plainRes.room.state.phase = 'gameOver';
    const plainRestart = rooms.restartRoom('p1-room-restart-plain');
    assert.equal('mapSeed' in plainRes.room, false);
    assert.deepEqual(
      plainRestart.state.map,
      engine.createInitialState('p1-room-restart-plain').map
    );
  });

  it('снапшот: randomMap/mapSeed только у случайных комнат и восстанавливаются', () => {
    rooms.joinRoom('p1-room-snap', 'sock-p1-s1', 'sess-p1-s1', { randomMap: true });
    const room = rooms.getRoom('p1-room-snap');
    const exported = rooms.exportRooms().find((entry) => entry.roomId === 'p1-room-snap');
    assert.equal(exported.randomMap, true);
    assert.equal(exported.mapSeed, room.mapSeed);

    const plainExported = rooms.exportRooms().find((entry) => entry.roomId === 'p1-room-default');
    assert.equal('randomMap' in plainExported, false);
    assert.equal('mapSeed' in plainExported, false);

    const restored = rooms.importRooms([JSON.parse(JSON.stringify(exported))]);
    assert.equal(restored.restored, 1);
    assert.equal(restored.skipped, 0);
    const back = rooms.getRoom('p1-room-snap');
    assert.equal(back.randomMap, true);
    assert.equal(back.mapSeed, exported.mapSeed);

    // ручной снапшот с флагом без seed: seed генерируется заново
    const legacy = rooms.importRooms([
      {
        roomId: 'p1-room-snap-legacy',
        started: false,
        state: null,
        players: [{ id: 'p1', sessionId: 'sess-p1-legacy', color: 'blue' }],
        randomMap: true,
      },
    ]);
    assert.equal(legacy.restored, 1);
    const legacyRoom = rooms.getRoom('p1-room-snap-legacy');
    assert.equal(legacyRoom.randomMap, true);
    assert.ok(Number.isInteger(legacyRoom.mapSeed));
  });
});

describe('P1: проводка сервера, клиента и локализация', () => {
  it('server.js: join_room читает randomMap, передаёт его в rooms.joinRoom и пишет лог', () => {
    const src = readServer('server.js');
    assert.match(src, /const randomMap = Boolean\(payload && payload\.randomMap === true\)/);
    assert.match(src, /const randomMapOptions = \{ vsAi, randomMap: true \};/);
    assert.match(src, /if \(rulesVersion === 1\) randomMapOptions\.rulesVersion = 1;/);
    assert.match(src, /rooms\.joinRoom\(roomId, socket\.id, sessionId, randomMapOptions\)/);
    assert.match(src, /\[lobby\] random map room=\$\{roomId\} seed=\$\{room\.mapSeed\}/);
    // старые ветки сохранены дословно (их закрепляет test/ai_room.test.js)
    assert.match(src, /rooms\.joinRoom\(roomId, socket\.id, sessionId, \{ vsAi, rulesVersion: 1 \}\)/);
    assert.match(src, /rooms\.joinRoom\(roomId, socket\.id, sessionId, \{ vsAi \}\)/);
  });

  it('rooms.js и engine.js: seed из crypto.randomInt и вызов генератора', () => {
    const roomsSrc = readServer('rooms.js');
    assert.match(roomsSrc, /const crypto = require\('crypto'\)/);
    assert.match(roomsSrc, /crypto\.randomInt\(0, MAP_SEED_RANGE\)/);
    assert.match(roomsSrc, /room\.mapSeed = drawMapSeed\(\)/);
    const engineSrc = readServer('engine.js');
    assert.match(engineSrc, /const mapGen = require\('\.\/map_gen'\)/);
    assert.match(engineSrc, /mapGen\.generateLayout\(mapSeed\)/);
  });

  it('index.html: чекбокс #lobby-random-map в #lobby, отмечен по умолчанию, id уникален', () => {
    const html = readPublic('index.html');
    const lobbyAt = html.indexOf('id="lobby"');
    const inputAt = html.indexOf('id="lobby-random-map"');
    assert.ok(lobbyAt >= 0 && inputAt > lobbyAt, 'чекбокс внутри #lobby');
    assert.match(html, /<input id="lobby-random-map" type="checkbox" checked \/>/);
    assert.match(html, /data-i18n="lobby\.randomMap">Случайная карта</);
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(ids.filter((id) => id === 'lobby-random-map').length, 1);
  });

  it('client.js: emitJoin передаёт randomMap: true при отмеченном чекбоксе (spectate не тронут)', () => {
    const client = readPublic('client.js');
    assert.match(
      client,
      /const lobbyRandomMapInput = document\.getElementById\('lobby-random-map'\)/
    );
    assert.match(
      client,
      /if \(lobbyRandomMapInput && lobbyRandomMapInput\.checked\) payload\.randomMap = true;/
    );
    assert.match(
      client,
      /if \(spectateMode\) \{\s*socket\.emit\('join_room', \{ roomId, spectate: true, rulesVersion: 1 \}\);/
    );
  });

  it('style.css: стиль чекбокса в блоке «Ступень P1»', () => {
    const css = readPublic('style.css');
    assert.match(css, /Ступень P1:[\s\S]*?\.lobby-random-map \{/);
  });

  it('i18n.js: ключ lobby.randomMap есть в ru и en', async () => {
    const i18n = await import(pathToFileURL(path.join(ROOT, 'public', 'i18n.js')).href);
    assert.equal(i18n.hasKey('ru', 'lobby.randomMap'), true);
    assert.equal(i18n.hasKey('en', 'lobby.randomMap'), true);
    assert.equal(i18n.t('lobby.randomMap', {}, 'ru'), 'Случайная карта');
    assert.equal(i18n.t('lobby.randomMap', {}, 'en'), 'Random map');
  });
});
