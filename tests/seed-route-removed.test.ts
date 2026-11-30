import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isLocalDatabase } from '../scripts/local-only';

describe('test-user seeding (issue #21)', () => {
  it('has no HTTP route that a deployed app could serve', () => {
    expect(existsSync('src/app/api/dev')).toBe(false);
  });

  it('the local script runs only against a database on this machine', () => {
    for (const ok of [undefined, 'postgresql://u:p@localhost:5432/gcc', 'postgres://u@127.0.0.1/gcc', 'postgres://u@[::1]:5432/gcc']) {
      expect(isLocalDatabase(ok)).toBe(true);
    }
    for (const no of ['postgres://u:p@db.example.com:5432/gcc', 'postgres://u@gcc-postgres/gcc', 'postgres://u@localhost.example.com/gcc', 'postgres://u@localhost/gcc?host=db.example.com', 'not a url']) {
      expect(isLocalDatabase(no)).toBe(false);
    }
    const script = readFileSync('scripts/seed-test-users.ts', 'utf8');
    expect(script.indexOf('isLocalDatabase(process.env.DATABASE_URL)')).toBeGreaterThan(0);
  });
});
