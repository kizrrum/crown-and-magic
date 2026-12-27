// Автотесты чистой логики карты (server/engine.js) — шаг E1, npm test (node:test).
// Фиксируют контракт ступени D2: createInitialState, applyAction (end_turn, move_hero,
// build_barracks, recruit_pikeman, recruit_archer), старт боёв (PvP и монстр) и finishBattle.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { createInitialState, applyAction, finishBattle } = require('../server/engine');
const { applyBattleAction, autoPlayNeutral } = require('../server/battle');

const MAP_WIDTH = 24;
const MAP_HEIGHT = 18;

function tileAt(state, x, y) {
  return state.map.tiles[y * state.map.width + x];
}

function player(state, id) {
  return state.players.find((p) => p.id === id);
}

function snapshot(value) {
  return JSON.parse(JSON.stringify(value));
}

// State в фазе battle: герой p1 заходит на тайл монстра.
// from — откуда идти (по умолчанию старт p1), army — состав армии p1 (по умолчанию стартовый).
function enterMonsterBattle({ from, to, army } = {}) {
  const state = createInitialState('room-test');
  const p1 = state.players[0];
  if (from) p1.hero.pos = { x: from.x, y: from.y };
  if (army) p1.hero.army = army;

  const res = applyAction(state, 'p1', { type: 'move_hero', to: { x: to.x, y: to.y } });
  assert.equal(res.ok, true, `move_hero ${JSON.stringify(to)}: ${res.reason}`);
  return res.state;
}

// State в фазе battle: PvP, герой p1 заходит на тайл героя p2.
function enterPvpBattle(p2Pos = { x: 2, y: 1 }) {
  const state = createInitialState('room-test');
  state.players[1].hero.pos = { x: p2Pos.x, y: p2Pos.y };

  const res = applyAction(state, 'p1', { type: 'move_hero', to: { x: p2Pos.x, y: p2Pos.y } });
  assert.equal(res.ok, true, `move_hero PvP: ${res.reason}`);
  return res.state;
}

// Текущий state с фазой/игроком/золотом/казармой под конкретный кейс.
function stateWith(mutator) {
  const state = createInitialState('room-test');
  mutator(state);
  return state;
}

describe('createInitialState: схема и стартовая карта', () => {
  it('базовые поля состояния', () => {
    const state = createInitialState('room-1');

    assert.equal(state.roomId, 'room-1');
    assert.equal(state.phase, 'adventure');
    assert.equal(state.currentPlayerId, 'p1');
    assert.equal(state.actionSeq, 0);
    assert.equal(state.battle, null);
    assert.equal(state.winnerId, undefined);
    assert.equal(state.players.length, 2);
  });

  it('игроки: старт, золото, армия, hp, город, казарма', () => {
    const state = createInitialState('room-1');
    const p1 = player(state, 'p1');
    const p2 = player(state, 'p2');

    assert.deepEqual(p1.hero, {
      pos: { x: 1, y: 1 },
      army: [{ type: 'pikeman', count: 10 }],
      hp: 100,
      mana: 9, // ступень E5: мана героя на карте (START_MANA)
      movePoints: 8, // ступень G1.1: запас очков перемещения на ход (MAX_MOVE_POINTS)
      level: 1, // шаг H2: уровень героя (START_HERO_LEVEL)
    });
    assert.equal(p1.gold, 500);
    assert.deepEqual(p1.townPos, { x: 1, y: 0 });
    assert.equal(p1.hasBarracks, false);
    assert.equal(p1.socketId, '');

    assert.deepEqual(p2.hero, {
      pos: { x: 22, y: 16 },
      army: [{ type: 'pikeman', count: 10 }],
      hp: 100,
      mana: 9, // ступень E5
      movePoints: 8, // ступень G1.1
      level: 1, // шаг H2
    });
    assert.equal(p2.gold, 500);
    assert.deepEqual(p2.townPos, { x: 22, y: 17 });
    assert.equal(p2.hasBarracks, false);
  });

  it('карта: размер, число тайлов, индексация y * width + x', () => {
    const state = createInitialState('room-1');

    assert.equal(state.map.width, MAP_WIDTH);
    assert.equal(state.map.height, MAP_HEIGHT);
    assert.equal(state.map.tiles.length, MAP_WIDTH * MAP_HEIGHT);

    const t = tileAt(state, 5, 7);
    assert.equal(t.x, 5);
    assert.equal(t.y, 7);
    assert.deepEqual(t, { x: 5, y: 7, terrain: 'grass', object: null, owner: null, monster: null });
  });
});

