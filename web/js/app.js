import { html, render, useEffect, useState } from './lib.js';
import { init, state } from './store.js';
import { ActionMenuMarker, currentRoute, onToast, useSheets, useStore } from './ui.js';
import { Dashboard } from './views/dashboard.js';
import { TransactionDetail, TransactionsList } from './views/transactions.js';
import { ContractDetail, ContractsList } from './views/contracts.js';
import { ReceiptDetail, ReceiptsList } from './views/receipts.js';
import { Utilities } from './views/utilities.js';
import { AccountDetail, Accounts, Budgets } from './views/accounts.js';
import { Forecast } from './views/forecast.js';
import { PaymentPlan } from './views/planned.js';
import { VehicleDetail, VehiclesList } from './views/vehicles.js';
import { Salary } from './views/salary.js';
import { CoverPage } from './views/cover.js';
import { LoanDetail, LoansList } from './views/loans.js';
import { autoSync, handleBankRedirect } from './views/bank.js';
import { pendingRedirect } from './bank.js';
import { autoBackup } from './backup-folder.js';
import { initLock, isLocked, onLock, resetPasskey, unlock } from './lock.js';

const TABS = [
  { route: '', label: 'Übersicht', icon: 'M3 12a9 9 0 1 0 9-9v9H3Z M13 2.5A9 9 0 0 1 21.5 11H13V2.5Z', match: ['', 'nebenkosten', 'budgets', 'vorschau', 'fahrzeuge', 'fahrzeug'] },
  { route: 'umsaetze', label: 'Umsätze', icon: 'M4 6h16M4 12h16M4 18h10', match: ['umsaetze', 'umsatz', 'zahlungsplan'] },
  { route: 'vertraege', label: 'Verträge', icon: 'M7 3h7l5 5v13H7V3Z M14 3v5h5 M10 13h6 M10 17h6', match: ['vertraege', 'vertrag', 'belege', 'beleg', 'darlehen'] },
  { route: 'gehalt', label: 'Gehalt', icon: 'M4 7h16v12H4V7Z M9 7V5h6v2 M4 12h16 M12 11v2', match: ['gehalt', 'umbuchung'] },
  { route: 'konten', label: 'Konten', icon: 'M3 10 12 4l9 6 M5 10v8 M9.5 10v8 M14.5 10v8 M19 10v8 M3 20h18', match: ['konten', 'konto'] },
];

function route(r) {
  switch (r.name) {
    case '': return html`<${Dashboard} />`;
    case 'umsaetze': return html`<${TransactionsList} key=${JSON.stringify(r.params)} params=${r.params} />`;
    case 'umsatz': return html`<${TransactionDetail} key=${r.id} id=${r.id} />`;
    case 'vertraege': return html`<${ContractsList} />`;
    case 'vertrag': return html`<${ContractDetail} key=${r.id} id=${r.id} />`;
    case 'belege': return html`<${ReceiptsList} key=${JSON.stringify(r.params)} params=${r.params} />`;
    case 'beleg': return html`<${ReceiptDetail} key=${r.id} id=${r.id} />`;
    case 'nebenkosten': return html`<${Utilities} />`;
    case 'budgets': return html`<${Budgets} />`;
    case 'vorschau': return html`<${Forecast} />`;
    case 'zahlungsplan': return html`<${PaymentPlan} />`;
    case 'fahrzeuge': return html`<${VehiclesList} />`;
    case 'fahrzeug': return html`<${VehicleDetail} key=${r.id} id=${r.id} />`;
    case 'gehalt': return html`<${Salary} />`;
    case 'umbuchung': return html`<${CoverPage} />`;
    case 'darlehen': return r.id ? html`<${LoanDetail} key=${r.id} id=${r.id} />` : html`<${LoansList} />`;
    case 'konten': return html`<${Accounts} />`;
    case 'konto': return html`<${AccountDetail} key=${r.id} id=${r.id} />`;
    default: return html`<${Dashboard} />`;
  }
}

function ActionMenu({ title, options, close }) {
  return html`
    <div class="action-backdrop" onClick=${() => close(undefined)}>
      <div class="action-sheet" role="dialog" aria-label=${title} onClick=${(e) => e.stopPropagation()}>
        <div class="action-group">
          ${title && html`<div class="action-title">${title}</div>`}
          ${options.map((o) => html`
            <button type="button" class=${o.destructive ? 'danger' : ''} onClick=${() => { o.onSelect?.(); close(o.value ?? true); }}>${o.label}</button>`)}
        </div>
        <div class="action-group"><button type="button" class="strong" onClick=${() => close(undefined)}>Abbrechen</button></div>
      </div>
    </div>`;
}

