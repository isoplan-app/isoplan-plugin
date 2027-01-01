// The room a take code takes into, asked of each office that may know the code before anything is
// taken (offices.ts findRoom): the code stays unused by it, so a take refused here still waits.

import { HandoffRepoSchema } from "@isoplan/protocol";
import { approvedPath, cachedRepos } from "../data-layer/approved.js";
import type { Office } from "../data-layer/config.js";
import { listReadAgain } from "../data-layer/list-read-again.js";
import { PairingRefused } from "./connection.js";
import { configOf, type HandoverCall } from "./handover-call.js";
import { pairingWith, postAs, refusedText } from "./office-exchange.js";
import { notTaken, officesNamed } from "./offices-here.js";
import { findRoom } from "./offices.js";
import { stop } from "./stop.js";

/** The repos a handover checks out, by their paths in the session's folder. */
export type RoomRepos = { path: string; remote: string }[];

/**
 * The project of the room `code` takes into (POST <server>/handoff-room), which the take says hello
 * from: whatever folder the session is in, its own id isn't sent, and the session joins that room
 * (#91); and the repos the handover checks out, when the office says (isoplan-app#466); or what the
 * office said when it doesn't know the code.
 */
async function roomOf(call: HandoverCall, office: Office, code: string): Promise<{ project: string; repos?: RoomRepos } | { unknown: string }> {
  const without = await notTaken(call, office);
  if (without) return { unknown: without };
  const { server } = office;
  let token: string | undefined;
  try {
    token = await (await pairingWith(call, server)).token(false);
  } catch (err) {
    return { unknown: err instanceof PairingRefused ? err.message : String(err) };
  }
  const answer = await postAs(server, "/handoff-room", token, { code, account: (await call.account()).id });
  if (!answer) return { unknown: `The office server at ${server} couldn't be reached.` };
  if (answer.status === 401) return { unknown: call.words.handoverNotPaired };
  if (answer.status !== 200 || typeof answer.body.project !== "string") return { unknown: refusedText(answer) };
  const repos = HandoffRepoSchema.pick({ path: true, remote: true }).array().safeParse(answer.body.repos);
  return { project: answer.body.project, ...(repos.success && { repos: repos.data }) };
}

/** The office and room `code` takes into, of the offices config.json names or the one picked; stops when none knows it, or the one that does doesn't take its repo here. */
export async function roomOfCode(call: HandoverCall, code: string, { offices, picked }: Awaited<ReturnType<typeof officesNamed>>): Promise<{ office: Office; project: string; repos: RoomRepos | undefined }> {
  const config = await configOf(call);
  // The repos each office said the code's handover checks out.
  const looked = new Map<Office, RoomRepos | undefined>();
  const io = {
    ask: async (o: Office, c: string) => {
      const answer = await roomOf(call, o, c);
      if ("project" in answer) looked.set(o, answer.repos);
      return answer;
    },
    takes: async (o: Office, project: string) => !!(await cachedRepos(approvedPath(call.claudeDir, o.server), o.server, config.approvedMaxAgeMinutes * 60000))?.has(project.toLowerCase()),
    label: (o: Office) => o.label,
  };
  const room = await findRoom(offices, picked, code, io, listReadAgain(call.source));
  return "refused" in room ? stop(room.refused) : { ...room, repos: looked.get(room.office) };
}
