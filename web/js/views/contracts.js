import { html, useState } from '../lib.js';
import { Amount, ContractIcon, Empty, Labeled, Page, Row, Section, Select, Sheet, TextInput, AmountInput, DateInput, Toggle, CategoryIcon, ProgressBar } from '../components.js';
import { CATEGORIES, INTERVALS, UTILITY_KINDS, category, interval, utilityKind } from '../logic/categories.js';
import { detect } from '../logic/detector.js';
import { detectUtility } from '../logic/invoice.js';
import { AccountSwitch, contractInSelection, inSelection, selectedAccountId } from './account-filter.js';
import { evaluate, deadlineSoon } from '../logic/terms.js';
import {
  assignContractManually, autoAssign, contractActive, contractById, contractMonthly, contractTerms, deleteContract, isIncluded, nextPayment,
  receiptsOfContract, saveContract, setting, setSetting, state, transactionsOfContract,
} from '../store.js';
import { back, confirmDestructive, link, openSheet, toast } from '../ui.js';
import { addMonths, euro, fmtDate, fmtDateLong, monthsText, parseInputNumber, sum, today, yearOf } from '../util.js';
import { loanStatus as privateLoanStatus } from '../logic/loans.js';
import { loans } from './loans.js';

/** Kennzahlen eines Ratenkredits: bezahlte Raten, Restschuld, letzte Rate. */
export function loanStatus(c) {
  if (c.category !== 'kredite') return null;
  const payments = transactionsOfContract(c.id).filter((t) => t.amount < 0);
  const paidByPayments = -sum(payments.map((t) => t.amount));
  const now = today();

  // Mit Tilgungsplan: Restschuld und Termine direkt aus dem Plan
  if (c.schedule?.length) {
    const rows = c.schedule;
    const past = rows.filter((r) => r.date <= now);
    const future = rows.filter((r) => r.date > now);
    const regular = rows[0].payment;
    const last = rows[rows.length - 1];
    const opening = rows[0].balance + rows[0].principal;
    return {
      fromSchedule: true,
      // Laut Plan bezahlt (zugeordnete Zahlungen können unvollständig sein, z. B. Raten von einem anderen Konto)
      paid: sum(past.map((r) => r.payment)),
      paidCount: past.length,
      count: rows.length,
      total: sum(rows.map((r) => r.payment)),
      remaining: past.length ? past[past.length - 1].balance : opening,
      stillToPay: sum(future.map((r) => r.payment)),
      interestTotal: sum(rows.map((r) => r.interest || 0)),
      next: future[0] || null,
      firstRate: rows[0].date,
      lastRate: last.date,
      finalRate: Math.abs(last.payment - regular) > 0.01 ? last.payment : null,
    };
  }

  const count = c.installmentsCount || null;
  const final = c.finalRateAmount || null;
  const byRates = count && c.amount ? c.amount * (count - (final ? 1 : 0)) + (final || 0) : null;
  // Eingetragener Gesamtbetrag nur, wenn er zu den Raten passt (±20 %) – sonst ist er vermutlich falsch erkannt
  const totalPlausible = c.loanTotal && (!byRates || Math.abs(c.loanTotal - byRates) / byRates <= 0.2);
  const total = totalPlausible ? c.loanTotal : byRates;
  const paidCount = Math.min(payments.length, count || payments.length);
  let remaining = null;
  if (count && c.amount) {
    const open = Math.max(0, count - paidCount);
    remaining = final && open > 0 ? (open - 1) * c.amount + final : open * c.amount;
  }
  if (totalPlausible) remaining = Math.max(0, c.loanTotal - paidByPayments);
  // Erste Rate: eingetragen oder früheste zugeordnete Zahlung
  const firstRate = c.startDate || (payments.length ? payments[payments.length - 1].date : null);
  return {
    paid: paidByPayments, paidCount, count, total, remaining, firstRate, finalRate: final,
    totalIgnored: !!c.loanTotal && !totalPlausible,
    computedTotal: !totalPlausible && !!byRates,
    lastRate: firstRate && count ? addMonths(firstRate, count - 1) : null,
  };
}

/** Kreditdaten aus einem Dokument (Vertrag/Tilgungsplan) in einen Vertrag übernehmen. Leere Felder werden ergänzt. */
export function applyLoanToContract(contract, loan, numbers = {}) {
  const patch = { category: 'kredite', interval: 'monthly', renewalMonths: 0, noticePeriodMonths: 0 };
  if (loan.installment) patch.amount = loan.installment;
  if (loan.installmentsCount) { patch.installmentsCount = loan.installmentsCount; patch.minimumTermMonths = loan.installmentsCount; }
  if (loan.total) patch.loanTotal = loan.total;
  if (loan.firstRate) patch.startDate = loan.firstRate;
  if (loan.finalRate?.amount) patch.finalRateAmount = loan.finalRate.amount;
  if (loan.interestRate !== null && loan.interestRate !== undefined) patch.interestRate = loan.interestRate;
  if (loan.schedule?.length) patch.schedule = loan.schedule;
  if (!contract.provider && loan.lender) patch.provider = loan.lender;
  for (const key of ['contractNumber', 'customerNumber', 'mandateReference', 'creditorId']) {
    if (!contract[key] && numbers[key]) patch[key] = numbers[key];
  }
  saveContract(patch, contract);
}

