'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const battle = require('../server/battle');
const engine = require('../server/engine');
const ai = require('../server/ai');
const rooms = require('../server/rooms');

const ROOT = path.resolve(__dirname, '..');

function makeState(p1Army, p2Army) {
  const state = engine.createInitialState('m1-test');
  state.players.find((p) => p.id === 'p1').hero.army = p1Army.map((s) => ({ ...s }));
  state.players.find((p) => p.id === 'p2').hero.army = p2Army.map((s) => ({ ...s }));
  return state;
}

function makePvp(p1Army, p2Army, rules = 'm1') {
  const state = makeState(p1Army, p2Army);
  const options = rules ? { rules } : {};
  return battle.createBattle(state, 'p1', 'p2', null, options);
}

function unitOf(b, owner, type = null) {
  return b.units.find((u) => u.owner === owner && (!type || u.type === type));
}

function adjacent(b, type1 = 'pikeman', type2 = 'pikeman') {
  const a = unitOf(b, 'p1', type1);
  const d = unitOf(b, 'p2', type2);
  a.pos = { x: 2, y: 3 };
  d.pos = { x: 3, y: 3 };
  return { a, d };
}

const rollLuck = (luck, morale = 99) => (kind) => (kind === 'luck' ? luck : morale);

test('M1: чистый бросок детерминирован, в диапазоне 0..99 и даёт ~15% попаданий', () => {
  const input = { seq: 7, round: 2, unitId: 'p1_pikeman_0', kind: 'luck' };
  assert.equal(battle.rollBattleProc(input), battle.rollBattleProc({ ...input }));
  assert.notEqual(
    battle.rollBattleProc(input),
    battle.rollBattleProc({ ...input, kind: 'morale' })
  );
  let hits = 0;
  for (let seq = 0; seq < 1000; seq++) {
    const roll = battle.rollBattleProc({ ...input, seq });
    assert.ok(Number.isInteger(roll) && roll >= 0 && roll < 100);
    if (roll < battle.LUCK_CHANCE) hits += 1;
  }
  assert.ok(hits >= 90 && hits <= 210, `ожидалось около 15%, получено ${hits}`);
  assert.equal(battle.LUCK_MULTIPLIER, 1.5);
  assert.equal(battle.LUCK_CHANCE, 15);
  assert.equal(battle.MORALE_CHANCE, 15);
  assert.equal(battle.luckyDamage(2), 3);
  assert.equal(battle.luckyDamage(1), 1);
});

test('M1: base-профиль не добавляет поля и не срабатывает даже при броске 0', () => {
  const b = makePvp([{ type: 'pikeman', count: 2 }], [{ type: 'pikeman', count: 10 }], null);
  assert.equal(Object.prototype.hasOwnProperty.call(b, 'm1'), false);
  adjacent(b);
  const res = battle.applyBattleAction(b, 'p1', { type: 'attack', unitId: b.currentUnitId, targetId: unitOf(b, 'p2').id }, { roll: () => 0 });
  assert.equal(res.ok, true);
  assert.equal(unitOf(res.battle, 'p2').count, 8); // base-урон 2, не 3
  assert.equal(res.action, undefined); // форма ответа base прежняя — без поля action
  assert.equal(Object.prototype.hasOwnProperty.call(res.battle, 'm1'), false);
});

test('M1: Удача умножает урон на 1.5 с округлением вниз и ставит luck: true', () => {
  const b = makePvp([{ type: 'pikeman', count: 2 }], [{ type: 'pikeman', count: 10 }]);
  adjacent(b);
  const targetId = unitOf(b, 'p2').id;
  const hit = battle.applyBattleAction(b, 'p1', { type: 'attack', unitId: b.currentUnitId, targetId }, { roll: rollLuck(0) });
  assert.equal(hit.action.luck, true);
  assert.equal(hit.action.morale, undefined);
  assert.equal(unitOf(hit.battle, 'p2').count, 7); // floor(2 * 1.5) = 3
  assert.equal(hit.battle.m1.seq, 1);

  const b2 = makePvp([{ type: 'pikeman', count: 2 }], [{ type: 'pikeman', count: 10 }]);
  adjacent(b2);
  const miss = battle.applyBattleAction(b2, 'p1', { type: 'attack', unitId: b2.currentUnitId, targetId }, { roll: rollLuck(15) });
  assert.equal(miss.action.luck, undefined);
  assert.equal(unitOf(miss.battle, 'p2').count, 8);
});

