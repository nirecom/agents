#!/bin/bash
# tests/hooks/fix-846-settings-drift.sh
# Tests: hooks/lib/settings-drift.js, hooks/session-start.js
# Tags: hook, settings, drift, session-start, scope:common
# Issue #846 — settings.json drift detection (module + session-start). L2 narrow
# integration: isolated HOME (mktemp -d) per test; never touches real ~/.claude/settings.json.
# L3 GAP: end-to-end assemble->deploy, merge-marker conflicts, cross-OS HOME resolution,
# concurrent session-start races. Closest-to-action mitigation: WORKFLOW_USER_VERIFIED
# preflight (bin/check-verification-gate.sh, category: drift-detection).
# Git hook tests (T9-T16) live in fix-846-settings-drift-hooks.sh.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if command -v cygpath >/dev/null 2>&1; then
    _SCRIPT_CHECKOUT_ROOT_NODE="$(cygpath -m "$SCRIPT_CHECKOUT_ROOT")"
else
    _SCRIPT_CHECKOUT_ROOT_NODE="$SCRIPT_CHECKOUT_ROOT"
fi

DRIFT_MODULE="$SCRIPT_CHECKOUT_ROOT/hooks/lib/settings-drift.js"
SESSION_START="$SCRIPT_CHECKOUT_ROOT/hooks/session-start.js"
BASE_SETTINGS="$SCRIPT_CHECKOUT_ROOT/settings.json"

# isolation (#2512): pin state and plans dirs once for this file
_ISOLATION_TMP_ROOT="$(mktemp -d)"; readonly _ISOLATION_TMP_ROOT
mkdir -p "$_ISOLATION_TMP_ROOT/workflow-state" "$_ISOLATION_TMP_ROOT/plans"
export WORKFLOW_STATE_DIR="$_ISOLATION_TMP_ROOT/workflow-state" WORKFLOW_PLANS_DIR="$_ISOLATION_TMP_ROOT/plans"
trap 'rm -rf "$_ISOLATION_TMP_ROOT"' EXIT

PASS=0
FAIL=0
SKIP=0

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

require_source() {
    local path="$1" label="$2"
    if [ ! -f "$path" ]; then skip "$label (source not implemented yet)"; return 1; fi
    return 0
}

to_node_path() {
    if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi
}

# detect_drift HOMEDIR — invokes the drift module and emits JSON on stdout.
detect_drift() {
    local home_dir="$1"
    local home_node; home_node="$(to_node_path "$home_dir")"
    local module_node; module_node="$(to_node_path "$DRIFT_MODULE")"
    run_with_timeout 10 node -e "
const r = require(process.argv[1]);
const out = r.detectDrift({ homeDir: process.argv[2] });
process.stdout.write(JSON.stringify(out));
" -- "$module_node" "$home_node" 2>&1
}

# write_assembled HOMEDIR JSON — writes JSON to ~/.claude/settings.json.
write_assembled() {
    local home_dir="$1" content="$2"
    mkdir -p "$home_dir/.claude"
    printf '%s' "$content" > "$home_dir/.claude/settings.json"
}

# assemble_current HOMEDIR — runs the real assembler to produce a current snapshot.
assemble_current() {
    local home_dir="$1"
    local home_node; home_node="$(to_node_path "$home_dir")"
    mkdir -p "$home_dir/.claude"
    run_with_timeout 15 node -e "
process.env.HOME = process.argv[1];
process.env.USERPROFILE = process.argv[1];
const os = require('os');
os.homedir = () => process.argv[1];
require(process.argv[2]);
" -- "$home_node" "$(to_node_path "$SCRIPT_CHECKOUT_ROOT/install/assemble-settings.js")" >/dev/null 2>&1
}

# --- T1: assembled missing → drifted true, missing true -----------------------
run_t1() {
    require_source "$DRIFT_MODULE" "T1: assembled missing → drifted+missing" || return
    local _tmp_home; _tmp_home="$(mktemp -d)"; trap 'rm -rf "$_tmp_home"' RETURN
    mkdir -p "$_tmp_home/.claude"
    # Do not create settings.json in home
    local out; out="$(detect_drift "$_tmp_home")"
    local rc=$?
    if [ $rc -ne 0 ]; then fail "T1: assembled missing → drifted+missing (rc=$rc, out=$out)"; return; fi
    echo "$out" | run_with_timeout 5 node -e "
let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>{
  const r = JSON.parse(d);
  if (r.drifted !== true) { console.error('drifted not true: '+JSON.stringify(r)); process.exit(2); }
  if (r.missing !== true) { console.error('missing not true: '+JSON.stringify(r)); process.exit(3); }
  console.log('OK');
});" >/dev/null 2>&1 \
        && pass "T1: assembled missing → drifted+missing" \
        || fail "T1: assembled missing → drifted+missing (out=$out)"
}

