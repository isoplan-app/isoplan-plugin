// A note for an agent that has nothing to do, whose person has a footer of their own: Codex never reads
// Isoplan's there, so the window's own process says whether it is open. The same as with Isoplan's footer
// otherwise (wake-session.test.ts).

import { expect, test } from "vitest";
import { codexKit, editStep, KEYS, sleep, type CodexKit } from "./kit.js";
import type { Step } from "./scripted-model.js";
import { tellWhereCodexIs } from "./where-codex-is.js";

const EDIT = editStep("*** Update File: cart.ts\n@@\n-export const total = 1;\n+export const total = 2;");
const NOTE = "Possible conflict: cart.ts was also edited 1m ago by Kim";
/** Longer than Codex takes to look for a queued line, which is every ten seconds in a window of its own. */
const LOOKED_MS = 12_000;
/** Longer than Codex's background server keeps a session that no window shows. */
const LET_GO_MS = 80_000;
/**
 * Every Codex window on this computer is looked at, those of the tests beside this one and the person's own
 * too. Each that closes meanwhile may have been the session's: which one it was is known only once Codex
 * would have let that go. So it does here after seconds, or many of them would take longer than a test may.
 */
const LETS_GO_SOON = "thread_unload_delay_secs = 3";
const STARTED_MS = 150_000;

async function afterEdit(background: boolean, { steps = [EDIT], top = "" }: { steps?: Step[]; top?: string } = {}) {
  const kit = await codexKit({ background, footer: false, top }, { edit: steps });
  await tellWhereCodexIs(kit.computer);
  const codex = await kit.open();
  await codex.type("RUN:edit");
  await expect.poll(() => kit.office.heard('"name":"cart.ts"'), { timeout: 30_000 }).toBe(true);
  return { kit, codex };
}

const status = (kit: CodexKit) => [...kit.office.agents().values()][0]?.status;
const isIdle = (kit: CodexKit) => expect.poll(() => status(kit), { timeout: 30_000 }).toBe("idle");
async function conflict(kit: CodexKit): Promise<void> {
  kit.office.conflict([...kit.office.agents().keys()][0]!, "cart.ts", NOTE);
  await expect.poll(() => kit.app.keeps(NOTE), { timeout: 10_000 }).toBe(true);
}

test.each([
  ["as Codex opens one by default", true],
  ["in a window of its own", false],
])("it is started for the note, once, in a session %s", async (_, background) => {
  const { kit, codex } = await afterEdit(background, { top: LETS_GO_SOON });
  await isIdle(kit);
  const before = kit.model.requests.length;
  await conflict(kit);
  await expect.poll(() => kit.model.wasTold(NOTE), { timeout: STARTED_MS }).toBe(true);
  await codex.until(/› Isoplan: check whether your change to cart\.ts/);
  await isIdle(kit);
  await sleep(LOOKED_MS);
  expect(kit.model.requests).toHaveLength(before + 1);
});

test("nothing starts in a window that was just closed, though Codex keeps its session for a minute and another window is open", async () => {
  const { kit, codex } = await afterEdit(true);
  await isIdle(kit);
  const other = await kit.open();
  const before = kit.model.requests.length;
  expect(await codex.quit()).toBe(true);
  await conflict(kit);
  await sleep(LET_GO_MS);
  expect(kit.model.requests).toHaveLength(before);
  expect(kit.app.keeps(NOTE)).toBe(true);
  expect(other.text(true)).not.toContain("Isoplan:");
});

test("nothing starts after the person stopped a turn, and the note goes with their next prompt", async () => {
  const { kit, codex } = await afterEdit(true, { steps: [EDIT, { say: "Never.", after: () => sleep(60_000) }] });
  await codex.press(KEYS.esc);
  await expect.poll(() => status(kit), { timeout: 30_000 }).not.toBe("working");
  const before = kit.model.requests.length;
  await conflict(kit);
  await sleep(LOOKED_MS);
  expect(kit.model.requests).toHaveLength(before);
  await codex.type("go on");
  await expect.poll(() => kit.model.wasTold(NOTE), { timeout: 30_000 }).toBe(true);
});
