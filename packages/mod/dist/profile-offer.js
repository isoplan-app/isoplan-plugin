import os from "node:os";
import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
//#region src/data-layer/git.ts
function isAbsolute(p) {
	return /^[A-Za-z]:[\\/]/.test(p) || p.startsWith("/") || p.startsWith("\\");
}
/**
* Forward slashes, "." and ".." folded away, no trailing slash, drive letter upper-cased.
* The root keeps its slash ("C:/", "/").
*/
function normalize(p) {
	let s = p.replace(/\\/g, "/");
	let prefix = "";
	const drive = /^([A-Za-z]):(\/|$)/.exec(s);
	if (drive) {
		prefix = drive[1].toUpperCase() + ":/";
		s = s.slice(drive[0].length);
	} else if (s.startsWith("//")) {
		prefix = "//";
		s = s.slice(2);
	} else if (s.startsWith("/")) {
		prefix = "/";
		s = s.slice(1);
	}
	const out = [];
	for (const part of s.split("/")) {
		if (part === "" || part === ".") continue;
		if (part === ".." && out.length && out[out.length - 1] !== "..") out.pop();
		else if (part !== ".." || !prefix) out.push(part);
	}
	return prefix + out.join("/") || ".";
}
function join(base, rel) {
	return isAbsolute(rel) ? normalize(rel) : normalize(base + "/" + rel);
}
//#endregion
//#region src/data-layer/claude-paths.ts
/**
* Claude Code's config folder and its .claude.json: both in $CLAUDE_CONFIG_DIR when it is set,
* else ~/.claude and ~/.claude.json, where Claude Code itself looks.
*/
function claudePaths(env, home) {
	const custom = env.CLAUDE_CONFIG_DIR;
	return custom ? {
		dir: normalize(custom),
		json: join(custom, ".claude.json")
	} : {
		dir: join(home, ".claude"),
		json: join(home, ".claude.json")
	};
}
//#endregion
//#region src/usage/day.ts
/** The day it is here at `at`. */
function localDay(at) {
	const d = new Date(at);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
//#endregion
//#region src/wake/lock.ts
async function readText(file) {
	try {
		const [text, st] = await Promise.all([fs.readFile(file, "utf8"), fs.stat(file)]);
		return {
			text,
			mtimeMs: st.mtimeMs
		};
	} catch {
		return null;
	}
}
function parseLock(text, mtimeMs) {
	try {
		const { pid, until, ...extra } = JSON.parse(text);
		return {
			pid: Number.isSafeInteger(pid) && pid > 0 ? pid : null,
			until: typeof until === "number" ? until : null,
			mtimeMs,
			extra
		};
	} catch {
		return null;
	}
}
async function readLock(file) {
	const r = await readText(file);
	return r && parseLock(r.text, r.mtimeMs);
}
/** The pid the lock names, or null when there is none or it can't be read. */
async function lockHolder(file) {
	return (await readLock(file))?.pid ?? null;
}
const held = (lock, now, { isAlive = alive, freshMs }) => !!lock && (lock.until !== null && lock.until > now || lock.pid !== null && isAlive(lock.pid) && (freshMs === void 0 || now - lock.mtimeMs < freshMs));
/**
* Takes the lock for `pid`; false when it is held (`isHeld`). With `force` (the plugin's data
* layer) it is taken regardless: the runner holding it sees that and steps aside. `extra` is
* written into the lock beside the pid.
*
* A new lock is created exclusively, so of two takers at once only one gets it. A stale one is
* taken over one taker at a time: only the taker that creates `<lock>.take` (exclusively too) may
* remove it, after reading it again to check it is still the lock it judged stale, by its text and
* its write time, so a lock its holder refreshed meanwhile, or another taker's new one, is never
* removed. A taker that finds `.take` there loses; one older than TAKE_STALE_MS was left by a taker
* that crashed holding it, and is cleared.
*
* With `force` a stale or held lock is moved aside by rename, and the taker checks that what it
* moved is the lock it read: one that moved another's lock instead puts it back and looks again. A
* lock that can't be moved (on Windows a scanner may have it open) is tried again after a short
* wait, then overwritten, so the plugin's data layer always gets it.
*/
async function takeLock(file, pid, isAlive = alive, force = false, now = Date.now(), { freshMs, extra = {} } = {}) {
	await fs.mkdir(path.dirname(file), { recursive: true });
	const body = JSON.stringify({
		pid,
		...extra
	});
	for (let tries = 0; tries < 5; tries++) {
		if (tries && force) await new Promise((r) => setTimeout(r, 20 * tries));
		try {
			await fs.writeFile(file, body, { flag: "wx" });
			return true;
		} catch (err) {
			if (err.code !== "EEXIST") throw err;
		}
		const seen = await readText(file);
		if (!seen) continue;
		const lock = parseLock(seen.text, seen.mtimeMs);
		if (!force && lock?.pid !== pid && held(lock, now, {
			isAlive,
			freshMs
		})) return false;
		if (!force) {
			if (!await removeStale(file, seen)) return false;
			continue;
		}
		const aside = `${file}.${pid}-${Math.random().toString(36).slice(2)}`;
		try {
			await fs.rename(file, aside);
		} catch (err) {
			if (["ENOENT", ...BUSY$1].includes(err.code ?? "")) continue;
			throw err;
		}
		const moved = await fs.readFile(aside, "utf8").catch(() => null);
		const movedAt = (await fs.stat(aside).catch(() => null))?.mtimeMs;
		if (moved !== seen.text || movedAt !== seen.mtimeMs) {
			await fs.link(aside, file).catch(() => {});
			await fs.rm(aside, { force: true });
			continue;
		}
		await fs.rm(aside, { force: true });
	}
	if (!force) return false;
	await fs.writeFile(file, body);
	return true;
}
const TAKE_STALE_MS = 5e3;
const BUSY$1 = [
	"EPERM",
	"EBUSY",
	"EACCES"
];
/**
* Removes the stale lock `seen` while holding `<lock>.take`, if it is still that one; false when
* another taker holds `.take`. Either way the caller looks again.
*/
async function removeStale(file, seen) {
	const take = `${file}.take`;
	try {
		await fs.writeFile(take, String(process.pid), { flag: "wx" });
	} catch (err) {
		if (err.code !== "EEXIST") throw err;
		const st = await fs.stat(take).catch(() => null);
		if (st && Date.now() - st.mtimeMs < TAKE_STALE_MS) return false;
		await fs.rm(take, { force: true });
		return true;
	}
	try {
		const now = await readText(file);
		if (now?.text === seen.text && now.mtimeMs === seen.mtimeMs) await fs.rm(file, { force: true });
	} catch (err) {
		if (!BUSY$1.includes(err.code ?? "")) throw err;
	} finally {
		await fs.rm(take, { force: true });
	}
	return true;
}
/** Removes the lock if it still names `pid`. */
async function releaseLock(file, pid) {
	if (await lockHolder(file) === pid) await fs.rm(file, { force: true });
}
function alive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch (err) {
		return err.code === "EPERM";
	}
}
//#endregion
//#region src/profile/whole-file.ts
/** A write lock is free once this old (its holder has gone), and waited for at most this long. */
const FRESH_MS = 1e4;
const WAIT_MS = 15e3;
const BUSY = [
	"EPERM",
	"EBUSY",
	"EACCES"
];
const codeOf = (err) => err?.code ?? "";
/** On Windows a reader that has the file open makes a change to it fail for a moment. */
async function patiently(change) {
	for (let tries = 0;; tries++) try {
		return await change();
	} catch (err) {
		if (tries >= 5 || !BUSY.includes(codeOf(err))) throw err;
		await new Promise((r) => setTimeout(r, 50 * (tries + 1)));
	}
}
/** The file's object, or null when there is none or it isn't one. Rejects when it is there and can't be read. */
async function readWhole(file) {
	let text;
	try {
		text = await patiently(() => fs.readFile(file, "utf8"));
	} catch (err) {
		if (codeOf(err) === "ENOENT") return null;
		throw err;
	}
	try {
		const value = JSON.parse(text);
		return value && typeof value === "object" && !Array.isArray(value) ? value : null;
	} catch {
		return null;
	}
}
/** Written for its user only: on Windows the mode does nothing, and the file takes its folder's permissions. */
async function writeWhole(file, value) {
	await fs.mkdir(path.dirname(file), { recursive: true });
	const temp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}`;
	try {
		await fs.writeFile(temp, JSON.stringify(value, null, 2) + "\n", { mode: 384 });
		await patiently(() => fs.rename(temp, file));
	} catch (err) {
		await fs.rm(temp, { force: true }).catch(() => {});
		throw err;
	}
}
const removeFile = (file) => patiently(() => fs.rm(file, { force: true }));
/** Whether the file is there. A file that can't be looked at counts as there, so nothing is thrown away on a guess. */
const isThere = (file) => fs.stat(file).then(() => true, (err) => codeOf(err) !== "ENOENT");
const queues = /* @__PURE__ */ new Map();
/** Whether a new file can be made beside `file`. */
async function canWriteBeside(file) {
	const probe = `${file}.${process.pid}.${randomBytes(4).toString("hex")}`;
	try {
		await patiently(() => fs.writeFile(probe, "", { flag: "wx" }));
		await removeFile(probe);
		return true;
	} catch {
		return false;
	}
}
/** Runs `change` while no other process or caller is changing `file`. Rejects within a second where nothing can be written. */
function changing(file, change) {
	const lock = `${file}.lock`;
	const run = async () => {
		const until = Date.now() + WAIT_MS;
		let isWritable = false;
		const refused = async (err) => {
			if (!BUSY.includes(codeOf(err)) || !(isWritable ||= await canWriteBeside(file))) throw err;
			return false;
		};
		while (!await takeLock(lock, process.pid, alive, false, Date.now(), { freshMs: FRESH_MS }).catch(refused)) {
			if (Date.now() > until) throw new Error(`couldn't take ${path.basename(lock)} in ${WAIT_MS / 1e3} s`);
			await new Promise((r) => setTimeout(r, 25));
		}
		try {
			return await change();
		} finally {
			await releaseLock(lock, process.pid).catch(() => {});
		}
	};
	const next = (queues.get(file) ?? Promise.resolve()).then(run, run);
	queues.set(file, next.catch(() => {}));
	return next;
}
//#endregion
//#region src/profile/folder.ts
const profileDir = (claudeDir) => path.join(claudeDir, "isoplan", "profile");
const profileFiles = (folder) => ({
	/** The key for the person's Isoplan account, for its user only (account-file.ts). */
	account: path.join(folder, "account.json"),
	/** This computer's id, made for this and nothing else (computer-file.ts). */
	computer: path.join(folder, "computer.json"),
	totals: path.join(folder, "totals.json"),
	history: path.join(folder, "history.json"),
	totalsSetAside: path.join(folder, "totals.damaged.json"),
	historySetAside: path.join(folder, "history.damaged.json"),
	handovers: path.join(folder, "handovers.json"),
	/** The sessions its person drove from the floor (driven-sessions.ts). */
	drivenSessions: path.join(folder, "driven-sessions.json"),
	/** How the offer to make a profile stands (offer.ts). */
	offer: path.join(folder, "offer.json"),
	/** What accounts has accepted (sent-file.ts). */
	sent: path.join(folder, "sent.json"),
	/** There while counting is stopped, because the person deleted their profile (counting.ts). */
	stopped: path.join(folder, "stopped.json")
});
//#endregion
//#region src/profile/counting.ts
/** Whether counting is stopped: whatever counts asks this before each pass, and before it writes. */
async function countingStopped(folder) {
	const files = profileFiles(folder);
	return await isThere(files.stopped) && !await isThere(files.account);
}
//#endregion
//#region src/profile/offer.ts
async function readOffer(folder) {
	const o = await readWhole(profileFiles(folder).offer);
	return o?.v === 1 && typeof o.since === "string" ? {
		v: 1,
		since: o.since,
		...typeof o.shownIn === "string" && { shownIn: o.shownIn },
		...o.ended === true && { ended: true }
	} : null;
}
async function change(folder, now, edit) {
	const file = profileFiles(folder).offer;
	await changing(file, async () => {
		if (await countingStopped(folder)) return;
		const kept = await readOffer(folder);
		const next = kept ?? {
			v: 1,
			since: localDay(now)
		};
		if (edit(next) || !kept) await writeWhole(file, next);
	});
}
/** `session` really drew the offer, so no other session does. */
const offerShown = (folder, session, now = /* @__PURE__ */ new Date()) => change(folder, now, (o) => !o.shownIn && !!(o.shownIn = session));
/** Ends it for good on this computer. */
async function endOffer(folder, now = /* @__PURE__ */ new Date()) {
	if (!(await readOffer(folder))?.ended) await change(folder, now, (o) => !o.ended && (o.ended = true));
}
//#endregion
//#region src/profile-offer/main.ts
const [what, flag, session] = process.argv.slice(2);
const folder = profileDir(claudePaths(process.env, os.homedir()).dir);
if (what === "ended") await endOffer(folder);
else if (what === "shown" && flag === "--session" && session) await offerShown(folder, session);
else {
	process.stderr.write("usage: node profile-offer.js shown --session <id>, or node profile-offer.js ended\n");
	process.exitCode = 2;
}
//#endregion
export {};
