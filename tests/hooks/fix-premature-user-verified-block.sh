#!/usr/bin/env bash
# Tests: hooks/workflow-gate.js
# Tags: workflow, gate, hook, worktree, sentinel, scope:issue-specific
# Tests for premature <<WORKFLOW_USER_VERIFIED>> block in hooks/workflow-gate.js.

# Feature: when ENFORCE_WORKTREE=on AND cwd is a linked worktree AND there is
# no PR (neither OPEN nor MERGED) for the current branch, emitting
# `<<WORKFLOW_USER_VERIFIED: reason>>` is premature → block (Case 1).

# Otherwise → not blocked: #3262 makes USER_VERIFIED ask-protected, so a pass returns
# no decision. Each case seeds a settled TR5 run so only the premature guard decides.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HOOK="$SCRIPT_CHECKOUT_ROOT/hooks/workflow-gate.js"
ERRORS=0

fail() { echo "FAIL: $1"; ERRORS=$((ERRORS + 1)); }
pass() { echo "PASS: $1"; }

run_with_timeout() {
  if command -v timeout >/dev/null 2>&1; then
    timeout 120 "$@"
  else
    perl -e 'alarm 120; exec @ARGV' -- "$@"
  fi
}

NODE_TMPDIR="$(run_with_timeout node -e "process.stdout.write(require('os').tmpdir().replace(/\\\\/g,'/'))")"
WORK_DIR="${NODE_TMPDIR}/premature-uv-block-test-$$"
mkdir -p "$WORK_DIR"
trap 'rm -rf "$WORK_DIR"' EXIT

# Sentinel payload — strict form with reason
SENTINEL_CMD='echo \"<<WORKFLOW_USER_VERIFIED: implementation complete>>\"'

# Per-test session id / workflow dir (isolated)
SESSION_BASE="$WORK_DIR/workflow-dir"
mkdir -p "$SESSION_BASE"

# Plans-dir isolation (#1799): supervisor-emit must never write into the
# developer's real ~/.workflow-plans/. Pinned alongside WORKFLOW_STATE_DIR.
WORKFLOW_PLANS_DIR="$WORK_DIR/plans"
mkdir -p "$WORKFLOW_PLANS_DIR"
export WORKFLOW_PLANS_DIR
# isolation (#2512): the state dir is pinned file-wide too, not only per hook call.
export WORKFLOW_STATE_DIR="$SESSION_BASE"

unset CLAUDE_CODE_SESSION_ID

# seed_tr5_settled <sid> <cwd> — plan artifacts plus a terminal TR5 CONTINUE run whose
# covered sub-check is settled at the current freshness key of <cwd> (#3262 fixture).
seed_tr5_settled() {
  local sid="$1" cwd="$2"
  printf '# intent\ni1\n' > "$WORKFLOW_PLANS_DIR/$sid-intent.md"
  printf '# outline\no1\n' > "$WORKFLOW_PLANS_DIR/$sid-outline.md"
  printf '# detail\nd1\n\n## Files to modify\n\n- README.md\n' > "$WORKFLOW_PLANS_DIR/$sid-detail.md"
  HOOKS_LIB="$SCRIPT_CHECKOUT_ROOT/hooks/lib" SEED_SID="$sid" SEED_CWD="$cwd" run_with_timeout node -e "
    const e = process.env;
    const fp = require(e.HOOKS_LIB + '/diff-fingerprint.js');
    const writer = require(e.HOOKS_LIB + '/supervisor-state-writer.js');
    const schema = require(e.HOOKS_LIB + '/supervisor-state-schema.js');
    const r = fp.computeFreshnessKey(e.SEED_CWD, e.WORKFLOW_PLANS_DIR, e.SEED_SID);
    const fk = r && r.freshness_key;
    if (!fk) { process.stdout.write('FK=null'); process.exit(0); }
    const st = schema.createEmptyState(e.SEED_SID);
    st.audit.ledger = [{ id: 'run-0011', outcome: 'terminal', cause: 'step-complete:user_verification',
      tr_ids: ['TR5'], verdict: 'CONTINUE', freshness_key: fk, sub_checks: ['recurrence-patterns'],
      input_key: { 'recurrence-patterns': fk } }];
    st.audit.last_terminal_run_id = 'run-0011';
    st.audit.audit_verdict_summary = 'CONTINUE';
    require('fs').writeFileSync(writer.getStatePath(e.SEED_SID, { forWrite: true }), JSON.stringify(st));
    process.stdout.write('FK=ok');
  " 2>&1
}

