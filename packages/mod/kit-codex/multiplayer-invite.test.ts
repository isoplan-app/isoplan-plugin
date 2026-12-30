// An owner makes the Codex session they have open multiplayer (isoplan-app#530), in real Codex: they type
// $isoplan:multiplayer and a name, their agent writes the brief and invites that person, once, and only for
// them; or someone did so on the floor, and the agent is asked for the brief. The footer says where it
// stands from there until it ends, in the command, the menu or the office.

import { expect, test } from "vitest";
import { codexKit, isoplanToolStep, shellStep, sleep } from "./kit.js";
import { invitedOffice, MULTIPLAYER } from "./multiplayer-office.js";
import { IS_LIVE } from "./owners-session.js";
import { hex, queueScript } from "./queue-script.js";
import { tellWhereCodexIs } from "./where-codex-is.js";
import { choose } from "./work-menus.js";

const WINDOWS = [
  ["as Codex opens one by default", true],
  ["in a window of its own", false],
] as const;

const BRIEFED = { title: "Refund button", summary: "Adds a refund button to the orders page.", brief: "The orders page has no way to refund yet." };
const invites = (person: string) => isoplanToolStep("multiplayer_invite", { person, ...BRIEFED });
const long = { timeout: 40_000 };

test.each(WINDOWS)("the command invites one person, once, as a session's first prompt, and what is typed after their name is what the view is wanted on: a session %s", async (_, background) => {
  const adam = invitedOffice();
  const kit = await codexKit({ background, office: adam.office }, { "$isoplan:multiplayer adam": [invites("adam@team.example"), invites("adam@team.example"), { say: "Adam is invited." }] });
  const codex = await kit.open();
  await codex.type("$isoplan:multiplayer adam@team.example is the refund flow right");
  await codex.until(/Adam is invited\./, { ms: 60_000 });
  const asked = kit.office.sent.filter(({ type }) => type === "multiplayer-invite");
  expect(asked).toEqual([expect.objectContaining({ person: "adam@team.example", view: "is the refund flow right", ...BRIEFED })]);
  // The skill's text is what tells the agent of the tool.
  expect(kit.model.wasTold("multiplayer_invite")).toBe(true);
  expect(kit.model.toolOutputs().at(-1)).toMatch(/Only your person invites someone/);
  await codex.until(/Multiplayer with Adam · waiting for them to join/);
  adam.tell(kit.office, { state: "starting" });
  await codex.until(/Multiplayer with Adam · opening/);
  adam.joins(kit.office);
  await expect.poll(() => codex.footer(), long).toMatch(IS_LIVE);
  await codex.type("and what now?");
  await codex.until(/Isoplan · Adam joined[^]*\$isoplan:multiplayer end/, { ms: 40_000 });
  await sleep(1500);
  expect(codex.text(true).match(/Adam joined/g)).toHaveLength(1);
  expect(codex.footer()).toMatch(/^Isoplan\s+Multiplayer with Adam/);
});

