// Автотесты ступени G2: классическая тактика боя.
// Проверяют server/battle.js (ответный удар retaliated 1 раз за раунд, ближний бой стрелков:
// effectiveRange/isBlockedInMelee и удар вполсилы, действие defend: +2 к защите до начала
// следующего хода отряда, фолбэки normalizeBattle для старых снапшотов, ИИ нейтралов),
// public/battle_plan.js (хинты effectiveAttackRange/isBlockedInMelee, пометка ответного удара
// в плане анимации) и статические проверки клиента (кнопка «Оборона», маркеры, стили).

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const battleLogic = require('../server/battle');
const {
  applyBattleAction,
  autoPlayNeutral,
  normalizeBattle,
  effectiveRange,
  isBlockedInMelee,
  createBattle,
  DEFEND_BONUS,
} = battleLogic;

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

function mkUnit({ id, owner, type, count, pos, retaliated, defending }) {
  const stats = STATS[type] || { hp: 1, damage: 1, attack: 1, defense: 1, initiative: 0, range: 1, moveRange: 3 };
  return {
    id,
    owner,
    type,
    count,
    initialCount: count,
    pos: { x: pos.x, y: pos.y },
    ...stats,
    topHp: stats.hp, // ступень G3: здоровье верхнего существа стека (1..hp)
    hasMoved: false,
    hasActed: false,
    retaliated: retaliated === true,
    defending: defending === true,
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

function attackAction(unitId, targetId) {
  return { type: 'attack', unitId, targetId };
}

function defendAction(unitId) {
  return { type: 'defend', unitId };
}

function unitById(battle, id) {
  return battle.units.find((u) => u.id === id);
}

// ---------------------------------------------------------------------------
// G2: флаги тактики у юнитов и совместимость старых снапшотов
// ---------------------------------------------------------------------------

describe('G2: флаги тактики (retaliated/defending) и normalizeBattle', () => {
  it('DEFEND_BONUS = 2, createBattle ставит флаги retaliated/defending в false', () => {
    assert.equal(DEFEND_BONUS, 2);
    const state = {
      players: ['p1', 'p2'].map((id) => ({
        id,
        hero: { pos: { x: 0, y: 0 }, army: [{ type: 'pikeman', count: 10 }], hp: 100, mana: 9 },
      })),
    };
    const battle = createBattle(state, 'p1', 'neutral', { monster: { type: 'goblin', count: 3 } });
    for (const unit of battle.units) {
      assert.equal(unit.retaliated, false, `${unit.id}: retaliated`);
      assert.equal(unit.defending, false, `${unit.id}: defending`);
    }
  });

  it('старый снапшот без флагов получает retaliated/defending = false, идемпотентно', () => {
    const old = {
      attackerId: 'p1',
      defenderId: 'neutral',
      grid: { width: 8, height: 6 },
      units: [
        { id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 }, hasMoved: false, hasActed: false },
        { id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 3 }, hasMoved: false, hasActed: false },
      ],
      currentUnitId: 'p1_pikeman_0',
      round: 1,
    };

    const next = normalizeBattle(old);
    assert.notEqual(next, old);
    assert.equal('retaliated' in old.units[0], false, 'вход не мутируется');
    assert.equal(next.units[0].retaliated, false);
    assert.equal(next.units[0].defending, false);
    assert.equal(next.units[1].retaliated, false);
    assert.equal(next.units[1].defending, false);
    assert.equal(normalizeBattle(next), next, 'идемпотентность');
  });

  it('валидный бой с флагами возвращается тем же объектом, флаги true сохраняются', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 }, defending: true }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 3 }, retaliated: true }),
    ]);
    assert.equal(normalizeBattle(battle), battle);
    assert.equal(unitById(battle, 'p1_pikeman_0').defending, true);
    assert.equal(unitById(battle, 'neutral_goblin_0').retaliated, true);
  });

  it('битые флаги (не boolean) считаются отсутствующими и нормализуются в false', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 3 } }),
    ]);
    battle.units[0].retaliated = 'yes';
    battle.units[1].defending = 1;
    const next = normalizeBattle(battle);
    assert.notEqual(next, battle);
    assert.equal(next.units[0].retaliated, false);
    assert.equal(next.units[1].defending, false);
  });
});

// ---------------------------------------------------------------------------
// G2: ответный удар (retaliated)
// ---------------------------------------------------------------------------

