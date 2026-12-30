import { Injectable } from '@nestjs/common';
import { Prisma, prisma } from '@prooflayer/database';

@Injectable()
export class AuditService {
  async log(params: {
    organizationId: string;
    userId?: string;
    action: string;
    resourceType: string;
    resourceId?: string;
    metadata?: Record<string, unknown>;
    ipAddress?: string;
  }): Promise<void> {
    try {
      await prisma.auditLog.create({
        data: {
          organizationId: params.organizationId,
          userId: params.userId,
          action: params.action,
          resourceType: params.resourceType,
          resourceId: params.resourceId,
          metadata: (params.metadata ?? {}) as Prisma.InputJsonValue,
          ipAddress: params.ipAddress,
        },
      });
    } catch (err) {
      console.error('Audit log write failed:', err);
    }
  }
}

