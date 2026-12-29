// Which coding agents' sessions each office takes (isoplan-app#489). An office from before agents
// other than Claude Code can't read a message that names one: it refuses the hello, closes the link,
// and the link tries again without end. So nothing of another agent's session goes to an office, not
// its hello, an ask, a handover or a take, until `takes` says yes for that office.
//
// An office says it in `sources` of its `session-sharing`, the first message it sends the runner on
// each connection. One without `sources`, or another message first, means an office from before. What
// it said holds for that connection alone: an office put back to an earlier version says so on the next.

import type { Source } from "@isoplan/protocol/session-id";

export interface SourcesOfficesTake {
  /** A message came from the office on the runner's link. */
  heard(server: string, message: { type: string; sources?: string[] }): void;
  /** The runner's link to the office dropped, or couldn't be opened. */
  closed(server: string): void;
  /** The office ended the link itself: it is there, and doesn't want this computer's runner. */
  stopped(server: string): void;
  /** The runner's link waits for this computer to be paired with the office: it never was, or the office ended that. */
  unpaired(server: string): void;
  /** The runner's link is being opened (again). */
  connecting(server: string): void;
  /**
   * Whether the office takes `source`'s sessions: false when it is from before them, and null while
   * the runner's link to it isn't up or it hasn't said yet. Claude Code's are taken by every office.
   */
  takes(server: string, source: Source): boolean | null;
  /** The runner can't reach the office, and tries again: so nothing it says is on its way. */
  isAway(server: string): boolean;
  /** The runner's link to the office opens only once this computer is paired with it. */
  isUnpaired(server: string): boolean;
}

export function createSourcesOfficesTake({ log }: { log(text: string): void }): SourcesOfficesTake {
  const said = new Map<string, ReadonlySet<string>>();
  const away = new Set<string>();
  const stopped = new Set<string>();
  const unpaired = new Set<string>();
  // What the log last said of each office, so a link that comes back doesn't say the same again.
  const logged = new Map<string, string>();
  return {
    heard(server, message) {
      away.delete(server);
      stopped.delete(server);
      unpaired.delete(server);
      if (message.type !== "session-sharing" && said.has(server)) return;
      const sources = (message.type === "session-sharing" && message.sources) || ["claude-code"];
      said.set(server, new Set(sources));
      const text = `${server} takes sessions of ${sources.join(", ")}`;
      if (logged.get(server) !== text) log(text);
      logged.set(server, text);
    },
    closed(server) {
      said.delete(server);
      if (!stopped.has(server) && !unpaired.has(server)) away.add(server);
    },
    // Told before the link it ends closes.
    stopped(server) {
      stopped.add(server);
      away.delete(server);
    },
    unpaired(server) {
      unpaired.add(server);
      away.delete(server);
    },
    connecting: (server) => void unpaired.delete(server),
    isAway: (server) => away.has(server),
    isUnpaired: (server) => unpaired.has(server),
    takes: (server, source) => source === "claude-code" || (said.get(server)?.has(source) ?? null),
  };
}
