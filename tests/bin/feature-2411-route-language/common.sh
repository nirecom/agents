# Shared fixture corpus and helper runner of the route-language tests (#2411). Sourced by every
# tests/bin/feature-2411-route-language*.sh after it loads tests/lib/harness.sh, sets TMPBASE
# and pins the state and plans dirs.
# shellcheck shell=bash

export CLAUDE_TRANSCRIPT_BASE_DIR="$TMPBASE/transcripts"
export RUN_ALL_CACHE_DIR="$TMPBASE/run-all-cache"
# row/col and run_q are all the entrypoints share; each one makes only the runs it asserts.
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR"
unset CLAUDE_CODE_SESSION_ID GIT_DIR GIT_WORK_TREE TEST_LANES_HELD FIND_TESTS_CORPUS_CACHE \
  TEST_LANES_TTL TEST_LANES_HEARTBEAT TEST_LANES_WAIT_INTERVAL TEST_LANES_WAIT_CAP \
  TEST_MAX_LANES_PER_HOST RUN_ALL_LANES_LIB
# --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
unset TEST_MAX_JOBS_PER_HOST TEST_MAX_JOBS_PER_RUN TEST_MAX_JOBS_MAINTENANCE
# --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---
# The real .env must never reach the retired-key check of a fixture run-all.
export RUN_ALL_RETIRED_KEYS_CMD=true
# No case asserts on the host lane lease, and taking one costs seconds on every helper run.
export TEST_LANES=off

HELPER="$SCRIPT_CHECKOUT_ROOT/bin/find-tests-for-source.sh"

NEUTRAL_CWD="$TMPBASE/neutral"
REPO="$TMPBASE/repo"
mkdir -p "$NEUTRAL_CWD"
harness_git_init "$REPO"
mkdir -p "$REPO/tests/bin" "$REPO/src" "$REPO/bin" "$REPO/docs"
T="tests/bin"

# mk <name-under-tests/bin> <tests-csv> — a test file in the language its name says.
mk() {
  case "$1" in
    *.js) printf '// Tests: %s\n// Tags: scope:common\nconsole.log("fixture");\n' "$2" > "$REPO/$T/$1" ;;
    *.sh) printf '#!/usr/bin/env bash\n# Tests: %s\n# Tags: scope:common\necho fixture\n' "$2" > "$REPO/$T/$1" ;;
    *) printf '# Tests: %s\n# Tags: scope:common\n# fixture\n' "$2" > "$REPO/$T/$1" ;;
  esac
}

for _f in src/b.sh src/extra.sh src/one.js src/two.js src/m.sh src/m.js src/p.sh src/p.js src/x.js \
  src/a.sh src/a.ps1 src/a.psm1 src/a.py src/a.js src/r.ps1 src/rm.sh src/rm.ps1 src/pa.py src/pb.py src/pc.py \
  docs/u.md docs/v.md docs/x.md docs/r.md; do
  printf 'fixture\n' > "$REPO/$_f"
done
printf '#!/usr/bin/env bash\necho tool\n' > "$REPO/bin/tool"
printf '#!/bin/sh\necho tool\n' > "$REPO/bin/tool-sh"

# Extensionless sources told apart by line 1 alone: "<file>|<line 1>|<language set>[|stop]".
# Each interpreter appears through env and by its own path, then after an env option or an env
# assignment; the last rows name no known one. `stop`: an unregistered interpreter, so the
# query stops with unsupported-language (#2685 S5); the no-shebang row is non-code, not a stop.
SHEBANG_ROWS=(
  'bin/she-bash-path|#!/bin/bash|bash'
  'bin/she-sh-env|#!/usr/bin/env sh|bash'
  'bin/she-python-env|#!/usr/bin/env python3|pytest'
  'bin/she-python-path|#!/usr/bin/python3|pytest'
  'bin/she-pwsh-env|#!/usr/bin/env pwsh|pester'
  'bin/she-pwsh-path|#!/usr/bin/pwsh|pester'
  'bin/she-node-env|#!/usr/bin/env node|js'
  'bin/she-node-path|#!/usr/bin/node|js'
  'bin/she-python-env-opts|#!/usr/bin/env -S python3 -I|pytest'
  'bin/she-node-env-assign|#!/usr/bin/env FOO=1 node|js'
  'bin/she-ruby-env|#!/usr/bin/env ruby|unsupported|stop'
  'bin/she-perl-path|#!/usr/bin/perl|unsupported|stop'
  'bin/she-none|echo no interpreter line|unsupported'
)
for _row in "${SHEBANG_ROWS[@]}"; do
  IFS='|' read -r _f _line _lang _stop <<< "$_row"
  printf '%s\necho tool\n' "$_line" > "$REPO/$_f"
