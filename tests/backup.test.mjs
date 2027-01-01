// Tests für die Sicherungsrotation. Nur erfundene Dateinamen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BACKUP_RE, backupName, backupsToDelete, settingsAfterRestore, settingsForBackup } from '../web/js/logic/backup.js';

test('Dateiname mit Datum und Uhrzeit', () => {
  const n = backupName(new Date(2026, 11, 3, 9, 5, 7));
  assert.equal(n, 'QuantumCash-Sicherung-2026-12-03-090507.json');
  assert.match(n, BACKUP_RE);
});

test('nur die neuesten drei Sicherungen bleiben, andere Dateien unberührt', () => {
  const names = [
    'MeinGeld-Sicherung-2026-11-01.json', // altes Format ohne Uhrzeit
    'MeinGeld-Sicherung-2026-12-01-080000.json',
    'MeinGeld-Sicherung-2026-12-03-090507.json',
    'MeinGeld-Sicherung-2026-12-02-200000.json',
    'QuantumCash-Sicherung-2026-12-03-101010.json', // neuer Name
    'Urlaubsfoto.jpg', 'MeinGeld-Sicherung-Kopie.json',
  ];
  assert.deepEqual(backupsToDelete(names, 3), ['MeinGeld-Sicherung-2026-12-01-080000.json', 'MeinGeld-Sicherung-2026-11-01.json']);
  assert.deepEqual(backupsToDelete(names.slice(0, 2), 3), []);
});

test('Zugangscode der Bank steht nicht in der Sicherung', () => {
  const list = settingsForBackup({ bankToken: 'geheim', bankWorkerUrl: 'https://worker.example', theme: 'dark' });
  assert.deepEqual(list, [{ key: 'bankWorkerUrl', value: 'https://worker.example' }, { key: 'theme', value: 'dark' }]);
});

test('Wiederherstellen: Zugangscode des Geräts bleibt nur bei gleicher Worker-Adresse', () => {
  const token = (saved, current) => settingsAfterRestore(saved, current).find((s) => s.key === 'bankToken')?.value;
  const url = (value) => ({ key: 'bankWorkerUrl', value });
  const device = { bankToken: 'geraet', bankWorkerUrl: 'https://a.example' };
  assert.equal(token([url('https://a.example')], device), 'geraet');
  assert.equal(token([url('https://b.example')], device), undefined);
  assert.equal(token([], device), undefined);
  assert.equal(token([url('https://a.example')], {}), undefined);
  // ältere Sicherung mit Zugangscode
  assert.equal(token([url('https://a.example'), { key: 'bankToken', value: 'alt' }], device), 'alt');
});
