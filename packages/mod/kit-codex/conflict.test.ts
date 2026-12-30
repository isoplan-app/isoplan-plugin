// From a conflict note to the line the person reads: the model checks it in git with Isoplan's tool, fits
// its change to Kim's, and reports it; and nothing is shown of two changes that git merges by itself.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import type { Approvals } from "./codex-home.js";
import { codexKit, editStep, isoplanToolStep, shellStep, sleep, subagentStep, waitForSubagentsStep, type CodexKit, type KitOptions } from "./kit.js";
import { profileCount } from "./profile-count.js";
import type { Step } from "./scripted-model.js";
import { shareRepo } from "./shared-repos.js";

const NOTE = "Possible conflict: cart.ts was also edited 1m ago by Kim on branch kim-cart";
const RESOLVED = "↳ Hook · Isoplan · Conflict resolved with Kim's agent · Cart total · medium";
const EDIT = editStep("*** Update File: cart.ts\n@@\n-export const total = 1;\n+export const total = 2;");
const FIT = editStep("*** Update File: cart.ts\n@@\n-export const total = 2;\n+export const total = 5; // both");
const REPORT = isoplanToolStep("conflict_resolved", { title: "Cart total", severity: "medium", summary: "Kept both totals.", with: "Kim", file: "cart.ts" });

/** Codex in the repo, whose cart.ts, `base` at first, Kim changed too, to `kims`, on the branch kim-cart. The steps are made with what waits for the office's note. */
async function opened(o: KitOptions, kims: string, steps: (noted: () => Promise<void>) => Record<string, Step[]>, base?: string) {
  const noted = async () => {
    const { office, app } = kit;
    await expect.poll(() => office.heard('"name":"cart.ts"'), { timeout: 30_000 }).toBe(true);
    office.conflict([...office.agents().keys()].at(-1)!, "cart.ts", NOTE);
    await expect.poll(() => app.keeps(NOTE), { timeout: 10_000 }).toBe(true);
  };
  const kit: CodexKit = await codexKit(o, steps(noted));
  if (base) {
    fs.writeFileSync(path.join(kit.computer.repo, "cart.ts"), base);
    kit.computer.git("commit", "-qam", "more");
  }
  shareRepo(kit.computer, kit.computer.repo, "app").push("kim-cart", "cart.ts", kims);
  return { kit, codex: await kit.open() };
}
const check = isoplanToolStep("check_conflict", { file: "cart.ts", branch: "kim-cart" });

test.for<Approvals>(["on-request", "never", "auto-review"])("with approvals set to %s, a real conflict is found and fitted, and the person reads one line of it", async (approvals) => {
  const { kit, codex } = await opened({ approvals, sandbox: "workspace-write" }, "export const total = 3;\n", (noted) => ({
    edit: [EDIT, { ...shellStep("echo on"), after: noted }, check, FIT, REPORT],
  }));
  await codex.type("RUN:edit");
  await codex.until(/Hook · Isoplan · Conflict resolved with/, { ms: 60_000 });
  await codex.until(/Done\./);
  // Under the prompt too, with its meter, until their next prompt.
  await codex.until(/^ *Isoplan {2}Conflict resolved with Kim's agent · Cart total +▮▮▯ medium/m);
  const [, , found] = kit.model.toolOutputs();
  expect(found).toMatch(/conflict in git[^]*export const total = 2;[^]*export const total = 3;/);
  const screen = codex.text(true);
  expect(screen.replace(/\s+/g, " ")).toContain(RESOLVED);
  expect(screen.match(/Hook · Isoplan · Conflict resolved with/g)).toHaveLength(1);
  expect(screen).not.toMatch(/Possible conflict|Allow|<<<<<<</);
  // The check left nothing in the person's repo.
  expect(kit.computer.git("status", "--short")).toBe("M cart.ts");
  expect(kit.computer.git("branch", "--all")).not.toContain("kim-cart");
  expect(await profileCount(kit)).toEqual({ started: 1, subagents: 0, conflicts: 1 });
});

test("told only the file, as an agent held at the end of its turn is, it is given the note and then the check", async () => {
  const { kit, codex } = await opened({ approvals: "on-request", sandbox: "workspace-write" }, "export const total = 3;\n", (noted) => ({
    edit: [EDIT, { say: "All done.", after: noted }, isoplanToolStep("check_conflict", { file: "cart.ts" }), check, FIT, REPORT],
  }));
  await codex.type("RUN:edit");
  await codex.until(/Hook · Isoplan · Conflict resolved with/, { ms: 60_000 });
  const [, alone, found] = kit.model.toolOutputs();
  expect(alone).toContain(NOTE);
  expect(found).toContain("conflict in git");
  // Given once: the note isn't in the second answer again.
  expect(found).not.toContain(NOTE);
  expect(await profileCount(kit)).toEqual({ started: 1, subagents: 0, conflicts: 1 });
});

test("two changes git merges by itself show the person nothing", async () => {
  const cart = (vat: number) => `export const total = 1;\n${"// A line of the cart's.\n".repeat(9)}export const vat = ${vat};\n`;
  const { kit, codex } = await opened({ approvals: "on-request", sandbox: "workspace-write" }, cart(20), (noted) => ({ edit: [EDIT, { ...shellStep("echo on"), after: noted }, check] }), cart(19));
  await codex.type("RUN:edit");
  await codex.until(/Done\./, { ms: 60_000 });
  expect(kit.model.toolOutputs().at(-1)).toContain("don't conflict in git. Carry on, and don't report anything.");
  await sleep(1500);
  expect(codex.text(true)).not.toMatch(/conflict resolved|Possible conflict/i);
});

test("a subagent settles the conflict of its own edit, and the person reads its line in their session", async () => {
  const { kit, codex } = await opened({ approvals: "on-request", sandbox: "workspace-write" }, "export const total = 3;\n", (noted) => ({
    lead: [subagentStep("RUN:helper"), waitForSubagentsStep(60_000)],
    helper: [EDIT, { ...shellStep("echo on"), after: noted }, check, FIT, REPORT],
  }));
  await codex.type("RUN:lead");
  await expect.poll(() => kit.model.toolOutputs().some((output) => output.includes("conflict in git")), { timeout: 60_000 }).toBe(true);
  await codex.until(/Done\./, { ms: 60_000 });
  await sleep(1500);
  expect(codex.text(true)).toContain("Hook · Isoplan · Conflict resolved with");
  expect(await profileCount(kit)).toEqual({ started: 1, subagents: 1, conflicts: 1 });
});