# expect_seeded <label> <seed-output> — the fixture must carry a real freshness key.
expect_seeded() {
  if [ "$2" = "FK=ok" ]; then
    pass "$1 — TR5 seed has a freshness key"
  else
    fail "$1 — TR5 seed failed: $2"
  fi
}

# Helper — invoke the hook and print its raw stdout.
# Args: enforce_worktree gh_dir json sid
run_hook_output() {
  local enforce_worktree="$1"
  local gh_dir="$2"
  local json="$3"
  local sid="$4"
  # On Windows/MSYS2, PATH="C:/path:..." causes MSYS2 to mangle C:/path when
  # translating PATH for native Windows node.exe (C: is treated as a POSIX
  # relative entry, /path as MSYS2-root-relative → C:\Program Files\Git\path).
  # Convert to MSYS2 format /c/path so MSYS2 translates it correctly to C:\path.
  local path_entry="$gh_dir"
  if command -v cygpath >/dev/null 2>&1; then
    path_entry="$(cygpath -u "$gh_dir")"
  fi
  echo "$json" | \
    ENFORCE_WORKTREE="$enforce_worktree" \
    PATH="$path_entry:$PATH" \
    WORKFLOW_STATE_DIR="$SESSION_BASE" \
    WORKFLOW_SESSION_ID="$sid" \
    run_with_timeout node "$HOOK" 2>/dev/null
}

# Helper — the decision field of a hook stdout ("no-decision" when absent).
decision_of() {
  printf '%s' "$1" | run_with_timeout node -e "
    let d; try { d=JSON.parse(require('fs').readFileSync(0,'utf8')); } catch(e){process.stdout.write('parse-error:'+require('fs').readFileSync(0,'utf8')); process.exit(0);}
    process.stdout.write(d.decision||'no-decision');
  " 2>/dev/null
}

# Helper — invoke the hook and capture the decision field. Args: as run_hook_output.
run_hook_decision() {
  decision_of "$(run_hook_output "$@")"
}

# Create a temp main repo + linked worktree on a non-protected branch.
# Sets globals: MAIN_REPO LINKED_WT
make_linked_worktree() {
  local tag="$1"
  MAIN_REPO="$WORK_DIR/main-$tag"
  LINKED_WT="$WORK_DIR/wt-$tag"
  mkdir -p "$MAIN_REPO"
  git -C "$MAIN_REPO" init -q -b main
  git -C "$MAIN_REPO" config core.hooksPath /dev/null 2>/dev/null || true
  git -C "$MAIN_REPO" config user.email "test@example.com"
  git -C "$MAIN_REPO" config user.name "Test"
  # Build seed commit via plumbing (avoids `git commit` which Claude Code's
  # enforce-worktree PreToolUse hook intercepts as a write from a main worktree).
  local empty_tree
  empty_tree=$(git -C "$MAIN_REPO" hash-object -t tree --stdin </dev/null 2>/dev/null \
               || git -C "$MAIN_REPO" mktree </dev/null)
  local seed_sha
  seed_sha=$(GIT_AUTHOR_NAME=Test GIT_AUTHOR_EMAIL=t@example.com \
             GIT_COMMITTER_NAME=Test GIT_COMMITTER_EMAIL=t@example.com \
             git -C "$MAIN_REPO" commit-tree "$empty_tree" -m seed)
  git -C "$MAIN_REPO" update-ref refs/heads/main "$seed_sha"
  git -C "$MAIN_REPO" symbolic-ref HEAD refs/heads/main
  # A GitHub origin routes the PR lookup to the gh mock (an origin-less repo fails open), and a
  # local origin/main ref keeps the bootstrap exemption off without any network call.
  git -C "$MAIN_REPO" remote add origin "https://github.com/example/premature-uv-$tag.git"
  git -C "$MAIN_REPO" update-ref refs/remotes/origin/main "$seed_sha"
  git -C "$MAIN_REPO" worktree add -q -b "feat-$tag" "$LINKED_WT" 2>/dev/null
  # One commit ahead of origin/main, so the branch does not read as directly merged.
  local feat_sha
  feat_sha=$(GIT_AUTHOR_NAME=Test GIT_AUTHOR_EMAIL=t@example.com \
             GIT_COMMITTER_NAME=Test GIT_COMMITTER_EMAIL=t@example.com \
             git -C "$MAIN_REPO" commit-tree "$empty_tree" -p "$seed_sha" -m feat)
  git -C "$MAIN_REPO" update-ref "refs/heads/feat-$tag" "$feat_sha"
}

