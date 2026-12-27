// Автотесты ступени G1.1: очки перемещения героя на карте (server/engine.js).
// MAX_MOVE_POINTS = 8 — запас на ход игрока; MOVE_RANGE = 5 — максимум одного перехода.
// Любой успешный move_hero (обычный ход, старт PvP-боя или боя с монстром) списывает
// манхэттен-дистанцию; end_turn восстанавливает 8 только завершившему ход герою.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { createInitialState, applyAction, finishBattle } = require('../server/engine');
const { applyBattleAction } = require('../server/battle');

function player(state, id) {
  return state.players.find((p) => p.id === id);
}

function snapshot(value) {
  return JSON.parse(JSON.stringify(value));
}

describe('G1.1: старт и обычные ходы (бюджет 8)', () => {
  it('createInitialState: movePoints = 8 у обоих героев', () => {
    const state = createInitialState('g1-init');
    assert.equal(player(state, 'p1').hero.movePoints, 8);
    assert.equal(player(state, 'p2').hero.movePoints, 8);
  });

  it('ход на 5 → остаток 3; следующий ход на 4 → not_enough_moves, state не мутирован', () => {
    const state = createInitialState('g1-spend');
    const first = applyAction(state, 'p1', { type: 'move_hero', to: { x: 6, y: 1 } });
    assert.equal(first.ok, true, first.reason);
    assert.equal(player(first.state, 'p1').hero.movePoints, 3);
    assert.equal(player(first.state, 'p2').hero.movePoints, 8);
    assert.deepEqual(player(first.state, 'p1').hero.pos, { x: 6, y: 1 });

    const before = snapshot(first.state);
    const second = applyAction(first.state, 'p1', { type: 'move_hero', to: { x: 10, y: 1 } });
    assert.deepEqual(second, { ok: false, reason: 'not_enough_moves' });
    assert.deepEqual(snapshot(first.state), before);
    assert.deepEqual(player(first.state, 'p1').hero.pos, { x: 6, y: 1 });
    assert.equal(player(first.state, 'p1').hero.movePoints, 3);
  });

  it('точное попадание в бюджет: 5 + 3 = 8 → успех, остаток 0; далее ход на 1 запрещён', () => {
    const state = createInitialState('g1-exact');
    const first = applyAction(state, 'p1', { type: 'move_hero', to: { x: 6, y: 1 } });
    assert.equal(first.ok, true, first.reason);
    assert.equal(player(first.state, 'p1').hero.movePoints, 3);

    const second = applyAction(first.state, 'p1', { type: 'move_hero', to: { x: 9, y: 1 } });
    assert.equal(second.ok, true, second.reason);
    assert.equal(player(second.state, 'p1').hero.movePoints, 0);
    assert.deepEqual(player(second.state, 'p1').hero.pos, { x: 9, y: 1 });
    assert.equal(second.state.actionSeq, 2);

    const third = applyAction(second.state, 'p1', { type: 'move_hero', to: { x: 10, y: 1 } });
    assert.deepEqual(third, { ok: false, reason: 'not_enough_moves' });
  });

  it('too_far приоритетнее not_enough_moves: ход на 6 при остатке 3 → too_far', () => {
    const state = createInitialState('g1-priority');
    const first = applyAction(state, 'p1', { type: 'move_hero', to: { x: 6, y: 1 } });
    assert.equal(first.ok, true, first.reason);
    assert.equal(player(first.state, 'p1').hero.movePoints, 3);

    // от (6,1) до (12,1) — 6 > MOVE_RANGE 5 и > остатка 3
    const res = applyAction(first.state, 'p1', { type: 'move_hero', to: { x: 12, y: 1 } });
    assert.deepEqual(res, { ok: false, reason: 'too_far' });

    // с полным запасом 9 клеток тоже too_far (ограничение MOVE_RANGE, не бюджета)
    const far = applyAction(state, 'p1', { type: 'move_hero', to: { x: 10, y: 1 } });
    assert.deepEqual(far, { ok: false, reason: 'too_far' });
  });
});

