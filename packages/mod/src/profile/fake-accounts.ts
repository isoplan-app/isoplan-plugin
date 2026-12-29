// A small stand-in for Isoplan accounts, for the tests: Contract D over real http on this computer. It
// is stricter than the contract asks of accounts, since it checks what this computer sends: a key,
// a name or a value the contract doesn't have is a `refusals` entry and a 400.

import http from "node:http";
import type { AddressInfo } from "node:net";
import { createHash, randomBytes } from "node:crypto";
import { afterAll } from "vitest";
import type { DayTotals, Ticks, TotalsRequest } from "./wire.js";

const servers: http.Server[] = [];
afterAll(() => {
  for (const s of servers) {
    s.close();
    s.closeAllConnections();
  }
});

type Obj = Record<string, unknown>;
const AGENTS = ["claude-code", "codex"];
const isObject = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const isCount = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** What in `body` Contract D section 3 doesn't allow, checking every key and every value; null when nothing. */
export function outsideTheContract(body: unknown, ticks: Pick<Ticks, "repos" | "skills">): string | null {
  const only = (o: Obj, allowed: string[], where: string) => {
    const extra = Object.keys(o).find((k) => !allowed.includes(k));
    if (extra !== undefined) throw `${where} has ${extra}`;
  };
  const object = (v: unknown, where: string): Obj => {
    if (!isObject(v)) throw `${where} isn't an object`;
    return v;
  };
  const counts = (v: unknown, allowed: string[], where: string) => {
    const o = object(v, where);
    only(o, allowed, where);
    if (!Object.values(o).every(isCount)) throw `${where} has a value that isn't a count`;
  };
  try {
    const b = object(body, "the body");
    only(b, ["v", "today", "completeFrom", "unreadable", "ticksVersion", "days"], "the body");
    if (b.v !== 1 || !isDay(b.today)) throw "v or today";
    const from = object(b.completeFrom, "completeFrom");
    only(from, [...AGENTS, "handovers"], "completeFrom");
    if (!Object.values(from).every(isDay)) throw "completeFrom has a value that isn't a day";
    if (!Array.isArray(b.unreadable) || !b.unreadable.every((a) => AGENTS.includes(a as string))) throw "unreadable";
    if (b.ticksVersion !== undefined && !Number.isSafeInteger(b.ticksVersion)) throw "ticksVersion";
    if (!Array.isArray(b.days) || b.days.length > 31 || new Set(b.days.map((d: Obj) => d.day)).size !== b.days.length) throw "days";
    for (const d of b.days.map((x) => object(x, "a day"))) {
      only(d, ["day", "agents", "counts", "repos", "skills"], "a day");
      if (!isDay(d.day) || d.day > b.today) throw "a day's date";
      const agents = object(d.agents, "agents");
      only(agents, AGENTS, "agents");
      for (const [agent, value] of Object.entries(agents)) {
        // Only the last request of a pass says it (section 3).
        if (from[agent] !== undefined && d.day < (from[agent] as string)) throw `a day before ${agent}'s completeFrom`;
        const { tokens, ...numbers } = object(value, agent);
        counts(numbers, ["started", "active", "subagents"], agent);
        if (!Array.isArray(tokens) || tokens.length > 20) throw "tokens";
        for (const t of tokens) {
          const { model, ...kinds } = object(t, "a model's tokens");
          if (typeof model !== "string" || !/^[a-z0-9][a-z0-9.-]{0,63}$/.test(model)) throw "a model's name";
          counts(kinds, ["written", "newRead", "reRead"], "a model's tokens");
        }
      }
      counts(d.counts, ["skills", "unplaced", "handoversSent", "handoversTaken", "conflicts"], "counts");
      if (d.repos !== undefined) counts(d.repos, ticks.repos, "repos");
      if (d.skills !== undefined) counts(d.skills, ticks.skills, "skills");
    }
    return null;
  } catch (why) {
    if (typeof why === "string") return why;
    throw why;
  }
}

