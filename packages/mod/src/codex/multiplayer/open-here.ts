// The multiplayer sessions this session is in, as its person knows them: as each office last said, without
// those that ended here already, whose state may still be on its way from the office (ended-here.ts).

import type { MultiplayerFact } from "@isoplan/protocol";
import { endedHere } from "../ended-here.js";
import type { Shown } from "../thread/shown.js";

export type InOffice = MultiplayerFact & { server: string };

/** Either side's. */
export const openHere = (shown: Shown): InOffice[] =>
  [...shown.multiplayer].flatMap(([server, facts]) => facts.filter((fact) => fact.state !== "ended" && endedHere(shown, fact.id) !== "ended").map((fact) => ({ ...fact, server })));

/** The person's own, which they invited someone into. */
export const ownersOpen = (shown: Shown): InOffice[] => openHere(shown).filter(({ role }) => role === "owner");
