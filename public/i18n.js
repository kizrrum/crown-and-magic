// Ступень L, шаг L1: клиентская локализация Crown & Magic (только public/).
// Чистый ESM-модуль без DOM на уровне импорта: в Node (тесты) молча работает
// без localStorage/navigator и по умолчанию выбирает русский язык.
// Поддерживаемые языки: ru, en; задел под zh и es — PLANNED_LANGUAGES и LANGUAGE_META
// (чтобы добавить язык, достаточно словаря в DICTIONARIES и строки в SUPPORTED_LANGUAGES).
// Выбор хранится в localStorage под ключом cm:lang; если сохранения нет —
// язык определяется по navigator.language: локали ru-* дают 'ru',
// все остальные — 'en' (базовый язык проекта для международной аудитории).

export const SUPPORTED_LANGUAGES = Object.freeze(['ru', 'en']);
export const LANGUAGES = SUPPORTED_LANGUAGES;
export const PLANNED_LANGUAGES = Object.freeze(['zh', 'es']);
// Язык-фолбэк словаря и язык по умолчанию там, где браузера нет (Node, тесты).
export const DEFAULT_LANGUAGE = 'ru';
// Язык браузера, если его локаль не русская: 'en' — базовый язык проекта.
export const FALLBACK_LANGUAGE = 'en';
export const LANGUAGE_STORAGE_KEY = 'cm:lang';

// Подписи переключателя и человекочитаемые названия языков (в т.ч. для будущих zh/es).
export const LANGUAGE_META = Object.freeze({
  ru: Object.freeze({ code: 'ru', short: 'RU', name: 'Русский' }),
  en: Object.freeze({ code: 'en', short: 'EN', name: 'English' }),
  zh: Object.freeze({ code: 'zh', short: '中文', name: '中文' }),
  es: Object.freeze({ code: 'es', short: 'ES', name: 'Español' }),
});

