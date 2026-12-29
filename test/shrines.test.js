// Ступень M2: древние святилища и постоянные артефакты.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const engine = require('../server/engine');
const battle = require('../server/battle');
const ai = require('../server/ai');

const { SHRINE_TILES, ARTIFACT_IDS, MAX_MOVE_POINTS } = engine;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function heroOf(state, playerId) {
  return state.players.find((p) => p.id === playerId).hero;
}

// Переносит героя на соседнюю клетку без изменения остального состояния —
// так тестируется именно наезд на святилище, а не длинный маршрут.
function moveFrom(state, playerId, from, to) {
  const next = clone(state);
  next.currentPlayerId = playerId;
  next.phase = 'adventure';
  next.battle = null;
  next.pendingReward = null;
  const hero = heroOf(next, playerId);
  hero.pos = { x: from.x, y: from.y };
  if (!Number.isInteger(hero.movePoints)) hero.movePoints = MAX_MOVE_POINTS;
  const result = engine.applyAction(next, playerId, { type: 'move_hero', to });
  assert.equal(result.ok, true, result.reason);
  return result.state;
}

function cleanMap(state) {
  const next = clone(state);
  for (const tile of next.map.tiles) {
    if (tile.object !== 'town' && tile.object !== 'shrine') tile.object = null;
    tile.monster = null;
    tile.owner = null;
  }
  return next;
}

// Карта без всех объектов, кроме городов: удобно для точной расстановки целей ИИ.
function bareMap(state) {
  const next = cleanMap(state);
  for (const tile of next.map.tiles) {
    if (tile.object !== 'town') tile.object = null;
  }
  return next;
}

function battleWith({ p1 = [], p2 = [], level1 = 1, level2 = 1, rules, army1, army2 } = {}) {
  const state = cleanMap(engine.createInitialState('shrines-battle'));
  const hero1 = heroOf(state, 'p1');
  const hero2 = heroOf(state, 'p2');
  hero1.pos = { x: 1, y: 1 };
  hero2.pos = { x: 22, y: 16 };
  hero1.level = level1;
  hero2.level = level2;
  hero1.artifacts = p1.slice();
  hero2.artifacts = p2.slice();
  if (army1) hero1.army = army1;
  if (army2) hero2.army = army2;
  const tile = cleanMap(engine.createInitialState('shrines-neutral')).map.tiles[4 * 24 + 4];
  tile.object = 'monster';
  tile.monster = { type: 'goblin', count: 10 };
  return { state, tile };
}

test('M2: карта содержит 4 святилища на свободной траве, симметрично и без новых полей тайла', () => {
  const state = engine.createInitialState('shrines-map');
  const shrines = state.map.tiles.filter((tile) => tile.object === 'shrine');
  assert.equal(shrines.length, 4);
  assert.deepEqual(
    shrines.map((tile) => [tile.x, tile.y]),
    [
      [6, 2],
      [4, 8],
      [19, 9],
      [17, 15],
    ]
  );
  for (const tile of state.map.tiles) {
    if (tile.object !== 'shrine') continue;
    assert.equal(tile.terrain, 'grass');
    assert.equal(tile.owner, null);
    assert.equal(tile.monster, null);
    assert.deepEqual(Object.keys(tile).sort(), [
      'monster',
      'object',
      'owner',
      'terrain',
      'x',
      'y',
    ]);
  }
  for (const pos of SHRINE_TILES) {
    const mirror = state.map.tiles[(17 - pos.y) * 24 + (23 - pos.x)];
    assert.equal(mirror.object, 'shrine');
  }
});

test('M2: стартовый герой не получает новых полей артефактов, старые снапшоты читаются', () => {
  const state = engine.createInitialState('shrines-fresh');
  for (const player of state.players) {
    assert.equal('artifacts' in player.hero, false);
    assert.equal('visitedShrines' in player.hero, false);
  }
  const oldHero = heroOf(clone(state), 'p1');
  assert.deepEqual(engine.heroArtifactsOf(oldHero), []);
  assert.equal(engine.heroMaxMovePoints(oldHero), 8);
  assert.equal(engine.heroHasVisitedShrine(oldHero, 54), false);
});

