// What waits for the person in their office, in the footer of a real session: with its numbers only where
// typing one does something, which takes Isoplan's hooks, and those run only once the person lets them.

import { PROTOCOL_VERSION as v } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { writeCodexRecord } from "../src/runner/codex-record.js";
import type { Approvals } from "./codex-home.js";
import { getCodex } from "./get-codex.js";
import { codexKit, KEYS, sleep, trustAll, type CodexKit, type KitOptions } from "./kit.js";
import type { Screen } from "./screen.js";

const NUMBERS = /Handover from Kim\s+1 Take it\s+2 Remind me later\s+3 Reject\s+then Enter/;
const NOT_APPROVED = /Handover from Kim: to take it, close Codex, open it again and choose\s+"Trust all and continue"/;

/** Kim's handover waits in the office for the person here, made in the repo `project`. */
const wait = (kit: CodexKit, project = "github.com/team/app") =>
  kit.office.sayToApp({ type: "handovers", v, waiting: [{ id: "h7k2", from: "Kim", code: "K4P9-2QXA", project, linkSecret: "s".repeat(32), task: false, title: "Refund button", repos: [{ path: ".", remote: `https://${project}.git` }] }], given: [], took: [], rejected: [] });

/** With Codex's own place written down, as Isoplan does when Codex has started it: which hooks may run is asked of that Codex. */
async function opened(o: KitOptions = {}) {
  const kit = await codexKit(o);
  await writeCodexRecord(kit.computer.claudeDir, { command: [getCodex().codex], home: kit.computer.codexHome });
  return kit;
}

const continueWithoutTrusting = async (codex: Screen) => {
  await codex.until(/Trust all and continue/);
  for (const key of [KEYS.down, KEYS.down, KEYS.enter]) await codex.press(key);
  await sleep(500);
  await codex.ready();
};

test.for<Approvals>(["never", "on-request"])("a waiting handover has its numbers before the first prompt, and none once the session is at work, with approvals set to %s", async (approvals) => {
  const kit = await opened({ approvals });
  wait(kit);
  const codex = await kit.open({ cols: 80, rows: 30 });
  // No hook has come yet: Codex was asked.
  await codex.until(NUMBERS);
  expect(kit.model.requests).toHaveLength(0);
  await codex.type("hello");
  await codex.until(/Done\./);
  await codex.until(/Handover from Kim waiting[^]*start a new session in app\s+to take it,\s+or type\s+\$isoplan:menu for its\s+summary/);
  expect(codex.footer()).not.toMatch(/1 Take it/);
});

test("a handover of another repo says where to take it and how to read about it here, with no number", async () => {
  const kit = await opened();
  wait(kit, "github.com/team/shop");
  const codex = await kit.open();
  await codex.until(/Handover from Kim waiting: Refund button · start a new session in shop to take it,\s+or type\s+\$isoplan:menu\s+for its\s+summary/);
  expect(codex.footer()).not.toMatch(/1 Take it/);
  // Typed in this very session, it does.
  await codex.type("$isoplan:menu");
  await codex.until(/Isoplan\s+Handover from Kim: Refund button · shop\s+0\. Close\s+1\. Remind me later\s+2\. Reject/);
});

test("a session opened without letting Isoplan's hooks run says what to do, also after they were let run in another; a new session in it has the numbers", async () => {
  const kit = await opened({ hooks: "not-trusted" });
  wait(kit);
  const first = await kit.open();
  await continueWithoutTrusting(first);
  await first.until(NOT_APPROVED);
  const second = await kit.open();
  await trustAll(second);
  await second.until(NUMBERS);
  // Codex reads its hooks as a session opens: what is typed in this one still doesn't reach them.
  await sleep(3000);
  expect(first.footer()).toMatch(NOT_APPROVED);
  await first.type("/new");
  await first.until(/Use current Git worktree/);
  await first.press(KEYS.enter);
  await first.until(NUMBERS);
});
