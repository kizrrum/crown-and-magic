// Чистая view-model индикатора хода (без DOM и Math.random).
// В фазе adventure активен state.currentPlayerId; в фазе боя — владелец юнита
// state.battle.currentUnitId. В PvP currentPlayerId карты остаётся на атакующем
// весь бой, поэтому для индикатора хода боя он не подходит.

export function activePlayerId(state) {
  if (!state || typeof state !== 'object') return null;

  if (state.phase === 'battle' && state.battle && Array.isArray(state.battle.units)) {
    const current = state.battle.units.find(
      (unit) => unit && unit.id === state.battle.currentUnitId
    );
    if (current && typeof current.owner === 'string' && current.owner !== '') {
      return current.owner;
    }
  }

  return typeof state.currentPlayerId === 'string' && state.currentPlayerId !== ''
    ? state.currentPlayerId
    : null;
}

export function turnBadgeView(state, myPlayerId, gameOver) {
  if (gameOver) {
    return { text: 'Игра окончена', className: 'turn-badge turn-badge--other' };
  }

  if (!state) {
    return {
      text: myPlayerId ? 'Ожидание соперника' : 'Ожидание',
      className: 'turn-badge turn-badge--other',
    };
  }

  if (myPlayerId && activePlayerId(state) === myPlayerId) {
    return { text: 'Твой ход', className: 'turn-badge turn-badge--mine' };
  }

  return { text: 'Ход соперника', className: 'turn-badge turn-badge--other' };
}
