// A person takes a handover in Codex with one key or the command: the branch is checked out from a real
// remote, their model starts with the brief, and they read one line.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import type { Approvals } from "./codex-home.js";
import { CODE, HANDOVER_BRANCH, handoverOffice, type KimsHandover } from "./handover-office.js";
import { codexKit, isoplanToolStep, KEYS, sleep, type KitOptions } from "./kit.js";
import { runCodex } from "./run-codex.js";
import type { Step } from "./scripted-model.js";
import { shareRepo } from "./shared-repos.js";

const BRIEF = "Goal: the refund button. It is half built in refund.ts.";
const TAKEN = /↳ Hook · Isoplan · Took over Kim's handover · Refund button/;
/** In the footer. Until it is there, a number is the person's own prompt. */
const OFFERED = /Handover from Kim[^]*1 Take it/;

/** Codex in the repo, with Kim's handover waiting for it: of this repo, and with `api` of the one in its folder `api` too. */
async function opened(o: KitOptions = {}, scripts: Record<string, Step[]> = {}, { brief = BRIEF, api = false } = {}) {
  const office = handoverOffice();
  const kit = await codexKit({ ...o, office: office.options }, scripts);
  const { computer } = kit;
  const repos: KimsHandover["repos"] = [];
  const share = (folder: string, name: string, at: string) => {
    const shared = shareRepo(computer, folder, name);
    repos.push({ path: at, remote: shared.remote, branch: HANDOVER_BRANCH, commit: shared.push(HANDOVER_BRANCH, "refund.ts", `export const refund = "${name}";\n`) });
  };
  share(computer.repo, "app", ".");
  if (api) share(path.join(computer.repo, "api"), "api", "api");
  office.wait(kit.office, { title: "Refund button", brief, repos });
  const codex = await kit.open();
  await codex.until(OFFERED, { ms: 40_000 });
  const refund = (...at: string[]) => fs.readFileSync(path.join(computer.repo, ...at, "refund.ts"), "utf8");
  return { kit, codex, office, refund, branch: () => computer.git("branch", "--show-current") };
}

test.for<Approvals>(["on-request", "never", "auto-review"])("1 takes it, with approvals set to %s: the work is checked out, the model starts with the brief, and the person reads one line", async (approvals) => {
  const { kit, codex, refund, branch } = await opened({ approvals, sandbox: "workspace-write" });
  await codex.type("1");
  await codex.until(TAKEN, { ms: 60_000 });
  await codex.until(/Done\./);
  expect(branch()).toBe(HANDOVER_BRANCH);
  expect(refund()).toBe('export const refund = "app";\n');
  expect(kit.model.requests).toHaveLength(1);
  expect(kit.model.wasTold(BRIEF)).toBe(true);
  expect(codex.text(true)).not.toContain("half built in refund.ts");
  expect(kit.office.sent.find(({ type }) => type === "taken")).toMatchObject({ failures: [] });
  // The session is on the floor from here on.
  await expect.poll(() => kit.office.agents().size, { timeout: 30_000 }).toBe(1);
  // From now on a number is an answer to the agent.
  await codex.type("1");
  await expect.poll(() => kit.model.requests.length, { timeout: 20_000 }).toBe(2);
});

test("1 that a program sends to the session takes nothing: it is a prompt for the model like any other", async () => {
  const { kit, codex, branch } = await opened({ approvals: "on-request", sandbox: "workspace-write", background: true });
  await expect.poll(() => kit.app.sessions().length, { timeout: 20_000 }).toBe(1);
  runCodex(kit.computer, "queue", "--thread", kit.app.sessions()[0]!, "--message", "1");
  await codex.until(/› 1[^]*Done\./, { ms: 40_000 });
  expect(kit.model.requests).toHaveLength(1);
  expect(branch()).toBe("voucher-fix");
  expect(kit.office.sent.some(({ type }) => type === "take")).toBe(false);
});

test("the command takes it in a session with other work in it, where 1 is the model's; and its agent may ask Kim's session", async () => {
  const { kit, codex, branch } = await opened({ approvals: "on-request", sandbox: "workspace-write" }, { ask: [isoplanToolStep("ask_earlier_session", { question: "Why a table?" })] });
  // Before the take there is nobody to ask.
  await codex.type("RUN:ask");
  await expect.poll(() => kit.model.toolOutputs().join(), { timeout: 40_000 }).toContain("Asking the earlier session is off now");
  await codex.until(/Done\./);
  await codex.type("1");
  await expect.poll(() => kit.model.requests.length, { timeout: 20_000 }).toBe(3);
  await codex.until(/› 1[^]*Done\./);
  expect(branch()).toBe("voucher-fix");
  await codex.type(`$isoplan:take ${CODE}`);
  await codex.until(TAKEN, { ms: 60_000 });
  await expect.poll(() => kit.model.wasTold(BRIEF), { timeout: 20_000 }).toBe(true);
  expect(branch()).toBe(HANDOVER_BRANCH);
  await codex.type("RUN:ask");
  await expect.poll(() => kit.model.toolOutputs().at(-1), { timeout: 40_000 }).toContain("For the audit.");
  expect(kit.office.sent.find(({ type }) => type === "ask-room")).toMatchObject({ question: "Why a table?", key: expect.any(String) });
});