describe('createInitialState: объекты карты', () => {
  it('леса непроходимы: 8 тайлов четырьмя зеркальными парами', () => {
    const state = createInitialState('room-1');
    for (const [x, y] of [[3, 3], [20, 14], [7, 6], [16, 11], [4, 7], [19, 10], [10, 11], [13, 6]]) {
      assert.equal(tileAt(state, x, y).terrain, 'forest', `forest ${x},${y}`);
    }
    const forests = state.map.tiles.filter((t) => t.terrain === 'forest');
    assert.deepEqual(
      forests.map((t) => [t.x, t.y]),
      [[3, 3], [7, 6], [13, 6], [4, 7], [19, 10], [10, 11], [16, 11], [20, 14]]
    );
  });

  it('шахты: 6 тайлов (старые + зеркальные) — object mine без владельца', () => {
    const state = createInitialState('room-1');
    for (const [x, y] of [[3, 4], [8, 2], [12, 7], [20, 13], [15, 15], [11, 10]]) {
      const tile = tileAt(state, x, y);
      assert.equal(tile.object, 'mine', `mine ${x},${y}`);
      assert.equal(tile.owner, null);
      assert.equal(tile.monster, null);
    }
    const mines = state.map.tiles.filter((t) => t.object === 'mine');
    assert.equal(mines.length, 6);
  });

  it('монстры: одиночные, смешанные стражи (8,3)/(8,5)/(15,12)/(15,14) и новые отряды с cavalry/mage', () => {
    const state = createInitialState('room-1');

    const goblinA = tileAt(state, 4, 2);
    assert.equal(goblinA.object, 'monster');
    assert.deepEqual(goblinA.monster, { type: 'goblin', count: 3 });
    assert.equal(goblinA.y * MAP_WIDTH + goblinA.x, 52);

    const goblinB = tileAt(state, 11, 9);
    assert.equal(goblinB.object, 'monster');
    assert.deepEqual(goblinB.monster, { type: 'goblin', count: 3 });

    // центральный монстр ступени D — стрелки
    const archer = tileAt(state, 7, 4);
    assert.equal(archer.object, 'monster');
    assert.deepEqual(archer.monster, { type: 'archer', count: 2 });
    assert.equal(archer.y * MAP_WIDTH + archer.x, 103);

    // ступень E6: смешанные отряды — несколько стеков на одном тайле ({ stacks: [...] })
    const mineGuard = tileAt(state, 8, 3);
    assert.equal(mineGuard.object, 'monster');
    assert.deepEqual(mineGuard.monster, {
      stacks: [
        { type: 'goblin', count: 5 },
        { type: 'archer', count: 2 },
      ],
    });
    assert.equal(mineGuard.y * MAP_WIDTH + mineGuard.x, 80);

    const passGuard = tileAt(state, 8, 5);
    assert.equal(passGuard.object, 'monster');
    assert.deepEqual(passGuard.monster, {
      stacks: [
        { type: 'goblin', count: 3 },
        { type: 'goblin', count: 3 },
        { type: 'archer', count: 2 },
      ],
    });
    assert.equal(passGuard.y * MAP_WIDTH + passGuard.x, 128);

    // H3: новые смешанные отряды с кавалерией и магом (зеркальная пара)
    for (const [x, y] of [[17, 8], [6, 9]]) {
      assert.deepEqual(tileAt(state, x, y).monster, {
        stacks: [
          { type: 'goblin', count: 4 },
          { type: 'cavalry', count: 2 },
          { type: 'mage', count: 1 },
        ],
      });
    }

    const monsters = state.map.tiles.filter((t) => t.object === 'monster');
    assert.equal(monsters.length, 12);
  });

  it('города: (1,0) и (22,17)', () => {
    const state = createInitialState('room-1');
    assert.equal(tileAt(state, 1, 0).object, 'town');
    assert.equal(tileAt(state, 22, 17).object, 'town');
    const towns = state.map.tiles.filter((t) => t.object === 'town');
    assert.equal(towns.length, 2);
  });

  it('два вызова независимы: правка одного состояния не влияет на другое', () => {
    const a = createInitialState('room-1');
    const b = createInitialState('room-1');

    assert.notEqual(a, b);
    assert.notEqual(a.map.tiles, b.map.tiles);
    assert.notEqual(a.players[0].hero.army, b.players[0].hero.army);

    tileAt(a, 3, 4).owner = 'p1';
    a.players[0].hero.army[0].count = 99;
    a.players[0].gold = 1;

    assert.equal(tileAt(b, 3, 4).owner, null);
    assert.equal(b.players[0].hero.army[0].count, 10);
    assert.equal(b.players[0].gold, 500);
  });
});

