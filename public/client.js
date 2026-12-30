// Клиент: подключение к Socket.IO, отправка join_room / action / battle_action,
// рендер карты, поля боя и панели статуса, лог событий.
// Клиент не хранит игровую логику и не мутирует state: только читает данные, пришедшие с сервера.
// Анимации (шаг 10) строятся по diff предыдущего и нового состояния; animation_complete
// отправляется по завершении анимации, а не по фиксированному таймеру.

import {
  renderMap,
  VIEW_WIDTH,
  VIEW_HEIGHT,
  MAP_TILE_SIZE,
  clampCamera,
  cameraForHero,
} from './render_map.js';
import { renderBattle } from './render_battle.js';
import {
  renderHeroPortrait,
  renderMinimap,
  MINIMAP_WIDTH,
  MINIMAP_HEIGHT,
  PORTRAIT_SIZE,
} from './render_minimap.js';
import { renderUnitIcon } from './unit_art.js';
import { paletteForPlayer, playerColorMap } from './player_colors.js';
import {
  COLOR_LABELS,
  normalizeRoomCode,
  isValidRoomCode,
  roomCodeFromBytes,
  inviteUrl,
  paletteView,
  roomRejectedMessage,
  stripRoomFromLocation,
} from './lobby_view.js';
import {
  getHeroView,
  availableMovePoints,
  getHeroArtifactsView,
  newlyGainedArtifacts,
  newlyGainedHeroLevels,
} from './hero_view.js';
// H2: панель выбора награды открытого сундука (золото или уровень героя)
import { getRewardView } from './reward_view.js';
import { activePlayerId, turnBadgeView } from './turn_view.js';
import { HERO_MAX_HP_HINT, HERO_MAX_MANA_HINT, valueBar } from './hp_view.js';
// Ступень V1: «Зал славы» — 8 достижений, титулы, Доска почёта (Топ-10) и окно профиля.
import {
  PROFILE_NAME_MAX_LENGTH,
  PROFILE_ID_STORAGE_KEY,
  PROFILE_CACHE_STORAGE_KEY,
  PROFILE_EVENTS,
  profileDisplayName,
  profileTitleName,
  profileTitleForWins,
  profileRankText,
  profileAchievementCards,
  leaderboardRows,
  achievementToastText,
  profileModalNext,
  isProfileBackdropClick,
  isProfileEscape,
  // Ступень V2: награды ранга, кэш профиля и перенос Зала славы по ключу
  profileRankEffects,
  normalizeProfileIdInput,
  profileCacheFromJson,
  profileCacheToJson,
  profileSyncStatusText,
} from './profile_view.js';
import {
  readDevicePixelRatio,
  syncCanvasBuffer,
  logicalSizeOf,
  canvasScaleOf,
  applyCanvasScale,
} from './canvas_scale.js';
import {
  FOG_STATE,
  fogStorageKey,
  computeVisible,
  mergeExplored,
  fogViewFor,
  cellFog,
  serializeExplored,
  loadFogMemory,
  saveFogMemory,
  clearFogMemory,
} from './fog.js';
import { createBurst, evaluateBurst, shakeOffset, hashString } from './fx.js';
import { unlockAudio, playSfx, isSfxEnabled, setSfxEnabled, getSfxLog, clearSfxLog } from './audio.js';
import {
  BATTLE_CELL_SIZE,
  DEFAULT_UNIT_RANGE,
  BATTLE_MOVE_ANIM_MS,
  planBattleTransition,
  battleTransitionDurationMs,
  effectiveAttackRange,
  manhattan,
} from './battle_plan.js';
// Ступень J1: человеческие сообщения (отказы, фразы действий журнала, подсказки кнопок)
import {
  rejectMessage,
  actionPhrase,
  actionsPhrase,
  TOAST_DURATION_MS,
  RECRUIT_COSTS,
  BUTTON_LABELS,
  adventureBlockHint,
  recruitBlockHint,
  barracksBlockHint,
  mageGuildBlockHint,
} from './messages_ru.js';
// Ступень J2: чистая логика окна «Правила» (открытие/закрытие без DOM)
import {
  RULES_EVENTS,
  rulesModalNext,
  isRulesBackdropClick,
  isRulesEscape,
} from './rules_modal.js';
// Ступень L1: клиентская локализация (ru/en, переключатель в шапке, ключ cm:lang).
import {
  t,
  getLanguage,
  setLanguage,
  hasKey,
  BUTTON_LABEL_KEYS,
} from './i18n.js';
// Ступень O1: интерактивный фон стартового лобби — магические частицы (чистый Canvas 2D,
// детерминированный mulberry32 — без случайности). Ступень O2: нити-созвездия, ореолы и
// шлейф, ударная волна по клику и плотность частиц (Мало / Средне / Много).
import {
  createParticleField,
  resizeParticleField,
  stepParticles,
  drawParticles,
  pushParticleWave,
  normalizeParticleQuality,
  particleCountForQuality,
  PARTICLE_QUALITY_STORAGE_KEY,
  DEFAULT_PARTICLE_QUALITY,
  // Ступень V2: разблокируемая тема частиц «Драконье пламя»
  applyParticleTheme,
  normalizeParticleTheme,
  isParticleThemeUnlocked,
  PARTICLE_THEME_STORAGE_KEY,
  DEFAULT_PARTICLE_THEME,
} from './lobby_particles.js';

const params = new URLSearchParams(window.location.search);
// Ступень G4: без ?room=... показываем стартовое лобби; с ?room=... — автоподключение как раньше.
let roomId = normalizeRoomCode(params.get('room')) || '';
// Ступень N2: режим наблюдателя — вход по ссылке ?room=...&spectate=1 или кнопкой «Смотреть» в лобби.
// spectateMode — что отправить в join_room, isSpectator — что уже подтвердил сервер.
let spectateMode = params.get('spectate') === '1';
let isSpectator = false;

const TILE_SIZE = MAP_TILE_SIZE; // H3: тайл карты 32 px; окно 16×12 (512×384), мир 24×18 (768×576)
const MAP_MOVE_RANGE = 5;    // шаг G1.3: потолок одного перехода, синхронно с MOVE_RANGE в server/engine.js
// Клетка боя и длительности боевых анимаций — в battle_plan.js (ступень E: их проверяют тесты).

// Длительности анимаций (мс). Все они + запас < 3000 мс (таймаут animationLock на сервере).
const MOVE_ANIM_MS_PER_TILE = 250; // проезд героя по карте: 250 мс на тайл
const MOVE_ANIM_MAX_MS = 2000;    // предохранитель: не длиннее 2 с (5 тайлов = 1250 мс)
const ATTACK_LUNGE_FORWARD_MS = 50;
const ATTACK_LUNGE_BACK_MS = 100;
const ATTACK_LUNGE_PX = 14;       // максимальный выпад в пикселях
const QUICK_ANIM_MS = 150;        // end_turn / build_barracks / recruit_pikeman / wait без изменений
const FALLBACK_ANIM_MS = 200;     // фолбэк, если diff не распознан
const ANIMATION_HARD_LIMIT_MS = 2800; // страховка клиента: раньше серверного таймаута 3000 мс
const QUICK_ACTIONS = new Set([
  'end_turn',
  'build_barracks',
  'build_mage_guild',
  'recruit_pikeman',
  'recruit_archer',
  // H1: найм кавалерии и мага
  'recruit_cavalry',
  'recruit_mage',
  // H2: выбор награды сундука (золото или уровень героя)
  'choose_chest_reward',
]);

// H1: действие найма → тип юнита (анимация «+1» над героем после найма).
const RECRUIT_ACTIONS = {
  recruit_pikeman: 'pikeman',
  recruit_archer: 'archer',
  recruit_cavalry: 'cavalry',
  recruit_mage: 'mage',
};
// Ступень D/E5: заклинания героя — только UI-подсказки (название, стоимость, тип цели).
// Сами правила (SPELLS, стоимость, потолок лечения) живут на сервере в server/battle.js.
const SPELL_UI = {
  fireball: { name: 'Огненный шар', cost: 3, target: 'enemy' },
  heal: { name: 'Лечение', cost: 2, target: 'ally' },
  // M3: заклинания 2-го круга — только при построенной Гильдии магов.
  lightning: { name: 'Молния', cost: 4, target: 'enemy', requiresMageGuild: true },
  haste: { name: 'Ускорение', cost: 2, target: 'ally', requiresMageGuild: true },
};
// Ступень L1: ключи словаря для названий заклинаний (SPELL_UI остаётся прежней формы).
const SPELL_KEYS = {
  fireball: 'spell.fireball',
  heal: 'spell.heal',
  lightning: 'spell.lightning',
  haste: 'spell.haste',
};
const DEFAULT_UNIT_MOVE_RANGE = 3;  // фолбэк для боёв из старых снапшотов
const UNIT_INITIATIVE_FALLBACK = { pikeman: 6, archer: 8, goblin: 4, cavalry: 9, mage: 7 }; // порядок хода старых боёв

const logEl = document.getElementById('log');
const roomLabel = document.getElementById('room-label');
const youEl = document.getElementById('you');
const turnEl = document.getElementById('turn');
const goldEl = document.getElementById('gold');
const heroEl = document.getElementById('hero');
const minesEl = document.getElementById('mines');
const barracksEl = document.getElementById('barracks');
const seqEl = document.getElementById('seq');
const turnBadgeEl = document.getElementById('turn-badge');
const endTurnBtn = document.getElementById('end-turn');
const buildBarracksBtn = document.getElementById('build-barracks');
const buildMageGuildBtn = document.getElementById('build-mage-guild');
const recruitPikemanBtn = document.getElementById('recruit-pikeman');
const recruitArcherBtn = document.getElementById('recruit-archer');
const recruitCavalryBtn = document.getElementById('recruit-cavalry'); // H1
const recruitMageBtn = document.getElementById('recruit-mage');       // H1
// Ступень U1: адаптивный док действий — кнопка-шторка города и бейдж доступных покупок.
const townToggleBtn = document.getElementById('mobile-town-toggle');
const townToggleBadgeEl = document.getElementById('town-toggle-badge');
const townSheetEl = document.getElementById('town-sheet');
const waitBtn = document.getElementById('wait-btn');
const mapPanel = document.getElementById('map-panel');
// H2: панель выбора награды открытого сундука
const rewardPanelEl = document.getElementById('reward-panel');
const rewardTextEl = document.getElementById('reward-text');
const rewardControlsEl = document.querySelector('.reward-controls');
const rewardGoldBtn = document.getElementById('reward-gold');
const rewardLevelBtn = document.getElementById('reward-level');
// S1: карточки выбора навыка при повышении уровня
const rewardSkillsEl = document.getElementById('reward-skills');
const battlePanel = document.getElementById('battle-panel');
const mapCanvas = document.getElementById('map-canvas');
const battleCanvas = document.getElementById('battle-canvas');
// Ступень O1: фоновая канва частиц стартового лобби (видна только при body.lobby-open).
const lobbyBgCanvas = document.getElementById('lobby-bg-canvas');
// Ступень O2: компактный переключатель плотности частиц фона (Мало / Средне / Много).
const lobbyParticlesSwitchEl = document.getElementById('lobby-particles-switch');
// Ступень T2: переключатель сложности ИИ в лобби (Новичок / Опытный / Ветеран).
const lobbyAiDifficultyEl = document.getElementById('lobby-ai-difficulty');
const gameOverEl = document.getElementById('game-over');
const soundToggleBtn = document.getElementById('sound-toggle');
const battleBannerEl = document.getElementById('battle-banner');
const spellBtn = document.getElementById('spell-btn');
const healBtn = document.getElementById('heal-btn');
const lightningBtn = document.getElementById('lightning-btn');
const hasteBtn = document.getElementById('haste-btn');
const defendBtn = document.getElementById('defend-btn');
const battleOrderEl = document.getElementById('battle-order');
const manaEl = document.getElementById('mana');
const battleManaEl = document.getElementById('battle-mana');

// Ступень F, шаг F1: панель героя, портрет и миникарта (только отображение state)
const heroPanelEl = document.getElementById('hero-panel');
const heroPortraitEl = document.getElementById('hero-portrait');
const heroOwnerEl = document.getElementById('hero-owner');
const heroGoldEl = document.getElementById('hero-gold');
const heroMinesEl = document.getElementById('hero-mines');
const heroIncomeEl = document.getElementById('hero-income');
const heroMovePointsEl = document.getElementById('hero-move-points');
// H2: уровень героя и бонус к атаке/защите его юнитов в бою
const heroLevelEl = document.getElementById('hero-level');
const heroBonusEl = document.getElementById('hero-level-bonus');
// R1: опыт героя и шкала прогресса до следующего уровня
const heroXpEl = document.getElementById('hero-xp');
const heroXpBarEl = document.getElementById('hero-xp-bar');
const heroXpFillEl = document.getElementById('hero-xp-fill');
const heroXpTextEl = document.getElementById('hero-xp-text');
const heroArmyEl = document.getElementById('hero-army');
const heroArtifactsEl = document.querySelector('[data-hero-artifacts]');
// S1: изученные навыки героя и их ступени
const heroSkillsEl = document.getElementById('hero-skills');
const heroSkillsTitleEl = heroSkillsEl
  ? heroSkillsEl.querySelector('.hero-skills-title')
  : null;
const heroSkillsListEl = document.getElementById('hero-skills-list');
const heroArmyTotalEl = document.getElementById('hero-army-total');
const minimapCanvas = document.getElementById('minimap-canvas');

// Ступень G3: полоски HP/маны героя и маны в бою
const heroHpBarEl = document.getElementById('hero-hp-bar');
const heroHpFillEl = document.getElementById('hero-hp-fill');
const heroHpTextEl = document.getElementById('hero-hp-text');
const heroManaBarEl = document.getElementById('hero-mana-bar');
const heroManaFillEl = document.getElementById('hero-mana-fill');
const heroManaTextEl = document.getElementById('hero-mana-text');
const battleManaBarEl = document.getElementById('battle-mana-bar');
const battleManaFillEl = document.getElementById('battle-mana-fill');

// Ступень G4: элементы стартового лобби и экрана победы («Новая игра»).
const lobbyEl = document.getElementById('lobby');
const lobbyFormEl = document.getElementById('lobby-form');
const lobbyWaitingEl = document.getElementById('lobby-waiting');
const lobbyCodeInput = document.getElementById('lobby-room-code');
const lobbyCreateBtn = document.getElementById('lobby-create');
const lobbyJoinBtn = document.getElementById('lobby-join');
// Ступень I3: кнопка «Играть против ИИ» (комната с ботом p2)
const lobbyVsAiBtn = document.getElementById('lobby-vs-ai');
// Ступень P1: чекбокс «Случайная карта» (флаг randomMap в join_room)
const lobbyRandomMapInput = document.getElementById('lobby-random-map');
// Ступень J1: тост с человеческим текстом ошибки (исчезает через 2.5 с)
const toastEl = document.getElementById('toast');
// Ступень J2: кнопка «Правила» в шапке и модальное окно #rules-modal
const rulesBtn = document.getElementById('rules-btn');
const rulesModalEl = document.getElementById('rules-modal');
const rulesCloseBtn = document.getElementById('rules-close');
const lobbyCodeLabelEl = document.getElementById('lobby-room-code-label');
const lobbyInviteLinkEl = document.getElementById('lobby-invite-link');
const lobbyCopyBtn = document.getElementById('lobby-copy-invite');
const lobbyPaletteEl = document.getElementById('lobby-palette');
const lobbyHintEl = document.getElementById('lobby-hint');
// Ступень K1: плашка статистики партий внизу лобби
const lobbyStatsEl = document.getElementById('lobby-stats');
// Ступень N1: расширенная сводка статистики (лидер по цветам, средняя длина партии)
const lobbyStatsExtraEl = document.getElementById('lobby-stats-extra');
// Ступень T3: шапка профиля (герб/ник/уровень) и карточки статистики лобби
const lobbyProfileEl = document.getElementById('lobby-profile');
// Ступень V1: «Зал славы» — титул в бейдже, кнопка, окно профиля и Доска почёта.
const lobbyHallBtn = document.getElementById('lobby-hall-btn');
const lobbyProfileTitleEl = document.getElementById('lobby-profile-title');
const profileModalEl = document.getElementById('profile-modal');
const profileCloseBtn = document.getElementById('profile-close');
const profileNameInput = document.getElementById('profile-name-input');
const profileNameSaveBtn = document.getElementById('profile-name-save');
const profileRankEl = document.getElementById('profile-rank');
const profileAchievementsEl = document.getElementById('profile-achievements');
const profileLeaderboardEl = document.getElementById('profile-leaderboard');
const profileIdValueEl = document.getElementById('profile-id-value');
const profileIdCopyBtn = document.getElementById('profile-id-copy');
// Ступень V2: статус синхронизации, перенос профиля по ключу и тема частиц.
const profileSyncStatusEl = document.getElementById('profile-sync-status');
const profileIdBindInput = document.getElementById('profile-id-bind-input');
const profileIdBindApplyBtn = document.getElementById('profile-id-bind-apply');
const lobbyParticleThemeBtn = document.getElementById('lobby-particle-theme');
// Профиль полководца и Топ-10 приходят только с сервера (profile_update).
let myProfile = null;
let myLeaderboard = [];
// Ступень V2: пока ответ сервера не пришёл, окно «Зал славы» показывает локальный кэш
// и честный статус «Синхронизация с сервером...» — кнопка не бывает «мёртвой».
let profileSyncPending = true;
// Привязанный с другого устройства ID (перекрывает локальный cm:profile-id).
let profileIdOverride = null;
function activeProfileId() {
  return profileIdOverride || profileId;
}
const LOBBY_STAT_IDS = {
  played: 'lobby-stat-played',
  aiWins: 'lobby-stat-ai-wins',
  aiLosses: 'lobby-stat-ai-losses',
  avg: 'lobby-stat-avg',
  leader: 'lobby-leader-value',
  level: 'lobby-profile-level',
  roomsCount: 'lobby-rooms-count',
};
// Ступень N2: список идущих партий в лобби и плашка режима наблюдателя
const lobbyRoomsWrapEl = document.getElementById('lobby-rooms-wrap');
const lobbyRoomsEl = document.getElementById('lobby-rooms');
const spectatorBarEl = document.getElementById('spectator-bar');
const spectatorLeaveBtn = document.getElementById('spectator-leave');
const gameOverTextEl = document.getElementById('game-over-text');
const restartBtn = document.getElementById('restart-btn');

function updateRoomLabel() {
  if (!roomLabel) return;
  roomLabel.textContent = roomId ? t('room.label', { room: roomId }) : t('room.empty');
}
updateRoomLabel();

// Ступень J1/L1: видимые подписи кнопок — из общего словаря i18n (ru — прежние русские
// тексты messages_ru.js, en — английский перевод). Имя applyRussianLabels сохранено для
// совместимости: часть подписей в index.html исторически английская (их закрепляет старый
// test/new_units.test.js), поэтому подписи выставляются из словаря при загрузке.
// Ступень U1: слоты найма показывают название и золотую цену отдельными строками,
// но текст кнопки остаётся дословно прежним («Нанять пикинёра (-50)»).
const UNIT_SLOT_IDS = new Set(['recruit-pikeman', 'recruit-archer', 'recruit-cavalry', 'recruit-mage']);
const UNIT_SLOT_PRICE_RE = /^(.*?)\s*(\(-\d+\))\s*$/;

function setUnitSlotLabel(button, label) {
  if (!button) return;
  const match = UNIT_SLOT_PRICE_RE.exec(label);
  if (!match) {
    button.textContent = label;
    return;
  }
  button.textContent = '';
  const nameEl = document.createElement('span');
  nameEl.className = 'unit-slot-name';
  nameEl.textContent = match[1];
  const priceEl = document.createElement('span');
  priceEl.className = 'unit-slot-price';
  priceEl.textContent = match[2];
  button.append(nameEl, document.createTextNode(' '), priceEl);
}

function applyButtonLabels() {
  for (const id of Object.keys(BUTTON_LABELS)) {
    const el = document.getElementById(id);
    if (!el) continue;
    const key = BUTTON_LABEL_KEYS[id];
    const label = key ? t(key) : BUTTON_LABELS[id];
    if (UNIT_SLOT_IDS.has(id)) setUnitSlotLabel(el, label);
    else el.textContent = label;
  }
}
function applyRussianLabels() {
  applyButtonLabels();
}
applyRussianLabels();

// Ступень L1: подписи переключателя языка (RU/EN) и aria-pressed активного языка.
function updateLangButtons() {
  const current = getLanguage();
  for (const btn of document.querySelectorAll('[data-lang]')) {
    const lang = btn.dataset ? btn.dataset.lang : btn.getAttribute('data-lang');
    const active = lang === current;
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.classList.toggle('is-active', active);
  }
}

// Первый/последний непустой текстовый узел элемента (для «Золото: <span>…», легенды).
function setLeadingText(el, text) {
  if (!el) return;
  const nodes = el.childNodes || [];
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i] && nodes[i].nodeType === 3 && String(nodes[i].nodeValue || '').trim() !== '') {
      nodes[i].nodeValue = text;
      return;
    }
  }
}
function setTrailingText(el, text) {
  if (!el) return;
  const nodes = el.childNodes || [];
  for (let i = nodes.length - 1; i >= 0; i--) {
    if (nodes[i] && nodes[i].nodeType === 3 && String(nodes[i].nodeValue || '').trim() !== '') {
      nodes[i].nodeValue = text;
      return;
    }
  }
}

function setTextById(id, key) {
  const el = document.getElementById(id);
  if (el) el.textContent = t(key);
}
function setAttrById(id, attr, key) {
  const el = document.getElementById(id);
  if (el) el.setAttribute(attr, t(key));
}
function setPrefixByChildId(id, key) {
  const child = document.getElementById(id);
  if (child && child.parentElement) setLeadingText(child.parentElement, t(key));
}

// Ступень L1: перевод статических подписей index.html (разметку не переписываем, чтобы
// сохранить все старые id/тексты для старых статических тестов). Вызывается при загрузке
// и при каждой смене языка.
function applyStaticLanguage() {
  const lang = getLanguage();
  try {
    document.documentElement.lang = lang;
  } catch (err) {
    /* ignore */
  }
  updateLangButtons();

  // Шапка
  setTextById('rules-btn', 'header.rules');
  setAttrById('rules-btn', 'title', 'header.rulesTitle');
  const langSwitch = document.getElementById('lang-switch');
  if (langSwitch) langSwitch.setAttribute('aria-label', t('header.langGroupAria'));

  // Лобби
  const lobby = document.getElementById('lobby');
  if (lobby) lobby.setAttribute('aria-label', t('lobby.aria'));
  const lobbyTitle = document.querySelector('#lobby h2');
  if (lobbyTitle) lobbyTitle.textContent = t('lobby.title');
  const lobbyCodeLabel = document.querySelector('#lobby label[for="lobby-room-code"]');
  if (lobbyCodeLabel) lobbyCodeLabel.textContent = t('lobby.roomCode');
  const lobbyCodeInput = document.getElementById('lobby-room-code');
  if (lobbyCodeInput) lobbyCodeInput.setAttribute('placeholder', t('lobby.roomPlaceholder'));
  setTextById('lobby-create', 'lobby.create');
  setTextById('lobby-join', 'lobby.join');
  setTextById('lobby-vs-ai', 'lobby.vsAi');
  const inviteLabel = document.querySelector('#lobby .lobby-invite-label');
  if (inviteLabel) setLeadingText(inviteLabel, t('lobby.roomCodePrefix'));
  setAttrById('lobby-invite-link', 'aria-label', 'lobby.inviteAria');
  setTextById('lobby-copy-invite', 'lobby.copyInvite');
  const colorTitle = document.querySelector('#lobby .lobby-colors .lobby-label');
  if (colorTitle) colorTitle.textContent = t('lobby.bannerColor');
  const palette = document.getElementById('lobby-palette');
  if (palette) {
    palette.setAttribute('aria-label', t('lobby.bannerColor'));
    for (const btn of palette.querySelectorAll('[data-color]')) {
      const color = btn.dataset ? btn.dataset.color : btn.getAttribute('data-color');
      const key = 'color.' + color;
      if (hasKey(lang, key)) btn.textContent = t(key);
    }
  }
  // Ступень O2: переключатель плотности частиц фона (Мало / Средне / Много)
  const particlesSwitch = document.getElementById('lobby-particles-switch');
  if (particlesSwitch) {
    particlesSwitch.setAttribute('aria-label', t('lobby.particlesAria'));
    const particlesLabel = particlesSwitch.querySelector('.lobby-particles-label');
    if (particlesLabel) particlesLabel.textContent = t('lobby.particlesLabel');
  }
  setTextById('lobby-particles-low', 'lobby.particlesLow');
  setTextById('lobby-particles-medium', 'lobby.particlesMedium');
  setTextById('lobby-particles-high', 'lobby.particlesHigh');
  // Ступень V2: подпись кнопки темы частиц (замок/пламя) на текущем языке.
  updateLobbyParticleThemeButton();
  // Ступень T2: переключатель сложности ИИ (Новичок / Опытный / Ветеран)
  const difficultySwitch = document.getElementById('lobby-ai-difficulty');
  if (difficultySwitch) difficultySwitch.setAttribute('aria-label', t('lobby.difficultyAria'));
  const difficultyLabel = document.querySelector('#lobby-ai-difficulty .lobby-ai-difficulty-label');
  if (difficultyLabel) difficultyLabel.textContent = t('lobby.difficultyLabel');
  setTextById('lobby-ai-easy', 'lobby.difficultyEasy');
  setTextById('lobby-ai-normal', 'lobby.difficultyNormal');
  setTextById('lobby-ai-hard', 'lobby.difficultyHard');
  // Ступень T3: сценарии «Против ИИ» / «Сетевая игра», режим карты, профиль и карточки статистики
  setTextById('lobby-ai-section-title', 'lobby.aiSection');
  setTextById('lobby-net-section-title', 'lobby.netSection');
  setTextById('lobby-subtitle', 'lobby.subtitle');
  setTextById('lobby-join-divider', 'lobby.joinDivider');
  setTextById('lobby-map-mode-random', 'lobby.mapModeRandom');
  setTextById('lobby-map-mode-fixed', 'lobby.mapModeFixed');
  const lobbyProfile = document.getElementById('lobby-profile');
  if (lobbyProfile) {
    lobbyProfile.setAttribute('aria-label', t('lobby.profileAria'));
    // Ступень T3 (доработка): пояснение к декоративному уровню профиля.
    lobbyProfile.setAttribute('title', t('lobby.profileLevelTitle'));
  }
  // Ступень V1: ник в шапке профиля — имя полководца с сервера (пусто → «Гость» / «Guest»).
  const lobbyNickEl = document.getElementById('lobby-profile-nick');
  if (lobbyNickEl) lobbyNickEl.textContent = profileDisplayName(myProfile);
  setTextById('lobby-stat-played-label', 'lobby.statPlayed');
  setTextById('lobby-stat-ai-label', 'lobby.statAiWins');
  setTextById('lobby-stat-ai-losses-label', 'lobby.statAiLosses');
  setTextById('lobby-stat-avg-label', 'lobby.statAvgLength');
  setTextById('lobby-leader-label', 'lobby.statLeader');
  // Ступень T3 (доработка): заголовок блока идущих партий тоже переводится (RU/EN).
  const liveRoomsLabel = document.querySelector('#lobby-rooms-wrap .lobby-label');
  if (liveRoomsLabel) liveRoomsLabel.textContent = t('lobby.liveRooms');

  // Карта, награда, бой
  const mapTitle = document.querySelector('#map-panel h2');
  if (mapTitle) mapTitle.textContent = t('map.title');
  setAttrById('reward-panel', 'aria-label', 'map.rewardAria');
  setTextById('reward-text', 'reward.prompt');
  setTextById('reward-gold', 'reward.gold300');
  setTextById('reward-level', 'reward.level1');
  const battleTitle = document.querySelector('#battle-panel h2');
  if (battleTitle) battleTitle.textContent = t('battle.title');
  setTextById('wait-btn', 'button.wait');
  setTextById('defend-btn', 'button.defend');
  setTextById('spell-btn', 'button.fireball');
  setTextById('heal-btn', 'button.heal');
  setTextById('lightning-btn', 'button.lightning');
  setTextById('haste-btn', 'button.haste');
  setAttrById('battle-mana-bar', 'aria-label', 'battle.manaAria');
  applyButtonLabels();
  // Ступень U1: подпись мобильной кнопки-шторки города и aria со счётчиком покупок.
  setTextById('town-toggle-label', 'actionBar.townToggle');
  updateTownBadge();

  // Панель героя
  setAttrById('hero-panel', 'aria-label', 'hero.panelAria');
  const heroTitle = document.querySelector('#hero-panel h2');
  if (heroTitle) heroTitle.textContent = t('hero.title');
  setAttrById('hero-portrait', 'aria-label', 'hero.portraitAria');
  setPrefixByChildId('hero-gold', 'hero.gold');
  setPrefixByChildId('hero-mines', 'hero.mines');
  setPrefixByChildId('hero-income', 'hero.income');
  setPrefixByChildId('hero-move-points', 'hero.movePoints');
  setPrefixByChildId('hero-level', 'hero.level');
  setPrefixByChildId('hero-level-bonus', 'hero.bonus');
  setTextById('hero-xp-label', 'hero.xp');
  setAttrById('hero-xp-bar', 'aria-label', 'hero.xpAria');
  setAttrById('hero-skills', 'aria-label', 'hero.skillsAria');
  const heroBarLabels = document.querySelectorAll('#hero-panel .hero-vitals .stat-bar-label');
  if (heroBarLabels[0]) heroBarLabels[0].textContent = t('hero.hp');
  if (heroBarLabels[1]) heroBarLabels[1].textContent = t('hero.mana');
  setAttrById('hero-hp-bar', 'aria-label', 'hero.hpAria');
  setAttrById('hero-mana-bar', 'aria-label', 'hero.manaAria');
  const armyTitle = document.querySelector('#hero-panel .hero-army-title');
  if (armyTitle) armyTitle.textContent = t('hero.army');
  setAttrById('minimap-canvas', 'aria-label', 'hero.minimapAria');
  const legendKeys = [
    ['legend-dot--mine', 'map.legendMine'],
    ['legend-dot--town', 'map.legendTown'],
    ['legend-dot--monster', 'map.legendMonster'],
    ['legend-dot--chest', 'map.legendChest'],
    ['legend-dot--shrine', 'map.legendShrine'],
  ];
  for (const [cls, key] of legendKeys) {
    const dot = document.querySelector('#hero-panel .' + cls);
    if (dot && dot.parentElement) setTrailingText(dot.parentElement, t(key));
  }

  // Статус и журнал
  const statusTitle = document.querySelector('#status-panel h2');
  if (statusTitle) statusTitle.textContent = t('status.title');
  setPrefixByChildId('you', 'status.you');
  setPrefixByChildId('turn', 'status.turn');
  setPrefixByChildId('gold', 'status.gold');
  setPrefixByChildId('hero', 'status.hero');
  setPrefixByChildId('mines', 'status.mines');
  setPrefixByChildId('barracks', 'status.barracks');
  setPrefixByChildId('seq', 'status.seq');
  setPrefixByChildId('mana', 'status.mana');
  const logTitle = document.querySelector('#log-panel h2');
  if (logTitle) logTitle.textContent = t('status.logTitle');

  // Окно правил
  applyRulesTranslations();
}

