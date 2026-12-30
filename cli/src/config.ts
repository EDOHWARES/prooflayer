import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface CliConfig {
  apiUrl: string;
  token?: string;
  apiKey?: string;
  email?: string;
}

export interface ProjectConfig {
  projectId: string;
  projectName?: string;
  exclude?: string[];
}

const GLOBAL_DIR = join(homedir(), '.prooflayer');
const GLOBAL_CONFIG_PATH = join(GLOBAL_DIR, 'config.json');

export async function loadCliConfig(): Promise<CliConfig> {
  try {
    const raw = await readFile(GLOBAL_CONFIG_PATH, 'utf8');
    return JSON.parse(raw) as CliConfig;
  } catch {
    return { apiUrl: process.env.PROOFLAYER_API_URL ?? 'http://localhost:4100' };
  }
}

export async function saveCliConfig(cfg: CliConfig): Promise<void> {
  await mkdir(GLOBAL_DIR, { recursive: true, mode: 0o700 });
  await writeFile(GLOBAL_CONFIG_PATH, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  await chmod(GLOBAL_CONFIG_PATH, 0o600);
}

export async function loadProjectConfig(cwd = process.cwd()): Promise<ProjectConfig | null> {
  try {
    const raw = await readFile(join(cwd, '.prooflayer.json'), 'utf8');
    return JSON.parse(raw) as ProjectConfig;
  } catch {
    return null;
  }
}

export async function saveProjectConfig(cfg: ProjectConfig, cwd = process.cwd()): Promise<void> {
  await writeFile(join(cwd, '.prooflayer.json'), JSON.stringify(cfg, null, 2));
}