done

mk b1.sh "src/b.sh"
mk b2.sh "src/b.sh, src/extra.sh"
mk b.js "src/b.sh"
mk b.Tests.ps1 "src/b.sh"
mk test_b.py "src/b.sh"
mk doc.sh "docs/u.md"
mk doc2.sh "docs/u.md"
mk single_js.sh "src/one.js"
mk single_js.js "src/one.js"
mk only_bash.sh "src/two.js"
mk only_bash2.sh "src/two.js"
mk multi.sh "src/m.sh, src/m.js"
mk multi.js "src/m.sh, src/m.js"
mk multi.Tests.ps1 "src/m.sh, src/m.js"
mk ponly.Tests.ps1 "src/p.sh, src/p.js"
mk ponly2.Tests.ps1 "src/p.sh, src/p.js"
mk docv.sh "docs/v.md"
mk docv.js "docs/v.md"
mk mix.sh "src/x.js, docs/x.md"
mk mix.js "src/x.js, docs/x.md"
mk rt.Tests.ps1 "src/r.ps1"
mk rt-probe.sh "src/r.ps1"
mk rtm.sh "src/rm.sh, src/rm.ps1"
mk rtm2.sh "src/rm.sh, src/rm.ps1"
mk rtm.Tests.ps1 "src/rm.sh, src/rm.ps1"
mk rtd.sh "docs/r.md"
mk rtd2.sh "docs/r.md"
mk rtd.Tests.ps1 "docs/r.md"
# Python sources with pytest and bash tests side by side; pc.py has bash tests only.
mk test_pa.py "src/pa.py"
mk test_pa2.py "src/pa.py"
mk pa.sh "src/pa.py"
mk pa2.sh "src/pa.py"
mk test_pb.py "src/pb.py"
mk pb.sh "src/pb.py"
mk pb2.sh "src/pb.py"
mk pc.sh "src/pc.py"
mk pc2.sh "src/pc.py"

# One source per row, with the language set it maps to (registry ids, registry order) and
# whether the --sources row stops with unsupported-language (MAP_STOP).
MAP_SRC=(src/a.sh src/a.ps1 src/a.psm1 src/a.py src/a.js bin/tool bin/tool-sh bin/ghost)
MAP_LANG=(bash pester pester pytest js bash bash unsupported)
MAP_NOTE=("" "" "" "" "" " (#!/usr/bin/env bash)" " (#!/bin/sh)" " (no such file)")
MAP_STOP=(0 0 0 0 0 0 0 0)
for _row in "${SHEBANG_ROWS[@]}"; do
  IFS='|' read -r _f _line _lang _stop <<< "$_row"
  MAP_SRC+=("$_f")
  MAP_LANG+=("$_lang")
  MAP_NOTE+=(" ($_line)")
  if [ "$_stop" = stop ]; then MAP_STOP+=(1); else MAP_STOP+=(0); fi
done
# A listed extension without a shebang (the table's unsupportedCodeLanguages has *.rb).
printf 'puts 1\n' > "$REPO/src/a.rb"
MAP_SRC+=(src/a.rb)
MAP_LANG+=(unsupported)
MAP_NOTE+=(" (.rb)")
MAP_STOP+=(1)
for _i in "${!MAP_SRC[@]}"; do
  mk "lang-$_i.sh" "${MAP_SRC[$_i]}"
done

