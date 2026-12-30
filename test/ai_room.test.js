// Ступень I, шаг I3 — test/ai_room.test.js.
// Комнаты «Против ИИ» (server/rooms.js: vsAi, бот p2, reap/snapshot), чистый оркестратор
// хода бота (server/ai_turn.js), статические проверки сервера/клиента и сокет-интеграция
// (дочерний сервер на PORT=0, как в test/socket.test.js и test/lobby.test.js).

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PROJECT_ROOT = path.join(__dirname, '..');
const rooms = require('../server/rooms');
const engine = require('../server/engine');
const aiTurn = require('../server/ai_turn');

// Глобальный WebSocket есть в Node 21+/22; на Node 20 сокет-тесты пропускаются.
const WS_AVAILABLE = typeof globalThis.WebSocket === 'function';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readPublic(name) {
  return fs.readFileSync(path.join(PROJECT_ROOT, 'public', name), 'utf8');
}

function readServer(name) {
  return fs.readFileSync(path.join(PROJECT_ROOT, 'server', name), 'utf8');
}

// ---------- хелперы для кастомных состояний (как в test/ai_adventure.test.js) ----------

function mkPlayer(id, opts = {}) {
  const pos = opts.pos || { x: 0, y: 0 };
  const army = opts.army || [{ type: 'pikeman', count: 10 }];
  return {
    id,
    socketId: '',
    color: id === 'p1' ? 'blue' : 'red',
    gold: Number.isInteger(opts.gold) ? opts.gold : 0,
    hero: {
      pos: { x: pos.x, y: pos.y },
      army: army.map((s) => ({ type: s.type, count: s.count })),
      hp: 100,
      mana: Number.isInteger(opts.mana) ? opts.mana : 9,
      movePoints: 8,
      level: 1,
    },
    townPos: { x: 0, y: 0 },
    hasBarracks: opts.hasBarracks === true,
  };
}

// Кастомная карта width×height: tiles — объект "x,y" → { terrain, object, owner, monster }.
function mkState({ width = 6, height = 3, tiles = {}, p2 = {}, p1 = {} } = {}) {
  const list = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const extra = tiles[`${x},${y}`] || {};
      list.push({
        x,
        y,
        terrain: extra.terrain || 'grass',
        object: extra.object || null,
        owner: extra.owner || null,
        monster: extra.monster || null,
      });
    }
  }
  return {
    roomId: 'ai-room-test',
    phase: 'adventure',
    currentPlayerId: 'p2',
    actionSeq: 0,
    players: [
      mkPlayer('p1', { pos: { x: width - 1, y: height - 1 }, ...p1 }),
      mkPlayer('p2', { pos: { x: 0, y: 0 }, ...p2 }),
    ],
    map: { width, height, tiles: list },
    battle: null,
    pendingReward: null,
  };
}

// Минимальный бой (как в test/ai_battle.test.js / test/ai_adventure.test.js).
const STATS = {
  pikeman: { hp: 5, damage: 5, attack: 5, defense: 5, initiative: 6, range: 1, moveRange: 3 },
  archer: { hp: 4, damage: 5, attack: 6, defense: 3, initiative: 8, range: 3, moveRange: 3 },
  goblin: { hp: 3, damage: 3, attack: 4, defense: 2, initiative: 4, range: 1, moveRange: 3 },
};

function mkUnit({ id, owner, type, count, pos }) {
  const stats = STATS[type];
  return {
    id,
    owner,
    type,
    count,
    initialCount: count,
    pos: { x: pos.x, y: pos.y },
    ...stats,
    topHp: stats.hp,
    hasMoved: false,
    hasActed: false,
    retaliated: false,
    defending: false,
  };
}

function battleOf(units, overrides = {}) {
  return {
    attackerId: 'p1',
    defenderId: 'p2',
    grid: { width: 8, height: 6 },
    units,
    currentUnitId: units[0].id,
    round: 1,
    mana: { p1: 9, p2: 9 },
    ...overrides,
  };
}

