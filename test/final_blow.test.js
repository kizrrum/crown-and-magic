// Автотесты ступени E, шаг E3: финальный удар боя (finalBattle).
// Проверяют чистый модуль public/battle_plan.js (ES-модуль; в Node импортируется через
// require(esm) — Node 20.19+/22+), бюджет анимации ≤ FINAL_BLOW_BUDGET_MS (400 мс),
// связку с реальными правилами server/battle.js и детерминированность рендера
// (никакого Math.random в визуальных модулях).

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const battleLogic = require('../server/battle');

// public/*.js — ES-модули; на старых Node без require(esm) сьют пропускается.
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

// Статы юнитов из правил (server/battle.js): единая таблица UNIT_TYPES (ступень E4).
const STATS = {
  pikeman: { hp: 5, damage: 5, attack: 5, defense: 5, initiative: 6, range: 1, moveRange: 3 },
  archer: { hp: 4, damage: 5, attack: 6, defense: 3, initiative: 8, range: 3, moveRange: 3 },
  goblin: { hp: 3, damage: 3, attack: 4, defense: 2, initiative: 4, range: 1, moveRange: 3 },
};

function mkUnit({ id, owner, type, count, pos }) {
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
    initiative: stats.initiative,
    range: stats.range,
    moveRange: stats.moveRange,
    hasMoved: false,
    hasActed: false,
    // Ступень G2: флаги тактики боя (ответный удар 1 раз за раунд, «Оборона» +2 к защите)
    retaliated: false,
    defending: false,
  };
}

// Минимальный BattleState: для diff/плана важны units (+stats), для правил — ещё очередь и мана.
function battleOf(units, overrides = {}) {
  return {
    grid: { width: 8, height: 6 },
    attackerId: 'p1',
    defenderId: 'p2',
    units,
    currentUnitId: units[0] ? units[0].id : null,
    round: 3,
    mana: { p1: 6, p2: 6 },
    ...overrides,
  };
}

function p1Pike(count, pos) {
  return mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count, pos });
}

function p2Pike(count, pos) {
  return mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count, pos });
}

function archer(count, pos, owner = 'neutral') {
  return mkUnit({ id: `${owner}_archer_0`, owner, type: 'archer', count, pos });
}

