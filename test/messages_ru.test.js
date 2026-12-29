// Ступень J1 — test/messages_ru.test.js.
// Человеческие сообщения (public/messages_ru.js), «умные» кнопки и русский интерфейс:
// покрытие всех серверных кодов отказа, фразы действий журнала, тост, блокировка найма
// и отсутствие английских кодов в UI-логах.

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const PROJECT_ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(PROJECT_ROOT, 'public');
const SERVER_DIR = path.join(PROJECT_ROOT, 'server');
const engine = require('../server/engine');
const battle = require('../server/battle');

function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
}

let ru = null;

before(async () => {
  ru = await import(pathToFileURL(path.join(PUBLIC_DIR, 'messages_ru.js')).href);
});

// Все причины action_rejected из server/engine.js, battle.js, rooms.js, server.js.
const SERVER_REASONS = [
  // server.js / rooms.js
  'no_game',
  'not_in_room',
  'wrong_phase',
  'bad_action',
  'animation_in_progress',
  'roomId is required',
  'room_already_started',
  'room_full',
  'already_in_room',
  'no_room',
  // N2: зритель не может действовать (action/battle_action/choose_color/restart_game)
  'spectator_readonly',
  // engine.js (карта)
  'not_your_turn',
  'out_of_bounds',
  'impassable',
  'occupied',
  'too_far',
  'not_enough_moves',
  'already_built',
  'barracks_required',
  'not_enough_gold',
  'color_taken',
  'reward_pending',
  'no_pending_reward',
  'unknown_action',
  // battle.js (бой)
  'no_battle',
  'no_current_unit',
  'not_your_unit',
  'wrong_unit',
  'no_target',
  'out_of_range',
  'unknown_spell',
  'mage_guild_required',
  'already_hasted',
  'not_enough_mana',
  'auto_play_loop',
];

// Тексты, которые явно заказаны в постановке шага J1.
const REQUIRED_TEXTS = {
  not_enough_moves: 'Недостаточно очков хода',
  barracks_required: 'Сначала постройте казарму',
  not_enough_gold: 'Недостаточно золота',
  not_your_turn: 'Сейчас ход соперника',
  too_far: 'Слишком далеко (максимум 5 клеток)',
  reward_pending: 'Сначала выберите награду за сундук',
  out_of_range: 'Цель вне зоны атаки',
  not_enough_mana: 'Недостаточно маны',
  animation_in_progress: 'Дождитесь окончания анимации',
};

function hasLatin(text) {
  return /[A-Za-z]/.test(text);
}

function hasCyrillic(text) {
  return /[А-Яа-яЁё]/.test(text);
}

// Причины, которые сервер реально отдаёт в action_rejected (error: '...' / reason: '...').
function serverReasonLiterals() {
  const codes = new Set();
  for (const file of ['engine.js', 'battle.js', 'rooms.js', 'server.js']) {
    const src = fs.readFileSync(path.join(SERVER_DIR, file), 'utf8');
    for (const match of src.matchAll(/error: '([^']+)'/g)) codes.add(match[1]);
    for (const match of src.matchAll(/reason: '([^']+)'/g)) codes.add(match[1]);
  }
  return [...codes].sort();
}

