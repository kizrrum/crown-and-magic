// R1: система опыта героя (XP) — пороги уровней, опыт за сундук и бой,
// обратная совместимость старых снапшотов и отображение шкалы в панели героя.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const engine = require('../server/engine');
const battleLogic = require('../server/battle');

const ROOT = path.join(__dirname, '..');
const importPublic = (name) => import(pathToFileURL(path.join(ROOT, 'public', name)).href);
const readPublic = (name) => fs.readFileSync(path.join(ROOT, 'public', name), 'utf8');

function stateWithChestReward(reward = 'level', mutate = null) {
  const state = engine.createInitialState('xp-room');
  state.pendingReward = {
    type: 'chest',
    playerId: state.currentPlayerId,
    tileIndex: 0,
    options: ['gold', 'level'],
    gold: engine.CHEST_GOLD_REWARD,
    levels: engine.CHEST_LEVEL_REWARD,
  };
  if (mutate) mutate(state);
  const result = engine.applyAction(state, state.currentPlayerId, {
    type: 'choose_chest_reward',
    reward,
  });
  assert.equal(result.ok, true, result.reason);
  return result.state;
}

test('R1: пороги уровней и хелперы опыта на сервере', () => {
  assert.deepEqual(engine.XP_THRESHOLDS, [0, 100, 250, 450, 700]);
  assert.equal(engine.XP_LEVEL_STEP, 300);
  assert.equal(engine.CHEST_XP_REWARD, 100);
  assert.equal(engine.BATTLE_XP_MIN, 15);

  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 7, 8].map((lvl) => engine.xpThresholdForLevel(lvl)),
    [0, 100, 250, 450, 700, 1000, 1300, 1600]
  );
  assert.equal(engine.xpThresholdForLevel(0), 0);
  assert.equal(engine.xpThresholdForLevel('bad'), 0);

  const cases = [
    [0, 1],
    [40, 1],
    [99, 1],
    [100, 2],
    [249, 2],
    [250, 3],
    [449, 3],
    [450, 4],
    [699, 4],
    [700, 5],
    [999, 5],
    [1000, 6],
    [1300, 7],
    [1600, 8],
  ];
  for (const [xp, level] of cases) {
    assert.equal(engine.levelForXp(xp), level, `xp=${xp}`);
  }
  assert.equal(engine.levelForXp(-50), 1);
  assert.equal(engine.levelForXp(undefined), 1);

  const info = engine.heroLevelInfo({ xp: 40, level: 1 });
  assert.equal(info.level, 1);
  assert.equal(info.xp, 40);
  assert.equal(info.nextLevelXp, 100);
  assert.equal(info.xpProgress, 0.4);
  assert.equal(info.xpPercent, 40);

  const info2 = engine.heroLevelInfo({ xp: 400, level: 3 });
  assert.equal(info2.level, 3);
  assert.equal(info2.currentLevelXp, 250);
  assert.equal(info2.nextLevelXp, 450);
  assert.equal(info2.xpProgress, 0.75);
});

test('R1: стартовый герой без hero.xp и фолбэк старых снапшотов', () => {
  const state = engine.createInitialState('xp-start');
  for (const player of state.players) {
    assert.equal(Object.prototype.hasOwnProperty.call(player.hero, 'xp'), false);
    assert.equal(player.hero.level, 1);
    assert.equal(engine.heroXp(player.hero), 0);
  }

  // Старый снапшот без xp: (level - 1) * 100, уровень не понижается.
  assert.equal(engine.heroXp({ level: 1 }), 0);
  assert.equal(engine.heroXp({ level: 2 }), 100);
  assert.equal(engine.heroXp({ level: 3 }), 200);
  assert.equal(engine.heroXp({ level: 4 }), 300);
  assert.equal(engine.heroXp({}), 0);
  assert.equal(engine.heroXp({ level: 0 }), 0);
  assert.equal(engine.heroXp({ level: 'bad' }), 0);

  const legacy3 = engine.heroLevelInfo({ level: 3 });
  assert.equal(legacy3.xp, 200);
  assert.equal(legacy3.level, 3);
});

