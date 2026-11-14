// npm run i18n:check — keeps the Tamil, Malayalam and Hindi files in step with the code.
//
// Finds every text the code translates — t("…"), tx("…"), msg("…") and the fallback in errorMessage(err, "…") — then,
// for each language file in src/locales, reports:
//   missing      text the code shows that the file doesn't translate yet (it shows in English until added)  → fails
//   placeholder  a translation whose {name} placeholders differ from the English                         → fails
//   empty        a blank translation                                                                     → fails
//   screens      a menu name that differs from backend/lib/languages.py SCREENS (the AI uses those)       → fails
//   unused       a translation for text the code no longer has                                           → warning
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const src = join(root, "src");
const LANGS = ["ta", "ml", "hi"];

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** Reads a JS string literal starting at `i` (a quote). Returns [value, indexAfter] or null for templates with ${…}. */
function readString(code, i) {
  const quote = code[i];
  let j = i + 1;
  let raw = "";
  while (j < code.length && code[j] !== quote) {
    if (code[j] === "\\") { raw += code[j] + code[j + 1]; j += 2; continue; }
    if (quote === "`" && code[j] === "$" && code[j + 1] === "{") return [null, skipTemplate(code, i)];
    raw += code[j++];
  }
  const value = raw.replace(/\\(.)/g, (_, c) => ({ n: "\n", t: "\t" })[c] ?? c);
  return [value, j + 1];
}

function skipTemplate(code, i) {
  let j = i + 1;
  let depth = 0;
  while (j < code.length) {
    const c = code[j];
    if (c === "\\") { j += 2; continue; }
    if (depth === 0 && c === "`") return j + 1;
    if (c === "$" && code[j + 1] === "{") { depth++; j += 2; continue; }
    if (c === "}" && depth > 0) depth--;
    j++;
  }
  return j;
}

/** The string literals in a call's first argument, minus ones compared against (x === "trial" ? "A" : "B" → A, B). */
function firstArgumentStrings(code, start) {
  const found = [];
  let depth = 0;
  for (let i = start; i < code.length; ) {
    const c = code[i];
    if (c === '"' || c === "'" || c === "`") {
      const before = code.slice(Math.max(0, i - 4), i);
      const [value, next] = readString(code, i);
      if (value && !/[!=]==?\s*$/.test(before)) found.push(value); // "" is never a text (e.g. .replace(x, ""))
      i = next;
      continue;
    }
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) { if (depth === 0) break; depth--; }
    else if (c === "," && depth === 0) break;
    i++;
  }
  return found;
}

const keys = new Map(); // text → first place it's used
for (const file of walk(src)) {
  const rel = relative(root, file).replaceAll("\\", "/");
  if (LANGS.some((lang) => rel === `src/locales/${lang}.ts`)) continue;
  const code = readFileSync(file, "utf8");
  const calls = /(?<![\w.$])(?:t|tx|msg|translate)\(/g;
  for (const match of code.matchAll(calls)) {
    const line = code.slice(code.lastIndexOf("\n", match.index) + 1, match.index).trimStart();
    if (line.startsWith("//") || line.startsWith("*") || line.startsWith("/*")) continue; // examples in comments
    for (const text of firstArgumentStrings(code, match.index + match[0].length)) {
      if (!keys.has(text)) keys.set(text, `${rel}:${code.slice(0, match.index).split("\n").length}`);
    }
  }
  for (const match of code.matchAll(/errorMessage\([^,()]+(?:\([^()]*\))?,\s*/g)) {
    const at = match.index + match[0].length;
    if (code[at] === '"' || code[at] === "'") {
      const [value] = readString(code, at);
      if (value && !keys.has(value)) keys.set(value, `${rel}:${code.slice(0, at).split("\n").length}`);
    }
  }
}
// The English fallback inside errorMessage itself.
keys.set("Something went wrong. Please try again.", keys.get("Something went wrong. Please try again.") ?? "src/lib/auth.ts");

const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

// The menu names the AI assistant uses (backend/lib/languages.py SCREENS) must match the app's.
const languagesPy = readFileSync(join(root, "..", "backend", "lib", "languages.py"), "utf8");
function screensFor(lang) {
  const block = languagesPy.match(new RegExp(`'${lang}': \\{([^}]*)\\}`))?.[1] ?? "";
  return Object.fromEntries([...block.matchAll(/'([^']+)': '([^']+)'/g)].map((m) => [m[1], m[2]]));
}

let failed = false;
for (const lang of LANGS) {
  const dict = (await import(pathToFileURL(join(src, "locales", `${lang}.ts`)).href)).default;
  const problems = [];
  const missing = [...keys.keys()].filter((key) => !(key in dict));
  for (const key of missing) problems.push(`  missing      ${JSON.stringify(key)}  (${keys.get(key)})`);
  for (const [key, value] of Object.entries(dict)) {
    if (!value.trim()) problems.push(`  empty        ${JSON.stringify(key)}`);
    else if (placeholders(key) !== placeholders(value)) problems.push(`  placeholder  ${JSON.stringify(key)} → ${JSON.stringify(value)}`);
  }
  for (const [english, local] of Object.entries(screensFor(lang))) {
    if (dict[english] !== undefined && dict[english] !== local) problems.push(`  screens      ${JSON.stringify(english)}: app says ${JSON.stringify(dict[english])}, AI says ${JSON.stringify(local)}`);
  }
  const unused = Object.keys(dict).filter((key) => !keys.has(key));
  const covered = keys.size - missing.length;
  console.log(`${lang}: ${covered}/${keys.size} texts translated${unused.length ? `, ${unused.length} unused` : ""}`);
  if (problems.length) { failed = true; console.log(problems.join("\n")); }
  for (const key of unused) console.log(`  unused       ${JSON.stringify(key)}`);
}
if (failed) {
  console.log("\nFix the lines above (src/locales/<lang>.ts).");
  process.exit(1);
}
