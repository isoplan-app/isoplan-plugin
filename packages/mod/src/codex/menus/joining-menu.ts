// The menu while this session is on its way into a multiplayer session whose office hasn't answered yet
// (join/): how that stands, and giving it up.

import { CLOSE_LABEL } from "../../band/handover-menu-text.js";
import type { MenuItem, MenuScreen } from "../../band/menu-screen.js";
import { howJoiningStands } from "../join/join-for-person.js";
import { stopText } from "../multiplayer/command.js";
import { joiningText } from "../footer/doing-line.js";
import type { CodexParts } from "../parts.js";
import type { Thread } from "../thread/thread.js";
import { isAlso, withAlso, type AlsoMenu } from "./also.js";
import { redrawList } from "./as-list.js";
import type { OpenMenu } from "./open-menu.js";

const LEFT_TEXT = "Isoplan goes on trying to join.";
const STOP_LABEL = "Stop trying";

export function joiningMenu(parts: CodexParts, thread: Thread, also: readonly AlsoMenu[]): OpenMenu {
  const stop: MenuItem = { label: STOP_LABEL, settingChange: null };
  const close: MenuItem = { label: CLOSE_LABEL, settingChange: null };
  const kept: string[] = [];
  let isOpen = true;
  let hasStopped = false;

  const shut = () => {
    isOpen = false;
    redrawList(thread, menu);
  };
  function draw(): MenuScreen | null {
    const { joining } = thread.shown;
    const stands = howJoiningStands(thread);
    if (!isOpen || !joining || stands === null) return null;
    return withAlso({ said: null, link: null, field: null, title: joiningText(joining.from), detail: [stands], items: [stop, close] }, also);
  }
  const menu: OpenMenu = {
    leftText: LEFT_TEXT,
    screen: draw,
    line: () => null,
    fill: () => undefined,
    isWayOut: (picked) => picked === close,
    back: shut,
    close: shut,
    async pick(picked, prompt) {
      shut();
      if (isAlso(picked, also)) return picked.open(prompt);
      hasStopped = picked === stop;
      if (hasStopped) kept.push(await stopText(parts, thread));
      return null;
    },
    agentGoesOn: () => hasStopped,
    kept: () => kept.splice(0),
  };
  return menu;
}
