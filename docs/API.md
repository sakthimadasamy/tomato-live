# API reference

Base URL: `https://tomato-live-ebwe.onrender.com` (production), `http://localhost:8080` (local jar), or `http://localhost:5173` through the Vite dev proxy.
JSON fields are `snake_case` (`spring.jackson.property-naming-strategy: SNAKE_CASE`). Errors use the Spring Boot shape `{ "status": 4xx, "error": "...", "message": "...", "path": "..." }`.
Interactive OpenAPI/Swagger UI: **`/docs`**; machine-readable spec: **`/v3/api-docs`** (also saved as `docs/openapi.json`).

## Authentication

- `POST /api/auth/login` — `{ "email", "password" }` → `{ "token", "id", "name", "email", "role", ... }`
- `POST /api/auth/register` — `{ "name", "email", "password" (8+ chars), "role": "CUSTOMER"|"RESTAURANT"|"RIDER", "restaurant_name"?, "cuisine"?, "address"?, "capacity"? }`
- `GET /api/auth/me` — profile of the current JWT subject
- `POST /api/eval/actors` (only when `EVAL_ACTORS_ENABLED=true`) — `{ "riders", "restaurants", "customers", "near": { "lat", "lng" }, "rider_capacity" }` → arrays of `{ id, token }` (and `capacity` for riders)

Pass tokens as `Authorization: Bearer <jwt>`. For `EventSource` streams, append `?token=<jwt>` (see `JwtQueryParamFilter`). Roles are `CUSTOMER`, `RESTAURANT`, `RIDER`, `ADMIN`. Order detail/tracking/SSE/support order context enforce ownership (`Api.canView`).

## Evaluation endpoints

### `POST /api/orders` — create order (CUSTOMER)

```json
{
  "restaurant_id": "demo_restaurant_1",
  "items": [{ "menu_item_id": "demo_item_1", "quantity": 2 }],
  "delivery_address": "12, Church Street, Bengaluru",
  "notes": "Ring the bell"
}
```

Legacy shorthand `{ "restaurant_id": "...", "total": 145.50 }` is also accepted. Itemized carts are priced server-side; a supplied `total` must match the computed sum (`422` otherwise). Optional `Idempotency-Key` header makes retries return the original order (`409` if the key is reused with a different body).

Response `201` (or `200` for an idempotent replay) includes at least `id`, `status` (`PLACED`), `total`.

### `POST /api/orders/{id}/status` — state transition

`{ "status": "ACCEPTED"|"READY"|"PICKED_UP"|"DELIVERED"|"CANCELLED", "note"?: "..." }`

| Transition | Role | Extra rule |
| --- | --- | --- |
| `PLACED → ACCEPTED` | RESTAURANT | `payment_status == PAID` |
| `ACCEPTED → READY` | RESTAURANT | publishes dispatch event after commit |
| `READY → PICKED_UP` | RIDER | order must have an assigned rider |
| `PICKED_UP → DELIVERED` | RIDER | decrements rider `active` |
| `PLACED/ACCEPTED → CANCELLED` | CUSTOMER (only from `PLACED`), RESTAURANT, ADMIN | — |

Illegal transitions return `409`; unauthorized roles return `403`.

### `POST /api/riders/{id}/location` — heartbeat (that RIDER)

`{ "lat": 12.9716, "lng": 77.5946 }` → `{ "status": "ONLINE", "active_order_id": "order_..." | null, "lat", "lng" }`. Updates `geo:riders`, refreshes `seen:<id>` (60 s TTL), updates `rider_lat`/`rider_lng` on active orders, and publishes SSE snapshots.

### `POST /api/riders/{id}/offers/{offerId}/accept` — atomic accept (that RIDER)

Single transaction checks offer validity/expiry (30 s), order still `READY` and unassigned, and rider `active < capacity`; other pending offers for the order are declined. Returns `{ "offer_id", "order_id", "status": "ACCEPTED" }`, or `409` on conflict.

### `GET /api/orders/{id}` and `GET /api/orders/{id}/track` (alias `/tracking`)

Full tracking snapshot: `id`, `status`, `payment_status`, `total`, `customer_id`, `restaurant_id`, `restaurant_name`, `rider_id`, `rider_name`, `delivery_address`, `delivery_lat`, `delivery_lng`, `rider_lat`, `rider_lng`, `eta_minutes`, `remaining_km`, `delayed`, `delay_reason`, `delay_reason_label`, `items[]`, `route[]` (`label`, `lat`, `lng`), `timeline[]`, `at`.

`delay_reason` values: `KITCHEN_PREP`, `AWAITING_RIDER`, `RIDER_DELAYED`, `TRAFFIC`, `WEATHER`, `HIGH_DEMAND`, `ADDRESS_ISSUE`, `PAYMENT_PENDING`, `NONE`.

### `GET /api/riders/{id}/offers` (that RIDER)

`{ "offers": [{ "offer_id", "order_id", "expires_at", "seconds_left", "status", "total", "delivery_address", "restaurant_name", "restaurant_address", "items": [...] }] }`

### `POST /api/payments/webhook` — signed webhook (public, HMAC verified)

Header: `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "t." + raw body>` using `WEBHOOK_SECRET` (`whsec_aiopen_r2_test` by default). Timestamp tolerance is 300 s; invalid/missing signatures return `401` and are rate-limited.

```json
{
  "id": "evt_unique_id",
  "type": "payment.succeeded",
  "data": { "order_id": "order_1", "amount": 145.50 }
}
```

