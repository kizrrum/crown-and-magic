// Автотесты ступени E, шаг E5: магия шире.
// Проверяют server/battle.js (SPELLS: fireball + heal, заклинание на своего/врага,
// потолок лечения initialCount, фолбэк normalizeBattle), server/engine.js (мана героя
// на карте: createInitialState, бой стартует с hero.mana, finishBattle возвращает остаток,
// end_turn даёт +2 маны, не выше START_MANA), public/battle_plan.js (heals в diff,
// healMeta, длительность HEAL_ANIM_MS) и статические проверки клиента (кнопки, звук, цвета).

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const battleLogic = require('../server/battle');
const engine = require('../server/engine');

const { applyBattleAction, createBattle, normalizeBattle, SPELLS, START_MANA } = battleLogic;
const { createInitialState, applyAction, finishBattle } = engine;

// public/*.js — ES-модули; на старых Node без require(esm) сьют плана пропускается.
let plan = null;
try {
  plan = require('../public/battle_plan.js');
} catch (err) {
  plan = null;
}

const SKIP_PLAN = plan ? false : 'нужен Node 20.19+/22+ (require ES-модуля public/battle_plan.js)';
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

function snapshot(value) {
  return JSON.parse(JSON.stringify(value));
}

function healAction(unitId, targetId) {
  return { type: 'spell', unitId, spell: 'heal', targetId };
}

// p1 (пикинёр 10, старт 10) против нейтрального гоблина 5; ход у p1.
function p1VsGoblin() {
  return battleOf([
    mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
    mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
  ]);
}

describe('E5: заклинания героя (SPELLS, server/battle.js)', () => {
  it('в таблице базовые заклинания fireball (3 маны, 3 урона, враг) и heal (2 маны, +2, свой стек); M3 добавляет lightning и haste', () => {
    assert.deepEqual(Object.keys(SPELLS).sort(), ['fireball', 'haste', 'heal', 'lightning']);
    assert.deepEqual(SPELLS.fireball, { cost: 3, damage: 3, target: 'enemy' });
    assert.deepEqual(SPELLS.heal, { cost: 2, heal: 2, target: 'ally' });
    assert.equal(START_MANA, 9);
  });
});


