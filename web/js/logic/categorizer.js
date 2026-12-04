// Ordnet Umsätze anhand von Empfänger und Verwendungszweck automatisch einer Kategorie zu.
//
// - Schlüsselwörter mit mindestens 5 Zeichen treffen auch innerhalb von Wörtern (Komposita wie "Haftpflichtversicherung").
// - Kürzere Schlüsselwörter ("o2", "dm", "gas") müssen als ganzes Wort vorkommen.
// - Mit "=" davor muss auch ein längeres Schlüsselwort als ganzes Wort vorkommen ("=total" trifft nicht "Totalschaden").
// - Die Reihenfolge zählt: spezifische Regeln stehen vor allgemeinen.

import { normalizedKey } from './detector.js';

/** Kleinbuchstaben, ohne Akzente/Umlaute, Sonderzeichen außer & + . / als Leerzeichen, mit Leerzeichen umrahmt. */
export function normalize(text) {
  const folded = String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const mapped = folded.replace(/[^\p{L}\p{N}&+./]/gu, ' ');
  return ` ${mapped.split(' ').filter(Boolean).join(' ')} `;
}

export function matches(key, text) {
  if (key.startsWith('=')) {
    const k = key.slice(1);
    return text.includes(` ${k} `) || text.split(/[ ./]/).includes(k);
  }
  if (key.length >= 5) return text.includes(key);
  if (!key.includes(' ')) {
    const words = text.split(/[ ./]/);
    return words.includes(key) || text.includes(` ${key} `);
  }
  return text.includes(` ${key} `);
}