test('M2: наезд на святилище детерминированно даёт Клинок ярости, вход не мутируется', () => {
  const state = cleanMap(engine.createInitialState('shrines-first'));
  const before = clone(state);
  const next = moveFrom(state, 'p1', { x: 6, y: 1 }, { x: 6, y: 2 });
  assert.deepEqual(state, before);
  assert.deepEqual(heroOf(next, 'p1').artifacts, ['blade']);
  assert.deepEqual(heroOf(next, 'p1').visitedShrines, [2 * 24 + 6]);
  assert.equal(next.map.tiles[2 * 24 + 6].object, 'shrine');
  assert.equal(heroOf(next, 'p1').movePoints, 7);

  const again = moveFrom(state, 'p1', { x: 6, y: 1 }, { x: 6, y: 2 });
  assert.deepEqual(heroOf(again, 'p1').artifacts, heroOf(next, 'p1').artifacts);
});

test('M2: повторное посещение того же святилища не выдаёт второй артефакт', () => {
  const first = moveFrom(cleanMap(engine.createInitialState('shrines-repeat')), 'p1', { x: 6, y: 1 }, { x: 6, y: 2 });
  const second = moveFrom(first, 'p1', { x: 6, y: 1 }, { x: 6, y: 2 });
  assert.deepEqual(heroOf(second, 'p1').artifacts, ['blade']);
  assert.deepEqual(heroOf(second, 'p1').visitedShrines, [54]);
});

test('M2: четыре разных святилища выдают артефакты в фиксированном порядке', () => {
  let state = cleanMap(engine.createInitialState('shrines-order'));
  const steps = [
    [{ x: 6, y: 1 }, { x: 6, y: 2 }],
    [{ x: 17, y: 14 }, { x: 17, y: 15 }],
    [{ x: 4, y: 7 }, { x: 4, y: 8 }],
    [{ x: 19, y: 8 }, { x: 19, y: 9 }],
  ];
  for (const [from, to] of steps) state = moveFrom(state, 'p1', from, to);
  assert.deepEqual(heroOf(state, 'p1').artifacts, ARTIFACT_IDS);
  assert.deepEqual(heroOf(state, 'p1').visitedShrines, [54, 377, 196, 235]);
});

test('M2: после сбора всех артефактов новое святилище только помечается посещённым', () => {
  const state = cleanMap(engine.createInitialState('shrines-all'));
  const hero = heroOf(state, 'p1');
  hero.artifacts = ARTIFACT_IDS.slice();
  const next = moveFrom(state, 'p1', { x: 6, y: 1 }, { x: 6, y: 2 });
  assert.deepEqual(heroOf(next, 'p1').artifacts, ARTIFACT_IDS);
  assert.deepEqual(heroOf(next, 'p1').visitedShrines, [54]);
});

test('M2: посещение святилищ независимо для p1 и p2', () => {
  let state = cleanMap(engine.createInitialState('shrines-players'));
  state = moveFrom(state, 'p1', { x: 6, y: 1 }, { x: 6, y: 2 });
  state = engine.applyAction(state, 'p1', { type: 'end_turn' }).state;
  state = moveFrom(state, 'p2', { x: 17, y: 14 }, { x: 17, y: 15 });
  assert.deepEqual(heroOf(state, 'p1').artifacts, ['blade']);
  assert.deepEqual(heroOf(state, 'p2').artifacts, ['blade']);
  assert.deepEqual(heroOf(state, 'p1').visitedShrines, [54]);
  assert.deepEqual(heroOf(state, 'p2').visitedShrines, [377]);
  // p2 уходит с тайла, после чего p1 может прийти на то же святилище и получить следующий артефакт.
  state = engine.applyAction(state, 'p2', { type: 'move_hero', to: { x: 18, y: 15 } }).state;
  state = engine.applyAction(state, 'p2', { type: 'end_turn' }).state;
  state = moveFrom(state, 'p1', { x: 17, y: 14 }, { x: 17, y: 15 });
  assert.deepEqual(heroOf(state, 'p1').artifacts, ['blade', 'shield']);
});

test('M2: Сапоги скороходы дают максимум 10 очков хода только своему герою', () => {
  let state = cleanMap(engine.createInitialState('shrines-boots'));
  const hero = heroOf(state, 'p1');
  hero.artifacts = ['blade', 'shield'];
  state = moveFrom(state, 'p1', { x: 4, y: 7 }, { x: 4, y: 8 });
  assert.deepEqual(heroOf(state, 'p1').artifacts, ['blade', 'shield', 'boots']);
  assert.equal(engine.heroMaxMovePoints(heroOf(state, 'p1')), 10);
  assert.equal(engine.heroMaxMovePoints(heroOf(state, 'p2')), 8);

  state = engine.applyAction(state, 'p1', { type: 'end_turn' }).state;
  // Ход перешёл к p2: его максимум остался 8.
  assert.equal(state.currentPlayerId, 'p2');
  state = engine.applyAction(state, 'p2', { type: 'end_turn' }).state;
  assert.equal(state.currentPlayerId, 'p1');
  assert.equal(heroOf(state, 'p1').movePoints, 10);
  assert.equal(heroOf(state, 'p2').movePoints, 8);

  // Один переход по-прежнему не дальше MOVE_RANGE = 5.
  const far = engine.applyAction(state, 'p1', { type: 'move_hero', to: { x: 10, y: 8 } });
  assert.equal(far.ok, false);
  assert.equal(far.reason, 'too_far');
  assert.equal(engine.applyAction(state, 'p1', { type: 'move_hero', to: { x: 9, y: 8 } }).ok, true);
});

