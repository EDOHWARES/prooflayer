import { spawn } from 'node:child_process';

export interface CliExecResult {
  found: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

export async function runScannerCommand(
  command: string,
  args: string[],
  options: { cwd?: string; timeoutMs?: number } = {},
): Promise<CliExecResult> {
  const start = Date.now();
  const timeoutMs = options.timeoutMs ?? 90_000;

  return new Promise<CliExecResult>((resolve) => {
    let child;
    try {
      child = spawn(command, args, {
        cwd: options.cwd,
        shell: false,
        env: {
          PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
          HOME: process.env.HOME ?? '/tmp',
          LANG: 'C.UTF-8',
        },
        // Run in its own process group so a timeout terminates the scanner and any
        // child processes it spawned (e.g. Semgrep's Python core), not just the wrapper.
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      resolve({
        found: false,
        exitCode: null,
        stdout: '',
        stderr: `Command ${command} could not be spawned`,
        timedOut: false,
        durationMs: Date.now() - start,
      });
      return;
    }

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const killProcessTree = () => {
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
          return;
        } catch {
          // Fall through to killing the direct child only.
        }
      }
      child.kill('SIGKILL');
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree();
    }, timeoutMs);

    // If a stray descendant keeps the inherited stdio pipes open after SIGKILL,
    // resolve with the timeout result instead of hanging the scan indefinitely.
    const forceResolveTimer = setTimeout(() => {
      if (timedOut) {
        clearTimeout(timer);
        resolve({
          found: true,
          exitCode: null,
          stdout,
          stderr: `${stderr}${stderr ? '\n' : ''}Command ${command} did not exit after timeout; terminated process group.`,
          timedOut: true,
          durationMs: Date.now() - start,
        });
      }
    }, timeoutMs + 2_000);
    forceResolveTimer.unref?.();

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < 10 * 1024 * 1024) {
        stdout += chunk.toString('utf8');
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 512 * 1024) {
        stderr += chunk.toString('utf8');
      }
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      clearTimeout(forceResolveTimer);
      resolve({
        found: err.code !== 'ENOENT',
        exitCode: null,
        stdout,
        stderr: err.message,
        timedOut,
        durationMs: Date.now() - start,
      });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      clearTimeout(forceResolveTimer);
      resolve({
        found: true,
        exitCode: code,
        stdout,
        stderr,
        timedOut,
        durationMs: Date.now() - start,
      });
    });
  });
}