const rule = (category, keywords) => ({
  category,
  keywords: keywords.map((k) => (k.startsWith('=') ? `=${normalize(k.slice(1)).trim()}` : normalize(k).trim())).filter((k) => k && k !== '='),
});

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
  rule('nebenkosten', ['stadtwerke', 'strom', 'erdgas', 'gas', 'e.on', 'eon', 'vattenfall', 'enbw', 'rwe', 'tibber', 'ostrom', 'lichtblick', 'yello', 'naturstrom', 'rundfunk', 'beitragsservice', 'ard zdf', 'wasserversorgung', 'abwasser', 'nebenkosten', 'fernwärme', 'müllabfuhr', 'abfallwirtschaft', 'abfallgebühr', 'abfallgebuehr', 'straßenreinigung', 'strassenreinigung', 'wirtschaftsbetriebe']),
  rule('telekommunikation', ['telekom', 'vodafone', 'o2', 'telefonica', '1&1', '1und1', 'congstar', 'freenet', 'mobilcom', 'aldi talk', 'fraenk', 'drillisch', 'winsim', 'pyur', 'kabel deutschland', 'netcologne', 'm-net']),
  rule('versicherungen', ['versicherung', 'versicherer', 'admiral direkt', 'admiraldirekt', 'verti', 'da direkt', 'hdi', 'vhv', 'lvm', 'itzehoer', 'allianz', 'huk', 'huk-coburg', 'axa', 'ergo', 'generali', 'debeka', 'devk', 'signal iduna', 'r+v', 'gothaer', 'cosmosdirekt', 'haftpflicht', 'hannoversche', 'wgv', 'barmenia', 'zurich']),
  rule('abos', ['netflix', 'spotify', 'disney', 'dazn', 'sky deutschland', 'amazon prime', 'prime video', 'apple.com/bill', 'apple services', 'google play', 'youtube', 'audible', 'deezer', 'rtl+', 'joyn', 'paramount', 'chatgpt', 'openai', 'anthropic', 'icloud', 'microsoft', 'adobe', 'patreon', 'storytel', 'kindle unlimited', 'nintendo online', 'playstation plus', 'xbox game pass']),
  rule('lebensmittel', ['rewe', 'edeka', 'aldi', 'lidl', 'netto', 'penny', 'kaufland', 'norma', 'globus', 'tegut', 'denns', 'alnatura', 'bio company', 'hit markt', 'marktkauf', 'combi', 'famila', 'nahkauf', 'bäckerei', 'baeckerei', 'metzgerei', 'flink', 'picnic', 'knuspr', 'getir', 'supermarkt', 'getränkemarkt', 'getraenkemarkt', 'trinkgut', 'hol ab', 'rewe city', 'nah & gut', 'np-markt', 'cap markt', 'v-markt', 'hit ullrich', 'backwerk', 'back-factory', 'backfactory', 'kamps', 'ditsch', 'lila bäcker', 'mr. baker', 'mr baker', 'malzers', 'bäckerei', 'backhaus', 'konditorei', 'fleischerei', 'wochenmarkt', 'obst & gemüse', 'gemüse', 'feinkost', 'getränke', 'getraenke', 'yaylalar', 'bolu', 'akyol', 'bauer market', 'asia markt', 'asiamarkt', 'too good to go']),
  rule('drogerie', ['dm', 'dm-drogerie', 'rossmann', 'müller drogerie', 'budni', 'douglas', 'drogerie', 'rossmann', 'parfümerie', 'parfumerie', 'yves rocher', 'the body shop', 'flaconi', 'notino']),
  rule('restaurant', ['lieferando', 'wolt', 'uber eats', 'mcdonalds', "mcdonald's", 'burger king', 'starbucks', 'restaurant', 'cafe', 'café', 'pizzeria', 'vapiano', 'subway', 'kfc', 'domino', 'imbiss', 'kantine', 'mensa', 'gastro', 'bistro', 'döner', 'doener', 'kebap', 'kebab', 'pizza', '=burger', 'burger king', 'grillhaus', 'grill', 'nordsee', 'dunkin', 'tim hortons', 'five guys', 'peter pane', 'hans im glück', 'block house', 'losteria', "l'osteria", 'dean&david', 'dean & david', 'coffee fellows', 'balzac', 'sushi', 'asia imbiss', 'eiscafe', 'eiscafé', 'gelateria', 'kiosk', 'trinkhalle', 'baguette', 'café', 'cafe', 'coffee', 'lounge', 'shisha', 'steakhaus', 'brauhaus', 'gaststätte', 'gasthaus', 'wirtshaus', 'trattoria', 'ristorante', 'lokanta', 'foodora', 'just eat']),
  rule('mobilitaet', ['db vertrieb', 'db fernverkehr', 'db regio', 'deutsche bahn', 'bahn', 'bvg', 'mvv', 'hvv', 'rmv', 'vbb', 'kvb', 'vrr', 'flixbus', 'flixtrain', 'aral', 'shell', 'esso', 'totalenergies', 'jet tankstelle', 'tankstelle', 'uber', 'free now', 'freenow', 'bolt', 'sixt', 'share now', 'miles mobility', 'tier', 'lime', 'adac', 'deutschlandticket', 'parkhaus', 'parken', 'easypark', 'kfz', 'autowerkstatt', 'atu', 'tüv', 'dekra', '=total', 'total station', 'total service', '=jet', 'star tankstelle', '=orlen', '=agip', '=eni', '=avia', '=hem', '=q1', '=bft', '=tamoil', '=westfalen tankstelle', 'raiffeisen tankstelle', 'freie tankstelle', 'tank & rast', 'tank und rast', 'autohof', 'tankcenter', 'tankst', 'waschstraße', 'waschstrasse', 'waschanlage', 'carwash', 'car wash', 'mr. wash', 'mr wash', 'autowäsche', 'apcoa', 'contipark', 'parkautomat', 'parkschein', 'parkticket', '=dvg', 'verkehrsgesellschaft', 'verkehrsbetriebe', 'stadtwerke duisburg verkehr', 'ruhrbahn', 'rheinbahn', 'bogestra', 'abellio', 'eurobahn', 'national express', 'vias', 'db bahn', 'db automat', 'reifen', 'autoteile', 'kfz-werkstatt', 'werkstatt', 'autohaus', 'pitstop', 'vergölst', 'euromaster', 'elektroauto', 'ladesäule', 'ionity', 'ewe go', 'enbw mobility']),
  rule('gesundheit', ['apotheke', 'arzt', 'zahnarzt', 'praxis', 'klinik', 'krankenhaus', 'optiker', 'fielmann', 'apollo optik', 'physiotherapie', 'docmorris', 'shop apotheke', 'labor', 'zahnklinik', 'dental', 'orthopädie', 'orthopaedie', 'sanitätshaus', 'sanitaetshaus', 'hörgeräte', 'hoergeraete', 'kind hörgeräte', 'brille', 'mister spex', 'ärztehaus', 'aerztehaus', 'medizin', 'psychotherap', 'ergotherap', 'logopäd', 'heilpraktiker', 'radiologie', 'mvz']),
  rule('freizeit', ['kino', 'cinemaxx', 'cineplex', 'uci', 'theater', 'eventim', 'ticketmaster', 'steam', 'playstation', 'nintendo', 'mcfit', 'fitx', 'urban sports', 'clever fit', 'fitnessstudio', 'museum', 'zoo', 'schwimmbad', 'bowling', 'konzert', 'therme', 'freizeitbad', 'hallenbad', 'freibad', 'sauna', 'kletterhalle', 'boulder', 'trampolin', 'minigolf', 'kartbahn', 'freizeitpark', 'phantasialand', 'movie park', 'sportverein', 'tennis', 'golfclub', 'fitness', 'lotto', 'westlotto', 'spielhalle', 'sky ticket', 'tickets', 'stadion', 'msv duisburg']),
  rule('reisen', ['booking.com', 'airbnb', 'lufthansa', 'ryanair', 'eurowings', 'easyjet', 'condor', 'tui', 'expedia', 'hotel', 'hostel', 'ferienwohnung', 'check24 reise', 'flughafen']),
  rule('bildung', ['udemy', 'coursera', 'volkshochschule', 'vhs', 'hochschule', 'universität', 'semesterbeitrag', 'studierendenwerk', 'thalia', 'hugendubel', 'buchhandlung', 'fahrschule']),
  rule('kinder', ['kita', 'kindergarten', 'kindertagesstätte', 'hort', 'elternbeitrag', 'schulgeld', 'mytoys', 'babymarkt']),
  rule('steuern', ['finanzamt', 'bundeskasse', 'hauptzollamt', 'kraftfahrzeugsteuer', 'kfz-steuer', 'grundsteuer', 'grundbesitzabgaben', 'hundesteuer', 'steuerberater', 'gemeindekasse', 'stadtkasse']),
  rule('spenden', ['spende', 'unicef', 'wikimedia', 'ärzte ohne grenzen', 'greenpeace', 'wwf', 'caritas', 'diakonie', 'rotes kreuz', 'drk', 'brot für die welt', 'nabu']),
  rule('gebuehren', ['entgelt', 'kontoführung', 'gebühr', 'sollzins', 'dispozins', 'zinsen', 'rechnungsabschluss', 'abschluss']),
  rule('bargeld', ['geldautomat', 'bargeld', 'auszahlung', 'atm', 'bargeldauszahlung', 'cash']),
  rule('shopping', ['amazon', 'amzn', 'zalando', 'otto', 'ebay', 'mediamarkt', 'saturn', 'ikea', 'h&m', 'zara', 'primark', 'about you', 'tchibo', 'decathlon', 'c&a', 'tk maxx', 'deichmann', 'obi', 'hornbach', 'bauhaus', 'toom', 'apple store', 'galeria', 'shein', 'temu', 'action', 'kik', 'woolworth', 'paypal', 'klarna', 'kodi', 'tedi', 'nanu-nana', 'nanu nana', 'thomas philipps', 'poco', '=roller', 'xxxlutz', 'höffner', 'mömax', 'jysk', '=depot', 'dänisches bettenlager', 'kaufhof', 'karstadt', 'peek & cloppenburg', 'snipes', 'foot locker', 'jd sports', 'new yorker', 'takko', 'ernsting', 'nkd', 'bonprix', 'euronics', '=expert', 'conrad', 'notebooksbilliger', 'cyberport', 'alternate', 'hagebau', 'hellweg', 'globus baumarkt', 'sconto', 'fressnapf', 'zooplus', 'futterhaus', 'smyths', 'rofu', 'nike', 'adidas', 'puma', 'mango', '=only', 'jack & jones', 'reserved', 'sinsay', 'pepco', 'tk maxx', 'sportscheck', 'intersport', 'apotal', 'aliexpress', 'wish.com', 'vinted', 'kleinanzeigen', 'mediamarkt', 'media markt', 'baumarkt', '=blumen', 'gartencenter', 'dehner', 'kaufpark', 'outlet', 'juwelier', '=christ', 'pandora', 'thalia', 'handyshop', 'gamestop']),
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

