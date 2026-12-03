// App-Zustand und Aktionen.
// Die Oberfläche liest nur den Zustand und ruft Aktionen auf; nur dieses Modul
// spricht (über api.js) mit dem Speicher.

import { api, newId, session } from './api.js';
import { descendantsOf, hasChildren } from './model.js';

const state = {
  tasks: [],
  trash: [], // Einträge { task, subtask_count, parent_title }, 7 Tage wiederherstellbar
  categories: [],
  areas: [], // Reihenfolge vom Backend, „Sonstiges“ (is_fallback) zuletzt
  view: 'list', // 'list' | 'overview' | 'trash'
  filter: { areaId: null, categoryId: null }, // Auswahl in der Seitenleiste, gilt für Liste und Übersicht
  search: '',
  selectedId: null,
  loaded: false,
  loadError: null,
  // 'ok' | 'required' (Zugangscode fehlt oder ist falsch)
  auth: session.isConfigured() && session.hasCode() ? 'ok' : 'required',
  authError: null,
  pending: 0, // laufende Speichervorgänge
  loading: false,
  syncedAt: null, // Zeitpunkt des letzten vollständigen Ladens
};

// Zählt Änderungen: Ein Ladevorgang, der sich damit überschneidet, wird verworfen.
let revision = 0;
// IDs noch nicht bestätigter Neuanlagen. Wird dieselbe Eingabe erneut abgeschickt,
// bekommt sie dieselbe ID, und das Backend legt nichts doppelt an.
const unconfirmed = new Map();

const listeners = new Set();
let notify = (message) => console.warn(message);

// Rückgängig: Abhaken, Bearbeiten und Löschen merken sich, wie sie sich umkehren lassen.
const UNDO_LIMIT = 20;
const undoStack = [];
const FIELD_NAMES = {
  title: 'Titel',
  description: 'Beschreibung',
  start_date: 'Anfang',
  due_date: 'Enddatum',
  priority: 'Priorität',
  status: 'Status',
  area_id: 'Bereich',
  category_ids: 'Kategorien',
};

function remember(label, run) {
  const entry = { label, run };
  undoStack.push(entry);
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  return entry;
}

export const getState = () => state;

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Meldungen (Fehler, Hinweise, „Rückgängig“) an die Oberfläche weiterreichen: handler(text, optionen). */
export function onNotify(handler) {
  notify = handler;
}

function emit() {
  for (const listener of listeners) listener(state);
}

/** Zugangscode wurde abgelehnt: vergessen und neu abfragen. Die Oberfläche bleibt stehen. */
function requireCode(message) {
  session.forget();
  state.auth = 'required';
  state.authError = message;
  emit();
}

function report(error, retry) {
  if (error.status === 401) {
    requireCode(error.message);
    return;
  }
  notify(error.message, retry && error.temporary ? { actionLabel: 'Erneut versuchen', onAction: retry, duration: 10_000 } : undefined);
}

// Führt eine Speicher-Aktion aus. Fehler werden gemeldet, das Ergebnis ist dann null.
// retry: nach Verbindungsfehlern „Erneut versuchen“ anbieten.
async function attempt(fn, { retry = false } = {}) {
  revision++;
  state.pending++;
  emit();
  try {
    return await fn();
  } catch (error) {
    report(error, retry ? () => attempt(fn, { retry }) : null);
    return null;
  } finally {
    revision++;
    state.pending--;
    emit();
  }
}

/** Neu anlegen mit einer ID aus der App (siehe unconfirmed). */
async function createOnce(kind, data, create) {
  const key = `${kind}:${JSON.stringify(data)}`;
  const id = unconfirmed.get(key) ?? newId();
  unconfirmed.set(key, id);
  const result = await create({ ...data, id });
  unconfirmed.delete(key);
  return result;
}

/** Übernimmt die vom Backend gelieferten Aufgaben; gibt die erste (die bearbeitete) zurück. */
function putTasks(list) {
  const updates = new Map(list.map((t) => [t.id, t]));
  const known = new Set(state.tasks.map((t) => t.id));
  state.tasks = [...state.tasks.map((t) => updates.get(t.id) ?? t), ...list.filter((t) => !known.has(t.id))];
  emit();
  return list[0] ?? null;
}

const findTask = (id) => state.tasks.find((t) => t.id === id);

