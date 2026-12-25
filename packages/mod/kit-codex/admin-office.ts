// The stand-in office as an admin's: it answers what Isoplan's settings menu reads, and keeps each change
// it is asked for. What it takes changes with them.

import type { OfficeOptions } from "./office.js";

export interface AdminOffice {
  answer: NonNullable<OfficeOptions["answer"]>;
  /** The changes made, as `/repos/approve github.com/team/api`. */
  changes: string[];
  repos: string[];
}

export function adminOffice(repos = ["github.com/team/app"]): AdminOffice {
  const changes: string[] = [];
  const people = [
    { email: "ada@team.com", name: "Ada", role: "admin", state: "joined" },
    { email: "sam@team.com", name: "Sam", role: "member", state: "joined" },
  ];
  return {
    changes,
    repos,
    answer({ method, path, body }) {
      const [route] = path.replace("/data-layer", "").split("?");
      if (method === "POST" && /^\/(repos|people)\//.test(route!)) {
        const { project, email } = JSON.parse(body) as { project?: string; email?: string };
        changes.push(`${route} ${project ?? email}`);
        if (route === "/repos/approve") repos.push(project!);
        return { body: route === "/people/invite" ? { link: "https://acme.example/invite/k" } : {} };
      }
      if (route === "/me") return { body: { admin: true, signIn: true, admins: ["Ada"] } };
      if (route === "/repos/offices") return { body: { offices: [{ id: "team", name: "Team", repos: repos.map((id) => ({ id })) }] } };
      if (route === "/people") return { body: people };
      if (route === "/repos") return { body: { version: `v${repos.length}`, repos } };
      return undefined;
    },
  };
}
