# Crown & Magic — архитектура и технический лог

> Технический справочник проекта: протокол Socket.IO, схемы `GameState` / `BattleState`, журнал разработки ступеней A–J, детали реализации и ограничения. Пользовательская презентация игры — в [README.md](README.md).

---

## Heroes MVP (этап 0)

**Этап 0 (MVP) завершён.**

Этап 0 — минимальная играбельная версия браузерной пошаговой стратегии в стиле Heroes of Might and Magic для двух игроков в одной комнате: карта приключений 16×12 с двумя героями, лесами, шахтами, городами и нейтральными монстрами; поочерёдные ходы, перемещение героя, захват шахт и доход, постройка казармы и найм пикинёров; пошаговый бой 8×6 с нейтральным монстром, победа и поражение в бою; блокировка на анимацию (`animationLock`) с подтверждениями `animation_complete` и таймаутом. Дополнительно реализованы ступень A (переподключение по `sessionId`), ступень B (файл-снапшот комнат — партия переживает перезапуск сервера), ступень C (кэш фона, hover-подсказки, частицы/тряска/баннеры, синтезированный звук, UI-полировка) и ступень D (бой p1 против p2, инициатива и очередь хода, стрелки, заклинание fireball, победа в партии по гибели героя — см. раздел «Ступень D»), а также ступень E (шаги E1–E6: автотесты `npm test`, сокет-интеграция, финальный удар `finalBattle`, единая таблица юнитов и формула урона, второе заклинание `heal` и мана героя на карте, смешанные отряды нейтралов — см. разделы «… — ступень E, шаг E1…E6»). Ступень F (вариант C — классический визуал и UX без правок сервера): шаг F1 добавляет панель героя (векторный портрет, армия, золото, шахты и доход) и Canvas-миникарту 16×12, шаг F2 — детализированные спрайты юнитов, мини-иконки в очереди хода и панели героя, детальный портрет/миникарту/объекты карты и детерминированную idle-анимацию юнитов в бою, шаг F3 — клиентский туман войны (три состояния тайлов, обзор от героя/своих шахт/стартового города, память разведанного в `sessionStorage`, снятие тумана при `gameOver`) — см. разделы «Панель героя и миникарта — ступень F, шаг F1», «Спрайты, иконки и idle-анимации — ступень F, шаг F2» и «Туман войны — ступень F, шаг F3». Шаги **G1.1–G1.3** (шаг **G1** ступени G закрыт) добавляют очки перемещения героя (`hero.movePoints`, `MOVE_RANGE = 5`, `MAX_MOVE_POINTS = 8`), их UI-индикатор `Шаги: X/8` в панели героя и подсветку карты/hover-радиус по остатку очков, а также цвета игроков (`players[].color`, действие `choose_color`, палитра `blue`/`red`/`green`/`gold`, рендер цветов из `state`); UI-выбор цвета — в следующих шагах. См. разделы «Цвета игроков — шаг G1.2 (ступень G)» и «Очки перемещения героя — шаг G1.3 (ступень G, G1 закрыт)». Ступень G4 добавляет стартовый экран лобби (коды комнат `cm-XXXX`, input/«Создать комнату»/«Войти», ссылка-приглашение, палитра цветов знамён, «Новая игра»), кнопки `recruit_cavalry`/`recruit_mage` (H1), сундуки и уровень героя (H2). Ступень H, шаг H3 — большая карта 24×18 (432 тайла, 6 шахт, 4 сундука, 12 монстров, включая отряды с `cavalry`/`mage`), камера-окно 16×12 (512×384) с автоцентрированием/перетаскиванием и кликом по миникарте 192×144 (рамка вьюпорта 128×96), туман на 432 клетки; UX-фикс лобби (код комнаты остаётся в поле, явное сообщение об отказе, очистка `?room=`, лог `[lobby] rejected join` на сервере) — см. раздел «Большая карта 24×18 и камера — ступень H, шаг H3» и «Лобби, коды комнат, цвета и переподключение — ступень G4 (полные правила)».

- Backend: Node.js 20+, Express 4, Socket.IO 4 (CommonJS).
- Frontend: чистый HTML + CSS + JavaScript (ES modules), Canvas 2D; без TypeScript и сборщиков.
- Состояние игры: plain-объекты в памяти сервера; ступень B добавляет файл-снапшот `data/rooms.json` (без БД и Redis).
- Зависимости: только `express` и `socket.io`.

## Запуск

```powershell
cd C:\Users\1\Documents\TBS\homework
npm install
node server/server.js
```

Открыть два окна браузера: `http://localhost:3000/` — в первом нажать **«Создать комнату»**, скопировать ссылку-приглашение и открыть её во втором окне (обычное + инкогнито — надёжнее всего; два обычных окна тоже подходят, т.к. `sessionId` живёт в `sessionStorage` и у каждой вкладки свой). Можно открыть и одинаковый новый код в двух свежих окнах: `http://localhost:3000/?room=test`, но только если партия в комнате `test` ещё не начиналась (иначе см. «Лобби, коды комнат, цвета и переподключение — ступень G4 (полные правила)»: новый игрок получит `room_already_started`, а старая вкладка продолжит игру).

- Первое окно получает `playerId: "p1"` и ждёт второго игрока (`room_joined { waiting: true }`).
- Второе окно получает `playerId: "p2"`, после чего обоим уходит `game_start { state }` с начальным состоянием.
- Обновление страницы (F5) в одном из окон возвращает его в тот же слот: `room_joined { reconnected: true }` и `state_sync { state }` (см. «Переподключение (ступень A)»).
- Порт задаётся переменной окружения `PORT` (по умолчанию 3000): `$env:PORT=3100; node server/server.js`.
- Ступень B (персистентность): комнаты сохраняются в `data/rooms.json` и переживают перезапуск сервера. Переопределения: `$env:SNAPSHOT_PATH='C:\tmp\rooms.json'`, `$env:SNAPSHOT_DEBOUNCE_MS=300`, `$env:SNAPSHOT_DISABLED='1'` (выключить снапшот), `$env:GRACE_MS=60000` (грейс-период возврата).
- Вместо `node server/server.js` можно использовать `npm start`.

## Как играть

Простые и полные правила для игроков (понятные даже ребёнку 11 лет) — в отдельном файле **[`rules.md`](rules.md)**. Ниже — техническое описание для разработчиков.

- Панель «Статус» показывает: плашку хода («Твой ход» — зелёная, «Ход соперника» — серая; до старта — «Ожидание…», после `game_over` — «Игра окончена»), `Ты` (ваш `playerId`), `Ход` (чей сейчас ход), `Gold`, `Герой` (координаты), `Владеет шахт`, `Казарма` (`да` / `нет`), `Ходов сделано` (значение `state.actionSeq`), `Мана` (ступень E5: в бою — мана боя `battle.mana[игрок]`, на карте — мана героя `hero.mana`; значение подсвечивается при изменении).
- **Панель «Герой»** (ступень F, шаг F1): векторный портрет в цвете игрока (`p1` — синий, `p2` — красный по умолчанию; с шага G1.2 цвета берутся из `state.players[].color` — `blue`/`red`/`green`/`gold`, до старта — серый), бейдж владельца, `Gold`, `Шахт` (число своих шахт), `Доход` (`+100 / ход` за каждую свою шахту — UI-хинт, синхронный с `MINE_INCOME` сервера), `Шаги` (шаг G1.3: `X/8` — остаток очков перемещения героя `hero.movePoints`; показывается только в фазе `adventure`, в бою, после `gameOver` и до старта — `—`), список стеков армии с мини-иконками (ступень F2), подписями (`Пикинёр`, `Стрелок`, `Гоблин`) и суммой `Всего: N`. Вне боя армия берётся из `hero.army`, в бою — из `state.battle.units` своей стороны (актуальные потери, пометка «в бою — текущие потери»). Рядом — **миникарта 24×18** (Canvas 192×144, клетка 8×8 px; шаг H3: клик по миникарте переносит камеру, поверх маркеров рисуется рамка вьюпорта 128×96): трава, лес, шахты с полоской владельца, города, монстры, сундуки, оба героя (свой — поверх, с доп. кольцом; герой соперника — только на видимой клетке, ступень F3); во время проезда героя маркер плавно едет вместе с ним. Панель и миникарта обновляются на каждом `state_update`/`battle_update` и при `state_sync` (F5) и учитывают туман войны (F3). Сама карта приключений показывается через камеру-окно 16×12 тайлов (512×384): камера следует за своим героем, её можно перетаскивать мышью (порог `MAP_DRAG_THRESHOLD = 6` px) или кликом по миникарте (шаг H3).
- **End turn** — завершить ход: +100 gold за каждую шахту, которой вы владеете, **+2 маны герою** (ступень E5, не выше `START_MANA = 9`), ход переходит сопернику. В фазе боя, в чужой ход и после `game_over` кнопка неактивна и ничего не отправляет.
- Клик по карте в свой ход (фаза `adventure`) — `move_hero` на выбранный тайл: не дальше `min(остаток очков, 5)` клеток по манхэттену, лес непроходим. Шаг G1.1: у героя 8 очков перемещения на ход (`hero.movePoints`, `MAX_MOVE_POINTS = 8`), каждый переход тратит расстояние до цели (включая заход на монстра или героя соперника), `End turn` восстанавливает 8; остаток показывается в панели «Герой» строкой `Шаги: X/8` (шаг G1.3). Ступень D: тайл с героем соперника — валидная цель, заход на него запускает PvP-бой (рамка под курсором красная, как и над монстром). Доступные тайлы подсвечены светлым квадратом, а рамка/курсор `pointer` при наведении — только в пределах остатка очков (шаг G1.3: `min(остаток, 5)`); монстр и герой соперника в этом радиусе тоже подсвечиваются. Клик отправляет `move_hero` как раньше — окончательно проверяет сервер (`too_far` / `not_enough_moves`). Заход на шахту делает её вашей (флажок владельца в углу тайла).
- **Туман войны** (ступень F, шаг F3): карта и миникарта показывают три состояния тайлов — `unseen` (неразведано: только тьма), `explored` (разведано: ландшафт, шахты и города видны под затемняющей вуалью, монстры и герой соперника скрыты), `visible` (видимо: полный вид). Обзор — ромб Манхэттена вокруг своего героя (радиус 4), своих шахт (2) и своего стартового города (3). Разведанное запоминается в `sessionStorage` вкладки (`tbs:fog:<roomId>:<playerId>`) и переживает F5/реконнект; новая партия (`game_start`) память сбрасывает; при `gameOver` туман снимается полностью у обоих игроков. На скрытом монстре или герое соперника нет красной «атакующей» рамки и `hover.attack`, но ход в туман (белая рамка и клик) разрешён — окончательно проверяет сервер. Ступень E6: в центре карты стоят два смешанных отряда нейтралов — охрана шахты (8,3) и стража прохода (8,5) (в H3 добавлены зеркальные пары (15,14) и (15,12)); на тайле отряда рисуется иконка его первого стека и бейдж с суммарным числом существ (`7` и `8`), в бою против такого тайла появляется несколько нейтральных стеков, и каждый ходит по очереди инициативы.
- **Build Barracks (-200)** — построить казарму (одну на игрока); **Recruit pikeman (-50)** — нанять одного пикинёра (нужна казарма); **Recruit archer (-100)** — нанять одного стрелка (нужна казарма; ступень D). Оба действия доступны в любой момент своего хода в фазе `adventure`; в бою, в чужой ход и после `game_over` кнопки неактивны и ничего не отправляют. По gold кнопки не дизейблятся — отказы приходят с сервера.
- В бою (панель «Бой», сетка 8×6): клик по пустой клетке в радиусе хода юнита (3) — `move`, клик по врагу в радиусе атаки (у пикинёра и гоблина 1, у стрелка 3; враг в радиусе обведён красной рамкой) — `attack`, кнопка **Wait** — пропустить действие юнита; кнопка **«Оборона (+2)»** (ступень G2) — `defend`: +2 к защите до начала следующего хода этого отряда (маркер — синий щит в углу клетки). Ступень G2 в бою: выживший стек 1 раз за раунд автоматически отвечает на первую ближнюю атаку по нему (ответный удар, в журнале — второй удар во второй половине анимации); стрелок, рядом с которым (манхэттен 1) стоит живой враг, заблокирован в ближнем бою — стрелять на дистанцию не может (красная рамка и hover-радиус сужаются до 1 клетки, в углу клетки — перечёркнутый кружок), а бьёт вплотную вполсилы. Кнопки заклинаний (ступень E5): **Огненный шар (3)** — 3 маны, 3 урона по вражескому стеку; **Лечение (2)** — 2 маны, +2 к `count` своего стека (не выше `initialCount`). Кнопка включает режим выбора цели: в режиме файрбола враги подсвечены оранжевым, в режиме лечения свои стеки — зелёным (подсветка хода/атаки при этом скрыта), клик по подходящей цели кастует, клик мимо отменяет режим; рядом с кнопками — подпись «Мана: N». Клик по своему юниту вне режима заклинания ничего не отправляет. Юниты (ступень F2) — детализированные векторные спрайты: пикинёр (кираса, щит, копьё, шлем с плюмажом), стрелок (капюшон, колчан, лук), гоблин (уши, клыки, дубина); внизу клетки — тёмная плашка с числом `count` и рамкой цветом владельца; текущий юнит обведён белым, его клетка подсвечена. В бою без активных анимаций юниты легко «дышат» (idle-анимация; при `prefers-reduced-motion` — статичный кадр). Над полем — полоса очереди хода (`#battle-order`: «Раунд N» + чипы юнитов в порядке инициативы с мини-иконками, текущий подсвечен); в панели «Статус» — строка «Мана». Ходы нейтральных юнитов (включая стрелков) сервер отыгрывает автоматически; в PvP-бою каждый игрок ходит своими юнитами по очереди инициативы.
- Клиент не отправляет действия в чужой ход, после `game_over` и во время анимации; кнопки визуально `disabled`, когда действие недоступно (UI-хинт). Окончательную проверку всегда делает сервер. Отказ показывается в логе окна как `ОТКАЗ: <reason>` и не меняет состояние.
- **Цвета игроков** (шаг G1.2): `state.players[].color` — `blue` | `red` | `green` | `gold` (по умолчанию `p1` — `blue`, `p2` — `red`; старые снапшоты без `color` трактуются так же). Цвета используются в отрисовке: герои и флаги шахт на карте, полоски шахт и маркеры героев на миникарте, портрет, спрайты, рамки плашек числа существ, мини-иконки и inline-цвета чипов очереди/плашки владельца. Сменить цвет на сервере можно действием карты `choose_color { color }` в свой ход в фазе `adventure` (без траты очков движения; цвет, занятый соперником, → `color_taken`). Ступень G4 добавляет палитру цветов в лобби: до входа в комнату выбор запоминается локально и уходит на сервер при входе, после входа — событием `choose_color`; цвет соперника в палитре заблокирован (`disabled`), причина отказа `color_taken` показывается подсказкой «Этот цвет уже занят соперником — выберите другой.». Полные правила — в разделе «Лобби, коды комнат, цвета и переподключение — ступень G4 (полные правила)» и в простых правилах для игроков [`rules.md`](rules.md).
- После каждого `state_update` / `battle_update` сервер ставит `animationLock` (см. ниже), а клиент подтверждает `animation_complete` по завершении реальной анимации (150–1250 мс, см. «Полировка (шаг 10)»). Пока идёт анимация, кнопки неактивны и клики по canvas игнорируются; дождитесь, пока кнопки снова станут активными. При обычном темпе `animation_in_progress` не приходит.
- В логе окна отображаются события (`connected`, `room_joined`, `game_start`, `state_update`, `battle_update`, `state_sync`, `room_colors`, `game_over`, `ОТКАЗ: ...`); в консоли сервера — строки `[socket]`, `[lobby]`, `[action]`, `[battle]`, `[animation]`. Для отладки из DevTools доступен `window.socket`.

### Полный сценарий игры (от старта до game_over)

Два игрока в одной комнате (обычное окно + инкогнито), адрес http://localhost:3000/?room=test.

1. **Старт.** Оба окна видят карту 24×18 (окно камеры 16×12 тайлов = 512×384, центрировано на своём герое): 8 forest, 6 mine, 12 monster (одиночные, смешанные отряды и H3-отряды с кавалерией и магом), 4 chest, 2 town, герой p1 (синий) на (1,1), герой p2 (красный) на (22,16). Панель: Gold 500, Казарма нет, Ходов сделано 0, Ход p1; в панели «Герой» — `Шаги: 8/8` (шаг G1.3).
2. **Экономика.** p1: Build Barracks (-200) → Gold 300, Казарма да; Recruit pikeman (-50) → Gold 250, армия 11. End turn → Ход p2. p2: Build Barracks → Gold 300; Recruit pikeman → Gold 250. End turn.
3. **Захват шахты.** p1 идёт на (3,4) (mine) → Владеет шахт 1, синяя обводка. End turn → Gold p1 350 (250 + 100). p2 End turn → снова ход p1.
4. **Бой (победа).** p1 идёт на монстра (4,2) → фаза battle, сетка 8×6: pikeman 11 на (0,3), goblin 3 на (7,3). p1: move (3,3) → goblin авто-идёт на (4,3), round 2. p1: attack goblin → goblin удалён, attacker_wins. Возврат на карту: герой p1 на (4,2), монстр с тайла исчез, армия 11.
5. **Второй бой (поражение).** Для проверки поражения временно поменять в engine.js MONSTER_TILES count у одного монстра на 20, перезапустить сервер, в новой комнате дойти до него, сыграть бой до game_over (пикинёры гибнут) → game_over { winnerId: "neutral" }, в обоих окнах «Игра окончена: neutral», клики не шлют action. После проверки вернуть count.
6. **Завершение.** После победы p1 в бою p2 продолжает ходить; партия может длиться до захвата всех шахт/монстров. Явного условия «победа в партии» в MVP нет — gameOver наступает только при поражении в бою.

Примечание: между действиями в этом сценарии нужно дожидаться окончания анимации (кнопки снова станут активными, и оба клиента отправят `animation_complete`). Поражение в п. 5 удобно также проверить без правки `engine.js`: в новой комнате зайти на монстра (4,2) и нажимать **Wait**, дожидаясь окончания каждой анимации (включая ходы goblin), пока goblin не уничтожит всех пикинёров (10 → 7 → 4 → 1 → 0).

## Структура проекта

```
homework/
  server/
    server.js         # Express + Socket.IO: точка входа, транспорт событий, animationLock, проводка персистентности; G4: room_colors/choose_color/restart_game; H3: логи отказов join_room ([lobby] rejected join ...); I3: комнаты «Против ИИ» (vsAi в join_room/room_joined/game_start), runBot/emitBotEvent (автоход бота p2 после animation_complete/таймаута/реконнекта), логи [ai] ...
    rooms.js          # комнаты в памяти: joinRoom, leaveRoom, markDisconnected, deleteRoom, listRooms, getRoom, exportRooms, importRooms; G4: цвета знамён (roomColors, chooseColor), restartRoom; I3: vsAi-комната (бот p2: isAi, connected, socketId null), markDisconnected/reap и снапшот не ждут бота
    persistence.js    # ступень B: файл-снапшот комнат (load/save, debounce, atomic tmp+rename)
    stats.js          # ступени K1+N1: статистика завершённых партий (init/recordGame/getStats); файл по умолчанию — os.homedir()/.crown-and-magic/stats.json (вне Git-репозитория, STATS_PATH переопределяет), атомарно tmp+rename; миграция из старого data/stats.json (LEGACY_FILE_PATH); формат v2: totalFinished, pvpFinished, aiHumanWins, aiBotWins, p1Wins, p2Wins, winsByColor { blue, red, green, gold }, totalTurns + вычисляемый avgTurns; v1 читается без потерь, disabled при SNAPSHOT_DISABLED=1
    profiles.js       # ступень V1: мраморное хранилище профилей полководцев (init/syncProfile/recordWin/recordFlawless/getLeaderboard); файл os.homedir()/.crown-and-magic/profiles.json (PROFILES_PATH, SNAPSHOT_DISABLED=1 — только память), атомарно tmp+rename; профиль: name (до 20 символов), winsTotal, winsHardAi, winsPvp, winsRandomMap, maxArtifactsInWin, flawlessWins, mageGuildWins, unlocked, updatedAt; титулы TITLE_TIERS (recruit/pathfinder/warlord/commander/grand_marshal), 8 достижений ACHIEVEMENT_IDS, Доска почёта getLeaderboard(10) только из публичных полей (profileId, name, winsTotal, achievements, title); isFlawlessBattle(finalBattle)
    engine.js         # чистая логика карты и состояния: createInitialState, applyAction, finishBattle (H3: MAP_WIDTH 24, MAP_HEIGHT 18 — 432 тайла, 6 шахт, 4 сундука, 12 монстров включая cavalry/mage; E5: hero.mana и +2 маны за end_turn; E6: MONSTER_TILES со stacks — смешанные отряды; G1.1: MOVE_RANGE 5, MAX_MOVE_POINTS 8, hero.movePoints, not_enough_moves; G1.2: players[].color, PLAYER_COLORS, choose_color, applyChooseColor, color_taken; N1: state.turnNumber — старт 1, +1 в applyEndTurn, фолбэк для старых снапшотов)
    battle.js         # чистая логика боя: createBattle, applyBattleAction, autoPlayNeutral, normalizeBattle (D); UNIT_TYPES + calcDamage (E4); SPELLS (fireball + heal) и мана героя (E5); monsterStacks (E6: { type, count } | { stacks }); G2: ответный удар (retaliated), ближний бой стрелков (isBlockedInMelee, effectiveRange, удар вполсилы), действие defend (+DEFEND_BONUS к защите); G3: topHp юнита (makeUnit, фолбэк в normalizeBattle, heal поднимает до hp)
    ai.js             # ступень I (I1/I2): боевой ИИ p2 (chooseAiAction, runAiBattleTurn: заклинания, добивание, defend) и стратегический ИИ на карте (chooseAiAdventureAction, runAiBattlePhase, runAiAdventureTurn, unitPower/stackPower/armyPower/monsterPower, AI_RECRUIT_ORDER, AI_CHEST_GOLD_THRESHOLD); чистая логика без сокетов
    ai_turn.js        # ступень I3: чистый оркестратор хода бота — advanceBotTurn(state) → { ok, events } (state_update с botActions/finalBattle, battle_update, game_over); без сокетов, таймеров и Math.random
  public/
    index.html        # разметка: лобби (#lobby: код комнаты, создать/войти, приглашение, палитра цветов), карта, поле боя (Wait / Оборона (+2) / Огненный шар / Лечение + мана; кнопка #defend-btn — G2), панель героя и миникарта (F1), строка «Шаги: X/8» (#hero-move-points, G1.3), полоски HP/маны героя и маны в бою (G3: #hero-hp-*, #hero-mana-*, #battle-mana-bar/fill), статус с плашкой хода, лог, кнопка звука, баннер, панель награды сундука (H2), #restart-btn (G4)
    style.css         # стили: панели, плашка хода, disabled-кнопки, лог, звук, баннер, панель героя и миникарта (F1), иконки очереди и армии (F2), reduced-motion, полоски HP/маны и стеков (G3: .hero-vitals, .stat-bar*, .army-hp, .battle-mana-wrap)
    client.js         # Socket.IO, diff-анимации/эффекты, hover, звук, рендер панелей, G4: лобби (enterRoom, палитра, ссылка-приглашение, «Новая игра»), H3-фикс лобби: lobbyNotice, roomRejectedMessage, clearRoomQuery (history.replaceState + stripRoomFromLocation), код комнаты остаётся в поле; renderHeroPanel (F1), idle-цикл боя и кэш очереди с иконками (F2), туман войны: память sessionStorage и скрытие hover-атаки (F3), цвета игроков из state: fx.playerColors, ключи кэша, inline-цвета, портрет (G1.2), строка «Шаги» и hover-радиус MAP_MOVE_RANGE по остатку очков (G1.3), кнопка «Оборона», hover-радиус боя по effectiveAttackRange и ступенчатая анимация ответного удара (G2), G3: syncCanvasBuffers/watchCanvasScale (DPR, resize, ResizeObserver), canvasPoint по logicalSizeOf, полоски HP/маны (paintStatBar), tbsDebug.canvasScale, animation_complete; H3: camera/cameraFree, перетаскивание карты (порог MAP_DRAG_THRESHOLD 6, подавление клика после drag), handleMinimapClick, автоцентрирование cameraForHero, мировые координаты клика/hover (point.px + camera.x), tbsDebug.camera
    fog.js            # ступень F (F3): чистая клиентская модель тумана войны — обзор (герой 4 / своя шахта 2 / свой город 3), mergeExplored, fogViewFor, cellFog, сериализация и безопасная работа с sessionStorage; без DOM, Math.random и времени; H3: 432 клетки, старые 192-символьные записи безопасно сбрасываются
    render_map.js     # векторная карта на Canvas 2D: кэш фона, hover, частицы, floaters; E6: стеки охраны и бейдж смешанного отряда; F2: замок, шахта со штольней, стражи-гоблин/стрелок; F3: слой тумана (тьма/вуаль), скрытие монстров и героя соперника; G1.2: палитры из state (герои, флаги шахт, подпись кэша с цветами и владельцем); G1.3: isReachable(hero, tile) — радиус min(availableMovePoints(hero), MOVE_RANGE); G3: логические 512×384, applyCanvasScale по canvasScaleOf, фон-кэш в масштабе (ключ @scale); H3: камера 16×12 (VIEW_WIDTH 512, VIEW_HEIGHT 384, MAP_TILE_SIZE 32), clampCamera/cameraForHero, fx.camera {x, y}, offscreen мира 768×576×scale, translate(-cam.x, -cam.y + viewOffset), мировые координаты hover
    render_battle.js  # векторное поле боя: кэш сетки, hover, частицы, баннер, тряска; F2: спрайты unit_art.js, плашка числа существ, fx.timeMs; G1.2: fx.playerColors для спрайтов и рамок плашек; G2: подсказки атаки по effectiveAttackRange, маркеры «Оборона» (щит) и заблокированного стрелка; G3: логические 512×384 с applyCanvasScale, сетка-кэш в масштабе, полоска HP стека (drawStackHpBar) над плашкой
    battle_plan.js    # ступень E (E3): чистый diff боя и план анимации (+ heals в E5; без DOM, без Math.random; тестируется в Node); G2: DEFEND_BONUS, isBlockedInMelee, effectiveAttackRange, пометка ответного удара (hit.retaliation / hasRetaliation)
    fx.js             # ступень C: детерминированные частицы/тряска/easing (без DOM, без Math.random)
    audio.js          # ступень C: WebAudio-синтез SFX + mute в localStorage
    lobby_view.js     # ступень G4: чистый модуль лобби — ROOM_CODE_*, isValidRoomCode, normalizeRoomCode, roomCodeFromBytes, generateRoomCode, inviteUrl, paletteView, COLOR_LABELS; H3: roomRejectedMessage, stripRoomFromLocation; без DOM, Math.random и времени
    reward_view.js    # H2: чистая view-model панели награды открытого сундука (getRewardView, CHEST_GOLD_HINT, CHEST_LEVEL_HINT); без DOM и Math.random
    hero_view.js      # ступень F (F1): чистая view-model панели героя (золото, шахты, доход-хинт, армия); G1.3: MAX_MOVE_POINTS_HINT, availableMovePoints(hero), поля movePoints/movePointsText (только adventure); G3: hp/hpText/hpBar, mana/manaText/manaBar, hpBar у стеков; без DOM и Math.random
    hp_view.js        # ступень G3: чистая модель HP/MP — unitHp, unitTopHp, stackHp, stackMaxHp, hpRatio, пороги цвета (BAR_COLORS), stackBar, valueBar, UI-хинты HERO_MAX_HP_HINT / HERO_MAX_MANA_HINT; без DOM, Math.random и времени
    canvas_scale.js   # ступень G3: чистый модуль масштаба буфера Canvas — normalizeDpr, readDevicePixelRatio, renderScale, bufferSize, canvasScaleOf, applyCanvasScale, logicalSizeOf, syncCanvasBuffer (MAX_CANVAS_SCALE = 4); без DOM-поиска, Math.random и времени
    player_colors.js  # шаг G1.2: чистый модуль палитр игроков (PLAYER_COLOR_NAMES, PLAYER_PALETTES, normalizePlayerColor, paletteForPlayer, playerColorMap, playerPaletteMap); без DOM, Math.random и времени
    turn_view.js      # индикатор хода: чистая view-model activePlayerId (в бою — владелец battle.currentUnitId) и turnBadgeView; без DOM и Math.random
    render_minimap.js # ступень F (F1/F2/F3): Canvas-рендер портрета героя и миникарты; F2: плюмаж/объём/брошь портрета, двухъярусный лес, замок, штольня, стражи, корона-маркер; F3: туман войны на миникарте (unseen/explored/visible, скрытие монстров и героя соперника); G1.2: цвета из state (полоски, маркеры, портрет с необязательным color); G3: MINIMAP_WIDTH/MINIMAP_HEIGHT/PORTRAIT_SIZE, applyCanvasScale по canvasScaleOf; H3: миникарта 24×18 (MINIMAP_WIDTH 192, MINIMAP_HEIGHT 144, клетка 8×8 px) и рамка вьюпорта 128×96 (drawCameraFrame по fx.camera); без DOM-поиска, Math.random и времени
    unit_art.js       # ступень F (F2): спрайты юнитов, мини-иконки, idle-поза (IDLE, idlePhaseOf, idlePose, drawUnitSprite, renderUnitIcon); G1.2: opts.color из палитры игрока (фолбэк blue/red, neutral не зависит); без DOM, Math.random и времени
    messages_ru.js    # ступень J1: чистый словарь сообщений — REJECT_MESSAGES (все серверные коды action_rejected), BATTLE_REJECT_MESSAGES, rejectMessage, ACTION_PHRASES/actionPhrase/actionsPhrase, TOAST_DURATION_MS, RECRUIT_COSTS/BARRACKS_COST_HINT, ADVENTURE_HINTS/adventureBlockHint, recruitBlockHint, barracksBlockHint, BUTTON_LABELS; без DOM, Math.random и таймеров
    rules_modal.js    # ступень J2: чистая логика окна правил — RULES_EVENTS, rulesModalNext, isRulesBackdropClick, isRulesEscape; без DOM, Math.random и таймеров
  test/
    battle.test.js    # E1: node:test для server/battle.js (очередь хода, PvP, стрелок, fireball, normalizeBattle, BFS-ИИ)
    engine.test.js    # E1: node:test для server/engine.js (старт боёв, PvP-старт, найм, 4 исхода finishBattle)
    socket.test.js    # E2: сокет-интеграция (server.js на эфемерном порту, встроенный WebSocket, без новых зависимостей)
    final_blow.test.js # E3: план финального удара (public/battle_plan.js) + связка с server/battle.js + детерминированный рендер
    damage.test.js    # E4: единая таблица UNIT_TYPES, формула урона calcDamage, фолбэки normalizeBattle
    magic.test.js     # E5: заклинание heal (кап initialCount), мана героя на карте, регенерация за end_turn, план анимации лечения
    mixed_guard.test.js # E6: смешанные отряды нейтралов — monsterStacks, расстановка стеков, поочерёдный ход, исход по всем стекам, стражи (8,3)/(8,5)
    hero_panel.test.js # F1: view-model панели героя (getHeroView), детерминизм портрета и миникарты, статические проверки клиента; G1.3: movePoints/movePointsText, availableMovePoints, бюджетная подсветка renderMap, строка «Шаги» (31 тест)
    unit_art.test.js  # F2: спрайты/иконки/idle-поза (public/unit_art.js), плашка существ и timeMs в render_battle.js, детали портрета/миникарты/карты и кэш, статические проверки клиента (40 тестов)
    fog.test.js       # F3: туман войны — модель (public/fog.js), память sessionStorage, gameOver, рендер карты/миникарты с fx.fog, статические проверки клиента (29 тестов)
    turn_indicator.test.js # индикатор хода в бою: activePlayerId/turnBadgeView, регрессия PvP-лога, связка с client.js (10 тестов)
    move_points.test.js # G1.1: очки перемещения героя (MAX_MOVE_POINTS 8, MOVE_RANGE 5, not_enough_moves, end_turn, старые снапшоты, старт боёв) (13 тестов)
    player_colors.test.js # G1.2: цвета игроков — палитра, choose_color/color_taken, старые снапшоты, рендеры и проводка client.js (32 теста)
    tactics.test.js   # G2: классическая тактика боя — ответный удар (retaliated), ближний бой стрелков (effectiveRange/вполсилы), действие defend (+2 к защите), фолбэки normalizeBattle, план анимации и статические проверки клиента (31 тест)
    hidpi_hp.test.js  # G3: HD-графика (canvas_scale.js, рендеры на увеличенных канвах, logicalSizeOf/syncCanvasBuffer) и полоски HP/MP (hp_view.js, topHp в server/battle.js, hero_view.js, разметка/стили/клиент) (30 тестов)
    big_map.test.js   # H3: большая карта 24×18 (432 тайла, симметрия, 6 шахт, 4 сундука, 12 монстров, отряды с cavalry/mage), камера 16×12 (512×384, clampCamera/cameraForHero, drag, клик по миникарте, tbsDebug.camera), миникарта 192×144 с рамкой вьюпорта 128×96, туман на 432 клетки (17 тестов)
    lobby.test.js     # G4/H3: код комнаты, ссылка-приглашение, палитра, цвета знамён, «Новая игра»; H3-фикс: roomRejectedMessage, stripRoomFromLocation, код остаётся в поле, очистка ?room=, удержание сообщения, логи [lobby] rejected join, реконнект старым sessionId (27 тестов)
    ai_battle.test.js # I1: боевой ИИ p2 — chooseAiAction и runAiBattleTurn (заклинания, добивание, defend, PvP и нейтралы) (27 тестов)
    ai_adventure.test.js # I2: стратегический ИИ на карте 24×18 — chooseAiAdventureAction, runAiBattlePhase, runAiAdventureTurn, сила отрядов (57 тестов)
    ai_room.test.js   # I3: комнаты «Против ИИ» (vsAi, бот p2, reap/снапшот), ai_turn.advanceBotTurn, статические проверки, сокет-интеграция (автоход бота после animation_complete, офлайн/реконнект, PvP-регресс) (28 тестов)
    messages_ru.test.js # J1: словарь отказов (все коды сервера), фразы действий, «умные» кнопки и подписи, статика клиента/HTML/CSS, отсутствие английских кодов в UI-логах (22 теста)
    rules_modal.test.js # J2: открытие/закрытие окна правил, разметка и числа против engine.js/battle.js/fog.js, таблица юнитов, стили, проводка client.js (15 тестов)
  data/
    rooms.json        # снапшот комнат (создаётся при первом сохранении; в репозиторий не входит)
  package.json        # зависимости (express, socket.io) и скрипты start / test
  package-lock.json
  README.md
  PROGRESS.md         # краткий статус работ: что сделано (этап 0, ступени A/B/C/D/E/F, шаг G1: G1.1–G1.3), структура, проверки
```

