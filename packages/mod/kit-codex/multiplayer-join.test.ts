// A person joins a multiplayer session (isoplan-app#530) in the Codex session they have open: with a number
// under Isoplan's footer or in $isoplan:menu, and reads one line, while their agent starts with a brief that
// they never see. Later and No are answers too.

import fs from "node:fs";
import { expect, test } from "vitest";
import { colleagueSessionsPath } from "../src/multiplayer/colleague-sessions.js";
import type { Approvals } from "./codex-home.js";
import { BRIEF, invitationOffice } from "./invitation-office.js";
import { codexKit, KEYS, sleep, type CodexKit, type KitOptions } from "./kit.js";
import { runCodex } from "./run-codex.js";
import type { Screen } from "./screen.js";
import type { Step } from "./scripted-model.js";

const OFFERED = /Isoplan\s+Adam invites you · Refund button\s+1 Join\s+2 Remind me later\s+3 Decline\s+then Enter/;
const JOINED = /↳ Hook · Isoplan · Joined Adam · Refund button\. Your agent now hears/;
const IN_IT = /Isoplan\s+Multiplayer with Adam/;

/** Codex in the repo, new and empty, with Adam's invitation waiting under it. */
async function opened(o: KitOptions = {}, scripts: Record<string, Step[]> = {}) {
  const adam = invitationOffice();
  const kit = await codexKit({ ...o, office: adam.options }, scripts);
  adam.invites(kit.office);
  const codex = await kit.open();
  await codex.until(OFFERED, { ms: 40_000 });
  return { adam, kit, codex };
}

const recorded = (kit: CodexKit): object[] => {
  const file = colleagueSessionsPath(kit.computer.claudeDir);
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as { sessions: object[] }).sessions : [];
};
const answers = (kit: CodexKit) => kit.office.sent.filter(({ type }) => type === "multiplayer-invitation-answer");

/** The session is Adam's colleague's, its agent has the brief, and its person sees none of that. */
async function isIn({ adam, kit, codex }: Awaited<ReturnType<typeof opened>>): Promise<void> {
  await codex.until(JOINED, { ms: 60_000 });
  await codex.until(/Done\./);
  await codex.until(IN_IT);
  expect(kit.model.wasTold(BRIEF)).toBe(true);
  expect(codex.text(true)).not.toMatch(/ADAMS-BRIEF|How to begin|write_stdin/);
  expect(recorded(kit)).toMatchObject([{ session: adam.session()!.replace("codex:", ""), server: kit.office.url, owner: "Adam" }]);
  await expect.poll(() => kit.office.agents().size, { timeout: 30_000 }).toBe(1);
}

test.for<Approvals>(["on-request", "never"])("1 joins it, with approvals set to %s: the session is on record as a colleague's, its agent starts with the brief, and its person reads one line", async (approvals) => {
  const all = await opened({ approvals });
  const { kit, codex } = all;
  await codex.type("1");
  await isIn(all);
  expect(kit.model.requests).toHaveLength(1);
  // From now on a number is an answer to the agent.
  await codex.type("1");
  await expect.poll(() => kit.model.requests.length, { timeout: 20_000 }).toBe(2);
});

test.for<[Approvals, (codex: Screen) => Promise<void>]>([
  ["on-request", (codex) => codex.press(KEYS.enter)],
  ["never", (codex) => codex.type("1")],
])("$isoplan:menu joins it too, with approvals set to %s: from a menu with the arrow keys, else from a list by its number", async ([approvals, join]) => {
  const all = await opened({ approvals });
  const { codex } = all;
  await codex.type("$isoplan:menu");
  await codex.until(/Is a limit of 100 right\?[^]*Join to talk it through with your agent in this session, which is then told not to change the code\s+here/, { ms: 40_000 });
  await codex.until(/Adam invites you: Refund button · app/);
  await join(codex);
  await isIn(all);
});

test("2 puts it off in this session, and a new one still offers it; there 3 declines it, once the person has said so again", async () => {
  const { kit, codex: first } = await opened({ approvals: "never" });
  await first.type("2");
  await first.until(/Remind you of Adam.s invitation in:\s+0\. Back\s+1\. 15 min/, { ms: 40_000 });
  await first.type("1");
  await first.until(/Isoplan will remind you here at [\d:]+[^]*of Adam's invitation · Refund button\./);
  await expect.poll(() => first.footer(), { timeout: 20_000 }).not.toContain("invites you");
  const codex = await kit.open();
  await codex.until(OFFERED, { ms: 40_000 });
  await codex.type("3");
  await codex.until(/Decline Adam's invitation\?\s+0\. No, keep it\s+1\. Yes, decline/);
  expect(answers(kit)).toEqual([]);
  await codex.type("1");
  await codex.until(/Declined Adam's invitation · Refund button\. Adam will be told\./);
  expect(answers(kit)).toMatchObject([{ answer: "decline" }]);
  expect(kit.model.requests).toEqual([]);
});

test("a session that was asked something can't join: there 1 is the model's, and the footer says where to; nor does 1 that a program sends join a new one", async () => {
  const { kit, codex } = await opened({ approvals: "never", background: true });
  await expect.poll(() => kit.app.sessions().length, { timeout: 20_000 }).toBe(1);
  runCodex(kit.computer, "queue", "--thread", kit.app.sessions()[0]!, "--message", "1");
  await codex.until(/› 1[^]*Done\./, { ms: 40_000 });
  await codex.until(/Adam invites you · Refund button: open a new Codex session in app to join/);
  await codex.type("1");
  await expect.poll(() => kit.model.requests.length, { timeout: 20_000 }).toBe(2);
  expect([answers(kit), recorded(kit)]).toEqual([[], []]);
});

test("Esc right after 1: the join stands, the footer says so once it is there, and what they type next has the brief with it", async () => {
  const { adam, kit, codex } = await opened({ approvals: "on-request" });
  let answer = () => {};
  adam.beforeJoin = () => new Promise<void>((resolve) => (answer = resolve));
  await codex.type("1");
  await expect.poll(() => answers(kit).length, { timeout: 20_000 }).toBe(1);
  await codex.press(KEYS.esc);
  await sleep(1000);
  answer();
  await codex.until(/Joined Adam · Refund button[^]*Type anything to begin\./, { ms: 40_000 });
  expect(recorded(kit)).toHaveLength(1);
  expect(kit.model.requests).toEqual([]);
  await codex.type("What is it about?");
  await codex.until(/What is it about\?[^]*Done\./, { ms: 40_000 });
  expect(kit.model.wasTold(BRIEF)).toBe(true);
  await codex.until(IN_IT);
  expect(codex.text(true)).not.toContain("ADAMS-BRIEF");
});
