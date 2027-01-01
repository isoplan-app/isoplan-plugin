// A conflict told while the agent it is for has nothing to do: its session is started for it, with one
// line the person sees too, where that line runs now and they can see it. Otherwise Codex would keep the
// line for later, or run it with nobody there, so the note waits.

import { expect, test } from "vitest";
import { codexKit, editStep, KEYS, shellStep, sleep, type CodexKit, type KitOptions } from "./kit.js";
import type { Step } from "./scripted-model.js";
import type { Screen } from "./screen.js";
import { tellWhereCodexIs } from "./where-codex-is.js";
import { leave } from "./work-menus.js";

const EDIT = editStep("*** Update File: cart.ts\n@@\n-export const total = 1;\n+export const total = 2;");
const NOTE = "Possible conflict: cart.ts was also edited 1m ago by Kim";
const LINE = "Isoplan: check whether your change to cart.ts conflicts with someone else's.";
/** Longer than Codex takes to look for a queued line, which is every ten seconds in a window of its own. */
const LOOKED_MS = 12_000;

/** A Codex window whose agent has changed cart.ts, by `steps`. */
async function afterEdit(o: KitOptions, steps: Step[] = [EDIT]) {
  const kit = await codexKit(o, { edit: steps });
  await tellWhereCodexIs(kit.computer);
  const codex = await kit.open();
  await codex.type("RUN:edit");
  await expect.poll(() => kit.office.heard('"name":"cart.ts"'), { timeout: 30_000 }).toBe(true);
  return { kit, codex };
}

const status = (kit: CodexKit) => [...kit.office.agents().values()][0]?.status;
const conflict = (kit: CodexKit) => kit.office.conflict([...kit.office.agents().keys()][0]!, "cart.ts", NOTE);

/** Both the line, which the person sees, and the note, which they don't. */
async function woken(kit: CodexKit, codex: Screen) {
  await expect.poll(() => kit.model.wasTold(NOTE), { timeout: 40_000 }).toBe(true);
  await codex.until(/› Isoplan: check whether your change to cart\.ts/);
  expect(codex.text(true)).not.toContain("Possible conflict");
}

test.each([
  ["as Codex opens one by default", true],
  ["in a window of its own", false],
])("an agent that has stopped is started for a note, once, in a session %s", async (_, background) => {
  const { kit, codex } = await afterEdit({ background });
  await expect.poll(() => status(kit), { timeout: 30_000 }).toBe("idle");
  const before = kit.model.requests.length;
  conflict(kit);
  await woken(kit, codex);
  await expect.poll(() => status(kit), { timeout: 30_000 }).toBe("idle");
  await sleep(LOOKED_MS);
  expect(kit.model.requests).toHaveLength(before + 1);
  expect(kit.app.keeps(NOTE)).toBe(false);
});

test("an agent held at the end of its turn that ends it without looking is started for the note, and has it whole then", async () => {
  const kit: CodexKit = await codexKit(
    {},
    {
      edit: [
        EDIT,
        {
          say: "All done.",
          async after() {
            await expect.poll(() => kit.office.heard('"name":"cart.ts"'), { timeout: 30_000 }).toBe(true);
            conflict(kit);
            await expect.poll(() => kit.app.keeps(NOTE), { timeout: 10_000 }).toBe(true);
          },
        },
        { say: "Still done." },
      ],
    },
  );
  await tellWhereCodexIs(kit.computer);
  const codex = await kit.open();
  await codex.type("RUN:edit");
  await codex.until(/Blocked by hook[^]*check whether your change to cart\.ts[^]*Still done\./, { ms: 60_000 });
  expect(kit.model.wasTold(NOTE)).toBe(false);
  await woken(kit, codex);
  await sleep(LOOKED_MS);
  // The edit, the two answers of its turn, and the one for the note.
  expect(kit.model.requests).toHaveLength(4);
  expect(kit.app.keeps(NOTE)).toBe(false);
});

test.each([
  ["as Codex opens one by default", true],
  ["in a window of its own", false],
])("after the person stops a turn, nothing starts by itself, and the note goes with their next prompt: a session %s", async (_, background) => {
  const { kit, codex } = await afterEdit({ background }, [EDIT, { say: "Never.", after: () => sleep(60_000) }]);
  await codex.press(KEYS.esc);
  await expect.poll(() => status(kit), { timeout: 30_000 }).not.toBe("working");
  const before = kit.model.requests.length;
  conflict(kit);
  await expect.poll(() => kit.app.keeps(NOTE), { timeout: 10_000 }).toBe(true);
  await sleep(LOOKED_MS);
  expect(kit.model.requests).toHaveLength(before);
  await codex.type("go on");
  await expect.poll(() => kit.model.wasTold(NOTE), { timeout: 30_000 }).toBe(true);
  await codex.until(/go on[^]*Done\./);
  await sleep(LOOKED_MS);
  expect(kit.model.requests).toHaveLength(before + 1);
  expect(kit.model.wasTold(LINE)).toBe(false);
});

test.each([
  ["as Codex opens one by default", true],
  ["in a window of its own", false],
])("a menu of Isoplan's opened while the agent works ends its turn, and once it is closed a note starts the agent as it would any other: a session %s", async (_, background) => {
  // The menu is opened by the prompt between them, which Codex takes with the first one's result.
  const { kit, codex } = await afterEdit({ background, approvals: "on-request" }, [EDIT, { ...shellStep("echo one"), after: () => sleep(4000) }, { say: "Never." }]);
  await codex.type("$isoplan:menu");
  await codex.until(/Acme · member[^]*Close/, { ms: 30_000 });
  await leave(codex);
  await codex.until(/Your agent stopped for this/, { ms: 30_000 });
  await expect.poll(() => status(kit), { timeout: 30_000 }).toBe("idle");
  const before = kit.model.requests.length;
  conflict(kit);
  await woken(kit, codex);
  await sleep(LOOKED_MS);
  expect(kit.model.requests).toHaveLength(before + 1);
  expect(kit.app.keeps(NOTE)).toBe(false);
});

test.each([
  ["as Codex opens one by default", true],
  ["in a window of its own", false],
])("a note that comes as the window is closed starts nothing nobody sees, and waits for the session to be opened again: one %s", async (_, background) => {
  const { kit, codex } = await afterEdit({ background });
  await expect.poll(() => status(kit), { timeout: 30_000 }).toBe("idle");
  const before = kit.model.requests.length;
  expect(await codex.quit()).toBe(true);
  conflict(kit);
  await expect.poll(() => kit.app.keeps(NOTE), { timeout: 10_000 }).toBe(true);
  await sleep(LOOKED_MS);
  expect(kit.model.requests).toHaveLength(before);
  expect(kit.app.keeps(NOTE)).toBe(true);

  // On a screen again, it is started for the note with nothing typed in it.
  const again = await kit.open({ args: ["resume", "--last"] });
  await woken(kit, again);
  await sleep(LOOKED_MS);
  expect(kit.model.requests).toHaveLength(before + 1);
});
