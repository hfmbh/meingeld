// Tests für die Bankverbindung (Enable Banking). Nur erfundene Beispieldaten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

import { pickBalance, samePayment, sepaReference, splitDuplicates, toRow, toRows } from '../web/js/logic/bank.js';
import worker, { makeJwt } from '../web/bank-worker.js';

const tx = (over = {}) => ({
  entry_reference: 'REF-1',
  transaction_amount: { amount: '42.50', currency: 'EUR' },
  credit_debit_indicator: 'DBIT',
  status: 'BOOK',
  booking_date: '2026-03-02',
  value_date: '2026-03-02',
  creditor: { name: 'Beispiel  Stadtwerke GmbH' },
  creditor_account: { iban: 'DE89 3704 0044 0532 0130 00' },
  remittance_information: ['Abschlag März Kundennr 987654321', 'MREF+ MUSTER-0001 CRED+DE98ZZZ09999999999'],
  ...over,
});

test('Bankbuchung wird zur Importzeile', () => {
  const row = toRow(tx());
  assert.equal(row.date, '2026-03-02');
  assert.equal(row.amount, -42.5);
  assert.equal(row.counterparty, 'Beispiel Stadtwerke GmbH');
  assert.equal(row.counterpartyIban, 'DE89370400440532013000');
  assert.match(row.purpose, /^Abschlag März/);
  assert.equal(row.reference, 'MUSTER-0001 DE98ZZZ09999999999');
  assert.match(row.key, /^eb-/);
  // Gutschrift: Gegenseite ist der Zahler
  const credit = toRow(tx({ credit_debit_indicator: 'CRDT', debtor: { name: 'Muster Arbeitgeber AG' }, creditor: null }));
  assert.equal(credit.amount, 42.5);
  assert.equal(credit.counterparty, 'Muster Arbeitgeber AG');
  // Vorgemerkte Buchungen werden nicht übernommen
  assert.equal(toRow(tx({ status: 'PDNG' })), null);
});

test('gleiche Schlüssel ohne Bank-Referenz werden durchnummeriert', () => {
  const t = tx({ entry_reference: null });
  const rows = toRows([t, { ...t }]);
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].key, rows[1].key);
});

test('Mandatsreferenz aus Feldern oder Text', () => {
  assert.equal(sepaReference({ mandate_id: 'M-1', creditor_id: 'DE98ZZZ09999999999' }, ''), 'M-1 DE98ZZZ09999999999');
  assert.equal(sepaReference({}, 'Beitrag Mandatsreferenz: ABC12345'), 'ABC12345');
  assert.equal(sepaReference({}, 'Einkauf'), null);
});

test('Abgleich mit vorhandenen CSV-Umsätzen', () => {
  const rows = toRows([tx(), tx({ entry_reference: 'REF-2', booking_date: '2026-03-05', transaction_amount: { amount: '9.99' }, creditor: { name: 'Musterstream' }, creditor_account: null, remittance_information: ['Abo'] })]);
  const existing = [
    { id: 'k1:csv-a', accountId: 'k1', date: '2026-03-03', amount: -42.5, counterparty: 'BEISPIEL STADTWERKE', purpose: 'Abschlag' },
    { id: 'k1:csv-b', accountId: 'k1', date: '2026-03-05', amount: -12, counterparty: 'Musterstream', purpose: 'Abo' },
  ];
  const { fresh, duplicates } = splitDuplicates(rows, existing, 'k1');
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0][1].id, 'k1:csv-a');
  assert.equal(fresh.length, 1);
  assert.equal(fresh[0].amount, -9.99);
  // Schon per Bank abgerufen: bleibt bei den neuen Zeilen, importRows überspringt sie anhand der ID
  const again = splitDuplicates(rows, [{ id: `k1:${rows[0].key}`, accountId: 'k1', date: '2026-03-02', amount: -42.5 }], 'k1');
  assert.equal(again.fresh.length, 2);
  assert.equal(again.duplicates.length, 0);
});

test('gleicher Betrag, anderer Empfänger ist kein Duplikat', () => {
  const row = toRow(tx());
  assert.equal(samePayment(row, { date: '2026-03-02', amount: -42.5, counterparty: 'Anderer Laden', purpose: 'Einkauf' }), false);
  assert.equal(samePayment(row, { date: '2026-03-20', amount: -42.5, counterparty: 'Beispiel Stadtwerke', purpose: '' }), false);
  // Gleiche Kundennummer im Text reicht
  assert.equal(samePayment(row, { date: '2026-03-01', amount: -42.5, counterparty: 'SW Beispiel', purpose: 'KD 987654321' }), true);
});

test('Kontostand aus den Salden', () => {
  assert.equal(pickBalance([
    { balance_type: 'ITAV', balance_amount: { amount: '100.00' } },
    { balance_type: 'CLBD', balance_amount: { amount: '1234.567' } },
  ]), 1234.57);
  assert.equal(pickBalance([]), null);
});

// ---------- Worker ----------

