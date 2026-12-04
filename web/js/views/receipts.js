import { html, useEffect, useMemo, useState } from '../lib.js';
import { Chip, Empty, Labeled, Page, Row, Section, Segmented, Select, Sheet, TextInput, AmountInput, DateInput, Toggle } from '../components.js';
import { CATEGORIES, INTERVALS, RECEIPT_KINDS, UTILITY_KINDS, category, interval, receiptKind, utilityKind } from '../logic/categories.js';
import { parseInvoice } from '../logic/invoice.js';
import { bestContractForReceipt, bestPaymentForReceipt, scoreReceiptPayment } from '../logic/matcher.js';
import { canvasToBlob, loadImage, loadPdf, recognize, thumbnail } from '../ocr.js';
import {
  autoAssign, contractById, contractMatchInfo, deleteReceipt, pagesOf, receiptById, receiptMatchInfo, saveReceipt, state,
  transactionById, update,
} from '../store.js';
import { back, chooseAction, confirmDestructive, link, openSheet, toast } from '../ui.js';
import { euro, fmtDate, fmtDateLong, fmtMonth, monthKey, uid } from '../util.js';
import { ContractEditor, ContractPicker, applyLoanToContract } from './contracts.js';
import { TransactionPicker, transactionTitle } from './transactions.js';

// ---------- Aufnahme ----------

function pickFiles({ accept, capture, multiple }) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    if (capture) input.setAttribute('capture', 'environment');
    if (multiple) input.multiple = true;
    input.style.display = 'none';
    input.addEventListener('change', () => {
      resolve([...(input.files || [])]);
      input.remove();
    });
    document.body.appendChild(input);
    input.click();
  });
}

/** Startet die Aufnahme eines Belegs. preset: {contractId, transactionId} */
export function startCapture(preset = {}) {
  const run = (promise) => promise.then((files) => {
    if (files.length) openSheet(ReceiptReview, { files, preset });
  });
  chooseAction('Beleg hinzufügen', [
    { label: '📷 Foto aufnehmen', onSelect: () => run(pickFiles({ accept: 'image/*', capture: true })) },
    { label: '🖼️ Aus Fotos wählen (mehrere Seiten möglich)', onSelect: () => run(pickFiles({ accept: 'image/*', multiple: true })) },
    { label: '📄 PDF oder Bild aus Dateien', onSelect: () => run(pickFiles({ accept: 'application/pdf,image/*' })) },
  ]);
}

export function ReceiptCaptureButton({ preset, label = '＋ Beleg hinzufügen' }) {
  return html`<${Row} onClick=${() => startCapture(preset)} chevron=${false}><span class="grow link-text">${label}</span><//>`;
}

// ---------- Liste ----------

export function ReceiptRow({ r }) {
  const contract = r.contractId ? contractById(r.contractId) : null;
  return html`
    <${Row} href=${link('beleg', r.id)}>
      <span class="thumb">${r.thumb ? html`<img src=${r.thumb} alt="" />` : receiptKind(r.kind).icon}</span>
      <span class="grow ellipsis">
        <span class="ellipsis">${r.title}</span>
        <span class="muted small ellipsis">${[r.documentDate && fmtDate(r.documentDate), contract?.name].filter(Boolean).join(' · ')}</span>
        <span class="chips"><${Chip} ok=${!!r.contractId} label="Vertrag" />${r.kind !== 'contract' && html`<${Chip} ok=${!!r.transactionId} label="Zahlung" />`}</span>
      </span>
      ${r.amount !== null && r.amount !== undefined && html`<span class="num ${r.amount < 0 ? 'positive' : ''}">${euro(r.amount)}</span>`}
    <//>`;
}

