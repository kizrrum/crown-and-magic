// H2: сундуки сокровищ и прокачка уровня героя.
// Логика: createInitialState (object 'chest' на (5,5)/(10,5), hero.level = 1, pendingReward),
// move_hero (открытие сундука), applyAction (choose_chest_reward 'gold' | 'level' и гейт
// reward_pending), бонус уровня героя в бою (server/battle.js: heroLevelBonus → attack/defense
// юнитов игрока), клиентские view-модели (hero_view.js — уровень и бонус, reward_view.js —
// панель выбора награды), отрисовка сундука (render_map.js, render_minimap.js) и проводка UI.
// Старые контракты сохранены: тайл по-прежнему ровно из 6 полей, состав BattleUnit не менялся
// (бонус уровня вливается в attack/defense и при уровне 1 равен 0), UNIT_LABELS прежний.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const engine = require('../server/engine');
const battleLogic = require('../server/battle');

let heroView = null;
let rewardView = null;
let mapMod = null;
let minimapMod = null;
try {
  heroView = require('../public/hero_view.js');
  rewardView = require('../public/reward_view.js');
  mapMod = require('../public/render_map.js');
  minimapMod = require('../public/render_minimap.js');
} catch (err) {
  heroView = null;
  rewardView = null;
  mapMod = null;
  minimapMod = null;
}

const SKIP =
  heroView && rewardView && mapMod && minimapMod
    ? false
    : 'нужен Node 20.19+/22+ (require ES-модулей public/reward_view.js, hero_view.js, render_*.js)';

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const Q = String.fromCharCode(34); // двойная кавычка для статических проверок HTML

function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
}

// ---------- fake Canvas 2D context с записью вызовов ----------
function makeCtx(log) {
  const base = {
    measureText(text) {
      return { width: String(text).length * 6 };
    },
  };
  return new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return (...args) => {
        log.push({ m: String(prop), args });
      };
    },
    set(target, prop, value) {
      target[prop] = value;
      log.push({ m: 'set:' + String(prop), args: [value] });
      return true;
    },
  });
}

function makeCanvas(width, height) {
  const log = [];
  const ctx = makeCtx(log);
  return {
    log,
    ctx,
    canvas: {
      width,
      height,
      getContext() {
        return ctx;
      },
    },
  };
}

// Заглушка document для offscreen-кэша фона render_map.js: собирает созданные канвы,
// чтобы тест мог проверить лог отрисовки статического слоя (сундуки рисуются именно там).
function withFakeDocument(fn) {
  const prev = global.document;
  const created = [];
  global.document = {
    createElement() {
      const canvas = makeCanvas(0, 0);
      created.push(canvas);
      return canvas.canvas;
    },
  };
  try {
    return fn(created);
  } finally {
    if (prev === undefined) delete global.document;
    else global.document = prev;
  }
}

const hasStyle = (log, prop, value) =>
  log.some((c) => c.m === 'set:' + prop && c.args[0] === value);

// ---------- хелперы состояния ----------
const CHEST_P1 = { x: 5, y: 5 };
const CHEST_P2 = { x: 10, y: 5 };          // вторая шахта/сундук стороны p1 (H3)
const CHEST_P2_MIRROR = { x: 13, y: 12 };  // зеркальный сундук на стороне p2 (H3)
const CHEST_P2_FAR = { x: 18, y: 12 };     // дальний зеркальный сундук p2 (H3)
const tileIndex = (state, x, y) => y * state.map.width + x;

function tileAt(state, x, y) {
  return state.map.tiles[y * state.map.width + x];
}

// p1 идёт к сундуку (5,5) в два хода: (4,1) — 3 очка, затем (5,5) — ровно 5 очков (бюджет 8).
function openChestP1() {
  const s0 = engine.createInitialState('room-h2');
  const step1 = engine.applyAction(s0, 'p1', { type: 'move_hero', to: { x: 4, y: 1 } });
  assert.equal(step1.ok, true, `шаг 1: ${step1.reason}`);
  const step2 = engine.applyAction(step1.state, 'p1', { type: 'move_hero', to: CHEST_P1 });
  assert.equal(step2.ok, true, `шаг 2: ${step2.reason}`);
  return { s0, opened: step2.state };
}

