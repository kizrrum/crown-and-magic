// Автотесты чистой логики боя (server/battle.js) — шаг E1, npm test (node:test).
// Фиксируют контракт ступени D1: создание боя и очередь хода, move/attack/spell/wait,
// normalizeBattle, ИИ нейтралов (BFS) и autoPlayNeutral.
// Ступень E4: единая таблица UNIT_TYPES и формула урона f(count, atk, def) — подробные
// проверки формулы в test/damage.test.js, здесь — числовые ожидания боевых сценариев.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  createBattle,
  applyBattleAction,
  autoPlayNeutral,
  normalizeBattle,
} = require('../server/battle');

// Статы из правил (дублируются в тесте намеренно: тест фиксирует контракт чисел таблицы UNIT_TYPES)
const STATS = {
  pikeman: { hp: 5, damage: 5, attack: 5, defense: 5, initiative: 6, range: 1, moveRange: 3 },
  archer: { hp: 4, damage: 5, attack: 6, defense: 3, initiative: 8, range: 3, moveRange: 3 },
  goblin: { hp: 3, damage: 3, attack: 4, defense: 2, initiative: 4, range: 1, moveRange: 3 },
};

function mkUnit({ id, owner, type, count, pos, initiative, range, moveRange }) {
  const stats = STATS[type] || { hp: 1, damage: 1, attack: 1, defense: 1, initiative: 0, range: 1, moveRange: 3 };
  return {
    id,
    owner,
    type,
    count,
    initialCount: count, // ступень E5: стартовый размер стека (потолок лечения heal)
    pos: { x: pos.x, y: pos.y },
    hp: stats.hp,
    topHp: stats.hp, // ступень G3: здоровье верхнего существа стека (1..hp)
    damage: stats.damage,
    attack: stats.attack,
    defense: stats.defense,
    initiative: Number.isInteger(initiative) ? initiative : stats.initiative,
    range: Number.isInteger(range) ? range : stats.range,
    moveRange: Number.isInteger(moveRange) ? moveRange : stats.moveRange,
    hasMoved: false,
    hasActed: false,
    // Ступень G2: флаги тактики боя (ответный удар 1 раз за раунд, «Оборона» +2 к защите)
    retaliated: false,
    defending: false,
  };
}

// Минимальное состояние игры для createBattle (важны только players[].hero.army).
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
      },
      townPos: { x: 0, y: 0 },
      hasBarracks: false,
    })),
  };
}

const GOBLIN_TILE = { monster: { type: 'goblin', count: 3 } };
const ARCHER_TILE = { monster: { type: 'archer', count: 2 } };

// Бой из явных юнитов; текущим по умолчанию становится юнит p1.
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

// Бой p1 (пикинёр 10 из (0,3)) против нейтрального гоблина 3 из (7,3); ход у p1.
function p1VsGoblin() {
  return battleOf([
    mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
    mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 3 } }),
  ]);
}

function waitAction(unitId) {
  return { type: 'wait', unitId };
}

function snapshot(value) {
  return JSON.parse(JSON.stringify(value));
}


describe('createBattle: состав, позиции, статы', () => {
  it('бой p1 против нейтрального гоблина: сетка, мана, раунд, юниты и статы', () => {
    const battle = createBattle(makeState(), 'p1', 'neutral', GOBLIN_TILE);

    assert.deepEqual(battle.grid, { width: 8, height: 6 });
    assert.equal(battle.attackerId, 'p1');
    assert.equal(battle.defenderId, 'neutral');
    assert.equal(battle.round, 1);
    assert.deepEqual(battle.mana, { p1: 9, p2: 9 });
    assert.equal(battle.units.length, 2);

    const attacker = battle.units.find((u) => u.id === 'p1_pikeman_0');
    assert.deepEqual(attacker, {
      id: 'p1_pikeman_0',
      owner: 'p1',
      type: 'pikeman',
      count: 10,
      initialCount: 10, // ступень E5: стартовый размер стека (потолок лечения heal)
      pos: { x: 0, y: 3 },
      hp: 5,
      topHp: 5, // ступень G3: здоровье верхнего существа стека (1..hp)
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
    });

    const neutral = battle.units.find((u) => u.id === 'neutral_goblin_0');
    assert.equal(neutral.initialCount, 3); // ступень E5
    assert.equal(neutral.owner, 'neutral');
    assert.equal(neutral.count, 3);
    assert.deepEqual(neutral.pos, { x: 7, y: 3 });
    assert.equal(neutral.hp, 3);
    assert.equal(neutral.damage, 3);
    assert.equal(neutral.attack, 4);
    assert.equal(neutral.defense, 2);
    assert.equal(neutral.initiative, 4);
    assert.equal(neutral.range, 1);
    assert.equal(neutral.moveRange, 3);

    assert.equal(battle.currentUnitId, 'p1_pikeman_0');
  });

  it('нейтральный стрелок: initiative 8 / range 3 и ход первым', () => {
    const battle = createBattle(makeState(), 'p1', 'neutral', ARCHER_TILE);
    const archer = battle.units.find((u) => u.owner === 'neutral');
    assert.equal(archer.id, 'neutral_archer_0');
    assert.equal(archer.initiative, 8);
    assert.equal(archer.range, 3);
    assert.equal(archer.moveRange, 3);
    assert.equal(archer.count, 2);
    assert.equal(battle.currentUnitId, 'neutral_archer_0');
  });

  it('стеки атакующего встают по START_Y_ORDER: 3, 2, 4, 1, 5, 0', () => {
    const army = Array.from({ length: 6 }, () => ({ type: 'pikeman', count: 1 }));
    const battle = createBattle(makeState({ p1: army }), 'p1', 'neutral', GOBLIN_TILE);
    const attacker = battle.units.filter((u) => u.owner === 'p1');

    assert.deepEqual(
      attacker.map((u) => u.id),
      [
        'p1_pikeman_0',
        'p1_pikeman_1',
        'p1_pikeman_2',
        'p1_pikeman_3',
        'p1_pikeman_4',
        'p1_pikeman_5',
      ]
    );
    assert.deepEqual(attacker.map((u) => u.pos.y), [3, 2, 4, 1, 5, 0]);
    assert.ok(attacker.every((u) => u.pos.x === 0));
  });

  it('очередь: стрелок (initiative 8) ходит раньше пикинёра, даже если стек второй', () => {
    const battle = createBattle(
      makeState({ p1: [{ type: 'pikeman', count: 5 }, { type: 'archer', count: 2 }] }),
      'p1',
      'neutral',
      GOBLIN_TILE
    );
    assert.equal(battle.currentUnitId, 'p1_archer_1');
    const archer = battle.units.find((u) => u.id === 'p1_archer_1');
    assert.deepEqual(archer.pos, { x: 0, y: 2 });
    assert.equal(archer.count, 2);
    assert.equal(archer.initiative, 8);
  });

  it('PvP: защитник-игрок стоит в зеркальной колонке x = 7 со своими id', () => {
    const battle = createBattle(
      makeState({
        p1: [{ type: 'pikeman', count: 10 }],
        p2: [{ type: 'pikeman', count: 4 }, { type: 'archer', count: 2 }],
      }),
      'p1',
      'p2',
      null
    );

    assert.equal(battle.attackerId, 'p1');
    assert.equal(battle.defenderId, 'p2');

    const p1Units = battle.units.filter((u) => u.owner === 'p1');
    const p2Units = battle.units.filter((u) => u.owner === 'p2');
    assert.deepEqual(p1Units.map((u) => [u.id, u.pos]), [['p1_pikeman_0', { x: 0, y: 3 }]]);
    assert.deepEqual(p2Units.map((u) => [u.id, u.pos]), [
      ['p2_pikeman_0', { x: 7, y: 3 }],
      ['p2_archer_1', { x: 7, y: 2 }],
    ]);
    // стрелок защитника (initiative 8) ходит первым
    assert.equal(battle.currentUnitId, 'p2_archer_1');
    // монстра в PvP нет — индекса тайла монстра тоже нет
    assert.equal('monsterTileIndex' in battle, false);
  });

  it('PvP при равной инициативе первым ходит атакующий', () => {
    const battle = createBattle(makeState(), 'p1', 'p2', null);
    assert.equal(battle.currentUnitId, 'p1_pikeman_0');
  });

  it('PvP со сменой ролей: атакующий p2 ходит первым при равной инициативе', () => {
    const battle = createBattle(makeState(), 'p2', 'p1', null);
    assert.equal(battle.attackerId, 'p2');
    assert.equal(battle.defenderId, 'p1');
    assert.equal(battle.currentUnitId, 'p2_pikeman_0');

    const p2Unit = battle.units.find((u) => u.owner === 'p2');
    const p1Unit = battle.units.find((u) => u.owner === 'p1');
    assert.deepEqual(p2Unit.pos, { x: 0, y: 3 });
    assert.deepEqual(p1Unit.pos, { x: 7, y: 3 });
  });

  it('пустой состав: нет юнитов и currentUnitId пустой', () => {
    const battle = createBattle(makeState({ p1: [] }), 'p1', 'neutral', { monster: null });
    assert.deepEqual(battle.units, []);
    assert.equal(battle.currentUnitId, '');
    assert.equal(battle.round, 1);
    assert.deepEqual(battle.mana, { p1: 9, p2: 9 });
  });

  it('нейтральный тайл без монстра: остаются только юниты атакующего', () => {
    const battle = createBattle(makeState(), 'p1', 'neutral', { monster: null });
    assert.deepEqual(battle.units.map((u) => u.id), ['p1_pikeman_0']);
    assert.equal(battle.currentUnitId, 'p1_pikeman_0');
  });
});

