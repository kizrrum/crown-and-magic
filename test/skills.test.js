// S1: каноничная система навыков героя — ленивое хранение, выбор при уровне,
// эффекты навыков, мягкий гейт для старых сценариев, ИИ и клиентская view-model.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const engine = require('../server/engine');
const battleLogic = require('../server/battle');
const ai = require('../server/ai');
const skills = require('../server/skills');

const ROOT = path.join(__dirname, '..');
const importPublic = (name) => import(pathToFileURL(path.join(ROOT, 'public', name)).href);
const readPublic = (name) => fs.readFileSync(path.join(ROOT, 'public', name), 'utf8');

function stateWithChest(mutate = null) {
  const state = engine.createInitialState('s1-chest');
  state.pendingReward = {
    type: 'chest',
    playerId: state.currentPlayerId,
    tileIndex: 0,
    options: ['gold', 'level'],
    gold: engine.CHEST_GOLD_REWARD,
    levels: engine.CHEST_LEVEL_REWARD,
  };
  if (mutate) mutate(state);
  return state;
}

function chooseChestLevel(state) {
  const result = engine.applyAction(state, 'p1', {
    type: 'choose_chest_reward',
    reward: 'level',
  });
  assert.equal(result.ok, true, result.reason);
  return result.state;
}

test('S1: навыки ленивые, ступени 0..3, детерминированные пары вариантов', () => {
  assert.deepEqual(skills.SKILL_IDS, ['logistics', 'wisdom', 'leadership', 'offense']);
  assert.equal(skills.SKILL_MAX_RANK, 3);
  assert.equal(skills.SKILL_OPTIONS_COUNT, 2);

  const state = engine.createInitialState('s1-lazy');
  for (const player of state.players) {
    assert.equal(Object.prototype.hasOwnProperty.call(player.hero, 'skills'), false);
    assert.equal(skills.heroSkillRank(player.hero, 'logistics'), 0);
    assert.equal(skills.heroSkillRank(player.hero, 'bad'), 0);
    assert.deepEqual(skills.heroLearnedSkills(player.hero), []);
  }

  const hero = { skills: { logistics: 2, wisdom: 'bad', offense: 99, unknown: 1 } };
  assert.equal(skills.heroSkillRank(hero, 'logistics'), 2);
  assert.equal(skills.heroSkillRank(hero, 'wisdom'), 0);
  assert.equal(skills.heroSkillRank(hero, 'offense'), 3);
  assert.deepEqual(skills.heroLearnedSkills(hero), [
    { id: 'logistics', rank: 2 },
    { id: 'offense', rank: 3 },
  ]);
  assert.deepEqual(skills.skillOptionsFor(hero), ['logistics', 'wisdom']);

  const fresh = {};
  assert.deepEqual(skills.skillOptionsFor(fresh), ['logistics', 'wisdom']);
  assert.equal(skills.raiseHeroSkill(fresh, 'logistics'), 1);
  assert.deepEqual(fresh.skills, { logistics: 1 });
  assert.equal(skills.raiseHeroSkill(fresh, 'logistics'), 2);
  assert.equal(skills.raiseHeroSkill(fresh, 'logistics'), 3);
  assert.equal(skills.raiseHeroSkill(fresh, 'logistics'), null);
  assert.equal(skills.raiseHeroSkill(fresh, 'bad'), null);

  const allMax = {
    skills: { logistics: 3, wisdom: 3, leadership: 3, offense: 3 },
  };
  assert.deepEqual(skills.skillOptionsFor(allMax), []);
});

test('S1: сундук «Опыт» открывает level_up, choose_skill повышает навык', () => {
  const afterChest = chooseChestLevel(stateWithChest());
  const hero = afterChest.players[0].hero;
  assert.equal(hero.level, 2);
  assert.equal(hero.xp, 100);
  assert.equal(afterChest.pendingReward.type, 'level_up');
  assert.equal(afterChest.pendingReward.playerId, 'p1');
  assert.deepEqual(afterChest.pendingReward.options, ['logistics', 'wisdom']);
  assert.equal(afterChest.pendingReward.remaining, 1);

  // Пока висит выбор навыка, чужой choose_chest_reward отклоняется старым кодом.
  const badChest = engine.applyAction(afterChest, 'p1', {
    type: 'choose_chest_reward',
    reward: 'gold',
  });
  assert.equal(badChest.ok, false);
  assert.equal(badChest.reason, 'no_pending_reward');

  const picked = engine.applyAction(afterChest, 'p1', {
    type: 'choose_skill',
    skill: 'wisdom',
  });
  assert.equal(picked.ok, true, picked.reason);
  assert.deepEqual(picked.state.players[0].hero.skills, { wisdom: 1 });
  assert.equal(picked.state.pendingReward, null);
  assert.equal(picked.state.actionSeq, afterChest.actionSeq + 1);

  // Нельзя выбрать навык вне options или при отсутствии level_up.
  const wrongSkill = engine.applyAction(afterChest, 'p1', {
    type: 'choose_skill',
    skill: 'offense',
  });
  assert.equal(wrongSkill.ok, false);
  assert.equal(wrongSkill.reason, 'bad_action');
  const noPending = engine.applyAction(picked.state, 'p1', {
    type: 'choose_skill',
    skill: 'offense',
  });
  assert.equal(noPending.ok, false);
  assert.equal(noPending.reason, 'no_pending_reward');
});

