#!/usr/bin/env bash
# tests/bin/fix-3229-concern-ledger-high-reject.sh
# Tests: bin/lib/concern-ledger/high-reject.sh, bin/lib/concern-ledger/core.sh, bin/concern-ledger, bin/check-high-reject-grant
# Tags: TL2, concern-ledger, high-reject, user-grant, sentinel, security, adversarial, regression-3229, scope:issue-specific, pwsh-not-required, test-lang-exception:e2e
#
# #3229 D1 S3: `concern-ledger reject` on a HIGH concern needs the user's grant, recorded by the
# WORKFLOW_HIGH_REJECT_ACCEPTED sentinel (fmt=<format> discrim=<D> <reason>) on the step that owns
# the format. Without it the reject is rc 4 naming the grant and the dialog ID; with it the row is
# rejected with flag user-rejected and one concern-journal row. MEDIUM is unchanged; the drift and
# upstream tag guards still refuse first; a grant covers only its own discrim and format; a format
# with no owning step is fail-closed. TL3 gap: the ask rule's real permission prompt (claude -p).
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
G3="$(make_tmp)"
readonly G3
trap 'cd / 2>/dev/null; rm -rf "$G3"' EXIT
harness_isolate "$G3/iso"
unset CLAUDE_CODE_SESSION_ID
mkdir -p "$G3/empty-transcripts" "$G3/cwd"
export CLAUDE_TRANSCRIPT_BASE_DIR="$G3/empty-transcripts"
cd "$G3/cwd" || exit 1

