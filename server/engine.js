// Чистая логика игры: только plain objects, без Socket.IO, без I/O, без классов.
// createInitialState(roomId), applyAction(state, playerId, action) — end_turn, move_hero,
// build_barracks, recruit_pikeman, recruit_archer (ступень D); заход на монстра или на героя
// соперника стартует бой; finishBattle(state, battle, result) — завершение боя и победа в партии.
// Ступень D: PvP-бой по move_hero на тайл героя соперника, нейтралы-стрелки и авто-ход
// нейтралов в начале боя, победа в партии — только гибель героя.
// Ступень E5: мана героя живёт на карте (hero.mana) — бой стартует с неё (createBattle),
// остаток возвращается после боя (finishBattle), а end_turn восстанавливает +2 (не выше START_MANA).
// Шаг G1.1: очки перемещения героя (hero.movePoints, MAX_MOVE_POINTS = 8 на ход; MOVE_RANGE = 5
// на один переход) списываются за дистанцию любого успешного move_hero и сбрасываются в end_turn.
// Шаг G1.2: цвета игроков (players[].color: blue | red | green | gold) и действие choose_color
// с проверкой занятости цвета соперником; старые снапшоты без color трактуются как blue/red.
// Шаг H2: сундуки сокровищ (object 'chest') — при наезде героя сундук открывается и ждёт выбора
// приза (state.pendingReward, действие choose_chest_reward: 'gold' +300 золота | 'level' +1 уровень
// героя). Пока приз не выбран, прочие действия отклоняются причиной reward_pending.
// Уровень героя (hero.level, старт 1) даёт +1 к атаке и +1 к защите его юнитов в бою (server/battle.js).
// Шаг H3: большая карта 24×18 (432 тайла), симметричные старты (1,1)/(22,16) и города (1,0)/(22,17),
// дополнительные шахты, сундуки и смешанные отряды (включая кавалерию и магов H1).
// Ступень P1: случайная симметричная карта 24×18 по seed (server/map_gen.js);
// без options.mapSeed (или при неудаче генератора) — прежняя фиксированная карта.

const battleLogic = require('./battle');
const skillsLogic = require('./skills');
const mapGen = require('./map_gen');

const MAP_WIDTH = 24;
const MAP_HEIGHT = 18;

const P1_START = { x: 1, y: 1 };
const P2_START = { x: 22, y: 16 };
const P1_TOWN = { x: 1, y: 0 };
const P2_TOWN = { x: 22, y: 17 };
const START_GOLD = 500;
const START_PIKEMEN = 10;
const START_HP = 100;
const MINE_INCOME = 100; // gold за каждую захваченную шахту в начале хода игрока
const MOVE_RANGE = 5;    // максимальное расстояние одного хода героя по манхэттену
const MAX_MOVE_POINTS = 8; // запас очков перемещения героя на один ход (восстанавливается в end_turn)
const BARRACKS_COST = 200;         // стоимость постройки казармы (build_barracks)
const MAGE_GUILD_COST = 250;       // M3: стоимость Гильдии магов (build_mage_guild)
const RECRUIT_PIKEMAN_COST = 50;   // стоимость найма одного пикинёра (recruit_pikeman)
const RECRUIT_ARCHER_COST = 100;   // ступень D: стоимость найма одного стрелка (recruit_archer)
const RECRUIT_CAVALRY_COST = 150;  // H1: стоимость найма одного кавалериста (recruit_cavalry)
const RECRUIT_MAGE_COST = 200;     // H1: стоимость найма одного мага (recruit_mage)
const START_MANA = battleLogic.START_MANA; // ступень E5: максимум маны героя (9)
const MANA_REGEN = 2;              // ступень E5: +2 маны герою за завершение хода (end_turn)
// Шаг G1.2: палитра цветов игроков и значения по умолчанию (для старых снапшотов без color).
const PLAYER_COLORS = ['blue', 'red', 'green', 'gold'];
const DEFAULT_PLAYER_COLORS = { p1: 'blue', p2: 'red' };
// H2: сундуки сокровищ и уровень героя.
const START_HERO_LEVEL = 1;       // стартовый уровень героя (hero.level)
const CHEST_GOLD_REWARD = 300;    // награда сундука золотом (choose_chest_reward reward: 'gold')
const CHEST_LEVEL_REWARD = 1;     // награда сундука опытом: +1 уровень героя (reward: 'level')
const CHEST_REWARD_OPTIONS = ['gold', 'level'];
// R1: система опыта героя (hero.xp — накопительный опыт, поле ленивое).
// Пороги уровней: 1 = 0, 2 = 100, 3 = 250, 4 = 450, 5 = 700, далее +300 за уровень.
const XP_THRESHOLDS = [0, 100, 250, 450, 700];
const XP_LEVEL_STEP = 300;
const CHEST_XP_REWARD = 100;      // choose_chest_reward 'level' даёт +100 XP
const BATTLE_XP_MIN = 15;         // минимальный опыт за победу в бою

// H3: большая карта 24×18 — всё зеркально относительно центра (x, y) → (23 - x, 17 - y).
// Непроходимые тайлы (terrain: forest), 4 зеркальные пары.
const FOREST_TILES = [
  { x: 3, y: 3 },
  { x: 20, y: 14 },
  { x: 7, y: 6 },
  { x: 16, y: 11 },
  { x: 4, y: 7 },
  { x: 19, y: 10 },
  { x: 10, y: 11 },
  { x: 13, y: 6 },
];

// Захватываемые шахты (object: mine) — 3 зеркальные пары.
const MINE_TILES = [
  { x: 3, y: 4 },   // рядом со стартом p1
  { x: 20, y: 13 }, // рядом со стартом p2
  { x: 8, y: 2 },   // дальняя шахта p1
  { x: 15, y: 15 }, // дальняя шахта p2
  { x: 12, y: 7 },  // центральная шахта (северо-запад)
  { x: 11, y: 10 }, // центральная шахта (юго-восток)
];

// H2/H3: сундуки сокровищ (object: chest) — 2 зеркальные пары.
const CHEST_TILES = [
  { x: 5, y: 5 },   // сундук на стороне p1
  { x: 18, y: 12 }, // зеркальный сундук на стороне p2
  { x: 10, y: 5 },  // центральный сундук (северо-запад)
  { x: 13, y: 12 }, // центральный сундук (юго-восток)
];

// Ступень M2: древние святилища (object: shrine) — 2 зеркальные пары на свободной траве.
// Каждое святилище герой может посетить один раз; награда выдаётся по фиксированному порядку.
const SHRINE_TILES = [
  { x: 6, y: 2 },
  { x: 17, y: 15 },
  { x: 4, y: 8 },
  { x: 19, y: 9 },
];

// Фиксированный порядок получения артефактов (без Math.random).
const ARTIFACT_IDS = ['blade', 'shield', 'boots', 'amulet'];
const ARTIFACT_BOOTS_BONUS = 2;

