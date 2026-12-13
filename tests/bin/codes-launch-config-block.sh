#!/usr/bin/env bash
# Tests: bin/codes-launch.sh
# Tags: TL2, bin, codes-launch, config-block, vscode, session-sync, scope:issue-specific
# #2508 S11/S13/S15: codes-launch.sh starts node once — vscode-cc-repair with
# --prune-stub-sessions --prune-incremental [--launch-folder <dir>] and six --config-var specs —
# and reads the CC model pins and SESSION_SYNC from the config block it prints. A block is used
# only when begin/end are present, the count matches, every name appears exactly once and the
# grammar holds; otherwise get-config-var --multi is the fallback, and when that fails too the
# pins are empty and SESSION_SYNC is off. [CC_NATIVE] lines come in FABLE, OPUS, SONNET, HAIKU,
# SUBAGENT order, empty values omitted; values are %XX-decoded; non-block lines pass through.
# TL3 gap: a real VS Code window, the real repair tool and a real .env (stubbed on PATH here).
set -u
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
readonly TMP_ROOT="$(make_tmp)"
harness_isolate "$TMP_ROOT/iso"
trap 'rm -rf "$TMP_ROOT"' EXIT
cd "$TMP_ROOT" || exit 1

SPECS="SESSION_SYNC=off ANTHROPIC_DEFAULT_FABLE_MODEL ANTHROPIC_DEFAULT_OPUS_MODEL ANTHROPIC_DEFAULT_SONNET_MODEL ANTHROPIC_DEFAULT_HAIKU_MODEL CLAUDE_CODE_SUBAGENT_MODEL"

# make_sb -> a mirror checkout with recording stubs: the repair tool prints <sb>/repair-stdout.txt
# and exits with <sb>/repair-exit.txt; get-config-var answers --multi from <sb>/gcv-multi.txt.
# Called as "$(make_sb)" (a subshell), so a counter would never advance: mktemp -d gives each
# call its own fresh dir instead.
make_sb() {
    local sb
    sb="$(mktemp -d "$TMP_ROOT/sb.XXXXXX")"
    mkdir -p "$sb/agents/bin/vscode-cc-repair" "$sb/bin" "$sb/nonode" "$sb/home" "$sb/target"
    cp "$SCRIPT_CHECKOUT_ROOT/bin/codes-launch.sh" "$sb/agents/bin/codes-launch.sh"
    cat > "$sb/agents/bin/vscode-cc-repair/index.js" <<'EOF'
"use strict";
const fs = require("fs");
const path = require("path");
const sb = process.env.CCB_SB;
fs.appendFileSync(path.join(sb, "repair.calls"), JSON.stringify(process.argv.slice(2)) + "\n");
try { process.stdout.write(fs.readFileSync(path.join(sb, "repair-stdout.txt"), "utf8")); } catch (_e) { /* none */ }
let code = 0;
try { code = Number(fs.readFileSync(path.join(sb, "repair-exit.txt"), "utf8").trim()) || 0; } catch (_e) { /* 0 */ }
process.exitCode = code;
EOF
    cat > "$sb/agents/bin/get-config-var" <<EOF
#!/bin/bash
printf '%s\n' "\$*" >> "$sb/gcv.calls"
if [ "\${1:-}" = "--multi" ]; then
    [ -f "$sb/gcv-multi.txt" ] && cat "$sb/gcv-multi.txt"
    exit "\$(cat "$sb/gcv-exit.txt" 2>/dev/null || echo 0)"
fi
exit 0
EOF
    cat > "$sb/agents/bin/session-sync.sh" <<EOF
#!/bin/bash
printf 'was-called %s\n' "\$*" >> "$sb/session-sync.calls"
EOF
    printf '#!/bin/bash\nexit 0\n' > "$sb/agents/bin/wait-vscode-window.sh"
    cat > "$sb/bin/code" <<EOF
#!/bin/bash
for v in ANTHROPIC_DEFAULT_FABLE_MODEL ANTHROPIC_DEFAULT_OPUS_MODEL ANTHROPIC_DEFAULT_SONNET_MODEL ANTHROPIC_DEFAULT_HAIKU_MODEL CLAUDE_CODE_SUBAGENT_MODEL; do
    printf '%s=%s\n' "\$v" "\${!v-UNSET}" >> "$sb/code.env"
    printf '%s' "\${!v-UNSET}" > "$sb/env.\$v"
done
printf 'was-called %s\n' "\$*" >> "$sb/code.calls"
EOF
    printf '#!/bin/bash\necho "node: simulated failure" >&2\nexit 127\n' > "$sb/nonode/node"
    chmod +x "$sb/agents/bin/codes-launch.sh" "$sb/agents/bin/get-config-var" "$sb/agents/bin/session-sync.sh" \
        "$sb/agents/bin/wait-vscode-window.sh" "$sb/bin/code" "$sb/nonode/node"
    printf '%s' "$sb"
}

