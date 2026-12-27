// Автотесты ступени E, шаг E6: смешанные отряды нейтралов.
// Проверяют server/battle.js (monsterStacks: форматы охраны { type, count } и { stacks },
// createBattle: расстановка нескольких нейтральных стеков, autoPlayNeutral: поочерёдный ход
// каждого стека по инициативе, исход боя только после гибели всех стеков),
// server/engine.js (стражи (8,3) и (8,5) на карте, бой с ними, очистка тайла после победы,
// поражение от отряда) и статические проверки клиента (render_map.js: стеки и бейдж отряда).

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const battleLogic = require('../server/battle');
const engine = require('../server/engine');

const { createBattle, applyBattleAction, autoPlayNeutral, monsterStacks } = battleLogic;
const { createInitialState, applyAction, finishBattle } = engine;

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
}

// Статы из правил (server/battle.js): таблица UNIT_TYPES (ступень E4) — дублируется намеренно.
const STATS = {
  pikeman: { hp: 5, damage: 5, attack: 5, defense: 5, initiative: 6, range: 1, moveRange: 3 },
  archer: { hp: 4, damage: 5, attack: 6, defense: 3, initiative: 8, range: 3, moveRange: 3 },
  goblin: { hp: 3, damage: 3, attack: 4, defense: 2, initiative: 4, range: 1, moveRange: 3 },
};

function mkUnit({ id, owner, type, count, initialCount, pos }) {
  const stats = STATS[type] || { hp: 1, damage: 1, attack: 1, defense: 1, initiative: 0, range: 1, moveRange: 3 };
  return {
    id,
    owner,
    type,
    count,
    initialCount: Number.isInteger(initialCount) ? initialCount : count,
    pos: { x: pos.x, y: pos.y },
    ...stats,
    topHp: stats.hp, // ступень G3: здоровье верхнего существа стека (1..hp)
    hasMoved: false,
    hasActed: false,
    // Ступень G2: флаги тактики боя (ответный удар 1 раз за раунд, «Оборона» +2 к защите)
    retaliated: false,
    defending: false,
  };
}

// Минимальный BattleState: текущим по умолчанию становится юнит p1.
function battleOf(units, overrides = {}) {
  const first = units.find((u) => u.owner === 'p1');
  return {
    attackerId: 'p1',
    defenderId: 'neutral',
    grid: { width: 8, height: 6 },
    units,
    currentUnitId: first ? first.id : '',
    round: 1,
    mana: { p1: 9, p2: 9 },
    ...overrides,
  };
}

// Минимальное состояние игры для createBattle (важны только players[].hero.army/hero.mana).
function makeState(armies = {}) {
  return {
    players: ['p1', 'p2'].map((id) => ({
      id,
      socketId: '',
      gold: 500,
      hero: {
        pos: { x: 0, y: 0 },
        army: armies[id] ? armies[id].map((s) => ({ ...s })) : [{ type: 'pikeman', count: 10 }],
        hp: 100,
        mana: 9,
      },
      townPos: { x: 0, y: 0 },
      hasBarracks: false,
    })),
  };
}

const MIXED_TILE = {
  monster: {
    stacks: [
      { type: 'goblin', count: 5 },
      { type: 'archer', count: 2 },
    ],
  },
};
const TRIPLE_TILE = {
  monster: {
    stacks: [
      { type: 'goblin', count: 3 },
      { type: 'goblin', count: 3 },
      { type: 'archer', count: 2 },
    ],
  },
};
const GOBLIN_TILE = { monster: { type: 'goblin', count: 3 } };

function snapshot(value) {
  return JSON.parse(JSON.stringify(value));
}

// Шаг боя как в server.js: действие игрока → авто-ходы нейтралов → finishBattle при исходе.
function battleStep(state, action) {
  const result = applyBattleAction(state.battle, 'p1', action);
  assert.equal(result.ok, true, result.reason);

  let battle = result.battle;
  let ended = result.ended || null;

  if (!ended) {
    const auto = autoPlayNeutral(battle);
    assert.equal(auto.ok, true, auto.reason);
    battle = auto.battle;
    ended = auto.ended || null;
  }

  if (ended) {
    return { state: finishBattle(state, battle, ended), battle, ended };
  }
  return { state: { ...state, battle }, battle, ended: null };
}

