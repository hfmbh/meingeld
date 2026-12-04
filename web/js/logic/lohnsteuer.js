// Lohnsteuer, Solidaritätszuschlag und Kirchensteuer nach dem amtlichen Programmablaufplan (PAP) 2026
// des Bundesfinanzministeriums (BMF-Schreiben vom 12.11.2025), für Arbeitnehmer ohne Versorgungsbezüge.
// Gerechnet wird in Euro; die Rundungen folgen dem PAP (abrunden auf Cent bzw. Euro, Vorsorgepauschale aufrunden).
// Reine Rechenlogik (testbar).

const floor2 = (x) => Math.floor(x * 100 + 1e-6) / 100;
const floor0 = (x) => Math.floor(x + 1e-9);
const ceil0 = (x) => Math.ceil(x - 1e-9);

/** Werte für 2026 (für spätere Jahre weiterverwendet, bis neue Werte eingetragen sind) */
export const PARAMS_2026 = {
  year: 2026,
  bbgRv: 101400, // Beitragsbemessungsgrenze Renten-/Arbeitslosenversicherung (Jahr)
  bbgKv: 69750, // Beitragsbemessungsgrenze Kranken-/Pflegeversicherung (Jahr)
  rvAn: 0.093,
  avAn: 0.013,
  kvAn: 0.07, // ermäßigter Satz für die Vorsorgepauschale, AN-Anteil
  pvAn: 0.018,
  pvKinderlos: 0.006,
  pvAbschlagJeKind: 0.0025,
  gfb: 12348,
  solzFrei: 20350,
  kfbVoll: 9756, // Kinderfreibetrag + Betreuungsfreibetrag (beide Elternteile) je Zähler
  kfbHalb: 4878,
  anp: 1230, // Arbeitnehmer-Pauschbetrag
  sap: 36, // Sonderausgaben-Pauschbetrag
  efa: 4260, // Entlastungsbetrag Alleinerziehende (Steuerklasse II)
  w1: 14071, w2: 34939, w3: 222260, // Steuerklasse V/VI
};

/** Einkommensteuertarif 2026 (§ 32a EStG) für ein zu versteuerndes Einkommen X (ganze Euro) */
export function tarif2026(X, p = PARAMS_2026) {
  if (X < p.gfb + 1) return 0;
  if (X < 17800) {
    const y = Math.floor(((X - p.gfb) / 10000) * 1e6 + 1e-6) / 1e6;
    return floor0((y * 914.51 + 1400) * y);
  }
  if (X < 69879) {
    const y = Math.floor(((X - 17799) / 10000) * 1e6 + 1e-6) / 1e6;
    return floor0((y * 173.1 + 2397) * y + 1034.87);
  }
  if (X < 277826) return floor0(X * 0.42 - 11135.63);
  return floor0(X * 0.45 - 19470.38);
}

function stkl56(zx, p) {
  const up = (z) => {
    const st1 = tarif2026(floor0(z * 1.25), p);
    const st2 = tarif2026(floor0(z * 0.75), p);
    const diff = (st1 - st2) * 2;
    const mist = floor0(z * 0.14);
    return Math.max(mist, diff);
  };
  if (zx > p.w2) {
    let st = up(p.w2);
    if (zx > p.w3) {
      st = floor0(st + (p.w3 - p.w2) * 0.42);
      return floor0(st + (zx - p.w3) * 0.45);
    }
    return floor0(st + (zx - p.w2) * 0.42);
  }
  let st = up(zx);
  if (zx > p.w1) {
    const vergl = st;
    const hoch = floor0(up(p.w1) + (zx - p.w1) * 0.42);
    st = Math.min(hoch, vergl);
  }
  return st;
}

/**
 * Jahressteuer für einen Jahresarbeitslohn.
 * o: { stkl, kvz (Zusatzbeitrag in %), pvKinder (Kinder unter 25 für den PV-Abschlag), kinderlos, rvPflicht, pkv }
 */
