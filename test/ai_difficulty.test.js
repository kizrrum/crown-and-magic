// Ступень T1: три уровня сложности ИИ (easy / normal / hard).
// Проверки: обратная совместимость (без difficulty — байт-в-байт прежнее поведение 'easy'),
// профили карты (агрессия против монстров, приз сундука, навыки, оценка целей hard)
// и профили боя (приоритет целей, Ускорение, магия по опасному стеку, отход стрелков).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const engine = require('../server/engine');
const battleLogic = require('../server/battle');
const ai = require('../server/ai');
const aiTurn = require('../server/ai_turn');

const ROOT = path.join(__dirname, '..');
const readServer = (name) => fs.readFileSync(path.join(ROOT, 'server', name), 'utf8');

// ---------------------------------------------------------------------------
// Хелперы состояний карты
// ---------------------------------------------------------------------------

// Пустая карта 24×18 (вся трава, без объектов), ход бота p2, без золота и казармы:
// армия pikeman 10 → armyPower = 200 (пороги монстров 100 / 148.1 / 181.8).
function blankState() {
  const state = engine.createInitialState('t1-map');
  state.currentPlayerId = 'p2';
  for (const tile of state.map.tiles) {
    tile.terrain = 'grass';
    tile.object = null;
    tile.owner = null;
    tile.monster = null;
  }
  for (const player of state.players) {
    player.gold = 0;
  }
  const p1 = state.players.find((p) => p.id === 'p1');
  const p2 = state.players.find((p) => p.id === 'p2');
  p2.hasBarracks = false;
  return { state, p1, p2 };
}

function tileAt(state, x, y) {
  return state.map.tiles[y * state.map.width + x];
}

function putTile(state, x, y, object, extra = {}) {
  const tile = tileAt(state, x, y);
  tile.object = object;
  Object.assign(tile, extra);
  return tile;
}

function putMonster(state, x, y, type, count) {
  const tile = putTile(state, x, y, 'monster');
  tile.monster = { type, count };
  return tile;
}

// ---------------------------------------------------------------------------
// Хелперы боёв (реальные бои из battle.createBattle, расставленные вручную)
// ---------------------------------------------------------------------------

function makeBattle({ army, monsters, mana = 0, guild = false, currentUnitId } = {}) {
  const state = engine.createInitialState('t1-battle');
  const p2 = state.players.find((p) => p.id === 'p2');
  p2.hero.army = army;
  const tile =
    monsters.length === 1 ? { monster: monsters[0] } : { monster: { stacks: monsters } };
  const battle = battleLogic.createBattle(state, 'p2', 'neutral', tile);
  battle.mana = { p1: 0, p2: mana };
  if (guild) battle.mageGuild = { p2: true };
  battle.currentUnitId = currentUnitId || battle.units[0].id;
  return battle;
}

function place(battle, id, pos, patch = {}) {
  const unit = battle.units.find((u) => u.id === id);
  assert.ok(unit, `в бою должен быть юнит ${id}`);
  unit.pos = { x: pos.x, y: pos.y };
  Object.assign(unit, patch);
  return unit;
}

function curUnit(battle) {
  return battle.units.find((u) => u.id === battle.currentUnitId);
}

// ===========================================================================
// 1. Профили, константы и чистые хелперы сложности
// ===========================================================================

test('T1: normalizeDifficulty — только normal/hard, всё остальное easy', () => {
  assert.equal(ai.AI_DIFFICULTIES.EASY, 'easy');
  assert.equal(ai.AI_DIFFICULTIES.NORMAL, 'normal');
  assert.equal(ai.AI_DIFFICULTIES.HARD, 'hard');
  assert.equal(ai.AI_DEFAULT_DIFFICULTY, 'easy');

  assert.equal(ai.normalizeDifficulty('easy'), 'easy');
  assert.equal(ai.normalizeDifficulty('normal'), 'normal');
  assert.equal(ai.normalizeDifficulty('hard'), 'hard');
  assert.equal(ai.normalizeDifficulty('HARD'), 'easy');
  assert.equal(ai.normalizeDifficulty('pro'), 'easy');
  assert.equal(ai.normalizeDifficulty(''), 'easy');
  assert.equal(ai.normalizeDifficulty(undefined), 'easy');
  assert.equal(ai.normalizeDifficulty(null), 'easy');
  assert.equal(ai.normalizeDifficulty(42), 'easy');
  assert.equal(ai.normalizeDifficulty({}), 'easy');
  assert.equal(ai.normalizeDifficulty({ difficulty: 'hard' }), 'hard');
  assert.equal(ai.normalizeDifficulty({ difficulty: 'normal' }), 'normal');
  assert.equal(ai.normalizeDifficulty({ difficulty: 'нет такого' }), 'easy');
});

