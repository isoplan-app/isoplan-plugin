// What Isoplan's app asks of the Isoplan inside a Codex session about what waits for its person, and is
// answered: between popup/waiting-popup.ts and waiting-tool.ts, which run in different programs.

export const WAITING_TOOL = "waiting_handover";

export interface WaitingAnswer {
  /** The take code of the handover the person picked to take, for the app to type the take for them. */
  take?: string;
  /** The person picked to join a multiplayer session: it is joined with the session's first prompt, which the app types for them. */
  join?: true;
}

/** On their screen as that prompt. */
export const JOIN_PROMPT = "Join the multiplayer session.";
