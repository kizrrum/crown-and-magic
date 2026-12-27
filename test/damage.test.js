// Автотесты ступени E4: единая таблица параметров юнитов и формула урона f(count, atk, def).
// Проверяют server/battle.js: UNIT_TYPES (hp/damage/attack/defense/initiative/range/moveRange),
// calcDamage при разных соотношениях атаки и защиты (минимум 1 при попадании, защита от 0 и
// отрицательных значений), фолбэки normalizeBattle для снапшотов без attack/defense и
// применение формулы в реальном бою (applyBattleAction / createBattle).

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  createBattle,
  applyBattleAction,
  normalizeBattle,
  calcDamage,
  UNIT_TYPES,
} = require('../server/battle');

// Ожидаемая таблица (дублируется намеренно: тест фиксирует контракт чисел UNIT_TYPES).
const EXPECTED_TABLE = {
  pikeman: { hp: 5, damage: 5, attack: 5, defense: 5, initiative: 6, range: 1, moveRange: 3 },
  archer: { hp: 4, damage: 5, attack: 6, defense: 3, initiative: 8, range: 3, moveRange: 3 },
  goblin: { hp: 3, damage: 3, attack: 4, defense: 2, initiative: 4, range: 1, moveRange: 3 },
};

const TABLE_KEYS = ['hp', 'damage', 'attack', 'defense', 'initiative', 'range', 'moveRange'];

function mkUnit({ id, owner, type, count, pos }) {
  return {
    id,
    owner,
    type,
    count,
    initialCount: count, // ступень E5: стартовый размер стека (потолок лечения heal)
    pos: { x: pos.x, y: pos.y },
    ...EXPECTED_TABLE[type],
    topHp: EXPECTED_TABLE[type].hp, // ступень G3: здоровье верхнего существа стека (1..hp)
    hasMoved: false,
    hasActed: false,
    // Ступень G2: флаги тактики боя (ответный удар 1 раз за раунд, «Оборона» +2 к защите)
    retaliated: false,
    defending: false,
  };
}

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

function attack(battle, unitId, targetId) {
  return applyBattleAction(battle, 'p1', { type: 'attack', unitId, targetId });
}

describe('E4: единая таблица параметров юнитов (UNIT_TYPES)', () => {
  it('у каждого типа ровно 7 параметров и значения совпадают с контрактом', () => {
    assert.deepEqual(Object.keys(UNIT_TYPES).sort(), ['archer', 'goblin', 'pikeman']);
    for (const [type, expected] of Object.entries(EXPECTED_TABLE)) {
      assert.deepEqual(UNIT_TYPES[type], expected, type);
      assert.deepEqual(Object.keys(UNIT_TYPES[type]).sort(), TABLE_KEYS.slice().sort(), type);
    }
  });

  it('createBattle переносит весь профиль из таблицы в BattleUnit', () => {
    const state = {
      players: [
        { id: 'p1', hero: { army: [{ type: 'pikeman', count: 10 }, { type: 'archer', count: 2 }] } },
        { id: 'p2', hero: { army: [{ type: 'pikeman', count: 10 }] } },
      ],
    };

    const battle = createBattle(state, 'p1', 'p2', null);
    const pike = battle.units.find((u) => u.id === 'p1_pikeman_0');
    const arch = battle.units.find((u) => u.id === 'p1_archer_1');
    const enemy = battle.units.find((u) => u.id === 'p2_pikeman_0');

    assert.deepEqual(
      {
        hp: pike.hp,
        damage: pike.damage,
        attack: pike.attack,
        defense: pike.defense,
        initiative: pike.initiative,
        range: pike.range,
        moveRange: pike.moveRange,
      },
      EXPECTED_TABLE.pikeman
    );
    assert.equal(arch.hp, EXPECTED_TABLE.archer.hp);
    assert.equal(arch.damage, EXPECTED_TABLE.archer.damage);
    assert.equal(arch.attack, EXPECTED_TABLE.archer.attack);
    assert.equal(arch.defense, EXPECTED_TABLE.archer.defense);
    assert.deepEqual([enemy.hp, enemy.damage, enemy.attack, enemy.defense], [5, 5, 5, 5]);
  });

  it('normalizeBattle: снапшот без attack/defense/hp/damage получает фолбэки из таблицы', () => {
    const old = {
      attackerId: 'p1',
      defenderId: 'neutral',
      grid: { width: 8, height: 6 },
      units: [
        { id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 10, pos: { x: 0, y: 3 }, initiative: 6, range: 1, moveRange: 3, hasMoved: false, hasActed: false },
        { id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 3, pos: { x: 7, y: 3 }, initiative: 4, range: 1, moveRange: 3, hasMoved: false, hasActed: false },
      ],
      currentUnitId: 'p1_pikeman_0',
      round: 1,
      mana: { p1: 9, p2: 9 },
    };

    const next = normalizeBattle(old);
    assert.notEqual(next, old);
    assert.equal('attack' in old.units[0], false); // вход не мутируется
    assert.equal(next.units[0].attack, 5);
    assert.equal(next.units[0].defense, 5);
    assert.equal(next.units[0].hp, 5);
    assert.equal(next.units[0].damage, 5);
    assert.equal(next.units[1].attack, 4);
    assert.equal(next.units[1].defense, 2);
    assert.equal(next.units[1].hp, 3);
    assert.equal(next.units[1].damage, 3);
    assert.equal(normalizeBattle(next), next);
  });
});

