// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 anirudhraj-sharma
//
// Token Usage Hub: a passive usage HUD above the Claude Code prompt.
//   Collapsed (default), one row:
//   ☀ 107k ▂▃▅ ↑6.3k │ ≈ $4.32 (+$0.84) │ 5h ━━╍─── 42% ↻14:30 │ 7d ━━━─── 31% ↻Sat │ cache 38 min │ 7 agents   ▲
//   Expanded: a usage-stats card (Overview and Models tabs, All / 30d / 7d ranges, six tiles, a
//   26-week heatmap, a book line, a models table), counted in the mod's own store from the
//   figures Claude Code pushes, with a manual Compact button and the pill switches.
//
// NOTICE OF MODIFICATION (Apache License 2.0, section 4(b)):
//   This file was modified by anirudhraj-sharma in 2026 from token-weather-usage.mjs v3.20.0
//   (augiefra/claude-mods at commit e14b505), Copyright 2026 Eric Cologni, Apache-2.0.
//   Changes: the GO pill and every reading of Claude's answers removed; the polling timers
//   removed (one display tick is left, alive only while the prompt cache is warm); the desktop
//   pills, pictures and hover cards kept, their words in theme colours; a collapsed row and an
//   expanded card, drawn with capsule bars in the desktop app; the desktop pills on two lines
//   (context and limits; cache, cost, savings and models), or one when five or fewer are on and
//   fit, with a switch for every pill and two presets; live mid-turn context; cache-bust,
//   heavy-turn and effort insights kept in memory; the expanded card replaced by usage stats
//   kept in the mod's own store (six tiles, a 26-week heatmap, a book line, a models table);
//   a manual Compact button; the /hud command; the engine's own prompt-cache figures read
//   first; English by default; /clear and /resume handled.
//
// Attribution kept from the original file:
// Weather, context and recent turns: adapted from the Token Weather example,
//   Copyright 2026 Anthropic PBC, SPDX-License-Identifier: Apache-2.0 (claude-code-playground).
// 5-hour and 7-day limits: written for this mod after HolyGrail's usage-meter
//   (https://github.com/HolyGrail/claude-mods/tree/main/plugins/usage-meter), without copying its code.
// Prompt cache: written for this mod after Daniel San's prompt-cache-control
//   (https://github.com/davila7/claude-code-templates, MIT), without copying its code.
// Agents card, its tool lines and last batch: adapted from Anji Xu's agentpane
//   (https://github.com/xuanji86/claude-agentpane, MIT): latestBatch, batchReceipt, toolParts.
//
// The stats card's layout (six tiles, a 26-week heatmap, a book comparison): after the idea of
//   Timur Muidinov's claude-usage-tile (https://github.com/lettimknow/claude-usage-tile, MIT),
//   without copying its code; its figures come from the mod's store, never from a file.
//
// Collapse toggle, Compact deferral, card layout and bars of boxes: adapted from usage-quota by
//   Anant Raghunath (anantraghunath/claude-code-usage-quota-mod at commit 5444bb3), MIT License,
//   Copyright (c) 2026 Anant Raghunath. The full notice is in NOTICE.
//
// What this module can reach, by design: the session's own usage figures, the agent list, the
// plugin's own store, a few environment variables (locale and prompt-cache switches), the clock,
// and the band it draws. No network, no file reads, no programs, no reading of Claude's answers.
// Every hook but the band's drawing and /hud only watches its event and passes it on unchanged.
// The one call that can send anything to Claude runs the built-in compact command, and only the
// Compact button's press reaches it.
//
// The engine reads on(...) and $.noun.method(...) from the source: they stay spelled out.

import { atom, read, update } from "claude-code";

// ---------- State the drawing reads ----------

// Per session, kept through a hot reload; written only by a press or by /hud.
const isExpanded = atom({ plugin: "token-usage-hub", key: "expanded" }, false);
const isHidden = atom({ plugin: "token-usage-hub", key: "hidden" }, false);
// The card's tab ("overview" or "models") and range ("all", "30" or "7" days): per session,
// written only by a press of the card's own buttons.
const cardTab = atom({ plugin: "token-usage-hub", key: "tab" }, "overview");
const cardRange = atom({ plugin: "token-usage-hub", key: "range" }, "all");
// Which of the seven pills show (and the terminal row's matching parts). Kept across sessions in
// the store under "prefs", as seven booleans and nothing else; written only by a press of the
// card's switches or presets, or by /hud toggle and /hud preset.
const PILL_NAMES = ["context", "fiveHour", "sevenDay", "cache", "cost", "saved", "models"];
const pillsShown = atom({ plugin: "token-usage-hub", key: "pills" }, { context: true, fiveHour: true, sevenDay: true, cache: true, cost: true, saved: true, models: true });
// The words /hud toggle takes for each pill, and the presets.
const PILL_WORDS = { context: "context", fiveHour: "5h", sevenDay: "7d", cache: "cache", cost: "cost", saved: "saved", models: "models" };
const PRESETS = {
  lean: { context: false, fiveHour: true, sevenDay: true, cache: true, cost: true, saved: true, models: false },
  all: { context: true, fiveHour: true, sevenDay: true, cache: true, cost: true, saved: true, models: true },
};

// ---------- Language ----------

// English by default. "auto" follows LC_ALL, LC_MESSAGES or LANG, else English.
// French "de" before a name: "d'Opus", "de Fable".
const deFr = (name) => (/^[aeiouyàâéèêëîïôöùûü]/i.test(String(name)) ? `d'${name}` : `de ${name}`);

const TEXT = {
  en: {
    weather: { clear: "Clear", cloudy: "Cloudy", showers: "Showers", storm: "Storm", compact: "Compact soon" },
    percent: (n) => `${n}%`,
    labels: { five_hour: "5h", seven_day: "7d", spend_limit: "$" },
    day: "d",
    hour: "h",
    minute: "min",
    second: "s",
    contextAlt: (word, percent, window) => `${word} · ${percent} of ${window}`,
    cache: "cache",
    expired: "expired",
    compacted: "compacted",
    missed: "missed",
    causes: { model: "model changed", lapsed: "lapsed", prefix: "start changed", compaction: "compaction" },
    underMinute: "< 1 min",
    cost: (usd) => (usd >= 100 ? `≈ $${Math.round(usd)}` : `≈ $${usd.toFixed(2)}`),
    weekdays: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
    dayParts: ["night", "morning", "afternoon", "evening"],
    dayPart: (day, part) => `${day} ${part}`,
    night: (day) => `${day} night`,
    nightDay: (day) => day,
    date: (day, d, m) => `${day} ${d}/${m}`,
    runOut: (when) => `⚠ out ${when}`,
    runOutTip: (gained, over, when, time, reset) => `At this week's pace (+${gained} in ${over}), the 7-day limit runs out ${when} around ${time}, before the reset on ${reset}.`,
    recentOut: (gained, over, when, time) => `At the last ${over}'s pace (+${gained}): ${when} around ${time}.`,
    recentHolds: (gained, over) => `At the last ${over}'s pace (+${gained}), it would hold until the reset.`,
    lastPrompt: (usd) => `+$${usd.toFixed(2)}`,
    lastPrompt5h: (points) => `+${decimal(points)}% 5h`,
    share: (x) => `${decimal(x)}%`,
    weekEnd: (pct, day) => `→ ${pct} ${day}`,
    workWeek: "Weekly pace counted on workdays only (Mon–Fri).",
    perDayShort: (pct) => `${pct}/day`,
    dayTips: { today: (pct) => `today +${pct}` },
    toRewrite: (tokens) => `${tokens} to rewrite`,
    newThread: "new thread",
    money: (usd) => (usd < 0.01 ? "< $0.01" : `$${amount(usd)}`),
    atStake: (what) => `${what} at stake`,
    tips: {
      costs: (readCost, rewrite) => `Reading the context: ${readCost} a message. If it expires: ${rewrite} to write it again.`,
      soon: (time, tokens, costs) =>
        `The cache expires at ${time}. Send your next message before then, or it writes ${tokens} tokens again${costs ? ` (${costs.rewrite} instead of ${costs.read})` : ""}.`,
      expired: (tokens, cost) => `The next message writes the whole context (${tokens}) again at full price${cost ? `, ${cost}` : ""}.`,
      moved: (from, to, tokens, cost, until) =>
        `Model changed (${from} → ${to}): the cache does not follow. The next message writes the whole context (${tokens}) again at ${to}'s price${cost ? `, ${cost}` : ""}. Back on ${from} before ${until}, its cache still serves.`,
      compact: "/compact before going on: the context written again will be smaller.",
      newThread: "A new thread avoids this rewrite; a compaction would read it all again.",
      missed: (share, cause, tokens, surcharge) =>
        `This message read only ${share} from the cache (${cause}): it wrote ${tokens} tokens again${surcharge ? `, ${surcharge} more than a message served by the cache` : ""}.`,
      compacted: "Compacted: the next message writes a new, smaller cache.",
      coldCompact: (usd) => `Cache is cold — best moment to Compact before your next turn${usd ? ` (avoids ${usd} rewrite)` : ""}.`,
      busts: (n, usd, cause) => `Cache busts: ${n}${usd ? ` · ${usd} rewritten` : ""}${cause ? ` · last: ${cause}` : ""}`,
      heavy: (n, jump, usd) => [`⚠ Heavy turn: ${n} ${n === 1 ? "step" : "steps"}`, jump ? `+${jump}` : "", usd || ""].filter(Boolean).join(" · "),
      byEffort: (list) => `By effort: ${list}`,
      outputShare: (cost, tokens) => `Output & thinking: ${cost} of cost (${tokens} of tokens)`,
      allOff: "Every pill is switched off: /hud preset all or the card's switches bring them back.",
    },
    agents: (n) => (n === 1 ? "1 agent" : `${n} agents`),
    agentsRunning: (running, n) => `${running} running · ${n}`,
    costTips: {
      plan: "Costs at API list prices: a subscription is not billed per token, this counts toward its limits.",
      api: "Costs at API list prices (estimates).",
    },
    team: {
      title: (n, running) => `Agents in this thread: ${n}${running ? ` (${running} running)` : ""}`,
      line: (label, usd, share) => `${label}: ${usd}${share ? ` · ${share}` : ""}`,
      main: (model) => `${model} · main thread`,
      group: (model, n) => `${model} · ${n === 1 ? "1 agent" : `${n} agents`}`,
      detail: (efforts, tokens) => `  ${efforts ? `effort ${efforts} · ` : ""}${tokens} tokens`,
      efforts: { low: "low", medium: "medium", high: "high", xhigh: "extra high", max: "max" },
      none: "No subagent in this thread yet.",
      running: (model, description, time) => `Running: ${model} · “${description}” · ${time}`,
      saved: (usd, model) => `Delegating: ${usd} saved compared with ${model}.`,
      doing: (tool, n) => `  ↳ ${tool} · ${n === 1 ? "1 call" : `${n} calls`}`,
      batch: (n, wall, usd) => `Last batch: ${n} agents in ${wall}${usd ? ` · ${usd}` : ""}`,
      batchHow: (together, calls) => [together ? `${together.toFixed(1)}× in parallel` : "", calls ? `${calls} ${calls === 1 ? "tool call" : "tool calls"}` : ""].filter(Boolean).join(" · "),
    },
    hud: {
      title: "Token Usage Hub",
      describe: "Show, hide, expand or collapse the usage HUD, toggle its pills, or pick a preset",
      contextLabel: "Context",
      limitNames: { five_hour: "5-hour", seven_day: "7-day", spend_limit: "Spend" },
      cacheLabel: "Prompt cache",
      sessionLabel: "Session",
      ofWindow: (tokens, window) => `${tokens} of ${window}`,
      resets: (when) => `resets ${when}`,
      asOf: (time) => `as of ${time}`,
      onPace: (pct) => `on pace for ~${pct} by reset`,
      outAt: (time) => `⚠ at this pace, out around ${time}`,
      reached: "limit reached",
      noLimits: "No plan limits reported (API key, or no reply yet).",
      warm: "warm",
      left: (time, until) => `${time} left · until ${until}`,
      lifetime: (oneHour) => (oneHour ? "1-hour lifetime" : "5-minute lifetime"),
      hits: (last, session) => `read from cache: last ${last} · session ${session}`,
      saved: (usd) => `saved ${usd}`,
      noCache: "no request yet",
      off: "prompt caching is off",
      tokens: (i, o, r, w) => `in ${i} · out ${o} · cache read ${r} · cache write ${w}`,
      requests: (n) => (n === 1 ? "1 request" : `${n} requests`),
      effort: (e) => `effort ${e}`,
      compact: "Compact",
      compacting: "Compacting…",
      compactWaits: "Compact · waits for Claude",
      compactBusy: "Compact waits: Claude is still working.",
      compactFailed: "Compact could not start. Type /compact yourself.",
      shown: "Usage HUD shown.",
      hidden: "Usage HUD hidden for this session. /hud shows it again.",
      expanded: "Usage HUD expanded.",
      collapsed: "Usage HUD collapsed.",
      visible: "Visible bars:",
      pillNames: { context: "Context", fiveHour: "5h", sevenDay: "7d", cache: "Cache", cost: "Cost", saved: "Saved", models: "Models" },
      presets: { lean: "Desktop lean", all: "All" },
      presetSet: { lean: "Desktop lean: 5h · 7d · Cache · Cost · Saved shown; Context and Models hidden.", all: "All seven pills shown." },
      lastPill: "At least one pill stays on: switch another one on first.",
      pillShown: (name) => `${name} pill shown.`,
      pillHidden: (name, key) => `${name} pill hidden. /hud toggle ${key} shows it again.`,
      usage: "Usage: /hud [show | hide | expand | collapse | toggle context|5h|7d|cache|cost|saved|models | preset lean|all]",
      failed: "Usage HUD: the command failed.",
    },
  },
  fr: {
    weather: { clear: "Clair", cloudy: "Nuageux", showers: "Averses", storm: "Orage", compact: "Compacter bientôt" },
    percent: (n) => `${n} %`,
    labels: { five_hour: "5h", seven_day: "7j", spend_limit: "$" },
    day: "j",
    hour: "h",
    minute: "min",
    second: "s",
    contextAlt: (word, percent, window) => `${word} · ${percent} de ${window}`,
    cache: "cache",
    expired: "expiré",
    compacted: "compacté",
    missed: "raté",
    causes: { model: "modèle changé", lapsed: "délai dépassé", prefix: "début modifié", compaction: "compaction" },
    underMinute: "< 1 min",
    cost: (usd) => (usd >= 100 ? `≈ ${Math.round(usd)} $` : `≈ ${usd.toFixed(2).replace(".", ",")} $`),
    weekdays: ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."],
    dayParts: ["nuit", "matin", "après-midi", "soir"],
    dayPart: (day, part) => `${day} ${part}`,
    night: (day, next) => `nuit de ${day} à ${next}`,
    nightDay: (day) => day,
    date: (day, d, m) => `${day} ${d}/${m}`,
    runOut: (when) => `⚠ à court ${when}`,
    runOutTip: (gained, over, when, time, reset) => `Au rythme de la semaine (+${gained} en ${over}), la limite 7 jours sera atteinte ${when} vers ${time}, avant la remise à zéro du ${reset}.`,
    recentOut: (gained, over, when, time) => `Au rythme des dernières ${over} (+${gained}) : ${when} vers ${time}.`,
    recentHolds: (gained, over) => `Au rythme des dernières ${over} (+${gained}), elle tiendrait jusqu’à la remise à zéro.`,
    lastPrompt: (usd) => `+${usd.toFixed(2).replace(".", ",")} $`,
    lastPrompt5h: (points) => `+${decimal(points).replace(".", ",")} % 5h`,
    share: (x) => `${decimal(x).replace(".", ",")} %`,
    weekEnd: (pct, day) => `→ ${pct} ${day}`,
    workWeek: "Rythme de la semaine compté sur les jours ouvrés (lun.–ven.).",
    perDayShort: (pct) => `${pct}/jour`,
    dayTips: { today: (pct) => `aujourd'hui +${pct}` },
    toRewrite: (tokens) => `${tokens} à réécrire`,
    newThread: "nouveau fil",
    money: (usd) => (usd < 0.01 ? "< 0,01 $" : `${amount(usd).replace(".", ",")} $`),
    atStake: (what) => `${what} en jeu`,
    tips: {
      costs: (readCost, rewrite) => `Relire le contexte : ${readCost} par message. S'il expire : ${rewrite} pour le réécrire.`,
      soon: (time, tokens, costs) =>
        `Le cache expire à ${time}. Envoie ton prochain message avant, sinon il réécrira ${tokens} tokens${costs ? ` (${costs.rewrite} au lieu de ${costs.read})` : ""}.`,
      expired: (tokens, cost) => `Le prochain message réécrira tout le contexte (${tokens}) au prix fort${cost ? `, ${cost}` : ""}.`,
      moved: (from, to, tokens, cost, until) =>
        `Modèle changé (${from} → ${to}) : le cache ne suit pas. Le prochain message réécrira tout le contexte (${tokens}) au prix ${deFr(to)}${cost ? `, ${cost}` : ""}. En revenant à ${from} avant ${until}, son cache sert encore.`,
      compact: "/compact avant de reprendre : le contexte réécrit sera plus petit.",
      newThread: "Un nouveau fil évite cette réécriture ; une compaction relirait tout.",
      missed: (share, cause, tokens, surcharge) =>
        `Ce message n'a lu que ${share} depuis le cache (${cause}) : il a réécrit ${tokens} tokens${surcharge ? `, ${surcharge} de plus qu'un message servi par le cache` : ""}.`,
      compacted: "Compacté : le prochain message écrira un cache neuf, plus petit.",
      coldCompact: (usd) => `Le cache est froid : bon moment pour compacter avant le prochain tour${usd ? ` (évite une réécriture de ${usd})` : ""}.`,
      busts: (n, usd, cause) => `Caches perdus : ${n}${usd ? ` · ${usd} réécrits` : ""}${cause ? ` · dernier : ${cause}` : ""}`,
      heavy: (n, jump, usd) => [`⚠ Tour lourd : ${n} ${n === 1 ? "étape" : "étapes"}`, jump ? `+${jump}` : "", usd || ""].filter(Boolean).join(" · "),
      byEffort: (list) => `Par effort : ${list}`,
      outputShare: (cost, tokens) => `Sortie et réflexion : ${cost} du coût (${tokens} des tokens)`,
      allOff: "Toutes les pastilles sont masquées : /hud preset all ou les interrupteurs de la carte les rétablissent.",
    },
    agents: (n) => (n === 1 ? "1 agent" : `${n} agents`),
    agentsRunning: (running, n) => `${running} en cours · ${n}`,
    costTips: {
      plan: "Coûts au prix catalogue de l'API : un abonnement n'est pas facturé au token, cela compte dans ses limites.",
      api: "Coûts au prix catalogue de l'API (estimations).",
    },
    team: {
      title: (n, running) => `Agents du fil : ${n}${running ? ` (${running} en cours)` : ""}`,
      line: (label, usd, share) => `${label} : ${usd}${share ? ` · ${share}` : ""}`,
      main: (model) => `${model} · fil principal`,
      group: (model, n) => `${model} · ${n === 1 ? "1 agent" : `${n} agents`}`,
      detail: (efforts, tokens) => `  ${efforts ? `effort ${efforts} · ` : ""}${tokens} tokens`,
      efforts: { low: "bas", medium: "moyen", high: "élevé", xhigh: "très élevé", max: "max" },
      none: "Aucun sous-agent dans ce fil.",
      running: (model, description, time) => `En cours : ${model} · « ${description} » · ${time}`,
      saved: (usd, model) => `Délégation : ${usd} économisés par rapport à ${model}.`,
      doing: (tool, n) => `  ↳ ${tool} · ${n === 1 ? "1 appel" : `${n} appels`}`,
      batch: (n, wall, usd) => `Dernier lot : ${n} agents en ${wall}${usd ? ` · ${usd}` : ""}`,
      batchHow: (together, calls) => [together ? `${together.toFixed(1).replace(".", ",")}× en parallèle` : "", calls ? `${calls} ${calls === 1 ? "appel d'outil" : "appels d'outils"}` : ""].filter(Boolean).join(" · "),
    },
    hud: {
      title: "Token Usage Hub",
      describe: "Afficher, masquer, déplier ou replier le HUD d'usage, basculer ses pastilles, ou choisir un préréglage",
      contextLabel: "Contexte",
      limitNames: { five_hour: "5 h", seven_day: "7 jours", spend_limit: "Dépense" },
      cacheLabel: "Cache de prompt",
      sessionLabel: "Session",
      ofWindow: (tokens, window) => `${tokens} sur ${window}`,
      resets: (when) => `remise à zéro ${when}`,
      asOf: (time) => `relevé de ${time}`,
      onPace: (pct) => `à ce rythme, ~${pct} à la remise à zéro`,
      outAt: (time) => `⚠ à ce rythme, épuisé vers ${time}`,
      reached: "limite atteinte",
      noLimits: "Aucune limite d'abonnement signalée (clé API, ou pas encore de réponse).",
      warm: "chaud",
      left: (time, until) => `encore ${time} · jusqu'à ${until}`,
      lifetime: (oneHour) => (oneHour ? "durée 1 h" : "durée 5 min"),
      hits: (last, session) => `lu depuis le cache : dernier ${last} · session ${session}`,
      saved: (usd) => `économisé ${usd}`,
      noCache: "pas encore de requête",
      off: "cache de prompt désactivé",
      tokens: (i, o, r, w) => `entrée ${i} · sortie ${o} · lu en cache ${r} · écrit en cache ${w}`,
      requests: (n) => (n === 1 ? "1 requête" : `${n} requêtes`),
      effort: (e) => `effort ${e}`,
      compact: "Compacter",
      compacting: "Compaction…",
      compactWaits: "Compacter · attend la fin de Claude",
      compactBusy: "Compacter attend : Claude travaille encore.",
      compactFailed: "La compaction n'a pas pu démarrer. Tape /compact toi-même.",
      shown: "HUD d'usage affiché.",
      hidden: "HUD d'usage masqué pour cette session. /hud le réaffiche.",
      expanded: "HUD d'usage déplié.",
      collapsed: "HUD d'usage replié.",
      visible: "Pastilles visibles :",
      pillNames: { context: "Contexte", fiveHour: "5 h", sevenDay: "7 j", cache: "Cache", cost: "Coût", saved: "Économies", models: "Modèles" },
      presets: { lean: "Bureau épuré", all: "Toutes" },
      presetSet: { lean: "Bureau épuré : 5 h · 7 j · Cache · Coût · Économies affichées ; Contexte et Modèles masqués.", all: "Les sept pastilles sont affichées." },
      lastPill: "Une pastille au moins reste affichée : affiches-en une autre d'abord.",
      pillShown: (name) => `Pastille ${name} affichée.`,
      pillHidden: (name, key) => `Pastille ${name} masquée. /hud toggle ${key} la réaffiche.`,
      usage: "Usage : /hud [show | hide | expand | collapse | toggle context|5h|7d|cache|cost|saved|models | preset lean|all]",
      failed: "HUD d'usage : la commande a échoué.",
    },
  },
  ru: {
    weather: { clear: "Ясно", cloudy: "Облачно", showers: "Ливни", storm: "Гроза", compact: "Скоро сжатие" },
    percent: (n) => `${n}%`,
    labels: { five_hour: "5ч", seven_day: "7д", spend_limit: "$" },
    day: "д",
    hour: "ч",
    minute: "мин",
    second: "с",
    contextAlt: (word, percent, window) => `${word} · ${percent} из ${window}`,
    cache: "кэш",
    expired: "истёк",
    compacted: "сжат",
    missed: "промах",
    causes: { model: "смена модели", lapsed: "истёк срок", prefix: "изменилось начало", compaction: "сжатие" },
    underMinute: "< 1 мин",
    cost: (usd) => (usd >= 100 ? `≈ ${Math.round(usd)} $` : `≈ ${usd.toFixed(2).replace(".", ",")} $`),
    weekdays: ["вс", "пн", "вт", "ср", "чт", "пт", "сб"],
    dayParts: ["ночью", "утром", "днём", "вечером"],
    dayPart: (day, part) => `${day} ${part}`,
    night: (day, next) => `в ночь на ${next}`,
    nightDay: (day, next) => next,
    date: (day, d, m) => `${day} ${d}.${m}`,
    runOut: (when) => `⚠ кончится ${when}`,
    runOutTip: (gained, over, when, time, reset) => `При темпе этой недели (+${gained} за ${over}) недельный лимит закончится ${when} около ${time}, до сброса ${reset}.`,
    recentOut: (gained, over, when, time) => `При темпе последних ${over} (+${gained}): ${when} около ${time}.`,
    recentHolds: (gained, over) => `При темпе последних ${over} (+${gained}) лимита хватит до сброса.`,
    lastPrompt: (usd) => `+${usd.toFixed(2).replace(".", ",")} $`,
    lastPrompt5h: (points) => `+${decimal(points).replace(".", ",")}% 5ч`,
    share: (x) => `${decimal(x).replace(".", ",")}%`,
    weekEnd: (pct, day) => `→ ${pct} ${day}`,
    workWeek: "Недельный темп считается только по будням (пн–пт).",
    perDayShort: (pct) => `${pct}/день`,
    dayTips: { today: (pct) => `сегодня +${pct}` },
    toRewrite: (tokens) => `${tokens} к перезаписи`,
    newThread: "новый тред",
    money: (usd) => (usd < 0.01 ? "< 0,01 $" : `${amount(usd).replace(".", ",")} $`),
    atStake: (what) => `под угрозой ${what}`,
    tips: {
      costs: (readCost, rewrite) => `Чтение контекста: ${readCost} за сообщение. Если кэш истечёт: ${rewrite} на повторную запись.`,
      soon: (time, tokens, costs) =>
        `Кэш истекает в ${time}. Отправь следующее сообщение до этого, иначе ${tokens} токенов запишутся заново${costs ? ` (${costs.rewrite} вместо ${costs.read})` : ""}.`,
      expired: (tokens, cost) => `Следующее сообщение заново запишет весь контекст (${tokens}) по полной цене${cost ? `, ${cost}` : ""}.`,
      moved: (from, to, tokens, cost, until) =>
        `Модель сменилась (${from} → ${to}): кэш не переносится. Следующее сообщение заново запишет весь контекст (${tokens}) по цене ${to}${cost ? `, ${cost}` : ""}. Если вернуться к ${from} до ${until}, её кэш ещё сработает.`,
      compact: "Сделай /compact перед продолжением: перезаписываемый контекст будет меньше.",
      newThread: "Новый тред избавит от перезаписи; сжатие прочитает всё заново.",
      missed: (share, cause, tokens, surcharge) =>
        `Это сообщение прочитало из кэша только ${share} (${cause}): ${tokens} токенов записаны заново${surcharge ? `, на ${surcharge} дороже, чем сообщение из кэша` : ""}.`,
      compacted: "Сжато: следующее сообщение запишет новый, меньший кэш.",
      coldCompact: (usd) => `Кэш остыл — лучший момент для сжатия перед следующим ходом${usd ? ` (без перезаписи на ${usd})` : ""}.`,
      busts: (n, usd, cause) => `Сбросы кэша: ${n}${usd ? ` · перезаписано на ${usd}` : ""}${cause ? ` · последний: ${cause}` : ""}`,
      heavy: (n, jump, usd) => [`⚠ Тяжёлый ход: ${n} ${plural(n, "шаг", "шага", "шагов")}`, jump ? `+${jump}` : "", usd || ""].filter(Boolean).join(" · "),
      byEffort: (list) => `По усилию: ${list}`,
      outputShare: (cost, tokens) => `Вывод и размышления: ${cost} стоимости (${tokens} токенов)`,
      allOff: "Все плашки скрыты: /hud preset all или переключатели карточки вернут их.",
    },
    agents: (n) => `${n} ${plural(n, "агент", "агента", "агентов")}`,
    agentsRunning: (running, n) => `${running} в работе · ${n}`,
    costTips: {
      plan: "Стоимость по прайсовым ценам API: подписка не тарифицируется по токенам, это идёт в зачёт её лимитов.",
      api: "Стоимость по прайсовым ценам API (оценка).",
    },
    team: {
      title: (n, running) => `Агенты в треде: ${n}${running ? ` (в работе: ${running})` : ""}`,
      line: (label, usd, share) => `${label}: ${usd}${share ? ` · ${share}` : ""}`,
      main: (model) => `${model} · основной тред`,
      group: (model, n) => `${model} · ${n} ${plural(n, "агент", "агента", "агентов")}`,
      detail: (efforts, tokens) => `  ${efforts ? `усилие ${efforts} · ` : ""}${tokens} токенов`,
      efforts: { low: "низкое", medium: "среднее", high: "высокое", xhigh: "очень высокое", max: "макс." },
      none: "В этом треде пока нет субагентов.",
      running: (model, description, time) => `В работе: ${model} · «${description}» · ${time}`,
      saved: (usd, model) => `Делегирование: сэкономлено ${usd} по сравнению с ${model}.`,
      doing: (tool, n) => `  ↳ ${tool} · ${n} ${plural(n, "вызов", "вызова", "вызовов")}`,
      batch: (n, wall, usd) => `Последняя группа: ${n} ${plural(n, "агент", "агента", "агентов")} за ${wall}${usd ? ` · ${usd}` : ""}`,
      batchHow: (together, calls) =>
        [together ? `${together.toFixed(1).replace(".", ",")}× параллельно` : "", calls ? `${calls} ${plural(calls, "вызов", "вызова", "вызовов")} ${plural(calls, "инструмента", "инструментов", "инструментов")}` : ""].filter(Boolean).join(" · "),
    },
    hud: {
      title: "Token Usage Hub",
      describe: "Показать, скрыть, развернуть или свернуть панель расхода, переключить её плашки или выбрать набор",
      contextLabel: "Контекст",
      limitNames: { five_hour: "5 часов", seven_day: "7 дней", spend_limit: "Расходы" },
      cacheLabel: "Кэш промпта",
      sessionLabel: "Сессия",
      ofWindow: (tokens, window) => `${tokens} из ${window}`,
      resets: (when) => `сброс ${when}`,
      asOf: (time) => `данные на ${time}`,
      onPace: (pct) => `при этом темпе ~${pct} к сбросу`,
      outAt: (time) => `⚠ при этом темпе закончится около ${time}`,
      reached: "лимит исчерпан",
      noLimits: "Лимиты подписки не сообщаются (ключ API или ещё нет ответа).",
      warm: "тёплый",
      left: (time, until) => `осталось ${time} · до ${until}`,
      lifetime: (oneHour) => (oneHour ? "срок 1 час" : "срок 5 минут"),
      hits: (last, session) => `из кэша: последний ${last} · сессия ${session}`,
      saved: (usd) => `сэкономлено ${usd}`,
      noCache: "запросов ещё не было",
      off: "кэш промпта отключён",
      tokens: (i, o, r, w) => `вход ${i} · выход ${o} · чтение кэша ${r} · запись кэша ${w}`,
      requests: (n) => `${n} ${plural(n, "запрос", "запроса", "запросов")}`,
      effort: (e) => `усилие ${e}`,
      compact: "Сжать",
      compacting: "Сжатие…",
      compactWaits: "Сжать · ждёт окончания ответа",
      compactBusy: "Сжатие ждёт: Claude ещё работает.",
      compactFailed: "Не удалось начать сжатие. Введите /compact вручную.",
      shown: "Панель расхода показана.",
      hidden: "Панель расхода скрыта до конца сессии. /hud вернёт её.",
      expanded: "Панель расхода развёрнута.",
      collapsed: "Панель расхода свёрнута.",
      visible: "Видимые плашки:",
      pillNames: { context: "Контекст", fiveHour: "5ч", sevenDay: "7д", cache: "Кэш", cost: "Стоимость", saved: "Экономия", models: "Модели" },
      presets: { lean: "Компактно", all: "Все" },
      presetSet: { lean: "Компактно: показаны 5ч · 7д · Кэш · Стоимость · Экономия; Контекст и Модели скрыты.", all: "Показаны все семь плашек." },
      lastPill: "Хотя бы одна плашка остаётся: сначала включите другую.",
      pillShown: (name) => `Плашка «${name}» показана.`,
      pillHidden: (name, key) => `Плашка «${name}» скрыта. /hud toggle ${key} покажет её снова.`,
      usage: "Использование: /hud [show | hide | expand | collapse | toggle context|5h|7d|cache|cost|saved|models | preset lean|all]",
      failed: "Панель расхода: команда не выполнена.",
    },
  },
};
let T = TEXT.en;

