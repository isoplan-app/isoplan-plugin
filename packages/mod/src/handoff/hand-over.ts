// The hand-over from inside a session, once its agent has written the brief. It adds the runner's
// note (the branch and the untracked files), scans the brief for secrets, asks
// the office whether it would take the hand-over, and only then commits the tracked changes to the
// handoff's own branch, pushes that branch alone, and hands the room over. The office says first
// whether the person is there and a seat is free, so nothing is pushed for a hand-over it refuses.
// A commit whose added lines match a secret isn't pushed: the agent is told the file and the commit,
// and only push-anyway with that commit, on the person's say, pushes it, exactly as it was. With
// several repos in the session's folder (#56) the file is named by its path there, and the commit is
// given as `<repo>=<commit>` for a repo under the folder, one per held repo.
//
// A spin-off's task (#91) goes on the check and in the handoff, once it has cleared the secret scan
// with the brief. Nothing here stops or pauses the session handing over, a spin-off or not.

import { PROTOCOL_VERSION, type HandedOverMessage, type HandoffRepo, type HandOverReadyMessage } from "@isoplan/protocol";
import { cachedRemoteNames } from "../data-layer/remote-names.js";
import { floorUrl } from "../lead/text.js";
import { usageRecords } from "../profile/records.js";
import { scan } from "../runner/scan.js";
import { handoffId, receiverName, TAKE_CODE, toSelf } from "./accepted-input.js";
import { gitFailed, handoffBranch, handoffNote, HandoffGitError, pushHandoff } from "./git.js";
import { handedOverText } from "./handed-over-text.js";
import { configOf, patternsOf, settingsOf, type HandoverCall } from "./handover-call.js";
import { starting } from "./how-it-is-called.js";
import { ANSWER_MS, exchange, said } from "./office-exchange.js";
import { officeHere } from "./offices-here.js";
import { keepInviteLink } from "./prepare-folder.js";
import { whatGoes } from "./prepare-handover.js";
import { pushAnywayOf } from "./push-anyway.js";
import { stop } from "./stop.js";
import type { WrittenHandover } from "./written-handover.js";

export interface HandOverAsked {
  /** The id prepare gave. */
  id: string | null | undefined;
  to: string | null | undefined;
  office: string | null;
  /** The held commits the person said to push all the same, `<commit>` or `<repo>=<commit>`. */
  pushAnyway: readonly string[];
  written: WrittenHandover;
}

export interface HandedOverHere {
  id: string;
  /** Who has it now; null for a new session of the person's own. */
  name: string | null;
  /** The take code it waits under, when the office said it. */
  code: string | null;
  /** Its page on the office, which opens for its receiver alone, signed in. */
  page: string;
  /** What the agent tells its person. */
  text: string;
}

