import { useEffect, useState } from 'react';
import { collection, doc, getDoc, onSnapshot, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { db } from '../firebase';
import SeatPlan from '../components/SeatPlan';
import { formatSeatLabel } from '../utils/seatMap';
import { EVENTS } from '../utils/events';
import { refreshSeatStatus, syncSeatStatus } from '../utils/seatStatus';

export default function AdminSeats() {
  const [eventId, setEventId] = useState(EVENTS[0].id);
  const [config, setConfig] = useState(null);
  const [seatsById, setSeatsById] = useState(new Map());
  const [message, setMessage] = useState('');
  const [publishedAt, setPublishedAt] = useState(null);
  const [publishing, setPublishing] = useState(false);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    setMessage('');
    getDoc(doc(db, 'venueConfig', eventId)).then((snap) => {
      setConfig(snap.exists() ? snap.data() : null);
    });
  }, [eventId]);

  useEffect(() => {
    const q = query(collection(db, 'seats'), where('eventId', '==', eventId));
    const unsub = onSnapshot(q, (snap) => {
      const map = new Map();
      snap.forEach((d) => map.set(d.id, d.data()));
      setSeatsById(map);
    });
    return () => unsub();
  }, [eventId]);

  // Date de la dernière publication du plan public pour cette date
  useEffect(() => {
    setPublishedAt(null);
    getDoc(doc(db, 'publicPlan', eventId)).then((snap) => {
      setPublishedAt(snap.exists() ? snap.data().updatedAt?.toDate?.() || null : null);
    });
  }, [eventId]);

  // Publie l'état actuel (places vendues + bloquées) pour la page publique /<date>/plan.
  // Utilise les données déjà chargées ici : aucune lecture supplémentaire.
  async function handlePublish() {
    setPublishing(true);
    setMessage('');
    try {
      const unavailable = [...seatsById.entries()]
        .filter(([, s]) => s.status === 'sold' || s.status === 'blocked')
        .map(([id]) => id);
      await setDoc(doc(db, 'publicPlan', eventId), { unavailable, updatedAt: serverTimestamp() });
      setPublishedAt(new Date());
    } catch (err) {
      console.error(err);
      setMessage(`Publication impossible : ${err.message}`);
    }
    setPublishing(false);
  }

  async function handleToggle(seatId, sectionId, status) {
    setMessage('');
    if (status === 'sold') {
      setMessage(
        "Cette place est déjà vendue. Pour la libérer, passe par l'onglet Transactions (bouton « Réinitialiser » sur la transaction concernée) plutôt que de la débloquer ici."
      );
      return;
    }

    const seatRef = doc(db, 'seats', seatId);

    if (status === 'blocked') {
      if (!confirm('Débloquer cette place et la remettre disponible à la vente ?')) return;
      await updateDoc(seatRef, { status: 'available', blockedNote: null });
      refreshSeatStatus(db, eventId, [seatId]).catch((e) => console.error('résumé non mis à jour', e));
      return;
    }

    // status === 'available'
    const note = prompt(
      'Bloquer cette place (invitation, presse, technique…). Tu peux ajouter une note (optionnel) :',
      ''
    );
    if (note === null) return; // annulé
    await updateDoc(seatRef, { status: 'blocked', blockedNote: note.trim() || null, transactionId: null });
    refreshSeatStatus(db, eventId, [seatId]).catch((e) => console.error('résumé non mis à jour', e));
  }

  // Reconstruit les résumés d'état lus par les clients (à utiliser après la mise à jour, ou en cas d'écart)
  async function handleSync() {
    setSyncing(true);
    setMessage('');
    try {
      const seatDocs = [...seatsById.entries()].map(([id, s]) => ({ id, ...s }));
      const n = await syncSeatStatus(db, eventId, config, seatDocs);
      setMessage(`Plan client resynchronisé : ${n} bloc(s), ${seatDocs.filter((s) => s.status !== 'available').length} place(s) indisponible(s).`);
    } catch (err) {
      console.error(err);
      setMessage(`Resynchronisation impossible : ${err.message}`);
    }
    setSyncing(false);
  }

  const blockedSeats = [...seatsById.entries()]
    .filter(([, s]) => s.status === 'blocked')
    .map(([id, s]) => ({ id, ...s }))
    .sort((a, b) => (a.sectionName + a.row).localeCompare(b.sectionName + b.row));

  return (
    <div>
      <div style={{ display: 'flex', gap: '0.6rem', marginBottom: '1.5rem' }}>
        {EVENTS.map((ev) => (
          <button
            key={ev.id}
            className="btn btn-small"
            style={eventId === ev.id ? { background: 'var(--gold)', color: 'var(--ink)' } : undefined}
            onClick={() => setEventId(ev.id)}
          >
            {ev.label}
          </button>
        ))}
      </div>

      <div className="card" style={{ maxWidth: 'none', marginBottom: '1.5rem' }}>
        <p style={{ margin: 0, color: 'var(--cream-dim)' }}>
          Clique sur une place <strong style={{ color: 'var(--cream)' }}>disponible</strong> pour la bloquer
          (invitation, presse, réservation technique…) — elle ne sera alors plus proposée à la vente. Clique
          sur une place <strong style={{ color: '#d8cbe8' }}>bloquée</strong> (violette) pour la débloquer.
          Les places déjà <strong style={{ color: 'var(--cream)' }}>vendues</strong> ne sont pas modifiables
          ici, direction l'onglet Transactions.
        </p>
      </div>

      <div className="card" style={{ maxWidth: 'none', marginBottom: '1.5rem', display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn btn-primary btn-small" onClick={handlePublish} disabled={publishing || seatsById.size === 0}>
          {publishing ? 'Publication…' : 'Publier le plan pour le public'}
        </button>
        <span style={{ color: 'var(--cream-dim)', fontSize: '0.88rem' }}>
          Page publique : <strong style={{ color: 'var(--cream)' }}>/{eventId}/plan</strong> —{' '}
          {publishedAt
            ? `dernière publication le ${publishedAt.toLocaleDateString('fr-FR')} à ${publishedAt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
            : 'pas encore publié'}
        </span>
      </div>

      <div className="card" style={{ maxWidth: 'none', marginBottom: '1.5rem', display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn btn-small" onClick={handleSync} disabled={syncing || seatsById.size === 0}>
          {syncing ? 'Synchronisation…' : 'Resynchroniser le plan client'}
        </button>
        <span style={{ color: 'var(--cream-dim)', fontSize: '0.88rem' }}>
          À cliquer une fois après la mise à jour de l'appli, puis seulement en cas d'écart entre ce plan et celui des clients.
        </span>
      </div>

      {message && <div className="error-box" style={{ maxWidth: 'none' }}>{message}</div>}

      <SeatPlan
        eventId={eventId}
        config={config}
        seatsById={seatsById}
        adminMode
        onToggleSeat={handleToggle}
      />
      <div className="seatplan-legend">
        <span className="seatplan-legend-item">
          <span
            className="seatplan-legend-swatch"
            style={{ background: 'transparent', border: '1px solid #c9a24b' }}
          />
          Disponible
        </span>
        <span className="seatplan-legend-item">
          <span className="seatplan-legend-swatch" style={{ background: '#5b4a7a' }} />
          Bloquée
        </span>
        <span className="seatplan-legend-item">
          <span className="seatplan-legend-swatch" style={{ background: 'var(--sold)' }} />
          Vendue
        </span>
      </div>

      <div className="card" style={{ maxWidth: 'none', marginTop: '1.5rem' }}>
        <h2 style={{ fontSize: '1.15rem' }}>Places bloquées ({blockedSeats.length})</h2>
        {blockedSeats.length === 0 ? (
          <p style={{ color: 'var(--cream-dim)' }}>Aucune place bloquée pour cette date.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Catégorie</th>
                <th>Place</th>
                <th>Note</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {blockedSeats.map((seat) => (
                <tr key={seat.id}>
                  <td>{seat.sectionName}</td>
                  <td>{formatSeatLabel(seat)}</td>
                  <td>{seat.blockedNote || '—'}</td>
                  <td>
                    <button
                      className="btn btn-small"
                      onClick={() => handleToggle(seat.id, seat.sectionId, 'blocked')}
                    >
                      Débloquer
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