# --- T2: invalid JSON in assembled → drifted true, broken true ----------------
run_t2() {
    require_source "$DRIFT_MODULE" "T2: invalid JSON → drifted+broken" || return
    local _tmp_home; _tmp_home="$(mktemp -d)"; trap 'rm -rf "$_tmp_home"' RETURN
    write_assembled "$_tmp_home" "{ invalid json"
    local out; out="$(detect_drift "$_tmp_home")"
    echo "$out" | run_with_timeout 5 node -e "
let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>{
  const r = JSON.parse(d);
  if (r.drifted !== true) { console.error('drifted not true: '+JSON.stringify(r)); process.exit(2); }
  if (r.broken !== true) { console.error('broken not true: '+JSON.stringify(r)); process.exit(3); }
  console.log('OK');
});" >/dev/null 2>&1 \
        && pass "T2: invalid JSON → drifted+broken" \
        || fail "T2: invalid JSON → drifted+broken (out=$out)"
}

# --- T3: no drift — all base entries present ----------------------------------
run_t3() {
    require_source "$DRIFT_MODULE" "T3: no drift" || return
    local _tmp_home; _tmp_home="$(mktemp -d)"; trap 'rm -rf "$_tmp_home"' RETURN
    assemble_current "$_tmp_home"
    if [ ! -f "$_tmp_home/.claude/settings.json" ]; then
        skip "T3: no drift (assembler failed to write target)"; return
    fi
    local out; out="$(detect_drift "$_tmp_home")"
    echo "$out" | run_with_timeout 5 node -e "
let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>{
  const r = JSON.parse(d);
  if (r.drifted !== false) { console.error('drifted not false: '+JSON.stringify(r)); process.exit(2); }
  console.log('OK');
});" >/dev/null 2>&1 \
        && pass "T3: no drift" \
        || fail "T3: no drift (out=$out)"
}

# --- T4: missing permissions.allow entry → drifted ----------------------------
run_t4() {
    require_source "$DRIFT_MODULE" "T4: missing permissions.allow" || return
    local _tmp_home; _tmp_home="$(mktemp -d)"; trap 'rm -rf "$_tmp_home"' RETURN
    assemble_current "$_tmp_home"
    if [ ! -f "$_tmp_home/.claude/settings.json" ]; then
        skip "T4: missing permissions.allow (assembler failed)"; return
    fi
    # Strip a representative literal from permissions.allow
    local target_file="$_tmp_home/.claude/settings.json"
    local target_node; target_node="$(to_node_path "$target_file")"
    run_with_timeout 5 node -e "
const fs = require('fs');
const p = process.argv[1];
const j = JSON.parse(fs.readFileSync(p,'utf8'));
if (j.permissions && Array.isArray(j.permissions.allow) && j.permissions.allow.length > 0) {
  j.permissions.allow.shift();
}
fs.writeFileSync(p, JSON.stringify(j, null, 2));
" -- "$target_node" >/dev/null 2>&1
    local out; out="$(detect_drift "$_tmp_home")"
    echo "$out" | run_with_timeout 5 node -e "
let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>{
  const r = JSON.parse(d);
  if (r.drifted !== true) { console.error('drifted not true: '+JSON.stringify(r)); process.exit(2); }
  if (!r.missingPermissions || !Array.isArray(r.missingPermissions.allow) || r.missingPermissions.allow.length === 0) {
    console.error('missingPermissions.allow empty: '+JSON.stringify(r)); process.exit(3);
  }
  console.log('OK');
});" >/dev/null 2>&1 \
        && pass "T4: missing permissions.allow" \
        || fail "T4: missing permissions.allow (out=$out)"
}

