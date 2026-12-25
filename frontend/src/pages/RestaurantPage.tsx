import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ChefHat, Flame, Plus, RefreshCw, Clock } from 'lucide-react';
import { api, subscribeSse } from '../lib/api';
import { money, shortTime, statusLabel, statusTone } from '../lib/format';
import { Layout } from '../components/Layout';
import type { MenuItem, Order } from '../lib/types';

export function RestaurantPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [tab, setTab] = useState<'orders' | 'menu'>('orders');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [newItem, setNewItem] = useState({ name: '', price: '', category: 'Mains', description: '' });

  const load = useCallback(async () => {
    try {
      const [o, m] = await Promise.all([api.orders(), api.myMenu()]);
      setOrders(o); setMenu(m.menu);
    } catch (e: any) { setError(e.message); }
  }, []);

  useEffect(() => {
    void load();
    return subscribeSse('/api/events/stream', { orders_changed: () => { void load(); } });
  }, [load]);

  async function advance(id: string, status: string) {
    setBusy(id); setError('');
    try { await api.orderStatus(id, status); await load(); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  }

  async function toggle(item: MenuItem) {
    setBusy(item.id); setError('');
    try { await api.setMenuAvailable(item.id, !(item.available !== false)); await load(); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  }

  async function addItem(e: React.FormEvent) {
    e.preventDefault(); setBusy('new'); setError('');
    try {
      await api.addMenuItem({ name: newItem.name, price: Number(newItem.price),
        category: newItem.category, description: newItem.description });
      setNewItem({ name: '', price: '', category: 'Mains', description: '' });
      await load();
    } catch (err: any) { setError(err.message); }
    finally { setBusy(''); }
  }

  const active = orders.filter((o) => !['DELIVERED', 'CANCELLED'].includes(o.status));
  const revenue = orders.filter((o) => o.status === 'DELIVERED').reduce((n, o) => n + Number(o.total), 0);
  const pendingAccept = active.filter((o) => o.status === 'PLACED').length;

  return (
    <Layout title="Kitchen board" subtitle="Instantly accept paid orders and keep your menu in sync.">
      {error && <div className="alert alert-error">{error}</div>}

      <div className="kpi-row">
        <div className="kpi"><span className="eyebrow">New tickets</span><strong>{pendingAccept}</strong><span className="muted">Awaiting acceptance</span></div>
        <div className="kpi"><span className="eyebrow">In progress</span><strong>{active.length}</strong><span className="muted">Active orders</span></div>
        <div className="kpi"><span className="eyebrow">Menu items</span><strong>{menu.filter((m) => m.available !== false).length}/{menu.length}</strong><span className="muted">Available</span></div>
        <div className="kpi"><span className="eyebrow">Completed</span><strong className="mono">{money(revenue)}</strong><span className="muted">Delivered revenue</span></div>
      </div>

      <div className="tab-row">
        <button className={tab === 'orders' ? 'active' : ''} onClick={() => setTab('orders')}>
          <ChefHat size={16} /> Orders <span className="tab-count">{active.length}</span>
        </button>
        <button className={tab === 'menu' ? 'active' : ''} onClick={() => setTab('menu')}>Menu</button>
        <button className="refresh-btn" onClick={() => void load()}><RefreshCw size={15} /> Refresh</button>
      </div>

      {tab === 'orders' ? (
        <div className="ticket-grid">
          {active.length === 0 && <div className="empty-state">No active orders yet. New tickets appear here the moment a customer pays.</div>}
          {active.map((o) => (
            <article key={o.id} className={`ticket ${o.status === 'PLACED' ? 'ticket-new' : ''}`}>
              <div className="ticket-top">
                <div>
                  <span className="mono ticket-id">{o.id}</span>
                  <span className={`pill pill-${statusTone(o.status)}`}>{statusLabel(o.status)}</span>
                </div>
                <span className="muted"><Clock size={13} /> {shortTime(o.created_at)}</span>
              </div>
              <div className="ticket-customer">
                <strong>{o.customer_name || o.customer_id}</strong>
                <span className="muted">{o.delivery_address || 'Pickup'}</span>
                {o.notes && <span className="ticket-note">“{o.notes}”</span>}
              </div>
              <ul className="ticket-items">
                {(o.items || []).map((it, i) => (
                  <li key={i}><span className="mono qty">{it.quantity}×</span> {it.name} <span className="mono">{money(Number(it.unit_price) * it.quantity)}</span></li>
                ))}
              </ul>
              <div className="ticket-foot">
                <strong className="mono">{money(o.total)}</strong>
                <span className={`pill pill-${statusTone(o.payment_status)}`}>{statusLabel(o.payment_status)}</span>
                {o.status === 'PLACED' && (
                  <button className="btn btn-primary" disabled={busy === o.id || o.payment_status !== 'PAID'}
                    title={o.payment_status !== 'PAID' ? 'Waiting for payment webhook' : ''}
                    onClick={() => advance(o.id, 'ACCEPTED')}><Flame size={15} /> Accept</button>
                )}
                {o.status === 'ACCEPTED' && (
                  <button className="btn btn-green" disabled={busy === o.id}
                    onClick={() => advance(o.id, 'READY')}><CheckCircle2 size={15} /> Mark ready</button>
                )}
                {o.status === 'READY' && <span className="muted">Waiting for rider…</span>}
                {o.status === 'PICKED_UP' && <span className="muted">Out for delivery</span>}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="menu-manage">
          <div className="table-card">
            <table>
              <thead><tr><th>Item</th><th>Category</th><th>Price</th><th>Available</th></tr></thead>
              <tbody>
                {menu.map((m) => (
                  <tr key={m.id}>
                    <td><strong>{m.name}</strong><div className="muted small">{m.description}</div></td>
                    <td>{m.category}</td>
                    <td className="mono">{money(m.price)}</td>
                    <td><button className={`toggle ${m.available !== false ? 'on' : ''}`}
                      disabled={busy === m.id} onClick={() => toggle(m)}>
                      <span className="toggle-knob" /> {m.available !== false ? 'On' : 'Off'}
                    </button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <form className="card add-menu" onSubmit={addItem}>
            <h3>Add a menu item</h3>
            <div className="form-grid">
              <label>Name <input required value={newItem.name} onChange={(e) => setNewItem({ ...newItem, name: e.target.value })} placeholder="Tomato Soup" /></label>
              <label>Price (₹) <input required type="number" min="1" step="0.01" value={newItem.price} onChange={(e) => setNewItem({ ...newItem, price: e.target.value })} /></label>
              <label>Category <input value={newItem.category} onChange={(e) => setNewItem({ ...newItem, category: e.target.value })} /></label>
              <label>Description <input value={newItem.description} onChange={(e) => setNewItem({ ...newItem, description: e.target.value })} /></label>
            </div>
            <button className="btn btn-primary" disabled={busy === 'new'}><Plus size={15} /> Add to menu</button>
          </form>
        </div>
      )}
    </Layout>
  );
}