Отдельного `rules.js` нет: все константы правил объявлены в `engine.js` и `battle.js`. После `npm install` появляется `node_modules/` (в структуру не включён); каталог `data/` создаётся автоматически при первой записи снапшота.

## Состояние игры (GameState)

`GameState` — plain-объект без классов; правила живут только в `engine.js` и `battle.js`, `server.js` лишь делегирует вызовы и рассылает результат.

```
GameState:
  roomId            string
  phase             "adventure" | "battle" | "gameOver"
  currentPlayerId   "p1" | "p2"
  actionSeq         number            // счётчик успешных действий; он же actionId в state_update / battle_update
  players           [Player, Player]  // p1 и p2
  map               { width: 24, height: 18, tiles: [Tile] }   // индекс тайла = y * width + x (H3: 432 тайла)
  battle            null | BattleState
  winnerId          "neutral"         // только в фазе gameOver

Player:
  { id, socketId, gold,
    color: "blue" | "red" | "green" | "gold",   // шаг G1.2: цвет игрока (дефолт p1: "blue", p2: "red")
    hero: { pos: { x, y }, army: [{ type: "pikeman", count }], hp: 100,
            movePoints: 8,      // шаг G1.1: очки перемещения героя (MAX_MOVE_POINTS = 8, сброс в end_turn)
            mana: 9 },          // ступень E5: мана героя на карте (растёт на +2 за end_turn, максимум 9)
    townPos: { x, y },
    hasBarracks }

Tile:
  { x, y,
    terrain: "grass" | "forest",
    object: null | "mine" | "monster" | "town" | "chest",
    owner: null | "p1" | "p2",                       // владелец шахты (для mine)
    monster: null |                      // для object === "monster"
             { type: "goblin", count } |               // одиночный монстр (ступень D)
             { stacks: [{ type, count }, ...] } }      // смешанный отряд (ступень E6)
```

`monster` тайла `object === "monster"` бывает в двух форматах (ступень E6, полная обратная совместимость): одиночный монстр — `{ type, count }` (ступень D, старые снапшоты), смешанный отряд — `{ stacks: [{ type, count }, ...] }`. Разбор форматов — `monsterStacks(monster)` в `server/battle.js` (бои) и `monsterStacksOf(monster)` в `public/render_map.js` (отрисовка).

`winnerId` появляется только в состоянии `gameOver`. Поле `hero.hp` в бою пока не используется. `battle.monsterTileIndex` (индекс тайла монстра на карте) добавляется к `BattleState` в `engine.js` при старте боя.

Поля шагов G1.1–G1.2: `hero.movePoints` (старт 8; в старых снапшотах без него или с нечисловым значением — 8, отрицательное — 0) и `player.color` (в старых снапшотах без него или с невалидным значением эффективный цвет — фолбэк `p1: blue`, `p2: red`). Шаг G1.3 новых полей `GameState` не добавляет: `movePoints`/`movePointsText` — вычисляемые поля view-model `getHeroView` (`public/hero_view.js`) для панели героя.

Начальное состояние (`engine.createInitialState(roomId)`):

| Что | Значение |
| --- | --- |
| Карта | 24×18 (432 тайла, ступень H3), `terrain: "grass"` у всех тайлов, кроме леса; симметрия `S(x, y) = (23 − x, 17 − y)` |
| Герой p1 / Герой p2 | (1,1) / (22,16) |
| Города (`town`) | (1,0) и (22,17) |
| Лес (`forest`, непроходим) | 8 тайлов, 4 зеркальные пары: (3,3)/(20,14), (7,6)/(16,11), (4,7)/(19,10), (10,11)/(13,6) |
| Шахты (`mine`) | 6 тайлов, 3 пары: (3,4)/(20,13), (8,2)/(15,15), (12,7)/(11,10) |
| Сундуки (`chest`) | 4 тайла, 2 пары: (5,5)/(18,12), (10,5)/(13,12) |
| Монстры (`monster`) | 12 тайлов: одиночные (4,2) goblin 3, (19,15) goblin 3, (7,4) archer 2, (16,13) archer 2, (11,9) goblin 3, (12,8) goblin 3; смешанные goblin 5 + archer 2 на (8,3)/(15,14) (охрана шахт), goblin 3 + goblin 3 + archer 2 на (8,5)/(15,12) (стража проходов); H3-отряды goblin 4 + cavalry 2 + mage 1 на (17,8)/(6,9) |
| Игроки | `color`: p1 — `blue`, p2 — `red` (шаг G1.2), gold 500, `army: [{ type: "pikeman", count: 10 }]`, `hp: 100`, `movePoints: 8` (шаг G1.1), `mana: 9` (ступень E5), `hasBarracks: false` |
| Старт партии | `phase: "adventure"`, `currentPlayerId: "p1"`, `actionSeq: 0`, `battle: null` |

Константы: `START_GOLD = 500`, `START_PIKEMEN = 10`, `START_HP = 100`, `MOVE_RANGE = 5`, `MAX_MOVE_POINTS = 8` (шаг G1.1), `MINE_INCOME = 100`, `BARRACKS_COST = 200`, `RECRUIT_PIKEMAN_COST = 50`, `RECRUIT_ARCHER_COST = 100`, `MANA_REGEN = 2` (`engine.js`, ступень E5), `PLAYER_COLORS = ["blue", "red", "green", "gold"]`, `DEFAULT_PLAYER_COLORS = { p1: "blue", p2: "red" }` (шаг G1.2); `GRID_WIDTH = 8`, `GRID_HEIGHT = 6`, `MAX_NEUTRAL_STEPS = 100`, `START_MANA = 9`, `SPELLS` (`battle.js`); `UNIT_TYPES` — таблица юнитов (`battle.js`, ступень E4).

## События

### Клиент → Сервер

| Событие | Payload | Описание |
| --- | --- | --- |
| `join_room` | `{ roomId, sessionId?, vsAi? }` | Вход в комнату. Комната создаётся при первом входе; первый игрок получает `p1` (`waiting: true`), второй — `p2` и запускает игру. Если передан `sessionId`, уже привязанный к игроку комнаты, — это переподключение (`reconnected: true`), новый слот не создаётся. `vsAi: true` (ступень I3) — новая комната сразу стартует в режиме «Против ИИ»: слот `p2` занимает бот, `waiting: false`, `game_start` приходит сразу; в существующей комнате `vsAi` игнорируется. |
| `action` | `{ roomId, action }` | Действие на карте приключений: `end_turn`, `move_hero`, `build_barracks`, `recruit_pikeman`, `recruit_archer` (ступень D), `choose_color` (шаг G1.2). |
| `battle_action` | `{ roomId, action }` | Действие в бою: `move`, `attack`, `spell`, `defend` (ступень G2), `wait`. После каждого успешного действия игрока сервер сам отыгрывает ходы нейтральных юнитов. |
| `animation_complete` | `{ roomId, actionId }` | Подтверждение окончания анимации: клиент шлёт через 500 мс после `state_update` / `battle_update` с тем же `actionId`. Для `game_start` / `game_over` и для `state_sync` (реконнект) не отправляется. |
| `choose_color` | `{ roomId, color }` | Ступень G4: выбор цвета знамени в лобби (`blue` \| `red` \| `green` \| `gold`); цвет хранится в комнате и попадает в `state` при старте/«Новой игре», а в свой ход в `adventure` применяется и как действие карты (`state_update` + `animationLock`). Ответ — `room_colors { colors, playerId }` или `action_rejected`. |
| `restart_game` | `{ roomId }` | Ступень G4: кнопка «Новая игра» на экране победы/поражения. Разрешено только в `phase === "gameOver"`; сбрасывает партию, сохраняя состав и цвета комнаты, и рассылает `game_start { state, restarted: true }`. Отказы: `no_room`, `not_in_room`, `no_game`, `wrong_phase`. |
| `leave_spectate` | `{ roomId }` | Ступень N2: зритель вернулся в лобби — сокет убирается из `room.spectators` и из Socket.IO-комнаты (рассылка ему больше не идёт); слоты игроков, `state` и `animationLock` не меняются. |
| `join_room` с `spectate: true` | `{ roomId, spectate: true }` | Ступень N2: вход наблюдателем (см. раздел «Режим наблюдателя — ступень N2»). |
| `profile_sync` | `{ profileId, name? }` | Ступень V1: клиент присылает свой `profileId` (из `localStorage['cm:profile-id']`) и, при смене, имя полководца (до 20 символов). Сервер создаёт/обновляет профиль в `server/profiles.js` (файл `~/.crown-and-magic/profiles.json`, `PROFILES_PATH`, `SNAPSHOT_DISABLED=1`) и отвечает `profile_update { profile, leaderboard, newlyUnlocked: [] }`. Мусорный `profileId` игнорируется (ответа нет, сервер жив). |

**Сервер → Клиент (ступень V1):**

| Событие | Payload | Описание |
| --- | --- | --- |
| `profile_update` | `{ profile, leaderboard, newlyUnlocked }` | Ответ на `profile_sync`, а также автоматическое обновление после победы в партии (`recordProfileWin` внутри `recordGameOver`: `winsTotal`, `winsHardAi`/`winsPvp`, `winsRandomMap`, `maxArtifactsInWin`, `mageGuildWins`) и после боя без потерь (`recordFlawlessBattle` по `finalBattle` в `battle_action` и в ходе бота). Уходит **только сокету победителя**; `newlyUnlocked` — каноничные ID только что открытых достижений (пусто, если новых нет). `leaderboard` — Топ-10 (`profileId`, `name`, `winsTotal`, `achievements`, `title`) без внутренних полей профиля. Payload `/api/stats` и `stats_update` не менялись. |

```
Action (карта):
  { type: "end_turn" }
  { type: "move_hero", to: { x, y } }
  { type: "build_barracks" }
  { type: "recruit_pikeman" }
  { type: "recruit_archer" }                          // ступень D
  { type: "choose_color", color: "blue" | "red" | "green" | "gold" }   // шаг G1.2

BattleAction (бой):
  { type: "move", unitId, to: { x, y } }
  { type: "attack", unitId, targetId }
  { type: "spell", unitId, spell: "fireball" | "heal", targetId }   // ступень D; heal — ступень E5
  { type: "defend", unitId }                                        // ступень G2: +2 к защите до начала следующего хода отряда
  { type: "wait", unitId }

```

### Сервер → Клиент

| Событие | Payload | Кому | Описание |
| --- | --- | --- | --- |
| `room_joined` | `{ playerId, roomId, waiting, reconnected, vsAi? }` | вошедшему сокету | Ответ на `join_room`. `waiting: true` — ждём второго игрока; `reconnected: true` — возврат в существующий слот по `sessionId`. `vsAi: true` (ступень I3) добавляется только в комнате «Против ИИ». Ступень N2: наблюдателю приходит `{ role: 'spectator', roomId, waiting: false, reconnected: false }` (без `playerId`), сразу за ним — `state_sync { state }`. |
| `game_start` | `{ state, vsAi? }` (или `{ state, restarted: true }`) | `io.to(roomId)` | Игра началась; `state` — начальное `GameState`. `restarted: true` — «Новая игра» после `gameOver` (состав и цвета комнаты сохранены). `vsAi: true` (ступень I3) — только первый старт AI-комнаты. Закрывает экран лобби и сбрасывает память тумана. |
| `room_colors` | `{ colors, playerId? }` | `io.to(roomId)` | Ступень G4: цвета знамён комнаты `{ p1: цвет \| null, p2: цвет \| null }` (`null` — игрок ещё не вошёл); `playerId` есть при выборе цвета (`choose_color`). Клиент обновляет палитру лобби: свой цвет подсвечен, цвет соперника заблокирован. |
| `state_sync` | `{ state }` | вернувшемуся сокету | Актуальное состояние после переподключения в уже идущую партию (вместо `game_start`). Клиент рендерит его сразу, без анимации и без `animation_complete`. |
| `state_update` | `{ state, actionId, lastAction, botActions?, finalBattle? }` | `io.to(roomId)` | Новое состояние после успешного `action`, а также старт боя (`phase: \"battle\"`, `lastAction` — `move_hero` на монстра) и победа над монстром (`phase: \"adventure\"`, `lastAction` — победное действие боя). `actionId` = `state.actionSeq`. Ступень I3: ход бота приходит одним `state_update` с `botActions` — массивом всех его действий за ход (`[build_barracks, recruit_cavalry, ..., end_turn]`); у победы над нейтралом есть `finalBattle` — `{ actions, battle, ended }` (как у живых игроков). |
| `battle_update` | `{ battle, actionId, actions }` | `io.to(roomId)` | Бой продолжается: новое `BattleState` после действия игрока и авто-ходов нейтралов. `actionSeq` при этом не меняется; `actionId` = `state.actionSeq`. Ступень D: `actions` — массив применённых действий (`[действие игрока, ...авто-действия нейтралов]`) для анимаций клиента. |
| `game_over` | `{ winnerId, state }` | `io.to(roomId)` | Партия окончена (гибель героя): `phase: "gameOver"`, `winnerId` — `"neutral"` (поражение от монстра) или id победителя в PvP (`"p1"` | `"p2"`). Ступень D: `state` — финальное `GameState` (армии пересчитаны, `battle: null`). `animationLock` не ставится. |
| `action_rejected` | `{ reason }` | отправившему сокету | Действие (`action`, `battle_action`) или `join_room` отклонено; состояние не меняется. |

Отдельного события начала боя нет: старт боя приходит как `state_update` с `phase: "battle"`.

## Причины `action_rejected`

Полный список: `no_game`, `not_in_room`, `wrong_phase`, `bad_action`, `not_your_turn`, `out_of_bounds`, `impassable`, `occupied`, `too_far`, `already_built`, `barracks_required`, `not_enough_gold`, `color_taken`, `unknown_action`, `no_battle`, `no_current_unit`, `not_your_unit`, `wrong_unit`, `no_target`, `out_of_range`, `unknown_spell`, `not_enough_mana`, `animation_in_progress`, `auto_play_loop`, `spectator_readonly` (ступень N2).

- Общие (сервер и форма действия): `no_game`, `not_in_room`, `animation_in_progress`, `wrong_phase`, `bad_action`, `spectator_readonly` (ступень N2: зритель в `action`, `battle_action`, `choose_color`, `restart_game`).
- Карта (`action`): `not_your_turn`, `out_of_bounds`, `impassable`, `occupied`, `too_far`, `already_built`, `barracks_required`, `not_enough_gold`, `color_taken`, `unknown_action`.
- Бой (`battle_action`): `no_battle`, `no_current_unit`, `not_your_unit`, `wrong_unit`, `no_target`, `out_of_range`, `occupied`, `too_far`, `unknown_action`, `auto_play_loop`.

Пояснения:

- `no_game` — комнаты нет или игра ещё не запущена (`state === null`); `not_in_room` — сокет не принадлежит ни одному игроку комнаты.
- `animation_in_progress` — активен `animationLock`; возвращается и для `action`, и для `battle_action` сразу после `no_game` / `not_in_room`, до проверки фазы и правил.
- `wrong_phase` — для `action`: фаза не `"adventure"` (идёт бой или `gameOver`); для `battle_action`: фаза не `"battle"` или `battle === null`.
- `bad_action` — действие не объект с непустым строковым `type`; также некорректные `to` / `targetId` (не целые координаты, вне сетки, не строка) и `color` действия `choose_color` (нет, не строка или не из палитры `blue`/`red`/`green`/`gold` — с учётом регистра).
- `color_taken` (шаг G1.2) — `choose_color`: выбранный цвет уже эффективно занят соперником (для старых снапшотов без `color` — фолбэки `p1: blue`, `p2: red`). Свой текущий цвет выбрать можно.
- `occupied` и `too_far` — общие строки для карты и боя (в бою `too_far` — манхэттен > 3 для `move`; для `attack` вне радиуса 1 — `out_of_range`).
- `not_enough_gold` — общий отказ для `build_barracks` (gold < 200), `recruit_pikeman` (gold < 50) и `recruit_archer` (gold < 100).
- `no_target` — общий отказ «неподходящая цель»: для `attack`/`fireball` — цель своя или её нет, для `heal` (ступень E5) — цель чужая или её нет; в фазе боя также «лечение на полный стек» не отклоняется (`heal` просто не даёт прироста).
- `unknown_action` — для карты и боя.
- `auto_play_loop` — защита от зацикливания `autoPlayNeutral` (более 100 итераций нейтралов); состояние не меняется.
- Отказы `join_room` тоже приходят как `action_rejected { reason }`: `"roomId is required"` (пустой или нестроковый `roomId`), `room_already_started`, `room_full`, `already_in_room`. С H3-фикса лобби все отказы `join_room` пишутся в лог сервера строкой `[lobby] rejected join room=<roomId> socket=<socketId> reason=<reason>` (для пустого `roomId` — `room= socket=... reason=roomId is required`); серверные правила комнат и реконнекта при этом не менялись.

## Карта приключений (`action`, `engine.js`)

Обработка `action` на сервере (`server.js`):

1. Комната и запущенная игра (`room && room.state`) → иначе `no_game`.
2. Игрок этого сокета (`state.players.find(p => p.socketId === socket.id)`) → иначе `not_in_room`.
3. `room.animationLock` активен → `animation_in_progress`.
4. `engine.applyAction(room.state, player.id, action)`; отказ → `action_rejected { reason }`.
5. `room.state = result.state`.
6. Рассылка `state_update { state: room.state, actionId: room.state.actionSeq, lastAction: action }`.
7. `startAnimationLock(roomId, room.state.actionSeq)`.
8. Лог `[action] room=... player=... type=... seq=...`.

Порядок проверок в `applyAction(state, playerId, action)`:

1. `state.phase !== "adventure"` → `wrong_phase`.
2. `playerId !== state.currentPlayerId` → `not_your_turn`.
3. `action` не объект с непустым строковым `type` → `bad_action`.
4. `end_turn` → `applyEndTurn(state)`.
5. `move_hero` → `applyMoveHero(state, action.to)`.
6. `build_barracks` → `applyBuildBarracks(state)`.
7. `recruit_pikeman` → `applyRecruitPikeman(state)`.
8. `choose_color` → `applyChooseColor(state, action.color)` (шаг G1.2).
9. иначе → `unknown_action`.

`applyEndTurn(state)` — на копии состояния:

- завершивший ход игрок получает `+100 gold` за каждую `mine`, у которой `owner ===` этот игрок (`MINE_INCOME = 100`);
- ступень E5: мана героя `hero.mana += 2` (`MANA_REGEN`), но не выше `START_MANA = 9`; если `hero.mana` отсутствует (старый снапшот) — считается `9` и остаётся `9`;
- шаг G1.1: герой завершившего ход игрока получает `movePoints = MAX_MOVE_POINTS` (8); очки героя соперника не меняются;
- `currentPlayerId` переходит к другому игроку;
- `actionSeq += 1`.

`applyChooseColor(state, color)` (шаг G1.2) — смена цвета текущего игрока:

1. `color` — строка из `PLAYER_COLORS` (`blue`, `red`, `green`, `gold`, с учётом регистра) → иначе `bad_action`.
2. Цвет уже эффективно занят соперником (его `player.color` из палитры; для старых снапшотов без/с невалидным `color` — фолбэк `p1: blue`, `p2: red`) → `color_taken`.
3. Иначе на копии state: `players[currentPlayerId].color = color`, `actionSeq += 1`; `hero.movePoints`, герой, мана, золото и карта не меняются (свой текущий цвет выбрать можно, успех всегда увеличивает `actionSeq`).

`applyMoveHero(state, to)` — порядок проверок (он же порядок `reason` при отказе):

1. `to` — объект с целыми `x`, `y` → иначе `bad_action`.
2. `0 <= x < map.width`, `0 <= y < map.height` → иначе `out_of_bounds`.
3. Тайл не `forest` → иначе `impassable`.
4. Тайл не совпадает с позицией другого героя → иначе `occupied`.
5. Манхэттен `|dx| + |dy| <= 5` → иначе `too_far`.
6. `tile.object === "monster"` → старт боя: `phase = "battle"`, `battle = createBattle(state, currentPlayerId, "neutral", tile)`, `battle.monsterTileIndex =` индекс тайла, `actionSeq += 1`; герой остаётся на месте.
7. Иначе на копии state: герой переезжает в `to`; если тайл — `mine` с другим/пустым владельцем, `owner = currentPlayerId`; `actionSeq += 1`.

`applyBuildBarracks(state)` — постройка казармы (`BARRACKS_COST = 200`), порядок проверок:

1. `player = players.find(p => p.id === state.currentPlayerId)`.
2. `player.hasBarracks === true` → `already_built` (проверяется раньше `not_enough_gold`: если казарма уже есть, отказ `already_built` независимо от gold).
3. `player.gold < 200` → `not_enough_gold`.
4. Иначе на копии state: `player.gold -= 200`, `player.hasBarracks = true`, `actionSeq += 1`.

`applyRecruitPikeman(state)` — найм одного пикинёра (`RECRUIT_PIKEMAN_COST = 50`), порядок проверок:

1. `player = players.find(p => p.id === state.currentPlayerId)`.
2. `!player.hasBarracks` → `barracks_required` (проверяется раньше `not_enough_gold`).
3. `player.gold < 50` → `not_enough_gold`.
4. Иначе на копии state: `player.gold -= 50`; в `hero.army` стек с `type === "pikeman"`: если есть — `count += 1`, если нет — `army.push({ type: "pikeman", count: 1 })`; `actionSeq += 1`.

`build_barracks`, `recruit_pikeman` и `choose_color` (шаг G1.2) доступны в любой момент своего хода в фазе `adventure` (как `end_turn` / `move_hero`): проверки «герой в городе» нет. В фазе `battle` и после `gameOver` `action` не проходит (`wrong_phase`), в чужой ход — `not_your_turn`.

`applyAction`, `applyEndTurn`, `applyChooseColor`, `applyMoveHero`, `applyBuildBarracks`, `applyRecruitPikeman` и `finishBattle` — чистые функции: входной `state` не мутируется (`structuredClone`), возвращается новая копия.

## Бой (`battle.js`)

### Схема BattleState

```
BattleState:
  attackerId       "p1" | "p2"
  defenderId       "p1" | "p2" | "neutral"   // ступень D: PvP-бой — defenderId это второй игрок
  grid             { width: 8, height: 6 }
  units            [BattleUnit]
  currentUnitId    string      // id текущего юнита ("" если юнитов нет)
  round            number      // номер раунда, начиная с 1
  mana             { p1, p2 }  // ступень D: мана игроков на бой; ступень E5: стартует с hero.mana и возвращается в неё после боя
  monsterTileIndex number      // индекс тайла монстра; только бой с нейтралом (добавляет engine.js)

BattleUnit:
  { id,                 // "<owner>_<type>_<index>" для игрока, "neutral_<type>_<index>" для монстра/отряда (E6)
    owner,              // "p1" | "p2" | "neutral"
    type,               // "pikeman" | "archer" | "goblin"
    count,              // число юнитов в стеке (оно же «здоровье» и сила урона)
    initialCount,       // ступень E5: стартовый размер стека в этом бою (потолок лечения heal)
    pos: { x, y },      // клетка сетки 8×6
    initiative,         // ступень D: инициатива (порядок хода; pikeman 6, archer 8, goblin 4)
    range,              // ступень D: дальность атаки по манхэттену (стрелок — 3)
    moveRange,          // ступень D: дальность хода (3)
    hasMoved,           // boolean — флаг «двигался в этом раунде» (информационный)
    hasActed,           // boolean — флаг «действовал в этом раунде» (информационный)
    retaliated,         // ступень G2: boolean — уже ответил на ближнюю атаку в этом раунде
    defending }         // ступень G2: boolean — «Оборона» активна (+DEFEND_BONUS = +2 к защите) до начала следующего хода отряда
```

Очередь хода в `BattleState` не хранится и пересчитывается при каждом переходе хода (ступень D): живые юниты сортируются по `initiative` (убыв.), при равенстве — фиксированный приоритет владельца attacker → defender → neutral, затем по `id` (лексикографически). Клиент вычисляет тот же порядок сам (полоса `#battle-order`) по `unit.initiative / owner / id`.

### `createBattle(state, attackerId, defenderId, monsterTile)` → `BattleState`

