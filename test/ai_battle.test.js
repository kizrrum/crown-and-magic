// Автотесты ступени I, шаг I1: боевой ИИ для стороны p2 (server/ai.js).
// Проверяют chooseAiAction (атака, fireball, heal, сближение, defend/wait) и
// runAiBattleTurn (ход бота целиком, ended, чистота входа, фолбэки normalizeBattle),
// а также регресс: тактика нейтралов (chooseNeutralAction/autoPlayNeutral) не изменилась.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const battleLogic = require('../server/battle');
const ai = require('../server/ai');

const { applyBattleAction, autoPlayNeutral, chooseNeutralAction } = battleLogic;
const {
  chooseAiAction,
  runAiBattleTurn,
  AI_PLAYER_ID,
  AI_DEFEND_DISTANCE,
  MAX_AI_STEPS,
} = ai;

// Статы из правил (server/battle.js): таблица UNIT_TYPES — дублируется намеренно.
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
    topHp: stats.hp,
    hasMoved: false,
    hasActed: false,
    retaliated: false,
    defending: false,
  };
}

// Минимальный BattleState: по умолчанию ход у первого юнита p2 (сторона бота).
function battleOf(units, overrides = {}) {
  const first = units.find((u) => u.owner === AI_PLAYER_ID);
  return {
    attackerId: 'p1',
    defenderId: AI_PLAYER_ID,
    grid: { width: 8, height: 6 },
    units,
    currentUnitId: first ? first.id : '',
    round: 1,
    mana: { p1: 9, p2: 9 },
    ...overrides,
  };
}

function snapshot(value) {
  return JSON.parse(JSON.stringify(value));
}

function unitIn(battle, id) {
  return battle.units.find((u) => u.id === id);
}

describe('I1: chooseAiAction — атака и экономия маны', () => {
  it('добиваемый враг в радиусе: обычная атака, fireball не тратится', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_archer_0', owner: 'p2', type: 'archer', count: 10, pos: { x: 5, y: 3 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 2, pos: { x: 6, y: 3 } }),
    ]);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_archer_0'));
    assert.deepEqual(action, { type: 'attack', unitId: 'p2_archer_0', targetId: 'p1_goblin_0' });
  });

  it('fireball по врагу с count 3, когда своя атака не добивает', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 1, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 3, pos: { x: 7, y: 3 } }),
    ]);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.deepEqual(action, {
      type: 'spell',
      unitId: 'p2_pikeman_0',
      spell: 'fireball',
      targetId: 'p1_archer_0',
    });
  });

  it('fireball убивает стек целиком: мана 9 -> 6, мана p1 не тронута', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 1, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 3, pos: { x: 7, y: 3 } }),
    ]);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    const res = applyBattleAction(battle, 'p2', action);
    assert.equal(res.ok, true);
    assert.equal(res.battle.mana.p2, 6);
    assert.equal(res.battle.mana.p1, 9);
    assert.equal(res.battle.units.some((u) => u.owner === 'p1'), false);
  });

  it('fireball не кастуется при мане 2 (нужно 3)', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 1, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 3, pos: { x: 7, y: 3 } }),
      ],
      { mana: { p1: 9, p2: 2 } }
    );
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.equal(action.type, 'move');
  });

  it('fireball не кастуется, когда все враги сильнее 3 существ', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 1, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 4, pos: { x: 7, y: 3 } }),
    ]);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.equal(action.type, 'move');
  });

  it('цель fireball: стек из 3 важнее стека из 1', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 1, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 1, pos: { x: 6, y: 3 } }),
      mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 3, pos: { x: 7, y: 3 } }),
    ]);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.equal(action.spell, 'fireball');
    assert.equal(action.targetId, 'p1_archer_0');
  });

  it('цель fireball при равном count — ближайшая', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_goblin_0', owner: 'p2', type: 'goblin', count: 1, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 3, pos: { x: 1, y: 3 } }),
      mkUnit({ id: 'p1_goblin_1', owner: 'p1', type: 'goblin', count: 3, pos: { x: 4, y: 3 } }),
    ]);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_goblin_0'));
    assert.equal(action.spell, 'fireball');
    assert.equal(action.targetId, 'p1_goblin_0');
  });
});

