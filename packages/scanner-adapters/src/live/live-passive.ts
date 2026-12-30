import tls from 'node:tls';
import { normalizeFinding, NormalizedFinding } from '@prooflayer/findings';
import { resolveAndVerifyPublicHost, safeFetchExternal } from '@prooflayer/scanner-core';
import { LiveScannerContext, ScannerRunResult } from '../types.js';

interface TlsInspectionResult {
  protocol: string | null;
  authorized: boolean;
  validTo?: string;
  daysRemaining?: number;
  issuer?: string;
}

async function inspectTls(hostname: string, port = 443): Promise<TlsInspectionResult | null> {
  const resolvedIp = await resolveAndVerifyPublicHost(hostname);
  return new Promise((resolve) => {
    const socket = tls.connect(
      {
        host: resolvedIp,
        port,
        servername: hostname,
        rejectUnauthorized: false,
        timeout: 8000,
      },
      () => {
        const cert = socket.getPeerCertificate();
        const protocol = socket.getProtocol();
        const authorized = socket.authorized;
        let daysRemaining: number | undefined;
        if (cert?.valid_to) {
          const exp = new Date(cert.valid_to).getTime();
          daysRemaining = Math.floor((exp - Date.now()) / (1000 * 60 * 60 * 24));
        }
        socket.end();
        resolve({
          protocol,
          authorized,
          validTo: cert?.valid_to,
          daysRemaining,
          issuer: typeof cert?.issuer?.O === 'string' ? cert.issuer.O : undefined,
        });
      },
    );

    socket.on('error', () => resolve(null));
    socket.on('timeout', () => {
      socket.destroy();
      resolve(null);
    });
  });
}