describe('applyAction: общие проверки', () => {
  it('не та фаза — wrong_phase (раньше not_your_turn)', () => {
    const battleState = stateWith((s) => {
      s.phase = 'battle';
    });
    assert.deepEqual(applyAction(battleState, 'p1', { type: 'end_turn' }), {
      ok: false,
      reason: 'wrong_phase',
    });
    assert.deepEqual(applyAction(battleState, 'p2', null), { ok: false, reason: 'wrong_phase' });

    const overState = stateWith((s) => {
      s.phase = 'gameOver';
      s.winnerId = 'p1';
    });
    assert.deepEqual(applyAction(overState, 'p1', { type: 'end_turn' }), {
      ok: false,
      reason: 'wrong_phase',
    });
  });

  it('не тот игрок — not_your_turn (раньше bad_action)', () => {
    const state = createInitialState('room-1');
    assert.deepEqual(applyAction(state, 'p2', { type: 'end_turn' }), {
      ok: false,
      reason: 'not_your_turn',
    });
    assert.deepEqual(applyAction(state, 'p2', null), { ok: false, reason: 'not_your_turn' });
  });

  it('некорректная форма действия — bad_action', () => {
    const state = createInitialState('room-1');
    const cases = [null, undefined, 'end_turn', 42, {}, { type: '' }, { type: 5 }];
    for (const action of cases) {
      assert.deepEqual(
        applyAction(state, 'p1', action),
        { ok: false, reason: 'bad_action' },
        `action=${JSON.stringify(action)}`
      );
    }
  });

  it('неизвестный тип действия — unknown_action', () => {
    const state = createInitialState('room-1');
    assert.deepEqual(applyAction(state, 'p1', { type: 'fly' }), {
      ok: false,
      reason: 'unknown_action',
    });
  });

  it('входной state не мутируется (успех и отказ)', () => {
    const state = createInitialState('room-1');
    const before = snapshot(state);

    const moved = applyAction(state, 'p1', { type: 'move_hero', to: { x: 2, y: 1 } });
    assert.equal(moved.ok, true);
    assert.notEqual(moved.state, state);

    const rejected = applyAction(state, 'p1', { type: 'move_hero', to: { x: 99, y: 99 } });
    assert.equal(rejected.ok, false);

    assert.deepEqual(snapshot(state), before);
  });
});

describe('applyAction: end_turn и доход с шахт', () => {
  it('без шахт: ход переходит, золото не меняется, actionSeq + 1', () => {
    const state = createInitialState('room-1');
    const res = applyAction(state, 'p1', { type: 'end_turn' });

    assert.equal(res.ok, true);
    assert.equal(res.state.currentPlayerId, 'p2');
    assert.equal(res.state.actionSeq, 1);
    assert.equal(player(res.state, 'p1').gold, 500);
    assert.equal(player(res.state, 'p2').gold, 500);
    assert.equal(res.state.phase, 'adventure');
  });

  it('одна шахта p1: +100 золота в начале следующего своего хода', () => {
    const state = createInitialState('room-1');
    // p1 заходит на шахту (3,4): расстояние от (1,1) = 2 + 3 = 5
    const captured = applyAction(state, 'p1', { type: 'move_hero', to: { x: 3, y: 4 } });
    assert.equal(captured.ok, true);
    assert.equal(tileAt(captured.state, 3, 4).owner, 'p1');

    const afterP1 = applyAction(captured.state, 'p1', { type: 'end_turn' });
    assert.equal(afterP1.ok, true);
    assert.equal(player(afterP1.state, 'p1').gold, 600);
    assert.equal(player(afterP1.state, 'p2').gold, 500);
    assert.equal(afterP1.state.currentPlayerId, 'p2');
    assert.equal(afterP1.state.actionSeq, 2);
  });

  it('две шахты p1: +200, чужая шахта дохода не даёт', () => {
    const state = stateWith((s) => {
      tileAt(s, 3, 4).owner = 'p1';
      tileAt(s, 8, 2).owner = 'p1';
      tileAt(s, 12, 7).owner = 'p2';
    });

    const res = applyAction(state, 'p1', { type: 'end_turn' });
    assert.equal(player(res.state, 'p1').gold, 700);
    assert.equal(player(res.state, 'p2').gold, 500);
  });

  it('доход p2: шахта (12,7) приносит +100 своему владельцу', () => {
    const state = stateWith((s) => {
      s.currentPlayerId = 'p2';
      tileAt(s, 12, 7).owner = 'p2';
      tileAt(s, 3, 4).owner = 'p1';
    });

    const res = applyAction(state, 'p2', { type: 'end_turn' });
    assert.equal(res.ok, true);
    assert.equal(player(res.state, 'p2').gold, 600);
    assert.equal(player(res.state, 'p1').gold, 500);
    assert.equal(res.state.currentPlayerId, 'p1');
  });
});


