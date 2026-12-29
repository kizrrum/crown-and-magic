// Ступень P1: генератор случайных симметричных карт 24×18.
// Чистый модуль: plain objects, без I/O, таймеров, классов и Math.random().
// Зеркальная симметрия S(x, y) = (23 - x, 17 - y): каждая пара объектов ставится
// в левую половину карты (x <= 11) и отражается в правую. Города (1,0)/(22,17),
// герои (1,1)/(22,16) и свободная зона вокруг них (SAFE_RADIUS по манхэттену)
// не занимаются ни одним объектом.
// Защита от зависания: не более MAX_ATTEMPTS = 20 попыток (seed + i); если ни одна
// не прошла проверку связности, вызывающий код (server/engine.js) строит
// стандартную фиксированную карту.

const MAP_WIDTH = 24;
const MAP_HEIGHT = 18;
const MAX_ATTEMPTS = 20;

// Фиксированные точки карты (совпадают с server/engine.js).
const P1_TOWN = { x: 1, y: 0 };
const P2_TOWN = { x: 22, y: 17 };
const P1_HERO = { x: 1, y: 1 };
const P2_HERO = { x: 22, y: 16 };
const SAFE_RADIUS = 2; // манхэттен вокруг городов и стартов героев — свободная зона

// Количество зеркальных пар (тайлов — вдвое больше, как на стандартной карте).
const FOREST_PAIRS = 4;  // 8 лесов
const MINE_PAIRS = 3;    // 6 шахт
const CHEST_PAIRS = 2;   // 4 сундука
const SHRINE_PAIRS = 2;  // 4 святилища
const MONSTER_PAIRS = 6; // 12 отрядов охраны

// Составы отрядов охраны: одиночные гоблины/стрелки и смешанные отряды.
// Пул перемешивается детерминированно, поэтому все виды встречаются на каждой карте.
const MONSTER_POOL = [
  { type: 'goblin', count: 3 },
  { type: 'goblin', count: 3 },
  { type: 'archer', count: 2 },
  {
    stacks: [
      { type: 'goblin', count: 5 },
      { type: 'archer', count: 2 },
    ],
  },
  {
    stacks: [
      { type: 'goblin', count: 3 },
      { type: 'goblin', count: 3 },
      { type: 'archer', count: 2 },
    ],
  },
  {
    stacks: [
      { type: 'goblin', count: 4 },
      { type: 'cavalry', count: 2 },
      { type: 'mage', count: 1 },
    ],
  },
];

const MONSTER_UNIT_TYPES = ['goblin', 'archer', 'cavalry', 'mage'];
const SINGLE_MONSTER_TYPES = ['goblin', 'archer'];

