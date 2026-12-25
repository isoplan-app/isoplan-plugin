// What Isoplan's app asks of the Isoplan inside a Codex session about a waiting handover, and is answered:
// between popup/waiting-popup.ts and waiting-tool.ts, which run in different programs.

export const WAITING_TOOL = "waiting_handover";

export interface WaitingAnswer {
  /** The take code of the handover the person picked to take, for the app to type the take for them. */
  take?: string;
}