export function ReceiptsList({ params }) {
  const [search, setSearch] = useState('');
  const [onlyOpen, setOnlyOpen] = useState(params.filter === 'offen');
  const q = search.trim().toLowerCase();
  const list = state.receipts.filter((r) => {
    if (onlyOpen && r.contractId && (r.transactionId || r.kind === 'contract')) return false;
    if (!q) return true;
    return [r.title, r.issuer, contractById(r.contractId)?.name, r.text].some((s) => (s || '').toLowerCase().includes(q));
  }).sort((a, b) => ((a.documentDate || a.createdAt) < (b.documentDate || b.createdAt) ? 1 : -1));

  const groups = [];
  for (const r of list) {
    const key = monthKey(r.documentDate || r.createdAt.slice(0, 10));
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(r); else groups.push({ key, items: [r] });
  }

  return html`
    <${Page} title="Belege" backTo="vertraege" backLabel="Verträge" actions=${html`<button class="icon-btn" aria-label="Beleg hinzufügen" onClick=${() => startCapture()}>＋</button>`}>
      ${!state.receipts.length ? html`
        <${Empty} icon="🧾" title="Noch keine Belege"
          text="Fotografiere Rechnungen, Abrechnungen oder Verträge. Die App liest Betrag, Datum und Nummern aus und ordnet den Beleg automatisch dem passenden Vertrag und der Zahlung zu.">
          <button class="btn primary" onClick=${() => startCapture()}>📷 Beleg hinzufügen</button>
        <//>` : html`
        <div class="toolbar"><input type="search" class="search" placeholder="Aussteller, Titel, Text …" value=${search} onInput=${(e) => setSearch(e.target.value)} aria-label="Suchen" /></div>
        <div class="toolbar"><${Segmented} value=${onlyOpen} onChange=${setOnlyOpen} options=${[{ value: false, label: 'Alle' }, { value: true, label: 'Nicht vollständig zugeordnet' }]} /></div>`}
      ${groups.map((g) => html`<${Section} header=${fmtMonth(g.key)}>${g.items.map((r) => html`<${ReceiptRow} r=${r} />`)}<//>`)}
    <//>`;
}

// ---------- Felder ----------

export function suggestedTitle(d) {
  const u = utilityKind(d.utilityKind);
  const parts = [];
  if (d.loan) return [d.loan.isSchedule ? 'Tilgungsplan' : 'Kreditvertrag', d.issuer].filter(Boolean).join(' – ');
  switch (d.kind) {
    case 'annualStatement': parts.push(u ? `Jahresabrechnung ${u.name}` : 'Jahresabrechnung'); break;
    case 'contract': parts.push(u ? `Vertrag ${u.name}` : 'Vertrag'); break;
    case 'receipt': parts.push('Kassenbon'); break;
    case 'invoice': parts.push(u ? `Rechnung ${u.name}` : 'Rechnung'); break;
    default: parts.push('Dokument');
  }
  if (d.issuer) parts.push(d.issuer);
  if (d.documentDate && d.kind !== 'annualStatement') parts.push(fmtMonth(d.documentDate));
  return parts.join(' – ');
}

function ReceiptFields({ d, set }) {
  return html`
    <${Section} header="Beleg">
      <${TextInput} label="Titel" value=${d.title} onInput=${(v) => set({ title: v })} />
      <${TextInput} label="Aussteller" value=${d.issuer} onInput=${(v) => set({ issuer: v })} />
      <${Select} label="Art" value=${d.kind} onChange=${(v) => set({ kind: v })} options=${RECEIPT_KINDS.map((k) => ({ value: k.id, label: `${k.icon} ${k.name}` }))} />
      <${AmountInput} label=${d.kind === 'annualStatement' ? 'Nachzahlung (− = Guthaben)' : 'Betrag (− = Gutschrift)'} value=${d.amount} onChange=${(v) => set({ amount: v })} />
      <${DateInput} label="Belegdatum" value=${d.documentDate} onChange=${(v) => set({ documentDate: v })} />
      <${DateInput} label="Fällig / Abbuchung" value=${d.dueDate} onChange=${(v) => set({ dueDate: v })} />
      ${d.contractEnd && html`<${DateInput} label="Vertrag endet am" value=${d.contractEnd} onChange=${(v) => set({ contractEnd: v })} />`}
    <//>
    <${Section} header="Nummern">
      <${TextInput} label="Rechnungsnr." value=${d.invoiceNumber} onInput=${(v) => set({ invoiceNumber: v })} />
      <${TextInput} label="Vertragsnr." value=${d.contractNumber} onInput=${(v) => set({ contractNumber: v })} />
      <${TextInput} label="Kundennr." value=${d.customerNumber} onInput=${(v) => set({ customerNumber: v })} />
      <${TextInput} label="Mandatsreferenz" value=${d.mandateReference} onInput=${(v) => set({ mandateReference: v })} />
      <${TextInput} label="Gläubiger-ID" value=${d.creditorId} onInput=${(v) => set({ creditorId: v })} />
      <${TextInput} label="IBAN" value=${d.iban} onInput=${(v) => set({ iban: v })} />
    <//>
    ${(d.kind === 'annualStatement' || d.utilityKind) && html`
      <${Section} header="Abrechnung">
        <${DateInput} label="Zeitraum von" value=${d.periodStart} onChange=${(v) => set({ periodStart: v })} />
        <${DateInput} label="Zeitraum bis" value=${d.periodEnd} onChange=${(v) => set({ periodEnd: v })} />
        <${AmountInput} label="Abschlag / Rate" value=${d.newInstallment} onChange=${(v) => set({ newInstallment: v })} />
        <${Select} label="Rhythmus" value=${d.installmentInterval || 'monthly'} onChange=${(v) => set({ installmentInterval: v })} options=${INTERVALS.map((i) => ({ value: i.id, label: i.name }))} />
      <//>`}
    <${Section} header="Einordnung">
      <${Select} label="Kategorie" value=${d.category} allowNone onChange=${(v) => set({ category: v })} options=${CATEGORIES.map((c) => ({ value: c.id, label: `${c.icon} ${c.name}` }))} />
      <${Select} label="Nebenkostenart" value=${d.utilityKind} allowNone onChange=${(v) => set({ utilityKind: v })} options=${UTILITY_KINDS.map((u) => ({ value: u.id, label: `${u.icon} ${u.name}` }))} />
      <${TextInput} multiline value=${d.note} placeholder="Notiz" onInput=${(v) => set({ note: v })} />
    <//>`;
}

