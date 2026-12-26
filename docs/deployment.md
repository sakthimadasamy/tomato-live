# Deployment configuration — Neon PostgreSQL + Upstash Redis

This runbook documents running Tomato Live against managed **Neon PostgreSQL** and **Upstash Redis** with no local Docker, PostgreSQL, or Redis installation. Render builds the production Docker image remotely from `Dockerfile`; all values come from dashboard-managed environment variables (or an optional git-ignored `.env` for local runs). No credentials are committed.

> Cloud connectivity and isolated signed-webhook verification have been exercised against the deployed service at `https://tomato-live-ebwe.onrender.com` (Neon PostgreSQL + Upstash Redis). Broader test suites are run locally against PostgreSQL 16 and Redis 8 with the same code and configuration surface to avoid extra production test data and rate-limit usage.

## 1. Neon PostgreSQL

1. Create a Neon project and database.
2. Copy the **pooled** connection string (`ep-...-pooler.<region>.aws.neon.tech`), e.g.
   `postgresql://USER:PASSWORD@HOST/DBNAME?sslmode=require`
3. Set three environment variables (convert the scheme to `jdbc:postgresql` and pass user/password separately):
   ```properties
   DATABASE_URL=jdbc:postgresql://HOST/DBNAME?sslmode=require
   DB_USERNAME=USER
   DB_PASSWORD=PASSWORD
   ```
   Keep any extra Neon query parameters (such as `channel_binding=require`) on `DATABASE_URL`.
   `DATABASE_USERNAME` / `DATABASE_PASSWORD` are accepted as fallbacks for `DB_USERNAME` / `DB_PASSWORD`.
4. Flyway (`V1__init.sql`, `V2__webapp.sql`) runs on startup and creates the schema automatically. No manual SQL setup is required.
5. Hikari settings in `src/main/resources/application.yml` are sized for Neon's pooled endpoint:
   `maximum-pool-size=10` (`DB_POOL_SIZE`), `minimum-idle=1`, `connection-timeout=30s`, `max-lifetime=20m`, `keepalive-time=5m`.

## 2. Upstash Redis

Use an Upstash Redis database with **TCP/TLS support** (the Spring Boot Lettuce client speaks RESP over TLS, not the REST API).

```properties
REDIS_HOST=YOUR_UPSTASH_HOST.upstash.io
REDIS_PORT=6379
REDIS_SSL=true
REDIS_PASSWORD=YOUR_UPSTASH_TOKEN
# REDIS_USERNAME=default   # optional
```

`application.yml` maps these to `spring.data.redis.*` (`ssl.enabled=${REDIS_SSL:false}`). Redis stores rider GEO indexes, heartbeat keys (`seen:<id>`, 60 s TTL), the dispatch stream/consumer group, best-effort rate-limit counters, and SSE fan-out is in-process. The DB-backed 1 s dispatch sweep recovers offers/assignments if a Redis event is lost, so a brief Redis restart does not strand READY orders.

To keep Upstash command usage low, `DISPATCH_STREAM_POLL_MS` defaults to `5000` ms for cross-instance polling; local `XADD` wakes the consumer immediately on the same instance.

## 3. Environment variables

| Variable | Required | Default / recommended value | Purpose |
| --- | --- | --- | --- |
| `DATABASE_URL` | yes | `jdbc:postgresql://HOST/DB?sslmode=require` | Neon JDBC URL |
| `DB_USERNAME`, `DB_PASSWORD` | yes | from Neon console | DB credentials (`DATABASE_USERNAME`/`DATABASE_PASSWORD` fallback) |
| `REDIS_HOST`, `REDIS_PORT` | yes | Upstash host, `6379` | Upstash endpoint |
| `REDIS_PASSWORD` | yes | Upstash token | Redis auth |
| `REDIS_SSL` | recommended | `true` for Upstash | TLS for Lettuce |
| `JWT_SECRET` | yes | random string, 32+ chars | HS256 signing key |
| `WEBHOOK_SECRET` | yes | `whsec_aiopen_r2_test` for evaluator; override in production | HMAC payment webhook secret |
| `DEMO_SEED_ENABLED` | demo: `true`, strict prod: `false` | `true` by default (demo UI accounts + `/api/orders/{id}/pay`) | Demo accounts let the UI work immediately; set `false` so only the signed webhook can settle payments |
| `EVAL_ACTORS_ENABLED` | evaluator: `true` | `false` | Enables `POST /api/eval/actors` |
| `CORS_ALLOWED_ORIGINS` | if UI on separate origin | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated browser origins |
| `RATE_LIMIT_ENABLED` | no | `true` | Best-effort Redis limiter on login/register/webhook/support/eval |
| `RATE_LIMIT_TRUST_PROXY` | no | `false` | Set `true` only behind a trusted proxy that overwrites `X-Forwarded-For` |
| `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` | no | empty / `https://api.openai.com/v1` / `gpt-4o-mini` | Optional OpenAI-compatible tool-calling support; deterministic assistant works without it |
| `PORT` | platform-set | `8080` | Spring Boot server port |

Precedence: real OS environment variables override `.env`. Verify no secrets are committed (`.env` is git-ignored; `.env.example` contains placeholders only).

## 4. Render dashboard deployment (Docker runtime, remote build)

Render does **not** offer Java as a native runtime, so `render.yaml` declares `runtime: docker`, `dockerfilePath: ./Dockerfile` and `dockerContext: .`. Render builds the image in the cloud — **no local Docker installation is needed**. The multi-stage `Dockerfile` builds the React/Vite bundle (`node:22-alpine`), packages Spring Boot on **Java 21** (`maven:3.9-eclipse-temurin-21`), and copies only the executable jar into a `eclipse-temurin:21-jre` runtime image. `.dockerignore` excludes `.env`, `.env.*`, key files, `target/`, `node_modules/`, and local build outputs so no credentials or local artifacts enter the image.

