// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 anirudhraj-sharma
//
// token-usage-hub: import your past Claude Code history into the mod's own store, once, offline.
//
//   node scripts/init.mjs                                 dry run (default): reads, prints a preview, writes nothing
//   node scripts/init.mjs --apply --confirm-closed        backs up the store file, then writes "stats-past"
//
// Options:
//   --claude-dir <path>   the Claude Code config folder (default: $CLAUDE_CONFIG_DIR, else ~/.claude)
//   --store <file>        the mod's store file, when several exist or it is somewhere else
//   --dry-run             the default: nothing is written
//   --apply               write the import; needs --confirm-closed
//   --confirm-closed      says Claude Desktop and every Claude Code session are closed
//   --force               apply again although an earlier import is recorded (it would count twice)
//   --help
//
// What it reads: <config>/projects/**/*.jsonl, line by line, including <session>/subagents/*.jsonl.
// What it keeps: per local day, the message count, messages per hour, and per model the requests,
// token counts and estimated cost, counted as hooks/token-usage-hub.mjs counts them live. Numbers,
// day keys and model ids only: no prompt, reply, tool input or file path is kept or written. A model
// id is copied as the transcript names it (the module does the same live), after modelKey().
//
// It uses only node:fs, node:path, node:os, node:readline, node:url and randomBytes from node:crypto (for an
// unguessable temp-file name). It has no network access, starts
// no program and evaluates no code. It mirrors these parts of the module: PRICES, OUTPUT, TTL,
// writePrice, priceOf, modelId, modelKey (MODEL_RE), dayKey, daysBack, STATS_KEEP_DAYS (27 weeks),
// DAY_MODELS (12 named models, then "other") and the stats-past shape { v: 1, ids, starts, days }, so
// the module's own cleaner (daysOf, pastOf) keeps every value written here.
//
// One deliberate difference from the live counts: a main-thread reply's cache writes are priced by the
// split the transcript records (5-minute writes 1.25x, 1-hour writes 2x), where the module prices every
// write at its own guess of the session's cache lifetime. A subagent's writes are priced at 5 minutes,
// as the module prices them live (recordAgentStep).
//
// Nothing is counted twice, with no date typed in by hand:
//   - a session with a stats:<id> key in the store is skipped whole (the mod counted it live; what it
//     held from before live counting is not imported either, only copies of its lines kept by another
//     session that is not skipped);
//   - a session whose key is in stats-past.ids (folded by the mod) is skipped;
//   - a message at or after the earliest time the mod recorded live is skipped (see earliestLive);
//   - an import is recorded in stats-past.ids under the marker "stats:backfill-v1" (the same marker an
//     earlier personal backfill script wrote), and a second --apply is refused unless --force.

import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

// ---------- Mirrors of the module ----------

export const STATS_PREFIX = "stats:";
export const PAST_KEY = "stats-past";
export const STATS_VERSION = 1;
export const STATS_WEEKS = 26;
export const STATS_KEEP_DAYS = (STATS_WEEKS + 1) * 7;
export const PAST_IDS = 400;
export const DAY_MODELS = 12;
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MODEL_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const NOT_KEYS = ["__proto__", "constructor", "prototype"];
export const NUMBER_CAP = 1e15;
export const MARKER = "stats:backfill-v1";
const MARKER_PREFIX = "stats:backfill";
export const STORE_LIMIT = 4 * 1024 * 1024;
export const PRICES = {
  "claude-fable-5-2": { input: 8, read: 0.2 },
  "claude-mythos-5-2": { input: 8, read: 0.2 },
  "claude-fable-5-1": { input: 10, read: 0.25 },
  "claude-mythos-5-1": { input: 10, read: 0.25 },
  "claude-fable-5": { input: 10, read: 1 },
  "claude-mythos-5": { input: 10, read: 1 },
  "claude-opus-5-6": { input: 4, read: 0.2 },
  "claude-opus-5-5": { input: 4, read: 0.2 },
  "claude-opus-5": { input: 5, read: 0.5 },
  "claude-opus-4-8": { input: 5, read: 0.5 },
  "claude-opus-4-7": { input: 5, read: 0.5 },
  "claude-opus-4-6": { input: 5, read: 0.5 },
  "claude-opus-4-5": { input: 5, read: 0.5 },
  "claude-opus-4-1": { input: 15, read: 1.5 },
  "claude-opus-4": { input: 15, read: 1.5 },
  "claude-sonnet-5-6": { input: 2, read: 0.1 },
  "claude-sonnet-5-5": { input: 2, read: 0.1 },
  "claude-sonnet-5": { input: 2, read: 0.2 },
  "claude-sonnet-4-6": { input: 3, read: 0.3 },
  "claude-sonnet-4-5": { input: 3, read: 0.3 },
  "claude-haiku-5-5": { input: 0.1, read: 0.01, over: { at: 100_000, input: 0.5, read: 0.05 } },
  "claude-haiku-4-5": { input: 1, read: 0.1 },
};
export const OUTPUT = 5;
export const TTL = { "5m": 5 * 60_000, "1h": 60 * 60_000 };

export function modelId(model) {
  let id = String(model ?? "").trim().toLowerCase();
  id = id.replace(/\[[^\]]*\]$/, "").replace(/@[^@/]*$/, "").replace(/-v\d+(?::\d+)?$/, "").replace(/-20\d{6}$/, "");
  return id.slice(Math.max(id.lastIndexOf("."), id.lastIndexOf("/")) + 1);
}

export function modelKey(model) {
  const id = modelId(model);
  return MODEL_RE.test(id) && !NOT_KEYS.includes(id) ? id : "other";
}

