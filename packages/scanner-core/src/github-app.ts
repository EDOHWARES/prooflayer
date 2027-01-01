import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  createSign,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { redactSecrets } from '@prooflayer/shared';

const GITHUB_API_BASE = 'https://api.github.com';

export interface GitHubAppConfig {
  appId: string;
  privateKey: string;
}

export interface GitHubInstallationInfo {
  id: number;
  account: {
    login: string;
    type: string;
    avatar_url: string | null;
    html_url: string | null;
  };
  html_url: string;
  suspended_at: string | null;
  repository_selection: 'ALL' | 'SELECTED';
  permissions: Record<string, string>;
  target_type?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface GitHubInstallationToken {
  token: string;
  expires_at: string;
  permissions: Record<string, string>;
  repository_selection: 'ALL' | 'SELECTED';
}

export interface GitHubRepoSummary {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  html_url: string;
  default_branch: string;
  description: string | null;
  updated_at: string | null;
  owner: { login: string; type: string; avatar_url?: string | null };
  archived?: boolean;
  disabled?: boolean;
}

export interface GitHubBranch {
  name: string;
  commit: { sha: string };
  protected: boolean;
}

export class GitHubApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'GitHubApiError';
  }

  get isRateLimit(): boolean {
    return this.status === 429 || (this.status === 403 && this.retryAfterSeconds !== undefined);
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }
}

function getEncryptionKeyBuffer(): Buffer {
  const hex = process.env.ENCRYPTION_KEY ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  return Buffer.from(hex.slice(0, 64).padEnd(64, '0'), 'hex');
}

/** AES-256-GCM encryption shared by API and worker for GitHub installation tokens. */
export function encryptSensitiveString(plaintext: string): string {
  const iv = randomBytes(12);
  const key = getEncryptionKeyBuffer();
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

/** AES-256-GCM decryption shared by API and worker for GitHub installation tokens. */
export function decryptSensitiveString(payload: string): string {
  const [ivHex, tagHex, dataHex] = payload.split(':');
  if (!ivHex || !tagHex || !dataHex) {
    throw new Error('Invalid encrypted payload format');
  }
  const key = getEncryptionKeyBuffer();
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
  return decrypted.toString('utf8');
}

export function getGitHubAppConfig(): GitHubAppConfig | null {
  const appId = process.env.GITHUB_APP_ID?.trim();
  const rawKey = process.env.GITHUB_APP_PRIVATE_KEY?.trim();
  if (!appId || !rawKey) return null;
  // Environment variables frequently store PEM keys with literal "\n" sequences.
  const privateKey = rawKey.replace(/\\n/g, '\n');
  if (!privateKey.includes('PRIVATE KEY')) return null;
  return { appId, privateKey };
}

export function getGitHubAppRequiredEnvVars(): string[] {
  const required = ['GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY', 'GITHUB_APP_SLUG'];
  return required.filter((name) => !process.env[name]?.trim());
}

export function getGitHubAppCallbackUrl(): string {
  const explicit = process.env.GITHUB_APP_CALLBACK_URL?.trim();
  if (explicit) return explicit;
  const apiUrl = (process.env.API_PUBLIC_URL ?? 'http://localhost:4100').replace(/\/$/, '');
  return `${apiUrl}/api/github/callback`;
}

export function buildAppInstallUrl(slug: string, state: string): string {
  const url = new URL(`https://github.com/apps/${encodeURIComponent(slug)}/installations/new`);
  url.searchParams.set('state', state);
  url.searchParams.set('redirect_uri', getGitHubAppCallbackUrl());
  return url.toString();
}

function base64Url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

/** Creates a short-lived (9 minute) RS256 JWT signed with the GitHub App private key. */
export function createGitHubAppJwt(config: GitHubAppConfig | null = getGitHubAppConfig()): string {
  if (!config) {
    throw new Error('GitHub App is not configured (GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY required)');
  }
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64Url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: config.appId }));
  const signingInput = `${header}.${payload}`;
  const signature = createSign('RSA-SHA256').update(signingInput).sign(config.privateKey);
  return `${signingInput}.${base64Url(signature)}`;
}

