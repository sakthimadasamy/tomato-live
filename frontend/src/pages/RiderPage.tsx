import { useCallback, useEffect, useRef, useState } from 'react';
import { Bike, CheckCircle2, Clock, MapPin, Navigation, PackageCheck, Power, Wallet } from 'lucide-react';
import { api, subscribeSse } from '../lib/api';
import { etaText, money, shortTime, statusLabel } from '../lib/format';
import { Layout } from '../components/Layout';
import { RouteMap } from '../components/RouteMap';
import type { Offer, Order } from '../lib/types';

const CENTER = { lat: 12.9716, lng: 77.5946 };

export function RiderPage({ riderId }: { riderId: string }) {
  const [status, setStatus] = useState<{ online: boolean; capacity: number; active: number; deliveries: number; earnings: string | number } | null>(null);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);
  const timer = useRef<number | null>(null);

  const load = useCallback(async () => {
    try {
      const [st, of, ord] = await Promise.all([api.riderStatus(riderId), api.offers(riderId), api.orders()]);
      setStatus(st); setOffers(of.offers); setOrders(ord.filter((o) => o.rider_id === riderId));
    } catch (e: any) { setError(e.message); }
  }, [riderId]);

  useEffect(() => {
    void load();
    const stopOffers = subscribeSse(`/api/riders/${encodeURIComponent(riderId)}/stream`, {
      offers_changed: () => { void load(); },
    });
    const stopRole = subscribeSse('/api/events/stream', { orders_changed: () => { void load(); } });
    const t = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => { stopOffers(); stopRole(); window.clearInterval(t); };
  }, [load, riderId]);

  useEffect(() => {
    if (status?.online && !timer.current) {
      // 5 s heartbeat; the backend expires the rider's online key after 60 s without a ping.
      timer.current = window.setInterval(() => { void ping(); }, 5000);
    }
    if (!status?.online && timer.current) {
      window.clearInterval(timer.current);
      timer.current = null;
    }
    return () => { if (timer.current) { window.clearInterval(timer.current); timer.current = null; } };
  }, [status?.online]);

  async function locate(): Promise<{ lat: number; lng: number }> {
    const gps = await new Promise<{ lat: number; lng: number } | null>((resolve) => {
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
        () => resolve(null), { timeout: 3000, maximumAge: 60000 });
    });
    if (gps) return gps;
    // Demo drift around the city center so dispatch works even without GPS permission.
    setTick((n) => n + 1);
    const angle = Date.now() / 90000;
    return { lat: CENTER.lat + Math.sin(angle) * 0.0025, lng: CENTER.lng + Math.cos(angle) * 0.0025 };
  }

  async function ping() {
    try {
      const point = await locate();
      setPos(point);
      await api.location(riderId, point.lat, point.lng);
      setStatus((s) => s ? { ...s, online: true } : s);
    } catch (e: any) { setError(e.message); }
  }

  async function accept(offerId: string) {
    setBusy(offerId); setError('');
    try {
      await api.acceptOffer(riderId, offerId);
      await load();
    } catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  }

  async function advance(id: string, next: string) {
    setBusy(id); setError('');
    try { await api.orderStatus(id, next); await load(); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  }

  const active = orders.find((o) => ['READY', 'PICKED_UP'].includes(o.status));

  return (
    <Layout title="Rider shift" subtitle="Stay online to receive nearby delivery offers.">
      {error && <div className="alert alert-error">{error}</div>}

      <div className="rider-bar">
        <div className="rider-state">
          <span className={`status-led ${status?.online ? 'on' : ''}`} />
          <div>
            <strong>{status?.online ? 'Online & discoverable' : 'Offline'}</strong>
            <span className="muted">{status?.online
              ? `Pinging location every 5 s${pos ? ` · ${pos.lat.toFixed(4)}, ${pos.lng.toFixed(4)}` : ''}`
              : 'Go online to get dispatch offers within 10 km'}</span>
          </div>
        </div>
        <button className={`btn ${status?.online ? 'btn-quiet' : 'btn-green'}`}
          onClick={() => status?.online ? setStatus((s) => s && { ...s, online: false }) : ping()}>
          <Power size={16} /> {status?.online ? 'Go offline' : 'Go online'}
        </button>
      </div>

      <div className="kpi-row">
        <div className="kpi"><span className="eyebrow">Active jobs</span><strong>{status?.active ?? 0}/{status?.capacity ?? 0}</strong><span className="muted">Capacity</span></div>
        <div className="kpi"><span className="eyebrow">Offers</span><strong>{offers.length}</strong><span className="muted">Expire in 30 s</span></div>
        <div className="kpi"><span className="eyebrow">Deliveries</span><strong>{status?.deliveries ?? 0}</strong><span className="muted">Completed</span></div>
        <div className="kpi"><span className="eyebrow">Earnings</span><strong className="mono">{money(status?.earnings)}</strong><span className="muted"><Wallet size={12} /> Delivered total</span></div>
      </div>

      {active && (
        <section className="active-job">
          <div className="section-head">
            <div><span className="eyebrow">Active delivery <span className="mono">{active.id}</span></span>
              <h2>{statusLabel(active.status)}</h2></div>
            <span className="eta-chip"><Navigation size={16} /> {etaText(active.eta_minutes)}</span>
          </div>
          <RouteMap route={active.route} status={active.status} etaMinutes={active.eta_minutes}
            remainingKm={active.remaining_km} />
          <div className="job-grid">
            <div className="card">
              <span className="eyebrow">Pickup — {active.restaurant_name}</span>
              <p><MapPin size={14} /> {active.restaurant_id}</p>
              <ul className="ticket-items">
                {(active.items || []).map((it, i) => <li key={i}><span className="mono qty">{it.quantity}×</span> {it.name}</li>)}
              </ul>
            </div>
            <div className="card">
              <span className="eyebrow">Dropoff</span>
              <p><MapPin size={14} /> {active.delivery_address || 'Customer location'}</p>
              <p className="muted">Ordered {shortTime(active.created_at)} · <strong className="mono">{money(active.total)}</strong></p>
              <div className="job-actions">
                {active.status === 'READY' && (
                  <button className="btn btn-primary" disabled={busy === active.id}
                    onClick={() => advance(active.id, 'PICKED_UP')}><PackageCheck size={16} /> Pick up order</button>
                )}
                {active.status === 'PICKED_UP' && (
                  <button className="btn btn-green" disabled={busy === active.id}
                    onClick={() => advance(active.id, 'DELIVERED')}><CheckCircle2 size={16} /> Mark delivered</button>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      <section className="offers-section">
        <div className="section-head">
          <div><span className="eyebrow">Dispatch</span><h2>Incoming offers</h2></div>
          <span className="muted"><Bike size={15} /> Offers disappear after 30 seconds</span>
        </div>
        {offers.length === 0 ? (
          <div className="empty-state">No pending offers right now. {!status?.online && 'Go online to start receiving them.'}</div>
        ) : (
          <div className="offer-grid">
            {offers.map((o) => {
              void tick; // re-render each second so the countdown stays live
              const remaining = Math.max(0, Math.ceil((new Date(o.expires_at).getTime() - Date.now()) / 1000));
              return (
                <article key={o.offer_id} className="offer-card">
                  <div className="offer-top">
                    <span className="eyebrow">{o.restaurant_name}</span>
                    <span className={`countdown ${remaining < 10 ? 'urgent' : ''}`}><Clock size={13} /> {remaining}s</span>
                  </div>
                  <h3>{money(o.total)} · {o.eta_minutes || '—'} min</h3>
                  <p className="muted"><MapPin size={13} /> Pickup: {o.restaurant_address || o.restaurant_name}</p>
                  <p className="muted"><MapPin size={13} /> Dropoff: {o.delivery_address || 'Customer'}</p>
                  <ul className="ticket-items">
                    {(o.items || []).map((it, i) => <li key={i}><span className="mono qty">{it.quantity}×</span> {it.name}</li>)}
                  </ul>
                  <button className="btn btn-primary btn-block" disabled={busy === o.offer_id || remaining <= 0}
                    onClick={() => accept(o.offer_id)}>Accept delivery</button>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </Layout>
  );
}
