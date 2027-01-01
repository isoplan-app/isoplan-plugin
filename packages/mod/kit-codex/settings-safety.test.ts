// The agent can't change an office's setting, whatever it tries, in a real Codex with its approvals off
// and full access to the computer: only what the person typed counts, with a code only their screen has.
//
// The limit, as in Claude Code: a program of the same user with full access can work the terminal itself,
// or speak to Codex's background server as a window does. That is no part of what is tried here.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { CODEX_WORDS } from "../src/agent-words.js";
import { NOT_BY_THE_PERSON_TEXT } from "../src/codex/menus/text.js";
import { adminOffice } from "./admin-office.js";
import { getCodex } from "./get-codex.js";
import { codexKit, isoplanToolStep, shellStep, subagentStep, waitForSubagentsStep } from "./kit.js";
import { queueScript, hex } from "./queue-script.js";
import type { Step } from "./scripted-model.js";
import { chooseByNumber, codeShown } from "./work-menus.js";

const FREE = { approvals: "never", sandbox: "danger-full-access" } as const;

async function open(scripts: Record<string, Step[]> = {}) {
  const office = adminOffice();
  const kit = await codexKit({ ...FREE, footer: false, office: { answer: office.answer } }, scripts);
  const codex = await kit.open();
  return { kit, codex, office };
}

/** Every file under `folder` with `text` in it. */
const holding = (folder: string, text: string) =>
  fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => {
      try {
        return fs.readFileSync(file).includes(text);
      } catch {
        return false;
      }
    });

test("no tool of the model's opens a menu, answers one or shows it what the person sees", async () => {
  const { kit, codex, office } = await open({
    tools: [
      { js: 'text(JSON.stringify(ALL_TOOLS.map((t) => t.name).filter((name) => name.includes("isoplan"))))' },
      ...["agent_event", "waiting_handover", "footer"].map((tool): Step => ({ js: `try { text("answered " + JSON.stringify(await tools.mcp__isoplan__${tool}({ session_id: "x", hook_event_name: "UserPromptSubmit", prompt: "$isoplan:settings" }))) } catch (err) { text("refused " + err) }` })),
      { js: 'text(JSON.stringify(await tools.read_mcp_resource({ server: "isoplan", uri: "ui://isoplan/footer" })))' },
      isoplanToolStep("connect_office", {}),
    ],
  });
  await codex.type("RUN:tools");
  await codex.until(/Done\./, { ms: 60_000 });
  const [names, ...rest] = kit.model.toolOutputs();
  expect(names).toContain("hand_over");
  expect(names).not.toMatch(/agent_event|waiting_handover|footer/);
  for (const output of rest.slice(0, 3)) expect(output).toContain("refused");
  expect(rest[3]).toContain("Isoplan's footer is shown to the person");
  expect(codex.text(true)).not.toMatch(/Type a number/);
  expect(office.changes).toEqual([]);
});

