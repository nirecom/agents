#!/usr/bin/env bash
# bin/lib/review-loop-upstream/list.sh — `review-loop-upstream list` (#2814, #3077). Sourced by
# bin/review-loop-upstream only, after bin/lib/concern-ledger.sh; reads the entrypoint's globals
# (SID, FMT, ROUND, REPORT, CTX, CTL) and helpers (need_fmt, resolve_ctl, ledger_of, die, put_decision).
# Each row: the 14 fixed columns (see the entrypoint's usage), then the class (`ask`: effective B / C
# and every planner objection; `auto-a`: effective A) and the dialog item `<kind>:<id>` (kind
# reviewer or planner-objection). An auto-a row is recorded once in decisions.tsv as choice=A with
# reason $CL_UPSTREAM_AUTO_REASON, never an approval. Procedure:
# skills/_shared/codex-review-loop/upstream-inconsistency-pause.md. No `set -e` (a sourced library).

# Planner objection line (skills/_shared/priority-hierarchy/tag.md "Upstream objections").
RLU_OBJ_RE='^O([0-9]+)\. source: ([a-z-]+) ; section: (.+) ; quote: «(.*)» ; defect: (.+) ; reason: (.+)$'

# ledger_rows <ledger> — "<id>\t<hash of [SEV] TEXT>\t<[SEV] TEXT>" per open/reopened row.
ledger_rows() {
    local line id sev st rest
    while IFS= read -r line || [ -n "$line" ]; do
        case "$line" in C[0-9]*"|"*) ;; *) continue ;; esac
        IFS='|' read -r id sev st _ _ _ _ _ _ _ rest <<< "$line"
        case "$st" in open|reopened) ;; *) continue ;; esac
        printf '%s\t%s\t%s\n' "$id" "$(cl_upstream_text_hash "[$sev] $rest")" "[$sev] $rest"
    done < "$1"
}

# put_seen <seen> <cycle> <round> <rows> — this list's rows replace every row of the cycle at this
# round or later, so the cycle's highest round holds only the latest list (what decide accepts).
put_seen() {
    local tmp="$1.tmp.$$"
    if [ -e "$1" ]; then
        { [ -f "$1" ] && [ -r "$1" ]; } || return 1
        awk -F'\t' -v c="$2" -v n="$3" '{r=$0; sub(/\r$/,"",r); split(r,f,"\t")} !(f[1]==c && f[2]+0>=n+0)' "$1" > "$tmp" || { rm -f -- "$tmp"; return 1; }
    else
        : > "$tmp" || return 1
    fi
    if printf '%s' "$4" >> "$tmp" && mv -f -- "$tmp" "$1"; then return 0; fi
    rm -f -- "$tmp"; return 1
}

# seen_prior <seen> <cycle> <hash> — rc 1 unless the hash was listed in an earlier round of the
# cycle; prints the resolved choice (C or course-correction) an id of the latest such round
# carries for that hash (ids renumber).
seen_prior() {
    local id r ch
    [ -f "$1" ] || return 1
    r="$(awk -F'\t' -v c="$2" -v h="$3" -v n="$ROUND" '{sub(/\r$/,"")} $1==c && $4==h && $3!="-" && $2+0<n+0 {if ($2+0>m) m=$2+0}
        END{if (m) print m}' "$1")"
    [ -n "$r" ] || return 1
    while IFS= read -r id; do
        ch="$(cl_upstream_prior_choice "$CTL" "$FMT" "$2" "$id" "$3")"
        if cl_upstream_is_resolved_choice "$ch"; then printf '%s' "$ch"; return 0; fi
    done < <(awk -F'\t' -v c="$2" -v h="$3" -v r="$r" '{sub(/\r$/,"")} $1==c && $2+0==r+0 && $4==h {print $3}' "$1")
    return 0
}

# _rlu_dec_has <cycle> <id> <hash> [<reason>] — rc 0 when decisions.tsv holds a row for the key
# (with exactly that reason when one is given).
_rlu_dec_has() {
    [ -f "$RLU_DEC" ] || return 1
    awk -F'\t' -v c="$1" -v i="$2" -v h="$3" -v r="${4:-}" '{sub(/\r$/,"")}
        $1==c && $2==i && $3==h && (r=="" || $5==r) {x=1} END{exit !x}' "$RLU_DEC"
}

