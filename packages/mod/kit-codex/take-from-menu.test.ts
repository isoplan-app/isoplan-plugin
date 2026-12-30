// Taking a waiting handover from a menu, for a person who has a footer of their own, and from the
// numbered list: the same take as with 1, with its brief for the model and one line for the person.

import { expect, test } from "vitest";
import { handoverOffice, HANDOVER_BRANCH, type KimsHandover } from "./handover-office.js";
import { codexKit, KEYS, type KitOptions } from "./kit.js";
import { shareRepo } from "./shared-repos.js";
import { tellWhereCodexIs } from "./where-codex-is.js";
import { choose, chooseByNumber } from "./work-menus.js";

const BRIEF = "Goal: the refund button. It is half built in refund.ts.";
const TAKEN = /Took over Kim's handover · Refund button/;

async function opened(o: KitOptions) {
  const office = handoverOffice();
  const kit = await codexKit({ ...o, office: office.options });
  await tellWhereCodexIs(kit.computer);
  const { remote, push } = shareRepo(kit.computer, kit.computer.repo, "app");
  const repos: KimsHandover["repos"] = [{ path: ".", remote, branch: HANDOVER_BRANCH, commit: push(HANDOVER_BRANCH, "refund.ts", "export const refund = 1;\n") }];
  office.wait(kit.office, { title: "Refund button", brief: BRIEF, repos });
  return { kit, codex: await kit.open(), branch: () => kit.computer.git("branch", "--show-current") };
}

test.for(["on-request", "auto-review"] as const)("a new window's own menu takes it, with nothing typed (%s)", async (approvals) => {
  const { kit, codex, branch } = await opened({ approvals, footer: false, background: true });
  await codex.until(/Refund button[^]*Take it/);
  await codex.press(KEYS.enter);
  await codex.until(TAKEN, { ms: 60_000 });
  await expect.poll(() => kit.model.wasTold(BRIEF), { timeout: 20_000 }).toBe(true);
  expect(branch()).toBe(HANDOVER_BRANCH);
});

test("the menu before the first prompt takes it, and the prompt goes to the model with the brief", async () => {
  const { kit, codex, branch } = await opened({ approvals: "on-request", footer: false });
  await codex.type("Go on with this");
  await choose(codex, "Take it");
  await codex.until(TAKEN, { ms: 60_000 });
  await expect.poll(() => kit.model.wasTold(BRIEF), { timeout: 20_000 }).toBe(true);
  expect(kit.model.wasTold("Go on with this")).toBe(true);
  expect(branch()).toBe(HANDOVER_BRANCH);
});

test("with approvals off, $isoplan:menu takes it from the list in the footer, which is gone then", async () => {
  const { kit, codex, branch } = await opened({ approvals: "never", sandbox: "danger-full-access" });
  await codex.until(/Refund button/);
  await codex.type("$isoplan:menu");
  // On the first page, whatever else there is to say.
  await codex.until(/Isoplan .*1\. Take it/);
  await chooseByNumber(codex, "Take it");
  await codex.until(TAKEN, { ms: 60_000 });
  await expect.poll(() => kit.model.wasTold(BRIEF), { timeout: 20_000 }).toBe(true);
  expect(branch()).toBe(HANDOVER_BRANCH);
  await expect.poll(() => codex.text()).not.toMatch(/Isoplan .*1\. Take it/);
});
