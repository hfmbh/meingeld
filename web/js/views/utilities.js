import { html, useState } from '../lib.js';
import { Bars, ContractIcon, Empty, Page, Row, Section } from '../components.js';
import { category, interval, utilityKind } from '../logic/categories.js';
import { contractActive, contractMonthly, isIncluded, isUtilityContract, state, transactionsOfContract } from '../store.js';
import { link, openSheet } from '../ui.js';
import { euro, fmtDate, monthName, sum, today, yearOf } from '../util.js';
import { ContractEditor } from './contracts.js';
import { ReceiptCaptureButton } from './receipts.js';
import { TransactionRow } from './transactions.js';

const PALETTE = ['#e6b800', '#ff9500', '#32ade6', '#34c759', '#af52de', '#ff3b30', '#5856d6', '#a2845e', '#00c7be', '#8e8e93'];

/** Wohn- und Nebenkosten eines Jahres: Abschläge, Abrechnungen, Nachzahlungen und Guthaben. */
export function Utilities() {
  const [year, setYear] = useState(yearOf(today()));
  // Kaltmiete zählt nicht zu den Nebenkosten; Hausgeld/Betriebskosten (mit Nebenkostenart) schon
  const contracts = state.contracts.filter((c) => isUtilityContract(c))
    .sort((a, b) => contractMonthly(b) - contractMonthly(a));
  const ids = new Set(contracts.map((c) => c.id));
  const paid = (c) => -sum(transactionsOfContract(c.id).filter((t) => yearOf(t.date) === year).map((t) => t.amount));
  const kindOf = (c) => utilityKind(c.utilityKind)?.name || category(c.category).name;

  const statements = state.receipts.filter((r) => {
    const isUtility = r.kind === 'annualStatement' || r.utilityKind || (r.contractId && ids.has(r.contractId));
    const date = r.periodEnd || r.documentDate || r.createdAt.slice(0, 10);
    return isUtility && yearOf(date) === year;
  }).sort((a, b) => ((a.periodEnd || a.documentDate || '') < (b.periodEnd || b.documentDate || '') ? 1 : -1));

  const unassigned = state.transactions.filter((t) => isIncluded(t) && !t.contractId && t.category === 'nebenkosten' && yearOf(t.date) === year && t.amount < 0)
    .sort((a, b) => (a.date < b.date ? 1 : -1));

  // Monatsdiagramm, gestapelt nach Art
  const kinds = [...new Set(contracts.map(kindOf))];
  const color = (kind) => PALETTE[kinds.indexOf(kind) % PALETTE.length];
  const columns = Array.from({ length: 12 }, (_, i) => {
    const m = String(i + 1).padStart(2, '0');
    const byKind = {};
    for (const c of contracts) {
      for (const t of transactionsOfContract(c.id)) {
        if (t.amount < 0 && t.date.startsWith(`${year}-${m}`)) byKind[kindOf(c)] = (byKind[kindOf(c)] || 0) - t.amount;
      }
    }
    return { label: monthName(i + 1).slice(0, 1), parts: Object.entries(byKind).map(([k, v]) => ({ label: k, value: v, color: color(k) })) };
  });
  const hasChart = columns.some((c) => c.parts.length);

  const totalPaid = sum(contracts.map(paid));
  const settlement = sum(statements.map((r) => r.amount || 0));
  const monthly = sum(contracts.filter(contractActive).map(contractMonthly));

  return html`
    <${Page} title="Nebenkosten" backTo=""
      actions=${html`<button class="icon-btn" aria-label="Vertrag anlegen" onClick=${() => openSheet(ContractEditor, { prefill: { category: 'nebenkosten' } })}>＋</button>`}>
      <${Section}>
        <div class="row month-picker">
          <button class="link" aria-label="Vorheriges Jahr" onClick=${() => setYear(year - 1)}>‹</button>
          <strong>${year}</strong>
          <button class="link" aria-label="Nächstes Jahr" disabled=${year >= yearOf(today())} onClick=${() => setYear(year + 1)}>›</button>
        </div>
        <div class="row tiles">
          <div class="tile"><span class="muted small">Bezahlt ${year}</span><b>${euro(totalPaid)}</b></div>
          <div class="tile"><span class="muted small">Aktuell / Monat</span><b>${euro(monthly)}</b></div>
        </div>
        ${statements.length > 0 && html`
          <div class="row tiles">
            <div class="tile"><span class="muted small">${settlement >= 0 ? 'Nachzahlungen aus Abrechnungen' : 'Guthaben aus Abrechnungen'}</span>
              <b class=${settlement > 0 ? 'negative' : 'positive'}>${euro(Math.abs(settlement))}</b></div>
          </div>`}
      <//>

      ${hasChart && html`
        <${Section} header="Zahlungen pro Monat">
          <div class="row"><${Bars} columns=${columns} /></div>
          <div class="row legend">${kinds.map((k) => html`<span><i style=${{ background: color(k) }}></i>${k}</span>`)}</div>
        <//>`}

      ${!contracts.length ? html`
        <${Empty} icon="🏠" title="Keine Nebenkosten-Verträge"
          text="Lege Verträge für Strom, Gas, Wasser, Müll, Grundsteuer, Hausgeld oder Betriebskosten an – oder fotografiere eine Jahresabrechnung und lege den Vertrag direkt daraus an.">
          <button class="btn primary" onClick=${() => openSheet(ContractEditor, { prefill: { category: 'nebenkosten' } })}>Vertrag anlegen</button>
        <//>` : html`
        <${Section} header="Verträge" footer=${`Bezahlt = alle ${year} zugeordneten Abbuchungen (Abschläge, Nachzahlungen, abzüglich Erstattungen).`}>
          ${contracts.map((c) => html`
            <${Row} href=${link('vertrag', c.id)}>
              <${ContractIcon} contract=${c} size=${32} />
              <span class="grow ellipsis"><span class="ellipsis">${c.name}</span><span class="muted small">${euro(c.amount)} ${interval(c.interval).name}</span></span>
              <span class="right"><span class="num">${euro(paid(c))}</span><br /><span class="muted small">bezahlt</span></span>
            <//>`)}
        <//>`}

      <${Section} header="Abrechnungen">
        ${!statements.length && html`<div class="row muted">Keine Abrechnungen für ${year}.</div>`}
        ${statements.map((r) => html`
          <${Row} href=${link('beleg', r.id)}>
            <span class="grow ellipsis">
              <span class="ellipsis">${r.title}</span>
              ${r.periodStart && r.periodEnd && html`<span class="muted small">${fmtDate(r.periodStart)} – ${fmtDate(r.periodEnd)}</span>`}
              ${r.newInstallment && html`<span class="muted small">Neuer Abschlag: ${euro(r.newInstallment)}</span>`}
            </span>
            ${r.amount !== null && r.amount !== undefined && html`
              <span class="right"><span class="num ${r.amount > 0 ? 'negative' : 'positive'}">${euro(Math.abs(r.amount))}</span><br />
              <span class="muted small">${r.amount > 0 ? 'Nachzahlung' : 'Guthaben'}</span></span>`}
          <//>`)}
        <${ReceiptCaptureButton} label="📷 Abrechnung fotografieren" />
      <//>

      ${unassigned.length > 0 && html`
        <${Section} header=${`Ohne Vertrag (${unassigned.length})`} footer="Diese Zahlungen sind als Nebenkosten eingeordnet, aber noch keinem Vertrag zugeordnet. Öffne eine Zahlung, um sie zuzuordnen oder einen Vertrag daraus anzulegen.">
          ${unassigned.slice(0, 10).map((t) => html`<${TransactionRow} t=${t} />`)}
        <//>`}
    <//>`;
}