describe('очередь хода, тай-брейк и смена раунда', () => {
  it('PvP пикинёр vs пикинёр: p1 → p2 → новый раунд → сброс hasMoved/hasActed', () => {
    const battle = createBattle(makeState(), 'p1', 'p2', null);
    assert.equal(battle.currentUnitId, 'p1_pikeman_0');

    // ход p1: движение (hasMoved = true)
    const moved = applyBattleAction(battle, 'p1', {
      type: 'move',
      unitId: 'p1_pikeman_0',
      to: { x: 1, y: 3 },
    });
    assert.equal(moved.ok, true);
    assert.equal(moved.battle.currentUnitId, 'p2_pikeman_0');
    assert.equal(moved.battle.round, 1);
    assert.equal(moved.battle.units.find((u) => u.id === 'p1_pikeman_0').hasMoved, true);
    assert.equal(Object.prototype.hasOwnProperty.call(moved, 'ended'), false);

    // ход p2: wait — p2 последний в очереди → round 2 и сброс флагов
    const round2 = applyBattleAction(moved.battle, 'p2', waitAction('p2_pikeman_0'));
    assert.equal(round2.ok, true);
    assert.equal(round2.battle.round, 2);
    assert.equal(round2.battle.currentUnitId, 'p1_pikeman_0');
    const p1Unit = round2.battle.units.find((u) => u.id === 'p1_pikeman_0');
    const p2Unit = round2.battle.units.find((u) => u.id === 'p2_pikeman_0');
    assert.equal(p1Unit.hasMoved, false);
    assert.equal(p1Unit.hasActed, false);
    assert.equal(p2Unit.hasActed, false);
    // позиция сохраняется между раундами
    assert.deepEqual(p1Unit.pos, { x: 1, y: 3 });
  });

  it('порядок: стрелок-атакующий → стрелок-защитник → пикинёры', () => {
    const army = [{ type: 'archer', count: 2 }, { type: 'pikeman', count: 10 }];
    const battle = createBattle(makeState({ p1: army, p2: army }), 'p1', 'p2', null);
    assert.equal(battle.currentUnitId, 'p1_archer_0');

    const steps = [
      ['p1', 'p1_archer_0', 'p2_archer_0', 1],
      ['p2', 'p2_archer_0', 'p1_pikeman_1', 1],
      ['p1', 'p1_pikeman_1', 'p2_pikeman_1', 1],
      ['p2', 'p2_pikeman_1', 'p1_archer_0', 2],
    ];

    let current = battle;
    for (const [playerId, unitId, expectedNext, expectedRound] of steps) {
      const res = applyBattleAction(current, playerId, waitAction(unitId));
      assert.equal(res.ok, true, `wait ${unitId}: ${res.reason}`);
      assert.equal(res.battle.currentUnitId, expectedNext);
      assert.equal(res.battle.round, expectedRound);
      current = res.battle;
    }
  });

  it('тай-брейк по id: два стека одного игрока идут по возрастанию id', () => {
    const battle = createBattle(
      makeState({
        p1: [{ type: 'pikeman', count: 1 }, { type: 'pikeman', count: 2 }],
        p2: [{ type: 'pikeman', count: 1 }],
      }),
      'p1',
      'p2',
      null
    );
    assert.equal(battle.currentUnitId, 'p1_pikeman_0');

    const second = applyBattleAction(battle, 'p1', waitAction('p1_pikeman_0'));
    assert.equal(second.battle.currentUnitId, 'p1_pikeman_1');

    const third = applyBattleAction(second.battle, 'p1', waitAction('p1_pikeman_1'));
    assert.equal(third.battle.currentUnitId, 'p2_pikeman_0');

    const nextRound = applyBattleAction(third.battle, 'p2', waitAction('p2_pikeman_0'));
    assert.equal(nextRound.battle.round, 2);
    assert.equal(nextRound.battle.currentUnitId, 'p1_pikeman_0');
  });

  it('равная инициатива у трёх сторон: attacker → defender → neutral, а не по id', () => {
    const battle = {
      attackerId: 'p1',
      defenderId: 'p2',
      grid: { width: 8, height: 6 },
      units: [
        mkUnit({ id: 'a_p2', owner: 'p2', type: 'pikeman', count: 1, pos: { x: 7, y: 3 }, initiative: 5 }),
        mkUnit({ id: 'b_p1', owner: 'p1', type: 'pikeman', count: 1, pos: { x: 0, y: 3 }, initiative: 5 }),
        mkUnit({ id: 'c_neutral', owner: 'neutral', type: 'goblin', count: 1, pos: { x: 7, y: 2 }, initiative: 5 }),
      ],
      currentUnitId: 'b_p1',
      round: 1,
      mana: { p1: 9, p2: 9 },
    };

    const afterP1 = applyBattleAction(battle, 'p1', waitAction('b_p1'));
    assert.equal(afterP1.ok, true);
    assert.equal(afterP1.battle.currentUnitId, 'a_p2');

    const afterP2 = applyBattleAction(afterP1.battle, 'p2', waitAction('a_p2'));
    assert.equal(afterP2.battle.currentUnitId, 'c_neutral');

    const afterNeutral = applyBattleAction(afterP2.battle, 'neutral', waitAction('c_neutral'));
    assert.equal(afterNeutral.battle.currentUnitId, 'b_p1');
    assert.equal(afterNeutral.battle.round, 2);
  });
});


