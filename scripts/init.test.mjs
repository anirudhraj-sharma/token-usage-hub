// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 anirudhraj-sharma
//
// Tests for scripts/init.mjs. Run from the repository root: node --test scripts/init.test.mjs
// node:test and node:assert only. Every test builds its own config folder under the system's temp
// folder, with synthetic transcripts and a synthetic store, and removes it afterwards.
// Regenerate the golden file after a deliberate change: UPDATE_FIXTURE=1 node --test scripts/init.test.mjs

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  DAY_MODELS,
  MARKER,
  PRICES,
  OUTPUT,
  TTL,
  buildPast,
  checkSize,
  cleanPast,
  commandFor,
  looksLikeStore,
  writePrice,
  dayKey,
  daysBack,
  earliestLive,
  findStores,
  main,
  mergePast,
  modelKey,
  parseArgs,
  plan,
  reuseNote,
  safeDisplay,
  scan,
  summarize,
  validatePast,
} from "./init.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, "..");
const FIXTURE = path.join(REPO, "tests", "fixtures", "init-stats-past.json");

// Local wall-clock times, so day keys and hours do not depend on the time zone the tests run in.
const NOW = new Date(2026, 11, 9, 12, 0).getTime();
const MARKER_TIME = Date.UTC(2026, 11, 9, 12, 0);
const ts = (mo, d, h, mi = 0, s = 0) => new Date(2026, mo - 1, d, h, mi, s).toISOString();

// ---------- Helpers ----------

const made = [];
after(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

function tmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tuh-init-"));
  made.push(dir);
  return dir;
}

const PROMPT = "PLANTED-PROMPT-TEXT-7f3a";
const REPLY = "PLANTED-REPLY-TEXT-91bc";
const TOOL_PATH = "/home/planted/secret/PLANTED-FILE-PATH-4d2e.txt";
const WIN_PATH = "C:\\Users\\planted\\PLANTED-WIN-PATH-5e6f.txt";
const MARKERS = [PROMPT, REPLY, "PLANTED-FILE-PATH-4d2e", "PLANTED-WIN-PATH-5e6f", "planted"];

function usage(o = {}) {
  return {
    input_tokens: o.input ?? 0,
    output_tokens: o.output ?? 0,
    cache_read_input_tokens: o.read ?? 0,
    cache_creation_input_tokens: o.write ?? 0,
    cache_creation: { ephemeral_5m_input_tokens: (o.write ?? 0) - (o.w1 ?? 0), ephemeral_1h_input_tokens: o.w1 ?? 0 },
  };
}

// One transcript line of each kind Claude Code writes.
const promptLine = (at, uuid, text = PROMPT) => ({ type: "user", uuid, timestamp: at, isSidechain: false, message: { role: "user", content: text } });
const toolResultLine = (at, uuid) => ({ type: "user", uuid, timestamp: at, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: TOOL_PATH }] } });
function replyLine(at, id, model, u, extra = {}) {
  const block = extra.block ?? { type: "text", text: REPLY };
  return {
    type: "assistant",
    uuid: extra.uuid ?? `${id}-${at}-${block.type}`,
    timestamp: at,
    isSidechain: extra.sidechain === true,
    requestId: `req-${id}`,
    message: { id, role: "assistant", model, content: [block], usage: usage(u) },
  };
}
const toolUseBlock = { type: "tool_use", id: "t1", name: "Read", input: { file_path: TOOL_PATH, other: WIN_PATH } };

function writeLines(file, lines) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n") + "\n");
}
const mainFileAt = (cfg, project, session) => path.join(cfg, "projects", project, `${session}.jsonl`);
const subFileAt = (cfg, project, session, agent) => path.join(cfg, "projects", project, session, "subagents", `agent-${agent}.jsonl`);
const mainFile = mainFileAt;
const subFile = subFileAt;

function newConfig(store = {}, name = "token-usage-hub_local-abc123.json") {
  const cfg = tmp();
  fs.mkdirSync(path.join(cfg, "plugins", "store"), { recursive: true });
  fs.mkdirSync(path.join(cfg, "projects"), { recursive: true });
  const file = path.join(cfg, "plugins", "store", name);
  fs.writeFileSync(file, JSON.stringify(store, null, 2) + "\n");
  return { cfg, file };
}

async function run(argv, { env = {}, now = NOW, tmpSuffix } = {}) {
  const out = [];
  const err = [];
  const code = await main(argv, { env, now, tmpSuffix, out: (l) => out.push(l), err: (l) => err.push(l), homedir: path.join(os.tmpdir(), "tuh-no-home") });
  return { code, out: out.join("\n"), err: err.join("\n"), outLines: out, errLines: err };
}

const snapshot = (file) => ({ text: fs.readFileSync(file, "utf8"), mtime: fs.statSync(file).mtimeMs });
const strings = (v, into = []) => {
  if (typeof v === "string") into.push(v);
  else if (v && typeof v === "object") for (const k of Object.keys(v)) (into.push(k), strings(v[k], into));
  return into;
};

// A small history: two sessions on two days, one reply streamed as three lines.
function simpleHistory(cfg) {
  writeLines(mainFile(cfg, "proj-a", "sess-1"), [
    promptLine(ts(11, 3, 10, 0, 0), "u1"),
    replyLine(ts(11, 3, 10, 0, 5), "msg-1", "claude-opus-4-8", { input: 100, output: 5, read: 20000, write: 3000, w1: 1000 }, { block: { type: "thinking", thinking: REPLY } }),
    replyLine(ts(11, 3, 10, 0, 6), "msg-1", "claude-opus-4-8", { input: 100, output: 40, read: 20000, write: 3000, w1: 1000 }, { block: toolUseBlock }),
    replyLine(ts(11, 3, 10, 0, 7), "msg-1", "claude-opus-4-8", { input: 100, output: 400, read: 20000, write: 3000, w1: 1000 }),
    toolResultLine(ts(11, 3, 10, 0, 9), "u2"),
    replyLine(ts(11, 3, 10, 1, 0), "msg-2", "claude-sonnet-4-6", { input: 10, output: 200, read: 30000, write: 0 }),
  ]);
  writeLines(mainFile(cfg, "proj-b", "sess-2"), [promptLine(ts(11, 4, 21, 15), "u3"), replyLine(ts(11, 4, 21, 15, 20), "msg-3", "claude-haiku-4-5", { input: 50, output: 60, read: 1000, write: 0 })]);
}

// ---------- Mirrors of the module ----------

