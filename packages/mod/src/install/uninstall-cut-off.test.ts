// An uninstall that is cut off, by the computer being turned off say, is finished later: what says that the
// plugin was removed, and what looks for it, are the last to go.

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { startFromOutside } from "../wake/outside.js";
import { installWake } from "./install.js";
import { autostartPath } from "./login-item.js";
import { computerWith } from "./uninstall-fixture.js";

vi.setConfig({ testTimeout: 120_000 });

// Each computer's uninstall ends at the removal that `left` counts down to, but for the login item's own, whose failure ends nothing.
const cuts: { root: string; not: string; left: number }[] = [];
const rm = fsp.rm;
vi.spyOn(fsp, "rm").mockImplementation(async (file, options) => {
  const cut = cuts.find(({ root, not }) => String(file).startsWith(root) && file !== not);
  if (cut && --cut.left === 0) throw new Error("cut off");
  return rm(file, options);
});

// What starts it again is the login item, as the app is stopped by then and Codex runs nothing of Isoplan's.
// False when it was done before the removal that was to cut it off.
async function cutOffAt(at: number, homes: readonly ("removed" | "gone")[]): Promise<boolean> {
  const c = await computerWith("never", homes);
  const loginItem = { platform: "linux" as const, home: c.root };
  const atLogin = autostartPath({ ...loginItem, claudeDir: c.claudeDir });
  c.write(atLogin, "");
  const cut = { root: c.root, not: atLogin, left: at };
  cuts.push(cut);
  await c.inBackground({ loginItem });
  const wasCutOff = cut.left <= 0;
  cut.left = Infinity;
  // As after its process was ended: its lock is nobody's, and it said nothing.
  for (const name of ["uninstall.json", "uninstall.log"]) fs.rmSync(path.join(c.isoplan, name), { force: true });
  if (fs.existsSync(atLogin)) {
    const spawned: string[][] = [];
    await startFromOutside({ paths: c.paths, spawn: (args) => void spawned.push(args) });
    expect({ at, spawned }).toEqual({ at, spawned: [[path.join(c.isoplan, "wake.mjs"), "--uninstall"]] });
    await c.inBackground({ loginItem });
    expect({ at, files: c.files() }).toEqual({ at, files: ["config.json"] });
  } else {
    // Nothing runs any more, and what may be left says nothing of the person.
    expect(["config.json", "wake.mjs", "wake.json", "agents-set-up.json"]).toEqual(expect.arrayContaining(c.files()!));
  }
  expect(fs.existsSync(atLogin)).toBe(false);
  return wasCutOff;
}

test.concurrent.each([[["removed"]], [["removed", "gone"]], [["gone", "removed"]]] as const)("an uninstall that was cut off anywhere is finished at the next login: Codex %j", async (homes) => {
  const AT_ONCE = 6;
  for (let from = 1; ; from += AT_ONCE) {
    const wereCutOff = await Promise.all(Array.from({ length: AT_ONCE }, (_, i) => cutOffAt(from + i, homes)));
    if (from === 1) expect(wereCutOff).not.toContain(false);
    if (wereCutOff.includes(false)) return;
  }
});

test("Claude Code's plugin, left out by the install script, takes nothing that finishes another agent's uninstall", async () => {
  const c = await computerWith("never", ["removed"]);
  const script = path.join(c.isoplan, "wake.mjs");
  fs.writeFileSync(path.join(c.isoplan, "wake.json"), JSON.stringify({ disabled: true, runner: "runner.mjs" }));
  expect(await installWake(c.paths, "data-layer.js", script, { auto: true })).toEqual([]);
  expect(fs.existsSync(script)).toBe(true);
  await c.look();
  expect(c.files()).toEqual(["config.json", "wake.json"]);
});
