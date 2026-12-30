import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runProoflayerStaticAdapter } from '../src/scanners/prooflayer-static.js';

describe('@prooflayer/scanner-adapters', () => {
  it('detects real SQL injection, command exec, and secret patterns in JS/TS files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pl-static-test-'));
    try {
      await mkdir(join(dir, 'src'), { recursive: true });
      await writeFile(
        join(dir, 'src/vuln.ts'),
        [
          'import { exec } from "node:child_process";',
          'const awsKey = "AKIAIOSFODNN7EXAMPLE";',
          'export async function badQuery(db: any, userId: string) {',
          '  return db.query(`SELECT * FROM users WHERE id = ${userId}`);',
          '}',
          'export function badExec(arg: string) { exec(`ls ${arg}`); }',
        ].join('\n'),
      );
      await writeFile(join(dir, 'Dockerfile'), 'FROM node:22-alpine\nWORKDIR /app\nCMD ["node", "index.js"]\n');

      const result = await runProoflayerStaticAdapter({ sourceDir: dir });
      expect(result.status).toBe('COMPLETED');
      const ruleIds = result.findings.map((f) => f.ruleId);
      expect(ruleIds).toContain('pl-sec-aws-access-key');
      expect(ruleIds).toContain('pl-db-raw-sql-interpolation');
      expect(ruleIds).toContain('pl-api-cmd-exec-interpolation');
      expect(ruleIds).toContain('pl-infra-docker-root-user');

      // Confirm secret is redacted in stored snippet/evidence
      const secretFinding = result.findings.find((f) => f.ruleId === 'pl-sec-aws-access-key');
      expect(secretFinding?.codeSnippetRedacted).toContain('[REDACTED_AWS_KEY]');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

