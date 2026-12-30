// Точка входа: Express раздаёт /public, Socket.IO обрабатывает события.
// Вся игровая логика живёт в engine.js / battle.js; здесь только транспорт и делегирование.

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const rooms = require('./rooms');
const persistence = require('./persistence');
const engine = require('./engine');
const battleLogic = require('./battle');
const aiTurn = require('./ai_turn');
const stats = require('./stats');
// Ступень V1: профили полководцев, 8 достижений и Доска почёта (Топ-10).
const profiles = require('./profiles');

const PORT = process.env.PORT || 3000;
const ANIMATION_TIMEOUT_MS = 3000; // страховочный таймаут снятия animationLock
// Ступень I3: сколько шагов бота прокручиваем за один вызов runBot (защита от зацикливания).
const MAX_AI_CHAIN = 8;
// ступень A: сколько ждём возврата, прежде чем удалить комнату.
// Ступень B: значение можно переопределить через env GRACE_MS (удобно для тестов).
const GRACE_MS = Number(process.env.GRACE_MS) > 0 ? Number(process.env.GRACE_MS) : 60000;

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Лёгкий health-check для хостинга и мониторинга.
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

// Ступень K1: лёгкий снимок статистики партий для лобби и мониторинга.
app.get('/api/stats', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.status(200).json(statsPayload());
});

// Снимок статистики: счётчики из stats.js + число комнат в памяти прямо сейчас.
// Ступень N2: liveRooms — список идущих партий для лобби наблюдателя (старые поля не меняются).
function statsPayload() {
  return {
    ...stats.getStats(),
    activeRooms: rooms.listRooms().length,
    liveRooms: rooms.listLiveRooms(),
  };
}

// Ступень V1: связка сокет → профиль и комната → профиль игрока. Живёт только в
// транспорте (server.js): rooms.js и снапшот комнат не меняются, в файл ничего не пишется.
const socketProfiles = new Map(); // socketId -> profileId
const socketBindings = new Map(); // socketId -> { roomId, playerId }
const roomProfiles = new Map(); // roomId -> { p1?: profileId, p2?: profileId }

// Снимок профиля для события profile_update: сам профиль, Топ-10 и только что открытые.
function profileUpdatePayload(profile, newlyUnlocked) {
  return {
    profile,
    leaderboard: profiles.getLeaderboard(profiles.LEADERBOARD_SIZE),
    newlyUnlocked: Array.isArray(newlyUnlocked) ? newlyUnlocked.slice() : [],
  };
}

// Профиль игрока комнаты: из явной привязки join_room/profile_sync, иначе по сокету игрока.
function profileIdForRoomPlayer(room, playerId) {
  if (!room || typeof playerId !== 'string' || playerId === '') return null;
  const bound = roomProfiles.get(room.roomId);
  if (bound && typeof bound[playerId] === 'string' && bound[playerId] !== '') return bound[playerId];
  const member = Array.isArray(room.players) ? room.players.find((p) => p.id === playerId) : null;
  const socketId = member && member.socketId ? member.socketId : null;
  if (socketId && socketProfiles.has(socketId)) return socketProfiles.get(socketId) || null;
  return null;
}

function bindRoomProfile(roomId, playerId, profileId) {
  if (!roomId || !playerId || !profileId) return;
  const current = roomProfiles.get(roomId) || {};
  current[playerId] = profileId;
  roomProfiles.set(roomId, current);
}

// Сокет игрока комнаты (чтобы отправить profile_update именно победителю).
function socketIdForRoomPlayer(room, playerId) {
  if (!room || !Array.isArray(room.players)) return null;
  const member = room.players.find((p) => p.id === playerId);
  return member && member.socketId ? member.socketId : null;
}

// Отправить profile_update владельцу профиля (если его сокет ещё в сети).
function emitProfileUpdate(room, playerId, result) {
  if (!result || !result.profile) return false;
  const socketId = socketIdForRoomPlayer(room, playerId);
  if (!socketId) return false;
  io.to(socketId).emit('profile_update', profileUpdatePayload(result.profile, result.newlyUnlocked));
  return true;
}

// Ступень V1: победа в партии обновляет профиль победителя-игрока (p1/p2) и открывает
// достижения по итогам партии: first_blood, veteran_slayer, relic_hunter, archmage,
// explorer, arena_champion, crown_legend. Победа монстра (winnerId: 'neutral') и бот p2
// профилей не имеют — ничего не происходит.
function recordProfileWin(room) {
  if (!room || !room.state) return false;
  const winnerId = room.state.winnerId;
  if (winnerId !== 'p1' && winnerId !== 'p2') return false;
  const profileId = profileIdForRoomPlayer(room, winnerId);
  if (!profileId) return false;
  const winner = Array.isArray(room.state.players)
    ? room.state.players.find((p) => p.id === winnerId)
    : null;
  const hero = winner && winner.hero ? winner.hero : null;
  const artifacts = hero && Array.isArray(hero.artifacts) ? hero.artifacts.length : 0;
  const result = profiles.recordWin(profileId, {
    vsAi: room.vsAi === true,
    difficulty: room.difficulty,
    randomMap: room.randomMap === true,
    artifacts,
    hasMageGuild: winner ? winner.hasMageGuild === true : false,
  });
  if (!result) return false;
  const sent = emitProfileUpdate(room, winnerId, result);
  console.log(
    `[profiles] win room=${room.roomId} player=${winnerId} profile=${profileId} ` +
      `wins=${result.profile.winsTotal} unlocked=${result.newlyUnlocked.join(',') || '-'} sent=${sent}`
  );
  return true;
}