# --- T5: missing permissions.ask entry → drifted ------------------------------
run_t5() {
    require_source "$DRIFT_MODULE" "T5: missing permissions.ask" || return
    local _tmp_home; _tmp_home="$(mktemp -d)"; trap 'rm -rf "$_tmp_home"' RETURN
    assemble_current "$_tmp_home"
    if [ ! -f "$_tmp_home/.claude/settings.json" ]; then
        skip "T5: missing permissions.ask (assembler failed)"; return
    fi
    local target_file="$_tmp_home/.claude/settings.json"
    local target_node; target_node="$(to_node_path "$target_file")"
    run_with_timeout 5 node -e "
const fs = require('fs');
const p = process.argv[1];
const j = JSON.parse(fs.readFileSync(p,'utf8'));
if (j.permissions && Array.isArray(j.permissions.ask) && j.permissions.ask.length > 0) {
  j.permissions.ask.shift();
} else if (j.permissions) {
  // Force a synthetic missing-ask scenario when base has no ask
  j.permissions.ask = [];
}
fs.writeFileSync(p, JSON.stringify(j, null, 2));
" -- "$target_node" >/dev/null 2>&1
    local out; out="$(detect_drift "$_tmp_home")"
    # Pass if either drift detected with ask gap OR base has no ask entries (no-op case)
    echo "$out" | run_with_timeout 5 node -e "
let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>{
  const r = JSON.parse(d);
  const baseJ = JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));
  const baseHasAsk = baseJ.permissions && Array.isArray(baseJ.permissions.ask) && baseJ.permissions.ask.length > 0;
  if (!baseHasAsk) { console.log('OK'); return; } // base empty — vacuous pass
  if (r.drifted !== true) { console.error('drifted not true: '+JSON.stringify(r)); process.exit(2); }
  if (!r.missingPermissions || !Array.isArray(r.missingPermissions.ask) || r.missingPermissions.ask.length === 0) {
    console.error('missingPermissions.ask empty: '+JSON.stringify(r)); process.exit(3);
  }
  console.log('OK');
});" -- "$(to_node_path "$BASE_SETTINGS")" >/dev/null 2>&1 \
        && pass "T5: missing permissions.ask" \
        || fail "T5: missing permissions.ask (out=$out)"
}

# --- T6: missing hooks.PreToolUse entry → drifted -----------------------------
run_t6() {
    require_source "$DRIFT_MODULE" "T6: missing hooks.PreToolUse" || return
    local _tmp_home; _tmp_home="$(mktemp -d)"; trap 'rm -rf "$_tmp_home"' RETURN
    assemble_current "$_tmp_home"
    if [ ! -f "$_tmp_home/.claude/settings.json" ]; then
        skip "T6: missing hooks.PreToolUse (assembler failed)"; return
    fi
    local target_file="$_tmp_home/.claude/settings.json"
    local target_node; target_node="$(to_node_path "$target_file")"
    run_with_timeout 5 node -e "
const fs = require('fs');
const p = process.argv[1];
const j = JSON.parse(fs.readFileSync(p,'utf8'));
if (j.hooks && Array.isArray(j.hooks.PreToolUse) && j.hooks.PreToolUse.length > 0) {
  j.hooks.PreToolUse.shift();
}
fs.writeFileSync(p, JSON.stringify(j, null, 2));
" -- "$target_node" >/dev/null 2>&1
    local out; out="$(detect_drift "$_tmp_home")"
    echo "$out" | run_with_timeout 5 node -e "
let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>{
  const r = JSON.parse(d);
  const baseJ = JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));
  const baseHas = baseJ.hooks && Array.isArray(baseJ.hooks.PreToolUse) && baseJ.hooks.PreToolUse.length > 0;
  if (!baseHas) { console.log('OK'); return; } // base empty — vacuous pass
  if (r.drifted !== true) { console.error('drifted not true: '+JSON.stringify(r)); process.exit(2); }
  if (!r.missingHooks || !r.missingHooks.PreToolUse || r.missingHooks.PreToolUse.length === 0) {
    console.error('missingHooks.PreToolUse empty: '+JSON.stringify(r)); process.exit(3);
  }
  console.log('OK');
});" -- "$(to_node_path "$BASE_SETTINGS")" >/dev/null 2>&1 \
        && pass "T6: missing hooks.PreToolUse" \
        || fail "T6: missing hooks.PreToolUse (out=$out)"
}

