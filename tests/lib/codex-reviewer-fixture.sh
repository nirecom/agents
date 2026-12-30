# tests/lib/codex-reviewer-fixture.sh — the shared codex boundary of the three codex reviewer callers.
# Tests: tests/lib/codex-reviewer-fixture.sh
# Tags: test-infrastructure, codex-reviewer, shared-lib, scope:common
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "codex-reviewer-fixture.sh: source only" >&2; exit 1; fi

_CXF_LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# cxf_isolate — CODEX_HOME names a directory nobody creates, so no test reads or writes ~/.codex, and no
# reviewer setting of the calling shell leaks in. It also ends cxf_own_codex, for the shared fake codex.
cxf_isolate() {
    export CODEX_HOME="${TMPDIR:-/tmp}/cxf-absent-codex-home-$$"
    unset CODEGRAPH MCP_FS_DEBUG BASH_ENV 2>/dev/null || true
}

# cxf_own_codex — for a test that writes its own fake codex (a bash script): from here on every such fake
# also answers `codex debug models` and prints the measured stderr before its own body runs.
cxf_own_codex() { cxf_isolate; export BASH_ENV="$_CXF_LIB_DIR/codex-reviewer-fixture/own-codex-prelude.sh"; }

# cxf_write_codex <bin-dir> <log-dir> — a fake codex whose stderr has the shape measured on codex-cli
# 0.179.0: header, the prompt echoed back, one block per MCP call, then the answer. It records argv.<n>
# (one argument per line), prompt.<n>, one line per review in `calls`, one per model list in `model-calls`.
#   CXF_REPLY       the final answer (default: an approval in the form of the review); CXF_REPLY_FILE wins
#   CXF_STDERR      measured (default) | empty | no-header
#   CXF_RC          exit status (default 0)
#   CXF_MODELS      the JSON file `debug models` prints (default models.json) | fail | hang
#   CXF_MCP         the MCP calls, space-separated: the EVENTS of codex-reviewer-fixture/mcp-events.js
#   CXF_READ_LOG    what is left of the read record: kept (default) | removed | directory
# The knobs of one review out of several, CXF_ERROR, CXF_SLEEP and CXF_SEEN are in codex-reviewer-fixture/codex-body.sh.
cxf_write_codex() {
    local bin="${1:?}" log="${2:?}" shared="$_CXF_LIB_DIR/codex-reviewer-fixture"
    mkdir -p "$bin" "$log"
    { printf '#!/usr/bin/env bash\nCXF_LOG=%q\nCXF_SHARED=%q\n' "$log" "$shared"; cat "$shared/codex-body.sh"; } > "$bin/codex"
    chmod +x "$bin/codex"
}

# cxf_short_model_timeout <bin-dir> — a `timeout` that turns the 30 seconds of the model list into 1.
cxf_short_model_timeout() {
    local real
    real="$(command -v timeout)" || return 1
    { printf '#!/usr/bin/env bash\nREAL=%q\n' "$real"
      # shellcheck disable=SC2016
      printf '%s\n' 'args=("$@")' 'case " $* " in *" debug models "*) for n in "${!args[@]}"; do case "${args[n]}" in 30|30s) args[n]=1 ;; esac; done ;; esac' 'exec "$REAL" "${args[@]}"'
    } > "$1/timeout"
    chmod +x "$1/timeout"
}

# cxf_init_repo <dir> — a real repo with one committed README. Needs tests/lib/harness.sh.
cxf_init_repo() {
    mkdir -p "${1:?}"
    harness_git_init "${1:?}"
    git -C "${1:?}" config user.email "t@example.com"
    git -C "${1:?}" config user.name "T"
    git -C "${1:?}" config core.autocrlf false
    printf 'sentinel-readme-body\n' > "$1/README.md"
    git -C "${1:?}" add README.md
    git -C "${1:?}" commit -q -m init
}

# cxf_work_repo <dir> — an empty repo that ignores every file in it: the cwd of a test that reviews a plan
# and needs no repo content, because a reviewer run outside a repo stops before the review.
cxf_work_repo() { mkdir -p "${1:?}"; harness_git_init "${1:?}"; printf '*\n' >> "$1/.git/info/exclude"; }

# cxf_calls <log-dir> — how many reviews the fake codex ran. cxf_model_calls — how often it listed the models.
cxf_calls() { if [ -f "$1/calls" ]; then wc -l < "$1/calls" | tr -d ' '; else printf '0'; fi; }
cxf_model_calls() { if [ -f "$1/model-calls" ]; then wc -l < "$1/model-calls" | tr -d ' '; else printf '0'; fi; }

# cxf_reset <log-dir> — forget the recorded calls and every knob.
cxf_reset() {
    local knob
    rm -f "${1:?}"/calls "$1"/model-calls "$1"/argv.* "$1"/prompt.* "$1"/seen.*
    unset CXF_STDERR CXF_MODELS CXF_READ_LOG CXF_SEEN 2>/dev/null || true
    for knob in "${!CXF_MCP@}" "${!CXF_REPLY@}" "${!CXF_RC@}" "${!CXF_ERROR@}" "${!CXF_SLEEP@}"; do unset "$knob"; done
}

# cxf_argv <argv-file> <query> [arg] — read a recorded command line; the queries are in argv.js.
cxf_argv() { node "$_CXF_LIB_DIR/codex-reviewer-fixture/argv.js" "$@"; }

# cxf_make_unreadable <file> / cxf_make_readable <file> — chmod does not take the owner's read
# access away on Windows, so the ACL is used there. Returns 1 when the file can still be read.
cxf_make_unreadable() {
    if command -v icacls >/dev/null 2>&1; then
        MSYS2_ARG_CONV_EXCL='*' icacls "$(cygpath -w "$1")" /deny "*S-1-1-0:(RD)" >/dev/null 2>&1 || return 1
    else
        chmod 000 "$1" || return 1
    fi
    ! cat "$1" >/dev/null 2>&1
}
cxf_make_readable() {
    if command -v icacls >/dev/null 2>&1; then
        MSYS2_ARG_CONV_EXCL='*' icacls "$(cygpath -w "$1")" /remove:d "*S-1-1-0" >/dev/null 2>&1
    else
        chmod 644 "$1"
    fi
}
