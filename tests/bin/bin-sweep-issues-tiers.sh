#!/bin/bash
# tests/bin/bin-sweep-issues-tiers.sh
# Tests: bin/sweep-issues.sh, bin/sweep-issues/close-actions.sh, bin/sweep-issues/verify-candidate.sh, bin/sweep-issues/meta-parent-scan.sh
# Tags: sweep, issues, tier, dry-run, deep, scope:common, TL2, semantic-sweep
# Pins that the scan never writes: tier 1 only reaches `pipeline.js begin`, the retired options
# stop before any gh call, and the close functions (called directly) keep their order.
# Technique: a shadow checkout holds real copies of bin/sweep-issues* plus RECORDING STUBS for
# gh, the bin/github-issues/ close helpers, pipeline.js and moved-paths.js. The fixture is
# built once; each case only empties the records.
# TL3 gap: real gh API + SKILL.md gates stubbed; checked at USER_VERIFIED preflight (bin/check-verification-gate.sh).

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPDIR_BASE="$(make_tmp)"; readonly TMPDIR_BASE
trap 'chmod -R u+rwX "$TMPDIR_BASE" 2>/dev/null; rm -rf "$TMPDIR_BASE"' EXIT
harness_isolate "$TMPDIR_BASE/isolation"

REPO_SLUG="testowner/testrepo"
FIXTURE_SID="fixture-sid-2708"
FAKE="$TMPDIR_BASE/agents"
REPO="$TMPDIR_BASE/repo"
GHDIR="$TMPDIR_BASE/ghbin"
RECORD="$TMPDIR_BASE/record.txt"
GHREC="$TMPDIR_BASE/gh-calls.txt"
BEGIN_REC="$TMPDIR_BASE/begin-calls.txt"
BEGIN_TIER1="$TMPDIR_BASE/begin-tier1.txt"
ERRF="$TMPDIR_BASE/stderr.txt"
OUT=""
RC=0

make_fixture() {
    mkdir -p "$FAKE/bin/github-issues" "$FAKE/hooks" "$GHDIR" "$REPO/bin"
    cp -R "$SCRIPT_CHECKOUT_ROOT/bin/sweep-issues" "$SCRIPT_CHECKOUT_ROOT/bin/lib" "$FAKE/bin/"
    # The outbound guards are launchers over bin/*.d and hooks/lib; without those and a
    # blocklist (here a synthetic one) every write is refused.
    cp -R "$SCRIPT_CHECKOUT_ROOT/bin/sweep-issues.sh" "$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" \
          "$SCRIPT_CHECKOUT_ROOT/bin/scan-outbound.sh" "$SCRIPT_CHECKOUT_ROOT/bin/scan-outbound.d" \
          "$SCRIPT_CHECKOUT_ROOT/bin/user-block-guard" "$SCRIPT_CHECKOUT_ROOT/bin/user-block-guard.d" "$FAKE/bin/"
    cp -R "$SCRIPT_CHECKOUT_ROOT/hooks/lib" "$FAKE/hooks/lib"
    printf 'synthetic-blocked-token\n' > "$FAKE/.private-info-blocklist"
    printf '#!/bin/bash\nexit "${FIXTURE_REMOTE_RC:-0}"\n' > "$FAKE/bin/is-github-dotcom-remote"

    local h
    for h in parent-body-update close-completed post-close-sentinels wip-state; do
        printf '#!/bin/bash\nprintf "%%s %%s [GH_REPO=%%s]\\n" "%s" "$*" "${GH_REPO:-}" >> "%s"\n' "$h" "$RECORD" > "$FAKE/bin/github-issues/$h.sh"
    done
    cp -R "$SCRIPT_CHECKOUT_ROOT/bin/github-issues/lib" "$FAKE/bin/github-issues/"

    # parent-all-closed-check.sh <owner/repo> <N>: 0=all closed, 1=has open, 2=no sub-issues.
    cat > "$FAKE/bin/github-issues/parent-all-closed-check.sh" <<'STUB'
#!/bin/bash
case "$2" in
    900) exit 0 ;;
    901) exit 2 ;;
    *)   exit 1 ;;
