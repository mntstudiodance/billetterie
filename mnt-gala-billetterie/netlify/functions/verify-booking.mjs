// Vérifie « numéro de transaction + e-mail de réservation » avant d'ouvrir le choix des places.
// L'e-mail et les noms sont stockés dans bookingPrivate/{id}, illisible depuis le navigateur.
import admin from 'firebase-admin';

function db() {
  if (!admin.apps.length) {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
  }
  return admin.firestore();
}
const json = (status, body) => ({ statusCode: status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const normEmail = (s) => String(s || '').replace(/\\/g, '').trim().toLowerCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAIL = { ok: false, error: 'NOT_FOUND' };

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { ok: false });
  let p;
  try { p = JSON.parse(event.body || '{}'); } catch { return json(400, { ok: false }); }
  const eventId = p.eventId;
  const tx = String(p.transactionNumber || '').replace(/^\s*#/, '').replace(/\s+/g, '');
  const email = normEmail(p.email);
  if (!['samedi', 'dimanche'].includes(eventId) || !/^[\w-]{1,40}$/.test(tx) || !email) { await sleep(400); return json(200, FAIL); }

  const firestore = db();
  const id = `${eventId}__${tx}`;
  const [b, priv] = await Promise.all([firestore.doc(`bookings/${id}`).get(), firestore.doc(`bookingPrivate/${id}`).get()]);
  // Même réponse que le numéro soit inconnu ou l'e-mail faux : on ne révèle pas quels numéros existent.
  if (!b.exists) { await sleep(400); return json(200, FAIL); }
  const pv = priv.exists ? priv.data() : {};
  if (pv.email && normEmail(pv.email) !== email) { await sleep(400); return json(200, FAIL); }
  return json(200, { ok: true, names: pv.names || [] });
};