// Детерминированный PRNG (mulberry32, как в public/fx.js): 0 <= rng() < 1.
function createRng(seed) {
  let a = (seed >>> 0) || 1;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Зеркальная точка: S(x, y) = (23 - x, 17 - y).
function mirrorPoint(point) {
  return { x: MAP_WIDTH - 1 - point.x, y: MAP_HEIGHT - 1 - point.y };
}

function isCell(x, y) {
  return (
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    x >= 0 &&
    y >= 0 &&
    x < MAP_WIDTH &&
    y < MAP_HEIGHT
  );
}

function manhattan(ax, ay, bx, by) {
  return Math.abs(ax - bx) + Math.abs(ay - by);
}

// Свободная зона: города, старты героев и всё в радиусе SAFE_RADIUS от них.
function inSafeZone(x, y) {
  const anchors = [P1_TOWN, P2_TOWN, P1_HERO, P2_HERO];
  for (const anchor of anchors) {
    if (manhattan(x, y, anchor.x, anchor.y) <= SAFE_RADIUS) return true;
  }
  return false;
}

// Кандидаты на размещение: левая половина (x <= 11) вне свободной зоны.
// У каждой зеркальной пары ровно один представитель в левой половине (неподвижных точек нет).
function candidateTiles() {
  const out = [];
  for (let y = 0; y < MAP_HEIGHT; y++) {
    for (let x = 0; x <= 11; x++) {
      if (inSafeZone(x, y)) continue;
      const mirrored = mirrorPoint({ x, y });
      if (inSafeZone(mirrored.x, mirrored.y)) continue;
      out.push({ x, y });
    }
  }
  return out;
}

// Тасование Фишера–Йетса на детерминированном PRNG (вход не мутируется).
function shuffle(list, rng) {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function monsterPayload(squad) {
  if (Array.isArray(squad.stacks)) {
    return { stacks: squad.stacks.map((s) => ({ type: s.type, count: s.count })) };
  }
  return { type: squad.type, count: squad.count };
}

// Одна попытка раскладки по seed: пары лесов → шахт → сундуков → святилищ → отрядов.
function buildLayout(seed) {
  const rng = createRng(seed);
  const pool = shuffle(candidateTiles(), rng);
  let cursor = 0;
  const nextTile = () => {
    const tile = pool[cursor];
    cursor += 1;
    return tile;
  };

  const forests = [];
  const mines = [];
  const chests = [];
  const shrines = [];
  const monsters = [];

  const pushPlainPair = (target) => {
    const tile = nextTile();
    if (!tile) return;
    const mirrored = mirrorPoint(tile);
    target.push({ x: tile.x, y: tile.y });
    target.push({ x: mirrored.x, y: mirrored.y });
  };

  for (let i = 0; i < FOREST_PAIRS; i++) pushPlainPair(forests);
  for (let i = 0; i < MINE_PAIRS; i++) pushPlainPair(mines);
  for (let i = 0; i < CHEST_PAIRS; i++) pushPlainPair(chests);
  for (let i = 0; i < SHRINE_PAIRS; i++) pushPlainPair(shrines);

  const squads = shuffle(MONSTER_POOL, rng);
  for (let i = 0; i < MONSTER_PAIRS; i++) {
    const tile = nextTile();
    if (!tile) break;
    const mirrored = mirrorPoint(tile);
    const squad = squads[i % squads.length];
    monsters.push({ x: tile.x, y: tile.y, ...monsterPayload(squad) });
    monsters.push({ x: mirrored.x, y: mirrored.y, ...monsterPayload(squad) });
  }

  return { forests, mines, chests, shrines, monsters };
}

function isMonsterTile(tile) {
  if (!tile || typeof tile !== 'object') return false;
  if (Array.isArray(tile.stacks)) {
    if (tile.stacks.length === 0) return false;
    return tile.stacks.every(
      (s) =>
        s &&
        typeof s === 'object' &&
        MONSTER_UNIT_TYPES.includes(s.type) &&
        Number.isInteger(s.count) &&
        s.count > 0
    );
  }
  return (
    SINGLE_MONSTER_TYPES.includes(tile.type) && Number.isInteger(tile.count) && tile.count > 0
  );
}

function monsterSignature(tile) {
  if (Array.isArray(tile.stacks)) {
    return `stacks:${tile.stacks.map((s) => `${s.type}x${s.count}`).join(',')}`;
  }
  return `${tile.type}x${tile.count}`;
}

// Проверка раскладки: границы, симметрия, отсутствие пересечений и попаданий
// в свободную зону, точные количества, валидные отряды и связность по BFS.
function validateLayout(layout) {
  if (!layout || typeof layout !== 'object') return { ok: false, reason: 'bad_layout' };

  const expected = [
    ['forests', FOREST_PAIRS * 2, 'forest'],
    ['mines', MINE_PAIRS * 2, 'object'],
    ['chests', CHEST_PAIRS * 2, 'object'],
    ['shrines', SHRINE_PAIRS * 2, 'object'],
    ['monsters', MONSTER_PAIRS * 2, 'object'],
  ];

  const size = MAP_WIDTH * MAP_HEIGHT;
  const terrain = new Array(size).fill('grass');
  const used = new Set();

  const place = (tile, kind) => {
    if (!tile || !isCell(tile.x, tile.y)) return false;
    if (inSafeZone(tile.x, tile.y)) return false;
    const key = tile.y * MAP_WIDTH + tile.x;
    if (used.has(key)) return false;
    used.add(key);
    terrain[key] = kind;
    return true;
  };

  for (const [field, count, kind] of expected) {
    const list = layout[field];
    if (!Array.isArray(list) || list.length !== count) {
      return { ok: false, reason: `bad_count:${field}` };
    }
    const keys = new Set(list.map((t) => `${t.x}:${t.y}`));
    for (const tile of list) {
      const mirrored = mirrorPoint(tile);
      if (!keys.has(`${mirrored.x}:${mirrored.y}`)) {
        return { ok: false, reason: `asymmetric:${field}` };
      }
      if (!place(tile, kind)) return { ok: false, reason: `bad_tile:${field}` };
    }
  }

  // Отряды охраны: валидный состав и одинаковый состав у зеркальной пары.
  const monsterByKey = new Map();
  for (const tile of layout.monsters) {
    if (!isMonsterTile(tile)) return { ok: false, reason: 'bad_monster' };
    monsterByKey.set(tile.y * MAP_WIDTH + tile.x, monsterSignature(tile));
  }
  for (const tile of layout.monsters) {
    const mirrored = mirrorPoint(tile);
    const other = monsterByKey.get(mirrored.y * MAP_WIDTH + mirrored.x);
    if (other !== monsterSignature(tile)) return { ok: false, reason: 'asymmetric_monster' };
  }

  // BFS по проходимым тайлам (всё, кроме леса) от старта p1: все проходимые тайлы
  // должны быть в одной компоненте — значит и оба героя, и все объекты достижимы,
  // а изолированных «карманов»/тупиков нет.
  const startKey = P1_HERO.y * MAP_WIDTH + P1_HERO.x;
  if (terrain[startKey] === 'forest') return { ok: false, reason: 'blocked_start' };

  const visited = new Uint8Array(size);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  visited[startKey] = 1;
  queue[tail++] = startKey;

  while (head < tail) {
    const key = queue[head++];
    const x = key % MAP_WIDTH;
    const y = (key - x) / MAP_WIDTH;
    if (x > 0) {
      const next = key - 1;
      if (!visited[next] && terrain[next] !== 'forest') {
        visited[next] = 1;
        queue[tail++] = next;
      }
    }
    if (x < MAP_WIDTH - 1) {
      const next = key + 1;
      if (!visited[next] && terrain[next] !== 'forest') {
        visited[next] = 1;
        queue[tail++] = next;
      }
    }
    if (y > 0) {
      const next = key - MAP_WIDTH;
      if (!visited[next] && terrain[next] !== 'forest') {
        visited[next] = 1;
        queue[tail++] = next;
      }
    }
    if (y < MAP_HEIGHT - 1) {
      const next = key + MAP_WIDTH;
      if (!visited[next] && terrain[next] !== 'forest') {
        visited[next] = 1;
        queue[tail++] = next;
      }
    }
  }

  for (let key = 0; key < size; key++) {
    if (terrain[key] !== 'forest' && !visited[key]) {
      return { ok: false, reason: 'disconnected' };
    }
  }

  return { ok: true };
}

// Подбор seed: не более MAX_ATTEMPTS попыток (seed + i). При неудаче возвращает
// { ok: false, fallback: true } — движок строит стандартную карту.
function generateLayout(baseSeed, options = {}) {
  const validate =
    options && typeof options.validate === 'function' ? options.validate : validateLayout;
  const start = Number.isInteger(baseSeed) ? baseSeed : 0;
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    const seed = (start + i) >>> 0;
    const layout = buildLayout(seed);
    const check = validate(layout);
    if (check && check.ok === true) {
      return { ok: true, seed, attempts: i + 1, layout };
    }
  }
  return { ok: false, fallback: true, seed: start >>> 0, attempts: MAX_ATTEMPTS };
}

module.exports = {
  MAP_WIDTH,
  MAP_HEIGHT,
  MAX_ATTEMPTS,
  P1_TOWN,
  P2_TOWN,
  P1_HERO,
  P2_HERO,
  SAFE_RADIUS,
  FOREST_PAIRS,
  MINE_PAIRS,
  CHEST_PAIRS,
  SHRINE_PAIRS,
  MONSTER_PAIRS,
  MONSTER_POOL,
  createRng,
  mirrorPoint,
  inSafeZone,
  candidateTiles,
  buildLayout,
  validateLayout,
  generateLayout,
};
