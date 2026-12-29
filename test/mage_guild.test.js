// Автотесты ступени M3: Гильдия магов и заклинания 2-го круга (Молния, Ускорение).
// Проверяют server/engine.js (постройка build_mage_guild и ленивый флаг hasMageGuild),
// server/battle.js (SPELLS, hasMageGuildInBattle, перенос гильдии в бой, applySpell,
// normalizeBattle/advanceTurn и сохранение ускорения), server/ai.js (стратегическая
// постройка гильдии при >= 2 живых стеках, боевой приоритет lightning/haste),
// public/battle_plan.js (diff.hastes, kind: 'lightning', бюджеты анимаций),
// public/* (кнопки, подсказки, RU/EN-тексты, правила, детерминированные эффекты).

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const engine = require('../server/engine');
const battleLogic = require('../server/battle');
const ai = require('../server/ai');

const { createInitialState, applyAction } = engine;
const {
  applyBattleAction,
  createBattle,
  normalizeBattle,
  SPELLS,
  START_MANA,
  hasMageGuildInBattle,
} = battleLogic;
const {
  chooseAiAction,
  chooseAiAdventureAction,
  runAiAdventureTurn,
  AI_PLAYER_ID,
  AI_MAGE_GUILD_MIN_STACKS,
} = ai;

const PROJECT_ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(PROJECT_ROOT, 'public');

let plan = null;
try {
  plan = require('../public/battle_plan.js');
} catch (err) {
  plan = null;
}
const SKIP_PLAN = plan ? false : 'нужен Node 20.19+/22+ (require ES-модуля public/battle_plan.js)';

let ru = null;
let i18n = null;

before(async () => {
  ru = await import(pathToFileURL(path.join(PUBLIC_DIR, 'messages_ru.js')).href);
  i18n = await import(pathToFileURL(path.join(PUBLIC_DIR, 'i18n.js')).href);
});

function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
}

function snapshot(value) {
  return JSON.parse(JSON.stringify(value));
}

function playerOf(state, id) {
  return state.players.find((p) => p.id === id);
}

function unitIn(battle, id) {
  return battle.units.find((u) => u.id === id);
}

// ---------- бой: хелперы ----------

const STATS = {
  pikeman: { hp: 5, damage: 5, attack: 5, defense: 5, initiative: 6, range: 1, moveRange: 3 },
  archer: { hp: 4, damage: 5, attack: 6, defense: 3, initiative: 8, range: 3, moveRange: 3 },
  goblin: { hp: 3, damage: 3, attack: 4, defense: 2, initiative: 4, range: 1, moveRange: 3 },
  cavalry: { hp: 8, damage: 6, attack: 6, defense: 5, initiative: 9, range: 1, moveRange: 5 },
  mage: { hp: 4, damage: 6, attack: 6, defense: 3, initiative: 7, range: 4, moveRange: 3 },
};

function mkUnit({ id, owner, type, count, initialCount, pos, ...overrides }) {
  const stats = STATS[type] || {
    hp: 1, damage: 1, attack: 1, defense: 1, initiative: 0, range: 1, moveRange: 3,
  };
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
    ...overrides,
  };
}

// Минимальный BattleState: по умолчанию текущий — первый юнит p1 (или p2 для ИИ-боёв).
function battleOf(units, overrides = {}) {
  const firstOwner = overrides.firstOwner || 'p1';
  const first = units.find((u) => u.owner === firstOwner);
  const { firstOwner: _ignored, ...rest } = overrides;
  return {
    attackerId: 'p1',
    defenderId: 'neutral',
    grid: { width: 8, height: 6 },
    units,
    currentUnitId: first ? first.id : '',
    round: 1,
    mana: { p1: 9, p2: 9 },
    ...rest,
  };
}

function aiBattle(units, overrides = {}) {
  const { guildOwner = 'p2', firstOwner = 'p2', ...rest } = overrides;
  const base = battleOf(units, {
    attackerId: 'p1',
    defenderId: 'p2',
    firstOwner,
    ...rest,
  });
  if (guildOwner) base.mageGuild = { [guildOwner]: true };
  return base;
}

function mkP1GuildBattle(units, overrides = {}) {
  return battleOf(units, { firstOwner: 'p1', mageGuild: { p1: true }, ...overrides });
}

function lightningAction(unitId, targetId) {
  return { type: 'spell', unitId, spell: 'lightning', targetId };
}

function hasteAction(unitId, targetId) {
  return { type: 'spell', unitId, spell: 'haste', targetId };
}

// ---------- стратегический ИИ: хелперы (как в test/ai_adventure.test.js) ----------

function mkAiPlayer(id, opts = {}) {
  const pos = opts.pos || { x: 0, y: 0 };
  const army = opts.army || [{ type: 'pikeman', count: 10 }];
  const player = {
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
  if (opts.hasMageGuild === true) player.hasMageGuild = true;
  return player;
}

function mkAiState({ width = 8, height = 5, tiles = {}, p2 = {}, p1 = {}, pendingReward = null } = {}) {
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
    roomId: 'mq-ai-test',
    phase: 'adventure',
    currentPlayerId: 'p2',
    actionSeq: 0,
    players: [
      mkAiPlayer('p1', { pos: { x: width - 1, y: height - 1 }, ...p1 }),
      mkAiPlayer('p2', { pos: { x: 0, y: 0 }, ...p2 }),
    ],
    map: { width, height, tiles: list },
    battle: null,
    pendingReward,
  };
}

// ===========================================================================
// 1. Engine: постройка Гильдии магов
// ===========================================================================

describe('M3: engine — константы и ленивый hasMageGuild', () => {
  it('MAGE_GUILD_COST = 250 и экспортируется; старые экспорты на месте', () => {
    assert.equal(engine.MAGE_GUILD_COST, 250);
    assert.equal(engine.BARRACKS_COST, 200);
    for (const key of [
      'createInitialState', 'applyAction', 'finishBattle', 'BARRACKS_COST', 'MAGE_GUILD_COST',
    ]) {
      assert.notEqual(engine[key], undefined, `engine.${key}`);
    }
  });

  it('стартовый снапшот не содержит hasMageGuild (ленивое поле)', () => {
    const state = createInitialState('mq-initial');
    for (const p of state.players) {
      assert.equal(Object.prototype.hasOwnProperty.call(p, 'hasMageGuild'), false, p.id);
    }
  });
});