test("the price table, output multiplier and helpers match hooks/token-usage-hub.mjs", () => {
  const src = fs.readFileSync(path.join(REPO, "hooks", "token-usage-hub.mjs"), "utf8");
  const block = src.match(/const PRICES = (\{[\s\S]*?\n\});/)[1];
  const json = block.replace(/\b(input|read|over|at)\s*:/g, '"$1":').replace(/(\d)_(\d)/g, "$1$2").replace(/,(\s*\})/g, "$1");
  assert.deepEqual(PRICES, JSON.parse(json));
  assert.equal(OUTPUT, Number(src.match(/const OUTPUT = (\d+);/)[1]));
  assert.equal(DAY_MODELS, Number(src.match(/const DAY_MODELS = (\d+);/)[1]));
  const body = (text, name) => {
    const m = text.match(new RegExp(`(?:export )?function ${name}\\(([\\s\\S]*?)\\n\\}\\n`));
    return m ? m[0].replace(/^export /, "").replace(/\s+/g, " ") : null;
  };
  const mine = fs.readFileSync(path.join(HERE, "init.mjs"), "utf8");
  for (const name of ["modelId", "modelKey", "dayKey", "daysBack", "priceOf", "writePrice"]) {
    assert.ok(body(src, name), `${name} found in the module`);
    assert.equal(body(mine, name), body(src, name), `${name} is the module's`);
  }
  // The constants, as text.
  const constant = (text, name) => text.match(new RegExp(`^(?:export )?const ${name} = (.*);$`, "m"))?.[1];
  for (const name of ["STATS_PREFIX", "STATS_VERSION", "STATS_WEEKS", "STATS_KEEP_DAYS", "PAST_IDS", "DAY_RE", "MODEL_RE", "NOT_KEYS", "NUMBER_CAP"]) {
    assert.ok(constant(src, name) !== undefined, `${name} found in the module`);
    assert.equal(constant(mine, name), constant(src, name), `${name} is the module's`);
  }
  assert.ok(src.includes('const TTL = { "5m": 5 * MINUTE, "1h": HOUR };') && src.includes("const MINUTE = 60_000;") && src.includes("const HOUR = 60 * MINUTE;"));
  assert.deepEqual(TTL, { "5m": 300000, "1h": 3600000 });
  // The module's cleaners (daysOf, pastOf) and the importer's copies (cleanDays, cleanPast): the same
  // code once the names that differ (count/num, hasOwnProperty/own, the parameter s) are made alike.
  const normal = (text, name, as) =>
    body(text, name)
      .replace(new RegExp(`\\b${name}\\b`, "g"), as)
      .replace(/\bblankRow\(\)/g, "[0, 0, 0, 0, 0, 0]")
      .replace(/\bcount\(/g, "num(")
      .replace(/Object\.prototype\.hasOwnProperty\.call\(/g, "own(")
      .replace(/\bdaysOf\b/g, "cleanDays")
      .replace(/\bs\b/g, "raw")
      .replace(/\s+/g, "");
  const code = (text) => text.split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
  assert.equal(normal(code(mine), "cleanDays", "X"), normal(code(src), "daysOf", "X"), "cleanDays is the module's daysOf");
  assert.equal(normal(code(mine), "cleanPast", "X"), normal(code(src), "pastOf", "X"), "cleanPast is the module's pastOf");
});

test("modelKey: dated, provider-prefixed and odd ids", () => {
  assert.equal(modelKey("us.anthropic.claude-sonnet-5-5-20260101-v1:0"), "claude-sonnet-5-5");
  assert.equal(modelKey("claude-opus-4-8[1m]"), "claude-opus-4-8");
  assert.equal(modelKey("Weird Model!"), "other");
  assert.equal(modelKey("constructor"), "other");
  assert.equal(modelKey(""), "other");
});

// ---------- Counting ----------

test("a reply streamed over several lines counts once, with the largest counts", async () => {
  const { cfg } = newConfig();
  simpleHistory(cfg);
  const s = await scan(cfg);
  const built = buildPast(s, { now: NOW });
  const day = built.days["2026-11-03"];
  assert.equal(day.u["claude-opus-4-8"][0], 1, "one request");
  assert.equal(day.u["claude-opus-4-8"][1], 100);
  assert.equal(day.u["claude-opus-4-8"][2], 400, "the largest output seen");
  assert.equal(day.u["claude-opus-4-8"][3], 20000);
  assert.equal(day.u["claude-opus-4-8"][4], 3000);
  // 1 prompt + 2 main-thread replies; the tool result line is not a prompt.
  assert.equal(day.m, 3);
  assert.equal(day.h[10], 3);
  // Cost, as the module computes it: 5-minute writes 1.25x, 1-hour writes 2x, output 5x, all of input's price.
  const usd = (100 * 5 + 20000 * 0.5 + 2000 * 1.25 * 5 + 1000 * 2 * 5 + 400 * 5 * 5) / 1e6;
  assert.ok(Math.abs(day.u["claude-opus-4-8"][5] - usd) < 1e-12);
  assert.deepEqual(built.starts, { "2026-11-03": 1, "2026-11-04": 1 });
});

test("a copied line in a fork counts once across files", async () => {
  const { cfg } = newConfig();
  simpleHistory(cfg);
  writeLines(mainFile(cfg, "proj-a", "sess-fork"), [
    promptLine(ts(11, 3, 10, 0, 0), "u1"),
    replyLine(ts(11, 3, 10, 0, 7), "msg-1", "claude-opus-4-8", { input: 100, output: 400, read: 20000, write: 3000, w1: 1000 }),
  ]);
  const built = buildPast(await scan(cfg), { now: NOW });
  assert.equal(built.days["2026-11-03"].u["claude-opus-4-8"][0], 1);
  assert.equal(built.days["2026-11-03"].m, 3);
});

test("a subagent's requests add tokens and cost but not messages", async () => {
  const { cfg } = newConfig();
  writeLines(mainFile(cfg, "p", "s"), [promptLine(ts(11, 3, 9), "u1"), replyLine(ts(11, 3, 9, 0, 5), "m1", "claude-sonnet-4-6", { input: 1, output: 1 })]);
  writeLines(subFile(cfg, "p", "s", "a1"), [
    replyLine(ts(11, 3, 9, 0, 30), "sub-1", "claude-haiku-4-5", { input: 1000, output: 500, read: 2000 }, { sidechain: true }),
    promptLine(ts(11, 3, 9, 0, 31), "su1"),
  ]);
  const s = await scan(cfg);
  assert.equal(s.stat.subagentFiles, 1);
  const day = buildPast(s, { now: NOW }).days["2026-11-03"];
  assert.equal(day.m, 2, "the prompt and the one main-thread reply");
  assert.equal(day.u["claude-haiku-4-5"][0], 1);
  assert.equal(day.u["claude-haiku-4-5"][1], 1000);
});

test("a subagent's cache writes are priced at 5 minutes, a main reply's by the transcript's split", async () => {
  const { cfg } = newConfig();
  writeLines(mainFile(cfg, "p", "s"), [promptLine(ts(11, 3, 9), "u1"), replyLine(ts(11, 3, 9, 0, 5), "m1", "claude-opus-4-8", { write: 1000, w1: 1000 })]);
  writeLines(subFile(cfg, "p", "s", "a1"), [replyLine(ts(11, 3, 9, 0, 30), "sub-1", "claude-opus-4-7", { write: 1000, w1: 1000 }, { sidechain: true })]);
  const day = buildPast(await scan(cfg), { now: NOW }).days["2026-11-03"];
  assert.ok(Math.abs(day.u["claude-opus-4-8"][5] - (1000 * 2 * 5) / 1e6) < 1e-12, "1-hour writes at 2x");
  assert.ok(Math.abs(day.u["claude-opus-4-7"][5] - (1000 * 1.25 * 5) / 1e6) < 1e-12, "a subagent's at 1.25x, as the module prices them");
  assert.equal(day.u["claude-opus-4-7"][4], 1000, "the tokens are all counted");
  assert.equal(writePrice({ input: 5 }, TTL["1h"]), 10);
  assert.equal(writePrice({ input: 5 }, TTL["5m"]), 6.25);
});

test("only main transcripts and subagents/**/agent-*.jsonl are read; journals and tool results are not", async () => {
  const { cfg } = newConfig();
  writeLines(mainFile(cfg, "p", "s"), [promptLine(ts(11, 3, 9), "u1"), replyLine(ts(11, 3, 9, 0, 5), "m1", "claude-sonnet-4-6", { input: 1 })]);
  writeLines(subFile(cfg, "p", "s", "a1"), [replyLine(ts(11, 3, 9, 0, 30), "sub-1", "claude-haiku-4-5", { input: 10 }, { sidechain: true })]);
  writeLines(path.join(cfg, "projects", "p", "s", "subagents", "workflows", "wf_1", "agent-w1.jsonl"), [replyLine(ts(11, 3, 9, 0, 31), "sub-2", "claude-haiku-4-5", { input: 100 }, { sidechain: true })]);
  writeLines(path.join(cfg, "projects", "p", "s", "subagents", "workflows", "wf_1", "journal.jsonl"), [replyLine(ts(11, 3, 9, 0, 32), "j-1", "claude-haiku-4-5", { input: 1000 }, { sidechain: true })]);
  writeLines(path.join(cfg, "projects", "p", "s", "tool-results", "x.jsonl"), [replyLine(ts(11, 3, 9, 0, 33), "t-1", "claude-haiku-4-5", { input: 10000 }, { sidechain: true })]);
  writeLines(path.join(cfg, "projects", "p", "s", "subagents", "notes.jsonl"), [replyLine(ts(11, 3, 9, 0, 34), "n-1", "claude-haiku-4-5", { input: 100000 }, { sidechain: true })]);
  const s = await scan(cfg);
  assert.equal(s.stat.files, 3);
  assert.equal(s.stat.subagentFiles, 2);
  assert.equal(buildPast(s, { now: NOW }).days["2026-11-03"].u["claude-haiku-4-5"][1], 110);
});

test("synthetic replies, damaged lines, links to nothing and unpriced models are handled", async () => {
  const { cfg } = newConfig();
  writeLines(mainFile(cfg, "p", "s"), [
    "{ this is not json \"type\":\"assistant\"",
    promptLine(ts(11, 3, 9), "u1"),
    replyLine(ts(11, 3, 9, 0, 1), "syn", "<synthetic>", { input: 9, output: 9 }),
    replyLine(ts(11, 3, 9, 0, 5), "fut", "claude-future-9", { input: 10, output: 20 }),
    replyLine(ts(11, 3, 9, 0, 6), "odd", "Weird Model!", { input: 1, output: 2 }),
  ]);
  const day = buildPast(await scan(cfg), { now: NOW }).days["2026-11-03"];
  assert.deepEqual(Object.keys(day.u), ["claude-future-9", "other"]);
  assert.equal(day.u["claude-future-9"][5], 0, "no price, no cost");
  assert.equal(day.v, 0);
});

test("at most 12 named models a day, then other: as the module keeps them", async () => {
  const { cfg } = newConfig();
  const lines = [promptLine(ts(11, 6, 9), "u1")];
  for (let i = 1; i <= 15; i++) lines.push(replyLine(ts(11, 6, 9, i), `m${i}`, `claude-test-${i}`, { input: i, output: i }));
  lines.push(replyLine(ts(11, 6, 10), "big", "claude-opus-4-8", { input: 1000, output: 1000 }));
  writeLines(mainFile(cfg, "p", "s"), lines);
  const day = buildPast(await scan(cfg), { now: NOW }).days["2026-11-06"];
  const ids = Object.keys(day.u);
  assert.equal(ids.length, DAY_MODELS + 1);
  assert.equal(ids[ids.length - 1], "other", "other is the last key, so the module's daysOf keeps it");
  assert.ok(ids.includes("claude-opus-4-8"));
  assert.equal(Object.values(day.u).reduce((n, r) => n + r[0], 0), 16, "no request is lost");
});

test("the favorite model: most requests; a tie goes to the higher cost, as the card does", () => {
  const row = (r, usd) => [r, 0, 0, 0, 0, usd];
  const h = new Array(24).fill(0);
  const days = { "2026-11-03": { m: 0, h, u: { "claude-aaa": row(2, 1), "claude-zzz": row(2, 5), "claude-mmm": row(1, 100) }, v: 0 } };
  assert.equal(summarize(days, {}, NOW).favorite, "claude-zzz");
  days["2026-11-03"].u["claude-aaa"] = row(2, 5);
  assert.equal(summarize(days, {}, NOW).favorite, "claude-aaa", "equal in both: the name");
});

test("history older than the 27 weeks the mod keeps is dropped", async () => {
  const { cfg } = newConfig();
  writeLines(mainFile(cfg, "p", "old"), [promptLine(ts(4, 1, 9), "u1"), replyLine(ts(4, 1, 9, 0, 5), "m1", "claude-opus-4-8", { input: 5 })]);
  const built = buildPast(await scan(cfg), { now: NOW });
  assert.deepEqual(built.days, {});
  assert.deepEqual(built.starts, {});
});

// ---------- Anti-double-counting ----------

test("a session already in the store as stats:<id> is skipped; a copy of its lines in a session that is not skipped is history", async () => {
  const { cfg, file } = newConfig({ "stats:sess-1": { v: 1, at: NOW, start: "2026-12-09", days: { "2026-12-09": { m: 1, h: new Array(24).fill(0).map((_, i) => (i === 11 ? 1 : 0)), u: {}, v: 0 } } } });
  simpleHistory(cfg);
  writeLines(mainFile(cfg, "proj-a", "sess-fork"), [replyLine(ts(11, 3, 10, 0, 7), "msg-1", "claude-opus-4-8", { input: 100, output: 400, read: 20000, write: 3000, w1: 1000 })]);
  const r = await run(["--claude-dir", cfg]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /1 counted live/);
  // Dry run: read the plan through the pieces to look at the days.
  const store = JSON.parse(fs.readFileSync(file, "utf8"));
  const p = await plan({ configDir: cfg, storeText: fs.readFileSync(file, "utf8"), store, now: NOW });
  // sess-1's own prompt, its other reply and its start are left out; msg-1, which sess-fork also holds, is history of sess-fork.
  const day = p.past.days["2026-11-03"];
  assert.equal(day.m, 1, "only the copied reply");
  assert.deepEqual(Object.keys(day.u), ["claude-opus-4-8"]);
  assert.equal(day.u["claude-opus-4-8"][0], 1);
  assert.equal(p.past.days["2026-11-04"].m, 2, "sess-2 is counted");
  assert.deepEqual(p.past.starts, { "2026-11-03": 1, "2026-11-04": 1 }, "sess-fork starts there; sess-1 does not count");
});

test("a copy of a skipped session's lines is skipped when every copy sits in a skipped session, in any file order", async () => {
  const live = (id) => ({ [`stats:${id}`]: { v: 1, at: NOW, start: "2026-12-09", days: { "2026-12-09": { m: 1, h: new Array(24).fill(0).map((_, i) => (i === 11 ? 1 : 0)), u: {}, v: 0 } } } });
  for (const names of [["aa-live", "zz-live", "mm-free"], ["zz-live", "aa-live", "aa-free"]]) {
    const { cfg, file } = newConfig({ ...live(names[0]), ...live(names[1]) });
    const lines = [promptLine(ts(11, 10, 9), "cu1"), replyLine(ts(11, 10, 9, 0, 5), "copied", "claude-opus-4-8", { input: 7 })];
    writeLines(mainFile(cfg, "p", names[0]), lines);
    writeLines(mainFile(cfg, "p", names[1]), lines);
    const store = JSON.parse(fs.readFileSync(file, "utf8"));
    let p = await plan({ configDir: cfg, storeText: fs.readFileSync(file, "utf8"), store, now: NOW });
    assert.deepEqual(p.past.days, {}, "both copies are in skipped sessions");
    writeLines(mainFile(cfg, "p", names[2]), lines);
    p = await plan({ configDir: cfg, storeText: fs.readFileSync(file, "utf8"), store, now: NOW });
    assert.equal(p.past.days["2026-11-10"].m, 2, "a third copy in a session that is not skipped brings it back, once");
    assert.deepEqual(p.past.starts, { "2026-11-10": 1 });
  }
});

test("a session already folded into stats-past.ids is skipped", async () => {
  const { cfg, file } = newConfig({ "stats-past": { v: 1, ids: [["stats:sess-2", NOW - 1000]], starts: {}, days: {} } });
  simpleHistory(cfg);
  const store = JSON.parse(fs.readFileSync(file, "utf8"));
  const p = await plan({ configDir: cfg, storeText: fs.readFileSync(file, "utf8"), store, now: NOW });
  assert.equal(p.past.days["2026-11-04"], undefined);
  assert.ok(p.past.days["2026-11-03"]);
  assert.equal(p.skippedBy.folded, 1);
  assert.deepEqual(p.past.ids.map((x) => x[0]), ["stats:sess-2", MARKER], "its ids kept, the marker last");
});

test("messages at or after the earliest live time are skipped", async () => {
  const hours = new Array(24).fill(0);
  hours[12] = 2;
  const live = { v: 1, at: NOW, start: "2026-12-01", days: { "2026-12-01": { m: 2, h: hours, u: {}, v: 0 } } };
  const store = { "stats:live-1": live };
  assert.equal(earliestLive(store, true), new Date(2026, 11, 1, 12).getTime(), "the first hour with a message");
  const { cfg } = newConfig(store);
  writeLines(mainFile(cfg, "p", "old-session"), [
    promptLine(ts(12, 1, 11, 40), "u1"),
    replyLine(ts(12, 1, 11, 59, 59), "before", "claude-sonnet-4-6", { input: 1, output: 1 }),
    promptLine(ts(12, 1, 12, 0, 0), "u2"),
    replyLine(ts(12, 1, 12, 0, 0), "at", "claude-sonnet-4-6", { input: 7, output: 7 }),
    replyLine(ts(12, 1, 15, 0, 0), "after", "claude-sonnet-4-6", { input: 7, output: 7 }),
    replyLine(ts(12, 2, 9, 0, 0), "next-day", "claude-sonnet-4-6", { input: 7, output: 7 }),
  ]);
  const built = buildPast(await scan(cfg), { now: NOW, floor: earliestLive(store, true) });
  assert.equal(built.counted.responses, 1);
  assert.equal(built.days["2026-12-01"].u["claude-sonnet-4-6"][0], 1);
  assert.equal(built.days["2026-12-01"].u["claude-sonnet-4-6"][1], 1);
  assert.equal(built.left.atOrAfterLive, 3);
});

test("the live time comes from a day key alone, and from stats-past only before an import", () => {
  assert.equal(earliestLive({ "stats:a": { v: 1, at: 1, start: "2026-12-03", days: {} } }, true), new Date(2026, 11, 3, 0).getTime());
  assert.equal(earliestLive({}, true), Infinity);
  const h = new Array(24).fill(0);
  h[8] = 1;
  const past = { "stats-past": { v: 1, ids: [], starts: {}, days: { "2026-11-20": { m: 1, h, u: {}, v: 0 } } } };
  assert.equal(earliestLive(past, true), new Date(2026, 10, 20, 8).getTime());
  assert.equal(earliestLive(past, false), Infinity, "after an import those days are history, not live counts");
  // A later entry never pulls the time back to the start of its day.
  const hh = (i) => new Array(24).fill(0).map((_, x) => (x === i ? 1 : 0));
  const two = {
    "stats:a": { v: 1, at: 1, start: "2026-12-09", days: { "2026-12-09": { m: 1, h: hh(12), u: {}, v: 0 } } },
    "stats:b": { v: 1, at: 1, start: "2026-12-09", days: { "2026-12-09": { m: 1, h: hh(14), u: {}, v: 0 } } },
  };
  assert.equal(earliestLive(two, true), new Date(2026, 11, 9, 12).getTime());
  const usageOnly = { "stats:a": { v: 1, at: 1, start: "2026-12-05", days: { "2026-12-05": { m: 0, h: new Array(24).fill(0), u: { x: [1, 0, 0, 0, 0, 0] }, v: 0 } } } };
  assert.equal(earliestLive(usageOnly, true), new Date(2026, 11, 5, 0).getTime());
});

test("after the marker has aged out of stats-past.ids, the days of stats-past still keep a second import out", async () => {
  const h = new Array(24).fill(0);
  h[10] = 3;
  // An earlier import's days, folded sessions after it, and no marker any more (the module keeps the last 400 ids).
  const past = { v: 1, ids: [["stats:later-1", NOW - 1000]], starts: { "2026-11-03": 1 }, days: { "2026-11-03": { m: 3, h, u: {}, v: 0 } } };
  const { cfg, file } = newConfig({ "stats-past": past });
  simpleHistory(cfg);
  const store = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(earliestLive(store, true), new Date(2026, 10, 3, 10).getTime());
  const p = await plan({ configDir: cfg, storeText: fs.readFileSync(file, "utf8"), store, now: NOW });
  assert.equal(p.marker, false);
  assert.deepEqual(p.built.days, {}, "everything in simpleHistory is at or after that floor");
  assert.equal(p.built.left.atOrAfterLive > 0, true);
});

// ---------- Dry run and apply ----------

test("a dry run writes nothing: store bytes and mtime unchanged, no backup, no temp file", async () => {
  const { cfg, file } = newConfig({ prefs: { a: 1 } });
  simpleHistory(cfg);
  const before = snapshot(file);
  const names = fs.readdirSync(path.dirname(file));
  for (const argv of [["--claude-dir", cfg], ["--claude-dir", cfg, "--dry-run"]]) {
    const r = await run(argv);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /Dry run: nothing written/);
    assert.match(r.out, /Total tokens/);
    assert.match(r.out, /Favorite model/);
    assert.ok(r.out.includes(file), "names the store it would update");
  }
  const after = snapshot(file);
  assert.equal(after.text, before.text);
  assert.equal(after.mtime, before.mtime);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), names);
});