# Queries for the new file name shape: each language alone, then several at once, the last
# two given out of registry order. shape-<i>.sh is the test file form of SHAPE_Q[i].
SHAPE_Q=(src/a.sh src/a.ps1 src/a.py src/a.js "src/a.sh,src/a.ps1" "src/a.py,src/a.js"
  "src/a.js,src/a.sh" "src/a.js,src/a.py,src/a.ps1,src/a.sh")
SHAPE_LANG=(bash pester pytest js "bash,pester" "pytest,js" "bash,js" "bash,pester,pytest,js")
SHAPE_TF=()
for _i in "${!SHAPE_Q[@]}"; do
  mk "shape-$_i.sh" "${SHAPE_Q[$_i]//,/, }"
  SHAPE_TF+=("$T/shape-$_i.sh")
done

SRC_Q=(src/b.sh docs/u.md src/one.js src/two.js "src/m.sh,src/m.js" "src/p.sh,src/p.js" docs/v.md
  "src/x.js,docs/x.md" "src/a.sh,src/a.py" src/r.ps1 docs/r.md "${MAP_SRC[@]}")
SRC_LANG=(bash unsupported js js "bash,js" "bash,js" unsupported js "bash,pytest" pester unsupported "${MAP_LANG[@]}")
TF_Q=("$T/b1.sh" "$T/doc.sh" "$T/single_js.sh" "$T/single_js.js" "$T/only_bash.sh" "$T/multi.Tests.ps1"
  "$T/multi.sh" "$T/ponly.Tests.ps1" "$T/docv.sh" "$T/mix.sh")
TF_LANG=(bash unsupported js js js "bash,js" "bash,js" "bash,js" unsupported js "${MAP_LANG[@]}")
for _i in "${!MAP_SRC[@]}"; do
  TF_Q+=("$T/lang-$_i.sh")
done
MAP_AT_SRC=11
MAP_AT_TF=10
RT_SRC_Q=(src/r.ps1 "src/rm.sh,src/rm.ps1" docs/r.md)
RT_TF_Q=("$T/rt-probe.sh" "$T/rtm.sh" "$T/rtd.sh")

# run_q <flag> <query>... — one helper run. Sets Q_RC Q_OUT Q_ERR. Q_PATH replaces PATH;
# Q_WITH=1 adds --with-language; Q_TIME=1 adds --with-time.
Q_RC=0; Q_OUT=""; Q_ERR=""; Q_PATH=""; Q_WITH=0; Q_TIME=0
run_q() {
  local flag="$1" q
  shift
  local -a args=(--root "$REPO")
  for q in "$@"; do args+=("$flag" "$q"); done
  [ "$Q_WITH" = 1 ] && args+=(--with-language)
  [ "$Q_TIME" = 1 ] && args+=(--with-time)
  Q_RC=0
  (
    cd "$NEUTRAL_CWD" || exit 99
    [ -n "$Q_PATH" ] && PATH="$Q_PATH"
    bash "$RWT" 100 bash "$HELPER" "${args[@]}"
  ) >"$TMPBASE/q.out" 2>"$TMPBASE/q.err" || Q_RC=$?
  Q_OUT="$(cat "$TMPBASE/q.out")"
  Q_ERR="$(cat "$TMPBASE/q.err")"
}

# row <output> <zero-based index> / col <row> <n> — builtins only: one sed or cut process per
# cell costs more than the helper runs themselves on Windows.
row() {
  local line i=0
  while IFS= read -r line; do
    if [ "$i" -eq "$2" ]; then printf '%s\n' "$line"; return 0; fi
    i=$((i + 1))
  done <<< "$1"
}
# col: one row only; like `cut -f`, keeps empty fields and passes a tab-less row through.
col() {
  local s="$1" i
  case "$s" in *$'\t'*) ;; *) printf '%s\n' "$s"; return 0 ;; esac
  for ((i = 1; i < $2; i++)); do
    case "$s" in
      *$'\t'*) s="${s#*$'\t'}" ;;
      *) s=""; break ;;
    esac
  done
  printf '%s\n' "${s%%$'\t'*}"
}
