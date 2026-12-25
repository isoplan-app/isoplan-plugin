// What each office is to a session of another coding agent before its first prompt. Such a session is
// reported only from that prompt on (hook-fed-reporting.ts), so until then no report says it, and its
// footer couldn't name the office it is about to show in, as Claude Code's status line does.
//
// No office is told of the session for this: its list of repos, which the runner keeps anyway, is held
// against the session's folder. An office whose list can't be had is left out, and looked at again until
// it can: it may be that this computer has to be paired first, which the person can do before they type.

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
  io: HomeIo;
}

/** What each office says, and whether that is every office's last word before the prompt. */
export async function officesBeforeFirstPrompt({ source, cwd, config, approved, takes, io }: OfficesBeforeFirstPromptOptions): Promise<{ lines: StatusLine[]; isAll: boolean }> {
  const offices = officesOf(config).filter((o) => !o.plainRefused);
  const each = await Promise.all(
    offices.map(async (office): Promise<StatusLine[]> => {
      const { server, label } = office;
      const list = approved(office);
      await list?.refresh();
      const repos = list?.repos();
      if (!repos) return list?.problem() === "pairing" ? [{ type: "status", server, label, state: "pairing" }] : [];
      const state = !(await approvedHome(cwd, io, repos)) ? "not-approved" : takes(server, source) === false ? "source-not-taken" : "waiting";
      return [{ type: "status", server, label, state }];
    }),
  );
  const lines = each.flat();
  return { lines, isAll: lines.filter(({ state }) => state !== "pairing").length === offices.length };
}
