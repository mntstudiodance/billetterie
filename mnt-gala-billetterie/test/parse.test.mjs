import { parseAssoconnectEmail } from '../netlify/functions/lib-parse.mjs';
import fs from 'fs';
let bad = 0;
const eq = (a, b, l) => { const ok = JSON.stringify(a) === JSON.stringify(b); if (!ok) { bad++; console.log('FAIL', l, JSON.stringify(a)); } else console.log('ok  ', l); };
for (const [f, exp] of Object.entries({
  m2: { tx: '28048734', lines: [{ category: 'ORCHESTRE', count: 1 }, { category: 'BALCON', count: 1 }], n: 2 },
  m3: { tx: '28048677', lines: [{ category: 'ORCHESTRE', count: 3 }], n: 3 },
})) {
  const r = parseAssoconnectEmail({ subject: 'Nouvelle inscription sur GALA MNT 2027 - SAMEDI 05 JUIN 2027', text: fs.readFileSync(new URL('./fixtures/', import.meta.url).pathname + f + '.txt', 'utf8') });
  console.log(r);
  eq(r.ok, true, f + ' ok'); eq(r.transactionNumber, exp.tx, f + ' tx'); eq(r.lines, exp.lines, f + ' lines'); eq(r.seatCount, exp.n, f + ' n'); eq(r.eventId, 'samedi', f + ' date'); eq(r.email, 'maxime_dominique@msn.com', f + ' email');
}
eq(parseAssoconnectEmail({ subject: 'SAMEDI', text: 'Adresse email liée maxime\\_dominique@msn.com Nom A\\_B Montant 20,00 € Prestation(s) ORCHESTRE + x Montant total 20,00 € Transaction #12345' }).email, 'maxime_dominique@msn.com', 'backslash retiré');
eq(parseAssoconnectEmail({ subject: 'x', text: 'bonjour' }).ok, false, 'garbage rejected');
process.exit(bad ? 1 : 0);
