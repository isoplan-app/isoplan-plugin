// Asking the lead (isoplan-app#361, ADR 0014), as the runner does it when the ask_lead or reply
// tool's script asks through the runner's pipe (ask/main.ts, src/pipe/server.ts): after the secret
// scan of the question or the answer, which leaves the machine (ADR 0004), it picks the office and
// the session's project there and the machine's pairing as askFromMachine does (machine.ts), and sends
// it on a short link of its own as this session. A session started for a task asks with `ask-lead`
// under the tool call's id, and is told to end its turn: the answer wakes it later, as an `asked` on
// its own link (hooks/register.ts). Its lead answers from its live session with `lead-reply`; the
// first answer stands.

import os from "node:os";
import path from "node:path";
import { MAX_LEAD_ANSWER_LENGTH, MAX_QUESTION_LENGTH, PROTOCOL_VERSION, type AskedMessage, type OfficeServerMessage, type TaskRefusedMessage } from "@isoplan/protocol";
import { loadConfig } from "../data-layer/config.js";
import { claudePaths } from "../data-layer/identity.js";
import { nodeIo } from "../data-layer/io.js";
import { openSideLink, type SideLink } from "../handoff/connection.js";
import type { Told } from "../pipe/pipe.js";
import { TokenExpired } from "./ask.js";
import { answeredAlreadyText, askedLeadText, notAskedText, notRepliedText, repliedText, unreachableLeadText, unreachableReplyText } from "./lead-text.js";
import { askIn, CONNECT_MS, hello, machinePairing } from "./machine.js";

const ANSWER_MS = 20000;

export interface LeadAsk {
  /** The tool call's id. */
  key: string;
  task: string;
  attempt: string;
  question: string;
}

export interface LeadReply {
  /** The tool call's id. */
  key: string;
  /** The question's id, as its note gave it. */
  question: string;
  answer: string;
}

type Answer = AskedMessage | TaskRefusedMessage | Extract<OfficeServerMessage, { type: "error" }>;

/** What the asker is told of its question: asked, so end your turn, or why not (`failed`). */
export async function askLead(link: SideLink, a: LeadAsk): Promise<Told> {
  link.send({ type: "ask-lead", v: PROTOCOL_VERSION, key: a.key, task: a.task, attempt: a.attempt, question: a.question.trim() });
  const answer: Answer = await link.next((m): m is AskedMessage | TaskRefusedMessage => (m.type === "asked" || m.type === "task-refused") && m.key === a.key, ANSWER_MS);
  if (answer.type === "error") {
    if (answer.code === "token-expired") throw new TokenExpired(answer.message);
    return { text: unreachableLeadText(answer.message || answer.code), failed: true };
  }
  if (answer.type === "task-refused") return { text: notAskedText(answer.instead), failed: true };
  return { text: askedLeadText(answer) };
}

/** What the lead is told of its answer: sent, or the question's first answer, or why not (`failed`). */
export async function replyToLead(link: SideLink, r: LeadReply): Promise<Told> {
  const answer = r.answer.trim();
  link.send({ type: "lead-reply", v: PROTOCOL_VERSION, key: r.key, question: r.question, answer });
  const got: Answer = await link.next((m): m is AskedMessage | TaskRefusedMessage => (m.type === "asked" && m.question === r.question) || (m.type === "task-refused" && m.key === r.key), ANSWER_MS);
  if (got.type === "error") {
    if (got.code === "token-expired") throw new TokenExpired(got.message);
    return { text: unreachableReplyText(got.message || got.code), failed: true };
  }
  if (got.type === "task-refused") return { text: notRepliedText(got.instead), failed: true };
  return got.answer === answer ? { text: repliedText(got) } : { text: answeredAlreadyText(got) };
}

export interface MachineLead {
  session: string;
  cwd: string;
  /** The office servers that said this session works on the attempt, or that sent the lead the question. */
  servers: readonly string[];
  key?: string;
  /** Asking: the attempt the session works on, with the question in `question`. */
  lead?: { task: string; attempt: string };
  question?: string;
  /** Replying: the question's id, and the answer. */
  reply?: string;
  answer?: string;
  /** The folder with config.json (the runner's copy). */
  appDir: string;
  /** The name of the secret pattern the text matches, or null: one that matches isn't sent. */
  scan(text: string): Promise<string | null>;
}

/** Asks the lead, or replies as it, from this machine: what the agent is told. */
export async function leadFromMachine(a: MachineLead): Promise<Told> {
  const asking = a.reply === undefined;
  const unreachable = asking ? unreachableLeadText : unreachableReplyText;
  const text = ((asking ? a.question : a.answer) ?? "").trim();
  if (!a.key) return { text: "The tool call has no id to send it under.", failed: true };
  if (!text) return { text: asking ? "Give the question to ask your lead as `question`." : "Give your answer as `answer`.", failed: true };
  const max = asking ? MAX_QUESTION_LENGTH : MAX_LEAD_ANSWER_LENGTH;
  if (text.length > max) return { text: `That ${asking ? "question" : "answer"} is too long: keep it under ${max} characters.`, failed: true };
  if (asking && !a.lead) return { text: "The tool call names no attempt to ask for.", failed: true };
  const hit = await a.scan(text);
  if (hit) return { text: `The ${asking ? "question" : "answer"} wasn't sent: it looks like it holds a secret (it matches the secret pattern ${hit}). Write it again without that.`, failed: true };
  const { dir: claudeDir, json: claudeJson } = claudePaths(process.env, os.homedir());
  const io = nodeIo();
  const config = await loadConfig(io, path.join(a.appDir, "config.json"), path.join(claudeDir, "isoplan", "config.json"));
  const found = await askIn(config, a.servers, a.session, a.cwd, claudeDir);
  if (!found) return { text: unreachable(`${a.servers.join(", ")} isn't one of the office servers in config.json`), failed: true };
  if ("refused" in found) return { text: unreachable(found.refused), failed: true };
  const { office, home } = found;
  const pairing = await machinePairing(office, config.allowPlainWs, claudeDir, claudeJson, io);
  try {
    for (let tries = 0; ; tries++) {
      const token = await pairing.token();
      const said = await hello(a.session, a.cwd, token, home, claudeJson, io);
      const link = await openSideLink(office.server, said, CONNECT_MS).catch((err: Error) => err);
      if (link instanceof Error) return { text: unreachable(link.message), failed: true };
      try {
        return asking ? await askLead(link, { key: a.key, ...a.lead!, question: text }) : await replyToLead(link, { key: a.key, question: a.reply!, answer: text });
      } catch (err) {
        if (!(err instanceof TokenExpired) || tries > 0) return { text: unreachable(String((err as Error)?.message ?? err)), failed: true };
        await pairing.expired(token);
      } finally {
        await link.close();
      }
    }
  } finally {
    await pairing.close();
  }
}
