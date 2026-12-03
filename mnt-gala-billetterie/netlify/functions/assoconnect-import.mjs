// Reçoit un e-mail Assoconnect (envoyé par le script Google Apps Script),
// le valide, et crée la transaction dans Firestore. Idempotent.
import admin from 'firebase-admin';
import { parseAssoconnectEmail } from './lib-parse.mjs';

const ALLOWED_SENDER = 'app@infos-assoconnect.com';

function db() {
  if (!admin.apps.length) {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
  }
  return admin.firestore();
}

const json = (status, body) => ({ statusCode: status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { status: 'error', error: 'POST only' });
  if (!process.env.IMPORT_SECRET || event.headers['x-import-secret'] !== process.env.IMPORT_SECRET)
    return json(401, { status: 'error', error: 'unauthorized' });

  let p;
  try { p = JSON.parse(event.body || '{}'); } catch { return json(400, { status: 'error', error: 'bad json' }); }

  // N'accepte que les e-mails réellement émis par Assoconnect
  if (!String(p.from || '').toLowerCase().includes(ALLOWED_SENDER))
    return json(200, { status: 'ignored', reason: 'expéditeur non autorisé' });

  const r = parseAssoconnectEmail({ subject: p.subject, text: p.text });
  if (!r.ok) return json(200, { status: 'unparsed', errors: r.errors });

  const firestore = db();
  const docId = `${r.eventId}__${r.transactionNumber}`;

  // Avertit si une catégorie ne correspond à aucun bloc du plan
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
  const cfg = await firestore.doc(`venueConfig/${r.eventId}`).get();
  const names = new Set(((cfg.data() || {}).sections || []).map((s) => norm(s.name)));
  const unknown = r.lines.map((l) => l.category).filter((c) => !names.has(norm(c)));

  // Données privées (e-mail, noms) : écrites d'abord, idempotent, jamais lisibles côté navigateur
  await firestore.doc(`bookingPrivate/${docId}`).set({ email: r.email, names: r.names }, { merge: true });

  try {
    await firestore.doc(`bookings/${docId}`).create({
      eventId: r.eventId,
      transactionNumber: r.transactionNumber,
      category: r.lines.map((l) => l.category).join(' + '),
      seatCount: r.seatCount,
      lines: r.lines,
      status: 'pending',
      seatIds: [],
      source: 'assoconnect-email',
      messageId: p.messageId || null,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  } catch (e) {
    if (e.code === 6 || /already exists/i.test(e.message)) return json(200, { status: 'duplicate', docId });
    console.error(e);
    return json(500, { status: 'error', error: e.message }); // Apps Script réessaiera
  }
  return json(200, { status: 'created', docId, lines: r.lines, unknownCategories: unknown });
};
