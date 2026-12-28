import { expect, test } from "vitest";
import type { Host } from "./host.js";
import { readOnlyFailed, readOnlyText, refusedHere, whyRefused } from "./multiplayer-read-only.js";
import { factsCame, isColleagues } from "./multiplayer-state.js";

const CWD = "C:/w/shop";
const machine = { home: "C:/Users/sam", temporary: ["C:\\Users\\sam\\AppData\\Local\\Temp"] };
const bash = (command: string) => whyRefused(command, CWD, machine) !== null;
const powershell = (command: string) => whyRefused(command, CWD, { ...machine, powershell: true }) !== null;

test.each([
  "echo x > src/cart.ts",
  "sed -i s/a/b/ src/cart.ts",
  "cat a | tee -a notes.md",
  "rm -rf src",
  "rm -r /tmp/../w/shop",
  "rm -rf $DIR",
  "rm -rf $TMPDIR/../shop",
  "cd src && rm -fr lib",
  "sudo rm -rf dist",
  "find . -name '*.ts' -delete",
  "find src -type f -exec rm {} +",
  "bash -c 'git commit -am wip'",
  "cd C:/w/other && git checkout main",
  "git -C /c/w/shop -c core.pager=cat reset --hard",
  "npm test; git stash",
  "git stash pop",
  "for b in a b; do git branch -D $b; done",
  "git worktree add ../x",
  "git worktree remove ../x",
  "git tag v1",
  "git apply fix.patch",
  "git switch -c mine",
  "GIT_EDITOR=true git rebase main",
  "gh pr checkout 12",
  'powershell -Command "Remove-Item -Recurse src"',
  `echo ${"x".repeat(33000)}`,
  // Written, but where can't be told.
  "sed -i 's/a/b/' src/*.ts",
  "rm src/*.ts",
  "mv src/*.ts lib/",
  'echo x > "$PWD/src/a.ts"',
  "cat patch | tee $OUT",
  "touch src/?.ts",
  "cd $REPO && echo x > a.ts",
  "rm -rf /tmp/*/../../w/shop",
  // Behind a command that only runs another.
  "for f in src/*.ts; do sed -i s/a/b/ $f; done",
  "git ls-files | while read f; do sed -i s/a/b/ \"$f\"; done",
  "find src -name '*.ts' -exec sed -i s/a/b/ {} +",
  "find src -type f -exec sh -c 'sed -i s/a/b/ \"$1\"' _ {} \\;",
  "grep -rl foo src | xargs sed -i s/a/b/",
  "grep -rl foo src | xargs -n 1 rm",
  "ls src | xargs -I {} cp {} src/{}.bak",
  "ls src | xargs -P 4 sh -c 'sed -i s/a/b/ \"$0\"'",
  "echo x | sudo tee src/a.ts",
  "sudo -u adam rm src/a.ts",
  "timeout 60 git commit -am x",
  "timeout -k 5 60s git push",
  "timeout 60 bash -c 'git commit -am x'",
  "nice -n 10 git checkout main",
  "bash -c \"sed -i s/a/b/ $f\"",
  "mv src/a.ts /tmp/a.ts",
  "cp -t src /tmp/a.ts",
  "git submodule update --init",
  // Where errors, or all it prints, go.
  "pnpm lint &> src/out.txt",
  "pnpm lint &>> src/out.txt",
  "pnpm lint >& src/out.txt",
  "node gen.js 2> src/a.ts",
  "bash -c 'node gen.js 2> src/a.ts'",
  // A variable that holds something else too, a temporary file made in the code, and one only named so.
  "f=$(mktemp); f=src/a.ts; echo x > $f",
  "f=$(mktemp); for f in src/*; do echo x > $f; done",
  "f=$(mktemp); read -r f < list; echo x > $f",
  "f=$(mktemp src/XXXX); echo x > $f",
  "D=$(mktemp -d -p src); echo x > $D/o.txt",
  "D=$(mktemp -d); echo x > $D/../../w/shop/a.ts",
  "f=$(mktemp) && echo x > $g",
  "f=$(mktemp) && cp $f src/a.ts",
  // A redirect beside a comparison, or in a command inside one.
  "[[ $a > $b ]] && echo x > src/a.ts",
  "(( $(node gen.js > src/a.ts; echo 1) > 0 ))",
  "echo [[ a > src/a.ts ]]",
  "((echo x > src/a.ts); echo y)",
])("read-only: %s changes the code", (command) => expect(bash(command)).toBe(true));

