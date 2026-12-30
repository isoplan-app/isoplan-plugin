// The menu of the multiplayer session that this session's person made of it (isoplan-app#530): how it stands,
// and ending it, which is asked about first, as one that ended can't be started again. An invitation nobody
// has answered is taken back at once: nothing is lost with it.

import { CLOSE_LABEL } from "../../band/handover-menu-text.js";
import type { MenuItem, MenuScreen } from "../../band/menu-screen.js";
import { endsOnceReachedLine, readsLine } from "../../hooks/multiplayer-notes.js";
import { unanswered } from "../../hooks/multiplayer-state.js";
import { CONFIRM_END_LABEL, END_DETAIL, END_LABEL, endQuestion, KEEP_SESSION_LABEL, TAKE_BACK_LABEL } from "../../multiplayer/menu-words.js";
import { endedHere } from "../ended-here.js";
import { theirs } from "../footer/flow.js";
import { endOne } from "../multiplayer/end-one.js";
import { ownersOpen, type InOffice } from "../multiplayer/open-here.js";
import type { CodexParts } from "../parts.js";
import type { Thread } from "../thread/thread.js";
import { isAlso, withAlso, type AlsoMenu } from "./also.js";
import { redrawList } from "./as-list.js";
import type { OpenMenu } from "./open-menu.js";

const LEFT_TEXT = "Nothing has changed.";

function detail(fact: InOffice, isHeld: boolean): string {
  if (isHeld) return endsOnceReachedLine(fact);
  switch (fact.state) {
    case "writing":
      return `Your agent is writing a short brief for ${fact.other}, who is invited with it.`;
    case "invited":
      return `${fact.other} is invited, and hasn't joined yet.`;
    case "starting":
      return `${fact.other} accepted, and their session is opening.`;
    default:
      return readsLine(fact);
  }
}

export function ownerMenu(parts: CodexParts, thread: Thread, also: readonly AlsoMenu[]): OpenMenu {
  const { shown } = thread;
  const item = (label: string): MenuItem => ({ label, settingChange: null });
  const [end, takeBack, close, keep, confirm] = [item(END_LABEL), item(TAKE_BACK_LABEL), item(CLOSE_LABEL), item(KEEP_SESSION_LABEL), item(CONFIRM_END_LABEL)];
  const kept: string[] = [];
  let view: "actions" | "end" | null = "actions";
  let hasEnded = false;

  function draw(): MenuScreen | null {
    const [one] = ownersOpen(shown);
    if (!view || !one) return null;
    const fact = { ...one, other: theirs(one.other, Infinity) };
    const isHeld = endedHere(shown, fact.id) === "held";
    const screen = { said: null, link: null, field: null };
    if (view === "end" && !isHeld) return { ...screen, title: endQuestion(fact.other), detail: [END_DETAIL], items: [keep, confirm] };
    return withAlso({ ...screen, title: `Multiplayer with ${fact.other}`, detail: [detail(fact, isHeld)], items: [...(isHeld ? [] : [unanswered(fact) ? takeBack : end]), close] }, also);
  }
  const to = (next: typeof view) => {
    view = next;
    redrawList(thread, menu);
  };
  const menu: OpenMenu = {
    leftText: LEFT_TEXT,
    screen: draw,
    line: () => null,
    fill: () => undefined,
    isWayOut: (picked) => picked === close || picked === keep,
    back: () => to(null),
    close: () => to(null),
    async pick(picked, prompt) {
      if (isAlso(picked, also)) {
        to(null);
        return picked.open(prompt);
      }
      const [fact] = ownersOpen(shown);
      if (picked === end || picked === keep) to(picked === end ? "end" : "actions");
      else to(null);
      hasEnded = (picked === confirm || picked === takeBack) && !!fact;
      if (hasEnded) kept.push(await endOne(parts, thread, fact!));
      return null;
    },
    agentGoesOn: () => hasEnded,
    kept: () => kept.splice(0),
  };
  return menu;
}