esac
STUB

    cat > "$GHDIR/gh" <<STUB
#!/bin/bash
printf '%s\n' "\$*\${GH_REPO:+ [GH_REPO=\$GH_REPO]}" >> "$GHREC"
case "\$*" in
    "issue edit \${EDIT_FAIL_FOR:-none} "*) exit 1 ;;
    "issue view "*)
        filter=.; prev=""
        for a in "\$@"; do case "\$prev" in --jq|-q) filter="\$a" ;; esac; prev="\$a"; done
        printf '%s' '{"state":"OPEN","title":"an issue","labels":[]}' | jq -rc "\$filter" ;;
    *"--label meta"*)
        printf '%s\n' '[{"number":900,"title":"Group: alpha"},{"number":901,"title":"Group: beta"},{"number":902,"title":"Group: gamma"}]' ;;
    *"issue list"*)
        printf '%s\n' '[{"number":101,"title":"a","body":"broken bin/gone-a.sh","labels":[],"createdAt":"2024-01-01T00:00:00Z"},{"number":102,"title":"b","body":"live bin/existing.sh","labels":[],"createdAt":"2024-01-02T00:00:00Z"},{"number":103,"title":"c","body":"broken bin/gone-c.sh","labels":[],"createdAt":"2024-01-03T00:00:00Z"},{"number":104,"title":"d","body":"broken bin/gone-d.sh","labels":[],"createdAt":"2024-01-04T00:00:00Z"}]' ;;
    *"repo view"*)
        printf '%s\n' "$REPO_SLUG" ;;
esac
exit 0
STUB

    # begin: records its argv and the all-closed rows it was handed.
    cat > "$FAKE/bin/sweep-issues/pipeline.js" <<'STUB'
const fs = require("fs"), path = require("path");
const base = path.join(__dirname, "../../..");
const argv = process.argv.slice(2);
fs.appendFileSync(path.join(base, "begin-calls.txt"), argv.join(" ") + "\n");
const file = argv.includes("--tier1") ? argv[argv.indexOf("--tier1") + 1] : "";
const rows = file ? fs.readFileSync(file, "utf8").split("\n").filter((l) => l.split("\t")[1] === "all-closed") : [];
rows.forEach((l) => fs.appendFileSync(path.join(base, "begin-tier1.txt"), l + "\n"));
process.stdout.write(`TIER1_SAVED=${rows.length}\nACTION=done\nREASON=nothing-to-approve\n`);
STUB
    cat > "$FAKE/bin/sweep-issues/moved-paths.js" <<'STUB'
const fs = require("fs"), path = require("path");
const opt = (k) => process.argv[process.argv.indexOf(k) + 1];
const seen = new Set();
for (const i of JSON.parse(fs.readFileSync(opt("--issues"), "utf8"))) {
  for (const p of `${i.title}\n${i.body}`.match(/bin\/[a-z-]+\.sh/g) || []) seen.add(p);
}
const rows = [...seen].map((p) => `${p}\t${fs.existsSync(path.join(opt("--repo-root"), p)) ? "exists" : "gone"}\t-\t-`);
process.stdout.write(["# moved-paths/1 head=0000000 history=complete reason=-", ...rows, ""].join("\n"));
STUB
    chmod -R u+rwx "$FAKE/bin" "$GHDIR"

    printf '#!/bin/bash\n' > "$REPO/bin/existing.sh"
    harness_git_init "${REPO:?}"
    git -C "${REPO:?}" config user.email t@example.com
    git -C "${REPO:?}" config user.name t
    git -C "${REPO:?}" add -A 2>/dev/null
    git -C "${REPO:?}" commit -q --no-verify -m init
    assert_fixture_lib_deps_resolved
}