function AssignmentRow({ icon, title, value, reasons, onClick }) {
  return html`
    <${Row} onClick=${onClick}>
      <span class="row-icon">${icon}</span>
      <span class="grow ellipsis">
        <span class="muted small">${title}</span>
        <span class=${value ? '' : 'muted'}>${value || 'nicht zugeordnet'}</span>
        ${reasons?.length > 0 && html`<span class="positive small wrap">✓ ${reasons.join(', ')}</span>`}
      </span>
    <//>`;
}

const txLabel = (t) => (t ? `${transactionTitle(t)}, ${fmtDate(t.date)}, ${euro(t.amount)}` : null);

// ---------- Neuer Beleg ----------

const blankDraft = {
  title: '', issuer: '', kind: 'invoice', amount: null, documentDate: null, dueDate: null, invoiceNumber: '', contractNumber: '',
  customerNumber: '', iban: '', mandateReference: '', creditorId: '', loan: null, periodStart: null, periodEnd: null, newInstallment: null, installmentInterval: null, category: null, utilityKind: null, note: '', text: '',
};

export function ReceiptReview({ close, files, preset = {} }) {
  const [phase, setPhase] = useState('loading');
  const [progress, setProgress] = useState('');
  const [error, setError] = useState(null);
  const [canvases, setCanvases] = useState([]);
  const [previews, setPreviews] = useState([]);
  const [d, setD] = useState(blankDraft);
  const [contractId, setContractId] = useState(preset.contractId || null);
  const [transactionId, setTransactionId] = useState(preset.transactionId || null);
  const [contractReasons, setContractReasons] = useState(preset.contractId ? ['ausgewählt'] : []);
  const [txReasons, setTxReasons] = useState(preset.transactionId ? ['ausgewählt'] : []);
  const [touched, setTouched] = useState(!!(preset.contractId || preset.transactionId));
  const [updateInstallment, setUpdateInstallment] = useState(true);
  const [applyLoan, setApplyLoan] = useState(true);
  const [applyEnd, setApplyEnd] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pdfs, setPdfs] = useState([]);
  const set = (patch) => setD((old) => ({ ...old, ...patch }));

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let pages = [];
        let lines = [];
        const originals = [];
        const pdfs = files.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
        const images = files.filter((f) => !pdfs.includes(f));
        for (const pdf of pdfs) {
          setProgress('PDF wird gelesen …');
          const result = await loadPdf(pdf);
          pages = pages.concat(result.canvases);
          originals.push(pdf);
          lines = lines.concat(result.lines);
        }
        for (const image of images) pages.push(await loadImage(image));
        if (cancelled) return;
        setCanvases(pages);
        setPdfs(originals);
        setPreviews(pages.map((c) => c.toDataURL('image/jpeg', 0.6)));

        // Ohne Textebene: Texterkennung auf allen Seiten
        if (lines.length < 3) {
          lines = [];
          for (let i = 0; i < pages.length; i++) {
            setPhase('ocr');
            setProgress(pages.length > 1 ? `Seite ${i + 1} von ${pages.length} wird gelesen …` : 'Text wird erkannt …');
            lines = lines.concat(await recognize(pages[i], (m) => {
              if (m.status === 'recognizing text') setProgress(`Text wird erkannt … ${Math.round(m.progress * 100)} %`);
              else if (m.status?.includes('load')) setProgress('Texterkennung wird geladen (nur beim ersten Mal) …');
            }));
            if (cancelled) return;
          }
        }
        if (!lines.length) setError('Es wurde kein Text erkannt. Trage die Angaben bitte selbst ein.');
        const parsed = parseInvoice(lines);
        const draft = {
          ...blankDraft, ...parsed,
          category: parsed.category === 'sonstiges' ? null : parsed.category,
          issuer: parsed.issuer || '', invoiceNumber: parsed.invoiceNumber || '', contractNumber: parsed.contractNumber || '',
          customerNumber: parsed.customerNumber || '', iban: parsed.iban || '', text: lines.join('\n'),
          mandateReference: parsed.mandateReference || '', creditorId: parsed.creditorId || '',
        };
        assign(draft);
        draft.title = suggestedTitle(draft);
        setD(draft);
        setPhase('ready');
      } catch (e) {
        console.error(e);
        if (cancelled) return;
        setError('Der Beleg konnte nicht gelesen werden. Du kannst die Angaben selbst eintragen.');
        setPhase('ready');
      }
    })();
    return () => { cancelled = true; };
  }, []);

  /** Vertrag und Zahlung automatisch vorschlagen (ändert draft direkt, bevor er gesetzt wird). */
  function assign(draft) {
    const info = receiptMatchInfo(draft);
    const contracts = state.contracts.map(contractMatchInfo);
    let cId = preset.contractId || null;
    if (!cId) {
      const m = bestContractForReceipt(info, contracts);
      if (m) { cId = m.id; setContractReasons(m.reasons); }
    }
    const contract = cId ? contractById(cId) : null;
    if (contract) {
      draft.category = draft.category || contract.category;
      draft.utilityKind = draft.utilityKind || contract.utilityKind || null;
      draft.issuer = draft.issuer || contract.provider || '';
    }
    let tId = preset.transactionId || null;
    if (!tId) {
      const ids = new Set(cId ? state.transactions.filter((t) => t.contractId === cId).map((t) => t.id) : []);
      const m = bestPaymentForReceipt(info, state.transactions, contract ? contractMatchInfo(contract) : null, ids);
      if (m) { tId = m.id; setTxReasons(m.reasons); }
    }
    if (!cId && tId) {
      const t = transactionById(tId);
      if (t?.contractId) { cId = t.contractId; setContractReasons(['über die Zahlung']); }
    }
    setContractId(cId);
    setTransactionId(tId);
  }

  const chooseContract = async () => {
    const id = await openSheet(ContractPicker, { selected: contractId, prefill: contractPrefill(d) });
    if (id !== undefined) { setContractId(id); setContractReasons([]); setTouched(true); }
  };
  const chooseTransaction = async () => {
    const info = receiptMatchInfo(d);
    const id = await openSheet(TransactionPicker, { selected: transactionId, scorer: (t) => scoreReceiptPayment(info, t).score });
    if (id !== undefined) { setTransactionId(id); setTxReasons([]); setTouched(true); }
  };
  const newContract = async () => {
    const id = await openSheet(ContractEditor, { prefill: contractPrefill(d) });
    if (id) { setContractId(id); setContractReasons(['neu angelegt']); setTouched(true); }
  };

  const contract = contractId ? contractById(contractId) : null;
  // Neuer Abschlag nur für Nebenkosten-/Wohnverträge – nie für Kredite oder andere Vertragsarten
  const installmentFits = contract && contract.category !== 'kredite' && (contract.category === 'nebenkosten' || contract.category === 'wohnen' || contract.utilityKind);
  // Jahresabrechnung mit neuem Abschlag oder Bescheid mit Ratenplan (z. B. Grundsteuer nach Hebesatzänderung)
  const planned = d.kind === 'annualStatement' || !!d.installmentInterval;
  // Mehrere Gebührenarten mit gemeinsamer Abbuchung (z. B. Straßenreinigung, Niederschlagswasser, Abfall auf einem Abrechnungskonto):
  // Betrag = Summe der neuesten Rate je Gebührenart
  const combinedAmount = (() => {
    if (!installmentFits || !planned || !(d.newInstallment > 0) || !d.utilityKind) return null;
    const latest = new Map();
    const all = state.receipts.filter((r) => r.contractId === contract.id && r.newInstallment > 0 && r.utilityKind && (r.installmentInterval || r.kind === 'annualStatement'));
    for (const r of [...all, { utilityKind: d.utilityKind, documentDate: d.documentDate || '9999', newInstallment: d.newInstallment }]) {
      const prev = latest.get(r.utilityKind);
      if (!prev || (r.documentDate || '') >= (prev.documentDate || '')) latest.set(r.utilityKind, r);
    }
    if (latest.size < 2) return null;
    return Math.round([...latest.values()].reduce((a, r) => a + r.newInstallment, 0) * 100) / 100;
  })();
  const targetAmount = combinedAmount ?? d.newInstallment;
  const showInstallment = installmentFits && planned && targetAmount > 0 && Math.abs(targetAmount - contract.amount) > 0.009;

  // Kündigungs-/Löschungsbestätigung: Enddatum in den Vertrag übernehmen
  const endFits = contract && d.contractEnd && contract.endDate !== d.contractEnd;

  const save = async () => {
    setSaving(true);
    const blobs = [];
    for (const c of canvases) blobs.push(await canvasToBlob(c));
    // Original-PDF mit allen Seiten aufbewahren
    for (const pdf of pdfs) blobs.push(new Blob([await pdf.arrayBuffer()], { type: 'application/pdf' }));
    const trim = (v) => (v && String(v).trim()) || null;
    const receipt = {
      id: uid(), createdAt: new Date().toISOString(), title: trim(d.title) || suggestedTitle(d), issuer: trim(d.issuer), kind: d.kind,
      amount: d.amount ?? null, documentDate: d.documentDate, dueDate: d.dueDate, invoiceNumber: trim(d.invoiceNumber),
      contractNumber: trim(d.contractNumber), customerNumber: trim(d.customerNumber), iban: trim(d.iban)?.replace(/\s/g, '') || null,
      periodStart: d.periodStart, periodEnd: d.periodEnd, newInstallment: d.newInstallment ?? null, installmentInterval: d.installmentInterval || null, category: d.category,
      utilityKind: d.utilityKind, note: trim(d.note), text: d.text, thumb: canvases[0] ? await thumbnail(canvases[0]) : null,
      contractId, transactionId, assignmentManual: touched,
      mandateReference: trim(d.mandateReference), creditorId: trim(d.creditorId), loan: d.loan || null, contractEnd: d.contractEnd || null,
    };
    await saveReceipt(receipt, blobs);
    if (endFits && applyEnd) update('contracts', contract, { endDate: d.contractEnd });
    if (showInstallment && updateInstallment) update('contracts', contract, { amount: targetAmount, interval: d.installmentInterval || contract.interval || 'monthly' });
    if (contract && d.loan && applyLoan) applyLoanToContract(contract, d.loan, receipt);
    toast('Beleg gespeichert');
    close(receipt.id);
  };

  return html`
    <${Sheet} title="Neuer Beleg" close=${() => close()} onSave=${save} saveDisabled=${phase !== 'ready' || saving}>
      ${previews.length > 0 && html`<div class="pages">${previews.map((src) => html`<img src=${src} alt="Seite" />`)}</div>`}
      ${phase !== 'ready' ? html`
        <${Section}><div class="row"><span class="spinner"></span><span>${progress || 'Wird geladen …'}</span></div><//>
        <p class="section-footer">Die Texterkennung läuft komplett auf deinem Gerät. Es wird nichts hochgeladen.</p>` : html`
        ${error && html`<${Section}><div class="row warning">⚠️ ${error}</div><//>`}
        <${Section} header="Zuordnung" footer="Automatisch erkannt anhand von Vertrags-/Kundennummer, Anbieter, Betrag und Datum. Tippe, um die Zuordnung zu ändern.">
          <${AssignmentRow} icon="📄" title="Vertrag" value=${contract?.name} reasons=${contractReasons} onClick=${chooseContract} />
          ${!contract && html`<${Row} onClick=${newContract} chevron=${false}><span class="grow link-text">＋ Neuen Vertrag aus diesem Beleg anlegen</span><//>`}
          <${AssignmentRow} icon="🔁" title="Zahlung" value=${txLabel(transactionById(transactionId))} reasons=${txReasons} onClick=${chooseTransaction} />
          ${showInstallment && html`<${Toggle} label=${combinedAmount ? `Betrag im Vertrag auf ${euro(targetAmount)} ändern (Summe der Bescheide)` : `Abschlag im Vertrag auf ${euro(d.newInstallment)} ändern`} checked=${updateInstallment} onChange=${setUpdateInstallment} />`}
          ${endFits && html`<${Toggle} label=${`Vertrag zum ${fmtDate(d.contractEnd)} beenden`} checked=${applyEnd} onChange=${setApplyEnd} />`}
          ${contract && d.loan && html`<${Toggle} label=${d.loan.schedule ? 'Tilgungsplan und Kreditdaten in den Vertrag übernehmen' : 'Kreditdaten in den Vertrag übernehmen'} checked=${applyLoan} onChange=${setApplyLoan} />`}
        <//>
        ${d.loan && html`<${LoanInfo} loan=${d.loan} />`}
        <${ReceiptFields} d=${d} set=${set} />
        ${d.text && html`<${Section}><details class="row"><summary>Erkannter Text</summary><pre class="ocr-text">${d.text}</pre></details><//>`}`}
    <//>`;
}

