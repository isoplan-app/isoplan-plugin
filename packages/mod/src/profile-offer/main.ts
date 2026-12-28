// How the offer to make a profile went in a session's band (hooks/profile-offer.ts), recorded for
// the whole computer in the profile's folder (profile/offer.ts):
//
//   node dist/profile-offer.js shown --session <session id>   it was really drawn in that session
//   node dist/profile-offer.js ended                          its person picked either choice

import os from "node:os";
import { claudePaths } from "../data-layer/claude-paths.js";
import { endOffer, offerShown } from "../profile/offer.js";
import { profileDir } from "../profile/folder.js";

const [what, flag, session] = process.argv.slice(2);
const folder = profileDir(claudePaths(process.env, os.homedir()).dir);
if (what === "ended") await endOffer(folder);
else if (what === "shown" && flag === "--session" && session) await offerShown(folder, session);
else {
  process.stderr.write("usage: node profile-offer.js shown --session <id>, or node profile-offer.js ended\n");
  process.exitCode = 2;
}
