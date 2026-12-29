// What counting a person's own usage reads and writes (isoplan-app#531, Contract D: docs/contracts/profile-api.md
// there). Two files, kept apart on purpose: totals.json holds only what may be sent to the person's Isoplan account,
// history.json what never leaves this computer (names of repos and skills nobody chose to show, read positions).

export const AGENTS = ["claude-code", "codex"] as const;
export type CountedAgent = (typeof AGENTS)[number];

/** `YYYY-MM-DD` in this computer's time zone, as it was when the thing happened. */
export type Day = string;

export interface Tokens {
  /** Output tokens. */
  written: number;
  /** Input that wasn't read from the cache, cache writes included. */
  newRead: number;
  /** Cache reads. */
  reRead: number;
}

/** One coding agent's day. */
export interface AgentDay {
  /** Sessions that started this day: ones a person talks to, with at least one reply. */
  started: number;
  /** Sessions in which the lead or a subagent replied this day. */
  active: number;
  /** Subagents that started this day. */
  subagents: number;
  /** By model name, or "other" for a name of no known shape. */
  tokens: Record<string, Tokens>;
}

/** The days from `from` to `to`, both among them. */
export interface Span {
  from: Day;
  to: Day;
}

/** What only names or local work say about one coding agent's day. */
export interface AgentDayDetail {
  /** Times each skill was used, by its name as the agent wrote it. */
  skills: Record<string, number>;
  /** Sessions that first edited a file in each repo this day, by project id (`github.com/owner/name`, `local:…`). */
  repos: Record<string, number>;
  /** Sessions that this day first edited a file in a folder that is gone, so its repo is unknown. */
  unplaced: number;
  /** Possible-conflict notes its agents were given. */
  conflicts: number;
}

/** Everything one reader knows after a pass: the whole of it each time, not what changed. */
export interface AgentUsage {
  /** The first day this agent's count is complete, or null when there is nothing to count from. */
  completeFrom: Day | null;
  /** False when its files are in a shape the reader doesn't know: the count stops at what was understood. */
  readable: boolean;
  /**
   * The days on which its files have, or may have, something that isn't counted. They may overlap. An agent
   * that is readable has them too, where files older than ones it can read can't be read.
   */
  unread?: Span[];
  days: Record<Day, AgentDay & AgentDayDetail>;
  /**
   * Days that had something once and have nothing now, as after its files were read again in another
   * time zone. count.ts fills it in: accounts may still hold them, so they are sent as zeros.
   */
  emptied?: Day[];
  /** The reader's own read positions and working state, kept in history.json and handed back next time. */
  state: unknown;
}

export interface ReadContext {
  now: Date;
  /** What this reader returned last time, or undefined the first time. */
  previous: AgentUsage | undefined;
  /** Asked before each new thing is read: once true, the reader stops there and returns what it knows so far, to go on from next time. */
  outOfTime(): boolean;
  log(line: string): void;
}

/** One coding agent's reader. It reads its local files and never writes to them. */
export type UsageReader = (context: ReadContext) => Promise<AgentUsage>;

/** `<claude dir>/isoplan/profile/totals.json`: nothing in it may not be sent. */
export interface TotalsFile {
  v: 1;
  countedAt: string;
  completeFrom: Partial<Record<CountedAgent, Day>>;
  unreadable: CountedAgent[];
  days: Record<Day, { agents: Partial<Record<CountedAgent, AgentDay>>; skills: number; unplaced: number; conflicts: number }>;
}

/** `<claude dir>/isoplan/profile/history.json`: never sent, never logged. */
export interface HistoryFile {
  v: 1;
  agents: Partial<Record<CountedAgent, AgentUsage>>;
  /** The agents whose reader gave nothing at the count the totals are from: what they did since the one before isn't known. */
  failed?: CountedAgent[];
}
