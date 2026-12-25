// The result of the check of a Mac: what it says of each run, and that it doesn't say who ran it.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { hasSameProtocol, linkProtocol } from "./link-protocol.mjs";
import { inOneLine, resultText } from "./result.mjs";
import { notRun, testsRun } from "./tests-run.mjs";
import { withoutNames } from "./without-names.mjs";

function folder(): string {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), "isoplan-mac-"));
  onTestFinished(() => fs.rmSync(made, { recursive: true, force: true }));
  return made;
}

function run(root: string, what: string, results: object[], ok: boolean, output = "") {
  const [report, log] = [path.join(root, "report.json"), path.join(root, "log")];
  fs.writeFileSync(report, JSON.stringify({ testResults: results }));
  fs.writeFileSync(log, output);
  return testsRun(what, report, { ok, log, seconds: 125, tookTooLong: false });
}
const passed = { status: "passed", fullName: "it opens", failureMessages: [] };

test("a failure is in the first line, and its text further down, with nothing that names the person", () => {
  const failed = { status: "failed", fullName: "it sends", failureMessages: ["\x1b[31mError\x1b[0m: no such file /private/tmp/isop.a1B2c3/k/x, asked by Sam-Okafor's-Mac.local for /Users/samo/notes\n    at a (/private/tmp/isop.a1B2c3/plugin/node_modules/v/i.js:1:1)\n    at b (/private/tmp/isop.a1B2c3/plugin/kit.ts:2:2)"] };
  const runs = [run(folder(), "A real Codex", [{ name: "/x/menus.test.ts", assertionResults: [passed, failed, { status: "pending", fullName: "it waits" }] }], false), notRun("Both together", "Claude Code isn't installed.")];
  const words = "home\t/Users/samo\nuser\tsamo\nuser\tSam Okafor\nuser\tsam@okafor.example\ncomputer\tSam-Okafor's-Mac.local\ncomputer\t\n";
  const text = resultText({ facts: ["macOS 26"], runs, notes: ["By sam okafor (SAMO, sam@okafor.example), the same."], hide: withoutNames(words, "/private/tmp/isop.a1B2c3") });
  expect(text).toBe(`Isoplan in Codex on a Mac: 1 of 2 checks failed; not run: Both together

macOS 26

A real Codex: 1 passed, 1 failed, 1 left out, in 2 min  <-- look here
  FAILED menus.test.ts: it sends
    Error: no such file <the check>/k/x, asked by <this Mac> for ~/notes
        at b (<the check>/plugin/kit.ts:2:2)

Both together: not run. Claude Code isn't installed.

By <person> (<person>, <person>), the same.
`);
});

test("a file that can't be loaded, and an error outside the tests, count as failures", () => {
  const unloaded = run(folder(), "One", [{ name: "/x/a.test.ts", message: "Cannot find module", assertionResults: [] }], false);
  expect(unloaded.failed).toEqual([{ name: "a.test.ts", text: "Cannot find module" }]);
  const outside = run(folder(), "Two", [{ name: "/x/b.test.ts", assertionResults: [passed] }], false, "Unhandled Rejection");
  expect(outside.broke).toContain("Unhandled Rejection");
  expect(inOneLine([outside])).toBe("the 1 checks that ran passed; not finished: Two");
  expect(inOneLine([run(folder(), "Three", [{ name: "/x/c.test.ts", assertionResults: [passed, passed] }], true)])).toBe("all 2 checks passed");
});

test("the app is given the plugin's protocol while npm has another", () => {
  const root = folder();
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  write("protocol/dist/index.js", "export const a = 1;");
  write("app/packages/server/node_modules/@isoplan/protocol/dist/index.js", "export const a = 1;");
  expect(hasSameProtocol(path.join(root, "app"), path.join(root, "protocol"))).toBe(true);
  write("protocol/dist/session-id.js", "export const b = 1;");
  expect(hasSameProtocol(path.join(root, "app"), path.join(root, "protocol"))).toBe(false);
  // As the app's repo has it.
  write("app/pnpm-workspace.yaml", 'packages:\n  - packages/*\n# uncomment the override, and run pnpm install.\n# overrides:\n#   "@isoplan/protocol": "link:../isoplan-plugin/packages/protocol"\n');
  linkProtocol(path.join(root, "app"), "/tmp/p/packages/protocol");
  expect(fs.readFileSync(path.join(root, "app/pnpm-workspace.yaml"), "utf8")).toBe('packages:\n  - packages/*\n# uncomment the override, and run pnpm install.\noverrides:\n  "@isoplan/protocol": "link:/tmp/p/packages/protocol"\n');
});
