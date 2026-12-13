# Private part of tests/bin/feature-confirm-flags-helper.sh (sourced; uses its HELPER,
# REPO_ROOT, TMPDIR_BASE, pass/fail, run_with_timeout and unset_isolated_env).
# #2508 S3: get-config-var --multi SPEC... writes the config block (exit 64 on a bad spec,
# empty output when config-flag.js is missing), and its values decode in bash as the launcher
# decodes them. #2361: value, --is-off and --multi warn once per default-resolved variable in a
# linked worktree with no .env, stdout and exit code byte-identical to the no-warning case;
# bin/confirm-off is unchanged.
# lang-check: ignore -- Japanese warning text and Unicode samples are functional test data

# The launcher's bash decode (plan S13): %XX -> \xXX, then printf %b.
mcp_decode() {
    local _enc="$1" _pct='%'
    printf -v MCP_DEC '%b' "${_enc//$_pct/\\x}"
}

echo "=== #2508: --multi block output ==="
MDIR1="$TMPDIR_BASE/multi1"
mkdir -p "$MDIR1"
printf 'CF_M1=on\n' > "$MDIR1/.env"
unset_isolated_env
export AGENTS_MAIN_ROOT="$MDIR1"
export CF_M2="x y"
unset CF_M3 CF_M4
rc=0
out=$(run_with_timeout "$HELPER" --multi CF_M1 CF_M2 'CF_M3=%27a%0A' CF_M4 2>/dev/null) || rc=$?
want=$'@@config-block v1 begin\nvar CF_M1 on =on\nvar CF_M2 unrecognized =x%20y\nvar CF_M3 unrecognized =%27a%0A\nvar CF_M4 unset =\n@@config-block v1 end 4'
if [ "$rc" = "0" ] && [ "$out" = "$want" ]; then
    pass "--multi writes the block in spec order with the count"
else
    fail "--multi block mismatch (rc=$rc): '$out'"
fi
unset CF_M2

echo "=== #2508: --multi keeps the S14 values apart and they decode in bash ==="
unset_isolated_env
export AGENTS_MAIN_ROOT="$MDIR1"
MVALS=("" "'" '"' ";" "=" "%" '\' $'\n' '$(x)' "日本é")
MENCS=("" "%27" "%22" "%3B" "%3D" "%25" "%5C" "%0A" "%24%28x%29" "%E6%97%A5%E6%9C%AC%C3%A9")
mspecs=()
for i in "${!MENCS[@]}"; do mspecs+=("CF_V$i=${MENCS[$i]}"); done
rc=0
out=$(run_with_timeout "$HELPER" --multi "${mspecs[@]}" 2>/dev/null) || rc=$?
mline=0
mbad=""
while IFS= read -r l; do
    case "$l" in
        "@@config-block v1 begin"|"@@config-block v1 end ${#MENCS[@]}") continue ;;
    esac
    re='^var (CF_V[0-9]+) [a-z]+ =(.*)$'
    if [[ "$l" =~ $re ]] && [ "${BASH_REMATCH[1]}" = "CF_V$mline" ]; then
        mcp_decode "${BASH_REMATCH[2]}"
        [ "$MCP_DEC" = "${MVALS[$mline]}" ] || mbad="$mbad CF_V$mline"
    else
        mbad="$mbad line:$l"
    fi
    mline=$((mline + 1))
done <<< "$out"
if [ "$rc" = "0" ] && [ "$mline" = "${#MENCS[@]}" ] && [ -z "$mbad" ]; then
    pass "--multi: ten names stay apart and every value decodes back (bash %b decode)"
else
    fail "--multi values (rc=$rc, lines=$mline, bad:$mbad)"
fi

echo "=== #2508: --multi rejects a bad spec with exit 64 ==="
for bad in '1ABC' 'A-B' 'A=%G1' 'A=%4' "A=x'y" 'A=x;y' '=x'; do
    unset_isolated_env
    capture_exit 64 "--multi '$bad' exits 64" -- run_with_timeout "$HELPER" --multi CF_OK "$bad"
done

echo "=== #2508: --multi with config-flag.js missing prints nothing ==="
unset_isolated_env
out=$(run_with_timeout "$TMPDIR_BASE/helpers/get-config-var" --multi CF_M1 2>/dev/null || true)
if [ -z "$out" ]; then
    pass "--multi without the lib prints an empty string"
