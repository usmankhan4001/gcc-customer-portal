// Edge-safe (used by middleware): no Node imports. Read lazily so `next build` works without the secret.
const DEV_FALLBACK = 'gccstartup-dev-secret'; // never used in production
// Values committed to this repo: anyone can sign a super_admin token with them.
const PUBLIC_SECRETS = [DEV_FALLBACK, 'gccstartup-dev-secret-change-in-production'];

export function getJwtSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (process.env.NODE_ENV === 'production' && (!secret || PUBLIC_SECRETS.includes(secret))) {
    throw new Error('JWT_SECRET must be set to a private value in production');
  }
  return new TextEncoder().encode(secret || DEV_FALLBACK);
}
