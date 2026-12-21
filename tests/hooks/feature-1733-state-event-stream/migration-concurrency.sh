#!/usr/bin/env bash
# tests/hooks/feature-1733-state-event-stream/migration-concurrency.sh
# Tests: hooks/workflow-state/state-io/core.js, hooks/workflow-state/state-io/state-lock.js, hooks/workflow-state/state-io/migrations/v1-to-v2.js
# Tags: workflow-state, event-stream, migration, concurrency, locking, fail-open, scope:issue-specific, pwsh-not-required, TL2

# Lazy v1 persistence race: A reads v1, B migrates and appends, A must not clobber B.
# persistMigratedState re-reads INSIDE the lock; both orderings run with real processes.
# TL3 gap: the real PreToolUse/PostToolUse race and non-atomic O_EXCL filesystems;
# checked at WORKFLOW_USER_VERIFIED preflight (bin/check-verification-gate.sh).

[ "${TEST_FIXTURE_GROUP:-}" = "feature-1733-state-event-stream" ] || { echo "run through the feature-1733-state-event-stream entry" >&2; exit 1; }
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
CASE_TAG="migconc"
# shellcheck source=tests/hooks/feature-1733-state-event-stream/common.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"
use_glossary_fixture
use_state_version

MKV1="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/mk-v1.js"

seed_v1() { # <sid> <preset>
    (cd "$SCRIPT_CHECKOUT_ROOT" && "$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" 30 node "$MKV1" "$2") > "$WF/$1.json"
}

echo "== M1: B's appended events survive A's late persist of a stale v1 snapshot =="
if run_case "M1/late-persist-does-not-clobber"; then
    next_sid
    SID_1="$SID"
    seed_v1 "$SID_1" "ordering"

    # Process A: read the v1 file into memory, then WAIT for the barrier file before
    # persisting. The wait is what makes the stale-snapshot window observable; a
    # single-process test cannot hold a pre-migration snapshot across another writer.
    A_JS='const S = require("./hooks/workflow-state/state-io");
const fs = require("fs");
const sid = process.env.SID;
const snapshot = S.readState(sid);           // in-memory v1 -> v2 conversion
if (!snapshot) { console.log("A:READ-FAIL"); process.exit(0); }
fs.writeFileSync(process.env.BARRIER_A, "read-done");
const t0 = Date.now();
while (!fs.existsSync(process.env.BARRIER_B) && Date.now() - t0 < 30000) {}
try { S.persistMigratedState(sid); } catch (e) { console.log("A:THREW:" + (e && e.name)); }
console.log("A:DONE");
'
    (cd "$SCRIPT_CHECKOUT_ROOT" && env \
        WORKFLOW_STATE_DIR="$WF_NATIVE" AGENTS_MAIN_ROOT="$CFG_NATIVE" \
        HOME="$ISO_HOME" USERPROFILE="$ISO_HOME_NATIVE" SID="$SID_1" \
        BARRIER_A="$TMPROOT/bar-a" BARRIER_B="$TMPROOT/bar-b" \
        "$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" 90 node -e "$A_JS" >"$TMPROOT/m1-a.out" 2>&1) &
    A_PID=$!

    # Wait for A to be holding its snapshot.
    for _ in $(seq 1 300); do [ -f "$TMPROOT/bar-a" ] && break; sleep 0.1; done

    nodejs "$SID_1" "$PRE$GLOSSARY_JS"'
complete_gated(sid, "review_security", { marker: "from-B" });
console.log("B:v" + rd().version);
'
    assert_eq "M1/B-migrated-and-appended" "B:v$EXPECT_STATE_VERSION" "$NODE_OUT"
    : > "$TMPROOT/bar-b"
    wait "$A_PID" || true
    A_OUT="$(cat "$TMPROOT/m1-a.out")"
    if printf '%s' "$A_OUT" | grep -q '^A:DONE$'; then pass "M1/A-completed-fail-open"
    else fail "M1/A-completed-fail-open" "$A_OUT"; fi

    nodejs "$SID_1" "$PRE"'
