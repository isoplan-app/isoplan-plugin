import fs from "node:fs";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { connectLockPath } from "../../connect/connect.js";
import { loadConfig } from "../../data-layer/config.js";
import { modDir } from "../../data-layer/fixture.js";
import { nodeIo } from "../../data-layer/io.js";
import { connectScriptPath } from "../../install/runner-copy.js";
import { computer } from "../../install/two-agents-fixture.js";
import { profileDir, profileFiles } from "../../profile/folder.js";
import { madeUpCounts } from "../../profile/made-up-counts.js";
import { endOffer, startOfferDays } from "../../profile/offer.js";
import type { Forms } from "../mcp/forms.js";
import type { CodexParts } from "../parts.js";
import { readPluginFiles } from "../plugin-files.js";
import { createThreads } from "../thread/thread.js";
import { connectOffice } from "../tools/connect-office.js";
import { hooksInCodex } from "./as-connected.js";
import { connectCommand } from "./connect-command.js";
import { connectFromCodex, type ConnectFromCodex } from "./connect-from-codex.js";
import { hooksPath, recordCodex } from "./own-parts.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

const LINK = `isoplan://connect?${new URLSearchParams({ office: "https://office.team.com", code: "c".repeat(43), name: "Team" })}`;
const APPROVE = 'For Codex to report, first close Codex, open it again and choose "Trust all and continue".';

// A computer where Codex has started once with Isoplan. `answer` is the last line that the connect program writes to its log.
async function codexHere(answer: string | null = "connected to wss://office.team.com/data-layer as sam@team.com, added to config.json") {
  const c = computer();
  c.codex.install("0.31.0");
  await c.codex.start("0.31.0");
  await recordCodex(c.claudeDir, c.codex.setUp(), "0.180.0");
  const parts: CodexParts = {
    claudeDir: c.claudeDir,
    codexHome: c.codexHome,
    plugin: readPluginFiles(c.codex.root("0.31.0")),
    config: () => loadConfig(nodeIo(), path.join(modDir, "config.json"), path.join(c.isoplan, "config.json")),
    threads: createThreads(),
    askApp: () => Promise.reject(new Error("not asked")),
    log: () => {},
  };
  const thread = parts.threads.of("t1");
  const started: { args: string[]; cwd: string; env: Record<string, string> }[] = [];
  const connect = (how: Partial<ConnectFromCodex> = {}) =>
    connectFromCodex(parts, {
      link: LINK,
      thread,
      signal: new AbortController().signal,
      isGitHere: async () => true,
      start: async (args, cwd, env) => {
        started.push({ args, cwd, env });
        if (answer) c.write(path.join(c.isoplan, "logs", "connect.log"), `${new Date().toISOString()} [run ${env.ISOPLAN_CONNECT_RUN}] ${answer}\n`);
      },
      ...how,
    });
  return { ...c, parts, thread, started, connect };
}

test("a link starts the program beside Isoplan's app, with the link out of sight of its command line, and says what is still to be done", async () => {
  const c = await codexHere();
  expect(await c.connect()).toBe(`Connected to office.team.com as sam@team.com. ${APPROVE}`);
  expect(c.started).toHaveLength(1);
  const [{ args, cwd, env }] = c.started as [(typeof c.started)[0]];
  expect([args, cwd]).toEqual([[connectScriptPath(c.claudeDir)], c.claudeDir]);
  expect(env.ISOPLAN_CONNECT_URL).toBe(LINK);
  expect(fs.existsSync(hooksPath(c.codexHome))).toBe(true);
  // A second office, once the hooks run: nothing is left to do.
  c.thread.shown.hooks = "approved";
  expect(await c.connect()).not.toContain(APPROVE);
}, 60000);