function Toasts() {
  const [message, setMessage] = useState(null);
  useEffect(() => onToast((m) => {
    setMessage(m);
    clearTimeout(Toasts.timer);
    Toasts.timer = setTimeout(() => setMessage(null), Math.max(2600, m.length * 60));
  }), []);
  return message ? html`<div class="toast" role="status">${message}</div>` : null;
}

// Sperrbildschirm (Face ID) – die Daten werden erst nach dem Entsperren angezeigt
function LockScreen() {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const attempt = async (fn = unlock) => {
    setBusy(true);
    try { if (!(await fn())) setFailed(true); } catch { setFailed(true); }
    setBusy(false);
  };
  useEffect(() => {
    attempt();
    const onVisible = () => { if (document.visibilityState === 'visible') attempt(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
  const reset = async () => {
    if (confirm('Neuen Passkey für die Sperre anlegen? Das iPhone fragt dazu Face ID oder den Gerätecode ab.')) attempt(async () => { await resetPasskey(); return true; });
  };
  return html`
    <div class="lock-screen">
      <div class="lock-icon" aria-hidden="true">🔒</div>
      <h1>QuantumCash ist gesperrt</h1>
      <button class="btn primary" disabled=${busy} onClick=${() => attempt()}>Mit Face ID entsperren</button>
      ${failed && html`<button class="link small" onClick=${reset}>Klappt nicht? Passkey neu einrichten</button>`}
    </div>`;
}

function App() {
  useStore();
  const [locked, setLocked] = useState(isLocked());
  useEffect(() => onLock(setLocked), []);
  const sheets = useSheets();
  const [r, setR] = useState(currentRoute());
  useEffect(() => {
    const onHash = () => { setR(currentRoute()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    document.body.classList.toggle('sheet-open', sheets.some((s) => s.component !== ActionMenuMarker));
  }, [sheets]);

  if (!state.ready) return html`<div class="loading"><span class="spinner"></span></div>`;
  if (locked) return html`<${LockScreen} />`;

  return html`
    <div class="app">
      <div class="screen">${route(r)}</div>
      <nav class="tabbar" aria-label="Hauptnavigation">
        ${TABS.map((t) => html`
          <a href=${`#/${t.route}`} onClick=${(e) => reselect(e, t.route)} class=${t.match.includes(r.name) ? 'active' : ''} aria-current=${t.match.includes(r.name) ? 'page' : undefined}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d=${t.icon} /></svg>
            <span>${t.label}</span>
          </a>`)}
      </nav>
      ${sheets.map((s) => (s.component === ActionMenuMarker
        ? html`<${ActionMenu} key=${s.id} ...${s.props} />`
        : html`<div class="sheet" key=${s.id}><${s.component} ...${s.props} /></div>`))}
      <${Toasts} />
    </div>`;
}

// Reiter erneut antippen (Seite schon offen): zurück an den Anfang bzw. zu „Heute“
function reselect(e, route) {
  if (location.hash !== `#/${route}`) return;
  e.preventDefault();
  const ev = new CustomEvent('tab-reselect', { detail: route, cancelable: true });
  if (window.dispatchEvent(ev)) window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Rückkehr von der Bank: auf der Konten-Seite weitermachen
if (pendingRedirect() && (!location.hash || location.hash === '#/')) history.replaceState(null, '', `${location.pathname}${location.search}#/konten`);

initLock();
init().then(() => {
  render(html`<${App} />`, document.getElementById('app'));
  if (pendingRedirect()) handleBankRedirect();
  else setTimeout(() => autoSync(), 500);
  // Zurück in die App (z. B. aus dem Hintergrund): ebenfalls prüfen
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') autoSync(); else autoBackup(); });
  // Beim Schließen bzw. Wechseln in eine andere App automatisch sichern (falls Ordner gewählt)
  window.addEventListener('pagehide', () => autoBackup());
}).catch((e) => {
  console.error(e);
  document.getElementById('app').innerHTML = '<div class="fatal">Die Daten konnten nicht geladen werden. Bitte erlaube Speicher für diese Seite (kein privates Surfen) und lade neu.</div>';
});

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  // Neue Version übernommen? Dann einmal neu laden, damit keine alten Programmteile weiterlaufen.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloaded) { reloaded = true; location.reload(); }
  });
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    reg.update();
    // Auf dem Handy bleibt die App oft im Hintergrund offen: beim Zurückkehren nach einer neuen Version fragen
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => {});
}
