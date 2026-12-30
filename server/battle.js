// Чистая логика боя: только plain objects, без Socket.IO, без I/O, без классов.
// Входные объекты не мутируются: все изменения — на structuredClone.
// Ступень D: инициатива/очередь ходов, стрелки (range > 1), заклинание героя (spell),
// PvP-бой (defenderId: p1 | p2), ИИ нейтралов с BFS-поиском пути.
// Ступень E4: единая таблица параметров юнитов (hp/damage/attack/defense/initiative/range/moveRange)
// и формула урона f(count, atk, def) — см. UNIT_TYPES и calcDamage ниже.
// Ступень E5: второе заклинание (heal — лечение своего стека с потолком initialCount),
// мана героя приходит из GameState (player.hero.mana) и возвращается в неё после боя.
// Ступень E6: смешанные отряды нейтралов — охрана тайла карты может состоять из нескольких
// стеков (monster.stacks); каждый стек ходит по очереди инициативы (autoPlayNeutral).
// Ступень G2: классическая тактика боя — ответный удар 1 раз за раунд (retaliated),
// ближний бой стрелков (заблокированный стрелок бьёт только вплотную и вполсилы),
// действие «Оборона» (defend: +2 к защите до начала следующего хода отряда).

const skills = require('./skills');

const GRID_WIDTH = 8;
const GRID_HEIGHT = 6;
const MAX_NEUTRAL_STEPS = 100; // защита от бесконечного цикла авто-игры нейтралов
const MELEE_RANGE = 1; // ступень G2: ближний бой — манхэттен 1
const DEFEND_BONUS = 2; // ступень G2: «Оборона» — +2 к защите до следующего хода отряда

// ---------------------------------------------------------------------------
// Ступень M1: Удача и Боевой дух. Профили base (старые правила) и m1.
// ---------------------------------------------------------------------------

const BATTLE_PROFILES = Object.freeze({ BASE: 'base', M1: 'm1' });
const LUCK_CHANCE = 15; // процент: бросок 0..99 < 15
const LUCK_MULTIPLIER = 1.5;
const MORALE_CHANCE = 15;

// Ступень M2: постоянные бонусы артефактов. Амулет добавляет +15 процентных пунктов
// к шансам Удачи и Боевого духа только в профиле m1 и только своему владельцу.
const ARTIFACT_ATTACK_BONUS = 2;
const ARTIFACT_DEFENSE_BONUS = 2;
const ARTIFACT_PROC_BONUS = 15;
const HERO_OWNERS = Object.freeze(['p1', 'p2']);

