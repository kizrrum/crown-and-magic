// Ступень J1: человеческие сообщения для интерфейса (только клиент, сервер не трогаем).
// Чистый ESM-модуль без DOM, таймеров и Math.random — проверяется в Node (test/messages_ru.test.js).
// Здесь живут: перевод серверных причин action_rejected, фразы для действий журнала
// (lastAction / botActions / действия боя), подсказки для «умных» кнопок и русские подписи кнопок.
// Коды причин — серверные (server/engine.js, server/battle.js, server/rooms.js, server/server.js),
// поэтому в самом UI-тексте английских кодов нет.
//
// Ступень L1: тексты теперь берутся из общего словаря public/i18n.js по ключам
// (ru — дословно прежние строки, en — английский перевод). Экспортируемые карты
// REJECT_MESSAGES/ACTION_PHRASES/... остаются русскими константами для совместимости.

import { t } from './i18n.js';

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
  mage_guild_required: 'Нужна Гильдия магов',
  already_hasted: 'Этот отряд уже ускорен',
  not_enough_mana: 'Недостаточно маны',
  auto_play_loop: 'Слишком много ходов подряд — попробуйте ещё раз',
  // Комната и лобби (rooms.js / server.js)
  'roomId is required': 'Введите код комнаты',
  room_already_started: 'Партия в этой комнате уже идёт',
  room_full: 'Комната заполнена',
  already_in_room: 'Вы уже в этой комнате',
  no_room: 'Комната не найдена — создайте новую',
  // Ступень N2: зритель не может действовать за игроков (текст совпадает с i18n reject.spectator_readonly)
  spectator_readonly: 'Режим наблюдателя: действия недоступны',
});

// В бою у отряда своя дальность хода (обычно 3, у кавалерии 5), поэтому текст без числа:
// иначе он врёт для кавалерии.
export const BATTLE_REJECT_MESSAGES = Object.freeze({
  too_far: 'Слишком далеко: отряд не может пройти столько за один ход',
});

export const UNKNOWN_REJECT_MESSAGE = 'Не удалось выполнить действие';

function own(map, key) {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(map, key);
}

/**
 * Причина отказа сервера → человеческий текст (без английских кодов).
 * options.phase === 'battle' уточняет пару формулировок для боя.
 * options.lang — явный язык (по умолчанию текущий язык i18n).
 * @param {string} reason - код причины из action_rejected
 * @param {{ phase?: string, lang?: string }} [options]
 * @returns {string}
 */
export function rejectMessage(reason, options = {}) {
  const phase = options && options.phase;
  const lang = options && options.lang;
  if (phase === 'battle' && own(BATTLE_REJECT_MESSAGES, reason)) {
    return t('rejectBattle.' + reason, {}, lang);
  }
  if (own(REJECT_MESSAGES, reason)) return t('reject.' + reason, {}, lang);
  return t('reject.unknown', {}, lang);
}

