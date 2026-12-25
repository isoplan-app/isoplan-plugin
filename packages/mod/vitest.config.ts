import { configDefaults, defineConfig } from "vitest/config";

// tsconfigPaths: the tests take @isoplan/protocol from its source, through tsconfig.base.json's
// paths, as typecheck and build.mjs do, so they need no build first. kit/ holds the tests
// `claude plugin test` runs (kit/run.mjs), not vitest, and kit-codex/ those with a real Codex, which
// have a config of their own (pnpm test:codex).
export default defineConfig({ resolve: { tsconfigPaths: true }, test: { exclude: [...configDefaults.exclude, "kit/**", "kit-codex/**"] } });
