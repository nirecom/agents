#!/usr/bin/env bash
# bin/lib/concern-ledger/upstream-tag.sh — the single owner of the [upstream-inconsistency …]
# concern tag (#2814). A tagged concern is never rejected; the user decides it, and only a
# recorded C or course-correction (cycle + id + exact body hash) lets cl_accept close it. Tag format
# and causes: skills/_shared/priority-hierarchy/tag.md; the format table: core.md (read here, never
# copied). The effective recommend: upstream-recommend.sh.
# Sourced by bin/lib/concern-ledger.sh; no `set -e` (a sourced library).

CL_UPSTREAM_TAG_PREFIX='[upstream-inconsistency '
CL_UPSTREAM_ACCEPT_LABEL='accepted(upstream-inconsistency)'
CL_UPSTREAM_HDR_RE='\[upstream-inconsistency cause=([^] ]*) recommend=([^] ]*) source=([^] ]*)\]'
CL_UPSTREAM_CHECKOUT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." 2>/dev/null && pwd)"
CL_UPSTREAM_CORE_MD="$CL_UPSTREAM_CHECKOUT/skills/_shared/priority-hierarchy/core.md"
# Control characters built at runtime: MSYS bash drops a $'\r' literal read from a sourced file.
printf -v CL_UPSTREAM_TAB '\t'
printf -v CL_UPSTREAM_CR '\r'
printf -v CL_UPSTREAM_LF '\n'

# Minimum defect length (trimmed characters) for B to survive; a shorter defect shows nothing concrete.
# shellcheck disable=SC2034  # read by upstream-recommend.sh
CL_UPSTREAM_DEFECT_MIN=12

# _cl_upstream_head <text> — the text minus an optional leading `[SEV] ` and one leading
# `$CL_DRIFT_TAG_PREFIX…] ` tag (core.md and combined-glossary.md both place their tag right after
# [SEV], so either may come first).
_cl_upstream_head() {
    local s="$1"
    if [[ "$s" =~ ^\[[A-Z]+\]\  ]]; then s="${s#"${BASH_REMATCH[0]}"}"; fi
    case "$s" in "$CL_DRIFT_TAG_PREFIX"*"]"*) s="${s#*]}"; s="${s# }" ;; esac
    printf '%s' "$s"
}

# cl_is_upstream_tagged <text> — the one tag predicate (list, reject, accept, parse): rc 0 when the
# text after [SEV] opens with the tag, alone or after one drift tag; a later tag does not count.
cl_is_upstream_tagged() {
    case "$(_cl_upstream_head "$1")" in "$CL_UPSTREAM_TAG_PREFIX"*) return 0 ;; esac
    return 1
}

# cl_upstream_header <text> — set CLU_CAUSE, CLU_REC, CLU_SRC from the leading tag;
# rc 1 (all empty) when the text does not open with a well-formed tag header.
# shellcheck disable=SC2034  # CLU_* are read by upstream-recommend.sh and list.sh
cl_upstream_header() {
    CLU_CAUSE=""; CLU_REC=""; CLU_SRC=""
    [[ "$(_cl_upstream_head "$1")" =~ ^$CL_UPSTREAM_HDR_RE ]] || return 1
    CLU_CAUSE="${BASH_REMATCH[1]}"; CLU_REC="${BASH_REMATCH[2]}"; CLU_SRC="${BASH_REMATCH[3]}"
    return 0
}

# cl_upstream_text_hash <line> — sha256 of the body: the line minus its `C<N>. ` / `<N>. `
# prefix and trailing whitespace (CR/LF included). Inner whitespace is kept as is.
cl_upstream_text_hash() {
    local b="$1"
    b="${b%"${b##*[![:space:]]}"}"
    if [[ "$b" =~ ^C?[0-9]+\.\  ]]; then b="${b#"${BASH_REMATCH[0]}"}"; fi
    cl_sha256 "$b"
}

# cl_upstream_tsv_field <text> — one TSV-safe field: \ -> \\, tab -> \t, CR -> \r, LF -> \n.
cl_upstream_tsv_field() {
    # shellcheck disable=SC1003  # a literal backslash, not an escaped quote
    local s="$1" bs='\'
    s="${s//"$bs"/"$bs$bs"}"
    s="${s//"$CL_UPSTREAM_TAB"/"${bs}t"}"
    s="${s//"$CL_UPSTREAM_CR"/"${bs}r"}"
    s="${s//"$CL_UPSTREAM_LF"/"${bs}n"}"
    printf '%s' "$s"
}

# cl_upstream_reject_control <value> — rc 2 when the value holds a tab, CR or LF.
cl_upstream_reject_control() {
    case "$1" in *"$CL_UPSTREAM_TAB"*|*"$CL_UPSTREAM_CR"*|*"$CL_UPSTREAM_LF"*) return 2 ;; esac
    return 0
}