describe('G2: ответный удар — 1 раз за раунд, только в ближнем бою', () => {
  it('цель выжила в ближнем бою → отвечает и ставит флаг retaliated', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 2, pos: { x: 6, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 10, pos: { x: 7, y: 3 } }),
    ]);

    const res = applyBattleAction(battle, 'p1', attackAction('p1_pikeman_0', 'neutral_goblin_0'));
    assert.equal(res.ok, true, res.reason);
    // удар: 2 × 5 × 5 / (2 × 3) = 8.33 → 8 → гоблин 10 − 8 = 2
    assert.equal(unitById(res.battle, 'neutral_goblin_0').count, 2);
    // ответ: 2 × 3 × 4 / (5 × 5) = 0.96 → floor 0 → минимум 1 → пикинёр 2 − 1 = 1
    assert.equal(unitById(res.battle, 'p1_pikeman_0').count, 1);
    assert.equal(unitById(res.battle, 'neutral_goblin_0').retaliated, true);
    assert.equal(res.ended, undefined, 'оба стека живы');
    assert.equal(res.battle.currentUnitId, 'neutral_goblin_0');
  });

  it('второй ближний удар в том же раунде ответного удара не вызывает', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 2, pos: { x: 6, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 10, pos: { x: 7, y: 3 }, retaliated: true }),
    ]);

    const res = applyBattleAction(battle, 'p1', attackAction('p1_pikeman_0', 'neutral_goblin_0'));
    assert.equal(res.ok, true, res.reason);
    assert.equal(unitById(res.battle, 'neutral_goblin_0').count, 2);
    assert.equal(unitById(res.battle, 'p1_pikeman_0').count, 2, 'ответного удара нет — пикинёр цел');
  });

  it('стрельба с дистанции > 1 ответного удара не вызывает', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 2, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 12, pos: { x: 3, y: 3 } }),
    ]);

    const res = applyBattleAction(battle, 'p1', attackAction('p1_archer_0', 'neutral_goblin_0'));
    assert.equal(res.ok, true, res.reason);
    // 2 × 5 × 6 / (2 × 3) = 10 → гоблин 12 − 10 = 2
    assert.equal(unitById(res.battle, 'neutral_goblin_0').count, 2);
    assert.equal(unitById(res.battle, 'p1_archer_0').count, 2, 'стрелок не получил ответного удара');
    assert.equal(unitById(res.battle, 'neutral_goblin_0').retaliated, false);
  });

  it('погибшая цель не отвечает', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 6, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 3 } }),
    ]);

    const res = applyBattleAction(battle, 'p1', attackAction('p1_pikeman_0', 'neutral_goblin_0'));
    assert.equal(res.ok, true, res.reason);
    assert.equal(res.ended, 'attacker_wins');
    assert.equal(unitById(res.battle, 'p1_pikeman_0').count, 10);
    assert.deepEqual(res.battle.units.map((u) => u.id), ['p1_pikeman_0']);
  });

  it('ответный удар может убить инициатора → defender_wins', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 4, pos: { x: 3, y: 3 } }),
        mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 30, pos: { x: 4, y: 3 } }),
      ],
      { defenderId: 'p2' }
    );

    const res = applyBattleAction(battle, 'p1', attackAction('p1_pikeman_0', 'p2_pikeman_0'));
    assert.equal(res.ok, true, res.reason);
    // удар: 4 × 5 × 5 / (5 × 5) = 4 → 30 − 4 = 26; ответ: 26 × 5 × 5 / (5 × 5) = 26 ≥ 4
    assert.equal(unitById(res.battle, 'p2_pikeman_0').count, 26);
    assert.equal(res.ended, 'defender_wins');
    assert.deepEqual(res.battle.units.map((u) => u.id), ['p2_pikeman_0']);
    assert.equal(res.battle.currentUnitId, 'p2_pikeman_0');
  });

  it('ответный удар стрелка — вполсилы (floor(base / 2)), а не полной силой', () => {
    // дальний гоблин (initiative 4) держит раунд открытым: пикинёр (6) не последний в очереди,
    // поэтому флаг retaliated не сбрасывается сменой раунда
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 15, pos: { x: 3, y: 3 } }),
      mkUnit({ id: 'neutral_archer_0', owner: 'neutral', type: 'archer', count: 40, pos: { x: 4, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_1', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 5 } }),
    ]);

    const res = applyBattleAction(battle, 'p1', attackAction('p1_pikeman_0', 'neutral_archer_0'));
    assert.equal(res.ok, true, res.reason);
    // удар: 15 × 5 × 5 / (3 × 4) = 31.25 → 31 → стрелок 40 − 31 = 9
    assert.equal(unitById(res.battle, 'neutral_archer_0').count, 9);
    // ответ стрелка вплотную вполсилы: 9 × 5 × 6 / (5 × 5) = 10.8 → 10 → floor(10 / 2) = 5
    // (полной силой было бы 10 → пикинёр 5, а не 10)
    assert.equal(unitById(res.battle, 'p1_pikeman_0').count, 10);
    assert.equal(res.battle.round, 1);
    assert.equal(unitById(res.battle, 'neutral_archer_0').retaliated, true);
  });

  it('ответный удар по защищающемуся учитывает +2 к защите (unitDefense)', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 3, y: 3 }, defending: true }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 60, pos: { x: 4, y: 3 } }),
    ]);

    const res = applyBattleAction(battle, 'p1', attackAction('p1_pikeman_0', 'neutral_goblin_0'));
    assert.equal(res.ok, true, res.reason);
    // удар: 10 × 5 × 5 / (2 × 3) = 41.6 → 41 → гоблин 60 − 41 = 19
    assert.equal(unitById(res.battle, 'neutral_goblin_0').count, 19);
    // ответ по защищающемуся: 19 × 3 × 4 / ((5 + 2) × 5) = 228 / 35 = 6.51 → 6 → пикинёр 10 − 6 = 4
    // (без «Обороны» было бы 228 / 25 = 9 → пикинёр 1)
    assert.equal(unitById(res.battle, 'p1_pikeman_0').count, 4);
  });

  it('флаг retaliated сбрасывается в начале нового раунда', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 6, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 50, pos: { x: 7, y: 3 } }),
    ]);

    const hit = applyBattleAction(battle, 'p1', attackAction('p1_pikeman_0', 'neutral_goblin_0'));
    assert.equal(hit.ok, true, hit.reason);
    // удар: 10 × 5 × 5 / (2 × 3) = 41 → гоблин 50 − 41 = 9; ответ: 9 × 3 × 4 / 25 = 4 → пикинёр 6
    assert.equal(unitById(hit.battle, 'neutral_goblin_0').count, 9);
    assert.equal(unitById(hit.battle, 'neutral_goblin_0').retaliated, true);
    assert.equal(unitById(hit.battle, 'p1_pikeman_0').count, 6);
    assert.equal(hit.battle.currentUnitId, 'neutral_goblin_0');

    // гоблин — последний в очереди раунда: его wait закрывает раунд и сбрасывает флаги тактики
    const round2 = applyBattleAction(hit.battle, 'neutral', { type: 'wait', unitId: 'neutral_goblin_0' });
    assert.equal(round2.ok, true, round2.reason);
    assert.equal(round2.battle.round, 2);
    assert.equal(unitById(round2.battle, 'neutral_goblin_0').retaliated, false);
    assert.equal(unitById(round2.battle, 'p1_pikeman_0').retaliated, false);
    assert.equal(round2.battle.currentUnitId, 'p1_pikeman_0');
  });
});

