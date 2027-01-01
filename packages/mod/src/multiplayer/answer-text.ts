// What a session is told of its own request about a multiplayer session (isoplan-app#530): the agent, for
// what its tools send, or its person, in the band or after a command, for an invitation's answer and for
// ending one. The office's own words (`instead`, `note`) are passed on as they came; a name put into the
// words here is made one plain line first (names.ts).

import type { MultiplayerAnswerMessage, MultiplayerPlace, MultiplayerPointKind } from "@isoplan/protocol";
import type { Source } from "@isoplan/protocol/session-id";
import { agentWords } from "../agent-words.js";
import { cleanName } from "./names.js";
import type { MultiplayerRequest } from "./request.js";

export type Doing = MultiplayerRequest["do"];

/** Each kind of message, in the words people know it by. */
export const KIND_WORDS: Record<MultiplayerPointKind, string> = {
  "heads-up": "Be aware of this",
  blocker: "You can't do that",
  "different-approach": "I'd do it differently",
  question: "A question",
};

/** What a person asks for themselves: its answers are read by them, never by an agent. */
export const forItsPerson = (doing: Doing) => doing === "end" || doing === "answer-invitation" || doing === "stop-joining";

// What each request sends, as a sentence names it, and what it is when it isn't sent.
const NAMES: Record<Doing, string> = {
  invite: "invitation",
  "write-brief": "brief",
  "send-point": "message",
  "give-outcome": "outcome",
  "point-shown": "note",
  end: "request",
  "answer-invitation": "answer",
  "stop-joining": "request",
};

const said = (doing: Doing, text: string) => (forItsPerson(doing) ? text : `Isoplan: ${text}`);

export const OFFICE_NEEDS_UPDATING = "Your office needs updating before a session can be multiplayer.";
export function personOnlyText(source: Source = "claude-code"): string {
  const { multiplayerCommand, menuPlace } = agentWords(source);
  return `Only this session's person can do that, with ${multiplayerCommand} or ${menuPlace}. If they want it, ask them to.`;
}
export const INVITATION_GONE = "This invitation isn't open any more.";
export const INVITATION_UNREACHABLE = "Isoplan can't reach the office right now. Try again in a moment, or answer it on the floor.";
export const ENDS_ONCE_REACHED = "Isoplan can't reach the office right now, so nothing is passed on. It ends as soon as the office can be reached.";
/** The end couldn't be written down, so it holds only while this runner runs. */
export const END_NOT_KEPT = "Isoplan can't reach the office right now, and couldn't write down on this computer that it should end. Nothing is passed on for now, but that stops counting once the Isoplan app restarts. End it on the Isoplan floor.";

export const notSentText = (doing: Doing, why: string) => said(doing, forItsPerson(doing) ? why : `the ${NAMES[doing]} wasn't sent. ${why}`);

export const unreachableText = (doing: Doing, why: string) => said(doing, forItsPerson(doing) ? `Isoplan couldn't reach the office: ${why} Try again in a minute.` : `the ${NAMES[doing]} wasn't sent: the office couldn't be reached (${why}). Try again in a minute, with the same ${NAMES[doing]}.`);

/** `field`: the name the request gives it, as in `choices 2 description`. */
export const secretText = (doing: Doing, field: string, pattern: string) =>
  notSentText(doing, `There seems to be a secret in the ${field}: something there matches the secret pattern ${pattern}. ${forItsPerson(doing) ? "Take that out and try again." : "Write it again without that."}`);

/** An end that was held while the office couldn't be reached, and then refused: for the session's person, who was told it would end. */
export const heldEndRefusedText = (why: string, source: Source = "claude-code") => `Your multiplayer session hasn't ended. ${why} To try again: ${agentWords(source).multiplayerCommand} end, or end it on the Isoplan floor.`;

export const POINT_NOT_HERE = "Isoplan on this computer hasn't had that message from the office since it started, so it can't check what your person said about it. Try again in a minute.";
export const OWNER_DIDNT_SAY =
  "Those words aren't in anything your person typed or picked in this session since the message came. Ask them what they want, and give the outcome again with their exact words: all they said, when it was only a word or two. Never write them yourself. They can also choose on the Isoplan floor.";

/** The office took it: what the agent is told. Of an end its person is told in the session, which knows what they ended (hooks/multiplayer-ending.ts). */
export function takenText(request: MultiplayerRequest, answer: MultiplayerAnswerMessage): string {
  const other = answer.multiplayer && cleanName(answer.multiplayer.other);
  const note = answer.note ? ` ${answer.note}` : "";
  switch (request.do) {
    case "invite":
    case "write-brief":
      return `Isoplan: ${other ?? "your colleague"} is invited, with the title, summary and brief you wrote.${note} Nothing of this conversation goes to them before they join. Carry on with your work: Isoplan tells you when a message comes from them.`;
    case "send-point": {
      const kind = `"${KIND_WORDS[request.kind]}"`;
      return `Isoplan: sent to ${other ? `${other}'s agent` : "the owner's agent"} as ${kind}${answer.point ? ` (${answer.point.id})` : ""}.${note} Tell your person what you sent. Isoplan tells you what becomes of it: don't send it again, and don't wait for it.`;
    }
    case "give-outcome":
      return `Isoplan: ${outcomeText(request.outcome, answer)}${note}`;
    default:
      return "";
  }
}

function outcomeText(given: Extract<MultiplayerRequest, { do: "give-outcome" }>["outcome"], { point }: MultiplayerAnswerMessage): string {
  const from = point ? cleanName(point.from) : "your colleague";
  // The office may have put to the owner what the agent turned down (the round limit): the state says what holds.
  if (point?.state === "waiting-for-owner") {
    const asked = given === "asking-owner";
    const choices = point.choices ?? [];
    const naming = choices.length
      ? ` and \`choice\` set to the label they chose, word for word. Leave \`choice\` out only if they want something else. The choices:\n${choices.map((c) => `- ${c.label}: ${c.description}`).join("\n")}`
      : ".";
    return `${from} is told this is waiting for your person. ${asked ? "Ask them here too, if you haven't." : "Tell your person both views in a sentence or two and ask which they want; the choice is on the Isoplan floor too."} Until they answer, work on parts it doesn't touch. Once they tell you here, give the outcome owner-chose with their exact words${naming}`;
  }
  if (given === "owner-chose") return `${from} is told what your person ${point?.choice ? `chose: ${point.choice}` : "decided, in their own words"}. Do as they said.`;
  return `${from} is told. This one is settled: carry on.`;
}

const OPENING: Record<MultiplayerPlace, string> = { driven: "on the floor", terminal: "in a new terminal window", orca: "in Orca" };

/** The person answered an invitation in the band. All that is known then is that the answer was sent: a session that couldn't open is said in the office's next list. */
export const answeredInvitationText = (from: string, answer: "accept" | "decline", place: MultiplayerPlace = "driven") =>
  answer === "accept" ? `Joining ${from}. Your office is asked to open your session ${OPENING[place]}.` : `Declined. ${from} is told.`;
