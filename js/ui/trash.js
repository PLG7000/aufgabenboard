// Papierkorb: gelöschte Aufgaben 7 Tage lang wiederherstellen.

import { h, preserveFocus } from '../dom.js';
import { TRASH_DAYS, formatDeletedAt, trashRemaining } from '../model.js';
import { actions } from '../store.js';
import { toast } from './toast.js';

export function createTrash(root) {
  const summary = h('p', { class: 'list__summary' });
  const body = h('div', { class: 'list__body' });

  root.append(
    h('div', { class: 'list__inner' },
      h('header', { class: 'list__header' },
        h('h2', { class: 'list__title', id: 'trash-title', tabindex: '-1' }, 'Papierkorb'),
        summary),
      h('p', { class: 'hint trash__hint' },
        `Gelöschte Aufgaben bleiben ${TRASH_DAYS} Tage hier, danach werden sie endgültig gelöscht.`),
      body),
  );

  function render(state) {
    const count = state.trash.length;
    summary.textContent = count ? `${count} ${count === 1 ? 'Aufgabe' : 'Aufgaben'}` : '';
    preserveFocus(body, () => body.replaceChildren(content(state)));
  }

  function content(state) {
    if (!state.trash.length) {
      return h('div', { class: 'empty' }, h('p', {}, 'Der Papierkorb ist leer.'));
    }
    const now = new Date();
    const areaName = (id) => state.areas.find((a) => a.id === id)?.name;
    const subtasks = (n) => (n === 1 ? 'mit 1 Teilaufgabe' : `mit ${n} Teilaufgaben`);
    return h('ul', { class: 'trash', 'aria-label': 'Gelöschte Aufgaben' },
      state.trash.map(({ task, subtask_count: count, parent_title: parent }, index) =>
        h('li', { class: 'trash-item' },
          h('span', { class: 'trash-item__text' },
            h('span', { class: 'trash-item__title' }, task.title),
            h('span', { class: 'trash-item__meta' },
              [
                areaName(task.area_id),
                parent ? `Teilaufgabe von „${parent}“` : null,
                count ? subtasks(count) : null,
                `gelöscht ${formatDeletedAt(task.deleted_at, now)}`,
                trashRemaining(task.deleted_at, now),
              ]
                .filter(Boolean)
                .join(' · '))),
          h('button', {
            type: 'button',
            class: 'btn btn--sm',
            'data-focus': `restore-${task.id}`,
            'aria-label': `„${task.title}“ wiederherstellen`,
            onclick: () => restore(state.trash, index),
          }, 'Wiederherstellen'))));
  }

  async function restore(trash, index) {
    const { task } = trash[index];
    // Fokus danach auf den nächsten Eintrag, damit man mit der Tastatur weitermachen kann.
    const next = (trash[index + 1] ?? trash[index - 1])?.task;
    if (!(await actions.restoreTask(task.id))) return;
    const target = next && root.querySelector(`[data-focus="restore-${CSS.escape(next.id)}"]`);
    (target ?? root.querySelector('#trash-title')).focus();
    toast(`„${task.title}“ wiederhergestellt`, {
      actionLabel: 'Anzeigen',
      onAction: () => {
        actions.setView('list');
        actions.select(task.id);
      },
    });
  }

  return { render };
}
