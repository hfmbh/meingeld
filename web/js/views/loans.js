// Private Darlehen: Geld von Personen geliehen, Raten werden von einem Konto außerhalb der App gezahlt
// und mit Beleg von Hand eingetragen. Einstellung "privateLoans", Belege im Datei-Speicher (Eigentümer "loan:<Zahlungs-ID>").

import { html, useState } from '../lib.js';
import { AmountInput, DateInput, Empty, Labeled, Page, ProgressBar, Row, Section, Sheet, TextInput } from '../components.js';
import { loanStatus, parseTransferReceipt } from '../logic/loans.js';
import { deleteFiles, pagesOf, saveFiles, setSetting, setting } from '../store.js';
import { chooseAction, confirmDestructive, link, openSheet, toast } from '../ui.js';
import { euro, fmtDate, fmtMonth, today, uid } from '../util.js';

export const loans = () => setting('privateLoans', []);
const loanById = (id) => loans().find((l) => l.id === id) || null;
const putLoan = (loan) => setSetting('privateLoans', [...loans().filter((l) => l.id !== loan.id), loan]);
const fileOwner = (paymentId) => `loan:${paymentId}`;
const sortedPayments = (loan) => [...(loan.payments || [])].sort((a, b) => (a.date < b.date ? 1 : -1));

// ---------- Beleg lesen ----------

function pickFile() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf,image/*';
    input.style.display = 'none';
    input.addEventListener('change', () => { resolve(input.files?.[0] || null); input.remove(); });
    document.body.appendChild(input);
    input.click();
  });
}

async function readReceipt(file) {
  try {
    const ocr = await import('../ocr.js');
    let lines;
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) ({ lines } = await ocr.loadPdf(file, 0));
    else { toast('Beleg wird gelesen …'); lines = await ocr.recognize(await ocr.loadImage(file)); }
    return parseTransferReceipt(lines || []);
  } catch {
    return null;
  }
}

const same = (a, b) => (a || '').toLocaleLowerCase('de').replace(/\s+/g, ' ').trim() === (b || '').toLocaleLowerCase('de').replace(/\s+/g, ' ').trim();

/** Zahlung mit Beleg hinzufügen: Beleg wählen, auslesen, zum Prüfen öffnen. loanId = null → Darlehen am Empfänger erkennen */
export async function addFromReceipt(loanId = null) {
  const file = await pickFile();
  if (!file) return;
  const r = await readReceipt(file);
  let loan = loanId ? loanById(loanId) : null;
  if (!loan) {
    const all = loans();
    loan = (r?.recipient && all.find((l) => same(l.lender, r.recipient) || same(l.name, r.recipient))) || (all.length === 1 ? all[0] : null);
    if (!loan && all.length) {
      const id = await chooseAction(`Zu welchem Darlehen gehört der Beleg${r?.recipient ? ` an ${r.recipient}` : ''}?`, all.map((l) => ({ label: l.name, value: l.id })));
      loan = id ? loanById(id) : null;
    }
    if (!loan) { toast('Lege zuerst ein Darlehen an'); return; }
  }
  if (!r || r.amount === null) toast('Betrag nicht erkannt – bitte eintragen');
  const prefill = { date: r?.date || today(), amount: r?.amount ?? loan.rate ?? null, reference: r?.reference || null, note: '' };
  openSheet(PaymentEditor, { loanId: loan.id, prefill, file });
}

// ---------- Zahlung ----------

