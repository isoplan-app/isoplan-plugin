// What each office last said of a Codex session's multiplayer sessions, and the messages of the owner's
// that are still open: its MCP server keeps nothing of its own, and may start again under a report that
// goes on, which says none of it again. In memory alone, for as long as the session is reported.

import type { DataLayerLine } from "../../lines.js";
import type { MultiplayerPointLine, MultiplayerStateLine } from "../../multiplayer/lines.js";

export interface SaidToSession {
  took(line: DataLayerLine): void;
  /** Its agent gave a message an outcome, which the office tells the colleague's session alone. */
  settled(point: string): void;
  /** What a new connection of the session's is told, in order. */
  again(): DataLayerLine[];
}

export function createSaidToSession(): SaidToSession {
  const states = new Map<string, MultiplayerStateLine>();
  const points = new Map<string, MultiplayerPointLine>();
  const isOver = ({ server, point }: MultiplayerPointLine) => !states.get(server)?.sessions.some((fact) => fact.id === point.multiplayer && fact.state !== "ended");
  return {
    took(line) {
      if (line.type === "multiplayer-state") {
        states.set(line.server, line);
        for (const [id, point] of points) if (isOver(point)) points.delete(id);
      } else if (line.type === "multiplayer-point") points.set(line.point.id, line);
    },
    settled: (point) => void points.delete(point),
    // That one ended is news once.
    again: () => [...[...states.values()].map((line) => ({ ...line, sessions: line.sessions.map(({ news: _, ...fact }) => fact) })), ...points.values()],
  };
}