function LoanInfo({ loan }) {
  return html`
    <${Section} header="Kredit erkannt" footer="Lege daraus einen Vertrag an, dann werden die monatlichen Raten automatisch zugeordnet und du siehst die Restschuld.">
      ${loan.lender && html`<${Labeled} label="Kreditgeber" value=${loan.lender} />`}
      ${loan.total && html`<${Labeled} label="Zurückzuzahlen gesamt" value=${euro(loan.total)} />`}
      ${loan.installment && html`<${Labeled} label="Monatliche Rate" value=${euro(loan.installment)} />`}
      ${loan.installmentsCount && html`<${Labeled} label="Anzahl Raten" value=${String(loan.installmentsCount)} />`}
      ${loan.firstRate && html`<${Labeled} label="Erste Rate" value=${fmtDateLong(loan.firstRate)} />`}
      ${loan.finalRate && html`<${Labeled} label="Schlussrate" value=${`${euro(loan.finalRate.amount)}${loan.finalRate.date ? ` am ${fmtDateLong(loan.finalRate.date)}` : ''}`} />`}
      ${loan.interestRate !== null && loan.interestRate !== undefined && html`<${Labeled} label="Zins / Profitrate" value=${`${String(loan.interestRate).replace('.', ',')} %`} />`}
      ${loan.schedule?.length > 0 && html`<${Labeled} label="Tilgungsplan" value=${`${loan.schedule.length} Zeilen erkannt`} />`}
    <//>`;
}

