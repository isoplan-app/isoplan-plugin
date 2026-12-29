// The items of Codex's own footer, which isn't there while Isoplan's is: those the person has on, in
// their order, one text that is said, coloured, parted and broken over rows as Codex's own is. Codex gives
// what they are made of with every read; of git it says nothing, so the branch and the project's name are
// looked up here. Left out are a pull request's number, the lines a branch changed and a plan's progress,
// which only Codex itself knows. The speed after the model ("fast") is Codex's too: neither its own footer
// nor what it gives has it before a session's first prompt.

import os from "node:os";
import path from "node:path";
import { isForIsoplan } from "../prompt/for-isoplan.js";
import { number, object, text, type Snapshot } from "../thread/snapshot.js";
import type { Thread } from "../thread/thread.js";
import { textWidth } from "../../band/text-width.js";
import { theirs, together } from "./flow.js";
import type { Element, StatusColor } from "./ui-tree.js";

/** What git says of a folder: its branch, and the name of its repo's own folder. */
export type FolderInGit = (folder: string) => { branch: string | null; project: string } | null;

// What Codex shows a person who never chose, but for the session's name.
const DEFAULT_ITEMS = ["model-with-reasoning", "current-dir"];
/** Between two items. Its grey is the one Codex mixes from Windows Terminal's own colours, and reads on a light ground too. */
const PARTED: Element = { type: "text", props: { color: "#7f7f7f" }, children: [" · "] };
// Codex says each whole. More than any folder or name has: only what was made to take the footer over is cut here.
const ITEM_COLUMNS = 400;
// One no longer than this goes to the next row whole: a model's name isn't read across two.
const NEVER_PARTED_COLUMNS = 24;

interface Known {
  snapshot: Snapshot;
  thread: Record<string, unknown>;
  folder: string | null;
  git: () => ReturnType<FolderInGit>;
}
type Item = [StatusColor, (known: Known) => string | null | false | undefined];

const model = ({ thread }: Known) => object(thread.model);
const reasoning = (known: Known) => text(model(known).reasoning_level) ?? "default";
const tier = (known: Known) => text(model(known).service_tier_display_name);
const context = ({ thread }: Known) => object(object(thread.usage).context);
const cost = ({ thread }: Known) => object(object(thread.usage).cost);
const total = ({ thread }: Known) => object(object(thread.usage).total);
const said = (value: unknown, say: (n: number) => string) => {
  const n = number(value);
  return n === null ? null : say(n);
};
const sum = (tokens: Record<string, unknown>, ...of: string[]) => of.reduce((all, name) => all + (number(tokens[name]) ?? 0), 0);
const STATES: Record<string, string> = { starting: "Starting", ready: "Ready", working: "Working", waiting: "Waiting", thinking: "Thinking" };

const ITEMS: Record<string, Item> = {
  model: ["status-model", (k) => text(model(k).display_name)],
  "model-with-reasoning": ["status-model", (k) => text(model(k).display_name) && [text(model(k).display_name), text(model(k).reasoning_level) ?? "default", tier(k)?.toLowerCase()].filter(Boolean).join(" ")],
  reasoning: ["status-model", reasoning],
  "current-dir": ["status-path", ({ folder }) => folder && folderText(folder)],
  "project-name": ["status-path", ({ folder, git }) => folder && (git()?.project ?? (path.basename(folder) || folder))],
  "git-branch": ["status-branch", ({ git }) => git()?.branch],
  "run-state": ["status-state", ({ snapshot }) => snapshot.state && STATES[snapshot.state]],
  "context-remaining": ["status-usage", (k) => said(context(k).used_percentage, (used) => `Context ${100 - Math.min(100, Math.round(used))}% left`)],
  "context-used": ["status-usage", (k) => said(context(k).used_percentage, (used) => `Context ${Math.min(100, Math.round(used))}% used`)],
  "context-window-size": ["status-usage", (k) => said(context(k).context_window_size, (size) => `${compact(size)} window`)],
  "used-tokens": ["status-usage", (k) => sum(total(k), "other_input_tokens", "cache_write_input_tokens", "output_tokens") > 0 && `${compact(sum(total(k), "other_input_tokens", "cache_write_input_tokens", "output_tokens"))} used`],
  "total-input-tokens": ["status-usage", (k) => said(total(k).total_input_tokens, (n) => `${compact(n)} in`)],
  "total-output-tokens": ["status-usage", (k) => said(total(k).output_tokens, (n) => `${compact(n)} out`)],
  "thread-credits": ["status-usage", (k) => said(cost(k).total_credits, (n) => `${compact(n)} credits`)],
  "estimated-thread-cost": ["status-usage", (k) => said(cost(k).total_cost_usd, (usd) => `~$${usd.toFixed(usd > 0 && usd < 0.01 ? 4 : 2)}`)],
  "five-hour-limit": ["status-limit", (k) => limitText(k, (minutes) => minutes < DAY, "primary_limit")],
  "weekly-limit": ["status-limit", (k) => limitText(k, (minutes) => minutes > DAY, "secondary_limit")],
  "codex-version": ["status-metadata", ({ snapshot }) => snapshot.codex],
  hostname: ["status-metadata", () => os.hostname()],
  "thread-id": ["status-metadata", ({ snapshot }) => snapshot.thread],
  profile: ["status-metadata", ({ snapshot }) => labelled("profile", object(snapshot.sent.config).profile)],
  provider: ["status-metadata", (k) => labelled("provider", model(k).provider)],
  permissions: ["status-mode", ({ thread }) => text(object(thread.permissions).display_name)],
  "approval-mode": ["status-mode", ({ snapshot: { approvals, reviewer } }) => (approvals === "on-request" ? (reviewer === "auto-review" ? "Approve for me" : "Ask for approval") : approvals)],
  "fast-mode": ["status-mode", (k) => tier(k) ?? "Standard"],
  daybreak: ["status-mode", (k) => `Daybreak ${/^daybreak/.test(text(model(k).access_program) ?? "") ? "on" : "off"}`],
  "raw-output": ["status-mode", ({ snapshot }) => object(snapshot.sent.app).display_mode === "raw" && "raw output"],
  // Codex names a session with the person's first words; where those were for Isoplan, they say nothing of it.
  "thread-name": ["status-thread", ({ snapshot: { name } }) => name !== null && !isForIsoplan(name) && name],
  "thread-title": ["status-thread", ({ snapshot: { name, thread } }) => (name !== null && !isForIsoplan(name) ? name : thread)],
  "workspace-headline": ["status-thread", ({ snapshot }) => text(object(object(snapshot.sent.account).workspace).headline)],
};

