// Чистый модуль ИИ для стороны игрока (ступень I: бот играет за p2).
// Только plain objects: без Socket.IO, без I/O, без классов, без Math.random.
// Входные объекты не мутируются: изменения идут через applyBattleAction / applyAction.
// Ступень I1 (тактический бой): тактика переиспользует эвристику нейтралов
// (chooseNeutralAction из server/battle.js) и добавляет заклинания (fireball по добиваемой
// цели, heal по раненому своему стеку) и действие defend вместо паса, когда враг в 1-2 клетках.
// Ступень I2 (карта приключений): chooseAiAdventureAction (приз сундука -> казарма -> найм
// cavalry/mage/archer/pikeman -> BFS-движение к цели класса chest -> ничья/чужая mine ->
// слабый monster -> герой соперника -> end_turn), runAiBattlePhase (боевая фаза бота на
// уровне BattleState: юниты бота + нейтралы до хода человека или конца боя) и
// runAiAdventureTurn (ход бота на карте целиком через engine.applyAction).

const {
  applyBattleAction,
  chooseNeutralAction,
  normalizeBattle,
  damageAgainst,
  attacksAtHalfStrength,
  autoPlayNeutral,
  monsterStacks,
  unitStats,
  SPELLS,
  hasMageGuildInBattle,
  effectiveRange,
  isBlockedInMelee,
  reachableCells,
} = require('./battle');

const {
  applyAction,
  MOVE_RANGE,
  BARRACKS_COST,
  MAGE_GUILD_COST,
  RECRUIT_PIKEMAN_COST,
  RECRUIT_ARCHER_COST,
  RECRUIT_CAVALRY_COST,
  RECRUIT_MAGE_COST,
  ARTIFACT_IDS,
  heroHasArtifact,
  heroMaxMovePoints,
  heroHasVisitedShrine,
} = require('./engine');

// Сторона бота по умолчанию: в PvE человек играет за p1, компьютер — за p2.
const AI_PLAYER_ID = 'p2';

// Защита от бесконечного цикла авто-игры бота (аналог MAX_NEUTRAL_STEPS в battle.js).
const MAX_AI_STEPS = 100;

// «Враг в 1-2 клетках»: на таком расстоянии бот предпочитает «Оборону», а не пас.
const AI_DEFEND_DISTANCE = 2;

// Ступень I2: порог золота для приза сундука. Меньше порога — берём золото, иначе — уровень.
// Совпадает с BARRACKS_COST (200): пока казарму не на что строить, бот копит золото.
const AI_CHEST_GOLD_THRESHOLD = 200;

// Ступень I2: порядок приоритета найма войск (жадно, пока хватает золота).
const AI_RECRUIT_ORDER = ['cavalry', 'mage', 'archer', 'pikeman'];

// M3: Гильдия магов строится только после казармы и найма войска — минимум 2 живых стека.
const AI_MAGE_GUILD_MIN_STACKS = 2;

// Стоимость и имя действия найма для каждого типа из AI_RECRUIT_ORDER.
const AI_RECRUIT_COSTS = {
  cavalry: RECRUIT_CAVALRY_COST,
  mage: RECRUIT_MAGE_COST,
  archer: RECRUIT_ARCHER_COST,
  pikeman: RECRUIT_PIKEMAN_COST,
};
const AI_RECRUIT_ACTIONS = {
  cavalry: 'recruit_cavalry',
  mage: 'recruit_mage',
  archer: 'recruit_archer',
  pikeman: 'recruit_pikeman',
};

// Ступень I2: фиксированный порядок соседей BFS (вверх, вниз, влево, вправо) —
// от него зависит детерминированный выбор пути при равных дистанциях.
const AI_BFS_DIRECTIONS = [
  { dx: 0, dy: -1 },
  { dx: 0, dy: 1 },
  { dx: -1, dy: 0 },
  { dx: 1, dy: 0 },
];

// ---------------------------------------------------------------------------
// Ступень T1: три уровня сложности ИИ (easy / normal / hard)
// ---------------------------------------------------------------------------
// Сложность передаётся необязательным аргументом difficulty (или полем options.difficulty)
// в chooseAiAdventureAction, runAiAdventureTurn, chooseAiAction, runAiBattleTurn,
// runAiBattlePhase и advanceBotTurn. Без сложности (или с незнакомым значением)
// используется 'easy' — поведение модуля остаётся байт-в-байт прежним.
const AI_DIFFICULTIES = Object.freeze({
  EASY: 'easy',
  NORMAL: 'normal',
  HARD: 'hard',
});
const AI_DEFAULT_DIFFICULTY = AI_DIFFICULTIES.EASY;

// Множитель в проверке «идти на монстра»: factor × monsterPower <= armyPower.
// easy — прежнее правило I2 (2 × monsterPower), normal — смелее, hard — почти на равных.
const AI_MONSTER_AGGRESSION = Object.freeze({
  easy: 2,
  normal: 1.35,
  hard: 1.1,
});

// normal/hard: сундук «Опыт» берём, пока герой младше 3 уровня и есть на что нанимать войско.
const AI_NORMAL_CHEST_HERO_LEVEL_LIMIT = 3;
const AI_NORMAL_CHEST_GOLD_MIN = RECRUIT_PIKEMAN_COST;

// Приоритет навыков при level_up (выбор строго внутри options, предложенных движком).
const AI_SKILL_PRIORITY = Object.freeze({
  normal: Object.freeze(['offense', 'logistics']),
  hard: Object.freeze(['offense', 'logistics', 'wisdom', 'leadership']),
});

// T1 (бой): дальнобойные и магические типы врага — приоритетная цель для normal.
const AI_RANGED_TYPES = Object.freeze(['mage', 'archer']);

// T1 (бой, hard): при мане >= 5 бот бьёт магией по самому опасному стеку врага,
// даже если заклинание не убивает стек целиком.
const AI_HARD_SPELL_MIN_MANA = 5;

// T1 (бой, hard): лимит отходов стрелков за один бой. Отход — полный ход отряда, а враг с
// той же скоростью снова сближается; без лимита бот бесконечно «кайтил» бы (auto_play_loop).
// Счётчик ленивый: battle.aiRetreats появляется только после первого отхода (как battle.m1).
const AI_HARD_MAX_RETREATS = 2;

