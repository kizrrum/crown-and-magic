// Автотесты ступени I, шаг I2: стратегический ИИ на карте приключений (server/ai.js).
// Проверяют аддитивный экспорт констант из server/engine.js, силу отрядов, chooseAiAdventureAction
// (приз сундука -> казарма -> найм cavalry/mage/archer/pikeman -> BFS-движение к цели класса
// chest -> ничья/чужая mine -> слабый monster -> герой соперника -> end_turn),
// runAiBattlePhase (юниты бота + нейтралы до хода человека или конца боя) и
// runAiAdventureTurn (полный ход бота на карте через engine.applyAction), плюс регресс I1.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const engine = require('../server/engine');
const ai = require('../server/ai');

const { createInitialState, applyAction } = engine;
const {
  chooseAiAdventureAction,
  runAiAdventureTurn,
  runAiBattlePhase,
  unitPower,
  stackPower,
  armyPower,
  monsterPower,
  AI_PLAYER_ID,
  AI_CHEST_GOLD_THRESHOLD,
  AI_RECRUIT_ORDER,
} = ai;

// ---------- хелперы ----------

function snapshot(value) {
  return JSON.parse(JSON.stringify(value));
}

function posAction(x, y) {
  return { type: 'move_hero', to: { x, y } };
}

function mkPlayer(id, opts = {}) {
  const pos = opts.pos || { x: 0, y: 0 };
  const army = opts.army || [{ type: 'pikeman', count: 10 }];
  return {
    id,
    socketId: '',
    color: id === 'p1' ? 'blue' : 'red',
    gold: Number.isInteger(opts.gold) ? opts.gold : 0,
    hero: {
      pos: { x: pos.x, y: pos.y },
      army: army.map((s) => ({ type: s.type, count: s.count })),
      hp: 100,
      mana: Number.isInteger(opts.mana) ? opts.mana : 9,
      movePoints: opts.movePoints === undefined ? 8 : opts.movePoints,
      level: 1,
    },
    townPos: { x: 0, y: 0 },
    hasBarracks: opts.hasBarracks === true,
  };
}

// Кастомная карта width×height: tiles — объект "x,y" → { terrain, object, owner, monster }.
// По умолчанию герой p2 в (0,0), герой p1 — в правом нижнем углу.
function mkState({ width = 8, height = 5, tiles = {}, p2 = {}, p1 = {}, pendingReward = null } = {}) {
  const list = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const extra = tiles[`${x},${y}`] || {};
      list.push({
        x,
        y,
        terrain: extra.terrain || 'grass',
        object: extra.object || null,
        owner: extra.owner || null,
        monster: extra.monster || null,
      });
    }
  }
  return {
    roomId: 'ai-adventure-test',
    phase: 'adventure',
    currentPlayerId: 'p2',
    actionSeq: 0,
    players: [
      mkPlayer('p1', { pos: { x: width - 1, y: height - 1 }, ...p1 }),
      mkPlayer('p2', { pos: { x: 0, y: 0 }, ...p2 }),
    ],
    map: { width, height, tiles: list },
    battle: null,
    pendingReward,
  };
}