export function priceOf(model, tokens = 0) {
  const id = modelId(model);
  if (!Object.prototype.hasOwnProperty.call(PRICES, id)) return null;
  const price = PRICES[id];
  return price.over && tokens > price.over.at ? price.over : price;
}

export function writePrice(price, ttl) {
  return (ttl === TTL["1h"] ? 2 : 1.25) * price.input;
}

export function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// The local calendar day `n` days before the day of `ms`, by the calendar (never `ms - n * DAY`).
export function daysBack(ms, n) {
  const d = new Date(ms);
  return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n, 12).getTime());
}

export const blankDay = () => ({ m: 0, h: new Array(24).fill(0), u: {}, v: 0 });
const blankRow = () => [0, 0, 0, 0, 0, 0];
// A count: a finite number from 0 to 1e15, else 0 (as the module's count()).
const num = (v) => (Number.isFinite(v) && v >= 0 ? Math.min(v, NUMBER_CAP) : 0);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// ---------- Reading the transcripts ----------

// The transcripts under <config>/projects, in a fixed order. A main transcript sits directly in a
// project folder (<project>/<session>.jsonl); a subagent's is agent-*.jsonl at any depth below
// <project>/<session>/subagents/ (workflow agents sit deeper): its tokens count, its replies are not
// messages. Any other .jsonl (a workflow journal, a tool result) is not a transcript and is left alone.
// The session is named by the file (main) or by the folder above "subagents" (subagent). Links are not followed.
export function transcriptFiles(configDir) {
  const root = path.join(configDir, "projects");
  const files = [];
  const walk = (dir, parts) => {
    let items;
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    items.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const item of items) {
      const full = path.join(dir, item.name);
      if (item.isDirectory()) walk(full, [...parts, item.name]);
      else if (item.isFile() && item.name.endsWith(".jsonl") && !item.name.includes(".superseded-") && !item.name.endsWith(".filling.jsonl")) {
        if (parts.length === 1) files.push({ file: full, sub: false, session: item.name.replace(/\.jsonl$/, "") });
        else if (parts.length >= 3 && parts[2] === "subagents" && /^agent-.+\.jsonl$/.test(item.name)) files.push({ file: full, sub: true, session: parts[1] });
      }
    }
  };
  walk(root, []);
  return files;
}

// A response or prompt seen in several files (a fork or a resume copies lines) belongs to one session
// that is not skipped: the smallest session id among those, whatever order the files are read in. It
// is skipped only when every copy sits in a skipped session. The time floor, not the copy, is what
// keeps the mod's live counts out.
function claim(entry, session, skip) {
  if (entry.skip && !skip) {
    entry.skip = false;
    entry.session = session;
  } else if (!entry.skip && !skip && session < entry.session) entry.session = session;
}

// Reads the transcripts and keeps, per API response (message.id) and per prompt, numbers only.
//   skipSessions: Map(session id -> reason). Their files are still read, but nothing of them counts
//   unless a copy of a line sits in a session that is not skipped.
// A response is kept once across every file (a fork copies lines; Claude Code also writes one line
// per content block, each repeating the usage): its first time, the largest value of each count.
export async function scan(configDir, skipSessions = new Map()) {
  const responses = new Map(); // message id -> { at, model, main, session, skip, input, output, read, w5, w1 }
  const prompts = new Map(); // prompt line uuid -> { at, session, skip }
  const sessions = new Set(); // sessions with a main transcript
  const stat = { files: 0, subagentFiles: 0, unreadable: 0, lines: 0 };
  for (const { file, sub, session } of transcriptFiles(configDir)) {
    stat.files++;
    if (sub) stat.subagentFiles++;
    else sessions.add(session);
    const skip = skipSessions.has(session);
    let pending = null; // a prompt waiting for the reply that starts its turn
    let n = 0;
    try {
      const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });
      for await (const line of rl) {
        stat.lines++;
        n++;
        if (!/"type"\s*:\s*"(assistant|user)"/.test(line)) continue;
        let e;
        try {
          e = JSON.parse(line);
        } catch {
          continue;
        }
        if (!e || (e.type !== "user" && e.type !== "assistant")) continue;
        const at = Date.parse(e.timestamp);
        if (!Number.isFinite(at)) continue;
        const main = !sub && e.isSidechain !== true;
        if (e.type === "user") {
          if (!main || e.isMeta === true || e.isCompactSummary === true) continue;
          const c = e.message?.content;
          const isPrompt = typeof c === "string" || (Array.isArray(c) && c.some((b) => b?.type === "text") && !c.some((b) => b?.type === "tool_result"));
          if (isPrompt) pending = { uuid: String(e.uuid ?? `${file}:${n}`), session };
          continue;
        }
        const m = e.message ?? {};
        const u = m.usage;
        if (!u || typeof u !== "object" || m.model === "<synthetic>") continue;
        const id = String(m.id ?? e.requestId ?? e.uuid ?? "");
        if (!id) continue;
        const cc = u.cache_creation && typeof u.cache_creation === "object" ? u.cache_creation : {};
        const write = num(u.cache_creation_input_tokens);
        const w1 = Math.min(write, num(cc.ephemeral_1h_input_tokens));
        const vals = { input: num(u.input_tokens), output: num(u.output_tokens), read: num(u.cache_read_input_tokens), w5: write - w1, w1 };
        const r = responses.get(id);
        if (!r) responses.set(id, { at, model: String(m.model ?? ""), main, session, skip, ...vals });
        else {
          for (const k of Object.keys(vals)) r[k] = Math.max(r[k], vals[k]);
          r.at = Math.min(r.at, at);
          r.main = r.main || main;
          claim(r, session, skip);
        }
        // The prompt counts at its turn's first reply, as the module counts it at the turn's first request.
        if (main && pending) {
          const p = prompts.get(pending.uuid);
          if (!p) prompts.set(pending.uuid, { at, session: pending.session, skip });
          else {
            p.at = Math.min(p.at, at);
            claim(p, pending.session, skip);
          }
          pending = null;
        }
      }
    } catch {
      stat.unreadable++;
    }
  }
  return { responses, prompts, sessions, stat };
}

