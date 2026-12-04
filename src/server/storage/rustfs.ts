import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const LOCAL_RUSTFS_DIR = path.resolve(process.cwd(), '.data', 'rustfs-local');

export interface RustFsObjectMetadata {
  key: string;
  bucket: string;
  sizeBytes: number;
  sha256: string;
  backend: 'rustfs_s3' | 'local_s3_mirror';
  presignedUrl?: string;
}

function getRustFsConfig() {
  const endpoint = process.env.RUSTFS_ENDPOINT;
  const accessKeyId = process.env.RUSTFS_ACCESS_KEY;
  const secretAccessKey = process.env.RUSTFS_SECRET_KEY;
  const bucket = process.env.RUSTFS_BUCKET || 'multiphysics-sim-artifacts';
  const region = process.env.RUSTFS_REGION || 'us-east-1';

  return {
    configured: Boolean(endpoint && accessKeyId && secretAccessKey),
    endpoint,
    accessKeyId,
    secretAccessKey,
    bucket,
    region,
  };
}

let s3Client: S3Client | null = null;
let bucketVerified = false;

function getS3Client(): S3Client | null {
  const cfg = getRustFsConfig();
  if (!cfg.configured || !cfg.endpoint || !cfg.accessKeyId || !cfg.secretAccessKey) {
    return null;
  }
  if (!s3Client) {
    s3Client = new S3Client({
      endpoint: cfg.endpoint,
      region: cfg.region,
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
      forcePathStyle: true,
    });
  }
  return s3Client;
}

async function ensureBucket(client: S3Client, bucket: string) {
  if (bucketVerified) return;
  try {
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
    bucketVerified = true;
  } catch {
    try {
      await client.send(new CreateBucketCommand({ Bucket: bucket }));
      bucketVerified = true;
    } catch (err) {
      console.warn('RustFS CreateBucket check warning:', err);
    }
  }
}

function resolveSafeLocalPath(bucket: string, key: string): string {
  const safeBucket = bucket.replace(/[^a-zA-Z0-9._-]/g, '_');
  const normalizedKey = key.replace(/^\/+/, '').replace(/\.\./g, '_');
  const baseDir = path.resolve(LOCAL_RUSTFS_DIR, safeBucket);
  const fullPath = path.resolve(baseDir, normalizedKey);
  if (!fullPath.startsWith(baseDir + path.sep) && fullPath !== baseDir) {
    throw new Error('Invalid storage key path');
  }
  return fullPath;
}

export async function putObjectToRustFs(
  key: string,
  body: Buffer | string,
  contentType = 'application/octet-stream'
): Promise<RustFsObjectMetadata> {
  const cfg = getRustFsConfig();
  const buffer = typeof body === 'string' ? Buffer.from(body, 'utf-8') : body;
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  const client = getS3Client();
  if (client) {
    try {
      await ensureBucket(client, cfg.bucket);
      await client.send(
        new PutObjectCommand({
          Bucket: cfg.bucket,
          Key: key,
          Body: buffer,
          ContentType: contentType,
          Metadata: { sha256 },
        })
      );
      const presignedUrl = await getSignedUrl(
        client,
        new GetObjectCommand({ Bucket: cfg.bucket, Key: key }),
        { expiresIn: 3600 }
      );
      return {
        key,
        bucket: cfg.bucket,
        sizeBytes: buffer.byteLength,
        sha256,
        backend: 'rustfs_s3',
        presignedUrl,
      };
    } catch (err) {
      console.warn('RustFS S3 unavailable, falling back to local S3 object store:', err);
    }
  }

  const targetPath = resolveSafeLocalPath(cfg.bucket, key);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, buffer);

  return {
    key,
    bucket: cfg.bucket,
    sizeBytes: buffer.byteLength,
    sha256,
    backend: 'local_s3_mirror',
    presignedUrl: `/api/storage/object?key=${encodeURIComponent(key)}`,
  };
}

export async function getObjectFromRustFs(key: string): Promise<{
  buffer: Buffer;
  contentType: string;
  backend: 'rustfs_s3' | 'local_s3_mirror';
} | null> {
  const cfg = getRustFsConfig();
  const client = getS3Client();

  if (client) {
    try {
      const response = await client.send(
        new GetObjectCommand({ Bucket: cfg.bucket, Key: key })
      );
      if (response.Body) {
        const chunks: Uint8Array[] = [];
        const stream = response.Body as AsyncIterable<Uint8Array>;
        for await (const chunk of stream) {
          chunks.push(chunk);
        }
        return {
          buffer: Buffer.concat(chunks),
          contentType: response.ContentType || 'application/octet-stream',
          backend: 'rustfs_s3',
        };
      }
    } catch {
      // Fallback to local mirror
    }
  }

  const targetPath = resolveSafeLocalPath(cfg.bucket, key);
  if (!fs.existsSync(targetPath)) {
    return null;
  }
  return {
    buffer: fs.readFileSync(targetPath),
    contentType: key.endsWith('.json') ? 'application/json' : 'application/octet-stream',
    backend: 'local_s3_mirror',
  };
}

export function getStorageStatus() {
  const cfg = getRustFsConfig();
  return {
    configured: cfg.configured,
    endpoint: cfg.endpoint || 'local-s3-mirror://.data/rustfs-local',
    bucket: cfg.bucket,
    region: cfg.region,
  };
}
