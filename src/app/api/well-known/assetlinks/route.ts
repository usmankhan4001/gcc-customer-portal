import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic'; // read the settings at run time

/**
 * Served at /.well-known/assetlinks.json (rewrite in next.config.mjs): tells Android that links to this site may
 * open the app. 404 until ANDROID_APP_ID and ANDROID_CERT_SHA256 are set.
 */
export function GET() {
  const appId = process.env.ANDROID_APP_ID?.trim();
  const fingerprints = (process.env.ANDROID_CERT_SHA256 ?? '')
    .split(',')
    .map((f) => f.trim().toUpperCase())
    .filter((f) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f));
  if (!appId || !fingerprints.length) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json([
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: appId, sha256_cert_fingerprints: fingerprints },
    },
  ]);
}