// Нейтральные монстры (object: monster), ступень D:
//   { x, y, type, count }  — одиночный монстр: type — тип юнита (goblin | archer);
//   { x, y, stacks: [...] } — смешанный отряд (ступень E6): несколько стеков на одном тайле.
const MONSTER_TILES = [
  { x: 4, y: 2, type: 'goblin', count: 3 },   // рядом со стартом p1
  { x: 19, y: 15, type: 'goblin', count: 3 }, // рядом со стартом p2
  { x: 7, y: 4, type: 'archer', count: 2 },   // центральный: стрелки (ступень D)
  { x: 16, y: 13, type: 'archer', count: 2 }, // зеркальный стрелок p2-стороны
  { x: 11, y: 9, type: 'goblin', count: 3 },  // одиночный гоблин у центра
  { x: 12, y: 8, type: 'goblin', count: 3 },  // зеркальный одиночный гоблин
  // ступень E6: сильные смешанные отряды в центре карты и на новых шахтах
  {
    x: 8,
    y: 3,
    stacks: [
      { type: 'goblin', count: 5 },
      { type: 'archer', count: 2 },
    ],
  }, // охрана шахты (8,2): гоблины + стрелки
  {
    x: 15,
    y: 14,
    stacks: [
      { type: 'goblin', count: 5 },
      { type: 'archer', count: 2 },
    ],
  }, // охрана шахты (15,15)
  {
    x: 8,
    y: 5,
    stacks: [
      { type: 'goblin', count: 3 },
      { type: 'goblin', count: 3 },
      { type: 'archer', count: 2 },
    ],
  }, // стража центрального прохода: два отряда гоблинов + стрелки
  {
    x: 15,
    y: 12,
    stacks: [
      { type: 'goblin', count: 3 },
      { type: 'goblin', count: 3 },
      { type: 'archer', count: 2 },
    ],
  }, // стража прохода p2-стороны (зеркало (8,5))
  // H3: новые смешанные отряды с юнитами H1 (кавалерия + маг), зеркальная пара
  {
    x: 17,
    y: 8,
    stacks: [
      { type: 'goblin', count: 4 },
      { type: 'cavalry', count: 2 },
      { type: 'mage', count: 1 },
    ],
  },
  {
    x: 6,
    y: 9,
    stacks: [
      { type: 'goblin', count: 4 },
      { type: 'cavalry', count: 2 },
      { type: 'mage', count: 1 },
    ],
  },
];

// Ступень M2: нормализация артефактов героя. Старые снапшоты без полей возвращают пустой список.
function heroArtifactsOf(hero) {
  const raw = hero && Array.isArray(hero.artifacts) ? hero.artifacts : [];
  return ARTIFACT_IDS.filter((id) => raw.includes(id));
}

function heroHasArtifact(hero, artifactId) {
  return heroArtifactsOf(hero).includes(artifactId);
}

// Сапоги скороходы повышают максимум очков хода только этому герою (8 → 10).
// S1: Логистика добавляет +1 к максимуму за каждую ступень.
function heroMaxMovePoints(hero) {
  return (
    MAX_MOVE_POINTS +
    (heroHasArtifact(hero, 'boots') ? ARTIFACT_BOOTS_BONUS : 0) +
    skillsLogic.heroLogisticsBonus(hero)
  );
}

// S1: максимум маны героя — 9 + 3 за каждую ступень Мудрости.
function heroMaxMana(hero) {
  return START_MANA + skillsLogic.heroWisdomManaBonus(hero);
}

function heroHasVisitedShrine(hero, tileIndex) {
  return Boolean(
    hero && Array.isArray(hero.visitedShrines) && hero.visitedShrines.includes(tileIndex)
  );
}

// R1: порог суммарного опыта для достижения уровня level (1 -> 0, 2 -> 100, ..., 5 -> 700,
// дальше +300 за каждый уровень).
function xpThresholdForLevel(level) {
  const lvl = Number.isInteger(level) && level >= 1 ? level : 1;
  if (lvl <= XP_THRESHOLDS.length) return XP_THRESHOLDS[lvl - 1];
  return XP_THRESHOLDS[XP_THRESHOLDS.length - 1] +
    (lvl - XP_THRESHOLDS.length) * XP_LEVEL_STEP;
}

// R1: уровень, соответствующий суммарному опыту xp (xp < 0/нечисло -> 1).
function levelForXp(xp) {
  const value = Number.isFinite(xp) ? Math.max(0, Math.floor(xp)) : 0;
  if (value >= XP_THRESHOLDS[XP_THRESHOLDS.length - 1]) {
    const topLevel = XP_THRESHOLDS.length;
    return topLevel + Math.floor((value - XP_THRESHOLDS[topLevel - 1]) / XP_LEVEL_STEP);
  }
  let level = 1;
  for (let i = 1; i < XP_THRESHOLDS.length; i++) {
    if (value >= XP_THRESHOLDS[i]) level = i + 1;
  }
  return level;
}

// R1: суммарный опыт героя. Для старых снапшотов без hero.xp — фолбэк (level - 1) * 100.
function heroXp(hero) {
  if (hero && Number.isInteger(hero.xp) && hero.xp >= 0) return hero.xp;
  const level =
    hero && Number.isInteger(hero.level) && hero.level >= 1 ? hero.level : START_HERO_LEVEL;
  return (level - 1) * 100;
}

// R1: уровень и прогресс героя до следующего порога:
// { level, xp, currentLevelXp, nextLevelXp, xpProgress (0..1), xpPercent }.
// hero.level — источник истины и не понижается (старые снапшоты и совместимость сундуков).
function heroLevelInfo(hero) {
  const explicitLevel =
    hero && Number.isInteger(hero.level) && hero.level >= 1 ? hero.level : START_HERO_LEVEL;
  const xp = heroXp(hero);
  const computedLevel = levelForXp(xp);
  const level = Math.max(explicitLevel, computedLevel);
  const currentLevelXp = xpThresholdForLevel(level);
  const nextLevelXp = xpThresholdForLevel(level + 1);
  const span = Math.max(1, nextLevelXp - currentLevelXp);
  const xpProgress = Math.min(1, Math.max(0, (xp - currentLevelXp) / span));
  return {
    level,
    xp,
    currentLevelXp,
    nextLevelXp,
    xpProgress,
    xpPercent: Math.round(xpProgress * 100),
  };
}

// R1: начислить герою игрока amount опыта (мутирует player.hero на клоне state).
// hero.xp/hero.level появляются лениво; уровень не понижается для старых снапшотов.
function awardHeroXp(player, amount) {
  if (!player || !player.hero) return null;
  const gained = Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
  if (gained <= 0) return null;
  const before = heroLevelInfo(player.hero);
  const xpAfter = before.xp + gained;
  const levelAfter = Math.max(before.level, levelForXp(xpAfter));
  player.hero.xp = xpAfter;
  player.hero.level = levelAfter;
  return {
    gained,
    xpBefore: before.xp,
    xpAfter,
    levelBefore: before.level,
    levelAfter,
  };
}

