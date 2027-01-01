# Prooflayer Architecture

**Tagline:** *Know what's vulnerable. Know how to fix it.*  
**Supporting:** *Application security intelligence for modern developers.*

## 1. System Topology

Prooflayer is structured as a TypeScript monorepo (`pnpm` + `Turborepo`) implementing a modular monolith API with isolated background scanning workers:

- **`apps/web`** (Next.js 15 App Router + TypeScript + Tailwind CSS): Public site, authentication, and the full authenticated security workspace. Consumes centralized Prooflayer design tokens (`#101418`, `#171D22`, `#222A30`, `#F4F5F2`, `#FFFFFF`, `#879198`, `#D8F36A`).
- **`apps/api`** (NestJS + TypeScript + Zod + Prisma + BullMQ): REST API handling authentication, RBAC, tenant isolation, project/target management, GitHub connections, signed/validated ZIP uploads to S3/MinIO, live domain authorization & verification, scan scheduling, finding lifecycle management, reports (JSON & PDF), and audit logs. **Never executes scanners directly.**
- **`apps/worker`** (BullMQ Worker): Consumes `source-scan` and `live-scan` jobs. Prepares isolated temporary workspaces (or dispatches to isolated scanner containers without exposing `/var/run/docker.sock`), runs scanner adapters, normalizes findings with stable fingerprints, computes explainable risk posture scores, optionally runs AI remediation enrichment, and enforces source retention cleanup.
- **`cli`** (`@prooflayer/cli`, Commander.js): Official CLI communicating with the cloud API for login, project init, `.prooflayerignore` + sensitive file exclusion, secure archive packaging, scan submission, status polling, finding summaries, and report export.

## 2. Shared Workspace Packages

| Package | Responsibility |
|---|---|
| `@prooflayer/shared` | Domain types, Zod request/response schemas, design tokens, SSRF & archive validation primitives |
| `@prooflayer/database` | Prisma schema (18+ relational models), migrations, database client, optional explicit demo seeding |
| `@prooflayer/findings` | Finding normalization, stable SHA-256 fingerprinting, cross-scan issue tracking, scan diffing |
| `@prooflayer/risk-engine` | Explainable Security Posture Score (0–100) with transparent weighted deductions and confidence factors |
| `@prooflayer/scanner-core` | Isolated workspace manager, zip-slip/zip-bomb safe extractor, stack/framework detector, DNS-rebinding & SSRF guard, GitHub App JWT/token & read-only API client |
| `@prooflayer/scanner-adapters` | Pluggable adapters for Semgrep, Gitleaks, OSV-Scanner, Trivy, Prooflayer Native JS/TS/Config AST analyzer, Live HTTP/TLS/Header/Cookie/Passive crawler, and OWASP ZAP |
| `@prooflayer/ai-engine` | Provider-independent LLM abstraction (OpenAI, Anthropic, Gemini, OpenAI-compatible) with secret redaction, prompt-injection defense, token/cost tracking, and Zod output validation |

## 3. Security Controls Built Into Prooflayer

1. **No Arbitrary Code Execution on Static Scans:** Never runs `npm install`, `postinstall`, or uploaded scripts. Scanners read source and lockfiles statically.
2. **No Host Docker Socket Exposure:** Workers run isolated subprocesses with resource limits/timeouts or sibling containers via restricted runner; `/var/run/docker.sock` is never mounted into scanner containers.
3. **Archive Extraction Defense:** Enforces max compressed size, max uncompressed bytes, max file count, max directory depth, rejects symlinks, and blocks path traversal (`..` / absolute paths).
4. **Live Assessment Authorization & SSRF Defense:** Requires domain ownership verification (DNS TXT or `.well-known/prooflayer-verify.txt`) and active unexpired `AuthorizationRecord` before controlled dynamic testing. Resolves DNS before connecting, pins resolved public IP, blocks RFC1918/loopback/link-local/CGNAT/metadata IPs, validates redirects hop-by-hop, and enforces safe rate limits.
5. **Credential & Secret Protection:** Passwords hashed with `scrypt` + per-user salt; API keys stored as SHA-256 hashes; GitHub App installation tokens encrypted at rest with AES-256-GCM and refreshed via short-lived App JWTs (read-only `contents`/`metadata` only, never exposed to the browser, no PATs); AI context passes through a secret-redaction filter before leaving the worker.
6. **Tenant Isolation & Audit Logging:** All tenant queries scoped by `organizationId` with role checks (`OWNER`, `ADMIN`, `MEMBER`, `VIEWER`) and immutable `AuditLog` entries. GitHub installations are bound to a Prooflayer tenant only through a state-signed Setup URL callback; `/app/installations` is used solely to reconcile installations already bound to the requesting tenant, webhooks never auto-bind installations, and installation tokens are selected per repository by owner match plus live GitHub access validation.
7. **Multi-Installation GitHub Discovery:** GitHub App installation tokens are scoped to their target account (personal or organization). Prooflayer therefore supports multiple simultaneous installations per tenant, follows `Link`-header pagination across installations, deduplicates by repository full name while preserving all installation associations, and never claims access solely from organization membership.

