# Language Directives

Users who set `CONV_LANG` or `PLAN_LANG` expect every model-written sentence to arrive in that
language — narration between tool calls, subagent reports, plan artifacts, and codex review text
alike. Drift back to English happens where the directive is far away in context (long autonomous
tool runs, fresh subagent contexts, post-compaction, codex prompts). This document owns the
wording source, the injection points, the user-local instruction file, and the systemMessage
contract that keeps hook output language-neutral.

## Template SSOT

`hooks/lib/lang-directives.txt` is the single source of the directive wording. Each line is
`KEY=value`; `#` lines are comments.

| Key | Purpose |
|-----|---------|
| `TERMS` | Shared sentence about keeping glossary terms and engineering identifiers untranslated |
| `CONV_LANG` | Conversation-language directive (main conversation and subagents) |
| `PLAN_LANG` | Planning-artifact language directive |
| `CODEX_FREE_TEXT` | Free-text field directive for codex prompts |

Placeholders:
- `{lang}` — the normalized language name. Required in every directive key.
- `{terms}` — replaced by the rendered `TERMS` sentence, so the terms policy is written once and
  referenced by every directive.

`hooks/lib/lang-directive.js` renders the templates (`renderDirective(key, lang)`).

### Validation and fallback

Each key falls back independently to a fixed built-in sentence (`FALLBACK`) when its template is
missing or unusable, so a broken edit to the file degrades one directive, never the whole chain.

- A directive template is unusable when it lacks `{lang}`, contains a line break, or exceeds 600
  characters (measured without the `{terms}` placeholder; `TERMS` has its own cap).
- `CONV_LANG` must also begin with `Respond to the user in {lang}.` — that sentence is the
  trigger the conv-lang-fallback lines in agent and skill prompts key on.
- A broken `TERMS` line (empty, over 300 characters, multi-line, or containing a placeholder)
  only drops the terms sentence; the directives still render.

### Codex CLI

`node hooks/lib/lang-directive.js --codex conv|plan` prints the `CODEX_FREE_TEXT` line for the
conversation or planning language, resolved through `resolveConvLang()` (`hooks/lib/conv-lang.js`)
or `resolvePlanLang()` (`hooks/lib/lang-config.js`). It prints nothing when the policy is noop or
the language is invalid, and always exits 0. `bin/lib/codex-lang.sh` (`codex_lang_line`) is the
shell wrapper the codex prompt builders call, so language-name validation is never re-implemented
in bash.

## Injection points

