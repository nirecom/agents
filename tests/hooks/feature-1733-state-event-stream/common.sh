# shellcheck shell=bash
# tests/hooks/feature-1733-state-event-stream/common.sh
# Tests: hooks/workflow-state/state-io/core.js, hooks/workflow-state/state-io/events.js, hooks/workflow-state/state-io/projection.js
# Tags: workflow-state, event-stream, state-io, harness, scope:issue-specific, pwsh-not-required, TL2
#
# Shared harness for the #1733 event-stream suite. SOURCED, never run standalone.
# ISOLATION: state dir, AGENTS_MAIN_ROOT, HOME and plans dir all point at per-file temp dirs.
# NO SKIP PATH: a missing module must surface as a FAILING assertion; report_totals converts
# any SKIP into a FAIL and finish() exits 0 or 1 only (77 is the dispatcher's node-absent code).

if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "common.sh: source only" >&2; exit 1; fi
set -uo pipefail

command -v node >/dev/null 2>&1 || { echo "SKIP: node not available"; exit 77; }

_COMMON_SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"

TMPROOT="$(mktemp -d)"
trap 'chmod -R u+rwx "$TMPROOT" >/dev/null 2>&1 || true; rm -rf "$TMPROOT"' EXIT

PASS=0
FAIL=0
SKIPPED=0

pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1${2:+ — $2}"; FAIL=$((FAIL + 1)); }
skip() { echo "SKIP: $1"; SKIPPED=$((SKIPPED + 1)); }

assert_eq() { # <name> <want> <got>
    local name="$1" want="$2" got="$3"
    if [ "$want" = "$got" ]; then pass "$name"
    else fail "$name" "want=$(printf '%q' "$want") got=$(printf '%q' "$got")"; fi
}

assert_ne() { # <name> <unwanted> <got>
    local name="$1" bad="$2" got="$3"
    if [ "$bad" != "$got" ]; then pass "$name"
    else fail "$name" "got the forbidden value $(printf '%q' "$got")"; fi
}

report_totals() { # <file-label>
    if [ "$SKIPPED" -ne 0 ]; then
        echo "FAIL: $1 reported $SKIPPED skipped case(s) — this suite has no skip path"
        FAIL=$((FAIL + 1))
    fi
    echo ""
    echo "Total[$1]: PASS=$PASS FAIL=$FAIL SKIP=$SKIPPED"
}

# finish <file-label> — the single exit point of every case file. Exit is 0 or 1, never
# the raw FAIL count (it could be 77, the dispatcher's node-absent code, or >255).
finish() { # <file-label>
    report_totals "$1"
    [ "$FAIL" -eq 0 ] || exit 1
    exit 0
}

native_path() { (cd "$1" 2>/dev/null && (pwd -W 2>/dev/null || pwd)) || printf '%s' "$1"; }

WF="$TMPROOT/wf";       mkdir -p "$WF"
CFG="$TMPROOT/cfg";     mkdir -p "$CFG"
ISO_HOME="$TMPROOT/h";  mkdir -p "$ISO_HOME"
PLANS="$TMPROOT/plans"; mkdir -p "$PLANS"
printf '# fixture config for tests/feature-1733-state-event-stream/*\nAGENT_FIXTURE=1\n' > "$CFG/.env"

WF_NATIVE="$(native_path "$WF")"
CFG_NATIVE="$(native_path "$CFG")"
ISO_HOME_NATIVE="$(native_path "$ISO_HOME")"
PLANS_NATIVE="$(native_path "$PLANS")"

# Pin the state/plans pair once at top level, before the first exec below.
export WORKFLOW_STATE_DIR="$WF_NATIVE" WORKFLOW_PLANS_DIR="$PLANS_NATIVE"

# node_env — the isolation env prefix shared by every node invocation below.
node_env() {
    printf '%s' "WORKFLOW_STATE_DIR=$WF_NATIVE AGENTS_MAIN_ROOT=$CFG_NATIVE WORKFLOW_PLANS_DIR=$PLANS_NATIVE"
}