// ---------------------------------------------------------------------------
// G2: ближний бой стрелков (effectiveRange / удар вполсилы)
// ---------------------------------------------------------------------------

describe('G2: ближний бой стрелков', () => {
  it('isBlockedInMelee/effectiveRange: рядом враг — блок и радиус 1, иначе range', () => {
    const archer = mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 2, pos: { x: 3, y: 3 } });
    const near = mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 4, y: 3 } });
    const far = mkUnit({ id: 'neutral_goblin_1', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 6, y: 3 } });
    const ally = mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 4, y: 3 } });
    const melee = mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 3, y: 3 } });

    const withNear = battleOf([archer, near, far]);
    assert.equal(isBlockedInMelee(withNear, archer), true);
    assert.equal(effectiveRange(withNear, archer), 1);

    const withFar = battleOf([archer, far]);
    assert.equal(isBlockedInMelee(withFar, archer), false);
    assert.equal(effectiveRange(withFar, archer), 3);

    // свой юнит рядом (и враг далеко) — стрелок не заблокирован
    const withAlly = battleOf([archer, ally, far]);
    assert.equal(isBlockedInMelee(withAlly, archer), false);
    assert.equal(effectiveRange(withAlly, archer), 3);

    // юнит ближнего боя не блокируется никогда
    assert.equal(isBlockedInMelee(withNear, melee), false);
    assert.equal(effectiveRange(withNear, melee), 1);
  });

  it('заблокированный стрелок не может стрелять на дистанцию — out_of_range', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 2, pos: { x: 3, y: 3 } }),
        mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 12, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'p2_goblin_0', owner: 'p2', type: 'goblin', count: 1, pos: { x: 4, y: 3 } }),
      ],
      { defenderId: 'p2' }
    );

    // враг на дистанции 3, но рядом (4,3) стоит живой враг — стрелять далеко нельзя
    assert.deepEqual(
      applyBattleAction(battle, 'p1', attackAction('p1_archer_0', 'p2_pikeman_0')),
      { ok: false, reason: 'out_of_range' }
    );
  });

  it('заблокированный стрелок бьёт соседнего врага вполсилы; после его гибели блок снимается', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 2, pos: { x: 3, y: 3 } }),
        mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 12, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'p2_goblin_0', owner: 'p2', type: 'goblin', count: 1, pos: { x: 4, y: 3 } }),
      ],
      { defenderId: 'p2' }
    );

    // вплотную: 2 × 5 × 6 / (2 × 3) = 10 → floor(10 / 2) = 5 ≥ 1 → гоблин погибает,
    // ответного удара нет (цель мертва), бой продолжается
    const res = applyBattleAction(battle, 'p1', attackAction('p1_archer_0', 'p2_goblin_0'));
    assert.equal(res.ok, true, res.reason);
    assert.equal(res.ended, undefined);
    assert.deepEqual(res.battle.units.map((u) => u.id).sort(), ['p1_archer_0', 'p2_pikeman_0']);

    // блок снят: рядом врагов нет → эффективная дальность снова 3
    const archer = unitById(res.battle, 'p1_archer_0');
    assert.equal(isBlockedInMelee(res.battle, archer), false);
    assert.equal(effectiveRange(res.battle, archer), 3);
  });

  it('заблокированный стрелок бьёт вполсилы: 3 × 5 × 6 / 25 = 3 → 1 потеря, а не 3', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 3, pos: { x: 3, y: 3 } }),
        mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 200, pos: { x: 4, y: 3 } }),
      ],
      { defenderId: 'p2' }
    );

    const res = applyBattleAction(battle, 'p1', attackAction('p1_archer_0', 'p2_pikeman_0'));
    assert.equal(res.ok, true, res.reason);
    assert.equal(unitById(res.battle, 'p2_pikeman_0').count, 199, 'вполсилы: 3 / 2 = 1');
    // выживший пикинёр отвечает: 199 × 5 × 5 / (3 × 4) = 414 ≥ 3 → стрелок погибает
    assert.equal(res.ended, 'defender_wins');
    assert.deepEqual(res.battle.units.map((u) => u.id), ['p2_pikeman_0']);
  });

  it('ИИ нейтралов: заблокированный стрелок бьёт только соседнего врага (не далёкого)', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'p1_pikeman_1', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 4, y: 3 } }),
        mkUnit({ id: 'neutral_archer_0', owner: 'neutral', type: 'archer', count: 2, pos: { x: 3, y: 3 } }),
      ],
      { currentUnitId: 'neutral_archer_0' }
    );

    const auto = autoPlayNeutral(battle);
    assert.equal(auto.ok, true, auto.reason);
    assert.deepEqual(auto.actions, [
      { type: 'attack', unitId: 'neutral_archer_0', targetId: 'p1_pikeman_1' },
    ]);
    // вполсилы: floor(2 × 5 × 6 / 25) = 2 → floor(2 / 2) = 1 → пикинёр 10 − 1 = 9;
    // выживший пикинёр отвечает: floor(9 × 5 × 5 / (3 × 4)) = 18 ≥ 2 → стрелок погибает
    assert.equal(unitById(auto.battle, 'p1_pikeman_1').count, 9);
    assert.equal(auto.ended, 'attacker_wins');
  });
});

