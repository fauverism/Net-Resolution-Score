// Shared setup for the dashboard's Vitest project. Component tests opt into the browser-like
// DOM with a `// @vitest-environment jsdom` comment; server and helper tests stay in Node.
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (typeof window !== 'undefined') window.location.hash = '';
});
