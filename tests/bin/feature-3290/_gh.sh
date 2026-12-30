# shellcheck shell=bash
# Shared by the feature-3290 tests: puts gh-stub.js on PATH as gh. The caller has sourced harness.sh.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "_gh.sh: source only" >&2; exit 1; fi

# gh_stub_install <dir> — the stub serves <dir>/world.json from here on.
gh_stub_install() {
  export F3290_WORLD
  F3290_WORLD="$(np "$1")"
  mkdir -p "$1/bin"
  printf '#!/usr/bin/env bash\nexec node "%s" "$@"\n' \
    "$(np "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3290/gh-stub.js")" >"$1/bin/gh"
  chmod +x "$1/bin/gh"
  export PATH="$1/bin:$PATH"
  if ! [ "$(command -v gh)" -ef "$1/bin/gh" ]; then
    echo "FATAL: gh does not resolve to the stub"; exit 1
  fi
}

# gh_world <json> — a fresh world and empty records.
gh_world() {
  printf '%s' "$1" >"$F3290_WORLD/world.json"
  gh_forget
}
gh_forget() { : >"$F3290_WORLD/calls.log"; : >"$F3290_WORLD/writes.log"; }
gh_calls() { grep -c '' "$F3290_WORLD/calls.log"; }
gh_writes() { cat "$F3290_WORLD/writes.log"; }

# check <label> <want> <got>
check() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=[$2] got=[$3] err=$(tail -n 2 "$ERRF" | tr '\n' ' ')"; fi; }
# has <label> <regex> <text>, has_not the opposite; has is the control a has_not needs in its case.
has() { if grep -qiE -- "$2" <<<"$3"; then pass "$1"; else fail "$1" "no match for $2 in: ${3//$'\n'/ | }"; fi; }
has_not() { if grep -qiE -- "$2" <<<"$3"; then fail "$1" "matches $2: ${3//$'\n'/ | }"; else pass "$1"; fi; }
