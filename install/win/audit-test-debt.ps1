# audit-test-debt.ps1 - installer step that registers or removes the nightly jobs task (#2488, #3228)
# Usage: .\audit-test-debt.ps1
# AUDIT_TEST_DEBT_SCHEDULE (default on) through bin\get-config-var.ps1 -IsOff: off removes the task; on or
# unset registers it through nightly-jobs-schedule.ps1; any other value is named in a warning and the step
# exits 1 with neither, so a mistyped value surfaces at install time; a config failure fails the step.
# The task runs the main checkout's bin/nightly-jobs (test debt audit, QCD-KPI measurement;
# $env:AGENTS_MAIN_ROOT, else the parent of git's common dir), never a linked worktree's. The schedule
# script runs in this process, never in a child shell, so Invoke-InstallStep reads its outcome directly.
# POSIX counterpart: install/linux/audit-test-debt.sh.

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$name = 'AUDIT_TEST_DEBT_SCHEDULE'
$checkout = (Resolve-Path (Join-Path $PSScriptRoot '..' '..')).Path
$schedule = Join-Path $PSScriptRoot 'nightly-jobs-schedule.ps1'
$getConfigVar = Join-Path $checkout 'bin' 'get-config-var.ps1'

function Get-MainRoot {
    if ($env:AGENTS_MAIN_ROOT) { return $env:AGENTS_MAIN_ROOT }
    $common = & git -C $checkout rev-parse --path-format=absolute --git-common-dir 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $common) {
        throw "audit-test-debt: no AGENTS_MAIN_ROOT and $checkout is not a git checkout; cannot name the main checkout"
    }
    Split-Path -Path ([string]@($common)[0]).Trim() -Parent
}

# get-config-var.ps1 reports an unrecognized value with Write-Error; under 'Stop' that would throw before
# its exit code 3 reaches this step, so it runs with 'Continue' and its error stream is dropped.
function Invoke-GetConfigVar([switch]$IsOff, [string]$Name, [string]$Default = '') {
    $saved = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $global:LASTEXITCODE = 0
        $out = & $getConfigVar -IsOff:$IsOff -Name $Name -Default $Default 2>$null
        [pscustomobject]@{ Code = $LASTEXITCODE; Out = (@($out) -join '') }
    } finally {
        $ErrorActionPreference = $saved
    }
}

$kind = Invoke-GetConfigVar -IsOff -Name $name -Default 'on'
switch ($kind.Code) {
    0 {
        & $schedule -Uninstall -AgentsDir (Get-MainRoot)
        $global:LASTEXITCODE = 0
    }
    { $_ -in 1, 2 } {
        & $schedule -AgentsDir (Get-MainRoot)
        $global:LASTEXITCODE = 0
    }
    3 {
        $value = (Invoke-GetConfigVar -Name $name).Out
        Write-Warning "audit-test-debt: $name='$value' is neither on nor off; the nightly jobs task is left as it is"
        exit 1
    }
    default {
        Write-Warning "audit-test-debt: reading $name failed (get-config-var exit $($kind.Code))"
        exit 1
    }
}
