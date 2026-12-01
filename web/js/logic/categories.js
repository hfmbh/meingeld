// Kategorien, Nebenkostenarten, Belegarten, Kontoarten und Zahlungsrhythmen.

export const CATEGORIES = [
  // Einnahmen
  { id: 'gehalt', name: 'Gehalt', icon: '💼', color: '#34c759', income: true },
  { id: 'sonstigeEinnahmen', name: 'Sonstige Einnahmen', icon: '⬇️', color: '#00c7be', income: true },
  // Fixkosten
  { id: 'wohnen', name: 'Wohnen & Miete', icon: '🏠', color: '#a2845e' },
  { id: 'nebenkosten', name: 'Strom, Gas & Nebenkosten', icon: '⚡', color: '#e6b800' },
  { id: 'telekommunikation', name: 'Handy & Internet', icon: '📶', color: '#32ade6' },
  { id: 'versicherungen', name: 'Versicherungen', icon: '🛡️', color: '#5856d6' },
  { id: 'kredite', name: 'Kredite & Ratenzahlungen', icon: '🏦', color: '#bf5af2' },
  { id: 'abos', name: 'Abos & Streaming', icon: '📺', color: '#af52de' },
  // Alltag
  { id: 'lebensmittel', name: 'Lebensmittel', icon: '🛒', color: '#ff9500' },
  { id: 'drogerie', name: 'Drogerie', icon: '🧴', color: '#ff2d55' },
  { id: 'restaurant', name: 'Restaurant & Lieferdienst', icon: '🍽️', color: '#ff3b30' },
  { id: 'shopping', name: 'Shopping', icon: '🛍️', color: '#007aff' },
  { id: 'mobilitaet', name: 'Mobilität', icon: '🚗', color: '#30b0c7' },
  { id: 'gesundheit', name: 'Gesundheit', icon: '🩺', color: '#d9335a' },
  { id: 'freizeit', name: 'Freizeit & Sport', icon: '🏃', color: '#33b366' },
  { id: 'reisen', name: 'Reisen', icon: '✈️', color: '#1a80d9' },
  { id: 'bildung', name: 'Bildung', icon: '📚', color: '#8c59bf' },
  { id: 'kinder', name: 'Kinder', icon: '🧸', color: '#f28cb3' },
  // Finanzen
  { id: 'sparen', name: 'Sparen & Investieren', icon: '📈', color: '#26998c' },
  { id: 'steuern', name: 'Steuern & Abgaben', icon: '🏛️', color: '#8e8e93' },
  { id: 'spenden', name: 'Spenden', icon: '❤️', color: '#e64d4d' },
  { id: 'gebuehren', name: 'Bankgebühren & Zinsen', icon: '％', color: '#80808c' },
  { id: 'bargeld', name: 'Bargeld', icon: '💶', color: '#66a64d' },
  { id: 'umbuchung', name: 'Umbuchung', icon: '🔁', color: '#999999' },
  { id: 'sonstiges', name: 'Sonstiges', icon: '❔', color: '#b3b3b3' },
];

const byId = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));
export const category = (id) => byId[id] || byId.sonstiges;
export const isIncomeCategory = (id) => !!category(id).income;
/** Umbuchungen zwischen eigenen Konten zählen weder als Einnahme noch als Ausgabe. */
export const countsInStatistics = (id) => id !== 'umbuchung';

export const UTILITY_KINDS = [
  { id: 'strom', name: 'Strom', icon: '⚡' },
  { id: 'gas', name: 'Gas', icon: '🔥' },
  { id: 'fernwaerme', name: 'Fernwärme', icon: '♨️' },
  { id: 'heizoel', name: 'Heizöl / Pellets', icon: '🛢️' },
  { id: 'wasser', name: 'Wasser & Abwasser', icon: '💧' },
  { id: 'muell', name: 'Müllabfuhr', icon: '🗑️' },
  { id: 'strassenreinigung', name: 'Straßenreinigung', icon: '🧹' },
  { id: 'grundsteuer', name: 'Grundsteuer / Grundbesitzabgaben', icon: '🏛️' },
  { id: 'hausgeld', name: 'Hausgeld', icon: '🏢' },
  { id: 'betriebskosten', name: 'Betriebskosten (Vermieter)', icon: '🏠' },
  { id: 'rundfunk', name: 'Rundfunkbeitrag', icon: '📻' },
  { id: 'sonstiges', name: 'Sonstige Nebenkosten', icon: '🔧' },
];
const utilityById = Object.fromEntries(UTILITY_KINDS.map((u) => [u.id, u]));
export const utilityKind = (id) => (id ? utilityById[id] || null : null);

export const RECEIPT_KINDS = [
  { id: 'invoice', name: 'Rechnung', icon: '🧾' },
  { id: 'annualStatement', name: 'Jahres-/Nebenkostenabrechnung', icon: '📊' },
  { id: 'contract', name: 'Vertrag / Police', icon: '✍️' },
  { id: 'receipt', name: 'Kassenbon / Quittung', icon: '🧾' },
  { id: 'other', name: 'Sonstiges Dokument', icon: '📄' },
];
const receiptKindById = Object.fromEntries(RECEIPT_KINDS.map((k) => [k.id, k]));
export const receiptKind = (id) => receiptKindById[id] || receiptKindById.other;

export const ACCOUNT_KINDS = [
  { id: 'girokonto', name: 'Girokonto', icon: '🏦' },
  { id: 'tagesgeld', name: 'Tagesgeld / Sparkonto', icon: '💰' },
  { id: 'kreditkarte', name: 'Kreditkarte', icon: '💳' },
  { id: 'bargeld', name: 'Bargeld', icon: '💶' },
  { id: 'depot', name: 'Depot', icon: '📈' },
  { id: 'sonstiges', name: 'Sonstiges', icon: '👛' },
];
export const accountKind = (id) => ACCOUNT_KINDS.find((k) => k.id === id) || ACCOUNT_KINDS[5];

export const INTERVALS = [
  { id: 'weekly', name: 'wöchentlich', days: [5, 9], minimumOccurrences: 4, monthlyFactor: 52 / 12, step: { days: 7 } },
  { id: 'monthly', name: 'monatlich', days: [25, 35], minimumOccurrences: 3, monthlyFactor: 1, step: { months: 1 } },
  { id: 'quarterly', name: 'vierteljährlich', days: [82, 98], minimumOccurrences: 2, monthlyFactor: 1 / 3, step: { months: 3 } },
  { id: 'halfYearly', name: 'halbjährlich', days: [170, 195], minimumOccurrences: 2, monthlyFactor: 1 / 6, step: { months: 6 } },
  { id: 'yearly', name: 'jährlich', days: [350, 380], minimumOccurrences: 2, monthlyFactor: 1 / 12, step: { months: 12 } },
];
const intervalById = Object.fromEntries(INTERVALS.map((i) => [i.id, i]));
export const interval = (id) => intervalById[id] || intervalById.monthly;
