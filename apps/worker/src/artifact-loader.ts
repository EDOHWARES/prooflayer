import { DeleteObjectCommand, GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { parseUploadArtifactKey, UnsafeArchiveError } from '@prooflayer/scanner-core';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

export async function downloadArtifactBytes(artifactKey: string): Promise<Buffer> {
  if (!parseUploadArtifactKey(artifactKey)) {
    throw new UnsafeArchiveError('Invalid archive artifact key');
  }
  const fallbackDir = resolve(tmpdir(), 'prooflayer-artifacts');
  const localPath = resolve(fallbackDir, artifactKey);
  if (!localPath.startsWith(fallbackDir + sep)) {
    throw new UnsafeArchiveError('Invalid archive artifact path');
  }
  const endpoint = process.env.S3_ENDPOINT;
  const bucket = process.env.S3_BUCKET ?? 'prooflayer-artifacts';
  if (endpoint) {
    try {
      const s3 = new S3Client({
        endpoint,
        region: process.env.S3_REGION ?? 'us-east-1',
        credentials: {
          accessKeyId: process.env.S3_ACCESS_KEY ?? 'prooflayer_minio',
          secretAccessKey: process.env.S3_SECRET_KEY ?? 'prooflayer_minio_secret_dev',
        },
        forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
      });
      for (let attempt = 0; attempt < 5; attempt++) {
        const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: artifactKey }));
        if (res.Body) {
          const arr = await res.Body.transformToByteArray();
          return Buffer.from(arr);
        }
        await new Promise((r) => setTimeout(r, 300));
      }
    } catch {
      // Fall through to local fallback store
    }
  }
  return readFile(localPath);
}

export async function deleteUploadArtifact(artifactKey: string): Promise<void> {
  if (!parseUploadArtifactKey(artifactKey)) {
    throw new UnsafeArchiveError('Invalid archive artifact key');
  }
  const fallbackDir = resolve(tmpdir(), 'prooflayer-artifacts');
  const localPath = resolve(fallbackDir, artifactKey);
  if (!localPath.startsWith(fallbackDir + sep)) {
    throw new UnsafeArchiveError('Invalid archive artifact path');
  }

  const endpoint = process.env.S3_ENDPOINT;
  if (endpoint) {
    try {
      const s3 = new S3Client({
        endpoint,
        region: process.env.S3_REGION ?? 'us-east-1',
        credentials: {
          accessKeyId: process.env.S3_ACCESS_KEY ?? 'prooflayer_minio',
          secretAccessKey: process.env.S3_SECRET_KEY ?? 'prooflayer_minio_secret_dev',
        },
        forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
      });
      await s3.send(
        new DeleteObjectCommand({
          Bucket: process.env.S3_BUCKET ?? 'prooflayer-artifacts',
          Key: artifactKey,
        }),
      );
    } catch {
      // Still remove any local fallback copy below.
    }
  }
  await rm(localPath, { force: true });
}