describe('I1: chooseAiAction — heal', () => {
  it('лечит раненый свой стек: мана 9 -> 7, count 6 -> 8', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 1, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p2_archer_0', owner: 'p2', type: 'archer', count: 6, initialCount: 10, pos: { x: 0, y: 4 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.deepEqual(action, {
      type: 'spell',
      unitId: 'p2_pikeman_0',
      spell: 'heal',
      targetId: 'p2_archer_0',
    });
    const res = applyBattleAction(battle, 'p2', action);
    assert.equal(res.ok, true);
    assert.equal(res.battle.mana.p2, 7);
    assert.equal(unitIn(res.battle, 'p2_archer_0').count, 8);
  });

  it('приоритет heal — самая большая нехватка существ', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 1, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p2_archer_0', owner: 'p2', type: 'archer', count: 8, initialCount: 10, pos: { x: 0, y: 4 } }),
      mkUnit({ id: 'p2_pikeman_1', owner: 'p2', type: 'pikeman', count: 3, initialCount: 8, pos: { x: 0, y: 5 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.equal(action.spell, 'heal');
    assert.equal(action.targetId, 'p2_pikeman_1');
  });

  it('раненый текущий юнит лечит себя', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 2, initialCount: 5, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.deepEqual(action, {
      type: 'spell',
      unitId: 'p2_pikeman_0',
      spell: 'heal',
      targetId: 'p2_pikeman_0',
    });
  });

  it('полные стеки не лечатся: бот идёт вперёд', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 5, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.deepEqual(action, { type: 'move', unitId: 'p2_pikeman_0', to: { x: 3, y: 3 } });
  });

  it('heal не кастуется при мане 1 (нужно 2)', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 1, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'p2_archer_0', owner: 'p2', type: 'archer', count: 6, initialCount: 10, pos: { x: 0, y: 4 } }),
        mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
      ],
      { mana: { p1: 9, p2: 1 } }
    );
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.equal(action.type, 'move');
  });
});

describe('I1: chooseAiAction — сближение, оборона, пас', () => {
  it('враг вне радиуса: BFS-сближение в пределах moveRange', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 5, pos: { x: 7, y: 3 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 0, y: 3 } }),
    ]);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.deepEqual(action, { type: 'move', unitId: 'p2_pikeman_0', to: { x: 4, y: 3 } });
  });

  it('враг в 1-2 клетках, а атаковать и подойти нельзя: defend вместо wait', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 5, pos: { x: 0, y: 0 } }),
      mkUnit({ id: 'p2_archer_0', owner: 'p2', type: 'archer', count: 5, pos: { x: 1, y: 0 } }),
      mkUnit({ id: 'p2_goblin_0', owner: 'p2', type: 'goblin', count: 5, pos: { x: 0, y: 1 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 2, y: 0 } }),
    ]);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.deepEqual(action, { type: 'defend', unitId: 'p2_pikeman_0' });
  });

  it('враг далеко и идти некуда: wait (не defend)', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 5, pos: { x: 0, y: 0 } }),
      mkUnit({ id: 'p2_archer_0', owner: 'p2', type: 'archer', count: 5, pos: { x: 1, y: 0 } }),
      mkUnit({ id: 'p2_goblin_0', owner: 'p2', type: 'goblin', count: 5, pos: { x: 0, y: 1 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 7, y: 5 } }),
    ]);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.deepEqual(action, { type: 'wait', unitId: 'p2_pikeman_0' });
  });

  it('врагов нет: wait', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 5, pos: { x: 0, y: 3 } }),
    ]);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.deepEqual(action, { type: 'wait', unitId: 'p2_pikeman_0' });
  });

  it('вход не мутируется', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 2, initialCount: 5, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);
    const before = snapshot(battle);
    chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.deepEqual(battle, before);
  });
});

