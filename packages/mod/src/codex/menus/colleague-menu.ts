// The menu of the multiplayer session that a colleague's session is in (isoplan-app#530): how it stands,
// and ending it, which is asked about first, as one that ended can't be started again.

import { CLOSE_LABEL } from "../../band/handover-menu-text.js";
import type { MenuItem, MenuScreen } from "../../band/menu-screen.js";
import { readsLine } from "../../hooks/multiplayer-notes.js";
import { CONFIRM_END_LABEL, END_DETAIL, END_LABEL, endQuestion, KEEP_SESSION_LABEL } from "../../multiplayer/menu-words.js";
import { endedHere } from "../ended-here.js";
import { theirs } from "../footer/flow.js";
import { endOne } from "../multiplayer/end-one.js";
import type { InOffice } from "../multiplayer/open-here.js";
import type { CodexParts } from "../parts.js";
import type { Shown } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";
import { isAlso, withAlso, type AlsoMenu } from "./also.js";
import { redrawList } from "./as-list.js";
import type { OpenMenu } from "./open-menu.js";

const LEFT_TEXT = "The multiplayer session goes on.";

/** The live one this session is a colleague's part of, unless its person has ended it here. */
export const colleaguesLive = (shown: Shown): InOffice | null => {
  for (const [server, facts] of shown.multiplayer) for (const fact of facts) if (fact.role === "colleague" && fact.state !== "ended" && endedHere(shown, fact.id) === null) return { ...fact, server };
  return null;
};

export function colleagueMenu(parts: CodexParts, thread: Thread, also: readonly AlsoMenu[]): OpenMenu {
  const { shown } = thread;
  const end: MenuItem = { label: END_LABEL, settingChange: null };
  const close: MenuItem = { label: CLOSE_LABEL, settingChange: null };
  const keep: MenuItem = { label: KEEP_SESSION_LABEL, settingChange: null };
  const confirm: MenuItem = { label: CONFIRM_END_LABEL, settingChange: null };
  const kept: string[] = [];
  let view: "actions" | "end" | null = "actions";

  function draw(): MenuScreen | null {
    const fact = colleaguesLive(shown);
    if (!view || !fact) return null;
    const other = theirs(fact.other, Infinity);
    const screen = { said: null, link: null, field: null };
    if (view === "end") return { ...screen, title: endQuestion(other), detail: [END_DETAIL], items: [keep, confirm] };
    return withAlso({ ...screen, title: `Multiplayer with ${other}`, detail: [readsLine({ ...fact, other })], items: [end, close] }, also);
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
      const fact = colleaguesLive(shown);
      if (picked === end || picked === keep) to(picked === end ? "end" : "actions");
      else to(null);
      if (picked === confirm && fact) kept.push(await endOne(parts, thread, fact));
      return null;
    },
    kept: () => kept.splice(0),
  };
  return menu;
}
