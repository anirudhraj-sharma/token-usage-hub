# Security

Token Usage Hub is one unminified ES module (`hooks/token-usage-hub.mjs`) with no runtime dependencies. It runs inside Claude Code's mod sandbox, which gives a module no network, file system, process or timer APIs of its own: everything goes through the engine's `$` interface, and `claude plugin validate` lists every `$` call a module can make.

## Permanent invariants

Every release keeps these. A change that breaks one is a bug.

1. **No network, no telemetry.** The module sends nothing anywhere. It names no host (`network.hosts` is `[]`) and calls no HTTP, socket or fetch API.
2. **No usage-API polling.** It never asks Anthropic's API for usage or token counts. It shows only what Claude Code already pushes to mods after each turn (context size, plan-limit percentages, prompt-cache state, cost estimates).
3. **No prompts, no answers.** It does not hook `turn.start` or any `prompt.*` event, never reads the text of a prompt or of Claude's answers, and never writes text for the model.
4. **No files outside its own store.** It reads no file at all (no settings, credential or project files, no `~/.claude/stats-cache.json`, no transcripts) and starts no programs. Its only persistent data is its own Claude Code store (keys `limits`, `week`, `prefs`, at most 30 `turns:<session id>` keys pruned after 8 idle days, one `stats:<session id>` key per session folded into `stats-past` after 2 idle days, and `stats-past`, whose days older than 27 weeks are dropped), holding numbers, timestamps, day keys, model ids, agent-type labels and, under `prefs`, seven true/false pill switches only. The v1.2.0 usage stats (the card's tiles, heatmap and models table) are counted from the figures Claude Code pushes and kept only in those `stats` keys, so they start on the day v1.2.0 is installed. The v1.1.0 insights (cache busts, heavy turns, spend by effort) are kept in memory only.
5. **No automatic compaction.** No threshold, timer or event compacts the conversation.
6. **One path to Claude.** The only call that can send anything to Claude is `$.command.run({ command: "compact" })`, at one place in the code, reached only from the Compact button's `onPress`. It runs the built-in `/compact` command, exactly as if you typed it.
7. **One display timer.** A single `$.clock.every` refreshes the cache countdown while the prompt cache is warm and the band is shown; it reads only the clock.

`node scripts/audit.mjs` checks 1 to 7 statically (for 4: no `$.fs` call; the store reached only as `$.store.<method>(`, exactly these six keys, each write one fixed line, the session entry's fields fixed, the `prefs` value built only by the seven-boolean `prefsOf`, the stats key only `stats:<session id>`, a stats day one fixed numbers-only shape added to only by `countMessage` and `countUsage`, both stats writes cleaned on the way out by the line-for-line fixed `daysOf`, no store key changed in place, and a `context` key allowed only on the eight exact pill-switch lines) (it also runs in GitHub Actions on every push), `claude plugin test .` checks them behaviourally, and `claude plugin validate . --json` shows the engine's own list of what the module can reach. See "Verify it yourself" in the README.

## Supported versions

| Version | Supported |
| --- | --- |
| 1.2.x | Yes |
| 1.1.x | Yes, until 1.3.0 |
| 1.0.x | No |

## Reporting a vulnerability

Please report privately, not in a public issue:

- Use GitHub's private vulnerability reporting: the repository's **Security** tab, then **Report a vulnerability**.
- If that is not available, open an issue that only asks for a private contact, with no details.

Include the version (or the SHA-256 of `hooks/token-usage-hub.mjs`), the Claude Code version, and the steps that show the problem.
