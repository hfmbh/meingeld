// Sicherungsdateien: Name und welche alten Dateien beim Rotieren wegfallen. Reine Logik (testbar).

// Auch alte Sicherungen aus der Zeit, als die App noch „MeinGeld“ hieß
export const BACKUP_RE = /^(?:QuantumCash|MeinGeld)-Sicherung-(\d{4}-\d{2}-\d{2}(?:-\d{4,6})?)\.json$/;
const stamp = (n) => n.match(BACKUP_RE)[1];

/** Dateiname mit Datum und Uhrzeit, damit mehrere Sicherungen am Tag möglich sind */
export function backupName(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `QuantumCash-Sicherung-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}.json`;
}

/** Welche Sicherungen gelöscht werden, damit nur die neuesten `keep` bleiben. Andere Dateien bleiben unberührt. */
export function backupsToDelete(names, keep = 3) {
  return names.filter((n) => BACKUP_RE.test(n)).sort((a, b) => (stamp(a) < stamp(b) ? 1 : stamp(a) > stamp(b) ? -1 : 0)).slice(keep);
}

/** Einstellungen, die nie in einer Sicherungsdatei landen (die Datei ist unverschlüsselt) */
const SECRET_SETTINGS = ['bankToken'];

/** Einstellungen für die Sicherungsdatei, ohne Zugangsdaten */
export const settingsForBackup = (settings) => Object.entries(settings)
  .filter(([key]) => !SECRET_SETTINGS.includes(key)).map(([key, value]) => ({ key, value }));

/**
 * Einstellungen nach dem Wiederherstellen: Der Zugangscode dieses Geräts bleibt erhalten, wenn die Sicherung
 * keinen enthält und zur selben Worker-Adresse gehört. Ältere Sicherungen bringen ihren Zugangscode noch mit.
 */
export function settingsAfterRestore(saved, current) {
  const get = (key) => saved.find((s) => s.key === key)?.value;
  if (get('bankToken') || !current.bankToken || !get('bankWorkerUrl') || get('bankWorkerUrl') !== current.bankWorkerUrl) return saved;
  return [...saved.filter((s) => s.key !== 'bankToken'), { key: 'bankToken', value: current.bankToken }];
}