# --- T7: extension adds extra entries (superset of base) → no drift ----------
run_t7() {
    require_source "$DRIFT_MODULE" "T7: superset → no drift" || return
    local _tmp_home; _tmp_home="$(mktemp -d)"; trap 'rm -rf "$_tmp_home"' RETURN
    assemble_current "$_tmp_home"
    if [ ! -f "$_tmp_home/.claude/settings.json" ]; then
        skip "T7: superset → no drift (assembler failed)"; return
    fi
    local target_file="$_tmp_home/.claude/settings.json"
    local target_node; target_node="$(to_node_path "$target_file")"
    # Add extra non-base entries to assembled file — drift check must be subset, not equality
    run_with_timeout 5 node -e "
const fs = require('fs');
const p = process.argv[1];
const j = JSON.parse(fs.readFileSync(p,'utf8'));
if (!j.permissions) j.permissions = {};
if (!Array.isArray(j.permissions.allow)) j.permissions.allow = [];
j.permissions.allow.push('Bash(echo \"user-customization\")');
j.permissions.allow.push('Read(/some/user/path/**)');
fs.writeFileSync(p, JSON.stringify(j, null, 2));
" -- "$target_node" >/dev/null 2>&1
    local out; out="$(detect_drift "$_tmp_home")"
    echo "$out" | run_with_timeout 5 node -e "
let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>{
  const r = JSON.parse(d);
  if (r.drifted !== false) { console.error('drifted not false: '+JSON.stringify(r)); process.exit(2); }
  console.log('OK');
});" >/dev/null 2>&1 \
        && pass "T7: superset → no drift" \
        || fail "T7: superset → no drift (out=$out)"
}

# --- T8: base file unreadable → drifted=false sourceUnreadable=true -----------
run_t8() {
    require_source "$DRIFT_MODULE" "T8: base unreadable → sourceUnreadable" || return
    local _tmp_home; _tmp_home="$(mktemp -d)"; trap 'rm -rf "$_tmp_home"' RETURN
    # Sandbox the module's source resolution via a temp agents-root that has no settings.json
    local fake_root; fake_root="$(mktemp -d)"
    mkdir -p "$fake_root/hooks/lib"
    cp "$DRIFT_MODULE" "$fake_root/hooks/lib/settings-drift.js"
    local module_node; module_node="$(to_node_path "$fake_root/hooks/lib/settings-drift.js")"
    local home_node; home_node="$(to_node_path "$_tmp_home")"
    # Create assembled file so the priority-1 check (missing) is bypassed; no base settings.json → sourceUnreadable
    write_assembled "$_tmp_home" '{}'
    local out
    out=$(run_with_timeout 10 node -e "
const r = require(process.argv[1]);
const o = r.detectDrift({ homeDir: process.argv[2] });
process.stdout.write(JSON.stringify(o));
" -- "$module_node" "$home_node" 2>&1)
    rm -rf "$fake_root"
    echo "$out" | run_with_timeout 5 node -e "
let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>{
  const r = JSON.parse(d);
  if (r.drifted !== false) { console.error('drifted not false: '+JSON.stringify(r)); process.exit(2); }
  if (r.sourceUnreadable !== true) { console.error('sourceUnreadable not true: '+JSON.stringify(r)); process.exit(3); }
  console.log('OK');
});" >/dev/null 2>&1 \
        && pass "T8: base unreadable → sourceUnreadable" \
        || fail "T8: base unreadable → sourceUnreadable (out=$out)"
}

