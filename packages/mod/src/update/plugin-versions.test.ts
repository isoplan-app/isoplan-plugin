import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { versionsOnDisk, watchPluginVersions } from "./plugin-versions.js";
import type { VersionsOnDisk } from "./version-text.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const write = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
};

/** Claude Code's plugins folder, with a marketplace's copy that offers the plugin and the versions installed from it. */
function computer() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "isoplan-versions-"));
  roots.push(root);
  const plugins = path.join(root, "plugins");
  const marketplace = path.join(plugins, "marketplaces", "isoplan");
  const folder = (version: string) => path.join(plugins, "cache", "isoplan", "isoplan", version);
  const manifest = (at: string, version: string) => write(path.join(at, ".claude-plugin", "plugin.json"), { name: "isoplan", version });
  write(path.join(plugins, "known_marketplaces.json"), { isoplan: { installLocation: marketplace } });
  write(path.join(marketplace, ".claude-plugin", "marketplace.json"), { name: "isoplan", plugins: [{ name: "other", source: "./other" }, { name: "isoplan", source: "./packages/mod" }] });
  return {
    root,
    plugins,
    offer: (version: string) => manifest(path.join(marketplace, "packages", "mod"), version),
    manifest,
    install: (version: string) => {
      for (const file of ["data-layer.js", "wake.js", "hooks.js"]) write(path.join(folder(version), "dist", file), "");
      manifest(folder(version), version);
      write(path.join(plugins, "installed_plugins.json"), { version: 2, plugins: { "isoplan@isoplan": [{ scope: "user", installPath: folder(version), version }] } });
    },
    copy: (version: string) => ({ plugins, self: path.join(folder(version), "dist", "data-layer.js"), cwd: root }),
  };
}

test("an open session's copy: the version the marketplace's copy offers is available until Claude Code has installed it", async () => {
  const pc = computer();
  pc.install("1.9.0");
  pc.offer("1.9.0");
  expect(await versionsOnDisk(pc.copy("1.9.0"))).toEqual({ installed: "1.9.0", available: null });
  pc.offer("1.10.0");
  expect(await versionsOnDisk(pc.copy("1.9.0"))).toEqual({ installed: "1.9.0", available: "1.10.0" });
  pc.install("1.10.0");
  expect(await versionsOnDisk(pc.copy("1.9.0"))).toEqual({ installed: "1.10.0", available: null });
  // A marketplace that went back offers nothing newer.
  pc.offer("1.8.0");
  expect(await versionsOnDisk(pc.copy("1.9.0"))).toEqual({ installed: "1.10.0", available: null });
});

test("with no marketplace's copy to read, none is available", async () => {
  const pc = computer();
  pc.install("1.9.0");
  expect(await versionsOnDisk(pc.copy("1.9.0"))).toEqual({ installed: "1.9.0", available: null });
  fs.rmSync(path.join(pc.plugins, "known_marketplaces.json"));
  expect(await versionsOnDisk(pc.copy("1.9.0"))).toEqual({ installed: "1.9.0", available: null });
});

test("a plugin loaded in place is the version its folder has now, whatever Claude Code's records name", async () => {
  const pc = computer();
  pc.install("1.9.0");
  pc.offer("1.10.0");
  const checkout = path.join(pc.root, "checkout");
  pc.manifest(checkout, "2.0.0");
  const copy = { plugins: pc.plugins, self: path.join(checkout, "dist", "data-layer.js"), cwd: pc.root };
  expect(await versionsOnDisk(copy)).toEqual({ installed: "2.0.0", available: null });
  pc.manifest(checkout, "2.1.0");
  expect(await versionsOnDisk(copy)).toEqual({ installed: "2.1.0", available: null });
});

test("the watch says the versions at once, then only when one changes; a plugin.json caught half written changes nothing", async () => {
  const pc = computer();
  const checkout = path.join(pc.root, "checkout");
  pc.manifest(checkout, "2.0.0");
  const said: VersionsOnDisk[] = [];
  const stop = watchPluginVersions({ plugins: pc.plugins, self: path.join(checkout, "dist", "data-layer.js"), cwd: pc.root, changed: (v) => void said.push(v), lookMs: 10 });
  await vi.waitFor(() => expect(said).toEqual([{ installed: "2.0.0", available: null }]));
  write(path.join(checkout, ".claude-plugin", "plugin.json"), "{");
  await new Promise((r) => setTimeout(r, 60));
  pc.manifest(checkout, "2.1.0");
  await vi.waitFor(() => expect(said).toHaveLength(2));
  expect(said[1]).toEqual({ installed: "2.1.0", available: null });
  stop();
});
