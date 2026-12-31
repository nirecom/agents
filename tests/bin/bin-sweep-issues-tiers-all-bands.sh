#!/bin/bash
# tests/bin/bin-sweep-issues-tiers-all-bands.sh
# Tests: bin/sweep-issues.sh, bin/sweep-issues/list-band.sh, bin/sweep-issues/summary.sh
# Tags: sweep, issues, snapshot, scope:common, TL2, dup-group-keep:size-hard-limit, semantic-sweep
# Split from bin-sweep-issues-tiers.sh (500-line HARD limit): pins the all-bands snapshot sweep
# (default mode): one issue-list fetch, per-band SI-2 scan, a single tier-1 pass handed to
# `pipeline.js begin`, the summary contract, --max-bands, and what a mid-sweep failure stops.
# Technique: a shadow checkout built once, with recording stubs for gh, the close helpers,
# pipeline.js and moved-paths.js; each case only empties the records.
# TL3 gap: real gh API (rate limits, pagination) and the SKILL.md gates are stubbed; checked at
# USER_VERIFIED preflight (bin/check-verification-gate.sh).

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPDIR_BASE="$(make_tmp)"; readonly TMPDIR_BASE
trap 'chmod -R u+rwX "$TMPDIR_BASE" 2>/dev/null; rm -rf "$TMPDIR_BASE"' EXIT
harness_isolate "$TMPDIR_BASE/isolation"
mkdir -p "$TMPDIR_BASE/transcripts"
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMPDIR_BASE/transcripts"

REPO_SLUG="testowner/testrepo"
FAKE="$TMPDIR_BASE/agents"
REPO="$TMPDIR_BASE/repo"
GHDIR="$TMPDIR_BASE/ghbin"
RECORD="$TMPDIR_BASE/record.txt"
GHREC="$TMPDIR_BASE/gh-calls.txt"
BEGIN_REC="$TMPDIR_BASE/begin-calls.txt"
BEGIN_TIER1="$TMPDIR_BASE/begin-tier1.txt"
OUT=""
RC=0

make_fixture() {
    mkdir -p "$FAKE/bin/github-issues" "$GHDIR" "$REPO/bin"
    cp -R "$SCRIPT_CHECKOUT_ROOT/bin/sweep-issues" "$SCRIPT_CHECKOUT_ROOT/bin/lib" "$SCRIPT_CHECKOUT_ROOT/bin/sweep-issues.sh" \
          "$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" "$SCRIPT_CHECKOUT_ROOT/bin/scan-outbound.sh" "$FAKE/bin/"
    cp -R "$SCRIPT_CHECKOUT_ROOT/bin/github-issues/lib" "$FAKE/bin/github-issues/"
    printf '#!/bin/bash\nexit 0\n' > "$FAKE/bin/is-github-dotcom-remote"

    local h
    for h in parent-body-update close-completed post-close-sentinels wip-state close-not-planned; do
        printf '#!/bin/bash\nprintf "%%s\\n" "%s $*" >> "%s"\n' "$h" "$RECORD" > "$FAKE/bin/github-issues/$h.sh"
    done

    # parent-all-closed-check.sh <owner/repo> <N>: 0=all closed, 1=has open, 2=no sub-issues.
    cat > "$FAKE/bin/github-issues/parent-all-closed-check.sh" <<STUB
#!/bin/bash
printf 'parent-all-closed-check %s\n' "\$*" >> "$RECORD"
case "\$2" in
    900) exit 0 ;;
    901) exit 2 ;;
    *)   exit 1 ;;
esac
STUB

    cat > "$GHDIR/gh" <<STUB
#!/bin/bash
printf '%s\n' "\$*" >> "$GHREC"
case "\$*" in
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
    # A path that is not in the repo is `gone`, or `unknown` when FIXTURE_ABSENT says so.
    cat > "$FAKE/bin/sweep-issues/moved-paths.js" <<'STUB'