interface GithubRequestOptions {
  token: string;
  method?: string;
  body?: unknown;
}

interface GithubResponse<T> {
  data: T;
  headers: Headers;
}

async function githubRequestWithMeta<T>(path: string, options: GithubRequestOptions): Promise<GithubResponse<T>> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${options.token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'Prooflayer-GitHub-App',
  };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(`${GITHUB_API_BASE}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new GitHubApiError('Unable to reach GitHub API. Please try again shortly.', 503);
  }

  const rawText = await res.text();
  let parsed: unknown = {};
  try {
    parsed = JSON.parse(rawText);
  } catch {
    // non-JSON response
  }

  if (!res.ok) {
    const parsedError = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as Record<string, unknown>;
    const retryAfterHeader = Number(res.headers.get('retry-after') ?? 0);
    const resetUnix = Number(res.headers.get('x-ratelimit-reset') ?? 0);
    const retryAfterSeconds =
      retryAfterHeader > 0
        ? retryAfterHeader
        : res.headers.get('x-ratelimit-remaining') === '0' && resetUnix > 0
          ? Math.max(1, Math.ceil((resetUnix * 1000 - Date.now()) / 1000))
          : res.status === 429 || res.status === 403
            ? 60
            : undefined;
    const rawMessage =
      typeof parsedError.message === 'string' ? parsedError.message : `GitHub API error (${res.status})`;
    const message =
      retryAfterSeconds !== undefined && (res.status === 429 || res.status === 403)
        ? `GitHub API rate limit reached. Retry after ${retryAfterSeconds}s.`
        : redactSecrets(rawMessage);
    throw new GitHubApiError(message, res.status, retryAfterSeconds);
  }

  return { data: parsed as T, headers: res.headers };
}

async function githubRequest<T>(path: string, options: GithubRequestOptions): Promise<T> {
  return (await githubRequestWithMeta<T>(path, options)).data;
}

/** Extracts the rel="next" URL from a GitHub Link header (absolute or relative). */
function parseNextLink(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(',')) {
    const match = /<([^>]+)>\s*;\s*rel="?next"?/i.exec(part.trim());
    if (match?.[1]) return match[1];
  }
  return null;
}

async function paginate<T extends unknown[]>(
  firstPath: string,
  options: { token: string; maxPages: number },
): Promise<{ items: T; pagesFetched: number; truncated: boolean }> {
  const items: unknown[] = [];
  let next: string | null = firstPath;
  let pagesFetched = 0;

  while (next && pagesFetched < options.maxPages) {
    const path: string = next.startsWith('https://api.github.com')
      ? next.slice('https://api.github.com'.length)
      : next;
    const res: GithubResponse<unknown[]> = await githubRequestWithMeta<unknown[]>(path, { token: options.token });
    pagesFetched += 1;
    if (!Array.isArray(res.data)) break;
    items.push(...res.data);
    const nextLink = parseNextLink(res.headers.get('link'));
    next = nextLink ? nextLink : res.data.length === 100 ? `${path}${path.includes('?') ? '&' : '?'}page=${pagesFetched + 1}` : null;
  }

  return {
    items: items as T,
    pagesFetched,
    truncated: Boolean(next),
  };
}

export async function getGitHubAppInfo(
  config: GitHubAppConfig | null = getGitHubAppConfig(),
): Promise<{ slug: string; name: string; html_url: string; permissions: Record<string, string> }> {
  return githubRequest('/app', { token: createGitHubAppJwt(config) });
}

/**
 * Lists GitHub App installations using the App JWT.
 * Server-side only: this returns installations across ALL GitHub accounts that
 * installed the App, so callers MUST filter to installations already bound to
 * the authenticated Prooflayer organization before exposing any data.
 */
export async function listAppInstallations(
  config: GitHubAppConfig | null = getGitHubAppConfig(),
  options: { maxPages?: number } = {},
): Promise<GitHubInstallationInfo[]> {
  const maxPages = Math.max(1, Math.min(20, options.maxPages ?? 10));
  const token = createGitHubAppJwt(config);
  const result = await paginate<GitHubInstallationInfo[]>(`/app/installations?per_page=100`, { token, maxPages });
  return result.items;
}

export async function getInstallation(
  installationId: string,
  config: GitHubAppConfig | null = getGitHubAppConfig(),
): Promise<GitHubInstallationInfo> {
  return githubRequest<GitHubInstallationInfo>(`/app/installations/${encodeURIComponent(installationId)}`, {
    token: createGitHubAppJwt(config),
  });
}

export async function createInstallationAccessToken(
  installationId: string,
  config: GitHubAppConfig | null = getGitHubAppConfig(),
): Promise<GitHubInstallationToken> {
  return githubRequest<GitHubInstallationToken>(
    `/app/installations/${encodeURIComponent(installationId)}/access_tokens`,
    { token: createGitHubAppJwt(config), method: 'POST' },
  );
}

export interface StoredInstallationCredentials {
  id: string;
  installationId: string;
  encryptedAccessToken: string | null;
  tokenExpiresAt: Date | null;
}

const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;

/**
 * Returns a cached encrypted installation token, or mints a fresh short-lived one
 * via the GitHub App private key. Shared by the API and worker so both use the
 * same encrypted credential store and the same exact commit SHA clone path.
 */
export async function resolveInstallationAccessToken(
  installation: StoredInstallationCredentials,
  options: {
    onInvalidated?: () => Promise<void>;
    onRefreshed?: (token: GitHubInstallationToken) => Promise<void>;
    config?: GitHubAppConfig | null;
  } = {},
): Promise<string> {
  if (
    installation.encryptedAccessToken &&
    installation.tokenExpiresAt &&
    installation.tokenExpiresAt.getTime() > Date.now() + TOKEN_REFRESH_BUFFER_MS
  ) {
    return decryptSensitiveString(installation.encryptedAccessToken);
  }

  try {
    const issued = await createInstallationAccessToken(installation.installationId, options.config);
    await options.onRefreshed?.(issued);
    return issued.token;
  } catch (err) {
    if (err instanceof GitHubApiError && err.isNotFound) {
      await options.onInvalidated?.();
      throw new GitHubApiError(
        'GitHub installation was revoked. Reconnect GitHub to scan private repositories.',
        403,
      );
    }
    throw err;
  }
}

/** Validates a GitHub webhook payload against the X-Hub-Signature-256 header. */
export function verifyGitHubWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  secret: string | undefined,
): boolean {
  if (!signatureHeader || !secret) return false;
  const expected = `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  const provided = Buffer.from(signatureHeader);
  const expectedBuf = Buffer.from(expected);
  if (provided.length !== expectedBuf.length) return false;
  return timingSafeEqual(provided, expectedBuf);
}