// T1 (карта, hard): оценка цели = ценность − AI_HARD_DISTANCE_WEIGHT × шаги BFS.
// Герой игрока становится целью только после зачистки своей половины карты.
const AI_HARD_TARGET_VALUES = Object.freeze({
  chest: 60,
  mine: 55,
  shrine: 45,
  monster: 30,
  hero: 100,
});
const AI_HARD_DISTANCE_WEIGHT = 3;

// Нормализация сложности: 'normal' / 'hard' как есть, всё остальное (включая отсутствие
// значения, мусор и объект options) — 'easy'.
function normalizeDifficulty(value) {
  const raw = value && typeof value === 'object' ? value.difficulty : value;
  if (raw === AI_DIFFICULTIES.NORMAL || raw === AI_DIFFICULTIES.HARD) return raw;
  return AI_DEFAULT_DIFFICULTY;
}

// Порог агрессии против монстров для профиля (неизвестный профиль → как easy).
function monsterAggressionOf(difficulty) {
  const key = normalizeDifficulty(difficulty);
  const factor = AI_MONSTER_AGGRESSION[key];
  return Number.isFinite(factor) ? factor : AI_MONSTER_AGGRESSION.easy;
}

// Дальность/скорость юнита в бою: поле самого юнита (после normalizeBattle),
// иначе — значение из единой таблицы юнитов server/battle.js.
function unitRangeValue(unit) {
  if (unit && Number.isInteger(unit.range)) return unit.range;
  return unitStats(unit ? unit.type : undefined).range;
}

function unitMoveValue(unit) {
  if (unit && Number.isInteger(unit.moveRange)) return unit.moveRange;
  return unitStats(unit ? unit.type : undefined).moveRange;
}

function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

// Мана стороны юнита: нечисловое/отсутствующее значение — 0 (заклинания недоступны).
function sideMana(battle, owner) {
  const mana = battle && battle.mana ? battle.mana[owner] : undefined;
  return typeof mana === 'number' ? mana : 0;
}

function nearestEnemyDistance(pos, enemies) {
  let best = Infinity;
  for (const enemy of enemies) {
    const d = manhattan(pos, enemy.pos);
    if (d < best) best = d;
  }
  return best;
}

// Цель fireball: только враг, которого заклинание убивает целиком (count <= damage).
// Приоритет: больше существ в стеке, затем ближе, затем меньший id.
function pickFireballTarget(cur, enemies) {
  const killable = enemies.filter((e) => e.count <= SPELLS.fireball.damage);
  if (killable.length === 0) return null;
  return [...killable].sort((a, b) => {
    if (a.count !== b.count) return b.count - a.count;
    const da = manhattan(cur.pos, a.pos);
    const db = manhattan(cur.pos, b.pos);
    if (da !== db) return da - db;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  })[0];
}

// Цель heal: свой раненый стек (count < initialCount, фолбэк потолка — текущий count).
// Приоритет: больше нехватка initialCount - count, затем меньший count, затем меньший id.
function pickHealTarget(allies) {
  const capOf = (u) => (Number.isInteger(u.initialCount) ? u.initialCount : u.count);
  const wounded = allies.filter((u) => capOf(u) > u.count);
  if (wounded.length === 0) return null;
  return [...wounded].sort((a, b) => {
    const ga = capOf(a) - a.count;
    const gb = capOf(b) - b.count;
    if (ga !== gb) return gb - ga;
    if (a.count !== b.count) return a.count - b.count;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  })[0];
}

// M3: цель lightning — враг с 4..6 существами (больше, чем добивает fireball, но не больше
// урона lightning). Приоритет: больше существ, затем ближе, затем меньший id.
function pickLightningTarget(cur, enemies) {
  const killable = enemies.filter(
    (e) => e.count > SPELLS.fireball.damage && e.count <= SPELLS.lightning.damage
  );
  if (killable.length === 0) return null;
  return [...killable].sort((a, b) => {
    if (a.count !== b.count) return b.count - a.count;
    const da = manhattan(cur.pos, a.pos);
    const db = manhattan(cur.pos, b.pos);
    if (da !== db) return da - db;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  })[0];
}

// M3: цель haste — союзник (не текущий юнит), который ещё не ускорен и не ходил в этом
// раунде: +2 к скорости успеет помочь его ходу, +2 к инициативе — будущим раундам.
// Приоритет: меньшая инициатива (слабым быстрее), затем id.
function pickHasteTarget(cur, allies) {
  const ready = allies.filter(
    (u) =>
      u.id !== cur.id &&
      u.hasted !== true &&
      u.hasActed !== true &&
      u.hasMoved !== true
  );
  if (ready.length === 0) return null;
  return [...ready].sort((a, b) => {
    const ia = Number.isInteger(a.initiative) ? a.initiative : 0;
    const ib = Number.isInteger(b.initiative) ? b.initiative : 0;
    if (ia !== ib) return ia - ib;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  })[0];
}

// T1 (normal): «Ускорение» на сильный ближний стек (range <= 1), который ещё не ходил.
// Приоритет: больше силы стека, затем меньшая инициатива, затем меньший id.
function pickStrongMeleeHasteTarget(cur, allies) {
  const ready = allies.filter(
    (u) =>
      u.id !== cur.id &&
      u.hasted !== true &&
      u.hasActed !== true &&
      u.hasMoved !== true &&
      unitRangeValue(u) <= 1
  );
  if (ready.length === 0) return null;
  return [...ready].sort((a, b) => {
    const pa = stackPower(a);
    const pb = stackPower(b);
    if (pa !== pb) return pb - pa;
    const ia = Number.isInteger(a.initiative) ? a.initiative : 0;
    const ib = Number.isInteger(b.initiative) ? b.initiative : 0;
    if (ia !== ib) return ia - ib;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  })[0];
}

// T1 (hard): самый опасный вражеский стек — по силе стека, затем ближе, затем меньший id.
function pickMostDangerousEnemy(cur, enemies) {
  if (!Array.isArray(enemies) || enemies.length === 0) return null;
  return [...enemies].sort((a, b) => {
    const pa = stackPower(a);
    const pb = stackPower(b);
    if (pa !== pb) return pb - pa;
    const da = manhattan(cur.pos, a.pos);
    const db = manhattan(cur.pos, b.pos);
    if (da !== db) return da - db;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  })[0];
}