// ---------- Building the days ----------

// The start of the earliest moment the module recorded live, in ms, or Infinity when it recorded none.
// A stats:<id> entry keeps its days with messages per hour; the first hour with a message in its first
// day is the earliest time known, so that hour's start is used (up to an hour of history is left out,
// never counted twice). An entry with a day key only (start) counts from the start of that local day.
// When no import is recorded, the days of stats-past come from the module's own folds of live
// sessions, so they count too; after an import they hold history, and are left out.
export function earliestLive(store, includePast) {
  let floor = Infinity;
  const startOf = (key, hour) => {
    const [y, mo, d] = key.split("-").map(Number);
    return new Date(y, mo - 1, d, hour).getTime();
  };
  // The earliest moment among these days, or Infinity.
  const visit = (days) => {
    let first = Infinity;
    if (!days || typeof days !== "object") return first;
    for (const [k, d] of Object.entries(days)) {
      if (!DAY_RE.test(k) || !d || typeof d !== "object") continue;
      let hour = Array.isArray(d.h) ? d.h.findIndex((n) => num(n) > 0) : -1;
      if (hour < 0) {
        // Usage without a counted message (a subagent's request): the day, from its start.
        const used = num(d.m) > 0 || (d.u && typeof d.u === "object" && Object.keys(d.u).length > 0);
        if (!used) continue;
        hour = 0;
      }
      first = Math.min(first, startOf(k, hour));
    }
    return first;
  };
  for (const [key, entry] of Object.entries(store)) {
    if (!key.startsWith(STATS_PREFIX) || key.startsWith(MARKER_PREFIX) || !entry || typeof entry !== "object") continue;
    let first = visit(entry.days);
    if (first === Infinity && typeof entry.start === "string" && DAY_RE.test(entry.start)) first = startOf(entry.start, 0);
    floor = Math.min(floor, first);
  }
  if (includePast && store[PAST_KEY] && typeof store[PAST_KEY] === "object") floor = Math.min(floor, visit(store[PAST_KEY].days));
  return floor;
}

// One day's models as the module keeps them: at most DAY_MODELS named models (the top ones by cost),
// the rest merged into one extra "other" (so up to 13 keys), which is written last: the module's
// daysOf keeps the first DAY_MODELS keys and sends a later one to "other", so "other" must come after
// the named ones. A day with DAY_MODELS or fewer named models is left as it is (apart from the order).
function capModels(d) {
  const named = Object.keys(d.u).filter((x) => x !== "other");
  if (named.length > DAY_MODELS) {
    named.sort((a, b) => d.u[b][5] - d.u[a][5] || d.u[b][0] - d.u[a][0] || (a < b ? -1 : a > b ? 1 : 0));
    const other = own(d.u, "other") ? d.u.other : blankRow();
    for (const id of named.splice(DAY_MODELS)) {
      for (let i = 0; i < 6; i++) other[i] += d.u[id][i];
      delete d.u[id];
    }
    d.u.other = other;
  }
}

// A day's models in the written order: the named ones sorted, then "other".
function orderModels(u) {
  const out = {};
  for (const id of sortedKeys(u)) if (id !== "other") out[id] = u[id];
  if (own(u, "other")) out.other = u.other;
  return out;
}

const sortedKeys = (o) => Object.keys(o).sort();

// Days and session starts from a scan: the kept window only, nothing from a skipped session, nothing
// at or after `floor`. Deterministic: keys come out in sorted order.
export function buildPast(scanned, { now, floor = Infinity }) {
  const oldest = daysBack(now, STATS_KEEP_DAYS);
  const days = {};
  const firstDay = new Map(); // session -> its first counted day in the window
  const dayAt = (at) => {
    const k = dayKey(at);
    if (k < oldest) return null;
    return (days[k] ??= blankDay());
  };
  const seen = (session, at) => {
    const k = dayKey(at);
    if (k < oldest) return;
    if (!firstDay.has(session) || k < firstDay.get(session)) firstDay.set(session, k);
  };
  const left = { skippedSession: 0, atOrAfterLive: 0, beforeWindow: 0 };
  let responses = 0;
  let prompts = 0;
  for (const r of scanned.responses.values()) {
    if (r.skip) {
      left.skippedSession++;
      continue;
    }
    if (r.at >= floor) {
      left.atOrAfterLive++;
      continue;
    }
    const d = dayAt(r.at);
    if (!d) {
      left.beforeWindow++;
      continue;
    }
    responses++;
    const write = r.w5 + r.w1;
    const price = priceOf(r.model, r.input + r.read + write);
    // A subagent's writes are all priced as 5-minute writes, as the module prices them live.
    const w1 = r.main ? r.w1 : 0;
    const usd = price ? (r.input * price.input + r.read * price.read + (write - w1) * writePrice(price, TTL["5m"]) + w1 * writePrice(price, TTL["1h"]) + r.output * OUTPUT * price.input) / 1e6 : 0;
    const id = modelKey(r.model);
    const row = (d.u[id] ??= blankRow());
    row[0] += 1;
    row[1] += r.input;
    row[2] += r.output;
    row[3] += r.read;
    row[4] += write;
    row[5] += usd;
    if (price) d.v += (r.read * (price.input - price.read)) / 1e6;
    if (r.main) {
      d.m += 1;
      d.h[new Date(r.at).getHours()] += 1;
      seen(r.session, r.at);
    }
  }
  for (const p of scanned.prompts.values()) {
    if (p.skip || p.at >= floor) continue;
    const d = dayAt(p.at);
    if (!d) continue;
    prompts++;
    d.m += 1;
    d.h[new Date(p.at).getHours()] += 1;
    seen(p.session, p.at);
  }
  const sorted = {};
  for (const k of sortedKeys(days)) {
    const d = days[k];
    capModels(d);
    sorted[k] = { m: d.m, h: d.h, u: orderModels(d.u), v: d.v };
  }
  // A session counts once, on its first counted day.
  const starts = {};
  for (const k of [...firstDay.values()].sort()) starts[k] = (starts[k] ?? 0) + 1;
  return { days: sorted, starts, oldest, counted: { responses, prompts }, left };
}

