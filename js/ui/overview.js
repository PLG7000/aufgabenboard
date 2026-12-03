// Übersicht: Aufgaben je Bereich auf einem Zeitstrahl (Gantt).
// Eine Zeile je Hauptaufgabe. Balken: grau über den Bearbeitungszeitraum (Anfangsdatum,
// sonst Erstelltag, bis Enddatum), grün gefüllt nach Fortschritt. Punkte auf der Zeile
// sind die Meilensteine der Teilaufgaben (ihr Enddatum, auf jeder Ebene).

import { h, icon, preserveFocus } from '../dom.js';
import {
  compareOverview,
  dateFromDayNumber,
  dayNumber,
  descendantsOf,
  formatDue,
  formatStart,
  isDone,
  isFiltered,
  isOverdue,
  isRoot,
  isUpcoming,
  priorityLabel,
  progressPercent,
  todayISO,
  visibleRoots,
} from '../model.js';
import { actions } from '../store.js';
import { filterLabel, priorityIcon } from './parts.js';
import { createSearchBox } from './search.js';

const DAYS_BEFORE = 3; // Luft vor dem frühesten Start
const DAYS_AFTER = 12; // Luft nach dem spätesten Enddatum (Platz für die Datumsangabe)
const MIN_DAYS = 35;
const MAX_DAYS_WITH_WEEKS = 180; // bei längeren Zeiträumen nur noch Monate beschriften

const MONTH = new Intl.DateTimeFormat('de-DE', { month: 'long', timeZone: 'UTC' });
const MONTH_YEAR = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' });

const percentText = (value) => `${value} %`;

/** Erster Tag des Balkens: das Anfangsdatum, sonst der Erstelltag (höchstens das Enddatum). */
function startDay(task) {
  const start = dayNumber(task.start_date ?? task.created_at.slice(0, 10));
  return task.due_date ? Math.min(start, dayNumber(task.due_date)) : start;
}

/** Meilensteine einer Hauptaufgabe: alle Teilaufgaben mit Enddatum, nach Datum. */
function milestonesOf(task, tasks) {
  return descendantsOf(task, tasks)
    .filter((t) => t.due_date)
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
}

/** Sichtbarer Zeitraum in Tagen; end ist exklusiv. */
function timeRange(tasks, allTasks, today) {
  let first = today;
  let last = today;
  for (const task of tasks) {
    first = Math.min(first, startDay(task));
    if (task.due_date) last = Math.max(last, dayNumber(task.due_date));
    if (task.start_date) last = Math.max(last, dayNumber(task.start_date));
    for (const milestone of milestonesOf(task, allTasks)) {
      first = Math.min(first, dayNumber(milestone.due_date));
      last = Math.max(last, dayNumber(milestone.due_date));
    }
  }
  const start = first - DAYS_BEFORE;
  const end = Math.max(last + 1 + DAYS_AFTER, start + MIN_DAYS);
  return { start, end, days: end - start };
}

/** Monatsanfänge und Montage als Markierungen für Achse und Gitterlinien. */
function axisTicks(range) {
  const ticks = [];
  const withWeeks = range.days <= MAX_DAYS_WITH_WEEKS;
  const monthLabel = (date) => (ticks.some((t) => t.row === 'month') && date.getUTCMonth() !== 0 ? MONTH : MONTH_YEAR).format(date);

  // Angebrochener erster Monat: am Anfang beschriften, wenn bis zum Monatswechsel genug Platz ist.
  const first = dateFromDayNumber(range.start);
  const daysInFirstMonth = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  if (first.getUTCDate() !== 1 && daysInFirstMonth - first.getUTCDate() >= 10) {
    ticks.push({ day: range.start, row: 'month', line: null, label: monthLabel(first) });
  }

  for (let day = range.start; day < range.end; day++) {
    const date = dateFromDayNumber(day);
    if (date.getUTCDate() === 1) {
      ticks.push({ day, row: 'month', line: 'month', label: monthLabel(date) });
    } else if (withWeeks && date.getUTCDay() === 1) {
      ticks.push({ day, row: 'week', line: 'week', label: String(date.getUTCDate()) });
    }
  }
  return ticks;
}

function legend() {
  const item = (modifier, text) =>
    h('span', { class: 'legend__item' }, h('span', { class: `legend__swatch ${modifier}` }), text);
  return h('div', { class: 'legend', 'aria-hidden': 'true' },
    item('', 'Zeitraum'),
    item('legend__swatch--done', 'erledigt'),
    item('legend__swatch--milestone', 'Meilenstein'),
    item('legend__swatch--overdue', 'überfällig'),
    item('legend__swatch--today', 'heute'));
}

