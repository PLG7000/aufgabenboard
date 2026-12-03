// Linke Spalte: Ansichten wechseln, nach Bereich und Kategorie filtern, beides verwalten.
// Ein Klick auf einen Bereich oder eine Kategorie filtert Liste und Übersicht, der Stift
// öffnet die Bearbeitung. Bereiche lassen sich per Ziehen oder Alt+↑/↓ umsortieren.

import { h, icon, preserveFocus } from '../dom.js';
import { CATEGORY_COLORS, isDone, isRoot } from '../model.js';
import { actions, getState } from '../store.js';
import { catColor } from './parts.js';
import { toast } from './toast.js';

// Bereiche und Kategorien werden gleich bedient; Kategorien haben zusätzlich eine Farbe.
const KINDS = {
  area: {
    title: 'Bereiche',
    listKey: 'areas',
    noun: 'Bereich',
    newLabel: 'Neuer Bereich',
    nameLabel: 'Name des Bereichs',
    nameMissing: 'Bitte gib dem Bereich einen Namen.',
    deleteHint: (state) => `Löschen? Die Aufgaben wandern nach „${state.areas.find((a) => a.is_fallback)?.name}“.`,
    canDelete: (area) => !area.is_fallback,
    // Teilaufgaben erben den Bereich – gezählt werden nur Hauptaufgaben.
    belongsTo: (task, id) => isRoot(task) && task.area_id === id,
    create: actions.createArea,
    update: actions.updateArea,
    remove: actions.deleteArea,
  },
  category: {
    title: 'Kategorien',
    listKey: 'categories',
    noun: 'Kategorie',
    newLabel: 'Neue Kategorie',
    nameLabel: 'Name der Kategorie',
    nameMissing: 'Bitte gib der Kategorie einen Namen.',
    deleteHint: () => 'Löschen? Die Kategorie wird von allen Aufgaben entfernt.',
    canDelete: () => true,
    belongsTo: (task, id) => task.category_ids.includes(id),
    create: actions.createCategory,
    update: actions.updateCategory,
    remove: actions.deleteCategory,
  },
};