// Герой p1 идёт на тайл монстра: сначала на (4,3) (в радиусе хода от (1,1)),
// для дальних целей (например, стража (8,5)) — ещё через (6,4), затем на цель.
// G1.1: на ход даётся MAX_MOVE_POINTS = 8, поэтому при исчерпании запаса
// прокручиваем полный круг end_turn (p1 → p2 → p1), чтобы восстановить очки.
function enterGuardBattle(to, army) {
  let state = createInitialState('e6-unit');
  if (army) state.players[0].hero.army = army.map((s) => ({ ...s }));

  const steps = [{ x: 4, y: 3 }];
  if (Math.abs(to.x - 4) + Math.abs(to.y - 3) > 5) steps.push({ x: 6, y: 4 });
  steps.push(to);

  for (const step of steps) {
    const curPos = state.players[0].hero.pos;
    const dist = Math.abs(step.x - curPos.x) + Math.abs(step.y - curPos.y);
    if (dist > state.players[0].hero.movePoints) {
      // p1 завершает ход (очки p1 восстанавливаются), затем p2 завершает ход
      state = applyAction(state, 'p1', { type: 'end_turn' }).state;
      state = applyAction(state, 'p2', { type: 'end_turn' }).state;
    }
    const res = applyAction(state, 'p1', { type: 'move_hero', to: step });
    assert.equal(res.ok, true, `${JSON.stringify(step)}: ${res.reason}`);
    state = res.state;
  }
  return state;
}

// ---------------------------------------------------------------------------

describe('E6: monsterStacks — форматы охраны тайла (server/battle.js)', () => {
  it('одиночный монстр { type, count } (ступень D, старые снапшоты) → один стек', () => {
    assert.deepEqual(monsterStacks({ type: 'goblin', count: 3 }), [{ type: 'goblin', count: 3 }]);
    assert.deepEqual(monsterStacks({ type: 'archer', count: 2 }), [{ type: 'archer', count: 2 }]);
  });

  it('смешанный отряд { stacks: [...] } → все стеки в исходном порядке', () => {
    assert.deepEqual(monsterStacks(MIXED_TILE.monster), [
      { type: 'goblin', count: 5 },
      { type: 'archer', count: 2 },
    ]);
    assert.deepEqual(monsterStacks(TRIPLE_TILE.monster), [
      { type: 'goblin', count: 3 },
      { type: 'goblin', count: 3 },
      { type: 'archer', count: 2 },
    ]);
  });

  it('нет охраны или мусорные записи → пустой массив / только валидные стеки', () => {
    const empty = [
      null,
      undefined,
      {},
      { stacks: [] },
      { stacks: null },
      { stacks: 'goblin' },
      { stacks: [null] },
      { stacks: [{ count: 2 }] },
      { stacks: [{ type: '', count: 2 }] },
      { stacks: [{ type: 'goblin', count: 0 }] },
      { stacks: [{ type: 'goblin', count: -1 }] },
      { stacks: [{ type: 'goblin', count: 1.5 }] },
      { type: 'goblin' },
      { type: 'goblin', count: 0 },
    ];
    for (const bad of empty) {
      assert.deepEqual(monsterStacks(bad), [], JSON.stringify(bad));
    }

    assert.deepEqual(
      monsterStacks({
        stacks: [{ type: 'goblin', count: 3 }, null, { type: 'archer', count: 0 }, { type: 'archer', count: 2 }],
      }),
      [
        { type: 'goblin', count: 3 },
        { type: 'archer', count: 2 },
      ]
    );
  });

  it('вход не мутируется, результат — новый массив с копиями стеков', () => {
    const monster = { stacks: [{ type: 'goblin', count: 5 }] };
    const before = snapshot(monster);

    const stacks = monsterStacks(monster);
    assert.notEqual(stacks, monster.stacks);
    assert.notEqual(stacks[0], monster.stacks[0]);

    stacks[0].count = 99;
    assert.deepEqual(monster, before);
  });
});

