#!/usr/bin/env bash
# bin/lib/concern-ledger/upstream-recommend.sh — the effective recommend of an [upstream-inconsistency …]
# concern (#2814, #3077): the reviewer's recommend checked against the upstream artifact and the
# decision history. Criteria: skills/_shared/priority-hierarchy/tag.md "Recommend criteria".
# Sourced by bin/lib/concern-ledger.sh after upstream-tag.sh (it uses that file's parser and
# format-table readers); no `set -e` (a sourced library).

# The reason `list` writes on the A it records for an effective-A row; never an approval.
CL_UPSTREAM_AUTO_REASON='auto-a'

# _cl_upstream_unit_in <file> <quote> — rc 0 when the quote is one whole line (list marker
# stripped) or one sentence of a line, whitespace runs and a final period aside.
_cl_upstream_unit_in() {
    [ -f "$1" ] && [ -n "$2" ] || return 1
    CLU_Q="$2" awk 'function norm(s) {gsub(/[[:space:]]+/, " ", s); sub(/^ /, "", s); sub(/ $/, "", s); sub(/\.$/, "", s); return s}
        BEGIN {q = norm(ENVIRON["CLU_Q"]); if (q == "") exit}
        {sub(/\r$/, ""); l = $0; sub(/^[[:space:]]*/, "", l)
         if (match(l, /^(#+|[-*+]|[0-9]+[.)])[[:space:]]+/)) l = substr(l, RLENGTH + 1)
         l = norm(l); if (l == q) {f = 1; exit}
         n = split(l, p, /\. /); if (n > 1) for (i = 1; i <= n; i++) if (norm(p[i]) == q) {f = 1; exit}}
        END {exit f ? 0 : 1}' "$1"
}

# _cl_upstream_source_file <source> <sid> <ctx-files…> — the upstream artifact for a source:
# the plan step's file, or for test-design a --context-file whose basename says so.
_cl_upstream_source_file() {
    local src="$1" sid="$2" p; shift 2
    if [ "$src" = test-design ]; then
        for p in "$@"; do case "${p##*/}" in *test-design*) printf '%s' "$p"; return 0 ;; esac; done
        return 1
    fi
    [ "$src" = intent ] && src=clarify_intent
    p="$(node "$CL_UPSTREAM_CHECKOUT/bin/plan-artifact-path" --step "$src" --session "$sid" 2>/dev/null)" || return 1
    [ -n "$p" ] || return 1
    printf '%s' "${p//\\//}"
}

# cl_upstream_had_a <ctl> <fmt> <cycle> <id> <hash> <restated 0|1> — rc 0 when decisions.tsv holds
# an A for exactly this key: a user's A always, an automatic A only when the reviewer restated the
# concern as `Cn: unresolved` (the automatic revision did not fix it).
cl_upstream_had_a() {
    local f="$1/$2-upstream-decisions.tsv"
    [ -f "$f" ] || return 1
    awk -F'\t' -v c="$3" -v i="$4" -v h="$5" -v r="$6" -v a="$CL_UPSTREAM_AUTO_REASON" '{sub(/\r$/,"")}
        $1==c && $2==i && $3==h && $4=="A" && ($5!=a || r=="1") {x=1} END{exit !x}' "$f"
}

# cl_upstream_effective_recommend [--after-a] <fmt> <text> <sid> [ctx-files…] —
# "<eff>\t<return step>\t<why>". A is the default; B survives only with a verbatim whole-unit quote
# and a real defect. --after-a (the key had an A, see cl_upstream_had_a): never A; B when the B
# check passes, else C.
cl_upstream_effective_recommend() {
    local CLU_AFTER_A=0
    if [ "${1:-}" = --after-a ]; then CLU_AFTER_A=1; shift; fi
    local fmt="$1" text="$2" sid="$3" ret=""; shift 3
    cl_upstream_header "$text" || true
    ret="$(cl_upstream_return_step "$fmt" "$CLU_SRC" 2>/dev/null)"
    _cl_upstream_reco "$fmt" "$text" "$sid" "$CLU_CAUSE" "$CLU_REC" "$CLU_SRC" "$@"
    printf '%s\t%s\t%s' "$CLU_EFF" "$ret" "$CLU_WHY"
}
# _cl_upstream_defect_why <defect> <quote> — why the defect shows no concrete upstream contradiction
# or omission (empty, a placeholder, too short, or the quote again); nothing when it does.
_cl_upstream_defect_why() {
    local d k
    d="$(_cl_upstream_trim "$1")"
    [ -n "$d" ] || { printf 'the defect is empty'; return 0; }
    k="${d,,}"; k="${k//[[:space:][:punct:]]/}"; k="${k//…/}"; k="${k//—/}"
    case "$k" in
        ''|tbd|tba|todo|fixme|xxx|na|none|nil|null|unknown|unspecified|placeholder|same|seeabove|etc)
            printf 'the defect is a placeholder, not a concrete upstream contradiction or omission'; return 0 ;;
    esac
    [ "${#d}" -ge "$CL_UPSTREAM_DEFECT_MIN" ] || { printf 'the defect is shorter than %s characters' "$CL_UPSTREAM_DEFECT_MIN"; return 0; }
    [ "$d" != "$(_cl_upstream_trim "$2")" ] || printf 'the defect only repeats the quote'
    return 0
}

# cl_upstream_b_check <fmt> <sid> <source> <cause> <quote> <quote2> <defect> [ctx-files…] — sets
# CLU_WHY to why B cannot stand (empty when it can): the source is an upstream of the format, the
# quote is a whole unit of that artifact, the defect is concrete, and upstream-conflict has quote2.
cl_upstream_b_check() {
    local fmt="$1" sid="$2" src="$3" cause="$4" q="$5" q2="$6" d="$7" row roles file; shift 7
    CLU_WHY=""
    row="$(cl_upstream_format_row "$fmt")" || { CLU_WHY="unknown format: $fmt"; return 0; }
    roles="${row#*|}"; roles="${roles%%|*}"
    case ", $roles, " in *", $src, "*) ;; *) CLU_WHY="source=$src is not an upstream of $fmt"; return 0 ;; esac
    file="$(_cl_upstream_source_file "$src" "$sid" "$@")" || { CLU_WHY="the $src artifact is not available"; return 0; }
    _cl_upstream_unit_in "$file" "$q" || { CLU_WHY="the quote is not a whole line or sentence of the $src artifact"; return 0; }
    CLU_WHY="$(_cl_upstream_defect_why "$d" "$q")"
    [ -z "$CLU_WHY" ] || return 0
    if [ "$cause" = upstream-conflict ]; then
        _cl_upstream_unit_in "$file" "$q2" || CLU_WHY="upstream-conflict needs a whole-unit quote2 of the $src artifact"
    fi
    return 0
}