describe('E5: applySpell (heal) — лечение своего стека', () => {
  it('мана 9 → 7, стек 8 → 10 (потолок initialCount 10), ход передан', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 8, initialCount: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);

    const res = applyBattleAction(battle, 'p1', healAction('p1_pikeman_0', 'p1_pikeman_0'));
    assert.equal(res.ok, true);
    assert.equal(Object.prototype.hasOwnProperty.call(res, 'ended'), false);
    assert.deepEqual(res.battle.mana, { p1: 7, p2: 9 });
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').count, 10);
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').hasActed, true);
    // ход ушёл следующему юниту очереди (гоблин), раунд ещё 1
    assert.equal(res.battle.currentUnitId, 'neutral_goblin_0');
    assert.equal(res.battle.round, 1);
  });

  it('потолок initialCount: 9 + 2 → 10, а не 11', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 9, initialCount: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);

    const res = applyBattleAction(battle, 'p1', healAction('p1_pikeman_0', 'p1_pikeman_0'));
    assert.equal(res.ok, true);
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').count, 10);
    assert.deepEqual(res.battle.mana, { p1: 7, p2: 9 });
  });

  it('полный стек: count не меняется и не превышает initialCount, мана списана', () => {
    const battle = p1VsGoblin(); // 10 из 10
    const res = applyBattleAction(battle, 'p1', healAction('p1_pikeman_0', 'p1_pikeman_0'));
    assert.equal(res.ok, true);
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').count, 10);
    assert.deepEqual(res.battle.mana, { p1: 7, p2: 9 });
  });

  it('count больше initialCount (аномалия): лечение не уменьшает стек', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 12, initialCount: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);

    const res = applyBattleAction(battle, 'p1', healAction('p1_pikeman_0', 'p1_pikeman_0'));
    assert.equal(res.ok, true);
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').count, 12);
  });

  it('heal на врага запрещён: no_target, состояние не меняется', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 8, initialCount: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);
    const before = snapshot(battle);

    assert.deepEqual(applyBattleAction(battle, 'p1', healAction('p1_pikeman_0', 'neutral_goblin_0')), {
      ok: false,
      reason: 'no_target',
    });
    assert.deepEqual(snapshot(battle), before);
  });

  it('fireball по своему стеку — по-прежнему no_target', () => {
    const battle = p1VsGoblin();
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

  it('heal без цели или с несуществующей целью — no_target', () => {
    const battle = p1VsGoblin();
    assert.deepEqual(applyBattleAction(battle, 'p1', healAction('p1_pikeman_0')), {
      ok: false,
      reason: 'no_target',
    });
    assert.deepEqual(applyBattleAction(battle, 'p1', healAction('p1_pikeman_0', 'ghost')), {
      ok: false,
      reason: 'no_target',
    });
  });


  it('не хватает маны на heal (мана 1) — not_enough_mana, мана и стек не меняются', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 8, initialCount: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);
    battle.mana.p1 = 1;

    assert.deepEqual(applyBattleAction(battle, 'p1', healAction('p1_pikeman_0', 'p1_pikeman_0')), {
      ok: false,
      reason: 'not_enough_mana',
    });
    assert.deepEqual(battle.mana, { p1: 1, p2: 9 });
    assert.equal(battle.units[0].count, 8);
  });

  it('мана у каждого игрока своя: p2 лечит свой стек (9 → 7), мана p1 не тратится', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 7, initialCount: 10, pos: { x: 7, y: 3 } }),
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      ],
      { attackerId: 'p2', defenderId: 'p1', currentUnitId: 'p2_pikeman_0' }
    );

    const res = applyBattleAction(battle, 'p2', healAction('p2_pikeman_0', 'p2_pikeman_0'));
    assert.equal(res.ok, true);
    assert.deepEqual(res.battle.mana, { p1: 9, p2: 7 });
    assert.equal(res.battle.units.find((u) => u.id === 'p2_pikeman_0').count, 9);
    assert.equal(res.battle.currentUnitId, 'p1_pikeman_0');
  });

  it('старый бой без initialCount: normalizeBattle ставит кап = текущий count (прироста нет)', () => {
    const old = {
      attackerId: 'p1',
      defenderId: 'neutral',
      grid: { width: 8, height: 6 },
      units: [
        { id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 8, pos: { x: 0, y: 3 }, hasMoved: false, hasActed: false },
        { id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 }, hasMoved: false, hasActed: false },
      ],
      currentUnitId: 'p1_pikeman_0',
      round: 1,
    };

    const normalized = normalizeBattle(old);
    assert.notEqual(normalized, old);
    assert.equal('initialCount' in old.units[0], false); // вход не мутируется
    assert.equal(normalized.units[0].initialCount, 8);
    assert.equal(normalized.units[1].initialCount, 5);
    assert.equal(normalizeBattle(normalized), normalized); // идемпотентность

    const res = applyBattleAction(old, 'p1', healAction('p1_pikeman_0', 'p1_pikeman_0'));
    assert.equal(res.ok, true);
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').count, 8);
    assert.deepEqual(res.battle.mana, { p1: 7, p2: 9 }); // мана из фолбэка START_MANA
  });

  it('входной battle не мутируется лечением, результат — копия', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 8, initialCount: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);
    const before = snapshot(battle);

    const res = applyBattleAction(battle, 'p1', healAction('p1_pikeman_0', 'p1_pikeman_0'));
    assert.equal(res.ok, true);
    assert.deepEqual(snapshot(battle), before);
    assert.notEqual(res.battle, battle);
  });
});

