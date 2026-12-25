// A menu of Isoplan's in Codex: MCP's `elicitation/create`, which Codex shows as choices the person moves
// through with the arrow keys, or as one line to type into. Only a person can answer one: the model has no
// part in it.
//
// Codex may answer it itself, with nobody having seen it: with approvals off (`never`, or `granular`
// without menus) it says no at once, and with full access as well it accepts a form that asks for nothing.
// So a form always asks for one thing that must be given, what comes back is checked, and a no that came
// faster than a person could give one is "unseen". The caller shows a numbered list instead (menus/).
//
// It never says what kind of request it is (codex_request_type, codex_approval_kind): Codex would then
// treat it as an approval, which its reviewer may answer.

import { isObject } from "./json-rpc.js";
import type { Requests } from "./requests.js";

export interface FormChoice {
  /** What comes back when it is picked. */
  value: string;
  label: string;
}

export interface Form {
  /** Shown above the choices or the line. */
  message: string;
  /** What is picked, or typed. */
  asks: { title: string; choices: readonly FormChoice[] } | { title: string; typed: true };
}

export type FormAnswer =
  /** One of the form's choices, or what was typed. */
  | { did: "picked"; value: string }
  /** The person closed it, or the prompt it belongs to was stopped. */
  | { did: "closed" }
  /** Nobody saw it. */
  | { did: "unseen" };

export interface Forms {
  ask(form: Form, signal?: AbortSignal): Promise<FormAnswer>;
}

// Codex answers for the person within a millisecond or two; nobody reads a menu and closes it this fast.
const UNSEEN_MS = 150;

export interface FormsOptions {
  requests: Requests;
  /** Codex said it can show forms (codex-client.ts). */
  canShow: () => boolean;
  /** Calls every form off that is asked for with it, as the tool call it belongs to is. */
  signal: AbortSignal;
  now?: () => number;
}

export function createForms({ requests, canShow, signal, now = Date.now }: FormsOptions): Forms {
  return {
    async ask({ message, asks }, also) {
      if (!canShow()) return { did: "unseen" };
      const property = "choices" in asks ? { type: "string", title: asks.title, oneOf: asks.choices.map(({ value, label }) => ({ const: value, title: label })) } : { type: "string", title: asks.title };
      const asked = now();
      const answered = await requests.ask("elicitation/create", { mode: "form", message, requestedSchema: { type: "object", properties: { pick: property }, required: ["pick"] } }, also ? AbortSignal.any([signal, also]) : signal);
      if (answered === "called-off") return { did: "closed" };
      const result = "result" in answered && isObject(answered.result) ? answered.result : null;
      if (result?.action === "accept") {
        const pick = isObject(result.content) ? result.content.pick : null;
        const isGiven = typeof pick === "string" && ("choices" in asks ? asks.choices.some((c) => c.value === pick) : pick.trim() !== "");
        return isGiven ? { did: "picked", value: pick } : { did: "unseen" };
      }
      return !result || now() - asked < UNSEEN_MS ? { did: "unseen" } : { did: "closed" };
    },
  };
}
