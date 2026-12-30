import { Worker } from 'bullmq';
import { processScanJob, ScanJobPayload } from './processor.js';

const PROOFLAYER_SCAN_QUEUE = 'prooflayer-scans';

async function main() {
  const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6389';
  const parsed = new URL(redisUrl);

  const worker = new Worker<ScanJobPayload>(
    PROOFLAYER_SCAN_QUEUE,
    async (job) => {
      console.log(`[worker] Starting job ${job.id} (${job.data.kind}) for scan ${job.data.scanId}`);
      await processScanJob(job.data);
      console.log(`[worker] Finished job ${job.id} for scan ${job.data.scanId}`);
    },
    {
      connection: {
        host: parsed.hostname,
        port: Number(parsed.port || 6379),
        password: parsed.password || undefined,
        maxRetriesPerRequest: null,
      },
      concurrency: 2,
    },
  );

  worker.on('failed', (job, err) => {
    console.error(`[worker] Job ${job?.id} failed:`, err);
  });

  console.log(`Prooflayer scanning worker connected to ${redisUrl} and listening on queue "${PROOFLAYER_SCAN_QUEUE}"`);

  const shutdown = async () => {
    await worker.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Worker startup failed:', err);
  process.exit(1);
});

