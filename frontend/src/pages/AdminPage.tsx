import { useCallback, useEffect, useState } from 'react';
import { Activity, RefreshCw, Send, ShieldCheck, Users, CheckCircle2 } from 'lucide-react';
import { api, subscribeSse } from '../lib/api';
import { money, shortTime, statusLabel, statusTone } from '../lib/format';
import { Layout } from '../components/Layout';
import type { Order, Restaurant, Ticket } from '../lib/types';

export function AdminPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [health, setHealth] = useState<{ status: string; db: string; redis: string } | null>(null);
  const [selectedTicket, setSelectedTicket] = useState<Ticket | null>(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [actors, setActors] = useState<{ riders?: unknown[]; customers?: unknown[] } | null>(null);

  const load = useCallback(async () => {
    try {
      const [o, t, c, h] = await Promise.all([api.orders(), api.tickets(), api.catalog(), api.health()]);
      setOrders(o); setTickets(t); setRestaurants(c.restaurants); setHealth(h);
    } catch (e: any) { setError(e.message); }
  }, []);

  useEffect(() => {
    void load();
    return subscribeSse('/api/events/stream', { orders_changed: () => { void load(); } });
  }, [load]);

  async function openTicket(id: string) {
    setBusy(id);
    try { setSelectedTicket(await api.ticket(id)); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  }

  async function sendReply(id: string) {
    if (!reply.trim()) return;
    setBusy(id);
    try { setSelectedTicket(await api.replyTicket(id, reply.trim())); setReply(''); await load(); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  }

  async function resolve(id: string) {
    setBusy(id);
    try { await api.ticketStatus(id, 'RESOLVED'); await load(); setSelectedTicket(null); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  }

  async function spawnActors() {
    setBusy('actors'); setError('');
    try {
      const res = await fetch('/api/eval/actors', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ riders: 2, restaurants: 0, customers: 2,
          near: { lat: 12.9716, lng: 77.5946 }, rider_capacity: 3 }),
      });
      if (!res.ok) throw new Error(`Actor endpoint returned ${res.status} (enable EVAL_ACTORS_ENABLED)`);
      setActors(await res.json());
    } catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  }

  const byStatus = (s: string) => orders.filter((o) => o.status === s).length;
  const revenue = orders.filter((o) => o.payment_status === 'PAID').reduce((n, o) => n + Number(o.total), 0);

  return (
    <Layout title="Operations" subtitle="Live system health, order flow and support queue.">
      {error && <div className="alert alert-error">{error}</div>}

      <div className="kpi-row">
        <div className="kpi"><span className="eyebrow">Orders today</span><strong>{orders.length}</strong><span className="muted">{byStatus('PLACED')} placed · {byStatus('READY')} ready</span></div>
        <div className="kpi"><span className="eyebrow">On the road</span><strong>{byStatus('PICKED_UP')}</strong><span className="muted">Active deliveries</span></div>
        <div className="kpi"><span className="eyebrow">Paid volume</span><strong className="mono">{money(revenue)}</strong><span className="muted">Webhook confirmed</span></div>
        <div className="kpi"><span className="eyebrow">Services</span>
          <strong className="mono small-strong">{health?.status || '—'}</strong>
          <span className="muted">DB {health?.db} · Redis {health?.redis}</span></div>
      </div>

      <div className="admin-grid">
        <section>
          <div className="section-head">
            <div><span className="eyebrow">Live feed</span><h2>Orders</h2></div>
            <button className="refresh-btn" onClick={() => void load()}><RefreshCw size={15} /> Refresh</button>
          </div>
          <div className="table-card">
            <table>
              <thead><tr><th>Order</th><th>Kitchen</th><th>Rider</th><th>Status</th><th>ETA</th><th>Total</th></tr></thead>
              <tbody>
                {orders.slice(0, 25).map((o) => (
                  <tr key={o.id}>
                    <td className="mono">{o.id}</td>
                    <td>{o.restaurant_name || o.restaurant_id}</td>
                    <td>{o.rider_name || <span className="muted">Unassigned</span>}</td>
                    <td><span className={`pill pill-${statusTone(o.status)}`}>{statusLabel(o.status)}</span></td>
                    <td className="mono">{o.eta_minutes ?? '—'} min</td>
                    <td className="mono">{money(o.total)}</td>
                  </tr>
                ))}
                {orders.length === 0 && <tr><td colSpan={6} className="muted center">No orders yet</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <aside className="admin-side">
          <section className="card">
            <div className="card-title"><ShieldCheck size={16} /> Support tickets <span className="tab-count">{tickets.length}</span></div>
            {tickets.length === 0 && <p className="muted">No open tickets.</p>}
            <div className="ticket-list">
              {tickets.map((t) => (
                <button key={t.id} className={`ticket-line ${selectedTicket?.id === t.id ? 'active' : ''}`}
                  onClick={() => openTicket(t.id)}>
                  <span><strong>{t.subject}</strong><small className="mono">{t.id} · {t.user_id}</small></span>
                  <span className={`pill pill-${statusTone(t.status)}`}>{statusLabel(t.status)}</span>
                </button>
              ))}
            </div>
            {selectedTicket && (
              <div className="ticket-thread">
                <div className="thread-head"><span className="mono">{selectedTicket.id}</span>
                  <button className="link-btn" onClick={() => resolve(selectedTicket.id)}><CheckCircle2 size={13} /> Resolve</button>
                </div>
                <div className="thread-msgs">
                  {(selectedTicket.messages || []).map((m) => (
                    <div key={m.id} className="thread-msg"><span className="mono muted">{m.sender} · {shortTime(m.created_at)}</span><p>{m.body}</p></div>
                  ))}
                </div>
                <form className="thread-reply" onSubmit={(e) => { e.preventDefault(); sendReply(selectedTicket.id); }}>
                  <input value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Write a reply…" />
                  <button className="btn btn-primary btn-sm" disabled={busy === selectedTicket.id || !reply.trim()}><Send size={14} /></button>
                </form>
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-title"><Users size={16} /> Test actors <span className="muted small">({restaurants.length} kitchens indexed)</span></div>
            <p className="muted small">Generate customer and rider JWTs for load testing when EVAL_ACTORS_ENABLED=true, or run <code className="mono">node simulator/simulator.mjs</code>.</p>
            <button className="btn btn-quiet" disabled={busy === 'actors'} onClick={spawnActors}>Spawn 2 riders + 2 customers</button>
            {actors && <pre className="actors-json">{JSON.stringify(actors, null, 2)}</pre>}
          </section>

          <section className="card system-card">
            <div className="card-title"><Activity size={16} /> Dispatch guarantees</div>
            <ul className="system-notes">
              <li>Offer acceptance is one transaction: offer valid, order unassigned, rider under capacity.</li>
              <li>Redis GEO indexes riders within 10 km; 60 s heartbeat keeps online state.</li>
              <li>Stream consumer + 1 s sweep recover lost events and expire stale offers.</li>
            </ul>
          </section>
        </aside>
      </div>
    </Layout>
  );
}
