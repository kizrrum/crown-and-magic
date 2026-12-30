'use strict';

// Ступень L, шаг L1: тесты клиентской локализации (public/i18n.js и подключение в UI).
// Проверяют полноту словарей ru/en, выбор/сохранение/автоопределение языка,
// переводы отказов/действий/подсказок/лобби/героя/награды/плашки хода и
// статические инварианты index.html, style.css и client.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');

function loadPublic(name) {
  return import(pathToFileURL(path.join(PUBLIC, name)).href);
}
function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC, name), 'utf8');
}

const CYRILLIC = /[А-Яа-яЁё]/;

function createStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
    removeItem(key) {
      data.delete(key);
    },
    dump() {
      return Object.fromEntries(data);
    },
  };
}

function placeholdersOf(text) {
  return (text.match(/\{[a-zA-Z]+\}/g) || []).sort().join(',');
}
function tagsOf(text) {
  return (text.match(/<\/?[a-z]+>/g) || []).sort().join(',');
}

async function resetToRu(i18n) {
  i18n.setLanguage('ru', { persist: false });
}

test('i18n: поддерживаемые языки, ключ localStorage и задел под zh/es', async () => {
  const i18n = await loadPublic('i18n.js');
  assert.deepEqual([...i18n.SUPPORTED_LANGUAGES], ['ru', 'en']);
  assert.deepEqual([...i18n.LANGUAGES], ['ru', 'en']);
  assert.equal(i18n.DEFAULT_LANGUAGE, 'ru');
  assert.equal(i18n.FALLBACK_LANGUAGE, 'en');
  assert.equal(i18n.LANGUAGE_STORAGE_KEY, 'cm:lang');
  assert.ok(Array.isArray(i18n.PLANNED_LANGUAGES));
  assert.ok(i18n.PLANNED_LANGUAGES.includes('zh'));
  assert.ok(i18n.PLANNED_LANGUAGES.includes('es'));
  // Задел: метаданные для будущих языков уже есть, а словари — только для ru/en.
  for (const code of ['ru', 'en', 'zh', 'es']) {
    assert.equal(typeof i18n.LANGUAGE_META[code].name, 'string');
    assert.ok(i18n.LANGUAGE_META[code].name.length > 0);
    assert.ok(i18n.LANGUAGE_META[code].short.length > 0);
  }
  assert.equal(i18n.LANGUAGE_META.ru.short, 'RU');
  assert.equal(i18n.LANGUAGE_META.en.short, 'EN');
  assert.deepEqual(Object.keys(i18n.DICTIONARIES).sort(), ['en', 'ru']);
  assert.equal(i18n.isSupportedLanguage('zh'), false);
  assert.equal(i18n.isSupportedLanguage('es'), false);
});

test('i18n: словари ru и en полны, без пустых строк и с одинаковыми ключами', async () => {
  const i18n = await loadPublic('i18n.js');
  const ru = i18n.DICTIONARIES.ru;
  const en = i18n.DICTIONARIES.en;
  const ruKeys = Object.keys(ru).sort();
  const enKeys = Object.keys(en).sort();
  assert.deepEqual(enKeys, ruKeys, 'наборы ключей ru и en должны совпадать');
  assert.ok(ruKeys.length >= 200, `ожидается не меньше 200 ключей, есть ${ruKeys.length}`);

  let cyrillicRu = 0;
  for (const key of ruKeys) {
    assert.equal(typeof ru[key], 'string', `ru[${key}] — строка`);
    assert.equal(typeof en[key], 'string', `en[${key}] — строка`);
    assert.ok(ru[key].trim().length > 0, `ru[${key}] не пустой`);
    assert.ok(en[key].trim().length > 0, `en[${key}] не пустой`);
    if (CYRILLIC.test(ru[key])) cyrillicRu += 1;
    assert.equal(CYRILLIC.test(en[key]), false, `en[${key}] без кириллицы: ${en[key]}`);
    assert.equal(
      placeholdersOf(ru[key]),
      placeholdersOf(en[key]),
      `плейсхолдеры {…} совпадают в ru/en для ${key}`
    );
    assert.equal(tagsOf(ru[key]), tagsOf(en[key]), `HTML-теги совпадают в ru/en для ${key}`);
  }
  assert.ok(cyrillicRu > ruKeys.length * 0.9, 'русский словарь должен быть на кириллице');

  // Ключевые группы интерфейса присутствуют в обоих словарях.
  const required = [
    'common.yes',
    'common.no',
    'player.ai',
    'header.rules',
    'header.rulesTitle',
    'room.label',
    'room.empty',
    'sound.onTitle',
    'sound.offTitle',
    'lobby.title',
    'lobby.roomPlaceholder',
    'lobby.vsAi',
    'lobby.waitingRoom',
    'lobby.stats',
    'lobby.defaultHint',
    'color.blue',
    'color.gold',
    'button.endTurn',
    'button.buildBarracks',
    'button.recruitPikeman',
    'button.recruitArcher',
    'button.recruitCavalry',
    'button.recruitMage',
    'button.wait',
    'button.defend',
    'button.fireball',
    'button.heal',
    'unit.pikeman',
    'unit.archer',
    'unit.cavalry',
    'unit.mage',
    'unit.goblin',
    'map.title',
    'reward.prompt',
    'reward.gold300',
    'reward.level1',
    'battle.title',
    'battle.round',
    'battle.mana',
    'battle.manaEmpty',
    'hero.title',
    'hero.armyEmpty',
    'hero.total',
    'hero.incomeValue',
    'hero.incomeZero',
    'hero.bonusValue',
    'status.title',
    'status.logTitle',
    'turn.gameOver',
    'turn.waitingOpponent',
    'turn.waiting',
    'turn.mine',
    'turn.opponent',
    'gameOver.newGame',
    'gameOver.rematch',
    'gameOver.win',
    'gameOver.lose',
    'banner.win',
    'banner.lose',
    'banner.opponentWin',
    'log.connected',
    'log.disconnected',
    'log.battleStarted',
    'log.battleRound',
    'hint.game_over',
    'hint.battle',
    'hint.notEnoughGold',
    'action.end_turn',
    'action.attack',
    'action.moveHeroTo',
    'action.spellFireball',
    'rules.title',
    'rules.goalTitle',
    'rules.goal1',
    'rules.goal6',
    'rules.townTitle',
    'rules.townIntro',
    'rules.colUnit',
    'rules.colRange',
    'rules.battleTitle',
    'rules.battle1',
    'rules.battle9',
    'rules.footHint',
    'rules.ok',
  ];
  for (const key of required) {
    assert.ok(Object.prototype.hasOwnProperty.call(ru, key), `ru: есть ключ ${key}`);
    assert.ok(Object.prototype.hasOwnProperty.call(en, key), `en: есть ключ ${key}`);
  }

  // Правила: числа и разметка сохранены в обоих языках.
  assert.match(ru['rules.battle1'], /8×6/);
  assert.match(en['rules.battle1'], /8×6/);
  assert.match(ru['rules.battle8'], /9/);
  assert.match(en['rules.battle8'], /9/);
  assert.match(ru['rules.goal2'], /24×18/);
  assert.match(en['rules.goal2'], /24×18/);
  assert.match(ru['rules.goal1'], /<b>Цель:<\/b>/);
  assert.match(en['rules.goal1'], /<b>Goal:<\/b>/);
});

