# Prooflayer Deployment Guide

## Production Topology

1. **Managed PostgreSQL 16** (`DATABASE_URL`)
2. **Managed Redis 7** (`REDIS_URL` with AOF persistence for BullMQ jobs)
3. **S3-Compatible Object Storage** (`S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`)
4. **Prooflayer API** (`infrastructure/docker/Dockerfile.api`, port `4100`)
5. **Prooflayer Worker** (`infrastructure/docker/Dockerfile.worker`, horizontally scalable; optionally layered on `infrastructure/scanner-images/Dockerfile` so `semgrep`, `gitleaks`, `osv-scanner`, and `trivy` run inside the unprivileged worker container without mounting `/var/run/docker.sock`)
6. **Prooflayer Web** (`infrastructure/docker/Dockerfile.web`, port `3100`)
7. **Optional OWASP ZAP Daemon** (isolated private subnet, never exposed to public internet)

## Security Hardening Checklist

- Generate strong random values for `JWT_SECRET` (32+ bytes) and `ENCRYPTION_KEY` (64 hex chars / 32 bytes).
- Serve `apps/web` and `apps/api` behind TLS termination (Caddy, Nginx, or Cloud Load Balancer) with `NODE_ENV=production`.
- Restrict worker outbound network egress with firewall/network policies so scanning workers cannot reach internal VPC metadata (`169.254.169.254`) or private management interfaces.
- Configure `DEFAULT_RETENTION_DAYS` and periodic S3 lifecycle expiration rules on `prooflayer-artifacts`.

