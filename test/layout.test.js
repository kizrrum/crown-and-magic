// Ступень J3 — test/layout.test.js.
// Двухколоночная раскладка «всё на одном экране» (только public/):
// разметка колонок и сохранность всех id, сетка/пропорции в style.css,
// буферы Canvas и точность кликов (canvas_scale.js + client.js).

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

let scale = null;

before(async () => {
  scale = await import(pathToFileURL(path.join(PUBLIC_DIR, 'canvas_scale.js')).href);
});

// Все id, которые были в index.html до J3 (плюс новые обёртки колонок и панель кнопок).
const LEGACY_IDS = [
  'toast', 'rules-btn', 'sound-toggle', 'room-label', 'game-over', 'game-over-text', 'restart-btn',
  'battle-banner', 'lobby', 'lobby-form', 'lobby-room-code', 'lobby-create', 'lobby-join', 'lobby-vs-ai',
  'lobby-waiting', 'lobby-room-code-label', 'lobby-invite-link', 'lobby-copy-invite', 'lobby-palette',
  'lobby-hint', 'map-panel', 'map-canvas', 'reward-panel', 'reward-text', 'reward-gold', 'reward-level',
  'battle-panel', 'battle-order', 'battle-canvas', 'wait-btn', 'defend-btn', 'spell-btn', 'heal-btn',
  'battle-mana', 'battle-mana-bar', 'battle-mana-fill', 'end-turn', 'build-barracks', 'recruit-pikeman',
  'recruit-archer', 'recruit-cavalry', 'recruit-mage', 'hero-panel', 'hero-owner', 'hero-portrait',
  'hero-gold', 'hero-mines', 'hero-income', 'hero-move-points', 'hero-level', 'hero-level-bonus',
  'hero-hp-bar', 'hero-hp-fill', 'hero-hp-text', 'hero-mana-bar', 'hero-mana-fill', 'hero-mana-text',
  'hero-army-total', 'hero-army', 'minimap-canvas', 'status-panel', 'turn-badge', 'you', 'turn', 'gold',
  'hero', 'mines', 'barracks', 'seq', 'mana', 'log-panel', 'log', 'rules-modal', 'rules-title',
  'rules-close', 'rules-goal', 'rules-town', 'rules-units', 'rules-unit-pikeman', 'rules-unit-archer',
  'rules-unit-cavalry', 'rules-unit-mage', 'rules-unit-goblin', 'rules-battle', 'rules-ok',
];

const NEW_IDS = ['scene-column', 'action-bar', 'side-column'];

function desktopCss(css) {
  const i = css.indexOf('@media (min-width: 960px)');
  return i < 0 ? '' : css.slice(i);
}

function baseCss(css) {
  const i = css.indexOf('Ступень J3');
  return i < 0 ? css : css.slice(0, i);
}

// Блок разметки между двумя маркерами (начало включается).
function sliceHtml(html, from, to) {
  const start = html.indexOf(from);
  const end = html.indexOf(to, start + 1);
  assert.ok(start >= 0, `не найден маркер ${from}`);
  assert.ok(end > start, `не найден маркер ${to}`);
  return html.slice(start, end);
}

describe('J3: разметка — колонки и сохранённые id', () => {
  it('все прежние id и новые обёртки на месте, дублей нет', () => {
    const html = readPublic('index.html');
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, 'дублирующиеся id');
    for (const id of [...LEGACY_IDS, ...NEW_IDS]) {
      assert.equal(ids.filter((x) => x === id).length, 1, `id="${id}" должен быть ровно один`);
    }
    for (const cls of ['panel', 'town-controls', 'battle-controls', 'hero-layout', 'minimap-box', 'status-grid', 'status-header']) {
      assert.ok(html.includes(cls), `класс ${cls} пропал из разметки`);
    }
  });

  it('левая колонка: карта, бой и панель кнопок под сценой (в этом порядке)', () => {
    const html = readPublic('index.html');
    const scene = sliceHtml(html, '<div id="scene-column"', '<aside id="side-column"');
    const map = scene.indexOf('id="map-panel"');
    const battle = scene.indexOf('id="battle-panel"');
    const actions = scene.indexOf('id="action-bar"');
    assert.ok(map >= 0 && battle > map && actions > battle, 'порядок: карта → бой → кнопки действий');
    const reward = scene.indexOf('id="reward-panel"');
    assert.ok(reward > map && reward < battle, 'reward-panel внутри #map-panel');
    const bar = scene.slice(actions);
    assert.ok(bar.includes('id="end-turn"'), 'в #action-bar есть #end-turn');
    assert.ok(bar.includes('class="town-controls"'), 'в #action-bar есть .town-controls');
    for (const id of ['build-barracks', 'recruit-pikeman', 'recruit-archer', 'recruit-cavalry', 'recruit-mage']) {
      assert.ok(bar.includes(`id="${id}"`), `в #action-bar нет #${id}`);
    }
    assert.ok(scene.indexOf('class="battle-controls"') > battle, 'боевые кнопки остались в панели боя');
  });
});