- `grid: { width: 8, height: 6 }`, `round: 1`, `hasMoved = false`, `hasActed = false` у всех юнитов (ступень G2: ещё и `retaliated = false`, `defending = false`); ступень E5: `initialCount = count` у каждого юнита (стартовый размер стека — потолок лечения).
- Мана боя (ступень E5): `battle.mana = { p1: hero.mana[p1], p2: hero.mana[p2] }` — у каждого игрока своя мана героя с карты; если у героя `mana` не целое число (старый снапшот), берётся `START_MANA = 9`.
- Юниты атакующего — по одному на элемент `hero.army`: `id = "<attackerId>_<type>_<index>"`, `owner = attackerId`, `count = stack.count`, позиции `(0,3), (0,2), (0,4), (0,1), (0,5), (0,0)` по индексу стека.
- Юнит монстра (только `defenderId === "neutral"`): один юнит на каждый стек охраны тайла (ступень E6: `monsterStacks(monsterTile.monster)` понимает и `{ type, count }`, и `{ stacks: [...] }`): `id = "neutral_<type>_<index>"` (`index` — позиция стека в отряде, с 0), `owner = "neutral"`, `count = stack.count`, позиции — та же колонка `x = 7` и тот же `START_Y_ORDER` по индексу: `(7,3), (7,2), (7,4), (7,1), (7,5), (7,0)`. Одиночный монстр (ступень D) даёт ровно один юнит `neutral_<type>_0` в `(7,3)` — как раньше; смешанный отряд — несколько нейтральных стеков (например, `[{goblin, 5}, {archer, 2}]` → `neutral_goblin_0` в `(7,3)` и `neutral_archer_1` в `(7,2)`), id уникальны даже при одинаковых типах (за счёт индекса), стеков в отряде — не больше 6 (по длине `START_Y_ORDER`).
- Ступень D — PvP-защитник (`defenderId` — игрок): юниты из `hero.army` защитника, `id = "<defenderId>_<type>_<index>"`, зеркальная колонка `x = 7`, те же `y` по индексу стека; `monsterTileIndex` не добавляется.
- `currentUnitId` — первый юнит очереди по инициативе (например, `"p2_archer_1"`, если у защитника есть стрелок). В нейтральном бою со стрелком-монстром (`archer`, initiative 8) `engine.js` сразу отыгрывает ходы нейтрала (`autoPlayNeutral`), чтобы бой начинался с хода игрока (или сразу закончился, если герой погиб).
- Статы юнитов в `BattleUnit` (ступень D → E4): весь профиль берётся из единой таблицы `UNIT_TYPES` в `server/battle.js` — `pikeman {hp 5, damage 5, attack 5, defense 5, initiative 6, range 1, moveRange 3}`, `archer {hp 4, damage 5, attack 6, defense 3, initiative 8, range 3, moveRange 3}`, `goblin {hp 3, damage 3, attack 4, defense 2, initiative 4, range 1, moveRange 3}`; фолбэк неизвестного типа — `{hp 1, damage 1, attack 1, defense 1, initiative 0, range 1, moveRange 3}`. Старые бои из снапшотов дозаполняются `normalizeBattle(battle)` (чистая, идемпотентная; поля `hp/damage/attack/defense` тоже восстанавливаются по типу).


### `applyBattleAction(battle, playerId, action)` — чистая; порядок проверок:

1. `battle == null` → `no_battle` (иначе бой нормализуется `normalizeBattle`: старые снапшоты получают статы юнитов, ману и `initialCount`).
2. Нет юнита с `id === battle.currentUnitId` → `no_current_unit`.
3. `currentUnit.owner !== playerId` → `not_your_unit`.
4. `action` не объект с непустым строковым `type` → `bad_action`.
5. `action.unitId !== currentUnit.id` → `wrong_unit`.
6. Действие:
   - `move`: `to` — целые `x`, `y` в границах сетки (иначе `bad_action`); своя клетка — успешный «пас» (`hasMoved = true`); клетка занята другим юнитом → `occupied`; манхэттен > `unit.moveRange` (3) → `too_far`; иначе `pos = to`, `hasMoved = true`;
   - `attack`: `targetId` не непустая строка → `bad_action`; юнита нет или он свой → `no_target`; манхэттен > действующей дальности → `out_of_range` (ступень G2: у заблокированного в ближнем бою стрелка действующая дальность = 1, `effectiveRange(battle, unit)`); иначе `count цели -= calcDamage(cur.count, cur.attack, unitDefense(цель), cur.damage, cur.hp)` = `max(1, floor(count · damage · attack / (defense · hp)))` (ступень E4: минимум 1 существо при попадании; ступень G2: `unitDefense` добавляет `+DEFEND_BONUS` защищающемуся, а удар стрелка вплотную идёт вполсилы — `max(1, floor(урон / 2))`), при `count <= 0` цель удаляется, `hasActed = true`; ступень G2 — **ответный удар**: если цель выжила, атака была ближней (манхэттен 1) и `цель.retaliated !== true`, то `цель.retaliated = true`, а `count атакующего -=` тот же расчёт (цель → атакующий; стрелок отвечает вполсилы); погибший инициатор удаляется из `units` (исход боя считается уже с его учётом);
   - `spell` (ступень D/E5): `spell` не из `SPELLS` (`fireball: { cost: 3, damage: 3, target: "enemy" }`, `heal: { cost: 2, heal: 2, target: "ally" }`) → `unknown_spell`; `targetId` не подходит заклинанию (нет такого юнита; для `fireball` — свой стек, для `heal` — чужой) → `no_target`; маны владельца меньше `cost` → `not_enough_mana`; иначе `battle.mana[owner] -= cost`: `fireball` — `count цели -= spell.damage` (при `count <= 0` цель удаляется), `heal` — `count цели += spell.heal`, но не выше `initialCount` (стартового размера стека в этом бою; `count` при этом не уменьшается, а лечение на полный стек просто не даёт прироста — мана и ход всё равно тратятся), дистанция не ограничена, `hasActed = true`; `fireball` защиту игнорирует (ступень G2: «Оборона» на него не влияет);
   - `defend` (ступень G2): `hasActed = true`, `defending = true` — `+DEFEND_BONUS` (2) к защите до начала следующего хода этого отряда; ход передаётся как обычно, право на ответный удар защищающийся сохраняет;
   - `wait`: `hasActed = true`;
   - иначе → `unknown_action`.
7. Переход хода (после любого успешного действия): очередь пересчитывается по живым юнитам; ход переходит следующему после действовавшего; если тот был последним в очереди — `round += 1`, сброс `hasMoved` / `hasActed` (ступень G2: и `retaliated` / `defending`) у всех живых, ход — первому в новой очереди; если действовавшего юнита в очереди нет — ход первому.
8. Победа (проверяется после перехода хода): нет юнитов `attackerId` → `ended: "defender_wins"`; нет юнитов `defenderId` → `ended: "attacker_wins"`; иначе `ended` отсутствует.

Ходы одного юнита не суммируются: после любого успешного действия ход сразу переходит следующему юниту, поэтому `attack` возможен на следующем круге, когда ход вернётся к этому юниту. Флаги `hasMoved` / `hasActed` на переход хода и на победу не влияют.

### `autoPlayNeutral(battle)` — чистая

Пока `currentUnitId` указывает на юнита с `owner === "neutral"`, сервер сам выбирает и применяет его действие (ступень D):

- враг в радиусе действующей дальности (`effectiveRange`, ступень G2: у заблокированного стрелка — 1) → `attack`: сначала «добиваемые» (`count <= ожидаемый урон`; ступень G2: удар вплотную считается вполсилы), затем меньший `count`, ближе, меньший `id`; стрелок стреляет, не подходя;
- иначе → `move` (BFS по 4 направлениям до `unit.moveRange`, занятые клетки — препятствия) в клетку с минимальным расстоянием до ближайшего врага (при равенстве — меньше шагов, затем меньшие `x`, `y`); если приблизиться нельзя — `wait`.

Возвращает `{ ok: true, battle, actions }` (или с `ended`); `actions` — применённые нейтралами действия (идут в `battle_update.actions`). Не более 100 итераций (`MAX_NEUTRAL_STEPS`), при превышении — `{ ok: false, reason: "auto_play_loop" }`.

Ступень E6: нейтральных стеков в бою может быть несколько (смешанный отряд). Код `autoPlayNeutral` не менялся — каждый стек по очереди получает свой ход (очередь по `initiative`, при равенстве — по `id`), поэтому за один вызов подряд может накопиться несколько действий разных стеков: например, после хода игрока гоблин (initiative 4) идёт, затем стрелок (8) идёт, и только потом ход возвращается игроку; `actions[]` перечисляет их в порядке исполнения. Победа (`ended`) засчитывается только когда мертвы **все** нейтральные стеки (`defenderAlive = units.some(u => u.owner === defenderId)`, а у всех них `owner === "neutral"`).

### `finishBattle(state, battle, result)` (`engine.js`, вызывает `server.js`)

- `attacker_wins` против нейтрала (`defenderId === "neutral"`): `phase = "adventure"`, `battle = null`; у тайла `battle.monsterTileIndex` `object = null` и `monster = null` (ступень E6: тайл очищается целиком, даже если охрана была смешанным отрядом из нескольких стеков); герой победителя встаёт на этот тайл; `hero.army` пересчитывается по живым юнитам победителя (сумма `count` по типу; типы без живых юнитов удаляются); `actionSeq += 1`. Ступень E5: остаток маны боя переносится в `hero.mana` победителя (`syncMana`, независимо от того, есть ли `monsterTileIndex`). Сервер шлёт `state_update` и ставит `animationLock`.
- Любой другой исход (ступень D: `attacker_wins` в PvP; `defender_wins` против нейтрала или в PvP): гибель героя — конец партии: `phase = "gameOver"`, `battle = null`, `winnerId = battle.attackerId | battle.defenderId`, `actionSeq += 1`; армии участников боя пересчитываются по живым юнитам (у проигравшего пустая), мана боя переносится в их `hero.mana` (ступень E5). Сервер шлёт `game_over { winnerId, state }`; `animationLock` не ставится. Единственное условие победы в партии — гибель героя.


### Обработка `battle_action` на сервере (`server.js`)

1. Комната и запущенная игра → `no_game`; игрок этого сокета → `not_in_room`.
2. `room.animationLock` активен → `animation_in_progress` (до проверки фазы).
3. `state.phase !== "battle" || !state.battle` → `wrong_phase`.
4. `battle.applyBattleAction(state.battle, player.id, action)`; отказ → `action_rejected`.
5. Если бой не закончился действием игрока — обязательно `battle.autoPlayNeutral(result.battle)`; отказ (`auto_play_loop`) → `action_rejected`, состояние не меняется; `auto.actions` копится в `neutralActions`.
6. Итог (ступень D):
   - `ended` есть → `room.state = engine.finishBattle(room.state, battleAfter, ended)`; если `room.state.phase === "gameOver"` (PvP или поражение от нейтралов) → рассылка `game_over { winnerId: room.state.winnerId, state: room.state }` (без `animationLock`); иначе (победа над нейтралом) → `state_update { state, actionId: state.actionSeq, lastAction: action }` + `startAnimationLock(roomId, state.actionSeq)`;
   - иначе → `room.state.battle = battleAfter`, рассылка `battle_update { battle: room.state.battle, actionId: room.state.actionSeq, actions: [action, ...neutralActions] }`, затем `startAnimationLock(roomId, state.actionSeq)`.
7. Лог `[battle] room=... player=... type=... seq=... ended=attacker_wins|defender_wins|no`.
8. Если `action` (move_hero на монстра) сразу завершает бой (нейтрал ходил первым и добил героя), обработчик `action` рассылает `game_over { winnerId, state }` вместо `state_update` (без `animationLock`).

## Блокировка на анимацию (`animationLock`, `server.js`)

`animationLock` живёт только в памяти комнаты: поле `room.animationLock` инициализируется в `server.js` (в `join_room`, значением `null`) и заполняется в `startAnimationLock`; `rooms.js` это поле не описывает.

- `startAnimationLock(roomId, actionId)` вызывается после успешного `action` (после эмита `state_update`) и после успешного `battle_action` в ветках `attacker_wins` (после `state_update`) и «бой продолжается» (после `battle_update`).
- `animationLock = { actionId, waitingFor: Set<socketId всех игроков комнаты>, timer: setTimeout(3000) }`. Повторный вызов перезаписывает блокировку и сбрасывает прежний таймер.
- Пока `animationLock !== null`, любой `action` или `battle_action` отклоняется с `animation_in_progress` (сразу после проверок `no_game` / `not_in_room`, до проверки фазы и правил).
- Клиент, получив `state_update` или `battle_update`, обновляет состояние, запускает анимацию по diff (см. «Полировка (шаг 10)») и отправляет `animation_complete { roomId, actionId }` с тем же `actionId` по её завершении (150–1250 мс; фолбэк 200 мс). Если новый `state_update` / `battle_update` приходит во время предыдущей анимации, она отменяется и запускается новая; уходит один `animation_complete` на актуальный `actionId`.
- Сервер на `animation_complete` проверяет, что `roomId` — строка, а `actionId` — целое число; если комнаты или блокировки нет либо `actionId` не совпадает с `animationLock.actionId`, событие игнорируется. Иначе `socket.id` удаляется из `waitingFor`. Когда `waitingFor` пуст — `clearTimeout` и `animationLock = null`.
- Таймаут 3000 мс (`ANIMATION_TIMEOUT_MS`): если подтверждение не пришло, таймер принудительно ставит `animationLock = null` (только если `actionId` блокировки всё ещё совпадает). Например, если клиент закрыл вкладку. `disconnect` не удаляет сокет из `waitingFor` — от зависшего или отключившегося клиента страхует таймаут.
- `game_start` и `game_over` блокировку не ставят: `animation_complete` для них не отправляется и не ожидается. В ветке `defender_wins` `startAnimationLock` не вызывается.
- В бою `actionSeq` не меняется, поэтому все `battle_update` одного боя несут один и тот же `actionId` (равный `actionSeq` на момент старта боя); `attacker_wins` увеличивает `actionSeq` и присылает `state_update` с новым `actionId`.

Логи сервера: `[animation] start room=... actionId=... waiting=N`, `[animation] animation_complete room=... socket=... actionId=... left=N` (по строке на каждый подтверждённый `animation_complete`; `left=0` — блокировка снята), `[animation] timeout room=... actionId=... left=N (lock cleared)`.

## Переподключение (ступень A)

Ступень A добавляет возврат в идущую партию по `sessionId` — без БД, всё в памяти процесса.

### Клиент (`public/client.js`)

- При загрузке страницы клиент берёт `sessionId` из `sessionStorage` под ключом `tbs:session:<roomId>`; если его нет — генерирует (`crypto.randomUUID()`, фолбэк `s-...`) и кладёт туда же.
- `sessionStorage` выбран намеренно: он переживает F5/рефреш и обрыв сети в той же вкладке, но у каждой вкладки свой — поэтому два окна одного браузера остаются двумя разными игроками. (`localStorage` общий на origin, и второе окно прочитало бы тот же id, «украв» слот p1.)
- На `connect` клиент шлёт `join_room { roomId, sessionId }`.
- На `room_joined` с `reconnected: true` пишет в лог `room_joined (reconnected)`.
- Новое событие `state_sync { state }`: клиент отменяет активную анимацию, сбрасывает `prevState` / `lastActionId`, ставит `state = payload.state`, пишет `state_sync` в лог и делает `renderAll()`. **`animation_complete` не отправляется** — состояние рендерится мгновенно.

### Сервер (`rooms.js`, `server.js`)

- `rooms.joinRoom(roomId, socketId, sessionId)`: если `sessionId` уже привязан к игроку комнаты — возврат в тот же слот (`reconnected: true`): обновляются `player.socketId`, `connected = true` и `state.players[].socketId` (чтобы `action`/`battle_action` находили игрока). Новый слот не создаётся. В незапущенную комнату возврат даёт `waiting: true`; неизвестный `sessionId` в запущенную комнату → `room_already_started`.
- `room_joined` теперь несёт `reconnected: boolean`. При `reconnected: true` сервер (если партия уже идёт) шлёт этому сокету `state_sync { state }` и не рассылает `game_start`.
- `rooms.markDisconnected(socketId)`: `disconnect` больше не удаляет игрока/комнату, а помечает `connected = false` и возвращает `{ room, player, bothDisconnected }`. Если оба игрока отключены — `server.js` планирует удаление комнаты через `GRACE_MS = 60000` мс (`scheduleReap`); любой успешный `join_room` отменяет таймер (`cancelReap`). Если за 60 c никто не вернулся (и оба всё ещё отключены) — `rooms.deleteRoom(roomId)`.
- `animationLock` при переподключении: вернувшийся клиент получает `state_sync` без анимации и без `animation_complete`, поэтому `releaseAnimationLockSocket` убирает его старый `socketId` из `waitingFor`; если ожидающих не осталось — блокировка снимается сразу (`[animation] lock cleared on reconnect`), иначе её снимет `animation_complete` второго игрока или таймаут 3000 мс.
- Логи сервера: `[socket] reconnect room=... player=... socket=...`, `[animation] release on reconnect socket=... actionId=... left=N`, `[animation] lock cleared on reconnect actionId=...`, `[room] reap scheduled room=... in 60000ms`, `[room] reaped room=... after grace 60000ms`.

### Как проверить переподключение

1. Запустить сервер, открыть два окна `http://localhost:3000/?room=test` (обычное + инкогнито), сделать пару ходов/взять шахту.
2. В одном окне нажать F5. В логе окна: `connected` → `room_joined (reconnected)` → `state_sync`; карта/статус/ход восстановлены, `Ты` — тот же `playerId`, что был. В логе сервера — `[socket] reconnect ...`.
3. Второе окно продолжает работать; следующий `state_update` приходит обоим, ходы идут как обычно.
4. Reconnect во время анимации: пока один игрок делает действие, обновить второе окно. Сервер не зависает: в логе `[animation] release on reconnect ... left=N`, затем `animation_complete` от второго (или `lock cleared on reconnect`), игра продолжается без 3-секундной паузы.
5. Обоюдное отключение: закрыть оба окна → в логе сервера `[room] reap scheduled ...`; если в течение 60 c вернуться хотя бы одним окном — таймер отменяется; если нет — через 60 c `[room] reaped ...`.

## Персистентность (ступень B)

Ступень B сохраняет комнаты и идущие партии на диск, чтобы перезапуск сервера их не терял. Хранилище — один JSON-файл (`fs`, без новых зависимостей и без БД). Протокол событий ступень B не меняет.

### Файл и формат

- Путь по умолчанию: `homework/data/rooms.json` (каталог создаётся автоматически). Переопределяется `SNAPSHOT_PATH`; выключить снапшот — `SNAPSHOT_DISABLED=1`.
- Формат (`version: 1`):

```json
{
  "version": 1,
  "savedAt": "2026-12-23T21:00:00.000Z",
  "rooms": [
    { "roomId": "test", "started": true, "state": { "...GameState..." },
      "players": [ { "id": "p1", "sessionId": "..." }, { "id": "p2", "sessionId": "..." } ] }
  ]
}
```

- В снапшот не попадают runtime-поля: `socketId` (в т.ч. у `state.players[].socketId`), `connected`, `animationLock`, `reapTimer`. Персистентны `roomId`, `started`, `state` целиком (включая `battle` и `actionSeq`), `players[].id` и `players[].sessionId` (по нему работает reconnect).
- Запись атомарная: `rooms.json.tmp` → `fs.renameSync` поверх `rooms.json`.

### Когда пишется и читается (`server/persistence.js`)

- `persistence.init({ filePath, debounceMs, disabled })` вызывается в `server.js` до `server.listen`: читает файл, восстанавливает комнаты через `rooms.importRooms`, возвращает `{ restored, skipped, roomIds }`. Нет файла → `[persist] no snapshot at ..., starting empty`.
- Мутации комнат вызывают `persistence.markDirty()`: успешный `join_room` (кроме reconnect), успешный `action`, любой успешный `battle_action` (все три ветки). Запись откладывается на `SNAPSHOT_DEBOUNCE_MS` (по умолчанию 300 мс) — серия действий даёт одну запись.
- Немедленный `persistence.flushNow()`: при удалении комнаты (`scheduleReap` → `deleteRoom`) и на `SIGINT`/`SIGTERM` (Ctrl+C в консоли). На Windows жёсткое убийство процесса (`taskkill`, закрытие окна) хук не вызывает — штатная запись идёт по debounce.
- Ошибка записи логируется (`[persist] save failed ...`), сервер не падает, изменения остаются «грязными» до следующей попытки.
- Битый JSON или чужая версия: файл переименовывается в `rooms.json.corrupt-<ts>.bak`, сервер стартует с пустыми комнатами (`[persist] corrupt snapshot ...`); невалидные записи внутри валидного файла пропускаются (`skipped=N`).

### Восстановление (`rooms.importRooms`)

- Восстановленные игроки считаются отключёнными: `connected: false`, `socketId: null` (и в `room.players`, и в `room.state.players`); `animationLock = null`, `reapTimer = null`.
- После `init` `server.js` для каждой восстановленной комнаты вызывает `scheduleReap` — если за `GRACE_MS` (по умолчанию 60 c) никто не вернулся, комната удаляется и снапшот обновляется. Клиенты Socket.IO переподключаются автоматически, шлют `join_room { roomId, sessionId }`, получают `room_joined { reconnected: true }` + `state_sync { state }` (как в ступени A), `cancelReap` снимает таймер, игра продолжается с тем же `actionSeq` (в т.ч. в фазе `battle`).
- `rooms.exportRooms()` / `rooms.importRooms(list)` — новые функции `rooms.js`; остальной API комнат не менялся.

### Логи и проверка

- Логи: `[persist] restored rooms=N skipped=N file=...`, `[persist] saved rooms=N bytes=N file=...`, `[persist] no snapshot ...`, `[persist] corrupt snapshot (...)`, `[persist] save failed ...`, `[persist] disabled ...`, `[persist] flush on SIGINT, exiting`.
- Ручная проверка: два окна `?room=test`, сделать ход (в логе сервера `[persist] saved ...`), остановить сервер (Ctrl+C) и запустить снова. В логе `[persist] restored rooms=1 ...` и `[room] reap scheduled ...`; окна сами переподключаются: `connected` → `room_joined (reconnected)` → `state_sync` с тем же `Ходов сделано`; в логе сервера `[socket] reconnect ...`. Ход после рестарта проходит.
- Автотест B3 (temp-скрипт, удалён после прогона, 32 проверки): рестарт + reconnect + продолжение партии; восстановление в фазе боя и продолжение боя; битый снапшот (`.bak`); отсутствующий файл/каталог; reap восстановленной комнаты через `GRACE_MS`; `socketId` не попадает в снапшот.

## Полировка (ступень C)

Ступень C — клиентская «сочность»: кэш фона, hover-подсказки, частицы/тряска/баннеры, синтезированный звук и мелкая UI-полировка. Сервер (`server/*`), протокол событий, `animationLock` и снапшот ступени B не менялись; новых зависимостей и бинарных ассетов нет. Изменены `public/render_map.js`, `public/render_battle.js`, `public/client.js`, `public/index.html`, `public/style.css`; добавлены `public/fx.js` и `public/audio.js`.

### Кэш фона и hover (`render_map.js`, `render_battle.js`)

- Статический фон карты (тайлы, постройки, сетка) рисуется один раз в offscreen-canvas и переиспользуется, пока не изменится подпись карты (`terrain/object/owner/monster`). При обновлении состояния без изменения карты (золото, ход, найм) 192 тайла не перерисовываются — каждый кадр блитятся кэш + герои/подсветка/эффекты. Сетка боя кэшируется по размеру (`grid.width×height`).
- Hover: `mousemove`/`mouseleave` на canvas показывают рамку под курсором (карта — белая; бой — белая для пустой клетки, красная для врага в радиусе 1). Курсор `pointer` только над валидной целью (карта: манхэттен ≤ 5, не лес, не чужой герой; бой: враг в радиусе 1 или пустая клетка ≤ 3). Во время анимации hover не рисуется; на клики и `animationLock` hover не влияет.
- Новые обратно совместимые параметры `fx` у `renderMap` / `renderBattle`: `hoverTile`, `particles`, `floaters` (с `color`/`size`), `viewOffset` (тряска), `banner` (текст по центру боя).

### Эффекты (`client.js` + `fx.js`)

`fx.js` — чистые детерминированные помощники без DOM и без `Math.random`: `mulberry32` (PRNG), `hashString`, `createBurst`/`evaluateBurst` (частицы как функция времени: позиция `x0 + vx·t + ½g·t²`, без мутаций между кадрами), `shakeOffset` (sin/cos-затухание), `clamp`/`lerp`/easing, `drawParticles`. Seed частиц = `hashString(actionId + id игрока/цели)` → кадры воспроизводимы при перерисовке.

Два вида эффектов:
- **gate** — внутри существующей анимации до `animation_complete`; длительности не изменены (лимит 1250 + 250 ≤ 2250 мс, hard-limit 2800 < 3000 мс lock).

| Событие (diff) | Эффект | Длительность |
| --- | --- | --- |
| `move_hero` (герой поехал) | пыль из-под ног по тайлам пути + звуки шагов | внутри проезда (250 мс × тайл) |
| `battle_update`, урон | искры у цели, тряска поля 5 px, облачко при исчезновении цели, «-N» (золотое и крупнее при гибели), `hit`/`death` | внутри 300 мс удара |
| `battle_update`, перемещение | пыль от стартовой клетки + `step` | внутри 200 мс |
| переход `adventure → battle` | звук `battle_start` | фолбэк 200 мс |
| переход `battle → adventure` (победа) | баннер «Победа!» / «Победа соперника», `win` | вне lock |

- **decor** — после ack, отдельный rAF-цикл (`runDecorFx`), НЕ поднимает `isAnimating` и не продлевает `animationLock`; слияние с gate-fx в `renderAll` (`{...decorFx, ...hover, ...fx}`); отменяется на `game_start`/`state_sync`/`game_over`/новой gate-анимации.

| Событие | Эффект |
| --- | --- |
| захват шахты (`move_hero`) | золотые искры над тайлом + `coin` (после прибытия) |
| `build_barracks` | облачко пыли над городом + `build` |
| `recruit_pikeman` | «+1» у героя + `recruit` |
| `end_turn` | `turn_mine` (ваш ход начался) / `turn_other`; после ack — «+N» над героем, получившим доход |
| смена `round` в бою | баннер «Раунд N» по центру + `round` |
| `game_over` | DOM-баннер «Поражение»/«Победа!» + `lose`/`win` |

### Звук (`audio.js`)

- WebAudio-синтез без файлов: `click`, `step`, `hit`, `death`, `coin`, `build`, `recruit`, `turn_mine`, `turn_other`, `battle_start`, `round`, `win`, `lose`, `reject` (на `action_rejected`). Осцилляторы + шум (детерминированный LCG-буфер), master gain 0.25.
- `AudioContext` создаётся лениво по первому жесту (`pointerdown`/`keydown`, autoplay policy); до жеста `playSfx` молча игнорируется.
- Кнопка 🔊/🔇 в topbar; настройка в `localStorage` (`tbs:sound`: `on`/`off`, по умолчанию `on`), переживает F5; mute действует на все звуки, включая `click`.
- `window.tbsDebug` — dev-хук: `sfxLog`, `clearSfxLog()`, `hover`, `decor`, `reducedMotion`, `isAnimating`.

### UI-полировка и доступность (`index.html`, `style.css`, `client.js`)

- Плашка хода пульсирует при смене игрока (`turn-badge--pulse`); `Gold` и `Владеет шахт` кратко подсвечиваются (`flash-up`) при изменении.
- Лог: цвет строк (`log-row--reject` для `ОТКАЗ`, `log-row--event` для `state_update`/`battle_update`/`state_sync`/`game_start`), автопрокрутка вниз.
- `prefers-reduced-motion: reduce`: отключаются тряска, частицы, decor-эффекты и CSS-пульсации; gate-длительности сохраняются (от них зависит `animation_complete`). Звук от reduced-motion не зависит.
- `state_sync`/`game_start` рендерят без эффектов и без ack; баннеры при этом скрываются.

### Как проверить визуально/звуком

1. Запустить сервер, открыть два окна `http://localhost:3000/?room=test`; первый клик по странице разблокирует звук (в topbar 🔊).
2. Навести курсор на карту в свой ход: рамка под клеткой, `pointer` — только на достижимых тайлах (красная рамка — герой соперника или монстр); в бою — рамка/красная рамка врага в радиусе атаки (у стрелка — 3).
3. Сходить на шахту: пыль за героем, шаги, после прибытия искры и `coin`; `End turn` — «+100» и звук смены хода; `Build`/`Recruit` — пыль/«+1» и соответствующие звуки.
4. Зайти на монстра: `battle_start`; в бою — искры/тряска/«-N» при уроне, «Раунд N» при смене раунда; при победе — баннер «Победа!» и `win`.
5. Клик 🔊/🔇 — звук выключается/включается, после F5 состояние сохраняется; `window.tbsDebug.sfxLog` показывает проигранные звуки.
6. В логе сервера: `animation_complete ... left=0` на каждое действие, `[animation] timeout` не появляется (эффекты не удлиняют анимации).

## Ступень D — глубина игры и боя

