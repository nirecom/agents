# Launch VS Code with session sync (push on window close via title polling).
# Invoked via `&` from profile-snippet.ps1's `codes` wrapper — every call re-reads this
# file from disk, so edits here (unlike edits to a dot-sourced function) take effect in
# already-open shells immediately, with no need to re-source $PROFILE or open a new window.
$SCRIPT_CHECKOUT_ROOT = Split-Path -Parent $PSScriptRoot

# $cmd (built below) is a command STRING executed by a child pwsh, so every value
# interpolated into it is wrapped in single quotes with embedded quotes doubled ('' is
# the PowerShell single-quote escape). Without this, a directory name or a caller
# argument containing a quote or ';' would break out of its quoting and run arbitrary
# code in the hidden window.
function _codesQuote([string]$s) { "'" + ($s -replace "'", "''") + "'" }

$syncScript = "$SCRIPT_CHECKOUT_ROOT\bin\session-sync.ps1"
$waitScript = "$SCRIPT_CHECKOUT_ROOT\bin\wait-vscode-window.ps1"
# Default to current directory when no argument is given — mirrors `code` bare behaviour.
$_effectiveArgs = @(if ($args.Count -gt 0) { $args } else { '.' })
$target = $_effectiveArgs[0]
$_isWorkspace = $target -match '\.code-workspace$'
if ($_isWorkspace) {
    $name = [IO.Path]::GetFileNameWithoutExtension((Resolve-Path $target).Path)
} else {
    $name = Split-Path -Leaf (Resolve-Path $target).Path
}
# `codes` must not leave a node or resolver exit code behind for a caller inspecting
# $LASTEXITCODE for an unrelated prior command: saved here, restored once below.
$_preLastExitCode = $global:LASTEXITCODE

# The config the launch needs, SESSION_SYNC first, then the pins in [CC_NATIVE] order.
$_cbNames = @('SESSION_SYNC', 'ANTHROPIC_DEFAULT_FABLE_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL',
    'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL')
$_cbSpecs = @('SESSION_SYNC=off') + $_cbNames[1..5]
# The kinds are hooks/lib/config-flag.js KINDS, the only ones formatConfigBlock emits.
$_cbVarRe = '^var ([A-Za-z_][A-Za-z0-9_]*) (off|on|unset|unrecognized|failed) =((?:[A-Za-z0-9._~-]|%[0-9A-Fa-f]{2})*)$'

function _cbNew { @{ State = 'none'; Bad = $false; Count = 0; Kinds = @{}; Encs = @{} } }
# A block counts only when begin/end are present, the end count matches, every expected
# name appears exactly once and every line holds the grammar.
function _cbFeed($cb, [string]$line, [bool]$passThrough) {
    if ($line -ceq '@@config-block v1 begin') {
        $cb.State = 'open'; $cb.Bad = $false; $cb.Count = 0; $cb.Kinds = @{}; $cb.Encs = @{}
        return
    }
    if ($cb.State -eq 'open') {
        if ($line -cmatch '^@@config-block v1 end (\d+)$') {
            if ([int]$Matches[1] -ne $cb.Count) { $cb.Bad = $true }
            $cb.State = 'closed'
        } elseif ($line -cmatch $_cbVarRe) {
            $cb.Count++
            $n = $Matches[1]
            if ($_cbNames -ccontains $n -and -not $cb.Kinds.ContainsKey($n)) {
                $cb.Kinds[$n] = $Matches[2]; $cb.Encs[$n] = $Matches[3]
            } else { $cb.Bad = $true }
        } else { $cb.Bad = $true }
        return
    }
    if ($passThrough) { Write-Host $line }
}
function _cbValid($cb) {
    ($cb.State -eq 'closed') -and -not $cb.Bad -and @($_cbNames | Where-Object { -not $cb.Kinds.ContainsKey($_) }).Count -eq 0
}

