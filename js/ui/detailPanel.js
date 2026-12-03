// Rechte Spalte: Details der gewählten Aufgabe. Änderungen werden sofort gespeichert.
// Teilaufgaben sind normale Aufgaben: Ein Klick öffnet sie hier, oben steht der Pfad zurück.

import { autosize, h, icon, preserveFocus } from '../dom.js';
import {
  PRIORITIES,
  STATUSES,
  ancestorsOf,
  childrenOf,
  formatDate,
  formatDue,
  formatStart,
  hasChildren,
  isOverdue,
  isUpcoming,
  progress,
  todayISO,
} from '../model.js';
import { actions, getState } from '../store.js';
import { catColor, checkCircle, priorityIcon, priorityMark, progressBar, statusBadge, statusDot } from './parts.js';
import { toast } from './toast.js';

export function createDetailPanel(root, { onClose, onDeleted }) {
  let confirmDeleteId = null;

  function render(state = getState()) {
    const task = state.tasks.find((t) => t.id === state.selectedId) ?? null;
    if (confirmDeleteId !== task?.id) confirmDeleteId = null;
    // Ohne Auswahl ist das Panel ausgeblendet und bleibt leer.
    preserveFocus(root, () => root.replaceChildren(...(task ? [taskView(task, state)] : [])));
    root.querySelectorAll('textarea').forEach(autosize);
  }

  function taskView(task, state) {
    const isSubtask = Boolean(task.parent_id);
    return h('div', { class: 'panel__inner' },
      h('div', { class: 'panel__top' }, isSubtask ? breadcrumbs(task, state) : null, head(task, state)),
      h('div', { class: 'fields' },
        field('Bereich', 'lbl-area', areaControl(task, state)),
        field('Status', 'lbl-status', statusControl(task, state)),
        field('Anfang', 'lbl-start', dateControl(task, 'start_date'), 'start_date-input'),
        // Bei Teilaufgaben ist das Enddatum der Meilenstein (Punkt auf dem Balken der Hauptaufgabe).
        field(isSubtask ? 'Meilenstein' : 'Enddatum', 'lbl-due', dateControl(task, 'due_date'), 'due_date-input'),
        field('Priorität', 'lbl-prio', priorityControl(task)),
        field('Kategorien', 'lbl-cats', categoryControl(task, state))),
      descriptionBlock(task),
      subtasksBlock(task, state),
      footer(task));
  }

  /** Zurück-Pfeil zur direkt übergeordneten Aufgabe und Pfad zu allen darüber, jede anklickbar. */
  function breadcrumbs(task, state) {
    const ancestors = ancestorsOf(task, state.tasks);
    const parent = ancestors.at(-1);
    return h('nav', { class: 'crumbs', 'aria-label': 'Übergeordnete Aufgaben' },
      h('button', {
        type: 'button',
        class: 'icon-btn icon-btn--sm crumbs__back',
        'aria-label': `Zurück zu „${parent.title}“`,
        title: `Zurück zu „${parent.title}“`,
        'data-focus': 'crumb-back',
        onclick: () => {
          actions.select(parent.id);
          // Fokus auf die Teilaufgabe, von der man kam
          root.querySelector(`[data-focus="sub-open-${CSS.escape(task.id)}"]`)?.focus();
        },
      }, icon('back')),
      ancestors.map((ancestor, i) => [
        i ? h('span', { class: 'crumbs__sep', 'aria-hidden': 'true' }, '›') : null,
        h('button', {
          type: 'button',
          class: 'crumbs__link',
          'data-focus': `crumb-${ancestor.id}`,
          title: ancestor.title,
          onclick: () => actions.select(ancestor.id),
        }, ancestor.title),
      ]));
  }

  // ── Kopf: Kreis, Titel, Schließen ──
  function head(task, state) {
    const title = h('textarea', {
      class: 'panel__title',
      rows: 1,
      value: task.title,
      'aria-label': 'Titel',
      'data-focus': 'panel-title',
      oninput: (e) => autosize(e.target),
      onkeydown: (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.target.blur();
        }
      },
      onchange: (e) => {
        const value = e.target.value.replace(/\s+/g, ' ').trim();
        if (!value) {
          e.target.value = task.title;
          autosize(e.target);
          toast('Der Titel darf nicht leer sein.');
          return;
        }
        if (value !== task.title) actions.updateTask(task.id, { title: value });
      },
    });
    return h('div', { class: 'panel__head' },
      checkCircle({
        status: task.status,
        title: task.title,
        locked: hasChildren(task, state.tasks),
        focusKey: 'panel-check',
        onToggle: () => actions.toggleTask(task.id),
      }),
      title,
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Details schließen', 'data-focus': 'panel-close', onclick: onClose }, icon('close')));
  }

  // ── Felder ──
  function field(label, labelId, control, forId) {
    return h('div', { class: 'field' },
      forId
        ? h('label', { class: 'field__label', id: labelId, for: forId }, label)
        : h('span', { class: 'field__label', id: labelId }, label),
      h('div', { class: 'field__control' }, control));
  }

  function segmented({ name, labelledby, value, options, onChange }) {
    return h('div', { class: 'segmented', role: 'radiogroup', 'aria-labelledby': labelledby },
      options.map((option) =>
        h('label', { class: 'segmented__option' },
          h('input', {
            type: 'radio',
            class: 'sr-only',
            name,
            value: option.key,
            checked: option.key === value,
            'data-focus': `${name}-${option.key}`,
            onchange: () => onChange(option.key),
          }),
          h('span', { class: 'segmented__face' }, option.icon, option.label))));
  }

  /** Teilaufgaben gehören immer zum Bereich ihrer Hauptaufgabe. */
  function areaControl(task, state) {
    if (task.parent_id) {
      const name = state.areas.find((a) => a.id === task.area_id)?.name ?? '';
      return h('span', { class: 'field__value' }, name, h('span', { class: 'hint' }, ' · wie die Hauptaufgabe'));
    }
    return segmented({
      name: 'area',
      labelledby: 'lbl-area',
      value: task.area_id,
      options: state.areas.map((a) => ({ key: a.id, label: a.name })),
      onChange: (areaId) => actions.updateTask(task.id, { area_id: areaId }),
    });
  }

  function statusControl(task, state) {
    if (hasChildren(task, state.tasks)) {
      return h('div', { class: 'status-derived' }, statusBadge(task.status), h('span', { class: 'hint' }, 'ergibt sich aus den Teilaufgaben'));
    }
    return segmented({
      name: 'status',
      labelledby: 'lbl-status',
      value: task.status,
      options: STATUSES.map((s) => ({ key: s.key, label: s.label, icon: statusDot(s.key) })),
      onChange: (status) => actions.updateTask(task.id, { status }),
    });
  }

  // Anfang und Ende bilden den Bearbeitungszeitraum; der Anfang darf nicht nach dem Ende liegen.
  const DATE_FIELDS = {
    start_date: { name: 'Anfangsdatum', limit: 'max', other: 'due_date' },
    due_date: { name: 'Enddatum', limit: 'min', other: 'start_date' },
  };

  function dateControl(task, key) {
    const config = DATE_FIELDS[key];
    const name = key === 'due_date' && task.parent_id ? 'Meilenstein' : config.name;
    const overdue = key === 'due_date' && isOverdue(task);
    let saved = task[key];
    // Gespeichert wird beim Verlassen oder mit Enter – nicht bei jeder Ziffer,
    // sonst springt das Datumsfeld beim Tippen.
    const save = () => {
      if (input.validity.badInput) {
        input.value = saved ?? '';
        return;
      }
      if (input.validity.rangeUnderflow || input.validity.rangeOverflow) {
        input.value = saved ?? '';
        toast('Der Anfang darf nicht nach dem Enddatum liegen.');
        return;
      }
      const value = input.value || null;
      if (value === saved) return;
      saved = value;
      actions.updateTask(task.id, { [key]: value });
    };
    const input = h('input', {
      type: 'date',
      id: `${key}-input`,
      class: overdue ? 'input input--date input--overdue' : 'input input--date',
      value: task[key] ?? '',
      [config.limit]: task[config.other],
      'data-focus': key,
      onblur: save,
      onkeydown: (e) => { if (e.key === 'Enter') save(); },
    });
    return h('div', { class: 'due-control' },
      input,
      task[key]
        ? h('button', {
            type: 'button',
            class: 'icon-btn icon-btn--sm',
            'aria-label': `${name} entfernen`,
            'data-focus': `${key}-clear`,
            onclick: () => actions.updateTask(task.id, { [key]: null }),
          }, icon('close'))
        : null,
      overdue ? h('span', { class: 'tag-overdue' }, 'Überfällig') : null);
  }

  /** Vor Beginn des Zeitraums lässt sich die Priorität schon setzen, sie ist aber ausgegraut. */
  function priorityControl(task) {
    const upcoming = isUpcoming(task);
    const control = segmented({
      name: 'prio',
      labelledby: 'lbl-prio',
      value: task.priority,
      options: PRIORITIES.map((p) => ({ key: p.key, label: p.label, icon: priorityIcon(p.key) })),
      onChange: (priority) => actions.updateTask(task.id, { priority }),
    });
    if (!upcoming) return control;
    control.classList.add('segmented--inactive');
    const hint = h('span', { class: 'hint', id: 'prio-hint' }, `zählt ${formatStart(task.start_date)}`);
    control.setAttribute('aria-describedby', 'prio-hint');
    return h('div', { class: 'prio-control' }, control, hint);
  }

  function categoryControl(task, state) {
    if (!state.categories.length) {
      return h('p', { class: 'hint' }, 'Noch keine Kategorien – leg in der Seitenleiste welche an.');
    }
    return h('div', { class: 'chips', role: 'group', 'aria-labelledby': 'lbl-cats' },
      state.categories.map((category) => {
        const active = task.category_ids.includes(category.id);
        const next = active ? task.category_ids.filter((id) => id !== category.id) : [...task.category_ids, category.id];
        return h('button', {
          type: 'button',
          class: 'chip',
          style: catColor(category.color),
          'aria-pressed': String(active),
          'data-focus': `chip-${category.id}`,
          onclick: () => actions.updateTask(task.id, { category_ids: next }),
        }, h('span', { class: 'dot', 'aria-hidden': 'true' }), category.name);
      }));
  }

  function descriptionBlock(task) {
    return h('div', { class: 'block' },
      h('label', { class: 'section-title', for: 'desc-input' }, 'Beschreibung'),
      h('textarea', {
        class: 'input textarea',
        id: 'desc-input',
        rows: 3,
        value: task.description,
        placeholder: 'Notizen, Details, Links …',
        'data-focus': 'desc',
        oninput: (e) => autosize(e.target),
        onchange: (e) => actions.updateTask(task.id, { description: e.target.value }),
      }));
  }

  // ── Teilaufgaben ──
  function subtasksBlock(task, state) {
    const children = childrenOf(task, state.tasks);
    const steps = progress(task, state.tasks);
    const addInput = h('input', {
      type: 'text',
      class: 'add-subtask__input',
      placeholder: 'Teilaufgabe hinzufügen …',
      'aria-label': 'Neue Teilaufgabe',
      'data-focus': 'subtask-add',
      autocomplete: 'off',
    });
    const addSubtask = async (event) => {
      event.preventDefault();
      const title = addInput.value.trim();
      if (!title) return;
      addInput.value = '';
      const result = await actions.addSubtask(task.id, title);
      if (!result && !addInput.value) addInput.value = title;
    };

    return h('section', { class: 'block', 'aria-labelledby': 'lbl-subtasks' },
      h('div', { class: 'block__head' },
        h('h3', { class: 'section-title', id: 'lbl-subtasks' }, 'Teilaufgaben'),
        steps.total ? h('span', { class: 'block__count' }, `${steps.done}/${steps.total}`) : null),
      steps.total ? progressBar(steps, { showCount: false, className: 'progress--wide' }) : null,
      children.length ? h('ul', { class: 'subtasks' }, children.map((child) => subtaskRow(child, state))) : null,
      h('form', { class: 'add-subtask', onsubmit: addSubtask }, icon('plus', 'add-subtask__icon'), addInput));
  }

  /** Zeile einer Teilaufgabe: abhaken, öffnen (Klick auf den Text) oder löschen. */
  function subtaskRow(child, state) {
    const today = todayISO();
    const steps = progress(child, state.tasks);
    const upcoming = isUpcoming(child, today);
    const overdue = isOverdue(child, today);
    return h('li', { class: 'subtask', 'data-status': child.status },
      checkCircle({
        status: child.status,
        title: child.title,
        small: true,
        locked: hasChildren(child, state.tasks),
        focusKey: `sub-check-${child.id}`,
        onToggle: () => actions.toggleTask(child.id),
      }),
      h('button', {
        type: 'button',
        class: 'subtask__open',
        'data-focus': `sub-open-${child.id}`,
        title: 'Teilaufgabe öffnen',
        onclick: () => actions.select(child.id),
      },
        h('span', { class: 'subtask__title' }, child.title),
        h('span', { class: 'subtask__meta' },
          steps.total
            ? h('span', {}, h('span', { class: 'sr-only' }, 'Teilaufgaben erledigt: '), `${steps.done}/${steps.total}`)
            : null,
          priorityMark(child.priority, { startsLabel: upcoming ? formatStart(child.start_date, today) : null }),
          child.due_date
            ? h('span', { class: overdue ? 'due due--overdue' : 'due' },
                h('span', { class: 'sr-only' }, overdue ? 'Überfällig, Meilenstein ' : 'Meilenstein '),
                formatDue(child.due_date, today))
            : null),
        icon('chevron', 'subtask__chevron')),
      h('button', {
        type: 'button',
        class: 'icon-btn icon-btn--sm subtask__delete',
        'aria-label': `Teilaufgabe „${child.title}“ löschen`,
        onclick: async () => {
          if (await removeWithUndo(child)) root.querySelector('[data-focus="subtask-add"]')?.focus();
        },
      }, icon('close')));
  }

  /** In den Papierkorb; die Meldung mit „Rückgängig“ kommt vom Store. */
  const removeWithUndo = (task) => actions.deleteTask(task.id);

  // ── Fuß: Metadaten und Löschen ──
  function footer(task) {
    const meta = h('p', { class: 'meta' },
      `Erstellt am ${formatDate(task.created_at)}`,
      task.completed_at ? ` · Erledigt am ${formatDate(task.completed_at)}` : '');

    if (confirmDeleteId === task.id) {
      return h('footer', { class: 'panel__foot' }, meta,
        h('div', { class: 'confirm', role: 'group', 'aria-label': 'Löschen bestätigen' },
          h('span', {}, 'Wirklich löschen?'),
          h('button', {
            type: 'button',
            class: 'btn btn--sm btn--danger',
            onclick: async () => {
              if (!(await removeWithUndo(task))) return;
              // Nach einer Teilaufgabe geht es bei ihrer Hauptaufgabe weiter.
              if (task.parent_id) actions.select(task.parent_id);
              else onDeleted();
            },
          }, 'Löschen'),
          h('button', {
            type: 'button',
            class: 'btn btn--sm',
            'data-focus': 'delete-cancel',
            onclick: () => { confirmDeleteId = null; render(); },
          }, 'Abbrechen')));
    }
    return h('footer', { class: 'panel__foot' }, meta,
      h('button', {
        type: 'button',
        class: 'btn btn--sm btn--quiet-danger',
        'data-focus': 'delete',
        onclick: () => {
          confirmDeleteId = task.id;
          render();
          root.querySelector('[data-focus="delete-cancel"]')?.focus();
        },
      }, task.parent_id ? 'Teilaufgabe löschen' : 'Aufgabe löschen'));
  }

  return {
    render,
    focus: () => root.querySelector('[data-focus="panel-close"]')?.focus(),
  };
}