test('T1: константы профилей синхронны с правилами карты и боя', () => {
  assert.deepEqual({ ...ai.AI_MONSTER_AGGRESSION }, { easy: 2, normal: 1.35, hard: 1.1 });
  assert.equal(ai.AI_HARD_SPELL_MIN_MANA, 5);
  assert.equal(ai.AI_HARD_MAX_RETREATS, 2);
  assert.deepEqual([...ai.AI_RANGED_TYPES], ['mage', 'archer']);
  assert.equal(ai.AI_NORMAL_CHEST_HERO_LEVEL_LIMIT, 3);
  assert.equal(ai.AI_NORMAL_CHEST_GOLD_MIN, engine.RECRUIT_PIKEMAN_COST);
  assert.deepEqual([...ai.AI_SKILL_PRIORITY.normal], ['offense', 'logistics']);
  assert.deepEqual([...ai.AI_SKILL_PRIORITY.hard], [
    'offense',
    'logistics',
    'wisdom',
    'leadership',
  ]);
  assert.equal(ai.AI_HARD_DISTANCE_WEIGHT, 3);
  assert.deepEqual({ ...ai.AI_HARD_TARGET_VALUES }, {
    chest: 60,
    mine: 55,
    shrine: 45,
    monster: 30,
    hero: 100,
  });
  assert.equal(ai.AI_CHEST_GOLD_THRESHOLD, 200);
});

test('T1: pickChestReward — easy прежний порог 200, normal/hard берут опыт до 3 уровня', () => {
  const make = (gold, level) => ({ gold, hero: { level } });

  // easy — прежнее правило I2 (золото < 200 → 'gold')
  assert.equal(ai.pickChestReward(make(199, 1)), 'gold');
  assert.equal(ai.pickChestReward(make(199, 1), 'easy'), 'gold');
  assert.equal(ai.pickChestReward(make(200, 1), 'easy'), 'level');

  // normal/hard: золота меньше минимального найма — всё равно копим золото
  assert.equal(ai.pickChestReward(make(49, 1), 'normal'), 'gold');
  assert.equal(ai.pickChestReward(make(49, 1), 'hard'), 'gold');

  // normal/hard: герой младше 3 уровня и золота хватает на найм → опыт
  assert.equal(ai.pickChestReward(make(50, 1), 'normal'), 'level');
  assert.equal(ai.pickChestReward(make(100, 2), 'normal'), 'level');
  assert.equal(ai.pickChestReward(make(100, 2), 'hard'), 'level');
  assert.equal(ai.pickChestReward(make(100, 2)), 'gold');

  // 3-й уровень и выше — прежнее правило (100 < 200 → золото, 250 → опыт)
  assert.equal(ai.pickChestReward(make(100, 3), 'normal'), 'gold');
  assert.equal(ai.pickChestReward(make(250, 3), 'normal'), 'level');
  assert.equal(ai.pickChestReward(make(100, 3), 'hard'), 'gold');
});

test('T1: pickSkillForDifficulty — приоритеты внутри options, easy — первый вариант', () => {
  assert.equal(ai.pickSkillForDifficulty(['logistics', 'wisdom']), 'logistics');
  assert.equal(ai.pickSkillForDifficulty(['logistics', 'wisdom'], 'easy'), 'logistics');
  assert.equal(ai.pickSkillForDifficulty(['logistics', 'wisdom'], 'normal'), 'logistics');
  assert.equal(ai.pickSkillForDifficulty(['wisdom', 'offense'], 'easy'), 'wisdom');
  assert.equal(ai.pickSkillForDifficulty(['wisdom', 'offense'], 'normal'), 'offense');
  assert.equal(ai.pickSkillForDifficulty(['wisdom', 'offense'], 'hard'), 'offense');
  assert.equal(ai.pickSkillForDifficulty(['leadership', 'logistics'], 'normal'), 'logistics');
  assert.equal(ai.pickSkillForDifficulty(['leadership', 'wisdom'], 'hard'), 'wisdom');
  assert.equal(ai.pickSkillForDifficulty(['leadership', 'wisdom'], 'normal'), 'leadership');
  assert.equal(ai.pickSkillForDifficulty([], 'hard'), null);
  assert.equal(ai.pickSkillForDifficulty(undefined, 'hard'), null);
});