describe('applyAction: move_hero', () => {
  it('некорректные координаты — bad_action', () => {
    const state = createInitialState('room-1');
    const cases = [undefined, null, {}, { x: 1 }, { x: 1.5, y: 1 }, { x: '2', y: 1 }];
    for (const to of cases) {
      assert.deepEqual(
        applyAction(state, 'p1', { type: 'move_hero', to }),
        { ok: false, reason: 'bad_action' },
        `to=${JSON.stringify(to)}`
      );
    }
  });

  it('вне границ карты — out_of_bounds', () => {
    const state = createInitialState('room-1');
    for (const to of [{ x: -1, y: 1 }, { x: 24, y: 0 }, { x: 1, y: 18 }, { x: 0, y: -1 }]) {
      assert.deepEqual(
        applyAction(state, 'p1', { type: 'move_hero', to }),
        { ok: false, reason: 'out_of_bounds' },
        `to=${JSON.stringify(to)}`
      );
    }
  });

  it('лес непроходим — impassable (проверяется раньше too_far)', () => {
    const state = createInitialState('room-1');
    // (3,3) — в пределах хода (манхэттен 4), но лес
    assert.deepEqual(applyAction(state, 'p1', { type: 'move_hero', to: { x: 3, y: 3 } }), {
      ok: false,
      reason: 'impassable',
    });
    // (13,6) — далеко (манхэттен 17), но всё равно impassable
    assert.deepEqual(applyAction(state, 'p1', { type: 'move_hero', to: { x: 13, y: 6 } }), {
      ok: false,
      reason: 'impassable',
    });
  });

  it('дальше 5 по манхэттену — too_far', () => {
    const state = createInitialState('room-1');
    // от (1,1) до (7,1) — 6
    assert.deepEqual(applyAction(state, 'p1', { type: 'move_hero', to: { x: 7, y: 1 } }), {
      ok: false,
      reason: 'too_far',
    });
  });

  it('обычный ход: герой на тайле, ход НЕ переходит, карта не тронута', () => {
    const state = createInitialState('room-1');
    const res = applyAction(state, 'p1', { type: 'move_hero', to: { x: 6, y: 1 } });

    assert.equal(res.ok, true);
    assert.deepEqual(player(res.state, 'p1').hero.pos, { x: 6, y: 1 });
    assert.equal(res.state.currentPlayerId, 'p1');
    assert.equal(res.state.actionSeq, 1);
    assert.equal(res.state.phase, 'adventure');
    assert.equal(res.state.battle, null);
    assert.equal(res.state.map.tiles.some((t) => t.owner !== null), false);
  });

  it('захват шахты (3,4) и повторный заход на свою шахту', () => {
    const state = createInitialState('room-1');
    const first = applyAction(state, 'p1', { type: 'move_hero', to: { x: 3, y: 4 } });
    assert.equal(first.ok, true);
    assert.equal(tileAt(first.state, 3, 4).owner, 'p1');
    assert.equal(first.state.actionSeq, 1);

    const second = applyAction(first.state, 'p1', { type: 'move_hero', to: { x: 3, y: 4 } });
    assert.equal(second.ok, true);
    assert.equal(tileAt(second.state, 3, 4).owner, 'p1');
    assert.equal(second.state.actionSeq, 2);
  });

  it('шахта p2 (20,13): герой p2 захватывает её за один ход', () => {
    const state = stateWith((s) => {
      s.currentPlayerId = 'p2';
    });
    // от (22,16) до (20,13): 2 + 3 = 5
    const res = applyAction(state, 'p2', { type: 'move_hero', to: { x: 20, y: 13 } });
    assert.equal(res.ok, true);
    assert.equal(tileAt(res.state, 20, 13).owner, 'p2');
    assert.equal(res.state.actionSeq, 1);
  });
});


describe('applyAction: старт PvP-боя (move_hero на героя соперника)', () => {
  it('фаза battle, атакующий p1, защитник p2, армии обеих сторон в бою', () => {
    const state = enterPvpBattle({ x: 2, y: 1 });

    assert.equal(state.phase, 'battle');
    assert.equal(state.actionSeq, 1);
    assert.equal(state.battle.attackerId, 'p1');
    assert.equal(state.battle.defenderId, 'p2');
    assert.equal(state.battle.round, 1);
    assert.deepEqual(state.battle.mana, { p1: 9, p2: 9 });

    assert.deepEqual(
      state.battle.units.map((u) => [u.id, u.owner, u.pos]),
      [
        ['p1_pikeman_0', 'p1', { x: 0, y: 3 }],
        ['p2_pikeman_0', 'p2', { x: 7, y: 3 }],
      ]
    );
    // при равной инициативе первым ходит атакующий
    assert.equal(state.battle.currentUnitId, 'p1_pikeman_0');
    // монстра нет — индекса тайла монстра нет
    assert.equal('monsterTileIndex' in state.battle, false);
  });

  it('герои остаются на своих местах', () => {
    const state = enterPvpBattle({ x: 2, y: 1 });
    assert.deepEqual(player(state, 'p1').hero.pos, { x: 1, y: 1 });
    assert.deepEqual(player(state, 'p2').hero.pos, { x: 2, y: 1 });
    // армии игроков не тронуты стартом боя
    assert.deepEqual(player(state, 'p1').hero.army, [{ type: 'pikeman', count: 10 }]);
    assert.deepEqual(player(state, 'p2').hero.army, [{ type: 'pikeman', count: 10 }]);
  });

  it('бой стартует с армией защитника из нескольких стеков', () => {
    const state = stateWith((s) => {
      s.players[1].hero.pos = { x: 2, y: 1 };
      s.players[1].hero.army = [
        { type: 'pikeman', count: 4 },
        { type: 'archer', count: 2 },
      ];
    });
    const res = applyAction(state, 'p1', { type: 'move_hero', to: { x: 2, y: 1 } });
    assert.equal(res.ok, true);
    assert.equal(res.state.phase, 'battle');
    assert.deepEqual(
      res.state.battle.units.filter((u) => u.owner === 'p2').map((u) => [u.id, u.pos]),
      [
        ['p2_pikeman_0', { x: 7, y: 3 }],
        ['p2_archer_1', { x: 7, y: 2 }],
      ]
    );
    // стрелок защитника (initiative 8) ходит первым
    assert.equal(res.state.battle.currentUnitId, 'p2_archer_1');
  });
});

