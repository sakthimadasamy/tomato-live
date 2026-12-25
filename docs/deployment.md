# Deployment configuration — Neon PostgreSQL + Upstash Redis

This runbook documents the Docker-free configuration for running Tomato Live against managed **Neon PostgreSQL** and **Upstash Redis**. All values come from environment variables or an optional git-ignored `.env` file next to `pom.xml`; no credentials are committed.

> Note: the configuration below is prepared for cloud use. Cloud connectivity has **not** been exercised from this workspace; all passing verification runs used local PostgreSQL 16 and local Redis 8 with the same code and configuration surface.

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
| `DEMO_SEED_ENABLED` | production: `false` | `true` by default (demo UI + `/api/orders/{id}/pay`) | Set `false` in cloud deployments so only the signed webhook can settle payments |
| `EVAL_ACTORS_ENABLED` | evaluator: `true` | `false` | Enables `POST /api/eval/actors` |
| `CORS_ALLOWED_ORIGINS` | if UI on separate origin | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated browser origins |
| `RATE_LIMIT_ENABLED` | no | `true` | Best-effort Redis limiter on login/register/webhook/support/eval |
| `RATE_LIMIT_TRUST_PROXY` | no | `false` | Set `true` only behind a trusted proxy that overwrites `X-Forwarded-For` |
| `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` | no | empty / `https://api.openai.com/v1` / `gpt-4o-mini` | Optional OpenAI-compatible tool-calling support; deterministic assistant works without it |
| `PORT` | platform-set | `8080` | Spring Boot server port |

Precedence: real OS environment variables override `.env`. Verify no secrets are committed (`.env` is git-ignored; `.env.example` contains placeholders only).

## 4. Build and run (no Docker)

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

Platforms with a Java 21 buildpack (Fly.io, Render, Railway, Heroku-style) can run the same `mvn package` + `java -jar` commands with the environment variables above. `Dockerfile` / `docker-compose.yml` remain as an optional alternative where Docker is available.

## 5. Post-start checks

```bash
curl https://<host>/api/health        # {"db":"UP","redis":"UP","status":"UP"}
curl https://<host>/v3/api-docs       # OpenAPI JSON
curl https://<host>/                  # React dashboard
```

With `EVAL_ACTORS_ENABLED=true`, repeatable live checks against the deployed origin:

```bash
BASE_URL=https://<host> node scripts/verify-signed-webhook-flow.mjs   # needs WEBHOOK_SECRET
BASE_URL=https://<host> node scripts/verify-concurrency.mjs
BASE_URL=https://<host> node scripts/verify-security.mjs
```

If `/api/health` reports `db=DOWN`, check Neon JDBC URL/credentials, `sslmode=require`, and network egress. If `redis=DOWN`, confirm the Upstash database is TCP-enabled, `REDIS_SSL=true`, and `REDIS_PASSWORD` is set.
