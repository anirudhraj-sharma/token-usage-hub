// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 anirudhraj-sharma
//
// Tests for token-usage-hub, run with `claude plugin test <folder>`. The kit holds the engine's
// $ and an `on` whose hooks stand for the engine beneath the mod; any $ call no hook here
// answers fails the test, so a call the mod must never make (a prompt, a network request, a
// direct compaction) cannot pass unnoticed.

import { expect, mock, test } from "claude-code/testing";
// @ts-ignore: the module is plain JavaScript.
import { modelId, toolText } from "../hooks/token-usage-hub.mjs";

// Monday, December 7, 2026, 13:00 UTC.
const NOW = Date.UTC(2026, 11, 7, 13, 0);
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const SURFACES = ["terminal", "desktop"] as const;
const iso = (ms: number) => new Date(NOW + ms).toISOString();

const LIMITS = [
  // 7 days: 59% used, 4 of 7 days elapsed: a little ahead of time.
  { kind: "seven_day", percentUsed: 59, resetsAt: iso(3 * DAY) },
  // 5 hours: 32% used, 2 of 5 hours elapsed: behind time.
  { kind: "five_hour", percentUsed: 32, resetsAt: iso(3 * HOUR) },
];
const CONTEXT = { tokens: 107_000, window: 1_000_000, percent: 11 };
const WARM = { isWarm: true, expiresAt: NOW + HOUR, ttl: "1h" };
const HIT = { model: "claude-opus-5-5", input_tokens: 300, cache_read_input_tokens: 98_000, cache_creation_input_tokens: 1_700, output_tokens: 500 };
const MSG = { role: "user", text: "hello", toolUses: [] };
const PROPS = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns: 120, scroll: { offset: 0, bodyRows: 40 }, view: {} };

type World = {
  clock: any;
  ran: string[];
  toasts: string[];
  periods: number;
  writes: Record<string, string[]>;
  // Each value written under the "prefs" key, as JSON.
  prefs: string[];
  // While set, the engine's step and compaction wait for it: a turn or a compaction held open.
  gate: Promise<void> | null;
  deletes: string[];
  usage: any;
  model: string;
  sessionId: string;
  agents: any[];
  // The usage the next main or agent request reports; HIT when null.
  stepUsage: any;
};

// The engine beneath the mod: every $ call the mod may make is answered here, and recorded
// where a test looks at it.
function world(on: any, options: { env?: Record<string, string>; store?: Record<string, unknown>; usage?: any } = {}): World {
  const w: World = {
    clock: null,
    ran: [],
    toasts: [],
    periods: 0,
    writes: {},
    prefs: [],
    gate: null,
    deletes: [],
    usage: options.usage ?? { startedAt: NOW, context: CONTEXT, rateLimits: LIMITS, cost: { usd: 4.32 } },
    model: "claude-opus-5-5",
    sessionId: "session-1",
    agents: [],
    stepUsage: null,
  };
  // Outermost, before the mocked clock: one dispatch per minute-long period of a running `every`.
  on("clock.every", { ms: 60_000 }, (_$: any, e: any, next: any) => {
    w.periods++;
    return next(e);
  });
  w.clock = mock.clock(on, { now: NOW });
  // Outermost, before the mocked store: each session's saved turns and stats, and the past
  // stats entry, as JSON, oldest first.
  on("store.set", { key: /^(turns:|stats)/ }, (_$: any, e: any, next: any) => {
    (w.writes[e.key] ??= []).push(JSON.stringify(e.value));
    return next(e);
  });
  on("store.set", { key: /^prefs$/ }, (_$: any, e: any, next: any) => {
    w.prefs.push(JSON.stringify(e.value));
    return next(e);
  });
  on("store.delete", { key: /^(turns:|stats)/ }, (_$: any, e: any, next: any) => {
    w.deletes.push(e.key);
    return next(e);
  });
  mock.store(on, options.store ?? {});
  mock.env(on, options.env ?? {});
  on("session.id", () => ({ value: w.sessionId }));
  on("session.usage", () => ({ value: w.usage }));
  on("session.model", () => ({ value: w.model }));
  on("agent.list", () => ({ value: w.agents }));
  on("command.register", (_$: any, e: any) => ({ value: { command: e.name } }));
  on("ui.toast", (_$: any, e: any) => {
    w.toasts.push(String(e?.text ?? ""));
    return { value: undefined };
  });
  on("session.start", (_$: any, e: any) => ({ cwd: e.cwd ?? "/" }));
  on("session.end", (_$: any, e: any) => ({ sessionId: e.sessionId }));
  on("session.measure", (_$: any, e: any) => ({ changed: e.changed }));
  on("turn.complete", () => ({ text: "engine" }));
  on("turn.step", async function* (_$: any, e: any) {
    if (w.gate) await w.gate;
    return { turnId: e.turnId, index: e.index, answer: "", toolUses: [], stopReason: "end_turn", usage: { ...(w.stepUsage ?? HIT), model: e.model } };
  });
  on("session.compact", async () => {
    if (w.gate) await w.gate;
    return { messages: [MSG], tokensBefore: 107_000, tokensAfter: 20_000 };
  });
  on("command.run", async (_$: any, e: any) => {
    w.ran.push(e.command);
    return { text: "" };
  });
  return w;
}

async function start($: any, surface: "terminal" | "desktop" = "terminal") {
  await $.session.start({ cwd: "/", surface, isInteractive: true });
}

async function step($: any, extra: Record<string, unknown> = {}) {
  const stream = $.turn.step({ turnId: "t", index: 0, model: "claude-opus-5-5", effort: "high", messageCount: 2, ...extra });
  // Read to the end by hand: the generator's own return value is the step's result.
  let r = await stream.next();
  while (!r.done) r = await stream.next();
  return r.value ?? (await stream.result);
}

async function complete($: any, extra: Record<string, unknown> = {}) {
  return $.turn.complete({ answer: "", durationMs: 1, isAborted: false, turnId: "t", reason: "answer", ...extra } as any);
}

async function measure($: any, extra: Record<string, unknown> = {}) {
  return $.session.measure({ context: CONTEXT, rateLimits: LIMITS, changed: ["context", "rateLimits"], ...extra } as any);
}

async function band($: any, surface: "terminal" | "desktop", props: Record<string, unknown> = {}) {
  return $.ui.mount({ plugin: "token-usage-hub", surface, component: "AbovePrompt", props: { ...PROPS, ...props } as any });
}

async function hud($: any, args = "") {
  return $.command.run({ command: "hud", args });
}

// The expanded card, on its Bars tab (the tab is kept for the session).
async function barsTab($: any, surface: "terminal" | "desktop", props: Record<string, unknown> = {}) {
  await hud($, "expand");
  const first = await band($, surface, props);
  await first.press({ key: "tab-bars" });
  await first.unmount();
  return band($, surface, props);
}

// The word inside a desktop control's card Box.
const segText = async (ui: any, key: string) => ((await ui.find({ type: "Box", key: `${key}-seg` })) as any)?.children?.[0];

const texts = async (ui: any) => ((await ui.findAll({ type: "Text" })) as any[]).map((t) => t.text).join("\n");

const THEME_KEYS = new Set(["text", "inverseText", "inactive", "subtle", "suggestion", "remember", "success", "error", "warning", "merged", "claude", "permission", "planMode", "autoAccept"]);
// A translucent tint, as the desktop pills take.
const TINT = /^rgba\(\d{1,3},\d{1,3},\d{1,3},0?\.\d+\)$/;

