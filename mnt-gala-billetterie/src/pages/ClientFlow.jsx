import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../firebase';
import SeatPlan from '../components/SeatPlan';
import Legend from '../components/Legend';
import { generateTicketsPdf } from '../utils/ticketPdf';
import { emailTickets } from '../utils/emailTickets';
import { seatsMapFromStatus } from '../utils/seatStatus';
import { bookingDocId, cleanTransactionId, eventLabel, bookingLines, normCat } from '../utils/events';

const ERROR_MESSAGES = {
  BOOKING_NOT_FOUND: "Numéro ou e-mail incorrect pour cette date. Vérifiez le numéro, l'adresse e-mail utilisée pour l'achat et la date choisie. Si vous venez d'acheter, patientez 2 minutes puis réessayez.",
  ALREADY_COMPLETED: 'Ces billets ont déjà été émis. Rafraîchissez la page pour les retélécharger.',
  COUNT_MISMATCH: 'Le nombre de places sélectionnées ne correspond pas à votre réservation.',
  SEAT_MISSING: "Une des places sélectionnées n'existe plus, merci de recommencer.",
  SEAT_TAKEN: "Une des places choisies vient tout juste d'être prise par quelqu'un d'autre. Merci de resélectionner.",
  WRONG_CATEGORY: "Une des places sélectionnées ne correspond pas à votre catégorie.",
};