# launch <sb> <target> [no-node] -> stdout of codes-launch.sh in <sb>/launch.out; waits for code.
launch() {
    local sb="$1" target="$2" path_val="$1/bin:$PATH"
    [ "${3:-}" = "no-node" ] && path_val="$sb/nonode:$sb/bin:$PATH"
    env -u SESSION_SYNC -u CLAUDECODE -u ANTHROPIC_DEFAULT_FABLE_MODEL -u ANTHROPIC_DEFAULT_OPUS_MODEL \
        -u ANTHROPIC_DEFAULT_SONNET_MODEL -u ANTHROPIC_DEFAULT_HAIKU_MODEL -u CLAUDE_CODE_SUBAGENT_MODEL \
        CCB_SB="$(np "$sb")" HOME="$sb/home" USERPROFILE="$sb/home" PATH="$path_val" \
        bash "$RWT" 30 bash "$sb/agents/bin/codes-launch.sh" "$target" > "$sb/launch.out" 2> "$sb/launch.err"
    local i=0
    while [ ! -f "$sb/code.calls" ] && [ "$i" -lt 100 ]; do sleep 0.2; i=$((i + 1)); done
}
# wait_sync <sb> <expect 0|1>: the push follows code in the same background chain.
wait_sync() {
    local i=0
    if [ "$2" = 1 ]; then
        while [ ! -f "$1/session-sync.calls" ] && [ "$i" -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
    else
        sleep 2
    fi
}
# block <line...> -> a well-formed config block around the given var lines.
block() {
    printf '@@config-block v1 begin\n'
    printf '%s\n' "$@"
    printf '@@config-block v1 end %s\n' "$#"
}
GOOD_VARS=(
    "var SESSION_SYNC off =off"
    "var ANTHROPIC_DEFAULT_FABLE_MODEL unrecognized =a%20b%25c"
    "var ANTHROPIC_DEFAULT_OPUS_MODEL unrecognized =claude-opus-5%5B1m%5D"
    "var ANTHROPIC_DEFAULT_SONNET_MODEL unrecognized =x%5Cn"
    "var ANTHROPIC_DEFAULT_HAIKU_MODEL unrecognized ="
    "var CLAUDE_CODE_SUBAGENT_MODEL unrecognized =sub-1"
)
native_lines() { grep '^\[CC_NATIVE\]' "$1/launch.out"; }
has_line() { grep -qxF -- "$2" "$1"; }

case_begin "repair-started-once-with-the-new-flags" "bin/codes-launch.sh"
sb="$(make_sb)"
block "${GOOD_VARS[@]}" > "$sb/repair-stdout.txt"
launch "$sb" "$sb/target"
if [ -f "$sb/repair.calls" ] && [ "$(wc -l < "$sb/repair.calls" | tr -d ' ')" = 1 ]; then pass "repair ran once"; else fail "repair ran once" "$(cat "$sb/repair.calls" 2>/dev/null)"; fi
argv="$(cat "$sb/repair.calls" 2>/dev/null)"
for f in '"--prune-stub-sessions"' '"--prune-incremental"' '"--launch-folder"'; do
    case "$argv" in *"$f"*) pass "argv has $f" ;; *) fail "argv has $f" "$argv" ;; esac