test('i18n: нормализация тега и автоопределение языка (localStorage → navigator.language → ru/en)', async () => {
  const i18n = await loadPublic('i18n.js');
  assert.equal(i18n.normalizeLanguage('en'), 'en');
  assert.equal(i18n.normalizeLanguage('EN-us'), 'en');
  assert.equal(i18n.normalizeLanguage('ru_RU'), 'ru');
  assert.equal(i18n.normalizeLanguage(' ru '), 'ru');
  assert.equal(i18n.normalizeLanguage('zh-CN'), null);
  assert.equal(i18n.normalizeLanguage('es-ES'), null);
  assert.equal(i18n.normalizeLanguage('de-DE'), null);
  assert.equal(i18n.normalizeLanguage(''), null);
  assert.equal(i18n.normalizeLanguage(null), null);
  assert.equal(i18n.normalizeLanguage(42), null);
  assert.equal(i18n.isSupportedLanguage('en-US'), true);
  assert.equal(i18n.isSupportedLanguage('ru-RU'), true);

  // Сохранённый выбор важнее языка браузера.
  const saved = createStorage({ 'cm:lang': 'en' });
  assert.equal(i18n.detectLanguage({ storage: saved, navigator: { language: 'ru-RU' } }), 'en');
  // Невалидное сохранение игнорируется — берётся navigator.
  const invalid = createStorage({ 'cm:lang': 'de' });
  assert.equal(i18n.detectLanguage({ storage: invalid, navigator: { language: 'en-US' } }), 'en');
  // Нет сохранения — решает язык браузера: ru-локали → 'ru', все остальные → 'en'.
  assert.equal(
    i18n.detectLanguage({ storage: null, navigator: { language: 'ru-RU', languages: ['ru-RU', 'en-US'] } }),
    'ru'
  );
  assert.equal(
    i18n.detectLanguage({ storage: null, navigator: { language: 'de-DE', languages: ['de-DE', 'en-GB'] } }),
    'en'
  );
  // Русскими считаются только локали, начинающиеся с 'ru' (любой регистр и разделитель).
  for (const tag of ['ru', 'RU', 'ru-RU', 'RU-ru', 'ru_RU', ' ru-BY ']) {
    assert.equal(i18n.detectLanguage({ storage: null, navigator: { language: tag } }), 'ru', `ru-локаль: ${tag}`);
  }
  // Международная аудитория: любая другая локаль даёт базовый английский.
  for (const tag of ['de-DE', 'en-US', 'zh-CN', 'uk-UA', 'fr', 'es-ES']) {
    assert.equal(i18n.detectLanguage({ storage: null, navigator: { language: tag } }), 'en', `не-ru локаль: ${tag}`);
  }
  // Пустой language — берётся первый язык из languages; без данных о языке — 'en'.
  assert.equal(i18n.detectLanguage({ storage: null, navigator: { languages: ['ru-RU', 'en-US'] } }), 'ru');
  assert.equal(i18n.detectLanguage({ storage: null, navigator: { language: '', languages: ['en-GB'] } }), 'en');
  // Браузера нет вовсе (Node, юнит-тесты) — прежний DEFAULT_LANGUAGE.
  assert.equal(i18n.detectLanguage({ storage: null, navigator: null }), 'ru');
  assert.equal(i18n.detectLanguage({ storage: null, navigator: {} }), 'en');
  // Сбой localStorage не должен ломать определение языка.
  const brokenStorage = {
    getItem() {
      throw new Error('storage disabled');
    },
    setItem() {
      throw new Error('storage disabled');
    },
  };
  assert.equal(i18n.detectLanguage({ storage: brokenStorage, navigator: { language: 'en-US' } }), 'en');
  assert.equal(i18n.readStoredLanguage(brokenStorage), null);
  // Запись не падает при недоступном хранилище.
  assert.equal(i18n.saveStoredLanguage('en', brokenStorage), 'en');
  assert.equal(i18n.saveStoredLanguage('fr', saved), null);
});

test('i18n: t() подставляет параметры, переводит и безопасно обрабатывает неизвестные ключи', async () => {
  const i18n = await loadPublic('i18n.js');
  assert.equal(i18n.t('room.label', { room: 'cm-4821' }, 'ru'), 'комната: cm-4821');
  assert.equal(i18n.t('room.label', { room: 'cm-4821' }, 'en'), 'room: cm-4821');
  assert.equal(i18n.t('room.empty', {}, 'ru'), 'комната: —');
  assert.equal(i18n.t('room.empty', {}, 'en'), 'room: —');
  assert.equal(
    i18n.t('lobby.stats', { total: 3, aiWins: 1, activeRooms: 2 }, 'ru'),
    'Сыграно партий: 3 · Побед над ИИ: 1 · Активных комнат: 2'
  );
  assert.equal(
    i18n.t('lobby.stats', { total: 3, aiWins: 1, activeRooms: 2 }, 'en'),
    'Games played: 3 · Wins vs AI: 1 · Active rooms: 2'
  );
  assert.equal(
    i18n.t('lobby.waitingRoom', { room: 'cm-9' }, 'en'),
    'Room cm-9: waiting for an opponent…'
  );
  assert.equal(i18n.t('action.spellFireball', {}, 'ru'), 'Огненный шар');
  assert.equal(i18n.t('action.spellFireball', {}, 'en'), 'Fireball');
  assert.equal(i18n.t('reward.gold', { gold: 150 }, 'en'), 'Gold (+150)');
  assert.equal(i18n.t('hero.stackHpAria', { label: 'Pikeman' }, 'en'), 'Stack health: Pikeman');
  // Пропущенный параметр оставляет плейсхолдер, лишние параметры игнорируются.
  assert.equal(i18n.t('room.label', {}, 'en'), 'room: {room}');
  assert.equal(i18n.t('room.label', { room: 'x', extra: 1 }, 'en'), 'room: x');
  // Неизвестный ключ возвращает сам ключ, а не падает.
  assert.equal(i18n.t('no.such.key', {}, 'en'), 'no.such.key');
  assert.equal(i18n.hasKey('ru', 'action.attack'), true);
  assert.equal(i18n.hasKey('en', 'action.attack'), true);
  assert.equal(i18n.hasKey('en', 'no.such.key'), false);
  assert.equal(i18n.dictionaryFor('en')['action.attack'], 'Attack');
  await resetToRu(i18n);
  // Неизвестный язык в t() трактуется как текущий.
  assert.equal(i18n.t('action.attack', {}, 'fr'), 'Атака');
  i18n.setLanguage('en', { persist: false });
  assert.equal(i18n.t('action.attack', {}, 'fr'), 'Attack');
  assert.equal(i18n.t('action.attack'), 'Attack');
  await resetToRu(i18n);
  assert.equal(i18n.t('action.attack'), 'Атака');
});

