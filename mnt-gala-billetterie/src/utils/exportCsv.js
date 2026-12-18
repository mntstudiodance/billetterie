// Export des transactions au format CSV lisible directement par Excel (français) :
// séparateur « ; », encodage UTF-8 avec BOM (accents corrects), retours Windows.
import { eventLabel } from './events';

const cell = (v) => {
  const t = String(v ?? '');
  return /[";\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

// Rend un identifiant de place lisible : "samedi__OR-P10" -> "Orchestre Or P10"
function seatLabel(seatId, sections) {
  const rest = String(seatId).split('__').slice(1).join('__');
  const sec = (sections || []).find((s) => rest.startsWith(`${s.id}-`));
  if (!sec) return rest;
  const rn = rest.slice(sec.id.length + 1);
  const m = rn.match(/^(.*?)(\d+)$/);
  return `${sec.name} ${m ? `${m[1]}${m[2]}` : rn}`;
}

const fmt = (ts) => {
  const d = ts?.toDate?.();
  return d ? `${d.toLocaleDateString('fr-FR')} ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : '';
};

export function bookingsToCsv(bookings, configsByEvent) {
  const head = ['Date', 'N° transaction', 'Catégories', 'Places', 'Statut', 'Sièges attribués', 'Origine', 'Créée le', 'Billets émis le'];
  const rows = bookings.map((b) => {
    const lines = Array.isArray(b.lines) && b.lines.length ? b.lines : [{ category: b.category, count: b.seatCount }];
    const sections = configsByEvent[b.eventId]?.sections || [];
    return [
      eventLabel(b.eventId),
      b.transactionNumber || b.id,
      lines.map((l) => `${l.count}× ${l.category}`).join(' + '),
      b.seatCount,
      b.status === 'completed' ? 'Billets émis' : 'En attente',
      (b.seatIds || []).map((id) => seatLabel(id, sections)).join(', '),
      b.source === 'assoconnect-email' ? 'Import Assoconnect' : 'Saisie manuelle',
      fmt(b.createdAt),
      fmt(b.completedAt),
    ];
  });
  return '\uFEFF' + [head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n');
}

export function downloadCsv(filename, text) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
