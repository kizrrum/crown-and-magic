'use strict';

// Ступень V1 — test/profiles.test.js.
// Мраморное хранилище профилей (server/profiles.js): путь вне репозитория, атомарная запись,
// PROFILES_PATH/SNAPSHOT_DISABLED, титулы, 8 каноничных достижений, Доска почёта (Топ-10).
// Плюс чистая клиентская логика «Зала славы» (public/profile_view.js), паритет ключей RU/EN,
// статические инварианты сервера/разметки/стилей/клиента и сокет-интеграция
// (дочерний сервер на PORT=0, временные файлы — в os.tmpdir(), не в data/).

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const profiles = require('../server/profiles');

const PROJECT_ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(PROJECT_ROOT, 'public');
const SERVER_DIR = path.join(PROJECT_ROOT, 'server');

const WS_AVAILABLE = typeof globalThis.WebSocket === 'function';
const DEFAULT_TIMEOUT_MS = 5000;

function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
}

function readServer(name) {
  return fs.readFileSync(path.join(SERVER_DIR, name), 'utf8');
}

function loadPublic(name) {
  return import(pathToFileURL(path.join(PUBLIC_DIR, name)).href);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tbs-profiles-'));
function tmpFile(name) {
  return path.join(TMP_DIR, name);
}

after(() => {
  try {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  } catch (err) {
    /* ignore */
  }
});

// ---------------------------------------------------------------------------
// 1. server/profiles.js — мраморное хранилище
// ---------------------------------------------------------------------------

describe('V1: server/profiles.js — хранилище профилей', () => {
  it('init на несуществующем файле: профилей нет, файл не создаётся до первой записи', () => {
    const file = tmpFile('empty-profiles.json');
    profiles.init({ filePath: file });
    assert.equal(profiles.getProfile('p-1'), null);
    assert.deepEqual(profiles.getLeaderboard(), []);
    assert.equal(fs.existsSync(file), false, 'отсутствующий файл не создаётся до первой записи');
    assert.equal(profiles.getFilePath(), file);
    assert.equal(profiles.isDisabled(), false);
  });

  it('путь по умолчанию — вне Git-репозитория: os.homedir()/.crown-and-magic/profiles.json', () => {
    const def = profiles.DEFAULT_FILE_PATH;
    assert.ok(def.includes(`${path.sep}.crown-and-magic${path.sep}`), `путь по умолчанию: ${def}`);
    assert.ok(def.endsWith('profiles.json'));
    assert.equal(def.startsWith(path.join(__dirname, '..', 'data')), false, 'не внутри data/');
  });

  it('syncProfile: создаёт профиль, нормализует имя (до 20 символов) и пишет файл атомарно', () => {
    const file = tmpFile('sync-profiles.json');
    profiles.init({ filePath: file });

    const created = profiles.syncProfile('p-1', '  Артас  ');
    assert.equal(created.profileId, 'p-1');
    assert.equal(created.name, 'Артас');
    assert.equal(created.winsTotal, 0);
    assert.equal(created.winsHardAi, 0);
    assert.equal(created.winsPvp, 0);
    assert.equal(created.winsRandomMap, 0);
    assert.equal(created.maxArtifactsInWin, 0);
    assert.equal(created.flawlessWins, 0);
    assert.equal(created.mageGuildWins, 0);
    assert.deepEqual(created.unlocked, []);
    assert.equal(created.achievements, 0);
    assert.deepEqual(created.title, { level: 1, id: 'recruit' });
    assert.ok(!Number.isNaN(Date.parse(created.updatedAt)));

    // файл записан атомарно (tmp → rename), временного файла не осталось
    assert.equal(fs.existsSync(file), true);
    assert.equal(fs.existsSync(`${file}.tmp`), false);
    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(onDisk.version, 1);
    assert.ok(!Number.isNaN(Date.parse(onDisk.savedAt)));
    assert.equal(onDisk.profiles['p-1'].name, 'Артас');

    // имя: длиннее 20 символов обрезается, управляющие символы отбрасываются
    const long = profiles.syncProfile('p-1', 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя');
    assert.equal(long.name.length, 20);
    const dirty = profiles.syncProfile('p-1', '\u0001Артас\u0007');
    assert.equal(dirty.name, 'Артас');

    // name не передан — имя не меняется; пустая строка — имя очищается («Гость» на клиенте)
    assert.equal(profiles.syncProfile('p-1').name, 'Артас');
    assert.equal(profiles.syncProfile('p-1', '').name, '');

    // мусорный profileId отклоняется и ничего не создаёт
    assert.equal(profiles.syncProfile(null, 'X'), null);
    assert.equal(profiles.syncProfile('', 'X'), null);
    assert.equal(profiles.syncProfile(42, 'X'), null);
    assert.equal(profiles.syncProfile('x'.repeat(65), 'X'), null);
    assert.equal(profiles.syncProfile('   ', 'X'), null);
  });

  it('disabled (SNAPSHOT_DISABLED): файл не читается и не пишется, профили только в памяти', () => {
    const seeded = tmpFile('disabled-seeded.json');
    profiles.init({ filePath: seeded });
    profiles.syncProfile('p-9', 'Сид');
    const before = fs.readFileSync(seeded, 'utf8');

    const fresh = tmpFile('disabled-new.json');
    profiles.init({ filePath: fresh, disabled: true });
    assert.equal(profiles.isDisabled(), true);
    assert.equal(profiles.getProfile('p-9'), null, 'существующий файл не читается');
    const inMemory = profiles.syncProfile('p-10', 'Память');
    assert.equal(inMemory.name, 'Память');
    assert.equal(fs.existsSync(fresh), false, 'в disabled-режиме файл не создаётся');
    assert.equal(fs.readFileSync(seeded, 'utf8'), before, 'файл профилей не тронут');
  });

  it('битый/чужой файл не роняет сервер: профили стартуют с пустого набора', () => {
    for (const [name, content] of [
      ['broken.json', '{oops'],
      ['array.json', '[]'],
      ['future.json', JSON.stringify({ version: 9, profiles: { 'p-1': { name: 'X' } } })],
      ['noprof.json', JSON.stringify({ version: 1 })],
    ]) {
      const file = tmpFile(name);
      fs.writeFileSync(file, content, 'utf8');
      profiles.init({ filePath: file });
      assert.equal(profiles.getProfile('p-1'), null, `${name}: профили не загружены`);
      assert.deepEqual(profiles.getLeaderboard(), []);
    }
  });

  it('перезапуск: сохранённые профили читаются, кривые значения нормализуются', () => {
    const file = tmpFile('reload-profiles.json');
    profiles.init({ filePath: file });
    profiles.recordWin('p-2', { vsAi: false, randomMap: true });
    const saved = profiles.getProfile('p-2');
    assert.equal(saved.winsTotal, 1);

    // «перезапуск» сервера
    profiles.init({ filePath: file });
    const reloaded = profiles.getProfile('p-2');
    assert.equal(reloaded.winsTotal, 1);
    assert.equal(reloaded.winsPvp, 1);
    assert.equal(reloaded.winsRandomMap, 1);
    assert.deepEqual(reloaded.unlocked, ['first_blood', 'explorer', 'arena_champion']);

    // кривые значения в файле → безопасные фолбэки
    const dirty = tmpFile('dirty-profiles.json');
    fs.writeFileSync(
      dirty,
      JSON.stringify({
        version: 1,
        profiles: {
          'p-3': {
            name: 42,
            winsTotal: 'много',
            winsPvp: -3,
            unlocked: ['nope', 'first_blood', 'first_blood', 'crown_legend'],
            updatedAt: 123,
          },
          '  ': { name: 'X' },
        },
      }),
      'utf8'
    );
    profiles.init({ filePath: dirty });
    const clean = profiles.getProfile('p-3');
    assert.equal(clean.name, '');
    assert.equal(clean.winsTotal, 0);
    assert.equal(clean.winsPvp, 0);
    assert.deepEqual(clean.unlocked, ['first_blood', 'crown_legend'], 'каноничный порядок, без дублей');
    assert.equal(clean.updatedAt, null);
  });
});

// ---------------------------------------------------------------------------
// 2. Иерархия титулов (расчёт на сервере по победам)
// ---------------------------------------------------------------------------

describe('V1: иерархия титулов', () => {
  it('пороги 0 / 1–2 / 3–5 / 6–9 / 10+', () => {
    assert.deepEqual(profiles.titleForWins(0), { level: 1, id: 'recruit' });
    assert.deepEqual(profiles.titleForWins(1), { level: 2, id: 'pathfinder' });
    assert.deepEqual(profiles.titleForWins(2), { level: 2, id: 'pathfinder' });
    assert.deepEqual(profiles.titleForWins(3), { level: 3, id: 'warlord' });
    assert.deepEqual(profiles.titleForWins(5), { level: 3, id: 'warlord' });
    assert.deepEqual(profiles.titleForWins(6), { level: 4, id: 'commander' });
    assert.deepEqual(profiles.titleForWins(9), { level: 4, id: 'commander' });
    assert.deepEqual(profiles.titleForWins(10), { level: 5, id: 'grand_marshal' });
    assert.deepEqual(profiles.titleForWins(99), { level: 5, id: 'grand_marshal' });
  });

  it('мусорные значения считаются как 0 побед; список титулов каноничный', () => {
    assert.deepEqual(profiles.titleForWins(null), { level: 1, id: 'recruit' });
    assert.deepEqual(profiles.titleForWins(-5), { level: 1, id: 'recruit' });
    assert.deepEqual(profiles.titleForWins('abc'), { level: 1, id: 'recruit' });
    assert.deepEqual(
      profiles.TITLE_TIERS.map((tier) => [tier.level, tier.id, tier.minWins]),
      [
        [1, 'recruit', 0],
        [2, 'pathfinder', 1],
        [3, 'warlord', 3],
        [4, 'commander', 6],
        [5, 'grand_marshal', 10],
      ]
    );
  });
});

// ---------------------------------------------------------------------------
// 3. 8 каноничных достижений — открываются авторитетно на сервере
// ---------------------------------------------------------------------------

describe('V1: 8 каноничных достижений', () => {
  it('каноничный список ID и порядок', () => {
    assert.deepEqual([...profiles.ACHIEVEMENT_IDS], [
      'first_blood',
      'veteran_slayer',
      'relic_hunter',
      'archmage',
      'flawless',
      'explorer',
      'arena_champion',
      'crown_legend',
    ]);
    assert.equal(profiles.RELIC_HUNTER_ARTIFACTS, 4);
    assert.equal(profiles.CROWN_LEGEND_WINS, 10);
  });

  it('каждое достижение открывается по своему условию', () => {
    profiles.init({ filePath: tmpFile('ach-first-blood.json'), disabled: true });
    // 1. first_blood + 7. arena_champion: победа в PvP над живым соперником
    const pvp = profiles.recordWin('a1', { vsAi: false, randomMap: false });
    assert.deepEqual(pvp.newlyUnlocked, ['first_blood', 'arena_champion']);
    assert.deepEqual(pvp.profile.unlocked, ['first_blood', 'arena_champion']);
    assert.equal(pvp.profile.winsPvp, 1);
    assert.equal(pvp.profile.winsTotal, 1);

    profiles.init({ filePath: tmpFile('ach-hard.json'), disabled: true });
    // 2. veteran_slayer: победа над ИИ «Ветеран» (hard)
    const hard = profiles.recordWin('a2', { vsAi: true, difficulty: 'hard' });
    assert.deepEqual(hard.newlyUnlocked, ['first_blood', 'veteran_slayer']);
    assert.equal(hard.profile.winsHardAi, 1);

    profiles.init({ filePath: tmpFile('ach-normal.json'), disabled: true });
    // победа над normal/easy не даёт «Убийцу Ветерана»
    const normal = profiles.recordWin('a3', { vsAi: true, difficulty: 'normal' });
    assert.deepEqual(normal.newlyUnlocked, ['first_blood']);
    assert.equal(normal.profile.winsHardAi, 0);

    profiles.init({ filePath: tmpFile('ach-relic.json'), disabled: true });
    // 3. relic_hunter: победа с 4 собранными артефактами (3 — не хватает)
    const three = profiles.recordWin('a4', { vsAi: true, artifacts: 3, hasMageGuild: true });
    assert.equal(three.newlyUnlocked.includes('relic_hunter'), false);
    // 4. archmage: победа с построенной Гильдией магов
    assert.equal(three.newlyUnlocked.includes('archmage'), true);
    assert.equal(three.profile.maxArtifactsInWin, 3);
    const four = profiles.recordWin('a4', { vsAi: true, artifacts: 4 });
    assert.equal(four.newlyUnlocked.includes('relic_hunter'), true);
    assert.equal(four.profile.maxArtifactsInWin, 4);

    profiles.init({ filePath: tmpFile('ach-flawless.json'), disabled: true });
    // 5. flawless: бой без единой потери существ
    const flawless = profiles.recordFlawless('a5');
    assert.deepEqual(flawless.newlyUnlocked, ['flawless']);
    assert.equal(flawless.profile.flawlessWins, 1);

    profiles.init({ filePath: tmpFile('ach-explorer.json'), disabled: true });
    // 6. explorer: победа на случайной карте
    const explorer = profiles.recordWin('a6', { vsAi: true, randomMap: true });
    assert.deepEqual(explorer.newlyUnlocked, ['first_blood', 'explorer']);
    assert.equal(explorer.profile.winsRandomMap, 1);
  });

  it('crown_legend — 10 побед; повторные победы не дублируют достижения', () => {
    profiles.init({ filePath: tmpFile('ach-legend.json'), disabled: true });
    let last = null;
    for (let i = 1; i <= 9; i++) last = profiles.recordWin('a7', { vsAi: false });
    assert.equal(last.profile.unlocked.includes('crown_legend'), false);
    assert.deepEqual(last.newlyUnlocked, [], 'после первой победы новых достижений нет');

    const tenth = profiles.recordWin('a7', { vsAi: false });
    assert.deepEqual(tenth.newlyUnlocked, ['crown_legend']);
    assert.equal(tenth.profile.winsTotal, 10);
    assert.deepEqual(tenth.profile.title, { level: 5, id: 'grand_marshal' });

    const eleventh = profiles.recordWin('a7', { vsAi: false });
    assert.deepEqual(eleventh.newlyUnlocked, [], 'повторно ничего не открывается');
    assert.deepEqual(eleventh.profile.unlocked, tenth.profile.unlocked);
    assert.equal(
      new Set(eleventh.profile.unlocked).size,
      eleventh.profile.unlocked.length,
      'без дублей в unlocked'
    );
    assert.equal(eleventh.profile.achievements, eleventh.profile.unlocked.length);
  });

  it('мусорный вход не роняет запись (recordWin/recordFlawless без отчёта)', () => {
    profiles.init({ filePath: tmpFile('ach-garbage.json'), disabled: true });
    const win = profiles.recordWin('a8', null);
    assert.equal(win.profile.winsTotal, 1);
    assert.equal(profiles.recordWin(null, {}), null);
    assert.equal(profiles.recordFlawless(''), null);
  });
});

// ---------------------------------------------------------------------------
// 4. «Безупречный тактик» — чистая проверка финального удара
// ---------------------------------------------------------------------------

describe('V1: isFlawlessBattle (финальный удар боя)', () => {
  function unit(owner, count, initialCount) {
    return { owner, count, initialCount };
  }
  function finalBattle(attackerId, defenderId, units, ended) {
    return { battle: { attackerId, defenderId, units }, ended };
  }

  it('победившая сторона без потерь — id победителя', () => {
    const battle = finalBattle(
      'p1',
      'neutral',
      [unit('p1', 5, 5), unit('neutral', 0, 3)],
      'attacker_wins'
    );
    assert.equal(profiles.isFlawlessBattle(battle), 'p1');
  });

  it('потеря хотя бы одного существа — не безупречно', () => {
    const battle = finalBattle(
      'p1',
      'neutral',
      [unit('p1', 4, 5), unit('neutral', 0, 3)],
      'attacker_wins'
    );
    assert.equal(profiles.isFlawlessBattle(battle), null);
  });

  it('победа защитника-игрока (p2) тоже считается', () => {
    const battle = finalBattle('p1', 'p2', [unit('p1', 0, 2), unit('p2', 2, 2)], 'defender_wins');
    assert.equal(profiles.isFlawlessBattle(battle), 'p2');
  });

  it('победа монстра (neutral) достижения не даёт', () => {
    const battle = finalBattle(
      'p1',
      'neutral',
      [unit('p1', 0, 2), unit('neutral', 3, 3)],
      'defender_wins'
    );
    assert.equal(profiles.isFlawlessBattle(battle), null);
  });

  it('мусорный вход и пустой список отрядов — null', () => {
    assert.equal(profiles.isFlawlessBattle(null), null);
    assert.equal(profiles.isFlawlessBattle({}), null);
    assert.equal(profiles.isFlawlessBattle({ battle: {}, ended: 'attacker_wins' }), null);
    assert.equal(
      profiles.isFlawlessBattle({ battle: { attackerId: 'p1', units: [] }, ended: 'attacker_wins' }),
      null
    );
    assert.equal(
      profiles.isFlawlessBattle({
        battle: { attackerId: 'p1', units: [unit('p1', 0, 0)] },
        ended: 'attacker_wins',
      }),
      null
    );
  });
});

// ---------------------------------------------------------------------------
// 5. Доска почёта (Топ-10): фильтр, сортировка, лимит, только публичная часть
// ---------------------------------------------------------------------------

describe('V1: Доска почёта (getLeaderboard)', () => {
  it('в рейтинг попадают только профили с победами или заданным именем', () => {
    profiles.init({ filePath: tmpFile('board-filter.json'), disabled: true });
    profiles.syncProfile('anon', ''); // без побед и без имени — не в рейтинге
    profiles.syncProfile('named', 'Геллерт'); // имя есть — в рейтинге
    profiles.recordWin('winner', { vsAi: false }); // победа есть — в рейтинге

    const board = profiles.getLeaderboard();
    assert.deepEqual(board.map((e) => e.profileId), ['winner', 'named']);
    assert.equal(board[0].winsTotal, 1);
    assert.equal(board[1].winsTotal, 0);
  });

  it('сортировка: победы ↓, затем достижения ↓, затем имя ↑; лимит 10', () => {
    profiles.init({ filePath: tmpFile('board-sort.json'), disabled: true });
    for (let i = 1; i <= 12; i++) profiles.syncProfile(`p-${String(i).padStart(2, '0')}`, `Игрок ${i}`);
    // 3 победы + 1 достижение (first_blood) у p-01
    for (let i = 0; i < 3; i++) profiles.recordWin('p-01', { vsAi: true });
    // 2 победы + 3 достижения (first_blood, veteran_slayer, relic_hunter) у p-02
    profiles.recordWin('p-02', { vsAi: true, difficulty: 'hard', artifacts: 4 });
    profiles.recordWin('p-02', { vsAi: true });
    // 2 победы + 1 достижение у p-03 и p-04 — решает имя
    profiles.recordWin('p-03', { vsAi: true });
    profiles.recordWin('p-03', { vsAi: true });
    profiles.recordWin('p-04', { vsAi: true });
    profiles.recordWin('p-04', { vsAi: true });
    profiles.syncProfile('p-03', 'Анна');
    profiles.syncProfile('p-04', 'Борис');

    const board = profiles.getLeaderboard();
    assert.equal(board.length, 10, 'Топ-10, а не все 12 профилей');
    assert.equal(board[0].profileId, 'p-01');
    assert.equal(board[1].profileId, 'p-02');
    assert.deepEqual(
      board.slice(2, 4).map((e) => e.name),
      ['Анна', 'Борис'],
      'при равных победах и достижениях — по имени'
    );
    assert.equal(board[1].achievements, 3);
    assert.equal(board[0].achievements, 1);
    assert.equal(profiles.getLeaderboard(3).length, 3);
  });

  it('в рейтинг попадает только публичная часть профиля (без внутренних полей)', () => {
    profiles.init({ filePath: tmpFile('board-public.json'), disabled: true });
    profiles.recordWin('p-1', { vsAi: true, difficulty: 'hard', artifacts: 4, hasMageGuild: true });
    profiles.recordFlawless('p-1');
    const [entry] = profiles.getLeaderboard();
    assert.deepEqual(Object.keys(entry).sort(), [
      'achievements',
      'name',
      'profileId',
      'title',
      'winsTotal',
    ]);
    assert.deepEqual(entry.title, { level: 2, id: 'pathfinder' });
    assert.equal(entry.achievements, 5);
    assert.equal(entry.flawlessWins, undefined);
    assert.equal(entry.mageGuildWins, undefined);
    assert.equal(entry.unlocked, undefined);
    assert.equal(entry.maxArtifactsInWin, undefined);
  });

  it('возвращённые объекты — копии: мутация не меняет состояние сервера', () => {
    profiles.init({ filePath: tmpFile('board-copy.json'), disabled: true });
    profiles.recordWin('p-1', { vsAi: false });
    const first = profiles.getLeaderboard();
    first[0].winsTotal = 999;
    first[0].title.level = 5;
    const second = profiles.getLeaderboard();
    assert.equal(second[0].winsTotal, 1);
    assert.equal(second[0].title.level, 2);

    const profile = profiles.getProfile('p-1');
    profile.unlocked.push('crown_legend');
    assert.equal(profiles.getProfile('p-1').unlocked.includes('crown_legend'), false);
  });
});

// ---------------------------------------------------------------------------
// 6. public/profile_view.js — чистая логика «Зала славы» (ESM, без DOM)
// ---------------------------------------------------------------------------

describe('V1: public/profile_view.js — чистая логика Зала славы', () => {
  it('8 достижений, имя и титулы синхронны с server/profiles.js', async () => {
    const view = await loadPublic('profile_view.js');
    assert.deepEqual([...view.PROFILE_ACHIEVEMENT_IDS], [...profiles.ACHIEVEMENT_IDS]);
    assert.equal(view.PROFILE_NAME_MAX_LENGTH, profiles.MAX_NAME_LENGTH);
    assert.equal(view.PROFILE_LEADERBOARD_SIZE, profiles.LEADERBOARD_SIZE);
    assert.deepEqual(
      view.PROFILE_TITLE_TIERS.map((tier) => [tier.level, tier.id, tier.minWins]),
      profiles.TITLE_TIERS.map((tier) => [tier.level, tier.id, tier.minWins])
    );
    for (let wins = 0; wins <= 12; wins++) {
      assert.deepEqual(view.profileTitleForWins(wins), profiles.titleForWins(wins), `wins=${wins}`);
    }
    // в модуле нет генератора случайных чисел и обращений к DOM
    const source = readPublic('profile_view.js');
    assert.equal(/Math\.random\s*\(/.test(source), false);
    assert.equal(/document\./.test(source), false);
  });

  it('карточки достижений, имя, тост и строки Доски почёта (через i18n)', async () => {
    const i18n = await loadPublic('i18n.js');
    const view = await loadPublic('profile_view.js');
    try {
      i18n.setLanguage('ru', { persist: false });
      const cards = view.profileAchievementCards({
        unlocked: ['first_blood', 'crown_legend', 'nope'],
      });
      assert.equal(cards.length, 8);
      assert.equal(cards[0].unlocked, true);
      assert.equal(cards[1].unlocked, false);
      assert.match(cards[0].name, /Первая кровь/);
      assert.equal(cards[7].unlocked, true);

      assert.equal(view.profileDisplayName({ name: '' }), 'Гость');
      assert.equal(view.profileDisplayName({ name: 'Артас' }), 'Артас');
      assert.equal(view.achievementToastText([]), '');
      assert.match(
        view.achievementToastText(['first_blood']),
        /^🏆 Достижение открыто: Первая кровь$/
      );
      assert.match(
        view.profileRankText({ winsTotal: 3, unlocked: ['first_blood'] }),
        /Воевода · 3 побед · 1\/8/
      );

      const rows = view.leaderboardRows(
        [
          { profileId: 'a', name: 'Артас', winsTotal: 3, achievements: 2, title: { level: 3, id: 'warlord' } },
          { profileId: 'b', name: '', winsTotal: 1, achievements: 1, title: { level: 2, id: 'pathfinder' } },
        ],
        'a'
      );
      assert.equal(rows.length, 2);
      assert.equal(rows[0].rank, 1);
      assert.equal(rows[0].isMe, true);
      assert.equal(rows[0].title, 'Воевода');
      assert.equal(rows[1].name, 'Гость');
      assert.equal(rows[1].isMe, false);
      assert.match(rows[0].winsText, /3 побед/);
      assert.match(rows[0].achievementsText, /2\/8 достижений/);
    } finally {
      i18n.setLanguage('ru', { persist: false });
    }
  });

  it('открытие/закрытие окна: toggle/close/backdrop/escape и клик по фону', async () => {
    const view = await loadPublic('profile_view.js');
    assert.equal(view.profileModalNext(false, view.PROFILE_EVENTS.TOGGLE), true);
    assert.equal(view.profileModalNext(true, view.PROFILE_EVENTS.TOGGLE), false);
    for (const ev of [
      view.PROFILE_EVENTS.CLOSE,
      view.PROFILE_EVENTS.BACKDROP,
      view.PROFILE_EVENTS.ESCAPE,
    ]) {
      assert.equal(view.profileModalNext(true, ev), false);
    }
    assert.equal(view.profileModalNext(true, 'unknown'), true);
    assert.equal(view.isProfileBackdropClick({ id: 'profile-modal' }), true);
    assert.equal(view.isProfileBackdropClick({ dataset: { profileClose: '' } }), true);
    assert.equal(view.isProfileBackdropClick({ className: 'modal-backdrop' }), true);
    assert.equal(view.isProfileBackdropClick({ className: 'modal-card profile-card' }), false);
    assert.equal(view.isProfileBackdropClick(null), false);
    assert.equal(view.isProfileEscape({ key: 'Escape' }), true);
    assert.equal(view.isProfileEscape({ key: 'Enter' }), false);
  });
});

// ---------------------------------------------------------------------------
// 7. Протокол и статика: server.js, index.html, style.css, client.js, i18n.js
// ---------------------------------------------------------------------------

describe('V1: протокол и статика', () => {
  it('server.js: profile_sync → profile_update, победа и «безупречный» бой, статистика не тронута', () => {
    const source = readServer('server.js');
    assert.match(source, /const profiles = require\('\.\/profiles'\)/);
    assert.match(source, /socket\.on\('profile_sync'/);
    assert.match(source, /socket\.emit\('profile_update'/);
    assert.match(source, /io\.to\(socketId\)\.emit\('profile_update'/);
    assert.match(source, /profiles\.init\(\{/);
    assert.match(source, /filePath: process\.env\.PROFILES_PATH/);
    assert.match(source, /disabled: process\.env\.SNAPSHOT_DISABLED === '1'/);
    assert.match(source, /profiles\.getLeaderboard\(profiles\.LEADERBOARD_SIZE\)/);
    assert.match(source, /recordProfileWin\(room\)/);
    assert.match(source, /recordFlawlessBattle\(room, finalBattle\)/);
    // Лидерборд не утекает в статистику: payload /api/stats и stats_update прежний.
    const statsBlock = source.slice(
      source.indexOf('function statsPayload()'),
      source.indexOf('// Ступень V1: связка сокет')
    );
    assert.equal(/leaderboard|profiles\./.test(statsBlock), false, 'statsPayload без профилей');
    // Старые события и учёт партии на месте.
    assert.match(source, /io\.emit\('stats_update', statsPayload\(\)\)/);
    assert.match(source, /io\.to\(roomId\)\.emit\('game_over'/);
    assert.match(source, /room\.statsRecorded = true/);
  });

  it('index.html: окно «Зал славы», кнопка и бейдж профиля; прежние id и разметка целы', () => {
    const html = readPublic('index.html');
    for (const id of [
      'lobby-hall-btn',
      'lobby-profile-title',
      'profile-modal',
      'profile-title',
      'profile-close',
      'profile-rank',
      'profile-name-input',
      'profile-name-save',
      'profile-id-value',
      'profile-id-copy',
      'profile-achievements',
      'profile-leaderboard',
      'profile-ok',
    ]) {
      assert.ok(html.includes(`id="${id}"`), `нет #${id}`);
    }
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, 'дубли id');
    // Старые контракты лобби (test/lobby_cards.test.js) не тронуты.
    assert.ok(html.includes('<span id="lobby-profile-nick" class="lobby-profile-nick">Гость</span>'));
    assert.ok(html.includes('id="lobby-profile-level"'));
    assert.match(
      html,
      /<div id="lobby-profile"[^>]*aria-label="Профиль игрока"[^>]*title="Общий ранг сервера: \+1 уровень за каждые 3 победы над ИИ">/
    );
    assert.ok(html.includes('data-profile-close'));
    assert.ok(html.includes('maxlength="20"'));
  });

  it('style.css: мраморный блок V1 (сетка 8 достижений, Доска почёта, бейдж)', () => {
    const css = readPublic('style.css');
    for (const cls of [
      '.profile-achievements',
      '.profile-achievement',
      '.profile-achievement.is-unlocked',
      '.profile-board-row',
      '.profile-board-row.is-me',
      '.profile-id-value',
      '.lobby-hall-btn',
      '.profile-rank',
    ]) {
      assert.ok(css.includes(cls), `нет стиля ${cls}`);
    }
    assert.match(css, /grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/);
    assert.match(css, /@media \(max-width: 560px\)[\s\S]*\.profile-achievements/);
  });

  it('client.js: profileId из localStorage, profile_sync/profile_update и золотой тост', () => {
    const source = readPublic('client.js');
    assert.match(source, /from '\.\/profile_view\.js'/);
    assert.match(source, /PROFILE_ID_STORAGE_KEY/);
    assert.match(source, /function loadOrCreateProfileId\(/);
    assert.match(source, /const profileId = loadOrCreateProfileId\(\)/);
    assert.match(source, /socket\.emit\('profile_sync'/);
    assert.match(source, /socket\.on\('profile_update'/);
    assert.match(source, /emitProfileSync\(\)/);
    assert.match(source, /achievementToastText\(newlyUnlocked\)/);
    assert.match(source, /setProfileOpen\(/);
    assert.match(source, /profileNameSaveBtn\.addEventListener\('click'/);
    assert.match(source, /copyProfileId\(/);
    assert.match(source, /isProfileEscape\(event\)/);
    // ровно один Math.random — старый генератор sessionId (закреплено в test/i18n.test.js)
    assert.equal((source.match(/Math\.random/g) || []).length, 1);
    // новых кириллических литералов в client.js нет — все тексты через t(...)
    assert.equal(/'[^'\n]*Зал славы[^'\n]*'/.test(source), false);
    assert.equal(/'[^'\n]*Достижение открыто[^'\n]*'/.test(source), false);
  });

  it('i18n.js: ключи profile/achievement/title есть и в RU, и в EN', () => {
    const source = readPublic('i18n.js');
    const keys = [
      'profile.open',
      'profile.openAria',
      'profile.hallTitle',
      'profile.close',
      'profile.nameLabel',
      'profile.namePlaceholder',
      'profile.save',
      'profile.saved',
      'profile.rankLine',
      'profile.winsShort',
      'profile.achievementsShort',
      'profile.achievementsTitle',
      'profile.leaderboardTitle',
      'profile.leaderboardEmpty',
      'profile.you',
      'profile.idLabel',
      'profile.copyId',
      'profile.idCopied',
      'profile.achievementToast',
      'profile.hint',
      'profile.closeButton',
      'title.recruit',
      'title.pathfinder',
      'title.warlord',
      'title.commander',
      'title.grand_marshal',
    ];
    for (const id of profiles.ACHIEVEMENT_IDS) {
      keys.push(`achievement.${id}.name`, `achievement.${id}.desc`);
    }
    for (const key of keys) {
      const pattern = new RegExp(`'${key.replace(/\./g, '\\.')}':`, 'g');
      const count = (source.match(pattern) || []).length;
      assert.equal(count, 2, `${key} должен быть в ru и en (найдено ${count})`);
    }
    assert.equal((source.match(/\{titles\}/g) || []).length, 2, 'плейсхолдер {titles} в обоих словарях');
  });
});

// ---------------------------------------------------------------------------
// 8. Сокет-обвязка (как в test/stats.test.js: дочерний сервер на PORT=0)
// ---------------------------------------------------------------------------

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
      env: {
        ...process.env,
        PORT: '0',
        SNAPSHOT_DISABLED: '1',
        GRACE_MS: '60000',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer = null;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        child.kill();
      } catch (err2) {
        /* ignore */
      }
      reject(err);
    };

    timer = setTimeout(
      () => fail(new Error(`сервер не стартовал за 15 c\nstdout:\n${stdout}\nstderr:\n${stderr}`)),
      15000
    );

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      if (settled) return;
      const match = /TBS_PORT=(\d+)/.exec(stdout);
      if (!match) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        child,
        port: Number(match[1]),
        getLogs: () => stdout,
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

    child.once('exit', (code) => {
      fail(new Error(`сервер завершился до старта (code=${code})\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    });
  });
}

async function waitForHttp(port, timeoutMs = 5000) {
  const url = `http://127.0.0.1:${port}/`;
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
      lastError = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    await sleep(50);
  }
  throw new Error(`сервер не отвечает по ${url}: ${lastError && lastError.message}`);
}

// Минимальный клиент Socket.IO v4 поверх встроенного WebSocket (Engine.IO v4, transport=ws).
class IoSocket {
  constructor(port, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    this.timeoutMs = timeoutMs;
    this.messages = [];
    this.waiters = [];
    this.closedByTest = false;

    this.ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`);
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
    const index = this.waiters.findIndex(
      (w) => w.events.includes(event) && (!w.filter || w.filter(payload))
    );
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

  nextAny(events, { timeoutMs = this.timeoutMs, filter = null } = {}) {
    const list = Array.isArray(events) ? events : [events];
    const index = this.messages.findIndex(
      (m) => list.includes(m.event) && (!filter || filter(m.payload))
    );
    if (index !== -1) {
      return Promise.resolve(this.messages.splice(index, 1)[0]);
    }
    return new Promise((resolve, reject) => {
      const waiter = { events: list, filter, resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        const i = this.waiters.indexOf(waiter);
        if (i !== -1) this.waiters.splice(i, 1);
        reject(new Error(`timeout ${timeoutMs} мс: не пришло ${list.join(' | ')}`));
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }

  async next(event, options = {}) {
    const message = await this.nextAny([event], options);
    return message.payload;
  }

  hasEvent(event) {
    return this.messages.some((m) => m.event === event);
  }

  emit(event, payload) {
    this.ws.send(`42${JSON.stringify([event, payload])}`);
  }

  async join(roomId, sessionId) {
    const payload = sessionId === undefined ? { roomId } : { roomId, sessionId };
    this.emit('join_room', payload);
    return this.nextAny(['room_joined', 'action_rejected']);
  }

  action(roomId, action) {
    this.emit('action', { roomId, action });
  }

  battleAction(roomId, action) {
    this.emit('battle_action', { roomId, action });
  }

  animationComplete(roomId, actionId) {
    this.emit('animation_complete', { roomId, actionId });
  }

  // Ступень V1: profile_sync { profileId, name? } → profile_update.
  async syncProfile(profileId, name) {
    const payload = { profileId };
    if (name !== undefined) payload.name = name;
    this.emit('profile_sync', payload);
    return this.next('profile_update');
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

// Два игрока в одной комнате: p1 (клиент a) и p2 (клиент b) + ожидание game_start.
// Стартовый stats_update (приходит каждому сокету на connect) сразу вычитывается.
// options.profileA / profileB (ступень V1) — синхронизация профиля до входа в комнату.
async function joinTwoPlayers(port, roomId, options = {}) {
  const sessionA = `sess-${roomId}-a`;
  const sessionB = `sess-${roomId}-b`;

  const a = await connect(port);
  const b = await connect(port);

  await a.next('stats_update');
  await b.next('stats_update');

  if (options.profileA) await a.syncProfile(options.profileA, options.nameA);
  if (options.profileB) await b.syncProfile(options.profileB, options.nameB);

  const joinedA = await a.join(roomId, sessionA);
  assert.equal(joinedA.event, 'room_joined');
  assert.equal(joinedA.payload.playerId, 'p1');
  assert.equal(joinedA.payload.waiting, true);

  const startA = a.next('game_start');
  const startB = b.next('game_start');
  const joinedB = await b.join(roomId, sessionB);
  assert.equal(joinedB.event, 'room_joined');
  assert.equal(joinedB.payload.playerId, 'p2');

  const [gameA, gameB] = await Promise.all([startA, startB]);
  assert.equal(gameA.state.roomId, roomId);
  assert.equal(gameB.state.roomId, roomId);

  return { a, b, sessionA, sessionB };
}

const LOCK_CLEAR_REASONS = ['unknown_action', 'not_your_turn', 'wrong_phase'];

async function waitLockClear(roomId, client, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    client.action(roomId, { type: '__lock_probe__' });
    const { reason } = await client.next('action_rejected');
    if (LOCK_CLEAR_REASONS.includes(reason)) return;
    if (reason !== 'animation_in_progress') {
      throw new Error(`неожиданная причина на пробном действии: ${reason}`);
    }
    if (Date.now() > deadline) {
      throw new Error('animationLock не снялся за отведённое время');
    }
    await sleep(20);
  }
}

async function ackAnimation(roomId, clients, actionId) {
  for (const client of clients) client.animationComplete(roomId, actionId);
  await waitLockClear(roomId, clients[0]);
}

// Действие карты от имени actor: ждём state_update/game_over у всех, при state_update — ack.
async function gameAction(roomId, clients, actor, action) {
  const waits = clients.map((c) => c.nextAny(['state_update', 'game_over']));
  actor.action(roomId, action);
  const results = await Promise.all(waits);
  const first = results[0];
  for (const r of results) assert.equal(r.event, first.event, 'событие должно прийти всем в комнате');

  if (first.event === 'state_update') {
    await ackAnimation(roomId, clients, first.payload.actionId);
  }
  return first;
}

// Боевое действие от имени actor: battle_update → ack; state_update/game_over — как есть.
async function battleAction(roomId, clients, actor, action) {
  const waits = clients.map((c) => c.nextAny(['battle_update', 'state_update', 'game_over']));
  actor.battleAction(roomId, action);
  const results = await Promise.all(waits);
  const first = results[0];
  for (const r of results) assert.equal(r.event, first.event, 'событие должно прийти всем в комнате');

  if (first.event !== 'game_over') {
    await ackAnimation(roomId, clients, first.payload.actionId);
  }
  return first;
}

// ---------------------------------------------------------------------------
// 9. Интеграция: profile_sync → profile_update, победа в партии и рестарт сервера
// ---------------------------------------------------------------------------

describe(
  'V1: profile_sync → profile_update, победа в партии и рестарт сервера',
  { skip: WS_AVAILABLE ? false : 'нужен глобальный WebSocket (Node 22+)' },
  () => {
    let server = null;
    let port = 0;
    const profilesFile = tmpFile('integration-profiles.json');
    const statsFile = tmpFile('integration-stats.json');
    const roomsFile = tmpFile('integration-rooms.json');
    const env = {
      SNAPSHOT_DISABLED: '0',
      SNAPSHOT_PATH: roomsFile,
      SNAPSHOT_DEBOUNCE_MS: '10',
      STATS_PATH: statsFile,
      PROFILES_PATH: profilesFile,
    };
    const openClients = [];

    before(async () => {
      server = await startServer(env);
      port = server.port;
      await waitForHttp(port);
      assert.equal(fs.existsSync(profilesFile), false, 'на старте файла профилей ещё нет');
    });

    after(async () => {
      for (const client of openClients) {
        try {
          client.close();
        } catch (err) {
          /* ignore */
        }
      }
      if (server) await server.stop();
    });

    it('profile_sync: профиль, пустые достижения и Топ-10 только из публичных полей', async () => {
      const client = await connect(port);
      openClients.push(client);
      await client.next('stats_update');

      const first = await client.syncProfile('prof-p1', '  Артас  ');
      assert.deepEqual(first.newlyUnlocked, []);
      assert.equal(first.profile.profileId, 'prof-p1');
      assert.equal(first.profile.name, 'Артас');
      assert.equal(first.profile.winsTotal, 0);
      assert.deepEqual(first.profile.unlocked, []);
      assert.deepEqual(first.profile.title, { level: 1, id: 'recruit' });
      assert.equal(first.leaderboard.length, 1);
      assert.deepEqual(Object.keys(first.leaderboard[0]).sort(), [
        'achievements',
        'name',
        'profileId',
        'title',
        'winsTotal',
      ]);
      assert.equal(first.leaderboard[0].profileId, 'prof-p1');

      // имя обновляется (обрезка до 20) и пустое имя = «Гость» на клиенте
      const renamed = await client.syncProfile('prof-p1', 'Король Артас Победоносный');
      assert.equal(renamed.profile.name.length, 20);
      const cleared = await client.syncProfile('prof-p1', '');
      assert.equal(cleared.profile.name, '');
      const named = await client.syncProfile('prof-p1', 'Артас');
      assert.equal(named.profile.name, 'Артас');

      // мусорный profileId — молчание (ответа нет), сервер жив
      client.emit('profile_sync', { profileId: null });
      await sleep(80);
      assert.equal(client.hasEvent('profile_update'), false);

      assert.equal(fs.existsSync(profilesFile), true, 'файл профилей создан');
      const onDisk = JSON.parse(fs.readFileSync(profilesFile, 'utf8'));
      assert.equal(onDisk.version, 1);
      assert.equal(onDisk.profiles['prof-p1'].name, 'Артас');

      // /api/stats не изменился: профилей и лидерборда в статистике нет
      const res = await fetch(`http://127.0.0.1:${port}/api/stats`);
      const body = await res.json();
      assert.equal(body.leaderboard, undefined);
      assert.equal(body.profiles, undefined);
      assert.equal(body.activeRooms, 0);
    });

    it('PvP-партия до game_over: победитель получает profile_update, проигравший — нет', async () => {
      const roomId = 'v1-pvp';
      const { a, b } = await joinTwoPlayers(port, roomId, {
        profileA: 'prof-p1',
        nameA: 'Артас',
        profileB: 'prof-p2',
        nameB: 'Сильвана',
      });
      openClients.push(a, b);
      const clients = [a, b];

      // сближение героев (маршрут из test/stats.test.js; карта 24×18, 8 очков хода):
      await gameAction(roomId, clients, a, { type: 'move_hero', to: { x: 4, y: 3 } });
      await gameAction(roomId, clients, a, { type: 'move_hero', to: { x: 6, y: 4 } });
      await gameAction(roomId, clients, a, { type: 'end_turn' });
      await gameAction(roomId, clients, b, { type: 'move_hero', to: { x: 19, y: 14 } });
      await gameAction(roomId, clients, b, { type: 'move_hero', to: { x: 17, y: 13 } });
      await gameAction(roomId, clients, b, { type: 'end_turn' });
      await gameAction(roomId, clients, a, { type: 'move_hero', to: { x: 9, y: 5 } });
      await gameAction(roomId, clients, a, { type: 'move_hero', to: { x: 11, y: 7 } });
      await gameAction(roomId, clients, a, { type: 'end_turn' });
      await gameAction(roomId, clients, b, { type: 'move_hero', to: { x: 15, y: 11 } });
      await gameAction(roomId, clients, b, { type: 'move_hero', to: { x: 12, y: 10 } });
      await gameAction(roomId, clients, b, { type: 'end_turn' });
      const started = await gameAction(roomId, clients, a, { type: 'move_hero', to: { x: 12, y: 10 } });
      assert.equal(started.payload.state.phase, 'battle');

      // PvP-бой: сближение → fireball · fireball → добивающий удар (p1 терял существ)
      await battleAction(roomId, clients, a, { type: 'move', unitId: 'p1_pikeman_0', to: { x: 3, y: 3 } });
      await battleAction(roomId, clients, b, { type: 'move', unitId: 'p2_pikeman_0', to: { x: 4, y: 3 } });
      await battleAction(roomId, clients, a, {
        type: 'spell',
        unitId: 'p1_pikeman_0',
        spell: 'fireball',
        targetId: 'p2_pikeman_0',
      });
      await battleAction(roomId, clients, b, {
        type: 'spell',
        unitId: 'p2_pikeman_0',
        spell: 'fireball',
        targetId: 'p1_pikeman_0',
      });
      const finish = await battleAction(roomId, clients, a, {
        type: 'attack',
        unitId: 'p1_pikeman_0',
        targetId: 'p2_pikeman_0',
      });
      assert.equal(finish.event, 'game_over');
      assert.equal(finish.payload.winnerId, 'p1');

      const update = await a.next('profile_update');
      assert.equal(update.profile.winsTotal, 1);
      assert.equal(update.profile.winsPvp, 1);
      assert.deepEqual(update.newlyUnlocked, ['first_blood', 'arena_champion']);
      assert.deepEqual(update.profile.unlocked, ['first_blood', 'arena_champion']);
      assert.deepEqual(update.profile.title, { level: 2, id: 'pathfinder' });
      assert.equal(update.profile.flawlessWins, 0, 'в этом бою p1 терял существ');
      assert.equal(update.leaderboard[0].profileId, 'prof-p1');
      assert.equal(update.leaderboard[0].winsTotal, 1);
      assert.equal(update.leaderboard[0].achievements, 2);

      // проигравший p2 профиля не получает (только stats_update)
      await b.next('stats_update');
      await sleep(120);
      assert.equal(b.hasEvent('profile_update'), false, 'profile_update только победителю');

      // файл профилей: победа и достижения победителя, профиль проигравшего не тронут
      const onDisk = JSON.parse(fs.readFileSync(profilesFile, 'utf8'));
      assert.equal(onDisk.profiles['prof-p1'].winsTotal, 1);
      assert.equal(onDisk.profiles['prof-p1'].winsPvp, 1);
      assert.deepEqual(onDisk.profiles['prof-p1'].unlocked, ['first_blood', 'arena_champion']);
      assert.equal(onDisk.profiles['prof-p2'].winsTotal, 0);

      a.close();
      b.close();
    });

    it('рестарт сервера: профили читаются с диска, Топ-10 сохраняется', async () => {
      await server.stop();
      server = await startServer(env);
      port = server.port;
      await waitForHttp(port);

      const client = await connect(port);
      openClients.push(client);
      await client.next('stats_update');
      const update = await client.syncProfile('prof-p1');
      assert.equal(update.profile.winsTotal, 1);
      assert.equal(update.profile.name, 'Артас');
      assert.deepEqual(update.profile.unlocked, ['first_blood', 'arena_champion']);
      assert.deepEqual(update.leaderboard.map((e) => e.profileId), ['prof-p1', 'prof-p2']);
      client.close();
    });
  }
);












