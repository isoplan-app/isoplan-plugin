// What the tools have to do about a line from Isoplan's app, after it was taken into what is known of the
// thread (runner-link/lines.ts): an answer from the earlier session that came after ask_earlier_session
// stopped waiting for it goes to the agent with its next hook (`Thread.owed`), and a conflict a subagent
// settled is shown to the session's person, whose screen the subagent's own process can't reach.
//
// The office is told it was read only as it goes to the agent, and says it again to a session that opens
// before that, so an answer is never lost with this process, nor told twice.

import { endText } from "../../ask/text.js";
import type { DataLayerLine } from "../../lines.js";
import type { PipeAnswer } from "../../pipe/pipe.js";
import type { CodexParts } from "../parts.js";
import type { Thread } from "../thread/thread.js";
import { settled } from "./settled-conflict.js";

export const heardForTools = (parts: Pick<CodexParts, "askApp" | "log">) => {
  const waiting = new Set<string>();
  const given = new Set<string>();

  async function read(thread: Thread, question: string, server: string | undefined): Promise<void> {
    const said = await parts.askApp<PipeAnswer>({ type: "ask", session: thread.session, cwd: thread.folder ?? "", servers: server ? [server] : [], ack: question }, "answer");
    // It is told again to the next session that opens, which is better than not at all.
    if (typeof said === "string" || said.answer.failed) parts.log(`the office couldn't be told that the answer to ${question} was read`);
  }

  return (thread: Thread, line: DataLayerLine): void => {
    if (line.type === "conflict-settled") return settled(thread, line.report);
    // An expert's answers and a lead's are for Claude Code alone.
    if (line.type !== "asked" || line.expert || line.lead || (line.state !== "answered" && line.state !== "dropped")) return;
    const { question, server } = line;
    if (given.has(question)) return void read(thread, question, server);
    if (waiting.has(question)) return;
    waiting.add(question);
    thread.owed.push({
      text: endText(line, true),
      given() {
        waiting.delete(question);
        given.add(question);
        void read(thread, question, server);
      },
    });
  };
};