// Ступень V1: бой, выигранный без единой потери существ («Безупречный тактик»).
// Считается по снимку финального удара (finalBattle) — и в PvP, и в бою с монстром.
function recordFlawlessBattle(room, finalBattle) {
  if (!room || !finalBattle) return false;
  const winnerId = profiles.isFlawlessBattle(finalBattle);
  if (!winnerId) return false;
  const profileId = profileIdForRoomPlayer(room, winnerId);
  if (!profileId) return false;
  const result = profiles.recordFlawless(profileId);
  if (!result) return false;
  const sent = emitProfileUpdate(room, winnerId, result);
  console.log(
    `[profiles] flawless room=${room.roomId} player=${winnerId} profile=${profileId} ` +
      `flawless=${result.profile.flawlessWins} unlocked=${result.newlyUnlocked.join(',') || '-'} sent=${sent}`
  );
  return true;
}

// Ступень K1: завершённая партия учитывается ровно один раз (room.statsRecorded).
// После записи в data/stats.json всем подключённым уходит stats_update.
function recordGameOver(room) {
  if (!room || !room.state || room.state.phase !== 'gameOver') return false;
  if (room.statsRecorded) return false;
  room.statsRecorded = true;
  const vsAi = room.vsAi === true;
  const human = vsAi ? room.players.find((p) => !p.isAi) : null;
  // Ступень N1: цвет знамени победителя и число ходов партии (engine.turnNumber).
  const winner = room.state.players.find((p) => p.id === room.state.winnerId) || null;
  stats.recordGame({
    vsAi,
    winnerId: room.state.winnerId,
    humanId: human ? human.id : undefined,
    winnerColor: winner ? winner.color : undefined,
    turns: Number.isInteger(room.state.turnNumber) ? room.state.turnNumber : 0,
  });
  io.emit('stats_update', statsPayload());
  // Ступень V1: профиль победителя-игрока и его достижения (profile_update — только ему).
  recordProfileWin(room);
  return true;
}

// Тихий фильтр битых URI интернет-сканеров (/%E0%A4%A, /%zz, /%): express.static
// работает с fallthrough и превращает ошибку 400 из send в обычную 404-страницу,
// поэтому некорректный процентный путь отсекаем до статики — молча отвечаем 400.
app.use((req, res, next) => {
  try {
    decodeURIComponent(req.path);
  } catch (err) {
    res.status(400).end();
    return;
  }
  next();
});

// Статика: /public
app.use(express.static(path.join(__dirname, '..', 'public')));

// Тихий фильтр битых HTTP-запросов интернет-сканеров: некорректный URI
// (например, /%E0%A4%A или /%zz) и неподдерживаемая кодировка не должны печатать
// стектрейс в консоль сервера — молча отвечаем 400. Остальные ошибки идут дальше.
app.use((err, req, res, next) => {
  const brokenUri =
    err instanceof URIError ||
    (err && (err.status === 400 || err.statusCode === 400 || err.code === 'ECHARSET'));
  if (brokenUri) {
    res.status(400).end();
    return;
  }
  next(err);
});

// Блокировка на анимацию после state_update / battle_update.
// Пока animationLock не null, action и battle_action отклоняются с animation_in_progress.
function startAnimationLock(roomId, actionId) {
  const room = rooms.getRoom(roomId);
  if (!room) return;

  if (room.animationLock) {
    clearTimeout(room.animationLock.timer);
  }

  room.animationLock = {
    actionId,
    // Ступень I3: бот (isAi) и сокеты без id (socketId: null) не подтверждают анимацию —
    // иначе lock в комнате «Против ИИ» ждал бы таймаут 3000 мс на каждом шаге бота.
    waitingFor: new Set(
      room.players.filter((p) => !p.isAi && p.socketId).map((p) => p.socketId)
    ),
    timer: setTimeout(() => {
      const r = rooms.getRoom(roomId);
      if (r && r.animationLock && r.animationLock.actionId === actionId) {
        const left = r.animationLock.waitingFor.size;
        r.animationLock = null;
        console.log(`[animation] timeout room=${roomId} actionId=${actionId} left=${left} (lock cleared)`);
        // Ступень I3: страховочный таймаут — если ход за ботом, он его отыграет.
        runBot(roomId);
      }
    }, ANIMATION_TIMEOUT_MS),
  };

  console.log(
    `[animation] start room=${roomId} actionId=${actionId} waiting=${room.animationLock.waitingFor.size}`
  );
}

