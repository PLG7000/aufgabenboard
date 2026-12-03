// App-Zustand und Aktionen.
// Die Oberfläche liest nur den Zustand und ruft Aktionen auf; nur dieses Modul
// spricht (über api.js) mit dem Speicher.
//
// Änderungen erscheinen sofort: Jede Aktion wendet die Regel aus rules.js auf die Anzeige
// an und sendet im Hintergrund. Angezeigt wird immer
//
//     bestätigter Stand  +  alle gesendeten, noch unbeantworteten Änderungen
//
// Antwortet das Backend, wird die Änderung Teil des bestätigten Stands, ergänzt um seine
// Antwort (sie ist maßgeblich). Scheitert sie, fällt sie aus der Anzeige heraus; andere,
// noch laufende Änderungen bleiben sichtbar. Beispiel: Drei Aufgaben schnell abhaken zeigt
// alle drei sofort als erledigt; schlägt die zweite fehl, ist nur sie wieder offen.
//
// Der bestätigte Stand liegt zusätzlich im Gerätespeicher und wird beim Start sofort
// gezeigt, bis der aktuelle Stand geladen ist.

import { api, newId, session } from './api.js';
import { hasChildren } from './model.js';
import { readPref, removePref, writePref } from './prefs.js';
import * as rules from './rules.js';

const CACHE_PREF = 'cache';
const CACHE_VERSION = 1;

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
  pending: 0, // gesendete, noch unbeantwortete Änderungen
  loading: false,
  syncedAt: null, // Zeitpunkt des letzten vollständigen Ladens
};

// Zuletzt geladener Stand samt allen vom Backend bestätigten Änderungen.
let confirmed = { tasks: [], categories: [], areas: [], trash: [] };
// Gesendete, noch unbeantwortete Änderungen in Sendereihenfolge: [{ apply }]
const inFlight = [];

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

/** Anzeige neu berechnen: bestätigter Stand plus laufende Änderungen. */
function show() {
  let data = confirmed;
  for (const change of inFlight) {
    try {
      data = change.apply(data);
    } catch (error) {
      console.error(error); // Eine fehlerhafte Vorhersage darf die Anzeige nicht blockieren.
    }
  }
  Object.assign(state, data);
  if (state.selectedId && !state.tasks.some((t) => t.id === state.selectedId)) state.selectedId = null;
  emit();
}

// ── Gerätespeicher ───────────────────────────────────────────────────────────
// Nur der bestätigte Stand, nie unbestätigte Änderungen. Abmelden löscht ihn (api.js).
function saveCache() {
  if (!state.loaded || !session.hasCode()) return;
  writePref(CACHE_PREF, JSON.stringify({ version: CACHE_VERSION, syncedAt: state.syncedAt, ...confirmed }));
}

function restoreCache() {
  try {
    const cache = JSON.parse(readPref(CACHE_PREF, 'null'));
    if (cache?.version !== CACHE_VERSION) return;
    const { tasks, categories, areas, trash } = cache;
    confirmed = { tasks, categories, areas, trash };
    state.loaded = true;
    state.syncedAt = cache.syncedAt ? new Date(cache.syncedAt) : null;
    Object.assign(state, confirmed);
  } catch {
    removePref(CACHE_PREF); // unlesbar: verwerfen, der Start lädt ohnehin neu
  }
}

if (state.auth === 'ok') restoreCache();

// ── Fehler ───────────────────────────────────────────────────────────────────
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

/**
 * Eine Änderung: apply(daten) zeigt sie sofort, send() sendet sie, merge(daten, antwort)
 * übernimmt die Antwort. Gibt ein Promise auf true (gespeichert) oder false zurück;
 * die Aktionen warten nicht darauf.
 */
function change({ apply, send, merge = (data) => data }) {
  const entry = { apply };
  inFlight.push(entry);
  state.pending++;
  show();
  return (async () => {
    try {
      const response = await send();
      // apply auch auf den bestätigten Stand: Die Antwort enthält nur die betroffenen Aufgaben.
      confirmed = merge(apply(confirmed), response);
      saveCache();
      return true;
    } catch (error) {
      // Erneut versuchen sendet dieselbe Änderung; Neuanlagen behalten ihre ID (nichts doppelt).
      report(error, () => change({ apply, send, merge }));
      return false;
    } finally {
      inFlight.splice(inFlight.indexOf(entry), 1);
      state.pending--;
      show();
    }
  })();
}