- **PvP-бой.** `move_hero` на тайл героя соперника (в пределах 5) запускает бой: `attackerId = текущий игрок`, `defenderId = соперник`; армии обоих на сетке 8×6 (атакующий `x = 0`, защитник `x = 7`). Игроки ходят своими юнитами по очереди инициативы. Победа — гибель героя соперника: `game_over { winnerId: "p1" | "p2", state }`.
- **Инициатива и очередь.** `pikeman 6`, `archer 8`, `goblin 4`; при равенстве — attacker → defender → neutral, затем `id`. Очередь в `BattleState` не хранится: клиент вычисляет её сам по `unit.initiative / owner / id` и рисует полосу `#battle-order` («Раунд N» + чипы, текущий подсвечен).
- **Стрелки.** `archer`: `range 3`, `moveRange 3`, урон как у пикинёра (`count × 2`, цель теряет `count`). Найм — `recruit_archer` (нужна казарма, 100 gold). Центральный монстр карты (7,4) — `{ type: "archer", count: 2 }` (свой спрайт-лучник на карте и в бою). Если нейтрал-стрелок ходит первым (initiative 8), `engine.js` сразу отыгрывает его ходы через `autoPlayNeutral` — бой начинается с хода игрока.
- **Магия.** `BattleAction { type: "spell", unitId, spell: "fireball", targetId }`: `SPELLS.fireball = { cost: 3, damage: 3 }`, мана на бой `mana: { p1: 9, p2: 9 }`; каст тратит ход юнита, дистанция не ограничена. UI: кнопка **Fireball (-3 маны)** — режим выбора цели (клик по врагу), строка «Мана» в статусе.
- **Анимации и звук.** `battle_update.actions` уточняют визуал: выпад в ближнем бою, полёт стрелы (`RANGED_ANIM_MS = 340`), файрбол (`SPELL_ANIM_MS = 380`) с задержкой всплывающего урона; звуки `shoot` и `spell` (синтез в `audio.js`); в логе клиента `actions: N`. Всё укладывается в `ANIMATION_HARD_LIMIT_MS = 2800` < 3000 мс серверного таймаута. `game_over` и мгновенный `gameOver` из `action` идут без `animationLock`.
- **Совместимость снапшотов.** Старые бои без статов/маны дозаполняются `normalizeBattle`; клиент имеет фолбэки `DEFAULT_UNIT_RANGE = 1`, `DEFAULT_UNIT_MOVE_RANGE = 3`, `UNIT_INITIATIVE_FALLBACK`.
- **Протокол (аддитивно).** `battle_update + actions`; `game_over { winnerId, state }`; новые причины отказа `unknown_spell`, `not_enough_mana`; новое действие карты `recruit_archer`; `move_hero` на тайл героя соперника больше не `occupied` (это бой; `occupied` остался для `move` в бою).
- **Проверки ступени D:** мини-тесты `battle.js` (118) и `engine.js` (93); round-trip снапшота посреди PvP-боя (68); интеграционный сокет-smoke на двух клиентах (51: PvP-бой со `spell` до `game_over p2`, нейтральный стрелок с авто-ходом на старте и `actions` из двух действий); живой прогон в браузере (см. `PROGRESS.md`).

## Автотесты (`npm test`) — ступень E, шаг E1

Встроенный `node:test` (Node 20+, без новых зависимостей — только `node:test` и `node:assert/strict`), браузер и сервер не нужны, `data/` не создаётся:

```
cd homework
npm test          # = node --test (автообнаружение test/*.test.js)
```

- `test/battle.test.js` — контракт `server/battle.js`: `createBattle` (сетка 8×6, `START_Y_ORDER`, статы `pikeman 6/1/3`, `archer 8/3/3`, `goblin 4/1/3`, мана 9/9, PvP-защитник в колонке `x = 7`, пустой состав); очередь хода (инициатива ↓ → attacker → defender → neutral → `id` ↑, смена раунда и сброс `hasMoved`/`hasActed`); `applyBattleAction` (порядок проверок `no_battle` → `no_current_unit` → `not_your_unit` → `bad_action` → `wrong_unit` → `unknown_action`, причины `occupied` / `too_far` / `no_target` / `out_of_range` / `unknown_spell` / `not_enough_mana`, урон `count × 2`, fireball 3 маны / 3 урона, `ended` после `advanceTurn`, чистота входного `battle`); `normalizeBattle` (старые бои, фолбэк-статы `0/1/3`, идемпотентность); ИИ нейтралов (`autoPlayNeutral`: BFS-сближение с обходом занятых клеток, выстрел с дистанции `range`, выбор цели добиваемые → меньший `count` → ближе → меньший `id`, `wait` при блокировке, `actions[]`, `ended`).
- `test/engine.test.js` — контракт `server/engine.js`: `createInitialState` (старт игроков, леса (3,3)/(12,8)/(7,6), шахты (3,4)/(12,7)/(8,2), монстры (4,2)/(11,9) goblin 3 и (7,4) archer 2, города, независимость вызовов); `applyAction` (`wrong_phase` / `not_your_turn` / `bad_action` / `unknown_action`, `end_turn` с доходом 100 за шахту, `move_hero` с порядком `bad_action` → `out_of_bounds` → `impassable` → `too_far` и захватом шахты, `build_barracks`, `recruit_pikeman` / `recruit_archer`); старт PvP-боя и боя с монстром (`monsterTileIndex`, авто-ход нейтрала-стрелка на старте), мгновенный `gameOver` из ветки монстра (`actionSeq + 2`), поражение от нейтральных стрелков; `finishBattle` (4 исхода: победа над нейтралом → `adventure` с очисткой тайла и `syncArmy`; иначе `gameOver` + `winnerId`, пустая армия проигравшего; без `monsterTileIndex` тайл не трогается; неизвестный `result` → копия без изменений).

Прогон E1: `tests 116`, `suites 26`, `pass 116`, `fail 0` (~170 мс).

## Сокет-интеграция (`test/socket.test.js`) — ступень E, шаг E2

Тот же `npm test` (отдельный файл `test/socket.test.js`), **без новых зависимостей** — только встроенные в Node `WebSocket`, `fetch`, `node:child_process` и `node:test`.

- **Сервер для тестов:** `node server/server.js` запускается дочерним процессом с `PORT=0` (ОС выдаёт свободный эфемерный порт; порт 3000 не занимается) и `SNAPSHOT_DISABLED=1` (снапшот не читается и не пишется — каталог `data/` не создаётся). `server.js` не менялся: порт узнаётся крошечным launcher-скриптом (`node -e`), который патчит `http.Server.prototype.listen` и печатает `TBS_PORT=<port>` при событии `listening`. Готовность проверяется `fetch` по `http://127.0.0.1:<port>/` (заодно проверяется, что Express отдаёт `index.html`). После прогона `after`-хук убивает дочерний процесс (страховка `SIGKILL` через 2 с), а также проверяет, что `data/` не появилась.
- **Клиент:** минимальный Socket.IO v4 поверх встроенного `WebSocket` (`ws://127.0.0.1:<port>/socket.io/?EIO=4&transport=websocket`) — Engine.IO v4 handshake: `0{...}` (open) → `40` (connect namespace) → `40{...}`, события `42["event", payload]` в обе стороны, ping `2` → pong `3`. Встроенный `WebSocket` есть в Node 22+; на Node 20 сьют помечен `skip` (остальные тесты `npm test` работают).
- **Что покрыто (6 тестов на момент E2; сейчас в файле 9 — +2 сценария в E5, +1 в E6):**
  1. `join_room`: первый игрок — `p1`, `waiting: true`, игра ещё не начата; второй — `p2`, `waiting: false`; `game_start { state }` приходит обоим (одинаковый, `phase: adventure`, `actionSeq: 0`, карта 16×12 = 192 тайла).
  2. Отказы: `roomId is required`, `already_in_room` (повторный вход тем же сокетом), `no_game` (`action` до старта игры), `room_already_started` (третий игрок), `not_in_room` (`action` от сокета вне комнаты).
  3. Реконнект по `sessionId`: p1 рвёт сокет (как F5), новый сокет с тем же `sessionId` получает `room_joined { reconnected: true }` + `state_sync { state }` с актуальным состоянием; второму игроку `state_sync`/повторный `game_start` не приходят; партия продолжается (`p2` завершает ход, затем `p1` ходит уже с нового сокета).
  4. Полный цикл PvP-боя: сближение героев (`move_hero` + `end_turn`, т.к. `move_hero` ход не передаёт) → `move_hero` на тайл героя p2 (`state_update` с `phase: battle`) → ходы юнитов в бою (`move`), `fireball` от p1 и p2 (мана 9 → 6 у каждого, стек 10 → 7), раунды 1 → 2 → 3 → `attack` (урон 7×2 = 14 → цель теряет 7 → 0) → `game_over { winnerId: "p1", state }` (у p2 пустая армия, у p1 `pikeman 7`, `phase: gameOver`, `battle: null`); после `game_over` действие отклоняется `wrong_phase` и рассылки нет.
  5. `animationLock`: после `state_update` (без `animation_complete`) действие отклоняется `animation_in_progress`; подтверждение только от одного игрока lock не снимает; через страховочный таймаут 3000 мс lock снимается и действие проходит (`actionId: 2`). Тест идёт ~3.3 с.
  6. Бой с нейтральным стрелком (7,4): авто-ход нейтрала на старте `(7,3) → (4,3)`, ход у p1; ход пикинёра к стрелку даёт `battle_update.actions` из двух действий (`move` игрока + `attack` нейтрала, `round: 2`, `10 → 8`); добивающий удар — `state_update` (`phase: adventure`), тайл монстра очищен, герой на (7,4), армия `pikeman 8`.
- **Как устроены подтверждения:** после `state_update`/`battle_update` оба тестовых клиента шлют `animation_complete { roomId, actionId }`; снятие lock проверяется детерминированно — пробным невалидным действием `__lock_probe__`: пока lock висит, сервер отвечает `animation_in_progress`, после снятия — `unknown_action` / `not_your_turn` / `wrong_phase`.
- **Прогон E2:** `test\socket.test.js` — `tests 6`, `pass 6`, `fail 0` (~4.7 с); `npm test` целиком — `tests 122`, `suites 27`, `pass 122`, `fail 0` (~4.7 с); после прогона процессов `node` не остаётся, `data/` отсутствует.

## Финальный удар боя (`finalBattle`) — ступень E, шаг E3

Раньше финальный удар (`attacker_wins` / `defender_wins`) приходил только как `state_update` / `game_over`, без `battle_update`, поэтому на клиенте не было ни выпада/снаряда, ни `hit`/`death`/`spell` — сразу показывался баннер победы или оверлей. Шаг E3 закрывает это, не ломая старых клиентов и тестов.

- **Протокол (обратная совместимость).** В `state_update` (победа над нейтралом) и `game_over` (PvP/поражение) добавлено **опциональное** поле `finalBattle`:
  - `actions` — действия, приведшие к исходу (действие игрока + авто-действия нейтралов);
  - `battle` — снимок `BattleState` сразу после завершающего действия (в финальном `state` боя уже нет — `battle: null`); по нему клиент строит diff-анимацию;
  - `ended` — `attacker_wins` | `defender_wins`.
  Старые поля (`state`, `actionId`, `lastAction`, `winnerId`) не изменились; в обычных `state_update` / `battle_update` поля `finalBattle` нет — тесты E2 не переписывались, добавлены только новые проверки.
- **Сервер (`server/server.js`).** `finalBattle` собирается в обработчике `battle_action` из `battleAfter` (результат `battle.applyBattleAction` / `autoPlayNeutral`), `ended` и списка `[action, ...neutralActions]`. `engine.js`, `battle.js`, `rooms.js`, `persistence.js` не менялись. Гибель героя на старте боя (нейтрал убил героя внутри `action` move_hero) `finalBattle` не несёт: снимка боя на клиенте в этом случае ещё нет, поведение прежнее.
- **Клиент: `public/battle_plan.js` (новый ESM-модуль, без DOM и без `Math.random`).** Сюда переехали `diffBattle`, `findAttacker`, `directionTo`, `manhattan`; добавлены `planBattleTransition(prevBattle, nextBattle, actions)` (diff + `hitMeta` melee/ranged/spell + снаряды) и длительности `BATTLE_MOVE_ANIM_MS=200`, `ATTACK_ANIM_MS=300`, `RANGED_ANIM_MS=340`, `SPELL_ANIM_MS=380`, `FINAL_BLOW_BUDGET_MS=400`. Модуль импортируется и в браузере (`client.js`), и в Node-тестах (`require(esm)`).
- **Клиент: `public/client.js`.**
  - `animateBattleUpdate` разложен на `runBattleTransition(anim, prevBattle, nextBattle, payload, options)` (общая анимация перехода боя, теперь `nextBattle` передаётся явно) и `playFinalBlow(prevBattle, finalBattle, actionId, onDone)`.
  - `state_update` с `finalBattle` (победа над нейтралом): показываем бой по снимку `finalBattle.battle`, проигрываем удар/каст/смерть и шлём `animation_complete` из `finishAnimation` (≤ 400 мс), затем обычный переход — карта, баннер «Победа!», проезд героя на тайл монстра.
  - `game_over` с `finalBattle` (PvP/поражение): играем финальный удар в окне боя, затем закрываем бой и показываем оверлей «победа/поражение» + `win`/`lose` + баннер.
  - Если `finalBattle` нет (старый сервер или гибель героя на старте боя) — поведение прежнее (сразу оверлей/баннер).
  - SFX: `hit`/`death`/`shoot`/`spell` — как в обычном `battle_update` (по `hitMeta`), затем `win`/`lose`; `Math.random` в рендере по-прежнему отсутствует (единственный вызов — генерация `sessionId` в `loadOrCreateSessionId`). Новых зависимостей и ассетов нет.
- **Тесты (`npm test`).**
  - `test/socket.test.js` дополнен проверками `finalBattle`: PvP `game_over` (`actions: [{attack …}]`, `ended: 'attacker_wins'`, `battle.units` — только живой стек p1 7 на (3,3), мана {p1:6, p2:6}); нейтральная победа `state_update` (`finalBattle.battle.units` — только `p1_pikeman_0` 8 на (3,3), `monsterTileIndex: 71`, `lastAction` без изменений); отсутствие `finalBattle` у обычных `state_update` (end_turn) и `battle_update` (move).
  - Новый `test/final_blow.test.js` (10 тестов): `planBattleTransition` для ближнего удара / файрбола / выстрела стрелка / «move + attack» авто-нейтрала / пустого перехода; связка с реальными правилами `server/battle.js` (убивающая атака и добивающий fireball → `attacker_wins`, мана 6 → 3); бюджет `≤ 400 мс` для всех видов; статические проверки «нет `Math.random(` в визуальных модулях, в `client.js` — только в `loadOrCreateSessionId`» и «`finalBattle` обрабатывается в `state_update` и `game_over` через `playFinalBlow`».
  - **Прогон E3:** `npm test` → `tests 132`, `suites 30`, `pass 132`, `fail 0` (~4.6 с); `data/` не создаётся, процессов `node` не остаётся.
- **Живой прогон (agent-browser, два таба, `SNAPSHOT_DISABLED=1`).** Нейтральный стрелок: после добивающего удара `sfxLog` — `hit → death → win → step`, вернулась карта, баннер «Победа!»; PvP до `game_over`: у победителя `hit → death → win` (финальный удар до оверлея), у проигравшего оверлей «Игра окончена: поражение», `errors` в обоих табах пусты.

## Единая таблица юнитов и формула урона — ступень E, шаг E4

Раньше урон считался константой `damageMult = 2` у всех типов (`урон = count * 2`, цель теряла `floor(урон / 2)`), а `hp/damage/attack/defense` в данных юнита отсутствовали. Шаг E4 вводит единую конфигурацию и прозрачную формулу.

- **Таблица (`UNIT_TYPES` в `server/battle.js`) — единственный источник правил по юнитам:**

  | тип | hp | damage | attack | defense | initiative | range | moveRange |
  |---|---|---|---|---|---|---|---|
  | pikeman | 5 | 5 | 5 | 5 | 6 | 1 | 3 |
  | archer | 4 | 5 | 6 | 3 | 8 | 3 | 3 |
  | goblin | 3 | 3 | 4 | 2 | 4 | 1 | 3 |

  Фолбэк неизвестного типа (`DEFAULT_STATS`): `hp 1, damage 1, attack 1, defense 1, initiative 0, range 1, moveRange 3`.
- **Формула урона `calcDamage(count, atk, def, damage = 1, hp = 1)`** (экспортируется из `server/battle.js`):
  - `f(count, atk, def) = max(1, floor(count * atk / def))` — без `damage`/`hp` (по умолчанию 1);
  - с профилем юнитов: `потери = max(1, floor(count * damage * atk / (def * hp)))`, где `atk = unit.attack`, `def = target.defense`, `damage = unit.damage`, `hp = target.hp`;
  - при равных атаке и защите и `damage == hp` стек убивает по одному существу на каждое своё (1:1);
  - защита от крайних значений: `count/atk/damage < 0` и нечисловые → 0; `def/hp` 0 или отрицательные → 1 (нет деления на ноль); нечисловые `def/hp` → ∞; результат — целое ≥ 1 (минимум одно существо при попадании).
- **Применение:** `applyAttack` вычитает `calcDamage(...)` из `count` цели (раньше — `floor(count * 2 / 2)`); ИИ нейтралов (`chooseNeutralAction`) считает «добиваемость» цели той же формулой против конкретной цели; заклинания (`fireball`) по-прежнему наносят фиксированный урон 3.
- **`BattleUnit` и обратная совместимость:** `makeUnit` кладёт в юнита `hp, damage, attack, defense` вместе с `initiative, range, moveRange`; `normalizeBattle` считает бой валидным только при наличии всех семи полей и дозаполняет отсутствующие из `UNIT_TYPES` — старые снапшоты (до E4, без `attack/defense/hp/damage`) продолжают работать и сражаются уже по новой формуле. Клиент (`public/*`) не менялся: он читает только `initiative/range/moveRange/owner/id`, новые поля в `BattleState` ему не мешают.
- **Тесты (`npm test`):**
  - новый `test/damage.test.js` (18 тестов): контракт таблицы `UNIT_TYPES` (7 полей у каждого типа), `createBattle` переносит профиль, `normalizeBattle` даёт фолбэки, `calcDamage` при равных/больших/меньших `atk` vs `def`, floor-округление, минимум 1 при попадании (в т.ч. нулевая/отрицательная атака, пустой стек), `def/hp = 0` без деления на ноль, нечисловые значения, монотонность по `atk`/`def`, формула с `damage`/`hp` (пикинёр 10 → 10, стрелок 2 по пикинёру → 2, пикинёр 8 по стрелку → 16, гоблин 3 → минимум 1), а также бой через `applyBattleAction` (PvP 7×7 → 0, стрелок 2 → 10→8, пикинёр 8 → стрелок гибнет, разные цели для одного стека, минимум 1 в бою, фолбэк старого снапшота).
  - обновлены ожидания в `test/battle.test.js` (состав юнита в `createBattle`, «нелетальный удар» 2 пикинёра по гоблину 10 → 2, «стрелок бьёт с дистанции» 12 → 2, «выбор цели: меньший count» 5 → 4, «wait при блокировке» 10 → 9, `normalizeBattle` проверяет `attack/defense/hp/damage` + новый тест снапшота ступени D, фолбэк неизвестного типа 1/1/1/1); `test/socket.test.js` — числа не изменились, добавлены проверки профиля юнитов в `state_update` и уточнены комментарии; `test/final_blow.test.js` — `STATS`/`mkUnit` приведены к полной таблице. `test/engine.test.js` числовых изменений не потребовал (гибель 1 пикинёра от стрелка 2 сохраняется: 2 потери ≥ 1).
  - **Прогон E4:** `npm test` → `tests 151`, `suites 33`, `pass 151`, `fail 0` (~4.7 с); `data/` не создаётся, процессов `node` не остаётся.

## Магия шире: второе заклинание и мана героя — ступень E, шаг E5

Раньше у героя было одно заклинание (`fireball`) и мана «на бой» (`battle.mana` стартовала с `9` в каждом бою и нигде не хранилась). Шаг E5 добавляет лечение, переносит ману на карту и учит её восстанавливаться.

- **Второе заклинание (`SPELLS` в `server/battle.js`):**
  - `fireball: { cost: 3, damage: 3, target: "enemy" }` — без изменений: 3 маны, 3 урона по вражескому стеку;
  - `heal: { cost: 2, heal: 2, target: "ally" }` — 2 маны, `count` своего стека `+2`, **но не выше `initialCount`** (стартового размера стека в этом бою); `count` никогда не уменьшается, лечение на полный стек просто не даёт прироста (мана и ход тратятся).
  - `applySpell` выбирает ветку по `spell.target`: `enemy` — только вражеский стек, `ally` — только свой; неподходящая цель → `no_target` (новых причин отказа нет). Дистанция у обоих заклинаний не ограничена.
- **`initialCount` в `BattleUnit`:** `makeUnit` пишет `initialCount = count`; `normalizeBattle` считает бой валидным только при наличии `initialCount` и дозаполняет его текущим `count` (для старых снапшотов это значит: потолок лечения = текущий размер стека, т.е. лечение в таком бою прироста не даёт — стартовый размер неизвестен).
- **Мана героя на карте (`hero.mana`):** `createInitialState` даёт обоим героям `mana: START_MANA` (9); `createBattle` берёт ману боя из `hero.mana` (фолбэк для старых снапшотов без `hero.mana` — `START_MANA`); `finishBattle` возвращает остаток маны боя в `hero.mana` участников (`syncMana`: победитель нейтрального боя, оба участника при `gameOver`). `applyEndTurn` даёт завершившему ход герою `+2` маны (`MANA_REGEN`), но не выше `START_MANA = 9`.
- **Клиент (`public/client.js`, `index.html`, `style.css`, `audio.js`, `render_battle.js`, `battle_plan.js`):**
  - кнопки **Огненный шар (3)** (`#spell-btn`) и **Лечение (2)** (`#heal-btn`) + подпись «Мана: N» (`#battle-mana`); кнопка активна, если сейчас ход моего юнита и хватает маны на это заклинание;
  - `spellMode` — выбранное заклинание (`'fireball' | 'heal' | null`); `SPELL_UI` — только UI-подсказки (название, стоимость, тип цели), правила остаются на сервере; `isSpellTarget(spell, unit)` отбирает подходящие цели;
  - подсветка целей: `fx.spellTargets = { kind: 'enemy' | 'ally', ids }` — враги оранжевым, свои стеки зелёным (подсказки хода/атаки в режиме заклинания скрыты), hover-рамка над целью лечения зелёная (`fx.hoverTile.ally`);
  - анимация лечения: `diffBattle` получил `heals: [{ unitId, owner, pos, delta }]`, `planBattleTransition` — `healMeta` и `hasHeals`, длительность `HEAL_ANIM_MS = 360` (≤ `FINAL_BLOW_BUDGET_MS`; если в одном переходе и лечение, и чужой выстрел — берётся максимум); эффект — зелёные искры вверх и всплывающее «+N» (SFX `heal`); лечение без прироста (`count` не изменился) идёт быстрым путём 150 мс;
  - строка «Мана» в статусе показывает `battle.mana[игрок]` в бою и `hero.mana` на карте, значение подсвечивается при изменении (видно регенерацию +2 за `end_turn`).
- **Тесты (`npm test`):**
  - новый `test/magic.test.js` (33 теста): контракт `SPELLS`/`START_MANA`; `heal` в бою (9 → 7 маны, 8 → 10, потолок `initialCount` 9 + 2 → 10, полный стек, `count > initialCount`, `heal` на врага → `no_target`, `fireball` по своему → `no_target`, нет цели, не хватает маны, мана у каждого игрока своя, старый бой без `initialCount`, чистота входа); мана героя (`createInitialState`, `createBattle` из `hero.mana` + фолбэк, бой с монстром, возврат маны в `finishBattle` при победе над нейтралом и при `gameOver`, чистота входа); регенерация `end_turn` (таблица 0 → 2 … 8 → 9, 9 → 9; мана соперника не меняется; p2 на своём ходе; фолбэк без `hero.mana`; `wrong_phase` в бою; цикл 9 → 6 → 8 → 9); `battle_plan.js` (`heals` в diff, `healMeta`/`HEAL_ANIM_MS`, лечение + выстрел в одном переходе, пустой diff → быстрый путь, связка с правилами); статические проверки клиента (`index.html`, `client.js`, `audio.js`, `render_battle.js`, `style.css`, отсутствие `Math.random`).
  - `test/socket.test.js` — два новых сценария: (1) `e5-heal` — `heal` на врага → `action_rejected { reason: 'no_target' }` без рассылки; 3 × `wait` (гоблин подходит и бьёт на 1 → 9); `heal` → `battle_update` с `actions: [heal, attack]`, мана `{p1: 7, p2: 9}`, стек 9 (9 + 2 → потолок 10 → удар на 1), `initialCount: 10`, раунд 5; (2) `e5-mana` — старт `hero.mana = 9`, бой тратит ману (`fireball` → 6), `end_turn` p1 → 8, `end_turn` p2 → 9 (не трогает ману p1), `end_turn` p1 → 9 (потолок).
  - обновлены ожидания существующих тестов: `test/battle.test.js` (`initialCount` в `createBattle` и в хелпере `mkUnit`), `test/engine.test.js` (`hero.mana: 9` в снимке героя), `test/damage.test.js` и `test/final_blow.test.js` (хелпер `mkUnit` + `HEAL_ANIM_MS` в проверке бюджета финального удара).
  - **Прогон E5:** `npm test` → `tests 186`, `suites 39`, `pass 186`, `fail 0` (~5.1 с); `data/` не создаётся, процессов `node` не остаётся.

## Смешанные отряды нейтралов — ступень E, шаг E6 (ступень E закрыта)

Раньше охрана тайла карты была ровно одним стеком (`monster: { type, count }`), и бой с нейтралом всегда был «один игрок против одного монстра». Шаг E6 разрешает отряду состоять из нескольких стеков — и на карте, и в бою.

- **Формат охраны тайла (полная обратная совместимость):**
  - `monster: { type: "goblin", count: 3 }` — одиночный монстр (ступень D, старые снапшоты и все прежние тесты) — **не изменился**;
  - `monster: { stacks: [{ type: "goblin", count: 5 }, { type: "archer", count: 2 }] }` — смешанный отряд (ступень E6).
  - Разбор обоих форматов — `monsterStacks(monster)` в `server/battle.js` (экспортируется): возвращает массив `[{ type, count }]`, отбрасывает мусор (нет `type`, `count` не целое или ≤ 0), вход не мутирует; `monster: null` / `stacks: []` → пустой массив (нейтральных юнитов в бою нет). В `public/render_map.js` — свой лёгкий аналог `monsterStacksOf(monster)` (клиент не тянет серверный код).
- **Карта (`server/engine.js`, `MONSTER_TILES`):** к трём одиночным монстрам добавлены два сильных смешанных отряда в центре:
  - **(8,3)** — охрана центральной шахты (8,2): `[{ goblin, 5 }, { archer, 2 }]` (7 существ);
  - **(8,5)** — стража центрального прохода: `[{ goblin, 3 }, { goblin, 3 }, { archer, 2 }]` (8 существ, два одинаковых типа — видно, что `id` стеков всё равно уникальны).
  - `createInitialState` для одиночного монстра по-прежнему пишет `{ type, count }`, для отряда — `{ stacks: [...] }` (копия массивов); тайлов `object: "monster"` теперь 5. Тайлы (4,2), (11,9), (7,4) не менялись, поэтому все прежние сценарии (в т.ч. сокетные) работают без правок.
- **Бой (`server/battle.js`, `createBattle`):** ветка `defenderId === "neutral"` теперь идёт циклом по `monsterStacks(tile.monster)`:
  - `id = "neutral_<type>_<index>"` (индекс — позиция стека в отряде, с 0) → у одиночного монстра получается прежний `neutral_<type>_0`, у отряда — `neutral_goblin_0`, `neutral_archer_1`, …; одинаковые типы различаются индексом, очередь ровняет их по `id`;
  - позиции — по вертикали колонки `x = 7` в порядке `START_Y_ORDER`: `(7,3), (7,2), (7,4), (7,1), (7,5), (7,0)` (тот же принцип, что у стеков игрока в колонке `x = 0`); стеков в отряде — не больше 6;
  - статы, `initialCount`, `hasMoved`/`hasActed` — как у любого юнита (`UNIT_TYPES`, `makeUnit`), новых полей в `BattleUnit`/`BattleState` нет.
