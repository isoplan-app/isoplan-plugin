// A person who has a footer of their own, so sees nothing Isoplan would say there: what their first
// prompt shows them.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { isIsoplansFooter } from "./own-footer.js";
import { HANDOVER, picking, testSession, type SessionOptions, type TestSession } from "./session-fixture.js";

async function ownFooter(options: SessionOptions = {}): Promise<TestSession> {
  const session = await testSession({ footer: false, approvals: "on-request", ...options });
  session.thread.shown.offices.set(HANDOVER.server, { type: "status", server: HANDOVER.server, label: "Acme", state: "connected" });
  session.thread.shown.waiting = new Map([[HANDOVER.server, [HANDOVER]]]);
  session.thread.shown.invitations.set(HANDOVER.server, []);
  return session;
}

test("the handover is offered before their first prompt goes on, once, and closing it leaves the prompt as typed", async () => {
  const session = await ownFooter({ arrows: picking(null) });
  expect(await session.type("Fix the login")).toBeNull();
  expect(session.forms).toHaveLength(1);
  expect(session.forms[0]!.message).toContain("Sam");
  await session.type("And the logout");
  expect(session.forms).toHaveLength(1);
});

test("where Codex shows no menu, their prompt goes on with a line on how to take it", async () => {
  const session = await ownFooter();
  expect(await session.type("Fix the login")).toMatchObject({ to: "on", say: "Handover from Sam waiting: type $isoplan:take ABCD-EFGH to take it here · Fix the login · app" });
});

test("what the app says a moment later is waited for, a short time, and a session without a handover isn't held up", async () => {
  const session = await ownFooter({ arrows: picking(null) });
  Object.assign(session.thread.shown, { waiting: null, app: "connecting" });
  setTimeout(() => (session.thread.shown.waiting = new Map([[HANDOVER.server, [HANDOVER]]])), 100);
  await session.type("Fix the login");
  expect(session.forms).toHaveLength(1);

  const slow = await ownFooter({ arrows: picking(), config: { codexFirstPromptWaitSeconds: 0.1 } });
  Object.assign(slow.thread.shown, { waiting: null, app: "connecting" });
  expect(await slow.type("Fix the login")).toBeNull();
});

test("a program's prompt, and a person's whose footer is Isoplan's, open no menu", async () => {
  const program = await ownFooter({ arrows: picking() });
  expect(await program.type("Fix the login", "program")).toBeNull();
  // Read no footer yet, as Codex does within the first second: its settings say whose it is.
  const isoplans = await ownFooter({ arrows: picking() });
  fs.writeFileSync(path.join(isoplans.parts.codexHome, "config.toml"), '[tui]\nstatus_line_provider = { server = "isoplan", tool = "footer" }\n');
  expect(await isoplans.type("Fix the login")).toBeNull();
});

test("a rejected handover of theirs is said beside a prompt, once", async () => {
  const session = await testSession({ footer: false });
  session.thread.isPrompted = true;
  session.thread.shown.rejected = [{ id: "h2", by: "Kim", repo: "app", reason: "Not mine" }];
  expect(await session.type("Go on")).toMatchObject({ to: "on", say: expect.stringContaining("Kim") });
  expect(await session.type("Go on")).toBeNull();
});

test("the link to pair this computer, what needs updating and a newer plugin are each said once, beside whatever they sent", async () => {
  const session = await testSession({ footer: false });
  const { shown } = session.thread;
  session.thread.isPrompted = true;
  shown.offices.set(HANDOVER.server, { type: "status", server: HANDOVER.server, label: "Acme", state: "pairing" });
  shown.pairings.set(HANDOVER.server, { type: "pair", server: HANDOVER.server, label: "Acme", url: "https://acme.example/pair/k1", expires: "2027-01-01T00:00:00.000Z" });
  expect(await session.type("Go on", "program")).toBeNull();
  expect(await session.type("Go on")).toEqual({ to: "on", say: "Acme: Pair this machine: https://acme.example/pair/k1" });
  expect(await session.type("Go on")).toBeNull();
  Object.assign(shown.versions, { active: "1.2.0", installed: "1.3.0" });
  expect(await session.type("$isoplan:take")).toEqual({ to: "person", say: expect.stringMatching(/^Give the handover's take code[^]*\nv1\.2\.0 \(v1\.3\.0 installed, close Codex and open it again to enable it\)$/), agentGoesOn: true });
  shown.app = "too-old";
  expect(await session.type("Go on")).toEqual({ to: "on", say: "this session isn't reaching the office: Isoplan on this computer needs updating; close Codex and open it again" });
  shown.codexTooOld = "0.170.0";
  expect(await session.type("Go on")).toEqual({ to: "on", say: "Codex 0.170.0 is too old for Isoplan: update Codex, then open it again" });
  expect(await session.type("Go on")).toBeNull();
});

test("whose footer it is, by each way Codex's settings can say it", () => {
  for (const ours of [
    '[tui]\nstatus_line_provider = { server = "isoplan", tool = "footer" }',
    "[tui]\r\ntheme = \"x\"\r\nstatus_line_provider={tool='footer',server='isoplan'}\r\n",
    'tui.status_line_provider = { server = "isoplan", tool = "footer" }',
    '[tui.status_line_provider]\ntool = "footer"\nserver = "isoplan"',
  ])
    expect(isIsoplansFooter(ours), ours).toBe(true);
  for (const theirs of [
    "",
    '[tui]\nstatus_line = ["model"]',
    '[tui]\nstatus_line_provider = { server = "weather", tool = "footer" }\n[mcp_servers.x]\nserver = "isoplan"',
    '[tui]\n# status_line_provider = { server = "isoplan", tool = "footer" }',
    '[tui.status_line_provider]\nserver = "weather"\n\n[other]\nserver = "isoplan"',
  ])
    expect(isIsoplansFooter(theirs), theirs).toBe(false);
});