const st = rd();
const marker = st.events.some((e) => e.kind === "step_annotation" && e.key === "marker" && e.value === "from-B");
console.log("version=" + st.version +
            " B_event_present=" + marker +
            " review_security=" + cur().steps.review_security.status);
'
    assert_eq "M1/no-clobber" "version=$EXPECT_STATE_VERSION B_event_present=true review_security=complete" "$NODE_OUT"
fi

echo "== M2: reverse order (A persists first, then B appends) is equally lossless =="
if run_case "M2/persist-then-append"; then
    next_sid
    SID_2="$SID"
    seed_v1 "$SID_2" "ordering"
    nodejs "$SID_2" "$PRE$GLOSSARY_JS"'
S.readState(sid);
S.persistMigratedState(sid);
const v = rd().version;
complete_gated(sid, "review_security", { marker: "from-B" });
const st = rd();
console.log("after_persist=v" + v + " version=" + st.version +
            " B_event_present=" + st.events.some((e) => e.key === "marker"));
'
    assert_eq "M2/persist-then-append" "after_persist=v$EXPECT_STATE_VERSION version=$EXPECT_STATE_VERSION B_event_present=true" "$NODE_OUT"
fi

echo "== M3: migration is deterministic — both orderings agree on the migrated prefix =="
if run_case "M3/deterministic-prefix"; then
    next_sid; SID_3A="$SID"
    next_sid; SID_3B="$SID"
    seed_v1 "$SID_3A" "ordering"
    seed_v1 "$SID_3B" "ordering"
    # 3A: migrate via persistMigratedState, then append.  3B: append first (which
    # migrates in-lock), no explicit persist. The MIGRATED PREFIX must be identical:
    # the conversion is a pure function of the v1 bytes, so the route cannot matter.
    # #2529: the first post-migration append is the glossary_check record; the prefix ends there.
    M3_PREFIX_JS='const prefix = () => { const all = rd().events; const n = all.findIndex((e) => e.key === "glossary_check");
  return JSON.stringify(all.slice(0, n).map((e) => ({ k: e.kind, s: e.step, st: e.status, key: e.key, at: e.at, p: e.provenance }))); };
'
    nodejs "$SID_3A" "$PRE$GLOSSARY_JS$M3_PREFIX_JS"'
S.readState(sid); S.persistMigratedState(sid);
complete_gated(sid, "review_security");
fs.writeFileSync(process.env.WORKFLOW_STATE_DIR + "/prefix-a.json", prefix());
console.log("A-OK");
'
    assert_eq "M3/route-a-ok" "A-OK" "$NODE_OUT"
    nodejs "$SID_3B" "$PRE$GLOSSARY_JS$M3_PREFIX_JS"'
complete_gated(sid, "review_security");
const b = prefix();
const a = fs.readFileSync(process.env.WORKFLOW_STATE_DIR + "/prefix-a.json", "utf8");
console.log(a === b ? "IDENTICAL" : "DIFFER\nA=" + a + "\nB=" + b);
'
    assert_eq "M3/deterministic-prefix" "IDENTICAL" "$NODE_OUT"
fi

echo "== M4: persistMigratedState is fail-open when the lock cannot be taken =="
if run_case "M4/persist-fail-open"; then
    next_sid
    SID_4="$SID"
    seed_v1 "$SID_4" "ordering"
    nodejs "$SID_4" "$PRE"'
const os = require("os");
const before = raw();
fs.writeFileSync(sp() + ".lock", JSON.stringify({ pid: process.pid, host: os.hostname(), at: new Date().toISOString() }));
let verdict = "NO-THROW";
try { S.readState(sid); S.persistMigratedState(sid); } catch (e) { verdict = "THREW:" + (e && e.name); }
const after = raw();
fs.unlinkSync(sp() + ".lock");
// Read-path migration is fail-open: it must neither throw nor half-write the file.
console.log(verdict + " unchanged=" + (before === after) + " still_readable=" + (S.readState(sid) !== null));
'
    assert_eq "M4/persist-fail-open" "NO-THROW unchanged=true still_readable=true" "$NODE_OUT"
fi

finish "migration-concurrency"