// Бой p1 против нейтрального гоблина; армия/уровни героев задаются аргументами.
function makeBattle({
  level = null,
  p2Level = null,
  army = [{ type: 'pikeman', count: 10 }],
  monster = { type: 'goblin', count: 5 },
  p2Army = null,
} = {}) {
  const state = engine.createInitialState('room-h2');
  state.players[0].hero.army = army.map((s) => ({ ...s }));
  if (level !== null) state.players[0].hero.level = level;
  if (p2Level !== null) state.players[1].hero.level = p2Level;
  if (p2Army) state.players[1].hero.army = p2Army.map((s) => ({ ...s }));
  const defender = p2Army ? 'p2' : 'neutral';
  return battleLogic.createBattle(state, 'p1', defender, p2Army ? null : { monster });
}

function unitOf(battle, id) {
  return battle.units.find((u) => u.id === id);
}

describe('H2: createInitialState — сундуки и уровень героя', () => {
  it('сундуки на (5,5), (10,5), (13,12), (18,12): object chest без владельца и охраны, всего 4', () => {
    const state = engine.createInitialState('room-h2');
    for (const pos of [CHEST_P1, CHEST_P2, CHEST_P2_MIRROR, CHEST_P2_FAR]) {
      const tile = tileAt(state, pos.x, pos.y);
      assert.equal(tile.object, 'chest', `chest ${pos.x},${pos.y}`);
      assert.equal(tile.owner, null);
      assert.equal(tile.monster, null);
      assert.equal(tile.terrain, 'grass');
    }
    const chests = state.map.tiles.filter((t) => t.object === 'chest');
    assert.equal(chests.length, 4);
    assert.deepEqual(
      chests.map((t) => [t.x, t.y]).sort((a, b) => a[1] - b[1] || a[0] - b[0]),
      [
        [5, 5],
        [10, 5],
        [13, 12],
        [18, 12],
      ]
    );
  });

  it('старые объекты и формат тайла не изменились', () => {
    const state = engine.createInitialState('room-h2');
    assert.equal(state.map.tiles.filter((t) => t.object === 'mine').length, 6);
    assert.equal(state.map.tiles.filter((t) => t.object === 'monster').length, 12);
    assert.equal(state.map.tiles.filter((t) => t.object === 'town').length, 2);
    assert.equal(state.map.tiles.filter((t) => t.terrain === 'forest').length, 8);
    // тайл — ровно 6 полей: сундук хранится только в object, новых полей нет
    assert.deepEqual(tileAt(state, 5, 7), {
      x: 5,
      y: 7,
      terrain: 'grass',
      object: null,
      owner: null,
      monster: null,
    });
  });

  it('герои стартуют с уровнем 1, pendingReward пуст', () => {
    const state = engine.createInitialState('room-h2');
    assert.equal(state.players[0].hero.level, 1);
    assert.equal(state.players[1].hero.level, 1);
    assert.equal(engine.START_HERO_LEVEL, 1);
    assert.equal(state.pendingReward, null);
  });
});

