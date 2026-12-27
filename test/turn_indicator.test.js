// Автотесты индикатора хода в бою.
// Баг: в PvP state.currentPlayerId карты остаётся на атакующем весь бой, поэтому
// бейдж «Твой ход / Ход соперника» и поле «Ход» показывали не активного игрока.
// Активный игрок боя определяется по владельцу юнита с id === battle.currentUnitId.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let turnView = null;
try {
  turnView = require('../public/turn_view.js');
} catch (err) {
  turnView = null;
}

const SKIP = turnView ? false : 'нужен Node 20.19+/22+ (require ES-модуля public/turn_view.js)';
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
}

function battleState(overrides = {}) {
  const {
    currentPlayerId = 'p2', // атакующий p2: в PvP карта остаётся на нём весь бой
    currentUnitId = 'p2_pikeman_0',
    round = 1,
    attackerId = 'p2',
    defenderId = 'p1',
  } = overrides;
  return {
    phase: 'battle',
    currentPlayerId,
    actionSeq: 7,
    players: [],
    map: { width: 1, height: 1, tiles: [] },
    battle: {
      attackerId,
      defenderId,
      grid: { width: 8, height: 6 },
      units: [
        { id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 1, pos: { x: 7, y: 3 } },
        { id: 'p2_pikeman_0', owner: 'p2', type: 'pikeman', count: 1, pos: { x: 0, y: 3 } },
        { id: 'neutral_goblin_0', owner: 'neutral', type: 'goblin', count: 1, pos: { x: 4, y: 3 } },
      ],
      currentUnitId,
      round,
      mana: { p1: 9, p2: 9 },
    },
  };
}

describe('индикатор хода: activePlayerId (public/turn_view.js)', { skip: SKIP }, () => {
  it('вне боя берёт currentPlayerId; без state — null', () => {
    assert.equal(turnView.activePlayerId(null), null);
    assert.equal(turnView.activePlayerId(undefined), null);
    assert.equal(turnView.activePlayerId({}), null);
    assert.equal(turnView.activePlayerId({ phase: 'adventure', currentPlayerId: 'p1' }), 'p1');
    assert.equal(turnView.activePlayerId({ phase: 'adventure', currentPlayerId: 'p2' }), 'p2');
    assert.equal(turnView.activePlayerId({ phase: 'gameOver', currentPlayerId: 'p2' }), 'p2');
  });

  it('в бою берёт владельца юнита currentUnitId, а не устаревший currentPlayerId карты', () => {
    const p1Turn = battleState({ currentPlayerId: 'p2', currentUnitId: 'p1_pikeman_0' });
    const p2Turn = battleState({ currentPlayerId: 'p2', currentUnitId: 'p2_pikeman_0' });
    const p1TurnMapP1 = battleState({ currentPlayerId: 'p1', currentUnitId: 'p2_pikeman_0' });

    assert.equal(turnView.activePlayerId(p1Turn), 'p1');
    assert.equal(turnView.activePlayerId(p2Turn), 'p2');
    assert.equal(turnView.activePlayerId(p1TurnMapP1), 'p2');
  });

  it('нейтральный текущий юнит даёт owner neutral; неизвестный id — фолбэк на currentPlayerId', () => {
    assert.equal(
      turnView.activePlayerId(battleState({ currentUnitId: 'neutral_goblin_0' })),
      'neutral'
    );
    assert.equal(
      turnView.activePlayerId(battleState({ currentUnitId: 'missing', currentPlayerId: 'p2' })),
      'p2'
    );
  });

  it('не мутирует state', () => {
    const state = battleState({ currentUnitId: 'p1_pikeman_0' });
    const before = JSON.stringify(state);
    assert.equal(turnView.activePlayerId(state), 'p1');
    assert.equal(JSON.stringify(state), before);
  });
});

