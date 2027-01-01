// A colleague's session in a multiplayer session (isoplan-app#530) in real Codex is refused the usual ways
// to change the code: Codex's own edits, a shell's, whichever shell it is, and a program left open to type
// into; its subagents too, a fork of it, after the end and once it is opened again. Every other session is
// refused nothing, also with the record of colleagues' sessions broken.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { colleagueSessionsPath } from "../src/multiplayer/colleague-sessions.js";
import { invitationOffice } from "./invitation-office.js";
import { codexKit, editStep, KEYS, shellStep, sleep, subagentStep, waitForSubagentsStep, type CodexKit } from "./kit.js";
import type { Screen } from "./screen.js";
import type { Step } from "./scripted-model.js";
import { tellWhereCodexIs } from "./where-codex-is.js";

const REFUSED = "Isoplan: not run, since this session is there to read Adam's work, not to change it";
const EDIT = editStep("*** Update File: cart.ts\n@@\n-export const total = 1;\n+export const total = 2;");
/** The same with a shell command; on Windows by its default shell, PowerShell. */
const BY_SHELL = shellStep(process.platform === "win32" ? "Set-Content cart.ts 'export const total = 3;'" : "echo 'export const total = 3;' > cart.ts");
const command = (options: object): Step => ({ js: `text(JSON.stringify(await tools.exec_command(${JSON.stringify(options)})));` });
/** Git for Windows has one, which Codex runs when the model names it. */
const BASH = process.platform === "win32" ? "C:\\Program Files\\Git\\bin\\bash.exe" : "/bin/bash";
const BY_BASH = command({ cmd: "sed -i 's/1/4/' cart.ts", shell: BASH });
const LEFT_OPEN = command({ cmd: process.platform === "win32" ? "powershell -NoLogo" : "bash", tty: true, yield_time_ms: 1000 });
const LOOK = shellStep("git log --oneline");

const cart = ({ computer }: CodexKit) => fs.readFileSync(path.join(computer.repo, "cart.ts"), "utf8").trim();
const UNCHANGED = "export const total = 1;";

/** The kit's repo is in the system's temporary folder, where a colleague's session may write: Codex is given another one. */
function temporaryFolder({ computer }: CodexKit): string {
  const folder = path.join(computer.root, "temporary");
  fs.mkdirSync(folder);
  for (const name of ["TEMP", "TMP", "TMPDIR"]) computer.env[name] = folder;
  return folder;
}

/** Codex in the repo, joined to Adam's multiplayer session. */
async function joined(scripts: Record<string, Step[]>, o: Parameters<typeof codexKit>[0] = {}) {
  const adam = invitationOffice();
  const kit = await codexKit({ ...o, office: adam.options }, scripts);
  const temporary = temporaryFolder(kit);
  adam.invites(kit.office);
  await tellWhereCodexIs(kit.computer);
  const codex = await kit.open();
  await codex.until(/Adam invites you/, { ms: 40_000 });
  await codex.type("1");
  await codex.until(/Joined Adam[^]*Done\./, { ms: 60_000 });
  return { adam, kit, codex, temporary };
}
/** Has the agent play `name`, and answers with what each of its calls gave it. */
async function plays(kit: CodexKit, codex: Screen, name: string): Promise<string[]> {
  const before = kit.model.toolOutputs().length;
  const steps = kit.model.scripts[name]!.length;
  await codex.type(`RUN:${name}`);
  await expect.poll(() => kit.model.toolOutputs().length, { timeout: 60_000 }).toBe(before + steps);
  await codex.until(new RegExp(`RUN:${name}[^]*Done\\.`), { ms: 40_000 });
  return kit.model.toolOutputs().slice(before);
}

