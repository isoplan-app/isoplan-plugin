// The ask_earlier_session tool's script, which the hooks module runs for the session's agent (#49):
//
//   node dist/ask.js --session <id> --cwd <folder> [--server <address>]... [--key <id>]   the question on stdin; prints what the agent is told
//   node dist/ask.js --session <id> --cwd <folder> [--server <address>] --ack <question>  the agent was shown that question's end
//   node dist/ask.js --session <id> --cwd <folder> [--server <address>] --ack-report <attempt>  the lead was shown that attempt's report (isoplan-app#360)
//   node dist/ask.js --session <id> --cwd <folder> [--server <address>] --key <id> --lead --task <id> --attempt <id>  ask_lead: the question on stdin (isoplan-app#361)
//   node dist/ask.js --session <id> --cwd <folder> [--server <address>] --key <id> --reply <question>  reply: the lead's answer on stdin
//   node dist/ask.js --session <id> --cwd <folder> [--server <address>] --ack-question <question>  the lead was shown that question
//   node dist/ask.js --session <id> --cwd <folder> [--server <address>] --key <id> --message <attempt>  the lead's message tool: the message on stdin (isoplan-app#362)
//   node dist/ask.js --session <id> --cwd <folder> [--server <address>] --ack-message <message>  the session was shown that message from its lead
//   node dist/ask.js --session <id> --cwd <folder> [--server <address>] --ack-escalation <id>  the lead was shown that escalation (isoplan-app#363)
//   node dist/ask.js --session <id> --cwd <folder> [--server <address>] --ack-gate <gate>  the session was shown how its decision gate ended
//   node dist/ask.js --session <id> --cwd <folder> --wake                                 a message for the agent on stdin: exits 0 once the runner, which drives the session, started a turn with it (#359); 3 when it drives it but couldn't now
//   node dist/ask.js --session <id> --cwd <folder> --take <code>                          the band's Take it (isoplan-app#469): the runner takes the handover in the session as Accept on its page does; prints what the band says, exits 2 when it couldn't
//   node dist/ask.js --session <id> --cwd <folder> --reject <handover>                    the band's Reject (isoplan-app#469): the runner rejects the handover through the office it waits in; prints what the band says, exits 2 when it couldn't
//   node dist/ask.js --session <id> --cwd <folder> --remind-later <ms> --handover <id>...  the band's remind-me-later (isoplan-app#469): the runner hides the handovers in every session until then; prints what the band says, exits 2 when it couldn't
//
// `--key` is the tool call's id, so asking again under it is the same question (ask.ts). `--server`
// names an office server that gave the session its rights (#105), once per office that did. It asks
// through the machine's runner, over the runner's pipe (src/pipe), which asks the office as this
// session (machine.ts) only while this session's hooks module is connected to it, after its secret
// scan of the question, once the runner has proved it is the runner (openPipe). With the runner out
// of reach, the agent is told to carry on.

import os from "node:os";
import { claudePaths } from "../data-layer/identity.js";
import { openPipe, readPipeInfo, writeLine, type PipeAnswer, type PipeAsk, type PipeReject, type PipeRemindLater, type PipeTake, type PipeWake, type Told } from "../pipe/pipe.js";
import { unreachableLeadText, unreachableMessageText, unreachableReplyText } from "./lead-text.js";

const flag = (argv: string[], name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1]! : null;
};
const flags = (argv: string[], name: string) => argv.flatMap((arg, i) => (arg === name && argv[i + 1] !== undefined ? [argv[i + 1]!] : []));

// No pipe.json, a pipe that didn't answer or prove it is the runner, or a runner that stopped mid-ask.
const UNREACHABLE = "The earlier session can't be asked right now: this session can't reach Isoplan's runner on this machine. Carry on without the answer.";

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

const unreachableFor = (argv: string[]): Told => ({
  text: argv.includes("--take")
    ? "The handover couldn't be taken: this session can't reach the Isoplan app on this machine."
    : argv.includes("--reject")
      ? "The handover couldn't be rejected: this session can't reach the Isoplan app on this machine."
      : argv.includes("--remind-later")
        ? "Isoplan can't remind you later: this session can't reach the Isoplan app on this machine."
      : argv.includes("--lead") ? unreachableLeadText(RUNNER_UNREACHABLE) : argv.includes("--reply") ? unreachableReplyText(RUNNER_UNREACHABLE) : argv.includes("--message") ? unreachableMessageText(RUNNER_UNREACHABLE) : UNREACHABLE,
  failed: true,
});
const RUNNER_UNREACHABLE = "this session can't reach the Isoplan app on this machine";

