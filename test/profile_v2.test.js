'use strict';

// Ступень V2 — test/profile_v2.test.js.
// Визуальные награды «Зала славы» и завершение ступени V:
//  • тема частиц «Драконье пламя» (public/lobby_particles.js) — вторая огненно-золотая
//    палитра, детерминированная смена темы у готового поля, замок до достижения;
//  • королевская рамка (winsTotal >= 1) и аура ранга (winsTotal >= 3) на бейдже профиля;
//  • перенос профиля по ID (public/profile_view.js + окно «Зал славы») и локальный кэш;
//  • статика разметки/стилей/клиента и паритет ключей RU/EN.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const PROJECT_ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(PROJECT_ROOT, 'public');

function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
}

function loadPublic(name) {
  return import(pathToFileURL(path.join(PUBLIC_DIR, name)).href);
}

// Минимальный макет Canvas-контекста: пишем вызовы в журнал (как в lobby_particles.test.js).
function makeCtx(log) {
  const ctx = {};
  const methods = [
    'clearRect',
    'save',
    'restore',
    'beginPath',
    'arc',
    'fill',
    'stroke',
    'moveTo',
    'lineTo',
  ];
  for (const m of methods) ctx[m] = (...args) => log.push({ m, args });
  for (const prop of ['globalCompositeOperation', 'lineWidth', 'lineCap', 'strokeStyle', 'fillStyle']) {
    let value;
    Object.defineProperty(ctx, prop, {
      get: () => value,
      set: (v) => {
        value = v;
        log.push({ m: 'set:' + prop, args: [v] });
      },
    });
  }
  return ctx;
}