- **Ходы стеков (`autoPlayNeutral`):** код не менялся — он уже гонял ходы, пока `currentUnitId` нейтральный. Со смешанным отрядом это значит: каждый нейтральный стек по очереди получает ход (очередь по `initiative`, при равенстве — по `id`), и за один вызов подряд может накопиться несколько действий разных стеков. Пример из теста: `fireball` игрока → гоблин (initiative 4) идёт `(7,3) → (4,3)`, затем стрелок (8) идёт `(4,2) → (1,2)` → `battle_update.actions` из трёх элементов (действие игрока + два хода нейтралов). Стрелок с initiative 8 по-прежнему ходит первым, поэтому бой со стражем (8,3) начинается с его авто-хода на старте (`engine.applyMoveHero` → `autoPlayNeutral`), и только потом ход переходит игроку.
- **Исход боя:** проверка победы не менялась — `defenderAlive = units.some(u => u.owner === "neutral")`, т.е. `attacker_wins` наступает только когда мертвы **все** нейтральные стеки: гибель гоблинов (первый `fireball` 5 → 2, второй 2 → 0) бой не заканчивает, пока живы стрелки. `defender_wins` — как раньше, по гибели всех стеков игрока (в т.ч. мгновенно при пустой армии на входе в бой). После победы `finishBattle` очищает тайл целиком (`object = null`, `monster = null`) и ставит героя на него — независимо от того, сколько стеков было в отряде.
- **Клиент (`public/render_map.js`):** `mapSignature` учитывает стеки (`monsterKey`: для одиночного монстра — прежняя строка `type + count`, для отряда — `S` + список), `drawMapStatic` рисует иконку первого стека (`drawMonster`) и для отряда из 2+ стеков — бейдж `drawGuardBadge` в углу тайла с суммарным числом существ. Одиночные монстры выглядят как раньше (без бейджа). `client.js`, `render_battle.js`, `battle_plan.js`, `audio.js`, `index.html`, `style.css` не менялись: несколько нейтральных стеков в бою и в полосе `#battle-order` уже рисуются как обычные юниты (`owner: "neutral"`), подсветка/рамки/анимации работают по `unit.id`.
- **Совместимость со снапшотами (ступень B):** старые `data/rooms.json` с `{ type, count }` читаются как есть; бой, начатый до E6, продолжается без изменений; `finishBattle` и `render_map.js` работают с обоими форматами.
- **Тесты (`npm test`):**
  - новый `test/mixed_guard.test.js` (24 теста): `monsterStacks` (оба формата, мусор, чистота входа); `createBattle` (2 стека — id/позиции/статы, регресс одиночного монстра `neutral_goblin_0` в (7,3), 3 стека с двумя одинаковыми типами → уникальные id и `y = 3, 2, 4`, 6 стеков → вся колонка `3, 2, 4, 1, 5, 0`, первый в очереди по инициативе, пустой отряд/`monster: null`); `autoPlayNeutral` (стрелок первым на старте, оба стека подряд с `round 1 → 2`, два гоблина по `id`, независимые действия стеков — выстрел и подход); исход боя (гибель одного стека не заканчивает бой, `attacker_wins` после последнего, `defender_wins` первым же стеком, `wait` игрока → оба нейтральных хода); `engine` (стражи (8,3)/(8,5) на траве в формате `{ stacks }`, старты героев свободны, `move_hero` на (8,3) → `monsterTileIndex 56` и 2 нейтральных стека, победа тремя `fireball` → тайл 56 очищен, герой на (8,3), `hero.mana = 0`, соседний страж 88 цел, пустая армия → мгновенный `gameOver` с `winnerId: "neutral"`, 3 стека стража (8,5) → `monsterTileIndex 88`, стрелок индекса 2 сходил на старте); статические проверки `render_map.js` (`monsterStacksOf`, `monsterKey`, `drawGuardBadge`, нет `Math.random`).
  - `test/socket.test.js` — новый сценарий `e6-mixed`: `move_hero` (1,1) → (4,3) → (8,3) → `state_update` с `phase: battle`, `monsterTileIndex 56`, юниты `p1_pikeman_0 10`, `neutral_goblin_0 5` (7,3), `neutral_archer_1 2` (после авто-хода в (4,2)), ход у p1; `fireball` по гоблину → `battle_update` с `actions` из трёх элементов (`fireball` + ход гоблина + ход стрелка), мана `{p1: 6, p2: 9}`, гоблин 2, `round 2`, `finalBattle` нет; второй `fireball` добивает гоблинов → бой продолжается (`actions: [fireball, attack neutral_archer_1]`, пикинёр 10 → 8, `round 3`, `monsterTileIndex 56`); третий `fireball` по стрелкам → `state_update` (`actionId: 3`, `phase: adventure`, `finalBattle.ended: "attacker_wins"`, в снимке только `p1_pikeman_0 8`), тайл (8,3) очищен, герой на (8,3), армия `pikeman 8`, `hero.mana = 0`, страж (8,5) не тронут.
  - обновлены ожидания существующих тестов: `test/engine.test.js` — тест «монстры» (5 тайлов + проверки стражей (8,3)/(8,5) и их индексов 56/88). `test/battle.test.js`, `test/damage.test.js`, `test/magic.test.js`, `test/final_blow.test.js` и прежние сценарии `test/socket.test.js` не менялись и проходят.
  - **Прогон E6:** `npm test` → `tests 211`, `suites 45`, `pass 211`, `fail 0` (~5.4 с); `data/` не создаётся, процессов `node` не остаётся.
- **Итог ступени E (E1–E6 закрыты):** автотесты `npm test` (юнит + сокет-интеграция + план анимаций), финальный удар `finalBattle`, единая таблица юнитов и формула урона, второе заклинание `heal` с потолком `initialCount`, мана героя на карте с регенерацией `+2` за `end_turn`, смешанные отряды нейтралов (несколько стеков на тайле и в бою). Новых событий Socket.IO и новых причин отказа ступень E не вводила: неподходящая цель заклинания — существующий `no_target`, зацикливание нейтралов — `auto_play_loop`.

## Панель героя и миникарта — ступень F, шаг F1

Ступень F — клиентский визуал и UX (вариант C): сервер (`server/*`) и протокол Socket.IO не менялись, новых событий, полей состояния и причин отказа нет, зависимости не добавлялись, `Math.random` в рендере не используется. Шаг F1 добавляет панель героя и Canvas-миникарту 16×12.

- **Разметка (`public/index.html`):** новая секция `#hero-panel` между панелью боя и `#status-panel` (остальные ID и кнопки не переименованы): бейдж `#hero-owner`, портрет `#hero-portrait` (Canvas 96×96), `#hero-gold`, `#hero-mines`, `#hero-income`, `#hero-army-total`, список `#hero-army`, миникарта `#minimap-canvas` (Canvas 160×120 = 16×12 тайлов по 10 px) и статическая легенда (p1, p2, Шахта, Город, Монстр).
- **View-model (`public/hero_view.js`, новый ESM-модуль, без DOM и `Math.random`):** `MINE_INCOME_HINT = 100` (UI-хинт, синхронный с `MINE_INCOME` в `server/engine.js`; источник истины — сервер), `UNIT_LABELS` (`pikeman: Пикинёр`, `archer: Стрелок`, `goblin: Гоблин`, неизвестный тип показывается как есть), `getHeroView(state, myPlayerId)` — только читает `state`: `gold`, `ownedMines` (тайлы `object === 'mine' && owner === playerId`), `income = ownedMines * 100` и `incomeText` (`+100 / ход`, `0 / ход`, до старта — `—`), `army` (в фазе `battle` при наличии `state.battle.units` — стеки своей стороны оттуда, иначе из `hero.army`), `total`, `armyEmpty`, `armyInBattle`, `ready`. Вход не мутируется; при `state === null` / отсутствии игрока возвращается заглушка с прочерками.
- **Рендер (`public/render_minimap.js`, новый ESM-модуль, только Canvas 2D, без DOM-поиска, `Math.random` и времени):**
  - `renderHeroPortrait(canvas, playerId)` — векторный портрет 96×96 в стиле героя на карте: круг цвета игрока (`p1 #4a7fd6`, `p2 #d64a4a`, неизвестный — `#6b7268`), белая обводка, шлем `#e6edf5`, золотая полоса и корона `#ffd866`, глаза, «мантия» внизу;
  - `renderMinimap(canvas, state, myPlayerId, fx)` — миникарта 160×120 (10 px на тайл; при других размерах карты масштабируется от `map.width`/`map.height`): трава двух оттенков (детерминированная шахматка), лес с ёлкой, шахта `#7f8487` с золотым слитком и полоской владельца цветом игрока, город (стены + крыша), монстр (красная точка с тёмной окантовкой), герои — круги с белой обводкой (сначала соперник, свой — поверх с дополнительным кольцом); `fx.heroPos[playerId] = { x, y }` двигает маркер в дробную позицию синхронно с проездом героя на большой карте; без `state` — фон и надпись «Ожидание». Миникарта **display-only**: клики не обрабатываются, действий не шлёт.
- **Клиент (`public/client.js`):** импорт `renderHeroPortrait`, `renderMinimap`, `getHeroView`; ссылки на новые элементы с проверкой на `null`; `renderHeroPanel(fx = null)` — тексты и строки армии перестраиваются только при изменении view-model (ключ `lastHeroViewKey`, без `innerHTML`), портрет перерисовывается при смене игрока (`lastHeroPortraitId`), миникарта — каждый вызов (чтобы маркер ехал по `fx.heroPos`); вызывается из `renderAll(fx)` после `renderStatus()`, из `room_joined`, из ветки `game_over` без `state` и при загрузке страницы. В бою панель остаётся видимой и показывает текущие стеки боя (с пометкой «в бою — текущие потери»). Обработчики действий, анимации, `animation_complete` и `socket.emit` не менялись; `Math.random` в `client.js` остался только в `loadOrCreateSessionId`.
- **Стили (`public/style.css`):** `.hero-panel` (grid портрет | информация | миникарта), `.hero-owner--p1/--p2/--none`, `.hero-stats`/`.hero-stat` (доход — зелёный), `.hero-army`/`.army-row`/`.army-empty`/`.army-note`, `.minimap-canvas` и `.minimap-legend` (цветные точки), адаптив `@media (max-width: 700px)` в одну колонку; новых анимаций нет.
- **Тесты (`npm test`):** новый `test/hero_panel.test.js` (22 теста, 4 сьюта): `getHeroView` (заглушки, старт, захват шахты (3,4) → `+100 / ход` и gold 600 после `end_turn`, 2 шахты → `+200 / ход`, чужие/ничьи не считаются, несколько стеков и неизвестный тип, пустая армия/без `hero.army`, фаза `battle` → стеки из `state.battle.units` с фолбэком, чистота `state`); `renderHeroPortrait` (два прогона совпадают, цвета p1/p2/нейтральный, null-canvas, без `Math.random`); `renderMinimap` (детерминизм, все 192 тайла, цвета леса/шахты/города/монстра, полоски владельцев, порядок героев и доп. кольцо, `fx.heroPos`, заглушка «Ожидание», без `Math.random`, чистота `state`); статика (`render_*.js` и `hero_view.js` без `Math.random`, `Math.random` в `client.js` только в `loadOrCreateSessionId`, вызовы `renderHeroPanel`, наличие разметки/стилей). Существующие 211 тестов не менялись.
- **Живой прогон (agent-browser, сервер `PORT=3100`, `SNAPSHOT_DISABLED=1`, две вкладки комнаты):** до старта — прочерки и «Ожидание»; после `game_start` — портрет p1/p2 своего цвета, gold 500, шахт 0, `0 / ход`, `Пикинёр ×10`, миникарта с лесами, шахтами, городами, монстрами и двумя героями; ход на шахту (3,4) → шахт 1, `+100 / ход`, синяя полоска владельца на миникарте; `End turn` → gold 600; бой с монстром (4,2) → панель и миникарта видны, армия с пометкой «в бою — текущие потери», после победы пометка исчезает; F5 в обеих вкладках → `room_joined (reconnected)` + `state_sync`, панель и миникарта восстанавливаются без анимации (`isAnimating: false`); во время проезда героя маркер на миникарте плавно движется по дробным координатам (96 кадров, 25 → 55 px); ошибок в консоли нет, протокол и лог сервера без новых событий и без `timeout`.
- **Проверка:** `npm test` → `tests 233`, `suites 49`, `pass 233`, `fail 0` (~5.1 с); `data/` не создаётся, процессов `node` не остаётся.

## Спрайты, иконки и idle-анимации — ступень F, шаг F2

Ступень F продолжает вариант C: только клиентские файлы (`public/*`), сервер (`server/*`) и протокол не менялись, новых зависимостей и бинарных ассетов нет, `Math.random` в визуальных модулях не используется. Шаг F2 заменяет простые круги юнитов детализированными векторными спрайтами, добавляет мини-иконки в очередь хода и панель героя, детализирует портрет, миникарту и объекты карты и включает детерминированную idle-анимацию юнитов в бою.

- **Новый модуль `public/unit_art.js`** (ESM, только Canvas 2D, без DOM-поиска, `Math.random`, `Date.now`/`performance.now` и таймеров; импортирует `hashString` из `fx.js`):
  - `IDLE = { periodMs: 2200, archerPeriodMs: 1900, goblinPeriodMs: 1500, amplitudePx: 1.1, swayRad: 0.03, earTwitchPx: 2.2 }` — параметры лёгкого «дыхания» (периоды по типам, малые амплитуды);
  - `idlePhaseOf(unit)` — детерминированная фаза `[0, 2π)` из FNV-хеша `id` (фолбэк `type:owner`), поэтому юниты «дышат» не синхронно;
  - `idlePose(unit, timeMs)` → `{ bob, sway, twitch, phase }`: `bob = sin(w)·amplitudePx`, `sway = sin(w + 0.9)·swayRad`, `twitch = sin(2w + phase)·earTwitchPx` только у гоблина; `timeMs` не число/не задан → `0`; вход не мутируется;
  - `drawUnitSprite(ctx, unit, cx, cy, { timeMs, isCurrent })` — спрайты в клетке боя: пикинёр (кираса, наплечники, круглый щит с умбоном, копьё с наконечником, шлем с плюмажом цветом владельца), стрелок (капюшон, колчан со стрелами, лук со стрелой — покачивается, перевязь цветом владельца), гоблин (большие уши с подёргиванием, жёлтые глаза, клыки, дубина, набедренная повязка и бандана цветом владельца), запасной «новобранец» для неизвестного типа; под ногами — овальная подставка цветом владельца, у текущего юнита — белая обводка; владельцы: `p1 #4a7fd6`, `p2 #d64a4a`, `neutral #8a4a8a`;
  - `renderUnitIcon(canvas, type, { owner })` — мини-иконка 24×24 (масштабируется от размера canvas): тёмная скруглённая плитка `#1b211a` с рамкой цветом владельца и эмблемой типа (пикинёр — шлем/щит/копьё, стрелок — капюшон/лук, гоблин — уши/глаза, неизвестный — шлем новобранца); `null`-canvas и canvas без контекста безопасны.
- **Бой (`public/render_battle.js`):** импортирует `drawUnitSprite`; старые примитивы (`UNIT_RADIUS`, `drawPikemanSpear`, `drawGoblinEars`, `drawGoblinTeeth`, `drawArcherBow`) удалены. Число существ — тёмная скруглённая плашка внизу клетки (`drawHitPoints(ctx, count, cx, cy, owner)`: фон `rgba(20, 24, 15, 0.88)`, рамка цветом владельца, `bold 12px sans-serif`, ширина по `measureText` с фолбэком, высота 14, `pillY = cy + CELL/2 - pillH - 2`). `fx.timeMs` (по умолчанию `0`) задаёт кадр idle-позы; одинаковый `timeMs` даёт одинаковый кадр. Сетка/кэш, hover, подсветка заклинаний (`spellTargets`, `spellAlly`, `spellEnemy`, `hoverAlly`), снаряды, частицы, баннер и тряска не менялись.
- **Клиент (`public/client.js`, `public/style.css`):**
  - `collectFx(fx)` — единая сборка `fx` (decor + заклинание + hover + явный `fx`); в бою добавляет `timeMs = reducedMotion ? 0 : now()`, если он не задан явно;
  - **idle-цикл:** отдельный `requestAnimationFrame` (`idleAllowed`, `stopIdleLoop`, `renderIdleFrame`, `idleTick`, `syncIdleLoop`), активен только в бою при `!gameOver && !isAnimating && !decorFx && !reducedMotion` и видимой вкладке (`!document.hidden`); `renderIdleFrame` перерисовывает только `#battle-canvas` через `renderBattle(..., collectFx(null))` — без `renderAll`, DOM-панелей и `socket.emit`; `renderAll` вызывает `syncIdleLoop()` в конце, `cancelActiveAnimation` — `stopIdleLoop()`, `runDecorFx` — `syncIdleLoop()` по завершении, `visibilitychange` останавливает/возобновляет цикл, смена `prefers-reduced-motion` перерисовывает кадр; в `window.tbsDebug` добавлены геттеры `idleRunning` и `idleFrames`;
  - **очередь хода (`renderBattleOrder`):** чип `span.order-chip` теперь содержит `canvas.order-icon` (24×24, `aria-hidden`) и `span.order-chip-label` с прежним текстом `type count (owner)`; DOM пересобирается только при смене ключа очереди (`lastOrderKey = JSON.stringify([round, currentUnitId, queue.map([id, type, count, owner])])`), при выходе из боя ключ сбрасывается и содержимое очищается;
  - **панель героя (`renderHeroPanel`):** в строке армии перед подписью — `canvas.army-icon` (24×24, владелец — `view.playerId`), подпись в `span.army-label`; кэш `lastHeroViewKey` сохранён;
  - **стили:** `.order-chip` — `inline-flex` с зазором 5px и компактными отступами, `.order-icon` 20×20 CSS-px, `.order-chip-label`, `.army-name` — `inline-flex`, `.army-icon` 18×18 CSS-px.
- **Портрет и миникарта (`public/render_minimap.js`):** инварианты F1 сохранены (круг-голова `r = 24`, цвета `#4a7fd6`/`#d64a4a`/`#6b7268`/`#ffd866`/`#e6edf5`/`#22110e`/`#ffffff`, у p2 нет `#4a7fd6`). Портрет детализирован: плюмаж цветом игрока, виньетка панели, тень кромки и блик-дуга шлема, нащёчники, блики в глазах, складки и кант мантии, брошь-застёжка, грани короны и самоцвет; для объёма добавлены оттенки владельцев (`ownerShade`: p1 `#2f5a9e`/`#8fb4ec`, p2 `#9c3030`/`#f08c8c`, нейтрал `#454a43`/`#a8b0a2`). Миникарта: двухъярусная ёлка со стволом; шахта — скала со штольней и бликом слитка; город — замок с зубцами, воротами, крышей-башней и флажком; монстр — тип по первому стеку (`firstGuardType`): гоблин с ушами и клыками или стрелок с капюшоном и луком; у маркеров героев — золотая корона-маркер (полигон, без дополнительных `arc` радиусов 3.8/5.6); 192 тайла, полоски владельцев, точки героев (`r = 3.8`, соперник → свой), кольцо своего (`r = 5.6`), `fx.heroPos` и «Ожидание» — без изменений.
- **Карта (`public/render_map.js`):** кэш фона и его ключи (`mapSignature`, `monsterKey`, `monsterStacksOf`, `ensureMapBackground`, `invalidateMapCache`) не менялись. `drawTown` — замок: зубчатые стены, две башни с коническими крышами и флажками, донжон с золотым знаменем, ворота с решёткой, окна-бойницы; `drawMine` — скальные грани (детерминированно из `hash2` координат тайла), деревянная крепь, тёмный вход в штольню, золотой слиток с бликом, флажок владельца; `drawMonster` — гоблин-страж (уши, щелевидные глаза, брови, клыки, дубина) и стрелок-страж (капюшон, лук, колчан со стрелами); `drawGuardBadge(ctx, px, py, total)` — скруглённая тёмная плашка с контрастной рамкой и фолбэком `measureText` (как раньше — только для отрядов из 2+ стеков). Статика карты остаётся в offscreen-кэше, динамический слой (герои, hover, частицы, floaters) — поверх.
- **Тесты (`npm test`):** новый `test/unit_art.test.js` (40 тестов, 7 сьютов): `unit_art` — `IDLE`/`idlePhaseOf`/`idlePose` (периодичность, амплитуды, `NaN`/`undefined` → 0, чистота входа), детерминизм и различие кадров спрайтов по `timeMs` и типам, детали пикинёра/стрелка/гоблина/новобранца, цвета владельцев, белая обводка только у текущего, `Math.random` запрещён; `renderUnitIcon` — детерминизм, цвета владельцев, масштаб 48×48 (`scale 2`), `null`-safe; `renderBattle` — плашка числа существ (позиция, цвета, `measureText`), детерминизм при одинаковом `timeMs`, `timeMs = 0` по умолчанию, чистота `state`; `render_minimap` — новые детали портрета/миникарты и сохранённые инварианты F1, тип стража по первому стеку, `fx.heroPos`; `render_map` — счётчики offscreen-кэша (тот же `state` → без перерисовки, смена владельца/стеков → ровно одна перерисовка, `invalidateMapCache` → новый canvas), детали замка/шахты/стражей, бейджи 7 и 8, динамический слой; статика — `unit_art.js` без `Math.random`/часов/таймеров/DOM, `render_battle.js` без старых примитивов, `client.js` — гейты idle-цикла, `renderIdleFrame` без DOM/`socket.emit`/`renderAll`, `lastOrderKey`, иконки, `style.css`. Существующие 233 теста (включая инварианты F1 в `hero_panel.test.js` и строковые проверки `magic.test.js`/`mixed_guard.test.js`) не менялись.
- **Живой прогон и производительность (agent-browser, сервер `PORT=3100`, `SNAPSHOT_DISABLED=1`, две вкладки `?room=f2live`):** бой с гоблином (4,2) — спрайты пикинёра и гоблина, плашки «10»/«3» с рамкой владельца, чипы очереди с иконками; `idleRunning: true`, за 2 с — 120 кадров rAF (средний интервал 16.66 мс, p95 16.8 мс, max 16.8 мс), `idleFrames` 3986 → 4038, 0 long tasks, 0 мутаций DOM в `#battle-order`; `Wait` → на время анимации и decor-эффекта `idleRunning: false` (кадры не растут), после завершения — снова `true`, «Раунд 2»; победа файрболом → карта, idle выключен, чипы очереди очищены; `Build Barracks` + `Recruit archer` → в панели героя две строки с иконками (`Пикинёр ×10`, `Стрелок ×1`); бой со стрелком (7,4) — стрелки p1 и neutral с луками/капюшонами, в очереди 3 чипа с иконками; после победы — карта с новыми замками/шахтами/стражами (бейджи 7 и 8), портрет и миникарта; у p2 (`#you: p2`) панель и иконка армии обновляются; ошибок в консоли нет, лог сервера без `timeout`, `data/` не создавалась.
- **Проверка:** `npm test` → `tests 273`, `suites 56`, `pass 273`, `fail 0` (~5.3 с); `node --check` изменённых ESM-модулей (`unit_art.js`, `render_battle.js`, `render_map.js`, `render_minimap.js`, `client.js`) — OK; `data/` не создаётся, процессов `node` не остаётся.

## Туман войны — ступень F, шаг F3

Ступень F завершается шагом F3: клиентский туман войны поверх карты и миникарты. Как и раньше, меняются только клиентские файлы (`public/*`); `server/*` и протокол Socket.IO не тронуты, новых зависимостей, `Math.random` и таймеров нет. Туман — только отображение: `state` с сервера не фильтруется и клиент его не мутирует, окончательная проверка ходов и атак — на сервере.

- **Модель (`public/fog.js`, новый ESM-модуль, без DOM/window, `Math.random` и времени):**
  - `FOG_STATE = { unseen: 0, explored: 1, visible: 2 }`; `FOG = { heroRadius: 4, mineRadius: 2, townRadius: 3 }` (ромб Манхэттена, как радиус хода 5).
  - `sourcesOf(state, playerId)` — обзор дают только свой герой (`hero.pos`, радиус 4), свои шахты (`tile.object === 'mine' && tile.owner === playerId`, радиус 2) и свой стартовый город (`player.townPos`, радиус 3); чужие шахты и герой обзор не дают.
  - `computeVisible(state, playerId)` → `Uint8Array(width*height)` из 0/1; `mergeExplored(explored, visible)` — объединение без мутации входов (разведанное не забывается); `fogViewFor(state, playerId, explored, { revealAll })` → `{ width, height, cells, allVisible }` (`cells[i]`: 0 unseen / 1 explored / 2 visible; при `state.phase === 'gameOver'`, `state.winnerId` или `revealAll` все клетки visible, `allVisible: true`); `cellFog(view, x, y)`, `isVisibleCell(view, x, y)` (вне карты/без снимка — unseen).
  - Память: ключ `tbs:fog:<roomId>:<playerId>` (рядом с `tbs:session:<roomId>`), строка `'0'/'1'` длины 192 (`width*height`); `fogStorageKey`, `serializeExplored`, `parseExplored`, `loadFogMemory`, `saveFogMemory`, `clearFogMemory` — все обращения к переданному storage в `try/catch` (недоступный `sessionStorage`/квота → безопасный фолбэк, функции никогда не бросают), битые/короткие/чужие данные → нули.
- **Клиент (`public/client.js`):** состояние `fogExplored`, `fogView`, `fogMemoryKey`, `fogSaved`; `updateFog({ reset, load })` пересобирает память и снимок: `game_start` — `reset` (новая партия очищает память), `state_sync` (F5/реконнект) — `load` (память читается из `sessionStorage` и дополняется текущей видимостью), `state_update` и `game_over` — слияние с текущей видимостью; при `gameOver` — `revealAll: true`, туман снимается полностью у обоих игроков. `collectFx` добавляет `fx.fog = fogView` для `renderMap`, `renderHeroPanel` передаёт `fog: fogView` в `renderMinimap`; до старта `fogView = null`. `isAttackMapTile` возвращает `false` на невидимой клетке: на скрытых (unseen/explored) монстре или герое соперника нет красной «атакующей» рамки и `hover.attack`; ход в туман (белая рамка и клик) разрешён — проверяет сервер. В `window.tbsDebug` — геттер `fog` (`allVisible`, `visible`, `explored`, `unseen`, `storageKey`) и `fogAt(x, y)` → `'visible' | 'explored' | 'unseen'`. Инварианты прежних шагов сохранены (`Math.random` только в `loadOrCreateSessionId`, `renderHeroPanel(fx)` в `renderAll`, конец файла без изменений).
- **Карта (`public/render_map.js`):** туман опционален — `fx.fog`; без него (и при `allVisible`) карта рисуется как раньше, поэтому старые вызовы и инварианты F1/F2 не меняются. Кэш фона, `mapSignature`/`monsterKey`/`monsterStacksOf` не трогались — туман рисуется динамическим слоем `drawFogPass` поверх кэша: `unseen` — непрозрачная тьма `#0c110d` с тонкой сеткой (ландшафт, объекты, монстры и полосы владельцев скрыты); `explored` — монстр из кэша затирается базой тайла (трава/лес + детерминированная текстура + сетка), поверх — полупрозрачная вуаль `rgba(8, 12, 9, 0.52)` (лес, шахты, города остаются видны); `visible` — без изменений. Герой соперника рисуется только на видимой клетке (или без тумана / при `allVisible`), свой — всегда; hover-рамка красная только на видимой цели, на скрытой — белая.
- **Миникарта (`public/render_minimap.js`):** `renderMinimap(canvas, state, myPlayerId, fx)` сохраняет сигнатуру, туман — опциональный `fx.fog`; без него — прежний рендер F2. `unseen` — только тьма (10×10); `explored` — ландшафт, шахта (полоска владельца поверх вуали) и город под вуалью, монстр не рисуется; `visible` — детальный рендер F2; герой соперника — только на видимой клетке, свой — всегда с кольцом `r = 5.6`; 192 тайла, `fx.heroPos`, цвета и инварианты F1/F2 сохранены.
- **Тесты (`npm test`):** новый `test/fog.test.js` (29 тестов, 5 сьютов): модель (радиусы, старт p1/p2, граница манхэттена, свои/чужие шахты, `mergeExplored`, `cellFog`, gameOver/`winnerId`/`revealAll`, чистота `state`, запрет `Math.random`); память (ключ, round-trip, изоляция комнат/игроков, битые данные → нули, недоступный storage); `renderMap` с `fx.fog` (тьма/вуаль, затирание монстра, скрытие героя соперника, `allVisible` = кадр без тумана, независимость offscreen-кэша от тумана, hover, чистота); `renderMinimap` с `fx.fog` (192 тайла, скрытие монстров/героя, шахта с полоской и город в explored, `allVisible`, `fx.heroPos`); статика (`fog.js` без DOM/часов/`Math.random`, `fx.fog` опционален, привязки `client.js`, инварианты F1/F2). Существующие 273 теста не менялись.
- **Живой прогон (agent-browser, сервер `PORT=3100`, `SNAPSHOT_DISABLED=1`, две вкладки `?room=f3live`):** старт — у p1 `visible 24 / explored 0 / unseen 168`, `(1,1)` и гоблин `(4,2)` visible, `(14,10)` и шахта `(3,4)` unseen; у p2 зеркально, свои ключи `tbs:fog:f3live:p1` и `:p2` (строка 192); на миникарте p1 только свой герой (`#4a7fd6`, 24 px), герой p2 и его объекты скрыты (0 px `#d64a4a`), 168 тайлов тьмы; ход p1 на шахту `(3,4)` → `visible 47 / explored 1`, в памяти 48 единиц, шахта захвачена; F5 p1 → `room_joined (reconnected)` + `state_sync`, счётчики и память сохранились (47/1/48); путь `(4,4)` → `(5,4)` → `(4,4)` → страж `(8,3)` становится `explored` (50/14/128), hover по нему `{attack: false}` (белая рамка), по видимому гоблину `(4,2)` — `{attack: true}`, на миникарте в тайле `(8,3)` 0 «монстровых» пикселей, на карте — трава под вуалью; бой со стрелками `(7,4)` и серия Wait → поражение p1: в обеих вкладках `allVisible: true`, `visible 192 / unseen 0`, на миникарте и карте видны оба героя, все монстры (стражи 7/8) и объекты; ошибок в консоли нет, лог сервера без `timeout`, `data/` не создавалась.
- **Проверка:** `npm test` → `tests 302`, `suites 61`, `pass 302`, `fail 0` (~5.4 с); `node --check` изменённых ESM-модулей (`fog.js`, `render_map.js`, `render_minimap.js`, `client.js`, `test/fog.test.js`) — OK; `data/` не создаётся (после уборки), процессов `node` не остаётся.

## Цвета игроков — шаг G1.2 (ступень G)

Шаг G1.2 добавляет игрокам цвет (`players[].color`: `blue` | `red` | `green` | `gold`) и действие карты `choose_color`; цвета из `state` используются во всех рендерах (карта, миникарта, портрет, спрайты, иконки, плашки и чипы). Сервер хранит только имя цвета, визуальные палитры — в чистом `public/player_colors.js`. UI-выбора цвета (кнопки/палитра/HUD) в этом шаге нет — управление только через действие `choose_color`; оно появится в следующих шагах.