describe('E6: createBattle — расстановка смешанного отряда нейтралов', () => {
  it('два стека: id neutral_<type>_<index>, колонка x = 7, y = 3 и 2, статы из UNIT_TYPES', () => {
    const battle = createBattle(makeState(), 'p1', 'neutral', MIXED_TILE);

    assert.equal(battle.defenderId, 'neutral');
    assert.deepEqual(
      battle.units.map((u) => [u.id, u.owner, u.type, u.count, u.initialCount, u.pos.x, u.pos.y]),
      [
        ['p1_pikeman_0', 'p1', 'pikeman', 10, 10, 0, 3],
        ['neutral_goblin_0', 'neutral', 'goblin', 5, 5, 7, 3],
        ['neutral_archer_1', 'neutral', 'archer', 2, 2, 7, 2],
      ]
    );

    const goblin = battle.units.find((u) => u.id === 'neutral_goblin_0');
    assert.deepEqual([goblin.hp, goblin.damage, goblin.attack, goblin.defense], [3, 3, 4, 2]);
    assert.deepEqual([goblin.initiative, goblin.range, goblin.moveRange], [4, 1, 3]);
    assert.deepEqual([goblin.hasMoved, goblin.hasActed], [false, false]);

    const archer = battle.units.find((u) => u.id === 'neutral_archer_1');
    assert.deepEqual([archer.hp, archer.damage, archer.attack, archer.defense], [4, 5, 6, 3]);
    assert.deepEqual([archer.initiative, archer.range, archer.moveRange], [8, 3, 3]);
  });

  it('одиночный монстр { type, count } — регресс ступени D: один стек neutral_goblin_0 в (7,3)', () => {
    const battle = createBattle(makeState(), 'p1', 'neutral', GOBLIN_TILE);

    const neutral = battle.units.filter((u) => u.owner === 'neutral');
    assert.equal(neutral.length, 1);
    assert.deepEqual(
      neutral.map((u) => [u.id, u.type, u.count, u.pos]),
      [['neutral_goblin_0', 'goblin', 3, { x: 7, y: 3 }]]
    );
  });

  it('три стека с двумя одинаковыми типами: id уникальны за счёт индекса, y = 3, 2, 4', () => {
    const battle = createBattle(makeState(), 'p1', 'neutral', TRIPLE_TILE);

    const neutral = battle.units.filter((u) => u.owner === 'neutral');
    assert.deepEqual(
      neutral.map((u) => [u.id, u.type, u.count, u.pos.x, u.pos.y]),
      [
        ['neutral_goblin_0', 'goblin', 3, 7, 3],
        ['neutral_goblin_1', 'goblin', 3, 7, 2],
        ['neutral_archer_2', 'archer', 2, 7, 4],
      ]
    );
    assert.equal(new Set(neutral.map((u) => u.id)).size, 3, 'id стеков должны быть уникальны');
  });

  it('шесть стеков занимают всю колонку x = 7: y = 3, 2, 4, 1, 5, 0', () => {
    const stacks = [1, 2, 3, 4, 5, 6].map((n) => ({ type: 'goblin', count: n }));
    const battle = createBattle(makeState(), 'p1', 'neutral', { monster: { stacks } });

    const neutral = battle.units.filter((u) => u.owner === 'neutral');
    assert.deepEqual(neutral.map((u) => u.pos.y), [3, 2, 4, 1, 5, 0]);
    assert.deepEqual(neutral.map((u) => u.pos.x), [7, 7, 7, 7, 7, 7]);
    assert.deepEqual(neutral.map((u) => u.id), [
      'neutral_goblin_0',
      'neutral_goblin_1',
      'neutral_goblin_2',
      'neutral_goblin_3',
      'neutral_goblin_4',
      'neutral_goblin_5',
    ]);
  });

  it('очередь хода по инициативе: стрелок (8) → пикинёр (6) → гоблин (4)', () => {
    const battle = createBattle(makeState(), 'p1', 'neutral', MIXED_TILE);
    assert.equal(battle.currentUnitId, 'neutral_archer_1');

    const single = createBattle(makeState(), 'p1', 'neutral', GOBLIN_TILE);
    assert.equal(single.currentUnitId, 'p1_pikeman_0');
  });

  it('пустой отряд (stacks: []) или monster: null → нейтральных юнитов нет', () => {
    for (const tile of [{ monster: { stacks: [] } }, { monster: null }, null, undefined]) {
      const battle = createBattle(makeState(), 'p1', 'neutral', tile);
      assert.deepEqual(battle.units.map((u) => u.id), ['p1_pikeman_0'], JSON.stringify(tile));
    }
  });
});

