// The coding agents a session can come from (isoplan-app#489): which one a hello and the facts name,
// and how a server says which it takes.

import { expect, test } from "vitest";
import { parseDataLayerMessage, parseOfficeServerMessage, PROTOCOL_VERSION as v } from "./messages.js";
import { leadId, sessionId } from "./session-id.js";

const at = "2026-12-24T09:00:00.000Z";
const session = sessionId("codex", "01a2a9ba-c91e-7f31-bdf9-a258ab193c31");
const lead = leadId("codex", "01a2a9ba-c91e-7f31-bdf9-a258ab193c31");
const hello = { type: "hello", v, source: "codex", account: { id: "git:Sam", name: "Sam" }, machine: { name: "sam-laptop" }, session, project: { id: "github.com/acme/shop", name: "shop" } };
const facts = {
  session: { id: session, source: "codex", lead, title: "main", titleFrom: "branch", branch: "main", lastActive: at, status: "active", lights: "on", hooks: true },
  agents: [{ id: lead, source: "codex", session, startedBy: null, agentType: null, task: null, status: "working", statusSince: at, lastActive: at, doing: null, usage: null }],
  edits: [],
  reads: [],
  waits: [],
  reports: [],
};

test("a Codex session's hello and facts parse", () => {
  expect(parseDataLayerMessage(hello)).toEqual({ ok: true, message: hello });
  const full = { type: "full", v, seq: 0, facts };
  expect(parseDataLayerMessage(full)).toEqual({ ok: true, message: full });
});

// Why a server has to say which sources it takes: one that doesn't know a source refuses the whole message.
test("a hello of a source this side doesn't know is refused whole, naming the field", () => {
  const result = parseDataLayerMessage({ ...hello, source: "an-agent-from-later" });
  expect(result).toMatchObject({ ok: false, kind: "invalid" });
  expect(!result.ok && result.error).toContain("source");
});

test("a server's session-sharing lists the sources it takes, one this side doesn't know among them, or none when it is from before them", () => {
  const before = { type: "session-sharing", v, default: true, required: true };
  expect(parseOfficeServerMessage(before)).toEqual({ ok: true, message: before });
  const now = { ...before, sources: ["claude-code", "codex", "an-agent-from-later"] };
  expect(parseOfficeServerMessage(now)).toEqual({ ok: true, message: now });
  expect(parseOfficeServerMessage({ ...before, sources: [""] })).toMatchObject({ ok: false, kind: "invalid" });
});
