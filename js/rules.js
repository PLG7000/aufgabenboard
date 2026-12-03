// Regeln des Backends (Code.gs), im Browser nachgebildet: Änderungen sind damit sofort
// sichtbar, ohne auf die Antwort zu warten. Maßgeblich bleibt Code.gs. Seine Antwort
// ersetzt das Ergebnis dieser Funktionen, und es prüft die Eingaben.
//
// Jede Funktion bekommt einen Datenstand { tasks, categories, areas, trash } und gibt
// einen neuen zurück, ohne den alten zu verändern. Sie ist wiederholbar: Ein zweites
// Anwenden ändert nichts mehr. Der Store wendet noch unbestätigte Änderungen deshalb
// bedenkenlos erneut auf einen frisch geladenen Stand an.
//
// Nicht nachgebildet: Fehlerprüfungen. Die Markierung „reopened“ liefert das Backend nicht;
// sie wird erschlossen (siehe wasReopened). Abweichungen korrigiert die Antwort des Backends.
//
// Keine Importe: Die Tests laden diese Datei auch außerhalb des Browsers.

export const FALLBACK_AREA_ID = 'other';

const pad = (n) => String(n).padStart(2, '0');

/** Lokale Zeit ohne Zeitzone, auf Sekunden genau, wie timestamp_() im Backend. */
export function timestamp(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

// ── Arbeitskopie der Aufgaben ────────────────────────────────────────────────
// Geänderte Aufgaben werden ersetzt, nie verändert; die Reihenfolge bleibt erhalten.
function draft(tasks) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const order = tasks.map((t) => t.id);
  return {
    /**
     * Wiedereröffnet (reopened = '1' im Backend)? „In Arbeit“, obwohl alle Teilaufgaben offen
     * sind, entsteht nach deriveStatus nur so. Beurteilt wird der Stand vor der Änderung.
     */
    wasReopened(id) {
      const task = tasks.find((t) => t.id === id);
      const children = tasks.filter((t) => t.parent_id === id);
      return task?.status === 'in_progress' && children.length > 0 && children.every((c) => c.status === 'open');
    },
    get: (id) => (id ? byId.get(id) : undefined),
    set(id, changes) {
      byId.set(id, { ...byId.get(id), ...changes });
    },
    add(task) {
      if (!byId.has(task.id)) order.push(task.id);
      byId.set(task.id, task);
    },
    remove(ids) {
      for (const id of ids) byId.delete(id);
    },
    children: (id) => [...byId.values()].filter((t) => t.parent_id === id),
    descendants(id) {
      const found = [];
      const queue = [id];
      while (queue.length) {
        const parent = queue.shift();
        for (const t of byId.values()) {
          if (t.parent_id === parent && t.id !== id && !found.includes(t.id)) {
            found.push(t.id);
            queue.push(t.id);
          }
        }
      }
      return found;
    },
    list: () => order.filter((id) => byId.has(id)).map((id) => byId.get(id)),
  };
}

// ── Status (wie deriveStatus_, syncStatus_, syncAncestors_) ────────────────────
function deriveStatus(statuses, reopened) {
  if (statuses.every((s) => s === 'done')) return 'done';
  if (reopened || statuses.some((s) => s !== 'open')) return 'in_progress';
  return 'open';
}

/** Mit Teilaufgaben abgeleitet, ohne gilt der gewünschte oder bisherige Status. */
function syncStatus(d, id, now, requested, reopened = false) {
  const task = d.get(id);
  if (!task) return;
  const statuses = d.children(id).map((c) => c.status);
  const status = statuses.length ? deriveStatus(statuses, reopened || d.wasReopened(id)) : (requested ?? task.status);
  const completed_at = status === 'done' ? (task.completed_at ?? now) : null;
  if (status !== task.status || completed_at !== task.completed_at) d.set(id, { status, completed_at });
}