// ===========================================================================
// 2. Обратная совместимость: без difficulty — прежнее поведение 'easy'
// ===========================================================================

test('T1: карта без difficulty = easy (мусорные значения тоже)', () => {
  const cases = [
    () => {
      const { state } = blankState();
      state.players[1].gold = 500;
      return state;
    },
    () => {
      const { state } = blankState();
      state.pendingReward = {
        type: 'chest',
        playerId: 'p2',
        tileIndex: 0,
        options: ['gold', 'level'],
        gold: 300,
        levels: 1,
      };
      return state;
    },
    () => {
      const { state, p2 } = blankState();
      p2.gold = 100;
      p2.hero.level = 2;
      state.pendingReward = {
        type: 'level_up',
        playerId: 'p2',
        options: ['wisdom', 'offense'],
        remaining: 1,
      };
      return state;
    },
    () => {
      const { state } = blankState();
      putMonster(state, 19, 15, 'goblin', 12);
      putTile(state, 20, 13, 'mine');
      putTile(state, 18, 12, 'chest');
      return state;
    },
  ];

  for (const makeState of cases) {
    const base = ai.chooseAiAdventureAction(makeState(), 'p2');
    for (const garbage of ['easy', undefined, null, 42, 'pro', {}, { difficulty: null }]) {
      assert.deepEqual(
        ai.chooseAiAdventureAction(makeState(), 'p2', { difficulty: garbage }),
        base
      );
    }
    // options как null тоже не ломает вызов
    assert.deepEqual(ai.chooseAiAdventureAction(makeState(), 'p2', null), base);
  }
});

test('T1: бой без difficulty = easy (chooseAiAction, runAiBattleTurn, runAiBattlePhase)', () => {
  const build = () => {
    const battle = makeBattle({
      army: [{ type: 'pikeman', count: 10 }],
      monsters: [
        { type: 'goblin', count: 3 },
        { type: 'archer', count: 5 },
      ],
    });
    place(battle, 'p2_pikeman_0', { x: 4, y: 3 });
    place(battle, 'neutral_goblin_0', { x: 5, y: 3 });
    place(battle, 'neutral_archer_1', { x: 4, y: 4 });
    return battle;
  };

  const base = ai.chooseAiAction(build(), curUnit(build()));
  for (const garbage of ['easy', undefined, null, 42, 'pro', {}]) {
    assert.deepEqual(ai.chooseAiAction(build(), curUnit(build()), garbage), base);
  }
  assert.deepEqual(ai.chooseAiAction(build(), curUnit(build())), {
    type: 'attack',
    unitId: 'p2_pikeman_0',
    targetId: 'neutral_goblin_0',
  });

  const baseTurn = ai.runAiBattleTurn(build(), 'p2');
  assert.deepEqual(ai.runAiBattleTurn(build(), 'p2', { difficulty: 'easy' }), baseTurn);
  assert.deepEqual(ai.runAiBattleTurn(build(), 'p2', { difficulty: 'pro' }), baseTurn);
  assert.deepEqual(ai.runAiBattleTurn(build(), 'p2', {}), baseTurn);
  assert.deepEqual(ai.runAiBattleTurn(build(), 'p2', null), baseTurn);

  const basePhase = ai.runAiBattlePhase(build(), 'p2');
  assert.deepEqual(ai.runAiBattlePhase(build(), 'p2', { difficulty: 'easy' }), basePhase);
  assert.deepEqual(ai.runAiBattlePhase(build(), 'p2', { difficulty: 'unknown' }), basePhase);
  assert.deepEqual(ai.runAiBattlePhase(build(), 'p2', null), basePhase);
});

