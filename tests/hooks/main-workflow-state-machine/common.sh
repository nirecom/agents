# shellcheck shell=bash
# Shared helpers + fixtures for the main-workflow-state-machine dispatcher.
# Sourced by main-workflow-state-machine.sh and the case-group files in this folder.
# Tests: tests/hooks/main-workflow-state-machine.sh
# Tags: scope:common

ERRORS=0

# This suite exits on ERRORS. PASS / FAIL are the harness counters its case markers read
# (tests/lib/harness.sh, sourced by the dispatcher), so both reporters keep them too.
PASS=0
FAIL=0
fail() { echo "FAIL: $1"; ERRORS=$((ERRORS + 1)); FAIL=$((FAIL + 1)); _harness_detail_record "$1"; _harness_case_failed; }
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }

# mwsm_assert_eq <name> <want> <got>
mwsm_assert_eq() {
    if [ "$2" = "$3" ]; then pass "$1"
    else fail "$1 — want=$(printf '%q' "$2") got=$(printf '%q' "$3")"; fi
}

# mwsm_yes_if <cmd...> — prints yes when the command succeeds, no otherwise.
mwsm_yes_if() { if "$@"; then echo yes; else echo no; fi; }
# mwsm_is_docs_only_block <gate-result> — the gate blocked and named the docs-only rule.
mwsm_is_docs_only_block() {
    printf '%s' "$1" | grep -q '"block"' && printf '%s' "$1" | grep -qi "docs-only"
}

run_with_timeout() {
    if command -v timeout >/dev/null 2>&1; then timeout 120 "$@"
    else perl -e 'alarm 120; exec @ARGV' -- "$@"; fi
}

# Current timestamp for states that session-start may encounter (avoids cleanupZombies deletion)
NOW_ISO=$(node -e "console.log(new Date().toISOString())" 2>/dev/null || date -u +"%Y-%m-%dT%H:%M:%SZ")

# Pinned plans dir: inheritance derivation consults on-disk plan artifacts
# (intent.md / outline.md). Without this pin the predicates would read the real
# ~/.workflow-plans of the developer running the suite.
TEST_PLANS_DIR="$TMPDIR_BASE/plans"
mkdir -p "$TEST_PLANS_DIR"

setup_repo() {
    local repo="$TMPDIR_BASE/repo-$RANDOM"
    mkdir -p "$repo"
    git -C "$repo" init -q
    git -C "$repo" config user.email "test@example.com"
    git -C "$repo" config user.name "Test"
    git -C "$repo" config core.hooksPath /dev/null
    echo "init" > "$repo/README.md"
    git -C "$repo" add README.md
    git -C "$repo" commit -q -m "initial"
    echo "$repo"
}

write_state() {
    local sid="$1" json="$2"
    mkdir -p "$WORKFLOW_DIR"
    printf '%s' "$json" > "$WORKFLOW_DIR/${sid}.json"
}

# Convert bash-style /c/... path to Node.js-compatible c:/... path
to_node_path() {
    echo "$1" | sed 's|^/\([a-zA-Z]\)/|\1:/|'
}

encode_path() {
    printf '%s' "$1" | tr -c 'A-Za-z0-9' '-'
}

ALL_COMPLETE_JSON() {
    local sid="${1:-test-session}" branch="${2:-main}"
    local branch_json
    if [ "$branch" = "null" ]; then branch_json="null"; else branch_json="\"$branch\""; fi
    cat <<EOF
{
  "version": 1, "session_id": "$sid", "git_branch": $branch_json,
  "created_at": "2026-04-11T10:00:00.000Z",
  "steps": {
    "research":          {"status": "complete", "updated_at": "2026-04-11T10:01:00.000Z"},
    "outline":           {"status": "complete", "updated_at": "2026-04-11T10:02:00.000Z"},
    "detail":            {"status": "complete", "updated_at": "2026-04-11T10:02:30.000Z"},
    "write_tests":       {"status": "complete", "updated_at": "2026-04-11T10:03:00.000Z"},
    "review_tests":      {"status": "skipped", "updated_at": "2026-04-11T10:03:30.000Z"},
    "review_security":   {"status": "complete", "updated_at": "2026-04-11T10:04:30.000Z"},
    "run_tests":         {"status": "complete", "updated_at": "2026-04-11T10:05:00.000Z"},
    "docs":              {"status": "complete", "updated_at": "2026-04-11T10:06:00.000Z"},
    "user_verification": {"status": "complete", "updated_at": "2026-04-11T10:07:00.000Z"},
    "cleanup":           {"status": "skipped",  "updated_at": "2026-04-11T10:08:00.000Z"}
  }
}
EOF
}