// ---------------------------------------------------------------------------
// G2: действие «Оборона» (defend)
// ---------------------------------------------------------------------------

describe('G2: действие defend — +2 к защите до начала следующего хода отряда', () => {
  function p1VsGoblin() {
    return battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 3 } }),
    ]);
  }

  it('defend помечает hasActed/defending и передаёт ход', () => {
    const battle = p1VsGoblin();
    const before = snapshot(battle);
    const res = applyBattleAction(battle, 'p1', defendAction('p1_pikeman_0'));
    assert.equal(res.ok, true, res.reason);
    assert.equal(Object.prototype.hasOwnProperty.call(res, 'ended'), false);
    const unit = unitById(res.battle, 'p1_pikeman_0');
    assert.equal(unit.hasActed, true);
    assert.equal(unit.defending, true);
    assert.equal(unit.count, 10, 'оборона не лечит и не двигает');
    assert.deepEqual(unit.pos, { x: 0, y: 3 });
    assert.equal(res.battle.currentUnitId, 'neutral_goblin_0');
    assert.equal(res.battle.round, 1);
    assert.deepEqual(snapshot(battle), before, 'вход не мутируется');
  });

  it('+2 к защите уменьшает входящий урон: 20 гоблинов бьют на 6, а не на 9', () => {
    const defended = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 3, y: 3 }, defending: true }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 20, pos: { x: 4, y: 3 } }),
      ],
      { currentUnitId: 'neutral_goblin_0' }
    );
    const resDefended = applyBattleAction(defended, 'neutral', attackAction('neutral_goblin_0', 'p1_pikeman_0'));
    assert.equal(resDefended.ok, true, resDefended.reason);
    // 20 × 3 × 4 / ((5 + 2) × 5) = 240 / 35 = 6.85 → 6 → пикинёр 10 − 6 = 4
    assert.equal(unitById(resDefended.battle, 'p1_pikeman_0').count, 4);
    // выживший пикинёр отвечает: floor(4 × 5 × 5 / (2 × 3)) = 16 → гоблин 20 − 16 = 4
    assert.equal(unitById(resDefended.battle, 'neutral_goblin_0').count, 4);

    const plain = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 3, y: 3 } }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 20, pos: { x: 4, y: 3 } }),
      ],
      { currentUnitId: 'neutral_goblin_0' }
    );
    const resPlain = applyBattleAction(plain, 'neutral', attackAction('neutral_goblin_0', 'p1_pikeman_0'));
    // без обороны: 240 / 25 = 9.6 → 9 → пикинёр 10 − 9 = 1
    assert.equal(unitById(resPlain.battle, 'p1_pikeman_0').count, 1);
  });

  it('бонус действует до начала следующего хода отряда (сброс в новом раунде)', () => {
    const battle = p1VsGoblin();
    const res = applyBattleAction(battle, 'p1', defendAction('p1_pikeman_0'));
    assert.equal(res.battle.currentUnitId, 'neutral_goblin_0');

    const round2 = applyBattleAction(res.battle, 'neutral', { type: 'wait', unitId: 'neutral_goblin_0' });
    assert.equal(round2.ok, true, round2.reason);
    assert.equal(round2.battle.round, 2);
    const unit = unitById(round2.battle, 'p1_pikeman_0');
    assert.equal(unit.defending, false, 'к началу своего следующего хода бонус снят');
    assert.equal(unit.hasActed, false);
    assert.equal(round2.battle.currentUnitId, 'p1_pikeman_0');
  });

  it('fireball игнорирует «Оборону»: заклинание снимает ровно 3 существа', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
        mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 10, pos: { x: 7, y: 3 }, defending: true }),
      ],
      { defenderId: 'p2' }
    );

    const res = applyBattleAction(battle, 'p1', {
      type: 'spell',
      unitId: 'p1_pikeman_0',
      spell: 'fireball',
      targetId: 'p2_pikeman_0',
    });
    assert.equal(res.ok, true, res.reason);
    assert.equal(unitById(res.battle, 'p2_pikeman_0').count, 7);
    assert.deepEqual(res.battle.mana, { p1: 6, p2: 9 });
  });

  it('defend отклоняется по общим правилам: not_your_unit, wrong_unit, unknown_action', () => {
    const battle = p1VsGoblin();
    assert.deepEqual(applyBattleAction(battle, 'neutral', defendAction('p1_pikeman_0')), {
      ok: false,
      reason: 'not_your_unit',
    });
    assert.deepEqual(applyBattleAction(battle, 'p1', defendAction('neutral_goblin_0')), {
      ok: false,
      reason: 'wrong_unit',
    });
    assert.deepEqual(applyBattleAction(battle, 'p1', { type: 'defend' }), {
      ok: false,
      reason: 'wrong_unit',
    });
    assert.deepEqual(applyBattleAction(battle, 'p1', { type: 'fortify', unitId: 'p1_pikeman_0' }), {
      ok: false,
      reason: 'unknown_action',
    });
    assert.equal(unitById(battle, 'p1_pikeman_0').defending, false, 'отказы не меняют бой');
  });

  it('defend работает и в старом бою из снапшота (флаги дозаполняются)', () => {
    const old = {
      attackerId: 'p1',
      defenderId: 'neutral',
      grid: { width: 8, height: 6 },
      units: [
        { id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 }, hasMoved: false, hasActed: false },
        { id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 3 }, hasMoved: false, hasActed: false },
      ],
      currentUnitId: 'p1_pikeman_0',
      round: 1,
    };

    const res = applyBattleAction(old, 'p1', defendAction('p1_pikeman_0'));
    assert.equal(res.ok, true, res.reason);
    assert.equal(unitById(res.battle, 'p1_pikeman_0').defending, true);
    assert.equal(unitById(res.battle, 'p1_pikeman_0').retaliated, false);
    assert.equal('defending' in old.units[0], false, 'вход не мутируется');
  });
});