describe('G1.1: end_turn и восстановление очков', () => {
  it('end_turn после 5 + 3 восстанавливает 8; после круга p1 снова может идти', () => {
    let state = createInitialState('g1-reset');
    state = applyAction(state, 'p1', { type: 'move_hero', to: { x: 6, y: 1 } }).state;
    state = applyAction(state, 'p1', { type: 'move_hero', to: { x: 9, y: 1 } }).state;
    assert.equal(player(state, 'p1').hero.movePoints, 0);

    const endP1 = applyAction(state, 'p1', { type: 'end_turn' });
    assert.equal(endP1.ok, true);
    assert.equal(player(endP1.state, 'p1').hero.movePoints, 8);
    assert.equal(player(endP1.state, 'p2').hero.movePoints, 8);
    assert.equal(endP1.state.currentPlayerId, 'p2');

    const endP2 = applyAction(endP1.state, 'p2', { type: 'end_turn' });
    assert.equal(endP2.ok, true);
    assert.equal(endP2.state.currentPlayerId, 'p1');

    // герой остаётся в (9,1); ход обратно в (6,1) — дистанция 3, остаток 8 − 3 = 5
    const again = applyAction(endP2.state, 'p1', { type: 'move_hero', to: { x: 6, y: 1 } });
    assert.equal(again.ok, true, again.reason);
    assert.equal(player(again.state, 'p1').hero.movePoints, 5);
  });

  it('end_turn сбрасывает очки только завершившему ход игроку', () => {
    const p1Turn = createInitialState('g1-only-p1');
    p1Turn.players[0].hero.movePoints = 3;
    p1Turn.players[1].hero.movePoints = 2;
    const afterP1 = applyAction(p1Turn, 'p1', { type: 'end_turn' });
    assert.equal(player(afterP1.state, 'p1').hero.movePoints, 8);
    assert.equal(player(afterP1.state, 'p2').hero.movePoints, 2);

    const p2Turn = createInitialState('g1-only-p2');
    p2Turn.currentPlayerId = 'p2';
    p2Turn.players[0].hero.movePoints = 5;
    p2Turn.players[1].hero.movePoints = 2;
    const afterP2 = applyAction(p2Turn, 'p2', { type: 'end_turn' });
    assert.equal(player(afterP2.state, 'p2').hero.movePoints, 8);
    assert.equal(player(afterP2.state, 'p1').hero.movePoints, 5);
  });
});

describe('G1.1: старые снапшоты без movePoints', () => {
  it('отсутствующее поле трактуется как 8: 3 + 5 = 8 допустимо, затем not_enough_moves', () => {
    const state = createInitialState('g1-legacy-missing');
    delete state.players[0].hero.movePoints;

    const first = applyAction(state, 'p1', { type: 'move_hero', to: { x: 4, y: 1 } });
    assert.equal(first.ok, true, first.reason);
    assert.equal(player(first.state, 'p1').hero.movePoints, 5);

    const second = applyAction(first.state, 'p1', { type: 'move_hero', to: { x: 9, y: 1 } });
    assert.equal(second.ok, true, second.reason);
    assert.equal(player(second.state, 'p1').hero.movePoints, 0);

    const third = applyAction(second.state, 'p1', { type: 'move_hero', to: { x: 10, y: 1 } });
    assert.deepEqual(third, { ok: false, reason: 'not_enough_moves' });
  });

  it('end_turn на старом снапшоте записывает movePoints = 8', () => {
    const state = createInitialState('g1-legacy-end');
    delete state.players[0].hero.movePoints;

    const res = applyAction(state, 'p1', { type: 'end_turn' });
    assert.equal(res.ok, true);
    assert.equal(player(res.state, 'p1').hero.movePoints, 8);
  });

  it('нецелое значение → фолбэк 8, отрицательное → 0', () => {
    const nonInteger = createInitialState('g1-bad-type');
    nonInteger.players[0].hero.movePoints = 'abc';
    const moved = applyAction(nonInteger, 'p1', { type: 'move_hero', to: { x: 6, y: 1 } });
    assert.equal(moved.ok, true, moved.reason);
    assert.equal(player(moved.state, 'p1').hero.movePoints, 3);

    const negative = createInitialState('g1-negative');
    negative.players[0].hero.movePoints = -2;
    const rejected = applyAction(negative, 'p1', { type: 'move_hero', to: { x: 2, y: 1 } });
    assert.deepEqual(rejected, { ok: false, reason: 'not_enough_moves' });
    assert.equal(player(negative, 'p1').hero.movePoints, -2); // входной state не мутирован
  });
});

