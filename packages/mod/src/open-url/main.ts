// The band's Open summary's script (open-url.ts): the hooks module has no operating system of its
// own to ask, so it runs this.
//
//   node dist/open-url.js <url>
//
// Exits 0 once the opener has started, and 2, saying why in one line, when it couldn't.

import { spawn } from "node:child_process";
import { browserCommand } from "./open-url.js";

const url = process.argv[2] ?? "";
const command = browserCommand(process.platform, url);
if (!command) {
  process.stdout.write("it isn't a web link\n");
  process.exitCode = 2;
} else {
  process.exitCode = await new Promise<number>((resolve) => {
    const child = spawn(command[0]!, command.slice(1), { stdio: "ignore", detached: true, windowsHide: true });
    // An xdg-open may wait for the browser: started is enough.
    child.on("spawn", () => (child.unref(), resolve(0)));
    child.on("error", (err) => (process.stdout.write(`${command[0]} couldn't run: ${err.message}\n`), resolve(2)));
  });
}