// Words of the desktop app's pills, icons and hover cards (from token-weather-usage's own).
const DESK_TEXT = {
  en: {
    icons: { five_hour: "5-hour limit", seven_day: "7-day limit", spend_limit: "Spend limit", reset: "Resets in", cache: "Prompt cache", cost: "Session cost", agents: "Agents", day: "Daily budget", saved: "Savings", models: "Model and effort" },
    saved: "Saved",
    savedTitle: (usd) => `Saved this session: ${usd}`,
    savedCache: (usd) => `Prompt cache: ${usd}`,
    savedCacheHow: "  reads billed at the cache price, not the full input price",
    savedAgents: (usd) => `Subagent delegation: ${usd}`,
    savedAgentsHow: (model) => `  compared with running the subagents on ${model}`,
    savedNone: "Nothing saved yet: savings start with the first cache read or the first subagent.",
    turnsAlt: (n) => `Tokens added by the last ${n} prompts`,
    gaugeAlt: (label, value) => `${label}: ${value} used`,
    barAlt: (label, value) => `${label}: ${value}`,
    resetsAt: (time) => `Resets at ${time}`,
    runOutShort: (when) => `⚠ ${when}`,
    weekEndTip: (gained, over, pct, reset, left) => [`At this week's pace (+${gained} in ${over}), the week ends around ${pct}.`, `Resets ${reset}${left ? `, in ${left}` : ""}.`],
    perDay: "a day",
    budget: (left, time, pct, reset) => `${left} left${time ? ` for ${time}` : ""}: ${pct} a day until the reset on ${reset}.`,
    total: (usd) => `Thread cost ${usd}`,
    last: (what) => `Last prompt: ${what}`,
    noAgents: "No subagents yet",
    m: "m",
    costShort: (n) => `≈ $${n}`,
    moneyShort: (n) => `$${n}`,
    lastShort: (n) => `+$${n}`,
  },
  fr: {
    icons: { five_hour: "Limite 5 h", seven_day: "Limite 7 jours", spend_limit: "Plafond de dépense", reset: "Remise à zéro dans", cache: "Cache de prompt", cost: "Coût du fil", agents: "Agents", day: "Budget par jour", saved: "Économies", models: "Modèle et effort" },
    saved: "Économies",
    savedTitle: (usd) => `Économisé dans cette session : ${usd}`,
    savedCache: (usd) => `Cache de prompt : ${usd}`,
    savedCacheHow: "  lectures facturées au prix du cache, pas au prix d'entrée plein",
    savedAgents: (usd) => `Délégation aux sous-agents : ${usd}`,
    savedAgentsHow: (model) => `  par rapport aux mêmes sous-agents sur ${model}`,
    savedNone: "Rien d'économisé pour l'instant : les économies commencent à la première lecture du cache ou au premier sous-agent.",
    turnsAlt: (n) => `Tokens ajoutés par les ${n} derniers prompts`,
    gaugeAlt: (label, value) => `${label} : ${value} consommés`,
    barAlt: (label, value) => `${label} : ${value}`,
    resetsAt: (time) => `Remise à zéro à ${time}`,
    runOutShort: (when) => `⚠ ${when}`,
    weekEndTip: (gained, over, pct, reset, left) => [`Au rythme de la semaine (+${gained} en ${over}), la semaine finirait vers ${pct}.`, `Remise à zéro ${reset}${left ? `, dans ${left}` : ""}.`],
    perDay: "par jour",
    budget: (left, time, pct, reset) => `${left} restants${time ? ` pour ${time}` : ""} : ${pct} par jour jusqu'à la remise à zéro du ${reset}.`,
    total: (usd) => `Coût du fil ${usd}`,
    last: (what) => `Dernier message : ${what}`,
    noAgents: "Pas encore de sous-agent",
    m: " min",
    costShort: (n) => `≈ ${n.replace(".", ",")} $`,
    moneyShort: (n) => `${n.replace(".", ",")} $`,
    lastShort: (n) => `+${n.replace(".", ",")} $`,
  },
  ru: {
    icons: { five_hour: "Лимит на 5 часов", seven_day: "Лимит на 7 дней", spend_limit: "Лимит расходов", reset: "Сброс через", cache: "Кэш промпта", cost: "Стоимость сессии", agents: "Агенты", day: "Бюджет на день", saved: "Экономия", models: "Модель и усилие" },
    saved: "Экономия",
    savedTitle: (usd) => `Сэкономлено за сессию: ${usd}`,
    savedCache: (usd) => `Кэш промпта: ${usd}`,
    savedCacheHow: "  чтение по цене кэша, а не по полной цене ввода",
    savedAgents: (usd) => `Делегирование субагентам: ${usd}`,
    savedAgentsHow: (model) => `  по сравнению с теми же субагентами на ${model}`,
    savedNone: "Пока ничего не сэкономлено: экономия начнётся с первого чтения кэша или первого субагента.",
    turnsAlt: (n) => `Токены, добавленные последними промптами: ${n}`,
    gaugeAlt: (label, value) => `${label}: израсходовано ${value}`,
    barAlt: (label, value) => `${label}: ${value}`,
    resetsAt: (time) => `Сброс в ${time}`,
    runOutShort: (when) => `⚠ ${when}`,
    weekEndTip: (gained, over, pct, reset, left) => [`При темпе этой недели (+${gained} за ${over}) неделя закончится примерно на ${pct}.`, `Сброс ${reset}${left ? `, через ${left}` : ""}.`],
    perDay: "в день",
    budget: (left, time, pct, reset) => `Осталось ${left}${time ? ` на ${time}` : ""}: ${pct} в день до сброса ${reset}.`,
    total: (usd) => `Стоимость треда ${usd}`,
    last: (what) => `Последний промпт: ${what}`,
    noAgents: "Субагентов пока нет",
    m: " мин",
    costShort: (n) => `≈ ${n.replace(".", ",")} $`,
    moneyShort: (n) => `${n.replace(".", ",")} $`,
    lastShort: (n) => `+${n.replace(".", ",")} $`,
  },
};
let D = DESK_TEXT.en;

// The expanded card's words: its tabs, ranges, six tiles, the book line and the models table.
// Book sizes are rough token counts of the whole text (about 1.3 tokens a word).
const BOOK_TOKENS = [38_000, 39_000, 61_000, 124_000, 268_000, 763_000];
const STATS_TEXT = {
  en: {
    tabs: { overview: "Overview", models: "Models" },
    ranges: { all: "All", 30: "30d", 7: "7d" },
    tiles: { tokens: "Total tokens", messages: "Messages", sessions: "Sessions", active: "Active days", peak: "Peak hour", favorite: "Favorite model" },
    group: (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ","),
    hour: (h) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "AM" : "PM"}`,
    books: ["A Christmas Carol", "Animal Farm", "The Great Gatsby", "The Hobbit", "Moby-Dick", "War and Peace"],
    more: (times, book) => `You've used ~${times}× more tokens than ${book}.`,
    part: (pct, book) => `So far, about ${pct}% of the tokens in ${book}.`,
    heatAlt: (n) => `Activity over the last 26 weeks: ${n} active days`,
    table: { model: "Model", input: "Input", output: "Output", read: "Cache read", write: "Cache write", cost: "≈ Cost" },
    others: "Others",
    spent: (usd, saved) => `Total spent ${usd} · saved ${saved} by the prompt cache`,
    none: "Nothing counted in this range yet: counts start with this version.",
    cold: "Cold cache: compact first",
  },
  fr: {
    tabs: { overview: "Aperçu", models: "Modèles" },
    ranges: { all: "Tout", 30: "30 j", 7: "7 j" },
    tiles: { tokens: "Tokens au total", messages: "Messages", sessions: "Sessions", active: "Jours actifs", peak: "Heure de pointe", favorite: "Modèle favori" },
    group: (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " "),
    hour: (h) => `${h} h`,
    books: ["Un chant de Noël", "La Ferme des animaux", "Gatsby le Magnifique", "Le Hobbit", "Moby Dick", "Guerre et Paix"],
    more: (times, book) => `Environ ${times} fois plus de tokens que ${book}.`,
    part: (pct, book) => `Pour l'instant, environ ${pct} % des tokens de ${book}.`,
    heatAlt: (n) => `Activité des 26 dernières semaines : ${n} jours actifs`,
    table: { model: "Modèle", input: "Entrée", output: "Sortie", read: "Lu cache", write: "Écrit cache", cost: "≈ Coût" },
    others: "Autres",
    spent: (usd, saved) => `Dépensé ${usd} · économisé ${saved} grâce au cache`,
    none: "Rien de compté sur cette période : le compte commence avec cette version.",
    cold: "Cache froid : compacter d'abord",
  },
  ru: {
    tabs: { overview: "Обзор", models: "Модели" },
    ranges: { all: "Всё", 30: "30 д", 7: "7 д" },
    tiles: { tokens: "Всего токенов", messages: "Сообщения", sessions: "Сессии", active: "Активные дни", peak: "Пиковый час", favorite: "Любимая модель" },
    group: (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " "),
    hour: (h) => `${h}:00`,
    books: ["«Рождественская песнь»", "«Скотный двор»", "«Великий Гэтсби»", "«Хоббит»", "«Моби Дик»", "«Война и мир»"],
    more: (times, book) => `Примерно в ${times} раз больше токенов, чем в книге ${book}.`,
    part: (pct, book) => `Пока примерно ${pct} % токенов книги ${book}.`,
    heatAlt: (n) => `Активность за 26 недель: активных дней ${n}`,
    table: { model: "Модель", input: "Ввод", output: "Вывод", read: "Из кэша", write: "В кэш", cost: "≈ Цена" },
    others: "Другие",
    spent: (usd, saved) => `Потрачено ${usd} · кэш сэкономил ${saved}`,
    none: "За этот период пока ничего: счёт начинается с этой версии.",
    cold: "Кэш остыл: сначала сжать",
  },
};
let S = STATS_TEXT.en;

// Russian plural: 1 агент, 2 агента, 5 агентов.
function plural(n, one, few, many) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

// 2.32, or 182 from 100 dollars (cents dropped).
function amount(usd) {
  return Math.round(usd * 100) >= 10_000 ? String(Math.round(usd)) : usd.toFixed(2);
}

// "≈ $2.32"; under a cent, "< $0.01" alone.
function approx(usd) {
  return usd < 0.01 ? T.money(usd) : `≈ ${T.money(usd)}`;
}

// ---------- Colours: theme keys only, so light and dark themes both read ----------

const TONES = { calm: "success", fast: "warning", alert: "error" };
// ---------- Context weather (Token Weather) ----------

const HISTORY = 12;
const BARS = "▁▂▃▄▅▆▇█";
const FORECAST = [
  // Single-column symbols, no emoji: they line up in every font.
  { upTo: 25, id: "clear", icon: "☀", color: "success" },
  { upTo: 50, id: "cloudy", icon: "☁", color: "suggestion" },
  { upTo: 75, id: "showers", icon: "☂", color: "warning" },
  { upTo: 90, id: "storm", icon: "☇", color: "claude" },
  { upTo: Infinity, id: "compact", icon: "↯", color: "error" },
];
const TURN_BARS = 5;

// Context readings: { tokens, window, percent }, oldest first.
let readings = [];
// The context of the main thread's latest request, while a turn runs: what the band shows until
// turn.complete records the official reading. { tokens, window }; null between turns.
let live = null;
// The last context window seen, for a live reading before the first official one.
let lastWindow = 0;
// The model of the request the last official reading followed; "" before any.
let windowModel = "";
// Each session's readings are kept in $.store, so the bars come back after a restart.
const TURNS_PREFIX = "turns:";
const TURNS_KEEP_MS = 8 * 24 * 3_600_000;
const TURNS_VERSION = 1;
const TEAM_KEEP = 200;
// The store refuses every write past 4 MiB: at most this many sessions' turns are kept.
const TURNS_MAX = 30;
let turnsKey = null;
// Set by /clear and /resume: the next event reads the new session's id before anything is saved.
let sessionDirty = false;

// ---------- Account limits ----------

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SPANS = { five_hour: 5 * HOUR, seven_day: 7 * DAY };
const ORDER = ["five_hour", "seven_day", "spend_limit"];
// Pace = share used minus share of time elapsed, in points. Above 0: faster than time;
// beyond 15, or at 90% used: alert.
const PACE_ALERT = 15;
const USED_ALERT = 90;
// Limits belong to the account: the latest reading, across sessions, lives in $.store.
const SHARED_KEY = "limits";
// Which pills show: { context, fiveHour, sevenDay, cache, cost, saved, models }, seven booleans,
// nothing else.
const PREFS_KEY = "prefs";
// A reading older than this is stamped "as of HH:MM" in the card.
const STALE_LIMITS = 15 * MINUTE;

let limits = { at: 0, list: [] };
// True once this session's own replies say it has no plan limits (an API key): the
// readings shared by other sessions are then not this account's to show here.
let noPlanHere = false;

const WEEK_KEY = "week";
const WEEK_GAP = 30 * MINUTE;
const WEEK_KEEP = 2 * DAY;
const PACE_SPAN = DAY;
const PACE_MIN_SPAN = 6 * HOUR;
const OUT_MIN_ELAPSED = DAY;
const OUT_MIN_USED = 15;
const OUT_ALERT = DAY;
let week = [];
// The weeklyPaceWorkdays option: the 7-day pace counts Monday to Friday only (local time).
let workWeek = false;
// The pills shown, as the last drawing read them from the state (the fallback line reads it too).
let shownPills = prefsOf(null);

function isWorkDay(ms) {
  const day = new Date(ms).getDay();
  return day >= 1 && day <= 5;
}

// The time between a and b that counts toward the week's pace: all of it, or its workdays.
function counted(a, b) {
  if (!workWeek) return Math.max(0, b - a);
  let total = 0;
  for (let t = a; t < b; ) {
    const nextDay = Math.min(b, new Date(t).setHours(24, 0, 0, 0));
    if (isWorkDay(t)) total += nextDay - t;
    t = nextDay;
  }
  return total;
}

// The instant when `amount` of counted time has passed after `from`; null if not before `limit`.
function countedAfter(from, span, limit) {
  if (!workWeek) return from + span < limit ? from + span : null;
  let rest = span;
  for (let t = from; t < limit; ) {
    const nextDay = Math.min(limit, new Date(t).setHours(24, 0, 0, 0));
    if (isWorkDay(t)) {
      if (nextDay - t > rest) return t + rest;
      rest -= nextDay - t;
    }
    t = nextDay;
  }
  return null;
}

// ---------- Prompt cache ----------

const TTL = { "5m": 5 * MINUTE, "1h": HOUR };
const CACHE_SOON = 10 * MINUTE;
const COMPACT_AT = 100_000;
const LARGE_CONTEXT = 300_000;
const MISS_SHARE = 50;
const MISS_WRITE = 1_000;
const GOOD_HIT = 90;
// Last main-loop request: { at, model, read, write, fresh, cause, main, rebuilt }.
let cache = null;
// The session's model as /model shows it, read at each drawing.
let mainNow = "";
// True from a compaction of the main conversation until its next request.
let compacted = false;
// Lifetime seen in the traffic ("5m" | "1h"), used when the engine gives none.
let seenTtl = null;
// What the cache saved this session, in dollars, at list prices.
let savedUsd = 0;
// Cache busts this session: how many, what their rewrites cost, and the last one's cause.
let busts = { n: 0, usd: 0, cause: "" };
// The turn running now and the last one ended: main-thread requests, context gained, cost.
let turnNow = null;
let turnLast = null;
const HEAVY = { steps: 15, tokens: 40_000, usd: 5 };
// Main-thread spend by effort level, and how much of it (and of the tokens) is output and
// thinking. In memory only; started again at a reload.
let byEffort = {};
let spend = { usd: 0, outUsd: 0, tokens: 0, outTokens: 0 };
// Context above which a cold cache makes this the best moment to compact.
const COLD_NUDGE = 120_000;
// The engine's own prompt-cache figures (session.measure and $.session.usage()): isWarm,
// expiresAt, ttl, lastMissCauses. Absent on builds that do not report them.
let engineCache = null;
// Main-thread totals, for the session section.
const emptyTotals = () => ({ input: 0, output: 0, read: 0, write: 0, requests: 0 });
let mainTotals = emptyTotals();
let mainEffort = null;

