# Project demonstration & technical interview notes

## 5-minute live demonstration

Use three browser windows/tabs (or three browser profiles) at the deployed origin (`https://tomato-live-ebwe.onrender.com`):

1. **Customer dashboard** — log in with the demo Customer account (or a token from `POST /api/eval/actors`). Show the restaurant cards with distance and prep estimates, open a restaurant, add menu items to the cart, and click **Pay & place order**. Point out the `Idempotency-Key` header and the order response `{ id, status: "PLACED", total }`.
2. **Payment settlement** — in a production-strict deployment, show the signed HMAC webhook (`POST /api/payments/webhook` with `X-Signature: t=<unix>,v1=<HMAC-SHA256 of "t." + raw body>`). In a demo deployment, the checkout's **Pay** button settles payment through the same service; check `payment_status: PAID` on the customer live panel.
3. **Kitchen board** — log in as Restaurant, see the paid ticket appear via `/api/events/stream` (SSE), click **Accept**, then **Mark ready**. Point out that Accept is disabled until payment is `PAID`, and that `READY` publishes a dispatch event after commit.
4. **Rider shift** — log in as Rider, click **Go online**. Show the 5-second heartbeat coordinates and receive the dispatch offer with a 30-second countdown; click **Accept delivery**. Note that the offer acceptance is one atomic transaction.
5. **Live tracking** — switch back to the Customer live order panel. Show the status stepper, live ETA, delay reason, timeline, and SVG route map. Move the rider (or let the 5 s heartbeat run) and point out that the route line and ETA update over SSE without a page refresh. Open `/api/orders/{id}/track` to show the JSON snapshot.
6. **Delivery & support** — Rider clicks **Pick up** then **Deliver**. Customer sees `Delivered` via SSE. Ask the AI support assistant "Why is my order late?" with `order_id` attached: it reads live order data (and, when `AI_API_KEY` is configured, invokes `get_order_status`, `get_delay_reason`, `get_menu` tools) and classifies the delay reason.
7. **Ops & API docs** — show the Admin dashboard (all orders, active deliveries, people/rider availability & delivery stats, support tickets) and `/docs` (Swagger UI) / `/v3/api-docs` (including the ADMIN-only `Admin` tag endpoints).

Automated equivalents: `scripts/verify-live-ui.mjs` (real browser, 32 checks + screenshots) and `scripts/verify-signed-webhook-flow.mjs` (28 checks for the full signed-webhook delivery flow, or 20 checks in `ISOLATED_WEBHOOK_ONLY=1` production-safe mode).

## Architecture talking points

- **Single JVM, two managed services**: Spring Boot 3 (Java 21, Spring JDBC + Flyway) + React/Vite built bundle served from `src/main/resources/static`; Neon PostgreSQL over JDBC/TLS and Upstash Redis over RESP/TLS. No Docker or local database service required.
- **Order state machine** (`OrderTransitions.java`): `PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED`, with `CANCELLED` branches. Payment must be `PAID` before `ACCEPTED`; every transition is conditional SQL (`UPDATE ... WHERE status = ?`) so illegal or concurrent transitions return `409`.
- **Idempotency & delivery at-least-once**: `Idempotency-Key` scoped to customer with a canonical body hash (`409` on differing payload); webhook `id` deduplication in `webhook_events`, transactional with order update.
- **Webhook security**: raw request body HMAC-SHA256 over `"t." + raw`, 300 s timestamp tolerance, constant-time compare, invalid/missing signature returns `401`.
- **Dispatch**: after-commit `XADD` to a Redis Stream wakes the local consumer; cross-instance poll is throttled (default 5 s) to limit Upstash commands. A 1 s database sweep (`FOR UPDATE SKIP LOCKED`) expires 30 s stale offers and retries unassigned `READY` orders — an outbox-equivalent recovery path when Redis is unavailable.
- **Atomic offer acceptance**: one transaction verifies offer ownership/expiry, `orders.status='READY' AND rider_id IS NULL`, and `users.active < capacity`, then declines sibling offers. Two simultaneous accepts yield exactly one `200` and one `409`, verified by `scripts/verify-concurrency.mjs`.
- **Heartbeat / offline TTL**: rider `POST /location` every 5 s updates `geo:riders` and refreshes `seen:<id>` with a 60 s TTL; expired riders are offline and ineligible for dispatch.
- **Real-time**: in-process `EventHub` SSE channels (`order:{id}`, `rider:{id}`, role feeds) with `?token=<jwt>` authentication for `EventSource` and 15 s comment heartbeats; ETA recomputation publishes snapshots every 10 s while orders are active.
- **ETA & delay reasons**: haversine distance from rider → restaurant → customer, average speed, prep time, and a deterministic `DelayReason` classifier (`KITCHEN_PREP`, `AWAITING_RIDER`, `RIDER_DELAYED`, `TRAFFIC`, `WEATHER`, `HIGH_DEMAND`, `ADDRESS_ISSUE`, `PAYMENT_PENDING`, `NONE`).
- **Security**: HS256 JWT with 4 roles, `/api/admin/**` guarded by `.hasRole("ADMIN")` plus an explicit `ADMIN` check in `AdminController`, ownership checks shared across detail/tracking/SSE/support (`Api.canView`), proxy-spoof-safe Redis rate limiter, strict CORS allowlist, input validation and coordinate bounds.