// S1: выбор навыка при повышении уровня. Формат pendingReward:
// { type: 'level_up', playerId, options: [skillA, skillB], remaining }.
function skillRemainingOf(reward) {
  return reward && Number.isInteger(reward.remaining) && reward.remaining >= 1
    ? reward.remaining
    : 1;
}

function makeLevelUpReward(player, remaining) {
  if (!player || !player.hero) return null;
  const options = skillsLogic.skillOptionsFor(player.hero);
  if (options.length === 0) return null;
  return {
    type: 'level_up',
    playerId: player.id,
    options,
    remaining: Math.max(1, Number.isInteger(remaining) ? remaining : 1),
  };
}

function deferredSkillUps(hero) {
  return hero && Number.isInteger(hero.pendingSkillUps) && hero.pendingSkillUps > 0
    ? hero.pendingSkillUps
    : 0;
}

// S1: выдать герою levels выборов навыка. Если слот pendingReward занят сундуком,
// выбор не затирает его, а откладывается в ленивом hero.pendingSkillUps.
function addLevelUpSkills(state, player, levels) {
  if (!state || !player || !player.hero) return;
  const count = Number.isInteger(levels) && levels > 0 ? levels : 0;
  if (count === 0) return;
  if (skillsLogic.skillOptionsFor(player.hero).length === 0) {
    delete player.hero.pendingSkillUps;
    return;
  }

  const owed = count + deferredSkillUps(player.hero);
  const existing = state.pendingReward;
  if (existing) {
    if (existing.type === 'level_up' && existing.playerId === player.id) {
      const remaining = skillRemainingOf(existing) + owed;
      const reward = makeLevelUpReward(player, remaining);
      delete player.hero.pendingSkillUps;
      state.pendingReward = reward;
    } else {
      player.hero.pendingSkillUps = owed;
    }
    return;
  }

  delete player.hero.pendingSkillUps;
  state.pendingReward = makeLevelUpReward(player, owed);
}

// S1: показать отложенный выбор навыка, когда слот pendingReward освободился.
function materializeDeferredSkillReward(state, player) {
  if (!state || state.pendingReward || !player || !player.hero) return;
  const owed = deferredSkillUps(player.hero);
  if (owed === 0) return;
  const reward = makeLevelUpReward(player, owed);
  delete player.hero.pendingSkillUps;
  if (reward) state.pendingReward = reward;
}

// S1: мягкий гейт для старых клиентов и тестов. Если игрок получил уровень,
// но вместо choose_skill прислал обычное действие, детерминированно берём первый
// доступный вариант за него (без отдельного actionSeq) и продолжаем действие.
function autoResolveLevelUpRewards(state, playerId) {
  const next = structuredClone(state);
  let guard = 0;

  while (
    next.pendingReward &&
    next.pendingReward.type === 'level_up' &&
    next.pendingReward.playerId === playerId &&
    guard < 100
  ) {
    guard += 1;
    const reward = next.pendingReward;
    const player = next.players.find((p) => p && p.id === reward.playerId);
    if (!player || !player.hero) {
      next.pendingReward = null;
      break;
    }
    const options = Array.isArray(reward.options) ? reward.options : [];
    const chosen = options[0];
    const raised = chosen ? skillsLogic.raiseHeroSkill(player.hero, chosen) : null;
    const remaining = raised === null ? 0 : skillRemainingOf(reward) - 1;
    if (remaining > 0) {
      const nextReward = makeLevelUpReward(player, remaining);
      next.pendingReward = nextReward;
      if (!nextReward) break;
    } else {
      next.pendingReward = null;
    }
  }

  const target = next.players.find((p) => p && p.id === playerId);
  if (target && target.hero) {
    let owed = deferredSkillUps(target.hero);
    while (owed > 0 && guard < 100) {
      guard += 1;
      const options = skillsLogic.skillOptionsFor(target.hero);
      if (options.length === 0) break;
      const raised = skillsLogic.raiseHeroSkill(target.hero, options[0]);
      if (raised === null) break;
      owed -= 1;
    }
    if (owed > 0) target.hero.pendingSkillUps = owed;
    else delete target.hero.pendingSkillUps;
  }

  return next;
}

// S1: явный выбор навыка (действие choose_skill).
function applyChooseSkill(state, skill) {
  const reward = state.pendingReward;
  if (
    !reward ||
    reward.type !== 'level_up' ||
    reward.playerId !== state.currentPlayerId
  ) {
    return { ok: false, reason: 'no_pending_reward' };
  }
  if (
    typeof skill !== 'string' ||
    !Array.isArray(reward.options) ||
    !reward.options.includes(skill) ||
    skillsLogic.heroSkillRank(
      (state.players.find((p) => p.id === state.currentPlayerId) || {}).hero,
      skill
    ) >= skillsLogic.SKILL_MAX_RANK
  ) {
    return { ok: false, reason: 'bad_action' };
  }

  const next = structuredClone(state);
  const player = next.players.find((p) => p.id === next.currentPlayerId);
  if (!player || !player.hero || skillsLogic.raiseHeroSkill(player.hero, skill) === null) {
    return { ok: false, reason: 'bad_action' };
  }

  const remaining = skillRemainingOf(reward) - 1;
  next.pendingReward = remaining > 0 ? makeLevelUpReward(player, remaining) : null;
  if (!next.pendingReward) materializeDeferredSkillReward(next, player);
  next.actionSeq += 1;

  return { ok: true, state: next };
}

// R1: опыт за победу в бою — суммарное HP побеждённой армии, минимум BATTLE_XP_MIN (15).
// Побеждённая сторона берётся из исходного state: для нейтралов — охрана тайла боя,
// для PvP — армия героя-соперника до syncArmy (finishBattle вызывает до синхронизации).
function battleXpReward(state, battle, winnerId) {
  if (!battle) return BATTLE_XP_MIN;
  const loserId = winnerId === battle.attackerId ? battle.defenderId : battle.attackerId;
  let stacks = [];
  if (loserId === 'neutral') {
    const index = battle.monsterTileIndex;
    const tile =
      state && state.map && Array.isArray(state.map.tiles) && Number.isInteger(index)
        ? state.map.tiles[index]
        : null;
    stacks = tile ? battleLogic.monsterStacks(tile.monster) : [];
  } else {
    const loser =
      state && Array.isArray(state.players)
        ? state.players.find((p) => p && p.id === loserId)
        : null;
    stacks = loser && loser.hero && Array.isArray(loser.hero.army) ? loser.hero.army : [];
  }
  return Math.max(BATTLE_XP_MIN, battleLogic.stacksTotalHp(stacks));
}