test("--apply without --confirm-closed refuses and says why", async () => {
  const { cfg, file } = newConfig();
  simpleHistory(cfg);
  const before = snapshot(file);
  const r = await run(["--claude-dir", cfg, "--apply"]);
  assert.equal(r.code, 1);
  assert.match(r.err, /--confirm-closed/);
  assert.match(r.err, /rewrites/);
  assert.equal(snapshot(file).text, before.text);
  assert.equal(fs.readdirSync(path.dirname(file)).length, 1);
});

test("--apply --confirm-closed writes a .bak and the result, atomically", async () => {
  const original = { prefs: { keep: "me" }, "turns:abc": { n: 1 }, "stats:live-1": { v: 1, at: NOW, start: "2026-12-09", days: { "2026-12-09": { m: 1, h: new Array(24).fill(0), u: { "claude-opus-4-8": [1, 1, 1, 1, 1, 0.5] }, v: 0 } } } };
  const { cfg, file } = newConfig(original);
  simpleHistory(cfg);
  const before = snapshot(file);
  const r = await run(["--claude-dir", cfg, "--apply", "--confirm-closed"]);
  assert.equal(r.code, 0, r.err);
  const names = fs.readdirSync(path.dirname(file));
  const baks = names.filter((n) => n.endsWith(".bak"));
  assert.equal(baks.length, 1);
  assert.equal(fs.readFileSync(path.join(path.dirname(file), baks[0]), "utf8"), before.text, "the backup is the original, byte for byte");
  assert.ok(r.out.includes(path.join(path.dirname(file), baks[0])), "prints the backup path");
  assert.equal(names.length, 2, "no temp file left behind");
  const written = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual({ ...written, "stats-past": undefined }, { ...original, "stats-past": undefined }, "every other key untouched");
  assert.equal(written["stats-past"].v, 1);
  assert.deepEqual(written["stats-past"].ids.map((x) => x[0]), [MARKER]);
  assert.equal(written["stats-past"].ids[0][1], NOW);
  assert.ok(written["stats-past"].days["2026-11-03"]);
  assert.ok(fs.readFileSync(file, "utf8").startsWith('{\n  "'), "indented as the mod writes it");
  assert.ok(fs.readFileSync(file, "utf8").endsWith("}\n"));
  assert.doesNotThrow(() => validatePast(written["stats-past"]));
});

