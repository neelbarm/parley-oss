/**
 * Ownership: Root Vitest configuration for `@parley/core` and Convex backend tests.
 */

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["packages/core/**/*.test.ts", "convex/**/*.test.ts", "scripts/**/*.test.mjs"],
  },
});