# _cl_upstream_parse <text> — set CLU_SECTION … CLU_QUOTE2 from the tag's fields. rc 1 (all
# empty) unless every field delimiter occurs exactly once (quote2 at most once), in fixed order.
_cl_upstream_parse() {
    CLU_SECTION=""; CLU_QUOTE=""; CLU_DOWNSTREAM=""; CLU_DEFECT=""; CLU_REASON=""; CLU_QUOTE2=""
    local s="$1" d t pre last=-1 n rest
    cl_is_upstream_tagged "$s" || return 1
    s="$(_cl_upstream_head "$s")"; s="${s#"$CL_UPSTREAM_TAG_PREFIX"}"
    case "$s" in *"]"*) ;; *) return 1 ;; esac
    s="${s#*]}"; s="${s# }"
    case "$s" in "$CL_DRIFT_TAG_PREFIX"*"]"*) s="${s#*]}"; s="${s# }" ;; esac
    s="${s%"${s##*[![:space:]]}"}"
    case "$s" in "section: "*) ;; *) return 1 ;; esac
    for d in " ; section: " " ; quote: " " ; downstream: " " ; defect: " " ; reason: " " ; quote2: "; do
        t="${s//"$d"/}"; n=$(( (${#s} - ${#t}) / ${#d} ))
        case "$d:$n" in " ; section: :0"|" ; quote2: :0") continue ;; " ; section: :"*) return 1 ;; *:1) ;; *) return 1 ;; esac
        pre="${s%%"$d"*}"
        [ "${#pre}" -gt "$last" ] || return 1
        last="${#pre}"
    done
    rest="${s#section: }"
    CLU_SECTION="${rest%%" ; quote: "*}"; rest="${rest#*" ; quote: "}"
    CLU_QUOTE="${rest%%" ; downstream: "*}"; rest="${rest#*" ; downstream: "}"
    CLU_DOWNSTREAM="${rest%%" ; defect: "*}"; rest="${rest#*" ; defect: "}"
    CLU_DEFECT="${rest%%" ; reason: "*}"; rest="${rest#*" ; reason: "}"
    CLU_REASON="${rest%%" ; quote2: "*}"
    case "$rest" in *" ; quote2: "*) CLU_QUOTE2="${rest#*" ; quote2: "}" ;; esac
    CLU_QUOTE="${CLU_QUOTE#«}"; CLU_QUOTE="${CLU_QUOTE%»}"
    CLU_DOWNSTREAM="${CLU_DOWNSTREAM#«}"; CLU_DOWNSTREAM="${CLU_DOWNSTREAM%»}"
    CLU_QUOTE2="${CLU_QUOTE2#«}"; CLU_QUOTE2="${CLU_QUOTE2%»}"
    return 0
}

# cl_upstream_field <text> <name> — one field's value («» stripped); empty when unreadable.
cl_upstream_field() {
    _cl_upstream_parse "$1" || return 0
    case "$2" in
        section) printf '%s' "$CLU_SECTION" ;; quote) printf '%s' "$CLU_QUOTE" ;;
        downstream) printf '%s' "$CLU_DOWNSTREAM" ;; defect) printf '%s' "$CLU_DEFECT" ;;
        reason) printf '%s' "$CLU_REASON" ;; quote2) printf '%s' "$CLU_QUOTE2" ;;
    esac
    return 0
}

# cl_upstream_cycle <sid> <fmt> — the review cycle derived from the workflow events (#3038 S3-6:
# review-cycle.js); rc 1 when the state cannot be read. No cycle file is read, and no fallback to 1.
cl_upstream_cycle() {
    local c
    [ -n "$1" ] && [ -n "$2" ] || return 1
    c="$(node "$CL_UPSTREAM_CHECKOUT/bin/lib/review-loop-upstream/review-cycle.js" --session "$1" --format "$2" 2>/dev/null)" || return 1
    c="${c%$'\r'}"
    case "$c" in ''|*[!0-9]*) return 1 ;; esac
    printf '%s' "$c"
}

# cl_upstream_prior_choice <ctl> <fmt> <cycle> <id> <hash> — "C" or "course-correction" when the
# latest decision for exactly this (cycle, id, hash) is that choice; nothing otherwise.
cl_upstream_prior_choice() {
    local f="$1/$2-upstream-decisions.tsv"
    [ -f "$f" ] || return 0
    awk -F'\t' -v c="$3" -v i="$4" -v h="$5" '{sub(/\r$/,"")} $1==c && $2==i && $3==h {ch=$4}
        END{if (ch=="C" || ch=="course-correction") print ch}' "$f"
}

