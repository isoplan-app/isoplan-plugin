import { expect, test } from "vitest";
import { createRealSshHost, type SshConfigOf } from "./ssh-host-alias.js";

/** A stand-in `ssh -G`: each host's hostname from `aliases`, else the host itself; the hosts asked about. */
function ssh(aliases: Record<string, string | null> = {}) {
  const asked: string[] = [];
  const configOf: SshConfigOf = async (host) => {
    asked.push(host);
    const named = host in aliases ? aliases[host] : host;
    return named === null ? null : `user git\nhostname ${named}\nport 22\n`;
  };
  return { asked, real: createRealSshHost(configOf) };
}

test("an SSH remote's host is the one its ~/.ssh/config alias stands for, scp-like or ssh://", async () => {
  const { real } = ssh({ "github-work": "github.com" });
  expect(await real("git@github-work:acme/app.git")).toBe("git@github.com:acme/app.git");
  expect(await real("github-work:acme/app.git")).toBe("github.com:acme/app.git");
  expect(await real("ssh://git@github-work:2222/acme/app.git")).toBe("ssh://git@github.com:2222/acme/app.git");
  expect(await real("git@gitlab.com:acme/app.git")).toBe("git@gitlab.com:acme/app.git");
});

test("https remotes and local paths are never looked up", async () => {
  const { real, asked } = ssh({ "github-work": "github.com" });
  for (const remote of ["https://github-work/acme/app.git", "C:\\repos\\app", "/srv/app.git", "./app", "file:///srv/app.git"]) expect(await real(remote)).toBe(remote);
  expect(asked).toEqual([]);
});

test("without ssh, or when it fails, the host stays as written; each host is asked about once", async () => {
  const { real, asked } = ssh({ "github-work": null });
  expect(await real("git@github-work:acme/app.git")).toBe("git@github-work:acme/app.git");
  expect(await real("git@github-work:acme/api.git")).toBe("git@github-work:acme/api.git");
  expect(asked).toEqual(["github-work"]);
});

test("a forge's SSH-over-443 host reads as the forge, on the forge's own name or an alias of it", async () => {
  const { real } = ssh({ "github.com": "ssh.github.com", "github-work": "ssh.github.com", "gitlab-work": "altssh.gitlab.com" });
  expect(await real("git@github.com:acme/app.git")).toBe("git@github.com:acme/app.git");
  expect(await real("git@github-work:acme/app.git")).toBe("git@github.com:acme/app.git");
  expect(await real("git@gitlab-work:acme/app.git")).toBe("git@gitlab.com:acme/app.git");
});

test("a host ssh could read as an option is never passed to it", async () => {
  const { real, asked } = ssh();
  expect(await real("-oProxyCommand=calc:acme/app.git")).toBe("-oProxyCommand=calc:acme/app.git");
  expect(asked).toEqual([]);
});
