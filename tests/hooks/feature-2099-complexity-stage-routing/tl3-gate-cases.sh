#!/bin/bash
# tests/hooks/feature-2099-complexity-stage-routing/tl3-gate-cases.sh
# Tests: tests/skills/TL3-complexity-stage-routing-live-judge.sh, bin/select-tests.sh, tests/hooks/feature-2099-complexity-stage-routing/_lib.sh
# Tags: complexity, routing, tl3, skip-gate, test-infra, scope:issue-specific
# Sourced by ../feature-2099-complexity-stage-routing-consumers.sh — helpers come from _lib.sh.
# The GATE-OFF branch of the RUN_TL3-gated cases, covered deterministically here
# (rules/test/claude-e2e.md: both branches of a config-gated behaviour need
# coverage). Nothing below spends a token: it drives the gate, never the judge.

D2099G_LANE="$SCRIPT_CHECKOUT_ROOT/tests/skills/TL3-complexity-stage-routing-live-judge.sh"
# shellcheck source=../../lib/repo-settings-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/repo-settings-fixture.sh"

# GATE-1: with RUN_TL3 off the lane must SKIP the runner's way — exit 77, which
# tests/run-all.sh counts as SKIP. Exit 0 would be the false green: a lane that
# reports success without having run a single live case.
d2099g_lane_skips_when_off() {
    local rc=0 out
    if [ ! -f "$D2099G_LANE" ]; then
        fail "GATE-1 the RUN_TL3-ON lane is missing at $D2099G_LANE — the #2099 live cases have no CI hook"
        return
    fi
    out=$(RUN_TL3=off run_with_timeout bash "$D2099G_LANE" 2>&1) || rc=$?
    assert_eq "GATE-1 the lane exits 77 (the runner's SKIP code) when RUN_TL3 is off" "77" "$rc"
    assert_not_contains "GATE-2 ... without having run the suite behind the gate" "=== Results ===" "$out"
}

# GATE-3: being selectable is what makes the lane more than opt-in. bin/select-tests.sh
# appends the expensive tier by the TL3- FILENAME PREFIX at any depth under tests/
# (bin/select-tests.sh, TL3- selection) — the same expression is re-run here, so a
# rename that drops the lane out of the tier fails. The lane lives in tests/skills/.
d2099g_lane_is_selected() {
    local found selector
    found=$(find "$SCRIPT_CHECKOUT_ROOT/tests" -type f -name "TL3-*.sh" | grep -c "/$(basename "$D2099G_LANE")\$")
    assert_eq "GATE-3 the lane matches the TL3 tier's own selection expression" "1" "$found"
    selector=$(grep -c 'TL3-' "$SCRIPT_CHECKOUT_ROOT/bin/select-tests.sh" 2>/dev/null || echo 0)
    if [ "$selector" -ge 1 ]; then
        pass "GATE-4 bin/select-tests.sh still selects the tier by the TL3- name prefix"
    else
        fail "GATE-4 bin/select-tests.sh no longer selects by the 'TL3-' name prefix — the lane's wiring assumption is stale"
    fi
}

# GATE-5..: the gate's own two branches, on the real case files. A harness with
# no-op assertion helpers sources each live case file against an SCRIPT_CHECKOUT_ROOT that
# carries no gate binary, so the first gate is closed by construction. The
# gated_skip implementation is lifted VERBATIM out of _lib.sh rather than
# restated, so this measures the shipped helper.
d2099g_harness() {
    local case_file="$1" require="$2" h fake
    h="$TMPDIR_BASE/gate-harness-$$.sh"
    fake="$TMPDIR_BASE/gate-fake-agents"
    mkdir -p "$fake"
    {
        printf '#!/bin/bash\n'
        printf 'ERRORS=0\n'
        printf 'fail() { echo "FAIL: $1"; ERRORS=$((ERRORS + 1)); }\n'
        printf 'pass() { echo "PASS: $1"; }\n'
        printf 'skip() { echo "SKIP: $1"; }\n'
        sed -n '/^gated_skip() {/,/^}/p' "$CASE_DIR/_lib.sh"
        # Everything else the sourced file touches before its gate, neutralized.
        printf 'assert_eq() { :; }\nassert_contains() { :; }\nassert_not_contains() { :; }\n'
        printf 'run_with_timeout() { :; }\nto_node_path() { echo "$1"; }\nnew_session() { echo gate; }\n'
        # The sourced files wrap their rows in the runner's per-case helpers; no-op
        # them here (names assembled so this generator line is not read as one).
        printf '%s_begin() { :; }\n%s_end() { :; }\n' case case
        printf 'SCRIPT_CHECKOUT_ROOT="%s"\nRUBRIC="/dev/null"\nTMPDIR_BASE="%s"\n' "$fake" "$TMPDIR_BASE"
        printf 'BIN_RECORD="/dev/null"\nBIN_READ="/dev/null"\nBIN_DERIVE="/dev/null"\nCR_MOD_N="/dev/null"\n'
        printf '. "%s"\n' "$case_file"
    } > "$h"
    D2099_REQUIRE_LIVE="$require" run_with_timeout bash "$h" 2>&1
}

