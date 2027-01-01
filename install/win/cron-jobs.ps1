# cron-jobs.ps1 - installer step that brings the cron jobs timer of this PC in line (#2488, #3228, #3383)
# Usage: .\cron-jobs.ps1
# Runs `bin/cron-jobs reconcile --from installer` of the main checkout ($env:AGENTS_MAIN_ROOT, else the parent of
# git's common dir), never a linked worktree's. Reconcile decides whether to register or remove the timer and prints why.
# Its exit 3 (undecided for now, nothing changed) is a success here; any other non-zero exit fails the step.
# POSIX counterpart: install/linux/cron-jobs.sh.

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
. (Join-Path $PSScriptRoot 'lib' 'stable-node.ps1')

function Get-MainRoot {
    if ($env:AGENTS_MAIN_ROOT) { return $env:AGENTS_MAIN_ROOT }
    $checkout = (Resolve-Path (Join-Path $PSScriptRoot '..' '..')).Path
    $common = & git -C $checkout rev-parse --path-format=absolute --git-common-dir 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $common) {
        throw "cron-jobs: no AGENTS_MAIN_ROOT and $checkout is not a git checkout; cannot name the main checkout"
    }
    Split-Path -Path ([string]@($common)[0]).Trim() -Parent
}

if ($MyInvocation.InvocationName -ne '.') {
    $cli = Join-Path (Get-MainRoot) 'bin' 'cron-jobs'
    try { $node = Resolve-StableNode ([string]$env:CRON_JOBS_NODE) } catch {
        throw "cron-jobs: $($_.Exception.Message) No timer was changed. Install node, or set CRON_JOBS_NODE to the absolute path of node.exe."
    }
    & $node $cli reconcile --from installer
    $code = $LASTEXITCODE
    if ($code -eq 3) {
        Write-Output 'cron-jobs: the timer was left as it is, for the reason above.'
        $code = 0
    }
    exit $code
}
