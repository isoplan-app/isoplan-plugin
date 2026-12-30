// A Codex session for the tests of Isoplan's menus in it, with no Codex: what a person types goes through
// the prompt's own steps, over a folder of a real repo and an office that answers over HTTP. Isoplan's
// app is made up, and keeps what it is asked.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { MultiplayerStart } from "@isoplan/protocol";
import { onTestFinished } from "vitest";
import { remindLaterChoices } from "../../band/remind-later.js";
import type { WaitingHandover } from "../../band/handover-rows.js";
import { numberedChoices } from "../../band/numbered-list.js";
import { defaults, tempRoot } from "../../data-layer/fixture.js";
import type { ChangeDone, SettingsChange } from "../../settings/office.js";
import { offerDrawn } from "../footer/drawn-offer.js";
import { waitingInvitationStep, whileJoiningStep } from "../join/waiting-invitation.js";
import type { Form, FormAnswer, Forms } from "../mcp/forms.js";
import { multiplayerCommand } from "../multiplayer/command.js";
import type { CodexParts } from "../parts.js";
import { runSteps } from "../prompt/chain.js";
import { commandsStep } from "../prompt/commands.js";
import { handoverCommand } from "../prompt/handover-command.js";
import type { PersonsPrompt, PromptStep, Used } from "../prompt/step.js";
import type { TypedBy } from "../prompt/typed-by.js";
import type { ToApp } from "../runner-link/ask-app.js";
import { takeCommand } from "../take/take-command.js";
import type { Snapshot } from "../thread/snapshot.js";
import { createThreads, type Thread } from "../thread/thread.js";
import { openIsoplanMenu } from "./isoplan-menu.js";
import { offerRepoStep } from "./offer-repo.js";
import { withFootersNews } from "./instead-of-footer.js";
import { openListStep } from "./open-list.js";
import { checkRepos, openSettings } from "./settings.js";

export const HANDOVER: WaitingHandover = { server: "wss://acme.example/data-layer", id: "h1", from: "Sam", code: "ABCD-EFGH", repo: "app", title: "Fix the login", here: true, rejectable: true };

/** The session's screen, as far as Isoplan's menus differ by it. */
export interface SessionOptions {
  /** Codex shows menus worked with arrows; what the person does with each. Without it, none is shown. */
  arrows?: (form: Form) => FormAnswer;
  approvals?: string;
  /** Isoplan's footer is on the screen; false: the person has their own. */
  footer?: boolean;
  config?: Partial<typeof defaults>;
  /** What the office made of a change. */
  change?: (change: SettingsChange) => ChangeDone;
  /** What Isoplan's app answers to anything else; without it, that it is done. */
  app?: (message: ToApp) => { text: string; failed?: true; held?: true; start?: MultiplayerStart };
}

export interface TestSession {
  parts: CodexParts;
  thread: Thread;
  /** Sends a prompt, and says what became of it: null when it went on to the model as it was. */
  type(text: string, by?: TypedBy, signal?: AbortSignal): Promise<Used | null>;
  /** The changes the app was asked to make. */
  changes: SettingsChange[];
  asked: ToApp[];
  forms: Form[];
  /** Another session in the same process. */
  another(id: string): TestSession;
  /** The office's repos, and what it says of the person. */
  office: { admin: boolean; repos: string[] };
}

export const HERE = "github.com/team/app";

