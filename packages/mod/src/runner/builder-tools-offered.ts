// Which offices give an ordinary session's agent the employee builder's tools (isoplan-app#456, ADR
// 0002: Claude Code is a shortcut to the builder): those the session's own link is connected to, so
// they take its repo, whose link carries the "Employee builder" family (its directory said
// `employeeBuilder`, builder-employee-link.ts). Each session whose hooks module is connected is sent
// an `employee-builder-tools` line with that list, in config.json's order, whenever it changes;
// the hooks module registers the tools once the list is not empty (hooks/builder-tools-register.ts),
// and its calls go to the first office in it.
//
// - What a session's link says comes from its status lines, as main.ts taps them on their way to the
//   hooks module; an office's family from its links, looked at again on `changed` (a directory came,
//   a link closed).
// - A hooks module that connects again starts with no list, so the session's list is sent afresh
//   once its report says its links again.
// - The builder's own session is sent none: it has the tools from the runner's local MCP endpoint
//   (builder-session.ts), and would have them twice.

import type { DataLayerLine, StatusLine } from "../lines.js";

export interface BuilderToolsOfferedOptions {
  /** The offices in config.json's order. */
  offices: readonly string[];
  /** Whether office `server`'s link carries the "Employee builder" family now. */
  offers: (server: string) => boolean;
  /** Sends the session's hooks module a line, if one is connected. */
  send: (session: string, line: DataLayerLine) => void;
}

export interface BuilderToolsOffered {
  /** A status line of session `session`'s report, on its way to the hooks module; `builder` when it is an employee builder's own session. */
  status(session: string, line: StatusLine, builder: boolean): void;
  /** An office's family may have changed: every session's list is looked at again. */
  changed(): void;
  /** Session `session`'s hooks module connected again, or went. */
  rehooked(session: string): void;
  /** The offices that give session `session` the tools now. */
  servers(session: string): string[];
}

export function createBuilderToolsOffered(o: BuilderToolsOfferedOptions): BuilderToolsOffered {
  // The offices each session's link is connected to, and the list last sent to its hooks module.
  const connected = new Map<string, Set<string>>();
  const sent = new Map<string, string>();

  const servers = (session: string) => o.offices.filter((server) => connected.get(session)?.has(server) && o.offers(server));

  const look = (session: string) => {
    const now = servers(session);
    const text = JSON.stringify(now);
    if ((sent.get(session) ?? "[]") === text) return;
    sent.set(session, text);
    o.send(session, { type: "employee-builder-tools", servers: now });
  };

  return {
    status(session, line, builder) {
      if (builder) return;
      const set = connected.get(session) ?? new Set<string>();
      connected.set(session, set);
      if (line.state === "connected") set.add(line.server);
      else set.delete(line.server);
      look(session);
    },
    changed() {
      for (const session of connected.keys()) look(session);
    },
    rehooked(session) {
      connected.delete(session);
      sent.delete(session);
    },
    servers,
  };
}