async function main(argv: string[]): Promise<Told> {
  const session = flag(argv, "--session");
  const cwd = flag(argv, "--cwd");
  const ack = flag(argv, "--ack") ?? undefined;
  const ackReport = flag(argv, "--ack-report") ?? undefined;
  const ackQuestion = flag(argv, "--ack-question") ?? undefined;
  const reply = flag(argv, "--reply") ?? undefined;
  const ackMessage = flag(argv, "--ack-message") ?? undefined;
  const ackEscalation = flag(argv, "--ack-escalation") ?? undefined;
  const ackGate = flag(argv, "--ack-gate") ?? undefined;
  const messageTo = flag(argv, "--message") ?? undefined;
  const task = flag(argv, "--task");
  const attempt = flag(argv, "--attempt");
  const lead = argv.includes("--lead") && task && attempt ? { task, attempt } : undefined;
  const unreachable = unreachableFor(argv);
  if (!session || !cwd) return { text: "usage: ask.js --session <id> --cwd <folder> [--key <id>], with the question on stdin; or --ack <question>; or --ack-report <attempt>; or --lead --task <id> --attempt <id>; or --reply <question>; or --ack-question <question>; or --message <attempt>; or --ack-message <message>", failed: true };
  const take = flag(argv, "--take");
  const reject = flag(argv, "--reject");
  const remindLater = flag(argv, "--remind-later");
  const question = take !== null || reject !== null || remindLater !== null || ack || ackReport || ackQuestion || ackMessage || ackEscalation || ackGate ? undefined : await readStdin();
  const { dir: claudeDir } = claudePaths(process.env, os.homedir());
  const info = await readPipeInfo(claudeDir);
  if (!info) return unreachable;
  const request: PipeAsk | PipeWake | PipeTake | PipeReject | PipeRemindLater = take !== null ? { type: "take", v: 1, token: info.token, session, code: take } : reject !== null ? { type: "reject", v: 1, token: info.token, session, id: reject } : remindLater !== null ? { type: "remind-later", v: 1, token: info.token, session, ids: flags(argv, "--handover"), until: Number(remindLater) } : argv.includes("--wake") ? { type: "wake", v: 1, token: info.token, session, text: question ?? "" } : { type: "ask", v: 1, token: info.token, session, cwd, servers: flags(argv, "--server"), ...(flag(argv, "--key") ? { key: flag(argv, "--key")! } : {}), ...(ack ? { ack } : ackReport ? { ackReport } : ackQuestion ? { ackQuestion } : ackMessage ? { ackMessage } : ackEscalation ? { ackEscalation } : ackGate ? { ackGate } : messageTo ? { message: { attempt: messageTo, text: question ?? "" } } : reply !== undefined ? { reply, answer: question } : { question, ...(lead && { lead }) }) };
  let said: Told | null = null;
  const socket = await openPipe(info, (value) => {
    const answer = value as Partial<PipeAnswer>;
    if (answer?.type === "answer" && typeof answer.text === "string") said = answer.failed === true ? { text: answer.text, failed: true, ...(answer.driven === true && { driven: true }) } : { text: answer.text };
  });
  if (!socket) return unreachable;
  return new Promise((resolve) => {
    socket.on("close", () => resolve(said ?? unreachable));
    writeLine(socket, request);
  });
}

// What the agent is told goes to stdout; an ask that failed exits 2, so the hooks module reports it as an error, and a wake the runner of a session it drives couldn't take now, 3.
let told: Told;
try {
  told = await main(process.argv.slice(2));
} catch (err) {
  told = { text: `The earlier session couldn't be asked: ${(err as Error)?.message ?? String(err)}. Carry on without the answer.`, failed: true };
}
process.stdout.write(told.text + "\n");
process.exit(told.failed ? (told.driven ? 3 : 2) : 0);