describe('M3: engine — applyAction build_mage_guild', () => {
  it('без казармы: barracks_required (даже при золоте 500 и золоте 0)', () => {
    for (const gold of [500, 0]) {
      const state = createInitialState(`mq-no-barracks-${gold}`);
      playerOf(state, 'p1').gold = gold;
      const before = snapshot(state);
      assert.deepEqual(applyAction(state, 'p1', { type: 'build_mage_guild' }), {
        ok: false,
        reason: 'barracks_required',
      });
      assert.deepEqual(snapshot(state), before, 'вход не мутирован');
    }
  });

  it('казарма без гильдии и золото 249 → not_enough_gold; 250 → успех', () => {
    const state = createInitialState('mq-cost');
    const p1 = playerOf(state, 'p1');
    p1.hasBarracks = true;
    p1.gold = 249;
    assert.deepEqual(applyAction(state, 'p1', { type: 'build_mage_guild' }), {
      ok: false,
      reason: 'not_enough_gold',
    });

    p1.gold = 250;
    const res = applyAction(state, 'p1', { type: 'build_mage_guild' });
    assert.equal(res.ok, true);
    const nextP1 = playerOf(res.state, 'p1');
    assert.equal(nextP1.gold, 0);
    assert.equal(nextP1.hasMageGuild, true);
    assert.equal(nextP1.hasBarracks, true);
    assert.equal(res.state.actionSeq, state.actionSeq + 1);
  });

  it('успех: золото 600 → 350, actionSeq +1, вход не мутирован, гильдия только у строителя', () => {
    const state = createInitialState('mq-build');
    const p1 = playerOf(state, 'p1');
    p1.hasBarracks = true;
    p1.gold = 600;
    const before = snapshot(state);

    const res = applyAction(state, 'p1', { type: 'build_mage_guild' });
    assert.equal(res.ok, true);
    assert.deepEqual(snapshot(state), before, 'исходный state не изменился');
    assert.equal(playerOf(res.state, 'p1').gold, 350);
    assert.equal(playerOf(res.state, 'p1').hasMageGuild, true);
    assert.equal(res.state.actionSeq, state.actionSeq + 1);
    assert.equal(Object.prototype.hasOwnProperty.call(playerOf(res.state, 'p2'), 'hasMageGuild'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(p1, 'hasMageGuild'), false);
  });

  it('уже построена: already_built (раньше проверки золота), даже при золоте 0', () => {
    const state = createInitialState('mq-built');
    const p1 = playerOf(state, 'p1');
    p1.hasBarracks = true;
    p1.hasMageGuild = true;
    p1.gold = 0;
    assert.deepEqual(applyAction(state, 'p1', { type: 'build_mage_guild' }), {
      ok: false,
      reason: 'already_built',
    });

    // при золоте 999 и казарме повторная постройка тоже запрещена
    p1.gold = 999;
    assert.deepEqual(applyAction(state, 'p1', { type: 'build_mage_guild' }), {
      ok: false,
      reason: 'already_built',
    });
  });

  it('несогласованное состояние (hasMageGuild без казармы) → barracks_required', () => {
    const state = createInitialState('mq-inconsistent');
    const p1 = playerOf(state, 'p1');
    p1.hasMageGuild = true;
    p1.gold = 500;
    assert.deepEqual(applyAction(state, 'p1', { type: 'build_mage_guild' }), {
      ok: false,
      reason: 'barracks_required',
    });
  });

  it('строит p2 в свой ход; порядок общих проверок applyAction сохранён', () => {
    const state = createInitialState('mq-p2');
    state.currentPlayerId = 'p2';
    playerOf(state, 'p2').hasBarracks = true;
    playerOf(state, 'p2').gold = 500;
    assert.equal(applyAction(state, 'p1', { type: 'build_mage_guild' }).reason, 'not_your_turn');

    const res = applyAction(state, 'p2', { type: 'build_mage_guild' });
    assert.equal(res.ok, true);
    assert.equal(playerOf(res.state, 'p2').hasMageGuild, true);
    assert.equal(playerOf(res.state, 'p2').gold, 250);
    assert.equal(Object.prototype.hasOwnProperty.call(playerOf(res.state, 'p1'), 'hasMageGuild'), false);
  });
});

// ===========================================================================
// 2. Battle: SPELLS, гильдия в BattleState
// ===========================================================================

describe('M3: SPELLS — заклинания 2-го круга', () => {
  it('lightning: 4 маны, 6 урона, враг, требует Гильдию магов', () => {
    assert.deepEqual(SPELLS.lightning, {
      cost: 4,
      damage: 6,
      target: 'enemy',
      requiresMageGuild: true,
    });
  });

  it('haste: 2 маны, +2 speed и +2 initiative, союзник, требует Гильдию магов', () => {
    assert.deepEqual(SPELLS.haste, {
      cost: 2,
      target: 'ally',
      moveRange: 2,
      initiative: 2,
      requiresMageGuild: true,
    });
  });

  it('fireball и heal не изменились и не требуют гильдии', () => {
    assert.deepEqual(SPELLS.fireball, { cost: 3, damage: 3, target: 'enemy' });
    assert.deepEqual(SPELLS.heal, { cost: 2, heal: 2, target: 'ally' });
    assert.equal(SPELLS.fireball.requiresMageGuild, undefined);
    assert.equal(SPELLS.heal.requiresMageGuild, undefined);
    assert.deepEqual(Object.keys(SPELLS).sort(), ['fireball', 'haste', 'heal', 'lightning']);
    assert.equal(START_MANA, 9);
  });
});

describe('M3: hasMageGuildInBattle и createBattle', () => {
  it('hasMageGuildInBattle: отсутствие поля/чужой владелец/не true → false', () => {
    assert.equal(hasMageGuildInBattle(null, 'p1'), false);
    assert.equal(hasMageGuildInBattle(undefined, 'p1'), false);
    assert.equal(hasMageGuildInBattle({}, 'p1'), false);
    assert.equal(hasMageGuildInBattle({ mageGuild: {} }, 'p1'), false);
    assert.equal(hasMageGuildInBattle({ mageGuild: { p1: true } }, 'p1'), true);
    assert.equal(hasMageGuildInBattle({ mageGuild: { p1: true } }, 'p2'), false);
    assert.equal(hasMageGuildInBattle({ mageGuild: { p1: 1 } }, 'p1'), false);
    assert.equal(hasMageGuildInBattle({ mageGuild: { p1: 'yes' } }, 'p1'), false);
  });

  it('createBattle без гильдии не добавляет поле mageGuild', () => {
    const state = createInitialState('mq-battle-none');
    const p1 = playerOf(state, 'p1');
    const p2 = playerOf(state, 'p2');
    const tile = state.map.tiles[2 * state.map.width + 4]; // гоблин (4,2)
    const battle = createBattle(state, 'p1', 'neutral', tile);
    assert.equal(Object.prototype.hasOwnProperty.call(battle, 'mageGuild'), false);
    assert.equal(playerOf(state, 'p1'), p1);
    assert.equal(playerOf(state, 'p2'), p2);
    assert.equal(hasMageGuildInBattle(battle, 'p1'), false);
  });

  it('createBattle переносит гильдию атакующего p1 (против нейтрала)', () => {
    const state = createInitialState('mq-battle-p1');
    playerOf(state, 'p1').hasMageGuild = true;
    const tile = state.map.tiles[2 * state.map.width + 4];
    const battle = createBattle(state, 'p1', 'neutral', tile);
    assert.deepEqual(battle.mageGuild, { p1: true });
    assert.equal(hasMageGuildInBattle(battle, 'p1'), true);
    assert.equal(hasMageGuildInBattle(battle, 'p2'), false);
    assert.equal(hasMageGuildInBattle(battle, 'neutral'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(playerOf(state, 'p1'), 'hasMageGuild'), true);
  });

  it('createBattle PvP: гильдия только у владельца/у обоих, нейтрал не попадает', () => {
    const state = createInitialState('mq-battle-pvp');
    playerOf(state, 'p2').hasMageGuild = true;
    const pvp = createBattle(state, 'p1', 'p2', null);
    assert.deepEqual(pvp.mageGuild, { p2: true });

    playerOf(state, 'p1').hasMageGuild = true;
    const both = createBattle(state, 'p1', 'p2', null);
    assert.deepEqual(both.mageGuild, { p1: true, p2: true });
  });
});

// ===========================================================================
// 3. Battle: заклинания lightning и haste в applyBattleAction
// ===========================================================================

describe('M3: lightning — урон 6, гейт гильдии, мана и цель', () => {
  it('успех: 7 → 1 существо, мана 9 → 5, hasActed, ход передан, вход не мутирован', () => {
    const battle = mkP1GuildBattle([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 7, pos: { x: 7, y: 3 } }),
    ]);
    const before = snapshot(battle);

    const res = applyBattleAction(battle, 'p1', lightningAction('p1_pikeman_0', 'neutral_goblin_0'));
    assert.equal(res.ok, true);
    assert.equal(res.ended, undefined);
    assert.equal(unitIn(res.battle, 'neutral_goblin_0').count, 1);
    assert.deepEqual(res.battle.mana, { p1: 5, p2: 9 });
    assert.equal(unitIn(res.battle, 'p1_pikeman_0').hasActed, true);
    assert.equal(res.battle.currentUnitId, 'neutral_goblin_0');
    assert.equal(res.battle.round, 1);
    assert.deepEqual(snapshot(battle), before, 'исходный бой не изменился');
  });

  it('добивает стек (6 → 0): удаляет юнита и возвращает ended', () => {
    const battle = mkP1GuildBattle([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 6, pos: { x: 7, y: 3 } }),
    ]);
    const res = applyBattleAction(battle, 'p1', lightningAction('p1_pikeman_0', 'neutral_goblin_0'));
    assert.equal(res.ok, true);
    assert.equal(res.ended, 'attacker_wins');
    assert.equal(res.battle.units.some((u) => u.id === 'neutral_goblin_0'), false);
    assert.equal(res.battle.mana.p1, 5);
  });

  it('без гильдии: mage_guild_required, состояние не меняется', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 7, pos: { x: 7, y: 3 } }),
    ]);
    const before = snapshot(battle);
    assert.deepEqual(applyBattleAction(battle, 'p1', lightningAction('p1_pikeman_0', 'neutral_goblin_0')), {
      ok: false,
      reason: 'mage_guild_required',
    });
    assert.deepEqual(snapshot(battle), before);
  });

  it('гейт гильдии проверяется раньше цели и маны', () => {
    const noGuild = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 7, pos: { x: 7, y: 3 } }),
      ],
      { mana: { p1: 0, p2: 0 } }
    );
    // нет цели и нет маны, но сначала — гильдия
    assert.deepEqual(applyBattleAction(noGuild, 'p1', lightningAction('p1_pikeman_0', 'missing')), {
      ok: false,
      reason: 'mage_guild_required',
    });
    // гильдия у чужой стороны не помогает
    assert.deepEqual(
      applyBattleAction(noGuild, 'p1', lightningAction('p1_pikeman_0', 'neutral_goblin_0')),
      { ok: false, reason: 'mage_guild_required' }
    );
  });

  it('гильдия у другого владельца не открывает заклинание', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 7, pos: { x: 7, y: 3 } }),
      ],
      { mageGuild: { p2: true } }
    );
    assert.deepEqual(
      applyBattleAction(battle, 'p1', lightningAction('p1_pikeman_0', 'neutral_goblin_0')),
      { ok: false, reason: 'mage_guild_required' }
    );
  });

  it('с гильдией: без маны → not_enough_mana; по своей цели/без цели → no_target', () => {
    const baseUnits = [
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 7, pos: { x: 7, y: 3 } }),
    ];
    const poor = mkP1GuildBattle(baseUnits, { mana: { p1: 3, p2: 9 } });
    assert.deepEqual(
      applyBattleAction(poor, 'p1', lightningAction('p1_pikeman_0', 'neutral_goblin_0')),
      { ok: false, reason: 'not_enough_mana' }
    );

    const rich = mkP1GuildBattle(baseUnits);
    assert.deepEqual(applyBattleAction(rich, 'p1', lightningAction('p1_pikeman_0', 'p1_pikeman_0')), {
      ok: false,
      reason: 'no_target',
    });
    assert.deepEqual(applyBattleAction(rich, 'p1', lightningAction('p1_pikeman_0', 'missing')), {
      ok: false,
      reason: 'no_target',
    });
    assert.deepEqual(applyBattleAction(rich, 'p1', lightningAction('p1_pikeman_0', '')), {
      ok: false,
      reason: 'no_target',
    });
  });

  it('старый снапшот без mageGuild: lightning отклоняется', () => {
    const old = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 7, pos: { x: 7, y: 3 } }),
    ]);
    assert.equal(Object.prototype.hasOwnProperty.call(old, 'mageGuild'), false);
    assert.equal(
      applyBattleAction(old, 'p1', lightningAction('p1_pikeman_0', 'neutral_goblin_0')).reason,
      'mage_guild_required'
    );
  });

  it('fireball и heal по-прежнему работают без гильдии', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
    ]);
    const fb = applyBattleAction(battle, 'p1', {
      type: 'spell', unitId: 'p1_pikeman_0', spell: 'fireball', targetId: 'neutral_goblin_0',
    });
    assert.equal(fb.ok, true);
    assert.equal(unitIn(fb.battle, 'neutral_goblin_0').count, 2);
    assert.equal(fb.battle.mana.p1, 6);

    const heal = applyBattleAction(battle, 'p1', {
      type: 'spell', unitId: 'p1_pikeman_0', spell: 'heal', targetId: 'p1_pikeman_0',
    });
    assert.equal(heal.ok, true);
    assert.deepEqual(heal.battle.mana, { p1: 7, p2: 9 });
  });
});

