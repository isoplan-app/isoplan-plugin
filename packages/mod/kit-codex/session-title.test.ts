// What a session goes by in the office: the name Codex makes up for it, and never the words its person
// typed, which Codex uses as its name until then.

import { expect, test } from "vitest";
import { codexKit, sleep } from "./kit.js";

const PROMPT = "Work out why vouchers fail for Kim";

test.each([
  ["as Codex opens one by default", true],
  ["in a window of its own", false],
])("a session goes by the name Codex made up for it, and its first prompt is never sent: one %s", async (_, background) => {
  const kit = await codexKit({ background }, {});
  const codex = await kit.open();
  await codex.type(PROMPT);
  await codex.until(/Done\./);
  await expect.poll(() => kit.office.heard('"title":"A session"'), { timeout: 20_000 }).toBe(true);
  await codex.type("And for Sam");
  await codex.until(/And for Sam[^]*Done\./);
  await sleep(3000);
  expect(kit.office.heard("Work out")).toBe(false);
  expect(kit.office.heard("for Sam")).toBe(false);
});