// The tiles as the card shows them for "All" (the last 182 days).
export function summarize(days, starts, now) {
  const from = daysBack(now, STATS_WEEKS * 7 - 1);
  const today = dayKey(now);
  const hours = new Array(24).fill(0);
  const models = {};
  const s = { tokens: 0, usd: 0, saved: 0, messages: 0, sessions: 0, active: 0, first: "", last: "", peak: -1, favorite: "" };
  for (const k of sortedKeys(days)) {
    const d = days[k];
    if (k < from || k > today) continue;
    let tokens = 0;
    for (const [id, row] of Object.entries(d.u)) {
      tokens += row[1] + row[2] + row[3] + row[4];
      s.usd += row[5];
      models[id] ??= [0, 0];
      models[id][0] += row[0];
      models[id][1] += row[5];
    }
    if (d.m > 0 || tokens > 0) {
      s.active++;
      if (!s.first) s.first = k;
      s.last = k;
    }
    s.tokens += tokens;
    s.messages += d.m;
    s.saved += d.v;
    d.h.forEach((n, i) => (hours[i] += n));
  }
  for (const [k, n] of Object.entries(starts)) if (k >= from && k <= today) s.sessions += n;
  const top = Math.max(...hours);
  s.peak = top > 0 ? hours.indexOf(top) : -1;
  // As the card picks it: the most requests; a tie goes to the higher cost, then to the name.
  s.favorite = Object.entries(models).sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))[0]?.[0] ?? "";
  return s;
}

// ---------- Merging with what the store holds ----------

// The module's daysOf: a day key, numbers that are numbers, model ids that are ids; days older than
// `oldest` dropped; models past the cap join "other".
export function cleanDays(raw, oldest) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, d] of Object.entries(raw)) {
    if (!DAY_RE.test(k) || k < oldest || !d || typeof d !== "object") continue;
    const day = blankDay();
    day.m = num(d.m);
    day.v = num(d.v);
    if (Array.isArray(d.h)) for (let i = 0; i < 24; i++) day.h[i] = num(d.h[i]);
    if (d.u && typeof d.u === "object") {
      for (const [id, row] of Object.entries(d.u).slice(0, 200)) {
        if (modelKey(id) !== id || !Array.isArray(row)) continue;
        const key = own(day.u, id) || Object.keys(day.u).length < DAY_MODELS ? id : "other";
        if (!own(day.u, key)) day.u[key] = blankRow();
        for (let i = 0; i < 6; i++) day.u[key][i] = num(day.u[key][i] + num(row[i]));
      }
    }
    out[k] = day;
  }
  return out;
}

// The module's pastOf: the entry's folded sessions, starts per day and days, cleaned.
export function cleanPast(raw, oldest) {
  const past = { ids: [], starts: {}, days: {} };
  if (!raw || typeof raw !== "object" || raw.v !== STATS_VERSION) return past;
  if (Array.isArray(raw.ids)) {
    past.ids = raw.ids.filter((x) => Array.isArray(x) && typeof x[0] === "string" && x[0].startsWith(STATS_PREFIX) && x[0].length <= 120 && Number.isFinite(x[1])).map((x) => [x[0], x[1]]).slice(-PAST_IDS);
  }
  if (raw.starts && typeof raw.starts === "object") for (const [k, n] of Object.entries(raw.starts)) if (DAY_RE.test(k) && k >= oldest && num(n) > 0) past.starts[k] = num(n);
  past.days = cleanDays(raw.days, oldest);
  return past;
}

// The built days added to the stats-past the mod already holds (its ids, starts and days kept), and
// the marker last. The module appends each session it folds after the marker and keeps the last
// PAST_IDS ids, so after 400 later folds the marker is gone and hasMarker() is false; a second import
// is still safe then, because earliestLive() takes its time floor from the days of stats-past.
export function mergePast(existing, built, now) {
  const oldest = daysBack(now, STATS_KEEP_DAYS);
  const past = cleanPast(existing, oldest);
  const days = past.days;
  for (const [k, d] of Object.entries(built.days)) {
    const t = (days[k] ??= blankDay());
    t.m += d.m;
    t.v += d.v;
    for (let i = 0; i < 24; i++) t.h[i] += d.h[i];
    for (const [id, row] of Object.entries(d.u)) {
      const r = (t.u[id] ??= blankRow());
      for (let i = 0; i < 6; i++) r[i] += row[i];
    }
  }
  const starts = past.starts;
  for (const [k, n] of Object.entries(built.starts)) starts[k] = (starts[k] ?? 0) + n;
  const outDays = {};
  for (const k of sortedKeys(days)) {
    const d = days[k];
    capModels(d);
    outDays[k] = { m: d.m, h: d.h, u: orderModels(d.u), v: d.v };
  }
  const outStarts = {};
  for (const k of sortedKeys(starts)) outStarts[k] = starts[k];
  const ids = [...past.ids.filter(([k]) => k !== MARKER), [MARKER, now]].slice(-PAST_IDS);
  return { v: STATS_VERSION, ids, starts: outStarts, days: outDays };
}