describe('E5: мана героя на карте (hero.mana, server/engine.js)', () => {
  it('createInitialState: у обоих героев mana = START_MANA (9)', () => {
    const state = createInitialState('e5-init');
    assert.equal(state.players[0].hero.mana, 9);
    assert.equal(state.players[1].hero.mana, 9);
  });

  it('бой стартует с hero.mana; старое состояние без hero.mana → фолбэк 9', () => {
    const state = createInitialState('e5-create');
    state.players[0].hero.mana = 5;
    delete state.players[1].hero.mana;

    const battle = createBattle(state, 'p1', 'p2', null);
    assert.deepEqual(battle.mana, { p1: 5, p2: 9 });
  });

  it('бой с монстром: мана берётся из hero.mana, а не из START_MANA', () => {
    const state = createInitialState('e5-monster');
    state.players[0].hero.mana = 3;
    state.players[0].hero.pos = { x: 4, y: 1 };

    const res = applyAction(state, 'p1', { type: 'move_hero', to: { x: 4, y: 2 } });
    assert.equal(res.ok, true);
    assert.equal(res.state.phase, 'battle');
    assert.deepEqual(res.state.battle.mana, { p1: 3, p2: 9 });
  });

  it('победа над нейтралом: остаток маны боя возвращается в hero.mana (9 → 6 после fireball)', () => {
    const state = createInitialState('e5-neutral');
    const started = applyAction(state, 'p1', { type: 'move_hero', to: { x: 4, y: 2 } });
    assert.equal(started.state.phase, 'battle');
    assert.deepEqual(started.state.battle.mana, { p1: 9, p2: 9 });

    // гоблин (4,2) — 3 существа: fireball 3 урона добивает → attacker_wins, мана 9 → 6
    const cast = applyBattleAction(started.state.battle, 'p1', {
      type: 'spell',
      unitId: 'p1_pikeman_0',
      spell: 'fireball',
      targetId: 'neutral_goblin_0',
    });
    assert.equal(cast.ok, true);
    assert.equal(cast.ended, 'attacker_wins');
    assert.deepEqual(cast.battle.mana, { p1: 6, p2: 9 });

    const after = finishBattle(started.state, cast.battle, cast.ended);
    assert.equal(after.phase, 'adventure');
    assert.equal(after.battle, null);
    assert.equal(after.players[0].hero.mana, 6);
    assert.equal(after.players[1].hero.mana, 9);
    // старый state не мутирован
    assert.equal(state.players[0].hero.mana, 9);
  });

  it('PvP (gameOver): мана боя возвращается обоим участникам', () => {
    const state = createInitialState('e5-pvp');
    state.players[1].hero.pos = { x: 2, y: 1 };
    const started = applyAction(state, 'p1', { type: 'move_hero', to: { x: 2, y: 1 } });
    assert.equal(started.state.phase, 'battle');

    // имитируем потраченную ману обоих игроков и гибель стека p1
    const battle = {
      ...started.state.battle,
      mana: { p1: 4, p2: 7 },
      units: started.state.battle.units.filter((u) => u.owner !== 'p1'),
    };
    const over = finishBattle(started.state, battle, 'defender_wins');
    assert.equal(over.phase, 'gameOver');
    assert.equal(over.winnerId, 'p2');
    assert.equal(over.players[0].hero.mana, 4);
    assert.equal(over.players[1].hero.mana, 7);
    assert.deepEqual(over.players[0].hero.army, []);
  });
});


describe('E5: регенерация маны за end_turn (+2, не выше START_MANA)', () => {
  it('таблица: 0 → 2, 3 → 5, 6 → 8, 8 → 9 (потолок), 9 → 9', () => {
    for (const [before, expected] of [
      [0, 2],
      [3, 5],
      [6, 8],
      [8, 9],
      [9, 9],
    ]) {
      const state = createInitialState('e5-regen');
      state.players[0].hero.mana = before;

      const res = applyAction(state, 'p1', { type: 'end_turn' });
      assert.equal(res.ok, true, `мана ${before}`);
      assert.equal(res.state.players[0].hero.mana, expected, `мана ${before}`);
      assert.equal(res.state.currentPlayerId, 'p2');
      // входное состояние не мутировано
      assert.equal(state.players[0].hero.mana, before);
    }
  });

  it('мана соперника при чужом end_turn не меняется', () => {
    const state = createInitialState('e5-regen-other');
    state.players[0].hero.mana = 6;
    state.players[1].hero.mana = 4;

    const res = applyAction(state, 'p1', { type: 'end_turn' });
    assert.equal(res.state.players[0].hero.mana, 8);
    assert.equal(res.state.players[1].hero.mana, 4);
  });

  it('p2 регенерирует ману на своём ходе', () => {
    const state = createInitialState('e5-regen-p2');
    state.currentPlayerId = 'p2';
    state.players[1].hero.mana = 3;

    const res = applyAction(state, 'p2', { type: 'end_turn' });
    assert.equal(res.ok, true);
    assert.equal(res.state.players[1].hero.mana, 5);
    assert.equal(res.state.currentPlayerId, 'p1');
  });

  it('старый снапшот без hero.mana: после end_turn мана = 9 (фолбэк — максимум)', () => {
    const state = createInitialState('e5-regen-fallback');
    delete state.players[0].hero.mana;

    const res = applyAction(state, 'p1', { type: 'end_turn' });
    assert.equal(res.state.players[0].hero.mana, 9);
  });

  it('в фазе боя end_turn отклоняется wrong_phase — мана не растёт', () => {
    const state = createInitialState('e5-regen-battle');
    state.players[0].hero.mana = 6;
    const res = applyAction(state, 'p1', { type: 'end_turn' });
    assert.equal(res.ok, true);
    assert.equal(res.state.players[0].hero.mana, 8);

    // p2 встаёт на гоблина (19,15) → бой; end_turn в бою запрещён
    const inBattle = applyAction(res.state, 'p2', { type: 'move_hero', to: { x: 19, y: 15 } });
    assert.equal(inBattle.state.phase, 'battle');
    assert.deepEqual(applyAction(inBattle.state, 'p1', { type: 'end_turn' }), {
      ok: false,
      reason: 'wrong_phase',
    });
  });

  it('полный цикл: бой → fireball → end_turn: мана 9 → 6 → 8 → 9', () => {
    const state = createInitialState('e5-cycle');
    const started = applyAction(state, 'p1', { type: 'move_hero', to: { x: 4, y: 2 } });
    const cast = applyBattleAction(started.state.battle, 'p1', {
      type: 'spell',
      unitId: 'p1_pikeman_0',
      spell: 'fireball',
      targetId: 'neutral_goblin_0',
    });
    const afterBattle = finishBattle(started.state, cast.battle, cast.ended);
    assert.equal(afterBattle.players[0].hero.mana, 6);

    const end1 = applyAction(afterBattle, 'p1', { type: 'end_turn' });
    assert.equal(end1.state.players[0].hero.mana, 8);

    const end2 = applyAction(end1.state, 'p2', { type: 'end_turn' });
    const end3 = applyAction(end2.state, 'p1', { type: 'end_turn' });
    assert.equal(end3.state.players[0].hero.mana, 9); // 8 + 2 → потолок 9
  });
});