test('i18n: setLanguage сохраняет выбор в cm:lang и переключает текущий язык', async () => {
  const i18n = await loadPublic('i18n.js');
  const storage = createStorage();
  try {
    i18n.resetLanguage();
    i18n.setLanguage('ru', { persist: false });
    assert.equal(i18n.getLanguage(), 'ru');
    assert.equal(storage.getItem('cm:lang'), null);

    assert.equal(i18n.setLanguage('en', { storage }), 'en');
    assert.equal(storage.getItem('cm:lang'), 'en');
    assert.equal(i18n.getLanguage(), 'en');
    assert.equal(i18n.t('action.attack'), 'Attack');
    assert.equal(i18n.t('banner.win'), 'Victory!');

    // Новый «запуск»: detectLanguage читает сохранённый cm:lang.
    i18n.resetLanguage();
    assert.equal(i18n.detectLanguage({ storage }), 'en');

    // Переключение обратно сохраняется.
    assert.equal(i18n.setLanguage('ru', { storage }), 'ru');
    assert.equal(storage.getItem('cm:lang'), 'ru');
    assert.equal(i18n.t('action.attack'), 'Атака');

    // Неподдерживаемый язык игнорируется и не перетирает сохранение.
    assert.equal(i18n.setLanguage('zh', { storage }), 'ru');
    assert.equal(storage.getItem('cm:lang'), 'ru');
    assert.equal(i18n.getLanguage(), 'ru');

    // persist: false меняет язык на сессию, но не трогает localStorage.
    assert.equal(i18n.setLanguage('en', { storage, persist: false }), 'en');
    assert.equal(i18n.getLanguage(), 'en');
    assert.equal(storage.getItem('cm:lang'), 'ru');
  } finally {
    await resetToRu(i18n);
    i18n.resetLanguage();
  }
});

test('i18n: автоопределение по window.localStorage / window.navigator', async () => {
  const i18n = await loadPublic('i18n.js');
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const prevWindow = globalThis.window;
  try {
    const storage = createStorage();
    globalThis.window = {
      localStorage: storage,
      navigator: { language: 'en-US', languages: ['en-US', 'ru-RU'] },
    };
    i18n.resetLanguage();
    assert.equal(i18n.getLanguage(), 'en');
    assert.equal(i18n.t('action.attack'), 'Attack');

    // Сохранение выбора в window.localStorage.
    i18n.setLanguage('ru');
    assert.equal(storage.getItem('cm:lang'), 'ru');
    i18n.resetLanguage();
    assert.equal(i18n.getLanguage(), 'ru');
    assert.equal(i18n.t('action.attack'), 'Атака');

    // Невалидное сохранение → снова navigator (en).
    storage.setItem('cm:lang', 'xx');
    i18n.resetLanguage();
    assert.equal(i18n.getLanguage(), 'en');

    // Недоступный localStorage → navigator.
    globalThis.window = {
      localStorage: {
        getItem() {
          throw new Error('denied');
        },
        setItem() {
          throw new Error('denied');
        },
      },
      navigator: { language: 'ru-RU' },
    };
    i18n.resetLanguage();
    assert.equal(i18n.getLanguage(), 'ru');
    assert.equal(i18n.setLanguage('en'), 'en'); // запись не бросила
    assert.equal(i18n.getLanguage(), 'en');
  } finally {
    if (hadWindow) globalThis.window = prevWindow;
    else delete globalThis.window;
    i18n.resetLanguage();
    i18n.setLanguage('ru', { persist: false });
  }
});

test('i18n: applyI18n переводит data-атрибуты и безопасен без DOM', async () => {
  const i18n = await loadPublic('i18n.js');
  assert.doesNotThrow(() => i18n.applyI18n(null));
  assert.doesNotThrow(() => i18n.applyI18n({}));
  assert.doesNotThrow(() => i18n.applyI18n(undefined, 'en'));

  function fakeEl(attrs = {}) {
    return {
      attrs: { ...attrs },
      textContent: '',
      innerHTML: '',
      childNodes: [],
      setAttribute(name, value) {
        this.attrs[name] = String(value);
      },
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
      },
    };
  }
  const textEl = fakeEl({ 'data-i18n': 'action.attack' });
  const htmlEl = fakeEl({ 'data-i18n-html': 'rules.goal1' });
  const titleEl = fakeEl({ 'data-i18n-title': 'sound.onTitle' });
  const ariaEl = fakeEl({ 'data-i18n-aria-label': 'hero.army' });
  const phEl = fakeEl({ 'data-i18n-placeholder': 'lobby.roomPlaceholder' });
  const prefixEl = fakeEl({ 'data-i18n-prefix': 'hero.gold' });
  prefixEl.childNodes = [{ nodeType: 3, nodeValue: 'Золото: ' }, { nodeType: 1 }];
  const map = {
    '[data-i18n]': [textEl],
    '[data-i18n-html]': [htmlEl],
    '[data-i18n-title]': [titleEl],
    '[data-i18n-aria-label]': [ariaEl],
    '[data-i18n-placeholder]': [phEl],
    '[data-i18n-prefix]': [prefixEl],
  };
  const root = {
    querySelectorAll(selector) {
      return map[selector] || [];
    },
  };

  i18n.applyI18n(root, 'en');
  assert.equal(textEl.textContent, 'Attack');
  assert.ok(htmlEl.innerHTML.includes('<b>Goal:</b>'));
  assert.ok(htmlEl.innerHTML.includes('destroy the opponent'));
  assert.equal(titleEl.getAttribute('title'), 'Sound on (click to mute)');
  assert.equal(ariaEl.getAttribute('aria-label'), 'Army');
  assert.equal(phEl.getAttribute('placeholder'), 'e.g. cm-4821');
  assert.equal(prefixEl.childNodes[0].nodeValue, 'Gold: ');

  i18n.applyI18n(root, 'ru');
  assert.equal(textEl.textContent, 'Атака');
  assert.ok(htmlEl.innerHTML.includes('<b>Цель:</b>'));
  assert.equal(titleEl.getAttribute('title'), 'Звук включён (клик — выключить)');
  assert.equal(ariaEl.getAttribute('aria-label'), 'Армия');
  assert.equal(phEl.getAttribute('placeholder'), 'например cm-4821');
  assert.equal(prefixEl.childNodes[0].nodeValue, 'Золото: ');
});