describe('J3: разметка — правая колонка и канвы', () => {
  it('правая колонка: герой, статус и журнал; городских кнопок в статусе больше нет', () => {
    const html = readPublic('index.html');
    const side = sliceHtml(html, '<aside id="side-column"', '</main>');
    const hero = side.indexOf('id="hero-panel"');
    const status = side.indexOf('id="status-panel"');
    const log = side.indexOf('id="log-panel"');
    assert.ok(hero >= 0 && status > hero && log > status, 'порядок: герой → статус → журнал');
    assert.ok(side.includes('id="log"'), 'журнал #log внутри #log-panel');
    assert.equal(side.includes('id="end-turn"'), false, '#end-turn перенесён в #action-bar');
    assert.equal(side.includes('town-controls'), false, '.town-controls перенесён в #action-bar');
    const statusBlock = side.slice(status, log);
    assert.ok(statusBlock.includes('class="status-header"'));
    assert.ok(statusBlock.includes('class="status-grid"'));
  });

  it('канвы сохранили логические размеры (атрибуты width/height)', () => {
    const html = readPublic('index.html');
    assert.ok(html.includes('id="map-canvas" width="512" height="384"'));
    assert.ok(html.includes('id="battle-canvas" width="512" height="384"'));
    assert.ok(html.includes('id="minimap-canvas" class="minimap-canvas" width="192" height="144"'));
    assert.ok(html.includes('id="hero-portrait" class="hero-portrait" width="96" height="96"'));
  });
});

