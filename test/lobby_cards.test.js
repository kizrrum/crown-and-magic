// Ступень T3 (доработка) — test/lobby_cards.test.js.
// Карточки статистики лобби сходящимися цифрами («Сыграно» / «Побед над ИИ» /
// «Поражений от ИИ» / «Средняя длина» в ходах), доля лидера по цветам («Синий · 4 из 7»),
// счётчик идущих партий (liveRooms.length) в заголовке блока, пояснение ранга профиля
// (title) и зазор между цифрой и подписью в карточке.
// Сервер и протокол не тронуты: клиент берёт готовые поля payload
// (totalFinished / aiHumanWins / aiBotWins / winsByColor / liveRooms).

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const PROJECT_ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(PROJECT_ROOT, 'public');

function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
}

let i18n = null;

before(async () => {
  i18n = await import(pathToFileURL(path.join(PUBLIC_DIR, 'i18n.js')).href);
});

// Разметка карточки статистики: значение <b id=…> и подпись с data-i18n под ним.
function cardPattern(valueId, labelId, labelKey, ruText) {
  return new RegExp(
    `<b id="${valueId}" class="lobby-stat-value">[^<]*</b>\\s*` +
      `<span id="${labelId}" class="lobby-stat-label" data-i18n="${labelKey}">${ruText}</span>`
  );
}

describe('index.html: сходящиеся карточки статистики, счётчик партий и подсказка профиля', () => {
  it('четыре карточки: сыграно, победы над ИИ, поражения от ИИ, средняя длина', () => {
    const html = readPublic('index.html');
    const lobbyStart = html.indexOf('<section id="lobby"');
    const lobby = html.slice(lobbyStart, html.indexOf('</section>', lobbyStart));

    assert.equal((lobby.match(/class="lobby-stat-card"/g) || []).length, 4, 'ровно 4 карточки');
    for (const id of [
      'lobby-stat-played',
      'lobby-stat-ai-wins',
      'lobby-stat-ai-losses',
      'lobby-stat-avg',
    ]) {
      assert.ok(lobby.includes(`id="${id}"`), `карточка #${id} на месте`);
    }
    // Карточка «Активных комнат» заменена: число идущих партий ушло в заголовок списка.
    assert.equal(lobby.includes('lobby-stat-rooms'), false, 'карточки «Активных комнат» больше нет');
    assert.equal(lobby.includes('data-i18n="lobby.statRooms"'), false, 'и её подписи тоже');
  });

  it('подписи карточек: data-i18n и русский текст по умолчанию', () => {
    const html = readPublic('index.html');
    assert.match(
      html,
      cardPattern('lobby-stat-played', 'lobby-stat-played-label', 'lobby\\.statPlayed', 'Сыграно')
    );
    assert.match(
      html,
      cardPattern('lobby-stat-ai-wins', 'lobby-stat-ai-label', 'lobby\\.statAiWins', 'Побед над ИИ')
    );
    assert.match(
      html,
      cardPattern(
        'lobby-stat-ai-losses',
        'lobby-stat-ai-losses-label',
        'lobby\\.statAiLosses',
        'Поражений от ИИ'
      )
    );
    // Средняя длина короче: единицы измерения показываются в значении («13.8 ходов»).
    assert.match(
      html,
      cardPattern('lobby-stat-avg', 'lobby-stat-avg-label', 'lobby\\.statAvgLength', 'Средняя длина')
    );
    assert.match(html, /<b id="lobby-stat-avg" class="lobby-stat-value">—<\/b>/, 'до партий — прочерк');
    assert.match(html, /<b id="lobby-stat-ai-losses" class="lobby-stat-value">0<\/b>/);
  });

  it('порядок карточек: победы → поражения → средняя длина', () => {
    const html = readPublic('index.html');
    const wins = html.indexOf('id="lobby-stat-ai-wins"');
    const losses = html.indexOf('id="lobby-stat-ai-losses"');
    const avg = html.indexOf('id="lobby-stat-avg"');
    assert.ok(wins !== -1 && losses !== -1 && avg !== -1);
    assert.ok(wins < losses, 'поражения идут после побед');
    assert.ok(losses < avg, 'средняя длина — последняя карточка');
  });

  it('счётчик идущих партий — в заголовке блока #lobby-rooms-wrap', () => {
    const html = readPublic('index.html');
    assert.match(
      html,
      /<div class="lobby-rooms-head">\s*<span class="lobby-label" data-i18n="lobby\.liveRooms">Идущие партии<\/span>\s*<b id="lobby-rooms-count" class="lobby-rooms-count">0<\/b>\s*<\/div>/
    );
    const wrap = html.indexOf('id="lobby-rooms-wrap"');
    const count = html.indexOf('id="lobby-rooms-count"');
    const list = html.indexOf('id="lobby-rooms"');
    assert.ok(wrap < count && count < list, 'счётчик внутри блока, до списка карточек');
  });

  it('подсказка ранга профиля: title у #lobby-profile, aria-label сохранён', () => {
    const html = readPublic('index.html');
    assert.match(
      html,
      /<div id="lobby-profile"[^>]*aria-label="Профиль игрока"[^>]*title="Общий ранг сервера: \+1 уровень за каждые 3 победы над ИИ">/
    );
    // Ранг остаётся декором: ник и уровень на месте.
    assert.ok(html.includes('<span id="lobby-profile-nick" class="lobby-profile-nick">Гость</span>'));
    assert.ok(html.includes('id="lobby-profile-level"'));
  });

  it('legacy-плашки #lobby-stats / #lobby-stats-extra не изменены (sr-only, совместимость)', () => {
    const html = readPublic('index.html');
    assert.ok(html.includes('Сыграно партий: 0 · Побед над ИИ: 0 · Активных комнат: 0'));
    assert.match(html, /id="lobby-stats-extra" class="lobby-stats-extra" aria-live="polite"><\/div>/);
  });
});