// ---------- Checking what would be written ----------

const isCount = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= NUMBER_CAP;
// An id the module keeps (pastOf): a string starting with "stats:", at most 120 characters.
const isPastId = (s) => typeof s === "string" && s.startsWith(STATS_PREFIX) && s.length <= 120;

// Throws unless `past` has exactly the shape the module reads back unchanged: the four keys, day
// keys, model ids, and every leaf a finite non-negative number. The only strings allowed are day
// keys, model ids and the stats: ids (the marker, and the sessions the mod folded earlier).
export function validatePast(past) {
  const fail = (what) => {
    throw new Error(`stats-past is not valid (${what}): nothing written`);
  };
  const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  if (!plain(past)) fail("not an object");
  const keys = Object.keys(past).sort().join(",");
  if (keys !== "days,ids,starts,v") fail(`keys ${keys}`);
  if (past.v !== STATS_VERSION) fail("version");
  if (!Array.isArray(past.ids) || past.ids.length > PAST_IDS) fail("ids");
  for (const x of past.ids) {
    if (!Array.isArray(x) || x.length !== 2 || !isPastId(x[0]) || !isCount(x[1])) fail("an id entry");
  }
  if (!plain(past.starts)) fail("starts");
  for (const [k, n] of Object.entries(past.starts)) {
    if (!DAY_RE.test(k)) fail("a starts key");
    if (!isCount(n)) fail(`starts ${k} is not a number`);
  }
  if (!plain(past.days)) fail("days");
  for (const [k, d] of Object.entries(past.days)) {
    if (!DAY_RE.test(k)) fail("a day key");
    if (!plain(d) || Object.keys(d).sort().join(",") !== "h,m,u,v") fail(`day ${k} keys`);
    if (!isCount(d.m) || !isCount(d.v)) fail(`day ${k} m or v is not a number`);
    if (!Array.isArray(d.h) || d.h.length !== 24 || !d.h.every(isCount)) fail(`day ${k} hours`);
    if (!plain(d.u)) fail(`day ${k} models`);
    const ids = Object.keys(d.u);
    // Up to DAY_MODELS named models, then "other" as the last key (what the module's daysOf keeps).
    if (ids.filter((x) => x !== "other").length > DAY_MODELS) fail(`day ${k} has more than ${DAY_MODELS} named models`);
    if (ids.length > DAY_MODELS && ids[ids.length - 1] !== "other") fail(`day ${k}: "other" is not the last model`);
    for (const id of ids) {
      if (!MODEL_RE.test(id) || NOT_KEYS.includes(id)) fail(`day ${k} model key`);
      const row = d.u[id];
      if (!Array.isArray(row) || row.length !== 6 || !row.every(isCount)) fail(`day ${k} model ${id} row`);
    }
  }
}

// The store as text, formatted as it was (the mod's store is indented two spaces).
export function serializeStore(store, indent, newline) {
  return JSON.stringify(store, null, indent) + (newline ? "\n" : "");
}

export function checkSize(text) {
  const bytes = Buffer.byteLength(text);
  if (bytes >= STORE_LIMIT) throw new Error(`the store would be ${(bytes / 1048576).toFixed(2)} MiB, over the 4 MiB the mod's store allows: nothing written`);
  return bytes;
}

// ---------- The store file ----------

// The mod's store files under <config>/plugins/store: token-usage-hub_<marketplace>-<id>.json.
export function findStores(configDir) {
  const dir = path.join(configDir, "plugins", "store");
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names.filter((n) => /^token-usage-hub_.+\.json$/.test(n)).sort().map((n) => path.join(dir, n));
}

export function hasMarker(store) {
  const past = store?.[PAST_KEY];
  return !!past && Array.isArray(past.ids) && past.ids.some((x) => Array.isArray(x) && String(x[0]).startsWith(MARKER_PREFIX));
}

// Sessions to leave out: the mod counted them live (a stats:<id> key), or folded them (stats-past.ids).
export function skippedSessions(store) {
  const skip = new Map();
  for (const key of Object.keys(store)) {
    if (key.startsWith(STATS_PREFIX) && !key.startsWith(MARKER_PREFIX)) skip.set(key.slice(STATS_PREFIX.length), "counted live");
  }
  const ids = store[PAST_KEY]?.ids;
  if (Array.isArray(ids)) {
    for (const x of ids) {
      if (Array.isArray(x) && typeof x[0] === "string" && x[0].startsWith(STATS_PREFIX) && !x[0].startsWith(MARKER_PREFIX)) {
        const id = x[0].slice(STATS_PREFIX.length);
        if (!skip.has(id)) skip.set(id, "already folded into stats-past");
      }
    }
  }
  return skip;
}

// ---------- Planning an import ----------

