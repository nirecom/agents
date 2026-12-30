#!/usr/bin/env bash
# Tests: bin/lib/codex-reviewer.sh
# Tags: TL2, scope:common, codex-reviewer, codex, mcp-fs, codegraph, launch-arguments, security, issue-2929, pwsh-not-required
#
# The command line every codex reviewer is started with: what the reviewer can read, on which root,
# with which model, and that nothing under CODEX_HOME is written.
# lang-check: ignore -- the non-ASCII directory name is the fixture under test.
# TL3 gap (what this test does NOT catch):
# - a real codex rejecting one of the --disable names or -c keys (it then exits 1 before it starts)
# - codex passing mcp_servers.fs.env on to the server; serve.js applies the recorded values instead
# Closest-to-action mitigation: none — no bin/check-verification-gate.sh category covers codex; TL3-codex-reviewer-mcp-fs.sh runs a real one.
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh"
CXF_TMP="$(make_tmp)"
readonly CXF_TMP
trap 'cd / 2>/dev/null; rm -rf "$CXF_TMP"' EXIT
harness_isolate "$CXF_TMP/iso"
# shellcheck source=tests/lib/codex-reviewer-fixture.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture.sh"
cxf_isolate
# shellcheck source=tests/lib/codex-reviewer-fixture/callers.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture/callers.sh"
cd "$CXF_TMP/no-git" || exit 1

export CODEX_HOME="$CXF_TMP/codex-home"
mkdir -p "$CODEX_HOME"
printf 'model = "stub-model"\nmodel_reasoning_effort = "low"\n\n[profiles.x]\nmodel = "other"\n' > "$CODEX_HOME/config.toml"
printf 'user instructions\n' > "$CODEX_HOME/AGENTS.md"

# The command line the queries below read; the caller loop repoints it at a saved one.
ARGV="$CXF_LOG_DIR/argv.1"
conf() { cxf_argv "$ARGV" config "$1" 2>/dev/null; }
disabled() { cxf_argv "$ARGV" disabled 2>/dev/null | paste -sd, -; }
# start <caller> <cwd> [args] — a fresh run; for confirm the answer closes C1.
start() { cxf_reset "$CXF_LOG_DIR"; if [ "$1" = confirm ]; then export CXF_REPLY='C1: RESOLVED guard added'; fi; cxf_run "$@"; }
stamp() { cksum < "$1"; node -e 'console.log(require("fs").statSync(process.argv[1]).mtimeMs)' "$1"; }
WAYS_TO_READ=apps,browser_use,computer_use,goals,hooks,image_generation,multi_agent,plugins,remote_plugin,shell_tool,skill_mcp_dependency_install,sleep_tool,tool_suggest,unified_exec,view_image,workspace_dependencies

# Tool names only, never the wording of the note that carries them.
tools_named() {
    local t named=""
    if [ ! -f "$1" ]; then printf '(no prompt)'; return; fi
    for t in read_file search_text codegraph_explore; do
        if grep -qw "$t" "$1"; then named="$named${named:+,}$t"; fi
    done
    printf '%s' "${named:-none}"
}

# The two tools of a review whose diff is not in the prompt; only the grouped code review is given them here.
REVIEW_TOOLS='mcp_servers.fs.tools.read_plan_file.approval_mode=approve mcp_servers.fs.tools.read_review_diff.approval_mode=approve'
# review_tools <reading line> / other_reading <reading line> — the arguments that name one of the two, and all others.
review_tools() { printf '%s\n' "$1" | tr ' ' '\n' | grep -E 'read_(review_diff|plan_file)' | paste -sd' ' -; }
other_reading() { printf '%s\n' "$1" | tr ' ' '\n' | grep -vE 'read_(review_diff|plan_file)' | paste -sd' ' -; }

# The first runs go through a recording timeout, with a value no default carries.
# It logs "<duration> <what it bounds>": the options before the duration carry numbers of their own.
TMO_LOG="$CXF_TMP/timeout-durations"
TMO_REAL="$(command -v timeout || true)"
{ printf '#!/usr/bin/env bash\nTMO_LOG=%q\nTMO_REAL=%q\n' "$TMO_LOG" "$TMO_REAL"
  cat <<'SHIM'
printf '%s\n' "$*" >> "$TMO_LOG.lines"
all=("$@")
while :; do
    case "${1:-}" in
        -k|-s|--kill-after|--signal) shift 2 ;;
        -*) shift ;;
        *) break ;;
    esac