const RU = {
  // --- Общее ---
  'common.yes': 'да',
  'common.no': 'нет',
  'player.ai': 'p2 (ИИ)',
  'player.aiDifficulty': 'p2 (ИИ · {difficulty})',

  // --- Шапка и комната ---
  'header.rules': 'Правила',
  'header.rulesTitle': 'Правила игры',
  'header.langGroupAria': 'Язык интерфейса',
  'room.label': 'комната: {room}',
  'room.empty': 'комната: —',
  'sound.onTitle': 'Звук включён (клик — выключить)',
  'sound.offTitle': 'Звук выключен (клик — включить)',

  // --- Лобби ---
  'lobby.aria': 'Лобби',
  'lobby.title': 'Crown & Magic — лобби',
  'lobby.roomCode': 'Код комнаты',
  'lobby.roomPlaceholder': 'например cm-4821',
  'lobby.create': 'Создать комнату',
  'lobby.join': 'Войти',
  'lobby.vsAi': 'Играть против ИИ',
  'lobby.roomCodePrefix': 'Код комнаты: ',
  'lobby.inviteAria': 'Ссылка-приглашение',
  'lobby.copyInvite': 'Скопировать ссылку-приглашение',
  'lobby.bannerColor': 'Цвет знамени',
  'lobby.defaultHint': 'Выберите цвет знамени и создайте комнату или войдите по коду.',
  'lobby.stats': 'Сыграно партий: {total} · Побед над ИИ: {aiWins} · Активных комнат: {activeRooms}',
  'lobby.statsInitial': 'Сыграно партий: 0 · Побед над ИИ: 0 · Активных комнат: 0',
  'lobby.statsExtra': 'Лидер по цветам: {leader} · Средняя длина партии: {avgTurns} ход.',
  'lobby.noData': '—',
  'lobby.waitingRoom': 'Комната {room}: ожидание соперника…',
  'lobby.waitingRoomWithColor': 'Комната {room}: ожидание соперника… Ваш цвет знамени: {color}.',
  'lobby.yourColor': 'Ваш цвет знамени: {color}.',
  'lobby.colorChosen': 'Цвет знамени: {color}.',
  'lobby.colorTaken': 'Этот цвет уже занят соперником — выберите другой.',
  'lobby.roomFull': 'Комната заполнена.',
  'lobby.roomStarted': 'Партия в этой комнате уже идёт.',
  'lobby.enterCode': 'Введите код комнаты.',
  'lobby.invalidCode': 'Код комнаты: 2–24 символа, латиница, цифры и дефис (например cm-4821).',
  'lobby.aiStarting': 'Игра против ИИ: партия начнётся сразу.',
  'lobby.copied': 'Ссылка-приглашение скопирована.',
  'lobby.copyManual': 'Скопируйте ссылку вручную из поля выше.',
  'lobby.colorsLog': 'Цвета знамён: p1 — {p1}, p2 — {p2}',
  'lobby.colorNotChosen': 'не выбран',
  'lobby.roomAlreadyStarted': 'Комната{label} уже идёт. Создайте новую комнату или введите другой код.',
  'lobby.roomFullRejected': 'Комната{label} заполнена. Создайте новую комнату или введите другой код.',
  // Ступень T3: редизайн лобби — сценарии, профиль, карточки статистики, режим карты
  'lobby.aiSection': 'Против ИИ',
  'lobby.netSection': 'Сетевая игра',
  'lobby.subtitle': 'Соберите армию и завоюйте корону',
  'lobby.joinDivider': 'или войти по коду',
  'lobby.mapModeRandom': 'Случайная симметрия 24×18',
  'lobby.mapModeFixed': 'Стандартная карта 24×18',
  'lobby.profileAria': 'Профиль игрока',
  'lobby.profileGuest': 'Гость',
  'lobby.profileLevel': 'Уровень {level}',
  'lobby.statPlayed': 'Сыграно',
  'lobby.statAiWins': 'Побед над ИИ',
  'lobby.statAiLosses': 'Поражений от ИИ',
  'lobby.statRooms': 'Активных комнат',
  'lobby.statAvgLength': 'Средняя длина',
  'lobby.statLeader': 'Лидер по цветам',
  // Ступень T3 (доработка): единицы средней длины, доля лидера и пояснение ранга профиля
  'lobby.turnsValue': '{value} ходов',
  'lobby.leaderShare': '{color} · {wins} из {total}',
  'lobby.profileLevelTitle': 'Общий ранг сервера: +1 уровень за каждые 3 победы над ИИ',
  // Ступень N2: список идущих партий и вход наблюдателем
  'lobby.liveRooms': 'Идущие партии',
  'lobby.liveVsAi': 'против ИИ',
  'lobby.liveTurn': 'ход {turn}',
  'lobby.watch': 'Смотреть',
  // Ступень O2: переключатель плотности частиц фона (localStorage cm:particles)
  'lobby.particlesLabel': 'Частицы',
  'lobby.particlesAria': 'Плотность частиц фона',
  'lobby.particlesLow': 'Мало',
  'lobby.particlesMedium': 'Средне',
  'lobby.particlesHigh': 'Много',
  // Ступень V2: тема частиц «Драконье пламя» (открывается достижением veteran_slayer)
  'lobby.themeAria': 'Тема частиц фона',
  'lobby.themeArcane': 'Магические искры',
  'lobby.themeDragonfire': 'Драконье пламя',
  'lobby.themeLockedHint': '🔒 Драконье пламя: откроется за достижение «Убийца Ветерана» — победа над ИИ «Ветеран»',
  'lobby.themeLockedToast': '🔒 Тема «Драконье пламя» откроется за победу над ИИ «Ветеран»',
  'lobby.themeDragonfireToast': '🔥 Тема частиц «Драконье пламя» включена',
  'lobby.themeArcaneToast': '✨ Тема частиц «Магические искры» включена',
  // Ступень P1: чекбокс случайной симметричной карты 24×18
  'lobby.randomMap': 'Случайная карта',
  'lobby.liveVsAiDifficulty': 'против ИИ · {difficulty}',
  'lobby.difficultyLabel': 'Сложность ИИ',
  'lobby.difficultyAria': 'Сложность ИИ',
  'lobby.difficultyEasy': 'Новичок',
  'lobby.difficultyNormal': 'Опытный',
  'lobby.difficultyHard': 'Ветеран',
  'spectator.badge': 'Режим наблюдателя',
  'spectator.leave': 'Выйти в лобби',
  'spectator.connecting': 'Подключение к комнате {room} как наблюдатель…',
  'spectator.joined': 'Наблюдение за комнатой {room}',

  // --- Цвета ---
  'color.blue': 'Синий',
  'color.red': 'Красный',
  'color.green': 'Зелёный',
  'color.gold': 'Золотой',
  'colorName.blue': 'синий',
  'colorName.red': 'красный',
  'colorName.green': 'зелёный',
  'colorName.gold': 'золотой',

  // --- Кнопки ---
  'button.endTurn': 'Завершить ход',
  'button.buildBarracks': 'Построить казарму (-200)',
  'button.buildMageGuild': 'Построить Гильдию магов (-250)',
  'button.recruitPikeman': 'Нанять пикинёра (-50)',
  'button.recruitArcher': 'Нанять стрелка (-100)',
  'button.recruitCavalry': 'Нанять кавалерию (-150)',
  'button.recruitMage': 'Нанять мага (-200)',
  'button.wait': 'Ждать',
  'button.defend': 'Оборона (+2)',
  'button.fireball': 'Огненный шар (3)',
  'button.heal': 'Лечение (2)',
  'button.lightning': 'Молния (4)',
  'button.haste': 'Ускорение (2)',

  // --- Док действий (ступень U1) ---
  'actionBar.townToggle': 'Город и найм',
  'actionBar.townToggleAria': 'Город и найм: доступно покупок — {count}',

  // --- Юниты и заклинания ---
  'unit.pikeman': 'Пикинёр',
  'unit.archer': 'Стрелок',
  'unit.goblin': 'Гоблин',
  'unit.cavalry': 'Кавалерия',
  'unit.mage': 'Маг',
  'unit.unknown': 'Юнит',
  'unit.goblinMonster': 'Гоблин (монстр)',
  'spell.fireball': 'Огненный шар',
  'spell.heal': 'Лечение',
  'spell.lightning': 'Молния',
  'spell.haste': 'Ускорение',

  // --- Карта, награда, бой ---
  'map.title': 'Карта приключений',
  'map.rewardAria': 'Награда сундука',
  'reward.prompt': 'Сундук с сокровищами! Выберите награду:',
  'reward.gold': 'Золото (+{gold})',
  'reward.level': 'Опыт (+{levels} уровень)',
  'reward.gold300': 'Золото (+300)',
  'reward.level1': 'Опыт (+1 уровень)',
  'reward.levelUpPrompt': 'Новый уровень! Выберите навык:',
  'reward.skillRank': 'Ступень: {rank}',
  'reward.skillAria': 'Выбрать навык {skill}',
  'battle.title': 'Бой',
  'battle.round': 'Раунд {round}',
  'battle.orderChip': '{unit} {count} ({owner})',
  'battle.orderUnit.pikeman': 'pikeman',
  'battle.orderUnit.archer': 'archer',
  'battle.orderUnit.goblin': 'goblin',
  'battle.orderUnit.cavalry': 'cavalry',
  'battle.orderUnit.mage': 'mage',
  'battle.mana': 'Мана: {value}',
  'battle.manaEmpty': 'Мана: —',
  'battle.manaAria': 'Мана в бою',
  'battle.spellCancelled': 'заклинание «{spell}» отменено',
  'battle.noChanges': 'без изменений',
  'battle.luck': 'Удача! ×1.5',
  'battle.morale': 'Боевой дух!',
  'battle.haste': 'Ускорение!',

  // --- Панель героя ---
  'hero.panelAria': 'Панель героя',
  'hero.title': 'Герой',
  'hero.portraitAria': 'Портрет героя',
  'hero.gold': 'Золото: ',
  'hero.mines': 'Шахт: ',
  'hero.income': 'Доход: ',
  'hero.movePoints': 'Шаги: ',
  'hero.level': 'Уровень: ',
  'hero.bonus': 'Бонус: ',
  'hero.xp': 'Опыт: ',
  'hero.xpAria': 'Опыт героя',
  'hero.xpValue': '{xp} / {next}',
  'hero.levelUpToast': 'Новый уровень героя: {level}!',
  'hero.levelUpLog': 'Герой {player} повысил уровень: {level}',
  'hero.hp': 'HP',
  'hero.hpAria': 'Здоровье героя',
  'hero.mana': 'Мана',
  'hero.manaAria': 'Мана героя',
  'hero.army': 'Армия',
  'hero.armyEmpty': 'Армия пуста',
  'hero.total': 'Всего: {total}',
  'hero.armyInBattleNote': 'в бою — текущие потери',
  'hero.stackHpAria': 'Здоровье стека: {label}',
  'hero.incomeValue': '+{income} / ход',
  'hero.incomeZero': '0 / ход',
  'hero.bonusValue': '+{bonus} атака/защита',
  'hero.minimapAria': 'Миникарта 24×18',
  'map.legendMine': 'Шахта',
  'map.legendTown': 'Город',
  'map.legendMonster': 'Монстр',
  'map.legendChest': 'Сундук',
  'map.legendShrine': 'Святилище',
  'hero.artifacts': 'Артефакты',
  'hero.skills': 'Навыки',
  'hero.skillsAria': 'Навыки героя',
  'skill.logistics': 'Логистика',
  'skill.wisdom': 'Мудрость',
  'skill.leadership': 'Лидерство',
  'skill.offense': 'Нападение',
  'skill.rank.1': 'Базовый',
  'skill.rank.2': 'Продвинутый',
  'skill.rank.3': 'Эксперт',
  'skill.effect.logistics': '+{bonus} к максимуму очков хода',
  'skill.effect.wisdom': '+{bonus} к максимуму маны, +1 к регену маны за ход',
  'skill.effect.leadership': '+{bonus}% к шансу Удачи и Боевого духа',
  'skill.effect.offense': '+{bonus} к атаке всех отрядов',
  'skill.effect.offenseInitiative': '+{bonus} к инициативе всех отрядов',
  'artifact.blade': 'Клинок ярости',
  'artifact.blade.effect': '+2 к атаке всех отрядов в бою',
  'artifact.shield': 'Щит титана',
  'artifact.shield.effect': '+2 к защите всех отрядов в бою',
  'artifact.boots': 'Сапоги скороходы',
  'artifact.boots.effect': '+2 к максимуму очков хода (10)',
  'artifact.amulet': 'Амулет удачи и доблести',
  'artifact.amulet.effect': '+15% к шансу Удачи и Боевого духа',
  'shrine.found': 'Святилище: получен артефакт «{artifact}»',
  'shrine.toast': 'Святилище дарует: {artifact}',

  // --- Статус и плашка хода ---
  'status.title': 'Статус',
  'status.you': 'Ты: ',
  'status.turn': 'Ход: ',
  'status.gold': 'Золото: ',
  'status.hero': 'Герой: ',
  'status.mines': 'Владеет шахт: ',
  'status.barracks': 'Казарма: ',
  'status.seq': 'Действий сделано: ',
  'status.mana': 'Мана: ',
  'status.logTitle': 'События',
  'turn.gameOver': 'Игра окончена',
  'turn.waitingOpponent': 'Ожидание соперника',
  'turn.waiting': 'Ожидание',
  'turn.mine': 'Твой ход',
  'turn.opponent': 'Ход соперника',

  // --- Итог партии и баннеры ---
  'gameOver.newGame': 'Новая игра',
  'gameOver.rematch': 'Реванш',
  'gameOver.win': 'Игра окончена: победа!',
  'gameOver.lose': 'Игра окончена: поражение',
  'banner.win': 'Победа!',
  'banner.lose': 'Поражение',
  'banner.opponentWin': 'Победа соперника',
  'float.levelShort': '+{n} ур.',

  // --- Журнал ---
  'log.connected': 'Подключено к серверу',
  'log.roomReturn': 'Возврат в комнату {room}: вы — {player}',
  'log.roomWaiting': 'Вы в комнате {room}: вы — {player}, ждём соперника',
  'log.roomJoined': 'Вы в комнате {room}: вы — {player}',
  'log.turn': 'Ход: {action} · теперь ходит {next}',
  'log.botTurn': 'Ход ИИ: {actions} · теперь ходит {next}',
  'log.finalBlow': 'Финальный удар: {actions}',
  'log.battleStarted': 'Начался бой',
  'log.battleRound': 'Бой, раунд {round}: {actions}',
  'log.gameStartedRestart': 'Новая партия{mode}, первый ход — {firstTurn}',
  'log.gameStarted': 'Партия началась{mode}: вы — {player}, первый ход — {firstTurn}',
  'log.vsAiNote': ' (против ИИ)',
  'log.stateGameOver': 'Состояние восстановлено: игра окончена',
  'log.stateTurn': 'Состояние восстановлено: ход — {turn}',
  'log.disconnected': 'Соединение с сервером потеряно',
  'log.gameOverBase': 'Игра окончена',
  'log.gameOverWin': 'Игра окончена: победа!',
  'log.gameOverMonsters': 'Игра окончена: поражение от монстров',
  'log.gameOverOpponent': 'Игра окончена: победа соперника',

  // --- Ошибки сервера (REJECT_MESSAGES) ---
  'reject.no_game': 'Партия ещё не началась',
  'reject.not_in_room': 'Вы не в этой комнате',
  'reject.wrong_phase': 'Сейчас это действие недоступно',
  'reject.bad_action': 'Некорректное действие',
  'reject.animation_in_progress': 'Дождитесь окончания анимации',
  'reject.not_your_turn': 'Сейчас ход соперника',
  'reject.out_of_bounds': 'Клетка за пределами карты',
  'reject.impassable': 'Сюда нельзя пройти: мешает лес',
  'reject.occupied': 'Клетка уже занята',
  'reject.too_far': 'Слишком далеко (максимум 5 клеток)',
  'reject.not_enough_moves': 'Недостаточно очков хода',
  'reject.already_built': 'Казарма уже построена',
  'reject.barracks_required': 'Сначала постройте казарму',
  'reject.not_enough_gold': 'Недостаточно золота',
  'reject.color_taken': 'Этот цвет уже занят соперником — выберите другой',
  'reject.reward_pending': 'Сначала выберите награду за сундук',
  'reject.no_pending_reward': 'Сундук не открыт — награду выбирать не из чего',
  'reject.unknown_action': 'Неизвестное действие',
  'reject.no_battle': 'Сейчас нет боя',
  'reject.no_current_unit': 'Сейчас не ход вашего отряда',
  'reject.not_your_unit': 'Это чужой отряд',
  'reject.wrong_unit': 'Сейчас ходит другой отряд',
  'reject.no_target': 'Неподходящая цель',
  'reject.out_of_range': 'Цель вне зоны атаки',
  'reject.unknown_spell': 'Неизвестное заклинание',
  'reject.mage_guild_required': 'Нужна Гильдия магов',
  'reject.already_hasted': 'Этот отряд уже ускорен',
  'reject.not_enough_mana': 'Недостаточно маны',
  'reject.auto_play_loop': 'Слишком много ходов подряд — попробуйте ещё раз',
  'reject.roomId is required': 'Введите код комнаты',
  'reject.room_already_started': 'Партия в этой комнате уже идёт',
  'reject.room_full': 'Комната заполнена',
  'reject.already_in_room': 'Вы уже в этой комнате',
  'reject.no_room': 'Комната не найдена — создайте новую',
  // Ступень N2: зритель не может действовать за игроков
  'reject.spectator_readonly': 'Режим наблюдателя: действия недоступны',
  'reject.unknown': 'Не удалось выполнить действие',
  'rejectBattle.too_far': 'Слишком далеко: отряд не может пройти столько за один ход',

  // --- Подсказки «умных» кнопок ---
  'hint.game_over': 'Игра окончена',
  'hint.no_game': 'Партия ещё не началась',
  'hint.animation_in_progress': 'Дождитесь окончания анимации',
  'hint.battle': 'Сейчас идёт бой',
  'hint.reward_pending': 'Сначала выберите награду за сундук',
  'hint.not_your_turn': 'Сейчас ход соперника',
  'hint.buildBarracks': 'Сначала постройте казарму ({cost} золота)',
  'hint.mageGuildBuilt': 'Гильдия магов уже построена',
  'hint.notEnoughGold': 'Недостаточно золота: нужно {cost}',

  // --- Действия журнала (ACTION_PHRASES) ---
  'action.end_turn': 'Ход завершён',
  'action.build_barracks': 'Построена казарма',
  'action.build_mage_guild': 'Построена Гильдия магов',
  'action.recruit_pikeman': 'Нанят пикинёр',
  'action.recruit_archer': 'Нанят стрелок',
  'action.recruit_cavalry': 'Нанята кавалерия',
  'action.recruit_mage': 'Нанят маг',
  'action.choose_chest_reward': 'Выбрана награда за сундук',
  'action.choose_skill': 'Выбран навык',
  'action.choose_color': 'Выбран цвет знамени',
  'action.move_hero': 'Герой идёт',
  'action.move': 'Отряд идёт',
  'action.attack': 'Атака',
  'action.defend': 'Оборона (+2 к защите)',
  'action.wait': 'Отряд ждёт',
  'action.spell': 'Заклинание',
  'action.unknown': 'Действие',
  'action.moveHeroTo': 'Герой идёт на ({x},{y})',
  'action.moveTo': 'Отряд идёт на ({x},{y})',
  'action.rewardLevel': 'Награда за сундук: +1 уровень',
  'action.rewardGold': 'Награда за сундук: +300 золота',
  'action.reward': 'Награда за сундук',
  'action.colorChosen': 'Выбран цвет: {color}',
  'action.spellFireball': 'Огненный шар',
  'action.spellHeal': 'Лечение',
  'action.spellLightning': 'Молния',
  'action.spellHaste': 'Ускорение',

  // --- Правила (#rules-modal) ---
  'rules.title': 'Правила Crown & Magic',
  'rules.closeAria': 'Закрыть правила',
  'rules.closeTitle': 'Закрыть',
  'rules.goalTitle': 'Цель игры и карта',
  'rules.goal1': '<b>Цель:</b> разбить армию соперника в бою. Если твоя армия погибла — партия проиграна (при поражении от монстров в PvP победа достаётся сопернику).',
  'rules.goal2': '<b>Карта 24×18 клеток</b> (на экране окно 16×12): камера следует за героем, её можно тащить мышью, а клик по миникарте переносит камеру.',
  'rules.goal3': '<b>Туман войны:</b> видно вокруг героя (4 клетки), своих шахт (2) и своего города (3).',
  'rules.goal4': '<b>Шаги:</b> 8 очков за ход; один клик — не дальше 5 клеток, каждая пройденная клетка тратит 1 очко. Лес непроходим.',
  'rules.goal5': '<b>Шахта:</b> встань героем — она становится твоей и приносит +100 золота в конце каждого твоего хода.',
  'rules.goal6': '<b>Сундук:</b> на выбор +300 золота или +1 уровень героя (каждый уровень выше первого даёт +1 к атаке и защите твоих солдат в будущих боях).',
  'rules.townTitle': 'Город и найм',
  'rules.townIntro': 'Казарма стоит <b>200 золота</b> (одна на игрока). Без казармы нанимать нельзя; найм — в любой момент своего хода на карте, пока хватает золота. Гильдия магов стоит <b>250 золота</b>, строится после казармы и открывает заклинания 2-го круга.',
  'rules.colUnit': 'Юнит',
  'rules.colCost': 'Цена',
  'rules.colHp': 'Здоровье',
  'rules.colDamage': 'Урон',
  'rules.colAttack': 'Атака',
  'rules.colDefense': 'Защита',
  'rules.colSpeed': 'Скорость',
  'rules.colRange': 'Дальность',
  'rules.townOutro': 'Здоровье — запас прочности одного существа; урон — базовая сила удара; скорость — на сколько клеток отряд ходит за действие; дальность — с какого расстояния бьёт.',
  'rules.battleTitle': 'Тактический бой',
  'rules.battle1': 'Поле 8×6. Отряды ходят по очереди инициативы: кавалерия (9) → стрелок (8) → маг (7) → пикинёр (6) → гоблин (4). При равной инициативе порядок такой: нападающий → защищающийся → монстры.',
  'rules.battle2': 'Один отряд за раунд делает одно действие: переместиться, атаковать, применить заклинание, встать в оборону или подождать.',
  'rules.battle3': '<b>Ответный удар:</b> выживший отряд 1 раз за раунд бесплатно отвечает на ближнюю атаку.',
  'rules.battle4': '<b>Стрелок вплотную:</b> если рядом враг, стрелок бьёт только вплотную (дальность 1) и вполсилы. Маг не блокируется и бьёт в полную силу.',
  'rules.battle5': '<b>Оборона (+2):</b> +2 к защите отряда до конца раунда.',
  'rules.battle6': '<b>Огненный шар (3 маны):</b> отнимает 3 существа у любого вражеского отряда.',
  'rules.battle7': '<b>Лечение (2 маны):</b> добавляет 2 существа своему отряду, но не больше, чем было у него в начале боя.',
  'rules.battle8': 'Мана: 9 в начале партии и максимум 9; +2 за завершение хода на карте. Остаток после боя переносится на карту.',
  'rules.battle9': 'Победа в бою: у врага не осталось отрядов. Над монстром — возврат на карту и ход продолжается; в PvP — партия окончена. Если твои отряды погибли от монстров — это поражение (в PvP победа достаётся сопернику).',
  'rules.battle10': '<b>Гильдия магов (250 золота):</b> вторая постройка города после казармы; открывает заклинания 2-го круга.',
  'rules.battle11': '<b>Молния (4 маны):</b> отнимает 6 существ у любого вражеского отряда. <b>Ускорение (2 маны):</b> даёт союзному отряду +2 к скорости и +2 к инициативе до конца боя (на один отряд — один раз).',
  'rules.footHint': 'Полные правила простым языком — в файле rules.md. Закрыть: ×, клик по фону или Esc.',
  'rules.ok': 'Понятно',
  // --- Ступень V1: Зал славы, титулы и 8 достижений ---
  'profile.open': '🏆 Зал славы',
  'profile.openAria': 'Открыть Зал славы',
  'profile.hallTitle': '🏆 Зал славы',
  'profile.close': 'Закрыть Зал славы',
  'profile.nameLabel': 'Имя полководца',
  'profile.namePlaceholder': 'Имя (до 20 символов)',
  'profile.save': 'Сохранить имя',
  'profile.saved': 'Имя сохранено',
  'profile.rankLine': '{title} · {wins} побед · {achievements}/{total} достижений',
  'profile.winsShort': '{wins} побед',
  'profile.achievementsShort': '{achievements}/{total} достижений',
  'profile.achievementsTitle': 'Достижения',
  'profile.leaderboardTitle': 'Доска почёта (Топ-10)',
  'profile.leaderboardEmpty': 'Пока никто не вписал своё имя в анналы',
  'profile.you': 'ты',
  'profile.idLabel': 'ID профиля',
  'profile.copyId': 'Скопировать ID',
  'profile.idCopied': 'ID профиля скопирован',
  'profile.achievementToast': '🏆 Достижение открыто: {titles}',
  'profile.hint': 'Победы и достижения считает сервер — подделать их с клиента нельзя.',
  'profile.closeButton': 'Закрыть',
  // --- Ступень V2: перенос профиля по ключу и статус синхронизации ---
  'profile.bindLabel': 'Привязать ID с другого устройства',
  'profile.bindPlaceholder': 'Вставьте ID профиля',
  'profile.bindApply': 'Применить',
  'profile.bindApplied': 'Профиль привязан — синхронизация с сервером',
  'profile.bindInvalid': 'ID профиля должен быть непустой строкой до 64 символов',
  'profile.bindSame': 'Это ваш текущий ID профиля',
  'profile.syncing': 'Синхронизация с сервером...',
  'profile.synced': 'Профиль синхронизирован с сервером',
  'title.recruit': 'Новобранец',
  'title.pathfinder': 'Следопыт',
  'title.warlord': 'Воевода',
  'title.commander': 'Полководец',
  'title.grand_marshal': 'Великий Магистр',
  'achievement.first_blood.name': 'Первая кровь',
  'achievement.first_blood.desc': 'Одержать первую победу в партии',
  'achievement.veteran_slayer.name': 'Убийца Ветерана',
  'achievement.veteran_slayer.desc': 'Победить ИИ сложности «Ветеран»',
  'achievement.relic_hunter.name': 'Охотник за реликвиями',
  'achievement.relic_hunter.desc': 'Победить, собрав 4 артефакта',
  'achievement.archmage.name': 'Архимаг',
  'achievement.archmage.desc': 'Победить с построенной Гильдией магов',
  'achievement.flawless.name': 'Безупречный тактик',
  'achievement.flawless.desc': 'Выиграть бой без единой потери существ',
  'achievement.explorer.name': 'Первопроходец',
  'achievement.explorer.desc': 'Победить на случайной карте',
  'achievement.arena_champion.name': 'Чемпион арены',
  'achievement.arena_champion.desc': 'Победить живого соперника в PvP',
  'achievement.crown_legend.name': 'Легенда Короны',
  'achievement.crown_legend.desc': 'Одержать 10 побед',
};

