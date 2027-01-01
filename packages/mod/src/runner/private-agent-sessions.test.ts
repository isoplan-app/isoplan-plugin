// What two offices that take the same repo hear of a Codex session that holds the words of a multiplayer
// session in one of them (isoplan-app#530), and of its forks: through all of the runner's own parts.

import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import type { ForkedFrom } from "../data-layer/agent-events/event.js";
import { by } from "../data-layer/agent-events/sessions-fixture.js";
import { computerWithRepo, standInOffice } from "../data-layer/hook-fed-fixture.js";
import { colleagueSessionsPath } from "../multiplayer/colleague-sessions.js";
import { closing, runner } from "./agent-sessions-fixture.js";

vi.setConfig({ testTimeout: 60000 });

afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
  vi.unstubAllEnvs();
});

type Office = Awaited<ReturnType<typeof standInOffice>>;
type Session = Record<string, unknown>;

/** All an office was told of the session with this bare id, over every link; the last it said of the session itself. */
const saidOf = (office: Office, session: string) => office.connections.filter((messages) => JSON.stringify(messages).includes(`codex:${session}`));
const latest = (office: Office, session: string): Session | undefined =>
  saidOf(office, session)
    .flat()
    .flatMap((m): Session[] => {
      const { facts, upsert } = m as unknown as Record<"facts" | "upsert", { session?: Session } | undefined>;
      const said = facts?.session ?? upsert?.session;
      return said ? [said] : [];
    })
    .at(-1);

/** This computer reports to both offices, and `works` has a session do one turn, in which SAMS WORDS are said. */
async function twoOffices(originOf?: () => Promise<ForkedFrom | null>) {
  const [ours, other] = [await standInOffice(), await standInOffice()];
  closing.push(ours.close, other.close);
  const { claudeDir, repo } = computerWithRepo(ours.url);
  fs.writeFileSync(path.join(claudeDir, "isoplan", "config.json"), JSON.stringify({ streamSeconds: 0.2, servers: [{ label: "ours", server: ours.url }, { label: "other", server: other.url }] }));
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  const r = await runner(claudeDir, {}, { offices: 2, ...(originOf && { originOf }) });
  const works = async (session: string, { forkedFrom, connected = { multiplayer: true } }: { forkedFrom?: ForkedFrom; connected?: { multiplayer?: true } } = {}) => {
    const lead = by(session, repo, { start: Date.now() - 10_000 });
    const { lines } = await r.connect(session, repo, connected);
    await r.event({ ...lead.start(forkedFrom ? "fork" : "startup"), ...(forkedFrom && { forkedFrom }) });
    const recorded = fs.existsSync(colleagueSessionsPath(claudeDir)) && fs.readFileSync(colleagueSessionsPath(claudeDir), "utf8").includes(`"${session}"`);
    for (const e of [lead.prompt("SAMS IDEA"), lead.patch("cart.ts"), lead.model({ input: 100, output: 5 }), lead.stop("SAMS WORDS")]) await r.event(e);
    return { lines, lead, /** It was on the record as its agent went on from its start. */ recorded };
  };
  return { ours, other, r, works };
}
const soon = { timeout: 20000 };
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 1500));

test("a colleague's Codex session goes to its owner's office alone, under its title, and so do its forks, each on the record before its agent's first call", async () => {
  const { ours, other, r, works } = await twoOffices();
  await r.colleagues.add({ session: "noors", server: ours.url, owner: "Adam", at: "2026-12-29T10:00:00.000Z" });
  await works("noors");
  // The second names a session nothing was asked of, which Isoplan never heard of.
  const fork = await works("fork", { forkedFrom: { sessions: ["noors"], isAll: true } });
  const further = await works("further", { forkedFrom: { sessions: ["noors", "between"], isAll: true } });
  expect([fork.recorded, further.recorded]).toEqual([true, true]);
  expect(fork.lines).toContainEqual({ type: "multiplayer-colleague-session", owner: "Adam" });
  for (const session of ["noors", "fork", "further"]) await expect.poll(() => latest(ours, session), soon).toMatchObject({ title: "Multiplayer with Adam", multiplayer: true });
  expect(latest(ours, "further")).toMatchObject({ copiedFrom: ["codex:noors", "codex:between"] });
  await aWhile();
  expect(other.connections).toEqual([]);
  expect([r.office.mayAsk("noors", other.url), r.office.mayAsk("fork", other.url)]).toEqual(["no", "no"]);
});