test("a second --apply refuses (marker); --force allows it", async () => {
  const { cfg, file } = newConfig();
  simpleHistory(cfg);
  const first = await run(["--claude-dir", cfg, "--apply", "--confirm-closed"]);
  assert.equal(first.code, 0, first.err);
  const afterFirst = snapshot(file);
  const second = await run(["--claude-dir", cfg, "--apply", "--confirm-closed"]);
  assert.equal(second.code, 1);
  assert.match(second.out, /already records an import/);
  assert.equal(snapshot(file).text, afterFirst.text);
  const dry = await run(["--claude-dir", cfg]);
  assert.equal(dry.code, 0);
  assert.match(dry.out, /already records an import/);
  const forced = await run(["--claude-dir", cfg, "--apply", "--confirm-closed", "--force"], { now: NOW + 5 });
  assert.equal(forced.code, 0, forced.err);
  assert.match(forced.out, /counted again/);
  const written = JSON.parse(fs.readFileSync(file, "utf8"))["stats-past"];
  assert.equal(written.ids.filter((x) => x[0] === MARKER).length, 1, "one marker");
  assert.equal(written.days["2026-11-04"].m, 4, "counted twice, as --force warns");
  assert.equal(fs.readdirSync(path.dirname(file)).filter((n) => n.endsWith(".bak")).length, 2, "each apply keeps its own backup");
});

test("an import merges with the stats-past the mod already holds", async () => {
  const h = new Array(24).fill(0);
  h[9] = 1;
  // The mod folded a live session on 2026-12-08, so live counting began that day (09:00): history stops there.
  const existing = { v: 1, ids: [["stats:folded-1", NOW - 5000]], starts: { "2026-12-08": 1 }, days: { "2026-12-08": { m: 1, h, u: { "claude-haiku-4-5": [1, 1, 1, 1, 1, 1] }, v: 0.5 } } };
  const { cfg, file } = newConfig({ "stats-past": existing });
  simpleHistory(cfg);
  writeLines(mainFile(cfg, "proj-a", "late"), [promptLine(ts(12, 8, 8, 30), "ul"), replyLine(ts(12, 8, 8, 31), "ml", "claude-haiku-4-5", { input: 1 }), replyLine(ts(12, 8, 9, 30), "ml2", "claude-haiku-4-5", { input: 1 })]);
  const r = await run(["--claude-dir", cfg, "--apply", "--confirm-closed"]);
  assert.equal(r.code, 0, r.err);
  const past = JSON.parse(fs.readFileSync(file, "utf8"))["stats-past"];
  assert.deepEqual(past.ids.map((x) => x[0]), ["stats:folded-1", MARKER]);
  assert.equal(past.starts["2026-12-08"], 2, "the folded session's start and the imported session's");
  assert.equal(past.days["2026-12-08"].m, 3, "1 folded + the imported prompt and the reply before 09:00");
  assert.equal(past.days["2026-12-08"].u["claude-haiku-4-5"][0], 2);
  assert.ok(past.days["2026-11-03"] && past.days["2026-11-04"]);
});

test("mergePast adds days and starts, keeps ids, and caps models", () => {
  const row = (n) => [n, n, n, n, n, n];
  const h = new Array(24).fill(0);
  h[1] = 1;
  const existing = { v: 1, ids: [["stats:x", 1], [MARKER, 2]], starts: { "2026-11-04": 2 }, days: { "2026-11-04": { m: 1, h, u: { "claude-a": row(1), "claude-b": row(2), "claude-c": row(3), "claude-d": row(4), "claude-e": row(5), "claude-f": row(6) }, v: 1 } } };
  const dayU = {};
  for (const id of ["claude-a", "claude-g", "claude-h", "claude-i", "claude-j", "claude-k", "claude-l", "claude-m"]) dayU[id] = row(1);
  const built = { days: { "2026-11-04": { m: 2, h: h.slice(), u: dayU, v: 2 } }, starts: { "2026-11-04": 1 } };
  const merged = mergePast(existing, built, NOW);
  assert.deepEqual(merged.ids, [["stats:x", 1], [MARKER, NOW]], "one marker, last");
  assert.equal(merged.starts["2026-11-04"], 3);
  const d = merged.days["2026-11-04"];
  assert.equal(d.m, 3);
  assert.equal(d.h[1], 2);
  assert.equal(d.v, 3);
  assert.equal(Object.keys(d.u).length, DAY_MODELS + 1, "12 named models and other");
  assert.equal(Object.keys(d.u).pop(), "other");
  assert.deepEqual(d.u["claude-a"], row(2));
  assert.equal(Object.values(d.u).reduce((n, r) => n + r[0], 0), 21 + 8, "no request is lost to the cap");
  validatePast(merged);
});

test("mergePast leaves a day the module wrote (12 named models and other) as it is", () => {
  const row = (n) => [n, n, n, n, n, n];
  const u = {};
  for (let i = 1; i <= DAY_MODELS; i++) u[`claude-m${String(i).padStart(2, "0")}`] = row(i);
  u.other = row(99);
  const existing = { v: 1, ids: [], starts: {}, days: { "2026-11-04": { m: 1, h: new Array(24).fill(0), u, v: 0 } } };
  const merged = mergePast(existing, { days: {}, starts: {} }, NOW);
  assert.deepEqual(merged.days["2026-11-04"].u, u);
  validatePast(merged);
});

test("nothing from a transcript but numbers, day keys and model ids reaches the store", async () => {
  const { cfg, file } = newConfig();
  simpleHistory(cfg);
  writeLines(mainFile(cfg, "p", "leaky"), [
    promptLine(ts(11, 5, 9), "u1", `${PROMPT} ${TOOL_PATH}`),
    replyLine(ts(11, 5, 9, 0, 2), "k1", "claude-opus-4-8", { input: 3, output: 3 }, { block: toolUseBlock }),
    toolResultLine(ts(11, 5, 9, 0, 3), "u2"),
    replyLine(ts(11, 5, 9, 0, 4), "k2", "claude-opus-4-8", { input: 3, output: 3 }, { block: { type: "text", text: `${REPLY} ${WIN_PATH}` } }),
  ]);
  writeLines(subFile(cfg, "p", "leaky", "x"), [replyLine(ts(11, 5, 9, 0, 5), "k3", "claude-haiku-4-5", { input: 1 }, { sidechain: true, block: { type: "text", text: PROMPT } })]);
  const r = await run(["--claude-dir", cfg, "--apply", "--confirm-closed"]);
  assert.equal(r.code, 0, r.err);
  const text = fs.readFileSync(file, "utf8");
  for (const m of MARKERS) assert.ok(!text.includes(m), `${m} must not be in the store`);
  assert.ok(!r.out.includes(PROMPT) && !r.out.includes("PLANTED-FILE-PATH"), "nor in the output");
  const past = JSON.parse(text)["stats-past"];
  const allowed = /^(v|ids|starts|days|m|h|u|\d+|\d{4}-\d\d-\d\d|stats:backfill-v1|[a-z0-9][a-z0-9._-]{0,63})$/;
  for (const s of strings(past)) assert.match(s, allowed);
});

// ---------- Validation ----------

function goodPast() {
  const h = new Array(24).fill(0);
  h[3] = 1;
  return { v: 1, ids: [[MARKER, NOW]], starts: { "2026-11-03": 1 }, days: { "2026-11-03": { m: 1, h, u: { "claude-opus-4-8": [1, 2, 3, 4, 5, 0.5] }, v: 0.1 } } };
}

