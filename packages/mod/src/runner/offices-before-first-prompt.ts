// What each office is to a session of another coding agent before its first prompt. Such a session is
// reported only from that prompt on (hook-fed-reporting.ts), so until then no report says it, and its
// footer couldn't name the office it is about to show in, as Claude Code's status line does.
//
// No office is told of the session for this: its list of repos, which the runner keeps anyway, is held
// against the session's folder. An office whose list can't be had is left out until it can: it may be that
// this computer has to be paired first, which the person can do before they type. All of it is looked at
// again as long as the session waits, since an admin may add its repo, an office may end this computer's
// pairing (data-layer/pair-again.ts), and the runner may lose an office or reach it again.

import type { Source } from "@isoplan/protocol/session-id";
import type { Approved } from "../data-layer/approved.js";
import { officesOf, type Config, type Office } from "../data-layer/config.js";
import { approvedHome, type HomeIo } from "../data-layer/home.js";
import { createPairAgain } from "../data-layer/pair-again.js";
import type { StatusLine } from "../lines.js";

export interface OfficesBeforeFirstPromptOptions {
  source: Source;
  cwd: string;
  /** The office's list of repos, one for the machine (shared-offices.ts), or null. */
  approved: (office: Office, config: Config) => Pick<Approved, "refresh" | "repos" | "version" | "problem" | "ask"> | null;
  /** Whether the office takes this agent's sessions; null while it hasn't said. */
  takes: (server: string, source: Source) => boolean | null;
  /** The office that hasn't said can't be reached now. */
  isAway: (server: string) => boolean;
  /** The runner's link to it opens once this computer is paired with it. */
  isUnpaired: (server: string) => boolean;
  /** This computer is paired with it again. */
  onPaired: (server: string) => void;
  io: (config: Config) => HomeIo;
}

/** What is kept of an office from one look to the next: whether it takes the session's repo, by which version of its list. */
interface Seen {
  pairAgain: ReturnType<typeof createPairAgain>;
  version?: string | null;
  takesRepo: boolean;
}

/** Looks at every office, and says what each is to the session now. */
export function createOfficesBeforeFirstPrompt({ source, cwd, approved, takes, isAway, isUnpaired, onPaired, io }: OfficesBeforeFirstPromptOptions): (config: Config) => Promise<StatusLine[]> {
  const all = new Map<string, Seen>();
  const onLink = (server: string): StatusLine["state"] => {
    const said = takes(server, source);
    return said === false ? "source-not-taken" : said === null && isAway(server) ? "disconnected" : "waiting";
  };
  return async (config) => {
    const offices = officesOf(config).filter((o) => !o.plainRefused);
    const each = await Promise.all(
      offices.map(async (office): Promise<StatusLine["state"] | null> => {
        const { server } = office;
        const list = approved(office, config);
        if (!list) return null;
        let seen = all.get(server);
        if (!seen) all.set(server, (seen = { pairAgain: createPairAgain({ approved: list, isUnpaired: () => isUnpaired(server), onPaired: () => onPaired(server) }), takesRepo: false }));
        const unpaired = await seen.pairAgain();
        await list.refresh();
        const repos = list.repos();
        if (!repos) return unpaired === "pairing" || list.problem() === "pairing" ? "pairing" : null;
        const version = list.version();
        if (seen.version !== version) {
          seen.takesRepo = !!(await approvedHome(cwd, io(config), repos));
          seen.version = version;
        }
        if (!seen.takesRepo) return "not-approved";
        return unpaired === "pairing" ? "pairing" : unpaired === "office-away" ? "disconnected" : onLink(server);
      }),
    );
    // An office gives its list only to a computer that is paired with it, so one that has a copy was.
    const ended = (office: Office) => approved(office, config)?.version() != null && { ended: true as const };
    return offices.flatMap((office, i): StatusLine[] => {
      const state = each[i];
      return state ? [{ type: "status", server: office.server, label: office.label, state, ...(state === "pairing" && ended(office)) }] : [];
    });
  };
}
