import { createHmac, generateKeyPairSync, verify } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildAppInstallUrl,
  createGitHubAppJwt,
  encryptSensitiveString,
  getGitHubAppConfig,
  getRepositoryMetadata,
  GitHubApiError,
  hasWritePermissions,
  isSameGitHubRepository,
  listAppInstallations,
  listInstallationRepositories,
  listInstallationRepositoriesAllPages,
  listRepositoryBranches,
  listRepositoryBranchesAllPages,
  parseGitHubRepositoryUrl,
  resolveInstallationAccessToken,
  verifyGitHubWebhookSignature,
} from '../src/github-app.js';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

function mockFetchOnce(status: number, body: unknown, headers: Record<string, string> = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers(headers),
      text: async () => JSON.stringify(body),
    })),
  );
}

describe('GitHub App JWT and configuration', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.GITHUB_APP_ID;
    delete process.env.GITHUB_APP_PRIVATE_KEY;
    delete process.env.GITHUB_APP_SLUG;
    delete process.env.GITHUB_APP_CALLBACK_URL;
    delete process.env.API_PUBLIC_URL;
  });

  it('normalizes literal \\n in private keys and reports missing config', () => {
    delete process.env.GITHUB_APP_ID;
    delete process.env.GITHUB_APP_PRIVATE_KEY;
    expect(getGitHubAppConfig()).toBeNull();

    process.env.GITHUB_APP_ID = '12345';
    process.env.GITHUB_APP_PRIVATE_KEY = pem.replace(/\n/g, '\\n');
    expect(getGitHubAppConfig()).toEqual({ appId: '12345', privateKey: pem });
  });

  it('signs a short-lived RS256 JWT with the app ID as issuer', () => {
    const jwt = createGitHubAppJwt({ appId: '4242', privateKey: pem });
    const [headerB64, payloadB64, signatureB64] = jwt.split('.');
    expect(headerB64 && payloadB64 && signatureB64).toBeTruthy();
    const header = JSON.parse(Buffer.from(headerB64!, 'base64url').toString());
    const payload = JSON.parse(Buffer.from(payloadB64!, 'base64url').toString());
    expect(header).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(payload.iss).toBe('4242');
    expect(payload.exp - payload.iat).toBe(600);

    expect(
      verify('RSA-SHA256', Buffer.from(`${headerB64}.${payloadB64}`), publicPem, Buffer.from(signatureB64!, 'base64url')),
    ).toBe(true);
  });

  it('builds an authorization URL with state and callback redirect', () => {
    process.env.GITHUB_APP_SLUG = 'prooflayer-app';
    process.env.API_PUBLIC_URL = 'http://localhost:4100';
    const url = new URL(buildAppInstallUrl('prooflayer-app', 'signed-state'));
    expect(url.pathname).toBe('/apps/prooflayer-app/installations/new');
    expect(url.searchParams.get('state')).toBe('signed-state');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:4100/api/github/callback');
  });
});

describe('GitHub App encrypted credential resolution', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the cached encrypted token without contacting GitHub', async () => {
    const encrypted = encryptSensitiveString('ghs_cached_installation_token');
    const onRefreshed = vi.fn();
    const token = await resolveInstallationAccessToken(
      {
        id: 'inst-row-1',
        installationId: '999',
        encryptedAccessToken: encrypted,
        tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
      { onRefreshed },
    );
    expect(token).toBe('ghs_cached_installation_token');
    expect(onRefreshed).not.toHaveBeenCalled();
  });

  it('mints a fresh installation token when the cached token is expired', async () => {
    mockFetchOnce(201, {
      token: 'ghs_fresh_installation_token',
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      permissions: { contents: 'read', metadata: 'read' },
      repository_selection: 'SELECTED',
    });
    const onRefreshed = vi.fn(async () => undefined);

    const token = await resolveInstallationAccessToken(
      {
        id: 'inst-row-2',
        installationId: '999',
        encryptedAccessToken: encryptSensitiveString('ghs_expired'),
        tokenExpiresAt: new Date(Date.now() - 60_000),
      },
      {
        config: { appId: '123', privateKey: pem },
        onRefreshed,
      },
    );

    expect(token).toBe('ghs_fresh_installation_token');
    expect(onRefreshed).toHaveBeenCalledWith(
      expect.objectContaining({ token: 'ghs_fresh_installation_token' }),
    );
  });

  it('invalidates stored credentials when GitHub reports a revoked installation', async () => {
    mockFetchOnce(404, { message: 'Installation not found' });
    const onInvalidated = vi.fn(async () => undefined);

    await expect(
      resolveInstallationAccessToken(
        {
          id: 'inst-row-3',
          installationId: '999',
          encryptedAccessToken: null,
          tokenExpiresAt: null,
        },
        { config: { appId: '123', privateKey: pem }, onInvalidated },
      ),
    ).rejects.toThrow(/revoked/i);
    expect(onInvalidated).toHaveBeenCalledOnce();
  });
});