export async function plan({ configDir, storeText, store, now, force = false }) {
  const marker = hasMarker(store);
  const skip = skippedSessions(store);
  const floor = earliestLive(store, !marker);
  const scanned = await scan(configDir, skip);
  const built = buildPast(scanned, { now, floor });
  const past = mergePast(store[PAST_KEY], built, now);
  validatePast(past);
  const indent = /^\{\n {2}"/.test(storeText) ? 2 : undefined;
  const newline = storeText.endsWith("\n");
  const next = { ...store, [PAST_KEY]: past };
  const nextText = serializeStore(next, indent, newline);
  const bytes = checkSize(nextText);
  const skippedBy = { live: 0, folded: 0 };
  for (const [id, why] of skip) if (scanned.sessions.has(id)) skippedBy[why === "counted live" ? "live" : "folded"]++;
  return { marker, force, floor, scanned, built, past, nextText, bytes, skippedBy, summary: summarize(built.days, built.starts, now) };
}

// ---------- Output ----------

// As the card writes a count (the module's bigShort and short): 4.1B, 12.3M, 456k, 45.6k, 950.
const big = (n) => (n >= 1e9 ? `${+(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e5 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${+(n / 1e3).toFixed(1)}k` : String(Math.round(n)));
const money = (usd) => (usd >= 1000 ? `≈ $${(usd / 1000).toFixed(1)}k` : `≈ $${usd.toFixed(2)}`);
const group = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const hour12 = (h) => (h < 0 ? "-" : `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "AM" : "PM"}`);
const modelName = (id) => {
  const m = id.match(/^claude-([a-z]+)-(\d+(?:-\d+)*)$/);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2].replace(/-/g, ".")}` : id;
};

export function previewLines(p, { storeFile, mode }) {
  const s = p.summary;
  const { stat, sessions } = p.scanned;
  const lines = [];
  lines.push(`Mode: ${mode === "apply" ? "APPLY" : "dry run (nothing is written)"}`);
  lines.push(`Store: ${safeDisplay(storeFile)}`);
  lines.push(`Read ${group(stat.files)} transcript files (${group(stat.subagentFiles)} subagent), ${group(stat.lines)} lines${stat.unreadable ? `; ${stat.unreadable} could not be read` : ""}.`);
  lines.push(`Sessions found: ${group(sessions.size)}. Skipped: ${group(p.skippedBy.live)} counted live (stats:<id> in the store; their history from before live counting is not imported either), ${group(p.skippedBy.folded)} already folded into stats-past.`);
  if (Number.isFinite(p.floor)) lines.push(`Live counting began ${new Date(p.floor).toLocaleString()}: ${group(p.built.left.atOrAfterLive)} replies at or after it are left out (the mod has them).`);
  else lines.push("The mod has no live counts in this store yet: no time cut-off.");
  lines.push("");
  lines.push(`What the card's "All" range (last 182 days) gains from this import:`);
  const rows = [
    ["Total tokens", `${big(s.tokens)}  ${money(s.usd)}`],
    ["Messages", `${group(s.messages)}   (your prompts + main-thread replies, as the mod counts them)`],
    ["Sessions", group(s.sessions)],
    ["Active days", group(s.active)],
    ["Peak hour", hour12(s.peak)],
    ["Favorite model", s.favorite ? `${modelName(s.favorite)}   (most requests)` : "-"],
    ["Date range", `${s.first || "-"} to ${s.last || "-"}`],
    ["Saved by cache", money(s.saved)],
  ];
  for (const [k, v] of rows) lines.push(`  ${k.padEnd(15)}${safeDisplay(v)}`);
  lines.push("");
  lines.push(`stats-past would be ${(Buffer.byteLength(JSON.stringify(p.past)) / 1024).toFixed(1)} KB; the whole store ${(p.bytes / 1024).toFixed(1)} KB of the 4 MiB the mod's store allows.`);
  return lines;
}

const HELP = `token-usage-hub: import past Claude Code history (offline, opt-in)

Usage:
  node scripts/init.mjs [options]

  (no options)        dry run: reads your transcripts, prints a preview, writes nothing
  --apply             write the import; needs --confirm-closed
  --confirm-closed    Claude Desktop and every Claude Code session are closed
  --dry-run           the default
  --force             apply although an earlier import is recorded (history would count twice)
  --claude-dir <dir>  Claude Code config folder (default: $CLAUDE_CONFIG_DIR, else ~/.claude)
  --store <file>      the mod's store file, when there are several
  --help

It reads <config>/projects/**/*.jsonl and keeps numbers, day keys and model ids only. It never
touches the network. --apply first copies the store file to <store>.<time>.bak.`;

// ---------- Command line ----------

export function parseArgs(argv) {
  const o = { apply: false, dryRun: false, confirmClosed: false, force: false, help: false, claudeDir: "", store: "", errors: [] };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    let inline;
    const eq = a.startsWith("--") ? a.indexOf("=") : -1;
    if (eq > 0) {
      inline = a.slice(eq + 1);
      a = a.slice(0, eq);
    }
    const value = () => {
      const v = inline ?? argv[++i];
      if (v === undefined || v === "" || (inline === undefined && v.startsWith("--"))) o.errors.push(`${a} needs a value`);
      else return v;
      return "";
    };
    if (a === "--apply") o.apply = true;
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "--confirm-closed") o.confirmClosed = true;
    else if (a === "--force") o.force = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else if (a === "--claude-dir") o.claudeDir = value();
    else if (a === "--store") o.store = value();
    else o.errors.push(`unknown option ${argv[i]}`);
  }
  if (o.apply && o.dryRun) o.errors.push("--apply and --dry-run cannot be used together");
  return o;
}

// The store, read through one descriptor: opened read-only and, where the system has O_NOFOLLOW (not
// Windows, where isLink() is the check), never through a symbolic link; it must be a regular file. Its
// bytes and permission bits come from that same descriptor, so they belong to one file.
function readStoreOnce(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw new Error("not a regular file");
    return { bytes: fs.readFileSync(fd), mode: st.mode & 0o777 };
  } finally {
    fs.closeSync(fd);
  }
}

