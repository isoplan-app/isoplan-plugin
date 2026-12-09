// The gate of an employee builder's session (isoplan-app#456) for one office: in place of asking
// whether the office takes a repo (approved.ts), its link opens to the employee's own office alone,
// whose server checks the employee and its person at hello; every other office is told nothing, as
// for a repo it doesn't take.

import type { Project } from "@isoplan/protocol";
import type { SessionGate } from "./approved.js";
import type { Link } from "./link.js";

export function createEmployeeBuilderSessionGate({ ours, open }: { ours: boolean; open: (home: Project, mayConnect: () => Promise<boolean>) => Link }): SessionGate {
  let link: Link | null = null;
  let home: Project | null = null;
  const mayConnect = async () => true;
  return {
    async home(candidates) {
      home = ours ? (candidates[0] ?? null) : null;
      if (!home) {
        link?.close();
        link = null;
        return { home: null, dormancy: "not-approved" };
      }
      return { home, dormancy: null };
    },
    link() {
      if (!home) return null;
      link ??= open(home, mayConnect);
      return link;
    },
    current: () => link,
    drop() {
      link?.close();
      link = null;
    },
    notWanted() {},
    mayConnect,
  };
}
