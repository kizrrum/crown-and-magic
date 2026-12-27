// H2: чистая view-model панели награды сундука.
// Без DOM, без Math.random, state только читается и не мутируется.
// Правила (сколько золота/уровней, кому положен выбор) считает сервер
// (server/engine.js: CHEST_GOLD_REWARD, CHEST_LEVEL_REWARD, state.pendingReward);
// здесь — только отображение и UI-подсказки.

// Ступень L1: подписи награды — из общего словаря i18n (ru по умолчанию).
import { t } from './i18n.js';

// UI-хинт: синхронно с CHEST_GOLD_REWARD / CHEST_LEVEL_REWARD в server/engine.js
// (источник истины — сервер; значения из pendingReward имеют приоритет).
export const CHEST_GOLD_HINT = 300;
export const CHEST_LEVEL_HINT = 1;

function placeholderView(playerId, pending) {
  return {
    pending,
    mine: false,
    visible: false,
    playerId: playerId || null,
    gold: CHEST_GOLD_HINT,
    levels: CHEST_LEVEL_HINT,
    goldText: t('reward.gold', { gold: CHEST_GOLD_HINT }),
    levelText: t('reward.level', { levels: CHEST_LEVEL_HINT }),
  };
}

/**
 * Собирает данные для панели выбора награды сундука из GameState (только чтение).
 *
 * @param {object|null} state - GameState с сервера
 * @param {string|null} myPlayerId - "p1" | "p2" | null
 * @returns {{
 *   pending: boolean,
 *   mine: boolean,
 *   visible: boolean,
 *   playerId: string|null,
 *   gold: number,
 *   levels: number,
 *   goldText: string,
 *   levelText: string,
 * }}
 */
export function getRewardView(state, myPlayerId) {
  const playerId = myPlayerId || null;
  const reward = state && typeof state === 'object' ? state.pendingReward : null;
  if (!reward || typeof reward !== 'object') {
    return placeholderView(playerId, false);
  }

  const owner = typeof reward.playerId === 'string' ? reward.playerId : null;
  const mine = Boolean(playerId) && owner === playerId;
  // Выбор показываем только своему игроку в фазе приключения и в его ход.
  const visible = mine && state.phase === 'adventure' && state.currentPlayerId === playerId;

  const gold = Number.isInteger(reward.gold) ? reward.gold : CHEST_GOLD_HINT;
  const levels = Number.isInteger(reward.levels) ? reward.levels : CHEST_LEVEL_HINT;

  return {
    pending: true,
    mine,
    visible,
    playerId: owner,
    gold,
    levels,
    goldText: t('reward.gold', { gold }),
    levelText: t('reward.level', { levels }),
  };
}
