import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { config } from './config.js';
import { bad } from './http.js';

export function ensureUploadDir(): void {
  if (s3Enabled()) return;
  fs.mkdirSync(config.uploadDir, { recursive: true });
}

type ImageType = { ext: string; mime: string };

export function detectImage(buf: Buffer): ImageType | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return { ext: 'png', mime: 'image/png' };
  if (
    buf.length > 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  )
    return { ext: 'webp', mime: 'image/webp' };
  return null;
}

// ---------------------------------------------------------------------------
// Storage backend selection
// ---------------------------------------------------------------------------
interface S3Config {
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  endpoint: string;
  region: string;
}

export function s3Config(): S3Config | null {
  const bucket =
    process.env.BUCKET ||
    process.env.AWS_S3_BUCKET_NAME ||
    process.env.AWS_BUCKET ||
    process.env.S3_BUCKET ||
    process.env.STORAGE_S3_BUCKET;
  const accessKeyId =
    process.env.ACCESS_KEY_ID ||
    process.env.AWS_ACCESS_KEY_ID ||
    process.env.S3_ACCESS_KEY_ID ||
    process.env.STORAGE_S3_ACCESS_KEY_ID;
  const secretAccessKey =
    process.env.SECRET_ACCESS_KEY ||
    process.env.AWS_SECRET_ACCESS_KEY ||
    process.env.S3_SECRET_ACCESS_KEY ||
    process.env.STORAGE_S3_SECRET_ACCESS_KEY;
  const endpoint =
    process.env.ENDPOINT ||
    process.env.AWS_ENDPOINT_URL ||
    process.env.AWS_ENDPOINT_URL_S3 ||
    process.env.S3_ENDPOINT ||
    process.env.STORAGE_S3_ENDPOINT;
  const region =
    process.env.REGION ||
    process.env.AWS_REGION ||
    process.env.AWS_DEFAULT_REGION ||
    process.env.STORAGE_S3_REGION ||
    'auto';
  if (!bucket || !accessKeyId || !secretAccessKey || !endpoint) return null;
  return { bucket, accessKeyId, secretAccessKey, endpoint, region };
}

export function s3Enabled(): boolean {
  return s3Config() !== null;
}

let s3Client: S3Client | null = null;
function getS3Client(): S3Client {
  const cfg = s3Config();
  if (!cfg) throw new Error('S3 storage is not configured');
  if (!s3Client) {
    s3Client = new S3Client({
      region: cfg.region,
      endpoint: cfg.endpoint,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
    });
  }
  return s3Client;
}

function s3Bucket(): string {
  return s3Config()!.bucket;
}

function safeName(name: string): boolean {
  return Boolean(name) && !name.includes('/') && !name.includes('\\') && !name.includes('..');
}

function photoKey(name: string): string {
  return `photos/${name}`;
}

function kycKey(name: string): string {
  return `kyc/${name}`;
}

function contentTypeForName(name: string): string {
  const ext = path.extname(name).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.pdf') return 'application/pdf';
  return 'application/octet-stream';
}

// ---------------------------------------------------------------------------
// Photos
// ---------------------------------------------------------------------------
export async function storePhoto(userId: string, buf: Buffer): Promise<string> {
  if (buf.length === 0) throw bad('Photo is empty');
  if (buf.length > config.photoMaxSize) throw bad('Photo is larger than the allowed size');
  const type = detectImage(buf);
  if (!type) throw bad('Photo must be a JPEG, PNG or WebP image');
  const name = `u_${userId.replace(/[^a-zA-Z0-9-]/g, '')}_${crypto.randomBytes(6).toString('hex')}.${type.ext}`;
  const cfg = s3Config();
  if (cfg) {
    await getS3Client().send(
      new PutObjectCommand({
        Bucket: cfg.bucket,
        Key: photoKey(name),
        Body: buf,
        ContentType: type.mime,
        ServerSideEncryption: 'AES256',
      }),
    );
  } else {
    ensureUploadDir();
    fs.writeFileSync(path.join(config.uploadDir, name), buf, { mode: 0o600 });
  }
  return name;
}

export async function storePhotoDataUrl(userId: string, dataUrl: string): Promise<string> {
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!m) throw bad('Photo must be a JPEG, PNG or WebP image');
  const buf = Buffer.from(m[2], 'base64');
  return storePhoto(userId, buf);
}