const fs = require("fs"), path = require("path");
const opt = (k) => process.argv[process.argv.indexOf(k) + 1];
const absent = process.env.FIXTURE_ABSENT || "gone";
const seen = new Set();
for (const i of JSON.parse(fs.readFileSync(opt("--issues"), "utf8"))) {
  for (const p of `${i.title}\n${i.body}`.match(/bin\/[a-z-]+\.sh/g) || []) seen.add(p);
}
const history = absent === "unknown" ? "incomplete reason=shallow" : "complete reason=-";
const rows = [...seen].map((p) => `${p}\t${fs.existsSync(path.join(opt("--repo-root"), p)) ? "exists" : absent}\t-\t-`);
process.stdout.write([`# moved-paths/1 head=0000000 history=${history}`, ...rows, ""].join("\n"));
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

# run_sweep [args...] — the orchestrator from the fixture repo. Sets OUT and RC.
run_sweep() {
    : > "$RECORD"; : > "$GHREC"; : > "$BEGIN_REC"; : > "$BEGIN_TIER1"
    OUT="$(cd "$REPO" && PATH="$GHDIR:$PATH" AGENTS_MAIN_ROOT="$FAKE" \
        run_with_timeout 60 bash "$FAKE/bin/sweep-issues.sh" --repo "$REPO_SLUG" "$@" 2>&1)"
    RC=$?
}

# ok / no <label> <command...> — the command must succeed / fail.
ok() { local n="$1"; shift; if "$@"; then pass "$n"; else fail "$n" "rc=$RC out=${OUT//$'\n'/ | } record=$(tr '\n' '|' < "$RECORD")"; fi; }
no() { local n="$1"; shift; if "$@"; then fail "$n" "rc=$RC out=${OUT//$'\n'/ | } record=$(tr '\n' '|' < "$RECORD")"; else pass "$n"; fi; }

out_has()      { grep -qF -- "$1" <<<"$OUT"; }
out_has_line() { grep -qxF -- "$1" <<<"$OUT"; }
begin_has()    { grep -qF -- "$1" "$BEGIN_REC"; }
begin_runs()   { [ "$(grep -c '' "$BEGIN_REC")" -eq "$1" ]; }
tier1_saved()  { [ "$(cut -f1 "$BEGIN_TIER1" | tr '\n' ',')" = "$1" ]; }

# Everything that changes GitHub: the close helpers and the gh write subcommands.
no_writes() {
    ! grep -qE '^(parent-body-update|close-completed|post-close-sentinels|wip-state|close-not-planned) ' "$RECORD" \
        && ! grep -qE '^(issue (comment|edit|close|create|delete|reopen)|api .*(-X|--method) *(POST|PATCH|PUT|DELETE))' "$GHREC"
}

# The meta-parent scan also runs `gh issue list --label meta`: a band fetch has no such label.
band_fetches() { [ "$(grep -F 'issue list' "$GHREC" | grep -cvF -- '--label meta')" -eq "$1" ]; }

# parent_checks <issue> <n> — parent-all-closed-check ran n times for the issue.
parent_checks() { [ "$(grep -Ec "^parent-all-closed-check .* $1\$" "$RECORD")" -eq "$2" ]; }

make_fixture

case_begin "c12-default-sweeps-every-band" "bin/sweep-issues.sh"
run_sweep --band-size 2
ok "C12 exit 0" test "$RC" -eq 0
ok "C12 summary reports scanned=4" out_has "scanned=4"
ok "C12 band 0 candidate #101 reported" out_has "TIER2-CANDIDATE: issue=101 "
ok "C12 band 1 candidate #103 reported" out_has "TIER2-CANDIDATE: issue=103 "
no "C12 #102 is live, not a candidate" out_has "TIER2-CANDIDATE: issue=102 "
ok "C12 band 1 candidate #104 reported" out_has "TIER2-CANDIDATE: issue=104 "
case_end

