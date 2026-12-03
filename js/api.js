// Einzige Stelle, die mit dem Backend spricht (Google Apps Script).
//
// Jede Anfrage ist ein POST mit { code, action, id, data }. Der Inhaltstyp text/plain
// macht daraus eine „einfache“ Anfrage ohne CORS-Vorabfrage, die Apps Script nicht
// beantworten könnte. Fehler stehen im Inhalt: { ok: false, status, error }.

import { API_URL } from './config.js';
import { readPref, removePref, writePref } from './prefs.js';

const TIMEOUT_MS = 45_000;
const CODE_PREF = 'code';
const CACHE_PREF = 'cache'; // Datenstand, geschrieben von store.js

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }

  /** Verbindung oder Server: Ein zweiter Versuch kann gelingen. */
  get temporary() {
    return [0, 500, 503].includes(this.status);
  }
}

// ── Zugangscode ──────────────────────────────────────────────────────────────
// Er wird pro Gerät gespeichert, aber erst nachdem das Backend ihn angenommen hat.
let code = readPref(CODE_PREF, '');

export const session = {
  isConfigured: () => Boolean(API_URL),
  hasCode: () => Boolean(code),
  use(value) {
    code = value;
  },
  remember() {
    writePref(CODE_PREF, code);
  },
  /** Abmelden oder Code abgelehnt: auch den gespeicherten Datenstand (store.js) entfernen. */
  forget() {
    code = '';
    removePref(CODE_PREF);
    removePref(CACHE_PREF);
  },
};

/** ID für neue Objekte: UUID4 ohne Bindestriche. */
export const newId = () => crypto.randomUUID().replaceAll('-', '');

// ── Messung ──────────────────────────────────────────────────────────────────
// Jede Anfrage hinterlässt einen Eintrag (Zeiten in ms); die Messanzeige (?messung) liest sie.
//   wait:   Wartezeit in der Warteschlange, bis die vorige Anfrage beantwortet war
//   total:  vom Absenden bis zur gelesenen Antwort (Netz, Google, Backend)
//   server: Abschnitte im Backend laut Feld ms der Antwort (fehlt bei altem Code.gs)
const TIMINGS_MAX = 200;
export const timings = [];
const timingListeners = new Set();

export function onTiming(listener) {
  timingListeners.add(listener);
  return () => timingListeners.delete(listener);
}

function record(entry) {
  timings.push(entry);
  if (timings.length > TIMINGS_MAX) timings.shift();
  for (const listener of timingListeners) listener(entry);
}

async function send(action, extra, queuedAt) {
  const startedAt = performance.now();
  const entry = { action, at: new Date(), wait: startedAt - queuedAt, total: null, end: null, server: null, ok: false, status: null };
  try {
    const result = await exchange(action, extra);
    entry.server = result.ms ?? null;
    entry.ok = result.ok;
    entry.status = result.ok ? 200 : result.status;
    if (!result.ok) throw new ApiError(result.error ?? `Fehler ${result.status}`, result.status);
    return result.data;
  } catch (error) {
    if (error instanceof ApiError) entry.status ??= error.status;
    throw error;
  } finally {
    entry.end = performance.now();
    entry.total = entry.end - startedAt;
    record(entry);
  }
}

async function exchange(action, extra) {
  let response;
  const body = JSON.stringify({ code, action, ...extra });
  try {
    response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body,
      credentials: 'omit',
      // Gespeichert wird im Hintergrund: Die Anfrage soll auch ankommen, wenn die Seite
      // gleich danach geschlossen wird (iPhone). Browser erlauben das nur bis 64 KB.
      keepalive: body.length < 60_000,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ApiError('Keine Verbindung zum Backend.', 0);
  }
  const result = await response.json().catch(() => null);
  if (!result || typeof result.ok !== 'boolean') {
    throw new ApiError('Unerwartete Antwort vom Backend. Adresse und Freigabe der Web-App prüfen.', 0);
  }
  return result;
}

// Nacheinander senden: Sonst können sich Antworten überholen und einen alten Stand zeigen.
let queue = Promise.resolve();

function request(action, extra = {}) {
  const queuedAt = performance.now();
  const result = queue.then(() => send(action, extra, queuedAt));
  queue = result.catch(() => {});
  return result;
}

// Teilaufgaben sind Aufgaben mit parent_id. Ändernde Aufrufe liefern alle betroffenen
// Aufgaben (die bearbeitete zuerst), weil sich übergeordnete Status mitändern.
export const api = {
  ping: () => request('ping'), // nur Codeprüfung, für die Messung der Grundlast
  loadAll: () => request('loadAll'), // { tasks, categories, areas, trash }
  createTask: (data) => request('createTask', { data }),
  updateTask: (id, patch) => request('updateTask', { id, data: patch }),
  // Samt Teilaufgaben in den Papierkorb; Antwort { tasks, trash } erspart das Nachladen des Papierkorbs.
  deleteTask: (id) => request('deleteTask', { id, data: { with_trash: true } }),
  listTrash: () => request('listTrash'),
  restoreTask: (id) => request('restoreTask', { id }),

  createCategory: (data) => request('createCategory', { data }),
  updateCategory: (id, patch) => request('updateCategory', { id, data: patch }),
  deleteCategory: (id) => request('deleteCategory', { id }),

  createArea: (data) => request('createArea', { data }),
  updateArea: (id, patch) => request('updateArea', { id, data: patch }),
  deleteArea: (id) => request('deleteArea', { id }),
  reorderAreas: (ids) => request('reorderAreas', { data: { ids } }), // ohne Auffang-Bereich
};
