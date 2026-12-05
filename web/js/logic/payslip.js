// Gehaltsabrechnung (Text aus dem PDF) einlesen und mit der Berechnung des Gehaltsrechners vergleichen.
// Aufbau wie bei der Entgeltabrechnung von SAP HCM (z. B. thyssenkrupp Steel): Zeilen "Lohnart Kennz. Bezeichnung
// Anzahl Betrag/Std. Betrag davon steuerfrei". Rückrechnungen ("MONAT: R 10 / 2026 aus 11 / 2026") stehen getrennt.
// Es werden nur Zahlen übernommen – keine Namen, Adressen, Kontonummern oder Kennnummern.
// Reine Logik (testbar).

const round2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

const NUM = /^-?\d{1,3}(?:\.\d{3})*,\d{2,3}-?$/;
const parseNum = (t) => {
  const neg = t.endsWith('-') || t.startsWith('-');
  const v = Number(t.replace(/-/g, '').replace(/\./g, '').replace(',', '.'));
  return neg ? -v : v;
};
const HEADER = /ENTGELTABRECHNUNG\s+MONAT:\s*(R\s*)?(\d{1,2})\s*\/\s*(\d{4})\s+aus\s+(\d{1,2})\s*\/\s*(\d{4})/i;
const keyOf = (m, y) => `${y}-${String(m).padStart(2, '0')}`;
const isRateCode = (code) => /^(2\d{3}|5D..)$/.test(code);

/** Eine Lohnartenzeile zerlegen: { code, kennz, name, hours, rate, amount, extra } oder null */
export function parseItem(line) {
  const m = /^\s*([0-9A-Z/]{4})\s+(.*)$/.exec(line);
  if (!m || !/[0-9/]|^Y/.test(m[1])) return null;
  const code = m[1];
  const tokens = m[2].trim().split(/\s+/);
  const kennz = [];
  while (tokens.length > 1 && /^[ELSG]$/.test(tokens[0])) kennz.push(tokens.shift());
  const nums = [];
  while (tokens.length && NUM.test(tokens[tokens.length - 1])) nums.unshift(parseNum(tokens.pop()));
  if (!nums.length) return null;
  const name = tokens.join(' ');
  const item = { code, kennz: kennz.join(''), name, hours: 0, rate: 0, amount: 0, extra: null };
  const n = nums.length;
  const consistent = (a, r, b) => Math.abs(a * r - b) <= Math.max(0.02, Math.abs(b) * 0.01);
  if (n >= 4) Object.assign(item, { hours: nums[0], rate: nums[1], amount: nums[2], extra: nums[3] });
  else if (n === 3 && consistent(nums[0], nums[1], nums[2])) Object.assign(item, { hours: nums[0], rate: nums[1], amount: nums[2] });
  else if (n === 3) Object.assign(item, { rate: nums[0], amount: nums[1], extra: nums[2] });
  else if (n === 2 && isRateCode(code)) Object.assign(item, { rate: nums[0], extra: nums[1] });
  else if (n === 2) Object.assign(item, { amount: nums[0], extra: nums[1] });
  else item.amount = nums[0];
  // Festbezüge: "162,75 Std. von 162,75 Std."
  const std = /(\d+,\d+)\s+Std\.\s+von/.exec(name);
  if (std) item.hours = parseNum(std[1]);
  return item;
}

const firstNum = (line) => {
  const t = line.trim().split(/\s+/).find((x) => NUM.test(x));
  return t === undefined ? null : parseNum(t);
};

function newSection(retro, month, year, paidMonth, paidYear) {
  return { key: keyOf(month, year), paidKey: keyOf(paidMonth, paidYear), retro, items: [], totals: {}, rates: {}, steuer: null };
}

/**
 * Text einer Gehaltsabrechnung (Zeilen) auswerten.
 * @returns { paidKey, main, retro: [Rückrechnungen] } oder null, wenn keine Abrechnung erkannt wurde
 */