export function hasWritePermissions(permissions: Record<string, string> | null | undefined): boolean {
  if (!permissions) return false;
  return Object.values(permissions).some((level) =>
    ['write', 'admin', 'maintain', 'triage'].includes(level.toLowerCase()),
  );
}

export async function revokeInstallationToken(installationToken: string): Promise<void> {
  try {
    await githubRequest<Record<string, unknown>>('/installation/token', {
      token: installationToken,
      method: 'DELETE',
    });
  } catch (err) {
    if (err instanceof GitHubApiError && (err.status === 401 || err.status === 404)) return;
    throw err;
  }
}

export async function listInstallationRepositories(
  accessToken: string,
  options: { page?: number; perPage?: number } = {},
): Promise<{ repositories: GitHubRepoSummary[]; totalCount: number }> {
  const page = Math.max(1, Math.min(10, options.page ?? 1));
  const perPage = Math.max(1, Math.min(100, options.perPage ?? 100));
  const data = await githubRequest<{ repositories: GitHubRepoSummary[]; total_count: number }>(
    `/installation/repositories?per_page=${perPage}&page=${page}`,
    { token: accessToken },
  );
  return { repositories: data.repositories ?? [], totalCount: data.total_count ?? 0 };
}

/**
 * Retrieves every repository visible to an installation, following GitHub's
 * Link header pagination (not just the first 100 or 10 pages).
 */
