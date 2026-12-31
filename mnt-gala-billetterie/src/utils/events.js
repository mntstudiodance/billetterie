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
  // retire les « \ » d'échappement et tout ce qui suit un « | » (« BALCON \| Place numérotée… » = « BALCON »)
  return String(s || '').replace(/\\/g, '').split('|')[0].normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

// Une transaction peut mêler plusieurs catégories :
// lines = [{ category, count }]. Repli sur category/seatCount (anciennes données).
export function bookingLines(b) {
  // nettoie « BALCON \| Place numérotée… » (anciennes données mal analysées) en « BALCON »
  const clean = (l) => ({ ...l, category: String(l.category || '').replace(/\\/g, '').split('|')[0].trim() });
  if (b && Array.isArray(b.lines) && b.lines.length) return b.lines.map(clean);
  return b ? [clean({ category: b.category, count: b.seatCount })] : [];
}