describe('H2: открытие сундука (move_hero)', () => {
  it('герой встаёт на (5,5): сундук открыт, приз ждёт выбора', () => {
    const { opened } = openChestP1();
    assert.deepEqual(opened.players[0].hero.pos, { x: 5, y: 5 });
    assert.equal(tileAt(opened, 5, 5).object, null, 'сундук исчез с карты');
    assert.deepEqual(opened.pendingReward, {
      type: 'chest',
      playerId: 'p1',
      tileIndex: tileIndex(opened, 5, 5),
      options: ['gold', 'level'],
      gold: 300,
      levels: 1,
    });
    assert.equal(tileIndex(opened, 5, 5), 125);

    assert.equal(opened.players[0].hero.movePoints, 0, 'очки движения списаны как обычно');
    assert.equal(opened.actionSeq, 2, 'move_hero + move_hero');
    assert.equal(opened.phase, 'adventure');
  });

  it('входной state не мутируется при открытии сундука', () => {
    const { s0, opened } = openChestP1();
    assert.notEqual(s0, opened);
    assert.equal(tileAt(s0, 5, 5).object, 'chest');
    assert.equal(s0.pendingReward, null);
    assert.deepEqual(s0.players[0].hero.pos, { x: 1, y: 1 });
    assert.deepEqual(s0, engine.createInitialState('room-h2'));
  });

  it('повторный заход на открытый тайл приз не создаёт', () => {
    const { opened } = openChestP1();
    const chosen = engine.applyAction(opened, 'p1', { type: 'choose_chest_reward', reward: 'gold' });
    assert.equal(chosen.ok, true, chosen.reason);
    // новый ход p1: end_turn p1 → end_turn p2 → очки восстановлены
    let st = engine.applyAction(chosen.state, 'p1', { type: 'end_turn' }).state;
    st = engine.applyAction(st, 'p2', { type: 'end_turn' }).state;
    const away = engine.applyAction(st, 'p1', { type: 'move_hero', to: { x: 5, y: 4 } });
    assert.equal(away.ok, true, away.reason);
    const back = engine.applyAction(away.state, 'p1', { type: 'move_hero', to: CHEST_P1 });
    assert.equal(back.ok, true, back.reason);
    assert.equal(back.state.pendingReward, null, 'сундук уже открыт — приза нет');
    assert.equal(tileAt(back.state, 5, 5).object, null);
  });

  it('зеркальный сундук (13,12) открывает p2: пара к (10,5) симметрична', () => {
    const s0 = engine.createInitialState('room-h2');
    s0.currentPlayerId = 'p2';
    s0.players[1].hero.pos = { x: 13, y: 11 };
    const res = engine.applyAction(s0, 'p2', { type: 'move_hero', to: CHEST_P2_MIRROR });
    assert.equal(res.ok, true, res.reason);
    assert.equal(tileAt(res.state, 13, 12).object, null);
    assert.deepEqual(res.state.pendingReward, {
      type: 'chest',
      playerId: 'p2',
      tileIndex: tileIndex(res.state, 13, 12),
      options: ['gold', 'level'],
      gold: 300,
      levels: 1,
    });
    assert.equal(res.state.pendingReward.tileIndex, 301);
    assert.equal(tileAt(res.state, 5, 5).object, 'chest', 'сундук p1 не тронут');
    assert.equal(tileAt(res.state, 10, 5).object, 'chest', 'второй сундук p1 не тронут');
  });
});

describe('H2: гейт reward_pending и ошибки выбора приза', () => {
  it('пока приз не выбран, прочие действия отклоняются reward_pending', () => {
    const { opened } = openChestP1();
    for (const action of [
      { type: 'end_turn' },
      { type: 'build_barracks' },
      { type: 'recruit_pikeman' },
      { type: 'move_hero', to: { x: 5, y: 4 } },
      { type: 'choose_color', color: 'green' },
    ]) {
      assert.deepEqual(
        engine.applyAction(opened, 'p1', action),
        { ok: false, reason: 'reward_pending' },
        JSON.stringify(action)
      );
    }
  });

  it('choose_chest_reward: нет приза, неверный приз, чужой ход', () => {
    const fresh = engine.createInitialState('room-h2');
    assert.deepEqual(engine.applyAction(fresh, 'p1', { type: 'choose_chest_reward', reward: 'gold' }), {
      ok: false,
      reason: 'no_pending_reward',
    });

    const { opened } = openChestP1();
    assert.deepEqual(engine.applyAction(opened, 'p1', { type: 'choose_chest_reward', reward: 'xp' }), {
      ok: false,
      reason: 'bad_action',
    });
    assert.deepEqual(engine.applyAction(opened, 'p1', { type: 'choose_chest_reward' }), {
      ok: false,
      reason: 'bad_action',
    });
    assert.deepEqual(engine.applyAction(opened, 'p2', { type: 'choose_chest_reward', reward: 'gold' }), {
      ok: false,
      reason: 'not_your_turn',
    });
  });

  it('после выбора приза гейт снят: end_turn и найм снова работают', () => {
    const { opened } = openChestP1();
    const chosen = engine.applyAction(opened, 'p1', { type: 'choose_chest_reward', reward: 'gold' });
    assert.equal(chosen.ok, true, chosen.reason);
    assert.equal(chosen.state.pendingReward, null);
    const built = engine.applyAction(chosen.state, 'p1', { type: 'build_barracks' });
    assert.equal(built.ok, true, built.reason);
    const ended = engine.applyAction(chosen.state, 'p1', { type: 'end_turn' });
    assert.equal(ended.ok, true, ended.reason);
    assert.equal(ended.state.currentPlayerId, 'p2');
  });
});