- **Сервер (`server/engine.js`).** `PLAYER_COLORS = ['blue', 'red', 'green', 'gold']`, `DEFAULT_PLAYER_COLORS = { p1: 'blue', p2: 'red' }` (оба экспортируются). `createInitialState` задаёт `players[].color`: `p1` — `blue`, `p2` — `red`. `applyAction` в `adventure` в свой ход вызывает `applyChooseColor(state, action.color)`; порядок проверок: `wrong_phase` → `not_your_turn` → `bad_action` (общая форма) → `bad_action` (цвет отсутствует/не строка/не из палитры, с учётом регистра) → `color_taken` (цвет эффективно занят соперником) → успех. Успех — копия `state`, `players[currentPlayerId].color = color`, `actionSeq += 1`; `hero.movePoints`, герой, мана, золото и карта не меняются; выбрать свой текущий цвет можно; отказ не меняет `state`.
- **Старые снапшоты.** Без `color` (или с невалидным значением) игрок эффективно имеет фолбэк `p1: blue`, `p2: red` — в том числе при проверке `color_taken`. Цвет сохраняется после `end_turn` и переживает снапшот (`rooms.json`).
- **Палитра (`public/player_colors.js`, новый чистый ESM, без DOM, `Math.random`, времени и таймеров).** `PLAYER_COLOR_NAMES`, `DEFAULT_PLAYER_COLORS`, `PLAYER_PALETTES` (у каждого цвета `base/light/dark`, `shade.dark/shade.light` и `ui.background/ui.text`); `isPlayerColor`, `normalizePlayerColor`, `paletteForPlayer`, `playerColorFor`, `playerColorMap`, `playerPaletteMap` — только чтение `state` с фолбэками. `blue`/`red` сохраняют прежние значения (`#4a7fd6/#9fc0ff/#2c4f8f` и `#d64a4a/#ff9f9f/#8f2c2c`, `shade` `#2f5a9e/#8fb4ec` и `#9c3030/#f08c8c`), `green`/`gold` — новые различимые цвета.
- **Рендеры.** `render_map.js`: палитры обоих игроков из `state` — цвет героев и флажков шахт; `mapSignature` включает цвета и полный `tile.owner` (смена цвета или владельца перерисовывает offscreen-кэш фона). `render_minimap.js`: полоски владельцев шахт и маркеры героев из `state`; `renderHeroPortrait(canvas, playerId, color)` — необязательный третий аргумент, `base` и `shade` из палитры, старый вызов без цвета даёт прежние blue/red, `neutral`/без игрока — нейтральный. `unit_art.js`: `drawUnitSprite(..., { color })`, `renderUnitIcon(canvas, type, { owner, color })`; фолбэк без цвета — blue/red по владельцу, нейтральная палитра от цвета не зависит. `render_battle.js`: `fx.playerColors = { p1, p2 }` для спрайтов и рамок плашек; без него или при невалидном значении — blue/red.
- **Клиент (`public/client.js`).** Импортирует `paletteForPlayer`, `playerColorMap`. `collectFx` всегда добавляет `playerColors` из `state` (включая idle-кадры боя). `renderBattleOrder`: цвета обоих игроков входят в `lastOrderKey`, `color` передаётся в `renderUnitIcon`, рамка/текст чипов — inline из палитры (`styleOrderChip`). `renderHeroPanel`: цвет в `viewKey`, `color` у иконок армии, inline-цвета плашки владельца (`styleHeroOwner`, сброс для `neutral`/none), портрет перерисовывается по ключу `playerId:color`. Палитра и миникарта сами читают цвета из `state`.
- **Тесты.** Новый `test/player_colors.test.js` — 32 теста, 7 сьютов: сервер (дефолты, успех, повтор своего цвета, `color_taken`, освобождение цвета, `bad_action`, `not_your_turn`/`wrong_phase`, старые снапшоты, сохранение очков движения и цвета после `end_turn`); модуль палитр (4 цвета, значения blue/red, уникальные `base`, валидация/фолбэки, чтение `state` без мутации, чистота); `render_map` (герои/флаги из `state`, фолбэк, сброс кэша при смене цвета и владельца `p1 → p2`); `render_minimap` (полоски/маркеры, портрет с цветом и фолбэками); `unit_art` (спрайты/иконки с `color`, фолбэк, neutral); `render_battle` (PvP и монстр с `fx.playerColors`, фолбэк); `client.js` (импорт, `collectFx`, ключи кэша, inline-цвета, портрет, иконки). В `test/unit_art.test.js` обновлены 2 строковых regex-ожидания под новые вызовы; остальные тесты не ослаблялись.
- **Проверка:** `node --check` изменённых модулей — OK; `npm test` → `tests 357`, `suites 75`, `pass 357`, `fail 0` (~5.3 с); `data/` удалена, процессов `node` нет. UI-элементов шаг не добавляет; живой браузерный смоук запланирован в G1.3.

## Очки перемещения героя — шаг G1.3 (ступень G, G1 закрыт)

Шаг G1.3 показывает остаток очков перемещения героя в панели «Герой» строкой **`Шаги: X/8`** и делает подсветку доступных тайлов карты и hover-радиус зависимыми от остатка очков. Сервер (`server/*`) и протокол не менялись: источник истины — `hero.movePoints` из `state`, клик по карте по-прежнему отправляет `move_hero` безусловно и валидируется сервером.

- **View-model (`public/hero_view.js`).** `MAX_MOVE_POINTS_HINT = 8` — UI-хинт, синхронный с `MAX_MOVE_POINTS` в `server/engine.js`. `availableMovePoints(hero)` — единственная нормализация остатка для UI/hover/подсветки, повторяет серверную: нет героя/поля или значение не целое → 8, отрицательное → 0 (`Math.max(0, mp)`), иначе — само значение. `getHeroView` возвращает `movePoints` и `movePointsText`: в фазе `adventure` — остаток и `` `${movePoints}/8` ``; в `battle`, `gameOver` и заглушке (до старта/нет игрока) — `null` и `'—'`. `state` только читается.
- **Разметка (`public/index.html`).** В `.hero-stats` панели героя после строки дохода добавлено `<div class="hero-stat">Шаги: <span id="hero-move-points">—</span></div>`. Подпись `Шаги:` (не `Ход:`) — чтобы не дублировать поле `Ход: p1` в панели «Статус».
- **Клиент (`public/client.js`).** Импортирует `availableMovePoints`; `MAP_MOVE_RANGE = 5` — UI-хинт, синхронный с `MOVE_RANGE` в `server/engine.js`; `heroMovePointsEl = #hero-move-points`. `isReachableMapTile(x, y)` считает радиус `Math.min(availableMovePoints(me.hero), MAP_MOVE_RANGE)` — от него зависят hover-рамка и курсор `pointer` (клик и отправка `move_hero` не изменились). В `renderHeroPanel` `view.movePoints` входит в `viewKey`, а в keyed-блоке обновляется `heroMovePointsEl.textContent = view.movePointsText` — поэтому строка обновляется и после обычных ходов (при том же золоте/армии). Вне `adventure` текст `'—'`.
- **Карта (`public/render_map.js`).** `isReachable(hero, tile)` (подсветка доступных тайлов) использует радиус `Math.min(availableMovePoints(hero), MOVE_RANGE)`; лес по-прежнему непроходим, монстр и герой соперника на тайле — валидные цели и подсвечиваются в пределах бюджета. Вызов — `isReachable(me.hero, tile)`. Offscreen-кэш фона и `Math.random` не менялись.
- **Поведение.** Старт хода: `8/8` → после перехода на N клеток: `(8−N)/8`; при 3 очках подсвечиваются/дают `pointer` только тайлы на расстоянии ≤ 3; при 0 — только клетка героя; `End turn` (и победа в бою с монстром — остаток сохраняется) — по серверным правилам G1.1. В бою, после `gameOver` и до старта — `Шаги: —`. Старые снапшоты без `movePoints` / с нечисловым значением показывают `8/8`, с отрицательным — `0/8` (как на сервере). Бюджеты анимаций (`< 3000 мс`) не менялись.
- **Тесты (`test/hero_panel.test.js`).** 22 → 31 тест (+9, сьютов 4 → 5): view-model (`8/8 → 3/8 → 8/8` после ходов, старые/невалидные снапшоты → `8/8`, отрицательное → `0/8`, `battle`/`gameOver`/заглушка → `null`/`'—'`); юнит-тест `availableMovePoints`; `renderMap` с fake-document — подсветка ровно на радиусе 5 при 8 очках, на радиусе 3 при 3, только свой тайл при 0, старые/невалидные → радиус 5, отрицательное → 0, лес исключён; HTML `#hero-move-points` и подпись `Шаги:`; статические проверки `client.js` (`MAP_MOVE_RANGE`, `isReachableMapTile`, `viewKey`, обновление текста), `hero_view.js` и `render_map.js`. Прежние тесты не ослаблялись.
- **Проверка:** `node --check` (`hero_view.js`, `client.js`, `render_map.js`, `test/hero_panel.test.js`) — OK; `node --test test/hero_panel.test.js` → 31/31; `npm test` → `tests 366`, `suites 76`, `pass 366`, `fail 0` (~6.7 с). Живой смоук (сервер на порту 3000, две вкладки `?room=g13smoke`, первая — p1, вторая — p2): старт — `Шаги: 8/8` у обоих; p1 клик на (6,1) (расстояние 5) → `3/8`, `seq 1`, золото 500; при 3 очках hover (9,1) (расстояние 3) → `pointer`, hover (10,1) (расстояние 4) → без курсора; повторный клик на (9,1) → `0/8`; `End turn` → ход p2, `8/8` у обоих; ошибок JS в консоли нет (только штатный 404 `favicon.ico`), в логе сервера `animation_complete left=0` на все три действия, без `timeout`. Уборка: вкладки закрыты, сервер остановлен, `data/` удалена, процессов `node` нет, порт 3000 свободен.

## Классическая тактика боя — ступень G2

Ступень G2 добавляет бою три классических правила: ответный удар, ближний бой стрелков и действие «Оборона». Все правила — на сервере (`server/battle.js`); протокол не меняется (новое действие `defend`, новые поля юнита `retaliated` / `defending`, новых причин отказа нет).

- **Ответный удар (`retaliated`).** Каждый стек 1 раз за раунд автоматически отвечает на первую ближнюю атаку по нему — если выжил после удара. Флаг `retaliated` сбрасывается в начале нового раунда (там же, где `hasMoved` / `hasActed`). Ответ считается тем же `calcDamage` / `damageAgainst` (цель → атакующий) с учётом `unitDefense` (в т.ч. «Обороны»), стрелок отвечает вполсилы. Ответный удар может убить инициатора — тогда исход боя (`attacker_wins` / `defender_wins`) считается уже с его гибелью. Стрельба с дистанции > 1, `spell` и `defend` ответного удара не вызывают.
- **Ближний бой стрелков.** Если рядом (манхэттен 1) со стрелком (`range > 1`) стоит живой враг, стрелок заблокирован: `isBlockedInMelee(battle, unit)` = true, `effectiveRange(battle, unit)` = 1 — стрелять на дистанцию нельзя (`out_of_range`), а удар вплотную идёт вполсилы: `max(1, floor(урон / 2))` (`damageAgainst(attacker, target, half)`). Блок снимается, как только соседний враг погиб или отошёл. ИИ нейтралов использует `effectiveRange` и половинный урон в оценке «добиваемости», поэтому не шлёт нелегальных атак.
- **«Оборона» (`defend`).** Новое действие боя: `hasActed = true`, `defending = true` → `unitDefense` даёт `+DEFEND_BONUS` (2) к защите. Бонус действует до начала следующего хода этого отряда (сбрасывается вместе с `retaliated` при смене раунда), уменьшает входящий урон и урон ответного удара по защищающемуся, на `fireball` не влияет, не стакается (юнит уже `hasActed`). ИИ нейтралов `defend` не использует.
- **Совместимость.** `normalizeBattle` требует у юнитов булевы `retaliated` / `defending` и дозаполняет их `false` для старых снапшотов (идемпотентно); бой из снапшота до G2 продолжается без миграции.
- **Клиент.** `public/index.html` — кнопка **«Оборона (+2)»** (`#defend-btn`) в `.battle-controls`; `public/style.css` — стальные стили кнопки (hover/active/focus/disabled как у остальных). `public/battle_plan.js` — UI-хинты `DEFEND_BONUS = 2`, `MELEE_RANGE = 1`, `isBlockedInMelee(unit, units)`, `effectiveAttackRange(unit, units)`; в `planBattleTransition` попадание без своего действия в `actions` помечается `hit.retaliation = true` (и `hasRetaliation` в плане). `public/client.js` — обработчик `#defend-btn` (`battle_action { type: 'defend' }`), `setButtonDisabled(defendBtn, !unit)` в `updateControls`, hover-радиус боя по `effectiveAttackRange`, ответный удар играется второй половиной перехода (выпад и «-Δ» сдвинуты на `duration / 2`; длительность не выросла — 300 мс ≤ `FINAL_BLOW_BUDGET_MS`). `public/render_battle.js` — подсказки атаки по `effectiveAttackRange`, маркеры в углах клетки: синий щит у `defending` и перечёркнутый кружок у заблокированного стрелка (`drawDefendBadge` / `drawMeleeBlockBadge`, детерминированно).
- **Тесты.** Новый `test/tactics.test.js` — 31 тест, 6 сьютов: флаги и `normalizeBattle` (старые снапшоты, битые значения, идемпотентность); ответный удар (1 раз за раунд, только ближний бой, гибель инициатора, `defender_wins`, вполсилы у стрелка, учёт «Обороны», сброс в новом раунде); ближний бой стрелков (`isBlockedInMelee` / `effectiveRange`, `out_of_range` на дистанции, половинный урон, снятие блока, ИИ); `defend` (флаги, +2 к защите на числах 6 vs 9, срок действия, `fireball` игнорирует, отказы `not_your_unit` / `wrong_unit` / `unknown_action`, старый снапшот); план анимации (два попадания, пометка ответного, быстрый путь для `defend`, хинты); статические проверки клиента (кнопка, стили, маркеры, отсутствие `Math.random`).
- **Обновлены старые тесты** (поведение изменилось — цифры и сценарии): `test/battle.test.js` (хелпер `mkUnit` и `createBattle` с новыми полями; «нелетальный удар» — добавлен ответный удар; «wait при блокировке» — гоблин гибнет от ответного удара, раунд остаётся 1; «выбор цели: из недобиваемых» и «при равном count — ближайший» — гибель атакующего от ответного удара и половинный урон стрелка); `test/damage.test.js` (хелпер; «один и тот же стек бьёт по-разному» и «минимальный урон 1 в бою» — цели отвечают и убивают инициатора); `test/magic.test.js`, `test/mixed_guard.test.js`, `test/final_blow.test.js` (хелперы `mkUnit` с флагами); `test/socket.test.js` (`e2-neutral` — подход на 2 клетки, затем вплотную: стрелок бьёт вполсилы 8 → 7 и гибнет от ответного удара; `e5-heal` — лечение на полный стек, затем победа ответным ударом); `test/engine.test.js` (комментарий: стрелок добивает вплотную вполсилы).
- **Проверка:** `node --check` изменённых ESM-модулей (`client.js`, `battle_plan.js`, `render_battle.js`) — OK; `npm test` → `tests 397`, `suites 82`, `pass 397`, `fail 0` (~5.4 с). Живой смоук (сервер `PORT=3100`, `SNAPSHOT_DISABLED=1`, две вкладки `?room=g2live`): старт боя с гоблином (4,2) — `retaliated: false, defending: false`, кнопка «Оборона (+2)» активна; `Wait` ×2 — гоблин подходит (7,3) → (4,3) → (1,3), раунды 2 → 3; клик «Оборона» → `state_update` с `finalBattle.actions = [defend, attack neutral_goblin_0 → p1_pikeman_0]`, `finalBattle.battle.units = [p1_pikeman_0 9 (0,3) ret=true def=true]` (гоблин ударил на 1 вместо 2 из-за +2 к защите и погиб от ответного удара), `ended: attacker_wins`, герой на (4,2) с `pikeman 9`; ошибок страницы нет, в логе сервера `[battle] ... type=defend seq=2 ended=attacker_wins` и `animation_complete left=0` (два `animation_in_progress` — от скриптового двойного клика при фоновой вкладке p2, не из UI). Уборка: браузер закрыт, сервер остановлен, `data/` и временные логи удалены, процессов `node` нет, порт 3100 свободен.

## Резкая HD-графика и полоски HP/MP — ступень G3

Ступень G3 решает две задачи: убирает «мыло» Canvas на экранах с масштабированием Windows (`devicePixelRatio ≠ 1`) и добавляет наглядные полоски HP/MP. Логические размеры канв и все координаты кликов/хит-тестов не изменились, протокол не менялся; единственное новое поле сервера — `topHp` у юнита боя.

- **Масштаб буфера (`public/canvas_scale.js`, новый чистый модуль).** `MAX_CANVAS_SCALE = 4`; `normalizeDpr(v)` (мусор/0/отрицательное → 1, потолок 4), `readDevicePixelRatio(win)`, `renderScale(logicalW, cssW, dpr) = clamp(dpr × cssW / logicalW)` (скрытая канва → только `dpr`), `bufferSize`, `canvasScaleOf(canvas, logicalW)` (буфер / логический размер), `applyCanvasScale(ctx, scale)` (`setTransform(scale,0,0,scale,0,0)` — вызывается **только** при `scale > 1`), `logicalSizeOf(canvas)` (логические размеры из `dataset`, его пишет `syncCanvasBuffer`), `syncCanvasBuffer(canvas, logicalW, logicalH, dpr, cssW)` — переписывает `canvas.width/height` только при изменении и возвращает `{ width, height, scale, changed }`; высота считается из ширины, поэтому пропорции (и `height: auto` в CSS) не съезжают.
- **Рендеры (`render_map.js`, `render_battle.js`, `render_minimap.js`).** Логические размеры: карта и бой 512×384, миникарта 160×120 (`MINIMAP_WIDTH`/`MINIMAP_HEIGHT`), портрет 96×96 (`PORTRAIT_SIZE`) — константы экспортированы из `render_minimap.js`. Каждый рендер берёт масштаб из буфера (`canvasScaleOf`), вызывает `applyCanvasScale` и `clearRect(0, 0, logicalW, logicalH)`. Offscreen-кэши фона/сетки хранятся в том же масштабе: ключ кэша включает `@scale` (`mapSignature@scale`, `8x6@scale`), буфер фона = logical × scale. Блит фона — `drawImage(bg, 0, 0, logicalW, logicalH)`, баннер раунда — по `logicalW / 2`. Прежние канвы 512×384 / 160×120 / 96×96 дают `scale = 1`, поэтому лог вызовов контекста в старых тестах не изменился.
- **Клиент (`client.js`).** `syncCanvasBuffers()` пересобирает буферы `#map-canvas`, `#battle-canvas`, `#minimap-canvas`, `#hero-portrait` под `devicePixelRatio` и CSS-ширину (`clientWidth` без рамки, фолбэк `getBoundingClientRect`), вызывается в `renderAll` (после переключения панели), при загрузке и по событиям: `resize`, `ResizeObserver` на панелях/канвах и смена DPR через `matchMedia('(resolution: Xdppx)')` (троттлинг через `requestAnimationFrame`, перерисовка только если буфер изменился). `canvasPoint(canvas, event)` переводит клик в **логические** пиксели через `logicalSizeOf` (раньше делил на `rect.width` от буфера — при DPR 2 клики уезжали вдвое). Отладка: `window.tbsDebug.canvasScale` → `{ dpr, map, battle, minimap, portrait }` с `{ width, height, logicalWidth, logicalHeight, scale }`.
- **Модель HP (`public/hp_view.js`, новый чистый модуль).** `unitHp(unit)` (фолбэк 1), `unitTopHp(unit)` (здоровье верхнего существа 1..hp, битое → hp), `stackHp = (count − 1) × hp + topHp`, `stackMaxHp = max(count, initialCount) × hp`, `hpRatio`, пороги цвета `high ≥ 0.6`, `mid ≥ 0.3`, иначе `low` (`BAR_COLORS`: `#5fd35f` / `#ffd866` / `#ff5a4a`), `stackBar(unit)` и `valueBar(value, max)` → `{ ratio, percent, level, color, text }`; UI-хинты `HERO_MAX_HP_HINT = 100`, `HERO_MAX_MANA_HINT = 9` (синхронны с `hero.hp` старта и `START_MANA`).
- **Сервер (`server/battle.js`).** `makeUnit` ставит `topHp: stats.hp`; `normalizeBattle` требует целый `topHp` в `1..hp` и дозаполняет старые снапшоты полным `hp` (идемпотентно); `heal` поднимает верхнее существо до полного `hp`. Правила урона не менялись: `count` по-прежнему уменьшается на целых существ, `topHp` — задел для частичного здоровья верхнего юнита (модель полоски уже его учитывает).

- **UI полосок (`index.html`, `style.css`, `client.js`, `render_battle.js`).** В панели героя — `.hero-vitals`: полоски **HP** (`#hero-hp-bar/fill/text`) и **Мана** (`#hero-mana-bar/fill/text`), в панели боя — полоска маны рядом с подписью (`#battle-mana-bar/fill`), в списке армии — полоска HP стека (`.army-hp`, только в бою, где есть `hp`/`initialCount`; вне боя `hpBar: null`). Все полоски — `role="progressbar"` с `aria-valuemin/valuemax/valuenow`; `paintStatBar` ставит ширину в процентах, класс цвета (`stat-bar-fill--high/mid/low` или `--mana`) и текст `значение/максимум`. `hero_view.js` отдаёт `hp/hpText/hpBar`, `mana/manaText/manaBar` (в бою мана — `battle.mana`, вне боя — `hero.mana`) и `hpBar` у стеков; `viewKey` в `client.js` включает `hp`, `mana` и `hp/hpMax` стеков. На канве боя `drawStackHpBar` рисует полоску 40×4 над плашкой числа существ (`cy + CELL/2 − 14 − 2 − 4 − 2`), длина — доля HP стека, цвет — `barColor(ratio)`.
- **Тесты.** Новый `test/hidpi_hp.test.js` — 30 тестов, 6 сьютов: `canvas_scale.js` (нормализация DPR, `renderScale`, `bufferSize`, `canvasScaleOf`, `applyCanvasScale`, `logicalSizeOf`, `syncCanvasBuffer` с идемпотентностью и дробным масштабом); `hp_view.js` (фолбэки, формулы, пороги, `stackBar`/`valueBar`, синхронность хинтов с сервером); `topHp` в `server/battle.js` (`createBattle`, `normalizeBattle` старых/битых снапшотов, `heal`); рендеры на увеличенных канвах (`setTransform(2)`, логический `clearRect`, фон-кэш в масштабе, блит `drawImage` в 512×384, `scale = 1` без `setTransform`); полоска HP на канве (полный стек, половина, раненое верхнее существо); `hero_view.js` (HP/мана, бой, битые данные); статические проверки `client.js` / `index.html` / `style.css`. Механически обновлены хелперы `mkUnit` (поле `topHp`) в `battle.test.js`, `damage.test.js`, `final_blow.test.js`, `magic.test.js`, `mixed_guard.test.js`, `tactics.test.js` и три `deepEqual` по `view.army` в `hero_panel.test.js` (добавлен `hpBar`).
- **Проверка:** `npm test` → `tests 427`, `suites 88`, `pass 427`, `fail 0` (~5.4 с). Живой смоук (сервер на порту 3000, две вкладки `?room=g3smoke`, окно 1280×900 с `deviceScaleFactor = 2`): `tbsDebug.canvasScale` → `dpr 2`, карта `2044×1533` при логических 512×384 (`scale 3.99`), бой `2044×1533` в бою и `1024×768` пока панель скрыта, миникарта `316×237` (160×120), портрет `192×192` (96×96); клик по карте на (2,1) при буфере 2044 px → герой (1,1) → (2,1), `Шаги 7/8` (координаты клика не уехали); панель героя — `HP 100/100` (`100%`, `stat-bar-fill--high`), `Мана 9/9` (`100%`, `--mana`), в бою у стека `45/45` → после удара врага `15/45` (`33%`, `stat-bar-fill--mid`, `aria-valuenow 15 / valuemax 45`); мана в бою `Мана: 9` + полоска `100%`; на канве боя видна полоска HP над плашкой «3» (скриншот при DPR 2 — спрайты и текст чёткие, вёрстка не поехала); ошибок страницы и консоли нет. Уборка: браузер закрыт, сервер остановлен, `data/` удалена, процессов `node` нет.

## Лобби, коды комнат, цвета и переподключение — ступень G4 (полные правила)

Ступень G4 добавляет стартовый экран лобби (`#lobby` в `public/index.html`): ввод кода комнаты, кнопки «Создать комнату» и «Войти», ссылку-приглашение, палитру цветов знамён и кнопку «Новая игра» на экране победы/поражения. Чистые помощники лобби живут в `public/lobby_view.js` (без DOM, `Math.random`, таймеров и `Date`). Серверные правила комнат и переподключения остались правилами ступеней A/B: `room_already_started`, `room_full`, `already_in_room`, `reconnected: true` + `state_sync`, `GRACE_MS` и снапшот `data/rooms.json` не менялись. UX-фикс H3 (см. ниже «Отказы лобби и UX-фикс H3») меняет только поведение клиента при отказе и добавляет логи `join_room` на сервере.

### Коды комнат (`public/lobby_view.js`)

- Константы: `ROOM_CODE_PREFIX = 'cm-'`, `ROOM_CODE_MIN_LENGTH = 2`, `ROOM_CODE_MAX_LENGTH = 24`, `ROOM_CODE_RE = /^[a-z0-9][a-z0-9-]*$/`, диапазон генератора `ROOM_CODE_RANGE_MIN = 1000` … `ROOM_CODE_RANGE_MAX = 9999`.
- `isValidRoomCode(value)` — `true`, только если это строка; после `trim()` + `toLowerCase()` длина 2–24 символа, первый символ — латинская буква или цифра, далее — латинские буквы, цифры или дефис. Пустая строка, пробелы внутри, кириллица, `_`, точка, код длиной 1 или 25+ символов — невалидны.
- `normalizeRoomCode(value)` — нормализованный код (`trim().toLowerCase()`) или `''`, если значение не строка или невалидно.
- `roomCodeFromBytes(bytes)` — `'cm-' + number`, где `number = 1000 + ((b0 << 8 | b1) mod 9000)` (два байта, старший — `b0`); `generateRoomCode(random)` — то же по числу `random()` из `[0, 1)` (мусор → `cm-1000`). Оба варианта детерминированы и не используют `Math.random` внутри модуля.
- Клиент (`makeRoomCode()` в `public/client.js`) берёт два байта через `crypto.getRandomValues`, без `crypto` — фолбэк от `Date.now()`, и передаёт их в `roomCodeFromBytes`.
- Сервер код не генерирует и не валидирует по формату: `join_room` берёт `roomId = payload.roomId.trim()` и требует только непустую строку (иначе `action_rejected { reason: 'roomId is required' }`). Клиент всегда отправляет уже нормализованный lowercase-код.

### Вход, создание комнаты и ссылка-приглашение (`public/client.js`)