// Anthropic first-party list prices, USD per million tokens, as of 2026-11-09 (from
// token-weather-usage v3.20.0): input and cache read. Cache writes are 1.25× input for the
// 5-minute lifetime, 2× for 1 hour; output is 5× input (OUTPUT). Every dollar figure the HUD
// shows is an estimate from this table and is marked "≈".
const PRICES = {
  "claude-fable-5-2": { input: 8, read: 0.2 },
  "claude-mythos-5-2": { input: 8, read: 0.2 },
  "claude-fable-5-1": { input: 10, read: 0.25 },
  "claude-mythos-5-1": { input: 10, read: 0.25 },
  "claude-fable-5": { input: 10, read: 1 },
  "claude-mythos-5": { input: 10, read: 1 },
  "claude-opus-5-5": { input: 4, read: 0.2 },
  "claude-opus-5": { input: 5, read: 0.5 },
  "claude-opus-4-8": { input: 5, read: 0.5 },
  "claude-opus-4-7": { input: 5, read: 0.5 },
  "claude-opus-4-6": { input: 5, read: 0.5 },
  "claude-opus-4-5": { input: 5, read: 0.5 },
  "claude-opus-4-1": { input: 15, read: 1.5 },
  "claude-opus-4": { input: 15, read: 1.5 },
  "claude-sonnet-5-5": { input: 2, read: 0.1 },
  "claude-sonnet-5": { input: 2, read: 0.2 },
  "claude-sonnet-4-6": { input: 3, read: 0.3 },
  "claude-sonnet-4-5": { input: 3, read: 0.3 },
  "claude-haiku-5-5": { input: 0.1, read: 0.01, over: { at: 100_000, input: 0.5, read: 0.05 } },
  "claude-haiku-4-5": { input: 1, read: 0.1 },
};
const OUTPUT = 5;
// Environment switches read at session start.
let cacheEnv = {};

// Session cost in dollars as /cost totals it; null where the host keeps no ledger.
let cost = null;
let lastPrompt = null;
let promptBase = null;
let lastPrompt5h = null;
let promptBase5h = null;
let promptReset5h = null;

// ---------- Agents ----------

// Subagents running now: { id, description, type }.
let agents = [];
let agentsKey = "";
// Every subagent this thread ran, by id: { model, effort, usd, priced, input, read, write, output,
// at, description, type }.
let team = {};
// Each agent's latest tool and its calls so far, and when each agent ran. After agentpane
// (xuanji86/claude-agentpane, MIT).
let activity = {};
let waiting = {};
let runs = {};
let past = [];
let activityDirty = false;
let listed = [];
const BATCH_GAP = 30_000;
const IDLE = 60_000;
const STALLED = 10 * MINUTE;

// ---------- Busy guard for the Compact button ----------

// True from a main-thread request until that turn completes.
let mainTurnActive = false;
let mainTurnAt = 0;
// The last isWorking the band was drawn with.
let lastIsWorking = false;
// Compactions of the main conversation now running (any source).
let compactsInFlight = 0;
// A press of Compact waiting for its command to finish, and when it was made.
let pressPending = false;
let pressAt = 0;
// True from the moment the compact command is handed to the engine until it returns: a queued
// command can wait long, and no second press may join it.
let runInFlight = false;
// Bumped when a session ends: a press from before it does nothing after it.
let pressGen = 0;
// The clock at the last drawing.
let lastNow = 0;
const PRESS_STALE = 2 * MINUTE;
const WORKING_HEAL = 10_000;

// ---------- Display tick (cache countdown only) ----------

let tick = null;
let tickPeriod = 0;
let tickGen = 0;
let tickKey = "";
// Mirrors of what stops the tick, kept in step without waiting on $.
let hiddenNow = false;
let engineCollapsed = false;

// ---------- Layout ----------

const SEP = " │ ";
const TEXT_CELLS = 6;
const TOGGLE_CELLS = 3;

// ---------- Hooks ----------

export function register(on, options) {
  const language = options?.language;
  workWeek = flag(options?.weeklyPaceWorkdays, false);

  on("session.start", async ($, e, next) => {
    try {
      const lang = await languageOf($, language);
      T = TEXT[lang] ?? TEXT.en;
      D = DESK_TEXT[lang] ?? DESK_TEXT.en;
      S = STATS_TEXT[lang] ?? STATS_TEXT.en;
    } catch {
      T = TEXT.en;
      D = DESK_TEXT.en;
      S = STATS_TEXT.en;
    }
    // Registered before the session goes on; a refusal (an older build, a name taken) leaves
    // the band working without the command.
    try {
      await $.command.register({ name: "hud", description: T.hud.describe, argumentHint: "[show|hide|expand|collapse|toggle context|5h|7d|cache|cost|saved|models|preset lean|all]" });
    } catch {}
    // First, on its own: a later failure at start must not leave the kept choices unread (the
    // next toggle would then write over them).
    await loadPrefs($);
    try {
      stopTick();
      resetSession();
      limits = { at: 0, list: [] };
      week = [];
      noPlanHere = false;
      mainTurnActive = false;
      compactsInFlight = 0;
      pressPending = false;
      pressAt = 0;
      runInFlight = false;
      pressGen++;
      sessionDirty = false;
      cacheEnv = await cacheEnvOf($);
      turnsKey = TURNS_PREFIX + (await $.session.id());
      await restoreTurns($);
      statsKey = STATS_PREFIX + (await $.session.id());
      myStats = emptyStats();
      savedDays = null;
      startFolded = false;
      await loadStats($, true);
      const usage = await $.session.usage();
      takeUsage(usage);
      await refreshAgents($);
      nameTeam();
      // On start or reload the local reading may be stale (an idle session): the shared reading
      // wins, and the local one is published only when none exists yet.
      await adoptShared($);
      const list = Array.isArray(usage?.rateLimits) ? usage.rateLimits : [];
      if (limits.list.length === 0 && list.length > 0) await shareLimits($, list);
      hiddenNow = (await read($, isHidden)) === true;
      syncTick($, await $.clock.now());
      $.ui.invalidate("ui.render");
    } catch {
      // A failed start leaves the band empty until the next event.
    }
    return next(e);
  });

  on("session.end", async ($, e, next) => {
    const result = await next(e);
    try {
      stopTick();
      mainTurnActive = false;
      compactsInFlight = 0;
      pressPending = false;
      pressAt = 0;
      runInFlight = false;
      pressGen++;
      lastIsWorking = false;
      if (e.reason === "clear" || e.reason === "resume") {
        // The process goes on with another conversation: nothing is saved under the old key,
        // and the next event reads the new session's id.
        turnsKey = null;
        statsKey = null;
        myStats = emptyStats();
        savedDays = null;
        startFolded = false;
        sessionDirty = true;
        resetSession();
        hiddenNow = false;
        await update($, isHidden, () => false);
        await update($, isExpanded, () => false);
        $.ui.invalidate("ui.render");
      }
    } catch {}
    return result;
  });

  // Each model request. A subagent's goes to its line in the agents section; the main loop's
  // to the cache figures. The stream is passed on untouched.
  on("turn.step", async function* ($, e, next) {
    if (e.agentId) {
      const id = e.agentId;
      let at = 0;
      try {
        if (!runs[id]) await refreshAgents($);
        at = await $.clock.now();
        if (waiting[id]) {
          waiting[id] = false;
          touch(id, at, -1);
        }
        touch(id, at, 1);
      } catch {}
      let result;
      try {
        result = yield* next(e);
      } finally {
        try {
          touch(id, await $.clock.now(), -1);
        } catch {}
      }
      try {
        if (result?.usage) recordAgentStep(id, at, result.usage, e.model, e.effort);
        // Tool names only, never their arguments.
        const uses = result?.toolUses ?? [];
        if (runs[id] && uses.length) {
          const a = (activity[id] ??= { text: "", calls: 0 });
          a.text = toolText(uses[uses.length - 1].name);
          a.calls += uses.length;
          activityDirty = true;
          if (result.stopReason === "tool_use") {
            waiting[id] = true;
            touch(id, await $.clock.now(), 1);
          }
        }
        if (activityDirty) {
          activityDirty = false;
          $.ui.invalidate("ui.render");
        }
      } catch {}
      return result;
    }
    let at = 0;
    try {
      if (sessionDirty) await ensureSession($);
      at = await $.clock.now();
      mainTurnActive = true;
      mainTurnAt = at;
    } catch {}
    const result = yield* next(e);
    try {
      if (result?.usage) {
        // The turn's first request opens its count: the context and cost it started from.
        if (!turnNow) {
          const reading = currentReading();
          turnNow = { at, steps: 0, tokens0: reading?.tokens > 0 ? reading.tokens : null, cost0: cost, spend0: spend.usd };
        }
        turnNow.steps += 1;
        recordRequest(at, result.usage, e.model, e.effort);
        // The live context: this request's whole prompt, shown until the turn's own reading.
        const u = result.usage;
        const tokens = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
        const sameModel = !windowModel || modelId(u.model || e.model) === windowModel;
        live = tokens > 0 && sameModel ? { tokens, window: lastWindow } : null;
        mainNow = await sessionModel($);
        if (cache && mainNow) cache.main = mainNow;
        // The request may have started an agent.
        await refreshAgents($);
        syncTick($, await $.clock.now());
        $.ui.invalidate("ui.render");
      }
    } catch {}
    return result;
  });

  // One context reading after each main turn; a subagent's end updates its line.
  on("turn.complete", async ($, e, next) => {
    let result;
    try {
      result = await next(e);
    } finally {
      if (!e.agentId) mainTurnActive = false;
    }
    try {
      if (e.agentId) {
        if (waiting[e.agentId]) {
          waiting[e.agentId] = false;
          touch(e.agentId, await $.clock.now(), -1);
        }
        await refreshAgents($);
        nameTeam();
        await saveTurns($);
        await saveStats($);
        $.ui.invalidate("ui.render");
        return result;
      }
      if (sessionDirty) await ensureSession($);
      const usage = await $.session.usage();
      const before = turnNow ? turnNow.tokens0 : null;
      pushReading(usage.context);
      // The official reading replaces the live one, for the model its window belongs to.
      live = null;
      if (cache?.model) windowModel = modelId(cache.model);
      if (usage.promptCache) engineCache = usage.promptCache;
      if (usage.cost) {
        cost = usage.cost.usd;
        if (promptBase !== null && cost >= promptBase) lastPrompt = cost - promptBase;
        promptBase = cost;
      }
      const list = Array.isArray(usage.rateLimits) ? usage.rateLimits : [];
      // A reply came and named no window: this session has no plan limits.
      noPlanHere = list.length === 0 && (cache !== null || (usage.context?.tokens ?? 0) > 0);
      const now5h = fiveHourOf(list);
      if (now5h !== null) {
        const reset = fiveHourReset(list);
        const same = promptReset5h === null || reset === null || Math.abs(reset - promptReset5h) < MINUTE;
        lastPrompt5h = promptBase5h !== null && same && now5h >= promptBase5h ? Math.round((now5h - promptBase5h) * 10) / 10 : null;
        promptBase5h = now5h;
        promptReset5h = reset;
      }
      // The turn ends: its requests, the context it gained, what it cost. The next turn's own
      // figures replace them, so a warning clears after a normal turn.
      if (turnNow) {
        // The prompt that started the turn, counted at its first request.
        countMessage(turnNow.at);
        const reading = readings[readings.length - 1];
        const usdNow = cost !== null && turnNow.cost0 !== null ? Math.max(0, cost - turnNow.cost0) : lastPrompt ?? 0;
        turnLast = { steps: turnNow.steps, tokens: before !== null && reading ? Math.max(0, reading.tokens - before) : 0, usd: Math.max(usdNow, spend.usd - turnNow.spend0) };
        turnNow = null;
      }
      await saveTurns($);
      await saveStats($);
      if ((await $.clock.now()) - others.at > STATS_REFRESH) await loadStats($, false);
      syncTick($, await $.clock.now());
      $.ui.invalidate("ui.render");
    } catch {
      // No reading this turn: the band keeps the previous one.
    }
    return result;
  });

  // A compaction of the main conversation, from any source. It is counted while it runs (the
  // Compact button waits), and its result lowers the context at once. Never started here.
  on("session.compact", async ($, e, next) => {
    const main = !e.agentId && e.trigger !== "precompute";
    if (main) {
      compactsInFlight++;
      try {
        $.ui.invalidate("ui.render");
      } catch {}
    }
    let result;
    try {
      result = await next(e);
    } finally {
      if (main) {
        compactsInFlight = Math.max(0, compactsInFlight - 1);
        pressPending = false;
        pressAt = 0;
      }
    }
    if (!main || !result || typeof result.skip === "string") {
      try {
        $.ui.invalidate("ui.render");
      } catch {}
      return result;
    }
    try {
      const last = readings[readings.length - 1];
      if (Number.isFinite(result.tokensAfter) && result.tokensAfter > 0 && last?.window > 0) {
        pushReading({ tokens: result.tokensAfter, window: last.window });
      } else {
        pushReading((await $.session.usage()).context);
      }
      compacted = true;
      live = null;
      await saveTurns($);
      syncTick($, await $.clock.now());
      $.ui.invalidate("ui.render");
    } catch {}
    return result;
    // An observer never stands in a compaction's way: if this hook fails, the compaction goes on
    // (or keeps the result it already settled to).
  }).catch(($, e, next) => next(e));

  // Pushed by the engine after each main turn and when a limit moves: no polling.
  on("session.measure", async ($, e, next) => {
    const result = await next(e);
    try {
      if (sessionDirty) await ensureSession($);
      const list = Array.isArray(e.rateLimits) ? e.rateLimits : [];
      if (list.length > 0 && (e.changed ?? []).includes("rateLimits")) {
        noPlanHere = false;
        await shareLimits($, list);
      }
      if (e.cost) cost = e.cost.usd;
      if (e.promptCache) engineCache = e.promptCache;
      if (e.context?.window > 0) lastWindow = e.context.window;
      syncTick($, await $.clock.now());
      $.ui.invalidate("ui.render");
    } catch {}
    return result;
  });

  // /hud: the band shown or hidden, the card expanded or collapsed. Its answer is for the
  // person alone and goes in no request to the model.
  on("command.run", { command: "hud" }, async ($, e) => {
    if (sessionDirty) await ensureSession($);
    const arg = String(e.args ?? "").trim().toLowerCase();
    let text;
    if (arg === "") {
      const hide = !((await read($, isHidden)) === true);
      await setHidden($, hide);
      text = hide ? T.hud.hidden : T.hud.shown;
    } else if (arg === "hide" || arg === "off") {
      await setHidden($, true);
      text = T.hud.hidden;
    } else if (arg === "show" || arg === "on") {
      await setHidden($, false);
      text = T.hud.shown;
    } else if (arg === "expand" || arg === "open") {
      await setHidden($, false);
      await adoptShared($);
      await loadStats($, false);
      await update($, isExpanded, () => true);
      text = T.hud.expanded;
    } else if (arg === "collapse" || arg === "close") {
      await update($, isExpanded, () => false);
      text = T.hud.collapsed;
    } else if (/^toggle(\s|$)/.test(arg)) {
      const name = pillName(arg.slice("toggle".length).trim());
      if (name) {
        const shows = await togglePill($, name);
        text = shows === null ? T.hud.lastPill : shows ? T.hud.pillShown(T.hud.pillNames[name]) : T.hud.pillHidden(T.hud.pillNames[name], PILL_WORDS[name]);
      } else text = T.hud.usage;
    } else if (/^preset(\s|$)/.test(arg)) {
      const preset = arg.slice("preset".length).trim();
      if (preset === "lean" || preset === "all") {
        await presetPills($, preset);
        text = T.hud.presetSet[preset];
      } else text = T.hud.usage;
    } else text = T.hud.usage;
    return { text, isTextDisplayOnly: true };
  }).catch(() => ({ text: T.hud.failed, isTextDisplayOnly: true }));

  on("ui.render", { component: "AbovePrompt" }, renderBand).catch(renderFallback);
}

// ---------- Session switches and options ----------

function flag(value, fallback) {
  if (value === true || value === false) return value;
  const s = String(value ?? "").trim().toLowerCase();
  if (s === "true" || s === "1" || s === "yes" || s === "on") return true;
  if (s === "false" || s === "0" || s === "no" || s === "off") return false;
  return fallback;
}

// "en", "fr" or "ru": the option when it names one; "auto" reads the locale variables, and
// English is the answer whenever they are unset or name another language.
async function languageOf($, choice) {
  const c = String(choice ?? "en").trim().toLowerCase();
  if (c === "en" || c === "fr" || c === "ru") return c;
  if (c !== "auto") return "en";
  let locale = "";
  try {
    locale = (await $.env.get("LC_ALL")) || (await $.env.get("LC_MESSAGES")) || (await $.env.get("LANG")) || "";
  } catch {
    locale = "";
  }
  return /^fr/i.test(locale) ? "fr" : /^ru/i.test(locale) ? "ru" : "en";
}

// Everything that belongs to one conversation; limits, the week and options stay.
function resetSession() {
  readings = [];
  cache = null;
  mainNow = "";
  compacted = false;
  seenTtl = null;
  savedUsd = 0;
  engineCache = null;
  cost = null;
  lastPrompt = null;
  promptBase = null;
  lastPrompt5h = null;
  promptBase5h = null;
  promptReset5h = null;
  agents = [];
  agentsKey = "";
  listed = [];
  team = {};
  activity = {};
  waiting = {};
  runs = {};
  past = [];
  activityDirty = false;
  mainTotals = emptyTotals();
  mainEffort = null;
  tickKey = "";
  live = null;
  busts = { n: 0, usd: 0, cause: "" };
  turnNow = null;
  turnLast = null;
  byEffort = {};
  spend = { usd: 0, outUsd: 0, tokens: 0, outTokens: 0 };
}

// After /clear or /resume: the new session's id, its saved readings and its figures.
async function ensureSession($) {
  if (!sessionDirty) return;
  sessionDirty = false;
  try {
    turnsKey = TURNS_PREFIX + (await $.session.id());
    await restoreTurns($);
    statsKey = STATS_PREFIX + (await $.session.id());
    myStats = emptyStats();
    savedDays = null;
    startFolded = false;
    await loadStats($, true);
    takeUsage(await $.session.usage());
    await refreshAgents($);
    nameTeam();
  } catch {}
}

function takeUsage(usage) {
  pushReading(usage?.context);
  cost = usage?.cost?.usd ?? null;
  promptBase = cost;
  promptBase5h = fiveHourOf(usage?.rateLimits);
  promptReset5h = fiveHourReset(usage?.rateLimits);
  if (usage?.promptCache) engineCache = usage.promptCache;
}

async function setHidden($, value) {
  hiddenNow = value;
  if (value) stopTick();
  await update($, isHidden, () => value);
  if (!value) syncTick($, await $.clock.now());
}

// ---------- Pills shown: seven booleans ----------

// Exactly the seven switches, each a boolean; anything missing (a v1.0.0 value), damaged or not
// false reads as shown. This is the only shape that reaches the store's "prefs" key.
function prefsOf(p) {
  return { context: p?.context !== false, fiveHour: p?.fiveHour !== false, sevenDay: p?.sevenDay !== false, cache: p?.cache !== false, cost: p?.cost !== false, saved: p?.saved !== false, models: p?.models !== false };
}

// A pill's name from /hud toggle's argument; a few other words for the same pill.
function pillName(word) {
  const w = String(word ?? "").trim().toLowerCase();
  if (PILL_NAMES.includes(w)) return w;
  const aliases = { model: "models", agents: "models", savings: "saved", ctx: "context", "5h": "fiveHour", fivehour: "fiveHour", five_hour: "fiveHour", "7d": "sevenDay", sevenday: "sevenDay", seven_day: "sevenDay", week: "sevenDay", weekly: "sevenDay" };
  return Object.prototype.hasOwnProperty.call(aliases, w) ? aliases[w] : null;
}

// At each start and reload: the switches kept in the store, when there are any.
async function loadPrefs($) {
  try {
    const stored = await $.store.get(PREFS_KEY);
    if (stored !== undefined && stored !== null) await update($, pillsShown, () => prefsOf(stored));
    shownPills = prefsOf(await read($, pillsShown));
  } catch {}
}

// Flips one pill, at once on every surface (the state's readers redraw), and keeps the seven
// switches for the next sessions. The others come from the store when it has them, so a session
// started earlier does not undo another session's choice. Answers whether it shows, or null when
// it is the last pill on (one always stays).
async function togglePill($, name) {
  return writePills($, (base, mine) => ({ ...base, [name]: !mine[name] }), name);
}

// A preset: all seven switches at once ("lean" or "all").
async function presetPills($, preset) {
  return writePills($, () => PRESETS[preset], null);
}

// The one writer of the switches, to the state and to the store's "prefs" key.
async function writePills($, change, name) {
  let stored = null;
  try {
    stored = await $.store.get(PREFS_KEY);
  } catch {
    stored = null;
  }
  let next = prefsOf(null);
  let refused = false;
  await update($, pillsShown, (current) => {
    const mine = prefsOf(current);
    const base = stored !== undefined && stored !== null ? prefsOf(stored) : mine;
    next = prefsOf(change(base, mine));
    if (!PILL_NAMES.some((k) => next[k]) && base !== mine) next = prefsOf(change(mine, mine));
    // Never all off: the bar would strand its ▲ with nothing to say.
    if (!PILL_NAMES.some((k) => next[k])) {
      refused = true;
      next = mine;
    }
    return next;
  });
  if (refused) return null;
  shownPills = next;
  try {
    await $.store.set(PREFS_KEY, prefsOf(next));
  } catch {}
  $.ui.invalidate("ui.render");
  return name ? next[name] : true;
}

// ---------- Turns: readings kept per session ----------

// Restores this session's readings and deletes sessions idle for more than 8 days.
async function restoreTurns($) {
  const now = await $.clock.now();
  const kept = [];
  try {
    for (const key of await $.store.keys()) {
      if (!key.startsWith(TURNS_PREFIX)) continue;
      const saved = await $.store.get(key);
      if (key === turnsKey && saved && saved.v === TURNS_VERSION && Array.isArray(saved.readings)) {
        readings = saved.readings.filter((r) => r && r.window > 0 && Number.isFinite(r.tokens)).slice(-HISTORY);
        if (saved.cache && Number.isFinite(saved.cache.at)) cache = saved.cache;
        compacted = saved.compacted === true;
        if (saved.seenTtl === "5m" || saved.seenTtl === "1h") seenTtl = saved.seenTtl;
        if (Number.isFinite(saved.saved) && saved.saved >= 0) savedUsd = saved.saved;
        if (Number.isFinite(saved.lastPrompt)) lastPrompt = saved.lastPrompt;
        if (Number.isFinite(saved.lastPrompt5h)) lastPrompt5h = saved.lastPrompt5h;
        team = teamOf(saved.team);
        if (saved.main && typeof saved.main === "object") {
          const totals = emptyTotals();
          for (const k of Object.keys(totals)) if (Number.isFinite(saved.main[k]) && saved.main[k] >= 0) totals[k] = saved.main[k];
          mainTotals = totals;
        }
        if (typeof saved.mainEffort === "string") mainEffort = clean(saved.mainEffort, 16);
      } else if (!saved || !(now - saved.at < TURNS_KEEP_MS)) await $.store.delete(key);
      else kept.push([key, saved.at]);
    }
    // Past TURNS_MAX sessions, the least recent go.
    kept.sort((a, b) => b[1] - a[1]);
    for (const [key] of kept.slice(TURNS_MAX - 1)) await $.store.delete(key);
  } catch {
    // Unreadable store: the band starts from scratch.
  }
}

// A stored agents table, rebuilt field by field: only numbers that are numbers, only strings
// that are strings, and no key that could reach an object's prototype.
function teamOf(stored) {
  const out = {};
  if (!stored || typeof stored !== "object") return out;
  const count = (v) => (Number.isFinite(v) && v >= 0 ? v : 0);
  const text = (v, n) => (typeof v === "string" ? clean(v, n) : "");
  for (const [id, a] of Object.entries(stored).slice(-TEAM_KEEP)) {
    if (!a || typeof a !== "object" || id === "__proto__" || id === "constructor" || id === "prototype") continue;
    out[id] = {
      model: text(a.model, 64),
      effort: typeof a.effort === "string" ? clean(a.effort, 16) : null,
      usd: count(a.usd),
      priced: a.priced !== false,
      input: count(a.input),
      read: count(a.read),
      write: count(a.write),
      output: count(a.output),
      at: count(a.at),
      type: text(a.type, 48),
    };
  }
  return out;
}

async function saveTurns($) {
  if (!turnsKey || sessionDirty) return;
  try {
    // The store rejects every write past 4 MiB: the agents kept are the most recent ones.
    const ids = Object.keys(team);
    if (ids.length > TEAM_KEEP) {
      const keep = ids.sort((a, b) => (team[b].at ?? 0) - (team[a].at ?? 0)).slice(0, TEAM_KEEP);
      team = Object.fromEntries(keep.map((id) => [id, team[id]]));
    }
    await $.store.set(turnsKey, {
      v: TURNS_VERSION,
      at: await $.clock.now(),
      readings,
      cache,
      compacted,
      seenTtl,
      saved: savedUsd,
      lastPrompt,
      lastPrompt5h,
      team,
      main: mainTotals,
      mainEffort,
    });
  } catch {
    // Not saved this turn: the bars come back on the next one.
  }
}

