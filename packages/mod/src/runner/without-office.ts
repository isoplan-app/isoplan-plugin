// The Isoplan app on a computer with no office it can use (isoplan-app#531): there is nothing to
// report or answer, but its person's sessions are still counted for their profile, and sent once
// they connect one (profile/profile-job.ts). It keeps the desktop app's menu told that it runs with
// no office, clears out what earlier versions left, and goes over to its full work as soon as
// config.json names an office.
//
// With a profile connected it lives as long as it would with an office (offices.ts): for good while
// it starts at login, else while a session is lit. With neither an office nor a profile, it stays only
// while a session is being used: it costs that person nothing the rest of the time, and their history
// is still counted, since the wake hook and each session start it again, and Claude Code, which
// deletes old transcripts as it starts, is never used without them.

import type { ProfileJob } from "../profile/profile-job.js";

const CHECK_MS = 5000;
/** Long enough for the job's first look, which starts a count, however soon a session ends. */
const STAY_MS = 2 * 60 * 1000;

export interface WithoutOffice {
  job: Pick<ProfileJob, "connected" | "idle">;
  /** Whether config.json names an office this computer can use now. */
  hasOffice: () => Promise<boolean>;
  startAtLogin: () => Promise<boolean>;
  /** Whether a session was written to within the time a floor would show it lit. */
  lit: () => Promise<boolean>;
  /** Whether a session was written to in the last few minutes (`idleMinutes`). */
  inUse: () => Promise<boolean>;
  /** Resolves when the supervisor has gone. */
  gone: Promise<void>;
  checkMs?: number;
  stayMs?: number;
}

/** Until an office is there (`office`), or it isn't needed (`done`). */
export async function untilAnOffice({ job, hasOffice, startAtLogin, lit, inUse, gone, checkMs = CHECK_MS, stayMs = STAY_MS }: WithoutOffice): Promise<"office" | "done"> {
  let isGone = false;
  let wake = () => {};
  void gone.then(() => ((isGone = true), wake()));
  const since = Date.now();
  // Looking through the transcripts costs more than reading config.json, so it is done once a minute.
  let looked = since;
  for (;;) {
    if (!isGone) await new Promise<void>((resolve) => ((wake = resolve), setTimeout(resolve, checkMs)));
    if (isGone) return "done";
    if (await hasOffice().catch(() => false)) return "office";
    if (Date.now() - since < stayMs || Date.now() - looked < Math.min(60000, stayMs)) continue;
    if (!job.idle()) continue;
    looked = Date.now();
    const needed = (await job.connected()) ? (await startAtLogin().catch(() => true)) || (await lit()) : await inUse();
    if (!needed) return "done";
  }
}