describe('M3: haste — +2 speed/+2 initiative, гейт гильдии и без стакания', () => {
  it('успех: союзник получает +2 moveRange/+2 initiative и hasted, мана 9 → 7', () => {
    const battle = mkP1GuildBattle([
      mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 5, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 11, pos: { x: 0, y: 4 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 7, pos: { x: 7, y: 3 } }),
    ]);
    const before = snapshot(battle);

    const res = applyBattleAction(battle, 'p1', hasteAction('p1_archer_0', 'p1_pikeman_0'));
    assert.equal(res.ok, true);
    assert.equal(res.ended, undefined);
    assert.deepEqual(res.battle.mana, { p1: 7, p2: 9 });
    const target = unitIn(res.battle, 'p1_pikeman_0');
    assert.equal(target.moveRange, 5);
    assert.equal(target.initiative, 8);
    assert.equal(target.hasted, true);
    assert.equal(target.count, 11);
    assert.equal(target.hasActed, false);
    assert.equal(unitIn(res.battle, 'p1_archer_0').hasActed, true);
    assert.deepEqual(snapshot(battle), before, 'вход не мутирован');
    // ленивое поле: у нецелевых юнитов hasted не появляется
    for (const id of ['p1_archer_0', 'neutral_goblin_0']) {
      assert.equal(Object.prototype.hasOwnProperty.call(unitIn(res.battle, id), 'hasted'), false, id);
    }
    assert.equal(res.battle.currentUnitId, 'p1_pikeman_0');
  });

  it('без гильдии: mage_guild_required и состояние не меняется', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 5, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 11, pos: { x: 0, y: 4 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 7, pos: { x: 7, y: 3 } }),
    ]);
    const before = snapshot(battle);
    assert.deepEqual(applyBattleAction(battle, 'p1', hasteAction('p1_archer_0', 'p1_pikeman_0')), {
      ok: false,
      reason: 'mage_guild_required',
    });
    assert.deepEqual(snapshot(battle), before);
  });

  it('гейт гильдии раньше цели и маны; с гильдией без маны → not_enough_mana', () => {
    const noGuild = battleOf(
      [
        mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 5, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 11, pos: { x: 0, y: 4 } }),
      ],
      { mana: { p1: 0, p2: 0 } }
    );
    assert.deepEqual(applyBattleAction(noGuild, 'p1', hasteAction('p1_archer_0', 'missing')), {
      ok: false,
      reason: 'mage_guild_required',
    });

    const poor = mkP1GuildBattle(
      [
        mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 5, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 11, pos: { x: 0, y: 4 } }),
      ],
      { mana: { p1: 1, p2: 9 } }
    );
    assert.deepEqual(applyBattleAction(poor, 'p1', hasteAction('p1_archer_0', 'p1_pikeman_0')), {
      ok: false,
      reason: 'not_enough_mana',
    });
  });

  it('haste на врага → no_target (мана не тратится)', () => {
    const battle = mkP1GuildBattle([
      mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 5, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 11, pos: { x: 0, y: 4 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 7, pos: { x: 7, y: 3 } }),
    ]);
    assert.deepEqual(applyBattleAction(battle, 'p1', hasteAction('p1_archer_0', 'neutral_goblin_0')), {
      ok: false,
      reason: 'no_target',
    });
    assert.deepEqual(battle.mana, { p1: 9, p2: 9 });
  });

  it('не стакается: повторный каст на ускоренный стек → already_hasted до списания маны', () => {
    const battle = mkP1GuildBattle([
      mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 5, pos: { x: 0, y: 3 } }),
      mkUnit({
        id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 11, pos: { x: 0, y: 4 },
        hasted: true, moveRange: 5, initiative: 8,
      }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 7, pos: { x: 7, y: 3 } }),
    ]);
    const before = snapshot(battle);

    assert.deepEqual(applyBattleAction(battle, 'p1', hasteAction('p1_archer_0', 'p1_pikeman_0')), {
      ok: false,
      reason: 'already_hasted',
    });
    assert.deepEqual(snapshot(battle), before, 'ни мана, ни статы, ни ход не изменились');
    assert.equal(unitIn(battle, 'p1_pikeman_0').moveRange, 5);
    assert.equal(unitIn(battle, 'p1_pikeman_0').initiative, 8);
  });

  it('эффект сохраняется до конца боя: advanceTurn в новом раунде не сбрасывает hasted и статы', () => {
    const battle = mkP1GuildBattle([
      mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 5, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 11, pos: { x: 0, y: 4 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 7, pos: { x: 7, y: 0 } }),
    ]);
    const haste = applyBattleAction(battle, 'p1', hasteAction('p1_archer_0', 'p1_pikeman_0'));
    assert.equal(haste.ok, true);
    let cur = haste.battle;

    let guard = 0;
    while (cur.round === 1 && guard < 5) {
      const unit = unitIn(cur, cur.currentUnitId);
      const r = applyBattleAction(cur, unit.owner, { type: 'wait', unitId: unit.id });
      assert.equal(r.ok, true);
      cur = r.battle;
      guard += 1;
    }
    assert.equal(cur.round, 2);
    const target = unitIn(cur, 'p1_pikeman_0');
    assert.equal(target.hasted, true);
    assert.equal(target.moveRange, 5);
    assert.equal(target.initiative, 8);
    assert.equal(target.hasActed, false);
    assert.equal(target.hasMoved, false);
    // в новом раунде ход всё ещё у p1, но не ускоренный юнит не получил флаг
    assert.equal(Object.prototype.hasOwnProperty.call(unitIn(cur, 'neutral_goblin_0'), 'hasted'), false);
  });

  it('normalizeBattle сохраняет hasted, изменённые статы и mageGuild', () => {
    const battle = mkP1GuildBattle([
      mkUnit({
        id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 11, pos: { x: 0, y: 3 },
        hasted: true, moveRange: 5, initiative: 8,
      }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 7, pos: { x: 7, y: 3 } }),
    ]);
    // удаляем флаг тактики, чтобы normalizeBattle пошёл по ветке копирования
    delete battle.units[0].retaliated;
    const norm = normalizeBattle(battle);
    const target = unitIn(norm, 'p1_pikeman_0');
    assert.equal(target.retaliated, false);
    assert.equal(target.hasted, true);
    assert.equal(target.moveRange, 5);
    assert.equal(target.initiative, 8);
    assert.deepEqual(norm.mageGuild, { p1: true });
  });
});

