// The menu of the handovers waiting for a session's person (isoplan-app#469), whichever agent draws it:
// which handover it shows, its choices, and what a pick does. One menu for each session. It reads what
// waits from `facts` and does nothing itself: a pick answers with the action its session's agent makes
// (take, open, reject, remind, dismiss, multiplayer), and the menu's own steps (Reject asking again, the remind-later
// choices, closing) happen here.

import type { MenuItem, MenuScreen } from "./menu-screen.js";
import { rejectionWords, summaryLink, type RejectedHandover, type WaitingHandover } from "./handover-rows.js";
import {
  BACK_LABEL,
  CLOSE_LABEL,
  CONFIRM_REJECT_LABEL,
  DISMISS_LABEL,
  KEEP_LABEL,
  menuDetail,
  menuTitle,
  NEXT_HANDOVER_LABEL,
  NOTICES_TITLE,
  OPEN_SUMMARY_LABEL,
  REJECT_LABEL,
  rejectQuestion,
  REMIND_LATER_LABEL,
  remindQuestion,
  TAKE_LABEL,
} from "./handover-menu-text.js";
import type { RemindLaterChoice } from "./remind-later.js";

/** What the menu is made from, read afresh each time. */
export interface HandoverMenuFacts {
  /** The handovers waiting, but those hidden until later. */
  waiting: WaitingHandover[];
  /** The session has had no turn: only then can it take a handover here. */
  fresh: boolean;
  /** This person's handovers that were rejected, until dismissed. */
  rejected: RejectedHandover[];
  /** None offers no Remind me later. */
  remindChoices: readonly RemindLaterChoice[];
  /** The take codes being taken now, and the ids being rejected now: neither is offered again meanwhile. */
  taking: ReadonlySet<string>;
  rejecting: ReadonlySet<string>;
  /** The label of the choice that opens the menu of multiplayer sessions (isoplan-app#530), while there is one: Claude Code's band alone has it. */
  multiplayer?: string;
}

type MenuView = "actions" | "reject" | "later";

/** What the session's agent does for a pick. */
export type HandoverAction =
  | { do: "take"; handover: WaitingHandover }
  | { do: "open"; url: string }
  | { do: "reject"; id: string }
  | { do: "remind"; id: string; choice: RemindLaterChoice }
  | { do: "dismiss" }
  | { do: "multiplayer" };

export interface HandoverMenuItem extends MenuItem {
  /** Names the choice, the same whichever handover is shown: `take`, `later`, `later-0`… */
  value: string;
  does: HandoverAction | { do: "view"; view: MenuView } | { do: "next" } | { do: "close" };
}

/** The menu as it stands. */
export interface HandoverMenuShown {
  view: MenuView;
  /** The handovers it steps through: those this session can take (`takes`) when there are any, else all. */
  list: WaitingHandover[];
  takes: WaitingHandover[];
  /** The one shown, and where it is in `list`; none when only rejections are left. */
  handover: WaitingHandover | undefined;
  at: number;
  /** What the reject and the remind-later choices ask, over them. */
  question: string | null;
  items: HandoverMenuItem[];
  /** The choice a menu worked with arrows marks. */
  cursor: number;
}

export interface HandoverMenu {
  open(): void;
  close(): void;
  /** A new session id: closed, with no handover shown before. */
  forget(): void;
  /** Null when closed. */
  shown(): HandoverMenuShown | null;
  /** Up (-1) or down (1) the choices, round from either end. */
  move(by: number): void;
  /** To the handover before (-1) or after (1), round from either end. */
  step(by: number): void;
  /** Picks a choice, as it was shown: the action to do now, or null when there is none. */
  pick(item: HandoverMenuItem): HandoverAction | null;
  /**
   * The handover shown of those the session can take: the one shown before while it is still there,
   * whatever came meanwhile; else the one after it, which took its place (the first, after the last).
   */
  showing<T extends { code: string }>(takes: T[]): { w: T; at: number };
}

