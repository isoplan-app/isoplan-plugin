// The messages between Codex and Isoplan's MCP server: JSON-RPC 2.0, one JSON object per line. Both
// sides ask and answer: Codex calls tools and reads the footer, and Isoplan shows a menu with a request
// of its own (forms.ts).

export type RpcId = string | number;

/** Codex asks for something. */
export interface RpcRequest {
  id: RpcId;
  method: string;
  params: Record<string, unknown>;
}

export interface RpcError {
  code: number;
  message: string;
}

/** Codex's answer to a request of ours. */
export interface RpcResponse {
  id: RpcId;
  result?: unknown;
  error?: RpcError;
}

export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const INTERNAL_ERROR = -32603;

/** What a request of Codex's couldn't be answered with, as its error answer says it. */
export class RpcFailure extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

export const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const isId = (id: unknown): id is RpcId => typeof id === "string" || typeof id === "number";

export type Incoming = ({ kind: "request" } & RpcRequest) | { kind: "notification"; method: string; params: Record<string, unknown> } | ({ kind: "response" } & RpcResponse);

/** What a line from Codex is; null for one that is none of these. */
export function incoming(message: unknown): Incoming | null {
  if (!isObject(message)) return null;
  const params = isObject(message.params) ? message.params : {};
  if (typeof message.method === "string") return isId(message.id) ? { kind: "request", id: message.id, method: message.method, params } : { kind: "notification", method: message.method, params };
  if (!isId(message.id)) return null;
  const error = isObject(message.error) ? { code: Number(message.error.code), message: String(message.error.message ?? "") } : undefined;
  return { kind: "response", id: message.id, result: message.result, ...(error && { error }) };
}