describe('J1: словарь отказов (messages_ru.js)', () => {
  it('каждый серверный код отказа переведён на русский и без английских кодов', () => {
    for (const reason of SERVER_REASONS) {
      assert.ok(
        Object.prototype.hasOwnProperty.call(ru.REJECT_MESSAGES, reason),
        `нет перевода для причины ${reason}`
      );
      const text = ru.REJECT_MESSAGES[reason];
      assert.equal(typeof text, 'string', `${reason}: текст должен быть строкой`);
      assert.ok(text.length > 3, `${reason}: слишком короткий текст`);
      assert.ok(hasCyrillic(text), `${reason}: текст должен быть на русском`);
      assert.equal(hasLatin(text), false, `${reason}: в тексте не должно быть латиницы (${text})`);
      assert.equal(ru.rejectMessage(reason), text, `${reason}: rejectMessage возвращает словарный текст`);
    }
  });

  it('словарь не содержит лишних ключей и покрывает литералы из server/*.js', () => {
    for (const key of Object.keys(ru.REJECT_MESSAGES)) {
      assert.ok(SERVER_REASONS.includes(key), `лишний ключ словаря: ${key}`);
    }
    const literals = serverReasonLiterals();
    assert.ok(literals.length >= 20, `серверных литералов найдено ${literals.length}`);
    for (const code of literals) {
      assert.ok(
        Object.prototype.hasOwnProperty.call(ru.REJECT_MESSAGES, code),
        `код ${code} из server/*.js не покрыт словарём`
      );
    }
  });

  it('заказанные формулировки совпадают дословно', () => {
    for (const [reason, text] of Object.entries(REQUIRED_TEXTS)) {
      assert.equal(ru.rejectMessage(reason), text, reason);
    }
  });

  it('неизвестная причина не показывает английский код', () => {
    for (const bad of ['unknown', 'some_future_code', '', null, undefined, 42, {}, 'toString']) {
      const text = ru.rejectMessage(bad);
      assert.equal(text, ru.UNKNOWN_REJECT_MESSAGE, `причина ${String(bad)}`);
      assert.equal(hasLatin(text), false, 'в тексте-заглушке нет латиницы');
    }
  });

  it('в бою too_far уточняется (у каждого отряда своя дальность хода), остальные причины те же', () => {
    const mapText = ru.rejectMessage('too_far');
    const battleText = ru.rejectMessage('too_far', { phase: 'battle' });
    assert.equal(mapText, 'Слишком далеко (максимум 5 клеток)');
    assert.match(battleText, /за один ход/);
    assert.notEqual(battleText, mapText);
    assert.equal(hasLatin(battleText), false);
    assert.equal(
      ru.rejectMessage('not_your_turn', { phase: 'battle' }),
      ru.REJECT_MESSAGES.not_your_turn
    );
    assert.equal(ru.rejectMessage('not_enough_mana', { phase: 'adventure' }), 'Недостаточно маны');
  });
});

describe('J1: фразы действий для журнала', () => {
  it('фразы действий карты и боя — человеческий русский текст', () => {
    assert.equal(ru.actionPhrase({ type: 'build_barracks' }), 'Построена казарма');
    assert.equal(ru.actionPhrase({ type: 'recruit_pikeman' }), 'Нанят пикинёр');
    assert.equal(ru.actionPhrase({ type: 'recruit_archer' }), 'Нанят стрелок');
    assert.equal(ru.actionPhrase({ type: 'recruit_cavalry' }), 'Нанята кавалерия');
    assert.equal(ru.actionPhrase({ type: 'recruit_mage' }), 'Нанят маг');
    assert.equal(ru.actionPhrase({ type: 'end_turn' }), 'Ход завершён');
    assert.equal(ru.actionPhrase({ type: 'defend' }), 'Оборона (+2 к защите)');
    assert.equal(ru.actionPhrase({ type: 'wait' }), 'Отряд ждёт');
    assert.equal(ru.actionPhrase({ type: 'attack' }), 'Атака');
    assert.equal(ru.actionPhrase({ type: 'spell', spell: 'fireball' }), 'Огненный шар');
    assert.equal(ru.actionPhrase({ type: 'spell', spell: 'heal' }), 'Лечение');
    assert.equal(ru.actionPhrase({ type: 'spell', spell: 'other' }), 'Заклинание');
    assert.equal(ru.actionPhrase({ type: 'move_hero', to: { x: 5, y: 3 } }), 'Герой идёт на (5,3)');
    assert.equal(ru.actionPhrase({ type: 'move_hero' }), 'Герой идёт');
    assert.equal(ru.actionPhrase({ type: 'move', to: { x: 2, y: 1 } }), 'Отряд идёт на (2,1)');
    assert.equal(ru.actionPhrase({ type: 'choose_color', color: 'blue' }), 'Выбран цвет: синий');
    assert.equal(ru.actionPhrase({ type: 'choose_color' }), 'Выбран цвет знамени');
  });

  it('награда за сундук: +1 уровень или +300 золота', () => {
    assert.equal(
      ru.actionPhrase({ type: 'choose_chest_reward', reward: 'level' }),
      'Награда за сундук: +1 уровень'
    );
    assert.equal(
      ru.actionPhrase({ type: 'choose_chest_reward', reward: 'gold' }),
      'Награда за сундук: +300 золота'
    );
    assert.equal(ru.actionPhrase({ type: 'choose_chest_reward' }), 'Награда за сундук');
  });

  it('мусор и неизвестные действия не ломают журнал и не светят коды', () => {
    for (const bad of [null, undefined, 42, 'end_turn', {}, { type: 'future_action' }]) {
      const text = ru.actionPhrase(bad);
      assert.equal(text, ru.UNKNOWN_ACTION_PHRASE, JSON.stringify(bad));
      assert.equal(hasLatin(text), false);
    }
    assert.equal(ru.actionsPhrase([]), '');
    assert.equal(ru.actionsPhrase(null), '');
    assert.equal(ru.actionsPhrase('nope'), '');
  });

  it('список действий (ход бота / бой) склеивается стрелками без английских кодов', () => {
    const actions = [
      { type: 'build_barracks' },
      { type: 'recruit_pikeman' },
      { type: 'move_hero', to: { x: 4, y: 2 } },
      { type: 'end_turn' },
    ];
    const text = ru.actionsPhrase(actions);
    assert.equal(text, 'Построена казарма → Нанят пикинёр → Герой идёт на (4,2) → Ход завершён');
    assert.equal(hasLatin(text), false);
    assert.equal(text.includes('{'), false, 'в журнале нет сырого JSON');
  });

  it('все фразы словаря — русские и без латиницы', () => {
    for (const [type, text] of Object.entries(ru.ACTION_PHRASES)) {
      assert.ok(hasCyrillic(text), `${type}: нет кириллицы`);
      assert.equal(hasLatin(text), false, `${type}: латиница в фразе «${text}»`);
    }
  });
});