# A bin/lib/*.sh sourced by the copied entrypoints may resolve a sibling helper by basename;
# absent from the fixture, its guard fails closed instead of running. Aborts: a setup defect.
assert_fixture_lib_deps_resolved() {
    local missing="" lib file dep names
    names=" $(find "$FAKE/bin" -name '*.sh' | sed 's|.*/||' | tr '\n' ' ')"
    for lib in $(grep -rhoE --include='*.sh' 'lib/[A-Za-z0-9_-]+\.sh' "$FAKE/bin/sweep-issues.sh" "$FAKE/bin/sweep-issues" | sort -u); do
        file="$FAKE/bin/$lib"
        [ -f "$file" ] || file="$FAKE/bin/github-issues/$lib"
        if [ ! -f "$file" ]; then missing="$missing $lib(not-copied)"; continue; fi
        while IFS= read -r dep; do
            [[ "$names" == *" $dep "* ]] || missing="$missing $dep(referenced-by:$lib)"
        done < <(grep -vE '^[[:space:]]*#' "$file" | grep -oE '[A-Za-z0-9_-]+\.sh\b' | sort -u)
    done
    [ -z "$missing" ] && return 0
    fail "fixture: shadow bin/ is missing helper(s) that a sourced library resolves at runtime:$missing"
    echo "Results: $PASS passed, $FAIL failed"
    exit 1
}

reset_records() { : > "$RECORD"; : > "$GHREC"; : > "$BEGIN_REC"; : > "$BEGIN_TIER1"; }

# run_sweep [args...] — the orchestrator from the fixture repo. Sets OUT (stdout + stderr) and RC.
run_sweep() {
    reset_records
    OUT="$(cd "$REPO" && PATH="$GHDIR:$PATH" AGENTS_MAIN_ROOT="$FAKE" CLAUDE_CODE_SESSION_ID="$FIXTURE_SID" \
        run_with_timeout 60 bash "$FAKE/bin/sweep-issues.sh" --repo "$REPO_SLUG" "$@" 2>"$ERRF")"
    RC=$?
    OUT="$OUT"$'\n'"$(cat "$ERRF")"
}

# run_actions <function> — runs it in a subshell that sourced close-actions.sh the way its
# caller does. Sets OUT.
run_actions() {
    reset_records
    OUT="$(actions_body "$1" 2>"$ERRF")"
    OUT="$OUT"$'\n'"$(cat "$ERRF" "$RECORD.steps")"
}
actions_body() {
    cd "$REPO" || exit 70
    export PATH="$GHDIR:$PATH" GH_REPO="$REPO_SLUG"
    # shellcheck disable=SC2034  # read by the sourced file
    HELPER_DIR="$FAKE/bin/github-issues" DRY_RUN=0 CLOSED=0 SKIPPED=0 PARTIAL=0
    # shellcheck disable=SC1091
    source "$FAKE/bin/sweep-issues/close-actions.sh" || { echo "LOAD-FAILED"; exit 70; }
    : > "$RECORD.steps"  # a file: the writes under test may discard stdout
    close_actions_step() { printf 'STEP-%s: %s\n' "$1" "$2" >> "$RECORD.steps"; }
    "$1"
    printf 'COUNTS: closed=%s skipped=%s partial=%s\n' "$CLOSED" "$SKIPPED" "$PARTIAL"
}
act() {
    local rc=0
    "$@" || rc=$?
    printf 'RESULT-%s: rc=%s outcome=%s last=%s\n' "$2" "$rc" "${ACTION_OUTCOME:-}" "${ACTION_LAST_STEP:-}"
}

# ok / no <label> <command...> — the command must succeed / fail.
ok() { local n="$1"; shift; if "$@"; then pass "$n"; else fail "$n" "rc=$RC out=${OUT//$'\n'/ | } record=$(writes)"; fi; }
no() { local n="$1"; shift; if "$@"; then fail "$n" "rc=$RC out=${OUT//$'\n'/ | } record=$(writes)"; else pass "$n"; fi; }

