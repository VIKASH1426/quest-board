import { defineConfig } from "vitest/config";

// Run tests with `npm test` (scripts/vitest.mjs). See the note there about Windows drive letters.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 30_000, // the git tests are slow on Windows
  },
});
