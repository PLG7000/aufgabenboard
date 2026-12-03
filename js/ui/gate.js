// Abfrage des Zugangscodes. Liegt über der App, damit Eingaben darunter erhalten bleiben.

import { session } from '../api.js';
import { h } from '../dom.js';
import { actions } from '../store.js';

export function createGate(root) {
  const input = h('input', {
    type: 'password',
    class: 'input',
    id: 'gate-code',
    name: 'password',
    autocomplete: 'current-password',
    autocapitalize: 'off',
    spellcheck: 'false',
    required: true,
  });
  const error = h('p', { class: 'gate__error', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'btn btn--primary' }, 'Verbinden');

  const form = h('form', {
    class: 'gate__box',
    onsubmit: async (event) => {
      event.preventDefault();
      const code = input.value.trim();
      if (code) await actions.login(code);
    },
  },
    h('h2', { class: 'gate__title' }, 'Zugang'),
    h('label', { class: 'gate__label', for: 'gate-code' }, 'Zugangscode'),
    input,
    error,
    submit,
    h('p', { class: 'hint' }, 'Wird auf diesem Gerät gespeichert, bis du dich abmeldest.'));

  const setup = h('div', { class: 'gate__box' },
    h('h2', { class: 'gate__title' }, 'Einrichtung fehlt'),
    h('p', {}, 'Die Adresse des Backends ist noch nicht eingetragen.'),
    h('p', { class: 'hint' }, 'Trage in js/config.js die Adresse der Apps-Script-Web-App ein.'));

  root.append(session.isConfigured() ? form : setup);

  function render(state) {
    const open = state.auth !== 'ok';
    const wasHidden = root.hidden;
    root.hidden = !open;
    error.textContent = state.authError ?? '';
    submit.disabled = state.auth === 'checking';
    submit.textContent = state.auth === 'checking' ? 'Prüfe …' : 'Verbinden';
    if (!open) input.value = '';
    else if (wasHidden) requestAnimationFrame(() => input.focus());
  }

  root.hidden = true;
  return { render };
}
