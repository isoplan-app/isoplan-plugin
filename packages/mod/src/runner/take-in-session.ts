// Taking a handover in a fresh session with one click (isoplan-app#466). A brand-new session in the
// handover's repo shows a link to the office's handover page in Isoplan's band above its prompt
// (hooks/band.ts, hooks/register.ts):
// https://<office>/handover?id=<handover>&session=<session id>&key=<key>. The key is the HMAC of the
// session id under the handover's link secret, which only its receiver's runners are sent (the
// `handovers` message), so the link opens the page, and takes the handover there, for that session
// alone. Accept on the page has the office send each of the receiver's runners a take-in-session
// request; the runner whose pipe has that session runs `/isoplan:take <code>` there as its next turn,
// as it passes on a message the owner sends from the floor (take-delivery.ts): an owner-message line to the session's
// hooks module, which runs a slash command as the person typing it would (Claude Code refuses one as
// a plugin's prompt), and writes in the file the line names whether it went in, and if not, Claude
// Code's words for why, which the runner logs (data-layer/owner-messages.ts). A session of another
// coding agent is given the take in that agent's own way, and told in its own words when it can't be.
// It refuses a code or session of the wrong shape, a code no office says waits for this person, a
// session whose Claude Code can't take a turn from a plugin, a session that has had a turn already (its
// transcript says so, whatever its hooks module remembers: the take would land in other work), and a folder where a repo the handover
// checks out has uncommitted changes to tracked files, unless another session works in it and the take
// goes in a worktree beside it (handoff/in-use.ts), so the page can say why. The take itself
// checks the rest.

import { createHmac } from "node:crypto";
import type { Source } from "@isoplan/protocol/session-id";
import { agentWords, type AgentWords } from "../agent-words.js";
import { TAKE_CODE } from "../handoff/accepted-input.js";
import { floorUrl } from "../lead/text.js";
import type { MessageTaken } from "../lines.js";
import type { Hooked } from "../pipe/server.js";
import { byOwnerMessage, type TakeDelivery } from "./take-delivery.js";

export { TAKE_CODE };
/** A session's bare id: Claude Code's, or Codex's thread id, are both of this shape. */
export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The link to the office's page for the handover `id`, for `session` (a bare id), or null when the session id isn't one. */
export function handoverPageLink(server: string, id: string, session: string, linkSecret: string): string | null {
  if (!SESSION_ID.test(session)) return null;
  const key = createHmac("sha256", linkSecret).update(session).digest("base64url");
  return `${floorUrl(server)}handover?${new URLSearchParams({ id, session, key })}`;
}

/** What came of a take: in, or waiting for the running turn; the session isn't on this machine; or why not. */
export type TakeInSessionResult = { taken: true; queued?: true } | { notHere: true } | { problem: string };

export interface TakeInSessionOptions {
  /** The session's registered hooks module, or null. */
  hooked(session: string): Hooked | null;
  /** Where the hooks modules write whether they took the take. */
  dir: string;
  /** Whether an office says the handover with this take code waits for this person (session-sharing.ts). */
  isWaiting(code: string): boolean;
  /** Whether the session has had a turn, by its transcript for Claude Code's (session.ts transcriptHasTurns). True when it isn't known: the take would land in other work. */
  hasTurns(session: string, cwd: string): Promise<boolean>;
  /** Why the handover with take code `code` shouldn't be taken in session `session`'s folder (handoff/take.ts uncommittedFor), or null; null too when the take will work beside it (handoff/in-use.ts). */
  uncommitted(cwd: string, code: string, session: string): Promise<string | null>;
  log(text: string): void;
  /** How long the hooks module has to say, in ms. */
  waitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** How each other coding agent's sessions are given a take; one with none here is told to type it. */
  deliveries?: Partial<Record<Source, TakeDelivery>>;
}

const notTaken = (words: AgentWords): Record<Extract<MessageTaken, { taken: false }>["reason"], string> => ({
  "no-submit": `This session's ${words.name} can't take a turn from Isoplan`,
  ended: "That session has ended, or carried on as a new one",
  dropped: `${words.name} didn't let the take into the session`,
});

/** Why a session that has had a turn doesn't take a handover from its page or its band. */
export const HAD_TURNS = "This session has other work in it: start a new session in the handover's repo to take it there.";

/** Submits `/isoplan:take <code>`, or the same in the session's own coding agent, as the next turn of `session`, when it is open on this machine. */
export function createTakeInSession(o: TakeInSessionOptions): (session: string, code: string) => Promise<TakeInSessionResult> {
  const deliveries: Partial<Record<Source, TakeDelivery>> = { ...o.deliveries, "claude-code": byOwnerMessage(o) };
  return async (session, code) => {
    if (!SESSION_ID.test(session) || !TAKE_CODE.test(code)) return { problem: "The link's session or code isn't one Isoplan makes." };
    const hooked = o.hooked(session);
    if (!hooked) return { notHere: true };
    const source = hooked.source ?? "claude-code";
    const words = agentWords(source);
    if (source === "claude-code") return take(hooked, code);
    // The runner's caller answers a failure in words for Claude Code's people.
    return take(hooked, code).catch((err: unknown) => {
      o.log(`couldn't take a handover in session ${session}: ${(err as Error)?.stack ?? String(err)}`);
      return { problem: `Something went wrong in Isoplan on your computer: type ${words.takeCommand(code)} in the session.` };
    });
  };

  async function take(hooked: Hooked, code: string): Promise<TakeInSessionResult> {
    const { session } = hooked;
    const source = hooked.source ?? "claude-code";
    const words = agentWords(source);
    const why = notTaken(words);
    const command = words.takeCommand(code);
    const delivery = deliveries[source];
    if (!delivery?.can(hooked)) return { problem: `${why["no-submit"]}: type ${command} in it.` };
    if (!o.isWaiting(code)) return { problem: "This handover isn't waiting for you any more." };
    if (await o.hasTurns(session, hooked.cwd)) return { problem: HAD_TURNS };
    const uncommitted = await o.uncommitted(hooked.cwd, code, session);
    if (uncommitted) return { problem: uncommitted };
    const taken = await delivery.give(hooked, { code, command });
    if (!taken) return { problem: "The session didn't say whether it took the handover: check it before trying again." };
    if (!taken.taken) {
      o.log(`handover ${code} wasn't taken in session ${session}: ${taken.reason}${taken.why ? ` (${words.name} said: ${taken.why})` : ""}`);
      return { problem: `${why[taken.reason]}: type ${command} in it.` };
    }
    o.log(`sent handover ${code} to session ${session} from its page${taken.queued ? ", after its running turn" : ""}`);
    return taken.queued ? { taken: true, queued: true } : { taken: true };
  };
}