// Every picture the band drew: a whole SVG document with its alt text, and nothing in it that
// reaches out (no script, no link, no embedded page or image).
async function pictures(ui: any) {
  const all = (await ui.findAll({ type: "Svg" })) as any[];
  for (const s of all) {
    expect(typeof s.props.alt).toBe("string");
    expect(s.props.alt.length).toBeGreaterThan(0);
    expect(s.props.source.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(s.props.source.endsWith("</svg>")).toBe(true);
    expect(/<script|<foreignObject|<image|<a[\s>]|\son[a-z]+=|href=|https?:\/\/(?!www\.w3\.org\/2000\/svg")/i.test(s.props.source)).toBe(false);
  }
  return all;
}

// ---------- Drawing ----------

for (const surface of SURFACES) {
  test(`collapsed row on ${surface}: one line, a toggle, no Compact`, async ($, on) => {
    world(on);
    await start($, surface);
    await measure($);
    const ui = await band($, surface);
    const all = await texts(ui);
    expect(all).toMatch(/107k/);
    expect(all).toMatch(/32%/);
    expect(all).toMatch(/59%/);
    expect(all).toMatch(/↻/);
    const toggle = await ui.find({ type: "Button", key: "toggle" });
    expect(toggle?.props.label).toBe("▲");
    expect(await ui.find({ type: "Button", key: "compact" })).toBeUndefined();
    await ui.unmount();
  });

  test(`expanded card on ${surface}: every section, theme colours only`, async ($, on) => {
    const w = world(on);
    w.usage = { ...w.usage, promptCache: WARM };
    await start($, surface);
    await measure($, { promptCache: WARM });
    await step($);
    await complete($);
    const ui = await band($, surface);
    await ui.press({ key: "toggle" });
    const all = await texts(ui);
    for (const word of ["Total tokens", "Messages", "Sessions", "Active days", "Peak hour", "Favorite model"]) expect(all).toContain(word);
    // The switches live in the Bars tab now: none under the stats.
    expect(all).not.toContain("Visible bars:");
    expect(await ui.find({ type: "Button", key: "pill-cost" })).toBeUndefined();
    const labels = ((await ui.findAll({ type: "Button" })) as any[]).map((b) => b.props.label);
    for (const word of ["Overview", "Models", "Bars", "All", "30d", "7d"]) expect(labels).toContain(word);
    expect(labels).not.toContain("Compact");
    expect(await ui.find({ type: "Button", key: "compact" })).toBeUndefined();
    expect(await ui.find({ type: "Box", key: "compact-chip" })).toBeUndefined();
    expect(await texts(ui)).not.toMatch(/Compact/);
    expect((await ui.find({ type: "Button", key: "toggle" }))?.props.label).toBe("▼");
    // Words take theme colours on every surface; boxes too, but for the desktop app's pill
    // frames, which take translucent tints that read on any background.
    for (const node of (await ui.findAll({ type: "Text" })) as any[]) if (node.props?.color !== undefined) expect(THEME_KEYS.has(node.props.color)).toBe(true);
    for (const node of (await ui.findAll({ type: "Box" })) as any[]) {
      for (const prop of ["backgroundColor", "borderColor"]) {
        const value = node.props?.[prop];
        if (value !== undefined) expect(THEME_KEYS.has(value) || (surface === "desktop" && TINT.test(value))).toBe(true);
      }
    }
    // No Button has a hotkey or takes the focus by itself.
    for (const b of (await ui.findAll({ type: "Button" })) as any[]) {
      expect(b.props.hotkey).toBeUndefined();
      expect(b.props.autoFocus).toBeUndefined();
    }
    await ui.unmount();
  });
}

// ---------- The desktop app: pills and capsule bars ----------

// Two prompts (the micro-bars need two readings), a warm cache, a cost that grew.
async function busyDay($: any, w: World) {
  w.usage = { ...w.usage, promptCache: WARM };
  await start($, "desktop");
  await measure($, { promptCache: WARM });
  await step($);
  await complete($);
  w.usage = { ...w.usage, context: { tokens: 112_300, window: 1_000_000, percent: 11 }, cost: { usd: 4.5 } };
  await step($);
  await complete($);
}

test("desktop band: every pill drawn as pictures, with its hover card and the ▲ pill", async ($, on) => {
  const w = world(on);
  await busyDay($, w);
  const ui = await band($, "desktop");
  // The drawing itself, not the plain fallback line (which has no button and no picture).
  const toggle = await ui.find({ type: "Button", key: "toggle" });
  expect(toggle?.props.label).toBe("▲");
  expect(await ui.find({ type: "Box", key: "tog" })).toBeDefined();
  const svgs = await pictures(ui);
  const alts = svgs.map((s) => s.props.alt);
  // Weather icon, micro-bars, two gauges, their icons, clocks, bolt, coin, shield, spark.
  expect(alts).toContain("Clear · 11% of 1M");
  expect(alts).toContain("Tokens added by the last 1 prompts");
  for (const alt of ["5-hour limit", "7-day limit", "Prompt cache", "Session cost", "Savings", "Model and effort"]) expect(alts).toContain(alt);
  // No subagent yet: no robot.
  expect(alts).not.toContain("Agents");
  for (const label of ["5h: 32% used", "7d: 59% used"]) {
    const gauge = svgs.find((s) => s.props.alt === label);
    expect(gauge).toBeDefined();
    // A capsule (rounded ends, 8 px tall) with the hatched gap between use and elapsed time.
    expect(gauge.props.source).toContain('rx="4" ry="4"');
    expect(gauge.props.source).toContain('patternTransform="rotate(45)"');
    expect(gauge.props.source).toContain("rgba(127,127,127,0.2)");
  }
  // One pill per block, each tinted, each with a hover card hidden until the pointer is on it.
  for (const key of ["context", "gauge-five_hour", "gauge-seven_day", "cache", "cost", "saved", "models"]) {
    const pill = await ui.find({ type: "Box", key });
    expect(pill).toBeDefined();
    expect(TINT.test(pill.props.backgroundColor)).toBe(true);
    expect(TINT.test(pill.props.borderColor)).toBe(true);
    expect(pill.props.borderStyle).toBe("round");
  }
  expect(await ui.find({ type: "Box", key: "agents" })).toBeUndefined();
  // The kit does not report a Box's hover style (the surface applies it); what it reports is the
  // card itself: placed above the pill, hidden until the pointer reveals it.
  const cards = ((await ui.findAll({ type: "Box" })) as any[]).filter((b) => b.props.display === "none" && b.props.position === "absolute" && b.props.bottom === 1);
  expect(cards.length).toBe(7);
  for (const card of cards) expect(card.props).toMatchObject({ borderStyle: "round", borderColor: "subtle", backgroundColor: "background" });
  const all = await texts(ui);
  // Context: tokens and the last prompt's change.
  expect(all).toContain("112k");
  expect(all).toContain("▲ +5.3k");
  // Cache: the hit share and the time left; at 120 columns this session's words fit in full.
  expect(await pillAt(ui, "cache")).toBe("cache 98% · 1h00");
  // Cost: the session's total and the last prompt's share of it.
  expect(all).toContain("≈ $4.50");
  expect(all).toContain("+$0.18");
  // The countdown ticks while the cache is warm: time left and clock time.
  expect(await pillAt(ui, "gauge-five_hour")).toMatch(/^5h 32% · \dh\d\d → \d\d:\d\d$/);
  // Hover cards carry the detail; while the countdown ticks, the time left too.
  expect(all).toMatch(/Resets at \d\d:\d\d \(\dh\d\d\)/);
  expect(all).toContain("read from cache: last 98%");
  expect(all).toContain("No subagents yet");
  // Words in theme colours; boxes in theme keys or tints (a hover card: the app's background).
  for (const node of (await ui.findAll({ type: "Text" })) as any[]) if (node.props?.color !== undefined) expect(THEME_KEYS.has(node.props.color)).toBe(true);
  for (const node of (await ui.findAll({ type: "Box" })) as any[]) {
    for (const prop of ["backgroundColor", "borderColor"]) {
      const value = node.props?.[prop];
      if (value !== undefined) expect(THEME_KEYS.has(value) || TINT.test(value) || value === "background").toBe(true);
    }
  }
  expect(await ui.find({ type: "Button", key: "compact" })).toBeUndefined();
  await ui.unmount();
});

// ---------- The desktop band at three widths ----------

// The words a pill shows, without its hidden hover card.
function pillWords(node: any): string[] {
  const out: string[] = [];
  const strings = (n: any): string => (n?.children ?? []).map((c: any) => (typeof c === "string" ? c : strings(c))).join("");
  for (const child of node?.children ?? []) {
    if (typeof child === "string" || !child) continue;
    if (child.type === "Box" && child.props?.display === "none") continue;
    if (child.type === "Text") out.push(strings(child));
    else out.push(...pillWords(child));
  }
  return out.filter((s) => s.length > 0);
}

async function pillAt(ui: any, key: string) {
  return pillWords(await ui.find({ type: "Box", key })).join(" ");
}

// The layout's shape: each line's pills (and the ▲) by key, top line first.
// A line is its pills' own box ("row1p") and, on the line that ends with it, the ▲ ("tog").
async function rowsOf(ui: any) {
  const rows = ((await ui.findAll({ type: "Box" })) as any[]).filter((b) => /^row\d$/.test(b.key ?? "")).sort((a, b) => a.key.localeCompare(b.key));
  const keyOf = (c: any) => c.key ?? c.props?.key;
  return rows.map((r) =>
    r.children
      .filter((c: any) => c && typeof c === "object")
      .flatMap((c: any) => (/^row\dp$/.test(keyOf(c) ?? "") ? c.children.filter((p: any) => p && typeof p === "object").map(keyOf) : [keyOf(c)])),
  );
}

const TOP = ["context", "gauge-five_hour", "gauge-seven_day"];
const BOTTOM = ["cache", "cost", "saved", "models", "tog"];

// A running Haiku subagent beside the main thread's two prompts.
async function busyTeam($: any, w: World) {
  w.agents = [{ id: "a1", status: "running", description: "scan the repo", type: "general-purpose" }];
  await busyDay($, w);
  await step($, { agentId: "a1", model: "claude-haiku-5-5", effort: "medium" });
}

test("desktop band, 200 columns: three pills on top, four below, every one in full, the pills filling each line", async ($, on) => {
  const w = world(on);
  await busyDay($, w);
  const ui = await band($, "desktop", { bodyColumns: 200 });
  expect(await rowsOf(ui)).toEqual([TOP, BOTTOM]);
  expect(await pillAt(ui, "gauge-five_hour")).toMatch(/\dh\d\d → \d\d:\d\d/);
  expect(await pillAt(ui, "cache")).toMatch(/^cache 98% · 1h00$/);
  expect(await pillAt(ui, "cost")).toBe("≈ $4.50 · +$0.18");
  expect(await pillAt(ui, "saved")).toMatch(/^Saved ≈ \$0\.\d\d$/);
  expect(await pillAt(ui, "models")).toBe("Opus 5.5 · high");
  expect(await pillAt(ui, "context")).toContain("▲ +5.3k");
  expect(((await pictures(ui)) as any[]).find((s) => s.props.alt === "5h: 32% used")?.props.width).toBe(56);
  // No wide empty gaps: on a line of three pills or more each pill grows, its words centred, so the
  // pills fill the line edge to edge, the same "xs" gap (8 px) between them.
  for (const key of [...TOP, ...BOTTOM.slice(0, -1)]) expect((await ui.find({ type: "Box", key }))?.props).toMatchObject({ flexGrow: 1, flexShrink: 0, justifyContent: "center" });
  // A line never wraps: its pills' own box cuts, never the ▲ beside it.
  for (const key of ["row1", "row2"]) expect((await ui.find({ type: "Box", key }))?.props).toMatchObject({ flexDirection: "row", flexWrap: "nowrap", columnGap: "xs" });
  for (const key of ["row1p", "row2p"]) {
    const props = (await ui.find({ type: "Box", key }))?.props;
    expect(props).toMatchObject({ flexDirection: "row", flexWrap: "nowrap", justifyContent: "flex-start", columnGap: "xs", overflow: "hidden", minWidth: 0, flexGrow: 1 });
  }
  await ui.unmount();
});

test("desktop band, 100 columns: the usual words on two lines, the room left over for the 5-hour clock time", async ($, on) => {
  const w = world(on);
  await busyTeam($, w);
  const ui = await band($, "desktop", { bodyColumns: 100 });
  expect(await rowsOf(ui)).toEqual([TOP, BOTTOM]);
  expect(await pillAt(ui, "gauge-five_hour")).toMatch(/^5h 32% · \dh\d\d → \d\d:\d\d$/);
  expect(await pillAt(ui, "gauge-seven_day")).toMatch(/^7d 59% · ⚠ (Sun|Mon|Tue|Wed|Thu|Fri|Sat)$/);
  expect(await pillAt(ui, "context")).not.toContain("+5.3k");
  expect(await pillAt(ui, "cache")).toBe("98% · 1h00");
  expect(await pillAt(ui, "cost")).toBe("≈ $4.5 · +$0.18");
  expect(await pillAt(ui, "saved")).toMatch(/^Saved ≈ \$0\.\d\d$/);
  expect(await pillAt(ui, "models")).toBe("Opus 5.5 · high · 1");
  // Both gauges as long as each other, though the 5-hour pill has richer words.
  const gauges = ((await pictures(ui)) as any[]).filter((s) => /^(5h|7d): /.test(s.props.alt)).map((s) => s.props.width);
  expect(gauges).toEqual([44, 44]);
  expect((await pictures(ui)).map((s: any) => s.props.alt)).toContain("Agents");
  await ui.unmount();
});

test("desktop band, 120 columns: each line takes richer words on its own", async ($, on) => {
  const w = world(on);
  await busyTeam($, w);
  const ui = await band($, "desktop", { bodyColumns: 120 });
  expect(await rowsOf(ui)).toEqual([TOP, BOTTOM]);
  // The top line fits in full; the bottom one, with the subagent's words, all but its last step.
  expect(await pillAt(ui, "context")).toContain("▲ +5.3k");
  expect(await pillAt(ui, "gauge-five_hour")).toMatch(/→ \d\d:\d\d$/);
  expect(await pillAt(ui, "cache")).toBe("cache 98% · 1h00");
  expect(await pillAt(ui, "cost")).toBe("≈ $4.50 · +$0.18");
  expect(await pillAt(ui, "models")).toBe("Opus 5.5 · high · 1");
  await ui.unmount();
});

test("desktop band, 72 and 60 columns: the same two lines in fewer words, full detail in the cards", async ($, on) => {
  const w = world(on);
  await busyDay($, w);
  await w.clock.advance(6 * MIN);
  // Tighter: no labels, no ≈, the run-out day in one word.
  let ui = await band($, "desktop", { bodyColumns: 72 });
  expect(await rowsOf(ui)).toEqual([TOP, BOTTOM]);
  expect(await pillAt(ui, "gauge-five_hour")).toBe("32% · 2h54");
  expect(await pillAt(ui, "gauge-seven_day")).toMatch(/^59% · ⚠ (Sun|Mon|Tue|Wed|Thu|Fri|Sat)$/);
  expect(((await pictures(ui)) as any[]).find((s) => s.props.alt === "5h: 32% used")?.props.width).toBe(36);
  await ui.unmount();
  // Barest: the numbers alone, still two lines, every pill kept.
  ui = await band($, "desktop", { bodyColumns: 60 });
  expect(await rowsOf(ui)).toEqual([TOP, BOTTOM]);
  const fiveHour = await pillAt(ui, "gauge-five_hour");
  expect(fiveHour).toBe("32%");
  expect(fiveHour).not.toContain("→");
  expect(await pillAt(ui, "cache")).toBe("54m");
  expect(await pillAt(ui, "cost")).toBe("$4.5");
  expect(await pillAt(ui, "saved")).toMatch(/^Saved \$0\.\d\d$/);
  expect(await pillAt(ui, "models")).toBe("Opus");
  expect(await pillAt(ui, "gauge-seven_day")).toBe("59% ⚠");
  expect(await pillAt(ui, "context")).not.toContain("+5.3k");
  expect(((await pictures(ui)) as any[]).find((s) => s.props.alt === "5h: 32% used")?.props.width).toBe(28);
  // The hover cards keep everything the pills dropped.
  const all = await texts(ui);
  expect(all).toMatch(/Resets at \d\d:\d\d \(2h54\)/);
  expect(all).toContain("Prompt cache · 54 min left");
  expect(all).toContain("▲ +5.3k");
  expect(all).toMatch(/runs out \w+ \w+ around/);
  expect(all).toMatch(/Saved this session: ≈ \$0\.\d\d/);
  await ui.unmount();
});

test("desktop card: the 26-week heatmap keeps its size at every width, beside the tiles or below them", async ($, on) => {
  const w = world(on);
  await busyDay($, w);
  await hud($, "expand");
  for (const columns of [60, 90, 130]) {
    const ui = await band($, "desktop", { bodyColumns: columns });
    const heat = ((await pictures(ui)) as any[]).find((s) => /^Activity over the last 26 weeks/.test(s.props.alt));
    // 26 columns of 9 px squares 2 px apart; 7 rows: 75 px, the two rows of tiles' height.
    expect(heat?.props.width).toBe(284);
    expect(heat?.props.height).toBe(75);
    expect(heat.props.source).toContain('rx="2"');
    // One active day today, in the strongest blue; the empty days in translucent grey.
    expect(heat.props.alt).toBe("Activity over the last 26 weeks: 1 active days");
    expect(heat.props.source).toContain('fill="#2e87fb"');
    expect(heat.props.source).toContain('fill="rgba(128,128,128,0.14)"');
    // The tiles and the heatmap share a row that wraps: the heatmap goes below when narrow.
    expect((await ui.find({ type: "Box", key: "overview" }))?.props).toMatchObject({ flexDirection: "row", flexWrap: "wrap" });
    // The switches are in the Bars tab, not under the stats.
    expect(await ui.find({ type: "Box", key: "pills" })).toBeUndefined();
    await ui.unmount();
  }
});

test("desktop band: a clock time instead of a countdown while nothing ticks", async ($, on) => {
  world(on);
  await start($, "desktop");
  await measure($);
  const ui = await band($, "desktop");
  const all = await texts(ui);
  expect(all).toMatch(/↻ \d\d:\d\d/);
  expect(all).not.toMatch(/\dh\d\d → /);
  expect(all).toMatch(/cache\n—/);
  // A hover runs no hook: the cards keep clock times too, never a time left that would go stale.
  expect(all).toMatch(/Resets at \d\d:\d\d/);
  expect(all).not.toMatch(/Resets at \d\d:\d\d \(/);
  await ui.unmount();
});

test("desktop band: an expired cache in red with the way out, a /model switch in amber", async ($, on) => {
  const w = world(on);
  await busyDay($, w);
  w.model = "claude-sonnet-5-5";
  let ui = await band($, "desktop");
  let pill = await ui.find({ type: "Box", key: "cache" });
  expect(pill.props.backgroundColor).toBe("rgba(217,150,43,0.14)");
  expect(await texts(ui)).toMatch(/model changed/);
  expect(await texts(ui)).toContain("Model changed (Opus 5.5 → Sonnet 5.5)");
  await ui.unmount();
  w.model = "claude-opus-5-5";
  w.usage = { ...w.usage, context: { tokens: 150_000, window: 1_000_000, percent: 15 }, promptCache: { isWarm: false, expiresAt: NOW + HOUR, ttl: "1h" } };
  await measure($, { context: { tokens: 150_000, window: 1_000_000, percent: 15 }, promptCache: { isWarm: false, expiresAt: NOW + HOUR, ttl: "1h" } });
  await w.clock.advance(2 * HOUR);
  ui = await band($, "desktop");
  pill = await ui.find({ type: "Box", key: "cache" });
  expect(pill.props.backgroundColor).toBe("rgba(214,69,69,0.12)");
  const value = await ui.find({ type: "Text", text: "expired" });
  expect(value?.props.color).toBe("error");
  expect(await texts(ui)).toMatch(/expired\n·\n\/compact/);
  await ui.unmount();
});

test("desktop band: the 7-day pace projection, and the day budget when the week is alone", async ($, on) => {
  const week = [{ kind: "seven_day", percentUsed: 30, resetsAt: iso(3 * DAY) }];
  world(on, { usage: { startedAt: NOW, context: CONTEXT, rateLimits: week } });
  await start($, "desktop");
  await measure($, { rateLimits: week });
  const ui = await band($, "desktop");
  const all = await texts(ui);
  expect(all).toMatch(/→ 5\d% (Sun|Mon|Tue|Wed|Thu|Fri|Sat)/);
  expect(await ui.find({ type: "Box", key: "day" })).toBeDefined();
  expect(all).toContain("a day");
  // Nothing ticks here: the cards name the reset's date and time, not a time left.
  expect(all).toMatch(/% left: .* a day until the reset on/);
  expect(all).not.toMatch(/left for \d/);
  expect(all).not.toMatch(/, in \d/);
  const gauge = ((await pictures(ui)) as any[]).find((s) => s.props.alt === "7d: 30% used");
  // Twice as long when the weekly limit is alone.
  expect(gauge?.props.width).toBe(112);
  await ui.unmount();
});

test("desktop card: no border of its own, a header of slim segments in two tracks, six flat tiles and the book line; no Compact", async ($, on) => {
  const w = world(on);
  await busyDay($, w);
  await hud($, "expand");
  const ui = await band($, "desktop");
  expect((await ui.find({ type: "Button", key: "toggle" }))?.props.label).toBe("▼");
  // The app frames the band: the card draws no border of its own.
  const card = ((await ui.findAll({ type: "Box" })) as any[]).find((b) => b.props.paddingY === "xs" && b.props.gap === "sm");
  expect(card?.props).toMatchObject({ paddingX: 1, paddingY: "xs", gap: "sm" });
  expect(card?.props.borderStyle).toBeUndefined();
  // Tabs left, ranges and the ▼ right, each group on its own soft track; no Compact anywhere.
  expect(JSON.stringify(await ui.find({ type: "Box", key: "head" }))).not.toMatch(/ompact/);
  for (const key of ["tabs-track", "range-track"]) expect((await ui.find({ type: "Box", key }))?.props).toMatchObject({ backgroundColor: "rgba(128,128,128,0.08)", flexDirection: "row" });
  expect((await ui.find({ type: "Box", key: "tabs-track" }))?.props.borderStyle).toBeUndefined();
  // Two prompts, two replies; one session, one day; two requests of 100.5k tokens on Opus.
  const tile = async (key: string) => JSON.stringify(await ui.find({ type: "Box", key: `tile-${key}` }));
  expect(await tile("tokens")).toContain("201k ≈ $");
  expect(await tile("messages")).toContain('"4"');
  expect(await tile("sessions")).toContain('"1"');
  expect(await tile("active")).toContain('"1"');
  expect(await tile("favorite")).toContain("Opus 5.5");
  const hour = new Date(NOW).getHours();
  expect(await tile("peak")).toContain(`${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? "AM" : "PM"}`);
  for (const key of ["tile-tokens", "tile-peak"]) expect((await ui.find({ type: "Box", key }))?.props).toMatchObject({ borderColor: "rgba(128,128,128,0.15)", backgroundColor: "rgba(128,128,128,0.08)", paddingY: 0 });
  // The active tab and range on a raised segment (0.18) with bold text; the others no fill, dim.
  for (const [key, active] of [["tab-overview", true], ["tab-models", false], ["tab-bars", false], ["range-all", true], ["range-30", false], ["range-7", false]] as const) {
    const box = await ui.find({ type: "Box", key: `${key}-seg` });
    expect(box?.props.backgroundColor).toBe(active ? "rgba(128,128,128,0.18)" : "rgba(128,128,128,0.0)");
    expect(box?.props.paddingY).toBe(0);
    expect(box?.props.borderStyle).toBeUndefined();
    const text = (await segText(ui, key))?.props;
    expect(text?.dimColor).toBe(active ? undefined : true);
    expect(text?.bold).toBe(active ? true : undefined);
  }
  expect(JSON.stringify(await ui.find({ type: "Box", key: "head" }))).not.toContain("│");
  expect(await texts(ui)).toMatch(/You've used ~\d+× more tokens than|So far, about \d+% of the tokens in/);
  // The stats alone under the header: the switches are in the Bars tab.
  const last = ((await ui.findAll({ type: "Box" })) as any[]).filter((b) => ["head", "overview", "pills", "models", "bars"].includes(b.key ?? b.props?.key));
  expect(last.map((b) => b.key ?? b.props?.key)).toEqual(["head", "overview"]);
  expect(await ui.find({ type: "Button", key: "compact" })).toBeUndefined();
  await w.clock.advance(1);
  expect(w.ran).toEqual([]);
  await ui.unmount();
});

test("desktop card: the Models tab lists each model's tokens and cost, subagents included; the ranges switch", async ($, on) => {
  const w = world(on);
  w.agents = [{ id: "a1", status: "running", description: "scan the repo", type: "general-purpose" }];
  await busyDay($, w);
  await step($, { agentId: "a1", model: "claude-haiku-5-5", effort: "medium" });
  await hud($, "expand");
  let ui = await band($, "desktop");
  await ui.press({ key: "tab-models" });
  await ui.unmount();
  ui = await band($, "desktop");
  const all = await texts(ui);
  for (const word of ["Model", "Input", "Output", "Cache read", "Cache write", "≈ Cost", "Opus 5.5", "Haiku 5.5"]) expect(all).toContain(word);
  expect(all).toMatch(/Total spent ≈ \$\d+\.\d\d · saved ≈ \$\d+\.\d\d by the prompt cache/);
  expect(await ui.find({ type: "Box", key: "tiles" })).toBeUndefined();
  await ui.press({ key: "range-7" });
  await ui.unmount();
  ui = await band($, "desktop");
  expect((await ui.find({ type: "Box", key: "range-7-seg" }))?.props.backgroundColor).toBe("rgba(128,128,128,0.18)");
  expect((await ui.find({ type: "Box", key: "range-all-seg" }))?.props.backgroundColor).toBe("rgba(128,128,128,0.0)");
  expect((await segText(ui, "range-all"))?.props?.dimColor).toBe(true);
  // No agent's task description in the card.
  expect(await texts(ui)).not.toContain("scan the repo");
  await ui.unmount();
});

test("the store keeps numbers and labels only: no agent's task description, no prompt or answer text", async ($, on) => {
  const w = world(on);
  w.agents = [{ id: "a1", status: "running", description: "scan the secret-project repo", type: "general-purpose" }];
  await busyDay($, w);
  await step($, { agentId: "a1", model: "claude-haiku-5-5", effort: "medium" });
  await complete($, { agentId: "a1", answer: "the answer text" });
  await complete($, { answer: "the main answer text" });
  const saved = Object.values(w.writes).flat();
  expect(saved.length).toBeGreaterThan(0);
  const last = JSON.parse(w.writes["turns:session-1"].at(-1) as string);
  expect(last.team.a1.model).toBe("claude-haiku-5-5");
  for (const json of saved) {
    expect(json).not.toContain("secret-project");
    expect(json).not.toContain("answer text");
  }
});

// ---------- Saved, Models, and the pills' switches ----------

test("Saved pill: a dash until something is saved, then cache and delegation savings apart in its card", async ($, on) => {
  const w = world(on);
  await start($, "desktop");
  await measure($);
  let ui = await band($, "desktop", { bodyColumns: 130 });
  let pill = await ui.find({ type: "Box", key: "saved" });
  expect(pill.props.backgroundColor).toBe("rgba(16,163,127,0.11)");
  expect(await pillAt(ui, "saved")).toBe("Saved —");
  expect((await ui.find({ type: "Text", text: "—" }))?.props.dimColor).toBe(true);
  expect(await texts(ui)).toContain("Nothing saved yet");
  await ui.unmount();
  await busyTeam($, w);
  // The word at every width: tight, no ≈; with room, the ≈.
  ui = await band($, "desktop", { bodyColumns: 80 });
  expect(await pillAt(ui, "saved")).toMatch(/^Saved \$\d+\.\d\d$/);
  await ui.unmount();
  ui = await band($, "desktop", { bodyColumns: 130 });
  expect(await pillAt(ui, "saved")).toMatch(/^Saved ≈ \$\d+\.\d\d$/);
  const all = await texts(ui);
  expect(all).toMatch(/Saved this session: ≈ \$\d+\.\d\d/);
  expect(all).toMatch(/Prompt cache: ≈ \$\d+\.\d\d/);
  // The Haiku subagent cost less than the same work on Opus.
  expect(all).toMatch(/Subagent delegation: ≈ \$\d+\.\d\d/);
  expect(all).toContain("compared with running the subagents on Opus 5.5");
  await ui.unmount();
});

test("Models pill: the model and effort, then the subagents; amber when a /model switch rewrites the cache", async ($, on) => {
  const w = world(on);
  await busyTeam($, w);
  let ui = await band($, "desktop", { bodyColumns: 100 });
  expect(await pillAt(ui, "models")).toBe("Opus 5.5 · high · 1");
  expect((await pictures(ui)).map((s: any) => s.props.alt)).toContain("Agents");
  await ui.unmount();
  ui = await band($, "desktop", { bodyColumns: 200 });
  expect(await pillAt(ui, "models")).toBe("Opus 5.5 · high · 1 running · 1");
  let pill = await ui.find({ type: "Box", key: "models" });
  expect(pill.props.backgroundColor).toBe("rgba(196,80,127,0.11)");
  // Its card: the main thread's model, effort and token mix, then every subagent model.
  let all = await texts(ui);
  expect(all).toContain("Session · Opus 5.5 · effort high · 2 requests");
  expect(all).toMatch(/in \d+ · out \d+(\.\d)?k? · cache read \d+k · cache write/);
  expect(all).toContain("Agents in this thread: 1 (1 running)");
  expect(all).toMatch(/Haiku 5\.5 · 1 agent/);
  expect(all).toMatch(/effort medium ×1/);
  expect(all).toMatch(/Delegating: ≈ \$\d+\.\d\d saved compared with Opus 5\.5/);
  await ui.unmount();
  // The subagent is done: the family that did the work.
  w.agents = [{ id: "a1", status: "completed", description: "scan the repo", type: "general-purpose" }];
  await complete($, { agentId: "a1" });
  ui = await band($, "desktop", { bodyColumns: 200 });
  expect(await pillAt(ui, "models")).toBe("Opus 5.5 · high · 1 Haiku");
  await ui.unmount();
  // A /model switch while the cache is warm: amber, the new model named, the rewrite in the card.
  w.model = "claude-sonnet-5-5";
  ui = await band($, "desktop", { bodyColumns: 130 });
  pill = await ui.find({ type: "Box", key: "models" });
  expect(pill.props.backgroundColor).toBe("rgba(217,150,43,0.14)");
  const name = ((await ui.findAll({ type: "Text" })) as any[]).filter((t) => t.text === "Sonnet 5.5");
  expect(name.length).toBe(1);
  expect(name[0].props.color).toBe("warning");
  all = await texts(ui);
  expect(all).toContain("Model changed (Opus 5.5 → Sonnet 5.5)");
  await ui.unmount();
});

// The WCAG contrast of an icon's colour on its pill's tint laid over one of the app's backgrounds.
function contrastOn(color: string, tint: string, back: string) {
  const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [r, g, b, a] = (tint.match(/[\d.]+/g) as string[]).map(Number);
  const bg = hex(back).map((v, i) => [r, g, b][i] * a + v * (1 - a));
  const lum = (c: number[]) =>
    c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const [hi, lo] = [lum(hex(color)), lum(bg)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("every pill's icon, the Models hub too, keeps 3:1 contrast on dark and light backgrounds", async ($, on) => {
  const w = world(on);
  await busyTeam($, w);
  // The second model is a /model switch: the Models and cache pills turn amber.
  for (const model of ["claude-opus-5-5", "claude-sonnet-5-5"]) {
    w.model = model;
    const ui = await band($, "desktop", { bodyColumns: 200 });
    for (const key of [...TOP, ...BOTTOM.slice(0, -1)]) {
      const pill = await ui.find({ type: "Box", key });
      const icon = pill.children.find((c: any) => c?.type === "Svg");
      const color = icon.props.source.match(/(?:stroke|fill)="(#[0-9a-f]{6})"/)[1];
      for (const back of ["#262624", "#1f1e1d", "#faf9f5", "#ffffff"]) expect(contrastOn(color, pill.props.backgroundColor, back)).toBeGreaterThanOrEqual(3);
    }
    // The Models icon: a hub of four circles and its links, 14 px, the same 2-unit stroke as the
    // other icons, pure vector (pictures() also rules out scripts, links and outside images).
    const hub = ((await pictures(ui)) as any[]).find((s) => s.props.alt === "Model and effort");
    expect(hub.props).toMatchObject({ width: 14, height: 14 });
    expect(hub.props.source.match(/<circle /g)?.length).toBe(4);
    expect(hub.props.source).toContain('stroke-width="2"');
    expect(hub.props.source).not.toMatch(/<text|<use|url\(/);
    expect(hub.props.source).toContain(model === "claude-opus-5-5" ? "#c75885" : "#b07920");
    await ui.unmount();
  }
});

test("the card's Bars tab switches a pill at once, and the store keeps seven booleans", async ($, on) => {
  const w = world(on);
  await busyDay($, w);
  const ui = await barsTab($, "desktop", { bodyColumns: 130 });
  for (const [key, label] of [["pill-context", "✓ Context"], ["pill-fiveHour", "✓ 5h"], ["pill-sevenDay", "✓ 7d"], ["pill-cache", "✓ Cache"], ["pill-cost", "✓ Cost"], ["pill-saved", "✓ Saved"], ["pill-models", "✓ Models"]]) {
    const b = await ui.find({ type: "Button", key });
    expect(b?.props.label).toBe(label);
    expect(b?.props.plain).toBe(true);
    expect(b?.props.hotkey).toBeUndefined();
    // On: a soft blue fill and edge on the card's own Box, bright text; the button itself has no frame.
    expect((await ui.find({ type: "Box", key: `${key}-seg` }))?.props).toMatchObject({ backgroundColor: "rgba(59,130,246,0.14)", borderColor: "rgba(59,130,246,0.38)", paddingY: 0 });
    expect((await segText(ui, key))?.props?.dimColor).toBeUndefined();
  }
  expect(await texts(ui)).toContain("Visible bars:");
  await ui.press({ key: "pill-cost" });
  // Redrawn in place, no reload: the switch reads off, dim.
  const off = await ui.find({ type: "Button", key: "pill-cost" });
  expect(off?.props.label).toBe("Cost");
  expect(off?.props.plain).toBe(true);
  // Its chip: a soft blue fill when on, a faint ghost outline when off, on the card's own Box.
  expect((await segText(ui, "pill-cost"))?.props?.dimColor).toBe(true);
  expect((await ui.find({ type: "Box", key: "pill-cost-seg" }))?.props).toMatchObject({ backgroundColor: "rgba(128,128,128,0.0)", borderColor: "rgba(128,128,128,0.22)" });
  expect((await ui.find({ type: "Box", key: "pill-cache-seg" }))?.props.backgroundColor).toBe("rgba(59,130,246,0.14)");
  // Collapsed, the band has lost the cost pill and kept the rest: six on, the two rows of v1.0.0.
  await ui.press({ key: "toggle" });
  expect(await rowsOf(ui)).toEqual([TOP, ["cache", "saved", "models", "tog"]]);
  await ui.unmount();
  // Seven booleans, nothing else.
  expect(w.prefs.length).toBe(1);
  const saved = JSON.parse(w.prefs[0]);
  expect(saved).toEqual({ context: true, fiveHour: true, sevenDay: true, cache: true, cost: false, saved: true, models: true });
  for (const value of Object.values(saved)) expect(typeof value).toBe("boolean");
});

test("/hud toggle hides and shows a pill; its answer is for the person alone", async ($, on) => {
  const w = world(on);
  await busyDay($, w);
  const hidden = await hud($, "toggle saved");
  expect(hidden.isTextDisplayOnly).toBe(true);
  expect(hidden.context).toBeUndefined();
  expect(hidden.text).toBe("Saved pill hidden. /hud toggle saved shows it again.");
  let ui = await band($, "desktop", { bodyColumns: 130 });
  expect(await ui.find({ type: "Box", key: "saved" })).toBeUndefined();
  await ui.unmount();
  const shown = await hud($, "toggle saved");
  expect(shown.text).toBe("Saved pill shown.");
  ui = await band($, "desktop", { bodyColumns: 130 });
  expect(await ui.find({ type: "Box", key: "saved" })).toBeDefined();
  await ui.unmount();
  // Another word for the same pill; a name it does not know answers with the usage.
  expect((await hud($, "toggle agents")).text).toBe("Models pill hidden. /hud toggle models shows it again.");
  expect((await hud($, "toggle model")).text).toBe("Models pill shown.");
  expect((await hud($, "toggle savings")).text).toBe("Saved pill hidden. /hud toggle saved shows it again.");
  for (const bad of ["toggle", "toggle everything", "toggle __proto__", "toggle constructor", "togglecache", "toggles cache"]) expect((await hud($, bad)).text).toMatch(/^Usage: \/hud/);
  expect(JSON.parse(w.prefs.at(-1) as string)).toEqual({ context: true, fiveHour: true, sevenDay: true, cache: true, cost: true, saved: false, models: true });
});

test("at every width the band stays two lines, never wraps, never loses words as it widens, and the ▲ is one plain button", async ($, on) => {
  const w = world(on);
  await busyTeam($, w);
  const before = new Map<string, string>();
  for (let columns = 30; columns <= 220; columns++) {
    const ui = await band($, "desktop", { bodyColumns: columns });
    const rows = await rowsOf(ui);
    expect(rows.length).toBe(2);
    expect(rows[0].length).toBeGreaterThan(0);
    expect(rows[1].at(-1)).toBe("tog");
    expect(rows[1].length).toBeGreaterThan(1);
    for (const key of ["row1", "row2", "row1p", "row2p"]) expect((await ui.find({ type: "Box", key }))?.props.flexWrap).toBe("nowrap");
    // A full line's pills grow to fill it; a line of one or two keeps them as wide as their words.
    for (const pills of [rows[0], rows[1].slice(0, -1)]) {
      for (const key of pills) {
        const props = (await ui.find({ type: "Box", key }))?.props;
        expect(props.flexGrow).toBe(pills.length >= 3 ? 1 : 0);
        expect(props.justifyContent).toBe(pills.length >= 3 ? "center" : undefined);
      }
    }
    // The two sums read alike: both with ≈, or both without.
    if (rows.flat().includes("cost") && rows.flat().includes("saved")) expect((await pillAt(ui, "cost")).includes("≈")).toBe((await pillAt(ui, "saved")).includes("≈"));
    // So do the limits: both labelled, or neither.
    expect((await pillAt(ui, "gauge-five_hour")).startsWith("5h")).toBe((await pillAt(ui, "gauge-seven_day")).startsWith("7d"));
    // One column more never takes a pill or a word away.
    for (const key of before.keys()) expect(rows.flat()).toContain(key);
    for (const key of rows.flat()) {
      if (key === "tog") continue;
      const words = await pillAt(ui, key);
      expect(words.length).toBeGreaterThanOrEqual((before.get(key) ?? "").length);
      before.set(key, words);
    }
    // No frame around the ▲: no border, no fill, just the button.
    const tog = await ui.find({ type: "Box", key: "tog" });
    for (const prop of ["borderStyle", "borderColor", "backgroundColor"]) expect(tog.props[prop]).toBeUndefined();
    expect(((await ui.findAll({ type: "Button" })) as any[]).map((b) => b.props.label)).toEqual(["▲"]);
    await ui.unmount();
  }
});

// Sweeps the band from 30 to 240 columns: always two lines, no pill or word lost as it widens,
// every gauge on the line as long as the others. Returns the widest band, still mounted.
async function sweep($: any) {
  const before = new Map<string, string>();
  for (let columns = 30; columns <= 240; columns++) {
    const ui = await band($, "desktop", { bodyColumns: columns });
    const rows = await rowsOf(ui);
    expect(rows.length).toBe(2);
    expect(rows[1].at(-1)).toBe("tog");
    const gauges = new Set(((await pictures(ui)) as any[]).filter((p) => / used$/.test(p.props.alt)).map((p) => p.props.width));
    expect(gauges.size).toBeLessThanOrEqual(1);
    for (const key of before.keys()) expect(rows.flat()).toContain(key);
    for (const key of rows.flat()) {
      if (key === "tog") continue;
      const words = await pillAt(ui, key);
      expect(words.length).toBeGreaterThanOrEqual((before.get(key) ?? "").length);
      before.set(key, words);
    }
    if (columns < 240) await ui.unmount();
    else return ui;
  }
}

test("a spend limit and a limit kind this code does not name climb with the others", async ($, on) => {
  const more = [...LIMITS, { kind: "spend_limit", percentUsed: 40, resetsAt: iso(20 * DAY) }, { kind: "seven_day_opus", percentUsed: 20, resetsAt: iso(3 * DAY) }];
  world(on, { usage: { startedAt: NOW, context: CONTEXT, rateLimits: more } });
  await start($, "desktop");
  await measure($, { rateLimits: more });
  const ui = await sweep($);
  const limits = ["gauge-five_hour", "gauge-seven_day", "gauge-spend_limit", "gauge-seven_day_opus"];
  expect((await rowsOf(ui))[0]).toEqual(["context", ...limits]);
  // Wide: each limit with its label, and the gauges at their full length.
  expect(await pillAt(ui, "gauge-seven_day_opus")).toMatch(/^seven_day_opus 20% · /);
  expect(await pillAt(ui, "gauge-spend_limit")).toMatch(/^\$ 40%/);
  expect(((await pictures(ui)) as any[]).filter((p) => / used$/.test(p.props.alt)).map((p) => p.props.width)).toEqual([56, 56, 56, 56]);
  await ui.unmount();
});

test("the day budget pill climbs with the weekly limit it stands beside", async ($, on) => {
  const week = [{ kind: "seven_day", percentUsed: 30, resetsAt: iso(3 * DAY) }];
  world(on, { usage: { startedAt: NOW, context: CONTEXT, rateLimits: week } });
  await start($, "desktop");
  await measure($, { rateLimits: week });
  const ui = await sweep($);
  expect((await rowsOf(ui))[0]).toEqual(["context", "day", "gauge-seven_day"]);
  expect(await pillAt(ui, "day")).toContain("a day");
  // Alone, the weekly gauge is twice as long.
  expect(((await pictures(ui)) as any[]).find((p) => p.props.alt === "7d: 30% used")?.props.width).toBe(112);
  await ui.unmount();
});

test("one pill per limit kind: a kind read twice keeps its higher use; a kind every object inherits is left out", async ($, on) => {
  const odd = [...LIMITS, { kind: "five_hour", percentUsed: 40, resetsAt: iso(3 * HOUR) }, { kind: "__proto__", percentUsed: 10, resetsAt: iso(DAY) }, { kind: "constructor", percentUsed: 10, resetsAt: iso(DAY) }];
  world(on, { usage: { startedAt: NOW, context: CONTEXT, rateLimits: odd } });
  await start($, "desktop");
  await measure($, { rateLimits: odd });
  for (const columns of [60, 200]) {
    const ui = await band($, "desktop", { bodyColumns: columns });
    expect((await rowsOf(ui))[0]).toEqual(TOP);
    expect(((await pictures(ui)) as any[]).map((p) => p.props.alt)).toContain("5h: 40% used");
    await ui.unmount();
  }
});

test("each line keeps room for the ▲ where the ▲ sits", async ($, on) => {
  const w = world(on);
  await busyDay($, w);
  // The first width at which a pill shows the words asked for.
  const fullFrom = async (key: string, full: (words: string) => boolean) => {
    for (let columns = 40; columns <= 220; columns++) {
      const ui = await band($, "desktop", { bodyColumns: columns });
      const shown = (await ui.find({ type: "Box", key })) !== undefined && full(await pillAt(ui, key));
      await ui.unmount();
      if (shown) return columns;
    }
    return 0;
  };
  const full = (s: string) => s.includes("+5.3k");
  const normal = (s: string) => s.startsWith("5h");
  const topTwoLines = await fullFrom("context", full);
  const topTwoLinesNormal = await fullFrom("gauge-five_hour", normal);
  const bottom = await fullFrom("cache", (s) => s.startsWith("cache"));
  for (const name of ["cache", "cost", "saved", "models"]) await hud($, `toggle ${name}`);
  const topAlone = await fullFrom("context", full);
  const topAloneNormal = await fullFrom("gauge-five_hour", normal);
  // Alone, the top line also holds the ▲: 4.5 cells and a 1.2-cell gap more, with the margin of
  // the line's richest words (1.04× for the labels, 1.10× once a pill shows its full words): about
  // 6 columns more, 5 or 6 by where the width falls (the 14 px icons moved it).
  expect(topTwoLinesNormal).toBe(78);
  expect(topAloneNormal - topTwoLinesNormal).toBe(5);
  expect(topAlone - topTwoLines).toBe(6);
  // The top line's last step, the context's change, from 112 columns; the word "cache" from 101.
  expect(topTwoLines).toBe(112);
  expect(bottom).toBe(101);
});

test("Saved pill, short: a dash before any saving, whole dollars from $10", async ($, on) => {
  const w = world(on);
  await start($, "desktop");
  await measure($);
  // Before any request, a narrow line: the word and a dash.
  let ui = await band($, "desktop", { bodyColumns: 60 });
  expect(await pillAt(ui, "saved")).toBe("Saved —");
  await ui.unmount();
  // Thirty requests read from the cache: over $10 saved. Always the word; narrow: no ≈; then the
  // ≈ on whole dollars; wide: the cents.
  for (let i = 0; i < 30; i++) await step($);
  ui = await band($, "desktop", { bodyColumns: 60 });
  expect(await pillAt(ui, "saved")).toMatch(/^Saved \$\d\d$/);
  await ui.unmount();
  ui = await band($, "desktop", { bodyColumns: 85 });
  expect(await pillAt(ui, "saved")).toMatch(/^Saved ≈ \$\d\d$/);
  await ui.unmount();
  ui = await band($, "desktop", { bodyColumns: 200 });
  expect(await pillAt(ui, "saved")).toMatch(/^Saved ≈ \$\d\d\.\d\d$/);
  await ui.unmount();
});

test("a toggle keeps another session's choices for the other pills", async ($, on) => {
  // Outermost, before the world's store: once set, the store answers what another session wrote.
  let other = false;
  on("store.get", { key: /^prefs$/ }, (_$: any, e: any, next: any) => (other ? { value: { cache: false, cost: true, saved: true, models: true } } : next(e)));
  const w = world(on);
  await busyDay($, w);
  // Another session, started later, hid the cache pill; this one still shows it.
  other = true;
  let ui = await band($, "desktop", { bodyColumns: 130 });
  expect(await ui.find({ type: "Box", key: "cache" })).toBeDefined();
  await ui.unmount();
  await hud($, "toggle cost");
  expect(JSON.parse(w.prefs.at(-1) as string)).toEqual({ context: true, fiveHour: true, sevenDay: true, cache: false, cost: false, saved: true, models: true });
  ui = await band($, "desktop", { bodyColumns: 130 });
  expect(await rowsOf(ui)).toEqual([[...TOP, "saved", "models", "tog"]]);
  await ui.unmount();
});

test("the switches and the Saved pill in French", { options: { language: "fr" } }, async ($, on) => {
  const w = world(on);
  await busyDay($, w);
  let ui = await barsTab($, "desktop", { bodyColumns: 130 });
  const all = await texts(ui);
  expect(all).toContain("Pastilles visibles :");
  expect(all).toContain("Préréglages");
  expect((await ui.find({ type: "Button", key: "pill-saved" }))?.props.label).toBe("✓ Économies");
  expect((await ui.find({ type: "Button", key: "pill-cost" }))?.props.label).toBe("✓ Coût");
  await ui.unmount();
  await hud($, "collapse");
  ui = await band($, "desktop", { bodyColumns: 80 });
  expect(await pillAt(ui, "saved")).toMatch(/^Économies \d+,\d\d \$$/);
  await ui.unmount();
  ui = await band($, "desktop", { bodyColumns: 130 });
  expect(await pillAt(ui, "saved")).toMatch(/^Économies ≈ \d+,\d\d \$$/);
  expect(await texts(ui)).toContain("Économisé dans cette session");
  await ui.unmount();
  expect((await hud($, "toggle saved")).text).toBe("Pastille Économies masquée. /hud toggle saved la réaffiche.");
});

// The day a narrow 7-day pill names in its run-out warning: the one its full words name.
async function warnDays($: any, w: World) {
  await busyDay($, w);
  let ui = await band($, "desktop", { bodyColumns: 240 });
  const full = await pillAt(ui, "gauge-seven_day");
  await ui.unmount();
  ui = await band($, "desktop", { bodyColumns: 90 });
  const short = await pillAt(ui, "gauge-seven_day");
  await ui.unmount();
  return { full, short: (short.match(/⚠ (\S+)$/) as string[])[1] };
}

test("French: a narrow run-out warning names the day, never just \"nuit\"", { options: { language: "fr" } }, async ($, on) => {
  const { full, short } = await warnDays($, world(on));
  expect(short).toMatch(/^(dim|lun|mar|mer|jeu|ven|sam)\.$/);
  expect(short).toBe((full.match(/nuit de (\S+) à/) ?? full.match(/⚠ (\S+)/) as string[])[1]);
});

test("Russian: a narrow run-out warning names the day, never just \"в\"", { options: { language: "ru" } }, async ($, on) => {
  const { full, short } = await warnDays($, world(on));
  expect(short).toMatch(/^(вс|пн|вт|ср|чт|пт|сб)$/);
  expect(short).toBe((full.match(/в ночь на (\S+)/) ?? full.match(/⚠ (\S+)/) as string[])[1]);
});

test("with all four bottom pills off, the band is one line: context, 5h, 7d and the ▲; one back stays one line", async ($, on) => {
  const w = world(on);
  await busyDay($, w);
  for (const name of ["cache", "cost", "saved", "models"]) await hud($, `toggle ${name}`);
  for (const columns of [60, 130]) {
    const ui = await band($, "desktop", { bodyColumns: columns });
    expect(await rowsOf(ui)).toEqual([[...TOP, "tog"]]);
    expect((await ui.find({ type: "Button", key: "toggle" }))?.props.label).toBe("▲");
    await ui.unmount();
  }
  // One back: four pills, still one line.
  await hud($, "toggle cost");
  const ui = await band($, "desktop", { bodyColumns: 130 });
  expect(await rowsOf(ui)).toEqual([[...TOP, "cost", "tog"]]);
  await ui.unmount();
});

test("two bottom pills switched off: five pills on one line when they fit, filling it, the ▲ at the right end; two rows when not", async ($, on) => {
  const w = world(on);
  await busyTeam($, w);
  await hud($, "toggle cost");
  await hud($, "toggle saved");
  // Too narrow for one row even in the barest words: the two rows of v1.0.0, never an overflow.
  const narrow = await band($, "desktop", { bodyColumns: 70 });
  expect(await rowsOf(narrow)).toEqual([TOP, ["cache", "models", "tog"]]);
  await narrow.unmount();
  for (const columns of [130]) {
    const ui = await band($, "desktop", { bodyColumns: columns });
    expect(await rowsOf(ui)).toEqual([[...TOP, "cache", "models", "tog"]]);
    // Five pills: each grows, so the line fills its width with the same gaps.
    for (const key of [...TOP, "cache", "models"]) expect((await ui.find({ type: "Box", key }))?.props).toMatchObject({ flexGrow: 1, flexShrink: 0 });
    // The pills' own box takes the rest of the line, so the ▲ beside it sits at the right end.
    expect((await ui.find({ type: "Box", key: "row1p" }))?.props).toMatchObject({ flexGrow: 1, justifyContent: "flex-start", columnGap: "xs" });
    await ui.unmount();
  }
});

test("a new session starts with the stored pills; a damaged value reads as shown; /clear keeps them", async ($, on) => {
  const w = world(on, { store: { prefs: { cache: true, cost: false, saved: true, models: true } } });
  await busyDay($, w);
  let ui = await band($, "desktop", { bodyColumns: 130 });
  expect(await rowsOf(ui)).toEqual([TOP, ["cache", "saved", "models", "tog"]]);
  await ui.unmount();
  await $.session.end({ reason: "clear", sessionId: "session-1", resume: { id: "session-1" } } as any);
  await measure($);
  ui = await band($, "desktop", { bodyColumns: 130 });
  expect(await ui.find({ type: "Box", key: "cost" })).toBeUndefined();
  await ui.unmount();
});

for (const junk of ["junk", 7, [false], { cache: "no", cost: 0, saved: null }]) {
  test(`stored pills of the wrong shape (${JSON.stringify(junk)}) read as all shown`, async ($, on) => {
    const w = world(on, { store: { prefs: junk } });
    await busyDay($, w);
    const ui = await band($, "desktop", { bodyColumns: 130 });
    expect(await rowsOf(ui)).toEqual([TOP, BOTTOM]);
    await ui.unmount();
  });
}

test("the switches reach the terminal row too; its card offers the six it has", async ($, on) => {
  const w = world(on);
  withAgent(w);
  w.usage = { ...w.usage, promptCache: WARM };
  await start($);
  await measure($, { promptCache: WARM });
  await step($);
  await complete($);
  await step($, { agentId: "a1", model: "claude-haiku-5-5", effort: "medium" });
  let ui = await band($, "terminal");
  let row = await texts(ui);
  expect(row).toContain("≈ $4.32");
  expect(row).toContain("cache ");
  expect(row).toMatch(/1 running · 1/);
  await ui.unmount();
  for (const name of ["cost", "cache", "models"]) await hud($, `toggle ${name}`);
  ui = await band($, "terminal");
  row = await texts(ui);
  expect(row).not.toContain("≈ $");
  expect(row).not.toContain("cache ");
  expect(row).not.toMatch(/running · /);
  expect(row).toMatch(/5h ━/);
  await ui.unmount();
  ui = await barsTab($, "terminal");
  for (const key of ["pill-cache", "pill-cost", "pill-models"]) expect((await ui.find({ type: "Button", key }))?.props.label).not.toMatch(/^✓ /);
  expect(await ui.find({ type: "Button", key: "pill-saved" })).toBeUndefined();
  for (const key of ["pill-context", "pill-fiveHour", "pill-sevenDay"]) expect((await ui.find({ type: "Button", key }))?.props.label).toMatch(/^✓ /);
  // Its Overview tab shows the stats.
  await ui.press({ key: "tab-overview" });
  expect(await texts(ui)).toContain("Total tokens");
  await ui.unmount();
});

test("the terminal keeps its text row and box bars: no pictures there", async ($, on) => {
  const w = world(on);
  w.usage = { ...w.usage, promptCache: WARM };
  await start($, "terminal");
  await measure($, { promptCache: WARM });
  await step($);
  await complete($);
  let ui = await band($, "terminal");
  expect((await ui.findAll({ type: "Svg" })).length).toBe(0);
  expect(await texts(ui)).toMatch(/5h ━/);
  await ui.unmount();
  await hud($, "expand");
  ui = await band($, "terminal");
  expect((await ui.findAll({ type: "Svg" })).length).toBe(0);
  // The heatmap in shaded blocks: seven rows, a week a column (two cells each at 120 columns).
  const all = await texts(ui);
  expect(all).toMatch(/██/);
  expect(all).toMatch(/·{50}/);
  expect(all).not.toMatch(/·{53}/);
  await ui.unmount();
});

// ---------- Strictly read-only: no Compact, no command ----------

test("no Compact button anywhere: not on the desktop or the terminal, collapsed or open, on any tab, working or idle", async ($, on) => {
  const w = world(on);
  await start($);
  await measure($, { promptCache: WARM });
  await step($);
  await complete($);
  const states: Record<string, unknown>[] = [{}, { isWorking: true }, { view: { agentId: "a1" } }];
  for (const expanded of [false, true]) {
    if (expanded) await hud($, "expand");
    for (const tab of ["tab-overview", "tab-models", "tab-bars"]) {
      if (expanded) {
        const first = await band($, "desktop");
        await first.press({ key: tab });
        await first.unmount();
      }
      for (const surface of SURFACES) {
        for (const props of states) {
          const ui = await band($, surface, props);
          expect(await ui.find({ type: "Button", key: "compact" })).toBeUndefined();
          expect(await ui.find({ type: "Box", key: "compact-chip" })).toBeUndefined();
          expect(await ui.find({ type: "Box", key: "compact-seg" })).toBeUndefined();
          const labels = ((await ui.findAll({ type: "Button" })) as any[]).map((b) => String(b.props.label));
          expect(labels.some((l) => /compact/i.test(l))).toBe(false);
          expect(await texts(ui)).not.toMatch(/Compact|Compacting|waits for Claude/);
          await ui.unmount();
        }
      }
    }
  }
  expect(w.ran).toEqual([]);
});

test("$.command.run is never called: a full session of presses, compactions and a cold cache runs no command", async ($, on) => {
  const w = world(on);
  // The world's engine records every command that reaches it, whatever its name: w.ran.
  w.usage = { ...w.usage, promptCache: WARM, context: { tokens: 950_000, window: 1_000_000, percent: 95 } };
  for (const surface of SURFACES) {
    await start($, surface);
    await measure($, { promptCache: WARM, context: { tokens: 950_000, window: 1_000_000, percent: 95 } });
    await step($);
    await complete($);
    // Mount, expand, press every tab, range, chip and preset, then fold again.
    let ui = await band($, surface);
    if (!(await ui.find({ type: "Button", key: "tab-models" }))) await ui.press({ key: "toggle" });
    for (const key of ["tab-models", "tab-bars", "tab-overview", "range-30", "range-7", "range-all"]) await ui.press({ key });
    await ui.press({ key: "tab-bars" });
    await ui.unmount();
    ui = await band($, surface);
    for (const key of ["pill-cost", "pill-cost", "pill-cache", "pill-cache", "preset-lean", "preset-all"]) await ui.press({ key });
    await ui.press({ key: "tab-overview" });
    await ui.press({ key: "toggle" });
    await ui.unmount();
    // A compaction, the person's own or automatic, only observed.
    await $.session.compact({ trigger: "manual", messages: [MSG] } as any);
    await $.session.compact({ trigger: "auto", messages: [MSG] } as any);
    // Idle past the cache lifetime: cold, above 120k, the hint showing in the Cache card.
    await w.clock.advance(2 * HOUR);
    ui = await band($, surface, { bodyColumns: 130 });
    await ui.unmount();
    await hud($, "expand");
    ui = await band($, surface);
    await ui.unmount();
    await $.session.end({ reason: "other", sessionId: "session-1", resume: { id: "session-1" } } as any);
  }
  await w.clock.advance(6 * HOUR);
  // Only /hud, asked of the mod by the tests themselves, was ever run, and the mod answers it
  // itself: nothing the mod called ever reached the engine.
  expect(w.ran).toEqual([]);
});

test("the command spy is live: a command run from outside the mod is recorded", async ($, on) => {
  const w = world(on);
  await $.command.run({ command: "compact" } as any);
  expect(w.ran).toEqual(["compact"]);
});

test("every header and Bars-tab control is a plain Button; on the desktop it holds a card Box, with no frame around it", async ($, on) => {
  const w = world(on);
  await busyDay($, w);
  const HEADER = ["tab-overview", "tab-models", "tab-bars", "range-all", "range-30", "range-7", "toggle"];
  const BARS = ["pill-context", "pill-fiveHour", "pill-sevenDay", "pill-cache", "pill-cost", "pill-saved", "pill-models", "preset-lean", "preset-all"];
  for (const surface of SURFACES) {
    const ui = await barsTab($, surface, { bodyColumns: 130 });
    const buttons = (await ui.findAll({ type: "Button" })) as any[];
    // The terminal's row has no Saved part: its Bars tab offers six.
    const expected = surface === "desktop" ? [...HEADER, ...BARS] : [...HEADER, ...BARS.filter((k) => k !== "pill-saved")];
    expect(buttons.map((b) => b.props.key).sort()).toEqual(expected.sort());
    for (const b of buttons) {
      expect(b.props.plain).toBe(true);
      expect(b.props.hotkey).toBeUndefined();
      const inner = (b.children ?? []) as any[];
      if (surface === "desktop") {
        // A card button: one Box inside, tight, nothing taller than a line; no Button sits in a bordered Box.
        expect(inner.length).toBe(1);
        expect(inner[0].type).toBe("Box");
        expect(inner[0].props.key).toBe(`${b.props.key}-seg`);
        expect(inner[0].props.paddingY).toBe(0);
      } else {
        // The terminal draws no chrome for a plain button: no Box and no brackets.
        expect(inner.every((c: any) => c.type === "Text")).toBe(true);
        expect(String(b.props.label)).not.toMatch(/[\[\]]/);
      }
    }
    // On the desktop no Box that wraps a Button draws a border of its own (the card's inner Box, inside the Button, may).
    if (surface === "desktop") {
      for (const box of (await ui.findAll({ type: "Box" })) as any[]) {
        if (JSON.stringify(box.children ?? []).includes('"type":"Button"')) expect(box.props.borderStyle).toBeUndefined();
      }
      // The two tracks: the soft surface, tight, one row.
      for (const key of ["tabs-track", "range-track"]) {
        expect((await ui.find({ type: "Box", key }))?.props).toMatchObject({ backgroundColor: "rgba(128,128,128,0.08)", flexDirection: "row", paddingX: "xs" });
      }
    }
    await ui.unmount();
  }
});

test("hours of events never run a command or compact on their own", async ($, on) => {
  const w = world(on);
  w.usage = { ...w.usage, promptCache: WARM, context: { tokens: 950_000, window: 1_000_000, percent: 95 } };
  w.agents = [{ id: "a1", status: "running", description: "scan", type: "general-purpose" }];
  await start($);
  for (let i = 0; i < 12; i++) {
    await measure($, { promptCache: WARM, context: { tokens: 950_000, window: 1_000_000, percent: 95 } });
    await step($);
    await step($, { agentId: "a1", model: "claude-haiku-5-5", effort: "medium" });
    await complete($, { agentId: "a1" });
    await complete($);
    for (const surface of SURFACES) {
      const ui = await band($, surface);
      await ui.unmount();
    }
    await w.clock.advance(30 * MIN);
  }
  await $.session.compact({ trigger: "auto", messages: [MSG] } as any);
  await hud($, "expand");
  await w.clock.advance(6 * HOUR);
  await $.session.end({ reason: "other", sessionId: "session-1", resume: { id: "session-1" } } as any);
  await w.clock.advance(6 * HOUR);
  expect(w.ran).toEqual([]);
});

// ---------- Passive hooks ----------

test("every observing hook passes its event's result on unchanged", async ($, on) => {
  world(on);
  await start($);
  const measured = await measure($);
  expect(measured).toEqual({ changed: ["context", "rateLimits"] });
  const stepped = await step($);
  expect(stepped).toMatchObject({ turnId: "t", index: 0, answer: "", toolUses: [], stopReason: "end_turn" });
  expect(stepped.usage).toMatchObject(HIT);
  const completed = await complete($);
  expect(completed).toMatchObject({ text: "engine" });
  const compacted = await $.session.compact({ trigger: "manual", messages: [MSG] } as any);
  expect(compacted).toMatchObject({ tokensBefore: 107_000, tokensAfter: 20_000 });
  const ended = await $.session.end({ reason: "other", sessionId: "session-1", resume: { id: "session-1" } } as any);
  expect(ended).toEqual({ sessionId: "session-1" });
});

// ---------- /hud ----------

test("/hud hides and shows the band; its answer is for the person alone", async ($, on) => {
  world(on);
  await start($);
  await measure($);
  const hidden = await hud($);
  expect(hidden.isTextDisplayOnly).toBe(true);
  expect(hidden.context).toBeUndefined();
  expect(hidden.text).toMatch(/hidden/);
  let ui = await band($, "terminal");
  expect(await ui.find({ type: "Button", key: "toggle" })).toBeUndefined();
  await ui.unmount();
  const shown = await hud($, "show");
  expect(shown.isTextDisplayOnly).toBe(true);
  ui = await band($, "terminal");
  expect(await ui.find({ type: "Button", key: "toggle" })).toBeDefined();
  await ui.unmount();
  await hud($, "expand");
  ui = await band($, "terminal");
  expect(await texts(ui)).toContain("Total tokens");
  await ui.unmount();
  await hud($, "collapse");
  ui = await band($, "terminal");
  expect(await texts(ui)).not.toContain("Total tokens");
  await ui.unmount();
  expect((await hud($, "nonsense")).text).toMatch(/Usage: \/hud/);
});

test("/clear resets the band to visible and collapsed, and keeps each session's readings apart", async ($, on) => {
  const w = world(on);
  await start($);
  await measure($);
  await step($);
  await complete($);
  await hud($, "expand");
  await hud($, "hide");
  await $.session.end({ reason: "clear", sessionId: "session-1", resume: { id: "session-1" } } as any);
  const ui = await band($, "terminal");
  expect((await ui.find({ type: "Button", key: "toggle" }))?.props.label).toBe("▲");
  await ui.unmount();
  const saved = w.writes["turns:session-1"] ?? [];
  expect(saved.length).toBeGreaterThan(0);
  const writesBefore = saved.length;
  expect(JSON.parse(saved[saved.length - 1]).readings.length).toBeGreaterThan(0);
  w.sessionId = "session-2";
  w.usage = { ...w.usage, context: { tokens: 12_000, window: 1_000_000, percent: 1 } };
  await step($);
  await complete($);
  // Nothing more was written under the old session's key.
  expect(w.writes["turns:session-1"].length).toBe(writesBefore);
  const fresh = w.writes["turns:session-2"] ?? [];
  expect(fresh.length).toBeGreaterThan(0);
  expect(JSON.parse(fresh[fresh.length - 1]).readings.map((r: any) => r.tokens)).toContain(12_000);
});

// ---------- The display tick ----------

test("the countdown tick runs only while the cache is warm and the band shows", async ($, on) => {
  const w = world(on);
  await start($);
  await measure($);
  // No request yet: nothing is cached, nothing ticks.
  await w.clock.advance(5 * MIN);
  expect(w.periods).toBe(0);
  // A warm cache: the tick runs.
  w.usage = { ...w.usage, promptCache: { isWarm: true, expiresAt: NOW + 5 * MIN + HOUR, ttl: "1h" } };
  await step($);
  await complete($);
  await w.clock.advance(3 * MIN);
  expect(w.periods).toBeGreaterThan(0);
  // Hidden: it stops.
  await hud($, "hide");
  await w.clock.advance(2 * MIN);
  const hiddenAt = w.periods;
  await w.clock.advance(10 * MIN);
  expect(w.periods).toBe(hiddenAt);
  // Shown again: it starts again.
  await hud($, "show");
  await w.clock.advance(3 * MIN);
  expect(w.periods).toBeGreaterThan(hiddenAt);
  // The session ends: it stops for good.
  await $.session.end({ reason: "other", sessionId: "session-1", resume: { id: "session-1" } } as any);
  await w.clock.advance(2 * MIN);
  const endedAt = w.periods;
  await w.clock.advance(30 * MIN);
  expect(w.periods).toBe(endedAt);
});

test("the countdown tick stops by itself once the cache expires", async ($, on) => {
  const w = world(on, { env: { FORCE_PROMPT_CACHING_5M: "1" } });
  await start($);
  await measure($);
  w.usage = { ...w.usage, promptCache: { isWarm: true, expiresAt: NOW + 5 * MIN, ttl: "5m" } };
  await step($);
  await complete($);
  await w.clock.advance(7 * MIN);
  const expiredAt = w.periods;
  await w.clock.advance(30 * MIN);
  expect(w.periods).toBe(expiredAt);
  const ui = await band($, "terminal");
  expect(await texts(ui)).toMatch(/expired/);
  await ui.unmount();
});

// ---------- Language and options ----------

test("English by default, whatever the locale", async ($, on) => {
  world(on, { env: { LANG: "fr_FR.UTF-8" } });
  await start($);
  await measure($);
  await hud($, "expand");
  const ui = await band($, "terminal");
  expect(await texts(ui)).toContain("Total tokens");
  await ui.unmount();
});

test("English when the locale is unset, even on auto", { options: { language: "auto" } }, async ($, on) => {
  world(on, { env: {} });
  await start($);
  await measure($);
  await hud($, "expand");
  const ui = await band($, "terminal");
  expect(await texts(ui)).toContain("Total tokens");
  await ui.unmount();
});

test("auto follows a French locale", { options: { language: "auto" } }, async ($, on) => {
  world(on, { env: { LANG: "fr_FR.UTF-8" } });
  await start($);
  await measure($);
  await hud($, "expand");
  const ui = await band($, "terminal");
  expect(await texts(ui)).toContain("Tokens au total");
  await ui.unmount();
});

function withAgent(w: World) {
  w.agents = [{ id: "a1", status: "running", description: "scan the repo", type: "general-purpose" }];
}

test("the subagent summary shows by default", async ($, on) => {
  const w = world(on);
  withAgent(w);
  await start($);
  await measure($);
  await step($, { agentId: "a1", model: "claude-haiku-5-5", effort: "medium" });
  let ui = await band($, "terminal");
  expect(await texts(ui)).toMatch(/1 running · 1/);
  await ui.unmount();
  await hud($, "expand");
  ui = await band($, "terminal");
  await ui.press({ key: "tab-models" });
  await ui.unmount();
  ui = await band($, "terminal");
  expect(await texts(ui)).toMatch(/Haiku 5\.5/);
  await ui.unmount();
});

test("weekly pace on workdays adds its note to the 7-day section", { options: { weeklyPaceWorkdays: true } }, async ($, on) => {
  world(on);
  await start($, "desktop");
  await measure($);
  const ui = await band($, "desktop");
  expect(await texts(ui)).toContain("Weekly pace counted on workdays only");
  await ui.unmount();
});

// ---------- Limits shared between sessions ----------

test("a fresh session shows the stored limits at once, stamped with their time", async ($, on) => {
  world(on, {
    store: { limits: { at: NOW - 30 * MIN, list: LIMITS } },
    usage: { startedAt: NOW, context: { tokens: 0, window: 1_000_000, percent: 0 }, rateLimits: [] },
  });
  await start($);
  let ui = await band($, "terminal");
  expect(await texts(ui)).toMatch(/32%/);
  await ui.unmount();
  ui = await band($, "desktop");
  expect(await texts(ui)).toMatch(/as of/);
  await ui.unmount();
});

test("a session whose replies name no plan limits does not borrow another session's", async ($, on) => {
  world(on, {
    store: { limits: { at: NOW - 30 * MIN, list: LIMITS } },
    usage: { startedAt: NOW, context: CONTEXT, rateLimits: [] },
  });
  await start($);
  await step($);
  await complete($);
  const ui = await band($, "terminal");
  const all = await texts(ui);
  expect(all).toMatch(/107k/);
  expect(all).not.toMatch(/5h|32%/);
  await ui.unmount();
});

// ---------- Prompt cache ----------

test("a /model switch while the cache is warm shows the rewrite warning", async ($, on) => {
  const w = world(on);
  w.usage = { ...w.usage, promptCache: WARM };
  await start($);
  await measure($);
  await step($);
  await complete($);
  w.model = "claude-sonnet-5-5";
  let ui = await band($, "terminal");
  expect(await texts(ui)).toMatch(/model changed/);
  await ui.unmount();
  ui = await band($, "desktop");
  expect(await texts(ui)).toMatch(/Model changed \(Opus 5\.5 → Sonnet 5\.5\)/);
  await ui.unmount();
});


// ---------- Fixes from the security and runtime review ----------

test("a /hud that fails answers for the person alone too", async ($, on) => {
  let refuse = false;
  on("state.set", (_$: any, e: any, next: any) => {
    if (refuse) return { deny: "refused" };
    return next(e);
  });
  world(on);
  await start($);
  await measure($);
  refuse = true;
  const answer = await hud($, "hide");
  expect(answer.text).toMatch(/failed/);
  expect(answer.isTextDisplayOnly).toBe(true);
  expect(answer.context).toBeUndefined();
});

test("the countdown rests while a survey holds the band", async ($, on) => {
  const w = world(on);
  await start($);
  await measure($);
  w.usage = { ...w.usage, promptCache: { isWarm: true, expiresAt: NOW + HOUR, ttl: "1h" } };
  await step($);
  await complete($);
  await w.clock.advance(3 * MIN);
  expect(w.periods).toBeGreaterThan(0);
  let ui = await band($, "terminal", { hasSurvey: true });
  await ui.unmount();
  await w.clock.advance(2 * MIN);
  const rested = w.periods;
  await w.clock.advance(10 * MIN);
  expect(w.periods).toBe(rested);
  ui = await band($, "terminal");
  await ui.unmount();
  await w.clock.advance(3 * MIN);
  expect(w.periods).toBeGreaterThan(rested);
});

test("the countdown runs while any attached surface shows the band, and rests when none does", async ($, on) => {
  const w = world(on);
  await start($);
  await measure($);
  w.usage = { ...w.usage, promptCache: { isWarm: true, expiresAt: NOW + HOUR, ttl: "1h" } };
  await step($);
  await complete($);
  // The terminal shows the band; the desktop app, drawn after it, has it collapsed.
  let term = await band($, "terminal", { isCollapsed: false });
  const desk = await band($, "desktop", { isCollapsed: true });
  await w.clock.advance(2 * MIN);
  const running = w.periods;
  await w.clock.advance(3 * MIN);
  expect(w.periods).toBeGreaterThan(running);
  await term.unmount();
  term = await band($, "terminal", { isCollapsed: true });
  await w.clock.advance(2 * MIN);
  const rested = w.periods;
  await w.clock.advance(10 * MIN);
  expect(w.periods).toBe(rested);
  await term.unmount();
  await desk.unmount();
});

test("tool and agent labels lose control, invisible and direction characters", () => {
  const odd = (...cps: number[]) => String.fromCodePoint(...cps);
  const name = "Ba" + odd(0x2060) + "sh" + odd(0x061c, 0xe0049, 0x00ad, 0x180e, 0xfff9, 0x202e, 0x07, 0x2028, 0xe000);
  const shown = toolText(name);
  expect(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}]/u.test(shown)).toBe(false);
  expect(shown.startsWith("Ba")).toBe(true);
});

test("the store keeps the 30 most recent sessions at most", async ($, on) => {
  const store: Record<string, unknown> = {};
  for (let i = 1; i <= 40; i++) store["turns:old-" + i] = { v: 1, at: NOW - i * MIN, readings: [] };
  const w = world(on, { store });
  await start($);
  // 29 others and this session's own key stay.
  expect(w.deletes.length).toBe(11);
  for (let i = 30; i <= 40; i++) expect(w.deletes).toContain("turns:old-" + i);
});

test("a damaged saved session is read safely", async ($, on) => {
  const team = JSON.parse(
    '{"__proto__": {"usd": 1}, "x": null, "y": {"model": 5, "usd": "a", "effort": "constructor", "description": 7},' +
      ' "z": {"model": "claude-haiku-5-5", "usd": 0.5, "input": 100, "read": 0, "write": 0, "output": 10, "at": 0, "effort": "medium"}}',
  );
  world(on, { store: { "turns:session-1": { v: 1, at: NOW, readings: [{ tokens: 5_000, window: 1_000_000, percent: 1 }], team } } });
  await start($);
  await measure($);
  await hud($, "expand");
  const ui = await band($, "terminal");
  // The card drew (the fallback line has no toggle).
  expect(await ui.find({ type: "Button", key: "toggle" })).toBeDefined();
  await ui.unmount();
  await hud($, "collapse");
  const pills = await band($, "desktop");
  const all = await texts(pills);
  expect(all).toContain("Agents in this thread");
  expect(all).toMatch(/Haiku 5\.5/);
  expect(all).not.toContain("function");
  expect(all).not.toContain("NaN");
  await pills.unmount();
});

test("a saved session of another version is not read", async ($, on) => {
  world(on, {
    store: { "turns:session-1": { v: 99, at: NOW, readings: [{ tokens: 777_000, window: 1_000_000, percent: 78 }] } },
    usage: { startedAt: NOW, context: { tokens: 0, window: 1_000_000, percent: 0 }, rateLimits: LIMITS },
  });
  await start($);
  const ui = await band($, "terminal");
  expect(await texts(ui)).not.toMatch(/777k/);
  await ui.unmount();
});

// ---------- Helpers ----------

test("model ids and tool names", () => {
  expect(modelId("us.anthropic.claude-sonnet-5-5-20260101-v1:0")).toBe("claude-sonnet-5-5");
  expect(modelId("claude-opus-5-5[1m]")).toBe("claude-opus-5-5");
  expect(toolText("mcp__github__list_issues")).toBe("github:list_issues");
  expect(toolText("Bash")).toBe("Bash");
});

// ---------- v1.1.0: seven switches, presets, one row, live context, insights ----------

const SEVEN = { context: true, fiveHour: true, sevenDay: true, cache: true, cost: true, saved: true, models: true };

test("Desktop lean preset: one row of 5h · 7d · Cache · Cost · Saved and the ▲, at 720 px in 13, 14 and 15 px fonts", async ($, on) => {
  const w = world(on);
  await busyTeam($, w);
  const lean = await hud($, "preset lean");
  expect(lean).toMatchObject({ isTextDisplayOnly: true, text: "Desktop lean: 5h · 7d · Cache · Cost · Saved shown; Context and Models hidden." });
  expect(JSON.parse(w.prefs.at(-1) as string)).toEqual({ ...SEVEN, context: false, models: false });
  // 720 px in cells of a "0": about 100 at 13 px, 92 at 14 px, 86 at 15 px.
  for (const columns of [100, 92, 86]) {
    const ui = await band($, "desktop", { bodyColumns: columns });
    expect(await rowsOf(ui)).toEqual([["gauge-five_hour", "gauge-seven_day", "cache", "cost", "saved", "tog"]]);
    // Nothing the desktop app's own Context column already shows: no context or models pill.
    expect(await ui.find({ type: "Box", key: "context" })).toBeUndefined();
    expect(await ui.find({ type: "Box", key: "models" })).toBeUndefined();
    // The line never wraps; the ▲ stands outside the pills' box, so a cut never takes it.
    expect((await ui.find({ type: "Box", key: "row1" }))?.props).toMatchObject({ flexWrap: "nowrap" });
    expect((await ui.find({ type: "Box", key: "row1p" }))?.props).toMatchObject({ flexWrap: "nowrap", overflow: "hidden", minWidth: 0 });
    await ui.unmount();
  }
  // All: the two rows of v1.0.0 again.
  expect((await hud($, "preset all")).text).toBe("All seven pills shown.");
  expect(JSON.parse(w.prefs.at(-1) as string)).toEqual(SEVEN);
  const ui = await band($, "desktop", { bodyColumns: 130 });
  expect(await rowsOf(ui)).toEqual([TOP, BOTTOM]);
  await ui.unmount();
  expect((await hud($, "preset everything")).text).toMatch(/^Usage: \/hud/);
});

test("the card's preset buttons and the 5h / 7d / Context switches work on every surface", async ($, on) => {
  const w = world(on);
  await busyDay($, w);
  for (const surface of SURFACES) {
    const ui = await barsTab($, surface);
    for (const key of ["preset-lean", "preset-all"]) expect((await ui.find({ type: "Button", key }))?.props).toMatchObject({ plain: true });
    expect((await ui.find({ type: "Button", key: "preset-lean" }))?.props.label).toBe("Desktop lean");
    await ui.press({ key: "preset-lean" });
    expect((await ui.find({ type: "Button", key: "pill-context" }))?.props.label).toBe("Context");
    await ui.press({ key: "preset-all" });
    expect((await ui.find({ type: "Button", key: "pill-context" }))?.props.label).toBe("✓ Context");
    await ui.unmount();
  }
  // /hud toggle takes the new names and their short words.
  expect((await hud($, "toggle 5h")).text).toBe("5h pill hidden. /hud toggle 5h shows it again.");
  expect((await hud($, "toggle 7d")).text).toBe("7d pill hidden. /hud toggle 7d shows it again.");
  expect((await hud($, "toggle context")).text).toBe("Context pill hidden. /hud toggle context shows it again.");
  await hud($, "collapse");
  const row = await band($, "terminal", { bodyColumns: 200 });
  const text = await texts(row);
  expect(text).not.toMatch(/5h ━|7d ━|107k|112k/);
  expect(text).toContain("≈ $4.50");
  await row.unmount();
  const desk = await band($, "desktop", { bodyColumns: 130 });
  expect(await rowsOf(desk)).toEqual([["cache", "cost", "saved", "models", "tog"]]);
  await desk.unmount();
  expect(JSON.parse(w.prefs.at(-1) as string)).toEqual({ ...SEVEN, context: false, fiveHour: false, sevenDay: false });
});

test("seven booleans and nothing else: non-booleans read as shown, extra keys are dropped, one pill always stays on", async ($, on) => {
  const w = world(on, { store: { prefs: { context: "no", fiveHour: 0, sevenDay: null, cache: false, extra: true, __proto__x: 1 } } });
  await busyDay($, w);
  await hud($, "toggle cost");
  const written = JSON.parse(w.prefs.at(-1) as string);
  expect(Object.keys(written).sort()).toEqual(Object.keys(SEVEN).sort());
  for (const value of Object.values(written)) expect(typeof value).toBe("boolean");
  expect(written).toEqual({ ...SEVEN, cache: false, cost: false });
  // Switch off every pill: the last one is refused, for the person alone.
  let last: any;
  for (const name of ["context", "5h", "7d", "saved", "models"]) last = await hud($, `toggle ${name}`);
  expect(last.text).toBe("At least one pill stays on: switch another one on first.");
  expect(last.isTextDisplayOnly).toBe(true);
  expect(w.prefs.some((p) => Object.values(JSON.parse(p)).every((v) => v === false))).toBe(false);
});

test("a stored value with every pill off (damaged) still shows a quiet Token Usage Hub pill beside the ▲", async ($, on) => {
  const off = { context: false, fiveHour: false, sevenDay: false, cache: false, cost: false, saved: false, models: false };
  const w = world(on, { store: { prefs: off } });
  await busyDay($, w);
  const ui = await band($, "desktop", { bodyColumns: 100 });
  expect(await rowsOf(ui)).toEqual([["hub", "tog"]]);
  const all = await texts(ui);
  expect(all).toContain("Token Usage Hub");
  expect(all).toContain("/hud preset all");
  await ui.unmount();
  const row = await band($, "terminal");
  expect(await texts(row)).toContain("Token Usage Hub");
  await row.unmount();
});

test("mid-turn, the context shows the latest request's tokens, never ☀ 0; turn.complete records the reading", async ($, on) => {
  const w = world(on, { usage: { startedAt: NOW, context: { tokens: 0, window: 1_000_000, percent: 0 }, rateLimits: LIMITS, cost: { usd: 0 } } });
  await start($);
  // Before any request: the empty reading.
  // Turn 1's first request: 300 + 98,000 + 1,700 = 100k of prompt, before turn.complete.
  await step($);
  for (const surface of SURFACES) {
    const ui = await band($, surface);
    const all = await texts(ui);
    expect(all).toContain("100k");
    expect(all).not.toMatch(/(☀|☁) 0\b/);
    await ui.unmount();
  }
  // A bigger request in the same turn moves it again.
  w.stepUsage = { ...HIT, cache_read_input_tokens: 209_000 };
  await step($);
  let ui = await band($, "terminal");
  expect(await texts(ui)).toContain("211k");
  await ui.unmount();
  // The turn ends: the official reading takes over, with its sparkline.
  w.usage = { ...w.usage, context: { tokens: 212_000, window: 1_000_000, percent: 21 } };
  await complete($);
  ui = await band($, "terminal");
  const row = await texts(ui);
  expect(row).toContain("212k");
  expect(row).not.toContain("211k");
  await ui.unmount();
});

test("cache-bust autopsy: count, rewrite cost and last cause in the Cache card; the read-only cold-compact nudge, in the Cache card only", async ($, on) => {
  const w = world(on, { usage: { startedAt: NOW, context: { tokens: 150_000, window: 1_000_000, percent: 15 }, rateLimits: LIMITS, cost: { usd: 4.32 } } });
  await start($, "desktop");
  await measure($, { context: { tokens: 150_000, window: 1_000_000, percent: 15 } });
  await step($);
  await complete($);
  // Two hours idle: the cache lapses; the next request writes it all again.
  await w.clock.advance(2 * HOUR);
  w.stepUsage = { input_tokens: 300, cache_read_input_tokens: 0, cache_creation_input_tokens: 149_000, output_tokens: 400 };
  await step($);
  await complete($);
  let ui = await band($, "desktop", { bodyColumns: 130 });
  let all = await texts(ui);
  expect(all).toMatch(/Cache busts: 1 · ≈ \$\d+\.\d\d rewritten · last: lapsed/);
  await ui.unmount();
  // Idle again past the lifetime: cold, above 120k: the read-only nudge in the cache card. The
  // mod names the native command and never runs it.
  await w.clock.advance(2 * HOUR);
  ui = await band($, "desktop", { bodyColumns: 130 });
  all = await texts(ui);
  expect(all).toMatch(/Cache is cold — good time to run \/compact \(avoids ≈ \$\d+\.\d\d rewrite\)\./);
  expect(all).toMatch(/Cache busts: 1/);
  await ui.unmount();
  await hud($, "expand");
  for (const surface of SURFACES) {
    ui = await band($, surface);
    // The card's header carries no hint and no button: the nudge lives in the Cache hover card.
    expect(await texts(ui)).not.toMatch(/ompact/);
    expect(await ui.find({ type: "Button", key: "compact" })).toBeUndefined();
    // Read-only: a hint, never a press or a command.
    expect(w.ran).toEqual([]);
    await ui.unmount();
  }
});

test("heavy turn: 15 requests in one turn warn in the Context and Cost cards; a normal turn clears it", async ($, on) => {
  const w = world(on);
  await start($, "desktop");
  await measure($);
  for (let i = 0; i < 15; i++) await step($);
  // Mid-turn: the warning is already there.
  let ui = await band($, "desktop", { bodyColumns: 130 });
  expect(await texts(ui)).toMatch(/⚠ Heavy turn: 15 steps/);
  await ui.unmount();
  w.usage = { ...w.usage, cost: { usd: 9.5 } };
  await complete($);
  ui = await band($, "desktop", { bodyColumns: 130 });
  expect(await texts(ui)).toMatch(/⚠ Heavy turn: 15 steps · .*≈ \$5\.18/);
  await ui.unmount();
  // A normal turn: one request, small cost.
  w.usage = { ...w.usage, cost: { usd: 9.6 } };
  await step($);
  await complete($);
  ui = await band($, "desktop", { bodyColumns: 130 });
  expect(await texts(ui)).not.toContain("Heavy turn");
  await ui.unmount();
});

test("heavy turn: +40k of context in one turn is enough", async ($, on) => {
  const w = world(on);
  await start($, "desktop");
  await measure($);
  await step($);
  w.usage = { ...w.usage, context: { tokens: 160_000, window: 1_000_000, percent: 16 } };
  await complete($);
  const ui = await band($, "desktop", { bodyColumns: 130 });
  expect(await texts(ui)).toMatch(/⚠ Heavy turn: 1 step · \+53k/);
  await ui.unmount();
});

test("spend by effort and the output and thinking share, in the Cost and Models cards", async ($, on) => {
  const w = world(on);
  await start($, "desktop");
  await measure($);
  await step($, { effort: "xhigh" });
  await step($, { effort: "xhigh" });
  await step($, { effort: "medium" });
  await complete($);
  const ui = await band($, "desktop", { bodyColumns: 130 });
  const all = await texts(ui);
  expect(all).toMatch(/By effort: xhigh ≈ \$\d+\.\d\d \((6[67])%\) · med ≈ \$\d+\.\d\d \((3[34])%\)/);
  expect(all).toMatch(/Output & thinking: \d+% of cost \(< 1% of tokens\)/);
  await ui.unmount();
});

test("none of the insights is stored: the session entry keeps its v1.0.0 fields", async ($, on) => {
  const w = world(on);
  await busyDay($, w);
  for (let i = 0; i < 15; i++) await step($, { effort: "xhigh" });
  await complete($);
  const entry = JSON.parse(w.writes["turns:session-1"].at(-1) as string);
  expect(Object.keys(entry)).toEqual(["v", "at", "readings", "cache", "compacted", "seenTtl", "saved", "lastPrompt", "lastPrompt5h", "team", "main", "mainEffort"]);
  expect(JSON.stringify(entry)).not.toMatch(/Heavy|busts|byEffort|outUsd/);
});

test("heavy turn: ≈ $5 alone is enough, mid-turn too; a light turn shows nothing", async ($, on) => {
  const w = world(on);
  await start($, "desktop");
  await measure($);
  // A light turn: one request, a small context gain, a few cents.
  await step($);
  w.usage = { ...w.usage, context: { tokens: 110_000, window: 1_000_000, percent: 11 }, cost: { usd: 4.4 } };
  await complete($);
  let ui = await band($, "desktop", { bodyColumns: 130 });
  expect(await texts(ui)).not.toContain("Heavy turn");
  await ui.unmount();
  // Three requests, each with 100k of output: over $5 at list prices, few steps, no context growth.
  w.stepUsage = { input_tokens: 300, cache_read_input_tokens: 109_000, cache_creation_input_tokens: 700, output_tokens: 100_000 };
  for (let i = 0; i < 3; i++) await step($);
  ui = await band($, "desktop", { bodyColumns: 130 });
  const all = await texts(ui);
  expect(all).toMatch(/⚠ Heavy turn: 3 steps · ≈ \$\d+\.\d\d/);
  // In the Cost card too, not only the Context card.
  const costCard = await ui.find({ type: "Box", key: "cost" });
  expect(JSON.stringify(costCard)).toContain("Heavy turn");
  await ui.unmount();
});

test("heavy turn: no false warning on a session's first turn, which has no reading to start from", async ($, on) => {
  const w = world(on, { usage: { startedAt: NOW, context: { tokens: 0, window: 1_000_000, percent: 0 }, rateLimits: LIMITS, cost: { usd: 0 } } });
  await start($);
  await step($);
  let ui = await band($, "terminal");
  expect(await texts(ui)).not.toContain("Heavy turn");
  await ui.unmount();
  w.usage = { ...w.usage, context: { tokens: 100_500, window: 1_000_000, percent: 10 }, cost: { usd: 0.4 } };
  await complete($);
  await hud($, "expand");
  ui = await band($, "terminal");
  expect(await texts(ui)).not.toContain("Heavy turn");
  await ui.unmount();
});

test("a subagent's requests move neither the live context nor the heavy-turn count", async ($, on) => {
  const w = world(on);
  withAgent(w);
  await start($, "desktop");
  await measure($);
  await step($);
  w.stepUsage = { input_tokens: 5_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 100 };
  for (let i = 0; i < 20; i++) await step($, { agentId: "a1", model: "claude-haiku-5-5", effort: "medium" });
  const ui = await band($, "desktop", { bodyColumns: 130 });
  const all = await texts(ui);
  // The main thread's live context (100k), not the subagent's 5k prompt.
  expect(all).toContain("100k");
  expect(all).not.toContain("Heavy turn");
  await ui.unmount();
});

test("after /model the live context waits for the turn's reading instead of using the old window", async ($, on) => {
  const w = world(on, { usage: { startedAt: NOW, context: { tokens: 180_000, window: 200_000, percent: 90 }, rateLimits: LIMITS, cost: { usd: 1 } } });
  await start($);
  w.stepUsage = { input_tokens: 300, cache_read_input_tokens: 178_000, cache_creation_input_tokens: 1_700, output_tokens: 500 };
  await step($, { model: "claude-sonnet-5-5" });
  w.usage = { ...w.usage, context: { tokens: 181_000, window: 200_000, percent: 91 } };
  await complete($);
  // /model to a 1M model: a 250k prompt would read 125% of the old window.
  w.stepUsage = { input_tokens: 300, cache_read_input_tokens: 0, cache_creation_input_tokens: 249_700, output_tokens: 500 };
  await step($, { model: "claude-opus-5-5" });
  let ui = await band($, "terminal");
  let row = await texts(ui);
  expect(row).not.toMatch(/125%|250k/);
  expect(row).toContain("181k");
  await ui.unmount();
  w.usage = { ...w.usage, context: { tokens: 250_000, window: 1_000_000, percent: 25 } };
  await complete($);
  ui = await band($, "terminal");
  row = await texts(ui);
  expect(row).toContain("250k");
  await ui.unmount();
});

test("weekly-only plan: the day budget follows the 7d switch, on the desktop as in the terminal", async ($, on) => {
  const week = [{ kind: "seven_day", percentUsed: 59, resetsAt: iso(3 * DAY) }];
  const w = world(on, { usage: { startedAt: NOW, context: CONTEXT, rateLimits: week, cost: { usd: 4.32 } } });
  await start($, "desktop");
  await measure($, { rateLimits: week });
  let ui = await band($, "desktop", { bodyColumns: 200 });
  expect((await rowsOf(ui))[0]).toEqual(["context", "day", "gauge-seven_day"]);
  await ui.unmount();
  // The 5h switch has nothing to hide here.
  await hud($, "toggle 5h");
  ui = await band($, "desktop", { bodyColumns: 200 });
  expect((await rowsOf(ui)).flat()).toContain("day");
  await ui.unmount();
  await hud($, "toggle 5h");
  await hud($, "toggle 7d");
  ui = await band($, "desktop", { bodyColumns: 200 });
  const keys = (await rowsOf(ui)).flat();
  expect(keys).not.toContain("day");
  expect(keys).not.toContain("gauge-seven_day");
  await ui.unmount();
  const row = await band($, "terminal");
  expect(await texts(row)).not.toMatch(/\/day/);
  await row.unmount();
  expect(w.ran).toEqual([]);
});

test("the card's last switch on is refused with a toast; another session's stored choice never blocks a valid press", async ($, on) => {
  let other = false;
  const onlyCache = { context: false, fiveHour: false, sevenDay: false, cache: true, cost: false, saved: false, models: false };
  on("store.get", { key: /^prefs$/ }, (_$: any, e: any, next: any) => (other ? { value: onlyCache } : next(e)));
  const w = world(on);
  await busyDay($, w);
  // Another session stored "cache only"; this one shows all seven. Hiding Cache here is valid.
  other = true;
  let ui = await barsTab($, "desktop", { bodyColumns: 130 });
  await ui.press({ key: "pill-cache" });
  expect(w.toasts).not.toContain("At least one pill stays on: switch another one on first.");
  expect(JSON.parse(w.prefs.at(-1) as string)).toEqual({ ...SEVEN, cache: false });
  await ui.unmount();
  other = false;
  // Down to one pill in this session, then a press on it: refused, with a toast.
  for (const name of ["context", "5h", "7d", "cost", "saved"]) await hud($, `toggle ${name}`);
  ui = await band($, "desktop", { bodyColumns: 130 });
  await ui.press({ key: "pill-models" });
  expect(w.toasts).toContain("At least one pill stays on: switch another one on first.");
  expect((await ui.find({ type: "Button", key: "pill-models" }))?.props.label).toBe("✓ Models");
  await ui.unmount();
});

// ---------- Usage stats (v1.2.0) ----------

// The local calendar day, as the mod keys it.
const dk = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const hours = (h: number, n: number) => Array.from({ length: 24 }, (_, i) => (i === h ? n : 0));
const tileOf = async (ui: any, key: string) => JSON.stringify(await ui.find({ type: "Box", key: `tile-${key}` }));

test("usage stats: the session's entry keeps numbers and model ids only, under stats:<session id>", async ($, on) => {
  const w = world(on);
  w.agents = [{ id: "a1", status: "running", description: "scan the secret-project repo", type: "general-purpose" }];
  await busyDay($, w);
  await step($, { agentId: "a1", model: "claude-haiku-5-5", effort: "medium" });
  await complete($);
  const entry = JSON.parse(w.writes["stats:session-1"].at(-1) as string);
  expect(Object.keys(entry)).toEqual(["v", "at", "start", "days"]);
  expect(entry.start).toBe(dk(NOW));
  const day = entry.days[dk(NOW)];
  expect(Object.keys(day)).toEqual(["m", "h", "u", "v"]);
  // Two prompts and two replies on the main thread; a subagent's request adds tokens only.
  expect(day.m).toBe(4);
  expect(day.h).toEqual(hours(new Date(NOW).getHours(), 4));
  expect(Object.keys(day.u).sort()).toEqual(["claude-haiku-5-5", "claude-opus-5-5"]);
  expect(day.u["claude-opus-5-5"].slice(0, 5)).toEqual([2, 600, 1000, 196_000, 3_400]);
  expect(day.u["claude-haiku-5-5"].slice(0, 5)).toEqual([1, 300, 500, 98_000, 1_700]);
  expect(day.v).toBeGreaterThan(0);
  // Only numbers, day keys and model ids: no prompt, answer or task text.
  const text = JSON.stringify(entry);
  expect(text).not.toMatch(/hello|secret|scan|repo/);
  const strings: string[] = [];
  (function walk(v: any) {
    if (typeof v === "string") strings.push(v);
    else if (v && typeof v === "object") for (const k of Object.keys(v)) (strings.push(k), walk(v[k]));
  })(entry);
  for (const t of strings) expect(/^(v|at|start|days|m|h|u|\d+|\d{4}-\d\d-\d\d|claude-[a-z0-9-]+)$/.test(t)).toBe(true);
});

test("usage stats: other sessions' days add in, each session counted once; the ranges cut by day", async ($, on) => {
  const other = {
    v: 1,
    at: NOW - HOUR,
    start: dk(NOW - 10 * DAY),
    days: {
      [dk(NOW - 10 * DAY)]: { m: 10, h: hours(15, 10), u: { "claude-sonnet-5-5": [5, 1_000, 2_000, 30_000, 4_000, 1.25] }, v: 0.5 },
      [dk(NOW - DAY)]: { m: 6, h: hours(15, 6), u: { "claude-sonnet-5-5": [3, 500, 500, 10_000, 1_000, 0.5] }, v: 0.1 },
    },
  };
  const w = world(on, { store: { "stats:other": other } });
  await start($, "desktop");
  await measure($);
  await step($);
  await complete($);
  await hud($, "expand");
  let ui = await band($, "desktop");
  expect(await tileOf(ui, "messages")).toContain('"18"');
  expect(await tileOf(ui, "sessions")).toContain('"2"');
  expect(await tileOf(ui, "active")).toContain('"3"');
  // The model with the most requests, and the hour with the most messages.
  expect(await tileOf(ui, "favorite")).toContain("Sonnet 5.5");
  expect(await tileOf(ui, "peak")).toContain("3 PM");
  await ui.press({ key: "range-7" });
  await ui.unmount();
  ui = await band($, "desktop");
  // Ten days ago is outside the last 7: its messages and its session's start go.
  expect(await tileOf(ui, "messages")).toContain('"8"');
  expect(await tileOf(ui, "sessions")).toContain('"1"');
  expect(await tileOf(ui, "active")).toContain('"2"');
  await ui.press({ key: "range-30" });
  await ui.unmount();
  ui = await band($, "desktop");
  expect(await tileOf(ui, "messages")).toContain('"18"');
  expect(w.writes["stats:other"]).toBeUndefined();
  await ui.unmount();
});

test("usage stats: a session idle two days folds into stats-past once; its key goes; nothing counts twice", async ($, on) => {
  const old = { v: 1, at: NOW - 3 * DAY, start: dk(NOW - 3 * DAY), days: { [dk(NOW - 3 * DAY)]: { m: 7, h: hours(9, 7), u: { "claude-opus-5-5": [4, 10, 20, 300, 40, 0.2] }, v: 0 } } };
  const w = world(on, { store: { "stats:old": old } });
  await start($, "desktop");
  await measure($);
  expect(w.deletes).toContain("stats:old");
  const past = JSON.parse(w.writes["stats-past"].at(-1) as string);
  expect(Object.keys(past)).toEqual(["v", "ids", "starts", "days"]);
  expect(past.ids).toEqual([["stats:old", NOW - 3 * DAY]]);
  expect(past.starts).toEqual({ [dk(NOW - 3 * DAY)]: 1 });
  // Loaded again (a press of ▲, /hud expand): the past counts once.
  for (let i = 0; i < 3; i++) await hud($, "expand");
  const ui = await band($, "desktop");
  expect(await tileOf(ui, "messages")).toContain('"7"');
  expect(await tileOf(ui, "sessions")).toContain('"1"');
  expect(w.writes["stats-past"].length).toBe(1);
  await ui.unmount();
});

test("usage stats: a fold another session's write overwrote keeps its key and still counts", async ($, on) => {
  // Every write of the past entry is lost, as when another session writes it at the same moment.
  on("store.set", { key: /^stats-past$/ }, () => ({ value: undefined }));
  const old = { v: 1, at: NOW - 3 * DAY, start: dk(NOW - 3 * DAY), days: { [dk(NOW - 3 * DAY)]: { m: 7, h: hours(9, 7), u: {}, v: 0 } } };
  const w = world(on, { store: { "stats:old": old } });
  await start($, "desktop");
  await measure($);
  expect(w.deletes).not.toContain("stats:old");
  await hud($, "expand");
  const ui = await band($, "desktop");
  expect(await tileOf(ui, "messages")).toContain('"7"');
  expect(await tileOf(ui, "sessions")).toContain('"1"');
  await ui.unmount();
});

test("usage stats: damaged entries are read safely; another version's entry is dropped", async ($, on) => {
  const today = dk(NOW);
  const days = JSON.parse(
    `{"__proto__": {"m": 5}, "not-a-day": {"m": 9}, "${today}": {"m": "7", "h": [1, "x", -3], "u": {"__proto__": [1, 2], "constructor": [1, 1, 1, 1, 1, 1], "claude-sonnet-5-5": [1, 2, 3, 4, 5, 0.25, "x"], "Bad Model!": [9]}, "v": -1}}`,
  );
  const w = world(on, {
    store: {
      "stats:bad": { v: 1, at: NOW - HOUR, start: today, days },
      "stats:future": { v: 99, at: NOW, start: today, days: { [today]: { m: 1000 } } },
      "stats:junk": "junk",
      "stats-past": [1, 2, 3],
    },
  });
  await start($, "desktop");
  await measure($);
  expect(w.deletes).toContain("stats:future");
  expect(w.deletes).toContain("stats:junk");
  await hud($, "expand");
  let ui = await band($, "desktop");
  const all = await texts(ui);
  expect(all).not.toMatch(/NaN|undefined|function|1,000/);
  // The damaged day: no messages ("7" is not a number), one hour, the valid model only.
  expect(await tileOf(ui, "messages")).toContain('"0"');
  expect(await tileOf(ui, "sessions")).toContain('"1"');
  await ui.press({ key: "tab-models" });
  await ui.unmount();
  ui = await band($, "desktop");
  const models = await texts(ui);
  expect(models).toContain("Sonnet 5.5");
  expect(models).not.toMatch(/Bad Model|constructor|__proto__/);
  await ui.unmount();
});

test("usage stats: days older than 27 weeks go; a reload keeps this session's days, counted once", async ($, on) => {
  const own = { v: 1, at: NOW - MIN, start: dk(NOW - 200 * DAY), days: { [dk(NOW - 200 * DAY)]: { m: 50, h: hours(1, 50), u: {}, v: 0 }, [dk(NOW)]: { m: 2, h: hours(new Date(NOW).getHours(), 2), u: { "claude-opus-5-5": [1, 300, 500, 98_000, 1_700, 0.1] }, v: 0 } } };
  const w = world(on, { store: { "stats:session-1": own } });
  await start($, "desktop");
  await measure($);
  await step($);
  await complete($);
  // A reload: the module's own variables start over; the store gives the session its days back.
  await start($, "desktop");
  await measure($);
  await step($);
  await complete($);
  const entry = JSON.parse(w.writes["stats:session-1"].at(-1) as string);
  expect(Object.keys(entry.days)).toEqual([dk(NOW)]);
  expect(entry.days[dk(NOW)].m).toBe(6);
  await hud($, "expand");
  const ui = await band($, "desktop");
  expect(await tileOf(ui, "sessions")).toContain('"1"');
  expect(await tileOf(ui, "messages")).toContain('"6"');
  await ui.unmount();
});

test("usage stats: the heatmap's busiest day is the strongest blue; the others by rank, never below the square root", async ($, on) => {
  const busy = { v: 1, at: NOW - HOUR, start: dk(NOW - 3 * DAY), days: { [dk(NOW - 3 * DAY)]: { m: 1, h: hours(9, 1), u: { "claude-opus-5-5": [1, 400_000, 2_000, 0, 0, 2] }, v: 0 } } };
  const w = world(on, { store: { "stats:busy": busy } });
  await busyDay($, w);
  await hud($, "expand");
  const ui = await band($, "desktop");
  const heat = ((await pictures(ui)) as any[]).find((s) => /^Activity over the last 26 weeks/.test(s.props.alt));
  // 402k tokens three days ago (level 4); today's 201k, half of it: the quieter of two days by
  // rank, raised to level 3 by the square root of its share.
  expect(heat.props.source.match(/fill="#2e87fb"/g)?.length).toBe(1);
  expect(heat.props.source.match(/fill="#3581e3"/g)?.length).toBe(1);
  expect(heat.props.alt).toBe("Activity over the last 26 weeks: 2 active days");
  // The days after today are not drawn: 26 weeks of 7, less the rest of this week.
  expect(heat.props.source.match(/<rect /g)?.length).toBe(26 * 7 - (6 - new Date(NOW).getDay()));
  await ui.unmount();
});

test("usage stats: the book line counts a classic many times over once there are enough tokens", async ($, on) => {
  const big = { v: 1, at: NOW - HOUR, start: dk(NOW - DAY), days: { [dk(NOW - DAY)]: { m: 1, h: hours(9, 1), u: { "claude-opus-5-5": [1, 50_000_000, 0, 0, 0, 250] }, v: 0 } } };
  const w = world(on, { store: { "stats:big": big } });
  await busyDay($, w);
  await hud($, "expand");
  const ui = await band($, "desktop");
  const books = ["A Christmas Carol", "Animal Farm", "The Great Gatsby", "The Hobbit", "Moby-Dick", "War and Peace"];
  const book = books[Math.floor(NOW / DAY) % books.length];
  expect(await texts(ui)).toMatch(new RegExp(`You've used ~[\\d,]+× more tokens than ${book}\\.`));
  expect(await tileOf(ui, "tokens")).toContain("50.2M ≈ $250");
  await ui.unmount();
});

test("usage stats on the terminal, in French: the tabs, tiles, blocks and table", { options: { language: "fr" } }, async ($, on) => {
  const w = world(on);
  w.usage = { ...w.usage, promptCache: WARM };
  await start($, "terminal");
  await measure($, { promptCache: WARM });
  await step($);
  await complete($);
  await hud($, "expand");
  let ui = await band($, "terminal");
  const labels = ((await ui.findAll({ type: "Button" })) as any[]).map((b) => b.props.label);
  for (const word of ["Aperçu", "Modèles", "Pastilles", "Tout", "30 j", "7 j"]) expect(labels).toContain(word);
  const all = await texts(ui);
  for (const word of ["Tokens au total", "Messages", "Jours actifs", "Heure de pointe", "Modèle favori"]) expect(all).toContain(word);
  expect(all).toMatch(/█/);
  await ui.press({ key: "tab-models" });
  await ui.unmount();
  ui = await band($, "terminal");
  const table = await texts(ui);
  for (const word of ["Modèle", "Entrée", "Sortie", "Lu cache", "Écrit cache", "Opus 5.5"]) expect(table).toContain(word);
  expect((await ui.findAll({ type: "Svg" })).length).toBe(0);
  await ui.unmount();
});

test("usage stats: a live session folded by another window, then used again, counts its old days once", async ($, on) => {
  // Another window's fold, as this one's store reads see it: the key gone, the past entry holding it.
  let past: any = null;
  let hidden = false;
  on("store.get", { key: /^stats:session-1$/ }, (_$: any, e: any, next: any) => (hidden ? { value: undefined } : next(e)));
  on("store.get", { key: /^stats-past$/ }, (_$: any, e: any, next: any) => (past ? { value: past } : next(e)));
  on("store.set", { key: /^stats:session-1$/ }, (_$: any, e: any, next: any) => {
    hidden = false;
    return next(e);
  });
  const w = world(on);
  await start($, "desktop");
  await measure($);
  await step($);
  await complete($);
  const written = JSON.parse(w.writes["stats:session-1"].at(-1) as string);
  // Another window folds this one's key while it sits idle, as after a weekend.
  past = { v: 1, ids: [["stats:session-1", written.at]], starts: { [written.start]: 1 }, days: written.days };
  hidden = true;
  await w.clock.advance(3 * DAY);
  await step($);
  await complete($);
  const again = JSON.parse(w.writes["stats:session-1"].at(-1) as string);
  // Only the new day is this key's now; the old one stays in the past entry alone.
  expect(Object.keys(again.days)).toEqual([dk(NOW + 3 * DAY)]);
  await hud($, "expand");
  const ui = await band($, "desktop");
  expect(await tileOf(ui, "messages")).toContain('"4"');
  expect(await tileOf(ui, "sessions")).toContain('"1"');
  expect(await tileOf(ui, "active")).toContain('"2"');
  await ui.unmount();
});

test("usage stats: a key folded before is deleted, not counted again; one used after its fold counts its new days", async ($, on) => {
  const day = dk(NOW - 5 * DAY);
  const store = {
    "stats-past": { v: 1, ids: [["stats:done", NOW - 5 * DAY], ["stats:back", NOW - 5 * DAY]], starts: { [day]: 2 }, days: { [day]: { m: 10, h: hours(9, 10), u: {}, v: 0 } } },
    "stats:done": { v: 1, at: NOW - 5 * DAY, start: day, days: { [day]: { m: 5, h: hours(9, 5), u: {}, v: 0 } } },
    "stats:back": { v: 1, at: NOW - HOUR, start: dk(NOW), days: { [dk(NOW)]: { m: 3, h: hours(9, 3), u: {}, v: 0 } } },
  };
  const w = world(on, { store });
  await start($, "desktop");
  await measure($);
  expect(w.deletes).toContain("stats:done");
  expect(w.deletes).not.toContain("stats:back");
  await hud($, "expand");
  const ui = await band($, "desktop");
  // 10 in the past entry, 3 new from "back"; two sessions in all (back's start is already past).
  expect(await tileOf(ui, "messages")).toContain('"13"');
  expect(await tileOf(ui, "sessions")).toContain('"2"');
  await ui.unmount();
});

test("usage stats: by the calendar near midnight, across daylight-saving changes; the 30-day range cuts at its 30th day", async ($, on) => {
  // 23:30 local on the test day: no day key may shift, whatever the zone's DST dates.
  const d0 = new Date(NOW);
  const late = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate(), 23, 30).getTime();
  const back = (n: number) => dk(new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() - n, 12).getTime());
  const days: Record<string, any> = {};
  // One message on each of 32 days spread over 26 weeks (spanning both DST changes of most zones).
  const offsets = [1, 29, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 170, 175, 178, 180, 181, 182, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  for (const n of offsets) days[back(n)] = { m: 1, h: hours(12, 1), u: { "claude-opus-5-5": [1, 1000, 0, 0, 0, 0.01] }, v: 0 };
  const w = world(on, { store: { "stats:other": { v: 1, at: NOW - HOUR, start: back(182), days } } });
  await w.clock.advance(late - NOW);
  await start($, "desktop");
  await measure($);
  await hud($, "expand");
  let ui = await band($, "desktop");
  const heat = ((await pictures(ui)) as any[]).find((s) => /^Activity over the last 26 weeks/.test(s.props.alt));
  // The heatmap reaches 25 weeks back plus this week's days so far; the "All" range, 182 days.
  const shown = offsets.filter((n) => n <= 25 * 7 + d0.getDay()).length;
  expect(heat.props.alt).toBe(`Activity over the last 26 weeks: ${shown} active days`);
  // "All" is the last 182 days: 181 days back is in, 182 is not.
  expect(await tileOf(ui, "messages")).toContain(`"${offsets.filter((n) => n <= 181).length}"`);
  await ui.press({ key: "range-30" });
  await ui.unmount();
  ui = await band($, "desktop");
  // Days 1 to 29 back and today are the last 30; day 30 is not: offsets 1-11 and 29.
  expect(await tileOf(ui, "messages")).toContain('"12"');
  await ui.unmount();
});

test("usage stats: a damaged huge number never sums to Infinity; more models than the cap join Others", async ($, on) => {
  const u: Record<string, number[]> = {};
  for (let i = 0; i < 20; i++) u[`claude-test-${i}`] = [1, 100, 0, 0, 0, 0.01];
  const store = {
    "stats:evil": { v: 1, at: NOW - HOUR, start: dk(NOW), days: { [dk(NOW)]: { m: 1e308, h: hours(3, 1e308), u: { "claude-opus-5-5": [1e308, 1e308, 1e308, 1e308, 1e308, 1e308] }, v: 1e308 } } },
    "stats:evil2": { v: 1, at: NOW - HOUR, start: dk(NOW), days: { [dk(NOW)]: { m: 1e308, h: hours(3, 1e308), u, v: 0 } } },
  };
  const w = world(on, { store });
  await start($, "terminal");
  await measure($);
  await hud($, "expand");
  let ui = await band($, "terminal");
  // The card drew with its buttons (the fallback line has none), and no Infinity or NaN.
  expect(await ui.find({ type: "Button", key: "tab-models" })).toBeDefined();
  expect(await texts(ui)).not.toMatch(/Infinity|NaN/);
  await ui.press({ key: "tab-models" });
  await ui.unmount();
  ui = await band($, "terminal");
  const table = await texts(ui);
  expect(table).toContain("Others");
  expect(table).not.toMatch(/Infinity|NaN/);
  await ui.unmount();
  expect(w.ran).toEqual([]);
});

// ---------- v1.3.0: a quieter look ----------

test("pills: a hairline border while all is well, the full border in amber and red; a soft dot between a pill's parts", async ($, on) => {
  const w = world(on);
  await busyDay($, w);
  let ui = await band($, "desktop", { bodyColumns: 130 });
  for (const key of ["context", "gauge-five_hour", "cache", "cost", "saved", "models"]) {
    const pill = await ui.find({ type: "Box", key });
    expect(pill.props.borderColor).toMatch(/,0\.16\)$/);
  }
  expect(await pillAt(ui, "cost")).toMatch(/ · \+\$/);
  expect(await texts(ui)).not.toContain("│");
  await ui.unmount();
  // An expired cache: red, with its full border.
  w.usage = { ...w.usage, context: { tokens: 150_000, window: 1_000_000, percent: 15 }, promptCache: { isWarm: false, expiresAt: NOW + HOUR, ttl: "1h" } };
  await measure($, { context: { tokens: 150_000, window: 1_000_000, percent: 15 }, promptCache: { isWarm: false, expiresAt: NOW + HOUR, ttl: "1h" } });
  await w.clock.advance(2 * HOUR);
  ui = await band($, "desktop", { bodyColumns: 130 });
  expect((await ui.find({ type: "Box", key: "cache" })).props.borderColor).toBe("rgba(214,69,69,0.36)");
  // Icons are 14 px (13 px for the small ones), crisp vector pictures.
  for (const s of (await pictures(ui)) as any[]) if (/^(Prompt cache|Session cost|Savings|Model and effort)$/.test(s.props.alt)) expect(s.props.width).toBe(14);
  await ui.unmount();
});

test("the heatmap's four blues each keep 3:1 contrast on the app's dark and light backgrounds, and differ", async ($, on) => {
  const big = { v: 1, at: NOW - HOUR, start: dk(NOW - 9 * DAY), days: {} as Record<string, any> };
  // Four days at 1, 15, 40 and 100% of the busiest (one outlier): by the square root, levels 1 to 4.
  for (const [n, tokens] of [[9, 10_000], [8, 150_000], [7, 400_000], [6, 1_000_000]] as const) big.days[dk(NOW - n * DAY)] = { m: 1, h: hours(9, 1), u: { "claude-opus-5-5": [1, tokens, 0, 0, 0, 0.01] }, v: 0 };
  const w = world(on, { store: { "stats:big": big } });
  await start($, "desktop");
  await measure($);
  await hud($, "expand");
  const ui = await band($, "desktop");
  const heat = ((await pictures(ui)) as any[]).find((s) => /^Activity over the last 26 weeks/.test(s.props.alt));
  const fills = [...new Set((heat.props.source.match(/fill="#[0-9a-f]{6}"/g) ?? []).map((f: string) => f.slice(6, 13)))];
  expect(fills.sort()).toEqual(["#2e87fb", "#3581e3", "#427ac3", "#547196"].sort());
  for (const color of fills) for (const back of ["#262624", "#1f1e1d", "#faf9f5", "#ffffff"]) expect(contrastOn(color as string, "rgba(0,0,0,0.0)", back)).toBeGreaterThanOrEqual(3);
  await ui.unmount();
  expect(w.ran).toEqual([]);
});

test("the heatmap spreads skewed days over all four blues: one huge day does not dim the rest", async ($, on) => {
  const days: Record<string, any> = {};
  // 40 ordinary days of 1 to 40 million tokens, and one day of 2 billion.
  for (let n = 1; n <= 40; n++) days[dk(NOW - n * DAY)] = { m: 1, h: hours(9, 1), u: { "claude-opus-5-5": [1, n * 1_000_000, 0, 0, 0, 0.01] }, v: 0 };
  days[dk(NOW - 41 * DAY)] = { m: 1, h: hours(9, 1), u: { "claude-opus-5-5": [1, 2_000_000_000, 0, 0, 0, 1] }, v: 0 };
  const w = world(on, { store: { "stats:skew": { v: 1, at: NOW - HOUR, start: dk(NOW - 41 * DAY), days } } });
  await start($, "desktop");
  await measure($);
  await hud($, "expand");
  const ui = await band($, "desktop");
  const heat = ((await pictures(ui)) as any[]).find((s) => /^Activity over the last 26 weeks/.test(s.props.alt));
  const count = (c: string) => heat.props.source.split(`fill="${c}"`).length - 1;
  // About a quarter of the 41 days at each level; the huge day among the strongest.
  for (const c of ["#547196", "#427ac3", "#3581e3"]) expect(count(c)).toBeGreaterThanOrEqual(9);
  expect(count("#2e87fb")).toBeGreaterThanOrEqual(9);
  await ui.unmount();
  expect(w.ran).toEqual([]);
});

// ---------- v1.4.0: the history the importer writes ----------

// The importer's golden output, tests/fixtures/init-stats-past.json, inlined on this one line
// because the kit loads code files only. scripts/init.test.mjs parses this line and fails if it
// differs from the fixture, so the two cannot drift.
const IMPORTED: any = {"v":1,"ids":[["stats:backfill-v1",1796817600000]],"starts":{"2026-11-03":2,"2026-11-05":1,"2026-11-06":1},"days":{"2026-11-03":{"m":8,"h":[0,0,0,0,0,0,0,0,0,0,3,0,0,0,0,2,0,0,0,0,0,2,1,0],"u":{"claude-future-9":[1,10,20,0,0,0],"claude-haiku-4-5":[2,2050,760,6000,0,0.00645],"claude-haiku-5-5":[1,400000,1000,0,0,0.2025],"claude-opus-4-8":[1,100,400,20000,3000,0.043],"claude-sonnet-4-6":[1,10,200,30000,500,0.013905],"other":[1,1,2,0,0,0]},"v":0.1764},"2026-11-04":{"m":2,"h":[0,0,0,0,0,0,0,0,0,2,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"u":{"claude-sonnet-5-5":[1,20,30,4000,100,0.00099]},"v":0.0076},"2026-11-05":{"m":2,"h":[0,0,0,0,0,0,0,0,0,0,0,2,0,0,0,0,0,0,0,0,0,0,0,0],"u":{"claude-opus-5":[1,300,900,10000,2000,0.049]},"v":0.045},"2026-11-06":{"m":16,"h":[0,0,0,0,0,0,0,0,15,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"u":{"claude-opus-4-7":[1,5000,1000,0,0,0.05],"claude-test-01":[1,10,1,0,0,0],"claude-test-02":[1,20,2,0,0,0],"claude-test-03":[1,30,3,0,0,0],"claude-test-04":[1,40,4,0,0,0],"claude-test-05":[1,50,5,0,0,0],"claude-test-06":[1,60,6,0,0,0],"claude-test-07":[1,70,7,0,0,0],"claude-test-08":[1,80,8,0,0,0],"claude-test-09":[1,90,9,0,0,0],"claude-test-10":[1,100,10,0,0,0],"claude-test-11":[1,110,11,0,0,0],"other":[3,390,39,0,0,0]},"v":0}}};

const sumOf = (list: number[]) => list.reduce((a, b) => a + b, 0);

test("imported history: the card shows the importer's stats-past entry exactly, on All and on the Models tab", async ($, on) => {
  const w = world(on, { store: { "stats-past": IMPORTED } });
  await start($, "desktop");
  await measure($);
  await hud($, "expand");
  let ui = await band($, "desktop");
  await ui.press({ key: "range-all" });
  await ui.unmount();
  ui = await band($, "desktop");
  const days = Object.values<any>(IMPORTED.days);
  // Computed from the fixture, not copied from the card.
  const rows = days.flatMap((d) => Object.values<number[]>(d.u));
  expect(sumOf(days.map((d) => d.m))).toBe(28);
  expect(sumOf(Object.values<number>(IMPORTED.starts))).toBe(4);
  expect(sumOf(rows.map((r) => r[1] + r[2] + r[3] + r[4]))).toBe(488_558);
  expect(await tileOf(ui, "tokens")).toContain('"489k ≈ $0.37"');
  expect(await tileOf(ui, "messages")).toContain(`"${sumOf(days.map((d) => d.m))}"`);
  expect(await tileOf(ui, "sessions")).toContain(`"${sumOf(Object.values<number>(IMPORTED.starts))}"`);
  expect(await tileOf(ui, "active")).toContain(`"${days.length}"`);
  // The hour with the most messages, summed over the days.
  const hourTotals = Array.from({ length: 24 }, (_, i) => sumOf(days.map((d) => d.h[i])));
  expect(hourTotals.indexOf(Math.max(...hourTotals))).toBe(8);
  expect(await tileOf(ui, "peak")).toContain('"8 AM"');
  // The model with the most requests: the fixture's day of 15 models keeps 12 and folds 3 requests into "other", and an odd model name adds 1.
  const requests: Record<string, number> = {};
  for (const d of days) for (const [id, r] of Object.entries<number[]>(d.u)) requests[id] = (requests[id] ?? 0) + r[0];
  expect(Object.entries(requests).sort((a, b) => b[1] - a[1])[0]).toEqual(["other", 4]);
  expect(await tileOf(ui, "favorite")).toContain('"other"');
  expect(await texts(ui)).not.toMatch(/NaN|undefined|Infinity/);
  await ui.press({ key: "tab-models" });
  await ui.unmount();
  ui = await band($, "desktop");
  const table = await texts(ui);
  for (const word of ["Haiku 5.5", "Opus 4.7", "Opus 5", "Opus 4.8", "Sonnet 4.6", "Others"]) expect(table).toContain(word);
  expect(table).toContain("Total spent ≈ $0.37 · saved ≈ $0.23 by the prompt cache");
  expect(table).not.toMatch(/NaN|undefined|Infinity/);
  await ui.unmount();
  // Reading the history never writes it back, and the card never runs a command.
  expect(w.writes["stats-past"]).toBeUndefined();
  expect(w.deletes).toEqual([]);
  expect(w.ran).toEqual([]);
});

test("imported history: a fold of another session keeps every imported day, start and the marker intact", async ($, on) => {
  const old = { v: 1, at: NOW - 3 * DAY, start: dk(NOW - 3 * DAY), days: { [dk(NOW - 3 * DAY)]: { m: 7, h: hours(9, 7), u: { "claude-opus-5-5": [4, 10, 20, 300, 40, 0.2] }, v: 0 } } };
  const w = world(on, { store: { "stats-past": IMPORTED, "stats:old": old } });
  await start($, "desktop");
  await measure($);
  // A session idle two days folded into the entry the importer wrote.
  expect(w.deletes).toContain("stats:old");
  const past = JSON.parse(w.writes["stats-past"].at(-1) as string);
  expect(Object.keys(past)).toEqual(["v", "ids", "starts", "days"]);
  expect(past.v).toBe(1);
  // The marker stays first, the folded session follows it.
  expect(past.ids).toEqual([...IMPORTED.ids, ["stats:old", NOW - 3 * DAY]]);
  expect(past.starts).toEqual({ ...IMPORTED.starts, [dk(NOW - 3 * DAY)]: 1 });
  // Every imported day is as the importer wrote it; the folded day is the only addition.
  expect(Object.keys(past.days).sort()).toEqual([...Object.keys(IMPORTED.days), dk(NOW - 3 * DAY)].sort());
  for (const [k, d] of Object.entries(IMPORTED.days)) expect(past.days[k]).toEqual(d);
  expect(past.days[dk(NOW - 3 * DAY)].m).toBe(7);
  // The strings the entry holds: day keys, model ids and the marker, nothing else.
  const strings: string[] = [];
  (function walk(v: any) {
    if (typeof v === "string") strings.push(v);
    else if (v && typeof v === "object") for (const k of Object.keys(v)) (strings.push(k), walk(v[k]));
  })(past);
  for (const t of strings) expect(/^(v|ids|starts|days|m|h|u|\d+|\d{4}-\d\d-\d\d|claude-[a-z0-9._-]+|other|stats:[a-z0-9-]+)$/.test(t)).toBe(true);
  await hud($, "expand");
  const ui = await band($, "desktop");
  // The imported 28 messages and 4 sessions, plus the folded 7 and 1.
  expect(await tileOf(ui, "messages")).toContain('"35"');
  expect(await tileOf(ui, "sessions")).toContain('"5"');
  expect(await tileOf(ui, "active")).toContain('"5"');
  await ui.unmount();
});