// Ступень L1: перевод окна #rules-modal (тексты — из словаря i18n; id и числа не меняются).
function applyRulesTranslations() {
  const modal = document.getElementById('rules-modal');
  if (!modal) return;
  setTextById('rules-title', 'rules.title');
  const close = document.getElementById('rules-close');
  if (close) {
    close.setAttribute('aria-label', t('rules.closeAria'));
    close.setAttribute('title', t('rules.closeTitle'));
  }
  const goal = document.getElementById('rules-goal');
  if (goal) {
    const h3 = goal.querySelector('h3');
    if (h3) h3.textContent = t('rules.goalTitle');
    const items = goal.querySelectorAll('.rules-list > li');
    for (let i = 0; i < items.length; i++) items[i].innerHTML = t('rules.goal' + (i + 1));
  }
  const town = document.getElementById('rules-town');
  if (town) {
    const h3 = town.querySelector('h3');
    if (h3) h3.textContent = t('rules.townTitle');
    const paragraphs = town.querySelectorAll('p.rules-text');
    if (paragraphs[0]) paragraphs[0].innerHTML = t('rules.townIntro');
    if (paragraphs[1]) paragraphs[1].textContent = t('rules.townOutro');
    const ths = town.querySelectorAll('thead th');
    const thKeys = [
      'rules.colUnit',
      'rules.colCost',
      'rules.colHp',
      'rules.colDamage',
      'rules.colAttack',
      'rules.colDefense',
      'rules.colSpeed',
      'rules.colRange',
    ];
    for (let i = 0; i < ths.length && i < thKeys.length; i++) ths[i].textContent = t(thKeys[i]);
    const units = [
      ['rules-unit-pikeman', 'unit.pikeman'],
      ['rules-unit-archer', 'unit.archer'],
      ['rules-unit-cavalry', 'unit.cavalry'],
      ['rules-unit-mage', 'unit.mage'],
      ['rules-unit-goblin', 'unit.goblinMonster'],
    ];
    for (const [id, key] of units) {
      const row = document.getElementById(id);
      const td = row ? row.querySelector('td') : null;
      if (td) td.textContent = t(key);
    }
  }
  const battle = document.getElementById('rules-battle');
  if (battle) {
    const h3 = battle.querySelector('h3');
    if (h3) h3.textContent = t('rules.battleTitle');
    const items = battle.querySelectorAll('.rules-list > li');
    for (let i = 0; i < items.length; i++) items[i].innerHTML = t('rules.battle' + (i + 1));
  }
  const hint = modal.querySelector('.modal-hint');
  if (hint) hint.textContent = t('rules.footHint');
  setTextById('rules-ok', 'rules.ok');
  // Ступень V1: подписи окна «Зал славы» (RU/EN) — из общего словаря.
  applyProfileTranslations();
}

// Ступень A: идентификатор сессии клиента для переподключения.
// Храним в sessionStorage: он переживает F5/рефреш и обрыв сети в той же вкладке,
// но у каждой вкладки свой — поэтому два окна одного браузера остаются двумя
// игроками (localStorage общий на origin, и второе окно «украло» бы слот p1).
// Ступень G4: ключ сессии зависит от комнаты — в лобби комната выбирается позже,
// поэтому сессия читается/создаётся функцией loadOrCreateSessionId(room).
const SESSION_STORAGE_KEY_PREFIX = 'tbs:session:';

function sessionStorageKey(room) {
  return `${SESSION_STORAGE_KEY_PREFIX}${room}`;
}