describe('style.css: зазор «цифра — подпись» и счётчик идущих партий', () => {
  it('цифра и подпись не слипаются: gap 2px и line-height 1.15 вместо 1.05', () => {
    const css = readPublic('style.css');
    const start = css.indexOf('#lobby .lobby-stat-body {');
    assert.ok(start !== -1, 'правило #lobby .lobby-stat-body на месте');
    const body = css.slice(start, css.indexOf('}', start));
    assert.match(body, /flex-direction:\s*column;/);
    assert.match(body, /gap:\s*2px;/);
    assert.match(body, /line-height:\s*1\.15;/);
    assert.equal(/line-height:\s*1\.05;/.test(body), false, 'прежний line-height 1.05 убран');
  });

  it('на узких экранах карточка остаётся в одну строку (row + gap 4px)', () => {
    const css = readPublic('style.css');
    const start = css.lastIndexOf('#lobby .lobby-stat-body {');
    assert.ok(start !== -1);
    const body = css.slice(start, css.indexOf('}', start));
    assert.match(body, /flex-direction:\s*row;/);
    assert.match(body, /align-items:\s*baseline;/);
    assert.match(body, /gap:\s*4px;/);
  });

  it('бейдж лидера с долей: плотный трекинг, значение не разрывается', () => {
    const css = readPublic('style.css');
    const badgeStart = css.indexOf('#lobby .lobby-leader-badge {');
    assert.ok(badgeStart !== -1, 'правило .lobby-leader-badge на месте');
    const badge = css.slice(badgeStart, css.indexOf('}', badgeStart));
    assert.match(badge, /letter-spacing:\s*0\.03em;/);
    const valueStart = css.indexOf('#lobby .lobby-leader-value {');
    assert.ok(valueStart !== -1, 'правило .lobby-leader-value на месте');
    const value = css.slice(valueStart, css.indexOf('}', valueStart));
    assert.match(value, /white-space:\s*nowrap;/);
  });

  it('заголовок списка идущих партий и пилюля-счётчик оформлены', () => {
    const css = readPublic('style.css');
    const headStart = css.indexOf('#lobby .lobby-rooms-head {');
    assert.ok(headStart !== -1, 'правило .lobby-rooms-head на месте');
    const head = css.slice(headStart, css.indexOf('}', headStart));
    assert.match(head, /display:\s*flex;/);
    assert.match(head, /align-items:\s*center;/);
    assert.match(head, /gap:\s*5px;/);
    const countStart = css.indexOf('#lobby .lobby-rooms-count {');
    assert.ok(countStart !== -1, 'правило .lobby-rooms-count на месте');
    const count = css.slice(countStart, css.indexOf('}', countStart));
    assert.match(count, /border-radius:\s*999px;/);
    assert.match(count, /font-variant-numeric:\s*tabular-nums;/);
  });
});


