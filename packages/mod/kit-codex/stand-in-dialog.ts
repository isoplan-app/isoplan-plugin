// The program that connects a computer, as the plugin has it, but for the window it asks the person in: a
// test never opens one. It writes what it would have shown to a file, and answers for them.

import fs from "node:fs";
import path from "node:path";
import { build } from "rolldown";
import type { Computer } from "./made-up-computer.js";

const mod = path.dirname(import.meta.dirname);
const shownIn = ({ claudeDir }: Pick<Computer, "claudeDir">) => path.join(claudeDir, "windows-shown.jsonl");

/** Writes it to `file`; `answer` is whether the person presses Connect. */
export async function buildConnect(file: string, computer: Computer, answer: boolean): Promise<void> {
  const dialog = `import fs from "node:fs";
const show = (title, text) => fs.appendFileSync(${JSON.stringify(shownIn(computer))}, JSON.stringify({ title, text }) + "\\n");
export const ask = async (_, title, text) => (show(title, text), ${answer});
export const tell = async (_, title, text) => show(title, text);
// What registers things with the operating system goes through it too, and a test's never may.
export const exec = async (file) => { throw new Error(file + " was to be run in a test"); };`;
  await build({
    cwd: mod,
    platform: "node",
    logLevel: "silent",
    tsconfig: path.join(mod, "tsconfig.json"),
    input: path.join(mod, "src/connect/main.ts"),
    plugins: [{ name: "stand-in-dialog", load: (id) => (/[\\/]connect[\\/]dialog\.ts$/.test(id) ? { code: dialog, moduleType: "js" } : null) }],
    output: { file, format: "esm", codeSplitting: false },
  });
  if (!fs.readFileSync(file, "utf8").includes("windows-shown.jsonl")) throw new Error("the stand-in for the window isn't in the program that connects");
}

/** Every window that would have been shown so far. */
export const windowsShown = (computer: Computer): { title: string; text: string }[] =>
  fs.existsSync(shownIn(computer))
    ? fs
        .readFileSync(shownIn(computer), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { title: string; text: string })
    : [];