function loadOrCreateSessionId(room) {
  const target = typeof room === 'string' && room !== '' ? room : roomId;
  const fallback = `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  if (!target) return fallback;
  try {
    const key = sessionStorageKey(target);
    const existing = window.sessionStorage.getItem(key);
    if (existing) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : fallback;
    window.sessionStorage.setItem(key, generated);
    return generated;
  } catch (err) {
    // sessionStorage недоступен — сессия только на время жизни страницы.
    return fallback;
  }
}

const sessionId = loadOrCreateSessionId();
let activeSessionId = sessionId;

// Ступень V1: постоянный идентификатор профиля полководца (localStorage cm:profile-id).
// Без генератора случайных чисел: crypto.randomUUID, фолбэк — метка времени и счётчик
// (в client.js остаётся ровно один генератор — в loadOrCreateSessionId, test/i18n.test.js).
let profileIdCounter = 0;
function loadOrCreateProfileId() {
  const fallback = () =>
    `p-${Date.now().toString(36)}-${(profileIdCounter += 1).toString(36)}`;
  try {
    const store = window.localStorage;
    const existing = store.getItem(PROFILE_ID_STORAGE_KEY);
    if (typeof existing === 'string' && existing.trim() !== '') return existing.trim();
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : fallback();
    store.setItem(PROFILE_ID_STORAGE_KEY, generated);
    return generated;
  } catch (err) {
    // localStorage недоступен — профиль живёт только до перезагрузки страницы.
    return fallback();
  }
}

const profileId = loadOrCreateProfileId();

// Последние данные с сервера (только для чтения при рендере).
let myPlayerId = null;
let state = null;
let lastBattle = null;
let gameOver = false;
let gameOverIWon = false; // ступень L1: запомнить итог для перевода оверлея при смене языка
let lastActionId = null;   // actionId последнего state_update / battle_update
let spellMode = null;      // ступень D/E5: выбранное заклинание ('fireball' | 'heal') или null
let prevState = null;      // снимок предыдущего состояния — только для diff анимаций
let isAnimating = false;   // пока true, клики по canvas и кнопки игнорируются
let activeAnimation = null;
let animationSeq = 0;

// Ступень C: hover, decor-эффекты, баннеры, доступность
let hoverFx = null;            // { x, y, attack? } — клетка под курсором (UI-хинт)
let decorFx = null;            // fx-объект decor-слоя (после ack, не блокирует управление)
let decorRafId = null;
let decorToken = 0;
let bannerTimer = null;
let badgePulse = false;        // кратковременный пульс плашки хода при смене игрока
const lastUiValues = { gold: null, mines: null, turn: null, mana: null };
let lastHeroViewKey = null;     // ступень F, F1: кэш DOM панели героя (не перестраивать на каждом кадре rAF)
let lastHeroPortraitId = undefined; // ступень F/G1.2: ключ playerId:color уже нарисованного портрета
let lastOrderKey = null;        // ступень F, F2: кэш DOM очереди хода (иконки + подписи чипов)
// Ступень F, F3: клиентский туман войны. Память разведанных клеток живёт в sessionStorage
// (ключ tbs:fog:<roomId>:<playerId>), снимок для рендера — fogView (fogViewFor).
let fogExplored = null;          // Uint8Array(width*height): разведанные клетки (память)
let fogView = null;              // { width, height, cells, allVisible } | null
let fogMemoryKey = null;         // ключ памяти, для которого загружен fogExplored
let fogSaved = '';               // последняя сохранённая строка памяти (без лишних записей)
// Ступень F, F2: ambient idle-цикл боя (лёгкое «дыхание» юнитов через rAF).
// Не связан с animationLock: не поднимает isAnimating, не шлёт события на сервер.
let idleRafId = null;
let idleFrames = 0;
// H3: камера окна карты (мировые px, левый верхний угол окна 16×12 тайлов).
// cameraFree — свободный обзор после перетаскивания карты/клика по миникарте;
// сбрасывается при следующем state_update/game_start/state_sync.
let camera = { x: 0, y: 0 };
let cameraFree = false;
let mapDrag = null;
let suppressMapClick = false;
const MAP_DRAG_THRESHOLD = 6; // px в логических координатах: меньше — это клик, а не перетаскивание
let reducedMotion =
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

if (typeof window.matchMedia === 'function') {
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const onMotionPrefChange = (e) => {
    reducedMotion = e.matches;
    // Перерисовать статичный кадр и запустить/остановить idle-цикл под новую настройку.
    if (state) renderAll();
    else syncIdleLoop();
    // Ступень O1: фон лобби — статичный кадр при reduce, иначе снова запускаем цикл.
    syncLobbyParticles();
  };
  if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onMotionPrefChange);
  else if (typeof mq.addListener === 'function') mq.addListener(onMotionPrefChange);
}

// requestAnimationFrame с фолбэком на setTimeout (например, в тестовом окружении).
const hasRaf = typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function';
const hasCancelRaf = typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function';

function now() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function requestFrame(callback) {
  if (hasRaf) return window.requestAnimationFrame(callback);
  return setTimeout(() => callback(now()), 16);
}

function cancelFrame(id) {
  if (hasRaf && hasCancelRaf) {
    window.cancelAnimationFrame(id);
  } else {
    clearTimeout(id);
  }
}

// Снимок состояния для diff. Исходный state не мутируется.
function cloneSnapshot(value) {
  if (value === null || value === undefined) return value;
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

const socket = io();

// Ступень J1: kind === 'reject' — красная строка отказа, 'event' — событие партии.
function log(message, payload, kind) {
  const line = payload === undefined ? message : `${message} ${JSON.stringify(payload)}`;
  console.log(line);
  if (logEl) {
    const row = document.createElement('div');
    row.textContent = line;
    if (typeof message === 'string') {
      if (kind === 'reject' || message.indexOf('ОТКАЗ') === 0) row.className = 'log-row--reject';
      else if (
        kind === 'event' ||
        message === 'state_update' ||
        message === 'battle_update' ||
        message === 'state_sync' ||
        message === 'game_start'
      ) {
        row.className = 'log-row--event';
      }
    }
    logEl.appendChild(row);
    logEl.scrollTop = logEl.scrollHeight;
  }
}

// Ступень J1: тост в верхней части экрана с понятной причиной (исчезает через 2.5 с).
let toastTimer = null;
let toastSpec = null; // ступень L1: функция пересчёта текста тоста при смене языка
function showToast(text) {
  if (!toastEl || !text) return;
  toastEl.textContent = text;
  toastEl.hidden = false;
  toastEl.classList.add('toast--visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastTimer = null;
    toastSpec = null;
    toastEl.classList.remove('toast--visible');
    toastEl.hidden = true;
  }, TOAST_DURATION_MS);
}
function refreshToast() {
  if (!toastSpec || !toastEl || toastEl.hidden) return;
  toastEl.textContent = toastSpec();
}

// Ступень J1: как называть игрока в журнале («p1», «p2 (ИИ)»).
function turnName(playerId) {
  if (!playerId) return '—';
  return vsAiMode && playerId === 'p2' ? t('player.ai') : playerId;
}

// R1: уведомление о новом уровне героя после боя — запись в журнал и тост своему игроку.
function notifyHeroLevelUps(beforeState, afterState) {
  if (!beforeState || !afterState) return;
  for (const gained of newlyGainedHeroLevels(beforeState, afterState)) {
    log(
      t('hero.levelUpLog', { player: turnName(gained.playerId), level: gained.to }),
      undefined,
      'event'
    );
    if (gained.playerId === myPlayerId) {
      toastSpec = () => t('hero.levelUpToast', { level: gained.to });
      showToast(t('hero.levelUpToast', { level: gained.to }));
    }
  }
}

// ---------------------------------------------------------------------------
// Анимации: движок завершения и отправки animation_complete
// ---------------------------------------------------------------------------

// Отменить текущую анимацию без отправки animation_complete (например, при game_start/game_over).
function cancelActiveAnimation() {
  const anim = activeAnimation;
  activeAnimation = null;
  isAnimating = false;
  spellMode = null;
  // Ступень C: гасим decor-эффекты и hover (после отмены/смены состояния они не актуальны)
  stopDecorFx();
  clearHover();
  stopIdleLoop();
  if (!anim) return;
  anim.done = true;
  if (anim.rafId !== null) {
    cancelFrame(anim.rafId);
    anim.rafId = null;
  }
  if (anim.timerId !== null) {
    clearTimeout(anim.timerId);
    anim.timerId = null;
  }
}

// Начать новую анимацию (предыдущая, если была, отменяется).
function beginAnimation() {
  cancelActiveAnimation();
  isAnimating = true;
  const anim = {
    token: ++animationSeq,
    done: false,
    rafId: null,
    timerId: null,
  };
  activeAnimation = anim;
  return anim;
}

// Завершение анимации: финальный кадр без fx, кнопки снова активны, затем animation_complete.
function finishAnimation(anim, actionId) {
  if (!anim || anim.done) return;
  anim.done = true;
  if (anim.rafId !== null) {
    cancelFrame(anim.rafId);
    anim.rafId = null;
  }
  if (anim.timerId !== null) {
    clearTimeout(anim.timerId);
    anim.timerId = null;
  }
  if (activeAnimation === anim) activeAnimation = null;
  isAnimating = false;

  renderAll();
  // Ступень N2: зритель не подтверждает анимации — сервер его и не ждёт
  // (в animationLock.waitingFor только живые игроки), поэтому ack ему не нужен.
  if (!isSpectator) socket.emit('animation_complete', { roomId, actionId });

  // Ступень C: отложенные (decor) эффекты запускаются после ack — они не влияют
  // на animationLock и не блокируют управление.
  if (typeof anim.onFinish === 'function') {
    const onFinish = anim.onFinish;
    anim.onFinish = null;
    try {
      onFinish();
    } catch (err) {
      console.error('onFinish failed', err);
    }
  }
}

// Быстрое завершение без кадров: end_turn / build / recruit / wait / фолбэк.
function runTimedAnimation(anim, durationMs, actionId) {
  anim.timerId = setTimeout(() => finishAnimation(anim, actionId), durationMs);
}

// Покадровая анимация: drawFrame(elapsedMs, progress 0..1).
// rAF + страховочный таймер: даже если кадры «зависли», ack уйдёт не позже 2800 мс.
function runFrameAnimation(anim, durationMs, drawFrame, actionId) {
  const duration = Math.max(1, durationMs);
  const startedAt = now();

  const tick = () => {
    if (anim.done) return;
    const elapsed = now() - startedAt;
    const progress = Math.min(1, elapsed / duration);
    drawFrame(elapsed, progress);

    if (progress >= 1) {
      anim.rafId = null;
      finishAnimation(anim, actionId);
      return;
    }
    anim.rafId = requestFrame(tick);
  };

  const safetyMs = Math.min(duration + 250, ANIMATION_HARD_LIMIT_MS);
  anim.timerId = setTimeout(() => {
    if (anim.done) return;
    finishAnimation(anim, actionId);
  }, safetyMs);

  tick();
}

function easeOutCubic(t) {
  const u = 1 - Math.min(1, Math.max(0, t));
  return 1 - u * u * u;
}

function easeOutQuad(t) {
  const u = 1 - Math.min(1, Math.max(0, t));
  return 1 - u * u;
}

// manhattan() переехал в battle_plan.js (ступень E: чистый модуль для тестов).

// ---------------------------------------------------------------------------
// Карта: путь героя по тайлам (BFS, лес и чужой герой непроходимы)
// ---------------------------------------------------------------------------

function buildHeroPath(map, from, to, blocked) {
  const directFallback = () => ({
    points: [{ x: from.x, y: from.y }, { x: to.x, y: to.y }],
    edges: Math.max(1, manhattan(from, to)),
  });

  if (from.x === to.x && from.y === to.y) {
    return { points: [{ x: from.x, y: from.y }], edges: 0 };
  }
  if (!map || !Array.isArray(map.tiles) || !map.width || !map.height) return directFallback();

  const goalKey = `${to.x},${to.y}`;
  const walkable = (x, y) => {
    if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
    const key = `${x},${y}`;
    if (blocked && blocked.has(key) && key !== goalKey) return false;
    const tile = map.tiles[y * map.width + x];
    return Boolean(tile) && tile.terrain !== 'forest';
  };
  if (!walkable(to.x, to.y)) return directFallback();

  const startKey = `${from.x},${from.y}`;
  const prev = new Map();
  const seen = new Set([startKey]);
  const queue = [{ x: from.x, y: from.y }];
  const dirs = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  let head = 0;
  let found = false;

  while (head < queue.length) {
    const cur = queue[head++];
    if (cur.x === to.x && cur.y === to.y) {
      found = true;
      break;
    }
    for (const [dx, dy] of dirs) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      const key = `${nx},${ny}`;
      if (seen.has(key) || !walkable(nx, ny)) continue;
      seen.add(key);
      prev.set(key, cur);
      queue.push({ x: nx, y: ny });
    }
  }
  if (!found) return directFallback();

  const reversed = [];
  let cur = { x: to.x, y: to.y };
  while (!(cur.x === from.x && cur.y === from.y)) {
    reversed.push(cur);
    cur = prev.get(`${cur.x},${cur.y}`);
    if (!cur) return directFallback();
  }
  reversed.reverse();
  const points = [{ x: from.x, y: from.y }, ...reversed];
  return { points, edges: points.length - 1 };
}

// Точка на ломаной пути для прогресса t (0..1) по длине пути.
function pointAlongPath(points, t) {
  if (!points || points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return { x: points[0].x, y: points[0].y };

  const lengths = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const len = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
    lengths.push(len);
    total += len;
  }
  if (total <= 0) return { x: points[points.length - 1].x, y: points[points.length - 1].y };

  const clamped = Math.min(1, Math.max(0, t));
  let remaining = clamped * total;
  for (let i = 0; i < lengths.length; i++) {
    const len = lengths[i];
    if (remaining <= len || i === lengths.length - 1) {
      const local = len > 0 ? Math.min(1, remaining / len) : 1;
      const a = points[i];
      const b = points[i + 1];
      return { x: a.x + (b.x - a.x) * local, y: a.y + (b.y - a.y) * local };
    }
    remaining -= len;
  }
  const last = points[points.length - 1];
  return { x: last.x, y: last.y };
}

// Кто из героев сдвинулся между prevState и state (только фаза с видимой картой).
function collectHeroMoves(oldState, newState) {
  const moves = [];
  if (!oldState || !newState || !Array.isArray(newState.players)) return moves;
  if (newState.phase === 'battle') return moves; // карта скрыта, старт боя не анимируем

  for (const player of newState.players) {
    const oldPlayer = Array.isArray(oldState.players)
      ? oldState.players.find((p) => p.id === player.id)
      : null;
    if (!oldPlayer || !oldPlayer.hero || !player.hero) continue;
    const from = oldPlayer.hero.pos;
    const to = player.hero.pos;
    if (!from || !to || (from.x === to.x && from.y === to.y)) continue;

    const blocked = new Set();
    const other = newState.players.find((p) => p.id !== player.id);
    if (other && other.hero && other.hero.pos) {
      blocked.add(`${other.hero.pos.x},${other.hero.pos.y}`);
    }
    const path = buildHeroPath(newState.map, from, to, blocked);
    moves.push({
      playerId: player.id,
      from: { x: from.x, y: from.y },
      to: { x: to.x, y: to.y },
      points: path.points,
      edges: path.edges,
    });
  }
  return moves;
}

// ---------------------------------------------------------------------------
// Бой: diff предыдущего и нового BattleState — в battle_plan.js (ступень E)
// (diffBattle, findAttacker, directionTo, planBattleTransition, длительности)
// ---------------------------------------------------------------------------

// Выпад: 0..1 за 50 мс вперёд, затем 1..0 за 100 мс назад, затем 0.
function lungeAmount(elapsed) {
  if (elapsed < ATTACK_LUNGE_FORWARD_MS) {
    return elapsed / ATTACK_LUNGE_FORWARD_MS;
  }
  if (elapsed < ATTACK_LUNGE_FORWARD_MS + ATTACK_LUNGE_BACK_MS) {
    return 1 - (elapsed - ATTACK_LUNGE_FORWARD_MS) / ATTACK_LUNGE_BACK_MS;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Запуск анимаций для state_update / battle_update
// ---------------------------------------------------------------------------

function animateStateUpdate(anim, oldState, payload) {
  const moves = collectHeroMoves(oldState, state);
  const lastType = payload.lastAction && payload.lastAction.type;

  // Ступень C: звук старта боя (adventure -> battle)
  const battleStarted = state.phase === 'battle' && (!oldState || oldState.phase !== 'battle');
  if (battleStarted) playSfx('battle_start');

  // Ступень C: победа в бою (battle -> adventure, finishBattle attacker_wins)
  const battleWon = Boolean(oldState && oldState.phase === 'battle' && state.phase === 'adventure');
  if (battleWon) {
    // Ступень D: победитель — атакующий из завершившегося боя (в нейтральном бою это игрок)
    const winnerId = oldState && oldState.battle ? oldState.battle.attackerId : state.currentPlayerId;
    if (winnerId === myPlayerId) {

      playSfx('win');
      showBanner(t('banner.win'), 'win');
    } else {
      showBanner(t('banner.opponentWin'), 'win');
    }
  }

  // move_hero (или герой встаёт на тайл монстра после победы): плавный проезд по тайлам.
  if (moves.length > 0) {
    const durations = moves.map((m) => Math.min(MOVE_ANIM_MAX_MS, Math.max(1, m.edges) * MOVE_ANIM_MS_PER_TILE));
    const duration = Math.max(1, ...durations);

    // Пыль из-под ног — детерминированные частицы вдоль пути (по очагу на тайл)
    let dust = [];
    if (!reducedMotion) {
      for (const move of moves) {
        const pts = move.points || [];
        for (let i = 1; i < pts.length; i++) {
          const p = pts[i];
          dust = dust.concat(
            createBurst({
              x: (p.x + 0.5) * TILE_SIZE,
              y: (p.y + 0.72) * TILE_SIZE,
              count: 4,
              seed: hashString(`dust:${payload.actionId}:${move.playerId}:${i}`),
              spread: 4,
              speedMin: 0.008,
              speedMax: 0.028,
              angleMin: Math.PI * 1.1,
              angleMax: Math.PI * 1.9,
              gravity: 0.00004,
              durMin: 220,
              durMax: 420,
              sizeMin: 1.5,
              sizeMax: 3,
              colors: ['rgba(214, 199, 160, 0.85)', 'rgba(190, 175, 140, 0.8)', 'rgba(160, 148, 118, 0.75)'],
              delayMax: duration * 0.6,
            })
          );
        }
      }
    }

    // Шаги: по звуку на тайл (не более 6)
    const maxSteps = Math.min(6, Math.max(1, ...moves.map((m) => m.edges)));
    for (let i = 0; i < maxSteps; i++) playSfxDeferred('step', i * MOVE_ANIM_MS_PER_TILE);

    // Захват шахты этим действием — искры флага и «coin» после прибытия (decor)
    const capturedMine = findCapturedMine(oldState, state);
    if (capturedMine) {
      playSfxDeferred('coin', duration);
      anim.onFinish = () => {
        runDecorFx(760, (elapsed) => ({
          particles: evaluateBurst(
            createBurst({
              x: (capturedMine.x + 0.5) * TILE_SIZE,
              y: (capturedMine.y + 0.5) * TILE_SIZE,
              count: 10,
              seed: hashString(`mine:${payload.actionId}:${capturedMine.x}:${capturedMine.y}`),
              spread: 6,
              speedMin: 0.02,
              speedMax: 0.06,
              gravity: 0.00012,
              durMin: 420,
              durMax: 760,
              sizeMin: 1.5,
              sizeMax: 3.2,
              colors: ['#ffd866', '#fff3b0', '#e0b343'],
              shape: 'spark',
            }),
            elapsed
          ),
        }));
      };
    }

    runFrameAnimation(anim, duration, (elapsed) => {
      const heroPos = {};
      for (let i = 0; i < moves.length; i++) {
        const move = moves[i];
        const progress = easeOutCubic(Math.min(1, elapsed / durations[i]));
        heroPos[move.playerId] = pointAlongPath(move.points, progress);
      }
      const fx = { heroPos, disableHighlight: true };
      if (dust.length > 0) fx.particles = evaluateBurst(dust, elapsed);
      renderAll(fx);
    }, payload.actionId);
    return;
  }

  renderAll();

  // end_turn / build_barracks / recruit_pikeman — без анимации, быстрый ack (+ звук/декор).
  if (QUICK_ACTIONS.has(lastType)) {
    scheduleQuickEffects(anim, oldState, payload);
    runTimedAnimation(anim, QUICK_ANIM_MS, payload.actionId);
    return;
  }

  // Фолбэк: diff не распознан (например, старт боя или move_hero на тот же тайл).
  runTimedAnimation(anim, FALLBACK_ANIM_MS, payload.actionId);
}

// Общая анимация перехода боя: prevBattle → nextBattle по payload.actions.
// options.finalBlow — финальный удар (ступень E): без баннера раунда, onDone после ack.
function runBattleTransition(anim, prevBattle, nextBattle, payload, options = {}) {
  const { finalBlow = false, onDone = null } = options;
  if (finalBlow && typeof onDone === 'function') anim.onFinish = onDone;

  // Фолбэк: нет предыдущего/нового боя (diff не вычислить) — 200 мс.
  if (!prevBattle || !nextBattle) {
    renderAll();
    runTimedAnimation(anim, FALLBACK_ANIM_MS, payload.actionId);
    return;
  }

  // Ступень D/E/E5: план анимации — кто и чем ударил (выпад/выстрел/заклинание),
  // кто кого лечил (heal) и снаряды.
  const plan = planBattleTransition(prevBattle, nextBattle, payload.actions);
  const {
    diff,
    hitMeta,
    projectiles,
    procs,
    hasHits,
    hasMoves,
    hasHeals,
    hasHastes,
    hasRangedFx,
    hasProcs,
  } = plan;
  const roundChanged = Boolean(prevBattle.round !== nextBattle.round);

  // wait без изменений в BattleState (в т.ч. лечение на полный стек) — быстрый ack 150 мс.
  // M1/M3: событие Удачи/Боевого духа или ускорения без прочих изменений тоже требует анимации.
  if (!hasHits && !hasMoves && !hasHeals && !hasHastes && !hasProcs) {
    renderAll();
    if (roundChanged && !finalBlow) anim.onFinish = () => runRoundBanner(nextBattle.round);
    runTimedAnimation(anim, QUICK_ANIM_MS, payload.actionId);
    return;
  }

  // Ступень C/D/E5: звуки боя (выстрел/каст/удар/смерть/лечение/шаги)
  if (hasHits) {
    for (const hit of diff.hits) {
      const meta = hitMeta.get(hit.targetId);
      if (meta && (meta.kind === 'spell' || meta.kind === 'lightning')) {
        playSfx('spell');
        playSfxDeferred('hit', 140);
      } else if (meta && meta.kind === 'ranged') {
        playSfx('shoot');
        playSfxDeferred('hit', 110);
      } else {
        playSfx('hit');
      }
      if (hit.gone) playSfx('death');
    }
  } else if (hasMoves) {
    for (let i = 0; i < diff.moves.length; i++) playSfx('step');
  }
  if (hasHeals || hasHastes) playSfx('heal');

  // Ступень C: частицы — искры/облачко у цели, пыль от перемещения (детерминированно)
  let sparkBursts = [];
  let dust = [];
  if (!reducedMotion) {
    for (const hit of diff.hits) {
      const hx = (hit.pos.x + 0.5) * BATTLE_CELL_SIZE;
      const hy = (hit.pos.y + 0.5) * BATTLE_CELL_SIZE;
      const hitKind = hitMeta.get(hit.targetId);
      const isLightning = Boolean(hitKind && hitKind.kind === 'lightning');
      sparkBursts = sparkBursts.concat(
        createBurst({
          x: hx,
          y: hy,
          count: hit.gone ? 14 : 8,
          seed: hashString(`spark:${payload.actionId}:${hit.targetId}`),
          spread: 5,
          speedMin: 0.03,
          speedMax: hit.gone ? 0.11 : 0.08,
          gravity: 0.0002,
          durMin: 160,
          durMax: 420,
          sizeMin: 1.5,
          sizeMax: 3.2,
          colors: isLightning
            ? ['#9fd8ff', '#4fa8ff', '#e8f6ff']
            : ['#ffd866', '#ff8a70', '#fff3b0'],
          shape: 'spark',
        })
      );
      if (hit.gone) {
        sparkBursts = sparkBursts.concat(
          createBurst({
            x: hx,
            y: hy,
            count: 8,
            seed: hashString(`puff:${payload.actionId}:${hit.targetId}`),
            spread: 8,
            speedMin: 0.004,
            speedMax: 0.016,
            gravity: -0.00001,
            durMin: 360,
            durMax: 620,
            sizeMin: 3,
            sizeMax: 6,
            colors: ['rgba(190, 180, 160, 0.75)', 'rgba(150, 142, 126, 0.7)', 'rgba(120, 114, 100, 0.65)'],
          })
        );
      }
    }
    // Ступень E5: лечение — зелёные искры, поднимающиеся вверх от своего стека
    for (const heal of diff.heals) {
      sparkBursts = sparkBursts.concat(
        createBurst({
          x: (heal.pos.x + 0.5) * BATTLE_CELL_SIZE,
          y: (heal.pos.y + 0.5) * BATTLE_CELL_SIZE,
          count: 10,
          seed: hashString(`heal:${payload.actionId}:${heal.unitId}`),
          spread: 6,
          speedMin: 0.006,
          speedMax: 0.022,
          angleMin: Math.PI * 1.05,
          angleMax: Math.PI * 1.95,
          gravity: -0.00002,
          durMin: 260,
          durMax: 440,
          sizeMin: 1.5,
          sizeMax: 3.2,
          colors: ['#8ef08a', '#d8ffd0', '#5fd97a'],
          shape: 'spark',
        })
      );
    }
    // M3: ускорение — золотые искры, поднимающиеся вверх от союзного стека
    for (const haste of diff.hastes || []) {
      sparkBursts = sparkBursts.concat(
        createBurst({
          x: (haste.pos.x + 0.5) * BATTLE_CELL_SIZE,
          y: (haste.pos.y + 0.5) * BATTLE_CELL_SIZE,
          count: 12,
          seed: hashString(`haste:${payload.actionId}:${haste.unitId}`),
          spread: 6,
          speedMin: 0.006,
          speedMax: 0.024,
          angleMin: Math.PI * 1.05,
          angleMax: Math.PI * 1.95,
          gravity: -0.00002,
          durMin: 260,
          durMax: 440,
          sizeMin: 1.5,
          sizeMax: 3.4,
          colors: ['#ffe08a', '#fff3c4', '#ffc857'],
          shape: 'spark',
        })
      );
    }
    for (const move of diff.moves) {
      dust = dust.concat(
        createBurst({
          x: (move.from.x + 0.5) * BATTLE_CELL_SIZE,
          y: (move.from.y + 0.72) * BATTLE_CELL_SIZE,
          count: 4,
          seed: hashString(`bdust:${payload.actionId}:${move.unitId}`),
          spread: 6,
          speedMin: 0.006,
          speedMax: 0.02,
          angleMin: Math.PI * 1.1,
          angleMax: Math.PI * 1.9,
          gravity: 0.00003,
          durMin: 220,
          durMax: 420,
          sizeMin: 1.5,
          sizeMax: 3,
          colors: ['rgba(214, 199, 160, 0.8)', 'rgba(180, 168, 140, 0.75)'],
        })
      );
    }
  }

  // Атака: выпад 50 + 100 мс и «-Δcount» 300 мс; выстрел/каст — дольше (летит снаряд);
  // перемещение: 200 мс. Всё + запас < 3000 мс серверного таймаута; финальный удар ≤ 400 мс.
  const duration = battleTransitionDurationMs(plan);

  runFrameAnimation(anim, duration, (elapsed) => {
    const fx = { hideHints: true };
    const floatProgress = Math.min(1, elapsed / duration);

    if (hasMoves) {
      const progress = easeOutCubic(Math.min(1, elapsed / BATTLE_MOVE_ANIM_MS));
      fx.unitPos = {};
      for (const move of diff.moves) {
        fx.unitPos[move.unitId] = {
          x: move.from.x + (move.to.x - move.from.x) * progress,
          y: move.from.y + (move.to.y - move.from.y) * progress,
        };
      }
    }

    const offsets = {};
    const floaters = [];
    const flashes = [];

    if (hasHits) {
      const rangedProgress = Math.min(1, elapsed / (duration * 0.55));

      for (const hit of diff.hits) {
        const meta = hitMeta.get(hit.targetId);
        const isMelee = !meta || meta.kind === 'melee';
        // Ступень G2: ответный удар играется второй половиной перехода — выпад и «-Δ»
        // сдвинуты на duration / 2, чтобы не сливаться с ударом инициатора.
        const isRetaliation = hit.retaliation === true;
        const localElapsed = isRetaliation ? Math.max(0, elapsed - duration * 0.5) : elapsed;
        const lunge = lungeAmount(localElapsed);
        if (isMelee && hit.attackerId && hit.dir) {
          offsets[hit.attackerId] = {
            dx: hit.dir.x * ATTACK_LUNGE_PX * lunge,
            dy: hit.dir.y * ATTACK_LUNGE_PX * lunge,
          };
        }
        // Урон всплывает после попадания снаряда (первую половину анимации он летит)
        const fp = isRetaliation
          ? Math.min(1, Math.max(0, (elapsed - duration * 0.5) / (duration * 0.5)))
          : isMelee
            ? floatProgress
            : Math.min(1, Math.max(0, (elapsed - duration * 0.4) / (duration * 0.6)));
        floaters.push({
          x: (hit.pos.x + 0.5) * BATTLE_CELL_SIZE,
          y: (hit.pos.y + 0.5) * BATTLE_CELL_SIZE - 16 - 24 * easeOutQuad(fp),
          text: `-${hit.delta}`,
          alpha: fp < 0.55 ? 1 : Math.max(0, 1 - (fp - 0.55) / 0.45),
          color: hit.gone ? '#ffd866' : undefined,
          size: hit.gone ? 22 : 20,
        });
      }

      if (projectiles.length > 0) {
        fx.projectiles = projectiles.map((p) => ({
          fromX: p.fromX,
          fromY: p.fromY,
          toX: p.toX,
          toY: p.toY,
          kind: p.kind,
          progress: rangedProgress,
        }));
      }

      // Ступень C: тряска поля при попадании
      if (!reducedMotion) fx.viewOffset = shakeOffset(elapsed, 140, 5);
    }

    // Ступень E5: «+Δ» над вылеченным стеком (зелёным, без выпада и тряски)
    for (const heal of diff.heals) {
      const fp = floatProgress;
      floaters.push({
        x: (heal.pos.x + 0.5) * BATTLE_CELL_SIZE,
        y: (heal.pos.y + 0.5) * BATTLE_CELL_SIZE - 16 - 24 * easeOutQuad(fp),
        text: `+${heal.delta}`,
        alpha: fp < 0.55 ? 1 : Math.max(0, 1 - (fp - 0.55) / 0.45),
        color: '#8ef08a',
        size: 20,
      });
    }

    // M3: «Ускорение!» над союзным стеком + золотое кольцо/вспышка
    for (let i = 0; i < (diff.hastes || []).length; i++) {
      const haste = diff.hastes[i];
      const fp = floatProgress;
      const cx = (haste.pos.x + 0.5) * BATTLE_CELL_SIZE;
      const cy = (haste.pos.y + 0.5) * BATTLE_CELL_SIZE;
      const ringT = Math.min(1, elapsed / (duration * 0.7));
      if (ringT < 1) {
        flashes.push({
          kind: 'haste',
          x: cx,
          y: cy,
          radius: 14 + 22 * ringT,
          alpha: (1 - ringT) * 0.9,
        });
      }
      floaters.push({
        x: cx,
        y: cy - 16 - 24 * easeOutQuad(fp) - i * 16,
        text: t('battle.haste'),
        alpha: fp < 0.6 ? 1 : Math.max(0, 1 - (fp - 0.6) / 0.4),
        color: '#ffd866',
        size: 18,
      });
    }

    // M1: «Удача! ×1.5» / «Боевой дух!» над отрядом + золотая вспышка Удачи.
    for (let i = 0; i < procs.length; i++) {
      const proc = procs[i];
      const isLuck = proc.kind === 'luck';
      const fp = Math.min(1, Math.max(0, elapsed / duration));
      const cx = (proc.pos.x + 0.5) * BATTLE_CELL_SIZE;
      const cy = (proc.pos.y + 0.5) * BATTLE_CELL_SIZE;
      if (isLuck) {
        const flashT = Math.min(1, elapsed / (duration * 0.55));
        if (flashT < 1) {
          flashes.push({
            x: cx,
            y: cy,
            radius: 18 + 16 * flashT,
            alpha: (1 - flashT) * 0.85,
          });
        }
      }
      floaters.push({
        x: cx,
        y: cy - 26 - 22 * easeOutQuad(fp) - i * 16,
        text: t(isLuck ? 'battle.luck' : 'battle.morale'),
        alpha: fp < 0.68 ? 1 : Math.max(0, 1 - (fp - 0.68) / 0.32),
        color: isLuck ? '#ffd866' : '#fff3b0',
        size: 18,
      });
    }

    if (hasHits || hasHeals || hasHastes || hasProcs) {
      fx.offsets = offsets;
      fx.floaters = floaters;
    }
    if (flashes.length > 0) fx.flashes = flashes;

    const parts = [];
    if (sparkBursts.length > 0) parts.push(...evaluateBurst(sparkBursts, elapsed));
    if (dust.length > 0) parts.push(...evaluateBurst(dust, elapsed));
    if (parts.length > 0) fx.particles = parts;

    renderAll(fx);
  }, payload.actionId);

  // Ступень C: баннер раунда и звук — после ack (decor); в финальном ударе — onDone
  if (roundChanged && !finalBlow) {
    anim.onFinish = () => runRoundBanner(nextBattle.round);
  }
}

// battle_update: анимация перехода к state.battle.
function animateBattleUpdate(anim, prevBattle, payload) {
  const nextBattle = state ? state.battle : null;
  runBattleTransition(anim, prevBattle, nextBattle, payload);
}

// Ступень E (E3): финальный удар боя. Сервер кладёт в state_update/game_over опциональное
// поле finalBattle { actions, battle, ended }, где battle — снимок боя сразу после
// завершающего действия (в финальном state боя уже нет). Играем последний удар/каст/смерть
// по diff(prevBattle → finalBattle.battle) в окне боя; ack (animation_complete) уходит из
// finishAnimation, т.е. в пределах FINAL_BLOW_BUDGET_MS (≤ 400 мс). Затем onDone():
// карта + баннер победы (победа над нейтралом) или оверлей game_over (PvP/поражение).
function playFinalBlow(prevBattle, finalBattle, actionId, onDone) {
  if (!prevBattle || !finalBattle || !finalBattle.battle) return false;
  const anim = beginAnimation();
  runBattleTransition(
    anim,
    prevBattle,
    finalBattle.battle,
    {
      actionId,
      actions: Array.isArray(finalBattle.actions) ? finalBattle.actions : [],
    },
    { finalBlow: true, onDone }
  );
  return true;
}

// ---------------------------------------------------------------------------
// Ступень C: звук, decor-эффекты, баннеры, hover, reduced-motion
// ---------------------------------------------------------------------------

function playSfxDeferred(name, delayMs) {
  setTimeout(() => playSfx(name), Math.max(0, delayMs));
}

// decor-эффекты: рисуются после animation_complete, не поднимают isAnimating и не
// продлевают animationLock. sample(elapsedMs, progress) возвращает fx для renderAll.
function stopDecorFx() {
  decorToken += 1;
  if (decorRafId !== null) {
    cancelFrame(decorRafId);
    decorRafId = null;
  }
  decorFx = null;
}

function runDecorFx(durationMs, sample) {
  stopDecorFx();
  if (reducedMotion) return;
  const token = decorToken;
  const duration = Math.max(1, durationMs);
  const startedAt = now();

  const tick = () => {
    if (token !== decorToken) return;
    const elapsed = now() - startedAt;
    const progress = Math.min(1, elapsed / duration);
    decorFx = sample(elapsed, progress);
    if (state) renderAll();
    if (progress >= 1) {
      decorFx = null;
      decorRafId = null;
      // decor-слой закончился — возвращаем ambient idle-цикл (если мы в бою).
      syncIdleLoop();
      return;
    }
    decorRafId = requestFrame(tick);
  };

  decorFx = sample(0, 0);
  tick();
}

// ---------------------------------------------------------------------------
// Ступень F, F2: ambient idle-цикл боя (детерминированная idle-поза юнитов).
// Кадры рисует только renderBattle с timeMs = now(); панели и DOM не трогаются.
// Цикл активен лишь в бою, без gate-анимаций/decor-эффектов, при включённом
// движении и видимой вкладке; при reducedMotion рисуется статичный кадр (timeMs = 0).
// ---------------------------------------------------------------------------

function idleAllowed() {
  return Boolean(
    state &&
      state.phase === 'battle' &&
      state.battle &&
      !gameOver &&
      !isAnimating &&
      !decorFx &&
      !reducedMotion &&
      typeof document !== 'undefined' &&
      !document.hidden
  );
}

function stopIdleLoop() {
  if (idleRafId !== null) {
    cancelFrame(idleRafId);
    idleRafId = null;
  }
}

// Один кадр idle: перерисовываем только боевой canvas (без renderAll и без DOM).
function renderIdleFrame() {
  if (!state || state.phase !== 'battle' || !state.battle || !battleCanvas) return;
  const outFx = collectFx(null);
  renderBattle(battleCanvas, state.battle, myPlayerId, outFx || undefined);
}

function idleTick() {
  idleRafId = null;
  if (!idleAllowed()) return;
  // Следующий кадр планируем заранее, чтобы цикл не зависел от стоимости рендера.
  idleRafId = requestFrame(idleTick);
  idleFrames += 1;
  renderIdleFrame();
}

// Запуск/остановка idle-цикла по текущему состоянию (вызывается из renderAll,
// cancelActiveAnimation, смены reduced-motion, visibilitychange и конца decor-слоя).
function syncIdleLoop() {
  if (idleAllowed()) {
    if (idleRafId === null) idleRafId = requestFrame(idleTick);
  } else {
    stopIdleLoop();
  }
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopIdleLoop();
      return;
    }
    if (isAnimating) {
      // Кадры анимации сами перерисуют canvas; syncIdleLoop сработает в finishAnimation.
      return;
    }
    if (state) renderAll();
    else syncIdleLoop();
  });
}

// ---------------------------------------------------------------------------
// Ступень O1: интерактивный фон стартового лобби — магические частицы (Canvas 2D).
// Цикл живёт только пока открыто лобби, вкладка видима и движение не отключено;
// при входе в партию/режим наблюдателя (setLobbyOpen(false)) rAF отменяется,
// а при prefers-reduced-motion рисуется один статичный кадр.
// ---------------------------------------------------------------------------

let lobbyParticleField = null;   // поле частиц (lobby_particles.js)
let lobbyParticleRafId = null;   // id rAF-цикла (null — цикл остановлен)
let lobbyParticleLastMs = 0;     // метка прошлого кадра, мс
let lobbyParticleFrames = 0;     // счётчик отрисованных кадров (tbsDebug)
let lobbyPointer = null;         // курсор в логических px канвы (pointermove)

// Ступень O2: плотность частиц фона — 'low' (220) | 'medium' (450) | 'high' (750).
// Выбор хранится в localStorage под ключом cm:particles (как Particle Love).
function readParticleQualityPref() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return normalizeParticleQuality(window.localStorage.getItem(PARTICLE_QUALITY_STORAGE_KEY));
    }
  } catch (err) {
    /* localStorage может быть запрещён (приватный режим/политики) */
  }
  return DEFAULT_PARTICLE_QUALITY;
}

function saveParticleQualityPref(quality) {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(PARTICLE_QUALITY_STORAGE_KEY, quality);
    }
  } catch (err) {
    /* ignore */
  }
}

let lobbyParticleQuality = readParticleQualityPref();

// Ступень V2: тема частиц «Драконье пламя» (открывается достижением veteran_slayer).
// Желание игрока хранится в localStorage cm:particle-theme, но применяется только
// если тема открыта: без достижения поле остаётся в исходной палитре «Магические искры».
function readParticleThemePref() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return normalizeParticleTheme(window.localStorage.getItem(PARTICLE_THEME_STORAGE_KEY));
    }
  } catch (err) {
    /* localStorage может быть запрещён (приватный режим/политики) */
  }
  return DEFAULT_PARTICLE_THEME;
}

function saveParticleThemePref(theme) {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(PARTICLE_THEME_STORAGE_KEY, normalizeParticleTheme(theme));
    }
  } catch (err) {
    /* ignore */
  }
}

let lobbyParticleThemePref = readParticleThemePref();
let lobbyParticleTheme = isParticleThemeUnlocked(lobbyParticleThemePref, myProfile)
  ? lobbyParticleThemePref
  : DEFAULT_PARTICLE_THEME;

// Логический размер фоновой канвы = размер окна (CSS: position: fixed; inset: 0).
function lobbyParticleSize() {
  const win = typeof window !== 'undefined' ? window : null;
  const width = Math.max(1, Math.round((win && win.innerWidth) || 1));
  const height = Math.max(1, Math.round((win && win.innerHeight) || 1));
  return { width, height };
}

// Буфер канвы под devicePixelRatio (canvas_scale.js) + поле частиц под новый размер.
function syncLobbyParticleCanvas() {
  if (!lobbyBgCanvas) return null;
  const size = lobbyParticleSize();
  syncCanvasBuffer(lobbyBgCanvas, size.width, size.height, readDevicePixelRatio(window), size.width);
  if (!lobbyParticleField) {
    lobbyParticleField = createParticleField({ width: size.width, height: size.height, count: particleCountForQuality(lobbyParticleQuality) });
    // Ступень V2: поле собирается сразу в текущей теме частиц.
    applyParticleTheme(lobbyParticleField, lobbyParticleTheme);
  } else if (lobbyParticleField.width !== size.width || lobbyParticleField.height !== size.height) {
    resizeParticleField(lobbyParticleField, size.width, size.height);
  }
  return lobbyParticleField;
}

// Один кадр: очистка + аддитивное свечение частиц (масштаб DPR — через setTransform).
function renderLobbyParticleFrame() {
  if (!lobbyBgCanvas || !lobbyParticleField) return;
  const ctx = lobbyBgCanvas.getContext('2d');
  if (!ctx) return;
  const logical = logicalSizeOf(lobbyBgCanvas, lobbyParticleField.width, lobbyParticleField.height);
  const scale = canvasScaleOf(lobbyBgCanvas, logical.width);
  applyCanvasScale(ctx, scale);
  // Ступень O2: курсор передаётся в отрисовку — от него тянутся нити к частицам рядом.
  drawParticles(ctx, lobbyParticleField, lobbyPointer);
  lobbyParticleFrames += 1;
}

// Цикл частиц разрешён только в открытом лобби, на видимой вкладке и без reduce-motion.
function lobbyParticlesAllowed() {
  return Boolean(
    lobbyOpen &&
      lobbyBgCanvas &&
      !reducedMotion &&
      typeof document !== 'undefined' &&
      !document.hidden
  );
}

// Полная остановка цикла: rAF отменяется, новых кадров не будет.
function stopLobbyParticleLoop() {
  if (lobbyParticleRafId !== null) {
    cancelFrame(lobbyParticleRafId);
    lobbyParticleRafId = null;
  }
  lobbyParticleLastMs = 0;
}

// Кадр цикла: шаг частиц по реальному dt (зажат в MAX_STEP_MS) + отрисовка.
function lobbyParticleTick(timestamp) {
  lobbyParticleRafId = null;
  if (!lobbyParticlesAllowed()) return;
  const stamp = Number.isFinite(timestamp) ? timestamp : now();
  const dt = lobbyParticleLastMs > 0 ? stamp - lobbyParticleLastMs : 0;
  lobbyParticleLastMs = stamp;
  // Следующий кадр планируем заранее, чтобы цикл не зависел от стоимости рендера.
  lobbyParticleRafId = requestFrame(lobbyParticleTick);
  if (lobbyParticleField) stepParticles(lobbyParticleField, dt, lobbyPointer);
  renderLobbyParticleFrame();
}

// Запуск/остановка цикла по состоянию лобби (вызывается из setLobbyOpen,
// visibilitychange, смены reduced-motion и resize).
function syncLobbyParticles() {
  if (!lobbyBgCanvas) return;
  if (!lobbyOpen) {
    // Лобби закрыто (партия или режим наблюдателя): цикл полностью остановлен.
    stopLobbyParticleLoop();
    return;
  }
  syncLobbyParticleCanvas();
  if (!lobbyParticlesAllowed()) {
    // prefers-reduced-motion или скрытая вкладка — только статичный кадр.
    stopLobbyParticleLoop();
    renderLobbyParticleFrame();
    return;
  }
  if (lobbyParticleRafId === null) {
    lobbyParticleLastMs = 0;
    lobbyParticleRafId = requestFrame(lobbyParticleTick);
  }
}

// Ступень O2: пересборка поля под выбранную плотность (Мало / Средне / Много).
// Seed тот же, а пресеты — префиксы одной последовательности mulberry32, поэтому уже
// видимые звёзды остаются на местах; время мерцания и активные волны сохраняются.
function applyLobbyParticleQuality(quality) {
  const next = normalizeParticleQuality(quality);
  const changed = next !== lobbyParticleQuality;
  lobbyParticleQuality = next;
  saveParticleQualityPref(next);
  updateLobbyParticleButtons();
  if (!changed || !lobbyBgCanvas) return next;
  const size = lobbyParticleSize();
  const prev = lobbyParticleField;
  const time = prev ? prev.time : 0;
  const waves = prev && Array.isArray(prev.waves) ? prev.waves : [];
  lobbyParticleField = createParticleField({
    width: size.width,
    height: size.height,
    count: particleCountForQuality(next),
  });
  lobbyParticleField.time = time;
  lobbyParticleField.waves = waves;
  // Ступень V2: тема частиц сохраняется при смене плотности.
  applyParticleTheme(lobbyParticleField, lobbyParticleTheme);
  if (lobbyOpen && !lobbyParticlesAllowed()) renderLobbyParticleFrame();
  return next;
}

// Кнопка активной плотности подсвечивается (aria-pressed) в переключателе лобби.
function updateLobbyParticleButtons() {
  if (!lobbyParticlesSwitchEl) return;
  for (const btn of lobbyParticlesSwitchEl.querySelectorAll('[data-quality]')) {
    const quality = btn.dataset ? btn.dataset.quality : btn.getAttribute('data-quality');
    btn.setAttribute('aria-pressed', quality === lobbyParticleQuality ? 'true' : 'false');
  }
}

// ---------------------------------------------------------------------------
// Ступень V2: переключатель темы частиц «Драконье пламя» (рядом с плотностью)
// ---------------------------------------------------------------------------

// Кнопка темы: пока достижение veteran_slayer не открыто — замок 🔒 с подсказкой.
function updateLobbyParticleThemeButton() {
  if (!lobbyParticleThemeBtn) return;
  const unlocked = isParticleThemeUnlocked('dragonfire', myProfile);
  const active = lobbyParticleTheme === 'dragonfire';
  const label = unlocked
    ? active
      ? t('lobby.themeDragonfire')
      : t('lobby.themeArcane')
    : t('lobby.themeDragonfire');
  const icon = unlocked ? (active ? '🔥' : '✨') : '🔒';
  // Иконка и подпись — отдельными узлами: на узких экранах подпись скрывается CSS,
  // и кнопка превращается в компактную пиктограмму рядом с плотностью частиц.
  lobbyParticleThemeBtn.textContent = '';
  const iconEl = document.createElement('span');
  iconEl.className = 'lobby-particle-theme-ico';
  iconEl.setAttribute('aria-hidden', 'true');
  iconEl.textContent = icon;
  const labelEl = document.createElement('span');
  labelEl.className = 'lobby-particle-theme-label';
  labelEl.textContent = label;
  lobbyParticleThemeBtn.appendChild(iconEl);
  lobbyParticleThemeBtn.appendChild(labelEl);
  lobbyParticleThemeBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
  lobbyParticleThemeBtn.setAttribute('aria-label', t('lobby.themeAria'));
  lobbyParticleThemeBtn.setAttribute(
    'title',
    unlocked ? `${t('lobby.themeAria')}: ${label}` : t('lobby.themeLockedHint')
  );
  lobbyParticleThemeBtn.classList.toggle('is-locked', !unlocked);
  if (lobbyParticleThemeBtn.dataset) lobbyParticleThemeBtn.dataset.theme = lobbyParticleTheme;
}

// Применить тему: без открытого достижения тема не включается (тост с подсказкой).
function applyLobbyParticleTheme(theme) {
  const next = normalizeParticleTheme(theme);
  if (!isParticleThemeUnlocked(next, myProfile)) {
    updateLobbyParticleThemeButton();
    return lobbyParticleTheme;
  }
  lobbyParticleTheme = next;
  lobbyParticleThemePref = next;
  saveParticleThemePref(next);
  if (lobbyParticleField) applyParticleTheme(lobbyParticleField, next);
  updateLobbyParticleThemeButton();
  if (lobbyOpen && lobbyParticleField) renderLobbyParticleFrame();
  return next;
}

// Клик по кнопке темы: «Магические искры» ↔ «Драконье пламя».
function toggleLobbyParticleTheme() {
  if (!isParticleThemeUnlocked('dragonfire', myProfile)) {
    toastSpec = () => t('lobby.themeLockedToast');
    showToast(t('lobby.themeLockedToast'));
    return lobbyParticleTheme;
  }
  const next = lobbyParticleTheme === 'dragonfire' ? 'arcane' : 'dragonfire';
  const applied = applyLobbyParticleTheme(next);
  const text = applied === 'dragonfire' ? t('lobby.themeDragonfireToast') : t('lobby.themeArcaneToast');
  toastSpec = () => text;
  showToast(text);
  return applied;
}

// Профиль пришёл с сервера: если достижение открылось, применяем сохранённое желание.
function syncParticleThemeWithProfile() {
  const unlocked = isParticleThemeUnlocked(lobbyParticleThemePref, myProfile);
  const desired = unlocked ? lobbyParticleThemePref : DEFAULT_PARTICLE_THEME;
  if (desired !== lobbyParticleTheme) {
    lobbyParticleTheme = desired;
    if (lobbyParticleField) applyParticleTheme(lobbyParticleField, desired);
    if (lobbyOpen) renderLobbyParticleFrame();
  }
  updateLobbyParticleThemeButton();
}

if (lobbyParticleThemeBtn) {
  lobbyParticleThemeBtn.addEventListener('click', () => {
    playSfx('click');
    toggleLobbyParticleTheme();
  });
}
updateLobbyParticleThemeButton();

// Ступень O2: клик по пустому месту лобби (не по кнопке/полю/модалке) — ударная волна.
function isLobbyBlankClick(target) {
  if (!target || target === document.body || target === document.documentElement) return true;
  if (target === lobbyBgCanvas) return true;
  if (typeof target.closest !== 'function') return false;
  return !target.closest('button, input, select, textarea, a, label, .modal, .toast');
}

// Ступень O2: радиальный импульс частиц от точки клика (ударная волна).
function triggerLobbyWave(event) {
  if (!lobbyOpen || !lobbyBgCanvas || !lobbyParticleField) return false;
  if (!lobbyParticlesAllowed()) return false;
  if (!event || !isLobbyBlankClick(event.target)) return false;
  const point = canvasPoint(lobbyBgCanvas, event);
  if (!point) return false;
  return Boolean(pushParticleWave(lobbyParticleField, point.px, point.py));
}

// Курсор мыши (pointermove) — в логических px канвы; уход курсора и потеря фокуса
// гасят притяжение, resize пересобирает буфер DPR и масштабирует поле частиц.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener(
    'pointermove',
    (event) => {
      if (!lobbyOpen || !lobbyBgCanvas) return;
      const point = canvasPoint(lobbyBgCanvas, event);
      if (point) lobbyPointer = { x: point.px, y: point.py };
    },
    { passive: true }
  );
  // Ступень O2: клик по пустому месту лобби запускает ударную волну частиц.
  window.addEventListener('pointerdown', triggerLobbyWave, { passive: true });
  window.addEventListener('blur', () => {
    lobbyPointer = null;
  });
  window.addEventListener('resize', () => {
    if (!lobbyOpen) return;
    syncLobbyParticleCanvas();
    if (!lobbyParticlesAllowed()) renderLobbyParticleFrame();
  });
}

// Ступень O2: переключатель плотности частиц (Мало / Средне / Много) в углу лобби.
if (lobbyParticlesSwitchEl) {
  lobbyParticlesSwitchEl.addEventListener('click', (event) => {
    const btn =
      event.target && typeof event.target.closest === 'function'
        ? event.target.closest('[data-quality]')
        : null;
    if (!btn) return;
    const quality = btn.dataset ? btn.dataset.quality : btn.getAttribute('data-quality');
    if (!quality) return;
    playSfx('click');
    applyLobbyParticleQuality(quality);
  });
}
updateLobbyParticleButtons();

// ---------------------------------------------------------------------------
// Ступень T2: сложность ИИ в лобби (easy / normal / hard)
// Выбор хранится в localStorage под ключом cm:ai-difficulty; по умолчанию — «Опытный».
// ---------------------------------------------------------------------------

const AI_DIFFICULTY_STORAGE_KEY = 'cm:ai-difficulty';
const AI_DIFFICULTY_VALUES = ['easy', 'normal', 'hard'];
const AI_DIFFICULTY_DEFAULT = 'normal';
const AI_DIFFICULTY_KEYS = {
  easy: 'lobby.difficultyEasy',
  normal: 'lobby.difficultyNormal',
  hard: 'lobby.difficultyHard',
};

function normalizeAiDifficulty(value) {
  return AI_DIFFICULTY_VALUES.includes(value) ? value : AI_DIFFICULTY_DEFAULT;
}

function readAiDifficultyPref() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return normalizeAiDifficulty(window.localStorage.getItem(AI_DIFFICULTY_STORAGE_KEY));
    }
  } catch (err) {
    /* localStorage может быть запрещён (приватный режим/политики) */
  }
  return AI_DIFFICULTY_DEFAULT;
}

function saveAiDifficultyPref(difficulty) {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(AI_DIFFICULTY_STORAGE_KEY, difficulty);
    }
  } catch (err) {
    /* ignore */
  }
}

let aiDifficulty = readAiDifficultyPref();

// Название сложности из словаря: Новичок / Опытный / Ветеран (Easy / Normal / Hard).
function aiDifficultyName(difficulty) {
  return t(AI_DIFFICULTY_KEYS[normalizeAiDifficulty(difficulty)]);
}

// Подпись бота в статусе: «p2 (ИИ · Ветеран)» / «p2 (AI · Hard)».
function aiPlayerLabel() {
  return t('player.aiDifficulty', { difficulty: aiDifficultyName(aiDifficulty) });
}

// Активная кнопка переключателя подсвечивается (aria-pressed).
function updateLobbyDifficultyButtons() {
  if (!lobbyAiDifficultyEl) return;
  for (const btn of lobbyAiDifficultyEl.querySelectorAll('[data-difficulty]')) {
    const value = btn.dataset ? btn.dataset.difficulty : btn.getAttribute('data-difficulty');
    btn.setAttribute('aria-pressed', value === aiDifficulty ? 'true' : 'false');
  }
}

function applyAiDifficulty(value) {
  const next = normalizeAiDifficulty(value);
  aiDifficulty = next;
  saveAiDifficultyPref(next);
  updateLobbyDifficultyButtons();
  return next;
}

// Ступень T2: клик по кнопке сложности (Новичок / Опытный / Ветеран) в лобби.
if (lobbyAiDifficultyEl) {
  lobbyAiDifficultyEl.addEventListener('click', (event) => {
    const btn =
      event.target && typeof event.target.closest === 'function'
        ? event.target.closest('[data-difficulty]')
        : null;
    if (!btn) return;
    const value = btn.dataset ? btn.dataset.difficulty : btn.getAttribute('data-difficulty');
    if (!value) return;
    playSfx('click');
    applyAiDifficulty(value);
  });
}
updateLobbyDifficultyButtons();

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('pointerleave', () => {
    lobbyPointer = null;
  });
  // Пауза при скрытии вкладки: при возврате цикл возобновляется (или рисуется статичный кадр).
  document.addEventListener('visibilitychange', () => syncLobbyParticles());
}

function showBanner(text, kind) {
  if (!battleBannerEl) return;
  battleBannerEl.textContent = text;
  battleBannerEl.className = 'battle-banner' + (kind ? ` battle-banner--${kind}` : '');
  battleBannerEl.style.display = '';
  if (bannerTimer) clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => {
    battleBannerEl.style.display = 'none';
    battleBannerEl.textContent = '';
    bannerTimer = null;
  }, 1900);
}

function hideBanner() {
  if (bannerTimer) {
    clearTimeout(bannerTimer);
    bannerTimer = null;
  }
  if (battleBannerEl) {
    battleBannerEl.style.display = 'none';
    battleBannerEl.textContent = '';
  }
}

// Всплывающий текст над тайлом карты (decor): "+100" gold, "+1" найм.
function pulseMapFloater(tileX, tileY, text, color, durationMs) {
  const px = (tileX + 0.5) * TILE_SIZE;
  const py = (tileY + 0.2) * TILE_SIZE;
  runDecorFx(durationMs, (elapsed, progress) => ({
    floaters: [
      {
        x: px,
        y: py - 10 * easeOutQuad(progress),
        text,
        color,
        size: 12,
        alpha: progress < 0.6 ? 1 : Math.max(0, 1 - (progress - 0.6) / 0.4),
      },
    ],
  }));
}

// Баннер раунда по центру боя (decor, canvas) + звук.
function runRoundBanner(round) {
  if (!round) return;
  playSfx('round');
  runDecorFx(900, (elapsed, progress) => ({
    banner: {
      text: t('battle.round', { round }),
      alpha: progress < 0.65 ? 1 : Math.max(0, 1 - (progress - 0.65) / 0.35),
    },
  }));
}

// Шахта, сменившая владельца между состояниями (захват во время move_hero).
function findCapturedMine(oldState, newState) {
  if (!oldState || !newState) return null;
  const oldTiles = oldState.map && oldState.map.tiles;
  const newTiles = newState.map && newState.map.tiles;
  if (!Array.isArray(oldTiles) || !Array.isArray(newTiles)) return null;
  for (let i = 0; i < newTiles.length; i++) {
    const nt = newTiles[i];
    const ot = oldTiles[i];
    if (!nt || !ot) continue;
    if (nt.object === 'mine' && nt.owner && nt.owner !== ot.owner) {
      return { x: nt.x, y: nt.y, owner: nt.owner };
    }
  }
  return null;
}

// Быстрые действия (end_turn / build / recruit): звук сразу, декор — после ack.
function scheduleQuickEffects(anim, oldState, payload) {
  const lastType = payload.lastAction && payload.lastAction.type;

  if (lastType === 'build_barracks') {
    playSfx('build');
    anim.onFinish = () => {
      const builder = (state.players || []).find((p) => {
        const op = oldState && oldState.players ? oldState.players.find((x) => x.id === p.id) : null;
        return op && op.hasBarracks === false && p.hasBarracks === true;
      });
      if (builder && builder.townPos) {
        runDecorFx(700, (elapsed) => ({
          particles: evaluateBurst(
            createBurst({
              x: (builder.townPos.x + 0.5) * TILE_SIZE,
              y: (builder.townPos.y + 0.45) * TILE_SIZE,
              count: 10,
              seed: hashString(`build:${payload.actionId}`),
              spread: 8,
              speedMin: 0.006,
              speedMax: 0.02,
              angleMin: Math.PI,
              angleMax: Math.PI * 2,
              gravity: -0.00001,
              durMin: 420,
              durMax: 760,
              sizeMin: 2,
              sizeMax: 4.5,
              colors: ['rgba(214, 199, 160, 0.85)', 'rgba(180, 168, 140, 0.8)', 'rgba(150, 140, 118, 0.7)'],
            }),
            elapsed
          ),
        }));
      }
    };
    return;
  }

  // M3: Гильдия магов — синие/золотые искры над городом после постройки.
  if (lastType === 'build_mage_guild') {
    playSfx('build');
    anim.onFinish = () => {
      const builder = (state.players || []).find((p) => {
        const op = oldState && oldState.players ? oldState.players.find((x) => x.id === p.id) : null;
        return op && op.hasMageGuild !== true && p.hasMageGuild === true;
      });
      if (builder && builder.townPos) {
        runDecorFx(700, (elapsed) => ({
          particles: evaluateBurst(
            createBurst({
              x: (builder.townPos.x + 0.5) * TILE_SIZE,
              y: (builder.townPos.y + 0.45) * TILE_SIZE,
              count: 12,
              seed: hashString(`mage-guild:${payload.actionId}`),
              spread: 9,
              speedMin: 0.006,
              speedMax: 0.02,
              angleMin: Math.PI * 0.1,
              angleMax: Math.PI * 0.9,
              gravity: -0.00001,
              durMin: 420,
              durMax: 760,
              sizeMin: 2,
              sizeMax: 4.5,
              colors: ['rgba(90, 170, 255, 0.9)', 'rgba(190, 225, 255, 0.85)', 'rgba(255, 224, 130, 0.85)'],
            }),
            elapsed
          ),
        }));
      }
    };
    return;
  }

  // H1: найм любого юнита (pikeman | archer | cavalry | mage) — «+1» над героем
  if (RECRUIT_ACTIONS[lastType]) {
    const unitType = RECRUIT_ACTIONS[lastType];
    playSfx('recruit');
    anim.onFinish = () => {
      const recruiter = (state.players || []).find((p) => {
        const op = oldState && oldState.players ? oldState.players.find((x) => x.id === p.id) : null;
        const before =
          op && op.hero && Array.isArray(op.hero.army)
            ? op.hero.army.find((s) => s.type === unitType)
            : null;
        const after =
          p.hero && Array.isArray(p.hero.army) ? p.hero.army.find((s) => s.type === unitType) : null;
        return (after ? after.count : 0) > (before ? before.count : 0);
      });
      if (recruiter && recruiter.hero && recruiter.hero.pos) {
        pulseMapFloater(recruiter.hero.pos.x, recruiter.hero.pos.y, '+1', '#c9f0b0', 700);
      }
    };
    return;
  }

  if (lastType === 'end_turn') {
    playSfx(state.currentPlayerId === myPlayerId ? 'turn_mine' : 'turn_other');
    anim.onFinish = () => {
      const earner = (state.players || []).find((p) => {
        const op = oldState && oldState.players ? oldState.players.find((x) => x.id === p.id) : null;
        return op && typeof p.gold === 'number' && p.gold > op.gold;
      });
      if (earner && earner.hero && earner.hero.pos) {
        const op = oldState.players.find((x) => x.id === earner.id);
        const diff = earner.gold - op.gold;
        if (diff > 0) pulseMapFloater(earner.hero.pos.x, earner.hero.pos.y, `+${diff}`, '#ffd866', 800);
      }
    };
    return;
  }

  // H2: выбор награды сундука — «+300» золотом или «+1 ур.» над героем
  if (lastType === 'choose_chest_reward') {
    playSfx('coin');
    anim.onFinish = () => {
      const ownerId = oldState && oldState.pendingReward ? oldState.pendingReward.playerId : null;
      const chooser =
        ownerId && Array.isArray(state.players) ? state.players.find((p) => p.id === ownerId) : null;
      const before =
        ownerId && oldState.players ? oldState.players.find((p) => p.id === ownerId) : null;
      if (!chooser || !chooser.hero || !chooser.hero.pos) return;
      const goldGain =
        before && typeof chooser.gold === 'number' && typeof before.gold === 'number'
          ? chooser.gold - before.gold
          : 0;
      const levelBefore =
        before && before.hero && Number.isInteger(before.hero.level) ? before.hero.level : 1;
      const levelAfter = Number.isInteger(chooser.hero.level) ? chooser.hero.level : 1;
      if (goldGain > 0) {
        pulseMapFloater(chooser.hero.pos.x, chooser.hero.pos.y, `+${goldGain}`, '#ffd866', 800);
      } else if (levelAfter > levelBefore) {
        pulseMapFloater(
          chooser.hero.pos.x,
          chooser.hero.pos.y,
          t('float.levelShort', { n: levelAfter - levelBefore }),
          '#a8e6a0',
          800
        );
      }
    };
    return;
  }
}

// --- Hover-подсказка под курсором ---

function clearHover() {
  hoverFx = null;
  if (mapCanvas) mapCanvas.style.cursor = '';
  if (battleCanvas) battleCanvas.style.cursor = '';
}

function setHover(next, clickable) {
  const canvas = state && state.phase === 'battle' ? battleCanvas : mapCanvas;
  const other = canvas === mapCanvas ? battleCanvas : mapCanvas;
  canvas.style.cursor = clickable ? 'pointer' : '';
  other.style.cursor = '';
  const same =
    (hoverFx === null) === (next === null) &&
    (!hoverFx ||
      !next ||
      (hoverFx.x === next.x &&
        hoverFx.y === next.y &&
        Boolean(hoverFx.attack) === Boolean(next.attack) &&
        Boolean(hoverFx.ally) === Boolean(next.ally)));
  if (same) return;
  hoverFx = next || null;
  if (state) renderAll();
}

// M3: есть ли Гильдия магов у стороны в текущем бою (старые бои без поля — false).
function hasMageGuild(battle, owner = myPlayerId) {
  return Boolean(battle && battle.mageGuild && battle.mageGuild[owner] === true);
}

// Ступень E5/M3: подходит ли юнит под выбранное заклинание (fireball/lightning — враг,
// heal/haste — свой стек). Радиуса нет; уже ускоренный союзник целью haste не является.
function isSpellTarget(spell, unit) {
  if (!unit || !myPlayerId) return false;
  const info = SPELL_UI[spell];
  if (!info) return false;
  if (info.requiresMageGuild && !hasMageGuild(state && state.battle)) return false;
  if (spell === 'haste' && unit.hasted === true) return false;
  return info.target === 'ally' ? unit.owner === myPlayerId : unit.owner !== myPlayerId;
}

function isReachableMapTile(targetX, targetY) {
  if (!state || state.phase !== 'adventure' || !myPlayerId || state.currentPlayerId !== myPlayerId) return false;
  const me = state.players.find((p) => p.id === myPlayerId);
  const other = state.players.find((p) => p.id !== myPlayerId);
  if (!me || !other) return false;
  if (targetX < 0 || targetY < 0 || targetX >= state.map.width || targetY >= state.map.height) return false;
  const tile = state.map.tiles[targetY * state.map.width + targetX];
  if (!tile || tile.terrain === 'forest') return false;
  // Ступень D: тайл героя соперника — валидная цель (PvP-бой), поэтому не исключается.
  // Шаг G1.3: радиус — по остатку очков перемещения (и не больше MOVE_RANGE).
  const radius = Math.min(availableMovePoints(me.hero), MAP_MOVE_RANGE);
  return Math.abs(targetX - me.hero.pos.x) + Math.abs(targetY - me.hero.pos.y) <= radius;
}

// Ступень D: цель на карте, клик по которой начинает бой (монстр или герой соперника).
function isAttackMapTile(targetX, targetY) {
  if (!state || !myPlayerId) return false;
  const other = state.players.find((p) => p.id !== myPlayerId);
  if (!other || !other.hero) return false;
  const tile = state.map.tiles[targetY * state.map.width + targetX];
  if (!tile) return false;
  // Ступень F3: на скрытом туманом тайле (unseen/explored) не показываем атакующую
  // подсказку — ни для монстра, ни для героя соперника. Ход в туман при этом разрешён.
  if (fogView && !fogView.allVisible && cellFog(fogView, targetX, targetY) !== FOG_STATE.visible) {
    return false;
  }
  if (tile.object === 'monster') return true;
  return tile.x === other.hero.pos.x && tile.y === other.hero.pos.y;
}

function handleMapHover(event) {
  if (!state || state.phase !== 'adventure' || isAnimating || gameOver) {
    clearHover();
    return;
  }
  const point = canvasPoint(mapCanvas, event);
  if (!point) return;
  // H3: координаты клика — в логическом окне; прибавляем камеру, чтобы получить мировые px.
  const x = Math.floor((point.px + camera.x) / TILE_SIZE);
  const y = Math.floor((point.py + camera.y) / TILE_SIZE);
  if (x < 0 || y < 0 || x >= state.map.width || y >= state.map.height) {
    clearHover();
    return;
  }
  const clickable = isReachableMapTile(x, y);
  const attack = clickable && isAttackMapTile(x, y);
  setHover({ x, y, attack }, clickable);
}

function handleBattleHover(event) {
  const currentUnit = myBattleUnit();
  if (!currentUnit) {
    clearHover();
    return;
  }
  const point = canvasPoint(battleCanvas, event);
  if (!point) return;
  const x = Math.floor(point.px / BATTLE_CELL_SIZE);
  const y = Math.floor(point.py / BATTLE_CELL_SIZE);
  const grid = state.battle.grid;
  if (x < 0 || y < 0 || x >= grid.width || y >= grid.height) {
    clearHover();
    return;
  }
  const target = state.battle.units.find((u) => u.pos.x === x && u.pos.y === y);

  // Ступень E5: в режиме заклинания кликабельны только его цели (враги для fireball,
  // свои стеки для heal); красная рамка — враг, зелёная — союзник.
  if (spellMode) {
    const valid = isSpellTarget(spellMode, target);
    const ally = Boolean(valid && SPELL_UI[spellMode].target === 'ally');
    setHover({ x, y, attack: valid && !ally, ally }, valid);
    return;
  }

  const dist = Math.abs(x - currentUnit.pos.x) + Math.abs(y - currentUnit.pos.y);
  // Ступень D: радиус атаки и хода — из статов юнита (стрелок бьёт с дистанции 3);
  // ступень G2: заблокированный в ближнем бою стрелок бьёт только вплотную (радиус 1)
  const attackRange = effectiveAttackRange(currentUnit, state.battle.units);
  const moveRange = Number.isInteger(currentUnit.moveRange) ? currentUnit.moveRange : DEFAULT_UNIT_MOVE_RANGE;
  let clickable = false;
  let attack = false;
  if (target) {
    if (target.owner !== myPlayerId && dist <= attackRange) {
      clickable = true;
      attack = true;
    }
  } else if (dist <= moveRange) {
    clickable = true;
  }
  setHover({ x, y, attack }, clickable);
}

// --- UI-полировка: кнопка звука, вспышки статуса ---

function updateSoundButton() {
  if (!soundToggleBtn) return;
  const on = isSfxEnabled();
  soundToggleBtn.textContent = on ? '🔊' : '🔇';
  soundToggleBtn.setAttribute('aria-pressed', String(on));
  soundToggleBtn.title = on ? t('sound.onTitle') : t('sound.offTitle');
}

function flashEl(el) {
  if (!el || reducedMotion) return;
  el.classList.remove('flash-up');
  // перезапуск CSS-анимации: принудительный рефлоу
  void el.offsetWidth;
  el.classList.add('flash-up');
  setTimeout(() => el.classList.remove('flash-up'), 720);
}

function pulseTurnBadge() {
  if (reducedMotion || !turnBadgeEl) return;
  badgePulse = true;
  renderStatus();
  setTimeout(() => {
    badgePulse = false;
    if (state) renderStatus();
  }, 700);
}

// ---------------------------------------------------------------------------
// Панель статуса, плашка хода и доступность кнопок (UI-хинт; сервер всё равно валидирует)
// ---------------------------------------------------------------------------

function updateTurnBadge() {
  if (!turnBadgeEl) return;
  const badge = turnBadgeView(state, myPlayerId, gameOver);
  turnBadgeEl.textContent = badge.text;
  turnBadgeEl.className = badge.className + (badgePulse && !reducedMotion ? ' turn-badge--pulse' : '');
}

function setButtonDisabled(button, disabled) {
  if (button) button.disabled = Boolean(disabled);
}

// Ступень J1: «умные» кнопки — disabled + title с причиной (нет казармы, мало золота и т.п.).
// Это только UI-хинт: правила всё равно проверяет сервер (см. messages_ru.js).
const RECRUIT_BUTTONS = [
  [recruitPikemanBtn, 'pikeman'],
  [recruitArcherBtn, 'archer'],
  [recruitCavalryBtn, 'cavalry'],
  [recruitMageBtn, 'mage'],
];

function setSmartButton(button, hint) {
  if (!button) return;
  if (hint) {
    button.disabled = true;
    button.title = hint;
  } else {
    button.removeAttribute('title');
  }
}

function applySmartActionButtons() {
  const me =
    state && Array.isArray(state.players) ? state.players.find((p) => p.id === myPlayerId) : null;
  const baseHint = adventureBlockHint({ state, myPlayerId, isAnimating, gameOver });
  setSmartButton(endTurnBtn, baseHint);
  setSmartButton(buildBarracksBtn, barracksBlockHint({ player: me, baseHint }));
  setSmartButton(buildMageGuildBtn, mageGuildBlockHint({ player: me, baseHint }));
  for (const [button, unit] of RECRUIT_BUTTONS) {
    setSmartButton(button, recruitBlockHint({ player: me, cost: RECRUIT_COSTS[unit], baseHint }));
  }
  // Ступень U1: зелёная подсветка купленных построек и счётчик доступных покупок.
  markBuiltBuildings(me);
  updateTownBadge();
}

// ---------------------------------------------------------------------------
// Ступень U1: док действий — шторка города на телефоне, счётчик покупок и постройки
// ---------------------------------------------------------------------------

const TOWN_PURCHASE_BUTTONS = [
  buildBarracksBtn,
  buildMageGuildBtn,
  recruitPikemanBtn,
  recruitArcherBtn,
  recruitCavalryBtn,
  recruitMageBtn,
];

// Сколько покупок города доступно прямо сейчас (кнопки, которые не заблокированы).
function availableTownPurchases() {
  if (!state) return 0;
  let count = 0;
  for (const button of TOWN_PURCHASE_BUTTONS) {
    if (button && !button.disabled) count += 1;
  }
  return count;
}

// Индикатор на кнопке-шторке #mobile-town-toggle и её aria-label.
function updateTownBadge() {
  const count = availableTownPurchases();
  if (townToggleBadgeEl) {
    townToggleBadgeEl.textContent = String(count);
    townToggleBadgeEl.hidden = count <= 0;
  }
  if (townToggleBtn) {
    townToggleBtn.classList.toggle('has-purchases', count > 0);
    townToggleBtn.setAttribute('aria-label', t('actionBar.townToggleAria', { count }));
  }
}

// Купленная постройка получает зелёную подсветку и галочку ✓ (CSS .is-built).
function markBuiltBuildings(me) {
  if (buildBarracksBtn) buildBarracksBtn.classList.toggle('is-built', Boolean(me && me.hasBarracks));
  if (buildMageGuildBtn) buildMageGuildBtn.classList.toggle('is-built', Boolean(me && me.hasMageGuild));
}

let townSheetOpen = false;

function isTownSheetOpen() {
  return townSheetOpen;
}

// Мобильная шторка города и найма: body.town-sheet-open показывает карточку над панелью.
function setTownSheetOpen(open) {
  const next = Boolean(open);
  townSheetOpen = next;
  if (document.body) document.body.classList.toggle('town-sheet-open', next);
  if (townToggleBtn) {
    townToggleBtn.setAttribute('aria-expanded', next ? 'true' : 'false');
    townToggleBtn.classList.toggle('is-open', next);
  }
  return townSheetOpen;
}

function updateControls() {
  const canAdventure = canActInAdventure();
  setButtonDisabled(endTurnBtn, !canAdventure);
  setButtonDisabled(buildBarracksBtn, !canAdventure);
  setButtonDisabled(buildMageGuildBtn, !canAdventure);
  setButtonDisabled(recruitPikemanBtn, !canAdventure);
  setButtonDisabled(recruitArcherBtn, !canAdventure);
  setButtonDisabled(recruitCavalryBtn, !canAdventure); // H1
  setButtonDisabled(recruitMageBtn, !canAdventure);    // H1
  // J1: подсказка (title) и блокировка найма без казармы / при нехватке золота
  applySmartActionButtons();

  // H2: кнопки выбора награды сундука активны только когда приз ждёт своего игрока
  const canReward = canChooseReward();
  setButtonDisabled(rewardGoldBtn, !canReward);
  setButtonDisabled(rewardLevelBtn, !canReward);

  const unit = myBattleUnit();
  setButtonDisabled(waitBtn, !unit);
  // Ступень G2: «Оборона» доступна, когда сейчас ход моего юнита в бою
  setButtonDisabled(defendBtn, !unit);

  // Ступень D/E5/M3: кнопки заклинаний доступны, если сейчас ход моего юнита, хватает маны,
  // а для заклинаний 2-го круга построена Гильдия магов. Активной подсвечивается выбранная.
  const battle = state && state.phase === 'battle' ? state.battle : null;
  const mana = battle && battle.mana ? battle.mana[myPlayerId] : null;
  const guild = hasMageGuild(battle);
  for (const [name, button] of [
    ['fireball', spellBtn],
    ['heal', healBtn],
    ['lightning', lightningBtn],
    ['haste', hasteBtn],
  ]) {
    const needsGuild = SPELL_UI[name].requiresMageGuild === true;
    const canCast =
      Boolean(unit) &&
      typeof mana === 'number' &&
      mana >= SPELL_UI[name].cost &&
      (!needsGuild || guild);
    if (!canCast && spellMode === name) spellMode = null;
    setButtonDisabled(button, !canCast);
    if (button) {
      button.classList.toggle('spell-btn--active', Boolean(canCast && spellMode === name));
      if (needsGuild && !guild) button.title = t('reject.mage_guild_required');
      else button.removeAttribute('title');
    }
  }
}

// Панель статуса целиком перерисовывается из текущего state.
// Ступень G3: отрисовать полоску — ширина в процентах, класс цвета по уровню
// (high/mid/low) или фиксированный (мана), aria-valuenow/max и текст «значение/максимум».
// Отсутствующие элементы безопасны; null-полоска сбрасывает заливку и текст в «—».
function paintStatBar(fillEl, trackEl, textEl, bar, maxHint, fixedClass = null) {
  const percent = bar ? bar.percent : 0;
  if (fillEl) {
    fillEl.style.width = `${percent}%`;
    fillEl.className = fixedClass
      ? `stat-bar-fill ${fixedClass}`
      : `stat-bar-fill stat-bar-fill--${bar ? bar.level : 'low'}`;
  }
  if (textEl) textEl.textContent = bar ? bar.text : '—';
  if (trackEl) {
    const now = bar ? (Number.isFinite(bar.value) ? bar.value : bar.hp) : 0;
    trackEl.setAttribute('aria-valuenow', String(Number.isFinite(now) ? now : 0));
    if (Number.isFinite(maxHint)) trackEl.setAttribute('aria-valuemax', String(maxHint));
  }
}

function renderStatus() {
  // Ступень N2: плашка «Режим наблюдателя» с кнопкой «Выйти в лобби» — только зрителю.
  if (spectatorBarEl) spectatorBarEl.hidden = !isSpectator;
  youEl.textContent = myPlayerId || '—';
  updateTurnBadge();

  if (!state) {
    turnEl.textContent = '—';
    goldEl.textContent = '—';
    heroEl.textContent = '—';
    minesEl.textContent = '—';
    barracksEl.textContent = '—';
    seqEl.textContent = '—';
    if (manaEl) manaEl.textContent = '—';
    if (battleManaEl) battleManaEl.textContent = t('battle.manaEmpty');
    // Ступень G3: без состояния полоска маны в бою пустая
    paintStatBar(battleManaFillEl, battleManaBarEl, null, null, HERO_MAX_MANA_HINT, 'stat-bar-fill--mana');
    updateControls();
    return;
  }

  const me = state.players.find((p) => p.id === myPlayerId);
  const activeId = activePlayerId(state);
  const ownedMines = state.map.tiles.filter(
    (tile) => tile.object === 'mine' && tile.owner === myPlayerId
  ).length;

  turnEl.textContent = activeId || '—';
  // Ступень I3: в партии против ИИ подписываем ход бота.
  // Ступень L1: русская строка сохранена дословно (её проверяет старый статический тест),
  // для EN поверх неё подставляется перевод из словаря i18n.
  if (vsAiMode && activeId === 'p2') turnEl.textContent = 'p2 (ИИ)';
  if (vsAiMode && activeId === 'p2' && getLanguage() !== 'ru') turnEl.textContent = t('player.ai');
  // Ступень T2: сложность бота в статусе — «p2 (ИИ · Ветеран)» / «p2 (AI · Hard)».
  if (vsAiMode && activeId === 'p2') turnEl.textContent = aiPlayerLabel();
  goldEl.textContent = me ? String(me.gold) : '—';
  heroEl.textContent = me ? `(${me.hero.pos.x},${me.hero.pos.y})` : '—';
  minesEl.textContent = String(ownedMines);
  barracksEl.textContent = me && me.hasBarracks ? t('common.yes') : t('common.no');
  seqEl.textContent = String(state.actionSeq);
  // Ступень E5: мана есть и на карте (hero.mana, растёт на +2 за end_turn), и в бою
  // (battle.mana) — в бою показываем боевую, вне боя — героя; то же в панели боя.
  const battleMana = state.battle && state.battle.mana ? state.battle.mana[myPlayerId] : null;
  const heroMana = me && me.hero && typeof me.hero.mana === 'number' ? me.hero.mana : null;
  const manaValue = typeof battleMana === 'number' ? battleMana : heroMana;
  const manaText = typeof manaValue === 'number' ? String(manaValue) : '—';
  if (manaEl) manaEl.textContent = manaText;
  if (battleManaEl) battleManaEl.textContent = t('battle.mana', { value: manaText });
  // Ступень G3: полоска маны в панели боя (та же величина, что в подписи)
  const battleManaBar = typeof manaValue === 'number' ? valueBar(manaValue, HERO_MAX_MANA_HINT) : null;
  paintStatBar(battleManaFillEl, battleManaBarEl, null, battleManaBar, HERO_MAX_MANA_HINT, 'stat-bar-fill--mana');

  // Ступень C: подсветка изменившихся значений и пульс плашки при смене хода
  const goldText = goldEl.textContent;
  const minesText = minesEl.textContent;
  const turnValue = activeId;
  const turnChanged = lastUiValues.turn !== null && lastUiValues.turn !== turnValue;
  if (lastUiValues.gold !== null && lastUiValues.gold !== goldText) flashEl(goldEl);
  if (lastUiValues.mines !== null && lastUiValues.mines !== minesText) flashEl(minesEl);
  // Ступень E5: мана выросла (end_turn) или потрачена (каст) — подсвечиваем значение
  if (lastUiValues.mana !== null && lastUiValues.mana !== manaText) flashEl(manaEl);
  lastUiValues.gold = goldText;
  lastUiValues.mines = minesText;
  lastUiValues.turn = turnValue;
  lastUiValues.mana = manaText;

  updateControls();

  if (turnChanged) pulseTurnBadge();
}

// ---------------------------------------------------------------------------
// Ступень D: очередь хода в бою (клиент вычисляет её сам — в BattleState её нет)
// ---------------------------------------------------------------------------

// Приоритет владельца при равной инициативе — та же формула, что в server/battle.js:
// attacker -> defender -> neutral, затем по id.
function ownerRank(owner, attackerId, defenderId) {
  if (owner === attackerId) return 0;
  if (owner === defenderId) return 1;
  if (owner === 'neutral') return 2;
  return 3;
}

function initiativeOf(unit) {
  if (Number.isInteger(unit.initiative)) return unit.initiative;
  const fallback = UNIT_INITIATIVE_FALLBACK[unit.type];
  return fallback === undefined ? 0 : fallback;
}

function computeTurnQueue(battle) {
  const units = Array.isArray(battle.units) ? battle.units.slice() : [];
  units.sort((a, b) => {
    const ia = initiativeOf(a);
    const ib = initiativeOf(b);
    if (ia !== ib) return ib - ia;
    const ra = ownerRank(a.owner, battle.attackerId, battle.defenderId);
    const rb = ownerRank(b.owner, battle.attackerId, battle.defenderId);
    if (ra !== rb) return ra - rb;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return units;
}

// Шаг G1.2: палитра игрока из state по playerId (p1/p2); для neutral/неизвестных — null.
function playerPaletteFor(playerId) {
  if (playerId !== 'p1' && playerId !== 'p2') return null;
  return paletteForPlayer(playerColorMap(state)[playerId], playerId);
}

// Inline-цвета чипа очереди хода: рамка и текст из палитры игрока.
// Фон не трогаем, чтобы сохранить подсветку текущего чипа (.order-chip--current).
function styleOrderChip(el, playerId) {
  const palette = playerPaletteFor(playerId);
  if (!palette) return;
  el.style.borderColor = palette.base;
  el.style.color = palette.light;
}

// Inline-цвета плашки владельца в панели героя; для neutral/none сбрасываем прежние.
function styleHeroOwner(el, playerId) {
  const palette = playerPaletteFor(playerId);
  if (!palette) {
    el.style.borderColor = '';
    el.style.backgroundColor = '';
    el.style.color = '';
    return;
  }
  el.style.borderColor = palette.base;
  el.style.backgroundColor = palette.ui.background;
  el.style.color = palette.ui.text;
}

// Полоса очереди хода под заголовком «Бой»: «Раунд N» + чипы юнитов (текущий подсвечен).
// Ступень F2: у каждого чипа — мини-иконка юнита (canvas 24×24) перед подписью;
// DOM пересобирается только при изменении очереди (кэш по lastOrderKey).
function renderBattleOrder() {
  if (!battleOrderEl) return;
  if (!state || state.phase !== 'battle' || !state.battle) {
    battleOrderEl.style.display = 'none';
    if (lastOrderKey !== null) {
      battleOrderEl.textContent = '';
      lastOrderKey = null;
    }
    return;
  }

  const battle = state.battle;
  const queue = computeTurnQueue(battle);
  const round = Number.isInteger(battle.round) ? battle.round : 1;
  const playerColors = playerColorMap(state);
  const orderKey = JSON.stringify([
    getLanguage(),
    playerColors.p1,
    playerColors.p2,
    round,
    battle.currentUnitId || null,
    queue.map((u) => [u.id, u.type, u.count, u.owner]),
  ]);
  if (orderKey === lastOrderKey) return;
  lastOrderKey = orderKey;

  battleOrderEl.style.display = '';
  battleOrderEl.textContent = '';

  const roundEl = document.createElement('span');
  roundEl.className = 'order-round';
  roundEl.textContent = t('battle.round', { round });
  battleOrderEl.appendChild(roundEl);

  for (const unit of queue) {
    const chip = document.createElement('span');
    const ownerClass = unit.owner === 'neutral' ? 'neutral' : unit.owner;
    const currentClass = unit.id === battle.currentUnitId ? ' order-chip--current' : '';
    chip.className = 'order-chip order-chip--' + ownerClass + currentClass;
    styleOrderChip(chip, unit.owner);

    const icon = document.createElement('canvas');
    icon.className = 'order-icon';
    icon.width = 24;
    icon.height = 24;
    icon.setAttribute('aria-hidden', 'true');
    renderUnitIcon(icon, unit.type, { owner: unit.owner, color: playerColors[unit.owner] });

    const label = document.createElement('span');
    label.className = 'order-chip-label';
    if (getLanguage() === 'ru') {
      // Ступень L1: в RU подпись чипа — прежний формат (unit count (owner)), его ждёт
      // старый статический тест; в EN — переведённое название юнита из словаря.
      label.textContent = unit.type + ' ' + unit.count + ' (' + unit.owner + ')';
    } else {
      const unitKey = 'battle.orderUnit.' + unit.type;
      const unitName = hasKey(getLanguage(), unitKey) ? t(unitKey) : String(unit.type);
      label.textContent = t('battle.orderChip', { unit: unitName, count: unit.count, owner: unit.owner });
    }

    chip.appendChild(icon);
    chip.appendChild(label);
    battleOrderEl.appendChild(chip);
  }
}

// ---------------------------------------------------------------------------
// Ступень F, шаг F1: панель героя (портрет, армия, доход с шахт) и миникарта.
// Только отображение state: ничего не мутирует, на сервер не отправляет.
// ---------------------------------------------------------------------------

// H2: панель выбора награды открытого сундука — видна своему игроку в его ход
// и только пока state.pendingReward не выбран. Тексты кнопок — из pendingReward
// (фолбэк — хинты CHEST_GOLD_HINT / CHEST_LEVEL_HINT в reward_view.js).
function renderRewardPanel() {
  if (!rewardPanelEl) return;
  const view = getRewardView(state, myPlayerId);
  rewardPanelEl.style.display = view.visible ? '' : 'none';
  if (!view.visible) {
    if (rewardControlsEl) rewardControlsEl.style.display = '';
    if (rewardSkillsEl) {
      rewardSkillsEl.hidden = true;
      rewardSkillsEl.textContent = '';
    }
    return;
  }

  // S1: новый уровень — две карточки навыков вместо кнопок сундука.
  if (view.kind === 'level_up') {
    if (rewardTextEl) rewardTextEl.textContent = view.prompt;
    if (rewardControlsEl) rewardControlsEl.style.display = 'none';
    if (rewardSkillsEl) {
      rewardSkillsEl.hidden = false;
      rewardSkillsEl.textContent = '';
      for (const skill of view.skills) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'reward-skill-card';
        card.dataset.skill = skill.id;
        card.setAttribute(
          'aria-label',
          `${skill.label}: ${skill.rankText}. ${skill.effect}${
            skill.extra ? ` ${skill.extra}` : ''
          }`
        );
        const name = document.createElement('span');
        name.className = 'reward-skill-name';
        name.textContent = skill.label;
        const rank = document.createElement('span');
        rank.className = 'reward-skill-rank';
        rank.textContent = skill.rankText;
        const effect = document.createElement('span');
        effect.className = 'reward-skill-effect';
        effect.textContent = skill.effect;
        card.appendChild(name);
        card.appendChild(rank);
        card.appendChild(effect);
        if (skill.extra) {
          const extra = document.createElement('span');
          extra.className = 'reward-skill-extra';
          extra.textContent = skill.extra;
          card.appendChild(extra);
        }
        card.addEventListener('click', () => chooseSkill(skill.id));
        rewardSkillsEl.appendChild(card);
      }
    }
    return;
  }

  if (rewardControlsEl) rewardControlsEl.style.display = '';
  if (rewardSkillsEl) {
    rewardSkillsEl.hidden = true;
    rewardSkillsEl.textContent = '';
  }
  if (rewardTextEl) rewardTextEl.textContent = t('reward.prompt');
  if (rewardGoldBtn) rewardGoldBtn.textContent = view.goldText;
  if (rewardLevelBtn) rewardLevelBtn.textContent = view.levelText;
}

function renderHeroPanel(fx = null) {
  if (!heroPanelEl) return;

  // Q2: в режиме наблюдателя панель героя показывает активного игрока текущего хода
  // (state.currentPlayerId, фолбэк — первый игрок из state.players), а не null.
  const targetPlayerId =
    isSpectator && state
      ? state.currentPlayerId ||
        (Array.isArray(state.players) && state.players[0] && state.players[0].id) ||
        null
      : myPlayerId;
  const view = getHeroView(state, targetPlayerId);
  const playerColors = playerColorMap(state);
  const mePlayer =
    state && Array.isArray(state.players)
      ? state.players.find((p) => p && p.id === targetPlayerId)
      : null;
  const artifactView = getHeroArtifactsView(mePlayer && mePlayer.hero);

  // Тексты и армию обновляем только при изменении данных, чтобы не перестраивать
  // DOM на каждом rAF-кадре проезда героя (state во время анимации уже финальный).
  const viewKey = JSON.stringify([
    getLanguage(),
    view.ready,
    view.playerId,
    playerColors[view.playerId] || null,
    view.gold,
    view.ownedMines,
    view.income,
    view.movePoints,
    view.level,
    view.xp,
    view.xpNext,
    view.hp,
    view.mana,
    view.manaMax,
    view.armyInBattle,
    artifactView.map((artifact) => artifact.id),
    view.skills.map((skill) => [skill.id, skill.rank]),
    view.army.map((stack) => [
      stack.type,
      stack.count,
      stack.hpBar ? [stack.hpBar.hp, stack.hpBar.max] : null,
    ]),
  ]);
  if (viewKey !== lastHeroViewKey) {
    lastHeroViewKey = viewKey;

    if (heroOwnerEl) {
      heroOwnerEl.textContent = view.playerId || '—';
      heroOwnerEl.className =
        'hero-owner ' +
        (view.playerId === 'p1'
          ? 'hero-owner--p1'
          : view.playerId === 'p2'
            ? 'hero-owner--p2'
            : 'hero-owner--none');
      styleHeroOwner(heroOwnerEl, view.playerId);
    }
    if (heroGoldEl) heroGoldEl.textContent = view.goldText;
    if (heroMinesEl) heroMinesEl.textContent = view.minesText;
    if (heroIncomeEl) heroIncomeEl.textContent = view.incomeText;
    if (heroMovePointsEl) heroMovePointsEl.textContent = view.movePointsText;
    // H2: уровень героя и его бонус к атаке/защите юнитов в бою
    if (heroLevelEl) heroLevelEl.textContent = view.levelText;
    if (heroBonusEl) heroBonusEl.textContent = view.bonusText || '—';
    // R1: шкала опыта героя и текст «Опыт: X / Y»
    if (heroXpFillEl) heroXpFillEl.style.width = `${view.xpPercent || 0}%`;
    if (heroXpTextEl) heroXpTextEl.textContent = view.xpText || '—';
    if (heroXpBarEl) {
      const xpBar = view.xpBar;
      heroXpBarEl.setAttribute('aria-valuenow', String(xpBar ? xpBar.value : 0));
      heroXpBarEl.setAttribute('aria-valuemax', String(xpBar ? xpBar.max : 0));
    }
    // M2: полученные артефакты и их постоянные эффекты
    if (heroArtifactsEl) {
      heroArtifactsEl.textContent = '';
      heroArtifactsEl.hidden = artifactView.length === 0;
      if (artifactView.length > 0) {
        const title = document.createElement('div');
        title.className = 'hero-artifacts-title';
        title.textContent = t('hero.artifacts');
        heroArtifactsEl.appendChild(title);
        for (const artifact of artifactView) {
          const item = document.createElement('div');
          item.className = 'hero-artifact';
          item.dataset.artifact = artifact.id;
          const name = document.createElement('span');
          name.className = 'hero-artifact-name';
          name.textContent = artifact.label;
          const effect = document.createElement('span');
          effect.className = 'hero-artifact-effect';
          effect.textContent = artifact.effect;
          item.appendChild(name);
          item.appendChild(effect);
          heroArtifactsEl.appendChild(item);
        }
      }
    }
    // S1: изученные навыки и их ступени
    if (heroSkillsEl && heroSkillsListEl) {
      if (heroSkillsTitleEl) heroSkillsTitleEl.textContent = t('hero.skills');
      heroSkillsListEl.textContent = '';
      heroSkillsEl.hidden = view.skills.length === 0;
      for (const skill of view.skills) {
        const badge = document.createElement('span');
        badge.className = 'hero-skill-badge';
        badge.dataset.skill = skill.id;
        badge.dataset.rank = String(skill.rank);
        const label = document.createElement('span');
        label.className = 'hero-skill-badge-name';
        label.textContent = skill.label;
        const rank = document.createElement('span');
        rank.className = 'hero-skill-badge-rank';
        rank.textContent = skill.rankLabel;
        badge.appendChild(label);
        badge.appendChild(rank);
        heroSkillsListEl.appendChild(badge);
      }
    }
    if (heroArmyTotalEl) heroArmyTotalEl.textContent = view.ready ? t('hero.total', { total: view.total }) : '';
    // Ступень G3: полоски HP и маны героя (S1: максимум маны с учётом Мудрости)
    paintStatBar(heroHpFillEl, heroHpBarEl, heroHpTextEl, view.hpBar, HERO_MAX_HP_HINT);
    paintStatBar(
      heroManaFillEl,
      heroManaBarEl,
      heroManaTextEl,
      view.manaBar,
      view.manaMax || HERO_MAX_MANA_HINT,
      'stat-bar-fill--mana'
    );

    if (heroArmyEl) {
      heroArmyEl.textContent = '';
      if (!view.ready) {
        const empty = document.createElement('div');
        empty.className = 'army-empty';
        empty.textContent = '—';
        heroArmyEl.appendChild(empty);
      } else if (view.armyEmpty) {
        const empty = document.createElement('div');
        empty.className = 'army-empty';
        empty.textContent = t('hero.armyEmpty');
        heroArmyEl.appendChild(empty);
      } else {
        for (const stack of view.army) {
          const item = document.createElement('div');
          item.className = 'army-item';
          const row = document.createElement('div');
          row.className = 'army-row';
          const name = document.createElement('span');
          name.className = 'army-name';
          // Ступень F2: мини-иконка стека перед названием (рамка — цветом игрока).
          const icon = document.createElement('canvas');
          icon.className = 'army-icon';
          icon.width = 24;
          icon.height = 24;
          icon.setAttribute('aria-hidden', 'true');
          renderUnitIcon(icon, stack.type, {
            owner: view.playerId,
            color: playerColors[view.playerId],
          });
          const label = document.createElement('span');
          label.className = 'army-label';
          label.textContent = stack.label;
          name.appendChild(icon);
          name.appendChild(label);
          const count = document.createElement('span');
          count.className = 'army-count';
          count.textContent = `×${stack.count}`;
          row.appendChild(name);
          row.appendChild(count);
          item.appendChild(row);
          // Ступень G3: полоска HP стека (в бою — доля от стартового размера стека)
          if (stack.hpBar) {
            const hpRow = document.createElement('div');
            hpRow.className = 'army-hp';
            const track = document.createElement('span');
            track.className = 'stat-bar-track';
            track.setAttribute('role', 'progressbar');
            track.setAttribute('aria-label', t('hero.stackHpAria', { label: stack.label }));
            track.setAttribute('aria-valuemin', '0');
            track.setAttribute('aria-valuemax', String(stack.hpBar.max));
            track.setAttribute('aria-valuenow', String(stack.hpBar.hp));
            const fill = document.createElement('span');
            fill.className = `stat-bar-fill stat-bar-fill--${stack.hpBar.level}`;
            fill.style.width = `${stack.hpBar.percent}%`;
            track.appendChild(fill);
            const text = document.createElement('span');
            text.className = 'army-hp-text';
            text.textContent = stack.hpBar.text;
            hpRow.appendChild(track);
            hpRow.appendChild(text);
            item.appendChild(hpRow);
          }
          heroArmyEl.appendChild(item);
        }
        if (view.armyInBattle) {
          const note = document.createElement('div');
          note.className = 'army-note';
          note.textContent = t('hero.armyInBattleNote');
          heroArmyEl.appendChild(note);
        }
      }
    }
  }

  // Портрет перерисовываем при смене игрока или его цвета (blue/red/green/gold).
  const portraitOwner = view.playerId || null;
  const portraitColor = portraitOwner ? playerColors[portraitOwner] : null;
  const portraitKey = portraitOwner ? `${portraitOwner}:${portraitColor}` : null;
  if (heroPortraitEl && lastHeroPortraitId !== portraitKey) {
    lastHeroPortraitId = portraitKey;
    renderHeroPortrait(heroPortraitEl, portraitOwner, portraitColor);
  }

  // Миникарта — каждый вызов: во время проезда героя fx.heroPos двигает маркер
  // синхронно с большой картой (без новых таймеров и без влияния на animationLock).
  if (minimapCanvas) {
    renderMinimap(minimapCanvas, state, myPlayerId, {
      heroPos: fx && fx.heroPos ? fx.heroPos : null,
      fog: fogView,
      camera, // H3: рамка окна камеры 16×12 на миникарте 24×18
    });
  }
}

// ---------------------------------------------------------------------------
// Ступень F, шаг F3: клиентский туман войны.
// Модель и сериализация — в public/fog.js; здесь память sessionStorage и снимок для рендера.
// Туман — только отображение: state и сервер не меняются, клики/ходы валидирует сервер.
// ---------------------------------------------------------------------------

function fogStorage() {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch (err) {
    // sessionStorage недоступен (приватный режим/политики) — туман живёт только в памяти.
    return null;
  }
}

function fogCellName(cell) {
  if (cell === FOG_STATE.visible) return 'visible';
  if (cell === FOG_STATE.explored) return 'explored';
  return 'unseen';
}

// Пересобрать снимок тумана по текущему state и памяти.
//   reset: новая партия (game_start) — память очищается, explored с нуля;
//   load:  реконнект/F5 (state_sync) — память читается из sessionStorage и дополняется;
//   иначе: обычное обновление state_update — память дополняется текущей видимостью.
// Ступень N2: наблюдателю туман не нужен вовсе — все клетки видны (revealAll),
// а память разведки в sessionStorage он не читает и не пишет (свой ключ ему не положен).
function updateFog({ load = false, reset = false } = {}) {
  if (!state || !state.map) {
    fogView = null;
    return;
  }
  if (isSpectator) {
    fogView = fogViewFor(state, myPlayerId, null, { revealAll: true });
    return;
  }
  if (!myPlayerId) {
    fogView = null;
    return;
  }
  const width = state.map.width;
  const height = state.map.height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    fogView = null;
    return;
  }
  const size = width * height;
  const key = fogStorageKey(roomId, myPlayerId);
  const storage = fogStorage();

  if (reset) {
    fogMemoryKey = key;
    fogExplored = new Uint8Array(size);
    fogSaved = '';
    clearFogMemory(storage, key);
  } else if (load || fogMemoryKey !== key || !fogExplored || fogExplored.length !== size) {
    const stored = loadFogMemory(storage, key, size);
    const prev =
      fogMemoryKey === key && fogExplored && fogExplored.length === size ? fogExplored : null;
    fogExplored = prev ? mergeExplored(prev, stored) : stored;
    fogMemoryKey = key;
  }

  fogExplored = mergeExplored(fogExplored, computeVisible(state, myPlayerId));
  const encoded = serializeExplored(fogExplored);
  if (encoded !== fogSaved) {
    saveFogMemory(storage, key, fogExplored);
    fogSaved = encoded;
  }
  fogView = fogViewFor(state, myPlayerId, fogExplored, { revealAll: gameOver });
}

// Отладочная сводка тумана (window.tbsDebug): счётчики клеток и ключ памяти.
function fogSummary() {
  if (!fogView || !fogView.cells) return null;
  let visible = 0;
  let explored = 0;
  let unseen = 0;
  for (let i = 0; i < fogView.cells.length; i++) {
    const c = fogView.cells[i];
    if (c === FOG_STATE.visible) visible += 1;
    else if (c === FOG_STATE.explored) explored += 1;
    else unseen += 1;
  }
  return {
    allVisible: Boolean(fogView.allVisible),
    visible,
    explored,
    unseen,
    storageKey: fogMemoryKey,
  };
}

// Ступень C/E5/F2: собираем fx для рендера = decor-слой + заклинание + hover
// (только без gate-анимации, если fx не передан) + туман войны + явный fx.
// В бою добавляем timeMs для idle-позы юнитов (при reducedMotion — 0, статичный кадр).
function collectFx(fx = null) {
  // Ступень E5: выбран режим заклинания — передаём в рендер боя список подходящих целей
  let spellFx = null;
  if (spellMode && state.phase === 'battle' && state.battle && !isAnimating) {
    const currentUnit = state.battle.units.find((u) => u.id === state.battle.currentUnitId);
    if (currentUnit && currentUnit.owner === myPlayerId) {
      spellFx = {
        spellTargets: {
          kind: SPELL_UI[spellMode].target,
          spell: spellMode,
          ids: state.battle.units.filter((u) => isSpellTarget(spellMode, u)).map((u) => u.id),
        },
      };
    }
  }

  const merged = Object.assign(
    {},
    decorFx || {},
    spellFx || {},
    hoverFx && !fx ? { hoverTile: hoverFx } : {},
    fogView ? { fog: fogView } : {},
    fx || {},
    { playerColors: playerColorMap(state) }
  );
  if (state.phase === 'battle' && state.battle && !Number.isFinite(merged.timeMs)) {
    merged.timeMs = reducedMotion ? 0 : now();
  }
  return Object.keys(merged).length > 0 ? merged : null;
}

// ---------------------------------------------------------------------------
// Ступень G3: резкая HD-графика — буферы канв под devicePixelRatio
// ---------------------------------------------------------------------------

// Логические размеры канв (как в index.html и в рендерах): карта 16×12 тайлов по 32 px,
// бой 8×6 клеток по 64 px, миникарта 160×120, портрет 96×96. Размеры буферов в пикселях
// устройства считает syncCanvasBuffer; рендеры и хит-тесты остаются в логических px.
function mapLogicalSize() {
  // H3: логическое окно карты фиксировано (16×12 тайлов = 512×384), камера показывает
  // срез мира 24×18; буфер канвы по-прежнему считается от этого окна и DPR.
  return { width: VIEW_WIDTH, height: VIEW_HEIGHT };
}

function battleLogicalSize() {
  const grid = state && state.battle && state.battle.grid;
  const cols = grid && Number.isInteger(grid.width) && grid.width > 0 ? grid.width : 8;
  const rows = grid && Number.isInteger(grid.height) && grid.height > 0 ? grid.height : 6;
  return { width: cols * BATTLE_CELL_SIZE, height: rows * BATTLE_CELL_SIZE };
}

// Ширина канвы в CSS-пикселях (0 — панель скрыта или канва ещё не разложена).
function cssWidthOf(canvas) {
  if (!canvas) return 0;
  if (Number.isFinite(canvas.clientWidth) && canvas.clientWidth > 0) return canvas.clientWidth;
  if (typeof canvas.getBoundingClientRect === 'function') {
    const rect = canvas.getBoundingClientRect();
    if (rect && rect.width > 0) return rect.width;
  }
  return 0;
}

// Пересобирает буферы всех канв под текущий devicePixelRatio и CSS-размер.
// Возвращает true, если хотя бы один буфер изменился (тогда нужна перерисовка кадра).
function syncCanvasBuffers() {
  const dpr = readDevicePixelRatio(window);
  const mapSize = mapLogicalSize();
  const battleSize = battleLogicalSize();
  let changed = false;
  const targets = [
    [mapCanvas, mapSize.width, mapSize.height],
    [battleCanvas, battleSize.width, battleSize.height],
    [minimapCanvas, MINIMAP_WIDTH, MINIMAP_HEIGHT],
    [heroPortraitEl, PORTRAIT_SIZE, PORTRAIT_SIZE],
  ];
  for (const [canvas, width, height] of targets) {
    if (!canvas) continue;
    const result = syncCanvasBuffer(canvas, width, height, dpr, cssWidthOf(canvas));
    if (result.changed) changed = true;
  }
  return changed;
}

// Сводка масштабов канв для живого смоука (window.tbsDebug.canvasScale).
function canvasScaleSummary() {
  const out = { dpr: readDevicePixelRatio(window) };
  const targets = [
    ['map', mapCanvas],
    ['battle', battleCanvas],
    ['minimap', minimapCanvas],
    ['portrait', heroPortraitEl],
  ];
  for (const [name, canvas] of targets) {
    if (!canvas) continue;
    const logical = logicalSizeOf(canvas);
    out[name] = {
      width: canvas.width,
      height: canvas.height,
      logicalWidth: logical.width,
      logicalHeight: logical.height,
      scale: canvasScaleOf(canvas, logical.width),
    };
  }
  return out;
}

// Ступень G3: смена размера окна/панели или devicePixelRatio → пересобрать буферы и
// перерисовать кадр. Обработчик троттлится через requestAnimationFrame.
let resizeRafId = null;

function handleCanvasResize() {
  const changed = syncCanvasBuffers();
  if (changed && state) renderAll(null);
}

function requestCanvasResize() {
  if (resizeRafId !== null) return;
  if (typeof requestAnimationFrame !== 'function') {
    handleCanvasResize();
    return;
  }
  resizeRafId = requestAnimationFrame(() => {
    resizeRafId = null;
    handleCanvasResize();
  });
}

// DPR может смениться на лету (окно перетащили на другой монитор) — пересоздаём media-запрос.
function watchDevicePixelRatio() {
  if (typeof window.matchMedia !== 'function') return;
  const query = window.matchMedia(`(resolution: ${readDevicePixelRatio(window)}dppx)`);
  if (query && typeof query.addEventListener === 'function') {
    query.addEventListener('change', () => {
      watchDevicePixelRatio();
      requestCanvasResize();
    });
  }
}

// Подписка на ресайз окна, ресайз панелей (ResizeObserver) и смену DPR (matchMedia).
function watchCanvasScale() {
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('resize', requestCanvasResize);
  }
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(() => requestCanvasResize());
    for (const el of [mapPanel, battlePanel, minimapCanvas, heroPortraitEl]) {
      if (el) observer.observe(el);
    }
  }
  watchDevicePixelRatio();
}

// Переключение панелей по фазе и полная перерисовка.
// fx — необязательные параметры анимации для renderMap / renderBattle.
function renderAll(fx = null) {
  if (!state) return;

  // H3: автоследование камеры за своим героем (если не включён свободный обзор).
  if (!cameraFree) camera = cameraForHero(state, myPlayerId);

  renderStatus();
  renderBattleOrder();
  renderHeroPanel(fx);
  // H2: панель выбора награды открытого сундука (показывается/скрывается по state.pendingReward)
  renderRewardPanel();

  const outFx = collectFx(fx);

  if (state.phase === 'battle' && state.battle) {
    mapPanel.style.display = 'none';
    battlePanel.style.display = '';
    // Ступень J3: в бою городские кнопки под сценой скрыты (CSS body.battle-phase #action-bar)
    if (document.body) document.body.classList.add('battle-phase');
    // Ступень U1: в бою мобильная шторка города закрывается.
    if (townSheetOpen) setTownSheetOpen(false);
    lastBattle = state.battle;
    // Ступень G3: панель боя только что показана — буфер под её CSS-размер и DPR
    syncCanvasBuffers();
    renderBattle(battleCanvas, state.battle, myPlayerId, outFx || undefined);
  } else {
    battlePanel.style.display = 'none';
    mapPanel.style.display = '';
    if (document.body) document.body.classList.remove('battle-phase');
    lastBattle = state.battle || null;
    // Ступень G3: буфер карты под её CSS-размер и DPR
    syncCanvasBuffers();
    renderMap(mapCanvas, state, myPlayerId, Object.assign({}, outFx || {}, { camera }));
  }

  // Ступень F2: в бою (без активных анимаций) запускаем/поддерживаем ambient idle-цикл.
  syncIdleLoop();
}

// Координаты клика в ЛОГИЧЕСКИХ пикселях canvas (ступень G3: буфер может быть увеличен под
// devicePixelRatio, а CSS-размер растянут; рендеры и хит-тесты работают в логических px).
function canvasPoint(canvas, event) {
  const rect = canvas.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  const logical = logicalSizeOf(canvas);
  const logicalWidth = logical.width > 0 ? logical.width : canvas.width;
  const logicalHeight = logical.height > 0 ? logical.height : canvas.height;
  const scaleX = logicalWidth / rect.width;
  const scaleY = logicalHeight / rect.height;
  return {
    px: (event.clientX - rect.left) * scaleX,
    py: (event.clientY - rect.top) * scaleY,
  };
}

// Текущий юнит боя, если сейчас ход моего игрока (UI-хинт, не спамим отказы).
function myBattleUnit() {
  if (isAnimating || gameOver || isSpectator || !state || state.phase !== 'battle' || !state.battle) return null;
  const currentUnit = state.battle.units.find((u) => u.id === state.battle.currentUnitId);
  if (!currentUnit || currentUnit.owner !== myPlayerId) return null;
  return currentUnit;
}

// Действия на карте доступны только в свой ход в фазе adventure и не во время анимации.
// По gold кнопки не дизейблим: решение о цене и отказах принимает сервер.
// H2: пока приз открытого сундука не выбран, прочие действия карты недоступны.
function canActInAdventure() {
  if (isAnimating || gameOver || isSpectator || !state || state.phase !== 'adventure') return false;
  if (state.pendingReward) return false;
  return state.currentPlayerId === myPlayerId;
}

// H2: выбор награды сундука доступен своему игроку в его ход в фазе adventure
// и только пока state.pendingReward не выбран (правила проверяет сервер).
function canChooseReward() {
  if (isAnimating || gameOver || isSpectator || !state || state.phase !== 'adventure') return false;
  if (state.currentPlayerId !== myPlayerId) return false;
  const reward = state.pendingReward;
  return Boolean(reward && reward.playerId === myPlayerId);
}

// H2: кнопки выбора награды сундука → action { type: 'choose_chest_reward', reward }
function chooseChestReward(reward) {
  if (!canChooseReward()) return;
  playSfx('click');
  socket.emit('action', { roomId, action: { type: 'choose_chest_reward', reward } });
}

// S1: выбор навыка при повышении уровня → action { type: 'choose_skill', skill }
function chooseSkill(skill) {
  if (!canChooseReward()) return;
  const reward = state && state.pendingReward;
  if (!reward || reward.type !== 'level_up') return;
  playSfx('click');
  socket.emit('action', { roomId, action: { type: 'choose_skill', skill } });
}

if (rewardGoldBtn) {
  rewardGoldBtn.addEventListener('click', () => chooseChestReward('gold'));
}

if (rewardLevelBtn) {
  rewardLevelBtn.addEventListener('click', () => chooseChestReward('level'));
}

// Кнопка End turn: в фазе боя, в чужой ход и после конца игры не отправляем.
endTurnBtn.addEventListener('click', () => {
  if (!canActInAdventure()) return;
  playSfx('click');
  socket.emit('action', { roomId, action: { type: 'end_turn' } });
});

// Build Barracks → action { type: "build_barracks" }
buildBarracksBtn.addEventListener('click', () => {
  if (!canActInAdventure()) return;
  playSfx('click');
  socket.emit('action', { roomId, action: { type: 'build_barracks' } });
});

// M3: Гильдия магов → action { type: "build_mage_guild" }
if (buildMageGuildBtn) {
  buildMageGuildBtn.addEventListener('click', () => {
    if (!canActInAdventure()) return;
    playSfx('click');
    socket.emit('action', { roomId, action: { type: 'build_mage_guild' } });
  });
}

// Recruit pikeman → action { type: "recruit_pikeman" }
recruitPikemanBtn.addEventListener('click', () => {
  if (!canActInAdventure()) return;
  playSfx('click');
  socket.emit('action', { roomId, action: { type: 'recruit_pikeman' } });
});

// H3: перетаскивание карты (камера) и обзор по клику на миникарту.
// Порог отделяет клик move_hero от панорамирования; при перетаскивании открывается
// свободный обзор (cameraFree), который сбрасывается на следующем обновлении state.
mapCanvas.addEventListener('pointerdown', (event) => {
  if (!state || state.phase !== 'adventure') return;
  if (event.button !== undefined && event.button !== 0) return;
  mapDrag = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    camX: camera.x,
    camY: camera.y,
    moved: false,
  };
  suppressMapClick = false;
});

window.addEventListener('pointermove', (event) => {
  if (!mapDrag || event.pointerId !== mapDrag.pointerId) return;
  if (!state || !state.map) return;
  const start = canvasPoint(mapCanvas, { clientX: mapDrag.startX, clientY: mapDrag.startY });
  const current = canvasPoint(mapCanvas, event);
  if (!start || !current) return;
  const dx = current.px - start.px;
  const dy = current.py - start.py;
  if (!mapDrag.moved && Math.hypot(dx, dy) < MAP_DRAG_THRESHOLD) return;
  mapDrag.moved = true;
  cameraFree = true;
  camera = clampCamera({ x: mapDrag.camX - dx, y: mapDrag.camY - dy }, state.map);
  renderAll();
});

function endMapDrag(event) {
  if (!mapDrag || event.pointerId !== mapDrag.pointerId) return;
  suppressMapClick = mapDrag.moved;
  mapDrag = null;
}
window.addEventListener('pointerup', endMapDrag);
window.addEventListener('pointercancel', endMapDrag);

function handleMinimapClick(event) {
  if (!state || !state.map || !minimapCanvas) return;
  const point = canvasPoint(minimapCanvas, event);
  if (!point) return;
  const map = state.map;
  const tw = MINIMAP_WIDTH / map.width;
  const th = MINIMAP_HEIGHT / map.height;
  const tx = Math.floor(point.px / tw);
  const ty = Math.floor(point.py / th);
  if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) return;
  cameraFree = true;
  camera = clampCamera(
    {
      x: (tx + 0.5) * TILE_SIZE - VIEW_WIDTH / 2,
      y: (ty + 0.5) * TILE_SIZE - VIEW_HEIGHT / 2,
    },
    map
  );
  renderAll();
}

if (minimapCanvas) {
  minimapCanvas.addEventListener('click', handleMinimapClick);
}

// Клик по карте → move_hero. Окончательную проверку делает сервер.
mapCanvas.addEventListener('click', (event) => {
  if (suppressMapClick) {
    suppressMapClick = false;
    return;
  }
  if (isAnimating || gameOver || state === null || state.phase !== 'adventure') return;
  if (state.currentPlayerId !== myPlayerId) return;
  // H2: пока не выбран приз открытого сундука, герой не ходит (сервер ответит reward_pending)
  if (state.pendingReward) return;

  const point = canvasPoint(mapCanvas, event);
  if (!point) return;

  const tileX = Math.floor((point.px + camera.x) / TILE_SIZE);
  const tileY = Math.floor((point.py + camera.y) / TILE_SIZE);
  if (tileX < 0 || tileY < 0 || tileX >= state.map.width || tileY >= state.map.height) return;

  playSfx('click');
  socket.emit('action', { roomId, action: { type: 'move_hero', to: { x: tileX, y: tileY } } });
});

// Клик по полю боя: по врагу → attack, по пустой клетке → move, по своему юниту → ничего.
battleCanvas.addEventListener('click', (event) => {
  const currentUnit = myBattleUnit();
  if (!currentUnit) return;

  const point = canvasPoint(battleCanvas, event);
  if (!point) return;

  const tileX = Math.floor(point.px / BATTLE_CELL_SIZE);
  const tileY = Math.floor(point.py / BATTLE_CELL_SIZE);

  const target = state.battle.units.find((u) => u.pos.x === tileX && u.pos.y === tileY);

  // Ступень D/E5: режим заклинания — клик по подходящей цели кастует (враг для fireball,
  // свой стек для heal), клик мимо отменяет режим.
  if (spellMode) {
    const mode = spellMode;
    spellMode = null;
    if (isSpellTarget(mode, target)) {
      playSfx('click');
      socket.emit('battle_action', {
        roomId,
        action: { type: 'spell', unitId: currentUnit.id, spell: mode, targetId: target.id },
      });
    } else {
      log(t('battle.spellCancelled', { spell: t(SPELL_KEYS[mode] || 'spell.fireball') }));
      renderAll();
    }
    return;
  }

  if (target) {
    if (target.owner !== myPlayerId) {
      playSfx('click');
      socket.emit('battle_action', {
        roomId,
        action: { type: 'attack', unitId: currentUnit.id, targetId: target.id },
      });
    }
    return;
  }

  playSfx('click');
  socket.emit('battle_action', {
    roomId,
    action: { type: 'move', unitId: currentUnit.id, to: { x: tileX, y: tileY } },
  });
});

// Кнопка Wait: ждать может только текущий юнит моего игрока.
waitBtn.addEventListener('click', () => {
  const currentUnit = myBattleUnit();
  if (!currentUnit) return;
  playSfx('click');
  socket.emit('battle_action', { roomId, action: { type: 'wait', unitId: currentUnit.id } });
});

// Ступень G2: кнопка «Оборона» — +2 к защите до начала следующего хода этого отряда.
// Правила (+2, срок действия) проверяет сервер в applyDefend.
if (defendBtn) {
  defendBtn.addEventListener('click', () => {
    const currentUnit = myBattleUnit();
    if (!currentUnit) return;
    playSfx('click');
    socket.emit('battle_action', { roomId, action: { type: 'defend', unitId: currentUnit.id } });
  });
}

// Ступень D/E5: кнопки заклинаний — включают/выключают режим выбора цели.
// Кастует только текущий юнит моего игрока и только если хватает маны (сервер проверит сам).
function toggleSpellMode(name) {
  const currentUnit = myBattleUnit();
  if (!currentUnit) return;
  const info = SPELL_UI[name];
  if (!info) return;
  const battle = state && state.battle ? state.battle : null;
  const mana = battle && battle.mana ? battle.mana[myPlayerId] : null;
  if (typeof mana !== 'number' || mana < info.cost) return;
  if (info.requiresMageGuild && !hasMageGuild(battle)) return;
  playSfx('click');
  spellMode = spellMode === name ? null : name;
  renderAll();
}

if (spellBtn) {
  spellBtn.addEventListener('click', () => toggleSpellMode('fireball'));
}

if (healBtn) {
  healBtn.addEventListener('click', () => toggleSpellMode('heal'));
}

if (lightningBtn) {
  lightningBtn.addEventListener('click', () => toggleSpellMode('lightning'));
}

if (hasteBtn) {
  hasteBtn.addEventListener('click', () => toggleSpellMode('haste'));
}

// Ступень D: найм стрелка → action { type: recruit_archer }
if (recruitArcherBtn) {
  recruitArcherBtn.addEventListener('click', () => {
    if (!canActInAdventure()) return;
    playSfx('click');
    socket.emit('action', { roomId, action: { type: 'recruit_archer' } });
  });
}

// H1: найм кавалерии и мага → action { type: recruit_cavalry | recruit_mage }
if (recruitCavalryBtn) {
  recruitCavalryBtn.addEventListener('click', () => {
    if (!canActInAdventure()) return;
    playSfx('click');
    socket.emit('action', { roomId, action: { type: 'recruit_cavalry' } });
  });
}

if (recruitMageBtn) {
  recruitMageBtn.addEventListener('click', () => {
    if (!canActInAdventure()) return;
    playSfx('click');
    socket.emit('action', { roomId, action: { type: 'recruit_mage' } });
  });
}

// Ступень C: hover-подсказки и курсор
mapCanvas.addEventListener('mousemove', handleMapHover);
mapCanvas.addEventListener('mouseleave', clearHover);
battleCanvas.addEventListener('mousemove', handleBattleHover);
battleCanvas.addEventListener('mouseleave', clearHover);

// ---------------------------------------------------------------------------
// Ступень G4: стартовое лобби (код комнаты, ссылка-приглашение, цвет знамени)
// ---------------------------------------------------------------------------

let lobbyOpen = true;            // экран лобби открыт (игровые панели скрыты) до game_start
let lobbyWaiting = true;         // ждём второго игрока
let roomColors = { p1: null, p2: null }; // цвета из комнаты (null — игрок ещё не вошёл)
let pendingColor = null;         // цвет, выбранный до входа в комнату
let joinedRoomId = '';           // комната, в которую этим сокетом уже отправлен join_room
let lobbyNotice = '';            // H3: текст отказа комнаты, который не перетирают общие подсказки
// Ступень I3: партия против бота p2 (режим «Против ИИ»): join_room уходит с vsAi: true,
// статус подписывает ход бота, кнопка рестарта называется «Реванш».
let vsAiMode = false;
// Ступень J1/L1: русская константа сохранена для совместимости; фактический показ идёт
// через t('lobby.defaultHint') (ru — этот же текст, en — перевод).
const DEFAULT_LOBBY_HINT = 'Выберите цвет знамени и создайте комнату или войдите по коду.';

// Ступень K1: статистика партий внизу лобби (stats_update при подключении и после партии).
let lobbyStats = { totalFinished: 0, pvpFinished: 0, aiHumanWins: 0, aiBotWins: 0, activeRooms: 0 };

// Безопасное целое для плашки: мусор и отрицательные значения показываем как 0.
function statsCount(value) {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

// Текст плашки: «Сыграно партий: X · Побед над ИИ: Y · Активных комнат: Z» (ключ lobby.stats).
function formatLobbyStats(snapshot) {
  const s = snapshot && typeof snapshot === 'object' ? snapshot : {};
  // Ступень L1: русская ветка дословно повторяет прежний шаблон K1 (его проверяет
  // старый test/stats.test.js), английская — из общего словаря i18n.
  if (getLanguage() === 'ru') {
    return (
      `Сыграно партий: ${statsCount(s.totalFinished)} · ` +
      `Побед над ИИ: ${statsCount(s.aiHumanWins)} · ` +
      `Активных комнат: ${statsCount(s.activeRooms)}`
    );
  }
  return t('lobby.stats', {
    total: statsCount(s.totalFinished),
    aiWins: statsCount(s.aiHumanWins),
    activeRooms: statsCount(s.activeRooms),
  });
}

// Ступень N1: расширенная сводка статистики (лидер по цветам и средняя длина партии).
// Порядок палитры совпадает с COLOR_KEYS в server/stats.js (при равенстве побед — первый).
const STATS_COLOR_ORDER = ['blue', 'red', 'green', 'gold'];

// Лидер по цветам знамён: максимум побед; нет побед — пустая строка (в сводке будет «—»).
function statsLeaderColor(snapshot) {
  const s = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const wins = s.winsByColor && typeof s.winsByColor === 'object' ? s.winsByColor : {};
  let best = '';
  let bestCount = 0;
  for (const color of STATS_COLOR_ORDER) {
    const count = statsCount(wins[color]);
    if (count > bestCount) {
      best = color;
      bestCount = count;
    }
  }
  return best;
}

// Ступень T3 (доработка): сумма побед по всем цветам знамён — знаменатель доли лидера
// («Синий · 4 из 7»). Партии с победой монстра в winsByColor не попадают.
function statsColorWins(snapshot) {
  const s = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const wins = s.winsByColor && typeof s.winsByColor === 'object' ? s.winsByColor : {};
  let total = 0;
  for (const color of STATS_COLOR_ORDER) total += statsCount(wins[color]);
  return total;
}

// Средняя длина партии: берём avgTurns сервера, а для старых payload'ов без поля
// пересчитываем по totalTurns / totalFinished (при totalFinished = 0 — 0).
function statsAvgTurns(snapshot) {
  const s = snapshot && typeof snapshot === 'object' ? snapshot : {};
  if (Number.isFinite(s.avgTurns) && s.avgTurns >= 0) return s.avgTurns;
  const finished = statsCount(s.totalFinished);
  if (finished <= 0) return 0;
  return Math.round((statsCount(s.totalTurns) / finished) * 10) / 10;
}

// Текст расширенной сводки (RU/EN через ключ lobby.statsExtra): лидер по цветам + средняя длина.
function formatLobbyStatsExtra(snapshot) {
  const s = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const leader = statsLeaderColor(s);
  const finished = statsCount(s.totalFinished);
  const avg = statsAvgTurns(s);
  return t('lobby.statsExtra', {
    leader: leader ? t(`color.${leader}`) : t('lobby.noData'),
    avgTurns: finished > 0 ? avg.toFixed(1) : t('lobby.noData'),
  });
}

// Ступень T3: сколько побед над ИИ нужно на один уровень профиля в лобби.
const LOBBY_PROFILE_LEVEL_WINS = 3;

// Уровень профиля в лобби: 1 + победы над ИИ / 3. Декоративный прогресс шапки профиля,
// на правила партии он не влияет (источник истины — сервер).
function lobbyProfileLevel(snapshot) {
  const s = snapshot && typeof snapshot === 'object' ? snapshot : {};
  return 1 + Math.floor(statsCount(s.aiHumanWins) / LOBBY_PROFILE_LEVEL_WINS);
}

// Безопасно обновить текст элемента по id (карточки статистики и шапка профиля).
function setLobbyTextById(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

// Ступень T3: компактные карточки статистики, бейдж лидера по цветам и уровень профиля.
// Цифры сходятся: Сыграно = PvP + Побед над ИИ + Поражений от ИИ (aiHumanWins + aiBotWins).
function renderLobbyStatCards() {
  const s = lobbyStats && typeof lobbyStats === 'object' ? lobbyStats : {};
  const finished = statsCount(s.totalFinished);
  const avg = statsAvgTurns(s);
  const wins = s.winsByColor && typeof s.winsByColor === 'object' ? s.winsByColor : {};
  setLobbyTextById(LOBBY_STAT_IDS.played, String(statsCount(s.totalFinished)));
  setLobbyTextById(LOBBY_STAT_IDS.aiWins, String(statsCount(s.aiHumanWins)));
  setLobbyTextById(LOBBY_STAT_IDS.aiLosses, String(statsCount(s.aiBotWins)));
  // Ступень T3 (доработка): средняя длина — с единицей измерения («13.8 ходов»).
  setLobbyTextById(
    LOBBY_STAT_IDS.avg,
    finished > 0 ? t('lobby.turnsValue', { value: avg.toFixed(1) }) : t('lobby.noData')
  );
  // Ступень T3 (доработка): лидер по цветам с долей побед («Синий · 4 из 7»).
  const leader = statsLeaderColor(s);
  setLobbyTextById(
    LOBBY_STAT_IDS.leader,
    leader
      ? t('lobby.leaderShare', {
          color: colorLabel(leader),
          wins: statsCount(wins[leader]),
          total: statsColorWins(s),
        })
      : t('lobby.noData')
  );
  setLobbyTextById(LOBBY_STAT_IDS.level, t('lobby.profileLevel', { level: lobbyProfileLevel(s) }));
}

function renderLobbyStats() {
  if (!lobbyStatsEl) return;
  lobbyStatsEl.textContent = formatLobbyStats(lobbyStats);
  if (lobbyStatsExtraEl) lobbyStatsExtraEl.textContent = formatLobbyStatsExtra(lobbyStats);
  // Ступень T3: те же данные в компактных карточках, бейдже лидера и шапке профиля.
  renderLobbyStatCards();
  // Ступень N2: список идущих партий живёт в том же stats_update (обработчик не менялся).
  renderLobbyRooms();
}

// ---------------------------------------------------------------------------
// Ступень N2: список идущих партий в лобби и лёгкий опрос /api/stats
// ---------------------------------------------------------------------------

// Опрос идёт только пока открыто лобби, игрок не в комнате и вкладка видима.
const LOBBY_ROOMS_POLL_MS = 5000;
let lobbyPollTimer = null;
let lobbyPollBusy = false;

// Ступень T3: цвет-точка с подписью в карточке идущей партии.
function lobbyRoomColorChip(color) {
  const chip = document.createElement('span');
  chip.className = 'lobby-room-color';
  if (color) {
    const dot = document.createElement('i');
    dot.className = 'lobby-room-dot';
    dot.dataset.color = color;
    dot.setAttribute('aria-hidden', 'true');
    chip.appendChild(dot);
    chip.appendChild(document.createTextNode(colorLabel(color)));
  } else {
    chip.classList.add('lobby-room-color--none');
    chip.textContent = t('lobby.colorNotChosen');
  }
  return chip;
}

// Ступень T3: компактный тег карточки идущей партии (режим, ход, фаза боя).
function lobbyRoomTag(text, modifier) {
  const tag = document.createElement('span');
  tag.className = modifier ? `lobby-room-tag lobby-room-tag--${modifier}` : 'lobby-room-tag';
  tag.textContent = text;
  return tag;
}

// Одна карточка списка: код плашкой, теги, цвета знамён и кнопка «Смотреть».
function lobbyRoomRow(entry) {
  const row = document.createElement('div');
  row.className = 'lobby-room';
  const info = entry && typeof entry === 'object' ? entry : {};
  const code = typeof info.roomId === 'string' ? info.roomId : '';
  const colors = info.colors && typeof info.colors === 'object' ? info.colors : {};

  const head = document.createElement('div');
  head.className = 'lobby-room-head';

  const codeEl = document.createElement('span');
  codeEl.className = 'lobby-room-code';
  codeEl.textContent = code;
  head.appendChild(codeEl);

  const tagsEl = document.createElement('span');
  tagsEl.className = 'lobby-room-tags';
  // Ступень T2: в AI-партии рядом с режимом показываем сложность бота.
  if (info.vsAi === true) {
    tagsEl.appendChild(
      lobbyRoomTag(
        info.difficulty
          ? t('lobby.liveVsAiDifficulty', { difficulty: aiDifficultyName(info.difficulty) })
          : t('lobby.liveVsAi'),
        'ai'
      )
    );
  }
  if (info.phase === 'battle') tagsEl.appendChild(lobbyRoomTag(t('battle.title'), 'battle'));
  if (Number.isFinite(info.turnNumber)) {
    tagsEl.appendChild(lobbyRoomTag(t('lobby.liveTurn', { turn: info.turnNumber }), 'turn'));
  }
  head.appendChild(tagsEl);
  row.appendChild(head);

  const metaEl = document.createElement('span');
  metaEl.className = 'lobby-room-meta';
  metaEl.appendChild(lobbyRoomColorChip(colors.p1));
  const vsEl = document.createElement('span');
  vsEl.className = 'lobby-room-vs';
  vsEl.setAttribute('aria-hidden', 'true');
  vsEl.textContent = '—';
  metaEl.appendChild(vsEl);
  metaEl.appendChild(lobbyRoomColorChip(colors.p2));
  row.appendChild(metaEl);

  const watchBtn = document.createElement('button');
  watchBtn.type = 'button';
  watchBtn.className = 'lobby-room-watch';
  watchBtn.dataset.room = code;
  watchBtn.textContent = t('lobby.watch');
  row.appendChild(watchBtn);
  return row;
}

// Перерисовать список идущих партий из lobbyStats.liveRooms (сервер отдаёт только
// запущенные комнаты с фазой не gameOver). Пустой список прячет весь блок.
function renderLobbyRooms() {
  if (!lobbyRoomsEl) return;
  const list = Array.isArray(lobbyStats.liveRooms) ? lobbyStats.liveRooms : [];
  lobbyRoomsEl.textContent = '';
  let liveCount = 0;
  for (const entry of list) {
    if (!entry || typeof entry !== 'object' || typeof entry.roomId !== 'string') continue;
    lobbyRoomsEl.appendChild(lobbyRoomRow(entry));
    liveCount += 1;
  }
  // Ступень T3 (доработка): счётчик идущих партий (liveRooms.length) в заголовке блока.
  setLobbyTextById(LOBBY_STAT_IDS.roomsCount, String(liveCount));
  if (lobbyRoomsWrapEl) lobbyRoomsWrapEl.hidden = liveCount === 0;
}

// Один запрос GET /api/stats (без новых событий протокола): тот же payload, что в stats_update.
async function pollLobbyStats() {
  if (lobbyPollBusy) return;
  lobbyPollBusy = true;
  try {
    const res = await fetch('/api/stats', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (data && typeof data === 'object' && !roomId && lobbyOpen) {
      lobbyStats = data;
      renderLobbyStats();
    }
  } catch (err) {
    /* сеть недоступна — попробуем на следующем тике */
  } finally {
    lobbyPollBusy = false;
  }
}

function stopLobbyPoll() {
  if (!lobbyPollTimer) return;
  clearInterval(lobbyPollTimer);
  lobbyPollTimer = null;
}

// Запустить/остановить опрос по состоянию экрана (лобби открыто, комнаты нет, вкладка видима).
function syncLobbyPoll() {
  const hidden = typeof document !== 'undefined' && document.hidden === true;
  const need = lobbyOpen && !roomId && !hidden;
  if (!need) {
    stopLobbyPoll();
    return;
  }
  if (lobbyPollTimer) return;
  lobbyPollTimer = setInterval(pollLobbyStats, LOBBY_ROOMS_POLL_MS);
  pollLobbyStats();
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => syncLobbyPoll());
}

// Общая подсказка лобби. Пока показан отказ комнаты (lobbyNotice), она не перетирает его.
// Ступень L1: подсказки хранятся функциями () => t(...), чтобы при смене языка текст
// пересчитывался на новом языке (с сохранением причины/параметров).
let lobbyHintFn = () => t('lobby.defaultHint');
let lobbyNoticeFn = null;
function asHintFn(value, fallback) {
  if (typeof value === 'function') return value;
  if (typeof value === 'string' && value !== '') return () => value;
  return fallback;
}
function refreshLobbyHint() {
  if (!lobbyHintEl) return;
  const fn = lobbyNoticeFn || lobbyHintFn;
  const text = fn ? fn() : '';
  lobbyHintEl.textContent = text;
  // Ступень T3: дежурная подсказка (дублировала элементы управления) не показывается —
  // блок занимает место только когда есть сообщение (выбран цвет, ожидание, отказ).
  const idle = !lobbyNoticeFn && (!text || text === t('lobby.defaultHint'));
  lobbyHintEl.dataset.state = idle ? 'idle' : 'active';
  lobbyNotice = lobbyNoticeFn ? text : '';
}
function setLobbyHint(value) {
  // Ступень L1: удержание отказа проверяется и по прежней строке lobbyNotice (её ждёт
  // старый статический тест), и по функции отказа lobbyNoticeFn.
  if (lobbyNotice) return;
  if (lobbyNoticeFn) return;
  lobbyHintFn = asHintFn(value, () => t('lobby.defaultHint'));
  refreshLobbyHint();
}

// Принудительно показать подсказку и снять удержание отказа (новый вход/новая комната).
function showLobbyHint(value) {
  lobbyNotice = '';
  lobbyNoticeFn = null;
  lobbyHintFn = asHintFn(value, () => t('lobby.defaultHint'));
  refreshLobbyHint();
}

// H3: отказ комнаты (уже идёт / заполнена) держим, пока игрок не изменит код или не войдёт в другую.
function showLobbyRejection(value) {
  lobbyNoticeFn = asHintFn(value, () => '');
  refreshLobbyHint();
}

// Ожидание соперника в комнате roomId: в RU — прежняя строка (её ждёт старый статический
// тест), в EN — перевод; в обоих случаях в lobbyHintFn кладётся функция пересчёта,
// чтобы при смене языка текст обновился без потери комнаты.
function showWaitingRoomHint() {
  const hintFn = () => t('lobby.waitingRoom', { room: roomId });
  if (getLanguage() === 'ru') {
    showLobbyHint(`Комната ${roomId}: ожидание соперника…`);
    lobbyHintFn = hintFn;
  } else {
    showLobbyHint(hintFn);
  }
}

// H3: убрать ?room=... из адресной строки без перезагрузки (после отказа комнаты).
function clearRoomQuery() {
  try {
    if (!window.history || typeof window.history.replaceState !== 'function') return;
    window.history.replaceState(null, '', stripRoomFromLocation(window.location));
  } catch (err) {
    /* ignore */
  }
}

// Показать/скрыть экран лобби: пока он открыт, игровые панели прячет CSS (body.lobby-open).
function setLobbyOpen(open) {
  lobbyOpen = Boolean(open);
  if (document.body) document.body.classList.toggle('lobby-open', lobbyOpen);
  if (lobbyEl) lobbyEl.style.display = lobbyOpen ? '' : 'none';
  if (lobbyOpen) renderLobby();
  // Ступень N2: опрос /api/stats нужен только на открытом лобби без комнаты.
  syncLobbyPoll();
  // Ступень O1: цикл частиц фона живёт только в открытом лобби; при setLobbyOpen(false)
  // (вход в партию или режим наблюдателя) он полностью останавливается.
  syncLobbyParticles();
  // Ступень U1: при возврате в лобби мобильная шторка города закрывается.
  if (lobbyOpen && townSheetOpen) setTownSheetOpen(false);
}

// Форма ввода кода — пока комната не выбрана; блок ожидания — когда комната уже есть.
function renderLobby() {
  if (!lobbyEl) return;
  if (lobbyFormEl) lobbyFormEl.style.display = roomId ? 'none' : '';
  if (lobbyWaitingEl) lobbyWaitingEl.style.display = roomId ? '' : 'none';
  if (roomId) {
    const link = inviteUrl(window.location, roomId);
    if (lobbyCodeLabelEl) lobbyCodeLabelEl.textContent = roomId;
    if (lobbyInviteLinkEl) lobbyInviteLinkEl.value = link;
  }
  renderLobbyPalette();
  renderLobbyStats();
  // Ступень V1: бейдж профиля (ник, титул, ID) — из данных profile_update.
  renderProfileBadge();
  refreshLobbyHint();
  // Ступень O2: активная кнопка плотности частиц (aria-pressed) в переключателе лобби.
  updateLobbyParticleButtons();
  // Ступень T2: активная кнопка сложности ИИ (Новичок / Опытный / Ветеран).
  updateLobbyDifficultyButtons();
  // Ступень N2: список идущих партий обновляется опросом /api/stats, пока лобби открыто.
  syncLobbyPoll();
}

// Ступень L1: подпись цвета знамени из словаря (ru: Синий/…, en: Blue/…).
function colorLabel(color) {
  const key = 'color.' + color;
  if (hasKey(getLanguage(), key)) return t(key);
  return COLOR_LABELS[color] || color;
}

// Палитра: свой цвет подсвечен, цвет соперника заблокирован (disabled).
function renderLobbyPalette() {
  if (!lobbyPaletteEl) return;
  const view = paletteView(roomColors, myPlayerId);
  const selectedColor = view.myColor || pendingColor;
  // Ступень T3: герб в шапке профиля окрашивается в выбранный цвет знамени.
  if (lobbyProfileEl) lobbyProfileEl.dataset.color = selectedColor || 'blue';
  for (const button of lobbyPaletteEl.querySelectorAll('[data-color]')) {
    const color = button.dataset ? button.dataset.color : button.getAttribute('data-color');
    const swatch = view.swatches.find((item) => item.color === color);
    const selected = Boolean(selectedColor) && color === selectedColor;
    if (swatch) button.textContent = swatch.label;
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    button.classList.toggle('is-selected', selected);
    button.disabled = Boolean(swatch) && swatch.disabled && !selected;
  }
}

// Клик по палитре: до входа в комнату цвет запоминаем локально, после — шлём choose_color.
function chooseColorInLobby(color) {
  if (!color) return;
  if (!roomId) {
    pendingColor = color;
    setLobbyHint(() =>
      t('lobby.colorChosen', {
        color: hasKey(getLanguage(), 'color.' + color) ? t('color.' + color) : COLOR_LABELS[color] || color,
      })
    );
    renderLobbyPalette();
    return;
  }
  socket.emit('choose_color', { roomId, color });
}

// Код комнаты: два случайных байта из crypto (без генератора сессии).
function makeRoomCode() {
  const bytes = new Uint8Array(2);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    const stamp = Date.now();
    bytes[0] = Math.floor(stamp / 7) & 0xff;
    bytes[1] = stamp & 0xff;
  }
  return roomCodeFromBytes(Array.from(bytes));
}

// Один join_room на комнату для текущего сокета (после disconnect флаг сбрасывается).
function emitJoin() {
  if (!roomId || joinedRoomId === roomId) return;
  joinedRoomId = roomId;
  // Ступень N2: наблюдатель входит без слота игрока, сессии и цвета знамени.
  if (spectateMode) {
    socket.emit('join_room', { roomId, spectate: true, rulesVersion: 1 });
    return;
  }
  // Ступень I3: vsAi: true уходит только из режима «Против ИИ» (PvP-payload прежний).
  const payload = vsAiMode
    ? { roomId, sessionId: activeSessionId, vsAi: true }
    : { roomId, sessionId: activeSessionId };
  // Ступень T2: выбранная в лобби сложность ИИ уходит только в AI-режиме.
  if (vsAiMode) payload.difficulty = aiDifficulty;
  // M1: новый клиент явно запрашивает профиль m1 (Удача/Боевой дух); старые клиенты — base.
  payload.rulesVersion = 1;
  // Ступень P1: отмеченный чекбокс лобби просит случайную симметричную карту 24×18.
  if (lobbyRandomMapInput && lobbyRandomMapInput.checked) payload.randomMap = true;
  socket.emit('join_room', payload);
}

// Вход в комнату из лобби: нормализуем код, берём сессию этой комнаты и шлём join_room.
function enterRoom(rawCode) {
  const code = normalizeRoomCode(rawCode);
  if (!isValidRoomCode(code)) {
    setLobbyHint(() => t('lobby.invalidCode'));
    return;
  }
  roomId = code;
  joinedRoomId = '';
  activeSessionId = loadOrCreateSessionId(code);
  vsAiMode = false;
  lobbyWaiting = true;
  updateRoomLabel();
  setLobbyOpen(true);
  showWaitingRoomHint();
  emitJoin();
  if (pendingColor) socket.emit('choose_color', { roomId, color: pendingColor });
}

// Ступень I3: «Играть против ИИ» — новая комната сразу стартует с ботом p2
// (сервер занимает слот p2 ботом и отвечает room_joined { waiting: false } + game_start).
function enterAiRoom() {
  const code = makeRoomCode();
  if (lobbyCodeInput) lobbyCodeInput.value = code;
  roomId = code;
  joinedRoomId = '';
  activeSessionId = loadOrCreateSessionId(code);
  vsAiMode = true;
  lobbyWaiting = false;
  updateRoomLabel();
  setLobbyOpen(true);
  showLobbyHint(() => t('lobby.aiStarting'));
  emitJoin();
  if (pendingColor) socket.emit('choose_color', { roomId, color: pendingColor });
}

// Ступень N2: вход наблюдателем — по кнопке «Смотреть» в лобби или по ссылке ?room=...&spectate=1.
// Слот игрока и сессия не создаются: сервер отвечает room_joined { role: 'spectator' } + state_sync.
function enterSpectateRoom(rawCode) {
  const code = normalizeRoomCode(rawCode);
  if (!isValidRoomCode(code)) {
    setLobbyHint(() => t('lobby.invalidCode'));
    return;
  }
  roomId = code;
  joinedRoomId = '';
  spectateMode = true;
  vsAiMode = false;
  lobbyWaiting = false;
  updateRoomLabel();
  setLobbyOpen(true);
  showLobbyHint(() => t('spectator.connecting', { room: code }));
  emitJoin();
}

// Признак наблюдателя на body: CSS прячет игровые кнопки, панель награды и «Новую игру».
function setSpectatorBody(on) {
  if (document.body) document.body.classList.toggle('spectator', Boolean(on));
}

// Ступень N2: «Выйти в лобби» — снимаем роль зрителя и выходим из Socket.IO-комнаты.
// Слот игрока сервер не освобождает: зритель его и не занимал.
function leaveSpectate() {
  const watched = roomId;
  cancelActiveAnimation();
  hideBanner();
  hideGameOver();
  isSpectator = false;
  spectateMode = false;
  myPlayerId = null;
  state = null;
  prevState = null;
  lastActionId = null;
  lastBattle = null;
  spellMode = null;
  gameOver = false;
  roomId = '';
  joinedRoomId = '';
  lobbyWaiting = true;
  roomColors = { p1: null, p2: null };
  fogView = null;
  setSpectatorBody(false);
  if (watched) socket.emit('leave_spectate', { roomId: watched });
  clearRoomQuery();
  updateRoomLabel();
  setLobbyOpen(true);
  showLobbyHint(() => t('lobby.defaultHint'));
  renderStatus();
  renderHeroPanel();
}

// Ссылка-приглашение в буфер обмена (с фолбэком на выделение поля).
async function copyInviteLink() {
  const link = roomId ? inviteUrl(window.location, roomId) : '';
  if (!link) return;
  let copied = false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(link);
      copied = true;
    }
  } catch (err) {
    copied = false;
  }
  if (!copied && lobbyInviteLinkEl) {
    try {
      lobbyInviteLinkEl.focus();
      lobbyInviteLinkEl.select();
      copied = document.execCommand('copy');
    } catch (err) {
      copied = false;
    }
  }
  setLobbyHint(() => t(copied ? 'lobby.copied' : 'lobby.copyManual'));
}

// Экран победы/поражения: текст результата + кнопка «Новая игра».
function hideGameOver() {
  if (gameOverTextEl) gameOverTextEl.textContent = '';
  if (gameOverEl) gameOverEl.style.display = 'none';
}

// Кнопки и палитра лобби (клик по кнопкам цветов — через делегирование).
if (lobbyCreateBtn) {
  lobbyCreateBtn.addEventListener('click', () => {
    playSfx('click');
    const code = makeRoomCode();
    if (lobbyCodeInput) lobbyCodeInput.value = code;
    enterRoom(code);
  });
}

if (lobbyJoinBtn) {
  lobbyJoinBtn.addEventListener('click', () => {
    playSfx('click');
    enterRoom(lobbyCodeInput ? lobbyCodeInput.value : '');
  });
}

// Ступень I3: одиночная партия против бота p2 (создаёт комнату и сразу запускает её).
if (lobbyVsAiBtn) {
  lobbyVsAiBtn.addEventListener('click', () => {
    playSfx('click');
    enterAiRoom();
  });
}

if (lobbyCodeInput) {
  lobbyCodeInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    playSfx('click');
    enterRoom(lobbyCodeInput.value);
  });
  // H3: игрок изменил код — снимаем удержание отказа и возвращаем обычную подсказку.
  lobbyCodeInput.addEventListener('input', () => {
    if (!lobbyNoticeFn && !lobbyNotice) return;
    lobbyNotice = '';
    lobbyNoticeFn = null;
    lobbyHintFn = () => t('lobby.defaultHint');
    refreshLobbyHint();
  });
}

if (lobbyCopyBtn) {
  lobbyCopyBtn.addEventListener('click', () => {
    playSfx('click');
    copyInviteLink();
  });
}

if (lobbyPaletteEl) {
  lobbyPaletteEl.addEventListener('click', (event) => {
    const target =
      event.target && typeof event.target.closest === 'function'
        ? event.target.closest('[data-color]')
        : null;
    if (!target) return;
    const color = target.dataset ? target.dataset.color : null;
    playSfx('click');
    chooseColorInLobby(color);
  });
}

// Ступень N2: кнопка «Смотреть» в списке идущих партий — вход наблюдателем.
if (lobbyRoomsEl) {
  lobbyRoomsEl.addEventListener('click', (event) => {
    const target =
      event.target && typeof event.target.closest === 'function'
        ? event.target.closest('.lobby-room-watch')
        : null;
    if (!target) return;
    const code = target.dataset ? target.dataset.room : null;
    playSfx('click');
    enterSpectateRoom(code);
  });
}

// Ступень N2: «Выйти в лобби» из режима наблюдателя.
if (spectatorLeaveBtn) {
  spectatorLeaveBtn.addEventListener('click', () => {
    playSfx('click');
    leaveSpectate();
  });
}

// Кнопка «Новая игра» на экране победы/поражения: партию сбрасывает сервер.
if (restartBtn) {
  restartBtn.addEventListener('click', () => {
    if (!roomId) return;
    playSfx('click');
    socket.emit('restart_game', { roomId });
  });
}

// ---------------------------------------------------------------------------
// Ступень J2: встроенный экран правил (кнопка «Правила» в шапке)
// ---------------------------------------------------------------------------

function isRulesOpen() {
  return Boolean(rulesModalEl && !rulesModalEl.hidden);
}

function setRulesOpen(open) {
  if (!rulesModalEl) return;
  rulesModalEl.hidden = !open;
  if (document.body) document.body.classList.toggle('rules-open', Boolean(open));
  if (open && rulesCloseBtn && typeof rulesCloseBtn.focus === 'function') rulesCloseBtn.focus();
}

if (rulesBtn) {
  rulesBtn.addEventListener('click', () => {
    playSfx('click');
    setRulesOpen(rulesModalNext(isRulesOpen(), RULES_EVENTS.TOGGLE));
  });
}

if (rulesCloseBtn) {
  rulesCloseBtn.addEventListener('click', () => {
    playSfx('click');
    setRulesOpen(rulesModalNext(isRulesOpen(), RULES_EVENTS.CLOSE));
  });
}

if (rulesModalEl) {
  // Клик по затемнённому фону (или по кнопке «Понятно») закрывает окно; клик по карточке — нет.
  rulesModalEl.addEventListener('click', (event) => {
    if (!isRulesBackdropClick(event.target)) return;
    setRulesOpen(rulesModalNext(isRulesOpen(), RULES_EVENTS.BACKDROP));
  });
}

// Escape закрывает открытое окно правил — и в лобби, и во время партии.
document.addEventListener('keydown', (event) => {
  if (!isRulesOpen() || !isRulesEscape(event)) return;
  setRulesOpen(rulesModalNext(true, RULES_EVENTS.ESCAPE));
});

// ---------------------------------------------------------------------------
// Ступень V1: «Зал славы» — профиль полководца, 8 достижений и Доска почёта
// ---------------------------------------------------------------------------

function isProfileOpen() {
  return Boolean(profileModalEl && !profileModalEl.hidden);
}

function setProfileOpen(open) {
  if (!profileModalEl) return;
  profileModalEl.hidden = !open;
  if (document.body) document.body.classList.toggle('profile-open', Boolean(open));
  if (open) {
    renderProfileModal();
    if (profileCloseBtn && typeof profileCloseBtn.focus === 'function') profileCloseBtn.focus();
  }
}

// Подписи окна «Зал славы» из общего словаря i18n (ru/en) — вызывается из applyStaticLanguage.
function applyProfileTranslations() {
  if (!profileModalEl) return;
  const head = profileModalEl.querySelector('.modal-head h2');
  if (head) head.textContent = t('profile.hallTitle');
  const closeBtn = profileModalEl.querySelector('#profile-close');
  if (closeBtn) {
    closeBtn.setAttribute('aria-label', t('profile.close'));
    closeBtn.setAttribute('title', t('profile.close'));
  }
  const nameLabel = profileModalEl.querySelector('.profile-name-label');
  if (nameLabel) nameLabel.textContent = t('profile.nameLabel');
  if (profileNameInput) profileNameInput.setAttribute('placeholder', t('profile.namePlaceholder'));
  if (profileNameSaveBtn) profileNameSaveBtn.textContent = t('profile.save');
  const idLabel = profileModalEl.querySelector('.profile-id-label');
  if (idLabel) idLabel.textContent = t('profile.idLabel');
  if (profileIdCopyBtn) profileIdCopyBtn.textContent = t('profile.copyId');
  // Ступень V2: поле переноса профиля по ключу с другого устройства.
  const bindLabel = profileModalEl.querySelector('.profile-bind-label');
  if (bindLabel) bindLabel.textContent = t('profile.bindLabel');
  if (profileIdBindInput) profileIdBindInput.setAttribute('placeholder', t('profile.bindPlaceholder'));
  if (profileIdBindApplyBtn) profileIdBindApplyBtn.textContent = t('profile.bindApply');
  const titles = profileModalEl.querySelectorAll('.profile-section h3');
  if (titles[0]) titles[0].textContent = t('profile.achievementsTitle');
  if (titles[1]) titles[1].textContent = t('profile.leaderboardTitle');
  const hint = profileModalEl.querySelector('.profile-hint');
  if (hint) hint.textContent = t('profile.hint');
  const okBtn = profileModalEl.querySelector('#profile-ok');
  if (okBtn) okBtn.textContent = t('profile.closeButton');
  renderProfileSyncStatus();
}

// Ступень V2: статус синхронизации в окне «Зал славы» — «Синхронизация с сервером...» / готово.
function renderProfileSyncStatus() {
  if (!profileSyncStatusEl) return;
  profileSyncStatusEl.textContent = profileSyncStatusText(profileSyncPending);
  profileSyncStatusEl.dataset.state = profileSyncPending ? 'pending' : 'ready';
}

// Бейдж профиля в лобби: ник, титул полководца и ID (остальные поля — как раньше).
function renderProfileBadge() {
  const nickEl = document.getElementById('lobby-profile-nick');
  if (nickEl) nickEl.textContent = profileDisplayName(myProfile);
  if (lobbyProfileTitleEl) {
    lobbyProfileTitleEl.textContent = myProfile
      ? profileTitleName(myProfile.title || profileTitleForWins(myProfile.winsTotal)) +
        ' · ' +
        (Number.isFinite(myProfile.winsTotal) ? myProfile.winsTotal : 0)
      : '';
  }
  // Ступень V2: королевская рамка (winsTotal >= 1) и золотая аура ранга (winsTotal >= 3).
  if (lobbyProfileEl) {
    const rank = profileRankEffects(myProfile);
    lobbyProfileEl.classList.toggle('has-rank-frame', rank.frame);
    lobbyProfileEl.classList.toggle('has-rank-aura', rank.aura);
    lobbyProfileEl.dataset.rank = rank.tier;
  }
  if (profileIdValueEl) profileIdValueEl.textContent = activeProfileId() || '—';
  // Тема частиц «Драконье пламя» открывается достижением veteran_slayer.
  updateLobbyParticleThemeButton();
}

// Окно «Зал славы»: строка ранга, сетка 8 достижений и Доска почёта (Топ-10).
function renderProfileModal() {
  if (profileIdValueEl) profileIdValueEl.textContent = activeProfileId() || '—';
  if (profileNameInput && document.activeElement !== profileNameInput) {
    profileNameInput.value = myProfile && typeof myProfile.name === 'string' ? myProfile.name : '';
  }
  if (profileRankEl) profileRankEl.textContent = profileRankText(myProfile);
  renderProfileSyncStatus();

  if (profileAchievementsEl) {
    profileAchievementsEl.textContent = '';
    for (const card of profileAchievementCards(myProfile)) {
      const el = document.createElement('div');
      el.className = card.unlocked
        ? 'profile-achievement is-unlocked'
        : 'profile-achievement is-locked';
      el.dataset.achievement = card.id;
      el.setAttribute('role', 'listitem');
      el.setAttribute('title', card.desc);
      const ico = document.createElement('span');
      ico.className = 'profile-achievement-ico';
      ico.setAttribute('aria-hidden', 'true');
      ico.textContent = card.icon;
      const name = document.createElement('span');
      name.className = 'profile-achievement-name';
      name.textContent = card.name;
      const desc = document.createElement('span');
      desc.className = 'profile-achievement-desc';
      desc.textContent = card.desc;
      el.appendChild(ico);
      el.appendChild(name);
      el.appendChild(desc);
      profileAchievementsEl.appendChild(el);
    }
  }

  if (profileLeaderboardEl) {
    profileLeaderboardEl.textContent = '';
    const rows = leaderboardRows(myLeaderboard, activeProfileId());
    if (rows.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'profile-board-empty';
      empty.textContent = t('profile.leaderboardEmpty');
      profileLeaderboardEl.appendChild(empty);
      return;
    }
    for (const row of rows) {
      const el = document.createElement('div');
      el.className = row.isMe ? 'profile-board-row is-me' : 'profile-board-row';
      const rank = document.createElement('span');
      rank.className = 'profile-board-rank';
      rank.textContent = String(row.rank);
      const name = document.createElement('span');
      name.className = 'profile-board-name';
      name.textContent = row.isMe ? `${row.name} · ${t('profile.you')}` : row.name;
      const title = document.createElement('span');
      title.className = 'profile-board-title';
      title.textContent = row.title;
      const stats = document.createElement('span');
      stats.className = 'profile-board-stats';
      stats.textContent = `${row.winsText} · ${row.achievementsText}`;
      el.appendChild(rank);
      el.appendChild(name);
      el.appendChild(title);
      el.appendChild(stats);
      profileLeaderboardEl.appendChild(el);
    }
  }
}

// Ступень V2: локальный кэш профиля — окно «Зал славы» показывает последние
// известные данные, даже если сервер ещё не ответил (или связь потеряна).
function readProfileCache() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return profileCacheFromJson(window.localStorage.getItem(PROFILE_CACHE_STORAGE_KEY));
    }
  } catch (err) {
    /* localStorage недоступен — работаем без кэша */
  }
  return null;
}

function saveProfileCache() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const text = profileCacheToJson(myProfile, myLeaderboard);
      if (text) window.localStorage.setItem(PROFILE_CACHE_STORAGE_KEY, text);
    }
  } catch (err) {
    /* ignore */
  }
}

function clearProfileCache() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(PROFILE_CACHE_STORAGE_KEY);
    }
  } catch (err) {
    /* ignore */
  }
}

// Восстановление кэша при загрузке страницы: бейдж и окно не пустуют до profile_update.
const cachedProfile = readProfileCache();
if (cachedProfile) {
  if (cachedProfile.profile) myProfile = cachedProfile.profile;
  if (Array.isArray(cachedProfile.leaderboard)) myLeaderboard = cachedProfile.leaderboard;
}

// Синхронизация профиля с сервером: profile_sync { profileId, name? } → profile_update.
function emitProfileSync(name) {
  const id = activeProfileId();
  if (!id) return;
  const payload = { profileId: id };
  if (typeof name === 'string') payload.name = name;
  profileSyncPending = true;
  renderProfileSyncStatus();
  socket.emit('profile_sync', payload);
}

// Сохранить имя полководца (до 20 символов): сервер нормализует и ответит profile_update.
function saveProfileName() {
  if (!profileNameInput) return;
  let value = String(profileNameInput.value || '').trim();
  if (value.length > PROFILE_NAME_MAX_LENGTH) value = value.slice(0, PROFILE_NAME_MAX_LENGTH).trim();
  profileNameInput.value = value;
  emitProfileSync(value);
  toastSpec = () => t('profile.saved');
  showToast(t('profile.saved'));
}

// Скопировать свой profileId — чтобы перенести профиль на другое устройство.
function copyProfileId() {
  const id = activeProfileId();
  if (!id) return;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      const pending = navigator.clipboard.writeText(id);
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    }
  } catch (err) {
    /* буфер обмена недоступен — ID всё равно виден в окне */
  }
  toastSpec = () => t('profile.idCopied');
  showToast(t('profile.idCopied'));
}

// Ступень V2: привязать ID профиля с другого устройства (перенос Зала славы).
// Тот же формат, что принимает сервер: без управляющих символов, 1…64 знака.
function bindProfileId(raw) {
  const next = normalizeProfileIdInput(raw);
  if (!next) {
    toastSpec = () => t('profile.bindInvalid');
    showToast(t('profile.bindInvalid'));
    return false;
  }
  if (next === activeProfileId()) {
    toastSpec = () => t('profile.bindSame');
    showToast(t('profile.bindSame'));
    return false;
  }
  profileIdOverride = next;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(PROFILE_ID_STORAGE_KEY, next);
    }
  } catch (err) {
    /* localStorage недоступен — привязка живёт до перезагрузки */
  }
  // Данные прежнего профиля больше не наши: чистим кэш и ждём ответ сервера.
  myProfile = null;
  myLeaderboard = [];
  clearProfileCache();
  if (profileIdBindInput) profileIdBindInput.value = '';
  profileSyncPending = true;
  renderProfileBadge();
  if (isProfileOpen()) renderProfileModal();
  emitProfileSync();
  toastSpec = () => t('profile.bindApplied');
  showToast(t('profile.bindApplied'));
  return true;
}

// Ступень V2: открытие «Зала славы» не зависит ни от звука, ни от ответа сервера —
// окно открывается всегда, а данные берутся из кэша/сервера со статусом синхронизации.
function openProfileHall() {
  try {
    playSfx('click');
  } catch (err) {
    /* звук не должен мешать открытию окна */
  }
  setProfileOpen(true);
}

// Открытие «Зала славы»: кнопка «🏆 Зал славы» и клик (или Enter/Space) по бейджу профиля.
if (lobbyHallBtn) {
  lobbyHallBtn.addEventListener('click', () => {
    openProfileHall();
  });
}

if (lobbyProfileEl) {
  lobbyProfileEl.addEventListener('click', () => {
    openProfileHall();
  });
  lobbyProfileEl.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    openProfileHall();
  });
}

// Ступень V2: страховка — делегированный клик по документу. Если кнопка или бейдж
// были перерисованы (или обработчик потерялся), окно всё равно откроется.
// Повторный вызов безопасен: openProfileHall только открывает окно, а не переключает его.
document.addEventListener('click', (event) => {
  const target = event.target;
  if (!target || typeof target.closest !== 'function') return;
  if (target.closest('#lobby-hall-btn') || target.closest('#lobby-profile')) openProfileHall();
});

if (profileCloseBtn) {
  profileCloseBtn.addEventListener('click', () => {
    playSfx('click');
    setProfileOpen(profileModalNext(isProfileOpen(), PROFILE_EVENTS.CLOSE));
  });
}

if (profileModalEl) {
  profileModalEl.addEventListener('click', (event) => {
    if (!isProfileBackdropClick(event.target)) return;
    setProfileOpen(profileModalNext(isProfileOpen(), PROFILE_EVENTS.BACKDROP));
  });
}

if (profileNameSaveBtn) {
  profileNameSaveBtn.addEventListener('click', () => {
    playSfx('click');
    saveProfileName();
  });
}

if (profileNameInput) {
  profileNameInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    saveProfileName();
  });
}

if (profileIdCopyBtn) {
  profileIdCopyBtn.addEventListener('click', () => {
    playSfx('click');
    copyProfileId();
  });
}

// Ступень V2: «Применить» — привязать ID профиля с другого устройства.
if (profileIdBindApplyBtn) {
  profileIdBindApplyBtn.addEventListener('click', () => {
    playSfx('click');
    bindProfileId(profileIdBindInput ? profileIdBindInput.value : '');
  });
}

if (profileIdBindInput) {
  profileIdBindInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    bindProfileId(profileIdBindInput.value);
  });
}

// Escape закрывает окно «Зал славы» (окно правил закрывается своим обработчиком).
document.addEventListener('keydown', (event) => {
  if (!isProfileOpen() || !isProfileEscape(event)) return;
  setProfileOpen(profileModalNext(true, PROFILE_EVENTS.ESCAPE));
});

// ---------------------------------------------------------------------------
// События Socket.IO
// ---------------------------------------------------------------------------

socket.on('connect', () => {
  window.socket = socket; // для отладки через DevTools
  console.log('[socket] connected', socket.id);
  log(t('log.connected'), undefined, 'event');
  // sessionId (ступень A): сервер узнаёт нас при переподключении после F5/обрыва.
  // Ступень G4: в лобби комната ещё не выбрана — join_room отправит enterRoom().
  emitJoin();
  // Ступень V1: свой профиль (profileId из localStorage cm:profile-id) — сервер ответит
  // profile_update с профилем, Топ-10 и только что открытыми достижениями.
  emitProfileSync();
});

socket.on('room_joined', (payload) => {
  // Ступень N2: наблюдатель получает role: 'spectator' вместо слота игрока —
  // своего героя у него нет (myPlayerId = null), зато есть вся карта без тумана.
  if (payload && payload.role === 'spectator') {
    isSpectator = true;
    spectateMode = true;
    myPlayerId = null;
    vsAiMode = false;
    lobbyWaiting = false;
    setSpectatorBody(true);
    log(t('spectator.joined', { room: payload.roomId }), undefined, 'event');
    if (lobbyOpen) renderLobby();
    renderStatus();
    renderHeroPanel();
    return;
  }
  myPlayerId = payload.playerId;
  // Ступень I3: режим «Против ИИ» приходит только в AI-комнате (в PvP поля нет).
  vsAiMode = payload.vsAi === true;
  // Ступень T2: сложность бота AI-комнаты (в PvP поля нет — выбор лобби сохраняется).
  if (payload.difficulty) aiDifficulty = normalizeAiDifficulty(payload.difficulty);
  // Ступень G4: waiting — ждём соперника, значит лобби ещё открыто.
  lobbyWaiting = Boolean(payload.waiting);
  // Ступень J1: человеческие строки журнала вместо сырого payload.
  if (payload.reconnected) {
    log(t('log.roomReturn', { room: payload.roomId, player: payload.playerId }), undefined, 'event');
  } else if (payload.waiting) {
    log(t('log.roomWaiting', { room: payload.roomId, player: payload.playerId }), undefined, 'event');
  } else {
    log(t('log.roomJoined', { room: payload.roomId, player: payload.playerId }), undefined, 'event');
  }
  if (lobbyOpen) renderLobby();
  renderStatus();
  renderHeroPanel();
});

// Ступень K1: статистика партий — сервер шлёт stats_update при подключении
// и после завершения любой партии (totalFinished, aiHumanWins, activeRooms, …).
socket.on('stats_update', (payload) => {
  if (payload && typeof payload === 'object') lobbyStats = payload;
  renderLobbyStats();
});

// Ступень V1: профиль полководца, Доска почёта (Топ-10) и только что открытые достижения.
// Сервер присылает profile_update в ответ на profile_sync и сам — после победы в партии/бою.
socket.on('profile_update', (payload) => {
  if (payload && payload.profile && typeof payload.profile === 'object') myProfile = payload.profile;
  if (payload && Array.isArray(payload.leaderboard)) myLeaderboard = payload.leaderboard;
  const newlyUnlocked =
    payload && Array.isArray(payload.newlyUnlocked) ? payload.newlyUnlocked : [];
  // Ступень V2: сервер ответил — синхронизация завершена, кэш и тема частиц обновлены.
  profileSyncPending = false;
  saveProfileCache();
  renderProfileBadge();
  syncParticleThemeWithProfile();
  if (isProfileOpen()) renderProfileModal();
  if (newlyUnlocked.length > 0) {
    const text = achievementToastText(newlyUnlocked);
    if (text) {
      toastSpec = () => achievementToastText(newlyUnlocked);
      showToast(text);
      log(text, undefined, 'event');
    }
  }
  console.log(
    '[profile] update wins=' +
      (myProfile ? myProfile.winsTotal : '?') +
      ' unlocked=' +
      newlyUnlocked.join(',')
  );
});

// Ступень G4: цвета знамён комнаты (палитра лобби: свой подсвечен, чужой заблокирован).
socket.on('room_colors', (payload) => {
  roomColors = payload && payload.colors ? payload.colors : { p1: null, p2: null };
  pendingColor = null;
  if (lobbyOpen) {
    renderLobby();
    const view = paletteView(roomColors, myPlayerId);
    if (view.myColor) {
      const myColor = view.myColor;
      const waitingRoom = roomId;
      const isWaiting = lobbyWaiting;
      setLobbyHint(() => {
        const colorName = colorLabel(myColor);
        return isWaiting && waitingRoom
          ? t('lobby.waitingRoomWithColor', { room: waitingRoom, color: colorName })
          : t('lobby.yourColor', { color: colorName });
      });
    }
  }
  log(
    t('lobby.colorsLog', {
      p1: roomColors.p1 ? colorLabel(roomColors.p1) : t('lobby.colorNotChosen'),
      p2: roomColors.p2 ? colorLabel(roomColors.p2) : t('lobby.colorNotChosen'),
    }),
    undefined,
    'event'
  );
});

socket.on('game_start', (payload) => {
  cancelActiveAnimation();
  hideBanner();
  hideGameOver();
  prevState = null;
  lastActionId = null;
  lastBattle = null;
  spellMode = null;
  gameOver = false;
  cameraFree = false; // H3: новая партия — камера снова следует за героем
  state = payload.state;
  // Ступень G4: партия началась (в т.ч. «Новая игра») — лобби закрывается, цвета из state.
  lobbyWaiting = false;
  // Ступень I3: game_start после «Реванша» приходит без vsAi — флаг режима сохраняем.
  if (payload.vsAi === true) vsAiMode = true;
  // Ступень T2: сложность бота приходит в game_start AI-комнаты (после «Реванша» — прежняя).
  if (payload.difficulty) aiDifficulty = normalizeAiDifficulty(payload.difficulty);
  updateRestartLabel();
  roomColors = { p1: null, p2: null };
  if (state && Array.isArray(state.players)) {
    for (const player of state.players) {
      if (player && (player.id === 'p1' || player.id === 'p2')) {
        roomColors[player.id] = player.color || null;
      }
    }
  }
  setLobbyOpen(false);
  // Ступень F3: новая партия — память тумана для этой комнаты/игрока сбрасывается.
  updateFog({ reset: true });
  // Ступень J1: понятная строка журнала вместо дампа state.
  const firstTurn = turnName(state && state.currentPlayerId);
  const modeNote = vsAiMode ? t('log.vsAiNote') : '';
  if (payload.restarted) {
    log(t('log.gameStartedRestart', { mode: modeNote, firstTurn }), undefined, 'event');
  } else {
    log(
      t('log.gameStarted', { mode: modeNote, player: myPlayerId, firstTurn }),
      undefined,
      'event'
    );
  }
  renderAll();
});

// Ступень A: состояние после переподключения. Рендерим сразу, без анимации и без
// animation_complete: сервер уже не ждёт ack от вернувшегося клиента.
socket.on('state_sync', (payload) => {
  if (!payload || !payload.state) return;
  cancelActiveAnimation();
  hideBanner();
  prevState = null;
  lastActionId = null;
  cameraFree = false; // H3: после реконнекта камера снова следует за героем
  state = payload.state;
  // Ступень N2: наблюдателю партия отдаётся сразу — экран помечаем.
  // Приёмка v1.0 (P): партия после F5/реконнекта есть у всех (и у игрока тоже), поэтому
  // лобби закрываем всегда — иначе игрок оставался на экране лобби и не видел свою партию.
  if (isSpectator) {
    setSpectatorBody(true);
  }
  setLobbyOpen(false);
  // Ступень F3: после F5/реконнекта память тумана восстанавливается из sessionStorage.
  updateFog({ load: true });
  // Ступень J1: человеческая строка журнала.
  log(
    payload.state.phase === 'gameOver'
      ? t('log.stateGameOver')
      : t('log.stateTurn', { turn: turnName(payload.state.currentPlayerId) }),
    undefined,
    'event'
  );
  renderAll();
});

socket.on('state_update', (payload) => {
  // prevState — только снимок для diff; state не мутируется.
  const oldState = prevState = state ? cloneSnapshot(state) : null;
  cameraFree = false; // H3: новое состояние — камера возвращается к своему герою
  state = payload.state;
  lastActionId = payload.actionId;
  // Ступень F3: новая позиция героя/захваченные шахты расширяют обзор и память тумана.
  updateFog();

  // M2: святилище выдаёт артефакт сразу при наезде. Сравниваем состояние до/после:
  // свой герой — тост и журнал, герой соперника — только журнал. При первом снимке
  // (oldState === null) и при state_sync/game_start уведомлений нет.
  if (oldState && Array.isArray(state.players)) {
    for (const player of state.players) {
      if (!player) continue;
      for (const artifactId of newlyGainedArtifacts(oldState, state, player.id)) {
        const artifactName = t('artifact.' + artifactId);
        log(t('shrine.found', { artifact: artifactName }), undefined, 'event');
        if (player.id === myPlayerId) {
          showToast(t('shrine.toast', { artifact: artifactName }));
        }
      }
    }
  }

  // R1: новый уровень героя после боя — тост и запись в журнал (RU/EN через i18n).
  if (oldState && payload.finalBattle && Array.isArray(payload.finalBattle.actions)) {
    notifyHeroLevelUps(oldState, state);
  }

  // Ступень J1: в журнал — человеческие фразы вместо сырого JSON (сам state не печатаем).
  const nextTurn = turnName(payload.state.currentPlayerId);
  const botActions = Array.isArray(payload.botActions) ? payload.botActions : [];
  if (botActions.length > 0) {
    // Ступень L1: русская ветка — прежний шаблон J1 (его ждёт старый статический тест),
    // английская — из словаря i18n.
    log(
      getLanguage() === 'ru'
        ? `Ход ИИ: ${actionsPhrase(botActions)} · теперь ходит ${nextTurn}`
        : t('log.botTurn', { actions: actionsPhrase(botActions), next: nextTurn }),
      undefined,
      'event'
    );
  } else {
    log(
      getLanguage() === 'ru'
        ? `Ход: ${actionPhrase(payload.lastAction)} · теперь ходит ${nextTurn}`
        : t('log.turn', { action: actionPhrase(payload.lastAction), next: nextTurn }),
      undefined,
      'event'
    );
  }
  if (payload.finalBattle && Array.isArray(payload.finalBattle.actions)) {
    log(t('log.finalBlow', { actions: actionsPhrase(payload.finalBattle.actions) }), undefined, 'event');
  }

  // Ступень E (E3): финальный удар боя (победа над нейтралом). Сервер прислал снимок боя
  // после завершающего действия (finalBattle) — сначала играем удар/каст/смерть в окне боя,
  // затем обычный переход state_update (карта, баннер победы, проезд героя на тайл монстра).
  const oldBattle = oldState && oldState.battle ? oldState.battle : null;
  if (payload.finalBattle && payload.finalBattle.battle && oldBattle) {
    const finalState = payload.state;
    state = { ...finalState, phase: 'battle', battle: payload.finalBattle.battle };
    const started = playFinalBlow(oldBattle, payload.finalBattle, payload.actionId, () => {
      state = finalState;
      const nextAnim = beginAnimation();
      animateStateUpdate(nextAnim, oldState, payload);
    });
    if (started) return;
    state = finalState;
  }

  const anim = beginAnimation();
  animateStateUpdate(anim, oldState, payload);
});

// Сервер в этом шаге старт боя присылает как state_update (phase: "battle").
// Обработчик оставлен на случай, если battle_started начнёт эмититься.
socket.on('battle_started', (payload) => {
  if (!state || !payload || !payload.battle) return;
  state = { ...state, battle: payload.battle };
  log(t('log.battleStarted'), undefined, 'event');
  renderAll();
});

socket.on('battle_update', (payload) => {
  if (!state) return;

  const oldState = prevState = cloneSnapshot(state);
  const prevBattle = oldState ? oldState.battle : null;

  lastBattle = payload.battle;
  state = { ...state, battle: payload.battle };
  lastActionId = payload.actionId;

  // Ступень J1: человеческая строка боя (раунд + что произошло).
  const battleActions = Array.isArray(payload.actions) ? payload.actions : [];
  log(
    t('log.battleRound', {
      round: payload.battle.round,
      actions: actionsPhrase(battleActions) || t('battle.noChanges'),
    }),
    undefined,
    'event'
  );

  const anim = beginAnimation();
  animateBattleUpdate(anim, prevBattle, payload);
});

socket.on('game_over', (payload) => {
  const beforeGameOverState = state ? cloneSnapshot(state) : null;
  const oldBattle = state && state.battle ? cloneSnapshot(state.battle) : null;
  cancelActiveAnimation();
  gameOver = true;
  spellMode = null;

  // Ступень D: сервер присылает финальное состояние и winnerId (p1 | p2 | neutral)
  const finalState = payload && payload.state ? payload.state : null;
  const finalBattle = payload && payload.finalBattle ? payload.finalBattle : null;
  const winnerId = payload ? payload.winnerId : null;
  const iWon =
    winnerId === myPlayerId ||
    (winnerId === 'neutral' && Boolean(finalState) && finalState.currentPlayerId !== myPlayerId);

  // Ступень J1: человеческий итог партии; финальный удар — отдельной строкой.
  let overText = t('log.gameOverBase');
  if (iWon) overText = t('log.gameOverWin');
  else if (winnerId === 'neutral') overText = t('log.gameOverMonsters');
  else if (winnerId) overText = t('log.gameOverOpponent');
  log(overText, undefined, 'event');
  const finalActions = finalBattle && Array.isArray(finalBattle.actions) ? finalBattle.actions : [];
  if (finalActions.length > 0) {
    log(t('log.finalBlow', { actions: actionsPhrase(finalActions) }), undefined, 'event');
  }

  // Оверлей победы/поражения — после анимации финального удара (или сразу, если её нет).
  const showResult = () => {
    if (finalState) {
      state = finalState;
      prevState = null;
      lastBattle = state.battle || null;
      cameraFree = false;
    }
    // Ступень F3: gameOver — туман снимается полностью для обоих игроков.
    updateFog();
    // R1: победа в PvP-бою могла повысить уровень героя — уведомляем после боя.
    if (finalState) notifyHeroLevelUps(beforeGameOverState, finalState);
    gameOverIWon = iWon;
    if (gameOverTextEl) {
      gameOverTextEl.textContent = t(iWon ? 'gameOver.win' : 'gameOver.lose');
    }
    gameOverEl.style.display = '';
    if (iWon) {
      playSfx('win');
      showBanner(t('banner.win'), 'win');
    } else {
      playSfx('lose');
      showBanner(t('banner.lose'), 'lose');
    }
    if (state) {
      renderAll();
    } else {
      renderStatus();
      renderHeroPanel();
    }
  };

  // Ступень E (E3): финальный удар PvP/поражения — играем удар и смерть в окне боя,
  // затем закрываем бой и показываем оверлей. Без finalBattle (старый сервер или гибель
  // героя на старте боя, когда снимка боя на клиенте ещё нет) — сразу оверлей, как раньше.
  if (finalState && finalBattle && finalBattle.battle && oldBattle) {
    const actionId = Number.isInteger(finalState.actionSeq) ? finalState.actionSeq : lastActionId;
    state = { ...finalState, phase: 'battle', battle: finalBattle.battle };
    lastBattle = state.battle;
    if (playFinalBlow(oldBattle, finalBattle, actionId, showResult)) return;
  }

  showResult();
});

socket.on('action_rejected', (payload) => {
  playSfx('reject');
  const reason = payload && payload.reason ? payload.reason : 'unknown';
  // Ступень J1: в журнал и тост — человеческий текст; технический код остаётся в консоли.
  // Ступень L1: текст хранится функцией () => rejectMessage(...), чтобы тост и подсказка
  // пересчитывались при смене языка.
  const phase = state && state.phase;
  const message = rejectMessage(reason, { phase: state && state.phase });
  const messageFn = () => rejectMessage(reason, { phase });
  toastSpec = messageFn;
  log(message, undefined, 'reject');
  showToast(message);
  console.log('[reject]', reason);
  // Ступень G4: отказы лобби показываем подсказкой рядом с палитрой.
  if (!lobbyOpen) return;
  pendingColor = null;
  if (reason === 'color_taken') {
    setLobbyHint(() => t('lobby.colorTaken'));
  } else if (reason === 'room_already_started' || reason === 'room_full') {
    // H3: код комнаты остаётся в поле, ?room= убираем из адреса, сообщение не перетирается.
    const rejectedRoom = roomId || normalizeRoomCode(lobbyCodeInput ? lobbyCodeInput.value : '');
    const rejectionFn = () =>
      roomRejectedMessage(reason, rejectedRoom) ||
      t(reason === 'room_full' ? 'lobby.roomFull' : 'lobby.roomStarted');
    roomId = '';
    joinedRoomId = '';
    if (lobbyCodeInput && rejectedRoom) lobbyCodeInput.value = rejectedRoom;
    updateRoomLabel();
    renderLobby();
    showLobbyRejection(rejectionFn);
    clearRoomQuery();
  } else if (reason === 'roomId is required') {
    setLobbyHint(() => t('lobby.enterCode'));
  } else {
    setLobbyHint(messageFn);
  }
  renderLobbyPalette();
});

socket.on('disconnect', (reason) => {
  joinedRoomId = '';
  console.log('[socket] disconnected', reason);
  log(t('log.disconnected'));
});

// ---------------------------------------------------------------------------
// Ступень C: инициализация звука, hover и dev-хука
// ---------------------------------------------------------------------------

updateSoundButton();
if (soundToggleBtn) {
  soundToggleBtn.addEventListener('click', () => {
    unlockAudio();
    const next = !isSfxEnabled();
    setSfxEnabled(next);
    updateSoundButton();
    if (next) playSfx('click');
  });
}

// Autoplay policy: AudioContext можно создать только после жеста пользователя
document.addEventListener('pointerdown', () => unlockAudio(), true);
document.addEventListener('keydown', () => unlockAudio(), true);

// ---------------------------------------------------------------------------
// Ступень L1: переключение языка RU / EN без перезагрузки
// ---------------------------------------------------------------------------

function updateRestartLabel() {
  if (!restartBtn) return;
  if (getLanguage() === 'ru') {
    // Ступень L1: русская ветка — прежняя строка (её проверяет старый статический тест).
    restartBtn.textContent = vsAiMode ? 'Реванш' : 'Новая игра';
  } else {
    restartBtn.textContent = t(vsAiMode ? 'gameOver.rematch' : 'gameOver.newGame');
  }
}

// Полная перерисовка локализованных подписей и динамики при смене языка.
function refreshLanguage() {
  applyStaticLanguage();
  updateRoomLabel();
  updateSoundButton();
  updateRestartLabel();
  lastOrderKey = null;
  lastHeroViewKey = null;
  renderLobby();
  refreshLobbyHint();
  refreshToast();
  // Ступень V1: открытое окно «Зал славы» перерисовывается на новом языке.
  if (isProfileOpen()) renderProfileModal();
  if (gameOver && gameOverEl && gameOverEl.style.display !== 'none' && gameOverTextEl) {
    gameOverTextEl.textContent = t(gameOverIWon ? 'gameOver.win' : 'gameOver.lose');
  }
  if (state) {
    renderAll();
  } else {
    renderStatus();
    renderBattleOrder();
    renderHeroPanel();
    renderRewardPanel();
  }
}

const langSwitchEl = document.getElementById('lang-switch');
if (langSwitchEl) {
  langSwitchEl.addEventListener('click', (event) => {
    const btn =
      event.target && typeof event.target.closest === 'function'
        ? event.target.closest('[data-lang]')
        : null;
    if (!btn) return;
    const lang = btn.dataset ? btn.dataset.lang : btn.getAttribute('data-lang');
    if (!lang) return;
    playSfx('click');
    const applied = setLanguage(lang);
    if (applied === lang) refreshLanguage();
  });
}

// ---------------------------------------------------------------------------
// Ступень U1: мобильная шторка города и найма (кнопка #mobile-town-toggle)
// ---------------------------------------------------------------------------

if (townToggleBtn) {
  townToggleBtn.addEventListener('click', () => {
    playSfx('click');
    setTownSheetOpen(!townSheetOpen);
  });
}

// Повторный клик закрывает шторку, Esc — тоже; клик мимо карточки её прячет.
document.addEventListener('keydown', (event) => {
  if (!isTownSheetOpen() || event.key !== 'Escape') return;
  setTownSheetOpen(false);
});

document.addEventListener(
  'pointerdown',
  (event) => {
    if (!isTownSheetOpen()) return;
    const target = event.target;
    if (townSheetEl && target && typeof townSheetEl.contains === 'function' && townSheetEl.contains(target)) return;
    if (townToggleBtn && target && typeof townToggleBtn.contains === 'function' && townToggleBtn.contains(target)) return;
    setTownSheetOpen(false);
  },
  true
);

window.tbsDebug = {
  get sfxLog() {
    return getSfxLog();
  },
  clearSfxLog,
  get hover() {
    return hoverFx;
  },
  get reducedMotion() {
    return reducedMotion;
  },
  get decor() {
    return decorFx;
  },
  get idleRunning() {
    return idleRafId !== null;
  },
  get idleFrames() {
    return idleFrames;
  },
  get isAnimating() {
    return isAnimating;
  },
  get spellMode() {
    return spellMode;
  },
  get turnQueue() {
    return state && state.battle ? computeTurnQueue(state.battle).map((u) => u.id) : null;
  },
  // Ступень F3: сводка тумана и состояние клетки для живого смоука.
  get fog() {
    return fogSummary();
  },
  fogAt(x, y) {
    return fogView ? fogCellName(cellFog(fogView, x, y)) : null;
  },
  // Ступень G4: состояние лобби (комната, ожидание, цвета) для живого смоука.
  get lobby() {
    return { roomId, open: lobbyOpen, waiting: lobbyWaiting, colors: roomColors, pendingColor, vsAi: vsAiMode, difficulty: aiDifficulty };
  },
  // Ступень K1: статистика партий в плашке лобби (для живого смоука).
  get stats() {
    return lobbyStats;
  },
  // Ступень O1: цикл частиц фона лобби (для живого смоука).
  get lobbyParticles() {
    const logical = lobbyBgCanvas ? logicalSizeOf(lobbyBgCanvas) : null;
    return {
      running: lobbyParticleRafId !== null,
      frames: lobbyParticleFrames,
      count: lobbyParticleField ? lobbyParticleField.particles.length : 0,
      // Ступень O2: плотность частиц (Мало / Средне / Много) и активные ударные волны.
      quality: lobbyParticleQuality,
      targetCount: particleCountForQuality(lobbyParticleQuality),
      // Ступень V2: тема частиц («Магические искры» / «Драконье пламя»).
      theme: lobbyParticleTheme,
      themeUnlocked: isParticleThemeUnlocked('dragonfire', myProfile),
      waves: lobbyParticleField && Array.isArray(lobbyParticleField.waves) ? lobbyParticleField.waves.length : 0,
      width: lobbyParticleField ? lobbyParticleField.width : 0,
      height: lobbyParticleField ? lobbyParticleField.height : 0,
      pointer: lobbyPointer ? { x: lobbyPointer.x, y: lobbyPointer.y } : null,
      canvas: lobbyBgCanvas
        ? {
            width: lobbyBgCanvas.width,
            height: lobbyBgCanvas.height,
            logicalWidth: logical ? logical.width : 0,
            logicalHeight: logical ? logical.height : 0,
            scale: logical ? canvasScaleOf(lobbyBgCanvas, logical.width) : 1,
          }
        : null,
    };
  },
  // Ступень O2: переключить плотность частиц фона из консоли/смоука ('low' | 'medium' | 'high').
  setParticleQuality(quality) {
    return applyLobbyParticleQuality(quality);
  },
  // Ступень U1: состояние дока действий (мобильная шторка и доступные покупки) для смоука.
  get actionBar() {
    const me = state && Array.isArray(state.players) ? state.players.find((p) => p.id === myPlayerId) : null;
    return {
      sheetOpen: townSheetOpen,
      purchases: availableTownPurchases(),
      built: { barracks: Boolean(me && me.hasBarracks), mageGuild: Boolean(me && me.hasMageGuild) },
      badge: townToggleBadgeEl ? townToggleBadgeEl.textContent : null,
    };
  },
  // Ступень N2: режим наблюдателя и список идущих партий (для живого смоука).
  get spectator() {
    return {
      active: isSpectator,
      roomId,
      liveRooms: Array.isArray(lobbyStats.liveRooms) ? lobbyStats.liveRooms : [],
      polling: lobbyPollTimer !== null,
    };
  },
  // Ступень G3: масштабы буферов канв (буфер / логический размер) для живого смоука.
  get canvasScale() {
    return canvasScaleSummary();
  },
  // H3: камера окна карты (мировые px) и режим свободного обзора для живого смоука.
  get camera() {
    return { x: camera.x, y: camera.y, free: cameraFree, dragging: Boolean(mapDrag && mapDrag.moved) };
  },
  // Ступень J1: текст тоста с ошибкой (null — тост скрыт) для живого смоука.
  get toast() {
    return toastEl && !toastEl.hidden ? toastEl.textContent : null;
  },
  // Ступень J2: окно правил открыто? (для живого смоука)
  get rulesOpen() {
    return isRulesOpen();
  },
  // Ступень V1: профиль полководца, Топ-10 и окно «Зал славы» (для живого смоука).
  get profile() {
    return {
      profileId: activeProfileId(),
      profile: myProfile,
      leaderboard: myLeaderboard,
      open: isProfileOpen(),
      // Ступень V2: идёт ли ещё синхронизация профиля с сервером.
      pending: profileSyncPending,
    };
  },
  // Ступень V2: переключить тему частиц из консоли/смоука ('arcane' | 'dragonfire').
  setParticleTheme(theme) {
    return applyLobbyParticleTheme(theme);
  },
  // Ступень L1: текущий язык интерфейса и переключение (для живого смоука/тестов).
  get lang() {
    return getLanguage();
  },
  setLang(lang) {
    const applied = setLanguage(lang);
    if (applied === lang) refreshLanguage();
    return applied;
  },
};

// Ступень L1: статические подписи интерфейса — на выбранном языке до первой отрисовки.
applyStaticLanguage();
updateRestartLabel();

// Ступень G4: стартовый экран лобби (без ?room=... — форма, с ?room=... — блок ожидания).
setLobbyOpen(true);
if (roomId) {
  // Ступень N2: ?room=...&spectate=1 — входим наблюдателем, а не игроком.
  if (spectateMode) showLobbyHint(() => t('spectator.connecting', { room: roomId }));
  else showWaitingRoomHint();
}

// Ступень G3: буферы канв под DPR и подписка на ресайз/смену DPR (до первой отрисовки).
syncCanvasBuffers();
watchCanvasScale();
renderStatus();
renderHeroPanel();
