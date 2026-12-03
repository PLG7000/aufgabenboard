// Anzeige-Einstellungen im Browser merken (eingeklappte Seitenleiste, Sortierung …).
// Fehlt der Speicher (z. B. privates Fenster), gelten die Standardwerte bis zum Neuladen.

// Eigenes Präfix: Alle GitHub-Pages-Seiten eines Kontos teilen sich den localStorage.
const PREFIX = 'aufgabenboard:';

export function readPref(key, fallback) {
  try {
    return localStorage.getItem(PREFIX + key) ?? fallback;
  } catch {
    return fallback;
  }
}

export function writePref(key, value) {
  try {
    localStorage.setItem(PREFIX + key, value);
  } catch {
    // Ohne Speicher gilt die Einstellung nur bis zum Neuladen.
  }
}

export function removePref(key) {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    // Ohne Speicher gibt es nichts zu entfernen.
  }
}