// T1 (normal): приоритет атак по дальнобойным/магическим отрядам врага (mage/archer),
// затем добиваемые, затем меньший стек, ближе, меньший id.
function pickNormalAttackTarget(cur, inRange) {
  return [...inRange].sort((a, b) => {
    const ra = AI_RANGED_TYPES.includes(a.type) ? 0 : 1;
    const rb = AI_RANGED_TYPES.includes(b.type) ? 0 : 1;
    if (ra !== rb) return ra - rb;
    const ka = damageAgainst(cur, a, attacksAtHalfStrength(cur, a)) >= a.count ? 0 : 1;
    const kb = damageAgainst(cur, b, attacksAtHalfStrength(cur, b)) >= b.count ? 0 : 1;
    if (ka !== kb) return ka - kb;
    if (a.count !== b.count) return a.count - b.count;
    const da = manhattan(cur.pos, a.pos);
    const db = manhattan(cur.pos, b.pos);
    if (da !== db) return da - db;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  })[0];
}

// T1 (hard): слабейший из ещё не ходивших стеков бота — им бот «снимает» ответный удар врага.
// Один стек в отряде всегда считается слабейшим.
function isWeakestReadyStack(battle, cur) {
  const ready = battle.units.filter((u) => u.owner === cur.owner && u.hasActed !== true);
  if (ready.length <= 1) return true;
  const power = stackPower(cur);
  return ready.every((u) => stackPower(u) >= power);
}

// T1 (hard): выбор цели атаки среди врагов в радиусе действия.
// «Безопасные» удары (добивание, цель уже ответила в этом раунде, удар с дистанции >= 2
// без ответного удара) предпочитаются ответным; слабейший не ходивший стек бота наоборот
// первым снимает ответный удар «свежего» ближнего врага. Внутри пула: добиваемые, меньше
// наших потерь от ответа, опаснее враг, меньше стек, ближе, меньший id.
function pickHardAttackTarget(battle, cur, inRange) {
  const scored = inRange.map((enemy) => {
    const dist = manhattan(cur.pos, enemy.pos);
    const kills = damageAgainst(cur, enemy, attacksAtHalfStrength(cur, enemy)) >= enemy.count;
    const retaliates = dist === 1 && enemy.retaliated !== true && !kills;
    const ourLoss = retaliates
      ? damageAgainst(enemy, cur, attacksAtHalfStrength(enemy, cur))
      : 0;
    return { enemy, kills, safe: !retaliates, ourLoss, danger: stackPower(enemy), dist };
  });

  const safe = scored.filter((item) => item.safe);
  const fresh = scored.filter((item) => !item.safe);
  const preferSoak = isWeakestReadyStack(battle, cur) && fresh.length > 0;
  const pool = preferSoak ? fresh : safe.length > 0 ? safe : scored;

  return [...pool].sort((a, b) => {
    if (a.kills !== b.kills) return a.kills ? -1 : 1;
    if (a.ourLoss !== b.ourLoss) return a.ourLoss - b.ourLoss;
    if (a.danger !== b.danger) return b.danger - a.danger;
    if (a.enemy.count !== b.enemy.count) return a.enemy.count - b.enemy.count;
    if (a.dist !== b.dist) return a.dist - b.dist;
    return a.enemy.id < b.enemy.id ? -1 : a.enemy.id > b.enemy.id ? 1 : 0;
  })[0].enemy;
}

// T1 (hard): отход стрелка, заблокированного в ближнем бою. «Оторваться» = уйти на клетку,
// до которой ни один враг не дотянется следующим ходом (дистанция > его moveRange): иначе
// враг снова сблизится и бот зациклит отходы (auto_play_loop). Предпочтение — клетки, с
// которых стрелок сможет стрелять (дистанция <= дальности), затем больше дистанция,
// меньше шагов, меньшие x и y. Нет такой клетки — null (стрелок бьёт вплотную вполсилы).
function pickRetreatCell(battle, cur, enemies) {
  if (!battle || !battle.grid || !(unitRangeValue(cur) > 1)) return null;
  if (!isBlockedInMelee(battle, cur)) return null;
  const range = unitRangeValue(cur);
  const cells = reachableCells(battle, cur, unitMoveValue(cur));
  let best = null;
  for (const cell of cells) {
    const dist = nearestEnemyDistance(cell.pos, enemies);
    if (dist < 2) continue;
    const outOfReach = enemies.every((e) => manhattan(cell.pos, e.pos) > unitMoveValue(e));
    if (!outOfReach) continue;
    const canShoot = dist <= range ? 0 : 1;
    const better =
      best === null ||
      canShoot < best.canShoot ||
      (canShoot === best.canShoot && dist > best.dist) ||
      (canShoot === best.canShoot && dist === best.dist && cell.steps < best.steps) ||
      (canShoot === best.canShoot &&
        dist === best.dist &&
        cell.steps === best.steps &&
        (cell.pos.x < best.pos.x || (cell.pos.x === best.pos.x && cell.pos.y < best.pos.y)));
    if (better) {
      best = { pos: cell.pos, steps: cell.steps, dist, canShoot };
    }
  }
  return best ? best.pos : null;
}

// T1 (normal/hard): базовая атака профиля — свой выбор цели среди врагов в радиусе действия;
// если в радиусе никого нет — прежняя эвристика нейтралов (BFS-сближение / wait).
function profileBaseAction(battle, cur, enemies, difficulty) {
  const range = effectiveRange(battle, cur);
  const inRange = enemies.filter((e) => manhattan(cur.pos, e.pos) <= range);
  if (inRange.length === 0) return chooseNeutralAction(battle, cur);
  const target =
    difficulty === AI_DIFFICULTIES.HARD
      ? pickHardAttackTarget(battle, cur, inRange)
      : pickNormalAttackTarget(cur, inRange);
  return { type: 'attack', unitId: cur.id, targetId: target.id };
}

// Базовая эвристика уже добивает цель обычной атакой? Тогда ману не тратим.
function baseKillsTarget(battle, cur, action) {
  if (!action || action.type !== 'attack') return false;
  const target = battle.units.find((u) => u.id === action.targetId);
  if (!target) return false;
  return damageAgainst(cur, target, attacksAtHalfStrength(cur, target)) >= target.count;
}

