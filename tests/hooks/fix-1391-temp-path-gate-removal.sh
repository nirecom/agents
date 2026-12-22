#!/bin/bash
# tests/hooks/fix-1391-temp-path-gate-removal.sh
# Tests: hooks/lib/bash-write-patterns/classify.js, hooks/enforce-worktree.js, hooks/lib/bash-write-patterns/patterns.js
# Tags: enforce-worktree, classify, temp-path, gh-retire, scope:issue-specific
# Bug #1391 + retire #1296: classify.js temp-path redirect gate removed; enforce-worktree.js
# L202 fast-allow gains `!isGhWriteCommand(ir)`; kind:"gh" WRITE_PATTERNS retired (isGhWriteIR
# is the SSOT). #2831 retires the /issue-create skill gate in enforce-worktree (D1/D2).
# Sections: A/B classify, C isGhWriteIR coverage, D hook boundary, E retire proof.
# L3 gap: Section D drives `node GUARD_JS` over stdin JSON, not a live `claude -p` hook
# dispatch with live env and Windows paths; mitigated at the WORKFLOW_USER_VERIFIED preflight.

set -u

# isolation (#2512): pin state and plans dirs once for this file
_ISOLATION_TMP_ROOT="$(mktemp -d)"; readonly _ISOLATION_TMP_ROOT
mkdir -p "$_ISOLATION_TMP_ROOT/workflow-state" "$_ISOLATION_TMP_ROOT/plans"
export WORKFLOW_STATE_DIR="$_ISOLATION_TMP_ROOT/workflow-state" WORKFLOW_PLANS_DIR="$_ISOLATION_TMP_ROOT/plans"; unset CLAUDE_CODE_SESSION_ID

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if command -v cygpath >/dev/null 2>&1; then
    _SCRIPT_CHECKOUT_ROOT_NODE="$(cygpath -m "$SCRIPT_CHECKOUT_ROOT")"
else
    _SCRIPT_CHECKOUT_ROOT_NODE="$SCRIPT_CHECKOUT_ROOT"
fi
GUARD_JS="${_SCRIPT_CHECKOUT_ROOT_NODE}/hooks/enforce-worktree.js"

PASS=0
FAIL=0
SKIP=0

assert_eq() {
    local name="$1" want="$2" got="$3"
    if [ "$want" = "$got" ]; then echo "PASS: $name"; PASS=$((PASS + 1))
    else echo "FAIL: $name — want=$(printf '%q' "$want") got=$(printf '%q' "$got")"; FAIL=$((FAIL + 1)); fi
}
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }
skip() { echo "SKIP: $1"; SKIP=$((SKIP + 1)); }

run_with_timeout() {
    local secs="$1"; shift
    if command -v timeout >/dev/null 2>&1; then
        timeout "$secs" "$@"
    else
        perl -e 'alarm shift; exec @ARGV' "$secs" "$@"
    fi
}

# Subject drivers — one node process per call, IR-based (matches production path).
classify_ir() {
    node -e "const {classify}=require('${_SCRIPT_CHECKOUT_ROOT_NODE}/hooks/lib/bash-write-patterns'); const {parse}=require('${_SCRIPT_CHECKOUT_ROOT_NODE}/hooks/lib/command-ir'); process.stdout.write(classify(parse(process.argv[1])))" -- "$1" 2>/dev/null
}
gh_write_ir() {
    node -e "const {isGhWriteIR}=require('${_SCRIPT_CHECKOUT_ROOT_NODE}/hooks/lib/bash-write-patterns/patterns'); const {parse}=require('${_SCRIPT_CHECKOUT_ROOT_NODE}/hooks/lib/command-ir'); process.stdout.write(String(isGhWriteIR(parse(process.argv[1]))))" -- "$1" 2>/dev/null
}