describe('G1.1: списание при старте боя', () => {
  it('PvP: ход на тайл героя соперника списывает дистанцию, очки защитника не меняются', () => {
    const state = createInitialState('g1-pvp');
    state.players[1].hero.pos = { x: 2, y: 1 };

    const res = applyAction(state, 'p1', { type: 'move_hero', to: { x: 2, y: 1 } });
    assert.equal(res.ok, true, res.reason);
    assert.equal(res.state.phase, 'battle');
    assert.equal(res.state.battle.attackerId, 'p1');
    assert.equal(res.state.battle.defenderId, 'p2');
    assert.equal(player(res.state, 'p1').hero.movePoints, 7); // 8 − 1
    assert.equal(player(res.state, 'p2').hero.movePoints, 8);
    assert.deepEqual(player(res.state, 'p1').hero.pos, { x: 1, y: 1 });
    assert.deepEqual(player(state, 'p1').hero.pos, { x: 1, y: 1 });
    assert.equal(player(state, 'p1').hero.movePoints, 8);
  });

  it('PvP: нехватка очков отклоняет старт боя (not_enough_moves)', () => {
    const state = createInitialState('g1-pvp-short');
    state.players[0].hero.movePoints = 2;
    state.players[1].hero.pos = { x: 4, y: 1 }; // дистанция 3 > остатка 2

    const res = applyAction(state, 'p1', { type: 'move_hero', to: { x: 4, y: 1 } });
    assert.deepEqual(res, { ok: false, reason: 'not_enough_moves' });
    assert.equal(state.phase, 'adventure');
    assert.equal(state.battle, null);
  });

  it('монстр: ход на гоблина (4,2) списывает 4; после победы остаток 4 сохраняется и ограничивает ход', () => {
    const state = createInitialState('g1-monster');
    const started = applyAction(state, 'p1', { type: 'move_hero', to: { x: 4, y: 2 } });
    assert.equal(started.ok, true, started.reason);
    assert.equal(started.state.phase, 'battle');
    assert.equal(player(started.state, 'p1').hero.movePoints, 4); // 8 − 4
    assert.equal(player(started.state, 'p2').hero.movePoints, 8);

    // fireball 3 урона добивает гоблинов (3) → победа, возврат на карту
    const cast = applyBattleAction(started.state.battle, 'p1', {
      type: 'spell',
      unitId: 'p1_pikeman_0',
      spell: 'fireball',
      targetId: 'neutral_goblin_0',
    });
    assert.equal(cast.ok, true, cast.reason);
    assert.equal(cast.ended, 'attacker_wins');

    const over = finishBattle(started.state, cast.battle, cast.ended);
    assert.equal(over.phase, 'adventure');
    assert.deepEqual(player(over, 'p1').hero.pos, { x: 4, y: 2 });
    assert.equal(player(over, 'p1').hero.movePoints, 4); // finishBattle не восстанавливает очки

    // 5 клеток при остатке 4 → not_enough_moves (хотя MOVE_RANGE = 5)
    const tooMany = applyAction(over, 'p1', { type: 'move_hero', to: { x: 9, y: 2 } });
    assert.deepEqual(tooMany, { ok: false, reason: 'not_enough_moves' });

    // ровно 4 клетки → успех, остаток 0
    const last = applyAction(over, 'p1', { type: 'move_hero', to: { x: 8, y: 2 } });
    assert.equal(last.ok, true, last.reason);
    assert.equal(player(last.state, 'p1').hero.movePoints, 0);
    assert.deepEqual(player(last.state, 'p1').hero.pos, { x: 8, y: 2 });
  });

  it('монстр: при мгновенном gameOver (пустая армия) дистанция всё равно списана', () => {
    const state = createInitialState('g1-monster-instant');
    state.players[0].hero.army = [];

    const res = applyAction(state, 'p1', { type: 'move_hero', to: { x: 4, y: 2 } });
    assert.equal(res.ok, true, res.reason);
    assert.equal(res.state.phase, 'gameOver');
    assert.equal(res.state.winnerId, 'neutral');
    assert.equal(res.state.actionSeq, 2); // move_hero + finishBattle
    assert.equal(player(res.state, 'p1').hero.movePoints, 4);
  });
});
