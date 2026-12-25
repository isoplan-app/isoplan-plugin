import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { installLockPath, underInstallLock } from "./install-lock.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

afterEach(() => void vi.restoreAllMocks());

const refused = (code: string) => Object.assign(new Error(`${code}: operation not permitted`), { code });

test("two installs in one process take turns, as two processes do, and one that fails lets the next go on", async () => {
  const dir = path.join(tempRoot(), ".claude");
  const said: string[] = [];
  const install = (name: string, fails = false) =>
    underInstallLock(dir, async () => {
      said.push(`${name} starts`);
      await new Promise((r) => setTimeout(r, 50));
      said.push(`${name} ends`);
      if (fails) throw new Error(name);
      return name;
    });
  expect(await Promise.allSettled([install("a", true), install("b"), install("c")])).toMatchObject([{ status: "rejected" }, { value: "b" }, { value: "c" }]);
  expect(said).toEqual(["a starts", "a ends", "b starts", "b ends", "c starts", "c ends"]);
  await expect(fs.stat(installLockPath(dir))).rejects.toThrow("ENOENT");
});

test.each(["EPERM", "EBUSY", "EACCES"])("a lock that Windows won't have made (%s), as another process is deleting it, is tried again", async (code) => {
  const dir = path.join(tempRoot(), ".claude");
  vi.spyOn(fs, "writeFile").mockRejectedValueOnce(refused(code)).mockRejectedValueOnce(refused(code));
  expect(await underInstallLock(dir, async () => "done")).toBe("done");
});

test("a folder nothing can be written in says so soon, not that another install runs", async () => {
  const dir = path.join(tempRoot(), ".claude");
  vi.spyOn(fs, "writeFile").mockRejectedValue(refused("EACCES"));
  const from = Date.now();
  await expect(underInstallLock(dir, async () => "done")).rejects.toThrow("EACCES");
  expect(Date.now() - from).toBeLessThan(10000);
});
