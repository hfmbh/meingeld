// Ordnet Umsätze anhand von Empfänger und Verwendungszweck automatisch einer Kategorie zu.
//
// - Schlüsselwörter mit mindestens 5 Zeichen treffen auch innerhalb von Wörtern (Komposita wie "Haftpflichtversicherung").
// - Kürzere Schlüsselwörter ("o2", "dm", "gas") müssen als ganzes Wort vorkommen.
// - Die Reihenfolge zählt: spezifische Regeln stehen vor allgemeinen.

import { normalizedKey } from './detector.js';

/** Kleinbuchstaben, ohne Akzente/Umlaute, Sonderzeichen außer & + . / als Leerzeichen, mit Leerzeichen umrahmt. */
export function normalize(text) {
  const folded = String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const mapped = folded.replace(/[^\p{L}\p{N}&+./]/gu, ' ');
  return ` ${mapped.split(' ').filter(Boolean).join(' ')} `;
}

export function matches(key, text) {
  if (key.length >= 5) return text.includes(key);
  if (!key.includes(' ')) {
    const words = text.split(/[ ./]/);
    return words.includes(key) || text.includes(` ${key} `);
  }
  return text.includes(` ${key} `);
}

const rule = (category, keywords) => ({ category, keywords: keywords.map((k) => normalize(k).trim()).filter(Boolean) });

export const incomeRules = [
  rule('umbuchung', ['umbuchung', 'übertrag', 'eigenes konto', 'eigenuebertrag']),
  rule('gehalt', ['gehalt', 'lohn', 'bezüge', 'besoldung', 'entgeltabrechnung', 'lohn gehalt']),
  rule('sonstigeEinnahmen', ['kindergeld', 'familienkasse', 'rente', 'rentenservice', 'erstattung', 'rückerstattung', 'steuererstattung', 'dividende']),
];