describe('I3: rooms — комната «Против ИИ» (vsAi)', () => {
  it('joinRoom с vsAi: true создаёт p1 + бота p2 и сразу стартует партию', () => {
    const res = rooms.joinRoom('cm-i3-a', 'sock-a1', 'sess-a1', { vsAi: true });
    assert.equal(res.playerId, 'p1');
    assert.equal(res.waiting, false);
    assert.equal(res.reconnected, false);

    const room = rooms.getRoom('cm-i3-a');
    assert.equal(room.started, true);
    assert.equal(room.vsAi, true);
    assert.equal(room.players.length, 2);
    assert.deepEqual(room.players[0], {
      id: 'p1',
      socketId: 'sock-a1',
      sessionId: 'sess-a1',
      connected: true,
      color: 'blue',
    });
    assert.deepEqual(room.players[1], {
      id: 'p2',
      socketId: null,
      sessionId: null,
      connected: true,
      isAi: true,
      color: 'red',
    });

    assert.equal(room.state.phase, 'adventure');
    assert.equal(room.state.currentPlayerId, 'p1');
    assert.equal(room.state.actionSeq, 0);
    assert.equal(room.state.players[0].socketId, 'sock-a1');
    assert.equal(room.state.players[1].socketId, null);
    assert.equal(room.state.players[1].color, 'red');
    // Схема GameState не расширяется: isAi живёт только в комнате, не в state.
    assert.equal('isAi' in room.state.players[1], false);
    assert.equal('isAi' in room.state.players[0], false);
  });

  it('без vsAi — прежний PvP: p1 ждёт второго игрока, state ещё нет', () => {
    const res = rooms.joinRoom('cm-i3-b', 'sock-b1', 'sess-b1');
    assert.equal(res.playerId, 'p1');
    assert.equal(res.waiting, true);
    assert.equal(res.reconnected, false);
    const room = rooms.getRoom('cm-i3-b');
    assert.equal(room.started, false);
    assert.equal(room.vsAi, undefined);
    assert.equal(room.state, null);
    assert.equal(room.players.length, 1);
    assert.equal('isAi' in room.players[0], false);
  });

  it('vsAi: true в существующей комнате игнорируется (обычный вход за p2)', () => {
    rooms.joinRoom('cm-i3-c', 'sock-c1', 'sess-c1');
    const res = rooms.joinRoom('cm-i3-c', 'sock-c2', 'sess-c2', { vsAi: true });
    assert.equal(res.playerId, 'p2');
    assert.equal(res.waiting, false);
    const room = rooms.getRoom('cm-i3-c');
    assert.equal(room.vsAi, undefined);
    assert.equal(room.players.length, 2);
    assert.equal(room.players[1].isAi, undefined);
    assert.equal(room.players[1].socketId, 'sock-c2');
  });

  it('вход в уже стартовавшую AI-комнату — room_already_started', () => {
    rooms.joinRoom('cm-i3-d', 'sock-d1', 'sess-d1', { vsAi: true });
    assert.deepEqual(rooms.joinRoom('cm-i3-d', 'sock-d2', 'sess-d2'), {
      error: 'room_already_started',
    });
    assert.deepEqual(rooms.joinRoom('cm-i3-d', 'sock-d3', 'sess-d3', { vsAi: true }), {
      error: 'room_already_started',
    });
  });

  it('переподключение p1 по sessionId в AI-комнате: reconnected, бот не дублируется', () => {
    rooms.joinRoom('cm-i3-e', 'sock-e1', 'sess-e1', { vsAi: true });
    const res = rooms.joinRoom('cm-i3-e', 'sock-e2', 'sess-e1', { vsAi: true });
    assert.equal(res.playerId, 'p1');
    assert.equal(res.reconnected, true);
    assert.equal(res.waiting, false);
    const room = rooms.getRoom('cm-i3-e');
    assert.equal(room.players.length, 2);
    assert.equal(room.players[0].socketId, 'sock-e2');
    assert.equal(room.state.players[0].socketId, 'sock-e2');
    assert.equal(room.players[1].isAi, true);
  });

  it('markDisconnected: бот не считается живым — AI-комната становится осиротевшей', () => {
    rooms.joinRoom('cm-i3-f', 'sock-f1', 'sess-f1', { vsAi: true });
    const info = rooms.markDisconnected('sock-f1');
    assert.equal(info.player.id, 'p1');
    assert.equal(info.bothDisconnected, true);
    assert.equal(info.room.players[1].connected, true, 'бот остаётся connected');

    // PvP: пока второй игрок онлайн — комната не осиротевшая
    rooms.joinRoom('cm-i3-f2', 'sock-f2a', 'sess-f2a');
    rooms.joinRoom('cm-i3-f2', 'sock-f2b', 'sess-f2b');
    assert.equal(rooms.markDisconnected('sock-f2a').bothDisconnected, false);
    assert.equal(rooms.markDisconnected('sock-f2b').bothDisconnected, true);
  });

  it('цвета: p1 не может занять red бота (color_taken), roomColors = blue/red', () => {
    rooms.joinRoom('cm-i3-g', 'sock-g1', 'sess-g1', { vsAi: true });
    const room = rooms.getRoom('cm-i3-g');
    assert.deepEqual(rooms.roomColors(room), { p1: 'blue', p2: 'red' });
    assert.deepEqual(rooms.chooseColor('cm-i3-g', 'p1', 'red'), { error: 'color_taken' });
    const chosen = rooms.chooseColor('cm-i3-g', 'p1', 'green');
    assert.equal(chosen.colors.p1, 'green');
    assert.equal(chosen.colors.p2, 'red');
  });

  it('restartRoom: «Реванш» в AI-комнате сохраняет бота и начинает партию заново', () => {
    rooms.joinRoom('cm-i3-h', 'sock-h1', 'sess-h1', { vsAi: true });
    const room = rooms.getRoom('cm-i3-h');
    room.state.phase = 'gameOver';
    room.state.winnerId = 'p1';
    const oldState = room.state;

    const res = rooms.restartRoom('cm-i3-h');
    assert.equal(res.error, undefined);
    assert.notEqual(res.state, oldState);
    assert.equal(res.state.phase, 'adventure');
    assert.equal(res.state.currentPlayerId, 'p1');
    assert.equal(res.state.actionSeq, 0);
    assert.equal(res.state.winnerId, undefined);
    assert.equal(room.vsAi, true);
    assert.equal(room.players[1].isAi, true);
    assert.equal(room.state.players[1].socketId, null);
    assert.equal(room.state.players[0].socketId, 'sock-h1');
  });

  it('exportRooms/importRooms: AI-комната переживает снапшот, PvP-снапшот не меняется', () => {
    rooms.joinRoom('cm-i3-i', 'sock-i1', 'sess-i1', { vsAi: true });
    const exported = rooms.exportRooms().find((item) => item.roomId === 'cm-i3-i');
    assert.equal(exported.vsAi, true);
    assert.deepEqual(exported.players, [
      { id: 'p1', sessionId: 'sess-i1', color: 'blue' },
      { id: 'p2', sessionId: null, color: 'red', isAi: true },
    ]);
    assert.equal('socketId' in exported.state.players[1], false, 'socketId не идёт в снапшот');

    const json = JSON.parse(JSON.stringify(exported));
    const restored = rooms.importRooms([json]);
    assert.equal(restored.restored, 1);
    assert.equal(restored.skipped, 0);
    const room = rooms.getRoom('cm-i3-i');
    assert.equal(room.vsAi, true);
    assert.equal(room.started, true);
    assert.equal(room.players[1].isAi, true);
    assert.equal(room.players[1].sessionId, null);
    assert.equal(room.players[1].connected, true);
    assert.equal(room.players[0].connected, false);
    assert.equal(room.players[0].socketId, null);

    // PvP-снапшот: новых полей нет (старые проверки lobby.test.js не ломаются)
    rooms.joinRoom('cm-i3-i2', 'sock-i2', 'sess-i2');
    const pvp = rooms.exportRooms().find((item) => item.roomId === 'cm-i3-i2');
    assert.equal('vsAi' in pvp, false);
    assert.deepEqual(pvp.players, [{ id: 'p1', sessionId: 'sess-i2', color: 'blue' }]);
  });
});

