// A command that Isoplan carries out itself, typed while something of Isoplan is still missing: Codex gives
// it to the model then, which has Isoplan say what is missing, and tells the person that.

import { expect, test } from "vitest";
import { codexKit, isoplanToolStep, KEYS, sleep, type CodexKit, type KitOptions } from "./kit.js";
import type { Screen } from "./screen.js";

const WIDE = { cols: 260 };
const answers = (kit: CodexKit) => kit.model.toolOutputs().join("\n");

/** Types each command, with the model doing what its text asks: one call of the tool. */
async function typeEach(kit: CodexKit, codex: Screen, commands: string[]): Promise<void> {
  for (const [i, command] of commands.entries()) {
    await codex.type(`$isoplan:${command} RUN:ask`);
    await expect.poll(() => kit.model.toolOutputs().length, { timeout: 40_000 }).toBeGreaterThan(i);
    // The skill's own text reached it, by name.
    expect(kit.model.wasTold(`tell me to type \`$isoplan:${command}\` again once that is done`)).toBe(true);
    await sleep(1000);
  }
}

const start = (o: KitOptions) => codexKit(o, { ask: [isoplanToolStep("connect_office", {})] });

test("with no office connected, each command says so and both ways to one, not to approve hooks that aren't there", async () => {
  const kit = await start({ hooks: "none", footer: "none", isConnected: false });
  const codex = await kit.open(WIDE);
  await typeEach(kit, codex, ["settings", "menu", "people", "repos"]);
  expect(answers(kit).split("This computer isn't connected to an Isoplan office yet. Start one at https://accounts.isoplan.app/start?plan=free, or open your team's office in the browser and press Connect Codex.")).toHaveLength(5);
  expect(answers(kit)).not.toContain("Trust all");
});

test("connected, but the person went on without trusting the hooks: it says how to let them run", async () => {
  const kit = await start({ hooks: "not-trusted" });
  const codex = await kit.open(WIDE);
  await codex.until(/Trust all and continue/);
  await codex.press(KEYS.down);
  await codex.press(KEYS.down);
  await codex.press(KEYS.enter);
  await sleep(500);
  await codex.ready();
  await typeEach(kit, codex, ["settings"]);
  expect(answers(kit)).toMatch(/This computer is connected to Isoplan at Acme \(127\.0\.0\.1:\d+\)\. For Codex to report, first close Codex, open it again and choose \\?"Trust all and continue\\?"\./);
});
