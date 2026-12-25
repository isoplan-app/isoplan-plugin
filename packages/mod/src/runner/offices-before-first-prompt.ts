// What each office is to a session of another coding agent before its first prompt. Such a session is
// reported only from that prompt on (hook-fed-reporting.ts), so until then no report says it, and its
// footer couldn't name the office it is about to show in, as Claude Code's status line does.
//
// No office is told of the session for this: its list of repos, which the runner keeps anyway, is held
// against the session's folder. An office whose list can't be had is left out, and looked at again until
// it can: it may be that this computer has to be paired first, which the person can do before they type.
// Whether the runner reaches an office changes as long as the session waits, so that is asked on (`onLink`).

import type { Source } from "@isoplan/protocol/session-id";
import type { Approved } from "../data-layer/approved.js";
import { officesOf, type Config, type Office } from "../data-layer/config.js";
import { approvedHome, type HomeIo } from "../data-layer/home.js";
import type { StatusLine } from "../lines.js";

export interface OfficesBeforeFirstPromptOptions {
  source: Source;
  cwd: string;
  config: Config;
  /** The office's list of repos, one for the machine (shared-offices.ts), or null. */
  approved: (office: Office) => Pick<Approved, "refresh" | "repos" | "problem"> | null;
  /** Whether the office takes this agent's sessions; null while it hasn't said. */
  takes: (server: string, source: Source) => boolean | null;
  /** The office that hasn't said can't be reached now. */
  isAway: (server: string) => boolean;
  io: HomeIo;
}

/** How an office that takes the session's repo stands on the runner's link to it. */
export function onLink(server: string, { source, takes, isAway }: Pick<OfficesBeforeFirstPromptOptions, "source" | "takes" | "isAway">): StatusLine["state"] {
  const said = takes(server, source);
  return said === false ? "source-not-taken" : said === null && isAway(server) ? "disconnected" : "waiting";
}

/** What each office says, and whether every one's list could be had. */
export async function officesBeforeFirstPrompt({ cwd, config, approved, io, ...link }: OfficesBeforeFirstPromptOptions): Promise<{ lines: StatusLine[]; isAll: boolean }> {
  const offices = officesOf(config).filter((o) => !o.plainRefused);
  const each = await Promise.all(
    offices.map(async (office): Promise<StatusLine[]> => {
      const { server, label } = office;
      const list = approved(office);
      await list?.refresh();
      const repos = list?.repos();
      if (!repos) return list?.problem() === "pairing" ? [{ type: "status", server, label, state: "pairing" }] : [];
      return [{ type: "status", server, label, state: (await approvedHome(cwd, io, repos)) ? onLink(server, link) : "not-approved" }];
    }),
  );
  const lines = each.flat();
  return { lines, isAll: lines.filter(({ state }) => state !== "pairing").length === offices.length };
}