describe('applyAction: старт боя с нейтральным монстром', () => {
  it('гоблин (4,2): фаза battle, monsterTileIndex 52, ход у p1, герой на месте', () => {
    const state = enterMonsterBattle({ to: { x: 4, y: 2 } });

    assert.equal(state.phase, 'battle');
    assert.equal(state.actionSeq, 1);
    assert.equal(state.battle.attackerId, 'p1');
    assert.equal(state.battle.defenderId, 'neutral');
    assert.equal(state.battle.monsterTileIndex, 52);
    assert.equal(state.battle.round, 1);
    assert.equal(state.battle.currentUnitId, 'p1_pikeman_0');

    assert.deepEqual(
      state.battle.units.map((u) => [u.id, u.owner, u.count, u.pos]),
      [
        ['p1_pikeman_0', 'p1', 10, { x: 0, y: 3 }],
        ['neutral_goblin_0', 'neutral', 3, { x: 7, y: 3 }],
      ]
    );
    // герой остаётся на месте, монстр на тайле ещё есть (уйдёт в finishBattle)
    assert.deepEqual(player(state, 'p1').hero.pos, { x: 1, y: 1 });
    assert.equal(tileAt(state, 4, 2).object, 'monster');
  });

  it('нейтральный стрелок (7,4): авто-ход на старте — ход переходит игроку', () => {
    // герой p1 подходит к (7,4) с (5,4): манхэттен 2
    const state = enterMonsterBattle({ from: { x: 5, y: 4 }, to: { x: 7, y: 4 } });

    assert.equal(state.phase, 'battle');
    assert.equal(state.actionSeq, 1);
    assert.equal(state.battle.defenderId, 'neutral');
    assert.equal(state.battle.monsterTileIndex, 103);
    // стрелок (initiative 8) отыграл свой ход: сблизился (7,3) → (4,3)
    assert.equal(state.battle.currentUnitId, 'p1_pikeman_0');
    const archer = state.battle.units.find((u) => u.id === 'neutral_archer_0');
    assert.deepEqual(archer.pos, { x: 4, y: 3 });
    assert.equal(archer.count, 2);
    assert.equal(state.battle.round, 1);
    assert.deepEqual(player(state, 'p1').hero.pos, { x: 5, y: 4 });
  });
});


describe('applyAction: мгновенный gameOver из ветки монстра', () => {
  it('атакующий с пустой армией: фаза gameOver, winnerId neutral, battle null, actionSeq + 2', () => {
    const state = enterMonsterBattle({ to: { x: 4, y: 2 }, army: [] });

    assert.equal(state.phase, 'gameOver');
    assert.equal(state.winnerId, 'neutral');
    assert.equal(state.battle, null);
    // +1 за move_hero (старт боя) и +1 за finishBattle
    assert.equal(state.actionSeq, 2);

    assert.deepEqual(player(state, 'p1').hero.army, []);
    assert.deepEqual(player(state, 'p2').hero.army, [{ type: 'pikeman', count: 10 }]);
    // герой p1 остаётся на исходной позиции, монстр на тайле не тронут
    assert.deepEqual(player(state, 'p1').hero.pos, { x: 1, y: 1 });
    assert.equal(tileAt(state, 4, 2).object, 'monster');
    assert.deepEqual(tileAt(state, 4, 2).monster, { type: 'goblin', count: 3 });
  });
});