function extractSameOriginLinks(html: string, baseUrl: URL): { pages: string[]; apiEndpoints: string[] } {
  const pages = new Set<string>();
  const apiEndpoints = new Set<string>();

  const hrefMatches = html.matchAll(/(?:href|action)=["']([^"'#]+)["']/gi);
  for (const m of hrefMatches) {
    const raw = m[1];
    if (!raw || raw.startsWith('javascript:') || raw.startsWith('mailto:')) continue;
    try {
      const resolved = new URL(raw, baseUrl);
      if (resolved.origin === baseUrl.origin) {
        pages.add(resolved.pathname);
      }
    } catch {
      // ignore invalid link
    }
  }

  const apiMatches = html.matchAll(/["'`](\/api\/[a-zA-Z0-9_/?=&.-]+)["'`]/g);
  for (const m of apiMatches) {
    if (m[1]) apiEndpoints.add(m[1]);
  }

  return {
    pages: Array.from(pages),
    apiEndpoints: Array.from(apiEndpoints),
  };
}

export async function runLivePassiveInspector(ctx: LiveScannerContext): Promise<ScannerRunResult> {
  const start = Date.now();
  const findings: NormalizedFinding[] = [];
  const discoveredEndpoints = new Set<string>();
  let pagesDiscovered = 0;
  let endpointsTested = 0;

  const target = new URL(ctx.targetUrl);
  const delayMs = Math.max(150, Math.ceil(1000 / Math.max(1, ctx.requestsPerSecond)));

  try {
    // 1. Primary page fetch (SSRF-guarded)
    const rootRes = await safeFetchExternal(ctx.targetUrl, { timeoutMs: ctx.timeoutMs ?? 12_000 });
    pagesDiscovered += 1;
    endpointsTested += 1;
    discoveredEndpoints.add(target.pathname || '/');

    const finalUrl = new URL(rootRes.url);

    // 2. TLS / Transport checks
    if (finalUrl.protocol === 'http:') {
      findings.push(
        normalizeFinding({
          scannerSource: 'prooflayer-live-passive',
          scannerVersion: '1.0.0',
          ruleId: 'pl-live-no-https',
          title: 'Application Served Over Unencrypted HTTP',
          description: `The live target ${finalUrl.origin} responded without enforcing HTTPS.`,
          severity: 'HIGH',
          confidence: 'HIGH',
          classification: 'CONFIRMED_VULNERABILITY',
          category: 'LIVE_TLS_TRANSPORT',
          url: rootRes.url,
          endpoint: finalUrl.pathname,
          cweId: 'CWE-319',
          owaspCategory: 'A02:2021-Cryptographic Failures',
          evidence: `Final URL ${rootRes.url} uses HTTP (status ${rootRes.status})`,
          technicalImpact: 'Credentials, session cookies, and application payloads can be intercepted in transit.',
          defaultRemediation: 'Provision a valid TLS certificate and redirect all HTTP traffic to HTTPS with HSTS.',
          verificationSteps: ['Enable HTTPS with TLS 1.2+', 'Verify HTTP -> HTTPS 301 redirect', 'Re-run live assessment'],
          anchorToken: 'http-no-tls',
        }),
      );
    } else {
      const tlsInfo = await inspectTls(finalUrl.hostname, Number(finalUrl.port || 443));
      if (tlsInfo) {
        if (!tlsInfo.authorized) {
          findings.push(
            normalizeFinding({
              scannerSource: 'prooflayer-live-passive',
              scannerVersion: '1.0.0',
              ruleId: 'pl-live-tls-invalid-cert',
              title: 'Untrusted or Invalid TLS Certificate',
              description: `TLS certificate verification failed for ${finalUrl.hostname}.`,
              severity: 'HIGH',
              confidence: 'HIGH',
              classification: 'CONFIRMED_VULNERABILITY',
              category: 'LIVE_TLS_TRANSPORT',
              url: finalUrl.origin,
              cweId: 'CWE-295',
              evidence: `TLS handshake reported authorized=false (protocol=${tlsInfo.protocol})`,
              technicalImpact: 'Browsers display security warnings and traffic may be vulnerable to interception.',
              defaultRemediation: 'Install a valid certificate chain issued by a trusted Certificate Authority.',
              verificationSteps: ['Verify full certificate chain', 'Re-run Prooflayer live check'],
              anchorToken: 'tls-invalid-cert',
            }),
          );
        }
        if (tlsInfo.daysRemaining !== undefined && tlsInfo.daysRemaining < 14) {
          findings.push(
            normalizeFinding({
              scannerSource: 'prooflayer-live-passive',
              scannerVersion: '1.0.0',
              ruleId: 'pl-live-tls-expiring',
              title: 'TLS Certificate Expiring Soon or Expired',
              description: `Certificate expires in ${tlsInfo.daysRemaining} days (${tlsInfo.validTo}).`,
              severity: tlsInfo.daysRemaining <= 0 ? 'CRITICAL' : 'MEDIUM',
              confidence: 'HIGH',
              classification: 'CONFIRMED_VULNERABILITY',
              category: 'LIVE_TLS_TRANSPORT',
              url: finalUrl.origin,
              cweId: 'CWE-298',
              evidence: `Certificate valid_to=${tlsInfo.validTo} (${tlsInfo.daysRemaining} days remaining)`,
              technicalImpact: 'Expired certificates break HTTPS access for users and API clients.',
              defaultRemediation: 'Renew the TLS certificate and configure automated renewal (e.g., ACME/Let’s Encrypt).',
              verificationSteps: ['Renew certificate', 'Confirm valid_to > 30 days'],
              anchorToken: 'tls-expiring',
            }),
          );
        }
        if (tlsInfo.protocol && (tlsInfo.protocol === 'TLSv1' || tlsInfo.protocol === 'TLSv1.1')) {
          findings.push(
            normalizeFinding({
              scannerSource: 'prooflayer-live-passive',
              scannerVersion: '1.0.0',
              ruleId: 'pl-live-tls-deprecated-protocol',
              title: `Deprecated TLS Protocol Supported (${tlsInfo.protocol})`,
              description: `Server negotiated ${tlsInfo.protocol}, which is deprecated and insecure.`,
              severity: 'MEDIUM',
              confidence: 'HIGH',
              classification: 'CONFIRMED_VULNERABILITY',
              category: 'LIVE_TLS_TRANSPORT',
              url: finalUrl.origin,
              cweId: 'CWE-326',
              evidence: `Negotiated TLS protocol: ${tlsInfo.protocol}`,
              technicalImpact: 'Legacy TLS versions suffer from known cryptographic weaknesses.',
              defaultRemediation: 'Disable TLS 1.0 and 1.1; enforce TLS 1.2 and TLS 1.3 only.',
              verificationSteps: ['Update TLS server policy to >= TLSv1.2', 'Re-run live check'],
              anchorToken: 'tls-deprecated',
            }),
          );
        }
      }
    }

    // 3. HTTP Security Header Checks
    const h = rootRes.headers;
    const headerChecks: Array<{
      header: string;
      ruleId: string;
      title: string;
      severity: 'MEDIUM' | 'LOW' | 'INFO';
      remediation: string;
      whenHttpsOnly?: boolean;
    }> = [
      {
        header: 'strict-transport-security',
        ruleId: 'pl-live-missing-hsts',
        title: 'Missing Strict-Transport-Security (HSTS) Header',
        severity: 'MEDIUM',
        remediation: 'Add `Strict-Transport-Security: max-age=31536000; includeSubDomains` on HTTPS responses.',
        whenHttpsOnly: true,
      },
      {
        header: 'content-security-policy',
        ruleId: 'pl-live-missing-csp',
        title: 'Missing Content-Security-Policy (CSP) Header',
        severity: 'MEDIUM',
        remediation: 'Define a restrictive Content-Security-Policy limiting script-src, object-src, and frame-ancestors.',
      },
      {
        header: 'x-content-type-options',
        ruleId: 'pl-live-missing-nosniff',
        title: 'Missing X-Content-Type-Options: nosniff Header',
        severity: 'LOW',
        remediation: 'Set `X-Content-Type-Options: nosniff` to prevent MIME-type sniffing attacks.',
      },
      {
        header: 'x-frame-options',
        ruleId: 'pl-live-missing-frame-protection',
        title: 'Missing Clickjacking Protection (X-Frame-Options / frame-ancestors)',
        severity: 'LOW',
        remediation: 'Set `X-Frame-Options: DENY` (or SAMEORIGIN) and CSP `frame-ancestors` directive.',
      },
      {
        header: 'referrer-policy',
        ruleId: 'pl-live-missing-referrer-policy',
        title: 'Missing Referrer-Policy Header',
        severity: 'INFO',
        remediation: 'Set `Referrer-Policy: strict-origin-when-cross-origin` to avoid leaking sensitive URLs in Referer headers.',
      },
    ];

    for (const check of headerChecks) {
      if (check.whenHttpsOnly && finalUrl.protocol !== 'https:') continue;
      if (
        check.ruleId === 'pl-live-missing-frame-protection' &&
        (h['x-frame-options'] || (h['content-security-policy'] ?? '').includes('frame-ancestors'))
      ) {
        continue;
      }
      if (!h[check.header]) {
        findings.push(
          normalizeFinding({
            scannerSource: 'prooflayer-live-passive',
            scannerVersion: '1.0.0',
            ruleId: check.ruleId,
            title: check.title,
            description: `Response from ${rootRes.url} did not include the "${check.header}" security header.`,
            severity: check.severity,
            confidence: 'HIGH',
            classification: 'SECURITY_RECOMMENDATION',
            category: 'LIVE_HEADERS_COOKIES',
            url: rootRes.url,
            endpoint: finalUrl.pathname,
            cweId: 'CWE-693',
            owaspCategory: 'A05:2021-Security Misconfiguration',
            evidence: `HTTP ${rootRes.status} headers on ${rootRes.url} missing "${check.header}"`,
            technicalImpact: 'Missing browser security headers weakens defense-in-depth against XSS, clickjacking, or transport downgrade.',
            defaultRemediation: check.remediation,
            verificationSteps: [`Verify "${check.header}" header via curl -I ${rootRes.url}`, 'Re-run live scan'],
            anchorToken: check.ruleId,
          }),
        );
      }
    }

    if (h['x-powered-by']) {
      findings.push(
        normalizeFinding({
          scannerSource: 'prooflayer-live-passive',
          scannerVersion: '1.0.0',
          ruleId: 'pl-live-x-powered-by',
          title: `Technology Stack Disclosed via X-Powered-By (${h['x-powered-by']})`,
          description: `Response exposes "X-Powered-By: ${h['x-powered-by']}".`,
          severity: 'INFO',
          confidence: 'HIGH',
          classification: 'SECURITY_RECOMMENDATION',
          category: 'LIVE_HEADERS_COOKIES',
          url: rootRes.url,
          endpoint: finalUrl.pathname,
          cweId: 'CWE-200',
          evidence: `Header x-powered-by: ${h['x-powered-by']}`,
          technicalImpact: 'Aids attacker fingerprinting of framework versions.',
          defaultRemediation: 'Disable `X-Powered-By` (e.g., `app.disable("x-powered-by")` in Express or `poweredByHeader: false` in Next.js).',
          verificationSteps: ['Disable X-Powered-By header', 'Re-run live check'],
          anchorToken: 'x-powered-by',
        }),
      );
    }

    // 4. Cookie Security Analysis
    const setCookie = h['set-cookie'];
    if (setCookie) {
      const lower = setCookie.toLowerCase();
      if (!lower.includes('httponly') || (finalUrl.protocol === 'https:' && !lower.includes('secure')) || !lower.includes('samesite')) {
        findings.push(
          normalizeFinding({
            scannerSource: 'prooflayer-live-passive',
            scannerVersion: '1.0.0',
            ruleId: 'pl-live-insecure-cookie-flags',
            title: 'Cookie Missing Recommended Security Attributes',
            description: 'Set-Cookie header is missing one or more of HttpOnly, Secure, or SameSite attributes.',
            severity: 'MEDIUM',
            confidence: 'HIGH',
            classification: 'POTENTIAL_VULNERABILITY',
            category: 'LIVE_HEADERS_COOKIES',
            url: rootRes.url,
            endpoint: finalUrl.pathname,
            cweId: 'CWE-614',
            owaspCategory: 'A07:2021-Identification and Authentication Failures',
            evidence: `Set-Cookie header missing flags: ${[!lower.includes('httponly') && 'HttpOnly', finalUrl.protocol === 'https:' && !lower.includes('secure') && 'Secure', !lower.includes('samesite') && 'SameSite'].filter(Boolean).join(', ')}`,
            technicalImpact: 'Cookies without HttpOnly/Secure/SameSite are more exposed to XSS theft, Cleartext transit, or CSRF.',
            defaultRemediation: 'Configure session and auth cookies with `HttpOnly; Secure; SameSite=Lax` (or `Strict`).',
            verificationSteps: ['Inspect Set-Cookie response header', 'Re-run live check'],
            anchorToken: 'set-cookie-flags',
          }),
        );
      }
    }

    // 5. Passive Surface Discovery (HTML links & API paths)
    const discovered = extractSameOriginLinks(rootRes.bodyText, finalUrl);
    for (const p of discovered.pages) discoveredEndpoints.add(p);
    for (const api of discovered.apiEndpoints) discoveredEndpoints.add(api);

    // 6. Safe, rate-limited check for accidentally exposed sensitive paths
    const sensitiveProbes = ['/.env', '/.git/HEAD', '/swagger.json', '/openapi.json'];
    for (const probePath of sensitiveProbes) {
      if (ctx.excludedPaths.some((ex) => probePath.startsWith(ex))) continue;
      await new Promise((r) => setTimeout(r, delayMs));
      try {
        const probeUrl = new URL(probePath, finalUrl.origin).toString();
        const probeRes = await safeFetchExternal(probeUrl, { timeoutMs: 8000, maxRedirects: 1 });
        endpointsTested += 1;
        if (probeRes.status === 200) {
          const isEnv = probePath === '/.env' && /^[A-Z0-9_]+=/m.test(probeRes.bodyText);
          const isGit = probePath === '/.git/HEAD' && probeRes.bodyText.includes('ref:');
          const isOpenApi = (probePath === '/swagger.json' || probePath === '/openapi.json') && probeRes.bodyText.includes('"openapi"');

          if (isEnv || isGit) {
            findings.push(
              normalizeFinding({
                scannerSource: 'prooflayer-live-passive',
                scannerVersion: '1.0.0',
                ruleId: isEnv ? 'pl-live-exposed-env' : 'pl-live-exposed-git',
                title: isEnv ? 'Publicly Exposed .env Configuration File' : 'Publicly Exposed .git Repository Metadata',
                description: `Sensitive resource ${probePath} returned HTTP 200 with recognizable content.`,
                severity: 'CRITICAL',
                confidence: 'HIGH',
                classification: 'CONFIRMED_VULNERABILITY',
                category: 'LIVE_EXPOSURE',
                url: probeUrl,
                endpoint: probePath,
                cweId: 'CWE-538',
                owaspCategory: 'A01:2021-Broken Access Control',
                evidence: `GET ${probeUrl} returned HTTP 200 matching ${isEnv ? 'dotenv key=value syntax' : 'git HEAD ref format'}`,
                technicalImpact: 'Attackers can harvest environment secrets or reconstruct full application source code.',
                defaultRemediation: `Immediately block public access to ${probePath} in web server/CDN rules and rotate any exposed secrets.`,
                verificationSteps: [`Confirm ${probePath} returns 403/404`, 'Rotate exposed credentials if .env was readable', 'Rescan target'],
                anchorToken: probePath,
              }),
            );
          } else if (isOpenApi) {
            discoveredEndpoints.add(probePath);
            findings.push(
              normalizeFinding({
                scannerSource: 'prooflayer-live-passive',
                scannerVersion: '1.0.0',
                ruleId: 'pl-live-exposed-openapi',
                title: 'Publicly Accessible OpenAPI / Swagger Specification',
                description: `API documentation schema is publicly accessible at ${probePath}.`,
                severity: 'INFO',
                confidence: 'HIGH',
                classification: 'SECURITY_RECOMMENDATION',
                category: 'LIVE_EXPOSURE',
                url: probeUrl,
                endpoint: probePath,
                evidence: `GET ${probeUrl} returned OpenAPI JSON schema`,
                technicalImpact: 'Public schemas reveal all API routes and parameter formats, accelerating reconnaissance.',
                defaultRemediation: 'Restrict internal API documentation endpoints to authenticated admins or internal networks if not intentionally public.',
                verificationSteps: ['Review whether API docs should be public', 'Restrict access if internal'],
                anchorToken: probePath,
              }),
            );
          }
        }
      } catch {
        // Ignore network/SSRF errors on individual probes
      }
    }

    return {
      scannerName: 'prooflayer-live-passive',
      scannerVersion: '1.0.0',
      status: 'COMPLETED',
      durationMs: Date.now() - start,
      findings,
      metadata: {
        pagesDiscovered,
        endpointsTested,
        discoveredEndpoints: Array.from(discoveredEndpoints).slice(0, 100),
      },
    };
  } catch (err) {
    return {
      scannerName: 'prooflayer-live-passive',
      scannerVersion: '1.0.0',
      status: 'FAILED',
      durationMs: Date.now() - start,
      diagnostic: err instanceof Error ? err.message : String(err),
      findings,
      metadata: { pagesDiscovered, endpointsTested, discoveredEndpoints: Array.from(discoveredEndpoints) },
    };
  }
}