// ===========================================================================
// 4. ИИ: боевой приоритет lightning и haste
// ===========================================================================

describe('M3: боевой ИИ — lightning', () => {
  it('с гильдией бьёт молнией врага с 4..6 существами (6 > 5 > 4, 7 и 3 не подходят)', () => {
    const units = [
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_goblin_3', owner: 'p1', type: 'goblin', count: 3, pos: { x: 7, y: 0 } }),
      mkUnit({ id: 'p1_goblin_4', owner: 'p1', type: 'goblin', count: 4, pos: { x: 7, y: 1 } }),
      mkUnit({ id: 'p1_goblin_5', owner: 'p1', type: 'goblin', count: 5, pos: { x: 7, y: 2 } }),
      mkUnit({ id: 'p1_goblin_6', owner: 'p1', type: 'goblin', count: 6, pos: { x: 7, y: 3 } }),
      mkUnit({ id: 'p1_goblin_7', owner: 'p1', type: 'goblin', count: 7, pos: { x: 7, y: 4 } }),
    ];
    const battle = aiBattle(units);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.deepEqual(action, {
      type: 'spell',
      unitId: 'p2_pikeman_0',
      spell: 'lightning',
      targetId: 'p1_goblin_6',
    });

    // цель 6 реально убивается молнией за 4 маны
    const res = applyBattleAction(battle, 'p2', action);
    assert.equal(res.ok, true);
    assert.equal(unitIn(res.battle, 'p1_goblin_6'), undefined);
    assert.equal(res.battle.mana.p2, 5);
  });

  it('при равном count выбирает ближайшую цель, затем меньший id', () => {
    const battle = aiBattle([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 7, y: 0 } }),
      mkUnit({ id: 'p1_goblin_1', owner: 'p1', type: 'goblin', count: 5, pos: { x: 2, y: 3 } }),
      mkUnit({ id: 'p1_goblin_2', owner: 'p1', type: 'goblin', count: 5, pos: { x: 5, y: 3 } }),
    ]);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.equal(action.spell, 'lightning');
    assert.equal(action.targetId, 'p1_goblin_1');
  });

  it('враг с count 7 не цель молнии; с count 4 — цель (порог fireball 3 исключён)', () => {
    const vs7 = aiBattle([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 7, pos: { x: 7, y: 0 } }),
    ]);
    const a7 = chooseAiAction(vs7, unitIn(vs7, 'p2_pikeman_0'));
    assert.notEqual(a7.spell, 'lightning');

    const vs4 = aiBattle([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 4, pos: { x: 7, y: 0 } }),
    ]);
    const a4 = chooseAiAction(vs4, unitIn(vs4, 'p2_pikeman_0'));
    assert.equal(a4.spell, 'lightning');
    assert.equal(a4.targetId, 'p1_goblin_0');
  });

  it('без гильдии поведение прежнее: count 4 → базовое действие, не lightning', () => {
    const battle = aiBattle(
      [
        mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 4, pos: { x: 7, y: 3 } }),
      ],
      { guildOwner: null }
    );
    assert.equal(Object.prototype.hasOwnProperty.call(battle, 'mageGuild'), false);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.equal(action.type, 'move');
    assert.notEqual(action.spell, 'lightning');
  });

  it('без гильдии count 3 → fireball, как раньше; с гильдией count 3 → тоже fireball', () => {
    for (const guildOwner of [null, 'p2']) {
      const battle = aiBattle(
        [
          mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 1, pos: { x: 0, y: 3 } }),
          mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 3, pos: { x: 7, y: 3 } }),
        ],
        { guildOwner }
      );
      const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
      assert.equal(action.spell, 'fireball', `guildOwner=${guildOwner}`);
      assert.equal(action.targetId, 'p1_archer_0');
    }
  });

  it('мана < 4 блокирует lightning (при мане 3 и count 5 — не lightning)', () => {
    const battle = aiBattle(
      [
        mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 7, y: 3 } }),
      ],
      { mana: { p1: 0, p2: 3 } }
    );
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.notEqual(action.spell, 'lightning');
  });

  it('обычная добивающая атака приоритетнее молнии', () => {
    const battle = aiBattle([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 10, pos: { x: 5, y: 3 } }),
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 5, pos: { x: 6, y: 3 } }),
    ]);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.equal(action.type, 'attack');
    assert.equal(action.targetId, 'p1_goblin_0');
  });
});

