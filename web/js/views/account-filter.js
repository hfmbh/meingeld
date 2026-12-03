// Kontoauswahl, die für alle Seiten gilt (Übersicht, Umsätze, Zahlungsplan, Verträge, Vorschau)

import { html } from '../lib.js';
import { Segmented } from '../components.js';
import { accountById, contractAccountId, setSetting, setting, state } from '../store.js';

/** Gewähltes Konto (ID) oder null für alle Konten */
export function selectedAccountId() {
  const id = setting('accountFilter', null);
  return id && accountById(id) ? id : null;
}

export const setSelectedAccount = (id) => setSetting('accountFilter', id || null);

/** Umsatz gehört zur Auswahl? Bei „Alle“: nur Konten, die in die Statistik einfließen */
export function inSelection(t, id = selectedAccountId()) {
  return id ? t.accountId === id : accountById(t.accountId)?.included !== false;
}

/** Vertrag gehört zur Auswahl? */
export function contractInSelection(c, id = selectedAccountId()) {
  return !id || contractAccountId(c) === id;
}

/** Ausgewählte Konten (eins oder alle einbezogenen) */
export function selectedAccounts(id = selectedAccountId()) {
  return id ? [accountById(id)] : state.accounts.filter((a) => a.included !== false);
}

export function AccountSwitch() {
  if (state.accounts.length < 2) return null;
  return html`
    <div class="account-switch">
      <${Segmented} value=${selectedAccountId() || ''} onChange=${(v) => setSelectedAccount(v)}
        options=${[{ value: '', label: 'Alle' }, ...state.accounts.map((a) => ({ value: a.id, label: a.name }))]} />
    </div>`;
}