// Выбор действия для текущего юнита стороны бота (чистая функция, вход не мутируется).
// Порядок правил (easy — прежний, без изменений):
//   1) врагов нет -> wait;
//   2) hard: заблокированный в ближнем бою стрелок отходит на безопасную клетку (move);
//   3) базовая эвристика: easy — chooseNeutralAction, normal/hard — свой выбор цели в радиусе;
//   4) атака уже добивает цель — атакуем, ману не тратим;
//   5) hard при мане >= 5: lightning (при гильдии) / fireball по самому опасному стеку врага
//      даже без добивания;
//   6) lightning по врагу с 4..6 существами (только при Гильдии магов и достаточной мане);
//   7) fireball по врагу с count <= damage (если маны хватает);
//   8) heal по раненому своему стеку (если маны хватает);
//   9) haste: normal — на сильный ближний стек, easy/hard — на не ходивший стек с меньшей
//      инициативой (только при Гильдии магов);
//  10) иначе базовое действие; wait при враге в 1-2 клетках заменяется на defend.
// T1: options.allowRetreat = false запрещает отход стрелка (лимит отходов за бой).
function chooseAiAction(battle, cur, difficulty = AI_DEFAULT_DIFFICULTY, options = {}) {
  const key = normalizeDifficulty(difficulty);
  const enemies = battle.units.filter((u) => u.owner !== cur.owner);
  if (enemies.length === 0) {
    return { type: 'wait', unitId: cur.id };
  }

  // T1 (hard): при угрозе ближнего боя стрелок отводится на безопасную клетку.
  // Лимит отходов за бой (options.allowRetreat) выставляет runAiBattleTurn.
  const allowRetreat = !options || options.allowRetreat !== false;
  if (key === AI_DIFFICULTIES.HARD && allowRetreat) {
    const retreatTo = pickRetreatCell(battle, cur, enemies);
    if (retreatTo) {
      return { type: 'move', unitId: cur.id, to: { x: retreatTo.x, y: retreatTo.y } };
    }
  }

  const base =
    key === AI_DIFFICULTIES.EASY
      ? chooseNeutralAction(battle, cur)
      : profileBaseAction(battle, cur, enemies, key);

  if (baseKillsTarget(battle, cur, base)) {
    return base;
  }

  const mana = sideMana(battle, cur.owner);
  const hasGuild = hasMageGuildInBattle(battle, cur.owner);

  // T1 (hard): магия по самому опасному стеку врага, даже если не убивает его целиком.
  if (key === AI_DIFFICULTIES.HARD && mana >= AI_HARD_SPELL_MIN_MANA) {
    const target = pickMostDangerousEnemy(cur, enemies);
    if (target) {
      if (hasGuild && mana >= SPELLS.lightning.cost) {
        return { type: 'spell', unitId: cur.id, spell: 'lightning', targetId: target.id };
      }
      if (mana >= SPELLS.fireball.cost) {
        return { type: 'spell', unitId: cur.id, spell: 'fireball', targetId: target.id };
      }
    }
  }

  if (hasGuild && mana >= SPELLS.lightning.cost) {
    const target = pickLightningTarget(cur, enemies);
    if (target) {
      return { type: 'spell', unitId: cur.id, spell: 'lightning', targetId: target.id };
    }
  }

  if (mana >= SPELLS.fireball.cost) {
    const target = pickFireballTarget(cur, enemies);
    if (target) {
      return { type: 'spell', unitId: cur.id, spell: 'fireball', targetId: target.id };
    }
  }

  if (mana >= SPELLS.heal.cost) {
    const allies = battle.units.filter((u) => u.owner === cur.owner);
    const target = pickHealTarget(allies);
    if (target) {
      return { type: 'spell', unitId: cur.id, spell: 'heal', targetId: target.id };
    }
  }

  if (hasGuild && mana >= SPELLS.haste.cost) {
    const allies = battle.units.filter((u) => u.owner === cur.owner);
    const target =
      key === AI_DIFFICULTIES.NORMAL
        ? pickStrongMeleeHasteTarget(cur, allies)
        : pickHasteTarget(cur, allies);
    if (target) {
      return { type: 'spell', unitId: cur.id, spell: 'haste', targetId: target.id };
    }
  }

  if (base.type !== 'wait') {
    return base;
  }

  if (nearestEnemyDistance(cur.pos, enemies) <= AI_DEFEND_DISTANCE) {
    return { type: 'defend', unitId: cur.id };
  }

  return base;
}

// Авто-игра бота (чистая функция): прокручивает ходы всех юнитов стороны playerId,
// пока currentUnitId не перейдёт к другому владельцу (игрок или neutral) или бой не кончится.
// Возвращает { ok, battle, actions, ended? } — как autoPlayNeutral в server/battle.js:
//   actions — применённые действия в порядке исполнения (для клиентских анимаций);
//   ended присутствует только при завершённом бое ('attacker_wins' | 'defender_wins').
// T1: options.difficulty ('easy' | 'normal' | 'hard', по умолчанию 'easy').
function runAiBattleTurn(battle, playerId = AI_PLAYER_ID, options = {}) {
  if (!battle) {
    return { ok: true, battle, actions: [] };
  }

  const difficulty = normalizeDifficulty(options && options.difficulty);
  let current = normalizeBattle(battle);
  const actions = [];
  let retreats = Number.isInteger(current.aiRetreats) ? current.aiRetreats : 0;

  for (let iteration = 0; iteration < MAX_AI_STEPS; iteration++) {
    const cur = current.units.find((u) => u.id === current.currentUnitId);

    // Ход не у бота (юнит игрока или нейтральный стек) — дальше играют они.
    if (!cur || cur.owner !== playerId) {
      return { ok: true, battle: current, actions };
    }

    // T1 (hard): отход стрелка ограничен AI_HARD_MAX_RETREATS на бой (антизацикливание).
    const wasBlocked = difficulty === AI_DIFFICULTIES.HARD && isBlockedInMelee(current, cur);
    const action = chooseAiAction(current, cur, difficulty, {
      allowRetreat: retreats < AI_HARD_MAX_RETREATS,
    });
    const result = applyBattleAction(current, playerId, action);

    if (!result.ok) {
      return { ok: false, reason: result.reason };
    }

    actions.push(result.action || action);
    current = result.battle;

    if (wasBlocked && action.type === 'move') {
      retreats += 1;
      current.aiRetreats = retreats;
    }

    if (result.ended) {
      return { ok: true, battle: current, actions, ended: result.ended };
    }
  }

  return { ok: false, reason: 'auto_play_loop' };
}