echo "=== Section A: classify temp-path gate removal — new contract ==="
# Post-#1296: classify() returns "read" for POSIX write redirects and tee (their
# WRITE_PATTERNS entries were retired); in-scope blocking now lives at the IR
# fast-allow layer (isPosixRedirWriteIR), covered end-to-end by
# tests/hooks/feature-canary5-6git/commit2-green-retire.sh. These rows also confirm
# the temp-path gate no longer special-cases temp vs non-temp paths.
while IFS='|' read -r name input want; do
    [[ -z "$name" || "$name" =~ ^[[:space:]]*# ]] && continue
    name="${name//[[:space:]]/}"
    want="${want//[[:space:]]/}"
    got="$(classify_ir "$input")"
    assert_eq "$name" "$want" "$got"
done <<'TABLE'
A1 | echo x > /tmp/foo                    | read
A2 | echo x > /tmp/r8/.claude/foo-r8      | read
A4 | echo x > /var/tmp/foo                | read
A5 | echo x > /dev/shm/foo                | read
TABLE

# A3 stands outside the IFS='|' table: its input `ls | tee /tmp/out` contains a
# literal pipe, which would be split as a field separator inside the table loop.
# tee's WRITE_PATTERNS entry was retired too → classify()="read"; hook-level
# blocking covered by feature-canary5-6git commit2 L2 cases.
assert_eq "A3" "read" "$(classify_ir 'ls | tee /tmp/out')"

# A6/A7: temp-path redirect classify edge cases with quoting / special chars /
# Windows temp. Same new contract: classify()="read" (redirect write-detection
# moved to isPosixRedirWriteIR). Kept as standalone assert_eq lines (not table
# rows) because the quoted path with spaces contains characters awkward for IFS='|'.
# A6: quoted temp path containing a space.
assert_eq "A6: quoted /tmp path with space" "read" "$(classify_ir 'echo x > "/tmp/dir with space/foo"')"
# A7: Windows AppData/Local/Temp redirect target.
assert_eq "A7: Windows AppData/Local/Temp path" "read" "$(classify_ir 'echo x > C:/Users/u/AppData/Local/Temp/foo')"

echo "=== Section B: classify sanity (green before and after) ==="
while IFS='|' read -r name input want; do
    [[ -z "$name" || "$name" =~ ^[[:space:]]*# ]] && continue
    name="${name//[[:space:]]/}"
    want="${want//[[:space:]]/}"
    got="$(classify_ir "$input")"
    assert_eq "$name" "$want" "$got"
done <<'TABLE'
B1 | cat /tmp/foo | read
B2 | ls -la       | read
B3 | git status   | read
TABLE

echo "=== Section C: gh IR extractor coverage (isGhWriteIR — green now) ==="
# isGhWriteIR must cover every gh write form the retired kind:"gh" group covered.
# C11-C14: `gh api` method flag forms (-XDELETE, -X=DELETE, --method=PATCH, lowercase).
# C15-C16: env / inline-assignment prefixes strip to the gh segment → still true.
# C17-C18: gh write in a later segment (after `;` / `&&`) → still true.
# C19-C21: gh global flags (-R / --repo) before the subcommand → resolveGhSubArgv
#   skips them, so the write is still detected; C22: a read behind -R stays false.
while IFS='|' read -r name input want; do
    [[ -z "$name" || "$name" =~ ^[[:space:]]*# ]] && continue
    name="${name//[[:space:]]/}"
    want="${want//[[:space:]]/}"
    got="$(gh_write_ir "$input")"
    assert_eq "$name" "$want" "$got"
done <<'TABLE'
C1  | gh pr merge 5                             | true
C2  | gh issue delete 5                         | true
C3  | gh repo delete o/r                        | true
C4  | gh release create v1                      | true
C5  | gh issue create --title x                 | true
C6  | gh api -X DELETE repos/o/r/issues/1       | true
C7  | gh api --method POST repos/o/r/git/blobs  | true
C8  | gh api PUT repos/o/r/contents/f           | true
C9  | gh pr view 5                              | false
C10 | gh issue list                            | false
C11 | gh api -XDELETE repos/o/r/x               | true
C12 | gh api -X=DELETE repos/o/r/x              | true
C13 | gh api --method=PATCH repos/o/r/x         | true
C14 | gh api -X delete repos/o/r/x              | true
C15 | env GH_TOKEN=x gh pr merge 5              | true
C16 | GH_HOST=github.com gh api --method=PATCH repos/o/r/x | true
C17 | echo ok; gh pr merge 5                    | true
C18 | true && gh api -X DELETE repos/o/r/issues/1 | true
C19 | gh -R o/r pr merge 5                      | true
C20 | gh --repo o/r issue delete 5             | true
C21 | gh -R o/r release upload v1 f            | true
C22 | gh -R o/r pr view 5                      | false
TABLE

echo "=== Section D: L2 enforce-worktree gh hook-boundary integration ==="
# #2831 retired the /issue-create skill-context gate (hooks/enforce-issue-create.js
# now owns filing): enforce-worktree must ALLOW `gh issue create` from main with or
# without the old ISSUE_CREATE_SKILL=1 prefix (D1/D2); pre-#2831, D1 is RED.
# The L202 `!isGhWriteCommand(ir)` fast-allow exception is proven by D3 at the hook
# boundary and by Section E (E-C1a..E-C1d) at the classify/IR layer.

# Temp git repo (main worktree) via Node for Windows-safe path resolution.
TMPDIR_BASE="$(node -e "
const os=require('os'),path=require('path'),fs=require('fs');
const d=path.join(os.tmpdir(),'fix1391-'+process.pid).replace(/\\\\/g,'/');
fs.mkdirSync(d,{recursive:true});
console.log(d);
" 2>/dev/null)"
[ -z "$TMPDIR_BASE" ] && TMPDIR_BASE="$(mktemp -d)"
trap 'rm -rf "$TMPDIR_BASE"' EXIT

setup_main_checkout() {
    local repo="$TMPDIR_BASE/$1"
    mkdir -p "$repo"
    git -C "$repo" init -q -b main
    git -C "$repo" config user.email "test@example.com"
    git -C "$repo" config user.name "Test"
    git -C "$repo" config core.hooksPath /dev/null
    echo "init" > "$repo/README.md"
    git -C "$repo" add README.md
    git -C "$repo" commit -q -m "initial"
    if command -v cygpath >/dev/null 2>&1; then cygpath -m "$repo"; else echo "$repo"; fi
}

run_bash_guard() {
    local cmd="$1"; shift
    local cwd="$1"; shift
    local payload
    payload="$(node -e "
      const j = { session_id:'test', tool_name:'Bash', tool_input:{ command: process.argv[1] } };
      console.log(JSON.stringify(j));
    " -- "$cmd" 2>/dev/null)"
    (cd "$cwd" && echo "$payload" | run_with_timeout 30 env "$@" node "$GUARD_JS" 2>/dev/null)
}

# D1 (#2831): bare `gh issue create` from a main worktree → enforce-worktree allows;
# the skill-context gate is gone (enforce-issue-create.js owns filing).
test_d1_bare_gh_issue_create_from_main_allowed() {
    local repo; repo="$(setup_main_checkout "d1-main")"
    local out
    out="$(run_bash_guard "gh issue create --title x" "$repo" ENFORCE_WORKTREE=on)"
    if echo "$out" | grep -q '"decision":"block"'; then
        fail "D1: bare gh issue create from main still blocked by enforce-worktree — #2831 gate not retired ($out)"
    else
        pass "D1: bare gh issue create from main → enforce-worktree allows (skill gate retired, #2831)"
    fi
}
test_d1_bare_gh_issue_create_from_main_allowed

# D2: the old `ISSUE_CREATE_SKILL=1` prefix from main → allow, same as D1; together
# they prove the prefix no longer changes the enforce-worktree verdict.
test_d2_sanctioned_gh_issue_create_from_main_allowed() {
    local repo; repo="$(setup_main_checkout "d2-main")"
    local out
    out="$(run_bash_guard "ISSUE_CREATE_SKILL=1 gh issue create --title x" "$repo" ENFORCE_WORKTREE=on)"
    if echo "$out" | grep -q '"decision":"block"'; then
        fail "D2: ISSUE_CREATE_SKILL=1 gh issue create from main should allow, got block ($out)"
    else
        pass "D2: ISSUE_CREATE_SKILL=1 gh issue create from main → allow (prefix is inert)"
    fi
}
test_d2_sanctioned_gh_issue_create_from_main_allowed

# D3 (review C1): a non-issue-create gh write (`gh pr merge`) must reach the gh
# session-scope gate, not the L202 fast-allow. From a non-git dir the gate's
# `!detected` branch blocks with "cannot determine repo root" — reachable only inside
# `if (isGhWriteCommand(ir))`. Green both sides of the #1296 retire. Scope keys on
# the CWD repo root, not on `gh -R owner/repo`, so the non-git path is the
# self-contained block.
test_d3_non_issue_create_gh_write_reaches_session_gate() {
    # Non-git directory: no repoRoot resolves → gate's !detected branch fires.
    local nongit; nongit="$(node -e "
      const os=require('os'),path=require('path'),fs=require('fs');
      const d=path.join(os.tmpdir(),'fix1391-d3-'+process.pid).replace(/\\\\/g,'/');
      fs.mkdirSync(d,{recursive:true}); console.log(d);
    " 2>/dev/null)"
    [ -z "$nongit" ] && { skip "D3: could not create non-git fixture dir"; return; }
    local out
    out="$(run_bash_guard "gh pr merge 5" "$nongit" ENFORCE_WORKTREE=on)"
    rm -rf "$nongit"
    if echo "$out" | grep -q '"decision":"block"' && echo "$out" | grep -q 'cannot determine repo root'; then
        pass "D3: non-issue-create gh write (gh pr merge) from non-git dir → blocked at gh session-scope gate (reached L246, not L202 fast-allow)"
    else
        fail "D3: gh pr merge did not reach the gh session-scope gate — bare-allowed or wrong block reason ($out)"
    fi
}
test_d3_non_issue_create_gh_write_reaches_session_gate

# SKIPPED: the gate's `!sessionRoots.has(detected)` branch (out-of-session linked
# worktree). getSessionRepoRoots always adds the CWD repo root, so a single-process
# fixture cannot produce an out-of-session detected root; refactor-1045 R-20 covers
# that multi-repo wiring. L3 gap: only a live session with ADDITIONAL_REPOS proves it.

echo "=== Section E: retire proof (fail-before-fix) ==="
# Proves the kind:"gh" retire happened: E1/E2 assert on patterns.js exports; E3,
# E-C1a and E-C1c expect classify "read" (pre-retire "write"). The C1 pairs
# (E-C1a/b gh pr merge, E-C1c/d gh release delete) show the L202
# `!isGhWriteCommand` exception is both necessary (classify no longer "write") and
# sufficient (isGhWriteIR still true) for non-issue-create gh writes.

# E1: WRITE_PATTERNS contains NO entry with kind === "gh".
e1_gh_pattern_count() {
    node -e "const {WRITE_PATTERNS}=require('${_SCRIPT_CHECKOUT_ROOT_NODE}/hooks/lib/bash-write-patterns/patterns'); process.stdout.write(String(WRITE_PATTERNS.filter(p => p.kind === 'gh').length))" 2>/dev/null
}
assert_eq "E1: WRITE_PATTERNS has zero kind:gh entries" "0" "$(e1_gh_pattern_count)"

# E2: STRIP_KINDS does NOT contain "gh".
e2_strip_kinds_has_gh() {
    node -e "const {STRIP_KINDS}=require('${_SCRIPT_CHECKOUT_ROOT_NODE}/hooks/lib/bash-write-patterns/patterns'); process.stdout.write(String(STRIP_KINDS.has('gh')))" 2>/dev/null
}
assert_eq "E2: STRIP_KINDS does not contain gh" "false" "$(e2_strip_kinds_has_gh)"

# E3: classify("gh issue create --title x") === "read" (was "write" pre-retire).
assert_eq "E3: classify(gh issue create) === read (post-retire)" "read" "$(classify_ir 'gh issue create --title x')"
# E4: isGhWriteIR("gh issue create --title x") === true (SSOT retained).
assert_eq "E4: isGhWriteIR(gh issue create) === true" "true" "$(gh_write_ir 'gh issue create --title x')"

# C1 — gh pr merge (non-issue-create gh write).
# E-C1a (necessary): classify === "read" after retire → without the L202
#   exception, fast-allow would fire → gate never reached. FAILs now ("write").
assert_eq "E-C1a: classify(gh pr merge 5) === read (post-retire → fast-allow would fire without L202 exc)" "read" "$(classify_ir 'gh pr merge 5')"
# E-C1b (sufficient): isGhWriteIR === true → the L202 !isGhWriteCommand exception
#   still recognizes it → the gate IS reached. Green both sides.
assert_eq "E-C1b: isGhWriteIR(gh pr merge 5) === true (L202 exc reaches gate)" "true" "$(gh_write_ir 'gh pr merge 5')"

# C1 — gh release delete v1 (second non-issue-create gh write).
assert_eq "E-C1c: classify(gh release delete v1) === read (post-retire)" "read" "$(classify_ir 'gh release delete v1')"
assert_eq "E-C1d: isGhWriteIR(gh release delete v1) === true (L202 exc reaches gate)" "true" "$(gh_write_ir 'gh release delete v1')"

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"

[ "$FAIL" -gt 0 ] && exit 1
exit 0
