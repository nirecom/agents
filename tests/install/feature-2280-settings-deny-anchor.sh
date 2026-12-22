#!/usr/bin/env bash
# tests/install/feature-2280-settings-deny-anchor.sh
# Tests: settings.json
# Tags: settings, permissions, deny, ssot, scope:issue-specific, pwsh-not-required, TL2, ask, unrunnable, sentinel, glossary, workflow-abort, regression-2920, this-pr-finding-accepted, regression-3145, accept-answer
#
# Run wrapped: bin/run-with-timeout.sh 120 bash tests/install/feature-2280-settings-deny-anchor.sh
#
# THE INCIDENT (#2280): `*` in `Bash(*push --force*)` matched narration text, not only
# real git invocations, causing false-positive blocks on harmless commands.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SETTINGS="$SCRIPT_CHECKOUT_ROOT/settings.json"
PART_DIR="$SCRIPT_CHECKOUT_ROOT/tests/install/feature-2280-settings-deny-anchor"

# CONTRACT: MUST-trigger rules are anchored to the four git invocation forms (bare /
# `git -C *` / `git -c *` / `git --no-pager`). OPTIONAL rm/find/sudo/docker/aws family
# keeps leading `*` (sudo/env/xargs prefix safety). cd-compound forms are NOT matched
# (P13-P37 = NO-MATCH); bash-guard denies the chain operator itself instead.
# OUT OF SCOPE: deployed ~/.claude/settings.json drift, JSON re-assembly, #2266 redesign.

. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

PEND=0
ROWS=0

# fail/assert_eq stay local, after the harness: the detail line and <name> <want> <got> order differ.
fail() { echo "FAIL: $1"; [ -n "${2:-}" ] && echo "    detail: $2"; FAIL=$((FAIL + 1)); }
pend() { echo "PEND: $1"; [ -n "${2:-}" ] && echo "    detail: $2"; PEND=$((PEND + 1)); }

assert_eq() {
    local name="$1" want="$2" got="$3"
    if [ "$want" = "$got" ]; then echo "PASS: $name"; PASS=$((PASS + 1))
    else echo "FAIL: $name -- want [$want] got [$got]"; FAIL=$((FAIL + 1)); fi
}

# TL3 gap (what this test does NOT catch):
# - Whether the HOST permission engine reaches the same verdict: matcher.sh is an
#   approximation of the host's glob matching, pinned only by the C1-C14 table.
# - Whether a deny verdict actually blocks the tool call in a live session.
# - Whether `runInTerminal` / `runCommands` (VS Code terminal) consult these rules at all --
#   a known hole recorded in docs/architecture/claude-code/settings.md.
# Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight
# via bin/check-verification-gate.sh category: hook-registration.

TMPROOT="$(mktemp -d "${TMPDIR:-/tmp}/sd-2280.XXXXXX")" || { echo "FAIL: harness -- mktemp -d failed"; exit 1; }
trap 'rm -rf "$TMPROOT"' EXIT

. "$PART_DIR/matcher.sh"

# CONFIG-DEPENDENT BRANCH, pinned explicitly rather than read from ambient state: whether
# the anchored MUST-trigger rules are deployed in settings.json yet. Until write-code lands
# them, rows that can only pass under anchoring are reported PEND instead of FAIL, so the
# table is authored and reviewable ahead of the implementation without turning run-all red.

# BIDIRECTIONAL check, not a single presence read: a lone "new rule present?" test would
# silently fold a revert or partial landing (old rule back, or both present) into
# ANCHORED=0 -- all PEND, never FAIL. Reading both literals lets "both present" be caught
# as its own inconsistent state below instead of being absorbed into a branch that hides it.
OLD_RULE_PRESENT=0
NEW_RULE_PRESENT=0
deny_list_has "$SETTINGS" "*push --force" && OLD_RULE_PRESENT=1
deny_list_has "$SETTINGS" "git push --force" && NEW_RULE_PRESENT=1
if [ "$OLD_RULE_PRESENT" = "1" ] && [ "$NEW_RULE_PRESENT" = "1" ]; then
    echo "FAIL: harness -- settings.json carries BOTH Bash(*push --force) (pre-fix) and"
    echo "    Bash(git push --force) (post-fix) -- inconsistent/partial #2280 landing"
    exit 1