/** Alle übergeordneten Aufgaben von unten nach oben; reopenedId: wie reopened = '1' im Backend. */
function syncAncestors(d, id, now, reopenedId = null) {
  const seen = new Set();
  let parentId = d.get(id)?.parent_id;
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    syncStatus(d, parentId, now, undefined, parentId === reopenedId);
    parentId = d.get(parentId)?.parent_id;
  }
}

/** Kategorien in der Reihenfolge der Kategorienliste, ohne Doppelte und Unbekannte. */
const orderedCategories = (data, ids) => data.categories.map((c) => c.id).filter((id) => ids.includes(id));

// ── Aufgaben ─────────────────────────────────────────────────────────────────
/** input: { id, title, parent_id?, area_id?, category_ids? } wie an api.createTask. */
export function createTask(data, input, now = timestamp()) {
  if (data.tasks.some((t) => t.id === input.id)) return data;
  const d = draft(data.tasks);
  const parent = d.get(input.parent_id);
  if (input.parent_id && !parent) return data; // Hauptaufgabe weg: das Backend meldet den Fehler
  const siblings = parent ? d.children(parent.id) : [];
  // Erste Teilaufgabe unter einer erledigten Aufgabe: Diese ist danach „in Arbeit“.
  const reopens = parent?.status === 'done' && siblings.length === 0;
  d.add({
    id: input.id,
    title: input.title.trim(),
    description: '',
    start_date: null,
    due_date: null,
    priority: 'medium',
    status: 'open',
    area_id: parent ? parent.area_id : (input.area_id ?? FALLBACK_AREA_ID),
    category_ids: orderedCategories(data, input.category_ids ?? []),
    parent_id: parent ? parent.id : null,
    position: parent ? siblings.reduce((max, t) => Math.max(max, t.position), -1) + 1 : 0,
    created_at: now,
    updated_at: now,
    completed_at: null,
    deleted_at: null,
  });
  if (parent) d.set(parent.id, { updated_at: now });
  syncAncestors(d, input.id, now, reopens ? parent.id : null);
  return { ...data, tasks: d.list() };
}

/** patch wie an api.updateTask; null leert die beiden Daten. */
export function updateTask(data, id, patch, now = timestamp()) {
  const d = draft(data.tasks);
  const task = d.get(id);
  if (!task) return data;
  const changes = { updated_at: now };
  if (patch.title != null) changes.title = patch.title.trim();
  if (patch.description != null) changes.description = patch.description;
  if (patch.priority != null) changes.priority = patch.priority;
  for (const key of ['start_date', 'due_date']) if (key in patch) changes[key] = patch[key] || null;
  if (patch.category_ids != null) changes.category_ids = orderedCategories(data, patch.category_ids);
  // Der ganze Zweig wandert mit; Teilaufgaben wechseln den Bereich nie allein.
  if (patch.area_id != null && patch.area_id !== task.area_id && !task.parent_id) {
    changes.area_id = patch.area_id;
    for (const each of d.descendants(id)) d.set(each, { area_id: patch.area_id });
  }
  d.set(id, changes);
  syncStatus(d, id, now, patch.status ?? undefined);
  syncAncestors(d, id, now);
  return { ...data, tasks: d.list() };
}

/** Samt Teilaufgaben in den Papierkorb; der Eintrag erscheint dort sofort. */
export function deleteTask(data, id, now = timestamp()) {
  const d = draft(data.tasks);
  const task = d.get(id);
  if (!task) return data;
  const removed = [id, ...d.descendants(id)];
  const parent = d.get(task.parent_id);
  d.remove(removed);
  if (parent) {
    syncStatus(d, parent.id, now);
    syncAncestors(d, parent.id, now);
  }
  const entry = { task: { ...task, deleted_at: now }, subtask_count: removed.length - 1, parent_title: parent?.title ?? null };
  return { ...data, tasks: d.list(), trash: [entry, ...data.trash.filter((e) => e.task.id !== id)] };
}

/**
 * Holt den Eintrag zurück. Seine Teilaufgaben kennt die App nicht (der Papierkorb zeigt
 * nur ihre Anzahl); sie erscheinen mit der Antwort des Backends.
 */