test('R1: выбор «Опыт» в сундуке даёт +100 XP и пересчитывает уровень', () => {
  const first = stateWithChestReward('level');
  const hero1 = first.players[0].hero;
  assert.equal(hero1.xp, 100);
  assert.equal(hero1.level, 2);

  // Совместимость H2: каждый сундук с опытом гарантирует +1 уровень,
  // даже если +100 XP ещё не дотянули до следующего порога.
  const second = stateWithChestReward('level', (state) => {
    state.players[0].hero.xp = 100;
    state.players[0].hero.level = 2;
  });
  assert.equal(second.players[0].hero.xp, 200);
  assert.equal(second.players[0].hero.level, 3);

  const third = stateWithChestReward('level', (state) => {
    state.players[0].hero.xp = 200;
    state.players[0].hero.level = 3;
  });
  assert.equal(third.players[0].hero.xp, 300);
  assert.equal(third.players[0].hero.level, 4);

  const gold = stateWithChestReward('gold');
  assert.equal(gold.players[0].gold, engine.createInitialState('g').players[0].gold + 300);
  assert.equal(Object.prototype.hasOwnProperty.call(gold.players[0].hero, 'xp'), false);

  // Старый снапшот без xp: фолбэк (level - 1) * 100 + 100, уровень растёт как раньше.
  const legacy = stateWithChestReward('level', (state) => {
    state.players[0].hero.level = 3;
    delete state.players[0].hero.xp;
  });
  assert.equal(legacy.players[0].hero.xp, 300);
  assert.equal(legacy.players[0].hero.level, 4);

  const legacyHigh = stateWithChestReward('level', (state) => {
    state.players[0].hero.level = 4;
    delete state.players[0].hero.xp;
  });
  assert.equal(legacyHigh.players[0].hero.xp, 400);
  assert.equal(legacyHigh.players[0].hero.level, 5);
});

test('R1: stacksTotalHp и опыт за победу над нейтралами', () => {
  assert.equal(battleLogic.stacksTotalHp([{ type: 'pikeman', count: 10 }]), 50);
  assert.equal(
    battleLogic.stacksTotalHp([
      { type: 'goblin', count: 5 },
      { type: 'archer', count: 2 },
    ]),
    23
  );
  assert.equal(battleLogic.stacksTotalHp([{ type: 'unknown', count: 2 }]), 2);
  assert.equal(battleLogic.stacksTotalHp(null), 0);
  assert.equal(battleLogic.stacksTotalHp([{ type: 'goblin', count: 0 }]), 0);

  const state = engine.createInitialState('xp-neutral');
  state.phase = 'battle';
  const mixedIndex = 3 * state.map.width + 8; // (8, 3): goblin 5 + archer 2 = 23 HP
  const battle = {
    attackerId: 'p1',
    defenderId: 'neutral',
    monsterTileIndex: mixedIndex,
    units: [],
  };
  assert.equal(engine.battleXpReward(state, battle, 'p1'), 23);

  const next = engine.finishBattle(state, battle, 'attacker_wins');
  const hero = next.players[0].hero;
  assert.equal(next.phase, 'adventure');
  assert.equal(next.battle, null);
  assert.equal(next.map.tiles[mixedIndex].monster, null);
  assert.equal(hero.pos.x, 8);
  assert.equal(hero.pos.y, 3);
  assert.equal(hero.xp, 23);
  assert.equal(hero.level, 1);

  // Минимум 15 XP: одиночный goblin 3 (9 HP) -> 15 XP.
  const small = engine.createInitialState('xp-min');
  small.phase = 'battle';
  const goblinIndex = 2 * small.map.width + 4; // (4, 2): goblin 3
  const smallBattle = {
    attackerId: 'p1',
    defenderId: 'neutral',
    monsterTileIndex: goblinIndex,
    units: [],
  };
  assert.equal(engine.battleXpReward(small, smallBattle, 'p1'), 15);
  const smallNext = engine.finishBattle(small, smallBattle, 'attacker_wins');
  assert.equal(smallNext.players[0].hero.xp, 15);
  assert.equal(smallNext.players[0].hero.level, 1);

  // Опыт с прошлых побед суммируется и поднимает уровень при переходе порога.
  const near = engine.createInitialState('xp-levelup');
  near.phase = 'battle';
  near.players[0].hero.xp = 90;
  near.players[0].hero.level = 1;
  const nearNext = engine.finishBattle(near, battle, 'attacker_wins');
  assert.equal(nearNext.players[0].hero.xp, 113);
  assert.equal(nearNext.players[0].hero.level, 2);
});

