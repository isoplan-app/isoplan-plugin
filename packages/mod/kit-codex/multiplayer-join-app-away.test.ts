// Isoplan's app stops while a person's join of a multiplayer session (isoplan-app#530) is on its way, as it
// does with each update, and the office takes a moment to greet the one that starts next: the join stands, so
// the session is a colleague's on this computer too, whose agent has the brief and doesn't change the code,
// and whose words go to no other office.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { colleagueSessionsPath } from "../src/multiplayer/colleague-sessions.js";
import { BRIEF, invitationOffice } from "./invitation-office.js";
import { codexKit, editStep, sleep, type CodexKit } from "./kit.js";
import { tellWhereCodexIs } from "./where-codex-is.js";

const GREETS_AFTER_MS = 1500;

test("the join goes on with the next app, however late the office greets that", async () => {
  const adam = invitationOffice();
  const replies = adam.options.replies!;
  const greet = replies.runner!;
  let greeted = 0;
  replies.runner = (message, session, tell) => {
    if (!greeted++) return greet(message, session, tell);
    setTimeout(() => kit.office.sayToApp({ v: 1, ...greet(message, session, tell)! }), GREETS_AFTER_MS);
    return undefined;
  };
  const edit = editStep("*** Update File: cart.ts\n@@\n-export const total = 1;\n+export const total = 2;");
  const kit: CodexKit = await codexKit({ office: adam.options, secondOffice: { sources: ["claude-code", "codex"] }, approvals: "never" }, { edit: [edit, { say: "Edited." }], quote: [{ say: "Adam writes ADAMS-WORDS." }] });
  const cart = () => fs.readFileSync(path.join(kit.computer.repo, "cart.ts"), "utf8");
  const before = cart();
  await tellWhereCodexIs(kit.computer);
  adam.invites(kit.office);
  const codex = await kit.open();
  await codex.until(/Adam invites you.*1 Join/, { ms: 40_000 });
  let accepts = 0;
  // The first accept is taken by the office, and no app is there to hear so.
  adam.beforeJoin = async () => void (accepts++ === 0 && (await kit.app.stop()));
  await codex.type("1");
  await expect.poll(() => accepts, { timeout: 30_000 }).toBe(1);
  await sleep(1500);
  await kit.app.start();

  await codex.until(/Joined Adam · Refund button/, { ms: 60_000 });
  const record = JSON.parse(fs.readFileSync(colleagueSessionsPath(kit.computer.claudeDir), "utf8")) as { sessions: object[] };
  expect(record.sessions).toMatchObject([{ session: adam.session()!.replace("codex:", ""), server: kit.office.url, owner: "Adam" }]);
  await expect.poll(() => kit.model.wasTold(BRIEF), { timeout: 20_000 }).toBe(true);
  await codex.type("RUN:edit");
  await codex.until(/Edited\./, { ms: 60_000 });
  expect(cart()).toBe(before);
  await codex.type("RUN:quote");
  await codex.until(/ADAMS-WORDS/, { ms: 60_000 });
  await expect.poll(() => kit.office.heard("ADAMS-WORDS"), { timeout: 30_000 }).toBe(true);
  expect(kit.secondOffice!.heard("ADAMS-WORDS")).toBe(false);
});
