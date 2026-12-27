// Ступень J2 — test/rules_modal.test.js.
// Встроенный экран правил: чистая логика открытия/закрытия (public/rules_modal.js),
// разметка #rules-modal, стили и числа, синхронные с кодом игры (engine.js, battle.js, fog.js).

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const PROJECT_ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(PROJECT_ROOT, 'public');
const engine = require('../server/engine');
const battle = require('../server/battle');

function readPublic(name) {
  return fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
}

let modal = null;
let fog = null;

before(async () => {
  modal = await import(pathToFileURL(path.join(PUBLIC_DIR, 'rules_modal.js')).href);
  fog = await import(pathToFileURL(path.join(PUBLIC_DIR, 'fog.js')).href);
});

// Ячейки строки таблицы правил для типа юнита: [название, цена, hp, урон, атака, защита, скорость, дальность].
function ruleRow(html, type) {
  const match = html.match(new RegExp(`<tr id="rules-unit-${type}">(.*?)</tr>`, 's'));
  assert.ok(match, `в таблице правил нет строки для ${type}`);
  const cells = [...match[1].matchAll(/<td>(.*?)<\/td>/g)].map((m) => m[1].trim());
  assert.equal(cells.length, 8, `${type}: ожидалось 8 колонок`);
  return cells;
}

describe('J2: rules_modal.js — открытие и закрытие окна', () => {
  it('кнопка «Правила» переключает окно: закрыто → открыто → закрыто', () => {
    const toggle = modal.RULES_EVENTS.TOGGLE;
    assert.equal(modal.rulesModalNext(false, toggle), true);
    assert.equal(modal.rulesModalNext(true, toggle), false);
    assert.equal(modal.rulesModalNext(false, toggle), true);
  });

  it('×, клик по фону и Escape закрывают окно (из любого состояния)', () => {
    for (const event of [modal.RULES_EVENTS.CLOSE, modal.RULES_EVENTS.BACKDROP, modal.RULES_EVENTS.ESCAPE]) {
      assert.equal(modal.rulesModalNext(true, event), false, `${event}: открытое окно закрывается`);
      assert.equal(modal.rulesModalNext(false, event), false, `${event}: закрытое остаётся закрытым`);
    }
  });

  it('неизвестное событие не меняет состояние окна', () => {
    for (const bad of ['unknown', '', null, undefined, 42, {}]) {
      assert.equal(modal.rulesModalNext(true, bad), true);
      assert.equal(modal.rulesModalNext(false, bad), false);
    }
    assert.equal(modal.rulesModalNext(1, modal.RULES_EVENTS.CLOSE), false, 'состояние приводится к boolean');
  });

  it('клик по затемнённому фону распознаётся, клик по карточке — нет', () => {
    assert.equal(modal.isRulesBackdropClick({ id: 'rules-modal' }), true, 'сам оверлей');
    assert.equal(modal.isRulesBackdropClick({ className: 'modal-backdrop' }), true, 'подложка');
    assert.equal(modal.isRulesBackdropClick({ className: 'modal-backdrop active' }), true, 'подложка с классом');
    assert.equal(modal.isRulesBackdropClick({ dataset: { rulesClose: '' } }), true, 'кнопка «Понятно»');
    assert.equal(modal.isRulesBackdropClick({ className: 'modal-card' }), false, 'карточка правил');
    assert.equal(modal.isRulesBackdropClick({ id: 'rules-title' }), false, 'заголовок внутри карточки');
    assert.equal(modal.isRulesBackdropClick({ className: 'rules-table' }), false, 'таблица внутри карточки');
    for (const bad of [null, undefined, 'modal-backdrop', 42]) {
      assert.equal(modal.isRulesBackdropClick(bad), false, `мусор: ${String(bad)}`);
    }
  });

  it('Escape распознаётся только по клавише Escape', () => {
    assert.equal(modal.isRulesEscape({ key: 'Escape' }), true);
    assert.equal(modal.isRulesEscape({ key: 'Esc' }), false);
    assert.equal(modal.isRulesEscape({ key: 'Enter' }), false);
    assert.equal(modal.isRulesEscape({ key: 'escape' }), false);
    assert.equal(modal.isRulesEscape(null), false);
    assert.equal(modal.isRulesEscape(undefined), false);
  });

  it('сценарий: открыть кнопкой и закрыть каждым из способов', () => {
    for (const closeEvent of [modal.RULES_EVENTS.CLOSE, modal.RULES_EVENTS.BACKDROP, modal.RULES_EVENTS.ESCAPE]) {
      let open = false;
      open = modal.rulesModalNext(open, modal.RULES_EVENTS.TOGGLE);
      assert.equal(open, true);
      open = modal.rulesModalNext(open, closeEvent);
      assert.equal(open, false, `закрытие событием ${closeEvent}`);
    }
  });
});

