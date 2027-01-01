# Prooflayer Setup & Operations Guide

## Prerequisites

- **Node.js** `>= 20` (tested on `v22.14.0`)
- **pnpm** `>= 9` (`9.1.4`)
- **Docker & Docker Compose** (for PostgreSQL 16, Redis 7, MinIO S3, and optional scanner/ZAP containers)

## Local Development Setup

1. **Install dependencies:**
   ```bash
   pnpm install
   ```

2. **Configure environment:**
   ```bash
   cp .env.example .env
   ```

3. **Start infrastructure services (PostgreSQL on `:5442`, Redis on `:6389`, MinIO on `:9010`):**
   ```bash
   docker compose up -d postgres redis minio
   ```

4. **Generate Prisma client & run migrations:**
   ```bash
   pnpm db:generate
   pnpm db:migrate
   ```

5. **(Optional) Seed explicitly labeled sample/demo project data:**
   ```bash
   pnpm db:seed
   ```

6. **Build packages and start apps:**
   ```bash
   pnpm build
   pnpm dev
   ```
   - **Web Dashboard:** http://localhost:3100
   - **API Server:** http://localhost:4100
   - **MinIO Console:** http://localhost:9011

## Optional External Integrations

- **GitHub Connection & Private Repositories:** Create a read-only GitHub App (Repository permissions: `Contents: Read`, `Metadata: Read` only) and set `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_SLUG`, `GITHUB_APP_CALLBACK_URL`, and `GITHUB_APP_WEBHOOK_SECRET` in `.env`. Configure the Setup URL to `http://localhost:4100/api/github/callback` (public HTTPS in production, with **Redirect on update** enabled) and Webhook URL to `http://localhost:4100/api/github/webhook` (public HTTPS in production, or a local tunnel), then restart `api` and `worker`. Install the App separately on each personal account and GitHub organization whose repositories you want to scan; installation access is the source of truth. See the **GitHub App Setup** section in [`README.md`](../README.md) for the full walkthrough. Manual public `https://github.com/owner/repo` cloning works without these variables.
- **AI Intelligence Engine:** Set `AI_PROVIDER` (`openai`, `anthropic`, `gemini`, or `openai-compatible`), `AI_API_KEY`, and `AI_MODEL` in `.env`. Without an API key, Prooflayer explicitly notes that live LLM enrichment is unconfigured and provides deterministic, rule-grounded technical guidance without fabricating AI analysis.
- **External CLI Scanners (Semgrep, Gitleaks, OSV-Scanner, Trivy):** Install binaries locally or build the scanner image (`infrastructure/scanner-images/Dockerfile`) and set `SCANNER_EXECUTION_MODE=docker`. Uninstalled tools are reported accurately as `UNAVAILABLE` in scanner execution logs.
- **Controlled Dynamic Testing (OWASP ZAP):** Start the optional ZAP profile (`docker compose --profile dast up -d zap`) and set `ZAP_API_URL=http://localhost:8090`.