// ---------- Usage stats: day by day, in the mod's own store ----------
//
// Each session keeps one entry under stats:<session id>: per local day, the messages (your
// prompts and the main thread's replies), the hour each came, and per model the requests, the
// token counts and their cost at list prices, with what the prompt cache saved. Numbers and model
// ids only. A session idle for two days folds into one "stats-past" entry; days older than 27
// weeks go. Nothing else is read: no file, so the heatmap fills from the day this version runs.

const STATS_PREFIX = "stats:";
const PAST_KEY = "stats-past";
const STATS_VERSION = 1;
const STATS_WEEKS = 26;
const STATS_KEEP_DAYS = (STATS_WEEKS + 1) * 7;
const STATS_FOLD = 2 * DAY;
const STATS_REFRESH = 5 * MINUTE;
const PAST_IDS = 400;
const DAY_MODELS = 12;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MODEL_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const NOT_KEYS = ["__proto__", "constructor", "prototype"];
let statsKey = null;
// This session's days, and every other session's with the past entry's, merged.
let myStats = emptyStats();
let others = { at: 0, days: {}, starts: {} };
// This session's days as last written (JSON), or null before the first write: if another
// session folds this key while this one lives on, the next save writes only what came since.
let savedDays = null;
// True once this session's start is held by the past entry (its key was folded): it counts once.
let startFolded = false;

function emptyStats() {
  return { start: "", days: {} };
}

// One day's record: messages, messages per hour, per model [requests, input, output, cache read,
// cache write, ≈ USD], and ≈ USD the prompt cache saved.
function blankDay() {
  return { m: 0, h: new Array(24).fill(0), u: {}, v: 0 };
}

// The local calendar day, "2026-12-09".
function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// The local calendar day `n` days before the day of `ms`, by the calendar (a day across a
// daylight-saving change is 23 or 25 hours, so never `ms - n * DAY`).
function daysBack(ms, n) {
  const d = new Date(ms);
  return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n, 12).getTime());
}

// A count: a finite number from 0 to 1e15, else 0 (a damaged value can never sum to Infinity).
const NUMBER_CAP = 1e15;
const count = (v) => (Number.isFinite(v) && v >= 0 ? Math.min(v, NUMBER_CAP) : 0);

// A day key, or "".
const dayOnly = (k) => (typeof k === "string" && DAY_RE.test(k) ? k : "");

// A model id fit to be a key: the price table's spelling, else "other".
function modelKey(model) {
  const id = modelId(model);
  return MODEL_RE.test(id) && !NOT_KEYS.includes(id) ? id : "other";
}

function dayAt(at) {
  const k = dayKey(at);
  if (!myStats.start) myStats.start = k;
  if (!Object.prototype.hasOwnProperty.call(myStats.days, k)) myStats.days[k] = blankDay();
  return myStats.days[k];
}

function countMessage(at) {
  if (!(at > 0)) return;
  const d = dayAt(at);
  d.m += 1;
  d.h[new Date(at).getHours()] += 1;
}

function countUsage(at, model, u, usd, saved) {
  if (!(at > 0)) return;
  const d = dayAt(at);
  let id = modelKey(model);
  if (!Object.prototype.hasOwnProperty.call(d.u, id) && Object.keys(d.u).length >= DAY_MODELS) id = "other";
  if (!Object.prototype.hasOwnProperty.call(d.u, id)) d.u[id] = [0, 0, 0, 0, 0, 0];
  const row = d.u[id];
  row[0] += 1;
  row[1] += count(u.input);
  row[2] += count(u.output);
  row[3] += count(u.read);
  row[4] += count(u.write);
  row[5] += count(usd);
  d.v += count(saved);
}

// Stored days, rebuilt field by field: a day key, numbers that are numbers, model ids that are
// ids; days older than `oldest` dropped.
function daysOf(raw, oldest) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, d] of Object.entries(raw)) {
    if (!DAY_RE.test(k) || k < oldest || !d || typeof d !== "object") continue;
    const day = blankDay();
    day.m = count(d.m);
    day.v = count(d.v);
    if (Array.isArray(d.h)) for (let i = 0; i < 24; i++) day.h[i] = count(d.h[i]);
    if (d.u && typeof d.u === "object") {
      for (const [id, row] of Object.entries(d.u).slice(0, 200)) {
        if (modelKey(id) !== id || !Array.isArray(row)) continue;
        // Past the cap, a model joins "other": merged days never lose a model's figures.
        const key = Object.prototype.hasOwnProperty.call(day.u, id) || Object.keys(day.u).length < DAY_MODELS ? id : "other";
        if (!Object.prototype.hasOwnProperty.call(day.u, key)) day.u[key] = [0, 0, 0, 0, 0, 0];
        for (let i = 0; i < 6; i++) day.u[key][i] = count(day.u[key][i] + count(row[i]));
      }
    }
    out[k] = day;
  }
  return out;
}

// A session's stored entry, or null when damaged, of another version, or all older than kept.
function statsOf(s, oldest) {
  if (!s || typeof s !== "object" || s.v !== STATS_VERSION || !Number.isFinite(s.at)) return null;
  const start = typeof s.start === "string" && DAY_RE.test(s.start) ? s.start : "";
  const days = daysOf(s.days, oldest);
  const kept = Object.keys(days).sort();
  if (!start || kept.length === 0) return null;
  // A start whose day has gone counts on the oldest day kept.
  return { at: s.at, start: start < kept[0] ? kept[0] : start, days };
}

// The past entry: the sessions folded in (key and the time of the entry folded), sessions
// started per day, and the days.
function pastOf(s, oldest) {
  const past = { ids: [], starts: {}, days: {} };
  if (!s || typeof s !== "object" || s.v !== STATS_VERSION) return past;
  if (Array.isArray(s.ids)) {
    past.ids = s.ids.filter((x) => Array.isArray(x) && typeof x[0] === "string" && x[0].startsWith(STATS_PREFIX) && x[0].length <= 120 && Number.isFinite(x[1])).map((x) => [x[0], x[1]]).slice(-PAST_IDS);
  }
  if (s.starts && typeof s.starts === "object") for (const [k, n] of Object.entries(s.starts)) if (DAY_RE.test(k) && k >= oldest && count(n) > 0) past.starts[k] = count(n);
  past.days = daysOf(s.days, oldest);
  return past;
}

function addDays(into, days) {
  for (const [k, d] of Object.entries(days)) {
    if (!Object.prototype.hasOwnProperty.call(into, k)) into[k] = blankDay();
    const t = into[k];
    t.m += d.m;
    t.v += d.v;
    for (let i = 0; i < 24; i++) t.h[i] += d.h[i];
    for (const [id, row] of Object.entries(d.u)) {
      if (!Object.prototype.hasOwnProperty.call(t.u, id)) t.u[id] = [0, 0, 0, 0, 0, 0];
      for (let i = 0; i < 6; i++) t.u[id][i] += row[i];
    }
  }
}

// Takes `days` back out of `from` (what a fold already holds); a day left empty goes.
function subtractDays(from, days) {
  for (const [k, d] of Object.entries(days)) {
    if (!Object.prototype.hasOwnProperty.call(from, k)) continue;
    const t = from[k];
    t.m = Math.max(0, t.m - d.m);
    t.v = Math.max(0, t.v - d.v);
    for (let i = 0; i < 24; i++) t.h[i] = Math.max(0, t.h[i] - d.h[i]);
    for (const [id, row] of Object.entries(d.u)) {
      if (!Object.prototype.hasOwnProperty.call(t.u, id)) continue;
      for (let i = 0; i < 6; i++) t.u[id][i] = Math.max(0, t.u[id][i] - row[i]);
      if (t.u[id][0] === 0) delete t.u[id];
    }
    if (t.m === 0 && Object.keys(t.u).length === 0) delete from[k];
  }
}

function addStarts(into, starts) {
  for (const [k, n] of Object.entries(starts)) into[k] = (Object.prototype.hasOwnProperty.call(into, k) ? into[k] : 0) + n;
}

// Reads every session's entry and the past entry; `own` also restores this session's (a reload).
// Sessions idle for two days fold into the past entry: their keys go only once a read-back shows
// the fold kept, so two sessions folding at once never count a session twice or lose it.
async function loadStats($, own) {
  const now = await $.clock.now();
  const oldest = daysBack(now, STATS_KEEP_DAYS);
  const merged = { at: now, days: {}, starts: {} };
  const fold = [];
  let past = pastOf(null, oldest);
  try {
    past = pastOf(await $.store.get(PAST_KEY), oldest);
    for (const key of await $.store.keys()) {
      if (!key.startsWith(STATS_PREFIX)) continue;
      const entry = statsOf(await $.store.get(key), oldest);
      const folded = past.ids.find(([k]) => k === key);
      if (key === statsKey) {
        if (folded) startFolded = true;
        if (own && entry) {
          myStats = { start: entry.start, days: entry.days };
          savedDays = JSON.stringify(entry.days);
        }
        continue;
      }
      if (!entry || (folded && entry.at <= folded[1])) await $.store.delete(key);
      else if (now - entry.at > STATS_FOLD) fold.push([key, entry]);
      else {
        addDays(merged.days, entry.days);
        // A key folded before and used again: its start is already in the past entry.
        if (!folded) addStarts(merged.starts, { [entry.start]: 1 });
      }
    }
    if (fold.length > 0) {
      for (const [key, entry] of fold) {
        addDays(past.days, entry.days);
        if (!past.ids.some(([k]) => k === key)) addStarts(past.starts, { [entry.start]: 1 });
        past.ids = past.ids.filter(([k]) => k !== key);
        past.ids.push([key, entry.at]);
      }
      past.ids = past.ids.slice(-PAST_IDS);
      await $.store.set(PAST_KEY, { v: STATS_VERSION, ids: past.ids, starts: past.starts, days: daysOf(past.days, oldest) });
      const kept = pastOf(await $.store.get(PAST_KEY), oldest);
      for (const [key, entry] of fold) {
        if (kept.ids.some(([k, at]) => k === key && at === entry.at)) await $.store.delete(key);
        else {
          // Another session's write won: this one counts it here and folds it next time.
          addDays(merged.days, entry.days);
          if (!kept.ids.some(([k]) => k === key)) addStarts(merged.starts, { [entry.start]: 1 });
        }
      }
      past = kept;
    }
  } catch {
    // An unreadable store: the card shows this session's own days.
  }
  addDays(merged.days, past.days);
  addStarts(merged.starts, past.starts);
  others = merged;
}

async function saveStats($) {
  if (!statsKey || sessionDirty || !myStats.start) return;
  try {
    const oldest = daysBack(await $.clock.now(), STATS_KEEP_DAYS);
    // Written before but gone now: another session folded this key into the past entry, which
    // holds every day as last written. Only what came since is this key's to write.
    if (savedDays !== null) {
      const stored = await $.store.get(statsKey);
      if (stored === undefined || stored === null) {
        subtractDays(myStats.days, daysOf(JSON.parse(savedDays), ""));
        startFolded = true;
      }
    }
    for (const k of Object.keys(myStats.days)) if (k < oldest) delete myStats.days[k];
    const kept = Object.keys(myStats.days).sort();
    if (kept.length === 0) return;
    if (myStats.start < kept[0]) myStats.start = kept[0];
    // Rebuilt on the way out as on the way in: numbers, day keys and model ids only.
    await $.store.set(statsKey, { v: STATS_VERSION, at: await $.clock.now(), start: dayOnly(myStats.start), days: daysOf(myStats.days, oldest) });
    savedDays = JSON.stringify(myStats.days);
  } catch {
    // Not saved this turn: the next turn's save carries it.
  }
}

// Every session's days and this one's, over a range ("all" is the 26 weeks the heatmap shows):
// the six tiles' figures, the models table, and each day's tokens for the heatmap.
function statsView(range, now) {
  const today = dayKey(now);
  const span = range === "7" ? 7 : range === "30" ? 30 : STATS_WEEKS * 7;
  const from = daysBack(now, span - 1);
  const days = {};
  addDays(days, others.days);
  addDays(days, myStats.days);
  const starts = { ...others.starts };
  if (myStats.start && !startFolded) addStarts(starts, { [myStats.start]: 1 });
  const v = { tokens: 0, usd: 0, saved: 0, messages: 0, sessions: 0, active: 0, peak: -1, favorite: "", models: [], perDay: {} };
  const hours = new Array(24).fill(0);
  const models = {};
  for (const [k, d] of Object.entries(days)) {
    let tokens = 0;
    for (const row of Object.values(d.u)) tokens += row[1] + row[2] + row[3] + row[4];
    v.perDay[k] = tokens;
    if (k < from || k > today) continue;
    if (d.m > 0 || tokens > 0) v.active += 1;
    v.tokens += tokens;
    v.messages += d.m;
    v.saved += d.v;
    for (let i = 0; i < 24; i++) hours[i] += d.h[i];
    for (const [id, row] of Object.entries(d.u)) {
      if (!Object.prototype.hasOwnProperty.call(models, id)) models[id] = [0, 0, 0, 0, 0, 0];
      for (let i = 0; i < 6; i++) models[id][i] += row[i];
      v.usd += row[5];
    }
  }
  for (const [k, n] of Object.entries(starts)) if (k >= from && k <= today) v.sessions += n;
  const top = Math.max(...hours);
  if (top > 0) v.peak = hours.indexOf(top);
  v.models = Object.entries(models).sort((a, b) => b[1][5] - a[1][5] || b[1][0] - a[1][0]);
  const byRequests = [...v.models].sort((a, b) => b[1][0] - a[1][0]);
  if (byRequests.length > 0 && byRequests[0][1][0] > 0) v.favorite = byRequests[0][0];
  return v;
}

// 4.1B, 12.3M, 45.6k, 950.
function bigShort(n) {
  if (n >= 1e9) return `${+(n / 1e9).toFixed(1)}B`;
  return short(n);
}

// "≈ $3.0k" from a thousand dollars, else the usual "≈ $2.32".
function moneyBig(usd) {
  return usd >= 1000 ? D.costShort(`${+(usd / 1000).toFixed(1)}k`) : approx(usd);
}

// The book line: a classic picked by the day, and how many of it the range's tokens make.
function bookLine(tokens, now) {
  if (!(tokens > 0)) return "";
  const i = Math.floor(now / DAY) % BOOK_TOKENS.length;
  const ratio = tokens / BOOK_TOKENS[i];
  if (ratio >= 2) return S.more(S.group(ratio), S.books[i]);
  return S.part(Math.max(1, Math.round(ratio * 100)), S.books[i]);
}

// The heatmap's 26 weeks: one column a week, Sunday on top, the last column this week; each
// day a level from 0 (none) to 4, by its tokens against the busiest day's (-1: not yet come).
// Each cell's day comes from the calendar, so a daylight-saving change never shifts a day.
function heatLevels(perDay, now) {
  const today = new Date(now).getDay();
  const grid = [];
  let top = 0;
  for (let w = 0; w < STATS_WEEKS; w++) {
    const col = [];
    for (let d = 0; d < 7; d++) {
      const back = (STATS_WEEKS - 1 - w) * 7 + (today - d);
      const k = back < 0 ? "" : daysBack(now, back);
      const tokens = back < 0 ? -1 : Object.prototype.hasOwnProperty.call(perDay, k) ? perDay[k] : 0;
      col.push(tokens);
      top = Math.max(top, tokens);
    }
    grid.push(col);
  }
  return grid.map((col) => col.map((t) => (t < 0 ? -1 : t === 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((t / top) * 4))))));
}

// ---------- Limits: shared reading ----------

// Keeps this session's reading and publishes it when it is the most recent known.
async function shareLimits($, list) {
  const at = await $.clock.now();
  limits = { at, list: sortLimits(list) };
  let stored = null;
  try {
    stored = await $.store.get(SHARED_KEY);
  } catch {
    stored = null;
  }
  try {
    if (!stored || !(stored.at > at)) await $.store.set(SHARED_KEY, limits);
  } catch {}
  await recordWeek($, at, list);
}

// Adds a 7-day reading at most every half hour; a new week starts over.
async function recordWeek($, at, list) {
  const w = list.find((l) => l.kind === "seven_day");
  if (!w || !w.resetsAt || !Number.isFinite(w.percentUsed)) return;
  await loadWeek($);
  week = week.filter((s) => s.resetsAt === w.resetsAt && s.at <= at && at - s.at <= WEEK_KEEP);
  const last = week[week.length - 1];
  if (last && at - last.at < WEEK_GAP) return;
  week.push({ at, used: w.percentUsed, resetsAt: w.resetsAt });
  try {
    await $.store.set(WEEK_KEY, week);
  } catch {}
}

async function loadWeek($) {
  try {
    const saved = await $.store.get(WEEK_KEY);
    if (Array.isArray(saved)) week = saved.filter((s) => s && Number.isFinite(s.at) && Number.isFinite(s.used));
  } catch {}
}

// Takes another session's reading when it is newer than ours.
async function adoptShared($) {
  try {
    const stored = await $.store.get(SHARED_KEY);
    if (stored && Array.isArray(stored.list) && Number.isFinite(stored.at) && stored.at > limits.at) limits = { at: stored.at, list: sortLimits(stored.list) };
  } catch {}
  await loadWeek($);
}

// A limit's kind is a plain lower-case word, never a name every object inherits ("constructor"),
// which would reach the lookup tables' prototypes. One limit per kind: a kind read twice keeps
// the higher use, so two pills never share a key and the warning errs on the safe side.
const KIND = /^[a-z][a-z0-9_]{0,31}$/;
function sortLimits(list) {
  const rank = (kind) => (ORDER.includes(kind) ? ORDER.indexOf(kind) : ORDER.length);
  const byKind = new Map();
  for (const l of list) {
    if (!l || typeof l.kind !== "string" || !KIND.test(l.kind) || l.kind in Object.prototype || !Number.isFinite(l.percentUsed)) continue;
    const seen = byKind.get(l.kind);
    if (!seen || l.percentUsed > seen.percentUsed) byKind.set(l.kind, l);
  }
  return [...byKind.values()].sort((a, b) => rank(a.kind) - rank(b.kind));
}

// The limits this session draws: none once its own replies say it has no plan; a window that
// already reset is left out until the next reading.
function shownLimits(now) {
  if (noPlanHere) return [];
  return limits.list.filter((limit) => !(Date.parse(limit.resetsAt ?? "") <= now));
}

// ---------- Limits: reading one window ----------

function gaugeOf(limit, now) {
  const used = Math.max(0, limit.percentUsed);
  const resetMs = limit.resetsAt ? Date.parse(limit.resetsAt) : NaN;
  const span = SPANS[limit.kind];
  const left = Number.isFinite(resetMs) ? Math.max(0, resetMs - now) : null;
  const whole = limit.kind === "seven_day" && left !== null ? counted(resetMs - span, resetMs) : 0;
  const elapsed = span && left !== null ? bound(whole > 0 ? (counted(resetMs - span, now) / whole) * 100 : ((span - left) / span) * 100) : null;
  const pace = elapsed === null ? 0 : used - elapsed;
  const tone = used >= USED_ALERT || pace > PACE_ALERT ? "alert" : pace > 0 ? "fast" : "calm";
  return {
    kind: limit.kind,
    label: T.labels[limit.kind] ?? limit.kind,
    name: T.hud.limitNames[limit.kind] ?? limit.kind,
    used,
    elapsed,
    tone,
    value: T.percent(Math.round(used)),
    left,
    resetMs,
    out: runOutOf(limit, used, now),
    end: weekEndOf(limit, used, now),
    today: todayOf(limit, used, now),
  };
}

// Where the week ends at its pace so far; null in the week's first day and when it would run out.
function weekEndOf(limit, used, now) {
  if (limit.kind !== "seven_day") return null;
  const resetMs = Date.parse(limit.resetsAt ?? "");
  if (!Number.isFinite(resetMs)) return null;
  const start = resetMs - SPANS.seven_day;
  const over = counted(start, now);
  if (over < OUT_MIN_ELAPSED || now >= resetMs) return null;
  const end = Math.round((used * counted(start, resetMs)) / over);
  return end < 100 ? { end, over } : null;
}

// The points of the 7-day limit used since midnight, from the readings kept; null unknown.
function todayOf(limit, used, now) {
  if (limit.kind !== "seven_day") return null;
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  let base = null;
  for (const s of week) if (s.resetsAt === limit.resetsAt && s.at <= midnight && (!base || s.at > base.at)) base = s;
  const from = base ? base.used : Date.parse(limit.resetsAt ?? "") - SPANS.seven_day >= midnight ? 0 : null;
  return from !== null && used >= from ? used - from : null;
}

// When the 7-day limit runs out at the week's pace, if before the reset.
function runOutOf(limit, used, now) {
  if (limit.kind !== "seven_day") return null;
  const resetMs = Date.parse(limit.resetsAt ?? "");
  if (!Number.isFinite(resetMs)) return null;
  const start = resetMs - SPANS.seven_day;
  const over = counted(start, now);
  if (over < OUT_MIN_ELAPSED || used < OUT_MIN_USED || used >= 100) return null;
  const rate = used / over;
  if (!(rate > 0)) return null;
  const at = countedAfter(now, (100 - used) / rate, resetMs);
  if (at === null) return null;
  return { at, left: at - now, gained: used, over, resetMs, recent: recentPace(limit, used, now, resetMs) };
}

// The pace since the reading closest to a day ago (at least six hours old).
function recentPace(limit, used, now, resetMs) {
  let base = null;
  for (const s of week) {
    if (s.resetsAt !== limit.resetsAt || now - s.at < PACE_MIN_SPAN) continue;
    if (!base || Math.abs(now - s.at - PACE_SPAN) < Math.abs(now - base.at - PACE_SPAN)) base = s;
  }
  if (!base || !(used > base.used)) return null;
  const over = counted(base.at, now);
  if (!(over > 0)) return null;
  const at = countedAfter(now, ((100 - used) * over) / (used - base.used), resetMs);
  return { at, gained: used - base.used, over };
}

// The 5-hour window at its pace so far: where it ends, or when it runs out before the reset.
function fiveHourPace(g, now) {
  if (g.kind !== "five_hour" || g.elapsed === null || g.elapsed < 5 || g.used <= 0 || g.used >= 100) return null;
  const projected = (g.used * 100) / g.elapsed;
  if (projected < 100) return { projected };
  const spent = (SPANS.five_hour * g.elapsed) / 100;
  const at = now + ((100 - g.used) * spent) / g.used;
  return at < g.resetMs ? { projected, at } : { projected };
}

// What a day may use of the 7-day limit until its reset.
function dayBudget(g) {
  return (100 - g.used) / Math.max(counted(g.resetMs - g.left, g.resetMs) / DAY, 1);
}

// The weekly limit alone (no 5-hour window), with time left: the day budget is shown for it.
// Whether a limit's pill (and its part of the terminal row) is switched on; a kind without a
// switch of its own (a spend limit) always shows.
function limitShown(g) {
  if (g.kind === "five_hour") return shownPills.fiveHour;
  if (g.kind === "seven_day") return shownPills.sevenDay;
  return true;
}

function soloWeek(gauges) {
  if (limits.list.some((l) => l.kind === "five_hour")) return null;
  const g = gauges.find((x) => x.kind === "seven_day");
  return g && g.left > 0 && g.used < 100 ? g : null;
}

// "Fri evening": the hours after midnight belong to the day before ("Fri night").
function dayPartOf(ms) {
  const d = new Date(ms);
  const hours = d.getHours();
  const part = hours < 6 ? 0 : hours < 12 ? 1 : hours < 18 ? 2 : 3;
  if (hours < 6) return T.night(T.weekdays[(d.getDay() + 6) % 7], T.weekdays[d.getDay()]);
  return T.dayPart(T.weekdays[d.getDay()], T.dayParts[part]);
}

// The day alone, for a narrow pill: the day the full words above name ("Wed" for "Wed night").
function dayOf(ms) {
  const d = new Date(ms);
  return d.getHours() < 6 ? T.nightDay(T.weekdays[(d.getDay() + 6) % 7], T.weekdays[d.getDay()]) : T.weekdays[d.getDay()];
}

function recentLine(r) {
  if (!r) return "";
  const gained = T.percent(Math.round(r.gained));
  return r.at ? T.recentOut(gained, duration(r.over), dayPartOf(r.at), clockTime(r.at)) : T.recentHolds(gained, duration(r.over));
}

function dateOf(ms) {
  const d = new Date(ms);
  return T.date(T.weekdays[d.getDay()], String(d.getDate()).padStart(2, "0"), String(d.getMonth() + 1).padStart(2, "0"));
}