import { ReceiptCaptureButton, ReceiptRow } from './receipts.js';

const TERM_OPTIONS = [0, 1, 3, 6, 12, 18, 24, 36, 48, 60];
const RENEWAL_OPTIONS = [0, 1, 3, 6, 12, 24];
const NOTICE_OPTIONS = [0, 1, 2, 3, 6, 12];

function termsSubtitle(terms) {
  switch (terms.status) {
    case 'running': return `bis ${fmtDate(terms.periodEnd)}`;
    case 'ending': return `endet ${fmtDate(terms.periodEnd)}`;
    case 'ended': return `beendet ${fmtDate(terms.periodEnd)}`;
    case 'anytime': return 'jederzeit kündbar';
    default: return null;
  }
}

export function ContractRow({ c, onClick }) {
  const terms = contractTerms(c);
  const receipts = receiptsOfContract(c.id).length;
  const loan = loanStatus(c);
  const income = category(c.category).income;
  const next = income ? nextPayment(c) : null;
  const sub = income ? [interval(c.interval).name, next && `nächste ${fmtDate(next)}`, c.salaryCalculator && 'aus dem Gehaltsrechner'].filter(Boolean).join(' · ') : (loan
    ? [loan.count ? `Rate ${Math.min(loan.paidCount, loan.count)} von ${loan.count}` : 'Kredit', loan.remaining !== null && `Restschuld ${euro(loan.remaining)}`]
    : [interval(c.interval).name, c.contractNumber && `Nr. ${c.contractNumber}`, termsSubtitle(terms)]).filter(Boolean).join(' · ');
  return html`
    <${Row} href=${onClick ? undefined : link('vertrag', c.id)} onClick=${onClick}>
      <${ContractIcon} contract=${c} />
      <span class="grow ellipsis"><span class="ellipsis">${c.name}</span><span class="muted small ellipsis">${sub}</span></span>
      <span class="right"><span class=${`num ${income ? 'positive' : ''}`}>${income ? '+' : ''}${euro(c.amount)}</span>${receipts > 0 && html`<br /><span class="muted small">📎 ${receipts}</span>`}</span>
    <//>`;
}

export function TermsSummary({ terms }) {
  switch (terms.status) {
    case 'running': {
      const soon = deadlineSoon(terms, 60);
      return html`
        <${Labeled} label="Läuft bis" value=${fmtDateLong(terms.periodEnd)} />
        <${Labeled} label="Kündigen bis"><span class=${soon ? 'warning strong' : ''}>${fmtDateLong(terms.cancelBy)}</span><//>`;
    }
    case 'anytime':
      return html`<${Labeled} label="Kündbar" value="jederzeit" /><${Labeled} label="Frühestes Ende" value=${fmtDateLong(terms.periodEnd)} />`;
    case 'ending':
      return html`<${Labeled} label="Endet am" value=${fmtDateLong(terms.periodEnd)} />`;
    case 'ended':
      return html`<${Labeled} label="Beendet am" value=${fmtDateLong(terms.periodEnd)} />`;
    default:
      return html`<div class="row muted small">Trage den Vertragsbeginn ein, um Laufzeitende und Kündigungstermin zu berechnen.</div>`;
  }
}

// ---------- Liste ----------

