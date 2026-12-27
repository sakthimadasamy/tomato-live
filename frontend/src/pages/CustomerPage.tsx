import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Clock, MapPin, Minus, Plus, Search, Star, X, CreditCard, ReceiptText, Ban } from 'lucide-react';
import { api, subscribeSse } from '../lib/api';
import { etaText, money, shortTime, statusLabel, statusTone } from '../lib/format';
import { Layout } from '../components/Layout';
import { RouteMap } from '../components/RouteMap';
import { StatusStepper } from '../components/StatusStepper';
import TomatoBuddy from '../components/TomatoBuddy';
import type { MenuItem, Order, Restaurant } from '../lib/types';

function foodTag(...parts: Array<string | undefined | null>) {
  const hay = parts.join(' ').toLowerCase();
  if (hay.includes('biryani')) return 'biryani';
  if (hay.includes('pizza')) return 'pizza';
  if (hay.includes('dosa')) return 'dosa';
  if (hay.includes('salad') || hay.includes('bowl')) return 'salad';
  return undefined;
}

export function CustomerPage() {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Restaurant | null>(null);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [address, setAddress] = useState('12, Church Street, Bengaluru');
  const [notes, setNotes] = useState('');
  const [checkout, setCheckout] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [idemKey, setIdemKey] = useState(() => crypto.randomUUID());

  const load = useCallback(async () => {
    try {
      const [cat, ord] = await Promise.all([api.catalog(), api.orders()]);
      setRestaurants(cat.restaurants);
      setOrders(ord);
      setActiveId((prev) => prev || ord.find((o) => !['DELIVERED', 'CANCELLED'].includes(o.status))?.id || null);
    } catch (e: any) { setError(e.message); }
  }, []);

  useEffect(() => {
    void load();
    return subscribeSse('/api/events/stream', { orders_changed: () => { void load(); } });
  }, [load]);

  useEffect(() => {
    if (!activeId) return;
    return subscribeSse(`/api/orders/${encodeURIComponent(activeId)}/stream`, {
      snapshot: (snap: Order) => {
        setOrders((prev) => [snap, ...prev.filter((o) => o.id !== snap.id)]);
      },
    });
  }, [activeId]);

  const active = useMemo(() => orders.find((o) => o.id === activeId) || null, [orders, activeId]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return restaurants;
    return restaurants.filter((r) =>
      [r.name, r.cuisine, r.description, ...(r.menu || []).map((m) => m.name)]
        .join(' ').toLowerCase().includes(q));
  }, [restaurants, query]);

  const menu = selected?.menu || [];
  const cartLines = menu
    .filter((m) => cart[m.id] > 0)
    .map((m) => ({ item: m, qty: cart[m.id], sum: Number(m.price) * cart[m.id] }));
  const cartCount = cartLines.reduce((n, l) => n + l.qty, 0);
  const cartTotal = cartLines.reduce((n, l) => n + l.sum, 0);

  function changeQty(id: string, delta: number) {
    setCart((c) => {
      const next = { ...c };
      const q = Math.max(0, (next[id] || 0) + delta);
      if (q === 0) delete next[id]; else next[id] = q;
      return next;
    });
  }

  function closeModal() { setSelected(null); setCart({}); setCheckout(false); setIdemKey(crypto.randomUUID()); }

  async function placeOrder() {
    if (!selected || cartLines.length === 0) return;
    setBusy(true); setError('');
    try {
      const created = await api.createOrder({
        restaurant_id: selected.id,
        items: cartLines.map((l) => ({ menu_item_id: l.item.id, quantity: l.qty })),
        delivery_address: address,
        notes,
      }, idemKey);
      setActiveId(created.id);
      try { await api.demoPay(created.id); }
      catch { setError('Order placed. Payment must be confirmed by the signed webhook.'); }
      closeModal();
      await load();
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function cancelOrder(id: string) {
    setBusy(true); setError('');
    try {
      await api.orderStatus(id, 'CANCELLED');
      await load();
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Layout title="Good food, live." subtitle="Browse kitchens nearby and follow every delivery in real time.">
      <TomatoBuddy />
      {error && <div className="alert alert-error">{error}</div>}

      {active && (
        <section className="live-order">
          <div className="live-head">
            <div>
              <span className="eyebrow">Current order <span className="mono">{active.id}</span></span>
              <h2>{active.restaurant_name || 'Kitchen'}</h2>
              <p className="muted">{active.delivery_address || 'Delivery'} · {statusLabel(active.status)}</p>
            </div>
            <div className="eta-block">
              <span className="eyebrow">Estimated arrival</span>
              <strong className="eta-num">{etaText(active.eta_minutes)}</strong>
            </div>
          </div>
          <StatusStepper status={active.status} />
          <div className="live-grid">
            <RouteMap route={active.route} status={active.status} etaMinutes={active.eta_minutes}
              remainingKm={active.remaining_km} riderName={active.rider_name} />
            <div className="order-detail-card">
              <div className="card-row"><span>Payment</span><span className={`pill pill-${statusTone(active.payment_status)}`}>{statusLabel(active.payment_status)}</span></div>
              <div className="card-row"><span>Total</span><strong className="mono">{money(active.total)}</strong></div>
              {active.rider_name && <div className="card-row"><span>Rider</span><strong>{active.rider_name}</strong></div>}
              <hr />
              <span className="eyebrow">Your items</span>
              <div className="mini-items">
                {(active.items || []).map((it, i) => (
                  <div key={i} className="card-row"><span>{it.quantity} × {it.name}</span><span className="mono">{money(Number(it.unit_price) * it.quantity)}</span></div>
                ))}
              </div>
              {['PLACED', 'ACCEPTED'].includes(active.status) && (
                <button className="btn btn-quiet btn-block" disabled={busy} data-buddy="cancel-order" onClick={() => cancelOrder(active.id)}>
                  <Ban size={15} /> Cancel order
                </button>
              )}
              {(active.timeline || []).length > 0 && (
                <>
                  <hr />
                  <span className="eyebrow">Activity</span>
                  <ul className="timeline">
                    {active.timeline!.map((ev, i) => (
                      <li key={i}><span className="timeline-dot" /><strong>{ev.label}</strong>
                        <span className="muted">{shortTime(ev.at)}{ev.note ? ` · ${ev.note}` : ''}</span></li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </div>
        </section>
      )}

      <section className="catalog-section">
        <div className="section-head">
          <div>
            <span className="eyebrow">Discover</span>
            <h2>Kitchens open now</h2>
          </div>
          <div className="search-box"><Search size={17} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search restaurants or dishes…" />
          </div>
        </div>

        <div className="restaurant-grid">
          {filtered.map((r) => {
            const tag = foodTag(r.name, r.cuisine, r.description, ...(r.menu || []).map((m) => m.name));
            return (
            <article key={r.id} className="restaurant-card" data-food={tag} onClick={() => { setSelected(r); setCheckout(false); }}>
              <div className="food-art" style={{ background: r.accent || '#D93B2B' }}>
                <span className="food-art-mark">{r.name[0]}</span>
                {r.estimated_minutes != null && <span className="art-badge"><Clock size={12} /> {r.estimated_minutes} min</span>}
              </div>
              <div className="restaurant-body">
                <div className="restaurant-title">
                  <h3>{r.name}</h3>
                  <span className="rating"><Star size={13} fill="currentColor" /> {r.rating || '4.7'}</span>
                </div>
                <p className="cuisine">{r.cuisine}</p>
                <p className="desc">{r.description}</p>
                <div className="restaurant-foot">
                  <span className="muted"><MapPin size={13} /> {r.distance_km != null ? `${r.distance_km} km` : r.address || 'Nearby'}</span>
                  <span className="link-arrow">Menu <ArrowRight size={14} /></span>
                </div>
              </div>
            </article>
          );
          })}
        </div>
        {filtered.length === 0 && <div className="empty-state">No kitchens match “{query}”.</div>}
      </section>

      {orders.length > 0 && (
        <section className="history-section">
          <div className="section-head"><div><span className="eyebrow">History</span><h2>Recent orders</h2></div></div>
          <div className="table-card">
            <table>
              <thead><tr><th>Order</th><th>Kitchen</th><th>Status</th><th>Payment</th><th>Total</th><th>Placed</th><th></th></tr></thead>
              <tbody>
                {orders.slice(0, 12).map((o) => (
                  <tr key={o.id}>
                    <td className="mono">{o.id}</td>
                    <td>{o.restaurant_name || o.restaurant_id}</td>
                    <td><span className={`pill pill-${statusTone(o.status)}`}>{statusLabel(o.status)}</span></td>
                    <td><span className={`pill pill-${statusTone(o.payment_status)}`}>{statusLabel(o.payment_status)}</span></td>
                    <td className="mono">{money(o.total)}</td>
                    <td className="muted">{shortTime(o.created_at)}</td>
                    <td><button className="link-btn" onClick={() => setActiveId(o.id)}>Track</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {selected && (
        <div className="modal-backdrop" onClick={closeModal}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head" style={{ borderTopColor: selected.accent || '#D93B2B' }}>
              <div>
                <span className="eyebrow">{selected.cuisine}</span>
                <h2>{selected.name}</h2>
                <p className="muted">{selected.description}</p>
              </div>
              <button className="icon-btn" onClick={closeModal} aria-label="Close"><X size={20} /></button>
            </div>

            {!checkout ? (
              <div className="menu-list">
                {menu.map((item: MenuItem) => (
                  <div key={item.id} className={`menu-row ${item.available === false ? 'sold-out' : ''}`} data-food={foodTag(item.name, item.description, item.category, selected.name)}>
                    <div className="menu-icon" style={{ background: item.accent || selected.accent }}>{item.name[0]}</div>
                    <div className="menu-info">
                      <div className="menu-name">{item.name} {item.badge && <span className="badge">{item.badge}</span>}</div>
                      <p>{item.description}</p>
                      <strong className="mono">{money(item.price)}</strong>
                    </div>
                    <div className="qty-controls">
                      {(cart[item.id] || 0) > 0 && <>
                        <button onClick={() => changeQty(item.id, -1)} aria-label="Remove"><Minus size={14} /></button>
                        <span className="mono">{cart[item.id]}</span>
                      </>}
                      <button className="plus" disabled={item.available === false}
                        onClick={() => changeQty(item.id, 1)} aria-label="Add"><Plus size={15} /></button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="checkout">
                <h3>Checkout</h3>
                <label>Delivery address <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street, landmark, city" /></label>
                <label>Notes for the kitchen / rider <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Extra napkins, ring the bell…" /></label>
                <div className="checkout-summary">
                  {cartLines.map((l) => <div key={l.item.id} className="card-row"><span>{l.qty} × {l.item.name}</span><span className="mono">{money(l.sum)}</span></div>)}
                  <hr />
                  <div className="card-row total"><span>Total</span><strong className="mono">{money(cartTotal)}</strong></div>
                </div>
                <div className="checkout-actions">
                  <button className="btn btn-quiet" onClick={() => setCheckout(false)}>Back to menu</button>
                  <button className="btn btn-primary" disabled={busy || cartCount === 0} onClick={placeOrder}>
                    <CreditCard size={16} /> {busy ? 'Placing…' : `Pay ${money(cartTotal)} & order`}
                  </button>
                </div>
                <p className="fine-print"><ReceiptText size={13} /> Demo checkout settles payment through the local payment simulator. Production uses the signed webhook only.</p>
              </div>
            )}

            {cartCount > 0 && (
              <div className="cart-bar">
                <span><strong>{cartCount}</strong> item{cartCount > 1 ? 's' : ''} · <strong className="mono">{money(cartTotal)}</strong></span>
                {checkout
                  ? <button className="btn btn-primary" disabled={busy} onClick={placeOrder}>Place order <ArrowRight size={15} /></button>
                  : <button className="btn btn-primary" onClick={() => setCheckout(true)}>Continue to checkout <ArrowRight size={15} /></button>}
              </div>
            )}
          </div>
        </div>
      )}
    </Layout>
  );
}