test("hooks that can't go in are said with it", async () => {
  const c = await codexHere();
  c.write(hooksPath(c.codexHome), "{ broken");
  expect(await c.connect()).toMatch(/^Connected to office\.team\.com .*Isoplan couldn't add its hooks to .*hooks\.json .*Put that file right/s);
});

test.each([
  ["not connected to wss://office.team.com/data-layer: cancelled", "Not connected to office.team.com, because the window was cancelled or ran out of time; press Connect Codex on office.team.com in the browser to try again."],
  ["refused a connect link: another is being handled on this machine", "another window asking to connect is already open on this computer"],
])("when it doesn't end connected, %s, nothing goes in Codex's files", async (line, said) => {
  const c = await codexHere(line);
  expect(await c.connect()).toContain(said);
  expect(fs.existsSync(hooksPath(c.codexHome))).toBe(false);
});

test("what isn't a connect link, and a computer Isoplan isn't on yet, start nothing", async () => {
  const c = await codexHere();
  expect(await c.connect({ link: "isoplan://connect?office=http://evil.example&code=1" })).toMatch(/^Not connected, because .*press Connect Codex/);
  fs.rmSync(connectScriptPath(c.claudeDir));
  expect(await c.connect()).toContain("close Codex, open it again");
  expect(c.started).toEqual([]);
});

const PROFILE = `isoplan://profile?code=${"c".repeat(43)}`;

test("a link from the person's own profile page connects that, with no git and nothing put in Codex's files", async () => {
  const c = await codexHere("profile connected");
  expect(await c.connect({ link: PROFILE, isGitHere: async () => false })).toBe(
    "This computer is connected to your Isoplan profile. Its totals show on your profile page within a few minutes, or once you have opened a new Codex window if Isoplan was only just installed.",
  );
  expect(c.started[0]!.env.ISOPLAN_CONNECT_URL).toBe(PROFILE);
  expect(fs.existsSync(hooksPath(c.codexHome))).toBe(false);
  expect(await c.connect({ link: "isoplan://profile?code=1" })).toBe("Not connected, because the link's code isn't one a profile page makes; press Connect this computer on your Isoplan profile page to try again.");
});

test("someone with no office is told of the profile they can make, once they had their active days and until they have one", async () => {
  const c = await codexHere();
  const folder = profileDir(c.claudeDir);
  const day = (n: number) => `2026-12-0${n}`;
  const { totals } = madeUpCounts({ codex: { from: day(1), days: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((n) => [day(n), {}])) } }, new Date("2026-12-08T12:00:00"));
  c.write(profileFiles(folder).totals, JSON.stringify(totals));
  await startOfferDays(folder, new Date("2026-12-02T12:00:00"));
  expect(await c.connect({ link: null })).not.toContain("profile");
  c.write(profileFiles(folder).offer, JSON.stringify({ v: 1, since: day(1) }));
  expect(await c.connect({ link: null })).toMatch(/^This computer isn't connected to an Isoplan office yet\..* 7 sessions with your coding agents so far\. See them add up on a profile\. It is at https:\/\/accounts\.isoplan\.app\/profile\.$/);
  await endOffer(folder);
  expect(await c.connect({ link: null })).not.toContain("profile");
});

test("no git, or a Codex that is too old, is said plainly before anything else", async () => {
  const c = await codexHere();
  expect(await c.connect({ isGitHere: async () => false })).toBe("Isoplan needs git, and Codex can't find it on this computer: install it from https://git-scm.com/downloads, then close Codex and open it again.");
  c.thread.shown.codexTooOld = "0.170.0";
  expect(await c.connect()).toBe("Isoplan needs Codex 0.178.0 or newer, and this is 0.170.0: update Codex, then open it again.");
  expect(c.started).toEqual([]);
});

test("Esc stops the waiting, while the window goes on by itself", async () => {
  const c = await codexHere(null);
  c.write(connectLockPath(c.claudeDir), JSON.stringify({ pid: process.pid }));
  const stop = new AbortController();
  const said = c.connect({ signal: stop.signal });
  await new Promise((r) => setTimeout(r, 50));
  stop.abort();
  expect(await said).toContain("hasn't been answered yet");
});

test("with an office that ended the pairing, with no link it says so and how to pair again; the link itself is for the person alone", async () => {
  const c = await codexHere();
  const server = "wss://office.team.com/data-layer";
  c.write(path.join(c.isoplan, "config.json"), JSON.stringify({ servers: [{ label: "Team", server }] }));
  const { shown } = c.thread;
  const status = (how: Partial<ConnectFromCodex> = {}) => c.connect({ link: null, ...how });
  // Never paired: nothing has ended.
  expect(await status()).toMatch(/^This computer isn't connected to an Isoplan office yet\./);
  shown.offices.set(server, { type: "status", server, label: "Team", state: "pairing", ended: true });
  expect(await status()).toBe("This computer's pairing with Team has ended. Isoplan shows a link to pair it again, under the prompt or with your next one.");
  shown.pairings.set(server, { type: "pair", server, label: "Team", url: "https://office.team.com/pair/k1", expires: "2027-01-01T00:00:00.000Z" });
  expect(await status()).toBe("This computer's pairing with Team has ended. Open this link and approve it in the browser to pair it again:\nhttps://office.team.com/pair/k1");
  const { text } = await connectOffice(c.parts).run({}, { thread: "t1", signal: new AbortController().signal } as never);
  expect(text).toBe("This computer's pairing with Team has ended. Isoplan shows your person a link to pair it again, under the prompt or with their next one.");
  // Another office goes on.
  const other = "wss://other.team.com/data-layer";
  c.write(path.join(c.isoplan, "config.json"), JSON.stringify({ servers: [{ label: "Team", server }, { label: "Other", server: other }] }));
  c.write(path.join(c.isoplan, "pairing.json"), JSON.stringify({ accounts: {}, offices: { [other]: { any: { server: other, credential: "cred" } } } }));
  shown.hooks = "approved";
  expect(await status()).toMatch(/^This computer is connected to Isoplan at Other \(other\.team\.com\)\.\nThis computer's pairing with Team has ended\. Open this link[^]*k1$/);
});

test("with no office connected, with no link it says both ways to one", async () => {
  const c = await codexHere();
  const status = () => c.connect({ link: null });
  expect(await status()).toBe(
    "This computer isn't connected to an Isoplan office yet. Start one at https://accounts.isoplan.app/start?plan=free, or open your team's office in the browser and press Connect Codex. The steps are at https://docs.isoplan.app/guides/connect-codex.",
  );
  c.write(path.join(c.isoplan, "config.json"), JSON.stringify({ servers: [{ label: "Team", server: "wss://office.team.com/data-layer" }] }));
  expect(await status()).toContain("This computer isn't connected to an Isoplan office yet.");
  expect(fs.existsSync(hooksPath(c.codexHome))).toBe(false);
});

test.each<[string, Awaited<ReturnType<typeof hooksInCodex>>, string]>([
  ["aren't approved yet", "not-approved", ` ${APPROVE}`],
  ["are approved, in a session that was open before", "approved", " This session was open before Isoplan's hooks could run in it: close Codex and open it again."],
  ["have one that is turned off", "turned-off", " One of Isoplan's hooks is turned off in Codex, so Isoplan doesn't get all of a session: turn it on in /hooks."],
  ["can't be asked about", null, ` ${APPROVE}`],
])("connected, with no link it says what is left to do where the hooks %s, and nothing once they run", async (_, is, left) => {
  const c = await codexHere();
  const server = "wss://office.team.com/data-layer";
  c.write(path.join(c.isoplan, "config.json"), JSON.stringify({ servers: [{ label: "Team", server }] }));
  c.write(path.join(c.claudeDir, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: "acc-1" } }));
  c.write(path.join(c.isoplan, "pairing.json"), JSON.stringify({ accounts: {}, offices: { [server]: { "claude:acc-1": { server, credential: "cred" } } } }));
  const status = () => c.connect({ link: null, hooks: async () => is });
  expect(await status()).toBe(`This computer is connected to Isoplan at Team (office.team.com).${left}`);
  // They are put in where they were missing.
  expect(fs.existsSync(hooksPath(c.codexHome))).toBe(true);
  c.thread.shown.hooks = "approved";
  expect(await status()).toBe("This computer is connected to Isoplan at Team (office.team.com).");
});

test("$isoplan:connect says while the window is open that it is, and the model's tool gives the same answer", async () => {
  const c = await codexHere();
  const asked: ConnectFromCodex[] = [];
  let doing: string | null = null;
  const command = connectCommand(c.parts, async (_, how) => {
    asked.push(how);
    doing = c.thread.shown.doing;
    return "Connected.";
  });
  const { signal } = new AbortController();
  const prompt = { text: "", thread: c.thread, folder: "/repo", signal, forms: {} as Forms, typedBy: async () => "person" as const };
  expect(await command(prompt, ` ${LINK} `)).toEqual({ to: "person", say: "Connected." });
  expect(doing).toContain("press Connect there");
  expect(c.thread.shown.doing).toBeNull();
  await command(prompt, "");
  expect(doing).toBeNull();
  expect(asked.map(({ link }) => link)).toEqual([LINK, null]);

  const tool = connectOffice(c.parts);
  expect(await tool.run({}, { thread: "t1", session: "t1", callId: "c1", signal, forms: {} as Forms })).toEqual({ text: expect.stringContaining("isn't connected to an Isoplan office yet") });
});
