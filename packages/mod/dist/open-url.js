import { spawn } from "node:child_process";
//#region src/open-url/open-url.ts
/** Only web links: anything else could name a program or a file to run. */
const WEB_LINK = /^https?:\/\/[^\s"<>]+$/;
/** The program and arguments that open `url` in the default browser on `platform`, or null when it isn't a web link. */
function browserCommand(platform, url) {
	if (!WEB_LINK.test(url) || !URL.canParse(url)) return null;
	if (platform === "darwin") return ["open", url];
	if (platform === "win32") return [
		"rundll32.exe",
		"url.dll,FileProtocolHandler",
		url
	];
	return ["xdg-open", url];
}
//#endregion
//#region src/open-url/main.ts
const url = process.argv[2] ?? "";
const command = browserCommand(process.platform, url);
if (!command) {
	process.stdout.write("it isn't a web link\n");
	process.exitCode = 2;
} else process.exitCode = await new Promise((resolve) => {
	const child = spawn(command[0], command.slice(1), {
		stdio: "ignore",
		detached: true,
		windowsHide: true
	});
	child.on("spawn", () => (child.unref(), resolve(0)));
	child.on("error", (err) => (process.stdout.write(`${command[0]} couldn't run: ${err.message}\n`), resolve(2)));
});
//#endregion
export {};