test("validation accepts a good payload and rejects a string, NaN or other bad leaf", () => {
  assert.doesNotThrow(() => validatePast(goodPast()));
  const bad = (edit, label) => {
    const p = goodPast();
    edit(p);
    assert.throws(() => validatePast(p), /not valid/, label);
  };
  bad((p) => (p.days["2026-11-03"].u["claude-opus-4-8"][2] = "hello"), "string in a row");
  bad((p) => (p.days["2026-11-03"].u["claude-opus-4-8"][2] = NaN), "NaN in a row");
  bad((p) => (p.days["2026-11-03"].u["claude-opus-4-8"][2] = Infinity), "Infinity");
  bad((p) => (p.days["2026-11-03"].u["claude-opus-4-8"][2] = -1), "negative");
  bad((p) => (p.days["2026-11-03"].m = "5"), "string m");
  bad((p) => (p.days["2026-11-03"].h[5] = "x"), "string hour");
  bad((p) => p.days["2026-11-03"].h.pop(), "short hours");
  bad((p) => (p.days["2026-11-03"].extra = 1), "extra day key");
  bad((p) => (p.extra = 1), "extra top key");
  bad((p) => (p.v = 2), "version");
  bad((p) => (p.starts["2026-11-03"] = "1"), "string start");
  bad((p) => (p.starts["Nov 3"] = 1), "starts key");
  bad((p) => (p.days["yesterday"] = p.days["2026-11-03"]), "day key");
  bad((p) => (p.days["2026-11-03"].u["Bad Model"] = [0, 0, 0, 0, 0, 0]), "model key");
  bad((p) => (p.days["2026-11-03"].u.constructor = [0, 0, 0, 0, 0, 0]), "constructor as a model key");
  bad((p) => (p.days["2026-11-03"].u["claude-opus-4-8"].push(1)), "long row");
  bad((p) => p.ids.push(["my secret prompt", 1]), "free text as an id");
  bad((p) => p.ids.push(["stats:ok", "1"]), "string time in an id");
  bad((p) => p.ids.push(["stats:" + "x".repeat(115), 1]), "an id over 120 characters");
  assert.doesNotThrow(() => {
    const p = goodPast();
    p.ids.push(["stats:session_with/other.chars", 1]);
    validatePast(p);
  }, "an id the module keeps (any stats: string up to 120 characters)");
  bad((p) => (p.days["2026-11-03"].v = 1e16), "above the module's cap");
  bad((p) => {
    for (let i = 0; i < DAY_MODELS + 1; i++) p.days["2026-11-03"].u[`claude-m-${i}`] = [0, 0, 0, 0, 0, 0];
  }, "more than 12 models");
  const twelve = (p) => {
    for (let i = 0; i < DAY_MODELS - 1; i++) p.days["2026-11-03"].u[`claude-m-${String(i).padStart(2, "0")}`] = [0, 0, 0, 0, 0, 0];
  };
  const withOther = goodPast();
  twelve(withOther);
  withOther.days["2026-11-03"].u.other = [0, 0, 0, 0, 0, 0];
  assert.doesNotThrow(() => validatePast(withOther), "12 named models and other is what the module keeps");
  const otherFirst = goodPast();
  otherFirst.days["2026-11-03"] = { ...otherFirst.days["2026-11-03"], u: { other: [0, 0, 0, 0, 0, 0], ...otherFirst.days["2026-11-03"].u } };
  twelve(otherFirst);
  assert.throws(() => validatePast(otherFirst), /not the last/, "other must come after the named models");
});

test("what is written survives the importer's copy of the module's cleaner unchanged (the card test runs the real one)", async () => {
  const { cfg } = newConfig();
  simpleHistory(cfg);
  const built = buildPast(await scan(cfg), { now: NOW });
  const past = mergePast(undefined, built, NOW);
  assert.deepEqual(cleanPast(JSON.parse(JSON.stringify(past)), daysBack(NOW, 189)), { ids: past.ids, starts: past.starts, days: past.days });
});

test("a store over 4 MiB is refused", () => {
  assert.doesNotThrow(() => checkSize("x".repeat(1000)));
  assert.throws(() => checkSize("x".repeat(4 * 1024 * 1024)), /4 MiB/);
});

// ---------- Finding the store ----------

test("no store: a clear message, a non-zero exit, nothing created", async () => {
  const cfg = tmp();
  fs.mkdirSync(path.join(cfg, "projects"));
  const before = fs.readdirSync(cfg);
  const r = await run(["--claude-dir", cfg]);
  assert.equal(r.code, 1);
  assert.match(r.err, /Launch Claude Code once with the token-usage-hub plugin loaded/);
  assert.match(r.err, /node scripts\/init\.mjs/);
  assert.deepEqual(fs.readdirSync(cfg), before, "no plugins folder was created");
  const apply = await run(["--claude-dir", cfg, "--apply", "--confirm-closed"]);
  assert.equal(apply.code, 1);
  assert.deepEqual(fs.readdirSync(cfg), before);
  const missing = await run(["--claude-dir", path.join(cfg, "nope")]);
  assert.equal(missing.code, 1);
  assert.equal(fs.existsSync(path.join(cfg, "nope")), false);
});

test("CLAUDE_CONFIG_DIR is honored, and --claude-dir wins over it", async () => {
  const a = newConfig({}, "token-usage-hub_market-111.json");
  const b = newConfig({}, "token-usage-hub_market-222.json");
  simpleHistory(a.cfg);
  const viaEnv = await run([], { env: { CLAUDE_CONFIG_DIR: a.cfg } });
  assert.equal(viaEnv.code, 0, viaEnv.err);
  assert.ok(viaEnv.out.includes(a.file));
  const flagWins = await run(["--claude-dir", b.cfg], { env: { CLAUDE_CONFIG_DIR: a.cfg } });
  assert.ok(flagWins.out.includes(b.file));
  const empty = await run([], { env: { CLAUDE_CONFIG_DIR: "" } });
  assert.equal(empty.code, 1, "an empty value falls back to ~/.claude (here a folder that does not exist)");
});

test("several stores: they are listed and --store is required", async () => {
  const one = newConfig({}, "token-usage-hub_token-usage-hub-local-aaa.json");
  const two = path.join(path.dirname(one.file), "token-usage-hub_acme-market-bbb.json");
  fs.writeFileSync(two, "{}\n");
  fs.writeFileSync(path.join(path.dirname(one.file), "other-plugin_x.json"), "{}");
  simpleHistory(one.cfg);
  assert.equal(findStores(one.cfg).length, 2);
  const r = await run(["--claude-dir", one.cfg]);
  assert.equal(r.code, 1);
  assert.ok(r.err.includes(one.file) && r.err.includes(two));
  assert.match(r.err, /--store/);
  assert.equal(fs.readFileSync(two, "utf8"), "{}\n");
  const ok = await run(["--claude-dir", one.cfg, "--store", two]);
  assert.equal(ok.code, 0, ok.err);
  assert.ok(ok.out.includes(two));
});

test("--store must be a token-usage-hub store, not any JSON file", async () => {
  const { cfg } = newConfig();
  simpleHistory(cfg);
  const settings = path.join(cfg, "settings.json");
  fs.writeFileSync(settings, JSON.stringify({ theme: "dark" }));
  const before = fs.readFileSync(settings, "utf8");
  const r = await run(["--claude-dir", cfg, "--store", settings, "--apply", "--confirm-closed"]);
  assert.equal(r.code, 1);
  assert.match(r.err, /does not look like a token-usage-hub store/);
  assert.equal(fs.readFileSync(settings, "utf8"), before);
  assert.deepEqual(fs.readdirSync(cfg).filter((n) => n.endsWith(".bak")), []);
  assert.equal(looksLikeStore("x/token-usage-hub_a-1.json", {}), true);
  assert.equal(looksLikeStore("x/renamed.json", { "stats-past": {} }), true);
  assert.equal(looksLikeStore("x/renamed.json", { "stats:abc": {} }), true);
  assert.equal(looksLikeStore("x/settings.json", { prefs: {} }), false);
});

// Paths a shell would act on if they sat inside a pasted command: command substitution, backticks,
// a quote, a cmd.exe variable, spaces and command separators.
const SHELL_BITS = ["$(id)", "`whoami`", '"', "%COMSPEC%", ";", "&"];
const SHELL_PATHS = ["a $(id) b", "x/`whoami`/y", 'q"uote/dir', "C:\\x\\%COMSPEC%\\y", "with space/and more", "a;b&c"];
const FIXED = ["node scripts/init.mjs", "node scripts/init.mjs --apply --confirm-closed", "node scripts/init.mjs --apply --confirm-closed --force"];

// Every printed line that holds a command: the command is fixed text, with no path and none of the
// characters above; the line that says to add the flags names them and holds no path either.
function noPathInCommands(text, paths) {
  const lines = text.split("\n");
  const commands = lines.filter((l) => l.includes("node scripts/init.mjs"));
  assert.ok(commands.length > 0, "a command was suggested");
  for (const l of commands) {
    const cmd = l.slice(l.indexOf("node scripts/init.mjs"));
    assert.ok(FIXED.includes(cmd), `fixed text: ${cmd}`);
    for (const bad of [...paths, ...SHELL_BITS]) assert.ok(!cmd.includes(bad), `${bad} in ${cmd}`);
  }
  for (const l of lines.filter((x) => x.includes("Add the same"))) for (const p of paths) assert.ok(!l.includes(p), `${p} in ${l}`);
}

