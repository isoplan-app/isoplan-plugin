// Isoplan's footer as Codex itself draws it, and a Codex that closes as it always did.

import { expect, test } from "vitest";
import { codexKit, sleep, trustAll } from "./kit.js";
import { withWindows } from "./processes.js";

const BLUE = "#7aa7f5";

test("Isoplan's footer is under the prompt, follows the session, and stays through a resize and Isoplan's app stopping and starting", async () => {
  const kit = await codexKit();
  const codex = await kit.open();
  await codex.until(/Isoplan/);
  expect(codex.colorOf("Isoplan")).toBe(BLUE);
  // What Codex's own footer would say is still there.
  expect(codex.footer()).toContain("GPT-6 Sol medium");
  await codex.type("hello");
  await codex.until(/Isoplan\s+Acme ✓/);
  await codex.resize(70, 24);
  await codex.until(/Isoplan\s+Acme ✓/);
  await kit.app.stop();
  await codex.until(/^(?!.*Acme ✓).*Isoplan\s+\S+/m);
  await kit.app.start();
  await codex.until(/Isoplan\s+Acme ✓/, { ms: 30_000 });
});

test("nothing Isoplan starts has a window, and it all ends with Codex", async () => {
  const kit = await codexKit();
  const codex = await kit.open();
  await codex.until(/Isoplan/);
  await codex.type("hello");
  await codex.until(/Done\./);
  const started = kit.processes();
  expect(started.map(({ command }) => command).join("\n")).toContain("codex.js");
  expect(withWindows(started)).toEqual([]);
  expect(await codex.quit()).toBe(true);
  // The kit fails the test over any of them still running.
});

test("with Codex's background server, which its windows share, each window has its own footer and session", async () => {
  const kit = await codexKit({ background: true });
  const [first, second] = [await kit.open(), await kit.open()];
  for (const codex of [first, second]) {
    await codex.type("hello");
    await codex.until(/Isoplan\s+Acme ✓/, { ms: 30_000 });
  }
  await expect.poll(() => kit.office.agents().size, { timeout: 30_000 }).toBe(2);
  await first.quit();
  await sleep(1500);
  await second.type("still here");
  await second.until(/still here[^]*Done\./);
  expect(second.footer()).toMatch(/Isoplan\s+Acme ✓/);
});

test("Isoplan's hooks run only once the person lets them, at the question Codex opens with", async () => {
  const kit = await codexKit({ hooks: "not-trusted" });
  const codex = await kit.open();
  await trustAll(codex);
  await codex.type("hello");
  await expect.poll(() => kit.office.agents().size, { timeout: 30_000 }).toBe(1);
});