// Подтверждение animation_complete от одного игрока.
// Когда подтвердили все ожидаемые сокеты — снимаем таймер и блокировку.
function tryFinishAnimation(room, socketId) {
  if (!room.animationLock) return;

  const { actionId, waitingFor, timer } = room.animationLock;
  const wasWaiting = waitingFor.delete(socketId);
  if (!wasWaiting) return;

  console.log(
    `[animation] animation_complete room=${room.roomId} socket=${socketId} actionId=${actionId} left=${waitingFor.size}`
  );

  if (waitingFor.size === 0) {
    clearTimeout(timer);
    room.animationLock = null;
    // Ступень I3: анимация у живого игрока закончилась — если ход за ботом, он ходит.
    runBot(room.roomId);
  }
}

// Ступень A: снять отложенное удаление комнаты (игрок вернулся).
function cancelReap(room) {
  if (room && room.reapTimer) {
    clearTimeout(room.reapTimer);
    room.reapTimer = null;
  }
}

// Ступень A: удалить комнату, если оба игрока так и не вернулись за GRACE_MS.
function scheduleReap(roomId) {
  const room = rooms.getRoom(roomId);
  if (!room) return;
  cancelReap(room);
  room.reapTimer = setTimeout(() => {
    const r = rooms.getRoom(roomId);
    if (!r) return;
    // Ступень I3: бот (isAi) не мешает комнате стать осиротевшей после ухода человека.
    if (r.players.every((p) => p.isAi === true || !p.connected)) {
      rooms.deleteRoom(roomId);
      // Ступень B: удаление комнаты фиксируем в снапшоте сразу
      persistence.markDirty();
      persistence.flushNow();
      console.log(`[room] reaped room=${roomId} after grace ${GRACE_MS}ms`);
    } else {
      r.reapTimer = null;
    }
  }, GRACE_MS);
  console.log(`[room] reap scheduled room=${roomId} in ${GRACE_MS}ms`);
}

// Ступень A: вернувшийся клиент получает state_sync (рендер без анимации и без ack),
// поэтому старый сокет убирается из ожидающих animationLock — иначе блокировка
// висела бы до серверного таймаута.
function releaseAnimationLockSocket(room, oldSocketId) {
  if (!room || !room.animationLock || !oldSocketId) return;
  const lock = room.animationLock;
  if (!lock.waitingFor.delete(oldSocketId)) return;
  console.log(
    `[animation] release on reconnect socket=${oldSocketId} actionId=${lock.actionId} left=${lock.waitingFor.size}`
  );
  if (lock.waitingFor.size === 0) {
    clearTimeout(lock.timer);
    room.animationLock = null;
    console.log(`[animation] lock cleared on reconnect actionId=${lock.actionId}`);
    // Ступень I3: если ход за ботом и человек вернулся — бот доигрывает.
    runBot(room.roomId);
  }
}

// ---------------------------------------------------------------------------
// Ступень I3: автоход бота p2 в комнате «Против ИИ»
// ---------------------------------------------------------------------------

// Рассылка события бота. Формат payload'ов совпадает с событиями живых игроков
// (клиент анимирует их теми же обработчиками); у state_update добавляется
// опциональное поле botActions — список действий бота за ход (для лога клиента).
function emitBotEvent(room, event) {
  const roomId = room.roomId;
  if (event.type === 'game_over') {
    io.to(roomId).emit('game_over', {
      winnerId: event.winnerId,
      state: event.state,
      finalBattle: event.finalBattle,
    });
    recordGameOver(room);
    return;
  }

  if (event.type === 'battle_update') {
    io.to(roomId).emit('battle_update', {
      battle: event.battle,
      actionId: event.actionId,
      actions: event.actions,
    });
    return;
  }

  const payload = {
    state: event.state,
    actionId: event.actionId,
    lastAction: event.lastAction,
    botActions: event.botActions,
  };
  if (event.finalBattle) payload.finalBattle = event.finalBattle;
  io.to(roomId).emit('state_update', payload);
  // Ступень V1: победа в бою без потерь («Безупречный тактик») — по снимку финального удара.
  if (event.finalBattle) recordFlawlessBattle(room, event.finalBattle);
}

// Один шаг бота: спрашивает у чистого ai_turn.advanceBotTurn, что бот делает сейчас,
// применяет события к room.state и рассылает их игроку. После state_update / battle_update
// ставит animationLock и ждёт animation_complete живого игрока (или таймаута 3000 мс) —
// тогда runBot вызывается снова (см. tryFinishAnimation / таймаут lock / реконнект).
// Если ход человека, бой идёт на ходу его юнитов, партия окончена или человек офлайн —
// бот ничего не делает.
// M1: профиль боя комнаты. Старые клиенты/комнаты без rulesVersion остаются на base.
function battleOptionsFor(room) {
  return { battleRules: room && room.rulesVersion === 1 ? 'm1' : 'base' };
}

// Ступень T2: опции шага бота — профиль боя комнаты и выбранная сложность ИИ.
function botOptionsFor(room) {
  return { ...battleOptionsFor(room), difficulty: room && room.difficulty };
}