test("once a colleague joined a Codex session, the other office sees it at work and gets no word of it; nor of its fork", async () => {
  const { ours, other, r, works } = await twoOffices();
  r.owners.live("adams", [ours.url]);
  await works("adams");
  await works("fork", { forkedFrom: { sessions: ["adams"], isAll: true } });
  await works("ordinary");
  for (const session of ["adams", "fork"]) {
    await expect.poll(() => JSON.stringify(saidOf(ours, session)), soon).toContain("SAMS WORDS");
    await expect.poll(() => JSON.stringify(saidOf(other, session)), soon).toContain("cart.ts");
    expect(latest(other, session)).toMatchObject({ multiplayerElsewhere: "joined-there", titleFrom: "branch" });
  }
  // Any other session's words go to both, as ever.
  await expect.poll(() => JSON.stringify(saidOf(other, "ordinary")), soon).toContain("SAMS WORDS");
  await aWhile();
  for (const session of ["adams", "fork"]) expect(JSON.stringify(saidOf(other, session))).not.toContain("SAMS");
});

test("a fork that may hold a colleague's conversation is told to no office until Codex says of what it is one", async () => {
  let origin: ForkedFrom | null = null;
  const { ours, other, r, works } = await twoOffices(async () => origin);
  await r.colleagues.add({ session: "noors", server: ours.url, owner: "Adam", at: "2026-12-29T10:00:00.000Z" });
  await works("fork", { forkedFrom: { sessions: ["between"], isAll: false } });
  expect(await r.codex.about("fork")).toMatchObject({ mayBeACopy: true });
  await aWhile();
  expect([ours.connections, other.connections]).toEqual([[], []]);
  expect(r.office.mayAsk("fork", ours.url)).toBe("no");
  origin = { sessions: ["noors", "between"], isAll: true };
  await expect.poll(() => latest(ours, "fork"), soon).toMatchObject({ title: "Multiplayer with Adam" });
  expect(await r.codex.about("fork")).not.toHaveProperty("mayBeACopy");
  await aWhile();
  expect(other.connections).toEqual([]);
});

test("a fork that isn't handed over since nobody knows what it is a copy of can be on a later try, though it isn't reported", async () => {
  let origin: ForkedFrom | null = null;
  const { ours, r } = await twoOffices(async () => origin);
  await r.colleagues.add({ session: "noors", server: ours.url, owner: "Adam", at: "2026-12-29T10:00:00.000Z" });
  await r.connect("fork", "/elsewhere");
  await r.event({ ...by("fork", "/elsewhere").start("fork"), forkedFrom: { sessions: ["between"], isAll: false } });
  expect(await r.codex.about("fork")).toMatchObject({ mayBeACopy: true });
  origin = { sessions: ["ordinary", "between"], isAll: true };
  await expect.poll(() => r.codex.about("fork"), soon).not.toHaveProperty("mayBeACopy");
});

test("a Codex session can take part once its own connection says so, also one that is reported already", async () => {
  const { ours, r, works } = await twoOffices();
  const { lead } = await works("s1", { connected: {} });
  await expect.poll(() => latest(ours, "s1"), soon).toMatchObject({ id: "codex:s1" });
  expect(latest(ours, "s1")).not.toHaveProperty("multiplayer");
  await r.connect("s1", (r.sessions.state("s1")!.folder)!, { multiplayer: true });
  await expect.poll(async () => (await r.event(lead.prompt("Go on")), latest(ours, "s1")), soon).toMatchObject({ multiplayer: true });
});