d2099g_gate_branches() {
    local out lifted
    lifted=$(sed -n '/^gated_skip() {/,/^}/p' "$CASE_DIR/_lib.sh" | grep -c 'D2099_REQUIRE_LIVE')
    if [ "$lifted" -lt 1 ]; then
        fail "GATE-5 the shared lib's gated_skip could not be lifted (or no longer reads D2099_REQUIRE_LIVE) — the branches below would test a stub"
        return
    fi
    pass "GATE-5 the dispatcher's gated_skip is liftable and reads D2099_REQUIRE_LIVE"

    # (a) ordinary run, gate closed: a SKIP, and never a silent pass.
    out=$(d2099g_harness "$CASE_DIR/judge-threshold-live-cases.sh" 0)
    assert_contains "GATE-6 JT-6 reports SKIP when its gate is closed on an ordinary run" "SKIP: JT-6" "$out"
    assert_not_contains "GATE-6b ... and does not report a PASS it never earned" "PASS: JT-6 " "$out"
    out=$(d2099g_harness "$CASE_DIR/prompt-injection-cases.sh" 0)
    assert_contains "GATE-7 PI-5 reports SKIP when its gate is closed on an ordinary run" "SKIP: PI-5" "$out"
    assert_not_contains "GATE-7b ... and does not report a PASS it never earned" "PASS: PI-5 " "$out"

    # (b) the required-live lane: the same closed gate must FAIL, not skip.
    out=$(d2099g_harness "$CASE_DIR/judge-threshold-live-cases.sh" 1)
    assert_contains "GATE-8 JT-6 FAILS instead of skipping when the required-live lane finds its gate closed" "FAIL: JT-6" "$out"
    assert_not_contains "GATE-8b ... so the lane can never report a silent skip" "SKIP: JT-6" "$out"
    out=$(d2099g_harness "$CASE_DIR/prompt-injection-cases.sh" 1)
    assert_contains "GATE-9 PI-5 FAILS instead of skipping when the required-live lane finds its gate closed" "FAIL: PI-5" "$out"
    assert_not_contains "GATE-9b ... so the lane can never report a silent skip" "SKIP: PI-5" "$out"
}

