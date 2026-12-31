// Analyse d'un e-mail « Nouvelle inscription sur … » envoyé par Assoconnect.
// Fonction pure (aucune dépendance) : testable sans Firebase.

// Le texte brut de Gmail échappe parfois les caractères (« maxime\_dominique ») : on retire ces « \ ».
const unescape = (s) => String(s || '').replace(/\\([_*\[\]()#.!|-])/g, '$1');
const flat = (s) => unescape(s).replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
const money = (s) => Number(String(s).replace(/\s/g, '').replace(',', '.'));

export function parseAssoconnectEmail({ subject = '', text = '' }) {
  const t = flat(text);
  const errors = [];

  // Date : SAMEDI / DIMANCHE dans l'objet (sinon dans le corps)
  const hay = `${subject} ${t}`.toLowerCase();
  const hasSam = /\bsamedi\b/.test(hay);
  const hasDim = /\bdimanche\b/.test(hay);
  let eventId = null;
  if (hasSam && !hasDim) eventId = 'samedi';
  else if (hasDim && !hasSam) eventId = 'dimanche';
  else errors.push('Date (samedi/dimanche) introuvable ou ambiguë');

  // Numéro de transaction
  const tx = t.match(/Transaction\s*#?\s*(\d{5,})/i);
  if (!tx) errors.push('Numéro de transaction introuvable');
  const transactionNumber = tx ? tx[1] : null;

  // E-mail de réservation (« Adresse email liée … »)
  const em = t.match(/Adresse email li[ée]e\s+(\S+@\S+)/i);
  const email = em ? em[1].toLowerCase() : null;
  if (!email) errors.push('Adresse e-mail introuvable');

  // Un bloc « Nom / Montant / Prestation(s) » par billet
  const re = /Nom (.+?) Montant ([\d\s.,]+?) ?€ Prestation\(s\) (.+?)(?= Nom .+? Montant | Pourboire | Détail du règlement|$)/g;
  const tickets = [];
  let m;
  while ((m = re.exec(t))) {
    const prestation = m[3].trim();
    const category = prestation.split(/\s+\+\s+|\s+\|\s+|\s*\(/)[0].trim().toUpperCase();
    tickets.push({ name: m[1].trim(), amount: money(m[2]), category, prestation });
  }
  if (tickets.length === 0) errors.push('Aucun billet (bloc Prestation) trouvé');
  if (tickets.some((x) => !x.category)) errors.push('Catégorie vide sur un billet');

  // Contrôle de cohérence avec le montant total (hors pourboire)
  const tot = t.match(/Montant total ([\d\s.,]+?) ?€/);
  if (tot) {
    const sum = tickets.reduce((n, x) => n + x.amount, 0);
    const tip = t.match(/Pourboire à AssoConnect Montant ([\d\s.,]+?) ?€/);
    const total = money(tot[1]);
    if (Math.abs(sum + (tip ? money(tip[1]) : 0) - total) > 0.01)
      errors.push(`Total incohérent (billets ${sum} € + pourboire ≠ ${total} €)`);
  }

  // Regroupement par catégorie
  const byCat = new Map();
  for (const x of tickets) byCat.set(x.category, (byCat.get(x.category) || 0) + 1);
  const lines = [...byCat].map(([category, count]) => ({ category, count }));

  return {
    ok: errors.length === 0,
    errors,
    eventId,
    transactionNumber,
    email,
    lines,
    seatCount: tickets.length,
    names: tickets.map((x) => x.name),
  };
}