describe('I2: константы и экспорт', () => {
  it('server/engine.js экспортирует константы правил карты', () => {
    assert.equal(engine.MOVE_RANGE, 5);
    assert.equal(engine.MAX_MOVE_POINTS, 8);
    assert.equal(engine.BARRACKS_COST, 200);
    assert.equal(engine.RECRUIT_PIKEMAN_COST, 50);
    assert.equal(engine.RECRUIT_ARCHER_COST, 100);
    assert.equal(engine.RECRUIT_CAVALRY_COST, 150);
    assert.equal(engine.RECRUIT_MAGE_COST, 200);
    assert.equal(engine.MINE_INCOME, 100);
  });

  it('старые экспорты engine на месте (правки аддитивные)', () => {
    const keys = [
      'createInitialState',
      'applyAction',
      'finishBattle',
      'PLAYER_COLORS',
      'DEFAULT_PLAYER_COLORS',
      'START_HERO_LEVEL',
      'CHEST_GOLD_REWARD',
      'CHEST_LEVEL_REWARD',
      'CHEST_REWARD_OPTIONS',
    ];
    for (const key of keys) {
      assert.notEqual(engine[key], undefined, `engine.${key}`);
    }
  });

  it('константы AI: сторона бота, порог сундука, порядок найма', () => {
    assert.equal(AI_PLAYER_ID, 'p2');
    assert.equal(AI_CHEST_GOLD_THRESHOLD, 200);
    assert.equal(AI_CHEST_GOLD_THRESHOLD, engine.BARRACKS_COST);
    assert.deepEqual(AI_RECRUIT_ORDER, ['cavalry', 'mage', 'archer', 'pikeman']);
  });

  it('server/ai.js не вызывает Math.random и таймеры (чистый модуль)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'ai.js'), 'utf8');
    assert.equal(/Math\.random\s*\(/.test(src), false, 'без вызовов Math.random()');
    assert.equal(/setTimeout\s*\(|setInterval\s*\(/.test(src), false, 'без таймеров');
  });
});

describe('I2: сила отрядов (unitPower/stackPower/armyPower/monsterPower)', () => {
  it('unitPower: сумма hp/damage/attack/defense из таблицы battle.js', () => {
    assert.equal(unitPower('pikeman'), 20);
    assert.equal(unitPower('archer'), 18);
    assert.equal(unitPower('goblin'), 12);
    assert.equal(unitPower('cavalry'), 25);
    assert.equal(unitPower('mage'), 19);
    assert.equal(unitPower('unknown_type'), 4); // DEFAULT_STATS: 1+1+1+1
  });

  it('stackPower: count × unitPower, мусорные значения → 0', () => {
    assert.equal(stackPower({ type: 'goblin', count: 3 }), 36);
    assert.equal(stackPower({ type: 'cavalry', count: 2 }), 50);
    assert.equal(stackPower({ type: 'goblin', count: 0 }), 0);
    assert.equal(stackPower({ type: 'goblin', count: -1 }), 0);
    assert.equal(stackPower(null), 0);
  });

  it('monsterPower: оба формата охраны тайла', () => {
    assert.equal(monsterPower({ type: 'goblin', count: 3 }), 36);
    assert.equal(
      monsterPower({ stacks: [{ type: 'goblin', count: 5 }, { type: 'archer', count: 2 }] }),
      96
    );
    assert.equal(monsterPower({ stacks: [] }), 0);
    assert.equal(monsterPower(null), 0);
  });

  it('armyPower: стартовая армия p2 (10 пикинёров) = 200, пустая = 0', () => {
    const state = createInitialState('i2-power');
    assert.equal(armyPower(state, 'p2'), 200);
    assert.equal(armyPower(state, 'p1'), 200);
    assert.equal(armyPower(mkState({ p2: { army: [] } }), 'p2'), 0);
  });
});

describe('I2: chooseAiAdventureAction — приз сундука', () => {
  function rewardState(gold, playerId = 'p2') {
    return mkState({
      p2: { gold, pos: { x: 3, y: 2 } },
      p1: { pos: { x: 7, y: 4 } },
      pendingReward: {
        type: 'chest',
        playerId,
        tileIndex: 0,
        options: ['gold', 'level'],
        gold: 300,
        levels: 1,
      },
    });
  }

  it('золото < 200 → reward gold (100 и 199)', () => {
    assert.deepEqual(chooseAiAdventureAction(rewardState(100)), {
      type: 'choose_chest_reward',
      reward: 'gold',
    });
    assert.deepEqual(chooseAiAdventureAction(rewardState(199)), {
      type: 'choose_chest_reward',
      reward: 'gold',
    });
  });

  it('золото >= 200 → reward level (200 и 500)', () => {
    assert.deepEqual(chooseAiAdventureAction(rewardState(200)), {
      type: 'choose_chest_reward',
      reward: 'level',
    });
    assert.deepEqual(chooseAiAdventureAction(rewardState(500)), {
      type: 'choose_chest_reward',
      reward: 'level',
    });
  });

  it('чужой pendingReward → end_turn (легального действия нет)', () => {
    assert.deepEqual(chooseAiAdventureAction(rewardState(100, 'p1')), { type: 'end_turn' });
  });

  it('приз сундука приоритетнее казармы, найма и движения', () => {
    const state = mkState({
      p2: { gold: 500, pos: { x: 3, y: 2 } },
      p1: { pos: { x: 7, y: 4 } },
      tiles: { '4,2': { object: 'chest' } },
      pendingReward: {
        type: 'chest',
        playerId: 'p2',
        tileIndex: 0,
        options: ['gold', 'level'],
        gold: 300,
        levels: 1,
      },
    });
    // gold 500 и нет казармы: build_barracks был бы следующим, но приз идёт первым
    assert.deepEqual(chooseAiAdventureAction(state), {
      type: 'choose_chest_reward',
      reward: 'level',
    });
  });
});

describe('I2: chooseAiAdventureAction — казарма и найм', () => {
  it('нет казармы и gold 200 → build_barracks', () => {
    const state = mkState({
      p2: { gold: 200, pos: { x: 3, y: 2 } },
      p1: { pos: { x: 7, y: 4 } },
    });
    assert.deepEqual(chooseAiAdventureAction(state), { type: 'build_barracks' });
  });

  it('нет казармы и gold 500 → build_barracks (найм только после казармы)', () => {
    const state = mkState({
      p2: { gold: 500, pos: { x: 3, y: 2 } },
      p1: { pos: { x: 7, y: 4 } },
    });
    assert.deepEqual(chooseAiAdventureAction(state), { type: 'build_barracks' });
  });

  it('нет казармы и gold 199 → не строит и не нанимает (end_turn без целей)', () => {
    const state = mkState({
      width: 4,
      height: 3,
      p2: { gold: 199, pos: { x: 3, y: 2 }, movePoints: 0 },
      p1: { pos: { x: 0, y: 0 } },
    });
    assert.deepEqual(chooseAiAdventureAction(state), { type: 'end_turn' });
  });

  it('казарма есть: жадный найм cavalry -> mage -> archer -> pikeman', () => {
    const mk = (gold) =>
      mkState({
        p2: { gold, hasBarracks: true, pos: { x: 3, y: 2 }, movePoints: 0 },
        p1: { pos: { x: 7, y: 4 } },
      });
    assert.deepEqual(chooseAiAdventureAction(mk(250)), { type: 'recruit_cavalry' });
    assert.deepEqual(chooseAiAdventureAction(mk(200)), { type: 'recruit_cavalry' });
    assert.deepEqual(chooseAiAdventureAction(mk(150)), { type: 'recruit_cavalry' });
    assert.deepEqual(chooseAiAdventureAction(mk(149)), { type: 'recruit_archer' });
    assert.deepEqual(chooseAiAdventureAction(mk(120)), { type: 'recruit_archer' });
    assert.deepEqual(chooseAiAdventureAction(mk(100)), { type: 'recruit_archer' });
    assert.deepEqual(chooseAiAdventureAction(mk(99)), { type: 'recruit_pikeman' });
    assert.deepEqual(chooseAiAdventureAction(mk(50)), { type: 'recruit_pikeman' });
    assert.deepEqual(chooseAiAdventureAction(mk(49)), { type: 'end_turn' });
  });

  it('жадный порядок: маг (200) не выбирается, пока доступна кавалерия (150)', () => {
    const state = mkState({
      p2: { gold: 199, hasBarracks: true, pos: { x: 3, y: 2 }, movePoints: 0 },
      p1: { pos: { x: 7, y: 4 } },
    });
    assert.deepEqual(chooseAiAdventureAction(state), { type: 'recruit_cavalry' });
  });

  it('найм приоритетнее движения к цели', () => {
    const state = mkState({
      p2: { gold: 150, hasBarracks: true, pos: { x: 3, y: 2 } },
      p1: { pos: { x: 7, y: 4 } },
      tiles: { '3,1': { object: 'chest' } },
    });
    assert.deepEqual(chooseAiAdventureAction(state), { type: 'recruit_cavalry' });
  });
});

describe('I2: chooseAiAdventureAction — цели и BFS-движение', () => {
  it('сундук приоритетнее ближней шахты', () => {
    const state = mkState({
      p2: { pos: { x: 0, y: 0 } },
      p1: { pos: { x: 7, y: 4 } },
      tiles: { '1,0': { object: 'mine' }, '2,0': { object: 'chest' } },
    });
    assert.deepEqual(chooseAiAdventureAction(state), posAction(2, 0));
  });

  it('ничья шахта приоритетнее слабого монстра и героя соперника', () => {
    const state = mkState({
      p2: { pos: { x: 0, y: 0 } },
      p1: { pos: { x: 7, y: 4 } },
      tiles: {
        '1,0': { object: 'mine' },
        '0,1': { object: 'monster', monster: { type: 'goblin', count: 1 } },
      },
    });
    assert.deepEqual(chooseAiAdventureAction(state), posAction(1, 0));
  });

  it('чужая шахта — цель', () => {
    const state = mkState({
      p2: { pos: { x: 0, y: 0 } },
      p1: { pos: { x: 7, y: 4 } },
      tiles: { '2,0': { object: 'mine', owner: 'p1' } },
    });
    assert.deepEqual(chooseAiAdventureAction(state), posAction(2, 0));
  });

  it('своя шахта — не цель (идём к герою соперника)', () => {
    const state = mkState({
      p2: { pos: { x: 0, y: 0 } },
      p1: { pos: { x: 0, y: 2 } },
      tiles: { '1,0': { object: 'mine', owner: 'p2' } },
    });
    assert.deepEqual(chooseAiAdventureAction(state), posAction(0, 2));
  });

  it('слабый монстр (2 × monsterPower <= armyPower) — цель, встаём на его тайл', () => {
    const state = mkState({
      p2: { pos: { x: 0, y: 0 } }, // 10 пикинёров = 200
      p1: { pos: { x: 7, y: 4 } },
      tiles: { '1,0': { object: 'monster', monster: { type: 'goblin', count: 1 } } }, // 12 → 24 <= 200
    });
    assert.deepEqual(chooseAiAdventureAction(state), posAction(1, 0));
  });

  it('сильный монстр (2 × monsterPower > armyPower) игнорируется', () => {
    const state = mkState({
      p2: { pos: { x: 0, y: 0 } }, // 200
      p1: { pos: { x: 0, y: 2 } },
      tiles: { '1,0': { object: 'monster', monster: { type: 'goblin', count: 17 } } }, // 204 → 408 > 200
    });
    assert.deepEqual(chooseAiAdventureAction(state), posAction(0, 2));
  });

  it('граница 2 × monsterPower === armyPower: цель; на 1 существо больше — уже нет', () => {
    const edge = mkState({
      p2: { pos: { x: 0, y: 0 }, army: [{ type: 'pikeman', count: 6 }] }, // 120
      p1: { pos: { x: 0, y: 2 } },
      tiles: { '1,0': { object: 'monster', monster: { type: 'goblin', count: 5 } } }, // 60 → 120 <= 120
    });
    assert.deepEqual(chooseAiAdventureAction(edge), posAction(1, 0));

    const above = mkState({
      p2: { pos: { x: 0, y: 0 }, army: [{ type: 'pikeman', count: 6 }] }, // 120
      p1: { pos: { x: 0, y: 2 } },
      tiles: { '1,0': { object: 'monster', monster: { type: 'goblin', count: 6 } } }, // 72 → 144 > 120
    });
    assert.deepEqual(chooseAiAdventureAction(above), posAction(0, 2));
  });

  it('monsterPower смешанного отряда суммирует стеки (goblin 5 + archer 2 = 96, 192 <= 200)', () => {
    const state = mkState({
      p2: { pos: { x: 0, y: 0 } },
      p1: { pos: { x: 0, y: 2 } },
      tiles: {
        '1,0': {
          object: 'monster',
          monster: { stacks: [{ type: 'goblin', count: 5 }, { type: 'archer', count: 2 }] },
        },
      },
    });
    assert.deepEqual(chooseAiAdventureAction(state), posAction(1, 0));
  });

  it('пустая охрана (stacks: []) — не цель', () => {
    const state = mkState({
      p2: { pos: { x: 0, y: 0 } },
      p1: { pos: { x: 0, y: 2 } },
      tiles: { '1,0': { object: 'monster', monster: { stacks: [] } } },
    });
    assert.deepEqual(chooseAiAdventureAction(state), posAction(0, 2));
  });

  it('герой соперника — цель последнего класса (встаём на его тайл)', () => {
    const state = mkState({ p2: { pos: { x: 0, y: 0 } }, p1: { pos: { x: 3, y: 0 } } });
    assert.deepEqual(chooseAiAdventureAction(state), posAction(3, 0));
  });

  it('герой соперника дальше бюджета — шаг на бюджет по пути', () => {
    const state = mkState({
      p2: { pos: { x: 0, y: 0 }, movePoints: 2 },
      p1: { pos: { x: 3, y: 0 } },
    });
    assert.deepEqual(chooseAiAdventureAction(state), posAction(2, 0));
  });

  it('путь обходит лес (коридор): дистанция 6, бюджет 5 → шаг на (2,1)', () => {
    const state = mkState({
      p2: { pos: { x: 0, y: 0 } },
      p1: { pos: { x: 7, y: 4 } },
      tiles: {
        '1,0': { terrain: 'forest' },
        '1,1': { terrain: 'forest' },
        '1,3': { terrain: 'forest' },
        '1,4': { terrain: 'forest' },
        '2,0': { object: 'chest' },
      },
    });
    assert.deepEqual(chooseAiAdventureAction(state), posAction(2, 1));
  });

  it('путь обходит сильного монстра (не цель и не проходим)', () => {
    const tiles = {
      '1,0': { object: 'monster', monster: { type: 'goblin', count: 3 } }, // 36 → 72 > 20
      '2,0': { object: 'chest' },
    };
    const full = mkState({
      p2: { pos: { x: 0, y: 0 }, army: [{ type: 'pikeman', count: 1 }] },
      p1: { pos: { x: 7, y: 4 } },
      tiles,
    });
    // обход: (0,0)→(0,1)→(1,1)→(2,1)→(2,0) = 4 шага; бюджет 5 >= 4 → сундук
    assert.deepEqual(chooseAiAdventureAction(full), posAction(2, 0));

    const short = mkState({
      p2: { pos: { x: 0, y: 0 }, movePoints: 2, army: [{ type: 'pikeman', count: 1 }] },
      p1: { pos: { x: 7, y: 4 } },
      tiles,
    });
    assert.deepEqual(chooseAiAdventureAction(short), posAction(1, 1));
  });

  it('путь обходит героя соперника (сундук важнее, но сквозь героя не идём)', () => {
    const state = mkState({
      p2: { pos: { x: 0, y: 0 }, movePoints: 2 },
      p1: { pos: { x: 1, y: 0 } },
      tiles: { '2,0': { object: 'chest' } },
    });
    assert.deepEqual(chooseAiAdventureAction(state), posAction(1, 1));
  });

  it('цель на лесу игнорируется', () => {
    const state = mkState({
      p2: { pos: { x: 0, y: 0 } },
      p1: { pos: { x: 0, y: 2 } },
      tiles: { '2,0': { terrain: 'forest', object: 'chest' } },
    });
    assert.deepEqual(chooseAiAdventureAction(state), posAction(0, 2));
  });

  it('недостижимая цель (сундук в кольце леса) игнорируется', () => {
    const state = mkState({
      p2: { pos: { x: 0, y: 0 }, movePoints: 1 },
      p1: { pos: { x: 7, y: 4 } },
      tiles: {
        '2,0': { object: 'chest' },
        '1,0': { terrain: 'forest' },
        '3,0': { terrain: 'forest' },
        '2,1': { terrain: 'forest' },
      },
    });
    // цель — герой p1 (7,4); первый шаг пути из (0,0) — вниз, (0,1)
    assert.deepEqual(chooseAiAdventureAction(state), posAction(0, 1));
  });

  it('бюджет перехода = min(MOVE_RANGE = 5, остаток movePoints)', () => {
    const mk = (movePoints) =>
      mkState({
        p2: { pos: { x: 0, y: 0 }, movePoints },
        p1: { pos: { x: 0, y: 4 } },
        tiles: { '7,0': { object: 'chest' } },
      });
    assert.deepEqual(chooseAiAdventureAction(mk(8)), posAction(5, 0));
    assert.deepEqual(chooseAiAdventureAction(mk(5)), posAction(5, 0));
    assert.deepEqual(chooseAiAdventureAction(mk(3)), posAction(3, 0));
    assert.deepEqual(chooseAiAdventureAction(mk(1)), posAction(1, 0));
    assert.deepEqual(chooseAiAdventureAction(mk(0)), { type: 'end_turn' });
  });

  it('старый снапшот без hero.movePoints: фолбэк на MAX_MOVE_POINTS (бюджет 5)', () => {
    const state = mkState({
      p2: { pos: { x: 0, y: 0 } },
      p1: { pos: { x: 0, y: 4 } },
      tiles: { '7,0': { object: 'chest' } },
    });
    delete state.players[1].hero.movePoints;
    assert.deepEqual(chooseAiAdventureAction(state), posAction(5, 0));
  });

  it('равная дистанция: тай-брейк по меньшему индексу тайла (y·width + x)', () => {
    const state = mkState({
      width: 5,
      height: 3,
      p2: { pos: { x: 2, y: 1 } },
      p1: { pos: { x: 4, y: 2 } },
      tiles: { '0,1': { object: 'chest' }, '4,1': { object: 'chest' } },
    });
    // оба сундука на дистанции 2; индекс (0,1) = 5 < индекс (4,1) = 9
    assert.deepEqual(chooseAiAdventureAction(state), posAction(0, 1));
  });

  it('не фаза adventure / нет состояния → end_turn', () => {
    assert.deepEqual(chooseAiAdventureAction(null), { type: 'end_turn' });
    const state = mkState({ p2: { gold: 500 } });
    state.phase = 'battle';
    assert.deepEqual(chooseAiAdventureAction(state), { type: 'end_turn' });
  });

  it('входной state не мутируется', () => {
    const state = mkState({
      p2: { pos: { x: 0, y: 0 } },
      p1: { pos: { x: 7, y: 4 } },
      tiles: {
        '2,0': { object: 'chest' },
        '1,0': { object: 'monster', monster: { type: 'goblin', count: 2 } },
      },
    });
    const before = snapshot(state);
    chooseAiAdventureAction(state);
    assert.deepEqual(state, before);
  });

  it('реальная карта 24×18: p2 идёт к сундуку (18,12), действия валидны для engine', () => {
    const state = createInitialState('i2-real-move');
    state.currentPlayerId = 'p2';
    const p2 = state.players.find((p) => p.id === 'p2');
    p2.gold = 0;
    p2.hasBarracks = true;

    const first = chooseAiAdventureAction(state);
    assert.deepEqual(first, posAction(21, 12));
    const applied1 = applyAction(state, 'p2', first);
    assert.equal(applied1.ok, true, applied1.reason);
    assert.deepEqual(applied1.state.players[1].hero.pos, { x: 21, y: 12 });
    assert.equal(applied1.state.players[1].hero.movePoints, 3);

    const second = chooseAiAdventureAction(applied1.state);
    assert.deepEqual(second, posAction(18, 12));
    const applied2 = applyAction(applied1.state, 'p2', second);
    assert.equal(applied2.ok, true, applied2.reason);
    assert.deepEqual(applied2.state.players[1].hero.pos, { x: 18, y: 12 });
    assert.equal(applied2.state.players[1].hero.movePoints, 0);
    assert.equal(applied2.state.pendingReward.type, 'chest');
    assert.equal(applied2.state.pendingReward.playerId, 'p2');

    // при золоте 0 приз — золото
    assert.deepEqual(chooseAiAdventureAction(applied2.state), {
      type: 'choose_chest_reward',
      reward: 'gold',
    });
  });
});

describe('I2: runAiAdventureTurn — ход бота на карте целиком', () => {
  it('полный ход p2 со старта: казарма → 2 кавалерии → 2 перехода → сундук → gold → 2 кавалерии → end_turn', () => {
    const start = createInitialState('i2-turn');
    start.currentPlayerId = 'p2';
    const before = snapshot(start);

    const res = runAiAdventureTurn(start);
    assert.equal(res.ok, true);
    assert.deepEqual(res.actions, [
      { type: 'build_barracks' },
      { type: 'recruit_cavalry' },
      { type: 'recruit_cavalry' },
      { type: 'move_hero', to: { x: 21, y: 12 } },
      { type: 'move_hero', to: { x: 18, y: 12 } },
      { type: 'choose_chest_reward', reward: 'gold' },
      { type: 'recruit_cavalry' },
      { type: 'recruit_cavalry' },
      { type: 'end_turn' },
    ]);

    const state = res.state;
    assert.equal(state.phase, 'adventure');
    assert.equal(state.currentPlayerId, 'p1');
    assert.equal(state.actionSeq, 9);
    assert.equal(state.pendingReward, null);
    assert.equal(state.map.tiles[12 * 24 + 18].object, null); // сундук открыт

    const p2 = state.players.find((p) => p.id === 'p2');
    assert.equal(p2.hasBarracks, true);
    assert.equal(p2.gold, 0);
    assert.deepEqual(p2.hero.pos, { x: 18, y: 12 });
    assert.equal(p2.hero.movePoints, 8); // end_turn восстановил очки
    assert.deepEqual(p2.hero.army, [
      { type: 'pikeman', count: 10 },
      { type: 'cavalry', count: 4 },
    ]);

    const p1 = state.players.find((p) => p.id === 'p1');
    assert.equal(p1.gold, 500);
    assert.deepEqual(p1.hero.pos, { x: 1, y: 1 });

    assert.deepEqual(start, before); // вход не мутирован
  });

  it('ход p1: бот не действует (actions пуст, state не меняется)', () => {
    const state = createInitialState('i2-not-turn');
    const before = snapshot(state);
    const res = runAiAdventureTurn(state);
    assert.equal(res.ok, true);
    assert.deepEqual(res.actions, []);
    assert.deepEqual(res.state, before);
    assert.deepEqual(state, before);
  });

  it('фаза battle и gameOver: пустые actions, state возвращается как есть', () => {
    const battleState = createInitialState('i2-battle-phase');
    battleState.currentPlayerId = 'p2';
    battleState.phase = 'battle';
    const r1 = runAiAdventureTurn(battleState);
    assert.equal(r1.ok, true);
    assert.deepEqual(r1.actions, []);
    assert.equal(r1.state, battleState);

    const overState = createInitialState('i2-game-over');
    overState.currentPlayerId = 'p2';
    overState.phase = 'gameOver';
    const r2 = runAiAdventureTurn(overState);
    assert.equal(r2.ok, true);
    assert.deepEqual(r2.actions, []);
    assert.equal(r2.state, overState);
  });

  it('null state: { ok, state: null, actions: [] }', () => {
    assert.deepEqual(runAiAdventureTurn(null), { ok: true, state: null, actions: [] });
  });

  it('сундук с малым золотом: move → gold → казарма → кавалерия + пикинёр → end_turn', () => {
    const state = mkState({
      width: 6,
      height: 3,
      p2: { gold: 100, pos: { x: 4, y: 1 } },
      p1: { pos: { x: 0, y: 0 } },
      tiles: {
        '4,0': { object: 'chest' },
        '1,0': { terrain: 'forest' },
        '0,1': { terrain: 'forest' }, // p1-герой (0,0) изолирован
      },
    });
    const res = runAiAdventureTurn(state);
    assert.equal(res.ok, true);
    assert.deepEqual(res.actions, [
      { type: 'move_hero', to: { x: 4, y: 0 } },
      { type: 'choose_chest_reward', reward: 'gold' },
      { type: 'build_barracks' },
      { type: 'recruit_cavalry' },
      { type: 'recruit_pikeman' },
      { type: 'end_turn' },
    ]);

    const p2 = res.state.players[1];
    assert.equal(p2.gold, 0);
    assert.equal(p2.hasBarracks, true);
    assert.equal(p2.hero.level, 1);
    assert.deepEqual(p2.hero.pos, { x: 4, y: 0 });
    assert.deepEqual(p2.hero.army, [
      { type: 'pikeman', count: 11 },
      { type: 'cavalry', count: 1 },
    ]);
    assert.equal(res.state.pendingReward, null);
    assert.equal(res.state.currentPlayerId, 'p1');
  });

  it('сундук при золоте >= 200: level → жадный найм → end_turn', () => {
    const state = mkState({
      width: 6,
      height: 3,
      p2: { gold: 500, hasBarracks: true, pos: { x: 4, y: 1 } },
      p1: { pos: { x: 0, y: 0 } },
      tiles: {
        '1,0': { terrain: 'forest' },
        '0,1': { terrain: 'forest' }, // p1-герой изолирован
      },
      pendingReward: {
        type: 'chest',
        playerId: 'p2',
        tileIndex: 0,
        options: ['gold', 'level'],
        gold: 300,
        levels: 1,
      },
    });
    const res = runAiAdventureTurn(state);
    assert.equal(res.ok, true);
    assert.deepEqual(res.actions, [
      { type: 'choose_chest_reward', reward: 'level' },
      // S1: бот автоматически берёт первый доступный навык.
      { type: 'choose_skill', skill: 'logistics' },
      { type: 'recruit_cavalry' },
      { type: 'recruit_cavalry' },
      { type: 'recruit_cavalry' },
      { type: 'recruit_pikeman' },
      { type: 'end_turn' },
    ]);

    const p2 = res.state.players[1];
    assert.equal(p2.hero.level, 2);
    assert.equal(p2.hero.skills.logistics, 1);
    assert.equal(p2.gold, 0);
    assert.deepEqual(p2.hero.army, [
      { type: 'pikeman', count: 11 },
      { type: 'cavalry', count: 3 },
    ]);
  });

  it('шаг на героя соперника: старт PvP-боя, actions без end_turn', () => {
    const state = mkState({
      width: 6,
      height: 3,
      p2: { pos: { x: 2, y: 1 } },
      p1: { pos: { x: 3, y: 1 } },
    });
    const res = runAiAdventureTurn(state);
    assert.equal(res.ok, true);
    assert.deepEqual(res.actions, [{ type: 'move_hero', to: { x: 3, y: 1 } }]);
    assert.equal(res.state.phase, 'battle');
    assert.equal(res.state.currentPlayerId, 'p2');
    assert.equal(res.state.battle.attackerId, 'p2');
    assert.equal(res.state.battle.defenderId, 'p1');
    assert.equal(res.actions.some((a) => a.type === 'end_turn'), false);
  });

  it('шаг на слабого монстра: старт боя с нейтралом, actions без end_turn', () => {
    const state = mkState({
      width: 6,
      height: 3,
      p2: { pos: { x: 3, y: 1 } },
      p1: { pos: { x: 0, y: 0 } },
      tiles: {
        '1,0': { terrain: 'forest' },
        '0,1': { terrain: 'forest' }, // p1-герой изолирован
        '4,1': { object: 'monster', monster: { type: 'goblin', count: 1 } },
      },
    });
    const res = runAiAdventureTurn(state);
    assert.equal(res.ok, true);
    assert.deepEqual(res.actions, [{ type: 'move_hero', to: { x: 4, y: 1 } }]);
    assert.equal(res.state.phase, 'battle');
    assert.equal(res.state.battle.defenderId, 'neutral');
    assert.equal(res.state.battle.monsterTileIndex, 1 * 6 + 4);
  });

  it('целей нет (герои в кольце леса): только end_turn', () => {
    const state = mkState({
      width: 4,
      height: 3,
      p2: { pos: { x: 3, y: 2 } },
      p1: { pos: { x: 0, y: 0 } },
      tiles: {
        '1,0': { terrain: 'forest' },
        '0,1': { terrain: 'forest' },
        '3,1': { terrain: 'forest' },
        '2,2': { terrain: 'forest' },
      },
    });
    const res = runAiAdventureTurn(state);
    assert.equal(res.ok, true);
    assert.deepEqual(res.actions, [{ type: 'end_turn' }]);
    assert.equal(res.state.currentPlayerId, 'p1');
  });
});

// ---------- боевые хелперы для runAiBattlePhase (как в test/ai_battle.test.js) ----------

const STATS = {
  pikeman: { hp: 5, damage: 5, attack: 5, defense: 5, initiative: 6, range: 1, moveRange: 3 },
  archer: { hp: 4, damage: 5, attack: 6, defense: 3, initiative: 8, range: 3, moveRange: 3 },
  goblin: { hp: 3, damage: 3, attack: 4, defense: 2, initiative: 4, range: 1, moveRange: 3 },
};

function mkUnit({ id, owner, type, count, pos }) {
  const stats = STATS[type];
  return {
    id,
    owner,
    type,
    count,
    initialCount: count,
    pos: { x: pos.x, y: pos.y },
    ...stats,
    topHp: stats.hp,
    hasMoved: false,
    hasActed: false,
    retaliated: false,
    defending: false,
  };
}

function battleOf(units, overrides = {}) {
  return {
    attackerId: 'p1',
    defenderId: 'p2',
    grid: { width: 8, height: 6 },
    units,
    currentUnitId: units[0].id,
    round: 1,
    mana: { p1: 9, p2: 9 },
    ...overrides,
  };
}

describe('I2: runAiBattlePhase — боевая фаза бота на уровне BattleState', () => {
  it('PvP: юниты бота отходили, ход перешёл к p1, ended нет', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_archer_0', owner: 'p2', type: 'archer', count: 10, pos: { x: 7, y: 3 } }),
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 5, pos: { x: 7, y: 5 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 0, y: 3 } }),
    ]);
    const res = runAiBattlePhase(battle);
    assert.equal(res.ok, true);
    assert.deepEqual(res.actions, [
      { type: 'move', unitId: 'p2_archer_0', to: { x: 4, y: 3 } },
      { type: 'move', unitId: 'p2_pikeman_0', to: { x: 4, y: 5 } },
    ]);
    assert.equal(res.battle.currentUnitId, 'p1_goblin_0');
    assert.equal(Object.prototype.hasOwnProperty.call(res, 'ended'), false);
  });

  it('ход сразу у p1: пустые actions, состояние не меняется', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p2_archer_0', owner: 'p2', type: 'archer', count: 10, pos: { x: 7, y: 3 } }),
        mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 0, y: 3 } }),
      ],
      { currentUnitId: 'p1_goblin_0' }
    );
    const before = snapshot(battle);
    const res = runAiBattlePhase(battle);
    assert.equal(res.ok, true);
    assert.deepEqual(res.actions, []);
    assert.deepEqual(res.battle, before);
    assert.deepEqual(battle, before);
  });

  it('нейтральный бой с маной: нейтрал сходил, бот добил fireball — ended attacker_wins', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 5, pos: { x: 7, y: 3 } }),
        mkUnit({ id: 'neutral_archer_0', owner: 'neutral', type: 'archer', count: 1, pos: { x: 0, y: 3 } }),
      ],
      { attackerId: 'p2', defenderId: 'neutral', currentUnitId: 'neutral_archer_0' }
    );
    const res = runAiBattlePhase(battle);
    assert.equal(res.ok, true);
    assert.equal(res.ended, 'attacker_wins');
    assert.deepEqual(res.actions, [
      { type: 'move', unitId: 'neutral_archer_0', to: { x: 3, y: 3 } },
      { type: 'spell', unitId: 'p2_pikeman_0', spell: 'fireball', targetId: 'neutral_archer_0' },
    ]);
    assert.equal(res.battle.mana.p2, 6);
    assert.deepEqual(res.battle.units.map((u) => u.id), ['p2_pikeman_0']);
  });

  it('нейтральный бой без маны: чередование ходов, ответный удар завершает бой', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 5, pos: { x: 7, y: 3 } }),
        mkUnit({ id: 'neutral_archer_0', owner: 'neutral', type: 'archer', count: 1, pos: { x: 0, y: 3 } }),
      ],
      {
        attackerId: 'p2',
        defenderId: 'neutral',
        currentUnitId: 'neutral_archer_0',
        mana: { p1: 9, p2: 0 },
      }
    );
    const res = runAiBattlePhase(battle);
    assert.equal(res.ok, true);
    assert.equal(res.ended, 'attacker_wins');
    assert.deepEqual(res.actions, [
      { type: 'move', unitId: 'neutral_archer_0', to: { x: 3, y: 3 } },
      { type: 'move', unitId: 'p2_pikeman_0', to: { x: 4, y: 3 } },
      { type: 'attack', unitId: 'neutral_archer_0', targetId: 'p2_pikeman_0' },
    ]);
    assert.equal(res.battle.units.find((u) => u.id === 'p2_pikeman_0').count, 4);
    assert.deepEqual(res.battle.mana, { p1: 9, p2: 0 });
  });

  it('null battle: { ok, battle: null, actions: [] }', () => {
    assert.deepEqual(runAiBattlePhase(null), { ok: true, battle: null, actions: [] });
  });

  it('вход не мутируется', () => {
    const battle = battleOf([
      mkUnit({ id: 'p2_archer_0', owner: 'p2', type: 'archer', count: 10, pos: { x: 7, y: 3 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 0, y: 3 } }),
    ]);
    const before = snapshot(battle);
    const res = runAiBattlePhase(battle);
    assert.equal(res.actions.length, 1);
    assert.deepEqual(battle, before);
  });

  it('связка: runAiAdventureTurn → бой с монстром → runAiBattlePhase до конца', () => {
    const state = mkState({
      width: 6,
      height: 3,
      p2: { pos: { x: 5, y: 1 }, mana: 0 },
      p1: { pos: { x: 0, y: 0 } },
      tiles: {
        '1,0': { terrain: 'forest' },
        '0,1': { terrain: 'forest' }, // p1-герой изолирован
        '4,1': { object: 'monster', monster: { type: 'goblin', count: 1 } },
      },
    });
    const adv = runAiAdventureTurn(state);
    assert.equal(adv.ok, true);
    assert.deepEqual(adv.actions, [{ type: 'move_hero', to: { x: 4, y: 1 } }]);
    assert.equal(adv.state.phase, 'battle');
    assert.equal(adv.state.battle.defenderId, 'neutral');

    const phase = runAiBattlePhase(adv.state.battle);
    assert.equal(phase.ok, true);
    assert.equal(phase.ended, 'attacker_wins');
    assert.deepEqual(phase.actions, [
      { type: 'move', unitId: 'p2_pikeman_0', to: { x: 3, y: 3 } },
      { type: 'move', unitId: 'neutral_goblin_0', to: { x: 4, y: 3 } },
      { type: 'attack', unitId: 'p2_pikeman_0', targetId: 'neutral_goblin_0' },
    ]);
    assert.deepEqual(phase.battle.units.map((u) => u.id), ['p2_pikeman_0']);
  });

  it('регресс I1: runAiBattleTurn по-прежнему отыгрывает ход p2 и возвращает ended', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 1, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 3, pos: { x: 7, y: 3 } }),
      ],
      { currentUnitId: 'p2_pikeman_0' }
    );
    const res = ai.runAiBattleTurn(battle);
    assert.equal(res.ok, true);
    assert.equal(res.ended, 'defender_wins');
    assert.equal(res.actions[0].spell, 'fireball');
  });
});