// Фразы для действий журнала (последнее действие хода, действия бота, бой).
export const ACTION_PHRASES = Object.freeze({
  end_turn: 'Ход завершён',
  build_barracks: 'Построена казарма',
  build_mage_guild: 'Построена Гильдия магов',
  recruit_pikeman: 'Нанят пикинёр',
  recruit_archer: 'Нанят стрелок',
  recruit_cavalry: 'Нанята кавалерия',
  recruit_mage: 'Нанят маг',
  choose_chest_reward: 'Выбрана награда за сундук',
  choose_skill: 'Выбран навык',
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

function validCoords(point) {
  return Boolean(point && Number.isInteger(point.x) && Number.isInteger(point.y));
}

/**
 * Действие (Action / BattleAction / действие бота) → человеческая фраза для журнала.
 * Мусор и неизвестные типы не ломают журнал: возвращается «Действие».
 * @param {object} action
 * @param {{ lang?: string }} [options]
 * @returns {string}
 */
export function actionPhrase(action, options = {}) {
  const lang = options && options.lang;
  if (!action || typeof action !== 'object') return t('action.unknown', {}, lang);
  const type = typeof action.type === 'string' ? action.type : '';
  let text;
  switch (type) {
    case 'move_hero':
      text = validCoords(action.to)
        ? t('action.moveHeroTo', { x: action.to.x, y: action.to.y }, lang)
        : t('action.move_hero', {}, lang);
      break;
    case 'move':
      text = validCoords(action.to)
        ? t('action.moveTo', { x: action.to.x, y: action.to.y }, lang)
        : t('action.move', {}, lang);
      break;
    case 'choose_chest_reward':
      if (action.reward === 'level') text = t('action.rewardLevel', {}, lang);
      else if (action.reward === 'gold') text = t('action.rewardGold', {}, lang);
      else text = t('action.reward', {}, lang);
      break;
    case 'choose_color':
      text = own(COLOR_NAMES_RU, action.color)
        ? t('action.colorChosen', { color: t('colorName.' + action.color, {}, lang) }, lang)
        : t('action.choose_color', {}, lang);
      break;
    case 'spell':
      if (action.spell === 'fireball') text = t('action.spellFireball', {}, lang);
      else if (action.spell === 'heal') text = t('action.spellHeal', {}, lang);
      else if (action.spell === 'lightning') text = t('action.spellLightning', {}, lang);
      else if (action.spell === 'haste') text = t('action.spellHaste', {}, lang);
      else text = t('action.spell', {}, lang);
      break;
    default:
      text = own(ACTION_PHRASES, type) ? t('action.' + type, {}, lang) : t('action.unknown', {}, lang);
  }
  // M1: серверные флаги проки добавляются к фразе действия в журнале.
  if (action.luck === true) text += ` · ${t('battle.luck', {}, lang)}`;
  if (action.morale === true) text += ` · ${t('battle.morale', {}, lang)}`;
  return text;
}

/**
 * Список действий (например botActions или actions боя) → строка журнала «a → b → c».
 * @param {Array} actions
 * @param {{ lang?: string }} [options]
 * @returns {string}
 */
export function actionsPhrase(actions, options = {}) {
  if (!Array.isArray(actions)) return '';
  return actions.map((action) => actionPhrase(action, options)).join(' → ');
}

// Тост об ошибке исчезает через 2.5 секунды (ступень J1).
export const TOAST_DURATION_MS = 2500;

// Цены для подсказок «умных» кнопок — синхронно с server/engine.js
// (BARRACKS_COST, RECRUIT_PIKEMAN_COST, RECRUIT_ARCHER_COST, RECRUIT_CAVALRY_COST, RECRUIT_MAGE_COST).
export const BARRACKS_COST_HINT = 200;
export const MAGE_GUILD_COST_HINT = 250;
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
 * @param {{ state?: object, myPlayerId?: string, isAnimating?: boolean, gameOver?: boolean, lang?: string }} ctx
 * @returns {string} '' — действия доступны
 */
export function adventureBlockHint({ state, myPlayerId, isAnimating, gameOver, lang } = {}) {
  if (gameOver) return t('hint.game_over', {}, lang);
  if (!state) return t('hint.no_game', {}, lang);
  if (isAnimating) return t('hint.animation_in_progress', {}, lang);
  if (state.phase !== 'adventure') return t('hint.battle', {}, lang);
  if (state.pendingReward) return t('hint.reward_pending', {}, lang);
  if (state.currentPlayerId !== myPlayerId) return t('hint.not_your_turn', {}, lang);
  return '';
}

/**
 * Подсказка кнопке найма: почему она неактивна (казарма/золото) или '' — можно нанимать.
 * @param {{ player?: object, cost?: number, baseHint?: string, lang?: string }} ctx
 * @returns {string}
 */
export function recruitBlockHint({ player, cost, baseHint = '', lang } = {}) {
  if (baseHint) return baseHint;
  const hasBarracks = Boolean(player && player.hasBarracks);
  if (!hasBarracks) return t('hint.buildBarracks', { cost: BARRACKS_COST_HINT }, lang);
  const gold = player && typeof player.gold === 'number' ? player.gold : 0;
  const price = Number.isInteger(cost) ? cost : 0;
  if (gold < price) return t('hint.notEnoughGold', { cost: price }, lang);
  return '';
}

/**
 * Подсказка кнопке «Построить казарму»: уже построена / не хватает золота / '' — можно строить.
 * @param {{ player?: object, baseHint?: string, lang?: string }} ctx
 * @returns {string}
 */
export function barracksBlockHint({ player, baseHint = '', lang } = {}) {
  if (baseHint) return baseHint;
  const hasBarracks = Boolean(player && player.hasBarracks);
  if (hasBarracks) return t('reject.already_built', {}, lang);
  const gold = player && typeof player.gold === 'number' ? player.gold : 0;
  if (gold < BARRACKS_COST_HINT) return t('hint.notEnoughGold', { cost: BARRACKS_COST_HINT }, lang);
  return '';
}

/**
 * M3: подсказка кнопке «Построить Гильдию магов»: казарма / уже построена / золото / '' — можно.
 * @param {{ player?: object, baseHint?: string, lang?: string }} ctx
 * @returns {string}
 */
export function mageGuildBlockHint({ player, baseHint = '', lang } = {}) {
  if (baseHint) return baseHint;
  const hasBarracks = Boolean(player && player.hasBarracks);
  if (!hasBarracks) return t('reject.barracks_required', {}, lang);
  if (player.hasMageGuild === true) return t('hint.mageGuildBuilt', {}, lang);
  const gold = player && typeof player.gold === 'number' ? player.gold : 0;
  if (gold < MAGE_GUILD_COST_HINT) {
    return t('hint.notEnoughGold', { cost: MAGE_GUILD_COST_HINT }, lang);
  }
  return '';
}

// Русские подписи кнопок (id → текст). client.js применяет их при загрузке (applyRussianLabels):
// для #recruit-cavalry и #recruit-mage это обязательно — их английский текст в index.html
// закреплён старым test/new_units.test.js, а видимая подпись должна быть русской.
export const BUTTON_LABELS = Object.freeze({
  'end-turn': 'Завершить ход',
  'build-barracks': 'Построить казарму (-200)',
  'build-mage-guild': 'Построить Гильдию магов (-250)',
  'recruit-pikeman': 'Нанять пикинёра (-50)',
  'recruit-archer': 'Нанять стрелка (-100)',
  'recruit-cavalry': 'Нанять кавалерию (-150)',
  'recruit-mage': 'Нанять мага (-200)',
  'wait-btn': 'Ждать',
});