done
secs="$1"
shift
case " $* " in
    *" codex exec "*) what="codex exec" ;;
    *" codex debug models "*) what="codex debug models" ;;
    *) what=other ;;
esac
printf '%s %s\n' "$secs" "$what" >> "$TMO_LOG"
if [ -n "$TMO_REAL" ]; then exec "$TMO_REAL" "${all[@]}"; fi
exec "$@"
SHIM
} > "$CXF_BIN/timeout"
chmod +x "$CXF_BIN/timeout"
export CODEX_TIMEOUT_SECS=47

BEFORE_CONFIG="$(stamp "$CODEX_HOME/config.toml")"
BEFORE_AGENTS="$(stamp "$CODEX_HOME/AGENTS.md")"
for who in plan code confirm; do
    : > "$TMO_LOG"
    : > "$TMO_LOG.lines"
    start "$who" "$CXF_REPO"
    cp "$TMO_LOG" "$CXF_TMP/timeout.$who"
    cp "$TMO_LOG.lines" "$CXF_TMP/timeout-lines.$who"
    cp "$CXF_LOG_DIR/prompt.1" "$CXF_TMP/prompt.$who" 2>/dev/null
    cxf_calls "$CXF_LOG_DIR" > "$CXF_TMP/calls.$who"
    cxf_model_calls "$CXF_LOG_DIR" > "$CXF_TMP/model-calls.$who"
    cp "$CXF_LOG_DIR/argv.1" "$CXF_TMP/argv.$who"
    cxf_argv "$CXF_TMP/argv.$who" reading 2>&1 | paste -sd' ' - > "$CXF_TMP/reading.$who"
done
rm -f "$CXF_BIN/timeout"
export CODEX_TIMEOUT_SECS=30

case_begin "only-the-code-review-gets-more-reading-arguments" "bin/lib/codex-reviewer.sh"
for who in plan code confirm; do
    ck "$who starts codex once" 1 "$(cat "$CXF_TMP/calls.$who")"
    ck_has "$who opens the fs server" "mcp_servers.fs.command=" "$(cat "$CXF_TMP/reading.$who")"
done
ck "code review is given the two review tools" "$REVIEW_TOOLS" "$(review_tools "$(cat "$CXF_TMP/reading.code")")"
ck "plan review is given neither" "" "$(review_tools "$(cat "$CXF_TMP/reading.plan")")"
ck "code review otherwise reads like plan review" "$(cat "$CXF_TMP/reading.plan")" "$(other_reading "$(cat "$CXF_TMP/reading.code")")"
ck "confirm-fixed reads like plan review" "$(cat "$CXF_TMP/reading.plan")" "$(cat "$CXF_TMP/reading.confirm")"
case_end

case_begin "only-the-fs-server-can-read" "bin/lib/codex-reviewer.sh"
ARGV="$CXF_TMP/argv.plan"
for flag in --skip-git-repo-check --strict-config --ephemeral --ignore-user-config --ignore-rules --no-subagents; do
    ck "$flag is passed" yes "$(cxf_argv "$ARGV" has "$flag" 2>&1)"
done
ck_has "the sandbox is read-only" "sandbox=read-only" "$(cat "$CXF_TMP/reading.plan")"
ck "every other way to read is disabled, code_mode_host is not" "$WAYS_TO_READ" "$(disabled)"
ck "no approval can be asked for" never "$(conf approval_policy)"
ck "web search is off" disabled "$(conf web_search)"
ck "a server that cannot start stops codex" true "$(conf mcp_servers.fs.required)"
ck "read_file is approved" approve "$(conf mcp_servers.fs.tools.read_file.approval_mode)"
ck "search_text is approved" approve "$(conf mcp_servers.fs.tools.search_text.approval_mode)"
ck "MCP_FS_DEBUG is not invented" "(absent)" "$(conf mcp_servers.fs.env.MCP_FS_DEBUG)"
ck "one tool result may hold 100000 tokens" 100000 "$(conf tool_output_token_limit)"
for who in plan code confirm; do
    ARGV="$CXF_TMP/argv.$who"
    RECORD="$(conf mcp_servers.fs.env.MCP_FS_READ_LOG)"
    case "$RECORD" in ""|"(absent)") fail "$who keeps a read record" "no MCP_FS_READ_LOG" ;; *) pass "$who keeps a read record" ;; esac
    ck "$who leaves no read record behind" gone "$([ -n "$RECORD" ] && [ "$RECORD" != "(absent)" ] && [ ! -e "$RECORD" ] && echo gone)"
