#!/usr/bin/env node
/**
 * Repeatable live workflow using the signed payment webhook (no demo /pay shortcut):
 *   eval actors -> disposable order -> signed webhook checks -> optionally full
 *   kitchen ACCEPTED/READY -> rider offer/accept -> location + /track -> PICKED_UP -> DELIVERED.
 *
 * BASE_URL makes the script usable against any deployment, including production:
 *   BASE_URL=https://tomato-live-ebwe.onrender.com WEBHOOK_SECRET=... \
 *     ISOLATED_WEBHOOK_ONLY=1 node scripts/verify-signed-webhook-flow.mjs
 *
 * ISOLATED_WEBHOOK_ONLY=1 stops immediately after the payment checks: it creates
 * only a dedicated disposable customer/restaurant actor pair and one disposable
 * order, never touches existing orders, and never deletes production data.
 *
 * Preconditions: EVAL_ACTORS_ENABLED=true, WEBHOOK_SECRET matches the server's value.
 * Secrets and JWTs are never printed.
 */
import crypto from 'node:crypto';

const BASE = (process.env.BASE_URL || 'http://localhost:8080').replace(/\/$/, '');
const SECRET = process.env.WEBHOOK_SECRET || '';
if (!SECRET) throw new Error('WEBHOOK_SECRET must be set');
const ISOLATED = ['1', 'true', 'yes'].includes((process.env.ISOLATED_WEBHOOK_ONLY || '').toLowerCase());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowSec = () => Math.floor(Date.now() / 1000).toString();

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
  return { status: res.status, data, text, headers: res.headers };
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

/** Exact algorithm from WebhookSigner.java: HMAC-SHA256(secret, "t." + rawBytes). */
function sign(raw, t, secret = SECRET) {
  return crypto.createHmac('sha256', secret)
    .update(Buffer.from(`${t}.`, 'utf8'))
    .update(Buffer.from(raw, 'utf8'))
    .digest('hex');
}
function signatureHeader(raw, t = nowSec(), secret = SECRET) {
  return `t=${t},v1=${sign(raw, t, secret)}`;
}
function webhook(raw, signature) {
  const headers = { 'Content-Type': 'application/json' };
  if (signature !== null) headers['X-Signature'] = signature;
  return api('POST', '/api/payments/webhook', {
    rawBody: Buffer.from(raw, 'utf8'),
    headers,
  });
}
async function paymentStatus(id, token) {
  const r = await api('GET', `/api/orders/${id}`, { token });
  return { status: r.status, data: r.data };
}

const actors = await api('POST', '/api/eval/actors', {
  body: { riders: ISOLATED ? 0 : 1, restaurants: 1, customers: 1,
    near: { lat: 12.9716, lng: 77.5946 }, rider_capacity: 2 },
});
check('eval actors created', actors.status === 200, `HTTP ${actors.status}`);
if (actors.status !== 200) throw new Error(actors.text);
const [cust] = actors.data.customers;
const [rest] = actors.data.restaurants;
const [rider] = actors.data.riders;

const amount = 145.50;
const order = await api('POST', '/api/orders', {
  token: cust.token,
  headers: { 'Idempotency-Key': crypto.randomUUID() },
  body: { restaurant_id: rest.id, total: amount, delivery_address: '42, Residency Road, Bengaluru' },
});
check('customer created disposable order', order.status === 201 && order.data.id && order.data.status === 'PLACED'
  && Number(order.data.total) === amount, `${order.data.id} ${order.data.status} ${order.data.total}`);
const id = order.data.id;
const expectedTotal = Number(order.data.total);

const event = {
  id: 'wh_' + crypto.randomUUID(),
  type: 'payment.succeeded',
  data: { order_id: id, amount: expectedTotal },
};
const raw = JSON.stringify(event);
const t = nowSec();
const signature = signatureHeader(raw, t);

// Negative checks all reference the disposable order and the exact expected amount,
// so the only possible cause of rejection is the signature/timestamp check.
let view = await paymentStatus(id, cust.token);
check('initial payment_status PENDING', view.status === 200 && view.data.payment_status === 'PENDING',
  view.data.payment_status);

let r = await webhook(raw, null);
check('missing signature rejected', r.status === 401, `HTTP ${r.status}`);
view = await paymentStatus(id, cust.token);
check('order stays PENDING after missing signature', view.data.payment_status === 'PENDING', view.data.payment_status);

