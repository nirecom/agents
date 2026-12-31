# Sourced by tests/install/install-path-exposed-commands.sh: the readers and predicates every row group uses.
[ "${TEST_FIXTURE_GROUP:-}" = "install-path-exposed-commands" ] || { echo "run through the install-path-exposed-commands entry" >&2; exit 1; }

# ---- the derived invocation set (T1's input) --------------------------------

# Derived by PARSING the skill scripts, never by a hardcoded name list, which would be a third
# transcription of the fact this file exists to de-duplicate.
#
# "Bare name" means command position: line start, or straight after `;`, `&`, `|`, `(`.
# A name preceded by `/` is a full-path invocation and is deliberately NOT counted — it needs
# no shim. Full-line comments are stripped first. The rule is conservative: `then foo` is not
# matched, so the derived set can be too small but never too large.
bin_basenames() { # <root>
  local root="$1"
  find "$root/bin" -maxdepth 1 -type f 2>/dev/null | sed 's#.*/##' | sort
}

skill_scripts() { # <root>
  local root="$1"
  find "$root/skills" -path '*/scripts/*.sh' -type f 2>/dev/null | sort
}

# Scan root is parameterized (arg 1, defaulting to $SCRIPT_CHECKOUT_ROOT) so the T7 canary can
# point the same, unmodified regex/extraction logic at a throwaway fixture tree instead of
# the real repo -- a positive control that ran different code than production would prove
# nothing. One pass over all scripts: a grep per command and script outran the test timeout.
derive_bare_invocations() { # <root=SCRIPT_CHECKOUT_ROOT>
  local root="${1:-$SCRIPT_CHECKOUT_ROOT}"
  local s
  local -a scripts=()
  while IFS= read -r s; do scripts+=("$s"); done < <(skill_scripts "$root")
  [ "${#scripts[@]}" -gt 0 ] || return 0
  sed 's/^[[:space:]]*#.*//' "${scripts[@]}" \
    | grep -oE '(^|[;&|(])[[:space:]]*[A-Za-z0-9._-]+([[:space:]]|$)' \
    | sed -E -e 's/^[;&|(]?[[:space:]]*//' -e 's/[[:space:]]+$//' \
    | sort -u | grep -Fx -f <(bin_basenames "$root")
}

# set difference: lines in $1 that are not in $2, rendered space-separated.
minus() {
  comm -23 <(printf '%s\n' "$1" | sort -u | grep -v '^$') \
           <(printf '%s\n' "$2" | sort -u | grep -v '^$') | tr '\n' ' ' | sed 's/ $//'
}