describe('M3: боевой ИИ — haste', () => {
  function hasteSetup(guildOwner = 'p2', mana = 9) {
    const battle = aiBattle(
      [
        mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'p2_archer_1', owner: 'p2', type: 'archer', count: 5, pos: { x: 0, y: 4 } }),
        mkUnit({
          id: 'p2_cavalry_0', owner: 'p2', type: 'cavalry', count: 4, pos: { x: 0, y: 5 },
          hasActed: true,
        }),
        mkUnit({
          id: 'p2_mage_0', owner: 'p2', type: 'mage', count: 3, pos: { x: 0, y: 2 },
          hasted: true, moveRange: 5, initiative: 9,
        }),
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 7, y: 0 } }),
      ],
      { guildOwner, mana: { p1: 9, p2: mana } }
    );
    return battle;
  }

  it('с гильдией ускоряет подходящего союзника (не текущего, не hasted, не ходившего), меньшая инициатива', () => {
    const battle = hasteSetup('p2', 9);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.deepEqual(action, {
      type: 'spell',
      unitId: 'p2_pikeman_0',
      spell: 'haste',
      targetId: 'p2_archer_1',
    });
    // действие применяется сервером и даёт бафф
    const res = applyBattleAction(battle, 'p2', action);
    assert.equal(res.ok, true);
    const target = unitIn(res.battle, 'p2_archer_1');
    assert.equal(target.hasted, true);
    assert.equal(target.moveRange, 5);
    assert.equal(target.initiative, 10);
    assert.equal(res.battle.mana.p2, 7);
  });

  it('без гильдии haste не кастуется', () => {
    const battle = hasteSetup(null, 9);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.notEqual(action.spell, 'haste');
    assert.equal(action.type, 'move');
  });

  it('мана 1 блокирует haste; мана 2 — достаточно', () => {
    const poor = hasteSetup('p2', 1);
    assert.notEqual(chooseAiAction(poor, unitIn(poor, 'p2_pikeman_0')).spell, 'haste');

    const ok = hasteSetup('p2', 2);
    const action = chooseAiAction(ok, unitIn(ok, 'p2_pikeman_0'));
    assert.equal(action.spell, 'haste');
    assert.equal(action.targetId, 'p2_archer_1');
  });

  it('нет подходящих союзников (все ускорены/ходили) → базовое действие', () => {
    const battle = aiBattle([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({
        id: 'p2_archer_1', owner: 'p2', type: 'archer', count: 5, pos: { x: 0, y: 4 },
        hasMoved: true,
      }),
      mkUnit({
        id: 'p2_mage_0', owner: 'p2', type: 'mage', count: 3, pos: { x: 0, y: 2 },
        hasActed: true,
      }),
      mkUnit({
        id: 'p2_cavalry_0', owner: 'p2', type: 'cavalry', count: 4, pos: { x: 0, y: 5 },
        hasted: true, moveRange: 7, initiative: 11,
      }),
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 7, y: 0 } }),
    ]);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.notEqual(action.spell, 'haste');
    assert.equal(action.type, 'move');
  });

  it('heal приоритетнее haste', () => {
    const battle = aiBattle([
      mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({
        id: 'p2_archer_1', owner: 'p2', type: 'archer', count: 3, initialCount: 5, pos: { x: 0, y: 4 },
      }),
      mkUnit({ id: 'p2_cavalry_0', owner: 'p2', type: 'cavalry', count: 4, pos: { x: 0, y: 5 } }),
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 7, y: 0 } }),
    ]);
    const action = chooseAiAction(battle, unitIn(battle, 'p2_pikeman_0'));
    assert.equal(action.spell, 'heal');
    assert.equal(action.targetId, 'p2_archer_1');
  });
});

// ===========================================================================
// 5. ИИ: стратегическая постройка гильдии
// ===========================================================================

describe('M3: стратегический ИИ — Гильдия магов', () => {
  it('AI_MAGE_GUILD_MIN_STACKS = 2', () => {
    assert.equal(AI_MAGE_GUILD_MIN_STACKS, 2);
  });

  it('казарма + 2 живых стека + 250 золота → build_mage_guild (раньше найма)', () => {
    const state = mkAiState({
      p2: {
        gold: 250,
        hasBarracks: true,
        army: [{ type: 'pikeman', count: 10 }, { type: 'archer', count: 3 }],
        pos: { x: 3, y: 2 },
        movePoints: 0,
      },
      p1: { pos: { x: 7, y: 4 } },
    });
    assert.deepEqual(chooseAiAdventureAction(state), { type: 'build_mage_guild' });
  });

  it('249 золота → гильдия не строится, идёт обычный найм', () => {
    const state = mkAiState({
      p2: {
        gold: 249,
        hasBarracks: true,
        army: [{ type: 'pikeman', count: 10 }, { type: 'archer', count: 3 }],
        pos: { x: 3, y: 2 },
        movePoints: 0,
      },
      p1: { pos: { x: 7, y: 4 } },
    });
    assert.deepEqual(chooseAiAdventureAction(state), { type: 'recruit_cavalry' });
  });

  it('1 живой стек при 500 золота → сначала найм, не гильдия', () => {
    const state = mkAiState({
      p2: {
        gold: 500,
        hasBarracks: true,
        army: [{ type: 'pikeman', count: 10 }],
        pos: { x: 3, y: 2 },
        movePoints: 0,
      },
      p1: { pos: { x: 7, y: 4 } },
    });
    assert.deepEqual(chooseAiAdventureAction(state), { type: 'recruit_cavalry' });
  });

  it('мёртвые стеки (count 0) не считаются живыми', () => {
    const oneLiving = mkAiState({
      p2: {
        gold: 500,
        hasBarracks: true,
        army: [{ type: 'pikeman', count: 10 }, { type: 'archer', count: 0 }],
        pos: { x: 3, y: 2 },
        movePoints: 0,
      },
      p1: { pos: { x: 7, y: 4 } },
    });
    assert.deepEqual(chooseAiAdventureAction(oneLiving), { type: 'recruit_cavalry' });

    const twoLivingPlusDead = mkAiState({
      p2: {
        gold: 250,
        hasBarracks: true,
        army: [{ type: 'pikeman', count: 10 }, { type: 'archer', count: 0 }, { type: 'mage', count: 2 }],
        pos: { x: 3, y: 2 },
        movePoints: 0,
      },
      p1: { pos: { x: 7, y: 4 } },
    });
    assert.deepEqual(chooseAiAdventureAction(twoLivingPlusDead), { type: 'build_mage_guild' });
  });

  it('гильдия уже построена → не повторяет, переходит к найму', () => {
    const state = mkAiState({
      p2: {
        gold: 250,
        hasBarracks: true,
        hasMageGuild: true,
        army: [{ type: 'pikeman', count: 10 }, { type: 'archer', count: 3 }],
        pos: { x: 3, y: 2 },
        movePoints: 0,
      },
      p1: { pos: { x: 7, y: 4 } },
    });
    assert.deepEqual(chooseAiAdventureAction(state), { type: 'recruit_cavalry' });
  });

  it('без казармы сначала build_barracks, даже при 2 стеках и 500 золота', () => {
    const state = mkAiState({
      p2: {
        gold: 500,
        hasBarracks: false,
        army: [{ type: 'pikeman', count: 10 }, { type: 'archer', count: 3 }],
        pos: { x: 3, y: 2 },
      },
      p1: { pos: { x: 7, y: 4 } },
    });
    assert.deepEqual(chooseAiAdventureAction(state), { type: 'build_barracks' });
  });

  it('приз сундука приоритетнее гильдии', () => {
    const state = mkAiState({
      p2: {
        gold: 300,
        hasBarracks: true,
        army: [{ type: 'pikeman', count: 10 }, { type: 'archer', count: 3 }],
        pos: { x: 3, y: 2 },
      },
      p1: { pos: { x: 7, y: 4 } },
      pendingReward: {
        type: 'chest', playerId: 'p2', tileIndex: 0, options: ['gold', 'level'], gold: 300, levels: 1,
      },
    });
    assert.deepEqual(chooseAiAdventureAction(state), {
      type: 'choose_chest_reward',
      reward: 'level',
    });
  });

  it('цепочка найм → гильдия через engine.applyAction; вход не мутируется', () => {
    let state = mkAiState({
      p2: {
        gold: 400,
        hasBarracks: true,
        army: [{ type: 'pikeman', count: 10 }],
        pos: { x: 3, y: 2 },
        movePoints: 0,
      },
      p1: { pos: { x: 7, y: 4 } },
    });
    const before = snapshot(state);

    const hire = chooseAiAdventureAction(state);
    assert.deepEqual(hire, { type: 'recruit_cavalry' });
    const hired = applyAction(state, 'p2', hire);
    assert.equal(hired.ok, true, hired.reason);
    assert.equal(playerOf(hired.state, 'p2').gold, 250);
    assert.equal(playerOf(hired.state, 'p2').hero.army.length, 2);

    const build = chooseAiAdventureAction(hired.state);
    assert.deepEqual(build, { type: 'build_mage_guild' });
    const built = applyAction(hired.state, 'p2', build);
    assert.equal(built.ok, true, built.reason);
    assert.equal(playerOf(built.state, 'p2').gold, 0);
    assert.equal(playerOf(built.state, 'p2').hasMageGuild, true);

    assert.deepEqual(snapshot(state), before, 'исходный state не тронут');
    assert.equal(chooseAiAdventureAction(built.state).type, 'end_turn');
  });

  it('на реальной стартовой карте прежний ход бота сохранён: казарма → найм → сундук → найм, без гильдии', () => {
    const start = createInitialState('mq-ai-real');
    const p1End = applyAction(start, 'p1', { type: 'end_turn' });
    assert.equal(p1End.ok, true);
    const res = runAiAdventureTurn(p1End.state, AI_PLAYER_ID);
    assert.equal(res.ok, true, res.reason);
    assert.deepEqual(
      res.actions.map((a) => a.type),
      [
        'build_barracks',
        'recruit_cavalry',
        'recruit_cavalry',
        'move_hero',
        'move_hero',
        'choose_chest_reward',
        'recruit_cavalry',
        'recruit_cavalry',
        'end_turn',
      ]
    );
    const p2 = playerOf(res.state, 'p2');
    assert.equal(p2.hasBarracks, true);
    assert.equal(p2.gold, 0);
    assert.equal(Object.prototype.hasOwnProperty.call(p2, 'hasMageGuild'), false);
    assert.deepEqual(p2.hero.army, [
      { type: 'pikeman', count: 10 },
      { type: 'cavalry', count: 4 },
    ]);
  });

  it('runAiAdventureTurn: если условия гильдии выполнены в начале хода — строит её первым действием', () => {
    const state = mkAiState({
      p2: {
        gold: 250,
        hasBarracks: true,
        army: [{ type: 'pikeman', count: 10 }, { type: 'archer', count: 3 }],
        pos: { x: 3, y: 2 },
        movePoints: 0,
      },
      p1: { pos: { x: 7, y: 4 } },
    });
    const res = runAiAdventureTurn(state, AI_PLAYER_ID);
    assert.equal(res.ok, true, res.reason);
    assert.equal(res.actions[0].type, 'build_mage_guild');
    assert.equal(playerOf(res.state, 'p2').hasMageGuild, true);
    assert.equal(playerOf(res.state, 'p2').gold, 0);
  });

  it('allowMageGuild: false (после первого действия хода) откладывает гильдию до найма', () => {
    const state = mkAiState({
      p2: {
        gold: 300,
        hasBarracks: true,
        army: [{ type: 'pikeman', count: 10 }, { type: 'cavalry', count: 4 }],
        pos: { x: 3, y: 2 },
        movePoints: 0,
      },
      p1: { pos: { x: 7, y: 4 } },
    });
    assert.deepEqual(chooseAiAdventureAction(state, AI_PLAYER_ID), { type: 'build_mage_guild' });
    assert.deepEqual(
      chooseAiAdventureAction(state, AI_PLAYER_ID, { allowMageGuild: false }),
      { type: 'recruit_cavalry' }
    );
  });
});