export default function ClientFlow({ eventId }) {
  const { transactionId: paramId } = useParams();
  const [inputId, setInputId] = useState(paramId || '');
  const [step, setStep] = useState('entry'); // entry | selecting | success
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [config, setConfig] = useState(null);
  const [booking, setBooking] = useState(null);
  const [transactionId, setTransactionId] = useState(paramId || '');
  const [seatsById, setSeatsById] = useState(new Map());
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [ticketSeats, setTicketSeats] = useState([]);
  const [email, setEmail] = useState('');
  const [buyerNames, setBuyerNames] = useState([]); // noms indiqués dans l'e-mail Assoconnect
  const [holders, setHolders] = useState({}); // seatId -> nom et prénom du titulaire du billet
  const [freshlyBooked, setFreshlyBooked] = useState(false); // achat tout juste validé : envoi auto au 1er téléchargement
  const [emailStatus, setEmailStatus] = useState('idle'); // idle | sending | sent | error
  const [emailErrorMsg, setEmailErrorMsg] = useState('');

  // Charge le plan de salle de cette date (lecture publique)
  useEffect(() => {
    getDoc(doc(db, 'venueConfig', eventId)).then((snap) => {
      if (snap.exists()) setConfig(snap.data());
    });
  }, [eventId]);

  // Écoute en direct l'état des places pendant la sélection. On lit ~10 petits résumés
  // (un par bloc) au lieu des ~850 places. Si les résumés n'existent pas encore (ou ne sont
  // pas lisibles), repli automatique sur la lecture des places, comme avant.
  const [statusDocs, setStatusDocs] = useState(null);
  useEffect(() => {
    if (step !== 'selecting') return undefined;
    let unsubSeats = null;
    function fallbackToSeats() {
      if (unsubSeats) return;
      const seatsQuery = query(collection(db, 'seats'), where('eventId', '==', eventId));
      unsubSeats = onSnapshot(seatsQuery, (snap) => {
        const map = new Map();
        snap.forEach((d) => map.set(d.id, d.data()));
        setSeatsById(map);
      });
    }
    const statusQuery = query(collection(db, 'seatStatus'), where('eventId', '==', eventId));
    const unsub = onSnapshot(
      statusQuery,
      (snap) => {
        if (snap.empty) { fallbackToSeats(); return; }
        setStatusDocs(snap.docs.map((d) => d.data()));
      },
      (err) => { console.error(err); fallbackToSeats(); }
    );
    return () => { unsub(); if (unsubSeats) unsubSeats(); };
  }, [step, eventId]);

  useEffect(() => {
    if (statusDocs && config) setSeatsById(seatsMapFromStatus(eventId, config, statusDocs));
  }, [statusDocs, config, eventId]);

  // Demande à la fonction Netlify de recopier l'état réel de ces places dans les résumés
  function refreshStatus(ids) {
    fetch('/.netlify/functions/seat-status-refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ eventId, seatIds: ids }),
    }).catch((e) => console.error('résumé non mis à jour', e));
  }

  const lines = useMemo(() => bookingLines(booking), [booking]);
  const totalSeats = lines.reduce((n, l) => n + Number(l.count || 0), 0);
  const allowedNames = useMemo(() => lines.map((l) => l.category), [lines]);
  const allowedSection = useMemo(
    () => config?.sections?.find((s) => normCat(s.name) === normCat(lines[0]?.category)),
    [config, lines]
  );
  // nombre de places choisies par catégorie (clés normalisées)
  function countsOf(ids, seatMap) {
    const c = {};
    for (const id of ids) {
      const k = normCat(seatMap.get(id)?.sectionName);
      c[k] = (c[k] || 0) + 1;
    }
    return c;
  }
  const chosenCounts = countsOf(selectedIds, seatsById);
  const linesOk = lines.every((l) => (chosenCounts[normCat(l.category)] || 0) === Number(l.count));

  async function handleEntrySubmit(e) {
    e.preventDefault();
    setError('');
    const idText = cleanTransactionId(inputId);
    if (!idText) return;
    setLoading(true);
    try {
      // Vérification numéro + e-mail côté serveur
      const vr = await fetch('/.netlify/functions/verify-booking', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ eventId, transactionNumber: idText, email }),
      });
      const v = await vr.json();
      if (!v.ok) {
        setError(ERROR_MESSAGES.BOOKING_NOT_FOUND);
        setLoading(false);
        return;
      }
      setBuyerNames(v.names || []);
      const docId = bookingDocId(eventId, idText);
      const snap = await getDoc(doc(db, 'bookings', docId));
      if (!snap.exists()) {
        setError(ERROR_MESSAGES.BOOKING_NOT_FOUND);
        setLoading(false);
        return;
      }
      const data = snap.data();
      setTransactionId(idText);
      setBooking(data);

      if (data.status === 'completed') {
        const seatDocs = await Promise.all(
          (data.seatIds || []).map((sid) => getDoc(doc(db, 'seats', sid)))
        );
        const seats = seatDocs.filter((d) => d.exists()).map((d) => ({ seatId: d.id, ...d.data() }));
        setTicketSeats(seats);
        // noms déjà enregistrés lors d'une précédente émission
        setHolders(Object.fromEntries(seats.filter((x) => x.holder).map((x) => [x.seatId, x.holder])));
        setStep('success');
      } else {
        setStep('selecting');
      }
    } catch (err) {
      console.error(err);
      setError('Une erreur est survenue, merci de réessayer.');
    }
    setLoading(false);
  }

  function toggleSeat(seatId) {
    setError('');
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(seatId)) {
        next.delete(seatId);
        return next;
      }
      if (next.size >= totalSeats) return prev;
      const cat = normCat(seatsById.get(seatId)?.sectionName);
      const line = lines.find((l) => normCat(l.category) === cat);
      if (!line) return prev;
      const used = countsOf(next, seatsById)[cat] || 0;
      if (used >= Number(line.count)) {
        setError(`Vous avez déjà choisi toutes vos places « ${line.category} » (${line.count}).`);
        return prev;
      }
      next.add(seatId);
      return next;
    });
  }

  async function handleConfirm() {
    setError('');
    setLoading(true);
    const docId = bookingDocId(eventId, transactionId);
    try {
      await runTransaction(db, async (tx) => {
        const bookingRef = doc(db, 'bookings', docId);
        const bookingSnap = await tx.get(bookingRef);
        if (!bookingSnap.exists()) throw new Error('BOOKING_NOT_FOUND');
        const currentBooking = bookingSnap.data();
        if (currentBooking.status === 'completed') throw new Error('ALREADY_COMPLETED');
        const curLines = bookingLines(currentBooking);
        const curTotal = curLines.reduce((n, l) => n + Number(l.count || 0), 0);
        if (selectedIds.size !== curTotal) throw new Error('COUNT_MISMATCH');
        const perCat = {};

        const ids = [...selectedIds];
        const seatRefs = ids.map((id) => doc(db, 'seats', id));
        const seatSnaps = await Promise.all(seatRefs.map((ref) => tx.get(ref)));

        seatSnaps.forEach((snap) => {
          const fail = (code, detail) => Object.assign(new Error(code), { detail });
          if (!snap.exists()) throw fail('SEAT_MISSING', `place ${snap.id}`);
          const data = snap.data();
          if (data.status !== 'available') throw fail('SEAT_TAKEN', `place ${snap.id}, statut « ${data.status} »`);
          const k = normCat(data.sectionName);
          const line = curLines.find((l) => normCat(l.category) === k);
          if (!line)
            throw fail('WRONG_CATEGORY', `place ${snap.id} : bloc « ${data.sectionName} » non inclus dans votre achat`);
          perCat[k] = (perCat[k] || 0) + 1;
          if (perCat[k] > Number(line.count))
            throw fail('COUNT_MISMATCH', `trop de places « ${line.category} »`);
        });

        seatRefs.forEach((ref) => {
          tx.update(ref, { status: 'sold', transactionId: docId, soldAt: serverTimestamp() });
        });
        tx.update(bookingRef, {
          status: 'completed',
          seatIds: ids,
          completedAt: serverTimestamp(),
        });
      });

      const seats = [...selectedIds].map((id) => ({ seatId: id, ...seatsById.get(id) }));
      refreshStatus([...selectedIds]);
      setTicketSeats(seats);
      setFreshlyBooked(true);
      setStep('success');
    } catch (err) {
      console.error(err);
      if (err.message === 'SEAT_TAKEN') {
        // met à jour le plan de tous les clients si le résumé était en retard, et libère la sélection
        refreshStatus([...selectedIds]);
        setSelectedIds(new Set());
      }
      const msg = ERROR_MESSAGES[err.message] || 'Une erreur est survenue, merci de réessayer.';
      setError(err.detail ? `${msg} (${err.detail})` : msg);
    }
    setLoading(false);
  }

  // Billets avec le nom de leur titulaire (saisi par le client avant génération)
  // Noms encore disponibles pour un billet : chaque nom de l'e-mail ne sert qu'autant de fois qu'il y figure
  function nameOptionsFor(seatId) {
    const used = {};
    for (const [sid, n] of Object.entries(holders)) if (sid !== seatId && n) used[n] = (used[n] || 0) + 1;
    const seen = {};
    return buyerNames.filter((n) => {
      seen[n] = (seen[n] || 0) + 1;
      return seen[n] > (used[n] || 0);
    });
  }
  const namedSeats = ticketSeats.map((s) => ({ ...s, holder: (holders[s.seatId] || '').trim() }));
  const allNamed = ticketSeats.length > 0 && namedSeats.every((s) => s.holder.length >= 2);

  // Enregistre les noms en base (une seule fois par billet) pour pouvoir
  // régénérer le PDF plus tard depuis l'admin. Non bloquant en cas d'échec.
  async function persistHolders() {
    const pending = namedSeats.filter((s, i) => !ticketSeats[i].holder);
    if (pending.length === 0) return;
    try {
      await Promise.all(pending.map((s) => updateDoc(doc(db, 'seats', s.seatId), { holder: s.holder })));
      setTicketSeats((prev) => prev.map((t) => ({ ...t, holder: t.holder || (holders[t.seatId] || '').trim() })));
    } catch (err) {
      console.error('Enregistrement des noms impossible :', err);
    }
  }

  const eventInfo = () => ({
    eventName: config?.eventName,
    eventDates: eventLabel(eventId),
    venueName: config?.venueName,
    showTime: config?.showTime,
    doorsOpen: config?.doorsOpen,
  });

  // Envoi à l'adresse d'achat (le serveur vérifie numéro + e-mail et n'écrit qu'à cette adresse)
  async function sendByEmail() {
    setEmailStatus('sending');
    setEmailErrorMsg('');
    try {
      await emailTickets({
        eventId,
        transactionNumber: transactionId,
        email,
        event: eventInfo(),
        seats: namedSeats,
        transactionId,
      });
      setEmailStatus('sent');
    } catch (err) {
      console.error(err);
      setEmailStatus('error');
      setEmailErrorMsg(
        err.message === 'LIMIT'
          ? "Le nombre maximal d'envois par e-mail est atteint pour cette réservation. Téléchargez vos billets en PDF."
          : "L'envoi par e-mail a échoué. Vous pouvez réessayer ou télécharger vos billets en PDF."
      );
    }
  }

  async function handleDownload() {
    if (!allNamed) return;
    await persistHolders();
    await generateTicketsPdf({ event: eventInfo(), seats: namedSeats, transactionId });
    // Achat tout juste validé : les billets partent aussi par e-mail, automatiquement
    if (freshlyBooked && email && emailStatus === 'idle') {
      setFreshlyBooked(false);
      await sendByEmail();
    }
  }

  async function handleEmailClick() {
    if (!allNamed) return;
    await persistHolders();
    await sendByEmail();
  }

  return (
    <div className={step === 'entry' ? 'page page-hero' : 'page'}>
      <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
        <div className="eyebrow">Billetterie — {eventLabel(eventId)}</div>
        <h1 style={{ fontSize: '2rem' }}>{config?.eventName || 'Gala MNT Studio Dance'}</h1>
        <p style={{ color: 'var(--cream-dim)', margin: 0 }}>{config?.venueName}</p>
        {step === 'entry' && (
          <p style={{ marginTop: '0.6rem' }}>
            <Link to="/" style={{ fontSize: '0.85rem' }}>
              ← Ce n'est pas la bonne date ?
            </Link>
          </p>
        )}
      </div>

      {step === 'entry' && (
        <form className="card" onSubmit={handleEntrySubmit}>
          <div className="field">
            <label htmlFor="tx">Numéro de transaction</label>
            <div className="tx-input">
              <span className="tx-prefix" aria-hidden="true">#</span>
              <input
                id="tx"
                inputMode="numeric"
                value={inputId}
                onChange={(e) => setInputId(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="ex : 28048734"
                autoFocus
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="em">E-mail utilisé pour l'achat</label>
            <input
              id="em"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="adresse@exemple.fr"
            />
          </div>
          <button className="btn btn-primary" type="submit" disabled={loading} style={{ width: '100%' }}>
            {loading ? 'Vérification…' : 'Choisir mes places'}
          </button>
          {error && <div className="error-box">{error}</div>}
        </form>
      )}

      {step === 'selecting' && booking && (
        <div style={{ width: '100%', maxWidth: 900 }}>
          <div className="card" style={{ maxWidth: 'none', marginBottom: '1.5rem' }}>
            <p style={{ margin: 0 }}>
              Sélectionnez vos places :{' '}
              {lines.map((l, i) => (
                <span key={l.category}>
                  {i > 0 && ' + '}
                  <strong style={{ color: 'var(--gold-soft)' }}>{l.count} × {l.category}</strong>{' '}
                  ({chosenCounts[normCat(l.category)] || 0}/{l.count})
                </span>
              ))}
            </p>
          </div>

          <SeatPlan
            eventId={eventId}
            config={config}
            seatsById={seatsById}
            selectable
            allowedCategoryName={allowedNames}
            selectedIds={selectedIds}
            maxSelectable={totalSeats}
            onToggleSeat={toggleSeat}
          />
          <Legend sectionColor={allowedSection?.color} />

          <div style={{ textAlign: 'center', marginTop: '1.5rem' }}>
            <button
              className="btn btn-primary"
              disabled={!linesOk || loading}
              onClick={handleConfirm}
            >
              {loading ? 'Confirmation…' : 'Valider mes places et émettre mes billets'}
            </button>
            {error && <div className="error-box">{error}</div>}
          </div>
        </div>
      )}

      {step === 'success' && (
        <div className="card" style={{ textAlign: 'center' }}>
          <h2>Vos places sont confirmées 🎭</h2>
          <p style={{ color: 'var(--cream-dim)' }}>
            {ticketSeats.length} place{ticketSeats.length > 1 ? 's' : ''} —{' '}
            {ticketSeats.map((s) => `${s.row}${s.number}`).join(', ')}
          </p>
          <div style={{ textAlign: 'left', marginTop: '1.25rem' }}>
            <p style={{ color: 'var(--cream-dim)', fontSize: '0.9rem', margin: '0 0 0.75rem' }}>
              Indiquez le <strong>nom et prénom</strong> de la personne pour chaque billet — il sera imprimé dessus :
            </p>
            {ticketSeats.map((s) => (
              <div key={s.seatId} style={{ marginBottom: '0.7rem' }}>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--gold-soft)', marginBottom: '0.25rem' }}>
                  {s.sectionName} — Rang {s.row}, Siège {s.number}
                </label>
                {buyerNames.length > 0 && !s.holder ? (
                  <select
                    required
                    value={holders[s.seatId] || ''}
                    onChange={(e) => setHolders((h) => ({ ...h, [s.seatId]: e.target.value }))}
                    style={{ width: '100%', boxSizing: 'border-box' }}
                  >
                    <option value="">Choisir le nom…</option>
                    {nameOptionsFor(s.seatId).map((n, i) => (
                      <option key={`${n}-${i}`} value={n}>{n}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    autoComplete="off"
                    required
                    placeholder="Nom et prénom"
                    value={holders[s.seatId] || ''}
                    disabled={!!s.holder}
                    onChange={(e) => setHolders((h) => ({ ...h, [s.seatId]: e.target.value }))}
                    style={{ width: '100%', boxSizing: 'border-box' }}
                  />
                )}
              </div>
            ))}
          </div>
          <button
            className="btn btn-primary"
            onClick={handleDownload}
            disabled={!allNamed}
            style={{ marginTop: '1rem' }}
          >
            Télécharger mes billets (PDF)
          </button>
          {!allNamed && (
            <p style={{ color: 'var(--cream-dim)', fontSize: '0.78rem', margin: '0.5rem 0 0' }}>
              Renseignez un nom pour chaque billet pour pouvoir le télécharger.
            </p>
          )}

          <div style={{ marginTop: '1.5rem', paddingTop: '1.5rem', borderTop: '1px solid #3a2c30' }}>
            {emailStatus === 'sent' ? (
              <p className="success-box">Un e-mail avec vos billets a été envoyé à {email} ✓</p>
            ) : (
              <>
                <p style={{ color: 'var(--cream-dim)', fontSize: '0.88rem', marginTop: 0 }}>
                  {freshlyBooked && email
                    ? `Vos billets seront aussi envoyés par e-mail à ${email} dès que vous les téléchargez.`
                    : 'Vous pouvez aussi recevoir vos billets par e-mail, à l’adresse de votre achat.'}
                </p>
                {email && (
                  <button className="btn btn-small" onClick={handleEmailClick} disabled={emailStatus === 'sending' || !allNamed}>
                    {emailStatus === 'sending' ? 'Envoi…' : emailStatus === 'error' ? 'Renvoyer par e-mail' : 'Recevoir par e-mail'}
                  </button>
                )}
              </>
            )}
            {emailStatus === 'error' && <div className="error-box">{emailErrorMsg}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