ROOT="$SCRIPT_CHECKOUT_ROOT"
P="$WORKFLOW_PLANS_DIR"
# driver.js seed <sid>: a v2 state, every step before detail complete (detail is in flight).
# driver.js grant <sid> <cmd>: one high-reject-handler call; exit 0 only when handled and applied.
cat > "$G3/driver.js" <<'JS'
"use strict";
const fs = require("fs");
const path = require("path");
const [, , root, mode, sid, cmd] = process.argv;
if (mode === "seed") {
  const at = new Date().toISOString();
  const steps = ["workflow_init", "clarify_intent", "research", "outline"];
  const events = steps.map((step, i) => ({ kind: "step_status", step, status: "complete", provenance: "observed", origin: "test-fixture", at, seq: i + 1 }));
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.json`), JSON.stringify({
    version: 2, session_id: sid, created_at: at, session_start_context: { cwd: process.cwd(), git_branch: "feature/fixture" },
    workflow_type: "wf-code", deliverable_type: "wf-code", events }));
  process.exit(0);
}
const msgs = [];
const unapplied = [];
let handled = false;
try {
  handled = require(`${root}/hooks/workflow-mark/high-reject-handler.js`).handle({
    cmd, sessionId: sid, repoCwd: process.cwd(), toolCwd: process.cwd(),
    pushMessage: (m) => msgs.push(String(m)), pushUnapplied: (m) => unapplied.push(String(m)) });
} catch (e) {
  unapplied.push(`driver error: ${String(e && e.message)}`);
}
process.stdout.write(JSON.stringify({ handled, msgs, unapplied }));
process.exit(handled === true && unapplied.length === 0 ? 0 : 1);
JS

ck() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=$2 got=$3"; fi; }
ck_has() { case "$3" in *"$2"*) pass "$1" ;; *) fail "$1" "missing [$2] in: $3" ;; esac; }
ck_lacks() { case "$3" in *"$2"*) fail "$1" "unexpected [$2] in: $3" ;; *) pass "$1" ;; esac; }
ck_nz() { if [ "$2" -ne 0 ]; then pass "$1"; else fail "$1" "rc=0"; fi; }
ctl() { printf '%s/%s.control' "$WORKFLOW_STATE_DIR" "$1"; }
ledger() { printf '%s/%s-concern-ledger.txt' "$(ctl "$1")" "$2"; }
# seed <sid> <fmt> <row...>: state + artifacts + a live ledger; a row is ID:SEV:STATE:DISCRIM:TEXT.
seed() {
    local sid="$1" fmt="$2" r id sev st d tx
    shift 2
    mkdir -p "$(ctl "$sid")"
    [ -f "$WORKFLOW_STATE_DIR/$sid.json" ] || node "$G3/driver.js" "$ROOT" seed "$sid"
    printf '# Detail\n' > "$P/$sid-detail.md"
    printf '#concern-ledger-v2|%s|%s|cycle=1\n' "$fmt" "$sid" > "$(ledger "$sid" "$fmt")"
    for r in "$@"; do
        IFS=: read -r id sev st d tx <<< "$r"
        printf '%s|%s|%s|1|2|plan#s:correctness|%s|review-plan-codex|review-plan-codex|-|%s\n' "$id" "$sev" "$st" "$d" "$tx" >> "$(ledger "$sid" "$fmt")"
    done
}
field() { awk -F'|' -v id="$3" -v n="$4" '$1 == id { print $n }' "$(ledger "$1" "$2")" | tr -d '\r'; }
digest() { if [ -f "$1" ]; then cksum < "$1"; else printf 'absent'; fi; }
# jcount <sid> <fmt> <marker>: concern-journal j1 rows carrying that concern's text.
jcount() { local j; j="$(ctl "$1")/$2-concern-journal.tsv"; if [ -f "$j" ]; then awk -F'\t' -v m="$3" '$1 == "j1" && index($0, m) > 0 { n++ } END { print n + 0 }' "$j"; else printf 0; fi; }
# grant <sid> <fmt> <discrim>: emit the sentinel through the handler. Sets G_RC / G_OUT.
grant() {
    G_RC=0
    node "$G3/driver.js" "$ROOT" grant "$1" "echo \"<<WORKFLOW_HIGH_REJECT_ACCEPTED: fmt=$2 discrim=$3 the user approved this reject>>\"" > "$G3/grant.out" 2>&1 || G_RC=$?
    G_OUT="$(cat "$G3/grant.out")"
}
# rej <sid> <fmt> <id>: the real reject. Sets R_RC / R_ERR.
rej() {
    R_RC=0
    run_with_timeout 60 "$ROOT/bin/concern-ledger" reject --plans-dir "$P" --session-id "$1" --format "$2" --id "$3" --reason "rejected by the user" > /dev/null 2> "$G3/rej.err" || R_RC=$?
    R_ERR="$(cat "$G3/rej.err")"
}
# hg <args...>: the grant check CLI. Sets H_RC.
hg() { H_RC=0; run_with_timeout 60 "$ROOT/bin/check-high-reject-grant" "$@" > /dev/null 2>&1 || H_RC=$?; }

case_begin "high-reject-without-grant-is-rc4" "bin/lib/concern-ledger/high-reject.sh"
S=g3-nogrant
seed "$S" detail-plan "C1:HIGH:open:a1a1a1a1:alpha-nogrant open" "C2:HIGH:reopened:b2b2b2b2:bravo-nogrant reopened"
for id in C1 C2; do
    BEFORE="$(digest "$(ledger "$S" detail-plan)")"
    rej "$S" detail-plan "$id"
    ck "$id: a HIGH reject without a grant is rc 4" "4" "$R_RC"
    ck_has "$id: the refusal names the grant" "grant" "$R_ERR"
    ck_has "$id: the refusal names the dialog ID" "codex-review-loop.high-reject" "$R_ERR"
    ck "$id: the ledger is byte-identical" "$BEFORE" "$(digest "$(ledger "$S" detail-plan)")"
done
ck "C1 stays open" "open" "$(field "$S" detail-plan C1 3)"
ck "C2 stays reopened" "reopened" "$(field "$S" detail-plan C2 3)"
hg --session "$S" --format detail-plan --discrim a1a1a1a1
ck "check-high-reject-grant without a grant exits 1" "1" "$H_RC"
case_end

case_begin "high-reject-with-grant-closes-with-user-rejected" "bin/lib/concern-ledger/core.sh"
S=g3-grant
seed "$S" detail-plan "C1:HIGH:open:a1a1a1a1:alpha-granted open" "C2:HIGH:reopened:b2b2b2b2:bravo-granted reopened"
J0="$(jcount "$S" detail-plan alpha-granted)"
grant "$S" detail-plan a1a1a1a1
ck "the sentinel is handled and applied" "0" "$G_RC"
hg --session "$S" --format detail-plan --discrim a1a1a1a1
ck "check-high-reject-grant now exits 0" "0" "$H_RC"
rej "$S" detail-plan C1
ck "the granted HIGH reject exits 0" "0" "$R_RC"
ck "C1 is rejected" "rejected" "$(field "$S" detail-plan C1 3)"
ck_has "C1 carries the user-rejected flag" "user-rejected" "$(field "$S" detail-plan C1 10)"
ck "the close leaves one concern-journal row" "$((J0 + 1))" "$(jcount "$S" detail-plan alpha-granted)"
grant "$S" detail-plan b2b2b2b2
rej "$S" detail-plan C2
ck "a granted reopened HIGH is rejected too" "rejected" "$(field "$S" detail-plan C2 3)"
case_end

case_begin "grant-and-reject-in-every-ledger-format" "bin/lib/concern-ledger/high-reject.sh"
# The five ledger formats of the codex review loops (security-code writes review-security-shared).
# The ungranted rc 4 and the grant-check CLI are pinned once above; here only grant + reject per format.
for F in outline-plan detail-plan security-plan review-security-shared test-review; do
    S="g3-every-$F"
    seed "$S" "$F" "C1:HIGH:open:a1a1a1a1:alpha-every-$F one"
    J0="$(jcount "$S" "$F" "alpha-every-$F")"
    grant "$S" "$F" a1a1a1a1
    ck "$F: the sentinel is handled and applied" "0" "$G_RC"
    rej "$S" "$F" C1
    ck "$F: the granted HIGH reject exits 0" "0" "$R_RC"
    ck "$F: C1 is rejected" "rejected" "$(field "$S" "$F" C1 3)"
    ck_has "$F: C1 carries the user-rejected flag" "user-rejected" "$(field "$S" "$F" C1 10)"
    ck "$F: the close leaves one concern-journal row" "$((J0 + 1))" "$(jcount "$S" "$F" "alpha-every-$F")"
done
case_end

case_begin "medium-reject-is-unchanged" "bin/lib/concern-ledger/core.sh"
S=g3-medium
seed "$S" detail-plan "C1:MEDIUM:open:c3c3c3c3:charlie-medium" "C2:LOW:open:d4d4d4d4:delta-low"
rej "$S" detail-plan C1
ck "a MEDIUM reject needs no grant" "0" "$R_RC"
ck "the MEDIUM row is rejected" "rejected" "$(field "$S" detail-plan C1 3)"
ck_lacks "the MEDIUM row has no user-rejected flag" "user-rejected" "$(field "$S" detail-plan C1 10)"
rej "$S" detail-plan C2
ck "a LOW reject needs no grant" "0" "$R_RC"
case_end

case_begin "tag-guards-still-refuse-a-granted-high" "bin/lib/concern-ledger/core.sh"
S=g3-tags
UP='[upstream-inconsistency cause=upstream-gap recommend=C source=intent] section: Scope ; quote: «x» ; downstream: «y» ; defect: z ; reason: r'
seed "$S" detail-plan "C1:HIGH:open:e5e5e5e5:echo-drift [glossary-drift term=widget] the term drifted" "C2:HIGH:open:f6f6f6f6:$UP"
grant "$S" detail-plan e5e5e5e5
grant "$S" detail-plan f6f6f6f6
rej "$S" detail-plan C1
ck "a drift-tagged HIGH with a grant is still rc 4" "4" "$R_RC"
ck_has "the drift guard still answers first" "glossary-drift" "$R_ERR"
ck_lacks "the drift guard names no retired sentinel (#3314)" "WORKFLOW_GLOSSARY_ACCEPTED" "$R_ERR"
ck "the drift-tagged row stays open" "open" "$(field "$S" detail-plan C1 3)"
rej "$S" detail-plan C2
ck "an upstream-tagged HIGH with a grant is still rc 4" "4" "$R_RC"
ck "the upstream-tagged row stays open" "open" "$(field "$S" detail-plan C2 3)"
case_end

case_begin "grant-covers-only-its-discrim-and-format" "bin/lib/concern-ledger/high-reject.sh"
S=g3-scope
seed "$S" detail-plan "C1:HIGH:open:a1a1a1a1:alpha-scope one" "C2:HIGH:open:b2b2b2b2:bravo-scope two"
seed "$S" test-review "C1:HIGH:open:a1a1a1a1:alpha-scope review"
grant "$S" detail-plan b2b2b2b2
rej "$S" detail-plan C1
ck "a grant for another discrim does not reject C1" "4" "$R_RC"
ck "C1 stays open" "open" "$(field "$S" detail-plan C1 3)"
grant "$S" detail-plan a1a1a1a1
rej "$S" test-review C1
ck "a detail-plan grant does not reject the same discrim in test-review" "4" "$R_RC"
ck "the test-review row stays open" "open" "$(field "$S" test-review C1 3)"
hg --session "$S" --format test-review --discrim a1a1a1a1
ck "check-high-reject-grant: the other format is not granted" "1" "$H_RC"
case_end

case_begin "unmapped-format-is-fail-closed" "bin/lib/concern-ledger/high-reject.sh"
S=g3-bespoke
seed "$S" bespoke-fmt "C1:HIGH:open:a7a7a7a7:golf-bespoke"
grant "$S" bespoke-fmt a7a7a7a7
ck_nz "a grant for a format with no owning step is not applied" "$G_RC"
hg --session "$S" --format bespoke-fmt --discrim a7a7a7a7
ck_nz "check-high-reject-grant refuses the unmapped format" "$H_RC"
rej "$S" bespoke-fmt C1
ck "the HIGH reject in the unmapped format is rc 4" "4" "$R_RC"
ck "the row stays open" "open" "$(field "$S" bespoke-fmt C1 3)"
case_end

case_begin "check-high-reject-grant-usage" "bin/check-high-reject-grant"
S=g3-nogrant
hg --session "$S" --format detail-plan
ck "a missing --discrim is exit 2" "2" "$H_RC"
hg --format detail-plan --discrim a1a1a1a1
ck "a missing --session is exit 2" "2" "$H_RC"
hg --session '../evil' --format detail-plan --discrim a1a1a1a1
ck "a path-like --session is exit 2" "2" "$H_RC"
hg --session 'g3;touch pwned' --format detail-plan --discrim a1a1a1a1
ck "a --session with a metacharacter is exit 2" "2" "$H_RC"
ck "nothing ran" "absent" "$(digest pwned)"
case_end

echo ""
echo "=== Results: $PASS passed, $FAIL failed, $SKIP skipped ==="
[ "$FAIL" -eq 0 ]
