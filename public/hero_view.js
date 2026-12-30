// Ступень F, шаг F1: чистая view-model панели героя.
// Без DOM, без Math.random, state только читается и не мутируется.
// Все правила, золото, состав армии и доход считает сервер; здесь — только
// отображение данных из state и UI-хинт дохода с шахт.
// Ступень G3: добавлены HP/мана героя и полоски HP стеков (модель — public/hp_view.js).

import { HERO_MAX_HP_HINT, HERO_MAX_MANA_HINT, stackBar, valueBar } from './hp_view.js';
// Ступень L1: подписи юнитов, бонус и доход — из общего словаря i18n (ru по умолчанию).
import { t } from './i18n.js';

// UI-хинт: синхронно с MINE_INCOME в server/engine.js (источник истины — сервер).
export const MINE_INCOME_HINT = 100;

// UI-хинт: синхронно с MAX_MOVE_POINTS в server/engine.js (источник истины — сервер).
export const MAX_MOVE_POINTS_HINT = 8;

// M2: порядок и бонусы артефактов синхронны с server/engine.js (источник истины — сервер).
export const ARTIFACT_IDS = ['blade', 'shield', 'boots', 'amulet'];
export const ARTIFACT_BOOTS_BONUS = 2;

// Нормализация артефактов героя: старые снапшоты без hero.artifacts дают пустой список.
export function heroArtifacts(hero) {
  const raw = hero && Array.isArray(hero.artifacts) ? hero.artifacts : [];
  return ARTIFACT_IDS.filter((id) => raw.includes(id));
}

export function heroHasArtifact(hero, artifactId) {
  return heroArtifacts(hero).includes(artifactId);
}

// S1: навыки героя синхронны с server/skills.js (ступени 0..3, ленивое hero.skills).
export const HERO_SKILL_IDS = ['logistics', 'wisdom', 'leadership', 'offense'];
export const HERO_SKILL_MAX_RANK = 3;
export const HERO_SKILL_OPTIONS_COUNT = 2;
export const HERO_WISDOM_MANA_PER_RANK = 3;

export function heroSkillRank(hero, skillId) {
  if (!hero || !hero.skills || typeof hero.skills !== 'object') return 0;
  if (!HERO_SKILL_IDS.includes(skillId)) return 0;
  const rank = hero.skills[skillId];
  if (!Number.isInteger(rank) || rank < 1) return 0;
  return Math.min(HERO_SKILL_MAX_RANK, rank);
}

export function heroHasSkill(hero, skillId) {
  return heroSkillRank(hero, skillId) > 0;
}

export function heroLearnedSkills(hero) {
  return HERO_SKILL_IDS.map((id) => ({ id, rank: heroSkillRank(hero, id) })).filter(
    (skill) => skill.rank > 0
  );
}

export function heroSkillOptions(hero) {
  return HERO_SKILL_IDS.filter((id) => heroSkillRank(hero, id) < HERO_SKILL_MAX_RANK).slice(
    0,
    HERO_SKILL_OPTIONS_COUNT
  );
}

// S1: отображение одного навыка на ступени rank (1..3): название, ступень и бонусы.
export function getHeroSkillCard(skillId, rank) {
  if (!HERO_SKILL_IDS.includes(skillId)) return null;
  const lvl = Number.isInteger(rank) && rank >= 1 ? Math.min(HERO_SKILL_MAX_RANK, rank) : 1;
  let effect = '';
  let extra = '';
  if (skillId === 'logistics') {
    effect = t('skill.effect.logistics', { bonus: lvl });
  } else if (skillId === 'wisdom') {
    effect = t('skill.effect.wisdom', { bonus: lvl * HERO_WISDOM_MANA_PER_RANK });
  } else if (skillId === 'leadership') {
    effect = t('skill.effect.leadership', { bonus: lvl * 10 });
  } else if (skillId === 'offense') {
    effect = t('skill.effect.offense', { bonus: lvl });
    if (lvl >= 2) extra = t('skill.effect.offenseInitiative', { bonus: 1 });
  }
  return {
    id: skillId,
    label: t('skill.' + skillId),
    rank: lvl,
    rankLabel: t('skill.rank.' + lvl),
    effect,
    extra,
  };
}

export function getHeroSkillsView(hero) {
  return heroLearnedSkills(hero)
    .map((skill) => getHeroSkillCard(skill.id, skill.rank))
    .filter(Boolean);
}

// Сапоги скороходов повышают максимум очков хода только этому герою (8 → 10).
// S1: Логистика добавляет +1 к максимуму за ступень.
export function heroMaxMovePoints(hero) {
  return (
    MAX_MOVE_POINTS_HINT +
    (heroHasArtifact(hero, 'boots') ? ARTIFACT_BOOTS_BONUS : 0) +
    heroSkillRank(hero, 'logistics')
  );
}

