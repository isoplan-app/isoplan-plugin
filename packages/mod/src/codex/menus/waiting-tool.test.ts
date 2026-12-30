// The tool Isoplan's app calls in a session nobody has typed in.

import { expect, test } from "vitest";
import type { Forms } from "../mcp/forms.js";
import type { ToolCall } from "../mcp/tools.js";
import { HANDOVER, picking, testSession, type SessionOptions } from "./session-fixture.js";
import { waitingHandoverTool } from "./waiting-tool.js";

const INVITATION = { server: HANDOVER.server, id: "mp-1", from: "Adam", project: "p", repo: "app", title: "Refund button", summary: "Adds one.", here: true };
const START = { id: "mp-1", session: "lead", owner: "Adam", ownerSession: "claude-code:o", colleague: "Noor", title: "Refund button", summary: "s", brief: "The brief.", briefAt: new Date().toISOString() };

async function called(picks: (string | null)[], { waits = true, invites = false, app }: { waits?: boolean; invites?: boolean; app?: SessionOptions["app"] } = {}) {
  const session = await testSession({ footer: false, approvals: "on-request", arrows: () => ({ did: "closed" }), app });
  const { thread } = session;
  if (waits) thread.shown.waiting = new Map([[HANDOVER.server, [HANDOVER]]]);
  thread.shown.offices.set(HANDOVER.server, { type: "status", server: HANDOVER.server, label: "Acme", state: "connected" });
  thread.shown.invitations.set(HANDOVER.server, invites ? [INVITATION] : []);
  session.parts.plugin.text = () => "{{brief}}";
  const connected: string[] = [];
  const pick = picking(...picks);
  const forms: Forms = { ask: async (form) => (session.forms.push(form), pick(form)) };
  const tool = waitingHandoverTool(session.parts, ({ id }) => connected.push(id));
  const { text } = await tool.run({ folder: thread.folder }, { thread: thread.id, signal: new AbortController().signal, forms } as unknown as ToolCall);
  return { answer: JSON.parse(text) as unknown, session, connected };
}

test("a take is the app's to type; it is answered with the code", async () => {
  const { answer, connected, session } = await called(["Take"]);
  expect(answer).toEqual({ take: "ABCD-EFGH" });
  expect(connected).toEqual(["lead"]);
  expect(session.asked).toEqual([]);
});

test("reminding and rejecting are done there, and Esc does nothing", async () => {
  const later = await called(["later", "15 min"]);
  expect(later.answer).toEqual({});
  expect(later.session.asked).toMatchObject([{ type: "remind-later", ids: ["h1"] }]);
  const closed = await called([null]);
  expect(closed.answer).toEqual({});
  expect(closed.session.asked).toEqual([]);
});

test("what was closed there isn't asked again by the first prompt; another handover is", async () => {
  const { session } = await called([null]);
  expect(await session.type("Fix the login")).toBeNull();
  expect(session.forms).toHaveLength(1);
  const other = await called([null]);
  other.session.thread.shown.waiting!.get(HANDOVER.server)!.push({ ...HANDOVER, id: "h2", code: "JKLM-NPQR" });
  await other.session.type("Fix the login");
  expect(other.session.forms).toHaveLength(2);
});

test("with nothing to take, no menu opens, and it never leads to a setting", async () => {
  const { session } = await called([], { waits: false });
  expect(session.forms).toEqual([]);
  const { session: offered } = await called([null]);
  expect(JSON.stringify(offered.forms)).not.toContain("Settings");
});

test("an invitation comes before a handover; picked there, it is joined with the session's first prompt, which the app is to type", async () => {
  const about = { type: "agent-answer", about: { folder: null, editedFiles: [], hasTurns: false, isNew: true, officesTake: {} } };
  const { answer, session } = await called(["Join"], { invites: true, app: (message) => (message.type === "agent-session" ? about : { text: "", start: START }) as never });
  expect(answer).toEqual({ join: true });
  expect(session.forms.map(({ message }) => message.split("\n")[0])).toEqual(["Adam invites you: Refund button · app"]);
  expect(session.asked).toEqual([]);
  expect(await session.type("Join the multiplayer session.", "program")).toMatchObject({ to: "model", context: expect.stringContaining("The brief."), say: expect.stringMatching(/^Joined Adam · Refund button\./) });

  const closed = await called([null, null], { invites: true });
  expect(closed.answer).toEqual({});
  expect(closed.session.forms).toHaveLength(2);
  expect(await closed.session.type("Fix the login")).toBeNull();
  expect(closed.session.forms).toHaveLength(2);
});