done
case "$argv" in *'"--launch-folder","'*target'"'*) pass "--launch-folder names the target dir" ;; *) fail "--launch-folder names the target dir" "$argv" ;; esac
want_cv=""
for s in $SPECS; do want_cv="$want_cv\"--config-var\",\"$s\","; done
case "${argv//[[\]]/}," in *"$want_cv"*) pass "six --config-var specs in order" ;; *) fail "six --config-var specs in order" "$argv" ;; esac
if [ -f "$sb/gcv.calls" ]; then fail "no get-config-var call on a valid block (node starts once)" "$(cat "$sb/gcv.calls")"; else pass "no get-config-var call on a valid block (node starts once)"; fi
ws="$TMP_ROOT/w-folder-target.code-workspace"
printf '{}' > "$ws"
sb="$(make_sb)"
block "${GOOD_VARS[@]}" > "$sb/repair-stdout.txt"
launch "$sb" "$ws"
case "$(cat "$sb/repair.calls" 2>/dev/null)" in
    *'"--prune-incremental"'*) pass "a workspace file still prunes incrementally" ;;
    *) fail "a workspace file still prunes incrementally" "$(cat "$sb/repair.calls" 2>/dev/null)" ;;
esac
case "$(cat "$sb/repair.calls" 2>/dev/null)" in *'"--launch-folder"'*) fail "no --launch-folder for a workspace file" ;; *) pass "no --launch-folder for a workspace file" ;; esac
# An ordinary file (not a dir, not a .code-workspace) names no folder to prune against.
sb="$(make_sb)"
printf 'x' > "$sb/target/file.txt"
block "${GOOD_VARS[@]}" > "$sb/repair-stdout.txt"
launch "$sb" "$sb/target/file.txt"
case "$(cat "$sb/repair.calls" 2>/dev/null)" in
    *'"--launch-folder"'*) fail "no --launch-folder for an ordinary file" "$(cat "$sb/repair.calls")" ;;
    *'"--prune-incremental"'*) pass "no --launch-folder for an ordinary file" ;;
    *) fail "no --launch-folder for an ordinary file (repair ran)" "$(cat "$sb/repair.calls" 2>/dev/null)" ;;
esac
if [ -f "$sb/code.calls" ]; then pass "an ordinary file still launches code"; else fail "an ordinary file still launches code" "$(cat "$sb/launch.err")"; fi
case_end

case_begin "cc-native-order-decode-and-passthrough" "bin/codes-launch.sh"
sb="$(make_sb)"
{ printf 'already  anthropic.claude-code-1.0.0\n'; block "${GOOD_VARS[@]}"; printf 'prune-summary: pruned=0\n'; } > "$sb/repair-stdout.txt"
launch "$sb" "$sb/target"
want="$(printf '%s\n' '[CC_NATIVE] ANTHROPIC_DEFAULT_FABLE_MODEL=a b%c' '[CC_NATIVE] ANTHROPIC_DEFAULT_OPUS_MODEL=claude-opus-5[1m]' '[CC_NATIVE] ANTHROPIC_DEFAULT_SONNET_MODEL=x\n' '[CC_NATIVE] CLAUDE_CODE_SUBAGENT_MODEL=sub-1')"
assert_eq "$(native_lines "$sb")" "$want"
if has_line "$sb/launch.out" "already  anthropic.claude-code-1.0.0" && has_line "$sb/launch.out" "prune-summary: pruned=0"; then pass "non-block lines pass through"; else fail "non-block lines pass through" "$(cat "$sb/launch.out")"; fi
if grep -qE '^(@@config-block|var )' "$sb/launch.out"; then fail "the block itself is not echoed"; else pass "the block itself is not echoed"; fi
if has_line "$sb/code.env" "ANTHROPIC_DEFAULT_OPUS_MODEL=claude-opus-5[1m]" && has_line "$sb/code.env" "ANTHROPIC_DEFAULT_HAIKU_MODEL=UNSET"; then pass "decoded pins reach code; empty ones stay unset"; else fail "decoded pins reach code; empty ones stay unset" "$(cat "$sb/code.env" 2>/dev/null)"; fi
case_end

case_begin "decoded-values-reach-code-byte-exact" "bin/codes-launch.sh"
# Quotes, ';', a newline and non-ASCII UTF-8 must reach the code process unchanged (no eval).
sb="$(make_sb)"
block "var SESSION_SYNC off =off" "var ANTHROPIC_DEFAULT_FABLE_MODEL unrecognized =it%27s%20%22q%22" \
    "var ANTHROPIC_DEFAULT_OPUS_MODEL unrecognized =a%3Bb%3B%24%28echo%20x%29" "var ANTHROPIC_DEFAULT_SONNET_MODEL unrecognized =l1%0Al2" \
    "var ANTHROPIC_DEFAULT_HAIKU_MODEL unrecognized =%E3%81%82%C3%A9" "var CLAUDE_CODE_SUBAGENT_MODEL unrecognized =q%27%22%3B%20x" > "$sb/repair-stdout.txt"
