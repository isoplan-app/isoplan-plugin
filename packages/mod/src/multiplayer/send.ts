// A request about a multiplayer session (request.ts), as the runner carries it out when the hooks
// module's script asks through its pipe (isoplan-app#530; main.ts, src/pipe/server.ts):
//
// 1. One only the session's person may make is taken only when the pipe saw the session's key.
// 2. Every string in it is checked for secrets, whichever field it is in; one that matches sends nothing.
// 3. It is made into its message and checked against the protocol here, since an office closes the
//    connection of a session whose message it can't read: too long a title is told in words instead.
// 4. It goes on a short link of its own as this session, as a question to the lead does (ask/lead.ts),
//    and the office's answer is put in words (answer-text.ts). While the office can't be reached it is
//    held and sent again under the same key (runner/outbox.ts): an invitation only once the session's own link
//    is back too, since an office that started again takes none for a session it doesn't hold yet.
// 5. An end, which has to hold whatever happens to the office or this runner, is ends.ts's.
//
// An answer to an invitation goes on the runner's own link instead (invitations.ts, and
// join-from-session.ts for one that joins in the session that asks), and the word that the agent was shown
// a message on the session's (in-sessions.ts).

import os from "node:os";
import path from "node:path";
import {
  MultiplayerBriefMessageSchema,
  MultiplayerEndMessageSchema,
  MultiplayerGiveOutcomeMessageSchema,
  MultiplayerInvitationAnswerMessageSchema,
  MultiplayerInviteMessageSchema,
  MultiplayerPointShownMessageSchema,
  MultiplayerSendPointMessageSchema,
  PROTOCOL_VERSION,
  type MultiplayerAnswerMessage,
} from "@isoplan/protocol";
import type { Source } from "@isoplan/protocol/session-id";
import { agentWords } from "../agent-words.js";
import { askIn, CONNECT_MS, hello, machinePairing } from "../ask/machine.js";
import { loadConfig } from "../data-layer/config.js";
import { claudePaths } from "../data-layer/identity.js";
import { nodeIo } from "../data-layer/io.js";
import { openSideLink, type SideLink } from "../handoff/connection.js";
import { notTaken } from "../handoff/offices-here.js";
import type { Told } from "../pipe/pipe.js";
import type { Outbox, Sent } from "../runner/outbox.js";
import { HELD_FOR_ITS_PERSON, type HeldKind } from "../task/text.js";
import { forItsPerson, notSentText, OFFICE_NEEDS_UPDATING, OWNER_DIDNT_SAY, personOnlyText, POINT_NOT_HERE, secretText, takenText, unreachableText } from "./answer-text.js";
import type { Ends } from "./ends.js";
import type { SessionsMultiplayer } from "./in-sessions.js";
import type { Invitations } from "./invitations.js";
import type { JoiningSession } from "./join-from-session.js";
import type { AskedInSession, MultiplayerRequest } from "./request.js";

const ANSWER_MS = 20000;

/** The office's code for a name it knows nobody by: the next office may (multiplayer-people.ts there). */
export const UNKNOWN_PERSON = "unknown-person";

type Keyed = Exclude<Extract<MultiplayerRequest, { key: string }>, { do: "end" }>;
type Message = Parameters<SideLink["send"]>[0];

export interface MultiplayerRequestsOptions {
  /** The folder with config.json (the runner's copy). */
  appDir: string;
  /** The name of the secret pattern the text matches, or null. */
  scan(text: string): Promise<string | null>;
  outbox: Pick<Outbox, "send">;
  sessions: Pick<SessionsMultiplayer, "ownerSaid" | "shown" | "awaitsOffice">;
  ends: Pick<Ends, "end">;
  invitations: {
    answer(server: string, a: Parameters<Invitations["answer"]>[1] & { from?: JoiningSession; again?: true }): Told | Promise<Told>;
    /** Gives up on an accept that joins in the session that asks. */
    stopJoining?(about: { server: string; multiplayer: string } & JoiningSession): void;
  };
  /** The coding agent a session runs in, by its bare id: Claude Code's by default. */
  sourceOf?(session: string): Source;
  /** Sends one message to one office as the session and gives its answer; by default on a link of its own. */
  exchange?: typeof exchange;
}