function PaymentEditor({ close, loanId, payment, prefill, file: newFile }) {
  const loan = loanById(loanId);
  const p0 = payment || prefill || { date: today(), amount: loan?.rate || null, note: '' };
  const [date, setDate] = useState(p0.date);
  const [amount, setAmount] = useState(p0.amount);
  const [note, setNote] = useState(p0.note || '');
  const [file, setFile] = useState(newFile || null);
  const [hasFile, setHasFile] = useState(!!payment?.hasFile);
  if (!loan) return null;
  const dup = (loan.payments || []).find((x) => x.id !== payment?.id && ((p0.reference && x.reference === p0.reference) || (x.date === date && Math.abs((x.amount || 0) - (amount || 0)) < 0.005)));
  const store = async () => {
    const id = payment?.id || uid();
    const record = { id, date, amount: amount || 0, note: note.trim() || null, reference: p0.reference || null, hasFile: hasFile || !!file, fileName: file?.name || payment?.fileName || null };
    if (file) { await deleteFiles(fileOwner(id)); await saveFiles(fileOwner(id), [file]); }
    putLoan({ ...loan, payments: [...(loan.payments || []).filter((x) => x.id !== id), record] });
    toast(payment ? 'Zahlung geändert' : `${euro(record.amount)} eingetragen`);
    close(true);
  };
  const remove = async () => {
    if (!(await confirmDestructive(`Zahlung vom ${fmtDate(payment.date)} über ${euro(payment.amount)} löschen?`, 'Löschen'))) return;
    await deleteFiles(fileOwner(payment.id));
    putLoan({ ...loan, payments: (loan.payments || []).filter((x) => x.id !== payment.id) });
    close(true);
  };
  const attach = async () => { const f = await pickFile(); if (f) { setFile(f); setHasFile(true); } };
  return html`
    <${Sheet} title=${payment ? 'Zahlung' : 'Zahlung eintragen'} close=${() => close(undefined)} onSave=${store} saveDisabled=${!date || !(amount > 0)}>
      <${Section} header=${loan.name} footer=${dup ? `⚠️ Es gibt schon eine Zahlung vom ${fmtDate(dup.date)} über ${euro(dup.amount)}${p0.reference && dup.reference === p0.reference ? ' mit derselben Referenz' : ''}.` : 'Nur der überwiesene Betrag wird von der Gesamtsumme abgezogen – Gebühren nicht.'}>
        <${DateInput} label="Datum" value=${date} onChange=${setDate} />
        <${AmountInput} label="Betrag" value=${amount} onChange=${setAmount} />
        <${TextInput} label="Notiz" placeholder="optional" value=${note} onInput=${setNote} />
      <//>
      <${Section} header="Beleg">
        ${file && html`<div class="row"><span class="row-icon">📎</span><span class="grow ellipsis">${file.name || 'Beleg'}</span><span class="muted small">neu</span></div>`}
        ${!file && hasFile && html`<${Row} onClick=${() => openFile(payment.id)}><span class="row-icon">📎</span><span class="grow">Beleg ansehen</span><//>`}
        <${Row} onClick=${attach} chevron=${false}><span class="grow link-text">${file || hasFile ? 'Anderen Beleg wählen' : '＋ Beleg hinzufügen (PDF oder Foto)'}</span><//>
      <//>
      ${payment && html`<${Section}><${Row} onClick=${remove} chevron=${false}><span class="grow danger">Zahlung löschen</span><//><//>`}
    <//>`;
}

async function openFile(paymentId) {
  const [page] = await pagesOf(fileOwner(paymentId));
  if (!page) { toast('Beleg nicht gefunden'); return; }
  const url = URL.createObjectURL(page.blob);
  const a = document.createElement('a');
  a.href = url; a.target = '_blank'; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}

// ---------- Darlehen anlegen / bearbeiten ----------

function LoanEditor({ close, loan }) {
  const [name, setName] = useState(loan?.name || '');
  const [lender, setLender] = useState(loan?.lender || '');
  const [principal, setPrincipal] = useState(loan?.principal ?? null);
  const [paidBefore, setPaidBefore] = useState(loan?.paidBefore ?? 0);
  const [rate, setRate] = useState(loan?.rate ?? null);
  const [note, setNote] = useState(loan?.note || '');
  const store = () => {
    const record = { ...(loan || { id: uid(), payments: [] }), name: name.trim(), lender: lender.trim() || null, principal: principal || 0, paidBefore: paidBefore || 0, rate: rate || 0, note: note.trim() || null };
    putLoan(record);
    close(record.id);
  };
  const remove = async () => {
    if (!(await confirmDestructive(`Darlehen „${loan.name}“ mit ${loan.payments?.length || 0} Zahlungen und Belegen löschen?`, 'Löschen'))) return;
    for (const p of loan.payments || []) await deleteFiles(fileOwner(p.id));
    setSetting('privateLoans', loans().filter((l) => l.id !== loan.id));
    close('deleted');
  };
  return html`
    <${Sheet} title=${loan ? 'Darlehen bearbeiten' : 'Privates Darlehen'} close=${() => close(undefined)} onSave=${store} saveDisabled=${!name.trim() || !(principal > 0)}>
      <${Section} footer="Name des Darlehensgebers so, wie er auf dem Überweisungsbeleg als Empfänger steht – dann ordnet die App Belege selbst zu.">
        <${TextInput} label="Bezeichnung" placeholder="z. B. Darlehen Onkel" value=${name} onInput=${setName} />
        <${TextInput} label="Darlehensgeber" placeholder="Name auf dem Beleg" value=${lender} onInput=${setLender} />
      <//>
      <${Section} footer="„Schon zurückgezahlt“: alles, was vor dem Eintragen in die App bezahlt wurde. Die monatliche Rate ist optional und dient nur zur Schätzung, wann alles abbezahlt ist.">
        <${AmountInput} label="Gesamtsumme" value=${principal} onChange=${setPrincipal} />
        <${AmountInput} label="Schon zurückgezahlt" value=${paidBefore} onChange=${setPaidBefore} />
        <${AmountInput} label="Monatliche Rate" value=${rate} onChange=${setRate} />
        <${TextInput} label="Notiz" placeholder="optional, z. B. Absprache" value=${note} onInput=${setNote} />
      <//>
      ${loan && html`<${Section}><${Row} onClick=${remove} chevron=${false}><span class="grow danger">Darlehen löschen</span><//><//>`}
    <//>`;
}

// ---------- Seiten ----------

const progressText = (l, st) => (st.rest <= 0 ? 'abbezahlt 🎉' : `${euro(st.paid)} von ${euro(l.principal)} zurückgezahlt`);