describe('J3: сетка на один экран (style.css)', () => {
  it('десктоп (min-width: 960px): контейнер 1220px и две колонки 1fr + 340px', () => {
    const css = readPublic('style.css');
    const desktop = desktopCss(css);
    assert.ok(desktop.length > 0, 'нет @media (min-width: 960px)');
    assert.match(desktop, /main \{[^}]*max-width: 1220px;/s, 'контейнер игры расширен до 1220px');
    assert.match(desktop, /main \{[^}]*display: grid;/s);
    assert.match(desktop, /main \{[^}]*grid-template-columns: minmax\(0, 1fr\) 340px;/s);
    assert.match(desktop, /body \{[^}]*overflow: hidden;/s, 'страница не скроллится целиком');
    assert.match(desktop, /\.scene-column \{[^}]*grid-column: 1;/s);
    assert.match(desktop, /\.side-column \{[^}]*grid-column: 2;[^}]*overflow-y: auto;/s);
    assert.match(desktop, /\.side-column \{[^}]*min-height: 0;/s);
  });

  it('карта и бой: пропорции 4:3 и ограничение высоты calc(100vh - 160px)', () => {
    const css = readPublic('style.css');
    const desktop = desktopCss(css);
    const block = desktop.slice(desktop.indexOf('#map-canvas,'));
    assert.ok(block.length > 0, 'нет правил #map-canvas/#battle-canvas в десктопной сетке');
    assert.match(block, /aspect-ratio: 4 \/ 3;/, 'пропорции 4:3');
    assert.match(block, /max-height: calc\(100vh - 160px\);/, 'предел высоты сцены');
    assert.match(block, /width: min\(100%, calc\(\(100vh - var\(--scene-chrome\)\) \* 4 \/ 3\)\);/, 'ширина из той же высоты с запасом под шапку и кнопки');
    assert.match(block, /height: auto;/, 'высота считается из пропорций');
    assert.match(block, /margin: 0 auto;/, 'канва центрируется в колонке');
    assert.match(desktopCss(css), /--scene-chrome: 190px;/, 'запас под шапку и кнопки');
  });

  it('журнал компактный (внутренняя прокрутка 3–4 строки) и колонки ведут себя как задумано', () => {
    const css = readPublic('style.css');
    const desktop = desktopCss(css);
    assert.match(desktop, /#log-panel #log \{[^}]*max-height: 96px;/s, 'журнал не растягивает колонку');
    assert.match(css, /#log \{[^}]*overflow-y: auto;/s, 'у журнала своя прокрутка');
    assert.match(css, /body\.battle-phase #action-bar \{\s*display: none;\s*\}/, 'в бою городские кнопки скрыты');
    assert.match(css, /body\.lobby-open #scene-column,\s*body\.lobby-open #side-column,\s*body\.lobby-open #action-bar \{\s*display: none;\s*\}/, 'в лобби колонки скрыты');
    // Старые правила лобби не удалены.
    assert.match(css, /body\.lobby-open #map-panel,[\s\S]*?display: none;/);
  });

  it('узкие экраны (< 960px): вертикальный стек сохранён', () => {
    const css = readPublic('style.css');
    const base = baseCss(css);
    assert.match(base, /main \{[^}]*display: flex;[^}]*flex-direction: column;/s, 'базовая раскладка — вертикальный стек');
    assert.match(base, /@media \(max-width: 700px\)/, 'старая мобильная правка на месте');
    assert.match(css, /\.scene-column,\s*\.side-column \{[^}]*display: flex;[^}]*flex-direction: column;/s, 'обёртки — колонки и на узких экранах');
    // Десктопная сетка живёт только в media-запросе min-width: 960px.
    const desktopIndex = css.indexOf('@media (min-width: 960px)');
    const gridIndex = css.indexOf('grid-template-columns: minmax(0, 1fr) 340px');
    assert.ok(desktopIndex > 0 && gridIndex > desktopIndex, 'grid-правила только внутри media min-width: 960px');
  });
});

// Запас по высоте из CSS: --scene-chrome (под шапку, заголовок и кнопки) и жёсткий
// предел max-height: calc(100vh - 160px).
const SCENE_MAX_LIMIT_PX = 160;
const LOGICAL_W = 512;
const LOGICAL_H = 384;
const BATTLE_CELL = 64; // BATTLE_CELL_SIZE в public/battle_plan.js

function sceneChromePx(css) {
  const m = desktopCss(css).match(/--scene-chrome: (\d+)px;/);
  assert.ok(m, 'в десктопной сетке нет --scene-chrome');
  return Number(m[1]);
}

// Модель CSS-размера канвы в левой колонке:
// width: min(100%, calc((100vh - var(--scene-chrome)) * 4 / 3)); max-height: calc(100vh - 160px).
function fitScene(viewportH, columnW, chromePx = 200) {
  const limitH = Math.max(0, Math.min(viewportH - chromePx, viewportH - SCENE_MAX_LIMIT_PX));
  const cssW = Math.min(columnW, (limitH * 4) / 3);
  const cssH = (cssW * 3) / 4;
  return { cssW, cssH, limitH };
}

describe('J3: пропорции Canvas и точность кликов', () => {
  it('логические размеры канв — ровно 4:3 (карта 512×384, бой 8×6 клеток по 64)', () => {
    assert.equal(LOGICAL_W / LOGICAL_H, 4 / 3);
    assert.equal((8 * BATTLE_CELL) / (6 * BATTLE_CELL), 4 / 3);
    const css = readPublic('style.css');
    const desktop = desktopCss(css);
    assert.equal(Number(desktop.match(/calc\(100vh - (\d+)px\)/)[1]), SCENE_MAX_LIMIT_PX);
    assert.equal(sceneChromePx(css), 190, 'запас под шапку и кнопки');
    assert.ok(sceneChromePx(css) >= SCENE_MAX_LIMIT_PX, 'рабочий запас не меньше жёсткого предела');
  });

  it('высота канвы не вылезает за экран: 1280×800 — по ширине колонки, 1280×700 — по высоте', () => {
    const css = readPublic('style.css');
    const chrome = sceneChromePx(css);
    // 1280×800: левая колонка ~806 px (1220 − отступы − 340 − gap), лимит высоты 610 px → канва во всю колонку.
    const tall = fitScene(800, 806, chrome);
    assert.equal(tall.cssW, 806);
    assert.equal(tall.cssH, 604.5);
    assert.ok(tall.cssH <= 800 - SCENE_MAX_LIMIT_PX, 'канва не выше calc(100vh - 160px)');
    assert.ok(tall.cssH <= 800 - chrome, 'и оставляет место шапке и кнопкам');
    // 1280×700: лимит высоты 510 px → ширина ужимается до 680 px, пропорции сохраняются.
    const short = fitScene(700, 806, chrome);
    assert.ok(Math.abs(short.cssW - (510 * 4) / 3) < 1e-9);
    assert.equal(short.cssH, 510);
    assert.ok(short.cssH <= short.limitH);
    // Кадр остаётся 4:3 в обоих случаях.
    assert.ok(Math.abs(tall.cssW / tall.cssH - 4 / 3) < 1e-9);
    assert.ok(Math.abs(short.cssW / short.cssH - 4 / 3) < 1e-9);
  });

  it('syncCanvasBuffer подстраивает буфер под ширину колонки (dpr 1 и 2), лишний раз не перезаписывает', () => {
    const canvas = { width: 0, height: 0, dataset: {} };
    const first = scale.syncCanvasBuffer(canvas, LOGICAL_W, LOGICAL_H, 1, 806);
    assert.equal(first.changed, true);
    assert.equal(first.width, 806, 'буфер 1:1 с CSS-шириной колонки — рендер чёткий');
    assert.equal(first.height, 605);
    assert.ok(first.scale > 1 && first.scale <= scale.MAX_CANVAS_SCALE);
    assert.equal(canvas.dataset.logicalWidth, '512');
    assert.equal(canvas.dataset.logicalHeight, '384');
    assert.ok(Math.abs(canvas.width / canvas.height - 4 / 3) < 0.002, 'буфер сохраняет 4:3');

    const same = scale.syncCanvasBuffer(canvas, LOGICAL_W, LOGICAL_H, 1, 806);
    assert.equal(same.changed, false, 'повторный вызов с теми же размерами не трогает буфер');

    const hidpi = scale.syncCanvasBuffer(canvas, LOGICAL_W, LOGICAL_H, 2, 806);
    assert.equal(hidpi.changed, true);
    assert.equal(hidpi.width, 1612);
    assert.equal(hidpi.height, 1209);

    // Узкая колонка (например, 600 px) — масштаб всё равно ≥ 1 и ≤ MAX_CANVAS_SCALE.
    const narrow = scale.syncCanvasBuffer({ width: 0, height: 0, dataset: {} }, LOGICAL_W, LOGICAL_H, 1, 600);
    assert.equal(narrow.width, 600);
    assert.equal(narrow.height, 450);
  });

  it('клики по клеткам точны: масштабы X и Y равны, центр канвы — центр сетки', () => {
    for (const cssW of [600, 720, 806]) {
      const cssH = (cssW * 3) / 4;
      // Та же формула, что в canvasPoint(): logical / rect (CSS-размер).
      const scaleX = LOGICAL_W / cssW;
      const scaleY = LOGICAL_H / cssH;
      assert.ok(Math.abs(scaleX - scaleY) < 1e-9, `пропорции не искажены при ширине ${cssW}`);
      const px = (cssW / 2) * scaleX;
      const py = (cssH / 2) * scaleY;
      assert.ok(Math.abs(px - 256) < 1e-9);
      assert.ok(Math.abs(py - 192) < 1e-9);
      // Карта: тайл 32 px → центр окна = тайл (8, 6); бой: клетка 64 px → (4, 3).
      assert.deepEqual([Math.floor(px / 32), Math.floor(py / 32)], [8, 6]);
      assert.deepEqual([Math.floor(px / BATTLE_CELL), Math.floor(py / BATTLE_CELL)], [4, 3]);
    }
  });
});

describe('J3: клиент — буферы и переключение сцены (client.js)', () => {
  it('syncCanvasBuffers берёт CSS-ширину канвы и вызывается после показа панели', () => {
    const client = readPublic('client.js');
    assert.match(client, /function syncCanvasBuffers\(\)/);
    assert.match(client, /syncCanvasBuffer\(canvas, width, height, dpr, cssWidthOf\(canvas\)\)/);
    assert.match(client, /function cssWidthOf\(canvas\)[\s\S]*?canvas\.clientWidth/);
    const renderAll = client.slice(client.indexOf('function renderAll('), client.indexOf('function canvasPoint('));
    assert.ok((renderAll.match(/syncCanvasBuffers\(\)/g) || []).length >= 2, 'буферы пересобираются в обеих ветках renderAll');
    assert.match(renderAll, /classList\.add\('battle-phase'\)/);
    assert.match(renderAll, /classList\.remove\('battle-phase'\)/);
    assert.match(client.slice(-200), /renderStatus\(\);\s*renderHeroPanel\(\);/);
  });

  it('watchCanvasScale следит за панелями/окном/DPR, клики считаются через logicalSizeOf', () => {
    const client = readPublic('client.js');
    assert.match(
      client,
      /function watchCanvasScale\(\)[\s\S]*?new ResizeObserver[\s\S]*?\[mapPanel, battlePanel, minimapCanvas, heroPortraitEl\]/
    );
    assert.match(client, /window\.addEventListener\('resize', requestCanvasResize\)/);
    assert.match(client, /function canvasPoint\(canvas, event\)[\s\S]*?getBoundingClientRect\(\)[\s\S]*?logicalSizeOf\(canvas\)/);
    assert.match(client, /const scaleX = logicalWidth \/ rect\.width;/);
    assert.match(client, /const scaleY = logicalHeight \/ rect\.height;/);
  });
});



// ---------------------------------------------------------------------------
// Ступень U1: адаптивный фэнтези-док действий командира (#action-bar)
// ---------------------------------------------------------------------------

const U1_IDS = ['mobile-town-toggle', 'town-toggle-label', 'town-toggle-badge', 'town-sheet', 'town-build-zone'];
const U1_BUTTON_IDS = [
  'build-barracks', 'build-mage-guild', 'recruit-pikeman', 'recruit-archer', 'recruit-cavalry', 'recruit-mage',
];

// Блок «Ступень U1» в конце style.css (старые блоки не трогаются).
function u1Css(css) {
  const i = css.indexOf('Ступень U1');
  assert.ok(i > 0, 'в style.css нет блока «Ступень U1»');
  return css.slice(i);
}

// Содержимое media-запроса вместе с его фигурными скобками (вложенность учитывается).
function mediaBlock(css, query) {
  const start = css.indexOf(query);
  assert.ok(start >= 0, `нет ${query}`);
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(open, i + 1);
    }
  }
  return css.slice(open);
}

