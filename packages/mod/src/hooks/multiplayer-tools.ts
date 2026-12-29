// The tools a session's agent has for a multiplayer session (isoplan-app#530): multiplayer_invite, once
// its person runs /isoplan:multiplayer; multiplayer_write_brief, when they invited someone on the floor;
// multiplayer_give_outcome in the owner's session, and multiplayer_send_point in the colleague's, while it
// is live. A tool whose time is over, or hasn't come, says so when it is called.
//
// Claude Code gives a turn that a plugin starts the tools the last prompt of the person's own had, however
// long ago a tool was registered (seen in 2.1.358). A note that wakes the agent is such a turn, so a tool
// first registered with that note wouldn't be there to call. So the two an owner's agent may be woken for are
// registered when an office first says it can make this session multiplayer, behind ToolSearch, where they
// cost a session that never is one no more than their names; the notes say to load them. The others are
// registered when they are first needed, since a prompt of the person's comes before their use.
//
// The office enforces the rules; what is checked here is what needs this session. An invitation is its
// person's: it takes the permission their command gave, for one invitation, for someone they named there.
// And a message to the owner's agent is refused in a turn its person neither started nor spoke in, and once they
// were asked and chose to leave it (multiplayer-tell-choice.ts).

import type { MultiplayerPointKind } from "@isoplan/protocol";
import { BRIEFED, briefIn, LIMITS, outcomeIn, said, wrong } from "../multiplayer/tool-arguments.js";
import { MULTIPLAYER_TOOLS, type MultiplayerTool } from "../multiplayer/tool-schemas.js";
import type { Host, ToolCallInput, ToolCallResult } from "./host.js";
import { answeredLine, choseLine } from "./multiplayer-notes.js";
import { heldNotInvited, invitationHeld, invitedTo } from "./multiplayer-invited.js";
import { outcomeOnItsWay, pointSettled } from "./multiplayer-points.js";
import { sendRequest } from "./multiplayer-send.js";
import { factOf, key, known, liveAs, looksAtWorkOf, officesThatCan, points, type AgentNotes } from "./multiplayer-state.js";
import { choseNotToSend, isPersonsTurn } from "./multiplayer-turns.js";
import { namedFirst } from "./multiplayer-typed.js";

export { LIMITS };

// What the agent is woken for, which its tools must hold already.
const LOADED_BY_SEARCH: ReadonlySet<MultiplayerTool> = new Set(["multiplayer_write_brief", "multiplayer_give_outcome"]);

const added = new Map<MultiplayerTool, Promise<string | null>>(); // each tool's full name, once registered
const names = new Map<string, MultiplayerTool>();

/** Registers a tool, once: true when the agent has it, from this turn on when it is awaited before the turn's prompt goes in. One that failed is tried again the next time it is needed. */
export async function addMultiplayerTool($: Host, tool: MultiplayerTool): Promise<boolean> {
  let adding = added.get(tool);
  if (!adding) {
    adding = $.tool.register({ name: tool, ...MULTIPLAYER_TOOLS[tool], isDeferred: LOADED_BY_SEARCH.has(tool) }).then(
      (r) => (names.set(r.tool, tool), r.tool),
      () => {
        added.delete(tool);
        $.ui.log(`isoplan: the ${tool} tool couldn't be added`, { to: "debug" });
        return null;
      },
    );
    added.set(tool, adding);
  }
  return (await adding) !== null;
}

// What this session's person typed after /isoplan:multiplayer, until one invitation went out for it.
let permission: { typed: string; busy: boolean } | null = null;
// The same of one that waits on this computer until the office can be reached, and the key it was asked for with.
let held: { typed: string; key: string } | null = null;

export function allowInvitation(typed: string): void {
  permission = { typed, busy: false };
  held = null;
}
export function toolsForgotten(): void {
  permission = held = null;
}

/** The office refused the invitation of `key` once it could be reached: as with one refused at once, the permission is there again. */
export function heldInvitationRefused(key: string): void {
  heldNotInvited(key);
  if (held?.key === key) allowInvitation(held.typed);
}

/** Runs a call of one of these tools; null for any other tool. */
export function multiplayerToolCall($: Host, e: ToolCallInput, notes: AgentNotes): Promise<ToolCallResult> | null {
  switch (names.get(e.tool)) {
    case "multiplayer_invite":
      return inviteCalled($, e);
    case "multiplayer_write_brief":
      return briefCalled($, e, notes);
    case "multiplayer_give_outcome":
      return outcomeCalled($, e, notes);
    case "multiplayer_send_point":
      return pointCalled($, e);
    default:
      return null;
  }
}

const refused = (result: string): ToolCallResult => ({ result, isError: true });

