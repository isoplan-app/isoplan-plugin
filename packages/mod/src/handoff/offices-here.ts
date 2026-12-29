// The offices a handover command may use from this computer, by config.json and this computer's
// fresh copy of each office's list of repos: those config.json names, the one a hand-over goes to,
// and which repos it may take. Nothing here talks to an office.

import type { Project } from "@isoplan/protocol";
import { notConnectedSentence } from "../connect/not-connected.js";
import { approvedPath, cachedRepos } from "../data-layer/approved.js";
import { officeNamed, officesOf, type Office } from "../data-layer/config.js";
import { commandHome, machineHomeIo, takesFrom } from "../data-layer/home.js";
import { cachedRemoteNames } from "../data-layer/remote-names.js";
import { whyNotHandedOver } from "../multiplayer/handover-office.js";
import type { Takes } from "./git.js";
import { configOf, type HandoverCall } from "./handover-call.js";
import { handOverOffice } from "./offices.js";
import { stop } from "./stop.js";

/** The offices config.json names that may be used, and the one `name` picks (by label, address or host), if any; stops when it names none, or one that can't be used. */
export async function officesNamed(call: HandoverCall, name: string | null): Promise<{ offices: Office[]; picked: Office | null }> {
  const all = officesOf(await configOf(call));
  // The button on the office's page is named for the coding agent it connects.
  if (!all.length) stop(notConnectedSentence(call.words));
  const offices = all.filter((o) => !o.plainRefused);
  const picked = name === null ? null : (officeNamed(all, name) ?? stop(`"${name}" isn't one of the offices in config.json: ${all.map((o) => o.label).join(", ")}.`));
  if (picked?.plainRefused) stop(`${picked.server} is plain ws:// to another machine, so nothing is sent to it: use wss://, or set "allowPlainWs": true in config.json.`);
  if (!offices.length) stop(`${all.map((o) => o.server).join(", ")} ${all.length > 1 ? "are" : "is"} plain ws:// to another machine, so nothing is sent: use wss://, or set "allowPlainWs": true in config.json.`);
  return { offices, picked };
}

/**
 * The office a hand-over from the session's folder goes to, what the session reports as there, by
 * this computer's fresh copy of each office's list, and whether more than one office takes it; stops
 * when no office takes it, when more than one does and `name` doesn't say which, when the one it
 * would go to doesn't take this coding agent's sessions, or when the session's conversation may not go
 * there (multiplayer/handover-office.ts).
 */
export async function officeHere(call: HandoverCall, name: string | null): Promise<{ office: Office; home: Project; several: boolean }> {
  const config = await configOf(call);
  const { offices, picked } = await officesNamed(call, name);
  const taking: { office: Office; home: Project }[] = [];
  let refused = "";
  let unlisted = true;
  for (const office of offices) {
    const here = await commandHome(call.folder, machineHomeIo(config.workspaceRepos, cachedRemoteNames(call.claudeDir)), {
      file: approvedPath(call.claudeDir, office.server),
      server: office.server,
      maxAgeMs: config.approvedMaxAgeMinutes * 60000,
      source: call.source,
    });
    if ("home" in here) taking.push({ office, home: here.home });
    else {
      refused ||= here.refused;
      unlisted &&= here.unlisted === true;
    }
  }
  const chosen = handOverOffice(taking, picked, refused, (o) => o.label, call.called.withTheOffice);
  // No office takes the repo, by its fresh list (isoplan-app#466): an admin can add it from here in
  // one step. Not when a list is missing or stale, which adding the repo wouldn't fix.
  if ("refused" in chosen) return stop(!taking.length && unlisted ? `${chosen.refused} ${call.words.addRepoHint}` : chosen.refused);
  const without = await notTaken(call, chosen.office);
  if (without) stop(without);
  // Only Claude Code's sessions take part in a multiplayer session, so no colleague's words are in another agent's.
  const kept = call.source === "claude-code" ? await whyNotHandedOver(call.session ?? "", chosen.office, offices, call.claudeDir) : null;
  if (kept) stop(kept);
  return chosen;
}

/**
 * Why nothing of this session may go to `office` yet, or null when it may: the office doesn't take
 * this coding agent's sessions, or that isn't known now, which is never read as a yes (HandoverCall.officeTakes).
 */
export async function notTaken(call: Pick<HandoverCall, "officeTakes" | "isUnpaired" | "words">, office: Pick<Office, "server" | "label">): Promise<string | null> {
  const takes = await call.officeTakes(office.server);
  if (takes) return null;
  if (takes === null && call.isUnpaired?.(office.server)) return call.words.handoverNotPaired;
  return takes === false
    ? `The ${office.label} office needs updating before it takes ${call.words.name} sessions, so nothing is sent there. Ask whoever runs it to update it.`
    : `Isoplan isn't connected to the ${office.label} office right now, so nothing is sent there. Try again in a moment.`;
}

/** Which repos under the session's folder a handoff may take: the office's alone, by this computer's fresh copy of its list. */
export async function takesHere(call: HandoverCall, server: string): Promise<Takes> {
  const config = await configOf(call);
  return takesFrom(machineHomeIo(config.workspaceRepos, cachedRemoteNames(call.claudeDir)), await cachedRepos(approvedPath(call.claudeDir, server), server, config.approvedMaxAgeMinutes * 60000));
}
