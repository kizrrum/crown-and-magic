// Ступень E (E3): чистые функции планирования анимации боя (diff двух BattleState).
// Ступень E (E5): в diff добавлено лечение (heals) — count вырос после заклинания heal.
// Модуль без DOM и без Math.random: импортируется в браузере (ES-модуль, client.js)
// и в Node (автотесты test/final_blow.test.js через require(esm)).
// Координаты — в клетках боя; в пиксели переводятся через BATTLE_CELL_SIZE.

export const BATTLE_CELL_SIZE = 64; // клетка боя (canvas 512x384 = 8x6 клеток по 64px)
export const DEFAULT_UNIT_RANGE = 1; // фолбэк дальности атаки для боёв из старых снапшотов
export const BATTLE_MOVE_ANIM_MS = 200; // плавное перемещение юнита в бою
export const ATTACK_ANIM_MS = 300; // выпад 50 + 100 мс и «-N» 300 мс (ближний бой)
export const RANGED_ANIM_MS = 340; // выстрел: полёт стрелы + урон
export const SPELL_ANIM_MS = 380; // заклинание: полёт файрбола/молнии + урон
export const HEAL_ANIM_MS = 360; // ступень E5: лечение — зелёные искры и «+N» над своим стеком
export const HASTE_ANIM_MS = 360; // M3: ускорение — золотое кольцо, искры и подпись над стеком
export const PROC_ANIM_MS = 320; // M1: «Удача! ×1.5» / «Боевой дух!» — вписаны в бюджет финального удара
// Бюджет финального удара (ступень E): анимация финального удара + последующий
// animation_complete должны укладываться в 400 мс, чтобы не тормозить animationLock
// (страховочный таймаут на сервере — 3000 мс).
export const FINAL_BLOW_BUDGET_MS = 400;
// Ступень G2: классическая тактика боя — только UI-подсказки (правила живут на сервере
// в server/battle.js: DEFEND_BONUS, effectiveRange, isBlockedInMelee).
export const DEFEND_BONUS = 2; // «Оборона»: +2 к защите до начала следующего хода отряда
export const MELEE_RANGE = 1; // ближний бой — манхэттен 1
// H1: типы с дальним боем без штрафа вплотную (маг) — синхронно с server/battle.js.
export const NO_MELEE_PENALTY_TYPES = Object.freeze(['mage']);

// H1: маг не блокируется в ближнем бою и бьёт вплотную в полную силу.
export function hasNoMeleePenalty(unit) {
  if (!unit) return false;
  if (unit.noMeleePenalty === true) return true;
  return NO_MELEE_PENALTY_TYPES.includes(unit.type);
}

export function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

// Ступень G2: стрелок (range > 1) заблокирован в ближнем бою, если рядом (манхэттен 1)
// стоит живой враг — он не может стрелять на дистанцию и бьёт только вплотную вполсилы.
export function isBlockedInMelee(unit, units) {
  if (!unit || !unit.pos) return false;
  const range = Number.isInteger(unit.range) ? unit.range : DEFAULT_UNIT_RANGE;
  if (range <= MELEE_RANGE) return false;
  // H1: маг (дальний бой без штрафа вплотную) не блокируется
  if (hasNoMeleePenalty(unit)) return false;
  const list = Array.isArray(units) ? units : [];
  return list.some(
    (u) => u && u.owner !== unit.owner && manhattan(u.pos, unit.pos) === MELEE_RANGE
  );
}

// Ступень G2: действующая дальность атаки для подсказок (у заблокированного стрелка — 1).
export function effectiveAttackRange(unit, units) {
  const range = unit && Number.isInteger(unit.range) ? unit.range : DEFAULT_UNIT_RANGE;
  return isBlockedInMelee(unit, units) ? MELEE_RANGE : range;
}

// Ближайший враг цели в радиусе 1 (для выпада в ближнем бою); может не найтись (стрелок/каст).
export function findAttacker(nextBattle, hit) {
  const enemies = (nextBattle.units || []).filter((u) => u.owner !== hit.targetOwner);
  let best = null;
  let bestDist = Infinity;
  for (const unit of enemies) {
    const dist = manhattan(unit.pos, hit.pos);
    if (dist <= 1 && dist < bestDist) {
      best = unit;
      bestDist = dist;
    }
  }
  return best;
}

// Направление выпада: по оси с наибольшим смещением (только -1/0/+1).
export function directionTo(from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) >= Math.abs(dy)) return { x: Math.sign(dx), y: 0 };
  return { x: 0, y: Math.sign(dy) };
}

/**
 * Diff двух BattleState: перемещения юнитов, попадания (урон или гибель стека),
 * лечение (ступень E5: count вырос) и ускорение (M3: moveRange/initiative выросли).
 * Чистая функция: входные объекты только читаются.
 *
 * @param {object} prevBattle
 * @param {object} nextBattle
 * @returns {{ moves: Array<object>, hits: Array<object>, heals: Array<object>, hastes: Array<object> }}
 */
