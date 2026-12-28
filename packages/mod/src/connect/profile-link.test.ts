import { expect, test } from "vitest";
import { isProfileLink, parseProfileLink } from "./profile-link.js";

const CODE = `${"A".repeat(40)}_-b`;

test("a profile link gives its code, with or without the slash a browser adds", () => {
  expect(parseProfileLink(`isoplan://profile?code=${CODE}`)).toEqual({ code: CODE });
  expect(parseProfileLink(`isoplan://profile/?code=${CODE}`)).toEqual({ code: CODE });
});

test("anything else is refused: another scheme or host, a path, any other parameter, a code of another shape", () => {
  const refused = [
    "not a link",
    `https://profile?code=${CODE}`,
    `isoplan://connect?code=${CODE}`,
    `isoplan://profile.example?code=${CODE}`,
    `isoplan://profile:81?code=${CODE}`,
    `isoplan://user@profile?code=${CODE}`,
    `isoplan://profile/x?code=${CODE}`,
    `isoplan://profile?code=${CODE}#`,
    `isoplan://profile?code=${CODE}#x`,
    "isoplan://profile",
    "isoplan://profile?code=",
    `isoplan://profile?code=${CODE}&code=${CODE}`,
    `isoplan://profile?code=${CODE}&accounts=https://evil.example`,
    `isoplan://profile?Code=${CODE}`,
    `isoplan://profile?code=${CODE.slice(1)}`,
    `isoplan://profile?code=${CODE}A`,
    `isoplan://profile?code=${CODE.slice(1)}/`,
    `isoplan://profile?code=${CODE.slice(1)}%0A`,
  ];
  for (const text of refused) expect(typeof parseProfileLink(text), text).toBe("string");
});

test("a badly made profile link is still a profile's, so it is never read as an office's", () => {
  expect(isProfileLink("isoplan://profile?office=https://evil.example")).toBe(true);
  expect(isProfileLink(`isoplan://connect?code=${CODE}`)).toBe(false);
  expect(isProfileLink("profile")).toBe(false);
});
