import { html, useState } from '../lib.js';
import { Amount, CategoryIcon, Donut, Empty, Page, Row, Section } from '../components.js';
import { category, countsInStatistics } from '../logic/categories.js';
import { balance, contractActive, contractMonthly, isIncluded, state, upcomingDeadlines, setting } from '../store.js';
import { link, openSheet } from '../ui.js';
import { addMonths, daysBetween, euro, fmtDate, fmtDateLong, fmtMonth, fmtRelative, monthKey, sum, today } from '../util.js';
import { TransactionRow } from './transactions.js';
import { AccountEditor, ImportSheet, backupDirty, createBackup, restoreBackup } from './accounts.js';
import { loadDemo } from '../demo.js';
import { loanStatus } from './contracts.js';
import { ForecastHero, UpcomingPayments } from './forecast.js';
import { AccountSwitch, contractInSelection, inSelection, selectedAccountId, selectedAccounts } from './account-filter.js';
import { bankConfigured, bankSessions, daysLeft } from '../bank.js';
import { deadlineTitle, deadlineWhen, dueDeadlines, vehicleCosts, vehicles } from './vehicles.js';
import { dueLoans } from './loans.js';
import { DuplicatesRow, visiblePairs } from './duplicates.js';
import { salarySummary } from './salary.js';

export function MonthPicker({ month, onChange }) {
  const current = monthKey(today());
  return html`
    <div class="row month-picker">
      <button type="button" class="link" aria-label="Vorheriger Monat" onClick=${() => onChange(monthKey(addMonths(`${month}-01`, -1)))}>‹</button>
      <strong>${fmtMonth(month)}</strong>
      <button type="button" class="link" aria-label="Nächster Monat" disabled=${month >= current} onClick=${() => onChange(monthKey(addMonths(`${month}-01`, 1)))}>›</button>
    </div>`;
}

function InstallHint() {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const [hidden, setHidden] = useState(() => localStorage.getItem('mg-install-hint') === 'hidden');
  if (standalone || hidden) return null;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  return html`
    <${Section} footer=${html`<button class="link small" onClick=${() => { localStorage.setItem('mg-install-hint', 'hidden'); setHidden(true); }}>Hinweis ausblenden</button>`}>
      <div class="row hint">
        <span class="hint-icon">📲</span>
        <span>${ios
          ? html`Als App installieren: in Safari auf <b>Teilen</b> <span aria-hidden="true">⎋</span> tippen, dann <b>„Zum Home-Bildschirm“</b>.`
          : html`Als App installieren: im Browser-Menü <b>„App installieren“</b> bzw. <b>„Zum Startbildschirm hinzufügen“</b> wählen.`}</span>
      </div>
    <//>`;
}