## Interview Q&A

**Q: Why Spring JDBC instead of JPA/Hibernate?**
A: The core invariants are small, explicit SQL statements (`UPDATE ... WHERE status = ...`, `FOR UPDATE SKIP LOCKED`, conditional capacity increments). JDBC keeps those guarantees visible, avoids N+1 surprises, keeps Flyway migrations as the single schema source of truth, and reduces cold-start time on PaaS free tiers.

**Q: How do you prevent double assignment when two riders accept the same offer?**
A: Accept runs in one PostgreSQL transaction: conditional update on `rider_offers` (`status='PENDING' AND expires_at > now()`), conditional update on `orders` (`status='READY' AND rider_id IS NULL`), and conditional increment of `users.active` where `active < capacity`. The second transaction sees zero updated rows and returns `409`. `verify-concurrency.mjs` fires two concurrent accepts and asserts `200 + 409`.

**Q: What happens if Redis goes down mid-order?**
A: Order state, offers, events, and idempotency records live in PostgreSQL. The 1 s DB sweep reissues offers for `READY` orders without an active offer, and SSE clients receive periodic snapshots. Payments never depend on Redis. Rate limiting fails open so a Redis outage does not block legitimate traffic.

**Q: How is the webhook protected against replay and forgery?**
A: `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256>` computed over `t + "." + rawBody`. We reject timestamps outside ±300 s, compare with `MessageDigest.isEqual`, and record the event `id` as a primary key in the same transaction that marks the order `PAID`. Replays return `duplicate`; invalid signatures return `401`.

**Q: How does SSE authentication work when `EventSource` cannot set headers?**
A: `JwtQueryParamFilter` extracts `?token=<jwt>` and populates the Spring Security context before `BearerTokenAuthenticationFilter`. The channel handlers still run the same `Api.canView` / rider-ownership checks, so a token for another customer cannot subscribe to someone else's order stream (covered by `verify-security.mjs`).

**Q: Why is `RATE_LIMIT_TRUST_PROXY` false by default?**
A: If a service is directly reachable and blindly trusts `X-Forwarded-For`, an attacker can spoof a new IP per request to bypass rate limits. It is only enabled when a trusted reverse proxy (such as Render) overwrites that header.

**Q: What does the AI assistant do without an API key?**
A: A deterministic local assistant answers intent-based questions using live order snapshots and delay classification, so support works offline and in evaluation. With `AI_API_KEY` set, it calls an OpenAI-compatible `/chat/completions` endpoint with three read-only tools (`get_order_status`, `get_delay_reason`, `get_menu`); every tool call goes through the same authorization check, and any LLM error falls back to the deterministic answer.

**Q: How would you scale beyond one instance?**
A: Move SSE fan-out to Redis Pub/Sub so events reach subscribers on any node, keep the Redis Stream consumer group for distributed dispatch, and rely on PostgreSQL conditional updates + `SKIP LOCKED` for correctness. Neon's pooled endpoint and Hikari pool sizing (default 10) keep DB connections bounded.

**Q: What are the known limitations?**
A: Free PaaS tiers sleep when idle (first request wakes the JVM); SSE state is currently in-process per instance; the webhook simulates a payment provider rather than integrating a real PSP; rate limiting is best-effort. These are documented trade-offs, not hidden gaps.

## Verification evidence

### Local verification

Executed locally against PostgreSQL 16 + Redis 8 with the same Neon/Upstash-compatible configuration surface:

| Check | Result |
| --- | --- |
| `mvn test` | 31/31 passed |
| `frontend npm test` | 12/12 passed (3 test files) |
| `frontend npm run build` | `tsc --noEmit` + Vite production build passed |
| `scripts/verify-security.mjs` (auth, roles, ownership, HMAC, CORS, rate limit) | 15/15 passed |
| `scripts/verify-concurrency.mjs` (no double assignment, capacity limits) | 9/9 passed |
| `scripts/verify-live-ui.mjs` (real Edge browser, 3 roles, SSE, live map) | 32/32 passed; 10 screenshots in `docs/screenshots` |
| `scripts/verify-signed-webhook-flow.mjs` with `ISOLATED_WEBHOOK_ONLY=1` | 20/20 passed (full flow: 28/28) |

### Production verification

Executed against the deployed service at `https://tomato-live-ebwe.onrender.com` (Neon PostgreSQL + Upstash Redis):

| Check | Result |
| --- | --- |
| `GET /api/health`, `GET /`, `GET /docs`, `GET /v3/api-docs` | `db=UP`, `redis=UP`, `status=UP`; UI `200`, Swagger UI `200`, 32 paths including 3 `Admin`-tagged endpoints |
| Anonymous `GET /api/admin/overview` | `401` |
| `scripts/verify-signed-webhook-flow.mjs` with `ISOLATED_WEBHOOK_ONLY=1` | 20/20 passed — valid signature `200 processed`, invalid/missing signature, tampered body and expired/future timestamp `401`, exact replay `200 duplicate`, consistent `PAID` state across customer/restaurant/admin views |

Production webhook verification used only a disposable eval actor pair and one disposable order; no existing customer orders were modified and no production data was deleted. Full delivery-chain and rate-limit stress checks were run locally to avoid extra production test data and rate-limit bucket consumption (see [docs/deployment.md](deployment.md)).
