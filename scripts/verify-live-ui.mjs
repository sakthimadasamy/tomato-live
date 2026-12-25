#!/usr/bin/env node
/**
 * Real-browser live workflow verification for Tomato Live (Edge/Chrome via CDP).
 * Drives three simultaneous role dashboards (Customer, Restaurant, Rider) through:
 *   login -> cart -> order -> payment -> kitchen accept/ready ->
 *   rider offer accept -> live map/SSE location changes -> delivery.
 *
 * Env: BASE_URL (default http://localhost:5173), EDGE_PATH, OUT_DIR (screenshots),
 *      CDP_PORT (default 9222), HEADLESS (default 1).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const PORT = Number(process.env.CDP_PORT || 9222);
const OUT = process.env.OUT_DIR || path.join(root, 'docs', 'screenshots');
const HEADLESS = process.env.HEADLESS !== '0';
const EDGE = process.env.EDGE_PATH || [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p)) || 'msedge';

function jwtClaims(token) {
  const part = String(token || '').split('.')[1];
  if (!part) return {};
  return JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
}

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) throw new Error(`Check failed: ${name} ${detail}`);
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function waitForHttp(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* retry */ }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
      } else if (msg.method) {
        for (const fn of this.listeners.get(msg.method) || []) fn(msg.params);
      }
    });
  }
  static async connect(wsUrl, page = true) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    const c = new Cdp(ws);
    if (page) {
      await c.send('Page.enable');
      await c.send('Runtime.enable');
    }
    return c;
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true, userGesture: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`JS error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
    }
    return res.result?.value;
  }
  async waitFor(expression, description, timeoutMs = 20000) {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    while (Date.now() < deadline) {
      try {
        const v = await this.eval(expression);
        if (v) return v;
        last = v;
      } catch (e) { last = e.message; }
      await sleep(200);
    }
    throw new Error(`Timed out waiting for ${description} (last: ${JSON.stringify(last)})`);
  }
  async screenshot(name) {
    fs.mkdirSync(OUT, { recursive: true });
    const { data } = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const file = path.join(OUT, name);
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    console.log(`SHOT  ${file}`);
    return file;
  }
  close() { this.ws.close(); }
}

const clickText = (label, tag = 'button') => `(() => {
  const el = Array.from(document.querySelectorAll('${tag}')).find(e => e.textContent.includes(${JSON.stringify(label)}));
  if (!el) return false;
  el.click();
  return true;
})()`;

const clickInCard = (cardSelector, orderId, label) => `(() => {
  const card = Array.from(document.querySelectorAll(${JSON.stringify(cardSelector)}))
    .find(c => c.textContent.includes(${JSON.stringify(orderId)}));
  if (!card) return false;
  const btn = Array.from(card.querySelectorAll('button')).find(b => b.textContent.includes(${JSON.stringify(label)}));
  if (!btn) return false;
  btn.click();
  return true;
})()`;

// One browser process with isolated CDP browser contexts: each role gets its own
// localStorage/JWT without multiplying browser memory usage.
const profileDir = path.join(os.tmpdir(), `tomato-live-ui-${process.pid}`);
fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
const browser = spawn(EDGE, [
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profileDir}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-dev-shm-usage',
  '--window-size=1440,1100', '--force-device-scale-factor=1',
  ...(HEADLESS ? ['--headless=new'] : []),
  BASE,
], { stdio: 'ignore', detached: false });

let browserCdp, customer, kitchen, rider;
async function createRolePage(roleName) {
  const { browserContextId } = await browserCdp.send('Target.createBrowserContext');
  const { targetId } = await browserCdp.send('Target.createTarget', { url: BASE, browserContextId });
  let page;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    page = targets.find((t) => t.id === targetId && t.webSocketDebuggerUrl);
    if (page) break;
    await sleep(200);
  }
  if (!page) throw new Error(`Could not find CDP target for ${roleName}`);
  const cdp = await Cdp.connect(page.webSocketDebuggerUrl);
  try {
    await cdp.waitFor(`!!document.querySelector('.auth-card')`, `${roleName} auth page`, 30000);
  } catch (e) {
    const diag = await cdp.eval(`({ url: location.href, title: document.title, text: document.body.innerText.slice(0, 300) })`);
    console.log(`DIAG ${roleName}:`, JSON.stringify(diag));
    throw e;
  }
  return cdp;
}

try {
  await waitForHttp(`http://127.0.0.1:${PORT}/json/version`);
  const version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
  browserCdp = await Cdp.connect(version.webSocketDebuggerUrl, false);
  customer = await Cdp.connect((await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
    .find((t) => t.type === 'page').webSocketDebuggerUrl);
  await customer.waitFor(`!!document.querySelector('.auth-card')`, 'customer auth page', 30000);
  kitchen = await createRolePage('kitchen');
  rider = await createRolePage('rider');

  // 1. Login all three roles via the real UI
  check('customer demo login', await customer.eval(clickText('Customer')), 'Maya Chen');
  await customer.waitFor(`document.body.innerText.includes('Good food, live.')`, 'customer dashboard');
  check('restaurant demo login', await kitchen.eval(clickText('Restaurant')), 'Red Tomato Kitchen');
  await kitchen.waitFor(`document.body.innerText.includes('Kitchen board')`, 'kitchen dashboard');
  check('rider demo login', await rider.eval(clickText('Rider')), 'Arjun Kumar');
  await rider.waitFor(`document.body.innerText.includes('Rider shift')`, 'rider dashboard');

  const tokens = await Promise.all([customer, kitchen, rider].map((c) =>
    c.eval(`localStorage.getItem('tomato_token')`)));
  const roles = tokens.map((t) => jwtClaims(t));
  console.log('INFO  logged-in roles:', roles.map((u) => u?.role).join(', '));
  check('three distinct roles authenticated in browser',
    roles.map((u) => u?.role).join(',') === 'CUSTOMER,RESTAURANT,RIDER');
  await customer.screenshot('01-customer-home.png');
  await kitchen.screenshot('02-kitchen-board.png');

  // 2. Rider goes online (POST /location + 5 s heartbeat)
  if (await rider.eval(`document.body.innerText.includes('Online & discoverable')`)) {
    await rider.eval(clickText('Go offline'));
    await rider.waitFor(`document.body.innerText.includes('Offline')`, 'rider offline');
  }
  check('rider go online button', await rider.eval(clickText('Go online')));
  await rider.waitFor(`document.body.innerText.includes('Online & discoverable')`, 'rider online');
  await sleep(600);
  check('rider heartbeat reports coordinates',
    await rider.eval(`/Pinging location every 5 s.*\\d+\\.\\d{4}, \\d+\\.\\d{4}/.test(document.body.innerText)`),
    await rider.eval(`(document.body.innerText.match(/Pinging location every 5 s[^\\n]*/) || [''])[0]`));
  await rider.screenshot('03-rider-online.png');

  // 3. Customer builds cart and places + pays an order via UI
  check('open first restaurant card', await customer.eval(`(() => {
    const c = document.querySelector('.restaurant-card'); if (!c) return false; c.click(); return true;
  })()`));
  await customer.waitFor(`!!document.querySelector('.menu-list .menu-row')`, 'menu modal');
  check('add first menu item', await customer.eval(`(() => {
    const b = document.querySelector('.menu-row .qty-controls button.plus'); if (!b) return false; b.click(); return true;
  })()`));
  check('continue to checkout', await customer.eval(clickText('Continue to checkout')));
  await customer.waitFor(`!!document.querySelector('.checkout')`, 'checkout view');
  const previousActiveId = await customer.eval(`(document.querySelector('.live-order .mono') || {}).textContent?.trim() || ''`);
  check('pay & place order', await customer.eval(clickText('Pay')));
  await customer.waitFor(`(() => {
    const el = document.querySelector('.live-order .mono');
    return !!el && el.textContent.trim() !== ${JSON.stringify(previousActiveId)};
  })()`, 'new active live order panel');
  const orderId = await customer.eval(`document.querySelector('.live-order .mono').textContent.trim()`);
  check('order created with id', /^order_\d+$/.test(orderId), orderId);
  await customer.waitFor(`/\\bpaid\\b/i.test(document.querySelector('.live-order')?.innerText || '')`, 'payment settled to Paid');
  check('customer sees Paid status via SSE', true, orderId);
  await customer.screenshot('04-customer-placed-paid.png');

  // 4. Kitchen accepts paid ticket and marks it ready (dispatch triggers)
  await kitchen.waitFor(`document.body.innerText.includes(${JSON.stringify(orderId)})`, 'ticket in kitchen board', 20000);
  check('kitchen sees new paid ticket', true, orderId);
  check('kitchen Accept enabled after payment', await kitchen.eval(`(() => {
    const card = Array.from(document.querySelectorAll('.ticket')).find(t => t.textContent.includes(${JSON.stringify(orderId)}));
    const btn = card && Array.from(card.querySelectorAll('button')).find(b => b.textContent.includes('Accept'));
    return !!btn && !btn.disabled;
  })()`));
  check('kitchen accepts order', await kitchen.eval(clickInCard('.ticket', orderId, 'Accept')));
  await kitchen.waitFor(`Array.from(document.querySelectorAll('.ticket')).some(t =>
    t.textContent.includes(${JSON.stringify(orderId)}) && t.textContent.includes('In kitchen'))`, 'In kitchen ticket');
  check('order transitioned ACCEPTED', true);
  check('kitchen marks ready', await kitchen.eval(clickInCard('.ticket', orderId, 'Mark ready')));
  await kitchen.waitFor(`Array.from(document.querySelectorAll('.ticket')).some(t =>
    t.textContent.includes(${JSON.stringify(orderId)}) && t.textContent.includes('Ready for pickup'))`, 'Ready for pickup ticket');
  check('order transitioned READY', true);
  await kitchen.screenshot('05-kitchen-ready.png');

  // 5. Rider receives live offer via SSE and accepts it
  await rider.waitFor(`document.body.innerText.includes('Accept delivery')`, 'rider offer popup', 20000);
  const offersForOrder = await rider.eval(`(async () => {
    const u = JSON.parse(atob(localStorage.getItem('tomato_token').split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));
    const r = await fetch('/api/riders/' + encodeURIComponent(u.sub) + '/offers', {
      headers: { Authorization: 'Bearer ' + localStorage.getItem('tomato_token') } });
    const d = await r.json();
    return (d.offers || []).filter(o => o.order_id === ${JSON.stringify(orderId)});
  })()`);
  check('rider received dispatch offer for this order', offersForOrder.length > 0,
    `${orderId}, ${offersForOrder.length} matching offer(s)`);
  await rider.screenshot('06-rider-offer.png');
  check('rider accepts offer', await rider.eval(clickText('Accept delivery')));
  await rider.waitFor(`new RegExp(${JSON.stringify(orderId)}, 'i').test(document.querySelector('.active-job')?.innerText || '')`,
    'rider active job for this order', 20000);
  const activeJobText = await rider.eval(`(document.querySelector('.active-job')?.innerText || '').replace(/\\s+/g, ' ').slice(0, 220)`);
  console.log('INFO  rider active job:', activeJobText);
  check('order assigned to rider', new RegExp(orderId, 'i').test(activeJobText), orderId);
  await rider.screenshot('07-rider-assigned.png');

  // 6. Rider picks up; then location changes must flow through SSE to the customer map
  check('rider picks up order', await rider.eval(clickText('Pick up order')));
  await rider.waitFor(`/on the way/i.test(document.querySelector('.active-job')?.innerText || '')`, 'On the way job');
  await customer.waitFor(`/on the way/i.test(document.querySelector('.live-order')?.innerText || '')`, 'customer On the way via SSE');
  check('customer sees PICKED_UP via SSE', true);

  const pathBefore = await customer.eval(`document.querySelector('.live-order .route-svg path[stroke="#D93B2B"]')?.getAttribute('d') || ''`);
  const token = await rider.eval(`localStorage.getItem('tomato_token')`);
  const riderId = jwtClaims(token).sub;
  const locs = [
    { lat: 12.9690, lng: 77.5910 },
    { lat: 12.9765, lng: 77.6005 },
  ];
  for (const loc of locs) {
    const res = await fetch(`${BASE}/api/riders/${encodeURIComponent(riderId)}/location`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(loc),
    });
    check(`rider location POST ${loc.lat},${loc.lng}`, res.ok, `HTTP ${res.status}`);
    await sleep(500);
  }
  await customer.waitFor(`(() => {
    const p = document.querySelector('.live-order .route-svg path[stroke="#D93B2B"]');
    return p && p.getAttribute('d') !== ${JSON.stringify(pathBefore)};
  })()`, 'customer SVG route updated by SSE', 15000);
  const pathAfter = await customer.eval(`document.querySelector('.live-order .route-svg path[stroke="#D93B2B"]')?.getAttribute('d')`);
  check('live map route changed after rider location updates', pathBefore !== pathAfter,
    `${pathBefore} -> ${pathAfter}`);
  const etaText = await customer.eval(`(document.querySelector('.live-order .eta-num') || {}).textContent`);
  const kmText = await customer.eval(`(document.querySelector('.live-order .map-meta') || {}).textContent`);
  check('customer map shows ETA and remaining km', !!etaText && /\d+\s*km left/.test(kmText || ''),
    `${etaText}, ${kmText}`);
  await customer.screenshot('08-customer-live-tracking.png');
  await rider.screenshot('09-rider-live-map.png');

  // 7. Direct SSE subscription check on all three stream endpoints (order still active)
  const custToken = await customer.eval(`localStorage.getItem('tomato_token')`);
  async function sseEvents(url, expectedEvent, timeoutMs = 6000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const events = [];
    try {
      const res = await fetch(url, { headers: { Accept: 'text/event-stream' }, signal: ctrl.signal });
      if (!res.ok) return { status: res.status, events };
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const blocks = buf.split('\n\n');
        buf = blocks.pop() || '';
        for (const b of blocks) {
          const name = (b.match(/^event:\s*(.+)$/m) || [])[1];
          if (name) events.push(name);
        }
        if (events.includes(expectedEvent)) break;
      }
      await reader.cancel();
    } catch { /* aborted on timeout */ }
    finally { clearTimeout(timer); }
    return { status: 200, events };
  }
  const sseJobs = Promise.all([
    sseEvents(`${BASE}/api/orders/${orderId}/stream?token=${encodeURIComponent(custToken)}`, 'snapshot', 10000),
    sseEvents(`${BASE}/api/events/stream?token=${encodeURIComponent(custToken)}`, 'orders_changed', 10000),
    sseEvents(`${BASE}/api/riders/${riderId}/stream?token=${encodeURIComponent(token)}`, 'ready', 3000),
  ]);
  await sleep(400);
  await fetch(`${BASE}/api/riders/${encodeURIComponent(riderId)}/location`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ lat: 12.9732, lng: 77.5972 }),
  });
  const [s1, s2, s3] = await sseJobs;
  check('GET /api/orders/{id}/stream emits snapshot', s1.events.includes('snapshot'), s1.events.join(','));
  check('GET /api/events/stream emits orders_changed', s2.events.includes('orders_changed'), s2.events.join(','));
  check('GET /api/riders/{id}/stream accepts auth + ready', s3.events.includes('ready'), s3.events.join(','));

  // 8. Delivery completes the full chain
  check('rider marks delivered', await rider.eval(clickText('Mark delivered')));
  await rider.waitFor(`!document.querySelector('.active-job')`, 'active job cleared', 15000);
  await customer.waitFor(`/\\bdelivered\\b/i.test(document.querySelector('.live-order')?.innerText || '')`, 'customer Delivered', 15000);
  check('customer sees DELIVERED via SSE', true, orderId);
  await customer.screenshot('10-customer-delivered.png');

  console.log(`\nLIVE UI VERIFICATION: ${checks.filter((c) => c.ok).length}/${checks.length} checks passed`);
} finally {
  for (const c of [customer, kitchen, rider, browserCdp]) { try { c?.close(); } catch {} }
  try { browser.kill(); } catch {}
  await sleep(500);
  try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
  catch { /* browser may still hold a lock */ }
}
