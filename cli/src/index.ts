#!/usr/bin/env node
import { Command } from 'commander';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ProoflayerApiClient } from './client.js';
import { loadCliConfig, loadProjectConfig, saveCliConfig, saveProjectConfig } from './config.js';
import { packageProjectArchive } from './packager.js';

const program = new Command();

program
  .name('prooflayer')
  .description("Prooflayer CLI — Know what's vulnerable. Know how to fix it.")
  .version('1.0.0');

program
  .command('login')
  .description('Authenticate with the Prooflayer cloud platform via API key or email/password')
  .option('--api-url <url>', 'Prooflayer API URL', 'http://localhost:4100')
  .option('--api-key <key>', 'Prooflayer API Key (pl_live_...)')
  .option('--email <email>', 'Account email')
  .option('--password <password>', 'Account password')
  .action(async (opts: { apiUrl: string; apiKey?: string; email?: string; password?: string }) => {
    try {
      if (opts.apiKey) {
        const client = new ProoflayerApiClient({ apiUrl: opts.apiUrl, apiKey: opts.apiKey });
        const me = await client.request<{ user: { email: string }; organization: { name: string } }>('/api/auth/me');
        await saveCliConfig({ apiUrl: opts.apiUrl, apiKey: opts.apiKey, email: me.user.email });
        console.log(`Authenticated as ${me.user.email} (${me.organization.name}) via API key.`);
        return;
      }

      if (!opts.email || !opts.password) {
        console.error('Provide either --api-key or both --email and --password.');
        process.exit(1);
      }

      const client = new ProoflayerApiClient({ apiUrl: opts.apiUrl });
      const res = await client.request<{
        token: string;
        user: { email: string };
        organization: { name: string };
      }>('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: opts.email, password: opts.password }),
      });

      await saveCliConfig({ apiUrl: opts.apiUrl, token: res.token, email: res.user.email });
      console.log(`Authenticated as ${res.user.email} (${res.organization.name}).`);
    } catch (err) {
      console.error('Login failed:', err instanceof Error ? err.message : err);
      process.exit(1);
    }
  });

program
  .command('projects')
  .description('List Prooflayer projects in your organization')
  .action(async () => {
    const cfg = await loadCliConfig();
    const client = new ProoflayerApiClient(cfg);
    const data = await client.request<{
      projects: Array<{ id: string; name: string; _count: { scans: number; securityIssues: number } }>;
    }>('/api/projects');

    if (data.projects.length === 0) {
      console.log('No projects found. Create one with: prooflayer init --create <name>');
      return;
    }

    for (const p of data.projects) {
      console.log(`${p.id}  ${p.name}  (scans: ${p._count.scans}, open issues: ${p._count.securityIssues})`);
    }
  });

program
  .command('init')
  .description('Initialize Prooflayer configuration in the current directory')
  .option('--project <projectId>', 'Existing project ID')
  .option('--create <name>', 'Create a new Prooflayer project and bind it')
  .action(async (opts: { project?: string; create?: string }) => {
    const cfg = await loadCliConfig();
    const client = new ProoflayerApiClient(cfg);
    let projectId = opts.project;
    let projectName = '';

    if (opts.create) {
      const created = await client.request<{ project: { id: string; name: string } }>('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: opts.create }),
      });
      projectId = created.project.id;
      projectName = created.project.name;
    }

    if (!projectId) {
      console.error('Specify --project <id> or --create <name>');
      process.exit(1);
    }

    await saveProjectConfig({ projectId, projectName: projectName || undefined, exclude: [] });
    await writeFile(
      join(process.cwd(), '.prooflayerignore'),
      '# Prooflayer CLI exclusion rules\n.env*\n*.pem\n*.key\nnode_modules\ndist\n.next\n',
      { flag: 'wx' },
    ).catch(() => undefined);

    console.log(`Initialized .prooflayer.json bound to project ${projectId}.`);
  });

