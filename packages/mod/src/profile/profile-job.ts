// The Isoplan app's part in a person's profile (isoplan-app#531): it counts this computer's sessions,
// in a process of their own (count-in-child.ts), and sends the totals to the person's Isoplan account
// (send.ts) when accounts asked for them. It looks every LOOK_MS, by the clock rather than one long
// timer, so a computer that slept, or was connected a moment ago, is caught up with soon.
//
// With no profile connected nothing is requested from anyone; it still counts, every
// `countUsageHours`, since Claude Code deletes old transcripts and a profile made later should have
// their days. Nothing here can end the app or hold it up: every failure is a line in its log,
// and each one after another doubles the wait for the next look, up to an hour.

import path from "node:path";
import { loadConfig, officesOf, type Config } from "../data-layer/config.js";
import { nodeIo } from "../data-layer/io.js";
import { readTotals } from "../usage/files.js";
import { readAccount } from "./account-file.js";
import { countInChild } from "./count-in-child.js";
import { countingStopped } from "./counting.js";
import { profileDir } from "./folder.js";
import { startRecordingHandovers } from "./handovers.js";
import { endOffer, startOfferDays } from "./offer.js";
import { accountsOrigin } from "./origin.js";
import { sendTotals, type Pass } from "./send.js";

/** The first look waits, so the app has its sessions on the floor first. */
const FIRST_LOOK_MS = 10000;
const LOOK_MS = 15000;
/** A count that failed isn't tried again before this, and looks that keep failing are at most this far apart. */
const COUNT_AGAIN_MS = 3600000;

export interface ProfileJob {
  /** Whether this computer counts: it isn't turned off, and its person hasn't deleted their profile since. */
  counts(): Promise<boolean>;
  /** Whether a profile is connected. */
  connected(): Promise<boolean>;
  /** Whether it is doing nothing now, so ending the app cuts no count short. */
  idle(): boolean;
  /** One look now, or the one running. */
  look(): Promise<void>;
  stop(): void;
}

export interface ProfileJobParts {
  config: () => Promise<Config>;
  count: () => Promise<boolean>;
  stopCount: () => void;
  send: () => Promise<Pass>;
  log: (line: string) => void;
  now?: () => number;
  firstLookMs?: number;
  lookMs?: number;
}

/** The job over given parts, which its tests stand in for. */
export function runProfileJob(folder: string, { config, count, stopCount, send, log, now = Date.now, firstLookMs = FIRST_LOOK_MS, lookMs = LOOK_MS }: ProfileJobParts): ProfileJob {
  let stopped = false;
  let looking: Promise<void> | null = null;
  // Since `at`, `ms` have to pass. A clock set back makes it due at once, rather than much later.
  const over = (at: number, ms: number) => now() < at || now() - at >= ms;
  let sent: { key: string; at: number; ms: number } | null = null;
  let countedAt: number | null = null;
  let triedAt = -Infinity;
  let recording = false;
  let failures = 0;

  const counts = async () => (await config()).countUsage && !(await countingStopped(folder));

  async function countWhenDue({ countUsageHours }: Config): Promise<void> {
    countedAt ??= Date.parse((await readTotals(folder, () => {}))?.countedAt ?? "") || 0;
    if (!over(countedAt, countUsageHours * 3600000) || !over(triedAt, Math.min(COUNT_AGAIN_MS, countUsageHours * 3600000))) return;
    triedAt = now();
    if (await count()) countedAt = triedAt;
  }

  async function lookOnce(): Promise<void> {
    const isCounting = await counts();
    if (isCounting && !recording) {
      await startRecordingHandovers(folder);
      await startOfferDays(folder);
      recording = true;
    }
    if (!isCounting) recording = false;
    const account = await readAccount(folder);
    if (!account) {
      sent = null;
      if (isCounting) await countWhenDue(await config());
      // It deletes what a count left behind after the person deleted their profile, and asks nobody.
      else await send();
      return;
    }
    if (sent?.key !== account.key) await endOffer(folder);
    else if (!over(sent.at, sent.ms)) return;
    if (isCounting && (await count())) countedAt = now();
    if (stopped) return;
    const pass = await send();
    sent = { key: account.key, at: now(), ms: pass.nextSeconds * 1000 };
  }

  const look = () =>
    (looking ??= lookOnce()
      .then(
        () => void (failures = 0),
        (err: unknown) => {
          failures++;
          log(`profile: something went wrong (${(err as NodeJS.ErrnoException)?.code ?? (err as Error)?.name ?? "unknown"})`);
        },
      )
      .finally(() => (looking = null)));
  let timer: NodeJS.Timeout;
  const again = (ms: number) => {
    timer = setTimeout(() => void look().then(() => stopped || again(Math.min(lookMs * 2 ** failures, COUNT_AGAIN_MS))), ms);
    // It never keeps the app up by itself.
    timer.unref();
  };
  again(firstLookMs);
  return {
    counts: () => counts().catch(() => false),
    connected: () => readAccount(folder).then(Boolean, () => false),
    idle: () => looking === null,
    look,
    stop() {
      stopped = true;
      clearTimeout(timer);
      stopCount();
    },
  };
}

/** The job as the Isoplan app runs it: `here` is the folder of its built programs, `appDir` that of its settings. */
export function startProfileJob({ claudeDir, appDir, here, extension, log }: { claudeDir: string; appDir: string; here: string; extension: string; log: (line: string) => void }): ProfileJob {
  const io = nodeIo();
  const defaults = path.join(appDir, "config.json");
  const own = path.join(claudeDir, "isoplan", "config.json");
  const config = () => loadConfig(io, defaults, own);
  const child = countInChild({ script: path.join(here, `count-usage${extension}`), cwd: claudeDir, log: (line) => log(`profile: ${line}`) });
  const folder = profileDir(claudeDir);
  return runProfileJob(folder, {
    config,
    count: child.count,
    stopCount: child.stop,
    // An office config.json names, answering now or not: were it to follow the link, days would be sent again each time it dropped.
    send: () => sendTotals({ folder, origin: () => accountsOrigin(io, defaults, own), hasOffice: async () => officesOf(await config()).some((o) => !o.plainRefused), log }),
    log,
  });
}