async function inviteCalled($: Host, e: ToolCallInput): Promise<ToolCallResult> {
  const allowed = permission;
  if (!allowed) return refused("Only your person invites someone: they type /isoplan:multiplayer and the name, once for each invitation. Nobody was invited.");
  if (allowed.busy) return refused("That invitation is on its way already. Wait for its answer.");
  const problem = wrong(e, { person: { most: 200, required: true }, ...BRIEFED });
  if (problem) return refused(problem);
  const { person, view } = namedFirst(allowed.typed, said(e.person)!) ?? {};
  if (!person) return refused("Nobody was invited: `person` must be the name or email your person typed first after the command, spelled as they did. Call it again with that.");
  const servers = officesThatCan();
  if (!servers.length || !key()) return refused("This session isn't connected to an Isoplan office now, so nobody was invited. Your person can try again in a minute.");
  allowed.busy = true;
  try {
    const sent = await sendRequest($, { do: "invite", servers, key: e.tool_use_id, personKey: key(), person, ...(view && { view: view.slice(0, LIMITS.view).trim() }), ...briefIn(e) });
    if (!sent.ok) return refused(sent.text);
    if (permission === allowed) {
      permission = null;
      if (sent.held) held = { typed: allowed.typed, key: e.tool_use_id };
    }
    if (sent.held) invitationHeld($, person, e.tool_use_id);
    else invitedTo($, person);
    return { result: sent.text || "They are invited." };
  } finally {
    allowed.busy = false;
  }
}

async function briefCalled($: Host, e: ToolCallInput, notes: AgentNotes): Promise<ToolCallResult> {
  const fact = known().find((f) => f.role === "owner" && f.state === "writing");
  if (!fact) return refused("No brief is asked for now: it was written, or your person took the invitation back. Carry on.");
  const problem = wrong(e, BRIEFED);
  if (problem) return refused(problem);
  const sent = await sendRequest($, { do: "write-brief", server: fact.server, key: e.tool_use_id, multiplayer: fact.id, ...briefIn(e) });
  if (!sent.ok) return refused(sent.text);
  notes.drop((about) => about.note === "brief" && about.multiplayer === fact.id);
  return { result: sent.text || `${fact.other} is invited, with your brief. Carry on.` };
}

async function outcomeCalled($: Host, e: ToolCallInput, notes: AgentNotes): Promise<ToolCallResult> {
  const id = said(e.point) ?? "";
  const point = points.get(id);
  const fact = point ? factOf(point.point.multiplayer) : liveAs("owner");
  if (!fact || fact.role !== "owner" || fact.state !== "live") return refused("That multiplayer session has ended, so its messages need no outcome now. Carry on.");
  const given = outcomeIn(e);
  if ("problem" in given) return refused(given.problem);
  const sent = await sendRequest($, { do: "give-outcome", server: fact.server, key: e.tool_use_id, ...given.request });
  if (!sent.ok) {
    if (sent.settled) pointSettled(id, notes);
    return refused(sent.text);
  }
  if (sent.held) outcomeOnItsWay(id, notes);
  else pointSettled(id, notes);
  const { outcome, choice, ownerSaid } = given.request;
  if (outcome === "owner-chose") $.ui.log((point?.point.kind === "question" ? answeredLine : choseLine)(point?.point.from ?? fact.other, choice ?? ownerSaid!, sent.held));
  return { result: sent.text || (sent.held ? `The office can't be reached now. ${fact.other} is told once it can. Carry on.` : `${fact.other} is told. Carry on.`) };
}

const KINDS: readonly string[] = ["heads-up", "blocker", "different-approach", "question"] satisfies MultiplayerPointKind[];

async function pointCalled($: Host, e: ToolCallInput): Promise<ToolCallResult> {
  const fact = liveAs("colleague");
  if (!fact) return refused(`The multiplayer session${looksAtWorkOf() ? ` with ${looksAtWorkOf()}` : ""} isn't running now, so nothing can be sent. Tell your person so.`);
  if (!isPersonsTurn()) return refused("Ask your person first: this turn wasn't started by them. Put it to them with your question dialog, and send it only if they say yes.");
  if (choseNotToSend()) return refused("Nothing was sent: your person was asked, and chose to leave it. Carry on without sending it.");
  if (!KINDS.includes(e.kind as string)) return refused(`Give one of these as \`kind\`: ${KINDS.join(", ")}.`);
  const kind = e.kind as MultiplayerPointKind;
  const problem = wrong(e, { text: { most: LIMITS.words, required: true }, reason: { most: LIMITS.words, required: kind === "blocker" || kind === "different-approach" } });
  if (problem) return refused(problem);
  const about = said(e.about);
  if (about !== undefined && !/^mpp-[0-9a-f]+$/.test(about)) return refused("Nothing was sent. `about` is the id of a message of yours that was turned down: mpp- and letters. Leave it out for a new one.");
  const reason = said(e.reason);
  const sent = await sendRequest($, { do: "send-point", server: fact.server, key: e.tool_use_id, multiplayer: fact.id, kind, text: said(e.text)!, ...(reason && { reason }), ...(about && { about }) });
  return sent.ok ? { result: sent.text || `${fact.other}'s agent has it. Tell your person what you sent.` } : refused(sent.text);
}
