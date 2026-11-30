import { describe, expect, it, vi } from 'vitest';

describe('upload links', () => {
  // Signing happens locally: no request is made.
  it('fix the type and size, carry no empty-body checksum, and say when storage is not set up', async () => {
    vi.stubEnv('R2_ENDPOINT', '');
    const unset = await import('@/lib/r2');
    expect(unset.storageConfigured()).toBe(false);

    vi.resetModules();
    vi.stubEnv('R2_ENDPOINT', 'https://account.storage.test');
    vi.stubEnv('R2_ACCESS_KEY_ID', 'test-key');
    vi.stubEnv('R2_SECRET_ACCESS_KEY', 'test-secret');
    vi.stubEnv('R2_BUCKET_NAME', 'bucket');
    const r2 = await import('@/lib/r2');
    expect(r2.storageConfigured()).toBe(true);
    const url = new URL(await r2.getPresignedUploadUrl('vault/u/a.pdf', 'application/pdf', 300, 10));
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.search).not.toContain('checksum');
    vi.unstubAllEnvs();
  });
});
