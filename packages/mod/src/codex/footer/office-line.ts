// How the session stands with Isoplan, in the footer: what keeps Isoplan from it, with what to do about
// that; else what each office says of it. The words are those of Claude Code's status line, said for
// Codex (band/status-text.ts).

import { CODEX_WORDS } from "../../agent-words.js";
import { STARTING_TEXT } from "../../band/handover-rows.js";
import { officeText, OTHER_WINDOW_TEXT, runnerDownText } from "../../band/status-text.js";
import { notConnectedStatus } from "../../connect/not-connected.js";
import type { PairLine, StatusLine } from "../../lines.js";
import { canSwitch, versionText } from "../../update/version-text.js";
import type { Shown } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";
import { theirs, type Piece } from "./flow.js";
import { fromText } from "./handover-line.js";
import { appLogFile } from "./app-log.js";
import { toJoinText } from "./invitation-line.js";
import { heldUpHandovers, takeableHandovers } from "./offered-handover.js";
import { joinableInvitations } from "./offered-invitation.js";

const must = (text: string): Piece => ({ text, isMust: true });

/** What to try, in the first session of this computer's that an office shows. Its person may be a member, who changes no settings. */
const INTRODUCE_TEXT = `hand work over with ${CODEX_WORDS.handoverCommand}; an admin changes repos and people with ${CODEX_WORDS.settingsCommand}`;
const APP_SILENT_TEXT = `this session isn't reaching the office: ${CODEX_WORDS.runner} on this computer doesn't answer; trying again`;

/** What has to be updated before Isoplan takes this session; null when nothing has. */
export function needsUpdating({ codexTooOld, app, isConnected }: Pick<Shown, "codexTooOld" | "app" | "isConnected">): string | null {
  if (codexTooOld !== null) return `Codex ${codexTooOld} is too old for Isoplan: update Codex, then open it again`;
  // Which app is here matters once an office is connected.
  if (isConnected === false) return null;
  if (app === "too-old-in-claude-code") return "this session isn't reaching the office: update Isoplan in Claude Code with /plugin, then type /reload-plugins in the sessions open there";
  return app === "too-old" ? `this session isn't reaching the office: Isoplan on this computer needs updating; ${CODEX_WORDS.reload}` : null;
}

/** What keeps Isoplan from this session, which is then all there is to say of it but what was just done; null when nothing does. */
export function inTheWay(thread: Thread): Piece | null {
  const { shown } = thread;
  const update = needsUpdating(shown);
  if (update !== null) return must(update);
  if (shown.isConnected === false) return must(notConnectedStatus(CODEX_WORDS));
  switch (shown.app) {
    case "elsewhere":
      return must(OTHER_WINDOW_TEXT);
    case "down":
      return must(runnerDownText(CODEX_WORDS, undefined));
    case "held-off":
    case "not-installed":
      return must(runnerDownText({ ...CODEX_WORDS, runnerLog: appLogFile() }, shown.app));
  }
  if (shown.isAppSilent) return must(APP_SILENT_TEXT);
  // The hooks are put in place once an office is connected, so before that there is nothing to approve.
  return shown.isConnected ? hooksPiece(thread) : null;
}

function hooksPiece(thread: Thread): Piece | null {
  switch (thread.shown.hooks) {
    case "missing":
    case "not-approved":
    case "partly-approved": {
      const [invitation] = joinableInvitations(thread);
      const [handover] = takeableHandovers(thread);
      const what = invitation ? toJoinText(invitation) : handover ? `${fromText(handover)}: to take it,` : thread.shown.hooks === "partly-approved" ? "doesn't get all of this session, as some of its hooks aren't approved:" : "almost ready:";
      return must(`${what} ${CODEX_WORDS.approveHooks}`);
    }
    case "turned-off":
      return must("doesn't get all of this session, as a hook of its own is off: turn it on in /hooks");
    default:
      return null;
  }
}

/** An office that ended this computer's pairing, with the link that pairs it again. */
const pairAgainText = (line: PairLine) => `${line.label ?? line.server}: this computer's pairing has ended. Pair it again: ${line.url}`;

/** The offices that wait for this computer to be paired, each with the link that does it. */
export const pairingPieces = ({ offices, pairings }: Shown): Piece[] =>
  [...offices.values()].flatMap((line) => {
    const pair = line.state === "pairing" && pairings.get(line.server);
    return pair ? [must(line.ended ? pairAgainText(pair) : officeText(line, pair)!)] : [];
  });

// All is well: said only where there is nothing else to say.
const IS_WELL = new Set<StatusLine["state"]>(["waiting", "connecting", "connected"]);

/** What the other offices say of the session, and with `alone` those too with nothing to tell but that all is well. One that doesn't take its repo says nothing, nor one from before Codex sessions that a handover's line is about (heldUpPieces). */
export function officePieces(thread: Thread, { alone }: { alone: boolean }): Piece[] {
  const { shown } = thread;
  if (shown.app === "connecting") return alone ? [{ text: STARTING_TEXT }] : [];
  const offices = [...shown.offices.values()];
  // The app says nothing of any office until the session's first prompt.
  if (!offices.length) return alone ? [{ text: "ready" }] : [];
  const isSaid = new Set(heldUpHandovers(thread).map(({ server }) => server));
  const texts = offices
    .filter((line) => !(line.state === "source-not-taken" && isSaid.has(line.server)) && !(line.state === "pairing" && shown.pairings.has(line.server)) && (alone || !IS_WELL.has(line.state)))
    .flatMap((line) => officeText(line, undefined) ?? [])
    .map((text) => theirs(text, Infinity));
  // What to try is said on this computer once, so whole; but never beside anything the person has to see to, an office out of reach or a newer version included, for which it would leave no room.
  const introduces = alone && shown.isFirst && shown.app === "up" && !canSwitch(shown.versions) && texts.length > 0 && offices.every(({ state }) => IS_WELL.has(state));
  return texts.map((text, i) => (introduces && i === texts.length - 1 ? must(`${text} · ${INTRODUCE_TEXT}`) : { text }));
}

/** How a session gets the version that is installed: it keeps the one it opened with. */
const ENABLE_TEXT = `${CODEX_WORDS.reload} to enable it`;

/** The plugin's version, and a newer one that is here. `alone`: its own only, beside what says already what to do. Nothing when it can't be read. */
export function versionPieces({ versions }: Shown, { alone = false } = {}): Piece[] {
  const said = alone ? { ...versions, installed: null, available: null, isOutdated: false } : versions;
  const text = versionText(said, ENABLE_TEXT);
  return text === undefined ? [] : [{ text, shorter: versionText(said)! }];
}

/** That a newer version is installed, for one who has no footer of Isoplan's; null when none is. */
export const installedText = ({ versions }: Shown): string | null => (canSwitch(versions) ? versionText(versions, ENABLE_TEXT)! : null);
