#!/usr/bin/env bun
// Собирает и запускает блоки <!-- runnable --> через `dotnet run file.cs`.

import { readFileSync, readdirSync, statSync, mkdirSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve, relative, basename } from "node:path";
import { tmpdir } from "node:os";

const ROOT = resolve(import.meta.dir, "..");
const SRC = join(ROOT, "src");
const filterFlag = process.argv.indexOf("--filter");
const filter = filterFlag >= 0 ? process.argv[filterFlag + 1] : null;
const keep = process.argv.includes("--keep");

function walk(dir) {
  const result = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) result.push(...walk(path));
    else if (name.endsWith(".md")) result.push(path);
  }
  return result;
}

const blocks = [];
for (const path of walk(SRC)) {
  const rel = relative(SRC, path);
  if (filter && !rel.includes(filter)) continue;
  const lines = readFileSync(path, "utf8").split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].includes("<!-- runnable -->")) continue;
    let j = i + 1;
    while (j < lines.length && lines[j].trim() === "") j++;
    if (!/^```csharp\s*$/.test(lines[j].trim())) continue;
    const start = j + 1;
    let end = start;
    while (end < lines.length && !lines[end].startsWith("```")) end++;
    let after = end + 1;
    while (after < lines.length && lines[after].trim() === "") after++;
    let expected = null;
    let expectedLine = null;
    if (/^```text\s*$/.test(lines[after]?.trim() ?? "")) {
      const outStart = after + 1;
      let outEnd = outStart;
      while (outEnd < lines.length && !lines[outEnd].startsWith("```")) outEnd++;
      expected = lines.slice(outStart, outEnd).join("\n");
      expectedLine = after + 1;
    }
    blocks.push({
      file: rel,
      index: blocks.length + 1,
      code: lines.slice(start, end).join("\n") + "\n",
      line: i + 1,
      expected,
      expectedLine,
    });
    i = end;
  }
}

if (blocks.length === 0) {
  console.log("Блоки runnable не найдены.");
  process.exit(1);
}

const work = mkdtempSync(join(tmpdir(), "csharp-course-examples-"));
const env = {
  ...process.env,
  DOTNET_CLI_TELEMETRY_OPTOUT: "1",
  DOTNET_NOLOGO: "1",
  DOTNET_SKIP_FIRST_TIME_EXPERIENCE: "1",
  TMPDIR: process.env.TMPDIR ?? work,
};

async function runBlock(block, slot) {
  const dir = join(work, `example-${block.index}`);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "Program.cs");
  writeFileSync(file, block.code);
  const started = Date.now();
  const proc = Bun.spawn(["dotnet", "run", "--file", file], {
    env,
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => proc.kill("SIGKILL"), 180_000);
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const code = await proc.exited;
  clearTimeout(timer);
  return { ...block, slot, code, stdout, stderr, ms: Date.now() - started };
}

const results = [];
const queue = [...blocks];
const width = Math.max(1, Math.min(4, blocks.length));
await Promise.all(
  Array.from({ length: width }, async () => {
    while (queue.length > 0) {
      const block = queue.shift();
      results.push(await runBlock(block, 0));
    }
  }),
);

results.sort((a, b) => a.index - b.index);
const verifyOutput = process.argv.includes("--verify-output");
const normalize = (text) =>
  text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => !/: (warning|error) [A-Z]{1,4}\d+: /.test(line))
    .map((line) => line.replace(/\s+$/, ""))
    .join("\n")
    .replace(/\n+$/, "");

function firstDifference(expected, actual) {
  const left = expected.split("\n");
  const right = actual.split("\n");
  const size = Math.max(left.length, right.length);
  for (let i = 0; i < size; i++) {
    if (left[i] !== right[i]) {
      return `строка ${i + 1}: ожидалось «${left[i] ?? "<нет>"}», получено «${right[i] ?? "<нет>"}»`;
    }
  }
  return "нет отличий";
}

let failed = 0;
let mismatched = 0;
for (const result of results) {
  const title = `${result.file}:${result.line}`;
  if (result.code !== 0) {
    failed++;
    console.log(`FAIL  ${title}  exit=${result.code}`);
    const output = (result.stderr + result.stdout).trim().split("\n").slice(0, 40).join("\n");
    console.log(output.replace(/^/gm, "      "));
    continue;
  }

  if (verifyOutput && result.expected !== null) {
    const expected = normalize(result.expected);
    const actual = normalize(result.stdout);
    if (expected !== actual) {
      mismatched++;
      failed++;
      console.log(`MISMATCH ${title} -> text block at line ${result.expectedLine}`);
      console.log(`      ${firstDifference(expected, actual)}`);
      continue;
    }
  }

  console.log(`PASS  ${title}  (${Math.round(result.ms / 100) / 10} с)`);
}

console.log(`\nИтог: ${results.length - failed}/${results.length} PASS. Рабочий каталог: ${work}`);
if (mismatched > 0) console.log(`Вывод не совпал с блоком text: ${mismatched}.`);
if (!keep) rmSync(work, { recursive: true, force: true });
else console.log("Каталог сохранён (--keep).");
process.exit(failed === 0 ? 0 : 1);
