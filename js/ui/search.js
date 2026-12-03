// Suchfeld für Liste und Übersicht. Beide teilen sich den Suchbegriff im Store.
// „/“ springt hinein (main.js), Esc leert es bzw. verlässt es, wenn es schon leer ist.

import { h, icon } from '../dom.js';
import { actions } from '../store.js';

export function createSearchBox(focusKey) {
  const clear = () => {
    input.value = '';
    actions.setSearch('');
  };
  const input = h('input', {
    type: 'search',
    class: 'search__input',
    placeholder: 'Suchen …',
    'aria-label': 'Aufgaben durchsuchen (Titel und Beschreibung)',
    'data-focus': focusKey,
    autocomplete: 'off',
    spellcheck: 'false',
    oninput: () => actions.setSearch(input.value),
    onkeydown: (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation(); // Esc soll hier nicht das Detailpanel schließen
      if (input.value) clear();
      else input.blur();
    },
  });
  const clearButton = h('button', {
    type: 'button',
    class: 'icon-btn search__clear',
    'aria-label': 'Suche leeren',
    hidden: true,
    onclick: () => {
      clear();
      input.focus();
    },
  }, icon('close'));
  const key = h('kbd', { class: 'search__key', title: 'Taste „/“ springt in die Suche', 'aria-hidden': 'true' }, '/');

  const el = h('div', { class: 'search', role: 'search' }, icon('search', 'search__icon'), input, clearButton, key);

  function sync(state) {
    if (document.activeElement !== input) input.value = state.search;
    clearButton.hidden = !state.search;
    key.hidden = Boolean(state.search);
  }

  return { el, sync, focus: () => input.focus() };
}