// ===========================================================================
// 6. battle_plan.js: diff.hastes, lightning, бюджеты анимаций
// ===========================================================================

describe('M3: battle_plan — diff.hastes, lightning и бюджеты', { skip: SKIP_PLAN }, () => {
  function planBattle(units, overrides = {}) {
    return battleOf(units, { firstOwner: 'p1', ...overrides });
  }

  it('diffBattle: рост moveRange/initiative → hastes с дельтами; count не влияет', () => {
    const prev = planBattle([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 7, pos: { x: 7, y: 3 } }),
    ]);
    const next = snapshot(prev);
    const target = unitIn(next, 'p1_pikeman_0');
    target.moveRange = 5;
    target.initiative = 8;
    target.hasted = true;

    const diff = plan.diffBattle(prev, next);
    assert.deepEqual(diff.moves, []);
    assert.deepEqual(diff.hits, []);
    assert.deepEqual(diff.heals, []);
    assert.deepEqual(diff.hastes, [
      {
        unitId: 'p1_pikeman_0',
        owner: 'p1',
        pos: { x: 0, y: 3 },
        moveDelta: 2,
        initiativeDelta: 2,
      },
    ]);
  });

  it('diffBattle: без роста статов hastes пуст; изменение count лечит/ранит, но не ускоряет', () => {
    const prev = planBattle([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 8, initialCount: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 7, pos: { x: 7, y: 3 } }),
    ]);
    const same = snapshot(prev);
    assert.deepEqual(plan.diffBattle(prev, same).hastes, []);

    const healed = snapshot(prev);
    unitIn(healed, 'p1_pikeman_0').count = 10;
    const hd = plan.diffBattle(prev, healed);
    assert.equal(hd.heals.length, 1);
    assert.deepEqual(hd.hastes, []);
  });

  it('planBattleTransition: lightning → hitMeta/projectile kind lightning, длительность SPELL_ANIM_MS', () => {
    const prev = planBattle([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 7, pos: { x: 7, y: 3 } }),
    ]);
    const next = snapshot(prev);
    unitIn(next, 'neutral_goblin_0').count = 1;
    const actions = [{ type: 'spell', unitId: 'p1_pikeman_0', spell: 'lightning', targetId: 'neutral_goblin_0' }];

    const p = plan.planBattleTransition(prev, next, actions);
    assert.equal(p.hasHits, true);
    assert.equal(p.hasRangedFx, true);
    assert.equal(p.hasHastes, false);
    assert.equal(p.projectiles.length, 1);
    assert.equal(p.projectiles[0].kind, 'lightning');
    assert.equal(p.hitMeta.get('neutral_goblin_0').kind, 'lightning');
    assert.equal(p.hitMeta.get('neutral_goblin_0').actorId, 'p1_pikeman_0');
    assert.equal(plan.battleTransitionDurationMs(p), plan.SPELL_ANIM_MS);
    assert.ok(plan.battleTransitionDurationMs(p) <= plan.FINAL_BLOW_BUDGET_MS);
  });

  it('planBattleTransition: lightning добивает последнего врага (финальный удар ≤ 400 мс)', () => {
    const prev = planBattle([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 6, pos: { x: 7, y: 3 } }),
    ]);
    const next = snapshot(prev);
    next.units = next.units.filter((u) => u.id !== 'neutral_goblin_0');
    const actions = [{ type: 'spell', unitId: 'p1_pikeman_0', spell: 'lightning', targetId: 'neutral_goblin_0' }];

    const p = plan.planBattleTransition(prev, next, actions);
    assert.equal(p.diff.hits[0].gone, true);
    assert.equal(p.diff.hits[0].delta, 6);
    assert.equal(p.projectiles[0].kind, 'lightning');
    const dur = plan.battleTransitionDurationMs(p);
    assert.equal(dur, plan.SPELL_ANIM_MS);
    assert.ok(dur <= plan.FINAL_BLOW_BUDGET_MS, `финальный удар ${dur} > 400`);
    assert.ok(dur < 3000);
  });

  it('planBattleTransition: haste → hasHastes, без попаданий, длительность HASTE_ANIM_MS', () => {
    const prev = planBattle([
      mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 5, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 4 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 7, pos: { x: 7, y: 3 } }),
    ]);
    const next = snapshot(prev);
    const target = unitIn(next, 'p1_pikeman_0');
    target.moveRange = 5;
    target.initiative = 8;
    target.hasted = true;
    const actions = [{ type: 'spell', unitId: 'p1_archer_0', spell: 'haste', targetId: 'p1_pikeman_0' }];

    const p = plan.planBattleTransition(prev, next, actions);
    assert.equal(p.hasHastes, true);
    assert.equal(p.hasHits, false);
    assert.equal(p.hasHeals, false);
    assert.equal(p.diff.hastes.length, 1);
    assert.equal(p.diff.hastes[0].unitId, 'p1_pikeman_0');
    assert.equal(p.projectiles.length, 0);
    assert.equal(plan.battleTransitionDurationMs(p), plan.HASTE_ANIM_MS);
    assert.ok(plan.battleTransitionDurationMs(p) <= plan.FINAL_BLOW_BUDGET_MS);
    assert.ok(plan.HASTE_ANIM_MS > 0 && plan.HASTE_ANIM_MS < 3000);
  });

  it('бюджеты анимаций M3: все константы < 3000 мс, заклинания/ускорение ≤ 400 мс', () => {
    for (const [name, value] of [
      ['BATTLE_MOVE_ANIM_MS', plan.BATTLE_MOVE_ANIM_MS],
      ['ATTACK_ANIM_MS', plan.ATTACK_ANIM_MS],
      ['RANGED_ANIM_MS', plan.RANGED_ANIM_MS],
      ['SPELL_ANIM_MS', plan.SPELL_ANIM_MS],
      ['HEAL_ANIM_MS', plan.HEAL_ANIM_MS],
      ['HASTE_ANIM_MS', plan.HASTE_ANIM_MS],
      ['PROC_ANIM_MS', plan.PROC_ANIM_MS],
    ]) {
      assert.ok(Number.isFinite(value) && value > 0 && value < 3000, `${name}=${value}`);
    }
    assert.equal(plan.FINAL_BLOW_BUDGET_MS, 400);
    assert.ok(plan.SPELL_ANIM_MS <= plan.FINAL_BLOW_BUDGET_MS);
    assert.ok(plan.HASTE_ANIM_MS <= plan.FINAL_BLOW_BUDGET_MS);
  });

  it('lightning + haste в одном переходе укладываются в финальный бюджет', () => {
    const prev = planBattle([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 5, pos: { x: 0, y: 4 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 6, pos: { x: 7, y: 3 } }),
    ]);
    const next = snapshot(prev);
    next.units = next.units.filter((u) => u.id !== 'neutral_goblin_0');
    const target = unitIn(next, 'p1_archer_0');
    target.moveRange = 5;
    target.initiative = 10;
    target.hasted = true;
    const actions = [
      { type: 'spell', unitId: 'p1_pikeman_0', spell: 'lightning', targetId: 'neutral_goblin_0' },
      { type: 'spell', unitId: 'p1_pikeman_0', spell: 'haste', targetId: 'p1_archer_0' },
    ];

    const p = plan.planBattleTransition(prev, next, actions);
    assert.equal(p.hasHits, true);
    assert.equal(p.hasHastes, true);
    const dur = plan.battleTransitionDurationMs(p);
    assert.ok(dur <= plan.FINAL_BLOW_BUDGET_MS, `смешанный переход ${dur} > 400`);
    assert.ok(dur < 3000);
  });
});

