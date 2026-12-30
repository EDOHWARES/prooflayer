import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { prisma } from '@prooflayer/database';
import { CreateApiKeySchema } from '@prooflayer/shared';
import { z } from 'zod';
import { AuditService } from '../../common/audit.service.js';
import { AuthenticatedRequest, AuthGuard, RequireRoles, RolesGuard } from '../../common/auth.guard.js';
import { generateApiKeyToken } from '../../common/crypto.js';
import { ZodValidationPipe } from '../../common/zod.pipe.js';

@Controller('api/api-keys')
@UseGuards(AuthGuard, RolesGuard)
export class ApiKeysController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  async list(@Req() req: AuthenticatedRequest) {
    const keys = await prisma.apiCredential.findMany({
      where: { organizationId: req.auth!.organizationId, revokedAt: null },
      select: {
        id: true,
        name: true,
        prefix: true,
        scopes: true,
        lastUsedAt: true,
        expiresAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    return { apiKeys: keys };
  }

  @Post()
  @RequireRoles('MEMBER', 'ADMIN', 'OWNER')
  async create(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(CreateApiKeySchema)) body: z.infer<typeof CreateApiKeySchema>,
  ) {
    const { rawKey, prefix, keyHash } = generateApiKeyToken();
    const expiresAt = body.expiresInDays
      ? new Date(Date.now() + body.expiresInDays * 24 * 60 * 60 * 1000)
      : null;

    const credential = await prisma.apiCredential.create({
      data: {
        userId: req.auth!.userId,
        organizationId: req.auth!.organizationId,
        name: body.name.trim(),
        prefix,
        keyHash,
        scopes: body.scopes,
        expiresAt,
      },
      select: {
        id: true,
        name: true,
        prefix: true,
        scopes: true,
        expiresAt: true,
        createdAt: true,
      },
    });

    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'API_KEY_CREATED',
      resourceType: 'ApiCredential',
      resourceId: credential.id,
      metadata: { prefix },
    });

    return {
      apiKey: credential,
      plaintextKey: rawKey,
      warning: 'Store this API key securely now. It will not be shown again.',
    };
  }

  @Delete(':id')
  @RequireRoles('MEMBER', 'ADMIN', 'OWNER')
  async revoke(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const existing = await prisma.apiCredential.findFirst({
      where: { id, organizationId: req.auth!.organizationId },
    });
    if (!existing) throw new NotFoundException('API key not found');

    await prisma.apiCredential.update({
      where: { id },
      data: { revokedAt: new Date() },
    });

    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'API_KEY_REVOKED',
      resourceType: 'ApiCredential',
      resourceId: id,
    });

    return { ok: true };
  }
}