describe('applyBattleAction: порядок проверок и причины отказа', () => {
  it('без боя — no_battle', () => {
    assert.deepEqual(applyBattleAction(null, 'p1', waitAction('p1_pikeman_0')), {
      ok: false,
      reason: 'no_battle',
    });
    assert.deepEqual(applyBattleAction(undefined, 'p1', null), { ok: false, reason: 'no_battle' });
  });

  it('нет текущего юнита — no_current_unit', () => {
    const empty = p1VsGoblin();
    empty.currentUnitId = '';
    assert.deepEqual(applyBattleAction(empty, 'p1', waitAction('p1_pikeman_0')), {
      ok: false,
      reason: 'no_current_unit',
    });

    const ghost = p1VsGoblin();
    ghost.currentUnitId = 'ghost';
    assert.deepEqual(applyBattleAction(ghost, 'p1', waitAction('p1_pikeman_0')), {
      ok: false,
      reason: 'no_current_unit',
    });
  });

  it('ход чужого юнита — not_your_unit (раньше bad_action)', () => {
    const battle = p1VsGoblin();
    assert.deepEqual(applyBattleAction(battle, 'p2', null), { ok: false, reason: 'not_your_unit' });
    assert.deepEqual(applyBattleAction(battle, 'neutral', waitAction('p1_pikeman_0')), {
      ok: false,
      reason: 'not_your_unit',
    });
  });

  it('некорректная форма действия — bad_action', () => {
    const battle = p1VsGoblin();
    const cases = [null, undefined, 'wait', 42, {}, { type: '' }, { type: 5 }, { unitId: 'p1_pikeman_0' }];
    for (const action of cases) {
      assert.deepEqual(
        applyBattleAction(battle, 'p1', action),
        { ok: false, reason: 'bad_action' },
        `action=${JSON.stringify(action)}`
      );
    }
  });

  it('действие другого юнита — wrong_unit', () => {
    const battle = p1VsGoblin();
    assert.deepEqual(applyBattleAction(battle, 'p1', { type: 'wait' }), {
      ok: false,
      reason: 'wrong_unit',
    });
    assert.deepEqual(applyBattleAction(battle, 'p1', waitAction('p1_archer_9')), {
      ok: false,
      reason: 'wrong_unit',
    });
  });

  it('неизвестный тип действия — unknown_action', () => {
    const battle = p1VsGoblin();
    assert.deepEqual(applyBattleAction(battle, 'p1', { type: 'dance', unitId: 'p1_pikeman_0' }), {
      ok: false,
      reason: 'unknown_action',
    });
  });
});

describe('applyBattleAction: move', () => {
  it('некорректные или вне сетки координаты — bad_action', () => {
    const battle = p1VsGoblin();
    const cases = [
      { type: 'move', unitId: 'p1_pikeman_0' },
      { type: 'move', unitId: 'p1_pikeman_0', to: null },
      { type: 'move', unitId: 'p1_pikeman_0', to: { x: 0.5, y: 3 } },
      { type: 'move', unitId: 'p1_pikeman_0', to: { x: 1 } },
      { type: 'move', unitId: 'p1_pikeman_0', to: { x: -1, y: 0 } },
      { type: 'move', unitId: 'p1_pikeman_0', to: { x: 8, y: 3 } },
      { type: 'move', unitId: 'p1_pikeman_0', to: { x: 0, y: 6 } },
    ];
    for (const action of cases) {
      assert.deepEqual(applyBattleAction(battle, 'p1', action), { ok: false, reason: 'bad_action' }, JSON.stringify(action));
    }
  });

  it('«пас» движением на свою клетку: ok, hasMoved = true, ход передан', () => {
    const res = applyBattleAction(p1VsGoblin(), 'p1', {
      type: 'move',
      unitId: 'p1_pikeman_0',
      to: { x: 0, y: 3 },
    });
    assert.equal(res.ok, true);
    const unit = res.battle.units.find((u) => u.id === 'p1_pikeman_0');
    assert.deepEqual(unit.pos, { x: 0, y: 3 });
    assert.equal(unit.hasMoved, true);
    assert.equal(res.battle.currentUnitId, 'neutral_goblin_0');
  });

  it('занятая клетка — occupied (проверяется раньше too_far)', () => {
    // (7,3) занята гоблином и находится дальше moveRange 3
    assert.deepEqual(
      applyBattleAction(p1VsGoblin(), 'p1', { type: 'move', unitId: 'p1_pikeman_0', to: { x: 7, y: 3 } }),
      { ok: false, reason: 'occupied' }
    );
  });

  it('дальше moveRange (манхэттен > 3) — too_far, ровно 3 — можно', () => {
    assert.deepEqual(
      applyBattleAction(p1VsGoblin(), 'p1', { type: 'move', unitId: 'p1_pikeman_0', to: { x: 4, y: 3 } }),
      { ok: false, reason: 'too_far' }
    );

    const ok = applyBattleAction(p1VsGoblin(), 'p1', {
      type: 'move',
      unitId: 'p1_pikeman_0',
      to: { x: 3, y: 3 },
    });
    assert.equal(ok.ok, true);
    assert.deepEqual(ok.battle.units.find((u) => u.id === 'p1_pikeman_0').pos, { x: 3, y: 3 });
  });

  it('успешный ход: позиция, флаги, ход переходит дальше', () => {
    const res = applyBattleAction(p1VsGoblin(), 'p1', {
      type: 'move',
      unitId: 'p1_pikeman_0',
      to: { x: 2, y: 3 },
    });
    assert.equal(res.ok, true);
    assert.equal(Object.prototype.hasOwnProperty.call(res, 'ended'), false);
    const unit = res.battle.units.find((u) => u.id === 'p1_pikeman_0');
    assert.deepEqual(unit.pos, { x: 2, y: 3 });
    assert.equal(unit.hasMoved, true);
    assert.equal(unit.hasActed, false);
    assert.equal(res.battle.currentUnitId, 'neutral_goblin_0');
    assert.equal(res.battle.round, 1);
  });
});


