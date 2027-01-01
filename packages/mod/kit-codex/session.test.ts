// The first promise of Isoplan in Codex: a session is on the office's floor with the work it does, and
// what the office says of a conflict reaches the agent whose edit it is about.

import { expect, test } from "vitest";
import { codexKit, editStep, KEYS, shellStep, sleep, subagentStep, waitForSubagentsStep, type CodexKit } from "./kit.js";

const EDIT = editStep("*** Update File: cart.ts\n@@\n-export const total = 1;\n+export const total = 2;");
const NOTE = "Possible conflict: cart.ts was also edited 1m ago by Kim";

/** Waits until the office has the edit, as it must before it can tell of a conflict, and tells the agent that made it. */
const conflictAfterEdit = (kit: () => CodexKit, file = "cart.ts") => async () => {
  const { office, app } = kit();
  await expect.poll(() => office.heard(`"name":"${file}"`), { timeout: 30_000 }).toBe(true);
  office.conflict([...office.agents().keys()].at(-1)!, file, NOTE);
  await expect.poll(() => app.keeps(NOTE), { timeout: 10_000 }).toBe(true);
};

test("a session is reported with its edit, and a conflict note reaches its model with the next tool it runs", async () => {
  const kit: CodexKit = await codexKit({}, { edit: [EDIT, { ...shellStep("echo on"), after: conflictAfterEdit(() => kit) }] });
  const codex = await kit.open();
  await codex.type("RUN:edit");
  await expect.poll(() => kit.model.wasTold(NOTE), { timeout: 40_000 }).toBe(true);
  // With it, what to do about it; and the person isn't shown either.
  expect(kit.model.wasTold("check_conflict tool")).toBe(true);
  await codex.until(/Done\./);
  expect(codex.text(true)).not.toContain("Possible conflict");
  const [agent] = kit.office.agents().values();
  expect(agent).toMatchObject({ source: "codex", startedBy: null, usage: { model: "gpt-6-sol" } });
  // Where the person started from is no part of what an office is sent.
  expect(kit.office.heard("RUN:edit")).toBe(false);
});

test("a conflict told as the agent is about to stop keeps it going, with one line the person sees too; the note itself goes with its next tool", async () => {
  const kit: CodexKit = await codexKit({}, { edit: [EDIT, { say: "All done.", after: conflictAfterEdit(() => kit) }, shellStep("echo on")] });
  const codex = await kit.open();
  await codex.type("RUN:edit");
  await expect.poll(() => kit.model.wasTold(NOTE), { timeout: 40_000 }).toBe(true);
  await codex.until(/• Done\./);
  expect(kit.model.wasTold("Isoplan: check whether your change to cart.ts conflicts with someone else's.")).toBe(true);
  await codex.until(/Isoplan: check whether your change to cart\.ts/);
  expect(codex.text(true)).not.toContain("Possible conflict");
  // Held once: with nothing more to say, it stops.
  await sleep(1500);
  expect(kit.model.requests).toHaveLength(4);
});

test("a turn the person stops is over for the office too, and a session started or opened again in the same window is one of its own", async () => {
  const kit = await codexKit({}, { long: [{ say: "Never.", after: () => sleep(60_000) }] });
  const codex = await kit.open();
  const statuses = () => [...kit.office.agents().values()].map((agent) => agent.status);
  await codex.type("RUN:long");
  await expect.poll(statuses, { timeout: 30_000 }).toEqual(["working"]);
  await codex.press(KEYS.esc);
  await expect.poll(statuses, { timeout: 30_000 }).not.toContain("working");
  await codex.type("/new");
  await codex.until(/Where should the new conversation run/);
  await codex.press(KEYS.enter);
  await codex.until(/Isoplan\s+Acme ready/);
  await codex.type("hello");
  await expect.poll(() => statuses().length, { timeout: 30_000 }).toBe(2);

  expect(await codex.quit()).toBe(true);
  const again = await kit.open({ args: ["resume", "--last"] });
  await again.until(/hello/);
  await again.type("hello again");
  await again.until(/hello again[^]*Done\./);
  await again.until(/Isoplan\s+Acme ✓/);
  // The same session as before, not a third.
  expect(statuses()).toHaveLength(2);
});

test("a subagent's edit is counted as its own, in its lead's session, and a note about it goes to it alone", async () => {
  const kit: CodexKit = await codexKit(
    {},
    {
      lead: [subagentStep("RUN:helper"), waitForSubagentsStep(60_000)],
      helper: [EDIT, { ...shellStep("echo on"), after: conflictAfterEdit(() => kit) }],
    },
  );
  const codex = await kit.open();
  await codex.type("RUN:lead");
  await expect.poll(() => kit.model.wasTold(NOTE), { timeout: 60_000 }).toBe(true);
  const agents = [...kit.office.agents().values()];
  expect(agents).toHaveLength(2);
  expect(new Set(agents.map((agent) => agent.session)).size).toBe(1);
  for (const { input } of kit.model.requests) {
    const all = JSON.stringify(input);
    if (all.includes(NOTE)) expect(all).not.toContain("RUN:lead");
  }
  await codex.until(/Done\./, { ms: 60_000 });
});

test("a session just opened names the office it will show in, and the office hears nothing of it until the first prompt", async () => {
  const kit = await codexKit({}, {});
  const codex = await kit.open();
  await codex.until(/Isoplan\s+Acme ready/);
  expect(kit.office.agents().size).toBe(0);
  await codex.type("hello");
  await codex.until(/Isoplan\s+Acme ✓/);
});