// M1: флаги Удачи/Боевого духа — только серверный вывод. Клиентские значения отбрасываются
// ещё до применения действия, в том числе в base-комнатах (там проки не существуют).
function cleanBattleAction(action) {
  if (!action || typeof action !== 'object') return action;
  const hasLuck = Object.prototype.hasOwnProperty.call(action, 'luck');
  const hasMorale = Object.prototype.hasOwnProperty.call(action, 'morale');
  if (!hasLuck && !hasMorale) return action;
  const clean = { ...action };
  delete clean.luck;
  delete clean.morale;
  return clean;
}

function runBot(roomId) {
  const room = rooms.getRoom(roomId);
  if (!room || room.vsAi !== true || !room.state) return;
  if (room.animationLock) return;

  const human = room.players.find((p) => !p.isAi);
  if (!human || !human.connected) return; // человек офлайн — бот ждёт возврата

  for (let step = 0; step < MAX_AI_CHAIN; step++) {
    // base-комнаты без сложности идут прежним путём (без опций); m1-комнаты и комнаты
    // со сложностью ИИ передают профиль боя и difficulty явно.
    const res =
      room.rulesVersion === 1 || room.difficulty !== undefined
        ? aiTurn.advanceBotTurn(room.state, undefined, botOptionsFor(room))
        : aiTurn.advanceBotTurn(room.state);
    if (!res.ok) {
      console.log(`[ai] stop room=${roomId} reason=${res.reason}`);
      return;
    }
    if (!res.events || res.events.length === 0) return; // ход человека или gameOver

    for (const event of res.events) {
      if (event.type === 'battle_update') {
        room.state.battle = event.battle;
      } else {
        room.state = event.state;
      }
      emitBotEvent(room, event);
    }
    persistence.markDirty();

    const last = res.events[res.events.length - 1];
    console.log(
      `[ai] room=${roomId} event=${last.type} actionId=${last.actionId} actions=${(last.botActions || last.actions || []).length}`
    );
    if (last.type === 'game_over') return; // анимаций и lock нет — как у живых игроков
    startAnimationLock(roomId, last.actionId);
    return;
  }

  console.log(`[ai] stop room=${roomId} reason=chain_limit`);
}