export function ContractsList() {
  const dismissed = new Set(setting('dismissedSuggestions', []));
  const accountId = selectedAccountId();
  const mine = state.contracts.filter((c) => contractInSelection(c, accountId));
  const activeAll = mine.filter(contractActive);
  // Einnahmen (z. B. Gehalt) sind keine Fixkosten: eigener Abschnitt, nicht in der Summe
  const incomes = activeAll.filter((c) => category(c.category).income);
  const active = activeAll.filter((c) => !category(c.category).income);
  const ended = mine.filter((c) => !contractActive(c));
  const free = state.transactions.filter((t) => inSelection(t, accountId) && !t.contractId);
  const suggestions = detect(free).filter((s) => !dismissed.has(s.key));
  const deadlines = active.map((c) => ({ c, terms: contractTerms(c) })).filter(({ terms }) => deadlineSoon(terms, 60))
    .sort((a, b) => (a.terms.cancelBy < b.terms.cancelBy ? -1 : 1));

  const groups = Object.entries(active.reduce((acc, c) => ({ ...acc, [c.category]: [...(acc[c.category] || []), c] }), {}))
    .map(([cat, items]) => ({ cat, items: items.sort((a, b) => contractMonthly(b) - contractMonthly(a)), total: sum(items.map(contractMonthly)) }))
    .sort((a, b) => b.total - a.total);

  const openReceipts = state.receipts.filter((r) => !r.contractId || (!r.transactionId && r.kind !== 'contract')).length;
  const dismiss = (s) => setSetting('dismissedSuggestions', [...dismissed, s.key]);
  const adopt = (s) => openSheet(ContractEditor, {
    prefill: {
      name: s.plate ? `${s.name} ${s.plate}` : s.ref ? `${s.name} ${s.ref}` : s.name, provider: s.name, category: s.category, amount: s.lastAmount, interval: s.interval,
      utilityKind: detectUtility(`${s.name} ${s.purpose || ''}`), accountId, plate: s.plate || '', contractNumber: s.ref && suggestions.filter((x) => x.ref === s.ref).length === 1 ? s.ref : '',
    },
    paymentIds: s.paymentIds,
  });

  return html`
    <${Page} title="Verträge" actions=${html`<button class="icon-btn" aria-label="Vertrag anlegen" onClick=${() => openSheet(ContractEditor, { prefill: { accountId } })}>＋</button>`}>
      <${AccountSwitch} />
      <${Section}>
        <${Row} href="#/darlehen"><span class="row-icon">🤝</span><span class="grow">Private Darlehen${loans().length ? html`<br /><span class="muted small">noch offen ${euro(loans().reduce((a, l) => a + privateLoanStatus(l, today()).rest, 0))}</span>` : ''}</span><span class="muted">${loans().length || ''}</span><//>
        <${Row} href="#/belege"><span class="row-icon">🧾</span><span class="grow">Belege & Rechnungen${openReceipts > 0 ? html`<br /><span class="muted small">${openReceipts} noch zuzuordnen</span>` : ''}</span><span class="muted">${state.receipts.length || ''}</span><//>
      <//>
      ${accountId && state.contracts.length > 0 && !mine.length && !suggestions.length && html`
        <${Section}><div class="row muted">Keine Verträge für dieses Konto. Im Vertrag unter Kosten → Konto lässt sich das Konto festlegen.</div><//>`}
      ${!state.contracts.length && !suggestions.length && html`
        <${Empty} icon="📄" title="Noch keine Verträge"
          text="Lege Verträge mit Vertragsnummer, Laufzeit und Kündigungsfrist an. Zahlungen und Rechnungen werden dann automatisch zugeordnet.">
          <button class="btn primary" onClick=${() => openSheet(ContractEditor, {})}>Vertrag anlegen</button>
        <//>`}

      ${active.length > 0 && html`
        <${Section}>
          <div class="row split">
            <span class="stack"><span class="muted small">Fixkosten pro Monat</span><span class="big-number">${euro(sum(active.map(contractMonthly)))}</span></span>
            <span class="stack right"><span class="muted small">pro Jahr</span><b class="num">${euro(sum(active.map(contractMonthly)) * 12)}</b></span>
          </div>
          <${Row} href="#/nebenkosten"><span class="row-icon">🏠</span><span class="grow">Nebenkosten-Übersicht</span><//>
        <//>`}

      ${deadlines.length > 0 && html`
        <${Section} header="Kündigungsfrist läuft bald ab" footer="Ohne Kündigung verlängern sich diese Verträge automatisch.">
          ${deadlines.map(({ c, terms }) => html`
            <${Row} href=${link('vertrag', c.id)}>
              <span class="row-icon">⚠️</span>
              <span class="grow">${c.name}<br /><span class="warning small">kündigen bis ${fmtDateLong(terms.cancelBy)}</span></span>
            <//>`)}
        <//>`}

      ${groups.map((g) => html`
        <${Section} header=${html`<span class="split"><span>${category(g.cat).name}</span><span class="num">${euro(g.total)} / Monat</span></span>`}>
          ${g.items.map((c) => html`<${ContractRow} c=${c} />`)}
        <//>`)}

      ${incomes.length > 0 && html`
        <${Section} header=${html`<span class="split"><span>Einnahmen</span><span class="num positive">+${euro(sum(incomes.map(contractMonthly)))} / Monat</span></span>`}>
          ${incomes.map((c) => html`<${ContractRow} c=${c} />`)}
        <//>`}

      ${suggestions.length > 0 && html`
        <${Section} header="Erkannte wiederkehrende Zahlungen" footer="Tippe auf ＋, um daraus einen Vertrag zu machen und Laufzeit und Vertragsnummer zu ergänzen.">
          ${suggestions.map((s) => html`
            <div class="row">
              <${CategoryIcon} id=${s.category} size=${32} />
              <span class="grow ellipsis"><span class="ellipsis">${s.name}${s.plate ? ` · 🚗 ${s.plate}` : ''}${s.ref ? ` · Nr. ${s.ref}` : ''}</span><span class="muted small">${s.standingOrder ? 'Dauerauftrag · ' : ''}${interval(s.interval).name} · ${s.paymentIds.length} Zahlungen · ${euro(s.lastAmount)}</span></span>
              <button class="icon-btn small" aria-label="Ausblenden" title="Kein Vertrag" onClick=${() => dismiss(s)}>✕</button>
              <button class="icon-btn" aria-label=${`${s.name} als Vertrag anlegen`} onClick=${() => adopt(s)}>＋</button>
            </div>`)}
        <//>`}

      ${dismissed.size > 0 && html`<p class="center"><button class="link small" onClick=${() => setSetting('dismissedSuggestions', [])}>Ausgeblendete Vorschläge wieder zeigen</button></p>`}

      ${ended.length > 0 && html`<${Section} header="Beendete Verträge">${ended.map((c) => html`<${ContractRow} c=${c} />`)}<//>`}
    <//>`;
}

// ---------- Details ----------

export function ContractDetail({ id }) {
  const c = contractById(id);
  const [showAll, setShowAll] = useState(false);
  if (!c) return html`<${Page} title="Vertrag" backTo="vertraege"><${Empty} icon="🤷" title="Vertrag nicht gefunden" /><//>`;
  const terms = contractTerms(c);
  const payments = transactionsOfContract(c.id);
  const receipts = receiptsOfContract(c.id).sort((a, b) => ((a.documentDate || a.createdAt) < (b.documentDate || b.createdAt) ? 1 : -1));
  const year = yearOf(today());
  const paidThisYear = -sum(payments.filter((t) => yearOf(t.date) === year).map((t) => t.amount));
  const next = nextPayment(c);
  const u = utilityKind(c.utilityKind);
  const loan = loanStatus(c);

  const findPayments = () => {
    const before = payments.length;
    autoAssign();
    const after = transactionsOfContract(c.id).length;
    toast(after > before ? `${after - before} Zahlungen zugeordnet` : 'Keine weiteren passenden Zahlungen gefunden');
  };

  const remove = async () => {
    if (await confirmDestructive(`Vertrag „${c.name}“ löschen? Zahlungen und Belege bleiben erhalten.`, 'Löschen')) {
      back('vertraege');
      setTimeout(() => deleteContract(c), 50);
    }
  };

  return html`
    <${Page} title=${c.name} large=${false} backTo="vertraege"
      actions=${html`<button class="link" onClick=${() => openSheet(ContractEditor, { contract: c })}>Bearbeiten</button>`}>
      <${Section}>
        <div class="row stack center">
          <${ContractIcon} contract=${c} size=${56} />
          <b>${c.name}</b>
          ${c.provider && html`<span class="muted">${c.provider}</span>`}
          <span class="big-number">${euro(c.amount)}</span>
          <span class="muted small">${interval(c.interval).name}</span>
        </div>
      <//>

      ${loan && html`
        <${Section} header=${loan.fromSchedule ? 'Kredit (laut Tilgungsplan)' : 'Kredit'} footer=${loan.totalIgnored
          ? `Der eingetragene Gesamtbetrag (${euro(c.loanTotal)}) passt nicht zu ${loan.count} Raten à ${euro(c.amount)} und wird ignoriert. Unter „Bearbeiten“ korrigieren.`
          : !loan.count ? 'Trage unter „Bearbeiten“ die Anzahl der Raten ein oder lade den Tilgungsplan als Beleg hoch.' : null}>
          ${loan.remaining !== null && html`<${Labeled} label=${loan.fromSchedule ? 'Restschuld (offener Betrag)' : 'Restschuld'}><b class="num">${euro(loan.remaining)}</b><//>`}
          ${loan.fromSchedule && html`<${Labeled} label="Noch zu zahlen (inkl. Zinsen)" value=${euro(loan.stillToPay)} />`}
          ${loan.total !== null && html`<${Labeled} label=${loan.computedTotal ? 'Zurückzuzahlen (aus den Raten)' : 'Zurückzuzahlen gesamt'} value=${euro(loan.total)} />`}
          <${Labeled} label="Bereits bezahlt" value=${euro(loan.paid)} />
          ${loan.total && html`<div class="row"><${ProgressBar} ratio=${loan.fromSchedule ? loan.paidCount / loan.count : loan.paid / loan.total} color="var(--green)" /></div>`}
          ${loan.count && html`<${Labeled} label="Raten" value=${`${Math.min(loan.paidCount, loan.count)} von ${loan.count} ${loan.fromSchedule ? 'fällig gewesen' : 'bezahlt'}`} />`}
          ${loan.next && html`<${Labeled} label="Nächste Rate" value=${`${euro(loan.next.payment)} am ${fmtDate(loan.next.date)}`} />`}
          ${loan.firstRate && html`<${Labeled} label="Erste Rate" value=${fmtDateLong(loan.firstRate)} />`}
          ${loan.lastRate && html`<${Labeled} label="Letzte Rate" value=${fmtDateLong(loan.lastRate)} />`}
          ${loan.finalRate && html`<${Labeled} label="Schlussrate" value=${euro(loan.finalRate)} />`}
          ${loan.interestTotal > 0 && html`<${Labeled} label="Zinsen / Profit gesamt" value=${euro(loan.interestTotal)} />`}
          ${c.interestRate !== null && c.interestRate !== undefined && html`<${Labeled} label="Zins / Profitrate" value=${`${String(c.interestRate).replace('.', ',')} %`} />`}
          ${c.schedule?.length > 0 && html`
            <details class="row">
              <summary>Tilgungsplan anzeigen</summary>
              <table class="plan">
                <thead><tr><th>Nr.</th><th>Fällig</th><th>Rate</th><th>Zins</th><th>Rest</th></tr></thead>
                <tbody>${c.schedule.map((r, i) => html`
                  <tr class=${r.date <= today() ? 'past' : ''}><td>${i + 1}</td><td>${fmtDate(r.date)}</td><td>${euro(r.payment)}</td><td>${euro(r.interest || 0)}</td><td>${euro(r.balance)}</td></tr>`)}
                </tbody>
              </table>
            </details>`}
        <//>`}

      <${Section} header="Vertragsdaten" footer=${!c.contractNumber && !c.customerNumber ? 'Tipp: Mit Vertrags- oder Kundennummer werden Zahlungen und Rechnungen zuverlässiger zugeordnet.' : null}>
        ${c.contractNumber && html`<${Labeled} label="Vertragsnummer"><span class="mono selectable">${c.contractNumber}</span><//>`}
        ${c.customerNumber && html`<${Labeled} label="Kundennummer"><span class="mono selectable">${c.customerNumber}</span><//>`}
        ${c.iban && html`<${Labeled} label="IBAN Anbieter"><span class="mono selectable">${c.iban}</span><//>`}
        ${c.mandateReference && html`<${Labeled} label="Mandatsreferenz"><span class="mono selectable">${c.mandateReference}</span><//>`}
        ${c.creditorId && html`<${Labeled} label="Gläubiger-ID"><span class="mono selectable">${c.creditorId}</span><//>`}
        <${Labeled} label="Kategorie" value=${category(c.category).name} />
        ${u && html`<${Labeled} label="Nebenkostenart" value=${u.name} />`}
      <//>

      ${!loan && html`<${Section} header="Laufzeit">
        ${c.startDate && html`<${Labeled} label="Beginn" value=${fmtDateLong(c.startDate)} />`}
        <${Labeled} label="Mindestlaufzeit" value=${monthsText(c.minimumTermMonths || 0)} />
        <${Labeled} label="Verlängerung" value=${(c.renewalMonths ?? 1) === 0 ? 'endet automatisch' : monthsText(c.renewalMonths ?? 1)} />
        <${Labeled} label="Kündigungsfrist" value=${monthsText(c.noticePeriodMonths ?? 1)} />
        ${c.cancelled && html`<div class="row positive">✓ Gekündigt</div>`}
        <${TermsSummary} terms=${terms} />
        ${contractActive(c) && !c.cancelled && html`
          <${Row} onClick=${() => openSheet(CancellationLetter, { contract: c })}><span class="row-icon">✉️</span><span class="grow">Kündigungsschreiben erstellen</span><//>`}
      <//>`}

      <${Section} header="Kosten">
        <${Labeled} label="Pro Monat" value=${euro(contractMonthly(c))} />
        <${Labeled} label="Pro Jahr" value=${euro(contractMonthly(c) * 12)} />
        <${Labeled} label=${`Bezahlt ${year}`} value=${euro(paidThisYear)} />
        ${next && html`<${Labeled} label="Nächste Zahlung" value=${fmtDateLong(next)} />`}
      <//>

      <${Section} header=${`Zahlungen (${payments.length})`}>
        ${!payments.length && html`<div class="row muted">Noch keine Zahlungen zugeordnet.</div>`}
        ${(showAll ? payments : payments.slice(0, 6)).map((t) => html`
          <div class="row-with-action">
            <${Row} href=${link('umsatz', t.id)}>
              <span class="grow ellipsis"><span>${fmtDate(t.date)}${t.contractManual ? '' : html` <span class="muted small">· automatisch</span>`}</span><span class="muted small ellipsis">${t.purpose || ''}</span></span>
              ${state.receipts.some((r) => r.transactionId === t.id) && html`<span class="muted">📎</span>`}
              <${Amount} value=${t.amount} />
            <//>
            <button class="icon-btn small" aria-label="Nicht zu diesem Vertrag" title="Nicht zu diesem Vertrag" onClick=${() => {
              assignContractManually(t, null);
              toast('Zahlung entfernt – sie wird diesem Vertrag nicht mehr zugeordnet');
            }}>✕</button>
          </div>`)}
        ${payments.length > 6 && html`<${Row} onClick=${() => setShowAll(!showAll)} chevron=${false}><span class="grow link-text">${showAll ? 'Weniger anzeigen' : `Alle ${payments.length} Zahlungen anzeigen`}</span><//>`}
        <${Row} onClick=${findPayments} chevron=${false}><span class="grow link-text">🪄 Passende Zahlungen suchen</span><//>
      <//>

      <${Section} header=${`Belege (${receipts.length})`}>
        ${receipts.map((r) => html`<${ReceiptRow} r=${r} />`)}
        <${ReceiptCaptureButton} preset=${{ contractId: c.id }} label="＋ Rechnung / Dokument hinzufügen" />
      <//>

      ${c.note && html`<${Section} header="Notiz"><div class="row pre">${c.note}</div><//>`}

      <${Section}>
        <${Row} onClick=${remove} chevron=${false}><span class="grow danger">Vertrag löschen</span><//>
      <//>
    <//>`;
}

// ---------- Editor ----------

const VEHICLE_CATEGORIES = ['mobilitaet', 'versicherungen', 'steuern'];

const emptyContract = {
  name: '', provider: '', category: 'sonstiges', utilityKind: null, contractNumber: '', customerNumber: '', iban: '', keywords: '',
  mandateReference: '', creditorId: '', loanTotal: null, installmentsCount: null, interestRate: null, finalRateAmount: null, schedule: null,
  amount: null, interval: 'monthly', startDate: null, minimumTermMonths: 0, renewalMonths: 1, noticePeriodMonths: 1, endDate: null,
  cancelled: false, note: '', accountId: null, plate: '',
};

/** Vertrag anlegen/bearbeiten. Ergebnis (close): die Vertrags-ID. */
export function ContractEditor({ close, contract, prefill, paymentIds = [] }) {
  const [c, setC] = useState(() => ({ ...emptyContract, ...(prefill || {}), ...(contract || {}) }));
  const set = (patch) => setC((old) => {
    const next = { ...old, ...patch };
    if (patch.category === 'nebenkosten' && !old.utilityKind) next.utilityKind = detectUtility(`${old.name} ${old.provider}`);
    return next;
  });
  const preview = evaluate(c);
  const trim = (v) => (v && String(v).trim()) || null;

  const save = () => {
    const data = {
      name: c.name.trim(), provider: trim(c.provider), category: c.category, utilityKind: c.utilityKind || null,
      contractNumber: trim(c.contractNumber), customerNumber: trim(c.customerNumber),
      mandateReference: trim(c.mandateReference), creditorId: trim(c.creditorId)?.replace(/\s/g, '').toUpperCase() || null,
      loanTotal: c.category === 'kredite' ? c.loanTotal ?? null : null,
      installmentsCount: c.category === 'kredite' && c.installmentsCount ? Number(c.installmentsCount) : null,
      interestRate: c.category === 'kredite' ? c.interestRate ?? null : null,
      finalRateAmount: c.category === 'kredite' ? c.finalRateAmount ?? null : null,
      schedule: c.category === 'kredite' || (c.category === 'gehalt' && c.salaryCalculator) ? c.schedule ?? null : null,
      iban: trim(c.iban)?.replace(/\s/g, '').toUpperCase() || null, keywords: trim(c.keywords),
      amount: Math.abs(c.amount || 0), interval: c.interval, startDate: c.startDate || null,
      minimumTermMonths: Number(c.minimumTermMonths), renewalMonths: Number(c.renewalMonths), noticePeriodMonths: Number(c.noticePeriodMonths),
      endDate: c.endDate || null, cancelled: !!c.endDate && !!c.cancelled, note: trim(c.note), accountId: c.accountId || null,
      plate: trim(c.plate)?.toUpperCase() || null,
    };
    // Ratenkredit: endet automatisch nach der letzten Rate, keine Kündigung nötig
    if (data.category === 'kredite' && data.installmentsCount) {
      Object.assign(data, { interval: 'monthly', minimumTermMonths: data.installmentsCount, renewalMonths: 0, noticePeriodMonths: 0 });
    }
    const saved = saveContract(data, contract || null, paymentIds);
    close(saved.id);
  };

  return html`
    <${Sheet} title=${contract ? 'Vertrag bearbeiten' : 'Neuer Vertrag'} close=${() => close(undefined)} onSave=${save} saveDisabled=${!c.name.trim()}>
      <${Section}>
        <${TextInput} label="Bezeichnung" placeholder="z. B. Strom, Handyvertrag" value=${c.name} onInput=${(v) => set({ name: v })} />
        <${TextInput} label="Anbieter" placeholder="z. B. Stadtwerke München" value=${c.provider} onInput=${(v) => set({ provider: v })} />
        <${Select} label="Kategorie" value=${c.category} onChange=${(v) => set({ category: v })} options=${CATEGORIES.map((x) => ({ value: x.id, label: `${x.icon} ${x.name}` }))} />
        <${Select} label="Nebenkostenart" value=${c.utilityKind} allowNone onChange=${(v) => set({ utilityKind: v })} options=${UTILITY_KINDS.map((u) => ({ value: u.id, label: `${u.icon} ${u.name}` }))} />
      <//>
      <${Section} header="Kosten">
        <${AmountInput} label="Betrag" value=${c.amount} onChange=${(v) => set({ amount: v })} />
        <${Select} label="Rhythmus" value=${c.interval} onChange=${(v) => set({ interval: v })} options=${INTERVALS.map((i) => ({ value: i.id, label: i.name }))} />
        ${state.accounts.length > 1 && html`<${Select} label="Konto" value=${c.accountId} allowNone noneLabel="Automatisch" onChange=${(v) => set({ accountId: v })} options=${state.accounts.map((a) => ({ value: a.id, label: a.name }))} />`}
        ${c.amount > 0 && html`<${Labeled} label="pro Monat" value=${euro(c.amount * interval(c.interval).monthlyFactor)} />`}
      <//>
      <${Section} header="Vertragsdaten" footer="Diese Angaben werden in Verwendungszwecken und auf Rechnungen gesucht, um Zahlungen und Belege automatisch zuzuordnen. Mehrere Suchbegriffe mit Komma trennen.">
        <${TextInput} label="Vertragsnummer" value=${c.contractNumber} onInput=${(v) => set({ contractNumber: v })} />
        ${(VEHICLE_CATEGORIES.includes(c.category) || c.plate) && html`<${TextInput} label="Kennzeichen" placeholder="bei Kfz, z. B. AB-CD 123" value=${c.plate} onInput=${(v) => set({ plate: v })} />`}
        <${TextInput} label="Kundennummer" value=${c.customerNumber} onInput=${(v) => set({ customerNumber: v })} />
        <${TextInput} label="IBAN Anbieter" value=${c.iban} onInput=${(v) => set({ iban: v })} />
        <${TextInput} label="Mandatsreferenz" placeholder="bei Lastschrift" value=${c.mandateReference} onInput=${(v) => set({ mandateReference: v })} />
        <${TextInput} label="Gläubiger-ID" placeholder="bei Lastschrift" value=${c.creditorId} onInput=${(v) => set({ creditorId: v })} />
        <${TextInput} label="Suchbegriffe" placeholder="optional" value=${c.keywords} onInput=${(v) => set({ keywords: v })} />
      <//>
${c.category === 'kredite' ? html`
      <${Section} header="Kredit" footer="Die Rate steht oben bei „Betrag“. Ein Ratenkredit endet automatisch nach der letzten Rate.">
        <${AmountInput} label="Zurückzuzahlen gesamt" value=${c.loanTotal} onChange=${(v) => set({ loanTotal: v })} />
        <${TextInput} label="Anzahl Raten" inputMode="numeric" value=${c.installmentsCount ?? ''} onInput=${(v) => set({ installmentsCount: parseInputNumber(v) })} />
        <${DateInput} label="Erste Rate" value=${c.startDate} onChange=${(v) => set({ startDate: v })} />
        ${c.startDate && c.installmentsCount > 0 && html`<${Labeled} label="Letzte Rate" value=${fmtDateLong(addMonths(c.startDate, c.installmentsCount - 1))} />`}
        <${AmountInput} label="Schlussrate (falls abweichend)" value=${c.finalRateAmount} onChange=${(v) => set({ finalRateAmount: v })} />
        <${AmountInput} label="Zins / Profitrate in %" value=${c.interestRate} onChange=${(v) => set({ interestRate: v })} />
        ${c.schedule?.length > 0 && html`<${Labeled} label="Tilgungsplan" value=${`${c.schedule.length} Raten hinterlegt`} />`}
      <//>` : html`
            <${Section} header="Laufzeit" footer="Seit März 2022 verlängern sich neue Verbraucherverträge nach der Mindestlaufzeit meist nur noch monatlich mit 1 Monat Kündigungsfrist.">
        <${DateInput} label="Vertragsbeginn" value=${c.startDate} onChange=${(v) => set({ startDate: v })} />
        <${Select} label="Mindestlaufzeit" value=${String(c.minimumTermMonths)} onChange=${(v) => set({ minimumTermMonths: Number(v) })} options=${TERM_OPTIONS.map((m) => ({ value: String(m), label: monthsText(m) }))} />
        <${Select} label="Verlängerung um" value=${String(c.renewalMonths)} onChange=${(v) => set({ renewalMonths: Number(v) })} options=${RENEWAL_OPTIONS.map((m) => ({ value: String(m), label: m === 0 ? 'endet automatisch' : monthsText(m) }))} />
        <${Select} label="Kündigungsfrist" value=${String(c.noticePeriodMonths)} onChange=${(v) => set({ noticePeriodMonths: Number(v) })} options=${NOTICE_OPTIONS.map((m) => ({ value: String(m), label: monthsText(m) }))} />
        <${DateInput} label="Festes Vertragsende" value=${c.endDate} onChange=${(v) => set({ endDate: v })} />
        ${c.endDate && html`<${Toggle} label="Bereits gekündigt" checked=${c.cancelled} onChange=${(v) => set({ cancelled: v })} />`}
        <${TermsSummary} terms=${preview} />
      <//>`}
      <${Section} header="Notiz">
        <${TextInput} multiline value=${c.note} placeholder="Notiz" onInput=${(v) => set({ note: v })} />
      <//>
    <//>`;
}

// ---------- Auswahl ----------

/** Ergebnis: Vertrags-ID, null (kein Vertrag) oder undefined (abgebrochen). */
export function ContractPicker({ close, selected, prefill }) {
  const createNew = async () => {
    const id = await openSheet(ContractEditor, { prefill });
    if (id) close(id);
  };
  return html`
    <${Sheet} title="Vertrag wählen" close=${() => close(undefined)}>
      <${Section}>
        <${Row} onClick=${() => close(null)} chevron=${false}><span class="grow">Kein Vertrag</span>${!selected && html`<span class="check">✓</span>`}<//>
        <${Row} onClick=${createNew} chevron=${false}><span class="grow link-text">＋ Neuen Vertrag anlegen</span><//>
      <//>
      <${Section}>
        ${state.contracts.slice().sort((a, b) => a.name.localeCompare(b.name, 'de')).map((c) => html`
          <div class="picker-row ${selected === c.id ? 'selected' : ''}"><${ContractRow} c=${c} onClick=${() => close(c.id)} /></div>`)}
      <//>
    <//>`;
}

// ---------- Kündigung ----------

export function CancellationLetter({ close, contract: c }) {
  const [name, setName] = useState(setting('ownName', ''));
  const [address, setAddress] = useState(setting('ownAddress', ''));
  const [toEnd, setToEnd] = useState(true);
  const terms = contractTerms(c);
  const endText = toEnd && terms.periodEnd
    ? `zum ${fmtDateLong(terms.periodEnd)}, hilfsweise zum nächstmöglichen Zeitpunkt`
    : 'zum nächstmöglichen Zeitpunkt';
  const numbers = [c.contractNumber && `Vertragsnummer: ${c.contractNumber}`, c.customerNumber && `Kundennummer: ${c.customerNumber}`].filter(Boolean);
  const sender = [name, address].filter(Boolean).join('\n');
  const letter = `${sender || '[Dein Name und Adresse]'}

An: ${c.provider || c.name}

${fmtDateLong(today())}

Kündigung meines Vertrags „${c.name}“
${numbers.join('\n')}

Sehr geehrte Damen und Herren,

hiermit kündige ich den oben genannten Vertrag fristgerecht ${endText}.

Bitte bestätigen Sie mir den Eingang dieser Kündigung sowie das Vertragsende schriftlich. Einer Verlängerung oder Rückgewinnung per Telefon oder E-Mail widerspreche ich.

Mit freundlichen Grüßen

${name || '[Name]'}`;

  const persistSender = () => { setSetting('ownName', name); setSetting('ownAddress', address); };
  const copy = async () => {
    persistSender();
    try { await navigator.clipboard.writeText(letter); toast('Text kopiert'); } catch { toast('Kopieren nicht möglich'); }
  };
  const share = async () => {
    persistSender();
    if (navigator.share) { try { await navigator.share({ title: `Kündigung ${c.name}`, text: letter }); } catch { /* abgebrochen */ } }
    else location.href = `mailto:?subject=${encodeURIComponent(`Kündigung ${c.name}`)}&body=${encodeURIComponent(letter)}`;
  };

  return html`
    <${Sheet} title="Kündigung" close=${() => { persistSender(); close(); }} cancelLabel="Fertig">
      <${Section} header="Absender">
        <${TextInput} label="Name" value=${name} onInput=${setName} />
        <${TextInput} label="Adresse" multiline placeholder="Straße, PLZ Ort" value=${address} onInput=${setAddress} />
      <//>
      <${Section}><${Toggle} label="Zum Laufzeitende kündigen" checked=${toEnd} onChange=${setToEnd} /><//>
      <${Section} header="Schreiben"><div class="row pre letter selectable">${letter}</div><//>
      <${Section} footer="Viele Anbieter haben auf ihrer Website einen „Verträge hier kündigen“-Button. Hebe die Kündigungsbestätigung auf und lege sie als Beleg zum Vertrag.">
        <${Row} onClick=${share} chevron=${false}><span class="grow link-text">Teilen / per E-Mail senden</span><//>
        <${Row} onClick=${copy} chevron=${false}><span class="grow link-text">Text kopieren</span><//>
      <//>
    <//>`;
}