describe('applyAction + autoPlayNeutral: поражение от нейтральных стрелков', () => {
  it('p1 с одним пикинёром: серия wait → стрелок добивает → finishBattle → gameOver', () => {
    // герой p1 подходит к монстру-стрелку (7,4) с (5,4), армия — 1 пикинёр
    let state = enterMonsterBattle({
      from: { x: 5, y: 4 },
      to: { x: 7, y: 4 },
      army: [{ type: 'pikeman', count: 1 }],
    });
    assert.equal(state.phase, 'battle');
    assert.equal(state.battle.currentUnitId, 'p1_pikeman_0');

    // игрок жмёт wait, нейтралы отыгрывают авто-ходы, пока бой не закончится
    let ended = null;
    let battle = state.battle;
    let iterations = 0;
    while (!ended) {
      iterations += 1;
      assert.ok(iterations <= 5, 'бой не должен затягиваться больше 5 итераций');

      const wait = applyBattleAction(battle, 'p1', {
        type: 'wait',
        unitId: 'p1_pikeman_0',
      });
      assert.equal(wait.ok, true, wait.reason);
      ended = wait.ended || null;
      battle = wait.battle;

      if (!ended) {
        const auto = autoPlayNeutral(battle);
        assert.equal(auto.ok, true, auto.reason);
        ended = auto.ended || null;
        battle = auto.battle;
      }
    }

    // 1-я итерация: стрелок сближается (4,3) → (1,3); 2-я: стреляет вплотную —
    // ступень G2: в ближнем бою стрелок бьёт вполсилы: floor(2 × 5 × 6 / 25) = 2 → floor(2 / 2) = 1 ≥ 1,
    // пикинёр 1 → 0 (ответный удар не наступает: цель погибла)
    assert.equal(iterations, 2);
    assert.equal(ended, 'defender_wins');
    assert.deepEqual(battle.units.map((u) => u.id), ['neutral_archer_0']);

    const over = finishBattle(state, battle, ended);
    assert.equal(over.phase, 'gameOver');
    assert.equal(over.winnerId, 'neutral');
    assert.equal(over.battle, null);
    // +1 за move_hero, +1 за finishBattle
    assert.equal(over.actionSeq, 2);
    assert.deepEqual(player(over, 'p1').hero.army, []);
    assert.deepEqual(player(over, 'p2').hero.army, [{ type: 'pikeman', count: 10 }]);
  });
});


describe('applyAction: build_barracks', () => {
  it('успех: золото 500 → 300, hasBarracks = true, actionSeq + 1', () => {
    const res = applyAction(createInitialState('room-1'), 'p1', { type: 'build_barracks' });

    assert.equal(res.ok, true);
    assert.equal(player(res.state, 'p1').gold, 300);
    assert.equal(player(res.state, 'p1').hasBarracks, true);
    assert.equal(player(res.state, 'p2').gold, 500);
    assert.equal(player(res.state, 'p2').hasBarracks, false);
    assert.equal(res.state.actionSeq, 1);
    assert.equal(res.state.phase, 'adventure');
  });

  it('уже построена — already_built (раньше not_enough_gold)', () => {
    const state = stateWith((s) => {
      s.players[0].hasBarracks = true; // gold при этом 500
    });
    assert.deepEqual(applyAction(state, 'p1', { type: 'build_barracks' }), {
      ok: false,
      reason: 'already_built',
    });
  });

  it('не хватает золота (199) — not_enough_gold', () => {
    const state = stateWith((s) => {
      s.players[0].gold = 199;
    });
    assert.deepEqual(applyAction(state, 'p1', { type: 'build_barracks' }), {
      ok: false,
      reason: 'not_enough_gold',
    });
  });

  it('казарма строится и у p2', () => {
    const state = stateWith((s) => {
      s.currentPlayerId = 'p2';
    });
    const res = applyAction(state, 'p2', { type: 'build_barracks' });
    assert.equal(res.ok, true);
    assert.equal(player(res.state, 'p2').gold, 300);
    assert.equal(player(res.state, 'p2').hasBarracks, true);
    assert.equal(player(res.state, 'p1').hasBarracks, false);
  });
});

