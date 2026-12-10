import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: { environment: 'node', setupFiles: ['./tests/setup.js'], globalSetup: ['./tests/globalSetup.js'], fileParallelism: false, testTimeout: 20000, hookTimeout: 30000 },
});
