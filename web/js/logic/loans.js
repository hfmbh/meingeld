// Private Darlehen (z. B. von Familie oder Freunden): Raten werden von einem Konto außerhalb der App gezahlt
// und mit Beleg (Überweisungsbeleg / Dekont) von Hand eingetragen. Reine Rechenlogik (testbar).

import { addMonths, daysBetween, round2, sum } from '../util.js';

const monthOf = (iso) => iso.slice(0, 7);
const clampDay = (key, day) => {
  const [y, m] = key.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${key}-${String(Math.min(day || 1, last)).padStart(2, '0')}`;
};

/**
 * Stand eines Darlehens.
 * loan = { principal, paidBefore, rate, dueDay, startDate, payments: [{ date, amount, fees }] }
 * Ergebnis: { paid, fees, rest, progress, monthsLeft, payoff, nextDue, dueNow, overdue, paidThisMonth, perYear }
 */
export function loanStatus(loan, now) {
  const payments = loan.payments || [];
  const principal = Number(loan.principal) || 0;
  const paid = round2((Number(loan.paidBefore) || 0) + sum(payments.map((p) => Number(p.amount) || 0)));
  const fees = round2(sum(payments.map((p) => Number(p.fees) || 0)));
  const rest = round2(Math.max(0, principal - paid));
  const rate = Number(loan.rate) || 0;
  const thisMonth = monthOf(now);
  const paidThisMonth = round2(sum(payments.filter((p) => monthOf(p.date) === thisMonth).map((p) => Number(p.amount) || 0)));
  const monthDone = rate > 0 ? paidThisMonth >= rate - 0.01 : paidThisMonth > 0;
  // Nächste fällige Rate: diesen Monat, wenn noch nicht bezahlt, sonst nächsten Monat
  const dueThisMonth = clampDay(thisMonth, loan.dueDay);
  const started = !loan.startDate || loan.startDate <= dueThisMonth;
  const nextDue = rest <= 0 ? null : monthDone || !started ? clampDay(monthOf(addMonths(`${thisMonth}-01`, 1)), loan.dueDay) : dueThisMonth;
  const overdue = !!nextDue && nextDue < now;
  const dueNow = !!nextDue && daysBetween(now, nextDue) <= 3;
  const monthsLeft = rest > 0 && rate > 0 ? Math.ceil(round2(rest / rate)) : rest > 0 ? null : 0;
  const payoff = monthsLeft && nextDue ? clampDay(monthOf(addMonths(`${monthOf(nextDue)}-01`, monthsLeft - 1)), loan.dueDay) : null;
  const perYear = {};
  for (const p of payments) perYear[p.date.slice(0, 4)] = round2((perYear[p.date.slice(0, 4)] || 0) + (Number(p.amount) || 0));
  return { paid, fees, rest, progress: principal > 0 ? Math.min(1, paid / principal) : 0, monthsLeft, payoff, nextDue, dueNow, overdue, paidThisMonth, perYear };
}

// ---------- Überweisungsbeleg lesen ----------

const num = (s) => {
  if (!s) return null;
  let t = String(s).replace(/[^\d.,-]/g, '');
  // 1.234,56 (deutsch) oder 1,234.56 (englisch/türkisch) oder 350.00
  if (/,\d{2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(/,/g, '');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const isoDate = (s) => {
  const m = /(\d{1,2})[./](\d{1,2})[./](\d{4})/.exec(s || '');
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
};
const fold = (s) => s.toLocaleUpperCase('tr').replace(/İ/g, 'I').replace(/[ŞŠ]/g, 'S').replace(/Ğ/g, 'G').replace(/Ü/g, 'U').replace(/Ö/g, 'O').replace(/Ä/g, 'A').replace(/Ç/g, 'C');

/**
 * Betrag, Gebühren, Datum und Empfänger aus einem Überweisungsbeleg (türkischer Dekont oder deutscher Beleg).
 * lines: Textzeilen des PDFs. Ergebnis: { date, amount, fees, recipient, reference } – fehlende Werte null
 */
export function parseTransferReceipt(lines) {
  const out = { date: null, amount: null, fees: 0, recipient: null, reference: null };
  const text = lines.join('\n');
  const value = (re) => { for (const l of lines) { const m = re.exec(fold(l)); if (m) return { m, l }; } return null; };
  // Datum: İşlem tarihi / Valör / Ausführungsdatum / Datum
  const d = value(/(ISLEM TARIHI|VALOR TARIHI|AUSFUHRUNG|BUCHUNGSTAG|DATUM)[^\d]*(\d{1,2}[./]\d{1,2}[./]\d{4})/);
  out.date = d ? isoDate(d.m[2]) : isoDate(text);
  // Betrag: İşlem tutarı / Betrag / Überweisungsbetrag
  const a = value(/(ISLEM TUTARI|UBERWEISUNGSBETRAG|BETRAG|TUTAR)[^:]*:?\s*([\d.,]+\d)/);
  if (a) out.amount = num(a.m[2]);
  // Gebühren: Havale/EFT ücreti, BSMV, Gebühr, Entgelt
  for (const l of lines) {
    const f = fold(l);
    if (/(UCRETI|BSMV|GEBUHR|ENTGELT|KOMISYON)/.test(f) && !/TOPLAM|GESAMT/.test(f)) {
      const m = /:\s*([\d.,]+\d)\s*$/.exec(l) || /([\d.,]+\d)\s*$/.exec(l);
      const n = m ? num(m[1]) : null;
      if (n !== null && n < (out.amount || Infinity)) out.fees = round2(out.fees + n);
    }
  }
  // Ohne einzelnen Betrag: Gesamt minus Gebühren
  if (out.amount === null) {
    const t = value(/(TOPLAM|GESAMT)[^:]*:?\s*([\d.,]+\d)/);
    if (t) out.amount = round2(num(t.m[2]) - out.fees);
  }
  const r = value(/^\s*(ALICI|EMPFANGER|BEGUNSTIGTER)\s*(ADI|NAME)?\s*:\s*(.+?)\s*$/);
  if (r) out.recipient = r.l.slice(r.l.indexOf(':') + 1).trim().replace(/\s{2,}.*/, '') || null;
  const ref = value(/(REFERANS|REFERENZ)\s*(NO)?\s*:\s*(\S+)/);
  if (ref) out.reference = ref.m[3];
  return out;
}