// ---------------------------------------------------------------------------
// G2: план анимации боя и хинты (public/battle_plan.js)
// ---------------------------------------------------------------------------

describe('G2: план анимации боя и хинты (public/battle_plan.js)', { skip: SKIP_PLAN }, () => {
  it('атака + ответный удар → два попадания, ответ помечен, 300 мс ≤ 400', () => {
    const prev = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 15, pos: { x: 3, y: 3 } }),
      mkUnit({ id: 'neutral_archer_0', owner: 'neutral', type: 'archer', count: 40, pos: { x: 4, y: 3 } }),
    ]);
    const next = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 3, y: 3 } }),
      mkUnit({ id: 'neutral_archer_0', owner: 'neutral', type: 'archer', count: 9, pos: { x: 4, y: 3 }, retaliated: true }),
    ]);
    const action = attackAction('p1_pikeman_0', 'neutral_archer_0');

    const p = plan.planBattleTransition(prev, next, [action]);
    assert.equal(p.hasHits, true);
    assert.equal(p.diff.hits.length, 2);
    const mainHit = p.diff.hits.find((h) => h.targetId === 'neutral_archer_0');
    const counter = p.diff.hits.find((h) => h.targetId === 'p1_pikeman_0');
    assert.equal(mainHit.retaliation, undefined, 'удар инициатора не помечен как ответный');
    assert.equal(counter.retaliation, true, 'ответный удар помечен');
    assert.equal(p.hasRetaliation, true);
    assert.equal(counter.attackerId, 'neutral_archer_0');
    assert.equal(p.hitMeta.get('neutral_archer_0').kind, 'melee');
    assert.equal(p.hitMeta.has('p1_pikeman_0'), false, 'у ответного удара нет своего действия');
    assert.equal(plan.battleTransitionDurationMs(p), plan.ATTACK_ANIM_MS);
    assert.ok(plan.battleTransitionDurationMs(p) <= plan.FINAL_BLOW_BUDGET_MS);
  });

  it('defend без изменений в бою → быстрый путь (BATTLE_MOVE_ANIM_MS)', () => {
    const prev = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 3 } }),
    ]);
    const next = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 }, defending: true }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 3 } }),
      ],
      { currentUnitId: 'neutral_goblin_0' }
    );

    const p = plan.planBattleTransition(prev, next, [defendAction('p1_pikeman_0')]);
    assert.equal(p.hasHits, false);
    assert.equal(p.hasMoves, false);
    assert.equal(p.hasHeals, false);
    assert.equal(p.hasRetaliation, false);
    assert.equal(plan.battleTransitionDurationMs(p), plan.BATTLE_MOVE_ANIM_MS);
  });

  it('хинты: effectiveAttackRange/isBlockedInMelee и DEFEND_BONUS синхронны с сервером', () => {
    assert.equal(plan.DEFEND_BONUS, DEFEND_BONUS);
    const archer = { id: 'a', owner: 'p1', type: 'archer', range: 3, pos: { x: 3, y: 3 } };
    const nearEnemy = { id: 'g', owner: 'neutral', type: 'goblin', range: 1, pos: { x: 4, y: 3 } };
    const farEnemy = { id: 'g2', owner: 'neutral', type: 'goblin', range: 1, pos: { x: 6, y: 3 } };
    const ally = { id: 'p', owner: 'p1', type: 'pikeman', range: 1, pos: { x: 4, y: 3 } };

    assert.equal(plan.isBlockedInMelee(archer, [archer, nearEnemy, farEnemy]), true);
    assert.equal(plan.effectiveAttackRange(archer, [archer, nearEnemy, farEnemy]), 1);
    assert.equal(plan.isBlockedInMelee(archer, [archer, farEnemy]), false);
    assert.equal(plan.effectiveAttackRange(archer, [archer, farEnemy]), 3);
    assert.equal(plan.isBlockedInMelee(archer, [archer, ally, farEnemy]), false);
    // фолбэк для старых снапшотов без range и защита от мусора
    const old = { id: 'x', owner: 'p1', pos: { x: 3, y: 3 } };
    assert.equal(plan.effectiveAttackRange(old, [old, nearEnemy]), 1);
    assert.equal(plan.isBlockedInMelee(null, []), false);
    assert.equal(plan.isBlockedInMelee(archer, null), false);
    assert.equal(plan.effectiveAttackRange(null, []), plan.DEFAULT_UNIT_RANGE);
  });
});

