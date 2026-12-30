// What becomes of an owner's multiplayer session in real Codex (isoplan-app#530) when something around it
// changes: Isoplan's app starts again, Codex is closed and opened with `codex resume`, the person goes on to
// another session in the same window, or forks theirs, and Adam goes away, comes back, or it ends.

import { expect, test } from "vitest";
import { openAppServer } from "./app-server.js";
import { KEYS, sleep, type CodexKit } from "./kit.js";
import { IS_LIVE, ownersSession } from "./owners-session.js";
import type { Screen } from "./screen.js";

const WINDOWS = [
  ["as Codex opens one by default", true],
  ["in a window of its own", false],
] as const;
const soon = { timeout: 40_000, interval: 200 };
const ONE = "mpp-000000000001";
const shown = ({ office }: CodexKit) => office.sent.filter(({ type }) => type === "multiplayer-point-shown").map(({ point }) => point);
const count = (codex: Screen, line: RegExp) => codex.text(true).match(new RegExp(line, "g"))?.length ?? 0;

test("Isoplan's app starting again changes nothing: what is said goes on from there, and no message comes twice", async () => {
  const { kit, codex, adam } = await ownersSession();
  await codex.type("one");
  await expect.poll(() => adam.heard(kit.office), soon).toEqual(["owner: one", "agent: Done.", "--"]);
  adam.sends(kit.office, { kind: "heads-up", text: "The table is renamed." });
  await expect.poll(() => shown(kit), soon).toEqual([ONE]);
  adam.sends(kit.office, { id: ONE, kind: "heads-up", text: "The table is renamed.", state: "used", by: "agent", words: "Noted." });
  await expect.poll(() => shown(kit).length, soon).toBeGreaterThan(1);
  await sleep(3000);
  const [before, lines] = [adam.heard(kit.office).length, count(codex, /a message from Adam has come/)];
  await kit.app.stop();
  await codex.type("two");
  await codex.until(/two[^]*Done\./, { ms: 40_000 });
  await kit.app.start();
  await expect.poll(() => codex.footer(), soon).toMatch(IS_LIVE);
  await codex.type("three");
  await expect.poll(() => adam.heard(kit.office).slice(before), soon).toContain("owner: three");
  await sleep(4000);
  expect(adam.heard(kit.office).slice(before).filter((words) => words !== "--")).toEqual(["owner: two", "agent: Done.", "owner: three", "agent: Done."]);
  expect(count(codex, /a message from Adam has come/)).toBe(lines);
  expect(count(codex, /Adam: Be aware of this/)).toBe(1);
});

test("in a session from an older Codex, which keeps no times, what was said with Isoplan's app away is never sent, and Adam's agent is told that some is missing", async () => {
  const older = async ({ computer }: CodexKit) => {
    const server = await openAppServer(computer);
    const { thread } = await server.call<{ thread: { id: string } }>("thread/start", { cwd: computer.repo, historyMode: "legacy" });
    await server.call("turn/start", { threadId: thread.id, input: [{ type: "text", text: "before he joined", text_elements: [] }] });
    await sleep(4000);
    await server.close();
    return thread.id;
  };
  const { kit, codex, adam } = await ownersSession({}, {}, { resumes: older });
  const missed = () => kit.office.sent.filter((message) => message.type === "multiplayer-said" && message.missed).length;
  await codex.type("one");
  await expect.poll(() => adam.heard(kit.office), soon).toEqual(["owner: one", "agent: Done.", "--"]);
  expect(missed()).toBe(0);
  await sleep(6000);
  await kit.app.stop();
  await codex.type("two");
  await codex.until(/two[^]*Done\./, { ms: 40_000 });
  await kit.app.start();
  await expect.poll(missed, soon).toBe(1);
  await codex.type("three");
  await expect.poll(() => adam.heard(kit.office), soon).toContain("owner: three");
  expect(adam.heard(kit.office).filter((words) => words !== "--")).toEqual(["owner: one", "agent: Done.", "owner: three", "agent: Done."]);
});

test.each(WINDOWS)("Codex closed and opened with `codex resume` is multiplayer still, says so, and gets what came meanwhile: a session %s", async (_, background) => {
  const { kit, codex, adam, id } = await ownersSession({ background });
  await codex.type("one");
  await expect.poll(() => adam.heard(kit.office), soon).toEqual(["owner: one", "agent: Done.", "--"]);
  await sleep(2000);
  expect(await codex.quit()).toBe(true);
  await sleep(3000);
  adam.sends(kit.office, { kind: "question", text: "Does it work for guests?" });
  const again = await kit.open({ args: ["resume", id] });
  await expect.poll(() => again.footer(), soon).toMatch(IS_LIVE);
  await again.type("two");
  await again.until(/Isoplan · This session is multiplayer with Adam/, { ms: 40_000 });
  await again.until(/Adam: A question\. Does it work for guests\?/, { ms: 40_000 });
  await expect.poll(() => shown(kit), soon).toContain(ONE);
  await expect.poll(() => adam.heard(kit.office).filter((words) => words.startsWith("owner")), soon).toEqual(["owner: one", "owner: two"]);
});

