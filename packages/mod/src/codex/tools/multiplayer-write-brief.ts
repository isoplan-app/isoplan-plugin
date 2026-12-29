// multiplayer_write_brief: the brief for someone whom the session's person invited on the floor. Isoplan's
// app asks the agent for it with a note (runner/multiplayer/owner-agent.ts).

import { randomUUID } from "node:crypto";
import { BRIEFED, briefIn, wrong } from "../../multiplayer/tool-arguments.js";
import { MULTIPLAYER_TOOLS } from "../../multiplayer/tool-schemas.js";
import { askOffice } from "../multiplayer/ask-office.js";
import { ownersOpen } from "../multiplayer/open-here.js";
import type { ModelTool } from "./model-tool.js";
import { inLeadsThread, refused } from "./owners-tool.js";

export const multiplayerWriteBrief: ModelTool = (parts) => ({
  name: "multiplayer_write_brief",
  ...MULTIPLAYER_TOOLS.multiplayer_write_brief,
  run: (args, { callId, signal, ...of }) =>
    inLeadsThread(parts, of, async (thread) => {
      const fact = ownersOpen(thread.shown).find(({ state }) => state === "writing");
      if (!fact) return refused("No brief is asked for now: it was written, or your person took the invitation back. Carry on.");
      const problem = wrong(args, BRIEFED);
      if (problem) return refused(problem);
      const told = await askOffice(parts, thread, { do: "write-brief", server: fact.server, key: callId ?? randomUUID(), multiplayer: fact.id, ...briefIn(args) }, signal);
      return told.failed ? refused(told.text) : { text: told.text || `${fact.other} is invited, with your brief. Carry on.` };
    }),
});
