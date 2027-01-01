# Prooflayer

**Know what's vulnerable. Know how to fix it.**  
*Application security intelligence for modern developers.*

Prooflayer is a full-stack application security platform that ingests code from GitHub, ZIP uploads, live URLs, or its official CLI; runs source and live scanners; normalizes findings into a stable, explainable risk posture score; and produces evidence-grounded remediation guidance through a provider-independent AI engine.

---

## Quick Start (Docker Compose — recommended)

Requires **Docker** and **Docker Compose**. The stack builds and runs PostgreSQL, Redis, MinIO/S3, the Prisma migration job, NestJS API, BullMQ worker, and Next.js web app.

```bash
cp .env.example .env
docker compose up -d --build
```

Open **http://localhost:3100** (Web) and **http://localhost:4100/api/health** (API). Create an account on the sign-up page to get started; no external credentials are needed to run source ZIP scans and live passive assessments.

> The default MinIO image is `cgr.dev/chainguard/minio:latest`. To use Docker Hub's `minio/minio` instead, set `MINIO_IMAGE=minio/minio:RELEASE.2025-04-22T22-12-26Z` in `.env`. Set `JWT_SECRET`, `ENCRYPTION_KEY`, `POSTGRES_PASSWORD`, and `S3_SECRET_KEY` to strong values before any non-local deployment.

Optional OWASP ZAP daemon for controlled active DAST:

```bash
docker compose --profile dast up -d zap
# then set ZAP_API_URL=http://localhost:8090 in .env and restart api/worker
```

### Local Development Setup (without containerizing the apps)

Requires **Node.js >= 20**, **pnpm >= 9**, and **Docker** for infrastructure services.

```bash
pnpm install
cp .env.example .env
docker compose up -d postgres redis minio
pnpm db:generate
pnpm db:migrate
pnpm db:seed     # optional: explicitly labeled demo workspace
pnpm build
pnpm dev
```

| Service | URL |
|---|---|
| Web dashboard | http://localhost:3100 |
| API | http://localhost:4100 |
| API health | http://localhost:4100/api/health |
| PostgreSQL | `localhost:5442` |
| Redis | `localhost:6389` |
| MinIO S3 / Console | `localhost:9010` / `localhost:9011` |

Demo seed credentials (only if `pnpm db:seed` was run): `demo@prooflayer.dev` / `ProoflayerDemo#2026`.

---

## What Prooflayer Does

### Four Input Methods
| Input | How it works |
|---|---|
| **GitHub** | Public repository URL clone with branch/commit capture, or connect a read-only GitHub App to browse/search repositories, pick a branch, and scan private repositories using encrypted short-lived installation tokens. |
| **Live URL** | Domain/URL validation, ownership verification (DNS TXT or `.well-known/prooflayer-verify.txt`), and three assessment tiers: passive, controlled DAST, authenticated. SSRF/DNS-rebinding guards on every request. |
| **ZIP Upload** | Validated archive upload to S3/MinIO with zip-slip, zip-bomb, symlink, file-count, and depth limits plus configurable retention. |
| **Official CLI** | `@prooflayer/cli` authenticates with an API key, packages a project while excluding `.prooflayerignore` and sensitive files, submits scans, polls status, lists findings, and exports reports. |

### Scanners & Intelligence
- **Source scanning:** Prooflayer native static analyzer (JS/TS/React/Next/Node/Express/config/secrets/dependencies) plus pluggable adapters for **Semgrep**, **Gitleaks**, **OSV-Scanner**, and **Trivy**. Uninstalled external tools are reported honestly as `UNAVAILABLE`.
- **Live assessment:** Native passive HTTP/TLS/header/cookie/redirect/exposed-path inspector plus **OWASP ZAP** adapter for authorized controlled DAST.
- **Provider-independent AI remediation:** OpenAI, Anthropic, Gemini, or OpenAI-compatible endpoint with secret redaction, prompt-injection defenses, token/cost tracking, and Zod-validated structured output. Without `AI_API_KEY`, deterministic evidence-grounded explanations and remediation steps are produced (clearly labeled as fallback).
- **Findings & risk engine:** Stable SHA-256 fingerprinting, persistent issues vs. per-scan occurrences, 0–100 explainable security posture score with grade, cross-scan comparison, and JSON/PDF reports.