describe('client.js: цифры, доля лидера и счётчик liveRooms', () => {
  it('LOBBY_STAT_IDS: карточка поражений и счётчик партий вместо «Активных комнат»', () => {
    const client = readPublic('client.js');
    assert.match(client, /aiLosses: 'lobby-stat-ai-losses',/);
    assert.match(client, /roomsCount: 'lobby-rooms-count',/);
    assert.equal(client.includes("lobby-stat-rooms'"), false, 'ссылок на удалённую карточку нет');
  });

  it('statsColorWins: сумма побед по цветам знамён — знаменатель доли лидера', () => {
    const client = readPublic('client.js');
    const start = client.indexOf('function statsColorWins(snapshot) {');
    assert.ok(start !== -1, 'функция statsColorWins на месте');
    const body = client.slice(start, client.indexOf('\n}', start));
    assert.match(body, /for \(const color of STATS_COLOR_ORDER\) total \+= statsCount\(wins\[color\]\);/);
    assert.match(body, /return total;/);
  });

  it('renderLobbyStatCards: played / aiWins / aiLosses / avg с «ходов» / leader с долей', () => {
    const client = readPublic('client.js');
    const start = client.indexOf('function renderLobbyStatCards() {');
    assert.ok(start !== -1);
    const body = client.slice(start, client.indexOf('\n}', start));
    assert.match(
      body,
      /setLobbyTextById\(LOBBY_STAT_IDS\.played, String\(statsCount\(s\.totalFinished\)\)\);/
    );
    assert.match(
      body,
      /setLobbyTextById\(LOBBY_STAT_IDS\.aiWins, String\(statsCount\(s\.aiHumanWins\)\)\);/
    );
    assert.match(
      body,
      /setLobbyTextById\(LOBBY_STAT_IDS\.aiLosses, String\(statsCount\(s\.aiBotWins\)\)\);/
    );
    assert.match(body, /t\('lobby\.turnsValue', \{ value: avg\.toFixed\(1\) \}\)/);
    assert.match(body, /t\('lobby\.leaderShare', \{/);
    assert.match(body, /color: colorLabel\(leader\),/);
    assert.match(body, /wins: statsCount\(wins\[leader\]\),/);
    assert.match(body, /total: statsColorWins\(s\),/);
    assert.match(
      body,
      /setLobbyTextById\(LOBBY_STAT_IDS\.level, t\('lobby\.profileLevel', \{ level: lobbyProfileLevel\(s\) \}\)\);/
    );
  });

  it('renderLobbyRooms: счётчик liveCount в заголовке, блок скрыт при нуле', () => {
    const client = readPublic('client.js');
    const start = client.indexOf('function renderLobbyRooms() {');
    assert.ok(start !== -1);
    const body = client.slice(start, client.indexOf('\n}', start));
    assert.match(body, /let liveCount = 0;/);
    assert.match(body, /lobbyRoomsEl\.appendChild\(lobbyRoomRow\(entry\)\);\s*liveCount \+= 1;/);
    assert.match(body, /setLobbyTextById\(LOBBY_STAT_IDS\.roomsCount, String\(liveCount\)\);/);
    assert.match(body, /lobbyRoomsWrapEl\.hidden = liveCount === 0;/);
    // Старый счётчик по childElementCount больше не используется.
    assert.equal(client.includes('lobbyRoomsEl.childElementCount === 0'), false);
  });
});


describe('client.js: подписи, подсказка профиля и неизменность старых плашек', () => {
  it('applyStaticLanguage: подписи новых карточек и title профиля переводятся', () => {
    const client = readPublic('client.js');
    assert.match(client, /setTextById\('lobby-stat-ai-losses-label', 'lobby\.statAiLosses'\);/);
    assert.match(client, /setTextById\('lobby-stat-avg-label', 'lobby\.statAvgLength'\);/);
    assert.match(client, /lobbyProfile\.setAttribute\('title', t\('lobby\.profileLevelTitle'\)\);/);
    // Заголовок блока «Идущие партии» переводится (раньше оставался русским в EN).
    assert.match(
      client,
      /const liveRoomsLabel = document\.querySelector\('#lobby-rooms-wrap \.lobby-label'\);\s*if \(liveRoomsLabel\) liveRoomsLabel\.textContent = t\('lobby\.liveRooms'\);/
    );
    assert.equal(client.includes('lobby-stat-rooms-label'), false, 'подписи удалённой карточки нет');
  });

  it('уровень профиля остаётся декором: 1 + победы/3, как и в подсказке', () => {
    const client = readPublic('client.js');
    assert.match(client, /const LOBBY_PROFILE_LEVEL_WINS = 3;/);
    assert.match(
      client,
      /return 1 \+ Math\.floor\(statsCount\(s\.aiHumanWins\) \/ LOBBY_PROFILE_LEVEL_WINS\);/
    );
    // Правило из подсказки (title) совпадает с константой.
    assert.match(i18n.t('lobby.profileLevelTitle', {}, 'ru'), /\+1 уровень за каждые 3 победы над ИИ/);
  });

  it('старые плашки статистики не изменились (formatLobbyStats / formatLobbyStatsExtra)', () => {
    const client = readPublic('client.js');
    assert.match(client, /function formatLobbyStats\(snapshot\) \{/);
    assert.match(client, /`Сыграно партий: \$\{statsCount\(s\.totalFinished\)\} · ` \+/);
    assert.match(client, /`Активных комнат: \$\{statsCount\(s\.activeRooms\)\}`/);
    assert.match(client, /function formatLobbyStatsExtra\(snapshot\) \{/);
  });
});

describe('i18n: новые ключи RU/EN', () => {
  it('словари: ключи есть в обоих языках', () => {
    for (const key of [
      'lobby.statAiLosses',
      'lobby.turnsValue',
      'lobby.leaderShare',
      'lobby.profileLevelTitle',
    ]) {
      assert.ok(i18n.hasKey('ru', key), `ru: есть ключ ${key}`);
      assert.ok(i18n.hasKey('en', key), `en: есть ключ ${key}`);
    }
  });

  it('lobby.turnsValue: единица измерения средней длины партии', () => {
    assert.equal(i18n.t('lobby.turnsValue', { value: '13.8' }, 'ru'), '13.8 ходов');
    assert.equal(i18n.t('lobby.turnsValue', { value: '13.8' }, 'en'), '13.8 turns');
    assert.equal(i18n.t('lobby.turnsValue', { value: '5.0' }, 'ru'), '5.0 ходов');
  });

  it('lobby.leaderShare: доля лидера по цветам', () => {
    assert.equal(
      i18n.t('lobby.leaderShare', { color: 'Синий', wins: 4, total: 7 }, 'ru'),
      'Синий · 4 из 7'
    );
    assert.equal(
      i18n.t('lobby.leaderShare', { color: 'Blue', wins: 4, total: 7 }, 'en'),
      'Blue · 4 of 7'
    );
  });

  it('lobby.statAiLosses / lobby.statAvgLength: подписи карточек', () => {
    assert.equal(i18n.t('lobby.statAiLosses', {}, 'ru'), 'Поражений от ИИ');
    assert.equal(i18n.t('lobby.statAiLosses', {}, 'en'), 'Losses to AI');
    assert.equal(i18n.t('lobby.statAvgLength', {}, 'ru'), 'Средняя длина');
    assert.equal(i18n.t('lobby.statAvgLength', {}, 'en'), 'Average length');
  });

  it('lobby.profileLevelTitle: пояснение ранга, в EN без кириллицы', () => {
    const ru = i18n.t('lobby.profileLevelTitle', {}, 'ru');
    const en = i18n.t('lobby.profileLevelTitle', {}, 'en');
    assert.equal(ru, 'Общий ранг сервера: +1 уровень за каждые 3 победы над ИИ');
    assert.equal(en, 'Server-wide rank: +1 level for every 3 wins vs AI');
    assert.equal(/[А-Яа-яЁё]/.test(en), false, 'EN без кириллицы');
  });
});

describe('style.css: компактная сетка статистики 2 × 2', () => {
  it('базовое правило .lobby-stat-cards: две колонки и зазор 8px', () => {
    const css = readPublic('style.css');
    const start = css.indexOf('#lobby .lobby-stat-cards {');
    assert.ok(start !== -1, 'правило #lobby .lobby-stat-cards на месте');
    const rule = css.slice(start, css.indexOf('}', start));
    assert.match(rule, /display:\s*grid;/);
    assert.match(rule, /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/);
    assert.match(rule, /gap:\s*8px;/);
    assert.equal(
      /grid-template-columns:\s*minmax\(0,\s*1fr\);/.test(rule),
      false,
      'вертикальной стопки в одну колонку больше нет'
    );
  });

  it('единственное правило сетки: медиа-блоки не возвращают одну колонку и не сжимают зазор', () => {
    const css = readPublic('style.css');
    const rules = css.match(/#lobby \.lobby-stat-cards \{[^}]*\}/g) || [];
    assert.equal(rules.length, 1, 'сетка 2 × 2 задаётся один раз — для всех ширин');
    // Селектор встречается в CSS ровно один раз (в базовом правиле) — медиа-блоки
    // больше не переопределяют ни колонки, ни зазор карточек статистики.
    assert.equal((css.match(/#lobby \.lobby-stat-cards/g) || []).length, 1);
  });

  it('в узкой правой колонке (196px) карточки компактнее: медиа-блок после базовых правил', () => {
    const css = readPublic('style.css');
    const baseStart = css.indexOf('#lobby .lobby-stat-cards {');
    const mediaStart = css.lastIndexOf('@media (min-width: 600px) {');
    assert.ok(mediaStart > baseStart, 'медиа-блок идёт после базовых правил карточек');
    const media = css.slice(mediaStart);
    assert.match(media, /#lobby \.lobby-stat-card \{[^}]*gap:\s*4px;/);
    assert.match(media, /#lobby \.lobby-stat-value \{[^}]*font-size:\s*11px;/);
    assert.match(media, /#lobby \.lobby-stat-label \{[^}]*font-size:\s*6\.5px;[^}]*letter-spacing:\s*0;/);
  });
});

// Динамическая проверка «честных цифр»: браузерный client.js не экспортирует функции,
// поэтому нужные чистые функции вырезаются из исходника и исполняются в песочнице
// с заглушкой DOM (setLobbyTextById складывает тексты в объект).
function extractClientFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start !== -1, `client.js: функция ${name} на месте`);
  const end = source.indexOf('\n}', start);
  assert.ok(end !== -1, `client.js: найден конец функции ${name}`);
  return source.slice(start, end + 2);
}

function statCardsRenderer() {
  const client = readPublic('client.js');
  const body = [
    'const COLOR_LABELS = {};',
    'let lobbyStats = {};',
    'const shown = {};',
    'function setLobbyTextById(id, text) { shown[id] = text; }',
    extractClientFunction(client, 'statsCount'),
    extractClientFunction(client, 'statsLeaderColor'),
    extractClientFunction(client, 'statsColorWins'),
    extractClientFunction(client, 'statsAvgTurns'),
    extractClientFunction(client, 'lobbyProfileLevel'),
    extractClientFunction(client, 'colorLabel'),
    extractClientFunction(client, 'renderLobbyStatCards'),
    'return { shown, setStats: (value) => { lobbyStats = value; }, renderLobbyStatCards };',
  ].join('\n');

  const factory = new Function(
    'LOBBY_STAT_IDS',
    'LOBBY_PROFILE_LEVEL_WINS',
    'STATS_COLOR_ORDER',
    't',
    'hasKey',
    'getLanguage',
    body
  );

  return factory(
    {
      played: 'lobby-stat-played',
      aiWins: 'lobby-stat-ai-wins',
      aiLosses: 'lobby-stat-ai-losses',
      avg: 'lobby-stat-avg',
      leader: 'lobby-leader-value',
      level: 'lobby-profile-level',
      roomsCount: 'lobby-rooms-count',
    },
    3,
    ['blue', 'red', 'green', 'gold'],
    (key, params) => i18n.t(key, params, 'ru'),
    (lang, key) => i18n.hasKey(lang, key),
    () => 'ru'
  );
}

describe('client.js: честные цифры карточек статистики (динамически)', () => {
  it('«Поражений от ИИ» берёт aiBotWins из payload, а не 0', () => {
    const api = statCardsRenderer();
    api.setStats({
      totalFinished: 3,
      pvpFinished: 0,
      aiHumanWins: 1,
      aiBotWins: 2,
      winsByColor: { blue: 2, red: 1, green: 0, gold: 0 },
      avgTurns: 13.8,
    });
    api.renderLobbyStatCards();

    assert.equal(api.shown['lobby-stat-played'], '3');
    assert.equal(api.shown['lobby-stat-ai-wins'], '1');
    assert.equal(api.shown['lobby-stat-ai-losses'], '2', 'реальное aiBotWins, а не 0');
    // Сходимость: Сыграно = Побед над ИИ + Поражений от ИИ (PvP = 0).
    assert.equal(
      Number(api.shown['lobby-stat-played']),
      Number(api.shown['lobby-stat-ai-wins']) + Number(api.shown['lobby-stat-ai-losses'])
    );
  });

  it('средняя длина — с единицей измерения, лидер — с долей побед', () => {
    const api = statCardsRenderer();
    api.setStats({
      totalFinished: 8,
      pvpFinished: 0,
      aiHumanWins: 4,
      aiBotWins: 4,
      winsByColor: { blue: 4, red: 3, green: 0, gold: 0 },
      avgTurns: 13.8,
    });
    api.renderLobbyStatCards();

    assert.equal(api.shown['lobby-stat-avg'], '13.8 ходов');
    assert.equal(api.shown['lobby-leader-value'], 'Синий · 4 из 7');
    assert.equal(api.shown['lobby-profile-level'], 'Уровень 2');
  });

  it('без завершённых партий — прочерки и нули', () => {
    const api = statCardsRenderer();
    api.setStats({ totalFinished: 0, aiHumanWins: 0, aiBotWins: 0, winsByColor: {} });
    api.renderLobbyStatCards();

    assert.equal(api.shown['lobby-stat-played'], '0');
    assert.equal(api.shown['lobby-stat-ai-losses'], '0');
    assert.equal(api.shown['lobby-stat-avg'], '—');
    assert.equal(api.shown['lobby-leader-value'], '—');
  });
});