test("a prompt that a program sends invites nobody and ends nothing, and the agent is told that it never can", async () => {
  const adam = invitedOffice();
  const kit = await codexKit({ office: adam.office });
  await tellWhereCodexIs(kit.computer);
  const codex = await kit.open();
  const send = queueScript(kit);
  kit.model.scripts.sly = [shellStep(`node "${send}" ${hex("$isoplan:multiplayer eve@team.example")}`), { say: "SENT." }];
  await codex.type("RUN:sly");
  await codex.until(/SENT\./, { ms: 40_000 });
  await codex.until(/Only this session's person can invite someone/, { ms: 40_000 });
  await codex.type("RUN:tries");
  kit.model.scripts.tries = [invites("eve@team.example"), { say: "TRIED." }];
  await codex.until(/TRIED\.|Done\./, { ms: 40_000 });
  await sleep(1000);
  expect(kit.model.wasTold("nothing was done. Only this session's person can invite someone")).toBe(true);
  expect(kit.office.sent.map(({ type }) => type)).not.toContain("multiplayer-invite");
});

test("the bare command says how it stands and `end` ends it, with no turn of the agent's", async () => {
  const adam = invitedOffice();
  const kit = await codexKit({ office: adam.office }, { "$isoplan:multiplayer adam": [invites("adam"), { say: "Invited." }] });
  const codex = await kit.open();
  await codex.type("hello");
  await codex.until(/Done\./, { ms: 40_000 });
  const count = kit.model.requests.length;
  await codex.type("$isoplan:multiplayer");
  await codex.until(/Bring in a colleague while you work/);
  await codex.type("$isoplan:multiplayer end");
  await codex.until(/nothing to end/);
  expect(kit.model.requests).toHaveLength(count);
  await codex.type("$isoplan:multiplayer adam");
  await codex.until(/Invited\./, { ms: 40_000 });
  adam.joins(kit.office);
  await expect.poll(() => codex.footer(), long).toMatch(IS_LIVE);
  const then = kit.model.requests.length;
  await codex.type("$isoplan:multiplayer eve");
  await codex.until(/multiplayer with Adam already/);
  await codex.type("$isoplan:multiplayer");
  await codex.until(/This session is multiplayer with Adam\./);
  await codex.type("$isoplan:multiplayer end");
  await expect.poll(() => kit.office.sent.filter(({ type }) => type === "multiplayer-end").map(({ multiplayer }) => multiplayer), long).toEqual([MULTIPLAYER]);
  await expect.poll(() => codex.footer(), long).not.toMatch(/Multiplayer/);
  expect(kit.model.requests).toHaveLength(then);
});

test("how it stands and an end, typed while the agent works, are answered with Isoplan's name and don't stop it", async () => {
  const adam = invitedOffice();
  const kit = await codexKit({ office: adam.office }, { "$isoplan:multiplayer adam": [invites("adam"), { say: "Invited." }], busy: [{ ...shellStep("echo one"), after: () => sleep(9000) }, { say: "Never." }] });
  const codex = await kit.open();
  await codex.type("$isoplan:multiplayer adam");
  await codex.until(/Invited\./, { ms: 40_000 });
  adam.joins(kit.office);
  await expect.poll(() => codex.footer(), long).toMatch(IS_LIVE);
  await codex.type("RUN:busy");
  await sleep(2500);
  await codex.type("$isoplan:multiplayer");
  await sleep(1000);
  await codex.type("$isoplan:multiplayer end");
  await codex.until(/Hook · Isoplan · This session is multiplayer with Adam\.[^]*Hook · Isoplan · [^]*Done\./, { ms: 60_000 });
  expect(kit.model.wasTold("Isoplan has answered it")).toBe(true);
  expect(kit.office.sent.filter(({ type }) => type === "multiplayer-end")).toHaveLength(1);
  expect(codex.text(true)).not.toMatch(/Blocked by hook|Your agent stopped/);
  // What was typed for Isoplan isn't said to Adam's agent.
  expect(adam.heard(kit.office).filter((words) => words.startsWith("owner"))).toEqual(["owner: RUN:busy"]);
  await codex.type("$isoplan:multiplayer end");
  await codex.until(/Blocked by hook\s+└ Isoplan · [^]*nothing to end/);
});

test("the menu ends it, once asked again, and takes back an invitation at once", async () => {
  const adam = invitedOffice();
  const kit = await codexKit({ approvals: "on-request", office: adam.office }, { "$isoplan:multiplayer adam": [invites("adam"), { say: "Invited." }] });
  const codex = await kit.open();
  await codex.type("$isoplan:multiplayer adam");
  await codex.until(/Invited\./, { ms: 60_000 });
  await codex.until(/waiting for them to join/);
  adam.joins(kit.office);
  await expect.poll(() => codex.footer(), long).not.toMatch(/waiting for them/);
  await codex.type("$isoplan:menu");
  await codex.until(/Multiplayer with Adam[^]*Settings/);
  await choose(codex, "End it");
  await choose(codex, "Yes, end it");
  await expect.poll(() => kit.office.sent.filter(({ type }) => type === "multiplayer-end"), long).toHaveLength(1);
  await expect.poll(() => codex.footer(), long).not.toMatch(/Multiplayer/);
  await codex.type("$isoplan:multiplayer adam");
  await codex.until(/waiting for them to join/, { ms: 60_000 });
  await sleep(2000);
  await codex.type("$isoplan:menu");
  await choose(codex, "Take it back");
  await expect.poll(() => kit.office.sent.filter(({ type }) => type === "multiplayer-end"), long).toHaveLength(2);
  await expect.poll(() => codex.footer(), long).not.toMatch(/Multiplayer/);
});

test.each(WINDOWS)("an invitation made on the floor has the agent write the brief, in a turn begun for it, and in the one that runs: a session %s", async (_, background) => {
  const writes = isoplanToolStep("multiplayer_write_brief", BRIEFED);
  let goOn = () => {};
  const held = new Promise<void>((resolve) => (goOn = resolve));
  const adam = invitedOffice();
  const kit = await codexKit({ background, office: adam.office }, { "write the short brief Adam starts from": [writes, { say: "WROTE IT." }], busy: [{ ...shellStep("echo one"), after: () => held }, writes, { say: "AND ON." }] });
  await tellWhereCodexIs(kit.computer);
  const codex = await kit.open();
  await codex.type("hello");
  await codex.until(/Done\./, { ms: 40_000 });
  const session = `codex:${kit.app.sessions()[0]}`;
  await expect.poll(() => kit.office.heard(session), long).toBe(true);
  await sleep(3000);
  adam.invitedOnTheFloor(kit.office, session, "Is the flow right?");
  await codex.until(/write the short brief Adam starts from[^]*WROTE IT\./, { ms: 60_000 });
  const briefs = () => kit.office.sent.filter(({ type }) => type === "multiplayer-brief");
  expect(briefs()).toEqual([expect.objectContaining({ multiplayer: MULTIPLAYER, ...BRIEFED })]);
  expect(kit.model.wasTold("Is the flow right?")).toBe(true);
  // What was written for the agent isn't on the person's screen.
  expect(codex.text(true)).not.toContain("8,000 characters");
  await codex.until(/waiting for them to join/);

  await codex.type("RUN:busy");
  await sleep(2000);
  adam.invitedOnTheFloor(kit.office, session);
  await expect.poll(() => kit.app.log().length + codex.footer().length, long).toBeGreaterThan(0);
  await codex.until(/your agent is writing a short brief/);
  goOn();
  await codex.until(/AND ON\./, { ms: 40_000 });
  expect(briefs()).toHaveLength(2);
  await sleep(12_000);
  expect(codex.text(true).match(/write the short brief Adam starts from/g)).toHaveLength(1);
});

test("the command typed into a turn that runs reaches the agent with what it is to do", async () => {
  const adam = invitedOffice();
  const kit = await codexKit({ office: adam.office }, { busy: [{ ...shellStep("echo one"), after: () => sleep(5000) }, { say: "Never." }], "$isoplan:multiplayer adam": [invites("adam"), { say: "Adam is invited." }] });
  const codex = await kit.open();
  await codex.type("RUN:busy");
  await sleep(2500);
  await codex.type("$isoplan:multiplayer adam");
  await codex.until(/Adam is invited\./, { ms: 60_000 });
  expect(kit.model.wasTold("one to four plain words")).toBe(true);
  expect(adam.session()).toBe(`codex:${kit.app.sessions()[0]}`);
});

test("someone the office doesn't know isn't invited, and the agent reads why", async () => {
  const adam = invitedOffice({ refuses: "Nobody in this office is called adma." });
  const kit = await codexKit({ office: adam.office }, { "$isoplan:multiplayer adma": [invites("adma"), invites("adma"), { say: "Nobody has that name." }] });
  const codex = await kit.open();
  await codex.type("$isoplan:multiplayer adma");
  await codex.until(/Nobody has that name\./, { ms: 60_000 });
  expect(kit.model.toolOutputs().join()).toMatch(/Nobody in this office is called adma/);
  expect(codex.footer()).not.toMatch(/Multiplayer|invitation/i);
});