test('M2: Сапоги скороходы с фолбэком movePoints для старого снапшота дают запас 10', () => {
  const state = cleanMap(engine.createInitialState('shrines-boots-old'));
  const hero = heroOf(state, 'p1');
  hero.artifacts = ['boots'];
  delete hero.movePoints;
  hero.pos = { x: 4, y: 3 };
  const result = engine.applyAction(state, 'p1', { type: 'move_hero', to: { x: 4, y: 8 } });
  assert.equal(result.ok, true, result.reason);
  assert.equal(heroOf(result.state, 'p1').movePoints, 5);
});

test('M2: Клинок ярости и Щит титана дают +2 атаки и +2 защиты всем отрядам игрока', () => {
  const { state, tile } = battleWith({
    p1: ['blade', 'shield'],
    army1: [
      { type: 'pikeman', count: 5 },
      { type: 'archer', count: 3 },
    ],
  });
  const created = battle.createBattle(state, 'p1', 'neutral', tile);
  const own = created.units.filter((unit) => unit.owner === 'p1');
  assert.equal(own.length, 2);
  for (const unit of own) {
    const stats = battle.unitStats(unit.type);
    assert.equal(unit.attack, stats.attack + 2);
    assert.equal(unit.defense, stats.defense + 2);
  }
  const neutral = created.units.find((unit) => unit.owner === 'neutral');
  assert.equal(neutral.attack, battle.unitStats('goblin').attack);
  assert.equal(neutral.defense, battle.unitStats('goblin').defense);
});

test('M2: бонусы артефактов складываются с уровнем героя и работают у защитника в PvP', () => {
  const { state } = battleWith({
    p1: ['blade', 'shield'],
    p2: ['blade', 'shield'],
    level1: 2,
    level2: 3,
    army1: [{ type: 'pikeman', count: 5 }],
    army2: [{ type: 'archer', count: 4 }],
  });
  const created = battle.createBattle(state, 'p1', 'p2', null);
  const a = created.units.find((unit) => unit.owner === 'p1');
  const d = created.units.find((unit) => unit.owner === 'p2');
  assert.equal(a.attack, battle.unitStats('pikeman').attack + 1 + 2);
  assert.equal(a.defense, battle.unitStats('pikeman').defense + 1 + 2);
  assert.equal(d.attack, battle.unitStats('archer').attack + 2 + 2);
  assert.equal(d.defense, battle.unitStats('archer').defense + 2 + 2);
});

test('M2: без артефактов статы и форма base-боя не меняются', () => {
  const { state, tile } = battleWith({});
  const created = battle.createBattle(state, 'p1', 'neutral', tile);
  const unit = created.units.find((u) => u.owner === 'p1');
  assert.equal(unit.attack, battle.unitStats('pikeman').attack);
  assert.equal(unit.defense, battle.unitStats('pikeman').defense);
  assert.equal('m1' in created, false);
});

test('M2: амулет сохраняет бонус бросков только в m1 и только владельцу', () => {
  const { state, tile } = battleWith({ p1: ['amulet'] });
  const m1 = battle.createBattle(state, 'p1', 'neutral', tile, { rules: 'm1' });
  assert.deepEqual(m1.m1.procBonus, { p1: 15 });

  const base = battle.createBattle(state, 'p1', 'neutral', tile);
  assert.equal('m1' in base, false);
  assert.equal('procBonus' in base, false);

  const pvpState = battleWith({ p1: ['amulet'], p2: ['amulet'], army2: [{ type: 'archer', count: 2 }] }).state;
  const pvp = battle.createBattle(pvpState, 'p1', 'p2', null, { rules: 'm1' });
  assert.deepEqual(pvp.m1.procBonus, { p1: 15, p2: 15 });
});