/**
 * Начальное состояние игры для комнаты.
 * Возвращает новый plain-объект ровно по схеме GameState.
 * socketId здесь пустые: реальные socket.id проставляет rooms.js при старте игры.
 *
 * Ступень P1: options.mapSeed (целое) — случайная симметричная карта 24×18 из
 * server/map_gen.js; без seed или при неудаче генератора (20 попыток не дали
 * связной раскладки) — стандартная фиксированная карта, как раньше.
 *
 * @param {string} roomId
 * @param {{ mapSeed?: number }} [options]
 * @returns {object} GameState
 */
function createInitialState(roomId, options = {}) {
  const tiles = [];
  for (let y = 0; y < MAP_HEIGHT; y++) {
    for (let x = 0; x < MAP_WIDTH; x++) {
      tiles.push({
        x,
        y,
        terrain: 'grass',
        object: null,
        owner: null,
        monster: null,
      });
    }
  }

  // Внутренний помощник: индекс тайла = y * width + x. В state не попадает.
  const tileAt = (x, y) => tiles[y * MAP_WIDTH + x];

  // Ступень E6: одиночный монстр остаётся в формате { type, count } (обратная совместимость
  // со старыми тестами и снапшотами), смешанный отряд — { stacks: [{ type, count }, ...] }.
  const setMonster = (tile, m) => {
    tile.object = 'monster';
    tile.monster = Array.isArray(m.stacks)
      ? { stacks: m.stacks.map((s) => ({ type: s.type, count: s.count })) }
      : { type: m.type, count: m.count };
  };

  // Ступень P1: случайная карта по seed; без seed или при неудаче генератора — фиксированная.
  const mapSeed = options && Number.isInteger(options.mapSeed) ? options.mapSeed : null;
  const generated = mapSeed === null ? null : mapGen.generateLayout(mapSeed);
  const layout = generated && generated.ok ? generated.layout : null;

  if (layout) {
    for (const pos of layout.forests) tileAt(pos.x, pos.y).terrain = 'forest';
    for (const pos of layout.mines) tileAt(pos.x, pos.y).object = 'mine';
    for (const pos of layout.chests) tileAt(pos.x, pos.y).object = 'chest';
    for (const pos of layout.shrines) tileAt(pos.x, pos.y).object = 'shrine';
    for (const m of layout.monsters) setMonster(tileAt(m.x, m.y), m);
  } else {
    for (const pos of FOREST_TILES) {
      tileAt(pos.x, pos.y).terrain = 'forest';
    }

    for (const pos of MINE_TILES) {
      tileAt(pos.x, pos.y).object = 'mine';
    }

    // H2: сундуки — object 'chest' без владельца и охраны
    for (const pos of CHEST_TILES) {
      tileAt(pos.x, pos.y).object = 'chest';
    }

    // M2: святилища — object 'shrine' без новых полей тайла
    for (const pos of SHRINE_TILES) {
      tileAt(pos.x, pos.y).object = 'shrine';
    }

    for (const m of MONSTER_TILES) {
      setMonster(tileAt(m.x, m.y), m);
    }
  }

  tileAt(P1_TOWN.x, P1_TOWN.y).object = 'town';
  tileAt(P2_TOWN.x, P2_TOWN.y).object = 'town';

  return {
    roomId,
    phase: 'adventure',
    currentPlayerId: 'p1',
    actionSeq: 0,
    // N1: номер текущего хода (старт 1, +1 на каждом end_turn) — для статистики партий.
    turnNumber: 1,
    players: [
      {
        id: 'p1',
        socketId: '',
        color: DEFAULT_PLAYER_COLORS.p1,
        gold: START_GOLD,
        hero: {
          pos: { x: P1_START.x, y: P1_START.y },
          army: [{ type: 'pikeman', count: START_PIKEMEN }],
          hp: START_HP,
          mana: START_MANA,
          movePoints: MAX_MOVE_POINTS,
          level: START_HERO_LEVEL, // H2: уровень героя (старт 1)
        },
        townPos: { x: P1_TOWN.x, y: P1_TOWN.y },
        hasBarracks: false,
      },
      {
        id: 'p2',
        socketId: '',
        color: DEFAULT_PLAYER_COLORS.p2,
        gold: START_GOLD,
        hero: {
          pos: { x: P2_START.x, y: P2_START.y },
          army: [{ type: 'pikeman', count: START_PIKEMEN }],
          hp: START_HP,
          mana: START_MANA,
          movePoints: MAX_MOVE_POINTS,
          level: START_HERO_LEVEL, // H2: уровень героя (старт 1)
        },
        townPos: { x: P2_TOWN.x, y: P2_TOWN.y },
        hasBarracks: false,
      },
    ],
    map: {
      width: MAP_WIDTH,
      height: MAP_HEIGHT,
      tiles,
    },
    battle: null,
    // H2: невыбранный приз открытого сундука { type: 'chest', playerId, tileIndex,
    // options: ['gold', 'level'], gold, levels } или null
    pendingReward: null,
  };
}

/**
 * Применение действия игрока к состоянию (чистая функция).
 * Входной state НЕ мутируется: работаем с глубокой копией.
 *
 * @param {object} state - GameState
 * @param {string} playerId - p1 | p2
 * @param {object} action - Action
 * @param {{ battleRules?: 'base' | 'm1' }} [options] - M1: профиль создаваемого боя (по умолчанию base)
 * @returns {{ ok: true, state: object } | { ok: false, reason: string }}
 */
function battleRulesOf(options) {
  if (!options || typeof options !== 'object') return battleLogic.BATTLE_PROFILES.BASE;
  return options.battleRules === 'm1' || options.rules === 'm1' || options.rulesVersion === 1
    ? battleLogic.BATTLE_PROFILES.M1
    : battleLogic.BATTLE_PROFILES.BASE;
}