describe('E5: план анимации лечения (public/battle_plan.js)', { skip: SKIP_PLAN }, () => {
  it('diffBattle: count вырос → heals с delta и позицией, hits/moves пусты', () => {
    const prev = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 8, initialCount: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);
    const next = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, initialCount: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);

    const diff = plan.diffBattle(prev, next);
    assert.deepEqual(diff.moves, []);
    assert.deepEqual(diff.hits, []);
    assert.deepEqual(diff.heals, [
      { unitId: 'p1_pikeman_0', owner: 'p1', pos: { x: 0, y: 3 }, delta: 2 },
    ]);
  });

  it('planBattleTransition: hasHeals, healMeta, длительность HEAL_ANIM_MS (≤ 400 мс)', () => {
    const prev = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 8, initialCount: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);
    const next = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, initialCount: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);

    const p = plan.planBattleTransition(prev, next, [healAction('p1_pikeman_0', 'p1_pikeman_0')]);
    assert.equal(p.hasHeals, true);
    assert.equal(p.hasHits, false);
    assert.equal(p.hasMoves, false);
    assert.equal(p.hasRangedFx, false);
    assert.deepEqual(p.projectiles, []);
    assert.deepEqual(p.healMeta.get('p1_pikeman_0'), { actorId: 'p1_pikeman_0', kind: 'heal' });
    assert.equal(plan.battleTransitionDurationMs(p), plan.HEAL_ANIM_MS);
    assert.ok(plan.HEAL_ANIM_MS > 0 && plan.HEAL_ANIM_MS <= plan.FINAL_BLOW_BUDGET_MS);
  });

  it('лечение + чужой выстрел в одном переходе: есть и heals, и hits → длительность = максимум', () => {
    const prev = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 6, initialCount: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_archer_1', owner: 'p1', type: 'archer', count: 10, initialCount: 10, pos: { x: 0, y: 2 } }),
      mkUnit({ id: 'neutral_archer_0', owner: 'neutral', type: 'archer', count: 2, pos: { x: 4, y: 3 } }),
    ]);
    const next = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 8, initialCount: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_archer_1', owner: 'p1', type: 'archer', count: 8, initialCount: 10, pos: { x: 0, y: 2 } }),
      mkUnit({ id: 'neutral_archer_0', owner: 'neutral', type: 'archer', count: 2, pos: { x: 4, y: 3 } }),
    ]);
    const actions = [
      healAction('p1_pikeman_0', 'p1_pikeman_0'),
      { type: 'attack', unitId: 'neutral_archer_0', targetId: 'p1_archer_1' },
    ];

    const p = plan.planBattleTransition(prev, next, actions);
    assert.equal(p.hasHeals, true);
    assert.equal(p.hasHits, true);
    assert.equal(p.hasRangedFx, true);
    assert.equal(p.projectiles.length, 1);
    assert.equal(p.diff.heals.length, 1);
    assert.equal(p.diff.hits.length, 1);
    assert.equal(p.diff.hits[0].targetId, 'p1_archer_1');
    assert.equal(plan.battleTransitionDurationMs(p), Math.max(plan.HEAL_ANIM_MS, plan.RANGED_ANIM_MS));
    assert.ok(plan.battleTransitionDurationMs(p) <= plan.FINAL_BLOW_BUDGET_MS);
  });

  it('лечение на полный стек (count не изменился): diff пуст → быстрый путь BATTLE_MOVE_ANIM_MS', () => {
    const prev = p1VsGoblin();
    const p = plan.planBattleTransition(prev, snapshot(prev), [healAction('p1_pikeman_0', 'p1_pikeman_0')]);
    assert.equal(p.hasHeals, false);
    assert.equal(p.hasHits, false);
    assert.equal(p.hasMoves, false);
    assert.equal(plan.battleTransitionDurationMs(p), plan.BATTLE_MOVE_ANIM_MS);
  });

  it('связка с правилами: heal на сервере даёт ровно тот прирост, что видит клиент', () => {
    const prev = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 7, initialCount: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);
    const action = healAction('p1_pikeman_0', 'p1_pikeman_0');

    const res = applyBattleAction(prev, 'p1', action);
    assert.equal(res.ok, true);
    assert.equal(res.battle.units.find((u) => u.id === 'p1_pikeman_0').count, 9);

    const p = plan.planBattleTransition(prev, res.battle, [action]);
    assert.equal(p.diff.heals[0].delta, 2);
    assert.equal(p.hasHits, false);
    assert.equal(plan.battleTransitionDurationMs(p), plan.HEAL_ANIM_MS);
  });
});