### GitHub App Setup (for repository browsing & private repositories)

Manual `https://github.com/owner/repository` + branch entry works without any GitHub credentials. To connect a GitHub account:

1. In GitHub, go to **Settings → Developer settings → GitHub Apps → New GitHub App**.
2. Set **Homepage URL** to your Prooflayer web URL (`http://localhost:3100` locally, or your public domain in production).
3. Set **Setup URL** to `<API_PUBLIC_URL>/api/github/callback` (`http://localhost:4100/api/github/callback` locally; use your public HTTPS API URL in production so GitHub can redirect after installation), and enable **Redirect on update**.
4. Set **Webhook URL** to `<API_PUBLIC_URL>/api/github/webhook` (public HTTPS in production; a tunnel such as `ngrok http 4100` for local webhook delivery), choose a **Webhook secret**, and subscribe to *Installation* and *Installation repositories* events.
5. Under **Repository permissions**, grant **Contents: Read-only** and **Metadata: Read-only** only — no write permissions. Leave *Request user authorization (OAuth) during installation* unchecked so the Setup URL is used.
6. Create the app, copy the **App ID** and **slug**, and generate a **private key** (PEM).
7. Set in `.env` (and restart `api` and `worker`):
   ```env
   GITHUB_APP_ID="123456"
   GITHUB_APP_PRIVATE_KEY="-----BEGIN RSA PRIVATE KEY-----\n...\n-----END RSA PRIVATE KEY-----"
   GITHUB_APP_SLUG="your-app-slug"
   GITHUB_APP_CALLBACK_URL="https://your-public-api.example.com/api/github/callback"
   GITHUB_APP_WEBHOOK_SECRET="your-webhook-secret"
   ```
   Literal `\n` sequences in `GITHUB_APP_PRIVATE_KEY` are normalized automatically. Keep `ENCRYPTION_KEY` identical on `api` and `worker` so encrypted installation tokens can be decrypted by both.
8. In Prooflayer, open **New Security Assessment → GitHub Repo → Connect GitHub**, choose your personal account and/or any GitHub organizations you administer, and install the App. Use **Install on another account / organization** to add more installations; use **Configure** next to an installation to grant additional repositories. **Browse repositories** unifies all repositories authorized by all installations connected to your Prooflayer organization, grouped by owner (Personal vs Organization), with search, refresh, visibility/default-branch details, and branch selection. Click **Use selected repository** to auto-populate the existing Repository HTTPS URL, Branch, and pinned installation; **Start GitHub scan** uses the same `POST /api/scans/source` queue, worker, scanners, findings, and reports as manual entry.

GitHub App installation access is the source of truth: a personal installation does not grant access to organization repositories. Each GitHub organization needs its own installation (or repository grant on an existing installation). Prooflayer never exposes another customer's installations, and tenant isolation is enforced on every connected installation.

Prooflayer never requests personal access tokens, never sends installation tokens or the App private key to the browser, and enforces tenant/organization scoping on every connected installation. Static scans never execute repository scripts. If credentials are unset, the UI shows the exact missing environment variables and manual public cloning remains available.

### Workspace & Security
Public pages (Landing, Features, How It Works, Capabilities, Pricing, Docs, Sign-up, Login, Forgot Password) and authenticated dashboard pages (Overview, Projects, New Scan, Scan Details, Findings Explorer, Finding Details, Remediation Workspace, Scan History & Compare, Live Target Management, Reports, Settings).

RBAC (`OWNER`, `ADMIN`, `MEMBER`, `VIEWER`), strict `organizationId` tenant scoping, `scrypt` password hashing, hashed API keys, AES-256-GCM encryption for stored GitHub tokens, audit logging, and no host Docker socket exposure to scanners.

---

## Official CLI