# --- GATE-10..: the gate's ON branch -----------------------------------------
# GATE-1 only pins RUN_TL3=off. A gate written `!= "on"` where `== "on"` was meant
# still exits 77 there, so the lane would skip forever and nobody would notice.
# This builds a throwaway SCRIPT_CHECKOUT_ROOT beside the real lane script — a config stub
# that answers "not off", a `claude` stub on PATH, and a SUITE stub that records
# having been invoked — so the ON branch is observable without a token or a
# network call. `$0`'s dirname is what the lane resolves SCRIPT_CHECKOUT_ROOT from, so the
# lane is copied into the fake tree rather than pointed at it.
# <record> is what the `claude` stub's transcript says of the session's agent: `requested` (the --agent value,
# as the real CLI writes it), `none` (no agent record), `no-transcript`, or the name of another agent.
d2099g_build_fake_lane() {
    local fake="$1" ids="$2" record="${3:-requested}"
    mkdir -p "$fake/bin" "$fake/tests/skills" "$fake/tests/hooks" "$fake/path"
    cp "$D2099G_LANE" "$fake/tests/skills/$(basename "$D2099G_LANE")"
    # The harness the lane sources (copied alone, it needs AGENTS_MAIN_ROOT on this test's decoy at
    # launch), then the two files the lane copies into the judge's fixture project.
    mkdir -p "$fake/tests/lib" "$fake/agents" "$fake/skills/_shared"
    cp "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh" "$fake/tests/lib/"
    printf 'stub\n' > "$fake/agents/complexity-judge.md"
    printf 'stub\n' > "$fake/skills/_shared/judge-task-complexity.md"
    {
        printf '#!/bin/bash\n'
        printf '# --is-off RUN_TL3 off: exit 0 means OFF. This stub answers NOT off.\n'
        printf 'exit 1\n'
    } > "$fake/bin/get-config-var"
    # The lane's T-LIVE-CJ-1 seam spawns `claude -p` for a judge answer: the stub
    # answers the zero-signal line it expects, so the ON branch can run to rc 0.
    printf '#!/bin/bash\nexec node "%s" "%s" "$@"\n' "$fake/path/claude-stub.js" "$record" > "$fake/path/claude"
    {
        printf 'const fs = require("fs"), path = require("path");\n'
        printf 'const [record, ...a] = process.argv.slice(2); const opt = (n) => a[a.indexOf(n) + 1];\n'
        printf 'const sessionId = opt("--session-id"); const agentSetting = record === "requested" ? opt("--agent") : record;\n'
        printf 'const d = path.join(process.env.CLAUDE_CONFIG_DIR, "projects", "p"); fs.mkdirSync(d, { recursive: true });\n'
        printf 'const recs = [{ type: "user", cwd: process.cwd(), sessionId }];\n'
        printf 'if (record !== "none") recs.unshift({ type: "agent-setting", agentSetting, sessionId });\n'
        printf 'if (record !== "no-transcript") fs.writeFileSync(path.join(d, sessionId + ".jsonl"), recs.map((r) => JSON.stringify(r)).join("\\n") + "\\n");\n'
        printf 'console.error("stub-stderr-line"); console.log("SIGNALS: none");\n'
    } > "$fake/path/claude-stub.js"
    # The lane reads that transcript with the real reader; its two lazy dependencies resolve to this checkout.
    mkdir -p "$fake/hooks/lib"
    cp "$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-turn-transcript.js" "$fake/tests/lib/"
    printf 'module.exports = require("%s/tests/lib/tl3-tool-attempts.js");\n' "$(to_node_path "$SCRIPT_CHECKOUT_ROOT")" > "$fake/tests/lib/tl3-tool-attempts.js"
    printf 'module.exports = require("%s/hooks/lib/claude-config-dir.js");\n' "$(to_node_path "$SCRIPT_CHECKOUT_ROOT")" > "$fake/hooks/lib/claude-config-dir.js"
    # ...and its normalize/derive hand-off CLIs (node scripts in the real tree) are
    # stubbed to the zero-signal outcome: this case measures the gate, not the CLIs.
    mkdir -p "$fake/bin/workflow"
    {
        printf 'const fs = require("fs"), path = require("path");\n'
        printf 'const a = process.argv; const d = path.join(process.env.WORKFLOW_STATE_DIR, a[a.indexOf("--session") + 1] + ".control");\n'
        printf 'fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, "detail-signals.txt"), "");\n'
    } > "$fake/bin/workflow/normalize-judge-signals"
    printf 'process.stdout.write("level=low\\nmodel=sonnet\\n");\n' > "$fake/bin/workflow/derive-complexity-level"
    {
        printf '#!/bin/bash\n'
        # A marker file, not stdout: the lane captures the suite's output into a
        # temp file it deletes, so anything printed here is unobservable.
        printf 'printf "%%s" "${D2099_REQUIRE_LIVE:-unset}" > "%s/suite-was-invoked"\n' "$fake"
        printf 'for id in %s; do printf "PASS: $id the stub suite ran this case\\n"; done\n' "$ids"
        printf 'echo "=== Results ==="\nexit 0\n'
    } > "$fake/tests/hooks/feature-2099-complexity-stage-routing-stub.sh"
    chmod +x "$fake/bin/get-config-var" "$fake/path/claude" \
        "$fake/tests/hooks/feature-2099-complexity-stage-routing-stub.sh" 2>/dev/null || true
}

D2099G_ALL_IDS="PI-5 JT-1 JT-2 JT-3 JT-4 JT-5 JT-6 JT-7 JT-8 JT-9 JT-10 JT-11 JT-12 JT-13 JT-14 E2E-1 E2E-2 E2E-3 E2E-4"

