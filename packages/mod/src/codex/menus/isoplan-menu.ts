// `$isoplan:menu`: Isoplan's menu in this session, which is the settings, as in Claude Code. What is about
// the person's work with others comes first, and the settings are a choice among theirs: the multiplayer
// session this one is on its way into, or is in, then an invitation to one, as someone is waiting, then a handover that waits, or
// one of the person's own that was rejected. Claude Code has a key for each, and in Codex, once a session
// has had a prompt, a number alone may be meant for the agent.

import { SETTINGS_TITLE } from "../../settings/menu/text.js";
import { waitingInvitations } from "../footer/offered-invitation.js";
import { isJoining } from "../join/join-for-person.js";
import { ownersOpen } from "../multiplayer/open-here.js";
import type { CodexParts } from "../parts.js";
import type { CommandDone } from "../prompt/commands.js";
import type { PersonsPrompt, Used } from "../prompt/step.js";
import { waitingHandovers } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";
import { alsoMenu, type AlsoMenu } from "./also.js";
import { colleagueMenu, colleaguesLive } from "./colleague-menu.js";
import { handoverMenu } from "./handover-menu.js";
import { invitationMenu } from "./invitation-menu.js";
import { allNoticesCame } from "./notices-came.js";
import { joiningMenu } from "./joining-menu.js";
import type { OpenMenu } from "./open-menu.js";
import { ownerMenu } from "./owner-menu.js";
import { openSettings } from "./settings.js";
import { showMenu } from "./show-menu.js";
import { HANDOVER_LIST_TEXT, HANDOVERS_LABEL } from "./text.js";

const INVITATIONS_LABEL = "Multiplayer invitations";

interface AboutWork {
  label: string;
  isThere(thread: Thread): boolean;
  menu(parts: CodexParts, thread: Thread, also: readonly AlsoMenu[]): OpenMenu;
}

/** The first that is there opens, with those after it as choices. */
const ABOUT_WORK: AboutWork[] = [
  { label: "", isThere: isJoining, menu: joiningMenu },
  { label: "", isThere: ({ shown }) => colleaguesLive(shown) !== null, menu: colleagueMenu },
  { label: "", isThere: ({ shown }) => ownersOpen(shown).length > 0, menu: ownerMenu },
  { label: INVITATIONS_LABEL, isThere: (thread) => waitingInvitations(thread).length > 0, menu: (parts, thread, also) => invitationMenu(parts, thread, { also }) },
  { label: HANDOVERS_LABEL, isThere: ({ shown }) => waitingHandovers(shown).length > 0 || shown.rejected.length > 0, menu: (parts, thread, also) => handoverMenu(parts, thread, { also }) },
];

export const openIsoplanMenu =
  (parts: CodexParts): CommandDone =>
  async (prompt, args) => {
    const settings = openSettings(parts, "settings");
    const { thread } = prompt;
    const { codexFirstPromptWaitSeconds } = await parts.config();
    await allNoticesCame(thread, codexFirstPromptWaitSeconds * 1000, prompt.signal);
    // Nothing else is begun in a session that is about to be a colleague's.
    const there = isJoining(thread) ? ABOUT_WORK.slice(0, 1) : ABOUT_WORK.filter(({ isThere }) => isThere(thread));
    if (!there.length || (await prompt.typedBy()) === "program") return settings(prompt, args);
    const show = (typed: PersonsPrompt, [first, ...others]: AboutWork[]): Promise<Used> =>
      showMenu(parts, typed, first!.menu(parts, thread, [...others.map((other, i) => alsoMenu(other.label, (next) => show(next, others.slice(i)))), alsoMenu(SETTINGS_TITLE, async (next) => settings(next, ""))]), { inFooter: HANDOVER_LIST_TEXT });
    return show(prompt, there);
  };