test('messages_ru: rejectMessage переводит все причины отказа на EN и сохраняет RU', async () => {
  const i18n = await loadPublic('i18n.js');
  const msg = await loadPublic('messages_ru.js');
  await resetToRu(i18n);

  const rejectKeys = Object.keys(msg.REJECT_MESSAGES);
  assert.ok(rejectKeys.length >= 30, 'в REJECT_MESSAGES не меньше 30 причин');
  for (const reason of rejectKeys) {
    const ruText = msg.REJECT_MESSAGES[reason];
    assert.equal(msg.rejectMessage(reason), ruText, `RU по умолчанию: ${reason}`);
    assert.equal(msg.rejectMessage(reason, { lang: 'ru' }), ruText, `RU явно: ${reason}`);
    assert.equal(i18n.DICTIONARIES.ru['reject.' + reason], ruText, `ru-словарь: ${reason}`);
    const enText = msg.rejectMessage(reason, { lang: 'en' });
    assert.equal(enText, i18n.DICTIONARIES.en['reject.' + reason], `EN-словарь: ${reason}`);
    assert.equal(CYRILLIC.test(enText), false, `EN без кириллицы: ${reason} → ${enText}`);
    assert.notEqual(enText, reason, 'в UI не должно быть сырого английского кода причины');
    assert.ok(enText.length > 0);
  }

  // Боевая формулировка too_far (без числа: у кавалерии дальность 5) и обычная (5 клеток).
  assert.equal(msg.rejectMessage('too_far', { phase: 'battle' }), msg.BATTLE_REJECT_MESSAGES.too_far);
  assert.equal(msg.rejectMessage('too_far'), msg.REJECT_MESSAGES.too_far);
  const battleEn = msg.rejectMessage('too_far', { phase: 'battle', lang: 'en' });
  assert.equal(battleEn, i18n.DICTIONARIES.en['rejectBattle.too_far']);
  assert.equal(CYRILLIC.test(battleEn), false);
  assert.match(battleEn, /in one turn/);

  // Неизвестная причина и устойчивость к некорректным options.
  assert.equal(msg.rejectMessage('nope'), msg.UNKNOWN_REJECT_MESSAGE);
  assert.equal(CYRILLIC.test(msg.rejectMessage('nope', { lang: 'en' })), false);
  assert.equal(msg.rejectMessage('no_game', null), msg.REJECT_MESSAGES.no_game);
  assert.equal(msg.rejectMessage(null, { lang: 'en' }), i18n.DICTIONARIES.en['reject.unknown']);

  // Смена текущего языка через i18n влияет на rejectMessage без явного lang.
  try {
    i18n.setLanguage('en', { persist: false });
    assert.equal(msg.rejectMessage('not_your_turn'), "It's your opponent's turn");
    assert.equal(msg.rejectMessage('color_taken'), i18n.DICTIONARIES.en['reject.color_taken']);
    assert.equal(CYRILLIC.test(msg.rejectMessage('unknown_action')), false);
  } finally {
    await resetToRu(i18n);
  }
  assert.equal(msg.rejectMessage('not_your_turn'), 'Сейчас ход соперника');
});

test('messages_ru: actionPhrase/actionsPhrase — фразы журнала на RU и EN', async () => {
  const i18n = await loadPublic('i18n.js');
  const msg = await loadPublic('messages_ru.js');
  await resetToRu(i18n);

  // RU-поведение по умолчанию (как раньше).
  assert.equal(msg.actionPhrase({ type: 'move_hero', to: { x: 3, y: 4 } }), 'Герой идёт на (3,4)');
  assert.equal(msg.actionPhrase({ type: 'move', to: { x: 1, y: 2 } }), 'Отряд идёт на (1,2)');
  assert.equal(msg.actionPhrase({ type: 'move_hero' }), 'Герой идёт');
  assert.equal(msg.actionPhrase({ type: 'move', to: { x: 'a', y: 2 } }), 'Отряд идёт');
  assert.equal(msg.actionPhrase({ type: 'choose_chest_reward', reward: 'level' }), 'Награда за сундук: +1 уровень');
  assert.equal(msg.actionPhrase({ type: 'choose_chest_reward', reward: 'gold' }), 'Награда за сундук: +300 золота');
  assert.equal(msg.actionPhrase({ type: 'choose_chest_reward' }), 'Награда за сундук');
  assert.equal(msg.actionPhrase({ type: 'choose_color', color: 'blue' }), 'Выбран цвет: синий');
  assert.equal(msg.actionPhrase({ type: 'choose_color', color: 'gold' }), 'Выбран цвет: золотой');
  assert.equal(msg.actionPhrase({ type: 'choose_color', color: 'pink' }), 'Выбран цвет знамени');
  assert.equal(msg.actionPhrase({ type: 'spell', spell: 'fireball' }), 'Огненный шар');
  assert.equal(msg.actionPhrase({ type: 'spell', spell: 'heal' }), 'Лечение');
  assert.equal(msg.actionPhrase({ type: 'spell', spell: 'meteor' }), 'Заклинание');
  assert.equal(msg.actionPhrase({ type: 'attack' }), 'Атака');
  assert.equal(msg.actionPhrase({ type: 'defend' }), 'Оборона (+2 к защите)');
  assert.equal(msg.actionPhrase({ type: 'wait' }), 'Отряд ждёт');
  assert.equal(msg.actionPhrase({ type: 'end_turn' }), 'Ход завершён');
  assert.equal(msg.actionPhrase({ type: 'recruit_cavalry' }), 'Нанята кавалерия');
  assert.equal(msg.actionPhrase({ type: 'unknown_type' }), 'Действие');
  assert.equal(msg.actionPhrase(null), 'Действие');
  assert.equal(msg.actionPhrase('мусор'), 'Действие');

  // Каждая фраза ACTION_PHRASES имеет ru-значение в словаре и переводится на EN.
  // choose_chest_reward без уточнения reward исторически даёт «Награда за сундук»
  // (общая фраза ACTION_PHRASES используется только как значение словаря).
  assert.equal(msg.actionPhrase({ type: 'choose_chest_reward' }), 'Награда за сундук');
  assert.equal(msg.actionPhrase({ type: 'choose_chest_reward' }, { lang: 'en' }), 'Chest reward');
  for (const type of Object.keys(msg.ACTION_PHRASES)) {
    if (type !== 'choose_chest_reward') {
      assert.equal(msg.actionPhrase({ type }), msg.ACTION_PHRASES[type], `RU: ${type}`);
      const enText = msg.actionPhrase({ type }, { lang: 'en' });
      assert.equal(enText, i18n.DICTIONARIES.en['action.' + type]);
      assert.equal(CYRILLIC.test(enText), false, `EN без кириллицы: ${type} → ${enText}`);
    }
    assert.equal(i18n.DICTIONARIES.ru['action.' + type], msg.ACTION_PHRASES[type], `ru-словарь: ${type}`);
    assert.equal(CYRILLIC.test(i18n.DICTIONARIES.en['action.' + type]), false, `en-словарь: ${type}`);
  }

  // EN-фразы со специальной логикой.
  assert.equal(msg.actionPhrase({ type: 'move_hero', to: { x: 3, y: 4 } }, { lang: 'en' }), 'Hero moves to (3,4)');
  assert.equal(msg.actionPhrase({ type: 'move', to: { x: 1, y: 2 } }, { lang: 'en' }), 'Squad moves to (1,2)');
  assert.equal(msg.actionPhrase({ type: 'move_hero' }, { lang: 'en' }), 'Hero moves');
  assert.equal(msg.actionPhrase({ type: 'move' }, { lang: 'en' }), 'Squad moves');
  assert.equal(msg.actionPhrase({ type: 'choose_chest_reward', reward: 'level' }, { lang: 'en' }), 'Chest reward: +1 level');
  assert.equal(msg.actionPhrase({ type: 'choose_chest_reward', reward: 'gold' }, { lang: 'en' }), 'Chest reward: +300 gold');
  assert.equal(msg.actionPhrase({ type: 'choose_chest_reward' }, { lang: 'en' }), 'Chest reward');
  assert.equal(msg.actionPhrase({ type: 'choose_color', color: 'red' }, { lang: 'en' }), 'Color chosen: red');
  assert.equal(msg.actionPhrase({ type: 'choose_color' }, { lang: 'en' }), 'Banner color chosen');
  assert.equal(msg.actionPhrase({ type: 'spell', spell: 'fireball' }, { lang: 'en' }), 'Fireball');
  assert.equal(msg.actionPhrase({ type: 'spell', spell: 'heal' }, { lang: 'en' }), 'Heal');
  assert.equal(msg.actionPhrase({ type: 'spell', spell: 'meteor' }, { lang: 'en' }), 'Spell');
  assert.equal(msg.actionPhrase({ type: 'attack' }, { lang: 'en' }), 'Attack');
  assert.equal(msg.actionPhrase({ type: 'defend' }, { lang: 'en' }), 'Defend (+2 defense)');
  assert.equal(msg.actionPhrase({ type: 'wait' }, { lang: 'en' }), 'Squad waits');
  assert.equal(msg.actionPhrase({ type: 'end_turn' }, { lang: 'en' }), 'Turn ended');
  assert.equal(msg.actionPhrase({ type: 'unknown_type' }, { lang: 'en' }), 'Action');
  assert.equal(msg.actionPhrase(null, { lang: 'en' }), 'Action');

  // actionsPhrase склеивает фразы через « → » и переводит весь список.
  assert.equal(
    msg.actionsPhrase([{ type: 'attack' }, { type: 'defend' }]),
    'Атака → Оборона (+2 к защите)'
  );
  assert.equal(
    msg.actionsPhrase([{ type: 'attack' }, { type: 'defend' }], { lang: 'en' }),
    'Attack → Defend (+2 defense)'
  );
  assert.equal(msg.actionsPhrase(null), '');
  assert.equal(msg.actionsPhrase('x', { lang: 'en' }), '');

  // Текущий язык i18n действует и без явного lang.
  try {
    i18n.setLanguage('en', { persist: false });
    assert.equal(msg.actionPhrase({ type: 'end_turn' }), 'Turn ended');
    assert.equal(msg.actionsPhrase([{ type: 'move_hero', to: { x: 5, y: 6 } }]), 'Hero moves to (5,6)');
  } finally {
    await resetToRu(i18n);
  }
  assert.equal(msg.actionPhrase({ type: 'attack' }), 'Атака');
});

