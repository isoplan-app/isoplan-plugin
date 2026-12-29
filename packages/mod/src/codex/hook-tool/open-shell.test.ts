// The commands that leave something open to type into: what is typed there with Codex's `write_stdin` comes
// to no hook, so a colleague's session may not start one.

import { expect, test } from "vitest";
import { whyRefused } from "../../hooks/multiplayer-why-refused.js";
import { opensToType } from "./open-shell.js";

const why = (command: string, powershell = false) => whyRefused(command, "C:/w/shop", { home: "C:/Users/noor", temporary: ["C:\\Users\\noor\\AppData\\Local\\Temp"], powershell, windows: true, alsoRefused: opensToType });

const OPENED = [
  "bash", "bash -i", "bash --login", "bash --rcfile x.rc", "bash -s now", "sh", "zsh -f", "env bash", "sudo -u noor bash", "cd src && bash", 'bash -c "python"',
  "cmd", "cmd /q /k", "cmd /k dir", "cmd.exe", "C:/Windows/System32/cmd.exe /q",
  "powershell", "powershell -NoProfile", "powershell -NoLogo -ExecutionPolicy Bypass", "powershell -NoExit -Command Get-Date", "pwsh", "pwsh -NoProfile -Command -",
  "python", "python -i", "python -i serve.py", "python3 -q", "python -", "py -3", "node", "node -i", "node --experimental-vm-modules", "node --import tsx",
  "perl", "ruby", "irb", "php -a", "lua", "ipython", "deno", "deno repl", "bun repl", "wsl", "wsl -d Ubuntu",
  "vim src/cart.ts", "vi", "nano src/cart.ts", "ed src/cart.ts", "emacs -nw src/cart.ts",
];
test.each(OPENED.flatMap((command) => [[command, false], [command, true]] as const))("%s is refused (PowerShell: %s)", (command, powershell) => {
  expect(why(command, powershell)).toMatch(/something to type into, and what is typed there isn't checked; run the command itself|can't be read beforehand/);
});

const RUN = [
  "bash scripts/test.sh", "bash scripts/test.sh -i", 'bash -c "npm test"', "bash -lc 'npm test'", "bash --version", "cmd /c dir", "cmd /d /s /c dir",
  "powershell -File check.ps1", "powershell -NoProfile -ExecutionPolicy Bypass -Command Get-Date", "pwsh -v",
  "python serve.py -i", "python -c 'print(1)'", "python -m pytest -i", "python --version", "python -V",
  "node -e 1", "node -p 1", "node --test", "node --import tsx --test src", "node --version", "node serve.js -i", "node --run test",
  "perl -v", "perl -ne print a.txt", "php -v", "ruby -v", "deno test", "bun test", "wsl ls", "wsl --status", "echo 1 | node", "npm test", "rg bash src", "git log -- vim",
];
test.each(RUN.flatMap((command) => [[command, false], [command, true]] as const))("%s runs (PowerShell: %s)", (command, powershell) => expect(why(command, powershell)).toBeNull());

test("one that is given what it runs, and goes on with nothing to type into, runs", () => {
  expect(why("python - <<'EOF'\nprint(1)\nEOF")).toBeNull();
  expect(why("node < check.js")).toBeNull();
  expect(why("node <<< 1")).toBeNull();
});

test("a patch typed in a shell is the edit it is", () => {
  expect(why("cd src && apply_patch <<'EOF'\n*** Begin Patch\n*** End Patch\nEOF")).toBe("`apply_patch` changes files");
  expect(why("rg apply_patch src")).toBeNull();
});