describe('E4: формула урона f(count, atk, def) = max(1, floor(count * atk / def))', () => {
  it('равные атака и защита: 1:1 — стек убивает по одному существу на каждое своё', () => {
    assert.equal(calcDamage(10, 5, 5), 10);
    assert.equal(calcDamage(1, 1, 1), 1);
    assert.equal(calcDamage(7, 3, 3), 7);
    assert.equal(calcDamage(12, 10, 10), 12);
  });

  it('атака больше защиты: потери растут пропорционально atk / def', () => {
    assert.equal(calcDamage(10, 6, 5), 12); // floor(60 / 5)
    assert.equal(calcDamage(10, 10, 5), 20); // 2:1
    assert.equal(calcDamage(4, 8, 4), 8); // 2:1
    assert.equal(calcDamage(10, 15, 5), 30); // 3:1
  });

  it('атака меньше защиты: потерь меньше, чем существ в атакующем стеке', () => {
    assert.equal(calcDamage(10, 4, 5), 8);
    assert.equal(calcDamage(10, 2, 5), 4);
    assert.equal(calcDamage(10, 1, 10), 1);
    assert.ok(calcDamage(10, 4, 5) < calcDamage(10, 5, 5));
  });

  it('дробный результат округляется вниз (floor)', () => {
    assert.equal(calcDamage(7, 5, 3), 11); // 35 / 3 = 11.66
    assert.equal(calcDamage(1, 5, 4), 1); // 1.25 → 1
    assert.equal(calcDamage(3, 6, 5), 3); // 3.6 → 3
  });

  it('минимум 1 существо при попадании: огромная защита, нулевая или отрицательная атака', () => {
    assert.equal(calcDamage(1, 1, 100), 1);
    assert.equal(calcDamage(1, 5, 1000), 1);
    assert.equal(calcDamage(10, 0, 5), 1); // нулевая атака
    assert.equal(calcDamage(10, -3, 5), 1); // отрицательная атака
    assert.equal(calcDamage(0, 5, 5), 1); // пустой стек
    assert.equal(calcDamage(-10, 5, 5), 1); // отрицательный count
  });

  it('защита 0 или отрицательная не даёт деления на ноль (def → 1)', () => {
    assert.equal(calcDamage(10, 5, 0), 50);
    assert.equal(calcDamage(10, 5, -5), 50);
    assert.equal(calcDamage(10, 5, 5, 5, 0), 50); // hp 0 → 1
  });

  it('нечисловые значения не ломают формулу (минимум 1, без NaN/Infinity в ответе)', () => {
    assert.equal(calcDamage(NaN, 5, 5), 1);
    assert.equal(calcDamage(10, NaN, 5), 1);
    assert.equal(calcDamage(10, Infinity, 5), 1);
    assert.equal(calcDamage(10, 5, NaN), 1);
    assert.equal(calcDamage(10, 5, Infinity), 1);
    assert.equal(calcDamage(10, 5, 5, NaN, 5), 1);
    assert.equal(calcDamage(10, 5, 5, 5, Infinity), 1);
    for (const value of [calcDamage(NaN, NaN, NaN), calcDamage(10, 5, 5, 5, 5)]) {
      assert.ok(Number.isInteger(value) && value >= 1);
    }
  });

  it('монотонность: больше защиты — не больше потерь; больше атаки — не меньше потерь', () => {
    let prev = Infinity;
    for (const def of [1, 2, 3, 5, 8, 10, 20]) {
      const loss = calcDamage(12, 6, def);
      assert.ok(loss <= prev, `def=${def}: ${loss} > ${prev}`);
      prev = loss;
    }
    let prevAtk = 0;
    for (const atk of [1, 2, 4, 5, 6, 10, 20]) {
      const loss = calcDamage(12, atk, 5);
      assert.ok(loss >= prevAtk, `atk=${atk}: ${loss} < ${prevAtk}`);
      prevAtk = loss;
    }
  });

  it('с damage/hp из таблицы: потери = floor(count * damage * atk / (def * hp))', () => {
    // пикинёр 10 по пикинёру: 10 × 5 × 5 / (5 × 5) = 10
    assert.equal(calcDamage(10, 5, 5, 5, 5), 10);
    // стрелок 2 по пикинёру: 2 × 5 × 6 / (5 × 5) = 2.4 → 2
    assert.equal(calcDamage(2, 6, 5, 5, 5), 2);
    // пикинёр 8 по стрелку: 8 × 5 × 5 / (3 × 4) = 16.66 → 16 (стрелок 2 погибает)
    assert.equal(calcDamage(8, 5, 3, 5, 4), 16);
    // гоблин 3 по пикинёру: 3 × 3 × 4 / (5 × 5) = 0.48 → 0 → минимум 1
    assert.equal(calcDamage(3, 4, 5, 3, 5), 1);
    // гоблин 1 по пикинёру: тоже минимум 1
    assert.equal(calcDamage(1, 4, 5, 3, 5), 1);
  });
});