test('messages_ru: подсказки «умных» кнопок и константы (RU/EN)', async () => {
  const i18n = await loadPublic('i18n.js');
  const msg = await loadPublic('messages_ru.js');
  await resetToRu(i18n);

  assert.equal(msg.TOAST_DURATION_MS, 2500);
  assert.equal(msg.BARRACKS_COST_HINT, 200);
  assert.deepEqual({ ...msg.RECRUIT_COSTS }, { pikeman: 50, archer: 100, cavalry: 150, mage: 200 });
  assert.equal(msg.UNKNOWN_ACTION_PHRASE, 'Действие');
  assert.equal(msg.UNKNOWN_REJECT_MESSAGE, 'Не удалось выполнить действие');

  // ADVENTURE_HINTS: константы не изменились и совпадают с ru-словарём.
  for (const key of Object.keys(msg.ADVENTURE_HINTS)) {
    assert.equal(i18n.DICTIONARIES.ru['hint.' + key], msg.ADVENTURE_HINTS[key], `hint.${key}`);
  }
  assert.equal(msg.adventureBlockHint({ gameOver: true }), msg.ADVENTURE_HINTS.game_over);
  assert.equal(msg.adventureBlockHint({ state: null }), msg.ADVENTURE_HINTS.no_game);
  assert.equal(
    msg.adventureBlockHint({ state: { phase: 'adventure' }, isAnimating: true }),
    msg.ADVENTURE_HINTS.animation_in_progress
  );
  assert.equal(
    msg.adventureBlockHint({ state: { phase: 'battle' }, myPlayerId: 'p1' }),
    msg.ADVENTURE_HINTS.battle
  );
  assert.equal(
    msg.adventureBlockHint({ state: { phase: 'adventure', pendingReward: {} }, myPlayerId: 'p1' }),
    msg.ADVENTURE_HINTS.reward_pending
  );
  assert.equal(
    msg.adventureBlockHint({ state: { phase: 'adventure', currentPlayerId: 'p2' }, myPlayerId: 'p1' }),
    msg.ADVENTURE_HINTS.not_your_turn
  );
  assert.equal(
    msg.adventureBlockHint({ state: { phase: 'adventure', currentPlayerId: 'p1' }, myPlayerId: 'p1' }),
    ''
  );
  assert.equal(msg.adventureBlockHint({ gameOver: true, lang: 'en' }), 'Game over');
  assert.equal(msg.adventureBlockHint({ state: null, lang: 'en' }), 'The game has not started yet');
  assert.equal(
    msg.adventureBlockHint({ state: { phase: 'battle' }, lang: 'en' }),
    'A battle is in progress'
  );
  assert.equal(
    msg.adventureBlockHint({
      state: { phase: 'adventure', currentPlayerId: 'p2' },
      myPlayerId: 'p1',
      lang: 'en',
    }),
    "It's your opponent's turn"
  );

  // Найм: нет казармы / мало золота / можно / базовая подсказка.
  assert.equal(
    msg.recruitBlockHint({ player: { hasBarracks: false, gold: 500 }, cost: 50, lang: 'ru' }),
    'Сначала постройте казарму (200 золота)'
  );
  assert.equal(
    msg.recruitBlockHint({ player: { hasBarracks: false, gold: 500 }, cost: 50, lang: 'en' }),
    'Build the barracks first (200 gold)'
  );
  assert.equal(
    msg.recruitBlockHint({ player: { hasBarracks: true, gold: 40 }, cost: 50, lang: 'ru' }),
    'Недостаточно золота: нужно 50'
  );
  const hireEn = msg.recruitBlockHint({ player: { hasBarracks: true, gold: 40 }, cost: 150, lang: 'en' });
  assert.equal(hireEn, 'Not enough gold: need 150');
  assert.equal(CYRILLIC.test(hireEn), false);
  assert.equal(msg.recruitBlockHint({ player: { hasBarracks: true, gold: 50 }, cost: 50 }), '');
  assert.equal(msg.recruitBlockHint({ player: null, cost: 50, baseHint: 'занято' }), 'занято');
  assert.equal(msg.recruitBlockHint({ player: null, cost: 50, baseHint: 'busy', lang: 'en' }), 'busy');

  // Казарма: уже построена / мало золота / можно.
  assert.equal(
    msg.barracksBlockHint({ player: { hasBarracks: true, gold: 500 }, lang: 'ru' }),
    'Казарма уже построена'
  );
  assert.equal(
    msg.barracksBlockHint({ player: { hasBarracks: true, gold: 500 }, lang: 'en' }),
    'The barracks is already built'
  );
  assert.equal(
    msg.barracksBlockHint({ player: { hasBarracks: false, gold: 199 }, lang: 'ru' }),
    'Недостаточно золота: нужно 200'
  );
  assert.equal(
    msg.barracksBlockHint({ player: { hasBarracks: false, gold: 199 }, lang: 'en' }),
    'Not enough gold: need 200'
  );
  assert.equal(msg.barracksBlockHint({ player: { hasBarracks: false, gold: 200 } }), '');
  assert.equal(msg.barracksBlockHint({ player: { hasBarracks: false, gold: 0 }, baseHint: 'x' }), 'x');

  // Текущий язык i18n учитывается без явного lang.
  try {
    i18n.setLanguage('en', { persist: false });
    assert.equal(msg.adventureBlockHint({ gameOver: true }), 'Game over');
    assert.equal(msg.barracksBlockHint({ player: { hasBarracks: true } }), 'The barracks is already built');
    assert.equal(
      msg.recruitBlockHint({ player: { hasBarracks: false } }),
      'Build the barracks first (200 gold)'
    );
  } finally {
    await resetToRu(i18n);
  }
  assert.equal(msg.adventureBlockHint({ gameOver: true }), 'Игра окончена');
});

