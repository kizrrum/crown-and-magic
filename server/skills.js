// S1: каноничные навыки героя. Чистый модуль без I/O, времени и Math.random().
// Ступени навыка: 0 — не изучен, 1..3 — Базовый / Продвинутый / Эксперт.
// Хранятся лениво в hero.skills = { [id]: rank }; отсутствие поля = все ступени 0.

const SKILL_IDS = ['logistics', 'wisdom', 'leadership', 'offense'];
const SKILL_MAX_RANK = 3;
const SKILL_OPTIONS_COUNT = 2;

const LOGISTICS_MOVE_PER_RANK = 1;
const WISDOM_MANA_PER_RANK = 3;
const WISDOM_REGEN_BONUS = 1; // +1 к регену маны в end_turn при наличии навыка
const LEADERSHIP_PROC_PER_RANK = 10; // +10 процентных пунктов к Удаче и Боевому духу (m1)
const OFFENSE_ATTACK_PER_RANK = 1;
const OFFENSE_INITIATIVE_BONUS = 1; // только на 2-й и 3-й ступени, не накапливается

function normRank(value) {
  if (!Number.isInteger(value) || value < 1) return 0;
  return Math.min(SKILL_MAX_RANK, value);
}

// Ступень навыка у героя (0..3); старые снапшоты без skills дают 0.
function heroSkillRank(hero, skillId) {
  if (!hero || !hero.skills || typeof hero.skills !== 'object') return 0;
  if (!SKILL_IDS.includes(skillId)) return 0;
  return normRank(hero.skills[skillId]);
}

// Изученные навыки в каноническом порядке (для панели героя и тестов).
function heroLearnedSkills(hero) {
  return SKILL_IDS.map((id) => ({ id, rank: heroSkillRank(hero, id) })).filter(
    (skill) => skill.rank > 0
  );
}

// Доступные для повышения навыки: ступень < 3, канонический порядок.
function availableSkillIds(hero) {
  return SKILL_IDS.filter((id) => heroSkillRank(hero, id) < SKILL_MAX_RANK);
}

// Детерминированная пара вариантов для level_up: первые два доступных навыка.
function skillOptionsFor(hero) {
  return availableSkillIds(hero).slice(0, SKILL_OPTIONS_COUNT);
}

// Повышает ступень навыка на 1 (мутирует hero на клоне state). null — навык недоступен.
function raiseHeroSkill(hero, skillId) {
  if (!hero || !SKILL_IDS.includes(skillId)) return null;
  const current = heroSkillRank(hero, skillId);
  if (current >= SKILL_MAX_RANK) return null;
  if (!hero.skills || typeof hero.skills !== 'object') hero.skills = {};
  const next = current + 1;
  hero.skills[skillId] = next;
  return next;
}

function heroLogisticsBonus(hero) {
  return heroSkillRank(hero, 'logistics') * LOGISTICS_MOVE_PER_RANK;
}

function heroWisdomManaBonus(hero) {
  return heroSkillRank(hero, 'wisdom') * WISDOM_MANA_PER_RANK;
}

function heroWisdomRegenBonus(hero) {
  return heroSkillRank(hero, 'wisdom') > 0 ? WISDOM_REGEN_BONUS : 0;
}

function heroLeadershipProcBonus(hero) {
  return heroSkillRank(hero, 'leadership') * LEADERSHIP_PROC_PER_RANK;
}

function heroOffenseAttackBonus(hero) {
  return heroSkillRank(hero, 'offense') * OFFENSE_ATTACK_PER_RANK;
}

function heroOffenseInitiativeBonus(hero) {
  return heroSkillRank(hero, 'offense') >= 2 ? OFFENSE_INITIATIVE_BONUS : 0;
}

module.exports = {
  SKILL_IDS,
  SKILL_MAX_RANK,
  SKILL_OPTIONS_COUNT,
  LOGISTICS_MOVE_PER_RANK,
  WISDOM_MANA_PER_RANK,
  WISDOM_REGEN_BONUS,
  LEADERSHIP_PROC_PER_RANK,
  OFFENSE_ATTACK_PER_RANK,
  OFFENSE_INITIATIVE_BONUS,
  heroSkillRank,
  heroLearnedSkills,
  availableSkillIds,
  skillOptionsFor,
  raiseHeroSkill,
  heroLogisticsBonus,
  heroWisdomManaBonus,
  heroWisdomRegenBonus,
  heroLeadershipProcBonus,
  heroOffenseAttackBonus,
  heroOffenseInitiativeBonus,
};