test.each([
  "cat src/cart.ts | grep total",
  "npm test 2>&1 | tail -20",
  "npm test > /dev/null",
  "echo x > /tmp/try.ts",
  "rm -rf /tmp/try",
  "rm -rf $TMPDIR/try",
  "cd /tmp/try && git init && git add . && git commit -m x",
  "git status && git log --oneline -5 && git diff main...HEAD",
  "git show origin/main:src/cart.ts",
  "git fetch origin",
  "git stash list",
  "git branch -a",
  "git tag -l 'v*'",
  "git apply --check fix.patch",
  "git worktree list",
  "git grep 'git commit'",
  "echo 'rm -rf src'",
  "find src -name '*.ts'",
  "gh pr view 12",
  "rg total src",
  "rg -l 'a > b' --glob '*.ts'",
  "grep -r total src | head -20",
  "cat src/*.ts | wc -l",
  "cat \"$f\" 2>/dev/null",
  "ls -la $HOME; echo $PATH",
  "git log --since=yesterday -- '*.ts'",
  "git diff > /dev/null",
  "git diff 2>&1 | head",
  "git submodule status",
  "pnpm test",
  "pnpm --filter mod test 2>&1 | tee /tmp/out.txt",
  "node -e \"console.log([1, 2].map((x) => x > 1))\"",
  "for f in src/*.ts; do wc -l $f; done",
  "git ls-files | while read f; do head -1 \"$f\"; done",
  "find src -name '*.ts' -exec grep -l total {} +",
  "find /tmp/try -name '*.o' -exec rm {} +",
  "grep -rl foo src | xargs cat",
  "grep -rl foo src | xargs -n 1 git log -1 --",
  "timeout 60 pnpm test",
  "sudo cat /etc/hosts",
  "if git diff --quiet; then echo same; else echo changed; fi",
  "npm test > $TMPDIR/out.txt",
  "rm /tmp/try/*.log",
  "cd /tmp/try && rm *.log",
  "cp src/*.ts ${TMPDIR}/",
  "f=$(mktemp) && echo x > $f",
  "f=`mktemp` && echo x > \"${f}.txt\"",
  "D=$(mktemp -d); node gen.js > \"$D/o.txt\"",
  "D=\"$(mktemp -d /tmp/try.XXXX)\"; cp -r src $D/src && rm -rf \"$D\"",
  "[[ $a > $b ]] && echo x",
  "[[ $a < $b && $b > $c ]] || echo x",
  "if (( n > max )); then echo big; fi",
  "for f in *.log; do (( $(wc -l < $f) > $n )) && echo $f; done",
  "echo $(( a > b ))",
  "echo $(( 1 << 4 ))",
  "pnpm lint &> /tmp/out.txt",
  "pnpm lint &> /dev/null",
  "node gen.js 2> $TMPDIR/err.txt",
  "npm test >&2",
])("read-only: %s runs", (command) => expect(bash(command)).toBe(false));

