#!/usr/bin/env bash
# tests/bin/codex-reviewer-outcome-usable.sh — codex runs that stay a review, and the files they list as unread (#2929 Steps 22-25).
# Tests: bin/lib/codex-reviewer.sh
# Tags: scope:common, codex, review, mcp, TL2
# lang-check: ignore -- the non-ASCII file name is the fixture under test.
#
# TL3 gap (what this test does NOT catch):
# - a real codex whose failed MCP call is written differently from the measured stderr
# - a real MCP server that refuses a file (TL3-codex-reviewer-mcp-fs.sh owns it)
# Closest-to-action mitigation: none — no bin/check-verification-gate.sh category covers codex; TL3-codex-reviewer-mcp-fs.sh runs a real one.
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh"
CXF_TMP="$(make_tmp)"
readonly CXF_TMP
trap 'cd / 2>/dev/null; rm -rf "$CXF_TMP"' EXIT
harness_isolate "$CXF_TMP/iso"
# shellcheck source=tests/lib/codex-reviewer-fixture.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture.sh"
cxf_isolate
# shellcheck source=tests/lib/codex-reviewer-fixture/callers.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture/callers.sh"
cd "$CXF_REPO" || exit 1

MODEL_LINE="## Codex Review Scope: MODEL — gpt-6.2-sol, effort high"
UNREAD="## Codex Review Scope: UNREAD — "

case_begin "a-refused-or-unavailable-read-stays-a-review" "bin/lib/codex-reviewer.sh"
# shellcheck disable=SC2016 # the backticks are the text codex prints
printf '# Plan\n\nmcp: fs/read_file (failed)\ntool call error: tool call failed for `fs/read_file`\n\nCaused by:\n    Transport closed\n' > "$CXF_TMP/quoting-plan.md"
while IFS='|' read -r name mcp who extra; do
    cxf_reset "$CXF_LOG_DIR"
    export CXF_MCP="$mcp"
    if [ -n "$extra" ]; then cxf_run "$who" "$CXF_REPO" --context "$CXF_TMP/quoting-plan.md"; else cxf_run "$who" "$CXF_REPO"; fi
    ck_has "$name ($who): PERFORMED" "## Codex Review: PERFORMED" "$CXF_OUT"
    ck_lacks "$name ($who): not FAILED" "FAILED" "$(printf '%s\n' "$CXF_OUT" | grep '^## Codex Review: ')"
    ck_has "$name ($who): the reply is shown" "$(cxf_approval "$who")" "$CXF_OUT"
    ck_has "$name ($who): the model and effort are named" "$MODEL_LINE" "$CXF_OUT"
    ck_lacks "$name ($who): nothing is listed as unread" "$UNREAD" "$CXF_OUT"
done <<'ROWS'
only -32000|refused|plan|
only -32000|refused|code|
codegraph unavailable|cg|plan|
a miss that was read later|missing=README.md read=README.md|plan|
a miss that was read later|missing=README.md read=README.md|code|
the prompt quotes a failure|ok|plan|quote
the prompt quotes a failure|ok|code|quote
ROWS
case_end

case_begin "what-could-not-be-returned-is-listed" "bin/lib/codex-reviewer.sh"
printf 'x\n' > staged.txt
printf 'x\n' > unstaged.txt
git -C "${CXF_REPO:?}" add staged.txt unstaged.txt
git -C "${CXF_REPO:?}" commit -q -m "files to delete"
git -C "${CXF_REPO:?}" rm -q staged.txt
rm unstaged.txt
# name | CXF_MCP | caller | format | what the line lists | outside: run outside git, the repo named only by --repo-root
# The outside row pairs both words, so a run that got no file list at all cannot pass it either.
while IFS='|' read -r name mcp who format want where; do
    cxf_reset "$CXF_LOG_DIR"
    mkdir -p dir
    printf 'x\n' > dir/x.txt
    printf 'x\n' > gone.txt
    printf 'x\n' > 消える.txt
    export CXF_MCP="$mcp"
    cwd="$CXF_REPO" args=()
    [ -z "$format" ] || args+=(--format "$format")
    [ -z "$where" ] || { cwd="$CXF_TMP/no-git"; args+=(--repo-root "$CXF_REPO"); }
    cxf_run "$who" "$cwd" ${args[@]+"${args[@]}"}
    ck "$name ($who${format:+ $format}): the line" "$UNREAD$want" "$(printf '%s\n' "$CXF_OUT" | grep -F "$UNREAD")"
    ck "$name ($who${format:+ $format}): it stands before PERFORMED" "UNREAD PERFORMED" \
        "$(printf '%s\n' "$CXF_OUT" | sed -n 's/^## Codex Review Scope: \(UNREAD\) .*/\1/p; s/^## Codex Review: \(PERFORMED\).*/\1/p' | paste -sd' ' -)"
    ck_has "$name ($who${format:+ $format}): the verdict is still shown" "$(cxf_approval "$who")" "$CXF_OUT"
done <<'ROWS'
deleted during the review|vanish=gone.txt|plan||1: gone.txt (vanished)|
deleted during the review|vanish=gone.txt|code||1: gone.txt (vanished)|
deleted during the review|vanish=gone.txt|plan|test-review|1: gone.txt (vanished)|
deleted during a review run outside git|vanish=gone.txt missing=guess.txt|plan||2: gone.txt (vanished), guess.txt (absent)|outside
a file with a Japanese name deleted during the review|vanish=消える.txt|plan||1: 消える.txt (vanished)|
a directory deleted during the review|vanish=dir|plan||1: dir (vanished)|
a guessed path|missing=guess.txt|plan||1: guess.txt (absent)|
a guessed path|missing=guess.txt|code||1: guess.txt (absent)|
a staged and an unstaged deletion|missing=staged.txt missing=unstaged.txt|plan||2: staged.txt (absent), unstaged.txt (absent)|
too large and binary|large=a.txt binary=README.md|plan||2: a.txt (too-large), README.md (binary)|
met during a search|search-large=a.txt search-unreadable=README.md|code||2: a.txt (too-large), README.md (unreadable)|
ROWS
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
