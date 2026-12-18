import { groupStatus, seatsMapFromStatus } from '../src/utils/seatStatus.js';
import { bookingsToCsv } from '../src/utils/exportCsv.js';
let bad = 0;
const eq = (a, b, l) => { const ok = JSON.stringify(a) === JSON.stringify(b); if (!ok) { bad++; console.log('FAIL', l, JSON.stringify(a)); } else console.log('ok  ', l); };
const config = { sections: [
  { id: 'OR', name: 'Orchestre Or', rows: [{ label: 'A', seats: [2, 1, 3] }] },
  { id: 'BC', name: 'Balcon', rows: [{ label: 'Q', seats: [1, 2] }] },
] };
const g = groupStatus([
  { id: 'samedi__OR-A1', sectionId: 'OR', status: 'sold' },
  { id: 'samedi__OR-A2', sectionId: 'OR', status: 'available' },
  { id: 'samedi__BC-Q1', sectionId: 'BC', status: 'blocked' },
]);
eq(g.get('OR'), { 'samedi__OR-A1': 'sold', 'samedi__OR-A2': null }, 'groupStatus OR');
eq(g.get('BC'), { 'samedi__BC-Q1': 'blocked' }, 'groupStatus BC');
const m = seatsMapFromStatus('samedi', config, [{ u: { 'samedi__OR-A1': 'sold' } }, { u: { 'samedi__BC-Q1': 'blocked' } }]);
eq(m.size, 5, 'toutes les places du plan');
eq(m.get('samedi__OR-A1').status, 'sold', 'vendue');
eq(m.get('samedi__BC-Q1').status, 'blocked', 'bloquée');
eq(m.get('samedi__OR-A3').status, 'available', 'disponible');
eq(m.get('samedi__OR-A3').sectionName, 'Orchestre Or', 'nom du bloc');
const csv = bookingsToCsv([
  { eventId: 'samedi', transactionNumber: '28048734', lines: [{ category: 'ORCHESTRE', count: 1 }, { category: 'BALCON', count: 1 }], seatCount: 2, status: 'completed', seatIds: ['samedi__OR-A1', 'samedi__BC-Q2'], source: 'assoconnect-email' },
  { eventId: 'dimanche', transactionNumber: 'X;"1', category: 'Balcon', seatCount: 1, status: 'pending', seatIds: [] },
], { samedi: config, dimanche: config });
const lines = csv.split('\r\n');
eq(csv.charCodeAt(0), 0xFEFF, 'BOM');
eq(lines.length, 3, '3 lignes');
eq(lines[1].split(';').slice(0, 6), ['Samedi 5 juin 2027', '28048734', '1× ORCHESTRE + 1× BALCON', '2', 'Billets émis', '"Orchestre Or A1, Balcon Q2"'.replace(/"/g, '')], 'ligne 1');
eq(lines[2].includes('"X;""1"'), true, 'échappement');
process.exit(bad ? 1 : 0);
