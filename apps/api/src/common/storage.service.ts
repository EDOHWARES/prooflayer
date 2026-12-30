import { Injectable } from '@nestjs/common';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

@Injectable()
export class StorageService {
  private readonly s3: S3Client | null;
  private readonly bucket: string;
  private readonly fallbackDir = join(tmpdir(), 'prooflayer-artifacts');
  private bucketEnsured = false;

  constructor() {
    this.bucket = process.env.S3_BUCKET ?? 'prooflayer-artifacts';
    if (process.env.S3_ENDPOINT) {
      this.s3 = new S3Client({
        endpoint: process.env.S3_ENDPOINT,
        region: process.env.S3_REGION ?? 'us-east-1',
        credentials: {
          accessKeyId: process.env.S3_ACCESS_KEY ?? 'prooflayer_minio',
          secretAccessKey: process.env.S3_SECRET_KEY ?? 'prooflayer_minio_secret_dev',
        },
        forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
      });
    } else {
      this.s3 = null;
    }
  }

  private async ensureBucket(): Promise<void> {
    if (!this.s3 || this.bucketEnsured) return;
    let lastError: unknown;
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        await this.s3.send(new HeadBucketCommand({ Bucket: this.bucket }));
        this.bucketEnsured = true;
        return;
      } catch (headErr) {
        lastError = headErr;
        try {
          await this.s3.send(new CreateBucketCommand({ Bucket: this.bucket }));
          this.bucketEnsured = true;
          return;
        } catch (createErr) {
          lastError = createErr;
          await new Promise((r) => setTimeout(r, 500));
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error('S3 bucket unavailable');
  }

  async putArtifact(key: string, data: Buffer, contentType = 'application/zip'): Promise<{ backend: 's3' | 'local'; key: string }> {
    if (this.s3) {
      try {
        await this.ensureBucket();
        await this.s3.send(
          new PutObjectCommand({
            Bucket: this.bucket,
            Key: key,
            Body: data,
            ContentType: contentType,
          }),
        );
        return { backend: 's3', key };
      } catch (err) {
        console.warn('S3 artifact upload failed, falling back to local artifact store:', err);
      }
    }

    const filePath = join(this.fallbackDir, key);
    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(filePath, data, { mode: 0o600 });
    return { backend: 'local', key };
  }

  async getArtifactBuffer(key: string): Promise<Buffer> {
    if (this.s3) {
      try {
        const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
        if (res.Body) {
          const bytes = await res.Body.transformToByteArray();
          return Buffer.from(bytes);
        }
      } catch {
        // Check local fallback if stored locally
      }
    }
    return readFile(join(this.fallbackDir, key));
  }

  async deleteArtifact(key: string): Promise<void> {
    if (this.s3) {
      try {
        await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
      } catch {
        // ignore missing object
      }
    }
    await rm(join(this.fallbackDir, key), { force: true });
  }
}