export interface FakeAccounts {
  origin: string;
  on: boolean;
  ticks: Ticks;
  nextSeconds: number;
  account: { email: string; name: string | null };
  /** Every request, in order. */
  requests: { route: string; authorization: string | undefined; body: Obj }[];
  /** What was outside the contract, if anything. */
  refusals: string[];
  /** What it keeps per computer id and day, by section 4's rules. */
  days: Map<string, Map<string, DayTotals>>;
  /** What the last request said of the ticks: with none, the page waits for this computer. */
  ticksDone: number | undefined;
  /** Answers one request in place of the usual answer, or, returning nothing, just sees it. */
  before: ((route: string, body: Obj) => { status: number; body?: unknown; headers?: Record<string, string> } | void) | null;
  code(): string;
  end(key: string, why: "computer-removed" | "profile-deleted"): void;
  isLive(key: string): boolean;
  /** The totals requests. */
  totals(): TotalsRequest[];
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex");

export async function fakeAccounts(): Promise<FakeAccounts> {
  const codes = new Set<string>();
  const keys = new Map<string, { computer: string; ended?: string }>();
  const a: FakeAccounts = {
    origin: "",
    on: true,
    ticks: { version: 1, repos: [], skills: [] },
    nextSeconds: 3600,
    account: { email: "ana@example.com", name: "Ana" },
    requests: [],
    refusals: [],
    days: new Map(),
    ticksDone: undefined,
    before: null,
    code() {
      const code = randomBytes(32).toString("base64url");
      codes.add(hash(code));
      return code;
    },
    end: (key, why) => void (keys.get(hash(key))!.ended = why),
    isLive: (key) => keys.has(hash(key)) && !keys.get(hash(key))!.ended,
    totals: () => a.requests.filter((r) => r.route === "totals").map((r) => r.body as unknown as TotalsRequest),
  };
  const bad = (why: string) => (a.refusals.push(why), { status: 400, body: { error: "bad-request", message: why } });
  const answer = (route: string, headers: http.IncomingHttpHeaders, body: Obj): { status: number; body?: unknown; headers?: Record<string, string> } => {
    if (headers.origin !== undefined || headers.cookie !== undefined) return { status: 403, body: { error: "no-pages", message: "not for a page" } };
    if (headers["content-type"] !== "application/json") return bad("content-type");
    if (body.v !== 1) return { status: 400, body: { error: "unknown-version", message: "v" } };
    const instead = a.before?.(route, body);
    if (instead) return instead;
    const gone = { status: 410, body: { error: "code-gone", message: "gone" } };
    if (route === "connect/peek") return codes.has(hash(String(body.code))) ? { status: 200, body: a.account } : gone;
    if (route === "connect") {
      if (!codes.delete(hash(String(body.code)))) return gone;
      const computer = body.computer as { id?: unknown; name?: unknown };
      if (Object.keys(body).length !== 3 || !/^[\w-]{22}$/.test(String(computer.id)) || typeof computer.name !== "string" || computer.name.length > 64) return bad("computer");
      for (const k of keys.values()) if (k.computer === computer.id) k.ended ??= "computer-removed";
      const key = randomBytes(32).toString("base64url");
      keys.set(hash(key), { computer: String(computer.id) });
      return { status: 200, body: { key } };
    }
    const held = keys.get(hash(String(headers.authorization ?? "").replace(/^Bearer /, "")));
    if (!held || held.ended) return { status: 401, body: { error: held?.ended ?? "unknown-key", message: "ended" } };
    if (route === "disconnect") return (held.ended = "computer-removed"), { status: 204 };
    if (route !== "totals") return { status: 404, body: { error: "not-found", message: "no" } };
    // A name ticked until a moment ago is dropped below, not refused.
    const wrong = outsideTheContract(body, a.before ? { repos: names(body, "repos"), skills: names(body, "skills") } : a.ticks);
    if (wrong) return bad(wrong);
    const request = body as unknown as TotalsRequest;
    if (a.on) {
      const kept = a.days.get(held.computer) ?? new Map<string, DayTotals>();
      a.days.set(held.computer, kept);
      const ticked = (of: Record<string, number> | undefined, allowed: string[]) => of && Object.fromEntries(Object.entries(of).filter(([n]) => allowed.includes(n)));
      for (const d of request.days) {
        const [repos, skills] = [ticked(d.repos, a.ticks.repos), ticked(d.skills, a.ticks.skills)];
        const before = kept.get(d.day);
        kept.set(d.day, { ...before, ...d, agents: { ...before?.agents, ...d.agents }, ...(repos && { repos }), ...(skills && { skills }) });
      }
      a.ticksDone = request.ticksVersion;
    }
    return { status: 200, body: { on: a.on, ticks: a.ticks, nextSeconds: a.nextSeconds } };
  };
  const server = http.createServer((req, res) => {
    let text = "";
    req.on("data", (chunk) => (text += String(chunk)));
    req.on("end", () => {
      const route = (req.url ?? "").replace("/computer/v1/", "");
      const body = JSON.parse(text) as Obj;
      a.requests.push({ route, authorization: req.headers.authorization, body });
      const r = req.method === "POST" ? answer(route, req.headers, body) : { status: 405 };
      res.writeHead(r.status, { "content-type": "application/json", ...r.headers });
      res.end(r.body === undefined ? undefined : JSON.stringify(r.body));
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  a.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return a;
}

const names = (body: Obj, of: "repos" | "skills") => (Array.isArray(body.days) ? body.days : []).flatMap((d: Obj) => Object.keys((d[of] ?? {}) as Obj));