r = await webhook(raw, `t=${t},v1=${'0'.repeat(64)}`);
check('invalid signature rejected', r.status === 401, `HTTP ${r.status}`);
view = await paymentStatus(id, cust.token);
check('order stays PENDING after invalid signature', view.data.payment_status === 'PENDING', view.data.payment_status);

const tampered = JSON.stringify({ ...event, data: { order_id: id, amount: expectedTotal + 1 } });
r = await webhook(tampered, signature);
check('modified request body rejected', r.status === 401, `HTTP ${r.status}`);
view = await paymentStatus(id, cust.token);
check('order stays PENDING after modified body', view.data.payment_status === 'PENDING', view.data.payment_status);

const expiredT = String(Number(t) - 400);
r = await webhook(raw, signatureHeader(raw, expiredT));
check('expired timestamp rejected', r.status === 401, `HTTP ${r.status}`);
view = await paymentStatus(id, cust.token);
check('order stays PENDING after expired timestamp', view.data.payment_status === 'PENDING', view.data.payment_status);

const futureT = String(Number(t) + 400);
r = await webhook(raw, signatureHeader(raw, futureT));
check('future timestamp rejected', r.status === 401, `HTTP ${r.status}`);
view = await paymentStatus(id, cust.token);
check('order stays PENDING after future timestamp', view.data.payment_status === 'PENDING', view.data.payment_status);

const validT = nowSec();
const validSig = signatureHeader(raw, validT);
r = await webhook(raw, validSig);
if (r.status === 401) {
  const serverDate = Number(new Date(r.headers.get('date') || Date.now())) / 1000;
  const skew = Math.round(Math.abs(serverDate - Number(validT)));
  console.log(`HINT  valid signature rejected; server/client clock skew ≈ ${skew}s (tolerance 300s). ` +
    'Confirm WEBHOOK_SECRET passed to this script matches the deployed app.webhook-secret (secret never printed).');
}
check('signed payment webhook processed', r.status === 200 && r.data.status === 'processed', `${r.status} ${r.text}`);
view = await paymentStatus(id, cust.token);
check('order payment_status PAID', view.data.payment_status === 'PAID', view.data.payment_status);

const replay = await webhook(raw, validSig);
check('replaying same event is idempotent', replay.status === 200 && replay.data.status === 'duplicate',
  `${replay.status} ${replay.text}`);
view = await paymentStatus(id, cust.token);
check('order remains PAID after replay', view.data.payment_status === 'PAID', view.data.payment_status);

const restView = await paymentStatus(id, rest.token);
const adminLogin = await api('POST', '/api/auth/login', {
  body: { email: process.env.ADMIN_EMAIL || 'admin@tomato.demo',
    password: process.env.DEMO_PASSWORD || 'demo1234' },
});
const adminView = adminLogin.status === 200
  ? await paymentStatus(id, adminLogin.data.token) : null;
const consistent = restView.status === 200 && restView.data.payment_status === 'PAID'
  && Number(restView.data.total) === expectedTotal && restView.data.status === 'PLACED'
  && (adminView === null || (adminView.status === 200 && adminView.data.payment_status === 'PAID'
    && Number(adminView.data.total) === expectedTotal));
check('payment state consistent across PostgreSQL-backed views',
  consistent, `customer=${view.data.payment_status}, restaurant=${restView.data.payment_status}` +
    `${adminView ? ', admin=' + adminView.data.payment_status : ', admin=skipped'}`);

r = await webhook(raw, `t=${validT},v1=${'f'.repeat(64)}`);
check('post-payment invalid signature rejected', r.status === 401, `HTTP ${r.status}`);
view = await paymentStatus(id, cust.token);
check('order payment state unchanged by invalid request',
  view.data.payment_status === 'PAID' && Number(view.data.total) === expectedTotal && view.data.status === 'PLACED',
  view.data.payment_status);

if (ISOLATED) {
  console.log(`\nISOLATED WEBHOOK VERIFICATION: ${checks - failures}/${checks} checks passed`);
  if (failures) process.exit(1);
  process.exit(0);
}

let status = await api('POST', `/api/orders/${id}/status`, { token: rest.token, body: { status: 'ACCEPTED' } });
check('kitchen accepted', status.status === 200 && status.data.status === 'ACCEPTED', `${status.status}`);
status = await api('POST', `/api/orders/${id}/status`, { token: rest.token, body: { status: 'READY' } });
check('kitchen marked ready', status.status === 200 && status.data.status === 'READY', `${status.status}`);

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
