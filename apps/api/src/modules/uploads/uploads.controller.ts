import {
  BadRequestException,
  Controller,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { createHash, randomBytes } from 'node:crypto';
import type { Express } from 'express';
import multer from 'multer';
import { resolveArchiveLimits, UnsafeArchiveError, validateZipBuffer } from '@prooflayer/scanner-core';
import { AuditService } from '../../common/audit.service.js';
import { AuthenticatedRequest, AuthGuard, RequireRoles, RolesGuard } from '../../common/auth.guard.js';
import { StorageService } from '../../common/storage.service.js';

const ARCHIVE_LIMITS = resolveArchiveLimits();

@Controller('api/uploads')
@UseGuards(AuthGuard, RolesGuard)
export class UploadsController {
  constructor(
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  @Post('zip')
  @RequireRoles('MEMBER', 'ADMIN', 'OWNER')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: multer.memoryStorage(),
      limits: { fileSize: ARCHIVE_LIMITS.maxCompressedBytes, files: 1 },
    }),
  )
  async uploadZip(@Req() req: AuthenticatedRequest, @UploadedFile() file?: Express.Multer.File) {
    if (!file || !file.buffer?.length) {
      throw new BadRequestException('A ZIP archive file is required in field "file"');
    }

    // Verify ZIP magic bytes (PK\x03\x04 or empty archive PK\x05\x06)
    const isZipMagic =
      file.buffer.length >= 4 &&
      file.buffer[0] === 0x50 &&
      file.buffer[1] === 0x4b &&
      (file.buffer[2] === 0x03 || file.buffer[2] === 0x05);

    if (!isZipMagic) {
      throw new BadRequestException('Uploaded file does not have a valid ZIP signature');
    }

    try {
      await validateZipBuffer(file.buffer, ARCHIVE_LIMITS);
    } catch (err) {
      if (err instanceof UnsafeArchiveError) {
        throw new BadRequestException(err.message);
      }
      throw err;
    }

    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const artifactKey = `uploads/${req.auth!.organizationId}/${Date.now()}-${randomBytes(6).toString('hex')}.zip`;

    const stored = await this.storage.putArtifact(artifactKey, file.buffer, 'application/zip');

    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'ZIP_ARTIFACT_UPLOADED',
      resourceType: 'Artifact',
      resourceId: artifactKey,
      metadata: {
        originalName: file.originalname,
        sizeBytes: file.size,
        sha256,
        storageBackend: stored.backend,
      },
    });

    return {
      artifactKey,
      sizeBytes: file.size,
      sha256,
      storageBackend: stored.backend,
    };
  }
}

