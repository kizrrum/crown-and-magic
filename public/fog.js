// Ступень F, шаг F3: чистая клиентская модель тумана войны.
// H3: размер берётся из state.map (24×18 = 432 клетки, строка памяти 432 символа);
// старые 192-символьные записи не подходят по длине и сбрасываются в parseExplored.
// Никакого DOM/window, Math.random и обращения ко времени: состояние только читается,
// память разведанных клеток кодируется строкой 0/1 и хранится вызывающим кодом
// (в браузере — sessionStorage, ключ tbs:fog:<roomId>:<playerId>).
// Три состояния клетки: unseen (0) — неразведана, explored (1) — разведана
// (ландшафт/шахты/города видны, монстры и герой соперника скрыты), visible (2) — видима.
// Обзор — ромб Манхэттена вокруг своего героя (4), своих шахт (2) и стартового города (3).
// При gameOver (phase === 'gameOver' / winnerId / revealAll) туман снимается полностью.

export const FOG_STATE = Object.freeze({ unseen: 0, explored: 1, visible: 2 });

export const FOG = Object.freeze({
  heroRadius: 4,
  mineRadius: 2,
  townRadius: 3,
});

const FOG_MEMORY_PREFIX = 'tbs:fog:';

function isFinitePoint(p) {
  return Boolean(p && Number.isFinite(p.x) && Number.isFinite(p.y));
}

function zeros(size) {
  return new Uint8Array(Math.max(0, Number.isFinite(size) ? Math.floor(size) : 0));
}

// Источники обзора игрока: свой герой, свои шахты, свой стартовый город.
// Возвращает новый массив; state не мутируется.
export function sourcesOf(state, playerId) {
  const sources = [];
  if (!state || !playerId || !state.map) return sources;
  const map = state.map;
  const players = Array.isArray(state.players) ? state.players : [];
  const me = players.find((p) => p && p.id === playerId);
  if (me) {
    if (me.hero && isFinitePoint(me.hero.pos)) {
      sources.push({ x: me.hero.pos.x, y: me.hero.pos.y, radius: FOG.heroRadius, kind: 'hero' });
    }
    if (isFinitePoint(me.townPos)) {
      sources.push({ x: me.townPos.x, y: me.townPos.y, radius: FOG.townRadius, kind: 'town' });
    }
  }
  if (Array.isArray(map.tiles)) {
    for (const tile of map.tiles) {
      if (!tile || tile.object !== 'mine' || tile.owner !== playerId) continue;
      if (!Number.isFinite(tile.x) || !Number.isFinite(tile.y)) continue;
      sources.push({ x: tile.x, y: tile.y, radius: FOG.mineRadius, kind: 'mine' });
    }
  }
  return sources;
}

// Видимые клетки игрока: Uint8Array(width*height) из 0/1. Чистая функция.
export function computeVisible(state, playerId) {
  const map = state && state.map;
  const width = map && Number.isInteger(map.width) ? map.width : 0;
  const height = map && Number.isInteger(map.height) ? map.height : 0;
  const size = width * height;
  const visible = zeros(size);
  if (!size || width <= 0 || height <= 0) return visible;
  const sources = sourcesOf(state, playerId);
  if (sources.length === 0) return visible;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (const src of sources) {
        if (Math.abs(x - src.x) + Math.abs(y - src.y) <= src.radius) {
          visible[y * width + x] = 1;
          break;
        }
      }
    }
  }
  return visible;
}

// Память разведанного: объединение старой памяти и текущей видимости.
// Входные массивы не мутируются; возвращается новый Uint8Array.
export function mergeExplored(explored, visible) {
  const size = Math.max(
    visible && Number.isFinite(visible.length) ? visible.length : 0,
    explored && Number.isFinite(explored.length) ? explored.length : 0
  );
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    out[i] = (explored && explored[i]) || (visible && visible[i]) ? 1 : 0;
  }
  return out;
}

// Готовый для рендера снимок тумана: cells[i] = 0 unseen | 1 explored | 2 visible.
// При gameOver / winnerId / revealAll все клетки visible, allVisible = true.
export function fogViewFor(state, playerId, explored, options = {}) {
  const map = state && state.map;
  const width = map && Number.isInteger(map.width) ? map.width : 0;
  const height = map && Number.isInteger(map.height) ? map.height : 0;
  const size = width * height;
  const allVisible = Boolean(
    (options && options.revealAll) ||
      (state && (state.phase === 'gameOver' || state.winnerId))
  );
  const cells = zeros(size);
  if (!size || width <= 0 || height <= 0) {
    return { width: 0, height: 0, cells, allVisible };
  }
  const visible = computeVisible(state, playerId);
  for (let i = 0; i < size; i++) {
    if (allVisible) cells[i] = FOG_STATE.visible;
    else if (visible[i]) cells[i] = FOG_STATE.visible;
    else if (explored && explored[i]) cells[i] = FOG_STATE.explored;
    else cells[i] = FOG_STATE.unseen;
  }
  return { width, height, cells, allVisible };
}

// Состояние клетки по снимку тумана; вне карты/без снимка — unseen.
export function cellFog(view, x, y) {
  if (!view || !view.cells || !Number.isInteger(view.width) || !Number.isInteger(view.height)) {
    return FOG_STATE.unseen;
  }
  if (!Number.isInteger(x) || !Number.isInteger(y)) return FOG_STATE.unseen;
  if (x < 0 || y < 0 || x >= view.width || y >= view.height) return FOG_STATE.unseen;
  return view.cells[y * view.width + x] || FOG_STATE.unseen;
}

export function isVisibleCell(view, x, y) {
  return cellFog(view, x, y) === FOG_STATE.visible;
}

export function fogStorageKey(roomId, playerId) {
  return `${FOG_MEMORY_PREFIX}${roomId}:${playerId}`;
}

// Сериализация памяти в строку '0'/'1' длины width*height.
export function serializeExplored(explored) {
  if (!explored || !Number.isFinite(explored.length)) return '';
  let out = '';
  for (let i = 0; i < explored.length; i++) out += explored[i] ? '1' : '0';
  return out;
}

// Разбор строки памяти; при неверной длине/символах — нули (туман сбрасывается
// только в памяти, карта и правила не страдают).
export function parseExplored(raw, size) {
  const n = Number.isInteger(size) && size > 0 ? size : 0;
  if (n === 0) return new Uint8Array(0);
  if (typeof raw !== 'string' || raw.length !== n) return new Uint8Array(n);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const ch = raw[i];
    if (ch === '1') out[i] = 1;
    else if (ch !== '0') return new Uint8Array(n);
  }
  return out;
}

// Безопасная работа с переданным storage (sessionStorage в браузере, заглушка в тестах):
// любые ошибки доступа/квоты глушатся, функции никогда не бросают.
export function loadFogMemory(storage, key, size) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return zeros(size);
    const raw = storage.getItem(key);
    return parseExplored(raw, size);
  } catch (err) {
    return zeros(size);
  }
}

export function saveFogMemory(storage, key, explored) {
  try {
    if (!storage || typeof storage.setItem !== 'function' || !key) return false;
    storage.setItem(key, serializeExplored(explored));
    return true;
  } catch (err) {
    return false;
  }
}

export function clearFogMemory(storage, key) {
  try {
    if (!storage || typeof storage.removeItem !== 'function' || !key) return false;
    storage.removeItem(key);
    return true;
  } catch (err) {
    return false;
  }
}