// ===========================================================================
// 7. Клиент: разметка, i18n, подсказки, стили и статические инварианты
// ===========================================================================

describe('M3: index.html — кнопки и правила', () => {
  it('кнопка #build-mage-guild в .town-controls, #lightning-btn/#haste-btn в .battle-controls', () => {
    const html = readPublic('index.html');
    assert.match(
      html,
      /id="build-mage-guild" type="button">Построить Гильдию магов \(-250\)<\/button>/
    );
    assert.match(html, /id="lightning-btn" type="button">Молния \(4\)<\/button>/);
    assert.match(html, /id="haste-btn" type="button">Ускорение \(2\)<\/button>/);

    const townStart = html.indexOf('class="town-controls"');
    const townEnd = html.indexOf('</div>', townStart);
    assert.ok(townStart >= 0 && townEnd > townStart);
    assert.ok(html.slice(townStart, townEnd).includes('id="build-mage-guild"'));

    const battleStart = html.indexOf('class="battle-controls"');
    const battleEnd = html.indexOf('</div>', battleStart);
    assert.ok(battleStart >= 0 && battleEnd > battleStart);
    const battleControls = html.slice(battleStart, battleEnd);
    assert.ok(battleControls.includes('id="lightning-btn"'));
    assert.ok(battleControls.includes('id="haste-btn"'));
    assert.ok(battleControls.includes('id="spell-btn"'));
    assert.ok(battleControls.includes('id="heal-btn"'));
  });

  it('правила в #rules-battle: 11 пунктов (было 9 + Гильдия + Молния/Ускорение), числа из кода', () => {
    const html = readPublic('index.html');
    const start = html.indexOf('id="rules-battle"');
    const end = html.indexOf('</section>', start);
    assert.ok(start >= 0 && end > start);
    const block = html.slice(start, end);
    const items = [...block.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1]);
    assert.equal(items.length, 11);
    assert.ok(block.includes(`<b>Гильдия магов (${engine.MAGE_GUILD_COST} золота):</b>`));
    assert.ok(block.includes(`Молния (${SPELLS.lightning.cost} маны):</b> отнимает ${SPELLS.lightning.damage} существ`));
    assert.ok(
      block.includes(
        `Ускорение (${SPELLS.haste.cost} маны):</b> даёт союзному отряду +${SPELLS.haste.moveRange} к скорости и +${SPELLS.haste.initiative} к инициативе`
      )
    );
    assert.ok(html.includes('Гильдия магов стоит <b>250 золота</b>'));
  });
});

describe('M3: i18n и messages_ru — RU/EN тексты', () => {
  it('ключи M3 есть в ru и en, без пустых строк; RU на кириллице, EN без кириллицы', () => {
    const keys = [
      'button.buildMageGuild',
      'button.lightning',
      'button.haste',
      'spell.lightning',
      'spell.haste',
      'battle.haste',
      'reject.mage_guild_required',
      'reject.already_hasted',
      'hint.mageGuildBuilt',
      'action.build_mage_guild',
      'action.spellLightning',
      'action.spellHaste',
      'rules.battle10',
      'rules.battle11',
    ];
    for (const key of keys) {
      for (const lang of ['ru', 'en']) {
        assert.equal(i18n.hasKey(lang, key), true, `${lang}: ${key}`);
        const value = i18n.t(key, {}, lang);
        assert.equal(typeof value, 'string');
        assert.ok(value.trim().length > 0, `${lang}.${key} пуст`);
        if (lang === 'en') assert.equal(/[А-Яа-яЁё]/.test(value), false, `${key}: кириллица в en`);
      }
      assert.ok(/[А-Яа-яЁё]/.test(i18n.t(key, {}, 'ru')), `${key}: нет кириллицы в ru`);
    }
    assert.equal(i18n.BUTTON_LABEL_KEYS['build-mage-guild'], 'button.buildMageGuild');
    assert.equal(i18n.hasKey('ru', 'rules.battle12'), false);
    assert.equal(i18n.hasKey('en', 'rules.battle12'), false);
  });

  it('кнопки/правила: числа в RU и EN синхронны с SPELLS и MAGE_GUILD_COST', () => {
    assert.equal(i18n.t('button.buildMageGuild', {}, 'ru'), 'Построить Гильдию магов (-250)');
    assert.equal(i18n.t('button.buildMageGuild', {}, 'en'), 'Build Mage Guild (-250)');
    assert.equal(i18n.t('button.lightning', {}, 'ru'), 'Молния (4)');
    assert.equal(i18n.t('button.lightning', {}, 'en'), 'Lightning (4)');
    assert.equal(i18n.t('button.haste', {}, 'ru'), 'Ускорение (2)');
    assert.equal(i18n.t('button.haste', {}, 'en'), 'Haste (2)');
    assert.ok(i18n.t('rules.battle10', {}, 'ru').includes(String(engine.MAGE_GUILD_COST)));
    assert.ok(i18n.t('rules.battle10', {}, 'en').includes(String(engine.MAGE_GUILD_COST)));
    for (const lang of ['ru', 'en']) {
      const text = i18n.t('rules.battle11', {}, lang);
      assert.ok(text.includes(String(SPELLS.lightning.cost)));
      assert.ok(text.includes(String(SPELLS.lightning.damage)));
      assert.ok(text.includes(String(SPELLS.haste.cost)));
      assert.ok(text.includes(`+${SPELLS.haste.moveRange}`));
    }
  });

  it('messages_ru: отказы, фразы действий, подписи и константа цены', () => {
    assert.equal(ru.MAGE_GUILD_COST_HINT, engine.MAGE_GUILD_COST);
    assert.equal(ru.MAGE_GUILD_COST_HINT, 250);
    assert.equal(ru.BUTTON_LABELS['build-mage-guild'], 'Построить Гильдию магов (-250)');
    assert.equal(ru.rejectMessage('mage_guild_required'), 'Нужна Гильдия магов');
    assert.equal(ru.rejectMessage('already_hasted'), 'Этот отряд уже ускорен');
    assert.equal(ru.actionPhrase({ type: 'build_mage_guild' }), 'Построена Гильдия магов');
    assert.equal(ru.actionPhrase({ type: 'spell', spell: 'lightning' }), 'Молния');
    assert.equal(ru.actionPhrase({ type: 'spell', spell: 'haste' }), 'Ускорение');
    assert.equal(ru.actionPhrase({ type: 'spell', spell: 'lightning', luck: false }), 'Молния');
    // отказы в бою тоже переводятся
    assert.equal(ru.rejectMessage('mage_guild_required', { phase: 'battle' }), 'Нужна Гильдия магов');
    assert.equal(ru.rejectMessage('already_hasted', { phase: 'battle' }), 'Этот отряд уже ускорен');
  });

  it('mageGuildBlockHint: казарма → уже построена → золото → пусто; RU/EN', () => {
    assert.equal(
      ru.mageGuildBlockHint({ player: { hasBarracks: false, gold: 999 } }),
      'Сначала постройте казарму'
    );
    assert.equal(
      ru.mageGuildBlockHint({ player: { hasBarracks: true, hasMageGuild: true, gold: 999 } }),
      'Гильдия магов уже построена'
    );
    assert.equal(
      ru.mageGuildBlockHint({ player: { hasBarracks: true, gold: 249 } }),
      'Недостаточно золота: нужно 250'
    );
    assert.equal(ru.mageGuildBlockHint({ player: { hasBarracks: true, gold: 250 } }), '');
    assert.equal(ru.mageGuildBlockHint({ player: null }), 'Сначала постройте казарму');
    assert.equal(
      ru.mageGuildBlockHint({ player: { hasBarracks: true, gold: 999 }, baseHint: 'Сейчас идёт бой' }),
      'Сейчас идёт бой'
    );
    assert.equal(
      ru.mageGuildBlockHint({ player: { hasBarracks: true, gold: 249 }, lang: 'en' }),
      'Not enough gold: need 250'
    );
    assert.equal(
      ru.mageGuildBlockHint({ player: { hasBarracks: false, gold: 250 }, lang: 'en' }),
      'Build the barracks first'
    );
    assert.equal(
      ru.mageGuildBlockHint({ player: { hasBarracks: true, hasMageGuild: true, gold: 250 }, lang: 'en' }),
      'The Mage Guild is already built'
    );
    assert.equal(ru.mageGuildBlockHint({ player: { hasBarracks: true, gold: 250 }, lang: 'en' }), '');
    assert.equal(
      /[A-Za-z]/.test(ru.mageGuildBlockHint({ player: { hasBarracks: false, gold: 250 } })),
      false
    );
    assert.equal(
      ru.rejectMessage('mage_guild_required', { lang: 'en' }),
      'The Mage Guild is required'
    );
    assert.equal(
      ru.actionPhrase({ type: 'spell', spell: 'lightning' }, { lang: 'en' }),
      'Lightning'
    );
  });
});