export async function handOver(call: HandoverCall, asked: HandOverAsked): Promise<HandedOverHere> {
  const { called } = call;
  const id = handoffId(asked.id, called.missingId);
  const to = receiverName(asked.to);
  const pushAnyway = pushAnywayOf(asked.pushAnyway, called);
  const { title, summary, brief: written, at: briefAt } = await asked.written.brief(to);
  const spunOff = await asked.written.task(id);
  const task = spunOff?.task;
  const timeoutMs = (await settingsOf(call)).gitTimeoutSeconds * 1000;
  const { office, home } = await officeHere(call, asked.office);
  // Prepared once: the note names the repos the push then hands over.
  const { work, prepared } = await whatGoes(call, office.server);
  const { from, files, repos, left } = prepared;
  const unknown = Object.keys(pushAnyway).filter((repo) => !repos.some((r) => r.path === repo));
  if (unknown.length) stop(`${called.pushAnyway} names ${unknown.map((r) => (r === "." ? "this folder's own repo" : r)).join(", ")}, which this doesn't hand over (it hands over ${repos.map((r) => r.path).join(", ")}). Nothing was pushed.`);
  const branch = handoffBranch(id);
  const brief = `${written}\n\n${handoffNote({ branch, from, files, at: new Date(), repos, left })}`;
  const patterns = await patternsOf(call);
  const secretIn = (what: string, text: string, at: string) => {
    const matched = scan(text, patterns);
    if (matched) stop(`The ${what} wasn't sent: it matches the secret pattern "${matched}". Take that out of ${at} and ${called.handOverAgain}.`);
  };
  secretIn("brief", `${title}\n${summary}\n\n${brief}`, briefAt);
  if (spunOff) secretIn("task", spunOff.task, spunOff.at);

  // The server says whether it would take this hand-over before anything is pushed.
  const { link, answer: ready } = await exchange(call, office.server, { type: "hand-over-check", v: PROTOCOL_VERSION, to, handoff: id, ...(task ? { task } : {}) }, (m): m is HandOverReadyMessage => m.type === "hand-over-ready" && m.handoff === id, "Nothing was pushed. ", home);
  try {
    if (ready.type === "error") stop(`Nothing was pushed. ${said(ready)}`);
    const pushed = await pushHandoff(call.run, work, id, timeoutMs, { scan: async (text) => scan(text, patterns), pushAnyway, prepared, names: cachedRemoteNames(call.claudeDir) }).catch((err: unknown) =>
      stop(
        err instanceof HandoffGitError
          ? `The handoff wasn't sent: ${gitFailed(err)}.${err.pushed.length ? ` ${starting(called.handOverAgainWithId(id))} once that is fixed: it pushes the rest.` : ""}\n${err.detail}`
          : String(err),
      ),
    );
    if ("held" in pushed) {
      const unchecked = pushed.unchecked.length ? ` These files couldn't be checked (binary): ${pushed.unchecked.join(", ")}.` : "";
      const commits = Object.entries(pushed.commits).map(([repo, commit]) => (repo === "." ? commit : `${repo}=${commit}`));
      stop(`Nothing was pushed: the lines the push would send to ${pushed.held.join(", ")} match a secret pattern.${unchecked} Take the secrets out, or, if they aren't any, ${called.pushTheseAnyway(commits, Object.keys(pushAnyway).length > 0)}.`);
    }
    const { repos: sent } = pushed as { repos: HandoffRepo[] };
    link.send({ type: "hand-over", v: PROTOCOL_VERSION, to, handoff: { id, brief, title, summary, repos: sent, ...(task ? { task } : {}) } });
    const answer = await link.next((m): m is HandedOverMessage => m.type === "handed-over" && m.handoff === id, ANSWER_MS);
    const pushedBranches = sent.map((r) => (r.path === "." ? r.branch : `${r.branch} in ${r.path}`)).join(", ");
    if (answer.type === "error") return stop(`${said(answer)}\nPushed: ${pushedBranches}. ${starting(called.handOverAgain)} with the same id once that is fixed.`);
    await usageRecords(call.claudeDir, () => configOf(call)).handover("sent", id);
    await asked.written.sent(id);
    const inRepos = sent.some((r) => r.path !== ".") ? ` in ${sent.map((r) => (r.branch === branch ? r.path : `${r.path} (as ${r.branch})`)).join(", ")}` : "";
    // How they are told, or what to pass on to them, when the office says (isoplan-app#466). An invite
    // link to pass on goes in a file, never in what this prints, which the session's transcript keeps.
    const { notice, invite } = answer;
    const name = toSelf(to) ? null : answer.to.name || answer.to.id;
    const code = answer.code && TAKE_CODE.test(answer.code) ? answer.code : null;
    const page = `${floorUrl(office.server)}handover?${new URLSearchParams({ id })}`;
    const passOn = name !== null && invite ? `The link to join the office is in ${await keepInviteLink(id, invite)}: open that file and send it to ${name} yourself.` : undefined;
    const what = task ? "Spun off, with its new task," : "Handed over";
    const carryOn = task ? "This session carries on with its own work." : undefined;
    return { id, name, code, page, text: handedOverText({ what, name, on: `${branch}${inRepos}`, repo: home.name, page, code, notice, passOn, carryOn }, call.words) };
  } finally {
    await link.close();
  }
}