// ---------------------------------------------------------------------------
// Ступень I2: стратегический ИИ на карте приключений
// ---------------------------------------------------------------------------

// Сила одного существа типа: сумма боевых параметров из единой таблицы server/battle.js
// (hp + damage + attack + defense). Неизвестный тип получает фолбэк DEFAULT_STATS (сила 4).
function unitPower(type) {
  const stats = unitStats(type);
  return stats.hp + stats.damage + stats.attack + stats.defense;
}

// Сила стека героя ({ type, count }): count × сила существа; мусорные count → 0.
function stackPower(stack) {
  if (!stack || typeof stack !== 'object') return 0;
  const count = Number.isInteger(stack.count) && stack.count > 0 ? stack.count : 0;
  return count * unitPower(stack.type);
}

// Сила армии героя игрока: сумма сил стеков hero.army (пустая/отсутствующая армия → 0).
function armyPower(state, playerId = AI_PLAYER_ID) {
  const player =
    state && Array.isArray(state.players) ? state.players.find((p) => p.id === playerId) : null;
  const army = player && player.hero && Array.isArray(player.hero.army) ? player.hero.army : [];
  return army.reduce((sum, stack) => sum + stackPower(stack), 0);
}

// Сила охраны тайла монстра: оба формата monsterStacks ({ type, count } и { stacks: [...] }).
function monsterPower(monster) {
  return monsterStacks(monster).reduce((sum, stack) => sum + stackPower(stack), 0);
}

function tileIndexOf(state, x, y) {
  return y * state.map.width + x;
}

function tileAt(state, x, y) {
  return state.map.tiles[y * state.map.width + x];
}

// Проходимость тайла для BFS: лес непроходим, тайл монстра и тайл героя соперника
// блокируют путь (они могут быть только целью финального шага).
function isWalkable(state, x, y, otherHeroPos) {
  if (x < 0 || y < 0 || x >= state.map.width || y >= state.map.height) return false;
  const tile = tileAt(state, x, y);
  if (tile.terrain === 'forest') return false;
  if (tile.object === 'monster') return false;
  if (otherHeroPos && otherHeroPos.x === x && otherHeroPos.y === y) return false;
  return true;
}

// BFS от позиции героя по проходимым тайлам (4 соседа в фиксированном порядке).
// Возвращает { dist, parent }: Map<индекс тайла, число шагов / индекс родителя>.
function bfsFrom(state, start, otherHeroPos) {
  const dist = new Map();
  const parent = new Map();
  const startIndex = tileIndexOf(state, start.x, start.y);
  dist.set(startIndex, 0);
  const queue = [startIndex];

  for (let head = 0; head < queue.length; head++) {
    const index = queue[head];
    const x = index % state.map.width;
    const y = Math.floor(index / state.map.width);
    const steps = dist.get(index);

    for (const dir of AI_BFS_DIRECTIONS) {
      const nx = x + dir.dx;
      const ny = y + dir.dy;
      if (!isWalkable(state, nx, ny, otherHeroPos)) continue;
      const nIndex = tileIndexOf(state, nx, ny);
      if (dist.has(nIndex)) continue;
      dist.set(nIndex, steps + 1);
      parent.set(nIndex, index);
      queue.push(nIndex);
    }
  }

  return { dist, parent };
}

// Дистанция до цели и «входной» проходимый тайл для финального шага:
//   - цель-проходимый тайл (сундук, шахта): distance = dist[цель], entryIndex = цель;
//   - цель-непроходимый тайл (монстр, герой соперника): distance = 1 + min(dist[сосед]),
//     entryIndex = лучший проходимый сосед (тай-брейк — меньший индекс);
//   - недостижимая цель: distance = Infinity.
function targetReach(state, bfs, x, y) {
  const index = tileIndexOf(state, x, y);
  if (bfs.dist.has(index)) {
    return { distance: bfs.dist.get(index), entryIndex: index };
  }

  let best = Infinity;
  let entryIndex = null;
  for (const dir of AI_BFS_DIRECTIONS) {
    const nx = x + dir.dx;
    const ny = y + dir.dy;
    if (nx < 0 || ny < 0 || nx >= state.map.width || ny >= state.map.height) continue;
    const nIndex = tileIndexOf(state, nx, ny);
    const d = bfs.dist.get(nIndex);
    if (d === undefined) continue;
    if (d < best || (d === best && (entryIndex === null || nIndex < entryIndex))) {
      best = d;
      entryIndex = nIndex;
    }
  }
  if (entryIndex === null) return { distance: Infinity, entryIndex: null };
  return { distance: best + 1, entryIndex };
}

// Цели по классам приоритета (первый непустой класс побеждает):
//   1) chest — сундук; 2) mine — ничья или чужая шахта;
//   3) shrine — непосещённое святилище, пока герою есть что получить (M2);
//   4) monster — слабый монстр (factor × monsterPower <= armyPower, охрана не пустая),
//      где factor — порог агрессии профиля сложности T1 (easy 2, normal 1.35, hard 1.1);
//   5) hero — герой соперника. Цели на лесу игнорируются (туда нельзя встать).
function collectTargets(state, playerId, difficulty = AI_DEFAULT_DIFFICULTY) {
  const width = state.map.width;
  const height = state.map.height;
  const player = state.players.find((p) => p && p.id === playerId);
  const hero = player && player.hero ? player.hero : null;
  const otherPlayer = state.players.find((p) => p.id !== playerId);
  const otherHeroPos = otherPlayer && otherPlayer.hero ? otherPlayer.hero.pos : null;
  const power = armyPower(state, playerId);
  const aggression = monsterAggressionOf(difficulty);
  const canGainArtifact = ARTIFACT_IDS.some((id) => !heroHasArtifact(hero, id));

  const chests = [];
  const mines = [];
  const shrines = [];
  const monsters = [];
  const heroes = [];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const tile = state.map.tiles[y * width + x];
      if (tile.terrain === 'forest') continue;
      const index = y * width + x;
      if (tile.object === 'chest') {
        chests.push({ x, y, index });
      } else if (tile.object === 'mine' && tile.owner !== playerId) {
        mines.push({ x, y, index });
      } else if (
        tile.object === 'shrine' &&
        canGainArtifact &&
        !heroHasVisitedShrine(hero, index)
      ) {
        shrines.push({ x, y, index });
      } else if (tile.object === 'monster') {
        const mp = monsterPower(tile.monster);
        if (mp > 0 && aggression * mp <= power) {
          monsters.push({ x, y, index });
        }
      }
    }
  }

  if (
    otherHeroPos &&
    Number.isInteger(otherHeroPos.x) &&
    Number.isInteger(otherHeroPos.y) &&
    otherHeroPos.x >= 0 &&
    otherHeroPos.y >= 0 &&
    otherHeroPos.x < width &&
    otherHeroPos.y < height
  ) {
    const heroTile = state.map.tiles[otherHeroPos.y * width + otherHeroPos.x];
    if (heroTile && heroTile.terrain !== 'forest') {
      heroes.push({
        x: otherHeroPos.x,
        y: otherHeroPos.y,
        index: otherHeroPos.y * width + otherHeroPos.x,
      });
    }
  }

  return [chests, mines, shrines, monsters, heroes];
}