export function parsePayslip(lines) {
  const sections = new Map();
  let cur = null;
  const text = lines.map((l) => String(l));
  for (let i = 0; i < text.length; i++) {
    const line = text[i];
    const h = HEADER.exec(line);
    if (h) {
      const id = `${h[1] ? 'R' : ''}${h[2]}/${h[3]}`;
      if (!sections.has(id)) sections.set(id, newSection(!!h[1], Number(h[2]), Number(h[3]), Number(h[4]), Number(h[5])));
      cur = sections.get(id);
      continue;
    }
    if (!cur) continue;
    // Stundensätze (Steuerl. Grundl. … MTV § 20 … MTV § 7.2): die Werte stehen in einer der nächsten Zeilen
    if (/MTV\s*§\s*7[.,]2/.test(line)) {
      for (let j = i + 1; j < Math.min(text.length, i + 4); j++) {
        const vals = text[j].split(/\s+/).filter((t) => /^\d{1,3},\d{2}$/.test(t)).map(parseNum);
        if (vals.length >= 3) { cur.rates = { steuerGrundlohn: vals[0], mtv20: vals[vals.length - 2], durchschnitt: vals[vals.length - 1] }; break; }
      }
      continue;
    }
    if (/Steuermerkm/.test(line) && !cur.steuer) {
      for (let j = i + 1; j < Math.min(text.length, i + 3); j++) {
        const s = /(?:^|\s)([1-6])\s+(\d{1,2},\d)\s+(--|[a-zA-Z]{2})(?=\s|$)/.exec(text[j]);
        if (s) { cur.steuer = { stkl: Number(s[1]), zkf: parseNum(`${s[2]}0`), kirche: s[3] !== '--' }; break; }
      }
      continue;
    }
    const totals = [
      ['gesamtbrutto', /^\s*Gesamtbrutto/], ['gesetzlNetto', /^\s*Gesetzl\. Netto/], ['monatsnetto', /^\s*Persönliches Monatsnetto/],
      ['verrechnung', /^\s*Verrechnung aus R/], ['steuerbrutto', /^\s*Steuerbrutto/], ['rvBrutto', /^\s*RV-Brutto/], ['kvBrutto', /^\s*KV-Brutto/],
    ];
    const t = totals.find(([, re]) => re.test(line));
    if (t) {
      const v = firstNum(line);
      if (v !== null && cur.totals[t[0]] === undefined) cur.totals[t[0]] = v;
      continue;
    }
    const item = parseItem(line);
    if (item) cur.items.push(item);
  }
  if (!sections.size) return null;
  const all = [...sections.values()];
  const main = all.find((s) => !s.retro && s.key === s.paidKey) || all.find((s) => !s.retro);
  if (!main) return null;
  for (const s of all) finishSection(s);
  return { paidKey: main.paidKey, main, retro: all.filter((s) => s !== main) };
}

function finishSection(s) {
  const amt = (code) => round2(sum(s.items.filter((i) => i.code === code).map((i) => i.amount)));
  const t = s.totals;
  t.lst = -amt('YSLO');
  t.rv = -amt('YSRR');
  t.av = -amt('YSAA');
  t.kvGesamt = -amt('Y126');
  t.pvGesamt = -amt('Y127');
  t.kvAg = round2(amt('/358') + amt('/3MS'));
  t.kvAgZusatz = amt('/3MS');
  t.pvAg = amt('/3Q8');
  t.ueberweisung = amt('/559');
  t.abzuege = s.items.filter((i) => /^\/5[0-9][A-Z0-9]$/.test(i.code) && i.amount < 0).map((i) => ({ name: i.name, amount: -i.amount }));
  // Bezüge: Zeilen mit Kennzeichen oder bekannte Lohnarten, keine Summen-/Abzugszeilen
  // Bezüge: Lohnarten mit Kennzeichen (L/S/G/E) oder bekannte Zulagen; reine Info-Zeilen (z. B. Entgeltsicherung) nicht
  s.pay = s.items.filter((i) => /^[0-9][0-9A-Z]{3}$/.test(i.code) && (i.kennz || GROUP_CODES.has(i.code)) && (i.amount !== 0 || i.hours !== 0));
}

// ---------- Vergleich ----------