const EN = {
  // --- Common ---
  'common.yes': 'yes',
  'common.no': 'no',
  'player.ai': 'p2 (AI)',
  'player.aiDifficulty': 'p2 (AI · {difficulty})',

  // --- Header and room ---
  'header.rules': 'Rules',
  'header.rulesTitle': 'Game rules',
  'header.langGroupAria': 'Interface language',
  'room.label': 'room: {room}',
  'room.empty': 'room: —',
  'sound.onTitle': 'Sound on (click to mute)',
  'sound.offTitle': 'Sound off (click to unmute)',

  // --- Lobby ---
  'lobby.aria': 'Lobby',
  'lobby.title': 'Crown & Magic — lobby',
  'lobby.roomCode': 'Room code',
  'lobby.roomPlaceholder': 'e.g. cm-4821',
  'lobby.create': 'Create room',
  'lobby.join': 'Join',
  'lobby.vsAi': 'Play vs AI',
  'lobby.roomCodePrefix': 'Room code: ',
  'lobby.inviteAria': 'Invite link',
  'lobby.copyInvite': 'Copy invite link',
  'lobby.bannerColor': 'Banner color',
  'lobby.defaultHint': 'Pick a banner color and create a room or join by code.',
  'lobby.stats': 'Games played: {total} · Wins vs AI: {aiWins} · Active rooms: {activeRooms}',
  'lobby.statsInitial': 'Games played: 0 · Wins vs AI: 0 · Active rooms: 0',
  'lobby.statsExtra': 'Color leader: {leader} · Average game length: {avgTurns} turns',
  'lobby.noData': '—',
  'lobby.waitingRoom': 'Room {room}: waiting for an opponent…',
  'lobby.waitingRoomWithColor': 'Room {room}: waiting for an opponent… Your banner color: {color}.',
  'lobby.yourColor': 'Your banner color: {color}.',
  'lobby.colorChosen': 'Banner color: {color}.',
  'lobby.colorTaken': 'That color is already taken by your opponent — pick another one.',
  'lobby.roomFull': 'The room is full.',
  'lobby.roomStarted': 'A game in this room is already in progress.',
  'lobby.enterCode': 'Enter a room code.',
  'lobby.invalidCode': 'Room code: 2–24 characters, letters, digits and hyphen (e.g. cm-4821).',
  'lobby.aiStarting': 'Playing vs AI: the game starts right away.',
  'lobby.copied': 'Invite link copied.',
  'lobby.copyManual': 'Copy the link manually from the field above.',
  'lobby.colorsLog': 'Banner colors: p1 — {p1}, p2 — {p2}',
  'lobby.colorNotChosen': 'not chosen',
  'lobby.roomAlreadyStarted': 'Room{label} is already in progress. Create a new room or enter another code.',
  'lobby.roomFullRejected': 'Room{label} is full. Create a new room or enter another code.',
  // Ступень T3: редизайн лобби — сценарии, профиль, карточки статистики, режим карты
  'lobby.aiSection': 'Vs AI',
  'lobby.netSection': 'Network game',
  'lobby.subtitle': 'Build an army and claim the crown',
  'lobby.joinDivider': 'or join by code',
  'lobby.mapModeRandom': 'Random symmetry 24×18',
  'lobby.mapModeFixed': 'Standard map 24×18',
  'lobby.profileAria': 'Player profile',
  'lobby.profileGuest': 'Guest',
  'lobby.profileLevel': 'Level {level}',
  'lobby.statPlayed': 'Played',
  'lobby.statAiWins': 'Wins vs AI',
  'lobby.statAiLosses': 'Losses to AI',
  'lobby.statRooms': 'Active rooms',
  'lobby.statAvgLength': 'Average length',
  'lobby.statLeader': 'Color leader',
  // T3 follow-up: average-length unit, leader share and profile rank explanation
  'lobby.turnsValue': '{value} turns',
  'lobby.leaderShare': '{color} · {wins} of {total}',
  'lobby.profileLevelTitle': 'Server-wide rank: +1 level for every 3 wins vs AI',
  'lobby.liveRooms': 'Live games',
  'lobby.liveVsAi': 'vs AI',
  'lobby.liveTurn': 'turn {turn}',
  'lobby.watch': 'Watch',
  // O2: background particle density switch (localStorage cm:particles)
  'lobby.particlesLabel': 'Particles',
  'lobby.particlesAria': 'Background particle density',
  'lobby.particlesLow': 'Low',
  'lobby.particlesMedium': 'Medium',
  'lobby.particlesHigh': 'High',
  // Stage V2: Dragonfire particle theme (unlocked by the veteran_slayer achievement)
  'lobby.themeAria': 'Background particle theme',
  'lobby.themeArcane': 'Arcane sparks',
  'lobby.themeDragonfire': 'Dragonfire',
  'lobby.themeLockedHint': '🔒 Dragonfire unlocks with the Veteran Slayer achievement — beat the Hard AI',
  'lobby.themeLockedToast': '🔒 The Dragonfire theme unlocks after beating the Hard AI',
  'lobby.themeDragonfireToast': '🔥 Dragonfire particle theme enabled',
  'lobby.themeArcaneToast': '✨ Arcane sparks particle theme enabled',
  // P1: random symmetric 24×18 map checkbox
  'lobby.randomMap': 'Random map',
  'lobby.liveVsAiDifficulty': 'vs AI · {difficulty}',
  'lobby.difficultyLabel': 'AI difficulty',
  'lobby.difficultyAria': 'AI difficulty',
  'lobby.difficultyEasy': 'Easy',
  'lobby.difficultyNormal': 'Normal',
  'lobby.difficultyHard': 'Hard',
  'spectator.badge': 'Spectator mode',
  'spectator.leave': 'Back to lobby',
  'spectator.connecting': 'Connecting to room {room} as a spectator…',
  'spectator.joined': 'Watching room {room}',

  // --- Colors ---
  'color.blue': 'Blue',
  'color.red': 'Red',
  'color.green': 'Green',
  'color.gold': 'Gold',
  'colorName.blue': 'blue',
  'colorName.red': 'red',
  'colorName.green': 'green',
  'colorName.gold': 'gold',

  // --- Buttons ---
  'button.endTurn': 'End turn',
  'button.buildBarracks': 'Build barracks (-200)',
  'button.buildMageGuild': 'Build Mage Guild (-250)',
  'button.recruitPikeman': 'Recruit pikeman (-50)',
  'button.recruitArcher': 'Recruit archer (-100)',
  'button.recruitCavalry': 'Recruit cavalry (-150)',
  'button.recruitMage': 'Recruit mage (-200)',
  'button.wait': 'Wait',
  'button.defend': 'Defend (+2)',
  'button.fireball': 'Fireball (3)',
  'button.heal': 'Heal (2)',
  'button.lightning': 'Lightning (4)',
  'button.haste': 'Haste (2)',

  // --- Action dock (stage U1) ---
  'actionBar.townToggle': 'Town & recruits',
  'actionBar.townToggleAria': 'Town & recruits: {count} purchases available',

  // --- Units and spells ---
  'unit.pikeman': 'Pikeman',
  'unit.archer': 'Archer',
  'unit.goblin': 'Goblin',
  'unit.cavalry': 'Cavalry',
  'unit.mage': 'Mage',
  'unit.unknown': 'Unit',
  'unit.goblinMonster': 'Goblin (monster)',
  'spell.fireball': 'Fireball',
  'spell.heal': 'Heal',
  'spell.lightning': 'Lightning',
  'spell.haste': 'Haste',

  // --- Map, reward, battle ---
  'map.title': 'Adventure map',
  'map.rewardAria': 'Chest reward',
  'reward.prompt': 'Treasure chest! Choose your reward:',
  'reward.gold': 'Gold (+{gold})',
  'reward.level': 'Experience (+{levels} level)',
  'reward.gold300': 'Gold (+300)',
  'reward.level1': 'Experience (+1 level)',
  'reward.levelUpPrompt': 'Level up! Choose a skill:',
  'reward.skillRank': 'Rank: {rank}',
  'reward.skillAria': 'Choose skill {skill}',
  'battle.title': 'Battle',
  'battle.round': 'Round {round}',
  'battle.orderChip': '{unit} {count} ({owner})',
  'battle.orderUnit.pikeman': 'Pikeman',
  'battle.orderUnit.archer': 'Archer',
  'battle.orderUnit.goblin': 'Goblin',
  'battle.orderUnit.cavalry': 'Cavalry',
  'battle.orderUnit.mage': 'Mage',
  'battle.mana': 'Mana: {value}',
  'battle.manaEmpty': 'Mana: —',
  'battle.manaAria': 'Battle mana',
  'battle.spellCancelled': 'spell “{spell}” cancelled',
  'battle.noChanges': 'no changes',
  'battle.luck': 'Luck! ×1.5',
  'battle.morale': 'Morale!',
  'battle.haste': 'Haste!',

  // --- Hero panel ---
  'hero.panelAria': 'Hero panel',
  'hero.title': 'Hero',
  'hero.portraitAria': 'Hero portrait',
  'hero.gold': 'Gold: ',
  'hero.mines': 'Mines: ',
  'hero.income': 'Income: ',
  'hero.movePoints': 'Moves: ',
  'hero.level': 'Level: ',
  'hero.bonus': 'Bonus: ',
  'hero.xp': 'XP: ',
  'hero.xpAria': 'Hero experience',
  'hero.xpValue': '{xp} / {next}',
  'hero.levelUpToast': 'Hero level up: {level}!',
  'hero.levelUpLog': 'Hero {player} reached level {level}',
  'hero.hp': 'HP',
  'hero.hpAria': 'Hero health',
  'hero.mana': 'Mana',
  'hero.manaAria': 'Hero mana',
  'hero.army': 'Army',
  'hero.armyEmpty': 'Army is empty',
  'hero.total': 'Total: {total}',
  'hero.armyInBattleNote': 'in battle — current losses',
  'hero.stackHpAria': 'Stack health: {label}',
  'hero.incomeValue': '+{income} / turn',
  'hero.incomeZero': '0 / turn',
  'hero.bonusValue': '+{bonus} attack/defense',
  'hero.minimapAria': 'Minimap 24×18',
  'map.legendMine': 'Mine',
  'map.legendTown': 'Town',
  'map.legendMonster': 'Monster',
  'map.legendChest': 'Chest',
  'map.legendShrine': 'Shrine',
  'hero.artifacts': 'Artifacts',
  'hero.skills': 'Skills',
  'hero.skillsAria': 'Hero skills',
  'skill.logistics': 'Logistics',
  'skill.wisdom': 'Wisdom',
  'skill.leadership': 'Leadership',
  'skill.offense': 'Offense',
  'skill.rank.1': 'Basic',
  'skill.rank.2': 'Advanced',
  'skill.rank.3': 'Expert',
  'skill.effect.logistics': '+{bonus} max movement points',
  'skill.effect.wisdom': '+{bonus} max mana, +1 mana regeneration per turn',
  'skill.effect.leadership': '+{bonus}% Luck and Morale chance',
  'skill.effect.offense': '+{bonus} attack to all stacks',
  'skill.effect.offenseInitiative': '+{bonus} initiative to all stacks',
  'artifact.blade': 'Blade of Fury',
  'artifact.blade.effect': '+2 attack for all squads in battle',
  'artifact.shield': 'Titan’s Shield',
  'artifact.shield.effect': '+2 defense for all squads in battle',
  'artifact.boots': 'Boots of Speed',
  'artifact.boots.effect': '+2 max move points (10)',
  'artifact.amulet': 'Amulet of Luck and Valour',
  'artifact.amulet.effect': '+15% Luck and Morale chance',
  'shrine.found': 'Shrine: received artifact “{artifact}”',
  'shrine.toast': 'Shrine grants: {artifact}',

  // --- Status and turn badge ---
  'status.title': 'Status',
  'status.you': 'You: ',
  'status.turn': 'Turn: ',
  'status.gold': 'Gold: ',
  'status.hero': 'Hero: ',
  'status.mines': 'Mines owned: ',
  'status.barracks': 'Barracks: ',
  'status.seq': 'Actions made: ',
  'status.mana': 'Mana: ',
  'status.logTitle': 'Events',
  'turn.gameOver': 'Game over',
  'turn.waitingOpponent': 'Waiting for opponent',
  'turn.waiting': 'Waiting',
  'turn.mine': 'Your turn',
  'turn.opponent': "Opponent's turn",

  // --- Game over and banners ---
  'gameOver.newGame': 'New game',
  'gameOver.rematch': 'Rematch',
  'gameOver.win': 'Game over: victory!',
  'gameOver.lose': 'Game over: defeat',
  'banner.win': 'Victory!',
  'banner.lose': 'Defeat',
  'banner.opponentWin': 'Opponent wins',
  'float.levelShort': '+{n} lvl',

  // --- Log ---
  'log.connected': 'Connected to server',
  'log.roomReturn': 'Returned to room {room}: you are {player}',
  'log.roomWaiting': 'You are in room {room}: you are {player}, waiting for an opponent',
  'log.roomJoined': 'You are in room {room}: you are {player}',
  'log.turn': 'Move: {action} · now {next} to move',
  'log.botTurn': 'AI turn: {actions} · now {next} to move',
  'log.finalBlow': 'Final blow: {actions}',
  'log.battleStarted': 'Battle started',
  'log.battleRound': 'Battle, round {round}: {actions}',
  'log.gameStartedRestart': 'New game{mode}, first move — {firstTurn}',
  'log.gameStarted': 'Game started{mode}: you are {player}, first move — {firstTurn}',
  'log.vsAiNote': ' (vs AI)',
  'log.stateGameOver': 'State restored: game over',
  'log.stateTurn': 'State restored: turn — {turn}',
  'log.disconnected': 'Connection to server lost',
  'log.gameOverBase': 'Game over',
  'log.gameOverWin': 'Game over: victory!',
  'log.gameOverMonsters': 'Game over: defeated by monsters',
  'log.gameOverOpponent': 'Game over: opponent wins',

  // --- Server errors (REJECT_MESSAGES) ---
  'reject.no_game': 'The game has not started yet',
  'reject.not_in_room': 'You are not in this room',
  'reject.wrong_phase': 'That action is not available right now',
  'reject.bad_action': 'Invalid action',
  'reject.animation_in_progress': 'Please wait for the animation to finish',
  'reject.not_your_turn': "It's your opponent's turn",
  'reject.out_of_bounds': 'The tile is outside the map',
  'reject.impassable': 'You cannot go there: the forest blocks the way',
  'reject.occupied': 'That tile is already occupied',
  'reject.too_far': 'Too far (maximum 5 tiles)',
  'reject.not_enough_moves': 'Not enough movement points',
  'reject.already_built': 'The barracks is already built',
  'reject.barracks_required': 'Build the barracks first',
  'reject.not_enough_gold': 'Not enough gold',
  'reject.color_taken': 'That color is already taken by your opponent — pick another one',
  'reject.reward_pending': 'Choose your chest reward first',
  'reject.no_pending_reward': 'No chest is open — nothing to choose',
  'reject.unknown_action': 'Unknown action',
  'reject.no_battle': 'There is no battle right now',
  'reject.no_current_unit': "It's not your squad's turn",
  'reject.not_your_unit': "That's not your squad",
  'reject.wrong_unit': 'Another squad is acting now',
  'reject.no_target': 'Invalid target',
  'reject.out_of_range': 'Target is out of attack range',
  'reject.unknown_spell': 'Unknown spell',
  'reject.mage_guild_required': 'The Mage Guild is required',
  'reject.already_hasted': 'This squad is already hasted',
  'reject.not_enough_mana': 'Not enough mana',
  'reject.auto_play_loop': 'Too many moves in a row — please try again',
  'reject.roomId is required': 'Enter a room code',
  'reject.room_already_started': 'A game in this room is already in progress',
  'reject.room_full': 'The room is full',
  'reject.already_in_room': 'You are already in this room',
  'reject.no_room': 'Room not found — create a new one',
  'reject.spectator_readonly': 'Spectator mode: actions are not available',
  'reject.unknown': 'Could not perform the action',
  'rejectBattle.too_far': 'Too far: the squad cannot move that far in one turn',

  // --- Smart button hints ---
  'hint.game_over': 'Game over',
  'hint.no_game': 'The game has not started yet',
  'hint.animation_in_progress': 'Wait for the animation to finish',
  'hint.battle': 'A battle is in progress',
  'hint.reward_pending': 'Choose your chest reward first',
  'hint.not_your_turn': "It's your opponent's turn",
  'hint.buildBarracks': 'Build the barracks first ({cost} gold)',
  'hint.mageGuildBuilt': 'The Mage Guild is already built',
  'hint.notEnoughGold': 'Not enough gold: need {cost}',

  // --- Log actions (ACTION_PHRASES) ---
  'action.end_turn': 'Turn ended',
  'action.build_barracks': 'Barracks built',
  'action.build_mage_guild': 'Mage Guild built',
  'action.recruit_pikeman': 'Pikeman recruited',
  'action.recruit_archer': 'Archer recruited',
  'action.recruit_cavalry': 'Cavalry recruited',
  'action.recruit_mage': 'Mage recruited',
  'action.choose_chest_reward': 'Chest reward chosen',
  'action.choose_skill': 'Skill chosen',
  'action.choose_color': 'Banner color chosen',
  'action.move_hero': 'Hero moves',
  'action.move': 'Squad moves',
  'action.attack': 'Attack',
  'action.defend': 'Defend (+2 defense)',
  'action.wait': 'Squad waits',
  'action.spell': 'Spell',
  'action.unknown': 'Action',
  'action.moveHeroTo': 'Hero moves to ({x},{y})',
  'action.moveTo': 'Squad moves to ({x},{y})',
  'action.rewardLevel': 'Chest reward: +1 level',
  'action.rewardGold': 'Chest reward: +300 gold',
  'action.reward': 'Chest reward',
  'action.colorChosen': 'Color chosen: {color}',
  'action.spellFireball': 'Fireball',
  'action.spellHeal': 'Heal',
  'action.spellLightning': 'Lightning',
  'action.spellHaste': 'Haste',

  // --- Rules (#rules-modal) ---
  'rules.title': 'Crown & Magic rules',
  'rules.closeAria': 'Close rules',
  'rules.closeTitle': 'Close',
  'rules.goalTitle': 'Goal and map',
  'rules.goal1': "<b>Goal:</b> destroy the opponent's army in battle. If your army is destroyed, the game is lost (if monsters destroy it in PvP, your opponent wins).",
  'rules.goal2': '<b>Map 24×18 tiles</b> (the screen shows a 16×12 window): the camera follows the hero, you can drag it with the mouse, and clicking the minimap moves the camera.',
  'rules.goal3': '<b>Fog of war:</b> you can see around your hero (4 tiles), your mines (2) and your town (3).',
  'rules.goal4': '<b>Movement:</b> 8 points per turn; one click moves at most 5 tiles, each tile travelled costs 1 point. Forest is impassable.',
  'rules.goal5': '<b>Mine:</b> move your hero onto it to capture it; it brings +100 gold at the end of each of your turns.',
  'rules.goal6': '<b>Chest:</b> choose +300 gold or +1 hero level (each level above the first gives +1 attack and defense to your soldiers in future battles).',
  'rules.townTitle': 'Town and recruitment',
  'rules.townIntro': 'The barracks costs <b>200 gold</b> (one per player). You cannot recruit without barracks; you can recruit at any time during your turn on the map while you have enough gold. The Mage Guild costs <b>250 gold</b>, is built after the barracks and unlocks second-circle spells.',
  'rules.colUnit': 'Unit',
  'rules.colCost': 'Cost',
  'rules.colHp': 'Health',
  'rules.colDamage': 'Damage',
  'rules.colAttack': 'Attack',
  'rules.colDefense': 'Defense',
  'rules.colSpeed': 'Speed',
  'rules.colRange': 'Range',
  'rules.townOutro': 'Health is the durability of one creature; damage is the base strike power; speed is how many tiles a squad can move per action; range is the distance from which it can attack.',
  'rules.battleTitle': 'Tactical battle',
  'rules.battle1': 'The field is 8×6. Squads act in initiative order: cavalry (9) → archer (8) → mage (7) → pikeman (6) → goblin (4). With equal initiative, the order is: attacker → defender → monsters.',
  'rules.battle2': 'Each squad performs one action per round: move, attack, cast a spell, defend or wait.',
  'rules.battle3': '<b>Retaliation:</b> a surviving squad retaliates once per round for free against a melee attack.',
  'rules.battle4': '<b>Archer in melee:</b> if an enemy is adjacent, the archer attacks only at melee range (range 1) and at half strength. The mage is not blocked and attacks at full strength.',
  'rules.battle5': '<b>Defend (+2):</b> +2 defense for the squad until the end of the round.',
  'rules.battle6': '<b>Fireball (3 mana):</b> removes 3 creatures from any enemy squad.',
  'rules.battle7': '<b>Heal (2 mana):</b> adds 2 creatures to your squad, but no more than it had at the start of the battle.',
  'rules.battle8': 'Mana: 9 at the start of the game and a maximum of 9; +2 for ending a turn on the map. The remaining mana carries over from battle to the map.',
  'rules.battle9': 'Victory in battle: the enemy has no squads left. Against a monster you return to the map and your turn continues; in PvP the game is over. If monsters destroy your squads, you lose (in PvP your opponent wins).',
  'rules.battle10': '<b>Mage Guild (250 gold):</b> the second town building after the barracks; it unlocks second-circle spells.',
  'rules.battle11': '<b>Lightning (4 mana):</b> removes 6 creatures from any enemy squad. <b>Haste (2 mana):</b> gives an allied squad +2 speed and +2 initiative until the end of the battle (once per squad).',
  'rules.footHint': 'Full rules in plain language are in rules.md. Close: ×, backdrop click or Esc.',
  'rules.ok': 'Got it',
  // --- Stage V1: Hall of Fame, titles and 8 achievements ---
  'profile.open': '🏆 Hall of Fame',
  'profile.openAria': 'Open the Hall of Fame',
  'profile.hallTitle': '🏆 Hall of Fame',
  'profile.close': 'Close the Hall of Fame',
  'profile.nameLabel': 'Commander name',
  'profile.namePlaceholder': 'Name (up to 20 characters)',
  'profile.save': 'Save name',
  'profile.saved': 'Name saved',
  'profile.rankLine': '{title} · {wins} wins · {achievements}/{total} achievements',
  'profile.winsShort': '{wins} wins',
  'profile.achievementsShort': '{achievements}/{total} achievements',
  'profile.achievementsTitle': 'Achievements',
  'profile.leaderboardTitle': 'Hall of Fame leaderboard (Top-10)',
  'profile.leaderboardEmpty': 'Nobody has written their name in the annals yet',
  'profile.you': 'you',
  'profile.idLabel': 'Profile ID',
  'profile.copyId': 'Copy ID',
  'profile.idCopied': 'Profile ID copied',
  'profile.achievementToast': '🏆 Achievement unlocked: {titles}',
  'profile.hint': 'Wins and achievements are counted by the server — they cannot be faked from the client.',
  'profile.closeButton': 'Close',
  // --- Stage V2: moving a profile by key and sync status ---
  'profile.bindLabel': 'Attach an ID from another device',
  'profile.bindPlaceholder': 'Paste the profile ID',
  'profile.bindApply': 'Apply',
  'profile.bindApplied': 'Profile attached — syncing with the server',
  'profile.bindInvalid': 'Profile ID must be a non-empty string of up to 64 characters',
  'profile.bindSame': 'This is already your current profile ID',
  'profile.syncing': 'Syncing with the server...',
  'profile.synced': 'Profile is in sync with the server',
  'title.recruit': 'Recruit',
  'title.pathfinder': 'Pathfinder',
  'title.warlord': 'Warlord',
  'title.commander': 'Commander',
  'title.grand_marshal': 'Grand Marshal',
  'achievement.first_blood.name': 'First Blood',
  'achievement.first_blood.desc': 'Win your first game',
  'achievement.veteran_slayer.name': 'Veteran Slayer',
  'achievement.veteran_slayer.desc': 'Defeat the Hard AI',
  'achievement.relic_hunter.name': 'Relic Hunter',
  'achievement.relic_hunter.desc': 'Win with 4 artifacts collected',
  'achievement.archmage.name': 'Archmage',
  'achievement.archmage.desc': 'Win with a Mage Guild built',
  'achievement.flawless.name': 'Flawless Tactician',
  'achievement.flawless.desc': 'Win a battle without losing a single creature',
  'achievement.explorer.name': 'Trailblazer',
  'achievement.explorer.desc': 'Win on a random map',
  'achievement.arena_champion.name': 'Arena Champion',
  'achievement.arena_champion.desc': 'Defeat a live opponent in PvP',
  'achievement.crown_legend.name': 'Crown Legend',
  'achievement.crown_legend.desc': 'Win 10 games',
};

