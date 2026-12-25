// The tool Isoplan's app calls in a session nobody has typed in.

import { expect, test } from "vitest";
import type { Forms } from "../mcp/forms.js";
import type { ToolCall } from "../mcp/tools.js";
import { HANDOVER, picking, testSession } from "./session-fixture.js";
import { waitingHandoverTool } from "./waiting-tool.js";

async function called(picks: (string | null)[], { waits = true } = {}) {
  const session = await testSession({ footer: false, approvals: "on-request", arrows: () => ({ did: "closed" }) });
  const { thread } = session;
  if (waits) thread.shown.waiting = new Map([[HANDOVER.server, [HANDOVER]]]);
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