const findTask = (id) => state.tasks.find((t) => t.id === id);

/** Gleicher Name ohne Beachtung der Großschreibung (wie ensureUniqueName_ im Backend). */
function nameTaken(list, name, exceptId) {
  const fold = (value) => value.trim().toUpperCase().toLowerCase();
  return list.some((item) => item.id !== exceptId && fold(item.name) === fold(name));
}

/** Ändert eine Aufgabe, ohne den Rückgängig-Verlauf zu berühren. */
function sendUpdate(id, patch) {
  const now = rules.timestamp();
  change({
    apply: (data) => rules.updateTask(data, id, patch, now),
    send: () => api.updateTask(id, patch),
    merge: rules.putTasks,
  });
  return findTask(id) ?? null;
}

export const actions = {
  /** Alles neu laden. Gibt true zurück, wenn der Stand übernommen wurde. */
  async load() {
    if (state.loading || !session.isConfigured() || !session.hasCode()) return false;
    state.loading = true;
    emit();
    try {
      const { tasks, categories, areas, trash } = await api.loadAll();
      session.remember();
      state.auth = 'ok';
      state.authError = null;
      // Änderungen, die nach dem Laden gesendet wurden, fehlen im Stand: show() wendet sie erneut an.
      confirmed = { tasks, categories, areas, trash };
      Object.assign(state, { loaded: true, loadError: null, syncedAt: new Date() });
      saveCache();
      return true;
    } catch (error) {
      if (error.status === 401) requireCode(error.message);
      else if (state.loaded) report(error);
      else state.loadError = error.message;
      return false;
    } finally {
      state.loading = false;
      show();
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
  // Alle Aktionen kehren sofort zurück; das Ergebnis ist der angezeigte neue Stand.

  /** Gibt die neue Aufgabe zurück. Scheitert das Speichern, verschwindet sie mit Meldung wieder. */
  createTask(data) {
    const input = { ...data, id: newId() };
    const now = rules.timestamp();
    change({
      apply: (d) => rules.createTask(d, input, now),
      send: () => api.createTask(input),
      merge: rules.putTasks,
    });
    return findTask(input.id) ?? null;
  },

  /** Ändert Felder einer Aufgabe; die alten Werte kommen in den Rückgängig-Verlauf. */
  updateTask(id, patch) {
    const before = findTask(id);
    if (!before) return null;
    const result = sendUpdate(id, patch);
    const previous = Object.fromEntries(Object.keys(patch).map((key) => [key, before[key]]));
    const fields = Object.keys(patch).map((key) => FIELD_NAMES[key] ?? key).join(', ');
    remember(`${fields} von „${before.title}“`, () => sendUpdate(id, previous));
    return result;
  },

  /** Verschiebt die Aufgabe samt Teilaufgaben in den Papierkorb – mit „Rückgängig“ in der Meldung. */
  deleteTask(id) {
    const task = findTask(id);
    if (!task) return false;
    const now = rules.timestamp();
    change({
      apply: (d) => rules.deleteTask(d, id, now),
      send: () => api.deleteTask(id),
      // Ein Backend vor Version „with_trash“ antwortet nur mit der Liste der Aufgaben.
      merge: (d, res) => (Array.isArray(res) ? rules.putTasks(d, res) : { ...rules.putTasks(d, res.tasks), trash: res.trash }),
    });
    const entry = remember(`Löschen von „${task.title}“`, () => actions.restoreTask(id));
    notify(`„${task.title}“ gelöscht`, { actionLabel: 'Rückgängig', onAction: () => actions.undo(entry), duration: 8000 });
    return true;
  },

  /** Klick auf den Kreis einer Aufgabe. Mit Teilaufgaben ist er gesperrt. */
  toggleTask(id) {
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
    const result = actions.updateTask(id, { status: done ? 'done' : 'open' });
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
  undo(entry = undoStack.at(-1)) {
    if (!entry) {
      notify('Nichts mehr rückgängig zu machen.');
      return null;
    }
    const index = undoStack.indexOf(entry);
    if (index === -1) return null; // schon rückgängig gemacht
    undoStack.splice(index, 1);
    const result = entry.run();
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
  /** Die Aufgabe ist sofort zurück, ihre Teilaufgaben folgen mit der Antwort. */
  restoreTask(id) {
    if (!state.trash.some((entry) => entry.task.id === id)) return false;
    const now = rules.timestamp();
    change({
      apply: (d) => rules.restoreTask(d, id, now),
      send: () => api.restoreTask(id),
      merge: rules.putTasks,
    });
    return true;
  },

  async refreshTrash() {
    try {
      const trash = await api.listTrash();
      confirmed = { ...confirmed, trash };
      saveCache();
      show();
      return true;
    } catch (error) {
      report(error);
      return null;
    }
  },

  // ── Kategorien ──
  // Doppelte Namen schon hier abfangen: Das Formular bleibt dann offen, statt dass der
  // Eintrag Sekunden später mit der Fehlermeldung des Backends wieder verschwindet.
  createCategory(data) {
    if (nameTaken(state.categories, data.name)) {
      notify(`Die Kategorie „${data.name.trim()}“ gibt es schon.`);
      return null;
    }
    const input = { ...data, id: newId() };
    change({
      apply: (d) => rules.createCategory(d, input),
      send: () => api.createCategory(input),
      merge: (d, category) => ({ ...d, categories: d.categories.map((c) => (c.id === category.id ? category : c)) }),
    });
    return state.categories.find((c) => c.id === input.id) ?? null;
  },

  updateCategory(id, patch) {
    if (patch.name != null && nameTaken(state.categories, patch.name, id)) {
      notify(`Die Kategorie „${patch.name.trim()}“ gibt es schon.`);
      return null;
    }
    change({
      apply: (d) => rules.updateCategory(d, id, patch),
      send: () => api.updateCategory(id, patch),
      merge: (d, category) => ({ ...d, categories: d.categories.map((c) => (c.id === id ? category : c)) }),
    });
    return state.categories.find((c) => c.id === id) ?? null;
  },

  deleteCategory(id) {
    if (state.filter.categoryId === id) state.filter = { ...state.filter, categoryId: null };
    change({ apply: (d) => rules.deleteCategory(d, id), send: () => api.deleteCategory(id) });
    return true;
  },

  // ── Bereiche ──
  createArea(data) {
    if (nameTaken(state.areas, data.name)) {
      notify(`Den Bereich „${data.name.trim()}“ gibt es schon.`);
      return null;
    }
    const input = { ...data, id: newId() };
    change({
      apply: (d) => rules.createArea(d, input),
      send: () => api.createArea(input),
      merge: (d, area) => ({ ...d, areas: d.areas.map((a) => (a.id === area.id ? area : a)) }),
    });
    return state.areas.find((a) => a.id === input.id) ?? null;
  },

  updateArea(id, patch) {
    if (patch.name != null && nameTaken(state.areas, patch.name, id)) {
      notify(`Den Bereich „${patch.name.trim()}“ gibt es schon.`);
      return null;
    }
    change({
      apply: (d) => rules.updateArea(d, id, patch),
      send: () => api.updateArea(id, patch),
      merge: (d, area) => ({ ...d, areas: d.areas.map((a) => (a.id === id ? area : a)) }),
    });
    return state.areas.find((a) => a.id === id) ?? null;
  },

  /** Aufgaben des gelöschten Bereichs wandern (wie im Backend) in den Auffang-Bereich. */
  deleteArea(id) {
    if (state.filter.areaId === id) state.filter = { ...state.filter, areaId: null };
    const now = rules.timestamp();
    change({ apply: (d) => rules.deleteArea(d, id, now), send: () => api.deleteArea(id) });
    return true;
  },

  /** Neue Reihenfolge der Bereiche (ohne Auffang-Bereich, der bleibt am Ende). */
  reorderAreas(ids) {
    change({
      apply: (d) => rules.reorderAreas(d, ids),
      send: () => api.reorderAreas(ids),
      merge: (d, areas) => ({ ...d, areas }),
    });
    return true;
  },
};