# --- T9: nested command missing (matcher count unchanged) → drifted+missingHooks
# S5-3b: expect nested command-subset detection, not just matcher counting.
# Regression check: under matcher-only comparison this input wrongly reads as
# no-drift, so T9 is expected RED until settings-drift.js gains that detection.
run_t9() {
    require_source "$DRIFT_MODULE" "T9: nested command missing → drifted+missingHooks" || return
    local _tmp_home; _tmp_home="$(mktemp -d)"; trap 'rm -rf "$_tmp_home"' RETURN
    assemble_current "$_tmp_home"
    if [ ! -f "$_tmp_home/.claude/settings.json" ]; then
        skip "T9: nested command missing → drifted+missingHooks (assembler failed)"; return
    fi
    local target_file="$_tmp_home/.claude/settings.json"
    local target_node; target_node="$(to_node_path "$target_file")"
    # Remove one command from the first non-empty UserPromptSubmit hooks[] group —
    # matcher count stays the same, so only nested command-subset detection can catch this.
    local removed_command
    removed_command="$(run_with_timeout 5 node -e "
const fs = require('fs');
const p = process.argv[1];
const j = JSON.parse(fs.readFileSync(p,'utf8'));
const groups = (j.hooks && j.hooks.UserPromptSubmit) || [];
let removed = '';
for (const g of groups) {
  if (g && Array.isArray(g.hooks) && g.hooks.length > 0) {
    removed = g.hooks[0].command;
    g.hooks.shift();
    break;
  }
}
fs.writeFileSync(p, JSON.stringify(j, null, 2));
process.stdout.write(removed);
" -- "$target_node" 2>/dev/null)"
    if [ -z "$removed_command" ]; then
        skip "T9: nested command missing → drifted+missingHooks (no UserPromptSubmit command to remove)"; return
    fi
    local out; out="$(detect_drift "$_tmp_home")"
    echo "$out" | run_with_timeout 5 node -e "
let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>{
  const r = JSON.parse(d);
  const removedCommand = process.argv[1];
  if (r.drifted !== true) { console.error('drifted not true: '+JSON.stringify(r)); process.exit(2); }
  const missing = (r.missingHooks && r.missingHooks.UserPromptSubmit) || [];
  const found = missing.some((m) => typeof m === 'string' && m.indexOf(removedCommand) !== -1);
  if (!found) { console.error('missing entry not found for removed command: '+JSON.stringify(r)); process.exit(3); }
  console.log('OK');
});" -- "$removed_command" >/dev/null 2>&1 \
        && pass "T9: nested command missing → drifted+missingHooks" \
        || fail "T9: nested command missing → drifted+missingHooks (out=$out)"
}

# --- T10: extra nested command (superset at nested level) → no drift ----------
# S5-3b: extends T7's "superset is not drift" contract to the nested
# command-array dimension.
run_t10() {
    require_source "$DRIFT_MODULE" "T10: nested superset → no drift" || return
    local _tmp_home; _tmp_home="$(mktemp -d)"; trap 'rm -rf "$_tmp_home"' RETURN
    assemble_current "$_tmp_home"
    if [ ! -f "$_tmp_home/.claude/settings.json" ]; then
        skip "T10: nested superset → no drift (assembler failed)"; return
    fi
    local target_file="$_tmp_home/.claude/settings.json"
    local target_node; target_node="$(to_node_path "$target_file")"
    # Add an extra command to the assembled UserPromptSubmit group — drift check
    # must remain a subset check at the nested level, not equality.
    run_with_timeout 5 node -e "
const fs = require('fs');
const p = process.argv[1];
const j = JSON.parse(fs.readFileSync(p,'utf8'));
if (!j.hooks) j.hooks = {};
if (!Array.isArray(j.hooks.UserPromptSubmit) || j.hooks.UserPromptSubmit.length === 0) {
  j.hooks.UserPromptSubmit = [{ matcher: '', hooks: [] }];
}
j.hooks.UserPromptSubmit[0].hooks.push({ type: 'command', command: 'node \"/some/user/path/user-customization-extra.js\"', timeout: 5 });
fs.writeFileSync(p, JSON.stringify(j, null, 2));
" -- "$target_node" >/dev/null 2>&1
    local out; out="$(detect_drift "$_tmp_home")"
    echo "$out" | run_with_timeout 5 node -e "
let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>{
  const r = JSON.parse(d);
  if (r.drifted !== false) { console.error('drifted not false: '+JSON.stringify(r)); process.exit(2); }
  console.log('OK');
});" >/dev/null 2>&1 \
        && pass "T10: nested superset → no drift" \
        || fail "T10: nested superset → no drift (out=$out)"
}

