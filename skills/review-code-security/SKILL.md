---
name: review-code-security
description: Codex-primary security review of implemented code across three axes; security-scanner fallback.
model: sonnet
---

Scan implemented code for security anti-patterns across the same three axes as `/review-plan-security`, via Codex through the shared review loop (round-continuing under a total of 2 rounds: fix concerns and re-run). Use after implementation to verify the plan's security goals hold in the actual code.

## When to Use

Use when the implementation touches external input, secrets handling, or third-party integrations.

## Rules

- Report each finding with: file/location, pattern category, and recommended fix.
- Note context for potential false positives (test fixtures, comments, examples).
- For commit-time auto-scanning of hard secrets (AWS/LLM API keys, PEM keys, GitHub/Slack tokens, `.env` commits), see `docs/scan-outbound.md` — those are covered automatically.
- Sibling sweep: enumerate functions, logic, or patterns the change touches that belong to a class; flag siblings as MUST / OPTIONAL / NA for same treatment.

## Procedure

RCS-1. Resolve `<PLANS_DIR>` via `skills/_shared/resolve-plans-dir.md`.
RCS-2. Invoke `"$AGENTS_MAIN_ROOT/skills/review-code-security/scripts/run-codex-review-loop.sh"` (Bash), exporting `AGENTS_MAIN_ROOT`, `SESSION_ID`, `PLANS_DIR`. Pass `CTX_SURVEY_CODE`, `CTX_SURVEY_HISTORY` when available. The wrapper auto-exports `CTX_CONCERNS_LOG` from the ledger — do not set it manually (#2185). After each wrapper run, run `node "$AGENTS_MAIN_ROOT/bin/codex-review-loop-next-action" --format security-code --stage review-code-security --exit <rc> --control-dir <CONTROL_DIR>` (`<CONTROL_DIR>` = `node "$AGENTS_MAIN_ROOT/bin/workflow-control-dir" --session <session-id>`) and follow its ACTION and NEXT_HINT; exit 3 re-runs the wrapper with the scanner reply as `--prestaged-report`.
  The security-scanner JSON prompt sets its `dispatch_directive` key to the canonical line of the `rules/shell-commands.md` Subagent Dispatch Prompts section, and its `boundary_version_echo` key to `true`.
  It sets its `approved_plans` key to the array of output lines of `node "$AGENTS_MAIN_ROOT/bin/approved-plan-paths" --session <session-id>`; on a non-zero exit, HALT and report its stderr.
RCS-3. Triage — per `skills/_shared/priority-hierarchy.md`, reject a concern only when it directly contradicts a decision already settled in the approved intent.md / outline.md / detail.md (including the merged Accepted Tradeoffs file `bin/resolve-accepted-tradeoffs-file` builds — in fallback, the path passed in the prompt). Raising a topic the code does not address is never grounds to reject; a reject must cite the specific governing decision.
For each rejected concern, record the verdict durably so it does not re-surface next round: `bash "$AGENTS_MAIN_ROOT/bin/concern-ledger" reject --plans-dir <PLANS_DIR> --session-id <session-id> --format review-security-shared --id C<N> --reason "<cited decision>"` (#2185). A HIGH reject exits 4 without the user's grant: ask AskUserQuestion (`metadata.source=codex-review-loop.high-reject`), emit `WORKFLOW_HIGH_REJECT_ACCEPTED` on approval; a fixed HIGH uses `bin/concern-ledger-confirm-fixed`, never reject (#3229).
Per `skills/_shared/glossary-drift-check.md`: count a concern whose text holds `[glossary-drift ` as unresolved whatever `concern-ledger reject` returns (never on the all-rejected path), and run its `--record` with `--step review_security`.

## Completion

Run `bash "$AGENTS_MAIN_ROOT/skills/review-code-security/scripts/run-quality-gates.sh"` — advisory lint gates only; non-zero per gate is a warning. Append `(N gates NOT FOUND)` when any `## <gate>: NOT FOUND` line appears. Report findings (APPROVED: no RISK items; NEEDS_REVISION: summarize mitigations). On the APPROVED / all-rejected path, unless the next-action ACTION was `blocked`, emit (as a standalone Bash call): `echo "<<WORKFLOW_MARK_STEP_review_security_complete>>"`.

## Patterns by Axis

Scope every axis by the `## Threat boundary` section of `skills/_shared/review-criteria.md`: a threat outside it, or with no input path, is a `[NOT-CONCERN]` marker line, not a finding.

### Axis 1: Information Leakage
*Axis scope: OWASP ASVS V8 (Data Protection), V6 (Stored Cryptography)*

**Automated coverage**: AWS/LLM API keys, PEM private keys, GitHub/Slack tokens, and `.env` file commits are auto-detected by `scan-outbound.sh` at pre-commit. Source integrity is also covered: zero-width chars (U+200B/C/D, U+FEFF) and Bidi override chars (U+202D/E, U+2066–2069) are detected as `[zero-width]` / `[bidi-override]` (Trojan Source, CVE-2021-42574). This axis focuses on context-dependent leaks automation cannot catch.

| Pattern | What to look for | Risk |
|---|---|---|
| Generic secret hardcoded | `(?i)(secret\|password\|token)\s*=\s*["'][^"']{8,}["']` in source | Leaked credential |
| Logging sensitive data | `log.*password`, `print.*token`, stack traces with secrets | Exposure via logs |
| `.env` not gitignored | `.env` absent from `.gitignore` | Secret leak on push |
| Temp files with secrets | Scripts writing secrets to `/tmp/` or similar | Filesystem exposure |

### Axis 2: Third-Party Access
*Axis scope: OWASP MCP Top 10 (MCP03 Excessive Permissions, MCP04 Tool Poisoning), LLM Top 10 (LLM03 Supply Chain)*

| Pattern | What to look for | Risk |
|---|---|---|
| Unpinned dependency | `"latest"` in package.json, bare package name in requirements.txt | Supply chain (LLM03) |
| Unvalidated LLM/MCP output | Agent output used directly in `eval`, shell call, or DB query | Prompt injection → RCE |
| Excessive MCP permissions | Tool requesting file system / network beyond task scope | MCP03 |
| Tool Poisoning | MCP tool descriptions containing instruction overrides (`ignore previous`, system commands) | MCP04 |
| Rug Pull | MCP server behavior changes after approval — use trusted, auditable publishers only | MCP09 |
| Return Value Injection | Tool return value fed directly into a prompt or `eval` without validation | MCP05 / LLM01 |

### Axis 3: External Access
*Axis scope: OWASP WSTG (Input Validation), CWE Top 25 #2 (CWE-79 XSS), #3 (CWE-89 SQL Injection)*

| Pattern | Regex hint | CWE |
|---|---|---|
| Shell injection | `eval.*\$`, unquoted `$VAR` in command position | CWE-78 |
| Path traversal | `../` combined with user-controlled variable | CWE-22 |
| SQL injection | String concatenation in SQL (`"SELECT " + var`) | CWE-89 |
| Open redirect | Redirect to URL from user input without allowlist | CWE-601 |
| XSS | Unsanitized user input rendered as HTML | CWE-79 |
| Instruction override in input | Untrusted input containing `ignore previous`, `you are now`, `system:` forwarded to LLM as context | LLM01 |
| Base64 obfuscation | Base64 string from untrusted input decoded and passed to LLM/shell | LLM01 |

## Relationship to Other Tools

- `/review-plan-security` — architecture-level checklist (run before implementation begins)
- `scan-outbound.sh` — auto-detects hard secrets and private info at pre-commit (see `docs/scan-outbound.md`)
