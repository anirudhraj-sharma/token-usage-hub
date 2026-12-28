// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 anirudhraj-sharma
//
// Static security audit for token-usage-hub. Plain Node.js, no dependencies, reads files only.
//
//   node scripts/audit.mjs            (from the repository root, or from anywhere)
//   node scripts/audit.mjs <folder>   (audit another copy of the mod)
//
// It fails (exit code 1) when the mod's code could reach the network, run a program, read files,
// read or send prompts and answers, compact by itself, call $.command.run or poll;
// the mod is strictly read-only. Hits in comments, tests and docs
// are listed for a person to read, not failed. "FAIL" lines name the file and line.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
const MODULE = "hooks/token-usage-hub.mjs";
const read = (rel) => fs.readFileSync(path.join(repo, rel), "utf8").split(/\r?\n/);

// A line is a comment line when it starts with // (after spaces). The module has no block
// comments: a /* or */ on any line of it fails (step 2), so code cannot hide behind one.
const isComment = (line) => /^\s*\/\//.test(line);

// Patterns that must not appear on any code line of the module.
const ZERO = [
  // Network and telemetry.
  ["fetch call", /\bfetch\s*\(/],
  ["URL", /https?:\/\//],
  ["socket/XHR/SSE", /WebSocket|XMLHttpRequest|EventSource/],
  ["Anthropic API host", /api\.anthropic\.com/],
  ["$.fs / $.http", /\$\.(fs|http)\./],
  // Programs and files.
  ["child_process", /child_process/],
  ["exec/spawn call", /\b(exec|execSync|execFile|spawn|spawnSync)\s*\(/],
  [".exec(", /\.exec\(/],
  ["$.process", /\$\.process\./],
  ["reg query", /reg(\.exe)?\s+query/i],
  ["defaults read", /defaults\s+read/],
  ["config.json", /(?<!ts)config\.json/],
  ["APPDATA/USERPROFILE/credentials", /APPDATA|USERPROFILE|credentials/i],
  // Token-count requests to the API.
  ["countTokens", /countTokens/],
  ["breakdown (token-count request)", /breakdown/],
  // Prompts and answers: never read, never sent.
  ["GO pill / answer parsing", /goPill|goList|goAnswer|goStep|asUser|\.answer\b/],
  ["$.prompt", /\$\.prompt\./],
  ["prompt or turn.start hook", /on\(\s*["'`](turn\.start|prompt\.)/],
  ["direct session action", /\$\.session\.(compact|append|send|authorize|info|submit)\(/],
  ["text left for the model (context key)", /(^|[{,(]\s*)context\s*:|[{,]\s*context\s*[,}]/],
  // The same key spelled another way: quoted, computed, set on an object, or split into parts.
  ["text left for the model (context key, other spelling)", /["'`]context["'`]\s*:|\[\s*["'`]context["'`]\s*\]\s*:|\.context\s*=(?!=)|["'`]con["'`]\s*\+|\\x63ontext|\\u0063ontext|\bcontext\s*\]\s*=/],
  // Compaction and timers.
  ["auto-compact names", /autoCompact|watchAuto|compactNow|autoCompactAt/i],
  ["percent threshold compact", /percent[^\n]*(>=|>)[^\n]*compact|compact[^\n]*(>=|>)[^\n]*percent/i],
  ["setInterval/setTimeout", /setInterval|setTimeout/],
  // The mod never runs a command and never schedules a one-shot timer: both banned outright.
  ["$.command.run (banned: the mod is strictly read-only)", /\$\.command\.run\(/],
  ["$.clock.after (banned: no one-shot timers)", /\$\.clock\.after\(/],
  ["removed compaction-trigger names", /compactPress|pressPending|busyNow/],
  // Code loading, and reaching $ by a computed name (which would hide a call from these rules).
  ["eval/new Function/dynamic import", /\beval\s*\(|new Function|import\s*\(/],
  ["$ by computed name / Reflect", /\$\s*(\?\.)?\s*\[|Reflect\./],
  // Options that keep state past the session, run commands mid-turn, or press buttons by key.
  ["lasts/immediate/hotkey/autoFocus", /lasts|immediate|hotkey|autoFocus/],
  // In SVG markup: a script, an embedded image or page, a link, an event attribute (always
  // quoted), or a url() that is not a reference inside the same document.
  ["SVG markup reaching out", /<(script|image|use|foreignObject|a)\b|href\s*=|\son[a-z]+\s*=\s*["'`]|url\((?!#)/i],
];

// The one allowed code line for the URL rule: the SVG namespace name every desktop picture must
// carry. It is an identifier; nothing is fetched from it. Matched whole, nothing else on the line.
const SVG_NS_LINE = 'const SVG_NS = "http://www.w3.org/2000/svg";';

// Calls that must appear exactly this many times on code lines.
const EXACT = [
  ["$.command.run(", /\$\.command\.run\(/g, 0],
  ["$.clock.every(", /\$\.clock\.every\(/g, 1],
  ["$.clock.after(", /\$\.clock\.after\(/g, 0],
  ["$.store.set(", /\$\.store\.set\(/g, 6],
];

// The mod's own store holds these keys and no other: the shared limits, the week's readings,
// one entry per session (turns:<id>), the seven pill switches, one stats entry per session
// (stats:<id>) and the past stats entry.
const STORE_KEYS = [
  ['SHARED_KEY', '"limits"'],
  ['WEEK_KEY', '"week"'],
  ['TURNS_PREFIX', '"turns:"'],
  ['PREFS_KEY', '"prefs"'],
  ['STATS_PREFIX', '"stats:"'],
  ['PAST_KEY', '"stats-past"'],
];
// Each line that writes the store, whole (trimmed), as it must read: the key, then what is
// written. Each appears exactly once, and no other line writes.
const STORE_SETS = [
  "await $.store.set(turnsKey, {",
  "if (!stored || !(stored.at > at)) await $.store.set(SHARED_KEY, limits);",
  "await $.store.set(WEEK_KEY, week);",
  "await $.store.set(PREFS_KEY, prefsOf(next));",
  "await $.store.set(statsKey, { v: STATS_VERSION, at: await $.clock.now(), start: dayOnly(myStats.start), days: daysOf(myStats.days, oldest) });",
  "await $.store.set(PAST_KEY, { v: STATS_VERSION, ids: past.ids, starts: past.starts, days: daysOf(past.days, oldest) });",
];
// The stats entry's key: none, or stats:<this session's id>.
const STATS_KEY_LINES = ["let statsKey = null;", "statsKey = null;", "statsKey = STATS_PREFIX + (await $.session.id());"];
// What the stats entry writes: this session's days, set only empty or from the stored entry as
// statsOf rebuilt it; each day one blankDay (numbers only), counted by countMessage/countUsage.
const MINE_LINES = ["let myStats = emptyStats();", "myStats = emptyStats();", "myStats = { start: entry.start, days: entry.days };"];
const BLANK_DAY_BODY = "  return { m: 0, h: new Array(24).fill(0), u: {}, v: 0 };";
// Both stats writes pass their days through daysOf, which rebuilds each day from blankDay with
// these exact pieces: counts capped finite numbers, model ids that match MODEL_RE, day keys that
// match DAY_RE. Each line must stand exactly once.
// daysOf, whole: the one function both stats writes pass their days through.
const DAYS_OF_LINES = [
  "function daysOf(raw, oldest) {",
  "  const out = {};",
  "  if (!raw || typeof raw !== \"object\") return out;",
  "  for (const [k, d] of Object.entries(raw)) {",
  "    if (!DAY_RE.test(k) || k < oldest || !d || typeof d !== \"object\") continue;",
  "    const day = blankDay();",
  "    day.m = count(d.m);",
  "    day.v = count(d.v);",
  "    if (Array.isArray(d.h)) for (let i = 0; i < 24; i++) day.h[i] = count(d.h[i]);",
  "    if (d.u && typeof d.u === \"object\") {",
  "      for (const [id, row] of Object.entries(d.u).slice(0, 200)) {",
  "        if (modelKey(id) !== id || !Array.isArray(row)) continue;",
  "        // Past the cap, a model joins \"other\": merged days never lose a model's figures.",
  "        const key = Object.prototype.hasOwnProperty.call(day.u, id) || Object.keys(day.u).length < DAY_MODELS ? id : \"other\";",
  "        if (!Object.prototype.hasOwnProperty.call(day.u, key)) day.u[key] = [0, 0, 0, 0, 0, 0];",
  "        for (let i = 0; i < 6; i++) day.u[key][i] = count(day.u[key][i] + count(row[i]));",
  "      }",
  "    }",
  "    out[k] = day;",
  "  }",
  "  return out;",
  "}"
];
const STATS_SANITIZER_LINES = [
  "const count = (v) => (Number.isFinite(v) && v >= 0 ? Math.min(v, NUMBER_CAP) : 0);",
  "const dayOnly = (k) => (typeof k === \"string\" && DAY_RE.test(k) ? k : \"\");",
  "const DAY_RE = /^\\d{4}-\\d{2}-\\d{2}$/;",
  "const MODEL_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;",
  "if (!DAY_RE.test(k) || k < oldest || !d || typeof d !== \"object\") continue;",
  "if (modelKey(id) !== id || !Array.isArray(row)) continue;",
  "return MODEL_RE.test(id) && !NOT_KEYS.includes(id) ? id : \"other\";",
];
// The session entry's fields, in order, between that first line and its closing "});".
const TURNS_FIELDS = ["v: TURNS_VERSION,", "at: await $.clock.now(),", "readings,", "cache,", "compacted,", "seenTtl,", "saved: savedUsd,", "lastPrompt,", "lastPrompt5h,", "team,", "main: mainTotals,", "mainEffort,"];
// The only values the session entry's key ever takes: none, or turns:<this session's id>.
const TURNS_KEY_LINES = ["let turnsKey = null;", "turnsKey = null;", "turnsKey = TURNS_PREFIX + (await $.session.id());"];
// The one shape that reaches the "prefs" key: seven booleans, nothing else.
const PREFS_BODY = "  return { context: p?.context !== false, fiveHour: p?.fiveHour !== false, sevenDay: p?.sevenDay !== false, cache: p?.cache !== false, cost: p?.cost !== false, saved: p?.saved !== false, models: p?.models !== false };";
// The only code lines where a key named "context" may stand: the seven pill switches (their
// default, their /hud words, the two presets, their names in three languages, prefsOf). Each is
// matched whole; a "context" key on any other line still fails, as a hook's answer could carry
// text for the model under it.
const CONTEXT_KEY_LINES = [
  "const pillsShown = atom({ plugin: \"token-usage-hub\", key: \"pills\" }, { context: true, fiveHour: true, sevenDay: true, cache: true, cost: true, saved: true, models: true });",
  "const PILL_WORDS = { context: \"context\", fiveHour: \"5h\", sevenDay: \"7d\", cache: \"cache\", cost: \"cost\", saved: \"saved\", models: \"models\" };",
  "lean: { context: false, fiveHour: true, sevenDay: true, cache: true, cost: true, saved: true, models: false },",
  "all: { context: true, fiveHour: true, sevenDay: true, cache: true, cost: true, saved: true, models: true },",
  "pillNames: { context: \"Context\", fiveHour: \"5h\", sevenDay: \"7d\", cache: \"Cache\", cost: \"Cost\", saved: \"Saved\", models: \"Models\" },",
  "pillNames: { context: \"Contexte\", fiveHour: \"5 h\", sevenDay: \"7 j\", cache: \"Cache\", cost: \"Coût\", saved: \"Économies\", models: \"Modèles\" },",
  "pillNames: { context: \"Контекст\", fiveHour: \"5ч\", sevenDay: \"7д\", cache: \"Кэш\", cost: \"Стоимость\", saved: \"Экономия\", models: \"Модели\" },",
  "return { context: p?.context !== false, fiveHour: p?.fiveHour !== false, sevenDay: p?.sevenDay !== false, cache: p?.cache !== false, cost: p?.cost !== false, saved: p?.saved !== false, models: p?.models !== false };"
];

let failed = 0;
const fail = (msg) => {
  failed++;
  console.log("FAIL " + msg);
};
const ok = (msg) => console.log("ok   " + msg);

// 1. The module: the forbidden patterns on code lines; hits in comments are listed.
for (const rel of [MODULE, "hooks/hooks.json"]) {
  const lines = read(rel);
  for (const [name, re] of ZERO) {
    lines.forEach((line, i) => {
      if (!re.test(line)) return;
      if (isComment(line)) console.log(`note ${rel}:${i + 1} [${name}] in a comment: ${line.trim().slice(0, 110)}`);
      else if (name === "text left for the model (context key)" && CONTEXT_KEY_LINES.includes(line.trim())) console.log(`note ${rel}:${i + 1} [${name}] allowed pill-switch line`);
      else if (name === "URL" && line.trim() === SVG_NS_LINE) console.log(`note ${rel}:${i + 1} [${name}] allowed SVG namespace name: ${line.trim()}`);
      else fail(`${rel}:${i + 1} [${name}]: ${line.trim().slice(0, 110)}`);
    });
  }
}
ok("no forbidden pattern on a code line");
// Each allowed pill-switch line stands exactly once: a copy (inside a hook's answer, say) fails.
{
  const code = read(MODULE).filter((l) => !isComment(l)).map((l) => l.trim());
  for (const want of CONTEXT_KEY_LINES) {
    const n = code.filter((l) => l === want).length;
    if (n !== 1) fail(`pill-switch line with a "context" key appears ${n} times, want 1: ${want.slice(0, 90)}`);
  }
  ok(`pill-switch lines with a "context" key: ${CONTEXT_KEY_LINES.length}, each exactly once`);
}

// 2. The module: exact counts (no command run, no one-shot timer).
{
  const lines = read(MODULE);
  const code = lines.filter((l) => !isComment(l)).join("\n");
  for (const [name, re, want] of EXACT) {
    const got = (code.match(re) ?? []).length;
    if (got !== want) fail(`count ${name}: ${got}, want ${want}`);
    else ok(`count ${name} = ${got}`);
  }
  // Nothing imported but the engine's own API: no dependencies.
  const imports = lines.filter((l) => !isComment(l) && /^\s*import\b/.test(l));
  for (const l of imports) if (!/from\s+["']claude-code["'];?\s*$/.test(l)) fail(`${MODULE}: import of something else than "claude-code": ${l.trim()}`);
  ok(`imports: ${imports.length}, all from "claude-code"`);
  // Every redraw request names the band.
  lines.forEach((line, i) => {
    if (isComment(line)) return;
    for (const call of line.match(/\$\.ui\.invalidate\([^)]*\)/g) ?? []) if (call !== '$.ui.invalidate("ui.render")') fail(`${MODULE}:${i + 1} invalidate: ${call}`);
  });
  // No block comments: nothing can hide behind one; no template interpolation on a comment line
  // (inside a multi-line template, such a line would run).
  lines.forEach((line, i) => {
    if (/\/\*|\*\//.test(line)) fail(`${MODULE}:${i + 1} block comment marker (code could hide behind it): ${line.trim().slice(0, 110)}`);
    if (isComment(line) && line.includes("${")) fail(`${MODULE}:${i + 1} template interpolation on a comment line: ${line.trim().slice(0, 110)}`);
  });
  ok("no block comments; no interpolation on comment lines");

  // $.command and $.clock: reached only as $.command.register( and $.clock.<now|every>( (no
  // alias, no destructuring of $, no split line), so the two bans above cannot be walked around.
  const commandUses = (code.match(/\$\.command\b/g) ?? []).length;
  const commandRegs = (code.match(/\$\.command\.register\(/g) ?? []).length;
  if (commandUses !== commandRegs) fail(`$.command is reached ${commandUses - commandRegs} time(s) other than as $.command.register( (alias or split line)`);
  else ok(`$.command reached only as $.command.register( (${commandRegs} call)`);
  const clockUses = (code.match(/\$\.clock\b/g) ?? []).length;
  const clockCalls = (code.match(/\$\.clock\.(now|every)\(/g) ?? []).length;
  if (clockUses !== clockCalls) fail(`$.clock is reached ${clockUses - clockCalls} time(s) other than as $.clock.<now|every>( (alias or split line)`);
  else ok(`$.clock reached only as $.clock.<now|every>( (${clockCalls} calls)`);
  const aliasing = code.split("\n").filter((l) => /=\s*\$\s*[;,)]|\}\s*=\s*\$\b/.test(l));
  if (aliasing.length) fail(`$ is aliased or destructured: ${aliasing[0].trim().slice(0, 110)}`);
  else ok("$ is never aliased or destructured");

  // The store: reached only as $.store.<get|set|keys|delete>( (no alias, no computed name, no
  // optional call, no line split), four keys, each write exactly as listed.
  const storeWords = (code.match(/\bstore\b/g) ?? []).length;
  const storeCalls = (code.match(/\$\.store\.(get|set|keys|delete)\(/g) ?? []).length;
  if (storeWords !== storeCalls) fail(`the store is reached ${storeWords - storeCalls} time(s) other than as $.store.<get|set|keys|delete>( (alias, destructuring, optional call or split line)`);
  else ok(`store reached only as $.store.<method>( (${storeCalls} calls)`);
  for (const [name, value] of STORE_KEYS) {
    const defs = lines.filter((l) => !isComment(l) && new RegExp(`\\b${name}\\s*=`).test(l) && !new RegExp(`\\b${name}\\s*==`).test(l));
    if (defs.length !== 1 || defs[0].trim() !== `const ${name} = ${value};`) fail(`store key ${name} is not exactly ${value}, set once: ${defs.map((l) => l.trim()).join(" | ") || "missing"}`);
  }
  ok(`store keys: ${STORE_KEYS.map(([, v]) => v).join(", ")}`);
  const setLines = lines.map((l, i) => [l.trim(), i]).filter(([l, i]) => !isComment(lines[i]) && /store\.set/.test(l));
  for (const [l, i] of setLines) if (!STORE_SETS.includes(l)) fail(`${MODULE}:${i + 1} unexpected store write: ${l}`);
  for (const want of STORE_SETS) {
    const n = setLines.filter(([l]) => l === want).length;
    if (n !== 1) fail(`store write "${want}" appears ${n} times, want 1`);
  }
  ok(`each store write is one of the ${STORE_SETS.length} listed lines, each once`);
  // The session entry: its fields as listed, and its key only ever turns:<this session's id>.
  const turnsAt = lines.findIndex((l) => l.trim() === STORE_SETS[0]);
  const fields = [];
  for (let i = turnsAt + 1; i > 0 && i < lines.length && lines[i].trim() !== "});"; i++) fields.push(lines[i].trim());
  if (JSON.stringify(fields) !== JSON.stringify(TURNS_FIELDS)) fail(`session entry fields changed: ${fields.join(" ")}`);
  else ok(`session entry fields: ${TURNS_FIELDS.length}, as listed`);
  lines.forEach((line, i) => {
    if (isComment(line) || !/\bturnsKey\s*=(?!=)/.test(line)) return;
    if (!TURNS_KEY_LINES.includes(line.trim())) fail(`${MODULE}:${i + 1} turnsKey set to something else: ${line.trim()}`);
  });
  ok("turnsKey: null or turns:<session id> only");
  // The stats entry: its key only ever stats:<this session's id>; its days only numbers.
  lines.forEach((line, i) => {
    if (isComment(line)) return;
    if (/\bstatsKey\s*=(?!=)/.test(line) && !STATS_KEY_LINES.includes(line.trim())) fail(`${MODULE}:${i + 1} statsKey set to something else: ${line.trim()}`);
    if (/\bmyStats\s*=(?!=)/.test(line) && !MINE_LINES.includes(line.trim())) fail(`${MODULE}:${i + 1} the stats days set to something else: ${line.trim()}`);
  });
  ok("statsKey: null or stats:<session id> only; this session's days set only empty or from statsOf");
  const blankDef = lines.findIndex((l) => /^function blankDay\(\) \{$/.test(l));
  if (blankDef < 0 || lines[blankDef + 1] !== BLANK_DAY_BODY || lines[blankDef + 2] !== "}") fail(`blankDay is not exactly the numbers-only day (line ${blankDef + 1})`);
  else ok(`a stats day: messages, 24 hours, per-model numbers, saved (blankDay at line ${blankDef + 1})`);
  // The stats days are written by these functions alone, each by its exact name.
  for (const [name, want] of [["countMessage", 3], ["countUsage", 3]]) {
    const got = (code.match(new RegExp(String.raw`\b${name}\b`, "g")) ?? []).length;
    if (got !== want) fail(`${name} appears ${got} times, want ${want} (its definition and its calls)`);
  }
  ok("stats days counted only by countMessage and countUsage");
  for (const want of STATS_SANITIZER_LINES) {
    const n = lines.filter((l) => !isComment(l) && l.trim() === want).length;
    if (n !== 1) fail(`stats sanitizer line appears ${n} times, want 1: ${want}`);
  }
  if ((code.match(/\bfunction daysOf\(/g) ?? []).length !== 1 || (code.match(/\b(const|let|var)\s+(daysOf|dayOnly|count|modelKey)\s*=|\b(daysOf|dayOnly|modelKey)\s*=(?!=)/g) ?? []).filter((m) => !/const (count|dayOnly) =/.test(m)).length !== 0) fail("daysOf, dayOnly, count or modelKey is defined twice or rebound");
  {
    const at = lines.findIndex((l) => l === DAYS_OF_LINES[0]);
    if (at < 0 || JSON.stringify(lines.slice(at, at + DAYS_OF_LINES.length)) !== JSON.stringify(DAYS_OF_LINES)) fail(`daysOf is not exactly the listed ${DAYS_OF_LINES.length} lines (line ${at + 1})`);
  }
  ok(`stats writes pass through daysOf and dayOnly; their ${STATS_SANITIZER_LINES.length} key lines as listed`);
  // No compound or chained assignment to a store key: it stays the prefix plus the session id.
  lines.forEach((line, i) => {
    if (!isComment(line) && /\b(statsKey|turnsKey)\s*(\+|-|\*|\/|%|\|\||&&|\?\?|\|)=/.test(line)) fail(`${MODULE}:${i + 1} a store key changed in place: ${line.trim()}`);
  });
  ok("store keys never changed in place");
  // The prefs value: built by the one seven-boolean prefsOf, never shadowed or rebound.
  const prefsDef = lines.findIndex((l) => /^function prefsOf\(p\) \{$/.test(l));
  if (prefsDef < 0 || lines[prefsDef + 1] !== PREFS_BODY || lines[prefsDef + 2] !== "}") fail(`prefsOf is not exactly the seven-boolean function (line ${prefsDef + 1})`);
  else ok(`prefs: seven booleans only (prefsOf at line ${prefsDef + 1})`);
  const prefsUses = code.match(/\bprefsOf\b.?/g) ?? [];
  if (prefsUses.some((u) => u !== "prefsOf(")) fail(`prefsOf used other than as a call (shadowed, passed or rebound): ${prefsUses.filter((u) => u !== "prefsOf(").join(" ")}`);
  if ((code.match(/\b(const|let|var|function|class)\s+prefsOf\b|\bprefsOf\s*=/g) ?? []).length !== 1) fail("prefsOf is defined more than once");
  else ok("prefsOf defined once, only ever called");
}

// 3. The manifest: no network hosts declared; one module; URLs only for author and homepage.
{
  const manifest = JSON.parse(fs.readFileSync(path.join(repo, ".claude-plugin/plugin.json"), "utf8"));
  if (!Array.isArray(manifest.network?.hosts) || manifest.network.hosts.length !== 0) fail(`plugin.json: network.hosts is not []`);
  else ok("plugin.json: network.hosts = []");
  const hooks = JSON.parse(fs.readFileSync(path.join(repo, "hooks/hooks.json"), "utf8"));
  if (JSON.stringify(hooks) !== JSON.stringify({ modules: ["./token-usage-hub.mjs"] })) fail(`hooks.json: not exactly one module: ${JSON.stringify(hooks)}`);
  else ok("hooks.json: one module, ./token-usage-hub.mjs");
  for (const rel of [".claude-plugin/plugin.json", ".claude-plugin/marketplace.json"]) {
    read(rel).forEach((line, i) => {
      if (/goPill/.test(line)) fail(`${rel}:${i + 1} goPill`);
      if (/https?:\/\//.test(line) && !/"(url|homepage)"\s*:/.test(line)) fail(`${rel}:${i + 1} URL outside author/homepage: ${line.trim()}`);
    });
  }
  ok(".claude-plugin checked");
}

// 4. No dependencies: no package manifest or installed packages in the repository.
for (const rel of ["package.json", "package-lock.json", "node_modules"]) {
  if (fs.existsSync(path.join(repo, rel))) fail(`${rel} exists: the mod has no dependencies`);
}
ok("no package.json, lock file or node_modules");

// 5. Tests: hits listed for a look (a test names what it guards against).
{
  const rel = "tests/token-usage-hub.test.ts";
  const lines = read(rel);
  for (const [name, re] of ZERO) lines.forEach((line, i) => re.test(line) && console.log(`test ${rel}:${i + 1} [${name}]: ${line.trim().slice(0, 110)}`));
}

// 5b. The importer (scripts/init.mjs): an opt-in offline CLI that Claude Code never loads. It may
// read files and write the mod's store file (and its backup), nothing else: no network, no
// program, no code loading, no credential or settings files, no personal paths. Every line that
// is not a // comment is checked (block comments are not special-cased: stricter, never looser).
{
  const INIT = "scripts/init.mjs";
  const INIT_TEST = "scripts/init.test.mjs";
  const INIT_IMPORTS = ["node:fs", "node:path", "node:os", "node:readline", "node:url", "node:crypto"];
  const FS_READS = ["readFileSync", "readdirSync", "statSync", "lstatSync", "fstatSync", "existsSync", "createReadStream", "realpathSync", "accessSync", "opendirSync"];
  // No copyFileSync: a copy opens its source by name again, after any check of it (CWE-367).
  const FS_WRITES = ["writeFileSync", "renameSync", "mkdirSync", "unlinkSync", "openSync"];
  // Neither a read nor a write: closing a descriptor, and the open flags.
  const FS_OTHER = ["closeSync", "constants"];
  const INIT_ZERO = [
    // Network.
    ["fetch call", /\bfetch\s*\(/],
    ["network module name", /["'`](node:)?(https?|http2|net|tls|dgram|dns|inspector|worker_threads|cluster)["'`]/],
    ["socket/XHR/SSE/beacon", /WebSocket|XMLHttpRequest|EventSource|sendBeacon/],
    ["Anthropic API host", /api\.anthropic\.com/],
    // Programs.
    ["child_process", /child_process/],
    ["exec/spawn/fork call", /\b(execSync|execFile|execFileSync|spawn|spawnSync|fork)\s*\(|(^|[^.\w])exec\s*\(/],
    // The same things reached indirectly (a lexical gate: a person reads the code as well).
    ["globalThis, dlopen or computed string key", /\bglobalThis\b|\bprocess\.dlopen|\[\s*["'`][^\]]*["'`]\s*\+/],
    // Code loading.
    ["eval/new Function/vm/dynamic import/require", /\beval\s*\(|new\s+Function\b|\bFunction\s*\(|["'`](node:)?vm["'`]|\bimport\s*\(|\brequire\s*\(|createRequire|WebAssembly|process\.binding/],
    // Credentials, settings, environment files.
    // Reading the OS credential store needs a native module or a program, which the import allowlist and the
    // child_process ban above already rule out, so it is not listed here.
    ["config/credential/settings file", /config\.json|\.?credentials|settings\.json|settings\.local\.json|keytar|dotenv|["'`/]\.env\b|\.env["'`]|auth[_ -]?token|oauth|bearer|api[_-]?key|\bsecret/i],
    // Personal paths and identities.
    ["personal path or identity", /[A-Za-z]:[\\/]+Users|\/Users\/|\/home\/|anirudh|[\w.+-]+@[\w-]+\.[\w.-]+/i],
  ];
  const lines = fs.existsSync(path.join(repo, INIT)) ? read(INIT) : null;
  if (!lines) fail(`${INIT} missing`);
  else {
    for (const [name, re] of INIT_ZERO) {
      lines.forEach((line, i) => {
        if (!re.test(line)) return;
        if (isComment(line)) console.log(`note ${INIT}:${i + 1} [${name}] in a comment: ${line.trim().slice(0, 110)}`);
        else fail(`${INIT}:${i + 1} [${name}]: ${line.trim().slice(0, 110)}`);
      });
    }
    ok(`${INIT}: no forbidden pattern on a code line`);
    // Imports: only the listed node: modules; fs only as the default import (so each write is a visible
    // fs.<name>( call), and node:crypto only for randomBytes (the temp file's unguessable name).
    let imports = 0;
    lines.forEach((line, i) => {
      if (isComment(line)) return;
      const from = line.match(/\bfrom\s+["']([^"']+)["']/) ?? line.match(/^\s*import\s+["']([^"']+)["']/);
      if (!from) return;
      imports++;
      if (!INIT_IMPORTS.includes(from[1])) fail(`${INIT}:${i + 1} import of ${from[1]} (allowed: ${INIT_IMPORTS.join(", ")})`);
      if (from[1] === "node:fs" && !/^\s*import\s+fs\s+from\s+["']node:fs["'];?\s*$/.test(line)) fail(`${INIT}:${i + 1} node:fs must be imported as "import fs from \"node:fs\"": ${line.trim()}`);
      if (from[1] === "node:crypto" && !/^\s*import\s+\{\s*randomBytes\s*\}\s+from\s+["']node:crypto["'];?\s*$/.test(line)) fail(`${INIT}:${i + 1} node:crypto must be imported as "import { randomBytes } from \"node:crypto\"": ${line.trim()}`);
    });
    ok(`${INIT}: ${imports} import(s), all from the allowed node: modules`);
    // File system: every fs.<method> is a listed read or a listed write; fs is never aliased or indexed.
    const writes = [];
    lines.forEach((line, i) => {
      if (isComment(line)) return;
      for (const m of line.matchAll(/\bfs\.(\w+)/g)) {
        if (FS_WRITES.includes(m[1])) writes.push(`${i + 1} fs.${m[1]}: ${line.trim().slice(0, 100)}`);
        else if (!FS_READS.includes(m[1]) && !FS_OTHER.includes(m[1])) fail(`${INIT}:${i + 1} fs.${m[1]} is neither a listed read nor a listed write`);
      }
      if (/\bfs\s*\[|=\s*fs\s*[;,)]|\}\s*=\s*fs\b/.test(line)) fail(`${INIT}:${i + 1} fs is aliased, destructured or indexed: ${line.trim().slice(0, 110)}`);
    });
    ok(`${INIT}: file system calls limited to reads (${FS_READS.join(", ")}) and writes (${FS_WRITES.join(", ")})`);
    // No write may create or replace a file through a name something else already holds (CWE-377/59),
    // and the backup holds the bytes that were checked, never a second read by name (CWE-367): a file
    // is opened only to create it exclusively (O_WRONLY|O_CREAT|O_EXCL), in createNew() alone, or to read
    // it with O_NOFOLLOW; createNew() is held to its exact lines, since O_EXCL alone follows a link to a
    // missing file on Windows;
    // the store is read again once, through one descriptor, its bytes compared with the preview's; the
    // backup is created exclusively at 0600 and gets those bytes; the temp file gets the new store and a
    // random name; only a temp file this run created is removed. Each rule names the exact shape it
    // accepts, and each must find its line.
    const CREATE_NEW = [
      "function createNew(file, mode) {",
      "  const taken = () => Object.assign(new Error(`EEXIST: file already exists, open '${file}'`), { code: \"EEXIST\" });",
      "  if (fs.lstatSync(file, { throwIfNoEntry: false })) throw taken();",
      "  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, mode);",
      "  try {",
      "    const made = fs.fstatSync(fd, { bigint: true });",
      "    const named = fs.lstatSync(file, { bigint: true });",
      "    if (!named.isFile() || named.ino !== made.ino) throw taken();",
      "  } catch (e) {",
      "    fs.closeSync(fd);",
      "    throw Object.assign(e, { empty: file });",
      "  }",
      "  return fd;",
      "}",
    ];
    const made = lines.indexOf(CREATE_NEW[0]);
    if (made < 0 || !CREATE_NEW.every((l, i) => lines[made + i] === l)) fail(`${INIT}: createNew() is missing or not the lines this audit was read against (update CREATE_NEW after reading the change)`);
    // Both files come from createNew(), each used once, and each is marked as this run's only after that.
    for (const pair of [
      ["    const bfd = createNew(backup, 0o600);", "    backupCreated = true;"],
      ["    const fd = createNew(tmp, held.mode);", "    tmpCreated = true;"],
    ]) {
      const at = lines.indexOf(pair[0]);
      if (at < 0 || lines[at + 1] !== pair[1] || pair.some((l) => lines.filter((x) => x.trim() === l.trim()).length !== 1)) fail(`${INIT}: "${pair[0].trim()}" must be there once, with "${pair[1].trim()}" as the next line and nowhere else`);
    }
    for (const l of ["fs.writeFileSync(bfd, held.bytes);", "fs.writeFileSync(fd, p.nextText);"]) {
      if (lines.filter((x) => x.trim() === l).length !== 1) fail(`${INIT}: "${l}" must be there once`);
    }
    const EXCLUSIVE = [
      ["fs.openSync( that is neither an exclusive create nor a read-only open with O_NOFOLLOW", /\bfs\.openSync\(/, (l) => (/\bO_WRONLY\b/.test(l) && /\bO_CREAT\b/.test(l) && /\bO_EXCL\b/.test(l)) || (/\bO_RDONLY\b/.test(l) && /\bO_NOFOLLOW\b/.test(l) && !/\bO_(WRONLY|RDWR|CREAT|TRUNC|APPEND)\b/.test(l))],
      ["a file created outside createNew()", /\bO_(WRONLY|RDWR|CREAT|EXCL)\b/, (l) => l === CREATE_NEW[3]],
      ["createNew() used for anything but the backup, owner-only (0o600), and the temp file", /\bcreateNew\b/, (l) => l === CREATE_NEW[0] || /^\s*const (bfd = createNew\(backup, 0o600\)|fd = createNew\(tmp, held\.mode\));$/.test(l)],
      ["fs.writeFileSync( of anything but the checked bytes to the backup or the new store to the temp file", /\bfs\.writeFileSync\(/, (l) => /^\s*fs\.writeFileSync\((bfd, held\.bytes|fd, p\.nextText)\);\s*$/.test(l)],
      ["the store read again other than once, through one descriptor", /\breadStoreOnce\(storeFile\)/, (l) => /^\s*held = readStoreOnce\(storeFile\);\s*$/.test(l)],
      ["the bytes read again not compared with the previewed text", /\bheld\.bytes\.equals\(/, (l) => /^\s*if \(!held\.bytes\.equals\(Buffer\.from\(storeText, "utf8"\)\) \|\| isLink\(storeFile\)\) \{\s*$/.test(l)],
      ["the store read again without a regular-file check on the same descriptor", /\bfs\.fstatSync\(/, (l) => /^\s*const st = fs\.fstatSync\(fd\);\s*$/.test(l) || l === CREATE_NEW[5]],
      ["fs.unlinkSync( of anything but the temp file this run created", /\bfs\.unlinkSync\(/, (l) => /^\s*if \(tmpCreated\) fs\.unlinkSync\(tmp\);\s*$/.test(l)],
      ["a temp file name without random bytes and the process id", /init-tmp/, (l) => /randomBytes\(8\)/.test(l) && /process\.pid/.test(l)],
    ];
    for (const [name, find, okLine] of EXCLUSIVE) {
      let seen = 0;
      lines.forEach((line, i) => {
        if (isComment(line) || !find.test(line)) return;
        seen++;
        if (!okLine(line)) fail(`${INIT}:${i + 1} [${name}]: ${line.trim().slice(0, 110)}`);
      });
      if (!seen) fail(`${INIT}: no line for the rule "${name}" (the write path changed: read it and update this rule)`);
    }
    for (const [what, re] of [
      ["tmpCreated is never set after the exclusive open", /^\s*tmpCreated = true;\s*$/],
      ["the store read again is not checked to be a regular file", /^\s*if \(!st\.isFile\(\)\) throw new Error\("not a regular file"\);\s*$/],
    ]) {
      if (!lines.some((l) => !isComment(l) && re.test(l))) fail(`${INIT}: ${what}`);
    }
    lines.forEach((line, i) => !isComment(line) && /\bcopyFileSync\b/.test(line) && fail(`${INIT}:${i + 1} [copyFileSync opens its source by name again]: ${line.trim().slice(0, 110)}`));
    ok(`${INIT}: files are created only by createNew() (O_CREAT|O_EXCL, and never written through a link that holds the name), the store read again once through one descriptor, the backup (0600) written from those checked bytes, the temp file with a random name, and only this run's temp file removed`);
    // Outside text (paths, file names, options as typed, error messages) reaches the terminal only
    // through safeDisplay(), which escapes control and bidi characters (CWE-150): on a line that prints,
    // none of these values and no path.* call is interpolated raw.
    if (!lines.some((l) => /^export function safeDisplay\(text\) \{$/.test(l))) fail(`${INIT}: safeDisplay() is missing`);
    const PRINTS = /\b(out|err)\(|\blines\.push\(|\bleft\s*\+?=/;
    const RAW_TEXT = /\$\{\s*(storeFile|backup|tmp|f|e|e\.message|configDir|file|dir|argv\[[^\]]*\])\s*\}|\$\{\s*path\.\w+\(/;
    lines.forEach((line, i) => !isComment(line) && PRINTS.test(line) && RAW_TEXT.test(line) && fail(`${INIT}:${i + 1} [outside text printed without safeDisplay()]: ${line.trim().slice(0, 110)}`));
    ok(`${INIT}: printed paths, names and error messages go through safeDisplay()`);
    console.log(`note ${INIT}: ${writes.length} write call(s), to be read by a person (each must target the store file, its temp file or its backup):` + (writes.length ? "\n       " + writes.join("\n       ") : ""));
    const envs = new Set();
    lines.forEach((line) => !isComment(line) && [...line.matchAll(/process\.env(\.\w+|\[[^\]]*\])?/g)].forEach((m) => envs.add(m[0])));
    console.log(`note ${INIT}: environment reads: ${[...envs].join(", ") || "none"}`);
  }
  if (!fs.existsSync(path.join(repo, INIT_TEST))) fail(`${INIT_TEST} missing`);
  else for (const [name, re] of INIT_ZERO) read(INIT_TEST).forEach((line, i) => re.test(line) && console.log(`test ${INIT_TEST}:${i + 1} [${name}]: ${line.trim().slice(0, 110)}`));
}

// 6. Docs: hits and URLs listed.
for (const rel of ["README.md", "SECURITY.md", "NOTICE", "LICENSE"]) {
  const lines = read(rel);
  for (const [name, re] of ZERO) {
    if (name === "URL") continue;
    lines.forEach((line, i) => re.test(line) && console.log(`doc  ${rel}:${i + 1} [${name}]: ${line.trim().slice(0, 110)}`));
  }
  const urls = lines.flatMap((l, i) => (l.match(/https?:\/\/[^\s)>"'`]+/g) ?? []).map((u) => `${i + 1} ${u}`));
  console.log(`doc  ${rel}: ${urls.length} URL(s)` + (urls.length ? "\n       " + urls.join("\n       ") : ""));
}

// 7. Hidden characters (invisible or direction marks) in the code, the importer and the docs.
for (const rel of [MODULE, "tests/token-usage-hub.test.ts", "scripts/audit.mjs", "scripts/init.mjs", "scripts/init.test.mjs", "README.md", "SECURITY.md"]) {
  if (!fs.existsSync(path.join(repo, rel))) {
    fail(`${rel} missing`);
    continue;
  }
  const text = fs.readFileSync(path.join(repo, rel), "utf8");
  const bad = [...text]
    .map((c, i) => [c.codePointAt(0), i])
    .filter(([cp]) => (cp < 32 && cp !== 10 && cp !== 13 && cp !== 9) || (cp >= 0x200b && cp <= 0x200f) || cp === 0x2028 || cp === 0x2029 || (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069) || cp === 0xfeff);
  if (bad.length) fail(`${rel}: ${bad.length} hidden character(s), first U+${bad[0][0].toString(16)} at ${bad[0][1]}`);
  else ok(`${rel}: no hidden characters`);
}

console.log(failed ? `\nAUDIT FAILED: ${failed} problem(s)` : "\nAUDIT PASSED");
process.exit(failed ? 1 : 0);