test('S1: мягкий гейт — старые end_turn/move_hero сами закрывают выбор навыка', () => {
  const afterChest = chooseChestLevel(stateWithChest());
  const ended = engine.applyAction(afterChest, 'p1', { type: 'end_turn' });
  assert.equal(ended.ok, true, ended.reason);
  assert.equal(ended.state.currentPlayerId, 'p2');
  assert.equal(ended.state.pendingReward, null);
  assert.deepEqual(ended.state.players[0].hero.skills, { logistics: 1 });
  // Автовыбор не добавляет отдельный actionSeq: только сам end_turn.
  assert.equal(ended.state.actionSeq, afterChest.actionSeq + 1);

  const afterChest2 = chooseChestLevel(stateWithChest());
  const moved = engine.applyAction(afterChest2, 'p1', {
    type: 'move_hero',
    to: { x: 2, y: 1 },
  });
  assert.equal(moved.ok, true, moved.reason);
  assert.deepEqual(moved.state.players[0].hero.pos, { x: 2, y: 1 });
  assert.deepEqual(moved.state.players[0].hero.skills, { logistics: 1 });
  assert.equal(moved.state.pendingReward, null);
  assert.equal(moved.state.actionSeq, afterChest2.actionSeq + 1);

  // Сундук по-прежнему жёстко блокирует прочие действия.
  const chest = stateWithChest();
  const blocked = engine.applyAction(chest, 'p1', { type: 'end_turn' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'reward_pending');
});

test('S1: бой с нейтралами, мультиуровень и исчерпание всех навыков', () => {
  const state = engine.createInitialState('s1-battle');
  state.phase = 'battle';
  state.players[0].hero.xp = 690;
  state.players[0].hero.level = 4;
  const tile = state.map.tiles.find((t) => t.object === 'monster');
  tile.monster = { type: 'pikeman', count: 100 }; // 500 HP -> 500 XP
  const battle = {
    attackerId: 'p1',
    defenderId: 'neutral',
    monsterTileIndex: state.map.tiles.indexOf(tile),
    units: [],
  };
  const next = engine.finishBattle(state, battle, 'attacker_wins');
  const hero = next.players[0].hero;
  assert.equal(next.phase, 'adventure');
  assert.equal(hero.level, 6);
  assert.equal(hero.xp, 1190);
  assert.equal(next.pendingReward.type, 'level_up');
  assert.equal(next.pendingReward.remaining, 2);

  let step = engine.applyAction(next, 'p1', { type: 'choose_skill', skill: 'logistics' });
  assert.equal(step.ok, true, step.reason);
  assert.equal(step.state.pendingReward.type, 'level_up');
  assert.equal(step.state.pendingReward.remaining, 1);
  assert.equal(step.state.players[0].hero.skills.logistics, 1);

  step = engine.applyAction(step.state, 'p1', { type: 'choose_skill', skill: 'logistics' });
  assert.equal(step.ok, true, step.reason);
  assert.equal(step.state.pendingReward, null);
  assert.equal(step.state.players[0].hero.skills.logistics, 2);

  // Если навыки уже максимальны, level_up не создаётся.
  const capped = engine.createInitialState('s1-capped');
  capped.phase = 'battle';
  capped.players[0].hero.skills = {
    logistics: 3,
    wisdom: 3,
    leadership: 3,
    offense: 3,
  };
  const cappedTile = capped.map.tiles.find((t) => t.object === 'monster');
  assert.equal(cappedTile !== undefined, true);
  const cappedBattle = {
    attackerId: 'p1',
    defenderId: 'neutral',
    monsterTileIndex: capped.map.tiles.indexOf(cappedTile),
    units: [],
  };
  const cappedNext = engine.finishBattle(capped, cappedBattle, 'attacker_wins');
  assert.equal(cappedNext.pendingReward, null);
});

test('S1: PvP завершает партию без выбора навыка; choose_skill бота — первый вариант', () => {
  const state = engine.createInitialState('s1-pvp');
  state.phase = 'battle';
  state.players[0].hero.xp = 80;
  state.players[0].hero.level = 1;
  const battle = { attackerId: 'p1', defenderId: 'p2', units: [] };
  const next = engine.finishBattle(state, battle, 'attacker_wins');
  assert.equal(next.phase, 'gameOver');
  assert.equal(next.winnerId, 'p1');
  assert.equal(next.pendingReward, null);
  assert.equal(next.players[0].hero.level, 2);

  const aiState = engine.createInitialState('s1-ai');
  aiState.pendingReward = {
    type: 'level_up',
    playerId: 'p2',
    options: ['wisdom', 'offense'],
    remaining: 1,
  };
  const action = ai.chooseAiAdventureAction(aiState, 'p2');
  assert.deepEqual(action, { type: 'choose_skill', skill: 'wisdom' });

  aiState.currentPlayerId = 'p2';
  const applied = engine.applyAction(aiState, 'p2', action);
  assert.equal(applied.ok, true, applied.reason);
  assert.deepEqual(applied.state.players[1].hero.skills, { wisdom: 1 });
  assert.equal(applied.state.pendingReward, null);
});

test('S1: эффекты Логистики, Мудрости, Нападения и Лидерства', () => {
  const s = engine.createInitialState('s1-effects');
  const hero = s.players[0].hero;
  assert.equal(engine.heroMaxMovePoints(hero), engine.MAX_MOVE_POINTS);
  assert.equal(engine.heroMaxMana(hero), 9);

  hero.skills = { logistics: 2, wisdom: 2 };
  assert.equal(engine.heroMaxMovePoints(hero), 10);
  assert.equal(engine.heroMaxMana(hero), 15);
  hero.movePoints = 1;
  hero.mana = 2;
  const ended = engine.applyAction(s, 'p1', { type: 'end_turn' });
  assert.equal(ended.ok, true, ended.reason);
  assert.equal(ended.state.players[0].hero.movePoints, 10);
  assert.equal(ended.state.players[0].hero.mana, 5); // 2 + 2 + 1 за Мудрость

  const nearCap = engine.createInitialState('s1-mana-cap');
  nearCap.players[0].hero.skills = { wisdom: 1 };
  nearCap.players[0].hero.mana = 14;
  const capped = engine.applyAction(nearCap, 'p1', { type: 'end_turn' });
  assert.equal(capped.state.players[0].hero.mana, 12);

  const b = engine.createInitialState('s1-offense');
  b.players[0].hero.skills = { offense: 1 };
  const tile = b.map.tiles.find((t) => t.object === 'monster');
  let created = battleLogic.createBattle(b, 'p1', 'neutral', tile);
  let pikeman = created.units.find((u) => u.owner === 'p1' && u.type === 'pikeman');
  assert.equal(pikeman.attack, 6);
  assert.equal(pikeman.initiative, 6);

  b.players[0].hero.skills = { offense: 2 };
  created = battleLogic.createBattle(b, 'p1', 'neutral', tile);
  pikeman = created.units.find((u) => u.owner === 'p1' && u.type === 'pikeman');
  assert.equal(pikeman.attack, 7);
  assert.equal(pikeman.initiative, 7);

  b.players[0].hero.skills = { offense: 3 };
  created = battleLogic.createBattle(b, 'p1', 'neutral', tile);
  pikeman = created.units.find((u) => u.owner === 'p1' && u.type === 'pikeman');
  assert.equal(pikeman.attack, 8);
  assert.equal(pikeman.initiative, 7);

  const m = engine.createInitialState('s1-leadership');
  m.players[0].hero.skills = { leadership: 2 };
  const baseBattle = battleLogic.createBattle(m, 'p1', 'neutral', tile);
  assert.equal(baseBattle.m1, undefined);
  const m1Battle = battleLogic.createBattle(m, 'p1', 'neutral', tile, { rules: 'm1' });
  assert.equal(m1Battle.m1.procBonus.p1, 20);
  m.players[0].hero.artifacts = ['amulet'];
  const amuletBattle = battleLogic.createBattle(m, 'p1', 'neutral', tile, { rules: 'm1' });
  assert.equal(amuletBattle.m1.procBonus.p1, 35);
});

test('S1: клиентская view-model навыков, карточек выбора и локализация', async () => {
  const heroView = await importPublic('hero_view.js');
  const rewardView = await importPublic('reward_view.js');
  const i18n = await importPublic('i18n.js');

  const state = engine.createInitialState('s1-view');
  state.players[0].hero.skills = { logistics: 2, wisdom: 1, offense: 2 };
  state.players[0].hero.movePoints = 8;
  state.players[0].hero.mana = 9;
  const view = heroView.getHeroView(state, 'p1');
  assert.equal(view.skills.length, 3);
  assert.deepEqual(view.skills.map((s) => [s.id, s.rank]), [
    ['logistics', 2],
    ['wisdom', 1],
    ['offense', 2],
  ]);
  assert.equal(view.skills[0].rankLabel, 'Продвинутый');
  assert.match(view.skills[2].extra, /инициатив/i);
  assert.equal(view.movePointsText, '8/10');
  assert.equal(view.manaMax, 12);
  assert.equal(heroView.heroMaxMovePoints(state.players[0].hero), 10);
  assert.equal(heroView.heroMaxMana(state.players[0].hero), 12);
  assert.deepEqual(
    heroView.heroSkillOptions({ skills: { logistics: 3, wisdom: 1 } }),
    ['wisdom', 'leadership']
  );

  const legacy = engine.createInitialState('s1-view-legacy');
  const legacyView = heroView.getHeroView(legacy, 'p1');
  assert.deepEqual(legacyView.skills, []);
  assert.equal(legacyView.skillsEmpty, true);
  assert.equal(legacyView.manaMax, 9);

  state.pendingReward = {
    type: 'level_up',
    playerId: 'p1',
    options: ['logistics', 'wisdom'],
    remaining: 1,
  };
  const reward = rewardView.getRewardView(state, 'p1');
  assert.equal(reward.visible, true);
  assert.equal(reward.kind, 'level_up');
  assert.match(reward.prompt, /Выберите навык/);
  assert.equal(reward.skills.length, 2);
  assert.equal(reward.skills[0].id, 'logistics');
  assert.equal(reward.skills[0].rank, 3);
  assert.equal(reward.skills[0].rankLabel, 'Эксперт');
  assert.equal(reward.skills[1].rank, 2);
  assert.equal(reward.skills[1].rankLabel, 'Продвинутый');
  assert.match(reward.skills[1].effect, /\+6/);

  assert.equal(i18n.hasKey('ru', 'reward.levelUpPrompt'), true);
  assert.equal(i18n.hasKey('en', 'reward.levelUpPrompt'), true);
  assert.equal(i18n.hasKey('ru', 'skill.logistics'), true);
  assert.equal(i18n.hasKey('en', 'skill.logistics'), true);
  assert.equal(i18n.t('skill.rank.2', {}, 'ru'), 'Продвинутый');
  assert.equal(i18n.t('skill.rank.2', {}, 'en'), 'Advanced');
  assert.equal(i18n.t('action.choose_skill', {}, 'ru'), 'Выбран навык');
  assert.equal(i18n.t('action.choose_skill', {}, 'en'), 'Skill chosen');
  const en = i18n.dictionaryFor('en');
  assert.equal(Object.values(en).some((text) => /[А-Яа-яЁё]/.test(String(text))), false);
});

test('S1: разметка, стили, ИИ и проводка клиента для навыков', async () => {
  const html = readPublic('index.html');
  const css = readPublic('style.css');
  const client = readPublic('client.js');
  const messages = await importPublic('messages_ru.js');

  assert.match(html, /id="reward-skills"/);
  assert.match(html, /id="hero-skills"/);
  assert.match(html, /id="hero-skills-list"/);
  assert.match(html, /id="reward-gold"/);
  assert.match(html, /id="reward-level"/);

  assert.match(css, /\.reward-skills\s*\{/);
  assert.match(css, /\.reward-skill-card\s*\{/);
  assert.match(css, /\.hero-skill-badge\s*\{/);

  assert.match(client, /kind === 'level_up'/);
  assert.match(client, /function chooseSkill/);
  assert.match(client, /type: 'choose_skill'/);
  assert.match(client, /getElementById\('reward-skills'\)/);
  assert.match(client, /getElementById\('hero-skills-list'\)/);
  assert.match(client, /hero-skill-badge/);
  assert.match(client, /view\.manaMax/);

  assert.equal(messages.actionPhrase({ type: 'choose_skill', skill: 'wisdom' }), 'Выбран навык');
  assert.equal(
    typeof ai.chooseAiAdventureAction(engine.createInitialState('s1-ai-static'), 'p2'),
    'object'
  );
});
