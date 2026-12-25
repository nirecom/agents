#!/usr/bin/env bash
# tests/agents/feat-artifact-writing-contract.sh
# Tests: agents/security-scanner.md, agents/web-researcher.md, agents/survey-code.md, agents/survey-history.md, agents/outline-planner.md, agents/detail-planner.md, agents/issue-create-survey-worker.md, agents/detail-reviewer.md, agents/outline-reviewer.md, agents/plan-security-reviewer.md, agents/test-reviewer.md, agents/supervisor.md, agents/supervisor-audit.md, agents/sweep-issues-auditor.md
# Tags: TL1, agents, static, scope:common, test-lang-exception:text-only, artifact-writing-contract, reply-return-form, pwsh-not-required
# #1301: an agent whose body declares an artifact-writing contract (it writes a report file) must
# hold the Write tool; Bash writes into PLANS_DIR are blocked from the main worktree. A
# reply-return agent declares no such contract and holds no Write. The supervisor pair writes
# through its CLI wrapper and is excluded. Text-only: agent definitions are prompts, not code.
# TL3 gap: a live subagent actually writing its artifact via Write (claude -p) is not run.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

AGENT_DEFS_DIR="$SCRIPT_CHECKOUT_ROOT/agents"
SIGNAL_ERE='artifact_dir|artifact_path|result_file|Write report|Writing the output artifact|Write tool is permitted'
REPLY_RETURN=(detail-reviewer outline-reviewer plan-security-reviewer test-reviewer security-scanner)
EXCLUDED=(supervisor supervisor-audit)
POSITIVE=(survey-code survey-history outline-planner detail-planner issue-create-survey-worker web-researcher sweep-issues-auditor)

# awc_front / awc_body <file> — the leading `---` frontmatter block, and everything after it.
awc_front() { awk 'NR==1{sub(/\r$/,""); if($0=="---"){f=1; next}} f{sub(/\r$/,""); if($0=="---") exit; print}' "$1"; }
awc_body() { awk '{sub(/\r$/,"")} NR==1 && $0=="---"{f=1; next} f && $0=="---"{f=0; next} !f{print}' "$1"; }
awc_has_signal() { awc_body "$1" | grep -qE -- "$SIGNAL_ERE"; }
awc_has_write() { awc_front "$1" | grep -qE '^tools:(.*,)?[[:space:]]*Write[[:space:]]*(,|$)'; }

