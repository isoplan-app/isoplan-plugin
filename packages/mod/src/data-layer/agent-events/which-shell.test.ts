import { expect, test } from "vitest";
import { defaults } from "../fixture.js";
import { toolFiles } from "./tool-files.js";
import { hasHereDocument } from "./which-shell.js";

test("a command on Windows is PowerShell's, whatever `<<` is in the text it writes", () => {
  const writes = (command: string) => toolFiles("Bash", { command }, "C:\\w\\shop", defaults, { windows: true }).writes;
  // A shift, a shell script and a C++ stream, each written to a file.
  expect(writes("@'\nexport const FLAG = 1 << SHIFT;\n'@ | Set-Content -Path src\\flags.ts")).toEqual(["C:/w/shop/src/flags.ts"]);
  expect(writes("@'\n#!/bin/sh\necho it's on\nrm old.txt\ncat <<EOF > out.txt\nhi\nEOF\n'@ | Set-Content -Path scripts\\deploy.sh")).toEqual(["C:/w/shop/scripts/deploy.sh"]);
  expect(writes('@"\r\ncat <<EOF\r\nrm old.txt\r\nEOF\r\n"@ | Set-Content -Path scripts\\deploy.sh')).toEqual(["C:/w/shop/scripts/deploy.sh"]);
  expect(writes("Set-Content -Path src\\main.cpp -Value 'std::cout << x;'")).toEqual(["C:/w/shop/src/main.cpp"]);
  // Git's own Bash, when Codex is set to use it.
  expect(writes("cat > src/new.ts <<'EOF'\nrm old.ts\nEOF")).toEqual(["C:/w/shop/src/new.ts"]);
});

test("only a word after `<<` that ends the text on a line of its own is a here-document", () => {
  for (const command of ["cat <<EOF\nhi\nEOF", "cat <<EOF\r\nhi\r\nEOF\r\n", "cat <<'E.O-F' > a\nit's\nE.O-F\necho", 'cat <<-"END"\n\thi\n\tEND', "# it's a\ncat << EOF\nEOF", "echo \"a \\\" b\" 'c' && tee a <<EOF\nEOF", "cd sub; apply_patch <<'EOF'\n\nEOF"])
    expect([command, hasHereDocument(command)]).toEqual([command, true]);
  for (const command of ["", "cat <<EOF\nhi", "cat <<EOF EOF", "cat <<<EOF\nEOF", "echo '<<EOF\nEOF'", 'echo "<<EOF\nEOF"', "cat <<EOF\n EOF", "cat <<EOF\nEOFS", "# cat <<EOF\nEOF", "$a = 1 -shl 2", "cat <<"]) expect([command, hasHereDocument(command)]).toEqual([command, false]);
});

test("no command takes long to read", () => {
  // In the processor's time: on a busy computer the clock counts what other tests do meanwhile.
  const before = process.cpuUsage();
  for (const piece of ["<<EOF ", "<<a\n", "'", '"', "@'\n", "# ", "\\"]) hasHereDocument(piece.repeat(20000));
  expect(process.cpuUsage(before).user / 1000).toBeLessThan(2000);
});