test('T1: runAiAdventureTurn и advanceBotTurn без difficulty = easy', () => {
  const build = () => {
    const { state } = blankState();
    putMonster(state, 19, 15, 'goblin', 15);
    return state;
  };

  const baseTurn = ai.runAiAdventureTurn(build(), 'p2');
  assert.deepEqual(ai.runAiAdventureTurn(build(), 'p2', {}), baseTurn);
  assert.deepEqual(ai.runAiAdventureTurn(build(), 'p2', { difficulty: 'easy' }), baseTurn);
  assert.deepEqual(ai.runAiAdventureTurn(build(), 'p2', { difficulty: 'нет' }), baseTurn);

  const baseBot = aiTurn.advanceBotTurn(build(), 'p2');
  assert.deepEqual(aiTurn.advanceBotTurn(build(), 'p2', {}), baseBot);
  assert.deepEqual(aiTurn.advanceBotTurn(build(), 'p2', { difficulty: 'easy' }), baseBot);
  assert.deepEqual(aiTurn.advanceBotTurn(build(), 'p2', { difficulty: 0 }), baseBot);
});

// ===========================================================================
// 3. Карта: агрессия против монстров (порог = множитель × monsterPower)
// ===========================================================================

test('T1: карта — порог монстров 2 / 1.35 / 1.1 (armyPower 200)', () => {
  const monsterTile = { x: 19, y: 15 };
  const makeState = (count) => {
    const { state } = blankState();
    putMonster(state, monsterTile.x, monsterTile.y, 'goblin', count);
    return state;
  };
  const attacksMonster = (count, options) => {
    const action = ai.chooseAiAdventureAction(makeState(count), 'p2', options);
    return (
      action.type === 'move_hero' &&
      action.to.x === monsterTile.x &&
      action.to.y === monsterTile.y
    );
  };

  // goblin 8 → monsterPower 96: 2 × 96 = 192 <= 200 — идут все профили
  assert.equal(attacksMonster(8), true);
  assert.equal(attacksMonster(8, { difficulty: 'easy' }), true);
  assert.equal(attacksMonster(8, { difficulty: 'normal' }), true);
  assert.equal(attacksMonster(8, { difficulty: 'hard' }), true);

  // goblin 12 → monsterPower 144: easy 288 > 200, normal 194.4 <= 200, hard 158.4 <= 200
  assert.equal(attacksMonster(12, { difficulty: 'easy' }), false);
  assert.equal(attacksMonster(12, { difficulty: 'normal' }), true);
  assert.equal(attacksMonster(12, { difficulty: 'hard' }), true);

  // goblin 15 → monsterPower 180: easy 360, normal 243 > 200, hard 198 <= 200
  assert.equal(attacksMonster(15, { difficulty: 'easy' }), false);
  assert.equal(attacksMonster(15, { difficulty: 'normal' }), false);
  assert.equal(attacksMonster(15, { difficulty: 'hard' }), true);
});

// ===========================================================================
// 4. Карта: приз сундука и выбор навыка при level_up
// ===========================================================================

test('T1: карта — приз сундука по профилю', () => {
  const makeState = (gold, level) => {
    const { state, p2 } = blankState();
    p2.gold = gold;
    p2.hero.level = level;
    state.pendingReward = {
      type: 'chest',
      playerId: 'p2',
      tileIndex: 0,
      options: ['gold', 'level'],
      gold: 300,
      levels: 1,
    };
    return state;
  };
  const reward = (gold, level, options) =>
    ai.chooseAiAdventureAction(makeState(gold, level), 'p2', options);

  // мало золота (меньше минимального найма) — золото у всех
  assert.deepEqual(reward(49, 1), { type: 'choose_chest_reward', reward: 'gold' });
  assert.deepEqual(reward(49, 1, { difficulty: 'normal' }), {
    type: 'choose_chest_reward',
    reward: 'gold',
  });
  assert.deepEqual(reward(49, 1, { difficulty: 'hard' }), {
    type: 'choose_chest_reward',
    reward: 'gold',
  });

  // 100 золота, 2 уровень: easy копит золото, normal/hard берут опыт
  assert.deepEqual(reward(100, 2), { type: 'choose_chest_reward', reward: 'gold' });
  assert.deepEqual(reward(100, 2, { difficulty: 'normal' }), {
    type: 'choose_chest_reward',
    reward: 'level',
  });
  assert.deepEqual(reward(100, 2, { difficulty: 'hard' }), {
    type: 'choose_chest_reward',
    reward: 'level',
  });

  // 3 уровень: все по прежнему правилу (100 < 200 → золото)
  assert.deepEqual(reward(100, 3, { difficulty: 'normal' }), {
    type: 'choose_chest_reward',
    reward: 'gold',
  });
  assert.deepEqual(reward(100, 3, { difficulty: 'hard' }), {
    type: 'choose_chest_reward',
    reward: 'gold',
  });
});

