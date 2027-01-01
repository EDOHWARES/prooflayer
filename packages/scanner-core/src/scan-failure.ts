export interface ScanFailureInfo {
  headline: string;
  reason: string;
  hint: string;
  category: 'network' | 'github' | 'timeout' | 'archive' | 'configuration' | 'unknown';
  retryable: boolean;
}

const TRANSPORT_PATTERN =
  /timed?\s*out|timeout|etimedout|enotfound|econnreset|econnrefused|ehostunreach|enetunreach|getaddrinfo|socket hang up|unable to access|could not resolve|fetch failed|tls|ssl|certificate|remote end closed/i;
const GITHUB_PATTERN =
  /github|git exited with|git command|remote branch|authentication failed|repository not found|rate limit|permission denied|could not read username/i;
const NETWORK_WORD_PATTERN = /\bnetwork\b/i;
const ARCHIVE_PATTERN = /archive|zip|artifact|corrupt|uncompressed size|symbolic link/i;
const CONFIG_PATTERN = /missing|required|not found|blocked|revoked|unauthorized|forbidden|invalid/i;

export function describeScanFailure(message: string | null | undefined, failedStage?: string | null): ScanFailureInfo {
  const raw = (message ?? '').trim() || 'The scan stopped before completion.';
  const category: ScanFailureInfo['category'] = TRANSPORT_PATTERN.test(raw)
    ? 'network'
    : GITHUB_PATTERN.test(raw)
      ? 'github'
      : NETWORK_WORD_PATTERN.test(raw)
        ? 'network'
        : ARCHIVE_PATTERN.test(raw)
          ? 'archive'
          : CONFIG_PATTERN.test(raw)
            ? 'configuration'
            : 'unknown';

  const stagePrefix =
    failedStage === 'PREPARING'
      ? 'Prooflayer could not fetch or prepare the source code.'
      : failedStage === 'SCANNING'
        ? 'Prooflayer could not complete security scanning.'
        : failedStage === 'ANALYZING'
          ? 'Prooflayer could not finish normalizing results.'
          : 'The scan stopped before completion.';

  const headline =
    category === 'network'
      ? 'Connection problem while scanning'
      : category === 'github'
        ? 'GitHub source could not be accessed'
        : category === 'archive'
          ? 'Uploaded archive could not be processed'
          : category === 'configuration'
            ? 'Scan setup or permissions issue'
            : 'Scan did not complete';

  const hint =
    category === 'network'
      ? 'Check your network connection (and VPN/proxy if used), then retry the scan. If the source host is temporarily unavailable, retry in a few minutes.'
      : category === 'github'
        ? 'Confirm the repository and branch are accessible (and your GitHub App installation is connected for private repos), then retry the scan.'
        : category === 'archive'
          ? 'Re-upload a valid source ZIP archive and start a new scan.'
          : category === 'configuration'
            ? 'Review the detail below, fix the configuration or authorization, then retry the scan.'
            : 'Retry the scan. If the problem persists, check the technical detail below and contact support.';

  return {
    headline,
    reason: `${stagePrefix} ${raw}`,
    hint,
    category,
    retryable: true,
  };
}