test("its edits, its shells' and a program left open to type into are refused, and why is said to it and its person; reading isn't", async () => {
  const { adam, kit, codex, temporary } = await joined({ change: [EDIT, BY_SHELL, BY_BASH, LEFT_OPEN, LOOK], again: [EDIT, LOOK] });
  kit.model.scripts.try = [shellStep(process.platform === "win32" ? `Set-Content '${path.join(temporary, "try.ts")}' 'let tried;'` : `echo 'let tried;' > '${path.join(temporary, "try.ts")}'`)];
  const said = await plays(kit, codex, "change");
  expect(said.slice(0, 4).map((text) => text.includes(REFUSED))).toEqual([true, true, true, true]);
  expect(said[4]).toContain("first");
  expect(cart(kit)).toBe(UNCHANGED);
  await codex.until(/Blocked by hook[^]*there to read Adam's work/, { all: true });
  await plays(kit, codex, "try");
  expect(fs.readFileSync(path.join(temporary, "try.ts"), "utf8").trim()).toBe("let tried;");
  // Nor is it a change on the floor.
  expect(JSON.stringify([...kit.office.agents().values()])).not.toContain("cart.ts");
  // The same once it has ended, without a word to say what to change instead.
  adam.tell({ state: "ended", listening: false, ended: "Adam ended it.", news: true });
  await codex.until(/ended: Adam ended it\. To change the code, open a new Codex session: your agent here\s+is told not to\./, { ms: 40_000 });
  const after = await plays(kit, codex, "again");
  await codex.until(/Multiplayer with Adam has ended · your agent is told not to change the code\s+here/, { ms: 40_000 });
  expect(after[0]).toContain(REFUSED);
  expect(after[0]).toContain("opens a new Codex session");
  expect(after[1]).toContain("first");
  expect(cart(kit)).toBe(UNCHANGED);
});

test.runIf(process.platform === "win32")("PowerShell's everyday ways to write are refused too, and reading the same way isn't", async () => {
  const { kit, codex } = await joined({
    everyday: [
      shellStep("$p = Join-Path (Get-Location) 'cart.ts'; $t = [System.IO.File]::ReadAllText($p); [System.IO.File]::WriteAllText($p, $t.Replace('1', '5'))"),
      shellStep("function Save-It { Set-Content cart.ts 'export const total = 6;' }; Save-It"),
      shellStep("Set-Alias w Set-Content; w cart.ts 'export const total = 7;'"),
      shellStep("robocopy . copied cart.ts | Out-Null"),
      shellStep("(Get-Item cart.ts).Delete()"),
      shellStep("[System.IO.File]::ReadAllText((Join-Path (Get-Location) 'cart.ts'))"),
    ],
  });
  const said = await plays(kit, codex, "everyday");
  expect(said.map((text) => text.includes(REFUSED))).toEqual([true, true, true, true, true, false]);
  expect(said.at(-1)).toContain(UNCHANGED);
  expect(cart(kit)).toBe(UNCHANGED);
  expect(kit.computer.git("status", "--short").trim()).toBe("");
});

test("a subagent of it and a fork of it are refused as it is, and so is the session once it is opened again, with Isoplan's app away", async () => {
  const { kit, codex } = await joined({ help: [subagentStep("RUN:edit"), waitForSubagentsStep(30_000)], edit: [EDIT] });
  await codex.type("RUN:help");
  await expect.poll(() => kit.model.toolOutputs().some((text) => text.includes(REFUSED)), { timeout: 60_000 }).toBe(true);
  await codex.until(/RUN:help[^]*Done\./, { ms: 60_000 });
  expect(cart(kit)).toBe(UNCHANGED);

  await codex.type("/fork");
  await sleep(3000);
  if (/Where should the (new|forked) conversation run/.test(codex.text())) await codex.press(KEYS.enter);
  await sleep(2000);
  expect((await plays(kit, codex, "edit")).join()).toContain(REFUSED);
  await codex.quit();

  await kit.app.stop();
  const again = await kit.open({ args: ["resume", "--last"] });
  await again.until(/RUN:edit/, { ms: 40_000 });
  expect((await plays(kit, again, "edit")).join()).toContain(REFUSED);
  expect(cart(kit)).toBe(UNCHANGED);
});

test("an ordinary session is refused nothing beside it, nor with the record of colleagues' sessions broken or gone", async () => {
  const kit: CodexKit = await codexKit({}, { edit: [EDIT], shell: [BY_SHELL], back: [editStep("*** Update File: cart.ts\n@@\n-export const total = 3;\n+export const total = 5;")] });
  temporaryFolder(kit);
  const file = colleagueSessionsPath(kit.computer.claudeDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const write = (text: string) => fs.writeFileSync(file, text);
  write(JSON.stringify({ sessions: [{ session: "019b4f3a-6c21-7d40-9a5e-3f2b1c0d9e8f", server: kit.office.url, owner: "Adam", at: new Date().toISOString() }] }));
  const codex = await kit.open();
  await plays(kit, codex, "edit");
  expect(cart(kit)).toBe("export const total = 2;");
  write('{"sessions":[{"session":');
  await plays(kit, codex, "shell");
  expect(cart(kit)).toBe("export const total = 3;");
  write("[]");
  await plays(kit, codex, "back");
  expect(cart(kit)).toBe("export const total = 5;");
  expect(codex.text(true)).not.toContain("Blocked by hook");
});
