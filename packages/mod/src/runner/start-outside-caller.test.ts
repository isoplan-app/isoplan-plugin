import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { build } from "rolldown";
import { afterEach, expect, test, vi } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { alive } from "../wake/lock.js";
import { startOutsideCaller, windowsArgument } from "./start-outside-caller.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

const onWindows = process.platform === "win32";

// Every process a test started, by the pid it wrote, ended whatever the test found.
const started: number[] = [];
afterEach(() => {
  for (const pid of started.splice(0)) {
    try {
      process.kill(pid);
    } catch {
      // Ended with its caller, as it should.
    }
  }
});

const until = async (done: () => boolean, what: string, ms = 30000) => {
  for (const end = Date.now() + ms; !done(); await new Promise((r) => setTimeout(r, 50))) if (Date.now() > end) throw new Error(`never happened: ${what}`);
};

// Stands in for the runner: says what it got, and stays until it is ended (a minute at most).
const STAYS = `import fs from "node:fs";
const [, , out, ...args] = process.argv;
fs.writeFileSync(out + ".part", JSON.stringify({ pid: process.pid, args, cwd: process.cwd(), env: process.env }));
fs.renameSync(out + ".part", out);
setTimeout(() => {}, 60000);
`;

function folder() {
  // Spaces and letters outside ASCII, as a person's own folder may have.
  const dir = path.join(tempRoot(), "José 张 x");
  fs.mkdirSync(dir, { recursive: true });
  const stays = path.join(dir, "stays.mjs");
  fs.writeFileSync(stays, STAYS);
  const said = async (name: string) => {
    const file = path.join(dir, name);
    await until(() => fs.existsSync(file), `${name} was written`);
    const seen = JSON.parse(fs.readFileSync(file, "utf8")) as { pid: number; args: string[]; cwd: string; env: Record<string, string> };
    started.push(seen.pid);
    return seen;
  };
  return { dir, stays, said, out: (name: string) => path.join(dir, name) };
}

test("arguments are quoted as Windows programs read them", () => {
  expect(["plain", "", "a b", 'say "hi"', "C:\\a b\\", 'C:\\x\\"', "C:\\no-space\\"].map(windowsArgument)).toEqual(["plain", '""', '"a b"', '"say \\"hi\\""', '"C:\\a b\\\\"', '"C:\\x\\\\\\""', "C:\\no-space\\"]);
});

test("it starts in the folder, with the arguments and exactly the environment it is given", async () => {
  const f = folder();
  const args = ["a b", 'q"uo\\"te\\', "José 张", ""];
  // What a program can't start without on Windows, and values that could be misread on the way.
  const env = { SystemRoot: process.env.SystemRoot ?? "", PATH: process.env.PATH ?? process.env.Path ?? "", TRICKY: `a=b "c" $d %PATH% 'e'\\`, NAMED: "José 张", LONG: "x".repeat(20000) };
  const as = await startOutsideCaller([f.stays, f.out("it"), ...args], f.dir, env);
  expect(as).toBe(onWindows ? "outside" : "child");
  const seen = await f.said("it");
  expect(seen.args).toEqual(args);
  expect(fs.realpathSync(seen.cwd)).toBe(fs.realpathSync(f.dir));
  expect(seen.env).toMatchObject({ TRICKY: env.TRICKY, NAMED: env.NAMED, LONG: env.LONG });
  expect(Object.keys(seen.env).filter((name) => /^(ISOPLAN|VITEST|CLAUDE|CODEX)/i.test(name))).toEqual([]);
}, 60000);

test.runIf(onWindows).each([
  ["PowerShell isn't there", { powershell: "C:\\nowhere\\powershell.exe" }],
  ["Windows refuses", { powershell: path.join(process.env.SystemRoot ?? "", "System32", "whoami.exe") }],
  ["Windows doesn't answer in time", { waitMs: 1 }],
])("a plain hidden child is started when %s", async (_, options) => {
  const f = folder();
  expect(await startOutsideCaller([f.stays, f.out("it")], f.dir, undefined, options)).toBe("child");
  await f.said("it");
}, 60000);

// The module as a script that runs without vitest, and a caller that starts one runner outside itself
// and one as a plain detached child, waits for both, and says so. It then stays: the test ends it.
async function caller(f: ReturnType<typeof folder>): Promise<string> {
  const module = path.join(f.dir, "start-outside-caller.mjs");
  await build({ cwd: modDir, platform: "node", logLevel: "silent", tsconfig: path.join(modDir, "tsconfig.json"), input: path.join(modDir, "src/runner/start-outside-caller.ts"), output: { file: module, format: "esm" } });
  const script = path.join(f.dir, "caller.mjs");
  fs.writeFileSync(
    script,
    `import { spawn } from "node:child_process";
import fs from "node:fs";
import { startOutsideCaller } from "./start-outside-caller.mjs";
const [stays, outside, plain, done] = ${JSON.stringify([f.stays, f.out("outside"), f.out("plain"), f.out("done")])};
spawn(process.execPath, [stays, plain], { detached: true, windowsHide: true, stdio: "ignore" }).unref();
const as = await startOutsideCaller([stays, outside], ${JSON.stringify(f.dir)});
while (!fs.existsSync(outside) || !fs.existsSync(plain)) await new Promise((r) => setTimeout(r, 50));
fs.writeFileSync(done, as);
setTimeout(() => {}, 60000);
`,
  );
  return script;
}

