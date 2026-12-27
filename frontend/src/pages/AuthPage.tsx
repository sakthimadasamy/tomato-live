import { useState } from 'react';
import { ArrowRight, Check, Flame, ShieldCheck, Store, Bike, ShoppingBag } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { Logo } from '../components/Logo';
import ScooterIntro from '../components/ScooterIntro';
import TomatoBuddy from '../components/TomatoBuddy';
import type { Role } from '../lib/types';

const DEMOS = [
  { role: 'CUSTOMER', label: 'Customer', name: 'Maya Chen', email: 'maya@tomato.demo', icon: ShoppingBag },
  { role: 'RESTAURANT', label: 'Red Tomato Kitchen', name: 'Restaurant demo', email: 'kitchen@tomato.demo', icon: Store },
  { role: 'RESTAURANT', label: 'Biryani & Co.', name: 'Restaurant demo', email: 'biryani@tomato.demo', icon: Store },
  { role: 'RESTAURANT', label: 'Green Bowl', name: 'Restaurant demo', email: 'green@tomato.demo', icon: Store },
  { role: 'RIDER', label: 'Rider', name: 'Arjun Kumar', email: 'rider@tomato.demo', icon: Bike },
  { role: 'ADMIN', label: 'Operations', name: 'Ops Lead', email: 'admin@tomato.demo', icon: ShieldCheck },
];

export function AuthPage() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<Exclude<Role, 'ADMIN'>>('CUSTOMER');
  const [restaurantName, setRestaurantName] = useState('');
  const [cuisine, setCuisine] = useState('');
  const [address, setAddress] = useState('');
  const [capacity, setCapacity] = useState(3);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(''); setBusy(true);
    try {
      if (mode === 'login') await login(email, password);
      else await register({
        name, email, password, role,
        ...(role === 'RESTAURANT' ? { restaurant_name: restaurantName || name, cuisine, address } : {}),
        ...(role === 'RIDER' ? { capacity } : {}),
      });
    } catch (err: any) { setError(err.message || 'Something went wrong'); }
    finally { setBusy(false); }
  }

  async function quickLogin(demoEmail: string) {
    setError(''); setBusy(true);
    try { await login(demoEmail, 'demo1234'); }
    catch (err: any) { setError(err.message || 'Demo login unavailable'); }
    finally { setBusy(false); }
  }

  return (
    <div className="auth-page">
      <TomatoBuddy />
      <section className="auth-hero">
        <Logo />
        <div className="hero-copy">
          <span className="eyebrow eyebrow-light">Live dispatch • Real-time tracking</span>
          <div className="hero-intro" style={{ margin: '14px 0 20px' }}><ScooterIntro /></div>
          <p>Order from neighborhood kitchens, watch your rider move on the map, and get answers from a live assistant — all in one place.</p>
          <ul className="hero-points">
            <li><Check size={15} /> Live ETA &amp; courier tracking</li>
            <li><Check size={15} /> Atomic, no-double-booking dispatch</li>
            <li><Check size={15} /> AI support with human escalation</li>
          </ul>
        </div>
        <div className="hero-foot"><Flame size={15} /> Built for busy kitchens and hungry people</div>
      </section>

      <section className="auth-form-side">
        <div className="auth-card">
          <div className="tabs">
            <button className={mode === 'login' ? 'active' : ''} onClick={() => { setMode('login'); setError(''); }}>Sign in</button>
            <button className={mode === 'register' ? 'active' : ''} onClick={() => { setMode('register'); setError(''); }}>Create account</button>
          </div>
          <h1>{mode === 'login' ? 'Welcome back' : 'Join Tomato Live'}</h1>
          <p className="muted">{mode === 'login' ? 'Sign in to your dashboard.' : 'Pick a role to get started.'}</p>

          {error && <div className="alert alert-error">{error}</div>}

          <form onSubmit={submit} className="form">
            {mode === 'register' && (
              <>
                <div className="role-picker">
                  {(['CUSTOMER', 'RESTAURANT', 'RIDER'] as const).map((r) => (
                    <button type="button" key={r} className={role === r ? 'selected' : ''} onClick={() => setRole(r)}>
                      {r === 'CUSTOMER' ? 'Customer' : r === 'RESTAURANT' ? 'Kitchen' : 'Rider'}
                    </button>
                  ))}
                </div>
                <label>Full name <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Maya Chen" /></label>
              </>
            )}
            <label>Email <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" /></label>
            <label>Password <input required type="password" minLength={mode === 'register' ? 8 : 1}
              value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" /></label>

            {mode === 'register' && role === 'RESTAURANT' && (
              <div className="form-grid">
                <label>Restaurant name <input value={restaurantName} onChange={(e) => setRestaurantName(e.target.value)} placeholder="Red Tomato Kitchen" /></label>
                <label>Cuisine <input value={cuisine} onChange={(e) => setCuisine(e.target.value)} placeholder="Italian • Pizza" /></label>
                <label className="span-2">Address <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="12, Church Street" /></label>
              </div>
            )}
            {mode === 'register' && role === 'RIDER' && (
              <label>Active order capacity <input type="number" min={1} max={10} value={capacity}
                onChange={(e) => setCapacity(Number(e.target.value))} /></label>
            )}

            <button className="btn btn-primary btn-block" disabled={busy}>
              {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'} <ArrowRight size={16} />
            </button>
          </form>

          <div className="demo-box">
            <div className="demo-title">Try a demo account <span>password: demo1234</span></div>
            <p className="muted small" style={{ margin: '0 0 10px' }}>
              Restaurant demos are scoped to their own orders and menu.
            </p>
            <div className="demo-grid">
              {DEMOS.map((d) => {
                const Icon = d.icon;
                return (
                  <button
                    key={d.email}
                    disabled={busy}
                    onClick={() => quickLogin(d.email)}
                    className="demo-btn"
                    data-role={d.role}
                    data-email={d.email}
                  >
                    <Icon size={16} />
                    <span><strong>{d.label}</strong><small>{d.name}</small></span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