// A symbolic link at this path (not followed). A path that cannot be read is not a link here; the read
// that follows reports it.
function isLink(file) {
  try {
    return fs.lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}

// Creates a file under a name nothing holds yet and returns its descriptor. O_EXCL alone does not do that
// on Windows: there, an exclusive open of a link whose target is missing creates the target. So a name
// already taken, by a link too, is refused first; and once open, the name must be a plain file, the very
// one opened, or the descriptor is closed with nothing written (a link put there between the two steps).
// What that open made is empty and is not removed, since the name may be someone else's: the error says so.
function createNew(file, mode) {
  const taken = () => Object.assign(new Error(`EEXIST: file already exists, open '${file}'`), { code: "EEXIST" });
  if (fs.lstatSync(file, { throwIfNoEntry: false })) throw taken();
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, mode);
  try {
    const made = fs.fstatSync(fd, { bigint: true });
    const named = fs.lstatSync(file, { bigint: true });
    if (!named.isFile() || named.ino !== made.ino) throw taken();
  } catch (e) {
    fs.closeSync(fd);
    throw Object.assign(e, { empty: file });
  }
  return fd;
}

function uniqueBackup(store, now) {
  const stamp = new Date(now).toISOString().replace(/[:.]/g, "-");
  for (let n = 0; ; n++) {
    const p = `${store}.${stamp}${n ? `-${n}` : ""}.bak`;
    if (!fs.existsSync(p)) return p;
  }
}

// Text from outside the script (a path, a file name, an option as typed, an error message), made safe to
// print: control characters (C0, DEL, C1), the line and paragraph separators and the marks that reorder
// or isolate text (bidi) become visible escapes such as \x1b, \r, \n, \u202e, so a file name cannot move
// the cursor, recolor, clear or reorder what the terminal shows. Display only: every file operation
// uses the path as it is.
const DISPLAY_ESCAPES = { "\n": "\\n", "\r": "\\r", "\t": "\\t" };
export function safeDisplay(text) {
  return String(text).replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, (c) => {
    const code = c.charCodeAt(0);
    if (own(DISPLAY_ESCAPES, c)) return DISPLAY_ESCAPES[c];
    return code <= 0xff ? `\\x${code.toString(16).padStart(2, "0")}` : `\\u${code.toString(16).padStart(4, "0")}`;
  });
}

// The command to run next, with --force when the preview used it. It never repeats a path: a value of
// --claude-dir or --store can hold text a shell runs when the line is pasted ($(...), backticks,
// quotes, %VAR%), so a printed command is fixed text only, and reuseNote() names the flags to add.
export function commandFor(o, ...flags) {
  const parts = ["node scripts/init.mjs", ...flags];
  if (o.force && flags.includes("--apply")) parts.push("--force");
  return parts.join(" ");
}

// Printed on its own line after a suggested command when --claude-dir or --store was given: the flag
// names only, never their values. (Not in brackets on the command's line: pasted into PowerShell, a
// bracketed part would itself run as a command.)
export function reuseNote(o) {
  const flags = [o.claudeDir ? "--claude-dir" : "", o.store ? "--store" : ""].filter(Boolean);
  return flags.length ? `Add the same ${flags.join(" and ")} ${flags.length > 1 ? "flags" : "flag"} you used for this run; a command printed here never repeats a path.` : "";
}

// Looks like one of the mod's stores: named as the mod's store files are, or holding keys only the mod writes.
export function looksLikeStore(file, store) {
  if (/^token-usage-hub_.+\.json$/.test(path.basename(file))) return true;
  return Object.keys(store).some((k) => k === PAST_KEY || k.startsWith(STATS_PREFIX));
}