fi
# THIRD STATE: neither literal present. Not "not yet fixed" (that is OLD=1/NEW=0) -- the
# force-push deny protection itself is gone, e.g. write-code landed a differently-spelled
# rule. Folding this into ANCHORED=0 would let ~130 depends-on-anchoring rows PEND silently
# forever (exit 0) without ever having verified the fix landed correctly.
if [ "$OLD_RULE_PRESENT" = "0" ] && [ "$NEW_RULE_PRESENT" = "0" ]; then
    echo "FAIL: harness -- settings.json carries NEITHER Bash(*push --force) (pre-fix) nor"
    echo "    Bash(git push --force) (post-fix) -- force-push deny protection is missing entirely"
    exit 1
fi
ANCHORED="$NEW_RULE_PRESENT"

# <depends-on-anchoring> is yes/no: "yes" means this row's correct verdict only holds
# once the anchored rules are deployed (P/N series -- a mismatch under ANCHORED=0 is
# expected and PENDs); "no" means the row's verdict is invariant either way (O/L series,
# and the G-series members that turned out independent -- a mismatch is a real bug and
# FAILs immediately regardless of ANCHORED). Round-4 fix: this used to be unconditional,
# which let a genuinely-wrong "no"-class row (G5) hide behind PEND for two review round passes.
check_deny_row() { # <id> <command> <target-deny-pattern|any> <MATCHED|NO-MATCH> <depends-on-anchoring>
    local id="$1" cmd="$2" pat="$3" want="$4" depends="$5" got detail
    ROWS=$((ROWS + 1))
    dp_get "$id" # the caller queued ($id, $SETTINGS, $cmd) and ran the batch
    got="$DENY_VERDICT"
    detail="cmd=[$cmd] target-pattern=[$pat]"
    if [ "$got" != "$want" ]; then
        if [ "$ANCHORED" = "0" ] && [ "$depends" = "yes" ]; then
            pend "$id -- want [$want] got [$got]" "$detail (needs the anchored deny rules; write-code pending)"
        else
            fail "$id -- want [$want] got [$got]" "$detail hits=[$DENY_HITS]"
        fi
        return 0
    fi
    # A row naming its target pattern must MATCH *through that pattern*, not through some
    # wider rule that happens to swallow the command -- an overbroad implementation would
    # otherwise turn the whole MATCHED half of the table green. Enforceable only once the
    # rule is deployed; under ANCHORED=0 the target does not exist yet, so the row settles
    # on the verdict alone. `any` opts out where no single rule is the intended one.
    if [ "$want" = "MATCHED" ] && [ "$pat" != "any" ]; then
        if deny_list_has "$SETTINGS" "$pat"; then
            if deny_hits_contain "$pat"; then pass "$id ($want via Bash($pat))"
            else fail "$id -- Bash($pat) is deployed but was not the rule that matched" "$detail hits=[$DENY_HITS]"; fi
            return 0
        fi
        if [ "$ANCHORED" = "1" ]; then
            fail "$id -- the anchored rules landed but Bash($pat) is absent from permissions.deny" \
                "$detail hits=[$DENY_HITS]"
            return 0
        fi
    fi
    pass "$id ($want)"
}

. "$PART_DIR/regression-cases.sh"
. "$PART_DIR/cases-2617-overmatch.sh"

t_mirror_crosscheck
t_matcher_robustness
t_deny_regression_table
t_launch_form_completeness
t_bug_reproduction_evidence
t_row_well_formed_selftest
t_2617_overmatch

