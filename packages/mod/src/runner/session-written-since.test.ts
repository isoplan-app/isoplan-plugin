import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { recordCodexFiles } from "../codex/install/files-record.js";
import { tempRoot } from "../data-layer/fixture.js";
import { nodeIo } from "../data-layer/io.js";
import { sessionWrittenSince } from "./session-written-since.js";

afterEach(() => void vi.unstubAllEnvs());

const A_MINUTE = 60000;

test("a session in Codex counts as one only where that Codex has the plugin", async () => {
  const root = tempRoot();
  const [claudeDir, codexHome] = [path.join(root, "claude"), path.join(root, "codex")];
  vi.stubEnv("CODEX_HOME", codexHome);
  const file = path.join(codexHome, "sessions", "2026", "12", "10", "rollout-2026-12-10T12-00-00-019b0a11-0000-7000-8000-000000000001.jsonl");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.mkdirSync(path.join(claudeDir, "isoplan"), { recursive: true });
  fs.writeFileSync(file, "{}\n");
  const lately = () => sessionWrittenSince(nodeIo(), claudeDir, Date.now() - A_MINUTE);

  // Isoplan is Claude Code's alone here.
  expect(await lately()).toBe(false);
  await recordCodexFiles(claudeDir, codexHome, { plugin: root, codex: "0.180.0" });
  expect(await lately()).toBe(true);
  await recordCodexFiles(claudeDir, codexHome, null);
  expect(await lately()).toBe(false);

  const transcript = path.join(claudeDir, "projects", "-made-up", "s1.jsonl");
  fs.mkdirSync(path.dirname(transcript), { recursive: true });
  fs.writeFileSync(transcript, "{}\n");
  expect(await lately()).toBe(true);
  const before = new Date(Date.now() - 2 * A_MINUTE);
  fs.utimesSync(transcript, before, before);
  expect(await lately()).toBe(false);
});
