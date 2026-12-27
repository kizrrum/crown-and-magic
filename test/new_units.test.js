// H1: новые юниты — Кавалерия (cavalry) и Маг (mage).
// Логика: UNIT_TYPES и правило «маг без штрафа в ближнем бою» (server/battle.js),
// найм recruit_cavalry / recruit_mage (server/engine.js); проводка клиента:
// index.html (кнопки), client.js (действия и анимация), hero_view.js (подписи),
// battle_plan.js (хинты боя), unit_art.js (спрайты и иконки).
// Старые тесты не затрагиваются: pikeman/archer/goblin не менялись.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const engine = require('../server/engine');
const battleLogic = require('../server/battle');

let planMod = null;
let heroView = null;
let unitArt = null;
try {
  planMod = require('../public/battle_plan.js');
  heroView = require('../public/hero_view.js');
  unitArt = require('../public/unit_art.js');
} catch (err) {
  planMod = null;
  heroView = null;
  unitArt = null;
}

const SKIP =
  planMod && heroView && unitArt
    ? false
    : 'нужен Node 20.19+/22+ (require ES-модулей public/*.js)';

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const Q = String.fromCharCode(34); // двойная кавычка для статических проверок HTML
const Q1 = String.fromCharCode(39); // одинарная кавычка для includes-проверок client.js


function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
}

// ---------- fake Canvas 2D context с записью вызовов ----------
function makeCtx(log) {
  const base = {
    measureText(text) {
      return { width: String(text).length * 6 };
    },
  };
  return new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return (...args) => {
        log.push({ m: String(prop), args });
      };
    },
    set(target, prop, value) {
      target[prop] = value;
      log.push({ m: 'set:' + String(prop), args: [value] });
      return true;
    },
  });
}

function makeCanvas(width, height) {
  const log = [];
  const ctx = makeCtx(log);
  return {
    log,
    ctx,
    canvas: {
      width,
      height,
      getContext() {
        return ctx;
      },
    },
  };
}

// ---------- бой с новыми юнитами ----------
// Армия p1 по умолчанию: 2 кавалерии + 1 маг; защитник — нейтральный гоблин.
function makeBattle(army, monster) {
  const state = engine.createInitialState('room-h1');
  state.players[0].hero.army = army || [
    { type: 'cavalry', count: 2 },
    { type: 'mage', count: 1 },
  ];
  return battleLogic.createBattle(state, 'p1', 'neutral', {
    monster: monster || { type: 'goblin', count: 5 },
  });
}

function unitOf(battle, id) {
  return battle.units.find((u) => u.id === id);
}

