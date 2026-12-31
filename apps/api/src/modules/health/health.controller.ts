import { Controller, Get } from '@nestjs/common';
import { prisma } from '@prooflayer/database';
import { getGitHubAppConfig, getGitHubAppRequiredEnvVars } from '@prooflayer/scanner-core';
import { QueueService } from '../../common/queue.service.js';

@Controller('api/health')
export class HealthController {
  constructor(private readonly queue: QueueService) {}

  @Get()
  async check() {
    let dbOk = false;
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbOk = true;
    } catch {
      dbOk = false;
    }

    const redisOk = await this.queue.ping();

    return {
      status: dbOk ? 'ok' : 'degraded',
      service: 'prooflayer-api',
      timestamp: new Date().toISOString(),
      dependencies: {
        database: dbOk ? 'connected' : 'disconnected',
        redisQueue: redisOk ? 'connected' : 'disconnected',
      },
      integrations: {
        aiConfigured: Boolean(process.env.AI_PROVIDER && process.env.AI_API_KEY),
        aiProvider: process.env.AI_PROVIDER || null,
        githubOAuthConfigured: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
        githubAppConfigured: Boolean(getGitHubAppConfig()) && getGitHubAppRequiredEnvVars().length === 0,
        zapConfigured: Boolean(process.env.ZAP_API_URL),
        smtpConfigured: Boolean(process.env.SMTP_HOST),
      },
    };
  }
}

