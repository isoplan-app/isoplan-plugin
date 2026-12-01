// An SSH host alias in a repo's remote, read as the host it stands for. A person with a work and a
// personal GitHub account often clones through a `Host github-work` alias in ~/.ssh/config
// (`git@github-work:acme/app.git`), which would read as the project github-work/acme/app and never
// match the office's github.com/acme/app. So before a remote becomes a project id (identity.ts), an
// SSH remote's host, scp-like `[user@]host:path` or `ssh://`, is the `hostname` that `ssh -G <host>`
// prints: OpenSSH's configuration for that host, worked out from its Host and Match blocks without
// connecting. An https remote, or a local path, is never looked up.
//
// ssh runs hidden, for at most LOOKUP_MS; without it, or when it fails, the host stays as written.
// Each host is looked up once a process. A forge's SSH-over-443 host (`HostName ssh.github.com`, for
// a network that blocks port 22) reads as the forge itself, so that setting, on github.com or on an
// alias of it, never makes a repo another project.

import { execFile } from "node:child_process";

const LOOKUP_MS = 3000;

const OVER_443: Record<string, string> = { "ssh.github.com": "github.com", "altssh.gitlab.com": "gitlab.com", "altssh.bitbucket.org": "bitbucket.org" };

// A host ssh may be asked about: a name, never anything ssh could read as an option.
const HOST = /^[a-z0-9][a-z0-9._-]*$/i;

/** What `ssh -G <host>` prints, or null when ssh isn't there, fails or takes too long. */
export type SshConfigOf = (host: string) => Promise<string | null>;

export const sshConfigOf: SshConfigOf = (host) =>
  new Promise((resolve) => {
    execFile("ssh", ["-G", "--", host], { encoding: "utf8", timeout: LOOKUP_MS, windowsHide: true }, (err, stdout) => resolve(err ? null : stdout));
  });

/** A remote with its SSH host read through ssh's configuration; any other remote as it is. */
export type RealSshHost = (remote: string) => Promise<string>;

export function createRealSshHost(configOf: SshConfigOf = sshConfigOf): RealSshHost {
  const hosts = new Map<string, Promise<string>>();
  const hostOf = (host: string) => {
    let real = hosts.get(host);
    if (!real) {
      real = configOf(host).then((config) => {
        const named = config && /^hostname\s+(\S+)\s*$/im.exec(config)?.[1]?.toLowerCase();
        return named && HOST.test(named) ? (OVER_443[named] ?? named) : host;
      });
      hosts.set(host, real);
    }
    return real;
  };
  return async (remote) => {
    if (/^(?:ssh|git\+ssh|ssh\+git):\/\//i.test(remote)) {
      if (!URL.canParse(remote)) return remote;
      const url = new URL(remote);
      if (!HOST.test(url.hostname)) return remote;
      url.hostname = await hostOf(url.hostname.toLowerCase());
      return url.toString();
    }
    // scp-like, as the protocol reads it (project-id.ts); never a path such as C:\x.
    if (remote.includes("://") || /^(?:[/.~\\]|[A-Za-z]:[\\/]|file:)/.test(remote)) return remote;
    const scp = /^((?:[^@/]+@)?)([^:/]+):(.+)$/.exec(remote);
    if (!scp || !HOST.test(scp[2]!)) return remote;
    return `${scp[1]}${await hostOf(scp[2]!.toLowerCase())}:${scp[3]}`;
  };
}

/** This process's own, which looks each host up once. */
export const realSshHost = createRealSshHost();