out_has()      { grep -qF -- "$1" <<<"$OUT"; }
out_has_line() { grep -qxF -- "$1" <<<"$OUT"; }
record_has()   { grep -qF -- "$1" "$RECORD"; }
begin_has()    { grep -qF -- "$1" "$BEGIN_REC"; }
line_count()   { [ "$(grep -c '' "$1")" -eq "$2" ]; }
action_lines() { [ "$(grep -c '^ACTION=' <<<"$OUT")" -eq "$1" ]; }

# Everything that changes GitHub: the close helpers and the gh write subcommands.
writes() {
    grep -E '^(parent-body-update|close-completed|post-close-sentinels|wip-state) ' "$RECORD" | tr '\n' ' '
    grep -E '^(issue (comment|edit|close|create|delete|reopen)|api .*(-X|--method) *(POST|PATCH|PUT|DELETE))' "$GHREC" | tr '\n' ' '
}
no_writes() { [ -z "$(writes)" ]; }

# retired <label> <args...> — exit 2 with its own guidance, before gh or the store is touched.
retired() {
    local n="$1"; shift
    run_sweep "$@"
    ok "$n: exits 2" test "$RC" -eq 2
    ok "$n: stderr carries a message" grep -q '[^[:space:]]' "$ERRF"
    no "$n: the message is the retirement notice, not a usage error" grep -qE 'unknown argument|requires --deep|mutually exclusive|requires an argument' "$ERRF"
    ok "$n: gh was never called" line_count "$GHREC" 0
    ok "$n: pipeline.js was never called" line_count "$BEGIN_REC" 0
}

make_fixture
printf '101\tbin/gone-a.sh\tresolved\n' > "$TMPDIR_BASE/survivors.tsv"
printf '101\tcompleted\t-\tdone\n' > "$TMPDIR_BASE/decisions.tsv"

case_begin "c1-default-saves-tier1-without-closing" "bin/sweep-issues.sh"
run_sweep
ok "C1 exit 0" test "$RC" -eq 0
ok "C1 nothing is written to GitHub" no_writes
ok "C1 begin ran once" line_count "$BEGIN_REC" 1
ok "C1 begin got #900 as an all-closed tier-1 row" grep -q "^900"$'\t'"all-closed" "$BEGIN_TIER1"
ok "C1 the subcommand is begin" grep -q '^begin ' "$BEGIN_REC"
ok "C1 begin got the repo" begin_has "--repo $REPO_SLUG"
ok "C1 begin got the session id" begin_has "--session $FIXTURE_SID"
ok "C1 tier 2 reported as TIER2-CANDIDATE lines" out_has "TIER2-CANDIDATE: issue=101"
no "C1 no TIER2-GATE block" out_has "TIER2-GATE"
ok "C1 exactly one ACTION= line" action_lines 1
case_end

# Reads the run of C1: the same arguments, so no second sweep.
case_begin "c10-only-an-all-closed-parent-is-tier1" "bin/sweep-issues/meta-parent-scan.sh"
ok "C10 begin got #900 and no other parent" test "$(cut -f1 "$BEGIN_TIER1" | tr '\n' ',')" = "900,"
ok "C10a #901 is classified as no-sub-issues" grep -qE '^TIER1-META: issue=901 verdict=no-sub-issues' <<<"$OUT"
no "C10a #901 is not closed" record_has "close-completed 901"
no "C10c #902 (open sub-issues) is not closed" record_has "close-completed 902"
case_end

case_begin "c2-dry-run-writes-nothing" "bin/sweep-issues.sh"
run_sweep --dry-run
ok "C2 begin got --dry-run" begin_has " --dry-run"
ok "C2 nothing is written to GitHub" no_writes
no "C2 no planned close line" out_has "DRY-RUN: close"
no "C2 no TIER2-GATE block" out_has "TIER2-GATE"
case_end

