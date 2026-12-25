import { defineConfig } from "vitest/config";

// The tests that run a real Codex (pnpm test:codex), with the plugin as it is built: build first. One
// file at a time, as each has a terminal whose keys and screen it times.
export default defineConfig({
  root: import.meta.dirname,
  resolve: { tsconfigPaths: true },
  test: { include: ["**/*.test.ts"], globalSetup: "./get-codex.ts", fileParallelism: false, testTimeout: 180_000, hookTimeout: 180_000 },
});
