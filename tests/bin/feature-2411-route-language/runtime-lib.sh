# PATH control for the runtime-dependent route-language tests (#2411). Sourced by
# tests/bin/feature-2411-route-language-python.sh, -python-no-uv.sh and -runtime.sh,
# after common.sh.
# shellcheck shell=bash

# shellcheck source=../../lib/tool-shim-path.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/tool-shim-path.sh"
# BASE_PATH: tool wrappers and no pwsh / uv, whatever the host has. A runtime is "present" through
# a stub dir in front of it: launch.requires is only a command -v check, the stub never runs.
BASE_PATH="$(tsp_base_path "$TMPBASE/shim-base" pwsh uv 2>"$TMPBASE/shim-base.err")" || BASE_PATH=""
BASE_PATH_ERR="$(cat "$TMPBASE/shim-base.err")"

# stub_dir <dir> <tool> — <dir> holding a <tool> that exits 0; prints <dir>.
stub_dir() {
  mkdir -p "$1"
  printf '#!/usr/bin/env bash\nexit 0\n' > "$1/$2"
  chmod +x "$1/$2"
  printf '%s' "$1"
}

# The python queries. pytest needs uv (launch.requires, a command -v check), so they run with a
# stub uv in front of BASE_PATH and on BASE_PATH, which has no uv, whatever the host has.
PY_SRC_Q=(src/pa.py src/pb.py src/pc.py)
PY_TF_Q=("$T/test_pa.py" "$T/test_pb.py" "$T/pc.sh")