export function diffBattle(prevBattle, nextBattle) {
  const diff = { moves: [], hits: [], heals: [], hastes: [] };
  if (!prevBattle || !nextBattle) return diff;

  const nextById = new Map((nextBattle.units || []).map((u) => [u.id, u]));
  const prevUnits = prevBattle.units || [];

  // перемещения юнитов
  for (const oldUnit of prevUnits) {
    const newUnit = nextById.get(oldUnit.id);
    if (!newUnit) continue;
    if (newUnit.pos.x !== oldUnit.pos.x || newUnit.pos.y !== oldUnit.pos.y) {
      diff.moves.push({
        unitId: oldUnit.id,
        from: { x: oldUnit.pos.x, y: oldUnit.pos.y },
        to: { x: newUnit.pos.x, y: newUnit.pos.y },
      });
    }
  }

  // урон: count уменьшился или цель исчезла
  for (const oldUnit of prevUnits) {
    const newUnit = nextById.get(oldUnit.id);
    let hit = null;
    if (!newUnit) {
      hit = {
        targetId: oldUnit.id,
        targetOwner: oldUnit.owner,
        pos: { x: oldUnit.pos.x, y: oldUnit.pos.y },
        delta: oldUnit.count,
        gone: true,
      };
    } else if (newUnit.count < oldUnit.count) {
      hit = {
        targetId: oldUnit.id,
        targetOwner: oldUnit.owner,
        pos: { x: newUnit.pos.x, y: newUnit.pos.y },
        delta: oldUnit.count - newUnit.count,
        gone: false,
      };
    }
    if (!hit) continue;

    const attacker = findAttacker(nextBattle, hit);
    if (attacker) {
      hit.attackerId = attacker.id;
      hit.dir = directionTo(attacker.pos, hit.pos);
    }
    diff.hits.push(hit);
  }

  // Ступень E5: лечение — count вырос (заклинание heal, потолок initialCount — на сервере)
  for (const oldUnit of prevUnits) {
    const newUnit = nextById.get(oldUnit.id);
    if (!newUnit) continue;
    if (newUnit.count > oldUnit.count) {
      diff.heals.push({
        unitId: oldUnit.id,
        owner: oldUnit.owner,
        pos: { x: newUnit.pos.x, y: newUnit.pos.y },
        delta: newUnit.count - oldUnit.count,
      });
    }
  }

  // M3: ускорение — выросли скорость и/или инициатива (остальные баффы статы не меняют)
  for (const oldUnit of prevUnits) {
    const newUnit = nextById.get(oldUnit.id);
    if (!newUnit) continue;
    const oldMove = Number.isInteger(oldUnit.moveRange) ? oldUnit.moveRange : 0;
    const newMove = Number.isInteger(newUnit.moveRange) ? newUnit.moveRange : 0;
    const oldInit = Number.isInteger(oldUnit.initiative) ? oldUnit.initiative : 0;
    const newInit = Number.isInteger(newUnit.initiative) ? newUnit.initiative : 0;
    if (newMove > oldMove || newInit > oldInit) {
      diff.hastes.push({
        unitId: oldUnit.id,
        owner: oldUnit.owner,
        pos: { x: newUnit.pos.x, y: newUnit.pos.y },
        moveDelta: newMove - oldMove,
        initiativeDelta: newInit - oldInit,
      });
    }
  }

  return diff;
}

/**
 * План анимации перехода боя: diff + метаданные попаданий (кто и чем ударил) + снаряды.
 * Используется и для battle_update, и для финального удара (finalBattle в state_update/game_over).
 *
 * @param {object} prevBattle - BattleState до действия
 * @param {object} nextBattle - BattleState после действия
 * @param {Array<object>} actions - действия (игрок + авто-нейтралы)
 * @returns {{
 *   diff: { moves: Array<object>, hits: Array<object>, heals: Array<object>, hastes: Array<object> },
 *   hitMeta: Map<string, { actorId: string, kind: 'melee'|'ranged'|'spell'|'lightning' }>,
 *   healMeta: Map<string, { actorId: string, kind: 'heal' }>,
 *   projectiles: Array<{ fromX: number, fromY: number, toX: number, toY: number, kind: 'arrow'|'spell'|'lightning' }>,
 *   hasHits: boolean,
 *   hasMoves: boolean,
 *   hasHeals: boolean,
 *   hasHastes: boolean,
 *   hasRangedFx: boolean,
 *   hasRetaliation: boolean,
 *   procs: Array<{ unitId: string, owner: string, pos: {x:number,y:number}, kind: 'luck'|'morale' }>,
 *   hasProcs: boolean,
 * }}
 */
