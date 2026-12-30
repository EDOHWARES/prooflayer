import { CliConfig } from './config.js';

export class ProoflayerApiClient {
  constructor(private readonly cfg: CliConfig) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = { ...extra };
    if (this.cfg.apiKey) {
      h['X-API-Key'] = this.cfg.apiKey;
    } else if (this.cfg.token) {
      h['Authorization'] = `Bearer ${this.cfg.token}`;
    }
    return h;
  }

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const base = this.cfg.apiUrl.replace(/\/+$/, '');
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: this.headers((init.headers as Record<string, string>) ?? {}),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`API ${res.status}: ${text}`);
    }
    return (await res.json()) as T;
  }

  async uploadZip(zipBytes: Buffer, filename = 'source.zip'): Promise<{ artifactKey: string; sizeBytes: number }> {
    const base = this.cfg.apiUrl.replace(/\/+$/, '');
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(zipBytes)], { type: 'application/zip' }), filename);

    const res = await fetch(`${base}/api/uploads/zip`, {
      method: 'POST',
      headers: this.headers(),
      body: form,
    });

    if (!res.ok) {
      throw new Error(`Upload failed (${res.status}): ${await res.text()}`);
    }
    return (await res.json()) as { artifactKey: string; sizeBytes: number };
  }

  async downloadBinary(path: string): Promise<Buffer> {
    const base = this.cfg.apiUrl.replace(/\/+$/, '');
    const res = await fetch(`${base}${path}`, { headers: this.headers() });
    if (!res.ok) {
      throw new Error(`Download failed (${res.status}): ${await res.text()}`);
    }
    return Buffer.from(await res.arrayBuffer());
  }
}

