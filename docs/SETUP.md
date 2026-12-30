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

- **GitHub Private Repositories:** Set `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, and `GITHUB_CALLBACK_URL` in `.env` using a narrowly scoped GitHub OAuth App (`read:user`, `repo` only when private access is needed).
- **AI Intelligence Engine:** Set `AI_PROVIDER` (`openai`, `anthropic`, `gemini`, or `openai-compatible`), `AI_API_KEY`, and `AI_MODEL` in `.env`. Without an API key, Prooflayer explicitly notes that live LLM enrichment is unconfigured and provides deterministic, rule-grounded technical guidance without fabricating AI analysis.
- **External CLI Scanners (Semgrep, Gitleaks, OSV-Scanner, Trivy):** Install binaries locally or build the scanner image (`infrastructure/scanner-images/Dockerfile`) and set `SCANNER_EXECUTION_MODE=docker`. Uninstalled tools are reported accurately as `UNAVAILABLE` in scanner execution logs.
- **Controlled Dynamic Testing (OWASP ZAP):** Start the optional ZAP profile (`docker compose --profile dast up -d zap`) and set `ZAP_API_URL=http://localhost:8090`.