describe('V2: тема частиц «Драконье пламя» (public/lobby_particles.js)', () => {
  it('константы темы: палитры, ключ localStorage и достижение-ключ veteran_slayer', async () => {
    const particles = await loadPublic('lobby_particles.js');
    assert.equal(particles.DEFAULT_PARTICLE_THEME, 'arcane');
    assert.equal(particles.PARTICLE_THEME_STORAGE_KEY, 'cm:particle-theme');
    assert.deepEqual([...particles.PARTICLE_THEME_ORDER], ['arcane', 'dragonfire']);
    assert.equal(particles.DRAGONFIRE_COLORS.length, 4, 'четыре огненно-золотых цвета');
    for (const hex of particles.DRAGONFIRE_COLORS) {
      assert.match(hex, /^#[0-9a-f]{6}$/, `цвет ${hex} в формате #rrggbb`);
    }
    assert.deepEqual(particles.particleThemeColors('arcane'), [
      '#d6a43a',
      '#ffe39a',
      '#4a7fd6',
      '#8fb4ec',
    ]);
    assert.deepEqual(particles.particleThemeColors('dragonfire'), [...particles.DRAGONFIRE_COLORS]);
    assert.equal(particles.particleThemeUnlockId('arcane'), null, 'исходная тема доступна всем');
    assert.equal(particles.particleThemeUnlockId('dragonfire'), 'veteran_slayer');
  });

  it('normalizeParticleTheme: мусор и чужое → arcane', async () => {
    const particles = await loadPublic('lobby_particles.js');
    assert.equal(particles.normalizeParticleTheme('dragonfire'), 'dragonfire');
    assert.equal(particles.normalizeParticleTheme('  DragonFire '), 'dragonfire');
    assert.equal(particles.normalizeParticleTheme(''), 'arcane');
    assert.equal(particles.normalizeParticleTheme(null), 'arcane');
    assert.equal(particles.normalizeParticleTheme(42), 'arcane');
  });

  it('isParticleThemeUnlocked: замок до победы над ИИ «Ветеран»', async () => {
    const particles = await loadPublic('lobby_particles.js');
    assert.equal(particles.isParticleThemeUnlocked('arcane', []), true);
    assert.equal(particles.isParticleThemeUnlocked('dragonfire', []), false);
    assert.equal(particles.isParticleThemeUnlocked('dragonfire', null), false);
    assert.equal(particles.isParticleThemeUnlocked('dragonfire', ['first_blood']), false);
    assert.equal(particles.isParticleThemeUnlocked('dragonfire', ['veteran_slayer']), true);
    assert.equal(
      particles.isParticleThemeUnlocked('dragonfire', { unlocked: ['first_blood', 'veteran_slayer'] }),
      true
    );
    assert.equal(particles.isParticleThemeUnlocked('dragonfire', { unlocked: 'nope' }), false);
  });

  it('createParticleField({ theme }) даёт огненную палитру и сохраняет детерминизм', async () => {
    const particles = await loadPublic('lobby_particles.js');
    const arcane = particles.createParticleField({ seed: 11, width: 320, height: 180, count: 60 });
    const fire = particles.createParticleField({
      seed: 11,
      width: 320,
      height: 180,
      count: 60,
      theme: 'dragonfire',
    });
    assert.equal(fire.theme, 'dragonfire');
    assert.equal(arcane.theme, 'arcane');
    for (let i = 0; i < fire.particles.length; i++) {
      assert.ok(
        particles.DRAGONFIRE_COLORS.includes(fire.particles[i].color),
        `цвет ${fire.particles[i].color} из огненной палитры`
      );
      assert.ok(particles.PARTICLE_COLORS.includes(arcane.particles[i].color));
      // Позиции, радиус и мерцание от темы не зависят — меняется только цвет.
      assert.equal(fire.particles[i].x, arcane.particles[i].x);
      assert.equal(fire.particles[i].y, arcane.particles[i].y);
      assert.equal(fire.particles[i].radius, arcane.particles[i].radius);
      assert.equal(fire.particles[i].twinkle, arcane.particles[i].twinkle);
    }
    const again = particles.createParticleField({
      seed: 11,
      width: 320,
      height: 180,
      count: 60,
      theme: 'dragonfire',
    });
    assert.deepEqual(again, fire, 'огненное поле детерминировано');
  });

  it('applyParticleTheme перекрашивает готовое поле в обе стороны и не двигает частицы', async () => {
    const particles = await loadPublic('lobby_particles.js');
    const field = particles.createParticleField({ seed: 5, width: 240, height: 120, count: 40 });
    const snapshot = field.particles.map((p) => ({ x: p.x, y: p.y, r: p.radius }));
    particles.applyParticleTheme(field, 'dragonfire');
    assert.equal(field.theme, 'dragonfire');
    for (const p of field.particles) {
      assert.ok(particles.DRAGONFIRE_COLORS.includes(p.color));
    }
    field.particles.forEach((p, i) => {
      assert.equal(p.x, snapshot[i].x);
      assert.equal(p.y, snapshot[i].y);
      assert.equal(p.radius, snapshot[i].r);
    });
    particles.applyParticleTheme(field, 'arcane');
    assert.equal(field.theme, 'arcane');
    for (const p of field.particles) assert.ok(particles.PARTICLE_COLORS.includes(p.color));
    // Мусорные аргументы безопасны.
    assert.equal(particles.applyParticleTheme(null, 'dragonfire'), null);
    assert.equal(particles.applyParticleTheme({ particles: null }, 'dragonfire').theme, undefined);
  });

  it('нить и кольцо волны у огненной темы пламенные', async () => {
    const particles = await loadPublic('lobby_particles.js');
    assert.equal(
      particles.linkColorForTheme({ theme: 'arcane' }, '#d6a43a', '#4a7fd6'),
      particles.LINK_COLORS.gold
    );
    assert.equal(
      particles.linkColorForTheme({ theme: 'dragonfire' }, '#ff7a18', '#ff4d1a'),
      particles.DRAGONFIRE_LINK_COLOR
    );
    const field = particles.createParticleField({
      seed: 3,
      width: 200,
      height: 100,
      count: 4,
      theme: 'dragonfire',
    });
    particles.pushParticleWave(field, 100, 50);
    const log = [];
    particles.drawWaves(makeCtx(log), field);
    const stroke = log.find((c) => c.m === 'set:strokeStyle');
    const { r, g, b } = particles.hexToRgb(particles.DRAGONFIRE_WAVE_COLOR);
    assert.ok(
      stroke && stroke.args[0].startsWith(`rgba(${r}, ${g}, ${b}, `),
      'кольцо волны окрашено в огненный цвет темы'
    );
  });
});


describe('V2: награды ранга, кэш и перенос профиля (public/profile_view.js)', () => {
  it('profileRankEffects: рамка с 1 победы (Следопыт), аура с 3 (Воевода)', async () => {
    const view = await loadPublic('profile_view.js');
    const zero = view.profileRankEffects({ winsTotal: 0 });
    assert.equal(zero.frame, false);
    assert.equal(zero.aura, false);
    assert.equal(zero.tier, 'recruit');

    const one = view.profileRankEffects({ winsTotal: 1 });
    assert.equal(one.frame, true, 'золотая окантовка со Следопыта');
    assert.equal(one.aura, false);
    assert.equal(one.tier, 'pathfinder');

    const three = view.profileRankEffects({ winsTotal: 3 });
    assert.equal(three.frame, true);
    assert.equal(three.aura, true, 'золотое свечение с Воеводы');
    assert.equal(three.tier, 'warlord');

    const ten = view.profileRankEffects(10);
    assert.equal(ten.aura, true);
    assert.equal(ten.tier, 'grand_marshal');

    const junk = view.profileRankEffects({ winsTotal: 'много' });
    assert.equal(junk.wins, 0);
    assert.equal(junk.frame, false);
    assert.equal(view.profileRankEffects(null).frame, false);
  });

  it('normalizeProfileIdInput повторяет правила сервера: trim, без управляющих, 1…64 знака', async () => {
    const view = await loadPublic('profile_view.js');
    assert.equal(view.PROFILE_ID_MAX_LENGTH, 64);
    assert.equal(
      view.normalizeProfileIdInput('  da488f9f-ccae-40c6-ac03-f9caafd39635  '),
      'da488f9f-ccae-40c6-ac03-f9caafd39635'
    );
    assert.equal(
      view.normalizeProfileIdInput('p-abc\u0000def'),
      'p-abcdef',
      'управляющие символы вырезаются'
    );
    assert.equal(view.normalizeProfileIdInput('   '), null);
    assert.equal(view.normalizeProfileIdInput(''), null);
    assert.equal(view.normalizeProfileIdInput(null), null);
    assert.equal(view.normalizeProfileIdInput(123), null);
    assert.equal(view.normalizeProfileIdInput('x'.repeat(64)), 'x'.repeat(64), 'ровно 64 знака — можно');
    assert.equal(view.normalizeProfileIdInput('x'.repeat(65)), null, 'длиннее 64 — нельзя');
  });

  it('кэш профиля: сериализация и безопасный разбор битого JSON', async () => {
    const view = await loadPublic('profile_view.js');
    assert.equal(view.PROFILE_CACHE_STORAGE_KEY, 'cm:profile-cache');
    const profile = { profileId: 'p-1', name: 'Царь', winsTotal: 4, unlocked: ['first_blood'] };
    const board = [{ profileId: 'p-1', name: 'Царь', winsTotal: 4, achievements: 1 }];
    const json = view.profileCacheToJson(profile, board);
    const back = view.profileCacheFromJson(json);
    assert.deepEqual(back.profile, profile);
    assert.deepEqual(back.leaderboard, board);
    assert.equal(view.profileCacheToJson(null, []), '', 'пустой кэш не пишется');
    assert.equal(view.profileCacheFromJson(''), null);
    assert.equal(view.profileCacheFromJson('{не json'), null);
    assert.equal(view.profileCacheFromJson('[1,2,3]'), null);
    assert.equal(view.profileCacheFromJson('{"profile":"строка","leaderboard":7}'), null);
  });

  it('статус синхронизации переводится на RU и EN', async () => {
    const view = await loadPublic('profile_view.js');
    const i18n = await loadPublic('i18n.js');
    i18n.setLanguage('ru');
    assert.equal(view.profileSyncStatusText(true), i18n.t('profile.syncing', {}, 'ru'));
    assert.match(view.profileSyncStatusText(true), /Синхронизация/);
    i18n.setLanguage('en');
    assert.equal(view.profileSyncStatusText(true), i18n.t('profile.syncing', {}, 'en'));
    assert.equal(/[А-Яа-яЁё]/.test(view.profileSyncStatusText(false)), false, 'в EN без кириллицы');
    i18n.setLanguage('ru');
  });
});


describe('V2: статика — разметка, стили, клиент и словари', () => {
  it('index.html: кнопка темы, статус синхронизации и поле привязки ID', () => {
    const html = readPublic('index.html');
    for (const id of [
      'lobby-particle-theme',
      'profile-sync-status',
      'profile-id-bind-input',
      'profile-id-bind-apply',
    ]) {
      assert.ok(html.includes(`id="${id}"`), `нет #${id}`);
    }
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, 'дубли id');
    // Прежние контракты V1 не тронуты.
    for (const id of ['lobby-hall-btn', 'lobby-profile', 'profile-modal', 'profile-id-copy']) {
      assert.ok(html.includes(`id="${id}"`), `потерян #${id}`);
    }
    assert.match(html, /id="profile-id-bind-input"[^>]*maxlength="64"/);
  });

  it('style.css: тёмно-золотая кнопка, рамка и аура ранга, кнопка темы', () => {
    const css = readPublic('style.css');
    assert.match(css, /\.lobby-hall-btn \{[\s\S]*?background: rgba\(22, 28, 23, 0\.9\);/);
    assert.match(css, /\.lobby-hall-btn \{[\s\S]*?color: #f2cd6c;/);
    assert.match(css, /\.lobby-hall-btn \{[\s\S]*?appearance: none;/);
    assert.match(css, /\.lobby-hall-btn \{[\s\S]*?border: 1px solid rgba\(214, 164, 58, 0\.55\);/);
    assert.match(css, /\.lobby-hall-btn:hover \{[\s\S]*?0 0 12px rgba\(242, 205, 108, 0\.45\)/);
    assert.match(css, /#lobby \.lobby-profile\.has-rank-frame \{/);
    assert.match(css, /#lobby \.lobby-profile\.has-rank-aura \{/);
    assert.match(css, /#lobby \.lobby-particle-theme \{/);
    assert.match(css, /\.profile-bind-row \{/);
    assert.match(css, /#lobby \.lobby-head \{[\s\S]*?z-index: 6;/, 'шапка выше пилюли частиц');
  });

  it('client.js: надёжное открытие окна, кэш, привязка ID и переключение темы', () => {
    const source = readPublic('client.js');
    for (const fn of [
      'function openProfileHall(',
      'function bindProfileId(',
      'function readProfileCache(',
      'function saveProfileCache(',
      'function updateLobbyParticleThemeButton(',
      'function applyLobbyParticleTheme(',
      'function toggleLobbyParticleTheme(',
      'function syncParticleThemeWithProfile(',
    ]) {
      assert.ok(source.includes(fn), `нет ${fn}`);
    }
    assert.match(
      source,
      /target\.closest\('#lobby-hall-btn'\) \|\| target\.closest\('#lobby-profile'\)/,
      'делегированный клик'
    );
    assert.match(source, /profileIdBindApplyBtn\.addEventListener\('click'/);
    assert.match(source, /lobbyProfileEl\.classList\.toggle\('has-rank-frame', rank\.frame\)/);
    assert.match(source, /lobbyProfileEl\.classList\.toggle\('has-rank-aura', rank\.aura\)/);
    assert.match(source, /applyParticleTheme\(lobbyParticleField, lobbyParticleTheme\)/);
    assert.match(source, /profileSyncPending = false;/);
    assert.equal((source.match(/Math\.random/g) || []).length, 1, 'Math.random только в sessionId');
    assert.equal(/'[^'\n]*Зал славы[^'\n]*'/.test(source), false, 'нет кириллических литералов');
  });

  it('i18n.js: новые ключи V2 есть и в RU, и в EN, EN без кириллицы', async () => {
    const i18n = await loadPublic('i18n.js');
    const keys = [
      'lobby.themeAria',
      'lobby.themeArcane',
      'lobby.themeDragonfire',
      'lobby.themeLockedHint',
      'lobby.themeLockedToast',
      'lobby.themeDragonfireToast',
      'lobby.themeArcaneToast',
      'profile.bindLabel',
      'profile.bindPlaceholder',
      'profile.bindApply',
      'profile.bindApplied',
      'profile.bindInvalid',
      'profile.bindSame',
      'profile.syncing',
      'profile.synced',
    ];
    for (const key of keys) {
      assert.equal(i18n.hasKey('ru', key), true, `ru: нет ${key}`);
      assert.equal(i18n.hasKey('en', key), true, `en: нет ${key}`);
      assert.equal(/[А-Яа-яЁё]/.test(i18n.t(key, {}, 'en')), false, `en ${key} без кириллицы`);
      assert.notEqual(i18n.t(key, {}, 'ru').trim(), '', `ru ${key} не пустой`);
    }
    i18n.setLanguage('ru');
  });
});