else
    fail "--multi without the lib should print nothing, got: '$out'"
fi

echo "=== #2361: provenance warning in a linked worktree without .env ==="
PMAIN="$TMPDIR_BASE/prov-main"
PLINK="$TMPDIR_BASE/prov-linked"
PCTL="$TMPDIR_BASE/prov-linked-env"
git init -q "$PMAIN"
git -C "$PMAIN" config core.hooksPath /dev/null
git -C "$PMAIN" -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m init
git -C "$PMAIN" worktree add -q -b prov-a "$PLINK" >/dev/null 2>&1
git -C "$PMAIN" worktree add -q -b prov-b "$PCTL" >/dev/null 2>&1
printf 'CF_OTHER=1\n' > "$PCTL/.env"
pwarn() { printf '[get-config-var] WARNING: config の場所は linked worktree で .env が不在です; %s は default 値で解決されました' "$1"; }

# prov_run <root> <cmd...>: sets P_OUT, P_ERR, P_RC.
prov_run() {
    local root="$1"; shift
    P_RC=0
    P_OUT=$(AGENTS_MAIN_ROOT="$root" run_with_timeout "$@" 2>"$TMPDIR_BASE/prov.err") || P_RC=$?
    P_ERR=$(<"$TMPDIR_BASE/prov.err")
}

unset_isolated_env
unset CF_P1 CF_P2
for mode in value is-off multi; do
    case "$mode" in
        value)  args=(CF_P1 dflt); want="$(pwarn CF_P1)" ;;
        is-off) args=(--is-off CF_P1 off); want="$(pwarn CF_P1)" ;;
        multi)  args=(--multi CF_P1=on CF_P2); want="$(pwarn CF_P1)"$'\n'"$(pwarn CF_P2)" ;;
    esac
    prov_run "$PLINK" "$HELPER" "${args[@]}"
    l_out="$P_OUT"; l_err="$P_ERR"; l_rc="$P_RC"
    prov_run "$PCTL" "$HELPER" "${args[@]}"
    if [ "$l_err" = "$want" ]; then
        pass "$mode: one warning line per default-resolved variable"
    else
        fail "$mode: warning mismatch, got: '$l_err'"
    fi
    if [ "$l_out" = "$P_OUT" ] && [ "$l_rc" = "$P_RC" ] && [ -z "$P_ERR" ]; then
        pass "$mode: stdout and exit code byte-identical to the .env-present control"
    else
        fail "$mode: stdout/exit differ (linked rc=$l_rc '$l_out' vs control rc=$P_RC '$P_OUT' err='$P_ERR')"
    fi
done

prov_run "$PLINK" "$HELPER" CF_OTHER2 dflt
l_err="$P_ERR"
export CF_P1="exported"
prov_run "$PLINK" "$HELPER" CF_P1 dflt
unset CF_P1
if [ -n "$l_err" ] && [ -z "$P_ERR" ] && [ "$P_OUT" = "exported" ]; then
    pass "an exported value never warns"
else
    fail "export case: default err='$l_err' export err='$P_ERR' out='$P_OUT'"
fi

prov_run "$PMAIN" "$HELPER" CF_P1 dflt
if [ -z "$P_ERR" ] && [ "$P_OUT" = "dflt" ]; then
    pass "main worktree without .env: no warning"
else
    fail "main worktree should not warn, got: '$P_ERR'"
fi

prov_run "$PLINK" "$REPO_ROOT/bin/confirm-off" CF_P1 off
l_out="$P_OUT"; l_err="$P_ERR"; l_rc="$P_RC"
prov_run "$PCTL" "$REPO_ROOT/bin/confirm-off" CF_P1 off
if [ "$l_out" = "$P_OUT" ] && [ "$l_err" = "$P_ERR" ] && [ "$l_rc" = "$P_RC" ] && [ -z "$l_err" ]; then
    pass "bin/confirm-off: stdout, stderr and exit code unchanged in a linked worktree"
else
    fail "bin/confirm-off changed: rc=$l_rc out='$l_out' err='$l_err'"
fi
git -C "$PMAIN" worktree remove --force "$PLINK" >/dev/null 2>&1 || true
git -C "$PMAIN" worktree remove --force "$PCTL" >/dev/null 2>&1 || true
