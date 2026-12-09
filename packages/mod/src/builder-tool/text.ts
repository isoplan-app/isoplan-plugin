// What an agent is told when one of the employee builder's tools couldn't reach the office from an
// ordinary session (isoplan-app#456): the script's words (main.ts), the runner's pipe's
// (pipe/server.ts) and the hooks module's (hooks/builder-tools-register.ts).

/** The runner couldn't be reached, or failed, before anything was sent. */
export const builderToolUnreachableText = (words: string) => `Nothing was sent: Isoplan couldn't reach the office (${words}). Try again later.`;

/** No office the session's link is connected to gives it the tools now. */
export const NO_OFFICE_GIVES_BUILDER_TOOLS = "Nothing was sent: no office this session reports to takes the employee builder's tools now.";

/** A runner that took the call and then closed without an answer: it may be older than these tools, or have stopped mid-call. */
export const BUILDER_TOOL_NO_ANSWER =
  "Isoplan's app on this computer didn't answer: it may be an older version without the employee builder's tools, so update Isoplan. If it stopped mid-call the change may have been made: read the job again before you go on.";

/** The hooks module couldn't run the script, or it printed nothing. */
export const BUILDER_TOOL_SCRIPT_FAILED =
  "Isoplan's script couldn't run here (Node.js is needed on PATH), or ended without saying how the call went. If it ran, the change may have been made: read the job again before you go on.";