# #2403: the read-only allow enumeration (former lines 21-75) retired into bash-guard's N3-N5
# classes. Checked as a CLASS (any cmd0 / git read spelling), not a line list, so a re-added
# variant spelling (`Bash(git log*)`) fails too; permissions.allow only -- deny is untouched.
# RA_KEPT: every permissions.allow entry OUTSIDE the retired block (former lines 21-75), all 68,
# so the retirement cannot take a non-read-only entry with it. Heredoc: entries carry quotes.
RA_KEPT="$(cat <<'KEPT'
["Read(**/.env.example)","Read(**/.env.sample)","Read(**/.env.template)","Read(**/.env.dist)",
 "Grep(**/.env.example)","Grep(**/.env.sample)","Grep(**/.env.template)","Grep(**/.env.dist)",
 "Bash(git add .)","Bash(git add -A)","Bash(git add *)","Bash(git -C * add *)",
 "Bash(git push)","Bash(git push origin *)","Bash(git -C * push)","Bash(git -C * push origin *)",
 "Bash(git -C * push -u origin *)","Bash(git push -u origin *)",
 "Bash(git push *--force-with-lease=*:*)","Bash(git -C * push *--force-with-lease=*:*)",
 "Bash(git --no-pager push *--force-with-lease=*:*)",
 "Bash(git fetch origin *)","Bash(git -C * fetch origin *)",
 "Bash(git fetch --prune origin)","Bash(git -C * fetch --prune origin)",
 "Bash(git pull --rebase --autostash origin *)","Bash(git -C * pull --rebase --autostash origin *)",
 "Write(**/.git/info/pending-branch-delete)",
 "Bash(Remove-Item -LiteralPath \"**\\.git\\info\\pending-branch-delete\")",
 "Bash(rm \"**/.git/info/pending-branch-delete\")",
 "Bash(git commit *)","Bash(git -C * commit *)","Bash(cd * && git commit *)",
 "Bash(chmod +x *.sh)","Bash(chmod +x */hooks/*)",
 "Bash(echo \"<<WORKFLOW_MARK_STEP_*>>\")","Bash(echo '<<WORKFLOW_MARK_STEP_*>>')",
 "Bash(echo \"<<WORKFLOW_RESEARCH_NOT_NEEDED: *>>\")","Bash(echo \"<<WORKFLOW_OUTLINE_NOT_NEEDED: *>>\")",
 "Bash(echo \"<<WORKFLOW_DETAIL_NOT_NEEDED: *>>\")","Bash(echo \"<<WORKFLOW_RUN_TESTS_NOT_NEEDED: *>>\")",
 "Bash(echo \"<<WORKFLOW_ENFORCE_WORKTREE_ON: *>>\")","Bash(echo \"<<WORKFLOW_ENFORCE_WORKFLOW_ON: *>>\")",
 "Bash(echo \"<<WORKFLOW_NEXT_STEP_PAUSE: *>>\")","Bash(echo \"<<WORKFLOW_NEXT_STEP_RESUME: *>>\")",
 "Bash(echo \"<<WORKFLOW_ISSUE_CLOSE_VERIFIED_END: *>>\")","Bash(doc-append *)",
 "Write(**/tests/**)","Edit(**/tests/**)","WebSearch",
 "WebFetch(domain:developer.mozilla.org)","WebFetch(domain:docs.python.org)","WebFetch(domain:learn.microsoft.com)",
 "WebFetch(domain:man7.org)","WebFetch(domain:docs.anthropic.com)","WebFetch(domain:platform.openai.com)",
 "WebFetch(domain:ai.google.dev)","WebFetch(domain:docs.github.com)","WebFetch(domain:github.com)",
 "WebFetch(domain:code.claude.com)","WebFetch(domain:platform.claude.com)","WebFetch(domain:anthropic.com)",
 "WebFetch(domain:modelcontextprotocol.io)","WebFetch(domain:spec.modelcontextprotocol.io)",
 "WebFetch(domain:code.visualstudio.com)",
 "Bash(node * hooks/cleanup-orphan-dir.js *)","Bash(node *\\hooks\\cleanup-orphan-dir.js *)",
 "mcp__codegraph__codegraph_explore"]
