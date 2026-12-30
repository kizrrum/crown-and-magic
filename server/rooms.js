// Управление комнатами: создание, вход, список.
// Состояние комнат хранится только в памяти процесса.

const crypto = require('crypto');
const engine = require('./engine');
const ai = require('./ai');

const rooms = new Map();

// Ступень P1: случайная симметричная карта (server/map_gen.js). Seed генерируется
// только по явному флагу randomMap: true в join_room (и заново на «Реванш»).
const MAP_SEED_RANGE = 0x7fffffff;

function drawMapSeed() {
  return crypto.randomInt(0, MAP_SEED_RANGE);
}

/**
 * Вход игрока в комнату. Комната создаётся при первом входе.
 * Первый игрок получает p1 и ждёт (waiting: true),
 * второй получает p2, после чего комната считается запущенной.
 *
 * Ступень A (переподключение): если передан sessionId, который уже привязан
 * к игроку этой комнаты, — это возврат того же игрока: обновляем socketId и
 * connected, новый слот НЕ создаём (reconnected: true).
 *
 * Ступень I3 (режим «Против ИИ»): options.vsAi === true для новой комнаты —
 * второй слот p2 сразу занимает виртуальный бот (isAi: true, connected: true,
 * socketId: null, цвет по умолчанию red), комната сразу запущена, state создан
 * (currentPlayerId: 'p1'). В существующей комнате vsAi игнорируется — обычный вход.
 *
 * @param {string} roomId
 * @param {string} socketId
 * @param {string} [sessionId] - идентификатор сессии клиента (sessionStorage); опционален
 * @param {{ vsAi?: boolean, rulesVersion?: number, randomMap?: boolean, difficulty?: 'easy' | 'normal' | 'hard' }} [options] - vsAi: комната против бота;
 *   rulesVersion: 1 — M1-правила боёв (Удача/Боевой дух), иначе base;
 *   randomMap: true — случайная симметричная карта 24×18 (seed создаёт crypto.randomInt);
 *   difficulty (ступень T2) — сложность бота AI-комнаты (по умолчанию 'easy')
 * @returns {{ room: object, playerId: string, waiting: boolean, reconnected: boolean } | { error: string }}
 */
function joinRoom(roomId, socketId, sessionId, options = {}) {
  const vsAi = Boolean(options && options.vsAi === true);
  const rulesVersion = options && options.rulesVersion === 1 ? 1 : 0;
  const randomMap = Boolean(options && options.randomMap === true);
  let room = rooms.get(roomId);
  if (!room) {
    room = { roomId, players: [], started: false, state: null };
    rooms.set(roomId, room);
  }
  // M1 включается только по явному запросу нового клиента; старые комнаты/тесты — base.
  if (rulesVersion === 1 && !room.started && !room.state) room.rulesVersion = 1;
  // Ступень P1: случайная карта включается только по явному флагу и только до старта;
  // без флага комнаты (и все старые тесты) получают прежнюю фиксированную карту.
  if (randomMap && !room.started && !room.state) {
    room.randomMap = true;
    if (!Number.isInteger(room.mapSeed)) room.mapSeed = drawMapSeed();
  }

  const sid = typeof sessionId === 'string' && sessionId !== '' ? sessionId : null;

  // a) Возврат существующего игрока по sessionId (переподключение)
  if (sid) {
    const existing = room.players.find((p) => p.sessionId === sid);
    if (existing) {
      existing.socketId = socketId;
      existing.connected = true;
      // Держим state.players в синхроне: server.js ищет игрока по socketId в state.
      if (room.state) {
        const statePlayer = room.state.players.find((p) => p.id === existing.id);
        if (statePlayer) statePlayer.socketId = socketId;
      }
      return { room, playerId: existing.id, waiting: !room.started, reconnected: true };
    }
  }

  // b) Свежий вход (как до ступени A)
  if (room.started) {
    return { error: 'room_already_started' };
  }
  if (room.players.length >= 2) {
    return { error: 'room_full' };
  }
  if (room.players.some((p) => p.socketId === socketId)) {
    return { error: 'already_in_room' };
  }

  const playerId = room.players.length === 0 ? 'p1' : 'p2';
  // Ступень G4: у участника комнаты есть цвет знамени (дефолт p1: blue, p2: red).
  room.players.push({ id: playerId, socketId, sessionId: sid, connected: true, color: defaultColorFor(playerId) });

  // Ступень I3: «Против ИИ» — только когда человек первый в комнате.
  // Второй слот сразу занимает бот p2: сокета у него нет, connected: true (для лобби/цветов),
  // но для reap/анимаций он не считается живым игроком (см. markDisconnected, server.js).
  if (vsAi && playerId === 'p1') {
    room.players.push({
      id: 'p2',
      socketId: null,
      sessionId: null,
      connected: true,
      isAi: true,
      color: defaultColorFor('p2'),
    });
    room.vsAi = true;
    // Ступень T2: сложность бота хранится в комнате; без явного выбора — 'easy'
    // (прежнее поведение для старых тестов и клиентов).
    room.difficulty = ai.normalizeDifficulty(options && options.difficulty);
    room.started = true;
    room.state = createStateForRoom(room);
    return { room, playerId, waiting: false, reconnected: false };
  }

  if (room.players.length === 2) {
    room.started = true;
    // Начальное состояние создаётся ДО того, как server.js отправит game_start.
    // Ступень G4: createStateForRoom проставляет реальные socket.id (p1 — первый
    // вошедший, p2 — второй) и выбранные в лобби цвета знамён.
    room.state = createStateForRoom(room);
    return { room, playerId, waiting: false, reconnected: false };
  }

  return { room, playerId, waiting: true, reconnected: false };
}

