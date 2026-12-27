# tests/bin/review-groups-run/_lib.sh — repos and readers of tests/bin/review-groups-run*.sh.
# Tests: bin/lib/review-groups/run.sh
# Tags: TL2, scope:common, review-groups, codex-reviewer, test-infrastructure, pwsh-not-required
# Sourced after tests/lib/codex-reviewer-fixture/callers.sh.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "review-groups-run/_lib.sh: source only" >&2; exit 1; fi

# rgt_file <file> <lines> — line <n> of <file> reads "<file name> line <n>", so a body is traced to its file.
rgt_file() { local n; for ((n = 1; n <= $2; n++)); do printf '%s line %s\n' "${1##*/}" "$n"; done > "$1"; }

# rgt_repo <name> [<file>:<lines>...] — a new CXF_REPO whose feature branch commits the files.
rgt_repo() {
    local spec
    CXF_REPO="$CXF_TMP/$1"
    shift
    cxf_init_repo "${CXF_REPO:?}"
    git -C "${CXF_REPO:?}" branch -M main
    git -C "${CXF_REPO:?}" checkout -q -b feature-x
    [ "$#" -gt 0 ] || return 0
    for spec in "$@"; do rgt_file "$CXF_REPO/${spec%:*}" "${spec##*:}"; done
    git -C "${CXF_REPO:?}" add -A
    git -C "${CXF_REPO:?}" commit -q -m change
}

# rgt_code [args] — one real review-code-codex over CXF_REPO; a new fake-codex record per run.
rgt_code() { cxf_run code "$CXF_REPO" "$@"; }

# rgt_mine <group> — the paths the manifest gave to a group, space-separated in path order.
rgt_mine() {
    node -e 'const [f, g] = process.argv.slice(1);
let m = { files: [] };
try { m = JSON.parse(require("fs").readFileSync(f, "utf8")); } catch (e) { /* no manifest: no path */ }
console.log(m.files.filter((x) => x.group === Number(g)).map((x) => x.path).sort().join(" "));' "$CXF_LOG_DIR/seen.manifest" "$1"
}
# rgt_seen — every diff byte the reviewer was given in the last run, over all groups.
rgt_seen() { cat "$CXF_LOG_DIR/seen.diff" 2>/dev/null; }
rgt_prompt() { cat "$CXF_LOG_DIR/prompt.$1" 2>/dev/null; }
rgt_manifest_path() { cxf_argv "$CXF_LOG_DIR/argv.${1:-1}" config mcp_servers.fs.env.MCP_FS_REVIEW_MANIFEST 2>/dev/null; }
# rgt_scope <file> <kind> — the paths a scope-out lists under <kind>.
rgt_scope() { awk -F'\t' -v k="$2" '$1 == k { print $2 }' "$1" 2>/dev/null | paste -sd' ' -; }
rgt_headings() { printf '%s\n' "$1" | grep -c '^## Codex Review: '; }
# rgt_dropped <output> — the lines from the Dropped line to the end of its reasons.
rgt_dropped() { printf '%s\n' "$1" | grep -A 3 '^Dropped ('; }
# rgt_break_plan / rgt_mend_plan — a `node` in front of the real one that lists the first file twice in the chunks
# plan.js reads, so the real plan.js has a plan to refuse.
rgt_break_plan() {
    cat > "$CXF_TMP/twice.js" <<'JS'
const fs = require("node:fs");
const file = process.argv[process.argv.indexOf("--chunks") + 1];
const chunks = JSON.parse(fs.readFileSync(file, "utf8"));
chunks.files.push(chunks.files[0]);
fs.writeFileSync(file, JSON.stringify(chunks));
JS
    { printf '#!/usr/bin/env bash\nREAL=%q\nTWICE=%q\n' "$(command -v node)" "$CXF_TMP/twice.js"
      # shellcheck disable=SC2016
      printf '%s\n' 'case "$*" in *review-groups/plan.js*) "$REAL" "$TWICE" "$@" || exit 9 ;; esac' 'exec "$REAL" "$@"'
    } > "$CXF_BIN/node"
    chmod +x "$CXF_BIN/node"
}
rgt_mend_plan() { rm -f "$CXF_BIN/node"; }
# rgt_stop_code <signal> — signals a running review once codex has its diffs; its output goes to sig.out.
rgt_stop_code() {
    local pid n
    # A command a script starts in the background ignores INT, and no trap can undo that; `set -m` prevents it.
    set -m
    ( cd "$CXF_REPO" && export PATH="$CXF_BIN:$PATH" HOME="$CXF_TMP/home" &&
      exec bash "$AGENTS_ROOT/bin/review-code-codex" --base main --base-state RECORDED --no-log ) > "$CXF_TMP/sig.out" 2>&1 &
    pid=$!
    set +m
    for ((n = 0; n < 40; n++)); do
        [ ! -f "$CXF_LOG_DIR/argv.1" ] || break
        kill -0 "$pid" 2>/dev/null || break
        sleep 0.5
    done
    sleep 1
    kill -s "$1" "$pid" 2>/dev/null
    wait "$pid" 2>/dev/null
}
# rgt_gone <label> — nothing of the last run's manifest directory is left. The path comes from codex's command line.
rgt_gone() {
    local dir
    dir="$(rgt_manifest_path 1)"
    case "$dir" in ''|'(absent)') fail "$1" "no manifest was handed to the reviewer"; return ;; esac
    if [ -e "${dir%/*}" ]; then fail "$1" "still there: ${dir%/*}"; else pass "$1"; fi
}
