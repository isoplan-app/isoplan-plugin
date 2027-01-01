import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import os from "node:os";
import { execFile, spawn, spawnSync } from "node:child_process";
import fs$1, { realpath, statSync } from "node:fs";
import { promisify } from "node:util";
//#region src/data-layer/approved-file.ts
/** The folder of what is kept for one office server alone: its list, and its pairing's lock. Named by a hash of its address. */
const officeDir = (claudeDir, server) => path.join(claudeDir, "isoplan", "offices", createHash("sha256").update(server).digest("hex").slice(0, 12));
const approvedPath = (claudeDir, server) => path.join(officeDir(claudeDir, server), "approved.json");
const isFile = (v) => !!v && typeof v.server === "string" && typeof v.version === "string" && typeof v.fetched === "number" && typeof v.checked === "number" && Array.isArray(v.repos) && v.repos.every((r) => typeof r === "string");
/** approved.json, for `server` when given; null when there is none, or it is another server's. */
async function readApproved(file, server) {
	try {
		const value = JSON.parse(await fs.readFile(file, "utf8"));
		return isFile(value) && (server === void 0 || value.server === server) ? value : null;
	} catch {
		return null;
	}
}
/** The approved repos' ids, lower case, while the copy is younger than `maxAgeMs`; null after, or with none. */
function freshRepos(copy, maxAgeMs, now) {
	return copy && now - copy.checked <= maxAgeMs ? new Set(copy.repos.map((r) => r.toLowerCase())) : null;
}
//#endregion
//#region src/wake/lock.ts
const lockPath = (claudeDir, sessionId) => path.join(claudeDir, "isoplan", "live", `${sessionId}.json`);
async function readText$1(file) {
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
	const r = await readText$1(file);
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
		const seen = await readText$1(file);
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
		const now = await readText$1(file);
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
//#region src/data-layer/pairing.ts
const pairingPath = (claudeDir) => path.join(claudeDir, "isoplan", "pairing.json");
/** The entry kept under `key` for `server`, or undefined: the one under `offices`, else the one under `accounts` when it is that server's. */
function entryUnder(all, server, key) {
	const first = all.accounts[key];
	return all.offices?.[server]?.[key] ?? (first?.server === server ? first : void 0);
}
/**
* The key the machine's pairing with `server` is kept under, looked up for the Claude login
* `account`: the login's own while its entry holds a credential, else that of another login's entry
* that does (with several, the one renewed most recently), else the login's own, where a new
* pairing goes.
*/
function pairingKey(all, server, account) {
	if (entryUnder(all, server, account)?.credential) return account;
	let best;
	for (const key of /* @__PURE__ */ new Set([...Object.keys(all.offices?.[server] ?? {}), ...Object.keys(all.accounts)])) {
		const entry = entryUnder(all, server, key);
		if (entry?.credential && (!best || (entry.tokenExpires ?? 0) > best.renewed)) best = {
			key,
			renewed: entry.tokenExpires ?? 0
		};
	}
	return best?.key ?? account;
}
/** The machine's entry for `server`, looked up for the Claude login `account` (pairingKey), or undefined. */
function pairingEntry(all, server, account) {
	return entryUnder(all, server, pairingKey(all, server, account));
}
const postJson = async (url, body) => {
	const response = await fetch(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
		redirect: "error",
		signal: AbortSignal.timeout(15e3)
	});
	const value = await response.json().catch(() => ({}));
	return {
		status: response.status,
		body: value && typeof value === "object" ? value : {}
	};
};
/** The server's http address for a data-layer path: ws(s)://host/data-layer → http(s)://host/data-layer/<path>. */
function httpUrl(server, sub) {
	const url = new URL(server);
	url.protocol = url.protocol === "wss:" ? "https:" : "http:";
	url.pathname = url.pathname.replace(/\/$/, "") + sub;
	url.search = "";
	return url.toString();
}
const LOOPBACK$1 = /* @__PURE__ */ new Set([
	"127.0.0.1",
	"[::1]",
	"localhost"
]);
/** Whether `server` is plain ws:// to another machine, where a credential would cross the network unencrypted. */
const isPlainRemote = (server) => {
	const url = new URL(server);
	return url.protocol === "ws:" && !LOOPBACK$1.has(url.hostname);
};
async function readPairing(file) {
	try {
		const value = JSON.parse(await fs.readFile(file, "utf8"));
		return value && typeof value.accounts === "object" && value.accounts ? value : { accounts: {} };
	} catch {
		return { accounts: {} };
	}
}
//#endregion
//#region src/data-layer/approved.ts
/**
* The approved repos as approved.json has them from `server`, for a command that only reads (the
* handoff and ask-the-room commands); null with no copy, or one past `maxAgeMs`.
*/
async function cachedRepos(file, server, maxAgeMs, now = Date.now()) {
	return freshRepos(await readApproved(file, server), maxAgeMs, now);
}
//#endregion
//#region src/data-layer/git.ts
/** True for a Windows-shaped path: a drive letter, a UNC prefix, or any backslash. */
function isWindowsPath(p) {
	return /^[A-Za-z]:([\\/]|$)/.test(p) || p.startsWith("\\\\") || p.includes("\\");
}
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
/** A comparison key: normalised, and case-folded for Windows paths (case-insensitive there). */
function pathKey(p) {
	const n = normalize(p);
	return isWindowsPath(p) || /^[A-Z]:\//.test(n) ? n.toLowerCase() : n;
}
function join(base, rel) {
	return isAbsolute(rel) ? normalize(rel) : normalize(base + "/" + rel);
}
function dirname(p) {
	const n = normalize(p);
	const i = n.lastIndexOf("/");
	if (i < 0) return ".";
	if (i === 0) return "/";
	if (/^[A-Z]:$/.test(n.slice(0, i))) return n.slice(0, i + 1);
	return n.slice(0, i);
}
/**
* `p` relative to `root` with forward slashes, or null when `p` is not inside `root`. Windows
* paths compare case-insensitively; the relative part keeps `p`'s own spelling, so whoever
* matches files by name compares them case-insensitively too.
*/
function relativeTo(root, p) {
	const win = isWindowsPath(root) || isWindowsPath(p);
	const r = normalize(root);
	const n = normalize(p);
	const rk = win ? r.toLowerCase() : r;
	const nk = win ? n.toLowerCase() : n;
	const base = rk.endsWith("/") ? rk : rk + "/";
	if (!nk.startsWith(base)) return null;
	return n.slice(base.length);
}
/**
* Answers are cached per folder and looked up again once older than `maxAgeMs` at `now`, so
* worktrees added or removed and branches switched show up. Calls that pass the same `now` share
* one answer per folder. Without options an answer is kept for the life of the returned object. A
* folder git can't place resolves to null.
*/
function createGit(io) {
	const cache = /* @__PURE__ */ new Map();
	return { resolve(dir, { now = 0, maxAgeMs = Infinity } = {}) {
		const key = pathKey(dir);
		const hit = cache.get(key);
		if (hit && now - hit.at <= maxAgeMs) return hit.result;
		const result = resolveUncached(io, dir).catch(() => null);
		cache.set(key, {
			at: now,
			result
		});
		return result;
	} };
}
async function resolveUncached(io, dir) {
	if (io.run) {
		const viaCommand = await fromCommand(io.run, dir).catch(() => null);
		if (viaCommand) return viaCommand;
	}
	return fromFiles(io, dir);
}
async function fromCommand(run, dir) {
	const where = await run([
		"git",
		"rev-parse",
		"--path-format=absolute",
		"--show-toplevel",
		"--git-common-dir"
	], { cwd: dir });
	if (!where || where.code !== 0) return null;
	const [toplevel, commonDir] = where.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
	if (!toplevel || !commonDir) return null;
	const head = await Promise.resolve().then(() => run([
		"git",
		"rev-parse",
		"--abbrev-ref",
		"HEAD"
	], { cwd: dir })).catch(() => null);
	const name = head && head.code === 0 ? head.stdout.trim() : "";
	return {
		toplevel: normalize(toplevel),
		commonDir: normalize(commonDir),
		branch: name && name !== "HEAD" ? name : null
	};
}
async function fromFiles(io, dir) {
	const self = await io.stat(dir);
	if (!self || !self.isDir) return null;
	let at = normalize(dir);
	for (;;) {
		const dotGit = join(at, ".git");
		const s = await io.stat(dotGit);
		if (s) {
			let gitDir = dotGit;
			let commonDir = dotGit;
			if (!s.isDir) {
				const pointer = /^gitdir:\s*(.+?)\s*$/m.exec(await io.read(dotGit));
				if (!pointer) return null;
				gitDir = join(at, pointer[1]);
				const common = await readOptional(io, join(gitDir, "commondir"));
				commonDir = common ? join(gitDir, common.trim()) : gitDir;
			}
			const head = await readOptional(io, join(gitDir, "HEAD")) || "";
			const ref = /^ref:\s*refs\/heads\/(.+?)\s*$/m.exec(head);
			return {
				toplevel: at,
				commonDir,
				branch: ref ? ref[1] : null
			};
		}
		const up = dirname(at);
		if (up === at) return null;
		at = up;
	}
}
async function readOptional(io, p) {
	try {
		return await io.stat(p) ? await io.read(p) : null;
	} catch {
		return null;
	}
}
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/util.js
function getEnumValues(entries) {
	const numericValues = Object.values(entries).filter((v) => typeof v === "number");
	return Object.entries(entries).filter(([k, _]) => numericValues.indexOf(+k) === -1).map(([_, v]) => v);
}
function joinValues(array, separator = "|") {
	return array.map((val) => stringifyPrimitive(val)).join(separator);
}
function jsonStringifyReplacer(_, value) {
	if (typeof value === "bigint") return value.toString();
	return value;
}
var Cached = class {
	constructor(getter) {
		this._getter = getter;
		this._value = void 0;
	}
	get value() {
		const getter = this._getter;
		if (getter !== void 0) {
			this._value = getter();
			this._getter = void 0;
		}
		return this._value;
	}
};
function cached(getter) {
	return new Cached(getter);
}
function nullish(input) {
	return input === null || input === void 0;
}
function cleanRegex(source) {
	const start = source.startsWith("^") ? 1 : 0;
	const end = source.endsWith("$") ? source.length - 1 : source.length;
	return source.slice(start, end);
}
function floatSafeRemainder(val, step) {
	const ratio = val / step;
	const roundedRatio = Math.round(ratio);
	const tolerance = 4 * Number.EPSILON * Math.max(Math.abs(ratio), 1);
	if (Math.abs(ratio - roundedRatio) < tolerance) return 0;
	return ratio - roundedRatio;
}
function assignProp(target, prop, value) {
	Object.defineProperty(target, prop, {
		value,
		writable: true,
		enumerable: true,
		configurable: true
	});
}
/**
* Whichever object a def's `shape` currently answers from: the one the caller passed until the first read, the frozen copy after it.
*
* Its keys and descriptors read without invoking anything, which is what lets a discriminated union check its discriminator, and the cycle walk read a shape, without resolving a getter that references the schema being constructed. A def that answers `shape` from an accessor of its own has none.
*/
function rawShape(def) {
	const desc = Object.getOwnPropertyDescriptor(def, "shape");
	return desc?.get ? desc.get.raw : desc?.value;
}
function sourceShape(schema) {
	return rawShape(schema._zod.def) ?? schema._zod.def.shape;
}
function deferProp(target, key, getter) {
	Object.defineProperty(target, key, {
		get() {
			const value = getter();
			assignProp(this, key, value);
			return value;
		},
		enumerable: true,
		configurable: true
	});
}
function putProp(target, key, value) {
	if (key in target) assignProp(target, key, value);
	else target[key] = value;
}
/**
* Copies `keys` of `source`'s shape onto `target`, each value passed through `wrap`.
*
* A key the source has resolved is copied through now, so the derived shape states it outright and nothing has to resolve it to learn what it holds. A key the source still defers stays deferred, and reads back through the source's own `shape`, so it resolves once and both shapes get that one schema.
*/
function mirrorShape(target, source, keys, wrap) {
	const raw = sourceShape(source);
	for (const key of keys) {
		const desc = Object.getOwnPropertyDescriptor(raw, key);
		if (!desc.enumerable) continue;
		if (desc.get) deferProp(target, key, () => {
			const value = source._zod.def.shape[key];
			return wrap ? wrap(value, key) : value;
		});
		else putProp(target, key, wrap ? wrap(desc.value, key) : desc.value);
	}
}
function mirrorProps(target, source) {
	for (const key of Reflect.ownKeys(source)) {
		const desc = Object.getOwnPropertyDescriptor(source, key);
		if (!desc.enumerable) continue;
		if (desc.get) deferProp(target, key, () => source[key]);
		else putProp(target, key, desc.value);
	}
}
function mergeDefs(...defs) {
	const mergedDescriptors = {};
	for (const def of defs) {
		const descriptors = Object.getOwnPropertyDescriptors(def);
		Object.assign(mergedDescriptors, descriptors);
	}
	return Object.defineProperties({}, mergedDescriptors);
}
function esc(str) {
	return JSON.stringify(str);
}
function slugify(input) {
	return input.toLowerCase().trim().replace(/[^\w\s-]/g, "").replace(/[\s_-]+/g, "-").replace(/^-+|-+$/g, "");
}
const captureStackTrace = "captureStackTrace" in Error ? Error.captureStackTrace : (..._args) => {};
function isObject(data) {
	return typeof data === "object" && data !== null && !Array.isArray(data);
}
const allowsEval = /* @__PURE__*/ cached(() => {
	if (globalConfig.jitless) return false;
	if (typeof navigator !== "undefined" && navigator?.userAgent?.includes("Cloudflare")) return false;
	try {
		new Function("");
		return true;
	} catch (_) {
		return false;
	}
});
function isPlainObject(o) {
	if (isObject(o) === false) return false;
	const ctor = o.constructor;
	if (ctor === void 0) return true;
	if (typeof ctor !== "function") return true;
	const prot = ctor.prototype;
	if (isObject(prot) === false) return false;
	if (Object.prototype.hasOwnProperty.call(prot, "isPrototypeOf") === false) return false;
	return true;
}
function shallowClone(o) {
	if (isPlainObject(o)) return { ...o };
	if (Array.isArray(o)) return [...o];
	if (o instanceof Map) return new Map(o);
	if (o instanceof Set) return new Set(o);
	return o;
}
const propertyKeyTypes = /* @__PURE__*/ new Set([
	"string",
	"number",
	"symbol"
]);
function escapeRegex(str) {
	return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function clone(inst, def, params) {
	const cl = new inst._zod.constr(def ?? inst._zod.def);
	if (!def || params?.parent) cl._zod.parent = inst;
	return cl;
}
function normalizeParams(_params) {
	const params = _params;
	if (!params) return {};
	if (typeof params === "string") return { error: () => params };
	if (params?.message !== void 0) {
		if (params?.error !== void 0) throw new Error("Cannot specify both `message` and `error` params");
		params.error = params.message;
	}
	delete params.message;
	if (typeof params.error === "string") return {
		...params,
		error: () => params.error
	};
	return params;
}
function stringifyPrimitive(value) {
	if (typeof value === "bigint") return value.toString() + "n";
	if (typeof value === "string") return `"${value}"`;
	return `${value}`;
}
function optionalKeys(shape) {
	return Object.keys(shape).filter((k) => {
		return shape[k]._zod.optin !== void 0 && shape[k]._zod.optout === "optional";
	});
}
const NUMBER_FORMAT_RANGES = /*@__PURE__*/ (() => ({
	safeint: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
	int32: [-2147483648, 2147483647],
	uint32: [0, 4294967295],
	float32: [-34028234663852886e22, 34028234663852886e22],
	float64: [-Number.MAX_VALUE, Number.MAX_VALUE]
}))();
const BIGINT_FORMAT_RANGES = {
	int64: [/* @__PURE__*/ BigInt("-9223372036854775808"), /* @__PURE__*/ BigInt("9223372036854775807")],
	uint64: [/* @__PURE__*/ BigInt(0), /* @__PURE__*/ BigInt("18446744073709551615")]
};
function pick(schema, mask) {
	const currDef = schema._zod.def;
	const checks = currDef.checks;
	if (checks && checks.length > 0) throw new Error(".pick() cannot be used on object schemas containing refinements");
	const newShape = {};
	mirrorShape(newShape, schema, maskedKeys(schema, mask));
	return clone(schema, mergeDefs(currDef, {
		shape: newShape,
		checks: []
	}));
}
function maskedKeys(schema, mask) {
	const raw = sourceShape(schema);
	const keys = [];
	for (const key of Reflect.ownKeys(mask)) {
		if (!Object.getOwnPropertyDescriptor(raw, key)?.enumerable) throw new Error(`Unrecognized key: "${String(key)}"`);
		if (mask[key]) keys.push(key);
	}
	return keys;
}
function omit(schema, mask) {
	const currDef = schema._zod.def;
	const checks = currDef.checks;
	if (checks && checks.length > 0) throw new Error(".omit() cannot be used on object schemas containing refinements");
	const omitted = new Set(maskedKeys(schema, mask));
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)).filter((key) => !omitted.has(key)));
	return clone(schema, mergeDefs(currDef, {
		shape: newShape,
		checks: []
	}));
}
function extend(schema, shape) {
	if (!isPlainObject(shape)) throw new Error("Invalid input to extend: expected a plain object");
	const checks = schema._zod.def.checks;
	if (checks && checks.length > 0) {
		const existingShape = sourceShape(schema);
		for (const key of Reflect.ownKeys(shape)) if (Object.getOwnPropertyDescriptor(existingShape, key) !== void 0) throw new Error("Cannot overwrite keys on object schemas containing refinements. Use `.safeExtend()` instead.");
	}
	return clone(schema, mergeDefs(schema._zod.def, { shape: extended(schema, shape) }));
}
function extended(schema, shape) {
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)));
	mirrorProps(newShape, shape);
	return newShape;
}
function safeExtend(schema, shape) {
	if (!isPlainObject(shape)) throw new Error("Invalid input to safeExtend: expected a plain object");
	return clone(schema, mergeDefs(schema._zod.def, { shape: extended(schema, shape) }));
}
function merge(a, b) {
	if (!b?._zod?.def) throw new Error("Invalid input to merge: expected an object schema. To merge a plain shape, use `.extend()`.");
	if (a._zod.def.checks?.length) throw new Error(".merge() cannot be used on object schemas containing refinements. Use .safeExtend() instead.");
	const newShape = {};
	mirrorShape(newShape, a, Reflect.ownKeys(sourceShape(a)));
	mirrorShape(newShape, b, Reflect.ownKeys(sourceShape(b)));
	return clone(a, mergeDefs(a._zod.def, {
		shape: newShape,
		get catchall() {
			return b._zod.def.catchall;
		},
		checks: b._zod.def.checks ?? []
	}));
}
function partial(Class, schema, mask, name = "partial") {
	const checks = schema._zod.def.checks;
	if (checks && checks.length > 0) throw new Error(`.${name}() cannot be used on object schemas containing refinements`);
	const selected = mask ? new Set(maskedKeys(schema, mask)) : void 0;
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)), Class && ((value, key) => selected && !selected.has(key) ? value : new Class({
		type: "optional",
		innerType: value
	})));
	return clone(schema, mergeDefs(schema._zod.def, {
		shape: newShape,
		checks: []
	}));
}
function required(Class, schema, mask) {
	const selected = mask ? new Set(maskedKeys(schema, mask)) : void 0;
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)), (value, key) => selected && !selected.has(key) ? value : new Class({
		type: "nonoptional",
		innerType: value
	}));
	return clone(schema, mergeDefs(schema._zod.def, { shape: newShape }));
}
function aborted(x, startIndex = 0) {
	if (x.aborted === true) return true;
	for (let i = startIndex; i < x.issues.length; i++) if (x.issues[i]?.continue !== true) return true;
	return false;
}
function explicitlyAborted(x, startIndex = 0) {
	if (x.aborted === true) return true;
	for (let i = startIndex; i < x.issues.length; i++) if (x.issues[i]?.continue === false) return true;
	return false;
}
function prefixIssues(path, issues) {
	return issues.map((iss) => {
		var _a;
		(_a = iss).path ?? (_a.path = []);
		iss.path.unshift(path);
		return iss;
	});
}
function unwrapMessage(message) {
	return typeof message === "string" ? message : message?.message;
}
/** The leading size checks of `defChecks` that set an upper bound, each paired with it. */
function sizeCaps(defChecks) {
	const caps = [];
	for (const ch of defChecks ?? []) {
		const d = ch._zod.def;
		if (!/_(length|size)$|_equals$/.test(d.check)) break;
		const max = d.maximum ?? d.length ?? d.size;
		if (max >= 0) caps.push([max, ch]);
	}
	return caps;
}
function attachSchema(issues, start, inst) {
	var _a;
	for (let i = start; i < issues.length; i++) (_a = issues[i]).schema ?? (_a.schema = inst);
}
function finalizeIssue(iss, ctx, config) {
	var _a;
	const traits = iss.inst?._zod?.traits;
	if (traits?.has("$ZodType")) {
		if (traits.has("$ZodCheck")) (_a = iss).schema ?? (_a.schema = iss.inst);
		else iss.schema = iss.inst;
	}
	const schemaError = iss.schema !== iss.inst ? iss.schema?._zod.def?.error : void 0;
	const message = iss.message ? iss.message : unwrapMessage(iss.inst?._zod.def?.error?.(iss)) ?? unwrapMessage(schemaError?.(iss)) ?? unwrapMessage(ctx?.error?.(iss)) ?? unwrapMessage(config.customError?.(iss)) ?? unwrapMessage(config.localeError?.(iss)) ?? "Invalid input";
	const full = {};
	for (const k of Object.keys(iss)) {
		if (k === "inst" || k === "schema" || k === "continue" || k === "input" || k === "__proto__") continue;
		full[k] = iss[k];
	}
	full.path ?? (full.path = []);
	full.message = message;
	if (ctx?.reportInput) full.input = iss.input;
	return full;
}
const highSurrogate = /[\uD800-\uDBFF]/;
function codePointLength(str) {
	const units = str.length;
	if (!highSurrogate.test(str)) return units;
	let count = units;
	for (let i = 0; i < units - 1; i++) if ((str.charCodeAt(i) & 64512) === 55296 && (str.charCodeAt(i + 1) & 64512) === 56320) {
		count--;
		i++;
	}
	return count;
}
function getLengthableOrigin(input) {
	if (Array.isArray(input)) return "array";
	if (typeof input === "string") return "string";
	return "unknown";
}
function parsedType(data) {
	const t = typeof data;
	switch (t) {
		case "number": return Number.isNaN(data) ? "nan" : "number";
		case "object": {
			if (data === null) return "null";
			if (Array.isArray(data)) return "array";
			const obj = data;
			if (obj && Object.getPrototypeOf(obj) !== Object.prototype && "constructor" in obj && obj.constructor) return obj.constructor.name;
		}
	}
	return t;
}
function issue(...args) {
	const [iss, input, inst] = args;
	if (typeof iss === "string") return {
		message: iss,
		code: "custom",
		input,
		inst
	};
	return { ...iss };
}
/**
* Installs a trait's members on its prototype. Each value builds that member for the instance on first read; the built value shadows the accessor as an own property, so a detached `const { parse } = schema` keeps working.
*
* Call this from a `proto` initializer, which runs once per prototype — never per instance.
*/
function members(proto, table) {
	for (const key in table) {
		const desc = Object.getOwnPropertyDescriptor(table, key);
		if (desc.get) Object.defineProperty(proto, key, {
			...desc,
			enumerable: false
		});
		else defineBound(proto, key, desc.value);
	}
}
/** Shadows a prototype member with an own value, so a getter that builds from the instance runs once. */
function own(inst, key, value, enumerable = true) {
	Object.defineProperty(inst, key, {
		configurable: true,
		writable: true,
		enumerable,
		value
	});
	return value;
}
/** Like {@link own}, for a member that was never an own data property and has to stay out of `Object.keys`. */
function hide(inst, key, value) {
	return own(inst, key, value, false);
}
/** Adds members a table derives from the instance: each builds on first read and shadows as own data, and assignment shadows the same way, as when these were own properties. */
/* @__NO_SIDE_EFFECTS__ */
function derived(computes, table) {
	for (const key in computes) {
		const compute = computes[key];
		Object.defineProperty(table, key, {
			configurable: true,
			enumerable: true,
			get() {
				return own(this, key, compute(this));
			},
			set(value) {
				own(this, key, value);
			}
		});
	}
	return table;
}
function defineBound(proto, key, fn) {
	Object.defineProperty(proto, key, {
		configurable: true,
		get() {
			return this == null ? fn : own(this, key, fn.bind(this));
		},
		set(value) {
			own(this, key, value);
		}
	});
}
/** Returns the prototype to install on, or `undefined` if this group is already installed on it. */
function claim(inst, sentinel) {
	const proto = Object.getPrototypeOf(inst);
	return sentinel in proto ? void 0 : proto;
}
let installing;
let broke = false;
const breaker = {
	configurable: true,
	get() {
		broke = true;
	}
};
/**
* Installs a lazily-derived internal on the `_zod` prototype of `inst`'s
* constructor, computed from the internals object itself and cached there on
* first read. One accessor per constructor rather than one per instance.
*/
function defineLazyInternal(inst, key, compute) {
	const proto = Object.getPrototypeOf(inst._zod);
	if (key in proto && installing !== inst._zod) {
		installing = void 0;
		return;
	}
	installing = inst._zod;
	Object.defineProperty(proto, key, {
		configurable: true,
		get() {
			Object.defineProperty(this, key, breaker);
			const outer = broke;
			broke = false;
			try {
				const value = compute(this);
				if (broke) delete this[key];
				else Object.defineProperty(this, key, {
					configurable: true,
					writable: true,
					value
				});
				broke = broke || outer;
				return value;
			} catch (err) {
				delete this[key];
				broke = broke || outer;
				throw err;
			}
		},
		set(value) {
			Object.defineProperty(this, key, {
				configurable: true,
				writable: true,
				value
			});
		}
	});
}
/**
* Installs `key` on `inst`'s prototype, computed by `make` on first read and cached there as an own
* data property. One accessor per constructor rather than one per instance, because an own accessor
* puts every instance after the first into v8 dictionary mode. The key doubles as the sentinel.
*/
function installLazyProp(inst, key, make, enumerable) {
	const proto = claim(inst, key);
	if (!proto) return;
	Object.defineProperty(proto, key, {
		configurable: true,
		get() {
			const desc = {
				configurable: true,
				writable: true,
				enumerable,
				value: void 0
			};
			Object.defineProperty(this, key, desc);
			desc.value = make(this);
			Object.defineProperty(this, key, desc);
			return desc.value;
		},
		set(value) {
			Object.defineProperty(this, key, {
				configurable: true,
				writable: true,
				enumerable,
				value
			});
		}
	});
}
/** Marks the thunk `_catch` synthesises for a constant catch value. `Function.length` cannot tell that thunk from a user callback — rest and defaulted parameters both report arity 0 — and a user callback reads `ctx.error`, whose issues only finalize correctly against the caller's per-parse error map. Provenance can say what arity cannot. A plain string key rather than `Symbol.for`, whose call at module scope no bundler can prove pure — the same shape that anchored `urlCanParse` into every build. */
const CONSTANT_CATCH = "~constantCatch";
/** Wraps a constant catch value in a thunk tagged with {@link CONSTANT_CATCH}. */
function constantCatch(value) {
	const fn = () => value;
	fn[CONSTANT_CATCH] = true;
	return fn;
}
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/core.js
var _a$1;
const _zodDesc = {
	value: void 0,
	enumerable: false
};
let _E = "captureStackTrace" in Error ? Error : null;
function newError(Definition) {
	const E = _E;
	if (E) {
		const saved = E.stackTraceLimit;
		if (typeof saved === "number") {
			try {
				E.stackTraceLimit = 0;
			} catch {
				_E = null;
				return new Definition();
			}
			try {
				return new Definition();
			} finally {
				E.stackTraceLimit = saved;
			}
		}
	}
	return new Definition();
}
/* @__NO_SIDE_EFFECTS__ */
function $constructor(name, initializer, proto, params) {
	const zodProto = {};
	function Internals(def) {
		this.def = def;
		this.constr = _;
		this.traits = /* @__PURE__ */ new Set();
	}
	Internals.prototype = zodProto;
	const protoMembers = proto;
	const initialized = protoMembers && /* @__PURE__ */ new WeakSet();
	function init(inst, def) {
		if (!inst._zod) {
			_zodDesc.value = new Internals(def);
			try {
				Object.defineProperty(inst, "_zod", _zodDesc);
			} finally {
				_zodDesc.value = void 0;
			}
		} else if (inst._zod.traits.has(name)) return;
		inst._zod.traits.add(name);
		initializer(inst, def);
		if (initialized) {
			const own = Object.getPrototypeOf(inst);
			const ctorProto = inst._zod.constr.prototype;
			let up = own;
			while (up && up !== ctorProto) up = Object.getPrototypeOf(up);
			const target = up ?? own;
			if (!initialized.has(target)) {
				initialized.add(target);
				members(target, protoMembers);
			}
		}
		const proto = _.prototype;
		for (const k in proto) {
			if (!Object.prototype.hasOwnProperty.call(proto, k)) continue;
			if (!(k in inst)) inst[k] = proto[k].bind(inst);
		}
	}
	const Parent = params?.Parent ?? Object;
	class Definition extends Parent {}
	Object.defineProperty(Definition, "name", { value: name });
	function _(def) {
		const inst = params?.Parent ? newError(Definition) : this;
		init(inst, def);
		const deferred = inst._zod.deferred;
		if (deferred) {
			for (const fn of deferred) fn();
			inst._zod.deferred = void 0;
		}
		const pp = globalThis.__zod_globalConfig?.postProcessor;
		if (pp) pp(inst);
		return inst;
	}
	Object.defineProperty(_, "init", { value: init });
	Object.defineProperty(_, Symbol.hasInstance, { value: (inst) => {
		if (params?.Parent && inst instanceof params.Parent) return true;
		return inst?._zod?.traits?.has(name);
	} });
	Object.defineProperty(_, "name", { value: name });
	return _;
}
var $ZodAsyncError = class extends Error {
	constructor() {
		super(`Encountered Promise during synchronous parse. Use .parseAsync() instead.`);
	}
};
var $ZodEncodeError = class extends Error {
	constructor(name) {
		super(`Encountered unidirectional transform during encode: ${name}`);
		this.name = "ZodEncodeError";
	}
};
(_a$1 = globalThis).__zod_globalConfig ?? (_a$1.__zod_globalConfig = {});
const globalConfig = globalThis.__zod_globalConfig;
function config(newConfig) {
	if (newConfig) Object.assign(globalConfig, newConfig);
	return globalConfig;
}
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/errors.js
function _getMessage() {
	const internals = this._zod;
	internals.message ?? (internals.message = JSON.stringify(internals.def, jsonStringifyReplacer, 2));
	return internals.message;
}
function _setMessage(value) {
	this._zod.message = value;
}
const _messageDesc = {
	get: _getMessage,
	set: _setMessage,
	enumerable: true,
	configurable: true
};
const _issuesDesc = {
	value: void 0,
	enumerable: false
};
const _installedToString = /* @__PURE__ */ new WeakSet([Object.prototype, Error.prototype]);
const initializer$1 = (inst, def) => {
	inst.name = "$ZodError";
	_issuesDesc.value = def;
	Object.defineProperty(inst, "issues", _issuesDesc);
	_issuesDesc.value = void 0;
	Object.defineProperty(inst, "message", _messageDesc);
	const proto = Object.getPrototypeOf(inst);
	if (!_installedToString.has(proto)) {
		_installedToString.add(proto);
		Object.defineProperty(proto, "toString", {
			configurable: true,
			enumerable: false,
			get() {
				const value = () => this.message;
				Object.defineProperty(this, "toString", {
					value,
					configurable: true,
					writable: true
				});
				return value;
			},
			set(value) {
				Object.defineProperty(this, "toString", {
					value,
					configurable: true,
					writable: true
				});
			}
		});
	}
};
const $ZodError = /* @__PURE__ */ $constructor("$ZodError", initializer$1);
/** Get-or-create `obj[key]` as an own data property. A path segment naming an inherited member
* ("toString", "constructor") would otherwise read through to the prototype, and assigning
* "__proto__" would hit the setter instead of creating a key. */
function node(obj, key, make) {
	if (!Object.prototype.hasOwnProperty.call(obj, key)) {
		if (key === "__proto__") Object.defineProperty(obj, key, {
			value: make(),
			writable: true,
			enumerable: true,
			configurable: true
		});
		else obj[key] = make();
	}
	return obj[key];
}
function flattenError(error, mapper = (issue) => issue.message) {
	const fieldErrors = {};
	const formErrors = [];
	for (const sub of error.issues) if (sub.path.length > 0) node(fieldErrors, sub.path[0], () => []).push(mapper(sub));
	else formErrors.push(mapper(sub));
	return {
		formErrors,
		fieldErrors
	};
}
function formatError(error, mapper = (issue) => issue.message) {
	const fieldErrors = { _errors: [] };
	const processError = (error, path = []) => {
		for (const issue of error.issues) if (issue.code === "invalid_union" && issue.errors.length) issue.errors.map((issues) => processError({ issues }, [...path, ...issue.path]));
		else if (issue.code === "invalid_key") processError({ issues: issue.issues }, [...path, ...issue.path]);
		else if (issue.code === "invalid_element") processError({ issues: issue.issues }, [...path, ...issue.path]);
		else {
			const fullpath = [...path, ...issue.path];
			if (fullpath.length === 0) fieldErrors._errors.push(mapper(issue));
			else {
				let curr = fieldErrors;
				let i = 0;
				while (i < fullpath.length) {
					const el = fullpath[i];
					const terminal = i === fullpath.length - 1;
					if (el === "_errors") {
						if (terminal) curr._errors.push(mapper(issue));
						i++;
						continue;
					}
					if (!Object.prototype.hasOwnProperty.call(curr, el)) Object.defineProperty(curr, el, {
						value: { _errors: [] },
						enumerable: true,
						writable: true,
						configurable: true
					});
					const node = curr[el];
					if (terminal) node._errors.push(mapper(issue));
					curr = node;
					i++;
				}
			}
		}
	};
	processError(error);
	return fieldErrors;
}
/** Format a ZodError as a human-readable string in the following form.
*
* From
*
* ```ts
* ZodError {
*   issues: [
*     {
*       expected: 'string',
*       code: 'invalid_type',
*       path: [ 'username' ],
*       message: 'Invalid input: expected string'
*     },
*     {
*       expected: 'number',
*       code: 'invalid_type',
*       path: [ 'favoriteNumbers', 1 ],
*       message: 'Invalid input: expected number'
*     }
*   ];
* }
* ```
*
* to
*
* ```
* username
*   ✖ Expected number, received string at "username
* favoriteNumbers[0]
*   ✖ Invalid input: expected number
* ```
*/
function toDotPath(_path) {
	const segs = [];
	const path = _path.map((seg) => typeof seg === "object" ? seg.key : seg);
	for (const seg of path) if (typeof seg === "number") segs.push(`[${seg}]`);
	else if (typeof seg === "symbol") segs.push(`[${JSON.stringify(String(seg))}]`);
	else if (/[^\w$]/.test(seg)) segs.push(`[${JSON.stringify(seg)}]`);
	else {
		if (segs.length) segs.push(".");
		segs.push(seg);
	}
	return segs.join("");
}
function prettifyError(error) {
	const lines = [];
	const issues = [...error.issues].sort((a, b) => (a.path ?? []).length - (b.path ?? []).length);
	for (const issue of issues) {
		lines.push(`✖ ${issue.message}`);
		if (issue.path?.length) lines.push(`  → at ${toDotPath(issue.path)}`);
	}
	return lines.join("\n");
}
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/parse.js
function finalizeParams(callee, params) {
	return {
		callee: params?.callee ?? callee,
		Err: params?.Err
	};
}
const _parse = (_Err) => {
	const fn = (schema, value, _ctx, _params) => {
		const ctx = _ctx ? {
			..._ctx,
			async: false
		} : { async: false };
		const result = schema._zod.run({
			value,
			issues: []
		}, ctx);
		if (result instanceof Promise) throw new $ZodAsyncError();
		if (result.issues.length) {
			const e = new ((_params?.Err) ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
			captureStackTrace(e, _params?.callee ?? fn);
			throw e;
		}
		return result.value;
	};
	return fn;
};
const _parseAsync = (_Err) => {
	const fn = async (schema, value, _ctx, params) => {
		const ctx = _ctx ? {
			..._ctx,
			async: true
		} : { async: true };
		let result = schema._zod.run({
			value,
			issues: []
		}, ctx);
		if (result instanceof Promise) result = await result;
		if (result.issues.length) {
			const e = new ((params?.Err) ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
			captureStackTrace(e, params?.callee ?? fn);
			throw e;
		}
		return result.value;
	};
	return fn;
};
const _safeParse = (_Err) => (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		async: false
	} : { async: false };
	const result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) throw new $ZodAsyncError();
	return result.issues.length ? failure(_Err, result.issues, ctx) : {
		success: true,
		data: result.value
	};
};
function failure(Err, issues, ctx) {
	let error;
	return {
		success: false,
		get error() {
			if (!error) {
				error = new Err(issues.map((iss) => finalizeIssue(iss, ctx, config())));
				issues = void 0;
				ctx = void 0;
			}
			return error;
		},
		set error(e) {
			error = e;
			issues = void 0;
			ctx = void 0;
		}
	};
}
const _safeParseAsync = (_Err) => async (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		async: true
	} : { async: true };
	let result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) result = await result;
	return result.issues.length ? failure(_Err, result.issues, ctx) : {
		success: true,
		data: result.value
	};
};
const COMPILE_INVALID = /* @__PURE__ */ Symbol.for("zod.compile.invalid");
const COMPILE_FALLBACK = /* @__PURE__ */ Symbol.for("zod.compile.fallback");
const validate = ((schema, value, _ctx) => {
	const validator = schema._zod.bag.validator;
	if (validator !== void 0) {
		if (validator(value) !== COMPILE_INVALID) return true;
		if (validator.definite === true && _ctx === void 0) return false;
	}
	return validateFallback(schema, value, _ctx);
});
function validateFallback(schema, value, _ctx) {
	const ctx = _ctx ? {
		..._ctx,
		async: false,
		abortEarly: true
	} : {
		async: false,
		abortEarly: true
	};
	const fallbackRun = schema._zod.bag.fallbackRun;
	let result;
	if (fallbackRun) {
		ctx[COMPILE_FALLBACK] = true;
		result = fallbackRun({
			value,
			issues: []
		}, ctx);
	} else result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) throw new $ZodAsyncError();
	return result.issues.length === 0;
}
const validateAsync$1 = async (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		async: true,
		abortEarly: true
	} : {
		async: true,
		abortEarly: true
	};
	let result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) result = await result;
	return result.issues.length === 0;
};
const _encode = (_Err) => {
	const parse = _parse(_Err);
	const fn = (schema, value, _ctx, _params) => {
		const ctx = _ctx ? {
			..._ctx,
			direction: "backward"
		} : { direction: "backward" };
		return parse(schema, value, ctx, finalizeParams(fn, _params));
	};
	return fn;
};
const _decode = (_Err) => {
	const parse = _parse(_Err);
	const fn = (schema, value, _ctx, _params) => {
		return parse(schema, value, _ctx, finalizeParams(fn, _params));
	};
	return fn;
};
const _encodeAsync = (_Err) => {
	const parseAsync = _parseAsync(_Err);
	const fn = async (schema, value, _ctx, _params) => {
		const ctx = _ctx ? {
			..._ctx,
			direction: "backward"
		} : { direction: "backward" };
		return await parseAsync(schema, value, ctx, finalizeParams(fn, _params));
	};
	return fn;
};
const _decodeAsync = (_Err) => {
	const parseAsync = _parseAsync(_Err);
	const fn = async (schema, value, _ctx, _params) => {
		return await parseAsync(schema, value, _ctx, finalizeParams(fn, _params));
	};
	return fn;
};
const _safeEncode = (_Err) => (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		direction: "backward"
	} : { direction: "backward" };
	return _safeParse(_Err)(schema, value, ctx);
};
const _safeDecode = (_Err) => (schema, value, _ctx) => {
	return _safeParse(_Err)(schema, value, _ctx);
};
const _safeEncodeAsync = (_Err) => async (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		direction: "backward"
	} : { direction: "backward" };
	return _safeParseAsync(_Err)(schema, value, ctx);
};
const _safeDecodeAsync = (_Err) => async (schema, value, _ctx) => {
	return _safeParseAsync(_Err)(schema, value, _ctx);
};
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/regexes.js
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link cuid2} instead.
* See https://github.com/paralleldrive/cuid.
*/
const cuid = /^[cC][0-9a-z]{6,}$/;
const cuid2 = /^[0-9a-z]+$/;
const ulid = /^[0-7][0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{25}$/;
const xid = /^[0-9a-vA-V]{20}$/;
const ksuid = /^[A-Za-z0-9]{27}$/;
const nanoid = /^[a-zA-Z0-9_-]{21}$/;
function nanoidOfLength(length) {
	return new RegExp(`^[a-zA-Z0-9_-]{${length}}$`);
}
/** ISO 8601-1 duration regex. Does not support the 8601-2 extensions like negative durations or fractional/negative components. */
const duration = /^P(?:(\d+W)|(?!.*W)(?=\d|T\d)(\d+Y)?(\d+M)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+([.,]\d+)?S)?)?)$/;
/** A regex for any UUID-like identifier: 8-4-4-4-12 hex pattern */
const guid = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;
/** Returns a regex for validating an RFC 9562/4122 UUID.
*
* @param version Optionally specify a version 1-8. If no version is specified, all versions are supported. */
const uuid$1 = (version) => {
	if (!version) return /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;
	return new RegExp(`^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-${version}[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12})$`);
};
/** Practical email validation */
const email$1 = /^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;
const _emoji$1 = `^(?=[\\s\\S]*[\\p{Extended_Pictographic}\\p{Regional_Indicator}\\u20E3])[\\p{Extended_Pictographic}\\p{Emoji_Component}]+$`;
function emoji() {
	return new RegExp(_emoji$1, "u");
}
const ipv4 = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/;
const ipv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$/;
const cidrv4 = /^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/([0-9]|[1-2][0-9]|3[0-2])$/;
const cidrv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/;
const base64$1 = /^$|^(?:[0-9a-zA-Z+/]{4})*(?:(?:[0-9a-zA-Z+/]{2}==)|(?:[0-9a-zA-Z+/]{3}=))?$/;
const base64url = /^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2,3})?$/;
const httpProtocol = /^https?$/;
const e164 = /^\+[1-9]\d{6,14}$/;
const dateSource = `(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))`;
/** Anchors a pattern source. The interpolation lives here rather than at the call site because
* esbuild will not drop a `@__PURE__` call whose own argument interpolates a variable, but it
* will drop `anchor(dateSource)`. Keeping it inline pinned `date` into every bundle. */
function anchor(source) {
	return new RegExp(`^${source}$`);
}
const date = /*@__PURE__*/ anchor(dateSource);
function timeSource(args) {
	const hhmm = `(?:[01]\\d|2[0-3]):[0-5]\\d`;
	return typeof args.precision === "number" ? args.precision === -1 ? `${hhmm}` : args.precision === 0 ? `${hhmm}:[0-5]\\d` : `${hhmm}:[0-5]\\d\\.\\d{${args.precision}}` : args.seconds ? `${hhmm}:[0-5]\\d(?:\\.\\d+)?` : `${hhmm}(?::[0-5]\\d(?:\\.\\d+)?)?`;
}
function time(args) {
	return new RegExp(`^${timeSource(args)}$`);
}
function datetime$1(args) {
	const opts = ["Z"];
	if (args.offset) opts.push(`([+-](?:[01]\\d|2[0-3]):[0-5]\\d)`);
	const qualified = `${timeSource({
		precision: args.precision,
		seconds: true
	})}(?:${opts.join("|")})`;
	const timeRegex = args.local ? `${qualified}|${timeSource({ precision: args.precision })}` : qualified;
	return new RegExp(`^${dateSource}T(?:${timeRegex})$`);
}
const anyString = /^[\s\S]{0,}$/;
const integer = /^-?\d+$/;
const number$1 = /^-?\d+(?:\.\d+)?$/;
const boolean$1 = /^(?:true|false)$/i;
const lowercase = /^[^A-Z]*$/;
const uppercase = /^[^a-z]*$/;
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/checks.js
const $ZodCheck = /*@__PURE__*/ $constructor("$ZodCheck", (inst, def) => {
	var _a;
	inst._zod ?? (inst._zod = {});
	inst._zod.def = def;
	(_a = inst._zod).onattach ?? (_a.onattach = []);
});
/** Default `when` for length-based checks: run only on non-nullish values with a `length`. */
const _whenHasLength = (payload) => {
	const val = payload.value;
	return !nullish(val) && val.length !== void 0;
};
const numericOriginMap = {
	number: "number",
	bigint: "bigint",
	object: "date"
};
const $ZodCheckLessThan = /*@__PURE__*/ $constructor("$ZodCheckLessThan", (inst, def) => {
	$ZodCheck.init(inst, def);
	const origin = numericOriginMap[typeof def.value];
	inst._zod.check = (payload) => {
		if (def.inclusive ? payload.value <= def.value : payload.value < def.value) return;
		payload.issues.push({
			origin: numericOriginMap[typeof payload.value] ?? origin,
			code: "too_big",
			maximum: typeof def.value === "object" ? def.value.getTime() : def.value,
			input: payload.value,
			inclusive: def.inclusive,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckGreaterThan = /*@__PURE__*/ $constructor("$ZodCheckGreaterThan", (inst, def) => {
	$ZodCheck.init(inst, def);
	const origin = numericOriginMap[typeof def.value];
	inst._zod.check = (payload) => {
		if (def.inclusive ? payload.value >= def.value : payload.value > def.value) return;
		payload.issues.push({
			origin: numericOriginMap[typeof payload.value] ?? origin,
			code: "too_small",
			minimum: typeof def.value === "object" ? def.value.getTime() : def.value,
			input: payload.value,
			inclusive: def.inclusive,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckMultipleOf = /*@__PURE__*/ $constructor("$ZodCheckMultipleOf", (inst, def) => {
	$ZodCheck.init(inst, def);
	inst._zod.check = (payload) => {
		if (typeof payload.value !== typeof def.value) throw new Error("Cannot mix number and bigint in multiple_of check.");
		if (typeof payload.value === "bigint" ? def.value !== BigInt(0) && payload.value % def.value === BigInt(0) : floatSafeRemainder(payload.value, def.value) === 0) return;
		payload.issues.push({
			origin: typeof payload.value,
			code: "not_multiple_of",
			divisor: def.value,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckNumberFormat = /*@__PURE__*/ $constructor("$ZodCheckNumberFormat", (inst, def) => {
	$ZodCheck.init(inst, def);
	def.format = def.format || "float64";
	const isInt = def.format?.includes("int");
	const origin = isInt ? "int" : "number";
	const [minimum, maximum] = NUMBER_FORMAT_RANGES[def.format];
	inst._zod.check = (payload) => {
		const input = payload.value;
		if (isInt) {
			if (!Number.isInteger(input)) {
				payload.issues.push({
					expected: origin,
					format: def.format,
					code: "invalid_type",
					continue: false,
					input,
					inst
				});
				return;
			}
			if (!Number.isSafeInteger(input)) {
				if (input > 0) payload.issues.push({
					input,
					code: "too_big",
					maximum: Number.MAX_SAFE_INTEGER,
					note: "Integers must be within the safe integer range.",
					inst,
					origin,
					inclusive: true,
					continue: !def.abort
				});
				else payload.issues.push({
					input,
					code: "too_small",
					minimum: Number.MIN_SAFE_INTEGER,
					note: "Integers must be within the safe integer range.",
					inst,
					origin,
					inclusive: true,
					continue: !def.abort
				});
				return;
			}
		}
		if (input < minimum) payload.issues.push({
			origin: "number",
			input,
			code: "too_small",
			minimum,
			inclusive: true,
			inst,
			continue: !def.abort
		});
		if (input > maximum) payload.issues.push({
			origin: "number",
			input,
			code: "too_big",
			maximum,
			inclusive: true,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckMaxLength = /*@__PURE__*/ $constructor("$ZodCheckMaxLength", (inst, def) => {
	var _a;
	$ZodCheck.init(inst, def);
	(_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
	inst._zod.check = (payload) => {
		const input = payload.value;
		const units = input.length;
		if ((typeof input === "string" && units > def.maximum ? codePointLength(input) : units) <= def.maximum) return;
		const origin = getLengthableOrigin(input);
		payload.issues.push({
			origin,
			code: "too_big",
			maximum: def.maximum,
			inclusive: true,
			input,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckMinLength = /*@__PURE__*/ $constructor("$ZodCheckMinLength", (inst, def) => {
	var _a;
	$ZodCheck.init(inst, def);
	(_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
	inst._zod.check = (payload) => {
		const input = payload.value;
		const units = input.length;
		if ((typeof input === "string" && units >= def.minimum && units < def.minimum * 2 ? codePointLength(input) : units) >= def.minimum) return;
		const origin = getLengthableOrigin(input);
		payload.issues.push({
			origin,
			code: "too_small",
			minimum: def.minimum,
			inclusive: true,
			input,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckLengthEquals = /*@__PURE__*/ $constructor("$ZodCheckLengthEquals", (inst, def) => {
	var _a;
	$ZodCheck.init(inst, def);
	(_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
	inst._zod.check = (payload) => {
		const input = payload.value;
		const units = input.length;
		const length = typeof input === "string" && units >= def.length && units <= def.length * 2 ? codePointLength(input) : units;
		if (length === def.length) return;
		const origin = getLengthableOrigin(input);
		const tooBig = length > def.length;
		payload.issues.push({
			origin,
			...tooBig ? {
				code: "too_big",
				maximum: def.length
			} : {
				code: "too_small",
				minimum: def.length
			},
			inclusive: true,
			exact: true,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckStringFormat = /*@__PURE__*/ $constructor("$ZodCheckStringFormat", (inst, def) => {
	var _a, _b;
	$ZodCheck.init(inst, def);
	if (def.pattern) (_a = inst._zod).check ?? (_a.check = (payload) => {
		def.pattern.lastIndex = 0;
		if (def.pattern.test(payload.value)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: def.format,
			input: payload.value,
			...def.pattern ? { pattern: def.pattern.toString() } : {},
			inst,
			continue: !def.abort
		});
	});
	else (_b = inst._zod).check ?? (_b.check = () => {});
});
const $ZodCheckRegex = /*@__PURE__*/ $constructor("$ZodCheckRegex", (inst, def) => {
	$ZodCheckStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		def.pattern.lastIndex = 0;
		if (def.pattern.test(payload.value)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "regex",
			input: payload.value,
			pattern: def.pattern.toString(),
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckLowerCase = /*@__PURE__*/ $constructor("$ZodCheckLowerCase", (inst, def) => {
	def.pattern ?? (def.pattern = lowercase);
	$ZodCheckStringFormat.init(inst, def);
});
const $ZodCheckUpperCase = /*@__PURE__*/ $constructor("$ZodCheckUpperCase", (inst, def) => {
	def.pattern ?? (def.pattern = uppercase);
	$ZodCheckStringFormat.init(inst, def);
});
const $ZodCheckIncludes = /*@__PURE__*/ $constructor("$ZodCheckIncludes", (inst, def) => {
	$ZodCheck.init(inst, def);
	const escapedRegex = escapeRegex(def.includes);
	def.pattern = new RegExp(typeof def.position === "number" ? `^.{${def.position},}${escapedRegex}` : escapedRegex);
	inst._zod.check = (payload) => {
		if (payload.value.includes(def.includes, def.position)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "includes",
			includes: def.includes,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckStartsWith = /*@__PURE__*/ $constructor("$ZodCheckStartsWith", (inst, def) => {
	$ZodCheck.init(inst, def);
	const pattern = new RegExp(`^${escapeRegex(def.prefix)}.*`);
	def.pattern ?? (def.pattern = pattern);
	inst._zod.check = (payload) => {
		if (payload.value.startsWith(def.prefix)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "starts_with",
			prefix: def.prefix,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckEndsWith = /*@__PURE__*/ $constructor("$ZodCheckEndsWith", (inst, def) => {
	$ZodCheck.init(inst, def);
	const pattern = new RegExp(`.*${escapeRegex(def.suffix)}$`);
	def.pattern ?? (def.pattern = pattern);
	inst._zod.check = (payload) => {
		if (payload.value.endsWith(def.suffix)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "ends_with",
			suffix: def.suffix,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckOverwrite = /*@__PURE__*/ $constructor("$ZodCheckOverwrite", (inst, def) => {
	$ZodCheck.init(inst, def);
	inst._zod.check = (payload) => {
		payload.value = def.tx(payload.value);
	};
});
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/doc.js
var Doc = class {
	constructor(args = [], closed = {}) {
		this.content = [];
		this.indent = 0;
		this.args = args;
		this.closed = closed;
	}
	indented(fn) {
		this.indent += 1;
		try {
			fn(this);
		} finally {
			this.indent -= 1;
		}
	}
	write(arg) {
		if (typeof arg === "function") {
			arg(this, { execution: "sync" });
			arg(this, { execution: "async" });
			return;
		}
		const lines = arg.split("\n").filter((x) => x);
		const minIndent = Math.min(...lines.map((x) => x.length - x.trimStart().length));
		const dedented = lines.map((x) => x.slice(minIndent)).map((x) => " ".repeat(this.indent * 2) + x);
		for (const line of dedented) this.content.push(line);
	}
	compile() {
		const F = Function;
		const content = this?.content ?? [``];
		return new F(...Object.keys(this.closed), `return function (${this.args.join(", ")}) {\n${content.join("\n")}\n};`)(...Object.values(this.closed));
	}
};
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/versions.js
const version = {
	major: 4,
	minor: 6,
	patch: 7
};
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/schemas.js
const $ZodType = /*@__PURE__*/ $constructor("$ZodType", (inst, def) => {
	var _a;
	inst ?? (inst = {});
	inst._zod.def = def;
	inst._zod.bag = inst._zod.bag || {};
	inst._zod.version = version;
	const defChecks = inst._zod.def.checks;
	const checks = inst._zod.traits.has("$ZodCheck") ? [inst, ...defChecks ?? []] : defChecks?.length ? [...defChecks] : [];
	for (const ch of checks) for (const fn of ch._zod.onattach) fn(inst);
	if (checks.length === 0) {
		(_a = inst._zod).deferred ?? (_a.deferred = []);
		inst._zod.deferred?.push(() => {
			inst._zod.run = inst._zod.parse;
		});
	} else {
		const runChecks = (payload, checks, ctx) => {
			if (payload.memo) return payload;
			let isAborted = aborted(payload);
			let asyncResult;
			for (const ch of checks) {
				if (ch._zod.def.when) {
					if (explicitlyAborted(payload)) continue;
					if (!ch._zod.def.when(payload)) continue;
				} else if (isAborted) continue;
				const currLen = payload.issues.length;
				const _ = ch._zod.check(payload);
				if (_ instanceof Promise && ctx?.async === false) throw new $ZodAsyncError();
				if (asyncResult || _ instanceof Promise) asyncResult = (asyncResult ?? Promise.resolve()).then(async () => {
					await _;
					if (payload.issues.length === currLen) return;
					attachSchema(payload.issues, currLen, inst);
					if (!isAborted) isAborted = aborted(payload, currLen);
				});
				else {
					if (payload.issues.length === currLen) continue;
					attachSchema(payload.issues, currLen, inst);
					if (!isAborted) isAborted = aborted(payload, currLen);
				}
			}
			if (asyncResult) return asyncResult.then(() => {
				return payload;
			});
			return payload;
		};
		const handleCanaryResult = (canary, payload, ctx) => {
			if (aborted(canary)) {
				canary.aborted = true;
				return canary;
			}
			const checkResult = runChecks(payload, checks, ctx);
			if (checkResult instanceof Promise) {
				if (ctx.async === false) throw new $ZodAsyncError();
				return checkResult.then((checkResult) => inst._zod.parse(checkResult, ctx));
			}
			return inst._zod.parse(checkResult, ctx);
		};
		inst._zod.run = (payload, ctx) => {
			if (ctx.skipChecks) return inst._zod.parse(payload, ctx);
			if (ctx.direction === "backward") {
				const canary = inst._zod.parse({
					value: payload.value,
					issues: []
				}, {
					...ctx,
					skipChecks: true
				});
				if (canary instanceof Promise) return canary.then((canary) => {
					return handleCanaryResult(canary, payload, ctx);
				});
				return handleCanaryResult(canary, payload, ctx);
			}
			const result = inst._zod.parse(payload, ctx);
			if (result instanceof Promise) {
				if (ctx.async === false) throw new $ZodAsyncError();
				return result.then((result) => runChecks(result, checks, ctx));
			}
			return runChecks(result, checks, ctx);
		};
	}
}, {
	get "~standard"() {
		return hide(this, "~standard", standardProps(this));
	},
	set "~standard"(value) {
		own(this, "~standard", value);
	}
});
/** The Standard Schema surface for `inst`. Shared so wrappers can extend it without forcing it. */
const toStandardResult = (r, ctx) => r.issues.length ? { issues: r.issues.map((iss) => finalizeIssue(iss, ctx, config())) } : { value: r.value };
async function validateAsync(inst, value) {
	const ctx = { async: true };
	return toStandardResult(await inst._zod.run({
		value,
		issues: []
	}, ctx), ctx);
}
function standardProps(inst) {
	return {
		validate: (value) => {
			const ctx = { async: false };
			try {
				const r = inst._zod.run({
					value,
					issues: []
				}, ctx);
				if (!(r instanceof Promise)) return toStandardResult(r, ctx);
			} catch (_) {}
			return validateAsync(inst, value);
		},
		vendor: "zod",
		version: 1
	};
}
const $ZodString = /*@__PURE__*/ $constructor("$ZodString", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.pattern = def.pattern ?? anyString;
	inst._zod.parse = (payload, _) => {
		if (def.coerce) try {
			payload.value = String(payload.value);
		} catch (_) {}
		if (typeof payload.value === "string") return payload;
		payload.issues.push({
			expected: "string",
			code: "invalid_type",
			input: payload.value,
			inst
		});
		return payload;
	};
});
const $ZodStringFormat = /*@__PURE__*/ $constructor("$ZodStringFormat", (inst, def) => {
	$ZodCheckStringFormat.init(inst, def);
	$ZodString.init(inst, def);
});
const $ZodGUID = /*@__PURE__*/ $constructor("$ZodGUID", (inst, def) => {
	def.pattern ?? (def.pattern = guid);
	$ZodStringFormat.init(inst, def);
});
const $ZodUUID = /*@__PURE__*/ $constructor("$ZodUUID", (inst, def) => {
	if (def.version) {
		const v = {
			v1: 1,
			v2: 2,
			v3: 3,
			v4: 4,
			v5: 5,
			v6: 6,
			v7: 7,
			v8: 8
		}[def.version];
		if (v === void 0) throw new Error(`Invalid UUID version: "${def.version}"`);
		def.pattern ?? (def.pattern = uuid$1(v));
	} else def.pattern ?? (def.pattern = uuid$1());
	$ZodStringFormat.init(inst, def);
});
const $ZodEmail = /*@__PURE__*/ $constructor("$ZodEmail", (inst, def) => {
	def.pattern ?? (def.pattern = email$1);
	$ZodStringFormat.init(inst, def);
});
function canParseURL(input) {
	try {
		if (typeof URL !== "undefined" && typeof URL.canParse === "function") return URL.canParse(input);
		new URL(input);
		return true;
	} catch {
		return false;
	}
}
function validateURL(trimmed, def) {
	if (!("normalize" in def) && !("hostname" in def) && !("protocol" in def)) return canParseURL(trimmed) || 2;
	return parseURLObject(trimmed, def);
}
/** Parses a URL while preserving the non-normalizing HTTP guard. */
function parseURLObject(trimmed, def) {
	if (!def.normalize && def.protocol?.source === httpProtocol.source && !/^https?:\/\//i.test(trimmed)) return 1;
	try {
		if (typeof URL !== "undefined") {
			const URLStatic = URL;
			if (typeof URLStatic.parse === "function") return URLStatic.parse(trimmed) ?? 2;
		}
		return new URL(trimmed);
	} catch {
		return 2;
	}
}
const asciiTabOrNewline = /[\t\n\r]/g;
/** The URL parser deletes every ASCII tab, LF and CR from its input before it parses, so `new URL("https://exa\nmple.com")` reports on `example.com`. Applying the same deletion to the returned value closes the half of that divergence which can move the host; the parser's other rewrite, stripping C0 controls at the edges, cannot. */
function stripTabAndNewline(value) {
	return value.replace(asciiTabOrNewline, "");
}
function urlHostnameOk(url, hostname) {
	hostname.lastIndex = 0;
	return hostname.test(url.hostname);
}
function urlProtocolOk(url, protocol) {
	protocol.lastIndex = 0;
	return protocol.test(url.protocol.endsWith(":") ? url.protocol.slice(0, -1) : url.protocol);
}
const $ZodURL = /*@__PURE__*/ $constructor("$ZodURL", (inst, def) => {
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		try {
			const trimmed = payload.value.trim();
			const url = validateURL(trimmed, def);
			if (url === 1) {
				payload.issues.push({
					code: "invalid_format",
					format: "url",
					note: "Invalid URL format",
					input: payload.value,
					inst,
					continue: !def.abort
				});
				return;
			}
			if (url === 2) {
				payload.issues.push({
					code: "invalid_format",
					format: "url",
					input: payload.value,
					inst,
					continue: !def.abort
				});
				return;
			}
			if (url === true) {
				payload.value = stripTabAndNewline(trimmed);
				return;
			}
			if (def.hostname && !urlHostnameOk(url, def.hostname)) payload.issues.push({
				code: "invalid_format",
				format: "url",
				note: "Invalid hostname",
				pattern: def.hostname.source,
				input: payload.value,
				inst,
				continue: !def.abort
			});
			if (def.protocol && !urlProtocolOk(url, def.protocol)) payload.issues.push({
				code: "invalid_format",
				format: "url",
				note: "Invalid protocol",
				pattern: def.protocol.source,
				input: payload.value,
				inst,
				continue: !def.abort
			});
			payload.value = def.normalize ? url.href : stripTabAndNewline(trimmed);
			return;
		} catch (_) {
			payload.issues.push({
				code: "invalid_format",
				format: "url",
				input: payload.value,
				inst,
				continue: !def.abort
			});
		}
	};
});
const $ZodEmoji = /*@__PURE__*/ $constructor("$ZodEmoji", (inst, def) => {
	def.pattern ?? (def.pattern = emoji());
	$ZodStringFormat.init(inst, def);
});
const $ZodNanoID = /*@__PURE__*/ $constructor("$ZodNanoID", (inst, def) => {
	if (def.length !== void 0 && (!Number.isInteger(def.length) || def.length < 1)) throw new Error(`Invalid nanoid length: ${def.length}`);
	def.pattern ?? (def.pattern = def.length === void 0 ? nanoid : nanoidOfLength(def.length));
	$ZodStringFormat.init(inst, def);
});
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link $ZodCUID2} instead.
* See https://github.com/paralleldrive/cuid.
*/
const $ZodCUID = /*@__PURE__*/ $constructor("$ZodCUID", (inst, def) => {
	def.pattern ?? (def.pattern = cuid);
	$ZodStringFormat.init(inst, def);
});
const $ZodCUID2 = /*@__PURE__*/ $constructor("$ZodCUID2", (inst, def) => {
	def.pattern ?? (def.pattern = cuid2);
	$ZodStringFormat.init(inst, def);
});
const $ZodULID = /*@__PURE__*/ $constructor("$ZodULID", (inst, def) => {
	def.pattern ?? (def.pattern = ulid);
	$ZodStringFormat.init(inst, def);
});
const $ZodXID = /*@__PURE__*/ $constructor("$ZodXID", (inst, def) => {
	def.pattern ?? (def.pattern = xid);
	$ZodStringFormat.init(inst, def);
});
const $ZodKSUID = /*@__PURE__*/ $constructor("$ZodKSUID", (inst, def) => {
	def.pattern ?? (def.pattern = ksuid);
	$ZodStringFormat.init(inst, def);
});
const $ZodISODateTime = /*@__PURE__*/ $constructor("$ZodISODateTime", (inst, def) => {
	def.pattern ?? (def.pattern = datetime$1(def));
	$ZodStringFormat.init(inst, def);
});
const $ZodISODate = /*@__PURE__*/ $constructor("$ZodISODate", (inst, def) => {
	def.pattern ?? (def.pattern = date);
	$ZodStringFormat.init(inst, def);
});
const $ZodISOTime = /*@__PURE__*/ $constructor("$ZodISOTime", (inst, def) => {
	def.pattern ?? (def.pattern = time(def));
	$ZodStringFormat.init(inst, def);
});
const $ZodISODuration = /*@__PURE__*/ $constructor("$ZodISODuration", (inst, def) => {
	def.pattern ?? (def.pattern = duration);
	$ZodStringFormat.init(inst, def);
});
const $ZodIPv4 = /*@__PURE__*/ $constructor("$ZodIPv4", (inst, def) => {
	def.pattern ?? (def.pattern = ipv4);
	$ZodStringFormat.init(inst, def);
});
/** An IPv6 address is written with hex digits, colons and dots, and nothing else. The guard is what makes the check below an IPv6 check: `new URL("http://[...]")` parses an authority, not an address, so `@` and `\` re-delimit it and `"::@1\\"` validates against the host `0.0.0.1`. The URL parser also deletes ASCII tab, LF and CR rather than failing, which is how `"::1\n"` validated as `::1`. */
const ipv6Alphabet = /^[0-9a-fA-F:.]+$/;
function isValidIPv6(value) {
	if (!ipv6Alphabet.test(value)) return false;
	return canParseURL(`http://[${value}]`);
}
const $ZodIPv6 = /*@__PURE__*/ $constructor("$ZodIPv6", (inst, def) => {
	def.pattern ?? (def.pattern = ipv6);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (!isValidIPv6(payload.value)) payload.issues.push({
			code: "invalid_format",
			format: "ipv6",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCIDRv4 = /*@__PURE__*/ $constructor("$ZodCIDRv4", (inst, def) => {
	def.pattern ?? (def.pattern = cidrv4);
	$ZodStringFormat.init(inst, def);
});
function isValidCIDRv6(value) {
	const parts = value.split("/");
	if (parts.length !== 2) return false;
	const [address, prefix] = parts;
	if (!prefix) return false;
	const prefixNum = Number(prefix);
	if (`${prefixNum}` !== prefix) return false;
	if (prefixNum < 0 || prefixNum > 128) return false;
	return isValidIPv6(address);
}
const $ZodCIDRv6 = /*@__PURE__*/ $constructor("$ZodCIDRv6", (inst, def) => {
	def.pattern ?? (def.pattern = cidrv6);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (!isValidCIDRv6(payload.value)) payload.issues.push({
			code: "invalid_format",
			format: "cidrv6",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
function isValidBase64(data) {
	if (data === "") return true;
	if (/\s/.test(data)) return false;
	if (data.length % 4 !== 0) return false;
	try {
		atob(data);
		return true;
	} catch {
		return false;
	}
}
const base64Charset = /^[0-9a-zA-Z+/]*={0,2}$/;
const $ZodBase64 = /*@__PURE__*/ $constructor("$ZodBase64", (inst, def) => {
	def.pattern ?? (def.pattern = base64Charset);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (isValidBase64(payload.value)) return;
		payload.issues.push({
			code: "invalid_format",
			format: "base64",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
const base64urlCharset = /^[A-Za-z0-9_-]*$/;
function isValidBase64URL(data) {
	if (!base64urlCharset.test(data)) return false;
	const base64 = data.replace(/[-_]/g, (c) => c === "-" ? "+" : "/");
	return isValidBase64(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
}
const $ZodBase64URL = /*@__PURE__*/ $constructor("$ZodBase64URL", (inst, def) => {
	def.pattern ?? (def.pattern = base64urlCharset);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (isValidBase64URL(payload.value)) return;
		payload.issues.push({
			code: "invalid_format",
			format: "base64url",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodE164 = /*@__PURE__*/ $constructor("$ZodE164", (inst, def) => {
	def.pattern ?? (def.pattern = e164);
	$ZodStringFormat.init(inst, def);
});
function isValidJWT(token, algorithm = null) {
	try {
		const tokensParts = token.split(".");
		if (tokensParts.length !== 3) return false;
		const [header] = tokensParts;
		if (!header) return false;
		const parsedHeader = JSON.parse(atob(header));
		if ("typ" in parsedHeader && parsedHeader?.typ !== "JWT") return false;
		if (!parsedHeader.alg) return false;
		if (algorithm && (!("alg" in parsedHeader) || parsedHeader.alg !== algorithm)) return false;
		return true;
	} catch {
		return false;
	}
}
const $ZodJWT = /*@__PURE__*/ $constructor("$ZodJWT", (inst, def) => {
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (isValidJWT(payload.value, def.alg)) return;
		payload.issues.push({
			code: "invalid_format",
			format: "jwt",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodNumber = /*@__PURE__*/ $constructor("$ZodNumber", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.pattern = number$1;
	inst._zod.parse = (payload, _ctx) => {
		if (def.coerce) try {
			payload.value = Number(payload.value);
		} catch (_) {}
		const input = payload.value;
		if (typeof input === "number" && !Number.isNaN(input) && Number.isFinite(input)) return payload;
		const received = typeof input === "number" ? Number.isNaN(input) ? "NaN" : !Number.isFinite(input) ? String(input) : void 0 : void 0;
		payload.issues.push({
			expected: "number",
			code: "invalid_type",
			input,
			inst,
			...received ? { received } : {}
		});
		return payload;
	};
});
const $ZodNumberFormat = /*@__PURE__*/ $constructor("$ZodNumberFormat", (inst, def) => {
	$ZodCheckNumberFormat.init(inst, def);
	$ZodNumber.init(inst, def);
});
const $ZodBoolean = /*@__PURE__*/ $constructor("$ZodBoolean", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.pattern = boolean$1;
	inst._zod.parse = (payload, _ctx) => {
		if (def.coerce) try {
			payload.value = Boolean(payload.value);
		} catch (_) {}
		const input = payload.value;
		if (typeof input === "boolean") return payload;
		payload.issues.push({
			expected: "boolean",
			code: "invalid_type",
			input,
			inst
		});
		return payload;
	};
});
const $ZodUnknown = /*@__PURE__*/ $constructor("$ZodUnknown", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.parse = (payload) => payload;
});
const $ZodNever = /*@__PURE__*/ $constructor("$ZodNever", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.parse = (payload, _ctx) => {
		payload.issues.push({
			expected: "never",
			code: "invalid_type",
			input: payload.value,
			inst
		});
		return payload;
	};
});
function capSize(inst, size) {
	const caps = sizeCaps(inst._zod.def.checks);
	if (!caps.length) return;
	const cap = Math.min(...caps.map((c) => c[0]));
	const parse = inst._zod.parse;
	inst._zod.parse = (payload, ctx) => {
		const n = size(payload.value);
		if (n > cap && !ctx?.skipChecks && ctx?.direction !== "backward") {
			for (const [max, ch] of sizeCaps(inst._zod.def.checks)) if (n > max && ch._zod.def.when(payload)) {
				const start = payload.issues.length;
				ch._zod.check(payload);
				payload.issues[start].continue = false;
				attachSchema(payload.issues, start, inst);
				return payload;
			}
		}
		return parse(payload, ctx);
	};
}
const arraySize = (input) => Array.isArray(input) ? input.length : -1;
function handleArrayResult(result, final, index) {
	if (result.issues.length) final.issues.push(...prefixIssues(index, result.issues));
	final.value[index] = result.value;
}
const $ZodArray = /*@__PURE__*/ $constructor("$ZodArray", (inst, def) => {
	$ZodType.init(inst, def);
	const memo = globalConfig.memoizer;
	memo?.attach(inst);
	inst._zod.parse = (payload, ctx) => {
		const input = payload.value;
		if (!Array.isArray(input)) {
			payload.issues.push({
				expected: "array",
				code: "invalid_type",
				input,
				inst
			});
			return payload;
		}
		payload.value = memo ? memo.alloc(inst, payload, Array(input.length), ctx) : Array(input.length);
		const proms = [];
		const abortEarly = ctx?.abortEarly;
		for (let i = 0; i < input.length; i++) {
			const item = input[i];
			const result = def.element._zod.run({
				value: item,
				issues: []
			}, ctx);
			if (result instanceof Promise) proms.push(result.then((result) => handleArrayResult(result, payload, i)));
			else {
				handleArrayResult(result, payload, i);
				if (abortEarly && result.issues.length !== 0 && aborted(result)) break;
			}
		}
		if (proms.length) return Promise.all(proms).then(() => payload);
		return payload;
	};
	capSize(inst, arraySize);
});
function handlePropertyResult(result, final, key, input, optin, optout) {
	const isPresent = key in input;
	const isOptionalOut = optout === "optional";
	if (!isPresent && isOptionalOut && optin === "optional") return;
	if (result.issues.length) {
		if (optin !== void 0 && isOptionalOut && !isPresent) return;
		final.issues.push(...prefixIssues(key, result.issues));
	}
	if (!isPresent && optin === void 0) {
		if (!result.issues.length) final.issues.push({
			code: "invalid_type",
			expected: "nonoptional",
			input: void 0,
			path: [key]
		});
		return;
	}
	if (result.value === void 0) {
		if (isPresent || optin === "defaulted" && !isOptionalOut) final.value[key] = void 0;
	} else final.value[key] = result.value;
}
const NO_SYMBOL_KEYS = [];
function normalizeDef(def) {
	const keys = Object.keys(def.shape);
	const ownSymbols = Object.getOwnPropertySymbols(def.shape);
	const symbolKeys = ownSymbols.length ? ownSymbols : NO_SYMBOL_KEYS;
	const allKeys = symbolKeys.length ? [...keys, ...symbolKeys] : keys;
	for (const k of allKeys) if (!def.shape?.[k]?._zod?.traits?.has("$ZodType")) throw new Error(`Invalid element at key "${String(k)}": expected a Zod schema`);
	const okeys = optionalKeys(def.shape);
	return {
		...def,
		allKeys,
		symbolKeys,
		keySet: new Set(keys),
		numKeys: keys.length,
		optionalKeys: new Set(okeys)
	};
}
function handleCatchall(proms, input, payload, ctx, def, inst, abortEarly) {
	const unrecognized = [];
	const keySet = def.keySet;
	const _catchall = def.catchall._zod;
	const t = _catchall.def.type;
	const optin = _catchall.optin;
	const optout = _catchall.optout;
	let seen = 0;
	for (const key in input) {
		if (abortEarly && payload.issues.length !== seen) {
			if (aborted(payload, seen)) break;
			seen = payload.issues.length;
		}
		if (keySet.has(key)) continue;
		if (key === "__proto__") {
			if (t === "never") unrecognized.push(key);
			continue;
		}
		if (t === "never") {
			unrecognized.push(key);
			continue;
		}
		const r = _catchall.run({
			value: input[key],
			issues: []
		}, ctx);
		if (r instanceof Promise) proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, optin, optout)));
		else handlePropertyResult(r, payload, key, input, optin, optout);
	}
	if (unrecognized.length) payload.issues.push({
		code: "unrecognized_keys",
		keys: unrecognized,
		input,
		inst,
		continue: true
	});
	if (!proms.length) return payload;
	return Promise.all(proms).then(() => {
		return payload;
	});
}
const $ZodObject = /*@__PURE__*/ $constructor("$ZodObject", (inst, def) => {
	$ZodType.init(inst, def);
	const desc = Object.getOwnPropertyDescriptor(def, "shape");
	const sh = desc?.get ? desc.get.raw : def.shape ?? {};
	if (sh) {
		const get = () => {
			const newSh = { ...sh };
			Object.defineProperty(def, "shape", { value: newSh });
			get.raw = newSh;
			return newSh;
		};
		get.raw = sh;
		Object.defineProperty(def, "shape", { get });
	}
	const _normalized = cached(() => normalizeDef(def));
	defineLazyInternal(inst, "propValues", (zod) => {
		const shape = zod.def.shape;
		const propValues = {};
		for (const key in shape) {
			const field = shape[key]._zod;
			if (field.values) {
				if (!Object.prototype.hasOwnProperty.call(propValues, key)) assignProp(propValues, key, /* @__PURE__ */ new Set());
				for (const v of field.values) propValues[key].add(v);
				if (field.optin !== void 0) propValues[key].add(void 0);
			}
		}
		return propValues;
	});
	const isObject$1 = isObject;
	const catchall = def.catchall;
	let value;
	const memo = globalConfig.memoizer;
	memo?.attach(inst);
	inst._zod.parse = (payload, ctx) => {
		value ?? (value = _normalized.value);
		const input = payload.value;
		if (!isObject$1(input)) {
			payload.issues.push({
				expected: "object",
				code: "invalid_type",
				input,
				inst
			});
			return payload;
		}
		payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
		const proms = [];
		const shape = value.shape;
		const abortEarly = ctx?.abortEarly;
		let seen = payload.issues.length;
		for (const key of value.allKeys) {
			if (abortEarly && payload.issues.length !== seen) {
				if (aborted(payload, seen)) break;
				seen = payload.issues.length;
			}
			if (key === "__proto__") continue;
			const el = shape[key];
			const optin = el._zod.optin;
			const optout = el._zod.optout;
			const r = el._zod.run({
				value: input[key],
				issues: []
			}, ctx);
			if (r instanceof Promise) proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, optin, optout)));
			else handlePropertyResult(r, payload, key, input, optin, optout);
		}
		if (!catchall) return proms.length ? Promise.all(proms).then(() => payload) : payload;
		return handleCatchall(proms, input, payload, ctx, _normalized.value, inst, abortEarly === true);
	};
});
const $ZodObjectJIT = /*@__PURE__*/ $constructor("$ZodObjectJIT", (inst, def) => {
	$ZodObject.init(inst, def);
	const superParse = inst._zod.parse;
	const _normalized = cached(() => normalizeDef(def));
	const memo = globalConfig.memoizer;
	const generateFastpass = (shape) => {
		const normalized = _normalized.value;
		const syms = normalized.symbolKeys;
		const doc = new Doc(["payload", "ctx"], {
			shape,
			inst,
			memo,
			syms
		});
		const parseStr = (k) => `shape[${k}]._zod.run({ value: input[${k}], issues: [] }, ctx)`;
		const prefixStr = (id, k) => `
          let ${id}_ab = false;
          for (let i = 0; i < ${id}.issues.length; i++) {
            const iss = ${id}.issues[i];
            iss.path = iss.path ? [${k}, ...iss.path] : [${k}];
            payload.issues.push(iss);
            if (iss.continue !== true) ${id}_ab = true;
          }
          if (${id}_ab && ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }`;
		doc.write(`const input = payload.value;`);
		const ids = Object.create(null);
		let counter = 0;
		for (const key of normalized.allKeys) ids[key] = `key_${counter++}`;
		doc.write(memo ? `const newResult = memo.alloc(inst, payload, {}, ctx);` : `const newResult = {};`);
		for (const key of normalized.allKeys) {
			if (key === "__proto__") continue;
			const id = ids[key];
			const k = typeof key === "symbol" ? `syms[${syms.indexOf(key)}]` : esc(key);
			const isPresent = `${k} in input`;
			const schema = shape[key];
			const optin = schema?._zod?.optin;
			const isOptionalIn = optin !== void 0;
			const isOptionalOut = schema?._zod?.optout === "optional";
			doc.write(`const ${id} = ${parseStr(k)};`);
			if (isOptionalIn && isOptionalOut) {
				const assign = optin === "optional" ? `${id}_present` : `${id}.value !== undefined || ${id}_present`;
				doc.write(`
        const ${id}_present = ${isPresent};
        if (!${id}.issues.length || ${id}_present) {
          if (${id}.issues.length) {${prefixStr(id, k)}
          }

          if (${assign}) {
            newResult[${k}] = ${id}.value;
          }
        }

      `);
			} else if (!isOptionalIn) doc.write(`
        const ${id}_present = ${isPresent};
        if (${id}.issues.length) {${prefixStr(id, k)}
        }
        if (!${id}_present && !${id}.issues.length) {
          payload.issues.push({
            code: "invalid_type",
            expected: "nonoptional",
            input: undefined,
            path: [${k}]
          });
          if (ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }
        }

        if (${id}_present) {
          newResult[${k}] = ${id}.value;
        }

      `);
			else {
				doc.write(`
        if (${id}.issues.length) {${prefixStr(id, k)}
        }
      `);
				if (optin === "defaulted") doc.write(`newResult[${k}] = ${id}.value;`);
				else doc.write(`
        if (${id}.value !== undefined || ${isPresent}) {
          newResult[${k}] = ${id}.value;
        }
      `);
			}
		}
		doc.write(`payload.value = newResult;`);
		doc.write(`return payload;`);
		return doc.compile();
	};
	let fastpass;
	const isObject$2 = isObject;
	const jit = !globalConfig.jitless;
	const fastEnabled = jit && allowsEval.value;
	const catchall = def.catchall;
	let value;
	inst._zod.parse = (payload, ctx) => {
		value ?? (value = _normalized.value);
		const input = payload.value;
		if (!isObject$2(input)) {
			payload.issues.push({
				expected: "object",
				code: "invalid_type",
				input,
				inst
			});
			return payload;
		}
		if (jit && fastEnabled && ctx?.async === false && ctx.jitless !== true) {
			if (!fastpass) fastpass = generateFastpass(def.shape);
			payload = fastpass(payload, ctx);
			if (!catchall) return payload;
			return handleCatchall([], input, payload, ctx, value, inst, ctx?.abortEarly === true);
		}
		return superParse(payload, ctx);
	};
});
function handleUnionResults(results, final, inst, ctx) {
	for (const result of results) if (result.issues.length === 0) {
		final.value = result.value;
		return final;
	}
	const nonaborted = results.filter((r) => !aborted(r));
	if (nonaborted.length === 1) {
		final.value = nonaborted[0].value;
		return nonaborted[0];
	}
	final.issues.push({
		code: "invalid_union",
		input: final.value,
		inst,
		errors: results.map((result) => result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
	});
	return final;
}
const $ZodUnion = /*@__PURE__*/ $constructor("$ZodUnion", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.options.some((o) => o._zod.optin === "defaulted") ? "defaulted" : zod.def.options.some((o) => o._zod.optin !== void 0) ? "optional" : void 0);
	defineLazyInternal(inst, "optout", (zod) => zod.def.options.some((o) => o._zod.optout === "optional") ? "optional" : void 0);
	defineLazyInternal(inst, "values", (zod) => {
		if (zod.def.options.every((o) => o._zod.values)) return new Set(zod.def.options.flatMap((option) => Array.from(option._zod.values)));
	});
	defineLazyInternal(inst, "pattern", (zod) => {
		if (zod.def.options.every((o) => o._zod.pattern)) {
			const patterns = zod.def.options.map((o) => o._zod.pattern);
			return new RegExp(`^(${patterns.map((p) => cleanRegex(p.source)).join("|")})$`);
		}
	});
	const first = def.options.length === 1 ? def.options[0]._zod.run : null;
	inst._zod.parse = (payload, ctx) => {
		if (first) return first(payload, ctx);
		let async = false;
		const results = [];
		for (const option of def.options) {
			const result = option._zod.run({
				value: payload.value,
				issues: []
			}, ctx);
			if (result instanceof Promise) {
				results.push(result);
				async = true;
			} else {
				if (result.issues.length === 0) return result;
				results.push(result);
			}
		}
		if (!async) return handleUnionResults(results, payload, inst, ctx);
		return Promise.all(results).then((results) => {
			return handleUnionResults(results, payload, inst, ctx);
		});
	};
});
function discriminatorMap(def) {
	const map = /* @__PURE__ */ new Map();
	for (const option of def.options) {
		const values = option._zod.propValues?.[def.discriminator];
		if (!values || values.size === 0) throw new Error(`Invalid discriminated union option at index "${def.options.indexOf(option)}"`);
		for (const value of values) if (map.has(value)) {
			if (value !== void 0) throw new Error(`Duplicate discriminator value "${String(value)}"`);
			map.set(value, null);
		} else map.set(value, option);
	}
	return map;
}
const $ZodDiscriminatedUnion = /*@__PURE__*/ $constructor("$ZodDiscriminatedUnion", (inst, def) => {
	def.inclusive = false;
	$ZodUnion.init(inst, def);
	const _super = inst._zod.parse;
	defineLazyInternal(inst, "propValues", (zod) => {
		const propValues = {};
		let undefinedCount = 0;
		for (const option of zod.def.options) {
			const pv = option._zod.propValues;
			if (!pv || Object.keys(pv).length === 0) throw new Error(`Invalid discriminated union option at index "${zod.def.options.indexOf(option)}"`);
			if (pv[zod.def.discriminator]?.has(void 0)) undefinedCount++;
			for (const [k, v] of Object.entries(pv)) {
				if (!Object.prototype.hasOwnProperty.call(propValues, k)) assignProp(propValues, k, /* @__PURE__ */ new Set());
				for (const val of v) propValues[k].add(val);
			}
		}
		if (!zod.def.unionFallback && undefinedCount > 1) propValues[zod.def.discriminator]?.delete(void 0);
		return propValues;
	});
	def.options.forEach((option, i) => {
		const propShape = rawShape(option._zod.def);
		if (propShape && !Object.prototype.hasOwnProperty.call(propShape, def.discriminator)) throw new Error(`Invalid discriminated union option at index "${i}"`);
	});
	const disc = cached(() => discriminatorMap(def));
	inst._zod.parse = (payload, ctx) => {
		const input = payload.value;
		if (!isObject(input)) {
			payload.issues.push({
				code: "invalid_type",
				expected: "object",
				input,
				inst
			});
			return payload;
		}
		const value = input?.[def.discriminator];
		const opt = disc.value.get(value);
		if (opt && (value !== void 0 || ctx.direction !== "backward")) return opt._zod.run(payload, ctx);
		if (def.unionFallback || ctx.direction === "backward") return _super(payload, ctx);
		payload.issues.push({
			code: "invalid_union",
			errors: [],
			note: "No matching discriminator",
			discriminator: def.discriminator,
			options: Array.from(disc.value.keys()).filter((value) => disc.value.get(value) !== null),
			input,
			path: [def.discriminator],
			inst
		});
		return payload;
	};
});
const $ZodIntersection = /*@__PURE__*/ $constructor("$ZodIntersection", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.parse = (payload, ctx) => {
		const input = payload.value;
		const left = def.left._zod.run({
			value: input,
			issues: []
		}, ctx);
		const right = def.right._zod.run({
			value: input,
			issues: []
		}, ctx);
		if (left instanceof Promise || right instanceof Promise) return Promise.all([left, right]).then(([left, right]) => {
			return handleIntersectionResults(payload, left, right);
		});
		return handleIntersectionResults(payload, left, right);
	};
});
function mergeValues(a, b) {
	if (a === b) return {
		valid: true,
		data: a
	};
	if (a instanceof Date && b instanceof Date && +a === +b) return {
		valid: true,
		data: a
	};
	if (isPlainObject(a) && isPlainObject(b)) {
		const bKeys = Object.keys(b);
		const sharedKeys = Object.keys(a).filter((key) => bKeys.indexOf(key) !== -1);
		const newObj = {
			...a,
			...b
		};
		if (Object.prototype.hasOwnProperty.call(newObj, "__proto__")) delete newObj.__proto__;
		for (const key of sharedKeys) {
			if (key === "__proto__") continue;
			const sharedValue = mergeValues(a[key], b[key]);
			if (!sharedValue.valid) return {
				valid: false,
				mergeErrorPath: [key, ...sharedValue.mergeErrorPath]
			};
			newObj[key] = sharedValue.data;
		}
		return {
			valid: true,
			data: newObj
		};
	}
	if (Array.isArray(a) && Array.isArray(b)) {
		if (a.length !== b.length) return {
			valid: false,
			mergeErrorPath: []
		};
		const newArray = [];
		for (let index = 0; index < a.length; index++) {
			const itemA = a[index];
			const itemB = b[index];
			const sharedValue = mergeValues(itemA, itemB);
			if (!sharedValue.valid) return {
				valid: false,
				mergeErrorPath: [index, ...sharedValue.mergeErrorPath]
			};
			newArray.push(sharedValue.data);
		}
		return {
			valid: true,
			data: newArray
		};
	}
	return {
		valid: false,
		mergeErrorPath: []
	};
}
function handleIntersectionResults(result, left, right) {
	const unrecKeys = /* @__PURE__ */ new Map();
	let unrecIssue;
	const keyIssues = /* @__PURE__ */ new Map();
	const collect = (iss, side) => {
		let keys;
		if (iss.code === "unrecognized_keys" && !iss.path?.length) {
			unrecIssue ?? (unrecIssue = iss);
			keys = iss.keys;
		} else if (iss.code === "invalid_key" && iss.origin === "record" && iss.path?.length === 1) {
			const k = String(iss.path[0]);
			if (!keyIssues.has(k)) keyIssues.set(k, iss);
			keys = [k];
		} else return false;
		for (const k of keys) {
			if (!unrecKeys.has(k)) unrecKeys.set(k, {});
			unrecKeys.get(k)[side] = true;
		}
		return true;
	};
	for (const iss of left.issues) if (!collect(iss, "l")) result.issues.push(iss);
	for (const iss of right.issues) if (!collect(iss, "r")) result.issues.push(iss);
	const bothKeys = [...unrecKeys].filter(([, f]) => f.l && f.r).map(([k]) => k);
	if (bothKeys.length) {
		const aggregated = unrecIssue ? bothKeys.filter((k) => unrecIssue.keys.includes(k)) : [];
		if (aggregated.length) result.issues.push({
			...unrecIssue,
			keys: aggregated
		});
		for (const k of bothKeys) if (!aggregated.includes(k) && keyIssues.has(k)) result.issues.push(keyIssues.get(k));
	}
	const merged = mergeValues(left.value, right.value);
	if (!merged.valid) {
		if (aborted(result)) return result;
		throw new Error(`Unmergable intersection. Error path: ${JSON.stringify(merged.mergeErrorPath)}`);
	}
	result.value = merged.data;
	return result;
}
const $ZodRecord = /*@__PURE__*/ $constructor("$ZodRecord", (inst, def) => {
	$ZodType.init(inst, def);
	const memo = globalConfig.memoizer;
	memo?.attach(inst);
	inst._zod.parse = (payload, ctx) => {
		const input = payload.value;
		if (!isPlainObject(input)) {
			payload.issues.push({
				expected: "record",
				code: "invalid_type",
				input,
				inst
			});
			return payload;
		}
		const proms = [];
		const values = def.keyType._zod.values;
		if (values && !def.partial) {
			payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
			const recordKeys = /* @__PURE__ */ new Set();
			for (const key of values) if (typeof key === "string" || typeof key === "number" || typeof key === "symbol") {
				recordKeys.add(typeof key === "number" ? key.toString() : key);
				if (key === "__proto__") continue;
				const keyResult = def.keyType._zod.run({
					value: key,
					issues: []
				}, ctx);
				if (keyResult instanceof Promise) throw new Error("Async schemas not supported in object keys currently");
				if (keyResult.issues.length) {
					payload.issues.push({
						code: "invalid_key",
						origin: "record",
						issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config())),
						input: key,
						path: [key],
						inst
					});
					continue;
				}
				const outKey = keyResult.value;
				if (outKey === "__proto__") continue;
				const result = def.valueType._zod.run({
					value: input[key],
					issues: []
				}, ctx);
				if (result instanceof Promise) proms.push(result.then((result) => {
					if (result.issues.length) payload.issues.push(...prefixIssues(key, result.issues));
					payload.value[outKey] = result.value;
				}));
				else {
					if (result.issues.length) payload.issues.push(...prefixIssues(key, result.issues));
					payload.value[outKey] = result.value;
				}
			}
			let unrecognized;
			for (const key in input) if (!recordKeys.has(key)) {
				if (def.mode === "loose") {
					if (key === "__proto__") continue;
					payload.value[key] = input[key];
				} else {
					unrecognized = unrecognized ?? [];
					unrecognized.push(key);
				}
			}
			if (unrecognized && unrecognized.length > 0) payload.issues.push({
				code: "unrecognized_keys",
				input,
				inst,
				keys: unrecognized,
				continue: true
			});
		} else {
			payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
			let unrecognized;
			for (const key of Reflect.ownKeys(input)) {
				if (key === "__proto__") continue;
				if (!Object.prototype.propertyIsEnumerable.call(input, key)) continue;
				let keyResult = def.keyType._zod.run({
					value: key,
					issues: []
				}, ctx);
				if (keyResult instanceof Promise) throw new Error("Async schemas not supported in object keys currently");
				if (typeof key === "string" && number$1.test(key) && keyResult.issues.length) {
					const retryResult = def.keyType._zod.run({
						value: Number(key),
						issues: []
					}, ctx);
					if (retryResult instanceof Promise) throw new Error("Async schemas not supported in object keys currently");
					if (retryResult.issues.length === 0) keyResult = retryResult;
				}
				if (keyResult.issues.length) {
					if (def.mode === "loose") payload.value[key] = input[key];
					else if (values) {
						unrecognized = unrecognized ?? [];
						unrecognized.push(key);
					} else payload.issues.push({
						code: "invalid_key",
						origin: "record",
						issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config())),
						input: key,
						path: [key],
						inst
					});
					continue;
				}
				const outKey = keyResult.value;
				if (outKey === "__proto__") continue;
				const result = def.valueType._zod.run({
					value: input[key],
					issues: []
				}, ctx);
				if (result instanceof Promise) proms.push(result.then((result) => {
					if (result.issues.length) payload.issues.push(...prefixIssues(key, result.issues));
					payload.value[outKey] = result.value;
				}));
				else {
					if (result.issues.length) payload.issues.push(...prefixIssues(key, result.issues));
					payload.value[outKey] = result.value;
				}
			}
			if (unrecognized && unrecognized.length > 0) payload.issues.push({
				code: "unrecognized_keys",
				input,
				inst,
				keys: unrecognized,
				continue: true
			});
		}
		if (proms.length) return Promise.all(proms).then(() => payload);
		return payload;
	};
});
const $ZodEnum = /*@__PURE__*/ $constructor("$ZodEnum", (inst, def) => {
	$ZodType.init(inst, def);
	const values = getEnumValues(def.entries);
	const valuesSet = new Set(values);
	inst._zod.values = valuesSet;
	defineLazyInternal(inst, "pattern", (zod) => {
		const patternValues = getEnumValues(zod.def.entries).filter((k) => propertyKeyTypes.has(typeof k));
		return new RegExp(patternValues.length ? `^(${patternValues.map((o) => escapeRegex(o.toString())).join("|")})$` : "^[^\\s\\S]$");
	});
	inst._zod.parse = (payload, _ctx) => {
		const input = payload.value;
		if (valuesSet.has(input)) return payload;
		payload.issues.push({
			code: "invalid_value",
			values,
			input,
			inst
		});
		return payload;
	};
});
const $ZodLiteral = /*@__PURE__*/ $constructor("$ZodLiteral", (inst, def) => {
	$ZodType.init(inst, def);
	const values = new Set(def.values);
	inst._zod.values = values;
	defineLazyInternal(inst, "pattern", (zod) => {
		const vals = zod.def.values;
		return new RegExp(vals.length ? `^(${vals.map((o) => typeof o === "string" ? escapeRegex(o) : o ? escapeRegex(o.toString()) : String(o)).join("|")})$` : "^[^\\s\\S]$");
	});
	inst._zod.parse = (payload, _ctx) => {
		const input = payload.value;
		if (values.has(input)) return payload;
		payload.issues.push({
			code: "invalid_value",
			values: def.values,
			input,
			inst
		});
		return payload;
	};
});
const $ZodTransform = /*@__PURE__*/ $constructor("$ZodTransform", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.optin = "optional";
	globalConfig.memoizer?.guard(inst);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") throw new $ZodEncodeError(inst.constructor.name);
		const _out = def.transform(payload.value, payload);
		if (ctx.async) return (_out instanceof Promise ? _out : Promise.resolve(_out)).then((output) => {
			payload.value = output;
			return payload;
		});
		if (_out instanceof Promise) throw new $ZodAsyncError();
		payload.value = _out;
		return payload;
	};
});
function handleOptionalResult(payload, result) {
	payload.value = result.issues.length ? void 0 : result.value;
	return payload;
}
const $ZodOptional = /*@__PURE__*/ $constructor("$ZodOptional", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin === "defaulted" ? "defaulted" : "optional");
	inst._zod.optout = "optional";
	defineLazyInternal(inst, "values", (zod) => {
		const values = zod.def.innerType._zod.values;
		return values ? /* @__PURE__ */ new Set([...values, void 0]) : void 0;
	});
	defineLazyInternal(inst, "pattern", (zod) => {
		const pattern = zod.def.innerType._zod.pattern;
		return pattern ? new RegExp(`^(${cleanRegex(pattern.source)})?$`) : void 0;
	});
	inst._zod.parse = (payload, ctx) => {
		if (payload.value === void 0) {
			if (def.innerType._zod.optin !== "defaulted") return payload;
			const result = def.innerType._zod.run({
				value: payload.value,
				issues: []
			}, ctx);
			if (result instanceof Promise) return result.then((result) => handleOptionalResult(payload, result));
			return handleOptionalResult(payload, result);
		}
		return def.innerType._zod.run(payload, ctx);
	};
});
const $ZodExactOptional = /*@__PURE__*/ $constructor("$ZodExactOptional", (inst, def) => {
	$ZodOptional.init(inst, def);
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	defineLazyInternal(inst, "pattern", (zod) => zod.def.innerType._zod.pattern);
	inst._zod.parse = (payload, ctx) => {
		return def.innerType._zod.run(payload, ctx);
	};
});
const $ZodNullable = /*@__PURE__*/ $constructor("$ZodNullable", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin);
	defineLazyInternal(inst, "optout", (zod) => zod.def.innerType._zod.optout);
	defineLazyInternal(inst, "pattern", (zod) => {
		const pattern = zod.def.innerType._zod.pattern;
		return pattern ? new RegExp(`^(${cleanRegex(pattern.source)}|null)$`) : void 0;
	});
	defineLazyInternal(inst, "values", (zod) => {
		return zod.def.innerType._zod.values ? /* @__PURE__ */ new Set([...zod.def.innerType._zod.values, null]) : void 0;
	});
	inst._zod.parse = (payload, ctx) => {
		if (payload.value === null) return payload;
		return def.innerType._zod.run(payload, ctx);
	};
});
const $ZodDefault = /*@__PURE__*/ $constructor("$ZodDefault", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.optin = "defaulted";
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		if (payload.value === void 0) {
			payload.value = def.defaultValue;
			/**
			* $ZodDefault returns the default value immediately in forward direction.
			* It doesn't pass the default value into the validator ("prefault"). There's no reason to pass the default value through validation. The validity of the default is enforced by TypeScript statically. Otherwise, it's the responsibility of the user to ensure the default is valid. In the case of pipes with divergent in/out types, you can specify the default on the `in` schema of your ZodPipe to set a "prefault" for the pipe.   */
			return payload;
		}
		const result = def.innerType._zod.run(payload, ctx);
		if (result instanceof Promise) return result.then((result) => handleDefaultResult(result, def));
		return handleDefaultResult(result, def);
	};
});
function handleDefaultResult(payload, def) {
	if (payload.value === void 0) payload.value = def.defaultValue;
	return payload;
}
const $ZodPrefault = /*@__PURE__*/ $constructor("$ZodPrefault", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.optin = "defaulted";
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		if (payload.value === void 0) payload.value = def.defaultValue;
		return def.innerType._zod.run(payload, ctx);
	};
});
const $ZodNonOptional = /*@__PURE__*/ $constructor("$ZodNonOptional", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "values", (zod) => {
		const v = zod.def.innerType._zod.values;
		return v ? new Set([...v].filter((x) => x !== void 0)) : void 0;
	});
	inst._zod.parse = (payload, ctx) => {
		const result = def.innerType._zod.run(payload, ctx);
		if (result instanceof Promise) return result.then((result) => handleNonOptionalResult(result, inst));
		return handleNonOptionalResult(result, inst);
	};
});
function handleNonOptionalResult(payload, inst) {
	if (!payload.issues.length && payload.value === void 0) payload.issues.push({
		code: "invalid_type",
		expected: "nonoptional",
		input: payload.value,
		inst
	});
	return payload;
}
function handleCatchResult(payload, result, def, ctx) {
	if (!result.issues.length) {
		payload.value = result.value;
		if (result.memo) payload.memo = true;
		return payload;
	}
	payload.value = def.catchValue({
		...result,
		value: payload.value,
		error: { issues: result.issues.map((iss) => finalizeIssue(iss, ctx, config())) },
		input: payload.value
	});
	return payload;
}
const $ZodCatch = /*@__PURE__*/ $constructor("$ZodCatch", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin === "defaulted" ? "defaulted" : "optional");
	defineLazyInternal(inst, "optout", (zod) => zod.def.innerType._zod.optout);
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		const result = def.innerType._zod.run({
			value: payload.value,
			issues: []
		}, ctx);
		if (result instanceof Promise) return result.then((result) => handleCatchResult(payload, result, def, ctx));
		return handleCatchResult(payload, result, def, ctx);
	};
});
const $ZodPipe = /*@__PURE__*/ $constructor("$ZodPipe", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "values", (zod) => zod.def.in._zod.values);
	defineLazyInternal(inst, "optin", (zod) => zod.def.in._zod.optin);
	defineLazyInternal(inst, "optout", (zod) => zod.def.out._zod.optout);
	defineLazyInternal(inst, "propValues", (zod) => zod.def.in._zod.propValues);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") {
			const right = def.out._zod.run(payload, ctx);
			if (right instanceof Promise) return right.then((right) => handlePipeResult(right, def.in, ctx));
			return handlePipeResult(right, def.in, ctx);
		}
		const left = def.in._zod.run(payload, ctx);
		if (left instanceof Promise) return left.then((left) => handlePipeResult(left, def.out, ctx));
		return handlePipeResult(left, def.out, ctx);
	};
});
function handlePipeResult(left, next, ctx) {
	if (left.issues.some((iss) => iss.code !== "unrecognized_keys")) {
		left.aborted = true;
		return left;
	}
	return next._zod.run({
		value: left.value,
		issues: left.issues
	}, ctx);
}
const $ZodReadonly = /*@__PURE__*/ $constructor("$ZodReadonly", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "propValues", (zod) => zod.def.innerType._zod.propValues);
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType?._zod?.optin);
	defineLazyInternal(inst, "optout", (zod) => zod.def.innerType?._zod?.optout);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		const result = def.innerType._zod.run(payload, ctx);
		if (result instanceof Promise) return result.then(handleReadonlyResult);
		return handleReadonlyResult(result);
	};
});
function handleReadonlyResult(payload) {
	if (!payload.memo) payload.value = Object.freeze(payload.value);
	return payload;
}
const $ZodCustom = /*@__PURE__*/ $constructor("$ZodCustom", (inst, def) => {
	$ZodCheck.init(inst, def);
	$ZodType.init(inst, def);
	inst._zod.parse = (payload, _) => {
		return payload;
	};
	inst._zod.check = (payload) => {
		const input = payload.value;
		const r = def.fn(input);
		if (r instanceof Promise) return r.then((r) => handleRefineResult(r, payload, input, inst));
		handleRefineResult(r, payload, input, inst);
	};
});
function handleRefineResult(result, payload, input, inst) {
	if (!result) {
		const _iss = {
			code: "custom",
			input,
			inst,
			path: [...inst._zod.def.path ?? []],
			continue: !inst._zod.def.abort
		};
		if (inst._zod.def.params) _iss.params = inst._zod.def.params;
		payload.issues.push(issue(_iss));
	}
}
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/memoizer.js
var $ZodCyclicError = class extends Error {
	constructor() {
		super(`Cannot parse a reference cycle that closes through a transform`);
		this.name = "ZodCyclicError";
	}
};
/** Keyed off the context object every schema in one parse call already shares. */
const STATE = "~memo";
const NO_ISSUES = [];
function isRef(value) {
	return value !== null && typeof value === "object";
}
function cloneIssues(issues) {
	return issues.map((iss) => iss.path ? {
		...iss,
		path: iss.path.slice()
	} : { ...iss });
}
const recursive = /*@__PURE__*/ new WeakMap();
/** What the walk established, in order of certainty: ordered so the strongest answer among children wins. */
const NONE = 0;
const ASSUMED = 1;
const PROVEN = 2;
/** Whether this schema's subtree contains a cycle, so one parse can re-enter it. */
function isRecursive(inst, stack, resolve) {
	const cached = recursive.get(inst);
	if (cached !== void 0) return cached ? PROVEN : NONE;
	if (stack.has(inst)) return PROVEN;
	stack.add(inst);
	let result = NONE;
	const check = (child) => {
		if (result !== PROVEN && child?._zod) {
			const answer = isRecursive(child, stack, resolve);
			if (answer > result) result = answer;
		}
	};
	const shape = (sh, spread) => {
		let answer = NONE;
		for (const key of Reflect.ownKeys(sh)) {
			const desc = Object.getOwnPropertyDescriptor(sh, key);
			if (spread && !desc.enumerable) continue;
			const child = desc.get ? ASSUMED : desc.value?._zod ? isRecursive(desc.value, stack, resolve) : NONE;
			if (child > answer) answer = child;
		}
		return answer;
	};
	const merge = (answer) => {
		if (answer > result) result = answer;
	};
	const def = inst._zod.def;
	switch (def.type) {
		case "object": {
			const raw = rawShape(def);
			merge(raw ? shape(raw, true) : ASSUMED);
			check(def.catchall);
			break;
		}
		case "array":
			check(def.element);
			break;
		case "tuple":
			for (const el of def.items) check(el);
			check(def.rest);
			break;
		case "record":
		case "map":
			check(def.keyType);
			check(def.valueType);
			break;
		case "set":
			check(def.valueType);
			break;
		case "union":
			for (const el of def.options) check(el);
			break;
		case "intersection":
			check(def.left);
			check(def.right);
			break;
		case "optional":
		case "nullable":
		case "default":
		case "prefault":
		case "catch":
		case "readonly":
		case "nonoptional":
		case "promise":
		case "success":
			check(def.innerType);
			break;
		case "pipe":
			check(def.in);
			check(def.out);
			break;
		case "function":
			check(def.input);
			check(def.output);
			break;
		case "lazy": {
			const inner = def._cachedInner ?? (resolve ? inst._zod.innerType : void 0);
			merge(inner ? isRecursive(inner, stack, false) : ASSUMED);
			break;
		}
		case "template_literal":
		case "string":
		case "number":
		case "int":
		case "boolean":
		case "bigint":
		case "symbol":
		case "undefined":
		case "null":
		case "void":
		case "never":
		case "any":
		case "unknown":
		case "date":
		case "nan":
		case "enum":
		case "literal":
		case "file":
		case "transform":
		case "custom": break;
		default: for (const key in def) {
			const desc = Object.getOwnPropertyDescriptor(def, key);
			if (!desc || desc.get) continue;
			const value = desc.value;
			if (!value || typeof value !== "object") continue;
			if (value._zod) check(value);
			else if (Array.isArray(value)) for (const el of value) check(el);
		}
	}
	stack.delete(inst);
	return settle(inst, result);
}
/** An assumed answer must not outlive the resolution that settles it, so only a certain one is cached. */
function settle(inst, answer) {
	if (answer !== ASSUMED) recursive.set(inst, answer === PROVEN);
	return answer;
}
function bucketFor(state, inst) {
	let bucket = state.buckets.get(inst);
	if (!bucket) {
		bucket = /* @__PURE__ */ new WeakMap();
		state.buckets.set(inst, bucket);
	}
	return bucket;
}
let handoff;
const open = [];
const memo = {
	alloc(_inst, payload, empty) {
		const bucket = handoff;
		if (!bucket) return empty;
		handoff = void 0;
		const entry = {
			value: empty,
			issues: null
		};
		bucket.set(payload.value, entry);
		open.push(entry);
		return empty;
	},
	guard(inst) {
		var _a;
		(_a = inst._zod).deferred ?? (_a.deferred = []);
		inst._zod.deferred.push(() => {
			const base = inst._zod.parse;
			const wrapped = (payload, ctx) => {
				if (ctx.direction !== "backward" && isBackEdge(ctx, payload.value)) throw new $ZodCyclicError();
				return base(payload, ctx);
			};
			inst._zod.parse = wrapped;
			if (inst._zod.run === base) inst._zod.run = wrapped;
		});
	},
	attach(inst) {
		var _a;
		let isRecursiveInst;
		let rechecked = false;
		let lastCtx;
		let lastBucket;
		(_a = inst._zod).deferred ?? (_a.deferred = []);
		inst._zod.deferred.push(() => {
			const base = inst._zod.parse;
			const wrapped = (payload, ctx) => {
				if (isRecursiveInst === void 0) {
					const walked = isRecursive(inst, /* @__PURE__ */ new Set(), false);
					if (walked === NONE) {
						inst._zod.parse = base;
						if (inst._zod.run === wrapped) inst._zod.run = base;
						return base(payload, ctx);
					}
					if (walked === PROVEN || rechecked) isRecursiveInst = true;
					else rechecked = true;
				}
				const input = payload.value;
				if (!isRef(input)) return base(payload, ctx);
				let state = ctx[STATE];
				if (!state) {
					state = {
						buckets: /* @__PURE__ */ new WeakMap(),
						backEdges: void 0
					};
					ctx[STATE] = state;
				}
				let bucket;
				if (lastCtx === ctx) bucket = lastBucket;
				else {
					bucket = bucketFor(state, inst);
					lastCtx = ctx;
					lastBucket = bucket;
				}
				const hit = bucket.get(input);
				if (hit) {
					payload.value = hit.value;
					if (hit.issues) {
						if (hit.issues.length) payload.issues.push(...cloneIssues(hit.issues));
					} else {
						payload.memo = true;
						state.backEdges ?? (state.backEdges = /* @__PURE__ */ new WeakSet());
						state.backEdges.add(hit.value);
					}
					return payload;
				}
				handoff = bucket;
				const depth = open.length;
				const result = base(payload, ctx);
				handoff = void 0;
				const entry = open.length > depth ? open.pop() : void 0;
				if (result instanceof Promise) return result.then((r) => {
					if (entry) entry.issues = r.issues.length ? cloneIssues(r.issues) : NO_ISSUES;
					return r;
				});
				if (entry) entry.issues = result.issues.length ? cloneIssues(result.issues) : NO_ISSUES;
				return result;
			};
			inst._zod.parse = wrapped;
			if (inst._zod.run === base) inst._zod.run = wrapped;
		});
	}
};
/** The memoizer that gives containers cycle support. `zod` installs it by default; `zod/mini` opts in with `config({ memoizer: memoizer() })`. */
function memoizer() {
	return memo;
}
/** Whether this value is a node a back-edge resolved to before it finished. */
function isBackEdge(ctx, value) {
	const backEdges = ctx[STATE]?.backEdges;
	return backEdges !== void 0 && isRef(value) && backEdges.has(value);
}
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/locales/en.js
const error = () => {
	const Sizable = {
		string: {
			unit: "characters",
			verb: "to have"
		},
		file: {
			unit: "bytes",
			verb: "to have"
		},
		array: {
			unit: "items",
			verb: "to have"
		},
		set: {
			unit: "items",
			verb: "to have"
		},
		map: {
			unit: "entries",
			verb: "to have"
		}
	};
	function getSizing(origin) {
		return Sizable[origin] ?? null;
	}
	const FormatDictionary = {
		regex: "input",
		email: "email address",
		url: "URL",
		emoji: "emoji",
		uuid: "UUID",
		uuidv4: "UUIDv4",
		uuidv6: "UUIDv6",
		nanoid: "nanoid",
		guid: "GUID",
		cuid: "cuid",
		cuid2: "cuid2",
		ulid: "ULID",
		xid: "XID",
		ksuid: "KSUID",
		datetime: "ISO datetime",
		date: "ISO date",
		time: "ISO time",
		duration: "ISO duration",
		ipv4: "IPv4 address",
		ipv6: "IPv6 address",
		mac: "MAC address",
		cidrv4: "IPv4 range",
		cidrv6: "IPv6 range",
		base64: "base64-encoded string",
		base64url: "base64url-encoded string",
		json_string: "JSON string",
		e164: "E.164 number",
		currency_code: "currency code",
		credit_card: "credit card number",
		iban: "IBAN",
		jwt: "JWT",
		template_literal: "input"
	};
	const TypeDictionary = { nan: "NaN" };
	function getTypeName(type, input) {
		if (type === "number" && typeof input === "number" && !Number.isFinite(input)) return String(input);
		return TypeDictionary[type] ?? type;
	}
	return (issue) => {
		switch (issue.code) {
			case "invalid_type": return `Invalid input: expected ${getTypeName(issue.expected)}, received ${getTypeName(parsedType(issue.input), issue.input)}`;
			case "invalid_value":
				if (issue.values.length === 1) return `Invalid input: expected ${stringifyPrimitive(issue.values[0])}`;
				return `Invalid option: expected one of ${joinValues(issue.values, "|")}`;
			case "too_big": {
				const adj = issue.exact ? "exactly " : issue.inclusive ? "<=" : "<";
				const sizing = getSizing(issue.origin);
				if (sizing) return `Too big: expected ${issue.origin ?? "value"} to have ${adj}${issue.maximum.toString()} ${sizing.unit ?? "elements"}`;
				return `Too big: expected ${issue.origin ?? "value"} to be ${adj}${issue.maximum.toString()}`;
			}
			case "too_small": {
				const adj = issue.exact ? "exactly " : issue.inclusive ? ">=" : ">";
				const sizing = getSizing(issue.origin);
				if (sizing) return `Too small: expected ${issue.origin} to have ${adj}${issue.minimum.toString()} ${sizing.unit}`;
				return `Too small: expected ${issue.origin} to be ${adj}${issue.minimum.toString()}`;
			}
			case "invalid_format": {
				const _issue = issue;
				if (_issue.format === "starts_with") return `Invalid string: must start with "${_issue.prefix}"`;
				if (_issue.format === "ends_with") return `Invalid string: must end with "${_issue.suffix}"`;
				if (_issue.format === "includes") return `Invalid string: must include "${_issue.includes}"`;
				if (_issue.format === "regex") return `Invalid string: must match pattern ${_issue.pattern}`;
				return `Invalid ${FormatDictionary[_issue.format] ?? issue.format}`;
			}
			case "not_multiple_of": return `Invalid number: must be a multiple of ${issue.divisor}`;
			case "unrecognized_keys": return `Unrecognized key${issue.keys.length > 1 ? "s" : ""}: ${joinValues(issue.keys, ", ")}`;
			case "invalid_key": return `Invalid key in ${issue.origin}`;
			case "invalid_union":
				if (issue.options && Array.isArray(issue.options) && issue.options.length > 0) return `Invalid discriminator value. Expected ${issue.options.map((o) => `'${o}'`).join(" | ")}`;
				if (issue.inclusive === false) return "Invalid input: more than one option matched";
				return "Invalid input";
			case "invalid_element": return `Invalid value in ${issue.origin}`;
			default: return `Invalid input`;
		}
	};
};
function en_default() {
	return { localeError: error() };
}
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/registries.js
var _a;
var $ZodRegistry = class {
	constructor() {
		this._map = /* @__PURE__ */ new WeakMap();
		this._idmap = /* @__PURE__ */ new Map();
	}
	add(schema, ..._meta) {
		const meta = _meta[0];
		this._map.set(schema, meta);
		if (meta && typeof meta === "object" && "id" in meta) this._idmap.set(meta.id, schema);
		return this;
	}
	clear() {
		this._map = /* @__PURE__ */ new WeakMap();
		this._idmap = /* @__PURE__ */ new Map();
		return this;
	}
	remove(schema) {
		const meta = this._map.get(schema);
		if (meta && typeof meta === "object" && "id" in meta) this._idmap.delete(meta.id);
		this._map.delete(schema);
		return this;
	}
	get(schema) {
		const p = schema._zod.parent;
		if (p) {
			const pm = { ...this.get(p) ?? {} };
			delete pm.id;
			const f = {
				...pm,
				...this._map.get(schema)
			};
			return Object.keys(f).length ? f : void 0;
		}
		return this._map.get(schema);
	}
	has(schema) {
		return this._map.has(schema);
	}
};
function registry() {
	return new $ZodRegistry();
}
(_a = globalThis).__zod_globalRegistry ?? (_a.__zod_globalRegistry = registry());
const globalRegistry = globalThis.__zod_globalRegistry;
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/api.js
function snapshotChecks(def) {
	if (def.checks) def.checks = [...def.checks];
	return def;
}
// @__NO_SIDE_EFFECTS__
function _string(Class, params) {
	return new Class(snapshotChecks({
		type: "string",
		...normalizeParams(params)
	}));
}
// @__NO_SIDE_EFFECTS__
function _email(Class, params) {
	return new Class({
		type: "string",
		format: "email",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _guid(Class, params) {
	return new Class({
		type: "string",
		format: "guid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuid(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuidv4(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		version: "v4",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuidv6(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		version: "v6",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuidv7(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		version: "v7",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _url(Class, params) {
	return new Class({
		type: "string",
		format: "url",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _emoji(Class, params) {
	return new Class({
		type: "string",
		format: "emoji",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _nanoid(Class, params) {
	return new Class({
		type: "string",
		format: "nanoid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link _cuid2} instead.
* See https://github.com/paralleldrive/cuid.
*/
// @__NO_SIDE_EFFECTS__
function _cuid(Class, params) {
	return new Class({
		type: "string",
		format: "cuid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _cuid2(Class, params) {
	return new Class({
		type: "string",
		format: "cuid2",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ulid(Class, params) {
	return new Class({
		type: "string",
		format: "ulid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _xid(Class, params) {
	return new Class({
		type: "string",
		format: "xid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ksuid(Class, params) {
	return new Class({
		type: "string",
		format: "ksuid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ipv4(Class, params) {
	return new Class({
		type: "string",
		format: "ipv4",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ipv6(Class, params) {
	return new Class({
		type: "string",
		format: "ipv6",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _cidrv4(Class, params) {
	return new Class({
		type: "string",
		format: "cidrv4",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _cidrv6(Class, params) {
	return new Class({
		type: "string",
		format: "cidrv6",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _base64(Class, params) {
	return new Class({
		type: "string",
		format: "base64",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _base64url(Class, params) {
	return new Class({
		type: "string",
		format: "base64url",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _e164(Class, params) {
	return new Class({
		type: "string",
		format: "e164",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _jwt(Class, params) {
	return new Class({
		type: "string",
		format: "jwt",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoDateTime(Class, params) {
	return new Class({
		type: "string",
		format: "datetime",
		check: "string_format",
		offset: false,
		local: false,
		precision: null,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoDate(Class, params) {
	return new Class({
		type: "string",
		format: "date",
		check: "string_format",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoTime(Class, params) {
	return new Class({
		type: "string",
		format: "time",
		check: "string_format",
		precision: null,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoDuration(Class, params) {
	return new Class({
		type: "string",
		format: "duration",
		check: "string_format",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _number(Class, params) {
	return new Class(snapshotChecks({
		type: "number",
		checks: [],
		...normalizeParams(params)
	}));
}
// @__NO_SIDE_EFFECTS__
function _int(Class, params) {
	return new Class({
		type: "number",
		check: "number_format",
		abort: false,
		format: "safeint",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _boolean(Class, params) {
	return new Class({
		type: "boolean",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _unknown(Class) {
	return new Class({ type: "unknown" });
}
// @__NO_SIDE_EFFECTS__
function _never(Class, params) {
	return new Class({
		type: "never",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _lt(value, params) {
	return new $ZodCheckLessThan({
		check: "less_than",
		...normalizeParams(params),
		value,
		inclusive: false
	});
}
// @__NO_SIDE_EFFECTS__
function _lte(value, params) {
	return new $ZodCheckLessThan({
		check: "less_than",
		...normalizeParams(params),
		value,
		inclusive: true
	});
}
// @__NO_SIDE_EFFECTS__
function _gt(value, params) {
	return new $ZodCheckGreaterThan({
		check: "greater_than",
		...normalizeParams(params),
		value,
		inclusive: false
	});
}
// @__NO_SIDE_EFFECTS__
function _gte(value, params) {
	return new $ZodCheckGreaterThan({
		check: "greater_than",
		...normalizeParams(params),
		value,
		inclusive: true
	});
}
// @__NO_SIDE_EFFECTS__
function _multipleOf(value, params) {
	return new $ZodCheckMultipleOf({
		check: "multiple_of",
		...normalizeParams(params),
		value
	});
}
// @__NO_SIDE_EFFECTS__
function _maxLength(maximum, params) {
	return new $ZodCheckMaxLength({
		check: "max_length",
		...normalizeParams(params),
		maximum
	});
}
// @__NO_SIDE_EFFECTS__
function _minLength(minimum, params) {
	return new $ZodCheckMinLength({
		check: "min_length",
		...normalizeParams(params),
		minimum
	});
}
// @__NO_SIDE_EFFECTS__
function _length(length, params) {
	return new $ZodCheckLengthEquals({
		check: "length_equals",
		...normalizeParams(params),
		length
	});
}
// @__NO_SIDE_EFFECTS__
function _regex(pattern, params) {
	return new $ZodCheckRegex({
		check: "string_format",
		format: "regex",
		...normalizeParams(params),
		pattern
	});
}
// @__NO_SIDE_EFFECTS__
function _lowercase(params) {
	return new $ZodCheckLowerCase({
		check: "string_format",
		format: "lowercase",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uppercase(params) {
	return new $ZodCheckUpperCase({
		check: "string_format",
		format: "uppercase",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _includes(includes, params) {
	return new $ZodCheckIncludes({
		check: "string_format",
		format: "includes",
		...normalizeParams(params),
		includes
	});
}
// @__NO_SIDE_EFFECTS__
function _startsWith(prefix, params) {
	return new $ZodCheckStartsWith({
		check: "string_format",
		format: "starts_with",
		...normalizeParams(params),
		prefix
	});
}
// @__NO_SIDE_EFFECTS__
function _endsWith(suffix, params) {
	return new $ZodCheckEndsWith({
		check: "string_format",
		format: "ends_with",
		...normalizeParams(params),
		suffix
	});
}
// @__NO_SIDE_EFFECTS__
function _overwrite(tx) {
	return new $ZodCheckOverwrite({
		check: "overwrite",
		tx
	});
}
// @__NO_SIDE_EFFECTS__
function _normalize(form) {
	return /* @__PURE__ */ _overwrite((input) => input.normalize(form));
}
// @__NO_SIDE_EFFECTS__
function _trim() {
	return /* @__PURE__ */ _overwrite((input) => input.trim());
}
// @__NO_SIDE_EFFECTS__
function _toLowerCase() {
	return /* @__PURE__ */ _overwrite((input) => input.toLowerCase());
}
// @__NO_SIDE_EFFECTS__
function _toUpperCase() {
	return /* @__PURE__ */ _overwrite((input) => input.toUpperCase());
}
// @__NO_SIDE_EFFECTS__
function _slugify() {
	return /* @__PURE__ */ _overwrite((input) => slugify(input));
}
// @__NO_SIDE_EFFECTS__
function _array(Class, element, params) {
	return new Class({
		type: "array",
		element,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _refine(Class, fn, _params) {
	return new Class({
		type: "custom",
		check: "custom",
		fn,
		...normalizeParams(_params)
	});
}
// @__NO_SIDE_EFFECTS__
function _superRefine(fn, params) {
	const ch = /* @__PURE__ */ _check((payload) => {
		payload.addIssue = (issue$2) => {
			if (typeof issue$2 === "string") payload.issues.push(issue(issue$2, payload.value, ch._zod.def));
			else {
				const _issue = issue$2;
				if (_issue.fatal) _issue.continue = false;
				_issue.code ?? (_issue.code = "custom");
				if (!("input" in _issue)) _issue.input = payload.value;
				_issue.inst ?? (_issue.inst = ch);
				_issue.continue ?? (_issue.continue = !ch._zod.def.abort);
				payload.issues.push(issue(_issue));
			}
		};
		return fn(payload.value, payload);
	}, params);
	return ch;
}
// @__NO_SIDE_EFFECTS__
function _check(fn, params) {
	const ch = new $ZodCheck({
		check: "custom",
		...normalizeParams(params)
	});
	ch._zod.check = fn;
	return ch;
}
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/to-json-schema.js
function assignProps(target, ...sources) {
	for (const source of sources) for (const key of Reflect.ownKeys(source)) if (Object.prototype.propertyIsEnumerable.call(source, key)) assignProp(target, key, source[key]);
	return target;
}
function initializeContext(params) {
	let target = params?.target ?? "draft-2020-12";
	if (target === "draft-4") target = "draft-04";
	if (target === "draft-7") target = "draft-07";
	return {
		processors: params.processors ?? {},
		metadataRegistry: params?.metadata ?? globalRegistry,
		target,
		unrepresentable: params?.unrepresentable ?? "throw",
		override: params?.override ?? (() => {}),
		io: params?.io ?? "output",
		counter: 0,
		seen: /* @__PURE__ */ new Map(),
		sharedDefsExtractedFor: void 0,
		sharedEmitDoneFor: void 0,
		cycles: params?.cycles ?? "ref",
		reused: params?.reused ?? "inline",
		intersections: [],
		deferred: [],
		external: params?.external ?? void 0
	};
}
/**
* Applies the `unrepresentable` setting at a site that has no JSON Schema equivalent. Throws
* `message` unless the setting (or the handler's return value) says otherwise. Returns `true` if a
* custom JSON Schema was written into `json`, in which case the caller must not write its own.
*/
function handleUnrepresentable(schema, ctx, json, params, message) {
	const result = typeof ctx.unrepresentable === "function" ? ctx.unrepresentable({
		zodSchema: schema,
		path: params.path,
		message
	}) : ctx.unrepresentable;
	if (result === "any") return false;
	if (result === void 0 || result === "throw") throw new Error(message);
	Object.assign(json, result);
	return true;
}
function processSchema(schema, ctx, _params = {
	path: [],
	schemaPath: []
}) {
	var _a;
	const def = schema._zod.def;
	const seen = ctx.seen.get(schema);
	if (seen) {
		seen.count++;
		if (_params.schemaPath.includes(schema)) seen.cycle = _params.path;
		return seen.schema;
	}
	const result = {
		schema: {},
		count: 1,
		cycle: void 0,
		path: _params.path
	};
	ctx.seen.set(schema, result);
	ctx.sharedDefsExtractedFor = void 0;
	ctx.sharedEmitDoneFor = void 0;
	const overrideSchema = schema._zod.toJSONSchema?.();
	if (overrideSchema) result.schema = overrideSchema;
	else {
		const params = {
			..._params,
			schemaPath: [..._params.schemaPath, schema],
			path: _params.path
		};
		if (schema._zod.processJSONSchema) schema._zod.processJSONSchema(ctx, result.schema, params);
		else {
			const _json = result.schema;
			const processor = ctx.processors[def.type];
			if (!processor) throw new Error(`[toJSONSchema]: Non-representable type encountered: ${def.type}`);
			processor(schema, ctx, _json, params);
		}
		const parent = schema._zod.parent;
		if (parent) {
			if (!result.ref) result.ref = parent;
			processSchema(parent, ctx, params);
			ctx.seen.get(parent).isParent = true;
		}
	}
	const meta = ctx.metadataRegistry.get(schema);
	if (meta) assignProps(result.schema, meta);
	if (ctx.io === "input" && isTransforming(schema)) {
		delete result.schema.examples;
		delete result.schema.default;
	}
	if (ctx.io === "input" && "_prefault" in result.schema) (_a = result.schema).default ?? (_a.default = result.schema._prefault);
	delete result.schema._prefault;
	return ctx.seen.get(schema).schema;
}
function encodeJSONPointerSegment(segment) {
	return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}
function extractDefs(ctx, schema) {
	const root = ctx.seen.get(schema);
	if (!root) throw new Error("Unprocessed schema. This is a bug in Zod.");
	if (ctx.external && ctx.sharedDefsExtractedFor === ctx.external) return;
	const idToSchema = /* @__PURE__ */ new Map();
	for (const entry of ctx.seen.entries()) {
		const id = ctx.metadataRegistry.get(entry[0])?.id;
		if (id) {
			const existing = idToSchema.get(id);
			if (existing && existing !== entry[0]) throw new Error(`Duplicate schema id "${id}" detected during JSON Schema conversion. Two different schemas cannot share the same id when converted together.`);
			idToSchema.set(id, entry[0]);
		}
	}
	const makeURI = (entry) => {
		const defsSegment = ctx.target === "draft-2020-12" ? "$defs" : "definitions";
		if (ctx.external) {
			const externalId = ctx.external.registry.get(entry[0])?.id;
			const uriGenerator = ctx.external.uri ?? ((id) => id);
			if (externalId) return { ref: uriGenerator(externalId) };
			const id = entry[1].defId ?? entry[1].schema.id ?? `schema${ctx.counter++}`;
			entry[1].defId = id;
			return {
				defId: id,
				ref: `${uriGenerator("__shared")}#/${defsSegment}/${encodeJSONPointerSegment(id)}`
			};
		}
		const uriPrefix = `#`;
		const defUriPrefix = `${uriPrefix}/${defsSegment}/`;
		if (entry[1] === root && !entry[1].schema.id) return { ref: uriPrefix };
		const defId = entry[1].schema.id ?? `__schema${ctx.counter++}`;
		return {
			defId,
			ref: defUriPrefix + encodeJSONPointerSegment(defId)
		};
	};
	const extractToDef = (entry) => {
		if (entry[1].schema.$ref) return;
		const seen = entry[1];
		const { ref, defId } = makeURI(entry);
		seen.def = { ...seen.schema };
		if (defId) seen.defId = defId;
		const schema = seen.schema;
		for (const key in schema) delete schema[key];
		schema.$ref = ref;
	};
	if (ctx.cycles === "throw") for (const entry of ctx.seen.entries()) {
		const seen = entry[1];
		if (seen.cycle) throw new Error(`Cycle detected: #/${seen.cycle?.join("/")}/<root>

Set the \`cycles\` parameter to \`"ref"\` to resolve cyclical schemas with defs.`);
	}
	for (const entry of ctx.seen.entries()) {
		const seen = entry[1];
		if (schema === entry[0]) {
			extractToDef(entry);
			continue;
		}
		if (ctx.external) {
			const ext = ctx.external.registry.get(entry[0])?.id;
			if (schema !== entry[0] && ext) {
				extractToDef(entry);
				continue;
			}
		}
		if (ctx.metadataRegistry.get(entry[0])?.id) {
			extractToDef(entry);
			continue;
		}
		if (seen.cycle) {
			extractToDef(entry);
			continue;
		}
		if (seen.count > 1) {
			if (ctx.reused === "ref") extractToDef(entry);
		}
	}
	if (ctx.external) ctx.sharedDefsExtractedFor = ctx.external;
}
/** Rewrites `anyOf: [{type: "a"}, {type: "b"}]` to `type: ["a", "b"]`, which every JSON Schema draft treats as equivalent and most consumers render far better for the nullable case. Only branches that are a bare type assertion qualify — anything carrying a constraint, `$ref`, `const` or metadata is left alone. Runs after `flattenRef`, so a branch an override decorated or `$defs` extraction turned into a `$ref` is no longer bare and correctly stays in `anyOf`. `oneOf` is excluded: `integer` and `number` overlap, so "exactly one" and "at least one" are not the same there. OpenAPI 3.0 is excluded: its `type` must be a single string. */
function compactTypeUnion(schema) {
	const options = schema.anyOf;
	if (!Array.isArray(options) || options.length === 0 || schema.type !== void 0) return;
	const types = [];
	for (const option of options) {
		if (!option || typeof option !== "object") return;
		compactTypeUnion(option);
		const keys = Object.keys(option);
		if (keys.length !== 1 || keys[0] !== "type") return;
		const type = option.type;
		for (const member of Array.isArray(type) ? type : [type]) {
			if (typeof member !== "string") return;
			if (!types.includes(member)) types.push(member);
		}
	}
	delete schema.anyOf;
	schema.type = types.length === 1 ? types[0] : types;
}
/** Keywords `foldIntersection` knows how to combine. Anything else — `$ref`, `patternProperties`,
* an annotation like `description` — makes a member unfoldable, so a constraint this does not
* understand leaves the `allOf` alone instead of being silently dropped or misattributed. */
const FOLDABLE_KEYS = /* @__PURE__ */ new Set([
	"type",
	"properties",
	"required",
	"additionalProperties"
]);
const UNION_KEYS = ["oneOf", "anyOf"];
/** A member's constraint on a key it does not declare itself. A `catchall` states one; `false`, an absent `additionalProperties`, and the empty schema a loose object emits state nothing. */
function undeclaredConstraint(member) {
	const extra = member.additionalProperties;
	if (extra === void 0 || extra === false || typeof extra !== "object" || extra === null) return null;
	return Object.keys(extra).length ? extra : null;
}
/** Combines object members into the single object they describe together, or returns `null` if any of them carries a keyword outside {@link FOLDABLE_KEYS}. */
function foldObjects(members) {
	const objects = [];
	for (const member of members) {
		if (typeof member !== "object" || member.type !== "object") return null;
		for (const key in member) if (!FOLDABLE_KEYS.has(key)) return null;
		objects.push(member);
	}
	const properties = {};
	const required = /* @__PURE__ */ new Set();
	for (const object of objects) {
		for (const key in object.properties) {
			if (Object.prototype.hasOwnProperty.call(properties, key)) continue;
			const parts = [];
			for (const other of objects) {
				const part = other.properties?.[key] ?? undeclaredConstraint(other);
				if (part === null || part === void 0) continue;
				if (!parts.some((seen) => JSON.stringify(seen) === JSON.stringify(part))) parts.push(part);
			}
			assignProp(properties, key, parts.length === 1 ? parts[0] : foldObjects(parts) ?? { allOf: parts });
		}
		for (const key of object.required ?? []) required.add(key);
	}
	const folded = {
		type: "object",
		properties
	};
	if (required.size) folded.required = [...required];
	if (objects.every((object) => object.additionalProperties === false)) folded.additionalProperties = false;
	else {
		const constraints = [];
		for (const object of objects) {
			const constraint = undeclaredConstraint(object);
			if (constraint && !constraints.some((seen) => JSON.stringify(seen) === JSON.stringify(constraint))) constraints.push(constraint);
		}
		if (constraints.length === 1) folded.additionalProperties = constraints[0];
		else if (constraints.length > 1) folded.additionalProperties = { allOf: constraints };
	}
	return folded;
}
/** `additionalProperties` in an `allOf` member sees only that member's own `properties`, so two
* closed object members reject each other's keys and the schema validates nothing. Zod's parser
* pools the key sets instead — `handleIntersectionResults` reports a key as unrecognized only when
* *every* side rejects it — so the emitted schema has to pool them too, and folding the members
* into one object is the encoding that says so on every target.
*
* This runs from `finalize`, after `extractDefs`, which is what keeps it clear of the `$ref`
* machinery: a member extracted into `$defs` is already a `$ref` by now and declines to fold, so it
* keeps its reference and its own closedness rather than being inlined as a stale copy. */
function foldIntersection(json) {
	const allOf = json.allOf;
	if (!Array.isArray(allOf) || allOf.length < 2) return;
	for (const key of FOLDABLE_KEYS) if (key in json) return;
	const unions = allOf.filter((m) => UNION_KEYS.some((k) => Array.isArray(m[k])));
	let folded = null;
	if (!unions.length) folded = foldObjects(allOf);
	else {
		const union = unions[0];
		const keyword = UNION_KEYS.find((k) => Array.isArray(union[k]));
		if (Object.keys(union).length !== 1) return;
		const rest = allOf.filter((m) => m !== union);
		const branches = union[keyword].map((branch) => foldObjects([...rest, branch]));
		if (branches.some((b) => !b)) return;
		folded = { [keyword]: branches };
	}
	if (!folded) return;
	delete json.allOf;
	assignProps(json, folded);
}
function finalize(ctx, schema) {
	const root = ctx.seen.get(schema);
	if (!root) throw new Error("Unprocessed schema. This is a bug in Zod.");
	const flattenRef = (zodSchema) => {
		const seen = ctx.seen.get(zodSchema);
		if (seen.ref === null) return;
		const schema = seen.def ?? seen.schema;
		const _cached = { ...schema };
		const ref = seen.ref;
		seen.ref = null;
		if (ref) {
			flattenRef(ref);
			const refSeen = ctx.seen.get(ref);
			const refSchema = refSeen.schema;
			if (refSchema.$ref && (ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0")) {
				schema.allOf = schema.allOf ?? [];
				schema.allOf.push(refSchema);
			} else assignProps(schema, refSchema);
			assignProps(schema, _cached);
			if (zodSchema._zod.parent === ref) for (const key in schema) {
				if (key === "$ref" || key === "allOf") continue;
				if (!(key in _cached)) delete schema[key];
			}
			if (refSchema.$ref && refSeen.def) for (const key in schema) {
				if (key === "$ref" || key === "allOf") continue;
				if (key in refSeen.def && JSON.stringify(schema[key]) === JSON.stringify(refSeen.def[key])) delete schema[key];
			}
		}
		const parent = zodSchema._zod.parent;
		if (parent && parent !== ref) {
			flattenRef(parent);
			const parentSeen = ctx.seen.get(parent);
			if (parentSeen?.schema.$ref) {
				schema.$ref = parentSeen.schema.$ref;
				if (parentSeen.def) for (const key in schema) {
					if (key === "$ref" || key === "allOf") continue;
					if (key in parentSeen.def && JSON.stringify(schema[key]) === JSON.stringify(parentSeen.def[key])) delete schema[key];
				}
			}
		}
		ctx.override({
			zodSchema,
			jsonSchema: schema,
			path: seen.path ?? []
		});
	};
	if (!ctx.external || ctx.sharedEmitDoneFor !== ctx.external) {
		for (const entry of [...ctx.seen.entries()].reverse()) flattenRef(entry[0]);
		if (ctx.target !== "openapi-3.0") for (const entry of ctx.seen.entries()) compactTypeUnion(entry[1].def ?? entry[1].schema);
		for (const rewrite of ctx.deferred) rewrite();
		if (ctx.intersections.length) {
			const carriers = /* @__PURE__ */ new Map();
			for (const seen of ctx.seen.values()) for (const json of [seen.schema, seen.def]) {
				const allOf = json?.allOf;
				if (!Array.isArray(allOf)) continue;
				const existing = carriers.get(allOf);
				if (existing) existing.push(json);
				else carriers.set(allOf, [json]);
			}
			for (const allOf of ctx.intersections) for (const json of carriers.get(allOf) ?? []) foldIntersection(json);
		}
	}
	const result = {};
	if (ctx.target === "draft-2020-12") result.$schema = "https://json-schema.org/draft/2020-12/schema";
	else if (ctx.target === "draft-07") result.$schema = "http://json-schema.org/draft-07/schema#";
	else if (ctx.target === "draft-04") result.$schema = "http://json-schema.org/draft-04/schema#";
	else if (ctx.target === "openapi-3.0") {}
	if (ctx.external?.uri) {
		const id = ctx.external.registry.get(schema)?.id;
		if (!id) throw new Error("Schema is missing an `id` property");
		result.$id = ctx.external.uri(id);
	}
	assignProps(result, root.defId ? root.schema : root.def ?? root.schema);
	const rootMetaId = ctx.metadataRegistry.get(schema)?.id;
	if (rootMetaId !== void 0 && result.id === rootMetaId) delete result.id;
	const defs = ctx.external?.defs ?? {};
	if (!ctx.external || ctx.sharedEmitDoneFor !== ctx.external) for (const entry of ctx.seen.entries()) {
		const seen = entry[1];
		if (seen.def && seen.defId) {
			if (seen.def.id === seen.defId) delete seen.def.id;
			assignProp(defs, seen.defId, seen.def);
		}
	}
	if (ctx.external) ctx.sharedEmitDoneFor = ctx.external;
	if (ctx.external) {} else if (Object.keys(defs).length > 0) {
		if (ctx.target === "draft-2020-12") result.$defs = defs;
		else result.definitions = defs;
	}
	try {
		const finalized = JSON.parse(JSON.stringify(result));
		Object.defineProperty(finalized, "~standard", {
			value: {
				...schema["~standard"],
				jsonSchema: {
					input: createStandardJSONSchemaMethod(schema, "input", ctx.processors),
					output: createStandardJSONSchemaMethod(schema, "output", ctx.processors)
				}
			},
			enumerable: false,
			writable: false
		});
		return finalized;
	} catch (_err) {
		throw new Error("Error converting schema to JSON.");
	}
}
function isTransforming(_schema, _ctx) {
	const ctx = _ctx ?? { seen: /* @__PURE__ */ new Set() };
	if (ctx.seen.has(_schema)) return false;
	ctx.seen.add(_schema);
	const def = _schema._zod.def;
	if (def.type === "transform") return true;
	if (def.type === "array") return isTransforming(def.element, ctx);
	if (def.type === "set") return isTransforming(def.valueType, ctx);
	if (def.type === "lazy") return isTransforming(def.getter(), ctx);
	if (def.type === "promise" || def.type === "optional" || def.type === "nonoptional" || def.type === "nullable" || def.type === "readonly" || def.type === "default" || def.type === "prefault" || def.type === "catch") return isTransforming(def.innerType, ctx);
	if (def.type === "intersection") return isTransforming(def.left, ctx) || isTransforming(def.right, ctx);
	if (def.type === "record" || def.type === "map") return isTransforming(def.keyType, ctx) || isTransforming(def.valueType, ctx);
	if (def.type === "pipe") {
		if (_schema._zod.traits.has("$ZodCodec")) return true;
		return isTransforming(def.in, ctx) || isTransforming(def.out, ctx);
	}
	if (def.type === "object") {
		for (const key in def.shape) if (isTransforming(def.shape[key], ctx)) return true;
		return false;
	}
	if (def.type === "union") {
		for (const option of def.options) if (isTransforming(option, ctx)) return true;
		return false;
	}
	if (def.type === "tuple") {
		for (const item of def.items) if (isTransforming(item, ctx)) return true;
		if (def.rest && isTransforming(def.rest, ctx)) return true;
		return false;
	}
	return false;
}
/**
* Creates a toJSONSchema method for a schema instance.
* This encapsulates the logic of initializing context, processing, extracting defs, and finalizing.
*/
const createToJSONSchemaMethod = (schema, processors = {}) => (params) => {
	const ctx = initializeContext({
		...params,
		processors
	});
	processSchema(schema, ctx);
	extractDefs(ctx, schema);
	return finalize(ctx, schema);
};
const createStandardJSONSchemaMethod = (schema, io, processors = {}) => (params) => {
	const { libraryOptions, target } = params ?? {};
	const ctx = initializeContext({
		...libraryOptions ?? {},
		target,
		io,
		processors
	});
	processSchema(schema, ctx);
	extractDefs(ctx, schema);
	return finalize(ctx, schema);
};
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/json-schema-processors.js
const narrowMin = (agg, key, value) => {
	if (agg[key] === void 0 || value > agg[key]) agg[key] = value;
};
const narrowMax = (agg, key, value) => {
	if (agg[key] === void 0 || value < agg[key]) agg[key] = value;
};
const narrowBoth = (agg, value) => {
	narrowMin(agg, "minimum", value);
	narrowMax(agg, "maximum", value);
};
const addDivisor = (agg, value) => {
	agg.multipleOf ?? (agg.multipleOf = []);
	if (!agg.multipleOf.includes(value)) agg.multipleOf.push(value);
};
const addPattern = (agg, pattern) => {
	agg.patterns ?? (agg.patterns = /* @__PURE__ */ new Set());
	agg.patterns.add(pattern);
};
const intersectMime = (agg, mime) => {
	agg.mime = agg.mime ? agg.mime.filter((m) => mime.includes(m)) : [...mime];
};
const setFormat = (agg, format) => {
	agg.format = format;
	if (format.includes("int")) agg.isInt = true;
};
const minContributor = (agg, def) => narrowMin(agg, "minimum", def.minimum);
const maxContributor = (agg, def) => narrowMax(agg, "maximum", def.maximum);
const formatContributor = (ranges) => (agg, def) => {
	setFormat(agg, def.format);
	const [minimum, maximum] = ranges[def.format];
	narrowMin(agg, "minimum", minimum);
	narrowMax(agg, "maximum", maximum);
};
const contributors = {
	greater_than: (agg, def) => narrowMin(agg, def.inclusive ? "minimum" : "exclusiveMinimum", def.value),
	less_than: (agg, def) => narrowMax(agg, def.inclusive ? "maximum" : "exclusiveMaximum", def.value),
	multiple_of: (agg, def) => addDivisor(agg, def.value),
	number_format: formatContributor(NUMBER_FORMAT_RANGES),
	bigint_format: formatContributor(BIGINT_FORMAT_RANGES),
	min_length: minContributor,
	max_length: maxContributor,
	length_equals: (agg, def) => narrowBoth(agg, def.length),
	min_size: minContributor,
	max_size: maxContributor,
	size_equals: (agg, def) => narrowBoth(agg, def.size),
	string_format: (agg, def) => {
		setFormat(agg, def.format);
		if (def.pattern) addPattern(agg, def.pattern);
		if (def.format === "base64" || def.format === "base64url") agg.contentEncoding = def.format;
		if (def.local || def.precision === -1) agg.laxFormat = true;
	},
	mime_type: (agg, def) => intersectMime(agg, def.mime)
};
function aggregateChecks(schema) {
	const agg = {};
	const def = schema._zod.def;
	const list = schema._zod.traits.has("$ZodCheck") ? [schema, ...def.checks ?? []] : def.checks ?? [];
	for (const ch of list) contributors[ch._zod.def.check]?.(agg, ch._zod.def);
	const bag = schema._zod.bag;
	if (bag.minimum !== void 0) narrowMin(agg, "minimum", bag.minimum);
	if (bag.exclusiveMinimum !== void 0) narrowMin(agg, "exclusiveMinimum", bag.exclusiveMinimum);
	if (bag.maximum !== void 0) narrowMax(agg, "maximum", bag.maximum);
	if (bag.exclusiveMaximum !== void 0) narrowMax(agg, "exclusiveMaximum", bag.exclusiveMaximum);
	if (bag.multipleOf !== void 0) addDivisor(agg, bag.multipleOf);
	if (bag.format !== void 0) {
		agg.format ?? (agg.format = bag.format);
		if (bag.format.includes("int")) agg.isInt = true;
	}
	if (bag.mime) intersectMime(agg, bag.mime);
	for (const pattern of bag.patterns ?? []) addPattern(agg, pattern);
	return agg;
}
const formatMap = {
	guid: "uuid",
	url: "uri",
	datetime: "date-time",
	json_string: "json-string",
	regex: ""
};
const exactPatterns = /* @__PURE__ */ new Map([[base64Charset, base64$1], [base64urlCharset, base64url]]);
const exactPattern = (p) => exactPatterns.get(p) ?? p;
const stringProcessor = (schema, ctx, _json, _params) => {
	const json = _json;
	json.type = "string";
	const { minimum, maximum, format, patterns, contentEncoding, laxFormat } = aggregateChecks(schema);
	if (typeof minimum === "number") json.minLength = minimum;
	if (typeof maximum === "number") json.maxLength = maximum;
	if (format) {
		json.format = formatMap[format] ?? format;
		if (json.format === "") delete json.format;
		if (format === "time" || laxFormat) delete json.format;
	}
	if (contentEncoding) json.contentEncoding = contentEncoding;
	if (patterns && patterns.size > 0) {
		const patternList = [...patterns].map(exactPattern);
		if (patternList.length === 1) json.pattern = patternList[0].source;
		else if (patternList.length > 1) json.allOf = [...patternList.map((regex) => ({
			...ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0" ? { type: "string" } : {},
			pattern: regex.source
		}))];
	}
};
const numberProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const { minimum, maximum, multipleOf, exclusiveMaximum, exclusiveMinimum, isInt } = aggregateChecks(schema);
	json.type = isInt ? "integer" : "number";
	const exMin = typeof exclusiveMinimum === "number" && exclusiveMinimum >= (minimum ?? Number.NEGATIVE_INFINITY);
	const exMax = typeof exclusiveMaximum === "number" && exclusiveMaximum <= (maximum ?? Number.POSITIVE_INFINITY);
	const legacy = ctx.target === "draft-04" || ctx.target === "openapi-3.0";
	if (exMin) {
		if (legacy) {
			json.minimum = exclusiveMinimum;
			json.exclusiveMinimum = true;
		} else json.exclusiveMinimum = exclusiveMinimum;
	} else if (typeof minimum === "number") json.minimum = minimum;
	if (exMax) {
		if (legacy) {
			json.maximum = exclusiveMaximum;
			json.exclusiveMaximum = true;
		} else json.exclusiveMaximum = exclusiveMaximum;
	} else if (typeof maximum === "number") json.maximum = maximum;
	if (multipleOf) {
		const divisors = /* @__PURE__ */ new Set();
		for (const divisor of multipleOf) if (Number.isFinite(divisor) && divisor !== 0) divisors.add(Math.abs(divisor));
		else handleUnrepresentable(schema, ctx, json, params, `A multipleOf divisor of ${divisor} cannot be represented in JSON Schema`);
		const [first, ...rest] = divisors;
		if (first !== void 0) json.multipleOf = first;
		if (rest.length) json.allOf = [...json.allOf ?? [], ...rest.map((m) => ({ multipleOf: m }))];
	}
};
const booleanProcessor = (_schema, _ctx, json, _params) => {
	json.type = "boolean";
};
const neverProcessor = (_schema, _ctx, json, _params) => {
	json.not = {};
};
const enumProcessor = (schema, _ctx, json, _params) => {
	const def = schema._zod.def;
	const values = getEnumValues(def.entries);
	if (values.length === 0) {
		json.not = {};
		return;
	}
	if (values.every((v) => typeof v === "number")) json.type = "number";
	if (values.every((v) => typeof v === "string")) json.type = "string";
	json.enum = values;
};
const literalProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	if (def.values.length === 0) {
		json.not = {};
		return;
	}
	const vals = [];
	for (const val of def.values) if (val === void 0) {
		if (handleUnrepresentable(schema, ctx, json, params, "Literal `undefined` cannot be represented in JSON Schema")) return;
	} else if (typeof val === "bigint") {
		if (handleUnrepresentable(schema, ctx, json, params, "BigInt literals cannot be represented in JSON Schema")) return;
		vals.push(Number(val));
	} else vals.push(val);
	if (vals.length === 0) {} else if (vals.length === 1) {
		const val = vals[0];
		json.type = val === null ? "null" : typeof val;
		if (ctx.target === "draft-04" || ctx.target === "openapi-3.0") json.enum = [val];
		else json.const = val;
	} else {
		if (vals.every((v) => typeof v === "number")) json.type = "number";
		if (vals.every((v) => typeof v === "string")) json.type = "string";
		if (vals.every((v) => typeof v === "boolean")) json.type = "boolean";
		if (vals.every((v) => v === null)) json.type = "null";
		json.enum = vals;
	}
};
const customProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "Custom types cannot be represented in JSON Schema");
};
const transformProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "Transforms cannot be represented in JSON Schema");
};
const arrayProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const def = schema._zod.def;
	const { minimum, maximum } = aggregateChecks(schema);
	if (typeof minimum === "number") json.minItems = minimum;
	if (typeof maximum === "number") json.maxItems = maximum;
	json.type = "array";
	json.items = processSchema(def.element, ctx, {
		...params,
		path: [...params.path, "items"]
	});
};
function inputOptin(schema) {
	const def = schema._zod.def;
	if (def.type === "pipe" && def.in._zod.traits.has("$ZodTransform")) return inputOptin(def.out);
	if (def.type === "catch") return inputOptin(def.innerType);
	return schema._zod.optin;
}
const objectProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const def = schema._zod.def;
	const shape = def.shape;
	if (Object.getOwnPropertySymbols(shape).length && handleUnrepresentable(schema, ctx, json, params, "Symbol keys cannot be represented in JSON Schema")) return;
	json.type = "object";
	json.properties = {};
	for (const key in shape) assignProp(json.properties, key, processSchema(shape[key], ctx, {
		...params,
		path: [
			...params.path,
			"properties",
			key
		]
	}));
	const requiredKeys = [];
	for (const key of Object.keys(shape)) {
		const field = def.shape[key];
		if (ctx.io === "input" ? inputOptin(field) === void 0 : field._zod.optout === void 0) requiredKeys.push(key);
	}
	if (requiredKeys.length > 0) json.required = requiredKeys;
	if (def.catchall?._zod.def.type === "never") json.additionalProperties = false;
	else if (!def.catchall) {
		if (ctx.io === "output") json.additionalProperties = false;
	} else if (def.catchall) json.additionalProperties = processSchema(def.catchall, ctx, {
		...params,
		path: [...params.path, "additionalProperties"]
	});
};
const unionProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	const isExclusive = def.inclusive === false;
	const options = def.options.map((x, i) => processSchema(x, ctx, {
		...params,
		path: [
			...params.path,
			isExclusive ? "oneOf" : "anyOf",
			i
		]
	}));
	if (isExclusive) json.oneOf = options;
	else json.anyOf = options;
};
const intersectionProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	const a = processSchema(def.left, ctx, {
		...params,
		path: [
			...params.path,
			"allOf",
			0
		]
	});
	const b = processSchema(def.right, ctx, {
		...params,
		path: [
			...params.path,
			"allOf",
			1
		]
	});
	const isSimpleIntersection = (val) => "allOf" in val && Object.keys(val).length === 1;
	const allOf = [...isSimpleIntersection(a) ? a.allOf : [a], ...isSimpleIntersection(b) ? b.allOf : [b]];
	json.allOf = allOf;
	ctx.intersections.push(allOf);
};
/** JSON object keys are always strings, so a numeric record key schema is re-expressed over the
* numeric-string form the record parser matches. Deferred to `finalize`, after the flatten: a key
* behind a wrapper only carries its own `type` before then, and a union key only has its branches.
*
* A numeric bound cannot apply to a property name, so `minimum` and its siblings are dropped rather
* than carried over: keeping them beside `type: "string"` reproduces the match-nothing schema this
* exists to fix. A key that carries one therefore emits wider than the record parses — `z.record(z.number().min(5), V)`
* accepts `"3"` — which is the deliberate trade, since throwing on it would reject an ordinary schema
* outright. */
function stringifyKeyNames(bySchema, json, visited) {
	if (json.$ref) {
		if (visited.has(json)) return json;
		visited.add(json);
		const def = bySchema.get(json)?.def;
		if (!def) return json;
		const inlined = stringifyKeyNames(bySchema, def, visited);
		return inlined === def ? json : inlined;
	}
	for (const keyword of ["anyOf", "oneOf"]) {
		const branches = json[keyword];
		if (!Array.isArray(branches)) continue;
		const mapped = branches.map((branch) => stringifyKeyNames(bySchema, branch, visited));
		if (mapped.some((branch, i) => branch !== branches[i])) json = {
			...json,
			[keyword]: mapped
		};
	}
	const types = Array.isArray(json.type) ? json.type : [json.type];
	const numericType = !types.includes("string") && types.some((t) => t === "number" || t === "integer");
	const values = json.enum ?? (json.const !== void 0 ? [json.const] : void 0);
	if (!numericType && !values?.some((v) => typeof v === "number")) return json;
	const { minimum, maximum, exclusiveMinimum, exclusiveMaximum, multipleOf, format, id, ...rest } = json;
	if (rest.enum) rest.enum = rest.enum.map((v) => typeof v === "number" ? String(v) : v);
	else if (typeof rest.const === "number") rest.const = String(rest.const);
	if (!numericType) return rest;
	rest.type = "string";
	if (!values) rest.pattern = (types.includes("number") ? number$1 : integer).source;
	return rest;
}
/** Every record of one conversion, so the carriers are found in a single pass rather than once per record. */
const pendingRecords = /* @__PURE__ */ new WeakMap();
function rewriteKeyNames(ctx) {
	const bySchema = /* @__PURE__ */ new Map();
	for (const entry of ctx.seen.values()) if (entry.def && !bySchema.has(entry.schema)) bySchema.set(entry.schema, entry);
	const rewrites = /* @__PURE__ */ new Map();
	for (const record of pendingRecords.get(ctx) ?? []) {
		const seen = ctx.seen.get(record);
		const names = (seen?.def ?? seen?.schema)?.propertyNames;
		if (!names || names === true || rewrites.has(names)) continue;
		const rewritten = stringifyKeyNames(bySchema, names, /* @__PURE__ */ new Set());
		if (rewritten !== names) rewrites.set(names, rewritten);
	}
	if (!rewrites.size) return;
	for (const entry of ctx.seen.values()) for (const carrier of [entry.schema, entry.def]) {
		const rewritten = carrier && rewrites.get(carrier.propertyNames);
		if (rewritten) carrier.propertyNames = rewritten;
	}
}
const recordProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const def = schema._zod.def;
	json.type = "object";
	const keyType = def.keyType;
	const patterns = aggregateChecks(keyType).patterns;
	if (def.mode === "loose" && patterns && patterns.size > 0) {
		const valueSchema = processSchema(def.valueType, ctx, {
			...params,
			path: [
				...params.path,
				"patternProperties",
				"*"
			]
		});
		json.patternProperties = {};
		for (const pattern of patterns) assignProp(json.patternProperties, exactPattern(pattern).source, valueSchema);
	} else {
		if (ctx.target === "draft-07" || ctx.target === "draft-2020-12") {
			json.propertyNames = processSchema(def.keyType, ctx, {
				...params,
				path: [...params.path, "propertyNames"]
			});
			let pending = pendingRecords.get(ctx);
			if (!pending) {
				pending = [];
				pendingRecords.set(ctx, pending);
				ctx.deferred.push(() => rewriteKeyNames(ctx));
			}
			pending.push(schema);
		}
		json.additionalProperties = processSchema(def.valueType, ctx, {
			...params,
			path: [...params.path, "additionalProperties"]
		});
	}
	const keyValues = keyType._zod.values;
	const omittableOnInput = ctx.io === "input" && inputOptin(def.valueType) !== void 0;
	if (keyValues && !def.partial && !omittableOnInput) {
		const validKeyValues = [...keyValues].filter((v) => typeof v === "string" || typeof v === "number");
		if (validKeyValues.length > 0) json.required = validKeyValues.map(String);
	}
};
const nullableProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	const inner = processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	if (ctx.target === "openapi-3.0") {
		seen.ref = def.innerType;
		json.nullable = true;
	} else json.anyOf = [inner, { type: "null" }];
};
const nonoptionalProcessor = (schema, ctx, _json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
};
/** Round-trips a default value through JSON so the emitted schema is guaranteed to be valid JSON.
* A BigInt has no reliable encoding, so it goes through `unrepresentable` like any other
* unrepresentable value. Returns a sentinel when the caller must not write a default of its own. */
const UNREPRESENTABLE_DEFAULT = Symbol();
function serializeDefaultValue(value, schema, ctx, json, params) {
	let unrepresentable = false;
	const serialized = JSON.stringify(value, (_, val) => {
		if (typeof val !== "bigint") return val;
		unrepresentable = true;
		return null;
	});
	if (!unrepresentable) return JSON.parse(serialized);
	handleUnrepresentable(schema, ctx, json, params, "BigInt defaults cannot be represented in JSON Schema");
	return UNREPRESENTABLE_DEFAULT;
}
const defaultProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	const value = serializeDefaultValue(def.defaultValue, schema, ctx, json, params);
	if (value !== UNREPRESENTABLE_DEFAULT) json.default = value;
};
const prefaultProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	if (ctx.io !== "input") return;
	const value = serializeDefaultValue(def.defaultValue, schema, ctx, json, params);
	if (value !== UNREPRESENTABLE_DEFAULT) json._prefault = value;
};
const catchProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	let catchValue;
	try {
		catchValue = def.catchValue(void 0);
	} catch {
		handleUnrepresentable(schema, ctx, json, params, "Dynamic catch values are not supported in JSON Schema");
		return;
	}
	json.default = catchValue;
};
const pipeProcessor = (schema, ctx, _json, params) => {
	const def = schema._zod.def;
	const inIsTransform = def.in._zod.traits.has("$ZodTransform");
	const innerType = ctx.io === "input" ? inIsTransform ? def.out : def.in : def.out;
	processSchema(innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = innerType;
};
const readonlyProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	json.readOnly = true;
};
const optionalProcessor = (schema, ctx, _json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
};
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/classic/errors.js
const _installedErrorProtos = /* @__PURE__ */ new WeakSet([Object.prototype, Error.prototype]);
function _lazyMethod(proto, key, make) {
	Object.defineProperty(proto, key, {
		configurable: true,
		enumerable: false,
		get() {
			const value = make(this);
			Object.defineProperty(this, key, {
				value,
				configurable: true,
				writable: true
			});
			return value;
		},
		set(value) {
			Object.defineProperty(this, key, {
				value,
				configurable: true,
				writable: true
			});
		}
	});
}
const initializer = (inst, issues) => {
	$ZodError.init(inst, issues);
	inst.name = "ZodError";
	const proto = Object.getPrototypeOf(inst);
	if (_installedErrorProtos.has(proto)) return;
	_installedErrorProtos.add(proto);
	_lazyMethod(proto, "format", (self) => (mapper) => formatError(self, mapper));
	_lazyMethod(proto, "flatten", (self) => (mapper) => flattenError(self, mapper));
	_lazyMethod(proto, "addIssue", (self) => (issue) => {
		self.issues.push(issue);
		self.message = JSON.stringify(self.issues, jsonStringifyReplacer, 2);
	});
	_lazyMethod(proto, "addIssues", (self) => (issues) => {
		self.issues.push(...issues);
		self.message = JSON.stringify(self.issues, jsonStringifyReplacer, 2);
	});
	Object.defineProperty(proto, "isEmpty", {
		configurable: true,
		enumerable: false,
		get() {
			return this.issues.length === 0;
		}
	});
};
const ZodRealError = /*@__PURE__*/ $constructor("ZodError", initializer, void 0, { Parent: Error });
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/classic/parse.js
const parse$1 = /* @__PURE__ */ _parse(ZodRealError);
const parseAsync = /* @__PURE__ */ _parseAsync(ZodRealError);
const safeParse = /* @__PURE__ */ _safeParse(ZodRealError);
const safeParseAsync = /* @__PURE__ */ _safeParseAsync(ZodRealError);
const encode = /* @__PURE__ */ _encode(ZodRealError);
const decode = /* @__PURE__ */ _decode(ZodRealError);
const encodeAsync = /* @__PURE__ */ _encodeAsync(ZodRealError);
const decodeAsync = /* @__PURE__ */ _decodeAsync(ZodRealError);
const safeEncode = /* @__PURE__ */ _safeEncode(ZodRealError);
const safeDecode = /* @__PURE__ */ _safeDecode(ZodRealError);
const safeEncodeAsync = /* @__PURE__ */ _safeEncodeAsync(ZodRealError);
const safeDecodeAsync = /* @__PURE__ */ _safeDecodeAsync(ZodRealError);
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/classic/schemas.js
function _ensureDefaultLocale() {
	if (!globalConfig.localeError) config(en_default());
}
function _ensureDefaultMemoizer() {
	if (!globalConfig.memoizer) config({ memoizer: memoizer() });
}
const ZodType = /*@__PURE__*/ $constructor("ZodType", (inst, def) => {
	_ensureDefaultLocale();
	$ZodType.init(inst, def);
	inst.def = def;
	inst.type = def.type;
	return inst;
}, {
	check(...chks) {
		const def = this.def;
		return this.clone(mergeDefs(def, { checks: [...def.checks ?? [], ...chks.map((ch) => typeof ch === "function" ? { _zod: {
			check: ch,
			def: { check: "custom" },
			onattach: []
		} } : ch)] }), { parent: true });
	},
	with(...chks) {
		return this.check(...chks);
	},
	clone(def, params) {
		return clone(this, def, params);
	},
	brand() {
		return this;
	},
	register(reg, meta) {
		reg.add(this, meta);
		return this;
	},
	refine(check, params) {
		return this.check(refine(check, params));
	},
	superRefine(refinement, params) {
		return this.check(superRefine(refinement, params));
	},
	overwrite(fn) {
		return this.check(/* @__PURE__ */ _overwrite(fn));
	},
	optional() {
		return optional(this);
	},
	exactOptional() {
		return exactOptional(this);
	},
	nullable() {
		return nullable(this);
	},
	nullish() {
		return optional(nullable(this));
	},
	nonoptional(params) {
		return nonoptional(this, params);
	},
	array() {
		return array(this);
	},
	or(arg) {
		return union([this, arg]);
	},
	and(arg) {
		return intersection(this, arg);
	},
	transform(tx) {
		return pipe(this, transform(tx));
	},
	default(d) {
		return _default(this, d);
	},
	prefault(d) {
		return prefault(this, d);
	},
	catch(params) {
		return _catch(this, params);
	},
	pipe(target) {
		return pipe(this, target);
	},
	readonly() {
		return readonly(this);
	},
	describe(description) {
		const cl = this.clone();
		globalRegistry.add(cl, { description });
		return cl;
	},
	meta(...args) {
		if (args.length === 0) return globalRegistry.get(this);
		const cl = this.clone();
		globalRegistry.add(cl, args[0]);
		return cl;
	},
	isOptional() {
		return this.safeParse(void 0).success;
	},
	isNullable() {
		return this.safeParse(null).success;
	},
	apply(fn, ...args) {
		return args.length === 0 ? fn(this) : fn(this, ...args);
	},
	get "~standard"() {
		return hide(this, "~standard", {
			...standardProps(this),
			jsonSchema: {
				input: createStandardJSONSchemaMethod(this, "input"),
				output: createStandardJSONSchemaMethod(this, "output")
			}
		});
	},
	set "~standard"(value) {
		own(this, "~standard", value);
	},
	parse: function _parse(data, params) {
		return parse$1(this, data, params, { callee: _parse });
	},
	parseAsync: async function _parseAsync(data, params) {
		return await parseAsync(this, data, params, { callee: _parseAsync });
	},
	safeParse(data, params) {
		return safeParse(this, data, params);
	},
	async safeParseAsync(data, params) {
		return safeParseAsync(this, data, params);
	},
	get spa() {
		return this?.safeParseAsync;
	},
	set spa(value) {
		own(this, "spa", value);
	},
	validate(data, params) {
		return validate(this, data, params);
	},
	validateAsync(data, params) {
		return validateAsync$1(this, data, params);
	},
	encode: function _encode(data, params) {
		return encode(this, data, params, { callee: _encode });
	},
	decode: function _decode(data, params) {
		return decode(this, data, params, { callee: _decode });
	},
	encodeAsync: async function _encodeAsync(data, params) {
		return await encodeAsync(this, data, params, { callee: _encodeAsync });
	},
	decodeAsync: async function _decodeAsync(data, params) {
		return await decodeAsync(this, data, params, { callee: _decodeAsync });
	},
	safeEncode(data, params) {
		return safeEncode(this, data, params);
	},
	safeDecode(data, params) {
		return safeDecode(this, data, params);
	},
	async safeEncodeAsync(data, params) {
		return safeEncodeAsync(this, data, params);
	},
	async safeDecodeAsync(data, params) {
		return safeDecodeAsync(this, data, params);
	},
	toJSONSchema(params) {
		return createToJSONSchemaMethod(this, {})(params);
	},
	get description() {
		return globalRegistry.get(this)?.description;
	},
	get _def() {
		return this._zod.def;
	}
});
/** @internal */
const _ZodString = /*@__PURE__*/ $constructor("_ZodString", (inst, def) => {
	$ZodString.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => stringProcessor(inst, ctx, json, params);
}, /*@__PURE__*/ derived({
	format: (inst) => aggregateChecks(inst).format ?? null,
	minLength: (inst) => aggregateChecks(inst).minimum ?? null,
	maxLength: (inst) => aggregateChecks(inst).maximum ?? null
}, {
	regex(...args) {
		return this.check(/* @__PURE__ */ _regex(...args));
	},
	includes(...args) {
		return this.check(/* @__PURE__ */ _includes(...args));
	},
	startsWith(...args) {
		return this.check(/* @__PURE__ */ _startsWith(...args));
	},
	endsWith(...args) {
		return this.check(/* @__PURE__ */ _endsWith(...args));
	},
	min(...args) {
		return this.check(/* @__PURE__ */ _minLength(...args));
	},
	max(...args) {
		return this.check(/* @__PURE__ */ _maxLength(...args));
	},
	length(...args) {
		return this.check(/* @__PURE__ */ _length(...args));
	},
	nonempty(...args) {
		return this.check(/* @__PURE__ */ _minLength(1, ...args));
	},
	lowercase(params) {
		return this.check(/* @__PURE__ */ _lowercase(params));
	},
	uppercase(params) {
		return this.check(/* @__PURE__ */ _uppercase(params));
	},
	trim() {
		return this.check(/* @__PURE__ */ _trim());
	},
	normalize(...args) {
		return this.check(/* @__PURE__ */ _normalize(...args));
	},
	toLowerCase() {
		return this.check(/* @__PURE__ */ _toLowerCase());
	},
	toUpperCase() {
		return this.check(/* @__PURE__ */ _toUpperCase());
	},
	slugify() {
		return this.check(/* @__PURE__ */ _slugify());
	}
}));
const ZodString = /*@__PURE__*/ $constructor("ZodString", (inst, def) => {
	$ZodString.init(inst, def);
	_ZodString.init(inst, def);
}, {
	email(params) {
		return this.check(/* @__PURE__ */ _email(ZodEmail, params));
	},
	url(params) {
		return this.check(/* @__PURE__ */ _url(ZodURL, params));
	},
	jwt(params) {
		return this.check(/* @__PURE__ */ _jwt(ZodJWT, params));
	},
	emoji(params) {
		return this.check(/* @__PURE__ */ _emoji(ZodEmoji, params));
	},
	guid(params) {
		return this.check(/* @__PURE__ */ _guid(ZodGUID, params));
	},
	uuid(params) {
		return this.check(/* @__PURE__ */ _uuid(ZodUUID, params));
	},
	uuidv4(params) {
		return this.check(/* @__PURE__ */ _uuidv4(ZodUUID, params));
	},
	uuidv6(params) {
		return this.check(/* @__PURE__ */ _uuidv6(ZodUUID, params));
	},
	uuidv7(params) {
		return this.check(/* @__PURE__ */ _uuidv7(ZodUUID, params));
	},
	nanoid(params) {
		return this.check(/* @__PURE__ */ _nanoid(ZodNanoID, params));
	},
	cuid(params) {
		return this.check(/* @__PURE__ */ _cuid(ZodCUID, params));
	},
	cuid2(params) {
		return this.check(/* @__PURE__ */ _cuid2(ZodCUID2, params));
	},
	ulid(params) {
		return this.check(/* @__PURE__ */ _ulid(ZodULID, params));
	},
	base64(params) {
		return this.check(/* @__PURE__ */ _base64(ZodBase64, params));
	},
	base64url(params) {
		return this.check(/* @__PURE__ */ _base64url(ZodBase64URL, params));
	},
	xid(params) {
		return this.check(/* @__PURE__ */ _xid(ZodXID, params));
	},
	ksuid(params) {
		return this.check(/* @__PURE__ */ _ksuid(ZodKSUID, params));
	},
	ipv4(params) {
		return this.check(/* @__PURE__ */ _ipv4(ZodIPv4, params));
	},
	ipv6(params) {
		return this.check(/* @__PURE__ */ _ipv6(ZodIPv6, params));
	},
	cidrv4(params) {
		return this.check(/* @__PURE__ */ _cidrv4(ZodCIDRv4, params));
	},
	cidrv6(params) {
		return this.check(/* @__PURE__ */ _cidrv6(ZodCIDRv6, params));
	},
	e164(params) {
		return this.check(/* @__PURE__ */ _e164(ZodE164, params));
	},
	datetime(params) {
		return this.check(/* @__PURE__ */ _isoDateTime(ZodISODateTime, params));
	},
	date(params) {
		return this.check(/* @__PURE__ */ _isoDate(ZodISODate, params));
	},
	time(params) {
		return this.check(/* @__PURE__ */ _isoTime(ZodISOTime, params));
	},
	duration(params) {
		return this.check(/* @__PURE__ */ _isoDuration(ZodISODuration, params));
	}
});
function string(params) {
	return /* @__PURE__ */ _string(ZodString, params);
}
const ZodStringFormat = /*@__PURE__*/ $constructor("ZodStringFormat", (inst, def) => {
	$ZodStringFormat.init(inst, def);
	_ZodString.init(inst, def);
});
const ZodISODateTime = /*@__PURE__*/ $constructor("ZodISODateTime", (inst, def) => {
	$ZodISODateTime.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodISODate = /*@__PURE__*/ $constructor("ZodISODate", (inst, def) => {
	$ZodISODate.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodISOTime = /*@__PURE__*/ $constructor("ZodISOTime", (inst, def) => {
	$ZodISOTime.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodISODuration = /*@__PURE__*/ $constructor("ZodISODuration", (inst, def) => {
	$ZodISODuration.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodEmail = /*@__PURE__*/ $constructor("ZodEmail", (inst, def) => {
	$ZodEmail.init(inst, def);
	ZodStringFormat.init(inst, def);
});
function email(params) {
	return /* @__PURE__ */ _email(ZodEmail, params);
}
const ZodGUID = /*@__PURE__*/ $constructor("ZodGUID", (inst, def) => {
	$ZodGUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodUUID = /*@__PURE__*/ $constructor("ZodUUID", (inst, def) => {
	$ZodUUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
function uuid(params) {
	return /* @__PURE__ */ _uuid(ZodUUID, params);
}
const ZodURL = /*@__PURE__*/ $constructor("ZodURL", (inst, def) => {
	$ZodURL.init(inst, def);
	ZodStringFormat.init(inst, def);
});
function url(params) {
	return /* @__PURE__ */ _url(ZodURL, params);
}
const ZodEmoji = /*@__PURE__*/ $constructor("ZodEmoji", (inst, def) => {
	$ZodEmoji.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodNanoID = /*@__PURE__*/ $constructor("ZodNanoID", (inst, def) => {
	$ZodNanoID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link ZodCUID2} instead.
* See https://github.com/paralleldrive/cuid.
*/
const ZodCUID = /*@__PURE__*/ $constructor("ZodCUID", (inst, def) => {
	$ZodCUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodCUID2 = /*@__PURE__*/ $constructor("ZodCUID2", (inst, def) => {
	$ZodCUID2.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodULID = /*@__PURE__*/ $constructor("ZodULID", (inst, def) => {
	$ZodULID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodXID = /*@__PURE__*/ $constructor("ZodXID", (inst, def) => {
	$ZodXID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodKSUID = /*@__PURE__*/ $constructor("ZodKSUID", (inst, def) => {
	$ZodKSUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodIPv4 = /*@__PURE__*/ $constructor("ZodIPv4", (inst, def) => {
	$ZodIPv4.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodIPv6 = /*@__PURE__*/ $constructor("ZodIPv6", (inst, def) => {
	$ZodIPv6.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodCIDRv4 = /*@__PURE__*/ $constructor("ZodCIDRv4", (inst, def) => {
	$ZodCIDRv4.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodCIDRv6 = /*@__PURE__*/ $constructor("ZodCIDRv6", (inst, def) => {
	$ZodCIDRv6.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodBase64 = /*@__PURE__*/ $constructor("ZodBase64", (inst, def) => {
	$ZodBase64.init(inst, def);
	ZodStringFormat.init(inst, def);
});
function base64(params) {
	return /* @__PURE__ */ _base64(ZodBase64, params);
}
const ZodBase64URL = /*@__PURE__*/ $constructor("ZodBase64URL", (inst, def) => {
	$ZodBase64URL.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodE164 = /*@__PURE__*/ $constructor("ZodE164", (inst, def) => {
	$ZodE164.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodJWT = /*@__PURE__*/ $constructor("ZodJWT", (inst, def) => {
	$ZodJWT.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodNumber = /*@__PURE__*/ $constructor("ZodNumber", (inst, def) => {
	$ZodNumber.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => numberProcessor(inst, ctx, json, params);
	inst.isFinite = true;
}, /*@__PURE__*/ derived({
	minValue: (inst) => {
		const { minimum, exclusiveMinimum } = aggregateChecks(inst);
		return Math.max(minimum ?? Number.NEGATIVE_INFINITY, exclusiveMinimum ?? Number.NEGATIVE_INFINITY);
	},
	maxValue: (inst) => {
		const { maximum, exclusiveMaximum } = aggregateChecks(inst);
		return Math.min(maximum ?? Number.POSITIVE_INFINITY, exclusiveMaximum ?? Number.POSITIVE_INFINITY);
	},
	isInt: (inst) => {
		const { isInt, multipleOf } = aggregateChecks(inst);
		return !!isInt || !!multipleOf?.some(Number.isSafeInteger);
	},
	format: (inst) => aggregateChecks(inst).format ?? null
}, {
	gt(value, params) {
		return this.check(/* @__PURE__ */ _gt(value, params));
	},
	gte(value, params) {
		return this.check(/* @__PURE__ */ _gte(value, params));
	},
	min(value, params) {
		return this.check(/* @__PURE__ */ _gte(value, params));
	},
	lt(value, params) {
		return this.check(/* @__PURE__ */ _lt(value, params));
	},
	lte(value, params) {
		return this.check(/* @__PURE__ */ _lte(value, params));
	},
	max(value, params) {
		return this.check(/* @__PURE__ */ _lte(value, params));
	},
	int(params) {
		return this.check(int(params));
	},
	safe(params) {
		return this.check(int(params));
	},
	positive(params) {
		return this.check(/* @__PURE__ */ _gt(0, params));
	},
	nonnegative(params) {
		return this.check(/* @__PURE__ */ _gte(0, params));
	},
	negative(params) {
		return this.check(/* @__PURE__ */ _lt(0, params));
	},
	nonpositive(params) {
		return this.check(/* @__PURE__ */ _lte(0, params));
	},
	multipleOf(value, params) {
		return this.check(/* @__PURE__ */ _multipleOf(value, params));
	},
	step(value, params) {
		return this.check(/* @__PURE__ */ _multipleOf(value, params));
	},
	finite() {
		return this;
	}
}));
function number(params) {
	return /* @__PURE__ */ _number(ZodNumber, params);
}
const ZodNumberFormat = /*@__PURE__*/ $constructor("ZodNumberFormat", (inst, def) => {
	$ZodNumberFormat.init(inst, def);
	ZodNumber.init(inst, def);
});
function int(params) {
	return /* @__PURE__ */ _int(ZodNumberFormat, params);
}
const ZodBoolean = /*@__PURE__*/ $constructor("ZodBoolean", (inst, def) => {
	$ZodBoolean.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => booleanProcessor(inst, ctx, json, params);
});
function boolean(params) {
	return /* @__PURE__ */ _boolean(ZodBoolean, params);
}
const ZodUnknown = /*@__PURE__*/ $constructor("ZodUnknown", (inst, def) => {
	$ZodUnknown.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => void 0;
});
function unknown() {
	return /* @__PURE__ */ _unknown(ZodUnknown);
}
const ZodNever = /*@__PURE__*/ $constructor("ZodNever", (inst, def) => {
	$ZodNever.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => neverProcessor(inst, ctx, json, params);
});
function never(params) {
	return /* @__PURE__ */ _never(ZodNever, params);
}
const ZodArray = /*@__PURE__*/ $constructor("ZodArray", (inst, def) => {
	_ensureDefaultMemoizer();
	$ZodArray.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => arrayProcessor(inst, ctx, json, params);
	inst.element = def.element;
}, {
	min(n, params) {
		return this.check(/* @__PURE__ */ _minLength(n, params));
	},
	nonempty(params) {
		return this.check(/* @__PURE__ */ _minLength(1, params));
	},
	max(n, params) {
		return this.check(/* @__PURE__ */ _maxLength(n, params));
	},
	length(n, params) {
		return this.check(/* @__PURE__ */ _length(n, params));
	},
	unwrap() {
		return this.element;
	}
});
function array(element, params) {
	return /* @__PURE__ */ _array(ZodArray, element, params);
}
const ZodObject = /*@__PURE__*/ $constructor("ZodObject", (inst, def) => {
	_ensureDefaultMemoizer();
	$ZodObjectJIT.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => objectProcessor(inst, ctx, json, params);
	installLazyProp(inst, "shape", (self) => self._zod.def.shape, false);
}, {
	keyof() {
		return _enum(Object.keys(this._zod.def.shape));
	},
	catchall(catchall) {
		return this.clone(mergeDefs(this._zod.def, { catchall }));
	},
	passthrough() {
		return this.clone(mergeDefs(this._zod.def, { catchall: unknown() }));
	},
	loose() {
		return this.clone(mergeDefs(this._zod.def, { catchall: unknown() }));
	},
	strict() {
		return this.clone(mergeDefs(this._zod.def, { catchall: never() }));
	},
	strip() {
		return this.clone(mergeDefs(this._zod.def, { catchall: void 0 }));
	},
	extend(incoming) {
		return extend(this, incoming);
	},
	safeExtend(incoming) {
		return safeExtend(this, incoming);
	},
	merge(other) {
		return merge(this, other);
	},
	pick(mask) {
		return pick(this, mask);
	},
	omit(mask) {
		return omit(this, mask);
	},
	partial(...args) {
		return partial(ZodOptional, this, args[0]);
	},
	exactPartial(...args) {
		return partial(ZodExactOptional, this, args[0], "exactPartial");
	},
	required(...args) {
		return required(ZodNonOptional, this, args[0]);
	}
});
function object(shape, params) {
	const def = {
		type: "object",
		shape: shape ?? {},
		...normalizeParams(params)
	};
	return new ZodObject(def);
}
const ZodUnion = /*@__PURE__*/ $constructor("ZodUnion", (inst, def) => {
	$ZodUnion.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => unionProcessor(inst, ctx, json, params);
	inst.options = def.options;
});
function union(options, params) {
	return new ZodUnion({
		type: "union",
		options,
		...normalizeParams(params)
	});
}
const ZodDiscriminatedUnion = /*@__PURE__*/ $constructor("ZodDiscriminatedUnion", (inst, def) => {
	ZodUnion.init(inst, def);
	$ZodDiscriminatedUnion.init(inst, def);
});
function discriminatedUnion(discriminator, options, params) {
	return new ZodDiscriminatedUnion({
		type: "union",
		options,
		discriminator,
		...normalizeParams(params)
	});
}
const ZodIntersection = /*@__PURE__*/ $constructor("ZodIntersection", (inst, def) => {
	$ZodIntersection.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => intersectionProcessor(inst, ctx, json, params);
});
function intersection(left, right) {
	return new ZodIntersection({
		type: "intersection",
		left,
		right
	});
}
const ZodRecord = /*@__PURE__*/ $constructor("ZodRecord", (inst, def) => {
	_ensureDefaultMemoizer();
	$ZodRecord.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => recordProcessor(inst, ctx, json, params);
	inst.keyType = def.keyType;
	inst.valueType = def.valueType;
});
function record(keyType, valueType, params) {
	if (!valueType || !valueType._zod) return new ZodRecord({
		type: "record",
		keyType: string(),
		valueType: keyType,
		...normalizeParams(valueType)
	});
	return new ZodRecord({
		type: "record",
		keyType,
		valueType,
		...normalizeParams(params)
	});
}
const ZodEnum = /*@__PURE__*/ $constructor("ZodEnum", (inst, def) => {
	$ZodEnum.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => enumProcessor(inst, ctx, json, params);
	inst.enum = def.entries;
	inst.options = [...inst._zod.values];
	const keys = new Set(Object.keys(def.entries));
	inst.extract = (values, params) => {
		const newEntries = {};
		for (const value of values) if (keys.has(value)) newEntries[value] = def.entries[value];
		else throw new Error(`Key ${value} not found in enum`);
		return new ZodEnum({
			...def,
			checks: [],
			...normalizeParams(params),
			entries: newEntries
		});
	};
	inst.exclude = (values, params) => {
		const newEntries = { ...def.entries };
		for (const value of values) if (keys.has(value)) delete newEntries[value];
		else throw new Error(`Key ${value} not found in enum`);
		return new ZodEnum({
			...def,
			checks: [],
			...normalizeParams(params),
			entries: newEntries
		});
	};
});
function _enum(values, params) {
	const entries = Array.isArray(values) ? Object.fromEntries(values.map((v) => [v, v])) : values;
	return new ZodEnum({
		type: "enum",
		entries,
		...normalizeParams(params)
	});
}
const ZodLiteral = /*@__PURE__*/ $constructor("ZodLiteral", (inst, def) => {
	$ZodLiteral.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => literalProcessor(inst, ctx, json, params);
	inst.values = new Set(def.values);
	Object.defineProperty(inst, "value", { get() {
		if (def.values.length > 1) throw new Error("This schema contains multiple valid literal values. Use `.values` instead.");
		return def.values[0];
	} });
});
function literal(value, params) {
	return new ZodLiteral({
		type: "literal",
		values: Array.isArray(value) ? value : [value],
		...normalizeParams(params)
	});
}
const ZodTransform = /*@__PURE__*/ $constructor("ZodTransform", (inst, def) => {
	_ensureDefaultMemoizer();
	$ZodTransform.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => transformProcessor(inst, ctx, json, params);
	inst._zod.parse = (payload, _ctx) => {
		if (_ctx.direction === "backward") throw new $ZodEncodeError(inst.constructor.name);
		payload.addIssue = (issue$1) => {
			if (typeof issue$1 === "string") payload.issues.push(issue(issue$1, payload.value, def));
			else {
				const _issue = issue$1;
				if (_issue.fatal) _issue.continue = false;
				_issue.code ?? (_issue.code = "custom");
				if (!("input" in _issue)) _issue.input = payload.value;
				_issue.inst ?? (_issue.inst = inst);
				payload.issues.push(issue(_issue));
			}
		};
		const output = def.transform(payload.value, payload);
		if (output instanceof Promise) return output.then((output) => {
			payload.value = output;
			return payload;
		});
		payload.value = output;
		return payload;
	};
});
function transform(fn) {
	return new ZodTransform({
		type: "transform",
		transform: fn
	});
}
const ZodOptional = /*@__PURE__*/ $constructor("ZodOptional", (inst, def) => {
	$ZodOptional.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function optional(innerType) {
	return new ZodOptional({
		type: "optional",
		innerType
	});
}
const ZodExactOptional = /*@__PURE__*/ $constructor("ZodExactOptional", (inst, def) => {
	$ZodExactOptional.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function exactOptional(innerType) {
	return new ZodExactOptional({
		type: "optional",
		innerType
	});
}
const ZodNullable = /*@__PURE__*/ $constructor("ZodNullable", (inst, def) => {
	$ZodNullable.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => nullableProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function nullable(innerType) {
	return new ZodNullable({
		type: "nullable",
		innerType
	});
}
const ZodDefault = /*@__PURE__*/ $constructor("ZodDefault", (inst, def) => {
	$ZodDefault.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => defaultProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
	inst.removeDefault = inst.unwrap;
});
function _default(innerType, defaultValue) {
	return new ZodDefault({
		type: "default",
		innerType,
		get defaultValue() {
			return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
		}
	});
}
const ZodPrefault = /*@__PURE__*/ $constructor("ZodPrefault", (inst, def) => {
	$ZodPrefault.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => prefaultProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function prefault(innerType, defaultValue) {
	return new ZodPrefault({
		type: "prefault",
		innerType,
		get defaultValue() {
			return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
		}
	});
}
const ZodNonOptional = /*@__PURE__*/ $constructor("ZodNonOptional", (inst, def) => {
	$ZodNonOptional.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => nonoptionalProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function nonoptional(innerType, params) {
	return new ZodNonOptional({
		type: "nonoptional",
		innerType,
		...normalizeParams(params)
	});
}
const ZodCatch = /*@__PURE__*/ $constructor("ZodCatch", (inst, def) => {
	$ZodCatch.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => catchProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
	inst.removeCatch = inst.unwrap;
});
function _catch(innerType, catchValue) {
	return new ZodCatch({
		type: "catch",
		innerType,
		catchValue: typeof catchValue === "function" ? catchValue : constantCatch(catchValue)
	});
}
const ZodPipe = /*@__PURE__*/ $constructor("ZodPipe", (inst, def) => {
	$ZodPipe.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => pipeProcessor(inst, ctx, json, params);
	inst.in = def.in;
	inst.out = def.out;
});
function pipe(in_, out) {
	return new ZodPipe({
		type: "pipe",
		in: in_,
		out
	});
}
const ZodReadonly = /*@__PURE__*/ $constructor("ZodReadonly", (inst, def) => {
	$ZodReadonly.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => readonlyProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function readonly(innerType) {
	return new ZodReadonly({
		type: "readonly",
		innerType
	});
}
const ZodCustom = /*@__PURE__*/ $constructor("ZodCustom", (inst, def) => {
	$ZodCustom.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => customProcessor(inst, ctx, json, params);
});
function refine(fn, _params = {}) {
	return /* @__PURE__ */ _refine(ZodCustom, fn, _params);
}
function superRefine(fn, params) {
	return /* @__PURE__ */ _superRefine(fn, params);
}
//#endregion
//#region ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/classic/iso.js
function datetime(params) {
	return /* @__PURE__ */ _isoDateTime(ZodISODateTime, params);
}
//#endregion
//#region ../protocol/src/flowchart-ids.ts
/** A step's, way out's, variable's or section's id: made once by whoever adds it, never changed, never reused. */
const FlowchartIdSchema = string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "lowercase letters, digits and dashes, at most 63");
const LowercaseUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isLowercaseUuid = (id) => LowercaseUuid.test(id);
/**
* The id of a step, variable or section an operation adds: a lowercase UUID, so no removed one's id
* comes back. Readable ids (`write-the-email`) appear only in job template files.
*/
const NewFlowchartIdSchema = FlowchartIdSchema.refine(isLowercaseUuid, "a lowercase UUID");
/** The way-out ids a kind of step fixes. */
const WAY_OUT = {
	next: "next",
	failed: "failed",
	true: "true",
	else: "else",
	each: "each",
	done: "done",
	otherwise: "otherwise",
	noAnswer: "no-answer"
};
/** The longest rule. */
const MAX_FLOWCHART_RULE_LENGTH = 1e3;
/** The longest example: text, never a path. */
const MAX_FLOWCHART_EXAMPLE_LENGTH = 4e3;
/** One way out of a step. `to` null: no arrow, so a path that takes this way out ends there. */
const FlowchartWayOutSchema = object({
	id: FlowchartIdSchema,
	label: string().max(100),
	to: FlowchartIdSchema.nullable()
});
/** What every step holds: its id, its title as people read it, its section, and its ways out. A step keeps no place: the page lays the flowchart out. */
const everyStepHolds = {
	id: FlowchartIdSchema,
	title: string().trim().min(1).max(120),
	section: FlowchartIdSchema.optional(),
	waysOut: array(FlowchartWayOutSchema).max(21)
};
const RulesSchema = array(string().trim().min(1).max(MAX_FLOWCHART_RULE_LENGTH)).max(50);
const ExamplesSchema = array(string().trim().min(1).max(MAX_FLOWCHART_EXAMPLE_LENGTH)).max(20);
/** How many times an AI, tool or feedback step is tried before it fails. */
const StepTriesSchema = number().int().min(1).max(5);
/** A list of the job's variables, as a step's field names them. */
const StepVariablesSchema = array(FlowchartIdSchema).max(30);
//#endregion
//#region ../protocol/src/session-id.ts
/** The coding agents whose sessions an office shows (SourceSchema). */
const SOURCES = ["claude-code", "codex"];
const sourceOf = (text) => SOURCES.find((source) => text.startsWith(`${source}:`)) ?? null;
/** The id a session, or a subagent, goes by outside its machine: `<source>:<id>`. */
const sessionId = (source, id) => `${source}:${id}`;
/** `text` without its source: a session's bare id. One that names no source known here, such as an id that is bare already, stays as it is. */
function bareId(text) {
	const source = sourceOf(text);
	return source ? text.slice(source.length + 1) : text;
}
//#endregion
//#region ../protocol/src/facts.ts
/** ISO time, with Z or an offset. */
const Time$2 = datetime({ offset: true });
/** Tool-specific detail that views never rely on. */
const Extra = record(string(), unknown()).optional();
/**
* The coding agent a session runs in (SOURCES). A peer refuses a whole message that names a source it
* doesn't know, so a data layer sends one other than `claude-code` only to a server that says it takes
* it (the `sources` of `session-sharing`).
*/
const SourceSchema = _enum(SOURCES);
/** A project: one code repository, by its id (see projectId) and a short name. */
const ProjectSchema = object({
	id: string().min(1),
	name: string().min(1)
});
/**
* Where a file or a command lands when it isn't in the session's own project (#74): `project` is
* the repo it is in, and `away` is true when that repo is outside the session's folder, so the
* agent is working away from home; a repo inside the folder (a workspace above several repos) has
* `project` and no `away`. Both absent: the session's own project, as for a peer that predates
* them. A data layer sends them only to a server that said it reads them (`welcome`), and only for
* a project the server's office holds; anything else stays on the machine.
*/
const Elsewhere = {
	project: ProjectSchema.optional(),
	away: boolean().optional()
};
const FileKeyHex = string().regex(new RegExp(`^[0-9a-f]{32}$`), `32 lower-case hex characters`);
/** A file's own name: the last segment of its path, as written, with no `/`. */
const FileName = string().min(1).max(500).refine((name) => !name.includes("/"), "the file's own name, with no `/`");
const SessionFactSchema = object({
	id: string().min(1),
	source: SourceSchema,
	lead: string().min(1),
	title: string().nullable(),
	titleFrom: _enum(["source", "branch"]),
	branch: string().nullable(),
	checkout: string().optional(),
	lastActive: Time$2,
	status: _enum(["active", "idle"]),
	lights: _enum(["on", "off"]),
	contextWindow: number().int().positive().optional(),
	takesMessages: literal(true).optional(),
	hooks: literal(true).optional(),
	asksExperts: literal(true).optional(),
	multiplayer: literal(true).optional(),
	multiplayerElsewhere: _enum(["run-there", "joined-there"]).optional(),
	agreesOnConflicts: literal(true).optional(),
	copiedFrom: array(string().min(1).max(200)).max(20).optional(),
	openTodos: number().int().nonnegative().optional(),
	extra: Extra
});
const TokenCount = number().int().nonnegative();
/** The longest workflow description. */
const MAX_WORKFLOW_DESCRIPTION_LENGTH = 1e3;
const TokenCounts = object({
	input: TokenCount,
	cacheWrite: TokenCount,
	cacheWrite1h: TokenCount,
	cacheRead: TokenCount,
	output: TokenCount
});
const AgentFactSchema = object({
	id: string().min(1),
	source: SourceSchema,
	session: string().min(1),
	startedBy: string().min(1).nullable(),
	agentType: string().nullable(),
	task: string().nullable(),
	status: _enum([
		"working",
		"idle",
		"done",
		"stalled",
		"stopped",
		"failed"
	]),
	statusSince: Time$2,
	lastActive: Time$2,
	doing: object({
		kind: _enum([
			"write",
			"read",
			"run",
			"search",
			"talk"
		]),
		file: string().optional(),
		name: FileName.optional(),
		since: Time$2,
		...Elsewhere
	}).nullable(),
	usage: TokenCounts.extend({
		model: string().min(1),
		context: TokenCount,
		over100k: TokenCounts,
		at: Time$2
	}).nullable(),
	checkout: string().optional(),
	branch: string().nullable().optional(),
	checkIns: array(object({
		with: string().min(1),
		kind: _enum(["talk", "read"]),
		since: Time$2
	})).max(20).optional(),
	workflow: object({
		id: string().min(1),
		phase: string().max(100),
		label: string().max(200)
	}).optional(),
	extra: Extra
});
/**
* A Claude Code workflow run (the Workflow tool, also used by ultracode): `id` is its run id, so a
* new run is a new workflow and an ended one doesn't change again. `startedBy` is the agent whose
* Workflow call started it. Its agents are AgentFacts with `workflow.id` naming it; at most
* MAX_WORKFLOW_AGENTS of them are sent, and `moreAgents` counts the rest. `status`: running while
* it writes, stalled once it has been quiet a while and idle after longer, with no end record;
* done, stopped or failed once it ended. `usage.tokens`: its tokens, counted by Claude Code when it
* ended, summed over its agents before. A data layer cuts each text to its MAX_* limit.
*/
const WorkflowFactSchema = object({
	id: string().min(1),
	session: string().min(1),
	startedBy: string().min(1),
	name: string().min(1).max(200),
	description: string().max(MAX_WORKFLOW_DESCRIPTION_LENGTH).optional(),
	phases: array(object({
		title: string().max(100),
		detail: string().max(500).optional()
	})).max(30),
	status: _enum([
		"running",
		"stalled",
		"idle",
		"done",
		"stopped",
		"failed"
	]),
	startedAt: Time$2,
	endedAt: Time$2.optional(),
	usage: object({ tokens: TokenCount }).optional(),
	moreAgents: number().int().positive().optional(),
	extra: Extra
});
/**
* An edit or a read, in one of two forms. The path form (`file`, relative to its repo's root, with
* forward slashes) only comes from a data layer before isoplan-app#480. The key form keeps the path
* on the machine: `key` is the file's key and `name` its own name, for the floor. A data layer
* sends the key form only to a server whose `welcome` says `fileKeys`, and to any other server no
* file facts at all. A data layer's own facts, before they leave the machine, carry both.
*
* A file's key is the first FILE_KEY_LENGTH hex characters, lower case, of HMAC-SHA256 with the
* repo's root commit SHA as the key (`git rev-list --max-parents=0 HEAD`; the lowest when there
* are several) and the file's repo-relative path, with forward slashes and lower-cased, as the
* message. Every clone of a repo has the same root commit, so every teammate's data layer gives a
* file the same key, and the office server, which never sees the root commit, can match keys but
* can't turn one back into a path. A clone without its root commit (a shallow one) has no key, so
* its data layer sends no file facts. A file in another repo (Elsewhere) is keyed with that
* repo's root commit.
*
* One is known by its agent, key (or file) and project, so one agent's README.md at home and in
* another repo are two.
*
* `branch` (isoplan-app#484): on an edit, the branch of the checkout the file was edited in, which
* may not be the session's own (an agent can write in a sibling worktree by path), so a conflict
* note names where the edit really is. Absent on a read, with HEAD detached, and from a data layer
* before it; the server then goes by the agent's branch, then the session's.
*/
const FileFactFields = object({
	agent: string().min(1),
	file: string().min(1).optional(),
	key: FileKeyHex.optional(),
	name: FileName.optional(),
	branch: string().min(1).optional(),
	at: Time$2,
	...Elsewhere,
	extra: Extra
});
const FileFactSchema = FileFactFields.refine((fact) => fact.file !== void 0 || fact.key !== void 0 && fact.name !== void 0, "either `file`, or `key` and `name`");
/**
* A folder or a glob in a repo (protocol 0.15.0), relative to the repo's root, with forward slashes:
* `.` for the root itself, or named parts (`packages/server`, `docs/adr/*.md`) with no empty, `.` or
* `..` part, no `\` and no `:`. An expert's area is written into its file on another machine, so a
* path can never point outside the repo.
*/
const AreaPathSchema = string().min(1).max(1e3).refine((path) => !path.includes("\\"), "forward slashes, never `\\`").refine((path) => !path.includes(":"), "a path with no `:`, which Windows reads as a drive or a file's stream").refine((path) => path === "." || !path.split("/").some((part) => part === "" || part === "." || part === ".."), "`.` itself, or a relative path of named parts, with no empty, `.` or `..` part");
const Count = number().int().nonnegative();
/**
* How much a session's agents worked in one folder of a repo (protocol 0.15.0), so the server can
* suggest creating an expert on it (isoplan-app ADR 0013). Counts only: never file contents, search patterns or
* results. `folder` is relative to its repo's root (AreaPathSchema). `reads`: files read in it;
* `searches`: searches in it (Grep, Glob and the like); `tokens`: what their results took, estimated
* as characters / 4; `ms`: the time from those calls to their results; `corrections`: the person's
* corrections while the agent worked there (an interrupt, a turned-down tool call, or a message
* telling it it was wrong). A subagent's calls count to its session's areas. The counts only grow
* while the session lasts, so each one sent replaces the last. One is known by its folder and
* project, as a file fact is, and it is sent under the same rules (Elsewhere).
*/
const AreaFactSchema = object({
	folder: AreaPathSchema,
	reads: Count,
	searches: Count,
	tokens: TokenCount,
	ms: Count,
	corrections: Count,
	...Elsewhere
});
const WaitFactSchema = object({
	waiter: string().min(1),
	on: string().min(1),
	since: Time$2,
	extra: Extra
});
/**
* An agent's final report. One the secret scan matched, and its owner hasn't released, is
* `withheld`: its `text` then only says so, and the report follows once the owner releases it by
* `withheld.id`, a random id for this one text. A newer report of the same agent gets a new id.
* `cut` (protocol 0.15.1 on): the text was longer than MAX_REPORT_LENGTH, so the data layer kept
* its start, cut it to fit and ended it in "…", before the secret scan. A longer `text` still
* parses, because a data layer before 0.15.1 sends the whole report, and a server refuses a facts
* message that doesn't parse.
*/
const ReportFactSchema = object({
	agent: string().min(1),
	at: Time$2,
	text: string(),
	cut: literal(true).optional(),
	withheld: object({ id: string().min(1) }).optional(),
	extra: Extra
});
/**
* A question an agent asked its owner, open until it is answered, so the floor can show it and the
* owner can answer it there. One of the named cases of session-derived text leaving a machine: the
* server keeps it only for the retention period. `id` is the tool call's own id. An option's
* `preview` (protocol 0.11.0 on) is the option's preview as the agent gave it, which Claude Code
* shows when the option is focused. `answerable`: the session's own hooks module is waiting for it,
* so an answer from the floor answers the dialog itself. `asMessage` (protocol 0.11.0 on): the
* question can be answered from the floor even though the hooks module didn't see it asked (it was
* asked before the plugin loaded): the plugin stops the agent's turn, which closes the dialog, and
* submits the answers as the owner's own message. It never comes with `answerable` or `withheld`.
* With neither, the floor shows the question read-only, and it is answered in the terminal.
* `withheld`: the secret scan matched its text, or the patterns couldn't be read, so `questions` is
* only a placeholder; it is answered in the terminal. `gate` (isoplan-app#363): a decision gate the
* office server shows as a question, answered only by picking one of its options; a data layer never sends it.
* `ownWords` (isoplan-app#530), only with `gate`: its owner may answer it in words of their own too.
*/
const QuestionFactSchema = object({
	id: string().min(1),
	agent: string().min(1),
	at: Time$2,
	questions: array(object({
		question: string().min(1),
		header: string(),
		options: array(object({
			label: string().min(1),
			description: string(),
			preview: string().optional()
		})),
		multiSelect: boolean()
	})).min(1),
	answerable: literal(true).optional(),
	asMessage: literal(true).optional(),
	withheld: literal(true).optional(),
	gate: literal(true).optional(),
	ownWords: literal(true).optional(),
	extra: Extra
});
/** The longest spec a task carries: MAX_TASK_LENGTH, so a task's spec fits a spin-off's task. */
const MAX_TASK_SPEC_LENGTH = 4e3;
/** A task's or an attempt's id, as the server gives it. */
const TaskIdSchema = string().regex(/^[A-Za-z0-9_-]{1,100}$/, "letters, digits, `_` and `-`, at most 100");
/**
* Where a task stands. ready: it can be attempted (again, after a failed attempt). working: its
* attempt is at it. waiting: its attempt escalated, and its lead must act. needs-you: it is held for a
* person. done: an attempt succeeded. failed: MAX_FAILED_ATTEMPTS attempts failed. cancelled: its lead cancelled it. Done,
* failed and cancelled are its end.
*/
const TaskStateSchema = _enum([
	"ready",
	"working",
	"waiting",
	"needs-you",
	"done",
	"failed",
	"cancelled"
]);
/** Where an attempt stands: as its task, while it owns it; done or failed once it reported; failed once its session stopped without reporting and it was replaced or its task failed; cancelled when it stopped owning it otherwise. */
const AttemptStateSchema = _enum([
	"working",
	"waiting",
	"needs-you",
	"done",
	"failed",
	"cancelled"
]);
/** What a report says of its task (isoplan-app CONTEXT.md, Outcome). */
const OutcomeSchema = _enum(["succeeded", "failed"]);
/**
* A task, by its `id`. `spec`: what is to be done; null once the retention period after its last
* change has deleted it, which for a settled task is when it settled. `deps`: the tasks it depends on, which must be done before an attempt starts.
* `lead`: the session that created it, which alone starts its attempts; `createdBy`: that session's
* account. `attempt`: its latest attempt, which owns it; `failures`: how many of its attempts failed.
*/
const TaskFactSchema = object({
	id: TaskIdSchema,
	spec: string().min(1).max(MAX_TASK_SPEC_LENGTH).nullable(),
	deps: array(TaskIdSchema).max(50),
	lead: string().min(1),
	createdBy: object({
		id: string().min(1),
		name: string()
	}),
	state: TaskStateSchema,
	attempt: TaskIdSchema.nullable(),
	failures: number().int().min(0).max(3),
	createdAt: Time$2,
	settledAt: Time$2.optional()
});
/** An attempt, by its `id`: `session` working on `task`; `outcome` once it reported. */
const AttemptFactSchema = object({
	id: TaskIdSchema,
	task: TaskIdSchema,
	session: string().min(1),
	state: AttemptStateSchema,
	outcome: OutcomeSchema.nullable(),
	startedAt: Time$2,
	endedAt: Time$2.optional()
});
const FactsSchema = object({
	session: SessionFactSchema,
	agents: array(AgentFactSchema),
	edits: array(FileFactSchema),
	reads: array(FileFactSchema),
	waits: array(WaitFactSchema),
	reports: array(ReportFactSchema),
	/** Absent from a data layer that doesn't report questions, which is the same as none. */
	questions: array(QuestionFactSchema).optional(),
	/** Absent from a data layer that doesn't report workflows, which is the same as none. */
	workflows: array(WorkflowFactSchema).optional(),
	/** Absent from a data layer that doesn't report areas, which is the same as none. */
	areas: array(AreaFactSchema).optional()
});
/** The records that changed, each replacing the one with the same key. */
const FactUpsertSchema = object({
	session: SessionFactSchema.optional(),
	agents: array(AgentFactSchema).optional(),
	edits: array(FileFactSchema).optional(),
	reads: array(FileFactSchema).optional(),
	waits: array(WaitFactSchema).optional(),
	reports: array(ReportFactSchema).optional(),
	questions: array(QuestionFactSchema).optional(),
	workflows: array(WorkflowFactSchema).optional(),
	areas: array(AreaFactSchema).optional()
});
const FileKey = FileFactFields.pick({
	agent: true,
	file: true,
	key: true,
	project: true
});
/**
* The keys of records that went away: an agent by its id, an edit or read by agent, key (or file,
* from a data layer before isoplan-app#480) and project (absent for the session's own), a
* wait by waiter and on, a report by its agent, a question or a workflow by its id. The session itself goes with
* the connection. `questionOutcomes`: how each question in `questions` ended, by its id: `answered`,
* in the terminal or from the floor, or `abandoned`, with no answer (interrupted, or a new prompt
* came first). Absent, or without a question's id, from a peer that doesn't say (protocol 0.3.5 on).
* An area is never removed: it goes with its session.
*/
const FactRemoveSchema = object({
	agents: array(string().min(1)).optional(),
	edits: array(FileKey).optional(),
	reads: array(FileKey).optional(),
	waits: array(WaitFactSchema.pick({
		waiter: true,
		on: true
	})).optional(),
	reports: array(string().min(1)).optional(),
	questions: array(string().min(1)).optional(),
	questionOutcomes: record(string().min(1), _enum(["answered", "abandoned"])).optional(),
	workflows: array(string().min(1)).optional()
});
//#endregion
//#region ../protocol/src/flowchart-values.ts
/** What a variable holds: text, a number, yes or no, one of a list of choices, or a list of texts. */
const FLOWCHART_VARIABLE_TYPES = [
	"text",
	"number",
	"yes-or-no",
	"one-of",
	"list"
];
/** The longest text a variable holds in a run. */
const MAX_VARIABLE_TEXT_LENGTH = 2e4;
/** The longest item of a list. */
const MAX_LIST_ITEM_LENGTH = 1e3;
/** The longest text a job fixes as a step's value. */
const MAX_FIXED_VALUE_LENGTH = 2e3;
/** A variable of a job: its name as people read it, its type, and a one-of's choices (`options`, on a one-of only). */
const FlowchartVariableSchema = object({
	id: FlowchartIdSchema,
	name: string().trim().min(1).max(60),
	type: _enum(FLOWCHART_VARIABLE_TYPES),
	options: array(string().trim().min(1).max(100)).max(20).optional()
}).refine((variable) => variable.options === void 0 || variable.type === "one-of", {
	path: ["options"],
	message: "only a one-of variable has choices"
});
/** What a variable holds in a run: text; a number; yes or no as a boolean; one of a list as its option's text; a list as texts. */
const FlowchartValueSchema = union([
	string().max(MAX_VARIABLE_TEXT_LENGTH),
	number().finite(),
	boolean(),
	array(string().max(MAX_LIST_ITEM_LENGTH)).max(500)
]);
/** A value a job fixes for a step, such as the 20 an if/else compares with. */
const FlowchartFixedValueSchema = union([
	string().max(MAX_FIXED_VALUE_LENGTH),
	number().finite(),
	boolean()
]);
/** A value a step is given: a variable's, or one fixed in the job. */
const ValueFromSchema = union([object({ variable: FlowchartIdSchema }), object({ fixed: FlowchartFixedValueSchema })]);
/**
* Null when `value` fits `variable`'s type (a one-of: one of its options), else why not, in words.
* Used by the runner (an AI step's outputs, an owner's change at a review step), the server (an
* owner's change at a review step, from what waits there) and the page.
*/
function whyAValueDoesNotFit(variable, value) {
	const name = `"${variable.name}"`;
	switch (variable.type) {
		case "text":
			if (typeof value !== "string") return `${name} holds text.`;
			if (value.length > 2e4) return `${name} holds at most ${MAX_VARIABLE_TEXT_LENGTH.toLocaleString("en")} characters.`;
			return null;
		case "number": return typeof value === "number" && Number.isFinite(value) ? null : `${name} holds a number.`;
		case "yes-or-no": return typeof value === "boolean" ? null : `${name} holds yes or no.`;
		case "one-of": {
			const options = variable.options ?? [];
			if (options.length === 0) return `${name} has no choices yet.`;
			return typeof value === "string" && options.includes(value) ? null : `${name} holds one of: ${options.join(", ")}.`;
		}
		case "list":
			if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) return `${name} holds a list of texts.`;
			if (value.length > 500) return `${name} holds at most 500 items.`;
			if (value.some((item) => item.length > 1e3)) return `Each item of ${name} holds at most ${MAX_LIST_ITEM_LENGTH.toLocaleString("en")} characters.`;
			return null;
	}
}
//#endregion
//#region ../protocol/src/flowchart-steps-ai-and-tool.ts
/** What an AI or tool step does in a trial run (#423): do it, or only show what it would do. */
const IN_A_TRIAL_RUN = ["do-it", "only-show"];
/** The longest brief of an AI step. */
const MAX_STEP_BRIEF_LENGTH = 8e3;
/**
* Claude Code's built-in tools that run commands or write files. An AI step never lists them: it
* gets them only by its `runsCommandsAndWritesFiles` setting.
*/
const TOOLS_THAT_RUN_COMMANDS_OR_WRITE_FILES = [
	"Bash",
	"PowerShell",
	"Write",
	"Edit",
	"NotebookEdit"
];
/**
* An AI step's repo: one with a remote, never a folder on one computer (`local:`, in any case).
* Whether the office takes it is the office server's to check at Save.
*/
const RepoSchema = ProjectSchema.refine((repo) => !repo.id.toLowerCase().startsWith("local:"), "a repo with a remote, never a folder on one computer");
const ToolName$1 = string().min(1).max(200);
/**
* A step that does its work with AI. Its `brief` ("" while half-made), its `inputs` and the
* `outputs` it gives; the `tools` it may use, as Claude Code names them; the `experts` it may ask,
* by key; its own `rules` and `examples`, beside the job's; `repo`, the code it works on (absent:
* none); `runsCommandsAndWritesFiles`, "Run commands and write files on this computer", under
* Advanced (absent: it doesn't, and is never given TOOLS_THAT_RUN_COMMANDS_OR_WRITE_FILES);
* `inTrialRun` (absent: as whatAStepDoesInATrialRun says); `tries` (absent: its computer's
* `stepTries`). It fails after its last try: by its `failed` way out if it has one, giving why in
* `givesWhyItFailed`, else that path ends.
*/
const AiStepSchema = object({
	...everyStepHolds,
	kind: literal("ai"),
	brief: string().max(MAX_STEP_BRIEF_LENGTH),
	inputs: StepVariablesSchema,
	outputs: StepVariablesSchema,
	tools: array(ToolName$1).max(50),
	experts: array(string().min(1).max(63)).max(20),
	rules: RulesSchema,
	examples: ExamplesSchema,
	repo: RepoSchema.optional(),
	runsCommandsAndWritesFiles: literal(true).optional(),
	inTrialRun: _enum(IN_A_TRIAL_RUN).optional(),
	tries: StepTriesSchema.optional(),
	givesWhyItFailed: FlowchartIdSchema.optional()
});
/** One input of a tool step: named as the tool names it, with a dotted name for a field inside an object input (`values.stage`, `filter.op`). */
const ToolStepInputSchema = object({
	name: string().trim().min(1).max(100),
	from: ValueFromSchema.optional()
});
/**
* A step that uses `tool` once. `needs`: what a job template says the step needs, such as "send an
* email" (#420). The runner builds the tool's input from `inputs`, a text given where the tool takes
* a list going as a list of one, and reads `outputs` from what the tool gives back. `inTrialRun`,
* `tries`, `failed` and `givesWhyItFailed` as an AI step's.
*/
const ToolStepSchema = object({
	...everyStepHolds,
	kind: literal("tool"),
	tool: ToolName$1.optional(),
	needs: string().min(1).max(200).optional(),
	inputs: array(ToolStepInputSchema).max(30),
	outputs: StepVariablesSchema,
	inTrialRun: _enum(IN_A_TRIAL_RUN).optional(),
	tries: StepTriesSchema.optional(),
	givesWhyItFailed: FlowchartIdSchema.optional()
});
//#endregion
//#region ../protocol/src/flowchart-steps-logic.ts
/** How an if/else tests its variable. */
const IF_ELSE_TESTS = [
	"is",
	"is-not",
	"is-more-than",
	"is-less-than",
	"is-at-most",
	"is-at-least",
	"is-empty"
];
/** Where a run starts. Its panel shows the job's `schedule`. A job has exactly one, and no arrow goes into it. */
const StartStepSchema = object({
	...everyStepHolds,
	kind: literal("start")
});
/**
* Takes `true` when `variable test with` holds, and `else` otherwise. `is-empty` needs no `with`. A
* yes-or-no is tested against a fixed `true` or `false`.
*/
const IfElseStepSchema = object({
	...everyStepHolds,
	kind: literal("if-else"),
	variable: FlowchartIdSchema.optional(),
	test: _enum(IF_ELSE_TESTS),
	with: ValueFromSchema.optional()
});
/**
* Takes the first of its own ways out whose `label` equals `variable`'s value as text (a yes or no
* as `yes` or `no`), else `otherwise`. Its labels are data: the page edits them as the values matched.
*/
const SwitchStepSchema = object({
	...everyStepHolds,
	kind: literal("switch"),
	variable: FlowchartIdSchema.optional()
});
/**
* Gives `each` one of `list` at a time, in the list's order, by its `each` way out. That one is over
* when its path ends, waits at a review step, or comes back to this for each; it then gives the
* next. When the list is done, it goes on by `done`. A path given one leaves it early when it
* reaches the step its `done` arrow leads to: it then gives no more and doesn't take `done` again,
* and the path goes on from that step. A path inside nested for eaches that reaches an outer one's
* `done` step leaves it and every for each it entered inside it. A path that waits keeps its place
* in each for each it is in, and carries on from its answer.
*
* A run holds one set of variables, and each one given carries on with them, so a counter counts
* across the list. A path that waits at a review step keeps a copy of the variables as they were
* then: it carries on from its answer with that copy and the answer's changes, and what it sets after
* that is its own, not the run's.
*/
const ForEachStepSchema = object({
	...everyStepHolds,
	kind: literal("for-each"),
	list: FlowchartIdSchema.optional(),
	each: FlowchartIdSchema.optional()
});
/** Adds one to `counts`, which is 0 when a run starts. */
const CounterStepSchema = object({
	...everyStepHolds,
	kind: literal("counter"),
	counts: FlowchartIdSchema.optional()
});
/**
* A step where a job waits for its owner, with the run's variables: `as` a draft or a question; it
* shows them `shows`, and lets them change `canChange`, each of which takes what they changed (so a
* review step gives the variables it lets them change, and may show one not set yet). They answer
* with one of its own ways out; `givesTheAnswer` is the label of the answer taken;
* `givesWhatWasChanged` is text naming each changed variable as it was and as it is ("" when nothing
* changed); `givesTheCorrection` is the correction given on an answer in `correctionOn`. It waits
* `waitsForHours` (absent: its computer's `reviewWaitsForHours`), and when that passes with no
* answer it takes `no-answer`, which every review step has.
*/
const ReviewStepSchema = object({
	...everyStepHolds,
	kind: literal("review"),
	as: _enum(["draft", "question"]),
	shows: StepVariablesSchema,
	canChange: StepVariablesSchema,
	correctionOn: array(FlowchartIdSchema).max(20),
	waitsForHours: number().int().min(1).max(720).optional(),
	givesTheAnswer: FlowchartIdSchema.optional(),
	givesWhatWasChanged: FlowchartIdSchema.optional(),
	givesTheCorrection: FlowchartIdSchema.optional()
});
/**
* A step that works `correction`, with the values of `whatWasCorrected`, into what each AI step in
* `improves` learned, with AI on its owner's computer. It is tried `tries` times (absent: its
* computer's `stepTries`), and fails as a get, set or remove does too: by its `failed` way out if it
* has one, giving why in `givesWhyItFailed`, else that path ends.
*/
const FeedbackStepSchema = object({
	...everyStepHolds,
	kind: literal("feedback"),
	correction: FlowchartIdSchema.optional(),
	whatWasCorrected: StepVariablesSchema,
	improves: array(FlowchartIdSchema).max(20),
	tries: StepTriesSchema.optional(),
	givesWhyItFailed: FlowchartIdSchema.optional()
});
/** The longest key, joined. */
const MAX_STORAGE_KEY_LENGTH = 2e3;
/** The most days a set keeps its value. */
const MAX_KEPT_FOR_DAYS = 3650;
const Key$2 = array(union([object({ text: string().min(1).max(200) }), object({ variable: FlowchartIdSchema })])).max(10);
/**
* Sets `givesTheValue` to the value kept under its key. When nothing is kept there, the variable
* takes its type's empty value ("", 0, no, an empty list), and a one-of is left unset.
* `givesWhetherFound` is yes or no.
*/
const GetStepSchema = object({
	...everyStepHolds,
	kind: literal("get"),
	key: Key$2,
	givesTheValue: FlowchartIdSchema.optional(),
	givesWhetherFound: FlowchartIdSchema.optional(),
	givesWhyItFailed: FlowchartIdSchema.optional()
});
/**
* Keeps `value` under its key, for `keptForDays` (absent: until removed). `how: "add"` adds a number
* to the one kept, which counts as 0 when absent, as one act on the office.
*/
const SetStepSchema = object({
	...everyStepHolds,
	kind: literal("set"),
	key: Key$2,
	value: ValueFromSchema.optional(),
	how: _enum(["replace", "add"]),
	keptForDays: number().int().min(1).max(MAX_KEPT_FOR_DAYS).optional(),
	givesWhyItFailed: FlowchartIdSchema.optional()
});
/** Removes what is kept under its key. */
const RemoveStepSchema = object({
	...everyStepHolds,
	kind: literal("remove"),
	key: Key$2,
	givesWhyItFailed: FlowchartIdSchema.optional()
});
//#endregion
//#region ../protocol/src/flowchart-steps.ts
const FIXED_WAY_OUT_IDS$1 = new Set(Object.values(WAY_OUT));
const FIXED_LABEL = {
	next: "",
	failed: "if it fails",
	true: "true",
	else: "else",
	each: "each one",
	done: "when done",
	otherwise: "otherwise",
	"no-answer": "no answer in time"
};
const optionalWaysOut = { waysOut: array(FlowchartWayOutSchema).max(21).optional() };
/** A step as an operation carries it: the twelve kinds with `waysOut` optional and no ways-out rule, so an agent can send a step without writing its kind's ways out. */
const FlowchartStepInputSchema = discriminatedUnion("kind", [
	StartStepSchema.extend(optionalWaysOut),
	AiStepSchema.extend(optionalWaysOut),
	ToolStepSchema.extend(optionalWaysOut),
	ReviewStepSchema.extend(optionalWaysOut),
	IfElseStepSchema.extend(optionalWaysOut),
	SwitchStepSchema.extend(optionalWaysOut),
	ForEachStepSchema.extend(optionalWaysOut),
	CounterStepSchema.extend(optionalWaysOut),
	FeedbackStepSchema.extend(optionalWaysOut),
	GetStepSchema.extend(optionalWaysOut),
	SetStepSchema.extend(optionalWaysOut),
	RemoveStepSchema.extend(optionalWaysOut)
]);
const sameAs = (waysOut, ids) => waysOut.length === ids.length && ids.every((id, i) => waysOut[i]?.id === id && waysOut[i]?.label === FIXED_LABEL[id]);
/** Whether `waysOut` are some of a switch's or review step's own, then `last`. */
const ownThen = (waysOut, last) => sameAs(waysOut.slice(-1), [last]) && waysOut.slice(0, -1).every((wayOut) => !FIXED_WAY_OUT_IDS$1.has(wayOut.id));
/** Null when a step's ways out are its kind's, else what they must be. */
function whatItsWaysOutMustBe(step) {
	const { waysOut } = step;
	switch (step.kind) {
		case "start":
		case "counter": return sameAs(waysOut, [WAY_OUT.next]) ? null : "one way out: next, with no label";
		case "if-else": return sameAs(waysOut, [WAY_OUT.true, WAY_OUT.else]) ? null : "true, \"true\", then else, \"else\"";
		case "for-each": return sameAs(waysOut, [WAY_OUT.each, WAY_OUT.done]) ? null : "each, \"each one\", then done, \"when done\"";
		case "switch": return ownThen(waysOut, WAY_OUT.otherwise) ? null : "its own, none with a fixed way out's id, then otherwise, \"otherwise\"";
		case "review": return ownThen(waysOut, WAY_OUT.noAnswer) ? null : "its answers, none with a fixed way out's id, then no-answer, \"no answer in time\"";
		default: return sameAs(waysOut, [WAY_OUT.next]) || sameAs(waysOut, [WAY_OUT.next, WAY_OUT.failed]) ? null : "next, with no label, then failed, \"if it fails\", or nothing more";
	}
}
function waysOutOfItsKind(step, context) {
	const seen = /* @__PURE__ */ new Set();
	step.waysOut.forEach((wayOut, i) => {
		if (seen.has(wayOut.id)) context.addIssue({
			code: "custom",
			path: [
				"waysOut",
				i,
				"id"
			],
			message: "each way out's id is used once"
		});
		seen.add(wayOut.id);
	});
	const mustBe = whatItsWaysOutMustBe(step);
	if (mustBe !== null) context.addIssue({
		code: "custom",
		path: ["waysOut"],
		message: `a ${step.kind} step's ways out: ${mustBe}`
	});
	if ("givesWhyItFailed" in step && step.givesWhyItFailed !== void 0 && !seen.has(WAY_OUT.failed)) context.addIssue({
		code: "custom",
		path: ["givesWhyItFailed"],
		message: "only a step with a way out for failing gives why it failed"
	});
}
/** A step of a job, of one of the twelve kinds, with its kind's ways out. */
const FlowchartStepSchema = discriminatedUnion("kind", [
	StartStepSchema,
	AiStepSchema,
	ToolStepSchema,
	ReviewStepSchema,
	IfElseStepSchema,
	SwitchStepSchema,
	ForEachStepSchema,
	CounterStepSchema,
	FeedbackStepSchema,
	GetStepSchema,
	SetStepSchema,
	RemoveStepSchema
]).superRefine(waysOutOfItsKind);
WAY_OUT.next, WAY_OUT.next, WAY_OUT.true, WAY_OUT.else, WAY_OUT.each, WAY_OUT.done, WAY_OUT.otherwise, WAY_OUT.noAnswer, WAY_OUT.next, WAY_OUT.failed, WAY_OUT.next, WAY_OUT.failed, WAY_OUT.next, WAY_OUT.failed, WAY_OUT.next, WAY_OUT.failed, WAY_OUT.next, WAY_OUT.failed, WAY_OUT.next, WAY_OUT.failed;
/** The longest "what it does". */
const MAX_WHAT_IT_DOES_LENGTH = 1e3;
/** Characters of a job's JSON, so a message carrying one fits the largest message. */
const MAX_FLOWCHART_JOB_LENGTH = 4e5;
/**
* When a job runs, as its start step's panel shows it: `every` day, weekday or week, `at` a time,
* `on` a weekly job's day, in `timeZone` (absent: its computer's). Kept loose so a half-typed time
* parses; the check holds it to JobScheduleSchema. `missedRunWindowMinutes`: how late a missed run
* still runs (absent: half the gap to the next scheduled time, as for JobSchema).
* `startsARunWhileADraftWaits` (absent: no new run starts while something of `as: "draft"` from the
* last run still waits at a review step; a question doesn't hold one back, #421).
*/
const FlowchartScheduleSchema = object({
	every: _enum([
		"day",
		"weekday",
		"week"
	]),
	at: string().max(5),
	on: string().max(9).optional(),
	timeZone: string().max(100).optional(),
	missedRunWindowMinutes: number().int().positive().max(10080).optional(),
	startsARunWhileADraftWaits: literal(true).optional()
});
/** A job's limits, each absent being its computer's: minutes and tokens per run and per rolling 24 hours. */
const FlowchartLimitsSchema = object({
	runMinutes: number().int().positive().max(1440),
	dayMinutes: number().int().positive().max(1440),
	runTokens: number().int().positive(),
	dayTokens: number().int().positive()
}).partial();
/** A named group of steps, which changes nothing about what a run does (CONTEXT.md: Section). */
const FlowchartSectionSchema = object({
	id: FlowchartIdSchema,
	title: string().trim().min(1).max(60)
});
const settings = {
	name: string().trim().min(1).max(60),
	whatItDoes: string().trim().max(MAX_WHAT_IT_DOES_LENGTH),
	schedule: FlowchartScheduleSchema,
	/** Every AI step knows them. */
	rules: RulesSchema,
	/** Text, never a path. Every AI step knows them. */
	examples: ExamplesSchema,
	limits: FlowchartLimitsSchema.optional()
};
/** A job's own settings: its name, what it does, its schedule, the rules and examples every AI step knows, and its limits. */
const FlowchartJobSettingsSchema = object(settings);
/** Adds an issue at `[list, i, "id"]` for each item whose id an earlier one used. */
const eachIdOnce = (list, items, context) => {
	const seen = /* @__PURE__ */ new Set();
	items.forEach((item, i) => {
		if (seen.has(item.id)) context.addIssue({
			code: "custom",
			path: [
				list,
				i,
				"id"
			],
			message: `each of the job's ${list} has an id of its own`
		});
		seen.add(item.id);
	});
};
/** What no job, saved or not, ever holds. */
function structure(job, context) {
	eachIdOnce("steps", job.steps, context);
	eachIdOnce("variables", job.variables, context);
	eachIdOnce("sections", job.sections, context);
	const starts = job.steps.flatMap((step, i) => step.kind === "start" ? [i] : []);
	if (starts.length === 0) context.addIssue({
		code: "custom",
		path: ["steps"],
		message: "a job has one start step"
	});
	for (const i of starts.slice(1)) context.addIssue({
		code: "custom",
		path: [
			"steps",
			i,
			"kind"
		],
		message: "a job has one start step"
	});
	const stepIds = new Set(job.steps.map((step) => step.id));
	const startIds = new Set(starts.map((i) => job.steps[i]?.id));
	const sectionIds = new Set(job.sections.map((section) => section.id));
	job.steps.forEach((step, i) => {
		if (step.section !== void 0 && !sectionIds.has(step.section)) context.addIssue({
			code: "custom",
			path: [
				"steps",
				i,
				"section"
			],
			message: "a section of the job"
		});
		step.waysOut.forEach((wayOut, j) => {
			if (wayOut.to === null) return;
			if (!stepIds.has(wayOut.to)) context.addIssue({
				code: "custom",
				path: [
					"steps",
					i,
					"waysOut",
					j,
					"to"
				],
				message: "a step of the job"
			});
			else if (startIds.has(wayOut.to)) context.addIssue({
				code: "custom",
				path: [
					"steps",
					i,
					"waysOut",
					j,
					"to"
				],
				message: "no arrow goes into the start"
			});
		});
	});
	if (JSON.stringify(job).length > 4e5) context.addIssue({
		code: "custom",
		path: [],
		message: `at most ${MAX_FLOWCHART_JOB_LENGTH} characters of JSON`
	});
}
/**
* A job as a flowchart: its settings, its `variables`, its `sections` and its `steps`, exactly one
* of them the start. Each step, variable and section id is used once in its list; every arrow names
* a step of the job, never the start; every step's section is one of the job's. A variable a step
* names, and the steps a feedback step improves, may be gone: the check names them, so nothing a
* person wrote is cleared without their seeing it.
*/
const FlowchartJobSchema = object({
	...settings,
	variables: array(FlowchartVariableSchema).max(300),
	sections: array(FlowchartSectionSchema).max(30),
	steps: array(FlowchartStepSchema).min(1).max(200)
}).superRefine(structure);
//#endregion
//#region ../protocol/src/flowchart-job-operations.ts
const isNew = (item) => NewFlowchartIdSchema.safeParse(item.id).success;
const aNewId = {
	path: ["id"],
	message: "a lowercase UUID"
};
const FlowchartJobOperationSchema = discriminatedUnion("op", [
	object({
		op: literal("add-step"),
		step: FlowchartStepInputSchema.refine(isNew, aNewId),
		from: object({
			step: FlowchartIdSchema,
			wayOut: FlowchartIdSchema
		}).optional()
	}),
	object({
		op: literal("change-step"),
		step: FlowchartStepInputSchema
	}),
	object({
		op: literal("remove-step"),
		step: FlowchartIdSchema
	}),
	object({
		op: literal("join-way-out"),
		step: FlowchartIdSchema,
		wayOut: FlowchartIdSchema,
		to: FlowchartIdSchema
	}),
	object({
		op: literal("unjoin-way-out"),
		step: FlowchartIdSchema,
		wayOut: FlowchartIdSchema
	}),
	object({
		op: literal("add-variable"),
		variable: FlowchartVariableSchema.refine(isNew, aNewId)
	}),
	object({
		op: literal("change-variable"),
		variable: FlowchartVariableSchema
	}),
	object({
		op: literal("remove-variable"),
		variable: FlowchartIdSchema
	}),
	object({
		op: literal("add-section"),
		section: FlowchartSectionSchema.refine(isNew, aNewId)
	}),
	object({
		op: literal("rename-section"),
		section: FlowchartIdSchema,
		title: FlowchartSectionSchema.shape.title
	}),
	object({
		op: literal("remove-section"),
		section: FlowchartIdSchema
	}),
	object({
		op: literal("change-job-settings"),
		settings: FlowchartJobSettingsSchema.partial()
	})
]);
object({
	rev: number().int().nonnegative(),
	operation: FlowchartJobOperationSchema
});
new Set(Object.values(WAY_OUT));
//#endregion
//#region ../protocol/src/conflict-between-agents.ts
const Version$2 = literal(1);
const SessionId$1 = string().min(1).max(200);
/** The id of the tool call a message was sent by: sent again under it, it is the same message. */
const Key$1 = string().min(1).max(200);
const Revision$1 = number().int().positive();
const Round = number().int().nonnegative();
const WaitHours = number().positive();
/** The most that is sealed into one text, in bytes of its JSON as UTF-8. What agents are shown is shorter: that limit is the plugin's own. */
const MAX_CONFLICT_UNSEALED_BYTES = 32768;
/** The longest why: a few sentences, never a document. */
const MAX_CONFLICT_WHY_LENGTH = 1500;
const SEAL_BYTES = 28;
const base64Length = (bytes) => Math.ceil(bytes / 3) * 4;
/** A conflict's id, which the office server makes: `cf-` and random hex. One opened again is a new one. */
const ConflictIdSchema = string().max(64).regex(/^cf-[0-9a-f]+$/, "cf- and lower-case hex");
/**
* The public key of one app for one comparison: an X25519 key's 32 bytes, as base64. Its private half stays
* in the memory of the app that made it, until the exchange is made. The asking app's names the comparison,
* and the answering app's, made for that one alone, the exchange.
*/
const ConflictPublicKeySchema = string().regex(/^[A-Za-z0-9+/]{43}=$/, "32 bytes, as base64");
/**
* What shows a public key to be from a computer with a clone of the repo: HMAC-SHA256 of conflictKeyProofText,
* in lower-case hex, with the repo's secret as the key (ConflictHashSchema). An app that is sent a key with
* another proof answers, or goes on as after, `cannot-tell`.
*/
const ConflictKeyProofSchema = string().regex(/^[0-9a-f]{64}$/, "64 lower-case hex characters");
/**
* What a file or some of its lines hold, or a commit, so two clones can tell that theirs are the same and
* the office learns none of it: the first FILE_KEY_LENGTH hex characters, lower case, of HMAC-SHA256.
*
* With the repo's secret in the exchange as the key, what is hashed is: of a version of the file, git's id for
* its contents; of the file as it is `now`, its mode in git, a space and that id; of a commit, its SHA, a space
* and the file's path from its repo's top, as git spells it; and of several commits at once, their SHAs,
* sorted, joined by line feeds. That secret is the HMAC-SHA256, in lower-case hex, of the repo's secret, with
* the exchange's as the key. The repo's secret is the SHA-256, in lower-case hex, of the repo's root
* commit as git stores it (`git cat-file commit`), the root commit being the one a file's key goes by
* (FileFactSchema). Every clone has it, and no message carries it. That commit's SHA, which keys a file's
* key, wouldn't do here: an office may know it, since a handover of a repo with one commit names it.
*
* Lines are hashed as conflictLinesText has them, with the version's secret as the key: that of the version
* they are for, in lower-case hex, HMAC-SHA256 of its contents as git stores them, with the repo's
* secret in the exchange as the key. So a hash can be tested against a guess by nobody who isn't one of the two
* sides, and an office that got into the exchange, having guessed a root commit that a common tool or a
* tutorial makes, would have to know the whole file as well.
*/
const ConflictHashSchema = string().regex(new RegExp(`^[0-9a-f]{32}$`), `32 lower-case hex characters`);
/**
* Words and lines from one app to the other, which only the two can open: JSON (ConflictLinesSchema,
* ConflictProposalSchema or ConflictLeftToPeopleSchema), secret-checked first, in AES-256-GCM. As base64: a
* fresh 12-byte nonce, the ciphertext, the 16-byte tag. The key is 32 bytes of HKDF-SHA256, from the secret of
* a version of the file that both sides have (ConflictHashSchema), the conflict's id as the salt and
* `isoplan-conflict` as the info. Its additional data is conflictSealedWith. Beside it in each message,
* `exchange` names the exchange that the version's secret is made in, by its answering side's public key, and
* `version` is that version's hash, so an app that restarted knows which they are.
*/
const ConflictSealedSchema = base64().min(base64Length(SEAL_BYTES)).max(base64Length(32796));
/** The later side's file in numbers (ConflictNumbersSchema), sealed the same way, but with the repo's secret in the exchange: which version both have isn't known yet. */
const ConflictSealedNumbersSchema = base64().min(base64Length(SEAL_BYTES)).max(base64Length(262172));
const SEALED_FOR = "a sealed text, and only that, names the version and the exchange its key is made from";
/** `sealed` with both of what an app needs to open it, or none of the three. */
const isSealedFor = ({ sealed, version, exchange }) => sealed !== void 0 === (version !== void 0) && sealed !== void 0 === (exchange !== void 0);
const Place = {
	from: number().int().nonnegative(),
	count: number().int().nonnegative()
};
object({
	now: ConflictHashSchema,
	versions: array(object({
		version: ConflictHashSchema,
		changed: array(object({
			...Place,
			holds: ConflictHashSchema
		})).max(200)
	})).max(10),
	history: object({
		commits: array(ConflictHashSchema).max(50),
		older: ConflictHashSchema.optional()
	}).optional()
});
const Lines = {
	version: ConflictHashSchema,
	places: array(object({
		...Place,
		lines: string().max(MAX_CONFLICT_UNSEALED_BYTES)
	})).min(1).max(50).superRefine((places, context) => {
		for (const [n, place] of places.entries()) {
			const before = places[n - 1];
			if (before && (place.from <= before.from || place.from < before.from + before.count)) context.addIssue({
				code: "custom",
				path: [n, "from"],
				message: "after the place before it"
			});
		}
	})
};
const ForPeople = {
	title: string().trim().min(1).max(40),
	summary: string().trim().min(1).max(120),
	severity: _enum([
		"low",
		"medium",
		"high"
	])
};
const Why = string().trim().min(1).max(MAX_CONFLICT_WHY_LENGTH);
object(Lines);
object({
	...Lines,
	...ForPeople,
	why: Why
});
object({
	...ForPeople,
	why: Why.optional()
});
/**
* The other side of a conflict. `person`: whose session it is; `title`, the session's own; `own`: it is
* a session of the same person's. `closed`: its window is closed, and its computer's app is
* connected. The office's own words have no bounds, as a note has none, so none is lost to a long name.
*/
const ConflictOtherSideSchema = object({
	session: SessionId$1,
	person: string().min(1),
	title: string().min(1).optional(),
	own: literal(true).optional(),
	closed: literal(true).optional()
});
/**
* In a `conflict` note (messages.ts), for its `agent`: the office opened a conflict with this other
* side, which `conflict-check` begins. `shownBefore`: the agent has had a note of this change, so it
* is given this one only if lines touch. `noMoreRounds`: the two agreed on this file before and it has
* changed again too often, so its agent can only leave it to the people. `again`: its lines were found to
* touch and this session has connected again, so an app that knows of it leaves it at that. `waitHours`: how
* long this office waits for anything to be said before it leaves a conflict to the people, and so the
* longest an app keeps an exchange after it last heard of the conflict.
*/
const ConflictBetweenSchema = ConflictOtherSideSchema.extend({
	id: ConflictIdSchema,
	waitHours: WaitHours,
	shownBefore: literal(true).optional(),
	noMoreRounds: literal(true).optional(),
	again: literal(true).optional()
});
/** What an agent does about a conflict: proposes the lines its own file now has, agrees to the other's proposal, or leaves it to the two people. */
const ConflictOutcomeSchema = _enum([
	"propose",
	"agree",
	"leave-to-people"
]);
/**
* Where a conflict stands. `proposed`: the proposal waits for the side that didn't make it. `agreed`: that
* side agreed, and whether both files hold the lines, and git can merge the rest of them, isn't known yet.
* `resolved`: they do, and it can. `opened-again`: they do, and it can't, or can't be told to: this one
* is over, nobody is shown anything of that, and another takes its place. `for-people`: it is left to the
* two people, by one of the agents, after the last round, or since the other side's window is `closed`.
* `no-answer`: only for the side that waits, when the other didn't answer in time, or after an agree
* didn't have the lines.
*/
const ConflictStateSchema = _enum([
	"proposed",
	"agreed",
	"resolved",
	"opened-again",
	"for-people",
	"no-answer"
]);
/**
* A conflict as it stands, for one of its two sessions. It holds everything, so an app that restarted
* needs nothing from before it but the exchange that what was said is sealed in. `session` and `agent`: that session, and its agent whose edit it is
* about; `fileKey`: the file's key; `with`: the other side. `revision` goes up each time what this
* session is told changes, so each side has its own: a `no-answer` is news only to the one that waits.
* `round`: how many proposals were taken. `said`: the proposal that stands or was agreed to, or, once it
* is `for-people`, the words of the one that left it there, or of the last proposal; `by` is the session
* that sealed it, which may be this one. `noMoreRounds`: no further proposal is taken, so this one is
* agreed to or left to the people.
*/
const ConflictStandingSchema = object({
	id: ConflictIdSchema,
	session: SessionId$1,
	agent: string().min(1),
	fileKey: ConflictHashSchema,
	with: ConflictOtherSideSchema,
	revision: Revision$1,
	state: ConflictStateSchema,
	round: Round,
	said: object({
		by: SessionId$1,
		round: Round,
		outcome: ConflictOutcomeSchema.exclude(["agree"]),
		sealed: ConflictSealedSchema,
		version: ConflictHashSchema,
		exchange: ConflictPublicKeySchema
	}),
	noMoreRounds: literal(true).optional()
});
/**
* Asks how two changes compare. First with this side's `publicKey` for the comparison and its `proof` alone:
* answered `conflict-checked` `key`. Then the same again with the file in `numbers`, `sealed` in the `exchange`
* that the answer began: answered with a result.
*/
const ConflictCheckMessageSchema = object({
	type: literal("conflict-check"),
	v: Version$2,
	id: ConflictIdSchema,
	publicKey: ConflictPublicKeySchema,
	proof: ConflictKeyProofSchema,
	numbers: object({
		exchange: ConflictPublicKeySchema,
		sealed: ConflictSealedNumbersSchema
	}).optional()
});
/**
* From the app of `session`, whose file is compared. `key`: its `publicKey` and `proof`, to a check without
* numbers, or with numbers it can't open since it restarted. Or how the two changes compare: `same`, both files
* are the same now; `clean`, git can merge them, from the version it would take; `touches`, with its lines
* where it can't; `cannot-tell`, anything in doubt. Of these, anything but `touches` ends the conflict, until
* the same id is checked again; of one that is `agreed`, step 7 above says what comes of it.
*
* `answers`: the public key of the check it answers. The office passes it on to the other side when that one
* asked, or answers the one that asked `cannot-tell` itself, naming that one's own `session`. A side that
* asked may send one of itself, which is only ever `cannot-tell`, and answers no check: it has the other's
* lines only where the two touch, and `clean` takes them all.
*/
const ConflictCheckedMessageSchema = object({
	type: literal("conflict-checked"),
	v: Version$2,
	id: ConflictIdSchema,
	session: SessionId$1,
	answers: ConflictPublicKeySchema.optional(),
	result: _enum([
		"key",
		"same",
		"clean",
		"touches",
		"cannot-tell"
	]),
	publicKey: ConflictPublicKeySchema.optional(),
	proof: ConflictKeyProofSchema.optional(),
	sealed: ConflictSealedSchema.optional(),
	version: ConflictHashSchema.optional(),
	exchange: ConflictPublicKeySchema.optional()
}).superRefine((m, context) => {
	if (m.result !== "cannot-tell" && m.answers === void 0) context.addIssue({
		code: "custom",
		path: ["answers"],
		message: `${m.result} is the answer to a check`
	});
	for (const field of ["publicKey", "proof"]) if (m.result === "key" !== (m[field] !== void 0)) context.addIssue({
		code: "custom",
		path: [field],
		message: "key, and only it, has a public key and its proof"
	});
	if (m.result === "touches" !== (m.sealed !== void 0)) context.addIssue({
		code: "custom",
		path: ["sealed"],
		message: "touches, and only it, has lines"
	});
	if (!isSealedFor(m)) context.addIssue({
		code: "custom",
		path: ["version"],
		message: SEALED_FOR
	});
});
/**
* What a session's agent does about the conflict. `round`: conflictOutcomeRound. `holds`: the hash of the
* lines its own file has at the proposal's places, which a proposal and an agree both give: the office
* takes an agree only with the proposal's own. Answered `conflict-outcome-answer`.
*/
const ConflictOutcomeMessageSchema = object({
	type: literal("conflict-outcome"),
	v: Version$2,
	id: ConflictIdSchema,
	key: Key$1,
	round: Round,
	outcome: ConflictOutcomeSchema,
	holds: ConflictHashSchema.optional(),
	sealed: ConflictSealedSchema.optional(),
	version: ConflictHashSchema.optional(),
	exchange: ConflictPublicKeySchema.optional()
}).superRefine((m, context) => {
	if (!isSealedFor(m)) context.addIssue({
		code: "custom",
		path: ["version"],
		message: SEALED_FOR
	});
	if (m.outcome !== "leave-to-people" && m.holds === void 0) context.addIssue({
		code: "custom",
		path: ["holds"],
		message: `a session that sends ${m.outcome} has the lines in its own file`
	});
	if (m.outcome !== "leave-to-people" && m.round === 0) context.addIssue({
		code: "custom",
		path: ["round"],
		message: "the first proposal is round 1"
	});
	if (m.outcome !== "agree" && m.sealed === void 0) context.addIssue({
		code: "custom",
		path: ["sealed"],
		message: `${m.outcome} says something to the other side`
	});
});
/**
* `session` has taken in what it was told at `revision`: its agent or its person was shown what there was
* to show, or its app answered. The office stops sending that one. `holds`, when it is `agreed`: the
* hash of the lines its file has now at the places agreed on, sent again each time it changes.
*/
const ConflictToldShownMessageSchema = object({
	type: literal("conflict-told-shown"),
	v: Version$2,
	id: ConflictIdSchema,
	session: SessionId$1,
	revision: Revision$1,
	holds: ConflictHashSchema.optional()
});
/**
* The file isn't as it was when the comparison under this id read it, or when that conflict was resolved,
* and `session` made no edit that says so. Sent once for an id by an app whose session is open, for about
* as long as the office counts an edit as recent. Not answered: the office opens another when it is time to.
*/
const ConflictChangedMessageSchema = object({
	type: literal("conflict-changed"),
	v: Version$2,
	id: ConflictIdSchema,
	session: SessionId$1
});
/**
* The later side's check, passed on: `session` is the one it is for, `agent` its agent that edited the file
* with this key, and `by` the session that asks, as its proof and its numbers have it. `waitHours`: as in a
* note's `between`. `agreed`: both files hold the lines agreed on, so what is asked is whether the whole of
* them fits together. The two agents' own changes needn't be in it any more: the lines may be the old ones.
*/
const ConflictCheckPassedOnMessageSchema = ConflictCheckMessageSchema.extend({
	session: SessionId$1,
	agent: string().min(1),
	fileKey: ConflictHashSchema,
	by: SessionId$1,
	waitHours: WaitHours,
	agreed: literal(true).optional()
});
/**
* Both files hold the lines agreed on, as far as their apps said: `session`'s app sends a `conflict-check`
* under this id, or, when it can't, a `conflict-checked` of its own that says `cannot-tell`. What came of it
* is told with `conflict-told`. Asked again after a while when nothing came.
*/
const ConflictCompareMessageSchema = object({
	type: literal("conflict-compare"),
	v: Version$2,
	id: ConflictIdSchema,
	session: SessionId$1
});
/** The conflict, as it stands. Acked with `conflict-told-shown`. `shownBefore`: the session acked this revision, so its app keeps it, and shows nothing. */
const ConflictToldMessageSchema = object({
	type: literal("conflict-told"),
	v: Version$2,
	conflict: ConflictStandingSchema,
	shownBefore: literal(true).optional()
});
/**
* The answer to the outcome with this `key`, with the conflict as it stands after it: its sender isn't
* told that one again. Refused, `instead` says in one or two plain sentences what its agent does, and
* `code` why, which may be one this version doesn't know. Two codes are part of this contract, since an app
* goes by them: `unknown-conflict`, the office doesn't have it (any more), so the app forgets it; and
* `already-proposed`, the other side's proposal of this round came first, and is the one in `conflict`.
*/
const ConflictOutcomeAnswerMessageSchema = object({
	type: literal("conflict-outcome-answer"),
	v: Version$2,
	id: ConflictIdSchema,
	key: Key$1,
	ok: boolean(),
	conflict: ConflictStandingSchema.optional(),
	code: string().min(1).optional(),
	instead: string().min(1).optional()
}).superRefine((m, context) => {
	if (m.ok === (m.instead !== void 0)) context.addIssue({
		code: "custom",
		path: ["instead"],
		message: "a refusal, and only it, says what to do instead"
	});
});
//#endregion
//#region ../protocol/src/connected-tool.ts
/** The most tools one computer's list holds. */
const MAX_CONNECTED_TOOLS = 1e3;
/**
* One tool connected on a computer, as Claude Code names it (`mcp__<server>__<tool>`,
* `Skill(<name>)`, a built-in); `from`: its server or connector; `onlyReads`: only where known. A
* person reads its name through toolNameInWords.
*/
const ConnectedToolSchema = object({
	name: string().min(1).max(200),
	from: string().trim().min(1).max(200).optional(),
	onlyReads: literal(true).optional()
});
//#endregion
//#region ../protocol/src/employee-builder-parts.ts
/** A builder-made employee, by the id the office server made for it. */
const EmployeeIdSchema = uuid();
/** One save of a builder-made employee's job, by the id the office server made at that save. */
const EmployeeSaveIdSchema = uuid();
/** What a step learned (#430), kept in its employee's storage under that step's id. */
const WhatAStepLearnedSchema = object({
	rules: RulesSchema,
	examples: ExamplesSchema
});
/**
* Characters of JSON in one message of the family. A UTF-16 unit is at most 3 bytes of UTF-8, so any
* message within it is under the office server's 4 MiB frame.
*/
const MAX_RUN_MESSAGE_LENGTH = 1e6;
/** Characters of JSON in one piece of a run's record, so a `read-run-record` answer carrying one piece's lines stays within MAX_RUN_MESSAGE_LENGTH. */
const MAX_RUN_RECORD_PIECE_LENGTH = 9e5;
/** Characters of JSON one value in a record may take: the runner cuts a longer one to fit and marks it `cut`. */
const MAX_RUN_RECORD_VALUE_LENGTH = 4e3;
/**
* A value as a run's record shows it: a variable's, or a tool input's by `name`. `cut`: the runner
* cut it to fit MAX_RUN_RECORD_VALUE_LENGTH characters of JSON. `withheld`: the secret check matched
* it, and `value` is left out.
*/
const RunRecordValueSchema = object({
	name: string().min(1).max(100),
	variable: FlowchartIdSchema.optional(),
	value: FlowchartValueSchema.optional(),
	cut: literal(true).optional(),
	withheld: literal(true).optional()
}).superRefine((shown, context) => {
	if (shown.value !== void 0 && JSON.stringify(shown.value).length > 4e3) context.addIssue({
		code: "custom",
		path: ["value"],
		message: `at most ${MAX_RUN_RECORD_VALUE_LENGTH} characters of JSON: cut to fit`
	});
	if (shown.withheld && shown.value !== void 0) context.addIssue({
		code: "custom",
		path: ["value"],
		message: "a withheld value is left out"
	});
});
/**
* One stage of a job template (#420), as the office server reads it from the job template's file:
* what must be settled, how the agent should help, and each field its answer fills (`step` absent: a
* job setting, such as `rules`).
*/
const JobTemplateStageSchema = object({
	stage: string().trim().min(1).max(100),
	mustSettle: string().trim().min(1).max(4e3),
	howToHelp: string().trim().min(1).max(4e3),
	fills: array(object({
		step: FlowchartIdSchema.optional(),
		field: string().min(1).max(100)
	})).max(50)
});
/**
* One thing that keeps a job from running, in words that name the step by its title. `step`: the
* step it is on, absent for the job's own. `field`: a dotted path from the step, or from the job when
* there is no step (`brief`, `tools.1`, `inputs.0.from`, `with`, `waysOut.reject`, `schedule.at`,
* `variables.template.options`).
*/
const FlowchartJobProblemSchema = object({
	says: string().min(1).max(500),
	step: FlowchartIdSchema.optional(),
	field: string().min(1).max(100).optional()
});
//#endregion
//#region ../protocol/src/multiplayer-sessions.ts
const Version$1 = literal(1);
const SessionId = string().min(1).max(200);
const Time$1 = datetime({ offset: true });
/** The longest brief the owner's agent writes for the colleague's session: short pointers, never a full account. */
const MAX_MULTIPLAYER_BRIEF_LENGTH = 8e3;
/** The longest point, reason, proof, or words of an outcome: a few sentences, never a document. */
const MAX_MULTIPLAYER_WORDS_LENGTH = 1500;
/** The longest one message of the conversation passed on: the owner's computer cuts a longer one and marks it `cut`. */
const MAX_MULTIPLAYER_SAID_LENGTH = 8e3;
const Words = string().trim().min(1).max(MAX_MULTIPLAYER_WORDS_LENGTH);
const Title = string().trim().min(1).max(40);
const Summary = string().trim().min(1).max(300);
const Brief = string().trim().min(1).max(MAX_MULTIPLAYER_BRIEF_LENGTH);
const View = string().trim().min(1).max(500);
const PersonName = string().min(1).max(200);
/** The id of the tool call a message was sent by: sent again under it, it is the same message. */
const Key = string().min(1).max(200);
/** A multiplayer session's id, which the office server makes: `mp-` and hex. */
const MultiplayerIdSchema = string().max(64).regex(/^mp-[0-9a-f]+$/, "mp- and lower-case hex");
/** A point's id, which the office server makes: `mpp-` and hex. */
const MultiplayerPointIdSchema = string().max(64).regex(/^mpp-[0-9a-f]+$/, "mpp- and lower-case hex");
/**
* What a colleague's point asks of the owner's agent.
* `heads-up`, "Be aware of this": something to take into account.
* `blocker`, "You can't do that, because...": the reason can be checked, in the code or by running it.
* `different-approach`, "I'd do it differently": the owner chooses, and nothing changes until they do.
* `question`: the owner's agent answers, or asks the owner.
*/
const MultiplayerPointKindSchema = _enum([
	"heads-up",
	"blocker",
	"different-approach",
	"question"
]);
/**
* Where a point stands. `sent`: the owner's agent hasn't given it an outcome. `used`: it was taken into
* account, or its reason was proven, or the owner chose it. `turned-down`: with why. `waiting-for-owner`:
* the owner is choosing, or being asked. `answered`: a question's answer. `closed`: the multiplayer
* session ended first.
*/
const MultiplayerPointStateSchema = _enum([
	"sent",
	"used",
	"turned-down",
	"waiting-for-owner",
	"answered",
	"closed"
]);
/** Something an owner can choose between: its name, and a sentence on what it is. */
const MultiplayerChoiceSchema = object({
	label: string().trim().min(1).max(100),
	description: string().trim().min(1).max(500)
});
/**
* A point as it stands. `from`: the person whose point it is. `reason`: why, which a blocker and a
* different approach always have. `about`: the turned-down point this one answers; `round`: how many
* points, this one included, were made on it so far. `revision` goes up each time the point changes.
* Once it has an outcome: `words`, how it was used, why it was turned down, or the answer; `proof`, what
* was run or read that proved a blocker; `by`, whether the agent or the owner gave it; `choices`, what
* the owner chooses between while it waits for them, and `choice`, the label of the one they chose:
* none once they chose something else. `ownerSaid`: what the owner said, word for word, when they
* decided in their own session; `words` are then the agent's. `words` are the owner's own only when `by` is
* the owner and there is neither a `choice` nor `ownerSaid`: what they typed on the floor.
*/
const MultiplayerPointSchema = object({
	id: MultiplayerPointIdSchema,
	multiplayer: MultiplayerIdSchema,
	kind: MultiplayerPointKindSchema,
	from: PersonName,
	text: string().min(1),
	reason: string().min(1).optional(),
	about: MultiplayerPointIdSchema.optional(),
	round: number().int().positive(),
	revision: number().int().positive(),
	state: MultiplayerPointStateSchema,
	words: string().min(1).optional(),
	proof: string().min(1).optional(),
	by: _enum(["agent", "owner"]).optional(),
	choices: array(MultiplayerChoiceSchema).max(4).optional(),
	choice: string().min(1).optional(),
	ownerSaid: string().min(1).optional(),
	at: Time$1,
	endedAt: Time$1.optional()
});
/** Where a session can open when its person accepts: run from the floor, in a terminal window, or in Orca. */
const MultiplayerPlaceSchema = _enum([
	"driven",
	"terminal",
	"orca"
]);
/**
* The owner's session invites `person` (their name, email or account id, as it was typed) into it, with
* the brief its agent wrote for them. `view`: what the owner wants their view on. Answered
* `multiplayer-answer`.
*/
const MultiplayerInviteMessageSchema = object({
	type: literal("multiplayer-invite"),
	v: Version$1,
	key: Key,
	person: string().trim().min(1).max(200),
	view: View.optional(),
	title: Title,
	summary: Summary,
	brief: Brief
});
/** The brief the owner's agent wrote for an invitation made on the floor, whose state is `writing`. Answered `multiplayer-answer`. */
const MultiplayerBriefMessageSchema = object({
	type: literal("multiplayer-brief"),
	v: Version$1,
	key: Key,
	multiplayer: MultiplayerIdSchema,
	title: Title,
	summary: Summary,
	brief: Brief
});
/**
* A point from the colleague's session. A blocker and a different approach give their `reason`. `about`:
* the turned-down point it answers. Answered `multiplayer-answer`, with the point as it stands.
*/
const MultiplayerSendPointMessageSchema = object({
	type: literal("multiplayer-send-point"),
	v: Version$1,
	key: Key,
	multiplayer: MultiplayerIdSchema,
	kind: MultiplayerPointKindSchema,
	text: Words,
	reason: Words.optional(),
	about: MultiplayerPointIdSchema.optional()
}).superRefine((m, context) => {
	if ((m.kind === "blocker" || m.kind === "different-approach") && m.reason === void 0) context.addIssue({
		code: "custom",
		path: ["reason"],
		message: `a ${m.kind} says why`
	});
});
/**
* What the owner's agent does with a point, from the owner's session. The server refuses one its kind
* doesn't take (`multiplayer-answer`, `ok` false).
* `used`: a heads-up taken into account, or a blocker whose reason was proven, with `proof`: what was run
* or read. With `choices`, the proof ruled the owner's approach out and there are several ways to
* replace it: the owner is asked which.
* `turned-down`: a heads-up or a blocker, with why.
* `owner-chooses`: a different approach, or a blocker whose reason can't be checked; `words` says what
* the owner's agent does now, and why, in a sentence or two.
* `answered`: a question, with the answer. `asking-owner`: a question the agent has put to the owner,
* which it answers later.
* `owner-chose`: the owner told the agent, in its own conversation, what they want on a waiting point:
* `ownerSaid`, their words, which their computer checked they typed there, and `choice`, the label of the
* choice they took, when it is one of them; without it they chose something else, which `ownerSaid` says.
*/
const MultiplayerGiveOutcomeMessageSchema = object({
	type: literal("multiplayer-give-outcome"),
	v: Version$1,
	key: Key,
	point: MultiplayerPointIdSchema,
	outcome: _enum([
		"used",
		"turned-down",
		"owner-chooses",
		"answered",
		"asking-owner",
		"owner-chose"
	]),
	words: Words,
	proof: Words.optional(),
	choices: array(MultiplayerChoiceSchema).min(2).max(4).optional(),
	choice: string().trim().min(1).max(100).optional(),
	ownerSaid: Words.optional()
}).superRefine((m, context) => {
	if (m.choices && m.outcome !== "used") context.addIssue({
		code: "custom",
		path: ["choices"],
		message: "only a proven blocker gives the owner replacements to choose between"
	});
	if (m.choices && new Set(m.choices.map((c) => c.label)).size !== m.choices.length) context.addIssue({
		code: "custom",
		path: ["choices"],
		message: "each choice's label is its own"
	});
	if (m.outcome === "owner-chose" !== (m.ownerSaid !== void 0)) context.addIssue({
		code: "custom",
		path: ["ownerSaid"],
		message: "owner-chose, and only it, gives the owner's words"
	});
	if (m.choice !== void 0 && m.outcome !== "owner-chose") context.addIssue({
		code: "custom",
		path: ["choice"],
		message: "only owner-chose names the choice"
	});
});
/** The session's agent was shown `point` at `revision`: the server stops sending that one again. */
const MultiplayerPointShownMessageSchema = object({
	type: literal("multiplayer-point-shown"),
	v: Version$1,
	point: MultiplayerPointIdSchema,
	revision: number().int().positive()
});
/** Either person's session ends the multiplayer session. Answered `multiplayer-answer`. */
const MultiplayerEndMessageSchema = object({
	type: literal("multiplayer-end"),
	v: Version$1,
	key: Key,
	multiplayer: MultiplayerIdSchema
});
/** One message of the owner's conversation with their agent: the owner's own words, or the agent's to them. */
const MultiplayerSaidSchema = object({
	/** Its id where the owner's computer read it, in the transcript or from Codex, so one that comes again is known. */
	id: string().min(1).max(100),
	from: _enum(["owner", "agent"]),
	at: Time$1,
	text: string().min(1).max(MAX_MULTIPLAYER_SAID_LENGTH).optional(),
	/** The owner's computer cut it to MAX_MULTIPLAYER_SAID_LENGTH. */
	cut: literal(true).optional(),
	/** The secret check on the owner's computer matched it, so it has no `text`. */
	withheld: literal(true).optional()
}).superRefine((m, context) => {
	if (m.text === void 0 !== (m.withheld === true)) context.addIssue({
		code: "custom",
		path: ["text"],
		message: "text, unless it is withheld"
	});
});
/**
* What the owner and their agent said since the last of these, oldest first, from the owner's
* computer, which leaves tool calls and their output out, but for the questions the agent puts to the
* owner in a dialog and their answers, and checks each for secrets. Sent only while the server says the
* colleague's session is `listening`. `missed`: some before these couldn't be sent. `turnEnded`: the
* agent has ended its turn after the last of them. The server passes it on (`multiplayer-heard`) and
* keeps nothing of it.
*/
const MultiplayerSaidMessageSchema = object({
	type: literal("multiplayer-said"),
	v: Version$1,
	multiplayer: MultiplayerIdSchema,
	said: array(MultiplayerSaidSchema).max(50),
	missed: literal(true).optional(),
	turnEnded: literal(true).optional()
});
/**
* The colleague's agent now has the conversation in its context up to `until`, the `at` of the last
* message it was given. The one thing the server keeps of the conversation: should the colleague's
* session drop, the owner's computer sends again from there.
*/
const MultiplayerHeardTakenMessageSchema = object({
	type: literal("multiplayer-heard-taken"),
	v: Version$1,
	multiplayer: MultiplayerIdSchema,
	until: Time$1
});
/**
* The runner's person answers an invitation in a session of theirs. `place`: where their session opens;
* without it, run from the floor. Or `session`: none opens, and they join in this one, which they have
* open, by the id its facts go by (`codex:<thread id>`). The server may not have heard of it yet, since a
* Codex session is reported from its first prompt. Sent with `session` only to a server whose
* `multiplayer-invitations` said `joinsFromSession` on this connection, and answered
* `multiplayer-joined` there.
*/
const MultiplayerInvitationAnswerMessageSchema = object({
	type: literal("multiplayer-invitation-answer"),
	v: Version$1,
	multiplayer: MultiplayerIdSchema,
	answer: _enum(["accept", "decline"]),
	place: MultiplayerPlaceSchema.optional(),
	session: SessionId.optional()
}).superRefine((m, context) => {
	if (m.session === void 0) return;
	if (m.answer !== "accept") context.addIssue({
		code: "custom",
		path: ["session"],
		message: "only an accept names the session joined in"
	});
	if (m.place !== void 0) context.addIssue({
		code: "custom",
		path: ["session"],
		message: "a session that is open already has no place to open in"
	});
});
/**
* One multiplayer session, as one of its sessions is told of it. `role`: whether that session is the
* owner's or a colleague's; `other`, the other person's name. `state`: `writing`, the owner's agent is
* to write the brief, asked for at `briefAsked`, which changes each time it is asked again; `invited`;
* `starting`, the colleague accepted and their session is opening; `live`, for `liveSeconds` when this
* was sent; `ended`, with why in `ended`. `otherAway`: it is live, but the other person's session isn't
* connected now: closed, or out of reach. What is sent to it waits until it is opened again.
*
* An ended one is told with `news` until the session was sent it once, so its person is told once. The
* colleague's session is told of it, without `news`, on every connection after, since it isn't to change
* the code after the end either.
*
* `listening`: the colleague's session is connected, so the owner's computer passes the conversation on
* as it comes. `passOn`, only to the owner's session: send it again first, `from` the last message the
* colleague's agent has, or with none from when it went live. Never anything from before that: the
* owner's computer counts `liveSeconds` back on its own clock, since the server's may differ. It isn't
* whole seconds: rounded down, what was said in the first of them would count as from before.
*/
const MultiplayerFactSchema = object({
	id: MultiplayerIdSchema,
	role: _enum(["owner", "colleague"]),
	other: PersonName,
	state: _enum([
		"writing",
		"invited",
		"starting",
		"live",
		"ended"
	]),
	view: string().min(1).optional(),
	briefAsked: Time$1.optional(),
	liveSeconds: number().nonnegative().optional(),
	listening: boolean(),
	passOn: object({ from: Time$1.optional() }).optional(),
	otherAway: literal(true).optional(),
	ended: string().min(1).optional(),
	news: literal(true).optional()
});
/**
* The multiplayer sessions this session takes part in, all of them each time: sent on its own
* connection once its facts came, even with none, and whenever one changes. `suggestion`: Isoplan
* suggests making this session multiplayer with `person`, and `text` says why in one plain sentence;
* absent once it is taken up, dismissed or past.
*/
const MultiplayerStateMessageSchema = object({
	type: literal("multiplayer-state"),
	v: Version$1,
	sessions: array(MultiplayerFactSchema).max(20),
	suggestion: object({
		person: PersonName,
		text: string().min(1).max(500)
	}).optional()
});
/**
* A point, as it stands, for this session's agent. The owner's session is sent each point as it comes,
* and again once the owner chose on the floor; the colleague's, each outcome of a point of theirs. Sent
* again whenever the session connects, and every few minutes, until it is acked at this `revision`; and
* to the owner's session on every connection while it is `sent` or `waiting-for-owner`, so an agent
* whose session restarted can still give it an outcome. `shownBefore`: an earlier session of the
* colleague's, which this one was opened in place of, was shown it as it stands, so its person has heard
* it: the agent is given it to know, without a turn of its own.
*/
const MultiplayerPointMessageSchema = object({
	type: literal("multiplayer-point"),
	v: Version$1,
	point: MultiplayerPointSchema,
	shownBefore: literal(true).optional()
});
/** What the owner and their agent said, passed on to the colleague's session as `multiplayer-said` came. */
const MultiplayerHeardMessageSchema = object({
	type: literal("multiplayer-heard"),
	v: Version$1,
	multiplayer: MultiplayerIdSchema,
	said: array(MultiplayerSaidSchema).max(50),
	missed: literal(true).optional(),
	turnEnded: literal(true).optional()
});
/**
* The answer to the message with this `key`. `ok`: it was taken, with the multiplayer session or the
* point as it stands. Otherwise `instead` says in one or two plain sentences what to do; `code` names
* the refusal, and may be one this version doesn't know. Two codes are part of this contract, since a
* runner goes by them, and stand for nothing else: `unknown-person`, nobody in this office is called
* that, so another of the session's offices may be asked; and `ended`, it is over already, so an end
* that waited is done.
*/
const MultiplayerAnswerMessageSchema = object({
	type: literal("multiplayer-answer"),
	v: Version$1,
	key: Key,
	ok: boolean(),
	multiplayer: MultiplayerFactSchema.optional(),
	point: MultiplayerPointSchema.optional(),
	note: string().min(1).optional(),
	code: string().min(1).optional(),
	instead: string().min(1).optional()
}).superRefine((m, context) => {
	if (m.ok === (m.instead !== void 0)) context.addIssue({
		code: "custom",
		path: ["instead"],
		message: "a refusal, and only it, says what to do instead"
	});
});
/**
* The invitations waiting for the runner's person, all of them each time. `from`: who invites them;
* `project`: the repo's id; `page`: where the invitation is on the floor. `problem`: why the last
* accept didn't start a session, in one plain sentence. `joinsFromSession`: this server takes the
* `session` of a `multiplayer-invitation-answer`, said each time, even with no invitations. A server from
* before it drops that field and opens a Claude Code session instead, so without it no invitation is
* offered in a session that can only be joined in as it is.
*/
const MultiplayerInvitationsMessageSchema = object({
	type: literal("multiplayer-invitations"),
	v: Version$1,
	waiting: array(object({
		id: MultiplayerIdSchema,
		from: PersonName,
		project: string().min(1),
		title: string().min(1),
		summary: string().min(1),
		view: string().min(1).optional(),
		page: string().min(1).optional(),
		problem: string().min(1).optional()
	})).max(20),
	joinsFromSession: literal(true).optional()
});
/**
* In a drive `start` with a `folder`, only to a runner whose hello says `multiplayer`: the session is a
* colleague's in the multiplayer session `id`, under the bare uuid `session`. Or in a
* `multiplayer-joined`: `session` is then the bare id of the open one they joined in. It is there to read
* the code, not to change it. Its first instruction is the brief the runner writes for the role, from these: the
* owner's name and session, the colleague's name, what the owner wants a view on, and the title,
* summary and brief the owner's agent wrote, at `briefAt`. `ownerBranch`: the branch the owner works on,
* when it is known. The runner picks the model and effort of one it opens, from its own settings.
*/
const MultiplayerStartSchema = object({
	id: MultiplayerIdSchema,
	session: uuid(),
	owner: PersonName,
	ownerSession: SessionId,
	colleague: PersonName,
	view: View.optional(),
	title: Title,
	summary: Summary,
	brief: Brief,
	briefAt: Time$1,
	ownerBranch: string().min(1).max(500).optional()
});
/**
* The answer to an accept with a `session`, whose `multiplayer` and `session` it repeats. `start`: that
* session is the colleague's from now on, with what its brief is written from. Only then does the
* runner record it as a colleague's, since that record is never removed. `problem`: it isn't, and why, in
* one plain sentence for the runner's person. The accept may come again for the session that has joined,
* when its answer was lost with the connection: it is answered with the `start` again.
*/
const MultiplayerJoinedMessageSchema = object({
	type: literal("multiplayer-joined"),
	v: Version$1,
	multiplayer: MultiplayerIdSchema,
	session: SessionId,
	start: MultiplayerStartSchema.optional(),
	problem: string().min(1).max(500).optional()
}).superRefine((m, context) => {
	if (m.start === void 0 === (m.problem === void 0)) context.addIssue({
		code: "custom",
		path: ["problem"],
		message: "a problem, unless there is a start"
	});
	if (m.start === void 0) return;
	if (m.start.id !== m.multiplayer) context.addIssue({
		code: "custom",
		path: ["start", "id"],
		message: "the start is for the multiplayer session it answers"
	});
	if (m.start.session !== bareId(m.session)) context.addIssue({
		code: "custom",
		path: ["start", "session"],
		message: "the start is for the session it answers"
	});
});
const Version = literal(1);
const Seq = number().int().nonnegative();
const Account = object({
	id: string().min(1),
	name: string()
});
const Machine = object({ name: string().min(1) });
/** Matches a request with its reply or refusal. */
const RequestId = string().min(1);
/** A handoff's id. It names the handoff's branch, `isoplan/handoff/<id>`, so it keeps to safe characters. */
const HandoffId = string().max(64).regex(/^[a-z0-9][a-z0-9-]*$/, "lowercase letters, digits and dashes");
/**
* Whether a path segment is one Windows reads as `.git`: the name before any NTFS stream
* (`.git::$INDEX_ALLOCATION`), its trailing dots and spaces dropped, in any case, or the 8.3 short
* name of a folder that starts with `.git`.
*/
const isGitFolder = (segment) => {
	const name = segment.split(":")[0].replace(/[. ]+$/, "").toLowerCase();
	return name === ".git" || /^git~\d+$/.test(name);
};
/**
* One repo a handoff pushed: its path in the session's folder (`.` for the folder itself), remote,
* branch and commit. A handoff drives git on the receiver's machine, so the path stays inside the
* folder, out of any `.git` folder (in any spelling Windows reads as one: `.GIT.`, `.git `, `GIT~1`),
* with no `:` (an NTFS stream, such as `.git::$INDEX_ALLOCATION`), and the remote can't name a transport helper such as `ext::`, which runs a command.
*/
const HandoffRepoSchema = object({
	path: string().min(1).refine((path) => !/^([\\/]|[A-Za-z]:)/.test(path), "a path relative to the session's folder").refine((path) => !path.split(/[\\/]/).includes(".."), "a path inside the session's folder, with no `..`").refine((path) => !path.startsWith("-"), "a path that doesn't start with `-`, which git would read as an option").refine((path) => !path.split(/[\\/]/).some(isGitFolder), "a path that isn't in a `.git` folder").refine((path) => !path.includes(":"), "a path with no `:`, which Windows reads as a drive or a file's stream").refine((path) => path === "." || !path.split(/[\\/]/).some((part) => part === "" || part === "." || part === ".."), "`.` itself, or a path of named folders, with no empty, `.` or `..` part"),
	remote: string().min(1).refine((remote) => !/^[A-Za-z0-9+.-]+::/.test(remote), "a remote with no transport helper (`<transport>::`)").refine((remote) => !remote.startsWith("-"), "a remote that doesn't start with `-`, which git would read as an option"),
	branch: string().min(1),
	commit: string().regex(/^([0-9a-f]{40}|[0-9a-f]{64})$/, "a full commit hash")
});
/** The longest task a handoff of its own task (a spin-off) carries (protocol 0.10.0). */
const MAX_TASK_LENGTH = 4e3;
/** A spin-off's task: what the new session is to do, as the person handing over typed it. */
const Task = string().trim().min(1).max(MAX_TASK_LENGTH);
/** A handoff's title for people: one to four plain words naming the work, such as "Refund button". */
const HandoffTitle = string().trim().min(1).max(40);
/**
* What the receiver gets: the brief, and every repo pushed for it, each on the handoff's own branch,
* `isoplan/handoff/<id>`. Repos that push to the same remote can't share one, so each after the
* first has `isoplan/handoff/<id>--<its path, as lowercase letters, digits and dashes>`.
* `task` (protocol 0.10.0): the handoff is a spin-off, a new task of its own for the new session,
* and the brief is written for that task; without it, the new session carries on this work.
* `summary` (protocol 0.23.0): what the receiver will be doing, in one or two plain sentences
* written for people, where the brief is written for an agent (isoplan-app ADR 0017). Older plugins
* send none. `title` (protocol 0.25.0): one to four plain words naming the work, for people, where
* a handover is shown in one line (Claude Code's band, the floor's card, its page's heading). Older
* plugins send none.
*/
const HandoffSchema = object({
	id: HandoffId,
	brief: string().min(1),
	repos: array(HandoffRepoSchema).min(1),
	task: Task.optional(),
	summary: string().trim().min(1).max(300).optional(),
	title: HandoffTitle.optional()
}).superRefine((handoff, context) => {
	handoff.repos.forEach((repo, i) => {
		const own = `isoplan/handoff/${handoff.id}`;
		if (repo.branch !== own && !(repo.branch.startsWith(`${own}--`) && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(repo.branch.slice(own.length + 2)))) context.addIssue({
			code: "custom",
			path: [
				"repos",
				i,
				"branch"
			],
			message: `the handoff's branch, isoplan/handoff/${handoff.id} or isoplan/handoff/${handoff.id}--<slug>`
		});
	});
});
/**
* The machine's access token from pairing, which an office server that signs people in requires.
* It refuses a hello without one as `not-paired`, an expired or unknown one as `token-expired`, one
* whose pairing was revoked or has lapsed as `pairing-ended`, and one for a session another paired
* machine reports as `forged-hello`. A server that signs nobody in ignores it.
*/
const Token = string().min(1).max(200).optional();
/** The longest instruction a person may send a driven session, a start's first one included. */
const MAX_INSTRUCTION_LENGTH = 2e4;
/** The longest agent reply a `driven` reply carries; a longer one is cut to fit and marked `cut`. */
const MAX_REPLY_LENGTH = 2e4;
/** The longest full output a `driven` output carries; a longer one is cut to fit and marked `cut`. */
const MAX_OUTPUT_LENGTH = 2e5;
/** The longest description of what a permission prompt asks to do. */
const MAX_PROMPT_LENGTH = 2e3;
/** The longest error text or refusal detail. */
const MAX_DETAIL_LENGTH = 1e3;
/** The longest folder a `handed-back`, a `folders` or a start names. */
const MAX_FOLDER_LENGTH = 4096;
/** The longest sign-in link a `driven` `claude` carries. */
const MAX_SIGN_IN_URL_LENGTH = 4e3;
/**
* Claude Code for the terminal on the runner's machine (protocol 0.7.0, #180), as the runner finds
* it the way it finds it for driven sessions: `ready`, found and signed in, or found with a sign-in
* `claude auth status` couldn't say; `signed-out`, found, and `claude auth status` says it isn't
* signed in; `missing`, no claude binary found.
*/
const ClaudeCliSchema = _enum([
	"ready",
	"signed-out",
	"missing"
]);
/** A drive request's, an instruction's, a prompt's or a withheld text's id. */
const DriveId = string().min(1).max(100);
/** A driven session, by its id as its facts name it (`claude-code:<uuid>`). */
const DrivenSessionId = string().min(1).max(200);
/** A room on the floor, by the server's id for it. */
const Room = string().min(1).max(200);
const Instruction = string().trim().min(1).max(MAX_INSTRUCTION_LENGTH);
const ToolName = string().min(1).max(100);
const Detail = string().min(1).max(MAX_DETAIL_LENGTH);
/** A folder on the runner's machine, as the runner names it. */
const Folder = string().min(1).max(MAX_FOLDER_LENGTH);
/** A branch on a repo's remote, by its name under `refs/heads/`. */
const BranchName = string().min(1).max(255);
/** The text was longer than its field's limit, so the runner cut it to fit. */
const Cut = literal(true).optional();
/** The secret scan matched the text: it only says so, and its owner can release it by this id (drive `release`). */
const Withheld = object({ id: DriveId }).optional();
/**
* The permission mode a driven session runs in: Claude Code's `auto`, the default, or
* `bypassPermissions`, which skips its permission prompts, for a person who opted in, and only in a
* project whose office allows it (`drive-policy`).
*/
const DrivePermissionsSchema = _enum(["auto", "bypassPermissions"]);
/** Where a new session from the floor opens other than run from the floor (protocol 0.10.0): a start's `mode`, as a take's. */
const StartModeSchema = _enum([
	"terminal",
	"headless",
	"orca",
	"desktop"
]);
/**
* The first message on a connection: who is reporting, from where, about which session.
* `employee` (see "Employee builder"): the session is an employee builder's, run in a folder of
* Isoplan's own in no repo, for the builder-made employee it names. Its `project` then names no
* folder: `{ id: "local:<machine>/employee-builder/<employee>", name: <the employee's key> }`. A
* server that reads `employee` routes the session by office, employee and person, and neither keeps
* nor shows `project`. A server from before drops `employee`, and refuses that project `not-wanted`.
*/
const HelloMessageSchema = object({
	type: literal("hello"),
	v: Version,
	source: SourceSchema,
	account: Account,
	machine: Machine,
	session: string().min(1),
	project: ProjectSchema,
	token: Token,
	employee: EmployeeIdSchema.optional()
}).superRefine((hello, context) => {
	if (hello.employee === void 0) return;
	if (/^local:([^/]+)\/employee-builder\/(.+)$/.exec(hello.project.id)?.[2] !== hello.employee) context.addIssue({
		code: "custom",
		path: ["project", "id"],
		message: "an employee builder's session names no folder: local:<machine>/employee-builder/<employee>"
	});
	if (!ExpertNameSchema.safeParse(hello.project.name).success) context.addIssue({
		code: "custom",
		path: ["project", "name"],
		message: "an employee builder's session is named by its employee's key"
	});
});
/**
* The first message on a runner's link: the one link per machine that answers requests for its rooms.
* `orca`: Orca's CLI is on this machine, so a handoff can be taken into Orca (mode `orca`).
* `desktop` (protocol 0.4.0): Claude Code for the terminal, new enough to hand a session to the Claude
* app, is on this machine, a Mac or Windows x64, so a handoff can be opened in the Claude app (mode `desktop`).
* `drive` (protocol 0.5.0): this runner drives sessions from the floor: it takes `drive` requests and
* `drive-policy`, sends `driven` messages, and takes a handoff as a driven session (mode `driven`). The
* server sends none of these to a runner that didn't say it. A machine with no claude binary still says
* it, and refuses each start `no-claude`.
* `claude` (protocol 0.7.0, #180): Claude Code for the terminal on this machine (ClaudeCli), which
* driven sessions, a take into a terminal and a headless one all need. A runner that says it says it
* on every hello, says `driven` `claude` whenever it changes, and takes the `install-claude` and
* `sign-in-claude` drive requests; the server sends neither to a runner that didn't say it.
* `starts` (protocol 0.10.0, isoplan-plugin#85): the places other than the floor a new session from
* the floor can open in on this machine, the start's `mode`: `terminal` and `headless` where this
* runner can open them, and `orca` and `desktop` only where `orca` and `desktop` are said. The server
* sends a start with a `mode` only to a runner that says `starts`, and only one of its places: a
* runner from before 0.10.0 drops the field it doesn't know and would run the session from the floor.
* `experts` (protocol 0.13.0 to 0.16.0, the relay of experts' questions through the server) is gone:
* a 0.17.0 runner never says it, and an older runner's hello still parses, with it dropped.
* `hiddenStarts` (protocol 0.14.0, isoplan-app#315): this runner can start a session from the floor
* hidden (a start's `hidden`), in a clone Isoplan keeps for itself. The server sends `hidden` only to
* a runner that says it: a runner from before 0.14.0 drops the field it doesn't know and would start
* the session in the person's own checkout.
* `canCreateExpertsFromSuggestions` (protocol 0.15.0, isoplan-app#328): this runner suggests creating
* an expert where a session would have been helped by one, and creates it when a person confirms
* (see `expert-creation-suggestion`). It sends `expert-creation-suggestion`,
* `expert-creation-suggestion-ended` and `expert-creation-progress`, and takes
* `expert-creation-suggestion-dismissals`, `draft-office-wide-expert-creation-suggestion`,
* `create-expert-from-suggestion` and `expert-creation-suggestion-ended`; the server sends none of
* these to a runner that didn't say it.
* `expertInstances` (protocol 0.17.0, isoplan-app#340): this runner keeps instances of experts set
* up from their expert records and answers its own sessions' questions from them; it sends and
* takes the messages of "Expert records and instances" (see `expert-directory`). The server sends
* none of them to a runner that didn't say it.
* `sharesWhatExpertInstancesLearn` (protocol 0.18.0, isoplan-app#366): this runner sends what its
* instances' forks learn to their expert records, and takes what other instances learned, in the
* messages of "What instances learn". The server sends none of them to a runner that didn't say it.
* `taskStarts` (protocol 0.19.0, isoplan-app#253): this runner starts a session for a lead's task (a
* start's `task`), in a worktree of its own beside the lead's folder, with a brief it writes. The
* server sends `task` only to a runner that says it: one from before would drop the field and start
* a session with no task.
* `employees` (isoplan-app#341): this runner runs employees: it publishes their job definitions,
* says how their runs go, sends their drafts, takes their owner's decisions and says how finishing
* an approved draft goes, suggests making an employee, and makes one from the floor, in the
* messages of "Employees". The server sends none of them to a runner that didn't say it.
* `employeeBuilder` (isoplan-app#449): this runner runs builder-made employees, whose jobs are
* flowcharts, and starts employee builder sessions, in the messages of "Employee builder". It says
* it only beside `expertInstances`, `employees` and `drive`. The server sends none of them to a
* runner that didn't say it.
* `sessionSharing` (isoplan-app#466): this machine's own choice of session sharing, from its
* config.json, or null while it takes the office's default. A runner that says it, either way, takes
* the `session-sharing` and `handovers` messages; the server sends neither to a runner that didn't.
* `multiplayer` (isoplan-app#530): this runner can start a colleague's session in a multiplayer session
* (a drive `start` with `multiplayer`) and show its person's invitations to one
* (`multiplayer-invitations`). The server sends neither to a runner that didn't say it. It says it only
* beside `drive`.
* `multiplayerInCodex` (isoplan-app#490, isoplan-app#530): a Codex session here can take part in one too:
* its person can join in one they have open (the `session` of `multiplayer-invitation-answer`). It says
* it only beside `multiplayer`, and whether or not anyone uses Codex on this machine. Someone who uses
* only Codex can't be invited while their Isoplan is too old to say it.
* `agreesOnConflicts` (isoplan-app#490): for a session of this machine whose window is closed, this runner
* answers `conflict-check`, and `conflict-told` once it is `agreed`, from the session's folder
* (conflict-between-agents.ts). The server sends it neither otherwise.
*/
const RunnerHelloMessageSchema = object({
	type: literal("runner"),
	v: Version,
	account: Account,
	machine: Machine,
	token: Token,
	orca: boolean().optional(),
	desktop: boolean().optional(),
	drive: boolean().optional(),
	claude: ClaudeCliSchema.optional(),
	starts: array(StartModeSchema).max(4).optional(),
	hiddenStarts: literal(true).optional(),
	canCreateExpertsFromSuggestions: literal(true).optional(),
	expertInstances: literal(true).optional(),
	sharesWhatExpertInstancesLearn: literal(true).optional(),
	taskStarts: literal(true).optional(),
	employees: literal(true).optional(),
	employeeBuilder: literal(true).optional(),
	sessionSharing: boolean().nullable().optional(),
	multiplayer: literal(true).optional(),
	multiplayerInCodex: literal(true).optional(),
	agreesOnConflicts: literal(true).optional()
});
/** All of the session's facts. Sent on connect and on repair. */
const FullMessageSchema = object({
	type: literal("full"),
	v: Version,
	seq: Seq,
	facts: FactsSchema
});
/** What changed since the last message. `seq` goes up by one per message, so a gap shows. */
const ChangesMessageSchema = object({
	type: literal("changes"),
	v: Version,
	seq: Seq,
	upsert: FactUpsertSchema,
	remove: FactRemoveSchema
});
/** The longest message an owner sends their open session from the floor (protocol 0.8.0 on). */
const MAX_OWNER_MESSAGE_LENGTH = 2e4;
/**
* Why an owner-message didn't reach its session (protocol 0.8.0 on), on its `unavailable` refusal:
* `not-owner`, it came from someone other than the session's owner; `detached`, the session is seen
* only through the wake hook, with no plugin in it to pass the message on; `no-submit`, its Claude
* Code build can't take a message from a plugin; `ended`, the session has ended or moved on (a
* /clear); `dropped`, Claude Code didn't let the message in (a hook or its own limits); `no-answer`,
* the plugin in the session never said whether it took the message (the session may have closed).
*/
const OwnerMessageRefusalSchema = _enum([
	"not-owner",
	"detached",
	"no-submit",
	"ended",
	"dropped",
	"no-answer"
]);
/** The longest subject an expert lists: what to ask it about, and before which changes. */
const MAX_EXPERT_SUBJECT_LENGTH = 1e3;
/**
* The longest answer an expert's reply carries, citation block included: the hooks' ANSWER_MAX (mod
* ask/text.ts), so quote() never cuts it. The runner cuts the answer's body to fit, never the block.
*/
const MAX_EXPERT_ANSWER_LENGTH = 8e3;
/** An expert's name, as its file is named: `~/.claude/isoplan/experts/<name>.json`. */
const ExpertNameSchema = string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "lowercase letters, digits and dashes, at most 63");
/** A full commit hash, as a handoff repo's. */
const Commit = string().regex(/^([0-9a-f]{40}|[0-9a-f]{64})$/, "a full commit hash");
const Subject = string().trim().min(1).max(MAX_EXPERT_SUBJECT_LENGTH);
/**
* Every situation ask_expert tells its agent about, by a stable code. `EXPERT_NOT_SET_UP` (protocol
* 0.17.0): this computer has no instance of the expert yet, so its set-up is offered. No 0.17.0 side
* sends `EXPERT_QUEUED` or `EXPERT_DROPPED`; an office from before 0.17.0 may still send them in a
* late end. `EXPERT_QUESTION_HELD` is gone (0.17.0): a runner made it, and no office ever sent it.
*/
const ExpertCodeSchema = _enum([
	"EXPERT_RUNNER_UNREACHABLE",
	"EXPERT_UNKNOWN",
	"EXPERT_CAP",
	"EXPERT_PLUGIN_OLD",
	"EXPERT_NOT_SET_UP",
	"EXPERT_QUEUED",
	"EXPERT_STARTING",
	"EXPERT_FORK_FAILED",
	"EXPERT_DROPPED"
]);
/**
* One expert a session may ask: `repo` is its project's short name, `host` a person's name: the
* hosting person's until 0.17.0, and from 0.17.0 the expert's owner's, kept so an older plugin still
* parses it.
*/
const ExpertRightSchema = object({
	name: ExpertNameSchema,
	subject: Subject,
	repo: string().min(1),
	host: string()
});
/** A cap on the answers a machine gives: a room's per hour, the owner's per day, or the owner's tokens per day. */
const CapSchema = _enum([
	"room-hour",
	"owner-day",
	"owner-tokens"
]);
/** The answer to a request, carrying the request's id and kind. */
const ReplyMessageSchema = discriminatedUnion("kind", [
	object({
		type: literal("reply"),
		v: Version,
		id: RequestId,
		kind: literal("answer-question"),
		answer: string().min(1)
	}),
	object({
		type: literal("reply"),
		v: Version,
		id: RequestId,
		kind: literal("write-brief"),
		handoff: HandoffSchema,
		fallback: literal(true).optional(),
		cap: CapSchema.optional(),
		noClaude: literal(true).optional()
	}),
	object({
		type: literal("reply"),
		v: Version,
		id: RequestId,
		kind: literal("owner-answer"),
		closed: literal(true).optional(),
		late: literal(true).optional()
	}),
	object({
		type: literal("reply"),
		v: Version,
		id: RequestId,
		kind: literal("owner-message"),
		queued: literal(true).optional()
	}),
	object({
		type: literal("reply"),
		v: Version,
		id: RequestId,
		kind: literal("focus")
	}),
	object({
		type: literal("reply"),
		v: Version,
		id: RequestId,
		kind: literal("take-in-session"),
		queued: literal(true).optional(),
		notHere: literal(true).optional()
	})
]);
/**
* A request the machine won't answer, sent in place of its reply. `over-cap` names the cap it would
* go over. `withheld` means the secret scan matched; the reply follows if the owner releases it.
* `unavailable` is anything else that stops the room answering now, such as its checkout being gone,
* its lead being mid-turn or a push being rejected.
*/
const RefusalMessageSchema = discriminatedUnion("reason", [
	object({
		type: literal("refusal"),
		v: Version,
		id: RequestId,
		reason: literal("over-cap"),
		cap: CapSchema
	}),
	object({
		type: literal("refusal"),
		v: Version,
		id: RequestId,
		reason: literal("withheld"),
		file: string().min(1).optional(),
		held: number().int().positive().optional(),
		unchecked: array(string().min(1)).optional()
	}),
	object({
		type: literal("refusal"),
		v: Version,
		id: RequestId,
		reason: literal("unavailable"),
		detail: string().min(1),
		code: OwnerMessageRefusalSchema.optional()
	})
]);
/**
* The sender's session handed its room over with the command: its agent wrote the brief and pushed.
* `to` is the receiver as the sender named them, for the server to find in the office.
*/
const HandOverMessageSchema = object({
	type: literal("hand-over"),
	v: Version,
	to: string().min(1),
	handoff: HandoffSchema
});
/**
* The sender's session asks, before it pushes, whether a hand-over with this id to `to` would be
* taken: the server answers hand-over-ready, or an error saying why not. `task` (protocol 0.10.0):
* the hand-over will be a spin-off with this task, the same as its handoff's `task`.
*/
const HandOverCheckMessageSchema = object({
	type: literal("hand-over-check"),
	v: Version,
	to: string().min(1),
	handoff: HandoffId,
	task: Task.optional()
});
/** The receiver's session asks for the handoff a take code stands for. */
const TakeMessageSchema = object({
	type: literal("take"),
	v: Version,
	code: string().min(1)
});
/**
* The receiver took the handoff and joins its room. Each step that failed is listed with the repo it
* was for and the end of its output; a failed setup step doesn't stop the session opening. From a runner, `session` is the
* session it opened, which joins the room; without one no session opened (no clone to work in, or
* no terminal), so the handoff is still there to take. From a session, the session itself joins.
* `clone` is a missing repo under the folder whose git clone failed.
*/
const TakenMessageSchema = object({
	type: literal("taken"),
	v: Version,
	handoff: HandoffId,
	session: string().min(1).optional(),
	failures: array(object({
		step: _enum([
			"worktree",
			"clone",
			"setup",
			"checkout",
			"open"
		]),
		repo: string().min(1).optional(),
		output: string()
	}))
});
/** The longest question a session may ask the room. */
const MAX_QUESTION_LENGTH = 4e3;
/**
* The receiver's session asks the room it was handed a question (#49), on its own short link with
* the session's hello: the room's lead, on its owner's machine, answers it. The server answers
* `asked`, or an error (`ask-refused`) when the session may not ask. `key`, the asking side's own id
* for this ask, makes a retry of it the same question rather than a second one.
*/
const AskRoomMessageSchema = object({
	type: literal("ask-room"),
	v: Version,
	question: string().trim().min(1).max(MAX_QUESTION_LENGTH),
	key: string().min(1).max(100).optional()
});
/** The asking session polls a question it asked: the server answers `asked`. */
const AskCheckMessageSchema = object({
	type: literal("ask-check"),
	v: Version,
	question: RequestId
});
/**
* The asking session's agent was shown how a question ended (answered or dropped): the server stops
* sending it again.
*/
const AskedAckMessageSchema = object({
	type: literal("asked-ack"),
	v: Version,
	question: RequestId
});
/**
* A session asks an expert a question (protocol 0.13.0), on its own short link with the session's
* hello, as ask-room is. `key` is the tool call's id: asked again under it, it is the same question.
* `blocking`: the agent waits a few seconds for the answer. The server answers `asked`, or an error
* whose code is `EXPERT_UNKNOWN`, `EXPERT_CAP` or `EXPERT_PLUGIN_OLD` (or `ask-refused` and the
* pairing codes, as for ask-room). It is a message of its own, not an ask-room with an expert, so a
* server from before experts refuses it rather than asking a room. The session then polls it with
* ask-check and acks its end with asked-ack, as for a room question.
* From 0.17.0 a server answers it only with an error `EXPERT_PLUGIN_OLD`, and a 0.17.0 plugin never
* sends it: it asks its own computer's instance of the expert (see `expert-question`).
*/
const AskExpertMessageSchema = object({
	type: literal("ask-expert"),
	v: Version,
	expert: ExpertNameSchema,
	question: string().trim().min(1).max(MAX_QUESTION_LENGTH),
	blocking: boolean(),
	key: string().min(1).max(100)
});
/** The longest text a task message carries: a report's three sentences, or an escalation's reason. */
const MAX_TASK_MESSAGE_LENGTH = 4e3;
const TaskKey = string().min(1).max(100);
/** The sending session, as a lead, creates a task: `spec`, and `deps`, the tasks of its own that must be done first. */
const TaskCreateMessageSchema = object({
	type: literal("task-create"),
	v: Version,
	key: TaskKey,
	spec: string().trim().min(1).max(MAX_TASK_SPEC_LENGTH),
	deps: array(TaskIdSchema).max(50)
});
/**
* The task's lead starts an attempt at `task`, by `session`, which then owns the task. Refused while
* another attempt owns it and hasn't ended, once the task is settled, and until its deps are done.
*/
const AttemptStartMessageSchema = object({
	type: literal("attempt-start"),
	v: Version,
	key: TaskKey,
	task: TaskIdSchema,
	session: string().min(1)
});
/**
* A message that moves `task`, from the session of `attempt`, refused unless that attempt owns the
* task and hasn't ended. `report`, with an `outcome`: `succeeded` settles the task done; `failed`
* counts toward MAX_FAILED_ATTEMPTS, after which the task fails, and leaves it ready for another
* attempt before that. Either ends the attempt, so a second report from it is refused
* `attempt-ended`. A report may name the `files` it changed and its pull request (`pr`, an http
* link) (isoplan-app#360). `escalation`, with no outcome, files or pull request: the attempt is
* blocked and its lead must act, so the task waits; `text` is its reason, and it may carry
* `details` (isoplan-app#363). The lead is sent it (`task-escalation`).
*/
const TaskMessageSchema = object({
	type: literal("task-message"),
	v: Version,
	key: TaskKey,
	task: TaskIdSchema,
	attempt: TaskIdSchema,
	kind: _enum(["report", "escalation"]),
	outcome: OutcomeSchema.optional(),
	text: string().trim().min(1).max(MAX_TASK_MESSAGE_LENGTH),
	files: array(string().trim().min(1).max(500)).max(100).optional(),
	pr: url({ protocol: /^https?$/ }).max(500).optional(),
	details: string().trim().min(1).max(MAX_TASK_MESSAGE_LENGTH).optional()
}).superRefine((message, context) => {
	if (message.kind === "report" !== (message.outcome !== void 0)) context.addIssue({
		code: "custom",
		path: ["outcome"],
		message: "a report has an outcome, and an escalation none"
	});
	if (message.kind === "escalation" && (message.files !== void 0 || message.pr !== void 0)) context.addIssue({
		code: "custom",
		path: ["files"],
		message: "only a report names files and a pull request"
	});
	if (message.kind === "report" && message.details !== void 0) context.addIssue({
		code: "custom",
		path: ["details"],
		message: "only an escalation has details"
	});
});
/**
* The task's lead asks for a session to be started for `task` (isoplan-app#253, ADR 0014): a new
* attempt, worked on by a headless session the lead's own Isoplan app runs as a driven session, in
* a worktree of its own beside the lead's folder, whose first instruction is a brief with the task,
* its attempt and the protocol's rules. Only a lead its person allowed to start sessions, or whose
* person always allows it, may: otherwise it is refused `not-allowed`. While the lead has its
* person's cap of sessions running (its tasks' open attempts), the start waits, and goes once one of
* them settles. Answered `task`, with `start`; refused as an attempt-start is, and `not-allowed`,
* `no-machine` or `start-failed`. A start answered `waiting` is answered again under its key once it
* went or didn't, down the lead's data layer link: `task` with `start` `started`, or `task-refused`.
*/
const TaskStartMessageSchema = object({
	type: literal("task-start"),
	v: Version,
	key: TaskKey,
	task: TaskIdSchema
});
/**
* The task's lead cancels. With `attempt`, only that attempt, which owns the task and hasn't ended,
* as when its session went off course: the attempt is cancelled and the task is ready for another, and
* a cancelled attempt doesn't count toward MAX_FAILED_ATTEMPTS. One whose session stopped without
* reporting comes failed instead, as the stop counted (isoplan-app#363). Without it, the task:
* it is cancelled, and so is its attempt if that hasn't ended.
*/
const TaskCancelMessageSchema = object({
	type: literal("task-cancel"),
	v: Version,
	key: TaskKey,
	task: TaskIdSchema,
	attempt: TaskIdSchema.optional()
});
/**
* The lead's agent was shown the report of `attempt` (isoplan-app#360), as a note or a turn of its
* own: the server stops sending its `task-report` again.
*/
const TaskReportAckMessageSchema = object({
	type: literal("task-report-ack"),
	v: Version,
	attempt: TaskIdSchema
});
/** The longest answer a lead gives a question from one of its sessions (isoplan-app#361). */
const MAX_LEAD_ANSWER_LENGTH = 8e3;
/**
* A session started for a task asks its lead a question (isoplan-app#361, ADR 0014), from the
* session of `attempt`, which owns `task` and hasn't ended, then ends its turn. `key` is the tool
* call's id: asked again under it, it is the same question. Answered `asked` with `lead`: `queued`
* while the lead's link is down, `asking` once the lead was sent it (`lead-question`); or refused as
* a task-message is. Its answer comes down the session's own link as an `asked`, again until it is
* acked (`asked-ack`), as for a room question. A question whose attempt ended before an answer is
* dropped and not sent: the session has ended its attempt, so it waits for nothing.
*/
const AskLeadMessageSchema = object({
	type: literal("ask-lead"),
	v: Version,
	key: TaskKey,
	task: TaskIdSchema,
	attempt: TaskIdSchema,
	question: string().trim().min(1).max(MAX_QUESTION_LENGTH)
});
/** The lead's agent was shown the `lead-question` `question` (isoplan-app#361): the server stops sending it again. */
const LeadQuestionAckMessageSchema = object({
	type: literal("lead-question-ack"),
	v: Version,
	question: RequestId
});
/**
* The lead answers `question`, asked of it by one of its sessions (isoplan-app#361), from its live
* session. `key` is the tool call's id. Answered `asked`, the question as it stands: `answered`, with
* the first answer it was given; or refused `unknown-question`, when no question of that id was asked
* of this session, or `attempt-ended`, when the asker's attempt ended first.
*/
const LeadReplyMessageSchema = object({
	type: literal("lead-reply"),
	v: Version,
	key: TaskKey,
	question: RequestId,
	answer: string().trim().min(1).max(MAX_LEAD_ANSWER_LENGTH)
});
/** The longest message a lead, or its person from the floor, sends a session it started (isoplan-app#362). */
const MAX_LEAD_MESSAGE_LENGTH = 8e3;
/**
* The lead messages the session of `attempt`, one of its own (isoplan-app#362, ADR 0014), to steer it
* or give it follow-up work. `key` is the tool call's id: sent again under it, it is the same message.
* While the attempt owns its task and hasn't ended, the message waits for the session's turn to end
* (`turn-end`). Once it has ended, reported or cancelled, and the task is done or ready, the message
* starts a follow-up: a new attempt at the task, in the same session (`follow-up`). Answered `task`,
* with `message`, saying which; or refused `not-lead`, when another session leads the task,
* `not-owner`, when a later attempt owns it, `settled`, when it failed or was cancelled, or
* `session-gone`, when the office no longer holds the session for a follow-up.
*/
const MessageSessionMessageSchema = object({
	type: literal("message-session"),
	v: Version,
	key: TaskKey,
	attempt: TaskIdSchema,
	text: string().trim().min(1).max(MAX_LEAD_MESSAGE_LENGTH)
});
/** The session's agent was shown the `lead-message` `message` (isoplan-app#362): the server stops sending it again. */
const LeadMessageAckMessageSchema = object({
	type: literal("lead-message-ack"),
	v: Version,
	message: RequestId
});
/** The lead's agent was shown the `task-escalation` `escalation` (isoplan-app#363): the server stops sending it again. */
const TaskEscalationAckMessageSchema = object({
	type: literal("task-escalation-ack"),
	v: Version,
	escalation: RequestId
});
/**
* A decision gate (isoplan-app#363, ADR 0014): a hold only a person opens, from the floor, by
* picking one of its options, under the needs-you beacon on the asking agent. `key` is the tool
* call's id: sent again under it, it is the same gate. Either from the session of `attempt`, which
* owns `task` and hasn't ended, with its `options` (2 to MAX_GATE_OPTIONS, each label its own): the
* task and the attempt are held, `needs-you`, until a person picks one; or from a lead its person
* allowed to start sessions, asking to run `sessions` at once, more than its cap, with no task,
* attempt or options: its person is offered to allow that many, which raises this lead's cap, or to
* keep the cap. `question` says what is to be decided and why. Answered `gate`, `open`; or refused
* as a task-message is, `gate-open` while a gate of the same attempt, or the lead's for sessions, is
* open, `not-allowed` for a lead not allowed to start sessions, and `within-cap` when its cap allows
* that many already. Once a person picks, or the gate's words were deleted before one did, `gate`
* comes down the asker's own link, again until it acks it (`gate-ack`); a gate whose attempt ended
* first is dropped, and not sent, as the session has ended its attempt.
*/
const TaskGateMessageSchema = object({
	type: literal("task-gate"),
	v: Version,
	key: TaskKey,
	question: string().trim().min(1).max(MAX_QUESTION_LENGTH),
	task: TaskIdSchema.optional(),
	attempt: TaskIdSchema.optional(),
	options: array(object({
		label: string().trim().min(1).max(100),
		description: string().trim().min(1).max(500).optional()
	})).min(2).max(4).optional(),
	sessions: number().int().min(2).max(20).optional()
}).superRefine((m, context) => {
	const forTask = m.task !== void 0 && m.attempt !== void 0 && m.options !== void 0 && m.sessions === void 0;
	const forSessions = m.sessions !== void 0 && m.task === void 0 && m.attempt === void 0 && m.options === void 0;
	if (!forTask && !forSessions) context.addIssue({
		code: "custom",
		path: ["sessions"],
		message: "a gate names its task, attempt and options, or only how many sessions"
	});
	if (m.options && new Set(m.options.map((o) => o.label)).size !== m.options.length) context.addIssue({
		code: "custom",
		path: ["options"],
		message: "each option's label is its own"
	});
});
/** The asking session's agent was shown how the gate `gate` ended (isoplan-app#363): the server stops sending it again. */
const GateAckMessageSchema = object({
	type: literal("gate-ack"),
	v: Version,
	gate: RequestId
});
/** The most dismissed areas an `expert-creation-suggestion-dismissals` lists. */
const MAX_EXPERT_CREATION_SUGGESTION_DISMISSALS = 1e3;
/**
* An expert creation suggestion's id, which the floor's link names
* (`/?expert-creation-suggestion=<id>`), so it keeps to letters, digits, `_` and `-`: the runner's own
* random id for a session's suggestion, or the `draft-office-wide-expert-creation-suggestion`'s
* `request` for an office-wide one.
*/
const ExpertCreationSuggestionId = string().regex(/^[A-Za-z0-9_-]{1,100}$/, "letters, digits, `_` and `-`, at most 100");
/**
* The model an expert grounds with, as Claude Code's `--model` takes it (`sonnet`,
* `claude-opus-5-5`, `claude-sonnet-4-5[1m]`): kept to characters no shell reads, starting with a
* letter or digit, as it goes into a command on the runner's machine.
*/
const Model = string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,199}$/, "a model name: letters, digits and . _ : / [ ] -, starting with a letter or digit, at most 200");
/** The proof question an expert must answer before it answers anyone, and the answer expected. */
const Proof = object({
	question: string().trim().min(1).max(MAX_QUESTION_LENGTH),
	answer: string().trim().min(1).max(MAX_EXPERT_ANSWER_LENGTH)
});
/** What an expert covers: folders and globs in its repo (AreaPathSchema). */
const Area = array(AreaPathSchema).min(1).max(20);
/**
* A runner suggests creating an expert (protocol 0.15.0), once per session and folder, for a session
* in a repo the office takes. `session` is the session that showed the need (for an office-wide one,
* the latest that searched the area), `project` its repo, and `folder` the folder whose signals passed
* their threshold, which dismissals name. `scope`: `session`, from that session's own signals, or
* `office`, in answer to a `draft-office-wide-expert-creation-suggestion`, whose `request` is then its
* `id`. The draft: `key`, the expert's name (shown as `expertDisplayName(key)`), `subject`, `area`
* and `proof`, as the runner's local model wrote them and the secret check passed them. `why`, the
* signals that passed their thresholds, each other one 0: `share`, the share of the session's context
* spent reading and searching the folder (0 to 1), and `tokens`, those tokens, which are one signal;
* `minutes`, the time spent there; `corrections`, the person's corrections there. `repetition`
* (from 0.16.0, a session's suggestion only), what was done in its area again, which suggested it:
* its `folder`, the file read most, was read in `readings` turns over `sessions` sessions, the
* area's `files` read again with it; or its folder was searched `searches` times. An older runner
* sends none, and an older side ignores it. `at`: when it was suggested. Of its text, only these
* leave the machine, under ADR 0004's case for an expert creation suggestion's draft.
*/
const ExpertCreationSuggestionRepetitionSchema = union([object({
	readings: number().int().min(2),
	sessions: number().int().positive(),
	files: number().int().positive()
}), object({ searches: number().int().positive() })]);
const ExpertCreationSuggestionMessageSchema = object({
	type: literal("expert-creation-suggestion"),
	v: Version,
	id: ExpertCreationSuggestionId,
	session: string().min(1),
	project: ProjectSchema,
	folder: AreaPathSchema,
	scope: _enum(["session", "office"]),
	key: ExpertNameSchema,
	subject: Subject,
	area: Area,
	proof: Proof,
	why: object({
		share: number().min(0).max(1),
		tokens: number().int().nonnegative(),
		minutes: number().nonnegative(),
		corrections: number().int().nonnegative()
	}),
	repetition: ExpertCreationSuggestionRepetitionSchema.optional(),
	at: datetime({ offset: true })
});
/**
* A runner ends its expert creation suggestion `id` itself (protocol 0.15.0): `withdrawn`, it took the
* suggestion back before anyone created the expert or dismissed it; `no-draft`, it couldn't draft the
* office-wide suggestion the `draft-office-wide-expert-creation-suggestion` of that id asked for (the
* secret check matched, or its model gave no usable draft).
*/
const RunnerExpertCreationSuggestionEndedMessageSchema = object({
	type: literal("expert-creation-suggestion-ended"),
	v: Version,
	id: ExpertCreationSuggestionId,
	why: _enum(["withdrawn", "no-draft"])
});
/**
* Where creating an expert stands on the runner that took the `create-expert-from-suggestion` request
* `request`, for the expert creation suggestion `expertCreationSuggestionId` (protocol 0.15.0), sent
* as each state is reached: `cloning`, it prepares the expert's own clone of the repo; `grounding`,
* the expert reads what its subject rests on, as any expert grounds (its area decides only which
* folders it covers, for expert creation suggestions); `proof`, it answers its
* proof question; `ready`, it answers questions; `failed`, it stopped, with `detail` in the runner's
* own words (no checkout of the repo on this machine, a key already used here, a failed proof).
*/
const ExpertCreationProgressStateSchema = _enum([
	"cloning",
	"grounding",
	"proof",
	"ready",
	"failed"
]);
const ExpertCreationProgressMessageSchema = object({
	type: literal("expert-creation-progress"),
	v: Version,
	request: RequestId,
	expertCreationSuggestionId: ExpertCreationSuggestionId,
	state: ExpertCreationProgressStateSchema,
	detail: Detail.optional()
});
/**
* The built-in Claude Code tools a job may list: none of them sends, posts, merges, pays, runs a
* command or writes a file, so Bash and the tools that write files stay outside every job. `Read` is
* always among a job's tools, as grounding reads the job's documents with it.
*/
const JOB_BUILT_IN_TOOLS = [
	"Read",
	"Grep",
	"Glob",
	"Agent",
	"WebSearch",
	"WebFetch"
];
/** A skill's name as its person typed it, without the slash: `outreach`, `isoplan:take`. */
const SkillName = string().regex(/^[a-z0-9][a-z0-9:_-]{0,99}$/, "a skill's name without its slash: lowercase letters, digits and : _ -, at most 100");
const McpToolName = /^mcp__[A-Za-z0-9_-]+__[A-Za-z0-9_-]+$/;
const SkillToolName = /^Skill\(([^()]*)\)$/;
/**
* One tool a job lists, named as Claude Code's `--allowedTools` names it: one of
* JOB_BUILT_IN_TOOLS; one tool of its owner's own MCP connections, `mcp__<server>__<tool>`
* (`mcp__claude_ai_Gmail__create_draft`), never a whole server; or one of its owner's own skills,
* `Skill(<name>)` (`Skill(outreach)`). Isoplan's own tools (`mcp__isoplan__ask_expert` and
* `mcp__isoplan__leave_draft`) come with every job and are never listed. Whether its owner's
* computer has an MCP tool or a skill is checked there, when the job is.
*/
const JobToolSchema = string().max(200).superRefine((name, context) => {
	if (name.toLowerCase().startsWith("mcp__isoplan__")) return context.addIssue({
		code: "custom",
		message: "Isoplan's own tools come with every job, so a job never lists them"
	});
	const skill = SkillToolName.exec(name)?.[1];
	if (!(JOB_BUILT_IN_TOOLS.includes(name) || McpToolName.test(name) || skill !== void 0 && SkillName.safeParse(skill).success)) context.addIssue({
		code: "custom",
		message: `one of ${JOB_BUILT_IN_TOOLS.join(", ")}, an MCP tool as mcp__<server>__<tool>, or a skill as Skill(<name>): never Bash or a tool that writes files`
	});
});
/** The longest brief a job carries. */
const MAX_JOB_BRIEF_LENGTH = 8e3;
/** The longest rule of a job. */
const MAX_JOB_RULE_LENGTH = 1e3;
/** Adds an issue at `path(i)` for each of `values` that an earlier one named. */
const checkEachOnce = (path, values, context) => {
	const seen = /* @__PURE__ */ new Set();
	values.forEach((value, i) => {
		if (seen.has(value)) context.addIssue({
			code: "custom",
			path: path(i),
			message: `${value} is named once only`
		});
		seen.add(value);
	});
};
const Weekday = _enum([
	"monday",
	"tuesday",
	"wednesday",
	"thursday",
	"friday",
	"saturday",
	"sunday"
]);
/**
* When a job runs: every day, every weekday (Monday to Friday), or once a week on the day `on`,
* which a weekly job names and no other does; at `at`, 24-hour HH:MM; in `timeZone`, an IANA zone
* such as `Europe/London`, or, absent, its owner's computer's own.
*/
const JobScheduleSchema = object({
	every: _enum([
		"day",
		"weekday",
		"week"
	]),
	at: string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "a 24-hour time, HH:MM"),
	on: Weekday.optional(),
	timeZone: string().max(100).regex(/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/, "an IANA time zone, such as Europe/London").optional()
}).superRefine((schedule, context) => {
	if (schedule.every === "week" && schedule.on === void 0) context.addIssue({
		code: "custom",
		path: ["on"],
		message: "the day a weekly job runs on"
	});
	if (schedule.every !== "week" && schedule.on !== void 0) context.addIssue({
		code: "custom",
		path: ["on"],
		message: "only a weekly job names a day"
	});
});
/** A job's limits, each absent being its runner's default: minutes and tokens per run and per rolling 24 hours, and drafts per run. */
const JobLimits = object({
	runMinutes: number().int().positive().max(1440),
	dayMinutes: number().int().positive().max(1440),
	runTokens: number().int().positive(),
	dayTokens: number().int().positive(),
	draftsPerRun: number().int().positive().max(50)
}).partial();
/**
* What happens once its owner approves one of the job's drafts: a fork of the employee's trunk, on
* its owner's computer only, is given the approved draft (as its owner changed it, where they did),
* this `brief` and only these `tools` (each once), such as its owner's own mail, to make a mail
* draft or send it, or their own CRM, to record who was contacted.
*/
const JobAfterApprovalSchema = object({
	brief: string().trim().min(1).max(MAX_JOB_BRIEF_LENGTH),
	tools: array(JobToolSchema).min(1).max(50)
}).superRefine((afterApproval, context) => checkEachOnce((i) => ["tools", i], afterApproval.tools, context));
/**
* What an employee is set up to do and when (CONTEXT.md: Job), as its owner's job file says it: its
* `brief` and `rules` as written; the paths in its project of its `documents` and `examples`, which
* it reads while grounding (never their contents); its `schedule`, and `missedRunWindowMinutes`,
* how late a missed run still runs (absent: half the gap to the next scheduled time); the `tools`
* its runs may use (each once, `Read` among them), which may read through its owner's own MCP
* connections, such as a CRM before drafting; the `experts` it may ask (each once);
* `afterApproval`, what happens once its owner approves a draft, where anything that sends or
* changes something outside belongs (absent: its owner finishes each approved draft themselves);
* `draftsWaitHours`, how long its drafts wait for their owner before they expire; and its `limits`.
* Any field absent takes its runner's default, and a runner sends only the fields the job file sets,
* so a default changing on a computer changes no definition.
*/
const JobSchema = object({
	brief: string().trim().min(1).max(MAX_JOB_BRIEF_LENGTH),
	rules: array(string().trim().min(1).max(MAX_JOB_RULE_LENGTH)).max(50),
	documents: array(AreaPathSchema).max(50),
	examples: array(AreaPathSchema).max(50),
	schedule: JobScheduleSchema,
	missedRunWindowMinutes: number().int().positive().max(10080).optional(),
	tools: array(JobToolSchema).max(50),
	experts: array(ExpertNameSchema).max(20),
	afterApproval: JobAfterApprovalSchema.optional(),
	draftsWaitHours: number().int().positive().max(720).optional(),
	limits: JobLimits.optional()
}).superRefine((job, context) => {
	checkEachOnce((i) => ["tools", i], job.tools, context);
	checkEachOnce((i) => ["experts", i], job.experts, context);
	if (!job.tools.includes("Read")) context.addIssue({
		code: "custom",
		path: ["tools"],
		message: "Read among them: grounding reads the job's documents with it"
	});
});
/** The most expert records an `expert-directory` or an `expert-instance-states` names. */
const MAX_EXPERT_RECORDS = 1e3;
/** The most times an `expert-questions-asked-on-your-other-computers` lists for the last day. */
const MAX_EXPERT_QUESTION_TIMES_IN_THE_LAST_DAY = 1e3;
/** A definition's revision in its expert record: 1 when the record is made, one more at each change. */
const Revision = number().int().positive();
/**
* Which expert record: made by the server when the record is made, so a record made again under the
* key of a deleted one is told apart from the old one.
*/
const ExpertRecordIdSchema = uuid();
/** The record and revision a computer last had of the definition it publishes. */
const BasedOn = object({
	expertRecordId: ExpertRecordIdSchema,
	revision: Revision
});
/** A definition's project: one with a remote, never a folder on one computer (`local:`, in any case). */
const ProjectWithARemote = ProjectSchema.refine((project) => !project.id.toLowerCase().startsWith("local:"), "a project with a remote: a definition never names a folder on one computer");
/**
* What every computer's instance of an expert shares, as its owner's expert file says it: its key;
* its project, one with a remote, never a folder on one computer (`local:`); its subject; the model
* it grounds with; the context, in tokens, at which its junior is promoted (`promoteAtTokens`); the
* folders and globs of its repo it covers (`areas`); and its proof question with the answer expected.
* `learnedElsewhereTokensPerQuestion` (protocol 0.18.0, isoplan-app#366): the most tokens of what
* other instances learned that one fork's question carries, and that a new generation's grounding
* carries; absent is DEFAULT_LEARNED_ELSEWHERE_TOKENS_PER_QUESTION. A runner sends it only when the
* expert file sets it, so a definition that never set it is the same as before. An owner's computer
* from before 0.18.0 publishes the definition without it, which the server takes as a change, so
* every computer of a person is updated.
* The rest of an expert file is that computer's own, and never leaves it.
* `job` (isoplan-app#341): the record is an employee's, and this is its job, as its owner's job file
* says it. An employee's definition has no proof question, since its owner decides every draft, and
* covers no area (`areas` is []); one without a `job` is an expert's and has its proof, as before.
* Only a side that takes employees meets a definition with a `job` (see "Employees"), so code that
* reads a definition's `proof` reads it only where there is no `job`.
*/
const ExpertDefinitionSchema = object({
	key: ExpertNameSchema,
	project: ProjectWithARemote,
	subject: Subject,
	model: Model,
	promoteAtTokens: number().int().positive(),
	areas: array(AreaPathSchema).max(20),
	proof: Proof.optional(),
	learnedElsewhereTokensPerQuestion: number().int().positive().max(1e6).optional(),
	job: JobSchema.optional()
}).superRefine((definition, context) => {
	if (definition.job === void 0) {
		if (definition.proof === void 0) context.addIssue({
			code: "custom",
			path: ["proof"],
			message: "an expert's proof question and the answer expected"
		});
		return;
	}
	if (definition.proof !== void 0) context.addIssue({
		code: "custom",
		path: ["proof"],
		message: "none for an employee: its owner decides every draft"
	});
	if (definition.areas.length > 0) context.addIssue({
		code: "custom",
		path: ["areas"],
		message: "none for an employee: [], as it covers no area"
	});
});
/**
* Where this computer's instance of the expert `key` stands, set up from (or, on its owner's
* computer, published as) the record `expertRecordId`: `setting-up`, with its `step` (`cloning`,
* finding this computer's checkout of the project or cloning it; `grounding`; `proof`); `ready`, its
* junior answers; or `failed`, with its `failure`: `clone`, the project couldn't be cloned, with
* git's words in `detail`, secret-checked on this computer; `proof`, its proof question failed;
* `key-used-here`, this computer has its own expert with that key, whose publish was refused
* `key-taken`, so the record can't be set up here until that one is renamed; `other`, with why in
* `detail`. `senior`: it has a senior generation, which its junior can ask. `groundingTokens`: its
* junior's context after grounding. No definition field: the record has it.
*/
const ExpertInstanceStateSchema = object({
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema,
	state: _enum([
		"setting-up",
		"ready",
		"failed"
	]),
	step: _enum([
		"cloning",
		"grounding",
		"proof"
	]).optional(),
	senior: literal(true).optional(),
	groundingTokens: number().int().positive().optional(),
	failure: object({
		why: _enum([
			"clone",
			"proof",
			"key-used-here",
			"other"
		]),
		detail: Detail.optional()
	}).optional()
});
/**
* One expert record in an `expert-directory`: one whose project an office holds. `owner` is the
* expert's owner, `yours` marks a record this runner's person owns, `revision` is its definition's
* revision now, and `groundingTokens` a junior's context after grounding, as an instance last said.
* `employee` (isoplan-app#341): the record is an employee's, listed only to its owner's runners
* whose hello said `employees`.
*/
const ExpertDirectoryEntrySchema = object({
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema,
	project: ProjectSchema,
	owner: Account,
	yours: literal(true).optional(),
	revision: Revision,
	groundingTokens: number().int().positive().optional(),
	employee: literal(true).optional()
});
/** Adds an issue for each entry of the list `field` that names a key an earlier entry named. */
const checkEachKeyOnce = (field, entries, context) => {
	const seen = /* @__PURE__ */ new Set();
	entries.forEach((entry, i) => {
		if (seen.has(entry.key)) context.addIssue({
			code: "custom",
			path: [
				field,
				i,
				"key"
			],
			message: `the key ${entry.key} is named once only`
		});
		seen.add(entry.key);
	});
};
/**
* The owner's runner publishes the expert's definition from the expert file (protocol 0.17.0), after
* checking it for secrets on this computer (a match sends nothing). `basedOn`: the record and
* revision this computer last had of it from this server; absent for a file never published there.
* Sent on each new connection while the file differs from that revision, and on each change. The
* server answers `expert-definition-result`; the same definition and `basedOn` again get the same
* result.
*/
const ExpertDefinitionMessageSchema = object({
	type: literal("expert-definition"),
	v: Version,
	definition: ExpertDefinitionSchema,
	basedOn: BasedOn.optional()
});
/**
* Send this computer the record `expertRecordId` of the expert `key` (protocol 0.17.0), answered
* with `expert-record`. Sent only once this computer has a checkout or clone of the record's
* project, and again after each new connection's first `expert-directory` while it is still wanted.
*/
const ExpertRecordWantedMessageSchema = object({
	type: literal("expert-record-wanted"),
	v: Version,
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema
});
/**
* Every instance on this computer of this server's expert records whose project this server takes
* (protocol 0.17.0), the whole list each time: the first on each connection always, even an empty
* one, then only when it differs. An instance set up from one office server is never named to
* another. Each key once. A runner that runs employees (isoplan-app#341) also names each employee of
* this computer tied to a record of this server, as `setting-up` at `grounding`, `ready`, or
* `failed` (`clone` or `other`), at once and with why, even while a grounding that failed waits to
* be tried again.
*/
const ExpertInstanceStatesMessageSchema = object({
	type: literal("expert-instance-states"),
	v: Version,
	instances: array(ExpertInstanceStateSchema).max(MAX_EXPERT_RECORDS)
}).superRefine((message, context) => checkEachKeyOnce("instances", message.instances, context));
/**
* A question this computer's session asked the expert `key` (protocol 0.17.0), as a record with no
* words: never the question's or the answer's text. `id` is the tool call's id, `session` the asking
* session as its hello names it (`<source>:<id>`), `blocking` whether its agent waited, `state`
* where it stands (`asking`, `answered` or `dropped`, with its `code`), `senior` that its junior asked
* its senior, and `askedAt` and `endedAt` when it was asked and ended. Sent at each change of state,
* and again after each new connection's first `expert-directory` until its end has gone. The same
* `id` and `state` again is the same record.
* `employee` (isoplan-app#341): a run of this computer's employee of that key asked it, not a
* session, and `session` is then `employee:<key>`. Sent only to a server whose directory said
* `employees`.
*/
const ExpertQuestionMessageSchema = object({
	type: literal("expert-question"),
	v: Version,
	id: string().min(1).max(100),
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema,
	session: string().min(1),
	employee: ExpertNameSchema.optional(),
	blocking: boolean(),
	state: _enum([
		"asking",
		"answered",
		"dropped"
	]),
	code: ExpertCodeSchema.optional(),
	senior: literal(true).optional(),
	askedAt: datetime({ offset: true }),
	endedAt: datetime({ offset: true }).optional()
}).superRefine((message, context) => {
	if (message.employee !== void 0 && message.session !== `employee:${message.employee}`) context.addIssue({
		code: "custom",
		path: ["session"],
		message: `employee:${message.employee}, for a question its run asked`
	});
});
/**
* An agent on this computer asked the expert `key`, of which this computer has no instance, so its
* person is offered to set it up (protocol 0.17.0, ADR 0013). Sent once per computer per record,
* ever, and again after each new connection's first `expert-directory` until it has gone. A repeat
* for the same record, person and computer changes nothing. No text of the question.
*/
const ExpertSetUpOfferedMessageSchema = object({
	type: literal("expert-set-up-offered"),
	v: Version,
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema
});
/**
* This computer's instance of the expert `key`, whose record isn't its person's own, failed its proof
* question at `revision` until its tries ran out (protocol 0.17.0), for the expert's owner to see:
* `answer`, what its fork answered, secret-checked on this computer, or `answerHeld`, that it matched
* a secret pattern and so isn't sent. Exactly one of the two. Sent once per revision, and again after
* each new connection's first `expert-directory` until it has gone. A repeat for the same record,
* computer and revision changes nothing.
*/
const ExpertProofFailedMessageSchema = object({
	type: literal("expert-proof-failed"),
	v: Version,
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema,
	revision: Revision,
	answer: string().min(1).max(MAX_EXPERT_ANSWER_LENGTH).optional(),
	answerHeld: literal(true).optional()
}).superRefine((message, context) => {
	if (message.answer === void 0 === (message.answerHeld === void 0)) context.addIssue({
		code: "custom",
		path: ["answer"],
		message: "the fork's answer, or answerHeld: one of the two"
	});
});
/** The longest thing learned a runner sends: a fork's <learned> block is cut to this. */
const MAX_WHAT_WAS_LEARNED_LENGTH = 3e3;
/** Made by the runner that wrote it: the server keeps one of each per expert record. */
const WhatWasLearnedIdSchema = uuid();
/** Numbered by the server as each entry reaches an expert record: 1, 2, 3, … per record. */
const ArrivalNumber = number().int().positive();
/** An arrival number, or 0 for none yet. */
const ArrivalNumberOrNone = number().int().nonnegative();
/** The chain at an arrival number: sha256, in lowercase hex, of the chain before, "\n" and the entry's `arrivalEntryId`; "" before the first entry. */
const ArrivalChain = union([literal(""), string().regex(/^[0-9a-f]{64}$/, "a sha256 in lowercase hex")]);
/** A file a thing learned rests on, and the commit it was read at; absent when unknown. */
const FileWhatWasLearnedRestsOnSchema = object({
	path: AreaPathSchema,
	commit: Commit.optional()
});
/** Why the server can't take a thing learned or an ask: `record-gone`, the office holds no record of that id under the key; `not-an-instance-here`, this computer lists no instance of it. */
const WhatWasLearnedRefusal = _enum(["record-gone", "not-an-instance-here"]);
/** Only `kept` carries an arrival number. */
const NoArrivalNumber = never().optional();
const whatWasLearned = {
	id: WhatWasLearnedIdSchema,
	text: string().min(1).max(MAX_WHAT_WAS_LEARNED_LENGTH),
	files: array(FileWhatWasLearnedRestsOnSchema).max(50),
	learnedAt: datetime({ offset: true })
};
/**
* One entry of an expert record's sequence, in arrival order: `learned`, a thing an instance learned;
* `learned-then-removed`, one removed on the card since (its text and files gone); `removed`, the
* removal itself, of the thing `id`, at `at`. Who removed it stays on the server.
*/
const WhatWasLearnedEntrySchema = discriminatedUnion("kind", [
	object({
		kind: literal("learned"),
		arrivalNumber: ArrivalNumber,
		...whatWasLearned
	}),
	object({
		kind: literal("learned-then-removed"),
		arrivalNumber: ArrivalNumber,
		id: WhatWasLearnedIdSchema
	}),
	object({
		kind: literal("removed"),
		arrivalNumber: ArrivalNumber,
		id: WhatWasLearnedIdSchema,
		at: datetime({ offset: true })
	})
]);
/**
* A fork of this computer's instance of the expert `key`, tied to the record `expertRecordId`, learned
* this (protocol 0.18.0): its `text`, cut to MAX_WHAT_WAS_LEARNED_LENGTH; the `files` it rests on,
* each with the commit it was read at where the runner knows it; `learnedAt`; and `id`, which the
* runner made. Never the question's or the answer's words. Sent once it passed both checks on this
* computer, after each listing this connection sends and again while unanswered or refused
* `not-an-instance-here`, until `expert-instance-learned-received` for its id comes `kept`,
* `removed` or refused `record-gone`. The same id again is the same thing learned.
* `files` names at least one file for an expert's record. For an employee's record (isoplan-app#341)
* it may name none, for what an employee learned from its owner's corrections and changes, which
* rest on no file: a server that takes employees keeps a thing with no files only in an employee's
* record, whose entries go only to its owner's runners that run employees, so a runner without
* employees never meets one.
*/
const ExpertInstanceLearnedMessageSchema = object({
	type: literal("expert-instance-learned"),
	v: Version,
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema,
	...whatWasLearned
});
/**
* Send this computer every entry of the record `expertRecordId` after `afterArrivalNumber`, and push
* it the new ones on this connection (protocol 0.18.0), answered `expert-learned-since` or
* `expert-learned-wanted-after-refused`. Always this computer's own last arrival number for the
* record and its `chain` there: 0 and "" when it has none. Sent after a listing on this connection
* for each record an instance here is tied to that hasn't been asked for on it, again after a
* refusal `not-an-instance-here`, and to start again; one unanswered at a time per record.
*/
const ExpertLearnedWantedAfterMessageSchema = object({
	type: literal("expert-learned-wanted-after"),
	v: Version,
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema,
	afterArrivalNumber: ArrivalNumberOrNone,
	chain: ArrivalChain
});
const JobLimitSchema = _enum([
	"run-minutes",
	"day-minutes",
	"run-tokens",
	"day-tokens",
	"context"
]);
/** The longest draft's text. */
const MAX_DRAFT_LENGTH = 2e4;
/** The longest correction an owner types when they reject a draft. */
const MAX_CORRECTION_LENGTH = 4e3;
const Time = datetime({ offset: true });
/** One run of an employee, by the id its runner made. */
const RunId = uuid();
/** One draft, by the id its runner made. */
const DraftId = uuid();
const DraftCount = number().int().nonnegative().max(50);
const DraftText = string().min(1).max(MAX_DRAFT_LENGTH);
const DraftSubject = string().trim().min(1).max(300);
/**
* An employee creation suggestion's id: its runner's own random id, which the floor's link names
* (`/?employee-creation-suggestion=<id>`), so it keeps to letters, digits, `_` and `-`.
*/
const EmployeeCreationSuggestionId = string().regex(/^[A-Za-z0-9_-]{1,100}$/, "letters, digits, `_` and `-`, at most 100");
/** One recipient of a draft: their address, and their name and organisation where the run has them. */
const DraftRecipient = object({
	name: string().trim().min(1).max(200).optional(),
	address: email().max(320),
	organisation: string().trim().min(1).max(200).optional()
});
/**
* One draft a run left (CONTEXT.md: Draft), waiting for its owner: its `text`, `subject` and
* recipient (`to`) where it has them; `askedExperts`, the run's experts whose answers cited a file,
* which its owner may teach as well when they reject it (each once); `afterACorrection`, an earlier
* draft to the same recipient was rejected; and `expiresAt`, when it stops waiting.
*/
const EmployeeDraftSchema = object({
	id: DraftId,
	text: DraftText,
	subject: DraftSubject.optional(),
	to: DraftRecipient.optional(),
	askedExperts: array(ExpertNameSchema).max(20),
	afterACorrection: literal(true).optional(),
	expiresAt: Time
}).superRefine((draft, context) => checkEachOnce((i) => ["askedExperts", i], draft.askedExperts, context));
/**
* One run of an employee that ended: `scheduledFor`, the scheduled time it was for; `startedAt`,
* when it started, if it did; `endedAt`; and its `outcome`: `ran`; `failed`, with why in `why`;
* `missed`, its runner wasn't running inside its missed-run window; `held-back`, more drafts waited
* for its owner than one run leaves, until its window passed; or `stopped`, at the `limit` it names,
* which only a stopped run does. `drafts`: those it left that went to the floor; `heldBySecretCheck`:
* those the secret check held on this computer. `tryingAgainAt`: when its one try again starts;
* `wasTheTryAgain`: it was that try.
*/
const EndedRun = object({
	run: RunId,
	scheduledFor: Time,
	startedAt: Time.optional(),
	endedAt: Time,
	outcome: _enum([
		"ran",
		"failed",
		"missed",
		"held-back",
		"stopped"
	]),
	limit: JobLimitSchema.optional(),
	drafts: DraftCount,
	heldBySecretCheck: DraftCount,
	why: Detail.optional(),
	tryingAgainAt: Time.optional(),
	wasTheTryAgain: literal(true).optional()
}).superRefine((run, context) => {
	if (run.outcome === "stopped" !== (run.limit !== void 0)) context.addIssue({
		code: "custom",
		path: ["limit"],
		message: "the limit a stopped run stopped at: with `stopped`, and only then"
	});
});
/**
* How one employee's runs go on this computer: `running`, the run under way; `heldBack`, a
* scheduled time waiting while `draftsWaiting` drafts wait for its owner; `ended`, its runs that
* ended in the last 7 days, newest first, each run once; `nextRunAt`; and `jobFileGone`, its job
* file was removed from this computer, so it doesn't run here.
*/
const EmployeeRuns = object({
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema,
	running: object({
		run: RunId,
		scheduledFor: Time,
		since: Time
	}).optional(),
	heldBack: object({
		scheduledFor: Time,
		draftsWaiting: number().int().positive()
	}).optional(),
	ended: array(EndedRun).max(20),
	nextRunAt: Time.optional(),
	jobFileGone: literal(true).optional()
}).superRefine((employee, context) => checkEachOnce((i) => [
	"ended",
	i,
	"run"
], employee.ended.map((run) => run.run), context));
/**
* How the runs go of every employee of this computer tied to a record of this server
* (isoplan-app#341), the whole list each time, each key once: the first on each connection always,
* after its listing, then on each change. No words but a failure's `why`, secret-checked on this
* computer (a match sends only that its log there says why). The server counts each ended run once,
* by its `run`, so a run that ended while the link was down still counts.
*/
const EmployeeRunsMessageSchema = object({
	type: literal("employee-runs"),
	v: Version,
	employees: array(EmployeeRuns).max(100)
}).superRefine((message, context) => checkEachKeyOnce("employees", message.employees, context));
/**
* What the run `run` of the employee `key` left (isoplan-app#341), once the secret check passed each
* draft on this computer: a draft the check held never leaves, and is only counted in
* `employee-runs`. Sent until `employee-drafts-received` names each id: after each listing on a
* connection, and on the link's timer while unanswered. The same id again is the same draft.
*/
const EmployeeDraftsMessageSchema = object({
	type: literal("employee-drafts"),
	v: Version,
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema,
	run: RunId,
	drafts: array(EmployeeDraftSchema).min(1).max(50)
}).superRefine((message, context) => checkEachOnce((i) => [
	"drafts",
	i,
	"id"
], message.drafts.map((draft) => draft.id), context));
/**
* The answer to `employee-draft-decided`, by its draft's id (isoplan-app#341), sent as soon as the
* decision is recorded on this computer: applied, or `refused`, as `unknown-draft`, this computer no
* longer has the draft, or `not-yours`, `by` isn't this runner's person. For an approval whose job
* says what happens after approval, `employee-draft-after-approval` follows. A repeat of the
* decision gets the same answer.
*/
const EmployeeDraftDecisionAppliedMessageSchema = object({
	type: literal("employee-draft-decision-applied"),
	v: Version,
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema,
	draft: DraftId,
	refused: _enum(["unknown-draft", "not-yours"]).optional()
});
const employeeDraftAfterApproval = {
	type: literal("employee-draft-after-approval"),
	v: Version,
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema,
	draft: DraftId
};
/**
* How finishing the approved draft `draft` of the employee `key` goes on this computer
* (isoplan-app#341), for a job that says what happens after approval (JobSchema's `afterApproval`):
* `running`, a fork of the employee's trunk has the approved draft, as its owner changed it where
* they did, with only the job's after-approval brief and tools; `finished`; or `failed`, with `why`,
* secret-checked on this computer (a match sends only that its log there says why). Sent at each
* state, and again after each listing on a new connection until its last state went. The same state
* again is the same message.
*/
const EmployeeDraftAfterApprovalMessageSchema = discriminatedUnion("state", [object({
	...employeeDraftAfterApproval,
	state: _enum(["running", "finished"])
}), object({
	...employeeDraftAfterApproval,
	state: literal("failed"),
	why: Detail
})]);
/** The rhythm a job was started on by hand: on `days` of the last 7, or in each of the last `weeks` weeks. */
const Rhythm = discriminatedUnion("kind", [object({
	kind: literal("days"),
	days: number().int().min(1).max(7)
}), object({
	kind: literal("weeks"),
	weeks: number().int().min(2).max(52)
})]);
/**
* This computer's person keeps doing the same job by hand: they started it with the same skill
* (`skill`, where it was one) or the same first prompt on `rhythm`, and a job written from those
* sessions waits on this computer (isoplan-app#341, ADR 0013): an employee creation suggestion,
* `id`, made at `at`. Sent to one office only, the one the employee would be published to, once, and
* again after each new connection's first directory there until it ended. Never any of the job.
*/
const EmployeeCreationSuggestionMessageSchema = object({
	type: literal("employee-creation-suggestion"),
	v: Version,
	id: EmployeeCreationSuggestionId,
	rhythm: Rhythm,
	skill: SkillName.optional(),
	at: Time
});
/**
* The job this computer wrote from its person's sessions for the employee creation suggestion `id`,
* in answer to `employee-creation-suggestion-job-wanted` under its `request` (isoplan-app#341),
* carried as an expert creation suggestion carries its definition: the employee's `key`, `subject`,
* `project` and `model` where it has them, and its `job`, checked again on this computer against the
* secret and personal-data patterns first; or only `gone`, when a pattern matched or the job is
* gone. The server relays it to its person's browser and keeps none of it.
*/
const EmployeeCreationSuggestionJobMessageSchema = object({
	type: literal("employee-creation-suggestion-job"),
	v: Version,
	request: RequestId,
	id: EmployeeCreationSuggestionId,
	key: ExpertNameSchema.optional(),
	subject: Subject.optional(),
	project: ProjectWithARemote.optional(),
	model: Model.optional(),
	job: JobSchema.optional(),
	gone: literal(true).optional()
}).superRefine((message, context) => {
	if (message.gone) {
		for (const field of [
			"key",
			"subject",
			"project",
			"model",
			"job"
		]) if (message[field] !== void 0) context.addIssue({
			code: "custom",
			path: [field],
			message: "nothing of the job when it is gone"
		});
		return;
	}
	for (const field of [
		"key",
		"subject",
		"job"
	]) if (message[field] === void 0) context.addIssue({
		code: "custom",
		path: [field],
		message: "the employee's key, subject and job, or gone"
	});
});
/**
* How a `make-an-employee` goes on this computer, under its `request` (isoplan-app#341), at each
* state: `cloning`, it finds this computer's checkout of the project or clones it;
* `setting-up-experts`, it sets up here each expert of the job this computer keeps no instance of;
* `grounding`; `ready`, grounded, and its first run starts now; or `failed`, with why in `detail`,
* secret-checked on this computer (for a definition the personal-data patterns matched, the field).
* A making that failed leaves nothing behind: its runner removes the job file it wrote, and the
* server deletes the record it made of `key` for this making.
*/
const MakingAnEmployeeStateSchema = _enum([
	"cloning",
	"setting-up-experts",
	"grounding",
	"ready",
	"failed"
]);
const MakingAnEmployeeMessageSchema = object({
	type: literal("making-an-employee"),
	v: Version,
	request: RequestId,
	key: ExpertNameSchema,
	state: MakingAnEmployeeStateSchema,
	detail: Detail.optional()
});
const driven = {
	type: literal("driven"),
	v: Version
};
/**
* Why a runner won't do what a `drive` request asked, sent in place of its answer (protocol 0.5.0).
* `not-owner`: the acting person isn't the session's owner, this runner's person. `not-found`: this
* machine has no driven session by that id that it would act on, or, for a release, holds nothing
* withheld under that id (it was dropped, or the runner restarted since). `bypass-off`: the start asked for
* `bypassPermissions` in a project whose office doesn't allow it (`drive-policy`). `no-folder`: this
* machine has no folder for the room's project, or a start named a folder it didn't list in `folders` for that project, or that is no longer in it, or a branch it didn't list for it. `no-claude`: it has no claude binary. `busy`: the
* session can't take this now, such as while a turn runs, or an install or sign-in of Claude Code runs already. `no-prompt`: an answer names a prompt the
* session isn't waiting on (never raised by this runner, answered already, timed out or cancelled).
* `cap-reached`: the project already has `limit` driven sessions running on this machine.
* `unavailable` is anything else, saying what in `detail`. A runner never refuses `offline`: that is
* the server's own (FloorDriveRefusalReason).
*/
const DrivenRefusedSchema = discriminatedUnion("reason", [
	object({
		...driven,
		kind: literal("refused"),
		id: DriveId,
		reason: _enum([
			"not-owner",
			"not-found",
			"bypass-off",
			"no-folder",
			"no-claude",
			"busy",
			"no-prompt"
		]),
		detail: Detail.optional()
	}),
	object({
		...driven,
		kind: literal("refused"),
		id: DriveId,
		reason: literal("cap-reached"),
		limit: number().int().positive(),
		detail: Detail.optional()
	}),
	object({
		...driven,
		kind: literal("refused"),
		id: DriveId,
		reason: literal("unavailable"),
		detail: Detail
	})
]);
/**
* What a runner says of the driven sessions it holds (protocol 0.5.0), sent only by a runner that said
* `drive`. `started`, `output` (for an output request or a release) and `handed-back` answer a `drive`
* request by its `id`, and `refused` is sent in place of any answer; the rest are the sessions' own
* events, in the order they happened. A turn is named by the instruction that started it (`turn`): a
* start's first instruction by the start's `id`, and a driven take's first turn by the handoff
* message's `session`, the bare uuid. A driven take is answered by `taken`, as every take is (its
* failures say why no session opened), and then by `held` with why `started`. A turn that ends with no
* reply text sends no `reply`.
*
* Every `driven` message is live-only: it goes only while the runner's link is up and never waits in
* the link's reply outbox, so a long turn can't push the replies to the server's requests out of it,
* and a prompt that has timed out isn't shown again. The runner sends none on a connection until the
* server's first `drive-policy` on it has come, so a server from before driven sessions, which sends
* no drive-policy, is never sent one. With that first drive-policy, `holding` says where each session
* stands, and right after it the runner sends `prompt` again for each prompt still waiting, with the
* same `prompt` id and `expires`, so one raised while the link was down, or before the server
* restarted, can still be answered. A later drive-policy on the same connection sends neither again.
*
* The runner keeps every field within its limit (the MAX_* constants), cutting what it doesn't pick
* itself, such as a tool name, to fit: the server refuses a message over any limit and closes the
* runner's link.
*
* Nothing from a session leaves the machine without the runner's secret scan. A reply or output it
* matched has a `text` that only says so, and `withheld.id` for the owner to release it (drive
* `release`); a tool summary it matched isn't sent, and a prompt description it matched only says so,
* both marked `withheld`.
*/
const DrivenMessageSchema = discriminatedUnion("kind", [
	object({
		...driven,
		kind: literal("started"),
		id: DriveId,
		session: DrivenSessionId,
		room: Room,
		permissions: DrivePermissionsSchema
	}),
	object({
		...driven,
		kind: literal("turn-started"),
		session: DrivenSessionId,
		turn: DriveId
	}),
	object({
		...driven,
		kind: literal("tool"),
		session: DrivenSessionId,
		turn: DriveId,
		tool: ToolName,
		summary: string().min(1).max(500).optional(),
		withheld: literal(true).optional()
	}).superRefine((message, context) => {
		if (message.withheld && message.summary !== void 0) context.addIssue({
			code: "custom",
			path: ["summary"],
			message: "no summary when the secret scan withheld it"
		});
	}),
	object({
		...driven,
		kind: literal("reply"),
		session: DrivenSessionId,
		turn: DriveId,
		text: string().min(1).max(MAX_REPLY_LENGTH),
		cut: Cut,
		withheld: Withheld
	}),
	object({
		...driven,
		kind: literal("turn-ended"),
		session: DrivenSessionId,
		turn: DriveId,
		outcome: _enum([
			"done",
			"failed",
			"stopped"
		])
	}),
	object({
		...driven,
		kind: literal("opened"),
		id: DriveId,
		session: DrivenSessionId,
		room: Room,
		mode: StartModeSchema,
		note: Detail.optional()
	}),
	object({
		...driven,
		kind: literal("error"),
		session: DrivenSessionId,
		turn: DriveId.optional(),
		text: Detail
	}),
	object({
		...driven,
		kind: literal("output"),
		id: DriveId,
		session: DrivenSessionId,
		turn: DriveId.optional(),
		text: string().max(MAX_OUTPUT_LENGTH),
		cut: Cut,
		withheld: Withheld
	}),
	object({
		...driven,
		kind: literal("prompt"),
		session: DrivenSessionId,
		turn: DriveId.optional(),
		prompt: DriveId,
		tool: ToolName,
		description: string().min(1).max(MAX_PROMPT_LENGTH),
		withheld: literal(true).optional(),
		expires: datetime({ offset: true })
	}),
	object({
		...driven,
		kind: literal("prompt-ended"),
		session: DrivenSessionId,
		prompt: DriveId,
		outcome: _enum([
			"allowed",
			"denied",
			"timed-out",
			"cancelled"
		]),
		id: DriveId.optional()
	}),
	object({
		...driven,
		kind: literal("held"),
		session: DrivenSessionId,
		room: Room,
		why: _enum([
			"started",
			"reopened",
			"restored"
		]),
		permissions: DrivePermissionsSchema
	}),
	object({
		...driven,
		kind: literal("released"),
		session: DrivenSessionId,
		why: _enum([
			"stopped",
			"handed-back",
			"idle-closed",
			"crashed",
			"removed"
		]),
		id: DriveId.optional()
	}),
	object({
		...driven,
		kind: literal("handed-back"),
		id: DriveId,
		session: DrivenSessionId,
		command: string().min(1).max(500),
		folder: Folder
	}),
	DrivenRefusedSchema,
	object({
		...driven,
		kind: literal("claude"),
		claude: ClaudeCliSchema,
		doing: _enum(["installing", "signing-in"]).optional(),
		progress: Detail.optional(),
		url: url({ protocol: /^https$/ }).max(MAX_SIGN_IN_URL_LENGTH).optional(),
		failed: Detail.optional(),
		id: DriveId.optional()
	}),
	object({
		...driven,
		kind: literal("holding"),
		sessions: array(object({
			session: DrivenSessionId,
			room: Room,
			held: boolean(),
			permissions: DrivePermissionsSchema,
			turn: DriveId.optional()
		})).max(200)
	}),
	object({
		...driven,
		kind: literal("folders"),
		repos: array(object({
			project: string().min(1),
			folders: array(Folder).min(1).max(5),
			branches: array(BranchName).max(100).optional()
		})).max(100)
	})
]);
/** Adds an issue when the message is longer than MAX_RUN_MESSAGE_LENGTH characters of JSON. */
const fitsInOneMessage = (message, context) => {
	if (JSON.stringify(message).length > 1e6) context.addIssue({
		code: "custom",
		path: [],
		message: `at most ${MAX_RUN_MESSAGE_LENGTH} characters of JSON`
	});
};
/**
* The answer to `employee-job` (see "Employee builder"), once the job file of save `save` is written
* on this computer: `on`, as the file now has it, and `nextRunAt` when it is on and scheduled; or
* `refused`, why not in words: the check's first problem with this computer's tools, a key that
* differs from the one this computer holds for the employee, a card-made employee or an expert with
* that key here, or the disk. Exactly one of `on` and `refused`.
*/
const EmployeeJobAppliedMessageSchema = object({
	type: literal("employee-job-applied"),
	v: Version,
	employee: EmployeeIdSchema,
	save: EmployeeSaveIdSchema,
	on: boolean().optional(),
	nextRunAt: Time.optional(),
	refused: Detail.optional()
}).superRefine((message, context) => {
	if (message.on === void 0 === (message.refused === void 0)) context.addIssue({
		code: "custom",
		path: ["on"],
		message: "on or refused: one of the two"
	});
	if (message.nextRunAt !== void 0 && message.on !== true) context.addIssue({
		code: "custom",
		path: ["nextRunAt"],
		message: "only for a job that is on"
	});
});
/**
* The tools connected on this computer (see "Employee builder", isoplan-app ADR 0004), the whole list
* each time: after the first directory on a connection and on each change. Each name once, and
* JOB_BUILT_IN_TOOLS among them. Each entry is secret-checked whole, `name` and `from`, and one with
* any match is left out.
*/
const ConnectedToolsMessageSchema = object({
	type: literal("connected-tools"),
	v: Version,
	tools: array(ConnectedToolSchema).max(MAX_CONNECTED_TOOLS)
}).superRefine((message, context) => {
	const names = message.tools.map((tool) => tool.name);
	checkEachOnce((i) => [
		"tools",
		i,
		"name"
	], names, context);
	const missing = JOB_BUILT_IN_TOOLS.filter((tool) => !names.includes(tool));
	if (missing.length > 0) context.addIssue({
		code: "custom",
		path: ["tools"],
		message: `the built-in tools among them: ${missing.join(", ")}`
	});
});
/**
* The defaults a computer gives a builder-made employee's job, from its runner.json: limits a job
* leaves out (`runMinutes`, `dayMinutes`, `runTokens`, `dayTokens`), the tries of a step that leaves
* them out (`stepTries`) and the hours a review step waits when it says none (`reviewWaitsForHours`),
* so the builder shows each as a number. The last two keep to the bounds of a step's own `tries`
* and `waitsForHours`, since they stand in for them.
*/
const ComputerJobDefaultsSchema = object({
	runMinutes: number().int().positive(),
	dayMinutes: number().int().positive(),
	runTokens: number().int().positive(),
	dayTokens: number().int().positive(),
	stepTries: StepTriesSchema,
	reviewWaitsForHours: number().int().min(1).max(720)
});
/**
* This computer's defaults for a builder-made employee's job (see "Employee builder",
* ComputerJobDefaultsSchema). Sent after the first directory on a connection and when runner.json
* changes.
*/
const ComputerJobDefaultsMessageSchema = object({
	type: literal("computer-job-defaults"),
	v: Version,
	...ComputerJobDefaultsSchema.shape
});
/** The answers a run can be refused with (see `employee-run-started`). */
const EmployeeRunRefusalSchema = _enum([
	"run-under-way",
	"not-yours",
	"no-job-here",
	"cannot-run"
]);
/**
* The answer to `employee-run-now` or `employee-trial-run` (see "Employee builder"), by its `id`:
* the run started as `run` (a trial run's `run` is its own `id`), or `refused`: `run-under-way`, a
* run of the employee is under way; `not-yours`, `by` isn't this runner's person; `no-job-here`,
* this computer has no job file for it (to `employee-run-now` only); or `cannot-run`, with the
* check's first problem with this computer's tools in `says`. Exactly one of `run` and `refused`.
*/
const EmployeeRunStartedMessageSchema = object({
	type: literal("employee-run-started"),
	v: Version,
	id: uuid(),
	employee: EmployeeIdSchema,
	run: RunId.optional(),
	refused: EmployeeRunRefusalSchema.optional(),
	says: Detail.optional()
}).superRefine((message, context) => {
	if (message.run === void 0 === (message.refused === void 0)) context.addIssue({
		code: "custom",
		path: ["run"],
		message: "run or refused: one of the two"
	});
	if (message.says !== void 0 && message.refused === void 0) context.addIssue({
		code: "custom",
		path: ["says"],
		message: "only with refused"
	});
	if (message.refused === "cannot-run" && message.says === void 0) context.addIssue({
		code: "custom",
		path: ["says"],
		message: "the check's first problem, with cannot-run"
	});
});
/**
* Which one of each list a line of a run is on (see RunRecordStepSchema), outermost first. Each entry
* is a different for each of the job, so no job that passes the check nests deeper than its steps.
*/
const WhichOfEachList = array(object({
	forEach: FlowchartIdSchema,
	n: number().int().nonnegative()
})).max(200);
/**
* One line of a run's record: one step, run once (see "Employee builder").
* - `of`: which one of each list it ran for, outermost first, `n` counting from 0 in the list's
*   order. A for each's line for its item k ends with its own `{ forEach, n: k }` and gives its
*   `each` variable's value; its `done` line has no entry for itself. Every line on that item's path
*   carries the same entry.
* - `startedAt`, and `endedAt` unless the line `waits`: a review step's first line, while its path
*   waits; its second has `endedAt` and `wayOut`, when it is answered or its time passes.
* - `tookIn` and `gaveOut`: the values it was given and gave, each cut to
*   MAX_RUN_RECORD_VALUE_LENGTH or withheld by the secret check on its computer.
* - `wayOut` it took; `tries` it took; `failed`, why, in Isoplan's words, secret-checked.
* - `onlyShown`: a trial run's step that did nothing outside; `tookIn` is what it would have sent.
* - `cutShortByARestart`: the runner stopped while this step ran, so it has no `wayOut`; a later line
*   for the same step and `of` is it run again.
*/
const RunRecordStepSchema = object({
	step: FlowchartIdSchema,
	of: WhichOfEachList.optional(),
	startedAt: Time,
	endedAt: Time.optional(),
	waits: literal(true).optional(),
	tookIn: array(RunRecordValueSchema).max(60),
	gaveOut: array(RunRecordValueSchema).max(60),
	wayOut: FlowchartIdSchema.optional(),
	tries: number().int().positive().max(5).optional(),
	failed: Detail.optional(),
	onlyShown: literal(true).optional(),
	cutShortByARestart: literal(true).optional()
}).superRefine((line, context) => {
	if (line.endedAt === void 0 !== (line.waits === true)) context.addIssue({
		code: "custom",
		path: ["endedAt"],
		message: "when the line ended: on every line but one that waits"
	});
	if (line.wayOut !== void 0 && (line.waits || line.cutShortByARestart)) context.addIssue({
		code: "custom",
		path: ["wayOut"],
		message: "none on a line that waits or was cut short by a restart"
	});
});
/** How a run ended, as admins see it: `why` is its owner's alone. */
const runEndedAsAdminsSeeIt = {
	at: Time,
	how: _enum([
		"ran",
		"failed",
		"stopped",
		"missed",
		"held-back"
	]),
	limit: JobLimitSchema.optional(),
	nextRunAt: Time.optional()
};
const limitOnlyWhenStopped = (ended, context) => {
	if (ended.limit !== void 0 && ended.how !== "stopped") context.addIssue({
		code: "custom",
		path: ["limit"],
		message: "only on a stopped run"
	});
};
const RunEnded = object({
	...runEndedAsAdminsSeeIt,
	why: Detail.optional()
}).superRefine(limitOnlyWhenStopped);
/**
* One piece of the record of run `run` of a builder-made employee (see "Employee builder"), at most
* MAX_RUN_RECORD_PIECE_LENGTH characters of JSON. Pieces are numbered `n` from 0; each never changes
* once sent, each line goes in exactly one, and the runner keeps each until
* `employee-run-record-received` names it.
* - Piece 0 goes as the run starts, or is due for one that never started. After that the runner
*   sends a piece with the lines that ended since the last, at each step's end or at most every
*   `recordPieceSeconds` (runner.json) while lines wait, and starts a new piece before a line would
*   take one past its cap.
* - Exactly one of `save` (the save it ran) and `trial` (a trial run: `run` is its id).
* - Only piece 0 has `scheduledFor` and `started`. A run that started has `started` there; one due by
*   its schedule has `scheduledFor`, a trial run never. A run that never started (`missed`,
*   `held-back`) is piece 0 alone with `scheduledFor`, no `started`, no steps, and `ended`.
* - `ended` says the run is over; later pieces still come for paths that waited. `limit` only on a
*   stopped run. A run restarted part-way resumes (see `cutShortByARestart`) or ends `failed`.
* - Admins see only `run`, `trial`, `scheduledFor`, `started` and `ended`'s `at`, `how`, `limit` and
*   `nextRunAt`; the rest is the owner's alone.
* - Before a piece leaves, every value and every `failed` is secret-checked on the computer, and a
*   match is replaced by `withheld` or by a line naming that computer's log.
*/
const EmployeeRunRecordMessageSchema = object({
	type: literal("employee-run-record"),
	v: Version,
	employee: EmployeeIdSchema,
	run: RunId,
	trial: literal(true).optional(),
	save: EmployeeSaveIdSchema.optional(),
	n: number().int().nonnegative(),
	scheduledFor: Time.optional(),
	started: object({
		at: Time,
		by: _enum(["schedule", "person"])
	}).optional(),
	steps: array(RunRecordStepSchema).max(200),
	ended: RunEnded.optional()
}).superRefine((piece, context) => {
	if (piece.save === void 0 === (piece.trial === void 0)) context.addIssue({
		code: "custom",
		path: ["save"],
		message: "save or trial: one of the two"
	});
	const neverStarted = piece.ended?.how === "missed" || piece.ended?.how === "held-back";
	if (piece.n > 0) {
		if (piece.scheduledFor !== void 0) context.addIssue({
			code: "custom",
			path: ["scheduledFor"],
			message: "only on piece 0"
		});
		if (piece.started !== void 0) context.addIssue({
			code: "custom",
			path: ["started"],
			message: "only on piece 0"
		});
		if (neverStarted) context.addIssue({
			code: "custom",
			path: ["n"],
			message: "a run that never started is piece 0 alone"
		});
	} else {
		if (neverStarted && piece.started !== void 0) context.addIssue({
			code: "custom",
			path: ["started"],
			message: "none on a run that never started"
		});
		if (!neverStarted && piece.started === void 0) context.addIssue({
			code: "custom",
			path: ["started"],
			message: "on piece 0 of a run that started"
		});
		if (neverStarted && piece.steps.length > 0) context.addIssue({
			code: "custom",
			path: ["steps"],
			message: "none on a run that never started"
		});
		if (piece.trial) {
			if (piece.scheduledFor !== void 0) context.addIssue({
				code: "custom",
				path: ["scheduledFor"],
				message: "none on a trial run"
			});
			if (neverStarted) context.addIssue({
				code: "custom",
				path: ["ended", "how"],
				message: "a trial run is never missed or held back"
			});
			else if (piece.started?.by === "schedule") context.addIssue({
				code: "custom",
				path: ["started", "by"],
				message: "a person starts a trial run"
			});
		} else if ((neverStarted || piece.started?.by === "schedule") !== (piece.scheduledFor !== void 0)) context.addIssue({
			code: "custom",
			path: ["scheduledFor"],
			message: "on piece 0 of a run due by its schedule, and only then"
		});
	}
	if (JSON.stringify(piece).length > 9e5) context.addIssue({
		code: "custom",
		path: [],
		message: `at most ${MAX_RUN_RECORD_PIECE_LENGTH} characters of JSON`
	});
});
/** The most review steps whose paths wait on one computer, as `employee-reviews-still-waiting` lists them. */
const MAX_REVIEWS_WAITING = 1e3;
/**
* A variable as what waits at a review step shows it: its `name`, `type` and a one-of's `options` as
* the job had them when the run started, and its `value` where this path has set one (absent: not
* set on this path), which fits its type.
*/
const ShownVariable = object({
	variable: FlowchartIdSchema,
	name: FlowchartVariableSchema.shape.name,
	type: FlowchartVariableSchema.shape.type,
	options: FlowchartVariableSchema.shape.options,
	value: FlowchartValueSchema.optional()
}).superRefine((shown, context) => {
	if (shown.options !== void 0 && shown.type !== "one-of") context.addIssue({
		code: "custom",
		path: ["options"],
		message: "only a one-of variable has choices"
	});
	const why = shown.value === void 0 ? null : whyAValueDoesNotFit(shown, shown.value);
	if (why !== null) context.addIssue({
		code: "custom",
		path: ["value"],
		message: why
	});
});
/**
* What waits at review step `step` of run `run` for its owner (see "Employee builder"), flowchart
* jobs only, by the runner's `id` for it: the step's `title`, `of` (which one of each list, as a
* run's record has it), `as` a draft or a question, the variables it `shows` and those it lets its
* owner change (`canChange`, each among `shows`), its own answers (`waysOut`, never `no-answer`,
* each marked `asksForACorrection` where it asks for one), and `expiresAt`, when its time passes
* and the path takes `no-answer`. With the step's title, the card reads and edits without the job, which a later
* save may change.
* - Exactly one of `save` and `trial`; a trial run's goes to the builder page, never the floor.
* - Secret-checked on the computer first: a match fails that path and nothing is sent. Its values
*   are whole, so a review step whose message would pass MAX_RUN_MESSAGE_LENGTH fails its path in
*   words.
* - Sent again until `employee-review-waiting-received` names its id.
* - While one `as: "draft"` from the last run waits, no new run starts, unless the job's schedule
*   says `startsARunWhileADraftWaits`. A question holds none back.
*/
const EmployeeReviewWaitingMessageSchema = object({
	type: literal("employee-review-waiting"),
	v: Version,
	id: uuid(),
	employee: EmployeeIdSchema,
	run: RunId,
	trial: literal(true).optional(),
	save: EmployeeSaveIdSchema.optional(),
	step: FlowchartIdSchema,
	title: everyStepHolds.title,
	of: WhichOfEachList.optional(),
	as: _enum(["draft", "question"]),
	shows: array(ShownVariable).max(30),
	canChange: array(FlowchartIdSchema).max(30),
	waysOut: array(object({
		id: FlowchartIdSchema,
		label: FlowchartWayOutSchema.shape.label,
		asksForACorrection: literal(true).optional()
	})).min(1).max(20),
	expiresAt: Time
}).superRefine((message, context) => {
	if (message.save === void 0 === (message.trial === void 0)) context.addIssue({
		code: "custom",
		path: ["save"],
		message: "save or trial: one of the two"
	});
	const shown = message.shows.map((variable) => variable.variable);
	checkEachOnce((i) => [
		"shows",
		i,
		"variable"
	], shown, context);
	checkEachOnce((i) => ["canChange", i], message.canChange, context);
	message.canChange.forEach((variable, i) => {
		if (!shown.includes(variable)) context.addIssue({
			code: "custom",
			path: ["canChange", i],
			message: "among shows"
		});
	});
	checkEachOnce((i) => [
		"waysOut",
		i,
		"id"
	], message.waysOut.map((wayOut) => wayOut.id), context);
	message.waysOut.forEach((wayOut, i) => {
		if (wayOut.id === WAY_OUT.noAnswer) context.addIssue({
			code: "custom",
			path: [
				"waysOut",
				i,
				"id"
			],
			message: "its own answers only, never no-answer"
		});
	});
	fitsInOneMessage(message, context);
});
/**
* Every review step's `id` that waits on this computer (see "Employee builder"), each once: the whole
* list on each link and on each change. The office drops what it holds for this computer that isn't
* listed.
* - At most MAX_REVIEWS_WAITING wait on one computer, across all its employees: a path that reaches
*   a review step while that many wait fails in words, and nothing is sent for it.
*/
const EmployeeReviewsStillWaitingMessageSchema = object({
	type: literal("employee-reviews-still-waiting"),
	v: Version,
	ids: array(uuid()).max(MAX_REVIEWS_WAITING)
}).superRefine((message, context) => checkEachOnce((i) => ["ids", i], message.ids, context));
/**
* The answer to `employee-review-answered` (see "Employee builder"), by its `id`: applied; applied
* `tooLate`, its time had passed and the path took `no-answer`; or `refused`: `unknown`, this computer
* has nothing waiting by that id; `not-yours`, `by` isn't this runner's person; or `does-not-fit`, a
* change that doesn't fit its variable or a way out the step doesn't have, with why in `says`, so
* the floor shows it and the office stops sending it. `says` exactly with `does-not-fit`.
*/
const EmployeeReviewAnswerAppliedMessageSchema = object({
	type: literal("employee-review-answer-applied"),
	v: Version,
	id: uuid(),
	employee: EmployeeIdSchema,
	tooLate: literal(true).optional(),
	refused: _enum([
		"unknown",
		"not-yours",
		"does-not-fit"
	]).optional(),
	says: Detail.optional()
}).superRefine((message, context) => {
	if (message.tooLate && message.refused !== void 0) context.addIssue({
		code: "custom",
		path: ["tooLate"],
		message: "tooLate or refused, never both"
	});
	if (message.refused === "does-not-fit" !== (message.says !== void 0)) context.addIssue({
		code: "custom",
		path: ["says"],
		message: "why, with does-not-fit and only then"
	});
});
/**
* A run's request to its employee's storage on the office (see "Employee builder"), by its `id`,
* answered `employee-storage-answer`. It names exactly one of `key` (a get, set or remove step's,
* joined) and `learnedBy` (what that step learned: a space of its own, which no key reaches).
* - With `key`: `op` `get` and `remove` carry no value; `set` carries `value`; `add` a number
*   `value`, added to the one kept as one act on the office; `keptForDays` only on `set` and `add`.
*   A trial run only gets: the runner keeps its set, add and remove for that trial run.
* - With `learnedBy`: `get`, or `set` with `learned` and `ifRevision`, the revision it read, so a
*   change made meanwhile is refused `changed-meanwhile`. It is written for real in a trial run too.
* - The runner checks `key` and `value` against the secret patterns, and `learned` against the
*   secret and personal-data patterns: on a match nothing is sent and the step fails in words naming
*   this computer's log. While a pattern file can't be read nothing is sent, and the step fails
*   after `storageWaitSeconds`. A joined key past MAX_STORAGE_KEY_LENGTH, or a request past
*   MAX_RUN_MESSAGE_LENGTH, fails the step in words before anything is sent.
*/
const EmployeeStorageRequestMessageSchema = object({
	type: literal("employee-storage-request"),
	v: Version,
	id: uuid(),
	employee: EmployeeIdSchema,
	run: RunId,
	trial: literal(true).optional(),
	op: _enum([
		"get",
		"set",
		"add",
		"remove"
	]),
	key: string().min(1).max(MAX_STORAGE_KEY_LENGTH).optional(),
	learnedBy: FlowchartIdSchema.optional(),
	value: FlowchartValueSchema.optional(),
	learned: WhatAStepLearnedSchema.optional(),
	ifRevision: number().int().nonnegative().optional(),
	keptForDays: number().int().min(1).max(MAX_KEPT_FOR_DAYS).optional()
}).superRefine((request, context) => {
	const issue = (path, message) => context.addIssue({
		code: "custom",
		path: [path],
		message
	});
	if (request.key === void 0 === (request.learnedBy === void 0)) issue("key", "key or learnedBy: one of the two");
	if (request.key !== void 0) {
		if (request.op === "set" && request.value === void 0) issue("value", "the value a set keeps");
		if (request.op === "add" && typeof request.value !== "number") issue("value", "the number an add adds");
		if ((request.op === "get" || request.op === "remove") && request.value !== void 0) issue("value", `none on a ${request.op}`);
		if (request.keptForDays !== void 0 && request.op !== "set" && request.op !== "add") issue("keptForDays", "only on a set or an add");
		if (request.trial && request.op !== "get") issue("op", "a trial run only gets by key");
		if (request.learned !== void 0) issue("learned", "only with learnedBy");
		if (request.ifRevision !== void 0) issue("ifRevision", "only with learnedBy");
	}
	if (request.learnedBy !== void 0) {
		if (request.op !== "get" && request.op !== "set") issue("op", "get or set what a step learned");
		if (request.op === "set" && request.learned === void 0) issue("learned", "what the step learned, on a set");
		if (request.op === "set" && request.ifRevision === void 0) issue("ifRevision", "the revision it read, on a set");
		if (request.op !== "set" && request.learned !== void 0) issue("learned", "only on a set");
		if (request.op !== "set" && request.ifRevision !== void 0) issue("ifRevision", "only on a set");
		if (request.value !== void 0) issue("value", "only with key");
		if (request.keptForDays !== void 0) issue("keptForDays", "only with key");
	}
	fitsInOneMessage(request, context);
});
/**
* The answer to `employee-builder-session-start`, by its `id` (see "Employee builder"): the builder's
* session started as `session`, or `refused`, why not in words. Exactly one of the two. From then on
* `drive` `instruct`, `stop`, `interrupt`, `output`, `answer` and `release`, and the `driven`
* messages, work by `session` as for any driven session, with no project.
*/
const EmployeeBuilderSessionStartedMessageSchema = object({
	type: literal("employee-builder-session-started"),
	v: Version,
	id: DriveId,
	employee: EmployeeIdSchema,
	session: DrivenSessionId.optional(),
	refused: Detail.optional()
}).superRefine((message, context) => {
	if (message.session === void 0 === (message.refused === void 0)) context.addIssue({
		code: "custom",
		path: ["session"],
		message: "session or refused: one of the two"
	});
});
/**
* How the work of a builder's session started from an employee creation suggestion's click ended (see
* "Employee builder", isoplan-app#458), by the start's `id`, once: `saved`; `left-unsaved-changes`,
* the job can't run yet, so the employee is off with unsaved changes and no save; or `failed`, with
* `why` in words. The one thing an owner is told that only the computer knows: the office makes
* every other notice from what it already has.
*/
const EmployeeCreationSuggestionBuildEndedMessageSchema = object({
	type: literal("employee-creation-suggestion-build-ended"),
	v: Version,
	id: DriveId,
	employee: EmployeeIdSchema,
	how: _enum([
		"saved",
		"left-unsaved-changes",
		"failed"
	]),
	why: Detail.optional()
});
/** One person's unsaved changes to a job, by the number the office gives each version of them. */
const Rev = number().int().nonnegative();
/**
* What an employee builder's agent asks with one of its tools (see `employee-builder-request`), by
* `tool`:
* - `list-employees`: the employees the person may change, and the offices they may make one in.
* - `make-employee`: a new employee named `name` in office `office`.
* - `list-job-templates`: the job templates the office has.
* - `start-from-job-template`: replace the person's unsaved changes at `rev` with job template
*   `template`'s flowchart.
* - `read-job`: the job as the person has it.
* - `change-job`: apply `operation` to the person's unsaved changes at `rev`.
* - `check-job`: the check, with the tools of the computer the employee runs on.
* - `list-tools`: the tools connected on that computer.
* - `save`: save the person's unsaved changes, `over` the latest save when they started from an
*   older one.
* - `set-on`: turn the employee on or off.
* - `start-trial-run`: a trial run of the unsaved changes, through each list's first
*   `firstOfEachList`, with what each AI and tool step does (absent: whatAStepDoesInATrialRun).
* - `run-now`: run the saved job now.
* - `read-run-record`: run `run`'s record (absent: the latest), piece `n` (absent: 0).
* - `say-stage`: the whole list of a job template's stages as the agent has it now, for the person
*   to see beside the conversation.
*/
const EmployeeBuilderAskSchema = discriminatedUnion("tool", [
	object({ tool: literal("list-employees") }),
	object({
		tool: literal("make-employee"),
		name: FlowchartJobSettingsSchema.shape.name,
		office: string().min(1).max(100)
	}),
	object({ tool: literal("list-job-templates") }),
	object({
		tool: literal("start-from-job-template"),
		rev: Rev,
		template: FlowchartIdSchema
	}),
	object({ tool: literal("read-job") }),
	object({
		tool: literal("change-job"),
		rev: Rev,
		operation: FlowchartJobOperationSchema
	}),
	object({ tool: literal("check-job") }),
	object({ tool: literal("list-tools") }),
	object({
		tool: literal("save"),
		over: EmployeeSaveIdSchema.optional()
	}),
	object({
		tool: literal("set-on"),
		on: boolean()
	}),
	object({
		tool: literal("start-trial-run"),
		firstOfEachList: number().int().min(1).max(50).optional(),
		stepsInTrialRun: record(FlowchartIdSchema, _enum(IN_A_TRIAL_RUN)).optional()
	}),
	object({ tool: literal("run-now") }),
	object({
		tool: literal("read-run-record"),
		run: RunId.optional(),
		n: number().int().nonnegative().optional()
	}),
	object({
		tool: literal("say-stage"),
		stages: array(object({
			stage: JobTemplateStageSchema.shape.stage,
			state: _enum(["on", "settled"]),
			says: Detail.optional()
		})).max(20)
	})
]);
/** The asks that name no employee: every other ask is about the employee its request names. */
const ASKS_ABOUT_NO_EMPLOYEE = [
	"list-employees",
	"make-employee",
	"list-job-templates"
];
/**
* An employee builder's agent's ask with one of its tools (see "Employee builder",
* EmployeeBuilderAskSchema), by the runner's `id` for it, answered `employee-builder-answer`. The
* tools are served from the runner's local MCP endpoint, and the office knows who asks from the
* runner's link: that runner's person. `session`: the session that asked, so the office marks what
* its agent changed. `employee`: the employee it is about, on every ask but `list-employees`,
* `make-employee` and `list-job-templates`. Each tool runs only when the person tells the agent to.
* Before it leaves, the runner secret-checks every text in `change-job`'s operation, `make-employee`'s
* name and `say-stage`'s stages: on a match nothing is sent, and the tool tells the agent in words
* which field matched.
*/
const EmployeeBuilderRequestMessageSchema = object({
	type: literal("employee-builder-request"),
	v: Version,
	id: uuid(),
	session: DrivenSessionId.optional(),
	employee: EmployeeIdSchema.optional(),
	ask: EmployeeBuilderAskSchema
}).superRefine((message, context) => {
	if (message.employee === void 0 && !ASKS_ABOUT_NO_EMPLOYEE.includes(message.ask.tool)) context.addIssue({
		code: "custom",
		path: ["employee"],
		message: `the employee ${message.ask.tool} is about`
	});
	fitsInOneMessage(message, context);
});
discriminatedUnion("type", [
	HelloMessageSchema,
	RunnerHelloMessageSchema,
	FullMessageSchema,
	ChangesMessageSchema,
	ReplyMessageSchema,
	RefusalMessageSchema,
	HandOverMessageSchema,
	HandOverCheckMessageSchema,
	TakeMessageSchema,
	TakenMessageSchema,
	AskRoomMessageSchema,
	AskCheckMessageSchema,
	AskedAckMessageSchema,
	DrivenMessageSchema,
	object({
		type: literal("session-sharing-choice"),
		v: Version,
		on: boolean().nullable()
	}),
	object({
		type: literal("handover-reject"),
		v: Version,
		id: HandoffId
	}),
	object({
		type: literal("handover-rejection-seen"),
		v: Version,
		id: HandoffId
	}),
	object({
		type: literal("profile-offered"),
		v: Version
	}),
	object({
		type: literal("profile-offer-ended"),
		v: Version
	}),
	AskExpertMessageSchema,
	ExpertCreationSuggestionMessageSchema,
	RunnerExpertCreationSuggestionEndedMessageSchema,
	ExpertCreationProgressMessageSchema,
	ExpertDefinitionMessageSchema,
	ExpertRecordWantedMessageSchema,
	ExpertInstanceStatesMessageSchema,
	ExpertQuestionMessageSchema,
	ExpertSetUpOfferedMessageSchema,
	ExpertProofFailedMessageSchema,
	ExpertInstanceLearnedMessageSchema,
	ExpertLearnedWantedAfterMessageSchema,
	TaskCreateMessageSchema,
	AttemptStartMessageSchema,
	TaskMessageSchema,
	TaskCancelMessageSchema,
	TaskReportAckMessageSchema,
	TaskStartMessageSchema,
	AskLeadMessageSchema,
	LeadQuestionAckMessageSchema,
	LeadReplyMessageSchema,
	MessageSessionMessageSchema,
	LeadMessageAckMessageSchema,
	TaskEscalationAckMessageSchema,
	TaskGateMessageSchema,
	GateAckMessageSchema,
	EmployeeRunsMessageSchema,
	EmployeeDraftsMessageSchema,
	EmployeeDraftDecisionAppliedMessageSchema,
	EmployeeDraftAfterApprovalMessageSchema,
	EmployeeCreationSuggestionMessageSchema,
	EmployeeCreationSuggestionJobMessageSchema,
	MakingAnEmployeeMessageSchema,
	EmployeeJobAppliedMessageSchema,
	ConnectedToolsMessageSchema,
	ComputerJobDefaultsMessageSchema,
	EmployeeRunStartedMessageSchema,
	EmployeeRunRecordMessageSchema,
	EmployeeReviewWaitingMessageSchema,
	EmployeeReviewsStillWaitingMessageSchema,
	EmployeeReviewAnswerAppliedMessageSchema,
	EmployeeStorageRequestMessageSchema,
	EmployeeBuilderSessionStartedMessageSchema,
	EmployeeCreationSuggestionBuildEndedMessageSchema,
	EmployeeBuilderRequestMessageSchema,
	MultiplayerInviteMessageSchema,
	MultiplayerBriefMessageSchema,
	MultiplayerSendPointMessageSchema,
	MultiplayerGiveOutcomeMessageSchema,
	MultiplayerPointShownMessageSchema,
	MultiplayerSaidMessageSchema,
	MultiplayerHeardTakenMessageSchema,
	MultiplayerEndMessageSchema,
	MultiplayerInvitationAnswerMessageSchema,
	ConflictCheckMessageSchema,
	ConflictCheckedMessageSchema,
	ConflictOutcomeMessageSchema,
	ConflictToldShownMessageSchema,
	ConflictChangedMessageSchema
]);
/** Asks the data layer to send its facts in full. */
const RepairMessageSchema = object({
	type: literal("repair"),
	v: Version,
	reason: string().optional()
});
/**
* A note for the later editor of `file`, which the data layer adds to `agent`'s next tool result.
* With `key` (isoplan-app#480), from a server that reads file facts by key: `file` is the file's own
* name, and `text` writes the file as `{file}`, which the data layer fills in with the path of
* `agent`'s latest edit with that key, or with `file` when it has none, so the agent reads the
* path it knows and the server never had.
* With `between` (isoplan-app#490), only to a session whose fact says `agreesOnConflicts`: the server
* opened a conflict with the other session (conflict-between-agents.ts), so the two changes are compared
* before the agent is given `text`.
*/
const ConflictMessageSchema = object({
	type: literal("conflict"),
	v: Version,
	agent: string().min(1),
	file: string().min(1),
	key: string().min(1).optional(),
	text: string().min(1),
	between: ConflictBetweenSchema.optional()
});
/**
* Sent after a hello is let in, by a server that reads where an edit or command lands (#74): the
* projects of the session's office it may report work in, lower-cased: every one with a remote, and
* of those with none (`local:`), only the hello's own machine's. A data layer reports a file,
* command or worktree outside the session's own project only for one of these, and one that hasn't
* had a welcome on its connection keeps them on the machine, as an older server would read them as
* the session's own.
*/
const WelcomeMessageSchema = object({
	type: literal("welcome"),
	v: Version,
	projects: array(string().min(1)),
	fileKeys: literal(true).optional(),
	agreesOnConflicts: literal(true).optional()
});
/** Something the data layer should show. */
const ErrorMessageSchema = object({
	type: literal("error"),
	v: Version,
	code: string().min(1),
	message: string()
});
/**
* Something for the machine to answer, with a reply or a refusal carrying the same id. `session` is
* the session it concerns: the lead whose fork answers or writes the brief, or the session whose
* agent asked its owner. `room` is the room the caps count against.
*/
const RequestMessageSchema = discriminatedUnion("kind", [
	object({
		type: literal("request"),
		v: Version,
		id: RequestId,
		kind: literal("answer-question"),
		session: string().min(1),
		room: string().min(1),
		from: Account,
		question: string().min(1)
	}),
	object({
		type: literal("request"),
		v: Version,
		id: RequestId,
		kind: literal("write-brief"),
		session: string().min(1),
		room: string().min(1),
		handoff: HandoffId,
		to: Account,
		task: Task.optional()
	}),
	object({
		type: literal("request"),
		v: Version,
		id: RequestId,
		kind: literal("owner-answer"),
		session: string().min(1),
		question: string().min(1),
		answers: record(string(), string()),
		annotations: record(string(), object({
			notes: string().optional(),
			preview: string().optional()
		})).optional(),
		chat: literal(true).optional()
	}),
	object({
		type: literal("request"),
		v: Version,
		id: RequestId,
		kind: literal("owner-message"),
		session: string().min(1),
		from: Account,
		text: string().trim().min(1).max(MAX_OWNER_MESSAGE_LENGTH)
	}),
	object({
		type: literal("request"),
		v: Version,
		id: RequestId,
		kind: literal("focus"),
		handoff: HandoffId
	}),
	object({
		type: literal("request"),
		v: Version,
		id: RequestId,
		kind: literal("take-in-session"),
		session: string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
		code: string().min(1).max(20)
	})
]);
/**
* The request is over (its handoff was cancelled, dismissed or replaced): the machine drops what it
* holds for it, and doesn't send or push what it was still writing. From protocol 0.4.0 `id` may be
* a take's session id, to a runner taking a handoff from the floor that was cancelled or timed out:
* the take opens nothing more (a take into the Claude app doesn't open the app).
*/
const DropMessageSchema = object({
	type: literal("drop"),
	v: Version,
	id: RequestId
});
/**
* The owner released what the secret scan withheld, so the machine sends it now. On the runner's
* link `id` is the request whose reply was withheld; on a session's link it is the withheld
* report's `withheld.id`, and only that exact report is released.
*/
const ReleaseMessageSchema = object({
	type: literal("release"),
	v: Version,
	id: RequestId
});
/**
* A handoff for the receiver to take: sent to their runner when they take it from the floor, or to
* their session in answer to a take code.
*/
const HandoffMessageSchema = object({
	type: literal("handoff"),
	v: Version,
	handoff: HandoffSchema,
	mode: _enum([
		"terminal",
		"headless",
		"orca",
		"desktop",
		"driven"
	]).optional(),
	session: string().uuid().optional(),
	by: Account.optional(),
	room: Room.optional(),
	permissions: DrivePermissionsSchema.optional()
}).superRefine((message, context) => {
	if (message.mode !== "driven") return;
	for (const key of [
		"session",
		"by",
		"room",
		"permissions"
	]) if (message[key] === void 0) context.addIssue({
		code: "custom",
		path: [key],
		message: "required for a take as a driven session"
	});
});
/** A hand-over-check passed: `to` is the receiver the server found for the name given. */
const HandOverReadyMessageSchema = object({
	type: literal("hand-over-ready"),
	v: Version,
	handoff: HandoffId,
	to: Account
});
/**
* The sender's hand-over reached the room: `to` is the receiver the server found for the name given.
* `notice` (isoplan-app#466), from a server that sends it: how the receiver is told, or, when the
* office couldn't email them, the take command to pass on, never the invite link itself. `invite`:
* the link that invites them to join the office, while it is the sender's to pass on (the email
* didn't go, or is still being sent), kept beside the notice so the command can keep it out of the
* session's transcript. `code` (isoplan-app#466), from a server that sends it: the take code the
* handover waits under now, which the command always prints, so the sender can pass it on whatever
* the notice says, a handover to themselves included.
*/
const HandedOverMessageSchema = object({
	type: literal("handed-over"),
	v: Version,
	handoff: HandoffId,
	to: Account,
	code: string().min(1).max(20).optional(),
	notice: string().min(1).max(2e3).optional(),
	invite: string().min(1).max(2e3).optional()
});
/**
* Where a question asked of the room stands (#49), sent in answer to ask-room and ask-check, and
* down the asking session's own link when an answer arrives after it stopped polling. `queued`: the
* owner's machine can't answer now (it is off, its runner is away, a cap is reached, or the fork
* couldn't answer), and it is asked again later; `note` says why. `asking`: the owner's runner is
* answering. `withheld`: the answer matched a secret pattern on the owner's machine, which keeps it
* until they release it. `answered`, with `answer`. `dropped`: it won't be answered (the owner
* turned asking off, the handoff was dismissed, or it ran out of tries or time); `note` says why.
* `text` is the question as it was asked, `owner` the name of the person whose session answers, and
* `key` the ask's own key.
* An answered or dropped question is sent again down the session's own link until it is acked.
* A question asked of an expert (protocol 0.13.0) has `expert`, and `owner` is the host's name; its
* `code` says where it stands for ask_expert, and an answered one has the `commit` and `branch` its
* answer describes. From 0.17.0 no office sends one for an expert's question, which the asker's own
* runner answers, though an office from before 0.17.0 may still send a late end.
* A question a session started for a task asked its lead (isoplan-app#361) has `lead`, the lead
* session, and `owner` is the lead's person.
*/
const AskedMessageSchema = object({
	type: literal("asked"),
	v: Version,
	question: RequestId,
	text: string().min(1),
	state: _enum([
		"queued",
		"asking",
		"withheld",
		"answered",
		"dropped"
	]),
	answer: string().min(1).optional(),
	note: string().min(1).optional(),
	owner: string().optional(),
	/** The `key` the question was asked under, so the asking side knows which of its asks it was. */
	key: string().min(1).max(100).optional(),
	expert: ExpertNameSchema.optional(),
	code: ExpertCodeSchema.optional(),
	commit: Commit.optional(),
	branch: BranchName.optional(),
	lead: string().min(1).optional()
});
/**
* Whether this session may ask `room` now (#49), sent down its own link when it connects in a room
* that was handed to its person, and whenever that changes: a take grants it, and the owner can
* turn it off and on again.
*/
const AskRightsMessageSchema = object({
	type: literal("ask-rights"),
	v: Version,
	room: string().min(1),
	owner: Account,
	granted: boolean()
});
/**
* The handovers of a runner's person (isoplan-app#466), the whole list each time: sent to each of
* their runners after its hello, and whenever one of them changes. `waiting`: offered to them by
* someone else, not taken yet, with the take code, the giver's name and the project (repo) it is in,
* for the status line of their sessions, and `linkSecret`, from which the runner makes the key of
* each session's link to the office's handover page (HMAC-SHA256 of the bare session id, base64url):
* that key opens the page, and takes the handover there, for that session alone, while it waits;
* and `repos`, the path and remote of each repo it checks out, so the runner refuses a take only for
* changes in those (older servers leave it out); and `title` (protocol 0.25.0), the handoff's title, when
* it has one. `given`: made from one of their sessions, open (being written, held or offered) or taken
* (`takenAt`), so the runner keeps that session askable while its handover is open and for a while
* after it is taken. `took`: taken into one of their sessions, with whether that session may ask the
* room now, so a session the runner doesn't report (session sharing off) still hears its ask rights.
* `rejected` (isoplan-app#469): made by them for someone else, rejected by its receiver (`by`, their
* name), with any reason they gave, the repo's name, the giving session and when, until a runner says
* one of their sessions showed it (`handover-rejection-seen`). A server that sends `rejected`, even
* empty, takes `handover-reject` and `handover-rejection-seen`; one from before leaves it out.
* Sent only to a runner whose hello says `sessionSharing`.
*/
const HandoversMessageSchema = object({
	type: literal("handovers"),
	v: Version,
	waiting: array(object({
		id: HandoffId,
		from: string(),
		code: string().min(1).max(20),
		project: string().min(1).max(500),
		linkSecret: string().min(16).max(200),
		task: boolean(),
		repos: array(HandoffRepoSchema.pick({
			path: true,
			remote: true
		})).max(100).optional(),
		title: HandoffTitle.optional()
	})).max(500),
	given: array(object({
		id: HandoffId,
		session: string().min(1),
		open: boolean(),
		takenAt: string().optional()
	})).max(500),
	took: array(object({
		id: HandoffId,
		session: string().min(1),
		room: string().min(1),
		owner: Account,
		granted: boolean()
	})).max(500),
	rejected: array(object({
		id: HandoffId,
		by: string(),
		reason: string().min(1).max(300).optional(),
		repo: string().min(1).max(500),
		session: string().min(1),
		at: string()
	})).max(500).optional()
});
/**
* Session sharing for a runner's person on this office server (isoplan-app#466, ADR 0016): whether
* their sessions go into its offices unless their machine says otherwise (`default`, from the plan),
* and which offices an admin requires it on in: `requiredRepos`, the repos (project ids) of those
* offices, and `required` when every office on the server requires it. Sent to each runner first,
* at once after its hello, before anything else, so a runner that hears something else first, or
* nothing, knows the server is from before; and again whenever it changes. With `set`, the person
* chose it on the floor just now: the runner writes it to config.json's `sessionSharing`. Sent only
* to a runner whose hello says `sessionSharing`; one from before goes on sharing.
* `sources` (isoplan-app#489): the coding agents whose sessions this server takes, by their source.
* Absent, it takes `claude-code` alone: it is from before other agents, and would refuse a whole
* message that names one. So a session of another source, its hello and whatever it asks, hands over
* or takes included, goes only to a server that lists that source on the runner's connection that is
* up now: a server put back to an earlier version lists none on the next one. Strings, not
* SourceSchema, so a source newer than the runner doesn't cost it the message.
*
* `profileOffers` (isoplan-app#531): this server takes `profile-offered` and `profile-offer-ended`. A
* runner sends them only to a server that said so on its link, since one from before them writes what
* it drops, with the computer's name, to its log.
*/
const SessionSharingMessageSchema = object({
	type: literal("session-sharing"),
	v: Version,
	default: boolean(),
	required: boolean(),
	requiredRepos: array(string().min(1).max(500)).max(5e3).optional(),
	set: boolean().optional(),
	sources: array(string().min(1).max(50)).max(20).optional(),
	profileOffers: literal(true).optional()
});
/**
* The experts this session may ask now (protocol 0.13.0), the whole list each time, sorted by name:
* sent down the session's own link after its `full`, and whenever the list changes, only to a session
* whose fact says `asksExperts`. An empty list means none.
*/
const ExpertRightsMessageSchema = object({
	type: literal("expert-rights"),
	v: Version,
	experts: array(ExpertRightSchema).max(20)
});
const drive = {
	type: literal("drive"),
	v: Version,
	id: DriveId,
	by: Account
};
/**
* A person acting on a driven session from the floor (protocol 0.5.0), sent only to a runner that said
* `drive`, and only to the owner's own runner. `by` is the person acting, whom the runner checks is its
* own person, and refuses `not-owner` otherwise. The runner answers by `id` (see `driven`). Nothing is
* queued: the server refuses a request for a runner that isn't linked at once (`offline`, see
* FloorDriveRefusalReason).
*/
const DriveMessageSchema = discriminatedUnion("kind", [
	object({
		...drive,
		kind: literal("start"),
		room: Room.optional(),
		folder: Folder.optional(),
		branch: BranchName.optional(),
		project: ProjectSchema,
		roomSessions: array(DrivenSessionId).max(20).optional(),
		instruction: Instruction.optional(),
		permissions: DrivePermissionsSchema,
		mode: _enum([
			"terminal",
			"headless",
			"orca",
			"desktop",
			"driven"
		]).optional(),
		hidden: boolean().optional(),
		task: object({
			id: TaskIdSchema,
			attempt: TaskIdSchema,
			spec: string().trim().min(1).max(MAX_TASK_SPEC_LENGTH),
			lead: DrivenSessionId,
			session: uuid()
		}).optional(),
		multiplayer: MultiplayerStartSchema.optional()
	}).superRefine((message, context) => {
		if (message.multiplayer !== void 0) {
			for (const key of [
				"room",
				"roomSessions",
				"hidden",
				"instruction",
				"task"
			]) if (message[key] !== void 0) context.addIssue({
				code: "custom",
				path: [key],
				message: "a colleague's session opens in a folder, with the runner's brief"
			});
			if (message.folder === void 0) context.addIssue({
				code: "custom",
				path: ["folder"],
				message: "a colleague's session names the folder it opens in"
			});
			if (message.mode === "desktop" || message.mode === "headless") context.addIssue({
				code: "custom",
				path: ["mode"],
				message: "a colleague's session runs from the floor, in a terminal or in Orca"
			});
			return;
		}
		if (message.task !== void 0) {
			for (const key of [
				"room",
				"folder",
				"branch",
				"roomSessions",
				"mode",
				"hidden",
				"instruction"
			]) if (message[key] !== void 0) context.addIssue({
				code: "custom",
				path: [key],
				message: "a start for a task opens beside its lead's folder, with the runner's brief"
			});
			return;
		}
		if (message.hidden && message.mode === "orca") context.addIssue({
			code: "custom",
			path: ["hidden"],
			message: "a hidden start doesn't open in Orca, which would list its folder"
		});
		if (message.mode !== void 0 && message.mode !== "driven") {
			if (message.folder === void 0) context.addIssue({
				code: "custom",
				path: ["folder"],
				message: "a start that opens outside the floor names a folder"
			});
			if (message.instruction === void 0) context.addIssue({
				code: "custom",
				path: ["instruction"],
				message: "a start that opens outside the floor names its first instruction"
			});
		}
		if (message.folder === void 0) {
			if (message.room === void 0) context.addIssue({
				code: "custom",
				path: ["room"],
				message: "a start names a room, or a folder"
			});
			if (message.branch !== void 0) context.addIssue({
				code: "custom",
				path: ["branch"],
				message: "a start names a branch only with a folder"
			});
			if (message.hidden) context.addIssue({
				code: "custom",
				path: ["hidden"],
				message: "a start is hidden only with a folder"
			});
			return;
		}
		for (const key of ["room", "roomSessions"]) if (message[key] !== void 0) context.addIssue({
			code: "custom",
			path: [key],
			message: "a start in a folder opens a new room, with nothing from another"
		});
	}),
	object({
		...drive,
		kind: literal("instruct"),
		session: DrivenSessionId,
		text: Instruction
	}),
	object({
		...drive,
		kind: literal("stop"),
		session: DrivenSessionId,
		remove: literal(true).optional()
	}),
	object({
		...drive,
		kind: literal("interrupt"),
		session: DrivenSessionId
	}),
	object({
		...drive,
		kind: literal("hand-back"),
		session: DrivenSessionId
	}),
	object({
		...drive,
		kind: literal("output"),
		session: DrivenSessionId,
		turn: DriveId.optional()
	}),
	object({
		...drive,
		kind: literal("answer"),
		session: DrivenSessionId,
		prompt: DriveId,
		answer: _enum(["allow", "deny"])
	}),
	object({
		...drive,
		kind: literal("release"),
		session: DrivenSessionId,
		withheld: DriveId
	}),
	object({
		...drive,
		kind: literal("install-claude")
	}),
	object({
		...drive,
		kind: literal("sign-in-claude")
	})
]);
/**
* Where people may skip permission prompts in driven sessions (protocol 0.5.0): `bypassAllowed` lists
* the projects, lower-cased, whose office allows `bypassPermissions`; an admin can turn it off for the
* whole office. A project id here is as long as it comes, as everywhere in the protocol, so any
* project the server holds can be listed. Sent to a runner that said `drive` once its hello is let in,
* before any drive request, and again whenever an admin changes it. The runner sends no `driven`
* message on a connection before the first one has come on it. Until one arrives on a connection,
* and in any project it doesn't list, the runner opens no session's process with `bypassPermissions`:
* not to start, reopen or restore one. What a session already running does when its project leaves
* the list is the runner's to decide (#42).
*
* It is a message of its own, not a field of each start, because the runner enforces it as a standing
* rule: a change has to reach the runner while its sessions run, and a session the runner restores
* after its own restart comes with no start. Kept apart from a start's `permissions`, which is the
* person's own choice, a mistake in the server's start path alone can't skip prompts in a project
* whose office hasn't allowed it. It is by project because one server can host several offices, and a
* runner's link serves all of them.
*/
const DrivePolicyMessageSchema = object({
	type: literal("drive-policy"),
	v: Version,
	bypassAllowed: array(string().min(1)).max(1e3)
});
/**
* Create the expert the expert creation suggestion `expertCreationSuggestionId` drafted (protocol
* 0.15.0), as the person who confirmed it (`by`) set it on the floor, sent to the runner of the
* computer they chose, one of their own, which checks `by` is its own person. The runner finds its
* checkout of `project`, writes the expert file `key` with `subject`, `model`, `area` and `proof`, and
* answers with `expert-creation-progress` under `request`. Nothing is queued: the server refuses at
* once when that runner isn't linked.
*/
const CreateExpertFromSuggestionMessageSchema = object({
	type: literal("create-expert-from-suggestion"),
	v: Version,
	request: RequestId,
	expertCreationSuggestionId: ExpertCreationSuggestionId,
	key: ExpertNameSchema,
	subject: Subject,
	model: Model,
	project: ProjectSchema,
	area: Area,
	proof: Proof,
	by: Account
});
/**
* Draft an office-wide expert creation suggestion on `folder` of `project` (protocol 0.15.0), which
* several sessions searched within the period: sent to the runner of the latest of them. `sessions`:
* those on this runner's machine, newest first, whose work in the folder the draft is made from; the
* first is the suggestion's `session`. The runner answers with `expert-creation-suggestion`, scope
* `office`, whose `id` is `request`, or with `expert-creation-suggestion-ended` `no-draft`.
* `searchedBySessions` and `searchWindowDays` let the runner say why it is office-wide.
*/
const DraftOfficeWideExpertCreationSuggestionMessageSchema = object({
	type: literal("draft-office-wide-expert-creation-suggestion"),
	v: Version,
	request: ExpertCreationSuggestionId,
	project: ProjectSchema,
	folder: AreaPathSchema,
	sessions: array(string().min(1)).min(1).max(20),
	/** How many sessions in the office, on any machine, searched the folder within the window. */
	searchedBySessions: number().int().positive(),
	/** The window, in days: the office's `officeWideSuggestionWindowDays`. */
	searchWindowDays: number().positive()
});
/**
* One area this runner's person dismissed: a folder of a project, by its id, lower-cased. "Not now"
* lasts `until` a time, after which the same area may be suggested again; "Don't suggest this again"
* lasts `forever`. Exactly one of the two.
*/
const ExpertCreationSuggestionDismissalSchema = object({
	project: string().min(1),
	folder: AreaPathSchema,
	until: datetime({ offset: true }).optional(),
	forever: literal(true).optional()
}).superRefine((dismissal, context) => {
	if (dismissal.until === void 0 === (dismissal.forever === void 0)) context.addIssue({
		code: "custom",
		path: ["until"],
		message: "a dismissal lasts until a time, or forever: one of the two"
	});
});
/**
* The areas this runner's person dismissed (protocol 0.15.0), the whole list each time: sent to a
* runner that said `canCreateExpertsFromSuggestions` once its hello is let in, even an empty one, and
* whenever the list changes. The runner suggests no expert on an area it lists, and sends none of its
* expert creation suggestion messages on a connection before the connection's first one (see
* `expert-creation-suggestion`).
*/
const ExpertCreationSuggestionDismissalsMessageSchema = object({
	type: literal("expert-creation-suggestion-dismissals"),
	v: Version,
	dismissals: array(ExpertCreationSuggestionDismissalSchema).max(MAX_EXPERT_CREATION_SUGGESTION_DISMISSALS)
});
const expertCreationSuggestionEnded = {
	type: literal("expert-creation-suggestion-ended"),
	v: Version,
	id: ExpertCreationSuggestionId
};
/**
* How the expert creation suggestion `id` ended (protocol 0.15.0), sent to the runner that sent it:
* `made`, once the expert `key` is created and ready (with the key the person set, which may differ
* from the draft's), so the runner can tell the session that showed the need; `dismissed`, by a person
* on the floor, and only that; `refused`, the office won't keep it (its repo isn't taken there, the
* session is someone else's, it names an id the office didn't ask for, and the like); `expired`,
* unopened or with no expert created for the period the server keeps expert creation suggestions.
*/
const ServerExpertCreationSuggestionEndedMessageSchema = discriminatedUnion("why", [object({
	...expertCreationSuggestionEnded,
	why: literal("made"),
	key: ExpertNameSchema
}), object({
	...expertCreationSuggestionEnded,
	why: _enum([
		"dismissed",
		"refused",
		"expired"
	])
})]);
/**
* Every expert record whose project an office on this server holds (protocol 0.17.0), the whole list
* each time, each marked `yours` for this runner's person, and the caps of asks.json that the
* asker's runner checks over its person's questions on all their computers (`asking`): open
* questions per person per expert, questions per person in the last day, and the hours after which
* a question still unanswered ends. Sent to a runner that said `expertInstances` once its hello is
* let in, even an empty one, and whenever it changes; the first on a connection opens the family on
* it (see "Expert records and instances"). Each key once. `sharesWhatExpertInstancesLearn` (protocol
* 0.18.0): this server takes and sends the messages of "What instances learn", said only to a runner
* whose hello said it; the first directory on a connection decides it for that connection.
* `employees` (isoplan-app#341): this server takes employees and sends the messages of "Employees",
* said only to a runner whose hello said it, and decided for a connection by its first directory too.
* `employeeBuilder` (isoplan-app#449): this server takes builder-made employees and sends the
* messages of "Employee builder", said and decided the same way.
*/
const ExpertDirectoryMessageSchema = object({
	type: literal("expert-directory"),
	v: Version,
	experts: array(ExpertDirectoryEntrySchema).max(MAX_EXPERT_RECORDS),
	asking: object({
		openPerPersonPerExpert: number().int().positive(),
		perPersonPerDay: number().int().positive(),
		maxAgeHours: number().positive()
	}),
	sharesWhatExpertInstancesLearn: literal(true).optional(),
	employees: literal(true).optional(),
	employeeBuilder: literal(true).optional()
}).superRefine((message, context) => checkEachKeyOnce("experts", message.experts, context));
/**
* The expert record `expertRecordId` at `revision`, with its definition (protocol 0.17.0): in answer
* to `expert-record-wanted`, and sent unasked when the revision changes to every linked runner whose
* `expert-instance-states` has that record at `grounding` or `proof`, `ready`, or failed for a reason
* other than `clone` or `key-used-here`; a runner still cloning asks once it has the project.
* `owner` is the expert's owner, and `yours` marks it as this runner's person's own.
*/
const ExpertRecordMessageSchema = object({
	type: literal("expert-record"),
	v: Version,
	expertRecordId: ExpertRecordIdSchema,
	revision: Revision,
	owner: Account,
	yours: literal(true).optional(),
	definition: ExpertDefinitionSchema
});
const expertDefinitionResult = {
	type: literal("expert-definition-result"),
	v: Version,
	key: ExpertNameSchema
};
const expertDefinitionRefused = {
	...expertDefinitionResult,
	outcome: literal("refused")
};
/**
* The answer to `expert-definition` for the expert `key` (protocol 0.17.0): `published`, as the record
* `expertRecordId` at `revision` (a definition unchanged keeps its revision); or `refused`, for its
* `reason`: `edited-elsewhere`, the record changed since the revision `basedOn` named, so the runner
* writes the record's `definition`, at `revision`, into the expert file; `key-taken`, another
* person's expert has the key; `not-owner`, the record `basedOn` named is now another person's, its
* owner changed; `project-not-in-an-office`, no office on this server holds its project; `deleted`,
* the record `basedOn` named was deleted on the floor; `runs-elsewhere` (isoplan-app#341), for an
* employee's definition only: the employee runs on another computer of its owner's, `machineName`,
* the one it was first published from, so this one neither publishes nor runs it.
*/
const ExpertDefinitionResultMessageSchema = discriminatedUnion("outcome", [object({
	...expertDefinitionResult,
	outcome: literal("published"),
	expertRecordId: ExpertRecordIdSchema,
	revision: Revision
}), discriminatedUnion("reason", [
	object({
		...expertDefinitionRefused,
		reason: literal("edited-elsewhere"),
		expertRecordId: ExpertRecordIdSchema,
		revision: Revision,
		definition: ExpertDefinitionSchema
	}),
	object({
		...expertDefinitionRefused,
		reason: _enum([
			"key-taken",
			"not-owner",
			"project-not-in-an-office",
			"deleted"
		])
	}),
	object({
		...expertDefinitionRefused,
		reason: literal("runs-elsewhere"),
		machineName: string().min(1)
	})
])]);
/**
* The expert record `expertRecordId` of the expert `key` was deleted on the floor, by `by` (protocol
* 0.17.0): sent to every linked runner then, and to each runner that links within the 30 days after.
* A runner acts on it only where its files are tied to that record, never another record of the key.
*/
const ExpertDeletedMessageSchema = object({
	type: literal("expert-deleted"),
	v: Version,
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema,
	by: Account
});
/**
* Set up this computer's instance of the expert `key` from the record `expertRecordId` (protocol
* 0.17.0): its person's one click on the floor, or Try again after a failure (`again`, which grounds
* it again now). Sent to that person's own runner on the computer they chose; `by` is the account
* that runner said hello as, which the runner checks is its own, starting nothing otherwise. Nothing
* is queued: the server refuses at once when that runner isn't linked. How the set-up goes, the
* runner says in `expert-instance-states`. To a runner that runs employees (isoplan-app#341) it may
* name an employee's key and record, with `again`: its owner's Try again after a failed grounding,
* sent to the runner of the computer the employee runs on, which grounds it again now. No expert on
* a computer shares a key with one of its employees, so that runner sends the key to its employee.
*/
const SetUpExpertInstanceMessageSchema = object({
	type: literal("set-up-expert-instance"),
	v: Version,
	request: RequestId,
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema,
	by: Account,
	again: literal(true).optional()
});
/**
* The offer to set up the expert `key` on this computer, from the record `expertRecordId`, ended
* (protocol 0.17.0): `dismissed` on the floor; `expired`; `set-up`, an instance of it is listed; or
* `gone`, the record was deleted or its project left every office. Sent to that person's runner on
* that computer when it ends, and on each link for every offer of that computer that ended in the 30
* days after it was offered.
*/
const ExpertSetUpOfferEndedMessageSchema = object({
	type: literal("expert-set-up-offer-ended"),
	v: Version,
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema,
	why: _enum([
		"dismissed",
		"expired",
		"set-up",
		"gone"
	])
});
/**
* This runner's person's questions to experts on their other computers (protocol 0.17.0), from the
* records those computers' runners sent (`expert-question`): `open`, how many are open per expert,
* and `askedAtInTheLastDay`, when each of the last day's was asked. The runner adds its own and
* checks the directory's `asking` caps against the total. Sent after the directory on each link, and
* whenever those records change.
*/
const ExpertQuestionsAskedOnYourOtherComputersMessageSchema = object({
	type: literal("expert-questions-asked-on-your-other-computers"),
	v: Version,
	open: array(object({
		key: ExpertNameSchema,
		count: number().int().positive()
	})).max(MAX_EXPERT_RECORDS),
	askedAtInTheLastDay: array(datetime({ offset: true })).max(MAX_EXPERT_QUESTION_TIMES_IN_THE_LAST_DAY)
});
const expertInstanceLearnedReceived = {
	type: literal("expert-instance-learned-received"),
	v: Version,
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema,
	id: WhatWasLearnedIdSchema
};
/**
* The answer to `expert-instance-learned`, by its `id` (protocol 0.18.0): `kept`, at `arrivalNumber`
* in the record; `removed`, it was kept and removed on the card since; or `refused`, for its `reason`
* (`not-an-instance-here`: the runner sends it again after its next listing, and on its timer). A
* repeat of the same id gets the same answer. Only `kept` carries an arrival number.
*/
const ExpertInstanceLearnedReceivedMessageSchema = discriminatedUnion("outcome", [
	object({
		...expertInstanceLearnedReceived,
		outcome: literal("kept"),
		arrivalNumber: ArrivalNumber
	}),
	object({
		...expertInstanceLearnedReceived,
		outcome: literal("removed"),
		arrivalNumber: NoArrivalNumber
	}),
	object({
		...expertInstanceLearnedReceived,
		outcome: literal("refused"),
		reason: WhatWasLearnedRefusal,
		arrivalNumber: NoArrivalNumber
	})
]);
/**
* Entries of the record `expertRecordId` after `afterArrivalNumber`, in arrival order (protocol
* 0.18.0): in answer to `expert-learned-wanted-after`, in as many messages as it takes, each at most
* MAX_WHAT_WAS_LEARNED_ENTRIES_PER_MESSAGE entries, each continuing from the one before, `more` on
* all but the last; then pushed on that connection as entries arrive, each continuing from the last
* sent. `chain` is the chain at its last entry, or at `afterArrivalNumber` when it carries none.
* `lastArrivalNumber` is the server's last for the record, at or above every entry's. `startedAgain`,
* on the first message of an answer only, which then starts from 0: the number asked after is beyond
* the server's last, or the chain asked with isn't the server's at that number (a restored server).
*/
const ExpertLearnedSinceMessageSchema = object({
	type: literal("expert-learned-since"),
	v: Version,
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema,
	afterArrivalNumber: ArrivalNumberOrNone,
	entries: array(WhatWasLearnedEntrySchema).max(100),
	chain: ArrivalChain,
	lastArrivalNumber: ArrivalNumberOrNone,
	startedAgain: literal(true).optional(),
	more: literal(true).optional()
}).superRefine((message, context) => {
	let before = message.afterArrivalNumber;
	message.entries.forEach((entry, i) => {
		if (entry.arrivalNumber <= before) context.addIssue({
			code: "custom",
			path: [
				"entries",
				i,
				"arrivalNumber"
			],
			message: `above ${before}: each entry's arrival number is above the one before it, the first above afterArrivalNumber`
		});
		if (entry.arrivalNumber > message.lastArrivalNumber) context.addIssue({
			code: "custom",
			path: [
				"entries",
				i,
				"arrivalNumber"
			],
			message: `at most lastArrivalNumber, ${message.lastArrivalNumber}`
		});
		before = Math.max(before, entry.arrivalNumber);
	});
	if (message.startedAgain && message.afterArrivalNumber !== 0) context.addIssue({
		code: "custom",
		path: ["startedAgain"],
		message: "only on an answer from 0: afterArrivalNumber 0"
	});
});
/**
* The answer to an `expert-learned-wanted-after` the server can't take (protocol 0.18.0), so the
* runner is never left waiting: `record-gone`, and the runner deletes what it has of that record;
* `not-an-instance-here`, and it asks again after its next listing, and on its timer.
*/
const ExpertLearnedWantedAfterRefusedMessageSchema = object({
	type: literal("expert-learned-wanted-after-refused"),
	v: Version,
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema,
	reason: WhatWasLearnedRefusal
});
/**
* How a `task-start` went (isoplan-app#253): `started`, the session its attempt runs in, a driven
* session of the lead's own Isoplan app; or `waiting`, as the lead has `running` sessions running
* already, its person's `cap`: the start goes once one of them settles.
*/
const TaskStartSchema = discriminatedUnion("state", [object({
	state: literal("started"),
	session: DrivenSessionId
}), object({
	state: literal("waiting"),
	running: number().int().nonnegative(),
	cap: number().int().positive().max(20)
})]);
/**
* How a `message-session` went (isoplan-app#362): the message `id`, for `session`, on `attempt`.
* `turn-end`: the attempt is working, so the session is given the message once its turn ends.
* `follow-up`: the attempt had ended, so `attempt` is a new one at the task, in the same session,
* which it reports once; the session is woken with the message.
*/
const SessionMessageSentSchema = object({
	id: RequestId,
	delivery: _enum(["turn-end", "follow-up"]),
	attempt: TaskIdSchema,
	session: string().min(1)
});
/**
* The answer to a `task-create`, `attempt-start`, `task-message`, `task-cancel`, `task-start` or `message-session` under `key` (protocol 0.19.0):
* the task as it stands now, with its attempts, oldest first; for a task-start, how it went (`start`); for a message-session, how it went (`message`).
* `steered` (isoplan-app#364): sent on the lead's own link, under a key of the server's, when the lead's person took a step on its
* task from the floor, so the lead is woken with it: `stopped` the attempt that owned it and its session, leaving it ready;
* `cancelled` it, stopping the session of its open attempt; or `retried` it, with `start` saying the new session started.
*/
const TaskAnswerMessageSchema = object({
	type: literal("task"),
	v: Version,
	key: TaskKey,
	task: TaskFactSchema,
	attempts: array(AttemptFactSchema),
	start: TaskStartSchema.optional(),
	message: SessionMessageSentSchema.optional(),
	steered: _enum([
		"stopped",
		"cancelled",
		"retried"
	]).optional()
});
/**
* Why a task message was refused (protocol 0.19.0), by a stable code. unknown-session: the server
* doesn't hold the sending session for its person yet. unknown-task: no task of this
* session's has that id (or a dep's). not-lead: only the task's lead starts its attempts. settled: the
* task is done, failed or cancelled. attempt-open: another attempt owns the task and hasn't ended.
* deps-not-done: a task it depends on isn't done yet. dep-ended: a task it depends on, or would,
* failed or was cancelled, so it can never be done. not-owner: the attempt isn't the one that owns
* the task, or isn't the sending session's. attempt-ended: the attempt already reported or was cancelled.
* For a task-start (isoplan-app#253): not-allowed: the session's person hasn't allowed it to start
* sessions; no-machine: the lead's Isoplan app isn't connected, or can't start a session for a task;
* start-failed: it couldn't start one, and the attempt was cancelled.
* For a lead-reply (isoplan-app#361): unknown-question: no question of that id was asked of the sending session.
* For a message-session (isoplan-app#362): session-gone: the office no longer holds the session, so it can't take a follow-up;
* at-cap: a follow-up would take the lead past the sessions its person lets it have running at once. Its attempt-open also
* means a session waits to start for the task, and its settled a done task that a task started since depends on.
* For a task-gate (isoplan-app#363): gate-open: a gate of the same attempt, or the lead's for sessions, is open;
* within-cap: the lead's cap allows that many sessions already.
*/
const TaskRefusalSchema = _enum([
	"unknown-session",
	"unknown-task",
	"not-lead",
	"settled",
	"attempt-open",
	"deps-not-done",
	"dep-ended",
	"not-owner",
	"attempt-ended",
	"not-allowed",
	"no-machine",
	"start-failed",
	"unknown-question",
	"session-gone",
	"at-cap",
	"gate-open",
	"within-cap"
]);
/** A `task-create`, `attempt-start`, `task-message`, `task-cancel` or `task-start` under `key` was refused: `instead` says, in one sentence, what to do instead. */
const TaskRefusedMessageSchema = object({
	type: literal("task-refused"),
	v: Version,
	key: TaskKey,
	code: TaskRefusalSchema,
	instead: Detail
});
/**
* Whether a session may start sessions for its tasks (isoplan-app#253, ADR 0013, ADR 0014), sent on
* its own link whenever that changes, to a session that was offered it or may: `allowed`, its person
* allowed it, or always allows their leads; `offer`, while it isn't allowed, that Isoplan offers it
* on the floor, as the lead's todo list has `open` items not done, until its person allows or
* dismisses it; `cap`, how many sessions it may have running at once. A session from before reads
* no such message and drops it.
*/
const LeadRightsMessageSchema = object({
	type: literal("lead-rights"),
	v: Version,
	allowed: boolean(),
	offer: object({ open: number().int().positive() }).nullable(),
	cap: number().int().positive().max(20)
});
/**
* The session works on `attempt` of `task`, for the lead session `lead` (isoplan-app#360), sent on
* its own link once while that attempt owns the task and hasn't ended: it may report, once.
*/
const AttemptRightsMessageSchema = object({
	type: literal("attempt-rights"),
	v: Version,
	task: TaskIdSchema,
	attempt: TaskIdSchema,
	lead: string().min(1)
});
/**
* A report from the session of one of the lead's attempts (isoplan-app#360), sent on the lead's own
* link once the server took it, so a lead that has ended its turn is woken with it: the task as it
* stands after it, the attempt that reported, and the report's `text`, `files` and `pr`. It is sent
* again when the lead next links, and every few minutes, until the lead acks it (`task-report-ack`)
* or its text is deleted, so the same report may come more than once.
*/
const TaskReportMessageSchema = object({
	type: literal("task-report"),
	v: Version,
	task: TaskFactSchema,
	attempt: AttemptFactSchema.extend({ outcome: OutcomeSchema }),
	text: string().min(1).max(MAX_TASK_MESSAGE_LENGTH),
	files: array(string().min(1).max(500)).max(100).optional(),
	pr: url({ protocol: /^https?$/ }).max(500).optional()
});
/**
* A question from `session`, which works on `attempt` of `task`, one of the lead's (isoplan-app#361),
* sent on the lead's own link so a lead that has ended its turn is woken with it. The lead answers it
* by its id with `lead-reply`. It is sent again every few minutes until the lead acks it
* (`lead-question-ack`), and whenever the lead links again until it answers it, acked or not, so a
* lead whose hooks module started again can still reply; the same question may come more than once.
*/
const LeadQuestionMessageSchema = object({
	type: literal("lead-question"),
	v: Version,
	question: RequestId,
	task: TaskIdSchema,
	attempt: TaskIdSchema,
	session: string().min(1),
	text: string().min(1).max(MAX_QUESTION_LENGTH)
});
/**
* A message to this session from its lead, or from the lead's person on the floor (`from`), on
* `attempt` of `task` (isoplan-app#362), sent on the session's own link. With `followUp`, `attempt`
* is a new attempt at the task, started by the message, which the session reports once; without, it
* steers the attempt the session works on, and is given to its agent once its turn ends. It is sent
* again when the session links, and every few minutes, until it acks it (`lead-message-ack`), so the
* same message may come more than once.
*/
const LeadMessageSchema = object({
	type: literal("lead-message"),
	v: Version,
	message: RequestId,
	task: TaskIdSchema,
	attempt: TaskIdSchema,
	lead: string().min(1),
	from: _enum(["lead", "person"]),
	followUp: boolean(),
	text: string().min(1).max(MAX_LEAD_MESSAGE_LENGTH)
});
/**
* Why a session started for a task stopped without reporting (isoplan-app#363): `exited`, its
* Isoplan app said its process ended (it crashed, or was stopped or removed); `lost`, its Isoplan app
* no longer lists it, so it can't be opened again. Silence alone is never taken for either.
*/
const TaskStopSchema = _enum(["exited", "lost"]);
/**
* An escalation from the session of one of the lead's attempts (isoplan-app#363), sent on the lead's
* own link so a lead that has ended its turn is woken with it: the task as it stands after it (it
* waits), the attempt, and its `reason` and `details`. With `stop`, Isoplan raised it itself, as the
* session stopped without reporting, which counts as a failed attempt; the lead may then start another
* attempt at the task, which replaces this one, unless that made MAX_FAILED_ATTEMPTS, when the attempt
* and the task come failed. It is sent again when the lead links, and every few minutes, until the lead
* acks it (`task-escalation-ack`) or the attempt ends, as a failed one with `stop` doesn't, so the same
* escalation may come more than once.
*/
const TaskEscalationMessageSchema = object({
	type: literal("task-escalation"),
	v: Version,
	escalation: RequestId,
	task: TaskFactSchema,
	attempt: AttemptFactSchema,
	reason: string().min(1).max(MAX_TASK_MESSAGE_LENGTH),
	details: string().min(1).max(MAX_TASK_MESSAGE_LENGTH).optional(),
	stop: TaskStopSchema.optional()
});
/**
* A decision gate as it stands (isoplan-app#363): the answer to a `task-gate` under `key`, and, once
* it ended, sent on the asking session's own link until it acks it (`gate-ack`). `open` while it
* waits for a person; `opened` once `by`, the person, picked `choice`, one of its options' labels;
* `dropped` when its words were deleted first, as `note` says. For a lead's gate for sessions, `sessions`
* is how many it asked for, and `cap` its cap once the gate ended.
*/
const GateMessageSchema = object({
	type: literal("gate"),
	v: Version,
	key: TaskKey,
	gate: RequestId,
	state: _enum([
		"open",
		"opened",
		"dropped"
	]),
	task: TaskIdSchema.optional(),
	attempt: TaskIdSchema.optional(),
	sessions: number().int().min(2).max(20).optional(),
	choice: string().min(1).max(100).optional(),
	by: string().min(1).optional(),
	cap: number().int().positive().max(20).optional(),
	note: Detail.optional()
});
/**
* The answer to `employee-drafts` (isoplan-app#341): `kept`, the drafts of the run `run` the server
* keeps for their owner; `refused`, each other one and why: `record-gone`, the office holds no
* record of that id under the key; `not-this-computer`, the employee isn't its owner's on the
* computer it runs on. Each draft once. A repeat gets the same answer.
*/
const EmployeeDraftsReceivedMessageSchema = object({
	type: literal("employee-drafts-received"),
	v: Version,
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema,
	run: RunId,
	kept: array(DraftId).max(50),
	refused: array(object({
		id: DraftId,
		reason: _enum(["record-gone", "not-this-computer"])
	})).max(50)
}).superRefine((message, context) => {
	const kept = message.kept.length;
	checkEachOnce((i) => i < kept ? ["kept", i] : [
		"refused",
		i - kept,
		"id"
	], [...message.kept, ...message.refused.map((refused) => refused.id)], context);
});
const employeeDraftDecided = {
	type: literal("employee-draft-decided"),
	v: Version,
	key: ExpertNameSchema,
	expertRecordId: ExpertRecordIdSchema,
	draft: DraftId,
	by: Account,
	at: Time
};
/**
* The owner of the employee `key` decided its draft `draft` on the floor, at `at` (isoplan-app#341):
* `approved`, as the run left it or, with `edited`, as its owner changed it on the floor first (its
* text, and its subject where it has one, as they then stood): approved after an edit, whose change
* becomes what the employee learned, as a correction does, and which is the draft that what happens
* after approval is given; `rejected`, with the `correction` they typed, `repeat` when they marked
* it as a mistake made before, and `teach`, the draft's `askedExperts` they chose to teach as well
* (each once); or `skipped`. `by` is the account that runner said hello as, which the runner checks
* is its own person, refusing `not-yours` otherwise. Sent at once to every linked runner of the
* computer the employee runs on, and again after each new connection's first directory until
* `employee-draft-decision-applied` came.
*/
const EmployeeDraftDecidedMessageSchema = discriminatedUnion("decision", [
	object({
		...employeeDraftDecided,
		decision: literal("approved"),
		edited: object({
			text: DraftText,
			subject: DraftSubject.optional()
		}).optional()
	}),
	object({
		...employeeDraftDecided,
		decision: literal("rejected"),
		correction: string().trim().min(1).max(MAX_CORRECTION_LENGTH),
		repeat: literal(true).optional(),
		teach: array(ExpertNameSchema).max(20)
	}).superRefine((message, context) => checkEachOnce((i) => ["teach", i], message.teach, context)),
	object({
		...employeeDraftDecided,
		decision: literal("skipped")
	})
]);
const employeeCreationSuggestionEnded = {
	type: literal("employee-creation-suggestion-ended"),
	v: Version,
	id: EmployeeCreationSuggestionId
};
/**
* How the employee creation suggestion `id` ended (isoplan-app#341): `made`, an employee was made
* from it; `dismissed` by its person on the floor, `until` a time, after which the same job may be
* suggested again, or `forever` ("Don't suggest this again"), exactly one of the two; `expired`; or
* `refused`, the server keeps no record of it from this runner. Sent to the runner that sent it when
* it ends, and on each link for every suggestion of that computer that ended in the last 30 days.
*/
const EmployeeCreationSuggestionEndedMessageSchema = discriminatedUnion("why", [object({
	...employeeCreationSuggestionEnded,
	why: literal("dismissed"),
	until: Time.optional(),
	forever: literal(true).optional()
}).superRefine((message, context) => {
	if (message.until === void 0 === (message.forever === void 0)) context.addIssue({
		code: "custom",
		path: ["until"],
		message: "a dismissal lasts until a time, or forever: one of the two"
	});
}), object({
	...employeeCreationSuggestionEnded,
	why: _enum([
		"made",
		"expired",
		"refused"
	])
})]);
/**
* The person `by` opened the employee creation suggestion `id` on the floor (isoplan-app#341): send
* the job written from their sessions, `employee-creation-suggestion-job` under `request`. `by` is
* the account that runner said hello as, which it checks is its own person, sending nothing
* otherwise. Nothing is queued: the server refuses the browser at once when that runner isn't linked.
*/
const EmployeeCreationSuggestionJobWantedMessageSchema = object({
	type: literal("employee-creation-suggestion-job-wanted"),
	v: Version,
	request: RequestId,
	id: EmployeeCreationSuggestionId,
	by: Account
});
/**
* The person `by` pressed Make employee on the floor, choosing this computer (isoplan-app#341): make
* the employee `definition` says, which has a `job`, from the employee creation suggestion
* `employeeCreationSuggestionId` when it came from one. `by` is the account that runner said hello
* as, which it checks is its own person, making nothing otherwise. The runner writes the job file,
* publishes it, grounds it and starts its first run, answering `making-an-employee` under `request`
* at each state. Nothing is queued: the server refuses at once when that runner isn't linked.
*/
const MakeAnEmployeeMessageSchema = object({
	type: literal("make-an-employee"),
	v: Version,
	request: RequestId,
	by: Account,
	employeeCreationSuggestionId: EmployeeCreationSuggestionId.optional(),
	definition: ExpertDefinitionSchema
}).superRefine((message, context) => {
	if (message.definition.job === void 0) context.addIssue({
		code: "custom",
		path: ["definition", "job"],
		message: "the employee's job"
	});
});
/**
* Every builder-made employee of this server that runs on this computer, saved or not (see "Employee
* builder"), each once: on each link and on each change. The runner removes the job file and the
* folder of every builder-made employee of this server that isn't listed, a never-saved one's trial
* run state included, so a computer that was offline at a removal heals itself.
*/
const EmployeesOnThisComputerMessageSchema = object({
	type: literal("employees-on-this-computer"),
	v: Version,
	employees: array(EmployeeIdSchema).max(100)
}).superRefine((message, context) => checkEachOnce((i) => ["employees", i], message.employees, context));
/**
* The saved job of the builder-made employee `employee` (see "Employee builder"), for the computer it
* runs on to write as its job file: the save `save`, whether it is `on`, and the `job`. On each save,
* each change of on or off, and each link; the same save and `on` again is the same message. `key`
* is the same on every one for an employee: the office works it out once from the name the employee
* was made with, and a save that renames the job keeps it. A runner refuses one whose key differs
* from the one it holds for that employee. Answered `employee-job-applied`.
*/
const EmployeeJobMessageSchema = object({
	type: literal("employee-job"),
	v: Version,
	employee: EmployeeIdSchema,
	key: ExpertNameSchema,
	save: EmployeeSaveIdSchema,
	on: boolean(),
	job: FlowchartJobSchema
}).superRefine(fitsInOneMessage);
/**
* Asks the computer of builder-made employee `employee` to run its saved job now, for its owner
* `by` (see "Employee builder"), by the office's `id` for the ask. Answered `employee-run-started`.
*/
const EmployeeRunNowMessageSchema = object({
	type: literal("employee-run-now"),
	v: Version,
	id: uuid(),
	employee: EmployeeIdSchema,
	by: Account
});
/**
* Asks the computer of builder-made employee `employee` for a trial run of `job`, the unsaved changes
* of `by` (see "Employee builder"; CONTEXT.md: Trial run). `id` is the trial run's own id, made by
* the office, and its record's `run`. It needs no job file: it runs in the employee's folder by
* `key`, which the runner makes if need be, and keeps there what its set and remove steps would have
* stored and what waits at its review steps. `stepsInTrialRun` says what each AI and tool step of
* `job` does, and names those steps and no other, so none is left to a default on the computer.
* Each list's first `firstOfEachList` items are gone through. Answered `employee-run-started`.
*/
const EmployeeTrialRunMessageSchema = object({
	type: literal("employee-trial-run"),
	v: Version,
	id: RunId,
	employee: EmployeeIdSchema,
	key: ExpertNameSchema,
	by: Account,
	job: FlowchartJobSchema,
	stepsInTrialRun: record(FlowchartIdSchema, _enum(IN_A_TRIAL_RUN)),
	firstOfEachList: number().int().min(1).max(50)
}).superRefine((message, context) => {
	const aiAndToolSteps = message.job.steps.filter((step) => step.kind === "ai" || step.kind === "tool").map((step) => step.id);
	for (const step of aiAndToolSteps) if (!(step in message.stepsInTrialRun)) context.addIssue({
		code: "custom",
		path: ["stepsInTrialRun", step],
		message: "what this AI or tool step does in the trial run"
	});
	for (const step of Object.keys(message.stepsInTrialRun)) if (!aiAndToolSteps.includes(step)) context.addIssue({
		code: "custom",
		path: ["stepsInTrialRun", step],
		message: "only the job's AI and tool steps"
	});
	fitsInOneMessage(message, context);
});
/** Tells the runner the office has piece `n` of run `run`'s record, so it stops keeping it (see `employee-run-record`). */
const EmployeeRunRecordReceivedMessageSchema = object({
	type: literal("employee-run-record-received"),
	v: Version,
	employee: EmployeeIdSchema,
	run: RunId,
	n: number().int().nonnegative()
});
/**
* The answer to `employee-review-waiting`, by its `id` (see "Employee builder"): received, or
* `refused`: `employee-gone`, the office no longer has the employee; or `not-this-computer`, it runs
* on another computer.
*/
const EmployeeReviewWaitingReceivedMessageSchema = object({
	type: literal("employee-review-waiting-received"),
	v: Version,
	id: uuid(),
	refused: _enum(["employee-gone", "not-this-computer"]).optional()
});
/**
* An owner's answer to what waits at a review step, by its `id` (see "Employee builder"): the way out
* `by` picked (one of the step's own answers, never `no-answer`), what they `changed`, only among its
* `canChange` variables and each checked by the office first with whyAValueDoesNotFit, and their
* `correction` where the answer asks for one. At most MAX_RUN_MESSAGE_LENGTH: the floor refuses a
* change that would pass it, in words. Sent at once, and again after each connection's first
* directory, until `employee-review-answer-applied` names it.
*/
const EmployeeReviewAnsweredMessageSchema = object({
	type: literal("employee-review-answered"),
	v: Version,
	id: uuid(),
	employee: EmployeeIdSchema,
	wayOut: FlowchartIdSchema,
	changed: record(FlowchartIdSchema, FlowchartValueSchema).optional(),
	correction: string().trim().min(1).max(MAX_CORRECTION_LENGTH).optional(),
	by: Account,
	at: Time
}).superRefine((message, context) => {
	if (message.wayOut === WAY_OUT.noAnswer) context.addIssue({
		code: "custom",
		path: ["wayOut"],
		message: "one of the step's own answers, never no-answer"
	});
	fitsInOneMessage(message, context);
});
/**
* The answer to `employee-storage-request`, by its `id` (see "Employee builder"): `found` and the
* `value` kept under a key (an add's new number, found or not), or what a step learned (`learned`,
* found or not) with its `revision` (0 when nothing is kept; every change bumps it, an edit on the
* floor included); or `refused`: `full`, the employee's storage is full (a set or add); `not-a-number`,
* an add found something else kept; `changed-meanwhile`, what the step learned has a revision other
* than `ifRevision`, so the runner reads it again and works the correction in once more;
* `employee-gone`; or `not-this-computer`. A refusal carries nothing else.
*/
const EmployeeStorageAnswerMessageSchema = object({
	type: literal("employee-storage-answer"),
	v: Version,
	id: uuid(),
	found: literal(true).optional(),
	value: FlowchartValueSchema.optional(),
	learned: WhatAStepLearnedSchema.optional(),
	revision: number().int().nonnegative().optional(),
	refused: _enum([
		"full",
		"not-a-number",
		"changed-meanwhile",
		"employee-gone",
		"not-this-computer"
	]).optional()
}).superRefine((answer, context) => {
	if (answer.refused !== void 0) {
		for (const field of [
			"found",
			"value",
			"learned",
			"revision"
		]) if (answer[field] !== void 0) context.addIssue({
			code: "custom",
			path: [field],
			message: "a refusal carries nothing else"
		});
	}
	fitsInOneMessage(answer, context);
});
/**
* Starts an employee builder's session for `employee` on the computer of the person who asked, `by`
* (see "Employee builder"), by the office's `id` for the start. It runs in a folder of Isoplan's own,
* in no repo, and only `by` sees it. `instruction`: what they typed. `employeeCreationSuggestion`: the
* employee creation suggestion whose click started it; how its work ends comes back once as
* `employee-creation-suggestion-build-ended`. A job template's stages reach the agent through
* `start-from-job-template`, so none rides here. Answered `employee-builder-session-started`.
*/
const EmployeeBuilderSessionStartMessageSchema = object({
	type: literal("employee-builder-session-start"),
	v: Version,
	id: DriveId,
	employee: EmployeeIdSchema,
	by: Account,
	instruction: Instruction.optional(),
	employeeCreationSuggestion: EmployeeCreationSuggestionId.optional()
});
/** An office, as the office server names it. */
const Office = object({
	id: string().min(1).max(100),
	name: string().min(1).max(100)
});
/** The latest save of a job: which, who saved it and when. */
const LatestSave = object({
	save: EmployeeSaveIdSchema,
	by: Account,
	at: Time
});
const Problems = array(FlowchartJobProblemSchema).max(500);
/**
* What a tool of an employee builder's agent gives back (see `employee-builder-answer`), by `tool`,
* one for each ask of EmployeeBuilderAskSchema. Everything is what the person who asked may see in the
* builder.
* - `list-employees`: those they may change, in every office of this server, and the offices they
*   may make one in.
* - `make-employee`: the new employee, its `key`, and `rev` of the person's unsaved changes. The
*   office makes it off, with no save, owned by the person, on their computer, with
*   newFlowchartJob(name) as their unsaved changes at `rev` 0.
* - `list-job-templates`: each job template's id, name and what it does.
* - `start-from-job-template`: `rev` of the person's unsaved changes, now the job template's
*   flowchart with every field a stage `fills` cleared; its `stages`; and the check's `problems`,
*   which name each cleared field until its stage settles it.
* - `read-job`: `rev` and the `job` (the person's unsaved changes, else the latest save), whether it
*   is `on`, `basedOn` (the save their unsaved changes started from), the `latest` save, the check's
*   `problems`, and the `defaults` of the computer the employee runs on, when the office has them.
* - `change-job`: the new `rev`, the steps it `changed`, and the check's `problems`.
* - `check-job`: the check's `problems`, with the tools of the computer the employee runs on.
* - `list-tools`: the tools connected on that computer.
* - `save`: the new save.
* - `set-on`: whether it is on now.
* - `start-trial-run` and `run-now`: the run.
* - `read-run-record`: `run`, what admins see (no `why`), and `ownerOnly`, only to its owner: the
*   save it ran, `ended.why`, and piece `n`'s lines (`more`: later pieces exist).
* - `say-stage`: nothing. The office keeps the latest list in memory while the session lasts, and
*   shows it only to the person who started the session.
*/
const EmployeeBuilderAnswerSchema = discriminatedUnion("tool", [
	object({
		tool: literal("list-employees"),
		employees: array(object({
			employee: EmployeeIdSchema,
			key: ExpertNameSchema,
			name: FlowchartJobSettingsSchema.shape.name,
			office: Office,
			on: boolean()
		})).max(100),
		offices: array(Office).max(100)
	}),
	object({
		tool: literal("make-employee"),
		employee: EmployeeIdSchema,
		key: ExpertNameSchema,
		rev: Rev
	}),
	object({
		tool: literal("list-job-templates"),
		templates: array(object({
			template: FlowchartIdSchema,
			name: FlowchartJobSettingsSchema.shape.name,
			whatItDoes: FlowchartJobSettingsSchema.shape.whatItDoes
		})).max(50)
	}),
	object({
		tool: literal("start-from-job-template"),
		rev: Rev,
		stages: array(JobTemplateStageSchema).max(20),
		problems: Problems
	}),
	object({
		tool: literal("read-job"),
		rev: Rev,
		job: FlowchartJobSchema,
		on: boolean(),
		basedOn: EmployeeSaveIdSchema.optional(),
		latest: LatestSave.optional(),
		problems: Problems,
		defaults: ComputerJobDefaultsSchema.optional()
	}),
	object({
		tool: literal("change-job"),
		rev: Rev,
		changed: array(FlowchartIdSchema).max(200),
		problems: Problems
	}),
	object({
		tool: literal("check-job"),
		problems: Problems
	}),
	object({
		tool: literal("list-tools"),
		tools: array(ConnectedToolSchema).max(MAX_CONNECTED_TOOLS)
	}),
	object({
		tool: literal("save"),
		save: EmployeeSaveIdSchema
	}),
	object({
		tool: literal("set-on"),
		on: boolean()
	}),
	object({
		tool: literal("start-trial-run"),
		run: RunId
	}),
	object({
		tool: literal("run-now"),
		run: RunId
	}),
	object({
		tool: literal("read-run-record"),
		run: object({
			run: RunId,
			trial: literal(true).optional(),
			scheduledFor: Time.optional(),
			started: object({
				at: Time,
				by: _enum(["schedule", "person"])
			}).optional(),
			ended: object(runEndedAsAdminsSeeIt).superRefine(limitOnlyWhenStopped).optional()
		}),
		ownerOnly: object({
			save: EmployeeSaveIdSchema.optional(),
			why: Detail.optional(),
			n: number().int().nonnegative(),
			steps: array(RunRecordStepSchema).max(200),
			more: literal(true).optional()
		}).optional()
	}),
	object({ tool: literal("say-stage") })
]);
/**
* Why the office refused an employee builder's ask, in words (`says`):
* - `not-yours`: the person may not do this, as an admin's agent may not start a trial run;
* - `employee-gone`; `cannot`: in words, such as a key that is taken, a job template the office
*   doesn't have, or the applier's refusal of an operation;
* - `stale`, with the current `rev`: the ask's `rev` isn't the latest;
* - `cannot-run`, with the check's `problems` where the office has them: the job can't run;
* - `run-under-way`; `computer-not-linked`: the computer the employee runs on isn't linked;
* - `saved-since`, with the `latest` save: the person's unsaved changes started from an older save
*   and `over` doesn't name the latest, so nothing is overwritten unseen.
*/
const EmployeeBuilderRefusalSchema = object({
	reason: _enum([
		"not-yours",
		"employee-gone",
		"stale",
		"cannot",
		"cannot-run",
		"run-under-way",
		"computer-not-linked",
		"saved-since"
	]),
	says: Detail,
	rev: Rev.optional(),
	problems: Problems.optional(),
	latest: LatestSave.optional()
}).superRefine((refused, context) => {
	if (refused.reason === "stale" !== (refused.rev !== void 0)) context.addIssue({
		code: "custom",
		path: ["rev"],
		message: "the current rev, with stale and only then"
	});
	if (refused.reason === "saved-since" !== (refused.latest !== void 0)) context.addIssue({
		code: "custom",
		path: ["latest"],
		message: "the latest save, with saved-since and only then"
	});
	if (refused.problems !== void 0 && refused.reason !== "cannot-run") context.addIssue({
		code: "custom",
		path: ["problems"],
		message: "only with cannot-run"
	});
});
const OfficeServerMessageSchema = discriminatedUnion("type", [
	RepairMessageSchema,
	WelcomeMessageSchema,
	ConflictMessageSchema,
	ErrorMessageSchema,
	RequestMessageSchema,
	ReleaseMessageSchema,
	HandoffMessageSchema,
	HandedOverMessageSchema,
	HandOverReadyMessageSchema,
	DropMessageSchema,
	AskedMessageSchema,
	AskRightsMessageSchema,
	HandoversMessageSchema,
	SessionSharingMessageSchema,
	DriveMessageSchema,
	DrivePolicyMessageSchema,
	ExpertRightsMessageSchema,
	CreateExpertFromSuggestionMessageSchema,
	DraftOfficeWideExpertCreationSuggestionMessageSchema,
	ExpertCreationSuggestionDismissalsMessageSchema,
	ServerExpertCreationSuggestionEndedMessageSchema,
	ExpertDirectoryMessageSchema,
	ExpertRecordMessageSchema,
	ExpertDefinitionResultMessageSchema,
	ExpertDeletedMessageSchema,
	SetUpExpertInstanceMessageSchema,
	ExpertSetUpOfferEndedMessageSchema,
	ExpertQuestionsAskedOnYourOtherComputersMessageSchema,
	ExpertInstanceLearnedReceivedMessageSchema,
	ExpertLearnedSinceMessageSchema,
	ExpertLearnedWantedAfterRefusedMessageSchema,
	TaskAnswerMessageSchema,
	TaskRefusedMessageSchema,
	LeadRightsMessageSchema,
	AttemptRightsMessageSchema,
	TaskReportMessageSchema,
	LeadQuestionMessageSchema,
	LeadMessageSchema,
	TaskEscalationMessageSchema,
	GateMessageSchema,
	EmployeeDraftsReceivedMessageSchema,
	EmployeeDraftDecidedMessageSchema,
	EmployeeCreationSuggestionEndedMessageSchema,
	EmployeeCreationSuggestionJobWantedMessageSchema,
	MakeAnEmployeeMessageSchema,
	EmployeesOnThisComputerMessageSchema,
	EmployeeJobMessageSchema,
	EmployeeRunNowMessageSchema,
	EmployeeTrialRunMessageSchema,
	EmployeeRunRecordReceivedMessageSchema,
	EmployeeReviewWaitingReceivedMessageSchema,
	EmployeeReviewAnsweredMessageSchema,
	EmployeeStorageAnswerMessageSchema,
	EmployeeBuilderSessionStartMessageSchema,
	object({
		type: literal("employee-builder-answer"),
		v: Version,
		id: uuid(),
		answer: EmployeeBuilderAnswerSchema.optional(),
		refused: EmployeeBuilderRefusalSchema.optional()
	}).superRefine((message, context) => {
		if (message.answer === void 0 === (message.refused === void 0)) context.addIssue({
			code: "custom",
			path: ["answer"],
			message: "answer or refused: one of the two"
		});
		fitsInOneMessage(message, context);
	}),
	MultiplayerStateMessageSchema,
	MultiplayerPointMessageSchema,
	MultiplayerHeardMessageSchema,
	MultiplayerAnswerMessageSchema,
	MultiplayerInvitationsMessageSchema,
	MultiplayerJoinedMessageSchema,
	object({
		type: literal("end-profile-offer"),
		v: Version
	}),
	ConflictCheckPassedOnMessageSchema,
	ConflictCheckedMessageSchema,
	ConflictCompareMessageSchema,
	ConflictOutcomeAnswerMessageSchema,
	ConflictToldMessageSchema
]);
/** Validates a message a data layer received from an office server. */
function parseOfficeServerMessage(value) {
	return parse(OfficeServerMessageSchema, value);
}
function parse(schema, value) {
	if (typeof value === "object" && value !== null && "v" in value && typeof value.v === "number" && value.v !== 1) return {
		ok: false,
		kind: "unsupported-version",
		error: `protocol version ${JSON.stringify(value.v)} is not supported; this side speaks version 1`
	};
	const result = schema.safeParse(value);
	if (result.success) return {
		ok: true,
		message: result.data
	};
	return {
		ok: false,
		kind: "invalid",
		error: prettifyError(result.error)
	};
}
new Set(JOB_BUILT_IN_TOOLS);
new Set(TOOLS_THAT_RUN_COMMANDS_OR_WRITE_FILES);
Object.fromEntries([
	StartStepSchema,
	AiStepSchema,
	ToolStepSchema,
	ReviewStepSchema,
	IfElseStepSchema,
	SwitchStepSchema,
	ForEachStepSchema,
	CounterStepSchema,
	FeedbackStepSchema,
	GetStepSchema,
	SetStepSchema,
	RemoveStepSchema
].map((schema) => [schema.shape.kind.value, Object.keys(schema.shape)]));
Object.keys(ToolStepInputSchema.shape);
//#endregion
//#region ../protocol/src/project-id.ts
/**
* A project's id and name. With a git remote the id is `host/owner/repo` (any deeper path kept, as
* for GitLab subgroups), the same whichever form or letter case the remote is written in, so a
* repository cloned on several machines is one project. A repo with no remote, a remote that is a
* local path, or one that can't be read is `local:<machine>/<root>`, its working tree's root path.
* Never throws, so a remote's credentials never reach an error message.
*/
function projectId(remoteUrl, local) {
	const remote = remoteUrl === null || isLocalPath(remoteUrl.trim()) ? null : splitRemote(remoteUrl.trim());
	const segments = remote?.path.replace(/\/+$/, "").replace(/\.git$/, "").split("/").filter(Boolean);
	if (!remote || !segments || segments.length === 0) {
		const root = local.root.replace(/\\/g, "/").replace(/\/+$/, "");
		return {
			id: `local:${local.machine}/${root}`,
			name: root.split("/").pop() || root
		};
	}
	return {
		id: [remote.host, ...segments].join("/").toLowerCase(),
		name: segments[segments.length - 1]
	};
}
function isLocalPath(remote) {
	return remote === "" || /^(?:[/.~\\]|[A-Za-z]:[\\/]|file:)/.test(remote);
}
function splitRemote(remote) {
	if (remote.includes("://")) {
		if (!URL.canParse(remote)) return null;
		const url = new URL(remote);
		return url.hostname ? {
			host: url.hostname,
			path: url.pathname
		} : null;
	}
	const scp = /^(?:[^@/]+@)?([^:/]+):(.+)$/.exec(remote);
	return scp ? {
		host: scp[1],
		path: scp[2]
	} : null;
}
new Set(JOB_BUILT_IN_TOOLS);
//#endregion
//#region src/data-layer/ssh-host-alias.ts
const LOOKUP_MS = 3e3;
const OVER_443 = {
	"ssh.github.com": "github.com",
	"altssh.gitlab.com": "gitlab.com",
	"altssh.bitbucket.org": "bitbucket.org"
};
const HOST = /^[a-z0-9][a-z0-9._-]*$/i;
const sshConfigOf = (host) => new Promise((resolve) => {
	execFile("ssh", [
		"-G",
		"--",
		host
	], {
		encoding: "utf8",
		timeout: LOOKUP_MS,
		windowsHide: true
	}, (err, stdout) => resolve(err ? null : stdout));
});
function createRealSshHost(configOf = sshConfigOf) {
	const hosts = /* @__PURE__ */ new Map();
	const hostOf = (host) => {
		let real = hosts.get(host);
		if (!real) {
			real = configOf(host).then((config) => {
				const named = config && /^hostname\s+(\S+)\s*$/im.exec(config)?.[1]?.toLowerCase();
				return named && HOST.test(named) ? OVER_443[named] ?? named : host;
			});
			hosts.set(host, real);
		}
		return real;
	};
	return async (remote) => {
		if (/^(?:ssh|git\+ssh|ssh\+git):\/\//i.test(remote)) {
			if (!URL.canParse(remote)) return remote;
			const url = new URL(remote);
			if (!HOST.test(url.hostname)) return remote;
			url.hostname = await hostOf(url.hostname.toLowerCase());
			return url.toString();
		}
		if (remote.includes("://") || /^(?:[/.~\\]|[A-Za-z]:[\\/]|file:)/.test(remote)) return remote;
		const scp = /^((?:[^@/]+@)?)([^:/]+):(.+)$/.exec(remote);
		if (!scp || !HOST.test(scp[2])) return remote;
		return `${scp[1]}${await hostOf(scp[2].toLowerCase())}:${scp[3]}`;
	};
}
/** This process's own, which looks each host up once. */
const realSshHost = createRealSshHost();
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
//#region src/data-layer/identity.ts
/** `claudeJson` is the path of .claude.json (`claudePaths`); git runs in `cwd`. */
async function accountOf(io, claudeJson, cwd) {
	const config = asObject(parseJson(await io.readText(claudeJson)));
	const oauth = asObject(config.oauthAccount);
	const gitName = async () => {
		const r = io.run ? await Promise.resolve(io.run([
			"git",
			"config",
			"user.name"
		], { cwd })).catch(() => null) : null;
		return r && r.code === 0 && r.stdout.trim() ? r.stdout.trim() : null;
	};
	if (nonEmpty(oauth.accountUuid)) return {
		id: `claude:${oauth.accountUuid}`,
		name: nonEmpty(oauth.displayName) ? oauth.displayName : await gitName() ?? ""
	};
	const name = await gitName();
	if (nonEmpty(config.userID)) return {
		id: `claude-install:${config.userID}`,
		name: name ?? ""
	};
	return {
		id: `git:${name ?? "unknown"}`,
		name: name ?? ""
	};
}
/**
* The project the session's folder belongs to: its git remote's, or for a repo with no usable
* remote, the main checkout's folder on this machine (so every worktree of one repo is one
* project). A folder git can't place is its own local project. On a file system that ignores case
* (Windows, macOS) a local project's id is lower-cased, so one folder reached in two spellings is
* one project, in the hello and in every edit alike. With `names`, a remote naming a GitHub repo by
* an old name gives the repo's current id (remote-names.ts), so an old clone is the same project.
* With `strict`, a git that can't say (it fails, or exits other than 0 or 2, git's "no such remote")
* throws instead of reading as no remote, for callers that must not mistake a hiccup for a local repo.
* An SSH remote's host is read through ssh's configuration (`sshHost`, ssh-host-alias.ts), so a
* clone through a `Host` alias is the same project as one through the host it stands for.
*/
async function projectOf(run, where, cwd, machine, { caseless = process.platform === "win32" || process.platform === "darwin", names = null, strict = false, sshHost = realSshHost } = {}) {
	if (run && where) {
		const ran = Promise.resolve(run([
			"git",
			"remote",
			"get-url",
			"origin"
		], { cwd: where.toplevel }));
		const r = strict ? await ran : await ran.catch(() => null);
		if (strict && r.code !== 0 && r.code !== 2) throw new Error(`git couldn't read the remote of ${where.toplevel} (exit ${r.code})`);
		const remote = r && r.code === 0 && r.stdout.trim() ? await remoteProject(r.stdout.trim(), {
			names,
			sshHost
		}) : null;
		if (remote) return remote;
	}
	const project = projectId(null, {
		machine,
		root: !where ? normalize(cwd) : /\/\.git$/.test(where.commonDir) ? dirname(where.commonDir) : where.toplevel
	});
	return caseless ? {
		...project,
		id: project.id.toLowerCase()
	} : project;
}
/**
* The project a git remote URL names, read as a checkout's remote is: its SSH host through ssh's
* configuration, and with `names` a GitHub repo's current name. Null when it names no repo (a local
* path, or nothing a remote can be). The settings menu reads a typed repo through it too.
*/
async function remoteProject(remote, { names = null, sshHost = realSshHost } = {}) {
	const project = projectId(await sshHost(remote), {
		machine: "",
		root: ""
	});
	if (project.id.startsWith("local:")) return null;
	return names ? names.current(project) : project;
}
function parseJson(text) {
	try {
		return text === null ? null : JSON.parse(text);
	} catch {
		return null;
	}
}
function asObject(value) {
	return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
const nonEmpty = (v) => typeof v === "string" && v.trim() !== "";
//#endregion
//#region src/data-layer/io.ts
function nodeIo({ run = runCommand } = {}) {
	return {
		run,
		async listDir(dir) {
			try {
				return (await fs.readdir(dir, { withFileTypes: true })).map((e) => ({
					name: e.name,
					isDir: e.isDirectory()
				}));
			} catch {
				return [];
			}
		},
		async stat(p) {
			try {
				const s = await fs.stat(p);
				return {
					isDir: s.isDirectory(),
					mtimeMs: s.mtimeMs,
					size: s.size
				};
			} catch {
				return null;
			}
		},
		realpath: (p) => fs.realpath(p),
		isDirSync: (p) => {
			try {
				return statSync(p).isDirectory();
			} catch {
				return false;
			}
		},
		async read(p, start, end) {
			if (start === void 0 || end === void 0) return fs.readFile(p, "utf8");
			const fh = await fs.open(p, "r");
			try {
				const buf = Buffer.alloc(Math.max(0, end - start));
				const { bytesRead } = await fh.read(buf, 0, buf.length, start);
				return buf.subarray(0, bytesRead).toString("utf8");
			} finally {
				await fh.close();
			}
		}
	};
}
function runCommand([cmd, ...args], { cwd }) {
	return new Promise((resolve) => {
		execFile(cmd, args, {
			cwd,
			encoding: "utf8",
			timeout: 1e4,
			windowsHide: true
		}, (err, stdout) => {
			resolve({
				code: err ? typeof err.code === "number" ? err.code : 1 : 0,
				stdout: stdout || ""
			});
		});
	});
}
//#endregion
//#region src/data-layer/list-read-again.ts
const listReadAgain = (source) => source === "claude-code" ? "A Claude Code session with the Isoplan plugin reads it again within a few minutes" : "Isoplan reads it again within a few minutes";
//#endregion
//#region src/data-layer/home.ts
/** The projects `folder` may report as, and whether it is a workspace. */
async function candidatesOf(folder, io) {
	const where = await io.resolve(folder);
	if (where) return {
		projects: [await io.projectOf(where, folder)],
		workspace: false
	};
	const tooWide = pathKey(folder) === pathKey(io.home) || relativeTo(folder, io.home) !== null;
	const st = await io.stat(folder);
	const repos = [];
	if (!tooWide && st?.isDir) {
		for (const e of await io.listDir(folder)) if (e.isDir && await io.stat(join(folder, `${e.name}/.git`))) repos.push(join(folder, e.name));
	}
	if (!repos.length || repos.length > io.workspaceRepos) return {
		projects: [await io.projectOf(null, folder)],
		workspace: false
	};
	const projects = [];
	for (const dir of repos.sort()) {
		const at = await io.resolve(dir);
		if (at) projects.push(await io.projectOf(at, dir));
	}
	return {
		projects,
		workspace: true
	};
}
/** Whether the repo whose top is `dir` is on `repos`, for a handoff's prepare (handoff/git.ts). */
const takesFrom = (io, repos) => async (dir) => {
	const where = repos && await io.resolve(dir);
	return !!where && repos.has((await io.projectOf(where, dir)).id.toLowerCase());
};
/**
* A HomeIo on this machine, for the runner and the commands, naming GitHub repos as `names` does.
* `strict` makes a git that can't read a remote reject rather than give a local project (identity.ts).
* Where a folder sits in git is looked up again once older than `gitMaxAgeMs`, so the runner, which
* keeps its HomeIo while it runs, sees a folder cloned into or `git init`-ed since (#87); a
* command's lives only as long as the command, and keeps its answers.
*/
function machineHomeIo(workspaceRepos, names = null, machine = os.hostname(), strict = false, gitMaxAgeMs = Infinity) {
	const io = nodeIo();
	const git = createGit(io);
	return {
		resolve: (dir) => git.resolve(dir, {
			now: Date.now(),
			maxAgeMs: gitMaxAgeMs
		}),
		projectOf: (where, dir) => projectOf(io.run, where, dir, machine, {
			names,
			strict
		}),
		stat: (p) => Promise.resolve(io.stat(p)),
		listDir: (d) => io.listDir(d),
		home: os.homedir(),
		workspaceRepos
	};
}
/**
* What a command (hand-over, ask the room) may say hello as: the session's home, by this machine's
* copy of the office's list, which the session's data layer keeps fresh; or, when there is none, or
* no fresh copy (`stale`), why nothing is sent, `unlisted` when it is that the office's list hasn't the repo.
* `source` is the coding agent the command runs in, Claude Code unless it says.
*/
async function commandHome(folder, io, list) {
	const repos = await cachedRepos(list.file, list.server, list.maxAgeMs, list.now);
	if (!repos) return {
		refused: `Can't tell which repos ${list.server} takes (this machine's copy of its list is missing or older than ${Math.round(list.maxAgeMs / 6e4)} minutes), so nothing is sent. ${listReadAgain(list.source ?? "claude-code")}.`,
		stale: true
	};
	const { projects, workspace } = await candidatesOf(folder, io);
	const home = projects.find((p) => repos.has(p.id.toLowerCase()));
	if (home) return { home };
	return {
		refused: `${workspace ? "No repo in this folder is" : "This repo isn't"} one the office at ${list.server} takes, so nothing of it is sent there. An admin adds it under Repos on the office's Isoplan page.`,
		unlisted: true
	};
}
//#endregion
//#region src/data-layer/remote-names.ts
/** Where the answers are kept. */
const remoteNamesPath = (claudeDir) => path.join(claudeDir, "isoplan", "remote-names.json");
const ANSWER_MS$1 = 864e5;
const RETRY_MS = 3e5;
/**
* The repos' current names. With `ask`, for a long-lived process, GitHub is asked as above; without
* it the cache is only read.
*/
function remoteNames({ file, ask = null, now = Date.now }) {
	let entries = null;
	const asking = /* @__PURE__ */ new Map();
	const load = () => entries ??= readEntries(file);
	const stale = (e) => now() - e.at >= (e.failures ? Math.min(ANSWER_MS$1, RETRY_MS * 2 ** (e.failures - 1)) : ANSWER_MS$1);
	const refresh = (id, owner, repo) => {
		const running = asking.get(id);
		if (running) return running;
		const done = (async () => {
			const onDisk = (await readEntries(file))[id];
			const known = await load();
			if (onDisk && !stale(onDisk)) return known[id] = onDisk;
			const before = onDisk ?? known[id];
			const name = await ask(owner, repo).catch(() => null);
			const entry = name ? {
				at: now(),
				name
			} : {
				at: now(),
				...before?.name && { name: before.name },
				failures: (before?.failures ?? 0) + 1
			};
			known[id] = entry;
			await writeEntry(file, id, entry).catch(() => {});
			return entry;
		})().finally(() => asking.delete(id));
		asking.set(id, done);
		return done;
	};
	const current = async (project) => {
		const m = /^github\.com\/([^/]+)\/([^/]+)$/.exec(project.id);
		if (!m) return project;
		let entry = (await load())[project.id];
		if (ask && !entry) entry = await refresh(project.id, m[1], m[2]);
		else if (ask && stale(entry)) refresh(project.id, m[1], m[2]).catch(() => {});
		const name = entry?.name;
		if (!name || name.toLowerCase() === `${m[1]}/${m[2]}`) return project;
		return {
			id: `github.com/${name}`.toLowerCase(),
			name: name.split("/")[1]
		};
	};
	const projectOfUrl = (remote) => projectId(remote, {
		machine: "",
		root: ""
	});
	return {
		current,
		idOf: async (remote) => (await current(projectOfUrl(remote))).id,
		async urlOf(remote) {
			const was = projectOfUrl(remote);
			const now = await current(was);
			return now.id === was.id ? remote : renamedUrl(remote, now.id.slice(11));
		}
	};
}
function renamedUrl(remote, name) {
	const git = (p) => /\.git\/?$/.test(p) ? ".git" : "";
	if (remote.includes("://")) {
		const url = new URL(remote);
		url.pathname = `/${name}${git(url.pathname)}`;
		return url.toString();
	}
	return remote.replace(/:([^:]*)$/, (_, p) => `:${name}${git(p)}`);
}
async function readEntries(file) {
	const parsed = await fs.readFile(file, "utf8").then((text) => JSON.parse(text), () => null);
	const out = {};
	if (!parsed || typeof parsed !== "object") return out;
	for (const [id, e] of Object.entries(parsed)) {
		if (!e || typeof e.at !== "number") continue;
		out[id] = {
			at: e.at,
			...typeof e.name === "string" && { name: e.name },
			...typeof e.failures === "number" && e.failures > 0 && { failures: e.failures }
		};
	}
	return out;
}
async function writeEntry(file, id, entry) {
	const all = {
		...await readEntries(file),
		[id]: entry
	};
	await fs.mkdir(path.dirname(file), { recursive: true });
	const temp = `${file}.${process.pid}.tmp`;
	await fs.writeFile(temp, JSON.stringify(all, null, 2) + "\n");
	await fs.rename(temp, file).catch(async (err) => {
		await fs.rm(temp, { force: true }).catch(() => {});
		throw err;
	});
}
/** The resolver a one-shot command uses: it only reads the cache. */
const cachedRemoteNames = (claudeDir) => remoteNames({ file: remoteNamesPath(claudeDir) });
//#endregion
//#region src/handoff/connection.ts
async function openSideLink(url, hello, timeoutMs) {
	const ws = new WebSocket(url);
	const inbox = [];
	let wake = () => {};
	let closed = false;
	ws.onmessage = (event) => {
		let value;
		try {
			value = JSON.parse(String(event.data));
		} catch {
			return;
		}
		const parsed = parseOfficeServerMessage(value);
		if (parsed.ok) inbox.push(parsed.message);
		wake();
	};
	ws.onclose = () => {
		closed = true;
		wake();
	};
	await new Promise((resolve, reject) => {
		const timer = setTimeout(() => (ws.close(), reject(/* @__PURE__ */ new Error(`couldn't reach the office server at ${url}`))), timeoutMs);
		ws.onopen = () => (clearTimeout(timer), resolve());
		ws.onerror = () => (clearTimeout(timer), reject(/* @__PURE__ */ new Error(`couldn't reach the office server at ${url}`)));
	});
	ws.onerror = () => {};
	ws.send(JSON.stringify(hello));
	return {
		send: (message) => ws.send(JSON.stringify(message)),
		async next(wanted, ms) {
			const end = Date.now() + ms;
			for (;;) {
				const i = inbox.findIndex((m) => m.type === "error" || wanted(m));
				if (i >= 0) return inbox.splice(i, 1)[0];
				if (closed) throw new Error("the office server closed the link");
				const left = end - Date.now();
				if (left <= 0) throw new Error("the office server didn't answer in time");
				await new Promise((resolve) => {
					const timer = setTimeout(resolve, left);
					wake = () => (clearTimeout(timer), resolve());
				});
			}
		},
		async close() {
			if (closed) return;
			let timer;
			const gone = new Promise((resolve) => ws.onclose = () => resolve());
			ws.close();
			await Promise.race([gone, new Promise((r) => timer = setTimeout(r, 2e3))]);
			clearTimeout(timer);
		}
	};
}
/** What a command is told when this machine has to be paired (again) before the office takes it (#23). */
const NEEDS_PAIRING = "This machine needs pairing with the office before it takes this: Isoplan shows a \"Pair this machine\" link in the status line of Claude Code on this computer. Click it, approve it in the browser, then run this again.";
/**
* What a command is told when the office server refuses its hello for this machine's pairing.
* `needsPairing` says where the link to pair it is in the coding agent the command runs in (agent-words.ts).
*/
const pairingRefused = (needsPairing) => ({
	"not-paired": needsPairing,
	"pairing-ended": `This machine's pairing with the office has ended (it was revoked, or it lapsed). ${needsPairing}`,
	"forged-hello": "The office server says another paired machine reports this session, so it won't take this from here."
});
pairingRefused(NEEDS_PAIRING);
/** The office server refused the command's hello for this machine's pairing; the message says what to do. */
var PairingRefused = class extends Error {};
/**
* Opens a side link as this machine's pairing and sends `first`, returning the link and the first
* answer `wanted` accepts (or the server's error). A hello refused as token-expired is tried once
* more with a renewed token: the server reads nothing after a hello it refuses, so `first` hadn't
* been acted on. A refusal for the pairing itself throws PairingRefused, saying what to do, with
* `needsPairing` for where the link to pair is.
*/
async function openPairedLink(url, hello, pairing, first, wanted, timeoutMs, needsPairing = NEEDS_PAIRING) {
	for (let renewed = false;; renewed = true) {
		const token = await pairing.token(renewed);
		const link = await openSideLink(url, token ? {
			...hello,
			token
		} : hello, timeoutMs);
		let answer;
		try {
			link.send(first);
			answer = await link.next(wanted, timeoutMs);
		} catch (err) {
			await link.close();
			throw err;
		}
		const code = answer.type === "error" ? answer.code : null;
		if (code !== "token-expired" && code !== "not-paired" && code !== "pairing-ended" && code !== "forged-hello") return {
			link,
			answer
		};
		await link.close();
		if (code === "token-expired" && token && !renewed) continue;
		throw new PairingRefused(code !== "token-expired" ? pairingRefused(needsPairing)[code] : token ? `The office server refused this machine's token, even renewed. ${needsPairing}` : `The office server says this machine's token has run out, though none was sent: this machine holds no pairing for it. ${needsPairing}`);
	}
}
//#endregion
//#region src/data-layer/config.ts
async function loadConfig(io, defaultsPath, userPath) {
	const config = await loadSettings(io, defaultsPath, userPath);
	const asked = (await readJson(io, userPath, true)).server;
	if (typeof asked === "string" && URL.canParse(asked) && new URL(asked).protocol === "ws:" && !LOOPBACK.has(new URL(asked).hostname)) {
		if (config.allowPlainWs) config.server = asked;
		else config.plainRefused = asked;
	}
	return config;
}
/**
* The offices to report to: each entry of `servers` with a ws:// or wss:// address (ws:// goes only
* to this machine unless allowPlainWs; to another it is kept, to say why it isn't used), once per
* address; with none, `server` alone, and with no `server` either, none. An entry without a label is
* labelled by its host, and a label already taken gets -2, -3 and so on, so each names one office.
*/
function officesOf(config) {
	const offices = [];
	const add = (server, label, refused) => {
		let unique = label;
		for (let n = 2; offices.some((o) => o.label.toLowerCase() === unique.toLowerCase()); n++) unique = `${label}-${n}`;
		offices.push({
			label: unique,
			server,
			...refused && { plainRefused: true },
			...server === config.server && { legacy: true }
		});
	};
	for (const entry of config.servers) {
		const { label, server } = entry ?? {};
		if (typeof server !== "string" || !URL.canParse(server) || !["ws:", "wss:"].includes(new URL(server).protocol) || offices.some((o) => o.server === server)) continue;
		add(server, typeof label === "string" && label.trim() || new URL(server).host, !config.allowPlainWs && !isWebSocketUrl(server));
	}
	const single = config.plainRefused ?? config.server;
	if (!offices.length && URL.canParse(single)) add(single, new URL(single).host, !!config.plainRefused);
	return offices;
}
/** The office `--office` names: by its label (in any case), its address, or its address's host. */
function officeNamed(offices, name) {
	const n = name.trim();
	return offices.find((o) => o.label.toLowerCase() === n.toLowerCase()) ?? offices.find((o) => o.server === n || new URL(o.server).host === n.toLowerCase());
}
/**
* The same per-key override for any settings file of the mod's, such as the runner's runner.json. A
* block of settings (an object, such as runner.json's `expertCreationSuggestions`) is overridden per key inside it.
*/
async function loadSettings(io, defaultsPath, userPath) {
	return overridden(await readJson(io, defaultsPath), await readJson(io, userPath, true));
}
const isBlock = (v) => !!v && typeof v === "object" && !Array.isArray(v);
function overridden(defaults, user) {
	const config = {};
	for (const [key, fallback] of Object.entries(defaults)) if (isBlock(fallback)) config[key] = overridden(fallback, isBlock(user[key]) ? user[key] : {});
	else config[key] = fits(key, user[key], fallback) ? atMostLongestWait(key, user[key]) : fallback;
	return config;
}
const BYTE_KEYS = /* @__PURE__ */ new Set(["tailBytes"]);
const FLOORS = /* @__PURE__ */ new Map([
	["streamSeconds", .25],
	["processRefreshSeconds", 1],
	["trayRefreshSeconds", 1],
	["namingMaxWords", 3]
]);
const ZERO_OFF = /* @__PURE__ */ new Set(["lightsOffHours", "updateCheckHours"]);
function fits(key, value, fallback) {
	if (key === "server") return typeof value === "string" && isWebSocketUrl(value);
	if (typeof fallback === "number") {
		if (BYTE_KEYS.has(key)) return Number.isSafeInteger(value) && value > 0;
		if (ZERO_OFF.has(key) && value === 0) return true;
		return typeof value === "number" && Number.isFinite(value) && value > 0 && value >= (FLOORS.get(key) ?? 0);
	}
	if (Array.isArray(fallback)) return Array.isArray(value);
	return value != null && typeof value === typeof fallback;
}
const LONGEST_WAIT_MS = (2 ** 31 - 1) / 2;
const UNIT_MS = {
	Seconds: 1e3,
	Minutes: 6e4
};
function atMostLongestWait(key, value) {
	const unit = /(Seconds|Minutes)$/.exec(key)?.[1];
	return unit && typeof value === "number" ? Math.min(value, Math.floor(LONGEST_WAIT_MS / UNIT_MS[unit])) : value;
}
const LOOPBACK = /* @__PURE__ */ new Set([
	"127.0.0.1",
	"[::1]",
	"localhost"
]);
function isWebSocketUrl(value) {
	if (!URL.canParse(value)) return false;
	const url = new URL(value);
	return url.protocol === "wss:" || url.protocol === "ws:" && LOOPBACK.has(url.hostname);
}
async function readJson(io, p, optional = false) {
	if (optional && !await io.stat(p)) return {};
	try {
		const text = await io.read(p);
		const value = JSON.parse(text.charCodeAt(0) === 65279 ? text.slice(1) : text);
		return value && typeof value === "object" && !Array.isArray(value) ? value : {};
	} catch (err) {
		if (optional) return {};
		throw err;
	}
}
//#endregion
//#region src/runner/scan.ts
/** What `scan` names as the match when the patterns couldn't be read. */
const UNREADABLE = "unreadable patterns: everything is held";
/** The patterns in `file`: [] when the owner's is missing, and null, logged, when it can't be used. */
async function readPatterns(file, optional, log) {
	const unusable = (why) => {
		if (!optional) throw new Error(`${file}: ${why}`);
		log(`${file} can't be used, so every answer, brief and report is held: ${why}`);
		return null;
	};
	let value;
	try {
		value = JSON.parse(await fs.readFile(file, "utf8"));
	} catch (err) {
		if (optional && err.code === "ENOENT") return [];
		if (!optional) throw err;
		return unusable(err.message);
	}
	const list = value?.patterns;
	if (!Array.isArray(list)) return unusable("it has no \"patterns\" list");
	const out = [];
	for (const p of list) {
		const name = typeof p?.name === "string" && p.name ? p.name : String(p?.regex);
		try {
			if (typeof p?.regex !== "string" || !p.regex) throw new Error("no regex");
			const flags = typeof p.flags === "string" ? p.flags : "";
			if (!/^[imsu]*$/.test(flags)) throw new Error(`flags "${flags}" aren't any of i, m, s and u`);
			out.push({
				name,
				regex: new RegExp(p.regex, flags)
			});
		} catch (err) {
			return unusable(`the secret pattern "${name}" doesn't compile: ${err.message}`);
		}
	}
	return out;
}
/** The mod's patterns and the owner's, or null when the owner's can't be used. */
async function loadPatterns(modFile, ownerFile, log) {
	const mod = await readPatterns(modFile, false, log);
	const owner = await readPatterns(ownerFile, true, log);
	return owner && [...mod, ...owner];
}
/** The name of the first pattern `text` matches, or null when it matches none; UNREADABLE when `patterns` is null. */
function scan(text, patterns) {
	if (!patterns) return UNREADABLE;
	return patterns.find((p) => p.regex.test(text))?.name ?? null;
}
//#endregion
//#region src/handoff/handover-call.ts
const io = nodeIo();
const isoplanDir = (call) => path.join(call.claudeDir, "isoplan");
/** runner.json, the defaults with this computer's own over them. */
const settingsOf = (call) => loadSettings(io, path.join(call.modDir, "runner.json"), path.join(isoplanDir(call), "runner.json"));
/** config.json, the same way. */
const configOf = (call) => loadConfig(io, path.join(call.modDir, "config.json"), path.join(isoplanDir(call), "config.json"));
/** The secret patterns nothing that matches leaves this computer past (runner/scan.ts). */
const patternsOf = (call) => loadPatterns(path.join(call.modDir, "secret-patterns.json"), path.join(isoplanDir(call), "secret-patterns.json"), () => {});
//#endregion
//#region src/handoff/session-hello.ts
const sessionHello = ({ source, session, account, project, token }) => ({
	type: "hello",
	v: 1,
	source,
	account,
	machine: { name: os.hostname() },
	session: sessionId(source, session),
	project,
	...token ? { token } : {}
});
//#endregion
//#region src/handoff/stop.ts
/** A command stopped for a reason it says in full. Anything else thrown is a failure it didn't expect. */
var Stop = class extends Error {};
const stop = (text) => {
	throw new Stop(text);
};
/** What is said of an error a command threw: a stop's own words, or that the handoff failed and why. */
const stoppedText = (err) => err instanceof Stop ? err.message : `The handoff failed: ${err?.message ?? String(err)}`;
//#endregion
//#region src/handoff/office-exchange.ts
/** How long an office has to answer. */
const ANSWER_MS = 2e4;
const TOKEN_LEFT_MS = 3e5;
/**
* This machine's pairing with `server` (#23), as a command uses it: only read. The
* kept token goes in the hello while it is current; otherwise the credential is swapped for one for
* this command alone (POST <server>/token), which isn't written back. Nothing here takes the
* pairing's locks, writes pairing.json or starts a pairing: the session's data layer does those,
* with its link in the status line. When a token can't be had, the command says the machine needs
* pairing.
*/
async function pairingWith(call, server) {
	const config = await configOf(call);
	const file = pairingPath(call.claudeDir);
	const account = await call.machineAccount();
	return { async token(renew) {
		const entry = pairingEntry(await readPairing(file), server, account.id);
		if (!entry?.credential) return void 0;
		if (!config.allowPlainWs && isPlainRemote(server)) throw new PairingRefused(`${server} is plain ws:// to another machine, so this machine's pairing isn't sent over it: use wss://, or set "allowPlainWs": true in config.json.`);
		if (!renew && entry.token && (entry.tokenExpires ?? 0) - TOKEN_LEFT_MS > Date.now()) return entry.token;
		const answer = await postJson(httpUrl(server, "/token"), { credential: entry.credential }).catch(() => null);
		if (answer?.status === 200 && typeof answer.body.token === "string") return answer.body.token;
		throw new PairingRefused(call.words.handoverNotPaired);
	} };
}
/**
* The link to `server` and its first answer, as this session, reporting as `project`. A refusal for
* the pairing stops the command, with `before` in front of what to do. Nothing of a repo the office
* doesn't take is sent, its id included (#91), so `project` is one it takes.
*/
async function exchange(call, server, first, wanted, before, project) {
	const pairing = await pairingWith(call, server);
	const session = call.session ?? stop("This runs inside a Claude Code session, which sets CLAUDE_CODE_SESSION_ID; it isn't set here.");
	try {
		return await openPairedLink(server, sessionHello({
			source: call.source,
			session,
			account: await call.account(),
			project
		}), pairing, first, wanted, ANSWER_MS, call.words.handoverNotPaired);
	} catch (err) {
		if (err instanceof PairingRefused) stop(`${before}${err.message}`);
		throw err;
	}
}
/** The office's own words for refusing. */
const said = (m) => `The office server says: ${m.message}`;
/** An answer to a plain request, its status with the JSON it held; null when the office couldn't be reached. */
async function postAs(server, at, token, body) {
	const answer = await fetch(httpUrl(server, at), {
		method: "POST",
		headers: {
			"content-type": "application/json",
			...token ? { authorization: `Bearer ${token}` } : {}
		},
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(ANSWER_MS)
	}).catch(() => null);
	return answer && {
		status: answer.status,
		body: await answer.json().catch(() => ({}))
	};
}
/** What a request that wasn't answered as expected is told: the office's own words, or its status. */
const refusedText = (answer) => `The office server says: ${typeof answer.body.error === "string" ? answer.body.error : `it answered ${answer.status}`}`;
//#endregion
//#region src/agent-words.ts
const CLAUDE_CODE_WORDS = {
	name: "Claude Code",
	connectButton: "Connect Claude Code",
	connectGuideUrl: "https://docs.isoplan.app/guides/connect-claude-code",
	approveHooks: null,
	connectCommand: "/isoplan:connect",
	handoverCommand: "/isoplan:handover",
	settingsCommand: "/isoplan:settings",
	peopleCommand: "/isoplan:people",
	reposCommand: "/isoplan:repos",
	menuCommand: "/isoplan:menu",
	multiplayerCommand: "/isoplan:multiplayer",
	takeCommand: (code) => `/isoplan:take ${code}`,
	menuPlace: "in the Isoplan band above the prompt",
	settingsByThePersonAlone: "Office settings change only from the Isoplan band, by the person's own keys: open it with /isoplan:settings.",
	addRepoHint: "An admin can add it to the office from here: run approve-repo (with the same --office, if one was given). For anyone else, the office says which admins to ask.",
	reload: "type /reload-plugins",
	runner: "Isoplan's runner",
	runnerLog: "runner.log",
	installRunner: "run the plugin's install script",
	askNotPaired: "This machine isn't paired with the office yet, so the earlier session can't be asked from here. Isoplan shows a link to pair it in Claude Code's status line; once the person clicks it and approves it in the browser, ask again.",
	askPairingEnded: "This machine's pairing with the office has ended (it was revoked, or the machine was away too long), so the earlier session can't be asked from here. Isoplan shows a link to pair it again in Claude Code's status line.",
	handoverNotPaired: "This machine needs pairing with the office before it takes this: Isoplan shows a \"Pair this machine\" link in the status line of Claude Code on this computer. Click it, approve it in the browser, then run this again.",
	receiversTakeCommand: (code) => `/isoplan:take ${code}`,
	receiverIsOffered: "a new Claude Code session there also offers it above the prompt",
	receiverWillSee: (repo) => `They will see it above the prompt of a new Claude Code session in ${repo}, and on the floor.`,
	ownNewSession: "a new Claude Code session of this same person's",
	askTool: "the Isoplan ask_earlier_session tool (ask_room in older Isoplan plugins)",
	editingBeside: (dir) => `To let you edit there without asking each time, they can type /add-dir ${dir} in Claude Code.`
};
const WORDS = {
	"claude-code": CLAUDE_CODE_WORDS,
	codex: {
		name: "Codex",
		connectButton: "Connect Codex",
		connectGuideUrl: "https://docs.isoplan.app/guides/connect-codex",
		approveHooks: "close Codex, open it again and choose \"Trust all and continue\"",
		connectCommand: "$isoplan:connect",
		handoverCommand: "$isoplan:handover",
		settingsCommand: "$isoplan:settings",
		peopleCommand: "$isoplan:people",
		reposCommand: "$isoplan:repos",
		menuCommand: "$isoplan:menu",
		multiplayerCommand: "$isoplan:multiplayer",
		takeCommand: (code) => `$isoplan:take ${code}`,
		menuPlace: "in Isoplan's footer under the prompt",
		settingsByThePersonAlone: "Office settings change only in Isoplan's own menu, by the person's own keys: ask your person to open $isoplan:settings.",
		addRepoHint: "An admin can add it to the office from here: ask your person to open $isoplan:settings. For anyone else, it says which admins to ask.",
		reload: "close Codex and open it again",
		runner: "the Isoplan app",
		runnerLog: "its log",
		installRunner: "close Codex and open it again",
		askNotPaired: "This computer isn't paired with the office yet, so the earlier session can't be asked from here. Isoplan shows your person a link to pair it, under the prompt or with their next one; once they open it and approve it in the browser, ask again.",
		askPairingEnded: "This computer's pairing with the office has ended (it was revoked, or the computer was away too long), so the earlier session can't be asked from here. Isoplan shows your person a link to pair it again, under the prompt or with their next one.",
		handoverNotPaired: "This computer needs pairing with the office before it takes this: Isoplan shows your person a link to pair it, under the prompt or with their next one. Ask them to open it and approve it in the browser, then try this again.",
		receiversTakeCommand: (code) => `$isoplan:take ${code} in Codex, or /isoplan:take ${code} in Claude Code,`,
		receiverIsOffered: "a new session there also offers it beside the prompt",
		receiverWillSee: (repo) => `They will see it beside the prompt of a new session in ${repo}, and on the floor.`,
		ownNewSession: "a new session of this same person's",
		askTool: "the Isoplan ask_earlier_session tool",
		editingBeside: () => "Codex may ask them before you edit there, or refuse it, as that folder is outside this session's own."
	}
};
/** The words for a session of `source`. */
const agentWords = (source) => WORDS[source];
//#endregion
//#region src/connect/words.ts
const either = (names) => names.join(" or ");
/** The words for `agents`; Claude Code's when none is given. `ready`: those whose person has let Isoplan's hooks run already, as with a second office. */
function connectWords(agents, ready = []) {
	const words = (agents.length ? agents : ["claude-code"]).map(agentWords);
	const toApprove = agents.filter((agent) => !ready.includes(agent)).map(agentWords);
	const names = words.map((w) => w.name);
	const readyNames = names.filter((name) => !toApprove.some((w) => w.approveHooks && w.name === name));
	const isOne = words.length === 1;
	const all = names.join(" and ");
	return {
		agents: all,
		title: `Connect ${all} to Isoplan`,
		connectButton: either(words.map((w) => w.connectButton)),
		connectCommand: isOne ? words[0].connectCommand : either(words.map((w) => `${w.connectCommand} in ${w.name}`)),
		anyAgent: either(names),
		wasnt: `${all} ${isOne ? "wasn't" : "weren't"} connected`,
		ready: readyNames.join(" and "),
		report: readyNames.length ? `${readyNames.join(" and ")} ${readyNames.length === 1 ? "reports" : "report"}` : "",
		stillToDo: toApprove.map((w) => w.approveHooks ? ` For ${w.name} to report, first ${w.approveHooks}.` : "").join("")
	};
}
/** The words of a computer with only Claude Code's plugin. */
const CLAUDE_CODE_CONNECT_WORDS = connectWords(["claude-code"]);
//#endregion
//#region src/connect/not-connected.ts
/** Where a new office is made: isoplan.app's Get started. */
const START_URL = "https://accounts.isoplan.app/start?plan=free";
/** The status line of a session on such a computer, after what names Isoplan in it. */
const notConnectedStatus = (words) => `not connected · start an office at ${START_URL}, or open your team's office and press ${words.connectButton}`;
/** The same as a sentence. */
const notConnectedSentence = (words) => `This computer isn't connected to an Isoplan office yet. Start one at ${START_URL}, or open your team's office in the browser and press ${words.connectButton}.`;
notConnectedStatus(CLAUDE_CODE_CONNECT_WORDS);
notConnectedSentence(CLAUDE_CODE_CONNECT_WORDS);
//#endregion
//#region src/handoff/how-it-is-called.ts
const AS_A_SCRIPT = {
	handOverAgain: "run hand-over again",
	handOverAgainWithId: (id) => `run hand-over again with --id ${id}`,
	missingId: "Missing --id: run prepare first.",
	withTheOffice: "run this again with --office \"<label>\"",
	inOffice: (label) => `use --office "${label}"`,
	passOffice: (label) => `pass --office "${label}" to hand-over`,
	pushAnyway: "--push-anyway",
	pushAnywayTakes: "--push-anyway takes the held commit's full hash, with its repo's path and = before it for a repo under the folder, as hand-over printed it.",
	pushTheseAnyway: (commits, keeping) => `run hand-over again with ${commits.map((c) => `--push-anyway ${c}`).join(" ")}${keeping ? ", keeping the --push-anyway you gave already" : ""}, to push those exact commits`
};
/** The same words at the start of a sentence. */
const starting = (words) => words[0].toUpperCase() + words.slice(1);
//#endregion
//#region src/runner/expert-state.ts
/** Writes `value` as JSON whole: a reader never sees half of it. */
async function writeJson(file, value) {
	await fs.mkdir(path.dirname(file), { recursive: true });
	const temp = `${file}.${process.pid}.tmp`;
	await fs.writeFile(temp, JSON.stringify(value, null, 2) + "\n");
	for (let tries = 0;; tries++) try {
		return await fs.rename(temp, file);
	} catch (err) {
		if (tries >= 5 || ![
			"EPERM",
			"EBUSY",
			"EACCES"
		].includes(err.code ?? "")) throw err;
		await new Promise((r) => setTimeout(r, 50 * (tries + 1)));
	}
}
//#endregion
//#region src/multiplayer/session-record.ts
function createSessionRecord({ file, about, isEntry, whose, onlyReads, log }) {
	const sessions = /* @__PURE__ */ new Map();
	let isRead = false;
	let wasDamaged = false;
	let logged = "";
	let writing = Promise.resolve();
	const couldnt = (what, err) => {
		const text = `couldn't ${what} ${file}: ${err.message}. Until that works, which are ${whose} sessions isn't known, and on a computer with more than one office, what sessions say goes to none of them`;
		if (text !== logged) log(text);
		logged = text;
		return false;
	};
	/** Whether the file has been read, now or before. Not awaited, so whoever asks for a session gets it from the file. */
	function read() {
		if (isRead) return true;
		let text = null;
		try {
			text = fs$1.readFileSync(file, "utf8");
		} catch (err) {
			if (err.code !== "ENOENT") return couldnt("read", err);
		}
		const listed = text === null ? [] : listedIn(text);
		if (!listed && !onlyReads) {
			const aside = `${file}.damaged-${Date.now()}`;
			try {
				fs$1.renameSync(file, aside);
			} catch (err) {
				return couldnt("move aside the damaged", err);
			}
			log(`${file} is damaged, so it is kept as ${aside} and a new one is begun: which were ${whose} sessions before now isn't known any more. On a computer with more than one office, what sessions say goes to none of them until the Isoplan app starts again`);
		}
		wasDamaged = !listed;
		for (const s of (listed ?? []).filter(isEntry)) sessions.set(s.session, s);
		isRead = true;
		return true;
	}
	return {
		load: async () => void read(),
		add(entry) {
			const write = writing.then(async () => {
				if (!read()) throw new Error(`${file} can't be read now`);
				await writeJson(file, {
					about,
					version: 1,
					sessions: [...new Map(sessions).set(entry.session, entry).values()]
				});
				sessions.set(entry.session, entry);
			});
			writing = write.catch(() => {});
			return write;
		},
		get: (session) => (read(), sessions.get(session) ?? null),
		any: () => read() && sessions.size > 0,
		isWhole: () => read() && !wasDamaged
	};
}
/** The sessions a record's text lists, or null when it is damaged. */
function listedIn(text) {
	try {
		const listed = JSON.parse(text)?.sessions;
		return Array.isArray(listed) ? listed : null;
	} catch {
		return null;
	}
}
//#endregion
//#region src/multiplayer/colleague-sessions.ts
const colleagueSessionsPath = (claudeDir) => path.join(claudeDir, "isoplan", "runner", "multiplayer-colleague-sessions.json");
const isEntry$1 = (v) => {
	const s = v;
	return !!s && typeof s === "object" && typeof s.session === "string" && typeof s.server === "string" && typeof s.owner === "string";
};
/** `onlyReads`: in a script beside the runner, which keeps the record. */
function createColleagueSessions({ file, onlyReads, log }) {
	const record = createSessionRecord({
		file,
		about: "The sessions Isoplan opened here as a colleague's in a multiplayer session, and their copies. Written by Isoplan's runner.",
		isEntry: isEntry$1,
		whose: "the colleague's",
		...onlyReads && { onlyReads },
		log
	});
	const unwritten = /* @__PURE__ */ new Map();
	const get = (session) => record.get(session) ?? unwritten.get(session) ?? null;
	return {
		...record,
		get,
		any: () => unwritten.size > 0 || record.any(),
		officeSays(entry) {
			if (get(entry.session)) return;
			unwritten.set(entry.session, entry);
			record.add(entry).then(() => void unwritten.delete(entry.session), (err) => log(`couldn't write down that ${entry.session} is a colleague's: ${err.message}`));
		},
		tell(session, hooks) {
			const s = get(session);
			if (s) hooks?.send({
				type: "multiplayer-colleague-session",
				owner: s.owner
			});
		}
	};
}
//#endregion
//#region src/multiplayer/without-words.ts
/** Whether what a session says stays from the office at `server`, when it goes to `only` alone: null for any session no colleague joined. */
const wordsStayFrom = (only, server) => only !== null && !(only.length === 1 && only[0] === server);
//#endregion
//#region src/multiplayer/office-of-session.ts
/** `offices`: how many this computer reports to. `mayBeACopy`: whether a session may be a copy of a private one, for all that is known. */
function createOfficeOfSession({ colleagues, owners, offices, mayBeACopy = () => false }) {
	const wordsOnlyFor = (session) => {
		const colleague = colleagues.get(session);
		if (colleague) return [colleague.server];
		return owners.servers(session) ?? (mayBeACopy(session) || offices > 1 && !(owners.isWhole() && colleagues.isWhole()) ? [] : null);
	};
	return {
		wordsOnlyFor,
		mayAsk(session, server) {
			const colleague = colleagues.get(session);
			if (colleague) return colleague.server === server ? "while recent" : "no";
			const only = wordsOnlyFor(session);
			if (only === null) return "while recent";
			return wordsStayFrom(only, server) ? "no" : "any time";
		}
	};
}
//#endregion
//#region src/multiplayer/owner-sessions.ts
const ownerSessionsPath = (claudeDir) => path.join(claudeDir, "isoplan", "runner", "multiplayer-owner-sessions.json");
const isEntry = (v) => {
	const s = v;
	return !!s && typeof s === "object" && typeof s.session === "string" && Array.isArray(s.servers) && s.servers.every((x) => typeof x === "string");
};
/** `onlyReads`: in a script beside the runner, which keeps the record. */
function createOwnerSessions({ file, onlyReads, log }) {
	const record = createSessionRecord({
		file,
		about: "Your sessions on this computer that a colleague joined, and their copies. Written by Isoplan's runner.",
		isEntry,
		whose: "the joined",
		...onlyReads && { onlyReads },
		log
	});
	const unwritten = /* @__PURE__ */ new Map();
	const servers = (session) => {
		const [now, written] = [unwritten.get(session), record.get(session)?.servers];
		return now && written ? [.../* @__PURE__ */ new Set([...written, ...now])] : now ?? written ?? null;
	};
	return {
		load: record.load,
		servers,
		any: () => unwritten.size > 0 || record.any(),
		isWhole: record.isWhole,
		live(session, more) {
			const all = [.../* @__PURE__ */ new Set([...servers(session) ?? [], ...more])];
			if (all.length === record.get(session)?.servers.length) return;
			unwritten.set(session, all);
			record.add({
				session,
				servers: all,
				at: (/* @__PURE__ */ new Date()).toISOString()
			}).then(() => void (unwritten.get(session) === all && unwritten.delete(session)), (err) => log(`couldn't write down that ${session} is multiplayer: ${err.message}`));
		}
	};
}
//#endregion
//#region src/multiplayer/handover-office.ts
/** Of a fork while it isn't known what it was made from (forks.ts). */
const MAY_BE_A_COPY = "This session began as a copy of another one, and Isoplan can't tell now whether that one holds a colleague's conversation, so it isn't handed over. Try again in a minute. If that doesn't help, hand the work over from the session it was copied from.";
/** Why `session` (its bare id) isn't handed over in `office`, or null when it may be. `offices`: every one this computer reports to; `inOffice`: how the command is called again for one (handoff/how-it-is-called.ts). */
async function whyNotHandedOver(session, office, offices, claudeDir, inOffice = AS_A_SCRIPT.inOffice) {
	const beside = {
		onlyReads: true,
		log: () => {}
	};
	const colleagues = createColleagueSessions({
		file: colleagueSessionsPath(claudeDir),
		...beside
	});
	const owners = createOwnerSessions({
		file: ownerSessionsPath(claudeDir),
		...beside
	});
	await Promise.all([colleagues.load(), owners.load()]);
	if (createOfficeOfSession({
		colleagues,
		owners,
		offices: offices.length
	}).mayAsk(session, office.server) !== "no") return null;
	const looksAt = colleagues.get(session);
	if (looksAt) return `This session holds ${looksAt.owner}'s conversation, so it can't be handed over.`;
	const joined = owners.servers(session);
	if (!joined) return `Isoplan can't tell now whether a colleague joined this session in another office, so it isn't handed over in ${office.label}. Try again in a moment. If that doesn't help, restart the Isoplan app and try once more.`;
	const theirs = joined.length === 1 ? offices.find((o) => o.server === joined[0]) : void 0;
	return `A colleague joined this session in ${theirs ? `the office ${theirs.label}` : "another office"}, so what was said in it goes to no other: it can't be handed over in ${office.label}.${theirs ? ` It can be in ${theirs.label}: ${inOffice(theirs.label)}.` : ""}`;
}
//#endregion
//#region src/handoff/offices.ts
async function findRoom(offices, hint, code, io, readAgain = listReadAgain("claude-code")) {
	const decide = async (office, project) => await io.takes(office, project) ? {
		office,
		project
	} : { refused: `The handoff's repo, ${project}, isn't on this machine's copy of ${offices.length > 1 ? `the ${io.label(office)} office's` : "the office's"} list, so nothing is sent. ${readAgain}; take it then.` };
	if (hint) {
		const answer = await io.ask(hint, code);
		return "unknown" in answer ? { refused: offices.length > 1 ? `The ${io.label(hint)} office couldn't give that take code: ${answer.unknown}` : answer.unknown } : decide(hint, answer.project);
	}
	const said = [];
	for (const office of offices) {
		const answer = await io.ask(office, code);
		if ("project" in answer) return decide(office, answer.project);
		said.push(offices.length > 1 ? `${io.label(office)}: ${answer.unknown}` : answer.unknown);
	}
	return { refused: offices.length > 1 ? `No office here knows that take code.\n${said.join("\n")}` : said[0] };
}
/**
* The office a hand-over goes to, of those whose list takes the session's repo (`taking`, in
* config.json's order): the one `--office` names (`picked`), else the only one; with none, or several
* and none named, why not. `refused` is what the first office not taking it said, and
* `withTheOffice` how the command is called again with one (how-it-is-called.ts).
*/
function handOverOffice(taking, picked, refused, label, withTheOffice = AS_A_SCRIPT.withTheOffice) {
	const several = taking.length > 1;
	if (picked) {
		const chosen = taking.find((t) => t.office === picked);
		return chosen ? {
			...chosen,
			several
		} : { refused: `The ${label(picked)} office doesn't take this repo${taking.length ? `; ${taking.map((t) => label(t.office)).join(", ")} does` : ""}. ${refused}`.trim() };
	}
	if (several) return { refused: `More than one office takes this repo: ${taking.map((t) => label(t.office)).join(", ")}. Ask which one to hand over in, then ${withTheOffice}.` };
	return taking[0] ? {
		...taking[0],
		several
	} : { refused };
}
//#endregion
//#region src/handoff/offices-here.ts
/** The offices config.json names that may be used, and the one `name` picks (by label, address or host), if any; stops when it names none, or one that can't be used. */
async function officesNamed(call, name) {
	const all = officesOf(await configOf(call));
	if (!all.length) stop(notConnectedSentence(call.words));
	const offices = all.filter((o) => !o.plainRefused);
	const picked = name === null ? null : officeNamed(all, name) ?? stop(`"${name}" isn't one of the offices in config.json: ${all.map((o) => o.label).join(", ")}.`);
	if (picked?.plainRefused) stop(`${picked.server} is plain ws:// to another machine, so nothing is sent to it: use wss://, or set "allowPlainWs": true in config.json.`);
	if (!offices.length) stop(`${all.map((o) => o.server).join(", ")} ${all.length > 1 ? "are" : "is"} plain ws:// to another machine, so nothing is sent: use wss://, or set "allowPlainWs": true in config.json.`);
	return {
		offices,
		picked
	};
}
/**
* The office a hand-over from the session's folder goes to, what the session reports as there, by
* this computer's fresh copy of each office's list, and whether more than one office takes it; stops
* when no office takes it, when more than one does and `name` doesn't say which, when the one it
* would go to doesn't take this coding agent's sessions, or when the session's conversation may not go
* there (multiplayer/handover-office.ts).
*/
async function officeHere(call, name) {
	const config = await configOf(call);
	const { offices, picked } = await officesNamed(call, name);
	const taking = [];
	let refused = "";
	let unlisted = true;
	for (const office of offices) {
		const here = await commandHome(call.folder, machineHomeIo(config.workspaceRepos, cachedRemoteNames(call.claudeDir)), {
			file: approvedPath(call.claudeDir, office.server),
			server: office.server,
			maxAgeMs: config.approvedMaxAgeMinutes * 6e4,
			source: call.source
		});
		if ("home" in here) taking.push({
			office,
			home: here.home
		});
		else {
			refused ||= here.refused;
			unlisted &&= here.unlisted === true;
		}
	}
	const chosen = handOverOffice(taking, picked, refused, (o) => o.label, call.called.withTheOffice);
	if ("refused" in chosen) return stop(!taking.length && unlisted ? `${chosen.refused} ${call.words.addRepoHint}` : chosen.refused);
	const without = await notTaken(call, chosen.office);
	if (without) stop(without);
	const kept = call.mayBeACopy ? MAY_BE_A_COPY : await whyNotHandedOver(call.session ?? "", chosen.office, offices, call.claudeDir, call.called.inOffice);
	if (kept) stop(kept);
	return chosen;
}
/**
* Why nothing of this session may go to `office` yet, or null when it may: the office doesn't take
* this coding agent's sessions, or that isn't known now, which is never read as a yes (HandoverCall.officeTakes).
*/
async function notTaken(call, office) {
	const takes = await call.officeTakes(office.server);
	if (takes) return null;
	if (takes === null && call.isUnpaired?.(office.server)) return call.words.handoverNotPaired;
	return takes === false ? `The ${office.label} office needs updating before it takes ${call.words.name} sessions, so nothing is sent there. Ask whoever runs it to update it.` : `Isoplan isn't connected to the ${office.label} office right now, so nothing is sent there. Try again in a moment.`;
}
/** Which repos under the session's folder a handoff may take: the office's alone, by this computer's fresh copy of its list. */
async function takesHere(call, server) {
	const config = await configOf(call);
	return takesFrom(machineHomeIo(config.workspaceRepos, cachedRemoteNames(call.claudeDir)), await cachedRepos(approvedPath(call.claudeDir, server), server, config.approvedMaxAgeMinutes * 6e4));
}
//#endregion
//#region src/handoff/approve-repo.ts
async function approveRepo(call, { office: name, repo: named, addTo }) {
	const config = await configOf(call);
	const { offices, picked } = await officesNamed(call, name);
	const office = picked ?? (offices.length === 1 ? offices[0] : stop(`More than one office is set up: run approve-repo again with --office "<label>", one of ${offices.map((o) => o.label).join(", ")}.`));
	const { projects, workspace } = await candidatesOf(call.folder, machineHomeIo(config.workspaceRepos, cachedRemoteNames(call.claudeDir)));
	const project = !workspace ? projects[0] ?? stop("This folder isn't in a git repo, so there is no repo to add to the office.") : named === null ? stop(`This folder has several repos: ${projects.map((p) => p.name).join(", ")}. Ask which one to add, then run approve-repo again with --repo "<name>".`) : projects.find((p) => p.name.toLowerCase() === named.toLowerCase() || p.id.toLowerCase() === named.toLowerCase()) ?? stop(`"${named}" isn't one of the repos in this folder: ${projects.map((p) => p.name).join(", ")}.`);
	let token;
	try {
		token = await (await pairingWith(call, office.server)).token(false);
	} catch (err) {
		stop(err instanceof PairingRefused ? err.message : String(err));
	}
	const answer = await postAs(office.server, "/repos/approve", token, {
		project: project.id,
		...addTo ? { office: addTo } : {}
	}) ?? stop(`The office server at ${office.server} couldn't be reached.`);
	const { version, repos, offices: there } = answer.body;
	if (answer.status === 401) stop(call.words.handoverNotPaired);
	if (answer.status === 400 && Array.isArray(there)) stop(`${addTo ? `"${addTo}" isn't one of the offices` : "There are several offices"} at ${office.server}: ${there.join(", ")}. Ask which one to add ${project.id} to, then run approve-repo again with --add-to "<office>".`);
	if (answer.status !== 200 || typeof version !== "string" || !Array.isArray(repos)) stop(refusedText(answer));
	const now = Date.now();
	const file = approvedPath(call.claudeDir, office.server);
	await fs.mkdir(path.dirname(file), { recursive: true });
	await fs.writeFile(file, `${JSON.stringify({
		server: office.server,
		version,
		repos,
		fetched: now,
		checked: now
	}, null, 2)}\n`, { mode: 384 });
	return `${project.id} is in the ${addTo ? `${addTo} office at ${office.label}` : `${office.label} office`} now. Run the hand-over again.`;
}
//#endregion
//#region src/session-folder.ts
async function sessionFolder(claudeDir, env = process.env, cwd = process.cwd()) {
	const session = env.CLAUDE_CODE_SESSION_ID;
	const locked = session && /^[\w-]+$/.test(session) ? (await readLock(lockPath(claudeDir, session)))?.extra.cwd : void 0;
	return typeof locked === "string" && locked ? locked : env.CLAUDE_PROJECT_DIR || cwd;
}
new TextEncoder();
new TextEncoder();
JSON.stringify({ disableAllHooks: true });
/** Ends a process and everything it started: on Windows `kill` reaches only the process itself. */
function killTree(child, platform = process.platform) {
	if (child.exitCode !== null || child.signalCode !== null || child.pid === void 0) return;
	killPid(child.pid, platform, () => child.kill("SIGKILL"));
}
/**
* Ends the process `pid` and everything it started, as killTree does, for a process this runner
* didn't start itself (one an earlier run left, from the process registry). Off Windows the process
* leads its own group (spawned detached); `fallback` runs when it doesn't, and by default kills the
* process alone.
*/
function killPid(pid, platform = process.platform, fallback = () => process.kill(pid, "SIGKILL")) {
	if (platform === "win32") spawnSync("taskkill", [
		"/pid",
		String(pid),
		"/T",
		"/F"
	], {
		windowsHide: true,
		stdio: "ignore"
	});
	else try {
		process.kill(-pid, "SIGKILL");
	} catch {
		try {
			fallback();
		} catch {}
	}
}
//#endregion
//#region src/handoff/index-copy.ts
/** Copies the index `from` to `to`; false when it can't be, as where there is none yet. */
async function copyIndex(from, to) {
	try {
		const written = Math.floor((await fs.stat(from)).mtimeMs / 1e3);
		await fs.copyFile(from, to);
		await fs.utimes(to, written, written);
		return true;
	} catch {
		return false;
	}
}
//#endregion
//#region src/handoff/git.ts
/** A new handoff id: short, and safe in a branch name. */
const newHandoffId = () => randomBytes(5).toString("hex");
/** The handoff's branch. */
const handoffBranch = (id) => `isoplan/handoff/${id}`;
var HandoffGitError = class extends Error {
	kind;
	detail;
	repo;
	pushed;
	constructor(kind, detail, repo = ".", pushed = []) {
		super(detail);
		this.kind = kind;
		this.detail = detail;
		this.repo = repo;
		this.pushed = pushed;
	}
};
/** What the server is told for each kind of git failure. */
const GIT_FAILED = {
	"not-a-repo": "the session's folder isn't in a git repo, and has none in it",
	"too-wide": "the session's folder is the home folder or a drive's root, too wide a folder to hand over from",
	"no-work": "none of the repos in the session's folder has work that isn't on its default branch",
	"not-in-office": "none of the repos with work in the session's folder is one the office takes",
	"no-commit": "the session's repo has no commit to hand over from",
	"no-remote": "the session's repo has no remote to push the handoff's branch to",
	lfs: "the session's repo uses Git LFS, whose files a handoff can't push yet",
	"timed-out": "git took too long to push the handoff's branch",
	rejected: "the remote rejected the handoff's branch",
	failed: "git couldn't push the handoff's branch"
};
/**
* What the server is told for a git failure: naming the repo when it is one under the session's
* folder, and the repos already pushed when some were, which handing over again finishes.
*/
const gitFailed = (err) => {
	const text = GIT_FAILED[err.kind];
	const said = err.repo === "." ? text : `${text.replace("the session's repo", "a repo in the session's folder")} (in ${err.repo})`;
	return err.pushed.length ? `${said}; the branch was pushed already in ${err.pushed.join(", ")}, and handing it over again with the same id pushes the rest` : said;
};
const REPO_VARIABLES = [
	"GIT_DIR",
	"GIT_WORK_TREE",
	"GIT_INDEX_FILE",
	"GIT_COMMON_DIR",
	"GIT_OBJECT_DIRECTORY",
	"GIT_NAMESPACE"
];
/**
* The environment git runs with: no terminal prompt and no credential manager window; ssh in batch
* mode, unless the person chose their own ssh (GIT_SSH_COMMAND, GIT_SSH, or core.sshCommand in the
* repo's config, `sshCommandSet`); and none of the inherited variables that would point it at
* another repo.
*/
function noPromptEnv(env, sshCommandSet = false) {
	const out = {};
	for (const [key, value] of Object.entries(env)) if (value !== void 0 && !REPO_VARIABLES.includes(key.toUpperCase())) out[key] = value;
	out.GIT_TERMINAL_PROMPT = "0";
	out.GCM_INTERACTIVE = "never";
	if (!out.GIT_SSH_COMMAND && !out.GIT_SSH && !sshCommandSet) out.GIT_SSH_COMMAND = "ssh -o BatchMode=yes";
	return out;
}
function spawnGit(args, cwd, env, timeoutMs, input) {
	return new Promise((resolve) => {
		let stdout = "";
		let stderr = "";
		let timedOut = false;
		const child = spawn("git", args, {
			cwd,
			env,
			stdio: [
				"pipe",
				"pipe",
				"pipe"
			],
			windowsHide: true,
			detached: process.platform !== "win32"
		});
		child.stdin.on("error", () => {}).end(input);
		child.stdout.setEncoding("utf8").on("data", (piece) => stdout += piece);
		child.stderr.setEncoding("utf8").on("data", (piece) => stderr = (stderr + piece).slice(-2e3));
		const timer = setTimeout(() => {
			timedOut = true;
			killTree(child);
		}, timeoutMs);
		child.on("error", (err) => {
			clearTimeout(timer);
			resolve({
				code: null,
				stdout,
				stderr: err.message,
				timedOut
			});
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			resolve({
				code,
				stdout,
				stderr,
				timedOut
			});
		});
	});
}
function createRunGit(baseEnv = process.env) {
	const sshCommand = /* @__PURE__ */ new Map();
	return async (args, { cwd, env, input, timeoutMs }) => {
		const key = pathKey(cwd);
		if (!sshCommand.has(key)) sshCommand.set(key, spawnGit([
			"config",
			"--get",
			"core.sshCommand"
		], cwd, noPromptEnv(baseEnv, true), timeoutMs).then((r) => r.code === 0 && r.stdout.trim() !== ""));
		return spawnGit(args, cwd, {
			...noPromptEnv(baseEnv, await sshCommand.get(key)),
			...env
		}, timeoutMs, input);
	};
}
/** A remote URL with any user name and password taken out, so a token in it never leaves. */
function withoutCredentials(remote) {
	return remote.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, "$1");
}
/** Whether two remote URLs name the same repository: the same project id, or the same local path. */
function sameRemote(a, b) {
	const local = {
		machine: "",
		root: ""
	};
	const pa = projectId(withoutCredentials(a), local).id;
	const pb = projectId(withoutCredentials(b), local).id;
	if (!pa.startsWith("local:") || !pb.startsWith("local:")) return pa === pb;
	const asPath = (r) => pathKey(path.resolve(r.replace(/^file:\/\//, ""))).replace(/(\/\.git|\.git)$/, "");
	return asPath(a) === asPath(b);
}
/** Whether two remote URLs name the same repository, an old and the current name of one GitHub repo counted as one (remote-names.ts). */
async function sameRepo(a, b, names = null) {
	if (sameRemote(a, b)) return true;
	return !!names && await names.idOf(withoutCredentials(a)) === await names.idOf(withoutCredentials(b));
}
/** The repo's remotes with their fetch and push URLs (which may hold spaces: a local path). */
async function remotesOf(run, cwd, timeoutMs) {
	const r = await run([
		"config",
		"--local",
		"--get-regexp",
		"^remote\\..*\\.(url|pushurl)$"
	], {
		cwd,
		timeoutMs
	});
	if (r.code !== 0) return r.code === 1 ? [] : null;
	const out = /* @__PURE__ */ new Map();
	for (const line of r.stdout.split(/\r?\n/)) {
		const m = /^remote\.(.+)\.(?:url|pushurl) (.*)$/.exec(line);
		if (m) out.set(m[1], [...out.get(m[1]) ?? [], m[2]]);
	}
	return [...out].map(([name, urls]) => ({
		name,
		urls
	}));
}
const UNTRACKED_MAX = 50;
/**
* The untracked files in the repo at `cwd` that .gitignore doesn't match, by path from the repo's
* top; null when git couldn't list them. Files git ignores are never listed.
*/
async function untracked(run, cwd, timeoutMs) {
	const r = await run([
		"ls-files",
		"--others",
		"--exclude-standard",
		"--full-name",
		"-z",
		":/"
	], {
		cwd,
		timeoutMs
	});
	if (r.code !== 0) return null;
	return r.stdout.split("\0").filter(Boolean).sort();
}
const listed = (files) => files.slice(0, UNTRACKED_MAX).map((f) => `\`${f}\``).join(", ") + (files.length > UNTRACKED_MAX ? `, and ${files.length - UNTRACKED_MAX} more` : "");
/** The brief request's last line: the untracked files the brief should say the purpose of. */
const untrackedLine = (files) => files === null ? "The untracked files couldn't be listed, so don't name any." : files.length ? `The untracked files are: ${listed(files)}. Say what each is for.` : "There are no untracked files.";
/** A repo's handoff branch: isoplan/handoff/<id>, or with its own suffix when it shares a remote with an earlier one. */
const repoBranch = (id, repo) => repo.suffix ? `${handoffBranch(id)}--${repo.suffix}` : handoffBranch(id);
/**
* The runner's note at the end of every brief: what is pushed, from where, and what isn't, as of
* `at` (a brief withheld and released later still describes the tree as it was then). With repos
* under the session's folder, it names each by its path there.
*/
function handoffNote({ branch, from, files, at, repos = [], left = [] }) {
	const when = at.toISOString().slice(0, 16).replace("T", " ") + " UTC";
	const each = (r) => {
		const said = [r.from ? `made from ${r.from}` : "", r.suffix ? `on ${branch}--${r.suffix}, since it pushes to the same remote as a repo before it` : ""].filter(Boolean).join(", ");
		return `\`${r.path}\`${said ? ` (${said})` : ""}`;
	};
	const lines = repos.some((r) => r.path !== ".") ? [`Handed over by Isoplan on the branch ${branch} in each of these repos, by their paths in the session's folder, with each one's tracked changes in a work-in-progress commit: ${repos.map(each).join(", ")}. This describes the work trees as of ${when}.`] : [`Handed over by Isoplan on the branch ${branch}${from ? `, made from ${from}` : ""}, with the tracked changes in a work-in-progress commit. This describes the work tree as of ${when}.`];
	for (const why of new Set(left.map((l) => l.why))) lines.push(`Not handed over, ${why}: ${listed(left.filter((l) => l.why === why).map((l) => l.path))}.`);
	if (files === null) lines.push("Untracked files: unknown, since git couldn't list them.");
	else if (files.length) lines.push(`Untracked files, not handed over: ${listed(files)}.`);
	return lines.join("\n");
}
const WHY = {
	unchanged: "since they have no work that isn't on their remote's default branch",
	"no-commit": "since they have no commit yet",
	"no-remote": "since they have no remote to push to",
	submodule: "since they are git submodules, which a handoff doesn't carry",
	unreadable: "since git couldn't read them",
	slow: "since git took too long in them",
	deep: "since they are deeper than repoSearchDepth",
	dot: "since their folders' names start with a dot, which aren't looked in",
	modules: "since they are node_modules folders, which aren't looked in",
	link: "since they are reached through a link, which isn't followed",
	folder: "since these folders couldn't be read, so any repos in them weren't looked for"
};
function gitIn(run, cwd, timeoutMs, repo) {
	const git = async (args, env) => {
		const r = await run(args, {
			cwd,
			timeoutMs,
			env
		});
		if (r.timedOut) throw new HandoffGitError("timed-out", `git ${args[0]} in ${cwd} took longer than ${Math.round(timeoutMs / 1e3)} s`, repo);
		return r;
	};
	const must = async (args, kind = "failed", env) => {
		const r = await git(args, env);
		if (r.code !== 0) throw new HandoffGitError(kind, `git ${args.join(" ")} in ${cwd}: ${r.stderr.trim()}`, repo);
		return r.stdout.trim();
	};
	return {
		git,
		must
	};
}
/**
* The folders under `root` that hold a repo (a `.git` folder or file), by path from it, at most
* `depth` folders down; and what wasn't looked in, by why, when it holds a repo itself: a folder
* whose name starts with a dot, node_modules, a link, or one a level past `depth`, and any folder
* that couldn't be read. With `loose`, the files outside every repo too, by path from `root`.
*/
async function reposUnder(root, depth, loose = false) {
	const found = [];
	const skipped = [];
	const files = [];
	const holdsGit = (sub) => fs.stat(path.join(root, sub, ".git")).then(() => true, () => false);
	const walk = async (rel, level, inRepo) => {
		let entries;
		try {
			entries = await fs.readdir(path.join(root, rel), { withFileTypes: true });
		} catch {
			if (rel) skipped.push({
				path: rel,
				why: WHY.folder
			});
			return;
		}
		for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : 1)) {
			const sub = rel ? `${rel}/${entry.name}` : entry.name;
			const why = entry.isSymbolicLink() ? WHY.link : !entry.isDirectory() || entry.name === ".git" ? null : entry.name.startsWith(".") ? WHY.dot : entry.name === "node_modules" ? WHY.modules : level >= depth ? WHY.deep : "";
			if (why === null) {
				if (loose && !inRepo && !entry.isDirectory()) files.push(sub);
				continue;
			}
			if (why) {
				if (await holdsGit(sub)) skipped.push({
					path: sub,
					why
				});
				continue;
			}
			const repo = await holdsGit(sub);
			if (repo) found.push(sub);
			await walk(sub, level + 1, inRepo || repo);
		}
	};
	await walk("", 0, false);
	return {
		found,
		skipped,
		files
	};
}
/** The current branch, or null when HEAD is detached. */
async function branchOf(run, dir, timeoutMs, repo) {
	const head = await gitIn(run, dir, timeoutMs, repo).git([
		"symbolic-ref",
		"--short",
		"-q",
		"HEAD"
	]);
	return head.code === 0 && head.stdout.trim() ? head.stdout.trim() : null;
}
/** The remote `from` pushes to (branch.<x>.pushRemote, remote.pushDefault, then branch.<x>.remote), else origin, else the only remote there is. */
async function pushRemote(run, dir, from, timeoutMs, repo) {
	const { git, must } = gitIn(run, dir, timeoutMs, repo);
	const remotes = (await must(["remote"])).split(/\r?\n/).filter(Boolean);
	const setting = async (key) => (await git([
		"config",
		"--get",
		key
	])).stdout.trim();
	return {
		remote: [
			from ? await setting(`branch.${from}.pushRemote`) : "",
			await setting("remote.pushDefault"),
			from ? await setting(`branch.${from}.remote`) : ""
		].find((r) => remotes.includes(r)) ?? (remotes.includes("origin") ? "origin" : remotes.length === 1 ? remotes[0] : null),
		remotes
	};
}
async function inspect(run, dir, repo, timeoutMs) {
	const { git, must } = gitIn(run, dir, timeoutMs, repo);
	const top = await git(["rev-parse", "--show-toplevel"]);
	if (top.code !== 0 || pathKey(top.stdout.trim()) !== pathKey(dir)) return "unreadable";
	if ((await git([
		"rev-parse",
		"--verify",
		"-q",
		"HEAD"
	])).code !== 0) return "no-commit";
	const from = await branchOf(run, dir, timeoutMs, repo);
	const { remote } = await pushRemote(run, dir, from, timeoutMs, repo);
	if (!remote) return (await git([
		"status",
		"--porcelain",
		"--untracked-files=no"
	])).stdout.trim() ? "no-remote" : null;
	const found = {
		path: repo,
		dir,
		from,
		remote,
		url: await must([
			"remote",
			"get-url",
			"--push",
			remote
		])
	};
	if ((await git([
		"status",
		"--porcelain",
		"--untracked-files=no"
	])).stdout.trim()) return found;
	const fallback = (await git([
		"symbolic-ref",
		"-q",
		`refs/remotes/${remote}/HEAD`
	])).stdout.trim();
	const upstream = (await git([
		"rev-parse",
		"--verify",
		"-q",
		"--symbolic-full-name",
		"@{upstream}"
	])).stdout.trim();
	const ahead = await git([
		"rev-list",
		"--count",
		"HEAD",
		"--not",
		...fallback ? [fallback] : [...remoteOwn(remote), ...upstream ? [upstream] : []]
	]);
	return ahead.code !== 0 || Number(ahead.stdout.trim()) > 0 ? found : "unchanged";
}
const remoteOwn = (remote) => [`--exclude=${remote}/isoplan/handoff/*`, `--remotes=${remote}`];
const tooWide = (dir, home) => pathKey(dir) === pathKey(home) || path.parse(path.resolve(dir)).root === path.resolve(dir);
const slug = (p) => p.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "repo";
/**
* What a handoff from `cwd` would start from: the session's folder, the repos in it to hand over
* with where each pushes, their untracked files and what is left out. The folder's own repo failing
* throws a HandoffGitError; a repo under it that git can't read is left out, with why.
*/
async function prepare(run, cwd, timeoutMs, depth = 3, home = os.homedir(), takes) {
	const top = await run(["rev-parse", "--show-toplevel"], {
		cwd,
		timeoutMs
	});
	if (top.timedOut) throw new HandoffGitError("timed-out", `git rev-parse in ${cwd} took longer than ${Math.round(timeoutMs / 1e3)} s`);
	const inRepo = top.code === 0;
	const toplevel = inRepo ? top.stdout.trim() : path.resolve(cwd);
	if (tooWide(toplevel, home)) throw new HandoffGitError("too-wide", `${toplevel} is the home folder or a drive's root, so repos aren't looked for under it`);
	const { found, skipped, files: loose } = await reposUnder(toplevel, depth, !inRepo);
	if (!inRepo && !found.length) throw new HandoffGitError("not-a-repo", `${cwd} isn't in a git repo and has none under it: ${top.stderr.trim()}`);
	const dirOf = (p) => p === "." ? toplevel : path.join(toplevel, p);
	const from = inRepo ? await branchOf(run, toplevel, timeoutMs, ".") : null;
	const repos = [];
	const notInOffice = [];
	if (inRepo && takes && !await takes(toplevel)) throw new HandoffGitError("not-in-office", `${toplevel} isn't a repo the office takes`);
	if (inRepo) {
		const { remote, remotes } = await pushRemote(run, toplevel, from, timeoutMs, ".");
		if (!remote) throw new HandoffGitError("no-remote", `${toplevel} has ${remotes.length ? `several remotes and none is origin: ${remotes.join(", ")}` : "no remote"}`);
		repos.push({
			path: ".",
			dir: toplevel,
			from,
			remote,
			url: await gitIn(run, toplevel, timeoutMs, ".").must([
				"remote",
				"get-url",
				"--push",
				remote
			], "no-remote")
		});
	}
	const left = [...skipped];
	const listedRepos = inRepo ? ["."] : [];
	for (const sub of found) {
		if (notInOffice.some((p) => sub.startsWith(`${p}/`))) continue;
		if (takes && !await takes(dirOf(sub))) {
			notInOffice.push(sub);
			continue;
		}
		try {
			const above = [...inRepo ? ["."] : [], ...found].filter((p) => p === "." || sub.startsWith(`${p}/`)).sort((a, b) => a.length - b.length).at(-1);
			if (above) {
				const inside = above === "." ? sub : sub.slice(above.length + 1);
				if ((await gitIn(run, dirOf(above), timeoutMs, above).git([
					"--literal-pathspecs",
					"ls-files",
					"--stage",
					"--",
					inside
				])).stdout.startsWith("160000 ")) {
					left.push({
						path: sub,
						why: WHY.submodule
					});
					continue;
				}
			}
			const state = await inspect(run, dirOf(sub), sub, timeoutMs);
			if (typeof state === "string") left.push({
				path: sub,
				why: WHY[state]
			});
			else if (state) repos.push(state);
			if (state !== "unreadable") listedRepos.push(sub);
		} catch (err) {
			if (!(err instanceof HandoffGitError)) throw err;
			left.push({
				path: sub,
				why: err.kind === "timed-out" ? WHY.slow : WHY.unreadable
			});
		}
	}
	if (!repos.length && notInOffice.length) throw new HandoffGitError("not-in-office", `none of the repos with work under ${toplevel} is one the office takes: ${notInOffice.join(", ")}`);
	if (!repos.length) throw new HandoffGitError("no-work", `none of the repos under ${toplevel} has work that isn't on its remote's default branch`);
	const suffixes = /* @__PURE__ */ new Set();
	const prepared = repos.map((r, i) => {
		if (!repos.slice(0, i).some((o) => sameRemote(o.url, r.url))) return {
			...r,
			suffix: null
		};
		let suffix = slug(r.path);
		for (let n = 2; suffixes.has(suffix); n++) suffix = `${slug(r.path)}-${n}`;
		suffixes.add(suffix);
		return {
			...r,
			suffix
		};
	});
	let files = takes && !inRepo ? [] : [...loose];
	for (const p of listedRepos) {
		const own = await untracked(run, dirOf(p), timeoutMs);
		if (own === null) {
			files = null;
			break;
		}
		const full = own.map((f) => p === "." ? f : `${p}/${f}`);
		files.push(...full.filter((f) => !found.some((sub) => f === `${sub}/`)));
	}
	const taken = (p) => {
		const owner = [...repos.map((r) => r.path), ...notInOffice].filter((r) => r === "." || p === r || p.startsWith(`${r}/`)).sort((a, b) => b.length - a.length)[0];
		return owner !== void 0 && !notInOffice.includes(owner);
	};
	const kept = takes ? left.filter((l) => taken(l.path)) : left;
	return {
		toplevel,
		from,
		files: files && files.sort(),
		repos: prepared,
		left: kept,
		notInOffice
	};
}
/**
* The files a patch (`git log -p -U0`) adds lines to, with those lines, and the binary files it adds
* or changes, which can't be read. A `+++ ` line is a file's header only right after its `--- `
* line; anywhere else it is an added line that starts with `++`.
*/
function addedLines(diff) {
	const lines = /* @__PURE__ */ new Map();
	const binary = /* @__PURE__ */ new Set();
	let file = null;
	let previous = "";
	for (const line of diff.split("\n")) {
		const header = line.startsWith("+++ ") && previous.startsWith("--- ");
		const bin = /^Binary files .* and (?:b\/)?(.+) differ$/.exec(line);
		if (header) file = line === "+++ /dev/null" ? null : line.slice(4).replace(/^b\//, "");
		else if (line.startsWith("diff --git ")) file = null;
		else if (bin && bin[1] !== "/dev/null") binary.add(bin[1]);
		else if (file && line.startsWith("+")) lines.set(file, (lines.get(file) ?? "") + line.slice(1) + "\n");
		previous = line;
	}
	return {
		lines,
		binary: [...binary].sort()
	};
}
const IDENTITY = {
	GIT_AUTHOR_NAME: "Isoplan handoff",
	GIT_AUTHOR_EMAIL: "handoff@isoplan.invalid",
	GIT_COMMITTER_NAME: "Isoplan handoff",
	GIT_COMMITTER_EMAIL: "handoff@isoplan.invalid"
};
/**
* Commits the tracked changes in each repo `prepare` finds at `cwd` and pushes that commit alone to
* its handoff branch (repoBranch), with force, since the branch is the handoff's own and a second
* hand-over of the same room replaces it. A repo's remote is the one its current branch pushes to
* (branch.<x>.pushRemote, remote.pushDefault, then branch.<x>.remote, then origin), and the repo it
* records names its push URL, where the branch is. Nothing is pushed until every repo's commit is
* made and scanned. A push that fails after others went names them. Throws a HandoffGitError.
*/
async function pushHandoff(run, cwd, id, timeoutMs, { scan, pushAnyway = {}, depth, prepared, takes, names } = {}) {
	const { repos } = prepared ?? await prepare(run, cwd, timeoutMs, depth, void 0, takes);
	const temp = await fs.mkdtemp(path.join(os.tmpdir(), "isoplan-handoff-"));
	const ready = [];
	try {
		for (const [n, repo] of repos.entries()) ready.push(await commitIn(run, repo, id, path.join(temp, `index-${n}`), timeoutMs, pushAnyway[repo.path] ?? null, scan));
	} finally {
		await fs.rm(temp, {
			recursive: true,
			force: true
		}).catch(() => {});
	}
	const held = ready.filter((r) => r.held.length);
	if (held.length) return {
		held: held.flatMap((r) => r.held),
		commits: Object.fromEntries(held.map((r) => [r.path, r.commit])),
		unchecked: ready.flatMap((r) => r.unchecked)
	};
	const pushed = [];
	for (const r of ready) {
		const { git } = gitIn(run, r.dir, timeoutMs, r.path);
		const done = pushed.map((p) => p.path);
		try {
			const sent = await git([
				"-c",
				"push.followTags=false",
				"-c",
				"push.recurseSubmodules=no",
				"push",
				"--no-verify",
				"--no-follow-tags",
				"--recurse-submodules=no",
				"--porcelain",
				r.remote,
				`+${r.commit}:refs/heads/${r.branch}`
			]);
			if (sent.code !== 0) throw new HandoffGitError(/rejected|denied|declined/i.test(sent.stderr + sent.stdout) ? "rejected" : "failed", `git push ${r.remote} ${r.branch} in ${r.dir}: ${(sent.stderr || sent.stdout).trim()}`, r.path, done);
		} catch (err) {
			if (err instanceof HandoffGitError && !err.pushed.length && done.length) throw new HandoffGitError(err.kind, err.detail, err.repo, done);
			throw err;
		}
		const remote = withoutCredentials(r.url);
		pushed.push({
			path: r.path,
			remote: names ? await names.urlOf(remote) : remote,
			branch: r.branch,
			commit: r.commit
		});
	}
	return { repos: pushed };
}
async function commitIn(run, repo, id, index, timeoutMs, pushAnyway, scan) {
	const { path: at, dir, from, remote } = repo;
	const { git, must } = gitIn(run, dir, timeoutMs, at);
	const inFolder = (file) => at === "." ? file : `${at}/${file}`;
	const branch = repoBranch(id, repo);
	const head = await git([
		"rev-parse",
		"--verify",
		"-q",
		"HEAD"
	]);
	if (head.code !== 0) throw new HandoffGitError("no-commit", `${dir} has no commit yet`, at);
	const parent = head.stdout.trim();
	const fallback = (await git([
		"symbolic-ref",
		"--short",
		"-q",
		`refs/remotes/${remote}/HEAD`
	])).stdout.trim().replace(`${remote}/`, "");
	if (branch === from || branch === fallback) throw new HandoffGitError("failed", `${branch} is the current or the default branch of ${dir}, which a handoff never pushes`, at);
	const lfs = async (commit) => {
		if ((await git([
			"grep",
			"-q",
			"-I",
			"filter=lfs",
			commit,
			"--",
			".gitattributes",
			"**/.gitattributes"
		])).code === 0) throw new HandoffGitError("lfs", `${dir} uses Git LFS`, at);
	};
	const ready = (commit, held = [], unchecked = []) => ({
		...repo,
		branch,
		commit,
		held,
		unchecked
	});
	if (pushAnyway) {
		if ((await git([
			"cat-file",
			"-e",
			`${pushAnyway}^{commit}`
		])).code !== 0) throw new HandoffGitError("failed", `the held commit ${pushAnyway} is gone from ${dir}`, at);
		await lfs(pushAnyway);
		return ready(pushAnyway);
	}
	const copied = await copyIndex(path.resolve(dir, await must([
		"rev-parse",
		"--git-path",
		"index"
	])), index);
	const withIndex = { GIT_INDEX_FILE: index };
	if (!copied) await must(["read-tree", "HEAD"], "failed", withIndex);
	await must([
		"add",
		"-u",
		"--",
		":/"
	], "failed", withIndex);
	const tree = await must(["write-tree"], "failed", withIndex);
	let commit = parent;
	if (tree !== await must(["rev-parse", `${parent}^{tree}`])) {
		const named = (await git(["config", "user.email"])).code === 0;
		commit = await must([
			"-c",
			"commit.gpgSign=false",
			"commit-tree",
			"--no-gpg-sign",
			tree,
			"-p",
			parent,
			"-m",
			`WIP: Isoplan handoff ${id}\n\nThe tracked changes${from ? ` on ${from}` : ""}, handed over as they were.`
		], "failed", named ? void 0 : IDENTITY);
	}
	await lfs(commit);
	if (!scan) return ready(commit);
	const { lines, binary } = addedLines(await must([
		"log",
		"-p",
		"-U0",
		"--no-color",
		"--no-ext-diff",
		"--no-renames",
		"--diff-merges=first-parent",
		"--format=",
		commit,
		"--not",
		...remoteOwn(remote)
	]));
	const held = [];
	for (const [file, text] of lines) if (await scan(text)) held.push(inFolder(file));
	return ready(commit, held, binary.map(inFolder));
}
//#endregion
//#region src/runner/trunk-transcript.ts
function createTrunkTranscripts(projectsDir) {
	const transcripts = /* @__PURE__ */ new Map();
	async function transcriptOf(trunk) {
		const there = (file) => fs.stat(file).then(() => true, () => false);
		const known = transcripts.get(trunk);
		if (known && await there(known)) return known;
		const dirs = await fs.readdir(projectsDir, { withFileTypes: true }).catch(() => []);
		for (const d of dirs) {
			const file = path.join(projectsDir, d.name, `${trunk}.jsonl`);
			if (d.isDirectory() && await there(file)) return transcripts.set(trunk, file), file;
		}
		return null;
	}
	async function lastTurn(trunk) {
		const file = await transcriptOf(trunk);
		const lines = (file ? await fs.readFile(file, "utf8").catch(() => "") : "").split("\n");
		for (let i = lines.length - 1; i >= 0; i--) try {
			const e = JSON.parse(lines[i]);
			if ((e.type === "user" || e.type === "assistant") && typeof e.uuid === "string") return e.uuid;
		} catch {}
		return null;
	}
	async function onlyOurs(trunk, after, ours) {
		const file = await transcriptOf(trunk);
		const entries = (file ? await fs.readFile(file, "utf8").catch(() => "") : "").split("\n").flatMap((l) => {
			try {
				return [JSON.parse(l)];
			} catch {
				return [];
			}
		});
		const from = after === null ? 0 : entries.findIndex((e) => e.uuid === after) + 1;
		if (from === 0 && after !== null) return false;
		const wanted = new Set(ours.map((t) => t.trim()));
		return entries.slice(from).every((e) => {
			if (e.type !== "user" || e.isMeta === true || e.isSidechain === true) return true;
			const content = e.message?.content;
			const blocks = typeof content === "string" ? [{
				type: "text",
				text: content
			}] : Array.isArray(content) ? content : [];
			if (blocks.some((b) => b?.type === "tool_result")) return true;
			return wanted.has(blocks.map((b) => b?.type === "text" && typeof b.text === "string" ? b.text : "").join("").trim());
		});
	}
	return {
		transcriptOf,
		lastTurn,
		onlyOurs,
		forget: (trunk) => void transcripts.delete(trunk)
	};
}
//#endregion
//#region src/handoff/worked-in.ts
const EDIT_TOOLS = /* @__PURE__ */ new Set([
	"Edit",
	"Write",
	"NotebookEdit"
]);
const MAX_FOLDERS = 20;
/** The absolute paths of the files a transcript's lead edited, newest first. */
function editedFiles(transcript) {
	const files = [];
	const lines = transcript.split("\n");
	for (let i = lines.length - 1; i >= 0; i--) {
		const line = lines[i];
		if (!line.includes("\"tool_use\"")) continue;
		let ev;
		try {
			ev = JSON.parse(line);
		} catch {
			continue;
		}
		if (ev?.type !== "assistant" || ev.isSidechain === true || !Array.isArray(ev.message?.content)) continue;
		for (const c of [...ev.message.content].reverse()) {
			if (c?.type !== "tool_use" || typeof c.name !== "string" || !EDIT_TOOLS.has(c.name)) continue;
			const file = c.input?.file_path ?? c.input?.notebook_path;
			if (typeof file === "string" && path.isAbsolute(file)) files.push(file);
		}
	}
	return files;
}
/** The top of `dir`'s checkout and its repo's common dir, both absolute; null outside a repo. */
async function placeOf(run, dir, timeoutMs) {
	const r = await run([
		"rev-parse",
		"--show-toplevel",
		"--git-common-dir"
	], {
		cwd: dir,
		timeoutMs
	});
	const [top, common] = r.code === 0 && !r.timedOut ? r.stdout.trim().split(/\r?\n/) : [];
	return top && common ? {
		top,
		common: path.resolve(dir, common)
	} : null;
}
async function nearestFolder(p) {
	let dir = p;
	while (!await fs.stat(dir).then((s) => s.isDirectory(), () => false)) {
		const up = path.dirname(dir);
		if (up === dir) return null;
		dir = up;
	}
	return dir;
}
/** `cwd`, or the top of another worktree of its repo that the newest of `files` in that repo is in. */
async function workedIn(run, cwd, files, timeoutMs) {
	const here = files.length ? await placeOf(run, cwd, timeoutMs) : null;
	if (!here) return cwd;
	const looked = /* @__PURE__ */ new Set();
	for (const file of files) {
		const dir = await nearestFolder(path.dirname(file));
		if (!dir || looked.has(pathKey(dir))) continue;
		if (looked.size >= MAX_FOLDERS) break;
		looked.add(pathKey(dir));
		const there = await placeOf(run, dir, timeoutMs);
		if (!there || pathKey(there.common) !== pathKey(here.common)) continue;
		return pathKey(there.top) === pathKey(here.top) ? cwd : there.top;
	}
	return cwd;
}
/** The files Claude Code session `sessionId`'s lead edited, newest first, by its transcript; none without one. */
async function editedInTranscript(projectsDir, sessionId) {
	const transcript = sessionId ? await createTrunkTranscripts(projectsDir).transcriptOf(sessionId) : null;
	return editedFiles(transcript ? await fs.readFile(transcript, "utf8").catch(() => "") : "");
}
//#endregion
//#region src/handoff/claude-code-call.ts
const readText = (p) => fs.readFile(p, "utf8").catch(() => null);
async function claudeCodeCall(modDir, env = process.env) {
	const { dir: claudeDir, json: claudeJson } = claudePaths(env, os.homedir());
	const session = env.CLAUDE_CODE_SESSION_ID || null;
	const folder = await sessionFolder(claudeDir, env);
	const accountIn = (cwd) => accountOf({
		readText,
		run: nodeIo().run
	}, claudeJson, cwd);
	return {
		source: "claude-code",
		session,
		folder,
		editedFiles: () => editedInTranscript(path.join(claudeDir, "projects"), session),
		account: () => accountIn(folder),
		machineAccount: () => accountIn(os.homedir()),
		claudeDir,
		modDir,
		words: CLAUDE_CODE_WORDS,
		called: AS_A_SCRIPT,
		run: createRunGit(),
		officeTakes: async () => true
	};
}
//#endregion
//#region src/lead/text.ts
/** The office's floor, by its data-layer address: its http address, with `/`. */
function floorUrl(server) {
	const url = new URL(server);
	url.protocol = url.protocol === "wss:" ? "https:" : "http:";
	url.pathname = url.pathname.replace(/\/data-layer\/?$/, "") + "/";
	url.search = "";
	url.hash = "";
	return url.toString();
}
//#endregion
//#region src/usage/day.ts
/** The day it is here at `at`. */
function localDay(at) {
	const d = new Date(at);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
/** `days` days before `day` (after it, when negative). */
function daysBefore(day, days) {
	const [y, m, d] = day.split("-").map(Number);
	return new Date(Date.UTC(y, m - 1, d - days)).toISOString().slice(0, 10);
}
const isDay = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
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
//#region src/profile/counting.ts
/** Whether counting is stopped: whatever counts asks this before each pass, and before it writes. */
async function countingStopped(folder) {
	const files = profileFiles(folder);
	return await isThere(files.stopped) && !await isThere(files.account);
}
//#endregion
//#region src/profile/driven-sessions.ts
/** A count marks the sessions it finds here for good, so an older one has been counted, or its transcript is gone. */
const KEPT_DAYS = 90;
/** Session id (without `claude-code:`) to the day it was started. */
async function readDrivenSessions(folder) {
	const file = await readWhole(profileFiles(folder).drivenSessions);
	const sessions = file?.v === 1 && file.sessions && typeof file.sessions === "object" ? file.sessions : {};
	return Object.fromEntries(Object.entries(sessions).filter((e) => typeof e[1] === "string" && isDay(e[1])));
}
/** Records a session as its person starts it. Never rejects: a count must not get in a session's way. */
async function recordDrivenSession(folder, session, now = /* @__PURE__ */ new Date()) {
	const file = profileFiles(folder).drivenSessions;
	await changing(file, async () => {
		if (await countingStopped(folder)) return;
		const oldest = daysBefore(localDay(now), KEPT_DAYS);
		const kept = Object.entries(await readDrivenSessions(folder)).filter(([, day]) => day >= oldest);
		await writeWhole(file, {
			v: 1,
			sessions: {
				...Object.fromEntries(kept),
				[session.replace(/^claude-code:/, "")]: localDay(now)
			}
		});
	}).catch(() => {});
}
//#endregion
//#region src/profile/handovers.ts
const days = (value) => value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter((e) => typeof e[1] === "string" && isDay(e[1]))) : {};
async function readHandovers(folder) {
	const h = await readWhole(profileFiles(folder).handovers);
	return h?.v === 1 && typeof h.since === "string" && isDay(h.since) ? {
		v: 1,
		since: h.since,
		sent: days(h.sent),
		taken: days(h.taken)
	} : null;
}
async function change(folder, now, edit) {
	const file = profileFiles(folder).handovers;
	await changing(file, async () => {
		if (await countingStopped(folder)) return;
		const kept = await readHandovers(folder);
		const next = kept ?? {
			v: 1,
			since: localDay(now),
			sent: {},
			taken: {}
		};
		if (edit(next) || !kept) await writeWhole(file, next);
	});
}
/**
* Records that this computer sent or took a handover, once however often it is told of the same one.
* Never rejects: a count must not get in the way of a handover.
*/
async function recordHandover(folder, how, id, now = /* @__PURE__ */ new Date()) {
	await change(folder, now, (h) => {
		if (Object.hasOwn(h[how], id)) return false;
		h[how] = {
			...h[how],
			[id]: localDay(now)
		};
		return true;
	}).catch(() => {});
}
//#endregion
//#region src/profile/records.ts
function usageRecords(claudeDir, settings) {
	const folder = profileDir(claudeDir);
	const whenCounting = async (record) => {
		if ((await settings().catch(() => null))?.countUsage) await record();
	};
	return {
		handover: (how, id) => whenCounting(() => recordHandover(folder, how, id)),
		driven: (session) => whenCounting(() => recordDrivenSession(folder, session))
	};
}
//#endregion
//#region src/handoff/accepted-input.ts
/** A take code: the floor's eight letters and digits, with one dash in the middle or none. */
const TAKE_CODE = /^[A-HJ-NP-Z2-9]{4}-?[A-HJ-NP-Z2-9]{4}$/i;
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._@-]{0,79}$/u;
const HANDOFF_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** The name to hand over to; stops on one that isn't. */
function receiverName(given) {
	const to = (given ?? "").trim();
	if (!NAME.test(to)) stop(`"${to}" isn't a name to hand over to: use their name or account id, in letters, digits, spaces and . _ @ - only, or "me" for a new session of yours.`);
	return to;
}
/** Whether the name is "me": a new session of the person's own. */
const toSelf = (to) => /^(me|myself)$/i.test(to);
/** The id prepare gave the handoff; stops on one of another shape, and with `missing` when there is none. */
function handoffId(given, missing) {
	const id = given || stop(missing);
	if (!HANDOFF_ID.test(id)) stop(`"${id}" isn't a handoff id.`);
	return id;
}
//#endregion
//#region src/handoff/handed-over-text.ts
/**
* In the words of the coding agent it is said in. The receiver may use another one, which the sender
* can't know, so Codex's words give the take command for both.
*/
function handedOverText({ what, name, on, repo, page, code, notice, passOn, carryOn }, words = CLAUDE_CODE_WORDS) {
	const take = code && words.receiversTakeCommand(code);
	const offered = words.receiverIsOffered;
	const said = (...sentences) => sentences.filter(Boolean).join(" ");
	if (name === null) {
		const how = take ? `You take it with ${take} in your clone of ${repo}; ${offered}. You can also open ${page}.` : `Take it from a new session in ${repo}, or open ${page}.`;
		return said(`${what} to a new session of yours, on ${on}.`, carryOn, how);
	}
	if (!take) return said(`${what} to ${name}, on ${on}.`, notice ?? words.receiverWillSee(repo), passOn, carryOn, `${name} can take it from a new session in ${repo}, or open ${page}.`);
	const how = !notice?.includes(words.takeCommand(code)) && `${name} takes it with ${take} in their clone of ${repo}${notice ? "" : `; ${offered}, and the floor shows it`}.`;
	return said(`${what} to ${name}, on ${on}.`, notice, passOn, how, carryOn, `${name} can also open ${page}.`);
}
//#endregion
//#region src/handoff/out-dir.ts
/** The folder each prepare's own folder is in. */
const outRoot = (tmp = os.tmpdir(), uid = process.getuid?.()) => path.join(tmp, uid === void 0 ? "isoplan-handoffs" : `isoplan-handoffs-${uid}`);
/** Makes `root` when it isn't there, and returns it once it is a folder of this person's, readable by them alone; throws otherwise. */
async function ownedOutRoot(root = outRoot(), uid = process.getuid?.()) {
	await fs.mkdir(root, {
		recursive: true,
		mode: 448
	});
	const st = await fs.lstat(root);
	if (!st.isDirectory() || uid !== void 0 && st.uid !== uid) throw new Error(`${root} isn't a folder of yours, so nothing is written there: remove it, then run the hand-over again.`);
	if (uid !== void 0) await fs.chmod(root, 448);
	return root;
}
//#endregion
//#region src/handoff/prepare-folder.ts
const ABANDONED_MS = 864e5;
/** Where handoff `id`'s folder is, whether or not it has been made. */
const prepareFolder = (id) => path.join(outRoot(), id);
/** Where its task is kept. */
const taskFileOf = (id) => path.join(prepareFolder(id), "task.md");
/** Makes handoff `id`'s folder; stops when the folder it would be in isn't this person's own. */
async function makePrepareFolder(id) {
	const folder = path.join(await ownedOutRoot().catch((err) => stop(err.message)), id);
	await fs.mkdir(folder, { recursive: true });
	return folder;
}
const removePrepareFolder = (id) => fs.rm(prepareFolder(id), {
	recursive: true,
	force: true
}).catch(() => {});
/** Removes the folders of prepares that were never handed over, here and where earlier versions kept them. */
async function tidyPrepareFolders(claudeDir) {
	for (const root of [outRoot(), path.join(claudeDir, "isoplan", "handoffs", "out")]) for (const name of await fs.readdir(root).catch(() => [])) {
		const dir = path.join(root, name);
		const st = await fs.stat(dir).catch(() => null);
		if (st?.isDirectory() && Date.now() - st.mtimeMs > ABANDONED_MS) await fs.rm(dir, {
			recursive: true,
			force: true
		}).catch(() => {});
	}
}
/** Leaves the link that invites the receiver to the office in handoff `id`'s folder, readable by this person alone, and says where. */
async function keepInviteLink(id, invite) {
	const file = path.join(prepareFolder(id), "invite-link.txt");
	await ownedOutRoot();
	await fs.mkdir(prepareFolder(id), { recursive: true });
	await fs.writeFile(file, `${invite}\n`, { mode: 384 });
	return file;
}
//#endregion
//#region src/runner/prompts.ts
async function loadPrompts(dir) {
	const read = async (name) => (await fs.readFile(path.join(dir, name), "utf8")).trim();
	return {
		instructions: await read("instructions.md"),
		question: await read("question.md"),
		brief: await read("brief.md"),
		spinOff: await read("spin-off.md")
	};
}
/** `template` with each {{key}} replaced by its value; an unknown key is left as it is. */
function fill(template, values) {
	return template.replace(/\{\{(\w+)\}\}/g, (whole, key) => Object.hasOwn(values, key) ? values[key] : whole);
}
//#endregion
//#region src/handoff/prepare-handover.ts
/** What a hand-over from the session would take, prepared by git (git.ts): the checkout, and its repos. */
async function whatGoes(call, server) {
	const s = await settingsOf(call);
	const timeoutMs = s.gitTimeoutSeconds * 1e3;
	const work = await workedIn(call.run, call.folder, await call.editedFiles(), timeoutMs);
	return {
		work,
		prepared: await prepare(call.run, work, timeoutMs, s.repoSearchDepth, void 0, await takesHere(call, server)).catch((err) => stop(err instanceof HandoffGitError ? `Can't hand over from here: ${gitFailed(err)}.` : String(err)))
	};
}
async function prepareHandover(call, asked) {
	const to = receiverName(asked.to);
	await tidyPrepareFolders(call.claudeDir);
	const { office, several } = await officeHere(call, asked.office);
	const { work, prepared } = await whatGoes(call, office.server);
	const id = newHandoffId();
	const folder = await makePrepareFolder(id);
	const prompts = await loadPrompts(path.join(call.modDir, "prompts"));
	const values = {
		to: toSelf(to) ? call.words.ownNewSession : to,
		untracked: untrackedLine(prepared.files)
	};
	const taskFile = taskFileOf(id);
	if (asked.spinOff && asked.task) await fs.writeFile(taskFile, asked.task, { mode: 384 });
	const request = asked.spinOff ? fill(prompts.spinOff, {
		...values,
		task: asked.task || `The task as written in ${taskFile}.`
	}) : fill(prompts.brief, values);
	return {
		id,
		to,
		office,
		several,
		folder,
		prepared,
		elsewhere: work !== call.folder,
		request
	};
}
//#endregion
//#region src/handoff/push-anyway.ts
function pushAnywayOf(given, called) {
	const out = {};
	for (const value of given) {
		const at = value.lastIndexOf("=");
		const [repo, commit] = at >= 0 ? [value.slice(0, at), value.slice(at + 1)] : [".", value];
		if (!repo || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(commit)) stop(called.pushAnywayTakes);
		out[repo] = commit;
	}
	return out;
}
//#endregion
//#region src/handoff/hand-over.ts
async function handOver(call, asked) {
	const { called } = call;
	const id = handoffId(asked.id, called.missingId);
	const to = receiverName(asked.to);
	const pushAnyway = pushAnywayOf(asked.pushAnyway, called);
	const { title, summary, brief: written, at: briefAt } = await asked.written.brief(to);
	const spunOff = await asked.written.task(id);
	const task = spunOff?.task;
	const timeoutMs = (await settingsOf(call)).gitTimeoutSeconds * 1e3;
	const { office, home } = await officeHere(call, asked.office);
	const { work, prepared } = await whatGoes(call, office.server);
	const { from, files, repos, left } = prepared;
	const unknown = Object.keys(pushAnyway).filter((repo) => !repos.some((r) => r.path === repo));
	if (unknown.length) stop(`${called.pushAnyway} names ${unknown.map((r) => r === "." ? "this folder's own repo" : r).join(", ")}, which this doesn't hand over (it hands over ${repos.map((r) => r.path).join(", ")}). Nothing was pushed.`);
	const branch = handoffBranch(id);
	const brief = `${written}\n\n${handoffNote({
		branch,
		from,
		files,
		at: /* @__PURE__ */ new Date(),
		repos,
		left
	})}`;
	const patterns = await patternsOf(call);
	const secretIn = (what, text, at) => {
		const matched = scan(text, patterns);
		if (matched) stop(`The ${what} wasn't sent: it matches the secret pattern "${matched}". Take that out of ${at} and ${called.handOverAgain}.`);
	};
	secretIn("brief", `${title}\n${summary}\n\n${brief}`, briefAt);
	if (spunOff) secretIn("task", spunOff.task, spunOff.at);
	const { link, answer: ready } = await exchange(call, office.server, {
		type: "hand-over-check",
		v: 1,
		to,
		handoff: id,
		...task ? { task } : {}
	}, (m) => m.type === "hand-over-ready" && m.handoff === id, "Nothing was pushed. ", home);
	try {
		if (ready.type === "error") stop(`Nothing was pushed. ${said(ready)}`);
		const pushed = await pushHandoff(call.run, work, id, timeoutMs, {
			scan: async (text) => scan(text, patterns),
			pushAnyway,
			prepared,
			names: cachedRemoteNames(call.claudeDir)
		}).catch((err) => stop(err instanceof HandoffGitError ? `The handoff wasn't sent: ${gitFailed(err)}.${err.pushed.length ? ` ${starting(called.handOverAgainWithId(id))} once that is fixed: it pushes the rest.` : ""}\n${err.detail}` : String(err)));
		if ("held" in pushed) {
			const unchecked = pushed.unchecked.length ? ` These files couldn't be checked (binary): ${pushed.unchecked.join(", ")}.` : "";
			const commits = Object.entries(pushed.commits).map(([repo, commit]) => repo === "." ? commit : `${repo}=${commit}`);
			stop(`Nothing was pushed: the lines the push would send to ${pushed.held.join(", ")} match a secret pattern.${unchecked} Take the secrets out, or, if they aren't any, ${called.pushTheseAnyway(commits, Object.keys(pushAnyway).length > 0)}.`);
		}
		const { repos: sent } = pushed;
		link.send({
			type: "hand-over",
			v: 1,
			to,
			handoff: {
				id,
				brief,
				title,
				summary,
				repos: sent,
				...task ? { task } : {}
			}
		});
		const answer = await link.next((m) => m.type === "handed-over" && m.handoff === id, ANSWER_MS);
		const pushedBranches = sent.map((r) => r.path === "." ? r.branch : `${r.branch} in ${r.path}`).join(", ");
		if (answer.type === "error") return stop(`${said(answer)}\nPushed: ${pushedBranches}. ${starting(called.handOverAgain)} with the same id once that is fixed.`);
		await usageRecords(call.claudeDir, () => configOf(call)).handover("sent", id);
		await asked.written.sent(id);
		const inRepos = sent.some((r) => r.path !== ".") ? ` in ${sent.map((r) => r.branch === branch ? r.path : `${r.path} (as ${r.branch})`).join(", ")}` : "";
		const { notice, invite } = answer;
		const name = toSelf(to) ? null : answer.to.name || answer.to.id;
		const code = answer.code && TAKE_CODE.test(answer.code) ? answer.code : null;
		const page = `${floorUrl(office.server)}handover?${new URLSearchParams({ id })}`;
		const passOn = name !== null && invite ? `The link to join the office is in ${await keepInviteLink(id, invite)}: open that file and send it to ${name} yourself.` : void 0;
		const what = task ? "Spun off, with its new task," : "Handed over";
		const carryOn = task ? "This session carries on with its own work." : void 0;
		return {
			id,
			name,
			code,
			page,
			text: handedOverText({
				what,
				name,
				on: `${branch}${inRepos}`,
				repo: home.name,
				page,
				code,
				notice,
				passOn,
				carryOn
			}, call.words)
		};
	} finally {
		await link.close();
	}
}
//#endregion
//#region src/handoff/prepared-text.ts
/** Its branch and repos, and what is left out. */
function whatGoesLines({ id, prepared, elsewhere }) {
	const repos = prepared.repos.filter((r) => r.path !== ".").length ? [`Repos, by path in this folder: ${prepared.repos.map((r) => `${r.path} (${repoBranch(id, r)}${r.from ? `, from ${r.from}` : ""})`).join(", ")}`] : [];
	const left = prepared.left.length ? [`Left out: ${prepared.left.map((l) => `${l.path} (${l.why})`).join("; ")}`] : [];
	if (prepared.notInOffice.length) left.push(`Left out, not in the office (named here only, never sent): ${prepared.notInOffice.join(", ")}`);
	return [
		`Branch: ${handoffBranch(id)}, ${prepared.from ? `made from ${prepared.from} in` : "made in"} ${prepared.toplevel}${elsewhere ? ", where this session last edited a file" : ""}`,
		...repos,
		...left
	];
}
const officeLine = ({ office, several }, called) => several ? [`Office: ${office.label} (${called.passOffice(office.label)})`] : [];
/** For the script: with the brief's file, and a spin-off's task file. */
function preparedForFiles(p, spinOff, called) {
	const task = spinOff ? [`Task file: ${path.join(p.folder, "task.md")} (write the new task there first, as it was given)`] : [];
	return [
		`Handoff id: ${p.id}`,
		`Brief file: ${path.join(p.folder, "brief.md")}`,
		...task,
		...officeLine(p, called),
		...whatGoesLines(p),
		"",
		p.request
	].join("\n");
}
[
	"$ErrorActionPreference = 'Stop'",
	"Add-Type -AssemblyName System.Windows.Forms, System.Drawing",
	...[`Add-Type -Namespace IsoplanWin -Name User32 -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);'`, "$first = New-Object System.Windows.Forms.Form; [void][IsoplanWin.User32]::ShowWindow($first.Handle, 0); $first.Dispose()"],
	"[System.Windows.Forms.Application]::EnableVisualStyles()",
	"$f = New-Object System.Windows.Forms.Form",
	"$f.Text = $env:ISOPLAN_DIALOG_TITLE",
	"$f.FormBorderStyle = 'FixedDialog'; $f.MaximizeBox = $false; $f.MinimizeBox = $false; $f.StartPosition = 'CenterScreen'; $f.TopMost = $true",
	"$f.AutoSize = $true; $f.AutoSizeMode = 'GrowAndShrink'; $f.Padding = New-Object System.Windows.Forms.Padding 16",
	"$layout = New-Object System.Windows.Forms.FlowLayoutPanel; $layout.FlowDirection = 'TopDown'; $layout.AutoSize = $true; $layout.AutoSizeMode = 'GrowAndShrink'",
	"$label = New-Object System.Windows.Forms.Label; $label.Text = $env:ISOPLAN_DIALOG_TEXT; $label.UseMnemonic = $false; $label.AutoSize = $true; $label.MaximumSize = New-Object System.Drawing.Size 480, 0",
	"$row = New-Object System.Windows.Forms.FlowLayoutPanel; $row.FlowDirection = 'RightToLeft'; $row.AutoSize = $true; $row.Anchor = 'Right'",
	"$cancel = New-Object System.Windows.Forms.Button; $cancel.Text = 'Cancel'; $cancel.UseMnemonic = $false; $cancel.AutoSize = $true; $cancel.DialogResult = 'Cancel'",
	"$connect = New-Object System.Windows.Forms.Button; $connect.Text = 'Connect'; $connect.UseMnemonic = $false; $connect.AutoSize = $true; $connect.DialogResult = 'OK'",
	"$row.Controls.AddRange(@($cancel, $connect)); $layout.Controls.AddRange(@($label, $row)); $f.Controls.Add($layout)",
	"$f.AcceptButton = $cancel; $f.CancelButton = $cancel",
	`$timer = New-Object System.Windows.Forms.Timer; $timer.Interval = 300000; $timer.Add_Tick({ $f.DialogResult = 'Cancel'; $f.Close() })`,
	"$f.Add_Shown({ $f.Activate(); $cancel.Focus(); $timer.Start() })",
	"$r = $f.ShowDialog(); $timer.Stop()",
	"if ($r -eq [System.Windows.Forms.DialogResult]::OK) { exit 0 } else { exit 2 }"
].join("\n");
const LOCK_FRESH_MS = 9e4;
/** The same for a holder whose passes `streamSeconds` makes slower: a pass may wait that long, and a slow office's list as long again. */
const lockFreshMs = (config) => Math.max(LOCK_FRESH_MS, 6 * config.streamSeconds * 1e3);
//#endregion
//#region src/handoff/in-use.ts
/** Whether a live session other than `session` has its folder in the working tree whose top is `top`. */
async function inUseByAnother(run, claudeDir, session, top, freshMs, timeoutMs, now = Date.now(), isAlive = alive) {
	const dir = path.join(claudeDir, "isoplan", "live");
	for (const name of await fs.readdir(dir).catch(() => [])) {
		const id = /^([\w-]+)\.json$/.exec(name)?.[1];
		if (!id || id === session) continue;
		const lock = await readLock(path.join(dir, name));
		const cwd = lock?.extra.cwd;
		if (!lock?.pid || !isAlive(lock.pid) || now - lock.mtimeMs >= freshMs || typeof cwd !== "string") continue;
		const there = await run(["rev-parse", "--show-toplevel"], {
			cwd,
			timeoutMs
		});
		if (there.code === 0 && pathKey(there.stdout.trim()) === pathKey(top)) return true;
	}
	return false;
}
/**
* The top of the folder's own repo, when a take in `cwd` should leave it be and work in a worktree
* beside it: the handover checks that repo out (`repos` says so, or doesn't say), and another live
* session works in it. Null otherwise.
*/
async function sharedTree(run, claudeDir, session, cwd, repos, freshMs, timeoutMs) {
	if (repos && !repos.some((r) => r.path === ".")) return null;
	const top = await run(["rev-parse", "--show-toplevel"], {
		cwd,
		timeoutMs
	});
	if (top.code !== 0) return null;
	const at = top.stdout.trim();
	return await inUseByAnother(run, claudeDir, session, at, freshMs, timeoutMs) ? path.resolve(at) : null;
}
//#endregion
//#region src/handoff/room-of-code.ts
/**
* The project of the room `code` takes into (POST <server>/handoff-room), which the take says hello
* from: whatever folder the session is in, its own id isn't sent, and the session joins that room
* (#91); and the repos the handover checks out, when the office says (isoplan-app#466); or what the
* office said when it doesn't know the code.
*/
async function roomOf(call, office, code) {
	const without = await notTaken(call, office);
	if (without) return { unknown: without };
	const { server } = office;
	let token;
	try {
		token = await (await pairingWith(call, server)).token(false);
	} catch (err) {
		return { unknown: err instanceof PairingRefused ? err.message : String(err) };
	}
	const answer = await postAs(server, "/handoff-room", token, {
		code,
		account: (await call.account()).id
	});
	if (!answer) return { unknown: `The office server at ${server} couldn't be reached.` };
	if (answer.status === 401) return { unknown: call.words.handoverNotPaired };
	if (answer.status !== 200 || typeof answer.body.project !== "string") return { unknown: refusedText(answer) };
	const repos = HandoffRepoSchema.pick({
		path: true,
		remote: true
	}).array().safeParse(answer.body.repos);
	return {
		project: answer.body.project,
		...repos.success && { repos: repos.data }
	};
}
/** The office and room `code` takes into, of the offices config.json names or the one picked; stops when none knows it, or the one that does doesn't take its repo here. */
async function roomOfCode(call, code, { offices, picked }) {
	const config = await configOf(call);
	const looked = /* @__PURE__ */ new Map();
	const room = await findRoom(offices, picked, code, {
		ask: async (o, c) => {
			const answer = await roomOf(call, o, c);
			if ("project" in answer) looked.set(o, answer.repos);
			return answer;
		},
		takes: async (o, project) => !!(await cachedRepos(approvedPath(call.claudeDir, o.server), o.server, config.approvedMaxAgeMinutes * 6e4))?.has(project.toLowerCase()),
		label: (o) => o.label
	}, listReadAgain(call.source));
	return "refused" in room ? stop(room.refused) : {
		...room,
		repos: looked.get(room.office)
	};
}
//#endregion
//#region src/handoff/take.ts
/** The repo's own labelled settings file, at its top. */
const REPO_CONFIG = "isoplan.json";
/** The handoff's folder on this machine: its brief, launcher and setup log. */
const handoffDir = (claudeDir, id) => path.join(claudeDir, "isoplan", "handoffs", id);
async function remoteFor(remotes, remote, names) {
	for (const r of remotes ?? []) for (const url of r.urls) if (await sameRepo(url, remote, names)) return r;
}
const tail = (text) => (text.length > 2e3 ? "…" + text.slice(-2e3) : text).trim();
/** `worktreeSetup` from isoplan.json's text, for this platform: null when it names no command here. Throws when malformed. */
function parseSetup(text, platform, defaultTimeoutMs) {
	const setup = JSON.parse(text)?.worktreeSetup;
	if (setup === void 0) return null;
	if (!setup || typeof setup !== "object") throw new Error(`"worktreeSetup" in ${REPO_CONFIG} must be an object`);
	const key = platform === "win32" ? "windows" : platform === "darwin" ? "mac" : "linux";
	const c = setup.command;
	const command = c && typeof c === "object" ? c[key] : c;
	if (command !== void 0 && (typeof command !== "string" || !command.trim())) throw new Error(`"worktreeSetup.command" in ${REPO_CONFIG} must be a command, or { "windows", "mac" } commands`);
	const t = setup.timeoutMinutes;
	if (t !== void 0 && !(typeof t === "number" && Number.isFinite(t) && t > 0)) throw new Error(`"worktreeSetup.timeoutMinutes" in ${REPO_CONFIG} must be a number of minutes above 0`);
	return command ? {
		command,
		timeoutMs: typeof t === "number" ? t * 6e4 : defaultTimeoutMs
	} : null;
}
/**
* isoplan.json from the remote's default branch, as this clone knows it, and never from any other
* branch. The default branch is `<remote>/HEAD`, else what the remote says its HEAD is; the branch
* is fetched so the file is current. `problem` says why it couldn't be read; `text` is null when
* the default branch has no isoplan.json.
*/
async function readSetupFile(run, clone, timeoutMs) {
	const git = (args) => run(args, {
		cwd: clone.dir,
		timeoutMs
	});
	let branch = (await git([
		"symbolic-ref",
		"-q",
		"--short",
		`refs/remotes/${clone.remote}/HEAD`
	])).stdout.trim().replace(`${clone.remote}/`, "");
	if (!branch) {
		const said = await git([
			"ls-remote",
			"--symref",
			clone.remote,
			"HEAD"
		]);
		branch = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(said.stdout)?.[1] ?? "";
	}
	if (!branch) return {
		text: null,
		problem: `Setup was skipped: ${clone.remote}'s default branch couldn't be told, so ${REPO_CONFIG} couldn't be read from it.`
	};
	const fetched = await git([
		"fetch",
		"-q",
		clone.remote,
		`+refs/heads/${branch}:refs/remotes/${clone.remote}/${branch}`
	]);
	if (fetched.code !== 0) return {
		text: null,
		problem: `Setup was skipped: ${clone.remote}/${branch} couldn't be fetched to read ${REPO_CONFIG}:\n${fetched.stderr}`
	};
	const shown = await git(["show", `refs/remotes/${clone.remote}/${branch}:${REPO_CONFIG}`]);
	return {
		text: shown.code === 0 ? shown.stdout : null,
		problem: null
	};
}
/** The setup command isoplan.json on the remote's default branch names for this platform, or null; never throws. */
async function setupCommand(run, clone, platform, timeoutMs) {
	const { text } = await readSetupFile(run, clone, timeoutMs);
	try {
		return text === null ? null : parseSetup(text, platform, 0)?.command ?? null;
	} catch {
		return null;
	}
}
/** The commits this machine took of a handoff before, which a re-take may move past. */
async function takenBefore(folder) {
	try {
		const { commits } = JSON.parse(await fs.readFile(path.join(folder, "taken.json"), "utf8"));
		return Array.isArray(commits) ? commits.filter((c) => typeof c === "string" && /^[0-9a-f]{40,64}$/.test(c)) : [];
	} catch {
		return [];
	}
}
async function recordTaken(folder, commit) {
	const commits = [.../* @__PURE__ */ new Set([...await takenBefore(folder), commit])].slice(-50);
	await fs.mkdir(folder, { recursive: true });
	await fs.writeFile(path.join(folder, "taken.json"), JSON.stringify({
		about: "The commits of this handoff taken on this machine, which a later take may replace.",
		commits
	}, null, 2) + "\n");
}
const emptyHooks = /* @__PURE__ */ new Map();
const noHooks = async () => {
	const dir = path.join(claudePaths(process.env, os.homedir()).dir, "isoplan", "no-hooks");
	let made = emptyHooks.get(dir);
	if (!made) emptyHooks.set(dir, made = fs.mkdir(dir, { recursive: true }).then(() => dir));
	return ["-c", `core.hooksPath=${await made}`];
};
/**
* How many commits `ref` has that neither the new tip nor any commit this machine took of the
* handoff before (`exempt`, which a new hand-over replaces) has: the receiver's own work. Null when
* git can't say.
*/
async function ahead(run, cwd, tip, exempt, ref, timeoutMs) {
	const known = [];
	for (const c of exempt) if ((await run([
		"cat-file",
		"-e",
		`${c}^{commit}`
	], {
		cwd,
		timeoutMs
	})).code === 0) known.push(c);
	const r = await run([
		"rev-list",
		"--count",
		ref,
		"--not",
		tip,
		...known
	], {
		cwd,
		timeoutMs
	});
	return r.code === 0 ? Number(r.stdout.trim()) : null;
}
/** What a ref points at now, or null. */
async function resolved(run, cwd, ref, timeoutMs) {
	const r = await run([
		"rev-parse",
		"--verify",
		"-q",
		ref
	], {
		cwd,
		timeoutMs
	});
	return r.code === 0 ? r.stdout.trim() : null;
}
/**
* Why /isoplan:take changes nothing in `cwd` (isoplan-app#466): the repo it is in has uncommitted
* changes to tracked files. Untracked files don't count: switching branches leaves them be. Null
* when it has none, or `cwd` isn't in a repo. For an office that doesn't say which repos the
* handover checks out; uncommittedFor when it does.
*/
async function uncommittedHere(run, cwd, timeoutMs) {
	return uncommittedIn(run, cwd, timeoutMs, false);
}
/**
* Why /isoplan:take changes nothing in `cwd` (isoplan-app#466): a repo the handover checks out
* there (checkoutHere) has uncommitted changes to tracked files: the folder's own repo, when the
* handover has one, and each of its repos under the folder that is there already. Changes in any
* other repo, the folder's own included when the handover doesn't check it out, don't count, nor do
* untracked files. Asked once the code is looked up, before anything changes and before the office
* marks the code used, so the handover still waits.
*/
async function uncommittedFor(run, cwd, repos, timeoutMs, names = null) {
	const subs = repos.filter((r) => r.path !== ".");
	const { at, base } = await takeFolder(run, cwd, subs, timeoutMs, names);
	if (repos.some((r) => r.path === ".") && at) {
		const own = await uncommittedIn(run, base, timeoutMs, false);
		if (own) return own;
	}
	for (const sub of subs) {
		if (badPath(sub.path)) continue;
		const why = await uncommittedIn(run, path.join(base, sub.path), timeoutMs, true);
		if (why) return why;
	}
	return null;
}
/**
* Why /isoplan:take won't take the handover in `cwd` (isoplan-app#466): the session's folder isn't
* where the handover's repos are, so checkoutHere could check nothing out there. A handover of one
* repo needs `cwd` in a clone of it, by its remote; one of repos under a folder needs `cwd` in one of
* them, in the folder that holds them, or in a folder that is in no repo, where the missing ones are
* cloned. Asked once the code is looked up, before the office is told anything, so a take in the wrong
* folder doesn't use the handover up: it still waits, under the same code. `repo` is the handover's
* repo by its short name, and `code` the take code, for the person to run it again in the right place,
* in the coding agent `words` are for.
*/
async function notItsFolder(run, cwd, repos, timeoutMs, { repo, code, names = null, words = CLAUDE_CODE_WORDS }) {
	const own = repos.find((r) => r.path === ".");
	const subs = repos.filter((r) => r.path !== ".");
	const { at, inside, base } = await takeFolder(run, cwd, subs, timeoutMs, names);
	const again = `run ${words.takeCommand(code)} there`;
	if (own) {
		if (at && await remoteFor(await remotesOf(run, base, timeoutMs), own.remote, names)) return null;
		return `This handover is in ${repo}, and this session's folder isn't a clone of it, so nothing was taken: the handover still waits for you. Open ${words.name} in your clone of ${repo} and ${again}. If you have no clone of it yet, clone ${own.remote} first.`;
	}
	if (!at || inside) return null;
	return `This handover is of the repos ${subs.map((r) => r.path).join(", ")} in one folder, and this session is in another repo, at ${at}, so nothing was taken: the handover still waits for you. Open ${words.name} in the folder that holds those repos, or in an empty one to clone them, and ${again}.`;
}
async function uncommittedIn(run, dir, timeoutMs, own) {
	if (!await fs.stat(dir).then((s) => s.isDirectory(), () => false)) return null;
	const top = await run(["rev-parse", "--show-toplevel"], {
		cwd: dir,
		timeoutMs
	});
	if (top.code !== 0 || own && pathKey(top.stdout.trim()) !== pathKey(dir)) return null;
	const status = await run([
		"status",
		"--porcelain",
		"--untracked-files=no"
	], {
		cwd: dir,
		timeoutMs
	});
	if (status.code !== 0) return `git status failed in ${top.stdout.trim()}, so the handover wasn't taken: ${tail(status.stderr)}`;
	if (!status.stdout.trim()) return null;
	return `${top.stdout.trim()} has uncommitted changes to tracked files, so the handover wasn't taken and nothing was changed. Commit or stash them first, then take it again.`;
}
async function takeFolder(run, cwd, subs, timeoutMs, names) {
	const top = await run(["rev-parse", "--show-toplevel"], {
		cwd,
		timeoutMs
	});
	const at = top.code === 0 ? top.stdout.trim() : null;
	let inside;
	for (const sub of at ? subs : []) {
		if (pathKey(path.join(aboveOf(at, sub.path), sub.path)) !== pathKey(at)) continue;
		if (await remoteFor(await remotesOf(run, at, timeoutMs), sub.remote, names)) inside = sub;
	}
	return {
		at,
		inside,
		base: inside ? aboveOf(at, inside.path) : at ?? cwd
	};
}
/**
* The shortcut's checkout (/isoplan:take): the handoff's branch in the session's own folder, fetched
* from the remote there that is the handoff's, with the repo's hooks off. A folder with uncommitted
* changes to tracked files is left as it is, rather than carrying them over. A local branch of that
* name moves to the fetched tip, unless it has commits that are neither in the tip nor ones this
* machine took of the handoff before (recorded in `folder`), which would be lost: then it is left as
* it is. The repos under the folder (#56) follow, each at its path in the folder, cloned where
* missing, as on the floor; they are left alone when the folder's own repo fails. The folder is the
* session's repo's top, or the session's folder for a handoff from a plain folder; a session in one
* of the handoff's repos under the folder works from the folder above it, and a plain folder's
* handoff isn't taken inside some other repo. No setup script runs: the person, or their harness,
* set up this folder. `beside`, when another session works in the folder's repo (in-use.ts), leaves
* that repo as it is, uncommitted changes and all: the handoff's branch goes in a worktree beside
* it, made or moved as on the floor, and the repos under the folder are laid out in that worktree
* (isoplan-app#526). Returns the failed steps, each with the end of git's output and the repo it
* was in when that is one under the folder, the folder's own repo's remote name, and the folder the
* work is in now.
*/
async function checkoutHere(run, cwd, handoff, folder, timeoutMs, { cloneFrom = onTheWire, names = null, beside = false } = {}) {
	const repo = handoff.repos.find((r) => r.path === ".");
	const subs = byDepth(handoff.repos.filter((r) => r.path !== "."));
	const { at, inside, base: folderBase } = await takeFolder(run, cwd, subs, timeoutMs, names);
	let base = folderBase;
	const refused = (output, remote = null) => ({
		failures: [{
			step: "checkout",
			output: tail(output)
		}],
		remote,
		dir: at ?? cwd
	});
	let remote = null;
	if (repo) {
		const own = !at ? {
			error: `${cwd} isn't in a git repo.`,
			remote: null
		} : beside ? await worktreeBeside(run, base, repo, handoff.id, folder, timeoutMs, names) : await checkoutIn(run, base, repo, repo.branch, folder, timeoutMs, names);
		if (own.error) return refused(own.error, own.remote);
		remote = own.remote;
		if ("dir" in own && typeof own.dir === "string") base = own.dir;
	} else if (at && !inside) return refused(`${cwd} is inside the repo at ${at}, which isn't one of this handoff's repos (${subs.map((r) => r.path).join(", ")}), so nothing was cloned into it. Take it from the folder that holds them, or an empty one.`);
	const failures = [];
	for (const sub of subs) {
		const failed = await repoAt(run, base, sub, folder, timeoutMs, cloneFrom, names);
		if (failed) failures.push({
			step: failed.step,
			repo: sub.path,
			output: tail(failed.error)
		});
	}
	return {
		failures,
		remote,
		dir: base
	};
}
async function checkoutIn(run, cwd, repo, branch, folder, timeoutMs, names) {
	const git = (args) => run(args, {
		cwd,
		timeoutMs
	});
	const checkout = (args) => run(args, {
		cwd,
		timeoutMs,
		env: NO_LFS
	});
	const remotes = await remotesOf(run, cwd, timeoutMs);
	const failed = (error, remote = null) => ({
		error,
		remote
	});
	if (!remotes) return failed(`${cwd} isn't in a git repo.`);
	const name = (await remoteFor(remotes, repo.remote, names))?.name;
	if (!name) return failed(`No remote of the repo in ${cwd} is ${repo.remote}, the repo the handoff was pushed to.`);
	if ((await git([
		"status",
		"--porcelain",
		"--untracked-files=no"
	])).stdout.trim()) return failed(`${cwd} has uncommitted changes to tracked files, so the handoff's branch wasn't checked out over them. Commit or stash them, then take it again.`, name);
	const tip = `refs/remotes/${name}/${branch}`;
	const fetched = await git([
		"fetch",
		name,
		`+refs/heads/${branch}:${tip}`
	]);
	if (fetched.code !== 0) return failed(`git fetch ${name} ${branch}: ${fetched.stderr}`, name);
	const hooksOff = await noHooks();
	const ok = async () => {
		await recordTaken(folder, await resolved(run, cwd, "HEAD", timeoutMs) ?? repo.commit);
		return {
			error: null,
			remote: name
		};
	};
	if ((await git([
		"rev-parse",
		"--verify",
		"-q",
		`refs/heads/${branch}`
	])).code !== 0) {
		const switched = await checkout([
			...hooksOff,
			"switch",
			"--track",
			"-c",
			branch,
			`${name}/${branch}`
		]);
		return switched.code === 0 ? ok() : failed(`git switch ${branch}: ${switched.stderr}`, name);
	}
	const extra = await ahead(run, cwd, tip, await takenBefore(folder), `refs/heads/${branch}`, timeoutMs);
	if (extra !== 0) return failed(`The local branch ${branch} has ${extra ?? "some"} commit(s) that aren't in the handoff as handed over now, so it was left as it is. Merge or rebase them onto ${name}/${branch} yourself.`, name);
	const switched = await checkout([
		...hooksOff,
		"switch",
		branch
	]);
	if (switched.code !== 0) return failed(`git switch ${branch}: ${switched.stderr}`, name);
	const moved = await checkout([
		...hooksOff,
		"reset",
		"-q",
		"--keep",
		tip
	]);
	return moved.code === 0 ? ok() : failed(`${branch} couldn't be moved to the handoff as handed over now:\n${moved.stderr}`, name);
}
async function worktreeBeside(run, cwd, repo, id, folder, timeoutMs, names) {
	const remotes = await remotesOf(run, cwd, timeoutMs);
	if (!remotes) return {
		error: `${cwd} isn't in a git repo.`,
		remote: null
	};
	const name = (await remoteFor(remotes, repo.remote, names))?.name;
	if (!name) return {
		error: `No remote of the repo in ${cwd} is ${repo.remote}, the repo the handoff was pushed to.`,
		remote: null
	};
	const fetched = await run([
		"fetch",
		name,
		`+refs/heads/${repo.branch}:refs/remotes/${name}/${repo.branch}`
	], {
		cwd,
		timeoutMs
	});
	if (fetched.code !== 0) return {
		error: `git fetch ${name} ${repo.branch}: ${fetched.stderr}`,
		remote: name
	};
	const made = await worktreeFor(run, cwd, name, repo.branch, id, await takenBefore(folder), timeoutMs, await worktreeOn(run, cwd, repo.branch, timeoutMs));
	if (typeof made !== "string") return {
		error: made.error,
		remote: name
	};
	await recordTaken(folder, await resolved(run, made, "HEAD", timeoutMs) ?? repo.commit);
	return {
		error: null,
		remote: name,
		dir: path.resolve(made)
	};
}
const byDepth = (repos) => [...repos].sort((a, b) => a.path.split("/").length - b.path.split("/").length);
const aboveOf = (at, p) => path.resolve(at, ...p.split("/").map(() => ".."));
/**
* Whether a missing repo may be cloned from `remote`: https, ssh or scp-style (host:path) only, so
* a handoff never points git at a local path, a file:// URL or a \\server share on this machine.
*/
function onTheWire(remote) {
	const url = /^([a-z][a-z0-9+.-]*):\/\//i.exec(remote);
	if (url) return [
		"https",
		"ssh",
		"git+ssh",
		"ssh+git"
	].includes(url[1].toLowerCase());
	const scp = /^([^/\\]*):/.exec(remote);
	return !!scp && scp[1].length > 1 && !remote.startsWith("\\");
}
const realpathNative = promisify(realpath.native);
const NO_LFS = { GIT_LFS_SKIP_SMUDGE: "1" };
function badPath(p) {
	const parts = p.split(/[\\/]/);
	if (parts.some(isGitFolder)) return `${p} is inside a .git folder`;
	if (p.includes(":")) return `${p} has a colon in it, which Windows reads as a drive or a file's stream`;
	if (path.isAbsolute(p) || parts.some((part) => part === "" || part === "." || part === "..")) return `${p} isn't a path of named folders inside the folder`;
	return null;
}
/**
* A repo under the folder (#56) on its handoff branch at its path in `base`: switched where a clone
* of it is there, cloned where there is nothing or an empty folder, from a remote `cloneFrom`
* allows, with Git LFS's download off (a handoff never carries LFS files). The failed step,
* `clone` when git clone failed and `checkout` otherwise, with its error; else null.
*/
async function repoAt(run, base, repo, folder, timeoutMs, cloneFrom, names) {
	const refused = (error) => ({
		step: "checkout",
		error
	});
	const bad = badPath(repo.path);
	if (bad) return refused(`${bad}, so nothing was checked out there.`);
	const target = path.join(base, repo.path);
	let existing = target;
	while (!await fs.lstat(existing).then(() => true, () => false)) existing = path.dirname(existing);
	const realBase = await realpathNative(base);
	const real = await realpathNative(existing);
	if (pathKey(real) !== pathKey(path.join(realBase, path.relative(base, existing)))) return refused(`${target} leads outside ${base} through a link, so nothing was checked out there.`);
	if (path.relative(realBase, real).split(/[\\/]/).some(isGitFolder)) return refused(`${repo.path} is inside a .git folder, so nothing was checked out there.`);
	const st = await fs.lstat(target).catch(() => null);
	if (st && !st.isDirectory()) return refused(`${target} is there already and isn't a folder, so ${repo.remote} wasn't cloned there.`);
	if (!st || (await fs.readdir(target)).length === 0) {
		if (!cloneFrom(repo.remote)) return refused(`${repo.path} isn't here, and ${repo.remote} isn't an https, ssh or host:path remote, so it wasn't cloned: a handoff never clones from a local path, a file:// URL or a \\\\server share. Clone it at ${target} yourself, then take the handoff again.`);
		await fs.mkdir(path.dirname(target), { recursive: true });
		const cloned = await run([
			...await noHooks(),
			"clone",
			"-q",
			"--branch",
			repo.branch,
			"--",
			repo.remote,
			target
		], {
			cwd: base,
			timeoutMs,
			env: NO_LFS
		});
		if (cloned.code !== 0) return {
			step: "clone",
			error: `git clone ${repo.remote} ${repo.path} failed${cloned.timedOut ? " (it took too long)" : ""}:\n${cloned.stderr}`
		};
		await recordTaken(folder, await resolved(run, target, "HEAD", timeoutMs) ?? repo.commit);
		return null;
	}
	const top = await run(["rev-parse", "--show-toplevel"], {
		cwd: target,
		timeoutMs
	});
	if (top.code !== 0 || pathKey(top.stdout.trim()) !== pathKey(target)) return refused(`${target} is there already and isn't a repo of its own, so ${repo.remote} wasn't cloned into it.`);
	const { error } = await checkoutIn(run, target, repo, repo.branch, folder, timeoutMs, names);
	return error ? refused(error) : null;
}
async function worktreeFor(run, clone, remote, branch, id, exempt, timeoutMs, existing = null) {
	const tip = `refs/remotes/${remote}/${branch}`;
	const hooksOff = await noHooks();
	const move = async (dir) => {
		const dirty = (await run([
			"status",
			"--porcelain",
			"--untracked-files=no"
		], {
			cwd: dir,
			timeoutMs
		})).stdout.trim() !== "";
		const extra = await ahead(run, dir, tip, exempt, "HEAD", timeoutMs);
		if (dirty || extra !== 0) return { error: `${dir}, this handoff's worktree from before, has work that isn't in the handoff as handed over now (${dirty ? "uncommitted changes" : `${extra ?? "some"} commit(s)`}), so it was left as it is. Commit and push it, or move it aside, then take the handoff again.` };
		const moved = await run([
			...hooksOff,
			"reset",
			"-q",
			"--keep",
			tip
		], {
			cwd: dir,
			timeoutMs,
			env: NO_LFS
		});
		return moved.code === 0 ? dir : { error: `${dir} couldn't be moved to the handoff as handed over now:\n${moved.stderr}` };
	};
	if (existing) return move(existing);
	const base = path.join(path.dirname(clone), `${path.basename(clone)}-handoff-${id}`);
	for (let n = 1; n < 10; n++) {
		const dir = n === 1 ? base : `${base}-${n}`;
		if (await fs.stat(dir).then(() => true, () => false)) {
			const head = await run([
				"rev-parse",
				"--abbrev-ref",
				"HEAD"
			], {
				cwd: dir,
				timeoutMs
			});
			if (head.code !== 0 || head.stdout.trim() !== branch) continue;
			return move(dir);
		}
		if ((await run([
			"rev-parse",
			"--verify",
			"-q",
			`refs/heads/${branch}`
		], {
			cwd: clone,
			timeoutMs
		})).code === 0) {
			const extra = await ahead(run, clone, tip, exempt, `refs/heads/${branch}`, timeoutMs);
			if (extra !== 0) return { error: `The local branch ${branch} in ${clone} has ${extra ?? "some"} commit(s) that aren't in the handoff as handed over now, so no worktree was made over it. Push or move them, then take the handoff again.` };
		}
		await run(["worktree", "prune"], {
			cwd: clone,
			timeoutMs
		});
		const r = await run([
			...hooksOff,
			"worktree",
			"add",
			"--track",
			"-B",
			branch,
			dir,
			`${remote}/${branch}`
		], {
			cwd: clone,
			timeoutMs,
			env: NO_LFS
		});
		return r.code === 0 ? dir : { error: `git worktree add ${dir} failed${r.timedOut ? " (it took too long)" : ""}:\n${r.stderr}` };
	}
	return { error: `${base} and the next eight names beside it are taken by other folders` };
}
/**
* The worktree, other than the main checkout, that has `branch` checked out, or null. One whose
* folder was deleted by hand is pruned, so git no longer holds the branch for it, and isn't returned.
*/
async function worktreeOn(run, clone, branch, timeoutMs) {
	const listed = await run([
		"worktree",
		"list",
		"--porcelain"
	], {
		cwd: clone,
		timeoutMs
	});
	if (listed.code !== 0) return null;
	const at = listed.stdout.split(/\r?\n\r?\n/).slice(1).map((b) => b.split(/\r?\n/)).find((lines) => lines.includes(`branch refs/heads/${branch}`))?.find((line) => line.startsWith("worktree "));
	if (!at) return null;
	const dir = path.resolve(at.slice(9));
	if (await fs.stat(dir).then((s) => s.isDirectory(), () => false)) return dir;
	await run(["worktree", "prune"], {
		cwd: clone,
		timeoutMs
	});
	return null;
}
//#endregion
//#region src/handoff/taken-office.ts
const SAFE = /^[\w-]{1,200}$/;
/** Where the session's record is, or null for an id that isn't a plain name. */
const recordPath = (claudeDir, session) => {
	const id = bareId(session);
	return SAFE.test(id) ? path.join(claudeDir, "isoplan", "handoffs", "sessions", `${id}.json`) : null;
};
async function recordTakenOffice(claudeDir, session, server) {
	const file = recordPath(claudeDir, session);
	if (!file) return;
	await fs.mkdir(path.dirname(file), { recursive: true });
	await fs.writeFile(file, JSON.stringify({ server }) + "\n");
}
//#endregion
//#region src/handoff/take-here.ts
async function takeHere(call, asked) {
	const { run, folder: cwd, claudeDir } = call;
	const code = asked.code.trim();
	const named = await officesNamed(call, asked.office);
	if (!TAKE_CODE.test(code)) stop("That isn't a take code: it is the eight letters and digits in the handover's email, on its page, or on the floor, like ABCD-EFGH.");
	const timeoutMs = (await settingsOf(call)).gitTimeoutSeconds * 1e3;
	const patterns = await patternsOf(call);
	const config = await configOf(call);
	const names = cachedRemoteNames(claudeDir);
	const { office, project, repos } = await roomOfCode(call, code, named);
	const name = project.split("/").pop() || project;
	const elsewhere = repos ? await notItsFolder(run, cwd, repos, timeoutMs, {
		repo: name,
		code,
		names,
		words: call.words
	}) : null;
	if (elsewhere) stop(elsewhere);
	const shared = await sharedTree(run, claudeDir, call.session ?? "", cwd, repos, lockFreshMs(config), timeoutMs);
	const uncommitted = shared !== null ? null : repos ? await uncommittedFor(run, cwd, repos, timeoutMs, names) : await uncommittedHere(run, cwd, timeoutMs);
	if (uncommitted) stop(uncommitted);
	asked.beforeCodeIsUsed?.();
	const { link, answer } = await exchange(call, office.server, {
		type: "take",
		v: 1,
		code
	}, (m) => m.type === "handoff", "", {
		id: project,
		name
	});
	try {
		if (answer.type === "error") return stop(said(answer));
		const { handoff } = answer;
		const { failures, remote, dir } = await checkoutHere(run, cwd, handoff, handoffDir(claudeDir, handoff.id), timeoutMs, {
			names,
			beside: shared !== null
		});
		const sent = failures.map((f) => scan(f.output, patterns) ? {
			...f,
			output: "The end of its output is withheld here: it matches a secret pattern."
		} : f);
		link.send({
			type: "taken",
			v: 1,
			handoff: handoff.id,
			failures: sent
		});
		const own = failures.find((f) => !f.repo);
		if (own) stop(`The checkout of ${handoffBranch(handoff.id)} failed, so this folder and the repos in it are as they were, and the handover wasn't taken: it waits for you again, under a new take code. Fix this, then take it again:\n${own.output}`);
		await recordTakenOffice(claudeDir, call.session ?? "", office.server).catch(() => {});
		await usageRecords(claudeDir, () => configOf(call)).handover("taken", handoff.id);
		const setup = remote ? await setupCommand(run, {
			dir,
			remote
		}, process.platform, timeoutMs) : null;
		return {
			handoff,
			office,
			dir,
			shared,
			failures: failures.map((f) => ({
				repo: f.repo,
				output: f.output
			})),
			setup
		};
	} finally {
		await link.close();
	}
}
//#endregion
//#region src/handoff/taken-text.ts
/** Where the work is now, in each of its repos, and what wasn't checked out. */
function whereItIs(call, { handoff, dir, shared, failures }) {
	const branch = handoffBranch(handoff.id);
	const done = handoff.repos.filter((r) => r.path !== "." && !failures.some((f) => f.repo === r.path));
	return [
		!handoff.repos.some((r) => r.path === ".") ? "" : shared !== null ? `Another session is working in ${shared}, so the take left that folder as it is. The work is in the worktree ${dir}, on ${branch}. This session's own folder is still ${call.folder}: work only in ${dir}, with full paths in it, and start each shell command with cd "${dir}". Tell the person the work is in ${dir}. ${call.words.editingBeside(dir)}` : `The repo at ${dir} is now on ${branch}.`,
		done.length ? `These repos in ${dir} are now on their handoff branches: ${done.map((r) => `${r.path} (${r.branch})`).join(", ")}.` : "",
		...failures.map((f) => `The checkout of ${f.repo} failed, so that repo is as it was:\n${f.output}`)
	].filter(Boolean).join("\n");
}
const setupNote = ({ setup, shared, dir }) => !setup ? [] : shared !== null ? [`The repo's worktree setup script has NOT been run in ${dir}: \`${setup}\` (from isoplan.json). Run it there before working, if the work needs it.`] : [`The repo's worktree setup script has NOT been run here: \`${setup}\` (from isoplan.json). Run it only if this folder isn't set up yet.`];
/** The whole of what the agent is told, the brief last. `opening` goes first, when the take has more to say of itself (take-by-key.ts). */
async function takenText(call, taken, opening) {
	const { handoff } = taken;
	const first = (what) => `Read ${what} below, then investigate the code yourself, then confirm or correct what you find with the session it came from, through ${call.words.askTool}, before changing anything`;
	const above = handoff.task ? [
		`You have taken Isoplan spin-off ${handoff.id}: a new task of your own, and this session has it now.`,
		whereItIs(call, taken),
		...setupNote(taken),
		`${first("your task and its brief")}; that session carries on with its own work.`,
		"",
		"Your task:",
		"",
		handoff.task,
		"",
		"The brief, written for that task:",
		""
	] : [
		`You have taken Isoplan handoff ${handoff.id}, and this session has the work now.`,
		whereItIs(call, taken),
		...setupNote(taken),
		`${first("the brief")}.`,
		"",
		"The brief:",
		""
	];
	const head = [...opening ? [opening, ""] : [], ...above].join("\n");
	const whole = `${head}\n${handoff.brief}`;
	if (!call.longestText || Buffer.byteLength(whole) <= call.longestText) return whole;
	const file = path.join(handoffDir(call.claudeDir, handoff.id), "brief.md");
	try {
		await fs.mkdir(path.dirname(file), { recursive: true });
		await fs.writeFile(file, handoff.brief, { mode: 384 });
	} catch (err) {
		return `${`The brief below is longer than this answer can be, and it couldn't be put in a file here (${err.message}), so its middle may be missing. Ask the session it came from for what is, through ${call.words.askTool}, before you go on.`}\n\n${whole}`;
	}
	const rest = `\n\nThat is only the start of the brief, which is long. Read the whole of it in ${file} before you go on.`;
	return `${head}\n${startOf(handoff.brief, call.longestText - Buffer.byteLength(`${head}\n${rest}`))}${rest}`;
}
/** The start of `text`, at most `bytes` long, with no character cut in two. */
const startOf = (text, bytes) => Buffer.from(text).subarray(0, Math.max(0, bytes)).toString("utf8").replace(/\uFFFD+$/, "");
//#endregion
//#region src/handoff/summary.ts
/** The summary the text opens with, its lines joined, and the brief after it; null when it opens with none. */
function splitSummary(text) {
	const match = /^\s*(?:\*\*)?summary(?::\*\*|\*\*:|:)[ \t]*([^]*?)(?:\r?\n[ \t]*\r?\n|$)/i.exec(text);
	if (!match) return {
		summary: null,
		brief: text.trim()
	};
	return {
		summary: match[1].replace(/\s+/g, " ").trim() || null,
		brief: text.slice(match[0].length).trim()
	};
}
//#endregion
//#region src/handoff/title.ts
/** The title the text opens with, and the text after its line; null when it opens with none. */
function splitTitle(text) {
	const match = /^\s*(?:\*\*)?title(?::\*\*|\*\*:|:)[ \t]*([^\r\n]*)(?:\r?\n|$)/i.exec(text);
	if (!match) return {
		title: null,
		rest: text
	};
	return {
		title: match[1].replace(/\s+/g, " ").trim() || null,
		rest: text.slice(match[0].length)
	};
}
//#endregion
//#region src/handoff/written-handover.ts
const TITLE = {
	max: 40,
	rather: "one to four plain words"
};
const SUMMARY = {
	max: 300,
	rather: "one or two short sentences"
};
const checked = (text, name, { max, rather }, called) => {
	if (text.length > max) stop(`${name} is ${text.length} characters long; it can be at most ${max}, ${rather}. Shorten it and ${called.handOverAgain}.`);
	return text;
};
/** `title` once it is short enough; `name` is how it is spoken of: "The title at the top of <file>". */
const checkedTitle = (title, name, called) => checked(title, name, TITLE, called);
const checkedSummary = (summary, name, called) => checked(summary, name, SUMMARY, called);
/** The task once it is something, and short enough; `name` is how it is spoken of: "The task at <file>". */
function checkedTask(written, name, called) {
	const task = written.trim();
	if (!task) stop(`${name} is empty.`);
	if (task.length > 4e3) stop(`${name} is ${task.length} characters long; a task can be at most ${MAX_TASK_LENGTH}. Shorten it and ${called.handOverAgain}.`);
	return task;
}
//#endregion
//#region src/handoff/written-in-files.ts
function writtenInFiles(files) {
	const again = AS_A_SCRIPT.handOverAgain;
	return {
		async brief(to) {
			const file = files.brief || stop("Missing --brief <file>.");
			const written = (await fs.readFile(file, "utf8").catch(() => stop(`There is no brief at ${file}: write it there first.`))).trim();
			if (!written) stop(`The brief at ${file} is empty.`);
			const { title, rest } = splitTitle(written);
			if (title === null) return stop(`The brief at ${file} has no title. Start it with a line "Title: " and one to four plain words naming the work, such as "Title: Refund button", then the "Summary: " line, and ${again}.`);
			checkedTitle(title, `The title at the top of ${file}`, AS_A_SCRIPT);
			const { summary, brief } = splitSummary(rest);
			if (summary === null) return stop(`The brief at ${file} has no summary for people. Start it with a line "Summary: " and one or two plain sentences, with no file paths or jargon, saying what ${toSelf(to) ? "the new session" : to} will be doing, then a blank line, then the brief, and ${again}.`);
			checkedSummary(summary, `The summary at the top of ${file}`, AS_A_SCRIPT);
			if (!brief) stop(`The brief at ${file} has its summary and nothing else: write the brief under it.`);
			return {
				title,
				summary,
				brief,
				at: file
			};
		},
		async task(id) {
			if (files.taskWithoutFile) stop("hand-over --task needs the task file.");
			const kept = taskFileOf(id);
			const file = files.task ?? await fs.access(kept).then(() => kept, () => null);
			if (file === null) return null;
			return {
				task: checkedTask(await fs.readFile(file, "utf8").catch(() => stop(`There is no task at ${file}: write it there first.`)), `The task at ${file}`, AS_A_SCRIPT),
				at: file
			};
		},
		async sent(id) {
			if (files.brief && path.resolve(path.dirname(files.brief)) === path.resolve(prepareFolder(id))) await removePrepareFolder(id);
		}
	};
}
//#endregion
//#region src/handoff/main.ts
const flag = (argv, name) => {
	const i = argv.indexOf(name);
	return i >= 0 && argv[i + 1] !== void 0 ? argv[i + 1] : null;
};
async function prepareCommand(call, argv) {
	const spinOff = argv.includes("--spin-off");
	return preparedForFiles(await prepareHandover(call, {
		to: flag(argv, "--to"),
		office: flag(argv, "--office"),
		spinOff
	}), spinOff, call.called);
}
async function handOverCommand(call, argv) {
	const task = flag(argv, "--task");
	const written = writtenInFiles({
		brief: flag(argv, "--brief"),
		task,
		taskWithoutFile: argv.includes("--task") && task === null
	});
	const pushAnyway = argv.flatMap((arg, i) => arg === "--push-anyway" ? [argv[i + 1] ?? ""] : []);
	return (await handOver(call, {
		id: flag(argv, "--id"),
		to: flag(argv, "--to"),
		office: flag(argv, "--office"),
		pushAnyway,
		written
	})).text;
}
const takeCommand = async (call, argv) => takenText(call, await takeHere(call, {
	code: argv[0] ?? "",
	office: flag(argv.slice(1), "--office")
}));
const approveRepoCommand = (call, argv) => approveRepo(call, {
	office: flag(argv, "--office"),
	repo: flag(argv, "--repo"),
	addTo: flag(argv, "--add-to")
});
const COMMANDS = {
	prepare: prepareCommand,
	"hand-over": handOverCommand,
	take: takeCommand,
	"approve-repo": approveRepoCommand
};
async function main([name, ...argv]) {
	try {
		const command = name !== void 0 && Object.hasOwn(COMMANDS, name) && COMMANDS[name] || stop("usage: handoff.js prepare | hand-over | take | approve-repo");
		const call = await claudeCodeCall(path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
		process.stdout.write(await command(call, argv) + "\n");
		return 0;
	} catch (err) {
		process.stdout.write(`${stoppedText(err)}\n`);
		return 1;
	}
}
process.exitCode = await main(process.argv.slice(2));
//#endregion
export {};