describe('финальный удар боя: план анимации (public/battle_plan.js)', { skip: SKIP_PLAN }, () => {
  it('ближний бой: убивающая атака → hit.gone, выпад в сторону цели, 300 мс ≤ 400', () => {
    const prev = battleOf([p1Pike(7, { x: 3, y: 3 }), p2Pike(7, { x: 4, y: 3 })]);
    const next = battleOf([p1Pike(7, { x: 3, y: 3 })]);
    const actions = [{ type: 'attack', unitId: 'p1_pikeman_0', targetId: 'p2_pikeman_0' }];

    const p = plan.planBattleTransition(prev, next, actions);

    assert.equal(p.hasHits, true);
    assert.equal(p.hasMoves, false);
    assert.equal(p.hasRangedFx, false);
    assert.deepEqual(p.projectiles, []);

    assert.equal(p.diff.hits.length, 1);
    const hit = p.diff.hits[0];
    assert.equal(hit.targetId, 'p2_pikeman_0');
    assert.equal(hit.targetOwner, 'p2');
    assert.equal(hit.gone, true);
    assert.equal(hit.delta, 7);
    assert.deepEqual(hit.pos, { x: 4, y: 3 });
    assert.equal(hit.attackerId, 'p1_pikeman_0');
    assert.deepEqual(hit.dir, { x: 1, y: 0 });

    assert.deepEqual(p.hitMeta.get('p2_pikeman_0'), { actorId: 'p1_pikeman_0', kind: 'melee' });
    assert.equal(plan.battleTransitionDurationMs(p), plan.ATTACK_ANIM_MS);
    assert.ok(plan.battleTransitionDurationMs(p) <= plan.FINAL_BLOW_BUDGET_MS);
  });

  it('заклинание: файрбол добивает стек → снаряд spell от кастера к цели, 380 мс ≤ 400', () => {
    const prev = battleOf([p1Pike(7, { x: 3, y: 3 }), p2Pike(3, { x: 4, y: 3 })]);
    const next = battleOf([p1Pike(7, { x: 3, y: 3 })]);
    const actions = [
      { type: 'spell', unitId: 'p1_pikeman_0', spell: 'fireball', targetId: 'p2_pikeman_0' },
    ];

    const p = plan.planBattleTransition(prev, next, actions);

    assert.equal(p.hasHits, true);
    assert.equal(p.hasRangedFx, true);
    assert.equal(p.diff.hits[0].gone, true);
    assert.equal(p.diff.hits[0].delta, 3);
    assert.deepEqual(p.hitMeta.get('p2_pikeman_0'), { actorId: 'p1_pikeman_0', kind: 'spell' });
    // координаты в пикселях: центры клеток (3,3) → (4,3), клетка 64px
    assert.deepEqual(p.projectiles, [
      { fromX: 224, fromY: 224, toX: 288, toY: 224, kind: 'spell' },
    ]);
    assert.equal(plan.battleTransitionDurationMs(p), plan.SPELL_ANIM_MS);
    assert.ok(plan.battleTransitionDurationMs(p) <= plan.FINAL_BLOW_BUDGET_MS);
  });

  it('стрелок: выстрел добивает стек героя → снаряд arrow, 340 мс ≤ 400', () => {
    const prev = battleOf([p1Pike(2, { x: 3, y: 3 }), archer(2, { x: 4, y: 3 })], {
      defenderId: 'neutral',
    });
    const next = battleOf([archer(2, { x: 4, y: 3 })], { defenderId: 'neutral' });
    const actions = [{ type: 'attack', unitId: 'neutral_archer_0', targetId: 'p1_pikeman_0' }];

    const p = plan.planBattleTransition(prev, next, actions);

    assert.equal(p.hasHits, true);
    assert.equal(p.hasRangedFx, true);
    const hit = p.diff.hits[0];
    assert.equal(hit.targetId, 'p1_pikeman_0');
    assert.equal(hit.gone, true);
    assert.equal(hit.delta, 2);
    assert.equal(hit.attackerId, 'neutral_archer_0');
    assert.deepEqual(hit.dir, { x: -1, y: 0 });
    assert.deepEqual(p.hitMeta.get('p1_pikeman_0'), {
      actorId: 'neutral_archer_0',
      kind: 'ranged',
    });
    assert.deepEqual(p.projectiles, [
      { fromX: 288, fromY: 224, toX: 224, toY: 224, kind: 'arrow' },
    ]);
    assert.equal(plan.battleTransitionDurationMs(p), plan.RANGED_ANIM_MS);
    assert.ok(plan.battleTransitionDurationMs(p) <= plan.FINAL_BLOW_BUDGET_MS);
  });

  it('авто-ход нейтрала (move + attack) в одном переходе: есть и moves, и hits', () => {
    const prev = battleOf([p1Pike(2, { x: 3, y: 3 }), archer(2, { x: 6, y: 3 })], {
      defenderId: 'neutral',
    });
    const next = battleOf([archer(2, { x: 4, y: 3 })], { defenderId: 'neutral' });
    const actions = [
      { type: 'move', unitId: 'neutral_archer_0', to: { x: 4, y: 3 } },
      { type: 'attack', unitId: 'neutral_archer_0', targetId: 'p1_pikeman_0' },
    ];

    const p = plan.planBattleTransition(prev, next, actions);

    assert.equal(p.hasMoves, true);
    assert.equal(p.hasHits, true);
    assert.deepEqual(p.diff.moves, [
      { unitId: 'neutral_archer_0', from: { x: 6, y: 3 }, to: { x: 4, y: 3 } },
    ]);
    assert.equal(p.diff.hits[0].gone, true);
    assert.equal(p.hitMeta.get('p1_pikeman_0').kind, 'ranged');
    // снаряд летит уже с новой позиции стрелка
    assert.deepEqual(p.projectiles, [
      { fromX: 288, fromY: 224, toX: 224, toY: 224, kind: 'arrow' },
    ]);
    assert.equal(plan.battleTransitionDurationMs(p), plan.RANGED_ANIM_MS);
    assert.ok(plan.battleTransitionDurationMs(p) <= plan.FINAL_BLOW_BUDGET_MS);
  });

  it('без изменений в бою: нет ни hits, ни moves → быстрый путь (≤ 400 мс)', () => {
    const prev = battleOf([p1Pike(7, { x: 3, y: 3 }), p2Pike(7, { x: 4, y: 3 })]);
    const next = battleOf([p1Pike(7, { x: 3, y: 3 }), p2Pike(7, { x: 4, y: 3 })], {
      currentUnitId: 'p2_pikeman_0',
    });

    const p = plan.planBattleTransition(prev, next, [{ type: 'wait', unitId: 'p1_pikeman_0' }]);

    assert.equal(p.hasHits, false);
    assert.equal(p.hasMoves, false);
    assert.equal(plan.battleTransitionDurationMs(p), plan.BATTLE_MOVE_ANIM_MS);
    assert.ok(plan.battleTransitionDurationMs(p) <= plan.FINAL_BLOW_BUDGET_MS);
  });
});