describe('H2: choose_chest_reward — золото (+300) и уровень (+1)', () => {
  it('золото: 500 → 800, уровень не меняется, приз очищен, actionSeq + 1', () => {
    const { opened } = openChestP1();
    const res = engine.applyAction(opened, 'p1', { type: 'choose_chest_reward', reward: 'gold' });
    assert.equal(res.ok, true, res.reason);
    assert.equal(res.state.players[0].gold, 800);
    assert.equal(res.state.players[0].hero.level, 1);
    assert.equal(res.state.players[1].gold, 500, 'золото соперника не тронуто');
    assert.equal(res.state.pendingReward, null);
    assert.equal(res.state.actionSeq, 3);
    assert.equal(engine.CHEST_GOLD_REWARD, 300);
  });

  it('опыт: уровень 1 → 2, золото не меняется', () => {
    const { opened } = openChestP1();
    const res = engine.applyAction(opened, 'p1', { type: 'choose_chest_reward', reward: 'level' });
    assert.equal(res.ok, true, res.reason);
    assert.equal(res.state.players[0].hero.level, 2);
    assert.equal(res.state.players[0].gold, 500);
    assert.equal(res.state.players[1].hero.level, 1, 'уровень соперника не тронут');
    // S1: новый уровень открывает выбор навыка.
    assert.equal(res.state.pendingReward.type, 'level_up');
    assert.equal(res.state.pendingReward.playerId, 'p1');
    assert.deepEqual(res.state.pendingReward.options, ['logistics', 'wisdom']);
    assert.equal(res.state.pendingReward.remaining, 1);
    assert.equal(engine.CHEST_LEVEL_REWARD, 1);
  });

  it('старый снапшот без hero.level: выбор опыта даёт уровень 2', () => {
    const { opened } = openChestP1();
    delete opened.players[0].hero.level;
    const res = engine.applyAction(opened, 'p1', { type: 'choose_chest_reward', reward: 'level' });
    assert.equal(res.ok, true, res.reason);
    assert.equal(res.state.players[0].hero.level, 2);
  });

  it('два сундука подряд: уровень 1 → 2 → 3', () => {
    const { opened } = openChestP1();
    let st = engine.applyAction(opened, 'p1', { type: 'choose_chest_reward', reward: 'level' }).state;
    assert.equal(st.players[0].hero.level, 2);
    // новый ход p1 и переход (5,5) → (10,5) на 5 тайлов (бюджет 8)
    st = engine.applyAction(st, 'p1', { type: 'end_turn' }).state;
    st = engine.applyAction(st, 'p2', { type: 'end_turn' }).state;
    const moved = engine.applyAction(st, 'p1', { type: 'move_hero', to: CHEST_P2 });
    assert.equal(moved.ok, true, moved.reason);
    assert.equal(moved.state.pendingReward.playerId, 'p1');
    const lvl = engine.applyAction(moved.state, 'p1', { type: 'choose_chest_reward', reward: 'level' });
    assert.equal(lvl.ok, true, lvl.reason);
    assert.equal(lvl.state.players[0].hero.level, 3);
    // открыты оба сундука стороны p1; два зеркальных сундука p2 остались на карте
    assert.equal(tileAt(lvl.state, 5, 5).object, null);
    assert.equal(tileAt(lvl.state, 10, 5).object, null);
    const left = lvl.state.map.tiles.filter((t) => t.object === 'chest');
    assert.equal(left.length, 2);
    assert.deepEqual(
      left.map((t) => [t.x, t.y]).sort((a, b) => a[1] - b[1] || a[0] - b[0]),
      [
        [13, 12],
        [18, 12],
      ]
    );
  });

  it('state не мутируется выбором приза (успех и отказ)', () => {
    const { opened } = openChestP1();
    const before = JSON.stringify(opened);
    engine.applyAction(opened, 'p1', { type: 'choose_chest_reward', reward: 'gold' });
    engine.applyAction(opened, 'p1', { type: 'choose_chest_reward', reward: 'xp' });
    assert.equal(JSON.stringify(opened), before);
  });
});