/** The items as they are now, with what parts them. One that Codex has nothing to say of yet, or that is new to Isoplan, is left out. */
export function codexItems({ snapshot, folder }: Pick<Thread, "snapshot" | "folder">, folderInGit: FolderInGit): Element[] {
  if (!snapshot) return [];
  const at = snapshot.folder ?? folder;
  const known: Known = { snapshot, thread: object(snapshot.sent.thread), folder: at, git: () => (at === null ? null : folderInGit(at)) };
  const items = (snapshot.items.length ? snapshot.items : DEFAULT_ITEMS).flatMap((name): Element[] => {
    const [color, say] = Object.hasOwn(ITEMS, name) ? ITEMS[name]! : [];
    const words = say?.(known);
    if (!color || !words) return [];
    const said = theirs(words, ITEM_COLUMNS);
    return [{ type: "text", props: { color }, children: [textWidth(said) > NEVER_PARTED_COLUMNS ? said : together(said)] }];
  });
  return items.flatMap((item, i) => (i ? [PARTED, item] : [item]));
}

const labelled = (label: string, value: unknown) => text(value) && `${label}: ${text(value)}`;

/**
 * The home folder as Codex knows it: on Windows the one the system has for the person, whatever USERPROFILE
 * says, and elsewhere HOME's.
 */
function homeFolder(): string {
  if (process.platform !== "win32") return os.homedir();
  try {
    return os.userInfo().homedir;
  } catch {
    return os.homedir();
  }
}
const home = homeFolder();

/** The folder from the person's home on. */
function folderText(folder: string): string {
  const fromHome = path.relative(home, folder);
  const isInHome = !fromHome.startsWith("..") && !path.isAbsolute(fromHome);
  return isInHome ? ["~", ...(fromHome ? [fromHome] : [])].join(path.sep) : folder;
}

const DAY = 24 * 60;

/** How much is left of the account's limit whose window `isIt`: the one of that place where none says its length. */
function limitText({ snapshot }: Known, isIt: (minutes: number) => boolean, place: "primary_limit" | "secondary_limit"): string | null {
  const all = object(snapshot.sent.account).rate_limits;
  const limits = object((Array.isArray(all) ? all : []).find((limit) => object(limit).limit_id === "codex"));
  const windows = [limits.primary_limit, limits.secondary_limit].map(object);
  const limit = windows.find((window) => number(window.window_minutes) !== null && isIt(number(window.window_minutes)!)) ?? (number(object(limits[place]).window_minutes) === null ? object(limits[place]) : {});
  const used = number(limit.used_percent);
  if (used === null) return null;
  const hours = (number(limit.window_minutes) ?? (place === "primary_limit" ? 300 : 7 * DAY)) / 60;
  const label = hours < 24 ? `${Math.round(hours)}h` : hours <= 7 * 24 * 1.05 ? "weekly" : "monthly";
  return `${label} ${Math.round(100 - Math.min(100, Math.max(0, used)))}% left`;
}

/** A count in three digits at most, as Codex writes one: 842, 1.23K, 12.5M. */
function compact(count: number): string {
  if (count < 1000) return String(Math.round(Math.max(0, count) * 10) / 10);
  const [size, unit] = ([[1e12, "T"], [1e9, "B"], [1e6, "M"]] as const).find(([size]) => count >= size * 0.9995) ?? [1e3, "K"];
  const scaled = count / size;
  return `${Number(scaled.toFixed(scaled < 10 ? 2 : scaled < 100 ? 1 : 0))}${unit}`;
}
