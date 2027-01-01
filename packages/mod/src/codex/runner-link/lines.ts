// What Isoplan's app says down a session's link (src/lines.ts), taken into what is known of the thread:
// each line changes the part of the footer it is about, and nothing is drawn or answered here. Lines
// that only a Claude Code session has a use for are passed over; so is a line this version doesn't know.

import { remindLaterChoices } from "../../band/remind-later.js";
import type { DataLayerLine, SessionNotice } from "../../lines.js";
import { isMultiplayerLine } from "../../multiplayer/lines.js";
import { heldInvitationLost, heldInvitationRefused } from "../multiplayer/invitation.js";
import type { Thread } from "../thread/thread.js";
import { heldEndRefused, takeMultiplayerLine } from "./multiplayer-lines.js";

export function takeLine(thread: Thread, line: DataLayerLine): void {
  const { shown } = thread;
  if (isMultiplayerLine(line)) return takeMultiplayerLine(thread, line);
  switch (line.type) {
    case "status":
      if (line.state !== "pairing") shown.pairings.delete(line.server);
      shown.offices.set(line.server, line);
      break;
    case "pair":
      shown.pairings.set(line.server, line);
      break;
    case "notices":
      shown.waiting = byOffice(line.notices);
      break;
    case "handovers-waiting":
      (shown.waiting ??= new Map()).set(
        line.server,
        line.waiting.map((w) => ({ ...w, server: line.server })),
      );
      break;
    case "handover-rejected":
      if (!shown.rejected.some((r) => r.id === line.id)) shown.rejected.push({ id: line.id, by: line.by, repo: line.repo, ...(line.reason !== undefined && { reason: line.reason }) });
      break;
    case "remind-later-choices":
      shown.remindChoices = remindLaterChoices(line.minutes, line.tomorrowHour);
      break;
    case "introduce":
      shown.isFirst = true;
      break;
    case "updated":
      shown.versions.isOutdated = true;
      break;
    case "settings-key":
      thread.settingsKey = line.key;
      // The first line it sends a session it has taken.
      shown.app = "up";
      break;
    case "ask-rights":
      if (line.server) thread.mayAsk.set(line.server, line.granted);
      break;
    case "connection":
      shown.isConnected = line.connected;
      break;
    case "superseded":
      shown.app = "elsewhere";
      if (line.reason === "newer") shown.versions.isOutdated = true;
      break;
    case "held-ended":
      if (line.what === "end of the multiplayer session") heldEndRefused(thread, line);
      else if (line.what === "invitation") heldInvitationRefused(thread, line.key);
      break;
    case "runner":
      // Reached again, but it hasn't the session yet.
      shown.app = line.state === "up" ? "connecting" : (line.held ?? "down");
      // Said afresh once the app has the session again; what it said before may no longer hold.
      shown.offices.clear();
      shown.pairings.clear();
      shown.invitations.clear();
      if (line.state !== "up") heldInvitationLost(thread);
      thread.mayAsk.clear();
      thread.settingsKey = null;
      break;
  }
}

function byOffice(notices: SessionNotice[]): Map<string, SessionNotice[]> {
  const waiting = new Map<string, SessionNotice[]>();
  // By `kind`, since a newer app may have notices of another.
  for (const notice of notices) if (notice.kind === "handover-waiting") waiting.set(notice.server, [...(waiting.get(notice.server) ?? []), notice]);
  return waiting;
}