describe('E6: autoPlayNeutral — каждый нейтральный стек ходит по очереди инициативы', () => {
  // p1 (пикинёр 10) в (0,3) против отряда: гоблин 5 (7,3) + стрелок 2 (7,2).
  function p1VsGuard() {
    return battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
      mkUnit({ id: 'neutral_archer_1', owner: 'neutral', type: 'archer', count: 2, pos: { x: 7, y: 2 } }),
    ]);
  }

  it('старт боя: стрелок (initiative 8) идёт первым, затем ход возвращается пикинёру', () => {
    const started = { ...p1VsGuard(), currentUnitId: 'neutral_archer_1' };
    const auto = autoPlayNeutral(started);

    assert.equal(auto.ok, true, auto.reason);
    assert.deepEqual(auto.actions, [{ type: 'move', unitId: 'neutral_archer_1', to: { x: 4, y: 2 } }]);
    assert.equal(auto.battle.currentUnitId, 'p1_pikeman_0');
    assert.equal(auto.battle.round, 1);
    assert.equal(auto.ended, undefined);
    // гоблин ещё не ходил — его ход наступит после действия игрока
    assert.equal(auto.battle.units.find((u) => u.id === 'neutral_goblin_0').pos.x, 7);
  });

  it('оба стека действуют подряд: гоблин (7,3 → 4,3), затем стрелок (4,2 → 1,2); круг 1 → 2', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
        mkUnit({ id: 'neutral_archer_1', owner: 'neutral', type: 'archer', count: 2, pos: { x: 4, y: 2 } }),
      ],
      { currentUnitId: 'neutral_goblin_0', round: 1 }
    );

    const auto = autoPlayNeutral(battle);
    assert.equal(auto.ok, true, auto.reason);
    assert.deepEqual(auto.actions, [
      { type: 'move', unitId: 'neutral_goblin_0', to: { x: 4, y: 3 } },
      { type: 'move', unitId: 'neutral_archer_1', to: { x: 1, y: 2 } },
    ]);
    assert.equal(auto.battle.round, 2);
    assert.equal(auto.battle.currentUnitId, 'p1_pikeman_0');
    assert.deepEqual(auto.battle.units.find((u) => u.id === 'neutral_goblin_0').pos, { x: 4, y: 3 });
    assert.deepEqual(auto.battle.units.find((u) => u.id === 'neutral_archer_1').pos, { x: 1, y: 2 });
  });

  it('два стека одного типа ходят по id: neutral_goblin_0, затем neutral_goblin_1', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 3 } }),
        mkUnit({ id: 'neutral_goblin_1', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 4 } }),
      ],
      { currentUnitId: 'neutral_goblin_0' }
    );

    const auto = autoPlayNeutral(battle);
    assert.equal(auto.ok, true, auto.reason);
    assert.deepEqual(auto.actions.map((a) => [a.type, a.unitId]), [
      ['move', 'neutral_goblin_0'],
      ['move', 'neutral_goblin_1'],
    ]);
    assert.equal(auto.battle.round, 2);
    assert.equal(auto.battle.currentUnitId, 'p1_pikeman_0');
  });

  it('стрелок в радиусе стреляет, гоблин вне радиуса идёт — действия стеков независимы', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 2, y: 3 } }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
        mkUnit({ id: 'neutral_archer_1', owner: 'neutral', type: 'archer', count: 2, pos: { x: 5, y: 3 } }),
      ],
      { currentUnitId: 'neutral_goblin_0' }
    );

    const auto = autoPlayNeutral(battle);
    assert.equal(auto.ok, true, auto.reason);
    assert.deepEqual(auto.actions, [
      // гоблин идёт к пикинёру (2,3), но путь через (5,3) занят стрелком → (6,3), один шаг
      { type: 'move', unitId: 'neutral_goblin_0', to: { x: 6, y: 3 } },
      { type: 'attack', unitId: 'neutral_archer_1', targetId: 'p1_pikeman_0' },
    ]);
    // выстрел стрелков 2: floor(2 × 5 × 6 / (5 × 5)) = 2 → 10 − 2 = 8
    assert.equal(auto.battle.units.find((u) => u.id === 'p1_pikeman_0').count, 8);
    assert.equal(auto.battle.currentUnitId, 'p1_pikeman_0');
  });
});

