/** True only for a database on this machine. The test-user seeder writes accounts with published passwords. */
export function isLocalDatabase(url: string | undefined): boolean {
  if (!url) return true; // the app's fallback is localhost
  if (!URL.canParse(url)) return false;
  const u = new URL(url);
  return ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) && !u.searchParams.has('host');
}
