import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs$1, { createWriteStream, statSync } from "node:fs";
import { execFile, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
//#region ../protocol/src/session-id.ts
/** The coding agents whose sessions an office shows (SourceSchema). */
const SOURCES = ["claude-code", "codex"];
//#endregion
//#region src/codex/codex-home.ts
function codexHomeOf(env, home) {
	const dir = path.resolve(env.CODEX_HOME || path.join(home, ".codex"));
	try {
		return fs$1.realpathSync.native(dir);
	} catch {
		return dir;
	}
}
//#endregion
//#region src/wake/record-file.ts
async function readRecordFile(file) {
	let text;
	try {
		text = await fs.readFile(file, "utf8");
	} catch (err) {
		return ["ENOENT", "ENOTDIR"].includes(err.code ?? "") ? { kind: "none" } : {
			kind: "unreadable",
			err
		};
	}
	try {
		const record = JSON.parse(text);
		if (record && typeof record === "object" && !Array.isArray(record)) return {
			kind: "read",
			record
		};
	} catch {}
	return { kind: "damaged" };
}
/** Whether there is a record, but not what it says. */
const isUnknown = (file) => file.kind === "damaged" || file.kind === "unreadable";
//#endregion
//#region src/install/whole-file.ts
/** A JSON file as an object; {} when there is none yet. A leading byte order mark is skipped. Throws when it isn't a JSON object, so a file that can't be merged into is left alone. */
async function readSettings(file) {
	let text;
	try {
		text = await fs.readFile(file, "utf8");
	} catch (err) {
		if (err.code === "ENOENT") return {};
		throw err;
	}
	let value;
	try {
		value = JSON.parse(text.replace(/^\uFEFF/, ""));
	} catch {
		throw new Error(`${file} isn't valid JSON; left it alone`);
	}
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${file} isn't a JSON object; left it alone`);
	return value;
}
/** Writes a JSON file whole, as two-space JSON. */
const writeSettings = (file, settings) => writeWhole(file, JSON.stringify(settings, null, 2) + "\n");
/** Writes `text` unless the file holds it already; true when it wrote. */
async function writeIfChanged(file, text) {
	if (await fs.readFile(file, "utf8").catch(() => null) === text) return false;
	await writeWhole(file, text);
	return true;
}
const targetOf = (file) => fs.realpath(file).catch(() => file);
/**
* Writes `text` to a file beside the target, then moves it over the target. A symlink is followed,
* so the link stays and the file it points at is replaced; the file's mode is kept.
*/
async function writeWhole(file, text, { mode: ofNew, before } = {}) {
	const target = await targetOf(file);
	const mode = (await fs.stat(target).catch(() => null))?.mode ?? ofNew;
	await fs.mkdir(path.dirname(target), { recursive: true });
	const temp = `${target}.isoplan-${process.pid}`;
	try {
		await fs.writeFile(temp, text, mode === void 0 ? {} : { mode: mode & 511 });
		if (mode !== void 0) await fs.chmod(temp, mode & 4095);
		await moveOver(temp, target, before);
	} catch (err) {
		await fs.rm(temp, { force: true }).catch(() => {});
		throw err;
	}
}
const PASSING = [
	"EPERM",
	"EBUSY",
	"EACCES"
];
const TRIES$1 = 5;
async function moveOver(temp, target, before) {
	for (let tries = 1;; tries++) {
		await before?.();
		try {
			return await fs.rename(temp, target);
		} catch (err) {
			if (tries >= TRIES$1 || !PASSING.includes(err.code ?? "")) throw err;
			await new Promise((r) => setTimeout(r, 50 * tries));
		}
	}
}
const LEFT_MS = 6e4;
/** Removes the copies that writers of this file left beside it, stopped before they had moved them over it: they may hold what the file does. With `olderThanMs` 0, for whoever knows that nobody writes one now, each of them. */
async function clearLeftCopies(file, olderThanMs = LEFT_MS) {
	const target = await targetOf(file);
	const start = `${path.basename(target)}.isoplan-`;
	for (const name of await fs.readdir(path.dirname(target)).catch(() => [])) {
		if (!name.startsWith(start) || !/^\d+$/.test(name.slice(start.length))) continue;
		const left = path.join(path.dirname(target), name);
		if (await fs.stat(left).then((stat) => Date.now() - stat.mtimeMs, () => 0) >= olderThanMs) await fs.rm(left, { force: true }).catch(() => {});
	}
}
//#endregion
//#region src/codex/install/files-record.ts
const codexFilesPath = (claudeDir) => path.join(claudeDir, "isoplan", "codex-files.json");
/** Each CODEX_HOME with what is known of it; an entry that isn't whole is passed over. */
async function readCodexFiles(claudeDir) {
	const file = await readRecordFile(codexFilesPath(claudeDir));
	if (file.kind === "unreadable") throw file.err;
	const homes = isUnknown(file) || file.kind !== "read" ? {} : file.record;
	return Object.fromEntries(Object.entries(homes).filter((e) => typeof e[1]?.plugin === "string"));
}
/** Each CODEX_HOME there as an agent's entry has it. */
const codexHomesIn = async (claudeDir) => Object.entries(await readCodexFiles(claudeDir)).map(([home, { plugin, otherDrive }]) => ({
	home,
	plugin,
	...otherDrive && { otherDrive }
}));
/** Writes what is known of `home`, or with null takes it out, and the file with the last one. Call it under the install's lock. */
async function recordCodexFiles(claudeDir, home, files) {
	const { [home]: _, ...others } = await readCodexFiles(claudeDir);
	const now = files ? {
		...others,
		[home]: files
	} : others;
	if (Object.keys(now).length) await writeIfChanged(codexFilesPath(claudeDir), JSON.stringify(now, null, 2) + "\n");
	else await fs.rm(codexFilesPath(claudeDir), { force: true });
}
//#endregion
//#region src/wake/wake.ts
const wakeScriptPath = (claudeDir) => path.join(claudeDir, "isoplan", "wake.mjs");
const wakeRecordPath = (claudeDir) => path.join(claudeDir, "isoplan", "wake.json");
/** What wake.json says, each part null or false when it doesn't, or can't be read. */
const readWakeRecord = async (claudeDir) => wakeRecordIn(await readRecordFile(wakeRecordPath(claudeDir)));
/** The same of a wake.json that has been read, for a caller that has to tell one that says nothing from one that can't be read. */
function wakeRecordIn(file) {
	const { dataLayer, runner, disabled } = file.kind === "read" ? file.record : {};
	const text = (value) => typeof value === "string" ? value : null;
	return {
		dataLayer: text(dataLayer),
		runner: text(runner),
		disabled: disabled === true
	};
}
//#endregion
//#region src/install/state.ts
/** Claude Code's plugins folder: $CLAUDE_CODE_PLUGIN_CACHE_DIR when it is set, else <claude dir>/plugins. */
const pluginsDir = (claudeDir, env) => env.CLAUDE_CODE_PLUGIN_CACHE_DIR || path.join(claudeDir, "plugins");
/** The folders $CLAUDE_CODE_PLUGIN_DIRS names. */
const pluginDirsOf = (env) => (env.CLAUDE_CODE_PLUGIN_DIRS ?? "").split(path.delimiter).filter(Boolean);
/** The system folder Claude Code reads managed-settings.json from. */
function managedDir(platform) {
	if (platform === "win32") return "C:\\Program Files\\ClaudeCode";
	if (platform === "darwin") return "/Library/Application Support/ClaudeCode";
	return "/etc/claude-code";
}
/** A path as compared: resolved, with forward slashes, and on Windows and macOS without regard to case. */
function normalPath(p, platform = process.platform) {
	const resolved = path.resolve(p).replace(/\\/g, "/");
	return platform === "win32" || platform === "darwin" ? resolved.toLowerCase() : resolved;
}
function cacheParts(cache, file) {
	const relative = path.relative(cache, path.resolve(file));
	if (path.isAbsolute(relative)) return null;
	const parts = relative.split(path.sep);
	return parts.length >= 4 && parts[0] !== ".." ? parts : null;
}
async function realCacheParts(plugins, file) {
	const cache = await fs.realpath(path.join(plugins, "cache")).catch(() => path.join(plugins, "cache"));
	return {
		cache,
		parts: cacheParts(cache, await fs.realpath(file).catch(() => file))
	};
}
const appliesTo = (install, project) => !project || !(install.scope === "project" || install.scope === "local") || !install.projectPath || normalPath(install.projectPath) === normalPath(project);
const semver = (version) => {
	const m = version ? /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(version) : null;
	return m ? {
		core: [
			Number(m[1]),
			Number(m[2]),
			Number(m[3])
		],
		pre: m[4] ? m[4].split(".") : null
	} : null;
};
function compareSemver(a, b) {
	for (let i = 0; i < 3; i++) if (a.core[i] !== b.core[i]) return a.core[i] - b.core[i];
	if (!a.pre || !b.pre) return (a.pre ? -1 : 0) - (b.pre ? -1 : 0);
	for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) {
		const [x, y] = [a.pre[i], b.pre[i]];
		if (x === y) continue;
		const [nx, ny] = [/^\d+$/.test(x), /^\d+$/.test(y)];
		if (nx && ny) return Number(x) - Number(y);
		if (nx !== ny) return nx ? -1 : 1;
		return x < y ? -1 : 1;
	}
	return a.pre.length - b.pre.length;
}
/** Two versions of the plugin in semantic version order: below, equal to or above 0, as sort takes it. 0 too when either is missing or isn't x.y.z, so neither counts as newer. */
function compareVersions(a, b) {
	const [x, y] = [semver(a), semver(b)];
	return x && y ? compareSemver(x, y) : 0;
}
const nameOf$1 = (id) => id.slice(0, id.lastIndexOf("@"));
/** Every install installed_plugins.json records; null when it is missing, can't be read, or isn't the shape known. */
async function installs(plugins) {
	const record = await readJson$2(path.join(plugins, "installed_plugins.json"));
	const list = record?.plugins;
	if (record?.version !== 2 || !isObject(list) || !Object.values(list).every(Array.isArray)) return null;
	return Object.entries(list).flatMap(([id, entries]) => entries.map((entry) => {
		const e = isObject(entry) ? entry : {};
		const text = (key) => typeof e[key] === "string" ? e[key] : null;
		return {
			id,
			scope: text("scope"),
			projectPath: text("projectPath"),
			installPath: text("installPath"),
			version: text("version"),
			lastUpdated: text("lastUpdated")
		};
	}));
}
/** Whether `enabledPlugins` names the plugin `id` enabled, disabled, or not at all (null). */
async function enabledIn(file, id) {
	const value = (await readJson$2(file))?.enabledPlugins;
	return isObject(value) && typeof value[id] === "boolean" ? value[id] : null;
}
/**
* What Claude Code says of the plugin `dataLayer` belongs to. With `project` (a session's project
* folder) the project's settings and installs count too; without, only the machine's: the
* managed files, the user's settings, and every install.
*/
async function pluginState(place, dataLayer, project) {
	const { parts } = await realCacheParts(place.plugins, dataLayer);
	if (!parts) return "enabled";
	const id = `${parts[1]}@${parts[0]}`;
	const name = nameOf$1(id);
	const all = await installs(place.plugins);
	let ids = [id];
	if (all) {
		const mine = all.filter((i) => nameOf$1(i.id) === name);
		if (!mine.length) return await isInPluginDirs(place.pluginDirs ?? [], name) ? "enabled" : "uninstalled";
		const here = mine.filter((i) => appliesTo(i, project));
		if (!here.length) return "disabled";
		ids = [...new Set(here.map((i) => i.id))];
	}
	return (await Promise.all(ids.map((one) => enabledFor(place, one, project)))).includes(true) ? "enabled" : "disabled";
}
async function enabledFor(place, id, project) {
	const managed = await Promise.all((await managedFiles(place.managed)).map((file) => enabledIn(file, id)));
	if (managed.includes(false)) return false;
	if (managed.includes(true)) return true;
	for (const file of await ownFiles(place, project)) {
		const enabled = await enabledIn(file, id);
		if (enabled !== null) return enabled;
	}
	return true;
}
async function isInPluginDirs(dirs, name) {
	for (const dir of dirs) if ((await readJson$2(path.join(dir, ".claude-plugin", "plugin.json")))?.name === name) return true;
	return false;
}
async function managedFiles(managed) {
	const dropIns = await fs.readdir(path.join(managed, "managed-settings.d")).then((names) => names.filter((n) => n.endsWith(".json")).map((n) => path.join(managed, "managed-settings.d", n)), () => []);
	return [path.join(managed, "managed-settings.json"), ...dropIns];
}
async function ownFiles({ claudeDir }, project) {
	const files = [];
	if (project) {
		const root = await gitRoot(project);
		if (root && normalPath(root) !== normalPath(project)) files.push(path.join(root, ".claude", "settings.local.json"));
		files.push(path.join(project, ".claude", "settings.local.json"), path.join(project, ".claude", "settings.json"));
	}
	files.push(path.join(claudeDir, "settings.json"));
	return files;
}
async function gitRoot(dir) {
	for (let at = path.resolve(dir);; at = path.dirname(at)) {
		if (await fs.stat(path.join(at, ".git")).then(() => true, () => false)) return at;
		if (path.dirname(at) === at) return null;
	}
}
const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
async function readJson$2(file) {
	try {
		const value = JSON.parse((await fs.readFile(file, "utf8")).replace(/^\uFEFF/, ""));
		return isObject(value) ? value : null;
	} catch {
		return null;
	}
}
//#endregion
//#region src/install/claude-wake-hooks.ts
const WAKE_EVENTS = ["UserPromptSubmit", "Stop"];
const TIMEOUT_SECONDS = 10;
/**
* The hook's command. Shell form, quoted, with forward slashes, so Git Bash, PowerShell and sh all
* read the path the same way.
*/
const wakeCommand = (script) => `node "${script.replace(/\\/g, "/")}"`;
/** The script a hook command runs with node, as `node "<script>"` or `node <script>`; null for any other command. */
function nodeScriptOf(command) {
	const m = /^\s*node(?:\.exe)?\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s*$/i.exec(command);
	return m ? m[1] ?? m[2] ?? m[3] : null;
}
const isWakeFor = (claudeDir) => {
	const script = normalPath(wakeScriptPath(claudeDir));
	return (hook) => {
		const command = hook?.command;
		const runs = typeof command === "string" ? nodeScriptOf(command) : null;
		return runs !== null && normalPath(runs) === script;
	};
};
/** Throws when settings.json can't be merged into, for an install to know before it writes anything. */
const checkWakeHooks = async (place) => void await withWakeHooks(place);
/**
* Adds the hooks, or updates them, and says what it changed. settings.json is read again here, just
* before it is written: an install may have waited for another one since it checked, and what
* another program saved there meanwhile is kept.
*/
async function putInWakeHooks(place) {
	const { current, done } = await withWakeHooks(place);
	if (done.length) await writeSettings(place.settings, current);
	return done;
}
async function withWakeHooks({ claudeDir, settings }) {
	const isWake = isWakeFor(claudeDir);
	const current = await readSettings(settings);
	const hooks = current.hooks ??= {};
	if (typeof hooks !== "object" || Array.isArray(hooks)) throw new Error(`${settings}: "hooks" isn't an object; left it alone`);
	const want = {
		type: "command",
		command: wakeCommand(wakeScriptPath(claudeDir)),
		timeout: TIMEOUT_SECONDS
	};
	const done = [];
	for (const event of WAKE_EVENTS) {
		const groups = hooks[event] ??= [];
		if (!Array.isArray(groups)) throw new Error(`${settings}: hooks.${event} isn't a list; left it alone`);
		let found = false;
		let changed = false;
		const kept = groups.filter((group) => {
			const list = group?.hooks;
			if (!Array.isArray(list) || !list.some(isWake)) return true;
			group.hooks = list.flatMap((hook) => {
				if (!isWake(hook)) return [hook];
				if (found) {
					changed = true;
					return [];
				}
				found = true;
				if (JSON.stringify(hook) !== JSON.stringify(want)) changed = true;
				return [want];
			});
			return group.hooks.length > 0;
		});
		if (!found) kept.push({ hooks: [want] });
		hooks[event] = kept;
		if (!found) done.push(`added the wake hook to ${settings} on ${event}`);
		else if (changed) done.push(`updated the wake hook in ${settings} on ${event}`);
	}
	return {
		current,
		done
	};
}
/** Whether settings.json has a wake hook of this config folder's; null when it can't be read. */
async function hasWakeHooks({ claudeDir, settings }) {
	const isWake = isWakeFor(claudeDir);
	const current = await readSettings(settings).catch(() => null);
	if (!current) return null;
	const { hooks } = current;
	return !!hooks && typeof hooks === "object" && Object.values(hooks).some((groups) => Array.isArray(groups) && groups.some((g) => Array.isArray(g?.hooks) && g.hooks.some(isWake)));
}
/** Takes this config folder's wake hooks out of settings.json, keeping every other hook and setting; says what it changed. */
async function takeOutWakeHooks({ claudeDir, settings }) {
	const isWake = isWakeFor(claudeDir);
	const current = await readSettings(settings);
	const changes = [];
	const hooks = current.hooks;
	if (hooks && typeof hooks === "object" && !Array.isArray(hooks)) {
		for (const [event, groups] of Object.entries(hooks)) {
			if (!Array.isArray(groups)) continue;
			let removed = false;
			const kept = groups.filter((group) => {
				const list = group?.hooks;
				if (!Array.isArray(list) || !list.some(isWake)) return true;
				removed = true;
				group.hooks = list.filter((hook) => !isWake(hook));
				return group.hooks.length > 0;
			});
			if (!removed) continue;
			changes.push(`removed the wake hook from ${settings} on ${event}`);
			if (kept.length) hooks[event] = kept;
			else delete hooks[event];
		}
		if (changes.length && !Object.keys(hooks).length) delete current.hooks;
	}
	if (changes.length) await writeSettings(settings, current);
	return changes;
}
//#endregion
//#region src/install/toml-text.ts
const BLANK = /(?:\s|#[^\n]*)*/y;
const NAME = /[ \t]*(?:[\w-]+|"(?:[^"\\\n]|\\.)*"|'[^'\n]*')[ \t]*/y;
const LONG_STRING = /"""(?:[^\\]|\\[^])*?"{3,5}(?!")|'''[^]*?'{3,5}(?!')/y;
const STRING = /"(?:[^"\\\n]|\\.)*"|'[^'\n]*'/y;
const DATE_AND_TIME = /\d{4}-\d\d-\d\d \d\d:[\d:.Z+-]+/y;
const WORD = /[^\s,\]}#"'{[=]+/y;
const REST_OF_LINE = /[ \t]*(?:#[^\n]*)?(?=\r?\n|$)/y;
const ESCAPES = {
	b: "\b",
	t: "	",
	n: "\n",
	f: "\f",
	r: "\r",
	e: "\x1B",
	"\"": "\"",
	"\\": "\\"
};
const unescape = (text) => text.replace(/\\(?:u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|x([0-9a-fA-F]{2})|(.))/g, (as, u, U, x, c) => c === void 0 ? String.fromCodePoint(parseInt(u ?? U ?? x, 16)) : ESCAPES[c] ?? as);
const unquote = (text) => text.startsWith("\"") ? unescape(text.slice(1, -1)) : text.startsWith("'") ? text.slice(1, -1) : text;
/** The file's tables in their order, first what is above all of them. Throws where the text can't be read as TOML. */
function readToml(text) {
	let at = 0;
	const eat = (pattern) => {
		pattern.lastIndex = at;
		const match = pattern.exec(text);
		if (match) at = pattern.lastIndex;
		return match && match[0];
	};
	const need = (pattern) => {
		const taken = eat(pattern);
		if (taken === null) throw new Error(`not TOML at ${at}`);
		return taken;
	};
	const name = () => {
		const parts = [];
		do
			parts.push(unquote(need(NAME).trim()));
		while (eat(/\./y));
		return parts;
	};
	const key = () => {
		const start = at;
		const parts = name();
		need(/=[ \t]*/y);
		return {
			name: parts,
			start,
			value: value()
		};
	};
	const value = () => {
		const start = at;
		if (eat(LONG_STRING) !== null) return {
			start,
			end: at
		};
		const string = eat(STRING);
		if (string !== null) return {
			start,
			end: at,
			text: unquote(string)
		};
		if (eat(/\{/y)) {
			const keys = [];
			while (eat(BLANK), !eat(/\}/y)) {
				keys.push(key());
				eat(BLANK);
				if (!eat(/,/y)) need(/(?=\})/y);
			}
			return {
				start,
				end: at,
				keys
			};
		}
		if (eat(/\[/y)) {
			while (eat(BLANK), !eat(/\]/y)) {
				value();
				eat(BLANK);
				if (!eat(/,/y)) need(/(?=\])/y);
			}
			return {
				start,
				end: at
			};
		}
		const word = eat(DATE_AND_TIME) ?? need(WORD);
		return {
			start,
			end: at,
			.../^(?:true|false)$/.test(word) && { isTrue: word === "true" }
		};
	};
	eat(/\uFEFF/y);
	let table = {
		name: [],
		isListed: false,
		start: at,
		end: at,
		keys: []
	};
	const tables = [table];
	while (eat(BLANK), at < text.length) {
		const start = at;
		if (eat(/\[/y)) {
			const isListed = eat(/\[/y) !== null;
			const parts = name();
			need(isListed ? /\]\]/y : /\]/y);
			tables.push(table = {
				name: parts,
				isListed,
				start,
				end: at,
				keys: []
			});
		} else {
			table.keys.push(key());
			table.end = at;
		}
		need(REST_OF_LINE);
	}
	return tables;
}
/** Every setting, an inline table before what is in it. What is in a list of tables has no name of its own, and is left out. */
function settingsIn(tables) {
	const settings = [];
	const add = (table, at, keys, within) => {
		for (const key of keys) {
			const name = [...at, ...key.name];
			settings.push({
				name,
				key,
				table,
				within
			});
			if (key.value.keys) add(table, name, key.value.keys, [...within, key]);
		}
	};
	const listed = tables.filter((t) => t.isListed).map((t) => t.name);
	for (const table of tables) if (!listed.some((name) => isUnder(table.name, name))) add(table, table.name, table.keys, []);
	return settings;
}
/** Whether `name` is `of` or something in it. */
const isUnder = (name, of) => of.every((part, i) => name[i] === part);
//#endregion
//#region src/install/toml-flag.ts
function valueAt(text, wanted) {
	try {
		return settingsIn(readToml(text)).filter(({ name }) => name.length === wanted.length && isUnder(name, wanted)).at(-1)?.key.value ?? null;
	} catch {
		return null;
	}
}
/** The true or false setting at `wanted`, each part of its key by itself. */
const tomlFlag = (text, wanted) => valueAt(text, wanted)?.isTrue ?? null;
//#endregion
//#region src/install/codex-plugin-switch.ts
/** `plugin` is the plugin's folder, <home>/plugins/cache/<marketplace>/<plugin>. */
async function isOffInCodex(home, plugin) {
	const [, marketplace, name] = /[\\/]plugins[\\/]cache[\\/]([^\\/]+)[\\/]([^\\/]+)[\\/]?$/.exec(plugin) ?? [];
	if (!marketplace) return false;
	const text = await fs.readFile(path.join(home, "config.toml"), "utf8").catch(() => "");
	return [[
		"plugins",
		`${name}@${marketplace}`,
		"enabled"
	], ["features", "plugins"]].some((flag) => tomlFlag(text, flag) === false);
}
//#endregion
//#region src/install/folder-gone.ts
/** True when it is there; false when it isn't, and null when that can't be told. */
const isThere = (at) => fs.stat(at).then(() => true, (err) => err.code === "ENOENT" || err.code === "ENOTDIR" ? false : null);
/** Whether `folder` is on another drive than `own` is; true, too, when that can't be told. */
async function isOnOtherDrive(own, folder) {
	const [a, b] = await Promise.all([own, folder].map((at) => fs.stat(at, { bigint: true }).then((stat) => stat.dev, () => null)));
	return a === null || a !== b;
}
/** Whether a link is in the way to `folder`, which isn't there, that leads nowhere now: its drive may be away, or it was put there since the folder was recorded. */
async function isBehindDeadLink(folder) {
	for (let at = path.resolve(folder);; at = path.dirname(at)) {
		if (await fs.lstat(at).then(() => true, () => false)) return await isThere(at) === false;
		if (path.dirname(at) === at) return false;
	}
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
			if (["ENOENT", ...BUSY$2].includes(err.code ?? "")) continue;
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
const BUSY$2 = [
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
		if (!BUSY$2.includes(err.code ?? "")) throw err;
	} finally {
		await fs.rm(take, { force: true });
	}
	return true;
}
/** Removes the lock if it still names `pid`. */
async function releaseLock(file, pid) {
	if (await lockHolder(file) === pid) await fs.rm(file, { force: true });
}
/** Turns the lock `pid` holds into a hold-off until `until`, with `extra` beside it; one another has taken is left. */
async function holdOff(file, pid, until, extra = {}) {
	if (await lockHolder(file) === pid) await fs.writeFile(file, JSON.stringify({
		pid: 0,
		until,
		...extra
	}));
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
//#region src/install/uninstall-lock.ts
/** The uninstall's lock, which also holds off a retry once one has failed, with the `agent` whose uninstall it was. */
const uninstallLockPath = (claudeDir) => path.join(claudeDir, "isoplan", "uninstall.json");
/** Where an uninstall in the background says what stopped it. */
const uninstallLogPath = (claudeDir) => path.join(claudeDir, "isoplan", "uninstall.log");
/** The agent whose failed uninstall holds off a retry now, by a name this version may not know; null when none does. One that names none is of a version that knew Claude Code alone. */
async function heldOffFor(claudeDir) {
	const lock = await readLock(uninstallLockPath(claudeDir));
	if (!lock?.until || lock.until <= Date.now()) return null;
	return typeof lock.extra.agent === "string" ? lock.extra.agent : "claude-code";
}
/** How long an install waits for a running background uninstall, and for another install. */
const INSTALL_WAIT_MS = 15e3;
/** True once no background uninstall is running, waiting up to `waitMs`. A failed one's hold-off doesn't count: it isn't running. */
async function waitForUninstall(claudeDir, waitMs) {
	const file = uninstallLockPath(claudeDir);
	for (const until = Date.now() + waitMs;; await new Promise((r) => setTimeout(r, 250))) {
		const pid = (await readLock(file))?.pid;
		if (!pid || !alive(pid)) return true;
		if (Date.now() >= until) return false;
	}
}
//#endregion
//#region src/install/install-lock.ts
const installLockPath = (claudeDir) => path.join(claudeDir, "isoplan", "install.lock");
const FRESH_MS = 6e4;
const BUSY$1 = [
	"EPERM",
	"EBUSY",
	"EACCES"
];
const BUSY_MS = 2e3;
const lines = /* @__PURE__ */ new Map();
/**
* Runs `change` holding the install's lock, waiting up to `waitMs` for another process's; throws when
* it is still held then. Two changes of one process run one after the other, so `change` must never
* wait for another itself.
*/
function underInstallLock(claudeDir, change, waitMs = INSTALL_WAIT_MS) {
	const lock = installLockPath(claudeDir);
	const mine = (lines.get(lock) ?? Promise.resolve()).then(() => holding(lock, change, waitMs));
	const settled = mine.catch(() => {}).then(() => lines.get(lock) === settled && lines.delete(lock));
	lines.set(lock, settled);
	return mine;
}
async function holding(lock, change, waitMs) {
	let busySince = null;
	for (const until = Date.now() + waitMs;; await new Promise((r) => setTimeout(r, 50))) {
		try {
			if (await takeLock(lock, process.pid, alive, false, Date.now(), { freshMs: FRESH_MS })) break;
			busySince = null;
		} catch (err) {
			busySince ??= Date.now();
			if (!BUSY$1.includes(err.code ?? "") || Date.now() - busySince >= BUSY_MS) throw err;
		}
		if (Date.now() >= until) throw new Error(`another install is running (${lock})`);
	}
	try {
		return await change();
	} finally {
		await releaseLock(lock, process.pid).catch(() => {});
	}
}
//#endregion
//#region src/install/agents-set-up.ts
/** Whether the agent has the plugin, on or off, so that what the agents share stays. */
const isHeld = (state) => state === "enabled" || state === "disabled";
const agentsSetUpPath = (claudeDir) => path.join(claudeDir, "isoplan", "agents-set-up.json");
/** `setUp` as it is recorded, with what the drives say of it now. Isoplan's own folder has to be there. */
async function withItsDrive(claudeDir, { home, plugin }) {
	const own = path.dirname(agentsSetUpPath(claudeDir));
	return {
		home,
		plugin,
		...(await Promise.all([home, plugin].map((at) => isOnOtherDrive(own, at)))).includes(true) && { otherDrive: true }
	};
}
async function readEntries(claudeDir) {
	const file = await readRecordFile(agentsSetUpPath(claudeDir));
	if (isUnknown(file)) return SOURCES.flatMap((agent) => agent === "claude-code" ? [] : [[agent, null]]);
	return Object.entries(file.kind === "read" ? file.record : {}).flatMap(([agent, value]) => {
		if (agent === "claude-code") return [];
		const { home, plugin, otherDrive, isUninstalled } = value ?? {};
		return [[agent, typeof home === "string" && typeof plugin === "string" ? {
			home,
			plugin,
			...otherDrive && { otherDrive },
			...isUninstalled && { isUninstalled }
		} : null]];
	});
}
/** The agents other than Claude Code that Isoplan is set up for; one whose entry can't be read is passed over. */
async function otherAgents(claudeDir) {
	return Object.fromEntries((await readEntries(claudeDir)).filter(([, setUp]) => setUp));
}
/**
* Records `agent`, or with null takes its entry out, and the file with the last one. True when that
* changed it. A damaged file is written anew; one that can't be read is left, and this throws. Call it
* under the install's lock.
*/
async function recordAgent(claudeDir, agent, setUp) {
	return writeEntry(claudeDir, agent, setUp && await withItsDrive(claudeDir, setUp));
}
async function writeEntry(claudeDir, agent, setUp) {
	const file = agentsSetUpPath(claudeDir);
	const was = await readRecordFile(file);
	if (was.kind === "unreadable") throw was.err;
	const { [agent]: before, ...others } = was.kind === "read" ? was.record : {};
	const now = setUp ? {
		...others,
		[agent]: setUp
	} : others;
	if (Object.keys(now).length) return writeIfChanged(file, JSON.stringify(now, null, 2) + "\n");
	await fs.rm(file, { force: true });
	return before !== void 0 || was.kind === "damaged";
}
/** Whether an agent other than Claude Code still has the plugin, and has it on. Each keeps its switch in a way of its own; Codex's is the one known. */
async function setUpState({ home, plugin, otherDrive, isUninstalled }) {
	if (await isThere(plugin) !== false) return await isOffInCodex(home, plugin) ? "disabled" : "enabled";
	if (isUninstalled) return "uninstalled";
	const hasHome = await isThere(home);
	if (hasHome === null || await isBehindDeadLink(plugin)) return "enabled";
	if (hasHome) return !otherDrive || normalPath(plugin).startsWith(`${normalPath(home)}/`) ? "uninstalled" : "enabled";
	if (otherDrive) return "enabled";
	return normalPath(home) === normalPath(codexHomeOf({}, os.homedir())) ? "uninstalled" : "gone";
}
/** Whether it still has the plugin, on or off, as far as can be told. */
const hasPlugin = async (setUp) => isHeld(await setUpState(setUp));
/**
* What Claude Code says of the plugin, for a session in `project`; null when Isoplan isn't set up
* there: never installed, uninstalled or opted out. A wake.json that names no data layer may have been
* damaged, and written anew since by another agent's install, so its wake hooks are looked for before
* that counts as none. Which copy of the plugin they were for isn't known then, so it counts as enabled.
*/
async function claudeCodeState(place, project) {
	const file = await readRecordFile(wakeRecordPath(place.claudeDir));
	const { dataLayer, disabled } = wakeRecordIn(file);
	if (dataLayer) return pluginState(place, dataLayer, project);
	if (disabled) return null;
	const hasHooks = await hasWakeHooks({
		claudeDir: place.claudeDir,
		settings: path.join(place.claudeDir, "settings.json")
	});
	return hasHooks || hasHooks === null && isUnknown(file) ? "enabled" : null;
}
const together = (states) => [
	"enabled",
	"disabled",
	"uninstalled"
].find((state) => states.includes(state)) ?? "gone";
/** The agent's config folders known here, but for the one its entry names: only Codex has more than one. Null when their record can't be read, so any may have the plugin. */
async function otherHomes(claudeDir, agent, entry) {
	if (agent !== "codex") return [];
	if (isUnknown(await readRecordFile(codexFilesPath(claudeDir)))) return null;
	return (await codexHomesIn(claudeDir)).filter(({ home }) => home !== entry.home);
}
async function entryState(claudeDir, agent, entry) {
	const others = await otherHomes(claudeDir, agent, entry).catch(() => null);
	return others ? together(await Promise.all([entry, ...others].map(setUpState))) : "enabled";
}
/** Each agent Isoplan is set up for here, and what it says of the plugin; for Claude Code as `pluginState` does, for a session in `project`. */
async function agentStates(place, project) {
	const states = {};
	const claudeCode = await claudeCodeState(place, project);
	if (claudeCode) states["claude-code"] = claudeCode;
	for (const [agent, setUp] of await readEntries(place.claudeDir)) states[agent] = setUp ? await entryState(place.claudeDir, agent, setUp) : "enabled";
	return states;
}
/** The agents that have the plugin on here now, of those this version knows, in SOURCES' order. */
async function agentsWithPluginOn(place) {
	const states = await agentStates(place);
	return SOURCES.filter((agent) => states[agent] === "enabled");
}
//#endregion
//#region src/install/quiet-file.ts
const QUIET_MS = 300;
/** For a file with nothing in it, or none at all, which is seldom what its person means it to be. */
const BLANK_MS = 2e3;
const GONE_MS = 300;
const KEEPS_CHANGING = "another program keeps changing it";
var NotUtf8 = class extends Error {};
/** The file's text, null when there is none. Throws for one that isn't UTF-8, which writing it again would spoil. */
async function readPersonsFile(file) {
	let bytes;
	try {
		bytes = await fs.readFile(file);
	} catch (err) {
		if (err.code === "ENOENT") return null;
		throw err;
	}
	const text = bytes.toString("utf8");
	if (!Buffer.from(text, "utf8").equals(bytes)) throw new NotUtf8("it isn't written in UTF-8");
	return text;
}
/** The same, once it has stayed as it is for a moment. Throws when that isn't before `until`. */
async function readQuietFile(file, until) {
	let seen = null;
	let since = 0;
	for (;;) {
		const text = await readPersonsFile(file).catch((err) => {
			if (err instanceof NotUtf8) return err;
			throw err;
		});
		const changed = await fs.stat(file).then((stat) => stat.mtimeMs, () => null);
		const now = Date.now();
		if (seen === null || String(seen.text) !== String(text) || seen.changed !== changed) {
			seen = {
				text,
				changed
			};
			since = now;
		}
		const quietMs = Math.max(now - since, changed === null ? 0 : now - changed);
		const left = (text === null ? GONE_MS : typeof text === "string" && text.trim() === "" ? BLANK_MS : QUIET_MS) - quietMs;
		if (left <= 0) {
			if (text instanceof NotUtf8) throw text;
			return text;
		}
		if (now > until) throw new Error(KEEPS_CHANGING);
		await new Promise((r) => setTimeout(r, Math.min(left, 50)));
	}
}
//#endregion
//#region src/install/change-file.ts
const BUSY = [
	"EPERM",
	"EBUSY",
	"EACCES"
];
const TRIES = 5;
/** In all, as whoever else puts Isoplan in place waits for this. */
const GIVE_UP_MS = 1e4;
var ChangedMeanwhile = class extends Error {};
/**
* Writes what `change` makes of the file's text (null: no file, and none any more), and true when that
* changed it. `backup` then holds the text as it was before Isoplan. When another program writes the
* file meanwhile, `change` is asked again.
*/
async function changeFile(file, change, backup) {
	const until = Date.now() + GIVE_UP_MS;
	for (const one of backup ? [file, backup.file] : [file]) await clearLeftCopies(one);
	for (let tries = 1;; tries++) try {
		const was = await readQuietFile(file, until);
		const now = change(was);
		if (now === was) return false;
		const isStill = async () => {
			if (await readPersonsFile(file).catch(() => void 0) !== was) throw new ChangedMeanwhile(KEEPS_CHANGING);
		};
		await notALinkToNothing(file);
		if (now !== null) await notReadOnly(file);
		if (backup && was?.trim() && !backup.hasOurs(was)) await writeWhole(backup.file, was, { mode: (await fs.stat(file)).mode });
		if (now === null) {
			await isStill();
			await fs.rm(file, { force: true });
		} else await writeWhole(file, now, { before: isStill });
		return true;
	} catch (err) {
		if (!(err instanceof ChangedMeanwhile || BUSY.includes(err.code ?? "")) || tries >= TRIES || Date.now() > until) throw err;
		await new Promise((r) => setTimeout(r, 50 * tries));
	}
}
/** A link whose file isn't there, as to a dotfiles folder on a drive that is away, would be replaced by a file of its own. */
async function notALinkToNothing(file) {
	if (!await fs.lstat(file).then((stat) => stat.isSymbolicLink(), () => false) || await fs.stat(file).then(() => true, () => false)) return;
	throw new Error(`it is a link to ${path.resolve(path.dirname(file), await fs.readlink(file))}, which isn't there now`);
}
/** Windows never has a read-only file replaced, however often it is tried, though Node.js removes one. Elsewhere that is the folder's to say. */
async function notReadOnly(file) {
	if (process.platform !== "win32") return;
	const mode = await fs.stat(file).then((stat) => stat.mode, () => null);
	if (mode !== null && !(mode & 128)) throw new Error("it is read-only");
}
//#endregion
//#region src/install/toml-edit.ts
/** The setting at `name` and what is in it, in every way it may be written; none when there is none, or can't be read. */
function settingsAt(text, name) {
	return settingsIn(readToml(text)).filter((setting) => isUnder(setting.name, name));
}
/** Where the line `at` is on ends, before its line end. */
const endOfLine = (text, at) => {
	const next = text.indexOf("\n", at);
	if (next < 0) return text.length;
	return text[next - 1] === "\r" && next > at ? next - 1 : next;
};
const startOfLine = (text, at) => text.lastIndexOf("\n", at - 1) + 1;
const cut = (text, start, end) => text.slice(0, start) + text.slice(end);
/** Takes out the setting at `name`, however it is written; with `emptyTable`, also the heading of a table of that name that is left with nothing in it. */
function takeOutSetting(text, name, { emptyTable } = {}) {
	let edited = text;
	for (;;) {
		const tables = readToml(edited);
		const setting = settingsIn(tables).filter((s) => isUnder(s.name, name) && !s.within.some((_, i) => isUnder(inlineName(s, i), name))).at(-1);
		const heading = tables.filter((t) => t.name.length && !t.isListed && isUnder(t.name, name) && !t.keys.length).at(-1);
		if (setting) edited = setting.within.length ? cutFromInline(edited, setting) : cutLine(edited, setting.key.start, setting.key.value.end);
		else if (heading) edited = cutLine(edited, heading.start, heading.end);
		else break;
	}
	if (emptyTable) {
		const heading = readToml(edited).find((t) => t.name.length === 1 && t.name[0] === emptyTable && !t.isListed && !t.keys.length);
		if (heading) edited = cutLine(edited, heading.start, heading.end, true);
	}
	checkOthers(text, edited, name);
	return edited;
}
const inlineName = ({ table, within }, i) => [...table.name, ...within.slice(0, i + 1).flatMap((key) => key.name)];
function cutLine(text, start, end, blankToo = false) {
	const from = startOfLine(text, start);
	const to = endOfLine(text, end);
	if (!from) return cut(text, text.startsWith("﻿") ? 1 : 0, to + /^(?:\r?\n)?/.exec(text.slice(to))[0].length);
	return cut(text, from - (blankToo ? /(?:\r?\n){1,2}$/ : /\r?\n$/).exec(text.slice(0, from))[0].length, to);
}
function cutFromInline(text, { key, within }) {
	const inline = within.at(-1).value;
	const keys = inline.keys;
	const i = keys.indexOf(key);
	if (keys.length === 1) return cut(text, inline.start + 1, inline.end - 1);
	return i < keys.length - 1 ? cut(text, key.start, keys[i + 1].start) : cut(text, keys[i - 1].value.end, key.value.end);
}
/** Throws unless every setting that isn't in `name` is the same, with the same text, in both. */
function checkOthers(before, after, name) {
	const others = (text) => {
		const tables = readToml(text);
		const isOurs = (at) => isUnder(at, name) || isUnder(name, at);
		const settings = settingsIn(tables).filter((s) => !isOurs(s.name)).map((s) => `${JSON.stringify(s.name)} = ${text.slice(s.key.value.start, s.key.value.end)}`);
		const listed = tables.filter((t) => t.isListed).map((t) => `${JSON.stringify(t.name)}: ${text.slice(t.start, t.end)}`);
		return [...settings, ...listed].join("\n");
	};
	if (others(before) !== others(after)) throw new Error("the edit would have changed another setting");
}
//#endregion
//#region src/codex/hook-tool/hook-entries.ts
/** The MCP server's name in codex/mcp.json, which hooks and the footer's setting call it by. */
const SERVER = "isoplan";
const HOOK_TOOL = "agent_event";
const EVERY = [
	"session_id",
	"hook_event_name",
	"transcript_path",
	"cwd",
	"model"
];
const TURN = [...EVERY, "turn_id"];
const TURN_ALLOWED = [...TURN, "permission_mode"];
const TOOL = [
	...TURN_ALLOWED,
	"tool_name",
	"tool_input",
	"tool_use_id"
];
const END = [
	...TURN_ALLOWED,
	"stop_hook_active",
	"last_assistant_message"
];
const FIELDS = {
	SessionStart: [
		...EVERY,
		"permission_mode",
		"source"
	],
	UserPromptSubmit: [...TURN_ALLOWED, "prompt"],
	PreToolUse: TOOL,
	PostToolUse: [...TOOL, "tool_response"],
	PostModelRequest: [
		...TURN,
		"thread_id",
		"kind",
		"request_id",
		"attempt_number",
		"status",
		"error",
		"token_usage",
		"response_id"
	],
	SubagentStart: [
		...TURN_ALLOWED,
		"agent_id",
		"agent_type"
	],
	SubagentStop: [
		...END,
		"agent_id",
		"agent_type",
		"agent_transcript_path"
	],
	Stop: END,
	Interrupt: TURN_ALLOWED,
	PostCompact: [...TURN, "trigger"]
};
const DAY = 86400;
const seconds = (event) => event === "UserPromptSubmit" ? DAY : event === "Interrupt" ? 1 : 10;
Object.fromEntries(Object.entries(FIELDS).map(([event, fields]) => [event, {
	type: "mcp_tool",
	server: SERVER,
	tool: HOOK_TOOL,
	input: Object.fromEntries(fields.map((field) => [field, `\${${field}}`])),
	statusMessage: "Isoplan",
	timeout: seconds(event),
	...event === "UserPromptSubmit" && { additionalContextLimit: 1e4 }
}]));
//#endregion
//#region src/codex/install/footer-text.ts
const TABLE = "tui";
const KEY$1 = "status_line_provider";
/** Whose footer the file asks for: nobody has chosen one, Isoplan's, or another of the person's. Throws for a file that can't be read as TOML. */
function footerIn(text) {
	const settings = settingsAt(text, [TABLE, KEY$1]);
	if (!settings.length) return "none";
	return settings.some((s) => s.name.length === 3 && s.name[2] === "server" && s.key.value.text === "isoplan") ? "isoplan" : "persons";
}
/** The file with Isoplan's footer out of it, the same text when it isn't there; with `isTableOurs`, and the `[tui]` that was made for it when nothing else is in that. */
const withoutFooter = (text, isTableOurs) => footerIn(text) === "isoplan" ? takeOutSetting(text, [TABLE, KEY$1], isTableOurs ? { emptyTable: TABLE } : {}) : text;
//#endregion
//#region src/install/json-edit.ts
/** The file's value, with each part's place in it. Throws when it isn't JSON. */
function readJson$1(text) {
	JSON.parse(text);
	let at = 0;
	const skip = () => {
		while (/[\s,:]/.test(text[at] ?? "")) at++;
	};
	const string = () => {
		const match = /"(?:[^"\\]|\\.)*"/y;
		match.lastIndex = at;
		match.exec(text);
		at = match.lastIndex;
	};
	const value = () => {
		skip();
		const start = at;
		if (text[at] === "{") {
			const members = [];
			for (at++; skip(), text[at] !== "}";) {
				const from = at;
				string();
				const name = JSON.parse(text.slice(from, at));
				const of = value();
				members.push({
					name,
					start: from,
					end: of.end,
					value: of
				});
			}
			return {
				kind: "object",
				start,
				end: ++at,
				members
			};
		}
		if (text[at] === "[") {
			const items = [];
			for (at++; skip(), text[at] !== "]";) items.push(value());
			return {
				kind: "array",
				start,
				end: ++at,
				items
			};
		}
		if (text[at] === "\"") string();
		else while (/[^\s,\]}]/.test(text[at] ?? " ")) at++;
		return {
			kind: "scalar",
			start,
			end: at
		};
	};
	return value();
}
const valueOf = (text, node) => JSON.parse(text.slice(node.start, node.end));
/** The value of an object's member; undefined when it has none, or `node` isn't one. */
const memberOf = (node, name) => node?.kind === "object" ? node.members.find((m) => m.name === name)?.value : void 0;
const lineEndOf = (text) => text.includes("\r\n") ? "\r\n" : "\n";
const indentAt = (text, at) => /^[ \t]*/.exec(text.slice(text.lastIndexOf("\n", at - 1) + 1))[0];
function stepOf(text) {
	const first = /[{[]\r?\n([ \t]*)/.exec(text);
	return first ? first[1].slice(indentAt(text, first.index).length) || "  " : text.trim() ? null : "  ";
}
/** `value` as this file writes one, on lines as far in as `indent` after its first. */
const written = (text, value, indent) => {
	const step = stepOf(text);
	return step === null ? JSON.stringify(value) : JSON.stringify(value, null, step).replaceAll("\n", lineEndOf(text) + indent);
};
const replaceNode = (text, node, value) => text.slice(0, node.start) + written(text, value, indentAt(text, node.start)) + text.slice(node.end);
function takeOut(text, box, parts, i) {
	const [from, to] = parts.length === 1 ? [box.start + 1, box.end - 1] : i === parts.length - 1 ? [parts[i - 1].end, parts[i].end] : [parts[i].start, parts[i + 1].start];
	return text.slice(0, from) + text.slice(to);
}
const takeOutItem = (text, array, i) => takeOut(text, array, array.items, i);
const takeOutMember = (text, object, name) => takeOut(text, object, object.members, object.members.findIndex((m) => m.name === name));
//#endregion
//#region src/codex/install/hooks-text.ts
const EMPTY = { hooks: [] };
const refuse = (why) => {
	throw new Error(why);
};
function eventsOf(text) {
	const root = readJson$1(text);
	if (root.kind !== "object") return refuse("it isn't a JSON object");
	const once = (object) => new Set(object.members.map((m) => m.name)).size === object.members.length || refuse("a name is in it twice");
	once(root);
	const hooks = memberOf(root, "hooks");
	if (!hooks) return {
		root,
		hooks,
		events: /* @__PURE__ */ new Map()
	};
	if (hooks.kind !== "object") return refuse("its \"hooks\" isn't an object");
	once(hooks);
	const events = /* @__PURE__ */ new Map();
	for (const { name, value } of hooks.members) events.set(name, value.kind === "array" ? value : refuse(`its "${name}" isn't a list`));
	return {
		root,
		hooks,
		events
	};
}
const entriesOf = (group) => {
	const entries = memberOf(group, "hooks");
	return entries?.kind === "array" ? entries.items : [];
};
const isOurs = (text, entry) => {
	const { type, server } = valueOf(text, entry) ?? {};
	return type === "mcp_tool" && server === "isoplan";
};
const ourEntries = (text, group) => entriesOf(group).flatMap((entry, i) => isOurs(text, entry) ? [i] : []);
const isSame = (text, node, value) => JSON.stringify(sorted(valueOf(text, node))) === JSON.stringify(sorted(value));
const sorted = (value) => Array.isArray(value) ? value.map(sorted) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => [k, sorted(v)])) : value;
function takeOutOf(text, event, at) {
	const list = eventsOf(text).events.get(event);
	const group = list.items[at];
	const ours = ourEntries(text, group);
	if (ours.length < entriesOf(group).length) return takeOutItem(text, memberOf(group, "hooks"), ours.at(-1));
	return at === list.items.length - 1 ? takeOutItem(text, list, at) : replaceNode(text, group, EMPTY);
}
function clear(text, event, keep = -1) {
	for (;;) {
		const at = (eventsOf(text).events.get(event)?.items ?? []).findLastIndex((group, i) => i !== keep && ourEntries(text, group).length > 0);
		if (at < 0) return text;
		text = takeOutOf(text, event, at);
	}
}
/** The file with none of Isoplan's entries in it: the same text when it has none. Throws, saying why, for a file that can't be read. */
function withoutOurHooks(text) {
	for (const event of eventsOf(text).events.keys()) {
		const had = text;
		text = clear(text, event);
		if (text !== had && !eventsOf(text).events.get(event).items.length) text = takeOutMember(text, eventsOf(text).hooks, event);
	}
	return text;
}
/** Whether nothing is left in a file that Isoplan made. */
const isBare = (text) => isSame(text, readJson$1(text), { hooks: {} });
//#endregion
//#region src/codex/install/own-parts.ts
const hooksPath = (home) => path.join(home, "hooks.json");
const configPath = (home) => path.join(home, "config.toml");
const backupOf = (file) => `${file}.before-isoplan`;
const OUR_HOOKS = /"server"\s*:\s*"isoplan"/;
const OUR_FOOTER = /status_line_provider[^[]{0,200}["']isoplan["']/;
/** Whether a file that couldn't be read, or changed, may have Isoplan's part in it: told from its bytes, in whatever it is written. */
async function mayHold(file, ours) {
	try {
		return ours.test((await fs.readFile(file)).toString("latin1").replaceAll("\0", ""));
	} catch (err) {
		return err.code !== "ENOENT";
	}
}
const said = (err) => String(err?.message ?? err);
/**
* Takes Isoplan's hooks and footer out of one Codex's files, and says what it changed. Throws when one
* that has them can't be read or written, with that one as it was and the other without them.
* `isBackSoon`: the plugin is only turned off, so what was settled about the footer stays known.
*/
async function takeOwnPartsOut(claudeDir, home, { isBackSoon = false } = {}) {
	return underInstallLock(claudeDir, async () => {
		const changes = [];
		const problems = [];
		const known = (await readCodexFiles(claudeDir))[home];
		const takeOut = async (file, what, ours, change) => {
			try {
				if (await changeFile(file, (text) => text?.includes("isoplan") ? change(text) : text)) changes.push(`took Isoplan's ${what} out of ${file}`);
			} catch (err) {
				if (await mayHold(file, ours)) return void problems.push(`couldn't take Isoplan's ${what} out of ${file}: ${said(err)}`);
			}
			await fs.rm(backupOf(file), { force: true });
			await clearLeftCopies(backupOf(file), 0);
		};
		await takeOut(hooksPath(home), "hooks", OUR_HOOKS, (text) => {
			const without = withoutOurHooks(text);
			return known?.madeHooksFile && without !== text && isBare(without) ? null : without;
		});
		let isFooterOurs = false;
		await takeOut(configPath(home), "footer", OUR_FOOTER, (text) => {
			isFooterOurs = footerIn(text) === "isoplan";
			return withoutFooter(text, known?.madeTuiTable ?? false);
		});
		if (problems.length) {
			if (known && isFooterOurs) await recordCodexFiles(claudeDir, home, {
				...known,
				isFooterSettled: false,
				madeTuiTable: false
			});
			throw new Error(problems.join("; "));
		}
		const { plugin, otherDrive, codex, isFooterSettled } = known ?? {};
		const left = isBackSoon && plugin ? {
			plugin,
			...otherDrive && { otherDrive },
			codex: codex ?? null,
			...isFooterSettled && !isFooterOurs && { isFooterSettled }
		} : null;
		if (known) await recordCodexFiles(claudeDir, home, left);
		return changes;
	});
}
async function takeOutOfEach(claudeDir, homes, options) {
	const changes = [];
	const problems = [];
	for (const home of homes) await takeOwnPartsOut(claudeDir, home, options).then((out) => changes.push(...out), (err) => problems.push(said(err)));
	if (problems.length) throw new Error(problems.join("; "));
	return changes;
}
/** For uninstall.ts, as Codex no longer has the plugin: out of the files of each CODEX_HOME that hasn't. */
const codexOwnParts = (claudeDir) => async (setUp) => {
	const homes = /* @__PURE__ */ new Set([setUp.home]);
	for (const one of await codexHomesIn(claudeDir)) if (!await hasPlugin(one)) homes.add(one.home);
	return takeOutOfEach(claudeDir, homes);
};
//#endregion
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
//#region src/runner/claude-binary.ts
const claudeBinaryPath = (claudeDir) => path.join(claudeDir, "isoplan", "claude-binary.json");
const isFile = (p) => fs.stat(p).then((s) => s.isFile(), () => false);
/**
* The `claude` binary's path: PATH first, then where Claude Code's installers put it. On Windows
* an npm install leaves only a claude.cmd shim, which can't be run without a shell, so its cli.js
* is used instead (run with node). Null when none is found.
*/
async function findClaude(env, platform, home, exists = isFile) {
	const windows = platform === "win32";
	const join = windows ? path.win32.join : path.posix.join;
	const dirs = (Object.entries(env).find(([key]) => key.toUpperCase() === "PATH")?.[1] ?? "").split(windows ? ";" : ":").filter(Boolean);
	const candidates = windows ? [...dirs.map((d) => join(d, "claude.exe")), join(home, ".local", "bin", "claude.exe")] : [
		...dirs.map((d) => join(d, "claude")),
		join(home, ".local", "bin", "claude"),
		join(home, ".claude", "local", "claude"),
		"/opt/homebrew/bin/claude",
		"/usr/local/bin/claude"
	];
	for (const candidate of candidates) if (await exists(candidate)) return candidate;
	if (windows) for (const d of dirs) {
		const cli = join(d, "node_modules", "@anthropic-ai", "claude-code", "cli.js");
		if (await exists(join(d, "claude.cmd")) && await exists(cli)) return cli;
	}
	return null;
}
//#endregion
//#region src/runner/environment.ts
const runnerEnvPath = (claudeDir) => path.join(claudeDir, "isoplan", "runner", "environment.json");
const KEYS = /* @__PURE__ */ new Set([
	"PATH",
	"PATHEXT",
	"HOME",
	"USERPROFILE",
	"HOMEDRIVE",
	"HOMEPATH",
	"USER",
	"USERNAME",
	"LOGNAME",
	"SHELL",
	"LANG",
	"LC_ALL",
	"LC_CTYPE",
	"TZ",
	"TMPDIR",
	"TEMP",
	"TMP",
	"SYSTEMROOT",
	"SYSTEMDRIVE",
	"WINDIR",
	"COMSPEC",
	"APPDATA",
	"LOCALAPPDATA",
	"PROGRAMDATA",
	"PROGRAMFILES",
	"PROGRAMFILES(X86)",
	"COMMONPROGRAMFILES",
	"OS",
	"NUMBER_OF_PROCESSORS",
	"PROCESSOR_ARCHITECTURE",
	"XDG_CONFIG_HOME",
	"XDG_DATA_HOME",
	"XDG_CACHE_HOME",
	"XDG_RUNTIME_DIR",
	"HTTP_PROXY",
	"HTTPS_PROXY",
	"NO_PROXY",
	"ALL_PROXY",
	"NODE_EXTRA_CA_CERTS",
	"SSL_CERT_FILE",
	"SSL_CERT_DIR",
	"CLAUDE_CONFIG_DIR",
	"CLAUDE_CODE_USE_BEDROCK",
	"CLAUDE_CODE_USE_VERTEX",
	"CLAUDE_CODE_OAUTH_TOKEN",
	"CLAUDE_CODE_SKIP_BEDROCK_AUTH",
	"CLAUDE_CODE_SKIP_VERTEX_AUTH",
	"CLOUD_ML_REGION",
	"CODEX_HOME"
]);
const PREFIXES = [
	"ANTHROPIC_",
	"AWS_",
	"GOOGLE_",
	"GCLOUD_",
	"CLOUDSDK_",
	"VERTEX_REGION_"
];
/** The part of `env` the runner keeps: names are matched without regard to case, as Windows does. */
function captureEnv(env) {
	const out = {};
	for (const [key, value] of Object.entries(env)) {
		const name = key.toUpperCase();
		if (value !== void 0 && (KEYS.has(name) || PREFIXES.some((p) => name.startsWith(p)))) out[key] = value;
	}
	return out;
}
const NOTE = "Isoplan's runner starts with exactly this environment, recorded from the shell that ran the plugin's install script, so a session's settings can't change what the runner and its forks see. Edit it if you need to; each run of the install script writes it again.";
/** Writes the captured environment; true when it changed. Readable by its owner alone where that can be set. */
async function recordEnv(claudeDir, env) {
	const file = runnerEnvPath(claudeDir);
	const text = JSON.stringify({
		about: NOTE,
		env: captureEnv(env)
	}, null, 2) + "\n";
	if (await fs.readFile(file, "utf8").catch(() => null) === text) return false;
	await fs.mkdir(path.dirname(file), { recursive: true });
	const temp = `${file}.${process.pid}`;
	await fs.writeFile(temp, text, { mode: 384 });
	await fs.rename(temp, file);
	return true;
}
/** The recorded environment, or null when there is none, or it doesn't parse, so the starter's is used. */
async function recordedEnv(claudeDir) {
	try {
		const { env } = JSON.parse(await fs.readFile(runnerEnvPath(claudeDir), "utf8"));
		if (!env || typeof env !== "object" || Array.isArray(env)) return null;
		return Object.fromEntries(Object.entries(env).filter((e) => typeof e[1] === "string"));
	} catch {
		return null;
	}
}
//#endregion
//#region src/runner/start.ts
/** The runner's lock: `{ pid, code }` of the supervisor that holds it. */
const runnerLockPath = (claudeDir) => path.join(claudeDir, "isoplan", "runner", "lock.json");
/** What names a runner.js's code: its size and write time. Null when it is gone. */
async function runnerCode(file) {
	const st = await fs.stat(file).catch(() => null);
	return st && st.isFile() ? `${st.size}-${Math.round(st.mtimeMs)}` : null;
}
/** The live runner's lock: a hold-off that hasn't ended, or a live pid that keeps it fresh. */
async function liveRunner(claudeDir, now, isAlive) {
	const lock = await readLock(runnerLockPath(claudeDir));
	if (!lock) return null;
	if (lock.until !== null && lock.until > now) return {
		...lock,
		isHoldOff: true
	};
	if (lock.pid !== null && isAlive(lock.pid) && now - lock.mtimeMs < 9e4) return {
		...lock,
		isHoldOff: false
	};
	return null;
}
const desktopAppPath = (claudeDir) => path.join(claudeDir, "isoplan", "runner", "desktop-app.json");
/** The desktop app install recorded, if it is in use (not switched off) and its program is still there. */
async function recordedApp(claudeDir) {
	try {
		const app = JSON.parse(await fs.readFile(desktopAppPath(claudeDir), "utf8"));
		if (typeof app.version !== "string" || typeof app.dir !== "string" || typeof app.launch !== "string" || app.off === true) return null;
		return (await fs.stat(app.launch).catch(() => null))?.isFile() ? {
			version: app.version,
			dir: app.dir,
			launch: app.launch
		} : null;
	} catch {
		return null;
	}
}
const appOpenPath = (claudeDir) => path.join(claudeDir, "isoplan", "runner", "desktop-app-open.json");
/** The desktop app's folder as install recorded it, in use or switched off: what uninstall removes. */
async function recordedAppDir(claudeDir) {
	try {
		const { dir } = JSON.parse(await fs.readFile(desktopAppPath(claudeDir), "utf8"));
		return typeof dir === "string" ? dir : null;
	} catch {
		return null;
	}
}
/** The lock's holder is the desktop app. */
const isAppLock = (extra) => extra.engine === "app";
/**
* How the desktop app is started for `claudeDir` with no window and no focus. Electrobun's launcher
* doesn't pass its arguments on to the app (seen on Windows), so a config folder other than
* ~/.claude goes in CLAUDE_CONFIG_DIR, as Claude Code reads it; ~/.claude takes it out. On macOS
* through `open -g`, so it starts as an app of its own and stays in the background; `--env` only
* when the folder isn't ~/.claude.
*/
function appCommand(app, claudeDir, platform, env, home) {
	const isDefault = path.resolve(claudeDir) === path.resolve(home, ".claude");
	const { CLAUDE_CONFIG_DIR: _, ...rest } = env;
	const appEnv = isDefault ? rest : {
		...rest,
		CLAUDE_CONFIG_DIR: claudeDir
	};
	if (platform === "darwin") return {
		file: "/usr/bin/open",
		args: [
			"-g",
			...isDefault ? [] : ["--env", `CLAUDE_CONFIG_DIR=${claudeDir}`],
			app.dir
		],
		env: appEnv
	};
	return {
		file: app.launch,
		args: [],
		env: appEnv
	};
}
/** Starts the desktop app (appCommand), and doesn't wait for it. */
function openApp(app, claudeDir) {
	const { file, args, env } = appCommand(app, claudeDir, process.platform, process.env, os.homedir());
	spawn(file, args, {
		cwd: claudeDir,
		env,
		detached: true,
		stdio: "ignore",
		windowsHide: true
	}).on("error", () => {}).unref();
}
/**
* Starts the recorded runner unless a live one runs the recorded code. One on older code is
* replaced. A hold-off keeps it from starting, except a crash loop's hold-off on older code: a new
* version may have fixed what crashed. With the desktop app recorded it opens the app instead,
* once no node runner runs, and a live app is running; an app that is failing (see above) is
* passed over for node.
*/
async function startRunner({ claudeDir, spawn, isAlive = alive, kill = (pid) => process.kill(pid), now = Date.now, open = openApp }) {
	let runner;
	try {
		runner = JSON.parse(await fs.readFile(wakeRecordPath(claudeDir), "utf8")).runner;
	} catch {
		return "not-installed";
	}
	if (typeof runner !== "string") return "not-installed";
	const code = await runnerCode(runner);
	if (!code) return "not-installed";
	const lockFile = runnerLockPath(claudeDir);
	const live = await liveRunner(claudeDir, now(), isAlive);
	if (live && !live.isHoldOff && isAppLock(live.extra)) return "running";
	const recorded = await recordedApp(claudeDir);
	const settings = recorded && await loadSettings(nodeIo(), path.join(path.dirname(path.dirname(runner)), "runner.json"), path.join(claudeDir, "isoplan", "runner.json"));
	const app = recorded && settings && !await appFailing(claudeDir, recorded, live, code, now(), settings) ? recorded : null;
	if (live?.isHoldOff) {
		if (live.extra.reason !== "gave-up" || live.extra.code === code && !(recorded && !app && isAppLock(live.extra))) return "held-off";
		if ((await readLock(lockFile))?.until === live.until) await fs.rm(lockFile, { force: true });
	} else if (live) {
		if (live.extra.code === code && !app) return "running";
		await stopRunner(claudeDir, {
			isAlive,
			kill,
			now,
			expect: {
				pid: live.pid,
				code: live.extra.code
			}
		});
	}
	if (app) {
		const opened = await readAppOpen(claudeDir);
		if (opened?.version === app.version && opened.openedAt !== void 0 && !opened.failed && now() - opened.openedAt < settings.appStartSeconds * 1e3) return "started";
		await fs.writeFile(appOpenPath(claudeDir), JSON.stringify({
			version: app.version,
			openedAt: now()
		}) + "\n");
		open(app, claudeDir);
		return "started";
	}
	const env = await recordedEnv(claudeDir);
	spawn([
		runner,
		"--claude-dir",
		claudeDir,
		...env ? [] : ["--inherited-env"]
	], claudeDir, env ?? void 0);
	return "started";
}
async function readAppOpen(claudeDir) {
	try {
		return JSON.parse(await fs.readFile(appOpenPath(claudeDir), "utf8"));
	} catch {
		return null;
	}
}
/**
* Whether the recorded app is failing: marked so earlier, and not yet for long enough; or found
* failing now, when it is marked and runner.log says why.
*/
async function appFailing(claudeDir, app, live, code, now, settings) {
	const opened = await readAppOpen(claudeDir);
	if (opened?.version === app.version && opened.failed && (opened.until ?? 0) > now) return true;
	let why = null;
	if (live?.isHoldOff && isAppLock(live.extra) && live.extra.reason === "gave-up" && live.extra.code === code) why = "its runner kept crashing on the app's Bun";
	else if (!live?.isHoldOff && opened?.version === app.version && !opened.failed && opened.openedAt !== void 0 && now - opened.openedAt >= settings.appStartSeconds * 1e3) why = `it didn't start being the runner within ${settings.appStartSeconds} seconds of being opened (was it blocked, or did it crash?)`;
	if (!why) return false;
	const until = now + settings.appRetryHours * 36e5;
	await fs.writeFile(appOpenPath(claudeDir), JSON.stringify({
		version: app.version,
		failed: why,
		until
	}) + "\n");
	await logLine(claudeDir, `the desktop app ${app.version} isn't used until ${new Date(until).toISOString()}, or until another version is installed: ${why}. The runner runs on node meanwhile.`, now);
	return true;
}
async function logLine(claudeDir, text, now) {
	const file = path.join(claudeDir, "isoplan", "logs", "runner.log");
	await fs.mkdir(path.dirname(file), { recursive: true });
	await fs.appendFile(file, `${new Date(now).toISOString()} ${text}\n`);
}
/**
* Ends the running runner, for uninstall and updates: its worker and forks follow once its
* supervisor has gone. True when one was running. A stale lock's pid is never killed. With
* `expect`, only the runner judged outdated is: if the lock names another pid or code by now
* (another starter replaced it already), it is left.
*/
async function stopRunner(claudeDir, { isAlive = alive, kill = (pid) => process.kill(pid), now = Date.now, expect } = {}) {
	const live = await liveRunner(claudeDir, now(), isAlive);
	if (!live || live.isHoldOff || live.pid === null) return false;
	if (expect && (live.pid !== expect.pid || live.extra.code !== expect.code)) return false;
	try {
		kill(live.pid);
	} catch {}
	await releaseLock(runnerLockPath(claudeDir), live.pid);
	return true;
}
//#endregion
//#region src/connect/dialog.ts
const exec = (file, args, env) => new Promise((resolve) => {
	let stdout = "";
	const child = spawn(file, args, {
		windowsHide: true,
		stdio: [
			"ignore",
			"pipe",
			"ignore"
		],
		env: env ? {
			...process.env,
			...env
		} : process.env
	});
	child.stdout.on("data", (chunk) => stdout += String(chunk));
	child.on("error", () => resolve({
		code: null,
		stdout
	}));
	child.on("close", (code) => resolve({
		code,
		stdout
	}));
});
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
//#endregion
//#region src/install/app.ts
const desktopAppLockPath = (claudeDir) => path.join(claudeDir, "isoplan", "runner", "desktop-app.lock");
/** Where the app goes for this person, the folder its archive holds at its top, and the program to start in it. */
function appPlace(platform, home, env) {
	if (platform === "win32") return {
		dir: path.win32.join(env.LOCALAPPDATA || path.win32.join(home, "AppData", "Local"), "Programs", "Isoplan"),
		top: "Isoplan"
	};
	if (platform === "darwin") return {
		dir: path.posix.join(home, "Applications", "Isoplan.app"),
		top: "Isoplan.app"
	};
	return null;
}
/** The program that starts the app: Electrobun's launcher on Windows, the bundle's executable on macOS. */
async function launchOf(dir, platform) {
	if (platform === "win32") return path.join(dir, "bin", "launcher.exe");
	const plist = await fs.readFile(path.join(dir, "Contents", "Info.plist"), "utf8");
	const name = /<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1];
	if (!name) throw new Error("its Info.plist names no executable");
	return path.join(dir, "Contents", "MacOS", name);
}
/** The system's own tar, by its full path: another tar first on PATH (Git Bash's) misreads C:\ paths. */
const systemTar = (platform, env) => platform === "win32" ? path.win32.join(env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "/usr/bin/tar";
/**
* Puts the app this plugin version names in place, unless it is there already. Says what it
* changed, and why the runner stays on node when it tried and couldn't; nothing when there was
* nothing to do (in place already, held off, another install under way, no app for this OS, or
* switched off with none in use). `installed` is true when a new app is in place, for the caller
* to start it.
*/
async function installApp(o) {
	const { claudeDir, platform } = o;
	const now = o.now ?? Date.now;
	const isAlive = o.isAlive ?? alive;
	const settings = await loadSettings(nodeIo(), path.join(o.from, "runner.json"), path.join(claudeDir, "isoplan", "runner.json"));
	const recorded = await recordedApp(claudeDir);
	const place = appPlace(platform, o.home, o.env);
	const stay = (why) => ({
		changes: [`the runner stays on node: ${why}`],
		installed: false
	});
	if (!settings.desktopApp) {
		if (!recorded) return {
			changes: [],
			installed: false
		};
		await stopApp(o, isAlive, now);
		await fs.writeFile(desktopAppPath(claudeDir), JSON.stringify({
			...recorded,
			off: true
		}, null, 2) + "\n");
		return {
			changes: ["took the desktop app out of use, as \"desktopApp\" is off in runner.json; the runner runs on node"],
			installed: false
		};
	}
	if (!place) return {
		changes: [],
		installed: false
	};
	const release = JSON.parse(await fs.readFile(path.join(o.from, "app-release.json"), "utf8"));
	if (recorded?.version === release.version && recorded.dir === place.dir) return {
		changes: [],
		installed: false
	};
	const lock = desktopAppLockPath(claudeDir);
	const downloadMs = settings.appDownloadSeconds * 1e3;
	const retryAt = () => now() + settings.appRetryHours * 36e5;
	const held = await readLock(lock);
	if (held?.until && held.until > now() && held.extra.version !== release.version) await fs.rm(lock, { force: true });
	if (!await takeLock(lock, process.pid, isAlive, false, now(), { freshMs: 2 * downloadMs + 6e4 })) return {
		changes: [],
		installed: false
	};
	await removeLeftovers(place.dir, isAlive);
	const staging = `${place.dir}.isoplan-${process.pid}`;
	try {
		const manifestUrl = release.manifest.replace(/\{version\}/g, release.version).replace(/\{platform\}/g, platform).replace(/\{arch\}/g, o.arch);
		const got = await (o.fetch ?? fetch)(manifestUrl, { signal: AbortSignal.timeout(downloadMs) });
		if (got.status === 404) {
			await holdOff(lock, process.pid, retryAt(), { version: release.version });
			return stay(`release ${release.version} has no desktop app for ${platform}-${o.arch} yet; trying again in ${settings.appRetryHours} hours`);
		}
		if (!got.ok) throw new Error(`its manifest couldn't be read (${got.status} from ${manifestUrl})`);
		const asset = await got.json();
		await fs.rm(staging, {
			recursive: true,
			force: true
		});
		await fs.mkdir(staging, { recursive: true });
		const archive = path.join(staging, asset.file);
		await download(o.fetch ?? fetch, new URL(asset.file, manifestUrl).href, archive, asset, downloadMs);
		const unpacked = await (o.run ?? exec)(systemTar(platform, o.env), [
			"-xzf",
			archive,
			"-C",
			staging
		]);
		if (unpacked.code !== 0) throw new Error(`tar couldn't unpack ${asset.file} (${unpacked.code})`);
		const fresh = path.join(staging, place.top);
		const launch = await launchOf(fresh, platform);
		if (!(await fs.stat(launch).catch(() => null))?.isFile()) throw new Error(`${asset.file} holds no ${path.basename(launch)}`);
		await stopApp(o, isAlive, now);
		await swapIn(fresh, place.dir);
		const app = {
			version: release.version,
			dir: place.dir,
			launch: await launchOf(place.dir, platform)
		};
		await fs.writeFile(desktopAppPath(claudeDir), JSON.stringify(app, null, 2) + "\n");
		await releaseLock(lock, process.pid);
		return {
			changes: [`installed Isoplan's desktop app ${release.version} in ${place.dir}`],
			installed: true
		};
	} catch (err) {
		await holdOff(lock, process.pid, retryAt(), { version: release.version }).catch(() => {});
		return stay(`couldn't install the desktop app: ${err.message}; trying again in ${settings.appRetryHours} hours`);
	} finally {
		await fs.rm(staging, {
			recursive: true,
			force: true,
			maxRetries: 5
		}).catch(() => {});
	}
}
async function removeLeftovers(dir, isAlive) {
	const prefix = `${path.basename(dir)}.`;
	for (const name of await fs.readdir(path.dirname(dir)).catch(() => [])) {
		const pid = name.startsWith(prefix) ? /^(?:isoplan|old)-(\d+)$/.exec(name.slice(prefix.length))?.[1] : void 0;
		if (pid && !isAlive(Number(pid))) await fs.rm(path.join(path.dirname(dir), name), {
			recursive: true,
			force: true,
			maxRetries: 5
		}).catch(() => {});
	}
}
async function download(get, url, file, asset, timeoutMs) {
	const res = await get(url, { signal: AbortSignal.timeout(timeoutMs) });
	if (!res.ok || !res.body) throw new Error(`the download of ${asset.file} failed (${res.status})`);
	const hash = createHash("sha256");
	let size = 0;
	const body = Readable.fromWeb(res.body);
	body.on("data", (chunk) => {
		size += chunk.length;
		hash.update(chunk);
		if (size > asset.size) body.destroy(/* @__PURE__ */ new Error(`${asset.file} is bigger than the manifest says (${asset.size} bytes)`));
	});
	await pipeline(body, createWriteStream(file));
	if (size !== asset.size) throw new Error(`${asset.file} is ${size} bytes, not the ${asset.size} the manifest says`);
	if (hash.digest("hex") !== asset.sha256.toLowerCase()) throw new Error(`${asset.file}'s sha256 isn't the one the manifest says`);
}
async function swapIn(fresh, dir) {
	const old = `${dir}.old-${process.pid}`;
	let had = false;
	for (let tries = 0;; tries++) {
		const moved = await fs.rename(dir, old).then(() => null, (err) => err);
		if (!moved) had = true;
		else if (moved.code !== "ENOENT" && tries < 40) {
			await new Promise((r) => setTimeout(r, 250));
			continue;
		} else if (moved.code !== "ENOENT") throw new Error(`the installed app couldn't be moved aside (${moved.code}): is it still running?`);
		break;
	}
	try {
		await fs.mkdir(path.dirname(dir), { recursive: true });
		await fs.rename(fresh, dir);
	} catch (err) {
		if (had) await fs.rename(old, dir).catch(() => {});
		throw err;
	}
	if (had) await fs.rm(old, {
		recursive: true,
		force: true,
		maxRetries: 5
	}).catch(() => {});
}
async function stopApp(o, isAlive, now) {
	const lock = await readLock(runnerLockPath(o.claudeDir));
	if (!lock?.pid || !isAppLock(lock.extra)) return;
	const pid = lock.pid;
	await stopRunner(o.claudeDir, {
		isAlive,
		now,
		...o.kill && { kill: o.kill }
	});
	for (const until = now() + (o.exitMs ?? 1e4); isAlive(pid) && now() < until;) await new Promise((r) => setTimeout(r, 100));
}
//#endregion
//#region src/install/claude-binary-record.ts
const kept = (binary) => `kept ${binary}, which doesn't parse: it may have been edited by hand`;
/** Records the binary `findClaude` finds, over none or an install's own; says what it changed. A hook's PATH may not name it, so it is found now. */
async function recordClaudeBinary(claudeDir, findClaude) {
	const binary = claudeBinaryPath(claudeDir);
	const kind = await binaryRecord(binary);
	if (kind === "broken") return [kept(binary)];
	const claude = findClaude && (kind === "none" || kind === "auto") ? await findClaude() : null;
	return claude && await writeIfChanged(binary, JSON.stringify({
		path: claude,
		auto: true
	}, null, 2) + "\n") ? [`recorded the claude binary at ${claude}`] : [];
}
/** Whether the record is an install's own, for an uninstall to take out; `said` when it is kept because it doesn't parse. */
async function ownBinaryRecord(claudeDir) {
	const file = claudeBinaryPath(claudeDir);
	const kind = await binaryRecord(file);
	return {
		file,
		isOurs: kind === "auto",
		said: kind === "broken" ? [kept(file)] : []
	};
}
async function binaryRecord(file) {
	let text;
	try {
		text = await fs.readFile(file, "utf8");
	} catch {
		return "none";
	}
	try {
		const record = JSON.parse(text);
		if (record?.auto === true) return "auto";
		return typeof record?.path === "string" && record.path !== "" ? "hand" : "broken";
	} catch {
		return "broken";
	}
}
const WORDS = {
	"claude-code": {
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
	},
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
//#region src/install/hidden-launch.ts
/** wscript.exe, by its full path, so no other program of that name is found first. */
const wscriptPath = (env = process.env) => path.win32.join(env.SystemRoot || "C:\\Windows", "System32", "wscript.exe");
/** The command Windows runs: wscript in batch mode (no prompts, no logo), with the JScript engine, on `launcher`, then `args`. */
const launchCommand = (launcher, args = "") => `"${wscriptPath()}" //B //NoLogo //E:JScript "${launcher}"${args ? ` ${args}` : ""}`;
/** The launcher `launchCommand` names in a command; null for any other command. */
const launcherOf = (command) => command ? /^"[^"]+\\wscript\.exe" \/\/B \/\/NoLogo \/\/E:JScript "([^"]+)"/i.exec(command)?.[1] ?? null : null;
/** A literal JScript and JSON both read: JSON, with every character outside printable ASCII as \uXXXX. */
const asciiLiteral = (value) => JSON.stringify(value).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
/**
* The launcher: runs `"<node>" "<script>" <args>` hidden. With `link`, the link Windows gives it goes
* to node in ISOPLAN_CONNECT_URL, never on a command line, as the Mac handler passes it.
*/
function hiddenLauncher(node, script, { args = "", link = false } = {}) {
	const command = `"${node}" "${script}"${args ? ` ${args}` : ""}`;
	return [
		"// Isoplan: starts node with no window. The plugin's install wrote this file; uninstall removes it.",
		`var isoplan = ${asciiLiteral({
			node,
			script
		})};`,
		"var shell = new ActiveXObject(\"WScript.Shell\");",
		...link ? ["shell.Environment(\"PROCESS\")(\"ISOPLAN_CONNECT_URL\") = WScript.Arguments(0);"] : [],
		`shell.Run(${asciiLiteral(command)}, 0, false);`,
		""
	].join("\r\n");
}
/** The node and script a launcher names, as hiddenLauncher writes them; null when it isn't one. */
function launcherPaths(text) {
	const line = text ? /^var isoplan = (.*);\r?$/m.exec(text)?.[1] : void 0;
	try {
		return line ? JSON.parse(line) : null;
	} catch {
		return null;
	}
}
/** conhost.exe, by its full path, so no other program of that name is found first. */
const conhostPath = (env = process.env) => path.win32.join(env.SystemRoot || "C:\\Windows", "System32", "conhost.exe");
/** The command Windows runs where Script Host is off: conhost with no window, on `"<node>" "<script>" <args>`. */
const headlessCommand = (node, script, args = "") => `"${conhostPath()}" --headless "${node}" "${script}"${args ? ` ${args}` : ""}`;
/** The node and script `headlessCommand` names in a command; null for any other command. */
function headlessPaths(command) {
	const m = command ? /^"[^"]+\\conhost\.exe" --headless "([^"]+)" "([^"]+)"/i.exec(command) : null;
	return m ? {
		node: m[1],
		script: m[2]
	} : null;
}
const SCRIPT_HOST_KEYS = ["HKCU\\Software\\Microsoft\\Windows Script Host\\Settings", "HKLM\\Software\\Microsoft\\Windows Script Host\\Settings"];
/** Whether Windows Script Host is turned off for this person or this computer (`Enabled` set to 0). */
async function scriptHostOff(run) {
	for (const key of SCRIPT_HOST_KEYS) {
		const value = /\bEnabled[ \t]+REG_\w+[ \t]+(\S+)/i.exec((await run("reg", [
			"query",
			key,
			"/v",
			"Enabled"
		])).stdout)?.[1];
		if (value !== void 0 && /^(0|0x0+)$/i.test(value)) return true;
	}
	return false;
}
//#endregion
//#region src/install/stable-node.ts
/** The paths that follow the current Node version, for this platform and environment. */
function stableNodeCandidates(env, platform) {
	if (platform === "win32") {
		const join = path.win32.join;
		return [...env.NVM_SYMLINK ? [join(env.NVM_SYMLINK, "node.exe")] : [], ...env.FNM_DIR ? [join(env.FNM_DIR, "aliases", "default", "node.exe")] : []];
	}
	const join = path.posix.join;
	const brew = [...new Set([
		env.HOMEBREW_PREFIX,
		"/opt/homebrew",
		"/usr/local"
	].filter((p) => !!p))];
	return [...env.FNM_DIR ? [join(env.FNM_DIR, "aliases", "default", "bin", "node")] : [], ...brew.map((p) => join(p, "bin", "node"))];
}
/** The path to register for `node`: the first candidate that leads to the same binary, else its real path. */
async function stableNode(node, env, platform) {
	const real = await fs.realpath(node).catch(() => node);
	for (const candidate of stableNodeCandidates(env, platform)) if (await fs.realpath(candidate).catch(() => null) === real) return candidate;
	return real;
}
//#endregion
//#region src/install/link-handler.ts
const KEY = "HKCU\\Software\\Classes\\isoplan";
const OPEN_KEY = `${KEY}\\shell\\open`;
const COMMAND_KEY = `${OPEN_KEY}\\command`;
const LSREGISTER = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
const DESKTOP = "isoplan-connect.desktop";
const macAppPath = (claudeDir) => path.join(claudeDir, "isoplan", "Isoplan Connect.app");
const macMarker = (app) => path.join(app, "Contents", "Resources", "isoplan-handler.json");
const desktopPath = (h) => path.join(h.dataHome || path.join(h.home, ".local", "share"), "applications", DESKTOP);
/** The Windows launcher the open command runs. */
const linkLauncherPath = (claudeDir) => path.join(claudeDir, "isoplan", "open-link.js");
/** The Windows open command: wscript on the launcher, and the link. */
const windowsCommand = (launcher) => launchCommand(launcher, "\"%1\"");
/** The open command where Windows Script Host is off: conhost with no window, on node, the handler and the link. */
const headlessLinkCommand = (node, script) => headlessCommand(node, script, "\"%1\"");
/** The value `reg query` prints for a key's default or a named value, whatever the language of its "(Default)" label. */
const regValue = (stdout) => /REG_SZ[ \t]+(.*?)\s*$/m.exec(stdout)?.[1] ?? null;
const norm = (p) => p.replace(/\\/g, "/").toLowerCase();
const appleString = (text) => `"${text.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;
/** The macOS app's script: the link to node in the background, quoted by the shell's own rules. */
const macScript = (node, script) => [
	"on open location theURL",
	`\tdo shell script "ISOPLAN_CONNECT_URL=" & quoted form of theURL & " " & quoted form of ${appleString(node)} & " " & quoted form of ${appleString(script)} & " >/dev/null 2>&1 &"`,
	"end open location",
	""
].join("\n");
const exists$2 = (file) => fs.stat(file).then(() => true, () => false);
/** Whether a registration naming this node and this handler still works: both are there. */
const works = async (paths) => !!paths && typeof paths.node === "string" && typeof paths.script === "string" && await exists$2(paths.node) && await exists$2(paths.script);
/** A desktop entry's Exec argument, quoted as the Desktop Entry spec asks, then escaped as its strings are. */
const execArg = (value) => `"${value.replace(/(["`$\\])/g, "\\$1")}"`.replace(/\\/g, "\\\\");
/** The Linux desktop entry. */
const desktopEntry = (node, script) => [
	"[Desktop Entry]",
	"Type=Application",
	"Name=Isoplan Connect",
	`Exec=${execArg(node)} ${execArg(script)} %u`,
	"NoDisplay=true",
	"Terminal=false",
	"MimeType=x-scheme-handler/isoplan;",
	`X-Isoplan-Handler=${JSON.stringify({
		node,
		script
	})}`,
	""
].join("\n");
const desktopPaths = (entry) => {
	const line = entry ? /^X-Isoplan-Handler=(.*)$/m.exec(entry)?.[1] : void 0;
	try {
		return line ? JSON.parse(line) : null;
	} catch {
		return null;
	}
};
const linkHandlerLockPath = (claudeDir) => path.join(claudeDir, "isoplan", "link-handler.lock");
/** Registers the handler when none works; says what it changed. Another install registering at the same moment leaves it to that one. */
async function registerLinkHandler(given) {
	const lock = linkHandlerLockPath(given.claudeDir);
	if (!await takeLock(lock, process.pid, alive, false, Date.now(), { freshMs: 12e4 })) return [];
	try {
		return await register$1(given);
	} finally {
		await releaseLock(lock, process.pid).catch(() => {});
	}
}
async function register$1(given) {
	const h = {
		...given,
		node: await stableNode(given.node, given.env ?? process.env, given.platform)
	};
	const run = h.run ?? exec;
	const must = async (file, args) => {
		const r = await run(file, args);
		if (r.code !== 0) throw new Error(`${path.basename(file)} ${args[0] ?? ""} failed${r.code === null ? " to start" : ` (${r.code})`}`);
	};
	if (h.platform === "win32") {
		const current = regValue((await run("reg", [
			"query",
			COMMAND_KEY,
			"/ve"
		])).stdout);
		const off = await scriptHostOff(run);
		if (off && await works(headlessPaths(current))) return [];
		const launcher = launcherOf(current);
		if (!off && launcher && await works(launcherPaths(await fs.readFile(launcher, "utf8").catch(() => null)))) return [];
		const file = linkLauncherPath(h.claudeDir);
		if (!off) {
			await fs.mkdir(path.dirname(file), { recursive: true });
			await fs.writeFile(file, hiddenLauncher(h.node, h.script, { link: true }));
		}
		await must("reg", [
			"add",
			KEY,
			"/ve",
			"/d",
			"URL:Isoplan",
			"/f"
		]);
		await must("reg", [
			"add",
			KEY,
			"/v",
			"URL Protocol",
			"/d",
			"",
			"/f"
		]);
		await must("reg", [
			"add",
			OPEN_KEY,
			"/v",
			"FriendlyAppName",
			"/d",
			"Isoplan",
			"/f"
		]);
		await must("reg", [
			"add",
			COMMAND_KEY,
			"/ve",
			"/d",
			off ? headlessLinkCommand(h.node, h.script) : windowsCommand(file),
			"/f"
		]);
		return [`registered isoplan:// links to open ${h.script}, through ${off ? "conhost with no window, since Windows Script Host is turned off" : file}`];
	}
	if (h.platform === "darwin") {
		const app = macAppPath(h.claudeDir);
		const marker = JSON.stringify({
			node: h.node,
			script: h.script
		});
		const registered = await fs.readFile(macMarker(app), "utf8").then((t) => JSON.parse(t), () => null);
		if (await works(registered)) return [];
		const source = path.join(h.claudeDir, "isoplan", "connect.applescript");
		await fs.rm(app, {
			recursive: true,
			force: true
		});
		await fs.mkdir(path.dirname(source), { recursive: true });
		await fs.writeFile(source, macScript(h.node, h.script));
		try {
			await must("osacompile", [
				"-o",
				app,
				source
			]);
		} finally {
			await fs.rm(source, { force: true });
		}
		const plist = path.join(app, "Contents", "Info.plist");
		await must("plutil", [
			"-replace",
			"CFBundleIdentifier",
			"-string",
			"dev.isoplan.connect",
			plist
		]);
		await must("plutil", [
			"-replace",
			"CFBundleURLTypes",
			"-json",
			JSON.stringify([{
				CFBundleURLName: "Isoplan link",
				CFBundleURLSchemes: ["isoplan"]
			}]),
			plist
		]);
		await must("plutil", [
			"-replace",
			"LSUIElement",
			"-bool",
			"true",
			plist
		]);
		await must("codesign", [
			"--force",
			"--deep",
			"--sign",
			"-",
			app
		]);
		await fs.writeFile(macMarker(app), marker);
		await must(LSREGISTER, ["-f", app]);
		return [`registered isoplan:// links to open ${h.script}, through ${app}`];
	}
	if (h.platform === "linux") {
		const file = desktopPath(h);
		const want = desktopEntry(h.node, h.script);
		if ((await run("xdg-mime", [
			"query",
			"default",
			"x-scheme-handler/isoplan"
		])).stdout.trim() === DESKTOP && await works(desktopPaths(await fs.readFile(file, "utf8").catch(() => null)))) return [];
		await fs.mkdir(path.dirname(file), { recursive: true });
		await fs.writeFile(file, want);
		await must("xdg-mime", [
			"default",
			DESKTOP,
			"x-scheme-handler/isoplan"
		]);
		await run("update-desktop-database", [path.dirname(file)]);
		return [`registered isoplan:// links to open ${h.script}, through ${file}`];
	}
	return [];
}
/** Takes the handler out when it is this config folder's; says what it changed. */
async function unregisterLinkHandler(h) {
	const run = h.run ?? exec;
	if (h.platform === "win32") {
		const value = regValue((await run("reg", [
			"query",
			COMMAND_KEY,
			"/ve"
		])).stdout);
		const launcher = linkLauncherPath(h.claudeDir);
		await fs.rm(launcher, { force: true });
		if (!value || ![h.script, launcher].some((p) => norm(value).includes(norm(p)))) return [];
		await run("reg", [
			"delete",
			KEY,
			"/f"
		]);
		return ["removed the isoplan:// link handler"];
	}
	if (h.platform === "darwin") {
		const app = macAppPath(h.claudeDir);
		if (!await fs.stat(app).catch(() => null)) return [];
		await run(LSREGISTER, ["-u", app]);
		await fs.rm(app, {
			recursive: true,
			force: true
		});
		return [`removed the isoplan:// link handler, ${app}`];
	}
	if (h.platform === "linux") {
		const file = desktopPath(h);
		if (!(await fs.readFile(file, "utf8").catch(() => "")).includes(execArg(h.script))) return [];
		await fs.rm(file, { force: true });
		await run("update-desktop-database", [path.dirname(file)]);
		return [`removed the isoplan:// link handler, ${file}`];
	}
	return [];
}
//#endregion
//#region src/install/login-item.ts
/** What the item passes the wake hook. */
const LOGIN_ARG = "--login";
const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
/** A short id of the config folder, so each folder's item has its own name. */
const loginItemId = (claudeDir, platform) => createHash("sha256").update(normalPath(claudeDir, platform)).digest("hex").slice(0, 8);
const runValueName = (claudeDir) => `Isoplan runner ${loginItemId(claudeDir, "win32")}`;
const loginLauncherPath = (claudeDir) => path.join(claudeDir, "isoplan", "start-at-login.js");
const launchAgentLabel = (claudeDir) => `dev.isoplan.runner.${loginItemId(claudeDir, "darwin")}`;
const launchAgentPath = (home, claudeDir) => path.join(home, "Library", "LaunchAgents", `${launchAgentLabel(claudeDir)}.plist`);
const autostartPath = (h) => path.join(h.configHome || path.join(h.home, ".config"), "autostart", `isoplan-runner-${loginItemId(h.claudeDir, "linux")}.desktop`);
/** The Run value: wscript on the launcher. */
const windowsLoginCommand = (claudeDir) => launchCommand(loginLauncherPath(claudeDir));
const xml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const unxml = (text) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/**
* The LaunchAgent. AbandonProcessGroup, since launchd otherwise ends what is left in the job's
* process group once the job exits, and the job exits as soon as it has started the runner.
*/
const launchAgentPlist = (label, node, script) => [
	"<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
	"<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">",
	"<plist version=\"1.0\">",
	"<dict>",
	"	<key>Label</key>",
	`\t<string>${xml(label)}</string>`,
	"	<key>ProgramArguments</key>",
	"	<array>",
	...[
		node,
		script,
		LOGIN_ARG
	].map((arg) => `\t\t<string>${xml(arg)}</string>`),
	"	</array>",
	"	<key>RunAtLoad</key>",
	"	<true/>",
	"	<key>AbandonProcessGroup</key>",
	"	<true/>",
	"</dict>",
	"</plist>",
	""
].join("\n");
const plistPaths = (text) => {
	const args = text ? /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(text)?.[1] : void 0;
	const [node, script] = args ? [...args.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => unxml(m[1])) : [];
	return node && script ? {
		node,
		script
	} : null;
};
/** The XDG autostart entry. */
const autostartEntry = (node, script) => [
	"[Desktop Entry]",
	"Type=Application",
	"Name=Isoplan",
	"Comment=Starts Isoplan's runner when you log in",
	`Exec=${execArg(node)} ${execArg(script)} ${LOGIN_ARG}`,
	"Terminal=false",
	"NoDisplay=true",
	`X-Isoplan-Login=${JSON.stringify({
		node,
		script
	})}`,
	""
].join("\n");
const autostartPaths = (entry) => {
	const line = entry ? /^X-Isoplan-Login=(.*)$/m.exec(entry)?.[1] : void 0;
	try {
		return line ? JSON.parse(line) : null;
	} catch {
		return null;
	}
};
const read = (file) => fs.readFile(file, "utf8").catch(() => null);
/** Whether runner.json (`defaultsPath`, overridden by the person's `userPath`) has the runner start at login; on unless it says false. */
async function startsAtLogin(defaultsPath, userPath) {
	return (await loadSettings(nodeIo(), defaultsPath, userPath).catch(() => null))?.startAtLogin !== false;
}
const loginItemLockPath = (claudeDir) => path.join(claudeDir, "isoplan", "login-item.lock");
/** Registers the login item unless a working one is there; says what it changed. Another install registering at the same moment leaves it to that one. */
async function registerLoginItem(given) {
	const lock = loginItemLockPath(given.claudeDir);
	if (!await takeLock(lock, process.pid, alive, false, Date.now(), { freshMs: 12e4 })) return [];
	try {
		return await register(given);
	} finally {
		await releaseLock(lock, process.pid).catch(() => {});
	}
}
async function register(given) {
	const h = {
		...given,
		node: await stableNode(given.node, given.env ?? process.env, given.platform)
	};
	const run = h.run ?? exec;
	const must = async (file, args) => {
		const r = await run(file, args);
		if (r.code !== 0) throw new Error(`${path.basename(file)} ${args[0] ?? ""} failed${r.code === null ? " to start" : ` (${r.code})`}`);
	};
	if (h.platform === "win32") {
		const off = await scriptHostOff(run);
		const launcher = loginLauncherPath(h.claudeDir);
		const current = regValue((await run("reg", [
			"query",
			RUN_KEY,
			"/v",
			runValueName(h.claudeDir)
		])).stdout);
		if (off) {
			const want = headlessCommand(h.node, h.script, LOGIN_ARG);
			if (current?.toLowerCase() === want.toLowerCase() && await works(headlessPaths(current))) return [];
			await fs.rm(launcher, { force: true });
			await must("reg", [
				"add",
				RUN_KEY,
				"/v",
				runValueName(h.claudeDir),
				"/d",
				want,
				"/f"
			]);
			return ["set the runner to start at login, through conhost with no window, since Windows Script Host is turned off"];
		}
		const want = windowsLoginCommand(h.claudeDir);
		if (current?.toLowerCase() === want.toLowerCase() && await works(launcherPaths(await read(launcher)))) return [];
		await fs.mkdir(path.dirname(launcher), { recursive: true });
		await fs.writeFile(launcher, hiddenLauncher(h.node, h.script, { args: LOGIN_ARG }));
		await must("reg", [
			"add",
			RUN_KEY,
			"/v",
			runValueName(h.claudeDir),
			"/d",
			want,
			"/f"
		]);
		return [`set the runner to start at login, through ${launcher}`];
	}
	if (h.platform === "darwin") {
		const file = launchAgentPath(h.home, h.claudeDir);
		const label = launchAgentLabel(h.claudeDir);
		if (await works(plistPaths(await read(file)))) return [];
		await run("launchctl", ["bootout", `gui/${h.uid}/${label}`]);
		await fs.mkdir(path.dirname(file), { recursive: true });
		await fs.writeFile(file, launchAgentPlist(label, h.node, h.script));
		await must("launchctl", [
			"bootstrap",
			`gui/${h.uid}`,
			file
		]);
		return [`set the runner to start at login, through ${file}`];
	}
	if (h.platform === "linux") {
		const file = autostartPath(h);
		if (await works(autostartPaths(await read(file)))) return [];
		await fs.mkdir(path.dirname(file), { recursive: true });
		await fs.writeFile(file, autostartEntry(h.node, h.script));
		return [`set the runner to start at login, through ${file}`];
	}
	return [];
}
/** Takes this config folder's login item out; says what it changed. */
async function unregisterLoginItem(h) {
	const run = h.run ?? exec;
	const removed = (where) => [`took out the runner's start at login (${where})`];
	if (h.platform === "win32") {
		const name = runValueName(h.claudeDir);
		const had = (await run("reg", [
			"query",
			RUN_KEY,
			"/v",
			name
		])).code === 0;
		if (had) await run("reg", [
			"delete",
			RUN_KEY,
			"/v",
			name,
			"/f"
		]);
		const launcher = loginLauncherPath(h.claudeDir);
		const hadLauncher = !!await fs.stat(launcher).catch(() => null);
		await fs.rm(launcher, { force: true });
		return had || hadLauncher ? removed(`${RUN_KEY}\\${name}`) : [];
	}
	if (h.platform === "darwin") {
		const file = launchAgentPath(h.home, h.claudeDir);
		if (!await fs.stat(file).catch(() => null)) return [];
		await fs.rm(file, { force: true });
		await run("launchctl", ["bootout", `gui/${h.uid}/${launchAgentLabel(h.claudeDir)}`]);
		return removed(file);
	}
	if (h.platform === "linux") {
		const file = autostartPath(h);
		if (!await fs.stat(file).catch(() => null)) return [];
		await fs.rm(file, { force: true });
		return removed(file);
	}
	return [];
}
//#endregion
//#region src/install/runner-copy.ts
/** Where install copies the runner and the defaults it reads, under the plugin's own layout. */
const runnerAppDir = (claudeDir) => path.join(claudeDir, "isoplan", "runner", "app");
const RUNNER_FILES = [
	"config.json",
	"runner.json",
	"secret-patterns.json",
	"personal-data-patterns.json",
	"usage-model-names.json",
	"prompts/instructions.md",
	"prompts/instructions-codex.md",
	"prompts/question.md",
	"prompts/brief.md",
	"prompts/spin-off.md",
	"prompts/naming.md",
	"prompts/expert-grounding.md",
	"prompts/expert-read.md",
	"prompts/expert-question.md",
	"prompts/expert-role-junior.md",
	"prompts/expert-role-first.md",
	"prompts/expert-role-senior.md",
	"prompts/expert-senior-answer.md",
	"prompts/expert-what-was-learned.md",
	"prompts/expert-learned-elsewhere.md",
	"prompts/expert-removed.md",
	"prompts/expert-grounding-what-was-learned.md",
	"prompts/expert-judge.md",
	"prompts/correction.md",
	"prompts/expert-draft.md",
	"prompts/task-session.md",
	"prompts/employee-grounding.md",
	"prompts/employee-read.md",
	"prompts/employee-grounding-what-it-learned.md",
	"prompts/employee-run.md",
	"prompts/employee-correction.md",
	"prompts/employee-what-it-learned.md",
	"prompts/expert-correction.md",
	"prompts/employee-after-approval.md",
	"prompts/employee-flowchart-grounding.md",
	"prompts/employee-flowchart-step.md",
	"prompts/employee-flowchart-tool-step.md",
	"prompts/employee-flowchart-give-outputs-again.md",
	"prompts/employee-flowchart-step-only-show.md",
	"prompts/employee-feedback-step.md",
	"prompts/employee-builder-session.md",
	"prompts/employee-builder-from-suggestion.md",
	"prompts/employee-builder-system.md",
	"prompts/multiplayer-colleague.md",
	"prompts/multiplayer-colleague-codex.md",
	"prompts/joined-after-esc.md",
	"prompts/multiplayer-watch.md",
	"prompts/multiplayer-points.md",
	"prompts/multiplayer-brief-in-codex.md",
	"prompts/multiplayer-lines-in-codex.md",
	"prompts/conflict-check-tool.md",
	"prompts/conflict-found.md",
	"prompts/conflict-proposed.md",
	"prompts/conflict-line.md",
	"prompts/late-reply-line.md",
	"prompts/note-nothing-left.md",
	"prompts/note-goes-on.md",
	"prompts/note-the-rest.md",
	"prompts/hand-over-tool.md",
	"prompts/taken-by-key.md",
	"prompts/taken-after-esc.md",
	"dist/connect.js",
	"dist/count-usage.js",
	"dist/runner.js"
];
/** A file's name in the copy: the bundle is an ES module and no package.json beside the copy says so, so it is .mjs, as wake.mjs is. */
const copiedAs = (file) => file.replace(/\.js$/, ".mjs");
/** The runner's copy, which wake.json names. */
const runnerScriptPath = (claudeDir) => path.join(runnerAppDir(claudeDir), copiedAs("dist/runner.js"));
/** The link handler's copy, which the operating system runs for an isoplan:// link. */
const connectScriptPath = (claudeDir) => path.join(runnerAppDir(claudeDir), copiedAs("dist/connect.js"));
const copiedFromPath = (claudeDir) => path.join(claudeDir, "isoplan", "runner", "copied-from.json");
/** The agent's copy of the plugin in the folder `root`. Each agent reads a plugin.json of its own there; Codex takes Claude Code's when it has none. */
async function pluginCopy(agent, root) {
	for (const folder of agent === "codex" ? [".codex-plugin", ".claude-plugin"] : [".claude-plugin"]) {
		const version = await fs.readFile(path.join(root, folder, "plugin.json"), "utf8").then((text) => JSON.parse(text).version).catch(() => null);
		if (typeof version === "string") return {
			agent,
			version
		};
	}
	return {
		agent,
		version: null
	};
}
/** The copy of the plugin the runner in place came from; null when none is there, or an earlier version put it there. */
async function runnerCopiedFrom(claudeDir) {
	try {
		const { agent, version, code } = JSON.parse(await fs.readFile(copiedFromPath(claudeDir), "utf8"));
		if (typeof agent !== "string" || typeof code !== "string" || code !== await runnerCode(runnerScriptPath(claudeDir))) return null;
		return {
			agent,
			version: typeof version === "string" ? version : null
		};
	} catch {
		return null;
	}
}
/** Whether the runner in place is another agent's, from a newer version of the plugin than `mine`. */
async function isNewerInPlace(claudeDir, mine) {
	const there = await runnerCopiedFrom(claudeDir);
	return !!there && there.agent !== mine.agent && compareVersions(mine.version, there.version) < 0;
}
/** Whether `mine` replaces the copy that came from `there` (the rules above). */
function replaces(mine, there) {
	if (!there || there.agent === mine.agent) return true;
	const order = compareVersions(mine.version, there.version);
	return order > 0 || order === 0 && mine.agent === "claude-code";
}
/**
* Copies the runner's files from the plugin's folder `root`, and records whose they are; true when
* any changed. Call it under the install's lock, and only for a copy that `replaces` the one in
* place. Every file is read before one is written: Codex removes a version's folder as it updates
* the plugin, though a session is still running from it, and half a copy would be left.
*/
async function copyRunner(claudeDir, root, mine) {
	const texts = await Promise.all(RUNNER_FILES.map((file) => fs.readFile(path.join(root, file), "utf8")));
	let copied = false;
	for (const [i, file] of RUNNER_FILES.entries()) if (await writeIfChanged(path.join(runnerAppDir(claudeDir), copiedAs(file)), texts[i])) copied = true;
	await writeIfChanged(copiedFromPath(claudeDir), JSON.stringify({
		agent: mine.agent,
		version: mine.version,
		code: await runnerCode(runnerScriptPath(claudeDir))
	}, null, 2) + "\n");
	return copied;
}
//#endregion
//#region src/install/machine-part.ts
/**
* Copies the runner and wake.mjs into place, unless another agent's newer copy of the plugin put them there
* (runner-copy.ts), and records who installed them. Says what it changed.
*/
async function putMachineFiles({ claudeDir, by, runnerFrom, wakeSource, waitMs = INSTALL_WAIT_MS }) {
	return underInstallLock(claudeDir, async () => {
		const changes = [];
		const script = wakeScriptPath(claudeDir);
		const mine = runnerFrom ? await pluginCopy(by.agent, runnerFrom) : null;
		const isOurs = !mine || replaces(mine, await runnerCopiedFrom(claudeDir));
		if (runnerFrom && mine && isOurs && await copyRunner(claudeDir, runnerFrom, mine)) changes.push(`copied the runner to ${runnerAppDir(claudeDir)}`);
		if ((isOurs || !await exists$1(script)) && await writeIfChanged(script, await fs.readFile(wakeSource, "utf8"))) changes.push(`copied the wake hook to ${script}`);
		const runner = runnerFrom ? runnerScriptPath(claudeDir) : void 0;
		if (by.agent === "claude-code") {
			const record = {
				dataLayer: by.dataLayer,
				...runner && { runner }
			};
			if (await writeRecord$1(claudeDir, record)) changes.push(`recorded the data layer at ${by.dataLayer}${runner ? ` and the runner at ${runner}` : ""}`);
			return changes;
		}
		const wake = await readRecordFile(wakeRecordPath(claudeDir));
		if (wake.kind === "unreadable") throw wake.err;
		const { dataLayer, disabled } = wakeRecordIn(wake);
		if (runner && await writeRecord$1(claudeDir, disabled ? {
			disabled,
			runner
		} : dataLayer ? {
			dataLayer,
			runner
		} : { runner })) changes.push(`recorded the runner at ${runner}`);
		if (await recordAgent(claudeDir, by.agent, by.setUp)) changes.push(`recorded that Isoplan is set up for ${agentWords(by.agent).name}, whose plugin is in ${by.setUp.plugin}`);
		return changes;
	}, waitMs);
}
const writeRecord$1 = (claudeDir, record) => writeIfChanged(wakeRecordPath(claudeDir), JSON.stringify(record, null, 2) + "\n");
/** Clears what an uninstall that failed, or whose process has gone, left: its lock and log. `agent`'s plugin is wanted after all; another agent's uninstall that failed still holds off, and its log says why. */
async function clearFailedUninstall(claudeDir, agent) {
	const failed = await heldOffFor(claudeDir);
	if (failed && failed !== agent) return [];
	const changes = [];
	for (const file of [uninstallLogPath(claudeDir), uninstallLockPath(claudeDir)]) if (await fs.rm(file).then(() => true, () => false)) changes.push(`removed ${file}, left by an uninstall that didn't finish`);
	return changes;
}
/** Registers the link handler and the login item with the operating system, where each is given its place; says what it changed. The files they run are in place by now. */
async function registerWithSystem({ claudeDir, runnerFrom, linkHandler, loginItem }) {
	const changes = [];
	if (linkHandler) changes.push(...await registerLinkHandler({
		...linkHandler,
		claudeDir,
		script: connectScriptPath(claudeDir)
	}).catch((err) => [`couldn't register isoplan:// links: ${String(err?.message ?? err)}`]));
	if (loginItem) {
		const item = {
			...loginItem,
			claudeDir,
			script: wakeScriptPath(claudeDir)
		};
		const on = await startsAtLogin(path.join(runnerFrom, "runner.json"), path.join(claudeDir, "isoplan", "runner.json"));
		changes.push(...await (on ? registerLoginItem(item) : unregisterLoginItem(item)).catch((err) => [`couldn't ${on ? "set the runner to start" : "take out the runner's start"} at login: ${String(err?.message ?? err)}`]));
	}
	return changes;
}
const exists$1 = (file) => fs.stat(file).then(() => true, () => false);
//#endregion
//#region src/install/stop-runner.ts
/**
* Ends the runner its lock names, and waits up to `waitMs` for it to exit; its worker and forks
* follow its supervisor. One whose lock is stale (not kept fresh, after a sleep, say) is ended only
* when its pid is alive and its command line runs this folder's copy of the runner, or the desktop
* app install put in place, since after a
* reboot the pid may name another process. True when one was ended.
*/
async function stopOurRunner(claudeDir, { isAlive = alive, kill = killTree, now = Date.now, commandOf, waitMs = 0 } = {}) {
	const file = runnerLockPath(claudeDir);
	const lock = await readLock(file);
	const pid = lock?.pid;
	if (!lock || !pid || !isAlive(pid)) return false;
	if (now() - lock.mtimeMs >= 9e4) {
		const command = commandOf ? await commandOf(pid) : null;
		const ours = [runnerScriptPath(claudeDir), (await recordedApp(claudeDir))?.dir].filter((p) => !!p).map((p) => normalPath(p).toLowerCase());
		if (!command || !ours.some((p) => command.replace(/\\/g, "/").toLowerCase().includes(p))) return false;
	}
	try {
		kill(pid);
	} catch {}
	for (const until = now() + waitMs; isAlive(pid) && now() < until;) await new Promise((r) => setTimeout(r, 100));
	await releaseLock(file, pid);
	return true;
}
/**
* Ends `pid` and what it started. On Windows a child outlives its parent, so the whole tree goes
* at once (taskkill /T, hidden), and no fork keeps the runner's files open; elsewhere the
* supervisor's worker follows it, as its stdin closes, and ends its forks.
*/
function killTree(pid) {
	if (process.platform === "win32") spawnSync("taskkill", [
		"/pid",
		String(pid),
		"/T",
		"/F"
	], {
		windowsHide: true,
		stdio: "ignore"
	});
	else process.kill(pid);
}
/** The command line of process `pid`; null when it can't be read. */
async function processCommand(pid, platform = process.platform) {
	try {
		if (platform === "linux") return (await fs.readFile(`/proc/${pid}/cmdline`, "utf8")).replace(/\0/g, " ").trim() || null;
		const [file, args] = platform === "win32" ? ["powershell.exe", [
			"-NoProfile",
			"-NonInteractive",
			"-Command",
			`(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`
		]] : ["ps", [
			"-o",
			"command=",
			"-p",
			String(pid)
		]];
		const { stdout } = await promisify(execFile)(file, args, {
			windowsHide: true,
			timeout: 15e3
		});
		return stdout.trim() || null;
	} catch {
		return null;
	}
}
//#endregion
//#region src/data-layer/agent-events/saved-state.ts
/** The folder the states of `source`'s sessions are in. */
const agentSessionsDir = (claudeDir, source) => path.join(claudeDir, "isoplan", "agent-sessions", source);
//#endregion
//#region src/runner/codex-record.ts
const codexRecordPath = (claudeDir) => path.join(claudeDir, "isoplan", "codex.json");
//#endregion
//#region src/update/codex-update-files.ts
const codexUpdateRecordPath = (claudeDir) => path.join(claudeDir, "isoplan", "codex-update.json");
const codexUpdateLockPath = (claudeDir) => path.join(claudeDir, "isoplan", "codex-update.lock");
//#endregion
//#region src/install/uninstall.ts
const WRITTEN = [
	"runner",
	"pipe",
	"pairing.json",
	"pairing.lock",
	"pairing.write.lock",
	"live",
	"logs",
	"titles",
	"released",
	"waits",
	"answers",
	"handoffs",
	"windows",
	"offices",
	"approved.json",
	"update.json",
	"update.lock",
	"codex-update.json",
	"codex-update.lock",
	"link-handler.lock",
	"login-item.lock",
	"install.lock",
	"starts",
	"messages",
	"heard",
	"remote-names.json",
	"no-hooks",
	"introduced.json",
	"introduced-codex.json",
	"agent-sessions",
	"codex.json",
	"profile/account.json"
];
const SESSION_TRACES = [
	"live",
	"titles",
	"released",
	"waits",
	"answers",
	"windows",
	"offices",
	"approved.json",
	"update.json",
	"update.lock",
	"messages",
	"heard",
	"introduced.json",
	"introduced-codex.json"
];
function removals() {
	const changes = [];
	const remove = async (file) => {
		if (!await exists(file)) return;
		await fs.rm(file, {
			recursive: true,
			force: true,
			maxRetries: 5
		});
		if (!changes.includes(`removed ${file}`)) changes.push(`removed ${file}`);
	};
	const stopped = (why) => ({
		changes: [...changes, why],
		isDone: false
	});
	return {
		changes,
		remove,
		stopped
	};
}
const nameOf = (agent) => agentWords(agent)?.name ?? agent;
const installedAgain = (agent) => `stopped: ${nameOf(agent)} lists the plugin as installed again`;
/** Takes Isoplan out for one agent: its own part alone while another still has the plugin, else everything. */
async function uninstall$1(paths, options = {}) {
	const { agent = "claude-code" } = options;
	return await isUsedByOthers(paths, agent) ? leave(paths, agent, options) : uninstallAll(paths, agent, options);
}
/** Whether an agent other than `agent` still has the plugin here, so what they share stays. */
async function isUsedByOthers(place, agent) {
	return Object.entries(await agentStates(place)).some(([other, state]) => other !== agent && isHeld(state));
}
const writeRecord = (claudeDir, record) => writeIfChanged(wakeRecordPath(claudeDir), JSON.stringify(record, null, 2) + "\n");
async function optOutClaude(claudeDir, runner) {
	const record = {
		disabled: true,
		...runner && { runner }
	};
	return await writeRecord(claudeDir, record) ? [`marked the wake hook as uninstalled in ${wakeRecordPath(claudeDir)}, so the plugin won't put it back`] : [];
}
/**
* Takes out what `agent` alone has, for the agents that stay: they go on with the runner, the pairing
* and the rest. The runner reads what wake.json says of Claude Code as it goes (recordedState), so it
* stops reporting its sessions without starting again. Throws when settings.json can't be merged into.
*/
async function leave(paths, agent, { optOut = false, confirm, ownParts = {} }) {
	const { claudeDir } = paths;
	const { changes, remove, stopped } = removals();
	if (confirm && !await confirm()) return stopped(installedAgain(agent));
	if (agent === "claude-code") {
		const autoUpdate = await takeOutAutoUpdate(paths);
		if (autoUpdate) changes.push(autoUpdate);
		for (const name of ["update.json", "update.lock"]) await remove(path.join(claudeDir, "isoplan", name));
		const binary = await ownBinaryRecord(claudeDir);
		if (binary.isOurs) await remove(binary.file);
		changes.push(...binary.said);
		if (optOut) changes.push(...await underInstallLock(claudeDir, async () => optOutClaude(claudeDir, (await readWakeRecord(claudeDir)).runner)));
		changes.push(...await takeOutWakeHooks(paths));
		if (!optOut) await underInstallLock(claudeDir, async () => {
			const { runner, dataLayer } = await readWakeRecord(claudeDir);
			if (!runner) return remove(wakeRecordPath(claudeDir));
			if (dataLayer && await writeRecord(claudeDir, { runner })) changes.push(`took Claude Code's data layer out of ${wakeRecordPath(claudeDir)}`);
		});
	} else {
		const setUp = (await otherAgents(claudeDir))[agent];
		if (setUp) changes.push(...await ownParts[agent]?.(setUp) ?? []);
		const told = agentSessionsDir(claudeDir, agent);
		await remove(told);
		await fs.rmdir(path.dirname(told)).catch(() => {});
		if (agent === "codex") for (const file of [
			codexRecordPath,
			codexUpdateRecordPath,
			codexUpdateLockPath
		]) await remove(file(claudeDir));
		if (await underInstallLock(claudeDir, () => recordAgent(claudeDir, agent, null))) changes.push(`took ${nameOf(agent)} out of ${agentsSetUpPath(claudeDir)}`);
	}
	await remove(uninstallLogPath(claudeDir));
	await remove(uninstallLockPath(claudeDir));
	const names = (await agentsWithPluginOn(paths)).map(nameOf).join(" and ");
	changes.push(`kept the runner, the pairing and the rest of what the agents share${names ? `, which ${names} still uses` : ""}`);
	return {
		changes,
		isDone: true
	};
}
/**
* Takes out everything install and the plugin put in place, in this order: the other agents' own
* parts; the running runner; under <claude dir>/isoplan the session locks; a wait of `settleMs`; the runner's copy and its records (environment, ledger, lock),
* the pairing credential, the logs, the title files and the released-report hashes, and
* claude-binary.json unless it was set by hand; then the wake
* hooks in settings.json, and wake.mjs and wake.json. What else is in the folder, the files a
* person writes, is kept, and the folder goes once it is empty. Throws when settings.json can't be
* merged, with the hooks and wake.mjs still in place and settings.json not written.
*/
async function uninstallAll(paths, agent, { optOut = false, settleMs = 0, confirm, runner = {}, linkHandler, loginItem, ownParts = {} }) {
	const { changes, remove, stopped } = removals();
	const dir = path.dirname(wakeScriptPath(paths.claudeDir));
	const isStillGone = async () => !confirm || await confirm() && !await isUsedByOthers(paths, agent);
	const reinstalled = installedAgain(agent);
	const wake = await readWakeRecord(paths.claudeDir);
	const hasClaude = agent === "claude-code" || wake.dataLayer !== null;
	const keepsOptOut = optOut || agent !== "claude-code" && wake.disabled;
	const takeOutLoginItem = async () => {
		if (!loginItem) return;
		const unregistered = unregisterLoginItem({
			...loginItem,
			claudeDir: paths.claudeDir,
			script: wakeScriptPath(paths.claudeDir)
		});
		changes.push(...await unregistered.catch((err) => [`couldn't take out the runner's start at login: ${String(err?.message ?? err)}`]));
	};
	if (!await isStillGone()) return stopped(reinstalled);
	for (const [other, setUp] of Object.entries(await otherAgents(paths.claudeDir))) changes.push(...await ownParts[other]?.(setUp) ?? []);
	const appDir = await recordedAppDir(paths.claudeDir);
	if (await stopOurRunner(paths.claudeDir, runner)) changes.push("stopped the runner, which answered for this machine's sessions");
	if (appDir && await exists(appDir)) await fs.rm(appDir, {
		recursive: true,
		force: true,
		maxRetries: 20,
		retryDelay: 250
	}).then(() => changes.push(`removed ${appDir}`), (err) => changes.push(`couldn't remove the desktop app at ${appDir}: ${err.message}`));
	const autoUpdate = hasClaude ? await takeOutAutoUpdate(paths) : null;
	if (autoUpdate) changes.push(autoUpdate);
	if (linkHandler) {
		const unregistered = unregisterLinkHandler({
			...linkHandler,
			claudeDir: paths.claudeDir,
			script: connectScriptPath(paths.claudeDir)
		});
		changes.push(...await unregistered.catch((err) => [`couldn't take out the isoplan:// link handler: ${String(err?.message ?? err)}`]));
	}
	if (hasClaude) await takeOutLoginItem();
	await remove(path.join(dir, "live"));
	if (settleMs) await new Promise((r) => setTimeout(r, settleMs));
	for (const name of WRITTEN) {
		if (!await isStillGone()) return stopped(reinstalled);
		await remove(path.join(dir, name));
	}
	const binary = await ownBinaryRecord(paths.claudeDir);
	if (binary.isOurs) await remove(binary.file);
	changes.push(...binary.said);
	if (confirm && (await Promise.all(SESSION_TRACES.map((name) => exists(path.join(dir, name))))).includes(true)) return stopped("stopped: a session still running the plugin wrote its files again; the hook stays, to try again on a later prompt");
	if (!await isStillGone()) return stopped(reinstalled);
	if (keepsOptOut) changes.push(...await optOutClaude(paths.claudeDir));
	if (hasClaude) changes.push(...await takeOutWakeHooks(paths));
	if (!hasClaude) await takeOutLoginItem();
	await remove(wakeScriptPath(paths.claudeDir));
	if (!keepsOptOut) await remove(wakeRecordPath(paths.claudeDir));
	await remove(agentsSetUpPath(paths.claudeDir));
	await remove(uninstallLogPath(paths.claudeDir));
	await remove(uninstallLockPath(paths.claudeDir));
	if (await fs.rmdir(dir).then(() => true, () => false)) changes.push(`removed ${dir}`);
	return {
		changes,
		isDone: true
	};
}
async function takeOutAutoUpdate({ claudeDir, settings }) {
	let added;
	try {
		added = JSON.parse(await fs.readFile(path.join(claudeDir, "isoplan", "update.json"), "utf8")).autoUpdateOn;
	} catch {
		return null;
	}
	const { marketplace, entry: left } = added && typeof added === "object" ? added : {};
	if (typeof marketplace !== "string" || typeof left !== "string") return null;
	const current = await readSettings(settings);
	const known = current.extraKnownMarketplaces;
	const entry = known && typeof known === "object" ? known[marketplace] : void 0;
	if (!entry || typeof entry !== "object" || entry.autoUpdate !== true || JSON.stringify(entry) !== left) return null;
	delete entry.autoUpdate;
	await writeSettings(settings, current);
	return `took out the auto-update the plugin turned on for the ${marketplace} marketplace in ${settings}`;
}
/**
* How long uninstall waits for a data layer to see its lock has gone: two of its passes
* (`streamSeconds`, with `defaultsPath` the mod's config.json and the person's config.json over
* it) and a second. Ten seconds when the config can't be read.
*/
async function settleMs(claudeDir, defaultsPath) {
	const config = await loadConfig(nodeIo(), defaultsPath, path.join(claudeDir, "isoplan", "config.json")).catch(() => null);
	return config ? (2 * config.streamSeconds + 1) * 1e3 : 1e4;
}
const exists = (file) => fs.stat(file).then(() => true, () => false);
//#endregion
//#region src/install/install.ts
/**
* Copies `wakeSource` (dist/wake.js) into place, records `dataLayer`, and adds or updates the hooks.
* With `runnerFrom` (the plugin's folder) it copies the runner too, and records the copy.
* Returns what it changed, [] when it was all there. Throws when settings.json can't be merged.
* With `auto` (the plugin's data layer) it does nothing once the hook has been uninstalled, but
* finish what that uninstall left (a wake.mjs no hook names), or once Claude Code lists the plugin
* `dataLayer` belongs to as uninstalled: a session that loaded it before then still runs it.
*
* A background uninstall that is running is waited for, up to `waitMs`; one still running then
* leaves the plugin's data layer doing nothing (its next start tries again), and the install
* script failing. An uninstall that failed, or whose process has gone, leaves its lock and log,
* which go now, since the plugin is wanted after all.
*/
async function installWake(paths, dataLayer, wakeSource, { auto = false, runnerFrom, findClaude, waitMs = INSTALL_WAIT_MS, linkHandler, loginItem } = {}) {
	const { claudeDir } = paths;
	if (auto && (await readWakeRecord(claudeDir)).disabled) return finishOptOut(paths);
	if (auto && await pluginState(paths, dataLayer) === "uninstalled") return [];
	if (!await waitForUninstall(claudeDir, waitMs)) {
		if (auto) return [];
		throw new Error(`an uninstall is running (${uninstallLockPath(claudeDir)}); try again once it is done`);
	}
	await checkWakeHooks(paths);
	return [
		...await putMachineFiles({
			claudeDir,
			by: {
				agent: "claude-code",
				dataLayer
			},
			runnerFrom,
			wakeSource,
			waitMs
		}),
		...await recordClaudeBinary(claudeDir, findClaude),
		...await clearFailedUninstall(claudeDir, "claude-code"),
		...runnerFrom ? await registerWithSystem({
			claudeDir,
			runnerFrom,
			linkHandler,
			loginItem
		}) : [],
		...await putInWakeHooks(paths)
	];
}
async function finishOptOut(paths) {
	const { claudeDir } = paths;
	if (await hasWakeHooks(paths) || !await waitForUninstall(claudeDir, 0)) return [];
	const changes = [];
	const left = Object.keys(await agentStates(paths)).filter((agent) => agent !== "claude-code").length ? [] : [wakeScriptPath(claudeDir)];
	for (const file of [
		...left,
		uninstallLogPath(claudeDir),
		uninstallLockPath(claudeDir)
	]) if (await fs.rm(file).then(() => true, () => false)) changes.push(`removed ${file}, left by an uninstall`);
	return changes;
}
//#endregion
//#region src/install/machine-start.ts
/** Starts `node <args>` detached and hidden, without waiting for it. */
const spawnHidden = (args, dir, env) => spawn(process.execPath, args, {
	cwd: dir,
	env,
	detached: true,
	stdio: "ignore",
	windowsHide: true
}).on("error", () => {}).unref();
/**
* Where this machine finds the claude binary, and keeps the isoplan:// link handler and the login item (src/install).
* With $ISOPLAN_NO_OS_REGISTRATION set, as a test that runs a bundle sets it, neither is named, so the
* install registers nothing with the operating system: no registry key, LaunchAgent or desktop entry
* of the person running the tests is touched.
*/
const systemPlaces = () => ({
	findClaude: () => findClaude(process.env, process.platform, os.homedir()),
	...process.env.ISOPLAN_NO_OS_REGISTRATION ? {} : {
		linkHandler: {
			platform: process.platform,
			home: os.homedir(),
			dataHome: process.env.XDG_DATA_HOME,
			node: process.execPath
		},
		loginItem: {
			platform: process.platform,
			home: os.homedir(),
			configHome: process.env.XDG_CONFIG_HOME,
			uid: process.getuid?.(),
			node: process.execPath
		}
	}
});
/** This computer, for the desktop app. */
const appComputer = () => ({
	platform: process.platform,
	arch: process.arch,
	home: os.homedir(),
	env: process.env
});
//#endregion
//#region src/install/main.ts
const here = path.dirname(fileURLToPath(import.meta.url));
const claudeDir = claudePaths(process.env, os.homedir()).dir;
const paths = {
	claudeDir,
	settings: path.join(claudeDir, "settings.json"),
	plugins: pluginsDir(claudeDir, process.env),
	managed: managedDir(process.platform),
	pluginDirs: pluginDirsOf(process.env)
};
const RUNNER_EXIT_MS = 1e4;
const uninstall = process.argv.includes("--uninstall");
const places = systemPlaces();
try {
	const settle = () => settleMs(claudeDir, path.join(here, "..", "config.json"));
	const changes = uninstall ? (await uninstall$1(paths, {
		optOut: true,
		settleMs: await settle(),
		runner: {
			commandOf: processCommand,
			waitMs: RUNNER_EXIT_MS
		},
		ownParts: { codex: codexOwnParts(claudeDir) },
		...places
	})).changes : await installWake(paths, path.join(here, "data-layer.js"), path.join(here, "wake.js"), {
		runnerFrom: path.join(here, ".."),
		...places
	});
	for (const change of changes) console.log(change);
	if (!changes.length) console.log(uninstall ? "Nothing of Isoplan's was installed; nothing to remove." : "The wake hook is already installed; nothing changed.");
	if (!uninstall) {
		if (!await fs.stat(claudeBinaryPath(claudeDir)).catch(() => null)) console.log("Couldn't find the claude binary, so the runner can't answer for this machine's sessions; set its path in " + claudeBinaryPath(claudeDir) + " as { \"path\": \"...\" }.");
		if (await recordEnv(claudeDir, process.env)) console.log(`recorded the runner's environment in ${runnerEnvPath(claudeDir)}`);
		if (!await isNewerInPlace(claudeDir, await pluginCopy("claude-code", path.join(here, "..")))) for (const change of (await installApp({
			...appComputer(),
			claudeDir,
			from: path.join(here, "..")
		})).changes) console.log(change);
		const runner = await startRunner({
			claudeDir,
			spawn: spawnHidden
		});
		console.log({
			started: "Started the runner, which answers for this machine's sessions.",
			running: "The runner is already running.",
			"held-off": `The runner is holding off for now (the office server didn't want it, or it kept crashing); see ${path.join(claudeDir, "isoplan", "logs", "runner.log")}.`,
			"not-installed": "The runner wasn't started: its copy isn't in place."
		}[runner]);
		const config = await loadConfig(nodeIo(), path.join(here, "..", "config.json"), path.join(claudeDir, "isoplan", "config.json"));
		if (runner === "started") console.log(`The runner reports this machine's sessions from the last ${config.lightsOffHours} hours to ${officesOf(config).map((o) => o.server).join(", ")} as it starts.`);
	}
} catch (err) {
	process.stderr.write(`isoplan install: ${err.message}\n`);
	process.exitCode = 1;
}
//#endregion
export {};
