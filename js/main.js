// Einstieg: verbindet Store und Oberfläche, steuert Ansichten, Anmeldung, Layout und Tastatur.

import { session } from './api.js';
import { icon, isEditable } from './dom.js';
import { ancestorsOf } from './model.js';
import { readPref, writePref } from './prefs.js';
import { actions, getState, onNotify, subscribe } from './store.js';
import { createDetailPanel } from './ui/detailPanel.js';
import { createGate } from './ui/gate.js';
import { createOverview } from './ui/overview.js';
import { createSidebar } from './ui/sidebar.js';
import { createTaskList } from './ui/taskList.js';
import { createTrash } from './ui/trash.js';
import { toast } from './ui/toast.js';
import { createTopbar } from './ui/topbar.js';

const els = {
  topbar: document.getElementById('topbar'),
  menuButton: document.getElementById('menu-button'),
  sidebarToggle: document.getElementById('sidebar-toggle'),
  sidebar: document.getElementById('sidebar'),
  main: document.getElementById('main'),
  listView: document.getElementById('list-view'),
  overviewView: document.getElementById('overview-view'),
  trashView: document.getElementById('trash-view'),
  panel: document.getElementById('panel'),
  backdrop: document.getElementById('backdrop'),
  app: document.getElementById('app'),
  gate: document.getElementById('gate'),
};

const REFRESH_AFTER_MS = 30_000; // beim Zurückkehren neu laden, wenn der Stand älter ist

// Muss zu den Breakpoints in style.css passen.
const panelIsOverlay = matchMedia('(max-width: 1079px)');
const sidebarIsDrawer = matchMedia('(max-width: 759px)');

// Ansicht steckt in der Adresse, damit Neuladen und Zurück-Taste funktionieren.
const VIEW_HASHES = { overview: '#uebersicht', trash: '#papierkorb' };
const VIEW_TITLES = { list: 'list-title', overview: 'overview-title', trash: 'trash-title' };
const viewFromLocation = () => Object.keys(VIEW_HASHES).find((view) => VIEW_HASHES[view] === location.hash) ?? 'list';

// Eingeklappte Seitenleiste wird im Browser gemerkt (reine Anzeige-Einstellung).
const readCollapsed = () => readPref('sidebar-collapsed', '0') === '1';

function setSidebarCollapsed(collapsed) {
  document.body.classList.toggle('sidebar-collapsed', collapsed);
  writePref('sidebar-collapsed', collapsed ? '1' : '0');
  applyLayout();
}

const isSidebarCollapsed = () => document.body.classList.contains('sidebar-collapsed') && !sidebarIsDrawer.matches;

onNotify((message, options) => toast(message, options));

const sidebar = createSidebar(els.sidebar, { onNavigate: () => setDrawer(false) });
const list = createTaskList(els.listView);
const overview = createOverview(els.overviewView);
const trash = createTrash(els.trashView);
const panel = createDetailPanel(els.panel, {
  onClose: closePanel,
  onDeleted: () => list.focusQuickAdd(),
});
const topbar = createTopbar(els.topbar);
const gate = createGate(els.gate);

let previousSelectedId = null;
let previousView = null;

function render(state) {
  sidebar.render(state);
  els.listView.hidden = state.view !== 'list';
  els.overviewView.hidden = state.view !== 'overview';
  els.trashView.hidden = state.view !== 'trash';
  els.main.setAttribute('aria-labelledby', VIEW_TITLES[state.view]);
  if (state.view === 'list') list.render(state);
  else if (state.view === 'overview') overview.render(state);
  else trash.render(state);
  panel.render(state);
  topbar.render(state);
  gate.render(state);
  applyLayout(state);

  if (state.view !== previousView) {
    syncLocation(state.view);
    if (state.view === 'overview') overview.scrollToToday();
  }
  // Öffnet sich das Panel als Overlay, wandert der Fokus hinein.
  if (state.selectedId && state.selectedId !== previousSelectedId && panelIsOverlay.matches) panel.focus();
  previousSelectedId = state.selectedId;
  previousView = state.view;
}

function syncLocation(view) {
  if (viewFromLocation() === view) return;
  // Ohne Ansicht-Hash zurück zur reinen Adresse; Parameter wie ?messung bleiben erhalten.
  history.pushState(null, '', VIEW_HASHES[view] ?? location.pathname + location.search);
}

function applyLayout(state = getState()) {
  const panelOpen = state.selectedId != null;
  const drawerOpen = sidebarIsDrawer.matches && document.body.classList.contains('sidebar-open');
  const panelOverlayOpen = panelOpen && panelIsOverlay.matches;

  const collapsed = isSidebarCollapsed();

  document.body.classList.toggle('panel-open', panelOpen);
  // Was hinter einem Overlay liegt oder eingeklappt ist, ist für Tastatur und Screenreader gesperrt.
  els.main.inert = panelOverlayOpen || drawerOpen;
  els.sidebar.inert = panelOverlayOpen || collapsed;
  // Ohne gültigen Zugangscode ist die App dahinter gesperrt.
  const locked = state.auth !== 'ok';
  els.app.inert = locked;
  els.topbar.inert = panelOverlayOpen || locked;
  els.sidebarToggle.inert = panelOverlayOpen;
  els.panel.inert = drawerOpen;
  els.menuButton.setAttribute('aria-expanded', String(drawerOpen));
  els.sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
  els.sidebarToggle.setAttribute('aria-label', collapsed ? 'Seitenleiste ausklappen' : 'Seitenleiste einklappen');
}