test('R1: опыт в PvP-бою получает победитель (и при победе защитника)', () => {
  const state = engine.createInitialState('xp-pvp');
  state.phase = 'battle';
  const battle = { attackerId: 'p1', defenderId: 'p2', units: [] };
  const reward = engine.battleXpReward(state, battle, 'p1');
  assert.equal(reward, 50); // 10 пикинёров p2 × 5 HP

  const attackerWin = engine.finishBattle(state, battle, 'attacker_wins');
  assert.equal(attackerWin.phase, 'gameOver');
  assert.equal(attackerWin.winnerId, 'p1');
  assert.equal(attackerWin.players[0].hero.xp, 50);
  assert.equal(attackerWin.players[0].hero.level, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(attackerWin.players[1].hero, 'xp'), false);

  const defenderWin = engine.finishBattle(state, battle, 'defender_wins');
  assert.equal(defenderWin.phase, 'gameOver');
  assert.equal(defenderWin.winnerId, 'p2');
  assert.equal(defenderWin.players[1].hero.xp, 50);
  assert.equal(defenderWin.players[1].hero.level, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(defenderWin.players[0].hero, 'xp'), false);

  // Победа над вражеским героем тоже поднимает уровень при переходе порога.
  const near = engine.createInitialState('xp-pvp-levelup');
  near.phase = 'battle';
  near.players[0].hero.xp = 80;
  near.players[0].hero.level = 1;
  near.players[0].hero.army = [{ type: 'pikeman', count: 10 }];
  near.players[1].hero.army = [{ type: 'pikeman', count: 8 }]; // 40 HP
  const next = engine.finishBattle(near, battle, 'attacker_wins');
  assert.equal(next.players[0].hero.xp, 120);
  assert.equal(next.players[0].hero.level, 2);
});