// Детерминированный 32-битный хеш строки (без случайных чисел и времени).
function hash32(text) {
  let h = 2166136261;
  const value = String(text);
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

// Чистый бросок M1: seq — номер успешного атомарного действия боя, kind — luck | morale.
function rollBattleProc({ seq, round, unitId, kind }) {
  const seed = `${Number(seq) || 0}|${Number(round) || 0}|${String(unitId || '')}|${String(kind || '')}`;
  return hash32(seed) % 100;
}

function luckyDamage(base) {
  const value = Number.isFinite(base) ? Math.max(1, Math.floor(base)) : 1;
  return Math.max(1, Math.floor(value * LUCK_MULTIPLIER));
}

function isHeroOwner(owner) {
  return HERO_OWNERS.includes(owner);
}

// Профиль m1 включается только явно: rules/battleRules: 'm1' или rulesVersion: 1.
// Любой другой набор опций (и отсутствие опций) — base.
function isM1Options(options) {
  if (!options || typeof options !== 'object') return false;
  return (
    options.rules === BATTLE_PROFILES.M1 ||
    options.battleRules === BATTLE_PROFILES.M1 ||
    options.rulesVersion === 1
  );
}

// M1-служебные данные живут только в боях профиля m1: base-снимки не меняют форму.
function m1Of(battle, options = {}) {
  if (!battle || !battle.m1 || typeof battle.m1 !== 'object') return null;
  const m1 = battle.m1;
  if (!Number.isInteger(m1.seq) || m1.seq < 0) m1.seq = 0;
  if (!m1.moraleRounds || typeof m1.moraleRounds !== 'object') m1.moraleRounds = {};
  return { m1, roll: typeof options.roll === 'function' ? options.roll : null };
}

function procRoll(proc, battle, unit, kind) {
  const input = { seq: proc.m1.seq, round: battle.round, unitId: unit.id, kind };
  if (proc.roll) {
    const forced = Number(proc.roll(kind, input));
    if (Number.isFinite(forced)) return ((Math.trunc(forced) % 100) + 100) % 100;
  }
  return rollBattleProc(input);
}

// M2: порог броска для владельца амулета = базовые 15 + 15 процентных пунктов.
// Бонус хранится в battle.m1.procBonus; без него и для нейтралов — прежние 15%.
function procChance(proc, battle, owner, kind) {
  const base = kind === 'luck' ? LUCK_CHANCE : MORALE_CHANCE;
  const raw =
    proc && proc.m1 && proc.m1.procBonus ? proc.m1.procBonus[owner] : undefined;
  const extra = Number.isFinite(raw) && raw > 0 ? raw : 0;
  return Math.min(100, base + extra);
}

// ---------------------------------------------------------------------------
// Ступень E4: единая таблица параметров юнитов и формула урона
// ---------------------------------------------------------------------------

// Единственный источник правил по юнитам (все параметры — только здесь):
//   hp        — здоровье одного существа (сколько урона держит существо цели);
//   damage    — урон одного существа за удар;
//   attack    — атака (увеличивает урон удара, делится на защиту цели);
//   defense   — защита (снижает получаемый урон);
//   initiative— порядок хода в бою (больше = раньше);
//   range     — дальность атаки по манхэттену;
//   moveRange — дальность хода за действие.
const UNIT_TYPES = {
  pikeman: { hp: 5, damage: 5, attack: 5, defense: 5, initiative: 6, range: 1, moveRange: 3 },
  archer: { hp: 4, damage: 5, attack: 6, defense: 3, initiative: 8, range: 3, moveRange: 3 },
  goblin: { hp: 3, damage: 3, attack: 4, defense: 2, initiative: 4, range: 1, moveRange: 3 },
};

// H1: новые юниты ступени H — кавалерия (быстрая: moveRange 5, высокие HP и урон) и маг
// (дальний бой range 4 без штрафа в ближнем бою). Та же схема из 7 параметров, что у UNIT_TYPES;
// отдельная таблица, чтобы контракт E4 «UNIT_TYPES = три базовых типа» остался неизменным.
// Единственный источник правил: unitStats(type) ищет сначала в UNIT_TYPES, затем здесь.
const NEW_UNIT_TYPES = {
  cavalry: { hp: 8, damage: 6, attack: 6, defense: 5, initiative: 9, range: 1, moveRange: 5 },
  mage: { hp: 4, damage: 6, attack: 6, defense: 3, initiative: 7, range: 4, moveRange: 3 },
};

// H1: типы с дальним боем без штрафа в ближнем бою (маг): не блокируется и бьёт вплотную
// в полную силу. Отдельный список, а не поле таблицы — у типов ровно 7 параметров.
const NO_MELEE_PENALTY_TYPES = ['mage'];

// Фолбэк для неизвестного типа юнита (все поля таблицы, чтобы формулы не падали)
const DEFAULT_STATS = { hp: 1, damage: 1, attack: 1, defense: 1, initiative: 0, range: 1, moveRange: 3 };

// Заклинания героя: стоимость в мане и эффект (дистанция не ограничена).
//   fireball — target 'enemy': count вражеского стека -= damage (при count <= 0 стек удаляется);
//   heal     — target 'ally':  count своего стека += heal, но не выше initialCount
//              (стартового размера стека в этом бою; ступень E5);
//   M3: lightning — 2-й круг, только при Гильдии магов: 6 урона вражескому стеку;
//       haste     — 2-й круг, только при Гильдии магов: +2 moveRange и +2 initiative
//                   союзному стеку до конца боя, повторно на тот же стек не стакается.
const SPELLS = {
  fireball: { cost: 3, damage: 3, target: 'enemy' },
  heal: { cost: 2, heal: 2, target: 'ally' },
  lightning: { cost: 4, damage: 6, target: 'enemy', requiresMageGuild: true },
  haste: { cost: 2, target: 'ally', moveRange: 2, initiative: 2, requiresMageGuild: true },
};

// M3: доступность заклинаний 2-го круга в бою. Флаг гильдии переносится в BattleState
// лениво (поля нет, если гильдии нет ни у одной стороны) — старые бои и снапшоты
// трактуются как «гильдии нет».
function hasMageGuildInBattle(battle, owner) {
  return Boolean(battle && battle.mageGuild && battle.mageGuild[owner] === true);
}

// Мана героя: старт боя и максимум регенерации (ступень D/E5)
const START_MANA = 9;

// Стартовые y юнитов в бою (столбиком от середины): 3, 2, 4, 1, 5, 0
const START_Y_ORDER = [3, 2, 4, 1, 5, 0];

function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

// H2: уровень героя на карте (player.hero.level, старт 1). Каждый уровень выше первого
// даёт +1 к атаке и +1 к защите всех юнитов этого игрока в бою (нейтралы бонуса не получают).
// Бонус применяется при создании боя прямо к полям attack/defense юнитов, поэтому состав
// BattleUnit не меняется, а при уровне 1 (старт) статы юнитов совпадают с таблицей UNIT_TYPES.
const HERO_LEVEL_BONUS = 1;

// H2: бонус атаки/защиты героя игрока playerId по GameState. Старые снапшоты без hero.level
// и мусорные значения трактуются как уровень 1 (бонус 0).
function heroLevelBonus(state, playerId) {
  const player =
    state && Array.isArray(state.players)
      ? state.players.find((p) => p && p.id === playerId)
      : null;
  const level = player && player.hero ? player.hero.level : undefined;
  const lvl = Number.isInteger(level) && level >= 1 ? level : 1;
  return (lvl - 1) * HERO_LEVEL_BONUS;
}

// M2: бонусы артефактов героя для конкретного боя. Старые снапшоты без artifacts
// и нейтралы получают нули; список нормализуется, вход не мутируется.
function heroArtifactBonuses(state, playerId) {
  const player =
    state && Array.isArray(state.players)
      ? state.players.find((p) => p && p.id === playerId)
      : null;
  const raw =
    player && player.hero && Array.isArray(player.hero.artifacts)
      ? player.hero.artifacts
      : [];
  const has = (id) => raw.includes(id);
  return {
    attack: has('blade') ? ARTIFACT_ATTACK_BONUS : 0,
    defense: has('shield') ? ARTIFACT_DEFENSE_BONUS : 0,
    proc: has('amulet') ? ARTIFACT_PROC_BONUS : 0,
  };
}

function unitStats(type) {
  // H1: базовые типы (UNIT_TYPES) + новые юниты (NEW_UNIT_TYPES) + фолбэк
  return UNIT_TYPES[type] || NEW_UNIT_TYPES[type] || DEFAULT_STATS;
}

// Боевой стат юнита: сначала поле самого юнита (снапшоты/переопределения),
// иначе — значение из единой таблицы UNIT_TYPES по типу.
function unitStat(unit, key) {
  if (unit && Number.isInteger(unit[key])) return unit[key];
  return unitStats(unit ? unit.type : undefined)[key];
}

function unitInitiative(unit) {
  return unitStat(unit, 'initiative');
}

function unitRange(unit) {
  return unitStat(unit, 'range');
}

function unitMoveRange(unit) {
  return unitStat(unit, 'moveRange');
}

function unitAttack(unit) {
  return unitStat(unit, 'attack');
}

// Ступень G2: защита с учётом действия «Оборона» (+2, пока флаг defending стоит).
// Бонус действует на входящий урон (в т.ч. на ответный удар и оценку ИИ).
function unitDefense(unit) {
  const base = unitStat(unit, 'defense');
  return base + (unit && unit.defending === true ? DEFEND_BONUS : 0);
}

function unitHp(unit) {
  return unitStat(unit, 'hp');
}

function unitDamage(unit) {
  return unitStat(unit, 'damage');
}

/**
 * Формула урона f(count, atk, def) — ступень E4.
 * Сколько существ потеряет цель при ударе стека из `count` существ:
 *   1) сила удара = count * damage * atk  (существ × урон существа × атака);
 *   2) стойкость  = def * hp              (защита цели × здоровье существа цели);
 *   3) потери     = floor(сила / стойкость), но не меньше 1 при попадании.
 * Без damage/hp (по умолчанию 1) сводится к f(count, atk, def) = max(1, floor(count * atk / def)):
 * при равных атаке и защите стек убивает по одному существу на каждое своё существо.
 * Защита от крайних значений: count/atk/damage < 0 и нечисловые → 0; def/hp < 1 → 1
 * (нет деления на ноль); нечисловые def/hp → ∞; при любом попадании потери ≥ 1.
 *
 * @param {number} count — существ в атакующем стеке
 * @param {number} atk — атака атакующего (unit.attack)
 * @param {number} def — защита цели (unit.defense)
 * @param {number} [damage=1] — урон одного существа атакующего (unit.damage)
 * @param {number} [hp=1] — здоровье одного существа цели (unit.hp)
 * @returns {number} сколько существ потеряет цель (целое, ≥ 1)
 */
function calcDamage(count, atk, def, damage = 1, hp = 1) {
  const c = Number.isFinite(count) ? Math.max(0, count) : 0;
  const a = Number.isFinite(atk) ? Math.max(0, atk) : 0;
  const dmg = Number.isFinite(damage) ? Math.max(0, damage) : 0;
  const d = Number.isFinite(def) ? Math.max(1, def) : Infinity; // защита 0/отрицательная → 1, нечисловая → ∞
  const h = Number.isFinite(hp) ? Math.max(1, hp) : Infinity; // здоровье 0 → 1, нечисловое → ∞
  return Math.max(1, Math.floor((c * dmg * a) / (d * h)));
}

// Потери, которые стек attacker нанесёт стеку target (формула calcDamage по статам юнитов).
// Ступень G2: half = true — удар вполсилы (стрелок в ближнем бою): max(1, floor(base / 2)).
function damageAgainst(attacker, target, half = false) {
  const base = calcDamage(
    attacker.count,
    unitAttack(attacker),
    unitDefense(target),
    unitDamage(attacker),
    unitHp(target)
  );
  return half ? Math.max(1, Math.floor(base / 2)) : base;
}

// Ступень G2: стрелок — юнит с дальностью больше 1 (range > 1).
function isRangedUnit(unit) {
  return unitRange(unit) > MELEE_RANGE;
}

// H1: маг — дальнобойный юнит без штрафа в ближнем бою (не блокируется и не бьёт вполсилы).
// Правило чисто по типу юнита (NO_MELEE_PENALTY_TYPES), без нового поля в BattleUnit.
function hasNoMeleePenalty(unit) {
  return Boolean(unit && NO_MELEE_PENALTY_TYPES.includes(unit.type));
}

// Ступень G2: стрелок заблокирован в ближнем бою, если рядом (манхэттен 1) стоит живой враг.
// H1: юнит с noMeleePenalty (маг) не блокируется — его дальность не падает до 1.
function isBlockedInMelee(battle, unit) {
  if (!unit || !isRangedUnit(unit) || hasNoMeleePenalty(unit)) return false;
  const units = battle && Array.isArray(battle.units) ? battle.units : [];
  return units.some((u) => u.owner !== unit.owner && manhattan(u.pos, unit.pos) === MELEE_RANGE);
}

// Ступень G2: действующая дальность атаки — у заблокированного стрелка только вплотную (1).
function effectiveRange(battle, unit) {
  return isBlockedInMelee(battle, unit) ? MELEE_RANGE : unitRange(unit);
}

// Ступень G2: удар вполсилы — стрелок бьёт вплотную (манхэттен 1); касается и его ответного удара.
function attacksAtHalfStrength(attacker, target) {
  return (
    isRangedUnit(attacker) &&
    !hasNoMeleePenalty(attacker) &&
    manhattan(attacker.pos, target.pos) === MELEE_RANGE
  );
}

// Приоритет владельца при равной инициативе: attacker -> defender -> neutral, затем по id.
function ownerRank(owner, attackerId, defenderId) {
  if (owner === attackerId) return 0;
  if (owner === defenderId) return 1;
  if (owner === 'neutral') return 2;
  return 3;
}

// Очередь хода: живые юниты по инициативе (убыв.), при равенстве — attacker -> defender -> neutral,
// затем по id. В battle не хранится: пересчитывается при каждом переходе хода;
// клиент вычисляет порядок той же формулой по полям unit.initiative/owner/id.
function turnQueue(units, attackerId, defenderId) {
  return [...units].sort((a, b) => {
    const ia = unitInitiative(a);
    const ib = unitInitiative(b);
    if (ia !== ib) return ib - ia;
    const ra = ownerRank(a.owner, attackerId, defenderId);
    const rb = ownerRank(b.owner, attackerId, defenderId);
    if (ra !== rb) return ra - rb;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

// Юнит по схеме BattleUnit + статические статы типа (ступень D/E4: весь профиль из UNIT_TYPES).
// Ступень E5: initialCount — стартовый размер стека в этом бою (потолок лечения heal).
// Ступень G3: topHp — здоровье верхнего существа стека (1..hp); сейчас всегда полное hp
// (правила боя его не уменьшают), но модель HP стека в public/hp_view.js уже учитывает topHp.
// H2: bonus — бонус уровня героя (+N к атаке и защите); при уровне 1 равен 0.
// M2: attackBonus/defenseBonus раздельно учитывают артефакты Клинок ярости и Щит титана.
function makeUnit(
  id,
  owner,
  type,
  count,
  pos,
  bonus = 0,
  defenseBonus = bonus,
  initiativeBonus = 0
) {
  const stats = unitStats(type);
  return {
    id,
    owner,
    type,
    count,
    initialCount: count,
    pos,
    hp: stats.hp,
    topHp: stats.hp,
    damage: stats.damage,
    attack: stats.attack + bonus,
    defense: stats.defense + defenseBonus,
    initiative: stats.initiative + initiativeBonus,
    range: stats.range,
    moveRange: stats.moveRange,
    hasMoved: false,
    hasActed: false,
    // Ступень G2: ответный удар (1 раз за раунд) и действие «Оборона» (+2 к защите)
    retaliated: false,
    defending: false,
  };
}

// Нормализация боя: дозаполняет статы юнитов и ману у боёв из старых снапшотов.
// Ступень E4: фолбэки для hp/damage/attack/defense (снапшоты до E4 их не знают) —
// значения берутся из единой таблицы UNIT_TYPES по типу юнита.
// Ступень E5: фолбэк initialCount (снапшоты до E5) — потолок лечения = текущий count
// (лечение в таком бою не даёт прироста: стартовый размер стека неизвестен).
// Ступень G2: фолбэк флагов тактики retaliated/defending (снапшоты до G2) — false:
// в старом бою никто ещё не отвечал и не оборонялся.
// Ступень G3: фолбэк topHp (снапшоты до G3) — полное hp (верхнее существо не ранено).
// Чистая функция: если всё на месте — возвращает тот же объект.
function normalizeBattle(battle) {
  if (!battle || typeof battle !== 'object') return battle;

  const unitsOk =
    Array.isArray(battle.units) &&
    battle.units.every(
      (u) =>
        u &&
        Number.isInteger(u.initiative) &&
        Number.isInteger(u.range) &&
        Number.isInteger(u.moveRange) &&
        Number.isInteger(u.hp) &&
        Number.isInteger(u.topHp) &&
        u.topHp >= 1 &&
        u.topHp <= u.hp &&
        Number.isInteger(u.damage) &&
        Number.isInteger(u.attack) &&
        Number.isInteger(u.defense) &&
        Number.isInteger(u.initialCount) &&
        typeof u.retaliated === 'boolean' &&
        typeof u.defending === 'boolean'
    );
  const manaOk =
    battle.mana &&
    typeof battle.mana === 'object' &&
    typeof battle.mana.p1 === 'number' &&
    typeof battle.mana.p2 === 'number';

  if (unitsOk && manaOk) return battle;

  const next = { ...battle };
  if (Array.isArray(battle.units)) {
    next.units = battle.units.map((u) => {
      const stats = unitStats(u.type);
      const hp = Number.isInteger(u.hp) ? u.hp : stats.hp;
      // Ступень G3: битый/отсутствующий topHp → полное hp (старые снапшоты)
      const topHp =
        Number.isInteger(u.topHp) && u.topHp >= 1 && u.topHp <= hp ? u.topHp : hp;
      return {
        ...u,
        hp,
        topHp,
        damage: Number.isInteger(u.damage) ? u.damage : stats.damage,
        attack: Number.isInteger(u.attack) ? u.attack : stats.attack,
        defense: Number.isInteger(u.defense) ? u.defense : stats.defense,
        initiative: Number.isInteger(u.initiative) ? u.initiative : stats.initiative,
        range: Number.isInteger(u.range) ? u.range : stats.range,
        moveRange: Number.isInteger(u.moveRange) ? u.moveRange : stats.moveRange,
        initialCount: Number.isInteger(u.initialCount)
          ? u.initialCount
          : Number.isInteger(u.count)
            ? u.count
            : 0,
        // Ступень G2: старые снапшоты — никто не отвечал и не оборонялся
        retaliated: u.retaliated === true,
        defending: u.defending === true,
      };
    });
  }
  if (!manaOk) {
    next.mana = { p1: START_MANA, p2: START_MANA };
  }
  return next;
}

// Мана героя на глобальной карте (ступень E5): бой стартует с player.hero.mana.
// Фолбэк для старых снапшотов без hero.mana (или нечислового значения) — START_MANA.
function heroMana(state, playerId) {
  const player =
    state && Array.isArray(state.players) ? state.players.find((p) => p.id === playerId) : null;
  const mana = player && player.hero ? player.hero.mana : undefined;
  return Number.isInteger(mana) ? Math.max(0, mana) : START_MANA;
}

// Ступень E6: отряд нейтралов на тайле карты в двух форматах (полная обратная совместимость):
//   { type: 'goblin', count: 3 }             — одиночный монстр (ступень D, старые снапшоты);
//   { stacks: [{ type, count }, ...] }       — смешанный отряд (несколько стеков в бою).
// Возвращает массив стеков [{ type, count }] (пустой, если охраны нет); вход не мутируется.
// Мусорные записи (нет type, count не целое или <= 0) отбрасываются.
function monsterStacks(monster) {
  if (!monster || typeof monster !== 'object') return [];
  const raw = Array.isArray(monster.stacks) ? monster.stacks : [monster];
  const stacks = [];
  for (const stack of raw) {
    if (!stack || typeof stack.type !== 'string' || stack.type === '') continue;
    if (!Number.isInteger(stack.count) || stack.count <= 0) continue;
    stacks.push({ type: stack.type, count: stack.count });
  }
  return stacks;
}

// Создание боя по схеме BattleState.
// Атакующий — игрок attackerId (юниты из hero.army, колонка x = 0).
// Защитник: neutral — охрана тайла tile (одиночный монстр или смешанный отряд, ступень E6);
// p1/p2 — армия героя-защитника (колонка x = width - 1).
function createBattle(state, attackerId, defenderId, tile, options = {}) {
  const grid = { width: GRID_WIDTH, height: GRID_HEIGHT };
  const units = [];

  // Юниты атакующего: по одному BattleUnit на элемент hero.army
  const attacker = state.players.find((p) => p.id === attackerId);
  // H2/M2: бонус уровня героя (+1 атака/защита за уровень выше первого) и артефакты
  // S1: Нападение добавляет +1 атаки за ступень и +1 инициативы на 2-й/3-й ступени.
  const attackerBonus = heroLevelBonus(state, attackerId);
  const attackerArtifacts = heroArtifactBonuses(state, attackerId);
  if (attacker) {
    const offenseAttack = skills.heroOffenseAttackBonus(attacker.hero);
    const offenseInitiative = skills.heroOffenseInitiativeBonus(attacker.hero);
    attacker.hero.army.forEach((stack, index) => {
      units.push(
        makeUnit(
          `${attackerId}_${stack.type}_${index}`,
          attackerId,
          stack.type,
          stack.count,
          { x: 0, y: START_Y_ORDER[index % START_Y_ORDER.length] },
          attackerBonus + attackerArtifacts.attack + offenseAttack,
          attackerBonus + attackerArtifacts.defense,
          offenseInitiative
        )
      );
    });
  }

  if (defenderId === 'neutral') {
    // Защитник — охрана тайла: один стек (старый формат) или смешанный отряд (ступень E6).
    // Стеки встают по вертикали колонки x = width - 1 в порядке массива: y = 3, 2, 4, 1, 5, 0.
    // id = neutral_<type>_<index>: у одиночного монстра индекс 0 → neutral_<type>_0 (как в ступени D),
    // у одинаковых типов в отряде id всё равно уникальны (индекс), очередь ровняет их по id.
    const stacks = monsterStacks(tile && tile.monster);
    stacks.forEach((stack, index) => {
      units.push(
        makeUnit(
          `neutral_${stack.type}_${index}`,
          'neutral',
          stack.type,
          stack.count,
          { x: grid.width - 1, y: START_Y_ORDER[index % START_Y_ORDER.length] }
        )
      );
    });
  } else {
    // PvP: защитник — герой второго игрока, зеркальная колонка x = width - 1
    const defender = state.players.find((p) => p.id === defenderId);
    // H2/M2: у защитника-игрока свои бонусы уровня и артефактов (у нейтралов их нет)
    const defenderBonus = heroLevelBonus(state, defenderId);
    const defenderArtifacts = heroArtifactBonuses(state, defenderId);
    if (defender) {
      const defenderOffenseAttack = skills.heroOffenseAttackBonus(defender.hero);
      const defenderOffenseInitiative = skills.heroOffenseInitiativeBonus(defender.hero);
      defender.hero.army.forEach((stack, index) => {
        units.push(
          makeUnit(
            `${defenderId}_${stack.type}_${index}`,
            defenderId,
            stack.type,
            stack.count,
            { x: grid.width - 1, y: START_Y_ORDER[index % START_Y_ORDER.length] },
            defenderBonus + defenderArtifacts.attack + defenderOffenseAttack,
            defenderBonus + defenderArtifacts.defense,
            defenderOffenseInitiative
          )
        );
      });
    }
  }

  const queue = turnQueue(units, attackerId, defenderId);

  const battle = {
    attackerId,
    defenderId,
    grid,
    units,
    currentUnitId: queue.length > 0 ? queue[0].id : '',
    round: 1,
    mana: { p1: heroMana(state, 'p1'), p2: heroMana(state, 'p2') },
  };
  // M3: Гильдия магов переносится в бой лениво — поле появляется только при наличии
  // гильдии хотя бы у одной стороны; без него старые бои и deepEqual не меняются.
  const mageGuild = {};
  for (const owner of [attackerId, defenderId]) {
    if (owner === 'neutral') continue;
    const player = state.players.find((p) => p.id === owner);
    if (player && player.hasMageGuild === true) mageGuild[owner] = true;
  }
  if (Object.keys(mageGuild).length > 0) battle.mageGuild = mageGuild;
  // M1 включается только явным профилем; без него форма и поведение base прежние.
  // M2: бонус амулета к броскам хранится только при наличии амулета хоть у одной стороны.
  if (isM1Options(options)) {
    battle.m1 = { seq: 0, moraleRounds: {} };
    const procBonus = {};
    // S1: Лидерство добавляет +10 п.п. к Удаче и Боевому духу за ступень (только m1).
    const attackerProc =
      attackerArtifacts.proc +
      (attacker ? skills.heroLeadershipProcBonus(attacker.hero) : 0);
    if (attackerProc > 0) procBonus[attackerId] = attackerProc;
    const defenderProc =
      heroArtifactBonuses(state, defenderId).proc +
      (defenderId !== 'neutral'
        ? skills.heroLeadershipProcBonus(
            (state.players.find((p) => p && p.id === defenderId) || {}).hero
          )
        : 0);
    if (defenderProc > 0) procBonus[defenderId] = defenderProc;
    if (Object.keys(procBonus).length > 0) battle.m1.procBonus = procBonus;
  }
  return battle;
}

// Переход хода после успешного действия (мутирует только переданную копию).
// Очередь пересчитывается по живым юнитам; ход — к следующему после actedUnitId.
// Если actedUnitId был последним — round++, сброс hasMoved/hasActed, ход к первому.
// Если actedUnitId удалён — ход к первому в очереди.
function advanceTurn(battle, actedUnitId) {
  const queue = turnQueue(battle.units, battle.attackerId, battle.defenderId);

  if (queue.length === 0) {
    battle.currentUnitId = '';
    return;
  }

  const index = queue.findIndex((u) => u.id === actedUnitId);

  if (index === -1) {
    battle.currentUnitId = queue[0].id;
    return;
  }

  if (index === queue.length - 1) {
    battle.round += 1;
    for (const unit of battle.units) {
      unit.hasMoved = false;
      unit.hasActed = false;
      // Ступень G2: новый раунд — снова можно ответить на первую ближнюю атаку,
      // «Оборона» действует до начала следующего хода отряда (т.е. до этого момента).
      unit.retaliated = false;
      unit.defending = false;
    }
    battle.currentUnitId = queue[0].id;
    return;
  }

  battle.currentUnitId = queue[index + 1].id;
}

// move: to — целые координаты в границах сетки; своя клетка = «пас» движением;
// цель не занята; манхэттен <= moveRange юнита. Мутирует только копию battle.
function applyMove(battle, cur, to) {
  if (!to || typeof to !== 'object' || !Number.isInteger(to.x) || !Number.isInteger(to.y)) {
    return { ok: false, reason: 'bad_action' };
  }

  if (to.x < 0 || to.x >= battle.grid.width || to.y < 0 || to.y >= battle.grid.height) {
    return { ok: false, reason: 'bad_action' };
  }

  // «Пас» движением: остаться на своей клетке
  if (to.x === cur.pos.x && to.y === cur.pos.y) {
    cur.hasMoved = true;
    return { ok: true };
  }

  const occupied = battle.units.some((u) => u.pos.x === to.x && u.pos.y === to.y);
  if (occupied) {
    return { ok: false, reason: 'occupied' };
  }

  if (manhattan(cur.pos, to) > unitMoveRange(cur)) {
    return { ok: false, reason: 'too_far' };
  }

  cur.pos = { x: to.x, y: to.y };
  cur.hasMoved = true;
  return { ok: true };
}

// attack: targetId — существующий вражеский юнит; манхэттен <= действующей дальности
// (ступень G2: заблокированный стрелок бьёт только вплотную, effectiveRange = 1);
// ступень E4: потери цели = calcDamage(count, atk, def, damage, hp) — см. формулу выше
// (минимум 1 существо при попадании); ступень G2: стрелок вплотную бьёт вполсилы;
// при count <= 0 цель удаляется. Мутирует только копию battle.
// Ступень G2: ответный удар — если цель выжила, атака была ближней (манхэттен 1) и цель
// ещё не отвечала в этом раунде (retaliated !== true), она отвечает: атакующий стек теряет
// damageAgainst(цель → атакующий) существ (стрелок отвечает вполсилы). Погибший инициатор
// удаляется из units.
function applyAttack(battle, cur, targetId, proc = null) {
  if (typeof targetId !== 'string' || targetId === '') {
    return { ok: false, reason: 'bad_action' };
  }

  const target = battle.units.find((u) => u.id === targetId);
  if (!target || target.owner === cur.owner) {
    return { ok: false, reason: 'no_target' };
  }

  const dist = manhattan(cur.pos, target.pos);
  if (dist > effectiveRange(battle, cur)) {
    return { ok: false, reason: 'out_of_range' };
  }

  let damage = damageAgainst(cur, target, attacksAtHalfStrength(cur, target));
  let luck = false;
  // M1: Удача — только активная атака отряда героя, до ответного удара.
  if (
    proc &&
    isHeroOwner(cur.owner) &&
    procRoll(proc, battle, cur, 'luck') < procChance(proc, battle, cur.owner, 'luck')
  ) {
    damage = luckyDamage(damage);
    luck = true;
  }
  target.count -= damage;
  cur.hasActed = true;

  if (target.count <= 0) {
    battle.units = battle.units.filter((u) => u.id !== target.id);
    // Если вдруг был удалён текущий юнит — currentUnitId пересчитается в advanceTurn от начала очереди
    if (battle.currentUnitId === target.id) {
      battle.currentUnitId = '';
    }
    return { ok: true, luck };
  }

  // Ступень G2: ответный удар (только ближний бой, 1 раз за раунд)
  if (dist === MELEE_RANGE && target.retaliated !== true) {
    target.retaliated = true;
    cur.count -= damageAgainst(target, cur, attacksAtHalfStrength(target, cur));
    if (cur.count <= 0) {
      battle.units = battle.units.filter((u) => u.id !== cur.id);
      if (battle.currentUnitId === cur.id) {
        battle.currentUnitId = '';
      }
    }
  }

  return { ok: true, luck };
}

// Ступень G2: «Оборона» — +2 к защите (unitDefense) до начала следующего хода этого отряда.
// Ход передаётся как обычно; флаг defending сбрасывается в advanceTurn при смене раунда.
function applyDefend(cur) {
  cur.hasActed = true;
  cur.defending = true;
  return { ok: true };
}

// spell: action.spell — известное заклинание (SPELLS), action.targetId — цель (дистанция не важна):
//   fireball (target 'enemy') — вражеский стек: count -= spell.damage; при count <= 0 стек удаляется;
//   lightning (target 'enemy', M3) — то же, 6 урона, только при Гильдии магов;
//   heal (target 'ally') — свой живой стек (ступень E5): count += spell.heal, но не выше
//   initialCount — стартового размера стека в этом бою (count не уменьшается, если он уже больше);
//   haste (target 'ally', M3) — +2 moveRange и +2 initiative до конца боя, только при Гильдии магов,
//   повторно на уже ускоренный стек → already_hasted (мана не тратится);
//   каст на неподходящую цель (fireball/lightning по своему, heal/haste по чужому) → no_target.
// Мана владельца текущего юнита списывается (battle.mana), hasActed = true.
function applySpell(battle, cur, action) {
  const spell = action && typeof action.spell === 'string' ? SPELLS[action.spell] : null;
  if (!spell) {
    return { ok: false, reason: 'unknown_spell' };
  }

  // M3: заклинания 2-го круга доступны только при Гильдии магов владельца текущего юнита
  if (spell.requiresMageGuild && !hasMageGuildInBattle(battle, cur.owner)) {
    return { ok: false, reason: 'mage_guild_required' };
  }

  if (typeof action.targetId !== 'string' || action.targetId === '') {
    return { ok: false, reason: 'no_target' };
  }

  const target = battle.units.find((u) => u.id === action.targetId);
  if (!target) {
    return { ok: false, reason: 'no_target' };
  }

  // Цель должна подходить заклинанию: fireball/lightning — только враг, heal/haste — только свой стек
  const isOwn = target.owner === cur.owner;
  if (spell.target === 'ally' ? !isOwn : isOwn) {
    return { ok: false, reason: 'no_target' };
  }

  // M3: «Ускорение» не стакается на одном отряде — повторный каст отклоняется до списания маны
  if (action.spell === 'haste' && target.hasted === true) {
    return { ok: false, reason: 'already_hasted' };
  }

  const mana = battle.mana ? battle.mana[cur.owner] : undefined;
  if (typeof mana !== 'number' || mana < spell.cost) {
    return { ok: false, reason: 'not_enough_mana' };
  }

  battle.mana[cur.owner] = mana - spell.cost;
  cur.hasActed = true;

  if (action.spell === 'haste') {
    // M3: +2 к скорости и инициативе до конца боя (advanceTurn эти поля не сбрасывает).
    // Флаг hasted ленивый: появляется только на ускоренном отряде.
    target.moveRange = unitMoveRange(target) + spell.moveRange;
    target.initiative = unitInitiative(target) + spell.initiative;
    target.hasted = true;
    return { ok: true };
  }

  if (action.spell === 'heal') {
    // Лечение: потолок — стартовый размер стека initialCount (фолбэк — текущий count)
    const start = Number.isInteger(target.initialCount) ? target.initialCount : target.count;
    const cap = Math.max(target.count, start);
    target.count = Math.min(cap, target.count + spell.heal);
    // Ступень G3: лечение поднимает и верхнее существо стека до полного hp
    target.topHp = Number.isInteger(target.hp) && target.hp >= 1 ? target.hp : target.topHp;
    return { ok: true };
  }

  target.count -= spell.damage;

  if (target.count <= 0) {
    battle.units = battle.units.filter((u) => u.id !== target.id);
    // Если вдруг был удалён текущий юнит — currentUnitId пересчитается в advanceTurn от начала очереди
    if (battle.currentUnitId === target.id) {
      battle.currentUnitId = '';
    }
  }

  return { ok: true };
}

// Применение действия игрока в бою (чистая функция).
// action: move { to } | attack { targetId } | spell { spell, targetId } | defend | wait.
function applyBattleAction(battle, playerId, action, options = {}) {
  // a) бой существует
  if (!battle) {
    return { ok: false, reason: 'no_battle' };
  }

  // ступень D: бой из старого снапшота дозаполняется статами и маной
  const source = normalizeBattle(battle);

  // b) текущий юнит
  const currentUnit = source.units.find((u) => u.id === source.currentUnitId);
  if (!currentUnit) {
    return { ok: false, reason: 'no_current_unit' };
  }

  // c) сейчас ход именно этого игрока
  if (currentUnit.owner !== playerId) {
    return { ok: false, reason: 'not_your_unit' };
  }

  // d) форма действия
  if (!action || typeof action !== 'object' || typeof action.type !== 'string' || action.type === '') {
    return { ok: false, reason: 'bad_action' };
  }

  // e) действие должно относиться к текущему юниту
  if (action.unitId !== currentUnit.id) {
    return { ok: false, reason: 'wrong_unit' };
  }

  // Дальше работаем только с копией
  const next = structuredClone(source);
  const proc = m1Of(next, options);
  if (proc) proc.m1.seq += 1;
  const cur = next.units.find((u) => u.id === next.currentUnitId);

  // f)–h) само действие
  let actionResult = { ok: true };
  if (action.type === 'move') {
    const check = applyMove(next, cur, action.to);
    if (!check.ok) return check;
  } else if (action.type === 'attack') {
    actionResult = applyAttack(next, cur, action.targetId, proc);
    if (!actionResult.ok) return actionResult;
  } else if (action.type === 'spell') {
    const check = applySpell(next, cur, action);
    if (!check.ok) return check;
  } else if (action.type === 'defend') {
    const check = applyDefend(cur);
    if (!check.ok) return check;
  } else if (action.type === 'wait') {
    cur.hasActed = true;
  } else {
    return { ok: false, reason: 'unknown_action' };
  }

  // Флаги проки — только серверный вывод; присланные клиентом значения отбрасываются.
  const record = { ...action };
  delete record.luck;
  delete record.morale;
  if (actionResult.luck === true) record.luck = true;

  // i) M1: Боевой дух — дополнительная активация в том же раунде вместо перехода хода.
  let morale = false;
  if (proc) {
    const actor = next.units.find((u) => u.id === cur.id);
    const attackerAliveNow = next.units.some((u) => u.owner === next.attackerId);
    const defenderAliveNow = next.units.some((u) => u.owner === next.defenderId);
    const battleEndedNow = !attackerAliveNow || !defenderAliveNow;
    const canMorale =
      !battleEndedNow &&
      actor &&
      isHeroOwner(actor.owner) &&
      (action.type === 'move' || action.type === 'attack') &&
      proc.m1.moraleRounds[actor.id] !== next.round;
    if (
      canMorale &&
      procRoll(proc, next, actor, 'morale') < procChance(proc, next, actor.owner, 'morale')
    ) {
      morale = true;
      proc.m1.moraleRounds[actor.id] = next.round;
      actor.hasMoved = false;
      actor.hasActed = false;
      next.currentUnitId = actor.id;
    }
  }
  if (morale) record.morale = true;

  // j) переход хода (если Боевой дух не дал повторную активацию)
  if (!morale) advanceTurn(next, cur.id);

  // k) победа — проверяется ПОСЛЕ перехода хода
  const attackerAlive = next.units.some((u) => u.owner === next.attackerId);
  const defenderAlive = next.units.some((u) => u.owner === next.defenderId);

  // Профиль m1 отдаёт серверную запись действия с флагами; base сохраняет прежнюю форму ответа.
  const actionPart = proc ? { action: record } : {};
  if (!attackerAlive) {
    return { ok: true, battle: next, ...actionPart, ended: 'defender_wins' };
  }
  if (!defenderAlive) {
    return { ok: true, battle: next, ...actionPart, ended: 'attacker_wins' };
  }

  return { ok: true, battle: next, ...actionPart };
}

// Клетки, достижимые юнитом за maxSteps шагов (BFS по 4 направлениям, занятые клетки — препятствия).
function reachableCells(battle, cur, maxSteps) {
  const occupied = new Set(
    battle.units.filter((u) => u.id !== cur.id).map((u) => `${u.pos.x},${u.pos.y}`)
  );
  const directions = [
    { dx: 1, dy: 0 },
    { dx: -1, dy: 0 },
    { dx: 0, dy: 1 },
    { dx: 0, dy: -1 },
  ];

  const seen = new Set([`${cur.pos.x},${cur.pos.y}`]);
  const queue = [{ pos: { x: cur.pos.x, y: cur.pos.y }, steps: 0 }];
  const cells = [];

  while (queue.length > 0) {
    const item = queue.shift();
    if (item.steps >= maxSteps) continue;

    for (const dir of directions) {
      const x = item.pos.x + dir.dx;
      const y = item.pos.y + dir.dy;
      if (x < 0 || y < 0 || x >= battle.grid.width || y >= battle.grid.height) continue;
      const key = `${x},${y}`;
      if (occupied.has(key) || seen.has(key)) continue;
      seen.add(key);
      const steps = item.steps + 1;
      cells.push({ pos: { x, y }, steps });
      queue.push({ pos: { x, y }, steps });
    }
  }

  return cells;
}

function minDistanceToEnemies(pos, enemies) {
  let best = Infinity;
  for (const e of enemies) {
    const d = manhattan(pos, e.pos);
    if (d < best) best = d;
  }
  return best;
}

// Эвристика нейтрального юнита:
// - враг в радиусе range → attack: сначала добиваемые (count <= ожидаемые потери по формуле
//   calcDamage против этой цели), затем меньший count, затем ближайший, затем меньший id
//   (стрелок стреляет, не подходя);
// - иначе → move (BFS до moveRange) в клетку, минимальную по расстоянию до ближайшего врага;
//   если приблизиться нельзя — wait.
function chooseNeutralAction(battle, cur) {
  const enemies = battle.units.filter((u) => u.owner !== cur.owner);
  if (enemies.length === 0) {
    return { type: 'wait', unitId: cur.id };
  }

  // Ступень G2: заблокированный стрелок бьёт только вплотную (effectiveRange = 1),
  // иначе ИИ предлагал бы атаки, которые applyAttack отклонит как out_of_range.
  const range = effectiveRange(battle, cur);

  const inRange = enemies.filter((e) => manhattan(cur.pos, e.pos) <= range);
  if (inRange.length > 0) {
    const pick = [...inRange].sort((a, b) => {
      // ступень E4: добиваемость считается по формуле урона против конкретной цели;
      // ступень G2: стрелок вплотную бьёт вполсилы — это же учитываем в оценке
      const ka = damageAgainst(cur, a, attacksAtHalfStrength(cur, a)) >= a.count ? 0 : 1;
      const kb = damageAgainst(cur, b, attacksAtHalfStrength(cur, b)) >= b.count ? 0 : 1;
      if (ka !== kb) return ka - kb;
      if (a.count !== b.count) return a.count - b.count;
      const da = manhattan(cur.pos, a.pos);
      const db = manhattan(cur.pos, b.pos);
      if (da !== db) return da - db;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })[0];
    return { type: 'attack', unitId: cur.id, targetId: pick.id };
  }

  const currentDistance = minDistanceToEnemies(cur.pos, enemies);
  const cells = reachableCells(battle, cur, unitMoveRange(cur));

  let best = null;
  for (const cell of cells) {
    const distance = minDistanceToEnemies(cell.pos, enemies);
    const better =
      best === null ||
      distance < best.distance ||
      (distance === best.distance && cell.steps < best.steps) ||
      (distance === best.distance &&
        cell.steps === best.steps &&
        (cell.pos.x < best.pos.x || (cell.pos.x === best.pos.x && cell.pos.y < best.pos.y)));
    if (better) {
      best = { pos: cell.pos, steps: cell.steps, distance };
    }
  }

  if (!best || best.distance >= currentDistance) {
    return { type: 'wait', unitId: cur.id };
  }

  return { type: 'move', unitId: cur.id, to: best.pos };
}

// Авто-игра нейтральных юнитов (чистая функция).
// Гоняет ходы нейтралов, пока currentUnitId не станет юнитом не-нейтрала или бой не кончится.
// Ступень E6: нейтральных стеков может быть несколько (смешанный отряд) — каждый ходит
// по одному разу за круг в порядке очереди (инициатива, при равенстве — по id), поэтому
// подряд может накопиться несколько действий разных стеков.
// actions — список применённых нейтралами действий (нужен server.js для клиентских анимаций).
function autoPlayNeutral(battle) {
  if (!battle) {
    return { ok: true, battle, actions: [] };
  }

  let current = normalizeBattle(battle);
  const actions = [];

  for (let iteration = 0; iteration < MAX_NEUTRAL_STEPS; iteration++) {
    const cur = current.units.find((u) => u.id === current.currentUnitId);

    // Ход уже у юнита игрока (или юнита нет — пусть решает вызывающий код)
    if (!cur || cur.owner !== 'neutral') {
      return { ok: true, battle: current, actions };
    }

    const action = chooseNeutralAction(current, cur);
    const result = applyBattleAction(current, 'neutral', action);

    if (!result.ok) {
      return { ok: false, reason: result.reason };
    }

    actions.push(result.action || action);
    current = result.battle;

    if (result.ended) {
      return { ok: true, battle: current, actions, ended: result.ended };
    }
  }

  // Не должно случаться: очередь всегда возвращается к юниту игрока
  return { ok: false, reason: 'auto_play_loop' };
}

// R1: суммарное HP стеков армии по таблице юнитов (неизвестный/битый стек = 1 hp за существо).
function stacksTotalHp(stacks) {
  if (!Array.isArray(stacks)) return 0;
  let total = 0;
  for (const stack of stacks) {
    if (!stack || typeof stack.type !== 'string' || stack.type === '') continue;
    const count = Number.isInteger(stack.count) && stack.count > 0 ? stack.count : 0;
    if (count <= 0) continue;
    const stats = unitStats(stack.type);
    const hp = stats && Number.isFinite(stats.hp) && stats.hp > 0 ? stats.hp : 1;
    total += count * hp;
  }
  return total;
}

module.exports = {
  createBattle,
  applyBattleAction,
  autoPlayNeutral,
  normalizeBattle,
  calcDamage,
  monsterStacks,
  effectiveRange,
  isBlockedInMelee,
  attacksAtHalfStrength,
  hasNoMeleePenalty,
  heroLevelBonus,
  heroArtifactBonuses,
  unitStats,
  stacksTotalHp,
  UNIT_TYPES,
  NEW_UNIT_TYPES,
  NO_MELEE_PENALTY_TYPES,
  SPELLS,
  hasMageGuildInBattle,
  START_MANA,
  DEFEND_BONUS,
  // ступень M1: Удача и Боевой дух (профили base/m1)
  BATTLE_PROFILES,
  LUCK_CHANCE,
  LUCK_MULTIPLIER,
  MORALE_CHANCE,
  ARTIFACT_ATTACK_BONUS,
  ARTIFACT_DEFENSE_BONUS,
  ARTIFACT_PROC_BONUS,
  rollBattleProc,
  luckyDamage,
  isHeroOwner,
  isM1Options,
  // ступень I1: переиспользуются в server/ai.js (боевой ИИ стороны p2)
  chooseNeutralAction,
  damageAgainst,
  unitDefense,
  // T1: достижимые клетки для отхода стрелков в ИИ сложности hard (аддитивно)
  reachableCells,
};
