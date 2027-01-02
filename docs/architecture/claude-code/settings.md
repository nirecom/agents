# settings.json Design

**Allow rules** — `permissions.allow` keeps only the `.env.example`-family Read/Grep entries
(`.env` itself is denied) and the write-capable commands the workflow issues (`git add`,
`git commit`, `git push`, workflow sentinels, …). External read-only Bash commands (git/gh
reads, filesystem reads) are no longer spelled here: `bash-guard.js` allows them by class —
see "External read-only allow in bash-guard" below.

**Deny rules** — five categories (wildcard prefix `*` to catch compound commands):

| Category | Target |
|:---|:---|
| Environment files | `.env`, `.env.*` |
| Destructive commands | Force push, hard reset, deletion |
| Credentials | SSH, GPG, AWS, Azure, gh, git, Docker, kube, npm, PyPI, gem, netrc, pgpass, MySQL, curl, Maven, Gradle, Terraform |
| Direct dotfile editing | Home directory dotfiles |
| Unused VS Code MCP tools | `getOpenEditors`, `getTerminalCommands`: no skill needs them, and their permission prompt stalls a session |

See `docs/security-policy.md` for the full pattern list.

**Hook format**: Nested format — `matcher` + `hooks` array. Timeout in seconds.
How Claude Code applies the `timeout`, and the PreToolUse decision time limit under it: [settings/hook-timeout.md](settings/hook-timeout.md).

```json
{ "matcher": "Edit|Write", "hooks": [{ "type": "command", "command": "node .../hook.js", "timeout": 5 }] }
```

**Hooks**: the full per-hook behavior contracts live in [settings/hooks.md](settings/hooks.md) — PreToolUse guards (outbound + credential/dotenv scanning, `workflow-gate.js`, `bash-guard.js`, `enforce-worktree.js`, `rtk-rewrite.js`, cross-platform and forge-target checks, and the plan-approval Skill gate `gate-plan-skill-advance.js` registered on matcher `Skill`), PostToolUse marks and language backstops (`workflow-mark.js`, `workflow-run-tests.js`, plan/notes language checkers), Stop guards (`stop-ranked-blockers.js`, `stop-confirm-plan-guard.js`, `stop-premature-stop-guard.js`), and the SessionStart / UserPromptSubmit injectors. See that file for matchers, fail-open/closed semantics, and marker-bypass behavior.

