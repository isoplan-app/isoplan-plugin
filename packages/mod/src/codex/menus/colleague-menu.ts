// The menu of the multiplayer session that a colleague's session is in (isoplan-app#530): how it stands,
// and ending it, which is asked about first, as one that ended can't be started again.

import { randomUUID } from "node:crypto";
import type { MultiplayerFact } from "@isoplan/protocol";
import { CLOSE_LABEL } from "../../band/handover-menu-text.js";
import type { MenuItem, MenuScreen } from "../../band/menu-screen.js";
import { endsOnceReachedLine, notEndedLine, readsLine } from "../../hooks/multiplayer-notes.js";
import { CONFIRM_END_LABEL, END_DETAIL, END_LABEL, endQuestion, KEEP_SESSION_LABEL } from "../../multiplayer/menu-words.js";
import type { PipeAnswer } from "../../pipe/pipe.js";
import { endedHere, setEndedHere } from "../ended-here.js";
import { theirs } from "../footer/flow.js";
import type { CodexParts } from "../parts.js";
import { endedText } from "../runner-link/ended-text.js";
import type { Shown } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";
import { isAlso, withAlso, type AlsoMenu } from "./also.js";
import { redrawList } from "./as-list.js";
import type { OpenMenu } from "./open-menu.js";
import { NOT_READY_TEXT } from "./text.js";

const LEFT_TEXT = "The multiplayer session goes on.";
const ENDING_TEXT = "Ending the multiplayer session…";
const COULDNT_END_TEXT = "Isoplan on this computer can't be reached. Try again in a moment, or end it on the floor.";

type InOffice = MultiplayerFact & { server: string };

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
      if (picked === confirm && fact) kept.push(await endIt(parts, thread, fact));
      return null;
    },
    kept: () => kept.splice(0),
  };
  return menu;
}

async function endIt({ askApp, config }: CodexParts, { shown, session, folder, settingsKey: personKey }: Thread, fact: InOffice): Promise<string> {
  if (personKey === null) return NOT_READY_TEXT;
  shown.doing = ENDING_TEXT;
  setEndedHere(shown, fact.id, "asked");
  try {
    const request = { do: "end", key: randomUUID(), personKey, server: fact.server, multiplayer: fact.id };
    const said = await askApp<PipeAnswer>({ type: "multiplayer", session, cwd: folder ?? "", request }, "answer", AbortSignal.timeout((await config()).codexMenuWaitSeconds * 1000));
    const told = typeof said === "string" ? { failed: true, text: COULDNT_END_TEXT } : said.answer;
    setEndedHere(shown, fact.id, told.failed ? null : "held" in told && told.held ? "held" : "ended");
    if (told.failed) return notEndedLine(fact, told.text);
    return "held" in told && told.held ? endsOnceReachedLine(fact) : endedText({ role: fact.role, other: fact.other });
  } finally {
    shown.doing = null;
  }
}
