#!/usr/bin/env node
/**
 * Repeatable concurrency / assignment safety check for Tomato Live.
 *
 * Preconditions:
 * - Backend running (default http://localhost:8080)
 * - EVAL_ACTORS_ENABLED=true
 * - Webhook secret matches WEBHOOK_SECRET (default whsec_aiopen_r2_test)
 *
 * Usage:
 *   node scripts/verify-concurrency.mjs
 *   BASE_URL=http://localhost:8080 WEBHOOK_SECRET=... node scripts/verify-concurrency.mjs
 */
import crypto from 'node:crypto';

const BASE = (process.env.BASE_URL || 'http://localhost:8080').replace(/\/$/, '');
const SECRET = process.env.WEBHOOK_SECRET || 'whsec_aiopen_r2_test';

function log(ok, name, detail = '') {
  const mark = ok ? 'PASS' : 'FAIL';
  console.log(`[${mark}] ${name}${detail ? ' - ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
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

function sign(payloadObj) {
  const raw = Buffer.from(JSON.stringify(payloadObj));
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', SECRET).update(`${ts}.${raw.toString('utf8')}`).digest('hex');
  return { raw, header: `t=${ts},v1=${sig}` };
}

async function waitForHealth() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await api('GET', '/api/health');
      if (r.status === 200 && r.data?.status === 'UP') return;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Backend not healthy at ${BASE}/api/health`);
}

async function createActors() {
  const r = await api('POST', '/api/eval/actors', {
    body: { riders: 3, restaurants: 1, customers: 1, near: { lat: 12.9716, lng: 77.5946 }, rider_capacity: 1 },
  });
  if (r.status !== 200) throw new Error(`eval actors failed: ${r.status} ${r.text}`);
  return r.data;
}

async function placePaidReady(rest, cust, amount, note) {
  const orderRes = await api('POST', '/api/orders', {
    token: cust.token,
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: { restaurant_id: rest.id, total: amount },
  });
  if (orderRes.status !== 201) throw new Error(`create order failed: ${orderRes.status} ${orderRes.text}`);
  const order = orderRes.data;
  const payload = { id: `evt_${note}_${Date.now()}_${Math.random().toString(16).slice(2)}`, type: 'payment.succeeded', data: { order_id: order.id, amount } };
  const s = sign(payload);
  const wh = await api('POST', '/api/payments/webhook', { headers: { 'X-Signature': s.header, 'Content-Type': 'application/json' }, rawBody: s.raw });
  if (wh.status !== 200) throw new Error(`webhook failed: ${wh.status} ${wh.text}`);
  const a = await api('POST', `/api/orders/${order.id}/status`, { token: rest.token, body: { status: 'ACCEPTED' } });
  const ready = await api('POST', `/api/orders/${order.id}/status`, { token: rest.token, body: { status: 'READY' } });
  if (a.status !== 200 || ready.status !== 200) throw new Error(`status transitions failed: ${a.status}/${ready.status}`);
  return order.id;
}

async function pollOffers(rider, orderId, tries = 10) {
  for (let i = 0; i < tries; i++) {
    const r = await api('GET', `/api/riders/${rider.id}/offers`, { token: rider.token });
    if (r.status !== 200) throw new Error(`offers failed: ${r.status}`);
    const offers = (r.data.offers || []).filter((o) => o.order_id === orderId);
    if (offers.length) return offers;
    await new Promise((res) => setTimeout(res, 1000));
  }
  return [];
}

