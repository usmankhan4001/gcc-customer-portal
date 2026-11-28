// .mjs so `next build` does not type-check it (vitest is not a package.json dependency on this branch).
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  envDir: 'tests', // never load the repo's .env files into tests
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    // Blank WhatsApp credentials: tests must never reach Meta.
    env: { JWT_SECRET: 'test-secret-not-for-production', WHATSAPP_ACCESS_TOKEN: '', WHATSAPP_PHONE_NUMBER_ID: '' },
  },
});