test("a suggested command is fixed text: no --claude-dir or --store value ever enters it", () => {
  for (const evil of SHELL_PATHS) {
    for (const o of [
      { claudeDir: evil, store: "", force: false },
      { claudeDir: "", store: evil, force: true },
      { claudeDir: evil, store: evil, force: true },
    ]) {
      assert.equal(commandFor(o, "--apply", "--confirm-closed"), o.force ? FIXED[2] : FIXED[1]);
      assert.equal(commandFor(o), FIXED[0]);
      const note = reuseNote(o);
      assert.ok(!note.includes(evil), note);
      assert.match(note, o.claudeDir && o.store ? /--claude-dir and --store flags/ : o.claudeDir ? /--claude-dir flag/ : /--store flag/);
    }
  }
  assert.equal(commandFor({ claudeDir: "", store: "", force: false }, "--apply", "--confirm-closed"), FIXED[1]);
  assert.equal(reuseNote({ claudeDir: "", store: "" }), "", "no note without path options");
});

test("shell characters in --claude-dir or --store never reach a printed command: refusal, no store, dry run", async () => {
  for (const evil of SHELL_PATHS) {
    // The refusal without --confirm-closed, before any file is touched.
    const refused = await run(["--claude-dir", evil, "--store", evil, "--apply"]);
    assert.equal(refused.code, 1);
    noPathInCommands(refused.err, [evil]);
    assert.match(refused.err, /Add the same --claude-dir and --store flags/);
    // No store in a config folder of that name.
    const noStore = await run(["--claude-dir", path.join(tmp(), evil)]);
    assert.equal(noStore.code, 1);
    noPathInCommands(noStore.err, [evil]);
    assert.match(noStore.err, /re-run: node scripts\/init\.mjs$/m);
    assert.match(noStore.err, /Add the same --claude-dir flag/);
  }
  // A real config folder whose name holds the characters this system allows in a folder name.
  const name = process.platform === "win32" ? "cfg $(id) `whoami` %COMSPEC% ;&" : 'cfg $(id) `whoami` %COMSPEC% ;& "q"';
  const cfg = path.join(tmp(), name);
  fs.mkdirSync(path.join(cfg, "plugins", "store"), { recursive: true });
  fs.mkdirSync(path.join(cfg, "projects"));
  const file = path.join(cfg, "plugins", "store", "token-usage-hub_local-abc123.json");
  fs.writeFileSync(file, "{}\n");
  simpleHistory(cfg);
  for (const argv of [["--claude-dir", cfg], ["--claude-dir", cfg, "--store", file], ["--claude-dir", cfg, "--force"]]) {
    const dry = await run(argv);
    assert.equal(dry.code, 0, dry.err);
    assert.match(dry.out, /Dry run: nothing written/);
    assert.ok(dry.out.includes(file), "the preview still names the store it would update");
    noPathInCommands(dry.out, [cfg, file, name]);
    assert.match(dry.out, /Add the same --claude-dir/);
    if (argv.includes("--force")) assert.match(dry.out, /^  node scripts\/init\.mjs --apply --confirm-closed --force$/m);
  }
  // Default paths: the fixed command and no note.
  const plain = await run([], { env: { CLAUDE_CONFIG_DIR: cfg } });
  assert.equal(plain.code, 0, plain.err);
  assert.match(plain.out, /^  node scripts\/init\.mjs --apply --confirm-closed$/m);
  assert.doesNotMatch(plain.out, /Add the same/);
});

test("a missing transcripts folder is said so", async () => {
  const { cfg } = newConfig();
  fs.rmSync(path.join(cfg, "projects"), { recursive: true });
  const r = await run(["--claude-dir", cfg]);
  assert.equal(r.code, 0);
  assert.match(r.out, /No transcripts folder at .*projects/);
});

// The temp file's random part, fixed for a test, so something can be put at its name first.
const SUFFIX = "0123456789abcdef";
const tmpName = (file) => `${file}.init-tmp-${process.pid}-${SUFFIX}`;

// Makes a file symbolic link; false where this system does not allow one (Windows without Developer Mode).
function trySymlink(target, link) {
  try {
    fs.symlinkSync(target, link, "file");
    return true;
  } catch (e) {
    if (["EPERM", "EACCES", "ENOSYS"].includes(e.code)) return false;
    throw e;
  }
}

test("when the write fails the backup is named, nothing is lost, and what held the temp name stays", async () => {
  const { cfg, file } = newConfig();
  simpleHistory(cfg);
  const before = snapshot(file);
  // A folder at the temp file's name makes the exclusive open fail after the backup was made.
  fs.mkdirSync(tmpName(file));
  const r = await run(["--claude-dir", cfg, "--apply", "--confirm-closed"], { tmpSuffix: SUFFIX });
  assert.equal(r.code, 1);
  assert.match(r.err, /could not write the store/);
  assert.match(r.err, /A backup was saved: .*.bak/);
  assert.equal(snapshot(file).text, before.text);
  assert.ok(fs.statSync(tmpName(file)).isDirectory(), "the folder is not this run's, so it stays");
  assert.doesNotMatch(r.err, /leftover/);
});

