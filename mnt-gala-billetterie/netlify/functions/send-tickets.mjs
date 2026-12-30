// Envoie à l'acheteur ses billets (PDF en pièce jointe) + le récapitulatif de ses places, via Brevo.
// Sécurité : numéro de transaction + e-mail d'achat vérifiés ici ; l'envoi se fait uniquement à
// l'adresse de l'achat ; la transaction doit être validée (places choisies) ; 5 envois maximum.
// Variables Netlify : BREVO_API_KEY (clé API v3 de Brevo), FIREBASE_SERVICE_ACCOUNT,
// MAIL_FROM (facultatif, défaut contact@mntstudiodance.fr).
import admin from 'firebase-admin';

const MAX_SENDS = 5;
const DATES = { samedi: 'Samedi 5 juin 2027', dimanche: 'Dimanche 6 juin 2027' };

function db() {
  if (!admin.apps.length) {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
  }
  return admin.firestore();
}
const json = (status, body) => ({ statusCode: status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const normEmail = (s) => String(s || '').replace(/\\/g, '').trim().toLowerCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { ok: false });
  if (!process.env.BREVO_API_KEY) return json(500, { ok: false, error: 'NOT_CONFIGURED' });
  let p;
  try { p = JSON.parse(event.body || '{}'); } catch { return json(400, { ok: false }); }

  const eventId = p.eventId;
  const tx = String(p.transactionNumber || '').replace(/^\s*#/, '').replace(/\s+/g, '');
  const typed = normEmail(p.email);
  const pdf = String(p.pdfBase64 || '');
  if (!DATES[eventId] || !/^[\w-]{1,40}$/.test(tx) || !typed.includes('@') || pdf.length < 1000 || pdf.length > 5_000_000 || !/^[A-Za-z0-9+/=]+$/.test(pdf))
    return json(400, { ok: false, error: 'BAD_REQUEST' });

  const firestore = db();
  const id = `${eventId}__${tx}`;
  const privRef = firestore.doc(`bookingPrivate/${id}`);
  const [b, priv] = await Promise.all([firestore.doc(`bookings/${id}`).get(), privRef.get()]);
  const pv = priv.exists ? priv.data() : {};
  if (!b.exists || (pv.email && normEmail(pv.email) !== typed)) { await sleep(400); return json(200, { ok: false, error: 'NOT_FOUND' }); }

  const booking = b.data();
  if (booking.status !== 'completed' || !Array.isArray(booking.seatIds) || booking.seatIds.length === 0)
    return json(200, { ok: false, error: 'NOT_COMPLETED' });
  if ((pv.emailsSent || 0) >= MAX_SENDS) return json(200, { ok: false, error: 'LIMIT' });

  const [cfgSnap, ...seatSnaps] = await firestore.getAll(
    firestore.doc(`venueConfig/${eventId}`),
    ...booking.seatIds.map((s) => firestore.doc(`seats/${s}`))
  );
  const cfg = cfgSnap.exists ? cfgSnap.data() : {};
  const seats = seatSnaps
    .filter((s) => s.exists)
    .map((s) => s.data())
    .sort((a, c) => String(a.sectionName).localeCompare(String(c.sectionName)) || String(a.row).localeCompare(String(c.row)) || a.number - c.number);

  const eventName = cfg.eventName || 'Gala MNT Studio Dance';
  const when = DATES[eventId];
  const hours = [cfg.showTime && `Spectacle : ${cfg.showTime}`, cfg.doorsOpen && `Ouverture des portes : ${cfg.doorsOpen}`].filter(Boolean);
  const place = cfg.venueName || 'Théâtre de Sénart, Lieusaint';
  const link = `${process.env.URL || ''}/${eventId}/r/${tx}`;

  const lines = seats.map((s) => `${s.holder ? s.holder + ' — ' : ''}${s.sectionName}, rangée ${s.row}, place ${s.number}`);
  const text = [
    'Bonjour,',
    '',
    `Voici vos billets pour ${eventName}, ${when}.`,
    ...hours,
    `Lieu : ${place}`,
    '',
    'Vos places :',
    ...lines.map((l) => `- ${l}`),
    '',
    'Vos billets sont en pièce jointe (PDF). Présentez le QR code de chaque billet à l’entrée, sur téléphone ou imprimé.',
    'Billets nominatifs, une seule entrée, non échangeables et non remboursables.',
    '',
    `Retrouver mes billets : ${link}`,
    '',
    'MNT Studio Dance — contact@mntstudiodance.fr',
  ].join('\n');
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:auto;color:#1f2937;line-height:1.5">
  <div style="background:#111827;color:#fff;padding:20px;border-bottom:4px solid #b8892e">
    <div style="font-size:18px;font-weight:bold">${esc(eventName)}</div>
    <div style="color:#e9d9b0">${esc(when)}</div>
  </div>
  <p>Bonjour,</p>
  <p>Voici vos billets, en pièce jointe de ce message (PDF).</p>
  <p>${hours.map(esc).join('<br>')}${hours.length ? '<br>' : ''}Lieu : ${esc(place)}</p>
  <p style="margin-bottom:4px"><strong>Vos places</strong></p>
  <ul style="margin-top:0">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
  <p>Présentez le QR code de chaque billet à l’entrée, sur téléphone ou imprimé.<br>
  <em>Billets nominatifs, une seule entrée, non échangeables et non remboursables.</em></p>
  <p><a href="${esc(link)}" style="color:#9c7326">Retrouver mes billets en ligne</a></p>
  <p style="color:#6b7280;font-size:13px">MNT Studio Dance · <a href="mailto:contact@mntstudiodance.fr" style="color:#6b7280">contact@mntstudiodance.fr</a></p>
</div>`;

  const from = process.env.MAIL_FROM || 'contact@mntstudiodance.fr';
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': process.env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: 'MNT Studio Dance', email: from },
      replyTo: { email: from },
      to: [{ email: pv.email ? normEmail(pv.email) : typed }],
      subject: `Vos billets – ${eventName} – ${when}`,
      htmlContent: html,
      textContent: text,
      attachment: [{ name: `Billets-Gala-MNT-${tx}.pdf`, content: pdf }],
    }),
  });
  if (!res.ok) {
    console.error('Brevo', res.status, await res.text());
    return json(200, { ok: false, error: 'MAIL_FAILED' });
  }
  await privRef.set(
    { emailsSent: admin.firestore.FieldValue.increment(1), lastEmailAt: admin.firestore.FieldValue.serverTimestamp() },
    { merge: true }
  );
  return json(200, { ok: true });
};