describe('GitHub App API helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists installation repositories and handles rate limits with retry-after', async () => {
    mockFetchOnce(
      200,
      {
        total_count: 1,
        repositories: [{ id: 1, full_name: 'acme/private-api', private: true, default_branch: 'develop' }],
      },
      { 'x-ratelimit-remaining': '4999' },
    );
    const result = await listInstallationRepositories('ghs_token');
    expect(result.totalCount).toBe(1);
    expect(result.repositories[0]?.full_name).toBe('acme/private-api');

    mockFetchOnce(429, { message: 'API rate limit exceeded' }, { 'retry-after': '42' });
    await expect(listInstallationRepositories('ghs_token')).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: 42,
      isRateLimit: true,
    });
  });

  it('loads repository metadata and branches, marking 404 as not found', async () => {
    mockFetchOnce(200, { full_name: 'acme/private-api', default_branch: 'main', private: true });
    expect((await getRepositoryMetadata('ghs_token', 'acme', 'private-api')).default_branch).toBe('main');

    mockFetchOnce(200, [{ name: 'main', commit: { sha: 'abc123' }, protected: true }]);
    const branches = await listRepositoryBranches('ghs_token', 'acme', 'private-api');
    expect(branches[0]?.commit.sha).toBe('abc123');

    mockFetchOnce(404, { message: 'Not Found' });
    await expect(getRepositoryMetadata('ghs_token', 'acme', 'hidden')).rejects.toBeInstanceOf(GitHubApiError);
    try {
      await getRepositoryMetadata('ghs_token', 'acme', 'hidden');
    } catch (err) {
      expect((err as GitHubApiError).isNotFound).toBe(true);
    }
  });

  it('validates webhook signatures and rejects write permissions', () => {
    const secret = 'webhook-secret';
    const body = JSON.stringify({ action: 'deleted' });
    const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
    expect(verifyGitHubWebhookSignature(body, signature, secret)).toBe(true);
    expect(verifyGitHubWebhookSignature(body, 'sha256=deadbeef', secret)).toBe(false);
    expect(verifyGitHubWebhookSignature(body, signature, undefined)).toBe(false);

    expect(hasWritePermissions({ contents: 'read', metadata: 'read' })).toBe(false);
    expect(hasWritePermissions({ contents: 'read', issues: 'write', metadata: 'read' })).toBe(true);
  });

  it('parses and compares HTTPS GitHub repository URLs safely', () => {
    expect(parseGitHubRepositoryUrl('https://github.com/Acme/App.git')).toEqual({ owner: 'Acme', repo: 'App' });
    expect(parseGitHubRepositoryUrl('https://evil.example/Acme/App')).toBeNull();
    expect(isSameGitHubRepository('https://github.com/Acme/App', 'https://github.com/acme/app.git')).toBe(true);
    expect(isSameGitHubRepository('https://github.com/Acme/App', 'https://github.com/Acme/Other')).toBe(false);
  });

  it('follows Link header pagination when listing App installations', async () => {
    process.env.GITHUB_APP_ID = '12345';
    process.env.GITHUB_APP_PRIVATE_KEY = pem.replace(/\n/g, '\\n');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ link: '<https://api.github.com/app/installations?per_page=100&page=2>; rel="next"' }),
        text: async () =>
          JSON.stringify([{ id: 101, account: { login: 'EDOHWARES', type: 'User' }, repository_selection: 'ALL' }]),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () =>
          JSON.stringify([{ id: 202, account: { login: 'BAULTIFY', type: 'Organization' }, repository_selection: 'SELECTED' }]),
      });
    vi.stubGlobal('fetch', fetchMock);

    const installations = await listAppInstallations();
    expect(installations.map((i) => i.account.login)).toEqual(['EDOHWARES', 'BAULTIFY']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toContain('/app/installations?per_page=100&page=2');
  });

  it('follows Link header pagination for installation repositories and branches', async () => {
    const repoPage1 = Array.from({ length: 100 }, (_, idx) => ({
      id: idx + 1,
      full_name: `EDOHWARES/repo-${idx + 1}`,
      private: false,
      default_branch: 'main',
    }));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({
          link: '<https://api.github.com/installation/repositories?per_page=100&page=2>; rel="next"',
        }),
        text: async () => JSON.stringify({ total_count: 101, repositories: repoPage1 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () =>
          JSON.stringify({
            total_count: 101,
            repositories: [{ id: 101, full_name: 'BAULTIFY/Bault', private: true, default_branch: 'main' }],
          }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({
          link: '<https://api.github.com/repos/BAULTIFY/Bault/branches?per_page=100&page=2>; rel="next"',
        }),
        text: async () => JSON.stringify([{ name: 'main', commit: { sha: 'a'.repeat(40) }, protected: true }]),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () => JSON.stringify([{ name: 'release', commit: { sha: 'b'.repeat(40) }, protected: false }]),
      });
    vi.stubGlobal('fetch', fetchMock);

    const repos = await listInstallationRepositoriesAllPages('ghs_token');
    expect(repos.totalCount).toBe(101);
    expect(repos.repositories).toHaveLength(101);
    expect(repos.repositories.at(-1)?.full_name).toBe('BAULTIFY/Bault');
    expect(repos.truncated).toBe(false);

    const branches = await listRepositoryBranchesAllPages('ghs_token', 'BAULTIFY', 'Bault');
    expect(branches.branches.map((b) => b.name)).toEqual(['main', 'release']);
    expect(branches.truncated).toBe(false);
  });
});