test('M1: Удача применяется после штрафа стрелка вполсилы', () => {
  const b = makePvp([{ type: 'archer', count: 4 }], [{ type: 'pikeman', count: 30 }]);
  const { a, d } = adjacent(b, 'archer', 'pikeman');
  const base = battle.damageAgainst(a, d, true);
  assert.ok(base >= 2);
  const res = battle.applyBattleAction(
    b,
    'p1',
    { type: 'attack', unitId: a.id, targetId: d.id },
    { roll: rollLuck(0) }
  );
  assert.equal(res.action.luck, true);
  assert.equal(unitOf(res.battle, 'p2').count, 30 - Math.floor(base * 1.5));
});

test('M1: критический удар убивает цель до ответного удара', () => {
  const b = makePvp([{ type: 'pikeman', count: 2 }], [{ type: 'pikeman', count: 3 }]);
  adjacent(b);
  const attacker = unitOf(b, 'p1');
  const res = battle.applyBattleAction(
    b,
    'p1',
    { type: 'attack', unitId: attacker.id, targetId: unitOf(b, 'p2').id },
    { roll: rollLuck(0) }
  );
  assert.equal(res.action.luck, true);
  assert.equal(unitOf(res.battle, 'p2'), undefined);
  assert.equal(unitOf(res.battle, 'p1').count, 2); // ответного урона нет
  assert.equal(res.ended, 'attacker_wins');
});

test('M1: заклинания не критуют и не дают Боевой дух', () => {
  const b = makePvp([{ type: 'pikeman', count: 5 }], [{ type: 'pikeman', count: 10 }]);
  const targetId = unitOf(b, 'p2').id;
  const res = battle.applyBattleAction(
    b,
    'p1',
    { type: 'spell', unitId: b.currentUnitId, spell: 'fireball', targetId },
    { roll: () => 0 }
  );
  assert.equal(res.ok, true);
  assert.equal(res.action.luck, undefined);
  assert.equal(res.action.morale, undefined);
  assert.equal(unitOf(res.battle, 'p2').count, 7); // ровно урон fireball = 3
});

test('M1: нейтралы не получают Удачу и Боевой дух даже при броске 0', () => {
  const state = makeState([{ type: 'pikeman', count: 10 }], []);
  const neutralBattle = battle.createBattle(
    state,
    'p1',
    'neutral',
    { monster: { type: 'goblin', count: 20 } },
    { rules: 'm1' }
  );
  const p1Unit = unitOf(neutralBattle, 'p1');
  const neutral = unitOf(neutralBattle, 'neutral');
  const first = battle.applyBattleAction(
    neutralBattle,
    'p1',
    { type: 'wait', unitId: p1Unit.id },
    { roll: () => 0 }
  );
  assert.equal(first.action.morale, undefined);
  assert.equal(first.battle.currentUnitId, neutral.id);
  const move = battle.applyBattleAction(
    first.battle,
    'neutral',
    { type: 'move', unitId: neutral.id, to: { x: 6, y: 3 } },
    { roll: () => 0 }
  );
  assert.equal(move.ok, true);
  assert.equal(move.action.morale, undefined);
  assert.equal(move.action.luck, undefined);
});

test('M1: Боевой дух даёт дополнительную активацию, но не более раза за раунд', () => {
  const b = makePvp([{ type: 'pikeman', count: 10 }], [{ type: 'pikeman', count: 10 }]);
  const p1Unit = b.currentUnitId;
  const p2Unit = unitOf(b, 'p2').id;
  const roll = (kind, input) =>
    kind === 'morale' && String(input.unitId).startsWith('p2') ? 99 : 0;

  const first = battle.applyBattleAction(b, 'p1', { type: 'move', unitId: p1Unit, to: { x: 1, y: 3 } }, { roll });
  assert.equal(first.action.morale, true);
  assert.equal(first.battle.currentUnitId, p1Unit);
  assert.equal(first.battle.round, 1);
  assert.equal(unitOf(first.battle, 'p1').hasMoved, false);
  assert.equal(unitOf(first.battle, 'p1').hasActed, false);

  const second = battle.applyBattleAction(first.battle, 'p1', { type: 'move', unitId: p1Unit, to: { x: 2, y: 3 } }, { roll });
  assert.equal(second.action.morale, undefined); // лимит раунда исчерпан
  assert.equal(second.battle.currentUnitId, p2Unit);
  assert.equal(second.battle.round, 1);

  const p2Move = battle.applyBattleAction(second.battle, 'p2', { type: 'move', unitId: p2Unit, to: { x: 6, y: 3 } }, { roll });
  assert.equal(p2Move.action.morale, undefined);
  assert.equal(p2Move.battle.round, 2);
  assert.equal(p2Move.battle.currentUnitId, p1Unit);

  const nextRound = battle.applyBattleAction(p2Move.battle, 'p1', { type: 'move', unitId: p1Unit, to: { x: 3, y: 3 } }, { roll });
  assert.equal(nextRound.action.morale, true);
  assert.equal(nextRound.battle.round, 2);
  assert.equal(nextRound.battle.currentUnitId, p1Unit);
});