export async function testSession({ arrows, approvals = "never", footer = true, config = {}, change, app }: SessionOptions = {}): Promise<TestSession> {
  const root = tempRoot();
  const claudeDir = path.join(root, "claude");
  const codexHome = path.join(root, "codex");
  const repo = path.join(root, "app");
  for (const dir of [path.join(claudeDir, "isoplan"), codexHome, repo]) fs.mkdirSync(dir, { recursive: true });
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { windowsHide: true });
  git("init", "-q");
  git("remote", "add", "origin", `https://${HERE}.git`);
  const office = { admin: true, repos: ["github.com/team/site"] };
  const url = await startOffice(office);
  fs.writeFileSync(path.join(claudeDir, "isoplan", "config.json"), JSON.stringify({ servers: [{ label: "Acme", server: url }] }));
  fs.writeFileSync(path.join(claudeDir, "isoplan", "pairing.json"), JSON.stringify({ accounts: {}, offices: { [url]: { "claude:acc-1": { server: url, credential: "cred", token: "token", tokenExpires: Date.now() + 86_400_000 } } } }));
  fs.writeFileSync(path.join(claudeDir, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: "acc-1", displayName: "Ada" } }));
  if (footer) fs.writeFileSync(path.join(codexHome, "config.toml"), '[tui]\nstatus_line_provider = { server = "isoplan", tool = "footer" }\n');
  const env = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = claudeDir;
  onTestFinished(() => void (env === undefined ? delete process.env.CLAUDE_CONFIG_DIR : (process.env.CLAUDE_CONFIG_DIR = env)));

  const threads = createThreads(() => ({ hooks: "approved" }));
  const changes: SettingsChange[] = [];
  const asked: ToApp[] = [];
  const forms: Form[] = [];
  const done = (what: SettingsChange): ChangeDone => {
    if (what.op === "add-repo") office.repos.push(what.project);
    return what.op === "invite" ? { text: `Invite link for ${what.email}. Send it to them:`, link: "https://acme.example/invite/k" } : { text: "Done." };
  };
  const parts: CodexParts = {
    claudeDir,
    codexHome,
    plugin: { root, version: "1.0.0", text: () => "", over: (io) => io },
    config: async () => ({ ...defaults, ...config, servers: [{ label: "Acme", server: url }] }),
    threads,
    askApp: async <Answer>(message: ToApp) => {
      asked.push(message);
      if (message.type !== "settings-change") return { answer: { type: "answer", ...(app?.(message) ?? { text: `${message.type} done.` }) } as Answer };
      changes.push(message.change as SettingsChange);
      return { answer: { type: "answer", ...(change ?? done)(message.change as SettingsChange) } as Answer };
    },
    log: () => {},
  };
  const steps: PromptStep[] = [
    whileJoiningStep(parts),
    openListStep(parts),
    waitingInvitationStep(parts),
    offerRepoStep(parts),
    commandsStep({ handover: handoverCommand(parts), settings: openSettings(parts, "settings"), menu: openIsoplanMenu(parts), people: openSettings(parts, "people"), repos: checkRepos(parts), take: takeCommand(parts), connect: async () => null, multiplayer: multiplayerCommand(parts) }),
  ];
  const shows: Forms = { ask: async (form) => (forms.push(form), arrows ? arrows(form) : { did: "unseen" }) };

  const open = (id: string): TestSession => {
    const thread = threads.of(id);
    thread.folder = repo;
    thread.settingsKey = `key of ${id}`;
    Object.assign(thread.shown, { app: "up", isConnected: true, waiting: new Map(), remindChoices: remindLaterChoices([15], 9) });
    const seen = () => {
      if (!footer) return;
      thread.snapshot = { thread: id, approvals, isUsed: false } as Snapshot;
      thread.readAt = Date.now();
      offerDrawn(thread);
    };
    return {
      parts,
      thread,
      changes,
      asked,
      forms,
      office,
      another: open,
      async type(text, by = "person", signal = new AbortController().signal) {
        // Codex reads the footer all the time.
        seen();
        const prompt: PersonsPrompt = { text, thread, folder: repo, signal, forms: shows, typedBy: async () => by };
        const failed = (why: string) => {
          throw new Error(why);
        };
        const used = await withFootersNews(parts, (typed) => runSteps(steps, typed, failed))(prompt);
        if (used?.to !== "person") thread.isPrompted = true;
        seen();
        return used;
      },
    };
  };
  return open("lead");
}

async function startOffice(office: { admin: boolean; repos: string[] }): Promise<string> {
  const people = [
    { email: "ada@team.com", name: "Ada", role: "admin", state: "joined" },
    { email: "sam@team.com", name: "Sam", role: "member", state: "joined" },
  ];
  const answers: Record<string, () => unknown> = {
    "/data-layer/me": () => ({ admin: office.admin, signIn: true, admins: ["Ada"] }),
    "/data-layer/repos/offices": () => ({ offices: [{ id: "team", name: "Team", repos: office.repos.map((id) => ({ id })) }] }),
    "/data-layer/people": () => people,
  };
  const server = http.createServer((request, response) => {
    const answer = (answers[request.url!] ?? (() => ({ version: String(office.repos.length), repos: office.repos })))();
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => new Promise<void>((resolve) => (server.closeAllConnections(), server.close(() => resolve()))));
  return `ws://127.0.0.1:${(server.address() as AddressInfo).port}/data-layer`;
}

/** The number a choice has in the list that is open. */
export function numberOf(thread: Thread, label: string): string {
  const choices = thread.shown.list ? numberedChoices(thread.shown.list.screen) : [];
  const choice = choices.find(({ text }) => text.includes(label));
  if (!choice) throw new Error(`no ${label} in: ${choices.map(({ text }) => text).join(", ") || "no list"}`);
  return String(choice.number);
}

/** Picks by label with the arrow keys: a string for each menu shown, `null` for Esc, and what to type where a line is asked for. */
export function picking(...picks: (string | null)[]): (form: Form) => FormAnswer {
  return ({ asks, message }) => {
    const next = picks.shift();
    if (next === undefined) throw new Error(`nothing left to pick in: ${message}`);
    if (next === null) return { did: "closed" };
    if ("typed" in asks) return { did: "picked", value: next };
    const choice = asks.choices.find(({ label }) => label.includes(next));
    if (!choice) throw new Error(`no ${next} in: ${asks.choices.map(({ label }) => label).join(", ")}`);
    return { did: "picked", value: choice.value };
  };
}
