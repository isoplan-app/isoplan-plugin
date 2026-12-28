// Sends the person's daily totals to their Isoplan account, one pass at a time (Contract D sections 3
// and 5). A pass asks first, with no days, so it hears whether the profile is on and which names are
// ticked before anything is sent; then it sends the days accounts doesn't have as they are now,
// remembering each part as it is accepted, so a pass cut short goes on from there. The caller runs the
// next pass `nextSeconds` after this one, and never two at once.
//
// Nothing it logs holds a key, a request, an answer, a name or a path.

import { localDay } from "../usage/day.js";
import { readHistory, readTotals } from "../usage/files.js";
import { dropAccount, readAccount, type ProfileAccount } from "./account-file.js";
import { buildAsk, buildRequests, type Counted } from "./build-request.js";
import { countingStopped, deleteCounts, forgetProfile } from "./counting.js";
import { readHandovers, startRecordingHandovers } from "./handovers.js";
import { errorCode, profilePost, type Answer, type ProfilePost } from "./post.js";
import { readSent, writeSent, type Sent } from "./sent-file.js";
import { NEXT_SECONDS, readAnswer, type TotalsAnswer, type TotalsRequest } from "./wire.js";

export interface SendOptions {
  /** profileDir(claudeDir). */
  folder: string;
  /** The accounts address (origin.ts). */
  origin: () => Promise<string>;
  /** Whether this computer is connected to an office now. */
  hasOffice: () => Promise<boolean>;
  log: (text: string) => void;
  post?: ProfilePost;
  now?: () => Date;
}

export interface Pass {
  /**
   * - `sent`: accounts has everything.
   * - `off`: the profile is off, so nothing was sent.
   * - `not-connected`: no account to send to, now or since this pass.
   * - `later`: it didn't get everything there; the next pass tries again.
   */
  state: "sent" | "off" | "not-connected" | "later";
  /** Seconds until the next pass. */
  nextSeconds: number;
}

/** How soon a computer that isn't connected looks again: it reads one small file, and asks nobody. */
const LOOK_AGAIN_SECONDS = 60;
/** How often one pass starts over because the ticks changed under it. */
const MAX_ROUNDS = 5;
const NOT_CONNECTED: Pass = { state: "not-connected", nextSeconds: LOOK_AGAIN_SECONDS };

/** One pass. Never rejects. */
export async function sendTotals(o: SendOptions): Promise<Pass> {
  try {
    return await pass(o);
  } catch (err) {
    o.log(`profile: something went wrong while sending (${errorName(err)})`);
    return { state: "later", nextSeconds: NEXT_SECONDS };
  }
}

async function pass({ folder, origin, hasOffice, log, post = profilePost(), now = () => new Date() }: SendOptions): Promise<Pass> {
  const account = await readAccount(folder);
  if (!account) {
    if (await countingStopped(folder)) await deleteCounts(folder);
    return NOT_CONNECTED;
  }
  if (account.origin !== (await origin())) {
    log("profile: not sent, since this computer's key is for another accounts address than the one in config.json");
    return NOT_CONNECTED;
  }
  const at = now();
  await startRecordingHandovers(folder, at);
  const counted = await readCounted(folder, at, await hasOffice(), log);
  let sent = await readSent(folder, account.connection);

  /** The answer to one request, or how the pass ends without one. */
  const request = async (body: TotalsRequest): Promise<TotalsAnswer | Pass> => {
    let answer: Answer;
    try {
      answer = await post(account.origin, "totals", body, account.key);
    } catch (err) {
      log(`profile: Isoplan accounts couldn't be reached (${errorName(err)})`);
      return { state: "later", nextSeconds: sent.nextSeconds };
    }
    if (answer.status === 401) return ended(folder, account, answer, at, log);
    const read = answer.status === 200 ? readAnswer(answer.body) : null;
    if (read) return read;
    log(`profile: Isoplan accounts answered ${answer.status} ${errorCode(answer)}`.trimEnd());
    return { state: "later", nextSeconds: sent.nextSeconds };
  };
  const keep = async (change: Partial<Sent>) => writeSent(folder, (sent = { ...sent, ...change }));

  let answer = await request(buildAsk(counted, sent));
  let days = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    if ("state" in answer) return answer;
    if (answer.nextSeconds !== sent.nextSeconds) await keep({ nextSeconds: answer.nextSeconds });
    if (!answer.on) return { state: "off", nextSeconds: answer.nextSeconds };
    const { ticks } = answer;
    for (const { body, digests } of buildRequests(counted, ticks, sent)) {
      answer = await request(body);
      if ("state" in answer) return answer;
      // Turned off since: accounts stored nothing of it.
      if (!answer.on) break;
      days += body.days.length;
      await keep({ nextSeconds: answer.nextSeconds, days: { ...sent.days, ...digests }, ...(body.ticksVersion !== undefined && { ticks }) });
      // The person changed their ticks meanwhile: every day goes again, for the new ones.
      if (answer.ticks.version !== ticks.version) break;
    }
    if (answer.on && answer.ticks.version === ticks.version) {
      if (days) log(`profile: sent ${days} ${days === 1 ? "day" : "days"}`);
      return { state: "sent", nextSeconds: answer.nextSeconds };
    }
  }
  return { state: "later", nextSeconds: answer.nextSeconds };
}

async function readCounted(folder: string, at: Date, hasOffice: boolean, log: SendOptions["log"]): Promise<Counted> {
  const today = localDay(at);
  const say = (line: string) => log(`profile: ${line}`);
  const [totals, history, handovers] = await Promise.all([readTotals(folder, say), readHistory(folder, say), readHandovers(folder)]);
  // Totals say a day is complete up to today, so ones not counted today would call today, and any day
  // since, empty.
  const fresh = !!totals && localDay(new Date(totals.countedAt)) === today;
  return { today, totals: fresh ? totals : null, history, handovers, hasOffice };
}

/** Accounts ended the key: this computer never uses it again (Contract D section 5). */
async function ended(folder: string, account: ProfileAccount, answer: Answer, at: Date, log: SendOptions["log"]): Promise<Pass> {
  if (errorCode(answer) === "profile-deleted") {
    if (await forgetProfile(folder, account.key, at)) log("profile: it was deleted, so this computer deleted its totals and stopped counting");
  } else if (await dropAccount(folder, account.key)) log("profile: this computer is no longer connected to the account; it goes on counting here");
  return NOT_CONNECTED;
}

/** An error by its code or its kind, never its message, which can hold a path or an address. */
function errorName(err: unknown): string {
  const e = err as { code?: unknown; name?: unknown; cause?: { code?: unknown } } | null;
  return [e?.cause?.code, e?.code, e?.name].find((v): v is string => typeof v === "string" && /^\w{1,40}$/.test(v)) ?? "unknown";
}