describe('applyBattleAction: attack', () => {
  it('некорректный targetId — bad_action', () => {
    const battle = p1VsGoblin();
    for (const targetId of [undefined, '', 5, null]) {
      assert.deepEqual(
        applyBattleAction(battle, 'p1', { type: 'attack', unitId: 'p1_pikeman_0', targetId }),
        { ok: false, reason: 'bad_action' },
        `targetId=${JSON.stringify(targetId)}`
      );
    }
  });

  it('нет цели или цель своя — no_target', () => {
    const battle = p1VsGoblin();
    assert.deepEqual(
      applyBattleAction(battle, 'p1', { type: 'attack', unitId: 'p1_pikeman_0', targetId: 'ghost' }),
      { ok: false, reason: 'no_target' }
    );
    assert.deepEqual(
      applyBattleAction(battle, 'p1', { type: 'attack', unitId: 'p1_pikeman_0', targetId: 'p1_pikeman_0' }),
      { ok: false, reason: 'no_target' }
    );
  });

  it('цель дальше range — out_of_range', () => {
    // расстояние 7 при range пикинёра 1
    assert.deepEqual(
      applyBattleAction(p1VsGoblin(), 'p1', {
        type: 'attack',
        unitId: 'p1_pikeman_0',
        targetId: 'neutral_goblin_0',
      }),
      { ok: false, reason: 'out_of_range' }
    );
  });

  it('нелетальный удар: потери по формуле f(count, atk, def), цель выживает, ход передан', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 2, pos: { x: 6, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 10, pos: { x: 7, y: 3 } }),
    ]);

    const res = applyBattleAction(battle, 'p1', {
      type: 'attack',
      unitId: 'p1_pikeman_0',
      targetId: 'neutral_goblin_0',
    });
    assert.equal(res.ok, true);
    assert.equal(Object.prototype.hasOwnProperty.call(res, 'ended'), false);
    // пикинёр 2: 2 × damage 5 × attack 5 = 50; гоблин: defense 2 × hp 3 = 6 → floor(50 / 6) = 8 → 10 − 8 = 2
    assert.equal(res.battle.units.find((u) => u.id === 'neutral_goblin_0').count, 2);
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').hasActed, true);
    // ступень G2: цель выжила в ближнем бою (манхэттен 1) → ответный удар:
    // гоблин 2: 2 × damage 3 × attack 4 = 24; пикинёр: defense 5 × hp 5 = 25 → floor(24 / 25) = 0 → минимум 1 → 2 − 1 = 1
    const goblin = res.battle.units.find((u) => u.id === 'neutral_goblin_0');
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').count, 1);
    assert.equal(goblin.retaliated, true, 'ответный удар отмечен флагом до конца раунда');
    assert.equal(res.battle.currentUnitId, 'neutral_goblin_0');
    assert.equal(res.battle.round, 1);
  });

  it('летальный удар: цель удаляется, attacker_wins, ended считается после advanceTurn', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 6, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 3 } }),
    ]);

    const res = applyBattleAction(battle, 'p1', {
      type: 'attack',
      unitId: 'p1_pikeman_0',
      targetId: 'neutral_goblin_0',
    });
    assert.equal(res.ok, true);
    assert.equal(res.ended, 'attacker_wins');
    assert.deepEqual(res.battle.units.map((u) => u.id), ['p1_pikeman_0']);
    // advanceTurn уже отработал: новый раунд и сброшенные флаги
    assert.equal(res.battle.round, 2);
    assert.equal(res.battle.currentUnitId, 'p1_pikeman_0');
    assert.equal(res.battle.units[0].hasActed, false);
  });

  it('после гибели цели ход переходит через удалённого юнита', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 6, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 2, pos: { x: 7, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_1', owner: 'neutral', type: 'goblin', count: 2, pos: { x: 5, y: 5 } }),
    ]);

    const res = applyBattleAction(battle, 'p1', {
      type: 'attack',
      unitId: 'p1_pikeman_0',
      targetId: 'neutral_goblin_0',
    });
    assert.equal(res.ok, true);
    assert.equal(Object.prototype.hasOwnProperty.call(res, 'ended'), false);
    assert.equal(res.battle.currentUnitId, 'neutral_goblin_1');
    assert.equal(res.battle.round, 1);
  });

  it('стрелок бьёт с дистанции 3, но не с 4', () => {
    const far = battleOf([
      mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 2, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 4, y: 3 } }),
    ]);
    assert.deepEqual(
      applyBattleAction(far, 'p1', { type: 'attack', unitId: 'p1_archer_0', targetId: 'neutral_goblin_0' }),
      { ok: false, reason: 'out_of_range' }
    );

    const near = battleOf([
      mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 2, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 12, pos: { x: 3, y: 3 } }),
    ]);
    const res = applyBattleAction(near, 'p1', {
      type: 'attack',
      unitId: 'p1_archer_0',
      targetId: 'neutral_goblin_0',
    });
    assert.equal(res.ok, true);
    // стрелок 2: 2 × damage 5 × attack 6 = 60; гоблин: defense 2 × hp 3 = 6 → floor(60 / 6) = 10 → 12 − 10 = 2
    assert.equal(res.battle.units.find((u) => u.id === 'neutral_goblin_0').count, 2);
    assert.equal(res.battle.currentUnitId, 'neutral_goblin_0');
  });
});