describe('J1: умные кнопки и русские подписи', () => {
  it('цены подсказок синхронны с server/engine.js, тост — 2.5 секунды', () => {
    assert.equal(ru.BARRACKS_COST_HINT, engine.BARRACKS_COST);
    assert.equal(ru.RECRUIT_COSTS.pikeman, engine.RECRUIT_PIKEMAN_COST);
    assert.equal(ru.RECRUIT_COSTS.archer, engine.RECRUIT_ARCHER_COST);
    assert.equal(ru.RECRUIT_COSTS.cavalry, engine.RECRUIT_CAVALRY_COST);
    assert.equal(ru.RECRUIT_COSTS.mage, engine.RECRUIT_MAGE_COST);
    assert.equal(ru.TOAST_DURATION_MS, 2500);
  });

  it('найм блокируется без казармы и при нехватке золота, с понятной подсказкой', () => {
    assert.equal(
      ru.recruitBlockHint({ player: { hasBarracks: false, gold: 999 }, cost: 50 }),
      'Сначала постройте казарму (200 золота)'
    );
    assert.equal(
      ru.recruitBlockHint({ player: { hasBarracks: true, gold: 40 }, cost: 50 }),
      'Недостаточно золота: нужно 50'
    );
    assert.equal(ru.recruitBlockHint({ player: { hasBarracks: true, gold: 50 }, cost: 50 }), '');
    assert.equal(ru.recruitBlockHint({ player: { hasBarracks: true, gold: 250 }, cost: 200 }), '');
    assert.equal(
      ru.recruitBlockHint({ player: null, cost: 50 }),
      'Сначала постройте казарму (200 золота)'
    );
    assert.equal(
      ru.recruitBlockHint({
        player: { hasBarracks: true, gold: 500 },
        cost: 50,
        baseHint: 'Сейчас идёт бой',
      }),
      'Сейчас идёт бой'
    );
    assert.equal(hasLatin(ru.recruitBlockHint({ player: { hasBarracks: false }, cost: 50 })), false);
  });

  it('кнопка казармы: уже построена / мало золота / доступна', () => {
    assert.equal(
      ru.barracksBlockHint({ player: { hasBarracks: true, gold: 900 } }),
      'Казарма уже построена'
    );
    assert.equal(
      ru.barracksBlockHint({ player: { hasBarracks: false, gold: 199 } }),
      'Недостаточно золота: нужно 200'
    );
    assert.equal(ru.barracksBlockHint({ player: { hasBarracks: false, gold: 200 } }), '');
    assert.equal(
      ru.barracksBlockHint({
        player: { hasBarracks: false, gold: 900 },
        baseHint: 'Сейчас ход соперника',
      }),
      'Сейчас ход соперника'
    );
  });

  it('adventureBlockHint: анимация, бой, награда, чужой ход, конец игры', () => {
    const base = { myPlayerId: 'p1', isAnimating: false, gameOver: false };
    const state = { phase: 'adventure', currentPlayerId: 'p1' };
    assert.equal(ru.adventureBlockHint({ ...base, state }), '');
    assert.equal(ru.adventureBlockHint({ ...base, state, gameOver: true }), 'Игра окончена');
    assert.equal(ru.adventureBlockHint({ ...base, state: null }), 'Партия ещё не началась');
    assert.equal(
      ru.adventureBlockHint({ ...base, state, isAnimating: true }),
      'Дождитесь окончания анимации'
    );
    assert.equal(
      ru.adventureBlockHint({ ...base, state: { phase: 'battle', currentPlayerId: 'p1' } }),
      'Сейчас идёт бой'
    );
    assert.equal(
      ru.adventureBlockHint({
        ...base,
        state: { phase: 'adventure', currentPlayerId: 'p1', pendingReward: { playerId: 'p1' } },
      }),
      'Сначала выберите награду за сундук'
    );
    assert.equal(
      ru.adventureBlockHint({ ...base, state: { phase: 'adventure', currentPlayerId: 'p2' } }),
      'Сейчас ход соперника'
    );
  });

  it('BUTTON_LABELS: все кнопки переведены и совпадают с index.html', () => {
    const html = readPublic('index.html');
    const ids = [
      'end-turn',
      'build-barracks',
      'recruit-pikeman',
      'recruit-archer',
      'recruit-cavalry',
      'recruit-mage',
      'wait-btn',
    ];
    for (const id of ids) {
      assert.equal(typeof ru.BUTTON_LABELS[id], 'string', `нет подписи для #${id}`);
      assert.equal(hasLatin(ru.BUTTON_LABELS[id]), false, `латиница в подписи #${id}`);
      assert.ok(html.includes(`id="${id}"`), `в index.html нет кнопки #${id}`);
    }
    assert.equal(ru.BUTTON_LABELS['end-turn'], 'Завершить ход');
    assert.equal(ru.BUTTON_LABELS['wait-btn'], 'Ждать');
    assert.equal(ru.BUTTON_LABELS['recruit-cavalry'], 'Нанять кавалерию (-150)');
    assert.equal(ru.BUTTON_LABELS['recruit-mage'], 'Нанять мага (-200)');
    // Кнопки, чьи подписи уже переведены в разметке, совпадают со словарём дословно.
    for (const id of ['end-turn', 'build-barracks', 'recruit-pikeman', 'recruit-archer', 'wait-btn']) {
      assert.ok(
        html.includes(`id="${id}" type="button">${ru.BUTTON_LABELS[id]}</button>`),
        `#${id}: подпись в index.html разошлась со словарём`
      );
    }
  });
});