describe('applyAction: recruit_pikeman / recruit_archer', () => {
  it('без казармы — barracks_required (даже при нуле золота)', () => {
    const poor = stateWith((s) => {
      s.players[0].gold = 0;
    });
    assert.deepEqual(applyAction(poor, 'p1', { type: 'recruit_pikeman' }), {
      ok: false,
      reason: 'barracks_required',
    });
    assert.deepEqual(applyAction(createInitialState('room-1'), 'p1', { type: 'recruit_archer' }), {
      ok: false,
      reason: 'barracks_required',
    });
  });

  it('не хватает золота: 49 на пикинёра, 99 на стрелка', () => {
    const forPikeman = stateWith((s) => {
      s.players[0].hasBarracks = true;
      s.players[0].gold = 49;
    });
    assert.deepEqual(applyAction(forPikeman, 'p1', { type: 'recruit_pikeman' }), {
      ok: false,
      reason: 'not_enough_gold',
    });

    const forArcher = stateWith((s) => {
      s.players[0].hasBarracks = true;
      s.players[0].gold = 99;
    });
    assert.deepEqual(applyAction(forArcher, 'p1', { type: 'recruit_archer' }), {
      ok: false,
      reason: 'not_enough_gold',
    });
  });

  it('recruit_pikeman: золото 500 → 450, стек 10 → 11', () => {
    const state = stateWith((s) => {
      s.players[0].hasBarracks = true;
    });
    const res = applyAction(state, 'p1', { type: 'recruit_pikeman' });
    assert.equal(res.ok, true);
    assert.equal(player(res.state, 'p1').gold, 450);
    assert.deepEqual(player(res.state, 'p1').hero.army, [{ type: 'pikeman', count: 11 }]);
    assert.equal(res.state.actionSeq, 1);
  });

  it('recruit_archer: золото 200 → 100, стек стрелков добавляется после пикинёров', () => {
    const state = stateWith((s) => {
      s.players[0].hasBarracks = true;
      s.players[0].gold = 200;
    });
    const res = applyAction(state, 'p1', { type: 'recruit_archer' });
    assert.equal(res.ok, true);
    assert.equal(player(res.state, 'p1').gold, 100);
    assert.deepEqual(player(res.state, 'p1').hero.army, [
      { type: 'pikeman', count: 10 },
      { type: 'archer', count: 1 },
    ]);
  });

  it('повторный найм увеличивает count существующего стека, не добавляя новый', () => {
    const state = stateWith((s) => {
      s.players[0].hasBarracks = true;
      s.players[0].gold = 250;
    });
    const first = applyAction(state, 'p1', { type: 'recruit_archer' });
    const second = applyAction(first.state, 'p1', { type: 'recruit_archer' });

    assert.equal(second.ok, true);
    assert.equal(player(second.state, 'p1').gold, 50);
    assert.deepEqual(player(second.state, 'p1').hero.army, [
      { type: 'pikeman', count: 10 },
      { type: 'archer', count: 2 },
    ]);
    assert.equal(second.state.actionSeq, 2);

    const third = applyAction(second.state, 'p1', { type: 'recruit_archer' });
    assert.deepEqual(third, { ok: false, reason: 'not_enough_gold' });
  });
});


describe('finishBattle: attacker_wins против нейтрала', () => {
  it('тайл монстра очищен, герой на тайле, армия пересчитана, фаза adventure', () => {
    const state = enterMonsterBattle({ to: { x: 4, y: 2 } });
    const battle = snapshot(state.battle);
    battle.units = battle.units.filter((u) => u.owner === 'p1');
    battle.units[0].count = 7;

    const before = snapshot(state);
    const next = finishBattle(state, battle, 'attacker_wins');

    // входной state не мутирован
    assert.deepEqual(snapshot(state), before);

    assert.equal(next.phase, 'adventure');
    assert.equal(next.battle, null);
    assert.equal(next.actionSeq, state.actionSeq + 1);
    assert.equal(tileAt(next, 4, 2).object, null);
    assert.equal(tileAt(next, 4, 2).monster, null);
    assert.deepEqual(player(next, 'p1').hero.pos, { x: 4, y: 2 });
    assert.deepEqual(player(next, 'p1').hero.army, [{ type: 'pikeman', count: 7 }]);
    assert.deepEqual(player(next, 'p2').hero.army, [{ type: 'pikeman', count: 10 }]);
    assert.equal('winnerId' in next, false);
    assert.equal(next.currentPlayerId, 'p1');
  });

  it('порядок стеков армии сохраняется, пустые типы удаляются', () => {
    const state = enterMonsterBattle({
      to: { x: 4, y: 2 },
      army: [{ type: 'pikeman', count: 10 }, { type: 'archer', count: 2 }],
    });

    // в бою остались: пикинёр 5 и стрелок 1 (стек стрелка в армии второй — порядок должен сохраниться)
    const battle = snapshot(state.battle);
    battle.units = battle.units
      .filter((u) => u.owner === 'p1')
      .map((u) => ({ ...u, count: u.type === 'pikeman' ? 5 : 1 }));
    const next = finishBattle(state, battle, 'attacker_wins');
    assert.deepEqual(player(next, 'p1').hero.army, [
      { type: 'pikeman', count: 5 },
      { type: 'archer', count: 1 },
    ]);

    // если стрелков в бою не осталось — тип исчезает из армии
    const battleNoArcher = snapshot(state.battle);
    battleNoArcher.units = battleNoArcher.units
      .filter((u) => u.owner === 'p1' && u.type === 'pikeman')
      .map((u) => ({ ...u, count: 3 }));
    const next2 = finishBattle(state, battleNoArcher, 'attacker_wins');
    assert.deepEqual(player(next2, 'p1').hero.army, [{ type: 'pikeman', count: 3 }]);
  });

  it('без monsterTileIndex: герой и тайл не тронуты, армия остаётся как была', () => {
    const state = enterMonsterBattle({ to: { x: 4, y: 2 } });
    const battle = snapshot(state.battle);
    delete battle.monsterTileIndex;
    battle.units = battle.units.filter((u) => u.owner === 'p1');
    battle.units[0].count = 1;

    const next = finishBattle(state, battle, 'attacker_wins');

    assert.equal(next.phase, 'adventure');
    assert.equal(next.battle, null);
    assert.equal(next.actionSeq, state.actionSeq + 1);
    assert.deepEqual(player(next, 'p1').hero.pos, { x: 1, y: 1 });
    assert.deepEqual(player(next, 'p1').hero.army, [{ type: 'pikeman', count: 10 }]);
    assert.equal(tileAt(next, 4, 2).object, 'monster');
  });
});