case_begin "c13-issue-list-fetched-once" "bin/sweep-issues/list-band.sh"
ok "C13 the band fetch ran exactly once" band_fetches 1
case_end

case_begin "c14-tier1-saved-once-and-never-closed" "bin/sweep-issues.sh"
ok "C14 parent-all-closed-check #900 ran exactly once" parent_checks 900 1
ok "C14 nothing is written to GitHub" no_writes
ok "C14 begin ran exactly once" begin_runs 1
ok "C14 begin got #900 and no other parent" tier1_saved "900,"
ok "C14 an unknown session is passed as a dash" grep -qE -- '--session -( |$)' "$BEGIN_REC"
"$FAKE/bin/github-issues/close-completed.sh" 900
no "C14 control: a close through the same stubs is seen" no_writes
: > "$RECORD"
PATH="$GHDIR:$PATH" gh issue comment 900 --body x
no "C14 control: a comment through the same stub is seen" no_writes
case_end

case_begin "c14b-prose-summary-line" "bin/sweep-issues/summary.sh"
ok "C14b SUMMARY line" out_has_line "SUMMARY: scanned=4 tier2_candidates=3 tier1_candidates=1 tier1_pending=1 tier1_closed=0 partial=0 errors=0 band_index=all bands_swept=2 total_bands=2"
case_end

case_begin "c15-no-tier2-gate-and-deep-is-retired" "bin/sweep-issues.sh"
no "C15 no TIER2-GATE block without an option" out_has "TIER2-GATE"
run_sweep --deep --band-size 2
ok "C15 --deep exits 2" test "$RC" -eq 2
no "C15 --deep emits no TIER2-GATE block" out_has "TIER2-GATE"
ok "C15 --deep fetches nothing" band_fetches 0
ok "C15 --deep never reaches begin" begin_runs 0
case_end

# No option but the band size: also the default-is-all-bands contract (C22).
case_begin "c16-c22-ci-summary-contract" "bin/sweep-issues/summary.sh"
run_sweep --band-size 2 --ci-mode
ok "C16 the JSON line" out_has_line '{"mode":"scan","band_index":"all","band_size":2,"scanned":4,"tier2_candidates":3,"tier1_candidates":1,"tier1_pending":1,"tier1_closed":0,"tier2_closed":0,"partial":0,"errors":0,"bands_swept":2,"total_bands":2}'
ok "C16/C22 band_index is the string all" out_has '"band_index":"all"'
ok "C16/C22 bands_swept=2" out_has '"bands_swept":2'
ok "C16 total_bands=2" out_has '"total_bands":2'
case_end

case_begin "c17-max-bands-caps-and-warns" "bin/sweep-issues.sh"
run_sweep --max-bands 1 --band-size 2 --ci-mode
ok "C17 only band 0 swept (scanned=2)" out_has '"scanned":2'
ok "C17 bands_swept=1" out_has '"bands_swept":1'
ok "C17 total_bands=2 (the cap is below the real total)" out_has '"total_bands":2'
ok "C17 WARNING about the cap" out_has "WARNING"
case_end

case_begin "c19-all-bands-dry-run-writes-nothing" "bin/sweep-issues.sh"
run_sweep --dry-run --band-size 2
ok "C19 exit 0" test "$RC" -eq 0
ok "C19 begin got --dry-run" begin_has " --dry-run"
ok "C19 nothing is written to GitHub" no_writes
case_end

case_begin "c20-retired-options-fetch-nothing" "bin/sweep-issues.sh"
printf '101\tbin/gone-a.sh\tobsolete\n' > "$TMPDIR_BASE/survivors.tsv"
printf '101\tcancelled\t-\tobsolete\n' > "$TMPDIR_BASE/decisions.tsv"
while read -r c20_option c20_file; do
    run_sweep "$c20_option" "$TMPDIR_BASE/$c20_file"
    ok "C20 $c20_option exits 2" test "$RC" -eq 2
    ok "C20 $c20_option: no band fetch" band_fetches 0
    ok "C20 $c20_option: no tier-1 check" parent_checks 900 0
    ok "C20 $c20_option: begin not called" begin_runs 0