function closePanel() {
  const id = getState().selectedId;
  if (!id) return;
  // Aktives Eingabefeld verlassen, damit dessen Änderung noch gespeichert wird.
  if (els.panel.contains(document.activeElement)) document.activeElement.blur();
  // Fokus zurück auf die Zeile in der sichtbaren Ansicht – bei Teilaufgaben die der Hauptaufgabe.
  const { tasks } = getState();
  const task = tasks.find((t) => t.id === id);
  const rowId = (task && ancestorsOf(task, tasks)[0]?.id) ?? id;
  actions.select(null);
  const inList = getState().view === 'list';
  const view = inList ? els.listView : els.overviewView;
  const row = view.querySelector(`[data-focus="${inList ? 'task' : 'ov'}-${CSS.escape(rowId)}"]`);
  if (row) row.focus();
  else if (inList) list.focusQuickAdd();
}

function setDrawer(open) {
  const wasOpen = document.body.classList.contains('sidebar-open');
  document.body.classList.toggle('sidebar-open', open);
  applyLayout();
  if (open) els.sidebar.querySelector('button')?.focus();
  else if (wasOpen) els.menuButton.focus();
}

// ── Ereignisse ──
els.menuButton.append(icon('menu'));
els.menuButton.addEventListener('click', () => setDrawer(!document.body.classList.contains('sidebar-open')));
els.sidebarToggle.append(icon('sidebar'));
els.sidebarToggle.addEventListener('click', () => setSidebarCollapsed(!isSidebarCollapsed()));

els.backdrop.addEventListener('click', () => {
  if (document.body.classList.contains('sidebar-open') && sidebarIsDrawer.matches) setDrawer(false);
  else closePanel();
});

panelIsOverlay.addEventListener('change', () => applyLayout());
sidebarIsDrawer.addEventListener('change', () => {
  if (!sidebarIsDrawer.matches) document.body.classList.remove('sidebar-open');
  applyLayout();
});

window.addEventListener('popstate', () => actions.setView(viewFromLocation()));

document.addEventListener('keydown', (event) => {
  if (getState().auth !== 'ok') return;
  if (event.key === 'Escape') {
    if (document.body.classList.contains('sidebar-open') && sidebarIsDrawer.matches) setDrawer(false);
    else if (getState().selectedId) closePanel();
    return;
  }
  // ⌘Z / Strg+Z: letzte Aktion rückgängig. In Eingabefeldern bleibt das Rückgängig des Browsers.
  const undoKey = (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z';
  if (undoKey && !isEditable(event.target)) {
    event.preventDefault();
    actions.undo();
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey || isEditable(event.target)) return;
  // „/“ springt in die Suche der sichtbaren Ansicht.
  if (event.key === '/') {
    event.preventDefault();
    if (getState().selectedId && panelIsOverlay.matches) closePanel();
    if (getState().view === 'trash') actions.setView('list');
    (getState().view === 'overview' ? overview : list).focusSearch();
    return;
  }
  // „n“ springt in die Schnelleingabe.
  if (event.key === 'n') {
    event.preventDefault();
    if (getState().selectedId && panelIsOverlay.matches) closePanel();
    actions.setView('list');
    list.focusQuickAdd();
  }
  // „[“ klappt die Seitenleiste ein und aus.
  if (event.key === '[' && !sidebarIsDrawer.matches) {
    event.preventDefault();
    setSidebarCollapsed(!isSidebarCollapsed());
  }
});

// Beim Zurückkehren: „Heute“ und „überfällig“ neu berechnen und den Stand vom anderen
// Gerät holen. Während einer Eingabe nicht, damit nichts Getipptes verloren geht.
function wake() {
  if (document.visibilityState !== 'visible' || isEditable(document.activeElement)) return;
  const state = getState();
  render(state);
  if (state.auth === 'ok' && !state.pending && Date.now() - (state.syncedAt ?? 0) > REFRESH_AFTER_MS) actions.load();
}
window.addEventListener('focus', wake);
document.addEventListener('visibilitychange', wake);
// Seite nicht kommentarlos verlassen, solange noch gespeichert wird.
window.addEventListener('beforeunload', (event) => {
  if (getState().pending) event.preventDefault();
});

subscribe(render);
document.body.classList.toggle('sidebar-collapsed', readCollapsed());
actions.setView(viewFromLocation());
render(getState());
if (session.isConfigured() && session.hasCode()) actions.load();
// Messanzeige nur auf Wunsch nachladen: …/aufgabenboard/?messung
if (new URLSearchParams(location.search).has('messung')) import('./ui/measure.js').then((m) => m.createMeasure());
// Animationen erst nach dem ersten Zeichnen einschalten.
requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add('animate')));