# awc_violations <agents-dir> [excluded-name...] — names with the signal in the body but no Write.
awc_violations() {
    local dir="$1" f n x skip
    shift
    for f in "$dir"/*.md; do
        [[ -f "$f" ]] || continue
        n="$(basename "$f" .md)"
        skip=""
        for x in "$@"; do [[ "$x" == "$n" ]] && skip=1; done
        [[ -n "$skip" ]] && continue
        if awc_has_signal "$f" && ! awc_has_write "$f"; then printf '%s\n' "$n"; fi
    done
}

AWC_TMP="$(make_tmp)"
readonly AWC_TMP
trap 'rm -rf "$AWC_TMP"' EXIT
FIX="$AWC_TMP/agents"
mkdir -p "$FIX"
printf -- '---\nname: bad\ntools: Read, Bash\n---\nWrite the report to `artifact_dir`.\n' > "$FIX/bad.md"
printf -- '---\nname: fm-only\ndescription: mentions artifact_dir here only\ntools: Read\n---\nReturn the report as the reply.\n' > "$FIX/fm-only.md"
printf -- '---\nname: good\ntools: Read, Bash, Write\n---\nWrite report to `artifact_dir`.\n' > "$FIX/good.md"
printf -- '---\nname: body-tools\ntools: Read, WebFetch\n---\ntools: Write\nWriting the output artifact is required.\n' > "$FIX/body-tools.md"
printf -- '---\nname: result-no-write\ntools: Read, Bash\n---\nPut the verdicts at `result_file`.\n' > "$FIX/result-no-write.md"
printf -- '---\nname: wrapper\ntools: Read, Bash\n---\nThe Write tool is permitted for the verdict.\n' > "$FIX/wrapper.md"
printf -- '---\r\nname: crlf\r\ntools: Write, Read\r\n---\r\nPut the file at artifact_path.\r\n' > "$FIX/crlf.md"

case_begin "checker-verdicts-on-fixture-agents" "agents/web-researcher.md"
FIX_GOT="$(awc_violations "$FIX" wrapper | tr '\n' ' ')"
assert_eq "$FIX_GOT" "bad body-tools result-no-write "
if awc_has_signal "$FIX/fm-only.md"; then fail "a frontmatter-only artifact_dir is no body signal" "fm-only.md flagged"
else pass "a frontmatter-only artifact_dir is no body signal"; fi
if awc_has_write "$FIX/body-tools.md"; then fail "a tools: line in the body is not the frontmatter tools" "body-tools.md read as holding Write"
else pass "a tools: line in the body is not the frontmatter tools"; fi
if awc_has_write "$FIX/crlf.md" && awc_has_signal "$FIX/crlf.md"; then pass "CRLF frontmatter is read (Write first in the list)"
else fail "CRLF frontmatter is read (Write first in the list)" "crlf.md misread"; fi
WRAP_GOT="$(awc_violations "$FIX" | grep -c '^wrapper$')"
assert_eq "$WRAP_GOT" "1"
case_end

case_begin "signal-in-body-implies-write-tool" "agents/web-researcher.md"
SCANNED=0
for f in "$AGENT_DEFS_DIR"/*.md; do [[ -f "$f" ]] && SCANNED=$((SCANNED + 1)); done
if [[ "$SCANNED" -ge "${#POSITIVE[@]}" ]]; then pass "the agents dir holds the agent definitions ($SCANNED)"
else fail "the agents dir holds the agent definitions" "only $SCANNED *.md under $AGENT_DEFS_DIR"; fi
REAL_VIOL="$(awc_violations "$AGENT_DEFS_DIR" "${EXCLUDED[@]}")"
for f in "$AGENT_DEFS_DIR"/*.md; do
    n="$(basename "$f" .md)"
    if printf '%s\n' "$REAL_VIOL" | grep -qxF -- "$n"; then
        fail "$n: an artifact-writing contract comes with the Write tool" "body matches the signal, frontmatter tools lacks Write"
    fi
done
assert_eq "$REAL_VIOL" ""
case_end

case_begin "reply-return-agents-have-no-signal-and-no-write" "agents/security-scanner.md"
for n in "${REPLY_RETURN[@]}"; do
    f="$AGENT_DEFS_DIR/$n.md"
    if [[ ! -s "$f" ]]; then fail "$n: reply-return form" "$n.md missing or empty; absence not provable"; continue; fi
    if awc_has_signal "$f"; then fail "$n: body declares no artifact-writing contract" "$(awc_body "$f" | grep -oE -- "$SIGNAL_ERE" | sort -u | tr '\n' ' ')"
    else pass "$n: body declares no artifact-writing contract"; fi
    if awc_has_write "$f"; then fail "$n: frontmatter tools has no Write" "Write listed"
    else pass "$n: frontmatter tools has no Write"; fi
done
case_end

case_begin "positive-controls-match-the-signal" "agents/survey-code.md"
for n in "${POSITIVE[@]}"; do
    f="$AGENT_DEFS_DIR/$n.md"
    if [[ -f "$f" ]] && awc_has_signal "$f"; then pass "$n: body matches the artifact-writing signal"
    else fail "$n: body matches the artifact-writing signal" "no match in $n.md (the ERE would miss this agent)"; fi
done
case_end

case_begin "excluded-supervisor-pair-stays-out-of-the-scan" "agents/supervisor.md"
# The real supervisor bodies carry no signal today, so drive the exclusion on copies that do.
EXCL_FIX="$AWC_TMP/excl"
mkdir -p "$EXCL_FIX"
for n in "${EXCLUDED[@]}"; do
    if [[ ! -s "$AGENT_DEFS_DIR/$n.md" ]]; then fail "$n: excluded agent copied for the scan" "$n.md missing or empty"; continue; fi
    cp "$AGENT_DEFS_DIR/$n.md" "$EXCL_FIX/$n.md"
    printf 'Write report to `artifact_dir` through the CLI wrapper.\n' >> "$EXCL_FIX/$n.md"
    if awc_has_write "$EXCL_FIX/$n.md"; then fail "$n: frontmatter tools has no Write (premise)" "Write listed"
    else pass "$n: frontmatter tools has no Write (premise)"; fi
done
EXCL_ON="$(awc_violations "$EXCL_FIX" "${EXCLUDED[@]}" | tr '\n' ' ')"
EXCL_OFF="$(awc_violations "$EXCL_FIX" | sort | tr '\n' ' ')"
assert_eq "$EXCL_ON" ""
assert_eq "$EXCL_OFF" "supervisor supervisor-audit "
case_end

case_begin "web-researcher-writes-flat-under-artifact-dir" "agents/web-researcher.md"
WR="$AGENT_DEFS_DIR/web-researcher.md"
if awc_has_write "$WR"; then pass "web-researcher: frontmatter tools includes Write"
else fail "web-researcher: frontmatter tools includes Write" "Write not listed"; fi
# The write step: the numbered line naming the report file, plus its indented sub-bullets.
WR_LINE="$(awc_body "$WR" | awk 'f && /^[^[:space:]]/{exit} f{print; next} /^[0-9]+\..*-web-researcher\.md/ && /artifact_dir/{f=1; print}')"
if [[ -n "$WR_LINE" ]]; then pass "web-researcher: a procedure step names artifact_dir and the report file"
else fail "web-researcher: a procedure step names artifact_dir and the report file" "no such step"; fi
if printf '%s' "$WR_LINE" | grep -qE 'Write tool'; then pass "web-researcher: the report is written via the Write tool"
else fail "web-researcher: the report is written via the Write tool" "line: $WR_LINE"; fi
if printf '%s' "$WR_LINE" | grep -qF -- '<timestamp>-web-researcher.md'; then pass "web-researcher: name is <timestamp>-web-researcher.md"
else fail "web-researcher: name is <timestamp>-web-researcher.md" "line: $WR_LINE"; fi
if printf '%s' "$WR_LINE" | grep -qiE '\b(no|not|never|without)\b[^.]*subdirector'; then pass "web-researcher: no subdirectory is created"
else fail "web-researcher: no subdirectory is created" "line: $WR_LINE"; fi
if printf '%s' "$WR_LINE" | grep -qiE '\b(no|not|never|without)\b[^.]*session[ _-]?id'; then pass "web-researcher: the name carries no session id"
else fail "web-researcher: the name carries no session id" "line: $WR_LINE"; fi
case_end

case_begin "every-listed-agent-exists" "agents/survey-code.md"
for n in "${REPLY_RETURN[@]}" "${EXCLUDED[@]}" "${POSITIVE[@]}"; do
    if [[ -f "$AGENT_DEFS_DIR/$n.md" ]]; then pass "agents/$n.md exists"
    else fail "agents/$n.md exists" "a list in this test names a removed agent"; fi
done
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[[ "$FAIL" -eq 0 ]]
