const SECRET_PATTERNS: Array<{ name: string; regex: RegExp; replacement: string }> = [
  {
    name: 'PEM Private Key',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g,
    replacement: '[REDACTED_PRIVATE_KEY]',
  },
  {
    name: 'AWS Access Key',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replacement: '[REDACTED_AWS_KEY]',
  },
  {
    name: 'GitHub Token',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,255}\b/g,
    replacement: '[REDACTED_GITHUB_TOKEN]',
  },
  {
    name: 'OpenAI/Anthropic Key',
    regex: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  {
    name: 'JWT',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replacement: '[REDACTED_JWT]',
  },
  {
    name: 'Generic Key-Value Secret',
    regex: /((?:api[_-]?key|secret|password|passwd|token|auth|client[_-]?secret|private[_-]?key)\s*[:=]\s*["'`])([^"'`\s]{6,})(["'`])/gi,
    replacement: '$1[REDACTED_SECRET]$3',
  },
  {
    name: 'Database Connection String Credentials',
    regex: /((?:postgres|postgresql|mysql|mongodb|redis|rediss):\/\/[^:\s]+:)([^@\s]+)(@)/gi,
    replacement: '$1[REDACTED_PASSWORD]$3',
  },
];

/**
 * Redacts credentials, tokens, private keys, and connection passwords
 * from text before storing logs or sending minimal snippets to AI providers.
 */
export function redactSecrets(input: string): string {
  let output = input;
  for (const pattern of SECRET_PATTERNS) {
    output = output.replace(pattern.regex, pattern.replacement);
  }
  return output;
}

/**
 * Checks whether an IPv4 or IPv6 address belongs to a private, loopback,
 * link-local, multicast, or cloud metadata range (SSRF defense).
 */
export function isRestrictedIpAddress(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (!normalized) return true;

  // Strip IPv6-mapped IPv4 prefix ::ffff:
  const ipv4Candidate = normalized.startsWith('::ffff:') ? normalized.slice(7) : normalized;

  if (ipv4Candidate.includes('.')) {
    const parts = ipv4Candidate.split('.').map(Number);
    if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) {
      return true;
    }
    const [a, b] = parts as [number, number, number, number];
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8 RFC1918
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  // IPv6 checks
  if (
    normalized === '::1' ||
    normalized === '::' ||
    normalized.startsWith('fe80:') ||
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    normalized.startsWith('ff')
  ) {
    return true;
  }

  return false;
}

export function isRestrictedHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal' ||
    lower === '169.254.169.254'
  ) {
    return true;
  }
  return false;
}

export function validateExternalTargetUrl(rawUrl: string): { valid: true; url: URL } | { valid: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: 'Invalid URL format' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, reason: 'Only http:// and https:// targets are permitted' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'Embedded URL credentials are not permitted' };
  }

  if (isRestrictedHostname(parsed.hostname)) {
    return { valid: false, reason: 'Local, internal, and metadata hostnames are blocked' };
  }

  // If hostname is a raw IP literal, check immediately
  if (/^[0-9.]+$/.test(parsed.hostname) || parsed.hostname.includes(':')) {
    if (isRestrictedIpAddress(parsed.hostname.replace(/^\[|\]$/g, ''))) {
      return { valid: false, reason: 'Private or reserved IP targets are blocked' };
    }
  }

  return { valid: true, url: parsed };
}