describe('H2: бонус уровня героя в бою (server/battle.js)', () => {
  it('heroLevelBonus: уровень 1 → 0, 2 → 1, 3 → 2; старые снапшоты и мусор → 0', () => {
    const state = engine.createInitialState('room-h2');
    assert.equal(battleLogic.heroLevelBonus(state, 'p1'), 0, 'старт — уровень 1');
    state.players[0].hero.level = 2;
    assert.equal(battleLogic.heroLevelBonus(state, 'p1'), 1);
    state.players[0].hero.level = 3;
    assert.equal(battleLogic.heroLevelBonus(state, 'p1'), 2);
    assert.equal(battleLogic.heroLevelBonus(state, 'p2'), 0, 'у p2 свой уровень');

    delete state.players[0].hero.level;
    assert.equal(battleLogic.heroLevelBonus(state, 'p1'), 0, 'старый снапшот без level');
    for (const bad of [0, -3, 2.5, 'x', null, undefined]) {
      state.players[0].hero.level = bad;
      assert.equal(battleLogic.heroLevelBonus(state, 'p1'), 0, `мусор ${JSON.stringify(bad)}`);
    }
    assert.equal(battleLogic.heroLevelBonus(null, 'p1'), 0);
    assert.equal(battleLogic.heroLevelBonus(state, 'ghost'), 0);
  });

  it('createBattle: юниты игрока 2-го уровня получают +1 атака/+1 защита, нейтралы — нет', () => {
    const battle = makeBattle({ level: 2 });
    const pike = unitOf(battle, 'p1_pikeman_0');
    assert.equal(pike.attack, 6, '5 + 1');
    assert.equal(pike.defense, 6, '5 + 1');
    assert.equal(pike.hp, 5, 'hp не меняется');
    assert.equal(pike.damage, 5, 'damage не меняется');
    assert.equal(pike.initiative, 6, 'инициатива не меняется');
    const goblin = unitOf(battle, 'neutral_goblin_0');
    assert.equal(goblin.attack, 4, 'нейтралы без бонуса');
    assert.equal(goblin.defense, 2);
  });

  it('уровень 1 — статы ровно из таблицы UNIT_TYPES, состав BattleUnit прежний (регресс E4/G3)', () => {
    const battle = makeBattle({});
    const pike = unitOf(battle, 'p1_pikeman_0');
    assert.equal(pike.attack, battleLogic.UNIT_TYPES.pikeman.attack);
    assert.equal(pike.defense, battleLogic.UNIT_TYPES.pikeman.defense);
    assert.deepEqual(Object.keys(pike).sort(), [
      'attack',
      'count',
      'damage',
      'defending',
      'defense',
      'hasActed',
      'hasMoved',
      'hp',
      'id',
      'initialCount',
      'initiative',
      'moveRange',
      'owner',
      'pos',
      'range',
      'retaliated',
      'topHp',
      'type',
    ]);
  });

  it('уровень 3 → +2 к атаке и защите', () => {
    const battle = makeBattle({ level: 3 });
    const pike = unitOf(battle, 'p1_pikeman_0');
    assert.equal(pike.attack, 7);
    assert.equal(pike.defense, 7);
  });

  it('PvP: бонусы сторон независимы (атакующий 2-й уровень, защитник 3-й)', () => {
    const battle = makeBattle({
      level: 2,
      p2Level: 3,
      army: [{ type: 'pikeman', count: 4 }],
      p2Army: [{ type: 'pikeman', count: 4 }],
    });
    const a = unitOf(battle, 'p1_pikeman_0');
    const d = unitOf(battle, 'p2_pikeman_0');
    assert.equal(a.attack, 6);
    assert.equal(a.defense, 6);
    assert.equal(d.attack, 7, '5 + 2');
    assert.equal(d.defense, 7, '5 + 2');
  });

  it('бой: уровень героя увеличивает урон — гоблин 60 теряет больше существ', () => {
    const hit = (level) => {
      const battle = makeBattle({
        level,
        army: [{ type: 'pikeman', count: 10 }],
        monster: { type: 'goblin', count: 60 },
      });
      assert.equal(battle.currentUnitId, 'p1_pikeman_0', 'пикинёр (initiative 6) ходит первым');
      // Ставим гоблина в соседнюю клетку (1,3): иначе ближний бой вне радиуса range 1
      unitOf(battle, 'neutral_goblin_0').pos = { x: 1, y: 3 };
      const res = battleLogic.applyBattleAction(battle, 'p1', {
        type: 'attack',
        unitId: 'p1_pikeman_0',
        targetId: 'neutral_goblin_0',
      });
      assert.equal(res.ok, true, res.reason);
      return unitOf(res.battle, 'neutral_goblin_0').count;
    };
    // уровень 1: floor(10 × 5 × 5 / (2 × 3)) = 41 → 19; уровень 2: floor(10 × 5 × 6 / 6) = 50 → 10
    assert.equal(hit(1), 19);
    assert.equal(hit(2), 10);
  });

  it('normalizeBattle не сбрасывает бонус: бой с attack 6 возвращается тем же объектом', () => {
    const battle = makeBattle({ level: 2 });
    assert.equal(battleLogic.normalizeBattle(battle), battle, 'валидный бой не пересобирается');
    assert.equal(unitOf(battle, 'p1_pikeman_0').attack, 6);
  });
});