KEPT
)"
export RA_KEPT
# One node emits all four modes as NUL-delimited records (retired, kept, kept-count, extra);
# a load error is emitted for every mode, exactly as each per-mode call used to print it.
RETIRED_ALLOW_JS='
const fs = require("fs");
const settingsPath = process.argv[process.argv.length - 1];
const MODES = ["retired", "kept", "kept-count", "extra"];
const emit = (vals) => process.stdout.write(vals.map((v) => String(v) + "\0").join(""));
let allow, KEPT;
try { allow = JSON.parse(fs.readFileSync(settingsPath, "utf8")).permissions.allow; }
catch (e) { emit(MODES.map(() => "ERROR:unreadable-settings")); process.exit(0); }
if (!Array.isArray(allow)) { emit(MODES.map(() => "ERROR:no-allow-array")); process.exit(0); }
try { KEPT = JSON.parse(process.env.RA_KEPT || ""); } catch (e) { emit(MODES.map(() => "ERROR:bad-RA_KEPT")); process.exit(0); }
const RETIRED = /^Bash\((cd \* && )?(git (-C \* )?(status|log|diff|show|branch|tag|remote|rev-parse|stash)|head|tail|less|wc|file|stat|ls|find|tree|du|df|grep|rg|ag|which|type|command|uname|pwd)\b/;
emit([
  allow.filter((e) => typeof e === "string" && RETIRED.test(e)).join(","),
  KEPT.filter((e) => !allow.includes(e)).join(","),
  KEPT.length,
  allow.filter((e) => !KEPT.includes(e)).length,
]);
'
t_retired_readonly_allow() {
    local ra=()
    dp_node_path "$SETTINGS"
    mapfile -d '' -t ra < <(node -e "$RETIRED_ALLOW_JS" "$DP_NODE_PATH")
    if (( ${#ra[@]} != 4 )); then
        echo "FAIL: harness -- retired-allow batch returned ${#ra[@]} records (want 4)"; exit 1
    fi
    ROWS=$((ROWS + 1))
    assert_eq "RA1: no read-only Bash allow spelling (git read / ls / grep / find ...) remains in permissions.allow" \
        "" "${ra[0]}"
    ROWS=$((ROWS + 1))
    assert_eq "RA2: every non-read-only allow entry (all 68 outside the retired block) is kept" \
        "" "${ra[1]}"
    ROWS=$((ROWS + 1))
    assert_eq "RA2b: the pinned kept list itself is complete (vacuity guard)" \
        "68" "${ra[2]}"
    ROWS=$((ROWS + 1))
    assert_eq "RA4: permissions.allow is exactly the kept set (nothing beyond the 68 remains)" \
        "0" "${ra[3]}"
    ROWS=$((ROWS + 1))
    if deny_list_has "$SETTINGS" "git push --force"; then pass "RA3: the force-push deny survives the allow retirement"
    else fail "RA3: the force-push deny survives the allow retirement" "Bash(git push --force) missing from permissions.deny"; fi
}
t_retired_readonly_allow

# #2501 D5-7: the UNRUNNABLE accept sentinel completes run_tests without a green run, so it
# must always prompt (permissions.ask), never auto-run via an allow rule. The node step
# re-homes permissions.allow / permissions.ask as `deny` arrays in fixture files so the
# shared matcher (DENY_MATCH_JS) answers both questions, rather than a second copy of it.
UA_RULE='Bash(echo "<<WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED: *>>")'
UA_CMD='echo "<<WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED: answer=12>>"'
UA_SPLIT_JS='
const fs = require("fs");
const [settingsPath, outDir, rule] = process.argv.slice(-3);
let p;
try { p = JSON.parse(fs.readFileSync(settingsPath, "utf8")).permissions || {}; }
catch (e) { process.stdout.write("ERROR:unreadable-settings\0"); process.exit(0); }
const arr = (v) => (Array.isArray(v) ? v : []);
for (const k of ["allow", "ask"]) {
  fs.writeFileSync(outDir + "/ua-" + k + "-as-deny.json", JSON.stringify({ permissions: { deny: arr(p[k]) } }));
}
process.stdout.write(String(arr(p.ask).includes(rule)) + "\0");
'
# #3067: the same three rows for every user-approval sentinel that completes run_tests without a
# green run; <label> names the sentinel, <sub> is the fixture subdir that keeps the splits apart.
t_unrunnable_accept_ask() { # <label> <sub> <rule> <cmd>
    local label="$1" sub="$2" rule="$3" cmd="$4" ua=() tmp_np
    mkdir -p "$TMPROOT/$sub"
    dp_node_path "$TMPROOT"; tmp_np="$DP_NODE_PATH/$sub"
    dp_node_path "$SETTINGS"
    mapfile -d '' -t ua < <(node -e "$UA_SPLIT_JS" "$DP_NODE_PATH" "$tmp_np" "$rule")
    if (( ${#ua[@]} != 1 )) || [[ "${ua[0]}" == ERROR:* ]]; then
        echo "FAIL: harness -- $label split returned [${ua[*]}]"; exit 1
    fi
    ROWS=$((ROWS + 1))
    assert_eq "UA1 ($label): permissions.ask carries the exact sentinel rule" "true" "${ua[0]}"
    dp_req "$sub-allow" "$tmp_np/ua-allow-as-deny.json" "$cmd"
    dp_req "$sub-ask" "$tmp_np/ua-ask-as-deny.json" "$cmd"
    dp_run "$label"
    ROWS=$((ROWS + 1))
    dp_get "$sub-allow"
    assert_eq "UA2 ($label): no permissions.allow Bash rule auto-approves the sentinel (hits: ${DENY_HITS:-none})" \
        "NO-MATCH" "$DENY_VERDICT"
    ROWS=$((ROWS + 1))
    dp_get "$sub-ask"
    assert_eq "UA3 ($label): the permissions.ask rule matches the sentinel command" "MATCHED" "$DENY_VERDICT"
}
t_unrunnable_accept_ask "unrunnable-accept" "ua" "$UA_RULE" "$UA_CMD"

# Retired accept sentinels: settings.json carries no ask row for them and no allow rule either.
# #2688: the baseline accept sentinel (#2517) -- run_tests completes from the recorded baseline evidence.
# #3093: the baseline-unobserved accept sentinel (#3067) -- block rows take the generic unrunnable exit.
BA_RULE='Bash(echo "<<WORKFLOW_RUN_TESTS_BASELINE_ACCEPTED: *>>")'
BA_CMD='echo "<<WORKFLOW_RUN_TESTS_BASELINE_ACCEPTED: fails on main too>>"'
UO_RULE='Bash(echo "<<WORKFLOW_RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED: *>>")'
UO_CMD='echo "<<WORKFLOW_RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED: answer=7>>"'
t_retired_accept_ask() { # <id> <label> <sub> <rule> <cmd>
    local id="$1" label="$2" sub="$3" rule="$4" cmd="$5" ba=() tmp_np
    dp_node_path "$TMPROOT"; tmp_np="$DP_NODE_PATH/$sub"
    mkdir -p "$TMPROOT/$sub"
    dp_node_path "$SETTINGS"
    mapfile -d '' -t ba < <(node -e "$UA_SPLIT_JS" "$DP_NODE_PATH" "$tmp_np" "$rule")
    if (( ${#ba[@]} != 1 )) || [[ "${ba[0]}" == ERROR:* ]]; then
        echo "FAIL: harness -- $label split returned [${ba[*]}]"; exit 1
    fi
    ROWS=$((ROWS + 1))
    assert_eq "${id}1: permissions.ask no longer carries the retired $label sentinel rule" "false" "${ba[0]}"
    dp_req "$sub-allow" "$tmp_np/ua-allow-as-deny.json" "$cmd"
    dp_req "$sub-ask" "$tmp_np/ua-ask-as-deny.json" "$cmd"
    dp_run "$label"
    ROWS=$((ROWS + 1))
    dp_get "$sub-allow"
    assert_eq "${id}2: no permissions.allow Bash rule auto-approves the retired $label sentinel (hits: ${DENY_HITS:-none})" \
        "NO-MATCH" "$DENY_VERDICT"
    ROWS=$((ROWS + 1))
    dp_get "$sub-ask"
    assert_eq "${id}3: no permissions.ask rule is left for the retired $label sentinel (hits: ${DENY_HITS:-none})" \
        "NO-MATCH" "$DENY_VERDICT"
}
t_retired_accept_ask "BA" "baseline-accept" "ba" "$BA_RULE" "$BA_CMD"
t_retired_accept_ask "UO" "baseline-unobserved-accept" "uo" "$UO_RULE" "$UO_CMD"

# #2529: the glossary accept sentinel grants a pending glossary drift finding, so it is the same
# class as BA above -- ask always, never allow, never deny (the user must be able to run it).
GA_RULE='Bash(echo "<<WORKFLOW_GLOSSARY_ACCEPTED: *>>")'
GA_CMD='echo "<<WORKFLOW_GLOSSARY_ACCEPTED: term=worktree stage=docs — quoted from upstream>>"'
t_glossary_accept_ask() {
    local ga=() tmp_np
    dp_node_path "$TMPROOT"; tmp_np="$DP_NODE_PATH/ga"
    mkdir -p "$TMPROOT/ga"
    dp_node_path "$SETTINGS"
    mapfile -d '' -t ga < <(node -e "$UA_SPLIT_JS" "$DP_NODE_PATH" "$tmp_np" "$GA_RULE")
    if (( ${#ga[@]} != 1 )) || [[ "${ga[0]}" == ERROR:* ]]; then
        echo "FAIL: harness -- glossary-accept split returned [${ga[*]}]"; exit 1
    fi
    ROWS=$((ROWS + 1))
    assert_eq "GA1: permissions.ask carries the exact GLOSSARY_ACCEPTED sentinel rule" "true" "${ga[0]}"
    dp_req ga-allow "$tmp_np/ua-allow-as-deny.json" "$GA_CMD"
    dp_req ga-ask "$tmp_np/ua-ask-as-deny.json" "$GA_CMD"
    dp_req ga-deny "$SETTINGS" "$GA_CMD"
    dp_run "glossary-accept"
    ROWS=$((ROWS + 1))
    dp_get ga-allow
    assert_eq "GA2: no permissions.allow Bash rule auto-approves the glossary accept sentinel (hits: ${DENY_HITS:-none})" \
        "NO-MATCH" "$DENY_VERDICT"
    ROWS=$((ROWS + 1))
    dp_get ga-ask
    assert_eq "GA3: the permissions.ask rule matches the glossary accept sentinel command" "MATCHED" "$DENY_VERDICT"
    ROWS=$((ROWS + 1))
    dp_get ga-deny
    assert_eq "GA4: no permissions.deny rule blocks the glossary accept sentinel (hits: ${DENY_HITS:-none})" \
        "NO-MATCH" "$DENY_VERDICT"
}
t_glossary_accept_ask

# #2920: the abort sentinel ends a workflow without a deliverable, so it is the GA class too --
# ask always, never allow, never deny.
AV_RULE='Bash(echo "<<WORKFLOW_ABORT_ACCEPTED: *>>")'
AV_CMD='echo "<<WORKFLOW_ABORT_ACCEPTED: user stopped — direction changed>>"'
t_abort_accepted_ask() {
    local av=() tmp_np
    dp_node_path "$TMPROOT"; tmp_np="$DP_NODE_PATH/av"
    mkdir -p "$TMPROOT/av"
    dp_node_path "$SETTINGS"
    mapfile -d '' -t av < <(node -e "$UA_SPLIT_JS" "$DP_NODE_PATH" "$tmp_np" "$AV_RULE")
    if (( ${#av[@]} != 1 )) || [[ "${av[0]}" == ERROR:* ]]; then
        echo "FAIL: harness -- abort-accepted split returned [${av[*]}]"; exit 1
    fi
    ROWS=$((ROWS + 1))
    assert_eq "AV1: permissions.ask carries the exact WORKFLOW_ABORT_ACCEPTED sentinel rule" "true" "${av[0]}"
    dp_req av-allow "$tmp_np/ua-allow-as-deny.json" "$AV_CMD"
    dp_req av-ask "$tmp_np/ua-ask-as-deny.json" "$AV_CMD"
    dp_req av-deny "$SETTINGS" "$AV_CMD"
    dp_run "abort-accepted"
    ROWS=$((ROWS + 1))
    dp_get av-allow
    assert_eq "AV2: no permissions.allow Bash rule auto-approves the abort sentinel (hits: ${DENY_HITS:-none})" \
        "NO-MATCH" "$DENY_VERDICT"
    ROWS=$((ROWS + 1))
    dp_get av-ask
    assert_eq "AV3: the permissions.ask rule matches the abort sentinel command" "MATCHED" "$DENY_VERDICT"
    ROWS=$((ROWS + 1))
    dp_get av-deny
    assert_eq "AV4: no permissions.deny rule blocks the abort sentinel (hits: ${DENY_HITS:-none})" \
        "NO-MATCH" "$DENY_VERDICT"
}
t_abort_accepted_ask

# #3145: the this-pr finding accept sentinel settles an unsettled this-pr finding in place of a fix,
# so it is the AV class too -- ask always, never allow, never deny.
TP_RULE='Bash(echo "<<WORKFLOW_THIS_PR_FINDING_ACCEPTED: *>>")'
TP_CMD='echo "<<WORKFLOW_THIS_PR_FINDING_ACCEPTED: key=0a1b2c3d user accepts leaving it as is>>"'
t_this_pr_finding_accepted_ask() {
    local tp=() tmp_np
    dp_node_path "$TMPROOT"; tmp_np="$DP_NODE_PATH/tp"
    mkdir -p "$TMPROOT/tp"
    dp_node_path "$SETTINGS"
    mapfile -d '' -t tp < <(node -e "$UA_SPLIT_JS" "$DP_NODE_PATH" "$tmp_np" "$TP_RULE")
    if (( ${#tp[@]} != 1 )) || [[ "${tp[0]}" == ERROR:* ]]; then
        echo "FAIL: harness -- this-pr-finding-accepted split returned [${tp[*]}]"; exit 1
    fi
    ROWS=$((ROWS + 1))
    assert_eq "AV1-TP: permissions.ask carries the exact WORKFLOW_THIS_PR_FINDING_ACCEPTED sentinel rule" "true" "${tp[0]}"
    dp_req tp-allow "$tmp_np/ua-allow-as-deny.json" "$TP_CMD"
    dp_req tp-ask "$tmp_np/ua-ask-as-deny.json" "$TP_CMD"
    dp_req tp-deny "$SETTINGS" "$TP_CMD"
    dp_run "this-pr-finding-accepted"
    ROWS=$((ROWS + 1))
    dp_get tp-allow
    assert_eq "AV2-TP: no permissions.allow Bash rule auto-approves the this-pr finding accept sentinel (hits: ${DENY_HITS:-none})" \
        "NO-MATCH" "$DENY_VERDICT"
    ROWS=$((ROWS + 1))
    dp_get tp-ask
    assert_eq "AV3-TP: the permissions.ask rule matches the this-pr finding accept sentinel command" "MATCHED" "$DENY_VERDICT"
    ROWS=$((ROWS + 1))
    dp_get tp-deny
    assert_eq "AV4-TP: no permissions.deny rule blocks the this-pr finding accept sentinel (hits: ${DENY_HITS:-none})" \
        "NO-MATCH" "$DENY_VERDICT"
}
t_this_pr_finding_accepted_ask

# EXECUTED-ROW BUDGET. Every table increments ROWS; a drifted delimiter or an early return
# in front of a loop would otherwise leave a file that counts only its failures reporting green.
# crosscheck 14 (one verdict row each; the allow-module agreement row retired with #2264) + robustness 13 (12 + E4b shape pin) + regression table 80 (61 prior +
# N6-N13 MUST-trigger narration rows + L6-L15 sanctioned-command counterweights + P37
# refspec compound tail) + launch-form completeness 80 (20 triggers x 4 launch forms -- #2617
# covers every retained push floor row, incl. the positional `*-f` / `*-f *`; PEND under ANCHORED=0) +
# bug-reproduction-evidence 1 + row_is_well_formed selftest 4 + retired read-only allow 5 (#2403) + unrunnable-accept ask 3 (#2501) +
# baseline-accept retired 3 (#2688) + glossary-accept ask 4 (#2529) + 2617 over-match 49 (#2617; OV7 adds 4 positional `*-f *` MATCHED rows)
# + abort-accepted ask 4 (#2920) + baseline-unobserved-accept retired 3 (#3067 ask, retired by #3093) + this-pr-finding-accepted ask 4 (#3145).
ROWS_EXPECTED=268
assert_eq "T-budget: every table executed its full row count" "$ROWS_EXPECTED" "$ROWS"

echo ""
if [ "$ANCHORED" = "0" ]; then
    echo "NOTE: settings.json still carries the pre-fix leading-\`*\` deny rules"
    echo "      (no literal \"Bash(git push --force)\" in permissions.deny)."
    echo "      $PEND row(s) that require the anchored rules are reported PEND, not FAIL."
    echo "      They become enforced automatically once write-code lands Step 1-3."
fi
echo "Total: $PASS passed, $FAIL failed, $PEND pending-implementation"
[ "$FAIL" -gt 0 ] && exit 1
exit 0