Returns `{ "status": "processed" }`, `{ "status": "duplicate" }` for a repeated `id`, or `{ "status": "ignored" }` for other types. Amount must equal `orders.total` (`422` otherwise); failures roll back event deduplication so a corrected retry can succeed.

To verify a deployed webhook safely, run `scripts/verify-signed-webhook-flow.mjs` with `BASE_URL` and `ISOLATED_WEBHOOK_ONLY=1`. It signs with the exact `HMAC-SHA256(secret, "t." + rawBody)` algorithm over the preserved raw bytes, creates only a disposable eval actor pair and a disposable order, checks missing/invalid signatures, tampered body, expired/future timestamps, event replay idempotency, and `payment_status` consistency across role views, then exits before any kitchen/rider workflow.

Local demo shortcut (disabled when `DEMO_SEED_ENABLED=false`): `POST /api/orders/{id}/pay` (customer or admin) simulates the webhook for the browser checkout.

### `POST /api/support/ask` (alias `/chat`) — AI/live support assistant

`{ "message": "Where is my order?", "order_id": "order_1" }` (`orderId` also accepted). Returns `{ "reply"/"answer", "intent", "delay_reason", "suggestions", "ticket_id"? }`. Answers use live order data; with `AI_API_KEY` set, the assistant calls `get_order_status`, `get_delay_reason`, `get_menu` tools against auth-checked data and falls back to the deterministic assistant on failure.

## Additional endpoints

| Method & path | Role / auth | Purpose |
| --- | --- | --- |
| `GET /api/health` | public | `{ "status", "db", "redis" }` (`UP`/`DOWN`; `503` if either is down) |
| `GET /api/catalog/restaurants?lat=&lng=&q=` | public | Restaurants with menus, distance, prep estimate |
| `GET /api/catalog/restaurants/{id}` | public | Single restaurant + menu |
| `GET /api/catalog/menu` | RESTAURANT | Own menu items |
| `POST /api/catalog/menu` | RESTAURANT | Add item (`name`, `price`, `category`, `description`) |
| `PATCH /api/catalog/menu/{itemId}` | RESTAURANT | `{ "available": true\|false }` |
| `GET /api/orders?status=` | role-scoped | Customer/restaurant/rider own orders; admin all |
| `GET /api/orders/{id}/items` | `canView` | Order line items |
| `GET /api/riders/{id}/status` | that RIDER | `online`, `capacity`, `active`, `deliveries`, `earnings` |
| `GET /api/support/tickets`, `POST /api/support/tickets` | role-scoped | List / create escalation tickets |
| `GET /api/support/tickets/{id}`, `POST /api/support/tickets/{id}/messages` | owner / admin | Ticket detail / reply |
| `PATCH /api/support/tickets/{id}` | ADMIN | `{ "status": "OPEN"\|"ANSWERED"\|"RESOLVED"\|"CLOSED" }` |

## Admin / Operations endpoints

The entire `/api/admin/**` namespace is guarded by `.requestMatchers("/api/admin/**").hasRole("ADMIN")` in `SecurityConfig` **and** an explicit `ADMIN` check in `AdminController`. Unauthenticated calls return `401`; any `CUSTOMER`, `RESTAURANT` or `RIDER` token returns `403`. These read-only endpoints are tagged `Admin` and documented automatically by Springdoc at `/v3/api-docs`. They never select `password_hash`, JWT secrets or database credentials.

| Method & path | Response | Purpose |
| --- | --- | --- |
| `GET /api/admin/overview` | `{ orders: { total, by_status }, deliveries: { active, unassigned, delivered, cancelled }, payments: { paid_orders, paid_volume, pending_orders }, users: { by_role, riders_online, riders_active, rider_capacity }, tickets: { by_status, open }, generated_at }` | Aggregate KPIs for the Operations dashboard |
| `GET /api/admin/users?role=&q=` | `{ users: [...] }` (max 200) | Directory of customers, restaurants, riders and admins; `role` validates against the four roles, `q` searches name/email/id/restaurant name; rider rows include `online` (60 s Redis heartbeat), `active`/`capacity`, delivered `deliveries` and `earnings` |
| `GET /api/admin/deliveries` | `[ { id, status, payment_status, customer_id, customer_name, restaurant_id, restaurant_name, rider_id, rider_name, total, eta_minutes, remaining_km, delayed, delay_reason, delay_reason_label, rider_lat, rider_lng, delivery_address, created_at, updated_at }, ... ]` (max 100) | Active `READY`/`PICKED_UP` deliveries with live ETA and delay diagnosis |

Admin also uses the shared endpoints without contract changes: `GET /api/orders` (all orders), `GET /api/orders/{id}`, `/items`, `/track`, `/tracking`, `/stream` (`Api.canView`), `POST /api/orders/{id}/status` (`CANCELLED` only), `GET/POST/PATCH /api/catalog/menu*`, `GET /api/support/tickets*`, and `GET /api/events/stream` (`orders_changed`).

## Server-sent events

| Endpoint | Events | Scope |
| --- | --- | --- |
| `GET /api/orders/{id}/stream?token=` | `snapshot` | `canView` order authorization |
| `GET /api/events/stream?token=` | `orders_changed` | Authenticated, role-scoped dashboard refresh |
| `GET /api/riders/{id}/stream?token=` | `ready`, `offers_changed` | That rider only |

Event payloads are JSON. `snapshot` is the full tracking snapshot; `orders_changed` carries `order_id`, `status`, `payment_status`, `eta_minutes`, `rider_id`, `restaurant_id`, `at`. The hub emits SSE comment heartbeats every 15 s, and `TrackingService` re-publishes active order snapshots every 10 s when the ETA changes.
