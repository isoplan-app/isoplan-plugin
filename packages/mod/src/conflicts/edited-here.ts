// What this computer's Isoplan app knows of the files its sessions edited (isoplan-app#490): where each one
// an office names by its key alone is, whether two sessions share it, and which agent hears about it. It is
// kept for a while after a session's window closes, since the other side of a conflict may ask then. The
// app that starts again reads each open session's edits of the last while anew (attribution.ts).

import fs from "node:fs";
import path from "node:path";
import { leadId, parseSessionId } from "@isoplan/protocol/session-id";
import { editedKey, type EditedFile, type EditedFiles } from "../data-layer/edited-files.js";
import { pathKey } from "../data-layer/git.js";
import { fileAsItIs, type FileAsItWas } from "./written.js";

/** `asHeard`: the file as it was when this computer's app heard of the edit, which may be before it was written; null when it wasn't there. */
export type EditHere = EditedFile & { asHeard: FileAsItWas | null };

/** One pass over a session, as the data layer read it. */
export interface SessionPass {
  edited: EditedFiles;
  agents: readonly { id: string; status: string; task: string | null }[];
  /** The session's folder. */
  folder: string;
}

export interface EditedHere {
  pass(session: string, pass: SessionPass): void;
  /** Where `agent`'s edit of the file with this key is, or else that session's newest one; null when this computer knows of none. */
  find(session: string, agent: string, key: string): EditHere | null;
  /** Whether `other` edited this very file too: a session in the same folder. */
  shares(file: string, key: string, other: string): boolean;
  /** A path in the session's folder, for what holds for the whole repo; null when it isn't known. */
  aFileOf(session: string): string | null;
  /** The file as its session's agent knows it. */
  nameOf(session: string, file: string): string;
  /** The agent that hears about `agent`'s edit: itself, or its session's lead once it has finished. `subagent`: then what it was started for, if that is known. */
  whoHears(session: string, agent: string): { agent: string; subagent?: string | null };
  /** The session's window is closed. */
  closed(session: string): void;
}

interface Known {
  edited: Map<string, EditHere>;
  agents: SessionPass["agents"];
  folder: string;
  closedAt: number | null;
}

/** An office asks about a file that was edited in the last half hour, and waits a few hours for an answer. */
const KEEP_MS = 6 * 60 * 60 * 1000;
const RUNNING = new Set(["working", "stalled"]);

export function createEditedHere({ now = Date.now, keepMs = KEEP_MS }: { now?: () => number; keepMs?: number } = {}): EditedHere {
  const sessions = new Map<string, Known>();
  const inFile = (session: string, key: string) => [...(sessions.get(session)?.edited ?? [])].filter(([k]) => k.endsWith(`\n${key}`)).map(([, file]) => file);
  const real = (file: string) => {
    try {
      return pathKey(fs.realpathSync(file));
    } catch {
      return pathKey(path.resolve(file));
    }
  };
  return {
    pass(session, { edited, agents, folder }) {
      const known = sessions.get(session) ?? { edited: new Map(), agents, folder, closedAt: null };
      for (const [key, file] of edited) {
        const before = known.edited.get(key);
        if (before?.at !== file.at || before.path !== file.path) known.edited.set(key, { ...file, asHeard: fileAsItIs(file.path) });
      }
      sessions.set(session, Object.assign(known, { agents, folder, closedAt: null }));
    },
    find: (session, agent, key) => sessions.get(session)?.edited.get(editedKey(agent, key)) ?? inFile(session, key).sort((a, b) => b.at - a.at)[0] ?? null,
    shares: (file, key, other) => inFile(other, key).some((theirs) => real(theirs.path) === real(file)),
    aFileOf(session) {
      const folder = sessions.get(session)?.folder;
      return folder ? path.join(folder, "file") : null;
    },
    nameOf(session, file) {
      const folder = sessions.get(session)?.folder;
      const inside = folder ? path.relative(folder, file) : "..";
      return (inside && !inside.startsWith("..") && !path.isAbsolute(inside) ? inside : file).replace(/\\/g, "/");
    },
    whoHears(session, agent) {
      const id = parseSessionId(session);
      const lead = id ? leadId(id.source, id.id) : agent;
      if (agent === lead) return { agent };
      const fact = sessions.get(session)?.agents.find((a) => a.id === agent);
      return fact && RUNNING.has(fact.status) ? { agent } : { agent: lead, subagent: fact?.task ?? null };
    },
    closed(session) {
      const known = sessions.get(session);
      if (known) known.closedAt ??= now();
      for (const [id, { closedAt }] of sessions) if (closedAt !== null && now() - closedAt >= keepMs) sessions.delete(id);
    },
  };
}
