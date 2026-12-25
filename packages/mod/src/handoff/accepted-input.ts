// What the handover commands accept from whoever types or calls them: a take code is the floor's
// fixed alphabet; a name is letters, digits, spaces and . _ @ -, so nothing typed after a command can
// reach a shell as more than that.

import { stop } from "./stop.js";

/** A take code: the floor's eight letters and digits, with one dash in the middle or none. */
export const TAKE_CODE = /^[A-HJ-NP-Z2-9]{4}-?[A-HJ-NP-Z2-9]{4}$/i;

const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._@-]{0,79}$/u;
const HANDOFF_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** The name to hand over to; stops on one that isn't. */
export function receiverName(given: string | null | undefined): string {
  const to = (given ?? "").trim();
  if (!NAME.test(to)) stop(`"${to}" isn't a name to hand over to: use their name or account id, in letters, digits, spaces and . _ @ - only, or "me" for a new session of yours.`);
  return to;
}

/** Whether the name is "me": a new session of the person's own. */
export const toSelf = (to: string) => /^(me|myself)$/i.test(to);

/** The id prepare gave the handoff; stops on one of another shape, and with `missing` when there is none. */
export function handoffId(given: string | null | undefined, missing: string): string {
  const id = given || stop(missing);
  if (!HANDOFF_ID.test(id)) stop(`"${id}" isn't a handoff id.`);
  return id;
}
