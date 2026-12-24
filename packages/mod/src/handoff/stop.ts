// How a handover command stops before it is done: what it throws holds the whole of what is said,
// for the script to print and a tool to answer with, as it is.

/** A command stopped for a reason it says in full. Anything else thrown is a failure it didn't expect. */
export class Stop extends Error {}

export const stop = (text: string): never => {
  throw new Stop(text);
};

/** What is said of an error a command threw: a stop's own words, or that the handoff failed and why. */
export const stoppedText = (err: unknown): string => (err instanceof Stop ? err.message : `The handoff failed: ${(err as Error)?.message ?? String(err)}`);