describe('E4: формула урона в реальном бою (applyBattleAction)', () => {
  it('пикинёр 7 по пикинёру 7: 1:1 → цель погибает, attacker_wins', () => {
    const battle = battleOf(
      [
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 7, pos: { x: 3, y: 3 } }),
        mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 7, pos: { x: 4, y: 3 } }),
      ],
      { defenderId: 'p2' }
    );

    const res = attack(battle, 'p1_pikeman_0', 'p2_pikeman_0');
    assert.equal(res.ok, true);
    assert.equal(res.ended, 'attacker_wins');
    assert.deepEqual(res.battle.units.map((u) => u.id), ['p1_pikeman_0']);
  });

  it('стрелок 2 по пикинёру 10: атака 6 против защиты 5 → 2 потери (10 → 8)', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 2, pos: { x: 3, y: 3 } }),
      mkUnit({ id: 'neutral_pikeman_0', owner: 'neutral', type: 'pikeman', count: 10, pos: { x: 6, y: 3 } }),
    ]);

    const res = attack(battle, 'p1_archer_0', 'neutral_pikeman_0');
    assert.equal(res.ok, true);
    // 2 × damage 5 × attack 6 = 60; пикинёр: defense 5 × hp 5 = 25 → floor(60 / 25) = 2
    assert.equal(res.battle.units.find((u) => u.id === 'neutral_pikeman_0').count, 8);
  });

  it('пикинёр 8 по стрелку 2: защита 3 и hp 4 стрелка → 16 потерь, стрелок погибает', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 8, pos: { x: 3, y: 3 } }),
      mkUnit({ id: 'neutral_archer_0', owner: 'neutral', type: 'archer', count: 2, pos: { x: 4, y: 3 } }),
    ]);

    const res = attack(battle, 'p1_pikeman_0', 'neutral_archer_0');
    assert.equal(res.ok, true);
    assert.equal(res.ended, 'attacker_wins');
    assert.deepEqual(res.battle.units.map((u) => u.id), ['p1_pikeman_0']);
  });

  it('один и тот же стек бьёт по-разному: потери зависят от защиты и hp цели', () => {
    const vsGoblin = attack(
      battleOf([
        mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 4, pos: { x: 3, y: 3 } }),
        mkUnit({ id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 30, pos: { x: 4, y: 3 } }),
      ]),
      'p1_pikeman_0',
      'neutral_goblin_0'
    ); // 4 × 5 × 5 / (2 × 3) = 16.66 → 16 → 30 − 16 = 14

    const vsPikeman = attack(
      battleOf(
        [
          mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 4, pos: { x: 3, y: 3 } }),
          mkUnit({ id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 30, pos: { x: 4, y: 3 } }),
        ],
        { defenderId: 'p2' }
      ),
      'p1_pikeman_0',
      'p2_pikeman_0'
    ); // 4 × 5 × 5 / (5 × 5) = 4 → 30 − 4 = 26

    const vsArcher = attack(
      battleOf(
        [
          mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 4, pos: { x: 3, y: 3 } }),
          mkUnit({ id: 'p2_archer_0', owner: 'p2', type: 'archer', count: 30, pos: { x: 4, y: 3 } }),
        ],
        { defenderId: 'p2' }
      ),
      'p1_pikeman_0',
      'p2_archer_0'
    ); // 4 × 5 × 5 / (3 × 4) = 8.33 → 8 → 30 − 8 = 22

    assert.equal(vsGoblin.battle.units.find((u) => u.id === 'neutral_goblin_0').count, 14);
    assert.equal(vsPikeman.battle.units.find((u) => u.id === 'p2_pikeman_0').count, 26);
    assert.equal(vsArcher.battle.units.find((u) => u.id === 'p2_archer_0').count, 22);

    // Ступень G2: цели выжили в ближнем бою (манхэттен 1) → каждая отвечает, и стек p1
    // (4 пикинёра) погибает от ответного удара: потери считаются по формуле против его защиты.
    assert.deepEqual(vsGoblin.battle.units.map((u) => u.id), ['neutral_goblin_0']);
    assert.deepEqual(vsPikeman.battle.units.map((u) => u.id), ['p2_pikeman_0']);
    assert.deepEqual(vsArcher.battle.units.map((u) => u.id), ['p2_archer_0']);
    // стрелок отвечает вполсилы: floor(22 × 5 × 6 / (5 × 5)) = 26 → floor(26 / 2) = 13 ≥ 4
    assert.equal(vsArcher.battle.units.find((u) => u.id === 'p2_archer_0').retaliated, true);
  });

  it('минимальный урон 1 в бою: один гоблин по пикинёру 10 → 9', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_goblin_0', owner: 'p1', type: 'goblin', count: 1, pos: { x: 3, y: 3 } }),
      mkUnit({ id: 'neutral_pikeman_0', owner: 'neutral', type: 'pikeman', count: 10, pos: { x: 4, y: 3 } }),
    ]);

    const res = attack(battle, 'p1_goblin_0', 'neutral_pikeman_0');
    assert.equal(res.ok, true);
    // 1 × 3 × 4 = 12; пикинёр: 5 × 5 = 25 → floor(0.48) = 0 → минимум 1
    assert.equal(res.battle.units.find((u) => u.id === 'neutral_pikeman_0').count, 9);
    // ступень G2: пикинёр 9 выжил в ближнем бою и отвечает — гоблин погибает
    // (9 × 5 × 5 = 225; гоблин: defense 2 × hp 3 = 6 → floor(225 / 6) = 37 ≥ 1) → defender_wins
    assert.equal(res.ended, 'defender_wins');
    assert.deepEqual(res.battle.units.map((u) => u.id), ['neutral_pikeman_0']);
  });

  it('фолбэк normalizeBattle в бою: снапшот без attack/defense бьёт по таблице UNIT_TYPES', () => {
    const old = {
      attackerId: 'p1',
      defenderId: 'neutral',
      grid: { width: 8, height: 6 },
      units: [
        { id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 8, pos: { x: 3, y: 3 }, initiative: 6, range: 1, moveRange: 3, hasMoved: false, hasActed: false },
        { id: 'neutral_archer_0', owner: 'neutral', type: 'archer', count: 2, pos: { x: 4, y: 3 }, initiative: 8, range: 3, moveRange: 3, hasMoved: false, hasActed: false },
      ],
      currentUnitId: 'p1_pikeman_0',
      round: 1,
      mana: { p1: 9, p2: 9 },
    };

    const res = attack(old, 'p1_pikeman_0', 'neutral_archer_0');
    assert.equal(res.ok, true);
    assert.equal(res.ended, 'attacker_wins');
    // фолбэки из таблицы применились к юниту в результате
    assert.equal(res.battle.units[0].attack, 5);
    assert.equal(res.battle.units[0].defense, 5);
    assert.equal(res.battle.units[0].hp, 5);
    assert.equal(res.battle.units[0].damage, 5);
  });
});