# mk_git_repo <dir> <branch> — a REAL repository with one commit: a plain directory only
# exercises the `git -C <path> rev-parse` FAILURE branch, never path_source=tool_input.
mk_git_repo() { # <dir> <branch>
    local dir="$1" branch="$2"
    mkdir -p "$dir" || return 1
    git -C "${dir:?}" init -q >/dev/null 2>&1 || return 1
    git -C "${dir:?}" symbolic-ref HEAD refs/heads/main >/dev/null 2>&1
    git -C "${dir:?}" config user.email "fixture@example.com" >/dev/null 2>&1
    git -C "${dir:?}" config user.name "1733 fixture" >/dev/null 2>&1
    git -C "${dir:?}" config commit.gpgsign false >/dev/null 2>&1
    git -C "${dir:?}" config core.hooksPath "$dir/.git/no-hooks" >/dev/null 2>&1
    printf 'fixture\n' > "$dir/README.md"
    git -C "${dir:?}" add README.md >/dev/null 2>&1 || return 1
    git -C "${dir:?}" commit -q --no-verify -m "fixture" >/dev/null 2>&1 || return 1
    if [ "$branch" != "main" ]; then
        git -C "${dir:?}" checkout -q -B "$branch" >/dev/null 2>&1 || return 1
    fi
    return 0
}

# json_path <dir> — a JSON-string-safe absolute path for the host (backslashes escaped).
json_path() { native_path "$1" | sed 's/\\/\\\\/g'; }