describe('J2: разметка экрана правил (index.html)', () => {
  it('кнопка «Правила» в шапке — доступна и в лобби, и во время партии', () => {
    const html = readPublic('index.html');
    const headerStart = html.indexOf('<header');
    const headerEnd = html.indexOf('</header>');
    const btnPos = html.indexOf('id="rules-btn"');
    assert.ok(btnPos > headerStart && btnPos < headerEnd, 'кнопка должна быть в шапке');
    assert.ok(btnPos < html.indexOf('id="lobby"'), 'кнопка вне лобби — видна и в партии');
    assert.ok(
      html.includes('id="rules-btn" type="button" title="Правила игры">Правила</button>'),
      'подпись кнопки — «Правила»'
    );
  });

  it('#rules-modal: диалог, скрыт по умолчанию, есть ×, фон и «Понятно»', () => {
    const html = readPublic('index.html');
    assert.match(
      html,
      /<div id="rules-modal" class="modal" role="dialog" aria-modal="true" aria-labelledby="rules-title" hidden>/
    );
    assert.ok(html.includes('<div class="modal-backdrop" data-rules-close></div>'), 'затемнённый фон');
    assert.ok(html.includes('<div class="modal-card" role="document">'), 'карточка правил');
    assert.ok(html.includes('<h2 id="rules-title">Правила Crown &amp; Magic</h2>'));
    assert.ok(
      html.includes('<button id="rules-close" type="button" aria-label="Закрыть правила" title="Закрыть">×</button>'),
      'кнопка ×'
    );
    assert.ok(html.includes('<button id="rules-ok" type="button" data-rules-close>Понятно</button>'));
    assert.ok(html.includes('<div class="modal-body">'));
    assert.ok(html.includes('<div class="modal-foot">'));
    // Модалка не внутри лобби и не внутри main — открывается поверх любого экрана.
    const modalPos = html.indexOf('id="rules-modal"');
    assert.ok(modalPos > html.indexOf('</main>'), 'модалка вне main');
  });

  it('три раздела правил: цель и карта, город и найм, тактический бой', () => {
    const html = readPublic('index.html');
    assert.ok(html.includes('id="rules-goal"'));
    assert.ok(html.includes('id="rules-town"'));
    assert.ok(html.includes('id="rules-battle"'));
    assert.ok(html.includes('id="rules-units"'));
    assert.ok(html.includes('<h3>Цель игры и карта</h3>'));
    assert.ok(html.includes('<h3>Город и найм</h3>'));
    assert.ok(html.includes('<h3>Тактический бой</h3>'));
    for (const header of ['Цена', 'Здоровье', 'Атака', 'Защита', 'Скорость', 'Дальность']) {
      assert.ok(html.includes(`<th>${header}</th>`), `в таблице нет колонки «${header}»`);
    }
  });

  it('числа в правилах совпадают с кодом игры', () => {
    const html = readPublic('index.html');
    const start = engine.createInitialState('j2-rules');
    // Карта 24×18 и окно 16×12.
    assert.equal(start.map.width, 24);
    assert.equal(start.map.height, 18);
    assert.ok(html.includes('Карта 24×18 клеток'), 'размер карты');
    assert.ok(html.includes('окно 16×12'), 'окно камеры');
    // Шаги, шахты, сундуки, казарма.
    assert.ok(html.includes(`${engine.MAX_MOVE_POINTS} очков за ход`), 'очки хода');
    assert.ok(html.includes(`не дальше ${engine.MOVE_RANGE} клеток`), 'дальность клика');
    assert.ok(html.includes(`+${engine.MINE_INCOME} золота`), 'доход шахты');
    assert.ok(html.includes(`+${engine.CHEST_GOLD_REWARD} золота`), 'награда сундука золотом');
    assert.ok(html.includes(`+${engine.CHEST_LEVEL_REWARD} уровень`), 'награда сундука уровнем');
    assert.ok(html.includes(`<b>${engine.BARRACKS_COST} золота</b>`), 'цена казармы');
    // Туман войны: радиусы из public/fog.js.
    assert.ok(
      html.includes(
        `вокруг героя (${fog.FOG.heroRadius} клетки), своих шахт (${fog.FOG.mineRadius}) и своего города (${fog.FOG.townRadius})`
      ),
      'радиусы обзора'
    );
    assert.equal(fog.FOG.heroRadius, 4);
    assert.equal(fog.FOG.mineRadius, 2);
    assert.equal(fog.FOG.townRadius, 3);
    // Бой: оборона, заклинания, мана, инициатива.
    assert.ok(html.includes(`Оборона (+${battle.DEFEND_BONUS})`), 'бонус обороны');
    assert.ok(
      html.includes(`Огненный шар (${battle.SPELLS.fireball.cost} маны):</b> отнимает ${battle.SPELLS.fireball.damage} существа`),
      'огненный шар'
    );
    assert.ok(
      html.includes(`Лечение (${battle.SPELLS.heal.cost} маны):</b> добавляет ${battle.SPELLS.heal.heal} существа`),
      'лечение'
    );
    assert.ok(html.includes(`Мана: ${battle.START_MANA} в начале партии и максимум ${battle.START_MANA}`), 'мана');
    assert.ok(html.includes('+2 за завершение хода'), 'регенерация маны (MANA_REGEN = 2 в engine.js)');
    const stats = { ...battle.UNIT_TYPES, ...battle.NEW_UNIT_TYPES };
    const order = [
      ['кавалерия', stats.cavalry.initiative],
      ['стрелок', stats.archer.initiative],
      ['маг', stats.mage.initiative],
      ['пикинёр', stats.pikeman.initiative],
      ['гоблин', stats.goblin.initiative],
    ];
    const orderText = order.map(([name, init]) => `${name} (${init})`).join(' → ');
    assert.ok(html.includes(orderText), `порядок инициативы: ${orderText}`);
    assert.deepEqual(order.map(([, init]) => init), [9, 8, 7, 6, 4]);
  });
});

