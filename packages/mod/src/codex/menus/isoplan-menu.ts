// `$isoplan:menu`: Isoplan's menu in this session, which is the settings, as in Claude Code. With a
// handover waiting, or one of the person's own rejected, those come first and the settings are a choice
// among theirs: Claude Code has a key for them, and in Codex, once a session has had a prompt, a number
// alone may be meant for the agent.

import type { CodexParts } from "../parts.js";
import type { CommandDone } from "../prompt/commands.js";
import { waitingHandovers } from "../thread/shown.js";
import { handoverMenu } from "./handover-menu.js";
import { openSettings } from "./settings.js";
import { showMenu } from "./show-menu.js";
import { HANDOVER_LIST_TEXT } from "./text.js";

export const openIsoplanMenu =
  (parts: CodexParts): CommandDone =>
  async (prompt, args) => {
    const settings = openSettings(parts, "settings");
    const { thread } = prompt;
    if ((!waitingHandovers(thread.shown).length && !thread.shown.rejected.length) || (await prompt.typedBy()) === "program") return settings(prompt, args);
    return showMenu(parts, prompt, handoverMenu(parts, thread, { settings: (typed) => settings(typed, "") }), { inFooter: HANDOVER_LIST_TEXT });
  };
