// The menu of the invitations to a multiplayer session (isoplan-app#530) that wait for a session's person,
// with the choices the footer numbers first, in its order. One that this session can't join says where it
// can be joined, and can be declined all the same.

import { BACK_LABEL, CLOSE_LABEL, OPEN_SUMMARY_LABEL, REMIND_LATER_LABEL } from "../../band/handover-menu-text.js";
import type { MenuItem, MenuScreen } from "../../band/menu-screen.js";
import type { RemindLaterChoice } from "../../band/remind-later.js";
import { CONFIRM_DECLINE_LABEL, DECLINE_LABEL, declineQuestion, JOIN_LABEL, KEEP_INVITATION_LABEL, remindOfInvitationQuestion } from "../../multiplayer/menu-words.js";
import { theirs } from "../footer/flow.js";
import { joinableInvitations, waitingInvitations } from "../footer/offered-invitation.js";
import { joinForPerson } from "../join/join-for-person.js";
import type { CodexParts } from "../parts.js";
import type { WaitingInvitation } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";
import { isAlso, withAlso, type AlsoMenu } from "./also.js";
import { redrawList } from "./as-list.js";
import { declineInvitation, remindOfInvitation } from "./invitation-actions.js";
import type { OpenMenu } from "./open-menu.js";
import { openPage } from "./open-page.js";
import { summaryNotOpenedText } from "./text.js";

const NEXT_LABEL = "Next invitation";
const LEFT_TEXT = "The invitation still waits for you.";
const PAGE_OPENED_TEXT = "The invitation's summary is open in your browser.";
const JOIN_HERE_TEXT = "Join to talk it through with your agent in this session, which is then told not to change the code here";

type View = "actions" | "later" | "decline";
type Value = "join" | "later" | "decline" | "open" | "next" | "close" | "back" | "keep" | "confirm" | RemindLaterChoice;
type Item = MenuItem & { value: Value };

const item = (label: string, value: Value): Item => ({ label, settingChange: null, value });
const WAYS_OUT: Value[] = ["close", "back", "keep"];

export interface InvitationMenuOptions {
  /** Where it opens: at all its choices, or at what one of them asks. */
  at?: View;
  /** Other menus of Isoplan's, each as one more choice. */
  also?: readonly AlsoMenu[];
  /** Joins the one that is picked, where no prompt is there to join it with. */
  join?: (invitation: WaitingInvitation) => void;
}

export function invitationMenu(parts: CodexParts, thread: Thread, { at = "actions", also = [], join }: InvitationMenuOptions = {}): OpenMenu {
  const { shown } = thread;
  const kept: string[] = [];
  let view: View | null = at;
  let isRemindedLater = false;
  // By its id, as what waits may change meanwhile. Those it can join come first, as in the footer.
  const all = () => [...new Set([...joinableInvitations(thread), ...waitingInvitations(thread)])];
  let id = all()[0]?.id;
  const now = () => all().find((invitation) => invitation.id === id);

  function draw(): MenuScreen | null {
    const invitation = now();
    if (!view || !invitation) return null;
    const from = theirs(invitation.from, Infinity);
    const screen = (title: string, detail: string[], items: Item[]): MenuScreen => ({ title, said: null, detail, link: null, field: null, items });
    if (view === "decline") return screen(declineQuestion(from), [], [item(KEEP_INVITATION_LABEL, "keep"), item(CONFIRM_DECLINE_LABEL, "confirm")]);
    if (view === "later") return screen(remindOfInvitationQuestion(from), [], [...shown.remindChoices.map((choice) => item(choice.label, choice)), item(BACK_LABEL, "back")]);
    const waiting = all();
    const canJoin = joinableInvitations(thread).some((other) => other.id === invitation.id);
    const title = `${from} invites you: ${theirs(invitation.title, Infinity)} · ${theirs(invitation.repo, Infinity)}${waiting.length > 1 ? ` · ${waiting.indexOf(invitation) + 1}/${waiting.length}` : ""}`;
    const asks = invitation.view === undefined ? [] : [`${from} asks: "${theirs(invitation.view, Infinity)}"`];
    const where = canJoin ? JOIN_HERE_TEXT : `Open a new Codex session in ${theirs(invitation.repo, Infinity)} to join`;
    return withAlso(
      screen(title, [theirs(invitation.summary, Infinity), ...asks, where, ...(invitation.problem === undefined ? [] : [theirs(invitation.problem, Infinity)])], [
        ...(canJoin ? [item(JOIN_LABEL, "join")] : []),
        ...(shown.remindChoices.length ? [item(REMIND_LATER_LABEL, "later")] : []),
        item(DECLINE_LABEL, "decline"),
        ...(invitation.page ? [item(OPEN_SUMMARY_LABEL, "open")] : []),
        ...(waiting.length > 1 ? [item(NEXT_LABEL, "next")] : []),
        item(CLOSE_LABEL, "close"),
      ]),
      also,
    );
  }

  const to = (next: View | null) => {
    view = next;
    redrawList(thread, menu);
  };
  const menu: OpenMenu = {
    leftText: LEFT_TEXT,
    screen: draw,
    line: () => null,
    fill: () => undefined,
    isWayOut: (picked) => WAYS_OUT.includes((picked as Item).value),
    back: () => to(null),
    close: () => to(null),
    async pick(picked, prompt) {
      if (isAlso(picked, also)) {
        to(null);
        return picked.open(prompt);
      }
      const invitation = now();
      const { value } = picked as Item;
      if (!invitation) {
        to(null);
        return null;
      }
      if (typeof value === "object") {
        to(null);
        kept.push(remindOfInvitation(thread, invitation, value));
        isRemindedLater = true;
        return null;
      }
      switch (value) {
        case "join":
          to(null);
          return join ? (join(invitation), null) : joinForPerson(parts, prompt, invitation);
        case "later":
        case "decline":
          to(value);
          break;
        case "confirm":
          to(null);
          kept.push(await declineInvitation(parts, thread, invitation));
          break;
        case "open": {
          const why = await openPage(invitation.page!);
          kept.push(why === null ? PAGE_OPENED_TEXT : summaryNotOpenedText(why));
          break;
        }
        case "next": {
          const waiting = all();
          id = waiting[(waiting.indexOf(invitation) + 1) % waiting.length]!.id;
          to("actions");
          break;
        }
        case "back":
        case "keep":
          to("actions");
          break;
        case "close":
          to(null);
      }
      return null;
    },
    agentGoesOn: () => isRemindedLater,
    kept: () => kept.splice(0),
  };
  return menu;
}