**Permission glob matching**: Permissions are matched against the entire command string.
`&&` does not split into subcommands, so `Bash(git commit *)` does not match
`cd /path && git commit -m msg` (starts with `cd`). MUST-trigger deny rules are anchored to
the START of a real git-invocation form — bare `git`, `git -C *`, `git -c *`,
`git --no-pager` (#2280: a leading `*`, e.g. `*git commit --amend*`, matched the substring
ANYWHERE in the string and false-positived on a sentinel that only NARRATED a force push,
auto-denying it). The OPTIONAL rm/find/sudo/docker/aws family keeps its leading `*` on
purpose — a `sudo`/`env`/`xargs` prefix breaks the first-token guarantee anchoring depends on.
Anchoring means a `cd /path && git commit --amend -m x` compound is deliberately NOT caught
at this settings.json level — no anchored rule spans the `cd &&` prefix. That shape's real
defense is `bash-guard.js`, which issues an unconditional deny for any compound form containing `&&`/`;`/`|`/backtick/`$(…)`/redirect/leading-env-prefix — the forbidden-literal check fires before the
permission engine ever evaluates the command string. Only interactive approval ("Yes, don't ask
again") saves individual rules for a given pattern.
A glob `*` spans spaces and also matches the empty string, so a rule cannot say "this token is
a flag": `git push *-f*` denied every push whose branch name held `-f` (#2617). Any judgment
that depends on argument position belongs in a hook (`bash-guard`'s git-deviant detector);
settings.json keeps only floor rows whose match is position-safe.

**Self-script allow in bash-guard**: agents' own commands bypass the permission prompt via
`bash-guard.js`'s allow path — no generated `permissions.allow` spellings needed.

- Dataflow: `install/settings-allow-commands.txt` (command paths, one per line) + `install/path-exposed-commands.txt` (PATH-shim basenames) → `hooks/lib/allow-command-list.js` (loads + validates both lists) → `hooks/bash-guard/allow.js` `matchSelfScript()` (IR-normalizes the incoming command and compares) → verdict `allow` → `hooks/bash-guard.js` emits `{hookSpecificOutput:{hookEventName:"PreToolUse", permissionDecision:"allow", permissionDecisionReason:"bash-guard BG-ALLOW-*"}}`.
- IR normalization strips `$AGENTS_MAIN_ROOT/` and `${AGENTS_MAIN_ROOT}/` prefixes and resolves absolute paths (POSIX, Windows, and MSYS drive-letter forms) into either the agents root or a linked worktree of it. A repo-relative path is accepted only when `tool_input.cwd` (falling back to `input.cwd`) is such a checkout root. When `cwd` is absent, not a string, or not absolute, repo-relative forms are NOT allowed — the command falls through to `passThrough` (fail-open toward the permission prompt, never toward allow).
- Checkout identity (`hooks/lib/checkout-identity.js`) is the git common dir: the agents root and every linked worktree share it, so a directory counts as "ours" only when its `.git` resolves to that same common dir. The same module backs the run_tests provenance check.
- Only one plain command is allowed: no separator, redirect, substitution, group, heredoc, env prefix, or newline (the parser folds a newline into whitespace, so `script\nother` would otherwise read as one command).
- One exception to the separator rule: a single-quoted `bash -c '<body>'` is re-judged once. The body must be one such plain command, optionally behind exactly `cd <checkout root> &&` (`$AGENTS_MAIN_ROOT`, the agents root, or a linked worktree root). Nesting, other separators, and double-quoted bodies are not re-judged; the outer `&&` inside the quotes is invisible to the deny layer, so the body alone decides allow vs no match.
- Why no static `permissions.allow` spellings: PR #2451 temporarily wrote 206 literal spellings back into `settings.json` to stop a prompt-on-every-command regression; #2265 moved those spellings into the classifier above and removed the static rules.
- Hook allow does not override `permissions.deny` or `permissions.ask` rules. Claude Code evaluates those rules regardless of what a PreToolUse hook returns.
- `install/settings-allow-commands.txt` entries must be plain repo-relative paths — no `..`, leading slash, drive letter, backslash, glob, or shell metacharacter.
- Prompt assets that invoke an SSOT-listed command keep `bash` or `node` in execution position with the entry path in argument position (`bash "$AGENTS_MAIN_ROOT/bin/foo"`); a citation that only names where the file lives uses the bare repo-relative form (`bin/foo`). The prefix distinguishes invocation from citation without requiring a vocabulary of surrounding prose labels.
- `bin/test-lanes-status.sh` is admitted because it is read-only: it lists lane holders and never reclaims a lane or creates `slots/` ([test-host-lanes.md](test-host-lanes.md)).
- `skills/run-tests/scripts/probe-calibration.sh` (read-only, every /run-tests; only when it decides to ask does it run the calibrator's `--dry-run` for the estimate, which measures and writes nothing) and `mark-calibration-asked.sh` (fixed single effect: appends to the session marker before the dialog) are admitted; their sibling `answer-calibration.sh` is deliberately not allowlisted (it can open the calibration gate).
- `bin/find-tests-for-source.sh` stays admitted although it now writes state: its writes are confined to the run-all cache directory (corpus cache entries and lane leases), never the repository, and no argument widens that scope ([test-host-lanes.md](test-host-lanes.md) §3 "Write scope").
- Not admitted to `install/settings-allow-commands.txt` (deliberate exclusions): `run-with-timeout` wrappers are not repo scripts and are excluded; gh writes are excluded; git state-changing commands are excluded; hook bodies are excluded (not issued through the permission engine); worker dispatchers are excluded (state-changing work hides behind arguments).
- `install/assemble-settings.js` is the only writer of the deployed `settings.json`; treat a second writer as a bug.

**External read-only allow in bash-guard** (#2403): a glob in `permissions.allow` cannot tell
`git branch` from `git branch -D x`, nor `rg x` from `rg --pre sh x`, so read-only commands are
allowed by a positive argv judge instead of a spelling.

- SSOT: `install/readonly-command-classes.json` (loaded by `hooks/lib/readonly-command-classes.js`)
  lists the class of each command name — `delegate` (`git` → `git-pure-read`, `gh` → `gh-read`)
  or `generic` (a syntax adapter from `hooks/lib/readonly-syntax-adapters.js` plus the entry's
  `denyFlags`). `hooks/bash-guard/readonly-class.js` applies it after `matchSelfScript()`.
  Reason codes: `BG-ALLOW-READONLY-GIT` / `BG-ALLOW-READONLY-GH` / `BG-ALLOW-READONLY-GENERIC`.
- Hook allow does not override `permissions.deny` or `permissions.ask`, same as the self-script allow.
- Only one plain command: no separator, redirect, substitution, group, heredoc, env prefix,
  path-qualified or `.exe` command word, `builtin` wrapper, or `command` used as a wrapper
  (`command -v` / `-V` lookups are a generic class of their own). Any argv that touches a
  credential or dotenv path (`hooks/lib/credential-check.js`, `hooks/lib/dotenv-check.js`) never
  allows, whichever class matched. Neither does an argument the shell would expand or redirect
  (unquoted glob/brace, unquoted `<` or `>` even without spaces, as in `a>b`, and `$`, backtick
  or backslash outside single quotes) nor a query/fragment-suffixed or
  percent-encoded spelling of such a path. A malformed data file fails closed to "no class".
- Newline guard: a `\n` or `\r` anywhere in the command skips the whole allow path — the
  self-script allow included — because the IR does not split on newlines (#1253).
- git (`hooks/lib/bash-write-patterns/git-read-ir.js`): only pure-read subcommands; side-effect
  reads (`fetch`, `difftool`, `help`, `archive`, `ls-remote`, `verify-*`, …) prompt. Global
  options are an allowlist (`-C`, `--git-dir`, `--work-tree`, `--no-pager`, …); `-c` /
  `--config-env` / `--exec-path` / `-p` never allow. Exec-capable options are rejected by
  unique-prefix match (`--ext-diff`, `--textconv`, `--filters`, `--output`,
  `--open-files-in-pager`, `--show-signature`, `--help`, `grep -O`) along with `%G*` / `%(signature`
  format placeholders. Accepted residual: config-driven launches the argv cannot see
  (`core.pager`, `core.fsmonitor`, repository `diff.external`) — the permission prompt never
  guarded those either.
- gh (`hooks/lib/bash-write-patterns/gh-read.js`): a subcommand allowlist of list/view/status/
  diff/checks reads, `-R`/`--repo OWNER/REPO` only (attached/clustered `-R` refused), no `--web`/`-w`, and `gh api` only when
  `hooks/lib/gh-api-argv.js` finds no write method, payload flag, method-override header or
  unknown flag. `--hostname` rejects at any position: a non-default host is a different forge;
  every repo selector (`-R`/`--repo` and the `repo view` positional) is restricted to the GitHub
  OWNER/REPO charset, so host-qualified `HOST/OWNER/REPO` and scp `git@HOST:OWNER/REPO` are refused
  for the same reason.
- Interlock: while the early-write gate blocks, deny/notify/self-script stay quiet but a
  read-only allow still speaks — only when deny and notify find nothing (see
  [settings/hooks.md](settings/hooks.md)). The git-deviant deny also still speaks, since
  silencing it would hand `git push origin +main` to the `git push origin *` allow row.

**Known limitations**:
- TL3 verification gap: `tests/hooks/TL3-hook-bash-guard-envelope.sh` (gated by `RUN_TL3=on`) probes
  three claims about bash-guard's live behavior — (a) that `systemMessage` / `additionalContext` reach
  the model, (b) how the four PreToolUse envelopes act in the permission engine, and (c) that a
  companion hook's `{decision:"block"}` prevails over bash-guard's `permissionDecision:"allow"`.
  For (b), #2676 gate 1 measured that the legacy `{decision:"approve"}` is NOT the same as a silent
  exit 0: approve and `permissionDecision:"allow"` both skip the prompt, while `{}` and no output
  leave it (a refusal under `claude -p`). So a hook that means "no decision" must print nothing or
  `{}`, never approve ([settings/hook-timeout.md](settings/hook-timeout.md)). Research finding
  `[hook-allow-respects-rules]` covers settings.json deny/ask priority over a hook allow; hook-to-hook
  composition is not documented by the product. `RUN_TL3=off` (the default in `.env`) skips the
  live-environment probes; a developer setting `RUN_TL3=on` activates them.
- PreToolUse hook on Edit|Write bypasses the "Ask before edits" dialog (hook success =
  permission granted). Delegate Edit|Write scanning to the pre-commit hook.
- Hook format must be nested. Flat format (matcher/command/timeout at the same level) causes
  the entire settings.json to be skipped.
- VSCode's "Ask before edits" mode covers Edit/Write only — Bash commands do not trigger
  the ask dialog.
- Hot-reloading of settings.json hook changes is unreliable. Restart Claude Code after changes.
- `bash-guard` judges `Bash` only, also inside the merged allow-deny hook (see [settings/bash-guard.md](settings/bash-guard.md)) — a compound command issued through
  `runInTerminal` / `runCommands` (VS Code-integrated terminal tools) never reaches it and
  is not otherwise denied. Parsing pwsh with a bash-syntax parser is worse than not parsing
  it at all (backtick = continuation not command-substitution, `{ }` = script block not
  grouping, `$env:` = a different variable form), so covering those tools is deliberately
  out of scope rather than attempted with a parser that would misjudge them. This is a known
  gap, tracked for a follow-up issue rather than closed here.

## AWS Permission Posture

Claude Code operates with read-only AWS access during scan skills. Recommended IAM grants:
- `ec2:Describe*`, `s3:ListAllMyBuckets`, `s3:ListBucket`, `s3:GetBucketAcl`, `s3:GetBucketPolicyStatus`
- `iam:List*`, `iam:Get*` (not Create/Put/Attach/Delete)
- `ce:GetCostAndUsage`, `ce:GetCostForecast`
- `ecs:List*`, `ecs:Describe*`, `lambda:List*`, `lambda:Get*`
- `elasticloadbalancing:Describe*`, `apigateway:GET`, `apigatewayv2:GET`, `cloudfront:List*`, `cloudfront:Get*`
- `cloudtrail:Describe*`, `cloudtrail:Get*`, `guardduty:List*`, `guardduty:Get*`, `config:Describe*`, `securityhub:Describe*`
- Explicit deny: `*:Delete*`, `*:Remove*`, `*:Terminate*`, `*:Put*`

`settings.json` deny/ask rules are defense-in-depth. Server-side IAM is the authoritative layer.
IAM policy setup is tracked in `docs/todo.md`.