describe('E6: исход боя — только когда мертвы все нейтральные стеки', () => {
  function p1VsGuard() {
    return battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 3 } }),
      mkUnit({ id: 'neutral_archer_1', owner: 'neutral', type: 'archer', count: 2, pos: { x: 7, y: 2 } }),
    ]);
  }

  it('файрбол убивает стек гоблинов (3 → 0), но бой идёт: стрелки живы; второй файрбол добивает отряд', () => {
    const battle = p1VsGuard();

    // 1) fireball по гоблину: 3 − 3 = 0 → стек удалён, мана 9 → 6
    const first = applyBattleAction(battle, 'p1', {
      type: 'spell',
      unitId: 'p1_pikeman_0',
      spell: 'fireball',
      targetId: 'neutral_goblin_0',
    });
    assert.equal(first.ok, true, first.reason);
    assert.equal(first.ended, undefined, 'пока жив хоть один нейтральный стек, бой продолжается');
    assert.deepEqual(first.battle.units.map((u) => u.id), ['p1_pikeman_0', 'neutral_archer_1']);
    assert.deepEqual(first.battle.mana, { p1: 6, p2: 9 });

    // 2) стрелок отыгрывает свой ход, затем p1 добивает его вторым файрболом: 2 − 3 → 0
    const auto = autoPlayNeutral(first.battle);
    assert.equal(auto.ok, true, auto.reason);
    assert.equal(auto.ended, undefined);
    assert.equal(auto.battle.currentUnitId, 'p1_pikeman_0');

    const second = applyBattleAction(auto.battle, 'p1', {
      type: 'spell',
      unitId: 'p1_pikeman_0',
      spell: 'fireball',
      targetId: 'neutral_archer_1',
    });
    assert.equal(second.ok, true, second.reason);
    assert.equal(second.ended, 'attacker_wins');
    assert.deepEqual(second.battle.units.map((u) => u.id), ['p1_pikeman_0']);
    assert.deepEqual(second.battle.mana, { p1: 3, p2: 9 });
  });

  it('defender_wins: первый нейтральный стек добивает единственный стек игрока — второй стек не ходит', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 1, pos: { x: 6, y: 3 } }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
        mkUnit({ id: 'neutral_archer_1', owner: 'neutral', type: 'archer', count: 2, pos: { x: 7, y: 2 } }),
      ],
      { currentUnitId: 'neutral_goblin_0' }
    );

    const auto = autoPlayNeutral(battle);
    assert.equal(auto.ok, true, auto.reason);
    assert.equal(auto.ended, 'defender_wins');
    // гоблин 5: floor(5 × 3 × 4 / (5 × 5)) = 2 ≥ 1 → пикинёр погиб; стрелок уже не ходит
    assert.deepEqual(auto.actions, [
      { type: 'attack', unitId: 'neutral_goblin_0', targetId: 'p1_pikeman_0' },
    ]);
    assert.deepEqual(auto.battle.units.map((u) => u.id), ['neutral_goblin_0', 'neutral_archer_1']);
  });

  it('p1 ждёт: гоблин идёт (7,3 → 4,3), стрелок идёт (7,2 → 4,2); круг 1 → 2, бой продолжается', () => {
    const battle = p1VsGuard();
    const wait = applyBattleAction(battle, 'p1', { type: 'wait', unitId: 'p1_pikeman_0' });
    assert.equal(wait.ok, true, wait.reason);
    assert.equal(wait.ended, undefined);

    const auto = autoPlayNeutral(wait.battle);
    assert.equal(auto.ok, true, auto.reason);
    assert.deepEqual(auto.actions, [
      { type: 'move', unitId: 'neutral_goblin_0', to: { x: 4, y: 3 } },
      { type: 'move', unitId: 'neutral_archer_1', to: { x: 4, y: 2 } },
    ]);
    assert.equal(auto.ended, undefined);
    assert.equal(auto.battle.round, 2);
    assert.equal(auto.battle.currentUnitId, 'p1_pikeman_0');
  });
});