program
  .command('scan')
  .description('Package source safely (excluding secrets/env) and trigger a Prooflayer cloud scan')
  .option('--project <projectId>', 'Override project ID')
  .option('--wait', 'Poll until scan finishes and print findings summary', false)
  .action(async (opts: { project?: string; wait: boolean }) => {
    const cfg = await loadCliConfig();
    const projCfg = await loadProjectConfig();
    const projectId = opts.project ?? projCfg?.projectId;
    if (!projectId) {
      console.error('No project configured. Run "prooflayer init --create <name>" or pass --project <id>.');
      process.exit(1);
    }

    const client = new ProoflayerApiClient(cfg);
    console.log('Packaging project archive (excluding .env, private keys, and vendor files)...');
    const pkg = await packageProjectArchive(process.cwd(), projCfg?.exclude ?? []);
    console.log(`Packaged ${pkg.fileCount} files (excluded ${pkg.excludedCount} sensitive/ignored entries).`);

    try {
      const zipBytes = await readFile(pkg.zipPath);
      const uploaded = await client.uploadZip(zipBytes, 'cli-source.zip');
      const triggered = await client.request<{ scan: { id: string; status: string } }>('/api/scans/source', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId,
          sourceType: 'CLI',
          artifactKey: uploaded.artifactKey,
          enableAiEnrichment: true,
        }),
      });

      console.log(`Scan queued: ${triggered.scan.id} (status: ${triggered.scan.status})`);

      if (opts.wait) {
        while (true) {
          await new Promise((r) => setTimeout(r, 2500));
          const detail = await client.request<{
            scan: {
              id: string;
              status: string;
              postureScore: number | null;
              postureGrade: string | null;
              occurrences: Array<{ severity: string; issue: { title: string; filePath?: string; lineStart?: number } }>;
            };
          }>(`/api/scans/${triggered.scan.id}`);

          if (detail.scan.status === 'COMPLETED' || detail.scan.status === 'FAILED') {
            console.log(`\nScan ${detail.scan.id} finished: ${detail.scan.status}`);
            if (detail.scan.postureScore !== null) {
              console.log(`Security Posture: ${detail.scan.postureScore}/100 (Grade ${detail.scan.postureGrade})`);
            }
            console.log(`Findings detected: ${detail.scan.occurrences.length}`);
            for (const occ of detail.scan.occurrences.slice(0, 20)) {
              const loc = occ.issue.filePath ? `${occ.issue.filePath}:${occ.issue.lineStart ?? 1}` : 'global';
              console.log(`  [${occ.severity}] ${occ.issue.title} (${loc})`);
            }
            break;
          }
        }
      }
    } finally {
      await rm(pkg.zipPath, { force: true });
    }
  });

program
  .command('status <scanId>')
  .description('Retrieve status and posture summary for a scan')
  .action(async (scanId: string) => {
    const cfg = await loadCliConfig();
    const client = new ProoflayerApiClient(cfg);
    const { scan } = await client.request<{
      scan: {
        id: string;
        status: string;
        assessmentType: string;
        postureScore: number | null;
        postureGrade: string | null;
        scannerExecutions: Array<{ scannerName: string; status: string; findingsCount: number }>;
      };
    }>(`/api/scans/${scanId}`);

    console.log(`Scan ${scan.id} [${scan.assessmentType}] -> ${scan.status}`);
    if (scan.postureScore !== null) {
      console.log(`Posture: ${scan.postureScore}/100 (Grade ${scan.postureGrade})`);
    }
    for (const ex of scan.scannerExecutions) {
      console.log(`  - ${ex.scannerName}: ${ex.status} (${ex.findingsCount} findings)`);
    }
  });

program
  .command('findings')
  .description('List findings for the current project')
  .option('--project <projectId>', 'Project ID')
  .option('--severity <severity>', 'Filter severity (CRITICAL|HIGH|MEDIUM|LOW|INFO)')
  .action(async (opts: { project?: string; severity?: string }) => {
    const cfg = await loadCliConfig();
    const projCfg = await loadProjectConfig();
    const projectId = opts.project ?? projCfg?.projectId;
    const params = new URLSearchParams();
    if (projectId) params.set('projectId', projectId);
    if (opts.severity) params.set('severity', opts.severity);

    const client = new ProoflayerApiClient(cfg);
    const { findings } = await client.request<{
      findings: Array<{ id: string; severity: string; status: string; title: string; filePath?: string; url?: string }>;
    }>(`/api/findings?${params.toString()}`);

    if (findings.length === 0) {
      console.log('No findings match the current filter.');
      return;
    }

    for (const f of findings) {
      console.log(`[${f.severity}] (${f.status}) ${f.title} — ${f.filePath ?? f.url ?? f.id}`);
    }
  });

program
  .command('report <scanId>')
  .description('Download a detailed scan report (JSON or PDF)')
  .option('--format <format>', 'json or pdf', 'json')
  .option('--out <path>', 'Output file path')
  .action(async (scanId: string, opts: { format: string; out?: string }) => {
    const cfg = await loadCliConfig();
    const client = new ProoflayerApiClient(cfg);
    const ext = opts.format === 'pdf' ? 'pdf' : 'json';
    const outPath = opts.out ?? `prooflayer-report-${scanId}.${ext}`;
    const bytes = await client.downloadBinary(`/api/scans/${scanId}/report.${ext}`);
    await writeFile(outPath, bytes);
    console.log(`Report saved to ${outPath}`);
  });

program.parseAsync(process.argv);

