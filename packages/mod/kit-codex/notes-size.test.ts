// What waits for a session's agent in a real Codex, beside the notes it is started for: a note that shows
// its person nothing, and more of it than Codex keeps whole. Codex counts bytes, takes the middle out of a
// longer one and leaves the whole in the system's temp folder, so in a script of three bytes a character
// a reply of 8,000 characters is over it both with a tool's answer and, with another, with a prompt.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PROTOCOL_VERSION as v } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { agentSessionsDir } from "../src/data-layer/agent-events/saved-state.js";
import type { SessionState, WaitingNote } from "../src/data-layer/agent-events/session-state.js";
import { codexKit, shellStep, sleep, type CodexKit } from "./kit.js";
import { tellWhereCodexIs } from "./where-codex-is.js";

/** Longer than Codex takes to look for a queued line, which is every ten seconds in a window of its own. */
const LOOKED_MS = 12_000;
const LONG = 7990;

const session = (kit: CodexKit) => kit.app.sessions()[0]!;
const isIdle = (kit: CodexKit) => expect.poll(() => [...kit.office.agents().values()][0]?.status, { timeout: 30_000 }).toBe("idle");
const lastInput = (kit: CodexKit) => JSON.stringify(kit.model.requests.at(-1)!.input);

/** Gives the lead of the kit's session `text` as a quiet note, by way of what Isoplan's app keeps while it is stopped. */
async function giveQuietly(kit: CodexKit, text: string): Promise<void> {
  await kit.app.stop();
  const id = session(kit);
  const file = path.join(agentSessionsDir(kit.computer.claudeDir, "codex"), `${id}.json`);
  const state = JSON.parse(fs.readFileSync(file, "utf8")) as SessionState;
  state.notes.waiting.push({ id: text, agent: id, line: null, text, key: text, at: Date.now(), asked: null } satisfies WaitingNote);
  fs.writeFileSync(file, JSON.stringify(state));
  await kit.app.start();
}

/** A reply of `LONG` times `character` to a question the agent asked before. */
const replied = (kit: CodexKit, question: string, character: string) => kit.office.say({ type: "asked", v, question, text: "Why a table?", state: "answered", answer: character.repeat(LONG), owner: "Kim" });
/** Of `character`, all that the model has been given; and that Codex cut nothing out and left no file of it. */
function hasWhole(kit: CodexKit, character: string): void {
  expect(lastInput(kit).split(character).length - 1).toBe(LONG);
  expect(lastInput(kit)).not.toMatch(/Full hook output saved|tokens truncated/);
  expect(fs.existsSync(path.join(os.tmpdir(), "hook_outputs", session(kit)))).toBe(false);
}

test("a quiet note is in front of the agent with its next step, or with the prompt after it has ended its turn as usual, and its person sees nothing of it", async () => {
  const kit: CodexKit = await codexKit(
    {},
    {
      work: [
        { ...shellStep("echo one"), after: () => giveQuietly(kit, "QUIET-WITH-A-TOOL") },
        { say: "All done.", after: async () => (expect(kit.model.wasTold("QUIET-WITH-A-TOOL")).toBe(true), await giveQuietly(kit, "QUIET-WITH-A-PROMPT")) },
      ],
    },
  );
  await tellWhereCodexIs(kit.computer);
  const codex = await kit.open();
  await codex.type("RUN:work");
  await codex.until(/All done\./, { ms: 90_000 });
  await isIdle(kit);
  await sleep(LOOKED_MS);
  expect(kit.model.requests).toHaveLength(2);
  expect([kit.model.wasTold("QUIET-WITH-A-PROMPT"), kit.app.keeps("QUIET-WITH-A-PROMPT")]).toEqual([false, true]);
  await codex.type("go on");
  await expect.poll(() => kit.model.wasTold("QUIET-WITH-A-PROMPT"), { timeout: 30_000 }).toBe(true);
  await codex.until(/go on[^]*Done\./);
  expect(codex.text(true)).not.toMatch(/QUIET|Blocked by hook/);
});

test("a reply longer than Codex keeps with a tool's answer comes whole with the next few, and nothing of it is left in a file", async () => {
  const kit: CodexKit = await codexKit(
    {},
    {
      work: [
        shellStep("echo zero"),
        {
          ...shellStep("echo one"),
          async after() {
            await expect.poll(() => kit.office.agents().size, { timeout: 30_000 }).toBe(1);
            replied(kit, "q1", "請");
            await expect.poll(() => kit.app.keeps("請"), { timeout: 30_000 }).toBe(true);
          },
        },
        shellStep("echo two"),
        shellStep("echo three"),
      ],
    },
  );
  await tellWhereCodexIs(kit.computer);
  const codex = await kit.open();
  await codex.type("RUN:work");
  await codex.until(/Done\./, { ms: 90_000 });
  hasWhole(kit, "請");
  expect(lastInput(kit)).toMatch(/Isoplan: this goes on\. [^]*Isoplan: this goes on from/);
  await expect.poll(() => kit.office.sent.filter(({ type }) => type === "asked-ack"), { timeout: 20_000 }).toMatchObject([{ question: "q1" }]);
});

test("two such replies to an agent that has stopped are more than goes with a prompt: it is started for each, and has both whole", async () => {
  const kit = await codexKit({});
  await tellWhereCodexIs(kit.computer);
  const codex = await kit.open();
  await codex.type("hello");
  await codex.until(/Done\./, { ms: 60_000 });
  await isIdle(kit);
  replied(kit, "q1", "請");
  replied(kit, "q2", "問");
  await expect.poll(() => kit.model.requests.length, { timeout: 90_000 }).toBe(3);
  await isIdle(kit);
  for (const character of ["請", "問"]) hasWhole(kit, character);
});