export function LoansList() {
  const now = today();
  const list = loans().map((l) => ({ l, st: loanStatus(l, now) })).sort((a, b) => b.st.rest - a.st.rest);
  const add = async () => { const id = await openSheet(LoanEditor, {}); if (id && id !== 'deleted') location.hash = link('darlehen', id); };
  const total = list.reduce((a, x) => a + x.st.rest, 0);
  return html`
    <${Page} title="Private Darlehen" backTo="vertraege" backLabel="Verträge"
      actions=${html`<button class="icon-btn" aria-label="Darlehen anlegen" onClick=${add}>＋</button>`}>
      ${!list.length && html`<${Empty} icon="🤝" title="Noch keine privaten Darlehen"
        text="Für Geld, das du Personen zurückzahlst – z. B. von einem Konto, das nicht in der App ist. Zahlungen trägst du mit Beleg ein, die App rechnet den Rest aus.">
        <button class="btn primary" onClick=${add}>Darlehen anlegen</button><//>`}
      ${list.length > 0 && html`
        <${Section} footer=${list.length > 1 ? `Zusammen noch offen: ${euro(total)}` : null}>
          ${list.map(({ l, st }) => html`
            <${Row} href=${link('darlehen', l.id)}>
              <span class="row-icon">🤝</span>
              <span class="grow"><span>${l.name}</span><br />
                <span class="small muted">${progressText(l, st)}</span>
                <${ProgressBar} ratio=${st.progress} color="var(--green)" /></span>
              <span class="num">${euro(st.rest)}</span>
            <//>`)}
        <//>
        <${Section}><${Row} onClick=${() => addFromReceipt(null)} chevron=${false}><span class="row-icon">📎</span><span class="grow link-text strong">Zahlung mit Beleg eintragen</span><//><//>`}
    <//>`;
}

export function LoanDetail({ id }) {
  const [, force] = useState(0);
  const loan = loanById(id);
  if (!loan) return html`<${Page} title="Darlehen" backTo="darlehen"><${Empty} icon="🤷" title="Darlehen nicht gefunden" /><//>`;
  const now = today();
  const st = loanStatus(loan, now);
  const edit = async () => { const r = await openSheet(LoanEditor, { loan }); if (r === 'deleted') location.hash = '#/darlehen'; else force((x) => x + 1); };
  const openPayment = async (payment) => { if (await openSheet(PaymentEditor, { loanId: loan.id, payment })) force((x) => x + 1); };
  const years = Object.entries(st.perYear).sort((a, b) => (a[0] < b[0] ? 1 : -1));
  return html`
    <${Page} title=${loan.name} backTo="darlehen" backLabel="Darlehen"
      actions=${html`<button class="link" onClick=${edit}>Bearbeiten</button>`}>
      <${Section}>
        <div class="row tiles">
          <div class="tile"><span class="muted small">Noch offen</span><b class=${st.rest > 0 ? 'negative' : 'positive'}>${euro(st.rest)}</b></div>
          <div class="tile"><span class="muted small">Zurückgezahlt</span><b class="positive">${euro(st.paid)}</b></div>
        </div>
        <div class="row"><${ProgressBar} ratio=${st.progress} color="var(--green)" /></div>
        <${Labeled} label="Gesamtsumme" value=${euro(loan.principal)} />
        ${loan.rate > 0 && html`<${Labeled} label="Monatliche Rate" value=${euro(loan.rate)} />`}
        ${st.monthsLeft > 0 && st.payoff && html`<${Labeled} label="Abbezahlt voraussichtlich" value=${`${fmtMonth(st.payoff.slice(0, 7))} (noch ${st.monthsLeft} ${st.monthsLeft === 1 ? 'Rate' : 'Raten'})`} />`}
        ${loan.lender && html`<${Labeled} label="Darlehensgeber" value=${loan.lender} />`}
        ${loan.note && html`<div class="row muted small">${loan.note}</div>`}
      <//>
      <${Section}>
        <${Row} onClick=${() => addFromReceipt(loan.id)} chevron=${false}><span class="row-icon">📎</span><span class="grow link-text strong">Zahlung mit Beleg eintragen</span><//>
        <${Row} onClick=${() => openPayment(null)} chevron=${false}><span class="row-icon">✍️</span><span class="grow link-text">Zahlung ohne Beleg eintragen</span><//>
      <//>
      <${Section} header=${`Zahlungen (${(loan.payments || []).length})`} footer=${years.length > 1 ? years.map(([y, v]) => `${y}: ${euro(v)}`).join(' · ') : null}>
        ${!(loan.payments || []).length && html`<div class="row muted">Noch keine Zahlungen eingetragen.</div>`}
        ${sortedPayments(loan).map((p) => html`
          <${Row} onClick=${() => openPayment(p)}>
            <span class="row-icon">${p.hasFile ? '📎' : '✍️'}</span>
            <span class="grow"><span>${fmtDate(p.date)}</span>${p.note ? html`<br /><span class="muted small">${p.note}</span>` : ''}</span>
            <span class="num">${euro(p.amount)}</span>
          <//>`)}
      <//>
    <//>`;
}
