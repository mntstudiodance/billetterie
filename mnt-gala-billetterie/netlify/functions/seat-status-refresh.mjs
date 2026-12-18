// Après une vente (ou une place « déjà prise »), recopie l'état RÉEL des places concernées
// dans les résumés seatStatus/{date}__{bloc}. Le navigateur ne peut pas écrire ces résumés :
// c'est cette fonction (compte de service) qui le fait, en relisant les places dans la base.
// Idempotente et sans danger : elle ne fait que refléter la vérité de la collection `seats`.
import admin from 'firebase-admin';

function db() {
  if (!admin.apps.length) {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
  }
  return admin.firestore();
}
const json = (status, body) => ({ statusCode: status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { ok: false });
  let p;
  try { p = JSON.parse(event.body || '{}'); } catch { return json(400, { ok: false }); }
  const eventId = p.eventId;
  const ids = [...new Set(Array.isArray(p.seatIds) ? p.seatIds : [])];
  if (!['samedi', 'dimanche'].includes(eventId) || ids.length === 0 || ids.length > 40) return json(400, { ok: false });
  if (!ids.every((id) => typeof id === 'string' && id.length < 200 && id.startsWith(`${eventId}__`) && !id.includes('/')))
    return json(400, { ok: false });

  const firestore = db();
  const snaps = await firestore.getAll(...ids.map((id) => firestore.doc(`seats/${id}`)));
  const bySection = new Map();
  for (const s of snaps) {
    if (!s.exists) continue;
    const d = s.data();
    if (!bySection.has(d.sectionId)) bySection.set(d.sectionId, {});
    bySection.get(d.sectionId)[s.id] = d.status === 'sold' || d.status === 'blocked' ? d.status : admin.firestore.FieldValue.delete();
  }
  const batch = firestore.batch();
  for (const [sectionId, u] of bySection) {
    batch.set(
      firestore.doc(`seatStatus/${eventId}__${sectionId}`),
      { eventId, sectionId, u, updatedAt: admin.firestore.FieldValue.serverTimestamp() },
      { merge: true }
    );
  }
  await batch.commit();
  return json(200, { ok: true, blocks: bySection.size });
};
