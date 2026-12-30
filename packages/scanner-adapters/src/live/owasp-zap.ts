import { normalizeFinding } from '@prooflayer/findings';
import { resolveAndVerifyPublicHost } from '@prooflayer/scanner-core';
import { Severity } from '@prooflayer/shared';
import { LiveScannerContext, ScannerRunResult } from '../types.js';

interface ZapAlert {
  pluginId: string;
  alert: string;
  riskcode: string;
  confidence: string;
  desc: string;
  solution: string;
  url: string;
  cweid?: string;
  evidence?: string;
}

function mapZapRisk(riskcode: string): Severity {
  switch (riskcode) {
    case '3':
      return 'HIGH';
    case '2':
      return 'MEDIUM';
    case '1':
      return 'LOW';
    default:
      return 'INFO';
  }
}

export async function runOwaspZapAdapter(ctx: LiveScannerContext): Promise<ScannerRunResult> {
  const start = Date.now();
  if (!ctx.zapApiUrl) {
    return {
      scannerName: 'owasp-zap',
      scannerVersion: null,
      status: 'UNAVAILABLE',
      durationMs: Date.now() - start,
      diagnostic: 'OWASP ZAP daemon is not configured (ZAP_API_URL unset). Start the zap profile via Docker Compose for controlled DAST.',
      findings: [],
    };
  }

  if (ctx.assessmentType !== 'LIVE_CONTROLLED_DAST' && ctx.assessmentType !== 'LIVE_AUTHENTICATED') {
    return {
      scannerName: 'owasp-zap',
      scannerVersion: null,
      status: 'SKIPPED',
      durationMs: Date.now() - start,
      diagnostic: 'Active DAST via OWASP ZAP is skipped for passive-only assessments.',
      findings: [],
    };
  }

  try {
    const targetUrl = new URL(ctx.targetUrl);
    await resolveAndVerifyPublicHost(targetUrl.hostname);

    const base = ctx.zapApiUrl.replace(/\/+$/, '');
    const keyParam = ctx.zapApiKey ? `&apikey=${encodeURIComponent(ctx.zapApiKey)}` : '';

    // Verify ZAP daemon responsiveness & version
    const verRes = await fetch(`${base}/JSON/core/view/version/?${keyParam.replace(/^&/, '')}`);
    if (!verRes.ok) {
      throw new Error(`ZAP API returned HTTP ${verRes.status}`);
    }
    const verJson = (await verRes.json()) as { version?: string };
    const version = verJson.version ?? 'unknown';

    // Start bounded spider (maxChildren capped for safe testing profile)
    const spiderRes = await fetch(
      `${base}/JSON/spider/action/scan/?url=${encodeURIComponent(ctx.targetUrl)}&maxChildren=${ctx.maxPages}&recurse=true${keyParam}`,
    );
    const spiderData = (await spiderRes.json()) as { scan?: string };
    const spiderId = spiderData.scan;

    if (spiderId) {
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        const stRes = await fetch(`${base}/JSON/spider/view/status/?scanId=${spiderId}${keyParam}`);
        const st = (await stRes.json()) as { status?: string };
        if (st.status === '100') break;
      }
    }

    // Fetch alerts for target base URL
    const alertsRes = await fetch(
      `${base}/JSON/core/view/alerts/?baseurl=${encodeURIComponent(targetUrl.origin)}&start=0&count=100${keyParam}`,
    );
    const alertsData = (await alertsRes.json()) as { alerts?: ZapAlert[] };

    const findings = (alertsData.alerts ?? []).map((a) =>
      normalizeFinding({
        scannerSource: 'owasp-zap',
        scannerVersion: version,
        ruleId: `zap-${a.pluginId}`,
        title: a.alert,
        description: a.desc,
        severity: mapZapRisk(a.riskcode),
        confidence: a.confidence === '3' ? 'HIGH' : a.confidence === '2' ? 'MEDIUM' : 'LOW',
        classification: 'POTENTIAL_VULNERABILITY',
        category: 'LIVE_DAST',
        url: a.url,
        endpoint: new URL(a.url).pathname,
        cweId: a.cweid ? `CWE-${a.cweid}` : undefined,
        evidence: a.evidence || `OWASP ZAP alert ${a.pluginId} on ${a.url}`,
        technicalImpact: a.desc,
        defaultRemediation: a.solution || 'Review endpoint behavior and apply input/output hardening.',
        verificationSteps: ['Apply remediation to live application', 'Re-run authorized DAST assessment'],
        anchorToken: `${a.pluginId}:${new URL(a.url).pathname}`,
      }),
    );

    return {
      scannerName: 'owasp-zap',
      scannerVersion: version,
      status: 'COMPLETED',
      durationMs: Date.now() - start,
      findings,
    };
  } catch (err) {
    return {
      scannerName: 'owasp-zap',
      scannerVersion: null,
      status: 'FAILED',
      durationMs: Date.now() - start,
      diagnostic: err instanceof Error ? err.message : String(err),
      findings: [],
    };
  }
}

