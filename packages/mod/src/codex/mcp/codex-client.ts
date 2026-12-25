// Which Codex has started this MCP server, from its `initialize`: its version, whether it can show the
// person a menu, and whether it is here to stay.
//
// Beside the one it keeps, Codex starts a second copy of the server for a few milliseconds with each
// session, only to list its tools. That copy must do nothing that lasts, or two of them would install
// and connect at once. It has no `codex/connection-lease`; but nor has every copy that is kept, as a
// second window's on Codex's background server, so one without it is only known by what it is asked.

import { compareVersions } from "../../install/state.js";
import { isObject } from "./json-rpc.js";

/** The first Codex with everything Isoplan needs: hooks that call an MCP server, and a footer from one. */
export const OLDEST_CODEX = "0.178.0";

export interface CodexClient {
  /** `0.180.0`; null when it didn't say. */
  version: string | null;
  /** Said to be a session's own copy; false when it may be the one that only lists the tools. */
  isSessions: boolean;
  /** It can show a form, though the person's approval setting may still keep it from them (forms.ts). */
  showsForms: boolean;
}

export function codexClient(params: Record<string, unknown>): CodexClient {
  const capabilities = isObject(params.capabilities) ? params.capabilities : {};
  const extensions = isObject(capabilities.extensions) ? capabilities.extensions : {};
  const version = isObject(params.clientInfo) ? params.clientInfo.version : null;
  return {
    version: typeof version === "string" && /^\d+\.\d+\.\d+/.test(version) ? version : null,
    isSessions: Object.hasOwn(extensions, "codex/connection-lease"),
    showsForms: isObject(capabilities.elicitation),
  };
}

/** Whether this Codex is new enough; one that doesn't say its version is taken as too old. */
export const isNewEnough = ({ version }: Pick<CodexClient, "version">): boolean => version !== null && compareVersions(version, OLDEST_CODEX) >= 0;