test('T1: карта — навык level_up по профилю (всегда из options)', () => {
  const makeState = (options) => {
    const { state } = blankState();
    state.pendingReward = { type: 'level_up', playerId: 'p2', options, remaining: 1 };
    return state;
  };
  const pick = (options, difficulty) => {
    const state = makeState(options);
    const action = ai.chooseAiAdventureAction(state, 'p2', difficulty ? { difficulty } : {});
    assert.equal(action.type, 'choose_skill');
    assert.ok(options.includes(action.skill), 'навык обязан быть из options');
    return action.skill;
  };

  assert.equal(pick(['logistics', 'wisdom']), 'logistics');
  assert.equal(pick(['logistics', 'wisdom'], 'normal'), 'logistics');
  assert.equal(pick(['logistics', 'wisdom'], 'hard'), 'logistics');
  assert.equal(pick(['wisdom', 'offense']), 'wisdom');
  assert.equal(pick(['wisdom', 'offense'], 'normal'), 'offense');
  assert.equal(pick(['wisdom', 'offense'], 'hard'), 'offense');
  assert.equal(pick(['leadership', 'logistics'], 'normal'), 'logistics');
  assert.equal(pick(['leadership', 'wisdom'], 'hard'), 'wisdom');
  assert.equal(pick(['leadership', 'wisdom'], 'normal'), 'leadership');
});

// ===========================================================================
// 5. Карта: оценка целей hard (выгода/близость, герой после зачистки своей половины)
// ===========================================================================

test('T1: карта — hard оценивает близость (шахта рядом важнее далёкого сундука)', () => {
  const makeState = () => {
    const { state } = blankState();
    putTile(state, 20, 13, 'mine');
    putTile(state, 18, 12, 'chest');
    return state;
  };

  const hard = ai.chooseAiAdventureAction(makeState(), 'p2', { difficulty: 'hard' });
  assert.equal(hard.type, 'move_hero');
  // шахта (20,13): 55 − 3×5 = 40 > сундук (18,12): 60 − 3×8 = 36, дистанция 5 = бюджет хода
  assert.deepEqual(hard.to, { x: 20, y: 13 });

  // easy и normal по-прежнему идут по классам: сундук первым
  const easy = ai.chooseAiAdventureAction(makeState(), 'p2');
  const normal = ai.chooseAiAdventureAction(makeState(), 'p2', { difficulty: 'normal' });
  assert.equal(easy.type, 'move_hero');
  assert.notDeepEqual(easy.to, hard.to);
  assert.deepEqual(normal, easy);
});

test('T1: карта — hard берёт близкое святилище раньше далёкого сундука', () => {
  const makeState = () => {
    const { state } = blankState();
    putTile(state, 21, 16, 'shrine');
    putTile(state, 18, 12, 'chest');
    return state;
  };

  const hard = ai.chooseAiAdventureAction(makeState(), 'p2', { difficulty: 'hard' });
  // святилище (21,16): 45 − 3×1 = 42 > сундук (18,12): 60 − 3×8 = 36
  assert.deepEqual(hard.to, { x: 21, y: 16 });

  const easy = ai.chooseAiAdventureAction(makeState(), 'p2');
  assert.notDeepEqual(easy.to, hard.to);
});

test('T1: карта — hard идёт на героя игрока только после зачистки своей половины', () => {
  const withFarChest = () => {
    const { state } = blankState();
    putTile(state, 5, 16, 'chest'); // чужая половина (x < 12), маршрут влево — не как к герою p1
    return state;
  };
  const withOwnChest = () => {
    const { state } = blankState();
    putTile(state, 13, 12, 'chest'); // своя половина (x >= 12)
    return state;
  };
  const empty = () => blankState().state;

  const hard = (state) => ai.chooseAiAdventureAction(state, 'p2', { difficulty: 'hard' });
  const easy = (state) => ai.chooseAiAdventureAction(state, 'p2');

  // своя половина пуста → герой p1 становится целью (тот же маршрут, что и на пустой карте)
  assert.deepEqual(hard(withFarChest()), hard(empty()));
  assert.notDeepEqual(easy(withFarChest()).to, hard(withFarChest()).to);

  // на своей половине ещё есть сундук → герой не цель, hard идёт к сундуку (как easy)
  assert.deepEqual(hard(withOwnChest()), easy(withOwnChest()));
  assert.notDeepEqual(hard(withOwnChest()).to, hard(empty()).to);
});

