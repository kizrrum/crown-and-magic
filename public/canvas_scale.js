// Ступень G3: резкая HD-графика — масштаб буфера Canvas под devicePixelRatio.
// Чистый модуль: без DOM-поиска, без Math.random и времени; работает с переданными
// canvas/ctx/числами и терпит «фейковые» объекты из тестов (без dataset/style).
//
// Идея: рендеры рисуют в ЛОГИЧЕСКИХ пикселях (карта и бой — 512×384, миникарта — 160×120,
// портрет — 96×96), а буфер канвы = логический размер × renderScale
// (devicePixelRatio × растяжение CSS-размера). Рендер сам берёт масштаб из буфера
// (scale = canvas.width / logicalWidth), поэтому фейковые canvas 512×384 / 160×120 / 96×96
// дают scale = 1, setTransform не вызывается и лог вызовов контекста не меняется.

// Предохранитель: 1024 CSS px × dpr 2 = 4 (больше — лишняя нагрузка на rAF-цикл боя).
export const MAX_CANVAS_SCALE = 4;

// devicePixelRatio → число в [1, MAX_CANVAS_SCALE]; мусор (0, отрицательное, NaN, строка) → 1.
export function normalizeDpr(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 1;
  return Math.min(MAX_CANVAS_SCALE, Math.max(1, num));
}

// window.devicePixelRatio безопасно (без window — 1).
export function readDevicePixelRatio(win) {
  if (!win || typeof win !== 'object') return 1;
  return normalizeDpr(win.devicePixelRatio);
}

// Масштаб рендера: dpr × (CSS-ширина отображения / логическая ширина), в [1, MAX_CANVAS_SCALE].
// cssWidth = 0/NaN (панель скрыта, канва ещё не разложена) → берём только dpr.
export function renderScale(logicalWidth, cssWidth, dpr) {
  const base = normalizeDpr(dpr);
  const logical = Number(logicalWidth);
  const css = Number(cssWidth);
  if (!Number.isFinite(logical) || logical <= 0) return base;
  if (!Number.isFinite(css) || css <= 0) return base;
  return normalizeDpr(base * (css / logical));
}

// Размер буфера канвы в пикселях устройства (минимум 1).
export function bufferSize(logical, scale) {
  const value = Number(logical) * Number(scale);
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.max(1, Math.round(value));
}

// Масштаб уже настроенного буфера: canvas.width / logicalWidth (фолбэк 1).
export function canvasScaleOf(canvas, logicalWidth) {
  if (!canvas || !Number.isFinite(canvas.width) || !Number.isFinite(logicalWidth)) return 1;
  if (logicalWidth <= 0) return 1;
  const ratio = canvas.width / logicalWidth;
  if (!Number.isFinite(ratio) || ratio <= 1) return 1;
  return normalizeDpr(ratio);
}

// Применить масштаб к контексту: только если он больше 1 (при scale = 1 лог вызовов
// в существующих тестах рендера не меняется). Возвращает true, если transform применён.
export function applyCanvasScale(ctx, scale) {
  if (!ctx || typeof ctx.setTransform !== 'function') return false;
  if (!Number.isFinite(scale) || scale <= 1) return false;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  return true;
}

// Логический размер канвы: из dataset (его пишет syncCanvasBuffer), иначе — переданный
// фолбэк, иначе — сам буфер (старое поведение для канв без dataset).
export function logicalSizeOf(canvas, fallbackWidth, fallbackHeight) {
  const fbW = Number.isFinite(fallbackWidth) && fallbackWidth > 0 ? fallbackWidth : 0;
  const fbH = Number.isFinite(fallbackHeight) && fallbackHeight > 0 ? fallbackHeight : 0;
  const ds = canvas && canvas.dataset ? canvas.dataset : null;
  const dw = ds ? Number(ds.logicalWidth) : NaN;
  const dh = ds ? Number(ds.logicalHeight) : NaN;
  const width = Number.isFinite(dw) && dw > 0 ? dw : fbW || (canvas && Number(canvas.width)) || 0;
  const height = Number.isFinite(dh) && dh > 0 ? dh : fbH || (canvas && Number(canvas.height)) || 0;
  return { width, height };
}

// Настроить буфер канвы под логический размер и масштаб (вызывает клиент, не рендеры).
// Буфер переписывается только при изменении: запись в canvas.width очищает канву.
// height считается из ширины, чтобы соотношение сторон (и CSS height:auto) не съезжало.
// Возвращает { width, height, scale, changed }.
export function syncCanvasBuffer(canvas, logicalWidth, logicalHeight, dpr, cssWidth) {
  const logicalW = Number(logicalWidth);
  const logicalH = Number(logicalHeight);
  if (!canvas || !Number.isFinite(logicalW) || logicalW <= 0 || !Number.isFinite(logicalH) || logicalH <= 0) {
    return { width: 0, height: 0, scale: 1, changed: false };
  }

  const scale = renderScale(logicalW, cssWidth, dpr);
  const width = bufferSize(logicalW, scale);
  const height = Math.max(1, Math.round((width * logicalH) / logicalW));
  let changed = false;
  if (canvas.width !== width) {
    canvas.width = width;
    changed = true;
  }
  if (canvas.height !== height) {
    canvas.height = height;
    changed = true;
  }
  if (canvas.dataset) {
    canvas.dataset.logicalWidth = String(logicalW);
    canvas.dataset.logicalHeight = String(logicalH);
    canvas.dataset.scale = String(scale);
  }
  return { width, height, scale, changed };
}