case_begin "c3-deep-is-retired" "bin/sweep-issues.sh"
retired "C3 --deep" --deep
case_end

case_begin "c4-deep-with-dry-run-is-retired" "bin/sweep-issues.sh"
retired "C4 --deep --dry-run" --deep --dry-run
case_end

case_begin "c5-pass2-and-pass3-options-are-retired" "bin/sweep-issues.sh"
retired "C5a --verify-candidates" --verify-candidates "$TMPDIR_BASE/survivors.tsv"
retired "C5b --decisions" --decisions "$TMPDIR_BASE/decisions.tsv"
retired "C5c both" --verify-candidates "$TMPDIR_BASE/survivors.tsv" --decisions "$TMPDIR_BASE/decisions.tsv"
case_end

# run_verify <args...> — verify-candidate.sh for issue 103. Sets OUT and RC.
run_verify() {
    reset_records
    OUT="$(PATH="$GHDIR:$PATH" run_with_timeout 60 bash "$FAKE/bin/sweep-issues/verify-candidate.sh" \
        --issue 103 --repo-root "$REPO" "$@" 2>&1)"
    RC=$?
}
{
    printf '# moved-paths/1 head=0000000 history=incomplete reason=shallow\n'
    printf '%s\t%s\t%s\t%s\n' \
        bin/existing.sh exists - - bin/old.sh moved bin/existing.sh - bin/two.sh ambiguous - multiple-targets \
        bin/typo.sh never-existed - - bin/gone-c.sh gone - - bin/dim.sh unknown - shallow
} > "$TMPDIR_BASE/moves.tsv"

case_begin "c6-evidence-carries-the-path-state" "bin/sweep-issues/verify-candidate.sh"
run_verify --moves "$TMPDIR_BASE/moves.tsv" --tokens "bin/existing.sh,bin/old.sh,bin/two.sh,bin/typo.sh,bin/gone-c.sh,bin/dim.sh"
ok "C6 exit 0" test "$RC" -eq 0
while read -r c6_token c6_state c6_target; do
    ok "C6 $c6_state line" out_has_line "EVIDENCE-PATH: issue=103 token=$c6_token state=$c6_state target=$c6_target"
done <<'TABLE'
bin/existing.sh exists -
bin/old.sh moved bin/existing.sh
bin/two.sh ambiguous -
bin/typo.sh never-existed -
bin/gone-c.sh gone -
bin/dim.sh unknown -
TABLE
ok "C6 one EVIDENCE-PATH line per token" test "$(grep -c '^EVIDENCE-PATH:' <<<"$OUT")" -eq 6
ok "C6 EVIDENCE-GREP lines still emitted" out_has "EVIDENCE-GREP: issue=103"
ok "C6 read-only" no_writes
run_verify --tokens "bin/gone-c.sh"
ok "C6 tokens without --moves exit 2" test "$RC" -eq 2
run_verify --tokens ""
ok "C6 no tokens needs no --moves" test "$RC" -eq 0
case_end

case_begin "c7-non-github-remote-skips" "bin/sweep-issues.sh"
FIXTURE_REMOTE_RC=1 run_sweep
ok "C7 exit 0 (cron-safe)" test "$RC" -eq 0
ok "C7 nothing is written to GitHub" no_writes
ok "C7 says ACTION=done" out_has_line "ACTION=done"
ok "C7 names the reason" out_has_line "REASON=skipped"
case_end

