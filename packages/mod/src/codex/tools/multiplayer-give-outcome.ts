// multiplayer_give_outcome: what became of a colleague's message, which the owner's agent says of every one
// (ADR 0014). Isoplan's app hears of it as it passes it on, and reminds the agent of one that has none
// (runner/multiplayer/unanswered.ts); it also checks that the owner said what the agent quotes.

import { randomUUID } from "node:crypto";
import { answeredLine, choseLine } from "../../hooks/multiplayer-notes.js";
import { outcomeIn, said } from "../../multiplayer/tool-arguments.js";
import { MULTIPLAYER_TOOLS } from "../../multiplayer/tool-schemas.js";
import { askOffice } from "../multiplayer/ask-office.js";
import { ownersOpen } from "../multiplayer/open-here.js";
import { ownersPoint } from "../multiplayer/owner-news.js";
import type { ModelTool } from "./model-tool.js";
import { inLeadsThread, refused } from "./owners-tool.js";

export const multiplayerGiveOutcome: ModelTool = (parts) => ({
  name: "multiplayer_give_outcome",
  ...MULTIPLAYER_TOOLS.multiplayer_give_outcome,
  run: (args, { callId, signal, ...of }) =>
    inLeadsThread(parts, of, async (thread) => {
      const point = ownersPoint(thread, said(args.point) ?? "");
      const fact = ownersOpen(thread.shown).find(({ id, state }) => state === "live" && (!point || id === point.multiplayer));
      if (!fact) return refused("That multiplayer session has ended, so its messages need no outcome now. Carry on.");
      const given = outcomeIn(args);
      if ("problem" in given) return refused(given.problem);
      const told = await askOffice(parts, thread, { do: "give-outcome", server: fact.server, key: callId ?? randomUUID(), ...given.request }, signal);
      if (told.failed) return refused(told.text);
      const { outcome, choice, ownerSaid } = given.request;
      if (outcome === "owner-chose") thread.toSay.push((point?.kind === "question" ? answeredLine : choseLine)(point?.from ?? fact.other, choice ?? ownerSaid!, told.held));
      return { text: told.text || (told.held ? `The office can't be reached now. ${fact.other} is told once it can. Carry on.` : `${fact.other} is told. Carry on.`) };
    }),
});
