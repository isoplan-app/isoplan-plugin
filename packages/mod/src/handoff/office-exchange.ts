// What a handover command says to an office, as its session and with this computer's pairing: the
// hello and first message of its short link (connection.ts), and the token for a plain request. With
// sign-in on, both carry the pairing's token (#23), renewed once when the office says it has run out;
// the commands never pair the computer, and say what to do when the office refuses them for it.

import type { OfficeServerMessage, Project } from "@isoplan/protocol";
import { httpUrl, isPlainRemote, pairingEntry, pairingPath, postJson, readPairing } from "../data-layer/pairing.js";
import { openPairedLink, PairingRefused, type CommandPairing } from "./connection.js";
import { configOf, type HandoverCall } from "./handover-call.js";
import { sessionHello } from "./session-hello.js";
import { stop } from "./stop.js";

/** How long an office has to answer. */
export const ANSWER_MS = 20000;
// A kept token is used while it has longer than this left, as the data layer's renewal would.
const TOKEN_LEFT_MS = 5 * 60 * 1000;

/**
 * This machine's pairing with `server` (#23), as a command uses it: only read. The
 * kept token goes in the hello while it is current; otherwise the credential is swapped for one for
 * this command alone (POST <server>/token), which isn't written back. Nothing here takes the
 * pairing's locks, writes pairing.json or starts a pairing: the session's data layer does those,
 * with its link in the status line. When a token can't be had, the command says the machine needs
 * pairing.
 */
export async function pairingWith(call: HandoverCall, server: string): Promise<CommandPairing> {
  const config = await configOf(call);
  const file = pairingPath(call.claudeDir);
  // The pairing is the machine's, whichever folder the session is in.
  const account = await call.machineAccount();
  return {
    async token(renew) {
      const entry = pairingEntry(await readPairing(file), server, account.id);
      if (!entry?.credential) return undefined;
      if (!config.allowPlainWs && isPlainRemote(server)) throw new PairingRefused(`${server} is plain ws:// to another machine, so this machine's pairing isn't sent over it: use wss://, or set "allowPlainWs": true in config.json.`);
      if (!renew && entry.token && (entry.tokenExpires ?? 0) - TOKEN_LEFT_MS > Date.now()) return entry.token;
      const answer = await postJson(httpUrl(server, "/token"), { credential: entry.credential }).catch(() => null);
      if (answer?.status === 200 && typeof answer.body.token === "string") return answer.body.token;
      throw new PairingRefused(call.words.handoverNotPaired);
    },
  };
}

/**
 * The link to `server` and its first answer, as this session, reporting as `project`. A refusal for
 * the pairing stops the command, with `before` in front of what to do. Nothing of a repo the office
 * doesn't take is sent, its id included (#91), so `project` is one it takes.
 */
export async function exchange<T extends OfficeServerMessage>(call: HandoverCall, server: string, first: Parameters<typeof openPairedLink>[3], wanted: (m: OfficeServerMessage) => m is T, before: string, project: Project) {
  const pairing = await pairingWith(call, server);
  const session = call.session ?? stop("This runs inside a Claude Code session, which sets CLAUDE_CODE_SESSION_ID; it isn't set here.");
  try {
    return await openPairedLink(server, sessionHello({ source: call.source, session, account: await call.account(), project }), pairing, first, wanted, ANSWER_MS, call.words.handoverNotPaired);
  } catch (err) {
    if (err instanceof PairingRefused) stop(`${before}${err.message}`);
    throw err;
  }
}

/** The office's own words for refusing. */
export const said = (m: Extract<OfficeServerMessage, { type: "error" }>) => `The office server says: ${m.message}`;

/** An answer to a plain request, its status with the JSON it held; null when the office couldn't be reached. */
export async function postAs(server: string, at: string, token: string | undefined, body: object): Promise<{ status: number; body: Record<string, unknown> } | null> {
  const answer = await fetch(httpUrl(server, at), {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ANSWER_MS),
  }).catch(() => null);
  return answer && { status: answer.status, body: (await answer.json().catch(() => ({}))) as Record<string, unknown> };
}

/** What a request that wasn't answered as expected is told: the office's own words, or its status. */
export const refusedText = (answer: { status: number; body: { error?: unknown } }) => `The office server says: ${typeof answer.body.error === "string" ? answer.body.error : `it answered ${answer.status}`}`;