test('M1: Боевой дух срабатывает после атаки и не срабатывает при завершении боя или гибели', () => {
  const b = makePvp([{ type: 'pikeman', count: 2 }], [{ type: 'pikeman', count: 3 }]);
  const { a, d } = adjacent(b);
  const afterAttack = battle.applyBattleAction(
    b,
    'p1',
    { type: 'attack', unitId: a.id, targetId: d.id },
    { roll: rollLuck(99, 0) }
  );
  assert.equal(afterAttack.action.morale, true);
  assert.equal(afterAttack.battle.currentUnitId, a.id);

  const final = makePvp([{ type: 'pikeman', count: 10 }], [{ type: 'pikeman', count: 1 }]);
  const f = adjacent(final);
  const finalRes = battle.applyBattleAction(
    final,
    'p1',
    { type: 'attack', unitId: f.a.id, targetId: f.d.id },
    { roll: rollLuck(99, 0) }
  );
  assert.equal(finalRes.ended, 'attacker_wins');
  assert.equal(finalRes.action.morale, undefined);

  const doomed = makePvp([{ type: 'pikeman', count: 1 }], [{ type: 'pikeman', count: 10 }]);
  const pair = adjacent(doomed);
  const deadRes = battle.applyBattleAction(
    doomed,
    'p1',
    { type: 'attack', unitId: pair.a.id, targetId: pair.d.id },
    { roll: rollLuck(99, 0) }
  );
  assert.equal(unitOf(deadRes.battle, 'p1'), undefined);
  assert.equal(deadRes.action.morale, undefined);
});

test('M1: защита, ожидание и заклинания не дают Боевой дух', () => {
  for (const type of ['defend', 'wait']) {
    const b = makePvp([{ type: 'pikeman', count: 5 }], [{ type: 'pikeman', count: 5 }]);
    const res = battle.applyBattleAction(b, 'p1', { type, unitId: b.currentUnitId }, { roll: () => 0 });
    assert.equal(res.action.morale, undefined);
    assert.equal(res.action.luck, undefined);
  }
});