test.each([
  ["/new", "as Codex opens one by default", true],
  ["/new", "in a window of its own", false],
  ["/clear", "as Codex opens one by default", true],
  ["/clear", "in a window of its own", false],
])("after %s the new session isn't multiplayer, its person reads where that went, and nothing of theirs is passed on until they go back to it: a session %s", async (command, _, background) => {
  const { kit, codex, adam } = await ownersSession({ background });
  await codex.type("one");
  await expect.poll(() => adam.heard(kit.office), soon).toEqual(["owner: one", "agent: Done.", "--"]);
  await sleep(3000);
  await codex.type(command);
  await sleep(4000);
  if (/Where should the new conversation run/.test(codex.text())) await codex.press(KEYS.enter);
  await sleep(1000);
  await codex.type("something else");
  await expect.poll(() => kit.app.sessions().length, soon).toBe(2);
  await sleep(6000);
  await codex.type("and more");
  // Codex breaks a line after the `/` too, where it comes to the edge.
  await codex.until(/Your multiplayer session with Adam stayed with your earlier conversation[^]*To go back to it: \/\s*resume\./, { ms: 40_000 });
  expect(codex.footer()).not.toContain("Multiplayer with");
  expect(adam.heard(kit.office)).toEqual(["owner: one", "agent: Done.", "--"]);
  await codex.type("$isoplan:multiplayer end");
  await codex.until(/isn't multiplayer, so there is nothing to end/);
  // The way back it names: Codex's list of sessions, with this one first and the one before it next.
  await codex.type("/resume");
  await codex.until(/Resume a previous session[^]*ago/);
  await sleep(1000);
  await codex.press(KEYS.down);
  await sleep(500);
  await codex.press(KEYS.enter);
  await expect.poll(() => codex.footer(), soon).toMatch(IS_LIVE);
  await codex.type("two");
  await expect.poll(() => adam.heard(kit.office), soon).toEqual(["owner: one", "agent: Done.", "--", "owner: two", "agent: Done.", "--"]);
});

test.each(WINDOWS)("a /fork isn't multiplayer, and its person reads where that went: a session %s", async (_, background) => {
  const { kit, codex, adam } = await ownersSession({ background });
  await codex.type("one");
  await expect.poll(() => adam.heard(kit.office), soon).toEqual(["owner: one", "agent: Done.", "--"]);
  await codex.type("/fork");
  await sleep(3000);
  if (/Where should the (new|forked) conversation run/.test(codex.text())) await codex.press(KEYS.enter);
  await sleep(2000);
  await codex.type("in the fork");
  await expect.poll(() => kit.app.sessions().length, soon).toBe(2);
  await sleep(3000);
  await codex.type("and more");
  await codex.until(/Your multiplayer session with Adam stayed with your earlier conversation/, { ms: 40_000 });
  expect(codex.footer()).not.toContain("Multiplayer with");
  expect(adam.heard(kit.office)).toEqual(["owner: one", "agent: Done.", "--"]);
});

test("while Adam is away nothing goes to him, once he is back he gets what he missed, and once it ended nothing more, which both the person and their agent read", async () => {
  const { kit, codex, adam } = await ownersSession();
  await codex.type("one");
  await expect.poll(() => adam.heard(kit.office), soon).toEqual(["owner: one", "agent: Done.", "--"]);
  const from = (kit.office.sent.filter(({ type }) => type === "multiplayer-said").flatMap(({ said }) => said as { at: string }[]).at(-1)!).at;
  adam.tell(kit.office, { listening: false, otherAway: true });
  await expect.poll(() => codex.footer(), soon).toMatch(/Multiplayer with Adam · their session is closed or offline now/);
  await codex.type("two");
  await codex.until(/two[^]*Done\./, { ms: 40_000 });
  await sleep(4000);
  expect(adam.heard(kit.office)).toHaveLength(3);
  await codex.type("$isoplan:multiplayer");
  await codex.until(/Adam's session is closed or offline now, so their agent isn't reading along/);
  adam.tell(kit.office, { listening: true, otherAway: undefined, passOn: { from } });
  await expect.poll(() => adam.heard(kit.office).slice(3), soon).toEqual(["owner: two", "agent: Done.", "--"]);
  await expect.poll(() => codex.footer(), soon).not.toContain("offline");

  adam.tell(kit.office, { state: "ended", listening: false, ended: "Adam ended it.", news: true });
  await expect.poll(() => codex.footer(), soon).not.toContain("Multiplayer with");
  await codex.type("three");
  await codex.until(/Isoplan · Your multiplayer session with Adam ended: Adam ended it\./, { ms: 40_000 });
  await expect.poll(() => kit.model.wasTold("the multiplayer session with Adam has ended"), soon).toBe(true);
  await sleep(4000);
  expect(adam.heard(kit.office)).toHaveLength(6);
  await codex.type("four");
  await sleep(4000);
  expect(count(codex, /ended: Adam ended it/)).toBe(1);
});
