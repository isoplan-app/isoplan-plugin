// The handoff commands' script, which the plugin's /isoplan:handover and /isoplan:take run inside
// the session (commands/):
//
//   node dist/handoff.js prepare --to <name> [--spin-off] [--office <label>]     a new handoff id, where to write the brief (and the task) and what to write
//   node dist/handoff.js hand-over --id <id> --to <name> --brief <file> [--task <file>] [--office <label>] [--push-anyway [<repo>=]<commit>]...   commits, pushes and hands the room over
//   node dist/handoff.js take <code> [--office <label>]                          checks out the handoff here, or beside here when another session works here, and prints its brief
//   node dist/handoff.js approve-repo [--office <label>] [--repo <name>] [--add-to <office>]   adds the repo to the office, for an admin
//
// This file reads the arguments and prints; what each command does is in a file of its own
// (prepare-handover.ts, hand-over.ts, take-here.ts, approve-repo.ts), which another coding agent's
// tools run too, for the session a HandoverCall names. Here that is the session the script runs in
// (claude-code-call.ts).
//
// With several office servers in config.json (#105), a hand-over goes to the one office whose list
// takes the session's repo; when more than one does, prepare and hand-over name them and stop until
// `--office` picks one (its label, its address or its host). A take asks only the office `--office`
// names; without it, each office in config.json's order, and takes it from the first that knows the
// code (offices.ts); the session then asks the room in that office.
//
// What hand-over prints (handed-over-text.ts) always names the take code, when the office sends it,
// a handover to yourself included (isoplan-app#466), and ends with the handover's page on the office
// (isoplan-app#469), by its id alone, the same whoever it went to: it opens for its receiver alone,
// signed in, so it is safe in the session's transcript, as an invite link is not.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { approveRepo } from "./approve-repo.js";
import { claudeCodeCall } from "./claude-code-call.js";
import { handOver } from "./hand-over.js";
import type { HandoverCall } from "./handover-call.js";
import { prepareHandover } from "./prepare-handover.js";
import { preparedForFiles } from "./prepared-text.js";
import { stop, stoppedText } from "./stop.js";
import { takeHere } from "./take-here.js";
import { takenText } from "./taken-text.js";
import { writtenInFiles } from "./written-in-files.js";

const flag = (argv: string[], name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1]! : null;
};

async function prepareCommand(call: HandoverCall, argv: string[]): Promise<string> {
  const spinOff = argv.includes("--spin-off");
  return preparedForFiles(await prepareHandover(call, { to: flag(argv, "--to"), office: flag(argv, "--office"), spinOff }), spinOff, call.called);
}

async function handOverCommand(call: HandoverCall, argv: string[]): Promise<string> {
  const task = flag(argv, "--task");
  const written = writtenInFiles({ brief: flag(argv, "--brief"), task, taskWithoutFile: argv.includes("--task") && task === null });
  // Once for each held repo.
  const pushAnyway = argv.flatMap((arg, i) => (arg === "--push-anyway" ? [argv[i + 1] ?? ""] : []));
  return (await handOver(call, { id: flag(argv, "--id"), to: flag(argv, "--to"), office: flag(argv, "--office"), pushAnyway, written })).text;
}

const takeCommand = async (call: HandoverCall, argv: string[]): Promise<string> => takenText(call, await takeHere(call, { code: argv[0] ?? "", office: flag(argv.slice(1), "--office") }));

const approveRepoCommand = (call: HandoverCall, argv: string[]): Promise<string> => approveRepo(call, { office: flag(argv, "--office"), repo: flag(argv, "--repo"), addTo: flag(argv, "--add-to") });

const COMMANDS: Record<string, (call: HandoverCall, argv: string[]) => Promise<string>> = { prepare: prepareCommand, "hand-over": handOverCommand, take: takeCommand, "approve-repo": approveRepoCommand };

async function main([name, ...argv]: string[]): Promise<number> {
  try {
    const command = (name !== undefined && Object.hasOwn(COMMANDS, name) && COMMANDS[name]) || stop("usage: handoff.js prepare | hand-over | take | approve-repo");
    const call = await claudeCodeCall(path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
    process.stdout.write((await command(call, argv)) + "\n");
    return 0;
  } catch (err) {
    process.stdout.write(`${stoppedText(err)}\n`);
    return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
