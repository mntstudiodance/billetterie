// Envoi des billets par e-mail : le navigateur génère le PDF et le confie à la fonction
// Netlify « send-tickets », qui vérifie la transaction + l'e-mail d'achat puis envoie le
// message via Brevo. L'e-mail part toujours à l'adresse de l'achat, jamais ailleurs.
import { getTicketsPdfDataUri } from './ticketPdf';

// event: { eventName, eventDates, venueName, showTime, doorsOpen }
// seats: [{ seatId, sectionName, row, number, holder }]
export async function emailTickets({ eventId, transactionNumber, email, event, seats, transactionId }) {
  const uri = await getTicketsPdfDataUri({ event, seats, transactionId });
  const pdfBase64 = uri.split('base64,').pop();
  const res = await fetch('/.netlify/functions/send-tickets', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ eventId, transactionNumber, email, pdfBase64 }),
  });
  let out = {};
  try { out = await res.json(); } catch (e) { /* réponse illisible */ }
  if (!res.ok || !out.ok) throw new Error(out.error || 'EMAIL_FAILED');
  return out;
}