describe('finishBattle: gameOver по гибели героя', () => {
  it('PvP attacker_wins: gameOver, winnerId p1, у p2 пустая армия', () => {
    const state = enterPvpBattle({ x: 2, y: 1 });
    const battle = snapshot(state.battle);
    battle.units = battle.units
      .filter((u) => u.owner === 'p1')
      .map((u) => ({ ...u, count: 8 }));

    const next = finishBattle(state, battle, 'attacker_wins');

    assert.equal(next.phase, 'gameOver');
    assert.equal(next.winnerId, 'p1');
    assert.equal(next.battle, null);
    assert.equal(next.actionSeq, state.actionSeq + 1);
    assert.deepEqual(player(next, 'p1').hero.army, [{ type: 'pikeman', count: 8 }]);
    assert.deepEqual(player(next, 'p2').hero.army, []);
    // герои на своих местах, тайлы не тронуты
    assert.deepEqual(player(next, 'p1').hero.pos, { x: 1, y: 1 });
    assert.deepEqual(player(next, 'p2').hero.pos, { x: 2, y: 1 });
    assert.equal(tileAt(next, 2, 1).object, null);
  });

  it('PvP defender_wins: gameOver, winnerId p2, у p1 пустая армия', () => {
    const state = enterPvpBattle({ x: 2, y: 1 });
    const battle = snapshot(state.battle);
    battle.units = battle.units
      .filter((u) => u.owner === 'p2')
      .map((u) => ({ ...u, count: 6 }));

    const next = finishBattle(state, battle, 'defender_wins');

    assert.equal(next.phase, 'gameOver');
    assert.equal(next.winnerId, 'p2');
    assert.equal(next.battle, null);
    assert.deepEqual(player(next, 'p1').hero.army, []);
    assert.deepEqual(player(next, 'p2').hero.army, [{ type: 'pikeman', count: 6 }]);
  });

  it('defender_wins против нейтрала: gameOver, winnerId neutral, монстр на тайле остаётся', () => {
    const state = enterMonsterBattle({ to: { x: 4, y: 2 } });
    const battle = snapshot(state.battle);
    battle.units = battle.units
      .filter((u) => u.owner === 'neutral')
      .map((u) => ({ ...u, count: 1 }));

    const next = finishBattle(state, battle, 'defender_wins');

    assert.equal(next.phase, 'gameOver');
    assert.equal(next.winnerId, 'neutral');
    assert.equal(next.battle, null);
    assert.deepEqual(player(next, 'p1').hero.army, []);
    assert.deepEqual(player(next, 'p2').hero.army, [{ type: 'pikeman', count: 10 }]);
    // герой p1 не сдвинулся, тайл монстра не очищен
    assert.deepEqual(player(next, 'p1').hero.pos, { x: 1, y: 1 });
    assert.equal(tileAt(next, 4, 2).object, 'monster');
    assert.deepEqual(tileAt(next, 4, 2).monster, { type: 'goblin', count: 3 });
  });

  it('неизвестный результат: копия state без изменений', () => {
    const state = enterMonsterBattle({ to: { x: 4, y: 2 } });
    const before = snapshot(state);

    for (const result of ['draw', undefined, 'attacker_wins_v2']) {
      const next = finishBattle(state, state.battle, result);
      assert.notEqual(next, state);
      assert.deepEqual(snapshot(next), before, `result=${String(result)}`);
    }
    assert.deepEqual(snapshot(state), before);
  });
});


describe('applyAction: найм и состав армии', () => {
  it('пустая армия: найм создаёт новый стек', () => {
    const state = stateWith((s) => {
      s.players[0].hasBarracks = true;
      s.players[0].hero.army = [];
    });
    const res = applyAction(state, 'p1', { type: 'recruit_pikeman' });
    assert.equal(res.ok, true);
    assert.deepEqual(player(res.state, 'p1').hero.army, [{ type: 'pikeman', count: 1 }]);
  });

  it('новый тип стека добавляется в конец армии, порядок существующих сохраняется', () => {
    const state = stateWith((s) => {
      s.players[0].hasBarracks = true;
      s.players[0].hero.army = [{ type: 'archer', count: 2 }];
    });

    const withPikeman = applyAction(state, 'p1', { type: 'recruit_pikeman' });
    assert.deepEqual(player(withPikeman.state, 'p1').hero.army, [
      { type: 'archer', count: 2 },
      { type: 'pikeman', count: 1 },
    ]);

    const withArcher = applyAction(state, 'p1', { type: 'recruit_archer' });
    assert.deepEqual(player(withArcher.state, 'p1').hero.army, [{ type: 'archer', count: 3 }]);
  });
});