/** Carries out a request; `keyed`: it came with the key only the session's registered hooks module has. */
export function createMultiplayerRequests(o: MultiplayerRequestsOptions): (request: AskedInSession, keyed: boolean) => Promise<Told> {
  const send = o.exchange ?? exchange;
  return async ({ session, cwd, request }, keyed) => {
    const doing = request.do;
    // Known now: a request held for its office may outlast the session's window.
    const source = o.sourceOf?.(session) ?? "claude-code";
    if ((doing === "invite" || forItsPerson(doing)) && !keyed) return { text: personOnlyText(source), failed: true };
    if (doing === "stop-joining") {
      o.invitations.stopJoining?.({ server: request.server, multiplayer: request.multiplayer, source, session, cwd });
      return { text: "" };
    }
    if (doing === "invite" && !request.servers?.length) return { text: OFFICE_NEEDS_UPDATING, failed: true };
    for (const [field, text] of stringsOf(request)) {
      const pattern = await o.scan(text);
      if (pattern !== null) return { text: secretText(doing, field, pattern), failed: true };
    }
    const checked = messageOf(request);
    if ("problem" in checked) return { text: notSentText(doing, checked.problem), failed: true };
    if (doing === "point-shown") {
      // Lost while the link is down, the office sends the message again, and the hooks module says so again.
      o.sessions.shown(session, request.server, request.point, request.revision);
      return { text: "" };
    }
    if (doing === "answer-invitation") return o.invitations.answer(request.server, request.here ? { ...request, from: { source, session, cwd } } : request);
    if (doing === "give-outcome" && request.outcome === "owner-chose") {
      const really = await o.sessions.ownerSaid(session, request.server, request.point, request.ownerSaid!);
      if (really !== true) return { text: notSentText(doing, really === null ? POINT_NOT_HERE : OWNER_DIDNT_SAY), failed: true };
    }
    if (doing === "end") return o.ends.end({ source, session, cwd, server: request.server, multiplayer: request.multiplayer, key: request.key });
    // The office tells an owner's session nothing of an outcome its own agent gave, so one that waited here is said to have arrived.
    let personDecides: string | undefined;
    let waited = false; // an earlier try couldn't reach the office
    const taken = doing === "give-outcome" ? () => ({ type: "multiplayer-outcome-taken" as const, point: request.point, ...(personDecides !== undefined && { text: personDecides }) }) : undefined;
    return o.outbox.send(HELD_AS[doing], session, () => sendTo(doing === "invite" ? request.servers : [request.server]), {
      ...(doing === "give-outcome" ? { about: { point: request.point }, ...(itsPersonDecides(request) && { then: HELD_FOR_ITS_PERSON }) } : doing === "invite" && { about: { key: request.key } }),
      ...(taken && { taken }),
    });

    // The first office that knows the person an invitation names; any other request has one office. Only
    // an office that says it knows nobody by that name passes it on to the next: after any other failure the
    // person may well be in this one, and the next may have someone else of that name.
    async function sendTo(servers: readonly string[]): Promise<Sent> {
      let last: Sent = { text: unreachableText(doing, "no office was named."), failed: true };
      for (const server of servers) {
        if (waited && doing === "invite" && o.sessions.awaitsOffice(session, server)) return { text: unreachableText(doing, "this session isn't connected to it yet."), failed: true, offline: true };
        const answer = await send({ server, source, session, cwd, appDir: o.appDir, message: (checked as { message: Message }).message, key: (request as Keyed).key });
        if ("why" in answer) {
          waited ||= !!answer.offline;
          return { text: unreachableText(doing, answer.why), failed: true, ...(answer.offline && { offline: true as const }) };
        }
        if (answer.ok) {
          const text = takenText(request, answer);
          if (answer.point?.state === "waiting-for-owner") personDecides = text;
          return { text };
        }
        // The message as it stands: one that isn't waiting for an outcome is owed none, whatever this one was refused for.
        last = { text: notSentText(doing, answer.instead!), failed: true, ...(doing === "give-outcome" && answer.point && answer.point.state !== "sent" && { settled: true as const }) };
        if (answer.code !== UNKNOWN_PERSON) return last;
      }
      return last;
    }
  };
}

