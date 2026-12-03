export const EVENTS = [
  { id: 'samedi', label: 'Samedi 5 juin 2027', shortLabel: 'Samedi 5 juin' },
  { id: 'dimanche', label: 'Dimanche 6 juin 2027', shortLabel: 'Dimanche 6 juin' },
];

export function eventLabel(eventId) {
  return EVENTS.find((e) => e.id === eventId)?.label || eventId;
}

// Le client saisit seulement les chiffres (le « # » est pré-affiché devant le
// champ) ; on tolère malgré tout un « # » collé et les espaces.
export function cleanTransactionId(raw) {
  return String(raw || '').replace(/^\s*#/, '').replace(/\s+/g, '');
}

export function bookingDocId(eventId, transactionId) {
  return `${eventId}__${cleanTransactionId(transactionId)}`;
}

// Compare deux noms de catégorie sans tenir compte de la casse ni des accents
// (« ORCHESTRE » côté Assoconnect = « Orchestre » côté plan).
export function normCat(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

// Une transaction peut mêler plusieurs catégories :
// lines = [{ category, count }]. Repli sur category/seatCount (anciennes données).
export function bookingLines(b) {
  if (b && Array.isArray(b.lines) && b.lines.length) return b.lines;
  return b ? [{ category: b.category, count: b.seatCount }] : [];
}