/** Lohnarten der Abrechnung ↔ Zeilen des Gehaltsrechners */
export const GROUPS = [
  { id: 'spaet', label: 'Spätschichtzuschlag', codes: ['2139', '2140'], app: ['spaet', 'samstagSpaet'] },
  { id: 'nacht', label: 'Nachtzuschlag', codes: ['2141'], app: ['nacht'] },
  { id: 'samstag', label: 'Samstagszuschlag 6–14 Uhr', codes: ['2142'], app: ['samstag'] },
  { id: 'samstagNacht', label: 'Samstag-Nacht-Zuschlag', codes: ['2150'], app: ['samstagNacht'] },
  { id: 'sonntag', label: 'Sonntagszuschlag', codes: ['2151'], app: ['sonntag'] },
  { id: 'feiertag', label: 'Feiertagszuschlag', codes: ['2152'], app: ['feiertag', 'feiertagHoch'] },
  { id: 'maGrund', label: 'Mehrarbeit (Grundvergütung)', codes: ['2000'], app: ['maGrund'] },
  { id: 'maTag', label: 'Mehrarbeit 25 %', codes: ['2110'], app: ['maTag'] },
  { id: 'maTag2', label: 'Mehrarbeit 50 %', codes: ['2111'], app: ['maTag2'] },
  { id: 'maNacht', label: 'Mehrarbeit nachts 50 %', codes: ['2112', '2113'], app: ['maNacht'] },
  { id: 'maNachtZ', label: 'Nachtzuschlag Mehrarbeit', codes: ['2101'], app: ['maNachtZ'] },
  { id: 'maSpaetZ', label: 'Spätzuschlag Mehrarbeit', codes: [], app: ['maSpaetZ'] },
  { id: 'maSonntag', label: 'Mehrarbeit Sonntag', codes: ['2114'], app: ['maSonntag'] },
  { id: 'maFeiertag', label: 'Mehrarbeit Feiertag', codes: ['2115'], app: ['maFeiertag', 'maFeiertagHoch'] },
  { id: 'bereitMoSa', label: 'Bereitschaft Mo–Sa', codes: ['2060'], app: ['bereitMoSa'] },
  { id: 'bereitSa22', label: 'Bereitschaft Sa ab 22 Uhr', codes: ['2061'], app: ['bereitSa22'] },
  { id: 'bereitSo', label: 'Bereitschaft So/Feiertag', codes: ['2062'], app: ['bereitSo', 'bereitFeiertag', 'bereitFeiertagHoch'] },
  { id: 'wegepauschale', label: 'Wegepauschale Bereitschaft', codes: ['691F'], app: ['wegepauschale'], countOnly: true },
  { id: 'zulageUrlaub', label: 'Zulage Urlaub (§ 20)', codes: ['5D06', '5D0Z'], hoursCodes: ['5D0Z'], app: ['zulageUrlaub'] },
  { id: 'zulageKrank', label: 'Zulage Krankheit (§ 20)', codes: ['5D36', '5D3Z', '5D46', '5D4Z'], hoursCodes: ['5D3Z', '5D4Z'], app: ['zulageKrank'] },
];
const GROUP_CODES = new Set(GROUPS.flatMap((g) => g.codes));
const isFixedCode = (code) => /^1\d{3}$/.test(code) || code === '6001' || code === '6004';
const isOneTime = (i) => i.kennz.includes('E');

const words = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').match(/[a-zß]{5,}/g) || [];
const flat = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const similar = (a, b) => words(a).some((w) => flat(b).includes(w)) || words(b).some((w) => flat(a).includes(w));

const near = (a, b, tol = 0.005) => Math.abs((a || 0) - (b || 0)) <= tol;
const fmtNum = (x) => (Math.round(x * 100) / 100).toFixed(2).replace('.', ',');

/**
 * Abrechnung mit der Berechnung vergleichen.
 * @param slip Ergebnis von parsePayslip
 * @param calc calcMonth(slip.paidKey, profile, Anpassungen)
 * @param profile Gehaltsprofil
 * @returns { rows, deductions, hints, proposals, retro, matches, diffAuszahlung, slipAuszahlung }
 */