describe('H2: view-модели — уровень героя и панель награды', { skip: SKIP }, () => {
  it('hero_view: старт — уровень 1, бонус 0, пустой текст бонуса', () => {
    const state = engine.createInitialState('room-h2');
    const view = heroView.getHeroView(state, 'p1');
    assert.equal(view.level, 1);
    assert.equal(view.levelText, '1');
    assert.equal(view.bonus, 0);
    assert.equal(view.bonusText, '');
  });

  it('hero_view: уровень 3 → бонус 2 и текст «+2 атака/защита»', () => {
    const state = engine.createInitialState('room-h2');
    state.players[0].hero.level = 3;
    const view = heroView.getHeroView(state, 'p1');
    assert.equal(view.level, 3);
    assert.equal(view.levelText, '3');
    assert.equal(view.bonus, 2);
    assert.equal(view.bonusText, '+2 атака/защита');
    assert.equal(heroView.getHeroView(state, 'p2').level, 1, 'уровень соперника свой');
  });

  it('hero_view: старый снапшот без hero.level → уровень 1; helper-ы нормализуют', () => {
    const state = engine.createInitialState('room-h2');
    delete state.players[0].hero.level;
    assert.equal(heroView.getHeroView(state, 'p1').level, 1);
    assert.equal(heroView.HERO_START_LEVEL_HINT, 1);
    assert.equal(heroView.heroLevel(null), 1);
    assert.equal(heroView.heroLevel({}), 1);
    assert.equal(heroView.heroLevel({ level: 0 }), 1);
    assert.equal(heroView.heroLevel({ level: 2.5 }), 1);
    assert.equal(heroView.heroLevel({ level: 2 }), 2);
    assert.equal(heroView.heroLevelBonus({ level: 3 }), 2);
    assert.equal(heroView.heroLevelBonus({}), 0);
  });

  it('hero_view: заглушка без state — level null и «—»', () => {
    const view = heroView.getHeroView(null, 'p1');
    assert.equal(view.ready, false);
    assert.equal(view.level, null);
    assert.equal(view.levelText, '—');
    assert.equal(view.bonus, null);
    assert.equal(view.bonusText, '');
  });

  it('reward_view: без приза — pending/visible false, хинты 300 и 1 уровень', () => {
    const state = engine.createInitialState('room-h2');
    const view = rewardView.getRewardView(state, 'p1');
    assert.equal(view.pending, false);
    assert.equal(view.mine, false);
    assert.equal(view.visible, false);
    assert.equal(view.gold, 300);
    assert.equal(view.levels, 1);
    assert.equal(view.goldText, 'Золото (+300)');
    assert.equal(view.levelText, 'Опыт (+1 уровень)');
    assert.equal(rewardView.getRewardView(null, 'p1').visible, false);
    assert.equal(rewardView.getRewardView(state, null).visible, false);
  });

  it('reward_view: приз p1 виден только p1 в его ход в фазе adventure', () => {
    const { opened } = openChestP1();
    const mine = rewardView.getRewardView(opened, 'p1');
    assert.equal(mine.pending, true);
    assert.equal(mine.mine, true);
    assert.equal(mine.visible, true);
    assert.equal(mine.playerId, 'p1');
    assert.equal(mine.goldText, 'Золото (+300)');
    assert.equal(mine.levelText, 'Опыт (+1 уровень)');
    const other = rewardView.getRewardView(opened, 'p2');
    assert.equal(other.pending, true);
    assert.equal(other.mine, false);
    assert.equal(other.visible, false);
    assert.equal(rewardView.getRewardView({ ...opened, phase: 'battle' }, 'p1').visible, false);
    assert.equal(rewardView.getRewardView({ ...opened, currentPlayerId: 'p2' }, 'p1').visible, false);
  });

  it('reward_view: значения из pendingReward важнее хинтов', () => {
    const { opened } = openChestP1();
    opened.pendingReward.gold = 500;
    opened.pendingReward.levels = 2;
    const view = rewardView.getRewardView(opened, 'p1');
    assert.equal(view.gold, 500);
    assert.equal(view.levels, 2);
    assert.equal(view.goldText, 'Золото (+500)');
    assert.equal(view.levelText, 'Опыт (+2 уровень)');
  });

  it('хинты клиента синхронны с сервером (300 / 1 / старт 1)', () => {
    assert.equal(rewardView.CHEST_GOLD_HINT, engine.CHEST_GOLD_REWARD);
    assert.equal(rewardView.CHEST_LEVEL_HINT, engine.CHEST_LEVEL_REWARD);
    assert.equal(heroView.HERO_START_LEVEL_HINT, engine.START_HERO_LEVEL);
    assert.equal(engine.CHEST_GOLD_REWARD, 300);
    assert.equal(engine.CHEST_LEVEL_REWARD, 1);
  });
});