done
case_end

case_begin "codex-home-is-neither-read-nor-written" "bin/lib/codex-reviewer.sh"
for who in plan code confirm; do
    ARGV="$CXF_TMP/argv.$who"
    ck "$who passes the largest listed model" gpt-6.2-sol "$(conf model)"
    ck "$who passes effort high" high "$(conf model_reasoning_effort)"
    ck "$who lists the models once" 1 "$(cat "$CXF_TMP/model-calls.$who")"
done
ck "config.toml is untouched" "$BEFORE_CONFIG" "$(stamp "$CODEX_HOME/config.toml")"
ck "AGENTS.md is untouched" "$BEFORE_AGENTS" "$(stamp "$CODEX_HOME/AGENTS.md")"
ck "nothing was added to CODEX_HOME" "AGENTS.md config.toml" "$(cd "$CODEX_HOME" && printf '%s ' * | sed 's/ $//')"
case_end
ARGV="$CXF_LOG_DIR/argv.1"

case_begin "repo-root-is-the-linked-worktree" "bin/lib/codex-reviewer.sh"
WT_DIR="$CXF_TMP/linked"
git -C "${CXF_REPO:?}" worktree add -q "$WT_DIR" -b linked-x feature-x
printf 'three\n' >> "$WT_DIR/a.txt"
mkdir -p "$WT_DIR/sub"
WT_REAL="$(cxf_real "$WT_DIR")"
ck "the main checkout and the worktree differ" yes "$([ "$WT_REAL" != "$(cxf_real "$CXF_REPO")" ] && echo yes)"
for who in plan code confirm; do
    start "$who" "$WT_DIR/sub"
    ck "$who confines reads to the worktree it runs in" "$WT_REAL" "$(cxf_real "$(conf mcp_servers.fs.env.REPO_ROOT)")"
done
start plan "$CXF_REPO" --repo-root "$WT_DIR"
ck "an explicit root wins over the directory it runs in" "$WT_REAL" "$(cxf_real "$(conf mcp_servers.fs.env.REPO_ROOT)")"
case_end

case_begin "codegraph-needs-an-explicit-on" "bin/lib/codex-reviewer.sh"
export MCP_FS_DEBUG=1
while IFS='|' read -r value want_env want_tools; do
    if [ "$value" = unset ]; then unset CODEGRAPH; else export CODEGRAPH="$value"; fi
    start confirm "$CXF_REPO"
    unset CODEGRAPH
    KEYS="$(cxf_argv "$ARGV" config-keys 2>/dev/null)"
    ck "CODEGRAPH=$value tells the server $want_env" "$want_env" "$(conf mcp_servers.fs.env.CODEGRAPH)"
    ck "CODEGRAPH=$value approves $want_tools" "$want_tools" "$(printf '%s\n' "$KEYS" | sed -n 's/^mcp_servers\.fs\.tools\.\(.*\)\.approval_mode$/\1/p' | paste -sd, -)"
    ck "CODEGRAPH=$value leaves no other codegraph key" "$([ "$want_env" = on ] && echo 2 || echo 1)" "$(printf '%s\n' "$KEYS" | grep -ci codegraph)"
done <<'TABLE'
on|on|codegraph_explore,read_file,search_text
off|off|read_file,search_text
unset|off|read_file,search_text
perhaps|off|read_file,search_text
TABLE
ck "MCP_FS_DEBUG reaches the server when set" 1 "$(conf mcp_servers.fs.env.MCP_FS_DEBUG)"
unset MCP_FS_DEBUG
case_end

case_begin "odd-paths-survive-toml-quoting" "bin/lib/codex-reviewer.sh"
ODD="$CXF_TMP/空白 と 日本語"
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) ;; *) ODD="$ODD"'\back"quote' ;; esac
mkdir -p "$ODD/checkout"
cxf_make_repo "$ODD/repo"
cp -R "$AGENTS_ROOT/bin" "$AGENTS_ROOT/hooks" "$AGENTS_ROOT/install" "$AGENTS_ROOT/rules" "$AGENTS_ROOT/skills" "$AGENTS_ROOT/docs" "$ODD/checkout/"
ODD_ARG="$ODD/repo"
if command -v cygpath >/dev/null 2>&1; then ODD_ARG="$(cygpath -w "$ODD/repo")"; fi
SAVED_ROOT="$AGENTS_ROOT"
AGENTS_ROOT="$ODD/checkout"
start plan "$CXF_TMP/no-git" --repo-root "$ODD_ARG"
AGENTS_ROOT="$SAVED_ROOT"
ck "the root arrives unchanged" "$(cxf_real "$ODD/repo")" "$(cxf_real "$(conf mcp_servers.fs.env.REPO_ROOT)")"
ck "the recorded server starts and reads that root" "sentinel-readme-body" "$(cxf_argv "$ARGV" server 2>/dev/null | node "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture/serve.js" README.md 2>/dev/null | tr -d '\r')"
case_end