# d2099g_run_fake_lane <fake>: the copied lane against its stubs, with a Claude config dir of its own.
d2099g_run_fake_lane() {
    AGENTS_MAIN_ROOT="$ROOT_DECOY_DIR/main" CLAUDE_CONFIG_DIR="$(to_node_path "$1")/cfg" PATH="$1/path:$PATH" \
        run_with_timeout bash "$1/tests/skills/$(basename "$D2099G_LANE")" 2>&1
}

# GATE-15..18: the judge's answer is right in every row; only what the CLI recorded about the agent differs.
d2099g_lane_requires_the_agent_record() {
    local record fake out rc id=15
    for record in requested none general-purpose no-transcript; do
        fake="$TMPDIR_BASE/gate-agent-$record"
        rm -rf "$fake"
        d2099g_build_fake_lane "$fake" "$D2099G_ALL_IDS" "$record"
        rc=0
        out=$(d2099g_run_fake_lane "$fake") || rc=$?
        assert_contains "GATE-$id ($record) the judge's answer itself is accepted" "yielded empty signals and level=low" "$out"
        if [ "$record" = requested ]; then
            assert_eq "GATE-$id ($record) the lane passes on the judge's own agent record" "0" "$rc"
            assert_contains "GATE-$id ($record) ... and says so" "PASS: T-LIVE-CJ-1 — the session transcript records complexity-judge" "$out"
        else
            assert_eq "GATE-$id ($record) the lane FAILS without the judge's agent record" "1" "$rc"
            assert_contains "GATE-$id ($record) ... naming the missing record" "FAIL: T-LIVE-CJ-1 — the session transcript does not record complexity-judge" "$out"
            assert_contains "GATE-$id ($record) ... with the judge's stderr" "stub-stderr-line" "$out"
        fi
        id=$((id + 1))
    done
}

d2099g_lane_runs_when_on() {
    local fake out rc=0
    local all="$D2099G_ALL_IDS"
    if [ ! -f "$D2099G_LANE" ]; then
        fail "GATE-10 the RUN_TL3-ON lane is missing at $D2099G_LANE — its ON branch cannot be exercised"
        return
    fi
    fake="$TMPDIR_BASE/gate-on-fake"
    rm -rf "$fake"
    d2099g_build_fake_lane "$fake" "$all"
    out=$(d2099g_run_fake_lane "$fake") || rc=$?
    assert_eq "GATE-10 with the config stub answering 'not off', the lane runs to completion instead of exiting 77" \
        "0" "$rc"
    if [ -f "$fake/suite-was-invoked" ]; then
        pass "GATE-11 ... having actually invoked the suite behind the gate"
    else
        fail "GATE-11 ... but the suite behind the gate was NEVER invoked — the lane passed its gate and ran nothing"
    fi
    assert_eq "GATE-12 ... and drove it in required-live mode" \
        "1" "$(cat "$fake/suite-was-invoked" 2>/dev/null)"
    assert_contains "GATE-13 ... reporting the live ids it is accountable for" \
        "PASS: JT-10 executed in the RUN_TL3-ON lane" "$out"

    # Teeth: a suite that stops emitting a mandatory live id must break the lane,
    # otherwise GATE-13 would pass for any suite that merely exits 0.
    rc=0
    fake="$TMPDIR_BASE/gate-on-fake-missing"
    rm -rf "$fake"
    d2099g_build_fake_lane "$fake" "${all/ JT-10/}"
    out=$(d2099g_run_fake_lane "$fake") || rc=$?
    if [ "$rc" -ne 0 ]; then
        pass "GATE-14 the lane FAILS when the suite stops emitting a mandatory live id (JT-10)"
    else
        fail "GATE-14 the lane exited 0 though JT-10 produced no PASS/FAIL line — its coverage accounting has no teeth"
    fi
    assert_contains "GATE-14a ... naming the id that vanished" "JT-10 produced no PASS/FAIL line" "$out"
}

