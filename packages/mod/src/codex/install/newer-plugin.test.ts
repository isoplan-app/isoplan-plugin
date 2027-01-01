import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, onTestFinished, test } from "vitest";
import type { VersionsOnDisk } from "../../update/version-text.js";
import { createNewerPlugin } from "./newer-plugin.js";

function versions(...names: string[]): string {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "versions-"));
  onTestFinished(() => fs.rmSync(cache, { recursive: true, force: true }));
  for (const name of names) fs.mkdirSync(path.join(cache, name));
  return cache;
}

const at = (cache: string, version = "0.10.0") => ({ root: path.join(cache, version), version });

test("a newer version that Codex has put beside this one is found, and each one is said once", async () => {
  const cache = versions("0.9.0", "0.10.0");
  let now = 0;
  const said: VersionsOnDisk[] = [];
  const look = createNewerPlugin({ plugin: at(cache), found: (v) => said.push(v), now: () => now });
  await look();
  expect(said).toEqual([]);
  fs.mkdirSync(path.join(cache, "0.11.0"));
  // The footer asks each second, and the folder is read far less often.
  await look();
  expect(said).toEqual([]);
  now += 10_000;
  await Promise.all([look(), look()]);
  now += 10_000;
  await look();
  expect(said).toEqual([{ installed: "0.11.0", available: null }]);
  fs.mkdirSync(path.join(cache, "0.12.0"));
  now += 10_000;
  await look();
  expect(said.at(-1)).toEqual({ installed: "0.12.0", available: null });
});

test("Codex has taken this version's folder away as it put the newer one in", async () => {
  const said: VersionsOnDisk[] = [];
  await createNewerPlugin({ plugin: at(versions("1.0.0")), found: (v) => said.push(v) })();
  expect(said).toEqual([{ installed: "1.0.0", available: null }]);
});

test("a plugin run from a folder that isn't named for its version, or whose folder can't be read, has none", async () => {
  const cache = versions("mod", "99.0.0");
  let said = 0;
  await createNewerPlugin({ plugin: { root: path.join(cache, "mod"), version: "0.10.0" }, found: () => said++ })();
  await createNewerPlugin({ plugin: at(path.join(cache, "gone")), found: () => said++ })();
  expect(said).toBe(0);
});

/** A CODEX_HOME with the plugin installed, and a copy of its marketplace that has `offered`. */
function codexHome(offered: string, { local = false, file = ".agents/plugins/marketplace.json", source = { source: "local", path: "./released" } as unknown } = {}) {
  const home = versions();
  const copy = local ? path.join(home, "my marketplace") : path.join(home, ".tmp", "marketplaces", "isoplan");
  const write = (to: string, text: string) => (fs.mkdirSync(path.dirname(to), { recursive: true }), fs.writeFileSync(to, text));
  write(path.join(home, "config.toml"), local ? `[marketplaces.isoplan]\nsource_type = "local"\nsource = '${copy}'\n` : '[marketplaces.isoplan]\nsource_type = "git"\nsource = "https://github.com/isoplan-app/isoplan-plugin.git"\n');
  write(path.join(copy, file), JSON.stringify({ name: "isoplan", plugins: [{ name: "other", source: "./other" }, { name: "isoplan", source }] }));
  const offer = (version: string) => write(path.join(copy, "released", ".codex-plugin", "plugin.json"), JSON.stringify({ version }));
  offer(offered);
  const cache = path.join(home, "plugins", "cache", "isoplan", "isoplan");
  fs.mkdirSync(path.join(cache, "0.10.0"), { recursive: true });
  return { cache, offer };
}

test.each([
  ["fetched from GitHub", {}],
  ["added from a folder", { local: true }],
  ["with Claude Code's file alone", { file: ".claude-plugin/marketplace.json", source: "./released" }],
])("a version that a marketplace %s has and Codex hasn't installed is available, until it is installed", async (_, options) => {
  const { cache } = codexHome("0.11.0", options);
  let now = 0;
  const said: VersionsOnDisk[] = [];
  const look = createNewerPlugin({ plugin: at(cache), found: (v) => said.push(v), now: () => now });
  await look();
  fs.mkdirSync(path.join(cache, "0.11.0"));
  now += 10_000;
  await look();
  expect(said).toEqual([{ installed: "0.10.0", available: "0.11.0" }, { installed: "0.11.0", available: null }]);
});

test("a marketplace with the same version or an older one offers nothing", async () => {
  for (const offered of ["0.10.0", "0.9.0", "not a version"]) {
    let said = 0;
    await createNewerPlugin({ plugin: at(codexHome(offered).cache), found: () => said++ })();
    expect(said, offered).toBe(0);
  }
});