describe('финальный удар боя: связка с реальными правилами server/battle.js', { skip: SKIP_PLAN }, () => {
  it('PvP: атака насмерть (attacker_wins) → план melee ≤ 400 мс', () => {
    const prev = battleOf([p1Pike(7, { x: 3, y: 3 }), p2Pike(7, { x: 4, y: 3 })], {
      currentUnitId: 'p1_pikeman_0',
      round: 3,
      mana: { p1: 6, p2: 6 },
    });
    const action = { type: 'attack', unitId: 'p1_pikeman_0', targetId: 'p2_pikeman_0' };

    const res = battleLogic.applyBattleAction(prev, 'p1', action);
    assert.equal(res.ok, true);
    assert.equal(res.ended, 'attacker_wins');
    // 7 × damage 5 × attack 5 = 175; цель: defense 5 × hp 5 = 25 → floor(175 / 25) = 7 → 7 − 7 = 0 → стек удалён
    assert.deepEqual(
      res.battle.units.map((u) => [u.id, u.count]),
      [['p1_pikeman_0', 7]]
    );

    const p = plan.planBattleTransition(prev, res.battle, [action]);
    assert.equal(p.hasHits, true);
    assert.equal(p.diff.hits.length, 1);
    assert.equal(p.diff.hits[0].targetId, 'p2_pikeman_0');
    assert.equal(p.diff.hits[0].gone, true);
    assert.equal(p.diff.hits[0].delta, 7);
    assert.equal(p.hitMeta.get('p2_pikeman_0').kind, 'melee');
    assert.equal(plan.battleTransitionDurationMs(p), plan.ATTACK_ANIM_MS);
    assert.ok(plan.battleTransitionDurationMs(p) <= plan.FINAL_BLOW_BUDGET_MS);
  });

  it('fireball добивает последний стек (attacker_wins) → план spell ≤ 400 мс', () => {
    const prev = battleOf([p1Pike(7, { x: 3, y: 3 }), p2Pike(3, { x: 4, y: 3 })], {
      currentUnitId: 'p1_pikeman_0',
      mana: { p1: 6, p2: 6 },
    });
    const action = {
      type: 'spell',
      unitId: 'p1_pikeman_0',
      spell: 'fireball',
      targetId: 'p2_pikeman_0',
    };

    const res = battleLogic.applyBattleAction(prev, 'p1', action);
    assert.equal(res.ok, true);
    assert.equal(res.ended, 'attacker_wins');
    assert.deepEqual(res.battle.mana, { p1: 3, p2: 6 });
    assert.deepEqual(
      res.battle.units.map((u) => u.id),
      ['p1_pikeman_0']
    );

    const p = plan.planBattleTransition(prev, res.battle, [action]);
    assert.equal(p.hasHits, true);
    assert.equal(p.diff.hits[0].gone, true);
    assert.equal(p.diff.hits[0].delta, 3);
    assert.equal(p.hitMeta.get('p2_pikeman_0').kind, 'spell');
    assert.equal(p.projectiles.length, 1);
    assert.equal(p.projectiles[0].kind, 'spell');
    assert.equal(plan.battleTransitionDurationMs(p), plan.SPELL_ANIM_MS);
    assert.ok(plan.battleTransitionDurationMs(p) <= plan.FINAL_BLOW_BUDGET_MS);
  });

  it('бюджет анимации: все виды переходов ≤ FINAL_BLOW_BUDGET_MS (400 мс)', () => {
    assert.equal(plan.FINAL_BLOW_BUDGET_MS, 400);
    for (const key of [
      'ATTACK_ANIM_MS',
      'RANGED_ANIM_MS',
      'SPELL_ANIM_MS',
      'BATTLE_MOVE_ANIM_MS',
      'HEAL_ANIM_MS', // ступень E5: лечение
    ]) {
      assert.ok(plan[key] <= plan.FINAL_BLOW_BUDGET_MS, `${key}=${plan[key]} должен быть ≤ 400`);
      assert.ok(plan[key] > 0, `${key} должен быть положительным`);
    }
    // и с запасом меньше страховочного таймаута animationLock (3000 мс)
    assert.ok(plan.FINAL_BLOW_BUDGET_MS < 3000);
  });
});

