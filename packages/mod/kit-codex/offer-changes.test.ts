// The footer's numbers mean the invitation or the handover it offers, and which of them that is can change
// between a person's number and their Enter: nothing is done then that they didn't pick.

import { expect, test } from "vitest";
import { HANDOVER_BRANCH, handoverOffice } from "./handover-office.js";
import { invitationOffice } from "./invitation-office.js";
import { codexKit, KEYS, sleep } from "./kit.js";
import { shareRepo } from "./shared-repos.js";

const CHANGED = /What Isoplan offers under the prompt has just changed/;

/** Kim's handover waits, and Adam's invitation once he sends it. */
async function both() {
  const adam = invitationOffice();
  const kim = handoverOffice();
  const kit = await codexKit({ office: { ...kim.options, ...adam.options, replies: { ...kim.options.replies, ...adam.options.replies } } });
  const { remote, push } = shareRepo(kit.computer, kit.computer.repo, "app");
  kim.wait(kit.office, { title: "Cart total", brief: "The total is off by one.", repos: [{ path: ".", remote, branch: HANDOVER_BRANCH, commit: push(HANDOVER_BRANCH, "total.ts", "export const total = 1;\n") }] });
  return { adam, kit, branch: () => kit.computer.git("branch", "--show-current") };
}

test("1 typed for a handover joins nothing as an invitation takes its place; typed again it joins", async () => {
  const { adam, kit, branch } = await both();
  const codex = await kit.open();
  await codex.until(/Handover from Kim\s+1 Take it/);
  await codex.press("1");
  adam.invites(kit.office);
  await sleep(150);
  await codex.press(KEYS.enter);
  await codex.until(CHANGED);
  await codex.until(/1 Join/);
  await sleep(2500);
  expect([adam.session(), branch(), kit.model.requests]).toEqual([null, "voucher-fix", []]);
  await codex.type("1");
  await codex.until(/Joined Adam/);
});

test("1 typed to join takes no handover as the invitation is taken back; typed again it takes it", async () => {
  const { adam, kit, branch } = await both();
  adam.invites(kit.office);
  const codex = await kit.open();
  await codex.until(/1 Join/);
  await codex.press("1");
  adam.takesItBack();
  await sleep(150);
  await codex.press(KEYS.enter);
  await codex.until(CHANGED);
  await codex.until(/Handover from Kim\s+1 Take it/);
  await sleep(2500);
  expect([adam.session(), branch(), kit.model.requests]).toEqual([null, "voucher-fix", []]);
  await codex.type("1");
  await codex.until(/Took over Kim's handover/);
  expect(branch()).toBe(HANDOVER_BRANCH);
});
