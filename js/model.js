// Fachliche Konstanten und reine Hilfsfunktionen (ohne DOM, ohne Speicher).
// Die Status-Regeln selbst setzt das Backend durch; hier geht es um Anzeige.

export const PRIORITIES = [
  { key: 'low', label: 'Niedrig', level: 1 },
  { key: 'medium', label: 'Mittel', level: 2 },
  { key: 'high', label: 'Hoch', level: 3 },
];

export const STATUSES = [
  { key: 'open', label: 'Offen' },
  { key: 'in_progress', label: 'In Arbeit' },
  { key: 'done', label: 'Erledigt' },
];

export const CATEGORY_COLORS = [
  { key: 'blue', label: 'Blau' },
  { key: 'teal', label: 'Türkis' },
  { key: 'green', label: 'Grün' },
  { key: 'ochre', label: 'Ocker' },
  { key: 'orange', label: 'Orange' },
  { key: 'red', label: 'Rot' },
  { key: 'pink', label: 'Pink' },
  { key: 'violet', label: 'Violett' },
];

const byKey = (list) => Object.fromEntries(list.map((item) => [item.key, item]));
const PRIORITY = byKey(PRIORITIES);
const STATUS = byKey(STATUSES);

export const priorityLabel = (key) => PRIORITY[key].label;
export const priorityLevel = (key) => PRIORITY[key].level;
export const statusLabel = (key) => STATUS[key].label;

export const isDone = (task) => task.status === 'done';

// ── Teilaufgaben (Aufgaben mit parent_id, beliebig tief) ──────────────────────
// Verzeichnisse je Aufgabenliste zwischenspeichern: Der Store ersetzt die Liste bei
// jeder Änderung, damit sind sie automatisch aktuell.
const indexCache = new WeakMap();

function index(tasks) {
  let cached = indexCache.get(tasks);
  if (!cached) {
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const children = new Map();
    for (const task of tasks) {
      if (!task.parent_id) continue;
      if (!children.has(task.parent_id)) children.set(task.parent_id, []);
      children.get(task.parent_id).push(task);
    }
    for (const list of children.values()) list.sort((a, b) => a.position - b.position);
    cached = { byId, children };
    indexCache.set(tasks, cached);
  }
  return cached;
}

export const isRoot = (task) => !task.parent_id;
export const childrenOf = (task, tasks) => index(tasks).children.get(task.id) ?? [];
export const hasChildren = (task, tasks) => childrenOf(task, tasks).length > 0;

/** Alle Teilaufgaben darunter, auf jeder Ebene. */
export function descendantsOf(task, tasks) {
  const result = [];
  const visit = (parent) => {
    for (const child of childrenOf(parent, tasks)) {
      result.push(child);
      visit(child);
    }
  };
  visit(task);
  return result;
}

/** Übergeordnete Aufgaben, von der obersten Hauptaufgabe bis zur direkten. */
export function ancestorsOf(task, tasks) {
  const { byId } = index(tasks);
  const path = [];
  let parent = byId.get(task.parent_id);
  while (parent && !path.includes(parent)) {
    path.unshift(parent);
    parent = byId.get(parent.parent_id);
  }
  return path;
}

/** Fortschritt: erledigte Teilaufgaben der untersten Ebene. */
export function progress(task, tasks) {
  const leaves = descendantsOf(task, tasks).filter((t) => !hasChildren(t, tasks));
  return { done: leaves.filter(isDone).length, total: leaves.length };
}

/** Fortschritt in Prozent: Anteil erledigter Teilaufgaben, ohne Teilaufgaben 0 oder 100. */
export function progressPercent(task, tasks) {
  const { done, total } = progress(task, tasks);
  if (total) return Math.round((done / total) * 100);
  return isDone(task) ? 100 : 0;
}

/** Heutiges Datum als YYYY-MM-DD in lokaler Zeit. */
export function todayISO(now = new Date()) {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/** Überfällig: Enddatum liegt vor heute und die Aufgabe ist nicht erledigt. */
export function isOverdue(task, today = todayISO()) {
  return Boolean(task.due_date) && !isDone(task) && task.due_date < today;
}

/** Bearbeitungszeitraum hat noch nicht begonnen – die Priorität zählt noch nicht. */
export function isUpcoming(task, today = todayISO()) {
  return Boolean(task.start_date) && !isDone(task) && task.start_date > today;
}

// ── Sortierung (Standardreihenfolge der Liste) ────────────────────────────────
const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };

/** Früheres Datum zuerst, ohne Datum ans Ende. */
function compareDate(a, b) {
  if (a === b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return a < b ? -1 : 1;
}

const compareDue = (a, b) => compareDate(a.due_date, b.due_date);

const comparePriority = (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];

// Vor dem Anfangsdatum zählt die Priorität noch nicht: Rang hinter „niedrig“.
const activeRank = (task, today) => (isUpcoming(task, today) ? 3 : PRIORITY_RANK[task.priority]);

/** Offene Aufgaben: früheste Fälligkeit zuerst, dann (aktive) Priorität. */
export function compareOpen(a, b, today = todayISO()) {
  return compareDue(a, b) || activeRank(a, today) - activeRank(b, today) || a.created_at.localeCompare(b.created_at);
}

/**
 * Übersicht: aktive Aufgaben vor noch nicht begonnenen. Aktive nach Priorität, dann
 * geringstem Fortschritt, dann Fälligkeit; noch nicht begonnene nach Anfangsdatum.
 */
export function compareOverview(a, b, today, tasks) {
  const upcomingA = isUpcoming(a, today);
  const upcomingB = isUpcoming(b, today);
  if (upcomingA !== upcomingB) return upcomingA ? 1 : -1;
  if (upcomingA) return a.start_date.localeCompare(b.start_date) || comparePriority(a, b) || compareDue(a, b);
  return comparePriority(a, b) || progressPercent(a, tasks) - progressPercent(b, tasks) || compareDue(a, b);
}

// Wählbare Sortierungen der Liste; „Enddatum“ ist die Standardreihenfolge.
export const SORTS = [
  { key: 'due', label: 'Enddatum' },
  { key: 'start', label: 'Anfang' },
  { key: 'priority', label: 'Priorität' },
  { key: 'category', label: 'Kategorie' },
  { key: 'created', label: 'Neueste zuerst' },
];

/**
 * Vergleichsfunktion für offene Aufgaben; bei Gleichstand gilt die Standardreihenfolge.
 * tasks: alle Aufgaben in Reihenfolge des Anlegens (für „Neueste zuerst“ bei gleicher Sekunde).
 */
export function sorter(key, today, categories, tasks) {
  const standard = (a, b) => compareOpen(a, b, today);
  switch (key) {
    case 'start':
      return (a, b) => compareDate(a.start_date, b.start_date) || standard(a, b);
    case 'priority':
      return (a, b) => activeRank(a, today) - activeRank(b, today) || standard(a, b);
    case 'category': {
      // Nach der ersten Kategorie in Reihenfolge der Seitenleiste, ohne Kategorie ans Ende.
      const rank = new Map(categories.map((c, i) => [c.id, i]));
      const first = (t) => Math.min(categories.length, ...t.category_ids.map((id) => rank.get(id) ?? categories.length));
      return (a, b) => first(a) - first(b) || standard(a, b);
    }
    case 'created': {
      const order = new Map(tasks.map((t, i) => [t.id, i]));
      return (a, b) => b.created_at.localeCompare(a.created_at) || order.get(b.id) - order.get(a.id);
    }
    default:
      return standard;
  }
}

/** Erledigte Aufgaben: zuletzt erledigte zuerst. */
export function compareDone(a, b) {
  return (b.completed_at ?? '').localeCompare(a.completed_at ?? '');
}

// ── Filter und Suche ──────────────────────────────────────────────────────────
// Groß-/Kleinschreibung und Akzente zählen nicht: „uebung“ findet nicht „Übung“, „ubung“ schon.
const fold = (text) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

export const isFiltered = (state) => Boolean(state.filter.areaId || state.filter.categoryId || state.search.trim());

/**
 * Hauptaufgaben passend zur Auswahl in der Seitenleiste (Bereich, Kategorie) und zur Suche.
 * Kategorie und Suchbegriff dürfen auch auf eine Teilaufgabe zutreffen; diese stehen
 * dann in `via`, damit die Zeile zeigen kann, warum die Aufgabe auftaucht.
 */
export function visibleRoots(state) {
  const { areaId, categoryId } = state.filter;
  const query = fold(state.search.trim());
  const tests = [
    categoryId ? (t) => t.category_ids.includes(categoryId) : null,
    query ? (t) => fold(`${t.title}\n${t.description}`).includes(query) : null,
  ].filter(Boolean);

  const result = [];
  for (const root of state.tasks.filter(isRoot)) {
    if (areaId && root.area_id !== areaId) continue;
    const below = tests.length ? descendantsOf(root, state.tasks) : [];
    const via = new Set();
    const matches = tests.every((test) => {
      if (test(root)) return true;
      const hits = below.filter(test);
      hits.forEach((t) => via.add(t));
      return hits.length > 0;
    });
    if (matches) result.push({ task: root, via: [...via] });
  }
  return result;
}

// ── Datumsanzeige ─────────────────────────────────────────────────────────────
const SHORT = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short' });
const LONG = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short', year: 'numeric' });

function parts(iso) {
  return iso.split('-').map(Number);
}

const DAY_MS = 86_400_000;

/** Tage seit 1970 für ein Datum YYYY-MM-DD – zum Rechnen mit ganzen Tagen. */
export function dayNumber(iso) {
  const [y, m, d] = parts(iso);
  return Date.UTC(y, m - 1, d) / DAY_MS;
}

/** Umkehrung von dayNumber als Date-Objekt (nur mit getUTC…-Methoden auslesen). */
export const dateFromDayNumber = (n) => new Date(n * DAY_MS);

/** Enddatum relativ zu heute: „Heute“, „Morgen“, „Gestern“, sonst „3. Okt.“. */
export function formatDue(iso, today = todayISO()) {
  const diff = dayNumber(iso) - dayNumber(today);
  if (diff === 0) return 'Heute';
  if (diff === 1) return 'Morgen';
  if (diff === -1) return 'Gestern';
  const [y, m, d] = parts(iso);
  const date = new Date(y, m - 1, d);
  return (y === parts(today)[0] ? SHORT : LONG).format(date);
}

/** Anfangsdatum als „ab morgen“ bzw. „ab 12. Okt.“. */
export function formatStart(iso, today = todayISO()) {
  const label = formatDue(iso, today);
  return `ab ${['Heute', 'Morgen', 'Gestern'].includes(label) ? label.toLowerCase() : label}`;
}

// ── Papierkorb ────────────────────────────────────────────────────────────────
export const TRASH_DAYS = 7; // wie TRASH_RETENTION_DAYS im Backend

const TIME = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });

/** Löschzeitpunkt als „heute, 14:32“, „gestern, 18:10“ oder „1. Okt., 09:15“. */
export function formatDeletedAt(isoDateTime, now = new Date()) {
  const deleted = new Date(isoDateTime);
  const day = formatDue(todayISO(deleted), todayISO(now));
  return `${['Heute', 'Gestern'].includes(day) ? day.toLowerCase() : day}, ${TIME.format(deleted)}`;
}

/** Restzeit bis zum endgültigen Löschen: „noch 6 Tage“, „noch 23 Std.“, „noch 12 Min.“. */
export function trashRemaining(isoDateTime, now = new Date()) {
  const left = new Date(isoDateTime).getTime() + TRASH_DAYS * DAY_MS - now.getTime();
  if (left >= DAY_MS) {
    const days = Math.floor(left / DAY_MS);
    return `noch ${days} ${days === 1 ? 'Tag' : 'Tage'}`;
  }
  if (left >= 3_600_000) return `noch ${Math.floor(left / 3_600_000)} Std.`;
  return `noch ${Math.max(1, Math.ceil(left / 60_000))} Min.`;
}

/** Zeitstempel aus dem Backend als „3. Okt. 2026“. */
export function formatDate(isoDateTime) {
  return LONG.format(new Date(isoDateTime));
}