```bash
pnpm --filter @prooflayer/cli build
node cli/dist/index.js login --api-url http://localhost:4100 --api-key <pl_live_...>
node cli/dist/index.js projects
node cli/dist/index.js findings --project <projectId>
node cli/dist/index.js report <scanId> --out report.json
```

Run `node cli/dist/index.js --help` for the full command list (including `init`, `scan`, `status`, and `ignore` handling via `.prooflayerignore`).

---

## Configuration

Copy `.env.example` to `.env`. Core settings are pre-populated for local Docker Compose usage.

| Variable group | Key variables | Required? |
|---|---|---|
| Core infrastructure | `DATABASE_URL`, `REDIS_URL`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `JWT_SECRET`, `ENCRYPTION_KEY` | Yes (defaults suitable for local dev) |
| App URLs | `APP_URL`, `API_PUBLIC_URL`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_APP_URL` | Yes (defaults for localhost) |
| GitHub App | `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_SLUG`, `GITHUB_APP_CALLBACK_URL`, `GITHUB_APP_WEBHOOK_SECRET` | GitHub connection / private repos only |
| AI enrichment | `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`, `AI_BASE_URL` | Full LLM enrichment only |
| Live DAST | `ZAP_API_URL`, `ZAP_API_KEY`, `LIVE_SCAN_TIMEOUT_MS`, `LIVE_SCAN_MAX_PAGES` | Controlled DAST only |
| Scanners | `SCANNER_EXECUTION_MODE` (`local`\|`docker`), `SCANNER_DOCKER_IMAGE`, `SCANNER_TIMEOUT_MS` | Optional |
| Uploads & retention | `MAX_UPLOAD_SIZE_MB`, `MAX_ARCHIVE_FILES`, `MAX_ARCHIVE_UNCOMPRESSED_MB`, `MAX_ARCHIVE_DEPTH`, `DEFAULT_RETENTION_DAYS` | Optional |
| Notifications | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Optional |

---

## Verification

```bash
pnpm typecheck   # TypeScript check across all 11 workspace packages
pnpm build       # Prisma generate + full monorepo build including next build
pnpm test        # Vitest suites across all 9 test-bearing packages
```

Verified results: **18/18 typecheck tasks**, **11/11 build tasks**, **16/16 test tasks (76 tests across 12 suites)** passing, `docker compose config --quiet` and `docker compose build migrate api worker web` succeeding, plus a live end-to-end smoke run against the containerized stack covering registration, project creation, ZIP upload to MinIO/S3, source scan execution, findings/posture score, deterministic AI remediation, JSON/PDF reports, checklist generation, live passive assessment, unauthorized-DAST blocking (403), manual public GitHub cloning, and CLI login/projects/findings/report. GitHub App multi-installation, personal/organization/private repository discovery, security, and private-scan flows are unit-tested with mocked GitHub API responses; live connected/private-repository scans additionally require real GitHub App installations through the GitHub App UI (see above).

---

## Repository Layout

```
apps/web/                 Next.js 15 frontend (public + dashboard)
apps/api/                 NestJS REST API, auth/RBAC, queue scheduling, reports
apps/worker/              BullMQ scan pipeline and artifact loading
cli/                      Official @prooflayer/cli
packages/shared/          Domain schemas, tokens, security utilities
packages/database/        Prisma schema, migrations, seed, DB client
packages/findings/        Normalization and fingerprinting
packages/risk-engine/     Explainable posture scoring
packages/scanner-core/    Workspaces, archive safety, stack detection, SSRF guard
packages/scanner-adapters/ Native + external source and live scanner adapters
packages/ai-engine/       Provider-independent remediation engine
infrastructure/docker/    Multi-stage Dockerfiles for api, worker, web
infrastructure/scanner-images/  Optional isolated scanner tools image
docs/                     ARCHITECTURE.md, SETUP.md, TRACEABILITY_MATRIX.md
docker-compose.yml        Full-stack local/deployment composition
```

Further reading: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/SETUP.md`](docs/SETUP.md), [`docs/TRACEABILITY_MATRIX.md`](docs/TRACEABILITY_MATRIX.md).