launch "$sb" "$sb/target"
for row in "ANTHROPIC_DEFAULT_FABLE_MODEL|it's \"q\"" 'ANTHROPIC_DEFAULT_OPUS_MODEL|a;b;$(echo x)' \
    "ANTHROPIC_DEFAULT_SONNET_MODEL|"$'l1\nl2' "ANTHROPIC_DEFAULT_HAIKU_MODEL|"$'\xe3\x81\x82\xc3\xa9' "CLAUDE_CODE_SUBAGENT_MODEL|q'\"; x"; do
    k="${row%%|*}" want="${row#*|}"
    assert_eq "$k=[$(cat "$sb/env.$k" 2>/dev/null)]" "$k=[$want]"
done
case_end

case_begin "session-sync-only-on-kind-on" "bin/codes-launch.sh"
for row in "on|1" "off|0" "unrecognized|0"; do
    kind="${row%|*}" expect="${row#*|}"
    sb="$(make_sb)"
    block "var SESSION_SYNC $kind =x" "${GOOD_VARS[@]:1}" > "$sb/repair-stdout.txt"
    launch "$sb" "$sb/target"
    wait_sync "$sb" "$expect"
    if [ -f "$sb/code.calls" ]; then pass "kind=$kind: code launched"; else fail "kind=$kind: code launched" "$(cat "$sb/launch.err")"; fi
    got=0
    grep -q 'push' "$sb/session-sync.calls" 2>/dev/null && got=1
    assert_eq "kind=$kind push=$got" "kind=$kind push=$expect"
done
case_end

case_begin "invalid-block-falls-back-to-multi" "bin/codes-launch.sh"
FALLBACK="$(block "var SESSION_SYNC on =on" "var ANTHROPIC_DEFAULT_FABLE_MODEL unrecognized =" "var ANTHROPIC_DEFAULT_OPUS_MODEL unrecognized =fallback-opus" "var ANTHROPIC_DEFAULT_SONNET_MODEL unrecognized =" "var ANTHROPIC_DEFAULT_HAIKU_MODEL unrecognized =" "var CLAUDE_CODE_SUBAGENT_MODEL unrecognized =")"
bad_count() { printf '@@config-block v1 begin\n'; printf '%s\n' "${GOOD_VARS[@]}"; printf '@@config-block v1 end 5\n'; }
bad_noend() { printf '@@config-block v1 begin\n'; printf '%s\n' "${GOOD_VARS[@]}"; }
bad_nobegin() { printf '%s\n' "${GOOD_VARS[@]}"; printf '@@config-block v1 end 6\n'; }
bad_dup() { block "${GOOD_VARS[@]}" "var ANTHROPIC_DEFAULT_OPUS_MODEL unrecognized =dup"; }
bad_missing() { block "${GOOD_VARS[@]:0:5}"; }
bad_grammar() { block "${GOOD_VARS[@]:0:5}" "var CLAUDE_CODE_SUBAGENT_MODEL unrecognized =a b"; }
bad_pct_nonhex() { block "${GOOD_VARS[@]:0:5}" "var CLAUDE_CODE_SUBAGENT_MODEL unrecognized =a%G1"; }
bad_pct_short() { block "${GOOD_VARS[@]:0:5}" "var CLAUDE_CODE_SUBAGENT_MODEL unrecognized =sub%4"; }
bad_kind() { block "var SESSION_SYNC bogus =on" "${GOOD_VARS[@]:1}"; }
bad_kind_case() { block "var SESSION_SYNC ON =on" "${GOOD_VARS[@]:1}"; }
bad_none() { :; }
for b in bad_count bad_noend bad_nobegin bad_dup bad_missing bad_grammar bad_pct_nonhex bad_pct_short bad_kind bad_kind_case bad_none; do
    sb="$(make_sb)"
    "$b" > "$sb/repair-stdout.txt"
    [ "$b" = bad_none ] && echo 1 > "$sb/repair-exit.txt"
    printf '%s\n' "$FALLBACK" > "$sb/gcv-multi.txt"
    launch "$sb" "$sb/target"
    wait_sync "$sb" 1
    case "$(cat "$sb/gcv.calls" 2>/dev/null)" in
        "--multi $SPECS"*) pass "$b: get-config-var --multi with the six specs" ;;
        *) fail "$b: get-config-var --multi with the six specs" "$(cat "$sb/gcv.calls" 2>/dev/null)" ;;
    esac
    assert_eq "$b: $(native_lines "$sb")" "$b: [CC_NATIVE] ANTHROPIC_DEFAULT_OPUS_MODEL=fallback-opus"
    if grep -q push "$sb/session-sync.calls" 2>/dev/null; then pass "$b: SESSION_SYNC from the fallback"; else fail "$b: SESSION_SYNC from the fallback"; fi