describe('I3: ai_turn — чистый оркестратор хода бота', () => {
  it('ход человека: бот не действует, state не меняется', () => {
    const state = engine.createInitialState('cm-i3-t1');
    const before = JSON.stringify(state);
    const res = aiTurn.advanceBotTurn(state);
    assert.deepEqual(res, { ok: true, events: [] });
    assert.equal(JSON.stringify(state), before);
  });

  it('gameOver / null / undefined — пустые события', () => {
    const over = engine.createInitialState('cm-i3-t2');
    over.phase = 'gameOver';
    over.currentPlayerId = 'p2';
    assert.deepEqual(aiTurn.advanceBotTurn(over), { ok: true, events: [] });
    assert.deepEqual(aiTurn.advanceBotTurn(null), { ok: true, events: [] });
    assert.deepEqual(aiTurn.advanceBotTurn(undefined), { ok: true, events: [] });
  });

  it('полный ход бота на реальной карте: одно state_update с 9 действиями I2', () => {
    const start = engine.createInitialState('cm-i3-t3');
    const p1Move = engine.applyAction(start, 'p1', { type: 'end_turn' });
    assert.equal(p1Move.ok, true);
    assert.equal(p1Move.state.currentPlayerId, 'p2');
    const before = JSON.stringify(p1Move.state);

    const res = aiTurn.advanceBotTurn(p1Move.state);
    assert.equal(res.ok, true);
    assert.equal(res.events.length, 1);
    const event = res.events[0];
    assert.equal(event.type, 'state_update');
    assert.equal(event.state.currentPlayerId, 'p1');
    assert.equal(event.actionId, event.state.actionSeq);
    assert.deepEqual(
      event.botActions.map((a) => a.type),
      [
        'build_barracks',
        'recruit_cavalry',
        'recruit_cavalry',
        'move_hero',
        'move_hero',
        'choose_chest_reward',
        'recruit_cavalry',
        'recruit_cavalry',
        'end_turn',
      ]
    );
    assert.deepEqual(event.lastAction, { type: 'end_turn' });

    const p2 = event.state.players.find((p) => p.id === 'p2');
    assert.equal(p2.hasBarracks, true);
    assert.equal(p2.gold, 0);
    assert.deepEqual(p2.hero.pos, { x: 18, y: 12 });
    assert.deepEqual(p2.hero.army, [
      { type: 'pikeman', count: 10 },
      { type: 'cavalry', count: 4 },
    ]);
    assert.equal(event.state.actionSeq, p1Move.state.actionSeq + 9);
    assert.equal(JSON.stringify(p1Move.state), before, 'вход не мутирован');

    // повторный вызов: снова ход p1 — бот молчит
    assert.deepEqual(aiTurn.advanceBotTurn(event.state), { ok: true, events: [] });
  });

  it('цепочка «карта → бой с нейтралом → finalBattle → end_turn» на малой карте', () => {
    const state = mkState({
      width: 6,
      height: 3,
      p2: { pos: { x: 5, y: 1 }, mana: 0 },
      p1: { pos: { x: 0, y: 0 } },
      tiles: {
        '1,0': { terrain: 'forest' },
        '0,1': { terrain: 'forest' }, // p1-герой изолирован
        '4,1': { object: 'monster', monster: { type: 'goblin', count: 1 } },
      },
    });

    // 1) бот шагает на слабого монстра — старт боя
    const step1 = aiTurn.advanceBotTurn(state);
    assert.equal(step1.ok, true);
    assert.equal(step1.events.length, 1);
    assert.equal(step1.events[0].type, 'state_update');
    assert.equal(step1.events[0].state.phase, 'battle');
    assert.deepEqual(step1.events[0].botActions, [{ type: 'move_hero', to: { x: 4, y: 1 } }]);
    const inBattle = step1.events[0].state;
    assert.equal(inBattle.battle.defenderId, 'neutral');

    // 2) боевая фаза бота: пикинёр двигается, нейтрал отвечает, пикинёр добивает —
    //    возврат на карту с finalBattle и ходом бота
    const step2 = aiTurn.advanceBotTurn(inBattle);
    assert.equal(step2.ok, true);
    assert.equal(step2.events.length, 1);
    const fight = step2.events[0];
    assert.equal(fight.type, 'state_update');
    assert.equal(fight.state.phase, 'adventure');
    assert.equal(fight.state.currentPlayerId, 'p2');
    assert.equal(fight.state.battle, null);
    assert.equal(fight.finalBattle.ended, 'attacker_wins');
    assert.equal(fight.finalBattle.actions.length, 3);
    assert.equal(fight.botActions.length, 3);
    assert.equal(fight.actionId, fight.state.actionSeq);
    const tile = fight.state.map.tiles[1 * 6 + 4];
    assert.equal(tile.object, null);
    assert.deepEqual(
      fight.state.players.find((p) => p.id === 'p2').hero.pos,
      { x: 4, y: 1 }
    );

    // 3) бот завершает ход на карте (целей больше нет — p1 изолирован)
    const step3 = aiTurn.advanceBotTurn(fight.state);
    assert.equal(step3.ok, true);
    assert.equal(step3.events.length, 1);
    assert.equal(step3.events[0].type, 'state_update');
    assert.equal(step3.events[0].state.currentPlayerId, 'p1');
    assert.deepEqual(step3.events[0].botActions, [{ type: 'end_turn' }]);

    // 4) ход человека — бот молчит
    assert.deepEqual(aiTurn.advanceBotTurn(step3.events[0].state), { ok: true, events: [] });
  });

  it('PvP-бой: ход юнита бота даёт battle_update, затем ход юнита человека — пусто', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_pikeman_0', owner: 'p1', type: 'pikeman', count: 5, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p2_archer_0', owner: 'p2', type: 'archer', count: 10, pos: { x: 7, y: 3 } }),
    ]);
    const state = mkState({ width: 6, height: 3, p2: { pos: { x: 3, y: 1 } } });
    state.phase = 'battle';
    state.actionSeq = 4;
    state.battle = { ...battle, currentUnitId: 'p2_archer_0' };
    const before = JSON.stringify(state);

    const res = aiTurn.advanceBotTurn(state);
    assert.equal(res.ok, true);
    assert.equal(res.events.length, 1);
    const event = res.events[0];
    assert.equal(event.type, 'battle_update');
    assert.equal(event.actionId, 4, 'actionSeq в бою не меняется');
    assert.equal(event.actions.length, 1);
    assert.equal(event.actions[0].unitId, 'p2_archer_0');
    assert.equal(event.battle.currentUnitId, 'p1_pikeman_0');
    assert.equal(JSON.stringify(state), before, 'вход не мутирован');

    // дальше ход юнита человека — бот ничего не делает
    const next = { ...state, battle: event.battle };
    assert.deepEqual(aiTurn.advanceBotTurn(next), { ok: true, events: [] });
  });

  it('победа бота в PvP-бою: game_over с победителем p2 и finalBattle', () => {
    const battle = battleOf([
      mkUnit({ id: 'p1_archer_0', owner: 'p1', type: 'archer', count: 1, pos: { x: 0, y: 3 } }),
      mkUnit({ id: 'p2_archer_0', owner: 'p2', type: 'archer', count: 10, pos: { x: 7, y: 3 } }),
    ]);
    const state = mkState({ width: 6, height: 3, p2: { pos: { x: 3, y: 1 } } });
    state.phase = 'battle';
    state.actionSeq = 6;
    state.battle = { ...battle, currentUnitId: 'p2_archer_0' };

    const res = aiTurn.advanceBotTurn(state);
    assert.equal(res.ok, true);
    assert.equal(res.events.length, 1);
    const event = res.events[0];
    assert.equal(event.type, 'game_over');
    assert.equal(event.winnerId, 'p2');
    assert.equal(event.state.phase, 'gameOver');
    assert.equal(event.state.winnerId, 'p2');
    assert.equal(event.state.battle, null);
    assert.equal(event.finalBattle.ended, 'defender_wins');
    assert.equal(event.finalBattle.actions.length, 1);
    assert.equal(event.finalBattle.actions[0].spell, 'fireball');
    assert.equal(aiTurn.advanceBotTurn(event.state).events.length, 0);
  });

  it('отказ движка: чужой pendingReward → { ok: false } без событий', () => {
    const state = engine.createInitialState('cm-i3-t4');
    state.currentPlayerId = 'p2';
    state.pendingReward = {
      type: 'chest',
      playerId: 'p1',
      tileIndex: 0,
      options: ['gold', 'level'],
      gold: 300,
      levels: 1,
    };
    const res = aiTurn.advanceBotTurn(state);
    assert.equal(res.ok, false);
    assert.equal(typeof res.reason, 'string');
    assert.deepEqual(res.events, []);
  });
});

