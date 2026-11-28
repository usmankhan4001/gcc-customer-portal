// shortcut: in-memory sliding window, per server instance and reset on restart. Fine for the single
// container today; replace with a DB or Redis counter before running more than one instance.
const hits = new Map<string, number[]>();

/** Records an attempt and returns true if it is within `max` per `windowMs`; false if blocked. */
export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  // Prune only entries older than the longest window in use (24 h), whatever this call's window is.
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.every((t) => now - t >= 24 * 60 * 60 * 1000)) hits.delete(k);
  return true;
}

// Behind Cloudflare, x-forwarded-for can hold only the edge IP, so prefer cf-connecting-ip.
// Both are forgeable if the origin is reachable directly: never rely on an IP limit alone.
export function clientIp(request: Request): string {
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
    'unknown'
  );
}
