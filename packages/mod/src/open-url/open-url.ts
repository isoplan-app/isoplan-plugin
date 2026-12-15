// Opening a link in the person's default browser, for the band's Open summary (isoplan-app#466):
// links in the band aren't clickable in every terminal (a Mac's Terminal draws them as plain text), so
// the menu opens the handover's summary through the operating system instead. The link is one
// argument of a program run without a shell, so its `&` and `=` stay part of it: `open` on a Mac,
// Windows's own URL handler through rundll32 (cmd's `start` would read `&` as a second command), and
// `xdg-open` elsewhere. None of them opens a window of its own; the browser's is the point.

/** Only web links: anything else could name a program or a file to run. */
const WEB_LINK = /^https?:\/\/[^\s"<>]+$/;

/** The program and arguments that open `url` in the default browser on `platform`, or null when it isn't a web link. */
export function browserCommand(platform: NodeJS.Platform, url: string): string[] | null {
  if (!WEB_LINK.test(url) || !URL.canParse(url)) return null;
  if (platform === "darwin") return ["open", url];
  if (platform === "win32") return ["rundll32.exe", "url.dll,FileProtocolHandler", url];
  return ["xdg-open", url];
}
