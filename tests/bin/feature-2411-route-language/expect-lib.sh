# The append-destination row assertion of the route-language tests (#2411). Sourced by
# tests/bin/feature-2411-route-language.sh, -python.sh, -python-no-uv.sh and -runtime.sh,
# after common.sh.
# shellcheck shell=bash

# shellcheck source=../../../bin/lib/test-dup-group.sh
. "$SCRIPT_CHECKOUT_ROOT/bin/lib/test-dup-group.sh"

# files_of <list column> — the file paths of columns 6-8, sorted, comma-joined; `-` when empty.
files_of() {
  local colv="$1" e
  local -a outer=() inner=() res=()
  if [ -z "$colv" ] || [ "$colv" = "-" ]; then printf '%s' "$colv"; return 0; fi
  tdg_split_escaped_csv "$colv" outer 2>/dev/null
  for e in "${outer[@]}"; do
    inner=()
    tdg_split_escaped_csv "$e" inner 2>/dev/null
    res+=("${inner[0]}")
  done
  printf '%s\n' "${res[@]}" | LC_ALL=C sort | paste -sd, -
}

# expect <label> <row> <verdict> <reason> <files> — <files> is the sorted candidate set; the
# viable column must equal it, the excluded column must be empty, the target must be in it.
expect() {
  local r="$2" target
  assert_eq "$1 -> $(col "$r" 2)/$(col "$r" 3)" "$1 -> $3/$4"
  assert_eq "$1 candidates=$(files_of "$(col "$r" 6)")" "$1 candidates=$5"
  assert_eq "$1 viable=$(files_of "$(col "$r" 7)")" "$1 viable=$5"
  assert_eq "$1 excluded=$(col "$r" 8)" "$1 excluded=-"
  target="$(col "$r" 4)"
  case ",$5," in
    ",-,") assert_eq "$1 target=$target" "$1 target=-" ;;
    *",$target,"*) pass "$1: target $target is a candidate" ;;
    *) fail "$1 target" "[$target] is not one of [$5]" ;;
  esac
}
