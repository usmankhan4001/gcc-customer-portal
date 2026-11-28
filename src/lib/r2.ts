import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const r2 = new S3Client({
  region: 'auto',
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
  },
});

const BUCKET_NAME = process.env.R2_BUCKET_NAME!;

export async function getPresignedUploadUrl(
  key: string,
  contentType: string,
  expiresIn: number = 3600
): Promise<string> {
  try {
    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
      ContentType: contentType,
    });
    return await getSignedUrl(r2, command, { expiresIn });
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