export function Dashboard() {
  const [month, setMonth] = useState(monthKey(today()));

  if (!state.accounts.length) {
    return html`
      <${Page} title="Übersicht">
        <${InstallHint} />
        <${Empty} icon="🏦" title="Willkommen bei QuantumCash"
          text="Lege ein Konto an und importiere deine Umsätze als CSV-Datei aus dem Online-Banking – oder trage sie selbst ein. Alle Daten bleiben auf diesem Gerät.">
          <button class="btn primary" onClick=${() => openSheet(ImportSheet, {})}>Umsätze importieren (CSV oder PDF)</button>
          <button class="btn" onClick=${() => openSheet(AccountEditor, {})}>Konto anlegen</button>
          <button class="btn" onClick=${() => restoreBackup()}>Sicherung wiederherstellen</button>
          <button class="btn" onClick=${() => loadDemo()}>Mit Demo-Daten ausprobieren</button>
        <//>
      <//>`;
  }

  const accountId = selectedAccountId();
  const included = selectedAccounts(accountId);
  const total = sum(included.map(balance));
  const monthTx = state.transactions.filter((t) => inSelection(t, accountId) && monthKey(t.date) === month && countsInStatistics(t.category));
  const income = sum(monthTx.filter((t) => t.amount > 0).map((t) => t.amount));
  const expenses = sum(monthTx.filter((t) => t.amount < 0).map((t) => t.amount));
  const byCategory = Object.entries(
    monthTx.filter((t) => t.amount < 0).reduce((acc, t) => ({ ...acc, [t.category]: (acc[t.category] || 0) - t.amount }), {}),
  ).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);

  const active = state.contracts.filter((c) => contractActive(c) && contractInSelection(c, accountId));
  const deadlines = upcomingDeadlines(30).filter(({ contract }) => contractInSelection(contract, accountId));
  const loans = active.map(loanStatus).filter((l) => l && l.remaining !== null);
  // Vertragsdokumente brauchen keine einzelne Zahlung
  const openReceipts = state.receipts.filter((r) => !r.contractId || (!r.transactionId && r.kind !== 'contract')).length;
  const lastBackup = setting('lastBackup');
  const needsBackup = (state.transactions.length || state.receipts.length) && (!lastBackup || backupDirty() || daysBetween(lastBackup, today()) > 30);
  const cars = vehicles();
  const salary = salarySummary();
  const recent = [...state.transactions].filter((t) => inSelection(t, accountId)).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 5);

  const [allCategories, setAllCategories] = useState(false);
  const shownCategories = allCategories ? byCategory : byCategory.slice(0, 5);
  const expiring = bankConfigured() ? bankSessions().filter((sn) => daysLeft(sn) !== null && daysLeft(sn) < 14) : [];
  const dupCount = visiblePairs().length;
  const carDue = dueDeadlines();
  const loanDue = dueLoans();
  const todos = (dupCount ? 1 : 0) + carDue.length + loanDue.length + deadlines.length + (openReceipts > 0 ? 1 : 0) + (needsBackup ? 1 : 0) + expiring.length;

  return html`
    <${Page} title="Übersicht">
      <${InstallHint} />
      <${AccountSwitch} />
      <${ForecastHero} total=${total} accounts=${included.length} />
      <${UpcomingPayments} />

      ${todos > 0 && html`
        <${Section} header="Zu erledigen">
          ${dupCount > 0 && html`<${DuplicatesRow} />`}
          ${deadlines.map(({ contract, terms }) => html`
            <${Row} href=${link('vertrag', contract.id)}>
              <span class="row-icon">⏰</span>
              <span class="grow">${contract.name}<br /><span class="warning small">Kündigungsfrist endet ${fmtRelative(terms.cancelBy)} (${fmtDateLong(terms.cancelBy)})</span></span>
            <//>`)}
          ${loanDue.map(({ loan, st }) => html`
            <${Row} href=${link('darlehen', loan.id)}>
              <span class="row-icon">🤝</span>
              <span class="grow">${loan.name}: Rate ${euro(Math.min(loan.rate || st.rest, st.rest))}<br /><span class=${`small ${st.overdue ? 'negative' : 'warning'}`}>${st.overdue ? `überfällig seit ${fmtDate(st.nextDue)}` : `fällig ${fmtRelative(st.nextDue)}`} – Beleg eintragen</span></span>
            <//>`)}
          ${carDue.map(({ vehicle, deadline, status }) => html`
            <${Row} href=${link('fahrzeug', vehicle.key)}>
              <span class="row-icon">🚗</span>
              <span class="grow">${deadlineTitle(vehicle, deadline)}<br /><span class=${`small ${status === 'overdue' ? 'negative' : 'warning'}`}>${deadlineWhen(deadline)}</span></span>
            <//>`)}
          ${expiring.map((sn) => html`
            <${Row} href="#/konten">
              <span class="row-icon">🏦</span>
              <span class="grow">${sn.bank}<br /><span class="warning small">${daysLeft(sn) < 0 ? 'Bankfreigabe abgelaufen – neu verbinden' : `Bankfreigabe endet ${fmtRelative(sn.validUntil.slice(0, 10))}`}</span></span>
            <//>`)}
          ${openReceipts > 0 && html`
            <${Row} href="#/belege?filter=offen"><span class="row-icon">🧾</span><span class="grow">${openReceipts} ${openReceipts === 1 ? 'Beleg' : 'Belege'} zuordnen</span><//>`}
          ${needsBackup && html`
            <${Row} onClick=${() => createBackup()}><span class="row-icon">💾</span><span class="grow">Sicherung erstellen<br /><span class="warning small">${!lastBackup ? 'Noch keine Sicherung – Daten liegen nur auf diesem Gerät' : backupDirty() ? `Neue Daten seit der letzten Sicherung (${fmtDateLong(lastBackup)})` : `Letzte am ${fmtDateLong(lastBackup)}`}</span></span><//>`}
        <//>`}

      <${Section} header="Monat">
        <${MonthPicker} month=${month} onChange=${setMonth} />
        <div class="row tiles">
          <div class="tile"><span class="muted small">Einnahmen</span><b class="positive">${euro(income)}</b></div>
          <div class="tile"><span class="muted small">Ausgaben</span><b class="negative">${euro(expenses)}</b></div>
          <div class="tile"><span class="muted small">Bilanz</span><b class=${income + expenses >= 0 ? 'positive' : 'negative'}>${euro(income + expenses)}</b></div>
        </div>
        ${shownCategories.map(([id, v]) => html`
          <${Row} href=${`#/umsaetze?kategorie=${id}&monat=${month}`}>
            <${CategoryIcon} id=${id} size=${30} />
            <span class="grow">${category(id).name}<br /><span class="muted small">${Math.round((v / Math.max(-expenses, 0.01)) * 100)} % der Ausgaben</span></span>
            <span class="num">${euro(v)}</span>
          <//>`)}
        ${byCategory.length > 5 && html`
          <${Row} onClick=${() => setAllCategories(!allCategories)} chevron=${false}><span class="grow link-text">${allCategories ? 'Weniger anzeigen' : `Alle ${byCategory.length} Kategorien`}</span><//>`}
      <//>

      <${Section} header="Fixkosten & mehr">
        <${Row} href="#/gehalt">
          <span class="row-icon">💼</span>
          <span class="grow">Gehaltsrechner<br /><span class="muted small">${salary ? `erwartet am ${fmtDate(salary.date)}` : 'Gehalt aus dem Schichtplan berechnen'}</span></span>
          ${salary && html`<span class="num positive">${euro(salary.amount)}</span>`}
        <//>
        <${Row} href="#/vertraege">
          <span class="row-icon">📄</span>
          <span class="grow">Verträge<br /><span class="muted small">${active.length} aktiv · pro Monat</span></span>
          <span class="num">${euro(sum(active.filter((c) => !category(c.category).income).map(contractMonthly)))}</span>
        <//>
        ${loans.length > 0 && html`
          <${Row} href="#/vertraege">
            <span class="row-icon">🏦</span>
            <span class="grow">Kredite<br /><span class="muted small">Restschuld</span></span>
            <span class="num">${euro(sum(loans.map((l) => l.remaining)))}</span>
          <//>`}
        ${cars.length > 0 && html`
          <${Row} href="#/fahrzeuge">
            <span class="row-icon">🚗</span>
            <span class="grow">Fahrzeuge<br /><span class="muted small">${cars.length === 1 ? '1 Auto' : `${cars.length} Autos`} · letzte 12 Monate</span></span>
            <span class="num">${euro(sum(cars.map((v) => vehicleCosts(v.key))))}</span>
          <//>`}
        <${Row} href="#/nebenkosten"><span class="row-icon">🏠</span><span class="grow">Nebenkosten</span><//>
        <${Row} href="#/budgets"><span class="row-icon">🎯</span><span class="grow">Budgets</span><//>
      <//>

      <${Section} header="Letzte Umsätze">
        ${recent.map((t) => html`<${TransactionRow} t=${t} />`)}
        <${Row} href="#/umsaetze"><span class="grow link-text">Alle Umsätze</span><//>
      <//>
    <//>`;
}