# fs_snapshot <root> <exclude-dir> — "path checksum" per file under <root> outside
# <exclude-dir>, so two snapshots show whether anything appeared, vanished or changed
# where the code may not write. cksum is POSIX (macOS and git-bash alike).
fs_snapshot() { # <root> <exclude-dir>
    local root="$1" excl="$2" f
    find "$root" -type f 2>/dev/null | LC_ALL=C sort | while IFS= read -r f; do
        case "$f" in
            "$excl"/*|"$excl") continue ;;
        esac
        printf '%s %s\n' "$f" "$(cksum < "$f" 2>/dev/null | tr -s ' ' '-')"
    done
}

# Opt-in fixtures: a case file calls only the use_* it needs. The unset keeps an
# inherited value from hiding a missing call.
unset EXPECT_STATE_VERSION GLOSSARY_REPO_NATIVE

# Read from its owner so no case hard-codes a version the next schema bump would stale.
use_state_version() {
    EXPECT_STATE_VERSION="$(cd "$_COMMON_SCRIPT_CHECKOUT_ROOT" && node -p 'require("./hooks/workflow-state/state-io/core").CURRENT_STATE_VERSION' 2>/dev/null)"
}

use_glossary_fixture() {
    GLOSSARY_REPO="$TMPROOT/glossary-repo"
    mk_git_repo "$GLOSSARY_REPO" main || { echo "FAIL: common.sh could not build the glossary fixture repo"; exit 1; }
    GLOSSARY_REPO_NATIVE="$(native_path "$GLOSSARY_REPO")"
    export GLOSSARY_REPO_NATIVE
}

SID_N=0
# Assigns a fresh session id into $SID. NOT a command substitution — `SID=$(next_sid)`
# would bump the counter inside a subshell and hand every case the same state file.
next_sid() { SID_N=$((SID_N + 1)); printf -v SID "sid1733-%s-%02d" "${CASE_TAG:-x}" "$SID_N"; }

# nodejs <sid> <js> — runs one node process in the repo root with the isolation env.
# Sets NODE_OUT (stdout+stderr) and NODE_RC.
nodejs() {
    local sid="$1" js="$2"
    NODE_RC=0
    NODE_OUT="$(cd "$_COMMON_SCRIPT_CHECKOUT_ROOT" && env \
        WORKFLOW_STATE_DIR="$WF_NATIVE" AGENTS_MAIN_ROOT="$CFG_NATIVE" \
        WORKFLOW_PLANS_DIR="$PLANS_NATIVE" \
        HOME="$ISO_HOME" USERPROFILE="$ISO_HOME_NATIVE" SID="$sid" \
        "$_COMMON_SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" 60 node -e "$js" 2>&1)" || NODE_RC=$?
}

# nodejs_env <extra-env-assignments> <sid> <js> — as nodejs, plus extra env vars.
nodejs_env() {
    local extra="$1" sid="$2" js="$3"
    NODE_RC=0
    # shellcheck disable=SC2086
    NODE_OUT="$(cd "$_COMMON_SCRIPT_CHECKOUT_ROOT" && env \
        WORKFLOW_STATE_DIR="$WF_NATIVE" AGENTS_MAIN_ROOT="$CFG_NATIVE" \
        WORKFLOW_PLANS_DIR="$PLANS_NATIVE" \
        HOME="$ISO_HOME" USERPROFILE="$ISO_HOME_NATIVE" SID="$sid" $extra \
        "$_COMMON_SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" 60 node -e "$js" 2>&1)" || NODE_RC=$?
}

# nodejs_bg <sid> <js> <stdout-file> — same, detached. Used by concurrency.sh.
nodejs_bg() {
    local sid="$1" js="$2" outfile="$3"
    (cd "$_COMMON_SCRIPT_CHECKOUT_ROOT" && env \
        WORKFLOW_STATE_DIR="$WF_NATIVE" AGENTS_MAIN_ROOT="$CFG_NATIVE" \
        WORKFLOW_PLANS_DIR="$PLANS_NATIVE" \
        HOME="$ISO_HOME" USERPROFILE="$ISO_HOME_NATIVE" SID="$sid" \
        "$_COMMON_SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" 60 node -e "$js" >"$outfile" 2>&1) &
}

# seed_save / seed_restore — build a seed state once, then put the three directories a
# case writes to back at the same paths and sid, so nothing inside needs rewriting.
seed_save() {
    SEED_SID="$SID"
    mkdir "$TMPROOT/seed" && cp -Rp "$WF" "$TMPROOT/seed/wf" \
        && cp -Rp "$PLANS" "$TMPROOT/seed/plans" && cp -Rp "$ISO_HOME" "$TMPROOT/seed/h" \
        || { fail "seed_save" "could not copy the seed directories"; return 1; }
}

# An empty or inherited variable would aim the delete at a real home or state dir, so
# all three paths are checked against TMPROOT before the first one is removed.
seed_restore() {
    local p
    [ -n "${TMPROOT:-}" ] || { fail "seed_restore" "TMPROOT is empty; nothing deleted"; return 1; }
    for p in "${WF:-}" "${PLANS:-}" "${ISO_HOME:-}"; do
        case "$p" in
            *..*) ;;
            "$TMPROOT"/?*) continue ;;
        esac
        fail "seed_restore" "refusing path '$p' (not under TMPROOT, or contains ..); nothing deleted"
        return 1
    done
    [ -n "${SEED_SID:-}" ] && [ -d "$TMPROOT/seed/h" ] \
        || { fail "seed_restore" "no saved seed; nothing deleted"; return 1; }
    rm -rf "$WF" "$PLANS" "$ISO_HOME" && cp -Rp "$TMPROOT/seed/wf" "$WF" \
        && cp -Rp "$TMPROOT/seed/plans" "$PLANS" && cp -Rp "$TMPROOT/seed/h" "$ISO_HOME" \
        || { fail "seed_restore" "could not restore the seed directories"; return 1; }
    SID="$SEED_SID"
}

# nodejs_cases <js> [extra-env] — one node process for several cases (one startup cost):
# each JS case is a shared_case with its own sid and helpers; case_line picks its output.
nodejs_cases() { # <js> [extra-env]
    next_sid
    nodejs_env "${2:-}" "$SID" "$PRE$CASES_JS$1"
    CASES_OUT="$NODE_OUT"
}

# case_line <case name> — sets NODE_OUT to that case's output; a missing line FAILS it.
case_line() { # <case name>
    local line
    while IFS= read -r line; do
        case "$line" in
            "$1"$'\t'*) NODE_OUT="${line#*$'\t'}"; NODE_OUT="${NODE_OUT%$'\r'}"; return 0 ;;
        esac
    done <<<"$CASES_OUT"
    fail "$1" "no result line from the shared node run: $(printf '%q' "${CASES_OUT:0:400}")"
    return 1
}

# run_case <label> — names the case and ALWAYS returns 0. A missing module must FAIL an
# assertion; skipping on absence would let the dispatcher go green with nothing built.
run_case() { # <label>
    CURRENT_CASE="$1"
    return 0
}

# ── capability probes (diagnostics only — they must never gate a case) ───────
mod_exists() { [ -f "$_COMMON_SCRIPT_CHECKOUT_ROOT/$1" ]; }

# exports_have <require-path-relative-to-repo-root> <export-name>
exports_have() {
    local out
    out="$(cd "$_COMMON_SCRIPT_CHECKOUT_ROOT" && env \
        WORKFLOW_STATE_DIR="$WF_NATIVE" AGENTS_MAIN_ROOT="$CFG_NATIVE" \
        WORKFLOW_PLANS_DIR="$PLANS_NATIVE" \
        HOME="$ISO_HOME" USERPROFILE="$ISO_HOME_NATIVE" \
        "$_COMMON_SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" 30 node -e \
        "try{const m=require('$1');console.log(m['$2']===undefined?'NO':'YES');}catch(e){console.log('NO');}" \
        2>/dev/null)" || out="NO"
    [ "$out" = "YES" ]
}

# feature_banner — DIAGNOSTIC ONLY, gates nothing: tells "not implemented yet" apart
# from a broken harness behind a wall of failures. Runs once, when this file is sourced.
feature_banner() {
    if mod_exists "hooks/workflow-state/state-io/events.js" \
        && mod_exists "hooks/workflow-state/state-io/projection.js" \
        && exports_have "./hooks/workflow-state/state-io" "appendEvents"; then
        echo "# feature-probe: #1733 event-stream modules present"
    else
        echo "# feature-probe: #1733 event-stream modules ABSENT — every case below is expected to FAIL (test-first)"
    fi
}

# ── shared JS preambles ──────────────────────────────────────────────────────
PRE='const S = require("./hooks/workflow-state/state-io");
const fs = require("fs"), path = require("path");
const sid = process.env.SID;
const sleep = (ms) => { const t = Date.now(); while (Date.now() - t < ms) {} };
const per_sid = (s) => {
  const sp = () => path.join(process.env.WORKFLOW_STATE_DIR, s + ".json");
  const raw = () => fs.readFileSync(sp(), "utf8");
  const rd = () => JSON.parse(raw());
  return { sid: s, sp, raw, rd,
    wraw: (o) => fs.writeFileSync(sp(), JSON.stringify(o, null, 2)),
    evs: (kind) => rd().events.filter((e) => !kind || e.kind === kind),
    cur: () => rd().current };
};
const { sp, raw, rd, wraw, evs, cur } = per_sid(sid);
'

# Prints "<name><TAB><what the case printed>" per case. stdout and stderr are captured
# together (as nodejs merges them) and a throw stays inside its own case.
CASES_JS='const shared_case = (name, fn) => {
  const streams = [process.stdout, process.stderr], writes = streams.map((s) => s.write);
  let out = "";
  streams.forEach((s) => { s.write = (c) => { out += c; return true; }; });
  try { fn(per_sid(sid + "-" + name.split("/")[0])); }
  catch (e) { out += (e && e.stack) || String(e); }
  finally { streams.forEach((s, i) => { s.write = writes[i]; }); }
  process.stdout.write(name + "\t" + out.replace(/\r?\n$/, "").replace(/\r?\n/g, "\\n") + "\n");
};
'

# genuine(sid) observes the module-private hasGenuineRecordedComplete: S3 of
# evaluateResumability answers intent-artifact-missing exactly when clarify_intent is
# genuinely complete AND its plan artifact is gone (see plan_artifact). CONFOUNDER: S0
# (no progress) and S1 (user_verification complete) also refuse; no case may complete it.
GENUINE_JS='const ES = require("./hooks/workflow-state/effective-state");
const GENUINE_SUBJECT = "clarify_intent";
const inheritance = (s) => {
  const st = S.readState(s);
  try { return ES.evaluateResumability(st); } catch (e) { return { threw: e && e.name }; }
};
const genuine = (s) => {
  const v = inheritance(s);
  if (v && v.threw) return "THREW:" + v.threw;
  return !!(v && v.eligible === false && v.reason === "intent-artifact-missing");
};
// Creates/removes the clarify_intent plan artifact that S3 requires to be ABSENT.
const plan_artifact = (s, present) => {
  const p = path.join(process.env.WORKFLOW_PLANS_DIR, s + "-intent.md");
  if (present) fs.writeFileSync(p, "# fixture intent\n");
  else if (fs.existsSync(p)) fs.unlinkSync(p);
};
'

# Seeds the plan_approvals #1133/#2709 require before outline/detail may be `complete`.
# Each writes its plan artifact; a case that needs one ABSENT removes it afterwards.
APPROVE_GATED_JS='const CA = require("./hooks/workflow-state/completion-approval");
const PAF = require("./tests/lib/plan-approval-fixture");
for (const s of CA.APPROVAL_GATED_STEPS) {
  PAF.approveLive(sid, s);
}
'

# #2529: a glossary-gated step reaches `complete` only with a current glossary_check
# record. Records bind to the use_glossary_fixture repo (empty index), keeping the real
# worktree out of the fingerprint; completion recomputes it from the cwd git root, so
# the completing call runs inside in_glossary_repo as well.
GLOSSARY_JS='const GCR = require("./tests/lib/glossary-check-record");
const GLOSSARY_REPO = process.env.GLOSSARY_REPO_NATIVE;
if (!GLOSSARY_REPO) throw new Error("GLOSSARY_JS needs use_glossary_fixture: call it after sourcing common.sh");
const in_glossary_repo = (fn) => {
  const prev = process.cwd();
  process.chdir(GLOSSARY_REPO);
  try { return fn(); } finally { process.chdir(prev); }
};
const glossary_record = (s, ...steps) => { for (const st of steps) GCR.recordGlossaryCheck(s, st, GLOSSARY_REPO); };
const complete_gated = (s, step, extra) =>
  GCR.completeWithRecord(s, step, GLOSSARY_REPO, (a, b, c) => S.markStep(a, b, c, extra));
'

feature_banner