export function restoreTask(data, id, now = timestamp()) {
  const entry = data.trash.find((e) => e.task.id === id);
  if (!entry) return data;
  const d = draft(data.tasks);
  // Liegt die Hauptaufgabe selbst im Papierkorb: als eigenständige Aufgabe zurück.
  const detach = Boolean(entry.task.parent_id && !d.get(entry.task.parent_id));
  d.add({ ...entry.task, deleted_at: null, updated_at: now, ...(detach ? { parent_id: null, position: 0 } : {}) });
  syncAncestors(d, id, now);
  return { ...data, tasks: d.list(), trash: data.trash.filter((e) => e !== entry) };
}

// ── Kategorien ───────────────────────────────────────────────────────────────
export function createCategory(data, input) {
  if (data.categories.some((c) => c.id === input.id)) return data;
  return { ...data, categories: [...data.categories, { id: input.id, name: input.name.trim(), color: input.color }] };
}

export function updateCategory(data, id, patch) {
  const changes = {};
  if (patch.name != null) changes.name = patch.name.trim();
  if (patch.color != null) changes.color = patch.color;
  return { ...data, categories: data.categories.map((c) => (c.id === id ? { ...c, ...changes } : c)) };
}

/** Die Kategorie verschwindet auch bei allen Aufgaben, im Papierkorb eingeschlossen. */
export function deleteCategory(data, id) {
  const strip = (t) => (t.category_ids.includes(id) ? { ...t, category_ids: t.category_ids.filter((c) => c !== id) } : t);
  return {
    ...data,
    categories: data.categories.filter((c) => c.id !== id),
    tasks: data.tasks.map(strip),
    trash: data.trash.map((e) => ({ ...e, task: strip(e.task) })),
  };
}

// ── Bereiche ─────────────────────────────────────────────────────────────────
/** Neue Bereiche stehen vor dem Auffang-Bereich. */
export function createArea(data, input) {
  if (data.areas.some((a) => a.id === input.id)) return data;
  const area = { id: input.id, name: input.name.trim(), is_fallback: false };
  const fallback = data.areas.findIndex((a) => a.is_fallback);
  return { ...data, areas: data.areas.toSpliced(fallback === -1 ? data.areas.length : fallback, 0, area) };
}

export function updateArea(data, id, patch) {
  if (patch.name == null) return data;
  return { ...data, areas: data.areas.map((a) => (a.id === id ? { ...a, name: patch.name.trim() } : a)) };
}

/** Aufgaben des Bereichs (auch im Papierkorb) wandern in den Auffang-Bereich. */
export function deleteArea(data, id, now = timestamp()) {
  const area = data.areas.find((a) => a.id === id);
  if (!area || area.is_fallback) return data;
  const move = (t) => (t.area_id === id ? { ...t, area_id: FALLBACK_AREA_ID, updated_at: now } : t);
  return {
    ...data,
    areas: data.areas.filter((a) => a.id !== id),
    tasks: data.tasks.map(move),
    trash: data.trash.map((e) => ({ ...e, task: move(e.task) })),
  };
}

/** ids: alle Bereiche außer dem Auffang-Bereich, in neuer Reihenfolge. */
export function reorderAreas(data, ids) {
  const byId = new Map(data.areas.map((a) => [a.id, a]));
  if (ids.some((id) => !byId.has(id))) return data;
  return { ...data, areas: [...ids.map((id) => byId.get(id)), ...data.areas.filter((a) => a.is_fallback)] };
}

// ── Antworten des Backends übernehmen ────────────────────────────────────────
/** Ersetzt Aufgaben gleicher ID und hängt neue an. */
export function putTasks(data, list) {
  const updates = new Map(list.map((t) => [t.id, t]));
  const known = new Set(data.tasks.map((t) => t.id));
  return { ...data, tasks: [...data.tasks.map((t) => updates.get(t.id) ?? t), ...list.filter((t) => !known.has(t.id))] };
}