case_begin "an-unprepared-caller-keeps-its-arguments" "bin/lib/codex-reviewer.sh"
cxf_reset "$CXF_LOG_DIR"
printf '{"type":"user","message":{"role":"user","content":"hello"}}\n' > "$CXF_TMP/transcript.jsonl"
( export PATH="$CXF_BIN:$PATH" HOME="$CXF_TMP/home"; run_with_timeout 60 bash "$AGENTS_ROOT/bin/supervisor-findings-codex" --mode alert --sid cxfsup --transcript "$(np "$CXF_TMP/transcript.jsonl")" ) > "$CXF_TMP/sup.txt" 2>&1
ck "the supervisor starts codex once" 1 "$(cxf_calls "$CXF_LOG_DIR")"
ck "with the arguments it always had" "exec --sandbox read-only --skip-git-repo-check -" "$(paste -sd' ' "$ARGV" 2>/dev/null)"
case_end

case_begin "without-a-root-codex-is-not-started" "bin/lib/codex-reviewer.sh"
start plan "$CXF_TMP/no-git"
ck "plan review does not start codex outside git" 0 "$(cxf_calls "$CXF_LOG_DIR")"
ck_has "and is FAILED" "## Codex Review: FAILED" "$CXF_OUT"
start plan "$CXF_REPO" --repo-root "$CXF_TMP/absent-dir"
ck "nor on a root that is not a directory" 0 "$(cxf_calls "$CXF_LOG_DIR")"
ck_has "which is FAILED too" "## Codex Review: FAILED" "$CXF_OUT"
start confirm "$CXF_TMP/no-git"
ck "confirm-fixed does not start codex outside git" 0 "$(cxf_calls "$CXF_LOG_DIR")"
ck "and exits 3" 3 "$CXF_STATUS"
ck_has "leaving the concern open" "C1|HIGH|open|" "$(cat "$CXF_LEDGER")"
case_end

case_begin "a-leftover-codex-mcp-fs-off-is-ignored" "bin/lib/codex-reviewer.sh"
export CODEX_MCP_FS=off
for who in plan code confirm; do
    start "$who" "$CXF_REPO"
    ck "$who still gets the same reading arguments" "$(cat "$CXF_TMP/reading.$who")" "$(cxf_argv "$ARGV" reading 2>&1 | paste -sd' ' -)"
done
start plan "$CXF_TMP/no-git"
ck "and a root is still needed" 0 "$(cxf_calls "$CXF_LOG_DIR")"
unset CODEX_MCP_FS
case_end

case_begin "the-resolved-timeout-reaches-codex" "bin/lib/codex-reviewer.sh"
for who in plan code confirm; do
    ck "$who hands timeout the resolved 47 seconds" "47 codex exec" "$(grep ' codex exec$' "$CXF_TMP/timeout.$who")"
    # Options of timeout may stand before the duration.
    ck "$who gives the model list 30 seconds" 1 "$(grep -cE '^(.* )?30s? codex debug models$' "$CXF_TMP/timeout-lines.$who")"
done
case_end

case_begin "the-prompt-names-the-tools-the-reviewer-has" "bin/lib/codex-reviewer.sh"
# The first runs above had CODEGRAPH unset, which is off.
for who in plan code confirm; do
    ck "$who without codegraph: the prompt names the two file tools" "read_file,search_text" "$(tools_named "$CXF_TMP/prompt.$who")"
done
for who in plan code confirm; do
    export CODEGRAPH=on
    start "$who" "$CXF_REPO"
    unset CODEGRAPH
    ck "$who with codegraph: the prompt names all three" "read_file,search_text,codegraph_explore" "$(tools_named "$CXF_LOG_DIR/prompt.1")"
done
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
