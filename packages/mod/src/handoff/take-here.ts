// Taking a handover in a session's own folder, by its take code: the room is looked up first
// (room-of-code.ts), then everything that would stop the take is checked while the code is still
// unused, and only then is the office asked for the handoff, its branch checked out here, or beside
// here when another session works here (take.ts checkoutHere), and the office told how that went. The
// session then asks the room in that office. What the agent is told is taken-text.ts.

import { PROTOCOL_VERSION, type Handoff, type HandoffMessage } from "@isoplan/protocol";
import type { Office } from "../data-layer/config.js";
import { cachedRemoteNames } from "../data-layer/remote-names.js";
import { lockFreshMs } from "../data-layer/report-session.js";
import { usageRecords } from "../profile/records.js";
import { scan } from "../runner/scan.js";
import { TAKE_CODE } from "./accepted-input.js";
import { handoffBranch } from "./git.js";
import { configOf, patternsOf, settingsOf, type HandoverCall } from "./handover-call.js";
import { sharedTree } from "./in-use.js";
import { exchange, said } from "./office-exchange.js";
import { officesNamed } from "./offices-here.js";
import { roomOfCode } from "./room-of-code.js";
import { stop } from "./stop.js";
import { checkoutHere, handoffDir, notItsFolder, setupCommand, uncommittedFor, uncommittedHere } from "./take.js";
import { recordTakenOffice } from "./taken-office.js";

export interface TakeAsked {
  code: string;
  /** The office it comes from, by its label, address or host; without one each is asked. */
  office: string | null;
  /** Called last of all before the office is asked for the handoff, which uses the code up: throws to stop the take there. */
  beforeCodeIsUsed?: () => void;
}

export interface TakenHere {
  handoff: Handoff;
  office: Office;
  /** The folder the work is in now. */
  dir: string;
  /** The folder another session works in, when the take left it be and worked beside it; else null. */
  shared: string | null;
  /** The repos under the folder whose checkout failed, each with the end of git's output. */
  failures: { repo: string; output: string }[];
  /** The repo's own setup command, which nothing here runs; null when it has none. */
  setup: string | null;
}

export async function takeHere(call: HandoverCall, asked: TakeAsked): Promise<TakenHere> {
  const { run, folder: cwd, claudeDir } = call;
  const code = asked.code.trim();
  const named = await officesNamed(call, asked.office);
  if (!TAKE_CODE.test(code)) stop("That isn't a take code: it is the eight letters and digits in the handover's email, on its page, or on the floor, like ABCD-EFGH.");
  const timeoutMs = (await settingsOf(call)).gitTimeoutSeconds * 1000;
  const patterns = await patternsOf(call);
  const config = await configOf(call);
  const names = cachedRemoteNames(claudeDir);
  const { office, project, repos } = await roomOfCode(call, code, named);
  const name = project.split("/").pop() || project;
  // A session in the wrong folder stops here, before the office is told anything, so the handover
  // still waits under the same code (isoplan-app#466). An office that doesn't say which repos it
  // checks out can't be checked against.
  const elsewhere = repos ? await notItsFolder(run, cwd, repos, timeoutMs, { repo: name, code, names, words: call.words }) : null;
  if (elsewhere) stop(elsewhere);
  // Another session works in this folder's repo, such as the one that handed this over to you and
  // carries on: the take leaves that repo as it is and works in a worktree beside it (isoplan-app#526).
  const shared = await sharedTree(run, claudeDir, call.session ?? "", cwd, repos, lockFreshMs(config), timeoutMs);
  // Uncommitted changes in a repo it checks out stop it here, before the office marks the code used
  // and anything changes (isoplan-app#466); an office that doesn't say which, for the folder's own
  // repo. A worktree beside it changes nothing in this folder, so they don't count then.
  const uncommitted = shared !== null ? null : repos ? await uncommittedFor(run, cwd, repos, timeoutMs, names) : await uncommittedHere(run, cwd, timeoutMs);
  if (uncommitted) stop(uncommitted);
  asked.beforeCodeIsUsed?.();
  const { link, answer } = await exchange(call, office.server, { type: "take", v: PROTOCOL_VERSION, code }, (m): m is HandoffMessage => m.type === "handoff", "", { id: project, name });
  try {
    if (answer.type === "error") return stop(said(answer));
    const { handoff } = answer;
    const { failures, remote, dir } = await checkoutHere(run, cwd, handoff, handoffDir(claudeDir, handoff.id), timeoutMs, { names, beside: shared !== null });
    // Git's output leaves this machine only after the scan.
    const sent = failures.map((f) => (scan(f.output, patterns) ? { ...f, output: "The end of its output is withheld here: it matches a secret pattern." } : f));
    link.send({ type: "taken", v: PROTOCOL_VERSION, handoff: handoff.id, failures: sent });
    // Nothing changed in this folder: the office puts the handover back, waiting under a new code,
    // rather than giving it to a session that doesn't have the work.
    const own = failures.find((f) => !f.repo);
    if (own) stop(`The checkout of ${handoffBranch(handoff.id)} failed, so this folder and the repos in it are as they were, and the handover wasn't taken: it waits for you again, under a new take code. Fix this, then take it again:\n${own.output}`);
    // This session asks the room in the office it took the handoff from.
    await recordTakenOffice(claudeDir, call.session ?? "", office.server).catch(() => {});
    await usageRecords(claudeDir, () => configOf(call)).handover("taken", handoff.id);
    // No setup runs on this path; the agent is told when the repo has one, in case it matters here.
    const setup = remote ? await setupCommand(run, { dir, remote }, process.platform, timeoutMs) : null;
    return { handoff, office, dir, shared, failures: failures.map((f) => ({ repo: f.repo!, output: f.output })), setup };
  } finally {
    await link.close();
  }
}
