import { beforeEach, describe, expect, it, vi } from 'vitest';

const execMock = vi.hoisted(() => ({
  runScannerCommand: vi.fn(),
}));

const fsMock = vi.hoisted(() => ({
  stat: vi.fn(async () => ({ isDirectory: () => true })),
}));

vi.mock('../src/exec.js', () => execMock);
vi.mock('node:fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs/promises')>()),
  stat: fsMock.stat,
}));

import { runSemgrepAdapter } from '../src/scanners/semgrep.js';

const versionResult = {
  found: true,
  exitCode: 0,
  stdout: '1.190.0\n',
  stderr: '',
  timedOut: false,
  durationMs: 12,
};

const sampleJson = JSON.stringify({
  results: [
    {
      check_id: 'python.lang.security.audit.eval-detected.eval-detected',
      path: '/tmp/src/app.py',
      start: { line: 2 },
      end: { line: 2 },
      extra: {
        message: 'Detected eval()',
        severity: 'ERROR',
        lines: 'eval(user_input)',
        metadata: { confidence: 'HIGH' },
      },
    },
  ],
});

function commandResult(overrides: Record<string, unknown> = {}) {
  return {
    found: true,
    exitCode: 0,
    stdout: sampleJson,
    stderr: '',
    timedOut: false,
    durationMs: 1000,
    ...overrides,
  };
}

describe('Semgrep timeout resilience', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    execMock.runScannerCommand.mockReset();
    fsMock.stat.mockResolvedValue({ isDirectory: () => true });
  });

  it('uses the configured timeout and falls back to bundled offline rules when registry rules time out', async () => {
    execMock.runScannerCommand
      .mockResolvedValueOnce(versionResult)
      .mockResolvedValueOnce(commandResult({ timedOut: true, stdout: '', durationMs: 300_000 }))
      .mockResolvedValueOnce(commandResult({ durationMs: 8_000 }));

    const result = await runSemgrepAdapter({ sourceDir: '/tmp/src', timeoutMs: 300_000 });

    expect(result.status).toBe('COMPLETED');
    expect(result.findings).toHaveLength(1);
    expect(result.diagnostic).toContain('bundled offline Semgrep rules');
    expect(result.durationMs).toBe(308_000);
    const primaryCall = execMock.runScannerCommand.mock.calls[1];
    expect(primaryCall[0]).toBe('semgrep');
    expect(primaryCall[1]).toContain('--config');
    expect(primaryCall[1]).toContain('--timeout=5');
    expect(primaryCall[2]).toMatchObject({ timeoutMs: 300_000 });
    expect(execMock.runScannerCommand.mock.calls[2][2]).toMatchObject({ timeoutMs: 120_000 });
  });

  it('reports TIMED_OUT with actionable detail when both attempts time out', async () => {
    execMock.runScannerCommand
      .mockResolvedValueOnce(versionResult)
      .mockResolvedValueOnce(commandResult({ timedOut: true, stdout: '', durationMs: 180_000 }))
      .mockResolvedValueOnce(commandResult({ timedOut: true, stdout: '', durationMs: 60_000 }));

    const result = await runSemgrepAdapter({ sourceDir: '/tmp/src', timeoutMs: 180_000 });
    expect(result.status).toBe('TIMED_OUT');
    expect(result.diagnostic).toContain('180000ms');
    expect(result.diagnostic).toContain('bundled offline rules');
    expect(result.findings).toHaveLength(0);
  });

  it('falls back to offline rules when the Semgrep Registry cannot be reached', async () => {
    execMock.runScannerCommand
      .mockResolvedValueOnce(versionResult)
      .mockResolvedValueOnce(
        commandResult({ exitCode: 2, stdout: '', stderr: 'Failed to fetch rules from Semgrep Registry', durationMs: 4_000 }),
      )
      .mockResolvedValueOnce(commandResult({ durationMs: 9_000 }));

    const result = await runSemgrepAdapter({ sourceDir: '/tmp/src', timeoutMs: 300_000 });
    expect(result.status).toBe('COMPLETED');
    expect(result.findings).toHaveLength(1);
  });

  it('never reports COMPLETED when Semgrep exits non-zero without valid JSON', async () => {
    execMock.runScannerCommand
      .mockResolvedValueOnce(versionResult)
      .mockResolvedValueOnce(commandResult({ exitCode: 7, stdout: '', stderr: 'invalid configuration file', durationMs: 500 }));

    const result = await runSemgrepAdapter({ sourceDir: '/tmp/src', timeoutMs: 300_000 });
    expect(result.status).toBe('FAILED');
    expect(result.diagnostic).toContain('exit');
    expect(result.findings).toHaveLength(0);
  });
});