describe('applyBattleAction: spell (fireball)', () => {
  it('неизвестное или отсутствующее заклинание — unknown_spell', () => {
    const battle = p1VsGoblin();
    assert.deepEqual(
      applyBattleAction(battle, 'p1', {
        type: 'spell',
        unitId: 'p1_pikeman_0',
        spell: 'meteor',
        targetId: 'neutral_goblin_0',
      }),
      { ok: false, reason: 'unknown_spell' }
    );
    assert.deepEqual(
      applyBattleAction(battle, 'p1', { type: 'spell', unitId: 'p1_pikeman_0', targetId: 'neutral_goblin_0' }),
      { ok: false, reason: 'unknown_spell' }
    );
  });

  it('нет цели или цель своя — no_target', () => {
    const battle = p1VsGoblin();
    assert.deepEqual(
      applyBattleAction(battle, 'p1', { type: 'spell', unitId: 'p1_pikeman_0', spell: 'fireball' }),
      { ok: false, reason: 'no_target' }
    );
    assert.deepEqual(
      applyBattleAction(battle, 'p1', {
        type: 'spell',
        unitId: 'p1_pikeman_0',
        spell: 'fireball',
        targetId: 'ghost',
      }),
      { ok: false, reason: 'no_target' }
    );
    assert.deepEqual(
      applyBattleAction(battle, 'p1', {
        type: 'spell',
        unitId: 'p1_pikeman_0',
        spell: 'fireball',
        targetId: 'p1_pikeman_0',
      }),
      { ok: false, reason: 'no_target' }
    );
  });

  it('не хватает маны — not_enough_mana, мана не списывается', () => {
    const battle = p1VsGoblin();
    battle.mana.p1 = 2;
    assert.deepEqual(
      applyBattleAction(battle, 'p1', {
        type: 'spell',
        unitId: 'p1_pikeman_0',
        spell: 'fireball',
        targetId: 'neutral_goblin_0',
      }),
      { ok: false, reason: 'not_enough_mana' }
    );
    assert.deepEqual(battle.mana, { p1: 2, p2: 9 });
  });

  it('успешный каст: мана 9 → 6, цель теряет 3, ход передан (дистанция не важна)', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);

    const res = applyBattleAction(battle, 'p1', {
      type: 'spell',
      unitId: 'p1_pikeman_0',
      spell: 'fireball',
      targetId: 'neutral_goblin_0',
    });
    assert.equal(res.ok, true);
    assert.equal(Object.prototype.hasOwnProperty.call(res, 'ended'), false);
    assert.deepEqual(res.battle.mana, { p1: 6, p2: 9 });
    assert.equal(res.battle.units.find((u) => u.id === 'neutral_goblin_0').count, 2);
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').hasActed, true);
    assert.equal(res.battle.currentUnitId, 'neutral_goblin_0');
    assert.equal(res.battle.round, 1);
  });

  it('летальный fireball: цель удаляется, attacker_wins, мана списана', () => {
    // у гоблина count 3 — ровно на урон fireball
    const res = applyBattleAction(p1VsGoblin(), 'p1', {
      type: 'spell',
      unitId: 'p1_pikeman_0',
      spell: 'fireball',
      targetId: 'neutral_goblin_0',
    });
    assert.equal(res.ok, true);
    assert.equal(res.ended, 'attacker_wins');
    assert.deepEqual(res.battle.units.map((u) => u.id), ['p1_pikeman_0']);
    assert.deepEqual(res.battle.mana, { p1: 6, p2: 9 });
    assert.equal(res.battle.round, 2);
  });

  it('мана у каждого игрока своя: каст p2 не тратит ману p1', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 10, pos: { x: 7, y: 3 } }),
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 5, pos: { x: 0, y: 3 } }),
    ], { attackerId: 'p2', defenderId: 'p1', currentUnitId: 'p2_pikeman_0' });

    const res = applyBattleAction(battle, 'p2', {
      type: 'spell',
      unitId: 'p2_pikeman_0',
      spell: 'fireball',
      targetId: 'p1_pikeman_0',
    });
    assert.equal(res.ok, true);
    assert.deepEqual(res.battle.mana, { p1: 9, p2: 6 });
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').count, 2);
    assert.equal(res.battle.currentUnitId, 'p1_pikeman_0');
  });
});


describe('applyBattleAction: wait', () => {
  it('wait помечает hasActed и передаёт ход', () => {
    const res = applyBattleAction(p1VsGoblin(), 'p1', waitAction('p1_pikeman_0'));
    assert.equal(res.ok, true);
    assert.equal(Object.prototype.hasOwnProperty.call(res, 'ended'), false);
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').hasActed, true);
    assert.equal(res.battle.currentUnitId, 'neutral_goblin_0');
    assert.equal(res.battle.round, 1);
  });

  it('wait не меняет позиции и счётчики юнитов', () => {
    const battle = p1VsGoblin();
    const res = applyBattleAction(battle, 'p1', waitAction('p1_pikeman_0'));
    assert.deepEqual(
      snapshot(res.battle.units.find((u) => u.id === 'neutral_goblin_0')),
      snapshot(battle.units[1])
    );
    assert.deepEqual(
      snapshot(res.battle.units.find((u) => u.id === 'p1_pikeman_0').pos),
      { x: 0, y: 3 }
    );
  });
});

describe('чистота входных данных и ended', () => {
  it('входной battle не мутируется ни одним действием, результат — всегда копия', () => {
    const actions = [
      { type: 'move', unitId: 'p1_pikeman_0', to: { x: 5, y: 3 } },
      { type: 'attack', unitId: 'p1_pikeman_0', targetId: 'neutral_goblin_0' },
      { type: 'spell', unitId: 'p1_pikeman_0', spell: 'fireball', targetId: 'neutral_goblin_0' },
      waitAction('p1_pikeman_0'),
    ];

    for (const action of actions) {
      const battle = battleOf([
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 6, y: 3 } }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
      ]);
      const before = snapshot(battle);
      const res = applyBattleAction(battle, 'p1', action);
      assert.equal(res.ok, true, JSON.stringify(action));
      assert.deepEqual(snapshot(battle), before);
      assert.notEqual(res.battle, battle);
    }
  });

  it('отказ тоже не мутирует battle', () => {
    const battle = p1VsGoblin();
    const before = snapshot(battle);
    const res = applyBattleAction(battle, 'p1', {
      type: 'attack',
      unitId: 'p1_pikeman_0',
      targetId: 'neutral_goblin_0',
    });
    assert.equal(res.ok, false);
    assert.deepEqual(snapshot(battle), before);
  });

  it('ended нет у незавершённых действий и он выставляется после advanceTurn', () => {
    const calm = applyBattleAction(p1VsGoblin(), 'p1', waitAction('p1_pikeman_0'));
    assert.equal(Object.prototype.hasOwnProperty.call(calm, 'ended'), false);

    const finalHit = applyBattleAction(
      battleOf([
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 6, y: 3 } }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 3 } }),
      ]),
      'p1',
      { type: 'attack', unitId: 'p1_pikeman_0', targetId: 'neutral_goblin_0' }
    );
    assert.equal(finalHit.ended, 'attacker_wins');
    // раунд и текущий юнит уже пересчитаны advanceTurn
    assert.equal(finalHit.battle.round, 2);
    assert.equal(finalHit.battle.currentUnitId, 'p1_pikeman_0');
  });
});