# --- T17: session-start drift detected → additionalContext contains warning ---
run_t17() {
    require_source "$SESSION_START" "T17: session-start drift warning" || return
    require_source "$DRIFT_MODULE" "T17: session-start drift warning" || return
    local _tmp_home; _tmp_home="$(mktemp -d)"; trap 'rm -rf "$_tmp_home"' RETURN
    mkdir -p "$_tmp_home/.claude"
    # Write an empty/stale settings.json to trigger drift
    echo '{}' > "$_tmp_home/.claude/settings.json"
    local home_node; home_node="$(to_node_path "$_tmp_home")"
    local out
    out=$(printf '{"session_id":"test-846-drift-t17"}' \
        | HOME="$_tmp_home" USERPROFILE="$_tmp_home" \
        run_with_timeout 10 node "$_SCRIPT_CHECKOUT_ROOT_NODE/hooks/session-start.js" 2>&1)
    echo "$out" | run_with_timeout 5 node -e "
let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>{
  let parsed;
  try { parsed = JSON.parse(d); } catch(e) { console.error('not JSON: '+d.slice(0,200)); process.exit(2); }
  const ctx = require('$_SCRIPT_CHECKOUT_ROOT_NODE/tests/lib/hook-context.js').contextOf('session-start.js', 'SessionStart', JSON.stringify(parsed));
  if (!/drift|settings\.json|out of sync|assemble-settings/i.test(ctx)) {
    console.error('no drift warning in additionalContext: '+ctx.slice(0,300)); process.exit(3);
  }
  console.log('OK');
});" >/dev/null 2>&1 \
        && pass "T17: session-start drift warning" \
        || fail "T17: session-start drift warning (out=$(echo "$out" | head -c 300))"
}

# --- T18: session-start no drift → no drift warning ---------------------------
run_t18() {
    require_source "$SESSION_START" "T18: session-start no drift, no warning" || return
    require_source "$DRIFT_MODULE" "T18: session-start no drift, no warning" || return
    local _tmp_home; _tmp_home="$(mktemp -d)"; trap 'rm -rf "$_tmp_home"' RETURN
    assemble_current "$_tmp_home"
    if [ ! -f "$_tmp_home/.claude/settings.json" ]; then
        skip "T18: session-start no drift, no warning (assembler failed)"; return
    fi
    local out
    out=$(printf '{"session_id":"test-846-drift-t18"}' \
        | HOME="$_tmp_home" USERPROFILE="$_tmp_home" \
        run_with_timeout 10 node "$_SCRIPT_CHECKOUT_ROOT_NODE/hooks/session-start.js" 2>&1)
    echo "$out" | run_with_timeout 5 node -e "
let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>{
  let parsed;
  try { parsed = JSON.parse(d); } catch(e) { console.error('not JSON: '+d.slice(0,200)); process.exit(2); }
  const ctx = require('$_SCRIPT_CHECKOUT_ROOT_NODE/tests/lib/hook-context.js').contextOf('session-start.js', 'SessionStart', JSON.stringify(parsed));
  // A 'no drift' state must NOT include the drift-warning phrasing; an empty context proves nothing.
  if (!ctx || /settings\.json drift detected|out of sync|run install\.ps1|assembler stale/i.test(ctx)) {
    console.error('no SessionStart context or unexpected drift warning: '+ctx.slice(0,300)); process.exit(3);
  }
  console.log('OK');
});" >/dev/null 2>&1 \
        && pass "T18: session-start no drift, no warning" \
        || fail "T18: session-start no drift, no warning (out=$(echo "$out" | head -c 300))"
}

# --- T19: assembler idempotency — called twice → same output ------------------
run_t19() {
    if [ ! -f "$SCRIPT_CHECKOUT_ROOT/install/assemble-settings.js" ]; then
        skip "T19: assembler idempotency (assemble-settings.js missing)"; return
    fi
    local _tmp_home; _tmp_home="$(mktemp -d)"; trap 'rm -rf "$_tmp_home"' RETURN
    assemble_current "$_tmp_home"
    if [ ! -f "$_tmp_home/.claude/settings.json" ]; then
        skip "T19: assembler idempotency (first run failed)"; return
    fi
    local first; first="$(cat "$_tmp_home/.claude/settings.json")"
    assemble_current "$_tmp_home"
    local second; second="$(cat "$_tmp_home/.claude/settings.json")"
    if [ "$first" = "$second" ]; then
        pass "T19: assembler idempotency"
    else
        fail "T19: assembler idempotency (output differs between runs)"
    fi
}

run_t1
run_t2
run_t3
run_t4
run_t5
run_t6
run_t7
run_t8
run_t9
run_t10
run_t17
run_t18
run_t19

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -gt 0 ] && exit 1
exit 0