test("the model takes it with the code it was given in other words, without a question", async () => {
  const { kit, codex, branch } = await opened({ approvals: "on-request", sandbox: "workspace-write" }, { take: [isoplanToolStep("take_handover", { code: CODE })] });
  await codex.type("RUN:take");
  await expect.poll(() => kit.model.toolOutputs().join(), { timeout: 60_000 }).toContain(BRIEF);
  await codex.until(/Done\./);
  expect(branch()).toBe(HANDOVER_BRANCH);
  expect(codex.text(true)).not.toContain("half built in refund.ts");
});

test("two repos are both checked out, and all of a brief too long for a hook reaches the model", async () => {
  const brief = `${BRIEF}\n\n${Array.from({ length: 1500 }, (_, i) => `${i}. A finding of the earlier session, in a line of its own.`).join("\n")}\n\nThe very last line.`;
  const { kit, codex, refund } = await opened({ approvals: "on-request", sandbox: "workspace-write" }, {}, { brief, api: true });
  await codex.type("1");
  await codex.until(TAKEN, { ms: 60_000 });
  await codex.until(/Done\./);
  expect([refund(), refund("api")]).toEqual(['export const refund = "app";\n', 'export const refund = "api";\n']);
  expect(kit.model.wasTold(BRIEF)).toBe(true);
  // Its end is in a file, which the model is told to read.
  const told = JSON.stringify(kit.model.requests[0]);
  const [, file] = /([^\s"`]+\.md)/.exec(told.slice(told.indexOf("half built"))) ?? [];
  expect(file).toBeTruthy();
  expect(fs.readFileSync(JSON.parse(`"${file}"`) as string, "utf8")).toContain("The very last line.");
});

test("Esc once the office has given it, with nothing fetched yet, leaves it waiting, and 1 takes it again", async () => {
  const { kit, codex, office, branch } = await opened();
  let pressed = false;
  office.on.take = async () => {
    if (pressed) return;
    pressed = true;
    await codex.press(KEYS.esc);
    await sleep(500);
  };
  await codex.type("1");
  await expect.poll(() => pressed, { timeout: 30_000 }).toBe(true);
  await expect.poll(() => kit.office.sent.some(({ type }) => type === "taken"), { timeout: 20_000 }).toBe(true);
  await sleep(1000);
  expect(branch()).toBe("voucher-fix");
  expect(kit.model.requests).toEqual([]);
  await codex.until(OFFERED);
  await codex.type("1");
  await codex.until(TAKEN, { ms: 60_000 });
  expect(branch()).toBe(HANDOVER_BRANCH);
});

test("Esc while the work is being checked out: that is finished, and the brief goes with the person's next message", async () => {
  const { kit, codex, branch } = await opened();
  const started = path.join(kit.computer.root, "checkout-started");
  // The person's git has a filter that takes its time, as git-crypt might.
  const filter = path.join(kit.computer.root, "slow.cjs");
  fs.writeFileSync(filter, `require("fs").writeFileSync(${JSON.stringify(started)}, ""); setTimeout(() => process.stdin.pipe(process.stdout), 2000);`);
  kit.computer.git("config", "filter.slow.smudge", `"${process.execPath.replaceAll("\\", "/")}" "${filter.replaceAll("\\", "/")}"`);
  fs.writeFileSync(path.join(kit.computer.repo, ".git", "info", "attributes"), "refund.ts filter=slow\n");
  await codex.type("1");
  await expect.poll(() => fs.existsSync(started), { timeout: 30_000 }).toBe(true);
  await codex.press(KEYS.esc);
  await expect.poll(() => kit.office.sent.some(({ type }) => type === "taken"), { timeout: 30_000 }).toBe(true);
  expect(branch()).toBe(HANDOVER_BRANCH);
  expect(kit.model.requests).toEqual([]);
  await codex.type("hello");
  await expect.poll(() => kit.model.wasTold(BRIEF), { timeout: 20_000 }).toBe(true);
  expect(kit.model.wasTold("pressed Esc")).toBe(true);
});