function applyAction(state, playerId, action, options = {}) {
  // a) фаза
  if (state.phase !== 'adventure') {
    return { ok: false, reason: 'wrong_phase' };
  }

  // b) очередь хода
  if (playerId !== state.currentPlayerId) {
    return { ok: false, reason: 'not_your_turn' };
  }

  // c) форма действия
  if (!action || typeof action !== 'object' || typeof action.type !== 'string' || action.type === '') {
    return { ok: false, reason: 'bad_action' };
  }

  // H2: пока приз открытого сундука не выбран, прочие действия недоступны.
  // S1: выбор навыка level_up — мягкий гейт (см. autoResolveLevelUpRewards ниже).
  if (state.pendingReward && state.pendingReward.type !== 'level_up') {
    if (action.type !== 'choose_chest_reward') {
      return { ok: false, reason: 'reward_pending' };
    }
  }

  if (state.pendingReward && state.pendingReward.type === 'level_up') {
    if (action.type === 'choose_skill') {
      return applyChooseSkill(state, action.skill);
    }
  }

  let actionState = state;
  if (
    state.pendingReward &&
    state.pendingReward.type === 'level_up' &&
    action.type !== 'choose_skill'
  ) {
    actionState = autoResolveLevelUpRewards(state, playerId);
  }

  // d) смена цвета героя на карте
  if (action.type === 'choose_color') {
    return applyChooseColor(actionState, action.color);
  }

  // d) end_turn
  if (action.type === 'end_turn') {
    return applyEndTurn(actionState);
  }

  // d) move_hero
  if (action.type === 'move_hero') {
    return applyMoveHero(actionState, action.to, options);
  }

  // e) постройка казармы и найм юнитов
  if (action.type === 'build_barracks') {
    return applyBuildBarracks(actionState);
  }

  // M3: Гильдия магов — вторая постройка города, открывает заклинания 2-го круга.
  if (action.type === 'build_mage_guild') {
    return applyBuildMageGuild(actionState);
  }

  if (action.type === 'recruit_pikeman') {
    return applyRecruitPikeman(actionState);
  }

  if (action.type === 'recruit_archer') {
    return applyRecruitArcher(actionState);
  }

  if (action.type === 'recruit_cavalry') {
    return applyRecruitCavalry(actionState);
  }

  if (action.type === 'recruit_mage') {
    return applyRecruitMage(actionState);
  }

  // H2: выбор приза открытого сундука (золото или уровень героя)
  if (action.type === 'choose_chest_reward') {
    return applyChooseChestReward(actionState, action.reward);
  }

  // S1: выбор навыка без активного level_up (или после мягкого автовыбора)
  if (action.type === 'choose_skill') {
    return applyChooseSkill(actionState, action.skill);
  }

  // f) всё остальное
  return { ok: false, reason: 'unknown_action' };
}

// Эффективный цвет игрока: валидное поле color, иначе фолбэк blue/red для старых снапшотов.
function effectivePlayerColor(player) {
  if (PLAYER_COLORS.includes(player.color)) return player.color;
  return DEFAULT_PLAYER_COLORS[player.id] || null;
}

/**
 * Смена цвета игрока (внутренняя чистая функция, шаг G1.2).
 * Порядок проверок: bad_action (нет/не строка/не из палитры) -> color_taken (цвет занят соперником).
 * Свой текущий цвет выбрать можно; успешное действие всегда даёт копию state с actionSeq += 1.
 * Очки движения и герой не меняются; входной state НЕ мутируется.
 *
 * @param {object} state
 * @param {string} color - blue | red | green | gold
 * @returns {{ ok: true, state: object } | { ok: false, reason: string }}
 */
function applyChooseColor(state, color) {
  // a) имя цвета из палитры
  if (typeof color !== 'string' || !PLAYER_COLORS.includes(color)) {
    return { ok: false, reason: 'bad_action' };
  }

  const opponent = state.players.find((p) => p.id !== state.currentPlayerId);

  // b) цвет не должен быть занят соперником (для старых снапшотов — его фолбэк)
  if (opponent && effectivePlayerColor(opponent) === color) {
    return { ok: false, reason: 'color_taken' };
  }

  // c) применяем на копии
  const next = structuredClone(state);
  const nextPlayer = next.players.find((p) => p.id === next.currentPlayerId);
  nextPlayer.color = color;
  next.actionSeq += 1;

  return { ok: true, state: next };
}

/**
 * Перемещение героя текущего игрока (внутренняя чистая функция).
 * Порядок проверок: bad_action -> out_of_bounds -> impassable -> too_far ->
 * not_enough_moves -> (тайл героя соперника: PvP-бой) -> (тайл монстра: бой с нейтралом) ->
 * обычный ход.
 * MOVE_RANGE ограничивает один ход, MAX_MOVE_POINTS — сумму ходов за ход игрока.
 * Любой успешный ход (включая старт PvP-боя или боя с монстром) списывает distance
 * из hero.movePoints на клонированном состоянии. Герой при старте боя остаётся на месте.
 * Входной state НЕ мутируется.
 *
 * @param {object} state
 * @param {{ x: number, y: number }} to
 * @param {{ battleRules?: 'base' | 'm1' }} [options] - M1: профиль создаваемого боя
 * @returns {{ ok: true, state: object } | { ok: false, reason: string }}
 */
function applyMoveHero(state, to, options = {}) {
  // a) координаты цели
  if (!to || typeof to !== 'object' || !Number.isInteger(to.x) || !Number.isInteger(to.y)) {
    return { ok: false, reason: 'bad_action' };
  }

  const { x, y } = to;
  const width = state.map.width;
  const height = state.map.height;

  // b) границы карты
  if (x < 0 || x >= width || y < 0 || y >= height) {
    return { ok: false, reason: 'out_of_bounds' };
  }

  const tile = state.map.tiles[y * width + x];

  // c) лес непроходим
  if (tile.terrain === 'forest') {
    return { ok: false, reason: 'impassable' };
  }

  const currentPlayerId = state.currentPlayerId;
  const hero = state.players.find((p) => p.id === currentPlayerId).hero;
  const otherPlayer = state.players.find((p) => p.id !== currentPlayerId);

  // d) дальность одного хода по манхэттену
  const distance = Math.abs(x - hero.pos.x) + Math.abs(y - hero.pos.y);
  if (distance > MOVE_RANGE) {
    return { ok: false, reason: 'too_far' };
  }

  // e) запас очков перемещения на ход (фолбэк для старых снапшотов — максимум героя)
  const remaining = Number.isInteger(hero.movePoints)
    ? Math.max(0, hero.movePoints)
    : heroMaxMovePoints(hero);
  if (distance > remaining) {
    return { ok: false, reason: 'not_enough_moves' };
  }

  // f) успешный ход: клон и единое списание очков до ветвления
  // (включая старт боя, в том числе при мгновенном finishBattle)
  const next = structuredClone(state);
  const nextPlayerId = next.currentPlayerId;
  const nextHero = next.players.find((p) => p.id === nextPlayerId).hero;
  nextHero.movePoints = remaining - distance;

  // g) ступень D: тайл героя соперника — PvP-бой (атакует тот, кто пришёл на тайл)
  if (tile.x === otherPlayer.hero.pos.x && tile.y === otherPlayer.hero.pos.y) {
    next.phase = 'battle';
    next.battle = battleLogic.createBattle(next, currentPlayerId, otherPlayer.id, null, {
      rules: battleRulesOf(options),
    });
    next.actionSeq += 1;

    return { ok: true, state: next };
  }

  // h) монстр: стартуем бой; герой остаётся на месте
  // (ступень E6: охрана тайла может быть смешанным отрядом — несколько нейтральных стеков)
  if (tile.object === 'monster') {
    const nextTile = next.map.tiles[y * next.map.width + x];
    const monsterTileIndex = y * next.map.width + x;

    next.phase = 'battle';
    next.battle = battleLogic.createBattle(next, currentPlayerId, 'neutral', nextTile, {
      rules: battleRulesOf(options),
    });
    // Индекс тайла монстра: нужен finishBattle, чтобы убрать монстра после победы
    next.battle.monsterTileIndex = monsterTileIndex;
    next.actionSeq += 1;

    // Нейтрал может ходить первым (стрелок: initiative 8) — отыгрываем его ходы сразу,
    // чтобы бой начинался с хода игрока (или сразу закончился, если герой погиб).
    const auto = battleLogic.autoPlayNeutral(next.battle);
    if (!auto.ok) {
      return { ok: false, reason: auto.reason };
    }

    if (auto.ended) {
      return { ok: true, state: finishBattle(next, auto.battle, auto.ended) };
    }

    next.battle = auto.battle;
    return { ok: true, state: next };
  }

  // i) обычное перемещение
  const nextTile = next.map.tiles[y * next.map.width + x];

  nextHero.pos = { x: nextTile.x, y: nextTile.y };
  // Захват шахты: если уже владеет — ничего не меняется
  if (nextTile.object === 'mine' && nextTile.owner !== nextPlayerId) {
    nextTile.owner = nextPlayerId;
  }

  // H2: сундук — герой встаёт на тайл, сундук открывается (object = null) и ждёт выбора
  // приза: state.pendingReward, действие choose_chest_reward ('gold' | 'level')
  if (nextTile.object === 'chest') {
    nextTile.object = null;
    next.pendingReward = {
      type: 'chest',
      playerId: nextPlayerId,
      tileIndex: y * next.map.width + x,
      options: CHEST_REWARD_OPTIONS.slice(),
      gold: CHEST_GOLD_REWARD,
      levels: CHEST_LEVEL_REWARD,
    };
  }

  // M2: святилище — один визит на героя, следующий артефакт по фиксированному порядку.
  // Тайл остаётся на карте, чтобы его мог посетить и второй герой.
  if (nextTile.object === 'shrine') {
    const shrineIndex = y * next.map.width + x;
    const visited = Array.isArray(nextHero.visitedShrines)
      ? nextHero.visitedShrines.slice()
      : [];
    if (!visited.includes(shrineIndex)) {
      visited.push(shrineIndex);
      nextHero.visitedShrines = visited;
      const artifacts = heroArtifactsOf(nextHero);
      const nextArtifact = ARTIFACT_IDS.find((id) => !artifacts.includes(id));
      if (nextArtifact) {
        artifacts.push(nextArtifact);
        nextHero.artifacts = artifacts;
      }
    }
  }

  next.actionSeq += 1;

  return { ok: true, state: next };
}