async function testEnv() {
  const keys = await webcrypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const der = Buffer.from(await webcrypto.subtle.exportKey('pkcs8', keys.privateKey)).toString('base64');
  const pem = `-----BEGIN PRIVATE KEY-----\n${der.match(/.{1,64}/g).join('\n')}\n-----END PRIVATE KEY-----\n`;
  return { env: { EB_APP_ID: '00000000-0000-0000-0000-000000000000', EB_PRIVATE_KEY: pem, APP_TOKEN: 'geheim-123' }, publicKey: keys.publicKey };
}
const envPromise = testEnv();

test('Worker: JWT ist korrekt signiert', async () => {
  const { env, publicKey } = await envPromise;
  const jwt = await makeJwt(env, 1700000000);
  const [h, p, s] = jwt.split('.');
  const decode = (x) => JSON.parse(Buffer.from(x, 'base64url').toString());
  assert.deepEqual(decode(h), { typ: 'JWT', alg: 'RS256', kid: env.EB_APP_ID });
  assert.deepEqual(decode(p), { iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat: 1700000000, exp: 1700003600 });
  const ok = await webcrypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, Buffer.from(s, 'base64url'), new TextEncoder().encode(`${h}.${p}`));
  assert.equal(ok, true);
});

test('Worker: Zugangscode, erlaubte Aufrufe, Weiterleitung', async () => {
  const { env } = await envPromise;
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ aspsps: [{ name: 'Beispielbank', country: 'DE' }] }), { status: 200 });
  };
  try {
    const req = (path, opts = {}) => worker.fetch(new Request(`https://worker.example${path}`, opts), env);
    const status = await (await req('/status')).json();
    assert.deepEqual(status, { ok: true, missing: [], problem: null });
    const missing = await (await worker.fetch(new Request('https://worker.example/status'), { APP_TOKEN: 'x' })).json();
    assert.deepEqual(missing.missing, ['EB_APP_ID', 'EB_PRIVATE_KEY']);

    assert.equal((await req('/aspsps?country=DE')).status, 401);
    assert.equal((await req('/aspsps', { headers: { Authorization: 'Bearer falsch' } })).status, 401);
    assert.equal((await req('/payments', { method: 'POST', headers: { Authorization: 'Bearer geheim-123' }, body: '{}' })).status, 404);
    assert.equal(calls.length, 0);

    const ok = await req('/aspsps?country=DE', { headers: { Authorization: 'Bearer geheim-123', Origin: 'https://app.example' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('Access-Control-Allow-Origin'), 'https://app.example');
    assert.equal((await ok.json()).aspsps[0].name, 'Beispielbank');
    assert.equal(calls[0].url, 'https://api.enablebanking.com/aspsps?country=DE');
    assert.match(calls[0].init.headers.Authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);

    await req('/sessions', { method: 'POST', headers: { Authorization: 'Bearer geheim-123' }, body: '{"code":"abc"}' });
    assert.equal(calls[1].init.body, '{"code":"abc"}');

    const pre = await req('/sessions', { method: 'OPTIONS', headers: { Origin: 'https://app.example' } });
    assert.equal(pre.status, 204);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('Worker: Schlüssel in verschiedenen Formaten, klare Meldung bei ungültigem Inhalt', async () => {
  const { generateKeyPairSync, verify } = await import('node:crypto');
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pkcs1 = privateKey.export({ type: 'pkcs1', format: 'pem' });
  const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const check = async (pem) => {
    const jwt = await makeJwt({ EB_APP_ID: 'x', EB_PRIVATE_KEY: pem });
    const [h, p, s] = jwt.split('.');
    return verify('sha256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, 'base64url'));
  };
  assert.equal(await check(pkcs1), true, 'PKCS#1');
  assert.equal(await check(pkcs8.replace(/\n/g, '\\n')), true, '\\n als Text');
  assert.equal(await check(pkcs8.replace(/\n/g, ' ')), true, 'Leerzeichen statt Zeilenumbrüche');

  const status = async (key) => (await worker.fetch(new Request('https://worker.example/status'), { EB_APP_ID: 'x', APP_TOKEN: 't', EB_PRIVATE_KEY: key })).json();
  for (const bad of ['00000000-0000-0000-0000-000000000000', 'geheim-123', pkcs8.replace('MII', 'M-I')]) {
    const s = await status(bad);
    assert.equal(s.ok, false);
    assert.match(s.problem, /^EB_PRIVATE_KEY ist keine gültige Schlüsseldatei/);
  }
  assert.deepEqual(await status(pkcs8), { ok: true, missing: [], problem: null });
});

test('Dauerauftrag aus Bank-Code oder Text erkennen', async () => {
  const { isStandingOrder } = await import('../web/js/logic/bank.js');
  assert.equal(isStandingOrder({ bank_transaction_code: { code: 'PMNT', sub_code: 'STDO' } }), true);
  assert.equal(isStandingOrder({ bank_transaction_code: { proprietary: 'NSTO+117+9310' } }), true);
  assert.equal(isStandingOrder({ bank_transaction_code: { description: 'DAUERAUFTRAG' } }), true);
  assert.equal(isStandingOrder({}, 'Miete Januar'), false);
  assert.equal(toRow(tx({ bank_transaction_code: { sub_code: 'STDO' } })).standingOrder, true);
});