// 3h02, 42 min, 2d23h.
function duration(ms) {
  const minutes = Math.round(ms / MINUTE);
  if (minutes < 60) return `${minutes} ${T.minute}`;
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days}${T.day}${String(hours).padStart(2, "0")}${T.hour}`;
  return `${hours}${T.hour}${String(minutes % 60).padStart(2, "0")}`;
}

// 24-hour time in the machine's time zone; UTC when the runtime has no time zone data.
function clockTime(ms) {
  try {
    return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ms);
  } catch {
    const d = new Date(ms);
    return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
  }
}

function fiveHourOf(list) {
  const w = (Array.isArray(list) ? list : []).find((l) => l && l.kind === "five_hour");
  return w && Number.isFinite(w.percentUsed) ? w.percentUsed : null;
}

function fiveHourReset(list) {
  const ms = Date.parse((Array.isArray(list) ? list : []).find((l) => l && l.kind === "five_hour")?.resetsAt ?? "");
  return Number.isFinite(ms) ? ms : null;
}

function decimal(x) {
  return x >= 10 ? String(Math.round(x)) : String(Math.round(x * 10) / 10);
}

function bound(percent) {
  return Math.min(100, Math.max(0, percent));
}

// ---------- Prompt cache: requests and lifetime ----------

// Names stay literal: the engine lists the variables a module reads.
async function cacheEnvOf($) {
  const get = async (fn) => {
    try {
      return (await fn()) || "";
    } catch {
      return "";
    }
  };
  return {
    off: isOn(await get(() => $.env.get("DISABLE_PROMPT_CACHING"))),
    force5m: isOn(await get(() => $.env.get("FORCE_PROMPT_CACHING_5M"))),
    ttl: await get(() => $.env.get("CLAUDE_CODE_PROMPT_CACHE_TTL")),
    enable1h: isOn(await get(() => $.env.get("ENABLE_PROMPT_CACHING_1H"))),
  };
}

function isOn(value) {
  return /^(1|true|yes|on)$/i.test(String(value).trim());
}

function promptOf(r) {
  return (r.read ?? 0) + (r.write ?? 0) + (r.fresh ?? 0);
}

function hitOf(r) {
  const total = promptOf(r);
  return total > 0 ? Math.round(((r.read ?? 0) / total) * 100) : 0;
}

// Notes a main-loop request: its cache share, the cause of a miss, the lifetime seen, what the
// cache saved, and the session's running totals.
function recordRequest(at, usage, model, effort) {
  const cur = {
    at,
    model: usage.model || model || "",
    read: usage.cache_read_input_tokens ?? 0,
    write: usage.cache_creation_input_tokens ?? 0,
    fresh: usage.input_tokens ?? 0,
    cause: null,
  };
  const prev = cache;
  const afterCompact = compacted;
  compacted = false;
  if (afterCompact) cur.rebuilt = true;
  if (prev && !afterCompact) {
    const gap = at - prev.at;
    const missed = hitOf(cur) < MISS_SHARE && cur.write > MISS_WRITE;
    if (!missed && cur.read > 0 && gap > TTL["5m"]) seenTtl = "1h";
    else if (missed && gap > TTL["5m"] && gap < TTL["1h"] && cur.model === prev.model && promptOf(cur) >= promptOf(prev)) seenTtl = "5m";
    if (missed) cur.cause = cur.model !== prev.model ? "model" : gap >= ttlMs() ? "lapsed" : "prefix";
  }
  const price = priceOf(cur.model, promptOf(cur));
  const cacheSaved = price ? (cur.read * (price.input - price.read)) / 1e6 : 0;
  savedUsd += cacheSaved;
  // A bust: a miss, or the full rewrite after a compaction. Counted with what its write cost.
  if (cur.cause || (afterCompact && cur.write > MISS_WRITE)) {
    busts.n += 1;
    if (price) busts.usd += (cur.write * writePrice(price, ttlMs())) / 1e6;
    busts.cause = cur.cause ? causeText(cur.cause) : T.causes.compaction;
  }
  // Spend by effort, and the output and thinking share of it (list prices; sizes only).
  const output = usage.output_tokens ?? 0;
  const tokens = cur.fresh + cur.read + cur.write + output;
  const usd = price ? requestCost(price, { input: cur.fresh, read: cur.read, write: cur.write, output }, ttlMs()) : 0;
  const bucket = effortBucket(effort);
  const e = (byEffort[bucket] ??= { usd: 0, tokens: 0, names: [] });
  e.usd += usd;
  e.tokens += tokens;
  const name = effort === undefined || effort === null ? "" : effortShort(String(effort));
  if (name && !e.names.includes(name)) e.names.push(name);
  spend.usd += usd;
  spend.tokens += tokens;
  spend.outTokens += output;
  if (price) spend.outUsd += (output * OUTPUT * price.input) / 1e6;
  // The day's counts: this reply, and its tokens under its model.
  countMessage(at);
  countUsage(at, cur.model, { input: cur.fresh, output, read: cur.read, write: cur.write }, usd, cacheSaved);
  cache = cur;
  mainTotals.input += cur.fresh;
  mainTotals.read += cur.read;
  mainTotals.write += cur.write;
  mainTotals.output += usage.output_tokens ?? 0;
  mainTotals.requests += 1;
  if (effort !== undefined && effort !== null) mainEffort = String(effort);
}

// The effort buckets, in order: xhigh and max together, then high, medium, low; anything else.
const EFFORT_BUCKETS = ["xhigh", "high", "medium", "low", "other"];
function effortBucket(effort) {
  const e = String(effort ?? "");
  if (e === "xhigh" || e === "max") return "xhigh";
  return e === "high" || e === "medium" || e === "low" ? e : "other";
}

// "By effort: xhigh ≈ $61 (78%) · med ≈ $11 (14%)": the levels used, priced, largest share first.
function effortLine() {
  const used = EFFORT_BUCKETS.map((k) => [k, byEffort[k]]).filter(([, e]) => e && e.usd >= 0.005);
  if (used.length === 0 || !(spend.usd > 0)) return "";
  const parts = used.map(([, e]) => `${e.names.join("/") || "—"} ${approx(e.usd)} (${pctOf(e.usd, spend.usd)})`);
  return T.tips.byEffort(parts.join(" · "));
}

// "Output & thinking: 64% of cost (3% of tokens)".
function outputLine() {
  if (!(spend.usd >= 0.005) || !(spend.tokens > 0)) return "";
  return T.tips.outputShare(pctOf(spend.outUsd, spend.usd), pctOf(spend.outTokens, spend.tokens));
}

// A share in whole percent; "< 1%" for a sliver, so a part that exists never reads as 0%.
function pctOf(part, total) {
  if (!(total > 0)) return T.percent(0);
  const pct = Math.round((part / total) * 100);
  return T.percent(part > 0 && pct < 1 ? "< 1" : pct);
}

// The turn to warn about: the one running now once it is heavy, else the last one if it was.
// A turn is heavy from 15 main-thread requests, 40k of context gained, or ≈ $5.
function heavyTurn() {
  const isHeavy = (t) => t && (t.steps >= HEAVY.steps || t.tokens >= HEAVY.tokens || t.usd >= HEAVY.usd);
  if (turnNow) {
    const reading = currentReading();
    // While the turn runs, its cost is the sum of its requests at list prices (the engine's own
    // figure comes at the end); the context rule needs a real starting reading.
    const now = { steps: turnNow.steps, tokens: turnNow.tokens0 !== null ? Math.max(0, (reading?.tokens ?? 0) - turnNow.tokens0) : 0, usd: Math.max(0, spend.usd - turnNow.spend0) };
    if (isHeavy(now)) return now;
  }
  return isHeavy(turnLast) ? turnLast : null;
}

function heavyLine() {
  const t = heavyTurn();
  return t ? T.tips.heavy(t.steps, t.tokens > 0 ? short(t.tokens) : "", t.usd >= 0.005 ? approx(t.usd) : "") : "";
}

function bustLine() {
  return busts.n > 0 ? T.tips.busts(busts.n, busts.usd >= 0.005 ? approx(busts.usd) : "", busts.cause) : "";
}

// The cold-compact nudge: the cache has expired and the context is large; read-only advice.
function coldNudge(c) {
  const reading = currentReading();
  if (c.kind !== "expired" || !((reading?.tokens ?? 0) > COLD_NUDGE)) return "";
  return T.tips.coldCompact(c.costs ? approx(c.costs.rewrite) : "");
}

// A model id as the price table names it. "us.anthropic.claude-sonnet-5-5-20260101-v1:0" →
// "claude-sonnet-5-5".
export function modelId(model) {
  let id = String(model ?? "").trim().toLowerCase();
  id = id.replace(/\[[^\]]*\]$/, "").replace(/@[^@/]*$/, "").replace(/-v\d+(?::\d+)?$/, "").replace(/-20\d{6}$/, "");
  return id.slice(Math.max(id.lastIndexOf("."), id.lastIndexOf("/")) + 1);
}

function priceOf(model, tokens = 0) {
  const id = modelId(model);
  if (!Object.prototype.hasOwnProperty.call(PRICES, id)) return null;
  const price = PRICES[id];
  return price.over && tokens > price.over.at ? price.over : price;
}

async function sessionModel($) {
  try {
    const model = await $.session.model();
    return typeof model === "string" ? model : "";
  } catch {
    return "";
  }
}

// The session's model when it is no longer the one the last request ran on, else null.
function movedModel() {
  if (!cache?.main || !mainNow) return null;
  return modelId(mainNow) !== modelId(cache.main) ? mainNow : null;
}

function writePrice(price, ttl) {
  return (ttl === TTL["1h"] ? 2 : 1.25) * price.input;
}

// The lifetime in use: the engine's own figure first, then Claude Code's rules, then traffic.
function ttlMs() {
  if (engineCache?.ttl === "5m" || engineCache?.ttl === "1h") return TTL[engineCache.ttl];
  if (seenTtl) return TTL[seenTtl];
  if (cacheEnv.force5m) return TTL["5m"];
  if (cacheEnv.ttl === "5m" || cacheEnv.ttl === "1h") return TTL[cacheEnv.ttl];
  if (cacheEnv.enable1h) return TTL["1h"];
  const plan = limits.list.filter((l) => l.kind === "five_hour" || l.kind === "seven_day");
  return plan.length > 0 && plan.every((l) => l.percentUsed < 100) ? TTL["1h"] : TTL["5m"];
}

// When the main conversation's cache lapses: the later of the engine's figure and the last
// request's start plus the lifetime (each request moves it). Null when nothing is cached.
function cacheExpiry() {
  if (cacheEnv.off) return null;
  const local = cache && Number.isFinite(cache.at) ? cache.at + ttlMs() : null;
  const engine = Number.isFinite(engineCache?.expiresAt) ? engineCache.expiresAt : null;
  if (local === null) return engine;
  if (engine === null) return local;
  return Math.max(local, engine);
}

// The engine's names for a miss, in the band's words where it has some.
const ENGINE_CAUSES = { model_changed: "model", ttl_expired_5m: "lapsed", ttl_expired_1h: "lapsed" };
function causeText(local) {
  const list = engineCache?.lastMissCauses;
  if (Array.isArray(list) && list.length > 0) {
    const words = [...new Set(list.map((c) => (ENGINE_CAUSES[c] ? T.causes[ENGINE_CAUSES[c]] : String(c).replace(/_/g, " "))))];
    return words.slice(0, 2).join(", ");
  }
  return T.causes[local] ?? "";
}

// The cache's situation: { kind, left, expiry, ttl, tokens, costs, moved, share, surcharge }.
// kind: off | none | compacted | expired | moved | missed | soon | warm.
function cacheInfo(now) {
  if (cacheEnv.off) return { kind: "off" };
  if (compacted) return { kind: "compacted" };
  if (!cache) return { kind: "none" };
  const ttl = ttlMs();
  const expiry = cacheExpiry();
  const left = expiry - now;
  const tokens = currentReading()?.tokens ?? promptOf(cache);
  const moved = movedModel();
  const price = priceOf(moved ?? cache.model, tokens);
  const costs = price ? { read: (tokens * price.read) / 1e6, rewrite: (tokens * writePrice(price, ttl)) / 1e6 } : null;
  const share = hitOf(cache);
  const base = { left, expiry, ttl, tokens, costs, moved, share, price };
  if (left <= 0) return { kind: "expired", ...base };
  if (moved) return { kind: "moved", ...base };
  if (cache.cause) {
    const surcharge = price ? ((cache.write ?? 0) * (writePrice(price, ttl) - price.read)) / 1e6 : null;
    return { kind: "missed", ...base, surcharge };
  }
  return { kind: left < CACHE_SOON ? "soon" : "warm", ...base };
}

// The cache block of the collapsed row: { tone, value, detail, stake, advice }; null when off.
function cacheState(now) {
  const c = cacheInfo(now);
  if (c.kind === "off") return null;
  if (c.kind === "compacted") return { tone: "none", value: T.compacted, detail: "" };
  if (c.kind === "none") return { tone: "none", value: "—", detail: "" };
  const big = c.tokens >= COMPACT_AT;
  const advice = c.tokens >= LARGE_CONTEXT ? T.newThread : big ? "/compact" : "";
  if (c.kind === "expired" || c.kind === "moved") {
    const rewrite = T.toRewrite(short(c.tokens));
    const detail = !big ? "" : c.costs ? `${rewrite} ${approx(c.costs.rewrite)}` : rewrite;
    return { tone: c.kind === "expired" ? "alert" : "fast", value: c.kind === "expired" ? T.expired : T.causes.model, detail, advice };
  }
  if (c.kind === "missed") {
    const extra = c.surcharge !== null && c.surcharge >= 0.01 ? ` · +${T.money(c.surcharge)}` : "";
    return { tone: "fast", value: T.percent(c.share), detail: `${T.missed} · ${causeText(cache.cause)}${extra}` };
  }
  const time = c.left < MINUTE ? T.underMinute : duration(c.left);
  const shown = c.share >= GOOD_HIT || cache.rebuilt ? { value: time, detail: "" } : { value: T.percent(c.share), detail: time };
  if (c.kind === "soon") {
    const stake = T.atStake(c.costs ? T.money(c.costs.rewrite) : short(c.tokens));
    return { tone: "fast", ...shown, urgent: true, stake };
  }
  return { tone: "calm", ...shown, urgent: false };
}

function cacheText(state) {
  return state ? [`${T.cache} ${state.value}`, state.detail, state.stake, state.advice].filter(Boolean).join(" · ") : "";
}

// ---------- Display tick ----------

// One timer at most, for the cache countdown alone: it runs while the band shows, the engine
// has not collapsed it, and the prompt cache is warm. It reads only the clock and asks for a
// redraw when the countdown's words change; it stops at the cache's expiry, on /hud hide, on
// the engine's collapse, at the session's end, and by itself at a reload.
function stopTick() {
  tickGen++;
  if (tick) {
    try {
      tick.cancel();
    } catch {}
  }
  tick = null;
  tickPeriod = 0;
}

function syncTick($, now) {
  try {
    const expiry = cacheExpiry();
    const want = !hiddenNow && !engineCollapsed && !compacted && expiry !== null && expiry > now;
    if (!want) {
      if (tick) {
        stopTick();
        // The desktop pills trade their countdown for a clock time: draw them again.
        try {
          $.ui.invalidate("ui.render");
        } catch {}
      }
      return;
    }
    const left = expiry - now;
    const period = left > MINUTE ? MINUTE : Math.max(1_000, left + 500);
    if (tick && tickPeriod === period) return;
    stopTick();
    const gen = tickGen;
    tickPeriod = period;
    tick = $.clock.every(period, () => void onTick($, gen));
  } catch {
    stopTick();
  }
}

// The limits' time left, as the desktop pills write it while the countdown ticks.
function countdownKey(now) {
  return shownLimits(now)
    .map((l) => {
      const ms = Date.parse(l.resetsAt ?? "");
      return Number.isFinite(ms) ? duration(Math.max(0, ms - now)) : "";
    })
    .join(",");
}

async function onTick($, gen) {
  if (gen !== tickGen || hiddenNow) return;
  let now;
  try {
    now = await $.clock.now();
  } catch {
    return;
  }
  if (gen !== tickGen || hiddenNow) return;
  const key = `${cacheText(cacheState(now))}|${countdownKey(now)}`;
  if (key !== tickKey) {
    tickKey = key;
    try {
      $.ui.invalidate("ui.render");
    } catch {}
  }
  syncTick($, now);
}

// ---------- Compact ----------

function busyNow() {
  return lastIsWorking || mainTurnActive || compactsInFlight > 0;
}

// The only path in this module that can send anything to Claude: it runs the built-in compact
// command, as if typed, and only the Compact button's press calls it. The engine runs the
// command once the session is idle, so it never interrupts a reply.
function compactPress($) {
  if (pressPending || runInFlight || busyNow()) {
    try {
      $.ui.toast(T.hud.compactBusy);
    } catch {}
    return;
  }
  pressPending = true;
  pressAt = lastNow;
  const gen = ++pressGen;
  try {
    $.ui.invalidate("ui.render");
  } catch {}
  try {
    // Compacting takes longer than a press may run, so a timer starts it.
    $.clock.after(0, async () => {
      try {
        // The session ended before the timer fired: the press goes with it.
        if (gen !== pressGen) return;
        pressAt = await $.clock.now();
        runInFlight = true;
        await $.command.run({ command: "compact" });
      } catch {
        try {
          $.ui.toast(T.hud.compactFailed);
        } catch {}
      } finally {
        if (gen === pressGen) {
          runInFlight = false;
          pressPending = false;
          pressAt = 0;
          try {
            $.ui.invalidate("ui.render");
          } catch {}
        }
      }
    });
  } catch {
    pressPending = false;
    pressAt = 0;
    try {
      $.ui.toast(T.hud.compactFailed);
    } catch {}
  }
}

// ---------- Agents ----------

// A label from the agent list, made safe to draw: no control or direction marks, one line, cut.
// Control characters and the invisible marks that can reorder or hide text, built from their
// code points so that none of them stands in this file.
const UNSAFE_BMP = new RegExp(
  `[${[
    [0x00, 0x1f],
    [0x7f, 0x9f],
    [0x200b, 0x200f],
    [0x2028, 0x202e],
    [0x2066, 0x2069],
    [0xfeff, 0xfeff],
  ]
    .map(([a, b]) => `${String.fromCharCode(a)}-${String.fromCharCode(b)}`)
    .join("")}]`,
  "g",
);
// Every control, format (invisible, direction, tag), surrogate, private-use and separator
// character, astral ones included, by Unicode class; the list above where classes are unknown.
const UNSAFE_CHARS = (() => {
  try {
    return new RegExp("[\\p{Cc}\\p{Cf}\\p{Cs}\\p{Co}\\p{Zl}\\p{Zp}]", "gu");
  } catch {
    return UNSAFE_BMP;
  }
})();

function clean(text, n = 48) {
  return fit(
    String(text ?? "")
      .replace(UNSAFE_CHARS, " ")
      .replace(/\s+/g, " ")
      .trim(),
    n,
  );
}

// Reads the subagents running now; true when the list changed.
async function refreshAgents($) {
  let list = [];
  try {
    list = await $.agent.list();
  } catch {
    return false;
  }
  listed = (Array.isArray(list) ? list : []).filter((a) => a && a.id).map((a) => ({ ...a, description: clean(a.description), type: clean(a.type, 32) }));
  const at = await $.clock.now();
  for (const a of listed) {
    const r = (runs[a.id] ??= { from: at, to: null, busy: 0, ran: false, parentId: a.parentId ?? null, ...baseOf(a.id) });
    r.status = a.status;
    if (a.status === "running" || a.status === "waiting" || a.status === "pending") {
      if (r.to !== null || (!r.ran && a.status === "running")) begin(a.id, r, at);
    } else if (r.to === null && !(r.busy > 0 && at - (r.seen ?? at) <= STALLED)) {
      r.to = r.seen !== undefined && r.seen >= r.from ? Math.min(at, r.seen) : at;
      activityDirty = true;
    }
  }
  for (const [id, r] of Object.entries(runs)) {
    if (r.to !== null || r.seen === undefined || listed.some((a) => a.id === id)) continue;
    if (r.busy > 0 ? at - r.seen > STALLED : at - r.seen > IDLE) {
      r.to = r.seen;
      activityDirty = true;
    }
  }
  const running = listed.filter((a) => a.status === "running").map((a) => ({ id: a.id, type: a.type ?? "", description: a.description ?? "" }));
  const key = running.map((a) => a.id).join(",");
  if (key === agentsKey) return false;
  agentsKey = key;
  agents = running;
  return true;
}

// One subagent request: its tokens, and their cost at list prices.
function recordAgentStep(id, at, usage, model, effort) {
  // Numbers and labels only: an agent's task description (text Claude wrote) is never kept here,
  // so it never reaches the store; the running line reads it live from the agent list.
  const a = (team[id] ??= { model: "", effort: null, usd: 0, priced: true, input: 0, read: 0, write: 0, output: 0, at, type: "" });
  const u = { input: usage.input_tokens ?? 0, read: usage.cache_read_input_tokens ?? 0, write: usage.cache_creation_input_tokens ?? 0, output: usage.output_tokens ?? 0 };
  a.model = usage.model || model || a.model;
  if (effort !== undefined && effort !== null) a.effort = effort;
  for (const k of ["input", "read", "write", "output"]) a[k] += u[k];
  const price = priceOf(a.model, u.input + u.read + u.write);
  const usd = price ? requestCost(price, u, TTL["5m"]) : 0;
  if (price) a.usd += usd;
  else a.priced = false;
  countUsage(at, a.model, u, usd, price ? (u.read * (price.input - price.read)) / 1e6 : 0);
}

function requestCost(price, u, ttl) {
  return (u.input * price.input + u.read * price.read + u.write * writePrice(price, ttl) + u.output * OUTPUT * price.input) / 1e6;
}

function effortName(effort) {
  return Object.prototype.hasOwnProperty.call(T.team.efforts, effort) ? T.team.efforts[effort] : clean(effort, 16);
}

function nameTeam() {
  for (const a of listed) {
    const t = team[a.id];
    if (!t) continue;
    if (a.type) t.type = a.type;
  }
}

// "claude-haiku-5-5" → "Haiku 5.5"; an id it cannot read stays as it is.
function modelName(model) {
  const m = modelId(model).match(/^claude-([a-z]+)-(\d+(?:-\d+)*)$/);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2].replace(/-/g, ".")}` : clean(model, 40);
}

function shareOf(usd, total) {
  if (!(total > 0)) return "";
  const pct = (usd / total) * 100;
  return T.percent(pct < 1 ? "< 1" : pct > 99 ? "> 99" : Math.round(pct));
}

function teamSize() {
  const ids = new Set(Object.keys(team));
  for (const a of agents) ids.add(a.id);
  return ids.size;
}

// The agents section: the main thread's share, each model's agents with their efforts and
// tokens, the agents running, the last batch, and what delegating saved. Lines that start
// with two spaces are details.
function teamLines(now) {
  const list = Object.values(team);
  const lines = [];
  const agentsUsd = list.reduce((sum, a) => sum + a.usd, 0);
  const mainModel = cache?.model ?? "";
  if (cost !== null) {
    const mainUsd = Math.max(0, cost - agentsUsd);
    lines.push(T.team.line(T.team.main(modelName(mainModel) || "Claude"), approx(mainUsd), shareOf(mainUsd, cost)));
  }
  const groups = new Map();
  for (const a of list) {
    const g = groups.get(a.model) ?? { n: 0, usd: 0, priced: true, tokens: 0, efforts: new Map() };
    g.n++;
    g.usd += a.usd;
    g.priced &&= a.priced;
    g.tokens += a.input + a.read + a.write + a.output;
    if (a.effort !== null && a.effort !== undefined) {
      const word = effortName(a.effort);
      g.efforts.set(word, (g.efforts.get(word) ?? 0) + 1);
    }
    groups.set(a.model, g);
  }
  for (const [model, g] of [...groups].sort((x, y) => y[1].usd - x[1].usd)) {
    const label = T.team.group(modelName(model), g.n);
    lines.push(g.priced ? T.team.line(label, approx(g.usd), cost !== null ? shareOf(g.usd, cost) : "") : label);
    lines.push(T.team.detail([...g.efforts].map(([word, n]) => `${word} ×${n}`).join(" · "), short(g.tokens)));
  }
  const receipt = batchReceipt(now);
  if (teamSize() === 0 && receipt.length === 0) lines.push(T.team.none);
  for (const r of agents) {
    const a = team[r.id];
    lines.push(T.team.running(modelName(a?.model) || r.type, r.description, a && now - a.at >= MINUTE ? duration(now - a.at) : T.underMinute));
    const act = activity[r.id];
    if (act?.text) lines.push(T.team.doing(act.text, act.calls));
  }
  lines.push(...receipt);
  const saved = delegationSaved();
  if (saved >= 0.01) lines.push(T.team.saved(approx(saved), modelName(mainModel)));
  return lines;
}