export function comparePayslip(slip, calc, profile) {
  const s = slip.main;
  const pay = s.pay;
  const appLines = calc.lines;
  const rows = [];

  // Feste Bezüge
  const fixedSlip = pay.filter((i) => isFixedCode(i.code) && !isOneTime(i));
  const fixedApp = appLines.filter((l) => l.key === 'fix');
  rows.push({ id: 'fix', label: 'Feste Bezüge', slipAmount: round2(sum(fixedSlip.map((i) => i.amount))), appAmount: round2(sum(fixedApp.map((l) => l.amount))) });

  // Zuschläge, Mehrarbeit, Bereitschaft, Urlaub/Krank
  for (const g of GROUPS) {
    const items = pay.filter((i) => g.codes.includes(i.code));
    const lines = appLines.filter((l) => g.app.includes(l.key));
    if (!items.length && !lines.length) continue;
    const hoursItems = g.hoursCodes ? items.filter((i) => g.hoursCodes.includes(i.code)) : items;
    rows.push({
      id: g.id, label: g.label,
      slipHours: round2(sum(hoursItems.map((i) => i.hours))), appHours: round2(sum(lines.map((l) => l.hours || 0))),
      slipAmount: round2(sum(items.map((i) => i.amount))), appAmount: round2(sum(lines.map((l) => l.amount))),
      countOnly: !!g.countOnly,
    });
  }

  // Einmalzahlungen
  const oneSlip = pay.filter(isOneTime);
  const oneApp = appLines.filter((l) => l.key === 'einmal');
  if (oneSlip.length || oneApp.length) rows.push({ id: 'einmal', label: 'Einmalzahlung', slipAmount: round2(sum(oneSlip.map((i) => i.amount))), appAmount: round2(sum(oneApp.map((l) => l.amount))) });

  // Sonstiges: in der Abrechnung, aber nicht im Gehaltsrechner (z. B. Vertretungszulage) bzw. Pauschalen der App
  const other = pay.filter((i) => !isFixedCode(i.code) && !GROUP_CODES.has(i.code) && !isOneTime(i) && i.amount !== 0);
  const extraApp = appLines.filter((l) => l.key === 'extra');
  for (const i of other) rows.push({ id: `other-${i.code}`, label: i.name.replace(/\s+\d+([,.]\d+)?\s*%$/, ''), slipAmount: i.amount, appAmount: 0, other: true });
  if (extraApp.length) rows.push({ id: 'extra', label: 'Pauschalen (Profil)', slipAmount: 0, appAmount: round2(sum(extraApp.map((l) => l.amount))) });
  for (const r of rows) r.diff = round2(r.slipAmount - r.appAmount);

  const t = s.totals;
  const verrechnung = t.verrechnung || 0;
  const slipAuszahlung = t.ueberweisung || t.monatsnetto || 0;
  const deductions = [
    { id: 'brutto', label: 'Gesamtbrutto', slip: t.gesamtbrutto, app: calc.brutto },
    { id: 'steuerbrutto', label: 'Steuerbrutto', slip: t.steuerbrutto, app: round2(calc.steuerBrutto - calc.sonstig) },
    { id: 'lst', label: 'Lohnsteuer', slip: t.lst, app: calc.lst },
    { id: 'rv', label: 'Rentenversicherung', slip: t.rv, app: calc.rv },
    { id: 'av', label: 'Arbeitslosenversicherung', slip: t.av, app: calc.av },
    ...(t.kvGesamt ? [
      { id: 'kv', label: 'Kranken-/Pflegeversicherung', slip: round2(t.kvGesamt + t.pvGesamt), app: round2(calc.kvGesamt + calc.pvGesamt) },
      { id: 'ag', label: 'Zuschuss Arbeitgeber KV/PV', slip: round2(t.kvAg + t.pvAg), app: round2(calc.kvAg + calc.pvAg) },
    ] : []),
    { id: 'auszahlung', label: 'Auszahlung (ohne Rückrechnung)', slip: round2(slipAuszahlung - verrechnung), app: calc.auszahlung },
  ].filter((d) => d.slip !== undefined && d.slip !== null && !(d.id === 'steuerbrutto' && !d.slip));
  for (const d of deductions) d.diff = round2(d.slip - d.app);
  const diffAuszahlung = deductions.find((d) => d.id === 'auszahlung').diff;

  // Hinweise: Stundenabweichungen gehören in den Kalender, nicht ins Profil
  const hints = rows.filter((r) => !r.countOnly && r.slipHours !== undefined && !near(r.slipHours, r.appHours, 0.01))
    .map((r) => ({ id: r.id, label: r.label, slipHours: r.slipHours, appHours: r.appHours }));
  const wp = rows.find((r) => r.id === 'wegepauschale');
  if (wp && !near(wp.slipHours, round2(wp.appAmount / (profile.bereitschaft?.wegepauschaleWoche || 1)), 0.01)) {
    hints.push({ id: 'wegepauschale', label: 'Bereitschaftswochen (Wegepauschale)', slipHours: wp.slipHours, appHours: profile.bereitschaft?.wegepauschaleWoche ? round2(wp.appAmount / profile.bereitschaft.wegepauschaleWoche) : 0, unit: '' });
  }

  return {
    key: slip.paidKey, rows, deductions, hints, proposals: proposalsFor(slip, profile),
    retro: slip.retro.map((r) => ({ key: r.key, netto: r.totals.monatsnetto ?? r.totals.gesetzlNetto ?? 0, brutto: r.totals.gesamtbrutto ?? 0 })),
    verrechnung, slipAuszahlung, slipBrutto: t.gesamtbrutto ?? null, slipNetto: t.monatsnetto ?? null, diffAuszahlung,
    matches: Math.abs(diffAuszahlung) < 1 && rows.every((r) => Math.abs(r.diff) < 0.05 || r.other),
  };
}