describe('H2: отрисовка сундука (render_map.js, render_minimap.js)', { skip: SKIP }, () => {
  const CHEST_WOOD = '#8a5a2b';

  function drawMap(state) {
    const main = makeCanvas(512, 384);
    let created = [];
    withFakeDocument((list) => {
      created = list;
      mapMod.invalidateMapCache();
      mapMod.renderMap(main.canvas, state, 'p1');
    });
    // Статический слой (сундуки, шахты, города) рисуется в offscreen-канву кэша фона
    const bg = created[created.length - 1];
    return bg ? bg.log : [];
  }

  // Корпус сундука — единственный прямоугольник 20×11 в отрисовке карты
  const chestBodies = (log) =>
    log.filter((c) => c.m === 'fillRect' && c.args[2] === 20 && c.args[3] === 11).length;

  it('render_map: четыре сундука рисуются корпусом chestWood и золотыми обручами', () => {
    const state = engine.createInitialState('room-h2');
    const log = drawMap(state);
    assert.ok(hasStyle(log, 'fillStyle', CHEST_WOOD), 'корпус сундука цветом chestWood');
    assert.equal(chestBodies(log), 4, 'по корпусу на каждый из четырёх сундуков');

    const bare = JSON.parse(JSON.stringify(state));
    for (const t of bare.map.tiles) if (t.object === 'chest') t.object = null;
    assert.equal(chestBodies(drawMap(bare)), 0, 'без сундуков корпусов нет');
  });

  it('render_map: отрисовка сундука детерминирована, state не мутируется, Math.random нет', () => {
    const state = engine.createInitialState('room-h2');
    const before = JSON.stringify(state);
    const realRandom = Math.random;
    let a = null;
    let b = null;
    Math.random = () => {
      throw new Error('Math.random не должен вызываться');
    };
    try {
      a = drawMap(state);
      b = drawMap(state);
    } finally {
      Math.random = realRandom;
    }
    assert.deepEqual(a, b, 'одинаковый state — одинаковый лог');
    assert.equal(JSON.stringify(state), before);
  });

  it('render_minimap: сундук рисуется своим цветом; без сундуков — нет', () => {
    const state = engine.createInitialState('room-h2');
    const a = makeCanvas(192, 144);
    const b = makeCanvas(192, 144);
    minimapMod.renderMinimap(a.canvas, state, 'p1');
    minimapMod.renderMinimap(b.canvas, state, 'p1');
    assert.ok(hasStyle(a.log, 'fillStyle', CHEST_WOOD), 'сундук на миникарте');
    assert.ok(hasStyle(a.log, 'fillStyle', '#ffd866'), 'золотая крышка');
    assert.deepEqual(a.log, b.log, 'детерминированно');

    const bare = JSON.parse(JSON.stringify(state));
    for (const t of bare.map.tiles) if (t.object === 'chest') t.object = null;
    const c = makeCanvas(192, 144);
    minimapMod.renderMinimap(c.canvas, bare, 'p1');
    assert.equal(hasStyle(c.log, 'fillStyle', CHEST_WOOD), false, 'без сундуков цвета нет');
  });

  it('render_minimap: state не мутируется и Math.random не вызывается', () => {
    const state = engine.createInitialState('room-h2');
    const before = JSON.stringify(state);
    const realRandom = Math.random;
    Math.random = () => {
      throw new Error('Math.random не должен вызываться');
    };
    try {
      minimapMod.renderMinimap(makeCanvas(192, 144).canvas, state, 'p1');
    } finally {
      Math.random = realRandom;
    }
    assert.equal(JSON.stringify(state), before);
  });
});

