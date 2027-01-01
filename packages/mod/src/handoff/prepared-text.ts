// What a prepare answers its agent: the handoff's id, what would go and what stays behind, and how
// to write the brief. The script also names the files to write it to; a tool asks for it as text.

import path from "node:path";
import { handoffBranch, repoBranch } from "./git.js";
import type { HowItIsCalled } from "./how-it-is-called.js";
import type { PreparedHandover } from "./prepare-handover.js";

/** Its branch and repos, and what is left out. */
function whatGoesLines({ id, prepared, elsewhere }: PreparedHandover): string[] {
  const subs = prepared.repos.filter((r) => r.path !== ".");
  const repos = subs.length ? [`Repos, by path in this folder: ${prepared.repos.map((r) => `${r.path} (${repoBranch(id, r)}${r.from ? `, from ${r.from}` : ""})`).join(", ")}`] : [];
  const left = prepared.left.length ? [`Left out: ${prepared.left.map((l) => `${l.path} (${l.why})`).join("; ")}`] : [];
  // Named to you alone: not in the brief, the note or anything else that leaves this machine.
  if (prepared.notInOffice.length) left.push(`Left out, not in the office (named here only, never sent): ${prepared.notInOffice.join(", ")}`);
  return [`Branch: ${handoffBranch(id)}, ${prepared.from ? `made from ${prepared.from} in` : "made in"} ${prepared.toplevel}${elsewhere ? ", where this session last edited a file" : ""}`, ...repos, ...left];
}

const officeLine = ({ office, several }: PreparedHandover, called: HowItIsCalled) => (several ? [`Office: ${office.label} (${called.passOffice(office.label)})`] : []);

/** For the script: with the brief's file, and a spin-off's task file. */
export function preparedForFiles(p: PreparedHandover, spinOff: boolean, called: HowItIsCalled): string {
  const task = spinOff ? [`Task file: ${path.join(p.folder, "task.md")} (write the new task there first, as it was given)`] : [];
  return [`Handoff id: ${p.id}`, `Brief file: ${path.join(p.folder, "brief.md")}`, ...task, ...officeLine(p, called), ...whatGoesLines(p), "", p.request].join("\n");
}

/** For a tool: `handing`, prompts/hand-over-tool.md, says how what is written goes to the hand-over. */
export const preparedForText = (p: PreparedHandover, called: HowItIsCalled, handing: string): string => [`Handoff id: ${p.id}`, ...officeLine(p, called), ...whatGoesLines(p), "", p.request, "", handing].join("\n");
