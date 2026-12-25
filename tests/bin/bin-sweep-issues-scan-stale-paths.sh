#!/bin/bash
# tests/bin/bin-sweep-issues-scan-stale-paths.sh
# Tests: bin/sweep-issues/scan-stale-paths.js
# Tags: sweep, issues, detector, stale-paths, scope:common, TL1, semantic-sweep
# Pins the CLI of the SI-2 path-token detector: issue JSON on stdin + the moved-paths TSV given
# by --moves -> 5-column TSV. The exported functions: tests/bin/feature-2708-scan-stale-paths.js.
# No network, no gh; path states come from the TSV only, never from the disk.
# Table-driven per skills/_shared/test-design/parser-regex-tests.md (bin/check-table-driven.sh
# PARSER_TARGETS). tokens_csv is a TSV column of its own, so it must never contain a tab.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPDIR_BASE="$(make_tmp)"; readonly TMPDIR_BASE
trap 'rm -rf "$TMPDIR_BASE"' EXIT
harness_isolate "$TMPDIR_BASE/isolation"

SCANNER="$SCRIPT_CHECKOUT_ROOT/bin/sweep-issues/scan-stale-paths.js"

# On disk: only bin/existing.sh and bin/on-disk.sh. The TSV calls bin/on-disk.sh gone and
# bin/existing.sh exists; it does not list bin/unlisted.sh.
REPO_ROOT="$TMPDIR_BASE/repo"
mkdir -p "$REPO_ROOT/bin"
printf '#!/bin/bash\n' > "$REPO_ROOT/bin/existing.sh"
printf '#!/bin/bash\n' > "$REPO_ROOT/bin/on-disk.sh"

{
    printf '# moved-paths/1 head=0000000 history=incomplete reason=shallow\n'
    printf '%s\tgone\t-\t-\n' bin/gone.sh bin/gone.js bin/on-disk.sh bin/nonexistent.sh bin/from-title.sh \
        bin/foo.sh bin/bar.sh bin/dup.sh bin/a.sh hooks/b.js skills/c.md
    printf '%s\t%s\t%s\t%s\n' bin/existing.sh exists - - bin/not-on-disk.sh exists - - \
        bin/old.sh moved bin/existing.sh - bin/two.sh ambiguous - multiple-targets \
        bin/typo.sh never-existed - - bin/dim.sh unknown - shallow
} > "$TMPDIR_BASE/states"
printf '# moved-paths/1 head=0000000 history=complete reason=-\nbin/gone.sh gone\n' > "$TMPDIR_BASE/bad-columns"

# Normalize captured stdout for comparison: TAB → '>', NL → ';', empty → <empty>.
normalize() {
    if [ -z "$1" ]; then printf '<empty>'; else printf '%s' "$1" | tr '\t\n' '>;'; fi
}

