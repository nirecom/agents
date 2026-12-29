---
name: review-code-security
description: Codex-primary security review of implemented code across three axes; security-scanner fallback.
model: sonnet
---

Verify that the plan's security goals hold in the implemented code, via Codex through the shared review loop (2 rounds in total: fix concerns and re-run).

## When to Use

Use when the implementation touches external input, secrets handling, or third-party integrations.

## Rules

- Report each finding with file/location, pattern category, and recommended fix.
- Note context for potential false positives (test fixtures, comments, examples).
- Sibling sweep: enumerate class members (functions, logic, patterns) the change touches.
  - Flag siblings as MUST / OPTIONAL / NA for same treatment.

## Procedure

RCS-1. Resolve `<PLANS_DIR>` via `skills/_shared/resolve-plans-dir.md`.

RCS-2. Run the review loop:
- Invoke `"$AGENTS_MAIN_ROOT/skills/review-code-security/scripts/run-codex-review-loop.sh"` (Bash), exporting `AGENTS_MAIN_ROOT`, `SESSION_ID`, `PLANS_DIR`.
- Pass `CTX_SURVEY_CODE`, `CTX_SURVEY_HISTORY` when available.
- Never set `CTX_CONCERNS_LOG`.
- `<CONTROL_DIR>` = `node "$AGENTS_MAIN_ROOT/bin/workflow-control-dir" --session <session-id>`.
- After each wrapper run, follow the ACTION and NEXT_HINT of the next-action CLI:
  - `node "$AGENTS_MAIN_ROOT/bin/codex-review-loop-next-action" --format security-code --stage review-code-security --exit <rc> --control-dir <CONTROL_DIR>`
- On exit 3, put these keys in the JSON prompt of each `FALLBACK_GROUP`'s `security-scanner`:
  - its `context` key: the `FALLBACK_INPUT` path of that `FALLBACK_GROUP`.
  - its `dispatch_directive` key: the canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section.
  - its `boundary_version_echo` key: `true`.
  - its `approved_plans` key: the array of output lines of `node "$AGENTS_MAIN_ROOT/bin/approved-plan-paths" --session <session-id>`.
  - On a non-zero exit of `approved-plan-paths`, HALT and report its stderr.

RCS-3. Triage per `skills/_shared/priority-hierarchy.md`:
- Reject a concern only when it directly contradicts a decision settled in the approved intent.md / outline.md / detail.md, or fails the adoption conditions.
- The settled decisions include the merged Accepted Tradeoffs file `bin/resolve-accepted-tradeoffs-file` builds (in fallback, the path passed in the prompt).
- Cite the governing decision or the unmet condition.
- Never reject because the code does not address the topic.
- Record each rejected concern:
  - `bash "$AGENTS_MAIN_ROOT/bin/concern-ledger" reject --plans-dir <PLANS_DIR> --session-id <session-id> --format review-security-shared --id C<N> --reason "<reason>"`
  - `<reason>` is `<cited decision>` or `fails adoption condition: <why>`.
- When a HIGH reject exits 4, ask AskUserQuestion (`metadata.source=codex-review-loop.high-reject`).
  - On approval, emit `WORKFLOW_HIGH_REJECT_ACCEPTED`.
- For a fixed HIGH, use `bin/concern-ledger-confirm-fixed`, never reject.
- Per `skills/_shared/glossary-drift-check.md`, count a concern holding `[glossary-drift ` as unresolved whatever `concern-ledger reject` returns.
- Run that file's `--record` check with `--step review_security`.

## Completion

- Run `bash "$AGENTS_MAIN_ROOT/skills/review-code-security/scripts/run-quality-gates.sh"`.
  - A non-zero gate is only a warning.
- Append `(N gates NOT FOUND)` to the report when any `## <gate>: NOT FOUND` line appears.
- Report findings: no RISK items on APPROVED, a summary of mitigations on NEEDS_REVISION.
- When APPROVED or all concerns are rejected, and the next-action ACTION was not `blocked`, run as a standalone Bash call: `echo "<<WORKFLOW_MARK_STEP_review_security_complete>>"`.

## Patterns by Axis

Scope every axis by the `## Threat boundary` section of `skills/_shared/review-criteria.md`.
Write a threat outside it, or with no input path, as a `[NOT-CONCERN]` line.

### Axis 1: Information Leakage

Look for context-dependent leaks.
The commit-time scan already covers hard secrets and hidden Unicode (`docs/scan-outbound.md`).

| Pattern | What to look for | Risk |
|---|---|---|
| Generic secret hardcoded | `(?i)(secret\|password\|token)\s*=\s*["'][^"']{8,}["']` in source | Leaked credential |
| Logging sensitive data | `log.*password`, `print.*token`, stack traces with secrets | Exposure via logs |
| `.env` not gitignored | `.env` absent from `.gitignore` | Secret leak on push |
| Temp files with secrets | Scripts writing secrets to `/tmp/` or similar | Filesystem exposure |

### Axis 2: Third-Party Access

| Pattern | What to look for | Risk |
|---|---|---|
| Unpinned dependency | `"latest"` in package.json, bare package name in requirements.txt | Supply chain (LLM03) |
| Unvalidated LLM/MCP output | Agent output used directly in `eval`, shell call, or DB query | Prompt injection → RCE |
| Excessive MCP permissions | Tool requesting file system / network beyond task scope | MCP03 |
| Tool Poisoning | MCP tool descriptions containing instruction overrides (`ignore previous`, system commands) | MCP04 |
| Rug Pull | MCP server from a publisher that is not trusted and auditable (behavior may change after approval) | MCP09 |
| Return Value Injection | Tool return value fed directly into a prompt or `eval` without validation | MCP05 / LLM01 |

### Axis 3: External Access

| Pattern | Regex hint | CWE |
|---|---|---|
| Shell injection | `eval.*\$`, unquoted `$VAR` in command position | CWE-78 |
| Path traversal | `../` combined with user-controlled variable | CWE-22 |
| SQL injection | String concatenation in SQL (`"SELECT " + var`) | CWE-89 |
| Open redirect | Redirect to URL from user input without allowlist | CWE-601 |
| XSS | Unsanitized user input rendered as HTML | CWE-79 |
| Instruction override in input | Untrusted input containing `ignore previous`, `you are now`, `system:` forwarded to LLM as context | LLM01 |
| Base64 obfuscation | Base64 string from untrusted input decoded and passed to LLM/shell | LLM01 |
