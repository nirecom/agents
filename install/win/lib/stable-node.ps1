# stable-node.ps1 - dot-sourced helper: the node.exe whose path outlives this shell
# Dot-sourced by cron-jobs-schedule.ps1, cron-jobs.ps1 and session-env.ps1. POSIX: install/linux/lib/stable-node.sh.

# Test-UnderDir <path> <dir> - true when <path> is inside <dir> (case-insensitive).
function Test-UnderDir([string]$Path, [string]$Dir) {
    $d = [System.IO.Path]::GetFullPath($Dir).TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar
    [System.IO.Path]::GetFullPath($Path).StartsWith($d, [System.StringComparison]::OrdinalIgnoreCase)
}

# Resolve-StableNode [<node>] - <node>, or node on PATH with fnm's per-shell copy swapped for its default alias;
# throws the reason when it is missing or does not run.
function Resolve-StableNode([string]$Node = '') {
    if (-not $Node) {
        $cmd = Get-Command -Name node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $cmd) { throw 'Cannot find node on PATH.' }
        $Node = [string]$cmd.Source
        # fnm's per-shell dir is gone after reboot; its default alias stays.
        $perShell = if ($env:FNM_MULTISHELL_PATH) { Test-UnderDir $Node $env:FNM_MULTISHELL_PATH }
            else { $env:FNM_DIR -and (@($Node -split '[\\/]') -contains 'fnm_multishells') }
        if ($perShell) {
            if (-not $env:FNM_DIR) { throw "node '$Node' is fnm's per-shell copy and FNM_DIR is not set." }
            $Node = Join-Path $env:FNM_DIR 'aliases' 'default' 'node.exe'
        }
    }
    if (-not (Test-Path -LiteralPath $Node -PathType Leaf)) { throw "node '$Node' does not exist." }
    $global:LASTEXITCODE = 0
    & $Node -e 'process.exit(0)' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "node '$Node' does not run (exit $LASTEXITCODE)." }
    $global:LASTEXITCODE = 0
    $Node
}
