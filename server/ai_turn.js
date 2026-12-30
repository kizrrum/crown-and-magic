// Ступень I3: чистый оркестратор ходов бота на сервере.
// Не знает про сокеты, таймеры и I/O: по текущему GameState решает, что бот делает сейчас
// (ход по карте или боевая фаза), и возвращает список событий для рассылки игроку.
// Сами решения принимает server/ai.js (ступени I1/I2), правила применяет server/engine.js.

const ai = require('./ai');
const engine = require('./engine');

// Сторона бота в комнате «Против ИИ» (человек всегда играет за p1).
const BOT_PLAYER_ID = ai.AI_PLAYER_ID; // 'p2'

/**
 * Один шаг бота по текущему состоянию партии (чистая функция, state не мутируется).
 * Возвращает { ok, events, reason? }:
 *   events: [] — сейчас не ход бота (ход человека, gameOver, пустое состояние);
 *   { type: 'state_update', state, actionId, lastAction, botActions, finalBattle? } —
 *     ход бота по карте целиком (runAiAdventureTurn) или завершение боя победой над
 *     нейтралом (finishBattle → снова фаза adventure, ход остаётся у бота);
 *   { type: 'battle_update', battle, actionId, actions } — боевая фаза бота, бой идёт дальше
 *     (следующим ходом может быть ход юнита человека);
 *   { type: 'game_over', winnerId, state, finalBattle } — герой проигравшей стороны погиб.
 * finalBattle = { actions, battle, ended } — тот же формат, что у боевых событий сервера
 * (клиент проигрывает финальный удар по нему).
 *
 * @param {object} state - GameState
 * @param {string} [playerId] - сторона бота ('p2')
 * @param {{ battleRules?: 'base' | 'm1', difficulty?: 'easy' | 'normal' | 'hard' }} [options] -
 *   M1: профиль создаваемых боёв; T1: difficulty — профиль сложности (по умолчанию 'easy')
 * @returns {{ ok: boolean, events: object[], reason?: string }}
 */
function advanceBotTurn(state, playerId = BOT_PLAYER_ID, options = {}) {
  if (!state || typeof state !== 'object') {
    return { ok: true, events: [] };
  }
  if (state.phase === 'gameOver') {
    return { ok: true, events: [] };
  }

  // 1) Карта приключений: бот ходит, только когда currentPlayerId === 'p2'.
  if (state.phase === 'adventure') {
    if (state.currentPlayerId !== playerId) {
      return { ok: true, events: [] };
    }

    const res = ai.runAiAdventureTurn(state, playerId, options);
    if (!res.ok) {
      return { ok: false, reason: res.reason, events: [] };
    }
    if (!Array.isArray(res.actions) || res.actions.length === 0) {
      return { ok: true, events: [] };
    }

    return {
      ok: true,
      events: [
        {
          type: 'state_update',
          state: res.state,
          actionId: res.state.actionSeq,
          lastAction: res.actions[res.actions.length - 1],
          botActions: res.actions,
        },
      ],
    };
  }

  // 2) Бой: бот отыгрывает свою боевую фазу (юниты бота + нейтралы).
  // T1: options (battleRules/difficulty) пробрасываются в боевую фазу.
  if (state.phase === 'battle') {
    const res = ai.runAiBattlePhase(state.battle, playerId, options);
    if (!res.ok) {
      return { ok: false, reason: res.reason, events: [] };
    }

    const actions = Array.isArray(res.actions) ? res.actions : [];
    // Ход у юнитов человека — бот ничего не делает.
    if (!res.ended && actions.length === 0) {
      return { ok: true, events: [] };
    }

    if (res.ended) {
      const finalBattle = { actions, battle: res.battle, ended: res.ended };
      const next = engine.finishBattle(state, res.battle, res.ended);

      if (next.phase === 'gameOver') {
        return {
          ok: true,
          events: [{ type: 'game_over', winnerId: next.winnerId, state: next, finalBattle }],
        };
      }

      // Победа над нейтралом: бой закрыт, герой на тайле монстра, ход остаётся у бота.
      return {
        ok: true,
        events: [
          {
            type: 'state_update',
            state: next,
            actionId: next.actionSeq,
            lastAction: actions.length > 0 ? actions[actions.length - 1] : null,
            botActions: actions,
            finalBattle,
          },
        ],
      };
    }

    return {
      ok: true,
      events: [
        {
          type: 'battle_update',
          battle: res.battle,
          actionId: state.actionSeq,
          actions,
        },
      ],
    };
  }

  return { ok: true, events: [] };
}

module.exports = {
  BOT_PLAYER_ID,
  advanceBotTurn,
};
