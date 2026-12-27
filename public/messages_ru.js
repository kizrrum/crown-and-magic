// Ступень J1: человеческие сообщения для интерфейса (только клиент, сервер не трогаем).
// Чистый ESM-модуль без DOM, таймеров и Math.random — проверяется в Node (test/messages_ru.test.js).
// Здесь живут: перевод серверных причин action_rejected, фразы для действий журнала
// (lastAction / botActions / действия боя), подсказки для «умных» кнопок и русские подписи кнопок.
// Коды причин — серверные (server/engine.js, server/battle.js, server/rooms.js, server/server.js),
// поэтому в самом UI-тексте английских кодов нет.

// Все причины action_rejected → понятный русский текст.
export const REJECT_MESSAGES = Object.freeze({
  // Общие (server.js / rooms.js)
  no_game: 'Партия ещё не началась',
  not_in_room: 'Вы не в этой комнате',
  wrong_phase: 'Сейчас это действие недоступно',
  bad_action: 'Некорректное действие',
  animation_in_progress: 'Дождитесь окончания анимации',
  // Карта приключений (engine.js)
  not_your_turn: 'Сейчас ход соперника',
  out_of_bounds: 'Клетка за пределами карты',
  impassable: 'Сюда нельзя пройти: мешает лес',
  occupied: 'Клетка уже занята',
  too_far: 'Слишком далеко (максимум 5 клеток)',
  not_enough_moves: 'Недостаточно очков хода',
  already_built: 'Казарма уже построена',
  barracks_required: 'Сначала постройте казарму',
  not_enough_gold: 'Недостаточно золота',
  color_taken: 'Этот цвет уже занят соперником — выберите другой',
  reward_pending: 'Сначала выберите награду за сундук',
  no_pending_reward: 'Сундук не открыт — награду выбирать не из чего',
  unknown_action: 'Неизвестное действие',
  // Бой (battle.js)
  no_battle: 'Сейчас нет боя',
  no_current_unit: 'Сейчас не ход вашего отряда',
  not_your_unit: 'Это чужой отряд',
  wrong_unit: 'Сейчас ходит другой отряд',
  no_target: 'Неподходящая цель',
  out_of_range: 'Цель вне зоны атаки',
  unknown_spell: 'Неизвестное заклинание',
  not_enough_mana: 'Недостаточно маны',
  auto_play_loop: 'Слишком много ходов подряд — попробуйте ещё раз',
  // Комната и лобби (rooms.js / server.js)
  'roomId is required': 'Введите код комнаты',
  room_already_started: 'Партия в этой комнате уже идёт',
  room_full: 'Комната заполнена',
  already_in_room: 'Вы уже в этой комнате',
  no_room: 'Комната не найдена — создайте новую',
});

// В бою у отряда своя дальность хода, поэтому «too_far» там про 3 клетки, а не про 5.
export const BATTLE_REJECT_MESSAGES = Object.freeze({
  too_far: 'Слишком далеко: отряд ходит максимум на 3 клетки',
});

export const UNKNOWN_REJECT_MESSAGE = 'Не удалось выполнить действие';

function own(map, key) {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(map, key);
}

/**
 * Причина отказа сервера → человеческий текст (без английских кодов).
 * options.phase === 'battle' уточняет пару формулировок для боя.
 * @param {string} reason - код причины из action_rejected
 * @param {{ phase?: string }} [options]
 * @returns {string}
 */
export function rejectMessage(reason, options = {}) {
  const phase = options && options.phase;
  if (phase === 'battle' && own(BATTLE_REJECT_MESSAGES, reason)) {
    return BATTLE_REJECT_MESSAGES[reason];
  }
  if (own(REJECT_MESSAGES, reason)) return REJECT_MESSAGES[reason];
  return UNKNOWN_REJECT_MESSAGE;
}

// Фразы для действий журнала (последнее действие хода, действия бота, бой).
export const ACTION_PHRASES = Object.freeze({
  end_turn: 'Ход завершён',
  build_barracks: 'Построена казарма',
  recruit_pikeman: 'Нанят пикинёр',
  recruit_archer: 'Нанят стрелок',
  recruit_cavalry: 'Нанята кавалерия',
  recruit_mage: 'Нанят маг',
  choose_chest_reward: 'Выбрана награда за сундук',
  choose_color: 'Выбран цвет знамени',
  move_hero: 'Герой идёт',
  move: 'Отряд идёт',
  attack: 'Атака',
  defend: 'Оборона (+2 к защите)',
  wait: 'Отряд ждёт',
  spell: 'Заклинание',
});

const COLOR_NAMES_RU = Object.freeze({
  blue: 'синий',
  red: 'красный',
  green: 'зелёный',
  gold: 'золотой',
});

export const UNKNOWN_ACTION_PHRASE = 'Действие';

function coordsText(point) {
  if (!point || !Number.isInteger(point.x) || !Number.isInteger(point.y)) return '';
  return ` на (${point.x},${point.y})`;
}

/**
 * Действие (Action / BattleAction / действие бота) → человеческая фраза для журнала.
 * Мусор и неизвестные типы не ломают журнал: возвращается «Действие».
 * @param {object} action
 * @returns {string}
 */