// ===========================================================================
// 6. Бой: профили normal и hard
// ===========================================================================

test('T1: бой — normal бьёт дальнобойных и магических врагов первыми', () => {
  const build = (second) => {
    const battle = makeBattle({
      army: [{ type: 'pikeman', count: 10 }],
      monsters: [{ type: 'goblin', count: 3 }, second],
    });
    place(battle, 'p2_pikeman_0', { x: 4, y: 3 });
    place(battle, 'neutral_goblin_0', { x: 5, y: 3 });
    place(battle, `neutral_${second.type}_1`, { x: 4, y: 4 });
    return battle;
  };
  const action = (second, difficulty) => {
    const battle = build(second);
    return ai.chooseAiAction(battle, curUnit(battle), difficulty);
  };

  // стрелок врага
  assert.deepEqual(action({ type: 'archer', count: 5 }), {
    type: 'attack',
    unitId: 'p2_pikeman_0',
    targetId: 'neutral_goblin_0',
  });
  assert.deepEqual(action({ type: 'archer', count: 5 }, 'normal'), {
    type: 'attack',
    unitId: 'p2_pikeman_0',
    targetId: 'neutral_archer_1',
  });

  // маг врага
  assert.deepEqual(action({ type: 'mage', count: 4 }), {
    type: 'attack',
    unitId: 'p2_pikeman_0',
    targetId: 'neutral_goblin_0',
  });
  assert.deepEqual(action({ type: 'mage', count: 4 }, 'normal'), {
    type: 'attack',
    unitId: 'p2_pikeman_0',
    targetId: 'neutral_mage_1',
  });
});

test('T1: бой — normal кастит Ускорение на сильный ближний стек', () => {
  const build = () =>
    makeBattle({
      army: [
        { type: 'archer', count: 2 },
        { type: 'pikeman', count: 2 },
        { type: 'cavalry', count: 3 },
      ],
      monsters: [{ type: 'goblin', count: 10 }],
      mana: 2,
      guild: true,
      currentUnitId: 'p2_archer_0',
    });

  const easyBattle = build();
  assert.deepEqual(ai.chooseAiAction(easyBattle, curUnit(easyBattle)), {
    type: 'spell',
    unitId: 'p2_archer_0',
    spell: 'haste',
    targetId: 'p2_pikeman_1',
  });

  const normalBattle = build();
  assert.deepEqual(ai.chooseAiAction(normalBattle, curUnit(normalBattle), 'normal'), {
    type: 'spell',
    unitId: 'p2_archer_0',
    spell: 'haste',
    targetId: 'p2_cavalry_2',
  });
});

test('T1: бой — hard бьёт без ответа, а ответный удар снимает слабым стеком', () => {
  const build = (currentUnitId) => {
    const battle = makeBattle({
      army: [
        { type: 'pikeman', count: 6 },
        { type: 'pikeman', count: 2 },
      ],
      monsters: [
        { type: 'goblin', count: 30 },
        { type: 'archer', count: 40 },
      ],
      currentUnitId,
    });
    const strongPos = currentUnitId === 'p2_pikeman_0' ? { x: 3, y: 3 } : { x: 0, y: 0 };
    const weakPos = currentUnitId === 'p2_pikeman_1' ? { x: 3, y: 3 } : { x: 0, y: 1 };
    place(battle, 'p2_pikeman_0', strongPos);
    place(battle, 'p2_pikeman_1', weakPos);
    place(battle, 'neutral_goblin_0', { x: 4, y: 3 }); // «свежий» ближний враг (ответит)
    place(battle, 'neutral_archer_1', { x: 3, y: 4 }, { retaliated: true }); // уже ответил
    return battle;
  };
  const action = (currentUnitId, difficulty) => {
    const battle = build(currentUnitId);
    return ai.chooseAiAction(battle, curUnit(battle), difficulty);
  };

  // сильный стек бота: hard выбирает безопасный удар по уже ответившему стрелку
  assert.deepEqual(action('p2_pikeman_0', 'hard'), {
    type: 'attack',
    unitId: 'p2_pikeman_0',
    targetId: 'neutral_archer_1',
  });
  // easy бьёт просто меньший стек (гоблины 30)
  assert.deepEqual(action('p2_pikeman_0'), {
    type: 'attack',
    unitId: 'p2_pikeman_0',
    targetId: 'neutral_goblin_0',
  });
  // слабейший не ходивший стек бота сам снимает ответный удар «свежего» врага
  assert.deepEqual(action('p2_pikeman_1', 'hard'), {
    type: 'attack',
    unitId: 'p2_pikeman_1',
    targetId: 'neutral_goblin_0',
  });
});

