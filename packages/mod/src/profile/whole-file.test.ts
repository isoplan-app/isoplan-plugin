import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { profileDir } from "./folder.js";
import { usageRecords } from "./records.js";
import { changing } from "./whole-file.js";

const closed: string[] = [];
const windows = process.platform === "win32";
const user = process.env.USERNAME ?? "";

/** Nothing can be written in `folder` until the test is over. */
function close(folder: string) {
  closed.push(folder);
  if (windows) execFileSync("icacls", [folder, "/deny", `${user}:(WD,AD)`], { stdio: "ignore", windowsHide: true });
  else fs.chmodSync(folder, 0o500);
}
afterEach(() => {
  for (const folder of closed.splice(0)) {
    if (windows) execFileSync("icacls", [folder, "/remove:d", user], { stdio: "ignore", windowsHide: true });
    else fs.chmodSync(folder, 0o700);
  }
});

// Root writes anywhere.
test.skipIf(process.getuid?.() === 0)("where nothing can be written, a change is given up at once, and a handover isn't held up", async () => {
  const claudeDir = tempRoot();
  const folder = profileDir(claudeDir);
  fs.mkdirSync(folder, { recursive: true });
  close(folder);
  const from = Date.now();
  await expect(changing(path.join(folder, "x.json"), async () => "changed")).rejects.toMatchObject({ code: expect.stringMatching(/^E(PERM|ACCES)$/) });
  await usageRecords(claudeDir, async () => ({ countUsage: true })).handover("sent", "h1");
  // Far under the 15 s a lock is waited for.
  expect(Date.now() - from).toBeLessThan(7000);
  expect(fs.readdirSync(folder)).toEqual([]);
});

test("a lock another process holds is waited for", async () => {
  const file = path.join(tempRoot(), "x.json");
  fs.writeFileSync(`${file}.lock`, JSON.stringify({ pid: process.ppid }));
  setTimeout(() => fs.rmSync(`${file}.lock`), 1500);
  const from = Date.now();
  expect(await changing(file, async () => "changed")).toBe("changed");
  expect(Date.now() - from).toBeGreaterThan(1000);
});