export const DICTIONARIES = Object.freeze({ ru: Object.freeze(RU), en: Object.freeze(EN) });

// id кнопок из BUTTON_LABELS (messages_ru.js) → ключи словаря i18n.
export const BUTTON_LABEL_KEYS = Object.freeze({
  'end-turn': 'button.endTurn',
  'build-barracks': 'button.buildBarracks',
  'build-mage-guild': 'button.buildMageGuild',
  'recruit-pikeman': 'button.recruitPikeman',
  'recruit-archer': 'button.recruitArcher',
  'recruit-cavalry': 'button.recruitCavalry',
  'recruit-mage': 'button.recruitMage',
  'wait-btn': 'button.wait',
});

let currentLanguage = null;

function browserStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch (err) {
    /* localStorage может быть запрещён (приватный режим/политики) */
  }
  return null;
}

function browserNavigator() {
  try {
    if (typeof window !== 'undefined' && window.navigator) return window.navigator;
  } catch (err) {
    /* ignore */
  }
  return null;
}

/**
 * Языковой тег ('en-US', 'ru_RU', 'zh-CN') → поддерживаемый код ('en' | 'ru') или null.
 * Плановые zh/es в SUPPORTED_LANGUAGES не входят — до добавления словарей вернут null.
 */
export function normalizeLanguage(tag) {
  if (typeof tag !== 'string') return null;
  const raw = tag.trim().toLowerCase().replace(/_/g, '-');
  if (!raw) return null;
  const base = raw.split('-')[0];
  return SUPPORTED_LANGUAGES.includes(base) ? base : null;
}