// ---------------------------------------------------------------------------
// G2: клиент — кнопка «Оборона», маркеры и подсказки (статические проверки)
// ---------------------------------------------------------------------------

describe('G2: клиент — кнопка «Оборона», маркеры и подсказки', () => {
  it('index.html: кнопка «Оборона (+2)» в панели боя, прежние кнопки на месте', () => {
    const html = readPublic('index.html');
    assert.match(html, /id="defend-btn"[^>]*>Оборона \(\+2\)</);
    assert.match(html, /id="wait-btn"/);
    assert.match(html, /id="spell-btn"/);
    assert.match(html, /id="heal-btn"/);
  });

  it('client.js: кнопка подключена, hover по effectiveAttackRange, ступенчатый ответный удар', () => {
    const client = readPublic('client.js');
    assert.match(client, /effectiveAttackRange,/);
    assert.match(client, /getElementById\('defend-btn'\)/);
    assert.match(client, /setButtonDisabled\(defendBtn, !unit\)/);
    assert.match(client, /action: \{ type: 'defend', unitId: currentUnit\.id \}/);
    assert.match(client, /const attackRange = effectiveAttackRange\(currentUnit, state\.battle\.units\)/);
    assert.match(client, /hit\.retaliation === true/);
  });

  it('render_battle.js: подсказки по effectiveAttackRange и маркеры тактики', () => {
    const src = readPublic('render_battle.js');
    assert.match(src, /import \{ effectiveAttackRange, isBlockedInMelee \} from '\.\/battle_plan\.js'/);
    assert.match(src, /const attackRange = effectiveAttackRange\(current, battle\.units\)/);
    assert.match(src, /if \(unit\.defending === true\) drawDefendBadge\(ctx, cx, cy\)/);
    assert.match(src, /if \(isBlockedInMelee\(unit, battle\.units\)\) drawMeleeBlockBadge\(ctx, cx, cy\)/);
    assert.equal(/Math\.random\s*\(/.test(src), false);
    assert.equal(/performance\.now\s*\(|Date\.now\s*\(/.test(src), false);
    // инварианты ступени F2/E5 не сломаны
    assert.match(src, /drawHitPoints\(ctx, unit\.count, cx, cy, unit\.owner, ownerColor\)/);
    for (const token of ['spellTargets', 'spellAlly', 'spellEnemy', 'hoverAlly']) {
      assert.ok(src.includes(token), `render_battle.js сохраняет ${token}`);
    }
  });

  it('style.css: стили кнопки «Оборона»', () => {
    const css = readPublic('style.css');
    assert.match(css, /#defend-btn \{/);
    assert.match(css, /#defend-btn:hover:not\(:disabled\)/);
    assert.match(css, /#defend-btn:disabled/);
  });

  it('battle_plan.js: экспортирует хинты G2 и помечает ответный удар', () => {
    const src = readPublic('battle_plan.js');
    assert.match(src, /export const DEFEND_BONUS = 2/);
    assert.match(src, /export function isBlockedInMelee\(/);
    assert.match(src, /export function effectiveAttackRange\(/);
    assert.match(src, /hit\.retaliation = true/);
    assert.match(src, /hasRetaliation/);
    assert.equal(/Math\.random\s*\(/.test(src), false);
  });
});








