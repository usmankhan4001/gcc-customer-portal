// Issues #11 and #9: runs public/sw.js against fake browser objects.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ORIGIN = 'https://portal.test';
let handlers: Record<string, (event: any) => void>;
let stores: Map<string, Map<string, unknown>>;
let online: boolean;
let shown: [string, any][];
let opened: string[];

const path = (r: { url: string } | string) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).pathname;
const open = async (name: string) => {
  if (!stores.has(name)) stores.set(name, new Map());
  const store = stores.get(name)!;
  return {
    addAll: async (urls: string[]) => urls.forEach((u) => store.set(path(u), `cached ${u}`)),
    put: async (r: { url: string }, res: unknown) => void store.set(path(r), res),
  };
};

beforeEach(() => {
  handlers = {};
  stores = new Map([['gccstartup-dynamic-v1', new Map([['/dashboard', 'a private page']])]]);
  online = true;
  shown = [];
  opened = [];
  runInNewContext(readFileSync('public/sw.js', 'utf8'), {
    URL,
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type: string, fn: (event: any) => void) => (handlers[type] = fn),
      skipWaiting: vi.fn(),
      clients: { claim: vi.fn(), matchAll: async () => [], openWindow: async (u: string) => void opened.push(u) },
      registration: { showNotification: async (t: string, o: unknown) => void shown.push([t, o]) },
    },
    caches: {
      open,
      keys: async () => [...stores.keys()],
      delete: async (k: string) => stores.delete(k),
      match: async (r: { url: string } | string) => [...stores.values()].map((s) => s.get(path(r))).find(Boolean),
    },
    fetch: async (r: { url: string }) => {
      if (!online) throw new Error('offline');
      return { ok: true, url: r.url, clone: () => `copy of ${path(r)}` };
    },
  });
});

async function dispatch(type: string, extra: Record<string, unknown> = {}) {
  let waited: Promise<unknown> | undefined;
  let responded: Promise<unknown> | undefined;
  handlers[type]({ ...extra, waitUntil: (p: Promise<unknown>) => (waited = p), respondWith: (p: Promise<unknown>) => (responded = p) });
  await waited;
  return responded;
}
const get = (url: string, mode = 'cors') => dispatch('fetch', { request: { url: ORIGIN + url, method: 'GET', mode } });
const stored = () => [...stores.values()].flatMap((s) => [...s.keys()]).sort();

describe('service worker', () => {
  it('deletes the old caches that held signed-in pages', async () => {
    await dispatch('install');
    await dispatch('activate');
    expect([...stores.keys()]).toEqual(['gcc-static-v2']);
    expect(stored()).not.toContain('/dashboard');
  });

  it('never stores a page or an API response', async () => {
    stores.clear();
    for (const url of ['/dashboard', '/vault', '/admin/clients', '/']) expect(await get(url, 'navigate')).toBeTruthy();
    for (const url of ['/api/auth/session', '/api/vault/1/download', '/dashboard?_rsc=1', '/_next/image?url=x']) {
      expect(await get(url)).toBeUndefined(); // not intercepted
    }
    expect(stored()).toEqual([]);
  });

  it('caches static files and shows the offline page when a page cannot load', async () => {
    await dispatch('install');
    await get('/_next/static/chunks/app.js');
    expect(stored()).toContain('/_next/static/chunks/app.js');
    online = false;
    expect(await get('/_next/static/chunks/app.js')).toBe('copy of /_next/static/chunks/app.js');
    expect(await get('/dashboard', 'navigate')).toBe('cached /offline.html');
  });

  it('shows a push and only ever opens a portal page from it', async () => {
    await dispatch('push', { data: { json: () => ({ title: 'Paid', body: 'Thanks', url: '/dashboard' }) } });
    expect(shown[0]).toMatchObject(['Paid', { body: 'Thanks', data: '/dashboard' }]);
    const click = (data: string) => dispatch('notificationclick', { notification: { data, close: vi.fn() } });
    await click('/vault');
    await click('https://evil.test/login');
    await click('//evil.test/login');
    expect(opened).toEqual([`${ORIGIN}/vault`, `${ORIGIN}/notifications`, `${ORIGIN}/notifications`]);
  });
});