io.on('connection', (socket) => {
  console.log(`[socket] connected: ${socket.id}`);
  // Ступень K1: лобби сразу получает актуальную статистику (включая activeRooms).
  socket.emit('stats_update', statsPayload());

  // Клиент → Сервер: profile_sync { profileId, name? } (ступень V1).
  // Создаёт/обновляет мраморный профиль полководца в server/profiles.js и отвечает
  // profile_update { profile, leaderboard, newlyUnlocked } (при синхронизации список пуст).
  socket.on('profile_sync', (payload) => {
    const profileId = payload ? payload.profileId : undefined;
    const name = payload && typeof payload.name === 'string' ? payload.name : undefined;
    const profile = profiles.syncProfile(profileId, name);
    if (!profile) {
      console.log(`[profiles] rejected sync socket=${socket.id} reason=bad_profile_id`);
      return;
    }
    socketProfiles.set(socket.id, profile.profileId);
    const binding = socketBindings.get(socket.id);
    if (binding) bindRoomProfile(binding.roomId, binding.playerId, profile.profileId);
    socket.emit('profile_update', profileUpdatePayload(profile, []));
    console.log(
      `[profiles] sync socket=${socket.id} profile=${profile.profileId} name=${profile.name ? 'set' : 'empty'}`
    );
  });

  // Клиент → Сервер: join_room { roomId, sessionId?, vsAi?, rulesVersion?, randomMap?, difficulty? }
  // sessionId (ступень A) — идентификатор сессии клиента (sessionStorage).
  // Если он уже привязан к игроку комнаты — это переподключение (reconnected: true).
  // vsAi (ступень I3) — true: новая комната сразу стартует с ботом p2 (режим «Против ИИ»).
  // randomMap (ступень P1) — true: случайная симметричная карта 24×18 (seed создаёт rooms.js).
  // difficulty (ступень T2) — сложность бота AI-комнаты: easy | normal | hard.
  socket.on('join_room', (payload) => {
    const roomId =
      payload && typeof payload.roomId === 'string' ? payload.roomId.trim() : '';
    const sessionId =
      payload && typeof payload.sessionId === 'string' ? payload.sessionId : undefined;
    const vsAi = Boolean(payload && payload.vsAi === true);
    const rulesVersion = payload && payload.rulesVersion === 1 ? 1 : 0;
    const randomMap = Boolean(payload && payload.randomMap === true);
    // Ступень T2: сложность ИИ из лобби (PvP-клиенты поле не шлют — значение undefined).
    const difficulty = payload ? payload.difficulty : undefined;

    if (!roomId) {
      console.log(`[lobby] rejected join room= socket=${socket.id} reason=roomId is required`);
      socket.emit('action_rejected', { reason: 'roomId is required' });
      return;
    }

    // Ступень N2: вход наблюдателем — без слота игрока и без места в комнате.
    // Сокет попадает в Socket.IO-комнату (получает state_update/battle_update),
    // но не в room.players: room_full, markDisconnected/reap и animationLock его не видят.
    // Без spectate поведение прежнее: в идущую комнату по-прежнему room_already_started.
    if (payload && payload.spectate === true) {
      const watched = rooms.getRoom(roomId);
      if (!watched) {
        console.log(`[spectate] rejected room=${roomId} socket=${socket.id} reason=no_room`);
        socket.emit('action_rejected', { reason: 'no_room' });
        return;
      }
      if (!watched.started || !watched.state) {
        console.log(`[spectate] rejected room=${roomId} socket=${socket.id} reason=no_game`);
        socket.emit('action_rejected', { reason: 'no_game' });
        return;
      }
      socket.join(roomId);
      rooms.addSpectator(roomId, socket.id);
      socket.emit('room_joined', {
        role: 'spectator',
        roomId,
        waiting: false,
        reconnected: false,
      });
      socket.emit('state_sync', { state: watched.state });
      console.log(`[spectate] joined room=${roomId} socket=${socket.id}`);
      return;
    }

    // Старый socketId игрока (нужен для замены в animationLock при переподключении)
    let previousSocketId = null;
    if (sessionId) {
      const existingRoom = rooms.getRoom(roomId);
      if (existingRoom) {
        const existingPlayer = existingRoom.players.find((p) => p.sessionId === sessionId);
        if (existingPlayer) previousSocketId = existingPlayer.socketId;
      }
    }

    // base-комнаты идут прежним путём (без rulesVersion); m1 передаёт профиль явно.
    // Ступень P1: randomMap: true — только по явному флагу клиента (отдельная ветка,
    // прежние вызовы joinRoom остались нетронутыми).
    const randomMapOptions = { vsAi, randomMap: true };
    if (rulesVersion === 1) randomMapOptions.rulesVersion = 1;
    // Ступень T2: отдельная ветка с выбранной в лобби сложностью ИИ (только AI-комнаты;
    // прежние вызовы ниже сохранены дословно для старых клиентов и тестов).
    const difficultyOptions = { vsAi, difficulty };
    if (rulesVersion === 1) difficultyOptions.rulesVersion = 1;
    if (randomMap) difficultyOptions.randomMap = true;
    const result =
      difficulty !== undefined
        ? rooms.joinRoom(roomId, socket.id, sessionId, difficultyOptions)
        : randomMap
          ? rooms.joinRoom(roomId, socket.id, sessionId, randomMapOptions)
          : rulesVersion === 1
            ? rooms.joinRoom(roomId, socket.id, sessionId, { vsAi, rulesVersion: 1 })
            : rooms.joinRoom(roomId, socket.id, sessionId, { vsAi });
    if (result.error) {
      console.log(`[lobby] rejected join room=${roomId} socket=${socket.id} reason=${result.error}`);
      socket.emit('action_rejected', { reason: result.error });
      return;
    }

    const { room, playerId, waiting, reconnected } = result;
    if (room.animationLock === undefined) room.animationLock = null;
    cancelReap(room);
    socket.join(roomId);
    // Ступень V1: кто из игроков комнаты какой профиль ведёт (profile_update победителю).
    socketBindings.set(socket.id, { roomId: room.roomId, playerId });
    if (socketProfiles.has(socket.id)) {
      bindRoomProfile(room.roomId, playerId, socketProfiles.get(socket.id));
    }
    // Ступень P1: лог случайной карты (seed живёт только в комнате).
    if (!reconnected && room.randomMap === true) {
      console.log(`[lobby] random map room=${roomId} seed=${room.mapSeed}`);
    }
    // Ступень T2: лог выбранной сложности бота (только AI-комнаты).
    if (!reconnected && room.vsAi === true) {
      console.log(`[lobby] ai difficulty room=${roomId} difficulty=${rooms.roomDifficulty(room)}`);
    }
    // Ступень B: новый слот или новая партия меняют снапшот (reconnect — нет)
    if (!reconnected) persistence.markDirty();

    // Сервер → Клиент: room_joined { playerId, roomId, waiting, reconnected, vsAi?, difficulty? }
    // vsAi и difficulty добавляются только в комнате «Против ИИ» (PvP-payload не меняется).
    socket.emit('room_joined', {
      playerId,
      roomId,
      waiting,
      reconnected: Boolean(reconnected),
      ...(room.vsAi === true ? { vsAi: true } : {}),
      ...(room.vsAi === true ? { difficulty: rooms.roomDifficulty(room) } : {}),
    });

    // Ступень G4: цвета знамён комнаты (лобби подсвечивает свой и блокирует цвет соперника)
    io.to(roomId).emit('room_colors', { colors: rooms.roomColors(room) });

    if (reconnected) {
      // Если партия уже идёт — отдаём этому сокету актуальное состояние
      if (room.started && room.state) {
        socket.emit('state_sync', { state: room.state });
      }
      // Возврат в существующий слот: снимаем ожидание анимации со старого сокета
      // (если lock при этом снялся и ход за ботом — бот доиграет уже после state_sync)
      releaseAnimationLockSocket(room, previousSocketId);
      // Ступень I3: если в AI-комнате ход бота — он доигрывает после возврата игрока.
      runBot(roomId);
      console.log(`[socket] reconnect room=${roomId} player=${playerId} socket=${socket.id}`);
      return;
    }

    // Второй игрок (или бот в режиме «Против ИИ») запускает игру: обоим уходит game_start
    if (!waiting) {
      // Ступень T2: сложность бота уходит в game_start только AI-комнате (PvP-payload прежний).
      const startPayload =
        room.vsAi === true ? { state: room.state, vsAi: true } : { state: room.state };
      if (room.vsAi === true) startPayload.difficulty = rooms.roomDifficulty(room);
      io.to(roomId).emit('game_start', startPayload);
      // Ступень I3: в AI-комнате первый ход за p1, runBot — безопасный no-op
      // (но если state когда-то начнётся с хода бота, он сразу отыграет).
      runBot(roomId);
    }
  });

  // Клиент → Сервер: action { roomId, action }
  socket.on('action', (payload) => {
    const roomId = payload && typeof payload.roomId === 'string' ? payload.roomId : '';
    const action = payload ? payload.action : undefined;

    // Единая точка отказа: клиенту — action_rejected, в лог сервера — строка о действии.
    const reject = (reason) => {
      socket.emit('action_rejected', { reason });
      const type = action && typeof action === 'object' ? action.type : undefined;
      console.log(`[action] rejected room=${roomId} socket=${socket.id} type=${type} reason=${reason}`);
    };

    // a) комната и запущенная игра
    const room = rooms.getRoom(roomId);
    if (!room || !room.state) {
      reject('no_game');
      return;
    }

    // b) игрок этого сокета
    const player = room.state.players.find((p) => p.socketId === socket.id);
    if (!player) {
      // Ступень N2: зритель в комнате есть, но слот игрока ему не принадлежит.
      reject(rooms.isSpectator(roomId, socket.id) ? 'spectator_readonly' : 'not_in_room');
      return;
    }

    // c) блокировка на анимацию предыдущего действия
    if (room.animationLock) {
      reject('animation_in_progress');
      return;
    }

    // d) правила — только в engine.applyAction
    const result = engine.applyAction(room.state, player.id, action, battleOptionsFor(room));
    if (!result.ok) {
      reject(result.reason);
      return;
    }

    // e) новое состояние
    room.state = result.state;
    persistence.markDirty(); // ступень B: фиксируем в снапшоте

    // f) рассылка всем в комнате
    // ступень D: если герой погиб прямо в начале боя (нейтрал ходил первым) — game_over без lock
    if (room.state.phase === 'gameOver') {
      io.to(roomId).emit('game_over', { winnerId: room.state.winnerId, state: room.state });
      console.log('[action] game_over room=' + roomId + ' winner=' + room.state.winnerId);
      recordGameOver(room);
    } else {
      io.to(roomId).emit('state_update', {
        state: room.state,
        actionId: room.state.actionSeq,
        lastAction: action,
      });

      // g) блокировка на анимацию до animation_complete обоих игроков или таймаута
      startAnimationLock(roomId, room.state.actionSeq);
    }

    // h) лог
    console.log(`[action] room=${roomId} player=${player.id} type=${action.type} seq=${room.state.actionSeq}`);
  });

  // Клиент → Сервер: battle_action { roomId, action }
  socket.on('battle_action', (payload) => {
    const roomId = payload && typeof payload.roomId === 'string' ? payload.roomId : '';
    const action = payload ? payload.action : undefined;
    const actionType = action && typeof action === 'object' ? action.type : undefined;

    // Единая точка отказа: клиенту — action_rejected, в лог сервера — строка о действии.
    const reject = (reason) => {
      socket.emit('action_rejected', { reason });
      console.log(`[battle] rejected room=${roomId} socket=${socket.id} type=${actionType} reason=${reason}`);
    };

    // a) комната и запущенная игра
    const room = rooms.getRoom(roomId);
    if (!room || !room.state) {
      reject('no_game');
      return;
    }

    // b) игрок этого сокета
    const player = room.state.players.find((p) => p.socketId === socket.id);
    if (!player) {
      // Ступень N2: зритель не может ни атаковать, ни колдовать.
      reject(rooms.isSpectator(roomId, socket.id) ? 'spectator_readonly' : 'not_in_room');
      return;
    }

    // c) блокировка на анимацию предыдущего действия
    if (room.animationLock) {
      reject('animation_in_progress');
      return;
    }

    // d) сейчас должна идти фаза боя
    if (room.state.phase !== 'battle' || !room.state.battle) {
      reject('wrong_phase');
      return;
    }

    // e) правила боя — только в battle.applyBattleAction
    const safeAction = cleanBattleAction(action);
    const result = battleLogic.applyBattleAction(room.state.battle, player.id, safeAction);
    if (!result.ok) {
      reject(result.reason);
      return;
    }

    let battleAfter = result.battle;
    let ended = result.ended || null;
    let neutralActions = [];
    const appliedAction = result.action || safeAction;

    // f) если бой не закончился этим действием — обязательно отыгрываем ходы нейтралов
    if (!ended) {
      const auto = battleLogic.autoPlayNeutral(battleAfter);
      if (!auto.ok) {
        // Не должно случаться (защита от зацикливания): состояние не меняем
        reject(auto.reason);
        return;
      }
      battleAfter = auto.battle;
      ended = auto.ended || null;
      neutralActions = auto.actions || [];
    }

    if (ended) {
      // Ступень E (E3): финальный удар боя. Клиент должен проиграть последнее действие
      // (выпад/выстрел/заклинание + смерть), а в новом state боя уже нет. Поэтому отдаём
      // историю финального удара опциональным полем finalBattle — old-клиенты его игнорируют:
      //   actions — действия, приведшие к исходу (действие игрока + авто-действия нейтралов);
      //   battle  — BattleState сразу после завершающего действия (снимок для diff-анимации);
      //   ended   — 'attacker_wins' | 'defender_wins'.
      const finalBattle = {
        actions: [appliedAction].concat(neutralActions),
        battle: battleAfter,
        ended,
      };

      // Ступень D: исходы боя — победа над нейтралом (возврат на карту), PvP и поражение (gameOver)
      room.state = engine.finishBattle(room.state, battleAfter, ended);

      if (room.state.phase === 'gameOver') {
        // Гибель героя: game_over с победителем и финальным состоянием (анимации и lock нет)
        io.to(roomId).emit('game_over', {
          winnerId: room.state.winnerId,
          state: room.state,
          finalBattle,
        });
        console.log('[battle] game_over room=' + roomId + ' winner=' + room.state.winnerId);
        recordGameOver(room);
      } else {
        // Победа над нейтралом: герой на тайле монстра
        io.to(roomId).emit('state_update', {
          state: room.state,
          actionId: room.state.actionSeq,
          lastAction: appliedAction,
          finalBattle,
        });
        // Это state_update: клиент отрендерит карту и пришлёт animation_complete
        startAnimationLock(roomId, room.state.actionSeq);
      }
      // Ступень V1: «Безупречный тактик» — победившая сторона не потеряла ни одного существа.
      recordFlawlessBattle(room, finalBattle);
    } else {
      // Бой продолжается
      room.state.battle = battleAfter;
      io.to(roomId).emit('battle_update', {
        battle: room.state.battle,
        actionId: room.state.actionSeq,
        // Ступень D: действие игрока + авто-действия нейтралов — для анимаций на клиенте
        actions: [appliedAction].concat(neutralActions),
      });
      startAnimationLock(roomId, room.state.actionSeq);
    }

    // f2) ступень B: любая ветка боя меняет состояние — фиксируем в снапшоте
    persistence.markDirty();

    // g) лог
    console.log(
      `[battle] room=${roomId} player=${player.id} type=${action.type} seq=${room.state.actionSeq} ended=${ended || 'no'}`
    );
  });

  // Клиент → Сервер: choose_color { roomId, color } (ступень G4: палитра лобби).
  // Цвет знамени хранится в комнате и попадает в state при старте партии / «Новой игре».
  // Если партия идёт и сейчас ход этого игрока в adventure — цвет применяется и к state
  // через обычные правила engine (действие choose_color), с state_update и animationLock.
  socket.on('choose_color', (payload) => {
    const roomId = payload && typeof payload.roomId === 'string' ? payload.roomId.trim() : '';
    const color = payload ? payload.color : undefined;

    const reject = (reason) => {
      socket.emit('action_rejected', { reason });
      console.log('[lobby] rejected color room=' + roomId + ' socket=' + socket.id + ' reason=' + reason);
    };

    const room = rooms.getRoom(roomId);
    if (!room) {
      reject('no_room');
      return;
    }
    const member = room.players.find((p) => p.socketId === socket.id);
    if (!member) {
      // Ступень N2: зрителю цвет знамени менять нечего.
      reject(rooms.isSpectator(roomId, socket.id) ? 'spectator_readonly' : 'not_in_room');
      return;
    }

    const result = rooms.chooseColor(roomId, member.id, color);
    if (result.error) {
      reject(result.error);
      return;
    }
    persistence.markDirty();

    const state = room.state;
    const statePlayer =
      state && Array.isArray(state.players) ? state.players.find((p) => p.id === member.id) : null;
    const canApply =
      Boolean(state) &&
      state.phase === 'adventure' &&
      state.currentPlayerId === member.id &&
      !room.animationLock &&
      Boolean(statePlayer) &&
      statePlayer.color !== color;

    if (canApply) {
      const applied = engine.applyAction(state, member.id, { type: 'choose_color', color });
      if (applied.ok) {
        room.state = applied.state;
        io.to(roomId).emit('state_update', {
          state: room.state,
          actionId: room.state.actionSeq,
          lastAction: { type: 'choose_color', color },
        });
        startAnimationLock(roomId, room.state.actionSeq);
        console.log(
          '[lobby] color applied room=' + roomId + ' player=' + member.id + ' color=' + color + ' seq=' + room.state.actionSeq
        );
        return;
      }
    }

    io.to(roomId).emit('room_colors', { colors: result.colors, playerId: member.id });
    console.log('[lobby] color room=' + roomId + ' player=' + member.id + ' color=' + color);
  });


  // Клиент → Сервер: restart_game { roomId } (ступень G4: «Новая игра» на экране победы).
  // Сбрасывает партию через engine.createInitialState, сохраняя состав комнаты и цвета знамён.
  socket.on('restart_game', (payload) => {
    const roomId = payload && typeof payload.roomId === 'string' ? payload.roomId.trim() : '';

    const reject = (reason) => {
      socket.emit('action_rejected', { reason });
      console.log('[lobby] rejected restart room=' + roomId + ' socket=' + socket.id + ' reason=' + reason);
    };

    const room = rooms.getRoom(roomId);
    if (!room) {
      reject('no_room');
      return;
    }
    const member = room.players.find((p) => p.socketId === socket.id);
    if (!member) {
      // Ступень N2: зритель не может перезапускать чужую партию.
      reject(rooms.isSpectator(roomId, socket.id) ? 'spectator_readonly' : 'not_in_room');
      return;
    }

    const result = rooms.restartRoom(roomId);
    if (result.error) {
      reject(result.error);
      return;
    }
    // Ступень K1: новая партия в той же комнате учитывается в статистике отдельно.
    room.statsRecorded = false;
    persistence.markDirty();
    io.to(roomId).emit('game_start', { state: room.state, restarted: true });
    // Ступень I3: после «Новой игры / Реванша» в AI-комнате ход снова за p1;
    // если state начнётся с хода бота — он отыграет его сразу.
    runBot(roomId);
    console.log('[lobby] restart room=' + roomId + ' by=' + member.id);
  });


  // Клиент → Сервер: leave_spectate { roomId } (ступень N2: зритель вернулся в лобби).
  // Слот игрока зритель не занимал, поэтому комната, её состояние и animationLock не меняются:
  // просто убираем сокет из зрителей и из Socket.IO-комнаты (рассылка ему больше не идёт).
  socket.on('leave_spectate', (payload) => {
    const roomId = payload && typeof payload.roomId === 'string' ? payload.roomId.trim() : '';
    rooms.removeSpectator(socket.id);
    if (roomId) socket.leave(roomId);
    console.log(`[spectate] left room=${roomId} socket=${socket.id}`);
  });

  // Клиент → Сервер: animation_complete { roomId, actionId }
  // Подтверждение окончания анимации после state_update / battle_update.
  socket.on('animation_complete', (payload) => {
    const roomId = payload && typeof payload.roomId === 'string' ? payload.roomId : '';
    const actionId = payload && Number.isInteger(payload.actionId) ? payload.actionId : null;
    const room = rooms.getRoom(roomId);
    if (!room || !room.animationLock) return;
    if (actionId !== room.animationLock.actionId) return;
    tryFinishAnimation(room, socket.id);
  });

  socket.on('disconnect', (reason) => {
    console.log(`[socket] disconnected: ${socket.id} (${reason})`);
    // Ступень V1: связка сокета с профилем живёт только пока сокет в сети.
    socketProfiles.delete(socket.id);
    socketBindings.delete(socket.id);
    // Ступень N2: зритель не занимает слот, поэтому markDisconnected его не видит —
    // убираем его из списка наблюдателей отдельно (reap и слоты игроков не затрагиваются).
    rooms.removeSpectator(socket.id);
    const info = rooms.markDisconnected(socket.id);
    if (!info) return;
    const { room, bothDisconnected } = info;
    if (bothDisconnected) {
      scheduleReap(room.roomId);
    }
  });
});