// What delegating saved: each priced subagent's cost had it run on the main thread's model,
// less what it cost. Zero when the main model has no list price.
function delegationSaved() {
  const mainModel = cache?.model ?? "";
  const main = priceOf(mainModel, 0);
  if (!main) return 0;
  let saved = 0;
  for (const a of Object.values(team)) {
    if (!a.priced || a.model === mainModel) continue;
    const ref = requestCost(main, a, TTL["5m"]);
    if (ref > a.usd) saved += ref - a.usd;
  }
  return saved;
}

// An agent's activity (+1 a request or tool call starts, -1 it ends). After agentpane (MIT).
function touch(id, at, step) {
  const r = runs[id];
  if (!r) return;
  if (step > 0 && (r.to !== null || !r.ran)) begin(id, r, at);
  r.seen = at;
  r.busy = Math.max(0, (r.busy ?? 0) + step);
}

function begin(id, r, at) {
  if (r.ran && r.to !== null) {
    past.push({ id, from: r.from, to: r.to, ran: true, parentId: r.parentId, calls: callsOf(id) - (r.callsAt ?? 0), usd: usdOf(id) - (r.usdAt ?? 0), priced: team[id]?.priced !== false });
    if (past.length > 500) past.shift();
  }
  Object.assign(r, { from: at, to: null, seen: at, ran: true, ...baseOf(id) });
}

function baseOf(id) {
  return { callsAt: callsOf(id), usdAt: usdOf(id) };
}
const callsOf = (id) => activity[id]?.calls ?? 0;
const usdOf = (id) => team[id]?.usd ?? 0;

// The batches of agents seen running, oldest first. After agentpane's latestBatch (MIT).
export function batchesOf(all, gap = BATCH_GAP) {
  const ran = all.filter((r) => r.ran).sort((x, y) => x.from - y.from);
  const out = [];
  let reach = -Infinity;
  for (const r of ran) {
    if (r.from > reach + gap || out.length === 0) out.push([]);
    out[out.length - 1].push(r);
    reach = Math.max(reach, r.to === null ? Infinity : r.to);
  }
  return out;
}

// The last batch of two or more that has ended. After agentpane's batchReceipt (MIT); the
// cost is this mod's.
function batchReceipt(now) {
  const current = Object.entries(runs).map(([id, r]) => ({ id, ...r, calls: callsOf(id) - (r.callsAt ?? 0), usd: usdOf(id) - (r.usdAt ?? 0), priced: team[id]?.priced !== false }));
  const all = [...past, ...current].filter((r) => r.to !== null || r.busy > 0 || r.status === "waiting" || now - (r.seen ?? r.from) <= STALLED);
  const batch = batchesOf(all).filter((b) => new Set(b.map((r) => r.id)).size >= 2 && b.every((r) => r.to !== null)).pop();
  if (!batch) return [];
  const wall = Math.max(...batch.map((r) => r.to)) - Math.min(...batch.map((r) => r.from));
  if (wall < 1000) return [];
  const ids = new Set(batch.map((r) => r.id));
  const work = batch.filter((r) => !ids.has(r.parentId)).reduce((n, r) => n + r.to - r.from, 0);
  const calls = batch.reduce((n, r) => n + r.calls, 0);
  const usd = batch.reduce((n, r) => n + r.usd, 0);
  const priced = batch.every((r) => r.priced);
  const together = wall > 0 ? work / wall : 1;
  const how = T.team.batchHow(together >= 1.2 ? together : 0, calls);
  return [T.team.batch(ids.size, span(wall), priced && usd > 0 ? approx(usd) : ""), ...(how ? [`  ${how}`] : [])];
}