describe('M3: client.js, style.css и render_battle.js', () => {
  it('client.js: SPELL_UI с lightning/haste и требует гильдию', () => {
    const client = readPublic('client.js');
    assert.match(
      client,
      /lightning: \{ name: 'Молния', cost: 4, target: 'enemy', requiresMageGuild: true \}/
    );
    assert.match(
      client,
      /haste: \{ name: 'Ускорение', cost: 2, target: 'ally', requiresMageGuild: true \}/
    );
    assert.match(client, /fireball: \{ name: 'Огненный шар', cost: 3, target: 'enemy' \}/);
    assert.match(client, /heal: \{ name: 'Лечение', cost: 2, target: 'ally' \}/);
    assert.match(client, /lightning: 'spell\.lightning'/);
    assert.match(client, /haste: 'spell\.haste'/);
  });

  it('client.js: кнопки гильдии и заклинаний подключены к серверу', () => {
    const client = readPublic('client.js');
    assert.match(client, /getElementById\('build-mage-guild'\)/);
    assert.match(client, /action: \{ type: 'build_mage_guild' \}/);
    assert.match(client, /getElementById\('lightning-btn'\)/);
    assert.match(client, /getElementById\('haste-btn'\)/);
    assert.match(client, /toggleSpellMode\('lightning'\)/);
    assert.match(client, /toggleSpellMode\('haste'\)/);
    assert.match(client, /'build_mage_guild',/); // QUICK_ACTIONS
    assert.match(client, /lastType === 'build_mage_guild'/);
    assert.match(client, /mageGuildBlockHint\(\{ player: me, baseHint \}\)/);
  });

  it('client.js: гейт гильдии в hasMageGuild, isSpellTarget, toggleSpellMode и updateControls', () => {
    const client = readPublic('client.js');
    assert.match(client, /function hasMageGuild\(battle, owner = myPlayerId\)/);
    assert.match(client, /battle\.mageGuild && battle\.mageGuild\[owner\] === true/);
    assert.match(client, /if \(info\.requiresMageGuild && !hasMageGuild\(state && state\.battle\)\) return false;/);
    assert.match(client, /if \(spell === 'haste' && unit\.hasted === true\) return false;/);
    assert.match(client, /if \(info\.requiresMageGuild && !hasMageGuild\(battle\)\) return;/);
    assert.match(client, /const guild = hasMageGuild\(battle\);/);
    assert.match(client, /const needsGuild = SPELL_UI\[name\]\.requiresMageGuild === true;/);
    assert.match(client, /\(!needsGuild \|\| guild\)/);
    assert.match(client, /if \(needsGuild && !guild\) button\.title = t\('reject\.mage_guild_required'\);/);
    // наборы кнопок заклинаний включают оба новых заклинания
    assert.match(client, /\['lightning', lightningBtn\]/);
    assert.match(client, /\['haste', hasteBtn\]/);
    // spellTargets передаёт имя заклинания в рендер для цветной подсветки
    assert.match(client, /spell: spellMode,/);
  });

  it('client.js: эффекты Молнии (синий) и Ускорения (золото) детерминированы', () => {
    const client = readPublic('client.js');
    assert.match(client, /const isLightning = Boolean\(hitKind && hitKind\.kind === 'lightning'\);/);
    assert.match(client, /'#9fd8ff', '#4fa8ff', '#e8f6ff'/); // синие искры молнии
    assert.match(client, /\['#ffe08a', '#fff3c4', '#ffc857'\]/); // золотые искры ускорения
    assert.match(client, /kind: 'haste',/);
    assert.match(client, /text: t\('battle\.haste'\)/);
    assert.match(client, /hashString\(`haste:\$\{payload\.actionId\}:\$\{haste\.unitId\}`\)/);
    assert.match(client, /hashString\(`mage-guild:\$\{payload\.actionId\}`\)/);
    // в переходах боя участвуют hasHastes и звук лечения/баффа
    assert.match(client, /if \(!hasHits && !hasMoves && !hasHeals && !hasHastes && !hasProcs\)/);
    assert.match(client, /if \(hasHeals \|\| hasHastes\) playSfx\('heal'\);/);
  });

  it('render_battle.js: синяя молния и золотое кольцо ускорения, без Math.random', () => {
    const render = readPublic('render_battle.js');
    assert.match(render, /spellLightning: 'rgba\(110, 190, 255/);
    assert.match(render, /spellHaste: 'rgba\(255, 214, 102/);
    assert.match(render, /if \(proj\.kind === 'lightning'\)/);
    assert.match(render, /if \(flash\.kind === 'haste'\)/);
    assert.match(render, /if \(spellTargets\.spell === 'lightning'\)/);
    assert.match(render, /else if \(spellTargets\.spell === 'haste'\)/);
    assert.equal(/\bMath\.random\s*\(/.test(render), false, 'Math.random в рендере запрещён');
    const planSrc = readPublic('battle_plan.js');
    assert.equal(/\bMath\.random\s*\(/.test(planSrc), false, 'Math.random в плане анимаций запрещён');
  });

  it('style.css: новые кнопки и активные состояния оформлены', () => {
    const css = readPublic('style.css');
    for (const id of ['#build-mage-guild', '#lightning-btn', '#haste-btn']) {
      assert.ok(css.includes(id), ` нет стилей для ${id}`);
    }
    assert.ok(css.includes('#build-mage-guild:disabled'));
    assert.ok(css.includes('#lightning-btn:disabled'));
    assert.ok(css.includes('#haste-btn:disabled'));
    assert.match(css, /#lightning-btn\.spell-btn--active/);
    assert.match(css, /#haste-btn\.spell-btn--active/);
  });
});