const HELD_AS: Record<Keyed["do"], HeldKind> = { invite: "invitation", "write-brief": "brief", "send-point": "message", "give-outcome": "outcome" };

/** Whether an outcome puts the message to the agent's person: a question for them, or a choice, one between ways to replace what a proven blocker stops included. */
const itsPersonDecides = ({ outcome, choices }: Extract<MultiplayerRequest, { do: "give-outcome" }>) => outcome === "owner-chooses" || outcome === "asking-owner" || (outcome === "used" && !!choices?.length);

// Isoplan's own words in a request: which office, what to do, and the key that proves whose it is.
const NOT_WORDS = new Set(["do", "server", "servers", "personKey"]);

/** Every string in a request with where it is, found by walking it, so a field added later is checked too. */
export function stringsOf(request: object): [field: string, text: string][] {
  const walk = (value: unknown, at: string[]): [string, string][] =>
    typeof value === "string" ? [[at.join(" "), value]] : value && typeof value === "object" ? Object.entries(value).flatMap(([key, v]) => walk(v, [...at, Array.isArray(value) ? String(Number(key) + 1) : inWords(key)])) : [];
  return Object.entries(request).flatMap(([key, value]) => (NOT_WORDS.has(key) ? [] : walk(value, [inWords(key)])));
}

const FIELD_WORDS: Record<string, string> = { ownerSaid: "owner's words" };
const inWords = (field: string) => FIELD_WORDS[field] ?? field;

/** The request's message, checked against the protocol; `problem` says what to put right. */
function messageOf(request: Exclude<MultiplayerRequest, { do: "stop-joining" }>): { message: Message } | { problem: string } {
  const base = { v: PROTOCOL_VERSION };
  const { schema, fields } = (() => {
    switch (request.do) {
      case "invite": {
        const { key, person, view, title, summary, brief } = request;
        return { schema: MultiplayerInviteMessageSchema, fields: { type: "multiplayer-invite", key, person, view: view?.trim() || undefined, title, summary, brief } };
      }
      case "write-brief": {
        const { key, multiplayer, title, summary, brief } = request;
        return { schema: MultiplayerBriefMessageSchema, fields: { type: "multiplayer-brief", key, multiplayer, title, summary, brief } };
      }
      case "send-point": {
        const { key, multiplayer, kind, text, reason, about } = request;
        return { schema: MultiplayerSendPointMessageSchema, fields: { type: "multiplayer-send-point", key, multiplayer, kind, text, reason, about } };
      }
      case "give-outcome": {
        const { key, point, outcome, words, proof, choices, choice, ownerSaid } = request;
        return { schema: MultiplayerGiveOutcomeMessageSchema, fields: { type: "multiplayer-give-outcome", key, point, outcome, words, proof, choices, choice, ownerSaid } };
      }
      case "point-shown":
        return { schema: MultiplayerPointShownMessageSchema, fields: { type: "multiplayer-point-shown", point: request.point, revision: request.revision } };
      case "end":
        return { schema: MultiplayerEndMessageSchema, fields: { type: "multiplayer-end", key: request.key, multiplayer: request.multiplayer } };
      case "answer-invitation":
        return { schema: MultiplayerInvitationAnswerMessageSchema, fields: { type: "multiplayer-invitation-answer", multiplayer: request.multiplayer, answer: request.answer, place: request.place } };
    }
  })();
  const parsed = schema.safeParse(Object.fromEntries(Object.entries({ ...base, ...fields }).filter(([, value]) => value !== undefined)));
  if (parsed.success) return { message: parsed.data as Message };
  const issue = parsed.error.issues[0]!;
  const field = issue.path.map((p) => (typeof p === "number" ? String(p + 1) : inWords(String(p)))).join(" ");
  // A field may be one thing or many, the title or the words, so none of these has a verb for it.
  if (issue.code === "too_big") return { problem: Array.isArray(at(fields, issue.path)) ? `Give at most ${issue.maximum} ${field}.` : `Keep the ${field} to ${issue.maximum} characters.` };
  if (issue.code === "too_small") return { problem: issue.origin === "array" ? `Give at least ${issue.minimum} ${field}, or none.` : `There is nothing in the ${field}.` };
  if (issue.code === "custom") return { problem: `Put right the ${field}: ${issue.message}.` };
  return { problem: at(fields, issue.path) === undefined ? `Give the ${field}.` : `Isoplan can't send the ${field} as given.` };
}