describe('E6: engine — стражи на карте, бой со смешанным отрядом и возврат на карту', () => {
  it('createInitialState: стражи (8,3) и (8,5) стоят на траве, старты героев свободны', () => {
    const state = createInitialState('e6-map');
    const tileAt = (x, y) => state.map.tiles[y * state.map.width + x];

    for (const [x, y] of [[8, 3], [8, 5]]) {
      const tile = tileAt(x, y);
      assert.equal(tile.object, 'monster', `${x},${y}`);
      assert.equal(tile.terrain, 'grass', `${x},${y}`);
      assert.equal(tile.owner, null, `${x},${y}`);
      assert.ok(Array.isArray(tile.monster.stacks), `${x},${y}: охрана — массив стеков`);
    }

    assert.deepEqual(tileAt(8, 3).monster.stacks, [
      { type: 'goblin', count: 5 },
      { type: 'archer', count: 2 },
    ]);
    assert.deepEqual(tileAt(8, 5).monster.stacks, [
      { type: 'goblin', count: 3 },
      { type: 'goblin', count: 3 },
      { type: 'archer', count: 2 },
    ]);

    // старты героев (1,1) и (22,16) не заняты охраной
    assert.equal(tileAt(1, 1).object, null);
    assert.equal(tileAt(22, 16).object, null);
  });

  it('move_hero на стража (8,3): фаза battle, monsterTileIndex 80, два нейтральных стека, авто-ход стрелка', () => {
    const state = enterGuardBattle({ x: 8, y: 3 });

    assert.equal(state.phase, 'battle');
    assert.equal(state.battle.defenderId, 'neutral');
    assert.equal(state.battle.monsterTileIndex, 80); // 3 * 24 + 8
    assert.equal(state.actionSeq, 4); // move_hero, end_turn p1, end_turn p2, move_hero (G1.1: бюджет 8)

    assert.deepEqual(
      state.battle.units.map((u) => [u.id, u.owner, u.type, u.count, u.pos.x, u.pos.y]),
      [
        ['p1_pikeman_0', 'p1', 'pikeman', 10, 0, 3],
        ['neutral_goblin_0', 'neutral', 'goblin', 5, 7, 3],
        ['neutral_archer_1', 'neutral', 'archer', 2, 4, 2], // стрелок (8) отыграл авто-ход на старте
      ]
    );
    assert.equal(state.battle.currentUnitId, 'p1_pikeman_0');
    assert.equal(state.battle.round, 1);
    // герой при старте боя остаётся на месте, тайл монстра не тронут
    assert.deepEqual(state.players[0].hero.pos, { x: 4, y: 3 });
    assert.equal(state.map.tiles[80].object, 'monster');
  });

  it('победа над стражем: три файрбола по двум стекам → тайл (8,3) очищен, герой на нём, мана 0', () => {
    let state = enterGuardBattle({ x: 8, y: 3 });
    assert.equal(state.battle.currentUnitId, 'p1_pikeman_0');

    // 1) fireball по гоблину (5 → 2): гоблин идёт (7,3 → 4,3), стрелок идёт (4,2 → 1,2)
    let step = battleStep(state, {
      type: 'spell',
      unitId: 'p1_pikeman_0',
      spell: 'fireball',
      targetId: 'neutral_goblin_0',
    });
    assert.equal(step.ended, null);
    assert.deepEqual(step.battle.units.map((u) => [u.id, u.count]), [
      ['p1_pikeman_0', 10],
      ['neutral_goblin_0', 2],
      ['neutral_archer_1', 2],
    ]);
    assert.equal(step.battle.round, 2);
    assert.equal(step.state.battle.currentUnitId, 'p1_pikeman_0');
    state = step.state;

    // 2) fireball по гоблину (2 → 0): стек погиб, но бой идёт — стрелок стреляет (10 → 8)
    step = battleStep(state, {
      type: 'spell',
      unitId: 'p1_pikeman_0',
      spell: 'fireball',
      targetId: 'neutral_goblin_0',
    });
    assert.equal(step.ended, null);
    assert.deepEqual(step.battle.units.map((u) => [u.id, u.count]), [
      ['p1_pikeman_0', 8],
      ['neutral_archer_1', 2],
    ]);
    assert.equal(step.battle.round, 3);
    state = step.state;

    // 3) fireball по стрелку (2 → 0): последний стек погиб → победа
    step = battleStep(state, {
      type: 'spell',
      unitId: 'p1_pikeman_0',
      spell: 'fireball',
      targetId: 'neutral_archer_1',
    });
    assert.equal(step.ended, 'attacker_wins');

    const over = step.state;
    assert.equal(over.phase, 'adventure');
    assert.equal(over.battle, null);
    assert.equal(over.actionSeq, 5); // 2 × move_hero + 2 × end_turn (бюджет G1.1) + finishBattle
    assert.deepEqual(over.players[0].hero.pos, { x: 8, y: 3 });
    assert.deepEqual(over.players[0].hero.army, [{ type: 'pikeman', count: 8 }]);
    assert.equal(over.players[0].hero.mana, 0); // 9 − 3 × 3
    assert.equal(over.currentPlayerId, 'p1');

    const cleared = over.map.tiles[80];
    assert.equal(cleared.object, null);
    assert.equal(cleared.monster, null);
    assert.equal(cleared.terrain, 'grass');

    // соседний страж (8,5) не затронут
    assert.deepEqual(over.map.tiles[128].monster, {
      stacks: [
        { type: 'goblin', count: 3 },
        { type: 'goblin', count: 3 },
        { type: 'archer', count: 2 },
      ],
    });
  });

  it('поражение от стража: пустая армия → мгновенный gameOver (winnerId neutral), отряд на тайле цел', () => {
    const state = enterGuardBattle({ x: 8, y: 5 }, []);

    assert.equal(state.phase, 'gameOver');
    assert.equal(state.winnerId, 'neutral');
    assert.equal(state.battle, null);
    assert.equal(state.actionSeq, 6); // 3 × move_hero + 2 × end_turn (бюджет G1.1) + finishBattle
    assert.deepEqual(state.players[0].hero.pos, { x: 6, y: 4 });
    assert.deepEqual(state.map.tiles[128].monster, {
      stacks: [
        { type: 'goblin', count: 3 },
        { type: 'goblin', count: 3 },
        { type: 'archer', count: 2 },
      ],
    });
  });

  it('три стека стража (8,5): все три появляются в бою, стрелок индекса 2 ходит первым', () => {
    const state = enterGuardBattle({ x: 8, y: 5 });

    assert.equal(state.phase, 'battle');
    assert.equal(state.battle.monsterTileIndex, 128); // 5 * 24 + 8

    const neutral = state.battle.units.filter((u) => u.owner === 'neutral');
    assert.deepEqual(
      neutral.map((u) => [u.id, u.type, u.count]),
      [
        ['neutral_goblin_0', 'goblin', 3],
        ['neutral_goblin_1', 'goblin', 3],
        ['neutral_archer_2', 'archer', 2],
      ]
    );
    // оба отряда гоблинов стоят в колонке x = 7 (y = 3 и 2), стрелок (initiative 8)
    // отыграл авто-ход на старте: (7,4) → (4,4), ход вернулся пикинёру
    assert.deepEqual(neutral[0].pos, { x: 7, y: 3 });
    assert.deepEqual(neutral[1].pos, { x: 7, y: 2 });
    assert.deepEqual(neutral[2].pos, { x: 4, y: 4 });
    assert.equal(state.battle.currentUnitId, 'p1_pikeman_0');
    assert.equal(state.battle.round, 1);
  });
});

describe('E6: клиент — отрисовка смешанных отрядов на карте (public/render_map.js)', () => {
  it('render_map.js: стеки охраны читаются в обоих форматах, есть бейдж отряда', () => {
    const src = readPublic('render_map.js');
    assert.match(src, /function monsterStacksOf\(/, 'единый разбор форматов охраны');
    assert.match(src, /Array\.isArray\(monster\.stacks\)/, 'поддержка { stacks }');
    assert.match(src, /function monsterKey\(/, 'подпись кэша карты учитывает стеки');
    assert.match(src, /function drawGuardBadge\(/, 'бейдж смешанного отряда');
    assert.match(src, /drawGuardBadge\(ctx, px, py, total\)/, 'бейдж рисуется для отряда');
  });

  it('Math.random не появился в render_map.js', () => {
    assert.equal(/Math\.random\s*\(/.test(readPublic('render_map.js')), false);
  });
});