// S1: Мудрость повышает максимум маны героя на +3 за ступень (9 → 12 → 15 → 18).
export function heroMaxMana(hero) {
  return HERO_MAX_MANA_HINT + heroSkillRank(hero, 'wisdom') * HERO_WISDOM_MANA_PER_RANK;
}

// Ступень G, шаг G1.3: остаток очков перемещения героя для UI и подсветки.
// Нормализация повторяет сервер (server/engine.js): отсутствующее/нецелое — максимум героя,
// отрицательное — 0.
export function availableMovePoints(hero) {
  if (!hero || !Number.isInteger(hero.movePoints)) return heroMaxMovePoints(hero);
  return Math.max(0, hero.movePoints);
}

// M2: view-model списка артефактов для панели героя (подписи и эффекты из i18n).
export function getHeroArtifactsView(hero) {
  return heroArtifacts(hero).map((id) => ({
    id,
    label: t('artifact.' + id),
    effect: t('artifact.' + id + '.effect'),
  }));
}

function artifactsOfPlayer(state, playerId) {
  if (!state || !Array.isArray(state.players)) return [];
  const player = state.players.find((p) => p && p.id === playerId);
  return heroArtifacts(player && player.hero);
}

// M2: какие артефакты игрок получил именно в этом обновлении состояния.
// Для первого снимка/реконнекта (beforeState === null) уведомлений нет.
export function newlyGainedArtifacts(beforeState, afterState, playerId) {
  if (!beforeState) return [];
  const before = new Set(artifactsOfPlayer(beforeState, playerId));
  return artifactsOfPlayer(afterState, playerId).filter((id) => !before.has(id));
}

// H2: уровень героя на карте (синхронно с START_HERO_LEVEL в server/engine.js).
// Фолбэк для старых снапшотов без hero.level — первый уровень.
export const HERO_START_LEVEL_HINT = 1;

// R1: таблица порогов опыта синхронна с server/engine.js (XP_THRESHOLDS, XP_LEVEL_STEP).
// Ур. 1 = 0, 2 = 100, 3 = 250, 4 = 450, 5 = 700, далее +300 за уровень.
export const HERO_XP_THRESHOLDS = [0, 100, 250, 450, 700];
export const HERO_XP_LEVEL_STEP = 300;

export function heroXpThresholdForLevel(level) {
  const lvl = Number.isInteger(level) && level >= 1 ? level : HERO_START_LEVEL_HINT;
  if (lvl <= HERO_XP_THRESHOLDS.length) return HERO_XP_THRESHOLDS[lvl - 1];
  return (
    HERO_XP_THRESHOLDS[HERO_XP_THRESHOLDS.length - 1] +
    (lvl - HERO_XP_THRESHOLDS.length) * HERO_XP_LEVEL_STEP
  );
}

export function heroLevelForXp(xp) {
  const value = Number.isFinite(xp) ? Math.max(0, Math.floor(xp)) : 0;
  const thresholds = HERO_XP_THRESHOLDS;
  if (value >= thresholds[thresholds.length - 1]) {
    const topLevel = thresholds.length;
    return topLevel + Math.floor((value - thresholds[topLevel - 1]) / HERO_XP_LEVEL_STEP);
  }
  let level = 1;
  for (let i = 1; i < thresholds.length; i++) {
    if (value >= thresholds[i]) level = i + 1;
  }
  return level;
}

export function heroLevel(hero) {
  if (!hero || !Number.isInteger(hero.level) || hero.level < 1) return HERO_START_LEVEL_HINT;
  return hero.level;
}

// R1: суммарный опыт героя; для старых снапшотов без hero.xp — фолбэк (level - 1) * 100.
export function heroXpOf(hero) {
  if (hero && Number.isInteger(hero.xp) && hero.xp >= 0) return hero.xp;
  return (heroLevel(hero) - 1) * 100;
}