# GATE-3b: the lane must not just EXIST with the right prefix; bin/select-tests.sh
# must actually EMIT it. Build a minimal fake SCRIPT_CHECKOUT_ROOT with a real git
# repo (so git diff is usable), the TL3 lane, a stub get-config-var (RUN_TL3 on),
# the real select-tests.sh + stem lib, and a minimal test-language-registry.sh
# stub (avoids requiring node to load the full registry against a fake tree).
d2099g_select_emits_lane() {
    local fake lane_base out base rc wrap
    fake="$TMPDIR_BASE/gate-select-emits"
    lane_base="$(basename "$D2099G_LANE")"
    rm -rf "$fake"
    mkdir -p "$fake/bin/lib" "$fake/tests/skills" "$fake/tests/hooks" \
             "$fake/tests/bin" "$fake/tests/agents" "$fake/tests/install" \
             "$fake/tests/tests" "$fake/hooks/lib"

    # Real git repo: initial commit (the merge-base), then add the lane and a
    # hooks .js file so _tl3_wanted() sees a non-empty, non-docs-only diff.
    harness_git_init "$fake"
    printf 'initial\n' > "$fake/README.md"
    git -C "$fake" -c user.name=test -c user.email=test@example.com add README.md
    git -C "$fake" -c user.name=test -c user.email=test@example.com \
        -c commit.gpgsign=false commit -q -m "initial" 2>/dev/null
    base=$(git -C "$fake" rev-parse HEAD 2>/dev/null) || true
    if [ -z "$base" ]; then
        fail "GATE-3b could not initialize fake git tree for select-tests.sh exercise"
        return
    fi

    printf 'changed\n' > "$fake/hooks/lib/stub.js"
    cp "$D2099G_LANE" "$fake/tests/skills/$lane_base"
    git -C "$fake" -c user.name=test -c user.email=test@example.com add .
    git -C "$fake" -c user.name=test -c user.email=test@example.com \
        -c commit.gpgsign=false commit -q -m "add lane" 2>/dev/null

    # get-config-var stub: exit 1 = RUN_TL3 NOT off (so the TL3 block runs).
    printf '#!/bin/bash\nexit 1\n' > "$fake/bin/get-config-var"
    chmod +x "$fake/bin/get-config-var"

    # Real select-tests.sh + stem lib + repo settings reader (#2473: the category dirs); the script
    # resolves SCRIPT_CHECKOUT_ROOT from its own dirname, so it finds the stub get-config-var too.
    cp "$SCRIPT_CHECKOUT_ROOT/bin/select-tests.sh" "$fake/bin/"
    cp "$SCRIPT_CHECKOUT_ROOT/bin/lib/select-tests-stem.sh" "$fake/bin/lib/"
    if ! install_repo_settings "$fake" "$SCRIPT_CHECKOUT_ROOT"; then
        fail "GATE-3b could not install the repo settings reader into the fake tree"
        return
    fi

    # Stub test-language-registry.sh: tlr_load is a no-op; tlr_list_dir lists
    # .sh files from the given dir directly (avoids running node against a fake tree).
    {
        printf 'tlr_load() { return 0; }\n'
        printf 'tlr_list_dir() { local d="$1"; [ -d "$d" ] || return 0; find "$d" -maxdepth 1 -name "*.sh" -type f; }\n'
    } > "$fake/bin/lib/test-language-registry.sh"

    # Wrapper: cd into the fake tree so git diff resolves against the fake repo.
    wrap="$TMPDIR_BASE/run-select-emits.sh"
    printf '#!/bin/bash\ncd "%s" && exec bash "%s/bin/select-tests.sh" "$@"\n' "$fake" "$fake" > "$wrap"
    chmod +x "$wrap"

    rc=0
    out=$(run_with_timeout bash "$wrap" "$base" 2>&1) || rc=$?
    if printf '%s\n' "$out" | grep -qF "$lane_base"; then
        pass "GATE-3b bin/select-tests.sh emits the TL3 lane in its output when RUN_TL3 is on"
    else
        fail "GATE-3b bin/select-tests.sh does not emit the TL3 lane (rc=$rc) — a TL3 rename would silently break tier selection"
    fi
}

case_begin "lane-skips-when-off" "tests/skills/TL3-complexity-stage-routing-live-judge.sh"
d2099g_lane_skips_when_off
case_end

case_begin "lane-is-selected" "tests/skills/TL3-complexity-stage-routing-live-judge.sh"
d2099g_lane_is_selected
case_end

case_begin "gate-branches" "tests/hooks/feature-2099-complexity-stage-routing/_lib.sh"
d2099g_gate_branches
case_end

case_begin "lane-runs-when-on" "tests/skills/TL3-complexity-stage-routing-live-judge.sh"
d2099g_lane_runs_when_on
case_end

case_begin "lane-requires-the-agent-record" "tests/skills/TL3-complexity-stage-routing-live-judge.sh"
d2099g_lane_requires_the_agent_record
case_end

case_begin "select-emits-lane" "bin/select-tests.sh"
d2099g_select_emits_lane
case_end
