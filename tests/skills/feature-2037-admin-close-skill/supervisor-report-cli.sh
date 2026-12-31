# shellcheck shell=bash
# Tests: skills/supervisor-report/SKILL.md, bin/supervisor-report
# Tags: rules-injection, progressive-disclosure, supervisor-report, executable-doc, enum-validation, TL2, scope:issue-specific

# The supervisor-report half of #2037: grades skills/supervisor-report against its real
# consumer, bin/supervisor-report (split from the entry file per file-split.md Pattern A).
# Assumes SCRIPT_CHECKOUT_ROOT, TMPDIR_BASE, SR_SKILL, SR_CLI, WORKFLOW_PLANS_DIR,
# fresh_workflow_dir(), run_with_timeout(), pass(), fail() from the entry file.
# S5/S10 (the CLI call line of the skill) are gone (#3331): the driver issues that call, and
# SVR-3 of tests/skills/feature-3331-drivers-upkeep.js checks its record field by field.

echo ""
echo "=== S8: the values the supervisor-report skill documents are accepted by the real CLI ==="

# A value spelled outside the accepted enum (a category or severity that does not exist)
# aborts at run time. So each documented value is handed to the real CLI and the exit code
# plus the persisted record is the assertion.
if [ ! -f "$SR_SKILL" ] || [ ! -f "$SR_CLI" ]; then
    fail "S8: IMPLEMENTATION MISSING: ${SR_SKILL##"$SCRIPT_CHECKOUT_ROOT/"} or bin/supervisor-report"
else
    # EVERY documented value is exercised, not one sample: the skill's tables are what a
    # reporter chooses from, and a single stale row is enough to lose the one observation
    # that happened to fit it. The values are read out of the tables themselves, with no
    # hardcoded fallback — an empty extraction means the skill documents nothing choosable
    # and is reported as such rather than quietly replaced by a default that would pass.
    # sr_table <heading-regex> — the first-column code spans under that heading.
    sr_table() {
        awk -v h="$1" 'tolower($0) ~ h {f=1; next} f && /^##+ /{exit} f{print}' "$SR_SKILL" \
            | grep -oE '^\|[[:space:]]*`[a-z-]+`' | grep -oE '[a-z-]+' | sort -u
    }
    S8_CATS="$(sr_table '^##+ .*categor')"
    S8_SEVS="$(sr_table '^##+ .*severit')"

    if [ -z "$S8_CATS" ]; then
        fail "S8-setup: no category rows found under the skill's Categories heading — the table a reporter picks from is missing or in a shape nothing can read"
    fi
    if [ -z "$S8_SEVS" ]; then
        fail "S8-setup: no severity rows found under the skill's Severity heading — same failure, on the axis that decides how loudly an observation lands"
    fi

    # The exit code alone is a weak assertion: a CLI that validates its flags and then
    # drops the finding on the floor exits 0 on every documented value. What the reporter
    # actually needs is that the observation SURVIVED, with the fields intact — so each
    # probe reads back the isolated supervisor state and grades the persisted record.
    # Symmetrically, a rejected value must leave NOTHING behind; a CLI that appends first
    # and validates second would otherwise pass the negative controls.

    # sr_findings <sid> — prints "<n>|<categories-csv>|<severity>|<detail>|<reporter>"
    # for the single finding, or "0|" when the state file holds none / does not exist.
    cat > "$TMPDIR_BASE/findings.js" <<'FIND_EOF'