export async function listInstallationRepositoriesAllPages(
  accessToken: string,
  options: { maxPages?: number } = {},
): Promise<{ repositories: GitHubRepoSummary[]; totalCount: number; pagesFetched: number; truncated: boolean }> {
  const maxPages = Math.max(1, Math.min(30, options.maxPages ?? 20));
  const repositories: GitHubRepoSummary[] = [];
  let next: string | null = '/installation/repositories?per_page=100';
  let pagesFetched = 0;
  let totalCount = 0;

  while (next && pagesFetched < maxPages) {
    const path: string = next.startsWith('https://api.github.com') ? next.slice('https://api.github.com'.length) : next;
    const res: GithubResponse<{ repositories?: GitHubRepoSummary[]; total_count?: number }> =
      await githubRequestWithMeta<{ repositories?: GitHubRepoSummary[]; total_count?: number }>(path, {
        token: accessToken,
      });
    pagesFetched += 1;
    const pageRepos: GitHubRepoSummary[] = res.data.repositories ?? [];
    totalCount = res.data.total_count ?? totalCount;
    repositories.push(...pageRepos);
    const nextLink = parseNextLink(res.headers.get('link'));
    next = nextLink
      ? nextLink
      : pageRepos.length === 100
        ? `${path}${path.includes('?') ? '&' : '?'}page=${pagesFetched + 1}`
        : null;
    if (totalCount > 0 && repositories.length >= totalCount) next = null;
  }

  return { repositories, totalCount, pagesFetched, truncated: Boolean(next) };
}

export async function listRepositoryBranches(
  accessToken: string,
  owner: string,
  repo: string,
  options: { page?: number; perPage?: number } = {},
): Promise<GitHubBranch[]> {
  const page = Math.max(1, Math.min(10, options.page ?? 1));
  const perPage = Math.max(1, Math.min(100, options.perPage ?? 100));
  return githubRequest<GitHubBranch[]>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=${perPage}&page=${page}`,
    { token: accessToken },
  );
}

/** Loads branches across all GitHub pagination pages, with a safety cap. */
export async function listRepositoryBranchesAllPages(
  accessToken: string,
  owner: string,
  repo: string,
  options: { maxPages?: number } = {},
): Promise<{ branches: GitHubBranch[]; truncated: boolean }> {
  const result = await paginate<GitHubBranch[]>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100`,
    { token: accessToken, maxPages: Math.max(1, Math.min(20, options.maxPages ?? 10)) },
  );
  return { branches: result.items, truncated: result.truncated };
}

export async function getRepositoryMetadata(
  accessToken: string,
  owner: string,
  repo: string,
): Promise<GitHubRepoSummary> {
  return githubRequest<GitHubRepoSummary>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    { token: accessToken },
  );
}

export function parseGitHubRepositoryUrl(rawUrl: string): { owner: string; repo: string } | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com') return null;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    const owner = parts[0]!;
    const repo = parts[1]!.replace(/\.git$/i, '');
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return null;
    return { owner, repo };
  } catch {
    return null;
  }
}

export function isSameGitHubRepository(a: string, b: string): boolean {
  const left = parseGitHubRepositoryUrl(a);
  const right = parseGitHubRepositoryUrl(b);
  if (!left || !right) return false;
  return left.owner.toLowerCase() === right.owner.toLowerCase() && left.repo.toLowerCase() === right.repo.toLowerCase();
}