| Event | Hook | Injects | Why here |
|-------|------|---------|----------|
| SessionStart | `session-start.js` | `CONV_LANG`, `VERBOSE_PROMPT`, PM instructions and QCD-KPI block (PM role), user instructions | Fresh context |
| UserPromptSubmit | `lang-inject.js` | `CONV_LANG` every turn; `PLAN_LANG` while `isPlanning()` | Counters lost-in-the-middle per turn |
| PostCompact | `post-compact.js` | `CONV_LANG`, `PLAN_LANG` (gated by `isPlanning()`), `VERBOSE_PROMPT`, PM instructions and QCD-KPI block (PM role), user instructions | Compaction drops earlier injections |
| SubagentStart | `subagent-start.js` | `CONV_LANG`, `PLAN_LANG`, `VERBOSE_PROMPT` (parent session's flag) | A subagent starts with an empty context |
| UserPromptSubmit + PostToolUse | `conv-lang-reinject.js` | `CONV_LANG` once per 10 tool calls, plus a correction right after an English reply (`japanese` only); PM instructions + QCD-KPI block (PM role) once, on the first prompt or tool use after a compaction | Long autonomous tool runs (below) |

PM instructions are the duties of `skills/_shared/pm-supervisor-duties.md` for the session's PM role (`hooks/lib/pm-instructions/`); the QCD-KPI block follows them in a PM session only ([qcd-kpi.md](qcd-kpi.md#injection)).
User instructions (#2774) ride SessionStart and PostCompact only, so no event carries any content twice.
In a PM session the whole SessionStart / PostCompact output stays within 8192 bytes (`hooks/lib/hook-output-budget.js`, #3056): the fixed lines, then the PM block's minimal form, then user instructions up to 4096 bytes, then the rest of the PM block; a cut PM block ends with a pointer to `bin/pm-instructions`. Any other session's output is unchanged.

`isPlanning()` lives in `hooks/lib/planning-phase.js` (any of `clarify_intent`/`outline`/`detail`
not complete or skipped; fails open to false) and is shared by `lang-inject.js` and
`post-compact.js`.

### Autonomous-run re-injection (`conv-lang-reinject.js`)

Between human prompts the per-turn injection never fires, and drift concentrates there; a PM
session's duties and QCD-KPI block fade the same way. The hook only names its payloads; the output
is built by `hooks/lib/periodic-reinject.js` on the directive ledger `hooks/lib/directive-ledger.js` (#3280).
Each payload is `{name, active(sid), render(sid)}`:
- `conv-lang`: active when `getConvLangInjection()` is not null (a noop policy — english/any/unset — is inactive).
- `pm` (`once`): active when `resolveRole()` gives the `pm` role (read from the session's own state, no spawn);
  renders the same PM instructions + QCD-KPI block as SessionStart and PostCompact. It never rides the
  periodic output (#3056): PostCompact and a `source=compact` SessionStart arm it (`armOnce`, the
  sidecar's `pendingOnce`), and the next PostToolUse or UserPromptSubmit emits it once, in case the
  compaction-time injection did not reach the model. Duties over one part go whole into the
  continuation queue; `render` then gives `false`, which drops the pending name with no output.
- `pm-cont` (`queue`, #3056 p3): owns its store; every PostToolUse or UserPromptSubmit that the ledger
  settles emits its next queued chunk, after the other payloads' text.

#### Directive ledger

The ledger is one per-session sidecar (`conv-lang-reinject.json` via `hooks/lib/control-sidecar.js`'s
`updateSidecar`, under a file lock; the hook and sidecar names are kept from #2731). It holds a tool-call
`count`, an `epoch`, the last 32 tool calls keyed by `tool_use_id` (`due`, `periodic`, `correction`,
`emitted`), the last judged text block (`judged`) and `pendingOnce`:
- Every hook of one tool call decides that call once: the first to arrive counts it, and every later
  hook reads the same verdict, so parallel tool calls never lose an increment.
- The 10th call since the last reset is `due` (`INTERVAL_CALLS = 10`). Only the reinject hook emits the
  periodic record; it then sets `count` to 0 and advances `epoch`. A due call decided under an older
  `epoch` emits nothing, so two parallel due calls yield one record.
- UserPromptSubmit (`lang-inject.js` already injected this turn), SessionStart (`resetCount`) and
  PostCompact / a `source=compact` SessionStart (`armOnce`, which also arms the `once` payloads) reset
  `count` and advance `epoch`; every write keeps `pendingOnce`. An old `{baselineBytes}` sidecar reads as count 0.
- Subagent calls are neither counted nor judged. No active payload, a held lock (1000 ms for the reinject)
  and any error yield `{}`; a failed write changes nothing, so the next
  call is still due.

The interval of 10 calls (not an environment variable) comes from the transcript analysis recorded in
#3280: it keeps runs short of the call counts where drift appeared without a reinject. Counting calls
replaces the 128 KB transcript-growth rule, which drifted with tool output size. One record is about
120 tokens.

#### PostToolUse additionalContext

Hooks that write PostToolUse `additionalContext` (`progress-nudge`, `workflow-mark`, `workflow-run-tests`,
`show-plan-link`, `supervisor-trigger`, `postuse-native-worktree-record`) wrap it with `withConvLangForToolCall`
(`hooks/lib/conv-lang-tool-call.js`):
- On a main-session PostToolUse the wrapper adds no directive; the periodic reinject, UserPromptSubmit and
  the English-reply correction deliver it.
- A subagent call, a call without `tool_use_id`, a malformed `session_id` and any non-PostToolUse input get
  the directive every time, because the periodic reinject never reaches them.
- On a main-session PostToolUse the wrapper adds none even when the ledger module fails to load; the
  reinject depends on the same module.
- Reason: a per-call prefix fired several times more often than designed; the post-merge measurements are
  recorded in #3280.

#### English-reply correction

With `CONV_LANG=japanese` only (`JAPANESE_ONLY` in `hooks/lib/english-reply-detect.js`), the first hook of
a main-session PostToolUse reads the transcript tail (150 ms budget) for the latest main text block. If
it is English prose — no CJK, and a sentence of 4+ Latin words with 2+ function words after code, paths
and quotes are stripped — the reinject emits `[conv-lang correction] ...` followed by the directive. The
rule favours precision: identifier-heavy Japanese, short English lines and code-only blocks are not
flagged. Each block is judged once (`judged`); a correction does not reset `count`, and one that was not
emitted moves to the next tool call. Reason: one English block makes the next one much more likely to be
English (#3280).

`VERBOSE_PROMPT` is deliberately not injected per turn: it is long, and SessionStart, PostCompact
and SubagentStart already cover every point where the context is replaced.

## User-local instruction file

`user-instructions.md` at the agents checkout root (next to `.env` and `CLAUDE.local.md`;
gitignored) holds free-form per-user instructions. `hooks/lib/user-instructions.js` injects it
under a `[user-instructions]` header line at SessionStart and PostCompact only — not per turn and
not into subagents (#2774 tracks static auto-inject and SubagentStart).

- Setup mirrors `.env` / `.env.example`: copy the tracked template `user-instructions.example.md`
  to `user-instructions.md` and write the instructions below its comments.
- HTML comments (`<!-- ... -->`) are stripped on the whole text before anything else, so the
  template's explanation never reaches the model; an unclosed `<!--` runs to the end of the file.
- Cap: 4096 bytes after comment stripping, cut on a UTF-8 character boundary, followed by
  `[user-instructions truncated at 4096 bytes]` when cut.
- A missing, unreadable, or blank-after-stripping file injects nothing, so an untouched copy of
  the template injects nothing.
- It is not documented in `.env.example`: it is a file, not an environment variable, so it does
  not fit the one-block-per-variable form of `rules/docs/env-example.md`.

## systemMessage contract

A hook's `systemMessage` is shown to the user verbatim and never passes through the model, so it
cannot follow `CONV_LANG`. Every systemMessage line therefore carries language-neutral facts only:
it starts with a bracketed tag (`[<stage>]`, `[pr-created]`, …), and after the tag only
identifiers, paths, URLs, numbers, enum values, sentinels, command strings, and `key=value` pairs
(lowercase-and-hyphen keys) may follow — no English sentences and no natural-language labels such
as `Plan file:` or `Staged files:`. Explanations move to the model-facing channel (block `reason`
or `additionalContext`), and the model relays them in `CONV_LANG`. A block `reason` is wrapped once by
`withConvLang` (`hooks/lib/conv-lang.js`), which always prefixes; a PostToolUse `additionalContext` is wrapped
by `withConvLangForToolCall` (see PostToolUse additionalContext above).
Facts the user needs at a PreToolUse approval dialog (stage, path, URL) stay in the systemMessage.
