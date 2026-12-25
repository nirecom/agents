#!/usr/bin/env bash
# bin/lib/review-code-codex/format-paths.sh — cp_format_paths, the report-side path rendering of
# bin/review-code-codex (sourced by priority-collect.sh, not executed).
# C0 controls, DEL and the bidi controls U+202A-U+202E / U+2066-U+2069 become '?' (a newline would
# forge a report line, a bidi override would make the line read differently than it is), the list
# is capped, and entries are separated by ", " so a filename's own comma cannot read as a delimiter.
_CP_BIDI=()
for _cp_b in $'\xaa' $'\xab' $'\xac' $'\xad' $'\xae'; do _CP_BIDI+=($'\xe2\x80'"$_cp_b"); done
for _cp_b in $'\xa6' $'\xa7' $'\xa8' $'\xa9'; do _CP_BIDI+=($'\xe2\x81'"$_cp_b"); done
unset _cp_b

cp_format_paths() { # <cap> [path...]
  local cap="$1"; shift
  local total=$# n=0 out="" p r b
  for p in "$@"; do
    n=$(( n + 1 ))
    (( n > cap )) && break
    [[ -n "$out" ]] && out+=", "
    r="$(printf '%s' "$p" | LC_ALL=C tr '\000-\037\177' '[?*]')"
    for b in "${_CP_BIDI[@]}"; do r="${r//"$b"/?}"; done
    out+="$r"
  done
  (( total > cap )) && out+=", … and $(( total - cap )) more"
  printf '%s' "$out"
}