# _cl_upstream_reco <fmt> <text> <sid> <cause> <recommend> <source> [ctx-files…] — CLU_EFF and
# CLU_WHY; CLU_AFTER_A (dynamic scope, set by cl_upstream_effective_recommend) applies the history.
_cl_upstream_reco() {
    local fmt="$1" text="$2" sid="$3" cause="$4" rec="$5" src="$6" after="${CLU_AFTER_A:-0}"; shift 6
    CLU_EFF=A; CLU_WHY=""
    if ! _cl_upstream_parse "$text"; then
        CLU_WHY="the tag fields are unreadable (a delimiter is missing, doubled or out of order)"
        [ "$after" = 1 ] && CLU_EFF=C
        return
    fi
    case "$cause" in
        wording-only) CLU_EFF=C; [ "$rec" = C ] || CLU_WHY="cause=wording-only recommends C"; return ;;
        deviation-add|deviation-relax|deviation-remove|deviation-reinterpret)
            if [ "$after" != 1 ]; then [ "$rec" = A ] || CLU_WHY="a downstream deviation is revised downstream (A)"; return; fi ;;
        upstream-gap|upstream-conflict|upstream-infeasible) ;;
        *) CLU_WHY="unknown cause: $cause"; [ "$after" = 1 ] && CLU_EFF=C; return ;;
    esac
    if [ "$after" != 1 ]; then
        case "$rec" in
            A) return ;;
            C) CLU_WHY="C applies only to cause=wording-only"; return ;;
            B) ;;
            *) CLU_WHY="unknown recommend: $rec"; return ;;
        esac
    fi
    cl_upstream_b_check "$fmt" "$sid" "$src" "$cause" "$CLU_QUOTE" "$CLU_QUOTE2" "$CLU_DEFECT" "$@"
    if [ -z "$CLU_WHY" ]; then CLU_EFF=B; return; fi
    [ "$after" = 1 ] || return
    CLU_EFF=C; CLU_WHY="an A of this cycle came back unresolved and B fails: $CLU_WHY"
}

:  # load-success rc for the entrypoint's source check