describe('I1: runAiBattleTurn', () => {
  it('константы модуля', () => {
    assert.equal(AI_PLAYER_ID, 'p2');
    assert.equal(MAX_AI_STEPS, 100);
    assert.equal(AI_DEFEND_DISTANCE, 2);
  });

  it('все юниты p2 отходили, ход вернулся к p1, ended нет', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_archer_0', owner: 'p2', type: 'archer', count: 10, pos: { x: 7, y: 3 } }),
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 5, pos: { x: 7, y: 5 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 0, y: 3 } }),
    ]);
    const res = runAiBattleTurn(battle);
    assert.equal(res.ok, true);
    assert.equal(res.actions.length, 2);
    assert.deepEqual(res.actions.map((a) => a.type), ['move', 'move']);
    assert.deepEqual(res.actions.map((a) => a.unitId), ['p2_archer_0', 'p2_pikeman_0']);
    assert.equal(res.battle.currentUnitId, 'p1_goblin_0');
    assert.equal(res.battle.round, 1);
    assert.equal(Object.prototype.hasOwnProperty.call(res, 'ended'), false);
  });

  it('fireball добивает последний стек p1: ended defender_wins и мана списана', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 1, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 3, pos: { x: 7, y: 3 } }),
    ]);
    const res = runAiBattleTurn(battle);
    assert.equal(res.ok, true);
    assert.equal(res.ended, 'defender_wins');
    assert.equal(res.actions.length, 1);
    assert.equal(res.actions[0].type, 'spell');
    assert.equal(res.actions[0].spell, 'fireball');
    assert.equal(res.battle.mana.p2, 6);
    assert.equal(res.battle.units.some((u) => u.owner === 'p1'), false);
  });

  it('ответный удар убивает инициатора бота: ended attacker_wins', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_goblin_0', owner: 'p2', type: 'goblin', count: 1, pos: { x: 7, y: 3 } }),
      mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 20, pos: { x: 6, y: 3 } }),
    ]);
    const res = runAiBattleTurn(battle);
    assert.equal(res.ok, true);
    assert.equal(res.ended, 'attacker_wins');
    assert.equal(res.actions.length, 1);
    assert.equal(res.actions[0].type, 'attack');
    assert.equal(res.battle.units.some((u) => u.owner === 'p2'), false);
  });

  it('ход уже у p1: пустой actions, состояние не меняется', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 5, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
      ],
      { currentUnitId: 'p1_goblin_0' }
    );
    const before = snapshot(battle);
    const res = runAiBattleTurn(battle);
    assert.equal(res.ok, true);
    assert.deepEqual(res.actions, []);
    assert.deepEqual(res.battle, before);
  });

  it('ход у нейтрала: бот не вмешивается (нейтралов играет autoPlayNeutral)', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 5, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
      ],
      { defenderId: 'neutral', currentUnitId: 'neutral_goblin_0' }
    );
    const before = snapshot(battle);
    const res = runAiBattleTurn(battle);
    assert.equal(res.ok, true);
    assert.deepEqual(res.actions, []);
    assert.deepEqual(res.battle, before);
  });

  it('null battle: { ok, battle: null, actions: [] }', () => {
    assert.deepEqual(runAiBattleTurn(null), { ok: true, battle: null, actions: [] });
  });

  it('старый снапшот без topHp/retaliated/defending/mana: normalizeBattle-фолбэки', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 5, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);
    delete battle.mana;
    for (const u of battle.units) {
      delete u.topHp;
      delete u.retaliated;
      delete u.defending;
      delete u.initialCount;
    }
    const res = runAiBattleTurn(battle);
    assert.equal(res.ok, true);
    assert.equal(res.actions.length, 1);
    assert.equal(res.actions[0].type, 'move');
    assert.deepEqual(res.battle.mana, { p1: 9, p2: 9 });
  });

  it('вход не мутируется', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_archer_0', owner: 'p2', type: 'archer', count: 10, pos: { x: 7, y: 3 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 0, y: 3 } }),
    ]);
    const before = snapshot(battle);
    const res = runAiBattleTurn(battle);
    assert.equal(res.actions.length, 1);
    assert.deepEqual(battle, before);
  });

  it('регресс: тактика нейтралов не изменилась (нейтрал не кастует заклинания)', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 3 } }),
      ],
      { defenderId: 'neutral', currentUnitId: 'neutral_goblin_0' }
    );
    const action = chooseNeutralAction(battle, unitIn(battle, 'neutral_goblin_0'));
    assert.equal(action.type, 'move');
    const auto = autoPlayNeutral(battle);
    assert.equal(auto.ok, true);
    assert.equal(auto.actions.length, 1);
    assert.equal(auto.actions[0].type, 'move');
    assert.equal(auto.battle.currentUnitId, 'p2_pikeman_0');
  });
});