// T1 (hard): «своя половина» карты — левая для p1 (x < width/2), правая для остальных сторон.
function isOnOwnHalf(state, playerId, x) {
  const half = Math.floor(state.map.width / 2);
  return playerId === 'p1' ? x < half : x >= half;
}

// T1 (hard): кандидат цели со счётом = ценность − 3 × шаги BFS (недостижимая цель → null).
function hardCandidate(state, bfs, target, value) {
  const reach = targetReach(state, bfs, target.x, target.y);
  if (!Number.isFinite(reach.distance)) return null;
  return {
    x: target.x,
    y: target.y,
    index: target.index,
    distance: reach.distance,
    entryIndex: reach.entryIndex,
    score: value - AI_HARD_DISTANCE_WEIGHT * reach.distance,
  };
}

// Лучший кандидат: больше счёт, затем меньше дистанция, затем меньший индекс тайла.
function bestHardCandidate(candidates) {
  let best = null;
  for (const candidate of candidates) {
    const better =
      best === null ||
      candidate.score > best.score ||
      (candidate.score === best.score && candidate.distance < best.distance) ||
      (candidate.score === best.score &&
        candidate.distance === best.distance &&
        candidate.index < best.index);
    if (better) best = candidate;
  }
  return best;
}

// T1 (hard): оценка целей вместо жёсткого порядка классов — score = ценность − 3 × шаги BFS
// (сундуки, шахты, святилища и слабые монстры в одном пуле). После зачистки своей половины
// (нет ни одной такой цели при x своей половины) бот целенаправленно идёт на героя игрока;
// если целей нет вовсе — тоже идёт на героя.
function chooseHardAdventureTarget(state, playerId, bfs) {
  const [chests, mines, shrines, monsters, heroes] = collectTargets(
    state,
    playerId,
    AI_DIFFICULTIES.HARD
  );
  const ownHalfClear = ![...chests, ...mines, ...shrines, ...monsters].some((target) =>
    isOnOwnHalf(state, playerId, target.x)
  );
  const heroValue = AI_HARD_TARGET_VALUES.hero;

  if (ownHalfClear) {
    const heroTarget = bestHardCandidate(
      heroes.map((target) => hardCandidate(state, bfs, target, heroValue)).filter(Boolean)
    );
    if (heroTarget) return heroTarget;
  }

  const groups = [
    [chests, AI_HARD_TARGET_VALUES.chest],
    [mines, AI_HARD_TARGET_VALUES.mine],
    [shrines, AI_HARD_TARGET_VALUES.shrine],
    [monsters, AI_HARD_TARGET_VALUES.monster],
  ];
  const scored = [];
  for (const [group, value] of groups) {
    for (const target of group) {
      const candidate = hardCandidate(state, bfs, target, value);
      if (candidate) scored.push(candidate);
    }
  }
  const best = bestHardCandidate(scored);
  if (best) return best;

  return bestHardCandidate(
    heroes.map((target) => hardCandidate(state, bfs, target, heroValue)).filter(Boolean)
  );
}

// Ближайшая цель по классам: минимальная дистанция BFS, при равенстве — меньший индекс тайла.
// T1: для hard — единый скоринг «ценность − 3 × дистанция» (см. chooseHardAdventureTarget).
function chooseAdventureTarget(state, playerId, bfs, difficulty = AI_DEFAULT_DIFFICULTY) {
  const key = normalizeDifficulty(difficulty);
  if (key === AI_DIFFICULTIES.HARD) {
    return chooseHardAdventureTarget(state, playerId, bfs);
  }
  for (const group of collectTargets(state, playerId, key)) {
    let best = null;
    for (const target of group) {
      const reach = targetReach(state, bfs, target.x, target.y);
      if (!Number.isFinite(reach.distance)) continue;
      if (
        !best ||
        reach.distance < best.distance ||
        (reach.distance === best.distance && target.index < best.index)
      ) {
        best = {
          x: target.x,
          y: target.y,
          index: target.index,
          distance: reach.distance,
          entryIndex: reach.entryIndex,
        };
      }
    }
    if (best) return best;
  }
  return null;
}

// Бюджет одного перехода: min(MOVE_RANGE, остаток movePoints); для старых снапшотов
// без hero.movePoints — максимум героя (с учётом Сапог скороходов), как в engine.applyMoveHero.
// Даже с 10 очками хода один переход по-прежнему не длиннее MOVE_RANGE = 5.
function adventureMoveBudget(player) {
  const hero = player && player.hero;
  if (!hero) return 0;
  const remaining = Number.isInteger(hero.movePoints)
    ? Math.max(0, hero.movePoints)
    : heroMaxMovePoints(hero);
  return Math.min(MOVE_RANGE, remaining);
}

// Тайл назначения: шаг по кратчайшему пути (родители BFS) на min(бюджет, дистанция) шагов.
// Если цель в пределах бюджета — назначение ровно на тайл цели (сундук, шахта, монстр,
// герой соперника). Для непроходимой цели последний шаг — с «входного» соседа на цель.
function pathDestination(state, bfs, target, budget) {
  const targetIndex = tileIndexOf(state, target.x, target.y);
  const entryIndex = target.entryIndex;
  const walkSteps = bfs.dist.get(entryIndex);
  if (walkSteps === undefined) return null;

  const isFinalTarget = entryIndex === targetIndex;
  const totalSteps = walkSteps + (isFinalTarget ? 0 : 1);
  const steps = Math.min(budget, totalSteps);

  let index;
  if (steps >= totalSteps) {
    index = targetIndex;
  } else {
    index = entryIndex;
    for (let back = walkSteps - steps; back > 0; back--) {
      index = bfs.parent.get(index);
      if (index === undefined) return null;
    }
  }

  return { x: index % state.map.width, y: Math.floor(index / state.map.width) };
}

