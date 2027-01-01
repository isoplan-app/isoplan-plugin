// An office that takes part in multiplayer sessions (isoplan-app#530), as the computer of the one who is
// invited sees it: Adam's invitation waits for the person here, a session of theirs joins it, and is sent
// what he and his agent say, what became of its messages, and how the multiplayer session stands, again
// whenever that session connects, as an office server does.
//
//   const adam = invitationOffice();
//   const kit = await codexKit({ office: adam.options }, …);
//   adam.invites(kit.office);

import type { MultiplayerFact, MultiplayerPoint } from "@isoplan/protocol";
import type { Message, Office, OfficeOptions } from "./office.js";

export const MULTIPLAYER = "mp-0a1b2c3d4e5f";
/** Of what Adam's agent wrote for the one who joins: the brief is for their agent alone. */
export const BRIEF = "ADAMS-BRIEF: refund() in cart.ts takes the limit from config.";
export const INVITATION = { title: "Refund button", summary: "A button that refunds an order.", view: "Is a limit of 100 right?" };

export interface InvitationOffice {
  options: OfficeOptions;
  /** Adam invites the person here: it waits for them. */
  invites(office: Office, more?: Partial<typeof INVITATION & { project: string }>): void;
  /** Adam takes it back before it is answered. */
  takesItBack(): void;
  /** What is waited for before an accept is answered. */
  beforeJoin: (() => Promise<unknown>) | null;
  /** The session that joined, by the id its facts go by; null before. */
  session(): string | null;
  /** What the office says of it changes, and the session is told. */
  tell(change: Partial<MultiplayerFact>): void;
  /** He or his agent wrote something: their texts, in turn. */
  says(...texts: string[]): void;
  /** Something became of a message that was sent to him. */
  outcome(point: string, change: Partial<MultiplayerPoint>): void;
  /** The messages the session sent him, oldest first. */
  points(): MultiplayerPoint[];
}

export function invitationOffice(): InvitationOffice {
  let office: Office | null = null;
  let waiting: object[] = [];
  let session: string | null = null;
  let fact: MultiplayerFact | null = null;
  let saidCount = 0;
  let said: { id: string; from: "owner" | "agent"; at: string; text: string }[] = [];
  const points = new Map<string, MultiplayerPoint>();
  const unshown = new Set<string>();
  const start = Date.now();

  const invitations = () => ({ type: "multiplayer-invitations", waiting, joinsFromSession: true });
  const state = (of: string | undefined): Message => {
    const mine = fact && of === session;
    const message = { type: "multiplayer-state", sessions: mine ? [{ ...fact! }] : [] };
    // Said once.
    if (mine) delete fact!.news;
    return message;
  };
  const heard = (): Message => ({ type: "multiplayer-heard", multiplayer: MULTIPLAYER, said, turnEnded: true });
  const point = (id: string): Message => ({ type: "multiplayer-point", point: points.get(id)! });
  const say = (message: Message) => office!.say(message, session!);

  const it: InvitationOffice = {
    beforeJoin: null,
    session: () => session,
    invites(here, { project = "github.com/team/app", ...more } = {}) {
      office = here;
      waiting = [{ id: MULTIPLAYER, from: "Adam", project, page: `https://acme.example/multiplayer/${MULTIPLAYER}`, ...INVITATION, ...more }];
      here.sayToApp({ v: 1, ...invitations() });
    },
    takesItBack() {
      waiting = [];
      office!.sayToApp({ v: 1, ...invitations() });
    },
    tell(change) {
      fact = { ...fact!, ...change };
      say(state(session!));
    },
    says(...texts) {
      const now = texts.map((text) => ({ id: `s${++saidCount}`, from: saidCount % 2 ? ("owner" as const) : ("agent" as const), at: new Date(start + saidCount * 1000).toISOString(), text }));
      said.push(...now);
      say({ ...heard(), said: now });
    },
    outcome(id, change) {
      points.set(id, { ...points.get(id)!, ...change, revision: points.get(id)!.revision + 1 });
      unshown.add(id);
      say(point(id));
    },
    points: () => [...points.values()],
    options: {
      sources: ["claude-code", "codex"],
      replies: {
        runner: invitations,
        "multiplayer-invitation-answer"({ multiplayer, answer, session: by }) {
          if (answer === "decline") {
            waiting = [];
            return invitations();
          }
          const joins = () => {
            session = String(by);
            waiting = [];
            fact = { id: MULTIPLAYER, role: "colleague", other: "Adam", state: "live", liveSeconds: 0, listening: true };
            const { title, summary, view } = INVITATION;
            office!.sayToApp({ v: 1, type: "multiplayer-joined", multiplayer, session, start: { id: MULTIPLAYER, session: session.replace("codex:", ""), owner: "Adam", ownerSession: "claude-code:11111111-1111-4111-8111-111111111111", colleague: "Sam", view, title, summary, brief: BRIEF, briefAt: new Date().toISOString(), ownerBranch: "refund-button" } });
            office!.sayToApp({ v: 1, ...invitations() });
          };
          if (it.beforeJoin) void it.beforeJoin().then(joins);
          else joins();
          return undefined;
        },
        full(message, of, tell) {
          if (!(message.facts as { session?: { multiplayer?: boolean } }).session?.multiplayer) return undefined;
          tell(state(of), of);
          if (of === session && fact?.state !== "ended") {
            for (const id of unshown) tell(point(id), of);
            if (said.length) tell(heard(), of);
          }
          return undefined;
        },
        "multiplayer-heard-taken"({ until }) {
          said = said.filter(({ at }) => Date.parse(at) > Date.parse(String(until)));
          return undefined;
        },
        "multiplayer-point-shown"({ point: id }) {
          unshown.delete(String(id));
          return undefined;
        },
        "multiplayer-send-point"({ key, kind, text, reason, about }) {
          const id = `mpp-${(points.size + 1).toString(16).padStart(12, "0")}`;
          points.set(id, { id, multiplayer: MULTIPLAYER, from: "Sam", round: 1, revision: 1, state: "sent", at: new Date().toISOString(), ...({ kind, text, reason, about } as Pick<MultiplayerPoint, "kind" | "text">) });
          return { type: "multiplayer-answer", key, ok: true, point: points.get(id) };
        },
        "multiplayer-end"({ key }) {
          // Both sessions are told, the one that ended it too.
          it.tell({ state: "ended", listening: false, ended: "Sam ended it.", news: true });
          return { type: "multiplayer-answer", key, ok: true, multiplayer: fact };
        },
      },
    },
  };
  return it;
}
