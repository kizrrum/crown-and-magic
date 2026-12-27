// Ступень J2: чистая логика модального окна «Правила» (без DOM).
// client.js спрашивает у модуля, что делать с состоянием «открыто» по событию,
// и сам переключает hidden/класс на разметке. Без DOM, таймеров и Math.random —
// проверяется в Node (test/rules_modal.test.js).

export const RULES_EVENTS = Object.freeze({
  TOGGLE: 'toggle', // кнопка «Правила» в шапке — переключает открыто/закрыто
  CLOSE: 'close', // кнопка ×
  BACKDROP: 'backdrop', // клик по затемнённому фону / кнопка «Понятно»
  ESCAPE: 'escape', // клавиша Escape
});

/**
 * Новое состояние «открыто» после события.
 * TOGGLE переключает, CLOSE / BACKDROP / ESCAPE — закрывают, неизвестное событие — без изменений.
 * @param {boolean} open - окно открыто сейчас
 * @param {string} event - одно из RULES_EVENTS
 * @returns {boolean}
 */
export function rulesModalNext(open, event) {
  switch (event) {
    case RULES_EVENTS.TOGGLE:
      return !open;
    case RULES_EVENTS.CLOSE:
    case RULES_EVENTS.BACKDROP:
    case RULES_EVENTS.ESCAPE:
      return false;
    default:
      return Boolean(open);
  }
}

/**
 * Клик по затемнённому фону: сам оверлей #rules-modal, .modal-backdrop или элемент
 * с data-rules-close (кнопка «Понятно»). Клик по карточке правил окно НЕ закрывает.
 * @param {object} target - event.target (минимальный объект: id, className, dataset)
 * @returns {boolean}
 */
export function isRulesBackdropClick(target) {
  if (!target || typeof target !== 'object') return false;
  if (target.id === 'rules-modal') return true;
  const dataset = target.dataset || {};
  if (dataset.rulesClose !== undefined) return true;
  const cls = typeof target.className === 'string' ? target.className : '';
  return cls.split(/\s+/).includes('modal-backdrop');
}

/**
 * Escape (и только он) закрывает открытое окно правил.
 * @param {{ key?: string }} event
 * @returns {boolean}
 */
export function isRulesEscape(event) {
  return Boolean(event && event.key === 'Escape');
}
