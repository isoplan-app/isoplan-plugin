// The menu of the handovers waiting for a session's person: the same choices as in Claude Code's band
// (band/handover-menu.ts), in the order the footer numbers them. A pick is carried out here, but for
// taking one, which is what `$isoplan:take` does (take/take-command.ts). Its title begins as the footer's
// line does, with whose handover it is, as the footer may have no room for all of a title.

import { createHandoverMenu, handoverScreen, type HandoverMenuItem } from "../../band/handover-menu.js";
import { menuTitle } from "../../band/handover-menu-text.js";
import type { WaitingHandover } from "../../band/handover-rows.js";
import { waitsForPairing } from "../footer/offered-handover.js";
import type { CodexParts } from "../parts.js";
import { takeCommand } from "../take/take-command.js";
import { waitingHandovers } from "../thread/shown.js";
import { isFresh, type Thread } from "../thread/thread.js";
import { isAlso, withAlso, type AlsoMenu } from "./also.js";
import { redrawList } from "./as-list.js";
import { rejectHandover, remindLater } from "./handover-actions.js";
import type { OpenMenu } from "./open-menu.js";
import { openPage } from "./open-page.js";
import { HANDOVER_LEFT_TEXT, handoverTitle, pairFirstLines, REJECTIONS_DISMISSED_TEXT, summaryNotOpenedText, SUMMARY_OPENED_TEXT, takeWithCommandText } from "./text.js";

/** The first ones in the footer's order (footer/offered-handover.ts). */
const FIRST = ["take", "later", "reject"];
/** What leaves a screen of its: `keep` is the no of a question. */
const WAYS_OUT = ["close", "back", "keep"];
const inOrder = (items: HandoverMenuItem[]) => [...FIRST.flatMap((value) => items.filter((item) => item.value === value)), ...items.filter((item) => !FIRST.includes(item.value))];

export interface HandoverMenuOptions {
  /** Where it opens: at all its choices, or at what one of them asks. */
  at?: "later" | "reject";
  /** Other menus of Isoplan's, each as one more choice. */
  also?: readonly AlsoMenu[];
  /** Takes the handover picked to be taken, where no prompt is there to take it with. */
  take?: (handover: WaitingHandover) => void;
}

export function handoverMenu(parts: CodexParts, thread: Thread, { at, also = [], take }: HandoverMenuOptions = {}): OpenMenu {
  const { shown } = thread;
  // One whose office ended this computer's pairing can be read about, and that is all: the office takes nothing from here.
  const asItCanBe = (handover: WaitingHandover): WaitingHandover => (waitsForPairing(shown, handover) ? { ...handover, here: false, rejectable: undefined } : handover);
  const model = createHandoverMenu(() => ({ waiting: waitingHandovers(shown).map(asItCanBe), fresh: isFresh(thread), rejected: shown.rejected, remindChoices: shown.remindChoices, taking: new Set(), rejecting: new Set() }));
  const kept: string[] = [];
  let isRemindedLater = false;
  // As it was drawn last: what waits may change meanwhile, and the choices with it.
  const draw = () => {
    const now = model.shown();
    if (!now) return null;
    const screen = handoverScreen(now, shown.rejected);
    // A question's choices are in an order of their own.
    if (now.view !== "actions") return screen;
    const isUnpaired = now.handover !== undefined && waitsForPairing(shown, now.handover);
    const items = inOrder(screen.items).filter(({ value }) => !isUnpaired || value !== "later");
    const detail = isUnpaired ? [...pairFirstLines(shown.pairings.get(now.handover!.server)?.url), ...screen.detail.slice(1)] : screen.detail;
    const title = now.handover ? screen.title.replace(menuTitle(now.handover), () => handoverTitle(now.handover!)) : screen.title;
    return withAlso({ ...screen, title, detail, items }, also);
  };
  const redraw = () => redrawList(thread, menu);
  const menu: OpenMenu = {
    leftText: HANDOVER_LEFT_TEXT,
    screen: draw,
    line: () => null,
    fill: () => undefined,
    isWayOut: (item) => !isAlso(item, also) && WAYS_OUT.includes((item as HandoverMenuItem).value),
    back: () => menu.close(),
    close() {
      model.close();
      redraw();
    },
    async pick(item, prompt) {
      if (isAlso(item, also)) {
        menu.close();
        return item.open(prompt);
      }
      const action = model.pick(item as HandoverMenuItem);
      isRemindedLater = action?.do === "remind";
      redraw();
      switch (action?.do) {
        case "take": {
          if (take) {
            take(action.handover);
            break;
          }
          const { code } = action.handover;
          return (await takeCommand(parts)(prompt, code)) ?? { to: "person", say: takeWithCommandText(code) };
        }
        case "open": {
          const why = await openPage(action.url);
          kept.push(why === null ? SUMMARY_OPENED_TEXT : summaryNotOpenedText(why));
          break;
        }
        case "reject":
          kept.push(await rejectHandover(parts, thread, action.id));
          break;
        case "remind":
          kept.push(await remindLater(parts, thread, action.id, action.choice));
          break;
        case "dismiss":
          shown.rejected = [];
          kept.push(REJECTIONS_DISMISSED_TEXT);
          redraw();
      }
      return null;
    },
    agentGoesOn: () => isRemindedLater,
    kept: () => kept.splice(0),
  };
  model.open();
  // One of its choices leads there; none does when that can't be done with this handover.
  const leads = at && model.shown()?.items.find(({ value }) => value === at);
  if (leads) model.pick(leads);
  return menu;
}