describe('J2: таблица юнитов совпадает с server/engine.js и server/battle.js', () => {
  it('цена, здоровье, урон, атака, защита, скорость и дальность — из кода', () => {
    const html = readPublic('index.html');
    const stats = { ...battle.UNIT_TYPES, ...battle.NEW_UNIT_TYPES };
    const costs = {
      pikeman: engine.RECRUIT_PIKEMAN_COST,
      archer: engine.RECRUIT_ARCHER_COST,
      cavalry: engine.RECRUIT_CAVALRY_COST,
      mage: engine.RECRUIT_MAGE_COST,
      goblin: '—',
    };
    for (const [type, unit] of Object.entries(stats)) {
      const cells = ruleRow(html, type);
      assert.equal(cells[1], String(costs[type]), `${type}: цена`);
      assert.equal(cells[2], String(unit.hp), `${type}: здоровье`);
      assert.equal(cells[3], String(unit.damage), `${type}: урон`);
      assert.equal(cells[4], String(unit.attack), `${type}: атака`);
      assert.equal(cells[5], String(unit.defense), `${type}: защита`);
      assert.equal(cells[6], String(unit.moveRange), `${type}: скорость`);
      assert.equal(cells[7], String(unit.range), `${type}: дальность`);
    }
  });

  it('в таблице ровно те юниты, что есть в движке, и нет лишних', () => {
    const html = readPublic('index.html');
    const stats = { ...battle.UNIT_TYPES, ...battle.NEW_UNIT_TYPES };
    const rows = [...html.matchAll(/<tr id="rules-unit-([a-z]+)">/g)].map((m) => m[1]);
    assert.deepEqual(rows.slice().sort(), Object.keys(stats).sort());
    assert.equal(ruleRow(html, 'pikeman')[0], 'Пикинёр');
    assert.equal(ruleRow(html, 'archer')[0], 'Стрелок');
    assert.equal(ruleRow(html, 'cavalry')[0], 'Кавалерия');
    assert.equal(ruleRow(html, 'mage')[0], 'Маг');
  });
});