export function createHandoverMenu(facts: () => HandoverMenuFacts): HandoverMenu {
  let menu: { at: number; view: MenuView; cursor: number } | null = null;
  let shownTake: { code: string; index: number } | null = null; // by take code, and where it was in the list

  const takesOf = ({ fresh, waiting }: HandoverMenuFacts) => (fresh ? waiting.filter((w) => w.here) : []);

  function showing<T extends { code: string }>(takes: T[]): { w: T; at: number } {
    let at = takes.findIndex((w) => w.code === shownTake?.code);
    if (at < 0) at = (shownTake?.index ?? 0) % takes.length;
    shownTake = { code: takes[at]!.code, index: at };
    return { w: takes[at]!, at };
  }

  function shown(): HandoverMenuShown | null {
    if (!menu) return null;
    const f = facts();
    const takes = takesOf(f);
    const list = takes.length ? takes : f.waiting;
    const at = list.length ? menu.at % list.length : 0;
    const handover = list[at];
    const items = itemsOf(f, menu.view, handover, takes.length > 0);
    const question = handover && menu.view === "reject" ? rejectQuestion(handover) : handover && menu.view === "later" ? remindQuestion(handover) : null;
    return { view: menu.view, list, takes, handover, at, question, items, cursor: Math.min(menu.cursor, items.length - 1) };
  }

  function step(by: number): void {
    const now = shown();
    if (!now || !menu || now.list.length < 2) return;
    menu = { at: (now.at + by + now.list.length) % now.list.length, view: "actions", cursor: 0 };
    if (now.takes.length) shownTake = { code: now.takes[menu.at]!.code, index: menu.at };
  }

  return {
    showing,
    shown,
    open() {
      const takes = takesOf(facts());
      menu = { at: takes.length ? showing(takes).at : 0, view: "actions", cursor: 0 };
    },
    close() {
      menu = null;
    },
    forget() {
      menu = null;
      shownTake = null;
    },
    move(by) {
      const now = shown();
      if (!now || !menu) return;
      const n = now.items.length;
      menu.cursor = (now.cursor + by + n) % n;
    },
    step,
    pick({ does }) {
      const now = shown();
      if (!now || !menu) return null;
      if (does.do === "view") {
        menu = { ...menu, view: does.view, cursor: 0 };
        return null;
      }
      if (does.do === "next") {
        step(1);
        return null;
      }
      // The rejections go, and the menu stays while a handover waits; any other pick closes it.
      menu = does.do === "dismiss" && now.handover ? { ...menu, cursor: 0 } : null;
      return does.do === "close" ? null : does;
    },
  };
}

const item = (value: string, label: string, does: HandoverMenuItem["does"]): HandoverMenuItem => ({ value, label, does, settingChange: null });

function itemsOf(f: HandoverMenuFacts, view: MenuView, w: WaitingHandover | undefined, canTake: boolean): HandoverMenuItem[] {
  const close = item("close", CLOSE_LABEL, { do: "close" });
  const dismiss = f.rejected.length ? [item("dismiss", DISMISS_LABEL, { do: "dismiss" })] : [];
  const multiplayer = f.multiplayer !== undefined ? [item("multiplayer", f.multiplayer, { do: "multiplayer" })] : [];
  if (!w) return [...dismiss, ...multiplayer, close];
  const { id } = w;
  // Both open only for a handover with an id: one without, that took its place meanwhile, has nothing to do.
  if (view === "reject") return [item("keep", KEEP_LABEL, { do: "view", view: "actions" }), item("confirm-reject", CONFIRM_REJECT_LABEL, id ? { do: "reject", id } : { do: "close" })];
  if (view === "later")
    return [...f.remindChoices.map((choice, i) => item(`later-${i}`, choice.label, id ? { do: "remind", id, choice } : { do: "close" })), item("back", BACK_LABEL, { do: "view", view: "actions" })];
  const summary = summaryLink(w, canTake);
  return [
    ...(canTake && !f.taking.has(w.code) ? [item("take", TAKE_LABEL, { do: "take", handover: w })] : []),
    ...(summary ? [item("open", OPEN_SUMMARY_LABEL, { do: "open", url: summary })] : []),
    ...(w.rejectable && id && !f.rejecting.has(id) ? [item("reject", REJECT_LABEL, { do: "view", view: "reject" })] : []),
    ...(id && f.remindChoices.length ? [item("later", REMIND_LATER_LABEL, { do: "view", view: "later" })] : []),
    ...dismiss,
    ...multiplayer,
    close,
  ];
}

/**
 * The menu as a screen, for an agent that draws every menu alike and has no keys of its own for it: a
 * question it asks is its title, and with several handovers a choice shows the next.
 */
export function handoverScreen(shown: HandoverMenuShown, rejected: readonly RejectedHandover[]): MenuScreen<HandoverMenuItem> {
  const { handover, list, at, question, takes, items } = shown;
  const several = list.length > 1 ? ` · ${at + 1}/${list.length}` : "";
  const rejections = rejected.map(rejectionWords);
  return {
    title: question ?? (handover ? menuTitle(handover) + several : NOTICES_TITLE),
    said: null,
    detail: question ? [] : handover ? [menuDetail(handover, takes.length > 0), ...rejections] : rejections,
    link: null,
    field: null,
    items: several && !question ? [...items.slice(0, -1), item("next", NEXT_HANDOVER_LABEL, { do: "next" }), ...items.slice(-1)] : items,
  };
}