export const actions = {
  /** Alles neu laden. Gibt true zurück, wenn der Stand übernommen wurde. */
  async load() {
    if (state.loading || !session.isConfigured() || !session.hasCode()) return false;
    state.loading = true;
    emit();
    const before = revision;
    try {
      const data = await api.loadAll();
      session.remember();
      state.auth = 'ok';
      state.authError = null;
      // Wurde währenddessen etwas gespeichert, ist die Antwort womöglich veraltet.
      if (state.loaded && (revision !== before || state.pending)) return false;
      const { tasks, categories, areas, trash } = data;
      Object.assign(state, { tasks, categories, areas, trash, loaded: true, loadError: null, syncedAt: new Date() });
      if (!tasks.some((t) => t.id === state.selectedId)) state.selectedId = null;
      return true;
    } catch (error) {
      if (error.status === 401) requireCode(error.message);
      else if (state.loaded) report(error);
      else state.loadError = error.message;
      return false;
    } finally {
      state.loading = false;
      emit();
    }
  },

  /** Zugangscode ausprobieren; gespeichert wird er erst nach erfolgreichem Laden. */
  async login(code) {
    session.use(code);
    state.authError = null;
    state.loadError = null;
    state.auth = 'checking';
    emit();
    await actions.load();
    if (state.auth === 'checking') {
      // Kein 401, aber auch nicht geladen: Verbindung oder Einrichtung.
      state.auth = 'required';
      state.authError = state.loadError ?? 'Anmeldung nicht möglich.';
      session.forget();
      emit();
    }
  },

  select(id) {
    if (state.selectedId === id) return;
    state.selectedId = id;
    emit();
  },

  setView(view) {
    if (state.view === view) return;
    state.view = view;
    emit();
    // Papierkorb frisch holen: Abgelaufenes ist dann schon endgültig gelöscht.
    if (view === 'trash' && state.loaded) actions.refreshTrash();
  },

  // ── Aufgaben ──
  // Ohne „Erneut versuchen“: Die Eingabe bleibt im Feld stehen und kann erneut abgeschickt werden.
  createTask: (data) => attempt(async () => putTasks(await createOnce('task', data, api.createTask))),

  /** Ändert Felder einer Aufgabe; die alten Werte kommen in den Rückgängig-Verlauf. */
  updateTask: (id, patch) =>
    attempt(async () => {
      const before = findTask(id);
      const result = putTasks(await api.updateTask(id, patch));
      if (before) {
        const previous = Object.fromEntries(Object.keys(patch).map((key) => [key, before[key]]));
        const fields = Object.keys(patch).map((key) => FIELD_NAMES[key] ?? key).join(', ');
        remember(`${fields} von „${before.title}“`, async () => putTasks(await api.updateTask(id, previous)));
      }
      return result;
    }, { retry: true }),

  /** Verschiebt die Aufgabe samt Teilaufgaben in den Papierkorb – mit „Rückgängig“ in der Meldung. */
  deleteTask: (id) =>
    attempt(async () => {
      const task = findTask(id);
      const removed = new Set([id, ...(task ? descendantsOf(task, state.tasks) : []).map((t) => t.id)]);
      const changed = await api.deleteTask(id);
      state.tasks = state.tasks.filter((t) => !removed.has(t.id));
      if (removed.has(state.selectedId)) state.selectedId = null;
      putTasks(changed);
      const title = task?.title ?? 'Aufgabe';
      const entry = remember(`Löschen von „${title}“`, () => actions.restoreTask(id));
      notify(`„${title}“ gelöscht`, { actionLabel: 'Rückgängig', onAction: () => actions.undo(entry), duration: 8000 });
      await actions.refreshTrash();
      return true;
    }),

  /** Klick auf den Kreis einer Aufgabe. Mit Teilaufgaben ist er gesperrt. */
  async toggleTask(id) {
    const task = findTask(id);
    if (!task) return null;
    if (hasChildren(task, state.tasks)) {
      notify(
        task.status === 'done'
          ? 'Öffne eine Teilaufgabe, um die Aufgabe wieder zu öffnen.'
          : 'Erst alle Teilaufgaben abhaken – der Status ergibt sich aus ihnen.',
      );
      return null;
    }
    const done = task.status !== 'done';
    const result = await actions.updateTask(id, { status: done ? 'done' : 'open' });
    if (result) {
      const entry = undoStack.at(-1);
      notify(done ? `„${task.title}“ erledigt` : `„${task.title}“ wieder offen`, {
        actionLabel: 'Rückgängig',
        onAction: () => actions.undo(entry),
      });
    }
    return result;
  },

  /** Macht die letzte Aktion rückgängig (⌘Z) oder eine bestimmte („Rückgängig“ in einer Meldung). */
  async undo(entry = undoStack.at(-1)) {
    if (!entry) {
      notify('Nichts mehr rückgängig zu machen.');
      return null;
    }
    const index = undoStack.indexOf(entry);
    if (index === -1) return null; // schon rückgängig gemacht
    undoStack.splice(index, 1);
    const result = await attempt(entry.run);
    if (result) notify(`Rückgängig gemacht: ${entry.label}`);
    return result;
  },

  // ── Auswahl in der Seitenleiste und Suche ──
  /** Bereich oder Kategorie an- bzw. abwählen; je einer von beiden lässt sich kombinieren. */
  toggleFilter(kind, id) {
    const key = kind === 'area' ? 'areaId' : 'categoryId';
    state.filter = { ...state.filter, [key]: state.filter[key] === id ? null : id };
    emit();
  },

  clearFilter() {
    if (!state.filter.areaId && !state.filter.categoryId) return;
    state.filter = { areaId: null, categoryId: null };
    emit();
  },

  setSearch(text) {
    if (state.search === text) return;
    state.search = text;
    emit();
  },

  addSubtask: (parentId, title) => actions.createTask({ title, parent_id: parentId }),

  // ── Papierkorb ──
  restoreTask: (id) =>
    attempt(async () => {
      const tasks = await api.restoreTask(id);
      state.trash = state.trash.filter((entry) => entry.task.id !== id);
      return putTasks(tasks);
    }, { retry: true }),

  async refreshTrash() {
    try {
      state.trash = await api.listTrash();
      emit();
      return true;
    } catch (error) {
      report(error);
      return null;
    }
  },

  // ── Kategorien ──
  createCategory: (data) =>
    attempt(async () => {
      const category = await createOnce('category', data, api.createCategory);
      state.categories = [...state.categories.filter((c) => c.id !== category.id), category];
      emit();
      return category;
    }),

  updateCategory: (id, patch) =>
    attempt(async () => {
      const category = await api.updateCategory(id, patch);
      state.categories = state.categories.map((c) => (c.id === id ? category : c));
      emit();
      return category;
    }),

  deleteCategory: (id) =>
    attempt(async () => {
      await api.deleteCategory(id);
      state.categories = state.categories.filter((c) => c.id !== id);
      if (state.filter.categoryId === id) state.filter = { ...state.filter, categoryId: null };
      state.tasks = state.tasks.map((t) =>
        t.category_ids.includes(id) ? { ...t, category_ids: t.category_ids.filter((c) => c !== id) } : t,
      );
      emit();
      return true;
    }),

  // ── Bereiche ──
  createArea: (data) =>
    attempt(async () => {
      const area = await createOnce('area', data, api.createArea);
      // Neue Bereiche stehen vor dem Auffang-Bereich, wie im Backend.
      const fallbackIndex = state.areas.findIndex((a) => a.is_fallback);
      if (!state.areas.some((a) => a.id === area.id)) state.areas = state.areas.toSpliced(fallbackIndex === -1 ? state.areas.length : fallbackIndex, 0, area);
      emit();
      return area;
    }),

  updateArea: (id, patch) =>
    attempt(async () => {
      const area = await api.updateArea(id, patch);
      state.areas = state.areas.map((a) => (a.id === id ? area : a));
      emit();
      return area;
    }),

  /** Aufgaben des gelöschten Bereichs wandern (wie im Backend) in den Auffang-Bereich. */
  deleteArea: (id) =>
    attempt(async () => {
      await api.deleteArea(id);
      if (state.filter.areaId === id) state.filter = { ...state.filter, areaId: null };
      const fallback = state.areas.find((a) => a.is_fallback);
      state.areas = state.areas.filter((a) => a.id !== id);
      state.tasks = state.tasks.map((t) => (t.area_id === id ? { ...t, area_id: fallback.id } : t));
      emit();
      return true;
    }),

  /** Neue Reihenfolge der Bereiche (ohne Auffang-Bereich, der bleibt am Ende). Sofort sichtbar. */
  reorderAreas: (ids) =>
    attempt(async () => {
      const previous = state.areas;
      const byId = new Map(previous.map((a) => [a.id, a]));
      state.areas = [...ids.map((id) => byId.get(id)), ...previous.filter((a) => a.is_fallback)];
      emit();
      try {
        state.areas = await api.reorderAreas(ids);
      } catch (error) {
        state.areas = previous;
        emit();
        throw error;
      }
      emit();
      return true;
    }),
};
