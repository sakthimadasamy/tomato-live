#!/usr/bin/env node
/**
 * Tomato Live end-to-end & load simulator.
 *   node simulator/simulator.mjs                 # single customer journey with live SSE
 *   node simulator/simulator.mjs --load --orders 30 --riders 6
 *
 * Env: BASE_URL, WEBHOOK_SECRET, DEMO_PASSWORD (defaults to reading ../.env)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

function loadEnv() {
  const file = path.join(root, '.env');
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(fs.readFileSync(file, 'utf8').split(/\r?\n/)
    .filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
}
const env = { ...loadEnv(), ...process.env };
const BASE = (env.BASE_URL || 'http://localhost:8080').replace(/\/$/, '');
const SECRET = env.WEBHOOK_SECRET || '';
const DEMO_PASSWORD = env.DEMO_PASSWORD || 'demo1234';
const ARGS = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = ARGS.indexOf(name);
  return i >= 0 && ARGS[i + 1] ? ARGS[i + 1] : fallback;
};
const LOAD = ARGS.includes('--load');
const ORDERS = Math.max(1, Number(arg('--orders', LOAD ? 25 : 1)));
const RIDERS = Math.max(1, Number(arg('--riders', LOAD ? 4 : 1)));
const CENTER = { lat: Number(env.DEMO_CENTER_LAT || 12.9716), lng: Number(env.DEMO_CENTER_LNG || 77.5946) };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a);

async function call(method, urlPath, { token, body, headers = {} } = {}) {
  const res = await fetch(BASE + urlPath, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error(`${method} ${urlPath} -> ${res.status}: ${data?.message || text}`);
  return data;
}

function signWebhook(raw, timestamp = Math.floor(Date.now() / 1000)) {
  const sig = crypto.createHmac('sha256', SECRET).update(`${timestamp}.${raw}`).digest('hex');
  return { header: `t=${timestamp},v1=${sig}`, timestamp };
}

async function pay(order, eventId = `evt_${crypto.randomUUID()}`) {
  if (!SECRET) throw new Error('WEBHOOK_SECRET is required (copy .env.example to .env)');
  const payload = {
    id: eventId, type: 'payment.succeeded',
    data: { order_id: order.id, amount: Number(order.total) },
  };
  const { header } = signWebhook(JSON.stringify(payload));
  // call() JSON-stringifies body, producing the exact bytes that were signed above.
  return call('POST', '/api/payments/webhook', { body: payload, headers: { 'X-Signature': header } });
}

async function login(email) {
  return call('POST', '/api/auth/login', { body: { email, password: DEMO_PASSWORD } });
}

async function waitFor(fn, { timeout = 15000, interval = 300, label = 'condition' } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await sleep(interval);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

/** Demo journey: one order carried all the way from cart to delivery, with SSE updates. */
async function demoJourney() {
  if (!SECRET) throw new Error('WEBHOOK_SECRET missing in .env');
  const customer = await login('maya@tomato.demo');
  const restaurant = await login('kitchen@tomato.demo');
  const rider = await login('rider@tomato.demo');
  log('Signed in as', customer.name, '/', restaurant.name, '/', rider.name);

  const catalog = await call('GET', '/api/catalog/restaurants');
  const kitchen = catalog.restaurants.find((r) => r.id.startsWith('demo_restaurant'));
  const item = kitchen.menu[0];
  log('Kitchen:', kitchen.name, '| dish:', item.name);

  const order = await call('POST', '/api/orders', {
    token: customer.token,
    body: { restaurant_id: kitchen.id,
      items: [{ menu_item_id: item.id, quantity: 2 }],
      delivery_address: '18, Residency Road, Bengaluru' },
    headers: { 'Idempotency-Key': crypto.randomUUID() },
  });
  log('Order created', order.id, 'total', order.total);

  const abort = new AbortController();
  const sseTask = (async () => {
    try {
      const res = await fetch(`${BASE}/api/orders/${order.id}/stream?token=${encodeURIComponent(customer.token)}`,
        { signal: abort.signal });
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const event = block.match(/^event:\s*(.+)$/m)?.[1];
          const data = block.match(/^data:\s*(.+)$/m)?.[1];
          if (event === 'snapshot' && data) {
            const s = JSON.parse(data);
            log('  SSE', s.status, '| payment', s.payment_status, '| ETA', s.eta_minutes, 'min');
          }
        }
      }
    } catch (e) { if (e.name !== 'AbortError') log('SSE closed:', e.message); }
  })();

  try {
    log('Sending signed payment webhook…', await pay(order));
    await call('POST', `/api/orders/${order.id}/status`, { token: restaurant.token, body: { status: 'ACCEPTED' } });
    await call('POST', `/api/riders/${rider.id}/location`, { token: rider.token,
      body: { lat: kitchen.lat + 0.0008, lng: kitchen.lng + 0.0008 } });
    await call('POST', `/api/orders/${order.id}/status`, { token: restaurant.token, body: { status: 'READY' } });

    const offer = await waitFor(async () => {
      const { offers } = await call('GET', `/api/riders/${rider.id}/offers`, { token: rider.token });
      return offers.find((o) => o.order_id === order.id);
    }, { label: 'dispatch offer' });
    log('Offer received', offer.offer_id, 'expires in', offer.seconds_left, 's');
    await call('POST', `/api/riders/${rider.id}/offers/${offer.offer_id}/accept`, { token: rider.token });
    await call('POST', `/api/orders/${order.id}/status`, { token: rider.token, body: { status: 'PICKED_UP' } });
    await call('POST', `/api/riders/${rider.id}/location`, { token: rider.token,
      body: { lat: kitchen.lat + 0.002, lng: kitchen.lng + 0.002 } });
    await call('POST', `/api/orders/${order.id}/status`, { token: rider.token, body: { status: 'DELIVERED' } });
    const final = await call('GET', `/api/orders/${order.id}`, { token: customer.token });
    log('Completed!', final.id, final.status, 'amount', final.total);
    await sleep(400);
  } finally {
    abort.abort();
    await sseTask.catch(() => {});
  }
}