- При загрузке страницы `roomId = normalizeRoomCode(params.get('room')) || ''`. Без `?room=` показывается форма лобби (`#lobby-form`), `join_room` на `connect` не отправляется; с валидным `?room=<код>` — блок ожидания (`#lobby-waiting`) с кодом и ссылкой-приглашением, `join_room` уходит на `connect`/`emitJoin()`. Невалидный `?room=` игнорируется (как будто параметра нет). Состояние лобби для отладки: `window.tbsDebug.lobby` → `{ roomId, open, waiting, colors, pendingColor }`.
- Кнопка **«Создать комнату»** (#lobby-create): `makeRoomCode()` → код подставляется в поле `#lobby-room-code` → `enterRoom(code)`. Кнопка **«Войти»** (#lobby-join) и клавиша Enter в поле кода вызывают `enterRoom(значение поля)`.
- `enterRoom(rawCode)`: `normalizeRoomCode` → если код невалиден, `join_room` не отправляется, подсказка меняется на «Код комнаты: 2–24 символа, латиница, цифры и дефис (например cm-4821).»; если валиден — `roomId = code`, `joinedRoomId = ''` (сброс «уже отправляли join»), `activeSessionId = loadOrCreateSessionId(code)` (ключ `sessionStorage` — `tbs:session:<code>`), `lobbyWaiting = true`, лобби открыто, подсказка «Комната <code>: ожидание соперника…», `emitJoin()` шлёт `join_room { roomId, sessionId }` (не более одного раза на комнату до `disconnect`), а если до входа был выбран `pendingColor` — отправляется `choose_color { roomId, color }`.
- Первый вход по новому коду создаёт комнату и даёт `p1` (`room_joined { playerId: 'p1', waiting: true, reconnected: false }`), сервер рассылает `room_colors { colors: { p1: 'blue', p2: null } }`. Второй игрок с другим `sessionId` получает `p2` (`waiting: false`), после чего обоим уходит `game_start { state }` с цветами из комнаты; лобби закрывается (`setLobbyOpen(false)`, `body.lobby-open` снимается), цвета берутся из `state.players[].color`. Третий участник с чужим `sessionId` получает `room_full` (для уже стартовавшей комнаты проверка `room.started` срабатывает раньше — `room_already_started`).
- `inviteUrl(location, roomId)` = `origin + pathname + '?room=' + encodeURIComponent(code)`, для невалидного/пустого кода — просто `origin + pathname` (например `http://localhost:3000/?room=cm-4821`). В блоке ожидания: код в `#lobby-room-code-label`, готовая ссылка в readonly-поле `#lobby-invite-link`, кнопка **«Скопировать ссылку-приглашение»** (#lobby-copy-invite): `navigator.clipboard.writeText(link)`, фолбэк — `focus()` + `select()` + `document.execCommand('copy')`; подсказка «Ссылка-приглашение скопирована.» или «Скопируйте ссылку вручную из поля выше.».

### Цвета знамён (палитра лобби)

- Палитра `#lobby-palette` — четыре кнопки `data-color`: `blue` «Синий», `red` «Красный», `green` «Зелёный», `gold` «Золотой» (`COLOR_LABELS`); дефолты комнаты — `p1: blue`, `p2: red` (`DEFAULT_PLAYER_COLORS`).
- `paletteView(colors, myPlayerId)` → `{ myColor, opponentColor, swatches: [{ color, label, selected, disabled }] }`: свой цвет подсвечен (`selected`, `aria-pressed="true"`, класс `is-selected`), цвет соперника заблокирован (`disabled`), если соперник уже в комнате; отсутствующий соперник (`null`) цвет не блокирует; вне комнаты (`myPlayerId` не `p1`/`p2`) ничего не подсвечено и не заблокировано.
- Клик по палитре (`chooseColorInLobby`): до входа в комнату цвет запоминается локально в `pendingColor` (подсказка «Цвет знамени: Зелёный. Создайте комнату или войдите по коду.»), после входа — отправляется `choose_color { roomId, color }`.
- Сервер (`server.js`, `rooms.chooseColor`): проверки по порядку `no_room` → `not_in_room` → `bad_action` (цвет не из палитры, с учётом регистра) → `color_taken` (цвет уже эффективно занят соперником; свой текущий цвет выбрать можно). Успех: цвет сохраняется в комнате (`persistence.markDirty()`), рассылка `room_colors { colors, playerId }`. Если партия уже идёт, сейчас ход этого игрока в фазе `adventure`, нет `animationLock` и цвет реально меняется — дополнительно применяется действие карты `choose_color` через `engine.applyAction` (`state_update { lastAction: { type: 'choose_color', color } }`, `actionSeq++`, `animationLock`); иначе меняется только цвет комнаты, и он попадёт в `state` при старте партии или «Новой игре». Логи: `[lobby] color room=... player=... color=...`, `[lobby] color applied room=... player=... color=... seq=...`, отказы — `[lobby] rejected color room=... socket=... reason=...`.
- Клиент на `room_colors`: обновляет `roomColors`, сбрасывает `pendingColor`, перерисовывает палитру в открытом лобби и показывает подсказку «Ваш цвет знамени: <цвет>.» (или «Комната <code>: ожидание соперника… Ваш цвет знамени: <цвет>.», пока ждём соперника). На `action_rejected { reason: 'color_taken' }` — подсказка «Этот цвет уже занят соперником — выберите другой.».

### Ожидание, старт и «Новая игра»

- Пока лобби открыто и `roomId` пуст, показывается форма ввода; когда `roomId` выбран — блок ожидания с кодом, ссылкой и палитрой (`renderLobby`). После `game_start` лобби закрывается, играют игровые панели; после `state_sync` (F5/реконнект) лобби не открывается.
- Кнопка **«Новая игра»** (`#restart-btn` на экране победы/поражения, `#game-over`) отправляет `restart_game { roomId }`. Сервер (`rooms.restartRoom`): отказы `no_room`, `not_in_room`, `no_game` (комната не запущена), `wrong_phase` (`phase !== 'gameOver'`); успех — сбрасывает `animationLock`, создаёт новый `state` (`createStateForRoom`: состав комнаты и цвета знамён сохраняются, `socket.id` переподключаются), `persistence.markDirty()`, рассылает обоим `game_start { state, restarted: true }`. Лог: `[lobby] restart room=... by=...`, отказы — `[lobby] rejected restart room=... socket=... reason=...`.
- Начать новую партию в уже идущей комнате (без `gameOver`) нельзя: `restart_game` вернёт `wrong_phase`, а новый игрок с чужим `sessionId` в `join_room` — `room_already_started`.

### Отказы лобби и UX-фикс H3

Отказы `join_room` приходят как `action_rejected { reason }`: `roomId is required` (пустой/нестроковый/пробельный `roomId`), `room_already_started` (`room.started === true`, а `sessionId` не принадлежит игроку комнаты), `room_full` (в комнате уже 2 игрока, но она не запущена), `already_in_room` (этот `socketId` уже в комнате). До фикса H3 сервер эти отказы не логировал, а клиент просто сбрасывал `roomId`, терял введённый код и показывал общее сообщение, которое перетиралось следующей подсказкой.

- **Сервер (`server/server.js`).** На отказ `join_room` пишется строка `[lobby] rejected join room=<roomId> socket=<socketId> reason=<reason>`; для пустого `roomId` — `[lobby] rejected join room= socket=<socketId> reason=roomId is required`. Логика `rooms.joinRoom` и реконнекта не менялась.
- **Чистые помощники (`public/lobby_view.js`).** `roomRejectedMessage(reason, roomId)` возвращает для `room_already_started`: «Комната “<код>” уже идёт. Создайте новую комнату или введите другой код.», для `room_full`: «Комната “<код>” заполнена. Создайте новую комнату или введите другой код.» (код нормализуется; без кода метка ` “…”` опускается; для прочих причин — `''`). `stripRoomFromLocation(location)` убирает из `search` только параметр `room`, сохраняя `pathname`, остальные параметры и `hash` (вход не мутируется, `null`/мусор → `/`).
- **Клиент (`public/client.js`).** На `action_rejected` с `room_already_started` или `room_full`: `rejectedRoom = roomId || normalizeRoomCode(значение поля кода)`, текст берётся из `roomRejectedMessage(reason, rejectedRoom)`; `roomId` и `joinedRoomId` сбрасываются в `''`, лобби снова показывает форму (`renderLobby()`), код возвращается в поле `#lobby-room-code` (`lobbyCodeInput.value = rejectedRoom`) — введённый код не теряется; текст отказа ставится через `showLobbyRejection(text)` и запоминается в `lobbyNotice`; `clearRoomQuery()` вызывает `history.replaceState(null, '', stripRoomFromLocation(window.location))` (в `try/catch`), поэтому `?room=<код>` исчезает из адресной строки и F5 не повторяет отказ. Пока `lobbyNotice` не пуст, общий `setLobbyHint` не перетирает сообщение (ранние `room_colors`/копирование ссылки/клик по палитре его не затирают). Удержание снимается, когда игрок редактирует поле кода (`input` → возвращается `DEFAULT_LOBBY_HINT`) или начинает новый вход/создаёт комнату (`enterRoom` → `showLobbyHint`). Прочие отказы: `color_taken` → «Этот цвет уже занят соперником — выберите другой.», `roomId is required` → «Введите код комнаты.», иначе «Отказ: <reason>».
- **Почему старый код нельзя переиспользовать для новой партии.** Код комнаты — это ключ комнаты, а не «тестовый слот»: после входа второго игрока комната навсегда помечается `started` (в памяти и в снапшоте `data/rooms.json`, ступень B), пока живёт процесс/снапшот. Вкладка, которая уже играет, хранит свой `sessionId` в `sessionStorage` под `tbs:session:<код>` — после F5/перезапуска сервера она возвращается в тот же слот (`reconnected: true` + `state_sync`). А новая вкладка/инкогнито имеет пустой `sessionStorage`, генерирует новый `sessionId`, и сервер отвечает `room_already_started`. Поэтому `http://localhost:3000/?room=test` после первого старта партии в `test` — это «вход в уже идущую комнату», а не новая игра: для новой партии нажмите «Создать комнату» (новый код `cm-XXXX`) или освободите комнату, остановив сервер и удалив `data/rooms.json` (если идущая партия не нужна).
- **Как это выглядит при отказе.** Игрок открывает `http://localhost:3000/?room=test`, когда комната `test` уже идёт: поле кода содержит `test`, адрес в строке браузера становится `http://localhost:3000/` (без `?room=`), подсказка под палитрой — «Комната “test” уже идёт. Создайте новую комнату или введите другой код.»; клик по палитре или другие события комнаты её не затирают; правка поля возвращает обычную подсказку; в логе сервера — `[lobby] rejected join room=test socket=... reason=room_already_started`.

### Как проверить лобби вручную

1. Остановить сервер, удалить `data/` (если идущие партии не нужны), запустить `node server/server.js`, открыть `http://localhost:3000/` — форма лобби. Нажать «Создать комнату» → в поле и блоке ожидания код `cm-XXXX`, ссылка-приглашение; скопировать её и открыть в инкогнито → оба видят `game_start`, цвета p1/p2 из палитры, лобби закрыто.
2. В играющей вкладке нажать F5 → `room_joined (reconnected)` + `state_sync`, партия продолжается, лобби не появляется.
3. Открыть `http://localhost:3000/?room=<код идущей комнаты>` в новой инкогнито-вкладке → отказ `room_already_started`: код остаётся в поле, `?room=` исчезает из адреса, подсказка «Комната “<код>” уже идёт. Создайте новую комнату или введите другой код.», в консоли сервера — `[lobby] rejected join ... reason=room_already_started`.
4. В лобби выбрать цвет до входа (например «Зелёный») → войти в новую комнату → p1 получает зелёный цвет; второй игрок видит зелёный цвет p1 заблокированным в палитре; попытка занять `color_taken` → подсказка «Этот цвет уже занят соперником — выберите другой.».
5. После `game_over` нажать «Новая игра» → `game_start { restarted: true }` с сохранёнными цветами; в идущей партии `restart_game` отклоняется `wrong_phase`.

### Тесты лобби

`test/lobby.test.js` — 27 тестов / 5 сьютов: `lobby_view.js` (палитра, `inviteUrl`, `roomRejectedMessage`, `stripRoomFromLocation`, чистота модуля без DOM/`Math.random`/таймеров/`Date`), `rooms.js` (цвета знамён, `chooseColor`, `restartRoom`, экспорт/импорт цветов), сокет-сценарии (`room_colors`, `choose_color` до/во время партии, `color_taken`/`bad_action`, `restart_game` → `wrong_phase`/`not_in_room`/`no_room`, отказ `join_room` в идущую комнату с записью в лог сервера, реконнект старым `sessionId` с `state_sync`, пустой `roomId`), статические проверки разметки/`style.css`/`client.js`/`server.js`. H3-фикс добавил 5 тестов: `roomRejectedMessage`, `stripRoomFromLocation`, проводку `client.js` (код остаётся в поле, `clearRoomQuery`, `lobbyNotice`, `input`), логи `join_room` в `server.js` и сокет-тест «отказ в идущую комнату логируется, старый `sessionId` по-прежнему переподключается».

## Большая карта 24×18 и камера — ступень H, шаг H3

Шаг H3 расширяет карту приключений с 16×12 до 24×18 (432 тайла) и добавляет камеру-окно 16×12 тайлов (512×384), чтобы мир 768×576 был виден по частям. Протокол Socket.IO, состав `GameState`/`Tile`/`BattleState` (6 полей тайла) не менялись.

- **Сервер (`server/engine.js`).** `MAP_WIDTH = 24`, `MAP_HEIGHT = 18`; вся расстановка симметрична относительно `S(x, y) = (23 − x, 17 − y)`: старты `(1,1)` ↔ `(22,16)`, города `(1,0)` ↔ `(22,17)`, леса — 4 зеркальные пары `(3,3)/(20,14)`, `(7,6)/(16,11)`, `(4,7)/(19,10)`, `(10,11)/(13,6)`, шахты — 3 пары `(3,4)/(20,13)`, `(8,2)/(15,15)`, `(12,7)/(11,10)`, сундуки — 2 пары `(5,5)/(18,12)`, `(10,5)/(13,12)`. Монстров 12: одиночные goblin 3 на `(4,2)/(19,15)` и `(11,9)/(12,8)`, archer 2 на `(7,4)/(16,13)`; смешанные goblin 5 + archer 2 на `(8,3)/(15,14)`; goblin 3 + goblin 3 + archer 2 на `(8,5)/(15,12)`; новые отряды H3 — goblin 4 + cavalry 2 + mage 1 на `(17,8)/(6,9)`. Движение героя по-прежнему манхэттенское, блокируется только лес в цели (промежуточные тайлы с монстрами/шахтами/сундуками не мешают).
- **Камера (`public/render_map.js`).** `VIEW_WIDTH = 512`, `VIEW_HEIGHT = 384` (16×12 тайлов по 32 px), `MAP_TILE_SIZE = 32`; `fx.camera = { x, y }` — левый верхний угол окна в мировых пикселях; `clampCamera(x, y)` ограничивает `x ∈ [0, 256]`, `y ∈ [0, 192]` (768 − 512, 576 − 384); `cameraForHero(heroPos, map)` центрирует окно на герое с учётом границ; `mapLogicalSize()` возвращает фиксированные 512×384. Offscreen-кэш фона хранит весь мир 768×576×scale, на кадр блитится окно 512×384 после `translate(-cam.x, -cam.y + viewOffset)`. Без `fx.camera` поведение прежнее (`translate(0, 0)`).
- **Клиент (`public/client.js`).** Состояние камеры `camera = { x, y }` и флаг `cameraFree` (свободный обзор после перетаскивания/клика по миникарте); `renderAll` при `!cameraFree` ставит камеру по `cameraForHero(state, myPlayerId)`. Перетаскивание карты мышью/касанием начинается после порога `MAP_DRAG_THRESHOLD = 6` px и подавляет клик-перемещение после drag; `handleMinimapClick` переводит клик по миникарте в точку мира и двигает камеру через `clampCamera`. Сброс `cameraFree = false` в `game_start`, `state_sync`, `state_update`, `game_over`, `battle_started`. Клик/hover по карте пересчитывают тайл по `point.px + camera.x` / `point.py + camera.y`. Отладка: `window.tbsDebug.camera` → `{ x, y, free, dragging }`.
- **Миникарта (`public/render_minimap.js`, `index.html`, `style.css`).** `MINIMAP_WIDTH = 192`, `MINIMAP_HEIGHT = 144` — клетка 8×8 px для 24×18; `drawCameraFrame` поверх маркеров рисует рамку вьюпорта 128×96 px (светлая заливка `rgba(255,255,255,0.08)` и белая обводка 2 px); без `fx.camera` рамка не рисуется. `#minimap-canvas` 192×144, `cursor: pointer`; `#map-canvas` остаётся 512×384 с `touch-action: none; cursor: grab`.
- **Туман (`public/fog.js`).** Модель работает с 432 клетками (`width * height`); старые 192-символьные записи `sessionStorage` (карта 16×12) при загрузке безопасно сбрасываются и не ломают туман.
- **Тесты.** Новый `test/big_map.test.js` — 17 тестов / 6 сьютов: размеры и симметрия карты, состав объектов/монстров/отрядов H3, камера (`clampCamera`, `cameraForHero`, рендер с `fx.camera`, мировые клики), drag и клик по миникарте, миникарта 192×144 и рамка 128×96, туман на 432 клетки и сброс старых записей, статические проверки. Механически обновлены старые тесты: `engine.test.js`, `fog.test.js`, `unit_art.test.js`, `hero_panel.test.js`, `hidpi_hp.test.js`, `player_colors.test.js`, `mixed_guard.test.js`, `socket.test.js` (PvP-маршрут через (12,10)), `chests_levels.test.js`, `magic.test.js`. Прогон: `npm test` → `tests 527`, `suites 112`, `pass 527`, `fail 0`.

## Игра против ИИ — ступень I (I1–I3)

Ступень I добавляет одиночный режим: в лобби кнопка **«Играть против ИИ»** создаёт комнату, где слот `p2` занимает бот, и сервер сам отыгрывает его ходы. Правила игры не менялись — бот ходит теми же действиями `action` / `battle_action`, что и человек; `GameState` и `BattleState` не расширялись.

- **I1 — боевой ИИ (`server/ai.js`).** `chooseAiAction(battle, unitId)` — выбор действия юнита бота (добивание, `fireball` по добиваемой цели, `heal` по раненому стеку, `defend` при враге в 1–2 клетках, сближение/выстрел), `runAiBattleTurn(battle, unitId)` — ход одного юнита, `runAiBattlePhase(battle, playerId = 'p2')` — боевая фаза бота: пока очередь за юнитом бота или за нейтралом, чередует `runAiBattleTurn` и `autoPlayNeutral`, копит `actions`, возвращает `{ ok, battle, actions, ended? }`. Тесты — `test/ai_battle.test.js` (27).
- **I2 — стратегический ИИ на карте (`server/ai.js`).** `chooseAiAdventureAction(state, playerId = 'p2')` — приоритеты: приз сундука (`gold` при золоте < `AI_CHEST_GOLD_THRESHOLD` = 200, иначе `level`) → `build_barracks` → найм в порядке `AI_RECRUIT_ORDER` (`cavalry`, `mage`, `archer`, `pikeman`) → движение по BFS к цели (сундук → ничья/чужая шахта → слабый монстр → герой соперника) → `end_turn`; `runAiAdventureTurn(state, playerId = 'p2')` — ход целиком (до `end_turn`, старта боя или чужого хода) → `{ ok, state, actions }`; `unitPower/stackPower/armyPower/monsterPower` — оценка силы. Тесты — `test/ai_adventure.test.js` (57).
- **I3 — комната «Против ИИ» и серверный автоход.** Ниже.

### Комната «Против ИИ» (`rooms.js`, `server.js`)

- `join_room { roomId, sessionId, vsAi: true }`: если комната новая (игрок первый), `rooms.joinRoom` сразу кладёт в слот `p2` бота — `{ id: 'p2', socketId: null, sessionId: null, connected: true, isAi: true, color: 'red' }`, ставит `room.vsAi = true`, `room.started = true`, `room.state = createStateForRoom(room)` (первый ход — `p1`) и возвращает `{ waiting: false }`. В существующей комнате `vsAi` игнорируется (обычный вход/переподключение); новых причин отказа нет.
- Поля `isAi`/`vsAi` живут только в комнате: `GameState.players[]` не меняется (`isAi` в `state` не попадает). `exportRooms()` пишет `isAi: true` у бота и `vsAi: true` у комнаты **только** для AI-комнат — PvP-снапшот прежний; `importRooms()` восстанавливает `vsAi`/`isAi` (бот `connected: true`, без `sessionId`).
- `markDisconnected`/`scheduleReap`/`reapTimer` считают живыми только людей (`!p.isAi`): после ухода человека AI-комната становится осиротевшей и удаляется по `GRACE_MS`, как PvP.
- `room_joined` получает `vsAi: true`, первый `game_start` — `{ state, vsAi: true }` (только для AI-комнаты; `game_start` после «Реванша» — прежний `{ state, restarted: true }`). Клиент узнаёт режим из этих полей, `vsAi` в `state` не нужен.
- Цвета: бот занимает `red` (дефолт `p2`), палитра лобби блокирует его (`color_taken`), `room_colors` показывает `{ p1: 'blue', p2: 'red' }`.

### Серверный автоход бота (`server.js`, `ai_turn.js`)

- `server/ai_turn.js` — чистый оркестратор без сокетов/таймеров: `advanceBotTurn(state)` → `{ ok, events }`. Ход человека, `gameOver` или пустое состояние → `events: []`; ход бота на карте → один `state_update { state, actionId, lastAction, botActions }` (весь ход бота целиком, `lastAction` — последнее действие, обычно `end_turn`); боевая фаза бота → `battle_update { battle, actionId, actions }` (если бой продолжается) или `state_update` с `finalBattle { actions, battle, ended }` после победы над нейтралом (`engine.finishBattle`, `phase: 'adventure'`, ход остаётся у бота), или `game_over { winnerId, state, finalBattle }` при гибели героя. Решения принимает `server/ai.js` (I1/I2), правила — `engine.js`.
- `server.js`: `runBot(roomId)` — шаг бота. Условия: `room.vsAi`, есть `state`, нет активного `animationLock`, человек онлайн (`connected`). Иначе — тихий выход (ход человека, бой на ходу его юнитов, `gameOver`, человек офлайн). События рассылаются `emitBotEvent` в формате живых игроков (+ `botActions`, `finalBattle`), затем `persistence.markDirty()` и `startAnimationLock(roomId, actionId)` — дальше бот ждёт `animation_complete` живого игрока; при `game_over` lock не ставится. Защита от зацикливания — `MAX_AI_CHAIN = 8` шагов за вызов.
- `runBot` вызывается после: `tryFinishAnimation` (пришёл `animation_complete` от человека), страховочного таймаута `animationLock` (3000 мс), снятия lock при реконнекте, `state_sync` при возврате игрока, первого `game_start` и «Реванша». Пока человек офлайн, бот не ходит; после возврата (тот же `sessionId`) — доигрывает ход.
- `animationLock.waitingFor` в AI-комнате содержит только сокеты людей (`!p.isAi && p.socketId`) — иначе бот с `socketId: null` держал бы lock до таймаута на каждом шаге. Лог сервера: `[ai] room=<id> event=<тип> actionId=<N> actions=<K>` (и `[ai] stop room=<id> reason=<...>` при отказе/лимите).

### Клиент (лобби) — `index.html`, `style.css`, `client.js`

- Кнопка **«Играть против ИИ»** (`#lobby-vs-ai`) в форме лобби: `enterAiRoom()` генерирует код комнаты (`makeRoomCode()`), берёт сессию вкладки, ставит `vsAiMode = true` и шлёт `join_room { roomId, sessionId, vsAi: true }`. Обычные «Создать комнату» / «Войти» сбрасывают `vsAiMode = false`; переключателя PvP/AI нет — два пути входа.
- `room_joined.vsAi` включает режим (`vsAiMode`), `game_start` его сохраняет; статус показывает `p2 (ИИ)` в поле «Ход», кнопка рестарта на экране победы называется **«Реванш»** (шлёт тот же `restart_game`).
- `state_update` с `botActions` пишется в лог строкой `ИИ: build_barracks → recruit_cavalry → ... → end_turn`; анимации, звук, туман, панели и `animation_complete` — те же, что в PvP.
- `window.tbsDebug.lobby` → `{ roomId, open, waiting, colors, pendingColor, vsAi }`.

### Как проверить против ИИ вручную

1. `node server/server.js`, открыть `http://localhost:3000` (одно окно), нажать **«Играть против ИИ»**.
2. Лобби закрывается, `room: cm-XXXX`, `you: p1`, `Ход: p1`, `Ходов сделано: 0`, цвета — синий у вас, красный у бота; в логе `room_joined { waiting: false, vsAi: true }`, `room_colors { p1: 'blue', p2: 'red' }`, `game_start { state, vsAi: true }`.
3. Нажать **End turn**: после анимации (~150 мс) сервер отыгрывает ход бота — в логе `state_update { actionId: 10, ... }` и `ИИ: build_barracks → recruit_cavalry → recruit_cavalry → move_hero → move_hero → choose_chest_reward → recruit_cavalry → recruit_cavalry → end_turn`, герой бота проезжает к сундуку, плашка хода возвращается к `p1`, «Ходов сделано» = 10; в консоли сервера — `[ai] room=... event=state_update actionId=10 actions=9`.
4. Снова `End turn` — бот ходит от `p2` (сближение с монстрами/вашим героем); при заходе на монстра бой идёт `battle_update`-событиями, финальный удар — с `finalBattle`.
5. Закрыть вкладку в ход бота: `[animation] timeout ... (lock cleared)` снимет lock, но бот не ходит, пока игрока нет; после возврата в ту же вкладку (`F5`, `sessionId` из `sessionStorage`) приходит `state_sync`, затем бот доигрывает ход.
6. PvP-регресс: «Создать комнату» + второе окно по ссылке-приглашению — как раньше (в `room_joined`/`game_start` нет `vsAi`, бот не ходит).

### Тесты ИИ

`test/ai_battle.test.js` (27), `test/ai_adventure.test.js` (57), `test/ai_room.test.js` (28, 4 сьюта): комнаты `vsAi` (бот p2, переподключение, цвета, `markDisconnected`, «Реванш», снапшот/восстановление), `advanceBotTurn` (ход p1, `gameOver`, полный ход на карте 24×18 — 9 действий, цепочка «карта → бой с нейтралом → `finalBattle` → `end_turn`», `battle_update` в PvP-бою, `game_over` от бота, отказ движка), статические проверки сервера/клиента и сокет-интеграция (дочерний сервер на `PORT=0`): `join_room { vsAi: true }` → `game_start` с ботом, ход бота после `animation_complete`, `color_taken` на цвет бота, `restart_game` → `wrong_phase`, «человек офлайн → бот ждёт → реконнект → бот доигрывает», PvP-регресс. `npm test` → 644/644, 127 сьютов.

### Ограничения ИИ (I1–I3)

- Бот — эвристика без поиска: жадный выбор по оценке силы и BFS-ближайшей цели; сложности/уровней ИИ нет.
- Бот не ходит, пока человек офлайн (умышленно: не проигрывает партию в его отсутствие); ход бота приходит одним `state_update` — клиент анимирует итог хода (проезд героя), промежуточные действия видны в логе `ИИ: ...`.
- `vsAi` действует только для новой комнаты; сторонний игрок, знающий код AI-комнаты, получает `room_already_started` (слот `p2` занят ботом).
- Переподключение к AI-комнате, как и в PvP, работает в той же вкладке (`sessionStorage`); ссылка-приглашение для AI-комнаты не нужна и не показывается.

## Понятные сообщения об ошибках и русский интерфейс — ступень J1

Только клиент (`public/`): сервер, протокол и 644 старых теста не менялись.

### Словарь сообщений (`public/messages_ru.js`)

Чистый ESM-модуль без DOM, таймеров и `Math.random` (проверяется в Node из `test/messages_ru.test.js`):

- `REJECT_MESSAGES` — перевод всех 32 серверных кодов `action_rejected` (`engine.js`, `battle.js`, `rooms.js`, `server.js`): `not_enough_moves` → «Недостаточно очков хода», `barracks_required` → «Сначала постройте казарму», `not_enough_gold` → «Недостаточно золота», `not_your_turn` → «Сейчас ход соперника», `too_far` → «Слишком далеко (максимум 5 клеток)», `reward_pending` → «Сначала выберите награду за сундук», `out_of_range` → «Цель вне зоны атаки», `not_enough_mana` → «Недостаточно маны», `animation_in_progress` → «Дождитесь окончания анимации» и т.д.
- `BATTLE_REJECT_MESSAGES.too_far` — в бою та же причина означает «Слишком далеко: отряд ходит максимум на 3 клетки».
- `rejectMessage(reason, { phase })` — текст для игрока; неизвестная причина → `UNKNOWN_REJECT_MESSAGE` («Не удалось выполнить действие»), английский код в UI не попадает никогда.
- `ACTION_PHRASES`, `actionPhrase(action)`, `actionsPhrase(actions)` — фразы для журнала: `build_barracks` → «Построена казарма», `recruit_pikeman/archer/cavalry/mage` → «Нанят пикинёр / стрелок / маг», «Нанята кавалерия», `end_turn` → «Ход завершён», `move_hero` → «Герой идёт на (x,y)», `choose_chest_reward` → «Награда за сундук: +1 уровень» / «+300 золота», `choose_color` → «Выбран цвет: синий», `defend` → «Оборона (+2 к защите)», `wait` → «Отряд ждёт», `attack` → «Атака», `spell` → «Огненный шар» / «Лечение»; список действий склеивается через « → ».
- `TOAST_DURATION_MS = 2500` — сколько висит тост.
- `RECRUIT_COSTS` (50/100/150/200) и `BARRACKS_COST_HINT = 200` — цены для подсказок кнопок, синхронны с `server/engine.js` (`RECRUIT_*_COST`, `BARRACKS_COST`), тест сверяет значения.
- `ADVENTURE_HINTS`, `adventureBlockHint({ state, myPlayerId, isAnimating, gameOver })`, `recruitBlockHint({ player, cost, baseHint })`, `barracksBlockHint({ player, baseHint })` — почему кнопка неактивна (пустая строка — можно действовать).
- `BUTTON_LABELS` — русские подписи кнопок (id → текст).

### Журнал, тост и «умные» кнопки (`client.js`, `index.html`, `style.css`)

- `action_rejected`: вместо `ОТКАЗ: not_enough_moves` в журнал пишется человеческий текст (`log(message, undefined, 'reject')` — красная строка), вверху экрана на 2.5 с появляется тост `#toast` (`showToast(message)`), технический код причины остаётся только в консоли DevTools (`console.log('[reject]', reason)`); подсказка лобби тоже показывает человеческий текст.
- Журнал: `log(message, payload, kind)`; вместо `JSON.stringify` и дампа `state` — строки «Подключено к серверу», «Вы в комнате cm-XXXX: вы — p1», «Цвета знамён: p1 — Синий, p2 — Красный», «Партия началась (против ИИ): вы — p1, первый ход — p1», «Ход: Построена казарма · теперь ходит p1», «Ход ИИ: Построена казарма → Нанята кавалерия → … → Ход завершён · теперь ходит p1», «Бой, раунд 2: Отряд идёт на (3,2) → Атака», «Игра окончена: победа!», «Финальный удар: …», «Соединение с сервером потеряно».
- «Умные» кнопки (`applySmartActionButtons()` в `updateControls`): найм недоступен без казармы («Сначала постройте казарму (200 золота)») и при нехватке золота («Недостаточно золота: нужно 150»), `#build-barracks` — «Казарма уже построена» / «Недостаточно золота: нужно 200», `#end-turn` — причина, по которой карта сейчас недоступна (анимация, бой, награда сундука, чужой ход). Причина пишется в `title`; прежние вызовы `setButtonDisabled(...)` не менялись.
- Русские подписи: `Gold:` → «Золото:», `End turn` → «Завершить ход», `Build Barracks (-200)` → «Построить казарму (-200)», `Recruit pikeman/archer` → «Нанять пикинёра (-50)» / «Нанять стрелка (-100)», `Wait` → «Ждать», `room:` → «комната:». Тексты `#recruit-cavalry` / `#recruit-mage` в разметке оставлены прежними (их дословно проверяет старый `test/new_units.test.js`), видимые подписи выставляет `applyRussianLabels()` из `BUTTON_LABELS` при загрузке страницы.
- Отладка: `window.tbsDebug.toast` — текст тоста или `null`.

### Как проверить J1 вручную

1. `node server/server.js` → http://localhost:3000 → «Играть против ИИ» (или PvP-комната).
2. В статусе — «Золото:», кнопка «Завершить ход»; без казармы кнопки найма серые, при наведении — «Сначала постройте казарму (200 золота)».
3. Постройте казарму: кнопка становится «Казарма уже построена» (серая), найм активируется по золоту.
4. Отправьте заведомо невозможное действие из консоли (`window.socket.emit('action', { roomId: window.tbsDebug.lobby.roomId, action: { type: 'build_barracks' } })`): вверху появится тост «Казарма уже построена», в журнале — красная строка с тем же текстом, английского кода в журнале нет, тост исчезнет через 2.5 с.
5. Завершите ход: в журнале — «Ход: Ход завершён · теперь ходит p2 (ИИ)», затем «Ход ИИ: … → … · теперь ходит p1».

### Тесты J1

`test/messages_ru.test.js` — 22 теста, 4 сьюта: словарь отказов (все коды из `engine.js`/`battle.js`/`rooms.js`/`server.js`, дословные формулировки, фолбэк без английского кода, бой-вариант `too_far`), фразы действий (включая мусор и списки), «умные» кнопки и подписи (сверка цен с `server/engine.js`, совпадение `BUTTON_LABELS` с `index.html`), статика клиента/HTML/CSS и отсутствие английских кодов в UI-логах, чистота модуля (без DOM/таймеров/`Math.random`).

## Встроенный экран правил — ступень J2

- Кнопка «Правила» (`#rules-btn`) — в шапке (`.topbar-right`), поэтому доступна и в лобби, и во время партии.
- Модальное окно `#rules-modal` (`role="dialog"`, `aria-modal="true"`, `aria-labelledby="rules-title"`, скрыто атрибутом `hidden`): затемнённый фон `.modal-backdrop[data-rules-close]`, карточка `.modal-card`, кнопка × `#rules-close`, прокручиваемое тело `.modal-body` и подвал с «Понятно» (`#rules-ok`).
- Закрытие: ×, клик по затемнённому фону, клавиша Escape, «Понятно»; клик по самой карточке окно не закрывает.
- Содержимое — три раздела: «Цель игры и карта» (`#rules-goal`: карта 24×18, окно 16×12, туман 4/2/3, 8 очков хода, 5 клеток за клик, шахта +100, сундук +300 золота или +1 уровень), «Город и найм» (`#rules-town`: казарма 200 и таблица `#rules-units` со строками `#rules-unit-pikeman/archer/cavalry/mage/goblin`: цена, здоровье, урон, атака, защита, скорость, дальность), «Тактический бой» (`#rules-battle`: поле 8×6, очередь инициативы 9 → 8 → 7 → 6 → 4, ответный удар 1 раз за раунд, стрелок вплотную вполсилы, «Оборона (+2)», «Огненный шар» 3 маны / −3 существа, «Лечение» 2 маны / +2 существа, мана 9 и +2 за завершение хода).
- Все числа в правилах синхронны с кодом: `test/rules_modal.test.js` сверяет их с `server/engine.js` (`createInitialState` — 24×18, `MAX_MOVE_POINTS`, `MOVE_RANGE`, `MINE_INCOME`, `CHEST_GOLD_REWARD`, `CHEST_LEVEL_REWARD`, `BARRACKS_COST`, `RECRUIT_*_COST`), `server/battle.js` (`UNIT_TYPES`/`NEW_UNIT_TYPES`, `SPELLS`, `DEFEND_BONUS`, `START_MANA`) и `public/fog.js` (`FOG.heroRadius/mineRadius/townRadius`).
- Чистая логика окна — `public/rules_modal.js`: `RULES_EVENTS` (`toggle`/`close`/`backdrop`/`escape`), `rulesModalNext(open, event)`, `isRulesBackdropClick(target)`, `isRulesEscape(event)`; `client.js` использует их в `isRulesOpen()`/`setRulesOpen(open)` (переключает `hidden`, класс `body.rules-open`, фокус на ×) и в обработчиках кнопки, ×, фона и `keydown`. Отладка: `window.tbsDebug.rulesOpen`.
- Стили (`style.css`): `#rules-btn`, `.modal`, `.modal[hidden]`, `.modal-backdrop`, `.modal-card`, `.modal-head`, `.modal-body` (`overflow-y: auto`), `.modal-foot`, `#rules-close`, `#rules-ok`, `.rules-section`/`.rules-list`/`.rules-text`/`.rules-table`.
- Тесты: `test/rules_modal.test.js` — 15 тестов (5 сьютов: открытие/закрытие, разметка и числа, таблица юнитов, стили, проводка `client.js`).

## Режим наблюдателя — ступень N2

Просмотр идущей партии третьим лицом: без слота игрока, без права действий, с полностью снятым туманом войны.

### Список идущих партий (`rooms.listLiveRooms`, `server.js`)

- `rooms.listLiveRooms()` → `[{ roomId, vsAi, colors: { p1, p2 }, turnNumber, phase }]`. В список попадают **только** запущенные комнаты с `state` и фазой не `gameOver` (ожидающая второго игрока — ещё не партия, завершённая — уже не интересна). Цвета берутся из `state.players[].color` с фолбэком на цвета комнаты; `turnNumber` — из `state.turnNumber` (фолбэк `1`).
- `statsPayload()` = `{ ...stats.getStats(), activeRooms: rooms.listRooms().length, liveRooms: rooms.listLiveRooms() }`, поэтому список приходит и в `GET /api/stats`, и в `stats_update` (при подключении сокета и после `game_over`). Прежние поля и триггеры рассылки не менялись; лишний `stats_update` при старте комнаты **не** отправляется (это ломало бы старые тесты статистики).
- Лобби (`client.js`): блок `#lobby-rooms-wrap`/`#lobby-rooms` в `#lobby` — строки с кодом, режимом («против ИИ»), цветами знамён, ходом, фазой и кнопкой «Смотреть» (`data-room`). Список перерисовывается из `renderLobbyStats()` (обработчик `stats_update` остался прежним). Пока открыто лобби, игрок не в комнате и вкладка видима, клиент раз в 5 с (`LOBBY_ROOMS_POLL_MS`) подтягивает `GET /api/stats` (`pollLobbyStats`/`syncLobbyPoll`, перезапуск по `visibilitychange`).

### Вход наблюдателем (`join_room { roomId, spectate: true }`)

1. Проверки: `no_room` (комнаты нет), `no_game` (не запущена / нет `state`); без `spectate` работает прежний путь и отказ `room_already_started`.
2. `socket.join(roomId)` + `rooms.addSpectator(roomId, socket.id)` — сокет получает `state_update`/`battle_update`/`game_over` как обычный участник комнаты.
3. Ответы сокету: `room_joined { role: 'spectator', roomId, waiting: false, reconnected: false }`, затем `state_sync { state }`.
4. Зритель **не** попадает в `room.players`: он хранится в ленивом `room.spectators` (`Set`, создаётся только при первом зрителе), поэтому не занимает слот, не влияет на `room_full`, `markDisconnected`/`scheduleReap` и не попадает в `animationLock.waitingFor` (ходы игроков и бота идут без его подтверждений). В `listRooms()`/`exportRooms()`/снапшот зрители не пишутся.
5. Любые действия зрителя (`action`, `battle_action`, `choose_color`, `restart_game`) отклоняются `action_rejected { reason: 'spectator_readonly' }` — проверка идёт после `no_game` и до `not_in_room`.
6. `leave_spectate { roomId }` — зритель вернулся в лобби: `rooms.removeSpectator(socket.id)` + `socket.leave(roomId)`; слоты игроков, `state` и `animationLock` не меняются. При `disconnect` зритель так же вычищается (`markDisconnected` его не видит и возвращает `null`).

### Клиент (`public/client.js`, `index.html`, `style.css`, `i18n.js`)

- Вход: кнопка «Смотреть» в списке идущих партий (`enterSpectateRoom`) или ссылка `?room=…&spectate=1` (`spectateMode`), затем `emitJoin()` шлёт `{ roomId, spectate: true, rulesVersion: 1 }` без `sessionId`/`vsAi`.
- После `room_joined { role: 'spectator' }` — `isSpectator = true`, `myPlayerId = null`, `body.spectator`; `state_sync` закрывает лобби (`setLobbyOpen(false)`) и рендерит партию.
- Туман войны снят полностью: `updateFog` → `fogViewFor(state, myPlayerId, null, { revealAll: true })`, память разведки в `sessionStorage` зритель не читает и не пишет.
- Кнопки: `canActInAdventure`/`canChooseReward`/`myBattleUnit` возвращают `false`/`null`, CSS `body.spectator` скрывает `#action-bar`, `.battle-controls`, `#reward-panel` и `#restart-btn`; `animation_complete` зритель не отправляет (сервер его и не ждёт).
- В `#status-panel` — плашка `#spectator-bar` («Режим наблюдателя») с кнопкой `#spectator-leave` («Выйти в лобби»): `leaveSpectate()` сбрасывает локальное состояние, шлёт `leave_spectate`, убирает `?room=`/`?spectate=` из адресной строки и возвращает лобби.
- Словари: `lobby.liveRooms`, `lobby.liveVsAi`, `lobby.liveTurn`, `lobby.watch`, `spectator.badge`, `spectator.leave`, `spectator.connecting`, `spectator.joined`, `reject.spectator_readonly` (RU/EN), `REJECT_MESSAGES.spectator_readonly` в `messages_ru.js`; `stripRoomFromLocation` убирает и `spectate`.
- Отладка: `window.tbsDebug.spectator` → `{ active, roomId, liveRooms, polling }`.

### Тесты

`test/spectator.test.js` (26 тестов, 4 сьюта): юнит-тесты `listLiveRooms`/зрителей без сокетов; сокет-интеграция (вход зрителем, регресс `room_already_started` без `spectate`, одинаковые `state_update`, независимость `animationLock`, `spectator_readonly` ×4, `leave_spectate`, партия до `game_over` с исчезновением комнаты из `liveRooms`); reap при `GRACE_MS=200`; статика сервера/разметки/стилей/клиента/словарей. Механически обновлены `test/stats.test.js` (хелпер `payloadStats` + `liveRooms: []`, regex `statsPayload()`) и `test/messages_ru.test.js` (`'spectator_readonly'` в списке причин).

## Ограничения этапа 0

- Ступень F (F1/F2/F3): панель героя и миникарта — только отображение; доход `+100 / ход` за шахту — UI-хинт (`MINE_INCOME_HINT` в `hero_view.js`), синхронный с `MINE_INCOME` сервера; миникарта display-only (без кликов; с шага H3 клик по миникарте переносит камеру; клик по карте — по-прежнему ход героя). Туман войны (F3) — только отображение: `state` с сервера приходит целиком и не фильтруется (не античит), память разведанного живёт в `sessionStorage` вкладки (`tbs:fog:<roomId>:<playerId>`, сбрасывается на `game_start` и при закрытии вкладки), обзор — ромб Манхэттена (герой 4, свои шахты 2, свой город 3), скрытые монстры и герой соперника не рисуются и не дают атакующей подсказки, но ход в туман разрешён (валидирует сервер); при `gameOver` туман снимается полностью. Ступень F2: idle-анимация юнитов — только в бою, лёгкая (амплитуды ≤ 2.2 px/0.03 рад, периоды 1500–2200 мс), не связана с `animationLock` и бюджетами анимаций действий, отключается при `prefers-reduced-motion` и на скрытой вкладке; при активных анимациях/decor-эффектах цикл останавливается; перерисовывается только `#battle-canvas`. Спрайты — векторные (без бинарных ассетов), новых типов юнитов/монстров нет (неизвестный тип рисуется как новобранец).
- Шаг G1.2: цвет игрока — только имя в `state.players[].color` (`blue`/`red`/`green`/`gold`) и действие `choose_color`; кнопок/палитры/HUD выбора цвета пока нет, из интерфейса цвет не меняется. Цвета — визуальные (не влияют на правила, бой и экономику); занятость цвета проверяет сервер по эффективному цвету соперника (старые снапшоты без `color` — `blue`/`red`).
- Шаг G1.3: `Шаги: X/8` и подсветка/hover-радиус — отображение и UI-подсказка; клик по карте по-прежнему отправляет `move_hero` безусловно, окончательно проверяет сервер (`too_far` / `not_enough_moves`). В `battle`, `gameOver` и до старта строка показывает `—`. Радиус подсветки/hover = `min(остаток, 5)`; остаток нормализуется как на сервере (нет/не целое → 8, отрицательное → 0, старые снапшоты → 8). `MAP_MOVE_RANGE = 5` (`client.js`), `MOVE_RANGE = 5` (`render_map.js`) и `MAX_MOVE_POINTS_HINT = 8` (`hero_view.js`) — UI-хинты, синхронные с `server/engine.js`. Шаг G1.1: `hero.movePoints` ограничивает сумму ходов за ход (`MAX_MOVE_POINTS = 8`, `MOVE_RANGE = 5` за клик), сбрасывается в `end_turn`.
- Ступень G2: тактика — серверные правила боя (`retaliated`, ближний бой стрелков, `defend`), клиентские маркеры и подсказки — только отображение. Ответный удар — 1 раз за раунд и только в ближнем бою (манхэттен 1); стрелок в ближнем бою бьёт и отвечает вполсилы (`max(1, floor(урон / 2))`); «Оборона» даёт +2 к защите до начала следующего хода отряда и не влияет на `fireball`. Баланс нейтралов не менялся: стеки гоблинов 3 и стрелков 2 в ближнем бою обычно гибнут от ответного удара стека из 10 пикинёров. ИИ нейтралов `defend` не использует и по-прежнему только сближается/стреляет (без «умного» выбора клеток).
- Ступень G3: буфер канв растёт до `renderScale = clamp(devicePixelRatio × CSS-ширина / логическая ширина, 1..4)` — выше 4 не увеличивается (потолок `MAX_CANVAS_SCALE`); при `scale = 1` (dpr 1 и канва не растянута) `setTransform` не вызывается, поведение прежнее. `topHp` пока всегда равен `hp`: правила урона по-прежнему снимают целых существ, поэтому полоска HP стека показывает долю от стартового размера `initialCount` (модель `hp_view.js` уже учитывает раненое верхнее существо — это задел под будущий частичный урон). Вне боя сервер не хранит потери по стекам — там полоски HP стека нет (только HP/мана героя); в старых боевых снапшотах без `hp` полоски тоже нет. Масштаб пересчитывается при `resize`, `ResizeObserver` и смене DPR; полоски — только отображение (правила не меняют).
- Ступень G4 (лобби): код комнаты — идентификатор комнаты, а не переиспользуемый «тестовый слот»; после старта партии новый игрок с чужим `sessionId` получает `room_already_started` (старая вкладка возвращается по своему `sessionId` из `sessionStorage`). «Новая игра» доступна только при `phase === 'gameOver'`; выбор цвета в лобби — визуальный (правила боя и экономики не меняет). H3-фикс не менял серверные правила комнат/реконнекта — только UX клиента при отказе (`room_already_started`/`room_full`: код остаётся в поле, `?room=` очищается через `history.replaceState`, сообщение удерживается) и логи `[lobby] rejected join ...`.
- Состояние хранится в памяти процесса;
 ступень B сохраняет его в файл-снапшот `data/rooms.json`, поэтому комнаты переживают перезапуск сервера. БД/Redis нет.
- Ступень B — файл-снапшот одного процесса: окно потерь при падении ≤ `SNAPSHOT_DEBOUNCE_MS` (300 мс); несколько процессов-серверов на один файл не рассчитаны; `sessionId` в файле — фактически ключ доступа к слоту, файл не стоит коммитить/шарить.
- Переподключение (ступень A) работает в той же вкладке: `sessionId` хранится в `sessionStorage` (закрытие вкладки = новая сессия, возврат в запущенную партию с новым id → `room_already_started`). После перезапуска сервера reconnect срабатывает, если снапшот включён (ступень B) и клиент вернулся за `GRACE_MS`.
- Ступень D: поддержан бой `p1` против `p2` (старт — `move_hero` на тайл героя соперника) и нейтралы-стрелки; `hero.hp` по-прежнему не используется — сила стороны измеряется `count` стеков.
- Нейтральные юниты авто-играются сервером эвристикой ступени D (BFS-сближение до 3 клеток, выстрел с дистанции `range`, добивание слабейших); магии у нейтралов, морали и особых способностей нет. У игрока два заклинания (ступень E5): `fireball` (3 маны, 3 урона по вражескому стеку) и `heal` (2 маны, +2 к `count` своего стека, не выше `initialCount`) — оба без ограничения дистанции и лечащего «перелечивания» сверх стартового размера стека; мана героя живёт на карте (`hero.mana`, 0…9) и растёт на +2 за `end_turn`. Ступень E6: охрана тайла может быть смешанным отрядом — до 6 стеков (`monster.stacks`), все нейтральные стеки авто-играются той же эвристикой по очереди инициативы (при равной инициативе — по `id`), лечиться и кастовать нейтралы по-прежнему не умеют.
- Графика — векторная отрисовка на Canvas 2D (без спрайтовых ассетов); звук — WebAudio-синтез без файлов (ступень C), по умолчанию включён, отключается кнопкой 🔊/🔇; анимации и эффекты клиентские, по diff состояний (в этапе 0 были заглушка 500 мс и квадраты/круги — заменены в шаге 10, эффекты добавлены в ступени C).
- `build_barracks` и `recruit_pikeman` доступны в любой момент своего хода в фазе `adventure`, без проверки «герой в городе» (герой на `townPos`).
- `not_enough_gold` для `build_barracks` в обычной игре недостижим (старт 500 gold, а после постройки казармы возвращается `already_built`) — проверяется только юнит-тестом (`gold: 199`, `hasBarracks: false`).
- `disconnect` во время `animationLock` без последующего переподключения не снимает блокировку досрочно — её страхует таймаут 3000 мс; при переподключении ожидание сокета снимается (`releaseAnimationLockSocket`).
- Победа в партии (ступень D) — только гибель героя (в PvP или от нейтралов); «экономической» победы (например, все шахты) нет.

- Ступень I (I1–I3): бот p2 — серверная эвристика (без поиска и уровней сложности), ходит только когда человек онлайн; в AI-комнате слот `p2` занят ботом (`isAi: true`, `socketId: null`), поля `vsAi`/`isAi` живут только в комнате и её снапшоте (PvP-снапшот не меняется), `GameState`/`BattleState` не расширялись. Подробнее — раздел «Игра против ИИ — ступень I (I1–I3)».

## Полировка (шаг 10)

Шаг 10 — визуальная полировка вне рамок этапа 0. Протокол (события, payload, причины отказов) и сервер (`engine.js`, `battle.js`, `server.js`, `rooms.js`) не менялись, зависимости не добавлялись. Изменены только `public/render_map.js`, `public/render_battle.js`, `public/client.js`, `public/index.html`, `public/style.css` и этот README.

### Что изменено визуально

- **Карта (`render_map.js`):** трава `#6a8f4a` с детерминированным шумом (лёгкие штрихи/точки 1–2 px по хешу от `(x, y)`); лес — 3 ёлки (треугольники + стволы); шахта — серый тайл с золотым слитком в центре и флажком владельца в углу; город — домик (стены, крыша-треугольник, дверь, окна) с флажком; монстр — красная рогатая морда с глазами и зубами; герои — круг цвета игрока, шлем и золотая корона; подсветка доступных тайлов — полупрозрачный квадрат `rgba(255,255,255,0.15)`.
- **Бой (`render_battle.js`):** клетки — трава с детерминированной текстурой; пикинёр — круг + копьё сбоку; гоблин — круг + уши и зубы; число `count` — 20px с тёмной обводкой и тенью; текущий юнит — белая обводка + светлая плашка клетки; подсказки (достижимые клетки, красная рамка врагов) как раньше.
- **Интерфейс (`index.html`, `style.css`):** плашка «Твой ход» (зелёная) / «Ход соперника» (серая) в панели статуса; кнопки End turn / Build / Recruit / Wait визуально `disabled`, когда не тот ход/фаза или идёт анимация; тени, скругления, читаемый лог.
- `Math.random` в рендере не используется: шум и текстуры считаются детерминированным хешем, поэтому картинка не мигает при перерисовке.

### Анимации (`client.js`)

Клиент хранит снимок `prevState` (клонированное предыдущее состояние; сам `state` не мутируется) и сравнивает его с новым состоянием / боем:

| Событие и diff | Анимация | Длительность |
| --- | --- | --- |
| `state_update`, у героя изменился `hero.pos` (видимая карта) | плавный проезд по тайлам по кратчайшему пути (BFS; лес и чужой герой обходятся), ease-out cubic | 250 мс × число тайлов (5 тайлов = 1250 мс; предохранитель 2000 мс) |
| `state_update`, `end_turn` / `build_barracks` / `recruit_pikeman` | без анимации | 150 мс |
| `state_update`, diff не распознан (например, старт боя или `move_hero` на тот же тайл) | фолбэк | 200 мс |
| `battle_update`, у юнита изменился `pos` | плавное перемещение, ease-out cubic | 200 мс |
| `battle_update`, у цели уменьшился `count` или цель исчезла | выпад атакующего 50 мс вперёд + 100 мс назад; всплывающее «-Δcount» над целью (подъём и затухание) | 300 мс |
| `battle_update`, изменений нет (`wait` без хода нейтрала) | без анимации | 150 мс |
| `battle_update`, предыдущего боя нет (diff не вычислить) | фолбэк | 200 мс |

- Если `wait` приводит к ходу нейтрального юнита (он перемещается или атакует), это видно по diff и анимируется как `battle move` / `battle attack`; сам `wait` без изменений — 150 мс.
- `animation_complete { roomId, actionId }` отправляется только по завершении анимации (в `finishAnimation`), а не по фиксированному `setTimeout`. На `game_start` и `game_over` он не отправляется.
- Пока идёт анимация, `isAnimating = true`: клики по canvas и кнопки игнорируются, кнопки визуально `disabled`; после завершения кадр перерисовывается без `fx`, кнопки снова активны.
- Все длительности с запасом меньше серверного таймаута `animationLock` 3000 мс: максимум 1250 мс (5 тайлов) / 2000 мс (предохранитель) + 250 мс страховки ≤ 2250 мс. Страховочный таймер клиента (не позже 2800 мс) завершает анимацию и шлёт `animation_complete`, даже если `requestAnimationFrame` «завис»; если клиент всё же не успел, сервер снимает lock по своему таймауту 3000 мс.
- Если новый `state_update` / `battle_update` пришёл во время предыдущей анимации, она отменяется и запускается новая; `animation_complete` уходит один раз на актуальный `actionId`.
- Протокол не менялся: те же события, payload и причины отказов; серверные файлы не тронуты.

### Как проверить визуально

1. Запустить сервер (`node server/server.js`) и открыть два окна: `http://localhost:3000/?room=test`.
2. Убедиться, что на карте трава с мелкой текстурой не мигает при перерисовке, лес — ёлки, шахты — слиток и флажок владельца, города — домики с флажком, монстры — рогатые морды, герои — круги со шлемом и короной.
3. В свой ход кликнуть по дальнему тайлу (до 5 клеток): герой плавно проедет по тайлам; кнопки и клики на время проезда неактивны, затем снова активны. В логе сервера `[animation] start` и `animation_complete` приходят после окончания проезда; `timeout` в обычном темпе не появляется.
4. Нажать End turn / Build Barracks / Recruit pikeman: быстрый ответ (~150 мс), плашка хода меняется на «Ход соперника» (серая) и обратно на «Твой ход» (зелёная).
5. Зайти на монстра (4,2), сделать `move` к гоблину: юниты плавно переместятся (~200 мс). При `attack` или ответном ударе гоблина атакующий делает выпад, над целью всплывает «-N»; `animation_complete` уходит после анимации.
6. Проверить `game_over` (например, нажимая Wait в бою с монстром (4,2)): сообщение «Игра окончена: neutral», плашка «Игра окончена», кнопки неактивны, `animation_complete` не отправляется.
7. В DevTools → Network с включённым throttling (или в фоновой вкладке) убедиться, что сервер снимает `animationLock` по таймауту 3000 мс (`[animation] timeout ... (lock cleared)`), игра не застревает.

## Случайная симметричная карта 24×18 — ступень P, шаг P1

Шаг P1 добавляет генератор случайных симметричных карт: по флагу `randomMap: true` в `join_room` комната получает случайный seed и строит карту 24×18 заново. Протокол, `GameState`/`Tile` (6 полей), города/герои и правила игры не менялись; без флага всё работает как раньше (стандартная фиксированная карта).

- **Генератор (`server/map_gen.js`, чистый CommonJS, без `Math.random()`, `require`, I/O и `while (true)`).** `MAP_WIDTH = 24`, `MAP_HEIGHT = 18`, `MAX_ATTEMPTS = 20`, `P1_TOWN/P2_TOWN` `(1,0)/(22,17)`, `P1_HERO/P2_HERO` `(1,1)/(22,16)`, `SAFE_RADIUS = 2` (манхэттен вокруг городов и стартов — свободная зона), пары `FOREST_PAIRS = 4`, `MINE_PAIRS = 3`, `CHEST_PAIRS = 2`, `SHRINE_PAIRS = 2`, `MONSTER_PAIRS = 6`, `MONSTER_POOL` из 6 составов (`goblin 3` ×2, `archer 2`, `goblin 5 + archer 2`, `goblin 3 + goblin 3 + archer 2`, `goblin 4 + cavalry 2 + mage 1`). `createRng(seed)` — mulberry32, `mirrorPoint` (`S(x, y) = (23 − x, 17 − y)`), `candidateTiles()` — левая половина (`x <= 11`) вне свободной зоны (у каждой пары ровно один представитель), `buildLayout(seed)` — тасует кандидатов и раздаёт пары (леса → шахты → сундуки → святилища → отряды, состав пары одинаковый), `validateLayout(layout)` — границы, количества, зеркальность, отсутствие пересечений/попаданий в свободную зону/города/старты, валидные отряды, BFS от `(1,1)` по не-лесу (все проходимые тайлы в одной компоненте — оба героя и все объекты достижимы, тупиков нет), `generateLayout(baseSeed, { validate })` — не более 20 попыток `(seed + i) >>> 0`, при неудаче `{ ok: false, fallback: true, attempts: 20 }`.
- **Движок (`server/engine.js`).** `createInitialState(roomId, options = {})`: при `Number.isInteger(options.mapSeed)` раскладка берётся из `mapGen.generateLayout(mapSeed)`; при отсутствии seed или `!ok` — прежние фиксированные массивы (безопасный фолбэк). Монстры ставятся общим `setMonster` (`{ type, count }` / `{ stacks }`). Новых полей в `state` нет.
- **Комнаты (`server/rooms.js`).** `drawMapSeed()` → `crypto.randomInt(0, 0x7fffffff)`; `joinRoom(roomId, socketId, sessionId, { randomMap: true })` ставит `room.randomMap`/`room.mapSeed` только для новой комнаты (`!room.started && !room.state`), без флага полей нет; `createStateForRoom` передаёт `{ mapSeed }`; `restartRoom` генерирует новый seed (новая карта на «Реванш»); `exportRooms`/`importRooms` пишут и читают `randomMap`/`mapSeed` только для случайных комнат (PvP/AI-снапшот прежний), ручной снапшот с флагом без seed получает новый seed.
- **Сервер (`server/server.js`).** `join_room` читает `randomMap = Boolean(payload && payload.randomMap === true)`; при флаге вызывается отдельная ветка `rooms.joinRoom(roomId, socket.id, sessionId, randomMapOptions)` (`{ vsAi, randomMap: true }` + `rulesVersion: 1` при запросе), прежние вызовы `{ vsAi }` и `{ vsAi, rulesVersion: 1 }` сохранены дословно. Лог: `[lobby] random map room=<id> seed=<n>`.
- **Клиент (`public/index.html`, `style.css`, `client.js`, `i18n.js`).** В `#lobby` перед `#lobby-form` — `label.lobby-random-map` с `input#lobby-random-map[type=checkbox][checked]` и подписью `data-i18n="lobby.randomMap"` («Случайная карта» / «Random map»). `emitJoin()` добавляет `payload.randomMap = true`, если чекбокс отмечен (ветка `spectate` не менялась). `#lobby-random-map` передаётся только для игроков, наблюдатель флаг не шлёт.
- **Тесты.** Новый `test/map_gen.test.js` — 28 тестов / 9 сьютов: чистота и детерминизм генератора, симметрия и количества (30 seed'ов), составы охраны, BFS-связность (40 seed'ов) и отказы валидатора (`disconnected`/`asymmetric`/`bad_count`/`bad_monster`/`bad_tile`), лимит 20 попыток и фолбэк движка, регресс стандартной карты, случайная карта в движке (симметрия, свободная зона, BFS, совпадение с раскладкой, ИИ на случайной карте), комнаты/«Реванш»/снапшот (`rooms.js`), статика сервера/клиента/стилей/i18n. Старые 918 тестов не менялись; `npm test` → 946/946, 191 сьют, fail 0.

