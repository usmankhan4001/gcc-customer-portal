import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const hasSh = !spawnSync('sh', ['-c', 'true']).error;
const entrypoint = path.resolve(__dirname, '..', 'docker-entrypoint.sh');
const run = (env: Record<string, string>) =>
  spawnSync('sh', [entrypoint], { encoding: 'utf8', env: { ...process.env, START_CMD: 'echo SERVER_STARTED', ...env } });

describe.skipIf(!hasSh)('docker-entrypoint.sh', () => {
  it('does not start the server when the migration fails', () => {
    const r = run({ MIGRATE_CMD: 'exit 3' });
    expect(r.status).toBe(1);
    expect(r.stdout).not.toContain('SERVER_STARTED');
    expect(r.stderr).toContain('FATAL');
  });

  it('starts the server when the migration succeeds', () => {
    const r = run({ MIGRATE_CMD: 'true' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('SERVER_STARTED');
  });

  it('starts anyway only with the explicit escape hatch', () => {
    const r = run({ MIGRATE_CMD: 'exit 3', ALLOW_MIGRATION_FAILURE: '1' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('SERVER_STARTED');
    expect(r.stderr).toContain('WARNING');
  });
});
