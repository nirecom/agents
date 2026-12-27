# tests/lib/codex-reviewer-fixture/callers.sh — runs the three codex reviewer callers against one repo.
# Sourced after tests/lib/harness.sh and codex-reviewer-fixture.sh; needs AGENTS_ROOT and CXF_TMP.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "callers.sh: source only" >&2; exit 1; fi

CXF_LOG_DIR="$CXF_TMP/codex-log"
CXF_BIN="$CXF_TMP/codex-bin"
CXF_REPO="$CXF_TMP/repo"
CXF_PLAN="$CXF_TMP/plan.md"
CXF_SID=cxf-session
export CODEX_TIMEOUT_SECS=30

ck() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=$2 got=$3"; fi; }
ck_has() { case "$3" in *"$2"*) pass "$1" ;; *) fail "$1" "missing [$2] in: $(printf '%s' "$3" | tail -n 8)" ;; esac; }
ck_lacks() { case "$3" in *"$2"*) fail "$1" "unexpected [$2]" ;; *) pass "$1" ;; esac; }
cxf_digest() { if [ -f "$1" ]; then cksum < "$1"; else printf 'absent'; fi; }
# cxf_real <path> — one spelling of an existing directory whatever form it arrives in.
cxf_real() { node -e 'try { console.log(require("fs").realpathSync.native(process.argv[1]).replace(/\\/g, "/").toLowerCase()) } catch (e) { console.log("(no such path)") }' "$1"; }

# cxf_make_repo <dir> — main plus a feature branch with one committed change and one pending edit.
cxf_make_repo() {
    cxf_init_repo "${1:?}"
    git -C "${1:?}" branch -M main
    git -C "${1:?}" checkout -q -b feature-x
    printf 'one\n' > "$1/a.txt"
    git -C "${1:?}" add a.txt
    git -C "${1:?}" commit -q -m change
    printf 'two\n' >> "$1/a.txt"
}

# cxf_seed_concern — a plan ledger with one open HIGH concern for concern-ledger-confirm-fixed.
cxf_seed_concern() {
    local ctl="$WORKFLOW_STATE_DIR/$CXF_SID.control"
    mkdir -p "$ctl"
    printf '# Detail\n\nthe reviewed plan body\n' > "$WORKFLOW_PLANS_DIR/$CXF_SID-detail.md"
    CXF_LEDGER="$ctl/detail-plan-concern-ledger.txt"
    CXF_JOURNAL="$ctl/detail-plan-concern-journal.tsv"
    rm -f "$CXF_JOURNAL"
    printf '#concern-ledger-v2|detail-plan|%s|cycle=1\n%s\n' "$CXF_SID" \
        'C1|HIGH|open|1|2|plan#s:correctness|a1a1a1a1|review-plan-codex|review-plan-codex|-|the guard is missing' > "$CXF_LEDGER"
}

# cxf_approval <plan|code> — the reply the fake codex gives by default (codex-body.sh).
cxf_approval() { if [ "$1" = code ]; then printf '## Concern Delta\n\n(none)'; else printf 'APPROVED'; fi; }

# cxf_run <plan|code|confirm> <cwd> [extra args] — one real caller with the fake codex first on PATH.
# Sets CXF_OUT, CXF_ERR and CXF_STATUS.
cxf_run() {
    local who="$1" cwd="$2" cmd=()
    shift 2
    case "$who" in
        plan) cmd=(bash "$AGENTS_ROOT/bin/review-plan-codex" --input "$CXF_PLAN" --format detail-plan --no-log) ;;
        code) cmd=(bash "$AGENTS_ROOT/bin/review-code-codex" --base main --base-state RECORDED --no-log) ;;
        confirm) cxf_seed_concern
            cmd=(bash "$AGENTS_ROOT/bin/concern-ledger-confirm-fixed" --format detail-plan --session "$CXF_SID" --ids C1) ;;
    esac
    CXF_STATUS=0
    ( cd "$cwd" || exit 90
      export PATH="$CXF_BIN:$PATH" HOME="$CXF_TMP/home"
      run_with_timeout 60 "${cmd[@]}" "$@" ) > "$CXF_TMP/out.txt" 2> "$CXF_TMP/err.txt" || CXF_STATUS=$?
    CXF_OUT="$(cat "$CXF_TMP/out.txt")"
    CXF_ERR="$(cat "$CXF_TMP/err.txt")"
}

mkdir -p "$CXF_TMP/home" "$CXF_TMP/no-git" "$CXF_TMP/transcripts"
export CLAUDE_TRANSCRIPT_BASE_DIR="$CXF_TMP/transcripts" GIT_CEILING_DIRECTORIES="$CXF_TMP"
printf '# Plan\n\n1. edit a.txt\n' > "$CXF_PLAN"
cxf_write_codex "$CXF_BIN" "$CXF_LOG_DIR"
cxf_make_repo "$CXF_REPO"
