import { expect, test } from "vitest";
import { projectOf } from "../data-layer/identity.js";
import { NOT_A_REPO_TEXT, typedRepo } from "./typed-repo.js";

// ssh's configuration, as the machine's: `work-github` is an alias of github.com.
const sshHost = async (remote: string) => remote.replace("@work-github:", "@github.com:");

test("settings: a typed repo, as a remote URL in any form or as host/owner/repo, is the project a checkout with that remote reports as (isoplan-app#514)", async () => {
  const checkout = await projectOf(async () => ({ code: 0, stdout: "git@work-github:Team/App.git\n", stderr: "" }), { toplevel: "C:/w/app", commonDir: "C:/w/app/.git", branch: null }, "C:/w/app", "pc", { sshHost });
  expect(checkout.id).toBe("github.com/team/app");
  for (const typed of ["https://github.com/Team/App.git", "git@github.com:team/app.git", "git@work-github:team/app", "github.com/team/app", " ssh://git@github.com/team/app "]) {
    expect(await typedRepo(typed, { sshHost })).toMatchObject({ project: { id: checkout.id } });
  }
});

test("settings: what names no repo, a path, a bare name or a host and owner alone, gets a plain error (isoplan-app#514)", async () => {
  for (const typed of ["", "app", "team/app", "C:\\w\\app", "./app", "github.com/team", "https://github.com/team"]) {
    expect(await typedRepo(typed, { sshHost })).toEqual({ error: NOT_A_REPO_TEXT });
  }
});