// R1: { level, xp, currentLevelXp, nextLevelXp, xpProgress (0..1), xpPercent }.
// hero.level — источник истины и не понижается (старые снапшоты и совместимость сундуков).
export function heroXpInfo(hero) {
  const explicitLevel = heroLevel(hero);
  const xp = heroXpOf(hero);
  const computedLevel = heroLevelForXp(xp);
  const level = Math.max(explicitLevel, computedLevel);
  const currentLevelXp = heroXpThresholdForLevel(level);
  const nextLevelXp = heroXpThresholdForLevel(level + 1);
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

// R1: герои, получившие новый уровень между двумя снимками state (для уведомлений после боя).
export function newlyGainedHeroLevels(beforeState, afterState) {
  if (!beforeState || !afterState || !Array.isArray(afterState.players)) return [];
  const beforePlayers = Array.isArray(beforeState.players) ? beforeState.players : [];
  const gained = [];
  for (const player of afterState.players) {
    if (!player || !player.id) continue;
    const before = beforePlayers.find((p) => p && p.id === player.id);
    if (!before) continue;
    const from = heroXpInfo(before.hero).level;
    const to = heroXpInfo(player.hero).level;
    if (to > from) gained.push({ playerId: player.id, from, to, levels: to - from });
  }
  return gained;
}

// H2: бонус атаки/защиты юнитов героя в бою (синхронно с HERO_LEVEL_BONUS в server/battle.js):
// каждый уровень выше первого даёт +1 к атаке и +1 к защите.
export function heroLevelBonus(hero) {
  return heroLevel(hero) - HERO_START_LEVEL_HINT;
}

export const UNIT_LABELS = {
  pikeman: 'Пикинёр',
  archer: 'Стрелок',
  goblin: 'Гоблин',
};

// H1: подписи новых юнитов — отдельная таблица, чтобы контракт UNIT_LABELS из F1 не менялся.
export const EXTRA_UNIT_LABELS = {
  cavalry: 'Кавалерия',
  mage: 'Маг',
};

function unitLabel(type) {
  if (typeof type !== 'string' || type === '') return t('unit.unknown');
  if (Object.prototype.hasOwnProperty.call(UNIT_LABELS, type) || Object.prototype.hasOwnProperty.call(EXTRA_UNIT_LABELS, type)) {
    return t('unit.' + type);
  }
  return type;
}

function placeholderView(playerId) {
  return {
    ready: false,
    playerId,
    gold: null,
    goldText: '—',
    ownedMines: null,
    minesText: '—',
    income: null,
    incomeText: '—',
    movePoints: null,
    movePointsText: '—',
    // H2: уровень героя и его бонус к атаке/защите юнитов в бою
    level: null,
    levelText: '—',
    bonus: null,
    bonusText: '',
    // R1: опыт героя и шкала прогресса до следующего уровня
    xp: null,
    xpText: '—',
    xpNext: null,
    xpProgress: null,
    xpPercent: 0,
    xpBar: null,
    // S1: изученные навыки героя
    skills: [],
    skillsEmpty: true,
    manaMax: null,
    // Ступень G3: HP и мана героя (полоски) — до готовности данных заглушки
    hp: null,
    hpText: '—',
    hpBar: null,
    mana: null,
    manaText: '—',
    manaBar: null,
    army: [],
    total: 0,
    armyEmpty: true,
    armyInBattle: false,
  };
}

/**
 * Собирает данные для панели героя из GameState (только чтение).
 *
 * @param {object|null} state - GameState с сервера
 * @param {string|null} myPlayerId - "p1" | "p2" | null
 * @returns {{
 *   ready: boolean,
 *   playerId: string|null,
 *   gold: number|null,
 *   goldText: string,
 *   ownedMines: number|null,
 *   minesText: string,
 *   income: number|null,
 *   incomeText: string,
 *   movePoints: number|null,
 *   movePointsText: string,
 *   level: number|null,
 *   levelText: string,
 *   bonus: number|null,
 *   bonusText: string,
 *   xp: number|null,
 *   xpText: string,
 *   xpNext: number|null,
 *   xpProgress: number|null,
 *   xpPercent: number,
 *   xpBar: { value: number, max: number, ratio: number, percent: number, text: string }|null,
 *   hp: number|null,
 *   hpText: string,
 *   hpBar: { value: number, max: number, ratio: number, percent: number, level: string, color: string, text: string }|null,
 *   mana: number|null,
 *   manaText: string,
 *   manaBar: { value: number, max: number, ratio: number, percent: number, level: string, color: string, text: string }|null,
 *   army: Array<{ type: string, label: string, count: number, hpBar: object|null }>,
 *   total: number,
 *   armyEmpty: boolean,
 *   armyInBattle: boolean,
 * }}
 */
export function getHeroView(state, myPlayerId) {
  const playerId = myPlayerId || null;
  if (!state || !playerId || !Array.isArray(state.players)) {
    return placeholderView(playerId);
  }

  const me = state.players.find((p) => p && p.id === playerId);
  if (!me) return placeholderView(playerId);

  const tiles = state.map && Array.isArray(state.map.tiles) ? state.map.tiles : [];
  const ownedMines = tiles.filter(
    (tile) => tile && tile.object === 'mine' && tile.owner === playerId
  ).length;
  const income = ownedMines * MINE_INCOME_HINT;
  const gold = Number.isFinite(me.gold) ? me.gold : null;

  // Ступень F, F1: в бою показываем актуальные стеки своей стороны из BattleState
  // (hero.army на сервере синхронизируется только в finishBattle), вне боя — hero.army.
  let rawArmy = [];
  let armyInBattle = false;
  if (state.phase === 'battle' && state.battle && Array.isArray(state.battle.units)) {
    rawArmy = state.battle.units.filter((unit) => unit && unit.owner === playerId);
    armyInBattle = true;
  } else if (me.hero && Array.isArray(me.hero.army)) {
    rawArmy = me.hero.army;
  }

  const army = rawArmy
    .filter((stack) => stack && typeof stack.type === 'string' && stack.type !== '')
    .map((stack) => ({
      type: stack.type,
      label: unitLabel(stack.type),
      count: Number.isFinite(stack.count) ? stack.count : 0,
      // Ступень G3: полоска HP стека — только для боевых стеков с известным hp существа
      // (вне боя и в старых снапшотах потерь по стекам нет — полоски нет).
      hpBar: armyInBattle && Number.isInteger(stack.hp) ? stackBar(stack) : null,
    }));
  const total = army.reduce((sum, stack) => sum + stack.count, 0);

  // Ступень G3: HP героя и его мана (в бою — боевая мана, вне боя — mana героя).
  const hero = me.hero || {};
  const hp = Number.isFinite(hero.hp) ? hero.hp : null;
  const hpBar = hp === null ? null : valueBar(hp, HERO_MAX_HP_HINT);
  const battleMana =
    state.phase === 'battle' && state.battle && state.battle.mana
      ? state.battle.mana[playerId]
      : null;
  const manaValue = Number.isFinite(battleMana)
    ? battleMana
    : Number.isFinite(hero.mana)
      ? hero.mana
      : null;
  // S1: Мудрость повышает максимум маны (9 + 3 за ступень).
  const maxMana = heroMaxMana(hero);
  const manaBar = manaValue === null ? null : valueBar(manaValue, maxMana);
  const skills = getHeroSkillsView(hero);

  // Шаг G1.3: остаток очков перемещения показываем только в фазе adventure;
  // в бою и после конца игры — заглушка.
  const inAdventure = state.phase === 'adventure';
  const movePoints = inAdventure ? availableMovePoints(me.hero) : null;
  const maxMovePoints = heroMaxMovePoints(me.hero);
  const movePointsText =
    movePoints === null ? '—' : `${movePoints}/${maxMovePoints}`;

  // H2: уровень героя и бонус к атаке/защите его юнитов в бою (виден в любой фазе).
  const xpInfo = me.hero ? heroXpInfo(me.hero) : null;
  const level = xpInfo ? xpInfo.level : HERO_START_LEVEL_HINT;
  const bonus = level - HERO_START_LEVEL_HINT;
  const bonusText = bonus > 0 ? t('hero.bonusValue', { bonus }) : '';
  // R1: опыт и шкала прогресса до следующего уровня
  const xp = xpInfo ? xpInfo.xp : null;
  const xpNext = xpInfo ? xpInfo.nextLevelXp : null;
  const xpProgress = xpInfo ? xpInfo.xpProgress : null;
  const xpPercent = xpInfo ? xpInfo.xpPercent : 0;
  const xpText = xpInfo
    ? t('hero.xpValue', { xp: xpInfo.xp, next: xpInfo.nextLevelXp })
    : '—';
  const xpBar = xpInfo
    ? {
        value: xpInfo.xp,
        max: xpInfo.nextLevelXp,
        ratio: xpInfo.xpProgress,
        percent: xpInfo.xpPercent,
        text: xpText,
      }
    : null;

  return {
    ready: true,
    playerId,
    gold,
    goldText: gold === null ? '—' : String(gold),
    ownedMines,
    minesText: String(ownedMines),
    income,
    incomeText: income > 0 ? t('hero.incomeValue', { income }) : t('hero.incomeZero'),
    movePoints,
    movePointsText,
    level,
    levelText: String(level),
    bonus,
    bonusText,
    xp,
    xpText,
    xpNext,
    xpProgress,
    xpPercent,
    xpBar,
    skills,
    skillsEmpty: skills.length === 0,
    hp,
    hpText: hpBar ? hpBar.text : '—',
    hpBar,
    mana: manaValue,
    manaMax: maxMana,
    manaText: manaBar ? manaBar.text : '—',
    manaBar,
    army,
    total,
    armyEmpty: army.length === 0,
    armyInBattle,
  };
}