const rateOf = (items, code) => items.find((i) => i.code === code && i.hours > 0 && i.rate > 0)?.rate;

/**
 * Vorschläge für das Gehaltsprofil (Sätze und Grundlagen, keine Stunden).
 * Jeder Vorschlag: { id, label, from, to, apply(profile) → verändert die Kopie }
 */
export function proposalsFor(slip, profile) {
  const s = slip.main;
  const pay = s.pay;
  const out = [];
  const num = (id, label, from, to, apply, unit = '€') => {
    if (to === undefined || to === null || !Number.isFinite(to) || near(from, to)) return;
    out.push({ id, label, from: from ?? 0, to: round2(to), text: `${fmtNum(from ?? 0)} → ${fmtNum(to)}${unit ? ` ${unit}` : ''}`, apply });
  };
  const r2 = (x) => Math.round(x * 100 + 1e-6) / 100;

  // Durchschnittslohn D (MTV § 7.2) – Grundlage für Sonntag/Feiertag/Mehrarbeit
  const D = s.rates.durchschnitt || rateOf(pay, '2000') || rateOf(pay, '2152');
  num('stundenBasis', 'Durchschnittslohn D je Std. (MTV § 7.2)', profile.stundenBasis, D, (p) => { p.stundenBasis = round2(D); });

  // Ecklohn E aus dem Nacht-/Samstags-/Spätzuschlag – nur wenn die App damit einen anderen Satz rechnet
  const z = profile.zuschlaege || {};
  const E = profile.ecklohn || 0;
  const eFrom = [['2141', z.eNachtPct ?? 20], ['2101', z.eNachtPct ?? 20], ['2142', z.eSaFruehPct ?? 15], ['2139', z.eSpaetPct ?? 12.5], ['2140', z.eSpaetPct ?? 12.5]]
    .map(([code, pct]) => ({ rate: rateOf(pay, code), pct })).find((x) => x.rate);
  if (eFrom && !near(r2((E * eFrom.pct) / 100), eFrom.rate)) {
    num('ecklohn', 'Ecklohn E je Std. (aus den Zuschlägen)', E, (eFrom.rate * 100) / eFrom.pct, (p) => { p.ecklohn = round2((eFrom.rate * 100) / eFrom.pct); });
  }

  // Rufbereitschaft und Wegepauschale
  const b = profile.bereitschaft || {};
  const setB = (k, v) => (p) => { p.bereitschaft = { ...p.bereitschaft, [k]: round2(v) }; };
  num('bereitMoSa', 'Bereitschaft Mo–Sa je Std.', b.moSa, rateOf(pay, '2060'), setB('moSa', rateOf(pay, '2060')));
  num('bereitSa22', 'Bereitschaft Sa ab 22 Uhr je Std.', b.saAb22, rateOf(pay, '2061'), setB('saAb22', rateOf(pay, '2061')));
  num('bereitSo', 'Bereitschaft So/Feiertag je Std.', b.so, rateOf(pay, '2062'), setB('so', rateOf(pay, '2062')));
  num('wegepauschale', 'Wegepauschale je Bereitschaftswoche', b.wegepauschaleWoche, rateOf(pay, '691F'), setB('wegepauschaleWoche', rateOf(pay, '691F')));

  // Zulagen bei Urlaub/Krankheit (§ 20): Summe der Sätze je Stunde
  const pair = (a, z2) => { const x = rateOf(pay, a); const y = rateOf(pay, z2); return x || y ? round2((x || 0) + (y || 0)) : undefined; };
  const urlaub = pair('5D06', '5D0Z');
  num('urlaubProStd', 'Zulage Urlaub je Std. (§ 20)', profile.urlaubProStd, urlaub, (p) => { p.urlaubProStd = urlaub; });
  const krank = pair('5D36', '5D3Z') ?? pair('5D46', '5D4Z');
  num('krankProStd', 'Zulage Krankheit je Std. (§ 20)', profile.krankProStd, krank, (p) => { p.krankProStd = krank; });

  // Feste Bezüge: Beträge abgleichen, neue aufnehmen, fehlende entfernen
  const fixed = profile.fixed || [];
  const used = new Set();
  const fixedSlip = pay.filter((i) => isFixedCode(i.code) && !isOneTime(i) && i.amount > 0);
  for (const i of fixedSlip) {
    let idx = fixed.findIndex((f, j) => !used.has(j) && f.lart === i.code);
    if (idx < 0) idx = fixed.findIndex((f, j) => !used.has(j) && !f.lart && similar(f.name, i.name));
    if (idx < 0) idx = fixed.findIndex((f, j) => !used.has(j) && !f.lart && near(f.amount, i.amount));
    const name = i.name.replace(/\s+\d+,\d+\s+Std\.\s+von.*$/, '').trim();
    if (idx >= 0) {
      used.add(idx);
      const f = fixed[idx];
      if (!near(f.amount, i.amount)) out.push({ id: `fix-${i.code}`, label: f.name, from: f.amount, to: i.amount, text: `${fmtNum(f.amount)} → ${fmtNum(i.amount)} €`, apply: (p) => { p.fixed[idx] = { ...p.fixed[idx], amount: i.amount, lart: i.code }; } });
    } else {
      out.push({ id: `fix-${i.code}`, label: `Neu: ${name}`, from: 0, to: i.amount, text: `${fmtNum(i.amount)} € monatlich aufnehmen`, apply: (p) => { p.fixed.push({ name, amount: i.amount, lart: i.code }); } });
    }
  }
  if (fixedSlip.length) {
    fixed.forEach((f, j) => {
      if (used.has(j) || !f.amount) return;
      out.push({ id: `fix-del-${j}`, label: `Entfällt: ${f.name}`, from: f.amount, to: 0, text: `${fmtNum(f.amount)} € nicht in der Abrechnung – entfernen`, apply: (p) => { p.fixed[j] = null; } });
    });
  }

  // Einmalzahlung (z. B. Jahressonderzahlung) im Abrechnungsmonat
  const month = Number(slip.paidKey.slice(5, 7));
  for (const i of pay.filter((x) => isOneTime(x) && x.amount > 0)) {
    const idx = (profile.oneTime || []).findIndex((o) => Number(o.month) === month && (similar(o.name, i.name) || (profile.oneTime || []).filter((x) => Number(x.month) === month).length === 1));
    const o = idx >= 0 ? profile.oneTime[idx] : null;
    if (o && near(o.amount, i.amount)) continue;
    out.push({
      id: `einmal-${i.code}`, label: o ? o.name : `Neu: ${i.name}`, from: o?.amount || 0, to: i.amount,
      text: o ? `${fmtNum(o.amount)} → ${fmtNum(i.amount)} €` : `${fmtNum(i.amount)} € jedes Jahr im Monat ${month}`,
      apply: (p) => { p.oneTime = [...(p.oneTime || [])]; if (idx >= 0) p.oneTime[idx] = { ...p.oneTime[idx], amount: i.amount }; else p.oneTime.push({ name: i.name, amount: i.amount, month }); },
    });
  }

  // Steuermerkmale
  const st = profile.steuer || {};
  if (s.steuer) {
    num('stkl', 'Steuerklasse', st.stkl, s.steuer.stkl, (p) => { p.steuer = { ...p.steuer, stkl: s.steuer.stkl }; }, '');
    num('zkf', 'Kinderfreibeträge', st.zkf, s.steuer.zkf, (p) => { p.steuer = { ...p.steuer, zkf: s.steuer.zkf }; }, '');
    if (!!st.kirche !== s.steuer.kirche) out.push({ id: 'kirche', label: 'Kirchensteuer', from: !!st.kirche, to: s.steuer.kirche, text: s.steuer.kirche ? 'nein → ja' : 'ja → nein', apply: (p) => { p.steuer = { ...p.steuer, kirche: s.steuer.kirche }; } });
  }

  // Zusatzbeitrag der Krankenkasse aus dem Arbeitgeberzuschuss bzw. dem Gesamtbeitrag
  const t = s.totals;
  const kvb = t.kvBrutto;
  if (kvb > 0) {
    let kvz;
    if (t.kvAgZusatz > 0) kvz = round2((t.kvAgZusatz / kvb) * 200);
    else if (t.kvGesamt > 0) kvz = round2((t.kvGesamt / kvb) * 100 - (profile.sv?.kvSatz ?? 14.6));
    if (kvz > 0 && kvz < 6) num('kvz', 'Zusatzbeitrag Krankenkasse', profile.sv?.kvz, kvz, (p) => { p.sv = { ...p.sv, kvz }; }, '%');
  }
  return out;
}