export function isSupportedLanguage(tag) {
  return normalizeLanguage(tag) !== null;
}

export function readStoredLanguage(storage) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return null;
    return normalizeLanguage(storage.getItem(LANGUAGE_STORAGE_KEY));
  } catch (err) {
    return null;
  }
}

export function saveStoredLanguage(language, storage) {
  const normalized = normalizeLanguage(language);
  if (!normalized) return null;
  try {
    if (storage && typeof storage.setItem === 'function') {
      storage.setItem(LANGUAGE_STORAGE_KEY, normalized);
    }
  } catch (err) {
    /* ignore */
  }
  return normalized;
}

// Язык по браузеру: 'ru' только если navigator.language начинается с 'ru'
// ('ru', 'ru-RU', 'ru_RU'); любая другая локаль (en-US, de-DE, zh-CN, uk-UA…)
// даёт 'en'. Если у navigator нет ни language, ни languages — null (решает вызывающий).
export function matchNavigatorLanguage(nav) {
  if (!nav || typeof nav !== 'object') return null;
  let tag = typeof nav.language === 'string' ? nav.language : '';
  if (!tag.trim() && Array.isArray(nav.languages)) {
    for (const item of nav.languages) {
      if (typeof item === 'string' && item.trim()) {
        tag = item;
        break;
      }
    }
  }
  if (!tag.trim()) return null;
  return normalizeLanguage(tag) === 'ru' ? 'ru' : FALLBACK_LANGUAGE;
}

