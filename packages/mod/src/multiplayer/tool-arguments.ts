// What an agent gave one of its tools for a multiplayer session (isoplan-app#530), read for the office's own
// limits: what is wrong with it is in words for the agent, to put right. Which session may call which tool,
// and when, is for the tool itself (hooks/multiplayer-tools.ts, codex/tools/).

import type { MultiplayerChoice } from "@isoplan/protocol";
import type { MultiplayerRequest } from "./request.js";

// The contract's limits (@isoplan/protocol multiplayer-sessions.ts), written out since this module takes only its types into Claude Code; a test holds them to it.
export const LIMITS = { view: 500, title: 40, summary: 300, brief: 8000, words: 1500, choices: 4, choiceLabel: 100, choiceDescription: 500 } as const;

type Args = Readonly<Record<string, unknown>>;

// A text argument: trimmed, undefined when it is empty or none.
export const said = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

// What a set of text arguments lacks or has too much of, for the agent to put right; null when nothing.
export function wrong(e: Args, fields: Record<string, { most: number; required?: boolean }>): string | null {
  const problems = Object.entries(fields).flatMap(([name, { most, required }]) => {
    const v = said(e[name]);
    if (v === undefined) return required ? [`\`${name}\` is missing.`] : [];
    return v.length > most ? [`\`${name}\` is ${v.length} characters; at most ${most} go in.`] : [];
  });
  return problems.length ? `Nothing was sent. ${problems.join(" ")} Put that right and call it again.` : null;
}

export const BRIEFED = { title: { most: LIMITS.title, required: true }, summary: { most: LIMITS.summary, required: true }, brief: { most: LIMITS.brief, required: true } };

/** The title, the summary and the brief, which the two tools that write one take alike. */
export const briefIn = (e: Args) => ({ title: said(e.title)!, summary: said(e.summary)!, brief: said(e.brief)! });

type Outcome = "used" | "turned-down" | "owner-chooses" | "answered" | "asking-owner" | "owner-chose";
const OUTCOMES: readonly string[] = ["used", "turned-down", "owner-chooses", "answered", "asking-owner", "owner-chose"] satisfies Outcome[];

type GiveOutcome = Extract<MultiplayerRequest, { do: "give-outcome" }>;

/** An outcome as it goes to the office, but for which office and which call. */
export function outcomeIn(e: Args): { problem: string } | { request: Omit<GiveOutcome, "do" | "server" | "key"> } {
  const id = said(e.point) ?? "";
  if (!/^mpp-[0-9a-f]+$/.test(id)) return { problem: "Give the message's id as `point`, as the Isoplan note has it: mpp- and letters." };
  if (!OUTCOMES.includes(e.outcome as string)) return { problem: `Give one of these as \`outcome\`: ${OUTCOMES.join(", ")}.` };
  const outcome = e.outcome as Outcome;
  const problem = wrong(e, { words: { most: LIMITS.words, required: true }, proof: { most: LIMITS.words }, choice: { most: LIMITS.choiceLabel }, owner_said: { most: LIMITS.words, required: outcome === "owner-chose" } });
  if (problem) return { problem };
  const choices = choicesOf(e.choices);
  if (typeof choices === "string") return { problem: choices };
  if (choices && outcome !== "used") return { problem: "Nothing was sent. `choices` go only with a blocker whose reason you proved, with the outcome used." };
  const owner = outcome === "owner-chose";
  if (!owner && (said(e.owner_said) || said(e.choice))) return { problem: "Nothing was sent. `owner_said` and `choice` go only with the outcome owner-chose, once your person has said here what they want." };
  const proof = said(e.proof);
  const choice = said(e.choice);
  const words = said(e.words)!;
  return { request: { point: id, outcome, words, ...(proof && { proof }), ...(choices && { choices }), ...(choice && { choice }), ...(owner && { ownerSaid: said(e.owner_said)! }) } };
}

// The choices a proven blocker leaves, or what is wrong with them.
function choicesOf(v: unknown): MultiplayerChoice[] | undefined | string {
  if (v === undefined || v === null || (Array.isArray(v) && !v.length)) return undefined;
  const all = Array.isArray(v) ? v.map((c) => ({ label: said((c as MultiplayerChoice | null)?.label), description: said((c as MultiplayerChoice | null)?.description) })) : [];
  const good = all.filter((c): c is MultiplayerChoice => !!c.label && !!c.description && c.label.length <= LIMITS.choiceLabel && c.description.length <= LIMITS.choiceDescription);
  if (good.length !== all.length || all.length < 2 || all.length > LIMITS.choices || new Set(good.map((c) => c.label)).size !== all.length)
    return `Nothing was sent. Give 2 to ${LIMITS.choices} \`choices\`, each with a label of its own of at most ${LIMITS.choiceLabel} characters and a description of at most ${LIMITS.choiceDescription}.`;
  return good;
}