/** Ausgewählte Vorschläge auf eine Kopie des Profils anwenden */
export function applyProposals(profile, proposals) {
  const p = JSON.parse(JSON.stringify(profile));
  p.fixed = [...(p.fixed || [])];
  for (const x of proposals) x.apply(p);
  p.fixed = p.fixed.filter(Boolean);
  return p;
}

/** Zum Speichern: nur die Zahlen, die für Auszahlung und spätere Anzeige gebraucht werden */
export function slipRecord(cmp) {
  return {
    key: cmp.key, auszahlung: round2(cmp.slipAuszahlung), brutto: cmp.slipBrutto, netto: cmp.slipNetto,
    verrechnung: cmp.verrechnung, appAuszahlung: round2(cmp.slipAuszahlung - cmp.verrechnung - cmp.diffAuszahlung),
    matches: cmp.matches, importedAt: new Date().toISOString(),
    // Stunden je Lohnart: damit der Monat später mit dem (korrigierten) Kalender verglichen werden kann
    hours: cmp.rows.filter((r) => r.slipHours !== undefined && !r.countOnly).map((r) => ({ id: r.id, label: r.label, hours: r.slipHours })),
  };
}

/** Stundenabweichungen zwischen gespeicherter Abrechnung und aktueller Berechnung */
export function hourDiffs(record, calc) {
  return (record?.hours || []).map((h) => {
    const g = GROUPS.find((x) => x.id === h.id);
    const app = g ? round2(sum(calc.lines.filter((l) => g.app.includes(l.key)).map((l) => l.hours || 0))) : 0;
    return { ...h, app };
  }).filter((h) => !near(h.hours, h.app, 0.01));
}
