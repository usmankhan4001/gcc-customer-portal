import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getServerSession } from '@/lib/session';
import { getPresignedUploadUrl, storageConfigured } from '@/lib/r2';
import { fileProblem, limitProblem, replacedBy, resolveUpload } from '@/lib/vault/upload';

const PRESIGN_EXPIRY_SECONDS = 300;
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/**
 * Step 1 of an upload: a short-lived link to put one file in storage. Nothing is written to the database here;
 * POST /api/vault/confirm saves the document once the file has arrived.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const session = await getServerSession();
    if (!session) return bad('Unauthorized', 401);

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return bad('Invalid request');
    // A page loaded before the two-step upload would store the file and never save it, so stop it here.
    if (body.two_step !== true) return bad('This page is out of date. Refresh it and upload the file again.', 409);

    const problem = fileProblem(body.file_size, body.mime_type);
    if (problem) return bad(problem);
    if (!storageConfigured()) return bad('File storage is not set up yet. Nothing was uploaded.', 503);

    const upload = await resolveUpload(session.userId, body);
    if (!upload.ok) return bad(upload.error, upload.status);
    const full = await limitProblem(db, session.userId, Boolean(await replacedBy(db, upload)));
    if (full) return bad(full, 403);

    const now = new Date();
    const month = String(now.getUTCMonth() + 1).padStart(2, '0');
    const safeFileName = upload.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const r2Key = `vault/${session.userId}/${now.getUTCFullYear()}/${month}/${randomUUID()}_${safeFileName}`;
    // shortcut: the link stays writable for 5 minutes, so its owner could swap the file (same type and size)
    // after saving it; copy from a staging key on confirm if that matters.
    const uploadUrl = await getPresignedUploadUrl(r2Key, body.mime_type, PRESIGN_EXPIRY_SECONDS, body.file_size);

    return NextResponse.json(
      { upload_url: uploadUrl, r2_key: r2Key, expires_in_seconds: PRESIGN_EXPIRY_SECONDS },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('[vault/presign] Error:', error);
    return bad('Internal server error', 500);
  }
}
