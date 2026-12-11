#!/usr/bin/env bun
// Проверяет структуру книги: ссылки SUMMARY.md, обязательные разделы, задания, покрытие тем.

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname, resolve, relative } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const SRC = join(ROOT, "src");
const SUMMARY = join(SRC, "SUMMARY.md");

const errors = [];
const warnings = [];

function fail(message) {
  errors.push(message);
}

function walk(dir) {
  const result = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) result.push(...walk(path));
    else if (name.endsWith(".md")) result.push(path);
  }
  return result;
}

function read(path) {
  return readFileSync(path, "utf8");
}

const summaryText = read(SUMMARY);
const summaryLinks = [...summaryText.matchAll(/\]\(([^)]+\.md)\)/g)].map((m) => m[1]);
const listed = new Set(summaryLinks.map((link) => resolve(SRC, link)));

for (const link of summaryLinks) {
  const target = resolve(SRC, link);
  if (!existsSync(target)) fail(`SUMMARY.md: ссылка ведёт на отсутствующий файл ${link}`);
}

const files = walk(SRC).filter((path) => path !== SUMMARY);
for (const path of files) {
  if (!listed.has(path)) fail(`Файл не указан в SUMMARY.md: ${relative(ROOT, path)}`);
}

const REQUIRED = [
  "**Что вы изучите:**",
  "## Теория",
  "## Под капотом",
  "## Практика",
  "## Вопросы для самопроверки",
  "## Источники",
];

const RECOMMENDED = ["## Зачем это нужно", "## Сравнение с Go и C++", "## Ошибки новичков"];

function isChapter(path) {
  const rel = relative(SRC, path);
  return /^part-.*\/\d\d-.*\.md$/.test(rel);
}

for (const path of files.filter(isChapter)) {
  const text = read(path);
  const rel = relative(ROOT, path);
  for (const heading of REQUIRED) {
    if (!text.includes(heading)) fail(`${rel}: нет раздела «${heading.replace(/^#+ |\*\*/g, "").trim()}»`);
  }
  for (const heading of RECOMMENDED) {
    if (!text.includes(heading)) warnings.push(`${rel}: нет раздела «${heading.slice(3)}»`);
  }

  const tasks = text.split("\n").filter((line) => line.startsWith("### Задание"));
  if (tasks.length < 3) fail(`${rel}: заданий ${tasks.length}, нужно не меньше 3`);

  const taskBlocks = text.split(/^### Задание/m).slice(1);
  taskBlocks.forEach((block, index) => {
    if (!block.includes("**Критерии приёмки:**")) fail(`${rel}: задание ${index + 1} без критериев приёмки`);
    if (!block.includes("<details>")) fail(`${rel}: задание ${index + 1} без блока решения`);
  });

  if (!/<!-- runnable -->/.test(text)) warnings.push(`${rel}: нет ни одного блока runnable`);
}

for (const path of files) {
  const text = read(path);
  const rel = relative(ROOT, path);
  for (const match of text.matchAll(/\]\(([^)#:]+\.md)(#[^)]*)?\)/g)) {
    const target = resolve(dirname(path), match[1]);
    if (!existsSync(target)) fail(`${rel}: ссылка ведёт на отсутствующий файл ${match[1]}`);
  }
}

const TOPICS = [
  ["среда выполнения", /сред[аыу] выполнения|CLR/i, "CLR"],
  ["промежуточный язык", /промежуточн\S* язык|\bIL\b/i, "IL"],
  ["JIT", /\bJIT\b/i, "JIT"],
  ["сборка мусора", /сборк\S* мусора|\bGC\b/i, "GC"],
  ["поколения GC", /поколени/i, "поколения GC"],
  ["упаковка", /упаковк/i, "boxing"],
  ["таблица методов", /таблиц\S* методов|vtable/i, "vtable"],
  ["конечный автомат", /конечн\S* автомат|state machine/i, "state machine"],
  ["обобщения", /обобщ/i, "generics"],
  ["отложенное выполнение", /отложенн/i, "deferred execution"],
  ["async/await", /async\s*\/\s*await|`await`/i, "async/await"],
  ["Task", /`Task`|\bTask</, "Task"],
  ["NuGet", /NuGet/i, "NuGet"],
  ["ASP.NET Core", /ASP\.NET\s+Core/i, "ASP.NET Core"],
  ["контейнер зависимостей", /контейнер\w* зависимостей|DI\b|внедрени\w* зависимостей/i, "DI"],
  ["промежуточный слой конвейера", /middleware|конвейер/i, "middleware"],
  ["EF Core", /EF\s+Core/i, "EF Core"],
  ["тестирование", /xUnit|тест/i, "тесты"],
  ["go", /\bGo\b/, "сравнение с Go"],
  ["C++", /C\+\+/, "сравнение с C++"],
  ["потоки", /поток/i, "потоки"],
  ["синхронизация", /синхрониз/i, "синхронизация"],
  ["Span", /`Span</, "Span<T>"],
  ["диагностика", /dotnet-counters|dotnet-trace|диагностик/i, "диагностика"],
];

if (process.argv.includes("--topics")) {
  const whole = files.map(read).join("\n");
  for (const [name, pattern, label] of TOPICS) {
    if (!pattern.test(whole)) fail(`Нет темы: ${label}`);
  }
}

async function checkExternalLinks() {
  const urls = new Map();
  for (const path of files) {
    const text = read(path).replace(/```[\s\S]*?```/g, "");
    for (const match of text.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)) {
      const url = match[1].replace(/[.,;]$/, "");
      if (!urls.has(url)) urls.set(url, []);
      urls.get(url).push(relative(ROOT, path));
    }
  }

  const entries = [...urls.entries()];
  const queue = [...entries];
  const failed = [];
  const workers = Array.from({ length: 8 }, async () => {
    while (queue.length > 0) {
      const [url, from] = queue.shift();
      try {
        const response = await fetch(url, {
          method: "HEAD",
          redirect: "follow",
          signal: AbortSignal.timeout(20_000),
          headers: { "user-agent": "Mozilla/5.0 (course link check)" },
        });
        if (response.status >= 400 && ![403, 405, 429].includes(response.status)) {
          failed.push(`${url} -> ${response.status} (${from.join(", ")})`);
        }
      } catch (error) {
        failed.push(`${url} -> ${error.message} (${from.join(", ")})`);
      }
    }
  });
  await Promise.all(workers);
  console.log(`Внешних ссылок: ${entries.length}. Недоступных: ${failed.length}.`);
  for (const line of failed) fail(`Ссылка недоступна: ${line}`);
}

if (process.argv.includes("--links")) {
  await checkExternalLinks();
}

for (const warning of warnings) console.log(`WARN  ${warning}`);
for (const error of errors) console.log(`ERROR ${error}`);
console.log(`\nФайлов: ${files.length}. Ошибок: ${errors.length}. Предупреждений: ${warnings.length}.`);
process.exit(errors.length === 0 ? 0 : 1);
