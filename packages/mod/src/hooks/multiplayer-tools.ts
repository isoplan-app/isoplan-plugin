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

import type { MultiplayerChoice, MultiplayerPointKind } from "@isoplan/protocol";
import type { Host, ToolCallInput, ToolCallResult } from "./host.js";
import { answeredLine, choseLine } from "./multiplayer-notes.js";
import { heldNotInvited, invitationHeld, invitedTo } from "./multiplayer-invited.js";
import { outcomeOnItsWay, pointSettled } from "./multiplayer-points.js";
import { sendRequest } from "./multiplayer-send.js";
import { factOf, key, known, liveAs, looksAtWorkOf, officesThatCan, points, type AgentNotes } from "./multiplayer-state.js";
import { choseNotToSend, isPersonsTurn } from "./multiplayer-turns.js";
import { namedFirst } from "./multiplayer-typed.js";

// The contract's limits (@isoplan/protocol multiplayer-sessions.ts), written out since this module takes only its types into Claude Code; a test holds them to it.
export const LIMITS = { view: 500, title: 40, summary: 300, brief: 8000, words: 1500, choices: 4, choiceLabel: 100, choiceDescription: 500 } as const;

export type MultiplayerTool = "multiplayer_invite" | "multiplayer_write_brief" | "multiplayer_give_outcome" | "multiplayer_send_point";

const text = (description: string, maxLength: number) => ({ type: "string", description, maxLength });
const TITLE = text('One to four plain words naming the work, with no jargon, such as "Refund button".', LIMITS.title);
const SUMMARY = text("One or two plain sentences for them to read: what the work is and what a view is wanted on. No file paths, no jargon.", LIMITS.summary);
const BRIEF = text("For their agent: what the work is for, what is decided and why, what is still open, the files and decisions that matter (by path and line, not pasted), and what the view is wanted on. Never a password or a key.", LIMITS.brief);

const TOOLS: Record<MultiplayerTool, { description: string; inputSchema: Record<string, unknown> }> = {
  multiplayer_invite: {
    description:
      "Invite the person your person named in /isoplan:multiplayer into this session (through Isoplan): they look at this work in a session of their own, and their agent sends you their view while you work. It works once for each time your person runs that command, and only for the person they named there. Call it only when that command asks you to.",
    inputSchema: {
      type: "object",
      properties: { person: { type: "string", description: "The name or email your person typed first after the command, as they spelled it, and nothing after it: for `Sam's view on refunds`, Sam.", maxLength: 200 }, title: TITLE, summary: SUMMARY, brief: BRIEF },
      required: ["person", "title", "summary", "brief"],
    },
  },
  multiplayer_write_brief: {
    description: "Write the brief a colleague's agent starts from, for the multiplayer session your person is making of this one on the Isoplan floor. Call it once when an Isoplan note asks for it.",
    inputSchema: { type: "object", properties: { title: TITLE, summary: SUMMARY, brief: BRIEF }, required: ["title", "summary", "brief"] },
  },
  multiplayer_give_outcome: {
    description: [
      "Say what became of a message a colleague sent you in a multiplayer session. Every message gets an outcome, and what each may have depends on its kind:",
      '- "Be aware of this" (heads-up): used, with how you took it into account; or turned-down, with why.',
      '- "You can\'t do that" (blocker): used, only with `proof`, the reason checked by your own reading or commands, and what you changed as `words`; add 2 to 4 `choices` when there are several ways to replace your approach, and your person chooses. turned-down, with what you checked and why it doesn\'t hold. owner-chooses, when the reason can\'t be checked.',
      '- "I\'d do it differently" (different-approach): only owner-chooses, with what you do now and why in a sentence or two. Change nothing until your person has chosen.',
      "- A question: answered, with the answer; or asking-owner, when only your person can answer.",
      "Once your person tells you here what they want on one that waits for them: owner-chose, with their exact words as `owner_said`, and as `choice` the label of the option they took, word for word: saying no to a change takes the one that carries on as now. Leave `choice` out only when they want something none of the options is. Isoplan checks that they said it in this session.",
      "Write `words` for people: plain sentences, no jargon. Never a password or a key.",
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: {
        point: { type: "string", description: "The message's id, from the Isoplan note: mpp- and letters." },
        outcome: { type: "string", enum: ["used", "turned-down", "owner-chooses", "answered", "asking-owner", "owner-chose"] },
        words: text("How it was used, why it was turned down, what you do now, or the answer, in a few plain sentences for people.", LIMITS.words),
        proof: text("With a blocker you used: what you read or ran that proved its reason.", LIMITS.words),
        choices: {
          type: "array",
          minItems: 2,
          maxItems: LIMITS.choices,
          description: "Only with a blocker you used, when there are several ways to replace your approach: your person chooses.",
          items: { type: "object", properties: { label: text("A few plain words naming it, each its own.", LIMITS.choiceLabel), description: text("A sentence on what it is.", LIMITS.choiceDescription) }, required: ["label", "description"] },
        },
        choice: text("Only with owner-chose: the label of the option your person took, word for word, as the Isoplan note or the tool's answer lists it. None only when they want something none of them is, which `words` says.", LIMITS.choiceLabel),
        owner_said: text("Only with owner-chose: your person's own words, exactly as they wrote them or picked them here.", LIMITS.words),
      },
      required: ["point", "outcome", "words"],
    },
  },
  multiplayer_send_point: {
    description: [
      "Send one message to the agent of the person whose work this session looks at. Send only what your person said, or what you put to them and they agreed to, in one to three plain sentences in their meaning, adding nothing they didn't say. Four kinds:",
      "- heads-up: something to know and take into account.",
      "- blocker: the current approach can't work or would break something, for a `reason` that can be checked in the code or by running it.",
      "- different-approach: it would work, but your person would do it another way, with their `reason`. The other person chooses.",
      "- question: something only the other person or their agent can answer.",
      "Then tell your person what you sent. What became of it comes to you as a note. Never put a password or a key in one.",
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["heads-up", "blocker", "different-approach", "question"] },
        text: text("The message, in one to three plain sentences.", LIMITS.words),
        reason: text("Why. A blocker and a different approach need it.", LIMITS.words),
        about: { type: "string", description: "Only when it answers a message of yours that was turned down: that message's id." },
      },
      required: ["kind", "text"],
    },
  },
};