function span(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} ${T.second}`;
  if (s < 3600) return `${Math.floor(s / 60)} ${T.minute}${s % 60 ? ` ${String(s % 60).padStart(2, "0")}` : ""}`;
  return duration(ms);
}

// A tool's name as the card writes it: "Bash", "github:list_issues". Never its arguments.
// After agentpane's toolParts (MIT).
export function toolText(tool) {
  let name = clean(tool, 80);
  if (name.startsWith("mcp__")) {
    const [server = "", ...parts] = name.slice(5).split("__");
    const action = parts.join(":");
    const room = 24 - [...action].length - 1;
    name = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(server) || !server ? action : room >= 4 ? `${fit(server, room)}:${action}` : action;
  }
  return fit(name, 24);
}

function fit(text, n) {
  const c = [...String(text)];
  return c.length > n ? `${c.slice(0, n - 1).join("")}…` : String(text);
}

function agentsText(n) {
  if (agents.length > 0) return T.agentsRunning(agents.length, n);
  return T.agents(n);
}

function lastPromptText() {
  const parts = [];
  if (lastPrompt !== null && lastPrompt >= 0.005) parts.push(T.lastPrompt(lastPrompt));
  if (lastPrompt5h !== null && lastPrompt5h >= 0.1) parts.push(T.lastPrompt5h(lastPrompt5h));
  return parts.join(" · ");
}

// ---------- Weather: readings (Token Weather) ----------

function pushReading(context) {
  if (!context || !(context.window > 0)) return;
  lastWindow = context.window;
  const tokens = Number.isFinite(context.tokens) ? context.tokens : 0;
  const percent = Math.round(Number.isFinite(context.percent) ? context.percent : (tokens / context.window) * 100);
  readings = readings.filter((r) => r.tokens > 0);
  const last = readings[readings.length - 1];
  if (last && last.tokens === tokens && tokens > 0) return;
  readings.push({ tokens, window: context.window, percent });
  if (readings.length > HISTORY) readings = readings.slice(-HISTORY);
}

// What the band shows as the context now: the live reading of the turn under way, when one has
// come in, else the last official one.
function currentReading() {
  const last = readings[readings.length - 1] ?? null;
  const window = live?.window > 0 ? live.window : last?.window > 0 ? last.window : lastWindow;
  if (live && live.tokens > 0 && window > 0) return { tokens: live.tokens, window, percent: Math.round((live.tokens / window) * 100), isLive: true };
  return last;
}

function forecastFor(percent) {
  return FORECAST.find((band) => percent < band.upTo) ?? FORECAST[FORECAST.length - 1];
}

function turnDeltas() {
  const deltas = [];
  for (let i = 1; i < readings.length; i++) deltas.push(Math.max(0, readings[i].tokens - readings[i - 1].tokens));
  return deltas.slice(-TURN_BARS);
}

function sparkGlyphs() {
  const deltas = turnDeltas();
  const top = Math.max(...deltas, 1);
  return deltas.map((d) => BARS[Math.round((d / top) * (BARS.length - 1))]);
}

// ↑/↓ for the trend: ▲/▼ is the band's toggle.
function trendWord() {
  if (readings.length < 2) return "";
  const delta = readings[readings.length - 1].tokens - readings[readings.length - 2].tokens;
  if (delta > 0) return `↑${short(delta)}`;
  if (delta < 0) return `↓${short(-delta)}`;
  return "=";
}

// 1M, 1.2M, 107k, 98.3k, 950.
function short(n) {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 100_000) return `${Math.round(n / 1_000)}k`;
  if (n >= 1_000) return `${+(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

// ---------- Drawing: runs of styled text ----------

// One styled run: { text, color?, dim?, bold?, mono? }.
function run(text, style = {}) {
  return { text: String(text), ...style };
}

function plainOf(runs) {
  return runs.map((r) => r.text).join("");
}

function drawRuns(Text, list) {
  return list.map((r) => {
    const props = { children: r.text };
    if (r.color) props.color = r.color;
    if (r.dim) props.dimColor = true;
    if (r.bold) props.bold = true;
    if (r.mono) props.mono = true;
    return Text(props);
  });
}

// The 6-cell glyph gauge of the row: solid up to the share used; the gap with elapsed time in
// dashes, in the tone's colour when using faster than time, dim otherwise.
function gaugeRuns(g) {
  const used = Math.round((g.used / 100) * TEXT_CELLS);
  const time = g.elapsed === null ? used : Math.round((g.elapsed / 100) * TEXT_CELLS);
  const color = TONES[g.tone];
  const cells = Array.from({ length: TEXT_CELLS }, (_, i) =>
    i < Math.min(used, time) ? { ch: "━", color } : i < used ? { ch: "╍", color } : i < time ? { ch: "╍", dim: true } : { ch: "─", dim: true },
  );
  const out = [];
  for (const c of cells) {
    const prev = out[out.length - 1];
    if (prev && prev.color === c.color && prev.dim === c.dim) prev.text += c.ch;
    else out.push({ text: c.ch, color: c.color, dim: c.dim, mono: true });
  }
  return out;
}

// ---------- The collapsed row ----------

// The row's blocks for a level of detail: 0 full, 1 labels and values, 2 without the cost,
// 3 without the agents.
function rowBlocks(now, level) {
  const blocks = [];
  const reading = currentReading();
  if (reading && shownPills.context) {
    const cur = reading;
    const f = forecastFor(cur.percent);
    const b = [run(f.icon, { color: f.color, bold: true }), run(" "), run(short(cur.tokens), { bold: true })];
    if (level === 0 && readings.length >= 2) {
      const glyphs = sparkGlyphs();
      const lastGlyph = glyphs.pop();
      b.push(run(" "));
      if (glyphs.length > 0) b.push(run(glyphs.join(""), { dim: true, mono: true }));
      b.push(run(lastGlyph, { color: f.color, mono: true }));
      const trend = trendWord();
      if (trend) b.push(run(` ${trend}`, { dim: true }));
    }
    blocks.push(b);
  }
  if (shownPills.cost && cost !== null && cost >= 0.005 && level < 2) {
    const b = [run(T.cost(cost), { bold: true })];
    const share = lastPromptText();
    if (share && level === 0) b.push(run(` (${share})`, { dim: true }));
    blocks.push(b);
  }
  const all = shownLimits(now).map((l) => gaugeOf(l, now));
  const solo = soloWeek(all);
  for (const g of all.filter(limitShown)) {
    const b = [run(`${g.label} `)];
    if (level === 0) b.push(...gaugeRuns(g), run(" "));
    b.push(run(g.value, g.tone === "alert" ? { bold: true, color: TONES.alert } : { bold: true }));
    if (level === 0) {
      if (g.kind === "five_hour" && Number.isFinite(g.resetMs)) b.push(run(` ↻${clockTime(g.resetMs)}`, { dim: true }));
      else if (g.kind === "seven_day" && Number.isFinite(g.resetMs)) b.push(run(` ↻${T.weekdays[new Date(g.resetMs).getDay()]}`, { dim: true }));
      if (g.out) b.push(run(` ${T.runOut(dayPartOf(g.out.at))}`, { bold: true, color: g.out.left <= OUT_ALERT ? TONES.alert : TONES.fast }));
      if (g === solo) b.push(run(` ${T.perDayShort(T.share(dayBudget(g)))}`, { dim: true }));
    }
    blocks.push(b);
  }
  const state = shownPills.cache ? cacheState(now) : null;
  if (state) {
    const b = [run(`${T.cache} `)];
    const color = state.tone === "alert" ? TONES.alert : state.tone === "fast" ? TONES.fast : undefined;
    b.push(run(state.value, state.tone === "none" ? { dim: true } : { bold: true, ...(color ? { color } : {}) }));
    if (level === 0) {
      const rest = [state.detail, state.stake, state.advice].filter(Boolean).join(" · ");
      if (rest) b.push(run(` · ${rest}`, { dim: true }));
    }
    blocks.push(b);
  }
  const crew = teamSize();
  if (shownPills.models && crew > 0 && level < 3) blocks.push([run(agentsText(crew), { bold: true })]);
  // Every part switched off: the HUD's name, so the ▲ never stands alone.
  if (blocks.length === 0) blocks.push([run(T.hud.title, { dim: true })]);
  const out = [];
  blocks.forEach((b, i) => {
    if (i > 0) out.push(run(SEP, { dim: true }));
    out.push(...b);
  });
  return out;
}

// The most detailed row that fits; the narrowest one is cut at its end by the surface.
function rowRuns(now, room) {
  let runs = [];
  for (let level = 0; level <= 3; level++) {
    runs = rowBlocks(now, level);
    if ([...plainOf(runs)].length <= room) return runs;
  }
  return runs;
}

function toggleButton(Button, $, expanded) {
  return Button({
    key: "toggle",
    label: expanded ? "▼" : "▲",
    plain: true,
    dimColor: true,
    onPress: async () => {
      // From the state, not this drawing's value.
      const open = !((await read($, isExpanded)) === true);
      if (open) {
        await adoptShared($);
        await loadStats($, false);
      }
      await update($, isExpanded, () => open);
    },
  });
}

function drawRow({ Box, Text, Button }, $, columns, now) {
  const runs = rowRuns(now, Math.max(10, columns - TOGGLE_CELLS - 2));
  return Box({
    flexDirection: "row",
    paddingX: 1,
    children: [
      Box({ key: "line", flexGrow: 1, flexShrink: 1, children: [Text({ wrap: "truncate-end", children: drawRuns(Text, runs) })] }),
      Box({ key: "tog", flexShrink: 0, marginLeft: 1, children: [toggleButton(Button, $, false)] }),
    ],
  });
}

// The card's switches for the band's pills: "Visible bars: ✓ Context · ✓ 5h · ✓ 7d · ✓ Cache · ✓ Cost ·
// ✓ Saved · ✓ Models │ Desktop lean · All". The terminal row has no Saved part: its card offers six.
// A press flips its pill at once, on every surface, and keeps the choice for the next sessions.
function pillToggles(el, $, names) {
  const { Box, Text, Button } = el;
  const children = [Text({ key: "pillsl", dimColor: true, children: T.hud.visible })];
  names.forEach((name, i) => {
    if (i > 0) children.push(Text({ key: `pills${i}`, dimColor: true, children: "·" }));
    children.push(
      Button({
        key: `pill-${name}`,
        label: `${shownPills[name] ? "✓" : "○"} ${T.hud.pillNames[name]}`,
        plain: true,
        dimColor: !shownPills[name],
        onPress: async () => {
          if ((await togglePill($, name)) === null) {
            try {
              $.ui.toast(T.hud.lastPill);
            } catch {}
          }
        },
      }),
    );
  });
  // Two presets: the lean desktop bar (one row, nothing the app already shows) and every pill.
  children.push(Text({ key: "pillsp", dimColor: true, children: "│" }));
  for (const preset of ["lean", "all"]) {
    children.push(Button({ key: `preset-${preset}`, label: T.hud.presets[preset], plain: true, dimColor: true, onPress: () => presetPills($, preset) }));
  }
  return Box({ key: "pills", flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 1, children });
}

// ---------- The expanded card: usage stats ----------
//
// The same card on every surface: a header with the Overview and Models tabs, the All, 30d and
// 7d ranges, Compact and the ▼; six tiles and the 26-week heatmap, or the models table; the
// book line; the Visible bars switches. Every figure comes from the stats this mod keeps.

// The header: tabs on the left; ranges, Compact (with the cold-cache hint) and the ▼ on the right.
function cardHeader(el, $, props, now, tab, range) {
  const { Box, Text, Button } = el;
  const tabs = ["overview", "models"].map((t) => Button({ key: `tab-${t}`, label: S.tabs[t], plain: true, dimColor: tab !== t, onPress: () => update($, cardTab, () => t) }));
  const right = ["all", "30", "7"].map((r) => Button({ key: `range-${r}`, label: S.ranges[r], plain: true, dimColor: range !== r, onPress: () => update($, cardRange, () => r) }));
  const control = currentReading() ? compactControl(el, $, props) : null;
  if (control) {
    right.push(Text({ key: "sepc", dimColor: true, children: "│" }));
    if (coldNudge(cacheInfo(now))) right.push(Text({ key: "cold", dimColor: true, wrap: "truncate-end", children: S.cold }));
    right.push(control);
  }
  right.push(Text({ key: "sept", dimColor: true, children: "│" }), toggleButton(Button, $, true));
  return Box({
    key: "head",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: 2,
    children: [
      Box({ key: "tabs", flexDirection: "row", alignItems: "center", columnGap: 1, flexShrink: 0, children: tabs }),
      Box({ key: "ranges", flexDirection: "row", alignItems: "center", columnGap: 1, flexShrink: 1, children: right }),
    ],
  });
}

function compactControl(el, $, props) {
  const { Text, Button } = el;
  if (props.view?.agentId) return null;
  if (pressPending || runInFlight) return Text({ key: "compact", dimColor: true, children: T.hud.compacting });
  if (busyNow()) return Text({ key: "compact", dimColor: true, children: T.hud.compactWaits });
  return Button({ key: "compact", label: T.hud.compact, onPress: () => compactPress($) });
}

// The six tiles: [key, label, value].
function statTiles(v) {
  const none = "—";
  return [
    ["tokens", S.tiles.tokens, v.tokens > 0 ? `${bigShort(v.tokens)} ${moneyBig(v.usd)}` : "0"],
    ["messages", S.tiles.messages, S.group(v.messages)],
    ["sessions", S.tiles.sessions, S.group(v.sessions)],
    ["active", S.tiles.active, S.group(v.active)],
    ["peak", S.tiles.peak, v.peak >= 0 ? S.hour(v.peak) : none],
    ["favorite", S.tiles.favorite, v.favorite ? modelName(v.favorite) : none],
  ];
}

// The models table: the five that cost most, the rest as one line. [name, input, output, read,
// write, ≈ cost].
function modelTable(v) {
  const rows = v.models.slice(0, 5).map(([id, r]) => [id === "other" ? S.others : modelName(id), r]);
  if (v.models.length > 5) {
    const rest = [0, 0, 0, 0, 0, 0];
    for (const [, r] of v.models.slice(5)) for (let i = 0; i < 6; i++) rest[i] += r[i];
    rows.push([S.others, rest]);
  }
  return rows.map(([name, r]) => [name, bigShort(r[1]), bigShort(r[2]), bigShort(r[3]), bigShort(r[4]), moneyBig(r[5])]);
}

const TABLE_CELLS = [16, 9, 9, 11, 12, 10];

function tableRow(el, key, cells, head) {
  const { Box, Text } = el;
  return Box({
    key,
    flexDirection: "row",
    children: cells.map((c, i) =>
      Box({ key: `${key}c${i}`, width: TABLE_CELLS[i], flexShrink: i === 0 ? 1 : 0, justifyContent: i === 0 ? "flex-start" : "flex-end", children: [Text({ wrap: "truncate-end", tabular: true, dimColor: head, children: c })] }),
    ),
  });
}

function modelsBody(el, v) {
  const { Box, Text } = el;
  const rows = modelTable(v);
  if (rows.length === 0) return Box({ key: "models", flexDirection: "column", children: [Text({ dimColor: true, wrap: "wrap", children: S.none })] });
  const t = S.table;
  const lines = [tableRow(el, "th", [t.model, t.input, t.output, t.read, t.write, t.cost], true), ...rows.map((r, i) => tableRow(el, `tr${i}`, r, false))];
  lines.push(Text({ key: "spent", dimColor: true, wrap: "truncate-end", children: S.spent(moneyBig(v.usd), moneyBig(v.saved)) }));
  return Box({ key: "models", flexDirection: "column", overflowX: "scroll", children: lines });
}

// The terminal's heatmap: seven rows of shaded blocks, a column a week (two cells when wide).
const HEAT_GLYPHS = ["·", "░", "▒", "▓", "█"];
function heatRows(el, levels, wide) {
  const { Text } = el;
  const rows = [];
  for (let d = 0; d < 7; d++) {
    const runs = [];
    for (const col of levels) {
      const l = col[d];
      const glyph = l < 0 ? " " : HEAT_GLYPHS[l];
      const text = wide ? glyph.repeat(2) : glyph;
      const style = l <= 0 ? { dim: true, mono: true } : { color: "suggestion", mono: true };
      const prev = runs[runs.length - 1];
      if (prev && prev.color === style.color && prev.dim === style.dim) prev.text += text;
      else runs.push(run(text, style));
    }
    rows.push(Text({ key: `heat${d}`, wrap: "truncate-end", children: drawRuns(Text, runs) }));
  }
  return rows;
}

function drawCard(el, $, props, columns, now, tab, range) {
  const { Box, Text } = el;
  const v = statsView(range, now);
  const rows = [cardHeader(el, $, props, now, tab, range)];
  if (tab === "models") rows.push(modelsBody(el, v));
  else {
    const tiles = statTiles(v).map(([key, label, value]) =>
      Box({ key: `tile-${key}`, flexDirection: "column", width: "33%", flexShrink: 1, children: [Text({ dimColor: true, wrap: "truncate-end", children: label }), Text({ bold: true, wrap: "truncate-end", children: value })] }),
    );
    rows.push(Box({ key: "tiles1", flexDirection: "row", children: tiles.slice(0, 3) }), Box({ key: "tiles2", flexDirection: "row", children: tiles.slice(3) }));
    rows.push(Box({ key: "heat", flexDirection: "column", children: heatRows(el, heatLevels(v.perDay, now), columns >= 60) }));
    const book = bookLine(v.tokens, now);
    if (book) rows.push(Text({ key: "book", dimColor: true, wrap: "truncate-end", children: book }));
  }
  rows.push(pillToggles(el, $, ["context", "fiveHour", "sevenDay", "cache", "cost", "models"]));
  return Box({ flexDirection: "column", borderStyle: "round", borderColor: "subtle", paddingX: 1, children: rows });
}

// ---------- The desktop app: pills and capsule bars ----------
//
// Adapted from token-weather-usage's desktop pills (augiefra): the same pills, icons, gauges,
// micro-bars and hover cards. The desktop app draws an SVG as an image, and an image cannot read
// the theme, so the pictures carry fixed mid tones that read on light and dark backgrounds
// alike; the pills carry translucent tints that take the colour of what lies under them. Every
// word stays in the theme's own colours, so the theme keeps it readable in light and dark mode.

// The SVG namespace: the name an SVG image must carry to be drawn, not an address anything reads.
const SVG_NS = "http://www.w3.org/2000/svg";
// Bar colours of the pictures, one per tone. Every fixed colour here keeps the original's hue at
// a mid lightness: at least 3 to 1 against both a dark and a light page, under its pill's tint.
const DESK_TONES = { calm: "#37905d", fast: "#ac761f", alert: "#d95454" };
// Tracks: the pills' gauges, and the card's bars (softer, wider).
const PILL_TRACK = "rgba(127,127,127,0.2)";
// The gap between use and elapsed time: grey stripes on the track.
const HATCH = { back: "rgba(127,127,127,0.16)", line: "rgba(127,127,127,0.6)" };
// The pills' gauges in CSS pixels, one width per tier (full, usual, tighter, bare); twice as long
// when the weekly limit is alone.
const GAUGE = { widths: [56, 44, 36, 28], height: 8 };
// A light tint and a slightly stronger outline per pill.
const TINTS = {
  weather: ["rgba(47,104,192,0.10)", "rgba(47,104,192,0.28)"],
  five_hour: ["rgba(63,166,107,0.13)", "rgba(63,166,107,0.32)"],
  seven_day: ["rgba(140,100,210,0.13)", "rgba(140,100,210,0.32)"],
  spend_limit: ["rgba(184,140,40,0.13)", "rgba(184,140,40,0.34)"],
  calm: ["rgba(27,161,196,0.11)", "rgba(27,161,196,0.30)"],
  fast: ["rgba(217,150,43,0.14)", "rgba(217,150,43,0.36)"],
  alert: ["rgba(214,69,69,0.12)", "rgba(214,69,69,0.36)"],
  cost: ["rgba(184,140,40,0.13)", "rgba(184,140,40,0.34)"],
  agents: ["rgba(196,80,127,0.11)", "rgba(196,80,127,0.32)"],
  saved: ["rgba(16,163,127,0.11)", "rgba(16,163,127,0.32)"],
  none: ["rgba(127,127,127,0.08)", "rgba(127,127,127,0.30)"],
};
// Small outlined icons, each in its pill's colour; the alt text is required.
const ICON_SIZE = 16;
const SMALL_ICON = 14;
const ICONS = {
  // A sun on the horizon: what a day may use.
  day: (c) =>
    `<path d="M3 18.5h18M6.5 18.5a5.5 5.5 0 0 1 11 0M12 6.5V9M4.8 11.3l1.8 1.8M19.2 11.3l-1.8 1.8" fill="none" stroke="${c}" stroke-width="2.1" stroke-linecap="round"/>`,
  gauge: (c) =>
    `<g transform="translate(0 0.5)"><path d="M3.6 18.5a9.5 9.5 0 1 1 16.8 0" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/><path d="M12 14.5l4.3-4.6" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="14.5" r="1.7" fill="${c}"/></g>`,
  calendar: (c) =>
    `<rect x="3" y="4.5" width="18" height="17" rx="3" fill="none" stroke="${c}" stroke-width="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/><text x="12" y="19.2" font-size="8.5" font-weight="700" font-family="-apple-system,Helvetica,Arial,sans-serif" text-anchor="middle" fill="${c}">7</text>`,
  // A clock turning back: the time left before the window starts over.
  clock: (c) =>
    `<path d="M4.2 13A8 8 0 1 0 6.6 6.2" fill="none" stroke="${c}" stroke-width="2.1" stroke-linecap="round"/><path d="M3.4 3.6v4.2h4.2" fill="none" stroke="${c}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 8v4.6l3 1.8" fill="none" stroke="${c}" stroke-width="2.1" stroke-linecap="round"/>`,
  bolt: (c) => `<path d="M13.2 2 4 13.6h7.2L10.4 22l9.2-11.6h-7.2z" fill="${c}" fill-opacity="0.18" stroke="${c}" stroke-width="2" stroke-linejoin="round"/>`,
  coin: (c) =>
    `<circle cx="12" cy="12" r="9.5" fill="${c}" fill-opacity="0.16" stroke="${c}" stroke-width="2"/><path d="M15 8.8c-.5-1-1.6-1.6-3-1.6-1.7 0-3 .9-3 2.2s1.3 1.8 3 2.1 3 .9 3 2.2-1.3 2.3-3 2.3c-1.4 0-2.5-.6-3.1-1.6M12 5.6v1.6M12 16.8v1.6" fill="none" stroke="${c}" stroke-width="1.9" stroke-linecap="round"/>`,
  // A small robot: subagents at work.
  agents: (c) =>
    `<rect x="4" y="7.5" width="16" height="12.5" rx="3.5" fill="${c}" fill-opacity="0.14" stroke="${c}" stroke-width="2"/><path d="M12 7.5V4M2 12.5v3M22 12.5v3" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="3.2" r="1.3" fill="${c}"/><circle cx="9" cy="13" r="1.5" fill="${c}"/><circle cx="15" cy="13" r="1.5" fill="${c}"/><path d="M9.5 16.8h5" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>`,
  // A shield with a tick: money kept.
  shield: (c) =>
    `<path d="M12 2.8 19.5 5.6v5.6c0 4.8-3.2 8.4-7.5 10-4.3-1.6-7.5-5.2-7.5-10V5.6z" fill="${c}" fill-opacity="0.16" stroke="${c}" stroke-width="2" stroke-linejoin="round"/><path d="M8.6 12.2l2.4 2.4 4.4-4.7" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
  // A hub: the model at the centre, linked to the three subagents it sends out.
  hub: (c) =>
    `<circle cx="12" cy="13.5" r="3.4" fill="${c}" fill-opacity="0.2" stroke="${c}" stroke-width="2"/><path d="M12 10.1V6.6M9.35 15.63l-3.26 2.63M14.65 15.63l3.26 2.63" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="4.3" r="2.3" fill="${c}"/><circle cx="4.3" cy="19.7" r="2.3" fill="${c}"/><circle cx="19.7" cy="19.7" r="2.3" fill="${c}"/>`,
};
// Icon colours: deeper than the pill's tint, readable on light and dark backgrounds.
const ICON_COLORS = { five_hour: "#37925d", seven_day: "#926ad3", spend_limit: "#a57b26", calm: "#188cab", fast: "#b07920", alert: "#d84e4e", none: "#808080", cost: "#a57b26", agents: "#c75885", saved: "#0e9171" };
const LIMIT_ICONS = { five_hour: "gauge", seven_day: "calendar", spend_limit: "coin" };
// Weather icons, filled, 15 px; "Compact soon" redraws the zigzag with a thick stroke.
const WEATHER_SIZE = 15;
const WEATHER_ICONS = {
  clear: (c) =>
    `<circle cx="12" cy="12" r="4.5" fill="${c}"/><path fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>`,
  cloudy: (c) => `<path fill="${c}" stroke="${c}" stroke-width="1.5" stroke-linejoin="round" d="M7 18.5a3.75 3.75 0 0 1-.4-7.48A5.6 5.6 0 0 1 17.2 9.6a4.45 4.45 0 0 1 .3 8.9z"/>`,
  showers: (c) =>
    `<path fill="${c}" stroke="${c}" stroke-width="1.5" stroke-linejoin="round" d="M7 14.5a3.25 3.25 0 0 1-.35-6.48A5 5 0 0 1 16.2 6.8a3.85 3.85 0 0 1 .3 7.7z"/><path fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" d="M8.5 17.5l-1 2.5M12.5 17.5l-1 2.5M16.5 17.5l-1 2.5"/>`,
  storm: (c) => `<path fill="${c}" stroke="${c}" stroke-width="1.5" stroke-linejoin="round" d="M13.5 2 5 13.5h6.5L10.5 22 19 10.5h-6.5z"/>`,
  compact: (c) => `<path fill="none" stroke="${c}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" d="M14 2 7 12h8l-5 9M14.5 18.8 10 21l-.5-5"/>`,
};
const WEATHER_COLORS = { clear: "#a2760a", cloudy: "#6a8097", showers: "#467dd2", storm: "#b458c3", compact: "#d84e4e" };
// The recent prompts' micro-bars: the latest in the weather's colour, earlier ones grey.
const SPARK = { height: 14, bar: 5.5, gap: 2 };
const PAST_BAR = "rgba(127,127,127,0.9)";
// Hover cards: above the band, in the app theme's own background and outline colours.
const HOVER = { back: "background", line: "subtle" };
const DESK_SEP = "│";

function svgDoc(width, height, body, viewBox = `0 0 ${width} ${height}`) {
  return `<svg xmlns="${SVG_NS}" width="${width}" height="${height}" viewBox="${viewBox}">${body}</svg>`;
}

function iconOf(Svg, key, name, color, alt, size = ICON_SIZE) {
  return Svg({ key, source: svgDoc(size, size, ICONS[name](color), "0 0 24 24"), alt, width: size, height: size });
}

function weatherOf(Svg, key, id, alt) {
  const draw = WEATHER_ICONS[id] ?? WEATHER_ICONS.clear;
  const color = WEATHER_COLORS[id] ?? WEATHER_COLORS.clear;
  return Svg({ key, source: svgDoc(WEATHER_SIZE, WEATHER_SIZE, draw(color), "0 0 24 24"), alt, width: WEATHER_SIZE, height: WEATHER_SIZE });
}

// A rounded gauge, solid up to the share used. The gap with the time elapsed is hatched: grey
// when use trails time (the margin left), in the bar's colour when use runs ahead of time. With
// `mark`, a thin line also stands where the elapsed time is.
export function capsuleSvg({ width, height, used, elapsed = null, color, track, id, mark = false }) {
  const w = Math.max(1, Math.round(width));
  const r = height / 2;
  const u = (bound(used) / 100) * w;
  const t = elapsed === null || elapsed === undefined ? u : (bound(elapsed) / 100) * w;
  const stripes = (name, back, backOpacity, line) =>
    `<pattern id="${name}" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
    `<rect width="4" height="4" fill="${back}" fill-opacity="${backOpacity}"/><rect width="1.6" height="4" fill="${line}"/></pattern>`;
  const defs =
    `<defs>${stripes(id + "m", HATCH.back, 1, HATCH.line)}${stripes(id + "a", color, 0.35, color)}` +
    `<clipPath id="${id}t"><rect width="${w}" height="${height}" rx="${r}" ry="${r}"/></clipPath>` +
    `<clipPath id="${id}b"><rect width="${u.toFixed(1)}" height="${height}" rx="${r}" ry="${r}"/></clipPath></defs>`;
  let body = `<rect width="${w}" height="${height}" fill="${track}"/>`;
  if (t > u) body += `<rect width="${t.toFixed(1)}" height="${height}" fill="url(#${id}m)"/>`;
  body += `<g clip-path="url(#${id}b)"><rect width="${Math.min(u, t).toFixed(1)}" height="${height}" fill="${color}"/>`;
  if (u > t) body += `<rect x="${t.toFixed(1)}" width="${(u - t).toFixed(1)}" height="${height}" fill="url(#${id}a)"/>`;
  body += "</g>";
  if (mark && elapsed !== null && elapsed !== undefined && t > 1 && t < w - 1) body += `<rect x="${(t - 0.75).toFixed(1)}" width="1.5" height="${height}" fill="${HATCH.line}"/>`;
  return svgDoc(w, height, `${defs}<g clip-path="url(#${id}t)">${body}</g>`);
}

function sparkWidth(n) {
  return Math.max(1, n) * SPARK.bar + Math.max(0, n - 1) * SPARK.gap;
}

// The recent prompts' tokens as rounded bars; a prompt at 0 keeps a line on the floor.
function sparkSvg(color) {
  const deltas = turnDeltas();
  const top = Math.max(...deltas, 1);
  const rects = deltas.map((d, i) => {
    const h = Math.max(1, (d / top) * SPARK.height);
    const fill = i === deltas.length - 1 ? color : PAST_BAR;
    return `<rect x="${(i * (SPARK.bar + SPARK.gap)).toFixed(1)}" y="${(SPARK.height - h).toFixed(1)}" width="${SPARK.bar}" height="${h.toFixed(1)}" rx="1.5" fill="${fill}"/>`;
  });
  return svgDoc(sparkWidth(deltas.length), SPARK.height, rects.join(""));
}

// The last prompt's change in tokens, as the original pill writes it: "▲ +5.3k".
function deltaWord() {
  if (readings.length < 2) return "";
  const delta = readings[readings.length - 1].tokens - readings[readings.length - 2].tokens;
  if (delta > 0) return `▲ +${short(delta)}`;
  if (delta < 0) return `▼ −${short(-delta)}`;
  return "=";
}

function divider(Text, key) {
  return Text({ key, dimColor: true, children: DESK_SEP });
}

// A pill's card, hidden until the pointer is over the pill; an indented line is a detail. No
// key: a keyed Box would scope its own hover, and a hidden one is never hovered. It always
// holds the full detail, however short the pill's own words are.
function hoverCard(Box, Text, tip) {
  const lines = String(tip).split("\n");
  return Box({
    position: "absolute",
    bottom: 1,
    left: 0,
    display: "none",
    hover: { display: "flex" },
    flexDirection: "column",
    paddingX: 1,
    paddingY: 0,
    borderStyle: "round",
    borderColor: HOVER.line,
    backgroundColor: HOVER.back,
    children: lines.map((line, i) => Text(line.startsWith("  ") ? { key: "t" + i, dimColor: true, children: line } : { key: "t" + i, children: line })),
  });
}

// A tight frame: a tint and an outline, little padding, so more pills fit on one line.
function frame(tint) {
  return { paddingX: "xs", paddingY: 0, borderStyle: "round", borderColor: tint[1], backgroundColor: tint[0] };
}

// ---------- Fitting the band to its width ----------
//
// The desktop app gives the band its width in cells (bodyColumns), a cell being the width of a
// "0" in the app's font. Each pill has four tiers of words: 0 in full; 1 the usual concise words;
// 2 tighter; 3 the bare values. A line starts with every pill at tier 3 and climbs, a step at a
// time (RICHER_STEPS), as far as its estimated width fits. Estimates lean wide: a character counts
// a little over a "0", a picture its pixels at a small font's cell (7 px), each "xs" gap the app's
// 8 px and each frame its 6 px padding on both sides and its border. Lines never wrap (a wrapped
// line spread its pills into ragged rows); tier 3 fits any usual window, and a narrower one gives
// up its least needed pills.
const FIT = { char: 1.05, px: 1 / 7, gap: 1.2, frame: 2.1, toggle: 4.5, band: 2 };
// What a line must leave spare at its richest pill's tier: its estimated width times this must
// fit the room. Checked against real widths in a browser at 13, 14 and 15 px: full words need a
// tenth to spare, the concise tiers a twenty-fifth, the bare values none; the estimates themselves
// already lean a few percent wide.
const TIER_SPARE = [1.1, 1.04, 1.04, 1];
const LAST_TIER = TIER_SPARE.length - 1;

// A pill being built: its parts, its card, and its estimated width in cells.
function newPill(key, tint, tip = "") {
  return { key, tint, tip, parts: [], cells: FIT.frame };
}

function put(b, element, cells) {
  b.cells += cells + (b.parts.length > 0 ? FIT.gap : 0);
  b.parts.push(element);
}

// Characters far from a "0" in width, in "0"s: thin marks, and the wide signs and letters the
// pills use. Anything else counts a little over one.
const GLYPH_CELLS = { " ": 0.55, "·": 0.55, "│": 0.55, ".": 0.55, ",": 0.55, ":": 0.55, "%": 1.5, "→": 1.3, "≈": 1.2, "▲": 1.3, "▼": 1.3, "⚠": 1.4, m: 1.5, M: 1.5, W: 1.5, w: 1.3 };
function word(b, Text, props) {
  put(b, Text(props), [...String(props.children)].reduce((sum, ch) => sum + (Object.prototype.hasOwnProperty.call(GLYPH_CELLS, ch) ? GLYPH_CELLS[ch] : FIT.char), 0));
}

function picture(b, Svg, props) {
  put(b, Svg(props), props.width * FIT.px);
}

function putIcon(b, Svg, key, name, color, alt, size = ICON_SIZE) {
  put(b, iconOf(Svg, key, name, color, alt, size), size * FIT.px);
}

function putDivider(b, Text, key) {
  put(b, divider(Text, key), FIT.char);
}

// The width of pills side by side, with the gaps between them.
function lineCells(list) {
  return list.reduce((sum, b, i) => sum + b.cells + (i > 0 ? FIT.gap : 0), 0);
}

// A short time left: "54m", "2h33", "1d22h".
function shortTime(ms) {
  const minutes = Math.round(ms / MINUTE);
  if (minutes < 1) return `< 1${D.m}`;
  return minutes < 60 ? `${minutes}${D.m}` : duration(ms);
}

// "69", "4.5", "0.18": as many digits as a glance needs.
function shortMoney(usd) {
  return usd >= 10 ? String(Math.round(usd)) : usd >= 1 ? usd.toFixed(1) : usd.toFixed(2);
}

// The effort as the pills write it, short in every language: "low", "med", "high", "xhigh", "max".
const EFFORT_SHORT = { low: "low", medium: "med", high: "high", xhigh: "xhigh", max: "max" };
function effortShort(effort) {
  return Object.prototype.hasOwnProperty.call(EFFORT_SHORT, effort) ? EFFORT_SHORT[effort] : clean(effort, 8);
}

// A pill: tinted, outlined, never shrunk (squeezed, a value broke over two lines). On a line of
// three pills or more each one grows, its words centred, so the pills fill the line edge to edge
// with the same 8 px between them; on a shorter line each is as wide as its words. Keyed, it is a
// hover scope.
function pillBox(Box, Text, b, grow) {
  return Box({
    key: b.key,
    flexDirection: "row",
    columnGap: "xs",
    alignItems: "center",
    ...(grow ? { justifyContent: "center" } : {}),
    flexGrow: grow ? 1 : 0,
    flexShrink: 0,
    ...frame(b.tint),
    children: b.tip ? [...b.parts, hoverCard(Box, Text, b.tip)] : b.parts,
  });
}

// When a limit starts over. While the countdown ticks: the time left, and for the 5-hour window
// the clock time too. Otherwise the clock time alone, which stays true while nothing redraws.
function resetWords(g, ticking) {
  if (!Number.isFinite(g.resetMs) || g.left === null) return "";
  if (g.kind === "five_hour") return ticking ? `${duration(g.left)} → ${clockTime(g.resetMs)}` : `↻ ${clockTime(g.resetMs)}`;
  return ticking ? duration(g.left) : `↻ ${T.weekdays[new Date(g.resetMs).getDay()]}`;
}

// The same, short: the time left alone while ticking, else the clock time or the weekday.
function shortReset(g, ticking) {
  if (!Number.isFinite(g.resetMs) || g.left === null) return "";
  if (ticking) return duration(g.left);
  return g.kind === "five_hour" ? `↻ ${clockTime(g.resetMs)}` : `↻ ${T.weekdays[new Date(g.resetMs).getDay()]}`;
}

// A hover runs no hook: a card keeps what the last drawing wrote, so, like the pill, it says how
// long is left only while the countdown ticks, and clock times otherwise.
function gaugeTip(g, now, ticking) {
  const lines = [`${g.name} · ${g.value}`];
  if (g.kind === "five_hour") {
    if (Number.isFinite(g.resetMs)) lines.push(D.resetsAt(clockTime(g.resetMs)) + (ticking && g.left !== null ? ` (${duration(g.left)})` : ""));
    const p = fiveHourPace(g, now);
    if (p?.at) lines.push(T.hud.outAt(clockTime(p.at)));
    else if (p) lines.push(T.hud.onPace(T.percent(Math.round(p.projected))));
  } else if (g.kind === "seven_day") {
    if (g.out) lines.push(T.runOutTip(T.percent(Math.round(g.out.gained)), duration(g.out.over), dayPartOf(g.out.at), clockTime(g.out.at), dateOf(g.out.resetMs)), recentLine(g.out.recent));
    else if (g.end) lines.push(...D.weekEndTip(T.percent(Math.round(g.used)), duration(g.end.over), T.percent(g.end.end), `${dateOf(g.resetMs)} ${clockTime(g.resetMs)}`, ticking ? duration(g.left) : ""));
    else if (Number.isFinite(g.resetMs)) lines.push(D.resetsAt(`${dateOf(g.resetMs)} ${clockTime(g.resetMs)}`));
    if (g.left > 0 && g.used < 100) lines.push(T.perDayShort(T.share(dayBudget(g))));
    if (g.today !== null && g.today !== undefined) lines.push(T.dayTips.today(T.share(g.today)));
    if (workWeek) lines.push(T.workWeek);
  }
  if (now - limits.at > STALE_LIMITS) lines.push(T.hud.asOf(clockTime(limits.at)));
  return lines.filter(Boolean).join("\n");
}

// A limit's pill. Tier 0: label, gauge, %, a clock and the full reset ("1h31 → 03:40",
// "1d21h · → 51% Fri"). Tier 1: label, a shorter gauge, %, the time left or the pace ("1h31",
// "→ 51% Fri"). Tier 2: no label (the icon says it), "→ 51%". Tier 3: icon, gauge, % alone. A
// run-out warning takes the reset's place: "⚠ Wed night", "⚠ Wed", then "⚠". The gauge is as long
// as its line's tier says (bar), so a pill with richer words keeps its neighbours' gauge length.
function gaugePill({ Text, Svg }, g, solo, ticking, now, tier, bar = tier) {
  const color = ICON_COLORS[g.kind] ?? ICON_COLORS.spend_limit;
  const width = GAUGE.widths[bar] * (solo ? 2 : 1);
  const b = newPill("gauge-" + g.kind, TINTS[g.kind] ?? TINTS.spend_limit, gaugeTip(g, now, ticking));
  putIcon(b, Svg, "k", LIMIT_ICONS[g.kind] ?? "coin", color, D.icons[g.kind] ?? g.label);
  if (tier <= 1) word(b, Text, { key: "l", children: g.label });
  picture(b, Svg, {
    key: "g",
    source: capsuleSvg({ width, height: GAUGE.height, used: g.used, elapsed: g.elapsed, color: DESK_TONES[g.tone], track: PILL_TRACK, id: "p" + String(g.kind).replace(/[^a-z]/g, "") }),
    alt: D.gaugeAlt(g.label, g.value),
    width,
    height: GAUGE.height,
  });
  word(b, Text, g.tone === "alert" ? { key: "v", bold: true, color: TONES.alert, children: g.value } : { key: "v", bold: true, children: g.value });
  const day = Number.isFinite(g.resetMs) ? T.weekdays[new Date(g.resetMs).getDay()] : "";
  // Running out before the reset: the date matters more than the countdown, which goes to the card.
  if (g.out) {
    const warn = g.out.left <= OUT_ALERT ? TONES.alert : TONES.fast;
    if (tier <= 2) putDivider(b, Text, "o");
    const when = tier === 0 ? dayPartOf(g.out.at) : dayOf(g.out.at);
    word(b, Text, { key: "w", bold: true, color: warn, children: tier <= 2 ? D.runOutShort(when) : "⚠" });
  } else if (tier === 0) {
    const when = resetWords(g, ticking);
    if (when) {
      putDivider(b, Text, "s");
      putIcon(b, Svg, "i", "clock", color, D.icons.reset, SMALL_ICON);
      word(b, Text, { key: "d", dimColor: true, children: when });
    }
    if (g.kind === "seven_day" && g.end) word(b, Text, { key: "e", dimColor: true, children: `· ${T.weekEnd(T.percent(g.end.end), day)}` });
  } else if (tier <= 2) {
    const pace = g.kind === "seven_day" && g.end ? (tier === 1 ? T.weekEnd(T.percent(g.end.end), day) : `→ ${T.percent(g.end.end)}`) : "";
    const text = pace || shortReset(g, ticking);
    if (text) {
      putDivider(b, Text, "s");
      word(b, Text, { key: "d", dimColor: true, children: text });
    }
  }
  return b;
}

// The pill that stands for the 5-hour window on a plan with the weekly limit alone.
function dayPill({ Text, Svg }, g, ticking, tier) {
  const value = T.share(dayBudget(g));
  const tip = [D.budget(T.percent(Math.round(100 - g.used)), ticking ? duration(g.left) : "", value, `${dateOf(g.resetMs)} ${clockTime(g.resetMs)}`)];
  if (g.today !== null && g.today !== undefined) tip.push(T.dayTips.today(T.share(g.today)));
  if (workWeek) tip.push(T.workWeek);
  const b = newPill("day", TINTS.five_hour, tip.join("\n"));
  putIcon(b, Svg, "i", "day", ICON_COLORS.five_hour, D.icons.day);
  if (tier > 0) word(b, Text, { key: "v", bold: true, children: T.perDayShort(value) });
  else {
    word(b, Text, { key: "v", bold: true, children: value });
    word(b, Text, { key: "d", dimColor: true, children: D.perDay });
  }
  return b;
}

// The cache pill's card: time left, hits, and what the next message costs or rewrites.
function cacheTip(c, time) {
  const oneHour = c.ttl === TTL["1h"];
  const lines = [c.kind === "expired" ? `${T.hud.cacheLabel} · ${T.expired} · ${T.hud.lifetime(oneHour)}` : `${T.hud.cacheLabel} · ${T.hud.left(time, clockTime(c.expiry))} · ${T.hud.lifetime(oneHour)}`];
  const total = mainTotals.read + mainTotals.write + mainTotals.input;
  const sessionShare = total > 0 ? Math.round((mainTotals.read / total) * 100) : 0;
  lines.push(T.hud.hits(T.percent(c.share), T.percent(sessionShare)) + (savedUsd >= 0.01 ? ` · ${T.hud.saved(approx(savedUsd))}` : ""));
  if (c.kind === "missed") lines.push(T.tips.missed(T.percent(c.share), causeText(cache.cause), short(cache.write ?? 0), c.surcharge !== null && c.surcharge >= 0.01 ? approx(c.surcharge) : ""));
  else if (c.kind === "moved") lines.push(T.tips.moved(modelName(cache.main), modelName(c.moved), short(c.tokens), c.costs && approx(c.costs.rewrite), clockTime(c.expiry)));
  else if (c.kind === "expired") lines.push(T.tips.expired(short(c.tokens), c.costs && approx(c.costs.rewrite)));
  else if (c.kind === "soon") lines.push(T.tips.soon(clockTime(c.expiry), short(c.tokens), c.costs && { read: approx(c.costs.read), rewrite: approx(c.costs.rewrite) }));
  else if (c.costs) lines.push(T.tips.costs(approx(c.costs.read), approx(c.costs.rewrite)));
  const nudge = coldNudge(c);
  if (nudge) lines.push(nudge);
  else if ((c.kind === "expired" || c.kind === "moved") && c.tokens >= COMPACT_AT) lines.push(c.tokens >= LARGE_CONTEXT ? T.tips.newThread : T.tips.compact);
  const bust = bustLine();
  if (bust) lines.push(bust);
  return lines.join("\n");
}

// The cache pill: the hit share of the last request and the time left; amber when it runs out
// soon, missed, or after a /model switch; red once expired, with the way out. Tier 0 writes
// "cache 98% │ 54 min"; tier 1 and 2 drop the word (the bolt says it): "98% │ 54m"; tier 3 keeps
// the time left alone.
function cachePill({ Text, Svg }, now, tier) {
  const c = cacheInfo(now);
  if (c.kind === "off") return null;
  const start = (tone, tip) => {
    const b = newPill("cache", TINTS[tone] ?? TINTS.none, tip);
    putIcon(b, Svg, "i", "bolt", ICON_COLORS[tone], D.icons.cache);
    if (tier === 0) word(b, Text, { key: "l", children: T.cache });
    return b;
  };
  const dim = (b, key, children) => word(b, Text, { key, dimColor: true, children });
  const strong = (b, key, children, color) => word(b, Text, color ? { key, bold: true, color, children } : { key, bold: true, children });
  if (c.kind === "none" || c.kind === "compacted") {
    const b = start("none", c.kind === "none" ? T.hud.noCache : T.tips.compacted);
    dim(b, "v", c.kind === "none" ? "—" : T.compacted);
    return b;
  }
  const big = c.tokens >= COMPACT_AT;
  const time = c.left < MINUTE ? T.underMinute : duration(c.left);
  const shown = tier === 0 ? time : shortTime(c.left);
  const tip = cacheTip(c, time);
  if (c.kind === "expired") {
    const b = start("alert", tip);
    strong(b, "v", T.expired, TONES.alert);
    const next = c.tokens >= LARGE_CONTEXT ? T.newThread : big ? "/compact" : "";
    if (next && tier <= 1) {
      putDivider(b, Text, "s");
      strong(b, "d", next);
    }
    return b;
  }
  if (c.kind === "moved") {
    const b = start("fast", tip);
    strong(b, "v", T.causes.model, TONES.fast);
    if (tier === 0) {
      putDivider(b, Text, "s");
      dim(b, "d", big ? T.toRewrite(short(c.tokens)) : time);
    }
    return b;
  }
  const share = T.percent(c.share);
  if (c.kind === "missed") {
    const b = start("fast", tip);
    strong(b, "v", share, TONES.fast);
    if (tier <= 2) {
      putDivider(b, Text, "s");
      dim(b, "d", tier === 0 ? `${T.missed} · ${causeText(cache.cause)}` : T.missed);
    }
    return b;
  }
  if (c.kind === "soon") {
    const b = start("fast", tip);
    if (tier <= 2) {
      strong(b, "v", share);
      putDivider(b, Text, "s");
    }
    strong(b, "d", shown, TONES.fast);
    if (c.costs && tier === 0) dim(b, "e", T.atStake(T.money(c.costs.rewrite)));
    return b;
  }
  const b = start("calm", tip);
  if (tier <= 2) {
    strong(b, "v", share);
    putDivider(b, Text, "s");
  }
  dim(b, "d", shown);
  return b;
}

// The first line's pills: context, then the limits (the day budget before a lone weekly limit).
// Always shown. The cards keep every detail at every tier.
function topPills(el, now, tier, bar = tier) {
  const { Text, Svg } = el;
  const blocks = [];
  const cur = shownPills.context ? currentReading() : null;
  if (cur) {
    const f = forecastFor(cur.percent);
    const title = T.contextAlt(T.weather[f.id], T.percent(cur.percent), short(cur.window));
    const delta = deltaWord();
    const b = newPill("context", TINTS.weather, [title, T.hud.ofWindow(short(cur.tokens), short(cur.window)), delta, heavyLine()].filter(Boolean).join("\n"));
    put(b, weatherOf(Svg, "icon", f.id, title), WEATHER_SIZE * FIT.px);
    word(b, Text, { key: "tokens", bold: true, children: short(cur.tokens) });
    // A single reading draws no trend: the bars wait for the second prompt.
    if (readings.length >= 2 && tier <= 2) {
      const n = turnDeltas().length;
      putDivider(b, Text, "s");
      picture(b, Svg, { key: "spark", source: sparkSvg(WEATHER_COLORS[f.id] ?? WEATHER_COLORS.clear), alt: D.turnsAlt(n), width: sparkWidth(n), height: SPARK.height });
      if (delta && tier === 0) word(b, Text, { key: "d", dimColor: true, children: delta });
    }
    blocks.push(b);
  }
  const gauges = shownLimits(now).map((l) => gaugeOf(l, now));
  const solo = soloWeek(gauges);
  const ticking = tick !== null;
  for (const g of gauges) {
    if (!limitShown(g)) continue;
    if (g === solo) blocks.push(dayPill(el, g, ticking, tier));
    blocks.push(gaugePill(el, g, g === solo, ticking, now, tier, bar));
  }
  return blocks;
}

// The second line's pills, left to right: cache, cost, savings, models; each one the person
// may switch off (the card's "Visible bars" row, or /hud toggle).
function bottomPills(el, now, tier) {
  const blocks = [];
  if (shownPills.cache) {
    const pill = cachePill(el, now, tier);
    if (pill) blocks.push(pill);
  }
  if (shownPills.cost) {
    const pill = costPill(el, tier);
    if (pill) blocks.push(pill);
  }
  if (shownPills.saved) blocks.push(savedPill(el, tier));
  if (shownPills.models) blocks.push(modelsPill(el, now, tier));
  return blocks;
}

// The session's cost and the last prompt's: "≈ $89.05 │ +$2.48" (tier 0), "≈ $89 │ +$2.5" (1),
// "$89 │ +$2.5" (2), "$89" (3).
function costPill({ Text, Svg }, tier) {
  if (cost === null || cost < 0.005) return null;
  const tip = [D.total(T.cost(cost)), limits.list.length > 0 ? T.costTips.plan : T.costTips.api];
  const share = lastPromptText();
  if (share) tip.push(D.last(share));
  tip.push(...[heavyLine(), effortLine(), outputLine()].filter(Boolean));
  const b = newPill("cost", TINTS.cost, tip.join("\n"));
  putIcon(b, Svg, "i", "coin", ICON_COLORS.cost, D.icons.cost);
  word(b, Text, { key: "v", bold: true, children: tier === 0 ? T.cost(cost) : tier === 1 ? D.costShort(shortMoney(cost)) : D.moneyShort(shortMoney(cost)) });
  if (lastPrompt !== null && lastPrompt >= 0.005 && tier <= 2) {
    putDivider(b, Text, "s");
    word(b, Text, { key: "d", dimColor: true, children: tier === 0 ? T.lastPrompt(lastPrompt) : D.lastShort(shortMoney(lastPrompt)) });
  }
  return b;
}

// What this session saved: prompt-cache reads plus delegation to cheaper subagents, from the
// figures already counted; "—" until either has saved a cent. Its card splits the two. Tier 0
// writes "Saved ≈ $14.20", tier 1 "Saved ≈ $14", then "Saved $14": always the word.
function savedPill({ Text, Svg }, tier) {
  const fromCache = Math.max(0, savedUsd);
  const fromAgents = delegationSaved();
  const total = fromCache + fromAgents;
  const any = total >= 0.01;
  const either = (usd) => (usd >= 0.01 ? approx(usd) : "—");
  const tip = any
    ? [D.savedTitle(approx(total)), D.savedCache(either(fromCache)), D.savedCacheHow, D.savedAgents(either(fromAgents)), D.savedAgentsHow(modelName(cache?.model ?? "") || "Claude")]
    : [D.savedNone];
  const b = newPill("saved", TINTS.saved, tip.join("\n"));
  putIcon(b, Svg, "i", "shield", ICON_COLORS.saved, D.icons.saved);
  // The word at every tier: a bare "$94" beside the cost's "≈ $79" would read as a second cost.
  word(b, Text, { key: "l", children: D.saved });
  const value = tier === 0 ? approx(total) : tier === 1 ? D.costShort(shortMoney(total)) : D.moneyShort(shortMoney(total));
  word(b, Text, any ? { key: "v", bold: true, children: value } : { key: "v", dimColor: true, children: "—" });
  return b;
}

// The subagents in a few words: "1 running · 3", "3 Haiku" when one family did it all, else the
// count (the robot beside it says what it counts).
function crewWords(crew) {
  if (agents.length > 0) return T.agentsRunning(agents.length, crew);
  const families = new Set(Object.values(team).map((a) => modelName(a.model).split(" ")[0]).filter(Boolean));
  return families.size === 1 ? `${crew} ${[...families][0]}` : String(crew);
}

// The models pill's card: the main thread's model, effort, requests and token mix; a pending
// /model rewrite; then every subagent model with its effort split, the agents running and their
// latest tool, the last batch and what delegating saved, or "No subagents yet".
function modelsTip(now, c) {
  const model = modelName(mainNow || cache?.model || "");
  const effortWord = mainEffort ? effortName(mainEffort) : "";
  const facts = [model, effortWord ? T.hud.effort(effortWord) : "", mainTotals.requests > 0 ? T.hud.requests(mainTotals.requests) : ""].filter(Boolean).join(" · ");
  const lines = [facts ? `${T.hud.sessionLabel} · ${facts}` : T.hud.sessionLabel];
  if (mainTotals.requests > 0) lines.push(`  ${T.hud.tokens(short(mainTotals.input), short(mainTotals.output), short(mainTotals.read), short(mainTotals.write))}`);
  for (const line of [effortLine(), outputLine()]) if (line) lines.push(`  ${line}`);
  if (c.kind === "moved") lines.push(T.tips.moved(modelName(cache.main), modelName(c.moved), short(c.tokens), c.costs && approx(c.costs.rewrite), clockTime(c.expiry)));
  if (teamSize() === 0 && batchReceipt(now).length === 0) lines.push(D.noAgents);
  else lines.push(T.team.title(teamSize(), agents.length), ...teamLines(now));
  return lines.join("\n");
}

// The model at work and its effort, then the subagents. Tier 0: "Opus 5.5 · xhigh │ 1 running · 3";
// tier 1: "Opus 5.5 · xhigh │ 3"; tier 2: "Opus · xhigh │ 3"; tier 3: "Opus │ 3". The robot icon
// stands before the count. Amber when a /model switch means the next message rewrites a warm cache.
function modelsPill({ Text, Svg }, now, tier) {
  const c = cacheInfo(now);
  const moved = c.kind === "moved";
  const tone = moved ? "fast" : "agents";
  const b = newPill("models", TINTS[tone], modelsTip(now, c));
  putIcon(b, Svg, "i", "hub", ICON_COLORS[tone], D.icons.models);
  const full = modelName(mainNow || cache?.model || "");
  const model = (tier <= 1 ? full : full.split(" ")[0]) || "—";
  word(b, Text, moved ? { key: "v", bold: true, color: TONES.fast, children: model } : { key: "v", bold: true, children: model });
  if (mainEffort && tier <= 2) word(b, Text, { key: "e", dimColor: true, children: `· ${effortShort(mainEffort)}` });
  const crew = teamSize();
  if (crew > 0) {
    putDivider(b, Text, "s");
    putIcon(b, Svg, "a", "agents", ICON_COLORS[tone], D.icons.agents, SMALL_ICON);
    word(b, Text, { key: "n", children: tier === 0 ? crewWords(crew) : String(crew) });
  }
  return b;
}

// Which pills a line gives up first when even its barest words do not fit (a very narrow
// window); the card still shows everything they held. A line keeps at least one pill.
const DROP_FIRST = {
  top: ["day", "gauge-spend_limit", "gauge-seven_day", "context"],
  bottom: ["saved", "models", "cost"],
};

// How a line's pills take richer words as the line widens, one step after another: a step names
// a tier and the pills that move up to it together, so neighbours read alike (the limits' labels,
// the ≈ on both sums). A line takes every step that fits, in this order, and stops at the first
// that does not: a wider window always keeps what a narrower one shows. The steps to full words
// come last, one pill at a time: the limits in line order (reset times, the weekly pace), then the
// last prompt's change; the cache, the savings and the cost's cents, the subagents. `limits` is
// every limit pill on the line, whatever its kind, so a kind this code does not name climbs too.
const isLimitPill = (key) => key.startsWith("gauge-") || key === "day";
const RICHER_STEPS = {
  top: (limits) => [
    [2, ["context"]],
    [2, limits],
    [1, limits],
    [1, ["context"]],
    ...limits.map((key) => [0, [key]]),
    [0, ["context"]],
  ],
  bottom: () => [
    [2, ["models"]],
    [2, ["cache"]],
    [2, ["cost", "saved"]],
    [1, ["models"]],
    [1, ["cache"]],
    [1, ["cost", "saved"]],
    [0, ["cache"]],
    [0, ["saved"]],
    [0, ["cost"]],
    [0, ["models"]],
  ],
};

// A line of three pills or more fills its width; a shorter one keeps its pills as wide as their
// words, at the left, with the ▲ at the right end.
const GROW_FROM = 3;

// The collapsed band in the desktop app: context and the limits on the first line; cache, cost,
// savings and models on the second, the ▲ at its right end. Each line takes the richest words that
// fit and, with three pills or more, fills the width edge to edge, never wrapping.
// With every bottom pill switched off, one line, the ▲ ending it. The ▲ stands outside the
// pills' own box, so a line too wide for its window cuts a pill's end, never the ▲.
function drawPills(el, $, columns, now) {
  const { Box, Text, Button } = el;
  const room = columns - FIT.band;
  const withToggle = FIT.gap + FIT.toggle;
  // A line's pills: every pill in its barest words, then the steps of RICHER_STEPS in order, each
  // kept while the line still fits with the spare of its richest pill's tier; the first step that
  // does not fit ends the climb. The gauges stay as long as the least rich limit pill's tier says.
  // Only when even the barest words do not fit does the line give up pills, the least needed first.
  const richest = (build, extra, drop, steps) => {
    const fits = (list, tiers) => (lineCells(list) + extra) * TIER_SPARE[Math.min(...tiers.values())] <= room;
    const built = new Map();
    const keys = build(LAST_TIER, LAST_TIER).map((b) => b.key);
    const assemble = (tiers) => {
      const bar = Math.max(0, ...keys.filter((key) => key.startsWith("gauge-")).map((key) => tiers.get(key)));
      return keys.map((key) => {
        const id = `${tiers.get(key)}/${bar}`;
        if (!built.has(id)) built.set(id, build(tiers.get(key), bar));
        return built.get(id).find((b) => b.key === key);
      });
    };
    const ladder = steps(keys.filter(isLimitPill));
    let tiers = new Map(keys.map((key) => [key, LAST_TIER]));
    let chosen = assemble(tiers);
    if (!fits(chosen, tiers)) {
      for (const key of drop) {
        if (lineCells(chosen) + extra <= room || chosen.length <= 1) break;
        const at = chosen.findIndex((b) => b.key === key);
        if (at >= 0) chosen.splice(at, 1);
      }
      return chosen;
    }
    for (const [tier, group] of ladder) {
      const moving = group.filter((key) => tiers.has(key) && tiers.get(key) > tier);
      if (moving.length === 0) continue;
      const next = new Map(tiers);
      for (const key of moving) next.set(key, tier);
      const list = assemble(next);
      if (!fits(list, next)) break;
      tiers = next;
      chosen = list;
    }
    return chosen;
  };
  // The ▲ alone: the desktop app draws its own button, so no frame of ours around it.
  const toggle = Box({ key: "tog", flexShrink: 0, alignItems: "center", children: [toggleButton(Button, $, false)] });
  const line = (key, list, withTog) =>
    Box({
      key,
      flexDirection: "row",
      flexWrap: "nowrap",
      alignItems: "center",
      columnGap: "xs",
      children: [
        Box({
          key: `${key}p`,
          flexDirection: "row",
          flexWrap: "nowrap",
          overflow: "hidden",
          alignItems: "center",
          justifyContent: "flex-start",
          columnGap: "xs",
          flexGrow: 1,
          flexShrink: 1,
          minWidth: 0,
          children: list.map((b) => pillBox(Box, Text, b, list.length >= GROW_FROM)),
        }),
        ...(withTog ? [toggle] : []),
      ],
    });
  const band = (rows) => Box({ flexDirection: "column", rowGap: "xs", paddingX: "xs", children: rows });
  // One row: with five switches on or fewer, when every pill fits beside the ▲ in its barest words
  // (the same estimate and spare as each line of two). Its words then climb as one line's do, each
  // tier for both halves before the next, so neither half takes all the room.
  if (PILL_NAMES.filter((k) => shownPills[k]).length <= ONE_ROW_MAX) {
    const both = (tier, bar) => [...topPills(el, now, tier, bar), ...bottomPills(el, now, tier)];
    const bare = both(LAST_TIER, LAST_TIER);
    if (bare.length > 0 && (lineCells(bare) + withToggle) * TIER_SPARE[LAST_TIER] <= room) {
      const steps = (limits) => [...RICHER_STEPS.top(limits), ...RICHER_STEPS.bottom()].sort((x, y) => y[0] - x[0]);
      return band([line("row1", richest(both, withToggle, [], steps), true)]);
    }
  }
  const bottom = richest((tier) => bottomPills(el, now, tier), withToggle, DROP_FIRST.bottom, RICHER_STEPS.bottom);
  const top = richest((tier, bar) => topPills(el, now, tier, bar), bottom.length === 0 ? withToggle : 0, DROP_FIRST.top, RICHER_STEPS.top);
  // Two rows as in v1.0.0; a half with no pill gives up its row, and the ▲ ends the last one.
  const lines = [top, bottom].filter((list) => list.length > 0);
  // Nothing to show at all (every switch off in a damaged value, or no figure yet for the pills
  // left on): one quiet pill names the HUD beside the ▲, so the ▲ is never stranded.
  if (lines.length === 0) return band([line("row1", [hubPill(el)], true)]);
  return band(lines.map((list, i) => line(`row${i + 1}`, list, i === lines.length - 1)));
}

// Switches on for one row at most: six or seven pills always take the two rows of v1.0.0.
const ONE_ROW_MAX = 5;

// The pill shown when no other is: the hub icon and the mod's name; its card says how to bring
// the pills back.
function hubPill({ Text, Svg }) {
  const b = newPill("hub", TINTS.none, T.tips.allOff);
  putIcon(b, Svg, "i", "hub", ICON_COLORS.none, T.hud.title);
  word(b, Text, { key: "v", children: T.hud.title });
  return b;
}

// The heatmap's picture: rounded squares on a five-step blue ramp. An image cannot read the
// theme, so the empty step is a translucent grey and the blues are mid tones that read on light
// and dark backgrounds alike.
const HEAT = { cell: 8, gap: 2, round: 2, empty: "rgba(127,127,127,0.2)", ramp: ["rgba(59,130,246,0.32)", "rgba(59,130,246,0.55)", "rgba(59,130,246,0.8)", "rgb(59,130,246)"] };
const TILE_BACK = "rgba(128,128,128,0.1)";

function heatSvg(levels) {
  const step = HEAT.cell + HEAT.gap;
  const width = levels.length * step - HEAT.gap;
  const height = 7 * step - HEAT.gap;
  let body = "";
  levels.forEach((col, w) =>
    col.forEach((l, d) => {
      if (l >= 0) body += `<rect x="${w * step}" y="${d * step}" width="${HEAT.cell}" height="${HEAT.cell}" rx="${HEAT.round}" fill="${l === 0 ? HEAT.empty : HEAT.ramp[l - 1]}"/>`;
    }),
  );
  return { source: svgDoc(width, height, body), width, height };
}

// The expanded card in the desktop app: the header, then six rounded tiles with the heatmap
// beside them (below them when narrow), or the models table; the book line; the switches. Kept
// short, so the Visible bars row is never pushed out of view.
function drawDeskCard(el, $, props, columns, now, tab, range) {
  const { Box, Text, Svg } = el;
  const v = statsView(range, now);
  const sections = [cardHeader(el, $, props, now, tab, range)];
  if (tab === "models") sections.push(modelsBody(el, v));
  else {
    const tile = ([key, label, value]) =>
      Box({
        key: `tile-${key}`,
        flexDirection: "column",
        width: "33%",
        flexShrink: 1,
        borderStyle: "round",
        borderColor: "subtle",
        backgroundColor: TILE_BACK,
        paddingX: 1,
        children: [Text({ size: "caption", dimColor: true, wrap: "truncate-end", children: label }), Text({ weight: "semibold", tabular: true, wrap: "truncate-end", children: value })],
      });
    const tiles = statTiles(v).map(tile);
    const grid = Box({
      key: "tiles",
      flexDirection: "column",
      rowGap: "xs",
      flexGrow: 1,
      flexShrink: 1,
      minWidth: 40,
      children: [Box({ key: "tiles1", flexDirection: "row", columnGap: "xs", children: tiles.slice(0, 3) }), Box({ key: "tiles2", flexDirection: "row", columnGap: "xs", children: tiles.slice(3) })],
    });
    const levels = heatLevels(v.perDay, now);
    const activeDays = levels.flat().filter((l) => l > 0).length;
    const heat = heatSvg(levels);
    sections.push(
      Box({
        key: "overview",
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        columnGap: "md",
        rowGap: "sm",
        children: [grid, Box({ key: "heatbox", flexShrink: 0, children: [Svg({ key: "heat", source: heat.source, alt: S.heatAlt(activeDays), width: heat.width, height: heat.height })] })],
      }),
    );
    const book = bookLine(v.tokens, now);
    if (book) sections.push(Text({ key: "book", size: "footnote", dimColor: true, wrap: "truncate-end", children: book }));
  }
  sections.push(pillToggles(el, $, PILL_NAMES));
  return Box({ flexDirection: "column", borderStyle: "round", borderColor: "subtle", paddingX: 2, paddingY: "sm", gap: "sm", children: sections });
}

// ---------- The band ----------

// Whether each attached surface shows the band (each draws its own AbovePrompt). The countdown
// rests while none does: `engineCollapsed` is true then.
const shownOn = new Map();

function noteShown($, surface, shown) {
  shownOn.set(surface, shown);
  const none = ![...shownOn.values()].some(Boolean);
  if (none === engineCollapsed) return;
  engineCollapsed = none;
  if (none) stopTick();
  else syncTick($, lastNow);
}

async function renderBand($, e, next) {
  const props = e.props ?? e;
  const surface = typeof e.surface === "string" ? e.surface : "";
  // A survey holds the band: nothing of ours shows on this surface.
  if (props.hasSurvey) {
    noteShown($, surface, false);
    return next(e);
  }
  hiddenNow = (await read($, isHidden)) === true;
  if (hiddenNow) return next(e);
  // Read while drawing, so a toggle's write redraws the band at once.
  shownPills = prefsOf(await read($, pillsShown));
  const now = await $.clock.now();
  lastNow = now;
  // Busy guard inputs: the engine's working flag, healed flags, a stale press.
  if (typeof props.isWorking === "boolean") {
    lastIsWorking = props.isWorking;
    if (!props.isWorking && mainTurnActive && now - mainTurnAt > WORKING_HEAL) mainTurnActive = false;
  } else lastIsWorking = mainTurnActive;
  // A press whose timer never started its command; one handed to the engine waits for it.
  if (pressPending && !runInFlight && pressAt > 0 && now - pressAt > PRESS_STALE) {
    pressPending = false;
    pressAt = 0;
  }
  if (!currentReading() && shownLimits(now).length === 0) {
    noteShown($, surface, false);
    return next(e);
  }
  // The engine's own collapse (ctrl+x ctrl+a) hides the band on this surface only.
  noteShown($, surface, props.isCollapsed !== true);
  mainNow = await sessionModel($);
  const columns = Number.isFinite(props.bodyColumns) ? props.bodyColumns : Number.isFinite(e.viewport?.columns) ? e.viewport.columns : 80;
  const el = $.ui.resolve(e);
  const expanded = (await read($, isExpanded)) === true;
  const desktop = surface === "desktop" && typeof el.Svg === "function";
  if (!expanded) return desktop ? drawPills(el, $, columns, now) : drawRow(el, $, columns, now);
  const tab = (await read($, cardTab)) === "models" ? "models" : "overview";
  const stored = await read($, cardRange);
  const range = stored === "30" || stored === "7" ? stored : "all";
  return desktop ? drawDeskCard(el, $, props, columns, now, tab, range) : drawCard(el, $, props, columns, now, tab, range);
}

// Drawn when the band's own drawing failed (an older build refusing a prop, say): one plain
// line with no button, or the engine's own band.
async function renderFallback($, e, next) {
  try {
    const props = e.props ?? e;
    if (props.hasSurvey || hiddenNow) return next(e);
    const now = await $.clock.now();
    const columns = Number.isFinite(props.bodyColumns) ? props.bodyColumns : 80;
    const line = plainOf(rowRuns(now, Math.max(10, columns - 2)));
    if (!line) return next(e);
    const { Box, Text } = $.ui.resolve(e);
    return Box({ children: [Text({ children: line })] });
  } catch {
    return next(e);
  }
}