/**
 * Выход игрока (отключение сокета).
 * Незапущенная комната освобождается, чтобы в неё можно было зайти заново.
 * Запущенная комната живёт до выхода всех игроков.
 *
 * ВНИМАНИЕ: на ступени A этот способ удаления слота не используется —
 * server.js вызывает markDisconnected (игрок и комната сохраняются для
 * переподключения). Функция оставлена для совместимости/ручных сценариев.
 *
 * @param {string} socketId
 * @returns {object | null} комната, из которой вышел игрок
 */
function leaveRoom(socketId) {
  for (const [roomId, room] of rooms) {
    const index = room.players.findIndex((p) => p.socketId === socketId);
    if (index === -1) continue;

    room.players.splice(index, 1);

    if (!room.started) {
      if (room.players.length === 0) {
        rooms.delete(roomId);
      }
    } else if (room.players.length === 0) {
      rooms.delete(roomId);
    }

    return room;
  }
  return null;
}

/**
 * Пометка игрока отключённым (ступень A). Игрок и комната НЕ удаляются —
 * это позволяет вернуться по sessionId. Удаление «осиротевшей» комнаты
 * после грейс-периода (60 c) планирует server.js (scheduleReap).
 *
 * @param {string} socketId
 * @returns {{ room: object, player: object, bothDisconnected: boolean } | null}
 */
function markDisconnected(socketId) {
  for (const [, room] of rooms) {
    const player = room.players.find((p) => p.socketId === socketId);
    if (!player) continue;
    player.connected = false;
    // Ступень I3: бот (isAi) не считается живым игроком — иначе комната «Против ИИ»
    // никогда не стала бы осиротевшей после ухода человека.
    const humans = room.players.filter((p) => !p.isAi);
    const bothDisconnected = humans.length > 0 && humans.every((p) => p.connected === false);
    return { room, player, bothDisconnected };
  }
  return null;
}

/** Список комнат (roomId, количество игроков, запущена ли). */
function listRooms() {
  return Array.from(rooms.values()).map((room) => ({
    roomId: room.roomId,
    players: room.players.length,
    started: room.started,
  }));
}

/**
 * Ступень N2: список идущих (ещё не завершённых) партий для лобби наблюдателя.
 * В список попадают только запущенные комнаты с состоянием и фазой не gameOver:
 * завершённую партию смотреть нечего, а ожидающая второго игрока — ещё не партия.
 * Цвета знамён берутся из state (истина партии), фолбэк — цвета комнаты.
 *
 * @returns {Array<{ roomId: string, vsAi: boolean, colors: { p1: string | null, p2: string | null }, turnNumber: number, phase: string, difficulty?: 'easy' | 'normal' | 'hard' }>}
 */
