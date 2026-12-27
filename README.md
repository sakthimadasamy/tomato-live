# Tomato Live — full-stack food delivery web app

A real-time delivery platform: React dashboards for **customers**, **kitchens**, **riders**, and **operations**, backed by Spring Boot 3, **Neon PostgreSQL**, and **Upstash Redis** with live SSE tracking, ETA + delay-reason classification, cart & menu items, JWT authentication, an AI support assistant with tool calling, and a load simulator.

No Docker, local PostgreSQL, or local Redis is required. The backend connects to managed Neon PostgreSQL over JDBC (schema managed by Flyway) and to Upstash Redis over TLS. Docker files are kept in the repository only as an optional alternative.

**Live deployment:** [https://tomato-live-ebwe.onrender.com](https://tomato-live-ebwe.onrender.com) (UI on `/`, Swagger UI on `/docs`)

**Documentation:** [Architecture & diagrams](docs/architecture.md) · [API reference](docs/API.md) · [Neon + Upstash deployment runbook](docs/deployment.md) · [Demo & interview notes](docs/presentation.md) · [Screenshots](docs/screenshots)

## Prerequisites

- **Java 21+** and **Maven 3.9+** (the project compiles with `--release 21`)
- **Node.js 20+** and npm (for the React UI and simulator)
- A free **[Neon](https://neon.tech)** PostgreSQL database
- A free **[Upstash](https://upstash.com)** Redis database (TLS enabled)

## 1. Create the cloud services

### Neon PostgreSQL

1. Create a project and database in the Neon console.
2. Copy the **Connection string** for the **pooled** endpoint (host looks like `ep-xxxx-pooler.<region>.aws.neon.tech`). It is shown as:
   ```
   postgresql://USER:PASSWORD@HOST/DBNAME?sslmode=require
   ```
3. Convert it to a JDBC URL for `DATABASE_URL` and put the user/password in separate variables:
   ```
   DATABASE_URL=jdbc:postgresql://HOST/DBNAME?sslmode=require
   DB_USERNAME=USER
   DB_PASSWORD=PASSWORD
   ```
   (Neon sometimes includes `&channel_binding=require`; keep any query parameters on the URL.)
4. Flyway creates all tables automatically on first start (`V1__init.sql`, `V2__webapp.sql`).

### Upstash Redis

1. Create a Redis database in the Upstash console.
2. Open **Connect → Redis clients** and copy:
   - the endpoint host, e.g. `your-db.upstash.io` → `REDIS_HOST`
   - port `6379` → `REDIS_PORT`
   - the password/token → `REDIS_PASSWORD`
3. Set `REDIS_SSL=true` (required by Upstash). `REDIS_USERNAME` is optional and defaults to Upstash's default user.

## 2. Configure the environment

```bash
cp .env.example .env
# edit .env and fill in Neon + Upstash values, then set JWT_SECRET (32+ chars)
```

- `.env` lives next to `pom.xml` and is git-ignored. `application.yml` imports it automatically via `spring.config.import=optional:file:./.env[.properties]`.
- Real OS environment variables always take precedence over `.env`.
- `DATABASE_URL` is required. `DB_USERNAME`/`DB_PASSWORD` are preferred; the older `DATABASE_USERNAME`/`DATABASE_PASSWORD` names are still supported.
- `WEBHOOK_SECRET` defaults to the evaluation secret `whsec_aiopen_r2_test`; override it for any real deployment.
- `CORS_ALLOWED_ORIGINS` defaults to the Vite dev origins (`http://localhost:5173,http://127.0.0.1:5173`). For a separately hosted frontend add your production origin(s), comma-separated.
- Optional rate limiting on login/register/webhook/support/eval endpoints: `RATE_LIMIT_ENABLED` (default `true`), `RATE_LIMIT_WINDOW_SECONDS` (`60`), `RATE_LIMIT_MAX_REQUESTS` (`120`), `RATE_LIMIT_TRUST_PROXY` (`false`; enable only behind a proxy that overwrites `X-Forwarded-For`).
- `DEMO_SEED_ENABLED=true` seeds demo UI accounts; set it to `false` for a strict production deployment so only the signed webhook can settle payments.
- No credentials are hardcoded in the repository.

## 3. Run locally (no Docker)

**Backend** (terminal 1):

```bash
# from the project root (same folder as pom.xml)
mvn spring-boot:run
```

Starts on **http://localhost:8080**. Check connectivity with `GET http://localhost:8080/api/health` — it reports `db` and `redis` as `UP`/`DOWN` independently.

**Frontend** (terminal 2):

```bash
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173**. Vite proxies `/api`, `/docs`, `/swagger-ui`, and `/v3/api-docs` to the backend on port 8080. Direct browser calls to the backend are also allowed by CORS for the configured origins.

**Single-port option:** build the UI into the backend's static resources and open http://localhost:8080 (React, API, and Swagger UI all on one origin):

```bash
cd frontend && npm run build && cd ..
# PowerShell:
Remove-Item src/main/resources/static/* -Recurse -Force
Copy-Item frontend/dist/* src/main/resources/static/ -Recurse
mvn package
java -jar target/tomato-live-0.1.0.jar
```

### Optional local profile

`SPRING_PROFILES_ACTIVE=local` (see `src/main/resources/application-local.yml`) turns on `com.tomato` DEBUG logging and also allows Vite preview origins (`4173`). The default profile is sufficient for normal development.

### Demo accounts (password `demo1234`)

| Role | Name | Email | What you can do |
| --- | --- | --- | --- |
| Customer | Maya Chen | `maya@tomato.demo` | Browse menus, build a cart, pay, watch live ETA & route |
| Restaurant | Red Tomato Kitchen | `kitchen@tomato.demo` | Manage only this restaurant's own orders and menu (accept paid tickets, mark ready, toggle availability) |
| Restaurant | Biryani & Co. | `biryani@tomato.demo` | Manage only this restaurant's own orders and menu |
| Restaurant | Green Bowl | `green@tomato.demo` | Manage only this restaurant's own orders and menu |
| Rider | Arjun Kumar | `rider@tomato.demo` | Go online, send a 5 s location heartbeat, receive 30 s offers, pick up & deliver |
| Admin | Ops Lead | `admin@tomato.demo` | Live operations board: all orders & cancellations, active deliveries, people directory, rider availability & delivery stats, support tickets, test actors |

Restaurant demo accounts are independent: each signs in as its own restaurant user and can see/accept/update only orders belonging to that restaurant. Backend ownership checks enforce this (cross-restaurant access is forbidden).

Demo seeding only creates fixed-ID accounts and indexes demo restaurants in Redis GEO; demo riders stay offline until they ping a location, so eval actor dispatch tests are unaffected. Set `DEMO_SEED_ENABLED=false` to disable demo data and the local `/api/orders/{id}/pay` shortcut.

## Evaluation endpoints

All endpoints are implemented with Spring JDBC (`JdbcTemplate`) + Flyway — no duplicate JPA layer. OpenAPI is served at **`/docs`** (JSON at `/v3/api-docs`).

| Method & path | Purpose |
| --- | --- |
| `POST /api/orders` | Create an order. Accepts legacy `{restaurant_id,total}` or itemized cart; honours `Idempotency-Key`. Response includes `id`, `status`, `total`. |
| `POST /api/orders/{id}/status` | State-machine transition (`ACCEPTED`, `READY`, `PICKED_UP`, `DELIVERED`, `CANCELLED`) with role checks. |
| `POST /api/riders/{id}/location` | Rider heartbeat; `seen:<id>` expires after 60 s (offline). |
| `POST /api/riders/{id}/offers/{offerId}/accept` | Atomic acceptance in one transaction (`FOR UPDATE SKIP LOCKED`, capacity + double-assignment guards). |
| `GET /api/orders/{id}` | Full order snapshot. |
| `GET /api/orders/{id}/track` | Live tracking snapshot (alias: `/tracking`): ETA, route, remaining km, timeline, `delayed`, `delay_reason`, `delay_reason_label`. |
| `POST /api/eval/actors` | Create eval actors/tokens when `EVAL_ACTORS_ENABLED=true`. |
| `GET /api/riders/{id}/offers` | Pending offers with `seconds_left` and items. |
| `POST /api/payments/webhook` | Raw-body HMAC-SHA256 verification: `X-Signature: t=<unix seconds>,v1=<hex hmac of "t.raw">`, 300 s tolerance, event-ID deduplication. |
| `POST /api/support/ask` | Support assistant (alias: `/chat`). Answers from live order data; returns `reply`/`answer`, `intent`, `delay_reason`, `suggestions`, optional ticket. |

## Features

### Auth & roles
- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me` — BCrypt hashes, HS256 JWTs with `role` and `name` claims.
- Roles: `CUSTOMER`, `RESTAURANT`, `RIDER`, `ADMIN`. Eval actor tokens work on every endpoint.

### Catalog, cart & order items
- `GET /api/catalog/restaurants?lat=&lng=&q=` — restaurants with menus, ratings, distance and prep/travel estimate.
- `GET /api/catalog/menu`, `POST /api/catalog/menu`, `PATCH /api/catalog/menu/{id}` — kitchen menu management.
- `POST /api/orders` prices itemized carts server-side from menu data and checks that a supplied `total` matches.

### Payments
- `POST /api/payments/webhook` uses `WebhookSigner` (constant-time HMAC comparison, timestamp tolerance, rollback on error, idempotent event table).
- For local demos, `POST /api/orders/{id}/pay` (enabled with `DEMO_SEED_ENABLED=true`) simulates the webhook so the UI can complete an order without a PSP.

### Dispatch (durable + atomic)
- Accepting an offer runs in **one PostgreSQL transaction** with conditional updates: offer still valid & unexpired, order still `READY` and unassigned, rider still under capacity. Pending offers count toward capacity.
- Redis GEO indexes online riders within 10 km; offers expire after 30 s; a 60 s heartbeat makes riders go offline.
- Dispatch events go through a Redis Streams consumer group (`dispatch` / `workers`). `afterCommit` publishing plus a DB-backed 1 s sweep (expire stale offers, retry unassigned `READY` orders) is the durable outbox-equivalent recovery path if an event is lost.
- Upstash-friendly polling: a local `XADD` wakes the consumer immediately; idle cross-instance polling is throttled by `DISPATCH_STREAM_POLL_MS` (default 5000 ms) to limit command usage.

### Live tracking, ETA & delay reasons
- `GET /api/orders/{id}/track` and `/tracking` — JSON snapshot with items, route points, distance remaining, ETA minutes and timeline.
- `DelayReason` classifies delays from live state and operator notes: `KITCHEN_PREP`, `AWAITING_RIDER`, `RIDER_DELAYED`, `TRAFFIC`, `WEATHER`, `HIGH_DEMAND`, `ADDRESS_ISSUE`, `PAYMENT_PENDING`, `NONE`.
- `GET /api/orders/{id}/stream?token=<jwt>` — SSE `snapshot` events on status changes, rider pings and ETA ticks.
- `GET /api/events/stream?token=<jwt>` — role-scoped `orders_changed` feed for dashboards.
- `GET /api/riders/{id}/stream?token=<jwt>` — `offers_changed` events for instant offer popups.
- ETA uses Haversine distance and a 22 km/h courier speed plus kitchen prep time (`EtaCalculator`).

### AI support
- `POST /api/support/ask` (or `/chat`) classifies intent (status, ETA, payment, refund/cancel, menu, rider, human) and answers from **live order data** — no API key required.
- With `AI_API_KEY` set (and optionally `AI_BASE_URL`, `AI_MODEL` for any OpenAI-compatible `/chat/completions` endpoint), the assistant uses **tool calling** (`get_order_status`, `get_delay_reason`, `get_menu`) against the same authorization-checked live order data. Any LLM failure falls back to the deterministic local assistant.
- `GET/POST /api/support/tickets`, `GET/POST /api/support/tickets/{id}/messages`, `PATCH /api/support/tickets/{id}` — human escalation and admin replies.

### Admin / Operations dashboard
- `frontend/src/pages/AdminPage.tsx` gives ADMIN users tabbed views for **Orders** (all orders, status filter, cancel `PLACED`/`ACCEPTED`), **Active deliveries** (live ETA, unassigned flag, delay reasons), **People** (customers, restaurants, riders with online/offline heartbeat, capacity load, deliveries and earnings, searchable by role/name), and **Support** (ticket thread, reply, resolve), plus KPIs and live SSE refresh.
- Dedicated read-only API: `GET /api/admin/overview`, `GET /api/admin/users?role=&q=`, `GET /api/admin/deliveries` — guarded by `.requestMatchers("/api/admin/**").hasRole("ADMIN")` in `SecurityConfig` and an explicit `ADMIN` check in `AdminController`; no password hashes or credentials are selected. Springdoc documents them under the `Admin` tag automatically. See [docs/API.md](docs/API.md).

## Simulator

```bash
# One full customer -> payment webhook -> kitchen -> rider -> delivery journey with SSE
node simulator/simulator.mjs

# Concurrency / no-double-assignment test (requires EVAL_ACTORS_ENABLED=true)
node simulator/simulator.mjs --load --orders 30 --riders 6
```

The simulator reads `BASE_URL`, `WEBHOOK_SECRET`, and `DEMO_PASSWORD` from the environment or `.env`.

## Tests

```bash
mvn test                      # backend unit tests (ETA, delay reasons, webhook HMAC, state machine, support, admin auth + service, security)
cd frontend && npm test       # frontend API client, AdminPage component and helper tests
cd frontend && npm run build  # TypeScript check + production bundle
```

Live verification against a running backend (requires a reachable DB/Redis):

```bash
# Real-browser full workflow: 3 role dashboards, SSE, live map changes, delivery
# (needs the Vite dev server on http://localhost:5173 and DEMO_SEED_ENABLED=true)
BASE_URL=http://localhost:5173 node scripts/verify-live-ui.mjs

# Full order chain using the signed payment webhook (EVAL_ACTORS_ENABLED=true, WEBHOOK_SECRET)
BASE_URL=http://localhost:8080 WEBHOOK_SECRET=whsec_aiopen_r2_test node scripts/verify-signed-webhook-flow.mjs

# Production-safe isolated webhook check: creates only a disposable customer/restaurant
# actor pair + one disposable order, verifies signature/timestamp/idempotency/DB consistency,
# and stops before kitchen/rider steps. Never touches existing orders or deletes data.
BASE_URL=https://tomato-live-ebwe.onrender.com WEBHOOK_SECRET=<deployed WEBHOOK_SECRET> \
  ISOLATED_WEBHOOK_ONLY=1 node scripts/verify-signed-webhook-flow.mjs

node scripts/verify-concurrency.mjs  # no double assignment, capacity limits, wrong-rider accept blocked
node scripts/verify-security.mjs     # auth/role/ownership boundaries, HMAC, CORS, rate limit
```

Scripts accept `BASE_URL` (default `http://localhost:8080`, except `verify-live-ui.mjs` which defaults to `http://localhost:5173`). `verify-live-ui.mjs` writes screenshots to `docs/screenshots` (`OUT_DIR` overrides it) and drives Microsoft Edge via CDP (`EDGE_PATH`, `CDP_PORT`, `HEADLESS=0` to watch). Set `RATE_LIMIT_MAX_REQUESTS` when running `verify-security.mjs` if you changed that backend setting.

## Deploy (Render + Neon + Upstash)

`render.yaml` is a Render Blueprint with `runtime: docker` and `healthCheckPath: /api/health`. Render builds `Dockerfile` **remotely** (no local Docker install needed): a multi-stage build compiles the React frontend with Node 22, packages Spring Boot on Java 21 + Maven, and runs only the executable jar on a Java 21 JRE image bound to Render's `PORT`. `.dockerignore` keeps `.env`, keys, and local build output out of the image.

Connect `sakthimadasamy/tomato-live` in Render (**New → Blueprint**), then fill the dashboard-managed secret environment variables (`DATABASE_URL`, `DB_USERNAME`, `DB_PASSWORD`, `REDIS_HOST`, `REDIS_PASSWORD`, `JWT_SECRET`, `WEBHOOK_SECRET`, `CORS_ALLOWED_ORIGINS`). See [docs/deployment.md](docs/deployment.md) for exact dashboard steps, Neon JDBC conversion, Upstash TCP/TLS requirements and production CORS settings. No separate frontend deploy is needed because the Docker build embeds the React bundle in the Spring Boot jar.

## Optional: local Docker

`docker-compose.yml` is included for local Docker setups; it is not needed for the Render deployment above.

## Project layout

```
src/main/java/com/tomato/
  admin/       ADMIN-only operations overview, directory and active deliveries
  auth/        registration, login, JWT issuing
  catalog/     restaurants, menus, availability
  order/       orders, items, idempotency, state machine
  payment/     signed webhook verification + local demo payment
  dispatch/    Redis GEO + Streams + transactional offer acceptance + recovery sweep
  rider/       location pings, offers, shift stats
  tracking/    ETA math, delay-reason classifier, SSE event hub, tracking snapshots
  support/     AI/rule-based assistant with tool calling and tickets
  config/      security + CORS, demo seeder, SPA routing, health
src/main/resources/application.yml         Neon JDBC/Hikari + Upstash Redis TLS config
src/main/resources/application-local.yml   optional local dev profile
src/main/resources/db/migration/           V1 (core) + V2 (webapp, additive)
frontend/      React + TypeScript + Vite app
simulator/     end-to-end and load generator
scripts/       repeatable live-UI, signed-webhook, concurrency and security checks
docs/          architecture, API reference, deployment runbook, screenshots, OpenAPI JSON
```
