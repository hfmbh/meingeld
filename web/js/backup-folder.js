// Fester Sicherungsordner (File System Access API, z. B. Chrome/Edge auf dem Computer).
// Der Ordner-Zugriff wird in einer eigenen kleinen Datenbank gemerkt – nicht in den Einstellungen,
// damit er nicht in die Sicherung selbst wandert.

import { backupName, backupsToDelete } from './logic/backup.js';
import { dataRevision, exportBackup, setSetting, setting } from './store.js';
import { today } from './util.js';

export const KEEP_BACKUPS = 3;
export const folderSupported = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window;

function db() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('meingeld-handles', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('handles');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function kv(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction('handles', mode);
    const req = fn(tx.objectStore('handles'));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
  });
}

export const getFolder = () => kv('readonly', (s) => s.get('backupFolder')).then((h) => h || memoryHandle).catch(() => memoryHandle);
const putFolder = (h) => kv('readwrite', (s) => s.put(h, 'backupFolder'));
export const forgetFolder = () => { memoryHandle = null; return kv('readwrite', (s) => s.delete('backupFolder')).catch(() => {}); };

/** Ordner auswählen (braucht einen Fingertipp) */
let memoryHandle = null; // falls der Browser den Ordner nicht dauerhaft merken kann

export async function chooseFolder() {
  let handle;
  try {
    handle = await window.showDirectoryPicker({ id: 'meingeld-backup', mode: 'readwrite', startIn: 'documents' });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    // Manche Browser (z. B. auf dem Handy) kennen die Zusatzangaben nicht – ohne sie nochmal versuchen
    console.warn('Ordnerauswahl mit Optionen fehlgeschlagen', e);
    handle = await window.showDirectoryPicker();
  }
  // Schreibrecht gleich jetzt holen (Fingertipp ist noch frisch)
  if (!(await ensurePermission(handle))) throw Object.assign(new Error('Kein Schreibrecht für den Ordner'), { name: 'NoWrite' });
  // Testweise schreiben und wieder löschen – so fällt ein gesperrter Ordner sofort auf
  const probe = await handle.getFileHandle('.meingeld-test', { create: true });
  const w = await probe.createWritable(); await w.write('ok'); await w.close();
  await handle.removeEntry('.meingeld-test').catch(() => {});
  memoryHandle = handle;
  try { await putFolder(handle); } catch (e) { console.warn('Ordner kann nicht dauerhaft gemerkt werden', e); }
  return handle;
}

/** Verständliche Meldung, wenn die Ordnerwahl scheitert */
export function folderErrorText(e) {
  const n = e?.name || '';
  if (n === 'NoWrite') return 'Ohne Schreibrecht geht es nicht – bitte beim Nachfragen „Zulassen“ wählen.';
  if (n === 'SecurityError' || n === 'NotAllowedError') {
    return 'Dieser Ordner ist gesperrt (z. B. „Download“ oder „Dokumente“ direkt). Bitte darin einen eigenen Unterordner wie „QuantumCash“ anlegen und den wählen.';
  }
  return `Ordner konnte nicht gewählt werden (${n || 'Fehler'}${e?.message ? `: ${e.message}` : ''}).`;
}

/** Schreibrecht sicherstellen – vor allem anderen im Klick aufrufen, sonst verfällt die Nutzergeste */
export async function ensurePermission(handle) {
  const opts = { mode: 'readwrite' };
  if (!handle.queryPermission) return true;
  if ((await handle.queryPermission?.(opts)) === 'granted') return true;
  return (await handle.requestPermission(opts)) === 'granted';
}

/** Sicherung in den Ordner schreiben und nur die neuesten 3 behalten */
export async function writeBackup(handle, blob) {
  const name = backupName();
  const file = await handle.getFileHandle(name, { create: true });
  const w = await file.createWritable();
  await w.write(blob);
  await w.close();
  const names = [];
  for await (const [n, h] of handle.entries()) if (h.kind === 'file') names.push(n);
  const old = backupsToDelete(names, KEEP_BACKUPS);
  for (const n of old) await handle.removeEntry(n);
  return { name, removed: old.length };
}

// ---------- Automatisch beim Schließen ----------

let savedRevision = 0; // Stand der letzten Sicherung in dieser Sitzung (Start = nichts Neues)
let running = false;

/**
 * Beim Verlassen der App sichern – nur mit festem Ordner, nur wenn sich Daten geändert haben
 * und nur, wenn der Browser das Schreibrecht schon erteilt hat (ohne Fingertipp darf er nicht fragen).
 */
export async function autoBackup() {
  if (running || !folderSupported() || !setting('autoBackup', true)) return;
  const rev = dataRevision();
  if (rev === savedRevision) return;
  running = true;
  try {
    const handle = await getFolder();
    if (!handle) return;
    if (handle.queryPermission && (await handle.queryPermission({ mode: 'readwrite' })) !== 'granted') {
      setSetting('autoBackupBlocked', true);
      return;
    }
    await writeBackup(handle, await exportBackup());
    savedRevision = rev;
    setSetting('lastBackup', today());
    setSetting('backupDirty', false);
    if (setting('autoBackupBlocked')) setSetting('autoBackupBlocked', false);
  } catch (e) {
    console.warn('Automatische Sicherung fehlgeschlagen', e);
  } finally {
    running = false;
  }
}

/** Nach einer Sicherung per Hand gilt der aktuelle Stand als gesichert */
export const markSaved = () => { savedRevision = dataRevision(); };
