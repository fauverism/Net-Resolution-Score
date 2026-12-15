import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'dashboard',
    // Server and helper tests run in Node; component tests opt into jsdom per file.
    environment: 'node',
    setupFiles: ['./src/test/setup.ts'],
  },
});
