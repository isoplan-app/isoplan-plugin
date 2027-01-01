// Whose words a session started for a task holds, with the real record on disk.

import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import type { ProcessRecord } from "../runner/registry.js";
import { createOwnerSessions, ownerSessionsPath } from "./owner-sessions.js";
import { createTaskSessions } from "./task-sessions.js";

const HERE = "wss://a";

async function setUp(leads: Record<string, string>) {
  const owners = createOwnerSessions({ file: ownerSessionsPath(tempRoot()), log: () => {} });
  await owners.load();
  const records = Object.entries(leads).map(([session, lead]) => ({ session: `claude-code:${session}`, driven: { lead: `claude-code:${lead}` } }) as unknown as ProcessRecord);
  const colleagues = { get: (session: string) => (session === "a-colleagues" ? { server: HERE } : null) };
  return { owners, tasks: createTaskSessions({ owners, colleagues, records: () => records }) };
}

test("a session started for a task by an agent whose session a colleague joined, or is a colleague's, is as private as that one, and any other isn't", async () => {
  const { owners, tasks } = await setUp({});
  owners.live("lead", [HERE]);
  tasks.starts("claude-code:task", "claude-code:lead");
  tasks.starts("claude-code:of-a-colleague", "claude-code:a-colleagues");
  tasks.starts("claude-code:other-task", "claude-code:another-lead");
  expect(["task", "of-a-colleague"].map(owners.servers)).toEqual([[HERE], [HERE]]);
  expect(owners.servers("other-task")).toBe(null);
});

test("a colleague who joins the lead later: the sessions it started for tasks before are private from then on, with those that they started", async () => {
  const { owners, tasks } = await setUp({ task: "lead", "its-own": "task", other: "another-lead" });
  tasks.joined("lead", HERE);
  expect(["task", "its-own", "other"].map(owners.servers)).toEqual([[HERE], [HERE], null]);
});
