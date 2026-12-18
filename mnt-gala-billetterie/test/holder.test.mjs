const src = (await import('fs')).readFileSync(new URL('../src/utils/ticketPdf.js', import.meta.url), 'utf8');
const fn = src.match(/export function splitHolder[\s\S]*?\n}\n/)[0].replace('export ', '');
const splitHolder = new Function(fn + '; return splitHolder;')();
for (const n of ['Essai 1 WWW', 'Marie Dupont', 'DUPONT Marie', 'Jean-Pierre Le Gall', 'Marie DE LA FONTAINE', 'Cher']) console.log(n, '=>', JSON.stringify(splitHolder(n)));
