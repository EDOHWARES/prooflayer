import { spawn } from 'node:child_process';

export interface GitCloneResult {
  commitSha: string;
  branch: string;
}

export function validateGitHubRepoUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com') {
    throw new Error('Only https://github.com repositories are supported');
  }
  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length < 2) {
    throw new Error('Repository URL must include owner and repository name');
  }
  return parsed;
}

function runGit(args: string[], cwd?: string, timeoutMs = 60_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, {
      cwd,
      shell: false,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_ASKPASS: 'echo',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Git command timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString();
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString();
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`Git exited with code ${code}: ${stderr.replace(/x-access-token:[^@]+@/g, 'x-access-token:[REDACTED]@')}`));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

export async function cloneGitHubRepository(options: {
  repositoryUrl: string;
  branch?: string;
  destDir: string;
  accessToken?: string;
}): Promise<GitCloneResult> {
  const parsed = validateGitHubRepoUrl(options.repositoryUrl);
  let cloneUrl = `https://github.com${parsed.pathname}`;
  if (!cloneUrl.endsWith('.git')) {
    cloneUrl += '.git';
  }
  if (options.accessToken) {
    cloneUrl = `https://x-access-token:${encodeURIComponent(options.accessToken)}@github.com${parsed.pathname}${parsed.pathname.endsWith('.git') ? '' : '.git'}`;
  }

  const branch = options.branch || 'main';
  const args = ['clone', '--depth', '1', '--single-branch'];
  if (options.branch) {
    args.push('--branch', branch);
  }
  args.push(cloneUrl, options.destDir);

  await runGit(args);
  const commitSha = await runGit(['rev-parse', 'HEAD'], options.destDir);
  const activeBranch = await runGit(['rev-parse', '--abbrev-ref', 'HEAD'], options.destDir);

  return {
    commitSha,
    branch: activeBranch || branch,
  };
}