test('lobby_view: подписи цветов и отказы комнаты переводятся, RU-константы сохранены', async () => {
  const i18n = await loadPublic('i18n.js');
  const lobby = await loadPublic('lobby_view.js');
  await resetToRu(i18n);

  assert.deepEqual(
    { ...lobby.COLOR_LABELS },
    { blue: 'Синий', red: 'Красный', green: 'Зелёный', gold: 'Золотой' }
  );
  const ruView = lobby.paletteView({ p1: 'blue', p2: 'red' }, 'p1');
  assert.equal(ruView.myColor, 'blue');
  assert.equal(ruView.opponentColor, 'red');
  assert.deepEqual(
    ruView.swatches.map((s) => [s.color, s.label, s.selected, s.disabled]),
    [
      ['blue', 'Синий', true, false],
      ['red', 'Красный', false, true],
      ['green', 'Зелёный', false, false],
      ['gold', 'Золотой', false, false],
    ]
  );
  const enView = lobby.paletteView({ p1: 'blue', p2: 'red' }, 'p1', 'en');
  assert.deepEqual(
    enView.swatches.map((s) => s.label),
    ['Blue', 'Red', 'Green', 'Gold']
  );
  // Без второго игрока его цвет не блокируется; свой цвет по умолчанию — из палитры.
  const solo = lobby.paletteView({ p1: null, p2: null }, 'p2', 'en');
  assert.equal(solo.myColor, 'red');
  assert.equal(solo.opponentColor, null);
  assert.equal(solo.swatches.find((s) => s.color === 'red').selected, true);
  assert.equal(solo.swatches.find((s) => s.color === 'blue').disabled, false);

  // Отказы комнаты: точные RU-строки и EN-перевод без кириллицы.
  assert.equal(
    lobby.roomRejectedMessage('room_already_started', 'cm-4821'),
    'Комната “cm-4821” уже идёт. Создайте новую комнату или введите другой код.'
  );
  assert.equal(
    lobby.roomRejectedMessage('room_full', 'cm-4821'),
    'Комната “cm-4821” заполнена. Создайте новую комнату или введите другой код.'
  );
  assert.equal(
    lobby.roomRejectedMessage('room_full'),
    'Комната заполнена. Создайте новую комнату или введите другой код.'
  );
  assert.equal(lobby.roomRejectedMessage('color_taken', 'cm-1'), '');
  const startedEn = lobby.roomRejectedMessage('room_already_started', 'cm-4821', 'en');
  assert.equal(
    startedEn,
    'Room “cm-4821” is already in progress. Create a new room or enter another code.'
  );
  assert.equal(CYRILLIC.test(startedEn), false);
  const fullEn = lobby.roomRejectedMessage('room_full', 'cm-4821', 'en');
  assert.equal(fullEn, 'Room “cm-4821” is full. Create a new room or enter another code.');
  assert.equal(CYRILLIC.test(fullEn), false);

  // Текущий язык i18n влияет на палитру и отказы без явного lang.
  try {
    i18n.setLanguage('en', { persist: false });
    assert.deepEqual(
      lobby.paletteView({}, 'p1').swatches.map((s) => s.label),
      ['Blue', 'Red', 'Green', 'Gold']
    );
    assert.ok(lobby.roomRejectedMessage('room_full', 'cm-1').startsWith('Room “cm-1” is full.'));
  } finally {
    await resetToRu(i18n);
  }
  assert.equal(lobby.paletteView({}, 'p1').swatches[0].label, 'Синий');
});