describe('I3: статические проверки (сервер и клиент)', () => {
  it('server/ai_turn.js — чистый модуль: без сокетов, таймеров и Math.random', () => {
    const src = readServer('ai_turn.js');
    assert.equal(/Math\.random\s*\(/.test(src), false, 'без Math.random()');
    assert.equal(/setTimeout\s*\(|setInterval\s*\(/.test(src), false, 'без таймеров');
    assert.equal(/\bsocket\b|io\.to\(/.test(src), false, 'без сокетов');
    assert.match(src, /require\('\.\/ai'\)/);
    assert.match(src, /require\('\.\/engine'\)/);
    assert.match(src, /function advanceBotTurn\(/);
  });

  it('server.js: бот подключён, vsAi читается, lock и reap не ждут бота', () => {
    const server = readServer('server.js');
    assert.match(server, /const aiTurn = require\('\.\/ai_turn'\)/);
    assert.match(server, /const vsAi = Boolean\(payload && payload\.vsAi === true\)/);
    assert.match(server, /rooms\.joinRoom\(roomId, socket\.id, sessionId, \{ vsAi \}\)/);
    assert.match(server, /room\.vsAi === true \? \{ vsAi: true \} : \{\}/);
    assert.match(
      server,
      /room\.vsAi === true \? \{ state: room\.state, vsAi: true \} : \{ state: room\.state \}/
    );
    assert.match(server, /room\.players\.filter\(\(p\) => !p\.isAi && p\.socketId\)/);
    assert.match(server, /p\.isAi === true \|\| !p\.connected/);
    assert.match(server, /aiTurn\.advanceBotTurn\(room\.state\)/);
    assert.match(server, /function runBot\(roomId\)/);
    assert.match(server, /runBot\(room\.roomId\)/);
    assert.match(server, /runBot\(roomId\)/);
    // старые инварианты не сломаны
    assert.match(server, /emit\('game_start', \{ state: room\.state, restarted: true \}\)/);
    assert.match(server, /io\.to\(roomId\)\.emit\('room_colors'/);
  });

  it('rooms.js: режим vsAi, бот p2 и условные поля снапшота', () => {
    const src = readServer('rooms.js');
    assert.match(src, /const vsAi = Boolean\(options && options\.vsAi === true\)/);
    assert.match(src, /if \(vsAi && playerId === 'p1'\)/);
    assert.match(src, /isAi: true,/);
    assert.match(src, /const humans = room\.players\.filter\(\(p\) => !p\.isAi\)/);
    assert.match(src, /if \(p\.isAi === true\) member\.isAi = true;/);
    assert.match(src, /if \(room\.vsAi === true\) entry\.vsAi = true;/);
    assert.match(src, /const isAi = p\.isAi === true;/);
    assert.match(src, /restoredRoom\.vsAi = true/);
  });

  it('index.html: кнопка «Играть против ИИ» и прежние id/тексты на месте', () => {
    const html = readPublic('index.html');
    assert.match(html, /id="lobby-vs-ai"[^>]*>Играть против ИИ</);
    for (const id of [
      'lobby',
      'lobby-form',
      'lobby-room-code',
      'lobby-create',
      'lobby-join',
      'lobby-waiting',
      'lobby-room-code-label',
      'lobby-invite-link',
      'lobby-copy-invite',
      'lobby-palette',
      'lobby-hint',
      'game-over-text',
      'restart-btn',
    ]) {
      assert.ok(html.includes('id="' + id + '"'), 'нет #' + id);
    }
    assert.match(html, /id="lobby-create"[^>]*>Создать комнату</);
    assert.match(html, /id="lobby-join"[^>]*>Войти</);
    assert.match(html, /id="restart-btn"[^>]*>Новая игра</);
  });

  it('style.css: кнопка «Играть против ИИ» оформлена', () => {
    const css = readPublic('style.css');
    assert.match(css, /#lobby-vs-ai/);
    assert.match(css, /\.lobby-vs-ai\s*\{/);
  });

  it('client.js: режим ИИ подключён, старые вызовы лобби не изменились', () => {
    const client = readPublic('client.js');
    assert.match(client, /const lobbyVsAiBtn = document\.getElementById\('lobby-vs-ai'\)/);
    assert.match(client, /let vsAiMode = false/);
    assert.match(client, /function enterAiRoom\(/);
    assert.match(client, /\{ roomId, sessionId: activeSessionId, vsAi: true \}/);
    assert.match(client, /vsAiMode = payload\.vsAi === true/);
    assert.match(client, /restartBtn\.textContent = vsAiMode \? 'Реванш' : 'Новая игра'/);
    assert.match(client, /if \(vsAiMode && activeId === 'p2'\) turnEl\.textContent = 'p2 \(ИИ\)'/);
    assert.match(client, /payload\.botActions/);
    // старые инварианты лобби (test/lobby.test.js) не сломаны
    assert.match(client, /socket\.emit\('choose_color', \{ roomId, color \}\)/);
    assert.match(client, /socket\.emit\('restart_game', \{ roomId \}\)/);
    assert.match(client, /normalizeRoomCode\(params\.get\('room'\)\)/);
    assert.equal(
      (client.match(/Math\.random/g) || []).length,
      1,
      'Math.random — только в loadOrCreateSessionId'
    );
  });
});

// --- Сокет-обвязка (как в test/lobby.test.js: дочерний сервер на PORT=0) ---------

const LAUNCHER = `
const http = require('http');
const originalListen = http.Server.prototype.listen;
http.Server.prototype.listen = function (...args) {
  this.once('listening', () => process.stdout.write('TBS_PORT=' + this.address().port + '\\n'));
  return originalListen.apply(this, args);
};
require('./server/server.js');
`;

function startServer(env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', LAUNCHER], {
      cwd: PROJECT_ROOT,
      env: { ...process.env, PORT: '0', SNAPSHOT_DISABLED: '1', GRACE_MS: '60000', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer = null;

    const fail = (error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        child.kill();
      } catch (err) {
        /* ignore */
      }
      reject(error);
    };

    timer = setTimeout(() => fail(new Error('сервер не стартовал за 15 c')), 15000);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      if (settled) return;
      const match = /TBS_PORT=(\d+)/.exec(stdout);
      if (!match) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        port: Number(match[1]),
        output: () => stdout,
        stop: () =>
          new Promise((done) => {
            if (child.exitCode !== null) {
              done();
              return;
            }
            child.once('exit', () => done());
            child.kill();
            setTimeout(() => {
              try {
                child.kill('SIGKILL');
              } catch (err) {
                /* ignore */
              }
              done();
            }, 2000).unref();
          }),
      });
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.once('exit', (code) => fail(new Error('сервер завершился до старта (code=' + code + '): ' + stderr)));
  });
}

async function waitForHttp(port, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch('http://127.0.0.1:' + port + '/');
      if (res.ok) return;
      lastError = new Error('HTTP ' + res.status);
    } catch (err) {
      lastError = err;
    }
    await sleep(50);
  }
  throw lastError || new Error('сервер не ответил по HTTP');
}

async function waitForOutput(server, pattern, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pattern.test(server.output())) return true;
    await sleep(30);
  }
  return pattern.test(server.output());
}

// Минимальный клиент Socket.IO v4 поверх встроенного WebSocket (Engine.IO v4, transport=ws).
class IoSocket {
  constructor(port, { timeoutMs = 5000 } = {}) {
    this.timeoutMs = timeoutMs;
    this.messages = [];
    this.waiters = [];
    this.closedByTest = false;
    this.ws = new WebSocket('ws://127.0.0.1:' + port + '/socket.io/?EIO=4&transport=websocket');
    this.ready = new Promise((resolve, reject) => {
      this._readyResolve = resolve;
      this._readyReject = reject;
    });
    this.ready.catch(() => {});
    this.ws.addEventListener('message', (event) => this._handle(String(event.data)));
    this.ws.addEventListener('error', () => this._failAll(new Error('websocket error')));
    this.ws.addEventListener('close', () => {
      if (!this.closedByTest) this._failAll(new Error('websocket закрыт сервером'));
    });
  }

  _handle(data) {
    if (data.startsWith('0')) {
      this.ws.send('40');
      return;
    }
    if (data === '2') {
      this.ws.send('3');
      return;
    }
    if (data.startsWith('40')) {
      this._readyResolve();
      return;
    }
    if (data.startsWith('42')) {
      const [event, payload] = JSON.parse(data.slice(2));
      this._dispatch(event, payload);
    }
  }

  _dispatch(event, payload) {
    const index = this.waiters.findIndex((w) => w.events.includes(event));
    if (index === -1) {
      this.messages.push({ event, payload });
      return;
    }
    const [waiter] = this.waiters.splice(index, 1);
    clearTimeout(waiter.timer);
    waiter.resolve({ event, payload });
  }

  _failAll(error) {
    this._readyReject(error);
    for (const waiter of this.waiters.splice(0, this.waiters.length)) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  }

  nextAny(events, { timeoutMs = this.timeoutMs } = {}) {
    const list = Array.isArray(events) ? events : [events];
    const index = this.messages.findIndex((m) => list.includes(m.event));
    if (index !== -1) return Promise.resolve(this.messages.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = { events: list, resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        const i = this.waiters.indexOf(waiter);
        if (i !== -1) this.waiters.splice(i, 1);
        reject(new Error('timeout: не пришло ' + list.join(' | ')));
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }

  async next(event, options) {
    const message = await this.nextAny([event], options);
    return message.payload;
  }

  emit(event, payload) {
    this.ws.send('42' + JSON.stringify([event, payload]));
  }

  has(event) {
    return this.messages.some((m) => m.event === event);
  }

  drain() {
    this.messages.length = 0;
  }

  close() {
    this.closedByTest = true;
    try {
      this.ws.close();
    } catch (err) {
      /* ignore */
    }
  }
}

async function connect(port) {
  const client = new IoSocket(port);
  await client.ready;
  return client;
}

describe('socket: комната «Против ИИ» и автоход бота', { skip: !WS_AVAILABLE }, () => {
  let server = null;
  let port = 0;
  const clients = [];

  async function open() {
    const client = await connect(port);
    clients.push(client);
    return client;
  }

  async function openAiRoom(roomId, sessionId) {
    const client = await open();
    client.emit('join_room', { roomId, sessionId, vsAi: true });
    const joined = await client.nextAny(['room_joined', 'action_rejected']);
    assert.equal(joined.event, 'room_joined', 'ожидался room_joined');
    await client.next('room_colors');
    const start = await client.next('game_start');
    return { client, joined: joined.payload, start };
  }

  before(async () => {
    server = await startServer();
    port = server.port;
    await waitForHttp(port);
  });

  after(async () => {
    for (const client of clients) client.close();
    if (server) await server.stop();
  });

  it('join_room { vsAi: true } → room_joined waiting:false + game_start с ботом p2', async () => {
    const roomId = 'cm-i3-s1';
    const { joined, start } = await openAiRoom(roomId, 'sess-s1');
    assert.deepEqual(joined, {
      playerId: 'p1',
      roomId,
      waiting: false,
      reconnected: false,
      vsAi: true,
      // Ступень T2: AI-комната без явной сложности отвечает прежним 'easy'.
      difficulty: 'easy',
    });
    assert.equal(start.vsAi, true);
    assert.equal(start.state.phase, 'adventure');
    assert.equal(start.state.currentPlayerId, 'p1');
    assert.equal(start.state.actionSeq, 0);
    assert.equal(start.state.players[1].socketId, null, 'у бота нет сокета');
    assert.equal(start.state.players[1].color, 'red');
  });

  it('end_turn p1 + animation_complete → бот отыгрывает ход (9 действий) и передаёт ход', async () => {
    const roomId = 'cm-i3-s2';
    const { client } = await openAiRoom(roomId, 'sess-s2');

    client.emit('action', { roomId, action: { type: 'end_turn' } });
    const upd1 = await client.next('state_update');
    assert.equal(upd1.actionId, 1);
    assert.equal(upd1.state.currentPlayerId, 'p2');
    assert.equal(upd1.lastAction.type, 'end_turn');

    // без animation_complete бот ждёт: lock ещё висит
    await sleep(150);
    assert.equal(client.has('state_update'), false, 'бот не ходит до animation_complete');
    assert.equal(client.has('battle_update'), false);

    // подтверждение анимации p1 — бот сразу отыгрывает свой ход
    client.emit('animation_complete', { roomId, actionId: 1 });
    const botEvent = await client.nextAny(['state_update', 'battle_update', 'game_over']);
    assert.equal(botEvent.event, 'state_update');
    const upd2 = botEvent.payload;
    assert.equal(upd2.actionId, 10);
    assert.equal(upd2.state.currentPlayerId, 'p1');
    assert.equal(upd2.lastAction.type, 'end_turn');
    assert.deepEqual(
      upd2.botActions.map((a) => a.type),
      [
        'build_barracks',
        'recruit_cavalry',
        'recruit_cavalry',
        'move_hero',
        'move_hero',
        'choose_chest_reward',
        'recruit_cavalry',
        'recruit_cavalry',
        'end_turn',
      ]
    );
    const p2 = upd2.state.players.find((p) => p.id === 'p2');
    assert.equal(p2.hasBarracks, true);
    assert.equal(p2.gold, 0);
    assert.deepEqual(p2.hero.pos, { x: 18, y: 12 });
    assert.deepEqual(p2.hero.army, [
      { type: 'pikeman', count: 10 },
      { type: 'cavalry', count: 4 },
    ]);
    assert.ok(
      await waitForOutput(server, /\[ai\] room=cm-i3-s2 event=state_update actionId=10 actions=9/),
      'сервер логирует ход бота'
    );

    // подтверждаем анимацию хода бота — новых событий нет (ход снова у p1)
    client.emit('animation_complete', { roomId, actionId: 10 });
    await sleep(200);
    assert.equal(client.has('state_update'), false);
    assert.equal(client.has('battle_update'), false);
  });

  it('цвет бота занят: choose_color red → color_taken, свой цвет применяется', async () => {
    const roomId = 'cm-i3-s6';
    const { client } = await openAiRoom(roomId, 'sess-s6');

    client.emit('choose_color', { roomId, color: 'red' });
    const rejected = await client.nextAny(['action_rejected', 'state_update']);
    assert.equal(rejected.event, 'action_rejected');
    assert.deepEqual(rejected.payload, { reason: 'color_taken' });

    client.emit('choose_color', { roomId, color: 'green' });
    const applied = await client.nextAny(['state_update', 'room_colors', 'action_rejected']);
    assert.equal(applied.event, 'state_update');
    assert.equal(applied.payload.state.players.find((p) => p.id === 'p1').color, 'green');
  });

  it('restart_game в идущей AI-партии отклоняется (wrong_phase)', async () => {
    const roomId = 'cm-i3-s4';
    const { client } = await openAiRoom(roomId, 'sess-s4');
    client.emit('restart_game', { roomId });
    const rejected = await client.nextAny(['action_rejected', 'game_start']);
    assert.equal(rejected.event, 'action_rejected');
    assert.deepEqual(rejected.payload, { reason: 'wrong_phase' });
  });

  it('человек офлайн: бот ждёт; реконнект по sessionId → state_sync и бот доигрывает ход', async () => {
    const roomId = 'cm-i3-s5';
    const { client } = await openAiRoom(roomId, 'sess-s5');

    client.emit('action', { roomId, action: { type: 'end_turn' } });
    const upd = await client.next('state_update');
    assert.equal(upd.state.currentPlayerId, 'p2');
    client.close(); // человек ушёл, не подтвердив анимацию

    // страховочный таймаут 3000 мс снимет lock, но без игрока бот не ходит
    assert.ok(
      await waitForOutput(server, /\[animation\] timeout room=cm-i3-s5 actionId=1/, 4500),
      'lock снят по таймауту'
    );
    await sleep(150);
    assert.equal(
      /\[ai\] room=cm-i3-s5/.test(server.output()),
      false,
      'бот не ходит, пока человек офлайн'
    );
    assert.ok(
      await waitForOutput(server, /\[room\] reap scheduled room=cm-i3-s5/, 1500),
      'AI-комната осиротела (бот не мешает reap)'
    );

    // возврат по sessionId: reconnected + vsAi, state_sync, затем бот доигрывает ход
    const back = await open();
    back.emit('join_room', { roomId, sessionId: 'sess-s5', vsAi: true });
    const joined = await back.nextAny(['room_joined', 'action_rejected']);
    assert.equal(joined.event, 'room_joined');
    assert.deepEqual(joined.payload, {
      playerId: 'p1',
      roomId,
      waiting: false,
      reconnected: true,
      vsAi: true,
      // Ступень T2: сложность бота приходит и при переподключении.
      difficulty: 'easy',
    });
    const sync = await back.next('state_sync');
    assert.equal(sync.state.currentPlayerId, 'p2');
    const botEvent = await back.nextAny(['state_update', 'battle_update', 'game_over']);
    assert.equal(botEvent.event, 'state_update');
    assert.equal(botEvent.payload.state.currentPlayerId, 'p1');
    assert.equal(botEvent.payload.botActions.length, 9);
  });

  it('PvP-регресс: без vsAi бот не появляется, payload без vsAi, ход p2 не запускает бота', async () => {
    const roomId = 'cm-i3-s3';
    const a = await open();
    const b = await open();

    a.emit('join_room', { roomId, sessionId: 'sess-s3a' });
    const joinedA = await a.nextAny(['room_joined', 'action_rejected']);
    assert.deepEqual(joinedA.payload, { playerId: 'p1', roomId, waiting: true, reconnected: false });
    await a.next('room_colors');

    b.emit('join_room', { roomId, sessionId: 'sess-s3b' });
    const joinedB = await b.nextAny(['room_joined', 'action_rejected']);
    assert.deepEqual(joinedB.payload, { playerId: 'p2', roomId, waiting: false, reconnected: false });

    const startA = await a.next('game_start');
    const startB = await b.next('game_start');
    assert.equal('vsAi' in startA, false, 'PvP game_start без vsAi');
    assert.equal('vsAi' in startB, false, 'PvP game_start без vsAi');
    assert.notEqual(startA.state.players[1].socketId, null);

    a.emit('action', { roomId, action: { type: 'end_turn' } });
    const updA = await a.next('state_update');
    const updB = await b.next('state_update');
    assert.equal(updA.state.currentPlayerId, 'p2');
    assert.equal(updB.state.currentPlayerId, 'p2');
    a.emit('animation_complete', { roomId, actionId: 1 });
    b.emit('animation_complete', { roomId, actionId: 1 });
    await sleep(250);
    assert.equal(a.has('state_update'), false, 'в PvP бот не ходит');
    assert.equal(b.has('state_update'), false);
    assert.equal(a.has('battle_update'), false);
    assert.equal(b.has('game_over'), false);
  });
});








