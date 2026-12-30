import { describe, expect, it } from 'vitest';
import { isRestrictedIpAddress, redactSecrets, validateExternalTargetUrl } from '../src/security.js';

describe('security utilities', () => {
  it('blocks private, loopback, and metadata IPv4/IPv6 ranges', () => {
    expect(isRestrictedIpAddress('127.0.0.1')).toBe(true);
    expect(isRestrictedIpAddress('10.0.0.5')).toBe(true);
    expect(isRestrictedIpAddress('172.16.4.2')).toBe(true);
    expect(isRestrictedIpAddress('192.168.1.10')).toBe(true);
    expect(isRestrictedIpAddress('169.254.169.254')).toBe(true);
    expect(isRestrictedIpAddress('::1')).toBe(true);
    expect(isRestrictedIpAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isRestrictedIpAddress('93.184.216.34')).toBe(false);
  });

  it('validates external target URLs safely', () => {
    expect(validateExternalTargetUrl('https://example.com/app').valid).toBe(true);
    expect(validateExternalTargetUrl('http://localhost:3000').valid).toBe(false);
    expect(validateExternalTargetUrl('http://169.254.169.254/latest/meta-data').valid).toBe(false);
    expect(validateExternalTargetUrl('file:///etc/passwd').valid).toBe(false);
    expect(validateExternalTargetUrl('https://user:pass@example.com').valid).toBe(false);
  });

  it('redacts sensitive secrets from snippets', () => {
    const raw = `
      const aws = "AKIAIOSFODNN7EXAMPLE";
      const gh = "ghp_1234567890abcdef1234567890abcdef1234";
      const db = "postgresql://admin:superSecretPass99@db.example.com:5432/prod";
    `;
    const redacted = redactSecrets(raw);
    expect(redacted).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(redacted).not.toContain('ghp_1234567890abcdef1234567890abcdef1234');
    expect(redacted).not.toContain('superSecretPass99');
    expect(redacted).toContain('[REDACTED_AWS_KEY]');
    expect(redacted).toContain('[REDACTED_GITHUB_TOKEN]');
    expect(redacted).toContain('[REDACTED_PASSWORD]');
  });
});