// ---------- Symbole nach Art des Geschäfts ----------
// Genauer als das Kategorie-Symbol (z. B. ⛽ statt 🚗). Läuft lokal, es werden keine Logos geladen.
const ICON_RULES = [
  ['⛽', ['=total', 'totalenergies', 'aral', 'shell', 'esso', '=jet', '=orlen', '=agip', '=eni', '=avia', '=hem', '=q1', '=bft', '=tamoil', 'tankstelle', 'tankst', 'tank & rast', 'autohof', 'star tankstelle']],
  ['🧽', ['carwash', 'car wash', 'waschstraße', 'waschstrasse', 'waschanlage', 'mr. wash', 'mr wash', 'autowäsche']],
  ['🅿️', ['parkhaus', 'parken', 'apcoa', 'contipark', 'easypark', 'parkautomat', 'parkschein', 'parkticket']],
  ['🔌', ['ladesäule', 'ionity', 'ewe go', 'enbw mobility', 'elektroauto']],
  ['🔧', ['werkstatt', 'atu', 'pitstop', 'vergölst', 'euromaster', 'reifen', 'autoteile', 'autohaus', 'tüv', 'dekra']],
  ['🚆', ['deutsche bahn', 'db vertrieb', 'db fernverkehr', 'db regio', 'db bahn', 'flixtrain', 'abellio', 'eurobahn', 'national express', '=vias', 'deutschlandticket']],
  ['🚌', ['=dvg', 'verkehrsgesellschaft', 'verkehrsbetriebe', 'ruhrbahn', 'rheinbahn', 'bogestra', '=bvg', '=mvv', '=hvv', '=rmv', '=vrr', '=kvb', 'flixbus']],
  ['🚕', ['=uber', 'free now', 'freenow', '=bolt', 'taxi']],
  ['✈️', ['lufthansa', 'ryanair', 'eurowings', 'easyjet', 'condor', 'flughafen']],
  ['🏨', ['booking.com', 'airbnb', 'hotel', 'hostel', 'ferienwohnung']],
  ['🥖', ['bäckerei', 'baeckerei', 'backwerk', 'back-factory', 'backfactory', '=kamps', 'ditsch', 'lila bäcker', 'mr. baker', 'mr baker', 'malzers', 'backhaus', 'konditorei']],
  ['🥩', ['metzgerei', 'fleischerei']],
  ['🥤', ['getränkemarkt', 'getraenkemarkt', 'trinkgut', 'hol ab', 'getränke', 'getraenke']],
  ['🥙', ['döner', 'doener', 'kebap', 'kebab', 'imbiss', 'lokanta', 'grillhaus']],
  ['🍕', ['pizza', 'pizzeria', 'domino', 'trattoria', 'ristorante', 'losteria', "l'osteria", 'vapiano']],
  ['🍔', ['mcdonalds', "mcdonald's", 'burger king', '=burger', 'five guys', '=kfc', 'peter pane', 'hans im glück']],
  ['🍣', ['sushi']],
  ['🐟', ['nordsee']],
  ['☕', ['starbucks', 'coffee', 'café', '=cafe', 'balzac', 'tchibo', 'dunkin', 'tim hortons']],
  ['🍦', ['eiscafe', 'eiscafé', 'gelateria']],
  ['🛵', ['lieferando', '=wolt', 'uber eats', 'foodora', 'just eat']],
  ['🏪', ['kiosk', 'trinkhalle']],
  ['💊', ['apotheke', 'docmorris', 'shop apotheke', 'apotal']],
  ['🦷', ['zahnarzt', 'zahnklinik', 'dental', 'kieferorthop']],
  ['👓', ['optiker', 'fielmann', 'apollo optik', 'mister spex', 'brille']],
  ['🩺', ['arzt', 'praxis', 'klinik', 'krankenhaus', '=mvz', 'radiologie', 'physiotherapie']],
  ['🔨', ['baumarkt', '=obi', 'hornbach', 'bauhaus', '=toom', 'hagebau', 'hellweg']],
  ['🛋️', ['ikea', '=poco', '=roller', 'xxxlutz', 'höffner', 'mömax', '=jysk', 'sconto', 'dänisches bettenlager']],
  ['🐾', ['fressnapf', 'zooplus', 'futterhaus']],
  ['🌷', ['=blumen', 'gartencenter', 'dehner']],
  ['📦', ['amazon', '=amzn', 'aliexpress', 'temu', 'shein', 'wish.com', 'ebay', 'kleinanzeigen', '=otto']],
  ['📱', ['mediamarkt', 'media markt', 'saturn', 'euronics', '=expert', 'conrad', 'notebooksbilliger', 'cyberport', 'alternate', 'apple store', 'handyshop', 'gamestop']],
  ['👟', ['deichmann', 'snipes', 'foot locker', 'jd sports', '=nike', 'adidas', '=puma']],
  ['👕', ['h&m', '=zara', 'primark', 'c&a', 'takko', 'ernsting', '=nkd', 'new yorker', 'zalando', 'about you', 'bonprix', '=mango', 'jack & jones', 'peek & cloppenburg', 'tk maxx', 'kik', 'pepco', 'sinsay', 'reserved']],
  ['🧸', ['smyths', 'mytoys', 'rofu', 'babymarkt']],
  ['📚', ['thalia', 'hugendubel', 'buchhandlung']],
  ['💍', ['juwelier', '=christ', 'pandora']],
  ['💳', ['paypal', 'klarna']],
  ['🏧', ['geldautomat', 'bargeld', '=atm', 'bargeldauszahlung']],
  ['🏋️', ['mcfit', 'fitx', 'clever fit', 'fitnessstudio', 'fitness', 'urban sports']],
  ['🏊', ['therme', 'freizeitbad', 'hallenbad', 'freibad', 'schwimmbad', 'sauna']],
  ['🎬', ['kino', 'cinemaxx', 'cineplex', '=uci']],
  ['🎟️', ['eventim', 'ticketmaster', 'stadion', 'konzert', 'theater', 'museum', 'zoo', 'freizeitpark', 'phantasialand', 'movie park']],
  ['🍀', ['lotto', 'westlotto']],
  ['🎮', ['steam', 'playstation', 'nintendo', 'xbox']],
  ['🎵', ['spotify', 'deezer', 'apple music']],
  ['📺', ['netflix', 'disney', '=dazn', 'sky deutschland', 'prime video', 'youtube', 'rtl+', 'joyn', 'paramount']],
  ['⚡', ['stadtwerke', 'strom', 'e.on', '=eon', 'vattenfall', 'enbw', '=rwe', 'tibber', 'ostrom', 'lichtblick', 'yello', 'naturstrom']],
  ['📡', ['rundfunk', 'beitragsservice', 'ard zdf']],
  ['🏛️', ['finanzamt', 'stadtkasse', 'stadt duisburg', 'gemeindekasse', 'bundeskasse', 'hauptzollamt', 'bundesagentur']],
  ['🤲', ['spende', 'unicef', 'caritas', 'diakonie', 'rotes kreuz', '=drk']],
];
const ICONS = ICON_RULES.map(([icon, keys]) => ({ icon, keywords: rule('', keys).keywords }));

/** Symbol für Empfänger/Zweck (oder null, dann gilt das Kategorie-Symbol) */
export function merchantIcon(counterparty, purpose = null) {
  const text = normalize([counterparty, purpose].filter(Boolean).join(' '));
  if (!text.trim()) return null;
  // erst nur der Empfänger, dann mit Verwendungszweck (der nennt oft andere Firmen)
  const name = normalize(counterparty || '');
  for (const t of [name, text]) {
    if (!t.trim()) continue;
    for (const r of ICONS) if (r.keywords.some((k) => matches(k, t))) return r.icon;
  }
  return null;
}