/**
 * Выбор языка: сохранение в localStorage (cm:lang) → язык браузера → ru/en.
 * Браузер есть: 'ru' для локалей ru-*, 'en' для всех остальных.
 * Браузера нет (Node, тесты): остаётся DEFAULT_LANGUAGE ('ru') — прежнее поведение.
 * options.storage / options.navigator можно подменить в тестах (в т.ч. null).
 */
export function detectLanguage(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const storage = Object.prototype.hasOwnProperty.call(opts, 'storage') ? opts.storage : browserStorage();
  const nav = Object.prototype.hasOwnProperty.call(opts, 'navigator') ? opts.navigator : browserNavigator();
  const stored = readStoredLanguage(storage);
  if (stored) return stored;
  if (!nav || typeof nav !== 'object') return DEFAULT_LANGUAGE;
  return matchNavigatorLanguage(nav) || FALLBACK_LANGUAGE;
}

export function getLanguage() {
  if (!currentLanguage) currentLanguage = detectLanguage();
  return currentLanguage;
}

export function setLanguage(language, options = {}) {
  const normalized = normalizeLanguage(language);
  if (!normalized) return getLanguage();
  currentLanguage = normalized;
  const opts = options && typeof options === 'object' ? options : {};
  if (opts.persist !== false) {
    const storage = Object.prototype.hasOwnProperty.call(opts, 'storage') ? opts.storage : browserStorage();
    saveStoredLanguage(normalized, storage);
  }
  return currentLanguage;
}