function contractPrefill(d) {
  if (d.loan) {
    const l = d.loan;
    return {
      name: `${l.schedule || l.total > 50000 ? 'Finanzierung' : 'Ratenkredit'} ${l.lender || d.issuer || ''}`.trim(), provider: l.lender || d.issuer || null, category: 'kredite',
      amount: l.installment || null, interval: 'monthly', startDate: l.firstRate || null,
      loanTotal: l.total || null, installmentsCount: l.installmentsCount || null, interestRate: l.interestRate ?? null,
      finalRateAmount: l.finalRate?.amount || null, schedule: l.schedule || null,
      contractNumber: d.contractNumber || null, customerNumber: d.customerNumber || null,
      mandateReference: d.mandateReference || null, creditorId: d.creditorId || null,
      keywords: (l.aliases || []).join(', ') || null,
    };
  }
  const u = utilityKind(d.utilityKind);
  return {
    name: u?.name || d.issuer || d.title || '', provider: d.issuer || null, category: d.category || 'sonstiges',
    amount: d.newInstallment || Math.abs(d.amount || 0) || null, interval: d.installmentInterval || 'monthly',
    contractNumber: d.contractNumber || null, customerNumber: d.customerNumber || null, iban: d.iban || null, utilityKind: d.utilityKind || null,
    mandateReference: d.mandateReference || null, creditorId: d.creditorId || null, startDate: d.contractStart || null,
    plate: d.plate || '',
  };
}