test('R1: клиентская view-model шкалы опыта и совместимость со старыми снапшотами', async () => {
  const heroView = await importPublic('hero_view.js');
  const i18n = await importPublic('i18n.js');

  // Пороги синхронны с сервером.
  assert.deepEqual(heroView.HERO_XP_THRESHOLDS, engine.XP_THRESHOLDS);
  assert.equal(heroView.HERO_XP_LEVEL_STEP, engine.XP_LEVEL_STEP);
  for (const level of [1, 2, 3, 4, 5, 6, 9]) {
    assert.equal(heroView.heroXpThresholdForLevel(level), engine.xpThresholdForLevel(level));
  }
  for (const xp of [0, 40, 99, 100, 249, 250, 449, 450, 699, 700, 1000, 1550]) {
    assert.equal(heroView.heroLevelForXp(xp), engine.levelForXp(xp));
  }

  const state = engine.createInitialState('xp-view');
  state.players[0].hero.xp = 40;
  state.players[0].hero.level = 1;
  const view = heroView.getHeroView(state, 'p1');
  assert.equal(view.level, 1);
  assert.equal(view.xp, 40);
  assert.equal(view.xpNext, 100);
  assert.equal(view.xpProgress, 0.4);
  assert.equal(view.xpPercent, 40);
  assert.equal(view.xpText, '40 / 100');
  assert.equal(view.xpBar.value, 40);
  assert.equal(view.xpBar.max, 100);
  assert.equal(view.xpBar.percent, 40);

  // Старый снапшот без hero.xp: фолбэк (level - 1) * 100, уровень сохраняется.
  const legacyState = engine.createInitialState('xp-view-legacy');
  legacyState.players[0].hero.level = 3;
  delete legacyState.players[0].hero.xp;
  const legacyView = heroView.getHeroView(legacyState, 'p1');
  assert.equal(legacyView.level, 3);
  assert.equal(legacyView.xp, 200);
  assert.equal(legacyView.xpNext, 450);
  assert.equal(legacyView.xpText, '200 / 450');
  assert.equal(legacyView.xpProgress, 0);

  // Уведомление о новом уровне после боя.
  const before = engine.createInitialState('xp-notify');
  const after = engine.createInitialState('xp-notify');
  after.players[0].hero.xp = 100;
  after.players[0].hero.level = 2;
  assert.deepEqual(heroView.newlyGainedHeroLevels(before, after), [
    { playerId: 'p1', from: 1, to: 2, levels: 1 },
  ]);
  assert.deepEqual(heroView.newlyGainedHeroLevels(null, after), []);
  assert.deepEqual(heroView.newlyGainedHeroLevels(before, before), []);

  // Локализация RU/EN.
  assert.equal(i18n.hasKey('ru', 'hero.xp'), true);
  assert.equal(i18n.hasKey('en', 'hero.xp'), true);
  assert.equal(i18n.hasKey('ru', 'hero.xpAria'), true);
  assert.equal(i18n.hasKey('en', 'hero.xpAria'), true);
  assert.equal(i18n.hasKey('ru', 'hero.levelUpToast'), true);
  assert.equal(i18n.hasKey('en', 'hero.levelUpToast'), true);
  assert.equal(i18n.t('hero.xpValue', { xp: 40, next: 100 }, 'ru'), '40 / 100');
  assert.equal(i18n.t('hero.xpValue', { xp: 40, next: 100 }, 'en'), '40 / 100');
  assert.match(i18n.t('hero.levelUpToast', { level: 2 }, 'ru'), /уровень/i);
  assert.match(i18n.t('hero.levelUpToast', { level: 2 }, 'en'), /level up/i);
  assert.match(i18n.t('hero.levelUpLog', { player: 'p1', level: 2 }, 'ru'), /p1.*2/);
  assert.match(i18n.t('hero.levelUpLog', { player: 'p1', level: 2 }, 'en'), /p1.*2/);
});

test('R1: разметка, стили и проводка клиента для шкалы опыта', () => {
  const html = readPublic('index.html');
  const css = readPublic('style.css');
  const client = readPublic('client.js');

  assert.match(html, /id="hero-xp"/);
  assert.match(html, /id="hero-xp-bar"[^>]*role="progressbar"/);
  assert.match(html, /id="hero-xp-fill"/);
  assert.match(html, /id="hero-xp-text"/);
  assert.match(html, /id="hero-xp-label"[^>]*>Опыт:</);
  assert.match(html, /id="hero-level"/);

  assert.match(css, /\.hero-xp\s*\{/);
  assert.match(css, /\.hero-xp-track\s*\{/);
  assert.match(css, /\.stat-bar-fill--xp\s*\{/);
  assert.match(css, /\.hero-xp-text\s*\{/);

  assert.match(client, /newlyGainedHeroLevels/);
  assert.match(client, /getElementById\('hero-xp-bar'\)/);
  assert.match(client, /getElementById\('hero-xp-fill'\)/);
  assert.match(client, /getElementById\('hero-xp-text'\)/);
  assert.match(client, /setTextById\('hero-xp-label', 'hero\.xp'\)/);
  assert.match(client, /setAttrById\('hero-xp-bar', 'aria-label', 'hero\.xpAria'\)/);
  assert.match(client, /function notifyHeroLevelUps/);
  assert.match(client, /payload\.finalBattle[\s\S]*notifyHeroLevelUps/);
  assert.match(client, /notifyHeroLevelUps\(beforeGameOverState, finalState\)/);
  assert.match(client, /hero\.levelUpToast/);
  assert.match(client, /hero\.levelUpLog/);
});
