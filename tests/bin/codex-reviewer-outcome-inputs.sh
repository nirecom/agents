#!/usr/bin/env bash
# tests/bin/codex-reviewer-outcome-inputs.sh — unreadable prompt files, confirm-fixed, a leftover CODEX_MCP_FS=off (#2929 Steps 22-25).
# Tests: bin/lib/codex-reviewer.sh
# Tags: scope:issue-specific, codex, review, mcp, TL2
#
# TL3 gap (what this test does NOT catch):
# - the stage skills acting on the confirm-fixed exit 3
# Closest-to-action mitigation: none — no bin/check-verification-gate.sh category covers codex; TL3-codex-reviewer-mcp-fs.sh runs a real one.
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh"
CXF_TMP="$(make_tmp)"
readonly CXF_TMP
trap 'cxf_make_readable "$CXF_TMP/locked.md" 2>/dev/null; cd / 2>/dev/null; rm -rf "$CXF_TMP"' EXIT
harness_isolate "$CXF_TMP/iso"
# shellcheck source=tests/lib/codex-reviewer-fixture.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture.sh"
cxf_isolate
# shellcheck source=tests/lib/codex-reviewer-fixture/callers.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture/callers.sh"
cd "$CXF_REPO" || exit 1
# shellcheck source=tests/lib/codex-reviewer-fixture/loop.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture/loop.sh"

case_begin "an-unreadable-prompt-file-stops-before-codex" "bin/lib/codex-reviewer.sh"
LOCKED="$CXF_TMP/locked.md"
printf '# Plan\n\nlocked body\n' > "$LOCKED"
if cxf_make_unreadable "$LOCKED"; then
    # caller | option | extra args before the option
    while IFS='|' read -r who opt extra; do
        cxf_reset "$CXF_LOG_DIR"
        # shellcheck disable=SC2086 # the row holds separate literal words
        cxf_run "$who" "$CXF_REPO" $extra "$opt" "$LOCKED"
        ck_has "$who $opt: FAILED names the option" "## Codex Review: FAILED — unreadable $opt input:" "$CXF_OUT"
        ck_lacks "$who $opt: it is not PERFORMED" "PERFORMED" "$CXF_OUT"
        ck "$who $opt: codex is not started" 0 "$(cxf_calls "$CXF_LOG_DIR")"
    done <<'ROWS'
plan|--input|
plan|--context|
plan|--ledger|--round 2
code|--context|
ROWS
    cxf_make_readable "$LOCKED"
else
    skip "this user can read a file whose permission is denied"
fi
case_end

case_begin "a-missing-or-empty-context-is-left-out" "bin/lib/codex-reviewer.sh"
: > "$CXF_TMP/empty.md"
while IFS='|' read -r who file; do
    cxf_reset "$CXF_LOG_DIR"
    cxf_run "$who" "$CXF_REPO" --context "$CXF_TMP/$file"
    ck_has "$who with $file: PERFORMED" "## Codex Review: PERFORMED" "$CXF_OUT"
    ck "$who with $file: codex ran" 1 "$(cxf_calls "$CXF_LOG_DIR")"
done <<'ROWS'
plan|never-written.md
plan|empty.md
code|never-written.md
code|empty.md
ROWS
case_end

case_begin "an-unusable-confirmation-changes-no-ledger" "bin/lib/codex-reviewer.sh"
cxf_seed_concern
BEFORE="$(cxf_digest "$CXF_LEDGER")"
mkdir -p sub
# name | CXF_MCP | CXF_STDERR | CXF_REPLY | exit | ledger | path named on stderr | CXF_MODELS | directory it runs in
while IFS='|' read -r name mcp shape reply rc ledger named models cwd; do
    cxf_reset "$CXF_LOG_DIR"
    printf 'x\n' > gone.txt
    export CXF_MCP="$mcp" CXF_STDERR="$shape" CXF_REPLY="$reply" CXF_MODELS="$models"
    cxf_run confirm "$CXF_REPO${cwd:+/$cwd}"
    ck "confirm, $name: exit" "$rc" "$CXF_STATUS"
    AFTER="$(cxf_digest "$CXF_LEDGER")"
    if [ "$AFTER" = "$BEFORE" ]; then STATE=same; else STATE=changed; fi
    ck "confirm, $name: the ledger" "$ledger" "$STATE"
    if [ -e "$CXF_JOURNAL" ]; then STATE=changed; else STATE=same; fi
    ck "confirm, $name: the concern journal" "$ledger" "$STATE"
    ck "confirm, $name: the reviews codex ran" "$([ "$models" = fail ] && echo 0 || echo 1)" "$(cxf_calls "$CXF_LOG_DIR")"
    [ -z "$named" ] || ck_has "confirm, $name: stderr names the path" "$named" "$CXF_ERR"
done <<'ROWS'
a usable reply|ok|measured|C1: RESOLVED fixed|0|changed||
approval refused|approval|measured|C1: RESOLVED fixed|3|same||
transport closed|closed|measured|C1: RESOLVED fixed|3|same||
failed then completed|closed ok|measured|C1: RESOLVED fixed|3|same||
empty stderr||empty|C1: RESOLVED fixed|3|same||
no header|ok|no-header|C1: RESOLVED fixed|3|same||
empty reply|ok|measured||3|same||
no model list|ok|measured|C1: RESOLVED fixed|3|same||fail
a file that vanished|vanish=gone.txt|measured|C1: RESOLVED fixed|3|same|gone.txt|
a file that vanished, run from a subdirectory|vanish=gone.txt|measured|C1: RESOLVED fixed|3|same|gone.txt||sub
a file too large to read|large=a.txt|measured|C1: RESOLVED fixed|3|same|a.txt|
a binary file|binary=a.txt|measured|C1: RESOLVED fixed|3|same|a.txt|
a vanished file beside an absent one|missing=guess.txt vanish=gone.txt|measured|C1: RESOLVED fixed|3|same|gone.txt|
only an absent path|missing=guess.txt|measured|C1: RESOLVED fixed|0|changed|guess.txt|
only a file met during a search|search-large=a.txt|measured|C1: RESOLVED fixed|0|changed|a.txt|
a miss that was read later|missing=README.md read=README.md|measured|C1: RESOLVED fixed|0|changed||
ROWS
rm -f gone.txt
cxf_reset "$CXF_LOG_DIR"
export CXF_REPLY="C1: RESOLVED fixed"
cxf_run confirm "$CXF_REPO"
ck_has "confirm: the model and effort go to stderr" "## Codex Review Scope: MODEL — gpt-6.2-sol, effort high" "$CXF_ERR"
case_end

case_begin "a-leftover-codex-mcp-fs-off-changes-nothing" "bin/lib/codex-reviewer.sh"
export CODEX_MCP_FS=off
cxf_reset "$CXF_LOG_DIR"
# Run outside git: only the --repo-root given to the loop names the repo that is read and recorded.
cd "$CXF_TMP/no-git" || exit 1
cxf_loop detail-plan off-session
ck "off: the loop finishes round 1" 0 "$L_RC"
ck "off: the reviewer reads that repo" "$(cxf_real "$CXF_REPO")" "$(cxf_real "$(cxf_argv "$CXF_LOG_DIR/argv.1" config mcp_servers.fs.env.REPO_ROOT 2>/dev/null)")"
ck "off: the round is counted" 1 "$(cxf_rounds off-session detail-plan)"
ck_has "off: the reviewed version is recorded" "refs/agents-review/off-session/detail-plan" "$(cxf_records off-session)"
unset CODEX_MCP_FS
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