/**
 * Завершение хода (внутренняя функция, вызывается только с копией state).
 * - доход +100 gold за каждую mine с owner === завершивший ход игрок;
 * - ступень E5: мана героя +MANA_REGEN (2), но не выше START_MANA (9);
 * - ступень G1.1: очки перемещения героя восстанавливаются до MAX_MOVE_POINTS (8);
 * - currentPlayerId переходит к другому игроку;
 * - actionSeq += 1.
 *
 * @param {object} state
 * @returns {{ ok: true, state: object }}
 */
function applyEndTurn(state) {
  const next = structuredClone(state);

  const finishedPlayerId = next.currentPlayerId;
  const finishedPlayer = next.players.find((p) => p.id === finishedPlayerId);
  const nextPlayer = next.players.find((p) => p.id !== finishedPlayerId);

  if (finishedPlayer) {
    const ownedMines = next.map.tiles.filter(
      (tile) => tile.object === 'mine' && tile.owner === finishedPlayerId
    ).length;
    finishedPlayer.gold += ownedMines * MINE_INCOME;

    // Ступень E5: регенерация маны героя (+2, не выше START_MANA).
    // S1: Мудрость повышает максимум маны (+3 за ступень) и даёт +1 к регену.
    // Фолбэк для старых снапшотов без hero.mana — начинаем с максимума.
    const hero = finishedPlayer.hero;
    if (hero) {
      const maxMana = heroMaxMana(hero);
      const current = Number.isInteger(hero.mana) ? Math.max(0, hero.mana) : maxMana;
      const regen = MANA_REGEN + skillsLogic.heroWisdomRegenBonus(hero);
      hero.mana = Math.min(maxMana, current + regen);
      // Ступень G1.1 / M2 / S1: новый запас очков перемещения только завершившему ход
      // герою (Сапоги скороходов и Логистика повышают максимум этого героя).
      hero.movePoints = heroMaxMovePoints(hero);
    }
  }

  next.currentPlayerId = nextPlayer.id;
  next.actionSeq += 1;
  // N1: счётчик ходов партии; фолбэк для старых снапшотов без turnNumber — начинаем с 1.
  next.turnNumber =
    (Number.isInteger(next.turnNumber) && next.turnNumber > 0 ? next.turnNumber : 1) + 1;

  return { ok: true, state: next };
}

/**
 * Постройка казармы (внутренняя чистая функция).
 * Порядок проверок: already_built -> not_enough_gold.
 * - hasBarracks === true -> already_built (независимо от gold);
 * - gold < 200 -> not_enough_gold;
 * - иначе на копии: gold -= 200, hasBarracks = true, actionSeq += 1.
 * Проверки «герой в городе» нет: действие доступно в любой момент своего хода в adventure.
 *
 * @param {object} state
 * @returns {{ ok: true, state: object } | { ok: false, reason: string }}
 */
function applyBuildBarracks(state) {
  const player = state.players.find((p) => p.id === state.currentPlayerId);

  // a) уже построена
  if (player.hasBarracks === true) {
    return { ok: false, reason: 'already_built' };
  }

  // b) не хватает золота
  if (player.gold < BARRACKS_COST) {
    return { ok: false, reason: 'not_enough_gold' };
  }

  // c) применяем на копии
  const next = structuredClone(state);
  const nextPlayer = next.players.find((p) => p.id === next.currentPlayerId);

  nextPlayer.gold -= BARRACKS_COST;
  nextPlayer.hasBarracks = true;
  next.actionSeq += 1;

  return { ok: true, state: next };
}

/**
 * M3: постройка Гильдии магов (внутренняя чистая функция).
 * Порядок проверок: barracks_required -> already_built -> not_enough_gold.
 * - !hasBarracks -> barracks_required;
 * - hasMageGuild === true -> already_built;
 * - gold < 250 -> not_enough_gold;
 * - иначе на копии: gold -= 250, hasMageGuild = true, actionSeq += 1.
 * Флаг ленивый: в стартовом снапшоте поля нет, отсутствие трактуется как false.
 *
 * @param {object} state
 * @returns {{ ok: true, state: object } | { ok: false, reason: string }}
 */
function applyBuildMageGuild(state) {
  const player = state.players.find((p) => p.id === state.currentPlayerId);

  // a) сначала нужна казарма
  if (!player.hasBarracks) {
    return { ok: false, reason: 'barracks_required' };
  }

  // b) уже построена
  if (player.hasMageGuild === true) {
    return { ok: false, reason: 'already_built' };
  }

  // c) не хватает золота
  if (player.gold < MAGE_GUILD_COST) {
    return { ok: false, reason: 'not_enough_gold' };
  }

  // d) применяем на копии
  const next = structuredClone(state);
  const nextPlayer = next.players.find((p) => p.id === next.currentPlayerId);

  nextPlayer.gold -= MAGE_GUILD_COST;
  nextPlayer.hasMageGuild = true;
  next.actionSeq += 1;

  return { ok: true, state: next };
}

