// Résumés d'état des places, un document par bloc : seatStatus/{date}__{blocId}
//   { eventId, sectionId, u: { "<seatId>": "sold" | "blocked" }, updatedAt }
// Seules les places INDISPONIBLES y figurent. Le client lit ~10 petits documents
// au lieu des ~850 places. La vérité reste la collection `seats` (la validation
// d'une vente relit toujours la place elle-même) ; ces résumés sont une copie,
// que l'admin peut reconstruire à tout moment (bouton « Resynchroniser »).
import { collection, deleteField, doc, getDoc, getDocs, query, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { buildSeatList } from './seatMap';

export const statusDocId = (eventId, sectionId) => `${eventId}__${sectionId}`;

const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

// Regroupe des places (documents `seats`) par bloc : Map<sectionId, { seatId: 'sold'|'blocked'|null }>
// null = disponible (à retirer du résumé).
export function groupStatus(seatDocs) {
  const bySection = new Map();
  for (const s of seatDocs) {
    if (!bySection.has(s.sectionId)) bySection.set(s.sectionId, {});
    bySection.get(s.sectionId)[s.id] = s.status === 'sold' || s.status === 'blocked' ? s.status : null;
  }
  return bySection;
}

// Reconstruit le Map<seatId, infos> attendu par le plan, à partir de la configuration
// du plan (toutes les places) et des résumés (places indisponibles).
export function seatsMapFromStatus(eventId, config, statusDocs) {
  const unavailable = {};
  for (const d of statusDocs) Object.assign(unavailable, d.u || {});
  const map = new Map();
  for (const s of buildSeatList(eventId, config)) {
    map.set(s.seatId, {
      eventId,
      sectionId: s.sectionId,
      sectionName: s.sectionName,
      row: s.row,
      number: s.number,
      status: unavailable[s.seatId] || 'available',
    });
  }
  return map;
}

// ADMIN — met à jour le résumé pour quelques places (relit ces places pour recopier leur état réel).
export async function refreshSeatStatus(db, eventId, seatIds) {
  const ids = [...new Set(seatIds)];
  if (!ids.length) return;
  const snaps = await Promise.all(ids.map((id) => getDoc(doc(db, 'seats', id))));
  const seatDocs = snaps.filter((s) => s.exists()).map((s) => ({ id: s.id, ...s.data() }));
  const batch = writeBatch(db);
  for (const [sectionId, changes] of groupStatus(seatDocs)) {
    const u = {};
    for (const [id, st] of Object.entries(changes)) u[id] = st || deleteField();
    batch.set(doc(db, 'seatStatus', statusDocId(eventId, sectionId)), { eventId, sectionId, u, updatedAt: serverTimestamp() }, { merge: true });
  }
  await batch.commit();
}

// ADMIN — reconstruit TOUS les résumés d'une date depuis les places. Retourne le nombre de blocs écrits.
export async function syncSeatStatus(db, eventId, config, seatDocsIn = null) {
  let seatDocs = seatDocsIn;
  if (!seatDocs) {
    const snap = await getDocs(query(collection(db, 'seats'), where('eventId', '==', eventId)));
    seatDocs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
  const sectionIds = new Set((config?.sections || []).map((s) => s.id));
  for (const s of seatDocs) sectionIds.add(s.sectionId);
  const grouped = groupStatus(seatDocs);

  const ops = [];
  for (const sectionId of sectionIds) {
    const u = {};
    for (const [id, st] of Object.entries(grouped.get(sectionId) || {})) if (st) u[id] = st;
    ops.push((b) => b.set(doc(db, 'seatStatus', statusDocId(eventId, sectionId)), { eventId, sectionId, u, updatedAt: serverTimestamp() }));
  }
  // supprime les résumés de blocs qui n'existent plus
  const old = await getDocs(query(collection(db, 'seatStatus'), where('eventId', '==', eventId)));
  old.forEach((d) => {
    if (!sectionIds.has(d.data().sectionId)) ops.push((b) => b.delete(d.ref));
  });
  for (const group of chunk(ops, 400)) {
    const batch = writeBatch(db);
    group.forEach((op) => op(batch));
    await batch.commit();
  }
  return sectionIds.size;
}
