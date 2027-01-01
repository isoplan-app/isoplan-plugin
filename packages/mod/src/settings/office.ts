// What the settings menu in a session's band (isoplan-app#513) asks one office server, with this
// machine's pairing token (repos/repos.ts commandPairing), over the office's routes for it
// (isoplan-app packages/server/src/office-settings-from-machines.ts and repos.ts):
//
//   GET  /data-layer/me                whether the person the machine is paired to is an admin, and the admins' names
//   GET  /data-layer/repos/offices     an admin's: the server's offices and their repos
//   GET  /data-layer/people            an admin's: everyone on the allow-list
//   POST /data-layer/repos/approve     an admin's: add a repo to an office
//   POST /data-layer/repos/remove      an admin's: take a repo out of an office
//   POST /data-layer/people/invite     an admin's: an invite link for an email
//   POST /data-layer/people/revoke     an admin's
//   POST /data-layer/people/remove     an admin's
//
// Listing is open to any script; a change is made only by the runner, for the session whose hooks
// module holds its key (pipe/server.ts): `change` here is the runner's to call. An office older than
// these routes answers 404 to /me, which reads as `too-old`. Nothing of this folder's repo is sent
// until an admin adds it: the look sends no repo id at all (ADR 0004).

import { CLAUDE_CODE_WORDS, type AgentWords } from "../agent-words.js";
import type { Pairing } from "../data-layer/pairing.js";
import { httpUrl } from "../data-layer/pairing.js";
import { floorUrl } from "../lead/text.js";

/** A person on the office's allow-list, as the office lists them. */
export interface SettingsPerson {
  email: string;
  name: string | null;
  role: "admin" | "member";
  state: "joined" | "invited" | "revoked" | "new";
}

/** One office of a server, with its repos' ids. */
export interface SettingsOffice {
  id: string;
  name: string;
  repos: string[];
}

/** What one office server said for the settings menu. */
export type OfficeLook =
  | { state: "ok"; admin: false; admins: string[] }
  | { state: "ok"; admin: true; admins: string[]; offices: SettingsOffice[]; people: SettingsPerson[] | null }
  | { state: "not-paired" | "unreachable" | "too-old" };

/** A change the band's person picked. */
export type SettingsChange =
  | { op: "add-repo"; project: string; office: string }
  | { op: "remove-repo"; project: string; office: string }
  | { op: "invite"; email: string }
  | { op: "revoke"; email: string }
  | { op: "remove-person"; email: string };

/** What came of a change: the words the band shows, and for an invite its link. */
export interface ChangeDone {
  text: string;
  failed?: true;
  link?: string;
}

export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ status: number; json(): Promise<unknown> }>;

/**
 * What the band says of an office too old for its settings routes. A hosted office (wss://*.isoplan.app)
 * is updated by Isoplan, not its admin, so it is pointed at its own page alone (isoplan-app#526).
 */
export function tooOldText(server: string): string {
  const url = new URL(server);
  if (url.protocol === "wss:" && url.hostname.endsWith(".isoplan.app")) return `This office can't change its settings from here yet: change them on its Isoplan page, ${floorUrl(server)}, for now.`;
  return "This office is too old to change its settings from here: change them on the floor, or update the office.";
}
const notPairedText = (words: AgentWords) => `This computer isn't connected to the office: press ${words.connectButton} on the floor first.`;
const UNREACHABLE_TEXT = "Couldn't reach the office: try again in a moment.";

async function call(fetcher: Fetch, server: string, pairing: Pairing, method: "GET" | "POST", path: string, body?: object): Promise<{ status: number; body: Record<string, unknown> } | "not-paired" | "unreachable"> {
  try {
    const token = await pairing.token();
    if (token === null) return "not-paired";
    const answer = await fetcher(httpUrl(server, path), {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const parsed = await answer.json().catch(() => ({}));
    return { status: answer.status, body: parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {} };
  } catch {
    return "unreachable";
  }
}

/** What `server` says for the menu: the person's role, and for an admin the offices and the people. */
export async function lookAt(server: string, pairing: Pairing, fetcher: Fetch = fetch): Promise<OfficeLook> {
  const me = await call(fetcher, server, pairing, "GET", "/me");
  if (typeof me === "string") return { state: me };
  if (me.status === 404) return { state: "too-old" };
  if (me.status === 401) return { state: "not-paired" };
  if (me.status !== 200) return { state: "unreachable" };
  const admins = Array.isArray(me.body.admins) ? me.body.admins.filter((a): a is string => typeof a === "string") : [];
  if (me.body.admin !== true) return { state: "ok", admin: false, admins };
  const [repos, people] = await Promise.all([call(fetcher, server, pairing, "GET", "/repos/offices"), me.body.signIn === true ? call(fetcher, server, pairing, "GET", "/people") : null]);
  if (typeof repos === "string" || repos.status !== 200) return { state: "unreachable" };
  const offices = (Array.isArray(repos.body.offices) ? repos.body.offices : []).map((o: { id?: unknown; name?: unknown; repos?: unknown }) => ({
    id: String(o.id),
    name: String(o.name),
    repos: Array.isArray(o.repos) ? o.repos.map((r: { id?: unknown }) => String(r.id)) : [],
  }));
  const listed = people && typeof people !== "string" && people.status === 200 && Array.isArray(people.body) ? (people.body as unknown as SettingsPerson[]) : null;
  return { state: "ok", admin: true, admins, offices, people: listed && listed.map(({ email, name, role, state }) => ({ email, name, role, state })) };
}

const ROUTES: Record<SettingsChange["op"], string> = {
  "add-repo": "/repos/approve",
  "remove-repo": "/repos/remove",
  invite: "/people/invite",
  revoke: "/people/revoke",
  "remove-person": "/people/remove",
};

/** Makes `change` at `server`, as the person the machine is paired to, and says how it went in `words`, the session's coding agent's. The runner's alone to call. */
export async function changeAt(server: string, pairing: Pairing, change: SettingsChange, fetcher: Fetch = fetch, words = CLAUDE_CODE_WORDS): Promise<ChangeDone> {
  const { op, ...body } = change;
  const answer = await call(fetcher, server, pairing, "POST", ROUTES[op], body);
  if (answer === "not-paired") return { text: notPairedText(words), failed: true };
  if (answer === "unreachable") return { text: UNREACHABLE_TEXT, failed: true };
  // An office without the route answers with Fastify's own 404, which carries a `message`; the office's own refusals carry only `error`.
  if (answer.status === 404 && typeof answer.body.message === "string") return { text: tooOldText(server), failed: true };
  if (answer.status !== 200) return { text: typeof answer.body.error === "string" ? sentence(answer.body.error) : `The office answered ${answer.status}.`, failed: true };
  switch (change.op) {
    case "add-repo":
      return { text: `Added ${change.project}.` };
    case "remove-repo":
      return { text: `Took ${change.project} out.` };
    case "invite":
      return { text: `Invite link for ${change.email}. Send it to them:`, link: String(answer.body.link) };
    case "revoke":
      return { text: `Revoked ${change.email}.` };
    case "remove-person":
      return { text: `Removed ${change.email}.` };
  }
}

// The office's words, as a sentence.
const sentence = (words: string) => {
  const s = words.trim();
  return (s.charAt(0).toUpperCase() + s.slice(1)).replace(/([^.!?])$/, "$1.");
};