function m1ArcherBattle({ artifacts = [], rollValue = 20 } = {}) {
  const { state, tile } = battleWith({
    p1: artifacts,
    army1: [{ type: 'archer', count: 10 }],
  });
  const created = battle.createBattle(state, 'p1', 'neutral', tile, { rules: 'm1' });
  const archer = created.units.find((unit) => unit.owner === 'p1');
  const goblin = created.units.find((unit) => unit.owner === 'neutral');
  archer.pos = { x: 6, y: 3 };
  goblin.pos = { x: 7, y: 3 };
  created.currentUnitId = archer.id;
  return { created, archer, goblin, rollValue };
}

test('M2: амулет повышает шанс Удачи с 15% до 30% в m1 (границы 29/30)', () => {
  for (const [rollValue, artifacts, expected] of [
    [14, [], true],
    [15, [], false],
    [20, [], false],
    [20, ['amulet'], true],
    [29, ['amulet'], true],
    [30, ['amulet'], false],
  ]) {
    const { created, goblin } = m1ArcherBattle({ artifacts, rollValue });
    const result = battle.applyBattleAction(
      created,
      'p1',
      { type: 'attack', unitId: created.currentUnitId, targetId: goblin.id },
      { roll: () => rollValue }
    );
    assert.equal(result.ok, true, result.reason);
    assert.equal(result.action.luck === true, expected, `roll=${rollValue} artifacts=${artifacts}`);
  }
});

test('M2: амулет не влияет на Удачу в base-профиле и у нейтралов', () => {
  const { state, tile } = battleWith({ p1: ['amulet'], army1: [{ type: 'archer', count: 10 }] });
  const base = battle.createBattle(state, 'p1', 'neutral', tile);
  const archer = base.units.find((unit) => unit.owner === 'p1');
  const goblin = base.units.find((unit) => unit.owner === 'neutral');
  archer.pos = { x: 6, y: 3 };
  goblin.pos = { x: 7, y: 3 };
  base.currentUnitId = archer.id;
  const result = battle.applyBattleAction(
    base,
    'p1',
    { type: 'attack', unitId: base.currentUnitId, targetId: goblin.id },
    { roll: () => 20 }
  );
  assert.equal(result.ok, true, result.reason);
  // В base-профиле сервер не возвращает запись action с проками.
  assert.equal(result.action, undefined);
  assert.equal('luck' in result, false);
});

test('M2: амулет повышает шанс Боевого духа с 15% до 30% в m1', () => {
  for (const [rollValue, artifacts, expected] of [
    [20, [], false],
    [20, ['amulet'], true],
    [29, ['amulet'], true],
    [30, ['amulet'], false],
  ]) {
    const { created, archer } = m1ArcherBattle({ artifacts, rollValue });
    const result = battle.applyBattleAction(
      created,
      'p1',
      { type: 'move', unitId: created.currentUnitId, to: { x: 6, y: 4 } },
      { roll: () => rollValue }
    );
    assert.equal(result.ok, true, result.reason);
    assert.equal(result.action.morale === true, expected, `roll=${rollValue} artifacts=${artifacts}`);
  }
});

test('M2: ИИ считает непосещённые святилища приоритетной целью раньше слабого монстра', () => {
  let state = bareMap(engine.createInitialState('shrines-ai'));
  const p2 = state.players.find((p) => p.id === 'p2');
  p2.gold = 0;
  p2.hasBarracks = true;
  // Оставляем только одно святилище и слабого монстра рядом с ботом.
  const shrine = state.map.tiles[15 * 24 + 17];
  shrine.object = 'shrine';
  const monster = state.map.tiles[15 * 24 + 21];
  monster.object = 'monster';
  monster.monster = { type: 'goblin', count: 1 };
  state.currentPlayerId = 'p2';

  let guard = 0;
  while (!(heroOf(state, 'p2').artifacts || []).includes('blade') && guard < 5) {
    const action = ai.chooseAiAdventureAction(state, 'p2');
    assert.equal(action.type, 'move_hero', `неожиданное действие: ${action.type}`);
    const result = engine.applyAction(state, 'p2', action);
    assert.equal(result.ok, true, result.reason);
    state = result.state;
    guard += 1;
  }
  assert.ok(guard > 0 && guard <= 5);
  assert.equal(state.phase, 'adventure');
  assert.deepEqual(heroOf(state, 'p2').artifacts, ['blade']);
});