// ---------- Details ----------

function usePageUrls(receiptId) {
  const [urls, setUrls] = useState([]);
  useEffect(() => {
    let created = [];
    pagesOf(receiptId).then((pages) => {
      created = pages.map((p) => ({ url: URL.createObjectURL(p.blob), pdf: p.type === 'pdf' || p.blob.type === 'application/pdf' }));
      setUrls(created);
    });
    return () => created.forEach((u) => URL.revokeObjectURL(u.url));
  }, [receiptId]);
  return urls;
}

function ImageViewer({ close, src, title }) {
  const [zoom, setZoom] = useState(false);
  const shareImage = async () => {
    try {
      const blob = await (await fetch(src)).blob();
      const file = new File([blob], `${title || 'Beleg'}.jpg`, { type: 'image/jpeg' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title });
      else { const a = document.createElement('a'); a.href = src; a.download = file.name; a.click(); }
    } catch { /* abgebrochen */ }
  };
  return html`
    <div class="viewer">
      <header class="sheet-header dark">
        <button class="link" onClick=${() => close()}>Fertig</button>
        <div class="sheet-title">${title}</div>
        <button class="link" onClick=${shareImage}>Teilen</button>
      </header>
      <div class="viewer-body"><img src=${src} class=${zoom ? 'zoomed' : ''} onClick=${() => setZoom(!zoom)} alt=${title} /></div>
    </div>`;
}

