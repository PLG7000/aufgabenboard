// Einzige Stelle, die mit dem Backend spricht (Google Apps Script).
//
// Jede Anfrage ist ein POST mit { code, action, id, data }. Der Inhaltstyp text/plain
// macht daraus eine „einfache“ Anfrage ohne CORS-Vorabfrage, die Apps Script nicht
// beantworten könnte. Fehler stehen im Inhalt: { ok: false, status, error }.

import { API_URL } from './config.js';
import { readPref, removePref, writePref } from './prefs.js';

const TIMEOUT_MS = 45_000;
const CODE_PREF = 'code';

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
  forget() {
    code = '';
    removePref(CODE_PREF);
  },
};

/** ID für neue Objekte: UUID4 ohne Bindestriche. */
export const newId = () => crypto.randomUUID().replaceAll('-', '');

async function send(action, extra) {
  let response;
  try {
    response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ code, action, ...extra }),
      credentials: 'omit',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ApiError('Keine Verbindung zum Backend.', 0);
  }
  const result = await response.json().catch(() => null);
  if (!result || typeof result.ok !== 'boolean') {
    throw new ApiError('Unerwartete Antwort vom Backend. Adresse und Freigabe der Web-App prüfen.', 0);
  }
  if (!result.ok) throw new ApiError(result.error ?? `Fehler ${result.status}`, result.status);
  return result.data;
}

// Nacheinander senden: Sonst können sich Antworten überholen und einen alten Stand zeigen.
let queue = Promise.resolve();

function request(action, extra = {}) {
  const result = queue.then(() => send(action, extra));
  queue = result.catch(() => {});
  return result;
}

// Teilaufgaben sind Aufgaben mit parent_id. Ändernde Aufrufe liefern alle betroffenen
// Aufgaben (die bearbeitete zuerst), weil sich übergeordnete Status mitändern.
export const api = {
  loadAll: () => request('loadAll'), // { tasks, categories, areas, trash }
  createTask: (data) => request('createTask', { data }),
  updateTask: (id, patch) => request('updateTask', { id, data: patch }),
  deleteTask: (id) => request('deleteTask', { id }), // samt Teilaufgaben in den Papierkorb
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
