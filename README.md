# Token Usage Hub

[![audit](https://github.com/anirudhraj-sharma/token-usage-hub/actions/workflows/audit.yml/badge.svg)](https://github.com/anirudhraj-sharma/token-usage-hub/actions/workflows/audit.yml)

A usage HUD for Claude Code, in the terminal and in the Desktop app: context, plan limits, prompt cache, cost and subagents in one row above the prompt, plus a card with your usage stats. It only shows figures Claude Code already pushes to mods, so it makes no requests, reads no files and costs no tokens.

![The one-row bar in the Desktop app](docs/bar.png)

![The expanded card, Overview tab](docs/card-overview.png)

## Install

Requires Claude Code 2.1.330 or later; tested on 2.1.335 to 2.1.337. It loads in the terminal and in the Desktop app's local Code sessions.

**Pinned local clone (recommended).** A plugin installed from a local folder never updates on its own: it runs exactly the files you checked out.

```sh
git clone https://github.com/anirudhraj-sharma/token-usage-hub.git
cd token-usage-hub
git checkout v1.4.2
claude plugin install token-usage-hub --marketplace "$PWD"
```

This adds two entries to your user settings: the folder as the marketplace `token-usage-hub-local`, and the mod at user scope. The two remove commands below take them out again. Restart the Desktop app once; after you change the folder, run `/reload-plugins`.

**One session only**, nothing installed:

```sh
claude --plugin-dir /path/to/token-usage-hub
```

**From GitHub.** This follows the default branch, not a tag:

```sh
claude plugin install token-usage-hub --marketplace anirudhraj-sharma/token-usage-hub
```

**Remove:**

```sh
claude plugin uninstall token-usage-hub
claude plugin marketplace remove token-usage-hub-local
```

Delete the store file (see [Local storage](#local-storage)) to remove every trace.

## What it shows

### The bar

In the Desktop app the bar is a row of tinted pills, each with a hover card for the detail:

| Pill | Shows |
| --- | --- |
| Context | Context tokens, a micro-bar per recent prompt, the last prompt's change. Live during a turn. |
| 5h / 7d | Plan-limit gauges against the time elapsed, reset time, weekly pace (`→ 70% Tue`) and a run-out warning. |
| Cache | Prompt-cache hit share and time left; amber when it is about to lapse or a `/model` switch will rewrite it. |
| Cost | Session cost and the last prompt's cost, at API list prices (`≈`). |
| Saved | What the prompt cache and cheaper subagents saved this session. |
| Models | Main model and effort, subagent count; the hover card lists each subagent model and its cost. |

With five pills or fewer the bar is one row when they all fit beside the ▲; otherwise, and with six or seven, it uses two. The **Desktop lean** preset (5h · 7d · Cache · Cost · Saved) fits one row from about 720 px. Pills keep a hairline border while all is well and turn amber or red when something needs attention. The bar never wraps: as the window narrows, each pill drops to shorter words, and only then does a pill give way.

The hover cards also carry a few insights computed from the same figures: cache busts and what they cost, heavy turns, spend by effort level, and, when the cache has gone cold on a large context, the hint `Cache is cold — good time to run /compact`. The mod never runs `/compact` itself.

In a terminal the bar is a single line:

```
☀ 107k ▂▃▅ ↑6.3k │ ≈ $4.32 (+$0.84) │ 5h ━━╍─── 42% ↻14:30 │ 7d ━━━─── 31% ↻Sat │ cache 38 min │ 7 agents   ▲
```

### The card

Press **▲** to open it. The header holds the **Overview · Models · Bars** tabs and the **All · 30d · 7d** ranges.

- **Overview:** total tokens with cost, messages, sessions, active days, peak hour and favorite model, next to a 26-week activity heatmap. Heatmap levels go by rank among your active days, so one huge day does not wash out the rest.
- **Models:** input, output, cache-read and cache-write tokens and cost per model for the range, with the total spent and what the cache saved.
- **Bars:** a switch for each pill (six in a terminal, which has no Saved part), plus the **Desktop lean** and **All** presets. Changes apply at once and persist across sessions.

The stats are counted by the mod from the day you install it; nothing older is known, because it reads no files. Other open sessions' figures show up when you open the card, or within 5 minutes.

### Optional: import past history

Because the mod reads no files, the card starts empty. If you want your earlier usage in it, [`scripts/init.mjs`](scripts/init.mjs) is an optional, offline command-line script you run yourself, once. Claude Code never loads it.

It reads your local transcripts (`~/.claude/projects`, or the folder in `CLAUDE_CONFIG_DIR`), keeps only numbers per day and model, skips anything the mod has already counted, and writes the result to the mod's `stats-past` entry after saving a backup of the store file. A session the mod counted live is skipped whole, including what it held from before the mod began counting it. Cache writes in main-thread replies are priced by the split the transcript records; the mod prices them by its own guess of the cache lifetime while it runs, so an imported cost can differ slightly. A subagent's writes are priced as the mod prices them.

```sh
node scripts/init.mjs                              # dry run: shows a preview, writes nothing
node scripts/init.mjs --apply --confirm-closed     # writes; close Claude Code first
```

Close Claude Desktop and every CLI session before `--apply`: Claude Code rewrites the store file while it runs and would overwrite the import. Run `node scripts/init.mjs --help` for the other options (`--claude-dir`, `--store`, `--force`). A command the script prints for you to run next never repeats a path: if you used `--claude-dir` or `--store`, it says to add the same flags again, so nothing in a folder's name can reach your shell. Paths and messages it prints show control and text-direction characters as visible escapes (`\x1b`, `\u202e`), so a file name cannot rewrite your terminal.

### Commands and options

| Command | Effect |
| --- | --- |
| `/hud`, `/hud hide`, `/hud show` | Hide or show the bar for this session. |
| `/hud expand`, `/hud collapse` | Open or close the card. |
| `/hud toggle <pill>` | Switch a pill: `context`, `5h`, `7d`, `cache`, `cost`, `saved`, `models`. |
| `/hud preset lean`, `/hud preset all` | Apply a preset. |

`/hud` replies are display-only and never sent to the model. `/clear` and `/resume` reset the bar to visible and collapsed. In a terminal, focus the bar with **ctrl+x tab**; it has no hotkeys.

In `/config`: **Language** (`en`, `fr`, `ru` or `auto`; default `en`) and **Weekly pace on workdays** (count Monday to Friday only; default off).

## Security & Verification

The mod is a single unminified ES module, [`hooks/token-usage-hub.mjs`](hooks/token-usage-hub.mjs), with no dependencies and no build step.

- **Read-only.** 17 `$` calls: session and usage reads, drawing the UI, the mod's own store, registering `/hud`, and one display timer that refreshes the countdowns while the cache is warm. It never runs a command (`$.command.run` is absent and banned by the audit).
- **No network.** `hosts.named` and `hosts.unread` are both `[]`. No telemetry.
- **No files.** The mod itself makes zero file reads: no transcripts, no `stats-cache.json`, no settings or credentials. It reads seven environment variables: `LC_ALL`, `LC_MESSAGES`, `LANG` and four prompt-cache switches. The optional importer is a separate script that Claude Code never loads (see [SECURITY.md](SECURITY.md)).
- **No tokens.** It reads only the usage figures of each request, passes every event on unchanged and adds nothing to the system prompt, messages or tools. It has no `prompt.*` or `turn.start` hooks.

Mods run in Claude Code's isolated JavaScript runtime, which is not an OS sandbox; these guarantees cover this module only. Claude Code itself still talks to Anthropic as usual.

### Local storage

One JSON file, `~/.claude/plugins/store/token-usage-hub_<marketplace>-<id>.json`, which Claude Code gives every mod. It holds numbers, timestamps, day keys, model ids, effort and subagent-type labels and seven pill switches, never prompts, replies, code or file names.

| Key | Holds | Kept |
| --- | --- | --- |
| `limits` | Latest 5-hour and 7-day readings | Until replaced |
| `week` | 7-day readings for the pace forecast | Current week |
| `turns:<session>` | Per-session context, token, cache and cost counters, with each subagent's model, effort and type | 30 sessions, 8 idle days |
| `stats:<session>` | Per-day messages and per-model tokens and cost | Folded after 2 idle days |
| `stats-past` | Folded days and session counts | 27 weeks |
| `prefs` | The seven pill switches | Until changed |

Delete the file to reset the mod.

### Verify it

From the cloned folder, with Node.js 18 or later. The SHA-256 of `hooks/token-usage-hub.mjs` for v1.4.2 is:

`03C87D54A215CBE30F09005785018D8D0DA95CFD1AB9B2DB02FC1ABF0AC5C8BE`

```sh
# Hash: pick your OS
Get-FileHash hooks/token-usage-hub.mjs -Algorithm SHA256   # Windows (PowerShell)
shasum -a 256 hooks/token-usage-hub.mjs                    # macOS
sha256sum hooks/token-usage-hub.mjs                        # Linux

claude plugin validate . --json    # uses.calls, hosts.named, hosts.unread
node scripts/audit.mjs             # static rules; ends with AUDIT PASSED
claude plugin test .               # 100 behavioral tests
node --test scripts/init.test.mjs  # importer tests (Node built-in runner)
skillspector scan . --no-llm       # NVIDIA SkillSpector
```

- `scripts/audit.mjs` fails on any network, file or process call, on `$.command.run` and `$.clock.after`, and on any other `$.command` or `$.clock` use than `/hud`'s registration and the one timer. It pins the timer and store-write counts and every store write's shape. It also runs in [GitHub Actions](.github/workflows/audit.yml) on every push.
- The tests replay hours of events and check that the mod stays read-only (no command is ever run), that the store holds only numbers and labels, and that the layout fits at every width.
- [SkillSpector](https://github.com/NVIDIA/SkillSpector) scores both the module and the repo 0/100. Without its LLM stage it still reports `CAUTION` and a `partial` inspection, because the static parser cannot resolve every expression in a large module.

See [SECURITY.md](SECURITY.md) for the invariants and how to report a problem.

## License & Credits

Apache License 2.0; see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).

- Engine and bar adapted from **token-weather-usage** by Eric Cologni ([augiefra/claude-mods](https://github.com/augiefra/claude-mods), Apache-2.0), which builds on Anthropic's Token Weather example, HolyGrail's usage-meter, Daniel San's prompt-cache-control and Anji Xu's agentpane (MIT).
- Collapse toggle and card layout adapted from **usage-quota** by Anant Raghunath ([anantraghunath/claude-code-usage-quota-mod](https://github.com/anantraghunath/claude-code-usage-quota-mod), MIT).
- The stats card follows the idea of **claude-usage-tile** by Timur Muidinov ([lettimknow/claude-usage-tile](https://github.com/lettimknow/claude-usage-tile), MIT); no code is copied.
