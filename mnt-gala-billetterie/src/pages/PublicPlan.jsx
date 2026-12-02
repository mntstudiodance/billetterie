import { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import SeatPlan from '../components/SeatPlan';
import { eventLabel } from '../utils/events';

// Vue publique, en lecture seule, du plan de salle d'une date : places
// disponibles / indisponibles, sans détail ni clic. Elle lit UN seul document
// (publicPlan/<date>), mis à jour à la main par l'admin avec le bouton
// « Publier le plan pour le public » : 1 lecture par visiteur.
export default function PublicPlan({ eventId }) {
  const [config, setConfig] = useState(null);
  const [seatsById, setSeatsById] = useState(new Map());
  const [updatedAt, setUpdatedAt] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([getDoc(doc(db, 'venueConfig', eventId)), getDoc(doc(db, 'publicPlan', eventId))])
      .then(([cfg, pub]) => {
        if (cfg.exists()) setConfig(cfg.data());
        if (pub.exists()) {
          const data = pub.data();
          setSeatsById(new Map((data.unavailable || []).map((id) => [id, { status: 'sold' }])));
          setUpdatedAt(data.updatedAt?.toDate?.() || null);
        }
        setLoaded(true);
      })
      .catch((err) => {
        console.error(err);
        setError('Impossible de charger le plan pour le moment.');
      });
  }, [eventId]);

  return (
    <div className="page">
      <div style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
        <div className="eyebrow">Plan de salle en direct</div>
        <h1 style={{ fontSize: '1.8rem', margin: '0.3rem 0' }}>{config?.eventName || 'Gala MNT Studio Dance'}</h1>
        <p style={{ color: 'var(--cream-dim)', margin: 0 }}>{eventLabel(eventId)}</p>
      </div>

      <div style={{ width: '100%', maxWidth: 1100 }}>
        {error && <div className="error-box">{error}</div>}
        <SeatPlan eventId={eventId} config={config} seatsById={seatsById} selectable={false} />
        <div className="public-legend">
          <span><i className="dot dot-free" /> Disponible</span>
          <span><i className="dot dot-taken" /> Indisponible</span>
        </div>
        {loaded && (
          <p style={{ textAlign: 'center', color: 'var(--cream-dim)', fontSize: '0.78rem', marginTop: '0.6rem' }}>
            {updatedAt
              ? `Plan mis à jour le ${updatedAt.toLocaleDateString('fr-FR')} à ${updatedAt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
              : 'Plan non encore publié'}
          </p>
        )}
      </div>
    </div>
  );
}