test('hero_view / reward_view / turn_view: подписи переводятся, RU остаётся по умолчанию', async () => {
  const i18n = await loadPublic('i18n.js');
  const hero = await loadPublic('hero_view.js');
  const reward = await loadPublic('reward_view.js');
  const turn = await loadPublic('turn_view.js');
  await resetToRu(i18n);

  // Константы юнитов не изменились.
  assert.deepEqual({ ...hero.UNIT_LABELS }, { pikeman: 'Пикинёр', archer: 'Стрелок', goblin: 'Гоблин' });
  assert.deepEqual({ ...hero.EXTRA_UNIT_LABELS }, { cavalry: 'Кавалерия', mage: 'Маг' });

  const state = {
    phase: 'adventure',
    currentPlayerId: 'p1',
    players: [
      {
        id: 'p1',
        gold: 350,
        hasBarracks: true,
        hero: {
          level: 3,
          movePoints: 6,
          hp: 9,
          mana: 4,
          army: [
            { type: 'pikeman', count: 4 },
            { type: 'mage', count: 1 },
            { type: 'dragon', count: 2 },
          ],
        },
      },
    ],
    map: { tiles: [{ object: 'mine', owner: 'p1' }] },
  };
  const ruHero = hero.getHeroView(state, 'p1');
  assert.equal(ruHero.bonusText, '+2 атака/защита');
  assert.equal(ruHero.incomeText, '+100 / ход');
  assert.deepEqual(
    ruHero.army.map((s) => s.label),
    ['Пикинёр', 'Маг', 'dragon']
  );
  assert.equal(ruHero.total, 7);
  const emptyState = {
    phase: 'adventure',
    players: [{ id: 'p1', gold: 0, hero: { level: 1, army: [{ type: 'cavalry', count: 1 }] } }],
    map: { tiles: [] },
  };
  assert.equal(hero.getHeroView(emptyState, 'p1').incomeText, '0 / ход');
  assert.equal(hero.getHeroView(emptyState, 'p1').bonusText, '');
  assert.equal(hero.getHeroView(emptyState, 'p1').army[0].label, 'Кавалерия');

  const enHero = hero.getHeroView(state, 'p1'); // пока ru
  assert.equal(enHero.bonusText, '+2 атака/защита');

  // reward_view: RU и EN (включая динамические значения pendingReward).
  const rewardState = {
    phase: 'adventure',
    currentPlayerId: 'p1',
    pendingReward: { playerId: 'p1', gold: 300, levels: 1 },
  };
  const ruReward = reward.getRewardView(rewardState, 'p1');
  assert.equal(ruReward.visible, true);
  assert.equal(ruReward.goldText, 'Золото (+300)');
  assert.equal(ruReward.levelText, 'Опыт (+1 уровень)');
  const placeholderReward = reward.getRewardView(null, 'p1');
  assert.equal(placeholderReward.visible, false);
  assert.equal(placeholderReward.goldText, 'Золото (+300)');
  assert.equal(placeholderReward.levelText, 'Опыт (+1 уровень)');

  // turn_view: классы и тексты RU.
  assert.deepEqual(turn.turnBadgeView(null, null, false), {
    text: 'Ожидание',
    className: 'turn-badge turn-badge--other',
  });
  assert.deepEqual(turn.turnBadgeView(null, 'p1', false), {
    text: 'Ожидание соперника',
    className: 'turn-badge turn-badge--other',
  });
  const mineState = { phase: 'adventure', currentPlayerId: 'p1' };
  assert.deepEqual(turn.turnBadgeView(mineState, 'p1', false), {
    text: 'Твой ход',
    className: 'turn-badge turn-badge--mine',
  });
  assert.deepEqual(turn.turnBadgeView(mineState, 'p2', false), {
    text: 'Ход соперника',
    className: 'turn-badge turn-badge--other',
  });
  assert.deepEqual(turn.turnBadgeView(mineState, 'p1', true), {
    text: 'Игра окончена',
    className: 'turn-badge turn-badge--other',
  });

  // Переключение текущего языка i18n переводит view-модели без явного lang.
  try {
    i18n.setLanguage('en', { persist: false });
    const enView = hero.getHeroView(state, 'p1');
    assert.equal(enView.bonusText, '+2 attack/defense');
    assert.equal(enView.incomeText, '+100 / turn');
    assert.deepEqual(
      enView.army.map((s) => s.label),
      ['Pikeman', 'Mage', 'dragon']
    );
    assert.equal(hero.getHeroView(emptyState, 'p1').incomeText, '0 / turn');
    assert.equal(hero.getHeroView(null, 'p1').bonusText, '');
    assert.equal(CYRILLIC.test(enView.bonusText + enView.incomeText + enView.army.map((s) => s.label).join(' ')), false);

    const enReward = reward.getRewardView(rewardState, 'p1');
    assert.equal(enReward.goldText, 'Gold (+300)');
    assert.equal(enReward.levelText, 'Experience (+1 level)');
    assert.equal(reward.getRewardView(null, 'p1').goldText, 'Gold (+300)');
    assert.equal(reward.getRewardView(null, 'p1').levelText, 'Experience (+1 level)');
    const customReward = reward.getRewardView(
      { phase: 'adventure', currentPlayerId: 'p1', pendingReward: { playerId: 'p1', gold: 250, levels: 2 } },
      'p1'
    );
    assert.equal(customReward.goldText, 'Gold (+250)');
    assert.equal(customReward.levelText, 'Experience (+2 level)');
    assert.equal(CYRILLIC.test(enReward.goldText + enReward.levelText), false);

    assert.deepEqual(turn.turnBadgeView(null, null, false), {
      text: 'Waiting',
      className: 'turn-badge turn-badge--other',
    });
    assert.deepEqual(turn.turnBadgeView(null, 'p1', false), {
      text: 'Waiting for opponent',
      className: 'turn-badge turn-badge--other',
    });
    assert.deepEqual(turn.turnBadgeView(mineState, 'p1', false), {
      text: 'Your turn',
      className: 'turn-badge turn-badge--mine',
    });
    assert.deepEqual(turn.turnBadgeView(mineState, 'p2', false), {
      text: "Opponent's turn",
      className: 'turn-badge turn-badge--other',
    });
    assert.deepEqual(turn.turnBadgeView(mineState, 'p1', true), {
      text: 'Game over',
      className: 'turn-badge turn-badge--other',
    });
  } finally {
    await resetToRu(i18n);
  }
  assert.equal(hero.getHeroView(state, 'p1').bonusText, '+2 атака/защита');
  assert.equal(reward.getRewardView(rewardState, 'p1').goldText, 'Золото (+300)');
  assert.equal(turn.turnBadgeView(null, null, false).text, 'Ожидание');
});