/**
 * Найм одного пикинёра (внутренняя чистая функция).
 * Порядок проверок: barracks_required -> not_enough_gold.
 * - !hasBarracks -> barracks_required;
 * - gold < 50 -> not_enough_gold;
 * - иначе на копии: gold -= 50; в hero.army стек type === pikeman: если есть — count += 1,
 *   если нет — push { type: pikeman, count: 1 }; actionSeq += 1.
 * Проверки «герой в городе» нет: действие доступно в любой момент своего хода в adventure.
 *
 * @param {object} state
 * @returns {{ ok: true, state: object } | { ok: false, reason: string }}
 */
function applyRecruitPikeman(state) {
  const player = state.players.find((p) => p.id === state.currentPlayerId);

  // a) сначала нужна казарма
  if (!player.hasBarracks) {
    return { ok: false, reason: 'barracks_required' };
  }

  // b) не хватает золота
  if (player.gold < RECRUIT_PIKEMAN_COST) {
    return { ok: false, reason: 'not_enough_gold' };
  }

  // c) применяем на копии
  const next = structuredClone(state);
  const nextPlayer = next.players.find((p) => p.id === next.currentPlayerId);

  nextPlayer.gold -= RECRUIT_PIKEMAN_COST;

  const pikemanStack = nextPlayer.hero.army.find((stack) => stack.type === 'pikeman');
  if (pikemanStack) {
    pikemanStack.count += 1;
  } else {
    nextPlayer.hero.army.push({ type: 'pikeman', count: 1 });
  }

  next.actionSeq += 1;

  return { ok: true, state: next };
}

/**
 * Найм одного стрелка (ступень D, внутренняя чистая функция).
 * Порядок проверок: barracks_required -> not_enough_gold.
 * - !hasBarracks -> barracks_required;
 * - gold < 100 -> not_enough_gold;
 * - иначе на копии: gold -= 100; в hero.army стек type === archer: если есть — count += 1,
 *   если нет — push { type: archer, count: 1 }; actionSeq += 1.
 * Проверки «герой в городе» нет: действие доступно в любой момент своего хода в adventure.
 *
 * @param {object} state
 * @returns {{ ok: true, state: object } | { ok: false, reason: string }}
 */
function applyRecruitArcher(state) {
  const player = state.players.find((p) => p.id === state.currentPlayerId);

  // a) сначала нужна казарма
  if (!player.hasBarracks) {
    return { ok: false, reason: 'barracks_required' };
  }

  // b) не хватает золота
  if (player.gold < RECRUIT_ARCHER_COST) {
    return { ok: false, reason: 'not_enough_gold' };
  }

  // c) применяем на копии
  const next = structuredClone(state);
  const nextPlayer = next.players.find((p) => p.id === next.currentPlayerId);

  nextPlayer.gold -= RECRUIT_ARCHER_COST;

  const archerStack = nextPlayer.hero.army.find((stack) => stack.type === 'archer');
  if (archerStack) {
    archerStack.count += 1;
  } else {
    nextPlayer.hero.army.push({ type: 'archer', count: 1 });
  }

  next.actionSeq += 1;

  return { ok: true, state: next };
}

// H1: общий найм одного юнита в армию героя (кавалерия, маг).
// Порядок проверок тот же, что у pikeman/archer: barracks_required -> not_enough_gold.
// Успех: gold -= cost; стек type в hero.army (count += 1 или новый { type, count: 1 }); actionSeq += 1.
function applyRecruitUnit(state, type, cost) {
  const player = state.players.find((p) => p.id === state.currentPlayerId);

  // a) сначала нужна казарма
  if (!player.hasBarracks) {
    return { ok: false, reason: 'barracks_required' };
  }

  // b) не хватает золота
  if (player.gold < cost) {
    return { ok: false, reason: 'not_enough_gold' };
  }

  // c) применяем на копии
  const next = structuredClone(state);
  const nextPlayer = next.players.find((p) => p.id === next.currentPlayerId);

  nextPlayer.gold -= cost;

  const stack = nextPlayer.hero.army.find((item) => item.type === type);
  if (stack) {
    stack.count += 1;
  } else {
    nextPlayer.hero.army.push({ type, count: 1 });
  }

  next.actionSeq += 1;

  return { ok: true, state: next };
}

// H1: найм одного кавалериста (recruit_cavalry) и одного мага (recruit_mage).
function applyRecruitCavalry(state) {
  return applyRecruitUnit(state, 'cavalry', RECRUIT_CAVALRY_COST);
}

function applyRecruitMage(state) {
  return applyRecruitUnit(state, 'mage', RECRUIT_MAGE_COST);
}

/**
 * H2: выбор приза открытого сундука (внутренняя чистая функция).
 * Порядок проверок: bad_action (приз не 'gold' и не 'level') -> no_pending_reward
 * (нет невыбранного приза у текущего игрока).
 * - reward === 'gold': gold += CHEST_GOLD_REWARD (300);
 * - reward === 'level': hero.level += CHEST_LEVEL_REWARD (1), золото не меняется;
 * - pendingReward = null; actionSeq += 1; входной state НЕ мутируется.
 *
 * @param {object} state
 * @param {string} reward - 'gold' | 'level'
 * @returns {{ ok: true, state: object } | { ok: false, reason: string }}
 */
function applyChooseChestReward(state, reward) {
  // a) приз из списка сундука
  if (!CHEST_REWARD_OPTIONS.includes(reward)) {
    return { ok: false, reason: 'bad_action' };
  }

  // b) приз должен ждать выбора именно у текущего игрока
  if (!state.pendingReward || state.pendingReward.playerId !== state.currentPlayerId) {
    return { ok: false, reason: 'no_pending_reward' };
  }

  // c) применяем на копии
  const next = structuredClone(state);
  const nextPlayer = next.players.find((p) => p.id === next.currentPlayerId);

  let levelsGained = 0;
  if (reward === 'gold') {
    nextPlayer.gold += CHEST_GOLD_REWARD;
  } else {
    // R1: «Опыт» даёт +100 XP; уровень пересчитывается по таблице порогов.
    // Обратная совместимость H2: сундук с опытом по-прежнему гарантирует +1 уровень
    // (два сундука подряд: 1 → 2 → 3), даже если 100 XP не дотянули до порога.
    const levelBefore = heroLevelInfo(nextPlayer.hero).level;
    awardHeroXp(nextPlayer, CHEST_XP_REWARD);
    const legacyLevel = levelBefore + CHEST_LEVEL_REWARD;
    if (nextPlayer.hero.level < legacyLevel) nextPlayer.hero.level = legacyLevel;
    levelsGained = Math.max(0, heroLevelInfo(nextPlayer.hero).level - levelBefore);
  }

  next.pendingReward = null;
  // S1: новый уровень после сундука открывает выбор навыка (или показывает отложенный).
  if (levelsGained > 0) {
    addLevelUpSkills(next, nextPlayer, levelsGained);
  } else {
    materializeDeferredSkillReward(next, nextPlayer);
  }
  next.actionSeq += 1;

  return { ok: true, state: next };
}