// Сброс кэша выбранного языка (для тестов и повторного автоопределения).
export function resetLanguage() {
  currentLanguage = null;
}

export function dictionaryFor(language) {
  const code = normalizeLanguage(language) || getLanguage();
  return DICTIONARIES[code] || DICTIONARIES[DEFAULT_LANGUAGE];
}

export function hasKey(language, key) {
  const dict = dictionaryFor(language);
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(dict, key);
}

/**
 * Перевод по ключу с подстановкой {name}. Неизвестный ключ → фолбэк на ru → сам ключ.
 * @param {string} key
 * @param {Record<string, unknown>} [params]
 * @param {string} [language] - явный язык (по умолчанию текущий getLanguage())
 */
export function t(key, params = {}, language = null) {
  const code = normalizeLanguage(language) || getLanguage();
  const dict = DICTIONARIES[code] || DICTIONARIES[DEFAULT_LANGUAGE];
  let template;
  if (dict && Object.prototype.hasOwnProperty.call(dict, key)) template = dict[key];
  if (template === undefined) {
    const fallback = DICTIONARIES[DEFAULT_LANGUAGE];
    template = fallback && Object.prototype.hasOwnProperty.call(fallback, key) ? fallback[key] : key;
  }
  if (typeof template !== 'string') return String(template);
  if (!params || typeof params !== 'object') return template;
  return template.replace(/\{(\w+)\}/g, (match, name) => {
    if (!Object.prototype.hasOwnProperty.call(params, name)) return match;
    const value = params[name];
    return value === undefined || value === null ? match : String(value);
  });
}