c8_calls() {
    act do_scope_reduce 800 "narrowed to the parser only"
    act do_not_planned 801 migrated 950 "folded into 950"
    act do_completed 804 "resolved on main" yes 902
    act do_completed 805 "resolved on main"
    act do_scope_reduce 806 "mentions synthetic-blocked-token here"
}
helpers_for() { grep -E "^[a-z-]+ (.* )?$1( 902)? \[" "$RECORD" | awk '{print $1}' | tr '\n' ','; }
# The gh writes that close issue $1 as not planned, in order; a comment is reduced to its target.
gh_writes_of() { sed -nE "s/ \[GH_REPO=.*//; s/^issue (edit|close) $1 /\1 /p; s/^issue comment $1 .*Closing as .*(#[0-9]+).*/comment \1/p" "$GHREC" | tr '\n' ','; }
steps_of() { grep "^STEP-$1: " <<<"$OUT" | cut -d' ' -f2- | tr '\n' ','; }

# Also the control for every "nothing is written" check above: the same stubs record here.
case_begin "c8-close-actions-write-contract" "bin/sweep-issues/close-actions.sh"
run_actions c8_calls
ok "C8c the migrated row is labelled, names #950 and is closed" test "$(gh_writes_of 801)" = "edit --add-label status:migrated,comment #950,close --reason not planned,"
ok "C8d its step names, write-start first" test "$(steps_of 801)" = "write-start,rationale comment,close-not-planned,"
ok "C8e GH_REPO exported to gh" grep -qE "^issue close 801 .*\[GH_REPO=$REPO_SLUG\]" "$GHREC"
ok "C8f scope-reduce succeeded" out_has "RESULT-800: rc=0 outcome=done"
no "C8f scope-reduce row 800 is not closed" grep -qE '^close-.* 800 ' "$RECORD"
ok "C8g the rationale of #800 is posted with gh issue comment" grep -qE '^issue comment .*800' "$GHREC"
ok "C8h completed runs G, H, J, K" test "$(helpers_for 804)" = "parent-body-update,close-completed,post-close-sentinels,wip-state,"
ok "C8h step names, write-start first" test "$(steps_of 804)" = "write-start,G parent-body-update,rationale comment,H close-completed,J post-close-sentinels,K wip-clear,"
ok "C8i post-close-sentinels gets the number only" record_has "post-close-sentinels 804 ["
ok "C8j the parent body is left alone by default" test "$(helpers_for 805)" = "close-completed,post-close-sentinels,wip-state,"
ok "C8k a blocked rationale is refused" out_has "RESULT-806: rc=1 outcome=refused last="
ok "C8k a blocked rationale is a SKIP line" out_has "SKIP: issue=806"
no "C8k a blocked rationale is not posted" grep -qE '^issue comment .*806' "$GHREC"
bash "$FAKE/bin/sweep-issues/close-actions.sh" >/dev/null 2>&1
ok "C8l running the file directly exits 1" test "$?" -eq 1
case_end

case_begin "c9-band-boundaries" "bin/sweep-issues.sh"
run_sweep --band-size 2 --band-index 1
ok "C9a band 1 of size 2 includes the 3rd issue (#103)" out_has "issue=103"
no "C9b band 1 of size 2 excludes the 1st issue (#101)" out_has "issue=101"
case_end

c11_calls() {
    act do_not_planned 802 migrated 951 "folded into 951"
    act do_not_planned 803 cancelled - "no longer relevant"
}
case_begin "c11-partial-mutation-reported" "bin/sweep-issues/close-actions.sh"
EDIT_FAIL_FOR=802 run_actions c11_calls
ok "C11a the label write of 802 was tried" grep -q '^issue edit 802 ' "$GHREC"
ok "C11a the failing row is reported as PARTIAL" out_has "PARTIAL: issue=802 last_successful_step=rationale comment"
ok "C11a the failure returns 1 with the last step" out_has_line "RESULT-802: rc=1 outcome=write-failed last=rationale comment"
ok "C11b the next row (803) still runs" grep -q '^issue close 803 --reason not planned' "$GHREC"
ok "C11b counters" out_has_line "COUNTS: closed=1 skipped=0 partial=1"
case_end

echo ""
echo "─────────────────────────────────────────"
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
