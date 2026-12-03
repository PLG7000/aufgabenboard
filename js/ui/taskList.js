// Mittlere Spalte: Suche, Schnelleingabe, Sortierung und Aufgabenliste.
// Die Liste zeigt Hauptaufgaben; Teilaufgaben öffnet man im Detailpanel. Gefiltert wird
// über die Auswahl in der Seitenleiste (Bereich, Kategorie) und die Suche.

import { h, icon, preserveFocus } from '../dom.js';
import {
  SORTS,
  compareDone,
  formatDue,
  formatStart,
  hasChildren,
  isDone,
  isFiltered,
  isOverdue,
  isRoot,
  isUpcoming,
  progress,
  sorter,
  todayISO,
  visibleRoots,
} from '../model.js';
import { readPref, writePref } from '../prefs.js';
import { actions, getState } from '../store.js';
import { categoryTag, checkCircle, filterLabel, priorityMark, progressBar } from './parts.js';
import { createSearchBox } from './search.js';

const MAX_VIA = 2; // so viele passende Teilaufgaben werden im Hinweis „in: …“ genannt

export function createTaskList(root) {
  // Sortierung und „Erledigte anzeigen“ merkt sich der Browser.
  let sort = readPref('sort', 'due');
  if (!SORTS.some((s) => s.key === sort)) sort = 'due';
  let showDone = readPref('show-done', '1') === '1';

  const input = h('input', {
    type: 'text',
    class: 'quick-add__input',
    placeholder: 'Neue Aufgabe hinzufügen …',
    'aria-label': 'Neue Aufgabe',
    'data-focus': 'quick-add',
    autocomplete: 'off',
  });
  const title = h('h2', { class: 'list__title', id: 'list-title' }, 'Alle Aufgaben');
  const clearFilter = h('button', {
    type: 'button',
    class: 'icon-btn icon-btn--sm',
    'aria-label': 'Filter aufheben',
    title: 'Filter aufheben',
    hidden: true,
    onclick: () => {
      actions.clearFilter();
      input.focus();
    },
  }, icon('close'));
  const search = createSearchBox('search-list');
  const summary = h('p', { class: 'list__summary' });
  const sortSelect = h('select', {
    class: 'select',
    id: 'sort-select',
    'data-focus': 'sort',
    onchange: (event) => {
      sort = event.target.value;
      writePref('sort', sort);
      render(getState());
    },
  }, SORTS.map((option) => h('option', { value: option.key, selected: option.key === sort }, option.label)));
  const body = h('div', { class: 'list__body' });

  root.append(
    h('div', { class: 'list__inner' },
      h('header', { class: 'list__header' }, h('div', { class: 'list__heading' }, title, clearFilter), search.el),
      h('form', { class: 'quick-add', onsubmit: quickAdd }, icon('plus', 'quick-add__icon'), input),
      h('div', { class: 'list__bar' },
        summary,
        h('div', { class: 'list__tools' },
          h('span', { class: 'sort' },
            h('label', { for: 'sort-select' }, 'Sortieren'),
            h('span', { class: 'select-wrap' }, sortSelect, icon('chevron', 'select-wrap__icon'))),
          h('label', { class: 'toggle' },
            h('input', {
              type: 'checkbox',
              checked: showDone,
              'data-focus': 'show-done',
              onchange: (event) => {
                showDone = event.target.checked;
                writePref('show-done', showDone ? '1' : '0');
                render(getState());
              },
            }),
            'Erledigte anzeigen'))),
      body),
  );

  async function quickAdd(event) {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    // Neue Aufgaben übernehmen die Auswahl in der Seitenleiste, damit sie nicht gleich verschwinden.
    const { filter, search: query } = getState();
    const data = { title: text };
    if (filter.areaId) data.area_id = filter.areaId;
    if (filter.categoryId) data.category_ids = [filter.categoryId];
    const task = await actions.createTask(data);
    if (task && query.trim()) actions.setSearch('');
    if (task) body.querySelector(`[data-id="${task.id}"]`)?.classList.add('task--new');
    else if (!input.value) input.value = text;
  }

  function render(state) {
    const label = filterLabel(state);
    title.textContent = label || 'Alle Aufgaben';
    clearFilter.hidden = !label;
    input.placeholder = label ? `Neue Aufgabe in „${label}“ …` : 'Neue Aufgabe hinzufügen …';
    search.sync(state);
    // Leere Abschnitte (null) auslassen – replaceChildren würde sie als Text „null“ einfügen.
    preserveFocus(body, () => body.replaceChildren(...content(state).filter(Boolean)));
  }

  function content(state) {
    if (state.loadError) {
      return [h('div', { class: 'empty' },
        h('p', {}, 'Die Aufgaben konnten nicht geladen werden.'),
        h('p', { class: 'muted' }, state.loadError),
        h('button', { type: 'button', class: 'btn', onclick: () => actions.load() }, 'Erneut versuchen'))];
    }
    if (!state.loaded) return [h('p', { class: 'empty muted' }, 'Lädt …')];

    if (!state.tasks.some(isRoot)) {
      summary.textContent = '';
      return [h('div', { class: 'empty' },
        h('p', {}, 'Noch keine Aufgaben.'),
        h('p', { class: 'muted' }, 'Leg oben deine erste an.'))];
    }

    const today = todayISO();
    const visible = visibleRoots(state);
    const via = new Map(visible.map((entry) => [entry.task.id, entry.via]));
    const tasks = visible.map((entry) => entry.task);
    const open = tasks.filter((t) => !isDone(t)).sort(sorter(sort, today, state.categories, state.tasks));
    const done = tasks.filter(isDone).sort(compareDone);
    summary.textContent = `${open.length} noch zu tun · ${done.length} erledigt`;

    if (!tasks.length) {
      const query = state.search.trim();
      return [h('div', { class: 'empty' },
        h('p', {}, query ? `Keine Treffer für „${query}“.` : 'Keine Aufgaben in dieser Auswahl.'),
        h('button', {
          type: 'button',
          class: 'btn',
          onclick: () => {
            actions.clearFilter();
            actions.setSearch('');
          },
        }, 'Filter und Suche zurücksetzen'))];
    }

    const row = (task) => taskRow(task, state, today, via.get(task.id));
    const showDoneSection = showDone && done.length > 0;
    return [
      open.length
        ? h('ul', { class: 'tasks', 'aria-label': 'Offene Aufgaben' }, open.map(row))
        : h('p', { class: 'empty-inline muted' }, isFiltered(state) ? 'Hier ist alles erledigt.' : 'Alles erledigt.'),
      showDoneSection ? h('h3', { class: 'section-title tasks__divider', id: 'done-heading' }, `Erledigt · ${done.length}`) : null,
      showDoneSection ? h('ul', { class: 'tasks', 'aria-labelledby': 'done-heading' }, done.map(row)) : null,
    ];
  }

  function taskRow(task, state, today, via) {
    const steps = progress(task, state.tasks);
    const overdue = isOverdue(task, today);
    const upcoming = isUpcoming(task, today);
    const categories = task.category_ids
      .map((id) => state.categories.find((c) => c.id === id))
      .filter(Boolean);
    // Bereich nur zeigen, wenn nicht ohnehin nach einem Bereich gefiltert wird.
    const area = state.filter.areaId ? null : state.areas.find((a) => a.id === task.area_id);
    const meta = [
      area ? h('span', { class: 'area-tag' }, area.name) : null,
      steps.total ? progressBar(steps) : null,
      ...categories.map(categoryTag),
      via.length ? viaHint(via) : null,
    ].filter(Boolean);

    return h('li', { class: 'task', 'data-id': task.id, 'data-status': task.status, 'aria-current': state.selectedId === task.id ? 'true' : null },
      checkCircle({
        status: task.status,
        title: task.title,
        locked: hasChildren(task, state.tasks),
        focusKey: `check-${task.id}`,
        onToggle: () => actions.toggleTask(task.id),
      }),
      h('button', { type: 'button', class: 'task__main', 'data-focus': `task-${task.id}`, onclick: () => actions.select(task.id) },
        h('span', { class: 'task__text' },
          h('span', { class: 'task__title' }, task.title),
          meta.length ? h('span', { class: 'task__meta' }, meta) : null),
        h('span', { class: 'task__aside' },
          priorityMark(task.priority, { startsLabel: upcoming ? formatStart(task.start_date, today) : null }),
          dates(task, today, overdue, upcoming))),
    );
  }

  /** Warum die Aufgabe trotz Filter oder Suche auftaucht: passende Teilaufgaben. */
  function viaHint(via) {
    const names = via.slice(0, MAX_VIA).map((t) => `„${t.title}“`).join(', ');
    const more = via.length > MAX_VIA ? ` +${via.length - MAX_VIA}` : '';
    return h('span', { class: 'via' }, `in ${names}${more}`);
  }

  /** Enddatum; vor Beginn des Zeitraums zusätzlich der Anfang („12. Okt. – 16. Okt.“ bzw. „ab 12. Okt.“). */
  function dates(task, today, overdue, upcoming) {
    const due = task.due_date
      ? h('span', { class: overdue ? 'due due--overdue' : 'due' },
          h('span', { class: 'sr-only' }, overdue ? 'Überfällig, fällig ' : 'Fällig '),
          formatDue(task.due_date, today))
      : null;
    if (!upcoming) return due;
    const start = h('span', { class: 'start' },
      h('span', { class: 'sr-only' }, 'Beginnt '),
      due ? formatDue(task.start_date, today) : formatStart(task.start_date, today));
    return h('span', { class: 'period' }, start, due ? h('span', { 'aria-hidden': 'true' }, ' – ') : null, due);
  }

  return {
    render,
    focusQuickAdd: () => input.focus(),
    focusSearch: () => search.focus(),
  };
}