// Runs node on a script inside a job object that ends everything in it as it closes, as Codex runs an
// MCP server on Windows, until the script has written `done`; then closes it. Meanwhile it looks for
// windows that weren't there before, 20 times a second, and prints them as "<pid> <title>".
const JOB = `param([string]$node, [string]$script, [string]$done)
Add-Type @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class Win {
  [StructLayout(LayoutKind.Sequential)] struct Basic { public long a, b; public uint LimitFlags; public UIntPtr c, d; public uint e; public UIntPtr f; public uint g, h; }
  [StructLayout(LayoutKind.Sequential)] struct Extended { public Basic Basic; public ulong a, b, c, d, e, f; public UIntPtr g, h, i, j; }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr a, string name);
  [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int kind, ref Extended info, int size);
  [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  delegate bool Each(IntPtr window, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int max);
  // Never closed here: it closes with this process, which is in it too.
  public static bool EnterJob() {
    IntPtr job = CreateJobObject(IntPtr.Zero, null);
    Extended info = new Extended(); info.Basic.LimitFlags = 0x2000;
    return SetInformationJobObject(job, 9, ref info, Marshal.SizeOf(typeof(Extended))) && AssignProcessToJobObject(job, GetCurrentProcess());
  }
  public static Dictionary<long, string> Visible() {
    Dictionary<long, string> found = new Dictionary<long, string>();
    EnumWindows(delegate(IntPtr window, IntPtr l) {
      if (IsWindowVisible(window)) { uint pid; GetWindowThreadProcessId(window, out pid); StringBuilder text = new StringBuilder(300); GetWindowText(window, text, 300); found[window.ToInt64()] = pid + " " + text; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
if (-not [Win]::EnterJob()) { "no job"; exit 1 }
$before = [Win]::Visible(); $new = @{}
$start = New-Object System.Diagnostics.ProcessStartInfo $node, ('"' + $script + '"')
$start.UseShellExecute = $false; $start.CreateNoWindow = $true
$caller = [System.Diagnostics.Process]::Start($start)
for ($i = 0; $i -lt 800 -and -not $caller.HasExited; $i++) {
  $now = [Win]::Visible()
  foreach ($w in $now.Keys) { if (-not $before.ContainsKey($w)) { $new[$w] = $now[$w] } }
  if (Test-Path -LiteralPath $done) { if ($ended) { if ((Get-Date) -gt $ended) { break } } else { $ended = (Get-Date).AddSeconds(1) } }
  Start-Sleep -Milliseconds 50
}
"job closed"
$new.Values
`;

test.runIf(onWindows)("on Windows the runner outlives the job object its starter was in, where a detached child doesn't, and no window appears", async () => {
  const f = folder();
  const script = await caller(f);
  const job = f.out("job.ps1");
  fs.writeFileSync(job, JOB);
  const ran = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", job, process.execPath, script, f.out("done")], { windowsHide: true, encoding: "utf8", timeout: 90000 });
  const [closed, ...windows] = ran.stdout.trim().split(/\r?\n/);
  expect(closed, ran.stderr).toBe("job closed");
  expect(fs.readFileSync(f.out("done"), "utf8")).toBe("outside");
  const [outside, plain] = [await f.said("outside"), await f.said("plain")];
  await until(() => !alive(plain.pid), "the detached child ended with the job");
  expect(alive(outside.pid)).toBe(true);
  // Another program may open a window of its own meanwhile; one of ours is the process's, or names the program a console runs.
  expect(windows.filter((w) => w.startsWith(`${outside.pid} `) || /node(\.exe)?\b|powershell/i.test(w))).toEqual([]);
}, 120000);

test.skipIf(onWindows)("elsewhere the runner outlives the end of its starter's process group", async () => {
  const f = folder();
  const starter = spawn(process.execPath, [await caller(f)], { detached: true, stdio: "ignore" });
  await until(() => fs.existsSync(f.out("done")), "both were started");
  const outside = await f.said("outside");
  await f.said("plain");
  process.kill(-starter.pid!, "SIGKILL");
  await until(() => starter.signalCode !== null, "the group ended");
  expect(alive(outside.pid)).toBe(true);
}, 60000);
