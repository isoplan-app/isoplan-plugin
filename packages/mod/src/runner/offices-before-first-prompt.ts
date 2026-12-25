// What each office is to a session of another coding agent before its first prompt. Such a session is
// reported only from that prompt on (hook-fed-reporting.ts), so until then no report says it, and its
// footer couldn't name the office it is about to show in, as Claude Code's status line does.
//
// Nothing is sent to an office for this: its list of repos, which the runner keeps anyway, is held
// against the session's folder. An office whose list isn't known is left out, since what is said here
// stays until the first prompt.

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
  approved: (office: Office) => Pick<Approved, "refresh" | "repos"> | null;
  /** Whether the office takes this agent's sessions; null while it hasn't said. */
  takes: (server: string, source: Source) => boolean | null;
  io: HomeIo;
}

export async function officesBeforeFirstPrompt({ source, cwd, config, approved, takes, io }: OfficesBeforeFirstPromptOptions): Promise<StatusLine[]> {
  const lines = await Promise.all(
    officesOf(config).filter((o) => !o.plainRefused).map(async (office): Promise<StatusLine[]> => {
      const { server, label } = office;
      const list = approved(office);
      await list?.refresh();
      const repos = list?.repos();
      if (!repos) return [];
      const state = !(await approvedHome(cwd, io, repos)) ? "not-approved" : takes(server, source) === false ? "source-not-taken" : "waiting";
      return [{ type: "status", server, label, state }];
    }),
  );
  return lines.flat();
}
