// The invitations to a multiplayer session waiting for this computer's person (isoplan-app#530), as each
// office last told the runner: the whole list each time. They go to every session's hooks module that
// can take part in one, for the band above its prompt, and to each that connects later. The person's
// answer goes back on the runner's own link to the office the invitation came from, and only to an
// office that sent this connection its invitations: an older one would close it.
//
// A session of another coding agent than Claude Code can only be joined in itself (join-from-session.ts),
// so it is told of each invitation whether its folder is in that repo.

import { PROTOCOL_VERSION, type MultiplayerInvitationAnswerMessage, type MultiplayerInvitationsMessage, type MultiplayerPlace } from "@isoplan/protocol";
import type { Source } from "@isoplan/protocol/session-id";
import type { Told } from "../pipe/pipe.js";
import { answeredInvitationText, INVITATION_GONE, INVITATION_UNREACHABLE } from "./answer-text.js";
import type { MultiplayerInvitationsLine } from "./lines.js";

type Hooks = { session: string; source?: Source; cwd?: string; multiplayer: boolean; send(line: MultiplayerInvitationsLine): void };

export interface Invitations {
  /** An office's invitations. */
  take(server: string, message: MultiplayerInvitationsMessage): void;
  /** The runner's link to the office closed: nothing is answered through it until it sends its invitations again. */
  unlinked(server: string): void;
  /** A hooks module connected for the session (its bare id). */
  rehooked(session: string): void;
  /** The ids of those a new session of another coding agent, in a folder, can join; with null, of any folder. */
  joinableIn(cwd: string | null): Promise<string[]>;
  /** Answers one for this person: what the band says. */
  answer(server: string, a: { multiplayer: string; answer: "accept" | "decline"; place?: MultiplayerPlace }): Told;
}

export interface InvitationsOptions {
  hooked(): Hooks[];
  send(server: string, message: MultiplayerInvitationAnswerMessage): boolean;
  /** The repos a folder is in, in lower case. */
  projectsOf?(cwd: string): Promise<string[]>;
  /** Told once for each office of a folder that a session of another coding agent is open in, and may join one of its invitations. */
  openIn?(server: string, folder: string): void;
}

export function createInvitations(o: InvitationsOptions): Invitations {
  const said = new Map<string, MultiplayerInvitationsMessage>();
  const linked = new Set<string>();
  const line = (server: string): MultiplayerInvitationsLine => ({
    type: "multiplayer-invitations",
    server,
    waiting: said.get(server)!.waiting.map((w) => ({ ...w, repo: w.project.split("/").pop() || w.project })),
    ...(said.get(server)!.joinsFromSession && { joinsFromSession: true }),
  });
  // The last line begun for each session and office: one worked out later than a newer one isn't sent.
  const latest = new Map<string, number>();
  const toldOpen = new Set<string>();
  const isOpenIn = (server: string, folder: string) => {
    const key = `${server}\n${folder}`;
    if (toldOpen.has(key)) return;
    toldOpen.add(key);
    o.openIn?.(server, folder);
  };
  let begun = 0;
  const tell = (server: string, hooks: Hooks) => {
    const now = line(server);
    if (!hooks.source || hooks.source === "claude-code") return hooks.send(now);
    const key = `${hooks.session}\n${server}`;
    const n = ++begun;
    latest.set(key, n);
    const looked = now.waiting.length && hooks.cwd && o.projectsOf ? o.projectsOf(hooks.cwd).catch((): string[] => []) : Promise.resolve<string[]>([]);
    void looked.then((projects) => {
      if (latest.get(key) !== n) return;
      const waiting = now.waiting.map((w) => ({ ...w, here: projects.includes(w.project.toLowerCase()) }));
      hooks.send({ ...now, waiting });
      if (waiting.some(({ here }) => here)) isOpenIn(server, hooks.cwd!);
    });
  };
  return {
    take(server, message) {
      said.set(server, message);
      linked.add(server);
      for (const hooks of o.hooked()) if (hooks.multiplayer) tell(server, hooks);
    },
    unlinked: (server) => void linked.delete(server),
    rehooked(session) {
      const hooks = o.hooked().find((h) => h.session === session);
      if (hooks?.multiplayer) for (const server of said.keys()) tell(server, hooks);
    },
    async joinableIn(cwd) {
      const all = [...said.values()].flatMap(({ waiting, joinsFromSession }) => (joinsFromSession ? waiting : []));
      const projects = cwd !== null && all.length ? await o.projectsOf?.(cwd).catch((): string[] => []) : undefined;
      return all.filter(({ project }) => cwd === null || projects?.includes(project.toLowerCase())).map(({ id }) => id);
    },
    answer(server, { multiplayer, answer, place }) {
      // Without its list as it is now, whether the invitation is still there can't be said.
      if (!linked.has(server)) return { text: INVITATION_UNREACHABLE, failed: true };
      const invitation = said.get(server)?.waiting.find((w) => w.id === multiplayer);
      if (!invitation) return { text: INVITATION_GONE, failed: true };
      const sent = o.send(server, { type: "multiplayer-invitation-answer", v: PROTOCOL_VERSION, multiplayer, answer, ...(place && { place }) });
      return sent ? { text: answeredInvitationText(invitation.from, answer, place) } : { text: INVITATION_UNREACHABLE, failed: true };
    },
  };
}
