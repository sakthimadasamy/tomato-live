import { useCallback, useEffect, useState } from 'react';
import {
  Activity, Bike, CheckCircle2, ClipboardList, RefreshCw, Search, Send,
  ShieldCheck, Store, Users, XCircle,
} from 'lucide-react';
import { api, subscribeSse } from '../lib/api';
import { money, shortTime, statusLabel, statusTone } from '../lib/format';
import { Layout } from '../components/Layout';
import type { AdminOverview, AdminUser, Order, Restaurant, Ticket } from '../lib/types';

type Tab = 'orders' | 'deliveries' | 'people' | 'support';

export function AdminPage() {
  const [tab, setTab] = useState<Tab>('orders');
  const [orders, setOrders] = useState<Order[]>([]);
  const [deliveries, setDeliveries] = useState<Order[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [health, setHealth] = useState<{ status: string; db: string; redis: string } | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [query, setQuery] = useState('');
  const [selectedTicket, setSelectedTicket] = useState<Ticket | null>(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [actors, setActors] = useState<{ riders?: unknown[]; customers?: unknown[] } | null>(null);

  const load = useCallback(async () => {
    const errors: string[] = [];
    const safe = async <T,>(p: Promise<T>, fallback: T): Promise<T> => {
      try { return await p; } catch (e: any) { errors.push(e.message || 'Request failed'); return fallback; }
    };
    const [o, t, c, h, ov, d, u] = await Promise.all([
      safe(api.orders(), []), safe(api.tickets(), []), safe(api.catalog(), { restaurants: [] }),
      safe(api.health(), null), safe(api.adminOverview(), null),
      safe(api.adminDeliveries(), []), safe(api.adminUsers(), { users: [] }),
    ]);
    setOrders(o); setTickets(t); setRestaurants(c.restaurants); setHealth(h);
    setOverview(ov); setDeliveries(d);
    if (!roleFilter && !query) setUsers(u.users);
    setError([...new Set(errors)].join(' · '));
  }, [roleFilter, query]);

  useEffect(() => {
    void load();
    return subscribeSse('/api/events/stream', { orders_changed: () => { void load(); } });
  }, [load]);

  useEffect(() => {
    if (!roleFilter && !query) return;
    const timer = setTimeout(() => {
      api.adminUsers(roleFilter || undefined, query || undefined)
        .then((res) => setUsers(res.users))
        .catch((e: any) => setError(e.message));
    }, 250);
    return () => clearTimeout(timer);
  }, [roleFilter, query]);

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

  async function cancelOrder(id: string) {
    setBusy(id);
    try { await api.orderStatus(id, 'CANCELLED'); await load(); }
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

  const byStatus = (s: string) => overview?.orders.by_status[s] ?? orders.filter((o) => o.status === s).length;
  const paidVolume = overview?.payments.paid_volume ??
    orders.filter((o) => o.payment_status === 'PAID').reduce((n, o) => n + Number(o.total), 0);
  const activeDeliveries = overview?.deliveries.active ?? byStatus('READY') + byStatus('PICKED_UP');
  const visibleOrders = statusFilter ? orders.filter((o) => o.status === statusFilter) : orders;
  const openTickets = overview?.tickets.open ?? tickets.filter((t) => t.status !== 'RESOLVED' && t.status !== 'CLOSED').length;

  return (
    <Layout title="Operations" subtitle="Live system health, order flow, people and support queue.">
      {error && <div className="alert alert-error">{error}</div>}

      <div className="kpi-row">
        <div className="kpi"><span className="eyebrow">Total orders</span><strong>{overview?.orders.total ?? orders.length}</strong>
          <span className="muted">{byStatus('PLACED')} placed · {byStatus('READY')} ready</span></div>
        <div className="kpi"><span className="eyebrow">Active deliveries</span><strong>{activeDeliveries}</strong>
          <span className="muted">{overview?.deliveries.unassigned ?? 0} awaiting rider</span></div>
        <div className="kpi"><span className="eyebrow">Paid volume</span><strong className="mono">{money(paidVolume)}</strong>
          <span className="muted">{overview?.payments.paid_orders ?? 0} webhook confirmed</span></div>
        <div className="kpi"><span className="eyebrow">Riders online</span>
          <strong className="mono">{overview?.users.riders_online ?? '—'}<span className="muted"> / {overview?.users.by_role.RIDER ?? '—'}</span></strong>
          <span className="muted">{overview?.users.riders_active ?? 0} on delivery · DB {health?.db} · Redis {health?.redis}</span></div>
      </div>

      <div className="tab-row" role="tablist">
        <button role="tab" aria-selected={tab === 'orders'} className={tab === 'orders' ? 'active' : ''}
          onClick={() => setTab('orders')}><ClipboardList size={15} /> Orders <span className="tab-count">{orders.length}</span></button>
        <button role="tab" aria-selected={tab === 'deliveries'} className={tab === 'deliveries' ? 'active' : ''}
          onClick={() => setTab('deliveries')}><Bike size={15} /> Active deliveries <span className="tab-count">{deliveries.length}</span></button>
        <button role="tab" aria-selected={tab === 'people'} className={tab === 'people' ? 'active' : ''}
          onClick={() => setTab('people')}><Users size={15} /> People <span className="tab-count">{users.length}</span></button>
        <button role="tab" aria-selected={tab === 'support'} className={tab === 'support' ? 'active' : ''}
          onClick={() => setTab('support')}><ShieldCheck size={15} /> Support <span className="tab-count">{openTickets}</span></button>
        <button className="refresh-btn" onClick={() => void load()}><RefreshCw size={15} /> Refresh</button>
      </div>

      <div className="admin-grid">
        <section>
          {tab === 'orders' && (
            <>
              <div className="section-head">
                <div><span className="eyebrow">All orders</span><h2>Order ledger</h2></div>
                <label className="inline-filter">Status
                  <select aria-label="Filter orders by status" value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}>
                    <option value="">All</option>
                    {['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED']
                      .map((s) => <option key={s} value={s}>{statusLabel(s)} ({byStatus(s)})</option>)}
                  </select>
                </label>
              </div>
              <div className="table-card">
                <table>
                  <thead><tr><th>Order</th><th>Kitchen</th><th>Customer</th><th>Rider</th><th>Status</th><th>Payment</th><th>ETA</th><th>Total</th><th /></tr></thead>
                  <tbody>
                    {visibleOrders.slice(0, 100).map((o) => (
                      <tr key={o.id}>
                        <td className="mono">{o.id}</td>
                        <td>{o.restaurant_name || o.restaurant_id}</td>
                        <td>{o.customer_name || o.customer_id}</td>
                        <td>{o.rider_name || <span className="muted">Unassigned</span>}</td>
                        <td><span className={`pill pill-${statusTone(o.status)}`}>{statusLabel(o.status)}</span></td>
                        <td><span className={`pill pill-${statusTone(o.payment_status)}`}>{o.payment_status}</span></td>
                        <td className="mono">{o.eta_minutes ?? '—'} min</td>
                        <td className="mono">{money(o.total)}</td>
                        <td>{(o.status === 'PLACED' || o.status === 'ACCEPTED') &&
                          <button className="link-btn danger" disabled={busy === o.id}
                            onClick={() => cancelOrder(o.id)}><XCircle size={13} /> Cancel</button>}</td>
                      </tr>
                    ))}
                    {visibleOrders.length === 0 && <tr><td colSpan={9} className="muted center">No orders match this filter</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {tab === 'deliveries' && (
            <>
              <div className="section-head">
                <div><span className="eyebrow">Live dispatch</span><h2>Active deliveries</h2></div>
                <span className="muted small">READY and PICKED_UP · ETA and delay reasons from /api/admin/deliveries</span>
              </div>
              <div className="table-card">
                <table>
                  <thead><tr><th>Order</th><th>Status</th><th>Kitchen → Customer</th><th>Rider</th><th>ETA</th><th>Delay</th></tr></thead>
                  <tbody>
                    {deliveries.map((d) => (
                      <tr key={d.id}>
                        <td className="mono">{d.id}</td>
                        <td><span className={`pill pill-${statusTone(d.status)}`}>{statusLabel(d.status)}</span></td>
                        <td>{d.restaurant_name || d.restaurant_id} → {d.customer_name || d.customer_id}</td>
                        <td>{d.rider_name || <span className="pill pill-amber">Unassigned</span>}</td>
                        <td className="mono">{d.eta_minutes ?? '—'} min{d.remaining_km != null ? ` · ${d.remaining_km} km` : ''}</td>
                        <td>{d.delayed ? <span className="pill pill-amber">{d.delay_reason_label || 'Delayed'}</span>
                          : <span className="muted">On time</span>}</td>
                      </tr>
                    ))}
                    {deliveries.length === 0 && <tr><td colSpan={6} className="muted center">No active deliveries right now</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {tab === 'people' && (
            <>
              <div className="section-head">
                <div><span className="eyebrow">Directory</span><h2>Customers, kitchens &amp; riders</h2></div>
              </div>
              <div className="filter-row">
                <label className="inline-filter">Role
                  <select aria-label="Filter people by role" value={roleFilter}
                    onChange={(e) => setRoleFilter(e.target.value)}>
                    <option value="">All roles</option>
                    {(['CUSTOMER', 'RESTAURANT', 'RIDER', 'ADMIN'] as const)
                      .map((r) => <option key={r} value={r}>{statusLabel(r)} ({overview?.users.by_role[r] ?? 0})</option>)}
                  </select>
                </label>
                <label className="search-field"><Search size={15} />
                  <input aria-label="Search people" placeholder="Search name, email or id…" value={query}
                    onChange={(e) => setQuery(e.target.value)} />
                </label>
              </div>
              <div className="table-card">
                <table>
                  <thead><tr><th>Name</th><th>Role</th><th>Contact / ID</th><th>Availability</th><th>Load</th><th>Deliveries</th><th>Earnings</th></tr></thead>
                  <tbody>
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td><strong>{u.name || u.restaurant_name || u.id}</strong>
                          {u.restaurant_cuisine && <small className="muted block">{u.restaurant_cuisine}</small>}</td>
                        <td><span className="pill pill-muted">{statusLabel(u.role)}</span></td>
                        <td className="mono small">{u.email || u.id}</td>
                        <td>{u.role === 'RIDER'
                          ? <span className={`dot-label ${u.online ? 'online' : 'offline'}`}>
                              <span className="dot" /> {u.online ? 'Online' : 'Offline'}</span>
                          : u.role === 'RESTAURANT' ? <span className="muted">Kitchen</span> : <span className="muted">—</span>}</td>
                        <td className="mono">{u.role === 'RIDER' ? `${u.active ?? 0}/${u.capacity ?? 0}` : '—'}</td>
                        <td className="mono">{u.deliveries != null && u.role === 'RIDER' ? u.deliveries : '—'}</td>
                        <td className="mono">{u.earnings != null && u.role === 'RIDER' ? money(u.earnings) : '—'}</td>
                      </tr>
                    ))}
                    {users.length === 0 && <tr><td colSpan={7} className="muted center">No people match this search</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {tab === 'support' && (
            <>
              <div className="section-head">
                <div><span className="eyebrow">Customer care</span><h2>Support tickets</h2></div>
                <span className="muted small">{openTickets} open · {tickets.length} visible</span>
              </div>
              <div className="table-card">
                <table>
                  <thead><tr><th>Ticket</th><th>Subject</th><th>Requester</th><th>Category</th><th>Status</th><th>Opened</th><th /></tr></thead>
                  <tbody>
                    {tickets.map((t) => (
                      <tr key={t.id}>
                        <td className="mono">{t.id}</td>
                        <td>{t.subject}</td>
                        <td className="mono small">{t.user_id}</td>
                        <td>{t.category}</td>
                        <td><span className={`pill pill-${statusTone(t.status)}`}>{statusLabel(t.status)}</span></td>
                        <td className="mono small">{shortTime(t.created_at)}</td>
                        <td><button className="link-btn" onClick={() => openTicket(t.id)}>Open thread</button></td>
                      </tr>
                    ))}
                    {tickets.length === 0 && <tr><td colSpan={7} className="muted center">No support tickets</td></tr>}
                  </tbody>
                </table>
              </div>
              {selectedTicket && (
                <section className="card ticket-thread">
                  <div className="thread-head"><strong className="mono">{selectedTicket.id}</strong>
                    <button className="link-btn" onClick={() => resolve(selectedTicket.id)}><CheckCircle2 size={13} /> Resolve</button>
                  </div>
                  <div className="thread-msgs">
                    {(selectedTicket.messages || []).map((m) => (
                      <div key={m.id} className="thread-msg"><span className="mono muted">{m.sender} · {shortTime(m.created_at)}</span><p>{m.body}</p></div>
                    ))}
                  </div>
                  <form className="thread-reply" onSubmit={(e) => { e.preventDefault(); sendReply(selectedTicket.id); }}>
                    <input value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Write a reply…" />
                    <button className="btn btn-primary btn-sm" aria-label="Send reply" disabled={busy === selectedTicket.id || !reply.trim()}><Send size={14} /></button>
                  </form>
                </section>
              )}
            </>
          )}
        </section>

        <aside className="admin-side">
          <section className="card">
            <div className="card-title"><Activity size={16} /> System health</div>
            <div className="card-row"><span>API / SSE</span><strong className="mono">{health?.status || '—'}</strong></div>
            <div className="card-row"><span>PostgreSQL</span><strong className="mono">{health?.db || '—'}</strong></div>
            <div className="card-row"><span>Redis</span><strong className="mono">{health?.redis || '—'}</strong></div>
            <div className="card-row"><span>Delivered / cancelled</span>
              <strong className="mono">{overview?.deliveries.delivered ?? 0} / {overview?.deliveries.cancelled ?? 0}</strong></div>
          </section>

          <section className="card">
            <div className="card-title"><Users size={16} /> Directory snapshot</div>
            <div className="card-row"><span><Store size={13} /> Restaurants</span><strong className="mono">{overview?.users.by_role.RESTAURANT ?? restaurants.length}</strong></div>
            <div className="card-row"><span><Users size={13} /> Customers</span><strong className="mono">{overview?.users.by_role.CUSTOMER ?? 0}</strong></div>
            <div className="card-row"><span><Bike size={13} /> Riders</span>
              <strong className="mono">{overview?.users.by_role.RIDER ?? 0} ({overview?.users.riders_online ?? 0} online)</strong></div>
            <div className="card-row"><span>Rider capacity in use</span>
              <strong className="mono">{overview?.users.riders_active ?? 0} / {overview?.users.rider_capacity ?? 0}</strong></div>
          </section>

          <section className="card">
            <div className="card-title"><ShieldCheck size={16} /> Test actors <span className="muted small">({restaurants.length} kitchens indexed)</span></div>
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
