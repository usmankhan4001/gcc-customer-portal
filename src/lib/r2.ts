import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const r2 = new S3Client({
  region: 'auto',
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
  },
  // The default signs the checksum of an empty body into upload links.
  requestChecksumCalculation: 'WHEN_REQUIRED',
});

const BUCKET_NAME = process.env.R2_BUCKET_NAME!;

/** False when file storage has not been set up; callers say so instead of issuing links that cannot work. */
export function storageConfigured(): boolean {
  return ['R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME'].every((name) => process.env[name]);
}

export async function getPresignedUploadUrl(
  key: string,
  contentType: string,
  expiresIn: number = 3600,
  contentLength?: number
): Promise<string> {
  try {
    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
      ContentType: contentType,
      ContentLength: contentLength,
    });
    // Signing content-type makes storage refuse any type other than the one that was allowed.
    return await getSignedUrl(r2, command, { expiresIn, signableHeaders: new Set(['content-type']) });
  } catch (error) {
    console.error('Failed to generate presigned upload URL:', error);
    throw error;
  }
}

export async function getPresignedDownloadUrl(
  key: string,
  expiresIn: number = 3600,
  disposition?: 'inline'
): Promise<string> {
  try {
    const command = new GetObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
      ResponseContentDisposition: disposition,
    });
    return await getSignedUrl(r2, command, { expiresIn });
  } catch (error) {
    console.error('Failed to generate presigned download URL:', error);
    throw error;
  }
}

/** Size and type of a stored file, or null when nothing is stored under that key. */
export async function getFileInfo(key: string): Promise<{ size: number; contentType: string } | null> {
  try {
    const head = await r2.send(new HeadObjectCommand({ Bucket: BUCKET_NAME, Key: key }));
    return { size: head.ContentLength ?? 0, contentType: head.ContentType ?? '' };
  } catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
    console.error('Failed to read file info from R2:', error);
    throw error;
  }
}

export async function uploadBuffer(
  key: string,
  body: Buffer | Uint8Array,
  contentType: string
): Promise<void> {
  try {
    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
      Body: body,
      ContentType: contentType,
    });
    await r2.send(command);
  } catch (error) {
    console.error('Failed to upload buffer to R2:', error);
    throw error;
  }
}

/**
 * Deletes everything one account stored, "<area>/<account id>/", including uploads that were never saved as
 * documents (account deletion). Any other prefix is refused.
 */
export async function deleteFilesUnder(prefix: string): Promise<void> {
  if (!/^[a-z]+\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/$/i.test(prefix)) {
    throw new Error('Refusing to delete this storage prefix');
  }
  let token: string | undefined;
  do {
    const page = await r2.send(
      new ListObjectsV2Command({ Bucket: BUCKET_NAME, Prefix: prefix, ContinuationToken: token })
    );
    for (const object of page.Contents ?? []) if (object.Key) await deleteFile(object.Key);
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
}

export async function deleteFile(key: string): Promise<void> {
  try {
    const command = new DeleteObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
    });
    await r2.send(command);
  } catch (error) {
    console.error('Failed to delete file from R2:', error);
    throw error;
  }
}