done
case_end

case_begin "valid-block-with-repair-exit-1-is-used" "bin/codes-launch.sh"
# The repair exit code does not decide validity: a valid block printed before exit 1 is used as is.
sb="$(make_sb)"
block "var SESSION_SYNC on =on" "${GOOD_VARS[@]:1}" > "$sb/repair-stdout.txt"
echo 1 > "$sb/repair-exit.txt"
printf '%s\n' "$FALLBACK" > "$sb/gcv-multi.txt"
launch "$sb" "$sb/target"
wait_sync "$sb" 1
if [ -f "$sb/gcv.calls" ]; then fail "no fallback call" "$(cat "$sb/gcv.calls")"; else pass "no fallback call"; fi
assert_eq "$(native_lines "$sb" | head -2 | tail -1)" "[CC_NATIVE] ANTHROPIC_DEFAULT_OPUS_MODEL=claude-opus-5[1m]"
if has_line "$sb/code.env" "ANTHROPIC_DEFAULT_OPUS_MODEL=claude-opus-5[1m]"; then pass "code gets the block's pins"; else fail "code gets the block's pins" "$(cat "$sb/code.env" 2>/dev/null)"; fi
if grep -q push "$sb/session-sync.calls" 2>/dev/null; then pass "SESSION_SYNC from the block"; else fail "SESSION_SYNC from the block"; fi
case_end

case_begin "invalid-block-and-invalid-fallback-leave-all-empty" "bin/codes-launch.sh"
# S11: when --multi also returns an invalid block, every value is empty and SESSION_SYNC is off.
sb="$(make_sb)"
bad_count > "$sb/repair-stdout.txt"
{ printf '@@config-block v1 begin\n'; printf '%s\n' "var SESSION_SYNC on =on" "${GOOD_VARS[@]:1}"; printf '@@config-block v1 end 9\n'; } > "$sb/gcv-multi.txt"
launch "$sb" "$sb/target"
wait_sync "$sb" 0
case "$(cat "$sb/gcv.calls" 2>/dev/null)" in "--multi $SPECS"*) pass "the fallback was called" ;; *) fail "the fallback was called" "$(cat "$sb/gcv.calls" 2>/dev/null)" ;; esac
assert_eq "native=[$(native_lines "$sb")]" "native=[]"
if [ -f "$sb/code.calls" ]; then pass "code still launches"; else fail "code still launches" "$(cat "$sb/launch.err")"; fi
if grep -q '=UNSET$' "$sb/code.env" 2>/dev/null && ! grep -qv '=UNSET$' "$sb/code.env"; then pass "every pin is unset in code"; else fail "every pin is unset in code" "$(cat "$sb/code.env" 2>/dev/null)"; fi
if [ -f "$sb/session-sync.calls" ]; then fail "SESSION_SYNC is off"; else pass "SESSION_SYNC is off"; fi
case_end

case_begin "no-node-and-failed-fallback-launch-plain" "bin/codes-launch.sh"
sb="$(make_sb)"
echo 64 > "$sb/gcv-exit.txt"
launch "$sb" "$sb/target" no-node
wait_sync "$sb" 0
if [ -f "$sb/code.calls" ]; then pass "code still launches"; else fail "code still launches" "$(cat "$sb/launch.err")"; fi
assert_eq "native=[$(native_lines "$sb")]" "native=[]"
if [ -f "$sb/session-sync.calls" ]; then fail "SESSION_SYNC is off when nothing resolves"; else pass "SESSION_SYNC is off when nothing resolves"; fi
case "$(cat "$sb/gcv.calls" 2>/dev/null)" in "--multi "*) pass "the fallback was tried" ;; *) fail "the fallback was tried" "$(cat "$sb/gcv.calls" 2>/dev/null)" ;; esac
case_end

echo
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -eq 0 ]