export function createSidebar(root, { onNavigate }) {
  let editing = null; // { kind: 'area' | 'category', id: 'new' | ID }
  let draft = { name: '', color: CATEGORY_COLORS[0].key };
  let confirmingDelete = false;
  let drag = null; // { id, li, startY, active } während ein Bereich gezogen wird
  let suppressClick = false; // der Klick nach dem Ziehen soll nicht filtern

  function render(state = getState()) {
    // Während des Ziehens nicht neu zeichnen, sonst verschwindet die gezogene Zeile.
    if (drag?.active) return;
    preserveFocus(root, () => root.replaceChildren(
      h('div', { class: 'sidebar__inner' },
        navigation(state),
        section('area', state),
        section('category', state),
        footer(state))));
  }

  function navigation(state) {
    const openCount = state.tasks.filter((t) => isRoot(t) && !isDone(t)).length;
    const hasSelection = Boolean(state.filter.areaId || state.filter.categoryId);
    const item = (view, label, count) =>
      h('li', {},
        h('button', {
          type: 'button',
          class: 'nav__item',
          // Mit Auswahl in der Seitenleiste zeigt die Liste nicht mehr „alle“ Aufgaben.
          'aria-current': state.view === view && !(view === 'list' && hasSelection) ? 'page' : null,
          'data-focus': `nav-${view}`,
          onclick: () => {
            // „Alle Aufgaben“ heißt: ohne Auswahl in der Seitenleiste.
            if (view === 'list') actions.clearFilter();
            actions.setView(view);
            onNavigate();
          },
        }, h('span', {}, label), h('span', { class: 'count' }, count || '')));

    return h('nav', { class: 'nav', 'aria-label': 'Ansichten' },
      h('ul', { class: 'nav__list' },
        item('list', 'Alle Aufgaben', openCount),
        item('overview', 'Übersicht')));
  }

  /** Papierkorb als kleines Symbol unten links; die Zahl zeigt, wie viele Einträge darin liegen. */
  function footer(state) {
    const count = state.trash.length;
    return h('div', { class: 'sidebar__foot' },
      h('button', {
        type: 'button',
        class: 'side-trash',
        'aria-label': count ? `Papierkorb, ${count} ${count === 1 ? 'Eintrag' : 'Einträge'}` : 'Papierkorb, leer',
        'aria-current': state.view === 'trash' ? 'page' : null,
        title: 'Papierkorb',
        'data-focus': 'nav-trash',
        onclick: () => {
          actions.setView('trash');
          onNavigate();
        },
      },
        icon('trash', 'side-trash__icon'),
        count ? h('span', { class: 'side-trash__count', 'aria-hidden': 'true' }, count) : null));
  }

  function section(kind, state) {
    const config = KINDS[kind];
    const items = state[config.listKey];
    const isEditing = (id) => editing?.kind === kind && editing.id === id;
    const openCount = (id) => state.tasks.filter((t) => !isDone(t) && config.belongsTo(t, id)).length;

    return h('section', { class: 'side-section', 'aria-labelledby': `${kind}-heading` },
      h('div', { class: 'side-section__head' },
        h('h2', { class: 'section-title', id: `${kind}-heading` }, config.title),
        h('button', {
          type: 'button',
          class: 'icon-btn icon-btn--sm',
          'aria-label': config.newLabel,
          'data-focus': `${kind}-new`,
          onclick: () => startNew(kind),
        }, icon('plus'))),
      items.length
        ? h('ul', { class: 'side-list' }, items.map((item) =>
            isEditing(item.id) ? h('li', {}, itemForm(kind, item, state)) : itemRow(kind, item, openCount(item.id), state)))
        : null,
      isEditing('new') ? itemForm(kind, null, state) : null,
      !items.length && !isEditing('new') ? h('p', { class: 'hint side-hint' }, `Noch keine ${config.title}.`) : null);
  }

  function itemRow(kind, item, count, state) {
    const active = state.filter[kind === 'area' ? 'areaId' : 'categoryId'] === item.id;
    // Umsortieren nur bei Bereichen, nicht beim Auffang-Bereich und nicht während einer Bearbeitung.
    const movable = kind === 'area' && !item.is_fallback && editing?.kind !== 'area';
    return h('li', {
      class: active ? 'side-item side-item--active' : 'side-item',
      style: kind === 'category' ? catColor(item.color) : null,
      'data-id': item.id,
      'data-movable': movable ? '' : null,
      onpointerdown: movable ? (event) => startDrag(event, item.id) : null,
    },
      h('button', {
        type: 'button',
        class: 'side-item__main',
        'aria-pressed': String(active),
        'data-focus': `${kind}-filter-${item.id}`,
        title: movable ? 'Klicken: filtern · Ziehen oder Alt+↑/↓: verschieben' : 'Klicken: filtern',
        onclick: () => {
          if (suppressClick) return;
          actions.toggleFilter(kind, item.id);
          onNavigate();
        },
        onkeydown: movable ? (event) => moveByKey(event, item.id) : null,
      },
        kind === 'category' ? h('span', { class: 'dot', 'aria-hidden': 'true' }) : null,
        h('span', { class: 'side-item__name' }, item.name),
        h('span', { class: 'count' }, count || '')),
      h('button', {
        type: 'button',
        class: 'icon-btn icon-btn--sm side-item__edit',
        'aria-label': `${KINDS[kind].noun} „${item.name}“ bearbeiten`,
        'data-focus': `${kind}-edit-${item.id}`,
        onclick: () => startEdit(kind, item),
      }, icon('pencil')));
  }

  function itemForm(kind, item, state) {
    const config = KINDS[kind];
    const returnFocus = item ? `${kind}-edit-${item.id}` : `${kind}-new`;

    const buttons = confirmingDelete
      ? [
          h('p', { class: 'side-form__confirm' }, config.deleteHint(state)),
          h('button', { type: 'button', class: 'btn btn--sm btn--danger', onclick: remove }, 'Löschen'),
          h('button', {
            type: 'button',
            class: 'btn btn--sm',
            'data-focus': 'side-delete-cancel',
            onclick: () => { confirmingDelete = false; render(); },
          }, 'Abbrechen'),
        ]
      : [
          h('button', { type: 'submit', class: 'btn btn--sm btn--primary' }, 'Speichern'),
          h('button', { type: 'button', class: 'btn btn--sm', onclick: () => stopEditing(returnFocus) }, 'Abbrechen'),
          item && config.canDelete(item)
            ? h('button', {
                type: 'button',
                class: 'btn btn--sm btn--quiet-danger side-form__delete',
                onclick: () => {
                  confirmingDelete = true;
                  render();
                  root.querySelector('[data-focus="side-delete-cancel"]')?.focus();
                },
              }, 'Löschen')
            : null,
        ];

    return h('form', {
      class: 'side-form',
      'aria-label': item ? `${config.noun} bearbeiten` : config.newLabel,
      onsubmit: save,
      onkeydown: (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          stopEditing(returnFocus);
        }
      },
    },
      h('input', {
        type: 'text',
        class: 'input input--sm',
        value: draft.name,
        maxlength: 40,
        placeholder: 'Name',
        'aria-label': config.nameLabel,
        'data-focus': 'side-name',
        autocomplete: 'off',
        oninput: (e) => { draft.name = e.target.value; },
      }),
      kind === 'category' ? colorSwatches() : null,
      h('div', { class: 'side-form__actions' }, buttons));
  }

  function colorSwatches() {
    return h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Farbe' },
      CATEGORY_COLORS.map((color) =>
        h('label', { class: 'swatch', style: catColor(color.key), title: color.label },
          h('input', {
            type: 'radio',
            class: 'sr-only',
            name: 'cat-color',
            value: color.key,
            checked: draft.color === color.key,
            'aria-label': color.label,
            'data-focus': `cat-color-${color.key}`,
            onchange: () => { draft.color = color.key; },
          }),
          h('span', { class: 'swatch__dot' }))));
  }

  function startNew(kind) {
    const used = new Set(getState().categories.map((c) => c.color));
    editing = { kind, id: 'new' };
    confirmingDelete = false;
    draft = { name: '', color: (CATEGORY_COLORS.find((c) => !used.has(c.key)) ?? CATEGORY_COLORS[0]).key };
    render();
    focusName();
  }

  function startEdit(kind, item) {
    editing = { kind, id: item.id };
    confirmingDelete = false;
    draft = { name: item.name, color: item.color };
    render();
    focusName();
  }

  function stopEditing(focusKey) {
    editing = null;
    confirmingDelete = false;
    render();
    root.querySelector(`[data-focus="${focusKey}"]`)?.focus();
  }

  const focusName = () => root.querySelector('[data-focus="side-name"]')?.focus();

  async function save(event) {
    event.preventDefault();
    const { kind, id } = editing;
    const config = KINDS[kind];
    const name = draft.name.trim();
    if (!name) {
      toast(config.nameMissing);
      focusName();
      return;
    }
    const data = kind === 'category' ? { name, color: draft.color } : { name };
    const saved = id === 'new' ? await config.create(data) : await config.update(id, data);
    if (saved) stopEditing(id === 'new' ? `${kind}-new` : `${kind}-edit-${saved.id}`);
  }

  async function remove() {
    const { kind, id } = editing;
    if (await KINDS[kind].remove(id)) stopEditing(`${kind}-new`);
  }

  // ── Bereiche umsortieren ──
  const movableIds = () => getState().areas.filter((a) => !a.is_fallback).map((a) => a.id);

  /** Alt+↑/↓ verschiebt den Bereich um eine Stelle; der Fokus bleibt auf ihm. */
  function moveByKey(event, id) {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    const ids = movableIds();
    const from = ids.indexOf(id);
    const to = from + (event.key === 'ArrowUp' ? -1 : 1);
    if (to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to], ids[from]];
    actions.reorderAreas(ids);
  }

  // Ziehen mit Zeiger-Ereignissen statt HTML-Drag-and-drop: funktioniert gleich in Safari
  // und Chrome, auch wenn man auf dem Knopf in der Zeile anfasst.
  function startDrag(event, id) {
    if (event.button !== 0 || event.target.closest('.side-item__edit')) return;
    drag = { id, li: event.currentTarget, startY: event.clientY, active: false };
    window.addEventListener('pointermove', onDragMove);
    window.addEventListener('pointerup', endDrag, { once: true });
    window.addEventListener('pointercancel', endDrag, { once: true });
  }

  function onDragMove(event) {
    if (!drag) return;
    if (!drag.active) {
      if (Math.abs(event.clientY - drag.startY) < 5) return; // erst ab ein paar Pixeln ist es Ziehen
      drag.active = true;
      drag.li.classList.add('side-item--dragging');
      document.body.classList.add('is-dragging');
    }
    event.preventDefault();
    const list = drag.li.parentElement;
    const others = [...list.querySelectorAll('.side-item[data-movable]')].filter((row) => row !== drag.li);
    const before = others.find((row) => {
      const box = row.getBoundingClientRect();
      return event.clientY < box.top + box.height / 2;
    });
    // Nie hinter den Auffang-Bereich, der bleibt am Ende.
    list.insertBefore(drag.li, before ?? list.querySelector('.side-item:not([data-movable])'));
  }

  function endDrag() {
    window.removeEventListener('pointermove', onDragMove);
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointercancel', endDrag);
    const current = drag;
    drag = null;
    if (!current?.active) return;
    current.li.classList.remove('side-item--dragging');
    document.body.classList.remove('is-dragging');
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
    const ids = [...current.li.parentElement.querySelectorAll('.side-item[data-movable]')].map((row) => row.dataset.id);
    if (ids.join() === movableIds().join()) render();
    else actions.reorderAreas(ids);
  }

  return { render };
}
