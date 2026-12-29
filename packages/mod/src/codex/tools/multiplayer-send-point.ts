// multiplayer_send_point: sends the owner's agent what this session's person said, or agreed to say, in the
// multiplayer session they joined here. In a turn they neither began nor typed into, which Isoplan starts
// for news of an earlier message, the agent is to ask them first.

import { randomUUID } from "node:crypto";
import { pointIn } from "../../multiplayer/point-arguments.js";
import { MULTIPLAYER_TOOLS } from "../../multiplayer/tool-schemas.js";
import { colleaguesLive } from "../menus/colleague-menu.js";
import { askOffice } from "../multiplayer/ask-office.js";
import { whyNot } from "../multiplayer/why-not.js";
import { isPersonsTurn } from "../prompt/persons-turn.js";
import type { ModelTool } from "./model-tool.js";
import { inLeadsThread, refused } from "./owners-tool.js";

/** An office says how a session stands a moment after it was opened again. */
const OFFICE_SAYS_MS = 20_000;

export const multiplayerSendPoint: ModelTool = (parts) => ({
  name: "multiplayer_send_point",
  ...MULTIPLAYER_TOOLS.multiplayer_send_point,
  run: (args, { callId, signal, ...of }) =>
    inLeadsThread(parts, of, async (thread) => {
      const { shown } = thread;
      if (shown.colleagueOf !== null && !shown.multiplayer.size) await whyNot(thread, OFFICE_SAYS_MS, signal);
      const fact = colleaguesLive(shown);
      if (!fact) return refused(`The multiplayer session${shown.colleagueOf ? ` with ${shown.colleagueOf}` : ""} isn't running now, so nothing can be sent. Tell your person so.`);
      if (!(await isPersonsTurn(thread))) return refused("Ask your person first: this turn wasn't started by them. Put it to them in your answer, and send it only once they say yes.");
      const point = pointIn(args);
      if ("problem" in point) return refused(point.problem);
      const told = await askOffice(parts, thread, { do: "send-point", server: fact.server, key: callId ?? randomUUID(), multiplayer: fact.id, ...point.request }, signal);
      return told.failed ? refused(told.text) : { text: told.text || `${fact.other}'s agent has it. Tell your person what you sent.` };
    }),
});
