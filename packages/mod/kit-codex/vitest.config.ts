import { defineConfig } from "vitest/config";
import { filesAtATime } from "./at-a-time.js";

// The tests that run a real Codex (pnpm test:codex), with the plugin as it is built: build first. Each test
// has a computer of its own (made-up-computer.ts), so several files run at a time, as many as this computer
// can without slowing the terminals they time (at-a-time.ts); the tests of one file go one after another.
export default defineConfig({
  root: import.meta.dirname,
  resolve: { tsconfigPaths: true },
  test: { include: ["**/*.test.ts"], globalSetup: "./get-codex.ts", maxWorkers: filesAtATime(), testTimeout: 180_000, hookTimeout: 180_000 },
});