# Build a gh-mock dir that prints a state string and exits with given code. With an empty
# state and exit 1 it prints gh's real "no pull requests found" stderr (the NONE answer).
# Args: dir state exit_code
make_gh_mock() {
  local dir="$1"; local state="$2"; local code="$3"
  local err_line=""
  if [[ -z "$state" && "$code" == "1" ]]; then
    err_line='echo "no pull requests found for branch \"feat\"" >&2'
  fi
  mkdir -p "$dir"
  cat > "$dir/gh" << SHIM
#!/usr/bin/env bash
# gh-mock: respond to 'gh pr view' style queries with state=$state
echo "$state"
$err_line
exit $code
SHIM
  chmod +x "$dir/gh"
  # Also provide gh.exe shim for Windows Node spawn (best-effort).
  cp "$dir/gh" "$dir/gh.exe" 2>/dev/null || true
}

# ── Case 1: ENFORCE_WORKTREE=on + linked worktree + no PR → block ──────────
echo "=== Case 1: ENFORCE_WORKTREE=on + linked worktree + no PR → block ==="
make_linked_worktree "c1"
GH_NO_PR="$WORK_DIR/gh-no-pr"
make_gh_mock "$GH_NO_PR" "" 1   # gh exits 1 when no PR exists for branch
expect_seeded "Case 1" "$(seed_tr5_settled sess-c1 "$LINKED_WT")"
C1_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"$SENTINEL_CMD\",\"cwd\":\"$LINKED_WT\"},\"session_id\":\"sess-c1\"}"
C1_OUT=$(run_hook_output "on" "$GH_NO_PR" "$C1_JSON" sess-c1)
C1_DECISION=$(decision_of "$C1_OUT")
if [ "$C1_DECISION" = "block" ]; then
  pass "Case 1 — premature user_verified sentinel blocked"
else
  fail "Case 1 — expected decision=block, got: $C1_DECISION"
fi
# The TR5 run is settled, so the block must come from the premature guard itself.
if [[ "$C1_OUT" == *"premature <<WORKFLOW_USER_VERIFIED>> emission blocked"* ]]; then
  pass "Case 1 — block reason is the premature guard"
else
  fail "Case 1 — block reason is not the premature guard: $C1_OUT"
fi

# Cases 2-7 (#3262): a pass is "no-decision" — USER_VERIFIED is ask-protected, so the hook never approves.
# ── Case 2: ENFORCE_WORKTREE=on + linked worktree + PR OPEN → not blocked ──
echo "=== Case 2: ENFORCE_WORKTREE=on + linked worktree + PR OPEN → not blocked ==="
make_linked_worktree "c2"
GH_OPEN="$WORK_DIR/gh-open"
make_gh_mock "$GH_OPEN" "OPEN" 0
expect_seeded "Case 2" "$(seed_tr5_settled sess-c2 "$LINKED_WT")"
C2_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"$SENTINEL_CMD\",\"cwd\":\"$LINKED_WT\"},\"session_id\":\"sess-c2\"}"
C2_DECISION=$(run_hook_decision "on" "$GH_OPEN" "$C2_JSON" sess-c2)
if [ "$C2_DECISION" = "no-decision" ]; then
  pass "Case 2 — PR OPEN → sentinel not blocked (no decision)"
else
  fail "Case 2 — expected no-decision, got: $C2_DECISION"
fi

# ── Case 3: ENFORCE_WORKTREE=on + linked worktree + PR MERGED → not blocked ─
echo "=== Case 3: ENFORCE_WORKTREE=on + linked worktree + PR MERGED → not blocked ==="
make_linked_worktree "c3"
GH_MERGED="$WORK_DIR/gh-merged"
make_gh_mock "$GH_MERGED" "MERGED" 0
expect_seeded "Case 3" "$(seed_tr5_settled sess-c3 "$LINKED_WT")"
C3_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"$SENTINEL_CMD\",\"cwd\":\"$LINKED_WT\"},\"session_id\":\"sess-c3\"}"
C3_DECISION=$(run_hook_decision "on" "$GH_MERGED" "$C3_JSON" sess-c3)
if [ "$C3_DECISION" = "no-decision" ]; then
  pass "Case 3 — PR MERGED → sentinel not blocked (no decision)"
else
  fail "Case 3 — expected no-decision, got: $C3_DECISION"
fi

