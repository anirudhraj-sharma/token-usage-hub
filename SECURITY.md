# Security

Token Usage Hub is one unminified ES module, `hooks/token-usage-hub.mjs`, with no dependencies. It reaches the outside only through Claude Code's `$` interface, and `claude plugin validate . --json` lists every `$` call it makes.

## Invariants

Every release keeps these; breaking one is a bug.

1. **No network.** No host is named (`hosts.named: []`), nothing is sent anywhere, no telemetry.
2. **No usage polling.** It shows only what Claude Code pushes to mods after each turn.
3. **No prompts or answers.** No `prompt.*` or `turn.start` hooks. From each request it reads only usage figures and tool names; it never writes text for the model.
4. **No files.** It reads no file and starts no program. Its only data is its own store: numbers, timestamps, day keys, model ids, effort and agent-type labels, and seven pill switches.
5. **Read-only.** It never runs a command or compacts the conversation. `session.compact` is only observed, to record the new context size.
6. **One timer.** A single `$.clock.every` refreshes the countdowns while the cache is warm and the bar is shown. No one-shot timers.

`node scripts/audit.mjs` checks these statically on every push (zero `$.command.run`, zero `$.clock.after`, one `$.clock.every`, no `$.fs`, no assignment or destructuring of `$`, and a fixed shape for every store write). `claude plugin test .` checks them behaviorally.

## The optional importer

`scripts/init.mjs` is an opt-in, offline command-line script. Claude Code does not load it and the mod does not call it; you run it yourself with Node.js. It reads the transcripts under `~/.claude/projects` (or `CLAUDE_CONFIG_DIR`) and the mod's store file, and it writes only that store file, after saving a `.bak` copy next to it. Before writing it opens the store once more, read-only and (where the system has `O_NOFOLLOW`) not through a link, checks that it is a regular file whose bytes are exactly the ones it previewed, and writes the `.bak` from those bytes: created exclusively (`O_CREAT | O_EXCL`) and readable by you alone (`0600`), never copied from the store's name a second time. It makes the new file as a temporary file beside the store, named `<store>.init-tmp-<pid>-<16 random hex digits>` and created exclusively (`O_CREAT | O_EXCL`), so a file or link that already holds that name is never written through or removed; it writes through that descriptor and renames the file over the store. On Windows an exclusive open still follows a link whose target is missing, so for both files the importer first refuses a name that anything holds, a link included, and after opening checks that the name is the very file it opened before it writes a byte. A link put there between those two steps gets no data; at most an empty file or folder appears where it points, and the error message says so. This guards against names taken in advance, not against a program that can keep changing the store's folder while the importer runs. If the write fails it removes only a temporary file it created itself, or names it for you to delete. It refuses a store file that is a symbolic link, and `--store` refuses a file that does not look like the mod's store. A command it prints for you to run next is fixed text: it never repeats a `--claude-dir` or `--store` path, so a path holding shell syntax cannot reach your shell when you paste it. Every path, file name, typed option and error message it prints goes through one escaper that shows control characters (C0, DEL, C1), line separators and text-direction marks as visible escapes, so a file name cannot move the cursor, recolor, clear or reorder the terminal. From the transcripts it keeps only numbers, day keys and model ids; no prompt, reply, code or file name is stored. A model id is copied as the transcript names it (the mod stores it the same way while it runs), after the same cleaning (lowercase, at most 64 characters of `a-z 0-9 . _ -`, else `other`). The default run is a dry run that writes nothing.

`node scripts/audit.mjs` checks the importer too: it fails on network access, child processes, `eval`, dynamic imports, any import beyond `node:fs`, `node:path`, `node:os`, `node:readline` and `node:url`, reads of credential or settings files, and hardcoded personal paths, and it lists every file write for review. The audit is a lexical gate, line by line: it cannot see every indirect spelling, so the importer's code is meant to be read as well (it is one file). Invariants 1 to 6 above describe the mod; the importer is a separate tool with its own limits.

## Supported versions

| Version | Supported |
| --- | --- |
| 1.4.x | Yes |
| 1.3.x | Until 1.5.0 |
| ≤ 1.2 | No |

## Reporting a vulnerability

Report privately through the repository's **Security** tab, **Report a vulnerability**. If that is unavailable, open an issue asking for a private contact, without details. Include the version or the module's SHA-256, your Claude Code version and the steps to reproduce.
