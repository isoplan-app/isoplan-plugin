import { expect, test } from "vitest";
import { browserCommand } from "./open-url.js";

const summary = "https://internal.isoplan.app/handover?id=h1&session=s1&key=k3y";

test("a web link is one argument of the system's opener, run without a shell, its & and = intact (isoplan-app#466)", () => {
  expect(browserCommand("darwin", summary)).toEqual(["open", summary]);
  expect(browserCommand("win32", summary)).toEqual(["rundll32.exe", "url.dll,FileProtocolHandler", summary]);
  expect(browserCommand("linux", summary)).toEqual(["xdg-open", summary]);
});

test("anything but a web link opens nothing (isoplan-app#466)", () => {
  for (const url of ["file:///C:/Windows/System32/calc.exe", "C:\\Windows\\notepad.exe", "javascript:alert(1)", 'https://a.example/" & calc', "https://a.example/a b", ""]) expect(browserCommand("win32", url)).toBeNull();
});
