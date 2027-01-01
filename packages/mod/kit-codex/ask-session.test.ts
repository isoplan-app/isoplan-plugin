// The office asks an open Codex session about its work: a real Codex answers from a copy of it, with
// nothing of the person's started for it, and the session is left as it was.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PROTOCOL_VERSION as v } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { tempRoot } from "../src/data-layer/fixture.js";
import { codexKit, editStep, isoplanToolStep, shellStep, type CodexKit } from "./kit.js";
import { tellWhereCodexIs } from "./where-codex-is.js";

const EDIT = editStep("*** Update File: cart.ts\n@@\n-export const total = 1;\n+export const total = 2;");

/** Every file of Codex's sessions, by what is in it. */
function sessionFiles({ computer }: CodexKit): Record<string, string> {
  const folder = path.join(computer.codexHome, "sessions");
  const files = fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  return Object.fromEntries(files.map(({ parentPath, name }) => [name, crypto.createHash("sha256").update(fs.readFileSync(path.join(parentPath, name))).digest("hex")]));
}

test.each([
  ["a window of its own", false],
  ["Codex's background server", true],
])("a question about a session in %s is answered from a copy that can change nothing, by its own model, with the person's servers, hooks and notifier left alone", async (_where, background) => {
  // Programs of the person's, each of which writes down that it was started: two MCP servers, one of a name with a dot, and their notifier.
  const folder = tempRoot();
  const started = path.join(folder, "started.txt");
  const script = path.join(folder, "theirs.cjs");
  fs.writeFileSync(started, "");
  fs.writeFileSync(script, `require("fs").appendFileSync(${JSON.stringify(started)}, process.argv[2] + "\\n"); if (process.argv[2] !== "notifier") process.stdin.resume();`);
  const run = (name: string) => JSON.stringify([script, name]);
  const node = JSON.stringify(process.execPath);
  const kit = await codexKit(
    {
      background,
      top: `notify = [${node}, ${JSON.stringify(script)}, "notifier"]`,
      tables: `\n[mcp_servers.theirs]\ncommand = ${node}\nargs = ${run("theirs")}\n\n[mcp_servers."their.other"]\ncommand = ${node}\nargs = ${run("their.other")}\n`,
    },
    { work: [EDIT], answer: [shellStep("echo on > made.txt"), EDIT, isoplanToolStep("check_conflict", { file: "cart.ts" }), { say: "The total is 2 now." }] },
  );
  await tellWhereCodexIs(kit.computer);
  // Another model than the one of the person's settings.
  const codex = await kit.open({ args: ["-m", "gpt-6-luna"] });
  await codex.type("RUN:work");
  await codex.until(/Done\./, { ms: 40_000 });
  await expect.poll(() => [...kit.office.agents().values()].map(({ status }) => status), { timeout: 20_000 }).toEqual(["idle"]);
  await expect.poll(() => fs.readFileSync(started, "utf8")).toMatch(/notifier/);
  await codex.until(/Isoplan\s+Acme ✓/);

  const theirs = fs.readFileSync(started, "utf8");
  expect(theirs).toMatch(/theirs[^]*their\.other|their\.other[^]*theirs/);
  const [before, asked, screen] = [sessionFiles(kit), kit.model.requests.length, codex.text()];
  const [{ session }] = [...kit.office.agents().values()] as [{ session: string }];
  kit.office.sayToApp({ type: "request", v, id: "q1", kind: "answer-question", room: session, session, from: { id: "acc-2", name: "Kim" }, question: "RUN:answer What is the total?" });
  const reply = () => kit.office.sent.find((message) => message.id === "q1");
  await expect.poll(reply, { timeout: 40_000 }).toMatchObject({ type: "reply", kind: "answer-question", answer: "The total is 2 now." });

  const forks = kit.model.requests.slice(asked);
  // What it tried was refused, each time, and changed nothing.
  expect(forks).toHaveLength(4);
  expect(kit.computer.git("status", "--short")).toBe("M cart.ts");
  expect(fs.readFileSync(path.join(kit.computer.repo, "cart.ts"), "utf8")).toBe("export const total = 2;\n");
  for (const fork of forks) expect(fork.model).toBe("gpt-6-luna");
  // All of the session's work is in front of it, then who asks and what.
  expect(JSON.stringify(forks[0]!.input)).toMatch(/RUN:work[^]*total = 2[^]*This message is from Isoplan[^]*A question from Kim/);
  expect(fs.readFileSync(started, "utf8")).toBe(theirs);
  expect(sessionFiles(kit)).toEqual(before);
  expect(codex.text()).toBe(screen);
  // Asked again, it has heard nothing of the first question.
  kit.office.sayToApp({ type: "request", v, id: "q2", kind: "answer-question", room: session, session, from: { id: "acc-2", name: "Kim" }, question: "And before?" });
  await expect.poll(() => kit.office.sent.some((message) => message.id === "q2"), { timeout: 40_000 }).toBe(true);
  expect(JSON.stringify(kit.model.requests.at(-1)!.input)).not.toContain("What is the total?");
});
