import { h } from '../dom.js';

const MAX_VISIBLE = 3;

/**
 * Kurze Meldung am unteren Rand. Optional mit Aktion
 * („Rückgängig“, „Erneut versuchen“).
 */
export function toast(message, { actionLabel, onAction, duration = 4000 } = {}) {
  const region = document.getElementById('toasts');
  // Gleiche Meldung nicht stapeln (z. B. mehrfacher Klick auf einen gesperrten Kreis).
  for (const existing of region.children) {
    if (existing.dataset.message === message) existing.remove();
  }

  const el = h(
    'div',
    { class: 'toast', 'data-message': message },
    h('span', {}, message),
    actionLabel
      ? h('button', { type: 'button', class: 'toast__action', onclick: () => { dismiss(); onAction?.(); } }, actionLabel)
      : null,
  );
  region.append(el);
  const toasts = () => region.querySelectorAll('.toast');
  while (toasts().length > MAX_VISIBLE) toasts()[0].remove();

  const timer = setTimeout(dismiss, duration);
  function dismiss() {
    clearTimeout(timer);
    el.classList.add('toast--leaving');
    setTimeout(() => el.remove(), 180);
  }
  return dismiss;
}