export function photoAbsolutePath(name: string): string | null {
  if (!safeName(name)) return null;
  if (s3Enabled()) return null;
  const p = path.join(config.uploadDir, name);
  return fs.existsSync(p) ? p : null;
}

export async function getPhotoStream(name: string): Promise<{ stream: Readable; contentType: string } | null> {
  if (!safeName(name)) return null;
  const cfg = s3Config();
  if (cfg) {
    try {
      const out = await getS3Client().send(new GetObjectCommand({ Bucket: cfg.bucket, Key: photoKey(name) }));
      if (!out.Body) return null;
      return { stream: out.Body as Readable, contentType: out.ContentType || contentTypeForName(name) };
    } catch {
      return null;
    }
  }
  const p = path.join(config.uploadDir, name);
  if (!fs.existsSync(p)) return null;
  return { stream: fs.createReadStream(p), contentType: contentTypeForName(name) };
}

export async function deletePhoto(name: string): Promise<void> {
  if (!safeName(name)) return;
  const cfg = s3Config();
  if (cfg) {
    try {
      await getS3Client().send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: photoKey(name) }));
    } catch {
      // Best effort cleanup.
    }
    return;
  }
  const p = path.join(config.uploadDir, name);
  try {
    fs.unlinkSync(p);
  } catch {
    // Best effort cleanup.
  }
}

// ---------------------------------------------------------------------------
// KYC documents (Admin only)
// ---------------------------------------------------------------------------
type DocType = { ext: string; mime: string };

export function detectKycDoc(buf: Buffer): DocType | null {
  const img = detectImage(buf);
  if (img) return img;
  if (buf.length > 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') return { ext: 'pdf', mime: 'application/pdf' };
  return null;
}

export function kycDir(): string {
  const dir = path.join(config.uploadDir, 'kyc');
  if (!s3Enabled()) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export async function storeKycDocument(
  buf: Buffer,
  maxSize = 5 * 1024 * 1024,
): Promise<{ storedName: string; mime: string; size: number }> {
  if (!buf || buf.length === 0) throw bad('Document file is empty');
  if (buf.length > maxSize) throw bad('Document is larger than the allowed 5 MB limit', 'FILE_TOO_LARGE');
  const type = detectKycDoc(buf);
  if (!type) throw bad('Document must be a JPEG, PNG, WebP image or PDF file', 'INVALID_FILE_TYPE');
  const name = `k_${crypto.randomBytes(16).toString('hex')}.${type.ext}`;
  const cfg = s3Config();
  if (cfg) {
    await getS3Client().send(
      new PutObjectCommand({
        Bucket: cfg.bucket,
        Key: kycKey(name),
        Body: buf,
        ContentType: type.mime,
        ServerSideEncryption: 'AES256',
      }),
    );
  } else {
    const dir = kycDir();
    fs.writeFileSync(path.join(dir, name), buf, { mode: 0o600 });
  }
  return { storedName: name, mime: type.mime, size: buf.length };
}

export function kycAbsolutePath(storedName: string): string | null {
  if (!safeName(storedName)) return null;
  if (s3Enabled()) return null;
  const p = path.join(config.uploadDir, 'kyc', storedName);
  return fs.existsSync(p) ? p : null;
}

export async function getKycStream(storedName: string): Promise<{ stream: Readable; contentType: string } | null> {
  if (!safeName(storedName)) return null;
  const cfg = s3Config();
  if (cfg) {
    try {
      const out = await getS3Client().send(new GetObjectCommand({ Bucket: cfg.bucket, Key: kycKey(storedName) }));
      if (!out.Body) return null;
      return { stream: out.Body as Readable, contentType: out.ContentType || contentTypeForName(storedName) };
    } catch {
      return null;
    }
  }
  const p = path.join(config.uploadDir, 'kyc', storedName);
  if (!fs.existsSync(p)) return null;
  return { stream: fs.createReadStream(p), contentType: contentTypeForName(storedName) };
}

export async function deleteKycDocument(storedName: string): Promise<void> {
  if (!safeName(storedName)) return;
  const cfg = s3Config();
  if (cfg) {
    try {
      await getS3Client().send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: kycKey(storedName) }));
    } catch {
      // Best effort cleanup.
    }
    return;
  }
  const p = path.join(config.uploadDir, 'kyc', storedName);
  try {
    fs.unlinkSync(p);
  } catch {
    // Best effort cleanup.
  }
}