// T1: приз сундука по профилю. easy — прежнее правило I2 (золото < 200 → 'gold', иначе 'level').
// normal/hard: 'level' (опыт), пока уровень героя < 3 и золота хватает хотя бы на минимальный
// найм (RECRUIT_PIKEMAN_COST); иначе — прежнее правило.
function pickChestReward(player, difficulty = AI_DEFAULT_DIFFICULTY) {
  const key = normalizeDifficulty(difficulty);
  if (key !== AI_DIFFICULTIES.EASY) {
    const hero = player && player.hero ? player.hero : null;
    const level = hero && Number.isInteger(hero.level) && hero.level >= 1 ? hero.level : 1;
    const gold = player && Number.isFinite(player.gold) ? player.gold : 0;
    if (level < AI_NORMAL_CHEST_HERO_LEVEL_LIMIT && gold >= AI_NORMAL_CHEST_GOLD_MIN) {
      return 'level';
    }
  }
  return player.gold < AI_CHEST_GOLD_THRESHOLD ? 'gold' : 'level';
}

// T1: навык при level_up по профилю (строго из options, предложенных движком):
// easy — первый вариант; normal — offense → logistics; hard — offense → logistics → wisdom →
// leadership; если ни один приоритетный навык не предложен — первый вариант.
function pickSkillForDifficulty(options, difficulty = AI_DEFAULT_DIFFICULTY) {
  const list = Array.isArray(options) ? options : [];
  if (list.length === 0) return null;
  const key = normalizeDifficulty(difficulty);
  const order = AI_SKILL_PRIORITY[key];
  if (Array.isArray(order)) {
    for (const skill of order) {
      if (list.includes(skill)) return skill;
    }
  }
  return list[0];
}

/**
 * Ступень I2: следующее действие бота на карте приключений (чистая функция).
 * Приоритеты:
 *   1) невыбранный приз сундука: 'gold' при золоте < AI_CHEST_GOLD_THRESHOLD (200), иначе 'level';
 *   2) build_barracks, если казармы нет и хватает золота;
 *   2b) M3: build_mage_guild, если казарма есть, гильдии нет, в армии >= 2 живых стека,
 *      золота >= MAGE_GUILD_COST и это первое действие хода бота (options.allowMageGuild !== false):
 *      гильдия — стратегическое решение в начале хода, а не спонтанная трата золота из сундука
 *      посреди хода; так ход со старта (казарма -> найм -> сундук -> найм) сохраняет прежний
 *      порядок из test/ai_adventure.test.js и test/ai_room.test.js;
 *   3) найм по AI_RECRUIT_ORDER [cavalry, mage, archer, pikeman] (жадно, пока хватает золота);
 *   4) BFS-движение к ближайшей цели строго по классу:
 *      chest -> ничья/чужая mine -> слабый monster (2 × monsterPower <= armyPower) ->
 *      герой соперника, с бюджетом min(MOVE_RANGE, остаток movePoints);
 *   5) end_turn (целей нет или очков движения не осталось).
 * Входной state не мутируется; возвращает объект действия для engine.applyAction.
 *
 * @param {object} state - GameState
 * @param {string} [playerId] - сторона бота ('p2')
 * @param {{ allowMageGuild?: boolean, difficulty?: 'easy' | 'normal' | 'hard' }} [options] -
 *   allowMageGuild: false запрещает постройку гильдии в этом вызове (runAiAdventureTurn передаёт
 *   его после первого действия хода); difficulty (T1) — профиль сложности, по умолчанию 'easy'
 * @returns {object} действие карты
 */
function chooseAiAdventureAction(state, playerId = AI_PLAYER_ID, options = {}) {
  if (!state || state.phase !== 'adventure' || !Array.isArray(state.players)) {
    return { type: 'end_turn' };
  }

  const player = state.players.find((p) => p.id === playerId);
  if (!player || !player.hero) {
    return { type: 'end_turn' };
  }

  const difficulty = normalizeDifficulty(options && options.difficulty);

  // 1) Приз открытого сундука или выбор навыка при повышении уровня.
  if (state.pendingReward) {
    if (state.pendingReward.playerId === playerId) {
      // S1/T1: бот берёт навык из options по приоритету профиля (easy — первый вариант).
      if (state.pendingReward.type === 'level_up') {
        const skill = pickSkillForDifficulty(state.pendingReward.options, difficulty);
        if (skill) return { type: 'choose_skill', skill };
        return { type: 'end_turn' };
      }
      return { type: 'choose_chest_reward', reward: pickChestReward(player, difficulty) };
    }
    // Чужой приз: легального действия у бота нет (движок отклонит прочие причиной reward_pending).
    return { type: 'end_turn' };
  }

  // 2) Казарма.
  if (!player.hasBarracks && player.gold >= BARRACKS_COST) {
    return { type: 'build_barracks' };
  }

  // 2b) M3: Гильдия магов — после казармы, когда в армии уже минимум 2 живых стека
  // (сначала бот нанимает войско), и золота хватает на постройку. Только в начале хода
  // (первое действие): иначе золото из сундука посреди хода уходило бы на гильдию вместо
  // найма и ломало прежнюю последовательность ходов бота.
  const livingStacks = Array.isArray(player.hero.army)
    ? player.hero.army.filter((s) => s && s.count > 0).length
    : 0;
  const allowMageGuild = !options || options.allowMageGuild !== false;
  if (
    allowMageGuild &&
    player.hasBarracks &&
    player.hasMageGuild !== true &&
    livingStacks >= AI_MAGE_GUILD_MIN_STACKS &&
    player.gold >= MAGE_GUILD_COST
  ) {
    return { type: 'build_mage_guild' };
  }

  // 3) Найм войск по приоритету cavalry -> mage -> archer -> pikeman.
  if (player.hasBarracks) {
    for (const type of AI_RECRUIT_ORDER) {
      if (player.gold >= AI_RECRUIT_COSTS[type]) {
        return { type: AI_RECRUIT_ACTIONS[type] };
      }
    }
  }

  // 4) Движение к ближайшей цели.
  const budget = adventureMoveBudget(player);
  if (budget <= 0) {
    return { type: 'end_turn' };
  }

  const otherPlayer = state.players.find((p) => p.id !== playerId);
  const otherHeroPos = otherPlayer && otherPlayer.hero ? otherPlayer.hero.pos : null;
  const start = player.hero.pos;
  const bfs = bfsFrom(state, start, otherHeroPos);
  const target = chooseAdventureTarget(state, playerId, bfs, difficulty);
  if (!target) {
    return { type: 'end_turn' };
  }

  const destination = pathDestination(state, bfs, target, budget);
  if (!destination) {
    return { type: 'end_turn' };
  }

  return { type: 'move_hero', to: { x: destination.x, y: destination.y } };
}

