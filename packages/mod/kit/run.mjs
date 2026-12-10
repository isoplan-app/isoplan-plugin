// Runs kit/*.test.ts with `claude plugin test`, against Claude Code's own engine. That command runs
// every *.test.ts under the plugin's folder and refuses the vitest ones, and loads no hooks module
// from outside the folder it is given, so this stages a copy of the plugin (its manifest, hooks.json
// and the built dist/hooks.js: build first) with these tests alone, and runs it there.

import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const kit = import.meta.dirname;
const mod = path.dirname(kit);
const stage = mkdtempSync(path.join(os.tmpdir(), "isoplan-kit-"));
const copy = (from, to) => (mkdirSync(path.dirname(to), { recursive: true }), copyFileSync(from, to));
try {
  for (const file of [".claude-plugin/plugin.json", "hooks/hooks.json", "dist/hooks.js"]) copy(path.join(mod, file), path.join(stage, file));
  for (const file of readdirSync(kit).filter((f) => f.endsWith(".test.ts"))) copy(path.join(kit, file), path.join(stage, "kit", file));
  // Through a shell on Windows, where claude may be a .cmd.
  const r = spawnSync(`claude plugin test "${stage}"`, { stdio: "inherit", shell: true, windowsHide: true });
  process.exitCode = r.status ?? 1;
} finally {
  rmSync(stage, { recursive: true, force: true });
}
