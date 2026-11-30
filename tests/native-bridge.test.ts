// Issue #17: deep links open the right screen, the app registers for push, and mobile/ stays out of the web build.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NATIVE_PUSH_TOKEN_KEY } from '@/lib/browser-push';
import { deepLinkPath, listenForLinks, registerForPush, type NativePlugins } from '@/lib/native-bridge';

const ORIGIN = 'https://portal.test';
const assign = vi.fn();
const fetchMock = vi.fn();
const storage = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
};

beforeEach(() => {
  assign.mockReset();
  fetchMock.mockReset().mockResolvedValue({ ok: true });
  vi.stubGlobal('window', { location: { origin: ORIGIN, pathname: '/dashboard', search: '', hash: '', assign } });
  vi.stubGlobal('sessionStorage', storage());
  vi.stubGlobal('localStorage', storage());
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function plugins(permission = 'granted', launchUrl?: string) {
  const handlers: Record<string, (data: unknown) => unknown> = {};
  const addListener = (event: string, handler: (data: unknown) => unknown) => void (handlers[event] = handler);
  const push = {
    addListener,
    checkPermissions: async () => ({ receive: 'prompt' }),
    requestPermissions: vi.fn(async () => ({ receive: permission })),
    register: vi.fn(async () => {}),
  };
  const native: NativePlugins = { PushNotifications: push, App: { addListener, getLaunchUrl: async () => ({ url: launchUrl }) } };
  return { native, push, handlers };
}

describe('deep links', () => {
  it('maps portal links to their screen and ignores everything else', () => {
    expect(deepLinkPath(`${ORIGIN}/dashboard?company=1#renewal-payments`, ORIGIN)).toBe('/dashboard?company=1#renewal-payments');
    expect(deepLinkPath('/vault', ORIGIN)).toBe('/vault');
    for (const bad of ['https://evil.test/vault', '//evil.test/x', 'http://portal.test/vault', 'javascript:alert(1)', '', null]) {
      expect(deepLinkPath(bad, ORIGIN)).toBeNull();
    }
  });

  it('opens the screen for an app link and a tapped notification', () => {
    const { native, handlers } = plugins();
    listenForLinks(native);
    handlers.appUrlOpen({ url: `${ORIGIN}/vault` });
    handlers.pushNotificationActionPerformed({ notification: { data: { url: '/notifications' } } });
    handlers.appUrlOpen({ url: 'https://evil.test/' });
    expect(assign.mock.calls).toEqual([['/vault'], ['/notifications']]);
  });

  it('follows the link that started the app only once', async () => {
    const { native } = plugins('granted', `${ORIGIN}/vault`);
    listenForLinks(native);
    await Promise.resolve();
    listenForLinks(native); // the next page load
    await Promise.resolve();
    expect(assign).toHaveBeenCalledTimes(1);
  });
});

describe('push registration', () => {
  it('asks permission, sends the token to the account and remembers it for sign-out', async () => {
    const { native, push, handlers } = plugins();
    const done = vi.fn();
    await registerForPush(native, done);
    expect(push.register).toHaveBeenCalled();
    await handlers.registration({ value: 'device-token' });
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/devices');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ token: 'device-token', platform: 'android' });
    expect(localStorage.getItem(NATIVE_PUSH_TOKEN_KEY)).toBe('device-token');
    expect(done).toHaveBeenCalledWith(true);
  });

  it('does not register when permission is refused', async () => {
    const { native, push } = plugins('denied');
    await registerForPush(native, vi.fn());
    expect(push.register).not.toHaveBeenCalled();
  });
});

describe('app links file', () => {
  it('is absent until configured, then names the app and its certificate', async () => {
    const { GET } = await import('@/app/api/well-known/assetlinks/route');
    vi.stubEnv('ANDROID_APP_ID', '');
    expect(GET().status).toBe(404);
    const fingerprint = Array(32).fill('ab').join(':');
    vi.stubEnv('ANDROID_APP_ID', 'com.example.app');
    vi.stubEnv('ANDROID_CERT_SHA256', `${fingerprint}, nonsense`);
    expect((await GET().json())[0].target).toEqual({
      namespace: 'android_app', package_name: 'com.example.app', sha256_cert_fingerprints: [fingerprint.toUpperCase()],
    });
    expect(readFileSync('next.config.mjs', 'utf8')).toContain("source: '/.well-known/assetlinks.json'");
  });
});

describe('web build', () => {
  it('leaves the mobile folder out of the typecheck, tests and image', () => {
    expect(JSON.parse(readFileSync('tsconfig.json', 'utf8')).exclude).toContain('mobile');
    expect(readFileSync('.dockerignore', 'utf8').split(/\r?\n/)).toContain('mobile');
    expect(readFileSync('vitest.config.ts', 'utf8')).toContain("include: ['src/**/*.test.ts', 'tests/**/*.test.ts']");
  });
});
