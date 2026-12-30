import { lookup } from 'node:dns/promises';
import { isRestrictedIpAddress, validateExternalTargetUrl } from '@prooflayer/shared';

export interface SafeHttpResponse {
  url: string;
  status: number;
  headers: Record<string, string>;
  bodyText: string;
  redirectChain: string[];
  resolvedIp: string;
}

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

export async function resolveAndVerifyPublicHost(hostname: string): Promise<string> {
  const records = await lookup(hostname, { all: true, verbatim: true });
  if (!records.length) {
    throw new SsrfBlockedError(`DNS resolution failed for host: ${hostname}`);
  }
  for (const record of records) {
    if (isRestrictedIpAddress(record.address)) {
      throw new SsrfBlockedError(
        `SSRF protection blocked host ${hostname} resolving to restricted IP ${record.address}`,
      );
    }
  }
  return records[0]!.address;
}

export async function safeFetchExternal(
  rawUrl: string,
  options: {
    timeoutMs?: number;
    maxRedirects?: number;
    maxBodyBytes?: number;
    userAgent?: string;
    method?: 'GET' | 'HEAD';
  } = {},
): Promise<SafeHttpResponse> {
  const timeoutMs = options.timeoutMs ?? 12_000;
  const maxRedirects = options.maxRedirects ?? 5;
  const maxBodyBytes = options.maxBodyBytes ?? 512 * 1024;
  const method = options.method ?? 'GET';

  let currentUrl = rawUrl;
  const redirectChain: string[] = [];
  let lastResolvedIp = '';

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = validateExternalTargetUrl(currentUrl);
    if (!check.valid) {
      throw new SsrfBlockedError(check.reason);
    }

    lastResolvedIp = await resolveAndVerifyPublicHost(check.url.hostname);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(check.url.toString(), {
        method,
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': options.userAgent ?? 'Prooflayer-Security-Inspector/1.0',
          Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
        },
      });

      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });

      if (response.status >= 300 && response.status < 400 && headers['location']) {
        const nextUrl = new URL(headers['location'], check.url).toString();
        redirectChain.push(`${currentUrl} -> ${nextUrl} (${response.status})`);
        currentUrl = nextUrl;
        continue;
      }

      let bodyText = '';
      if (method !== 'HEAD' && response.body) {
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            total += value.byteLength;
            if (total > maxBodyBytes) {
              chunks.push(value.subarray(0, Math.max(0, value.byteLength - (total - maxBodyBytes))));
              await reader.cancel();
              break;
            }
            chunks.push(value);
          }
        }
        bodyText = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
      }

      return {
        url: check.url.toString(),
        status: response.status,
        headers,
        bodyText,
        redirectChain,
        resolvedIp: lastResolvedIp,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new SsrfBlockedError(`Exceeded maximum redirect hops (${maxRedirects})`);
}