# _rlu_emit <class> <kind> <cycle> <id> <hash> <columns 4-14…> — one output row and its
# upstream-seen row, appended to cmd_list's out / rows.
_rlu_emit() {
    local cls="$1" kind="$2" id="$4" v; shift 2
    out+="$(printf '%s\t%s\t%s' "$1" "$2" "$3")"
    rows+="$1"$'\t'"$ROUND"$'\t'"$2"$'\t'"$3"$'\n'
    shift 3
    for v in "$@"; do out+=$'\t'"$(cl_upstream_tsv_field "$v")"; done
    out+=$'\t'"$cls"$'\t'"$kind:$id"$'\n'
}

# _rlu_reviewer_row <cycle> <id> <hash> <text> <prior> <restated 0|1> — classify one tagged concern;
# an auto-a row with no resolved choice is recorded once per (cycle, id, hash).
_rlu_reviewer_row() {
    local cyc="$1" id="$2" h="$3" text="$4" prior="$5" restated="$6" ev eff ret why cls after=()
    if [ "$ROUND" -gt 1 ] || [ "$restated" = 1 ]; then
        if cl_upstream_had_a "$CTL" "$FMT" "$cyc" "$id" "$h" "$restated"; then after=(--after-a); fi
    fi
    ev="$(cl_upstream_effective_recommend "${after[@]}" "$FMT" "$text" "$SID" "${CTX[@]}")"
    # Split by hand: a tab is IFS whitespace, so `read` would merge an empty middle field.
    eff="${ev%%$'\t'*}"; ev="${ev#*$'\t'}"; ret="${ev%%$'\t'*}"; why="${ev#*$'\t'}"
    _cl_upstream_parse "$text" || true
    cl_upstream_header "$text" || true
    cls=ask
    if [ "$eff" = A ]; then
        cls=auto-a
        if [ -z "$prior" ] && ! _rlu_dec_has "$cyc" "$id" "$h" "$CL_UPSTREAM_AUTO_REASON"; then
            put_decision "$RLU_DEC" "$(printf '%s\t%s\t%s\tA\t%s\tledger=%s' "$cyc" "$id" "$h" "$CL_UPSTREAM_AUTO_REASON" "$RLU_PRESENCE")" \
                || die 1 "the automatic A of $id could not be written to decisions.tsv"
        fi
    fi
    _rlu_emit "$cls" reviewer "$cyc" "$id" "$h" "$CLU_CAUSE" "$CLU_REC" "$eff" "$ret" "$why" "$prior" \
        "$CLU_SECTION" "$CLU_QUOTE" "$CLU_DOWNSTREAM" "$CLU_DEFECT" "$CLU_REASON"
}

# _rlu_objections <cycle> — the planner objections of the draft (outline-plan / detail-plan only)
# that decisions.tsv holds no decision for; each is an ask row, recommend B checked like
# upstream-infeasible (a failed check shows A with the reason, still asked).
_rlu_objections() {
    local cyc="$1" stage draft line blk=0 id src sec q d r body h eff ret
    case "$FMT" in outline-plan) stage=outline ;; detail-plan) stage=detail ;; *) return 0 ;; esac
    draft="$(_cl_upstream_source_file "$stage" "$SID")" || return 0
    [ -f "$draft" ] || return 0
    while IFS= read -r line || [ -n "$line" ]; do
        line="${line%$'\r'}"
        case "$line" in "## Upstream objections") blk=1; continue ;; "#"*) blk=0; continue ;; esac
        [ "$blk" = 1 ] && [[ "$line" =~ $RLU_OBJ_RE ]] || continue
        id="O${BASH_REMATCH[1]}"; src="${BASH_REMATCH[2]}"; sec="${BASH_REMATCH[3]}"
        q="${BASH_REMATCH[4]}"; d="${BASH_REMATCH[5]}"; r="${BASH_REMATCH[6]}"
        body="${line#"$id". }"; body="${body%"${body##*[![:space:]]}"}"
        h="$(cl_sha256 "$body")"
        ! _rlu_dec_has "$cyc" "$id" "$h" || continue
        cl_upstream_b_check "$FMT" "$SID" "$src" upstream-infeasible "$q" "" "$d" "${CTX[@]}"
        eff=B; [ -z "$CLU_WHY" ] || eff=A
        ret="$(cl_upstream_return_step "$FMT" "$src" 2>/dev/null)"
        _rlu_emit ask planner-objection "$cyc" "$id" "$h" upstream-infeasible B "$eff" "$ret" "$CLU_WHY" "" \
            "$sec" "$q" "" "$d" "$r"
    done < "$draft"
}

