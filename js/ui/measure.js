// Messanzeige, nur mit ?messung in der Adresse (main.js lädt sie dann nach).
// Zerlegt jede Anfrage in ihre Abschnitte, misst Serien (Grundlast, Laden) und
// kopiert alle Einträge als Tabelle (TSV) in die Zwischenablage.
//
// Spalten (ms):
//   Warten  in der Warteschlange von api.js, bis die vorige Anfrage beantwortet war
//   Gesamt  vom Absenden bis zur gelesenen Antwort
//   Netz    Gesamt − Server: Übertragung, Weiterleitung über Google, Start des Skripts
//   Code    Anfrage lesen und Zugangscode prüfen
//   Sperre  Warten auf den LockService
//   Lesen   alle Blätter lesen (das erste enthält das Öffnen der Tabelle)
//   Regel   die Aktion selbst
//   Schr.   geänderte Blätter schreiben und SpreadsheetApp.flush()

import { api, onTiming, timings } from '../api.js';
import { h } from '../dom.js';
import { getState, subscribe } from '../store.js';

const VISIBLE_ROWS = 12;
const SERIES_LENGTH = 5;

const round = (ms) => (ms == null ? '' : String(Math.round(ms)));

function median(values) {
  const sorted = values.filter((v) => v != null).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const sumOf = (values) => (values.some((v) => v != null) ? values.reduce((sum, v) => sum + (v ?? 0), 0) : null);

/** Abschnitte eines Eintrags; ohne Feld ms (alter Code.gs) bleibt alles außer Gesamt leer. */
function split(entry) {
  const s = entry.server;
  if (!s) return { net: null, code: null, lock: null, read: null, rule: null, write: null, server: null };
  return {
    net: entry.total - s.total,
    code: s.code ?? null,
    lock: s.lock ?? null,
    read: sumOf(Object.keys(s).filter((k) => k.startsWith('read:')).map((k) => s[k])),
    rule: s.action ?? null,
    write: sumOf([s.write, s.flush]),
    server: s.total,
  };
}

function toTsv() {
  const serverKeys = [...new Set(timings.flatMap((t) => Object.keys(t.server ?? {})))];
  const nav = performance.getEntriesByType('navigation')[0];
  const lines = [
    `# Gerät: ${navigator.userAgent}`,
    `# Fensterbreite: ${innerWidth} px; Oberfläche bereit: ${round(nav?.domContentLoadedEventEnd)} ms; erste Daten sichtbar: ${round(firstData)} ms${fromCache ? ' (Gerätespeicher)' : ''}; aktueller Stand: ${round(fresh)} ms`,
    ['zeit', 'aktion', 'status', 'warten', 'gesamt', 'netz', ...serverKeys.map((k) => `server_${k}`)].join('\t'),
    ...timings.map((t) => [
      t.at.toLocaleTimeString('de-DE'), t.action, t.status, round(t.wait), round(t.total), round(split(t).net),
      ...serverKeys.map((k) => round(t.server?.[k])),
    ].join('\t')),
  ];
  return lines.join('\n');
}

// Zeitpunkte in ms seit Seitenaufruf. main.js zeichnet vor diesem Abonnenten, die Werte
// liegen deshalb nach dem Zeichnen.
//   firstData: erste Daten sichtbar; kommen sie aus dem Gerätespeicher, zeichnet main.js sie
//              schon beim Start (vor DOMContentLoaded), dann gilt dieser Zeitpunkt.
//   fresh:     aktueller Stand vom Backend übernommen
let firstData = null;
let fresh = null;
const fromCache = getState().loaded;

export function createMeasure() {
  const root = h('section', { class: 'measure', 'aria-label': 'Messung' });
  const body = h('div', { class: 'measure__body' });
  const buttons = [];
  let notice = null; // Hinweis nach dem Kopieren
  let fallback = null; // Text zum Markieren, wenn die Zwischenablage gesperrt ist
  const button = (label, onclick) => {
    const el = h('button', { type: 'button', onclick }, label);
    buttons.push(el);
    return el;
  };

  async function series(run) {
    buttons.forEach((b) => { b.disabled = true; });
    for (let i = 0; i < SERIES_LENGTH; i++) {
      try {
        await run();
      } catch {
        // Der Fehler steht schon als Eintrag in der Tabelle.
      }
    }
    buttons.forEach((b) => { b.disabled = false; });
  }

  async function copy() {
    const text = toTsv();
    try {
      await navigator.clipboard.writeText(text);
      notice = `${timings.length} Einträge kopiert.`;
    } catch {
      notice = null;
      fallback = text;
    }
    render();
  }

  root.append(
    h('div', { class: 'measure__head' },
      h('span', { class: 'measure__title' }, 'Messung'),
      button(`Grundlast ×${SERIES_LENGTH}`, () => series(api.ping)),
      button(`Laden ×${SERIES_LENGTH}`, () => series(api.loadAll)),
      button('Kopieren', copy),
      button('Leeren', () => { timings.length = 0; notice = null; fallback = null; render(); }),
      h('button', { type: 'button', 'aria-label': 'Ein-/ausklappen', onclick: () => root.classList.toggle('measure--collapsed') }, '–'),
    ),
    body,
  );

  function summaryRows() {
    // Ohne Map.groupBy: das gibt es in Safari erst ab Version 17.4.
    const byAction = new Map();
    for (const t of timings) if (t.ok) byAction.set(t.action, [...(byAction.get(t.action) ?? []), t]);
    return [...byAction].map(([action, list]) => {
      const parts = list.map(split);
      return h('tr', {},
        h('td', {}, action),
        h('td', {}, String(list.length)),
        h('td', {}, round(median(list.map((t) => t.total)))),
        h('td', {}, round(median(parts.map((p) => p.net)))),
        h('td', {}, round(median(parts.map((p) => p.server)))),
        h('td', {}, round(median(parts.map((p) => p.read)))),
        h('td', {}, round(median(parts.map((p) => p.write)))),
      );
    });
  }

  function entryRows() {
    return timings.slice(-VISIBLE_ROWS).reverse().map((t) => {
      const p = split(t);
      return h('tr', { class: t.ok ? null : 'is-error' },
        h('td', {}, t.action),
        h('td', {}, round(t.wait)),
        h('td', {}, round(t.total)),
        h('td', {}, round(p.net)),
        h('td', {}, round(p.code)),
        h('td', {}, round(p.lock)),
        h('td', {}, round(p.read)),
        h('td', {}, round(p.rule)),
        h('td', {}, round(p.write)),
        h('td', {}, String(t.status ?? '')),
      );
    });
  }

  const head = (...labels) => h('thead', {}, h('tr', {}, labels.map((label) => h('th', {}, label))));

  function render() {
    const nav = performance.getEntriesByType('navigation')[0];
    // replaceChildren schriebe null als Text aus, deshalb leere Teile herausfiltern.
    body.replaceChildren(...[
      h('p', { class: 'measure__note' },
        `Ab Seitenaufruf: Oberfläche ${round(nav?.domContentLoadedEventEnd)} ms · erste Daten ${firstData == null ? '–' : `${round(firstData)} ms`}${fromCache ? ' (Gerätespeicher)' : ''} · aktueller Stand ${fresh == null ? '–' : `${round(fresh)} ms`}`),
      notice ? h('p', { class: 'measure__note' }, notice) : null,
      fallback ? h('textarea', { readonly: true, value: fallback, onfocus: (e) => e.target.select() }) : null,
      h('table', {},
        head('Median', 'n', 'Gesamt', 'Netz', 'Server', 'Lesen', 'Schr.'),
        h('tbody', {}, summaryRows()),
      ),
      h('table', {},
        head('Aktion', 'Warten', 'Gesamt', 'Netz', 'Code', 'Sperre', 'Lesen', 'Regel', 'Schr.', 'Status'),
        h('tbody', {}, entryRows()),
      ),
    ].filter(Boolean));
  }

  const startSync = getState().syncedAt;
  if (fromCache) firstData = performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd ?? null;
  const stop = subscribe((state) => {
    if (state.loaded && firstData == null) firstData = performance.now();
    if (state.syncedAt !== startSync) {
      fresh = performance.now();
      stop();
    }
    render();
  });
  onTiming(render);
  render();
  document.body.append(root);
}