ALL_PENDING_JSON() {
    local sid="${1:-test-session}" branch="${2:-main}"
    local branch_json
    if [ "$branch" = "null" ]; then branch_json="null"; else branch_json="\"$branch\""; fi
    cat <<EOF
{
  "version": 1, "session_id": "$sid", "git_branch": $branch_json,
  "created_at": "2026-04-11T10:00:00.000Z",
  "steps": {
    "research":          {"status": "pending", "updated_at": null},
    "outline":           {"status": "pending", "updated_at": null},
    "detail":            {"status": "pending", "updated_at": null},
    "write_tests":       {"status": "pending", "updated_at": null},
    "review_tests":      {"status": "pending", "updated_at": null},
    "review_security":   {"status": "pending", "updated_at": null},
    "run_tests":         {"status": "pending", "updated_at": null},
    "docs":              {"status": "pending", "updated_at": null},
    "user_verification": {"status": "pending", "updated_at": null}
  }
}
EOF
}

# State with research+outline+detail complete; rest pending. Uses NOW_ISO to survive cleanupZombies.
INHERIT_STATE_JSON() {
    local sid="$1" branch="${2:-main}"
    local branch_json
    if [ "$branch" = "null" ]; then branch_json="null"; else branch_json="\"$branch\""; fi
    cat <<EOF
{
  "version": 1, "session_id": "$sid", "git_branch": $branch_json,
  "created_at": "$NOW_ISO",
  "steps": {
    "research":          {"status": "complete", "updated_at": "$NOW_ISO"},
    "outline":           {"status": "complete", "updated_at": "$NOW_ISO"},
    "detail":            {"status": "complete", "updated_at": "$NOW_ISO"},
    "write_tests":       {"status": "pending",  "updated_at": null},
    "review_tests":      {"status": "pending",  "updated_at": null},
    "review_security":   {"status": "pending",  "updated_at": null},
    "run_tests":         {"status": "pending",  "updated_at": null},
    "docs":              {"status": "pending",  "updated_at": null},
    "user_verification": {"status": "pending",  "updated_at": null}
  }
}
EOF
}

run_gate() {
    local repo="$1" json="$2"
    # Fixtures carry no cwd, so the WF target repo set is unknown and every commit is checked (#1633).
    # The checkout attach predates that rule (#1138 isAgentsSessionRepo) and is kept
    # so the result does not depend on which rule is in force.
    session_repo_fixture_attach "$ARMED_GATE_CHECKOUT" "$repo" || return 1
    echo "$json" | CLAUDE_PROJECT_DIR="$repo" WORKFLOW_STATE_DIR="$WORKFLOW_DIR" \
        AGENTS_MAIN_ROOT="$repo" env -u CLAUDE_CODE_SESSION_ID node "$ARMED_GATE_HOOK" 2>/dev/null || true
}

expect_approve_gate() {
    local desc="$1" repo="$2" json="$3"
    local result
    result=$(run_gate "$repo" "$json")
    if echo "$result" | grep -q '"approve"'; then pass "$desc"
    else fail "$desc — expected approve, got: $result"; fi
}

expect_block_gate() {
    local desc="$1" repo="$2" json="$3"
    local result
    result=$(run_gate "$repo" "$json")
    if echo "$result" | grep -q '"block"'; then pass "$desc"
    else fail "$desc — expected block, got: $result"; fi
}

expect_block_gate_contains() {
    local desc="$1" repo="$2" json="$3" needle="$4"
    local result
    result=$(run_gate "$repo" "$json")
    if echo "$result" | grep -q '"block"' && echo "$result" | grep -qi "$needle"; then
        pass "$desc"
    else
        fail "$desc — expected block containing '$needle', got: $result"
    fi
}

run_mark_hook() {
    local repo="$1" json="$2"
    echo "$json" | CLAUDE_PROJECT_DIR="$repo" WORKFLOW_STATE_DIR="$WORKFLOW_DIR" \
        env -u CLAUDE_CODE_SESSION_ID node "$MARK_HOOK" 2>/dev/null || true
}

# Reads through readState (workflow-state-tool field), so a v4 event-stream file
# projects its steps instead of exposing no raw `steps` key (#1787 sibling).
read_state_status() {
    local sid="$1" step="$2" out root
    if [ ! -f "$WORKFLOW_DIR/${sid}.json" ]; then echo "MISSING"; return; fi
    root="$(to_node_path "$DOTFILES_DIR")"
    out="$(WORKFLOW_STATE_DIR="$WORKFLOW_DIR" node "$root/tests/lib/workflow-state-tool.js" "$root" field "$sid" "$step" status 2>/dev/null)" || out=""
    case "$out" in ""|"(absent)"|ERR:*) echo "MISSING" ;; *) echo "$out" ;; esac
}

expect_state_step() {
    local desc="$1" sid="$2" step="$3" expected="$4"
    local actual
    actual=$(read_state_status "$sid" "$step")
    if [ "$actual" = "$expected" ]; then pass "$desc"
    else fail "$desc — expected steps.$step=$expected, got: $actual"; fi
}