describe('финальный удар боя: детерминированный рендер и подключение в client.js', () => {
  it('Math.random() не используется в визуальных модулях; в client.js — только в sessionId', () => {
    const CALL = /Math\.random\s*\(/;
    for (const name of ['battle_plan.js', 'fx.js', 'render_battle.js', 'render_map.js', 'audio.js']) {
      assert.equal(CALL.test(readPublic(name)), false, `${name} не должен вызывать Math.random()`);
    }

    const client = readPublic('client.js');
    const sessionStart = client.indexOf('function loadOrCreateSessionId');
    const sessionEnd = client.indexOf('const sessionId = loadOrCreateSessionId');
    assert.ok(sessionStart !== -1 && sessionEnd > sessionStart, 'loadOrCreateSessionId должен быть в client.js');

    let index = client.indexOf('Math.random');
    let count = 0;
    while (index !== -1) {
      count += 1;
      assert.ok(
        index > sessionStart && index < sessionEnd,
        'Math.random допустим только в loadOrCreateSessionId (генерация sessionId)'
      );
      index = client.indexOf('Math.random', index + 1);
    }
    assert.equal(count, 1);
  });

  it('client.js: finalBattle обрабатывается в state_update и game_over через playFinalBlow', () => {
    const client = readPublic('client.js');

    assert.match(client, /from '\.\/battle_plan\.js'/, 'клиент импортирует battle_plan.js');
    assert.match(client, /function playFinalBlow\(/, 'есть playFinalBlow');
    assert.match(client, /planBattleTransition\(/, 'план боя строится в battle_plan.js');
    assert.match(client, /battleTransitionDurationMs\(/, 'длительность берётся из battle_plan.js');

    const stateUpdate = client.slice(
      client.indexOf("socket.on('state_update'"),
      client.indexOf("socket.on('battle_started'")
    );
    assert.ok(stateUpdate.length > 0);
    assert.match(stateUpdate, /payload\.finalBattle/, 'state_update читает finalBattle');
    assert.match(stateUpdate, /playFinalBlow\(/, 'state_update запускает финальный удар');

    const gameOver = client.slice(
      client.indexOf("socket.on('game_over'"),
      client.indexOf("socket.on('action_rejected'")
    );
    assert.ok(gameOver.length > 0);
    assert.match(gameOver, /payload\.finalBattle/, 'game_over читает finalBattle');
    assert.match(gameOver, /playFinalBlow\(/, 'game_over запускает финальный удар до оверлея');

    // playFinalBlow идёт через runBattleTransition (т.е. через finishAnimation → animation_complete)
    const playFinal = client.slice(
      client.indexOf('function playFinalBlow('),
      client.indexOf('// Ступень C: звук, decor-эффекты')
    );
    assert.ok(playFinal.length > 0);
    assert.match(playFinal, /runBattleTransition\(/);
  });
});

