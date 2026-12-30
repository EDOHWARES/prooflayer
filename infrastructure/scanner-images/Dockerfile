# Isolated Prooflayer Scanner Container Image
# Contains Semgrep, Gitleaks, OSV-Scanner, and Trivy without Docker socket access.
FROM python:3.12-slim

ARG GITLEAKS_VERSION=8.21.2
ARG OSV_VERSION=1.9.1
ARG TRIVY_VERSION=0.58.1

RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates git unzip \
    && pip install --no-cache-dir semgrep \
    && curl -sSfL "https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz" \
       | tar -xz -C /usr/local/bin gitleaks \
    && curl -sSfL "https://github.com/google/osv-scanner/releases/download/v${OSV_VERSION}/osv-scanner_linux_amd64" \
       -o /usr/local/bin/osv-scanner && chmod +x /usr/local/bin/osv-scanner \
    && curl -sSfL "https://github.com/aquasecurity/trivy/releases/download/v${TRIVY_VERSION}/trivy_${TRIVY_VERSION}_Linux-64bit.tar.gz" \
       | tar -xz -C /usr/local/bin trivy \
    && apt-get purge -y curl unzip && rm -rf /var/lib/apt/lists/*

RUN useradd -m -u 10001 scanner
USER scanner
WORKDIR /workspace

