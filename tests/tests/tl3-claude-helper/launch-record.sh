# shellcheck shell=bash
# Tests: tests/lib/tl3-claude.sh
# Tags: TL2, tl3-support, launcher, fake-claude, scope:common, shared-lib
# Functions of tests/tests/tl3-claude-helper.sh over what its fake claude recorded ($REC); the entry sources this
# file and wraps every call in its own case.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "launch-record.sh: source only" >&2; exit 1; fi

# launch_shape core|config|ids — the recorded argv with the launch flags pulled out, every occurrence kept so a
# doubled flag shows. core = model, setting sources and the other arguments in order; the flag order is no contract.
# config ends in " settings=<JSON>", once per --settings, only when one was given.
launch_shape() {
  local a v="" m="" s="" t="" c="" i="" x="" d="" r="" j=""
  [ -f "$REC/argv" ] || { printf 'not launched'; return; }
  while IFS= read -r a; do
    case "$a" in --model | --setting-sources | --tools | --mcp-config | --session-id | --settings) IFS= read -r v ;; esac
    case "$a" in
      --settings) j+=" settings=$(node -p 'JSON.stringify(JSON.parse(process.argv[1]))' "$v" </dev/null)" ;;
      --model) m+="$v" ;;
      --setting-sources) s+="$v" ;;
      --tools) t+="[$v]" ;;
      --mcp-config) c+="[$v]" ;;
      --session-id) i+="$v " ;;
      --strict-mcp-config) x+="1" ;;
      --disable-slash-commands) d+="1" ;;
      *) r+="$a|" ;;
    esac
  done <"$REC/argv"
  case "$1" in
    core) printf '%s %s %s' "$m" "$s" "$r" ;;
    config) printf 'tools=%s strict=%s no-slash=%s mcp=%s disable-mds=%s%s' "$t" "$x" "$d" "$c" "$(rec_file disable-mds)" "$j" ;;
    ids) printf '%s' "${i% }" ;;
  esac
}

# ledger_rows <file> — one "<session_id> <test> <keys> <at is ISO>" line per ledger row; empty without the file.
ledger_rows() {
  [ -f "$1" ] || return 0
  node -e 'for (const l of require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean)) { const r = JSON.parse(l); console.log(r.session_id, r.test, Object.keys(r).sort().join(","), new Date(r.at).toISOString() === r.at); }' "$(np "$1")"
}

# launch_per_heredoc_row — one launch per row, from inside the loop that reads the rows on stdin. Unlike t3_run
# it leaves the helper's stdin alone: a claude that inherits it eats the remaining rows and ends the loop early.
launch_per_heredoc_row() {
  local row
  rm -rf "$REC"; mkdir -p "$REC"
  (
    export PATH="$FAKEBIN:$PATH" TL3_FAKE_REC="$REC" TL3_FAKE_RC=0
    # shellcheck source=tests/lib/tl3-claude.sh
    . "$HELPER" || exit 97
    while IFS= read -r row; do tl3_claude -- -p "$row"; done <<'ROWS'
first row
second row
third row
ROWS
  ) >"$REC/out" 2>"$REC/err"
}
