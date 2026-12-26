# Architecture

Tomato Live is a Spring Boot 3 + React/Vite application backed by **Neon PostgreSQL** and **Upstash Redis**, with no Docker or local database service required. Persistence uses Spring JDBC (`JdbcTemplate`) and Flyway migrations; there is no JPA/Hibernate layer.

Production origin: `https://tomato-live-ebwe.onrender.com` (React UI on `/`, Swagger UI on `/docs`, OpenAPI JSON on `/v3/api-docs`).

## System overview

```mermaid
flowchart LR
  subgraph Browser["React + Vite dashboards"]
    C[Customer]
    K[Kitchen]
    R[Rider]
    A[Operations]
  end

  subgraph App["Spring Boot 3 (single JVM, port 8080)"]
    API["REST controllers<br/>auth · admin · catalog · orders · payments · dispatch · riders · support"]
    SSE["EventHub<br/>SSE channels: order:* · rider:* · role:*"]
    DISP["DispatchService<br/>Redis Streams consumer + 1s DB sweep"]
    TRACK["TrackingService<br/>ETA · delay reasons · snapshots"]
    AI["SupportService<br/>deterministic assistant / optional LLM tool calls"]
  end

  subgraph Neon["Neon PostgreSQL (JDBC + TLS)"]
    DB[("orders · order_items · users · restaurants · menu_items<br/>rider_offers · tracking_events · webhook_events<br/>idempotency_records · support_tickets")]
  end

  subgraph Upstash["Upstash Redis (RESP over TLS)"]
    GEO["GEO: geo:riders · geo:restaurants"]
    STREAM["Streams: dispatch / workers"]
    KEYS["TTL keys: seen:&lt;rider&gt; (60s)<br/>rate-limit counters"]
  end

  PSP["Payment provider<br/>HMAC-SHA256 webhook"] --> API
  LLM["Optional OpenAI-compatible<br/>/chat/completions"] <--> AI

  C & K & R & A <-->|"JWT + JSON"| API
  C & K & R & A <-->|"EventSource ?token=jwt"| SSE
  API <--> DB
  DISP <--> DB
  DISP <--> STREAM
  DISP <--> GEO
  API <--> GEO
  API <--> KEYS
  TRACK --> SSE
  TRACK <--> DB
  AI <--> DB
```

## Live order workflow

```mermaid
sequenceDiagram
  autonumber
  participant Cust as Customer UI
  participant API as Spring Boot API
  participant PSP as Signed webhook
  participant Kitchen as Kitchen UI
  participant Dispatch as DispatchService
  participant Rider as Rider UI
  participant SSE as EventHub (SSE)

  Cust->>API: POST /api/orders (Idempotency-Key, cart items)
  API-->>Cust: 201 {id, status: PLACED, total}
  PSP->>API: POST /api/payments/webhook (t=…,v1=HMAC-SHA256)
  API-->>SSE: orders_changed + order snapshot (payment PAID)
  Kitchen->>API: POST /api/orders/{id}/status {status: ACCEPTED}
  Kitchen->>API: POST /api/orders/{id}/status {status: READY}
  API->>Dispatch: afterCommit XADD dispatch {order}
  Dispatch->>Dispatch: GEO radius 10 km + capacity check
  Dispatch-->>DB: INSERT rider_offers (30 s TTL)
  Dispatch-->>SSE: offers_changed
  Rider->>API: POST /api/riders/{id}/offers/{offerId}/accept
  Note over API: one transaction: offer valid,<br/>order READY & unassigned, rider under capacity
  API-->>SSE: orders_changed (rider_assigned)
  loop every 5 s while online
    Rider->>API: POST /api/riders/{id}/location
    API-->>SSE: snapshot (new rider lat/lng, ETA, route)
  end
  Rider->>API: POST /api/orders/{id}/status {status: PICKED_UP}
  Rider->>API: POST /api/orders/{id}/status {status: DELIVERED}
  API-->>SSE: orders_changed + final snapshot
  Cust-->>SSE: live ETA, route map, timeline, status stepper
```

## Order state machine

