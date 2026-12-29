// The items of Codex's own footer, as Codex says them, whatever it leaves out of what it sends.

import os from "node:os";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { readSnapshot, SNAPSHOT_KEY } from "../thread/snapshot.js";
import { codexItems, type FolderInGit } from "./codex-items.js";
import { wordsOf } from "./footer-fixture.js";

const SENT = {
  account: { rate_limits: [{ limit_id: "codex", limit_name: null, primary_limit: { used_percent: 12.4, window_minutes: 300, resets_at: null }, secondary_limit: { used_percent: 140, window_minutes: 10080, resets_at: null } }], workspace: { headline: "Team plan" } },
  app: { cli_version: "0.180.0", ui_extensions_version: 1, display_mode: "raw" },
  config: { profile: "work" },
  thread: {
    id: "01a2",
    name: "Round the cart",
    agent: { state: "working" },
    model: { display_name: "GPT-6 Sol", provider: "openai", reasoning_level: "medium", service_tier_display_name: "Fast", access_program: "daybreak_blue" },
    workspace: { cwd: path.join(os.homedir(), "code", "app") },
    usage: { context: { context_window_size: 258400, used_tokens: 1230, used_percentage: 7 }, total: { total_input_tokens: 2400, cache_read_input_tokens: 1000, cache_write_input_tokens: 0, other_input_tokens: 1400, output_tokens: 60 }, cost: { total_cost_usd: 1.234, total_credits: 12.5 } },
    approval: { policy: "on-request", reviewer: "auto-review" },
    permissions: { display_name: "Full Access", type: "disabled" },
  },
};
const inGit: FolderInGit = () => ({ branch: "feat/cart", project: "app" });
const items = (names: string[], sent: object = SENT, git = inGit) => {
  const snapshot = readSnapshot({ [SNAPSHOT_KEY]: { ...sent, config: { ...(sent as typeof SENT).config, statusline_items: names } } });
  return wordsOf({ type: "text", children: codexItems({ snapshot, folder: null }, git) });
};

test("each item says what Codex's own does", () => {
  const says: Record<string, string> = {
    model: "GPT-6 Sol",
    "model-with-reasoning": "GPT-6 Sol medium fast",
    reasoning: "medium",
    "current-dir": path.join("~", "code", "app"),
    "project-name": "app",
    "git-branch": "feat/cart",
    "run-state": "Working",
    "context-remaining": "Context 93% left",
    "context-used": "Context 7% used",
    "context-window-size": "258K window",
    "used-tokens": "1.46K used",
    "total-input-tokens": "2.4K in",
    "total-output-tokens": "60 out",
    "thread-credits": "12.5 credits",
    "estimated-thread-cost": "~$1.23",
    "five-hour-limit": "5h 88% left",
    "weekly-limit": "weekly 0% left",
    "codex-version": "0.180.0",
    "thread-id": "01a2",
    profile: "profile: work",
    provider: "provider: openai",
    permissions: "Full Access",
    "approval-mode": "Approve for me",
    "fast-mode": "Fast",
    daybreak: "Daybreak on",
    "raw-output": "raw output",
    "thread-name": "Round the cart",
    "workspace-headline": "Team plan",
  };
  for (const [name, said] of Object.entries(says)) expect(items([name]), name).toBe(said);
  // In the person's order; what only Codex knows, and what is newer than Isoplan, is left out.
  expect(items(["current-dir", "pull-request-number", "something-new", "constructor", "model"])).toBe(`${says["current-dir"]} · GPT-6 Sol`);
});

test("the model and the folder are there for a person who chose nothing, and an item Codex says nothing of is left out", () => {
  expect(items([])).toBe(`GPT-6 Sol medium fast · ${path.join("~", "code", "app")}`);
  const all = ["model", "current-dir", "git-branch", "run-state", "context-used", "used-tokens", "thread-credits", "estimated-thread-cost", "five-hour-limit", "weekly-limit", "profile", "permissions", "approval-mode", "thread-name", "workspace-headline"];
  expect(items(all, { thread: { id: "t" } }, () => null)).toBe("");
});

test("a session Codex named after something typed for Isoplan has no name yet", () => {
  for (const name of ["1", "$isoplan:settings"]) expect(items(["thread-name"], { ...SENT, thread: { ...SENT.thread, name } })).toBe("");
});

test("a folder is said whole, from the person's home on, as Codex says it and breaks it over rows itself", () => {
  const inFolder = (cwd: string) => items(["current-dir"], { ...SENT, thread: { ...SENT.thread, workspace: { cwd } } });
  const down = ["some", "quite", "long", "way", "down", "from", "home", "the-shopping-cart"];
  expect(inFolder(path.join(os.homedir(), ...down))).toBe(path.join("~", ...down));
  expect(inFolder(os.homedir())).toBe("~");
  // Neither beside the home nor elsewhere.
  for (const cwd of [`${os.homedir()}-of-another`, path.join(path.parse(os.homedir()).root, "work", ...down)]) expect(inFolder(cwd)).toBe(cwd);
});

test("on Windows the home is the one the system has for the person, as it is Codex's, whatever a variable says", { skip: process.platform !== "win32" }, async () => {
  vi.stubEnv("USERPROFILE", path.join(os.tmpdir(), "made-up"));
  vi.resetModules();
  const again = await import("./codex-items.js");
  const snapshot = readSnapshot({ [SNAPSHOT_KEY]: { ...SENT, thread: { ...SENT.thread, workspace: { cwd: path.join(os.userInfo().homedir, "app") } }, config: { statusline_items: ["current-dir"] } } });
  expect(wordsOf({ type: "text", children: again.codexItems({ snapshot, folder: null }, inGit) })).toBe("~\\app");
});
