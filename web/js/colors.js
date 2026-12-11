// Farben der App: Akzentfarben (Vorlage oder eigene) und Hintergrund. Gespeichert in localStorage ("mg-colors"),
// damit sie schon vor dem ersten Zeichnen gesetzt werden können (siehe index.html).

export const COLOR_PRESETS = [
  { id: 'standard', name: 'Quantum', a1: '#7c5cff', a2: '#22d3ee' },
  { id: 'ozean', name: 'Ozean', a1: '#2563eb', a2: '#06b6d4' },
  { id: 'smaragd', name: 'Smaragd', a1: '#059669', a2: '#84cc16' },
  { id: 'sonne', name: 'Sonnenuntergang', a1: '#f97316', a2: '#ec4899' },
  { id: 'rose', name: 'Rosé', a1: '#db2777', a2: '#a855f7' },
  { id: 'gold', name: 'Gold', a1: '#d97706', a2: '#facc15' },
  { id: 'rot', name: 'Rot', a1: '#dc2626', a2: '#f97316' },
  { id: 'graphit', name: 'Graphit', a1: '#64748b', a2: '#94a3b8' },
];

export const BACKGROUNDS = [
  { value: 'standard', label: 'Standard' },
  { value: 'schwarz', label: 'Schwarz' },
  { value: 'getoent', label: 'Getönt' },
  { value: 'granit', label: 'Granit' },
];

export function readColors() {
  try { return { preset: 'standard', bg: 'standard', ...JSON.parse(localStorage.getItem('mg-colors') || '{}') }; } catch { return { preset: 'standard', bg: 'standard' }; }
}

/** Farben setzen und merken. colors: { preset, a1, a2, bg } – bei preset "standard" gelten die Farben aus app.css */
export function applyColors(colors) {
  const c = { preset: 'standard', bg: 'standard', ...colors };
  try { localStorage.setItem('mg-colors', JSON.stringify(c)); } catch { /* privat */ }
  const root = document.documentElement;
  if (c.preset !== 'standard' && c.a1 && c.a2) {
    root.style.setProperty('--user-a1', c.a1);
    root.style.setProperty('--user-a2', c.a2);
    root.setAttribute('data-colors', '');
  } else {
    root.style.removeProperty('--user-a1');
    root.style.removeProperty('--user-a2');
    root.removeAttribute('data-colors');
  }
  if (c.bg && c.bg !== 'standard') root.setAttribute('data-bg', c.bg); else root.removeAttribute('data-bg');
  return c;
}