async function main() {
  console.log(`Tomato Live concurrency verification against ${BASE}`);
  await waitForHealth();
  const actors = await createActors();
  const rest = actors.restaurants[0];
  const cust = actors.customers[0];
  const [r1, r2, r3] = actors.riders;
  log(!!(rest?.id && cust?.id && r1?.id && r2?.id && r3?.id), 'eval actors created');

  // Case A: one order, two riders online; wrong rider cannot accept, owner cannot double-accept.
  const orderA = await placePaidReady(rest, cust, 100.00, 'a');
  await api('POST', `/api/riders/${r1.id}/location`, { token: r1.token, body: { lat: 12.9716, lng: 77.5946 } });
  await api('POST', `/api/riders/${r2.id}/location`, { token: r2.token, body: { lat: 12.97161, lng: 77.59461 } });
  const a1 = await pollOffers(r1, orderA);
  const a2 = await pollOffers(r2, orderA);
  const totalOffers = a1.length + a2.length;
  log(totalOffers === 1, 'single pending offer created for one READY order', `r1=${a1.length} r2=${a2.length}`);

  const offer = a1[0] || a2[0];
  const owner = a1[0] ? r1 : r2;
  const other = a1[0] ? r2 : r1;
  if (offer) {
    const wrong = await api('POST', `/api/riders/${other.id}/offers/${offer.offer_id}/accept`, { token: other.token, body: {} });
    log(wrong.status === 409 || wrong.status === 403, 'other rider cannot accept someone else\'s offer', `status=${wrong.status}`);

    const [c1, c2] = await Promise.all([
      api('POST', `/api/riders/${owner.id}/offers/${offer.offer_id}/accept`, { token: owner.token, body: {} }),
      api('POST', `/api/riders/${owner.id}/offers/${offer.offer_id}/accept`, { token: owner.token, body: {} }),
    ]);
    const statuses = [c1.status, c2.status].sort();
    log(statuses[0] === 200 && statuses[1] === 409, 'concurrent double-accept yields one success + one conflict', `statuses=${statuses}`);

    const finalA = await api('GET', `/api/orders/${orderA}`, { token: cust.token });
    log(finalA.status === 200 && finalA.data.rider_id === owner.id, 'order assigned to exactly one rider', `rider=${finalA.data?.rider_id} status=${finalA.data?.status}`);
  } else {
    log(false, 'offer existed for case A');
  }

  // Case B: rider capacity 1 cannot take a second active order.
  const b1 = await placePaidReady(rest, cust, 50.00, 'b1');
  const b2 = await placePaidReady(rest, cust, 60.00, 'b2');
  await api('POST', `/api/riders/${r3.id}/location`, { token: r3.token, body: { lat: 12.9716, lng: 77.5946 } });
  let offers = [];
  for (let i = 0; i < 10; i++) {
    const r = await api('GET', `/api/riders/${r3.id}/offers`, { token: r3.token });
    offers = r.data.offers || [];
    if (offers.length) break;
    await new Promise((res) => setTimeout(res, 1000));
  }
  log(offers.length >= 1, 'capacity-1 rider received an offer', `count=${offers.length}`);

  let accepted = 0;
  let rejected = 0;
  for (const off of offers) {
    const res = await api('POST', `/api/riders/${r3.id}/offers/${off.offer_id}/accept`, { token: r3.token, body: {} });
    if (res.status === 200) accepted++; else rejected++;
  }
  // give sweep/dispatch a moment; then ensure no second order is assigned to same rider
  await new Promise((res) => setTimeout(res, 2000));
  const status = await api('GET', `/api/riders/${r3.id}/status`, { token: r3.token });
  const oB1 = await api('GET', `/api/orders/${b1}`, { token: cust.token });
  const oB2 = await api('GET', `/api/orders/${b2}`, { token: cust.token });
  const assignedToR3 = [oB1.data, oB2.data].filter((o) => o.rider_id === r3.id).length;
  log(accepted === 1, 'capacity-1 rider accepted only one offer in batch', `accepted=${accepted} rejected=${rejected}`);
  log(status.data?.active <= 1 && assignedToR3 === 1, 'rider capacity/active not exceeded', `active=${status.data?.active} assigned=${assignedToR3}`);
  log((oB1.data?.rider_id == null) !== (oB2.data?.rider_id == null), 'second order remains unassigned while rider is at capacity', `b1=${oB1.data?.rider_id} b2=${oB2.data?.rider_id}`);

  if (process.exitCode && process.exitCode !== 0) {
    console.error('\nConcurrency verification FAILED.');
    process.exit(process.exitCode);
  }
  console.log('\nConcurrency verification PASSED.');
}

main().catch((e) => {
  console.error('ERROR:', e.message);
  process.exit(1);
});
