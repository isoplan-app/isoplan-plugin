// A /fork in real Codex holds the whole conversation of the session it was made from. So one of a
// colleague's session in a multiplayer session is on this computer's record as one by the time its agent
// can do anything, and goes to that office alone; one of any other session is an ordinary session.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { colleagueSessionsPath } from "../src/multiplayer/colleague-sessions.js";
import { codexKit, KEYS, shellStep, sleep, type CodexKit } from "./kit.js";
import type { Screen } from "./screen.js";
import { tellWhereCodexIs } from "./where-codex-is.js";

const WINDOWS = [
  ["as Codex opens one by default", true],
  ["in a window of its own", false],
] as const;

/** The ids of the sessions the app was told of, the newest last: Codex's ids begin with their time. */
const sessions = (kit: CodexKit) => kit.app.sessions().sort();
const recorded = (kit: CodexKit): string[] => (JSON.parse(fs.readFileSync(colleagueSessionsPath(kit.computer.claudeDir), "utf8")) as { sessions: { session: string }[] }).sessions.map(({ session }) => session);

/** Has `session` on the record as Noor's, of a multiplayer session with Adam in the first office, as a runner that starts finds it. */
async function isColleagues(kit: CodexKit, session: string): Promise<void> {
  await kit.app.stop();
  const file = colleagueSessionsPath(kit.computer.claudeDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ sessions: [{ session, server: kit.office.url, owner: "Adam", at: new Date().toISOString() }] }));
  await kit.app.start();
}

async function fork(codex: Screen): Promise<void> {
  await codex.type("/fork");
  await sleep(3000);
  if (/Where should the (new|forked) conversation run/.test(codex.text())) await codex.press(KEYS.enter);
  await sleep(2000);
}

test.each(WINDOWS)("a fork of a fork of a colleague's session is one before its agent's first call, though nothing was asked in the one between, in a session %s", async (_, background) => {
  let atFirstCall: string[] = [];
  const kit: CodexKit = await codexKit({ background, secondOffice: { sources: ["claude-code", "codex"] } }, { look: [{ ...shellStep("echo one"), after: async () => (atFirstCall = recorded(kit)) }, { say: "All done." }] });
  await tellWhereCodexIs(kit.computer);
  const codex = await kit.open();
  await codex.type("hello there");
  await codex.until(/Done\./, { ms: 40_000 });
  const [first = ""] = sessions(kit);
  await isColleagues(kit, first);
  await fork(codex);
  await fork(codex);
  await codex.type("RUN:look in the fork");
  await codex.until(/All done\./, { ms: 60_000 });
  const last = sessions(kit).at(-1)!;
  expect(atFirstCall).toEqual([first, last]);
  await expect.poll(() => kit.office.heard(`codex:${last}`) && kit.office.heard("Multiplayer with Adam"), { timeout: 30_000 }).toBe(true);
  await sleep(3000);
  expect([kit.secondOffice!.heard(last), kit.secondOffice!.heard("in the fork")]).toEqual([false, false]);
});

test("a fork of an ordinary session is an ordinary one, on a computer with a colleague's session on its record", async () => {
  const kit = await codexKit({ secondOffice: { sources: ["claude-code", "codex"] } });
  await tellWhereCodexIs(kit.computer);
  await isColleagues(kit, "01a2c268-8b98-72e3-8a21-9a49c67d53b8");
  const codex = await kit.open();
  await codex.type("hello there");
  await codex.until(/Done\./, { ms: 40_000 });
  await fork(codex);
  await codex.type("and now this");
  await expect.poll(() => sessions(kit).length, { timeout: 40_000 }).toBe(2);
  const [, last = ""] = sessions(kit);
  await expect.poll(() => [kit.office, kit.secondOffice!].map((office) => office.heard(`codex:${last}`)), { timeout: 30_000 }).toEqual([true, true]);
  expect(recorded(kit)).toHaveLength(1);
  expect(kit.office.heard("Multiplayer with Adam")).toBe(false);
});
