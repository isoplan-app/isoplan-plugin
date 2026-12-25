// approve-repo [--office <label>] [--repo <name>] [--add-to <office>]: adds the repo this session
// hands over from to the office, as the Repos panel would, so a hand-over from it can go
// (isoplan-app#466): the repo the session is in, or in a folder of several repos, the one `--repo`
// names. A server with several offices asks which one with `--add-to`. The office allows it for an
// admin alone, and tells anyone else which admins to ask. The office's list it answers with is kept
// as this machine's copy.
//
// Only Claude Code's /isoplan:handover runs it, on the person's yes. It changes an office's settings,
// which no tool given to an agent does, so in Codex the person adds the repo in $isoplan:settings.

import fs from "node:fs/promises";
import path from "node:path";
import { approvedPath } from "../data-layer/approved.js";
import { candidatesOf, machineHomeIo } from "../data-layer/home.js";
import { cachedRemoteNames } from "../data-layer/remote-names.js";
import { PairingRefused } from "./connection.js";
import { configOf, type HandoverCall } from "./handover-call.js";
import { pairingWith, postAs, refusedText } from "./office-exchange.js";
import { officesNamed } from "./offices-here.js";
import { stop } from "./stop.js";

export interface ApproveRepo {
  office: string | null;
  repo: string | null;
  addTo: string | null;
}

export async function approveRepo(call: HandoverCall, { office: name, repo: named, addTo }: ApproveRepo): Promise<string> {
  const config = await configOf(call);
  const { offices, picked } = await officesNamed(call, name);
  const office = picked ?? (offices.length === 1 ? offices[0]! : stop(`More than one office is set up: run approve-repo again with --office "<label>", one of ${offices.map((o) => o.label).join(", ")}.`));
  const { projects, workspace } = await candidatesOf(call.folder, machineHomeIo(config.workspaceRepos, cachedRemoteNames(call.claudeDir)));
  const project = !workspace
    ? (projects[0] ?? stop("This folder isn't in a git repo, so there is no repo to add to the office."))
    : named === null
      ? stop(`This folder has several repos: ${projects.map((p) => p.name).join(", ")}. Ask which one to add, then run approve-repo again with --repo "<name>".`)
      : (projects.find((p) => p.name.toLowerCase() === named.toLowerCase() || p.id.toLowerCase() === named.toLowerCase()) ?? stop(`"${named}" isn't one of the repos in this folder: ${projects.map((p) => p.name).join(", ")}.`));
  let token: string | undefined;
  try {
    token = await (await pairingWith(call, office.server)).token(false);
  } catch (err) {
    stop(err instanceof PairingRefused ? err.message : String(err));
  }
  const answer = (await postAs(office.server, "/repos/approve", token, { project: project.id, ...(addTo ? { office: addTo } : {}) })) ?? stop(`The office server at ${office.server} couldn't be reached.`);
  const { version, repos, offices: there } = answer.body;
  if (answer.status === 401) stop(call.words.handoverNotPaired);
  // The server has several offices, and the one to add it to wasn't named, or named none of them.
  if (answer.status === 400 && Array.isArray(there)) {
    stop(`${addTo ? `"${addTo}" isn't one of the offices` : "There are several offices"} at ${office.server}: ${there.join(", ")}. Ask which one to add ${project.id} to, then run approve-repo again with --add-to "<office>".`);
  }
  if (answer.status !== 200 || typeof version !== "string" || !Array.isArray(repos)) stop(refusedText(answer));
  const now = Date.now();
  const file = approvedPath(call.claudeDir, office.server);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${JSON.stringify({ server: office.server, version, repos, fetched: now, checked: now }, null, 2)}\n`, { mode: 0o600 });
  return `${project.id} is in the ${addTo ? `${addTo} office at ${office.label}` : `${office.label} office`} now. Run the hand-over again.`;
}