function listLiveRooms() {
  const out = [];
  for (const [, room] of rooms) {
    if (!room || !room.started || !room.state) continue;
    if (room.state.phase === 'gameOver') continue;
    const fallback = roomColors(room);
    const colors = { p1: fallback.p1, p2: fallback.p2 };
    if (Array.isArray(room.state.players)) {
      for (const id of ['p1', 'p2']) {
        const statePlayer = room.state.players.find((p) => p && p.id === id);
        if (statePlayer && isPlayerColor(statePlayer.color)) colors[id] = statePlayer.color;
      }
    }
    const entry = {
      roomId: room.roomId,
      vsAi: room.vsAi === true,
      colors,
      turnNumber: Number.isInteger(room.state.turnNumber) ? room.state.turnNumber : 1,
      phase: typeof room.state.phase === 'string' ? room.state.phase : 'adventure',
    };
    // Ступень T2: сложность бота — только у AI-комнат (PvP-элементы списка прежние).
    if (room.vsAi === true) entry.difficulty = ai.normalizeDifficulty(room.difficulty);
    out.push(entry);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Ступень N2: наблюдатели комнаты (без слота игрока)
// ---------------------------------------------------------------------------

// Список сокетов-зрителей хранится в ленивом Set room.spectators: обычные комнаты
// (без зрителей) не меняются, а зрители не попадают в room.players и не влияют на
// room_full, markDisconnected/reap и animationLock.waitingFor.
function addSpectator(roomId, socketId) {
  const room = rooms.get(roomId);
  if (!room || typeof socketId !== 'string' || socketId === '') return false;
  if (!room.spectators) room.spectators = new Set();
  room.spectators.add(socketId);
  return true;
}

// Убрать сокет из зрителей (возврат в лобби или disconnect). Комната не удаляется.
function removeSpectator(socketId) {
  if (typeof socketId !== 'string' || socketId === '') return null;
  for (const [, room] of rooms) {
    if (!room.spectators || !room.spectators.has(socketId)) continue;
    room.spectators.delete(socketId);
    return room.roomId;
  }
  return null;
}

function isSpectator(roomId, socketId) {
  const room = rooms.get(roomId);
  if (!room || !room.spectators) return false;
  return room.spectators.has(socketId);
}

/** Удаление комнаты (ступень A: устаревание после грейс-периода). */
function deleteRoom(roomId) {
  return rooms.delete(roomId);
}

function getRoom(roomId) {
  return rooms.get(roomId) || null;
}

/**
 * Ступень B: сериализуемое представление всех комнат для снапшота.
 * Runtime-поля (socketId, connected, animationLock, reapTimer) в снапшот не идут:
 * после рестарта сокетов ещё нет, их пересоздаст server.js при подключении.
 *
 * @returns {Array<{ roomId: string, started: boolean, state: object | null, players: Array<{ id: string, sessionId: string | null }> }>}
 */
function exportRooms() {
  const out = [];
  for (const [, room] of rooms) {
    let stateCopy = null;
    if (room.state) {
      // Копия верхнего уровня без socketId у игроков: сокет — не персистентное поле.
      stateCopy = {
        ...room.state,
        players: Array.isArray(room.state.players)
          ? room.state.players.map((p) => {
              const { socketId, ...rest } = p;
              return rest;
            })
          : room.state.players,
      };
    }
    const entry = {
      roomId: room.roomId,
      started: Boolean(room.started),
      state: stateCopy,
      players: room.players.map((p) => {
        const member = { id: p.id, sessionId: p.sessionId, color: effectiveRoomColor(p) };
        // Ступень I3: поле isAi пишется только для бота — PvP-снапшот не меняется.
        if (p.isAi === true) member.isAi = true;
        return member;
      }),
    };
    if (room.vsAi === true) entry.vsAi = true;
    // Ступень T2: сложность бота пишется только для AI-комнат (PvP-снапшот прежний).
    if (room.vsAi === true) entry.difficulty = ai.normalizeDifficulty(room.difficulty);
    if (room.rulesVersion === 1) entry.rulesVersion = 1;
    // Ступень P1: флаг случайной карты и её seed пишутся только для таких комнат.
    if (room.randomMap === true) {
      entry.randomMap = true;
      if (Number.isInteger(room.mapSeed)) entry.mapSeed = room.mapSeed;
    }
    out.push(entry);
  }
  return out;
}

/**
 * Ступень B: восстановление комнат из снапшота.
 * Восстановленные игроки считаются отключёнными (connected: false, socketId: null);
 * animationLock и reapTimer сбрасываются — их пересоздаёт server.js.
 * Невалидные записи пропускаются.
 *
 * @param {Array} list
 * @returns {{ restored: number, skipped: number }}
 */
function importRooms(list) {
  let restored = 0;
  let skipped = 0;
  if (!Array.isArray(list)) return { restored, skipped };

  for (const item of list) {
    if (!item || typeof item !== 'object') {
      skipped += 1;
      continue;
    }
    const roomId = typeof item.roomId === 'string' ? item.roomId.trim() : '';
    if (!roomId) {
      skipped += 1;
      continue;
    }

    const playersIn = Array.isArray(item.players) ? item.players : null;
    if (!playersIn || playersIn.length === 0 || playersIn.length > 2) {
      skipped += 1;
      continue;
    }

    const players = [];
    let bad = false;
    for (const p of playersIn) {
      if (!p || typeof p !== 'object') {
        bad = true;
        break;
      }
      const id = p.id === 'p1' || p.id === 'p2' ? p.id : null;
      // Ступень I3: бот (isAi) хранится без sessionId — это не сессия игрока.
      const isAi = p.isAi === true;
      const sessionId =
        typeof p.sessionId === 'string' && p.sessionId !== '' ? p.sessionId : null;
      if (!id || (!sessionId && !isAi)) {
        bad = true;
        break;
      }
      if (players.some((x) => x.id === id || (sessionId && x.sessionId === sessionId))) {
        bad = true;
        break;
      }
      // Ступень G4: цвет знамени из снапшота (старые снапшоты — дефолт по id).
      const color = isPlayerColor(p.color) ? p.color : defaultColorFor(id);
      const member = { id, socketId: null, sessionId, connected: isAi === true, color };
      if (isAi) member.isAi = true;
      players.push(member);
    }
    if (bad) {
      skipped += 1;
      continue;
    }

    const state = item.state && typeof item.state === 'object' ? item.state : null;
    const started = Boolean(item.started);
    if (started && !state) {
      skipped += 1;
      continue;
    }

    // Сокетов после рестарта нет: согласуем state.players[].socketId = null,
    // иначе server.js мог бы найти «игрока» по случайно совпавшему id.
    if (state && Array.isArray(state.players)) {
      for (const sp of state.players) {
        if (!sp || typeof sp !== 'object') continue;
        sp.socketId = null;
        // Ступень G4: цвет из состояния партии важнее значения из лобби
        const member = players.find((p) => p.id === sp.id);
        if (member && isPlayerColor(sp.color)) member.color = sp.color;
      }
    }

    const restoredRoom = {
      roomId,
      players,
      started,
      state: started ? state : null,
      animationLock: null,
      reapTimer: null,
    };
    // Ступень I3: признак AI-комнаты восстанавливается (по флагу или по участнику-боту).
    if (item.vsAi === true || players.some((p) => p.isAi === true)) restoredRoom.vsAi = true;
    // Ступень T2: сложность бота восстанавливается только у AI-комнаты
    // (старые снапшоты без поля получают 'easy' — прежнее поведение).
    if (restoredRoom.vsAi === true) restoredRoom.difficulty = ai.normalizeDifficulty(item.difficulty);
    if (item.rulesVersion === 1) restoredRoom.rulesVersion = 1;
    // Ступень P1: комната со случайной картой восстанавливает флаг и seed.
    if (item.randomMap === true) {
      restoredRoom.randomMap = true;
      restoredRoom.mapSeed = Number.isInteger(item.mapSeed) ? item.mapSeed : drawMapSeed();
    }
    rooms.set(roomId, restoredRoom);
    restored += 1;
  }

  return { restored, skipped };
}

// ---------------------------------------------------------------------------
// Ступень G4: цвета знамён в лобби и «Новая игра» (рестарт партии)
// ---------------------------------------------------------------------------

function isPlayerColor(color) {
  return typeof color === 'string' && engine.PLAYER_COLORS.includes(color);
}

// Дефолтный цвет игрока (как в engine.createInitialState): p1 — blue, p2 — red.
function defaultColorFor(playerId) {
  return engine.DEFAULT_PLAYER_COLORS[playerId] || null;
}

// Цвет участника комнаты: выбранный (валидный) или дефолт по id.
function effectiveRoomColor(member) {
  if (!member) return null;
  return isPlayerColor(member.color) ? member.color : defaultColorFor(member.id);
}

// Цвета тех, кто уже в комнате: { p1: 'blue'|null, p2: 'red'|null } (null — игрок ещё не вошёл).
function roomColors(room) {
  const out = { p1: null, p2: null };
  if (!room || !Array.isArray(room.players)) return out;
  for (const member of room.players) {
    if (!member || (member.id !== 'p1' && member.id !== 'p2')) continue;
    out[member.id] = effectiveRoomColor(member);
  }
  return out;
}

// Начальное состояние партии комнаты: socket.id участников и их цвета знамён.
function createStateForRoom(room) {
  // Ступень P1: случайная карта комнаты строится по её seed, иначе — стандартная.
  const state =
    room.randomMap === true && Number.isInteger(room.mapSeed)
      ? engine.createInitialState(room.roomId, { mapSeed: room.mapSeed })
      : engine.createInitialState(room.roomId);
  for (const statePlayer of state.players) {
    const member = room.players.find((p) => p.id === statePlayer.id);
    if (!member) continue;
    statePlayer.socketId = member.socketId;
    const color = effectiveRoomColor(member);
    if (color) statePlayer.color = color;
  }
  return state;
}

// Ступень G4: выбор цвета знамени в лобби.
// Цвет хранится в комнате и попадает в state при старте партии / «Новой игре».
// Порядок проверок: no_room -> not_in_room -> bad_action (не из палитры) -> color_taken.
function chooseColor(roomId, playerId, color) {
  const room = rooms.get(roomId);
  if (!room) return { error: 'no_room' };
  if (!isPlayerColor(color)) return { error: 'bad_action' };
  const me = room.players.find((p) => p.id === playerId);
  if (!me) return { error: 'not_in_room' };
  const opponent = room.players.find((p) => p.id !== playerId);
  if (opponent && effectiveRoomColor(opponent) === color) return { error: 'color_taken' };
  me.color = color;
  return { colors: roomColors(room), playerId };
}

// Ступень G4: «Новая игра» — сброс партии без перезапуска сервера.
// Разрешено только на экране победы/поражения (phase === 'gameOver'); цвета, состав
// комнаты и сложность бота сохраняются, socket.id переподключаются к новому state.
function restartRoom(roomId) {
  const room = rooms.get(roomId);
  if (!room) return { error: 'no_room' };
  if (!room.started || !room.state) return { error: 'no_game' };
  if (room.state.phase !== 'gameOver') return { error: 'wrong_phase' };
  if (room.animationLock && room.animationLock.timer) clearTimeout(room.animationLock.timer);
  room.animationLock = null;
  // Ступень P1: в комнате со случайной картой «Реванш» строит новую карту (новый seed).
  if (room.randomMap === true) room.mapSeed = drawMapSeed();
  // Ступень T2: «Реванш» сохраняет выбранную сложность бота (с нормализацией).
  if (room.vsAi === true) room.difficulty = ai.normalizeDifficulty(room.difficulty);
  room.state = createStateForRoom(room);
  return { state: room.state };
}

// Ступень T2: сложность бота комнаты — всё незнакомое и отсутствие поля → 'easy'.
function roomDifficulty(room) {
  return ai.normalizeDifficulty(room && room.difficulty);
}

module.exports = {
  joinRoom,
  leaveRoom,
  markDisconnected,
  deleteRoom,
  listRooms,
  // Ступень N2: идущие партии и наблюдатели
  listLiveRooms,
  addSpectator,
  removeSpectator,
  isSpectator,
  getRoom,
  exportRooms,
  importRooms,
  roomColors,
  chooseColor,
  restartRoom,
  // Ступень T2: сложность бота AI-комнаты
  roomDifficulty,
};