test('M2: ИИ игнорирует уже посещённое святилище и сохраняет лимит перехода 5 клеток', () => {
  let state = bareMap(engine.createInitialState('shrines-ai-visited'));
  const p2 = state.players.find((p) => p.id === 'p2');
  p2.gold = 0;
  p2.hasBarracks = true;
  p2.hero.artifacts = ['blade'];
  p2.hero.visitedShrines = [15 * 24 + 17];
  p2.hero.pos = { x: 17, y: 15 };
  p2.hero.movePoints = 10;
  const shrine = state.map.tiles[15 * 24 + 17];
  shrine.object = 'shrine';
  const monster = state.map.tiles[15 * 24 + 21];
  monster.object = 'monster';
  monster.monster = { type: 'goblin', count: 1 };
  state.currentPlayerId = 'p2';

  const action = ai.chooseAiAdventureAction(state, 'p2');
  assert.equal(action.type, 'move_hero');
  assert.notDeepEqual(action.to, { x: 17, y: 15 });
  const steps = Math.abs(action.to.x - 17) + Math.abs(action.to.y - 15);
  assert.ok(steps >= 1 && steps <= 5);
});

test('M2: клиентский view-model артефактов, шагов и diff уведомлений', async () => {
  const heroView = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'hero_view.js')).href);
  const baseState = engine.createInitialState('shrines-client');
  const baseHero = heroOf(baseState, 'p1');
  assert.deepEqual(heroView.heroArtifacts(baseHero), []);
  assert.equal(heroView.heroMaxMovePoints(baseHero), 8);
  assert.equal(heroView.getHeroView(baseState, 'p1').movePointsText, '8/8');
  assert.deepEqual(heroView.getHeroArtifactsView(baseHero), []);

  const next = clone(baseState);
  const nextHero = heroOf(next, 'p1');
  nextHero.artifacts = ['blade', 'boots'];
  nextHero.movePoints = 6;
  assert.equal(heroView.heroMaxMovePoints(nextHero), 10);
  assert.equal(heroView.availableMovePoints(nextHero), 6);
  assert.equal(heroView.getHeroView(next, 'p1').movePointsText, '6/10');
  assert.deepEqual(
    heroView.getHeroArtifactsView(nextHero).map((artifact) => artifact.id),
    ['blade', 'boots']
  );
  assert.match(heroView.getHeroArtifactsView(nextHero)[0].label, /Клинок/);
  assert.equal(heroView.getHeroArtifactsView(nextHero)[0].effect.includes('+2'), true);
  assert.deepEqual(heroView.newlyGainedArtifacts(baseState, next, 'p1'), ['blade', 'boots']);
  assert.deepEqual(heroView.newlyGainedArtifacts(null, next, 'p1'), []);
  assert.equal(heroView.availableMovePoints({ artifacts: ['boots'] }), 10);
});

test('M2: RU/EN-словари содержат парные ключи артефактов и святилища', async () => {
  const i18n = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'i18n.js')).href);
  const keys = [
    'map.legendShrine',
    'hero.artifacts',
    'artifact.blade',
    'artifact.blade.effect',
    'artifact.shield',
    'artifact.shield.effect',
    'artifact.boots',
    'artifact.boots.effect',
    'artifact.amulet',
    'artifact.amulet.effect',
    'shrine.found',
    'shrine.toast',
  ];
  for (const key of keys) {
    assert.equal(i18n.hasKey('ru', key), true, `ru: ${key}`);
    assert.equal(i18n.hasKey('en', key), true, `en: ${key}`);
    assert.notEqual(i18n.t(key, { artifact: 'X' }, 'ru'), i18n.t(key, { artifact: 'X' }, 'en'));
  }
  assert.equal(i18n.t('shrine.found', { artifact: 'Клинок' }, 'ru').includes('Клинок'), true);
  assert.equal(i18n.t('shrine.toast', { artifact: 'Blade' }, 'en').includes('Blade'), true);
});

test('M2: статика рендера и проводки клиента без Math.random', () => {
  const root = path.join(__dirname, '..');
  const renderMap = fs.readFileSync(path.join(root, 'public', 'render_map.js'), 'utf8');
  const minimap = fs.readFileSync(path.join(root, 'public', 'render_minimap.js'), 'utf8');
  const client = fs.readFileSync(path.join(root, 'public', 'client.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');

  assert.match(renderMap, /function drawShrine\(/);
  assert.match(renderMap, /tile\.object === 'shrine'/);
  assert.match(minimap, /tile\.object === 'shrine'/);
  assert.match(html, /data-hero-artifacts/);
  assert.match(html, /legend-dot--shrine/);
  assert.match(client, /getHeroArtifactsView/);
  assert.match(client, /newlyGainedArtifacts/);
  assert.match(client, /showToast\(t\('shrine\.toast'/);
  assert.match(client, /dataset\.artifact/);
  const codeOnly = (source) =>
    source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.equal(codeOnly(renderMap).includes('Math.random'), false);
  assert.equal(codeOnly(minimap).includes('Math.random'), false);
});
