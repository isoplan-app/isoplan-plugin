// /isoplan:multiplayer (isoplan-app#530). With a person's name it lets the session's agent invite that one
// person, and the command's own text (commands/multiplayer.md) asks the agent to write their brief. With
// `end`, or with nothing after it, it is answered here, with no turn of the agent's: `end` alone ends one, since
// that can't be undone, and the bare command says how it stands, or how to begin.
//
// Claude Code runs a command typed while the agent works once the turn has ended, and takes no plugin's
// command as one to run at once under a name with a colon in it, so `end` typed then waits too: ending at once
// is the band's menu (multiplayer-band.ts), which ends one here too, with `endOne`.

import { NOT_CONNECTED_SENTENCE } from "../connect/not-connected.js";
import type { DataLayerLine } from "../lines.js";
import type { CommandRunInput, CommandRunResult, Host } from "./host.js";
import { addMultiplayerTool, allowInvitation } from "./multiplayer-tools.js";
import { endAnswered, endAsked, goingOn, toldOfEnd } from "./multiplayer-ending.js";
import { heldInvitation, heldInvitationLost } from "./multiplayer-invited.js";
import { colleaguesWindowLine, endedHereLine, endedLine, endsOnceReachedLine, invitationWaitsLine, notEndedLine, readsLine } from "./multiplayer-notes.js";
import { linkDropped } from "./multiplayer-reminders.js";
import { sendRequest } from "./multiplayer-send.js";
import { factOf, key, looksAtWorkOf, officesThatCan, open, type Known } from "./multiplayer-state.js";
import { isPersons } from "./multiplayer-turns.js";
import { offerBeforeCommand } from "./settings-menu.js";

export const HOW_TO_TEXT = "Bring in a colleague while you work: /isoplan:multiplayer and their name or email, then what you want their view on, if anything. For example: /isoplan:multiplayer Sam is the refund flow right";
export const NOTHING_TO_END_TEXT = "This session isn't multiplayer, so there is nothing to end.";
const NO_KEY_TEXT = "Isoplan is still connecting this session. Try again in a few seconds.";

// What the runner said of the way to the offices, for why none can make a session multiplayer.
let noOffice = false;
let runnerDown = false;
const connected = new Set<string>();

/** Every line from the runner passes here, for the state of the links to the offices, and for what waits on this computer until they are back. */
export function linkLine(line: DataLayerLine): void {
  if (line.type === "connection") noOffice = !line.connected;
  else if (line.type === "runner") {
    runnerDown = line.state === "down";
    connected.clear();
    if (runnerDown) heldInvitationLost();
  } else if (line.type === "status") {
    if (line.state === "connected") connected.add(line.server);
    else {
      connected.delete(line.server);
      linkDropped(line.server);
    }
  }
}

// Why no office can take this session as multiplayer now.
function whyNot(): string {
  if (noOffice) return NOT_CONNECTED_SENTENCE;
  if (runnerDown) return "Isoplan's app isn't running on this computer, so this session can't reach your office. Try again once it is back.";
  if (!connected.size) return "This session isn't connected to your office yet. Try again in a few seconds.";
  return "Your office needs updating before a session can be multiplayer. If this session has only just started, try again in a few seconds first.";
}

const answer = (text: string): CommandRunResult => ({ text, isTextDisplayOnly: true });

/** The command's answer, or null to let its text go to the agent. */
export async function multiplayerCommand($: Host, e: CommandRunInput): Promise<CommandRunResult | null> {
  const args = (e.args ?? "").trim();
  const now = goingOn();
  const waits = heldInvitation();
  // A command this plugin runs for its person is one they sent from the floor.
  const persons = isPersons(e.origin) || (e.origin?.kind === "plugin" && e.origin.name === "isoplan");
  if (!persons) return answer("Only this session's person can invite someone or end a multiplayer session.");
  const end = /^end$/i.test(args);
  if (end && now.length) return answer(await endAll($, now));
  if (waits !== null) return answer(invitationWaitsLine(waits));
  // One that ended here already, which the office hasn't said yet, is ended again: the same as once.
  if (end) return answer(open().length ? await endAll($, open()) : NOTHING_TO_END_TEXT);
  const owner = looksAtWorkOf();
  // Under a new session id too, where nothing is open any more.
  if (owner !== null && (args || !now.length)) return answer(colleaguesWindowLine(owner));
  if (!args) return answer(now.length ? now.map(howItStands).join("\n") : HOW_TO_TEXT);
  if (now.length) return answer(toldOfEnd(now[0]!.id) ? `${endsOnceReachedLine(now[0]!)} After that you can invite someone.` : `This session is multiplayer with ${now[0]!.other} already. To end that first: /isoplan:multiplayer end`);
  if (!officesThatCan().length) return answer((await offerBeforeCommand($, e.command, e.args))?.text ?? whyNot());
  if (!key()) return answer(NO_KEY_TEXT);
  // Awaited, so the turn this command starts has the tool.
  if (!(await addMultiplayerTool($, "multiplayer_invite"))) return answer("Claude Code couldn't give your agent the tool for this. Type it again. If that doesn't help, close this session and open it again with /resume, or invite them on the Isoplan floor.");
  allowInvitation(args);
  return null;
}

// Who it is with, where it is, and how to end it.
function howItStands(s: Known): string {
  if (toldOfEnd(s.id)) return endsOnceReachedLine(s);
  const { other } = s;
  const end = "/isoplan:multiplayer end";
  if (s.role === "colleague") return `This session looks at ${other}'s work in a multiplayer session. ${s.state === "live" ? readsLine(s) : "It is opening."} To end it: ${end}`;
  switch (s.state) {
    case "writing":
      return `You invited ${other}, and your agent is writing them a short brief. To take it back: ${end}`;
    case "invited":
      return `You invited ${other}, who hasn't joined yet. To take it back: ${end}`;
    case "starting":
      return `${other} accepted, and their session is opening. To end it: ${end}`;
    default:
      return `This session is multiplayer with ${other}. ${readsLine(s)} To end it: ${end}`;
  }
}

async function endAll($: Host, sessions: Known[]): Promise<string> {
  const said: string[] = [];
  for (const s of sessions) said.push(await endOne($, s));
  return said.join("\n");
}

let ends = 0;

/** Ends one, or takes its invitation back: what its person is told, which is all they are told of it unless it is held (multiplayer-ending.ts). */
export async function endOne($: Host, s: Known): Promise<string> {
  if (!key()) return NO_KEY_TEXT;
  endAsked(s.id);
  // Ending it twice is the same as once; a try after one that failed is a new one.
  const sent = await sendRequest($, { do: "end", server: s.server, key: `end-${s.id}-${++ends}-${await $.clock.now()}`, personKey: key(), multiplayer: s.id });
  const office = endAnswered(s.id, !sent.ok ? "failed" : sent.held ? "held" : "ended");
  // An invitation may have been answered while it was being taken back.
  const now = factOf(s.id);
  const was = now && now.state !== "ended" ? now : s;
  if (sent.ok && !sent.held) return endedHereLine(was);
  if (office) return endedLine(office);
  return sent.ok ? sent.text : notEndedLine(was, sent.text);
}
