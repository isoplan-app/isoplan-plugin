// multiplayer_invite: invites the person that the session's own person named after `$isoplan:multiplayer`
// (codex/multiplayer/command.ts). The invitation is that person's: it takes the permission their command
// gave, for one invitation, for someone they named there. Codex lists the tool in every session, so one
// whose person never typed the command is told so.

import { randomUUID } from "node:crypto";
import { CLAUDE_CODE_WORDS, CODEX_WORDS } from "../../agent-words.js";
import { namedFirst } from "../../hooks/multiplayer-typed.js";
import { BRIEFED, briefIn, LIMITS, said, wrong } from "../../multiplayer/tool-arguments.js";
import { MULTIPLAYER_TOOLS } from "../../multiplayer/tool-schemas.js";
import { askOffice } from "../multiplayer/ask-office.js";
import { invitationHeld, invitationSent, permission } from "../multiplayer/invitation.js";
import { officesThatCan, whyNot } from "../multiplayer/why-not.js";
import type { ModelTool } from "./model-tool.js";
import { inLeadsThread, refused } from "./owners-tool.js";

const COMMAND = CODEX_WORDS.multiplayerCommand;
const NOT_ASKED = `Only your person invites someone: they type ${COMMAND} and the name, once for each invitation. Nobody was invited.`;
const { description, inputSchema } = MULTIPLAYER_TOOLS.multiplayer_invite;

/** An office hears of a session with its first prompt, and says a moment later whether it can make it multiplayer. */
const OFFICE_SAYS_MS = 20_000;

export const multiplayerInvite: ModelTool = (parts) => ({
  name: "multiplayer_invite",
  description: description.replaceAll(CLAUDE_CODE_WORDS.multiplayerCommand, COMMAND),
  inputSchema,
  run: (args, { callId, signal, ...of }) =>
    inLeadsThread(parts, of, async (thread) => {
      const allowed = permission(thread);
      if (!allowed) return refused(NOT_ASKED);
      if (allowed.busy) return refused("That invitation is on its way already. Wait for its answer.");
      const problem = wrong(args, { person: { most: 200, required: true }, ...BRIEFED });
      if (problem) return refused(problem);
      const { person, view } = namedFirst(allowed.typed, said(args.person)!) ?? {};
      if (!person) return refused("Nobody was invited: `person` must be the name or email your person typed first after the command, spelled as they did. Call it again with that.");
      allowed.busy = true;
      try {
        const why = await whyNot(thread, OFFICE_SAYS_MS, signal);
        if (why !== null) return refused(`Nobody was invited. ${why}`);
        const key = callId ?? randomUUID();
        const told = await askOffice(parts, thread, { do: "invite", servers: officesThatCan(thread), key, personKey: thread.settingsKey!, person, ...(view && { view: view.slice(0, LIMITS.view).trim() }), ...briefIn(args) }, signal);
        if (told.failed) return refused(told.text);
        if (told.held) invitationHeld(thread, allowed, person, key);
        else await invitationSent(thread, allowed, person);
        return { text: told.text || "They are invited." };
      } finally {
        allowed.busy = false;
      }
    }),
});