describe('E5: клиент — кнопки заклинаний, мана и лечебный эффект', () => {
  it('index.html: кнопки «Огненный шар (3)» и «Лечение (2)», подпись маны в панели боя', () => {
    const html = readPublic('index.html');
    assert.match(html, /id="spell-btn"[^>]*>Огненный шар \(3\)</);
    assert.match(html, /id="heal-btn"[^>]*>Лечение \(2\)</);
    assert.match(html, /id="battle-mana"/);
    assert.match(html, /id="wait-btn"/);
  });

  it('client.js: таблица SPELL_UI, выбор заклинания, подсветка целей и heal-эффект', () => {
    const client = readPublic('client.js');

    assert.match(client, /const SPELL_UI = \{/, 'есть UI-таблица заклинаний');
    assert.match(client, /fireball: \{ name: '[^']+', cost: 3, target: 'enemy' \}/);
    assert.match(client, /heal: \{ name: '[^']+', cost: 2, target: 'ally' \}/);
    assert.match(client, /function isSpellTarget\(/, 'цель заклинания проверяется по типу');
    assert.match(client, /toggleSpellMode\('heal'\)/, 'кнопка лечения подключена');
    assert.match(client, /toggleSpellMode\('fireball'\)/, 'кнопка файрбола подключена');
    assert.match(client, /spellTargets:/, 'подсветка целей уходит в рендер боя');
    assert.match(client, /playSfx\('heal'\)/, 'звук лечения');
    assert.match(client, /diff\.heals/, 'лечение берётся из diff плана боя');
    assert.match(client, /`\+\$\{heal\.delta\}`/, 'всплывающее «+N» над вылеченным стеком');
    assert.match(client, /hero\.mana/, 'мана героя показывается на карте');
  });

  it('audio.js: рецепт heal; render_battle.js: подсветка своих и чужих целей', () => {
    assert.match(readPublic('audio.js'), /\n  heal: \(\) => \{/);
    const render = readPublic('render_battle.js');
    assert.match(render, /spellTargets/);
    assert.match(render, /spellAlly/);
    assert.match(render, /spellEnemy/);
    assert.match(render, /hoverAlly/);
  });

  it('style.css: стили кнопки лечения и подписи маны', () => {
    const css = readPublic('style.css');
    assert.match(css, /#heal-btn/);
    assert.match(css, /\.battle-mana/);
  });

  it('Math.random не появился в новых визуальных модулях (кроме sessionId в client.js)', () => {
    const CALL = /Math\.random\s*\(/;
    for (const name of ['battle_plan.js', 'render_battle.js', 'audio.js']) {
      assert.equal(CALL.test(readPublic(name)), false, `${name}`);
    }
  });
});