/**
 * Ступень I2: боевая фаза бота на уровне BattleState (чистая функция).
 * Прокручивает ходы юнитов бота (runAiBattleTurn) и нейтральных стеков (autoPlayNeutral),
 * пока ход не перейдёт к юниту человека или бой не завершится.
 * Возвращает { ok, battle, actions, ended? } — ended только при завершённом бое.
 *
 * @param {object} battle - BattleState
 * @param {string} [playerId] - сторона бота ('p2')
 * @param {{ difficulty?: 'easy' | 'normal' | 'hard' }} [options] - T1: профиль сложности
 * @returns {{ ok: boolean, battle?: object, actions?: object[], ended?: string, reason?: string }}
 */
function runAiBattlePhase(battle, playerId = AI_PLAYER_ID, options = {}) {
  if (!battle) {
    return { ok: true, battle, actions: [] };
  }

  let current = normalizeBattle(battle);
  const actions = [];

  for (let iteration = 0; iteration < MAX_AI_STEPS; iteration++) {
    if (!current || !Array.isArray(current.units)) {
      return { ok: true, battle: current, actions };
    }

    const cur = current.units.find((u) => u.id === current.currentUnitId);
    if (!cur) {
      return { ok: true, battle: current, actions };
    }

    if (cur.owner === playerId) {
      const res = runAiBattleTurn(current, playerId, options);
      if (!res.ok) {
        return { ok: false, reason: res.reason };
      }
      actions.push(...res.actions);
      current = res.battle;
      if (res.ended) {
        return { ok: true, battle: current, actions, ended: res.ended };
      }
      continue;
    }

    if (cur.owner === 'neutral') {
      const auto = autoPlayNeutral(current);
      if (!auto.ok) {
        return { ok: false, reason: auto.reason };
      }
      actions.push(...auto.actions);
      current = auto.battle;
      if (auto.ended) {
        return { ok: true, battle: current, actions, ended: auto.ended };
      }
      continue;
    }

    // Ход юнита человека — боевая фаза бота завершена.
    return { ok: true, battle: current, actions };
  }

  return { ok: false, reason: 'auto_play_loop' };
}

/**
 * Ступень I2: ход бота на карте приключений целиком (чистая функция).
 * Повторяет chooseAiAdventureAction + engine.applyAction, пока не применит end_turn,
 * не начнётся бой (phase !== 'adventure') или не сменится фаза (gameOver).
 * Возвращает { ok, state, actions } — actions в порядке исполнения (включая end_turn).
 * Входной state не мутируется: applyAction возвращает копии.
 *
 * @param {object} state - GameState
 * @param {string} [playerId] - сторона бота ('p2')
 * @param {{ battleRules?: 'base' | 'm1', difficulty?: 'easy' | 'normal' | 'hard' }} [options] -
 *   M1: профиль создаваемых боёв; T1: difficulty — профиль сложности (по умолчанию 'easy')
 * @returns {{ ok: boolean, state?: object, actions?: object[], reason?: string }}
 */
function runAiAdventureTurn(state, playerId = AI_PLAYER_ID, options = {}) {
  if (!state || state.phase !== 'adventure' || state.currentPlayerId !== playerId) {
    return { ok: true, state, actions: [] };
  }

  const difficulty = normalizeDifficulty(options && options.difficulty);
  let current = state;
  const actions = [];

  for (let iteration = 0; iteration < MAX_AI_STEPS; iteration++) {
    // M3: гильдию бот строит только первым действием хода (см. chooseAiAdventureAction).
    const action = chooseAiAdventureAction(current, playerId, {
      allowMageGuild: actions.length === 0,
      difficulty,
    });
    const result = applyAction(current, playerId, action, options);

    if (!result.ok) {
      return { ok: false, reason: result.reason };
    }

    actions.push(action);
    current = result.state;

    if (action.type === 'end_turn') {
      return { ok: true, state: current, actions };
    }

    // Старт боя (монстр/герой соперника) или мгновенный gameOver — ход карты прерывается
    // без end_turn (дальше боевая фаза runAiBattlePhase / оркестрация сервера).
    if (current.phase !== 'adventure') {
      return { ok: true, state: current, actions };
    }
  }

  return { ok: false, reason: 'auto_play_loop' };
}

module.exports = {
  AI_PLAYER_ID,
  AI_DEFEND_DISTANCE,
  MAX_AI_STEPS,
  chooseAiAction,
  runAiBattleTurn,
  // ступень I2: стратегический ИИ на карте приключений
  AI_CHEST_GOLD_THRESHOLD,
  AI_RECRUIT_ORDER,
  AI_MAGE_GUILD_MIN_STACKS,
  unitPower,
  stackPower,
  armyPower,
  monsterPower,
  chooseAiAdventureAction,
  runAiBattlePhase,
  runAiAdventureTurn,
  // ступень T1: три уровня сложности ИИ (easy / normal / hard)
  AI_DIFFICULTIES,
  AI_DEFAULT_DIFFICULTY,
  normalizeDifficulty,
  AI_MONSTER_AGGRESSION,
  AI_NORMAL_CHEST_HERO_LEVEL_LIMIT,
  AI_NORMAL_CHEST_GOLD_MIN,
  AI_SKILL_PRIORITY,
  AI_RANGED_TYPES,
  AI_HARD_SPELL_MIN_MANA,
  AI_HARD_MAX_RETREATS,
  AI_HARD_TARGET_VALUES,
  AI_HARD_DISTANCE_WEIGHT,
  pickChestReward,
  pickSkillForDifficulty,
};