test("a file already at the temp name is neither written nor removed, and the store is unchanged", async () => {
  const { cfg, file } = newConfig();
  simpleHistory(cfg);
  const before = snapshot(file);
  fs.writeFileSync(tmpName(file), "decoy\n");
  const r = await run(["--claude-dir", cfg, "--apply", "--confirm-closed"], { tmpSuffix: SUFFIX });
  assert.equal(r.code, 1);
  assert.match(r.err, /could not write the store \(EEXIST/);
  assert.equal(fs.readFileSync(tmpName(file), "utf8"), "decoy\n");
  assert.equal(snapshot(file).text, before.text);
});

test("a link already at the temp name is not followed or removed: what it points to is untouched", async (t) => {
  const { cfg, file } = newConfig();
  simpleHistory(cfg);
  const before = snapshot(file);
  const elsewhere = tmp();
  const victim = path.join(elsewhere, "victim.txt");
  fs.writeFileSync(victim, "not yours\n");
  if (!trySymlink(victim, tmpName(file))) return t.skip("this system does not allow symbolic links");
  const r = await run(["--claude-dir", cfg, "--apply", "--confirm-closed"], { tmpSuffix: SUFFIX });
  assert.equal(r.code, 1);
  assert.match(r.err, /could not write the store \(EEXIST/);
  assert.equal(fs.readFileSync(victim, "utf8"), "not yours\n", "the file outside the store folder is untouched");
  assert.ok(fs.lstatSync(tmpName(file)).isSymbolicLink(), "the link is not removed");
  assert.equal(snapshot(file).text, before.text);
  // A link to a file that does not exist: the exclusive open does not create it through the link.
  fs.unlinkSync(tmpName(file));
  const ghost = path.join(elsewhere, "ghost.txt");
  assert.ok(trySymlink(ghost, tmpName(file)));
  const again = await run(["--claude-dir", cfg, "--apply", "--confirm-closed"], { tmpSuffix: SUFFIX });
  assert.equal(again.code, 1);
  assert.equal(fs.existsSync(ghost), false, "nothing was created at the link's target");
  assert.ok(fs.lstatSync(tmpName(file)).isSymbolicLink());
  assert.equal(snapshot(file).text, before.text);
  assert.deepEqual(fs.readdirSync(elsewhere), ["victim.txt"]);
});

test("the backup holds the exact bytes that were checked, byte for byte", async () => {
  const { cfg, file } = newConfig();
  simpleHistory(cfg);
  // Bytes a text round trip could change: CRLF line ends, non-ASCII text, no final newline.
  const original = Buffer.from('{\r\n  "prefs": { "note": "é ✓ 🙂" }\r\n}', "utf8");
  fs.writeFileSync(file, original);
  const r = await run(["--claude-dir", cfg, "--apply", "--confirm-closed"], { tmpSuffix: SUFFIX });
  assert.equal(r.code, 0, r.err);
  const baks = fs.readdirSync(path.dirname(file)).filter((n) => n.endsWith(".bak"));
  assert.equal(baks.length, 1);
  assert.ok(fs.readFileSync(path.join(path.dirname(file), baks[0])).equals(original), "the backup is the checked bytes");
  assert.equal(fs.existsSync(tmpName(file)), false, "no temp file left");
});

test("the backup is readable and writable by its owner alone (0600)", async (t) => {
  if (process.platform === "win32") return t.skip("permission bits are POSIX only");
  const { cfg, file } = newConfig();
  simpleHistory(cfg);
  fs.chmodSync(file, 0o644);
  const r = await run(["--claude-dir", cfg, "--apply", "--confirm-closed"]);
  assert.equal(r.code, 0, r.err);
  const bak = fs.readdirSync(path.dirname(file)).find((n) => n.endsWith(".bak"));
  assert.equal(fs.statSync(path.join(path.dirname(file), bak)).mode & 0o777, 0o600);
});

test("a link already at the backup's name stops the run: nothing is written through it", async (t) => {
  const { cfg, file } = newConfig();
  simpleHistory(cfg);
  const before = snapshot(file);
  // The name the backup would take at NOW; a link to a file that does not exist reads as free.
  const name = `${file}.${new Date(NOW).toISOString().replace(/[:.]/g, "-")}.bak`;
  const elsewhere = tmp();
  const ghost = path.join(elsewhere, "ghost.txt");
  if (!trySymlink(ghost, name)) return t.skip("this system does not allow symbolic links");
  const r = await run(["--claude-dir", cfg, "--apply", "--confirm-closed"], { tmpSuffix: SUFFIX });
  assert.equal(r.code, 1);
  assert.match(r.err, /could not write the store \(EEXIST/);
  assert.doesNotMatch(r.err, /A backup was saved/);
  assert.equal(fs.existsSync(ghost), false, "nothing was created where the link points");
  assert.deepEqual(fs.readdirSync(elsewhere), []);
  assert.ok(fs.lstatSync(name).isSymbolicLink(), "the link stays");
  assert.equal(snapshot(file).text, before.text);
  assert.equal(fs.existsSync(tmpName(file)), false, "the temp file was never made");
});

test("a link put at either name just before the file is made: no data goes through it, and the store stays", async (t) => {
  for (const which of ["backup", "temp"]) {
    const { cfg, file } = newConfig();
    simpleHistory(cfg);
    const before = snapshot(file);
    const name = which === "temp" ? tmpName(file) : `${file}.${new Date(NOW).toISOString().replace(/[:.]/g, "-")}.bak`;
    const ghost = path.join(tmp(), "ghost.txt");
    if (!trySymlink(ghost, name)) return t.skip("this system does not allow symbolic links");
    fs.unlinkSync(name);
    // The importer has seen the name free; the link appears as it opens the file.
    const open = fs.openSync;
    let planted = false;
    fs.openSync = (p, ...rest) => {
      if (p === name) planted = trySymlink(ghost, name);
      return open(p, ...rest);
    };
    let r;
    try {
      r = await run(["--claude-dir", cfg, "--apply", "--confirm-closed"], { tmpSuffix: SUFFIX });
    } finally {
      fs.openSync = open;
    }
    assert.ok(planted, `${which}: the link was put in place`);
    assert.equal(r.code, 1, `${which}: ${r.out}`);
    assert.match(r.err, /could not write the store \(EEXIST/);
    assert.equal(fs.existsSync(ghost) ? fs.readFileSync(ghost, "utf8") : "", "", `${which}: no data where the link points`);
    // Where the open went through the link (Windows), the empty file it made is mentioned.
    assert.equal(r.err.includes(`An empty file may be left at ${safeDisplay(name)}`), fs.existsSync(ghost), r.err);
    assert.ok(fs.lstatSync(name).isSymbolicLink(), `${which}: the link is not removed`);
    assert.equal(snapshot(file).text, before.text);
  }
});

// No raw control, separator or bidi character in any printed line (each output call is one line).
const RAW = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
function printsClean(r) {
  for (const l of [...r.outLines, ...r.errLines]) assert.ok(!RAW.test(l), `raw character in ${JSON.stringify(l)}`);
}

test("safeDisplay: control, separator and bidi characters become visible escapes; other text stays", () => {
  assert.equal(safeDisplay("a\x1b[31mb"), "a\\x1b[31mb");
  assert.equal(safeDisplay("\r\n\t"), "\\r\\n\\t");
  assert.equal(safeDisplay("\x00\x07\x7f\x85\x9b"), "\\x00\\x07\\x7f\\x85\\x9b");
  assert.equal(safeDisplay("x\u202ey\u2066z\u2069\u200e\u200f\u061c\u2028\u2029"), "x\\u202ey\\u2066z\\u2069\\u200e\\u200f\\u061c\\u2028\\u2029");
  for (const plain of ["C:\\x\\token-usage-hub_a.json", "/srv/x/é ✓ 🙂.json", "≈ $1.20", "%COMSPEC% $(id) `w`"]) assert.equal(safeDisplay(plain), plain);
  assert.equal(safeDisplay(42), "42");
  assert.ok(!RAW.test(safeDisplay("\x1b\r\n\u202e\u009b")));
});

// Store names that try to steer a terminal: color, carriage return, line break, right-to-left
// override, C1 CSI, isolates, line separator. Windows forbids C0 controls in file names but not C1 or Unicode marks.
const ANY_NAMES = ["token-usage-hub_d\u202eevil.json", "token-usage-hub_e\u009b2Jcsi.json", "token-usage-hub_f\u2066iso\u2069.json", "token-usage-hub_g\u2028sep.json"];
const POSIX_NAMES = ["token-usage-hub_a\x1b[31mred.json", "token-usage-hub_b\rover.json", "token-usage-hub_c\nline.json"];
const HOSTILE = process.platform === "win32" ? ANY_NAMES : [...POSIX_NAMES, ...ANY_NAMES];
// A line break ends the store-name pattern's `.+`, so those names are never stores.
const BROKEN = HOSTILE.filter((n) => /[\r\n\u2028\u2029]/.test(n));
const LISTED = HOSTILE.filter((n) => !BROKEN.includes(n));

test("store names with control or bidi characters print escaped: the store list, the preview and the apply", async () => {
  const { cfg, file } = newConfig();
  simpleHistory(cfg);
  const dir = path.dirname(file);
  for (const n of HOSTILE) fs.writeFileSync(path.join(dir, n), "{}\n");
  // Several stores: the list on stderr.
  const many = await run(["--claude-dir", cfg]);
  assert.equal(many.code, 1);
  printsClean(many);
  for (const n of LISTED) assert.ok(many.err.includes(safeDisplay(path.join(dir, n))), `listed escaped: ${safeDisplay(n)}`);
  for (const n of BROKEN) assert.ok(!many.err.includes(safeDisplay(n)), `a name with a line break is not a store: ${safeDisplay(n)}`);
  for (const esc of process.platform === "win32" ? ["\\u202e", "\\x9b", "\\u2066"] : ["\\x1b[31m", "\\u202e", "\\x9b", "\\u2066"]) assert.ok(many.err.includes(esc), esc);
  // Each chosen with --store: the preview on stdout.
  for (const n of LISTED) {
    const target = path.join(dir, n);
    const dry = await run(["--claude-dir", cfg, "--store", target]);
    assert.equal(dry.code, 0, dry.err);
    printsClean(dry);
    assert.ok(dry.out.includes(`Store: ${safeDisplay(target)}`));
  }
  // A name with a line break, chosen with --store: refused, the name escaped, the file untouched.
  for (const n of BROKEN) {
    const target = path.join(dir, n);
    const refused = await run(["--claude-dir", cfg, "--store", target]);
    assert.equal(refused.code, 1, refused.out);
    printsClean(refused);
    assert.ok(refused.err.includes(`${safeDisplay(target)} does not look like a token-usage-hub store`), refused.err);
    assert.equal(fs.readFileSync(target, "utf8"), "{}\n");
  }
  // The apply: its messages escaped, its file operations on the real name.
  const target = path.join(dir, HOSTILE[0]);
  const applied = await run(["--claude-dir", cfg, "--store", target, "--apply", "--confirm-closed"]);
  assert.equal(applied.code, 0, applied.err);
  printsClean(applied);
  assert.ok(applied.out.includes(`Written: stats-past in ${safeDisplay(target)}`));
  assert.match(applied.out, /^Backup: .*\.bak$/m);
  assert.ok(JSON.parse(fs.readFileSync(target, "utf8"))["stats-past"], "the import is in the file of that name");
});

test("an option, a missing store or a config folder typed with control characters is echoed escaped", async () => {
  const bad = await run(["--nope\x1b[2J"]);
  assert.equal(bad.code, 2);
  printsClean(bad);
  assert.ok(bad.err.includes("--nope\\x1b[2J"));
  const missing = await run(["--store", "gone\x1b]0;title\x07\r\n.json"]);
  assert.equal(missing.code, 1);
  printsClean(missing);
  assert.ok(missing.err.includes("gone\\x1b]0;title\\x07\\r\\n.json"));
  const noStore = await run(["--claude-dir", path.join(tmp(), "cfg\u202eevil\x1b[0m")]);
  assert.equal(noStore.code, 1);
  printsClean(noStore);
  assert.ok(noStore.err.includes("cfg\\u202eevil\\x1b[0m"));
});

test("a store file that is a symbolic link is refused, and the file it points to is untouched", async (t) => {
  const { cfg, file } = newConfig();
  simpleHistory(cfg);
  const elsewhere = tmp();
  const real = path.join(elsewhere, "token-usage-hub_real-1.json");
  fs.writeFileSync(real, JSON.stringify({ prefs: { a: 1 } }, null, 2) + "\n");
  fs.unlinkSync(file);
  if (!trySymlink(real, file)) return t.skip("this system does not allow symbolic links");
  const before = fs.readFileSync(real, "utf8");
  const r = await run(["--claude-dir", cfg, "--apply", "--confirm-closed"], { tmpSuffix: SUFFIX });
  assert.equal(r.code, 1);
  assert.match(r.err, /is a symbolic link/);
  assert.equal(fs.readFileSync(real, "utf8"), before);
  assert.ok(fs.lstatSync(file).isSymbolicLink(), "the link stays as it was");
  assert.deepEqual(fs.readdirSync(path.dirname(file)), [path.basename(file)], "no backup and no temp file beside the link");
  assert.deepEqual(fs.readdirSync(elsewhere), [path.basename(real)], "none beside the file it points to");
  // A dry run previews, says --apply would refuse, and suggests no command.
  const dry = await run(["--claude-dir", cfg]);
  assert.equal(dry.code, 0, dry.err);
  assert.match(dry.out, /symbolic link, which --apply refuses/);
  assert.doesNotMatch(dry.out, /node scripts\/init\.mjs --apply/);
  // The file itself, named with --store, is accepted.
  const direct = await run(["--claude-dir", cfg, "--store", real, "--apply", "--confirm-closed"]);
  assert.equal(direct.code, 0, direct.err);
  assert.ok(JSON.parse(fs.readFileSync(real, "utf8"))["stats-past"]);
});

test("the option parser: values, equals form, unknown options, help", async () => {
  assert.deepEqual(parseArgs(["--claude-dir=/x", "--store", "/y", "--apply", "--confirm-closed"]).errors, []);
  assert.ok(parseArgs(["--bogus"]).errors.length);
  assert.ok(parseArgs(["--store"]).errors.length);
  assert.ok(parseArgs(["--store", "--apply"]).errors.length);
  assert.ok(parseArgs(["--apply", "--dry-run"]).errors.length);
  const help = await run(["--help"]);
  assert.equal(help.code, 0);
  assert.match(help.out, /--confirm-closed/);
  const bad = await run(["--nope"]);
  assert.equal(bad.code, 2);
});

test("the script keeps to its rules: only fs, path, os, readline, url and crypto's randomBytes; no network, programs or eval", () => {
  const text = fs.readFileSync(path.join(HERE, "init.mjs"), "utf8");
  const code = text.split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
  const imports = [...code.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]).sort();
  assert.deepEqual(imports, ["node:crypto", "node:fs", "node:os", "node:path", "node:readline", "node:url"]);
  assert.ok(code.includes('import { randomBytes } from "node:crypto";'), "crypto only for randomBytes");
  const banned = [["fe", "tch\\s*\\("], ["child", "_process"], ["ev", "al\\s*\\("], ["new Fun", "ction"], ["https?", ":\\/\\/"], ["\\bim", "port\\s*\\("], ["requ", "ire\\s*\\("], ["spa", "wn"], ["ex", "ec(Sync|File)?\\s*\\("], ["node:", "(net|http|https|dns|tls|dgram)"], ["Web", "Socket"]];
  for (const [a, b] of banned) assert.ok(!new RegExp(a + b).test(code), `no ${a}${b}`);
  assert.ok(!text.includes("\r"), "LF line endings");
});

test("the audit's personal-path rule catches Windows paths written with one or two backslashes", () => {
  const audit = fs.readFileSync(path.join(HERE, "audit.mjs"), "utf8");
  const line = audit.split("\n").find((l) => l.includes('"personal path or identity"'));
  const m = line.match(/, \/(.*)\/i\],$/);
  assert.ok(m, "the rule is found in scripts/audit.mjs");
  const re = new RegExp(m[1], "i");
  for (const hit of ["C:\\Users\\x", "C:\\\\Users\\\\x", "C:/Users/x", "d:\\Users", "/home/x", "/Users/x"]) assert.ok(re.test(hit), `hits ${hit}`);
  assert.ok(!re.test("nothing personal here"));
});

// ---------- Golden output ----------

// A fixed synthetic history that exercises streaming, forks, subagents, caching tiers, an
// unpriced model, an odd model name, the 12-model cap and the 27-week window.
// `proj` renames the project folders (the session ids stay), to read the files in another order.
function goldenHistory(cfg, proj = (p) => p) {
  const mainFile = (c, p, s) => mainFileAt(c, proj(p), s);
  const subFile = (c, p, s, a) => subFileAt(c, proj(p), s, a);
  const big = { input: 400000, output: 1000, read: 0, write: 0 };
  writeLines(mainFile(cfg, "proj-a", "session-1"), [
    promptLine(ts(11, 3, 10, 0, 0), "g-u1"),
    replyLine(ts(11, 3, 10, 0, 5), "g-m1", "claude-opus-4-8", { input: 100, output: 5, read: 20000, write: 3000, w1: 1000 }, { block: { type: "thinking", thinking: REPLY } }),
    replyLine(ts(11, 3, 10, 0, 6), "g-m1", "claude-opus-4-8", { input: 100, output: 40, read: 20000, write: 3000, w1: 1000 }, { block: toolUseBlock }),
    replyLine(ts(11, 3, 10, 0, 7), "g-m1", "claude-opus-4-8", { input: 100, output: 400, read: 20000, write: 3000, w1: 1000 }),
    toolResultLine(ts(11, 3, 10, 0, 9), "g-u2"),
    replyLine(ts(11, 3, 10, 1, 0), "g-m2", "claude-sonnet-4-6", { input: 10, output: 200, read: 30000, write: 500 }),
    promptLine(ts(11, 3, 15, 30, 0), "g-u3"),
    replyLine(ts(11, 3, 15, 30, 10), "g-m3", "claude-haiku-4-5", { input: 50, output: 60, read: 1000, write: 0 }),
    promptLine(ts(11, 4, 9, 15, 0), "g-u4"),
    { type: "user", uuid: "g-meta", timestamp: ts(11, 4, 9, 15, 1), isMeta: true, message: { role: "user", content: "meta" } },
    { type: "user", uuid: "g-compact", timestamp: ts(11, 4, 9, 15, 2), isCompactSummary: true, message: { role: "user", content: "summary" } },
    replyLine(ts(11, 4, 9, 15, 20), "g-m4", "us.anthropic.claude-sonnet-5-5-20260101-v1:0", { input: 20, output: 30, read: 4000, write: 100 }),
    replyLine(ts(11, 4, 9, 15, 30), "g-syn", "<synthetic>", { input: 999, output: 999 }),
  ]);
  writeLines(subFile(cfg, "proj-a", "session-1", "a1"), [
    replyLine(ts(11, 3, 10, 0, 30), "g-m5", "claude-haiku-4-5", { input: 2000, output: 700, read: 5000 }, { sidechain: true }),
    replyLine(ts(11, 3, 10, 0, 40), "g-m6", "claude-future-9", { input: 10, output: 20 }, { sidechain: true }),
  ]);
  writeLines(mainFile(cfg, "proj-b", "session-2"), [
    promptLine(ts(11, 3, 21, 45, 0), "g-u5"),
    replyLine(ts(11, 3, 21, 45, 10), "g-m7", "Weird Model!", { input: 1, output: 2 }),
    replyLine(ts(11, 3, 22, 5, 0), "g-m8", "claude-haiku-5-5", big),
  ]);
  writeLines(mainFile(cfg, "proj-b", "session-fork"), [
    promptLine(ts(11, 3, 10, 0, 0), "g-u1"),
    replyLine(ts(11, 3, 10, 0, 7), "g-m1", "claude-opus-4-8", { input: 100, output: 400, read: 20000, write: 3000, w1: 1000 }),
    promptLine(ts(11, 5, 11, 0, 0), "g-u6"),
    replyLine(ts(11, 5, 11, 0, 10), "g-m9", "claude-opus-5", { input: 300, output: 900, read: 10000, write: 2000, w1: 2000 }),
  ]);
  const many = [promptLine(ts(11, 6, 8, 0, 0), "g-u7")];
  for (let i = 1; i <= 14; i++) many.push(replyLine(ts(11, 6, 8, i, 0), `g-many-${i}`, `claude-test-${String(i).padStart(2, "0")}`, { input: i * 10, output: i }));
  many.push(replyLine(ts(11, 6, 9, 0, 0), "g-many-opus", "claude-opus-4-7", { input: 5000, output: 1000 }));
  writeLines(mainFile(cfg, "proj-c", "session-many"), many);
  writeLines(mainFile(cfg, "proj-c", "session-old"), [promptLine(ts(5, 1, 9), "g-u8"), replyLine(ts(5, 1, 9, 0, 5), "g-m10", "claude-opus-4-8", { input: 5 })]);
}

test("golden: init.mjs still produces tests/fixtures/init-stats-past.json exactly", async () => {
  const { cfg } = newConfig();
  goldenHistory(cfg);
  const built = buildPast(await scan(cfg), { now: NOW });
  const past = mergePast(undefined, built, NOW);
  // The marker holds the time of the run, and NOW is local wall-clock time: fix it, so the file is the same in every time zone.
  assert.deepEqual(past.ids, [[MARKER, NOW]]);
  past.ids[0][1] = MARKER_TIME;
  validatePast(past);
  const text = JSON.stringify(past, null, 2) + "\n";
  if (process.env.UPDATE_FIXTURE === "1") {
    fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
    fs.writeFileSync(FIXTURE, text);
  }
  assert.equal(text, fs.readFileSync(FIXTURE, "utf8"));
  // Spot checks, so the fixture itself is known to be right.
  assert.equal(past.days["2026-11-03"].m, 8, "session-1: u1,m1,m2,u3,m3; session-2: u5,m7,m8; the fork repeats u1 and m1");
  assert.equal(Object.keys(past.days["2026-11-06"].u).length, DAY_MODELS + 1, "12 named models and other");
  assert.equal(past.days["2026-05-01"], undefined);
  assert.deepEqual(past.ids, [[MARKER, MARKER_TIME]]);
  const s = summarize(past.days, past.starts, NOW);
  assert.ok(s.tokens > 0 && s.sessions === 4);
});

test("the fixture inlined in tests/token-usage-hub.test.ts is the same as tests/fixtures/init-stats-past.json", () => {
  // The mod's test kit loads code files only, so the card test carries the fixture as one line.
  const source = fs.readFileSync(path.join(REPO, "tests", "token-usage-hub.test.ts"), "utf8");
  const lines = source.split("\n").filter((l) => l.startsWith("const IMPORTED: any = "));
  assert.equal(lines.length, 1, "exactly one inlined copy");
  const inlined = JSON.parse(lines[0].slice("const IMPORTED: any = ".length).replace(/;$/, ""));
  assert.deepEqual(inlined, JSON.parse(fs.readFileSync(FIXTURE, "utf8")));
});

test("the golden output is the same wherever the transcripts sit and in whatever order the files are read", async () => {
  const a = newConfig();
  const b = newConfig();
  goldenHistory(a.cfg);
  // The project folders swap places, so every file is read in a different order (and the copies of lines come in a different file first).
  const swap = { "proj-a": "proj-z", "proj-b": "proj-y", "proj-c": "proj-a" };
  goldenHistory(b.cfg, (p) => swap[p]);
  const order = (cfg) => fs.readdirSync(path.join(cfg, "projects")).join(",");
  assert.notEqual(order(a.cfg), order(b.cfg), "the project folders sort differently");
  const run1 = mergePast(undefined, buildPast(await scan(a.cfg), { now: NOW }), NOW);
  const run2 = mergePast(undefined, buildPast(await scan(b.cfg), { now: NOW }), NOW);
  assert.equal(JSON.stringify(run1), JSON.stringify(run2));
});