```mermaid
stateDiagram-v2
  [*] --> PLACED
  PLACED --> ACCEPTED: RESTAURANT (requires payment PAID)
  PLACED --> CANCELLED: CUSTOMER / RESTAURANT / ADMIN
  ACCEPTED --> READY: RESTAURANT (publishes dispatch event)
  ACCEPTED --> CANCELLED: RESTAURANT / ADMIN
  READY --> PICKED_UP: RIDER (requires assigned rider)
  PICKED_UP --> DELIVERED: RIDER (decrements rider active count)
```

## Durability and recovery

- **Payment webhook**: raw-body `HMAC-SHA256` of `"t." + raw` with 300 s timestamp tolerance, constant-time comparison, `webhook_events` primary-key deduplication; any failure rolls back the event insert so a corrected retry succeeds.
- **Idempotent order creation**: `Idempotency-Key` scoped to customer with a canonical request hash; reusing a key with a different body returns `409`.
- **Dispatch**: `afterCommit` `XADD` wakes the local consumer immediately (cross-instance poll throttled to `DISPATCH_STREAM_POLL_MS`, default 5 s). A 1 s database sweep expires stale offers and retries unassigned `READY` orders — an outbox-equivalent recovery path if Redis is unavailable or a stream event is lost.
- **Atomic offer acceptance**: single PostgreSQL transaction with conditional updates on `rider_offers`, `orders` (`status='READY' AND rider_id IS NULL`), and `users` (`active < capacity`), plus `FOR UPDATE SKIP LOCKED` in the sweep; concurrent double-accept yields one `200` and one `409`.
- **Heartbeat / offline TTL**: `POST /api/riders/{id}/location` sets `seen:<id>` with a 60 s TTL and updates `geo:riders`; expiry makes the rider offline and ineligible for dispatch.

## Admin / Operations

The `com.tomato.admin` package provides read-only operational aggregation without changing any shared endpoint contract:

- `AdminService` computes aggregate KPIs, a searchable user directory, and live active-delivery details from PostgreSQL (`orders`, `users`, `restaurants`, `support_tickets`) plus the Redis `seen:<riderId>` 60 s heartbeat for rider online status. It never selects `password_hash`, JWT secrets, or database credentials.
- `AdminController` exposes three Springdoc-documented endpoints under the `Admin` tag (`@Tag`, `@Operation`):
  - `GET /api/admin/overview` — order/delivery/payment/user/ticket counts, rider online & active counts, and rider capacity.
  - `GET /api/admin/users?role=&q=` — directory of customers, restaurants, riders and admins; rider rows include `online`, `active`/`capacity`, delivered `deliveries` and `earnings`.
  - `GET /api/admin/deliveries` — active `READY`/`PICKED_UP` deliveries with live ETA, route position and delay diagnosis.
- **Authorization:** the entire `/api/admin/**` namespace requires `ROLE_ADMIN` via `.requestMatchers("/api/admin/**").hasRole("ADMIN")` in `SecurityConfig`, with a defense-in-depth `requireAdmin(jwt)` check in `AdminController`. Unauthenticated requests return `401`; `CUSTOMER`, `RESTAURANT` and `RIDER` tokens return `403`.
- The React `AdminPage.tsx` dashboard combines these endpoints with the existing shared endpoints (all orders, `CANCELLED` transitions, menu management, ticket threads/status updates, SSE refresh) into tabbed Orders / Active deliveries / People / Support views.

## Real-time channels

| Channel | Endpoint | Event names | Auth |
| --- | --- | --- | --- |
| Order | `GET /api/orders/{id}/stream` | `snapshot` | Order owner (customer, restaurant, assigned rider, admin) |
| Role feed | `GET /api/events/stream` | `orders_changed` | Any authenticated user, role-scoped payloads |
| Rider offers | `GET /api/riders/{id}/stream` | `ready`, `offers_changed` | Only that rider |

Browser `EventSource` cannot send an `Authorization` header, so stream endpoints accept `?token=<jwt>` via `JwtQueryParamFilter`. SSE heartbeats are sent every 15 s; active order ETAs are recomputed every 10 s and published when changed.
