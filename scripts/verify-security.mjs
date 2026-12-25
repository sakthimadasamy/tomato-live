#!/usr/bin/env node
/**
 * Repeatable security/contract boundary check for Tomato Live.
 *
 * Preconditions:
 * - Backend running (default http://localhost:8080)
 * - EVAL_ACTORS_ENABLED=true
 *
 * Usage:
 *   BASE_URL=http://localhost:8080 node scripts/verify-security.mjs
 */
const BASE = (process.env.BASE_URL || 'http://localhost:8080').replace(/\/$/, '');
const MAX_REQUESTS = Number(process.env.RATE_LIMIT_MAX_REQUESTS || 120);

let failures = 0;
function check(ok, name, detail = '') {
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ' - ' + detail : ''}`);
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
  const res = await fetch(BASE + path, { method, headers: h, body: payload, redirect: 'manual' });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers, text };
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

async function main() {
  console.log(`Tomato Live security verification against ${BASE}`);
  await waitForHealth();

  const unauth = await api('GET', '/api/orders');
  check(unauth.status === 401, 'unauthenticated API access rejected', `status=${unauth.status}`);

  const actors = await api('POST', '/api/eval/actors', {
    body: { riders: 2, restaurants: 1, customers: 2, near: { lat: 12.9716, lng: 77.5946 }, rider_capacity: 1 },
  });
  if (actors.status !== 200) throw new Error(`eval actors failed: ${actors.status} ${actors.text}`);
  const rest = actors.data.restaurants[0];
  const [c1, c2] = actors.data.customers;
  const [r1, r2] = actors.data.riders;

  const invalidNear = await api('POST', '/api/eval/actors', {
    body: { riders: 0, restaurants: 0, customers: 0, near: { lat: 999, lng: 77 }, rider_capacity: 1 },
  });
  check(invalidNear.status === 400, 'eval actor coordinates validated', `status=${invalidNear.status}`);

  const created = await api('POST', '/api/orders', {
    token: c1.token,
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: { restaurant_id: rest.id, total: 42.50 },
  });
  if (created.status !== 201) throw new Error(`create order failed: ${created.status} ${created.text}`);
  const orderId = created.data.id;

  const otherGet = await api('GET', `/api/orders/${orderId}`, { token: c2.token });
  check(otherGet.status === 403, 'other customer cannot read order', `status=${otherGet.status}`);
  const otherTrack = await api('GET', `/api/orders/${orderId}/track`, { token: c2.token });
  check(otherTrack.status === 403, 'other customer cannot track order', `status=${otherTrack.status}`);
  const otherStream = await api('GET', `/api/orders/${orderId}/stream`, { token: c2.token });
  check(otherStream.status === 403, 'other customer cannot open order SSE', `status=${otherStream.status}`);
  const otherAsk = await api('POST', '/api/support/ask', { token: c2.token, body: { message: 'Where is my order?', order_id: orderId } });
  check(otherAsk.status === 403, 'other customer cannot query order via AI support', `status=${otherAsk.status}`);
  const otherAskAlias = await api('POST', '/api/support/ask', { token: c2.token, body: { message: 'Where is my order?', orderId } });
  check(otherAskAlias.status === 403, 'camelCase orderId alias also enforces ownership', `status=${otherAskAlias.status}`);
  const otherTicket = await api('POST', '/api/support/tickets', { token: c2.token, body: { subject: 'hi', message: 'hi', order_id: orderId } });
  check(otherTicket.status === 403, 'other customer cannot reference order in ticket', `status=${otherTicket.status}`);

  const wrongRoleStatus = await api('POST', `/api/orders/${orderId}/status`, { token: c1.token, body: { status: 'ACCEPTED' } });
  check(wrongRoleStatus.status === 403, 'customer cannot change restaurant order status', `status=${wrongRoleStatus.status}`);
  const wrongRoleLocation = await api('POST', `/api/riders/${r1.id}/location`, { token: c1.token, body: { lat: 12.97, lng: 77.59 } });
  check(wrongRoleLocation.status === 403, 'customer cannot post rider location', `status=${wrongRoleLocation.status}`);
  const otherRiderOffers = await api('GET', `/api/riders/${r1.id}/offers`, { token: r2.token });
  check(otherRiderOffers.status === 403, 'rider cannot read another rider offers', `status=${otherRiderOffers.status}`);

  const badHook = await api('POST', '/api/payments/webhook', {
    headers: { 'X-Signature': 't=1,v1=' + '0'.repeat(64) },
    body: { id: 'evt_bad', type: 'payment.succeeded', data: { order_id: orderId, amount: 42.50 } },
  });
  check(badHook.status === 401, 'invalid webhook signature rejected', `status=${badHook.status}`);

  const preflightOk = await api('OPTIONS', '/api/orders', {
    headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'POST' },
  });
  check(preflightOk.status === 200 && preflightOk.headers.get('access-control-allow-origin') === 'http://localhost:5173',
    'allowed CORS origin accepted', `status=${preflightOk.status}`);
  const preflightBad = await api('OPTIONS', '/api/orders', {
    headers: { Origin: 'http://evil.example', 'Access-Control-Request-Method': 'POST' },
  });
  check(preflightBad.headers.get('access-control-allow-origin') === null,
    'unknown CORS origin rejected', `status=${preflightBad.status}`);

  // Rate limiter check last: it intentionally burns the login bucket for this IP.
  let limited = false;
  for (let i = 0; i < MAX_REQUESTS + 2; i++) {
    const r = await api('POST', '/api/auth/login', { body: { email: 'none@none.test', password: 'invalid' } });
    if (r.status === 429) { limited = true; break; }
  }
  check(limited, `rate limit blocks after ${MAX_REQUESTS} requests per window`);

  if (failures) {
    console.error(`\nSecurity verification FAILED (${failures} checks).`);
    process.exit(1);
  }
  console.log('\nSecurity verification PASSED.');
}

main().catch((e) => {
  console.error('ERROR:', e.message);
  process.exit(1);
});