Deploy from the Blueprint or configure a Web Service manually:

1. **Connect GitHub**: Render Dashboard → **New** → **Blueprint** → select `sakthimadasamy/tomato-live` (branch `main`), **or** **New** → **Web Service** → connect the same repository.
2. **Runtime**: **Docker** (uses `./Dockerfile` and repo root as Docker build context). Render ignores build/start commands and runs the image `ENTRYPOINT ["java","-jar","/app/tomato-live.jar"]`.
   - **Health Check Path:** `/api/health`
   - **Plan:** Free (free instances spin down after inactivity; first request after wake can take ~30 s).
   - Render injects `PORT`; `application.yml` maps `server.port: ${PORT:${SERVER_PORT:8080}}`, and the image defaults `PORT=8080`.
3. **Set environment variables** in Render → Environment (dashboard-managed only; `sync: false` in the Blueprint, never committed):
   ```properties
   DATABASE_URL=jdbc:postgresql://<neon-pooler-host>/<db>?sslmode=require
   DB_USERNAME=<neon-user>
   DB_PASSWORD=<neon-password>
   REDIS_HOST=<upstash-host>.upstash.io
   REDIS_PORT=6379
   REDIS_SSL=true
   REDIS_PASSWORD=<upstash-token>
   JWT_SECRET=<random-32+-char-string>
   WEBHOOK_SECRET=whsec_aiopen_r2_test
   EVAL_ACTORS_ENABLED=true
   DEMO_SEED_ENABLED=true
   CORS_ALLOWED_ORIGINS=https://<your-service>.onrender.com
   RATE_LIMIT_ENABLED=true
   RATE_LIMIT_TRUST_PROXY=true
   ```
   Generate a JWT secret with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Use `WEBHOOK_SECRET=whsec_aiopen_r2_test` for the evaluator's signed webhook; change it for a private production deployment. `RATE_LIMIT_TRUST_PROXY=true` is safe here because Render overwrites `X-Forwarded-For` with the real client IP.
4. **Frontend**: the Docker build compiles `frontend/` with `npm ci && npm run build` and embeds `dist/` into the Spring Boot jar, so a single Render service serves the UI, API, SSE and Swagger UI at one origin (`https://<your-service>.onrender.com/`). No separate frontend host is needed.
5. **Deploy**, then check **`https://<your-service>.onrender.com/api/health`** → `{"db":"UP","redis":"UP","status":"UP"}`, **`/docs`** and **`/v3/api-docs`**. Flyway runs migrations automatically on first boot.

## 5. Build and run locally (no Docker)

Requirements: **Java 21+**, **Maven 3.9+**, **Node.js 20+** (only to rebuild the UI).

```bash
# Optional: rebuild the React bundle into the backend's static resources (single-port deploy)
cd frontend && npm install && npm run build && cd ..
# PowerShell:
Remove-Item src/main/resources/static/* -Recurse -Force
Copy-Item frontend/dist/* src/main/resources/static/ -Recurse

# Package and start
mvn -q package -DskipTests
java -jar target/tomato-live-0.1.0.jar
```

The app listens on `PORT` (default `8080`) and serves the React UI, API, and Swagger UI (`/docs`, JSON at `/v3/api-docs`) on one origin. For local two-process development, run `mvn spring-boot:run` and `cd frontend && npm run dev` (Vite on 5173 proxies `/api`, `/docs`, `/swagger-ui`, `/v3/api-docs` to 8080).

Platforms with a Java 21 buildpack (Fly.io, Railway, Heroku-style) can run the same `mvn package` + `java -jar` commands with the environment variables above. On Render, use the Docker runtime described in §4; `docker-compose.yml` remains an optional local alternative where Docker is available.

## 6. Post-start checks

```bash
curl https://<host>/api/health        # {"db":"UP","redis":"UP","status":"UP"}
curl https://<host>/v3/api-docs       # OpenAPI JSON
curl https://<host>/                  # React dashboard
```

With `EVAL_ACTORS_ENABLED=true`, the recommended production webhook check uses `ISOLATED_WEBHOOK_ONLY=1`:

```bash
# Production-safe: creates only a disposable customer/restaurant actor pair and one
# disposable order, validates signature/timestamp/replay/DB payment consistency, then exits.
BASE_URL=https://tomato-live-ebwe.onrender.com WEBHOOK_SECRET=<deployed WEBHOOK_SECRET> \
  ISOLATED_WEBHOOK_ONLY=1 node scripts/verify-signed-webhook-flow.mjs
```

`ISOLATED_WEBHOOK_ONLY=1` never modifies existing customer orders and does not delete production data. Running the full `verify-signed-webhook-flow.mjs` (without that flag) drives the entire kitchen/rider delivery chain, and `verify-concurrency.mjs` / `verify-security.mjs` create eval actors and orders and intentionally consume the per-IP rate-limit bucket on login/register/webhook/support/eval paths. Run those full-flow and stress scripts against a local instance (`BASE_URL=http://localhost:8080`) to avoid creating additional production test data or affecting production rate limits:

```bash
BASE_URL=http://localhost:8080 WEBHOOK_SECRET=<WEBHOOK_SECRET> node scripts/verify-signed-webhook-flow.mjs
BASE_URL=http://localhost:8080 node scripts/verify-concurrency.mjs
BASE_URL=http://localhost:8080 node scripts/verify-security.mjs
```

If `/api/health` reports `db=DOWN`, check Neon JDBC URL/credentials, `sslmode=require`, and network egress. If `redis=DOWN`, confirm the Upstash database is TCP-enabled, `REDIS_SSL=true`, and `REDIS_PASSWORD` is set.