export function createOverview(root) {
  let showDone = false;
  let lastState = null;

  const summary = h('p', { class: 'list__summary' });
  const scroller = h('div', { class: 'gantt-scroll' });
  const search = createSearchBox('search-overview');
  // Auswahl aus der Seitenleiste, z. B. „Universität · Wichtig ×“
  const filterText = h('span', {});
  const filterBadge = h('span', { class: 'filter-badge', hidden: true },
    filterText,
    h('button', {
      type: 'button',
      class: 'icon-btn filter-badge__clear',
      'aria-label': 'Filter aufheben',
      title: 'Filter aufheben',
      onclick: () => actions.clearFilter(),
    }, icon('close')));
  root.append(
    h('div', { class: 'overview__inner' },
      h('header', { class: 'list__header' },
        h('div', { class: 'list__heading' },
          h('h2', { class: 'list__title', id: 'overview-title' }, 'Übersicht'),
          filterBadge),
        search.el),
      h('div', { class: 'overview__bar' },
        legend(),
        summary,
        h('label', { class: 'toggle' },
          h('input', {
            type: 'checkbox',
            onchange: (e) => {
              showDone = e.target.checked;
              render(lastState);
            },
          }),
          'Erledigte anzeigen')),
      scroller));

  function render(state) {
    lastState = state;
    const label = filterLabel(state);
    filterText.textContent = label;
    filterBadge.hidden = !label;
    search.sync(state);
    const today = todayISO();
    // Gleiche Auswahl und Suche wie in der Liste
    const tasks = visibleRoots(state).map((entry) => entry.task).filter((t) => showDone || !isDone(t));
    const average = tasks.length
      ? Math.round(tasks.reduce((sum, t) => sum + progressPercent(t, state.tasks), 0) / tasks.length)
      : 0;
    summary.textContent = tasks.length ? `${tasks.length} Aufgaben · Ø ${percentText(average)} Fortschritt` : '';
    preserveFocus(scroller, () => scroller.replaceChildren(content(state, tasks, today)));
  }

  function content(state, tasks, today) {
    if (state.loadError) return h('p', { class: 'empty muted' }, state.loadError);
    if (!state.loaded) return h('p', { class: 'empty muted' }, 'Lädt …');
    if (!state.tasks.some(isRoot)) {
      return h('div', { class: 'empty' },
        h('p', {}, 'Noch keine Aufgaben.'),
        h('p', { class: 'muted' }, 'Leg sie unter „Alle Aufgaben“ an.'));
    }
    if (!tasks.length && isFiltered(state)) {
      return h('div', { class: 'empty' },
        h('p', {}, 'Keine passenden Aufgaben.'),
        h('button', {
          type: 'button',
          class: 'btn',
          onclick: () => {
            actions.clearFilter();
            actions.setSearch('');
          },
        }, 'Filter und Suche zurücksetzen'));
    }

    const todayDay = dayNumber(today);
    const range = timeRange(tasks, state.tasks, todayDay);
    const scale = {
      x: (day) => `${((day - range.start) / range.days) * 100}%`,
      width: (from, to) => `${((to - from) / range.days) * 100}%`,
    };
    const ticks = axisTicks(range);
    // Mindestbreite pro Tag; reicht der Platz nicht, scrollt der Zeitstrahl seitlich.
    const minDayWidth = range.days > MAX_DAYS_WITH_WEEKS ? 2.5 : 5;

    return h('div', { class: 'gantt', style: { '--timeline-min': `${range.days * minDayWidth}px` } },
      h('div', { class: 'gantt__lines', 'aria-hidden': 'true' },
        ticks.filter((t) => t.line).map((t) => h('span', { class: `gantt__line gantt__line--${t.line}`, style: { left: scale.x(t.day) } })),
        h('span', { class: 'gantt__line gantt__line--today', style: { left: scale.x(todayDay + 0.5) } })),
      h('div', { class: 'gantt__head', 'aria-hidden': 'true' },
        h('div', { class: 'gantt__corner' }),
        h('div', { class: 'gantt__axis' },
          ticks.map((t) => h('span', { class: `gantt__tick gantt__tick--${t.row}`, style: { left: scale.x(t.day) } }, t.label)),
          h('span', { class: 'gantt__today', style: { left: scale.x(todayDay + 0.5) } }, 'Heute'))),
      state.areas.map((area) => {
        const own = tasks.filter((t) => t.area_id === area.id).sort((a, b) => compareOverview(a, b, today, state.tasks));
        // Mit Auswahl oder Suche nur Bereiche zeigen, in denen etwas passt.
        if (!own.length && isFiltered(state)) return null;
        return group(area, own, state, today, scale);
      }));
  }

  function group(area, tasks, state, today, scale) {
    return h('section', { class: 'gantt__group', 'aria-label': area.name },
      h('div', { class: 'gantt__group-head' },
        h('h3', { class: 'gantt__group-title section-title' }, tasks.length ? `${area.name} · ${tasks.length}` : area.name),
        h('div', {})),
      tasks.length
        ? tasks.map((task) => row(task, state, today, scale))
        : h('div', { class: 'gantt__row gantt__row--empty' }, h('p', { class: 'gantt__empty' }, 'Keine Aufgaben'), h('div', {})));
  }

  function row(task, state, today, scale) {
    const percent = progressPercent(task, state.tasks);
    const milestones = milestonesOf(task, state.tasks);
    const overdue = isOverdue(task, today);
    const upcoming = isUpcoming(task, today);
    const startsText = upcoming ? formatStart(task.start_date, today) : null;
    const start = startDay(task);
    const end = task.due_date ? dayNumber(task.due_date) + 1 : null;
    const dueText = task.due_date ? formatDue(task.due_date, today) : null;
    const periodText = task.start_date && dueText ? `${formatDue(task.start_date, today)} – ${dueText}` : `fällig ${dueText}`;
    const select = () => actions.select(task.id);

    return h('div', {
      class: 'gantt__row',
      'data-status': task.status,
      'aria-current': state.selectedId === task.id ? 'true' : null,
      onclick: select,
    },
      h('button', {
        type: 'button',
        class: 'gantt__label',
        'data-focus': `ov-${task.id}`,
        onclick: (e) => {
          e.stopPropagation();
          select();
        },
      },
        priorityIcon(task.priority, { inactive: upcoming }),
        h('span', { class: 'gantt__title', title: task.title }, task.title),
        h('span', { class: 'gantt__percent' }, percentText(percent)),
        h('span', { class: 'sr-only' },
          `, Priorität ${priorityLabel(task.priority)}${startsText ? ` (zählt ${startsText})` : ''}, `,
          startsText ? `beginnt ${startsText}, ` : '',
          dueText ? `${overdue ? 'überfällig, ' : ''}fällig ${dueText}` : 'ohne Enddatum',
          milestones.length ? `, ${milestones.length === 1 ? '1 Meilenstein' : `${milestones.length} Meilensteine`}` : '')),
      h('div', { class: 'gantt__track', 'aria-hidden': 'true' },
        end === null
          ? nodate(startsText, scale.x(start), scale.x(dayNumber(today) + 1))
          : [
              h('span', {
                class: overdue ? 'gantt__bar gantt__bar--overdue' : 'gantt__bar',
                style: { left: scale.x(start), width: scale.width(start, end) },
                title: `${task.title}: ${percentText(percent)} · ${periodText}`,
              }, h('span', { class: 'gantt__fill', style: { width: `${percent}%` } })),
              h('span', { class: overdue ? 'gantt__due gantt__due--overdue' : 'gantt__due', style: { left: scale.x(end) } }, dueText),
            ],
        milestones.map((milestone) => milestoneDot(milestone, today, scale))));
  }

  /** Meilenstein: Punkt am Enddatum der Teilaufgabe; ein Klick öffnet sie. */
  function milestoneDot(task, today, scale) {
    const kind = isDone(task) ? 'done' : isOverdue(task, today) ? 'overdue' : 'open';
    const note = { done: ' · erledigt', overdue: ' · überfällig', open: '' }[kind];
    return h('span', {
      class: `gantt__milestone gantt__milestone--${kind}`,
      style: { left: scale.x(dayNumber(task.due_date) + 0.5) },
      title: `Meilenstein: ${task.title} · ${formatDue(task.due_date, today)}${note}`,
      onclick: (event) => {
        event.stopPropagation();
        actions.select(task.id);
      },
    });
  }

  /**
   * Ohne Enddatum kein Balken, nur eine Angabe: offen ab heute (rechts der Heute-Linie)
   * oder, wenn der Zeitraum erst beginnt, ab dem Anfangsdatum.
   */
  function nodate(startsText, startX, afterTodayX) {
    if (!startsText) return h('span', { class: 'gantt__nodate', style: { left: afterTodayX } }, 'ohne Enddatum');
    return h('span', { class: 'gantt__nodate', style: { left: startX } }, `${startsText} · ohne Enddatum`);
  }

  /** Liegt „Heute“ außerhalb des sichtbaren Bereichs, so scrollen, dass es im ersten Drittel steht. */
  function scrollToToday() {
    const todayLine = scroller.querySelector('.gantt__line--today');
    const corner = scroller.querySelector('.gantt__corner');
    if (!todayLine || !corner) return;
    // offsetLeft zählt ab Beginn des Zeitstrahls, die linke Spalte deckt ihre Breite ab.
    const visibleWidth = scroller.clientWidth - corner.offsetWidth;
    const position = todayLine.offsetLeft - scroller.scrollLeft;
    if (position >= 0 && position <= visibleWidth - 40) return;
    scroller.scrollLeft = todayLine.offsetLeft - visibleWidth / 3;
  }

  return { render, scrollToToday, focusSearch: () => search.focus() };
}