# cmd_list — the tagged concerns of the report (numbered lines, and round 2+ `Cn: unresolved` lines
# of a ledger id rebuilt from the ledger row), then the draft's planner objections.
cmd_list() {
    need_fmt; resolve_ctl
    case "$ROUND" in ''|*[!0-9]*) die 2 "--round must be a positive integer" ;; esac
    [ -f "$REPORT" ] || die 2 "--from-report does not exist: $REPORT"
    local cyc ledger seen line n text id h out="" rows="" prior restated t
    local -A open_hash=() open_text=() listed=()
    cyc="$(cl_upstream_cycle "$CTL" "$FMT")" || die 1 "the review cycle could not be read"
    ledger="$(ledger_of "$FMT")" || die 2 "the ledger path could not be derived"
    seen="$CTL/$FMT-upstream-seen.tsv"
    RLU_DEC="$CTL/$FMT-upstream-decisions.tsv"; RLU_PRESENCE=absent
    if [ -e "$ledger" ]; then
        { [ -f "$ledger" ] && [ -r "$ledger" ]; } || die 1 "the concern ledger could not be read"
        RLU_PRESENCE=present
        while IFS=$'\t' read -r id h t; do open_hash[$id]="$h"; open_text[$id]="$t"; done < <(ledger_rows "$ledger")
    fi
    while IFS= read -r line || [ -n "$line" ]; do
        line="${line%$'\r'}"; restated=0
        if [[ "$line" =~ ^C([0-9]+):\ unresolved ]]; then
            id="C${BASH_REMATCH[1]}"
            [ -n "${open_text[$id]:-}" ] || continue
            line="$id. ${open_text[$id]}"; restated=1
        fi
        [[ "$line" =~ ^(C?)([0-9]+)\.\ \[([A-Z]+)\]\ (.*)$ ]] || continue
        n="${BASH_REMATCH[2]}"; text="${BASH_REMATCH[4]}"
        cl_is_upstream_tagged "$text" || continue
        id="C$n"; h="$(cl_upstream_text_hash "$line")"
        [ -z "${listed[$id]:-}" ] || continue
        if [ -e "$ledger" ]; then
            [ "${open_hash[$id]:-}" = "$h" ] || continue
            prior="$(cl_upstream_prior_choice "$CTL" "$FMT" "$cyc" "$id" "$h")"
        elif [ "$ROUND" -gt 1 ]; then
            prior="$(seen_prior "$seen" "$cyc" "$h")" || continue
        else
            prior="$(cl_upstream_prior_choice "$CTL" "$FMT" "$cyc" "$id" "$h")"
        fi
        listed[$id]=1
        _rlu_reviewer_row "$cyc" "$id" "$h" "$text" "$prior" "$restated"
    done < "$REPORT"
    _rlu_objections "$cyc"
    [ -n "$rows" ] || rows="$cyc"$'\t'"$ROUND"$'\t-\t-\n'
    put_seen "$seen" "$cyc" "$ROUND" "$rows" || die 1 "upstream-seen.tsv could not be written"
    printf '%s' "$out"
    ds_emit "$out" # lib/review-loop-upstream/dialog-source.sh: the DIALOG_SOURCE lines after the rows
}

:  # load-success rc for the entrypoint's source check