// Ступень B: восстановление комнат из снапшота до приёма соединений.
const restored = persistence.init({
  filePath: process.env.SNAPSHOT_PATH,
  debounceMs:
    process.env.SNAPSHOT_DEBOUNCE_MS !== undefined
      ? Number(process.env.SNAPSHOT_DEBOUNCE_MS)
      : undefined,
  disabled: process.env.SNAPSHOT_DISABLED === '1',
});
// Ступень K1: статистика завершённых партий (data/stats.json; при SNAPSHOT_DISABLED=1 — только память).
stats.init({
  filePath: process.env.STATS_PATH,
  disabled: process.env.SNAPSHOT_DISABLED === '1',
});
// Ступень V1: профили полководцев (os.homedir()/.crown-and-magic/profiles.json; PROFILES_PATH
// переопределяет путь, при SNAPSHOT_DISABLED=1 профили живут только в памяти).
profiles.init({
  filePath: process.env.PROFILES_PATH,
  disabled: process.env.SNAPSHOT_DISABLED === '1',
});
// После рестарта все восстановленные игроки считаются отключёнными: если за GRACE_MS
// никто не вернётся, комнату удалит scheduleReap. Реальный join_room отменит таймер.
for (const roomId of restored.roomIds) {
  scheduleReap(roomId);
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running: http://localhost:${PORT}`);
  console.log(`Open two windows: http://localhost:${PORT}/?room=test`);
});
