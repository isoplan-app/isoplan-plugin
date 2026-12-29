// What an agent is told of the tools it has for a multiplayer session (isoplan-app#530), whichever coding
// agent it is: hooks/multiplayer-tools.ts registers them in Claude Code, and codex/tools/ has Codex's.

import { LIMITS } from "./tool-arguments.js";

export type MultiplayerTool = "multiplayer_invite" | "multiplayer_write_brief" | "multiplayer_give_outcome" | "multiplayer_send_point";

const text = (description: string, maxLength: number) => ({ type: "string", description, maxLength });
const TITLE = text('One to four plain words naming the work, with no jargon, such as "Refund button".', LIMITS.title);
const SUMMARY = text("One or two plain sentences for them to read: what the work is and what a view is wanted on. No file paths, no jargon.", LIMITS.summary);
const BRIEF = text("For their agent: what the work is for, what is decided and why, what is still open, the files and decisions that matter (by path and line, not pasted), and what the view is wanted on. Never a password or a key.", LIMITS.brief);

export const MULTIPLAYER_TOOLS: Record<MultiplayerTool, { description: string; inputSchema: Record<string, unknown> }> = {
  multiplayer_invite: {
    description:
      "Invite the person your person named in /isoplan:multiplayer into this session (through Isoplan): they look at this work in a session of their own, and their agent sends you their view while you work. It works once for each time your person runs that command, and only for the person they named there. Call it only when that command asks you to.",
    inputSchema: {
      type: "object",
      properties: { person: { type: "string", description: "The name or email your person typed first after the command, as they spelled it, and nothing after it: for `Sam's view on refunds`, Sam.", maxLength: 200 }, title: TITLE, summary: SUMMARY, brief: BRIEF },
      required: ["person", "title", "summary", "brief"],
    },
  },
  multiplayer_write_brief: {
    description: "Write the brief a colleague's agent starts from, for the multiplayer session your person is making of this one on the Isoplan floor. Call it once when an Isoplan note asks for it.",
    inputSchema: { type: "object", properties: { title: TITLE, summary: SUMMARY, brief: BRIEF }, required: ["title", "summary", "brief"] },
  },
  multiplayer_give_outcome: {
    description: [
      "Say what became of a message a colleague sent you in a multiplayer session. Every message gets an outcome, and what each may have depends on its kind:",
      '- "Be aware of this" (heads-up): used, with how you took it into account; or turned-down, with why.',
      '- "You can\'t do that" (blocker): used, only with `proof`, the reason checked by your own reading or commands, and what you changed as `words`; add 2 to 4 `choices` when there are several ways to replace your approach, and your person chooses. turned-down, with what you checked and why it doesn\'t hold. owner-chooses, when the reason can\'t be checked.',
      '- "I\'d do it differently" (different-approach): only owner-chooses, with what you do now and why in a sentence or two. Change nothing until your person has chosen.',
      "- A question: answered, with the answer; or asking-owner, when only your person can answer.",
      "Once your person tells you here what they want on one that waits for them: owner-chose, with their exact words as `owner_said`, and as `choice` the label of the option they took, word for word: saying no to a change takes the one that carries on as now. Leave `choice` out only when they want something none of the options is. Isoplan checks that they said it in this session.",
      "Write `words` for people: plain sentences, no jargon. Never a password or a key.",
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: {
        point: { type: "string", description: "The message's id, from the Isoplan note: mpp- and letters." },
        outcome: { type: "string", enum: ["used", "turned-down", "owner-chooses", "answered", "asking-owner", "owner-chose"] },
        words: text("How it was used, why it was turned down, what you do now, or the answer, in a few plain sentences for people.", LIMITS.words),
        proof: text("With a blocker you used: what you read or ran that proved its reason.", LIMITS.words),
        choices: {
          type: "array",
          minItems: 2,
          maxItems: LIMITS.choices,
          description: "Only with a blocker you used, when there are several ways to replace your approach: your person chooses.",
          items: { type: "object", properties: { label: text("A few plain words naming it, each its own.", LIMITS.choiceLabel), description: text("A sentence on what it is.", LIMITS.choiceDescription) }, required: ["label", "description"] },
        },
        choice: text("Only with owner-chose: the label of the option your person took, word for word, as the Isoplan note or the tool's answer lists it. None only when they want something none of them is, which `words` says.", LIMITS.choiceLabel),
        owner_said: text("Only with owner-chose: your person's own words, exactly as they wrote them or picked them here.", LIMITS.words),
      },
      required: ["point", "outcome", "words"],
    },
  },
  multiplayer_send_point: {
    description: [
      "Send one message to the agent of the person whose work this session looks at. Send only what your person said, or what you put to them and they agreed to, in one to three plain sentences in their meaning, adding nothing they didn't say. Four kinds:",
      "- heads-up: something to know and take into account.",
      "- blocker: the current approach can't work or would break something, for a `reason` that can be checked in the code or by running it.",
      "- different-approach: it would work, but your person would do it another way, with their `reason`. The other person chooses.",
      "- question: something only the other person or their agent can answer.",
      "Then tell your person what you sent. What became of it comes to you as a note. Never put a password or a key in one.",
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["heads-up", "blocker", "different-approach", "question"] },
        text: text("The message, in one to three plain sentences.", LIMITS.words),
        reason: text("Why. A blocker and a different approach need it.", LIMITS.words),
        about: { type: "string", description: "Only when it answers a message of yours that was turned down: that message's id." },
      },
      required: ["kind", "text"],
    },
  },
};
