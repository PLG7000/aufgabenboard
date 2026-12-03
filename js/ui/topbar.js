// Kopfzeile: Stand der Daten, Hell/Dunkel, Aktualisieren, Abmelden.

import { session } from '../api.js';
import { h, icon } from '../dom.js';
import { readPref, writePref } from '../prefs.js';
import { actions } from '../store.js';

const TIME = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const DAY_TIME = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Uhrzeit, bei älterem Stand (z. B. aus dem Gerätespeicher) mit Datum. */
const formatSynced = (date) => (date.toDateString() === new Date().toDateString() ? TIME : DAY_TIME).format(date);

export function createTopbar(root) {
  let theme = readPref('theme', 'light') === 'dark' ? 'dark' : 'light';

  const status = h('span', { class: 'topbar__status', role: 'status' });
  const themeButton = h('button', { type: 'button', class: 'icon-btn', onclick: () => setTheme(theme === 'dark' ? 'light' : 'dark') });
  const refreshButton = h('button', {
    type: 'button',
    class: 'icon-btn topbar__refresh',
    'aria-label': 'Aktualisieren',
    title: 'Aktualisieren',
    onclick: () => actions.load(),
  }, icon('refresh'));
  const logoutButton = h('button', {
    type: 'button',
    class: 'icon-btn',
    'aria-label': 'Abmelden',
    title: 'Abmelden (Zugangscode auf diesem Gerät löschen)',
    onclick: () => {
      session.forget();
      location.reload();
    },
  }, icon('logout'));

  root.append(h('div', { class: 'topbar__right' }, status, themeButton, refreshButton, logoutButton));

  function setTheme(next) {
    theme = next;
    writePref('theme', theme);
    document.documentElement.dataset.theme = theme;
    const label = theme === 'dark' ? 'Helle Darstellung' : 'Dunkle Darstellung';
    themeButton.setAttribute('aria-label', label);
    themeButton.title = label;
    themeButton.replaceChildren(icon(theme === 'dark' ? 'sun' : 'moon'));
  }

  function render(state) {
    let text = state.syncedAt ? `Stand ${formatSynced(state.syncedAt)}` : '';
    if (state.loading) text = 'Lädt …';
    if (state.pending) text = 'Speichert …';
    // Nur bei Änderung setzen, sonst liest ein Screenreader dieselbe Meldung erneut vor.
    if (status.textContent !== text) status.textContent = text;
    refreshButton.classList.toggle('is-busy', state.loading);
    refreshButton.disabled = state.loading;
  }

  setTheme(theme);
  return { render };
}