test("read-only: PowerShell's own writes and deletes are told apart from its reads", () => {
  for (const command of ["Set-Content src/cart.ts x", "Remove-Item -Recurse -Force src", "ri src -r", "rm src -Recurse", "cmd /c rd /s /q src", "git push", "Remove-Item src/*.ts", "Get-ChildItem src | ForEach-Object { (Get-Content $_) -replace 'a', 'b' | Set-Content $_ }", "Get-ChildItem src | % {Remove-Item $_}", "foreach ($f in $files) { Clear-Content $f }", "New-Item src/a.ts -Force", "$null = New-Item src/a.ts", "ni -Path src -Name a.ts", "Clear-Content src/cart.ts", "Rename-Item src/cart.ts b.ts", "Move-Item src/cart.ts $env:TEMP", "cmd /c ren a.ts b.ts", "'x' > $out",
    // Given by the pipe, in a block, or beside what is shown.
    "Get-ChildItem src/*.ts | Remove-Item", "Get-ChildItem src | Remove-Item -Force", "gci src -r | ri -Force", "gci src | Clear-Content", "gci src | Move-Item -Destination lib", "gci src | Move-Item -Destination $env:TEMP", "gci src -Recurse | Where-Object { $_.Length } | Remove-Item -Force", "gci src | Rename-Item -NewName { $_.Name + '.bak' }", "gci src | Set-Content -Value x", "gci $env:TEMP | Copy-Item -Destination src", "gci $env:TEMP | Copy-Item", "sc src/a.ts x",
    "try { Remove-Item src/a.ts } catch {}", "try { Get-Content src/a.ts } catch { Remove-Item src/b.ts }", "try {\n  git status\n} catch [System.IO.IOException] { Clear-Content src/a.ts } finally { }", "try { git status } finally { git stash }", "gci src | %{Remove-Item $_}",
    "'x' | Tee-Object src/a.ts", "'x' | Tee-Object -FilePath src/a.ts", "pnpm lint 2> src/a.ts", "pnpm lint *> src/a.ts"]) expect([command, powershell(command)]).toEqual([command, true]);
  for (const command of ["Get-Content src/cart.ts", "Get-ChildItem -Recurse src", "Remove-Item -Recurse C:\\Users\\sam\\AppData\\Local\\Temp\\try", "Remove-Item -Recurse $env:TEMP\\try", "git log", "Get-ChildItem src/*.ts | Select-String total", "Get-ChildItem src | ForEach-Object { Get-Content $_ }", "$x = Get-Content src/cart.ts; $x.Length", "pnpm test > $null", "pnpm test *> $env:TEMP\\out.txt", "'x' | Out-File $env:TEMP\\x.txt", "New-Item $env:TEMP\\x.txt",
    "gci src | Copy-Item -Destination $env:TEMP", "Copy-Item src/a.ts $env:TEMP", "Copy-Item -Path src/a.ts -Destination $env:TEMP\\a.ts", "try { Get-Content src/a.ts } catch { Write-Host $_ }", "try { Remove-Item $env:TEMP\\x.txt } catch {}", "pnpm test | Tee-Object $env:TEMP\\out.txt", "pnpm test | Tee-Object -Variable out", "pnpm lint 2> $null", "pnpm lint 2>&1 | Select-Object -First 5", "gci src | Where-Object { $_.Length -gt 5 } | Select-Object Name"]) expect([command, powershell(command)]).toEqual([command, false]);
});

test("read-only: another folder that only begins like the temporary one isn't it", () => {
  expect(bash("rm -rf /tmpfoo/x")).toBe(true);
  expect(bash("rm -rf /tmp")).toBe(false);
});

test("read-only: a refusal says why and what to do, and once it is over that a try-out still works (R12, R13)", () => {
  const why = "`git commit` changes it";
  expect(readOnlyText("Adam", why)).toBe(
    "Isoplan: this session looks at Adam's work in a multiplayer session, to read the code and run it, not to change it. This wasn't run, since `git commit` changes it. Say what you would change instead. To try something out, write it in the system's temporary folder with a shell command: the file tools are refused there too.",
  );
  expect(readOnlyText("Adam", why, true)).toBe(
    "Isoplan: this session was opened to look at Adam's work, and stays read-only. This wasn't run, since `git commit` changes it. Trying something out in the system's temporary folder, with a shell command, still works. If your person wants to change code of their own, tell them to open a new Claude Code window for it.",
  );
});

test("read-only: in a colleague's session a file tool is refused by its name, and any call when the check fails (R12); both once it is over, too (R13)", async () => {
  const $ = { session: { cwd: async () => CWD }, env: { get: async () => undefined } } as unknown as Host;
  const edit = () => refusedHere($, { tool: "Edit", tool_use_id: "toolu_1", file_path: "/tmp/a.ts" });
  expect(readOnlyFailed()).toBeNull();
  isColleagues("Adam");
  expect(await edit()).toBe(readOnlyText("Adam", "the Edit tool changes files"));
  expect(readOnlyFailed()).toEqual({ deny: readOnlyText("Adam", "Isoplan's check of what it would change failed") });
  factsCame("https://office.example", [{ id: "mp-1", role: "colleague", other: "Adam", state: "ended", listening: false }]);
  expect(await edit()).toBe(readOnlyText("Adam", "the Edit tool changes files", true));
  expect(await refusedHere($, { tool: "Bash", tool_use_id: "toolu_2", command: "git push" })).toBe(readOnlyText("Adam", "`git push` changes, or may change, something outside the system's temporary folder", true));
  expect(readOnlyFailed()).toEqual({ deny: readOnlyText("Adam", "Isoplan's check of what it would change failed", true) });
});