/**
 * Применить переводы к DOM-элементам с атрибутами:
 *   data-i18n="key"            → textContent
 *   data-i18n-html="key"       → innerHTML (доверенные строки словаря)
 *   data-i18n-prefix="key"     → первый непустой текстовый узел (для «Золото: <span>…»)
 *   data-i18n-title="key"      → title
 *   data-i18n-aria-label="key" → aria-label
 *   data-i18n-placeholder="key"→ placeholder
 * Без root (или без querySelectorAll) безопасно ничего не делает.
 */
export function applyI18n(root, language = null) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  const code = normalizeLanguage(language) || getLanguage();
  const all = (selector) => Array.from(root.querySelectorAll(selector));
  for (const el of all('[data-i18n]')) el.textContent = t(el.getAttribute('data-i18n'), {}, code);
  for (const el of all('[data-i18n-html]')) el.innerHTML = t(el.getAttribute('data-i18n-html'), {}, code);
  for (const el of all('[data-i18n-title]')) el.setAttribute('title', t(el.getAttribute('data-i18n-title'), {}, code));
  for (const el of all('[data-i18n-aria-label]')) {
    el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria-label'), {}, code));
  }
  for (const el of all('[data-i18n-placeholder]')) {
    el.setAttribute('placeholder', t(el.getAttribute('data-i18n-placeholder'), {}, code));
  }
  for (const el of all('[data-i18n-prefix]')) {
    const text = t(el.getAttribute('data-i18n-prefix'), {}, code);
    const nodes = el.childNodes || [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node && node.nodeType === 3 && String(node.nodeValue || '').trim() !== '') {
        node.nodeValue = text;
        break;
      }
    }
  }
}