describe('H2: проводка UI (index.html, client.js, style.css)', () => {
  it('index.html: панель награды, уровень героя и легенда сундука', () => {
    const html = readPublic('index.html');
    for (const id of [
      'reward-panel',
      'reward-text',
      'reward-gold',
      'reward-level',
      'hero-level',
      'hero-level-bonus',
    ]) {
      assert.match(html, new RegExp(`id=${Q}${id}${Q}`), `в index.html есть #${id}`);
    }
    assert.match(html, /Золото \(\+300\)/, 'кнопка золота с суммой награды');
    assert.match(html, /Опыт \(\+1 уровень\)/, 'кнопка опыта с уровнем героя');
    assert.ok(
      html.includes('Уровень: <span id=' + Q + 'hero-level' + Q + '>—</span>'),
      'строка «Уровень» в панели героя'
    );
    assert.ok(html.includes('legend-dot--chest'), 'точка сундука в легенде миникарты');
    assert.ok(html.includes('>Сундук<'), 'подпись «Сундук» в легенде');
    assert.match(html, /id="hero-panel"/, 'панель героя сохранена');
  });

  it('client.js: reward_view, choose_chest_reward, гейт reward_pending и панель награды', () => {
    const client = readPublic('client.js');
    assert.match(client, /import \{ getRewardView \} from '\.\/reward_view\.js'/);
    const quickStart = client.indexOf('const QUICK_ACTIONS = new Set([');
    const quickEnd = client.indexOf(']);', quickStart);
    assert.ok(quickStart !== -1 && quickEnd > quickStart);
    assert.ok(
      client.slice(quickStart, quickEnd).includes("'choose_chest_reward'"),
      'choose_chest_reward — быстрое действие'
    );
    assert.match(client, /const rewardPanelEl = document\.getElementById\('reward-panel'\)/);
    assert.match(client, /const rewardGoldBtn = document\.getElementById\('reward-gold'\)/);
    assert.match(client, /const rewardLevelBtn = document\.getElementById\('reward-level'\)/);
    assert.match(client, /function renderRewardPanel\(\)/);
    assert.match(client, /renderRewardPanel\(\);/);
    assert.match(client, /function chooseChestReward\(reward\)/);
    assert.match(client, /action: \{ type: 'choose_chest_reward', reward \}/);
    assert.match(client, /if \(state\.pendingReward\) return false;/, 'гейт в canActInAdventure');
    assert.match(client, /if \(state\.pendingReward\) return;/, 'гейт клика по карте');
    assert.match(client, /const heroLevelEl = document\.getElementById\('hero-level'\)/);
    assert.match(client, /heroLevelEl\.textContent = view\.levelText/);
    assert.match(client, /heroBonusEl\.textContent = view\.bonusText/);
    assert.match(client, /view\.level,/, 'уровень входит в viewKey панели героя');
  });

  it('client.js: Math.random по-прежнему только один (sessionId)', () => {
    const client = readPublic('client.js');
    let count = 0;
    let index = client.indexOf('Math.random');
    while (index !== -1) {
      count += 1;
      index = client.indexOf('Math.random', index + 1);
    }
    assert.equal(count, 1);
  });

  it('style.css: стили панели награды, бонуса и легенды сундука', () => {
    const css = readPublic('style.css');
    for (const cls of [
      '.reward-panel',
      '.reward-text',
      '.reward-controls',
      '.legend-dot--chest',
      '.hero-stat .hero-bonus',
    ]) {
      assert.ok(css.includes(cls), `в style.css есть ${cls}`);
    }
  });
});






