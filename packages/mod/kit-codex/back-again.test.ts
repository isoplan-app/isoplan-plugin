// The plugin turned off and on again in Codex, or removed and added again, with Codex's background server
// running on as it does for everyone: that server remembers what tools a plugin's server has and starts
// it only once something calls one, and by then nothing of Isoplan's is there to call one.

import fs from "node:fs";
import { expect, test } from "vitest";
import { HOOK_ENTRIES } from "../src/codex/hook-tool/hook-entries.js";
import { configPath, hooksPath } from "../src/codex/install/own-parts.js";
import { codexKit, trustAll, type CodexKit } from "./kit.js";
import { runCodex } from "./run-codex.js";

const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");
const config = (kit: CodexKit) => read(configPath(kit.computer.codexHome));
const ALL = Object.keys(HOOK_ENTRIES).length;
/** Isoplan's hooks and footer are in Codex's files, all of them or none. */
const parts = (kit: CodexKit) => {
  const hooks = read(hooksPath(kit.computer.codexHome)).match(/"server": "isoplan"/g)?.length ?? 0;
  return `${hooks} hooks, ${config(kit).includes("status_line_provider") ? "a" : "no"} footer`;
};
const IN = `${ALL} hooks, a footer`;
const OUT = "0 hooks, no footer";

/** Turns the plugin on or off in Codex's settings, as `/plugins` does. */
function turn(kit: CodexKit, isOn: boolean): void {
  fs.writeFileSync(configPath(kit.computer.codexHome), config(kit).replace(/(\[plugins\."isoplan@isoplan"\]\s+enabled = )\w+/, `$1${isOn}`));
  expect(config(kit)).toContain(`enabled = ${isOn}`);
}

test.each([
  ["turned off and on", (kit: CodexKit) => turn(kit, false), (kit: CodexKit) => turn(kit, true)],
  ["removed and added", (kit: CodexKit) => runCodex(kit.computer, "plugin", "remove", "isoplan@isoplan"), (kit: CodexKit) => runCodex(kit.computer, "plugin", "add", "isoplan@isoplan")],
])("%s again, Isoplan is back with the next Codex, with nothing to approve", { timeout: 400_000 }, async (_, takeOut, putBack) => {
  const kit = await codexKit({ hooks: "none", footer: "none", installs: true, background: true });
  const first = await kit.open();
  await expect.poll(() => parts(kit), { timeout: 60_000 }).toBe(IN);
  expect(await first.quit()).toBe(true);
  const before = await kit.open();
  await trustAll(before);
  await before.type("hello");
  await before.until(/Isoplan\s+Acme ✓/, { ms: 60_000 });
  expect(await before.quit()).toBe(true);

  takeOut(kit);
  // Isoplan's app looks once a minute.
  await expect.poll(() => parts(kit), { timeout: 100_000 }).toBe(OUT);
  const without = await kit.open();
  await without.type("without Isoplan");
  await without.until(/Done\./);
  expect(await without.quit()).toBe(true);

  putBack(kit);
  const back = await kit.open();
  await expect.poll(() => parts(kit), { timeout: 30_000 }).toBe(IN);
  expect(await back.quit()).toBe(true);
  const next = await kit.open();
  await next.type("hello again");
  await next.until(/Isoplan\s+Acme ✓/, { ms: 60_000 });
  expect(next.text(true)).not.toMatch(/Hooks need review/);
});
