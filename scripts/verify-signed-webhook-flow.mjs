#!/usr/bin/env node
/**
 * Repeatable full live workflow using the signed payment webhook (no demo /pay shortcut):
 *   eval actors -> order -> HMAC payment webhook -> kitchen ACCEPTED/READY ->
 *   rider offer/accept -> location + /track -> PICKED_UP -> DELIVERED.
 *
 * Preconditions: backend running, EVAL_ACTORS_ENABLED=true, WEBHOOK_SECRET set to the server's value.
 * Usage: BASE_URL=http://localhost:8080 WEBHOOK_SECRET=whsec_aiopen_r2_test node scripts/verify-signed-webhook-flow.mjs
 */
import crypto from 'node:crypto';

const BASE = (process.env.BASE_URL || 'http://localhost:8080').replace(/\/$/, '');
const SECRET = process.env.WEBHOOK_SECRET || '';
if (!SECRET) throw new Error('WEBHOOK_SECRET must be set');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let checks = 0, failures = 0;
function check(name, ok, detail = '') {
  checks++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}
async function api(method, path, { body, token, headers = {}, rawBody } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  let payload = rawBody;
  if (payload === undefined && body !== undefined) {
    h['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(BASE + path, { method, headers: h, body: payload });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, text };
}
async function waitFor(desc, fn, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const r = await fn();
    if (r) return r;
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${desc}`);
}

const actors = await api('POST', '/api/eval/actors', {
  body: { riders: 1, restaurants: 1, customers: 1, near: { lat: 12.9716, lng: 77.5946 }, rider_capacity: 2 },
});
check('eval actors created', actors.status === 200, `HTTP ${actors.status}`);
if (actors.status !== 200) throw new Error(actors.text);
const [cust] = actors.data.customers;
const [rest] = actors.data.restaurants;
const [rider] = actors.data.riders;

const order = await api('POST', '/api/orders', {
  token: cust.token,
  headers: { 'Idempotency-Key': crypto.randomUUID() },
  body: { restaurant_id: rest.id, total: 145.50, delivery_address: '42, Residency Road, Bengaluru' },
});
check('customer created order', order.status === 201 && order.data.id && order.data.status === 'PLACED'
  && Number(order.data.total) === 145.5, `${order.data.id} ${order.data.status} ${order.data.total}`);
const id = order.data.id;

const event = {
  id: 'wh_' + crypto.randomUUID(),
  type: 'payment.succeeded',
  data: { order_id: id, amount: 145.50 },
};
const raw = JSON.stringify(event);
const t = Math.floor(Date.now() / 1000).toString();
const sig = crypto.createHmac('sha256', SECRET).update(`${t}.${raw}`).digest('hex');
const wh = await api('POST', '/api/payments/webhook', {
  rawBody: raw,
  headers: { 'Content-Type': 'application/json', 'X-Signature': `t=${t},v1=${sig}` },
});
check('signed payment webhook processed', wh.status === 200 && wh.data.status === 'processed', `${wh.status} ${wh.text}`);
const paid = await api('GET', `/api/orders/${id}`, { token: cust.token });
check('order payment_status PAID', paid.data.payment_status === 'PAID', paid.data.payment_status);

let r = await api('POST', `/api/orders/${id}/status`, { token: rest.token, body: { status: 'ACCEPTED' } });
check('kitchen accepted', r.status === 200 && r.data.status === 'ACCEPTED', `${r.status}`);
r = await api('POST', `/api/orders/${id}/status`, { token: rest.token, body: { status: 'READY' } });
check('kitchen marked ready', r.status === 200 && r.data.status === 'READY', `${r.status}`);

const offer = await waitFor('rider offer', async () => {
  const o = await api('GET', `/api/riders/${rider.id}/offers`, { token: rider.token });
  return o.data.offers?.find((x) => x.order_id === id);
});
check('dispatch offered order to rider', !!offer.offer_id, offer.offer_id);
r = await api('POST', `/api/riders/${rider.id}/offers/${offer.offer_id}/accept`, { token: rider.token });
check('rider accepted offer', r.status === 200 && r.data.order_id === id, `${r.status}`);

r = await api('POST', `/api/riders/${rider.id}/location`, {
  token: rider.token, body: { lat: 12.9735, lng: 77.5955 },
});
check('rider location heartbeat', r.status === 200 && r.data.active_order_id === id, `${r.status}`);
const track = await api('GET', `/api/orders/${id}/track`, { token: cust.token });
check('/api/orders/{id}/track returns live ETA + route',
  track.status === 200 && typeof track.data.eta_minutes === 'number'
  && (track.data.route || []).some((p) => p.label === 'Rider'),
  `eta=${track.data.eta_minutes}, route=${(track.data.route || []).length} pts`);

r = await api('POST', `/api/orders/${id}/status`, { token: rider.token, body: { status: 'PICKED_UP' } });
check('rider picked up', r.status === 200 && r.data.status === 'PICKED_UP', `${r.status}`);
r = await api('POST', `/api/orders/${id}/status`, { token: rider.token, body: { status: 'DELIVERED' } });
check('rider delivered', r.status === 200 && r.data.status === 'DELIVERED', `${r.status}`);

console.log(`\nSIGNED WEBHOOK FLOW: ${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