describe('normalizeBattle: старые бои из снапшотов', () => {
  // Бой до ступени D: без статов у юнитов и без маны
  function oldBattle() {
    return {
      attackerId: 'p1',
      defenderId: 'neutral',
      grid: { width: 8, height: 6 },
      units: [
        { id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 }, hasMoved: false, hasActed: false },
        { id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 3 }, hasMoved: false, hasActed: false },
      ],
      currentUnitId: 'p1_pikeman_0',
      round: 1,
      monsterTileIndex: 36,
    };
  }

  it('валидный бой возвращается тем же объектом', () => {
    const battle = p1VsGoblin();
    assert.equal(normalizeBattle(battle), battle);
  });

  it('старый бой дозаполняется статами и маной, вход не мутируется', () => {
    const battle = oldBattle();
    const before = snapshot(battle);
    const next = normalizeBattle(battle);

    assert.notEqual(next, battle);
    assert.deepEqual(snapshot(battle), before);
    assert.deepEqual(next.mana, { p1: 9, p2: 9 });
    assert.equal(next.units[0].initiative, 6);
    assert.equal(next.units[0].range, 1);
    assert.equal(next.units[0].moveRange, 3);
    assert.equal(next.units[1].initiative, 4);
    assert.equal(next.units[1].range, 1);
    assert.equal(next.units[1].moveRange, 3);
    // ступень E4: боевой профиль (hp/damage/attack/defense) тоже из таблицы UNIT_TYPES
    assert.equal(next.units[0].hp, 5);
    assert.equal(next.units[0].damage, 5);
    assert.equal(next.units[0].attack, 5);
    assert.equal(next.units[0].defense, 5);
    assert.equal(next.units[1].hp, 3);
    assert.equal(next.units[1].damage, 3);
    assert.equal(next.units[1].attack, 4);
    assert.equal(next.units[1].defense, 2);
    // прочие поля и данные юнитов сохраняются
    assert.equal(next.monsterTileIndex, 36);
    assert.equal(next.currentUnitId, 'p1_pikeman_0');
    assert.equal(next.units[0].count, 10);
    assert.deepEqual(next.units[0].pos, { x: 0, y: 3 });
  });

  it('идемпотентность: повторная нормализация возвращает тот же объект', () => {
    const once = normalizeBattle(oldBattle());
    assert.equal(normalizeBattle(once), once);
  });

  it('неизвестный тип юнита получает фолбэк-статы 0/1/3 и боевой профиль 1/1/1/1', () => {
    const battle = oldBattle();
    battle.units[1].type = 'dragon';
    const next = normalizeBattle(battle);
    assert.equal(next.units[1].initiative, 0);
    assert.equal(next.units[1].range, 1);
    assert.equal(next.units[1].moveRange, 3);
    assert.equal(next.units[1].hp, 1);
    assert.equal(next.units[1].damage, 1);
    assert.equal(next.units[1].attack, 1);
    assert.equal(next.units[1].defense, 1);
  });

  it('снапшот ступени D (нет attack/defense/hp/damage) дозаполняет боевой профиль и идемпотентен', () => {
    const battle = oldBattle();
    battle.mana = { p1: 9, p2: 9 };
    battle.units[0].initiative = 6;
    battle.units[0].range = 1;
    battle.units[0].moveRange = 3;
    battle.units[1].initiative = 4;
    battle.units[1].range = 1;
    battle.units[1].moveRange = 3;
    const before = snapshot(battle);

    const next = normalizeBattle(battle);
    assert.notEqual(next, battle);
    assert.deepEqual(snapshot(battle), before);
    // мана уже валидна — не пересоздаётся
    assert.deepEqual(next.mana, { p1: 9, p2: 9 });
    assert.equal(next.units[0].attack, 5);
    assert.equal(next.units[0].defense, 5);
    assert.equal(next.units[0].hp, 5);
    assert.equal(next.units[0].damage, 5);
    assert.equal(next.units[1].attack, 4);
    assert.equal(next.units[1].defense, 2);
    assert.equal(next.units[1].hp, 3);
    assert.equal(next.units[1].damage, 3);
    // идемпотентность: повторная нормализация возвращает тот же объект
    assert.equal(normalizeBattle(next), next);
  });

  it('частично заданные статы сохраняются, недостающие дозаполняются', () => {
    const battle = oldBattle();
    battle.units[0].initiative = 7;
    battle.units[0].range = 2;
    const next = normalizeBattle(battle);
    assert.equal(next.units[0].initiative, 7);
    assert.equal(next.units[0].range, 2);
    assert.equal(next.units[0].moveRange, 3);
  });

  it('частичная мана считается отсутствующей и пересоздаётся', () => {
    const battle = p1VsGoblin();
    battle.mana = { p1: 5 };
    const next = normalizeBattle(battle);
    assert.deepEqual(next.mana, { p1: 9, p2: 9 });
    assert.notEqual(next, battle);
  });

  it('валидная мана сохраняется, если чинить нужно только юнитов', () => {
    const battle = oldBattle();
    battle.mana = { p1: 5, p2: 7 };
    const next = normalizeBattle(battle);
    assert.deepEqual(next.mana, { p1: 5, p2: 7 });
    assert.equal(next.units[0].initiative, 6);
  });

  it('null, undefined и примитивы возвращаются как есть', () => {
    assert.equal(normalizeBattle(null), null);
    assert.equal(normalizeBattle(undefined), undefined);
    assert.equal(normalizeBattle(42), 42);
    assert.equal(normalizeBattle('battle'), 'battle');
  });

  it('бой без units не падает: дозаполняется только мана', () => {
    const next = normalizeBattle({ attackerId: 'p1' });
    assert.deepEqual(next, { attackerId: 'p1', mana: { p1: 9, p2: 9 } });
  });

  it('applyBattleAction на ненормализованном бою работает и возвращает нормализованный бой', () => {
    const battle = oldBattle();
    const before = snapshot(battle);

    const res = applyBattleAction(battle, 'p1', waitAction('p1_pikeman_0'));
    assert.equal(res.ok, true);
    assert.deepEqual(snapshot(battle), before);
    assert.deepEqual(res.battle.mana, { p1: 9, p2: 9 });
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').initiative, 6);
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').hasActed, true);
    assert.equal(res.battle.currentUnitId, 'neutral_goblin_0');
    assert.equal(res.battle.monsterTileIndex, 36);
  });

  it('старый бой без маны может кастовать: мана появляется из нормализации', () => {
    const battle = oldBattle();
    const res = applyBattleAction(battle, 'p1', {
      type: 'spell',
      unitId: 'p1_pikeman_0',
      spell: 'fireball',
      targetId: 'neutral_goblin_0',
    });
    assert.equal(res.ok, true);
    assert.equal(res.ended, 'attacker_wins');
    assert.deepEqual(res.battle.mana, { p1: 6, p2: 9 });
  });
});