test('client.js: импортирует i18n, мгновенно переключает язык и не трогает сервер', () => {
  const source = readPublic('client.js');
  assert.match(source, /from '\.\/i18n\.js'/);
  assert.match(source, /import\s*\{[^}]*\bt\b[^}]*\}\s*from '\.\/i18n\.js'/s);
  assert.match(source, /setLanguage\(/);
  assert.match(source, /getLanguage\(/);
  assert.match(source, /BUTTON_LABEL_KEYS/);
  assert.match(source, /applyRussianLabels/);
  assert.match(source, /applyStaticLanguage/);
  assert.match(source, /refreshLanguage/);
  assert.match(source, /data-lang/);
  assert.match(source, /lang-switch/);
  assert.match(source, /t\('lobby\.defaultHint'\)/);
  assert.match(source, /t\('player\.ai'\)/);
  assert.match(source, /t\('battle\.round'/);
  assert.match(source, /t\('reward\.prompt'\)/);
  assert.match(source, /t\('log\.battleRound'/);
  assert.match(source, /setLobbyHint\(\(\) => t\('lobby\.colorTaken'\)\)/);
  assert.match(source, /get lang\(\)/);
  assert.match(source, /setLang\(lang\)/);
  // При переключении языка сбрасываются кэши DOM панели героя и очереди хода.
  assert.match(source, /lastHeroViewKey = null/);
  assert.match(source, /lastOrderKey = null/);

  // Math.random в клиенте ровно один (генератор fallback для sessionId), в i18n его нет.
  assert.equal((source.match(/Math\.random/g) || []).length, 1);
  const i18nSource = readPublic('i18n.js');
  assert.equal((i18nSource.match(/Math\.random/g) || []).length, 0);
  assert.equal(/document\./.test(i18nSource), false, 'i18n.js не должен обращаться к document');
  assert.equal(/require\(/.test(i18nSource), false);

  // Клиент — только клиент: никаких импортов из server/.
  assert.equal(/from ['"][^'"]*\/server\//.test(source), false);
  assert.equal(/from ['"]\.\.\/server\//.test(source), false);

  // В client.js не осталось захардкоженных русских UI-строк, кроме совместимых констант:
  // названий заклинаний в SPELL_UI, проверки старого префикса «ОТКАЗ», DEFAULT_LOBBY_HINT
  // и RU-веток, дословно сохранённых для старых статических тестов
  // («Реванш»/«Новая игра» в updateRestartLabel, «p2 (ИИ)» в renderStatus).
  const allowed = new Set([
    'Огненный шар',
    'Лечение',
    'Молния',
    'Ускорение',
    'ОТКАЗ',
    'Выберите цвет знамени и создайте комнату или войдите по коду.',
    'Реванш',
    'Новая игра',
    'p2 (ИИ)',
  ]);
  const literals = [];
  const re = /'([^'\n]*)'/g;
  let match;
  while ((match = re.exec(source))) {
    if (CYRILLIC.test(match[1])) literals.push(match[1]);
  }
  assert.deepEqual([...new Set(literals)].sort(), [...allowed].sort());
});

test('client.js: все модули с пользовательскими строками подключают общий словарь i18n', () => {
  for (const file of [
    'messages_ru.js',
    'lobby_view.js',
    'hero_view.js',
    'reward_view.js',
    'turn_view.js',
    'render_minimap.js',
  ]) {
    const source = readPublic(file);
    assert.match(source, /from '\.\/i18n\.js'/, `${file} импортирует i18n.js`);
    assert.match(source, /\bt\(/, `${file} использует t(...)`);
  }
});

test('index.html: переключатель RU/EN добавлен, старые id, подписи и числа сохранены', () => {
  const html = readPublic('index.html');
  // Переключатель языка в шапке.
  assert.match(html, /<html lang="ru">/);
  assert.match(html, /id="lang-switch"/);
  assert.match(html, /id="lang-ru"[^>]*data-lang="ru"[^>]*aria-pressed="true"[^>]*>RU</);
  assert.match(html, /id="lang-en"[^>]*data-lang="en"[^>]*aria-pressed="false"[^>]*>EN</);
  assert.match(html, /id="lang-switch"[^>]*role="group"/);
  assert.ok(html.indexOf('id="lang-switch"') > html.indexOf('class="topbar-right"'));
  assert.ok(html.indexOf('id="lang-switch"') < html.indexOf('</header>'));

  // Все прежние id на месте и не задублированы.
  const expectedIds = [
    'toast', 'rules-btn', 'sound-toggle', 'room-label',
    'game-over', 'game-over-text', 'restart-btn', 'battle-banner',
    'lobby', 'lobby-form', 'lobby-room-code', 'lobby-create', 'lobby-join', 'lobby-vs-ai',
    'lobby-waiting', 'lobby-room-code-label', 'lobby-invite-link', 'lobby-copy-invite',
    'lobby-palette', 'lobby-hint', 'lobby-stats',
    'scene-column', 'map-panel', 'map-canvas', 'reward-panel', 'reward-text', 'reward-gold', 'reward-level',
    'battle-panel', 'battle-order', 'battle-canvas', 'wait-btn', 'defend-btn', 'spell-btn', 'heal-btn',
    'battle-mana', 'battle-mana-bar', 'battle-mana-fill',
    'action-bar', 'end-turn', 'build-barracks', 'recruit-pikeman', 'recruit-archer',
    'recruit-cavalry', 'recruit-mage',
    'side-column', 'hero-panel', 'hero-owner', 'hero-portrait', 'hero-gold', 'hero-mines', 'hero-income',
    'hero-move-points', 'hero-level', 'hero-level-bonus',
    'hero-hp-bar', 'hero-hp-fill', 'hero-hp-text', 'hero-mana-bar', 'hero-mana-fill', 'hero-mana-text',
    'hero-army', 'hero-army-total', 'minimap-canvas',
    'status-panel', 'turn-badge', 'you', 'turn', 'gold', 'hero', 'mines', 'barracks', 'seq', 'mana',
    'log-panel', 'log',
    'rules-modal', 'rules-title', 'rules-close', 'rules-goal', 'rules-town', 'rules-units',
    'rules-unit-pikeman', 'rules-unit-archer', 'rules-unit-cavalry', 'rules-unit-mage', 'rules-unit-goblin',
    'rules-battle', 'rules-ok',
  ];
  for (const id of expectedIds) {
    assert.ok(html.includes(`id="${id}"`), `index.html: сохранён id="${id}"`);
  }
  assert.ok(expectedIds.length >= 88);
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'id в index.html не дублируются');
  assert.ok(ids.includes('lang-switch') && ids.includes('lang-ru') && ids.includes('lang-en'));

  // Исходные подписи и числа не изменены (их закрепляют старые тесты).
  assert.ok(html.includes('>Recruit cavalry (-150)</button>'));
  assert.ok(html.includes('>Recruit mage (-200)</button>'));
  assert.ok(html.includes('placeholder="например cm-4821"'));
  assert.ok(html.includes('Сыграно партий: 0 · Побед над ИИ: 0 · Активных комнат: 0'));
  assert.ok(html.includes('>Правила</button>'));
  assert.ok(html.includes('>Понятно</button>'));
  assert.ok(html.includes('>Завершить ход</button>'));
  assert.ok(html.includes('>Построить казарму (-200)</button>'));
  assert.ok(html.includes('>Нанять пикинёра (-50)</button>'));
  assert.ok(html.includes('>Нанять стрелка (-100)</button>'));
  assert.ok(html.includes('>Ждать</button>'));
  assert.ok(html.includes('>Оборона (+2)</button>'));
  assert.ok(html.includes('>Огненный шар (3)</button>'));
  assert.ok(html.includes('>Лечение (2)</button>'));
  assert.ok(html.includes('>Новая игра</button>'));
  assert.ok(html.includes('>Играть против ИИ</button>'));

  // Окно правил: заголовки, ключевые числа и подписи юнитов на месте.
  for (const text of [
    'Правила Crown &amp; Magic',
    'Цель игры и карта',
    'Город и найм',
    'Тактический бой',
    'Карта 24×18 клеток',
    'Поле 8×6',
    'кавалерия (9) → стрелок (8) → маг (7) → пикинёр (6) → гоблин (4)',
    'Казарма стоит <b>200 золота</b>',
    '+300 золота или +1 уровень героя',
    '<b>Огненный шар (3 маны):</b>',
    '<b>Лечение (2 маны):</b>',
    'Пикинёр', 'Стрелок', 'Кавалерия', 'Маг', 'Гоблин (монстр)',
    'Здоровье', 'Урон', 'Атака', 'Защита', 'Скорость', 'Дальность',
  ]) {
    assert.ok(html.includes(text), `index.html (правила): сохранён текст «${text}»`);
  }
  // Кнопки найма кавалерии/мага остаются с английской разметкой — их переводит client.js.
  assert.ok(html.includes('<button id="recruit-cavalry" type="button">Recruit cavalry (-150)</button>'));
  assert.ok(html.includes('<button id="recruit-mage" type="button">Recruit mage (-200)</button>'));
});

test('style.css: стили переключателя языка и адаптива на месте', () => {
  const css = readPublic('style.css');
  assert.ok(css.includes('.lang-switch'));
  assert.ok(css.includes('.lang-btn'));
  assert.ok(css.includes('.lang-btn[aria-pressed="true"]'));
  assert.ok(css.includes('.lang-btn:focus-visible'));
  assert.ok(css.includes('.lang-btn:hover'));
  assert.match(css, /@media \(min-width: 960px\)[\s\S]*\.lang-btn\s*\{/);
  assert.ok(css.includes('.topbar-right'));
  assert.ok(css.includes('flex-wrap: wrap'));
  assert.equal(/url\s*\(\s*['"]?https?:/.test(css), false, 'без внешних ресурсов');
});