# ── Case 4: ENFORCE_WORKTREE=off → not blocked ─────────────────────────────
echo "=== Case 4: ENFORCE_WORKTREE=off → not blocked (regardless of PR status) ==="
make_linked_worktree "c4"
GH_NO_PR4="$WORK_DIR/gh-no-pr-c4"
make_gh_mock "$GH_NO_PR4" "" 1
expect_seeded "Case 4" "$(seed_tr5_settled sess-c4 "$LINKED_WT")"
C4_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"$SENTINEL_CMD\",\"cwd\":\"$LINKED_WT\"},\"session_id\":\"sess-c4\"}"
C4_DECISION=$(run_hook_decision "off" "$GH_NO_PR4" "$C4_JSON" sess-c4)
if [ "$C4_DECISION" = "no-decision" ]; then
  pass "Case 4 — ENFORCE_WORKTREE=off → sentinel not blocked (no decision)"
else
  fail "Case 4 — expected no-decision, got: $C4_DECISION"
fi

# ── Case 5: Main worktree (not linked) → not blocked ───────────────────────
echo "=== Case 5: main worktree (not linked) → not blocked ==="
make_linked_worktree "c5"  # creates MAIN_REPO + LINKED_WT; we use MAIN_REPO
GH_NO_PR5="$WORK_DIR/gh-no-pr-c5"
make_gh_mock "$GH_NO_PR5" "" 1
expect_seeded "Case 5" "$(seed_tr5_settled sess-c5 "$MAIN_REPO")"
C5_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"$SENTINEL_CMD\",\"cwd\":\"$MAIN_REPO\"},\"session_id\":\"sess-c5\"}"
C5_DECISION=$(run_hook_decision "on" "$GH_NO_PR5" "$C5_JSON" sess-c5)
if [ "$C5_DECISION" = "no-decision" ]; then
  pass "Case 5 — main worktree → sentinel not blocked (premature-check does not apply)"
else
  fail "Case 5 — expected no-decision, got: $C5_DECISION"
fi

# ── Case 6: workflow-off marker present → not blocked ──────────────────────
echo "=== Case 6: workflow-off marker present + premature conditions → not blocked ==="
make_linked_worktree "c6"
GH_NO_PR6="$WORK_DIR/gh-no-pr-c6"
make_gh_mock "$GH_NO_PR6" "" 1
# Create the workflow-off session marker so isWorkflowOff() returns true.
SID6="sess-c6"
touch "$SESSION_BASE/${SID6}.workflow-off"
C6_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"$SENTINEL_CMD\",\"cwd\":\"$LINKED_WT\"},\"session_id\":\"$SID6\"}"
C6_DECISION=$(run_hook_decision "on" "$GH_NO_PR6" "$C6_JSON" "$SID6")
# #3262: USER_VERIFIED is ask-protected — not blocked, but no approve (the settings.json ask rule asks).
if [ "$C6_DECISION" = "no-decision" ]; then
  pass "Case 6 — workflow-off marker → sentinel not blocked (no decision)"
else
  fail "Case 6 — expected no-decision, got: $C6_DECISION"
fi

# ── Case 7: gh exits non-zero (fail-open) → not blocked ────────────────────
# Fail-open contract: if `gh` errors abnormally (here: not authenticated, exit 4, empty stdout),
# the gate must NOT block. Only gh's "no pull requests found" stderr reads as no PR (Case 1).
echo "=== Case 7: gh exits non-zero (fail-open) → not blocked ==="
make_linked_worktree "c7"
GH_FAIL="$WORK_DIR/gh-fail"
mkdir -p "$GH_FAIL"
cat > "$GH_FAIL/gh" << 'SHIM'
#!/usr/bin/env bash
echo "error: not authenticated" >&2
exit 4
SHIM
chmod +x "$GH_FAIL/gh"
cp "$GH_FAIL/gh" "$GH_FAIL/gh.exe" 2>/dev/null || true
C7_JSON="{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"$SENTINEL_CMD\",\"cwd\":\"$LINKED_WT\"},\"session_id\":\"sess-c7\"}"
expect_seeded "Case 7" "$(seed_tr5_settled sess-c7 "$LINKED_WT")"
C7_DECISION=$(run_hook_decision "on" "$GH_FAIL" "$C7_JSON" sess-c7)
if [ "$C7_DECISION" = "no-decision" ]; then
  pass "Case 7 — gh fail (exit!=0,1; stderr error) → fail-open, not blocked (no decision)"
else
  fail "Case 7 — expected no-decision (fail-open), got: $C7_DECISION"
fi

# ── Results ─────────────────────────────────────────────────────────────────
echo ""
echo "=== Results ==="
if [ "$ERRORS" -eq 0 ]; then
  echo "All tests passed!"
else
  echo "$ERRORS test(s) failed"
  exit 1
fi