export function ReceiptDetail({ id }) {
  const r = receiptById(id);
  const urls = usePageUrls(id);
  if (!r) return html`<${Page} title="Beleg" backTo="belege"><${Empty} icon="🤷" title="Beleg nicht gefunden" /><//>`;
  const contract = r.contractId ? contractById(r.contractId) : null;
  const t = r.transactionId ? transactionById(r.transactionId) : null;

  const chooseContract = async () => {
    const cid = await openSheet(ContractPicker, { selected: r.contractId, prefill: contractPrefill(r) });
    if (cid === undefined) return;
    update('receipts', r, { contractId: cid, assignmentManual: true });
    if (cid && t && !t.contractId) update('transactions', t, { contractId: cid });
  };
  const chooseTransaction = async () => {
    const info = receiptMatchInfo(r);
    const tid = await openSheet(TransactionPicker, { selected: r.transactionId, scorer: (x) => scoreReceiptPayment(info, x).score });
    if (tid === undefined) return;
    update('receipts', r, { transactionId: tid, assignmentManual: true });
    const tx = tid ? transactionById(tid) : null;
    if (tx && r.contractId && !tx.contractId) update('transactions', tx, { contractId: r.contractId });
  };
  const remove = async () => {
    if (await confirmDestructive('Beleg löschen?', 'Löschen')) {
      back('belege');
      setTimeout(() => deleteReceipt(r), 50);
    }
  };
  const amountLabel = r.kind === 'annualStatement' ? (r.amount < 0 ? 'Guthaben' : 'Nachzahlung') : (r.amount < 0 ? 'Gutschrift' : 'Betrag');

  return html`
    <${Page} title=${r.title} large=${false} backTo="belege"
      actions=${html`<button class="link" onClick=${() => openSheet(ReceiptEdit, { receipt: r })}>Bearbeiten</button>`}>
      ${urls.some((u) => !u.pdf) && html`<div class="pages">${urls.filter((u) => !u.pdf).map((u, i) => html`
        <img src=${u.url} alt=${`Seite ${i + 1}`} onClick=${() => openSheet(ImageViewer, { src: u.url, title: r.title })} />`)}</div>`}
      ${urls.filter((u) => u.pdf).map((u) => html`
        <${Section}><a class="row" href=${u.url} target="_blank" rel="noopener" download=${`${r.title}.pdf`}><span class="row-icon">📄</span><span class="grow link-text">Original-PDF öffnen</span><span class="chevron">›</span></a><//>`)}
      ${r.loan && html`<${LoanInfo} loan=${r.loan} />`}
      ${r.loan && !r.contractId && html`<${Section}><${Row} onClick=${async () => {
        const id = await openSheet(ContractEditor, { prefill: contractPrefill(r) });
        if (id) update('receipts', r, { contractId: id, assignmentManual: true });
      }} chevron=${false}><span class="grow link-text">＋ Kreditvertrag anlegen</span><//><//>`}
      ${r.loan && contract && html`<${Section}><${Row} onClick=${() => { applyLoanToContract(contract, r.loan, r); toast('Kreditdaten übernommen'); }} chevron=${false}>
        <span class="grow link-text">${r.loan.schedule ? 'Tilgungsplan in den Vertrag übernehmen' : 'Kreditdaten in den Vertrag übernehmen'}</span><//><//>`}

      <${Section} header="Zuordnung">
        <${AssignmentRow} icon="📄" title="Vertrag" value=${contract?.name} onClick=${chooseContract} />
        ${contract && html`<${Row} href=${link('vertrag', contract.id)}><span class="grow link-text">Vertrag öffnen</span><//>`}
        <${AssignmentRow} icon="🔁" title="Zahlung" value=${txLabel(t)} onClick=${chooseTransaction} />
        ${t && html`<${Row} href=${link('umsatz', t.id)}><span class="grow link-text">Zahlung öffnen</span><//>`}
      <//>

      <${Section} header="Angaben">
        <${Labeled} label="Art" value=${receiptKind(r.kind).name} />
        ${r.issuer && html`<${Labeled} label="Aussteller" value=${r.issuer} />`}
        ${r.amount !== null && r.amount !== undefined && html`<${Labeled} label=${amountLabel}><span class=${r.amount < 0 ? 'positive num' : 'num'}>${euro(Math.abs(r.amount))}</span><//>`}
        ${r.documentDate && html`<${Labeled} label="Belegdatum" value=${fmtDateLong(r.documentDate)} />`}
        ${r.dueDate && html`<${Labeled} label="Fällig" value=${fmtDateLong(r.dueDate)} />`}
        ${r.contractEnd && html`<${Labeled} label="Vertrag endet" value=${fmtDateLong(r.contractEnd)} />`}
        ${r.periodStart && r.periodEnd && html`<${Labeled} label="Zeitraum" value=${`${fmtDate(r.periodStart)} – ${fmtDate(r.periodEnd)}`} />`}
        ${r.newInstallment && html`<${Labeled} label="Abschlag / Rate" value=${`${euro(r.newInstallment)} ${interval(r.installmentInterval || 'monthly').name}`} />`}
        ${r.category && html`<${Labeled} label="Kategorie" value=${category(r.category).name} />`}
        ${r.utilityKind && html`<${Labeled} label="Nebenkostenart" value=${utilityKind(r.utilityKind)?.name} />`}
      <//>

      ${(r.invoiceNumber || r.contractNumber || r.customerNumber || r.iban || r.mandateReference || r.creditorId) && html`
        <${Section} header="Nummern">
          ${r.invoiceNumber && html`<${Labeled} label="Rechnungsnr."><span class="mono selectable">${r.invoiceNumber}</span><//>`}
          ${r.contractNumber && html`<${Labeled} label="Vertragsnr."><span class="mono selectable">${r.contractNumber}</span><//>`}
          ${r.customerNumber && html`<${Labeled} label="Kundennr."><span class="mono selectable">${r.customerNumber}</span><//>`}
          ${r.iban && html`<${Labeled} label="IBAN"><span class="mono selectable">${r.iban}</span><//>`}
          ${r.mandateReference && html`<${Labeled} label="Mandatsreferenz"><span class="mono selectable">${r.mandateReference}</span><//>`}
          ${r.creditorId && html`<${Labeled} label="Gläubiger-ID"><span class="mono selectable">${r.creditorId}</span><//>`}
        <//>`}

      ${r.note && html`<${Section} header="Notiz"><div class="row pre">${r.note}</div><//>`}
      ${r.text && html`<${Section}><details class="row"><summary>Erkannter Text</summary><pre class="ocr-text">${r.text}</pre></details><//>`}

      <${Section}><${Row} onClick=${remove} chevron=${false}><span class="grow danger">Beleg löschen</span><//><//>
    <//>`;
}

export function ReceiptEdit({ close, receipt }) {
  const [d, setD] = useState(() => ({ ...blankDraft, ...receipt }));
  const set = (patch) => setD((old) => ({ ...old, ...patch }));
  const save = () => {
    const trim = (v) => (v && String(v).trim()) || null;
    update('receipts', receipt, {
      title: trim(d.title) || suggestedTitle(d), issuer: trim(d.issuer), kind: d.kind, amount: d.amount ?? null,
      documentDate: d.documentDate, dueDate: d.dueDate, invoiceNumber: trim(d.invoiceNumber), contractNumber: trim(d.contractNumber),
      customerNumber: trim(d.customerNumber), iban: trim(d.iban), periodStart: d.periodStart, periodEnd: d.periodEnd,
      mandateReference: trim(d.mandateReference), creditorId: trim(d.creditorId), contractEnd: d.contractEnd || null,
      newInstallment: d.newInstallment ?? null, installmentInterval: d.installmentInterval || null, category: d.category, utilityKind: d.utilityKind, note: trim(d.note),
    });
    autoAssign();
    close(true);
  };
  return html`<${Sheet} title="Beleg bearbeiten" close=${() => close()} onSave=${save}><${ReceiptFields} d=${d} set=${set} /><//>`;
}
