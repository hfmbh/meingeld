// Firmenlogos: bekannte Geschäfte → Webadresse. Das Logo (Favicon) lädt die App nur, wenn es in den
// Einstellungen eingeschaltet ist, über einen öffentlichen Icon-Dienst. Dabei wird nur die Webadresse
// abgefragt – keine Beträge, Daten oder Verwendungszwecke. Reine Logik (testbar).

import { matches, normalize } from './categorizer.js';

/** [Webadresse, Schlüsselwörter] – wie in der Kategorie-Erkennung; "=" = nur als ganzes Wort */
const DOMAINS = [
  // Lebensmittel
  ['aldi-sued.de', ['aldi sued', 'aldi süd']], ['aldi-nord.de', ['aldi nord', 'aldi gmbh', 'aldi se', '=aldi']],
  ['lidl.de', ['lidl']], ['rewe.de', ['rewe']], ['edeka.de', ['edeka']], ['netto-online.de', ['netto marken', 'netto filiale', '=netto']],
  ['penny.de', ['penny']], ['kaufland.de', ['kaufland']], ['norma-online.de', ['=norma']], ['globus.de', ['globus']],
  ['real.de', ['=real']], ['trinkgut.de', ['trinkgut']], ['marktkauf.de', ['marktkauf']], ['denns.de', ['denns']], ['alnatura.de', ['alnatura']],
  ['kamps.de', ['=kamps']], ['backwerk.de', ['backwerk']], ['ditsch.de', ['ditsch']], ['flink.com', ['=flink']], ['picnic.app', ['picnic']],
  // Drogerie
  ['dm.de', ['dm-drogerie', 'dm drogerie', '=dm']], ['rossmann.de', ['rossmann']], ['mueller.de', ['müller drogerie', 'mueller drogerie']],
  ['douglas.de', ['douglas']], ['budni.de', ['budni']],
  // Tankstellen, Auto
  ['totalenergies.de', ['=total', 'totalenergies']], ['aral.de', ['=aral']], ['shell.de', ['=shell']], ['esso.de', ['=esso']],
  ['jet-tankstellen.de', ['=jet']], ['orlen-deutschland.de', ['=orlen']], ['agip.de', ['=agip', '=eni']], ['avia.de', ['=avia']],
  ['hem-tankstelle.de', ['=hem']], ['westfalen.com', ['westfalen tankstelle']], ['tank.rast.de', ['tank & rast', 'tank und rast']],
  ['mrwash.de', ['mr. wash', 'mr wash']], ['atu.de', ['=atu']], ['adac.de', ['=adac']], ['apcoa.de', ['apcoa']], ['contipark.de', ['contipark']],
  ['easypark.de', ['easypark']], ['sixt.de', ['=sixt']], ['ionity.eu', ['ionity']],
  // Bahn, Bus, Reisen
  ['bahn.de', ['deutsche bahn', 'db vertrieb', 'db fernverkehr', 'db regio', 'db bahn']], ['flixbus.de', ['flixbus', 'flixtrain']],
  ['dvg-duisburg.de', ['=dvg', 'duisburger verkehrs']], ['ruhrbahn.de', ['ruhrbahn']], ['rheinbahn.de', ['rheinbahn']], ['bogestra.de', ['bogestra']],
  ['vrr.de', ['=vrr']], ['uber.com', ['=uber', 'uber eats']], ['free-now.com', ['free now', 'freenow']], ['bolt.eu', ['=bolt']],
  ['lufthansa.com', ['lufthansa']], ['ryanair.com', ['ryanair']], ['eurowings.com', ['eurowings']], ['easyjet.com', ['easyjet']], ['condor.com', ['condor']],
  ['booking.com', ['booking.com']], ['airbnb.de', ['airbnb']], ['tui.com', ['=tui']], ['expedia.de', ['expedia']],
  // Essen
  ['mcdonalds.de', ['mcdonalds', "mcdonald's"]], ['burgerking.de', ['burger king']], ['kfc.de', ['=kfc']], ['subway.com', ['subway']],
  ['starbucks.de', ['starbucks']], ['nordsee.com', ['nordsee']], ['vapiano.com', ['vapiano']], ['dominos.de', ['domino']],
  ['lieferando.de', ['lieferando']], ['wolt.com', ['=wolt']], ['dunkindonuts.de', ['dunkin']], ['tchibo.de', ['tchibo']],
  // Shopping
  ['amazon.de', ['amazon', '=amzn']], ['paypal.com', ['paypal']], ['klarna.com', ['klarna']], ['ebay.de', ['ebay']], ['kleinanzeigen.de', ['kleinanzeigen']],
  ['zalando.de', ['zalando']], ['otto.de', ['=otto']], ['aboutyou.de', ['about you']], ['temu.com', ['temu']], ['shein.com', ['shein']], ['aliexpress.com', ['aliexpress']],
  ['mediamarkt.de', ['mediamarkt', 'media markt']], ['saturn.de', ['saturn']], ['euronics.de', ['euronics']], ['conrad.de', ['conrad']],
  ['notebooksbilliger.de', ['notebooksbilliger']], ['cyberport.de', ['cyberport']], ['apple.com', ['apple.com', 'apple store', 'apple services', 'icloud']],
  ['ikea.com', ['ikea']], ['poco.de', ['=poco']], ['roller.de', ['=roller']], ['xxxlutz.de', ['xxxlutz']], ['hoeffner.de', ['höffner']], ['moemax.de', ['mömax']],
  ['jysk.de', ['=jysk']], ['depot-online.com', ['=depot']], ['obi.de', ['=obi']], ['hornbach.de', ['hornbach']], ['bauhaus.info', ['bauhaus']],
  ['toom.de', ['=toom']], ['hagebau.de', ['hagebau']], ['hellweg.de', ['hellweg']], ['fressnapf.de', ['fressnapf']], ['zooplus.de', ['zooplus']],
  ['kodi.de', ['=kodi']], ['tedi.com', ['=tedi']], ['action.com', ['=action']], ['thomas-philipps.de', ['thomas philipps']], ['woolworth.de', ['woolworth']],
  ['hm.com', ['h&m']], ['zara.com', ['=zara']], ['primark.com', ['primark']], ['c-and-a.com', ['c&a']], ['takko.com', ['takko']], ['kik.de', ['=kik']],
  ['ernstings-family.de', ['ernsting']], ['nkd.com', ['=nkd']], ['newyorker.de', ['new yorker']], ['tkmaxx.de', ['tk maxx']], ['deichmann.com', ['deichmann']],
  ['snipes.com', ['snipes']], ['footlocker.de', ['foot locker']], ['decathlon.de', ['decathlon']], ['intersport.de', ['intersport']], ['thalia.de', ['thalia']],
  ['douglas.de', ['douglas']], ['galeria.de', ['galeria', 'kaufhof', 'karstadt']], ['smyths-toys.com', ['smyths']], ['christ.de', ['=christ']], ['pandora.net', ['pandora']],
  // Gesundheit
  ['fielmann.de', ['fielmann']], ['apollo.de', ['apollo optik']], ['docmorris.de', ['docmorris']], ['shop-apotheke.com', ['shop apotheke']],
  // Abos, Telefon, Energie
  ['netflix.com', ['netflix']], ['spotify.com', ['spotify']], ['disneyplus.com', ['disney']], ['dazn.com', ['=dazn']], ['sky.de', ['sky deutschland']],
  ['youtube.com', ['youtube']], ['audible.de', ['audible']], ['openai.com', ['openai', 'chatgpt']], ['microsoft.com', ['microsoft']], ['adobe.com', ['adobe']],
  ['google.com', ['google']], ['playstation.com', ['playstation']], ['nintendo.de', ['nintendo']], ['steampowered.com', ['=steam']],
  ['telekom.de', ['telekom']], ['vodafone.de', ['vodafone']], ['o2online.de', ['=o2', 'telefonica']], ['1und1.de', ['1&1', '1und1']],
  ['congstar.de', ['congstar']], ['drillisch-online.de', ['drillisch']], ['winsim.de', ['winsim']], ['fraenk.de', ['fraenk']], ['freenet.de', ['freenet']],
  ['eon.de', ['e.on', '=eon']], ['vattenfall.de', ['vattenfall']], ['enbw.com', ['enbw']], ['rwe.com', ['=rwe']], ['tibber.com', ['tibber']],
  ['swdu.de', ['stadtwerke duisburg']], ['rundfunkbeitrag.de', ['rundfunk', 'beitragsservice']],
  // Versicherungen, Banken
  ['allianz.de', ['allianz']], ['huk.de', ['=huk', 'huk-coburg']], ['axa.de', ['=axa']], ['ergo.de', ['=ergo']], ['devk.de', ['=devk']],
  ['arag.de', ['=arag']], ['debeka.de', ['debeka']], ['tk.de', ['techniker krankenkasse']], ['aok.de', ['=aok']],
  ['sparkasse.de', ['sparkasse']], ['volksbank.de', ['volksbank']], ['ing.de', ['=ing', 'ing-diba']], ['dkb.de', ['=dkb']], ['comdirect.de', ['comdirect']],
  ['consorsfinanz.de', ['consors finanz']], ['targobank.de', ['targobank']], ['traderepublic.com', ['trade republic']], ['scalable.capital', ['scalable capital']],
  ['n26.com', ['=n26']], ['commerzbank.de', ['commerzbank']], ['deutsche-bank.de', ['deutsche bank']], ['postbank.de', ['postbank']], ['lbs.de', ['=lbs']],
  // Fitness, Freizeit
  ['mcfit.com', ['mcfit']], ['fitx.de', ['=fitx']], ['clever-fit.com', ['clever fit']], ['urbansportsclub.com', ['urban sports']],
  ['cinemaxx.de', ['cinemaxx']], ['cineplex.de', ['cineplex']], ['eventim.de', ['eventim']], ['westlotto.de', ['westlotto', 'lotto']],
  // Ämter
  ['arbeitsagentur.de', ['bundesagentur', 'familienkasse']], ['igmetall.de', ['ig metall', '=igm']],
];
const RULES = DOMAINS.map(([domain, keys]) => ({
  domain, keywords: keys.map((k) => (k.startsWith('=') ? `=${normalize(k.slice(1)).trim()}` : normalize(k).trim())),
}));

/** Webadresse eines bekannten Geschäfts (oder null) – zuerst nur der Empfänger, dann mit Verwendungszweck */
export function merchantDomain(counterparty, purpose = null) {
  const name = normalize(counterparty || '');
  const both = normalize([counterparty, purpose].filter(Boolean).join(' '));
  for (const text of [name, both]) {
    if (!text.trim()) continue;
    for (const r of RULES) if (r.keywords.some((k) => matches(k, text))) return r.domain;
  }
  return null;
}

/** Adresse des Logos beim Icon-Dienst (DuckDuckGo: ohne Konto, ohne Cookies) */
export const logoUrl = (domain) => `https://icons.duckduckgo.com/ip3/${domain}.ico`;
