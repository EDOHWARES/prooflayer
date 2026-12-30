import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

export interface ScanJobPayload {
  scanId: string;
  projectId: string;
  organizationId: string;
  kind: 'source' | 'live';
  scanners?: string[];
  enableAiEnrichment: boolean;
  maxPages?: number;
}

export const PROOFLAYER_SCAN_QUEUE = 'prooflayer-scans';

@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly queue: Queue<ScanJobPayload> | null;

  constructor() {
    const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6389';
    if (process.env.DISABLE_QUEUE === 'true') {
      this.queue = null;
    } else {
      const parsed = new URL(redisUrl);
      this.queue = new Queue<ScanJobPayload>(PROOFLAYER_SCAN_QUEUE, {
        connection: {
          host: parsed.hostname,
          port: Number(parsed.port || 6379),
          password: parsed.password || undefined,
          maxRetriesPerRequest: null,
        },
        defaultJobOptions: {
          attempts: 2,
          backoff: { type: 'exponential', delay: 3000 },
          removeOnComplete: 200,
          removeOnFail: 200,
        },
      });
    }
  }

  async enqueueScan(payload: ScanJobPayload): Promise<{ queued: boolean; jobId?: string }> {
    if (!this.queue) {
      return { queued: false };
    }
    const job = await this.queue.add(payload.kind, payload, {
      jobId: `scan-${payload.scanId}`,
    });
    return { queued: true, jobId: job.id };
  }

  async ping(): Promise<boolean> {
    if (!this.queue) return false;
    try {
      const client = (await this.queue.client) as unknown as Redis;
      const pong = await client.ping();
      return pong === 'PONG';
    } catch {
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.queue) {
      await this.queue.close();
    }
  }
}

