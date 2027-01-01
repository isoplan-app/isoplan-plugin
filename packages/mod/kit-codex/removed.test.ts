// The plugin removed from Codex while a session is open. Codex tells nobody, and the session's server runs
// on with a link that looks for Isoplan's app: that must bring nothing back.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { codexKit, sleep } from "./kit.js";
import { runCodex } from "./run-codex.js";

test.each([["Codex's background server", true], ["the window's own Codex", false]])("removed while a session is open in %s, Isoplan goes from the computer and nothing of it is started again", { timeout: 300_000 }, async (_, background) => {
  const kit = await codexKit({ installs: true, background });
  const codex = await kit.open();
  await codex.type("hello");
  await codex.until(/Isoplan\s+Acme ✓/, { ms: 60_000 });
  runCodex(kit.computer, "plugin", "remove", "isoplan@isoplan");
  const own = path.join(kit.computer.claudeDir, "isoplan");
  const isThere = (name: string) => fs.existsSync(path.join(own, name));
  // Isoplan's app looks once a minute.
  await expect.poll(() => isThere("agents-set-up.json"), { timeout: 100_000 }).toBe(false);
  // The session's server looks for the app every two seconds, and one that was started ended after half a minute.
  const wasThere = new Set<string>();
  for (const until = Date.now() + 20_000; Date.now() < until; await sleep(100)) for (const name of ["runner", "starts", "logs/runner.log", "pipe", "live"]) if (isThere(name)) wasThere.add(name);
  expect([...wasThere]).toEqual([]);
  expect(codex.text()).toMatch(/the Isoplan app isn't installed; close Codex and open it again/);
  // Which offices there were and the counts for a profile stay, and what the open session's server logged after the logs went.
  expect(fs.readdirSync(own).filter((name) => !["profile", "logs"].includes(name))).toEqual(["config.json"]);
});