done <<'TABLE'
--verify-candidates survivors.tsv
--decisions decisions.tsv
TABLE
case_end

case_begin "c23-unknown-path-is-not-a-candidate" "bin/sweep-issues.sh"
FIXTURE_ABSENT=unknown run_sweep --band-size 2
ok "C23 band 0 #101 is reported as undetermined" out_has_line "TIER2-UNDETERMINED: issue=101 tokens=bin/gone-a.sh reason=history-incomplete"
ok "C23 band 1 #104 is reported as undetermined" out_has_line "TIER2-UNDETERMINED: issue=104 tokens=bin/gone-d.sh reason=history-incomplete"
no "C23 no TIER2-CANDIDATE line" out_has "TIER2-CANDIDATE:"
ok "C23 not counted as candidates" out_has "scanned=4 tier2_candidates=0 "
case_end

# The remaining cases replace fixture scripts, so they stay last.
# list-band.sh: `--band-index 1` or `--count` fails on request; the rest is the real one.
mv "$FAKE/bin/sweep-issues/list-band.sh" "$FAKE/bin/sweep-issues/list-band.real.sh"
cat > "$FAKE/bin/sweep-issues/list-band.sh" <<'STUB'
#!/bin/bash
case " $* " in
    *" ${FIXTURE_LIST_FAIL:-none} "*) printf 'ERROR: injected failure\n' >&2; exit 1 ;;
esac
exec "$(dirname "$0")/list-band.real.sh" "$@"
STUB
chmod u+rwx "$FAKE/bin/sweep-issues/list-band.sh"

case_begin "c18-fetch-failure-aborts-before-begin" "bin/sweep-issues/list-band.sh"
while IFS='|' read -r c18_name c18_match; do
    FIXTURE_LIST_FAIL="$c18_match" run_sweep --band-size 2
    ok "C18 $c18_name: exits 1" test "$RC" -eq 1
    ok "C18 $c18_name: begin is not called" begin_runs 0
    ok "C18 $c18_name: nothing is written to GitHub" no_writes
    ok "C18 $c18_name: ACTION=done" out_has_line "ACTION=done"
    ok "C18 $c18_name: names the reason" out_has_line "REASON=band-failed"
    no "C18 $c18_name: no TIER2-GATE block" out_has "TIER2-GATE"
done <<'TABLE'
band 1 failure|--band-index 1
snapshot failure|--count
TABLE
case_end

# scan-stale-paths.js fails once band 1 data (issue 103) arrives.
mv "$FAKE/bin/sweep-issues/scan-stale-paths.js" "$FAKE/bin/sweep-issues/scan-stale-paths.real.js"
cat > "$FAKE/bin/sweep-issues/scan-stale-paths.js" <<'STUB'
const data = require("fs").readFileSync(0, "utf8");
if (/"number": ?103/.test(data)) {
    process.stderr.write("ERROR: injected scan failure for band 1\n");
    process.exit(1);
}
const real = require("path").join(__dirname, "scan-stale-paths.real.js");
const child = require("child_process").spawnSync(process.execPath, [real, ...process.argv.slice(2)],
    { input: data, stdio: ["pipe", "inherit", "inherit"] });
process.exit(child.status === null ? 1 : child.status);
STUB

case_begin "c21-scan-failure-still-saves-tier1" "bin/sweep-issues.sh"
run_sweep --band-size 2
ok "C21 exits non-zero" test "$RC" -ne 0
ok "C21 begin still ran" begin_runs 1
ok "C21 begin got #900" tier1_saved "900,"
ok "C21 nothing is written to GitHub" no_writes
no "C21 no TIER2-GATE block" out_has "TIER2-GATE"
case_end

echo ""
echo "─────────────────────────────────────────"
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