// Пересчёт hero.army игрока по живым юнитам его стороны в бою (внутренняя функция).
// Порядок стеков сохраняется как в текущей армии; типы без живых юнитов удаляются.
function syncArmy(player, battle) {
  const army = [];
  for (const stack of player.hero.army) {
    const count = battle.units
      .filter((u) => u.owner === player.id && u.type === stack.type)
      .reduce((sum, u) => sum + u.count, 0);
    if (count > 0) {
      army.push({ type: stack.type, count });
    }
  }
  player.hero.army = army;
}

// Ступень E5: остаток маны боя переносится на карту (hero.mana). Мана тратится
// заклинаниями в бою и растёт на +2 за end_turn уже в фазе adventure.
function syncMana(player, battle) {
  if (!player || !player.hero || !battle || !battle.mana) return;
  const mana = battle.mana[player.id];
  if (Number.isInteger(mana)) {
    player.hero.mana = Math.max(0, mana);
  }
}

/**
 * Завершение боя (чистая функция, вызывается server.js после ended от battle.applyBattleAction).
 *
 * attacker_wins против нейтрала (defenderId === neutral):
 * - phase = adventure, battle = null;
 * - монстр с тайла battle.monsterTileIndex удаляется (object = null, monster = null);
 * - герой победителя занимает тайл монстра;
 * - hero.army пересчитывается по живым юнитам победителя (count = сумма count по типу;
 *   типы с нулём живых юнитов удаляются из army);
 * - ступень E5: остаток маны боя переносится в hero.mana победителя (syncMana);
 * - actionSeq += 1.
 *
 * Любой другой исход (ступень D: PvP — defenderId это игрок; defender_wins против нейтрала):
 * - гибель героя = конец партии: phase = gameOver, battle = null, winnerId = победитель
 *   (battle.attackerId | battle.defenderId | neutral), actionSeq += 1;
 * - армии игроков, участвовавших в бою, пересчитываются по живым юнитам (у проигравшего — пустая),
 *   мана боя переносится в hero.mana (ступень E5).
 *
 * @param {object} state - GameState в фазе battle
 * @param {object} battle - итоговый BattleState
 * @param {string} result - attacker_wins | defender_wins
 * @returns {object} новый GameState
 */
function finishBattle(state, battle, result) {
  const next = structuredClone(state);

  if (result === 'attacker_wins' && battle.defenderId === 'neutral') {
    const attacker = next.players.find((p) => p.id === battle.attackerId);
    const tile = Number.isInteger(battle.monsterTileIndex)
      ? next.map.tiles[battle.monsterTileIndex]
      : null;

    if (tile) {
      tile.object = null;
      tile.monster = null;
    }

    if (attacker && tile) {
      attacker.hero.pos = { x: tile.x, y: tile.y };
      syncArmy(attacker, battle);
    }

    // Ступень E5: мана, потраченная в бою, остаётся потраченной (не зависит от тайла)
    if (attacker) syncMana(attacker, battle);

    // R1: победа над нейтралами даёт победителю опыт за побеждённую армию
    let skillLevels = 0;
    if (attacker) {
      const resultXp = awardHeroXp(attacker, battleXpReward(state, battle, attacker.id));
      if (resultXp) {
        skillLevels = Math.max(0, resultXp.levelAfter - resultXp.levelBefore);
      }
    }

    next.phase = 'adventure';
    next.battle = null;
    // S1: новый уровень в бою открывает выбор навыка (после возврата в adventure).
    if (attacker && skillLevels > 0) {
      addLevelUpSkills(next, attacker, skillLevels);
    }
    next.actionSeq += 1;
    return next;
  }

  if (result === 'attacker_wins' || result === 'defender_wins') {
    // Ступень D: герой проигравшей стороны погиб — партия завершена
    const winnerId = result === 'attacker_wins' ? battle.attackerId : battle.defenderId;

    for (const player of next.players) {
      if (player.id === battle.attackerId || player.id === battle.defenderId) {
        syncArmy(player, battle);
        syncMana(player, battle);
      }
    }

    // R1: победа героя в PvP даёт опыт за побеждённую армию (нейтрал опыт не получает)
    const winnerPlayer = next.players.find((p) => p && p.id === winnerId);
    if (winnerPlayer) {
      awardHeroXp(winnerPlayer, battleXpReward(state, battle, winnerId));
    }

    next.phase = 'gameOver';
    next.battle = null;
    next.winnerId = winnerId;
    next.actionSeq += 1;
    return next;
  }

  return next;
}

module.exports = {
  createInitialState,
  applyAction,
  finishBattle,
  PLAYER_COLORS,
  DEFAULT_PLAYER_COLORS,
  // H2: сундуки и уровень героя (константы для тестов и клиентских подсказок)
  START_HERO_LEVEL,
  CHEST_GOLD_REWARD,
  CHEST_LEVEL_REWARD,
  CHEST_REWARD_OPTIONS,
  // R1: система опыта героя (таблица порогов и хелперы)
  XP_THRESHOLDS,
  XP_LEVEL_STEP,
  CHEST_XP_REWARD,
  BATTLE_XP_MIN,
  xpThresholdForLevel,
  levelForXp,
  heroXp,
  heroLevelInfo,
  battleXpReward,
  // S1: навыки героя (ступени 0..3, ленивое hero.skills)
  SKILL_IDS: skillsLogic.SKILL_IDS,
  SKILL_MAX_RANK: skillsLogic.SKILL_MAX_RANK,
  SKILL_OPTIONS_COUNT: skillsLogic.SKILL_OPTIONS_COUNT,
  heroSkillRank: skillsLogic.heroSkillRank,
  heroLearnedSkills: skillsLogic.heroLearnedSkills,
  skillOptionsFor: skillsLogic.skillOptionsFor,
  heroMaxMana,
  // M2: святилища, артефакты и максимум очков хода героя
  SHRINE_TILES,
  ARTIFACT_IDS,
  ARTIFACT_BOOTS_BONUS,
  heroArtifactsOf,
  heroHasArtifact,
  heroMaxMovePoints,
  heroHasVisitedShrine,
  // I2: константы правил карты для стратегического ИИ (server/ai.js) и тестов
  MOVE_RANGE,
  MAX_MOVE_POINTS,
  BARRACKS_COST,
  MAGE_GUILD_COST,
  RECRUIT_PIKEMAN_COST,
  RECRUIT_ARCHER_COST,
  RECRUIT_CAVALRY_COST,
  RECRUIT_MAGE_COST,
  MINE_INCOME,
};