# trim <var> — strips the padding of a table cell in place.
trim() {
    local s="${!1}"
    s="${s#"${s%%[![:space:]]*}"}"
    printf -v "$1" '%s' "${s%"${s##*[![:space:]]}"}"
}

# ─── CLI. Columns: name | moves (file in TMPDIR_BASE, '-' = no --moves) | flags ('-' = none) |
#     stdin | want_rc | want_out (normalized) | want_err ('nonempty' or '-')
while IFS='|' read -r name moves flags json want_rc want_out want_err; do
    [[ -z "${name// /}" || "$name" =~ ^[[:space:]]*# ]] && continue
    for cell in name moves flags json want_rc want_out want_err; do trim "$cell"; done

    argv=(--repo-root "$REPO_ROOT")
    [ "$moves" != "-" ] && argv+=(--moves "$TMPDIR_BASE/$moves")
    if [ "$flags" != "-" ]; then read -ra extra <<<"$flags"; argv+=("${extra[@]}"); fi

    got_out="$(printf '%s' "$json" | run_with_timeout 60 node "$SCANNER" "${argv[@]}" 2>"$TMPDIR_BASE/stderr")"
    got_rc=$?
    got_norm="$(normalize "$got_out")"

    problems=""
    [ "$got_rc" != "$want_rc" ] && problems="$problems [rc=$got_rc want=$want_rc]"
    [ "$got_norm" != "$want_out" ] && problems="$problems [out=$got_norm want=$want_out]"
    if [ "$want_err" = "nonempty" ] && ! grep -q '[^[:space:]]' "$TMPDIR_BASE/stderr"; then
        problems="$problems [stderr empty, expected a diagnostic]"
    fi
    if [ -z "$problems" ]; then pass "$name"; else fail "$name" "$problems"; fi
done <<'TABLE'
# one missing token; an existing token is hidden unless --all; one existing among missing is live
missing-token-only    | states | -     | [{"number":1,"title":"t","body":"broken bin/nonexistent.sh here"}]        | 0 | 1>stale>1>1>bin/nonexistent.sh | -
existing-token-hidden | states | -     | [{"number":2,"title":"t","body":"see bin/existing.sh"}]                   | 0 | <empty> | -
existing-token-all    | states | --all | [{"number":2,"title":"t","body":"see bin/existing.sh"}]                   | 0 | 2>live>0>1>bin/existing.sh | -
mixed-is-live         | states | --all | [{"number":3,"title":"t","body":"bin/existing.sh and bin/gone.sh"}]       | 0 | 3>live>1>2>bin/existing.sh,bin/gone.sh | -
no-tokens-hidden      | states | -     | [{"number":4,"title":"plain","body":"nothing path-like here"}]            | 0 | <empty> | -
no-tokens-all         | states | --all | [{"number":4,"title":"plain","body":"nothing path-like here"}]            | 0 | 4>no-tokens>0>0> | -
title-token-scanned   | states | -     | [{"number":5,"title":"fix bin/from-title.sh","body":"no path here"}]      | 0 | 5>stale>1>1>bin/from-title.sh | -
null-body             | states | --all | [{"number":6,"title":"plain","body":null}]                                | 0 | 6>no-tokens>0>0> | -
empty-array           | states | -     | []                                                                        | 0 | <empty> | -
trailing-punctuation  | states | -     | [{"number":8,"title":"t","body":"see `bin/foo.sh`, and (bin/bar.sh)."}]   | 0 | 8>stale>2>2>bin/foo.sh,bin/bar.sh | -
dotdot-discarded      | states | --all | [{"number":9,"title":"t","body":"bin/../../etc/passwd.sh"}]               | 0 | 9>no-tokens>0>0> | -
out-of-scope-token    | states | --all | [{"number":10,"title":"t","body":"bin/foo.txt and src/foo.js"}]           | 0 | 10>no-tokens>0>0> | -
duplicate-token-once  | states | -     | [{"number":11,"title":"bin/dup.sh","body":"bin/dup.sh again bin/dup.sh"}] | 0 | 11>stale>1>1>bin/dup.sh | -
tokens-csv-tab-free   | states | -     | [{"number":12,"title":"t","body":"bin/a.sh hooks/b.js skills/c.md"}]      | 0 | 12>stale>3>3>bin/a.sh,hooks/b.js,skills/c.md | -
# states: any token the history accounts for keeps the issue live; only gone counts as missing
moved-is-live         | states | --all | [{"number":20,"title":"t","body":"bin/old.sh bin/gone.sh"}]               | 0 | 20>live>1>2>bin/old.sh,bin/gone.sh | -
ambiguous-is-live     | states | --all | [{"number":21,"title":"t","body":"bin/two.sh bin/gone.sh"}]               | 0 | 21>live>1>2>bin/two.sh,bin/gone.sh | -
never-existed-is-live | states | --all | [{"number":22,"title":"t","body":"bin/typo.sh bin/gone.sh"}]              | 0 | 22>live>1>2>bin/typo.sh,bin/gone.sh | -
moved-only-hidden     | states | -     | [{"number":23,"title":"t","body":"bin/old.sh"}]                           | 0 | <empty> | -
unknown-only          | states | -     | [{"number":24,"title":"t","body":"bin/dim.sh"}]                           | 0 | 24>undetermined>0>1>bin/dim.sh | -
unknown-and-gone      | states | -     | [{"number":25,"title":"t","body":"bin/dim.sh bin/gone.sh"}]               | 0 | 25>undetermined>1>2>bin/dim.sh,bin/gone.sh | -
unknown-and-exists    | states | --all | [{"number":26,"title":"t","body":"bin/dim.sh bin/existing.sh"}]           | 0 | 26>live>0>2>bin/dim.sh,bin/existing.sh | -
unlisted-is-unknown   | states | -     | [{"number":27,"title":"t","body":"bin/unlisted.sh"}]                      | 0 | 27>undetermined>0>1>bin/unlisted.sh | -
disk-not-probed-gone  | states | -     | [{"number":28,"title":"t","body":"bin/on-disk.sh"}]                       | 0 | 28>stale>1>1>bin/on-disk.sh | -
disk-not-probed-live  | states | --all | [{"number":29,"title":"t","body":"bin/not-on-disk.sh"}]                   | 0 | 29>live>0>1>bin/not-on-disk.sh | -
# a path that is not independent still counts for tier 2
url-path-counts       | states | -     | [{"number":30,"title":"t","body":"https://example.com/bin/gone.sh"}]      | 0 | 30>stale>1>1>bin/gone.sh | -
inner-path-counts     | states | -     | [{"number":31,"title":"t","body":"lib/src/bin/gone.sh"}]                  | 0 | 31>stale>1>1>bin/gone.sh | -
variable-path-counts  | states | -     | [{"number":32,"title":"t","body":"run $ROOT/bin/gone.sh"}]                | 0 | 32>stale>1>1>bin/gone.sh | -
backup-path-counts    | states | -     | [{"number":33,"title":"t","body":"bin/gone.js.bak"}]                      | 0 | 33>stale>1>1>bin/gone.js | -
# input errors
malformed-json        | states | -     | {not json                                                                 | 2 | <empty> | nonempty
stdin-not-an-array    | states | -     | {"number":1}                                                              | 2 | <empty> | nonempty
no-moves-option       | -      | -     | []                                                                        | 2 | <empty> | nonempty
moves-file-missing    | absent | -     | []                                                                        | 2 | <empty> | nonempty
moves-row-malformed   | bad-columns | - | []                                                                       | 2 | <empty> | nonempty
check-tokens-no-moves | -      | --check-tokens bin/a.sh,bin/../x.sh,src/x.js | -                                  | 0 | accept>bin/a.sh;reject>bin/../x.sh>path-traversal;reject>src/x.js>not-a-repository-path-token | -
TABLE

echo ""
echo "─────────────────────────────────────────"
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
