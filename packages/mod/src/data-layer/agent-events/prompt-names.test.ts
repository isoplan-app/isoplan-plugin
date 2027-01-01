// Which names are a prompt, or the start of one, as Codex makes them.

import { expect, test } from "vitest";
import { isNameFrom, promptStarts } from "./prompt-names.js";

const from = (name: string, prompt: string) => promptStarts(prompt).some((start) => isNameFrom(name, start));

// The name Codex shows for a prompt until it has written a title: what is left of it as Markdown.
test.each([
  ["code and emphasis", "Fix `cart.ts` so **Acme Ltd** is not _billed_ twice", "Fix cart.ts so Acme Ltd is not billed twice"],
  ["a heading", "# Refund for Jane Doe\n\nShe paid twice", "Refund for Jane Doe She paid twice"],
  ["a link", "use [the ticket](https://x.example/T-1) for the fix", "use the ticket for the fix"],
  ["a link with brackets and a title", 'see [Foo](https://x.example/Foo_(bar) "The (old) page") first', "see Foo first"],
  ["a link by reference", "see [the ticket][t1] first\n\n[t1]: https://x.example/T-1 'Ticket'\n\nthen Acme", "see the ticket first then Acme"],
  ["a picture", "![the total](shots/total.png) is wrong for Acme", "the total is wrong for Acme"],
  ["an address on its own", "read <https://x.example/T-1> for Acme", "read https://x.example/T-1 for Acme"],
  ["a bulleted list", "- refund Jane\n- tell Acme", "refund Jane tell Acme"],
  ["a numbered list", "1. refund Jane\n2) tell Acme\n   3. inner", "refund Jane tell Acme inner"],
  ["a numbered line that is no list", "Refund\n2026. was the year of Acme", "Refund 2026. was the year of Acme"],
  ["a quote", "> Jane wrote:\n> 1. refund me\n\nanswer her", "Jane wrote: refund me answer her"],
  ["a code block", "Why does this fail for Acme?\n```ts title=x\nconst a = [1](2);\n```\nthanks", "Why does this fail for Acme? const a = [1](2); thanks"],
  ["code first", "```\nJane\n```", "Jane"],
  ["three marks around code in a line", "``` ls -la ``` lists Acme", "ls -la lists Acme"],
  ["HTML in a line", 'the <b class="x">total</b> of Acme<br/>is wrong', "the total of Acmeis wrong"],
  ["an HTML block, which is left out whole", "<details>\nold words\n</details>\n\nRefund Jane", "Refund Jane"],
  ["a comment", "<!-- from a template\n\nfill in --> \nRefund Jane", "Refund Jane"],
  ["marks written as HTML has them", "Marks &amp; Spencer &lt;refund&gt; &#39;now&#39;", "Marks & Spencer <refund> 'now'"],
  ["a letter written as HTML has it", "Refund Ren&eacute;e Smith", "Refund Renée Smith"],
  ["types, which look like HTML", "Map<string, number> of Acme and List<Jane>", "Map<string, number> of Acme and List"],
  ["what an editor put before it", "# Context from my IDE setup:\n\n## Open tabs:\n- cart.ts\n\n## My request for Codex:\nRefund **Jane**", "Refund Jane"],
  ["as it was typed", "Fix `cart.ts` so [Acme](https://x.example) pays\n1. now", "Fix `cart.ts` so [Acme](https://x.example) pays 1. now"],
])("%s: whole, or cut off", (_what, prompt, name) => {
  expect(from(name, prompt)).toBe(true);
  for (let end = 1; end < name.length; end += 3) expect([name.slice(0, end), from(`${name.slice(0, end).trimEnd()}…`, prompt)]).toEqual([name.slice(0, end), true]);
});

test("a name with nothing in it but marks tells nothing apart, so it is taken for one", () => {
  for (const name of ["…", "**", " "]) expect(from(name, "Refund Jane")).toBe(true);
});

test("a title is none, though its words are all in the prompt", () => {
  const prompt = "Please fix `cart.ts` for [Acme](https://x.example/shop), 1. the total\n2. the voucher";
  for (const title of ["Fix cart total", "Cart.ts voucher", "Fix cart.ts for Acme", "Please fix the voucher", "Please fix cart.ts for shop"]) expect([title, from(title, prompt)]).toEqual([title, false]);
});

test("a long prompt is known by its start, however long the name is", () => {
  const prompt = `Refund [Jane](https://x.example/${"a".repeat(500)}) ${"and the others ".repeat(300)}`;
  expect(from(`Refund Jane ${"and the others ".repeat(300)}`, prompt)).toBe(true);
  expect(from(prompt, prompt)).toBe(true);
  expect(JSON.stringify(promptStarts(prompt)).length).toBeLessThan(1500);
});

test("a prompt with nothing to compare is none", () => {
  for (const prompt of ["", " \n ", "???"]) expect(promptStarts(prompt)).toEqual([]);
});

test("no prompt takes long to read", () => {
  const started = Date.now();
  for (const piece of ["[a](", "](", '"a" ', '<a b="', "1. ", "1.  ", ">  ", "[", '![a](b "c', "]: a ", "<!--", "&a", "\\(", "<a ", "`", "```a\n", "\n"]) promptStarts(`x${piece.repeat(5000)}`);
  expect(Date.now() - started).toBeLessThan(2000);
});
