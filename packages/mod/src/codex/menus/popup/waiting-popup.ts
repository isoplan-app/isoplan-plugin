// Opens the menu of a waiting handover in a Codex window whose person has a footer of their own, before
// they type anything. Codex tells nobody of such a window: its session has had no hook and no footer read,
// and Isoplan's server in it isn't even started. So Isoplan's app looks for it itself, with Codex's
// background server, and has the Isoplan inside that session show the menu (waiting-tool.ts). A take
// picked there is typed for them, as the session's first prompt.
//
// It looks only while a handover waits, on a computer whose Codex footer isn't Isoplan's, and asks once
// for each handover in each window. A window the background server doesn't hold is offered the handover
// with its first prompt (first-prompt.ts).

import { CODEX_WORDS } from "../../../agent-words.js";
import type { Config } from "../../../data-layer/config.js";
import type { SessionNotice } from "../../../lines.js";
import type { CodexRecord } from "../../../runner/codex-record.js";
import { hasIsoplansFooter } from "../own-footer.js";
import { WAITING_TOOL, type WaitingAnswer } from "../waiting-answer.js";
import { openBackgroundServer, serverSince, type BackgroundServer } from "./background-server.js";

export interface WaitingPopupsOptions {
  /** Where Codex is on this computer; null when it isn't known, or has no Isoplan. */
  codex: () => Promise<CodexRecord | null>;
  /** The handovers that wait for this computer's person, each with whether a session in `folder` can take it. */
  notices: (session: string, folder: string) => Promise<SessionNotice[]>;
  /** The app has heard of the session itself: its footer or one of its hooks. */
  isKnown: (session: string) => boolean;
  config: () => Promise<Pick<Config, "codexPopupLookSeconds">>;
  log: (text: string) => void;
  connect?: typeof openBackgroundServer;
}

/** With `codexPopupLookSeconds` at 4, a server that doesn't answer is tried every four minutes in the end. */
const MAX_DOUBLINGS = 6;

/** Looks from now on; the answer stops it. */
export function openWaitingPopups({ codex, notices, isKnown, config, log, connect = openBackgroundServer }: WaitingPopupsOptions): () => void {
  // The handovers each window was asked about, by its thread.
  const asked = new Map<string, Set<string>>();
  // The windows with a menu open now, by their threads.
  const open = new Set<string>();
  let server: BackgroundServer | null = null;
  // One that was cut off leaves its socket. Each try runs Codex, so the same one is tried ever less often.
  let failed: { since: number; tries: number; until: number } | null = null;
  let isStopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let said = "";

  // In no folder a handover is only counted, not placed.
  const isAnyWaiting = async () => (await notices("", "")).length > 0;

  async function look(): Promise<void> {
    // What is picked in an open menu comes back over the same connection.
    if (open.size && server?.isOpen()) return offerAll(server);
    const record = (await isAnyWaiting()) ? await codex() : null;
    const since = record && serverSince(record);
    if (!record || since === null || (await hasIsoplansFooter(record.home))) {
      server?.close();
      server = null;
      return;
    }
    if (!server?.isOpen()) {
      const before = failed?.since === since ? failed : null;
      if (before && Date.now() < before.until) return;
      const tries = (before?.tries ?? 0) + 1;
      failed = { since, tries, until: Date.now() + (await config()).codexPopupLookSeconds * 1000 * 2 ** Math.min(tries, MAX_DOUBLINGS) };
      server = await connect(record);
      failed = null;
    }
    await offerAll(server);
  }

  async function offerAll(from: BackgroundServer): Promise<void> {
    const threads = await from.threads();
    for (const thread of asked.keys()) if (!threads.includes(thread)) asked.delete(thread);
    for (const thread of threads) if (!isKnown(thread) && !open.has(thread)) await offer(from, thread);
  }

  async function offer(from: BackgroundServer, thread: string): Promise<void> {
    const session = await from.session(thread);
    if (!session?.isUnused || session.isSubagents) return;
    const { folder } = session;
    const before = asked.get(thread) ?? new Set();
    const codes = (await notices(thread, folder)).flatMap((notice) => (notice.kind === "handover-waiting" && notice.here ? [notice.code] : []));
    if (codes.every((code) => before.has(code))) return;
    asked.set(thread, new Set([...before, ...codes]));
    // It stays open while the person is away, and other windows are looked at meanwhile.
    open.add(thread);
    void ask(from, thread, folder)
      .catch((err: unknown) => log(`a waiting handover's menu couldn't be opened in Codex session ${thread}: ${String((err as Error)?.message ?? err)}`))
      .finally(() => open.delete(thread));
  }

  async function ask(from: BackgroundServer, thread: string, folder: string): Promise<void> {
    const { take } = JSON.parse(await from.callIsoplan(thread, WAITING_TOOL, { folder })) as WaitingAnswer;
    if (take) await from.prompt(thread, CODEX_WORDS.takeCommand(take));
  }

  const next = async () => {
    try {
      await look();
      if (!failed) said = "";
    } catch (err) {
      const why = String((err as Error)?.message ?? err);
      // It is tried again and again: said once.
      if (why !== said) log(`couldn't ask Codex's background server for its sessions: ${why}`);
      said = why;
    }
    if (isStopped) return;
    const { codexPopupLookSeconds } = await config();
    timer = setTimeout(() => void next(), codexPopupLookSeconds * 1000);
    timer.unref?.();
  };
  void next();

  return () => {
    isStopped = true;
    if (timer) clearTimeout(timer);
    server?.close();
  };
}