export const expenseRules = [
  rule('umbuchung', ['umbuchung', 'übertrag', 'eigenes konto', 'kreditkartenabrechnung', 'kreditkarte ausgleich']),
  rule('sparen', ['sparplan', 'trade republic', 'scalable capital', 'tagesgeld', 'sparkonto', 'wertpapier', 'depot', 'bausparkasse', 'schwäbisch hall', 'lbs', 'etf', 'vermögenswirksame']),
  rule('kredite', ['ratenkredit', 'kreditrate', 'kreditvertrag', 'darlehensrate', 'darlehen', 'tilgung', 'annuitat', 'consors finanz', 'bnp paribas',
    'targobank', 'santander consumer', 'creditplus', 'bank11', 'auxmoney', 'smava', 'oyak anker', 'hanseatic bank', 'skg bank', 'ratenzahlung',
    'teilzahlung', 'finanzierungsrate', 'leasingrate', 'leasing']),
  // Kfz-Steuer vor Mobilität (sonst greift dort "kfz")
  rule('steuern', ['hauptzollamt', 'kraftfahrzeugsteuer', 'kfz-steuer', 'kfz steuer', 'kfzsteuer']),
  rule('wohnen', ['miete', 'kaltmiete', 'warmmiete', 'hausverwaltung', 'wohnungsbau', 'vonovia', 'deutsche wohnen', 'leg immobilien', 'hausgeld', 'baufinanzierung', 'wohnungsgenossenschaft']),
  rule('nebenkosten', ['stadtwerke', 'strom', 'erdgas', 'gas', 'e.on', 'eon', 'vattenfall', 'enbw', 'rwe', 'tibber', 'ostrom', 'lichtblick', 'yello', 'naturstrom', 'rundfunk', 'beitragsservice', 'ard zdf', 'wasserversorgung', 'abwasser', 'nebenkosten', 'fernwärme', 'müllabfuhr', 'abfallwirtschaft']),
  rule('telekommunikation', ['telekom', 'vodafone', 'o2', 'telefonica', '1&1', '1und1', 'congstar', 'freenet', 'mobilcom', 'aldi talk', 'fraenk', 'drillisch', 'winsim', 'pyur', 'kabel deutschland', 'netcologne', 'm-net']),
  rule('versicherungen', ['versicherung', 'versicherer', 'admiral direkt', 'admiraldirekt', 'verti', 'da direkt', 'hdi', 'vhv', 'lvm', 'itzehoer', 'allianz', 'huk', 'huk-coburg', 'axa', 'ergo', 'generali', 'debeka', 'devk', 'signal iduna', 'r+v', 'gothaer', 'cosmosdirekt', 'haftpflicht', 'hannoversche', 'wgv', 'barmenia', 'zurich']),
  rule('abos', ['netflix', 'spotify', 'disney', 'dazn', 'sky deutschland', 'amazon prime', 'prime video', 'apple.com/bill', 'apple services', 'google play', 'youtube', 'audible', 'deezer', 'rtl+', 'joyn', 'paramount', 'chatgpt', 'openai', 'anthropic', 'icloud', 'microsoft', 'adobe', 'patreon', 'storytel', 'kindle unlimited', 'nintendo online', 'playstation plus', 'xbox game pass']),
  rule('lebensmittel', ['rewe', 'edeka', 'aldi', 'lidl', 'netto', 'penny', 'kaufland', 'norma', 'globus', 'tegut', 'denns', 'alnatura', 'bio company', 'hit markt', 'marktkauf', 'combi', 'famila', 'nahkauf', 'bäckerei', 'baeckerei', 'metzgerei', 'flink', 'picnic', 'knuspr', 'getir']),
  rule('drogerie', ['dm', 'dm-drogerie', 'rossmann', 'müller drogerie', 'budni', 'douglas', 'drogerie']),
  rule('restaurant', ['lieferando', 'wolt', 'uber eats', 'mcdonalds', "mcdonald's", 'burger king', 'starbucks', 'restaurant', 'cafe', 'café', 'pizzeria', 'vapiano', 'subway', 'kfc', 'domino', 'imbiss', 'kantine', 'mensa', 'gastro', 'bistro']),
  rule('mobilitaet', ['db vertrieb', 'db fernverkehr', 'db regio', 'deutsche bahn', 'bahn', 'bvg', 'mvv', 'hvv', 'rmv', 'vbb', 'kvb', 'vrr', 'flixbus', 'flixtrain', 'aral', 'shell', 'esso', 'totalenergies', 'jet tankstelle', 'tankstelle', 'uber', 'free now', 'freenow', 'bolt', 'sixt', 'share now', 'miles mobility', 'tier', 'lime', 'adac', 'deutschlandticket', 'parkhaus', 'parken', 'easypark', 'kfz', 'autowerkstatt', 'atu', 'tüv', 'dekra']),
  rule('gesundheit', ['apotheke', 'arzt', 'zahnarzt', 'praxis', 'klinik', 'krankenhaus', 'optiker', 'fielmann', 'apollo optik', 'physiotherapie', 'docmorris', 'shop apotheke', 'labor']),
  rule('freizeit', ['kino', 'cinemaxx', 'cineplex', 'uci', 'theater', 'eventim', 'ticketmaster', 'steam', 'playstation', 'nintendo', 'mcfit', 'fitx', 'urban sports', 'clever fit', 'fitnessstudio', 'museum', 'zoo', 'schwimmbad', 'bowling', 'konzert']),
  rule('reisen', ['booking.com', 'airbnb', 'lufthansa', 'ryanair', 'eurowings', 'easyjet', 'condor', 'tui', 'expedia', 'hotel', 'hostel', 'ferienwohnung', 'check24 reise', 'flughafen']),
  rule('bildung', ['udemy', 'coursera', 'volkshochschule', 'vhs', 'hochschule', 'universität', 'semesterbeitrag', 'studierendenwerk', 'thalia', 'hugendubel', 'buchhandlung', 'fahrschule']),
  rule('kinder', ['kita', 'kindergarten', 'kindertagesstätte', 'hort', 'elternbeitrag', 'schulgeld', 'mytoys', 'babymarkt']),
  rule('steuern', ['finanzamt', 'bundeskasse', 'hauptzollamt', 'kraftfahrzeugsteuer', 'kfz-steuer', 'grundsteuer', 'grundbesitzabgaben', 'hundesteuer', 'steuerberater', 'gemeindekasse', 'stadtkasse']),
  rule('spenden', ['spende', 'unicef', 'wikimedia', 'ärzte ohne grenzen', 'greenpeace', 'wwf', 'caritas', 'diakonie', 'rotes kreuz', 'drk', 'brot für die welt', 'nabu']),
  rule('gebuehren', ['entgelt', 'kontoführung', 'gebühr', 'sollzins', 'dispozins', 'zinsen', 'rechnungsabschluss', 'abschluss']),
  rule('bargeld', ['geldautomat', 'bargeld', 'auszahlung', 'atm', 'bargeldauszahlung', 'cash']),
  rule('shopping', ['amazon', 'amzn', 'zalando', 'otto', 'ebay', 'mediamarkt', 'saturn', 'ikea', 'h&m', 'zara', 'primark', 'about you', 'tchibo', 'decathlon', 'c&a', 'tk maxx', 'deichmann', 'obi', 'hornbach', 'bauhaus', 'toom', 'apple store', 'galeria', 'shein', 'temu', 'action', 'kik', 'woolworth', 'paypal', 'klarna']),
];

/** Kategorie für einen Umsatz. Vom Nutzer gelernte Regeln (key -> Kategorie) haben Vorrang. */
export function categorize(counterparty, purpose, amount, learnedRules = {}) {
  const key = normalizedKey(counterparty, purpose);
  if (key && learnedRules[key]) return learnedRules[key];
  const text = normalize([counterparty, purpose].filter(Boolean).join(' '));
  const rules = amount >= 0 ? incomeRules : expenseRules;
  for (const r of rules) {
    if (r.keywords.some((k) => matches(k, text))) return r.category;
  }
  return amount >= 0 ? 'sonstigeEinnahmen' : 'sonstiges';
}