describe('J2: стили экрана правил (style.css)', () => {
  it('есть оверлей, затемнение, карточка, прокрутка, кнопки и таблица', () => {
    const css = readPublic('style.css');
    for (const block of [
      '#rules-btn {',
      '.modal {',
      '.modal[hidden] {',
      '.modal-backdrop {',
      '.modal-card {',
      '.modal-head {',
      '.modal-body {',
      '.modal-foot {',
      '#rules-close {',
      '#rules-ok {',
      '.rules-table {',
      '.rules-section h3 {',
    ]) {
      assert.ok(css.includes(block), `нет стилей ${block}`);
    }
    assert.match(css, /\.modal \{[^}]*position: fixed;/s, 'модалка поверх страницы');
    assert.match(css, /\.modal-backdrop \{[^}]*background: rgba\(/s, 'затемнённый фон');
    assert.match(css, /\.modal-body \{[^}]*overflow-y: auto;/s, 'прокрутка содержимого');
  });
});

describe('J2: проводка в client.js', () => {
  it('кнопка, ×, фон и Escape подключены через rules_modal.js', () => {
    const client = readPublic('client.js');
    assert.match(client, /from '\.\/rules_modal\.js'/);
    assert.match(client, /const rulesBtn = document\.getElementById\('rules-btn'\)/);
    assert.match(client, /const rulesModalEl = document\.getElementById\('rules-modal'\)/);
    assert.match(client, /const rulesCloseBtn = document\.getElementById\('rules-close'\)/);
    assert.match(client, /function isRulesOpen\(\)/);
    assert.match(client, /function setRulesOpen\(open\)/);
    assert.match(client, /rulesModalEl\.hidden = !open/);
    assert.match(client, /document\.body\.classList\.toggle\('rules-open'/);
    assert.match(client, /rulesModalNext\(isRulesOpen\(\), RULES_EVENTS\.TOGGLE\)/);
    assert.match(client, /rulesModalNext\(isRulesOpen\(\), RULES_EVENTS\.CLOSE\)/);
    assert.match(client, /rulesModalNext\(isRulesOpen\(\), RULES_EVENTS\.BACKDROP\)/);
    assert.match(client, /rulesModalNext\(true, RULES_EVENTS\.ESCAPE\)/);
    assert.match(client, /isRulesBackdropClick\(event\.target\)/);
    assert.match(client, /isRulesEscape\(event\)/);
    assert.match(client, /document\.addEventListener\('keydown', \(event\) => \{/);
    assert.match(client, /get rulesOpen\(\)/);
    // Регрессия: конец файла (его проверяют старые тесты) не изменился.
    assert.match(client.slice(-200), /renderStatus\(\);\s*renderHeroPanel\(\);/);
  });

  it('rules_modal.js — чистый модуль: без DOM, таймеров и случайности', () => {
    const src = readPublic('rules_modal.js');
    assert.equal(/\bdocument\.|\bwindow\./.test(src), false, 'DOM не используется');
    assert.equal(src.includes('Math.random('), false);
    assert.equal(src.includes('setTimeout('), false);
  });
});


