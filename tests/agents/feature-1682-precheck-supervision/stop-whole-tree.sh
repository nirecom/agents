#!/usr/bin/env bash
# Tests: bin/github-issues/lib/companion-stop.sh
# Tags: feature-1682, clarify-intent, companion-issues, precheck, TL2, scope:issue-specific, pwsh-not-required
# Part of feature-1682-precheck-supervision.sh, which sources harness.sh: a stop ends the whole tree of what is
# registered, children that are only half made and trees it cannot list included.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "stop-whole-tree.sh: source only" >&2; exit 1; fi

case_begin "stop-while-forking-leaves-nothing" "bin/github-issues/lib/companion-stop.sh"
# Without the freeze about one loop in three leaves a child on Windows, so 4 x 5 loops miss it about once in
# 5000 runs. Few stops with many loops each, as every stop starts its own taskkill.
stop_forks() {
    stand_forks "$TMP_ROOT/p-fork-$1" gh-1 "fork-$1" 5
    wait_started "fork-$1"
    stop_rc "$TMP_ROOT/p-fork-$1" > "$TMP_ROOT/c/fork-$1/stop-rc"
}
for i in 1 2 3 4; do stop_forks "$i" & done
# For the next case: the list and the waiting are shared.
if [ -r "/proc/$$/winpid" ]; then
    mkdir -p "$TMP_ROOT/no-ps"
    printf '#!/usr/bin/env bash\nexit 1\n' > "$TMP_ROOT/no-ps/ps"
    chmod +x "$TMP_ROOT/no-ps/ps"
    stand "$TMP_ROOT/p-no-ps" gh-1 no-ps
    wait_started no-ps
    PATH="$TMP_ROOT/no-ps:$PATH" stop_rc "$TMP_ROOT/p-no-ps" > "$TMP_ROOT/c/no-ps/stop-rc"
fi
RAN="" RCS=""
for i in 1 2 3 4; do
    for _ in $(seq 1 200); do [ -s "$TMP_ROOT/c/fork-$i/stop-rc" ] && break; sleep 0.1; done
    RAN="$RAN$(noted "fork-$i" started) "
    RCS="$RCS$(cat "$TMP_ROOT/c/fork-$i/stop-rc")"
done
snapshot 'fork-[0-9]+|no-ps'
eq "4 stops of a process that forks all the time: each reports that nothing is left" "yes yes yes yes 0000" "$RAN$RCS"
eq_left "4 stops of a process that forks all the time: no process is left" "0000 0" "$RCS $(left 'fork-[0-9]+')" 'fork-[0-9]+'
case_end

case_begin "stop-without-a-process-list-ends-the-registered" "bin/github-issues/lib/companion-stop.sh"
if [ -r "/proc/$$/winpid" ]; then
    eq_left "a ps that fails: exit 0, and the stand-in ran and is gone" "yes 0 0" "$(noted no-ps started) $(cat "$TMP_ROOT/c/no-ps/stop-rc") $(left no-ps)" no-ps
else
    skip "stop-without-a-process-list-ends-the-registered: ps is used on Windows only"
fi
[ -n "$LIST_OK" ] && [ -z "$LIST" ] || kill_own
case_end
