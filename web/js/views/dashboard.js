import { html, useState } from '../lib.js';
import { Amount, CategoryIcon, Donut, Empty, Page, Row, Section } from '../components.js';
import { category, countsInStatistics } from '../logic/categories.js';
import { balance, contractActive, contractMonthly, isIncluded, state, upcomingDeadlines, setting } from '../store.js';
import { link, openSheet } from '../ui.js';
import { addMonths, daysBetween, euro, fmtDateLong, fmtMonth, fmtRelative, monthKey, sum, today } from '../util.js';
import { TransactionRow } from './transactions.js';
import { AccountEditor, ImportSheet } from './accounts.js';
import { loadDemo } from '../demo.js';
import { loanStatus } from './contracts.js';
import { ForecastCard } from './forecast.js';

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
        <${Empty} icon="🏦" title="Willkommen bei MeinGeld"
          text="Lege ein Konto an und importiere deine Umsätze als CSV-Datei aus dem Online-Banking – oder trage sie selbst ein. Alle Daten bleiben auf diesem Gerät.">
          <button class="btn primary" onClick=${() => openSheet(ImportSheet, {})}>Umsätze importieren (CSV oder PDF)</button>
          <button class="btn" onClick=${() => openSheet(AccountEditor, {})}>Konto anlegen</button>
          <button class="btn" onClick=${() => loadDemo()}>Mit Demo-Daten ausprobieren</button>
        <//>
      <//>`;
  }

  const included = state.accounts.filter((a) => a.included !== false);
  const total = sum(included.map(balance));
  const monthTx = state.transactions.filter((t) => isIncluded(t) && monthKey(t.date) === month && countsInStatistics(t.category));
  const income = sum(monthTx.filter((t) => t.amount > 0).map((t) => t.amount));
  const expenses = sum(monthTx.filter((t) => t.amount < 0).map((t) => t.amount));
  const byCategory = Object.entries(
    monthTx.filter((t) => t.amount < 0).reduce((acc, t) => ({ ...acc, [t.category]: (acc[t.category] || 0) - t.amount }), {}),
  ).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);

  const active = state.contracts.filter(contractActive);
  const deadlines = upcomingDeadlines(30);
  const loans = active.map(loanStatus).filter((l) => l && l.remaining !== null);
  // Vertragsdokumente brauchen keine einzelne Zahlung
  const openReceipts = state.receipts.filter((r) => !r.contractId || (!r.transactionId && r.kind !== 'contract')).length;
  const lastBackup = setting('lastBackup');
  const needsBackup = (state.transactions.length || state.receipts.length) && (!lastBackup || daysBetween(lastBackup, today()) > 30);
  const recent = [...state.transactions].filter(isIncluded).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 5);

  return html`
    <${Page} title="Übersicht">
      <${InstallHint} />
      <${Section}>
        <div class="row stack">
          <span class="muted small">Gesamtsaldo</span>
          <span class="big-number">${euro(total)}</span>
          <span class="muted small">${included.length} ${included.length === 1 ? 'Konto' : 'Konten'}</span>
        </div>
      <//>

      <${ForecastCard} />

      <${Section}>
        <${MonthPicker} month=${month} onChange=${setMonth} />
        <div class="row tiles">
          <div class="tile"><span class="muted small">Einnahmen</span><b class="positive">${euro(income)}</b></div>
          <div class="tile"><span class="muted small">Ausgaben</span><b class="negative">${euro(expenses)}</b></div>
          <div class="tile"><span class="muted small">Bilanz</span><b class=${income + expenses >= 0 ? 'positive' : 'negative'}>${euro(income + expenses)}</b></div>
        </div>
      <//>

      ${byCategory.length > 0 && html`
        <${Section} header="Ausgaben nach Kategorie">
          <div class="row center">
            <${Donut} items=${byCategory.map(([id, v]) => ({ value: v, color: category(id).color, label: category(id).name }))}
              center=${html`<span class="muted small">Ausgaben</span><b>${euro(-expenses)}</b>`} />
          </div>
          ${byCategory.map(([id, v]) => html`
            <${Row} href=${`#/umsaetze?kategorie=${id}&monat=${month}`}>
              <${CategoryIcon} id=${id} size=${30} />
              <span class="grow">${category(id).name}</span>
              <span class="right"><span class="num">${euro(v)}</span><br /><span class="muted small">${Math.round((v / Math.max(-expenses, 0.01)) * 100)} %</span></span>
            <//>`)}
        <//>`}

      <${Section} header="Verträge & Fixkosten">
        <${Row} href="#/vertraege">
          <span class="row-icon">📄</span>
          <span class="grow">${active.length} ${active.length === 1 ? 'Vertrag' : 'Verträge'}<br /><span class="muted small">Fixkosten pro Monat</span></span>
          <b class="num">${euro(sum(active.map(contractMonthly)))}</b>
        <//>
        ${deadlines.map(({ contract, terms }) => html`
          <${Row} href=${link('vertrag', contract.id)}>
            <span class="row-icon">⚠️</span>
            <span class="grow">${contract.name}<br /><span class="warning small">Kündigungsfrist endet ${fmtRelative(terms.cancelBy)} (${fmtDateLong(terms.cancelBy)})</span></span>
          <//>`)}
        ${loans.length > 0 && html`
          <${Row} href="#/vertraege">
            <span class="row-icon">🏦</span>
            <span class="grow">${loans.length} ${loans.length === 1 ? 'Kredit' : 'Kredite'}<br /><span class="muted small">Restschuld</span></span>
            <b class="num">${euro(sum(loans.map((l) => l.remaining)))}</b>
          <//>`}
        <${Row} href="#/nebenkosten"><span class="row-icon">🏠</span><span class="grow">Nebenkosten</span><//>
        <${Row} href="#/budgets"><span class="row-icon">🎯</span><span class="grow">Budgets</span><//>
        ${openReceipts > 0 && html`
          <${Row} href="#/belege?filter=offen"><span class="row-icon">🧾</span><span class="grow warning">${openReceipts} ${openReceipts === 1 ? 'Beleg' : 'Belege'} nicht vollständig zugeordnet</span><//>`}
      <//>

      ${needsBackup && html`
        <${Section} footer="Deine Daten liegen nur in diesem Browser. Eine Sicherung schützt vor Verlust, z. B. beim Löschen der Browserdaten oder Gerätewechsel.">
          <${Row} href="#/konten"><span class="row-icon">💾</span><span class="grow">${lastBackup ? `Letzte Sicherung am ${fmtDateLong(lastBackup)}` : 'Noch keine Sicherung erstellt'}</span><//>
        <//>`}

      <${Section} header="Letzte Umsätze">
        ${recent.map((t) => html`<${TransactionRow} t=${t} />`)}
        <${Row} href="#/umsaetze"><span class="grow link-text">Alle Umsätze</span><//>
      <//>
    <//>`;
}