export function actionPhrase(action) {
  if (!action || typeof action !== 'object') return UNKNOWN_ACTION_PHRASE;
  const type = typeof action.type === 'string' ? action.type : '';
  switch (type) {
    case 'move_hero':
      return `Герой идёт${coordsText(action.to)}`;
    case 'move':
      return `Отряд идёт${coordsText(action.to)}`;
    case 'choose_chest_reward':
      if (action.reward === 'level') return 'Награда за сундук: +1 уровень';
      if (action.reward === 'gold') return 'Награда за сундук: +300 золота';
      return 'Награда за сундук';
    case 'choose_color':
      return own(COLOR_NAMES_RU, action.color)
        ? `Выбран цвет: ${COLOR_NAMES_RU[action.color]}`
        : 'Выбран цвет знамени';
    case 'spell':
      if (action.spell === 'fireball') return 'Огненный шар';
      if (action.spell === 'heal') return 'Лечение';
      return ACTION_PHRASES.spell;
    default:
      return own(ACTION_PHRASES, type) ? ACTION_PHRASES[type] : UNKNOWN_ACTION_PHRASE;
  }
}

/**
 * Список действий (например botActions или actions боя) → строка журнала «a → b → c».
 * @param {Array} actions
 * @returns {string}
 */
export function actionsPhrase(actions) {
  if (!Array.isArray(actions)) return '';
  return actions.map((action) => actionPhrase(action)).join(' → ');
}

// Тост об ошибке исчезает через 2.5 секунды (ступень J1).
export const TOAST_DURATION_MS = 2500;

// Цены для подсказок «умных» кнопок — синхронно с server/engine.js
// (BARRACKS_COST, RECRUIT_PIKEMAN_COST, RECRUIT_ARCHER_COST, RECRUIT_CAVALRY_COST, RECRUIT_MAGE_COST).
export const BARRACKS_COST_HINT = 200;
export const RECRUIT_COSTS = Object.freeze({
  pikeman: 50,
  archer: 100,
  cavalry: 150,
  mage: 200,
});

// Почему действия на карте сейчас недоступны (title кнопок). Пустая строка — можно действовать.
export const ADVENTURE_HINTS = Object.freeze({
  game_over: 'Игра окончена',
  no_game: 'Партия ещё не началась',
  animation_in_progress: 'Дождитесь окончания анимации',
  battle: 'Сейчас идёт бой',
  reward_pending: 'Сначала выберите награду за сундук',
  not_your_turn: 'Сейчас ход соперника',
});

/**
 * Подсказка для кнопок карты (End turn / казарма / найм), если действие сейчас недоступно.
 * Повторяет гейты canActInAdventure, но только для текста title — правила всё равно проверяет сервер.
 * @param {{ state?: object, myPlayerId?: string, isAnimating?: boolean, gameOver?: boolean }} ctx
 * @returns {string} '' — действия доступны
 */
export function adventureBlockHint({ state, myPlayerId, isAnimating, gameOver } = {}) {
  if (gameOver) return ADVENTURE_HINTS.game_over;
  if (!state) return ADVENTURE_HINTS.no_game;
  if (isAnimating) return ADVENTURE_HINTS.animation_in_progress;
  if (state.phase !== 'adventure') return ADVENTURE_HINTS.battle;
  if (state.pendingReward) return ADVENTURE_HINTS.reward_pending;
  if (state.currentPlayerId !== myPlayerId) return ADVENTURE_HINTS.not_your_turn;
  return '';
}

/**
 * Подсказка кнопке найма: почему она неактивна (казарма/золото) или '' — можно нанимать.
 * @param {{ player?: object, cost?: number, baseHint?: string }} ctx
 * @returns {string}
 */
export function recruitBlockHint({ player, cost, baseHint = '' } = {}) {
  if (baseHint) return baseHint;
  const hasBarracks = Boolean(player && player.hasBarracks);
  if (!hasBarracks) return `Сначала постройте казарму (${BARRACKS_COST_HINT} золота)`;
  const gold = player && typeof player.gold === 'number' ? player.gold : 0;
  const price = Number.isInteger(cost) ? cost : 0;
  if (gold < price) return `Недостаточно золота: нужно ${price}`;
  return '';
}

/**
 * Подсказка кнопке «Построить казарму»: уже построена / не хватает золота / '' — можно строить.
 * @param {{ player?: object, baseHint?: string }} ctx
 * @returns {string}
 */
export function barracksBlockHint({ player, baseHint = '' } = {}) {
  if (baseHint) return baseHint;
  const hasBarracks = Boolean(player && player.hasBarracks);
  if (hasBarracks) return REJECT_MESSAGES.already_built;
  const gold = player && typeof player.gold === 'number' ? player.gold : 0;
  if (gold < BARRACKS_COST_HINT) return `Недостаточно золота: нужно ${BARRACKS_COST_HINT}`;
  return '';
}

// Русские подписи кнопок (id → текст). client.js применяет их при загрузке (applyRussianLabels):
// для #recruit-cavalry и #recruit-mage это обязательно — их английский текст в index.html
// закреплён старым test/new_units.test.js, а видимая подпись должна быть русской.
export const BUTTON_LABELS = Object.freeze({
  'end-turn': 'Завершить ход',
  'build-barracks': 'Построить казарму (-200)',
  'recruit-pikeman': 'Нанять пикинёра (-50)',
  'recruit-archer': 'Нанять стрелка (-100)',
  'recruit-cavalry': 'Нанять кавалерию (-150)',
  'recruit-mage': 'Нанять мага (-200)',
  'wait-btn': 'Ждать',
});