describe('индикатор хода: turnBadgeView (public/turn_view.js)', { skip: SKIP }, () => {
  it('PvP: активный игрок видит «Твой ход», соперник — «Ход соперника»', () => {
    const p1Turn = battleState({ currentPlayerId: 'p2', currentUnitId: 'p1_pikeman_0' });
    assert.deepEqual(turnView.turnBadgeView(p1Turn, 'p1', false), {
      text: 'Твой ход',
      className: 'turn-badge turn-badge--mine',
    });
    assert.deepEqual(turnView.turnBadgeView(p1Turn, 'p2', false), {
      text: 'Ход соперника',
      className: 'turn-badge turn-badge--other',
    });

    const p2Turn = battleState({ currentPlayerId: 'p2', currentUnitId: 'p2_pikeman_0' });
    assert.deepEqual(turnView.turnBadgeView(p2Turn, 'p2', false), {
      text: 'Твой ход',
      className: 'turn-badge turn-badge--mine',
    });
    assert.deepEqual(turnView.turnBadgeView(p2Turn, 'p1', false), {
      text: 'Ход соперника',
      className: 'turn-badge turn-badge--other',
    });
  });

  it('нейтральный юнит: оба игрока видят «Ход соперника»', () => {
    const neutralTurn = battleState({ currentUnitId: 'neutral_goblin_0' });
    for (const id of ['p1', 'p2']) {
      assert.deepEqual(turnView.turnBadgeView(neutralTurn, id, false), {
        text: 'Ход соперника',
        className: 'turn-badge turn-badge--other',
      });
    }
  });

  it('вне боя, ожидание и gameOver сохраняют прежние тексты', () => {
    const p1Adventure = { phase: 'adventure', currentPlayerId: 'p1' };
    assert.deepEqual(turnView.turnBadgeView(p1Adventure, 'p1', false), {
      text: 'Твой ход',
      className: 'turn-badge turn-badge--mine',
    });
    assert.deepEqual(turnView.turnBadgeView(p1Adventure, 'p2', false), {
      text: 'Ход соперника',
      className: 'turn-badge turn-badge--other',
    });
    assert.deepEqual(turnView.turnBadgeView(null, 'p1', false), {
      text: 'Ожидание соперника',
      className: 'turn-badge turn-badge--other',
    });
    assert.deepEqual(turnView.turnBadgeView(null, null, false), {
      text: 'Ожидание',
      className: 'turn-badge turn-badge--other',
    });
    assert.deepEqual(turnView.turnBadgeView(p1Adventure, 'p1', true), {
      text: 'Игра окончена',
      className: 'turn-badge turn-badge--other',
    });
  });

  it('регрессия по логу PvP: round 1 p2 → round 2 p1 → round 2 p2 → round 3 p1 → round 3 p2', () => {
    // p2 — атакующий: currentPlayerId карты всё это время 'p2'.
    const log = [
      { round: 1, currentUnitId: 'p2_pikeman_0', active: 'p2' },
      { round: 2, currentUnitId: 'p1_pikeman_0', active: 'p1' },
      { round: 2, currentUnitId: 'p2_pikeman_0', active: 'p2' },
      { round: 3, currentUnitId: 'p1_pikeman_0', active: 'p1' },
      { round: 3, currentUnitId: 'p2_pikeman_0', active: 'p2' },
    ];
    for (const step of log) {
      const state = battleState({
        currentPlayerId: 'p2',
        round: step.round,
        currentUnitId: step.currentUnitId,
      });
      assert.equal(turnView.activePlayerId(state), step.active, `round ${step.round} active`);
      assert.equal(
        turnView.turnBadgeView(state, step.active, false).text,
        'Твой ход',
        `round ${step.round}: активный ${step.active} должен видеть «Твой ход»`
      );
      const other = step.active === 'p1' ? 'p2' : 'p1';
      assert.equal(
        turnView.turnBadgeView(state, other, false).text,
        'Ход соперника',
        `round ${step.round}: ${other} должен видеть «Ход соперника»`
      );
    }
    // После финального удара p2 — gameOver.
    const over = battleState({ currentPlayerId: 'p2', currentUnitId: 'p2_pikeman_0', round: 3 });
    for (const id of ['p1', 'p2']) {
      assert.equal(turnView.turnBadgeView(over, id, true).text, 'Игра окончена');
    }
  });
});

describe('индикатор хода: связка с client.js', () => {
  it('client.js использует turn_view.js в бейдже и поле «Ход», не currentPlayerId карты', () => {
    const client = readPublic('client.js');
    assert.match(client, /import \{ activePlayerId, turnBadgeView \} from '\.\/turn_view\.js'/);

    const badgeStart = client.indexOf('function updateTurnBadge(');
    const badgeEnd = client.indexOf('function setButtonDisabled(');
    assert.ok(badgeStart !== -1 && badgeEnd > badgeStart);
    const badge = client.slice(badgeStart, badgeEnd);
    assert.match(badge, /turnBadgeView\(state, myPlayerId, gameOver\)/, 'бейдж через view-model');
    assert.equal(/state\.currentPlayerId/.test(badge), false, 'бейдж не смотрит на currentPlayerId карты');

    const statusStart = client.indexOf('function renderStatus(');
    const statusEnd = client.indexOf('function ownerRank(');
    assert.ok(statusStart !== -1 && statusEnd > statusStart);
    const status = client.slice(statusStart, statusEnd);
    assert.match(status, /const activeId = activePlayerId\(state\)/, 'активный игрок из view-model');
    assert.match(status, /turnEl\.textContent = activeId \|\| '—'/, 'поле «Ход» показывает активного игрока');
    assert.match(status, /const turnValue = activeId/, 'пульс бейджа по смене активного игрока');
    assert.equal(/state\.currentPlayerId/.test(status), false, 'renderStatus не смотрит на currentPlayerId карты');
  });

  it('turn_view.js остаётся чистым модулем (без DOM, таймеров и Math.random)', () => {
    const src = readPublic('turn_view.js');
    assert.equal(/Math\.random\s*\(/.test(src), false);
    assert.equal(/\bdocument\.|\bwindow\./.test(src), false);
    assert.equal(/setTimeout\s*\(|setInterval\s*\(|requestAnimationFrame\s*\(/.test(src), false);
  });
});
