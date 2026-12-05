# Column 9 and 10 check shared by the two --with-language column tests (#2411). Sourced by
# tests/bin/feature-2411-route-language-columns.sh (--sources) and
# tests/bin/feature-2411-route-language-columns-test-file.sh (--test-file), after common.sh.
# shellcheck shell=bash

echo ""
echo "=== columns: --with-language ==="

# count_csv <text> — number of comma-separated elements.
count_csv() {
  local IFS=,
  # shellcheck disable=SC2086
  set -- $1
  printf '%s' "$#"
}

# lang_columns <label> <row> <language set>
lang_columns() {
  local r="$2" c9 c10
  if [ -z "$r" ]; then
    fail "$1" "no row from the --with-language run"
    return 0
  fi
  c9="$(col "$r" 9)"
  c10="$(col "$r" 10)"
  local tabs="${r//[!$'\t']/}"
  assert_eq "$1 fields=$((${#tabs} + 1))" "$1 fields=10"
  assert_eq "$1 languages=$c9" "$1 languages=$3"
  if [ "$3" = unsupported ]; then
    assert_eq "$1 shapes=$c10" "$1 shapes=-"
  else
    assert_eq "$1 shape count=$(count_csv "$c10")" "$1 shape count=$(count_csv "$3")"
    case ",$c10," in
      *",,"*|*",-,"*) fail "$1 shapes" "an empty shape in [$c10]" ;;
      *) pass "$1: every language has a shape" ;;
    esac
  fi
}