# One node start: re-apply the VS Code extension's worktree-visibility patch (every extension
# auto-upgrade overwrites it), prune stale stub sessions incrementally, and print the config
# block — best-effort: a repair failure must never block a `codes` launch.
$_cb = _cbNew
$_repairScript = Join-Path $SCRIPT_CHECKOUT_ROOT 'bin\vscode-cc-repair'
if (Test-Path $_repairScript) {
    $_repairArgs = @('--prune-stub-sessions', '--prune-incremental')
    if (-not $_isWorkspace -and (Test-Path -LiteralPath $target -PathType Container)) {
        $_repairArgs += @('--launch-folder', (Resolve-Path -LiteralPath $target).ProviderPath)
    }
    foreach ($_s in $_cbSpecs) { $_repairArgs += @('--config-var', $_s) }
    $_feedShown = { _cbFeed $_cb "$_" $true }
    try { & node $_repairScript @_repairArgs | ForEach-Object -Process $_feedShown } catch {}
}
if (-not (_cbValid $_cb)) {
    $_cb = _cbNew
    $_getCfg = Join-Path $SCRIPT_CHECKOUT_ROOT 'bin\get-config-var.ps1'
    if (Test-Path $_getCfg) {
        $_feedQuiet = { _cbFeed $_cb "$_" $false }
        try { & $_getCfg -Multi ($_cbSpecs -join ' ') 2>$null | ForEach-Object -Process $_feedQuiet } catch {}
    }
    if (-not (_cbValid $_cb)) { $_cb = _cbNew }
}
$global:LASTEXITCODE = $_preLastExitCode

# Inject pinned CC model versions into the child window; the names are the official CC
# env var names, so no mapping is needed. Values arrive %XX-encoded UTF-8.
$_ssOn = $_cb.Kinds['SESSION_SYNC'] -ceq 'on'
$_nativePins = [ordered]@{}
foreach ($_cv in $_cbNames[1..5]) {
    $_val = if ($_cb.Encs.ContainsKey($_cv)) { [Uri]::UnescapeDataString($_cb.Encs[$_cv]) } else { '' }
    if ($_val) {
        Write-Host "[CC_NATIVE] ${_cv}=$_val"
        $_nativePins[$_cv] = $_val
    }
}
$codeArgs = ($_effectiveArgs | ForEach-Object { _codesQuote "$_" }) -join ' '
# Clear gateway env vars in the CHILD pwsh only (not $env: here, which would also wipe
# the caller's shell) — prevents a leftover code-ccgw.ps1 session from misrouting a
# native `codes` launch. #2083
$_envClear = 'Remove-Item Env:ANTHROPIC_* -ErrorAction SilentlyContinue; Remove-Item Env:NODE_EXTRA_CA_CERTS -ErrorAction SilentlyContinue; '
# Pin values travel to the child through inherited CODES_LAUNCH_PIN_* env vars, never inside
# $cmd: Windows command-line parsing strips a bare '"' from -Command whatever PowerShell quoting
# wraps it. Only the fixed names appear in $cmd; the parent's own env is restored right after.
$_pinPrefix = 'CODES_LAUNCH_PIN_'
foreach ($_k in $_nativePins.Keys) {
    $_envClear += '$env:' + $_k + ' = $env:' + $_pinPrefix + $_k + '; '
}
$_envClear += "Remove-Item Env:$($_pinPrefix)* -ErrorAction SilentlyContinue; "
$cmd = "$_envClear" + "code.cmd --new-window $codeArgs"
if ($_ssOn) { $cmd += "; & $(_codesQuote $waitScript) $(_codesQuote $name); & $(_codesQuote $syncScript) push -Quiet" }
$_pinSaved = @{}
foreach ($_k in $_nativePins.Keys) {
    $_pinSaved[$_k] = [Environment]::GetEnvironmentVariable($_pinPrefix + $_k)
    [Environment]::SetEnvironmentVariable($_pinPrefix + $_k, $_nativePins[$_k])
}
try {
    Start-Process pwsh -ArgumentList "-NoProfile", "-WindowStyle", "Hidden", "-Command", $cmd -WindowStyle Hidden
} finally {
    foreach ($_k in $_pinSaved.Keys) { [Environment]::SetEnvironmentVariable($_pinPrefix + $_k, $_pinSaved[$_k]) }
}
