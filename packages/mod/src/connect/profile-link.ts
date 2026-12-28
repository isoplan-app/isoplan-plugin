// The link a person's profile page opens to connect this computer, isoplan://profile?code=<code>
// (Contract D section 2 in isoplan-app's docs/contracts/profile-api.md), read strictly as link.ts reads
// an office's, since any web page can open one. It names no address and no account: the address is the
// plugin's own setting (profile/origin.ts), and the account is what accounts says the code is for.

export interface ProfileLink {
  code: string;
}

/** Whether `text` is meant for a profile, well made or not, so it is answered as one and never as an office's. */
export function isProfileLink(text: string): boolean {
  if (!URL.canParse(text)) return false;
  const url = new URL(text);
  return url.protocol === "isoplan:" && url.host === "profile";
}

/** The link's code, or why it isn't one a profile page makes. */
export function parseProfileLink(text: string): ProfileLink | string {
  if (!URL.canParse(text)) return "this isn't a link Isoplan can read";
  const url = new URL(text);
  if (!isProfileLink(text) || !["", "/"].includes(url.pathname) || url.port || url.username || url.password || /#/.test(text)) return "this isn't a link from an Isoplan profile page";
  const keys = [...url.searchParams.keys()];
  if (keys.length !== 1 || keys[0] !== "code") return "the link should hold a code and nothing else";
  const code = url.searchParams.get("code")!;
  if (!/^[\w-]{43}$/.test(code)) return "the link's code isn't one a profile page makes";
  return { code };
}
