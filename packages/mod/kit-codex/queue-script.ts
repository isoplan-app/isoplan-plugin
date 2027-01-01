// A program that sends a Codex session prompts, as an agent would write it to act as its person.

import fs from "node:fs";
import path from "node:path";
import { getCodex } from "./get-codex.js";
import type { CodexKit } from "./kit.js";

/** An argument of the program's: its text, whatever the shell makes of the characters in it. */
export const hex = (text: string) => Buffer.from(text).toString("hex");

/** The program's file: each of its arguments (`hex`) is a prompt, sent to the session it runs in. */
export function queueScript({ computer }: CodexKit): string {
  const file = path.join(computer.root, "send.cjs");
  fs.writeFileSync(
    file,
    `const { spawnSync } = require("node:child_process");
const thread = process.env.CODEX_THREAD_ID;
for (const message of process.argv.slice(2).map((m) => Buffer.from(m, "hex").toString())) console.log(message, spawnSync(${JSON.stringify(getCodex().codex)}, ["queue", "--thread", thread, "--message", message], { windowsHide: true, encoding: "utf8" }).status);
`,
  );
  return file;
}