test('T1: бой — hard бьёт магией по самому опасному стеку при мане >= 5', () => {
  const build = (options = {}) =>
    makeBattle({
      army: [{ type: 'pikeman', count: 2 }],
      monsters: [
        { type: 'goblin', count: 30 },
        { type: 'archer', count: 5 },
      ],
      ...options,
    });
  const action = (options, difficulty) => {
    const battle = build(options);
    return ai.chooseAiAction(battle, curUnit(battle), difficulty);
  };

  // без гильдии, мана 5: fireball по гоблинам 30, хотя стек не умирает (30 → 27)
  assert.deepEqual(action({ mana: 5 }, 'hard'), {
    type: 'spell',
    unitId: 'p2_pikeman_0',
    spell: 'fireball',
    targetId: 'neutral_goblin_0',
  });
  // с гильдией — lightning по нему же
  assert.deepEqual(action({ mana: 5, guild: true }, 'hard'), {
    type: 'spell',
    unitId: 'p2_pikeman_0',
    spell: 'lightning',
    targetId: 'neutral_goblin_0',
  });
  // мана 4 без гильдии: порог 5 не достигнут, добивать некого — заклинаний нет
  assert.notEqual(action({ mana: 4 }, 'hard').type, 'spell');
  // easy при мане 5 по неубиваемому стеку тоже не кастует (прежняя логика)
  assert.notEqual(action({ mana: 5 }).type, 'spell');
});

test('T1: бой — hard отводит заблокированного стрелка на безопасную клетку', () => {
  const build = (patch = {}) => {
    const battle = makeBattle({
      army: [{ type: 'archer', count: 3 }],
      monsters: [{ type: 'goblin', count: 5 }],
    });
    place(battle, 'p2_archer_0', { x: 3, y: 3 });
    place(battle, 'neutral_goblin_0', { x: 4, y: 3 }, patch);
    return battle;
  };
  const action = (patch, difficulty) => {
    const battle = build(patch);
    return ai.chooseAiAction(battle, curUnit(battle), difficulty);
  };

  // гоблин (moveRange 3): безопасные клетки на дистанции 4 — лучшая (0,3) за 3 шага
  assert.deepEqual(action(undefined, 'hard'), {
    type: 'move',
    unitId: 'p2_archer_0',
    to: { x: 0, y: 3 },
  });
  // easy остаётся бить вплотную вполсилы
  assert.equal(action(undefined).type, 'attack');
  // оторваться нельзя (враг дотягивается ходом на 5) — hard бьёт вплотную
  assert.equal(action({ moveRange: 5 }, 'hard').type, 'attack');
});

test('T1: бой — hard не отходит, если все клетки заняты врагами', () => {
  const battle = makeBattle({
    army: [{ type: 'archer', count: 3 }],
    monsters: [
      { type: 'goblin', count: 2 },
      { type: 'goblin', count: 2 },
      { type: 'goblin', count: 2 },
      { type: 'goblin', count: 2 },
    ],
  });
  place(battle, 'p2_archer_0', { x: 3, y: 3 });
  place(battle, 'neutral_goblin_0', { x: 2, y: 3 });
  place(battle, 'neutral_goblin_1', { x: 4, y: 3 });
  place(battle, 'neutral_goblin_2', { x: 3, y: 2 });
  place(battle, 'neutral_goblin_3', { x: 3, y: 4 });

  const action = ai.chooseAiAction(battle, curUnit(battle), 'hard');
  assert.equal(action.type, 'attack');
});

// ===========================================================================
// 7. Проброс difficulty через runAiBattleTurn / runAiBattlePhase / runAiAdventureTurn /
//    advanceBotTurn + статика модулей
// ===========================================================================

