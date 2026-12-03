// Navigation (Hash-Router), Sheets (Vollbild-Dialoge), Auswahlmenüs und Hinweise.

import { useEffect, useReducer } from './lib.js';
import { getVersion, subscribe } from './store.js';

// ---------- Store-Hook ----------

export function useStore() {
  const [, force] = useReducer((x) => x + 1, 0);
  const rendered = getVersion();
  useEffect(() => {
    const unsubscribe = subscribe(() => force());
    // Änderungen zwischen Rendern und Abonnieren nicht verpassen
    if (getVersion() !== rendered) force();
    return unsubscribe;
  }, []);
  return rendered;
}

// ---------- Router ----------

export function currentRoute() {
  const hash = location.hash.replace(/^#\/?/, '');
  const [path, query = ''] = hash.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const params = Object.fromEntries(new URLSearchParams(query));
  return { name: parts[0] || '', id: parts[1] || null, params };
}

export function go(path) {
  location.hash = `#/${path}`;
}

export const link = (...parts) => `#/${parts.map((p) => encodeURIComponent(p)).join('/')}`;

// Zählt Navigationsschritte innerhalb der App, damit "Zurück" nie aus der App herausführt.
let navDepth = 0;
let goingBack = false;
window.addEventListener('hashchange', () => {
  if (goingBack) { navDepth = Math.max(0, navDepth - 1); goingBack = false; } else navDepth++;
});

export function back(fallback = '') {
  if (history.length > 1 && navDepth > 0) { goingBack = true; history.back(); }
  else go(fallback);
}

// ---------- Sheets ----------

const sheetListeners = new Set();
let sheets = [];
const emitSheets = () => sheetListeners.forEach((fn) => fn(sheets));

/** Öffnet einen Vollbild-Dialog. `component` bekommt die props und `close(result)`. */
export function openSheet(component, props = {}) {
  return new Promise((resolve) => {
    const id = Math.random().toString(36).slice(2);
    const close = (result) => {
      sheets = sheets.filter((s) => s.id !== id);
      emitSheets();
      resolve(result);
    };
    sheets = [...sheets, { id, component, props: { ...props, close } }];
    emitSheets();
  });
}

export function useSheets() {
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => {
    sheetListeners.add(force);
    force(); // Dialoge, die vor dem ersten Effekt geöffnet wurden (z. B. beim App-Start)
    return () => sheetListeners.delete(force);
  }, []);
  return sheets;
}

/** Auswahlmenü (Action Sheet). options: [{label, value, destructive}] */
export function chooseAction(title, options) {
  return openSheet(ActionMenuMarker, { title, options });
}
export function ActionMenuMarker() { return null; }

/** Bestätigung mit roter Schaltfläche. */
export async function confirmDestructive(title, actionLabel) {
  const result = await chooseAction(title, [{ label: actionLabel, value: true, destructive: true }]);
  return result === true;
}

// ---------- Hinweise ----------

const toastListeners = new Set();
export function toast(message) {
  toastListeners.forEach((fn) => fn(message));
}
export function onToast(fn) {
  toastListeners.add(fn);
  return () => toastListeners.delete(fn);
}