expect_no_state_change() {
    local desc="$1" sid="$2" step="$3" expected="$4"
    local actual
    actual=$(read_state_status "$sid" "$step")
    if [ "$actual" = "$expected" ]; then pass "$desc"
    else fail "$desc — expected steps.$step to remain $expected, got: $actual"; fi
}

build_mark_json() {
    local cmd="$1" sid="${2:-test-session}" exit_code="${3:-0}"
    local esc=${cmd//\\/\\\\}
    esc=${esc//\"/\\\"}
    printf '{"tool_name":"Bash","tool_input":{"command":"%s"},"tool_response":{"exit_code":%s,"stdout":"","stderr":""},"session_id":"%s"}' \
        "$esc" "$exit_code" "$sid"
}

write_transcript_line() {
    local jsonl_file="$1" sid="$2" state_path="$3"
    printf '%s\n' "{\"type\": \"attachment\", \"attachment\": {\"type\": \"hook_success\", \"hookEvent\": \"SessionStart\", \"stdout\": \"{\\\"additionalContext\\\": \\\"Current workflow session_id: $sid\\\\nState file: $state_path\\\"}\", \"exitCode\": 0, \"command\": \"node session-start.js\"}}" >> "$jsonl_file"
}

write_postcompact_line() {
    local jsonl_file="$1" sid="$2" state_path="$3"
    printf '%s\n' "{\"type\": \"attachment\", \"attachment\": {\"type\": \"hook_success\", \"hookEvent\": \"PostCompact\", \"stdout\": \"{\\\"additionalContext\\\": \\\"Current workflow session_id: $sid\\\\nState file: $state_path\\\"}\", \"exitCode\": 0, \"command\": \"node post-compact.js\"}}" >> "$jsonl_file"
}

# Lineage evidence: the rows Claude Code stamps with `forkedFrom` when a session
# is forked / resumed / compacted out of an earlier one. Since #1305 this — not
# a cwd+branch scan — is what makes an earlier session a legitimate upstream.
write_forked_transcript_line() {
    local jsonl_file="$1" downstream="$2" upstream="$3"
    printf '{"type":"user","uuid":"u1-%s","sessionId":"%s","forkedFrom":{"sessionId":"%s","messageUuid":"m1"}}\n' \
        "$downstream" "$downstream" "$upstream" >> "$jsonl_file"
}

# call_resolve_upstream <cwd> <branch> <fake_home> <downstream_sid> [source]
# Prints the resolved upstream state as JSON, or "null" when nothing is inherited.
# Replaces call_find_latest (#1305): the upstream is now reached through the downstream's
# own transcript, so the downstream sid and its startup `source` are both required.
#
# A thrown error prints ERROR:<msg> rather than "null" — swallowing it would let
# every "must NOT inherit" case pass while the module is simply broken.
call_resolve_upstream() {
    local cwd="$1" branch="$2" fake_home="$3" downstream="$4" source="${5:-resume}"
    local branch_js
    if [ "$branch" = "null" ]; then branch_js="null"; else branch_js="'$branch'"; fi
    local enc transcript_base_node workflow_dir_node tpath
    enc="$(encode_path "$cwd")"
    transcript_base_node="$(to_node_path "$fake_home/.claude/projects")"
    workflow_dir_node="$(to_node_path "$WORKFLOW_DIR")"
    tpath="$(to_node_path "$fake_home/.claude/projects/$enc/${downstream}.jsonl")"
    HOME="$fake_home" \
        WORKFLOW_STATE_DIR="$workflow_dir_node" \
        WORKFLOW_PLANS_DIR="$(to_node_path "$TEST_PLANS_DIR")" \
        CLAUDE_TRANSCRIPT_BASE_DIR="$transcript_base_node" \
        run_with_timeout node -e "
try {
  const { resolveInheritanceUpstream } = require('$WORKFLOW_STATE_LIB_NODE');
  if (typeof resolveInheritanceUpstream !== 'function') { console.log('ERROR:MISSING_EXPORT'); }
  else {
    const r = resolveInheritanceUpstream({
      sessionId: '$downstream', source: '$source', transcriptPath: '$tpath',
      ctx: { cwd: '$cwd', git_branch: $branch_js },
    });
    console.log(r && r.upstream ? JSON.stringify(r.upstream) : 'null');
  }
} catch (e) { console.log('ERROR:' + (e && e.message)); }
" 2>/dev/null || echo "ERROR:SPAWN_FAILED"
}

get_json_step_status() {
    local json_str="$1" step="$2"
    printf '%s' "$json_str" | node -e "
try {
  let d=''; const buf=Buffer.alloc(4096); let n;
  try { while((n=require('fs').readSync(0,buf,0,4096))>0) d+=buf.slice(0,n).toString(); } catch(e){}
  const s=JSON.parse(d);
  console.log(s.steps&&s.steps['$step']?s.steps['$step'].status:'MISSING');
} catch(e) { console.log('null'); }
" 2>/dev/null || echo "null"
}