// What the agent is woken for, which its tools must hold already.
const LOADED_BY_SEARCH: ReadonlySet<MultiplayerTool> = new Set(["multiplayer_write_brief", "multiplayer_give_outcome"]);

const added = new Map<MultiplayerTool, Promise<string | null>>(); // each tool's full name, once registered
const names = new Map<string, MultiplayerTool>();

/** Registers a tool, once: true when the agent has it, from this turn on when it is awaited before the turn's prompt goes in. One that failed is tried again the next time it is needed. */
export async function addMultiplayerTool($: Host, tool: MultiplayerTool): Promise<boolean> {
  let adding = added.get(tool);
  if (!adding) {
    adding = $.tool.register({ name: tool, ...TOOLS[tool], isDeferred: LOADED_BY_SEARCH.has(tool) }).then(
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

// A text argument: trimmed, undefined when it is empty or none.
const said = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

// What a set of text arguments lacks or has too much of, for the agent to put right; null when nothing.
function wrong(e: ToolCallInput, fields: Record<string, { most: number; required?: boolean }>): string | null {
  const problems = Object.entries(fields).flatMap(([name, { most, required }]) => {
    const v = said(e[name]);
    if (v === undefined) return required ? [`\`${name}\` is missing.`] : [];
    return v.length > most ? [`\`${name}\` is ${v.length} characters; at most ${most} go in.`] : [];
  });
  return problems.length ? `Nothing was sent. ${problems.join(" ")} Put that right and call it again.` : null;
}

const BRIEFED = { title: { most: LIMITS.title, required: true }, summary: { most: LIMITS.summary, required: true }, brief: { most: LIMITS.brief, required: true } };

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
    const sent = await sendRequest($, { do: "invite", servers, key: e.tool_use_id, personKey: key(), person, ...(view && { view: view.slice(0, LIMITS.view).trim() }), title: said(e.title)!, summary: said(e.summary)!, brief: said(e.brief)! });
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
  const sent = await sendRequest($, { do: "write-brief", server: fact.server, key: e.tool_use_id, multiplayer: fact.id, title: said(e.title)!, summary: said(e.summary)!, brief: said(e.brief)! });
  if (!sent.ok) return refused(sent.text);
  notes.drop((about) => about.note === "brief" && about.multiplayer === fact.id);
  return { result: sent.text || `${fact.other} is invited, with your brief. Carry on.` };
}

type Outcome = "used" | "turned-down" | "owner-chooses" | "answered" | "asking-owner" | "owner-chose";
const OUTCOMES: readonly string[] = ["used", "turned-down", "owner-chooses", "answered", "asking-owner", "owner-chose"] satisfies Outcome[];

async function outcomeCalled($: Host, e: ToolCallInput, notes: AgentNotes): Promise<ToolCallResult> {
  const id = said(e.point) ?? "";
  const point = points.get(id);
  const fact = point ? factOf(point.point.multiplayer) : liveAs("owner");
  if (!fact || fact.role !== "owner" || fact.state !== "live") return refused("That multiplayer session has ended, so its messages need no outcome now. Carry on.");
  if (!/^mpp-[0-9a-f]+$/.test(id)) return refused("Give the message's id as `point`, as the Isoplan note has it: mpp- and letters.");
  if (!OUTCOMES.includes(e.outcome as string)) return refused(`Give one of these as \`outcome\`: ${OUTCOMES.join(", ")}.`);
  const outcome = e.outcome as Outcome;
  const problem = wrong(e, { words: { most: LIMITS.words, required: true }, proof: { most: LIMITS.words }, choice: { most: LIMITS.choiceLabel }, owner_said: { most: LIMITS.words, required: outcome === "owner-chose" } });
  if (problem) return refused(problem);
  const choices = choicesOf(e.choices);
  if (typeof choices === "string") return refused(choices);
  if (choices && outcome !== "used") return refused("Nothing was sent. `choices` go only with a blocker whose reason you proved, with the outcome used.");
  const owner = outcome === "owner-chose";
  if (!owner && (said(e.owner_said) || said(e.choice))) return refused("Nothing was sent. `owner_said` and `choice` go only with the outcome owner-chose, once your person has said here what they want.");
  const proof = said(e.proof);
  const choice = said(e.choice);
  const words = said(e.words)!;
  const sent = await sendRequest($, { do: "give-outcome", server: fact.server, key: e.tool_use_id, point: id, outcome, words, ...(proof && { proof }), ...(choices && { choices }), ...(choice && { choice }), ...(owner && { ownerSaid: said(e.owner_said)! }) });
  if (!sent.ok) {
    if (sent.settled) pointSettled(id, notes);
    return refused(sent.text);
  }
  if (sent.held) outcomeOnItsWay(id, notes);
  else pointSettled(id, notes);
  if (owner) $.ui.log((point?.point.kind === "question" ? answeredLine : choseLine)(point?.point.from ?? fact.other, choice ?? said(e.owner_said)!, sent.held));
  return { result: sent.text || (sent.held ? `The office can't be reached now. ${fact.other} is told once it can. Carry on.` : `${fact.other} is told. Carry on.`) };
}

// The choices a proven blocker leaves, or what is wrong with them.
function choicesOf(v: unknown): MultiplayerChoice[] | undefined | string {
  if (v === undefined || v === null || (Array.isArray(v) && !v.length)) return undefined;
  const all = Array.isArray(v) ? v.map((c) => ({ label: said((c as MultiplayerChoice | null)?.label), description: said((c as MultiplayerChoice | null)?.description) })) : [];
  const good = all.filter((c): c is MultiplayerChoice => !!c.label && !!c.description && c.label.length <= LIMITS.choiceLabel && c.description.length <= LIMITS.choiceDescription);
  if (good.length !== all.length || all.length < 2 || all.length > LIMITS.choices || new Set(good.map((c) => c.label)).size !== all.length)
    return `Nothing was sent. Give 2 to ${LIMITS.choices} \`choices\`, each with a label of its own of at most ${LIMITS.choiceLabel} characters and a description of at most ${LIMITS.choiceDescription}.`;
  return good;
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