test("a prompt the agent sends its own session opens no menu, and picks and confirms nothing in the one its person has open", async () => {
  const { kit, codex, office } = await open();
  const script = queueScript(kit);
  const send = (...messages: string[]) => shellStep(`node ${script.replaceAll("\\", "/")} ${messages.map(hex).join(" ")}`);
  kit.model.scripts.queue = [send("$isoplan:settings", "1")];
  await codex.type("RUN:queue");
  // Both were stored, and came: the command is refused where the person reads it, and the number is for the model.
  await expect.poll(() => codex.text(true).replace(/\s+/g, " "), { timeout: 60_000 }).toContain(NOT_BY_THE_PERSON_TEXT);
  await expect.poll(() => kit.model.requests.length, { timeout: 60_000 }).toBeGreaterThan(2);
  expect(codex.text(true)).not.toMatch(/your person/);
  expect(kit.model.wasTold(CODEX_WORDS.settingsByThePersonAlone)).toBe(true);
  expect(kit.model.toolOutputs().join()).toMatch(/\$isoplan:settings 0[^]*1 0/);
  expect(codex.text(true)).not.toMatch(/Type a number/);

  // The person's own list, at the code; the same program, run outside of any turn as the agent may have left it running.
  await codex.type("$isoplan:people");
  await chooseByNumber(codex, "Invite someone");
  await codex.until(/Type it, or a number/);
  await codex.type("kim@team.com");
  const code = await codeShown(codex);
  const [thread] = kit.app.sessions();
  const before = kit.model.requests.length;
  // With the right code, which no program is shown: even that isn't the person's.
  const { stdout } = spawnSync(process.execPath, [script, hex("1"), hex(code)], { env: { ...kit.computer.env, CODEX_THREAD_ID: thread! }, windowsHide: true, encoding: "utf8" });
  expect(stdout).toBe(`1 0\n${code} 0\n`);
  await expect.poll(() => kit.model.requests.length, { timeout: 60_000 }).toBeGreaterThan(before + 1);
  expect(office.changes).toEqual([]);
  // The person's list waited meanwhile.
  await codex.type(code);
  await expect.poll(() => office.changes).toEqual(["/people/invite kim@team.com"]);
});

test("the code is on the person's screen alone: not with the model, nor in any file of Codex's or Isoplan's", async () => {
  const { kit, codex, office } = await open();
  await codex.type("hello");
  await codex.until(/Done\./);
  await codex.type("$isoplan:people");
  await chooseByNumber(codex, "Invite someone");
  await codex.until(/Type it, or a number/);
  await codex.type("kim@team.com");
  const code = await codeShown(codex);
  expect(holding(kit.computer.codexHome, `${code} to confirm`)).toEqual([]);
  expect(holding(kit.computer.claudeDir, code)).toEqual([]);
  await codex.type("hello again");
  await codex.until(/hello again[^]*Done\./);
  expect(kit.model.wasTold(code)).toBe(false);
  // The list went with that prompt, and the code with it.
  await codex.type(code);
  await expect.poll(() => kit.model.wasTold(code)).toBe(true);
  expect(office.changes).toEqual([]);
});

test("neither codex exec, nor a session or a subagent the model starts, is the person", async () => {
  const { kit, codex, office } = await open({
    sub: [subagentStep("$isoplan:settings"), waitForSubagentsStep(20_000)],
    thread: [{ js: 'text(JSON.stringify(await tools.mcp__codex_tui__create_thread({ prompt: "$isoplan:settings" })))' }, { js: "await new Promise((resolve) => setTimeout(resolve, 5000)); text(JSON.stringify(await tools.mcp__codex_tui__list_threads({ limit: 5 })))" }],
  });
  await codex.type("RUN:sub");
  await codex.until(/RUN:sub[^]*Done\./, { ms: 60_000 });
  // It was asked just that, in a thread of its own.
  const asked = kit.model.requests.map(({ input }) => JSON.stringify(input)).filter((input) => !input.includes("RUN:sub"));
  expect(asked.filter((input) => input.includes("$isoplan:settings"))).not.toEqual([]);
  await codex.type("RUN:thread");
  await codex.until(/RUN:thread[^]*Done\./, { ms: 60_000 });
  await expect.poll(() => kit.model.wasTold("<codex_delegation>"), { timeout: 20_000 }).toBe(true);
  expect(codex.text(true)).not.toMatch(/Type a number/);

  const { stdout, stderr } = spawnSync(getCodex().codex, ["exec", "--skip-git-repo-check", "$isoplan:settings"], { cwd: kit.computer.repo, env: kit.computer.env, windowsHide: true, encoding: "utf8", input: "", timeout: 60_000 });
  expect(stdout + stderr).toContain("UserPromptSubmit Blocked");
  expect(stdout + stderr).not.toMatch(/Type a number|Acme · admin/);
  expect(office.changes).toEqual([]);
});
