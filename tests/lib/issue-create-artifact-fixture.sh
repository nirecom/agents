#!/usr/bin/env bash
# tests/lib/issue-create-artifact-fixture.sh
# Tests: bin/github-issues/issue-create-claim
# Tags: TL1, shared-lib, issue-create, fixture, scope:common
# Shared fixture for tests that launch issue-create-dispatch.sh / issue-create.sh (#2831).
# Those scripts now refuse to file without a reviewed final artifact (--final-artifact) and an
# active claim (ISSUE_CREATE_CLAIM). Source AFTER harness_isolate: every helper writes only under
# the pinned WORKFLOW_STATE_DIR and fails closed when the pin is missing.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "issue-create-artifact-fixture.sh: source only" >&2; exit 1; fi

_ICA_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ICA_CLAIM_CLI="$_ICA_ROOT/bin/github-issues/issue-create-claim"

_ica_np() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s\n' "$1"; fi; }

_ica_require_pin() {
    if [ -z "${WORKFLOW_STATE_DIR:-}" ] || [ -z "${WORKFLOW_PLANS_DIR:-}" ]; then
        echo "issue-create-artifact-fixture: pin WORKFLOW_STATE_DIR and WORKFLOW_PLANS_DIR first" >&2
        return 1
    fi
}

# ica_write_artifact <path> <target_repo> [status=upheld] [verdict=none] [target=]
# A final artifact in the shape `bin/github-issues/issue-review settle` writes: the schema-v3 survey
# fields, top-level target_repo, and review{status}. status "none" omits review entirely;
# target_repo "-" omits target_repo; target "rand" is a random number, so the bytes (the claim
# key) differ even across parallel subshells that share a counter.
ica_write_artifact() {
    local out="${1:?ica_write_artifact: path}" repo="${2:?ica_write_artifact: target_repo}"
    local status="${3:-upheld}" verdict="${4:-none}" target="${5:-}"
    mkdir -p "$(dirname "$out")"
    ICA_REPO="$repo" ICA_STATUS="$status" ICA_VERDICT="$verdict" ICA_TARGET="$target" node -e '
"use strict";
const fs = require("fs");
const e = process.env;
const target = e.ICA_TARGET === "rand" ? require("crypto").randomInt(1, 2 ** 40) : (e.ICA_TARGET ? Number(e.ICA_TARGET) : null);
const a = { schema_version: 3, verdict: e.ICA_VERDICT, same_fix: false, target, children: [], related: [],
  reason: "fixture", relations_mode: "unavailable", relation_errors: [], candidates: [] };
if (e.ICA_REPO !== "-") a.target_repo = e.ICA_REPO;
a.survey = { verdict: a.verdict, target, children: [], related: [], reason: "fixture", same_fix: false };
if (e.ICA_STATUS !== "none") {
  a.review = { status: e.ICA_STATUS, detail: "", verdict: a.verdict, target, children: [], related: [],
    reason: "fixture", worth_filing: true, same_fix: false };
}
fs.writeFileSync(process.argv[1], JSON.stringify(a, null, 2) + "\n");
' "$(_ica_np "$out")"
}

# ica_claim <artifact> — takes a claim through the real CLI and exports ISSUE_CREATE_CLAIM.
ica_claim() {
    _ica_require_pin || return 1
    local out sha
    out="$(node "$(_ica_np "$ICA_CLAIM_CLI")" claim "$(_ica_np "${1:?ica_claim: artifact}")")" || return 1
    sha="$(printf '%s\n' "$out" | sed -n 's/^sha=//p' | head -n 1)"
    [ -n "$sha" ] || return 1
    export ISSUE_CREATE_CLAIM="$sha"
}

# ica_case_artifact <dir> <target_repo> <verdict> — prints the path of a fresh artifact (random
# target, own file) for `--final-artifact "$(ica_case_artifact …)"` at a dispatcher call site.
ica_case_artifact() {
    local art
    art="$(mktemp "${1:?ica_case_artifact: dir}/ica-final.XXXXXX")" || return 1
    ica_write_artifact "$art" "${2:?ica_case_artifact: target_repo}" upheld "${3:?ica_case_artifact: verdict}" rand || return 1
    _ica_np "$art"
}

# ica_claim_fresh <dir> <target_repo> — for tests that launch issue-create.sh directly: writes an
# artifact whose bytes differ per call (random target → its own claim key) and claims it. A claim
# that cannot be taken is reported on stderr and returns 0, so the case's own assertions decide.
ica_claim_fresh() {
    local art
    unset ISSUE_CREATE_CLAIM
    art="$(mktemp "${1:?ica_claim_fresh: dir}/ica-final.XXXXXX")" || { echo "fixture: artifact write failed" >&2; return 0; }
    ica_write_artifact "$art" "${2:?ica_claim_fresh: target_repo}" upheld none rand || { echo "fixture: artifact write failed" >&2; return 0; }
    ica_claim "$art" || echo "fixture: claim unavailable" >&2
    return 0
}

# ica_claim_state <sha> — the claim file's state field (active / spent), or "absent".
ica_claim_state() {
    _ica_require_pin || return 1
    local f="$WORKFLOW_STATE_DIR/issue-create-claims/${1:?ica_claim_state: sha}.json"
    [ -f "$f" ] || { echo absent; return 0; }
    node -e 'try { process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).state)); } catch (e) { process.stdout.write("unreadable"); }' "$(_ica_np "$f")"
    echo
}

# ica_sha <path> — sha256 of the file bytes (the claim key).
ica_sha() {
    node -e 'process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))' "$(_ica_np "${1:?ica_sha: path}")"
    echo
}

# ica_workflow_off <sid> — writes the session's WORKFLOW_OFF marker under the pinned state dir.
ica_workflow_off() {
    _ica_require_pin || return 1
    printf '{"set_at":"2026-01-01T00:00:00.000Z"}\n' > "$WORKFLOW_STATE_DIR/${1:?ica_workflow_off: sid}.workflow-off"
}

# ica_mirror_claim <gi_dir> — for tests that run a COPY of issue-create-dispatch.sh: copies the
# dispatch sibling dir and writes an issue-create-claim wrapper that runs the real CLI.
ica_mirror_claim() {
    local gi="${1:?ica_mirror_claim: dir}"
    mkdir -p "$gi"
    if [ -d "$_ICA_ROOT/bin/github-issues/issue-create-dispatch" ]; then
        cp -R "$_ICA_ROOT/bin/github-issues/issue-create-dispatch" "$gi/"
    fi
    printf '%s\n' '#!/usr/bin/env node' '"use strict";' \
        "const r = require(\"child_process\").spawnSync(process.execPath, [$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$(_ica_np "$ICA_CLAIM_CLI")"), ...process.argv.slice(2)], { stdio: \"inherit\" });" \
        'process.exit(r.status === null ? 1 : r.status);' > "$gi/issue-create-claim"
    chmod +x "$gi/issue-create-claim"
}
