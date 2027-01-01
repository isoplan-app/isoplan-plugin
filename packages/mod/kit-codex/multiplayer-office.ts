// An office that takes part in multiplayer sessions (isoplan-app#530), as the computer of the one who
// invites sees it: it takes an invitation of Adam's, says that he joined, sends what he and his agent say,
// takes the outcomes, and says all of it again to a session that connects again, as an office server does.
//
//   const adam = invitedOffice();
//   const kit = await codexKit({ office: adam.office }, …);
//   adam.joins(kit.office);

import type { MultiplayerFact, MultiplayerPoint } from "@isoplan/protocol";
import type { Message, Office, OfficeOptions } from "./office.js";

/** The first invitation's id. */
export const MULTIPLAYER = "mp-0a1b2c3d4e01";
const NOW = () => new Date().toISOString();

export interface InvitedOffice {
  office: OfficeOptions;
  /** The session that Adam was invited into, by the id its facts go by. */
  session(): string | null;
  /** Someone made `session` multiplayer on the floor, so its agent is to write the brief. */
  invitedOnTheFloor(office: Office, session: string, view?: string): void;
  /** What the office says of it changes, and the session is told; null: it says nothing of it any more. */
  tell(office: Office, change: Partial<MultiplayerFact> | null): void;
  /** Adam's session opened, and what is said from now on goes there. */
  joins(office: Office): void;
  /** Adam's agent sends a message, or one that came changes; which it is. */
  sends(office: Office, point: Pick<MultiplayerPoint, "kind" | "text"> & Partial<MultiplayerPoint>): string;
  /** A message as the office has it. */
  point(id: string): MultiplayerPoint;
  /** What was passed on to Adam, as `owner: Add a limit`; one that was held back has `(withheld)`, and a turn that ended is `--`. */
  heard(office: Office): string[];
}

const OUTCOME = { used: "used", "turned-down": "turned-down", "owner-chooses": "waiting-for-owner", "asking-owner": "waiting-for-owner", answered: "answered", "owner-chose": "used" } as const;

/** `refuses`: how it answers an invitation, when it doesn't take it. */
export function invitedOffice({ refuses }: { refuses?: string } = {}): InvitedOffice {
  let session: string | null = null;
  let invitations = 0;
  let fact: MultiplayerFact | null = null;
  const points = new Map<string, MultiplayerPoint>();
  /** When he joined, and when the last was said that his agent has. */
  let since = 0;
  let had: string | null = null;
  const state = (of: string | undefined, more: Partial<MultiplayerFact> = {}): Message => ({ type: "multiplayer-state", sessions: fact && of === session ? [{ ...fact, ...more }] : [] });
  /** On a connection that has just opened: how long ago he joined, and from where to pass on. */
  const openingState = (of: string | undefined) => state(of, fact?.state === "live" && fact.listening ? { liveSeconds: (Date.now() - since) / 1000, passOn: had === null ? {} : { from: had } } : {});
  /** Each that the session's agent isn't known to have as it stands. */
  const unshown = new Map<string, number>();

  const invite = (into: string, more: Partial<MultiplayerFact>) => {
    session = into;
    return (fact = { id: `${MULTIPLAYER.slice(0, -2)}${String(++invitations).padStart(2, "0")}`, role: "owner", other: "Adam", state: "invited", listening: false, ...more });
  };
  const change = (id: string, more: Partial<MultiplayerPoint>) => {
    const was = points.get(id)!;
    const now = { ...was, ...more, revision: was.revision + 1 };
    points.set(id, now);
    return now;
  };
  const tell: InvitedOffice["tell"] = (office, more) => {
    fact = more && fact && { ...fact, ...more };
    if (session) office.say(state(session), session);
    // Said once.
    if (fact?.passOn) delete fact.passOn;
  };

  return {
    session: () => session,
    invitedOnTheFloor(office, into, view) {
      invite(into, { state: "writing", briefAsked: NOW(), ...(view && { view }) });
      tell(office, {});
    },
    tell,
    joins: (office) => ((since = Date.now() - 500), (had = null), tell(office, { state: "live", liveSeconds: 0.5, listening: true, passOn: {} })),
    sends(office, { id = `mpp-${(points.size + 1).toString(16).padStart(12, "0")}`, ...more }) {
      if (points.has(id)) change(id, more);
      else points.set(id, { id, multiplayer: fact!.id, from: "Adam", round: 1, revision: 1, state: "sent", at: NOW(), ...more });
      unshown.set(id, points.get(id)!.revision);
      office.say({ type: "multiplayer-point", point: points.get(id)! }, session!);
      return id;
    },
    point: (id) => points.get(id)!,
    heard: ({ sent }) =>
      sent
        .filter(({ type }) => type === "multiplayer-said")
        .flatMap(({ said, turnEnded }) => [...(said as { from: string; text?: string }[]).map(({ from, text }) => `${from}: ${text ?? "(withheld)"}`), ...(turnEnded ? ["--"] : [])]),
    office: {
      sources: ["claude-code", "codex"],
      replies: {
        full(message, of, say) {
          if (!(message.facts as { session?: { multiplayer?: boolean } }).session?.multiplayer) return undefined;
          say(openingState(of), of);
          if (of === session) for (const id of unshown.keys()) say({ type: "multiplayer-point", point: points.get(id)! }, of);
          return undefined;
        },
        "multiplayer-invite"({ key, view }, of, say) {
          if (refuses) return { type: "multiplayer-answer", key, ok: false, code: "no-such-person", instead: refuses };
          invite(of!, view ? { view: String(view) } : {});
          say(state(of), of);
          return { type: "multiplayer-answer", key, ok: true, multiplayer: fact! };
        },
        "multiplayer-brief"({ key }, of, say) {
          const { briefAsked: _, ...rest } = fact!;
          fact = { ...rest, state: "invited" };
          say(state(of), of);
          return { type: "multiplayer-answer", key, ok: true, multiplayer: fact };
        },
        "multiplayer-said"({ said }) {
          had = (said as { at: string }[]).at(-1)?.at ?? had;
          return undefined;
        },
        "multiplayer-point-shown"({ point, revision }) {
          if (unshown.get(String(point)) === revision) unshown.delete(String(point));
          return undefined;
        },
        "multiplayer-give-outcome"({ key, point, outcome, words, choices, choice, ownerSaid }) {
          const isOwners = outcome === "owner-chose";
          const now = change(String(point), { state: choices ? "waiting-for-owner" : OUTCOME[outcome as keyof typeof OUTCOME], by: isOwners ? "owner" : "agent", ...({ words, choices, choice, ownerSaid } as Partial<MultiplayerPoint>) });
          return { type: "multiplayer-answer", key, ok: true, point: now };
        },
        "multiplayer-end"({ key }, of, say) {
          const ended = fact!;
          fact = null;
          say(state(of), of);
          return { type: "multiplayer-answer", key, ok: true, multiplayer: { ...ended, state: "ended", listening: false, ended: "Sam ended it." } };
        },
      },
    },
  };
}