"use strict";
const fs = require("fs");
const path = require("path");
const file = path.join(process.argv[2], `${process.argv[3]}.control`, "supervisor-state.json");
let f = [];
try { f = JSON.parse(fs.readFileSync(file, "utf8")).layer1.findings || []; } catch (_) { f = []; }
if (f.length !== 1) { process.stdout.write(`${f.length}|`); process.exit(0); }
const x = f[0];
process.stdout.write([1, (x.categories || []).join(","), x.severity, x.detail, x.reporter].join("|"));
FIND_EOF

    SR_PROBE_N=0
    SR_DETAIL="S8 probe - documented call shape"
    SR_REPORTER="feature-2037-admin-close-skill"

    # sr_probe <label> <categories> <severity> <want-rc0|want-rcfail>
    sr_probe() {
        local label="$1" cat="$2" sev="$3" want="$4" wf out rc sid got wantrec
        SR_PROBE_N=$((SR_PROBE_N + 1))
        # A fresh session id per probe: findings accumulate per session and adjacent
        # rows would otherwise de-dupe or pile up, making "exactly one" unassertable.
        sid="s8sid2037-$SR_PROBE_N"
        wf="$(fresh_workflow_dir)"
        rc=0
        out="$(run_with_timeout 60 env \
            "WORKFLOW_STATE_DIR=$wf" \
            "WORKFLOW_PLANS_DIR=$WORKFLOW_PLANS_DIR" \
            node "$SR_CLI" --categories "$cat" --severity "$sev" \
                --detail "$SR_DETAIL" \
                --reporter "$SR_REPORTER" \
                --session-id "$sid" 2>&1)" || rc=$?
        got="$(node "$TMPDIR_BASE/findings.js" "$wf" "$sid" 2>/dev/null || echo "ERR|")"
        if [ "$want" = "want-rc0" ]; then
            wantrec="1|$(printf '%s' "$cat" | tr -d ' ')|$sev|$SR_DETAIL|$SR_REPORTER"
            if [ "$rc" != "0" ]; then
                fail "$label — the real CLI exited $rc on a value the skill documents (--categories $cat --severity $sev), so a reporter following the table loses the observation; output: $(printf '%s' "$out" | tr '\n' ' ' | cut -c1-300)"
            elif [ "$got" != "$wantrec" ]; then
                fail "$label — the CLI exited 0 but the persisted finding does not match: want '$wantrec', got '$got'; an accepted call that stores nothing (or stores the wrong fields) loses the observation just as completely as a rejected one"
            else
                pass "$label (accepted, and the finding is persisted with the fields intact)"
            fi
        else
            if [ "$rc" = "0" ]; then
                fail "$label — the CLI accepted '$cat/$sev', which no table documents; the enum is not enforced, so every 'documented value accepted' case above passes for a CLI that accepts anything"
            elif [ "${got%%|*}" != "0" ]; then
                fail "$label — the CLI rejected the value (exit $rc) but still left a record behind (got '$got'); a reject that appends first and validates second corrupts the audit trail with values no table documents"
            else
                pass "$label (rejected, and nothing was appended)"
            fi
        fi
    }

    for c in $S8_CATS; do
        sr_probe "S8a [$c]: the real CLI accepts the documented category" "$c" "notice" want-rc0
    done
    for s in $S8_SEVS; do
        sr_probe "S8b [$s]: the real CLI accepts the documented severity" "other" "$s" want-rc0
    done

    # Multi-select is documented ("comma-separated"), and it is its own code path: a CLI
    # that validates only the first token would pass every S8a row above.
    if [ -n "$S8_CATS" ]; then
        S8_MULTI="$(printf '%s\n' "$S8_CATS" | head -2 | paste -sd, -)"
        sr_probe "S8c: a comma-separated category list is accepted ($S8_MULTI)" "$S8_MULTI" "notice" want-rc0
    fi

    # The negative control for S8a/S8b. Without it, all of the above is satisfied by a CLI
    # that never validates its enums at all.
    sr_probe "S8d: an UNdocumented category is rejected" "definitely-not-a-category" "notice" want-rcfail
    sr_probe "S8e: an UNdocumented severity is rejected" "other" "catastrophic" want-rcfail
fi

# --- S9: the guard sequence. Split into a sibling file because this one crossed the
# 300-line WARN (rules/coding/file-split.md Pattern A); sourced from here so the extracted
# sentinel commands and the fixture helpers above stay in scope. ---
GUARD_CASES="$SCRIPT_CHECKOUT_ROOT/tests/skills/feature-2037-admin-close-skill/guard-sequence.sh"
