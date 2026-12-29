// Connecting this computer to a person's Isoplan account, on this computer's side (isoplan-app#531,
// Contract D section 2): what the isoplan:// link handler does with the link their profile page
// opened. It asks accounts whose code it is, which doesn't use it up, since a link can come from
// someone else: the dialog names the account by the email in that answer. On Connect it swaps the
// code for a key and keeps it (account-file.ts); the Isoplan app reads it on its timer, so nothing is
// stopped. A computer sends to one account: connected to another before, its old key is ended.
// Cancel, or anything going wrong before the swap, changes nothing, and a notice says why.

import { connectLockPath } from "../connect/connect.js";
import { shown } from "../connect/link.js";
import { parseProfileLink } from "../connect/profile-link.js";
import { CLAUDE_CODE_CONNECT_WORDS, type ConnectWords } from "../connect/words.js";
import { alive, releaseLock, takeLock } from "../wake/lock.js";
import { keepAccount, readAccount } from "./account-file.js";
import { computerIdOf, keepComputerId } from "./computer-file.js";
import { countAgain } from "./counting.js";
import { profileDir } from "./folder.js";
import { errorCode, profilePost, type Answer, type ProfilePost } from "./post.js";

export interface ConnectProfileOptions {
  claudeDir: string;
  /** The accounts address (origin.ts). */
  origin: () => Promise<string>;
  /** This computer's name, which only its person sees. */
  machine: string;
  /** Connect or Cancel; throws when it couldn't be shown. */
  ask: (title: string, text: string) => Promise<boolean>;
  tell: (title: string, text: string, problem?: boolean) => Promise<void>;
  /** Starts the Isoplan app, or finds it running; false when it isn't. */
  start: () => Promise<boolean>;
  log: (text: string) => void;
  post?: ProfilePost;
  /** What it calls the coding agents on this computer; Claude Code's when not given. */
  words?: ConnectWords;
}

const TITLE = "Connect this computer to your Isoplan profile";
const MAX_COMPUTER_NAME = 64;
/** The longest an email address can be. */
const MAX_EMAIL = 254;

/** Handles one link; true once the computer is connected. */
export async function connectProfile(text: string, o: ConnectProfileOptions): Promise<boolean> {
  // The same lock an office's link takes, so a page can't stack dialogs.
  const lock = connectLockPath(o.claudeDir);
  if (!(await takeLock(lock, process.pid, alive, false))) {
    o.log("refused a profile link: another link is being handled on this computer");
    return false;
  }
  try {
    return await connectOne(text, o);
  } finally {
    await releaseLock(lock, process.pid).catch(() => {});
  }
}

async function connectOne(text: string, { claudeDir, origin, machine, ask, tell, start, log, post = profilePost(), words = CLAUDE_CODE_CONNECT_WORDS }: ConnectProfileOptions): Promise<boolean> {
  const folder = profileDir(claudeDir);
  const fail = async (why: string) => {
    log(`profile not connected: ${why}`);
    await tell(TITLE, `This computer wasn't connected: ${why}. Nothing was changed.`, true);
    return false;
  };
  const link = parseProfileLink(text);
  if (typeof link === "string") return fail(link);
  const accounts = await origin();
  const host = new URL(accounts).host;
  const unreached = `${host} couldn't be reached. Check your internet connection, then press the button on your profile page again`;

  let peeked: Answer;
  try {
    peeked = await post(accounts, "connect/peek", { v: 1, code: link.code });
  } catch {
    return fail(unreached);
  }
  if (peeked.status !== 200) return fail(refusal(peeked));
  const email = typeof peeked.body.email === "string" && peeked.body.email.length <= MAX_EMAIL ? shown(peeked.body.email, MAX_EMAIL) : null;
  if (!email) return fail(TOO_OLD);

  let before: Awaited<ReturnType<typeof readAccount>>;
  try {
    before = await readAccount(folder);
  } catch {
    return fail("this computer's own Isoplan files couldn't be read");
  }
  // The same account again needs no disconnect: accounts ends the old key itself.
  const other = before && !(before.origin === accounts && before.email.toLowerCase() === email.toLowerCase()) ? before : null;
  let yes: boolean;
  try {
    yes = await ask(TITLE, profileDialogText(email, other?.email ?? null));
  } catch (err) {
    return fail(`the question couldn't be shown (${String((err as Error)?.message ?? err)})`);
  }
  if (!yes) {
    log("profile not connected: cancelled");
    return false;
  }

  let id: string;
  try {
    id = await computerIdOf(folder);
  } catch {
    return fail("this computer's own Isoplan files couldn't be written");
  }
  let answer: Answer;
  try {
    answer = await post(accounts, "connect", { v: 1, code: link.code, computer: { id, name: shown(machine, MAX_COMPUTER_NAME) ?? "This computer" } });
  } catch {
    return fail(unreached);
  }
  if (answer.status !== 200) return fail(refusal(answer));
  const key = answer.body.key;
  if (typeof key !== "string" || !/^[\w-]{43}$/.test(key)) return fail(TOO_OLD);

  // Accounts has connected the computer now: from here on, say what was done.
  try {
    await keepComputerId(folder, id);
    await keepAccount(folder, { key, email, origin: accounts });
  } catch {
    log("profile connected, but its key couldn't be saved here");
    await post(accounts, "disconnect", { v: 1 }, key).catch(() => {});
    await tell(TITLE, "Your Isoplan account accepted this computer, but the key for it couldn't be saved here, so nothing will be sent. Press the button on your profile page again.", true);
    return false;
  }
  await countAgain(folder).catch(() => log("couldn't remove the note that counting was stopped"));
  if (other) {
    const ended = await post(other.origin, "disconnect", { v: 1 }, other.key).catch(() => null);
    // 401: that key had ended already.
    log(ended?.status === 204 || ended?.status === 401 ? "ended the key of the account used before" : "couldn't end the key of the account used before; it is no longer used here");
  }
  log("profile connected");
  const running = await start().catch(() => false);
  await tell("Isoplan", `This computer is connected to ${email}. ${running ? "Its totals will show on your profile page shortly." : `Its totals will show on your profile page after your next session in ${words.anyAgent}.`}`);
  return true;
}

const TOO_OLD = "the Isoplan plugin on this computer is too old for this. Update the plugin, start a new session, then press the button on your profile page again";

/** Why accounts wouldn't, in plain words: its own message is never shown. */
function refusal(answer: Answer): string {
  if (answer.status === 410) return "the link has expired or was used already. Press the button on your profile page again";
  if (errorCode(answer) === "unknown-version" || answer.status === 404) return TOO_OLD;
  if (errorCode(answer) === "too-many-computers") return "your Isoplan account already has 20 computers connected. Remove one on your profile page, then press the button there again";
  if (answer.status === 429) return "there were too many tries just now. Wait a few minutes, then press the button on your profile page again";
  if (answer.status >= 500) return "Isoplan accounts isn't working right now. Try again in a few minutes";
  return `Isoplan accounts didn't accept the link (${answer.status}). Press the button on your profile page again`;
}

/** What the person is asked: the account first, since a link can come from someone else, and last when to connect. */
export function profileDialogText(email: string, before: string | null): string {
  return [
    `Send this computer's usage totals to the Isoplan account ${email}?`,
    ...(before ? [`This computer sends to ${before} now. It will switch, and stop sending there.`] : []),
    "",
    "Isoplan counts the sessions of your coding agents on this computer and sends the totals for each day. It never sends what was said in them.",
    "",
    "Only connect if this is your account and you just pressed the button on your profile page.",
  ].join("\n");
}