describe('U1: разметка — три зоны дока и мобильная шторка', () => {
  it('новые id на месте и не дублируются, старые кнопки дока сохранены', () => {
    const html = readPublic('index.html');
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, 'дублирующиеся id');
    for (const id of [...U1_IDS, 'action-bar', ...U1_BUTTON_IDS, 'end-turn']) {
      assert.equal(ids.filter((x) => x === id).length, 1, `id="${id}" должен быть ровно один`);
    }
    for (const cls of ['town-controls', 'town-toggle', 'town-sheet', 'town-toggle-badge', 'action-zone--town']) {
      assert.ok(html.includes(cls), `класс ${cls} пропал из разметки`);
    }
  });

  it('док собран из трёх зон: город, армия (.town-controls) и ход (#end-turn)', () => {
    const html = readPublic('index.html');
    const dock = sliceHtml(html, '<div id="action-bar"', '<aside id="side-column"');
    const toggle = dock.indexOf('id="mobile-town-toggle"');
    const sheet = dock.indexOf('id="town-sheet"');
    const army = dock.indexOf('class="town-controls"');
    const city = dock.indexOf('id="town-build-zone"');
    const turn = dock.indexOf('id="end-turn"');
    assert.ok(toggle >= 0 && sheet > toggle, 'кнопка-шторка идёт перед шторкой');
    assert.ok(army > sheet && city > army, 'внутри шторки: .town-controls → #town-build-zone');
    assert.ok(turn > city, '#end-turn — последний в доке (правый край)');
    assert.match(
      dock,
      /id="mobile-town-toggle"[^>]*type="button"[^>]*aria-expanded="false"[^>]*aria-controls="town-sheet"/
    );
    assert.match(dock, /id="town-toggle-badge"[^>]*hidden/);
    assert.match(dock, /id="town-toggle-label"[^>]*data-i18n="actionBar\.townToggle">Город и найм</);

    // Кнопки города — в своей зоне, кнопки найма — в .town-controls.
    const buildZone = dock.slice(city, dock.indexOf('</div>', city));
    assert.ok(buildZone.includes('id="build-barracks"'), 'в #town-build-zone нет #build-barracks');
    assert.ok(buildZone.includes('id="build-mage-guild"'), 'в #town-build-zone нет #build-mage-guild');
    const armyBlock = dock.slice(army, dock.indexOf('</section>', army));
    for (const id of ['recruit-pikeman', 'recruit-archer', 'recruit-cavalry', 'recruit-mage']) {
      assert.ok(armyBlock.includes(`id="${id}"`), `в .town-controls нет #${id}`);
    }

    // Подписи кнопок не менялись (их закрепляют старые тесты i18n/messages_ru/new_units).
    for (const text of [
      '>Завершить ход</button>',
      '>Построить казарму (-200)</button>',
      '>Построить Гильдию магов (-250)</button>',
      '>Нанять пикинёра (-50)</button>',
      '>Нанять стрелка (-100)</button>',
      '>Recruit cavalry (-150)</button>',
      '>Recruit mage (-200)</button>',
    ]) {
      assert.ok(dock.includes(text), `подпись кнопки разошлась: ${text}`);
    }
  });
});
describe('U1: ПК (min-width: 768px) — стеклянный док и 3-зонная сетка', () => {
  it('#action-bar — тёмно-изумрудное стекло с золотой рамкой', () => {
    const u1 = u1Css(readPublic('style.css'));
    const rule = /#action-bar \{[^}]*\}/s.exec(u1);
    assert.ok(rule, 'нет базового правила #action-bar в блоке U1');
    assert.match(rule[0], /background: rgba\(15, 20, 16, 0\.92\);/);
    assert.match(rule[0], /border: 1px solid rgba\(214, 164, 58, 0\.4\);/);
    assert.match(rule[0], /backdrop-filter: blur\(/);
    // На ПК кнопка-шторка скрыта.
    assert.match(u1, /#action-bar #mobile-town-toggle \{\s*display: none;\s*\}/);
  });

  it('три зоны в одну строку: город (столбец) · армия (4 слота) · ход (справа)', () => {
    const desktop = mediaBlock(u1Css(readPublic('style.css')), '@media (min-width: 768px)');
    const bar = /#action-bar \{[^}]*\}/s.exec(desktop);
    assert.ok(bar, 'нет правила #action-bar в @media (min-width: 768px)');
    assert.match(bar[0], /grid-template-columns: auto minmax\(0, 1fr\) auto;/);
    assert.match(bar[0], /grid-template-areas: "town army turn";/);
    assert.match(bar[0], /min-height: 64px;/, 'компактная строка дока ~64–68 px');
    assert.match(bar[0], /padding: 6px 10px;/);
    // Обёртка мобильной шторки на ПК прозрачна для сетки дока.
    assert.match(desktop, /#action-bar #town-sheet \{\s*display: contents;\s*\}/);
    // Левая зона — столбец построек.
    assert.match(desktop, /#action-bar #town-build-zone \{[^}]*grid-area: town;[^}]*grid-template-columns: minmax\(0, 1fr\);/s);
    // Центральная зона — ровно 4 равных слота найма в одну линию.
    assert.match(
      desktop,
      /#action-bar \.town-controls \{[^}]*grid-area: army;[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/s
    );
    // Правая зона — кнопка хода у самого края.
    assert.match(desktop, /#action-bar #end-turn \{[^}]*grid-area: turn;[^}]*justify-self: end;/s);
  });
});

describe('U1: телефон (max-width: 767px) — нижняя панель и шторка города', () => {
  it('нижняя панель: слева переключатель #mobile-town-toggle, справа #end-turn', () => {
    const mobile = mediaBlock(u1Css(readPublic('style.css')), '@media (max-width: 767px)');
    const bar = /#action-bar \{[^}]*\}/s.exec(mobile);
    assert.ok(bar, 'нет правила #action-bar в @media (max-width: 767px)');
    assert.match(bar[0], /position: fixed;/);
    assert.match(bar[0], /grid-template-columns: minmax\(0, 1fr\) auto;/);
    assert.match(bar[0], /grid-template-areas: "toggle turn";/);
    assert.match(mobile, /#action-bar #mobile-town-toggle \{[^}]*grid-area: toggle;[^}]*display: inline-flex;/s);
    assert.match(mobile, /#action-bar #end-turn \{[^}]*grid-area: turn;[^}]*justify-self: end;/s);
    assert.match(mobile, /#action-bar #town-toggle-badge \{/, 'индикатор доступных покупок');
    assert.match(mobile, /#action-bar #town-toggle-badge\[hidden\] \{\s*display: none;\s*\}/);
  });

  it('шторка города и найма — всплывающая карточка над панелью', () => {
    const mobile = mediaBlock(u1Css(readPublic('style.css')), '@media (max-width: 767px)');
    const sheet = /#action-bar #town-sheet \{[^}]*\}/s.exec(mobile);
    assert.ok(sheet, 'нет правила шторки в мобильном блоке');
    assert.match(sheet[0], /position: absolute;/);
    assert.match(sheet[0], /bottom: calc\(100% \+ 8px\);/);
    assert.match(sheet[0], /display: none;/, 'по умолчанию шторка скрыта');
    assert.match(sheet[0], /max-height: 62vh;/, 'карточка не съедает высоту карты');
    assert.match(mobile, /body\.town-sheet-open #action-bar #town-sheet \{\s*display: grid;\s*\}/);
    assert.match(mobile, /#action-bar #town-build-zone \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/s);
    assert.match(mobile, /#action-bar \.town-controls \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/s);
  });
});
describe('U1: клиент и стили — шторка, Esc, счётчик покупок, золотые цены', () => {
  it('client.js: переключатель шторки, закрытие по Esc и клику мимо карточки', () => {
    const client = readPublic('client.js');
    assert.match(client, /getElementById\('mobile-town-toggle'\)/);
    assert.match(client, /getElementById\('town-toggle-badge'\)/);
    assert.match(client, /getElementById\('town-sheet'\)/);
    assert.match(client, /function setTownSheetOpen\(open\)/);
    assert.match(client, /classList\.toggle\('town-sheet-open', next\)/);
    assert.match(client, /setAttribute\('aria-expanded', next \? 'true' : 'false'\)/);
    assert.match(client, /townToggleBtn\.addEventListener\('click', \(\) => \{[\s\S]*?setTownSheetOpen\(!townSheetOpen\)/);
    assert.match(client, /if \(!isTownSheetOpen\(\) \|\| event\.key !== 'Escape'\) return;/);
    assert.match(client, /townSheetEl\.contains\(target\)/);
  });

  it('client.js: счётчик доступных покупок, зелёная подсветка построек и цены слотов', () => {
    const client = readPublic('client.js');
    assert.match(client, /function availableTownPurchases\(\)/);
    assert.match(client, /function updateTownBadge\(\)/);
    assert.match(client, /townToggleBadgeEl\.hidden = count <= 0;/);
    assert.match(client, /function markBuiltBuildings\(me\)/);
    assert.match(client, /classList\.toggle\('is-built'/);
    assert.match(client, /me\.hasBarracks/);
    assert.match(client, /me\.hasMageGuild/);
    assert.match(client, /function setUnitSlotLabel\(button, label\)/);
    assert.match(client, /nameEl\.className = 'unit-slot-name'/);
    assert.match(client, /priceEl\.className = 'unit-slot-price'/);
    assert.match(client, /t\('actionBar\.townToggleAria', \{ count \}\)/);
    // Метка шторки и aria обновляются при смене языка.
    assert.match(client, /setTextById\('town-toggle-label', 'actionBar\.townToggle'\)/);
  });

  it('style.css: слоты с иконками, золотая цена и зелёная галочка построек', () => {
    const u1 = u1Css(readPublic('style.css'));
    for (const icon of ['recruit-pikeman', 'recruit-archer', 'recruit-cavalry', 'recruit-mage']) {
      assert.ok(u1.includes(`#action-bar #${icon}::before`), `нет иконки слота #${icon}`);
    }
    assert.match(u1, /#action-bar \.town-controls \.unit-slot-price \{[^}]*color: #f2cd6c;/s);
    assert.match(u1, /#action-bar \.town-controls \.unit-slot-name \{[^}]*color: #e9f0e2;/s);
    assert.ok(u1.includes('#action-bar #town-build-zone button.is-built::after'), 'нет галочки купленной постройки');
    assert.ok(u1.includes("content: ' ✓'"));
    assert.match(u1, /#action-bar #town-build-zone button\.is-built,[\s\S]*?border-color: rgba\(111, 208, 127, 0\.7\);/);
  });

  it('i18n: ключи шторки города есть в RU и EN', () => {
    const i18n = readPublic('i18n.js');
    for (const key of ['actionBar.townToggle', 'actionBar.townToggleAria']) {
      const hits = (i18n.match(new RegExp(`'${key}':`, 'g')) || []).length;
      assert.equal(hits, 2, `${key} должен быть в обоих словарях (RU и EN)`);
    }
  });
});