const at = (value: unknown, path: readonly PropertyKey[]): unknown => path.reduce<unknown>((v, key) => (v as Record<PropertyKey, unknown> | undefined)?.[key], value);

export interface Exchange {
  server: string;
  /** The coding agent the session runs in: Claude Code unless it says. */
  source?: Source;
  session: string;
  cwd: string;
  appDir: string;
  message: Message;
  key: string;
}

/** What the runner knows of its offices, for a session of a coding agent that not every office takes (runner/sources-offices-take.ts). */
export interface OfficesTake {
  officeTakes(server: string, source: Source): boolean | null;
  isUnpaired(server: string): boolean;
}

/** Sends `message` to `server` as the session, on a short link of its own: the office's answer, or why there is none. `stale`: this computer's copy of the office's list of repos is too old to send by, as after a while without the office. Another agent's session than Claude Code's is sent nowhere but to an office that `offices` says takes it. */
export async function exchange({ server, source = "claude-code", session, cwd, appDir, message, key }: Exchange, offices?: OfficesTake): Promise<MultiplayerAnswerMessage | { why: string; offline?: true; stale?: true }> {
  const { dir: claudeDir, json: claudeJson } = claudePaths(process.env, os.homedir());
  const io = nodeIo();
  const config = await loadConfig(io, path.join(appDir, "config.json"), path.join(claudeDir, "isoplan", "config.json"));
  // An office that can't be reached says nothing of the agents it takes either: tried again like any other.
  let isAway = false as boolean;
  const officeTakes = async (at: string) => {
    const takes = source === "claude-code" || (offices?.officeTakes(at, source) ?? null);
    isAway = takes === null && !offices?.isUnpaired(at);
    return takes;
  };
  const found = await askIn(config, [server], session, cwd, claudeDir, { source, notTaken: (office) => notTaken({ words: agentWords(source), officeTakes, isUnpaired: offices?.isUnpaired }, office) });
  if (!found) return { why: `${server} isn't one of the office servers in config.json` };
  if ("refused" in found) return { why: found.refused, ...(isAway && { offline: true as const }), ...(found.stale && { stale: true as const }) };
  const pairing = await machinePairing(found.office, config.allowPlainWs, claudeDir, claudeJson, io);
  try {
    for (let tries = 0; ; tries++) {
      const token = await pairing.token();
      const link = await openSideLink(server, await hello(session, cwd, token, found.home, claudeJson, io, source), CONNECT_MS).catch((err: Error) => err);
      if (link instanceof Error) return { why: link.message, offline: true };
      try {
        link.send(message);
        const answer = await link.next((m): m is MultiplayerAnswerMessage => m.type === "multiplayer-answer" && m.key === key, ANSWER_MS);
        if (answer.type !== "error") return answer;
        if (answer.code !== "token-expired" || tries > 0) return { why: answer.message || answer.code };
        await pairing.expired(token);
      } catch (err) {
        return { why: String((err as Error)?.message ?? err), offline: true };
      } finally {
        await link.close();
      }
    }
  } finally {
    await pairing.close();
  }
}