describe('H1: UNIT_TYPES — кавалерия и маг', () => {
  it('cavalry: moveRange 5, высокие HP и урон, ближний бой', () => {
    const cav = battleLogic.NEW_UNIT_TYPES.cavalry;
    const pike = battleLogic.UNIT_TYPES.pikeman;
    assert.ok(cav, 'cavalry есть в таблице');
    assert.equal(cav.moveRange, 5);
    assert.equal(cav.range, 1);
    assert.ok(cav.hp > pike.hp);
    assert.ok(cav.damage > pike.damage);
    for (const key of ['hp', 'damage', 'attack', 'defense', 'initiative', 'range', 'moveRange']) {
      assert.ok(Number.isInteger(cav[key]), 'cavalry.' + key + ' — целое');
    }
  });

  it('mage: range 4 и noMeleePenalty (дальний бой без штрафа вплотную)', () => {
    const mage = battleLogic.NEW_UNIT_TYPES.mage;
    assert.ok(mage, 'mage есть в таблице');
    assert.equal(mage.range, 4);
    assert.equal(battleLogic.NO_MELEE_PENALTY_TYPES.includes('mage'), true);
    assert.equal(battleLogic.hasNoMeleePenalty({ type: 'mage' }), true);
    assert.equal(battleLogic.hasNoMeleePenalty({ type: 'archer' }), false);
    assert.equal(mage.moveRange, 3);
    for (const key of ['hp', 'damage', 'attack', 'defense', 'initiative', 'range', 'moveRange']) {
      assert.ok(Number.isInteger(mage[key]), 'mage.' + key + ' — целое');
    }
  });

  it('старые типы не изменились', () => {
    assert.deepEqual(Object.keys(battleLogic.UNIT_TYPES).sort(), ['archer', 'goblin', 'pikeman']);
    assert.deepEqual(battleLogic.UNIT_TYPES.pikeman, {
      hp: 5, damage: 5, attack: 5, defense: 5, initiative: 6, range: 1, moveRange: 3,
    });
    assert.deepEqual(battleLogic.UNIT_TYPES.archer, {
      hp: 4, damage: 5, attack: 6, defense: 3, initiative: 8, range: 3, moveRange: 3,
    });
    assert.deepEqual(battleLogic.UNIT_TYPES.goblin, {
      hp: 3, damage: 3, attack: 4, defense: 2, initiative: 4, range: 1, moveRange: 3,
    });
  });
});
describe('H1: бой — статы и правила новых юнитов', () => {
  it('createBattle: стеки cavalry и mage получают статы из таблицы', () => {
    const battle = makeBattle();
    const cav = unitOf(battle, 'p1_cavalry_0');
    const mage = unitOf(battle, 'p1_mage_1');
    assert.ok(cav && mage, 'оба стека в бою');
    assert.equal(cav.moveRange, 5);
    assert.equal(cav.hp, 8);
    assert.equal(cav.topHp, 8);
    assert.equal(cav.damage, 6);
    assert.equal(cav.attack, 6);
    assert.equal(cav.defense, 5);
    assert.equal(cav.initiative, 9);
    assert.equal(battleLogic.hasNoMeleePenalty(cav), false);
    assert.equal(mage.range, 4);
    assert.equal(battleLogic.hasNoMeleePenalty(mage), true);
    assert.equal(mage.moveRange, 3);
    assert.equal(mage.initialCount, 1);
  });

  it('кавалерия ходит на 5 клеток, на 6 — too_far', () => {
    const battle = makeBattle([{ type: 'cavalry', count: 1 }]);
    const unit = unitOf(battle, 'p1_cavalry_0');
    assert.equal(battle.currentUnitId, unit.id, 'кавалерия ходит первой (инициатива 9)');
    const far = battleLogic.applyBattleAction(battle, 'p1', {
      type: 'move', unitId: unit.id, to: { x: 6, y: unit.pos.y },
    });
    assert.deepEqual(far, { ok: false, reason: 'too_far' });
    const ok = battleLogic.applyBattleAction(battle, 'p1', {
      type: 'move', unitId: unit.id, to: { x: 5, y: unit.pos.y },
    });
    assert.equal(ok.ok, true);
    assert.deepEqual(unitOf(ok.battle, unit.id).pos, { x: 5, y: unit.pos.y });
  });

  it('маг вплотную: не блокируется и бьёт в полную силу', () => {
    const battle = makeBattle([{ type: 'mage', count: 1 }], { type: 'goblin', count: 20 });
    const mage = unitOf(battle, 'p1_mage_0');
    const goblin = unitOf(battle, 'neutral_goblin_0');
    mage.pos = { x: 6, y: goblin.pos.y };
    assert.equal(battleLogic.isBlockedInMelee(battle, mage), false);
    assert.equal(battleLogic.effectiveRange(battle, mage), 4);
    assert.equal(battleLogic.attacksAtHalfStrength(mage, goblin), false);
    const expected = battleLogic.calcDamage(1, 6, 2, 6, 3);
    assert.equal(expected, 6);
    const res = battleLogic.applyBattleAction(battle, 'p1', {
      type: 'attack', unitId: mage.id, targetId: goblin.id,
    });
    assert.equal(res.ok, true);
    assert.equal(unitOf(res.battle, goblin.id).count, 20 - expected);
  });

  it('регресс G2: стрелок вплотную блокируется и бьёт вполсилы', () => {
    const battle = makeBattle([{ type: 'archer', count: 1 }], { type: 'goblin', count: 20 });
    const archer = unitOf(battle, 'p1_archer_0');
    const goblin = unitOf(battle, 'neutral_goblin_0');
    archer.pos = { x: 6, y: goblin.pos.y };
    assert.equal(battleLogic.isBlockedInMelee(battle, archer), true);
    assert.equal(battleLogic.effectiveRange(battle, archer), 1);
    assert.equal(battleLogic.attacksAtHalfStrength(archer, goblin), true);
    const expected = Math.max(1, Math.floor(battleLogic.calcDamage(1, 6, 2, 5, 3) / 2));
    assert.equal(expected, 2);
    const res = battleLogic.applyBattleAction(battle, 'p1', {
      type: 'attack', unitId: archer.id, targetId: goblin.id,
    });
    assert.equal(res.ok, true);
    assert.equal(unitOf(res.battle, goblin.id).count, 20 - expected);
  });

  it('normalizeBattle: старый снапшот мага получает статы и noMeleePenalty', () => {
    const old = {
      attackerId: 'p1',
      defenderId: 'neutral',
      units: [{ id: 'p1_mage_0', owner: 'p1', type: 'mage', count: 2, pos: { x: 0, y: 3 } }],
      mana: { p1: 9, p2: 9 },
    };
    const norm = battleLogic.normalizeBattle(old);
    const mage = norm.units[0];
    assert.equal(battleLogic.hasNoMeleePenalty(mage), true);
    assert.equal(mage.range, 4);
    assert.equal(mage.hp, 4);
    assert.equal(mage.topHp, 4);
    assert.equal(mage.initialCount, 2);
    assert.equal(mage.retaliated, false);
    assert.equal(mage.defending, false);
    // без нормализации правило берётся из таблицы типов
    const stub = { type: 'mage', pos: { x: 0, y: 0 } };
    assert.equal(battleLogic.attacksAtHalfStrength(stub, { pos: { x: 1, y: 0 } }), false);
    assert.equal(battleLogic.attacksAtHalfStrength({ type: 'archer', pos: { x: 0, y: 0 } }, { pos: { x: 1, y: 0 } }), true);
  });
});
describe('H1: найм кавалерии и мага (server/engine.js)', () => {
  it('без казармы — barracks_required', () => {
    const state = engine.createInitialState('room-h1');
    assert.deepEqual(engine.applyAction(state, 'p1', { type: 'recruit_cavalry' }), {
      ok: false,
      reason: 'barracks_required',
    });
    assert.deepEqual(engine.applyAction(state, 'p1', { type: 'recruit_mage' }), {
      ok: false,
      reason: 'barracks_required',
    });
  });

  it('не хватает золота — not_enough_gold (149 для кавалерии, 199 для мага)', () => {
    const state = engine.createInitialState('room-h1');
    state.players[0].hasBarracks = true;
    state.players[0].gold = 149;
    assert.deepEqual(engine.applyAction(state, 'p1', { type: 'recruit_cavalry' }), {
      ok: false,
      reason: 'not_enough_gold',
    });
    state.players[0].gold = 199;
    assert.deepEqual(engine.applyAction(state, 'p1', { type: 'recruit_mage' }), {
      ok: false,
      reason: 'not_enough_gold',
    });
  });

  it('recruit_cavalry: 500 → 350 золота, стек кавалерии добавлен после пикинёров', () => {
    const state = engine.createInitialState('room-h1');
    state.players[0].hasBarracks = true;
    const res = engine.applyAction(state, 'p1', { type: 'recruit_cavalry' });
    assert.equal(res.ok, true);
    const p1 = res.state.players.find((p) => p.id === 'p1');
    assert.equal(p1.gold, 350);
    assert.deepEqual(p1.hero.army, [
      { type: 'pikeman', count: 10 },
      { type: 'cavalry', count: 1 },
    ]);
    assert.equal(res.state.actionSeq, state.actionSeq + 1);
    assert.equal(state.players[0].gold, 500, 'входной state не мутирован');
  });

  it('recruit_mage: 200 золота за мага, повторный найм увеличивает стек', () => {
    const state = engine.createInitialState('room-h1');
    state.players[0].hasBarracks = true;
    const first = engine.applyAction(state, 'p1', { type: 'recruit_mage' });
    const second = engine.applyAction(first.state, 'p1', { type: 'recruit_mage' });
    const p1 = second.state.players.find((p) => p.id === 'p1');
    assert.equal(p1.gold, 100);
    assert.deepEqual(p1.hero.army, [
      { type: 'pikeman', count: 10 },
      { type: 'mage', count: 2 },
    ]);
  });

  it('не свой ход и неизвестное действие — прежние причины', () => {
    const state = engine.createInitialState('room-h1');
    state.players[0].hasBarracks = true;
    assert.deepEqual(engine.applyAction(state, 'p2', { type: 'recruit_cavalry' }), {
      ok: false,
      reason: 'not_your_turn',
    });
    assert.deepEqual(engine.applyAction(state, 'p1', { type: 'recruit_dragon' }), {
      ok: false,
      reason: 'unknown_action',
    });
  });
});
describe('H1: подписи и хинты (hero_view.js, battle_plan.js)', { skip: SKIP }, () => {
  it('hero_view.js: UNIT_LABELS для cavalry и mage', () => {
    assert.equal(heroView.EXTRA_UNIT_LABELS.cavalry, 'Кавалерия');
    assert.equal(heroView.EXTRA_UNIT_LABELS.mage, 'Маг');
  });

  it('getHeroView: новые стеки идут с подписями и в общем счёте', () => {
    const state = engine.createInitialState('room-h1');
    state.players[0].hero.army = [
      { type: 'pikeman', count: 10 },
      { type: 'cavalry', count: 2 },
      { type: 'mage', count: 1 },
    ];
    const view = heroView.getHeroView(state, 'p1');
    assert.deepEqual(view.army.map((s) => s.label), ['Пикинёр', 'Кавалерия', 'Маг']);
    assert.equal(view.total, 13);
  });

  it('battle_plan.js: маг не блокируется в ближнем бою, стрелок блокируется', () => {
    const enemy = { owner: 'neutral', pos: { x: 0, y: 0 }, type: 'goblin', range: 1 };
    const mage = { owner: 'p1', pos: { x: 0, y: 1 }, type: 'mage', range: 4 };
    const archer = { owner: 'p1', pos: { x: 1, y: 0 }, type: 'archer', range: 3 };
    const units = [enemy, mage, archer];
    assert.equal(planMod.hasNoMeleePenalty(mage), true);
    assert.equal(planMod.hasNoMeleePenalty(archer), false);
    assert.equal(planMod.isBlockedInMelee(mage, units), false);
    assert.equal(planMod.effectiveAttackRange(mage, units), 4);
    assert.equal(planMod.isBlockedInMelee(archer, units), true);
    assert.equal(planMod.effectiveAttackRange(archer, units), 1);
  });
});
describe('H1: арт новых юнитов (public/unit_art.js)', { skip: SKIP }, () => {
  it('renderUnitIcon: иконки cavalry и mage рисуются и детерминированы', () => {
    for (const type of ['cavalry', 'mage']) {
      const a = makeCanvas(24, 24);
      const b = makeCanvas(24, 24);
      unitArt.renderUnitIcon(a.canvas, type, { owner: 'p1' });
      unitArt.renderUnitIcon(b.canvas, type, { owner: 'p1' });
      assert.ok(a.log.length > 20, 'иконка ' + type + ' рисуется');
      assert.deepEqual(a.log, b.log, 'иконка ' + type + ' детерминирована');
    }
  });

  it('иконки новых типов отличаются от «новобранца» (неизвестный тип)', () => {
    const cav = makeCanvas(24, 24);
    const mage = makeCanvas(24, 24);
    const dragon = makeCanvas(24, 24);
    unitArt.renderUnitIcon(cav.canvas, 'cavalry', { owner: 'p1' });
    unitArt.renderUnitIcon(mage.canvas, 'mage', { owner: 'p1' });
    unitArt.renderUnitIcon(dragon.canvas, 'dragon', { owner: 'p1' });
    assert.notDeepEqual(cav.log, dragon.log);
    assert.notDeepEqual(mage.log, dragon.log);
    assert.notDeepEqual(cav.log, mage.log);
  });

  it('drawUnitSprite: спрайты рисуются, детерминированы, idle меняет кадр', () => {
    for (const type of ['cavalry', 'mage']) {
      const unit = { id: 'p1_' + type + '_0', type, owner: 'p1' };
      const a = makeCanvas(64, 64);
      const b = makeCanvas(64, 64);
      const c = makeCanvas(64, 64);
      unitArt.drawUnitSprite(a.ctx, unit, 32, 32, { timeMs: 0 });
      unitArt.drawUnitSprite(b.ctx, unit, 32, 32, { timeMs: 0 });
      unitArt.drawUnitSprite(c.ctx, unit, 32, 32, { timeMs: 500 });
      assert.ok(a.log.length > 40, 'спрайт ' + type + ' рисуется');
      assert.deepEqual(a.log, b.log, 'спрайт ' + type + ' детерминирован');
      assert.notDeepEqual(a.log, c.log, 'idle-анимация ' + type + ' меняет кадр');
    }
  });

  it('idle: свои периоды у cavalry и mage, поза периодична', () => {
    assert.equal(unitArt.IDLE.cavalryPeriodMs, 1700);
    assert.equal(unitArt.IDLE.magePeriodMs, 2400);
    const mage = { id: 'p1_mage_0', type: 'mage', owner: 'p1' };
    const cav = { id: 'p1_cavalry_0', type: 'cavalry', owner: 'p1' };
    const m0 = unitArt.idlePose(mage, 0);
    const m1 = unitArt.idlePose(mage, 2400);
    assert.ok(Math.abs(m0.bob - m1.bob) < 1e-9);
    assert.ok(Math.abs(m0.sway - m1.sway) < 1e-9);
    const c0 = unitArt.idlePose(cav, 0);
    const c1 = unitArt.idlePose(cav, 1700);
    assert.ok(Math.abs(c0.bob - c1.bob) < 1e-9);
  });
});
describe('H1: проводка UI (index.html, client.js)', () => {
  it('index.html: кнопки найма кавалерии и мага', () => {
    const html = readPublic('index.html');
    assert.ok(html.includes('id=' + Q + 'recruit-cavalry' + Q));
    assert.ok(html.includes('id=' + Q + 'recruit-mage' + Q));
    assert.ok(html.includes('Recruit cavalry (-150)'));
    assert.ok(html.includes('Recruit mage (-200)'));
  });

  it('client.js: элементы, действия, анимация найма и порядок хода', () => {
    const client = readPublic('client.js');
    assert.ok(client.includes('getElementById(' + Q1 + 'recruit-cavalry' + Q1 + ')'));
    assert.ok(client.includes('getElementById(' + Q1 + 'recruit-mage' + Q1 + ')'));
    assert.ok(client.includes('setButtonDisabled(recruitCavalryBtn, !canAdventure)'));
    assert.ok(client.includes('setButtonDisabled(recruitMageBtn, !canAdventure)'));
    assert.match(client, /type: 'recruit_cavalry'/);
    assert.match(client, /type: 'recruit_mage'/);
    assert.match(client, /recruit_cavalry: 'cavalry'/);
    assert.match(client, /recruit_mage: 'mage'/);
    assert.ok(client.includes('if (RECRUIT_ACTIONS[lastType])'));
    assert.match(client, /cavalry: 9, mage: 7/);
  });

  it('случайность: в client.js один Math.random, в unit_art.js — ни одного', () => {
    const client = readPublic('client.js');
    assert.equal(client.split('Math.random(').length - 1, 1);
    const art = readPublic('unit_art.js');
    assert.equal(art.split('Math.random(').length - 1, 0);
  });
});
