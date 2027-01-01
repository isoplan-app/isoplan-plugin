// The office gives no answer to a person's join of a multiplayer session (isoplan-app#530): their Codex
// session is still theirs. They can stop trying, and it stops by itself once this computer is taken off the
// office; then what they type goes to their agent, and the office is told to end what it may have joined.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { invitationOffice } from "./invitation-office.js";
import { codexKit } from "./kit.js";
import { tellWhereCodexIs } from "./where-codex-is.js";

/** A session on its way into Adam's, whose office has the accept and stays silent. */
async function joining() {
  const adam = invitationOffice();
  const kit = await codexKit({ office: adam.options, approvals: "never" });
  const file = path.join(kit.computer.claudeDir, "isoplan", "config.json");
  fs.writeFileSync(file, JSON.stringify({ ...(JSON.parse(fs.readFileSync(file, "utf8")) as object), codexJoinWaitSeconds: 2 }));
  await tellWhereCodexIs(kit.computer);
  adam.invites(kit.office);
  const codex = await kit.open();
  await codex.until(/Adam invites you.*1 Join/, { ms: 40_000 });
  let accepts = 0;
  adam.beforeJoin = () => (accepts++, new Promise(() => {}));
  await codex.type("1");
  await codex.until(/hasn't answered yet/, { ms: 30_000 });
  expect(accepts).toBe(1);
  return { kit, codex };
}

test("$isoplan:multiplayer end stops it, and the session goes on", async () => {
  const { kit, codex } = await joining();
  await codex.until(/Isoplan\s+Joining Adam…\s+To stop: \$isoplan:multiplayer end/);
  await codex.type("$isoplan:settings");
  await codex.until(/Isoplan\s+Settings\s+0\. Close/);
  await codex.type("0");
  await codex.until(/Isoplan\s+Joining Adam…/);
  await codex.type("$isoplan:multiplayer end");
  await codex.until(/You're not joining Adam any more\./);
  await expect.poll(() => kit.office.sent.filter(({ type }) => type === "multiplayer-end").length, { timeout: 30_000 }).toBe(1);
  await codex.type("fix the total");
  await codex.until(/Done\./);
  expect(codex.footer()).not.toMatch(/Joining|Adam invites you/);
});

test("once this computer is taken off the office it stops by itself, which the footer says", async () => {
  const { kit, codex } = await joining();
  kit.office.endPairing({ linkLastsMs: 600_000 });
  await codex.until(/You haven't joined Adam: this computer isn't connected/, { ms: 90_000 });
  await codex.type("fix the total");
  await codex.until(/Done\./);
});