describe('autoPlayNeutral: ИИ нейтралов и actions[]', () => {
  it('null-бой возвращается как есть с пустыми actions', () => {
    assert.deepEqual(autoPlayNeutral(null), { ok: true, battle: null, actions: [] });
  });

  it('ход уже у юнита игрока: бой не меняется, actions пуст', () => {
    const battle = p1VsGoblin();
    const res = autoPlayNeutral(battle);
    assert.equal(res.ok, true);
    assert.equal(res.battle, battle);
    assert.deepEqual(res.actions, []);
    assert.equal(Object.prototype.hasOwnProperty.call(res, 'ended'), false);
  });

  it('бой без юнитов: возвращается без действий (решает вызывающий код)', () => {
    const battle = battleOf([], { currentUnitId: '' });
    const res = autoPlayNeutral(battle);
    assert.equal(res.ok, true);
    assert.equal(res.battle, battle);
    assert.deepEqual(res.actions, []);
  });

  it('гоблин сближается с игроком: BFS-ход на 3 клетки ближе', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 3 } }),
      ],
      { currentUnitId: 'neutral_goblin_0' }
    );

    const res = autoPlayNeutral(battle);
    assert.equal(res.ok, true);
    assert.equal(res.actions.length, 1);
    assert.deepEqual(res.actions[0], { type: 'move', unitId: 'neutral_goblin_0', to: { x: 4, y: 3 } });
    assert.equal(res.battle.units.find((u) => u.id === 'neutral_goblin_0').pos.x, 4);
    assert.deepEqual(res.battle.units.find((u) => u.id === 'neutral_goblin_0').pos, { x: 4, y: 3 });
    // ход вернулся игроку, раунд следующий (гоблин был последним в очереди)
    assert.equal(res.battle.currentUnitId, 'p1_pikeman_0');
    assert.equal(res.battle.round, 2);
    assert.equal(Object.prototype.hasOwnProperty.call(res, 'ended'), false);
  });

  it('стрелок стреляет, не подходя, если враг в радиусе range 3', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 4, y: 3 } }),
        mkUnit({ id: 'neutral_archer_0', owner: 'neutral', type: 'archer', count: 3, pos: { x: 7, y: 3 } }),
      ],
      { currentUnitId: 'neutral_archer_0' }
    );

    const res = autoPlayNeutral(battle);
    assert.equal(res.ok, true);
    assert.deepEqual(res.actions, [
      { type: 'attack', unitId: 'neutral_archer_0', targetId: 'p1_pikeman_0' },
    ]);
    // стрелок 3: 3 × damage 5 × attack 6 = 90; пикинёр: defense 5 × hp 5 = 25 → floor(90 / 25) = 3 → 10 − 3 = 7
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').count, 7);
    assert.deepEqual(res.battle.units.find((u) => u.id === 'neutral_archer_0').pos, { x: 7, y: 3 });
    assert.equal(res.battle.currentUnitId, 'p1_pikeman_0');
  });

  it('стрелок сближается, если враг дальше range', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'neutral_archer_0', owner: 'neutral', type: 'archer', count: 3, pos: { x: 7, y: 3 } }),
      ],
      { currentUnitId: 'neutral_archer_0' }
    );

    const res = autoPlayNeutral(battle);
    assert.equal(res.ok, true);
    assert.deepEqual(res.actions, [
      { type: 'move', unitId: 'neutral_archer_0', to: { x: 4, y: 3 } },
    ]);
    assert.deepEqual(res.battle.units.find((u) => u.id === 'neutral_archer_0').pos, { x: 4, y: 3 });
    assert.equal(res.battle.currentUnitId, 'p1_pikeman_0');
  });
});