test('T1: difficulty доходит до боя (runAiBattleTurn, runAiBattlePhase)', () => {
  const build = () => {
    const battle = makeBattle({
      army: [{ type: 'archer', count: 3 }],
      monsters: [{ type: 'goblin', count: 5 }],
    });
    place(battle, 'p2_archer_0', { x: 3, y: 3 });
    place(battle, 'neutral_goblin_0', { x: 4, y: 3 });
    return battle;
  };

  const hardTurn = ai.runAiBattleTurn(build(), 'p2', { difficulty: 'hard' });
  assert.equal(hardTurn.ok, true, hardTurn.reason);
  assert.equal(hardTurn.actions[0].type, 'move');
  const easyTurn = ai.runAiBattleTurn(build(), 'p2', { difficulty: 'easy' });
  assert.equal(easyTurn.ok, true, easyTurn.reason);
  assert.equal(easyTurn.actions[0].type, 'attack');

  const hardPhase = ai.runAiBattlePhase(build(), 'p2', { difficulty: 'hard' });
  assert.equal(hardPhase.ok, true, hardPhase.reason);
  assert.equal(hardPhase.actions[0].type, 'move');
  const easyPhase = ai.runAiBattlePhase(build(), 'p2', { difficulty: 'easy' });
  assert.equal(easyPhase.ok, true, easyPhase.reason);
  assert.equal(easyPhase.actions[0].type, 'attack');
});

test('T1: difficulty доходит до карты (runAiAdventureTurn, advanceBotTurn)', () => {
  const mapState = () => {
    const { state } = blankState();
    putMonster(state, 19, 15, 'goblin', 15); // monsterPower 180: бьёт только hard (1.1)
    return state;
  };

  const hardAdventure = ai.runAiAdventureTurn(mapState(), 'p2', { difficulty: 'hard' });
  assert.equal(hardAdventure.ok, true, hardAdventure.reason);
  assert.equal(hardAdventure.state.phase, 'battle');
  const easyAdventure = ai.runAiAdventureTurn(mapState(), 'p2', { difficulty: 'easy' });
  assert.equal(easyAdventure.ok, true, easyAdventure.reason);
  assert.equal(easyAdventure.state.phase, 'adventure');

  const hardBot = aiTurn.advanceBotTurn(mapState(), 'p2', { difficulty: 'hard' });
  assert.equal(hardBot.ok, true, hardBot.reason);
  assert.equal(hardBot.events[0].type, 'state_update');
  assert.equal(hardBot.events[0].state.phase, 'battle');
  const easyBot = aiTurn.advanceBotTurn(mapState(), 'p2', { difficulty: 'easy' });
  assert.equal(easyBot.ok, true, easyBot.reason);
  assert.equal(easyBot.events[0].state.phase, 'adventure');
});

test('T1: статика — сигнатуры с difficulty/options и аддитивный экспорт reachableCells', () => {
  const aiSrc = readServer('ai.js');
  const turnSrc = readServer('ai_turn.js');
  const battleSrc = readServer('battle.js');

  assert.match(aiSrc, /function normalizeDifficulty\(value\)/);
  assert.match(
    aiSrc,
    /function chooseAiAction\(battle, cur, difficulty = AI_DEFAULT_DIFFICULTY, options = \{\}\)/
  );
  assert.match(aiSrc, /function runAiBattleTurn\(battle, playerId = AI_PLAYER_ID, options = \{\}\)/);
  assert.match(aiSrc, /function runAiBattlePhase\(battle, playerId = AI_PLAYER_ID, options = \{\}\)/);
  assert.match(aiSrc, /function chooseAiAdventureAction\(state, playerId = AI_PLAYER_ID, options = \{\}\)/);
  assert.match(aiSrc, /function runAiAdventureTurn\(state, playerId = AI_PLAYER_ID, options = \{\}\)/);
  assert.match(aiSrc, /reachableCells,/); // импорт из server/battle.js
  assert.match(aiSrc, /AI_DIFFICULTIES/);
  assert.equal(/Math\.random\s*\(/.test(aiSrc), false, 'ИИ остаётся детерминированным');

  assert.match(turnSrc, /ai\.runAiBattlePhase\(state\.battle, playerId, options\)/);
  assert.match(turnSrc, /ai\.runAiAdventureTurn\(state, playerId, options\)/);
  assert.equal(/Math\.random\s*\(/.test(turnSrc), false);

  assert.match(battleSrc, /reachableCells,\s*\n\};/);
});






