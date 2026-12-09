# Token Usage Hub

[![audit](https://github.com/anirudhraj-sharma/token-usage-hub/actions/workflows/audit.yml/badge.svg)](https://github.com/anirudhraj-sharma/token-usage-hub/actions/workflows/audit.yml)

A passive usage HUD for Claude Code (terminal CLI and the Desktop app). It shows one compact row above the prompt and opens into a small dashboard when you ask for it.

The whole mod is **one plain, unminified ES module**, [`hooks/token-usage-hub.mjs`](hooks/token-usage-hub.mjs), with **zero runtime dependencies**: no `package.json`, no `npm install`, no build step, nothing downloaded. Its only import is Claude Code's own mod API. You can read every line it runs.

> [!TIP]
> **Run it locally without worry.**
> - **No auto-updates.** Installed from a folder, it runs exactly the files in that folder. Claude Code never fetches a folder marketplace.
> - **No npm, no build.** Clone, check out the tag, install. Nothing else runs.
> - **Works offline.** The mod makes no network calls, so it needs no connection of its own.
> - **Try it first, install nothing:** `claude --plugin-dir <folder>` loads it for one session only.
> - **Nothing left running after uninstall.** It starts no background task or program. It never writes credential, login or settings files. (The install command adds two entries to your user settings; the two remove commands below take them out again.)
> - **Check it in three commands** (from the cloned folder):
>   ```powershell
>   Get-FileHash hooks\token-usage-hub.mjs -Algorithm SHA256   # Windows; macOS: shasum -a 256 hooks/token-usage-hub.mjs
>   ```
>   ```powershell
>   node scripts/audit.mjs
>   ```
>   ```powershell
>   claude plugin validate . --json
>   ```

## Zero Telemetry & Verify It Yourself (30 Seconds)

What this mod promises, exactly:

- **Zero network.** No `fetch`, no sockets, no requests to `api.anthropic.com` or any other host.
- **Zero telemetry.** Nothing about you or your sessions leaves your computer. There is no analytics, no phone-home, no crash report.
- **Zero extra Anthropic requests and zero model tokens.** It never counts tokens with the API, never polls a usage endpoint, and never adds anything to the system prompt, the messages or the tools. Watching costs nothing.
- **It only observes.** It shows numbers that Claude Code already pushes to every mod after each turn: context size, plan limits, prompt-cache state, cost and subagent usage.
- **Zero file reads.** The usage stats in the card (tiles, heatmap, models table) come only from the mod's own store, counted from those pushed numbers. It never reads `~/.claude/stats-cache.json`, your transcripts, or any other file, so the stats start on the day you install v1.2.0 and fill in from there.

What it does not claim: it is not a sandbox and does not protect you from other plugins. The guarantees above are about this module only.

**30-second check** (from the cloned folder, Node.js 18 or later):

1. Compare the file hash with the one below (case does not matter):

   | System | Command |
   | --- | --- |
   | Windows (PowerShell) | `Get-FileHash hooks\token-usage-hub.mjs -Algorithm SHA256` |
   | macOS | `shasum -a 256 hooks/token-usage-hub.mjs` |
   | Linux | `sha256sum hooks/token-usage-hub.mjs` |

   Expected SHA-256 of `hooks/token-usage-hub.mjs` for **v1.3.0**:
   `03C87D54A215CBE30F09005785018D8D0DA95CFD1AB9B2DB02FC1ABF0AC5C8BE`

2. Run the audit: `node scripts/audit.mjs`. It ends with `AUDIT PASSED`, or names each rule that failed.
3. Ask Claude Code what the module can reach: `claude plugin validate . --strict`, then `claude plugin validate . --json`.

### Five layers of verification

No single scanner proves that code is safe. Each layer below checks something different; together they leave little room to hide.

1. **Claude Code's own validator.** `claude plugin validate . --strict` must exit 0. Then `claude plugin validate . --json` and read the module's `uses`:
   - `uses.calls` is the exact list of `$` calls in the code, refreshed for v1.3.0. It is these 17 (two fewer than v1.2.0): `agent.list`, `clock.every`, `clock.now`, `command.register`, `env.get`, `session.id`, `session.model`, `session.usage`, `state.get`, `state.set`, `store.delete`, `store.get`, `store.keys`, `store.set`, `ui.invalidate`, `ui.resolve`, `ui.toast`. `command.run` and `clock.after` are gone in v1.3.0: the mod is strictly read-only. There is no `http`, `fs`, `process` or `prompt` call: the stats card reads no file.
   - `uses.hosts.named` is `[]`: the module names no host.
   - `breaksPromptCache` is `false`.
   - The top-level `hosts.unread` is `[]`: since v1.3.0 the mod has no process note at all, because it runs no command.
2. **NVIDIA SkillSpector**, a static scanner for agent skills and plugins: <https://github.com/NVIDIA/SkillSpector>. With `--no-llm` it runs fully offline and needs no API key:
   ```powershell
   skillspector scan ./hooks/token-usage-hub.mjs --no-llm
   ```
   ```powershell
   skillspector scan . --no-llm
   ```
   For v1.3.0 (SkillSpector 2.13.9) both scans report a risk score of **0/100** and "No security issues detected". The recommendation still reads `CAUTION` and the inspection is marked `partial`: without its LLM stage, the static parser cannot fully resolve every expression in a 3,000-line module. That is the scanner stating its own limits, and it is why the other four layers exist.
3. **The test suite.** `claude plugin test .` runs 98 tests in Claude Code's mod test kit. Among them: hours of replayed events never run a command or compact on their own; every observing hook passes its event's result on unchanged; no `$.command.run` call is ever made (the audit script, run apart from the tests, enforces that none is even written; the kit's own spy is shown to record a command when one is run); the store keeps no prompt, answer or task text, and its `prefs` key holds exactly seven booleans; the Desktop band stays two lines at every width from 30 to 220 columns, and one column more never takes a word away; every pill icon keeps 3:1 contrast on dark and light backgrounds. Since v1.1.0 also: the Desktop lean preset gives one row of 5h · 7d · Cache · Cost · Saved and the ▲ at 720 px in 13, 14 and 15 px fonts; six or seven pills keep the two rows; the stored switches are exactly seven booleans (anything else reads as shown, extra keys are dropped) and one always stays on; mid-turn the context shows the latest request's tokens, never `☀ 0`; the cache-bust count, the cold-compact nudge, the heavy-turn warning and the spend by effort appear where they should; none of them is stored. Since v1.2.0 also: a session's stats entry holds only numbers, day keys and model ids (no prompt, answer or task text); other sessions' days add in and each session counts once; the 7-day and 30-day ranges cut by day; a session idle for two days folds into `stats-past` exactly once, and a fold that another session's write overwrote keeps its key and still counts; a window folded by another while still open counts its old days once; damaged or other-version entries are read safely or dropped, and a damaged huge number never shows as `Infinity`; more than 12 models a day join "Others"; days older than 27 weeks go; a reload keeps the session's own days; days follow the calendar near midnight across daylight-saving changes; the heatmap's busiest day is the strongest blue; the terminal card draws shaded blocks and no pictures. Since v1.3.0 also: there is no Compact button on either surface, in any state, and a full session (every tab, range, chip and preset pressed, compactions observed, a cold cache) calls no command at all; every header and Bars-tab control is a plain button, and on the desktop each holds its own card box (no frame around a button, so no double box on hover), the active tab and range on a raised segment in bold and the others dim, each group on its own soft track; the cold-cache hint names `/compact` in the Cache hover card and runs nothing; the switches live in the card's Bars tab, as chips, on every surface; the desktop card draws no border of its own, its tiles are flat with a hairline edge; the heatmap's four blues each keep 3:1 contrast on dark and light backgrounds, and skewed days with one huge outlier still spread over all four; pills keep a hairline border while all is well and the full one in amber and red, with a soft dot between their parts.
4. **The static audit.** `node scripts/audit.mjs` is a zero-dependency script that greps the module for every forbidden pattern (network, files, programs, commands, timers, `eval`, prompt or answer hooks, automatic compaction) and counts the allowed ones exactly (zero `$.command.run`, one `$.clock.every`, zero `$.clock.after`, six `$.store.set`). It fails on any `$.fs` call, so the stats can never read a file. `$.command` and `$.clock` are reached only as `$.command.register(` and `$.clock.now(` or `.every(`, so the two zero counts cannot be sidestepped by an alias. It also checks the store closely: it is reached only as `$.store.get/set/keys/delete(` (no alias or computed name); it has exactly six keys (`limits`, `week`, `turns:`, `prefs`, `stats:`, `stats-past`); each write is one fixed line; a session entry has a fixed list of fields; only a seven-boolean function builds what goes under `prefs`; the stats key is only ever `stats:<this session's id>` and is never changed in place; a stats day is one fixed numbers-only shape; only two counting functions add to it; and both stats writes pass their days through one cleaning function, `daysOf`, whose every line the audit fixes, so even a changed counter could not write text. A key named `context` (which could hand text to the model) fails everywhere but on the eight exact lines of the seven pill switches. The module has no block comments, so no code can hide from these checks behind one. The same audit runs in [GitHub Actions](.github/workflows/audit.yml) on every push and pull request, with read-only permissions, no secrets and no installs.
5. **Pin and hash.** Install from the tag (`git checkout v1.3.0`), compare the SHA-256 above, and read the single `.mjs` yourself. You can also ask Claude to review it with `/security-review`.

See [SECURITY.md](SECURITY.md) for the full list of invariants and how to report a problem.

### What Is Stored Locally

The mod keeps one small JSON file, its own store, at `~/.claude/plugins/store/token-usage-hub_<marketplace>-<id>.json`. Claude Code gives every mod such a file; this mod reads and writes no other file. It holds six kinds of key:

| Key | What it holds | Kept for |
| --- | --- | --- |
| `limits` | The last 5-hour and 7-day readings (percent used, reset time) and when they were taken, so a new session shows them at once. | Replaced by each newer reading. |
| `week` | 7-day readings, at most one per half hour, for the pace forecast. | The current weekly window only. |
| `turns:<session id>` | Per-session counters: context sizes, token totals, cache reads and writes, estimated costs, and per-subagent totals with the subagent's model, effort and type label. | At most the 30 most recent sessions, each dropped after 8 idle days. |
| `stats:<session id>` | The session's usage per local day: messages (your prompts and the main thread's replies), messages per hour, and per model the requests, input, output, cache-read and cache-write tokens, their estimated cost, and what the prompt cache saved. Numbers, day keys and model ids only. | Folded into `stats-past` after 2 idle days. |
| `stats-past` | The same day figures for sessions folded in, the number of sessions started each day, and the keys of the folded sessions (so none counts twice). | Days older than 27 weeks are dropped. |
| `prefs` | Which of the seven pills show: `{ "context": true, "fiveHour": true, "sevenDay": true, "cache": true, "cost": true, "saved": true, "models": true }`. Seven true/false values and nothing else. A v1.0.0 value (four keys) reads as all shown for the three new ones. | Until you change them. |

Only numbers, timestamps, day keys, model ids, subagent-type labels and the seven pill switches are stored. The v1.1.0 insights (cache busts, heavy turns, spend by effort) live in memory only and start over when the mod reloads. **Never** your prompts, Claude's replies, code, file contents, file names or subagent task descriptions. Delete the file at any time to reset the mod; it starts over cleanly.

## What it looks like

```
Terminal, collapsed (default):
☀ 107k ▂▃▅ ↑6.3k │ ≈ $4.32 (+$0.84) │ 5h ━━╍─── 42% ↻14:30 │ 7d ━━━─── 31% ↻Sat │ cache 38 min │ 7 agents   ▲

Terminal, expanded (press ▲):
╭──────────────────────────────────────────────────────────────────────────────╮
│ Overview Models Bars                                      All 30d 7d  ▼       │
│ Total tokens          Messages              Sessions                         │
│ 4.1B ≈ $3.0k          62,156                121                              │
│ Active days           Peak hour             Favorite model                   │
│ 95                    3 AM                  Opus 5.5                         │
│ ······░░▒▒··▓▓██░░··········▒▒▓▓▓▓██····░░▒▒▒▒▓▓██████▓▓                     │
│ (seven rows of shaded blocks, one column a week, 26 weeks)                   │
│ You've used ~110,056× more tokens than A Christmas Carol.                    │
╰──────────────────────────────────────────────────────────────────────────────╯

Desktop, collapsed: two lines of tinted pills filling the width, each with a hover card (icons left out)
[    ☀ 112k · ▂▅    ] [  5h ▰▰▱▱ 32% · 3h00 → 16:00  ] [   7d ▰▰▰▱ 59% · → 51% Fri   ]
[  98% · 1h00  ] [  ≈ $4.5 · +$0.18  ] [  Saved ≈ $0.88  ] [  Opus 5.5 · xhigh · 2  ] ▲
```

In the **Desktop app** the band is two lines of tinted pills with 14 px vector icons, rounded gauges and hover cards. While all is well a pill keeps a hairline border; amber and red pills keep a full one. A soft dot (`·`) separates a pill's parts. The card draws six flat tiles beside a 26-week heatmap of rounded blue squares. Every icon is plain inline vector shapes (no script, link or outside image) and keeps at least 3:1 contrast on the app's dark and light backgrounds.

## What it shows

**Collapsed row** (one line, the token-weather band): context weather and tokens with a bar per recent prompt, session cost, 5-hour and 7-day gauges against the time elapsed (with reset times and a run-out warning), the prompt-cache countdown, and a subagent count.

**Desktop pills** (the same band, drawn as in token-weather-usage) sit on two lines, each pill with a hover card for the detail.

The top line is always there:
- **Context:** weather icon, tokens, a micro-bar per recent prompt, and the last prompt's change (`▲ +5.3k`).
- **5h:** gauge with the elapsed time hatched, %, and the time left (`3h00`) while the cache countdown runs, or `↻ 20:40` when it rests. With room, the clock time too (`3h00 → 20:40`).
- **7d:** gauge with hatching, %, and the pace projection (`→ 70% Tue`) or the time left (`1d21h`, or `↻ Thu`); a run-out warning takes their place (`⚠ Wed`). With room, the time left and the projection together (`1d21h · → 70% Tue`). A plan with the weekly limit alone gets a `18% a day` pill.

The bottom line, left to right, each pill one you can switch off:
- **Cache:** hit share and time left (`98% · 54m`; with room, `cache 98% · 54 min`); amber when it runs out soon, missed, or after a `/model` switch (with the rewrite); red `expired · /compact` once expired.
- **Cost:** session total and the last prompt (`≈ $1.8 · +$0.12`; with room, the cents: `≈ $1.84 · +$0.12`).
- **Saved:** what this session saved (`Saved ≈ $14`): prompt-cache reads plus delegating to cheaper subagents, or `Saved —` before anything is saved. The word "Saved" is always there, so the figure never reads as a second cost. Its card shows the two parts apart.
- **Models:** a hub icon (the model at the centre, linked to its subagents), the main model and its effort in short (`Opus 5.5 · xhigh`; also `high`, `med`, `low`), then a robot icon and the subagent count (`· 3`; with room, `· 1 running · 2` or `· 2 Haiku`). Amber when a `/model` switch means the next message rewrites a warm cache. Its card lists the main thread's model, effort and token mix, every subagent model with its effort split, the agents running and their latest tool, and the savings from delegating (or "No subagents yet").
- **▲** at the right end opens the card. It is one plain button, with no frame around it.

**One row or two (v1.1.0).** With six or seven pills on, the band is the two lines of v1.0.0. With five or fewer, it becomes one row whenever every pill fits beside the ▲ in its barest words, by the same width estimate and spare as each of the two lines; otherwise it keeps the two lines. The one row climbs to richer words the same way, each step for both halves before the next. One row trades words for height: at the width where it first fits, its pills show their barest words, where two rows would have shown richer ones. The **Desktop lean** preset (5h · 7d · Cache · Cost · Saved) gives one row from a window about 720 px wide, and leaves out the Context and Models pills, which the Desktop app's own Context column already shows. A pill can never be left alone with nothing: the last switch on is refused, and a damaged stored value with every pill off shows a quiet **Token Usage Hub** pill beside the ▲.

**The Desktop band never wraps.** It redraws when the window changes size, and a line never wraps.
- **No empty gaps:** on a line of three pills or more, each pill grows, its words centred, so the pills fill the line edge to edge with the same 8 px between them. A line of one or two pills (after you switch some off) keeps them as wide as their words, at the left, with the ▲ at the right end.
- **Words that fit the width:** each line starts with the barest words and takes richer ones, one step at a time, as far as its width allows. It keeps a safety margin over its estimated width: none for the barest words (the estimate already leans wide), 1.04× once any pill takes richer words, and 1.10× once any pill shows its full words. A wider window always keeps every word that a narrower one shows.
- **Top line, step by step:** the micro-bars; the short reset or pace (`· 3h00`, `· → 51%`); the labels `5h` and `7d` and the pace's day (`→ 51% Fri`); then full words, one limit pill at a time in line order (`3h00 → 16:00`, then `1d21h · → 51% Fri` or `⚠ Wed night`), then the last prompt's change (`▲ +5.3k`). A spend limit, or a kind of limit this version does not know, climbs with the others.
- **Bottom line, step by step:** the effort (`Opus · xhigh`); the cache's hit share (`98% ·`); the last prompt's cost (`· +$0.18`); the model's version (`Opus 5.5`); the `≈` on the cost and on Saved together; then full words, one pill at a time: `cache 98% · 54 min`, Saved's cents, the cost's cents (`≈ $4.50 · +$0.18`), the subagents in words.
- How far a line climbs depends on the window, the font size and the numbers. In a window about 720 px wide, the labels and the short words fit; from about 1,000 px, every word fits.
- **Narrowest:** the numbers alone (`32%`, `54m`, `$4.5`, `Saved $0.88`, `Opus · 2`), with shorter gauges. Only when even these do not fit does a line give up a pill: below, Saved first, then Models, then Cost; on top, any extra pill first, then the 7-day pill, then Context. The ▲ is never cut.
- The hover cards always keep the full words (for example `effort extra high`).

**Expanded card (v1.2.0, polished in v1.3.0): usage stats.** Pressing ▲ opens a short card. In the Desktop app it draws no border of its own (the app already frames the band). The limits, cache and subagent details live in the pills' hover cards.
- **Header, one line:** the **Overview**, **Models** and **Bars** tabs on the left; on the right the **All**, **30d** and **7d** ranges and the ▼. The tabs form one slim segmented track and the ranges another, with the ▼ beside them; in the Desktop app the active tab and range sit on a soft raised segment. There is no Compact button: the mod is strictly read-only and runs no command.
- **Overview:** six flat tiles (a translucent surface with a hairline edge): **Total tokens** with their estimated cost (`4.1B ≈ $3.0k`), **Messages**, **Sessions**, **Active days**, **Peak hour** (`3 AM`) and **Favorite model** (the model with the most requests). Beside them (below them in a narrow window) a **26-week activity heatmap**: seven rows of rounded 9 px squares, one column a week, as tall as the two rows of tiles. An empty day is a soft grey; an active day is one of four solid blues, from a muted slate to a vivid blue, each with 3:1 contrast or more on dark and light backgrounds. The level follows the day's rank among your active days: each quarter, from the quietest, is one step up, so one huge day never leaves the others dim. The busiest day, or a lone active day, is always the strongest blue. In a terminal the heatmap is seven rows of shaded blocks (`·░▒▓█`). Under them, a classic-book line: `You've used ~110,056× more tokens than A Christmas Carol.` (The book changes each day. Sizes are rough token counts.)
- **Models:** one row per model for the range (Model · Input · Output · Cache read · Cache write · ≈ Cost; the five costliest, then the rest as one line), and the range's total spent and what the prompt cache saved.
- **Bars:** a chip for each of the seven pills (a soft blue fill and ✓ when on, a faint outline when off) and the **Desktop lean** and **All** presets (see [Controls](#controls)). The terminal's Bars tab offers six.
- **Where the figures come from:** every session counts its own messages and its requests' tokens, per model and per day, in the mod's store (see [What Is Stored Locally](#what-is-stored-locally)). A message is one of your prompts or one reply on the main thread; subagent requests add tokens and cost, not messages. A session counts on the day it starts. Nothing older than this version is known, because no file is read: on the first day the heatmap has one square, and it fills over 26 weeks. Another session's newest figures appear when you open the card, or within 5 minutes. Known limits: a message count includes each main-thread reply, so a long agentic turn adds many; and if two windows fold the same old sessions at the very same moment, one window's fold can be lost (rare; its figures are then missing, never doubled).
- **Insights (v1.1.0)**, in the hover cards, from the figures already pushed, with no new request:
  - **Live context:** during a turn, the Context pill shows the latest request's tokens (input, cache read and cache write) instead of `☀ 0`; the turn's end records the official reading and its micro-bar as before.
  - **Cache-bust autopsy:** in the Cache hover card, `Cache busts: 3 · ≈ $1.20 rewritten · last: model changed` (a miss, an idle lapse, a `/model` switch or a compaction's rewrite).
  - **Cold-compact nudge:** above 120k of context with an expired cache, a read-only line in the Cache hover card: `Cache is cold — good time to run /compact` (with the avoided rewrite cost when known). Advice only: the mod never compacts and never runs a command.
  - **Heavy turn:** a turn of 15 main-thread requests or more, +40k of context, or ≈ $5 shows `⚠ Heavy turn: N steps · +Xk · ≈ $Y` in the Context and Cost hover cards; the next normal turn clears it.
  - **Spend by effort:** in the Cost and Models hover cards, `By effort: xhigh ≈ $61 (78%) · med ≈ $11 (14%)` (only the levels used) and `Output & thinking: 64% of cost (3% of tokens)`.
- **In a terminal** there are no hover cards, so the limit, cache and subagent details show only as the collapsed row's short words (reset times, pace, cache time left, agent count).

Every dollar figure is an estimate at API list prices. It is marked `≈` wherever there is room; the narrowest Desktop pills drop the `≈` to save space, and their hover cards keep it.

## Controls

| Control | What it does |
| --- | --- |
| **▲ / ▼** at the end of the band | Opens or closes the card. This is the zero-token way to toggle it. |
| **All** · **30d** · **7d** (in the card) | The range the tiles and the table count: the 26 weeks kept, the last 30 days, or the last 7. The heatmap always shows 26 weeks. |
| `/hud` | Hides or shows the band for this session. |
| `/hud hide` · `/hud show` | Hides or shows the band. |
| `/hud expand` · `/hud collapse` | Opens or closes the card (handy in a terminal). |
| **Overview** · **Models** · **Bars** (in the card) | The card's three tabs. Bars holds the pill switches and the presets. Kept for this session. |
| **✓ Context · ✓ 5h · ✓ 7d · ✓ Cache · ✓ Cost · ✓ Saved · ✓ Models** (the Bars tab) | Switches a pill off or on, at once, with no reload. The terminal's Bars tab offers six (its row has no Saved part). One pill always stays on. |
| **Desktop lean** · **All** (the Bars tab) | Lean: 5h · 7d · Cache · Cost · Saved on, Context and Models off (one row in the Desktop app). All: every pill on. |
| `/hud toggle context` · `5h` · `7d` · `cache` · `cost` · `saved` · `models` | The same from the keyboard (`model` and `agents` also name Models, `savings` names Saved, `week` names 7d). |
| `/hud preset lean` · `/hud preset all` | The presets from the keyboard. Display-only answer. |

In a terminal, focus the band with **ctrl+x tab** (or click it in fullscreen mode), then use Tab or the arrow keys and Enter. The band has no hotkeys, so a stray key press can never press a button.

`/hud` answers with a line for you only; the answer is marked as display-only, so it goes in no request to the model. `/clear` and `/resume` reset the band to visible and collapsed.

The pill switches are kept in the mod's store (see [What Is Stored Locally](#what-is-stored-locally)), so they last across sessions and `/clear`. In a terminal they hide the matching parts of the one-line row: the cost, the cache countdown and the agent count. The terminal row has no Saved part, so its card offers the other three switches. The expanded card shows the same stats whichever pills are on.

## Options (`/config`)

| Option | Default | Effect |
| --- | --- | --- |
| Language | `en` | `en`, `fr`, `ru`, or `auto` (follows `LC_ALL`, `LC_MESSAGES` or `LANG`; English when they are unset, as in the Desktop app). |
| Weekly pace on workdays | off | Counts Monday to Friday only (local time) for the 7-day pace, run-out warning and daily budget. |

Which pills show is not an option here: switch them live in the card or with `/hud toggle` (see [Controls](#controls)).

## Security details

- **No network.** No requests of any kind. The module runs in Claude Code's mod sandbox, which has no network or Node APIs; `claude plugin validate` lists every host a module names, and it lists none here.
- **No polling.** Limits, context and cache figures are pushed by Claude Code after each turn. The 5-hour and 7-day readings are shared between your sessions through the mod's own store, so a new session shows the last reading at once.
- **One small display timer.** It refreshes the cache countdown once a minute, only while the band is visible and the prompt cache is warm. It reads only the clock. It stops on `/hud hide`, when no attached screen shows the band (collapsed with ctrl+x ctrl+a, or a survey in its place), when the cache expires, and when the session ends.
- **No files, no programs.** It reads no file at all (no settings, login or credential files, no `stats-cache.json`, no transcripts) and starts no programs. It reads seven environment variables: the three locale variables and four prompt-cache switches (`DISABLE_PROMPT_CACHING`, `FORCE_PROMPT_CACHING_5M`, `CLAUDE_CODE_PROMPT_CACHE_TTL`, `ENABLE_PROMPT_CACHING_1H`).
- **Never reads your prompts or Claude's answers,** and never sends a message on your behalf. It has no prompt hooks. The GO pill of the original band is removed.
- **Zero model tokens from watching.** Every hook passes its event on unchanged and adds nothing to the system prompt, the messages or the tools.
- **Desktop pictures.** Icons and bars are small SVG documents the app draws as images: no scripts, no links, nothing loaded. Each names only the standard SVG namespace, `http://www.w3.org/2000/svg`, which every SVG image must carry; it is an identifier, and nothing is fetched from it. An image cannot follow the theme, so the pictures use fixed mid-tone colours, each checked at 3:1 or better against both a dark and a light page; every word uses the theme's own colours.

## Install

Requires **Claude Code 2.1.330 or later**. Tested against the 2.1.335 mod API and Claude Code 2.1.337; 2.1.330 to 2.1.334 are untested.

### Pinned local install (recommended)

You run exactly the tagged files, and nothing changes until you pull and check out a new tag yourself.

```powershell
git clone https://github.com/anirudhraj-sharma/token-usage-hub.git
```

```powershell
cd token-usage-hub
```

```powershell
git checkout v1.3.0
```

Check the hash (see [the 30-second check](#zero-telemetry--verify-it-yourself-30-seconds)), then install from the folder:

```powershell
claude plugin install token-usage-hub --marketplace "$PWD"
```

This adds the folder to your user settings as the marketplace `token-usage-hub-local`, then installs the mod at user scope. It loads in the terminal and in the Desktop app's local Code sessions; restart the Desktop app once. After you change the folder, run `/reload-plugins`.

**Try it first, for one session only** (installs nothing):

```powershell
claude --plugin-dir "<folder>"
```

### Install from GitHub

```powershell
claude plugin install token-usage-hub --marketplace anirudhraj-sharma/token-usage-hub
```

This reads the repository on GitHub, so it follows the default branch, not a fixed tag. For a fixed, hash-checked version, use the pinned local install above.

### Remove

```powershell
claude plugin uninstall token-usage-hub
```

```powershell
claude plugin marketplace remove token-usage-hub-local
```

To remove every trace, also delete the mod's store file (see [What Is Stored Locally](#what-is-stored-locally)).

## Credits and license

Apache License 2.0. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).

- Engine and band adapted from **token-weather-usage** by Eric Cologni (augiefra/claude-mods, commit `e14b505`), Apache-2.0, which itself credits Anthropic's Token Weather example, HolyGrail's usage-meter, Daniel San's prompt-cache-control and Anji Xu's agentpane (MIT).
- Collapse toggle and card layout adapted from **usage-quota** by Anant Raghunath (anantraghunath/claude-code-usage-quota-mod, commit `5444bb3`), MIT.
- The v1.2.0 stats card's layout (six tiles, a 26-week heatmap, a book comparison) follows the idea of **claude-usage-tile** by Timur Muidinov (lettimknow/claude-usage-tile, MIT). The code is written for this mod and copies none of it; its figures come from the mod's own store, not from transcripts.

Author: [anirudhraj-sharma](https://github.com/anirudhraj-sharma)