// Runs the tool. `io` is for tests: { env, homedir, now, out(line), err(line), tmpSuffix }. tmpSuffix
// replaces the random part of the temp file's name, so a test can place something at that name first.
// Returns the exit code.
export async function main(argv = process.argv.slice(2), io = {}) {
  const env = io.env ?? process.env;
  const out = io.out ?? ((l) => process.stdout.write(`${l}\n`));
  const err = io.err ?? ((l) => process.stderr.write(`${l}\n`));
  const now = io.now ?? Date.now();
  const o = parseArgs(argv);
  if (o.help) {
    out(HELP);
    return 0;
  }
  if (o.errors.length) {
    for (const e of o.errors) err(`init: ${safeDisplay(e)}`);
    err("Run node scripts/init.mjs --help for the options.");
    return 2;
  }
  if (o.apply && !o.confirmClosed) {
    err("Refusing to --apply without --confirm-closed.");
    err("Claude Code rewrites the mod's store file while it runs, so a write now could be lost or could clash with it.");
    err(`Close Claude Desktop and every Claude Code session first, then run: ${commandFor(o, "--apply", "--confirm-closed")}`);
    if (reuseNote(o)) err(reuseNote(o));
    return 1;
  }
  const configDir = path.resolve(o.claudeDir || env.CLAUDE_CONFIG_DIR || path.join(io.homedir ?? os.homedir(), ".claude"));

  let storeFile = "";
  if (o.store) {
    storeFile = path.resolve(o.store);
    if (!fs.existsSync(storeFile)) {
      err(`The store file ${safeDisplay(storeFile)} does not exist.`);
      return 1;
    }
  } else {
    const found = findStores(configDir);
    if (found.length === 0) {
      err(`No token-usage-hub store found in ${safeDisplay(path.join(configDir, "plugins", "store"))}.`);
      err(`Launch Claude Code once with the token-usage-hub plugin loaded, then re-run: ${commandFor(o)}`);
      if (reuseNote(o)) err(reuseNote(o));
      err("(If your config folder is elsewhere, pass --claude-dir <path> or set CLAUDE_CONFIG_DIR.) Nothing was created or changed.");
      return 1;
    }
    if (found.length > 1) {
      err("More than one token-usage-hub store found:");
      for (const f of found) err(`  ${safeDisplay(f)}`);
      err("Choose one with --store <file>.");
      return 1;
    }
    storeFile = found[0];
  }
  // The store is read and written only as a regular file: a symbolic link in its place is not followed,
  // so a write can never land on the file the link points to.
  const linked = isLink(storeFile);
  if (linked && o.apply) {
    err(`The store file ${safeDisplay(storeFile)} is a symbolic link. The importer writes only a regular store file and does not follow links. Nothing was changed.`);
    err("Pass --store with the file the link points to, if that is the mod's store.");
    return 1;
  }

  let storeText;
  let store;
  try {
    storeText = fs.readFileSync(storeFile, "utf8");
    store = JSON.parse(storeText);
    if (!store || typeof store !== "object" || Array.isArray(store)) throw new Error("not an object");
  } catch (e) {
    err(`The store file ${safeDisplay(storeFile)} could not be read as a store (${safeDisplay(e.message)}). Nothing was changed.`);
    return 1;
  }
  if (!looksLikeStore(storeFile, store)) {
    err(`${safeDisplay(storeFile)} does not look like a token-usage-hub store (its name is not token-usage-hub_<name>.json and it holds no stats keys). Nothing was changed.`);
    return 1;
  }

  if (hasMarker(store) && !o.force) {
    out(`This store already records an import: ${MARKER} is in stats-past. Nothing to do; a second one would count the same history twice.`);
    out("To import again anyway, restore a backup first, or pass --force.");
    return o.apply ? 1 : 0;
  }

  let p;
  try {
    p = await plan({ configDir, storeText, store, now, force: o.force });
  } catch (e) {
    err(`init: ${safeDisplay(e.message)}`);
    return 1;
  }
  if (!fs.existsSync(path.join(configDir, "projects"))) {
    out(`No transcripts folder at ${safeDisplay(path.join(configDir, "projects"))}: nothing to read (check --claude-dir or CLAUDE_CONFIG_DIR).`);
  }
  for (const l of previewLines(p, { storeFile, mode: o.apply ? "apply" : "dry" })) out(l);
  if (p.marker) out("Warning: an earlier import is recorded in this store; the history it holds will be counted again.");

  if (!o.apply) {
    out("");
    if (linked) {
      out("Dry run: nothing written. This store file is a symbolic link, which --apply refuses: pass --store with the file it points to.");
      return 0;
    }
    out("Dry run: nothing written. To write it, close Claude Desktop and every Claude Code session, then run:");
    out(`  ${commandFor(o, "--apply", "--confirm-closed")}`);
    if (reuseNote(o)) out(`  ${reuseNote(o)}`);
    return 0;
  }
  if (Object.keys(p.built.days).length === 0) {
    out("");
    out("Nothing to import: no history is left after the exclusions. Nothing written.");
    return 0;
  }
  // The store is opened once more, and only once: its bytes must be exactly the ones previewed. The backup
  // is written from those bytes, never by opening the store's name again, so a file put in its place
  // meanwhile is never copied.
  let held;
  try {
    held = readStoreOnce(storeFile);
  } catch (e) {
    err(`init: could not read the store again (${safeDisplay(e.message)}). Nothing written.`);
    return 1;
  }
  if (!held.bytes.equals(Buffer.from(storeText, "utf8")) || isLink(storeFile)) {
    err("The store file changed while this ran (is Claude Code still open?). Nothing written; close it and run again.");
    return 1;
  }
  const backup = uniqueBackup(storeFile, now);
  // The temp file sits beside the store under a name nobody can guess beforehand (the process id and 8
  // random bytes), and createNew() makes it: if a file or a link already has that name, it stops and
  // nothing is written through it.
  const tmp = path.join(path.dirname(storeFile), `${path.basename(storeFile)}.init-tmp-${process.pid}-${io.tmpSuffix ?? randomBytes(8).toString("hex")}`);
  let backupCreated = false;
  let backedUp = false;
  let tmpCreated = false;
  try {
    // The backup is created exclusively (a file or link already at its name stops the run), readable and
    // writable by you alone (0600), and holds the verified bytes.
    const bfd = createNew(backup, 0o600);
    backupCreated = true;
    try {
      fs.writeFileSync(bfd, held.bytes);
    } finally {
      fs.closeSync(bfd);
    }
    backedUp = true;
    const fd = createNew(tmp, held.mode);
    tmpCreated = true;
    try {
      fs.writeFileSync(fd, p.nextText);
    } finally {
      fs.closeSync(fd);
    }
    // Renamed over the store: a reader sees the old file or the new one.
    fs.renameSync(tmp, storeFile);
  } catch (e) {
    let left = "";
    try {
      // Only the temp file this run created; whatever already had its name stays, as do the store and the backup.
      if (tmpCreated) fs.unlinkSync(tmp);
    } catch {
      left = ` A leftover ${safeDisplay(tmp)} can be deleted.`;
    }
    if (e.empty) left += ` An empty file may be left at ${safeDisplay(e.empty)} or, if that name is a link, where it points.`;
    if (backupCreated && !backedUp) left += ` An incomplete backup ${safeDisplay(backup)} can be deleted.`;
    err(`init: could not write the store (${safeDisplay(e.message)}). The original is unchanged.${left}${backedUp ? ` A backup was saved: ${safeDisplay(backup)}` : ""}`);
    if (e.code === "EPERM" || e.code === "EBUSY" || e.code === "EACCES") err("The store file is probably open: close Claude Desktop and every Claude Code session, then run it again.");
    return 1;
  }
  out("");
  out(`Backup: ${safeDisplay(backup)}`);
  out(`Written: stats-past in ${safeDisplay(storeFile)}`);
  out("Open Claude Code: the card's Overview, Models and heatmap now include this history.");
  return 0;
}

function invokedDirectly() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(path.resolve(process.argv[1]));
  } catch {
    return fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
  }
}

if (invokedDirectly()) process.exitCode = await main();
