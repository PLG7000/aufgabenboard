// Kleine, wiederverwendbare Bausteine für Liste und Detailpanel.

import { h, icon } from '../dom.js';
import { priorityLabel, priorityLevel, statusLabel } from '../model.js';

/** Auswahl in der Seitenleiste als Text, z. B. „Universität · Wichtig“; leer ohne Auswahl. */
export function filterLabel(state) {
  const area = state.areas.find((a) => a.id === state.filter.areaId);
  const category = state.categories.find((c) => c.id === state.filter.categoryId);
  return [area?.name, category?.name].filter(Boolean).join(' · ');
}

/** CSS-Variable für eine Kategoriefarbe. */
export const catColor = (color) => ({ '--cat': `var(--cat-${color})` });

/**
 * Runder Abhak-Button für Aufgaben und Teilaufgaben.
 * locked: Der Status ergibt sich aus Teilaufgaben – der Kreis ist nur Anzeige,
 * bleibt aber fokussier- und klickbar, damit ein Hinweis erscheinen kann.
 */
export function checkCircle({ status, title, locked = false, focusKey, onToggle, small = false }) {
  return h(
    'button',
    {
      type: 'button',
      class: small ? 'check check--sm' : 'check',
      'data-status': status,
      'data-focus': focusKey,
      'aria-label': locked ? `„${title}“ – Status ergibt sich aus den Teilaufgaben` : `„${title}“ erledigt`,
      'aria-pressed': String(status === 'done'),
      'aria-disabled': locked ? 'true' : null,
      title: locked ? 'Status ergibt sich aus den Teilaufgaben' : null,
      onclick: (event) => {
        event.stopPropagation();
        onToggle();
      },
    },
    icon('check', 'check__icon'),
  );
}

/** Nur das Balken-Icon (z. B. neben einer sichtbaren Beschriftung). inactive: ausgegraut. */
export function priorityIcon(priority, { inactive = false } = {}) {
  const svg = icon('priority', 'prio__icon');
  svg.setAttribute('data-level', priorityLevel(priority));
  return h('span', { class: `prio prio--${priority}${inactive ? ' prio--inactive' : ''}`, 'aria-hidden': 'true' }, svg);
}

/**
 * Icon mit Text für Screenreader – für die Liste, wo keine Beschriftung daneben steht.
 * startsLabel („ab 12. Okt.“): Zeitraum hat noch nicht begonnen, die Priorität ist ausgegraut.
 */
export function priorityMark(priority, { startsLabel = null } = {}) {
  const label = `Priorität ${priorityLabel(priority)}${startsLabel ? `, zählt ${startsLabel}` : ''}`;
  return h('span', { class: 'prio-mark', title: label },
    priorityIcon(priority, { inactive: Boolean(startsLabel) }),
    h('span', { class: 'sr-only' }, label));
}

export function statusDot(status) {
  return h('span', { class: `status-dot status-dot--${status}`, 'aria-hidden': 'true' });
}

export function statusBadge(status) {
  return h('span', { class: 'badge' }, statusDot(status), statusLabel(status));
}

export function categoryTag(category) {
  return h('span', { class: 'cat-tag', style: catColor(category.color) }, h('span', { class: 'dot', 'aria-hidden': 'true' }), category.name);
}

/** Fortschrittsbalken; ohne showCount nur der Balken (Zahl steht dann woanders). */
export function progressBar({ done, total }, { showCount = true, className = '' } = {}) {
  const complete = done === total;
  return h(
    'span',
    { class: `progress ${complete ? 'progress--complete' : ''} ${className}` },
    showCount ? h('span', { class: 'progress__count', 'aria-hidden': 'true' }, `${done}/${total}`) : null,
    h('span', { class: 'sr-only' }, `${done} von ${total} Teilaufgaben erledigt`),
    h('span', { class: 'progress__track', 'aria-hidden': 'true' },
      h('span', { class: 'progress__fill', style: { '--p': String(done / total) } })),
  );
}