describe('авто-игра нейтралов: выбор цели и BFS', () => {
  it('выбор цели: сначала добиваемые (count <= ожидаемый урон)', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 2, y: 3 } }),
        mkUnit({ id: 'p1_archer_1', owner: 'p1', type: 'archer', count: 2, pos: { x: 4, y: 3 } }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 3, y: 3 } }),
      ],
      { currentUnitId: 'neutral_goblin_0' }
    );

    const res = autoPlayNeutral(battle);
    assert.equal(res.ok, true);
    assert.deepEqual(res.actions, [
      { type: 'attack', unitId: 'neutral_goblin_0', targetId: 'p1_archer_1' },
    ]);
    // стрелок (count 2) погиб, пикинёр не тронут
    assert.deepEqual(res.battle.units.map((u) => u.id).sort(), ['neutral_goblin_0', 'p1_pikeman_0']);
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').count, 10);
  });

  it('выбор цели: из недобиваемых — меньший count', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 2, y: 3 } }),
        mkUnit({ id: 'p1_pikeman_1', owner: 'p1', type: 'pikeman', count: 5, pos: { x: 4, y: 3 } }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 3, y: 3 } }),
      ],
      { currentUnitId: 'neutral_goblin_0' }
    );

    const res = autoPlayNeutral(battle);
    assert.equal(res.ok, true);
    assert.equal(res.actions[0].type, 'attack');
    assert.equal(res.actions[0].targetId, 'p1_pikeman_1');
    // гоблин 3: 3 × damage 3 × attack 4 = 36; пикинёр: defense 5 × hp 5 = 25 → floor(36 / 25) = 1 → 5 − 1 = 4
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_1').count, 4);
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').count, 10);
    // ступень G2: пикинёр 4 выжил в ближнем бою и отвечает — гоблин погибает
    // (4 × 5 × 5 = 100; гоблин: 2 × 3 = 6 → floor(100 / 6) = 16 ≥ 3)
    assert.deepEqual(
      res.battle.units.map((u) => u.id).sort(),
      ['p1_pikeman_0', 'p1_pikeman_1']
    );
  });

  it('выбор цели: при равном count — ближайший', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 6, y: 3 } }),
        mkUnit({ id: 'p1_pikeman_1', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 4, y: 3 } }),
        mkUnit({ id: 'neutral_archer_0', owner: 'neutral', type: 'archer', count: 3, pos: { x: 3, y: 3 } }),
      ],
      { currentUnitId: 'neutral_archer_0' }
    );

    const res = autoPlayNeutral(battle);
    assert.equal(res.ok, true);
    assert.equal(res.actions[0].type, 'attack');
    assert.equal(res.actions[0].targetId, 'p1_pikeman_1');
    // ступень G2: стрелок вплотную к p1_pikeman_1 заблокирован в ближнем бою —
    // бьёт только его и вполсилы: floor(3 × 5 × 6 / 25) = 3 → floor(3 / 2) = 1 → 10 − 1 = 9;
    // выживший пикинёр отвечает: floor(9 × 5 × 5 / (3 × 4)) = 18 ≥ 3 → стрелок погибает
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_1').count, 9);
    assert.deepEqual(res.battle.units.map((u) => u.id).sort(), ['p1_pikeman_0', 'p1_pikeman_1']);
  });

  it('выбор цели: при равных count и дистанции — меньший id', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_1', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 2, y: 0 } }),
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 1, y: 1 } }),
        mkUnit({ id: 'neutral_archer_0', owner: 'neutral', type: 'archer', count: 3, pos: { x: 0, y: 0 } }),
      ],
      { currentUnitId: 'neutral_archer_0' }
    );

    const res = autoPlayNeutral(battle);
    assert.equal(res.ok, true);
    assert.equal(res.actions[0].type, 'attack');
    assert.equal(res.actions[0].targetId, 'p1_pikeman_0');
  });

  it('BFS обходит занятую клетку: союзник на пути не даёт пройти напрямую', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 3, y: 3 } }),
        mkUnit({ id: 'neutral_goblin_1', owner: 'neutral', type: 'goblin', count: 1, pos: { x: 2, y: 3 } }),
      ],
      { currentUnitId: 'neutral_goblin_0' }
    );

    const res = autoPlayNeutral(battle);
    assert.equal(res.ok, true);
    // напрямую через (2,3) путь закрыт → обход: (3,3) → (3,2) → (2,2) → (1,2)
    assert.deepEqual(res.actions[0], { type: 'move', unitId: 'neutral_goblin_0', to: { x: 1, y: 2 } });
    assert.equal(res.battle.currentUnitId, 'p1_pikeman_0');
  });
});


describe('авто-игра нейтралов: wait, несколько действий, ended', () => {
  it('wait при блокировке: приблизиться некуда, враг вне радиуса', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 2, y: 0 } }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 0, y: 0 } }),
        mkUnit({ id: 'neutral_goblin_1', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 1, y: 0 } }),
      ],
      { grid: { width: 3, height: 1 }, currentUnitId: 'neutral_goblin_0' }
    );

    const res = autoPlayNeutral(battle);
    assert.equal(res.ok, true);
    assert.deepEqual(res.actions, [
      { type: 'wait', unitId: 'neutral_goblin_0' },
      { type: 'attack', unitId: 'neutral_goblin_1', targetId: 'p1_pikeman_0' },
    ]);
    // гоблин 3: 3 × damage 3 × attack 4 = 36; пикинёр: defense 5 × hp 5 = 25 → floor(36 / 25) = 1 → 10 − 1 = 9
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').count, 9);
    // ступень G2: пикинёр 9 выжил в ближнем бою и отвечает — гоблин_1 погибает
    // (9 × 5 × 5 = 225; гоблин: 2 × 3 = 6 → floor(225 / 6) = 37 ≥ 3).
    // Погибший гоблин_1 был последним в очереди раунда, но advanceTurn не нашёл его в очереди →
    // ход переходит к первому в очереди (пикинёр), раунд остаётся 1.
    assert.deepEqual(res.battle.units.map((u) => u.id), ['p1_pikeman_0', 'neutral_goblin_0']);
    assert.equal(res.battle.currentUnitId, 'p1_pikeman_0');
    assert.equal(res.battle.round, 1);
  });

  it('несколько действий подряд: move + attack двух нейтралов', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'neutral_archer_0', owner: 'neutral', type: 'archer', count: 3, pos: { x: 7, y: 3 } }),
        mkUnit({ id: 'neutral_archer_1', owner: 'neutral', type: 'archer', count: 3, pos: { x: 3, y: 3 } }),
      ],
      { currentUnitId: 'neutral_archer_0' }
    );

    const res = autoPlayNeutral(battle);
    assert.equal(res.ok, true);
    assert.deepEqual(res.actions, [
      { type: 'move', unitId: 'neutral_archer_0', to: { x: 4, y: 3 } },
      { type: 'attack', unitId: 'neutral_archer_1', targetId: 'p1_pikeman_0' },
    ]);
    assert.deepEqual(res.battle.units.find((u) => u.id === 'neutral_archer_0').pos, { x: 4, y: 3 });
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').count, 7);
    assert.equal(res.battle.currentUnitId, 'p1_pikeman_0');
    assert.equal(Object.prototype.hasOwnProperty.call(res, 'ended'), false);
  });

  it('ended приходит вместе с actions, если нейтралы добили игрока', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 1, pos: { x: 4, y: 3 } }),
        mkUnit({ id: 'neutral_archer_0', owner: 'neutral', type: 'archer', count: 2, pos: { x: 7, y: 3 } }),
      ],
      { currentUnitId: 'neutral_archer_0' }
    );

    const res = autoPlayNeutral(battle);
    assert.equal(res.ok, true);
    assert.equal(res.ended, 'defender_wins');
    assert.deepEqual(res.actions, [
      { type: 'attack', unitId: 'neutral_archer_0', targetId: 'p1_pikeman_0' },
    ]);
    assert.deepEqual(res.battle.units.map((u) => u.id), ['neutral_archer_0']);
    assert.equal(res.battle.round, 2);
    assert.equal(res.battle.currentUnitId, 'neutral_archer_0');
  });
});