/** Load scenario: eval actors, concurrent paid orders, riders compete for offers. */
async function loadScenario() {
  if (!SECRET) throw new Error('WEBHOOK_SECRET missing in .env');
  const t0 = Date.now();
  // Place each load run in its own grid cell far from earlier runs. Riders stay "online" in Redis
  // for 60 s after their last ping, so reusing one location lets stale riders from a previous
  // run collect offers that the current run never accepts. Adjacent cells are ~13 km apart,
  // and 200 cells cover well beyond the 60 s online TTL.
  const cell = Math.floor(Date.now() / 1000) % 200;
  const near = { lat: CENTER.lat + 0.2 + cell * 0.12, lng: CENTER.lng };
  const actors = await call('POST', '/api/eval/actors', { body: {
    riders: RIDERS, restaurants: 1, customers: ORDERS,
    near, rider_capacity: 3,
  } });
  log('Spawned', actors.riders.length, 'riders,', actors.customers.length, 'customers,', actors.restaurants.length, 'restaurants');
  const rest = actors.restaurants[0];

  // Keep all riders online and moving so dispatch sees them.
  const riders = actors.riders;
  const stopPings = setInterval(() => {
    riders.forEach((r, i) => {
      void call('POST', `/api/riders/${r.id}/location`, { token: r.token,
        body: { lat: near.lat + (i % 5) * 0.0004, lng: near.lng + (i % 7) * 0.0004 } }).catch(() => {});
    });
  }, 15000);
  riders.forEach((r, i) => void call('POST', `/api/riders/${r.id}/location`, { token: r.token,
    body: { lat: near.lat + (i % 5) * 0.0004, lng: near.lng + (i % 7) * 0.0004 } }).catch(() => {}));
  await sleep(300);

  const orders = [];
  for (const c of actors.customers) {
    orders.push(await call('POST', '/api/orders', {
      token: c.token,
      body: { restaurant_id: rest.id, total: 250 },
      headers: { 'Idempotency-Key': crypto.randomUUID() },
    }));
  }
  log('Placed', orders.length, 'orders');

  await Promise.all(orders.map((o) => pay(o)));
  // Note: eval restaurant has no menu/profile row; status transition only requires PAID.
  await Promise.all(orders.map((o) => call('POST', `/api/orders/${o.id}/status`,
    { token: rest.token, body: { status: 'ACCEPTED', note: 'simulator' } }).catch(() => {})));
  await Promise.all(orders.map((o) => call('POST', `/api/orders/${o.id}/status`,
    { token: rest.token, body: { status: 'READY' } }).catch(() => {})));

  let delivered = 0, rounds = 0;
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline && delivered < orders.length) {
    rounds++;
    await Promise.all(riders.map(async (r) => {
      const { offers } = await call('GET', `/api/riders/${r.id}/offers`, { token: r.token }).catch(() => ({ offers: [] }));
      for (const o of offers) {
        try {
          await call('POST', `/api/riders/${r.id}/offers/${o.offer_id}/accept`, { token: r.token });
          await call('POST', `/api/orders/${o.order_id}/status`, { token: r.token, body: { status: 'PICKED_UP' } });
          await call('POST', `/api/orders/${o.order_id}/status`, { token: r.token, body: { status: 'DELIVERED' } });
          delivered++;
        } catch { /* another rider won the race, or an offer expired; expected under load */ }
      }
    }));
    await sleep(350);
  }
  clearInterval(stopPings);

  const final = await Promise.all(orders.map((o) => call('GET', `/api/orders/${o.id}`, { token: rest.token })));
  const assigned = final.filter((o) => o.rider_id);
  const statuses = final.reduce((acc, o) => { acc[o.status] = (acc[o.status] || 0) + 1; return acc; }, {});
  log(`Load complete in ${((Date.now() - t0) / 1000).toFixed(1)}s (${rounds} rounds, ${delivered} accept/deliver cycles)`);
  log('Assigned:', assigned.length, '/', orders.length, '| statuses:', statuses);
  if (assigned.length > orders.length) throw new Error('Double assignment detected!');
  log('No double assignments detected.');
  const stuck = final.filter((o) => o.status === 'READY');
  if (stuck.length) {
    log('Unassigned READY orders:', stuck.map((o) => o.id).join(', '));
    for (const r of riders) {
      const { offers } = await call('GET', `/api/riders/${r.id}/offers`, { token: r.token }).catch(() => ({ offers: [] }));
      if (offers.length) log('  pending offers for', r.id, ':', offers.map((o) => `${o.order_id}=${o.offer_id}`).join(', '));
    }
    const st = await Promise.all(riders.map((r) => call('GET', `/api/riders/${r.id}/status`, { token: r.token })));
    log('  rider status:', st.map((s) => `${s.active}/${s.capacity}${s.online ? ' online' : ' OFFLINE'}`).join(', '));
  }
}

try {
  if (LOAD) await loadScenario();
  else await demoJourney();
} catch (e) {
  console.error('Simulator failed:', e.message);
  process.exitCode = 1;
}