# cl_upstream_is_resolved_choice <choice> — rc 0 for a choice that resolves the concern as is
# (C, or a course-correction record); rc 1 otherwise.
cl_upstream_is_resolved_choice() {
    case "$1" in C|course-correction) return 0 ;; esac
    return 1
}

# cl_upstream_is_listed <ctl> <fmt> <cycle> <id> <hash> — rc 0 when the pair is in the cycle's
# highest round of upstream-seen.tsv, which holds only the latest list (each list replaces the
# cycle's rows at its round and later); rc 2 otherwise (a missing file lists nothing).
cl_upstream_is_listed() {
    local f="$1/$2-upstream-seen.tsv"
    [ -f "$f" ] || return 2
    awk -F'\t' -v c="$3" -v i="$4" -v h="$5" '{sub(/\r$/,"")} $1==c {r[NR]=$2+0; id[NR]=$3; hs[NR]=$4; if ($2+0>m) m=$2+0}
        END{for (k in r) if (r[k]==m && id[k]==i && hs[k]==h) exit 0; exit 2}' "$f"
}

# cl_upstream_format_row <fmt> — "reviewed|roles|returns" from the core.md format table.
cl_upstream_format_row() {
    local line c
    local -a cells
    while IFS= read -r line; do
        line="${line%$'\r'}"
        case "$line" in "|"*) ;; *) continue ;; esac
        IFS='|' read -r -a cells <<< "$line"
        c="${cells[1]//[ \`]/}"
        [ "$c" = "$1" ] || continue
        printf '%s|%s|%s' "$(_cl_upstream_trim "${cells[2]}")" "$(_cl_upstream_trim "${cells[4]}")" "$(_cl_upstream_trim "${cells[5]}")"
        return 0
    done < "$CL_UPSTREAM_CORE_MD"
    return 1
}
_cl_upstream_trim() { local s="$1"; s="${s#"${s%%[![:space:]]*}"}"; printf '%s' "${s%"${s##*[![:space:]]}"}"; }

# cl_upstream_return_step <fmt> <source> — the B return step for a source, or nothing.
cl_upstream_return_step() {
    local row ret part
    row="$(cl_upstream_format_row "$1")" || return 1
    ret="${row##*|}"
    while [ -n "$ret" ]; do
        part="${ret%%" / "*}"
        [ "$(_cl_upstream_trim "${part%%→*}")" = "$2" ] && { _cl_upstream_trim "${part#*→}"; return 0; }
        [ "$part" = "$ret" ] && break
        ret="${ret#*" / "}"
    done
    return 1
}

# cl_upstream_guard_reject <ledger> <id> — 4 when the target concern carries the tag, else 0.
cl_upstream_guard_reject() {
    local row rest
    row="$(_cl_drift_row "$1" "$2")" || return 0
    IFS='|' read -r _ _ _ _ _ _ _ _ _ _ rest <<< "$row"
    cl_is_upstream_tagged "$rest" && return 4
    return 0
}

# cl_upstream_accept <ledger> <id> <reason> <sid> <fmt> — close a tagged concern when decisions.tsv
# beside the ledger holds a C or course-correction for (current cycle of sid/fmt, id, hash of the ledger
# body). Without sid or fmt the cycle cannot be derived: refused. 4 refused; 1 write failure.
cl_upstream_accept() {
    local ledger="$1" id="$2" reason="$3" sid="${4:-}" fmt="${5:-}" row sev rest ctl cyc h
    [ -n "$sid" ] && [ -n "$fmt" ] || return 4
    row="$(_cl_drift_row "$ledger" "$id")" || return 4
    IFS='|' read -r _ sev _ _ _ _ _ _ _ _ rest <<< "$row"
    ctl="$(dirname "$ledger")"
    cyc="$(cl_upstream_cycle "$sid" "$fmt")" || return 4
    h="$(cl_upstream_text_hash "[$sev] $rest")"
    cl_upstream_is_resolved_choice "$(cl_upstream_prior_choice "$ctl" "$fmt" "$cyc" "$id" "$h")" || return 4
    _cl_dismiss_write "$ledger" "$id" "$reason" "$CL_UPSTREAM_ACCEPT_LABEL" "$CL_UPSTREAM_ACCEPT_LABEL" || return 1
    return 0
}

:  # load-success rc for the entrypoint's source check