test('M1: клиентские флаги не принимаются на веру, счётчик действий растёт', () => {
  const b = makePvp([{ type: 'pikeman', count: 2 }], [{ type: 'pikeman', count: 10 }]);
  adjacent(b);
  const spoof = {
    type: 'attack',
    unitId: b.currentUnitId,
    targetId: unitOf(b, 'p2').id,
    luck: true,
    morale: true,
  };
  const res = battle.applyBattleAction(b, 'p1', spoof, { roll: () => 99 });
  assert.equal(res.action.luck, undefined);
  assert.equal(res.action.morale, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(res.action, 'luck'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(res.action, 'morale'), false);
  assert.equal(res.action.targetId, spoof.targetId);
  assert.equal(res.battle.m1.seq, 1);
});

test('M1: одинаковый бой и одинаковый seq дают одинаковый результат (replay)', () => {
  const make = () => {
    const b = makePvp([{ type: 'pikeman', count: 6 }], [{ type: 'pikeman', count: 9 }]);
    adjacent(b);
    return b;
  };
  const b1 = make();
  const b2 = make();
  const action = { type: 'attack', unitId: b1.currentUnitId, targetId: unitOf(b1, 'p2').id };
  const r1 = battle.applyBattleAction(b1, 'p1', action);
  const r2 = battle.applyBattleAction(b2, 'p1', action);
  assert.deepEqual(r1, r2);
});

test('M1: engine включает m1 только по явному battleRules, иначе база', () => {
  const state = engine.createInitialState('m1-engine');
  const base = engine.applyAction(state, 'p1', { type: 'move_hero', to: { x: 4, y: 2 } });
  assert.equal(base.ok, true);
  assert.equal(base.state.phase, 'battle');
  assert.equal(Object.prototype.hasOwnProperty.call(base.state.battle, 'm1'), false);

  const m1 = engine.applyAction(state, 'p1', { type: 'move_hero', to: { x: 4, y: 2 } }, { battleRules: 'm1' });
  assert.equal(m1.ok, true);
  assert.deepEqual(m1.state.battle.m1, { seq: 0, moraleRounds: {} });
});

test('M1: комната запрашивает m1 через rulesVersion и сохраняет его в снапшоте', () => {
  const base = rooms.joinRoom('m1-base-room', 'socket-b1', 'session-b1', {});
  assert.equal(base.error, undefined);
  assert.equal(base.room.rulesVersion, undefined);

  const m1 = rooms.joinRoom('m1-room', 'socket-m1', 'session-m1', { rulesVersion: 1 });
  assert.equal(m1.error, undefined);
  assert.equal(m1.room.rulesVersion, 1);
  const exported = rooms.exportRooms().find((entry) => entry.roomId === 'm1-room');
  assert.equal(exported.rulesVersion, 1);
  const baseExported = rooms.exportRooms().find((entry) => entry.roomId === 'm1-base-room');
  assert.equal(Object.prototype.hasOwnProperty.call(baseExported, 'rulesVersion'), false);
});

test('M1: ИИ p2 получает дополнительное действие по Боевому духу и завершает цикл', () => {
  const b = makePvp([{ type: 'pikeman', count: 20 }], [{ type: 'archer', count: 10 }]);
  const p1Unit = unitOf(b, 'p1');
  const p2Unit = unitOf(b, 'p2');
  p1Unit.pos = { x: 2, y: 3 };
  p2Unit.pos = { x: 4, y: 3 }; // дистанция 2: выстрел без ответного удара
  b.currentUnitId = p2Unit.id;

  let chosenSeq = null;
  for (let seq = 1; seq < 300; seq++) {
    const roll = battle.rollBattleProc({ seq, round: 1, unitId: p2Unit.id, kind: 'morale' });
    if (roll < battle.MORALE_CHANCE) {
      chosenSeq = seq;
      break;
    }
  }
  assert.ok(chosenSeq !== null);
  b.m1.seq = chosenSeq - 1;

  const res = ai.runAiBattleTurn(b, 'p2');
  assert.equal(res.ok, true);
  assert.ok(res.actions.length >= 2);
  assert.equal(res.actions[0].morale, true);
  assert.equal(res.actions[0].unitId, p2Unit.id);
  assert.equal(res.actions[1].unitId, p2Unit.id);
});

test('M1: клиентский план, подписи RU/EN и журнал понимают флаги проки', async () => {
  const planMod = await import(pathToFileURL(path.join(ROOT, 'public/battle_plan.js')).href);
  const i18n = await import(pathToFileURL(path.join(ROOT, 'public/i18n.js')).href);
  const messages = await import(pathToFileURL(path.join(ROOT, 'public/messages_ru.js')).href);

  const prev = {
    units: [{ id: 'u1', owner: 'p1', pos: { x: 1, y: 1 }, count: 5 }],
  };
  const next = {
    units: [{ id: 'u1', owner: 'p1', pos: { x: 1, y: 1 }, count: 5 }],
  };
  const plan = planMod.planBattleTransition(prev, next, [
    { type: 'move', unitId: 'u1', to: { x: 1, y: 1 }, luck: true, morale: true },
  ]);
  assert.equal(plan.hasProcs, true);
  assert.deepEqual(plan.procs.map((p) => p.kind), ['luck', 'morale']);
  assert.equal(plan.procs[0].unitId, 'u1');
  assert.deepEqual(plan.procs[0].pos, { x: 1, y: 1 });
  assert.ok(planMod.battleTransitionDurationMs(plan) >= planMod.PROC_ANIM_MS);
  assert.ok(planMod.battleTransitionDurationMs(plan) <= planMod.FINAL_BLOW_BUDGET_MS);

  assert.equal(i18n.t('battle.luck', {}, 'ru'), 'Удача! ×1.5');
  assert.equal(i18n.t('battle.morale', {}, 'ru'), 'Боевой дух!');
  assert.equal(i18n.t('battle.luck', {}, 'en'), 'Luck! ×1.5');
  assert.equal(i18n.t('battle.morale', {}, 'en'), 'Morale!');
  assert.equal(messages.actionPhrase({ type: 'attack' }, { lang: 'ru' }), 'Атака');
  assert.equal(
    messages.actionPhrase({ type: 'attack', luck: true, morale: true }, { lang: 'ru' }),
    'Атака · Удача! ×1.5 · Боевой дух!'
  );
  assert.equal(
    messages.actionPhrase({ type: 'attack', luck: true }, { lang: 'en' }),
    'Attack · Luck! ×1.5'
  );

  const clientSrc = fs.readFileSync(path.join(ROOT, 'public/client.js'), 'utf8');
  assert.match(clientSrc, /battle\.luck/);
  assert.match(clientSrc, /battle\.morale/);
  assert.match(clientSrc, /fx\.flashes/);
  const battleSrc = fs.readFileSync(path.join(ROOT, 'server/battle.js'), 'utf8');
  assert.doesNotMatch(battleSrc, /Math\s*\.\s*random\s*\(/);
  const planSrc = fs.readFileSync(path.join(ROOT, 'public/battle_plan.js'), 'utf8');
  assert.doesNotMatch(planSrc, /Math\s*\.\s*random\s*\(/);
});
