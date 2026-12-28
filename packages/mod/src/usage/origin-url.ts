// A repo's `origin` address, read from its config file as `git remote get-url origin` prints it, with
// no process started. Settings a config includes from another file aren't followed.

/** The address in a git config's text, or null when it has no `origin`. */
export function originUrl(config: string): string | null {
  let inOrigin = false;
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("[")) inOrigin = /^\[\s*remote\s+"origin"\s*\]/i.test(line);
    const url = inOrigin && /^(?:\[[^\]]*\]\s*)?url\s*=\s*(.*)$/i.exec(line)?.[1];
    if (url) return url.startsWith('"') ? url.slice(1).replace(/"\s*(?:[#;].*)?$/, "") : url.replace(/\s+[#;].*$/, "").trim();
  }
  return null;
}
