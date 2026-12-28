import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { nodeIo } from "../data-layer/io.js";
import { accountsOrigin, isAccountsOrigin } from "./origin.js";

async function origin(plugins: object, mine?: object) {
  const root = tempRoot();
  const [a, b] = [path.join(root, "defaults.json"), path.join(root, "config.json")];
  fs.writeFileSync(a, JSON.stringify(plugins));
  if (mine) fs.writeFileSync(b, JSON.stringify(mine));
  return accountsOrigin(nodeIo(), a, b);
}

test("the plugin's address, unless the person's own config.json names another", async () => {
  expect(await origin({ accounts: "https://accounts.isoplan.app" })).toBe("https://accounts.isoplan.app");
  expect(await origin({ accounts: "https://accounts.isoplan.app" }, { accounts: "http://localhost:8787/" })).toBe("http://localhost:8787");
  expect(await origin({})).toBe("https://accounts.isoplan.app");
});

test("plain http goes to this computer alone, and an address is an origin with nothing else", async () => {
  for (const no of ["http://accounts.isoplan.app", "http://10.0.0.5:8787", "https://a@accounts.isoplan.app", "https://accounts.isoplan.app/x", "https://accounts.isoplan.app?x", "ftp://localhost", "", 5, null]) expect(isAccountsOrigin(no), String(no)).toBe(false);
  expect(await origin({ accounts: "https://plugins.example" }, { accounts: "http://10.0.0.5:8787" })).toBe("https://plugins.example");
});
