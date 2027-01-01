// What Isoplan has to show in a session's footer: the one state that the footer draws (footer/) and
// everyone else fills in. Who fills in what is said at each part, and nobody changes another's.
//
// It is only what this process was last told, so it can be lost: Isoplan's app says it all again to a
// server that has just started. Nothing here waits for anything, so a read of the footer never does.

import type { RejectedHandover, WaitingHandover } from "../../band/handover-rows.js";
import type { MenuScreen } from "../../band/menu-screen.js";
import type { RemindLaterChoice } from "../../band/remind-later.js";
import type { ConflictReport } from "../../hooks/conflict-notice.js";
import type { MultiplayerFact } from "@isoplan/protocol";
import type { PairLine, StatusLine } from "../../lines.js";
import type { MultiplayerInvitationsLine } from "../../multiplayer/lines.js";
import type { SessionVersions } from "../../update/version-text.js";

/**
 * How this session reaches Isoplan's app on this computer. `held-off` and `not-installed`: it isn't
 * running and won't be started now. `too-old`: it is from before Codex sessions, so nothing of this one is
 * sent to it. `elsewhere`: the session is open in another window, which has it.
 */
export type AppLink = "connecting" | "up" | "down" | "held-off" | "not-installed" | "too-old" | "too-old-in-claude-code" | "elsewhere";

/**
 * Whether the person has let Isoplan's hooks run, which Codex asks as it opens: until they have, nothing
 * typed reaches Isoplan. `partly-approved`: they let some of them, so Isoplan hears a part of the session.
 * `turned-off`: they let them, and turned one off in Codex's /hooks since.
 */
export type HooksState = "unknown" | "missing" | "not-approved" | "partly-approved" | "turned-off" | "approved";

/** A menu shown as a numbered list, where Codex can't show one worked with arrows. */
export interface ShownList {
  /** Its way out last (menus/list-screen.ts). */
  screen: MenuScreen;
  /** Which page is shown, from 0 and counting on: past the last it is the first again. */
  page: number;
  /** The change that waits to be confirmed by typing a code only the person can see: what it asks, and the code. */
  confirm: { question: string; code: string } | null;
}

/** An invitation to a multiplayer session that waits for this person, with its office. */
export type WaitingInvitation = MultiplayerInvitationsLine["waiting"][number] & { server: string };

export interface Shown {
  // From Isoplan's app, by runner-link/lines.ts.
  app: AppLink;
  /** The app is there and doesn't answer (runner-link/app-silence.ts), whatever `app` last was. */
  isAppSilent: boolean;
  /** Whether this computer is connected to an office at all; null until that is known. */
  isConnected: boolean | null;
  /** Each office's last word on this session, by its server, and its link to pair this computer where it waits for that. */
  offices: Map<string, StatusLine>;
  pairings: Map<string, PairLine>;
  /** The handovers waiting for this person, by office; null until Isoplan's app has said. */
  waiting: Map<string, WaitingHandover[]> | null;
  /** One goes with the person's next prompt for their agent after the footer has shown it (`isSeen`): it is told to one session, once. */
  rejected: (RejectedHandover & { isSeen?: true })[];
  remindChoices: RemindLaterChoice[];
  /** The invitations to a multiplayer session (isoplan-app#530) that can be joined from a session, by office (runner-link/multiplayer-lines.ts). */
  invitations: Map<string, WaitingInvitation[]>;
  /** The multiplayer sessions this one is in, or was, as each office last said, by its server. */
  multiplayer: Map<string, MultiplayerFact[]>;
  /** Whose work it was made to look at, by this computer's own record: null in every session but a colleague's and its copies. */
  colleagueOf: string | null;
  /** This is the first session of this computer's that an office shows: what to try next is said in it, until its person tries it (prompt/commands.ts). */
  isFirst: boolean;
  /** The version of the plugin this session runs, and the newer ones that are here (install/newer-plugin.ts). */
  versions: SessionVersions;

  // From install/ and footer/hooks-approval.ts.
  /** Set when this Codex is too old for Isoplan: its version. */
  codexTooOld: string | null;
  hooks: HooksState;

  // From menus/.
  list: ShownList | null;

  // From menus/, take/ and tools/: what is being done now ("Taking Sam's handover…"), and one line on
  // how the last thing went, until the person's next prompt.
  doing: string | null;
  said: string | null;
  // From join/: whose multiplayer session it is on its way into, which goes on while other things are done.
  joining: { from: string; isSlow: boolean } | null;

  // From tools/.
  /** The last conflict its agent settled, alone or with the other agent (conflicts/notices.ts), until the person's next prompt. */
  conflict: (Omit<ConflictReport, "file"> & { file?: string }) | null;

  // From conflicts/notices.ts.
  /** The line on each conflict with another agent that asks something of the person, by its id, until they have read it; and in few words. */
  conflictsLeft: Map<string, { text: string; shorter: string }>;
}

export const nothingShown = (): Shown => ({
  app: "connecting",
  isAppSilent: false,
  isConnected: null,
  offices: new Map(),
  pairings: new Map(),
  waiting: null,
  rejected: [],
  remindChoices: [],
  invitations: new Map(),
  multiplayer: new Map(),
  colleagueOf: null,
  isFirst: false,
  versions: { active: null, installed: null, available: null, isOutdated: false },
  codexTooOld: null,
  hooks: "unknown",
  list: null,
  doing: null,
  said: null,
  joining: null,
  conflict: null,
  conflictsLeft: new Map(),
});

/** The person has sent a prompt: what was there to be read under it has been. */
export function personHasRead(shown: Shown): void {
  shown.said = null;
  shown.conflict = null;
  shown.conflictsLeft.clear();
}

/** That prompt wasn't for Isoplan. One that is may be to open the handovers of theirs that were rejected ($isoplan:menu), so these stay until then. */
export function rejectionsRead(shown: Shown): void {
  shown.rejected = shown.rejected.filter((r) => !r.isSeen);
}

/** The handovers waiting, every office's together. */
export const waitingHandovers = (shown: Pick<Shown, "waiting">): WaitingHandover[] => [...(shown.waiting?.values() ?? [])].flat();