describe('J1: клиент, разметка и стили', () => {
  it('client.js: импорт словаря, человеческий лог отказов и тост вместо «ОТКАЗ: код»', () => {
    const client = readPublic('client.js');
    assert.match(client, /from '\.\/messages_ru\.js'/);
    assert.match(client, /rejectMessage\(reason, \{ phase: state && state\.phase \}\)/);
    assert.match(client, /const message = rejectMessage\(reason/);
    assert.match(client, /log\(message, undefined, 'reject'\)/);
    assert.match(client, /showToast\(message\)/);
    assert.equal(client.includes('ОТКАЗ: ${payload.reason}'), false, 'сырой код отказа не пишем в UI-лог');
    assert.equal(client.includes('Отказ: ${reason}'), false, 'подсказка лобби без английского кода');
    assert.match(client, /function showToast\(text\)/);
    assert.match(client, /toastEl\.hidden = true/);
    assert.match(client, /TOAST_DURATION_MS/, 'тост живёт 2.5 с из словаря');
    assert.match(client, /const toastEl = document\.getElementById\('toast'\)/);
  });

  it('client.js: журнал переводит lastAction/botActions в фразы, а не в JSON', () => {
    const client = readPublic('client.js');
    assert.match(client, /actionPhrase\(payload\.lastAction\)/);
    assert.match(client, /actionsPhrase\(botActions\)/);
    assert.match(client, /actionsPhrase\(payload\.finalBattle\.actions\)/);
    assert.match(client, /actionsPhrase\(battleActions\)/);
    assert.match(client, /function log\(message, payload, kind\)/);
    for (const raw of ["log('state_update'", "log('battle_update'", "log('game_start'", "log('state_sync'", "log('battle_started'", "log('game_over'", "log('room_joined'", "log('room_colors'"]) {
      assert.equal(client.includes(raw), false, `сырой лог остался: ${raw}`);
    }
    assert.match(client, /Ход ИИ: \$\{actionsPhrase\(botActions\)\}/);
    assert.match(client, /`Ход: \$\{actionPhrase\(payload\.lastAction\)\}/);
  });

  it('client.js: умные кнопки и русские подписи подключены, старые инварианты целы', () => {
    const client = readPublic('client.js');
    assert.match(client, /function applyRussianLabels\(\)/);
    assert.match(client, /applyRussianLabels\(\);/);
    assert.match(client, /BUTTON_LABELS/);
    assert.match(client, /function applySmartActionButtons\(\)/);
    assert.match(client, /applySmartActionButtons\(\);/);
    assert.match(client, /function setSmartButton\(button, hint\)/);
    assert.match(client, /button\.title = hint/);
    assert.match(client, /recruitBlockHint\(\{ player: me, cost: RECRUIT_COSTS\[unit\], baseHint \}\)/);
    assert.match(client, /barracksBlockHint\(\{ player: me, baseHint \}\)/);
    assert.match(client, /adventureBlockHint\(\{ state, myPlayerId, isAnimating, gameOver \}\)/);
    // Регрессия: старые вызовы и инварианты (их проверяют прежние тесты) не менялись.
    assert.ok(client.includes('setButtonDisabled(recruitCavalryBtn, !canAdventure)'));
    assert.ok(client.includes('setButtonDisabled(recruitMageBtn, !canAdventure)'));
    assert.match(client, /get lobby\(\)/);
    assert.equal(client.split('Math.random(').length - 1, 1, 'Math.random только в loadOrCreateSessionId');
    assert.match(client.slice(-200), /renderStatus\(\);\s*renderHeroPanel\(\);/);
    assert.match(client, /get toast\(\)/);
  });

  it('index.html: русские подписи, тост и совместимость со старым тестом найма', () => {
    const html = readPublic('index.html');
    assert.ok(html.includes('id="toast" class="toast" role="status" aria-live="polite" hidden'));
    assert.ok(html.includes('Золото: <span id="hero-gold">'));
    assert.ok(html.includes('Золото: <span id="gold">'));
    assert.ok(html.includes('комната: —'));
    assert.equal(html.includes('>End turn<'), false);
    assert.equal(html.includes('>Wait<'), false);
    assert.equal(html.includes('Gold:'), false);
    assert.equal(html.includes('Build Barracks'), false);
    assert.equal(html.includes('Recruit pikeman'), false);
    assert.equal(html.includes('Recruit archer'), false);
    // Эти две строки закреплены старым test/new_units.test.js — видимую подпись ставит client.js.
    assert.ok(html.includes('Recruit cavalry (-150)'));
    assert.ok(html.includes('Recruit mage (-200)'));
  });

  it('style.css: стили тоста и подсветки отказа на месте', () => {
    const css = readPublic('style.css');
    assert.match(css, /\.toast \{/);
    assert.match(css, /\.toast--visible \{/);
    assert.match(css, /\.toast\[hidden\] \{/);
    assert.match(css, /#log > div\.log-row--reject \{/);
  });

  it('messages_ru.js — чистый модуль: без DOM, таймеров и случайности', () => {
    const src = readPublic('messages_ru.js');
    assert.equal(/\bdocument\.|\bwindow\./.test(src), false, 'DOM не используется');
    assert.equal(src.includes('Math.random('), false, 'случайность не используется');
    assert.equal(src.includes('setTimeout('), false, 'таймеры не используются');
    assert.equal(src.includes('setInterval('), false, 'интервалы не используются');
  });

  it('ни один русский текст словаря не содержит английских кодов', () => {
    const texts = [
      ...Object.values(ru.REJECT_MESSAGES),
      ...Object.values(ru.BATTLE_REJECT_MESSAGES),
      ...Object.values(ru.ACTION_PHRASES),
      ...Object.values(ru.ADVENTURE_HINTS),
      ...Object.values(ru.BUTTON_LABELS),
    ];
    for (const text of texts) {
      assert.equal(/[A-Za-z_]/.test(text), false, `английский код в тексте: ${text}`);
      assert.ok(hasCyrillic(text), `нет кириллицы: ${text}`);
    }
  });
});



