// What the owner of a Codex session and their agent say goes to the colleague who joined, as they say it
// (isoplan-app#530), in real Codex: from when they joined, without what tools print, and with the owner's
// words that no hook tells of, such as an answer to a question. A secret in it is held back.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { KEYS, shellStep, sleep, type CodexKit } from "./kit.js";
import { ownersSession } from "./owners-session.js";

const WINDOWS = [
  ["as Codex opens one by default", true],
  ["in a window of its own", false],
] as const;
const soon = { timeout: 20_000, interval: 200 };

/** Every file that Isoplan keeps on the computer. */
function isoplansFiles({ computer }: CodexKit): string[] {
  const folder = path.join(computer.claudeDir, "isoplan");
  return (fs.readdirSync(folder, { recursive: true }) as string[]).map((file) => path.join(folder, file)).filter((file) => fs.statSync(file).isFile());
}
const holding = (kit: CodexKit, text: string) => isoplansFiles(kit).filter((file) => fs.readFileSync(file, "utf8").includes(text));

test.each(WINDOWS)("it goes on as the turn runs, a prompt added to it too, and nothing from before they joined or of what a tool printed: a session %s", async (_, background) => {
  let goOn = () => {};
  const held = new Promise<void>((resolve) => (goOn = resolve));
  const { kit, codex, adam } = await ownersSession({ background }, { talk: [{ ...shellStep("echo PRINTED"), words: "I will use a table." }, { ...shellStep("echo two"), after: () => held }, { say: "All done." }] }, { first: "from before Adam" });
  await codex.type("RUN:talk");
  await expect.poll(() => adam.heard(kit.office), soon).toEqual(["owner: RUN:talk", "agent: I will use a table."]);
  await codex.type("make it a list");
  goOn();
  await expect.poll(() => adam.heard(kit.office), soon).toEqual(["owner: RUN:talk", "agent: I will use a table.", "owner: make it a list", expect.stringMatching(/^agent: (All done|Done)\.$/), "--"]);
  await sleep(4000);
  expect(adam.heard(kit.office)).toHaveLength(5);
  for (const words of ["PRINTED", "from before Adam"]) expect(JSON.stringify(adam.heard(kit.office))).not.toContain(words);
  // It is passed on, and never kept.
  expect(holding(kit, "I will use a table.")).toEqual([]);
});

test("a question the agent asks and what its person picks are both passed on", async () => {
  const ask = { call: { name: "request_user_input_async", arguments: JSON.stringify({ questions: [{ title: "Table or list?", options: ["Table", "List"] }] }) } };
  let goOn = () => {};
  const held = new Promise<void>((resolve) => (goOn = resolve));
  const { kit, codex, adam } = await ownersSession({}, { ask: [ask, { ...shellStep("echo go"), after: () => held }, { say: "On it." }] });
  await codex.type("RUN:ask");
  await codex.until(/shift\+← to answer/, { ms: 40_000 });
  await codex.press("\x1b[1;2D");
  await codex.until(/› 1\. Table/);
  await codex.press(KEYS.down);
  await codex.press(KEYS.enter);
  await sleep(500);
  goOn();
  await expect.poll(() => adam.heard(kit.office), soon).toEqual(["owner: RUN:ask", "agent: Table or list?\n- Table\n- List", "owner: List", expect.stringMatching(/^agent: /), "--"]);
});

test("a long answer goes as far as fits, a secret not at all, and what was said before Esc does", async () => {
  const secret = ["AKIA", "Q3EGPIUTWO5YXJ7R"].join("");
  const { kit, codex, adam } = await ownersSession({}, { long: [{ say: `Begin ${"word ".repeat(2500)}end` }], secret: [{ say: `The key is ${secret}` }], never: [{ ...shellStep("echo a"), words: "Before you stopped me." }, { say: "Never.", after: () => sleep(60_000) }] });
  await codex.type("RUN:long");
  await expect.poll(() => adam.heard(kit.office).at(-1), soon).toBe("--");
  const [, long = ""] = adam.heard(kit.office);
  expect(long.startsWith("agent: Begin word")).toBe(true);
  expect(long.length).toBeLessThan(8100);
  expect(JSON.stringify(kit.office.sent)).toContain('"cut":true');
  await codex.type("RUN:secret");
  await expect.poll(() => adam.heard(kit.office).slice(3), soon).toEqual(["owner: RUN:secret", "agent: (withheld)", "--"]);
  expect(kit.office.heard(secret)).toBe(false);
  await codex.type("RUN:never");
  await expect.poll(() => adam.heard(kit.office).slice(6), soon).toEqual(["owner: RUN:never", "agent: Before you stopped me."]);
  await codex.press(KEYS.esc);
  await expect.poll(() => adam.heard(kit.office).slice(6), soon).toEqual(["owner: RUN:never", "agent: Before you stopped me.", "--"]);
});