function jahr(zre4, o, p, { mitKfb = false } = {}) {
  const stkl = o.stkl;
  // Freibeträge (MZTABFB)
  let ztabfb = 0;
  let kztab = 1;
  if (stkl < 6) ztabfb += zre4 > 0 ? Math.min(p.anp, ceil0(zre4)) : 0;
  if (stkl < 6) ztabfb += p.sap;
  if (stkl === 2) ztabfb += p.efa;
  if (stkl === 3) kztab = 2;
  if (mitKfb) {
    if (stkl <= 3) ztabfb += floor0((o.zkf || 0) * p.kfbVoll);
    else if (stkl === 4) ztabfb += floor0((o.zkf || 0) * p.kfbHalb);
  }
  ztabfb = floor2(ztabfb);

  // Vorsorgepauschale (UPEVP)
  const vp = zre4;
  const vspr = o.rvPflicht === false ? 0 : floor2(Math.min(vp, p.bbgRv) * p.rvAn);
  let pvSatz = p.pvAn;
  if (o.kinderlos) pvSatz += p.pvKinderlos;
  else pvSatz -= Math.max(0, Math.min(4, (o.pvKinder || 0) - 1)) * p.pvAbschlagJeKind;
  const kvSatz = p.kvAn + (o.kvz || 0) / 200;
  let vspkvpv;
  if (o.pkv) vspkvpv = stkl === 6 ? 0 : Math.max(0, floor2((o.pkv.beitrag || 0) * 12) - floor2((o.pkv.agZuschuss || 0) * 12));
  else vspkvpv = floor2(Math.min(vp, p.bbgKv) * (kvSatz + pvSatz));
  let vsp = ceil0(vspkvpv + vspr);
  if (stkl !== 6 && o.avPflicht !== false) {
    const vspalv = floor2(Math.min(vp, p.bbgRv) * p.avAn);
    const vsphb = Math.min(1900, floor2(vspalv + vspkvpv));
    vsp = Math.max(vsp, ceil0(vspr + vsphb));
  }

  const zve = zre4 - ztabfb - vsp;
  const x = zve < 1 ? 0 : floor0(zve / kztab);
  const st = stkl < 5 ? tarif2026(x, p) * kztab : stkl56(x, p);
  return { st, zve, kztab };
}

/**
 * Monatliche Abzüge für laufenden Arbeitslohn (und optional einen sonstigen Bezug im selben Monat).
 * @param input { brutto: steuerpflichtiger laufender Monatslohn, sonstig: sonstiger Bezug (z. B. Weihnachtsgeld),
 *   jahresLaufend: voraussichtlicher Jahresarbeitslohn ohne den sonstigen Bezug (Standard: brutto × 12),
 *   stkl, zkf (Kinderfreibeträge), kvz, pvKinder, kinderlos, kirche (bool), kistSatz (0,09 in NRW), pkv }
 * @returns { lst, soli, kist, lstSonstig, soliSonstig, kistSonstig } in Euro (Monat)
 */
export function lohnsteuer(input, p = PARAMS_2026) {
  const o = { stkl: 1, zkf: 0, kvz: 2.9, pvKinder: 0, kinderlos: false, kirche: false, kistSatz: 0.09, ...input };
  const zre4 = floor2((o.brutto || 0) * 12);
  const { st } = jahr(zre4, o, p);
  const lstJahr = st;
  const lst = floor0((lstJahr * 100) / 12) / 100;

  // Bemessungsgrundlage für Soli/Kirchensteuer: mit Kinderfreibeträgen
  const jbmg = o.zkf > 0 ? jahr(zre4, o, p, { mitKfb: true }).st : lstJahr;
  const kztab = o.stkl === 3 ? 2 : 1;
  const solzFrei = p.solzFrei * kztab;
  let soli = 0;
  if (jbmg > solzFrei) {
    const solzJ = Math.min(floor2((jbmg * 5.5) / 100), floor2(((jbmg - solzFrei) * 11.9) / 100));
    soli = floor0((solzJ * 100) / 12) / 100;
  }
  const kist = o.kirche ? floor2(((floor0((jbmg * 100) / 12) / 100) * o.kistSatz)) : 0;

  // Sonstiger Bezug (Jahressonderzahlung u. ä.): Differenz der Jahressteuer mit und ohne
  let lstSonstig = 0; let soliSonstig = 0; let kistSonstig = 0;
  if (o.sonstig > 0) {
    const jre4 = floor2(o.jahresLaufend ?? zre4);
    const ohne = jahr(jre4, o, p).st;
    const mit = jahr(floor2(jre4 + o.sonstig), o, p);
    lstSonstig = Math.max(0, floor0(mit.st - ohne));
    const solzBasis = o.zkf > 0 ? jahr(floor2(jre4 + o.sonstig), o, p, { mitKfb: true }).st : mit.st;
    soliSonstig = solzBasis > solzFrei ? floor2((lstSonstig * 5.5) / 100) : 0;
    kistSonstig = o.kirche ? floor2(lstSonstig * o.kistSatz) : 0;
  }
  return { lst, soli, kist, lstSonstig, soliSonstig, kistSonstig };
}
