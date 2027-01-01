// Codex's home on the made-up computer: its settings, for the stand-in model and the test's own choices,
// with Isoplan's plugin added as a person adds it. What the installer writes once an office is connected
// (the hooks and the footer's setting) is written here, and trusted unless the test wants to be asked, so
// it finds nothing left to do.

import fs from "node:fs";
import path from "node:path";
import { HOOK_ENTRIES, SERVER } from "../src/codex/hook-tool/hook-entries.js";
import { FOOTER_TOOL } from "../src/codex/footer/footer.js";
import { openAppServer } from "./app-server.js";
import type { Computer } from "./made-up-computer.js";
import { runCodex } from "./run-codex.js";
import { asGitRepo, releaseForCodex, stagePlugin, withoutCodexsOwn } from "./stage-plugin.js";
import { buildConnect } from "./stand-in-dialog.js";

/** When Codex asks the person: every way it can be set that changes what Isoplan may show. */
export type Approvals = "never" | "on-request" | "auto-review" | "granular" | "granular-without-menus";

const granular = (menus: boolean) => `approval_policy = { granular = { sandbox_approval = true, rules = true, skill_approval = true, request_permissions = true, mcp_elicitations = ${menus} } }`;
const APPROVALS: Record<Approvals, string> = {
  never: 'approval_policy = "never"',
  "on-request": 'approval_policy = "on-request"',
  "auto-review": 'approval_policy = "on-request"\napprovals_reviewer = "auto_review"',
  granular: granular(true),
  "granular-without-menus": granular(false),
};

export interface CodexHomeOptions {
  approvals?: Approvals;
  sandbox?: "danger-full-access" | "workspace-write" | "read-only";
  /** Isoplan's hooks: written and trusted, written for the person to trust as Codex opens, or not there. */
  hooks?: "trusted" | "not-trusted" | "none";
  /** Isoplan's footer is chosen in Codex's settings; false: the person chose Codex's own. "none": nobody chose one yet. */
  footer?: boolean | "none";
  /** The marketplace is a git repo, as a person's is, which Codex itself looks for updates in; else a folder, which it leaves alone. */
  fromGit?: boolean | { answersInMs: number };
  /** The plugin is installed from the marketplace as it was before Codex had a file of its own there, which main has by now. */
  installedBefore?: boolean;
  /** Whether the person presses Connect in the window that asks to connect this computer, which a test never opens. */
  pressesConnect?: boolean;
  /** Lines for config.toml: before its tables, and after them. */
  top?: string;
  tables?: string;
}

// Without the computer's temp folder: on Windows Codex lets its sandbox write to a folder by changing the
// permissions of all that is in it, and that one is the person's own, with thousands of things in it.
const SANDBOX = `\n[sandbox_workspace_write]\nexclude_tmpdir_env_var = true\n${process.platform === "win32" ? '\n[windows]\nsandbox = "unelevated"\n' : ""}`;

const CODEX_MODEL = "gpt-6-sol";

/** Makes the home; `modelUrl` is the stand-in model's. */
export async function makeCodexHome(computer: Computer, modelUrl: string, o: CodexHomeOptions = {}): Promise<{ plugin: string }> {
  const { codexHome, repo } = computer;
  const file = path.join(codexHome, "config.toml");
  const quoted = (text: string) => JSON.stringify(text);
  fs.writeFileSync(
    file,
    `model = "${CODEX_MODEL}"
model_provider = "standin"
model_reasoning_effort = "medium"
${APPROVALS[o.approvals ?? "never"]}
sandbox_mode = "${o.sandbox ?? "danger-full-access"}"
check_for_update_on_startup = false
cli_auth_credentials_store = "file"
mcp_oauth_credentials_store = "file"
${o.top ?? ""}

[model_providers.standin]
name = "standin"
base_url = "${modelUrl}"
wire_api = "responses"
requires_openai_auth = false
supports_websockets = false

[notice.model_migrations]
"gpt-5.6-terra" = "${CODEX_MODEL}"

[tui]
screen_reader_detection_done = true
${o.footer === "none" ? "" : `status_line_provider = ${o.footer === false ? '"default"' : `{ server = "${SERVER}", tool = "${FOOTER_TOOL}" }`}\n`}
[projects.${quoted(process.platform === "win32" ? repo.toLowerCase() : repo)}]
trust_level = "trusted"
${o.sandbox && o.sandbox !== "danger-full-access" ? SANDBOX : ""}${o.tables ?? ""}
`,
  );
  const { marketplace, plugin } = stagePlugin(computer);
  await buildConnect(path.join(plugin, "dist", "connect.js"), computer, o.pressesConnect ?? false);
  const change = o.installedBefore ? withoutCodexsOwn(marketplace) : releaseForCodex(marketplace);
  runCodex(computer, "plugin", "marketplace", "add", o.fromGit ? asGitRepo(computer, marketplace, typeof o.fromGit === "object" ? o.fromGit.answersInMs : undefined) : marketplace);
  runCodex(computer, "plugin", "add", "isoplan@isoplan");
  change?.();
  if ((o.hooks ?? "trusted") !== "none") fs.writeFileSync(path.join(codexHome, "hooks.json"), JSON.stringify({ hooks: Object.fromEntries(Object.entries(HOOK_ENTRIES).map(([event, entry]) => [event, [{ hooks: [entry] }]])) }, null, 2));
  if ((o.hooks ?? "trusted") === "trusted") await trustHooks(computer);
  return { plugin };
}

/** Marks every hook of this home that isn't trusted yet as it, as the person's "Trust all and continue" does. */
export async function trustHooks(computer: Computer): Promise<void> {
  const server = await openAppServer(computer);
  try {
    const { data } = await server.call<{ data: { hooks: { key: string; currentHash: string; trustStatus: string }[] }[] }>("hooks/list", { cwds: [computer.repo] });
    const asked = data.flatMap(({ hooks }) => hooks).filter(({ trustStatus }) => trustStatus !== "trusted");
    const trusted = asked.map(({ key, currentHash }) => `\n[hooks.state.${JSON.stringify(key)}]\ntrusted_hash = "${currentHash}"\n`);
    fs.appendFileSync(path.join(computer.codexHome, "config.toml"), trusted.join(""));
  } finally {
    await server.close();
  }
}