export function planBattleTransition(prevBattle, nextBattle, actions) {
  const diff = diffBattle(prevBattle, nextBattle);
  const actionList = Array.isArray(actions) ? actions : [];
  const prevById = new Map(((prevBattle && prevBattle.units) || []).map((u) => [u.id, u]));
  const nextById = new Map(((nextBattle && nextBattle.units) || []).map((u) => [u.id, u]));

  // hit.targetId -> { actorId, kind }: обычная атака (выпад), выстрел стрелка или заклинание
  const hitMeta = new Map();
  for (const hit of diff.hits) {
    const action = actionList.find(
      (a) => a && a.targetId === hit.targetId && (a.type === 'attack' || a.type === 'spell')
    );
    if (!action) continue;
    let kind = 'melee';
    if (action.type === 'spell') {
      // M3: «Молния» рисуется синей ломаной, «Огненный шар» — прежним файрболом
      kind = action.spell === 'lightning' ? 'lightning' : 'spell';
    } else {
      const actor = prevById.get(action.unitId) || nextById.get(action.unitId);
      const range = actor && Number.isInteger(actor.range) ? actor.range : DEFAULT_UNIT_RANGE;
      if (range > 1) kind = 'ranged';
    }
    hitMeta.set(hit.targetId, { actorId: action.unitId, kind });
  }

  // Снаряды (стрелы/файрболы) летят от стрелка/кастера к цели в первой половине анимации.
  const projectiles = [];
  let hasRangedFx = false;
  for (const hit of diff.hits) {
    const meta = hitMeta.get(hit.targetId);
    if (!meta || meta.kind === 'melee') continue;
    const actor = nextById.get(meta.actorId) || prevById.get(meta.actorId);
    if (!actor) continue;
    hasRangedFx = true;
    projectiles.push({
      fromX: (actor.pos.x + 0.5) * BATTLE_CELL_SIZE,
      fromY: (actor.pos.y + 0.5) * BATTLE_CELL_SIZE,
      toX: (hit.pos.x + 0.5) * BATTLE_CELL_SIZE,
      toY: (hit.pos.y + 0.5) * BATTLE_CELL_SIZE,
      kind: meta.kind === 'lightning' ? 'lightning' : meta.kind === 'spell' ? 'spell' : 'arrow',
    });
  }

  // Ступень E5: кто лечил (заклинание heal на своего юнита) — для звука и подписи
  const healMeta = new Map();
  for (const heal of diff.heals) {
    const action = actionList.find(
      (a) => a && a.type === 'spell' && a.targetId === heal.unitId
    );
    if (action) healMeta.set(heal.unitId, { actorId: action.unitId, kind: 'heal' });
  }

  // Ступень G2: ответный удар — попадание, для которого в actions нет своего действия
  // (никто не выбирал эту цель), нанесённое соседним врагом. Клиент играет его второй
  // половиной перехода, чтобы выпад инициатора и ответный удар не сливались в один кадр.
  let hasRetaliation = false;
  for (const hit of diff.hits) {
    if (hitMeta.has(hit.targetId)) continue;
    if (!hit.attackerId) continue;
    hit.retaliation = true;
    hasRetaliation = true;
  }

  // M1: серверные флаги проки. Клиент не бросает кубики — только показывает события.
  const procs = [];
  for (const action of actionList) {
    if (!action || typeof action !== 'object') continue;
    const luck = action.luck === true;
    const morale = action.morale === true;
    if (!luck && !morale) continue;
    const actor = nextById.get(action.unitId) || prevById.get(action.unitId);
    if (!actor) continue;
    const pos = { x: actor.pos.x, y: actor.pos.y };
    if (luck) procs.push({ unitId: actor.id, owner: actor.owner, pos, kind: 'luck' });
    if (morale) procs.push({ unitId: actor.id, owner: actor.owner, pos, kind: 'morale' });
  }

  return {
    diff,
    hitMeta,
    healMeta,
    projectiles,
    procs,
    hasHits: diff.hits.length > 0,
    hasMoves: diff.moves.length > 0,
    hasHeals: diff.heals.length > 0,
    hasHastes: diff.hastes.length > 0,
    hasRangedFx,
    hasRetaliation,
    hasProcs: procs.length > 0,
  };
}

// Длительность анимации перехода боя (мс): ближний бой / выстрел / заклинание / лечение /
// только ход. Лечение может идти в одном переходе с чужим ударом (игрок лечится, нейтрал
// стреляет) — тогда берётся максимум из двух длительностей.
// Для финального удара обязана быть ≤ FINAL_BLOW_BUDGET_MS (это проверяют автотесты).
export function battleTransitionDurationMs(plan) {
  if (!plan) return BATTLE_MOVE_ANIM_MS;

  let duration;
  if (!plan.hasHits) {
    duration = plan.hasHeals ? HEAL_ANIM_MS : plan.hasHastes ? HASTE_ANIM_MS : BATTLE_MOVE_ANIM_MS;
  } else if (plan.hasRangedFx) {
    const hasCast = plan.projectiles.some((p) => p.kind === 'spell' || p.kind === 'lightning');
    duration = hasCast ? SPELL_ANIM_MS : RANGED_ANIM_MS;
  } else {
    duration = ATTACK_ANIM_MS;
  }
  if (plan.hasHeals) duration = Math.max(duration, HEAL_ANIM_MS);
  if (plan.hasHastes) duration = Math.max(duration, HASTE_ANIM_MS);
  if (plan.hasProcs) duration = Math.max(duration, PROC_ANIM_MS);
  return duration;
}

