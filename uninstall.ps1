# uninstall.ps1 - removes the cron jobs timers of this PC and lists what else install.ps1 left (#3383)
# Usage: .\uninstall.ps1 [-WaitSeconds <n>]
# Writes the uninstalled mark, drops the requests, waits (120 s at most by default) for the process that holds
# change.lock, releases every timer and looks again. Needs no node; only install.ps1 takes the mark away.
# The shared record of the repo primary host stays as it is. Dot-sourced, it only defines its functions.
# Exit: 0 no timer is left / 1 one may be left or come back; the output says what to do. POSIX: uninstall.sh.

[CmdletBinding()]
param(
    [ValidateRange(0, 86400)][int]$WaitSeconds = 120
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$scheduleScript = Join-Path $PSScriptRoot 'install' 'win' 'cron-jobs-schedule.ps1'
. $scheduleScript

# Read-JsonField <path> <field>... - the value of a nested field, or $null when the file or the field cannot be read.
function Read-JsonField([string]$Path, [string[]]$Fields) {
    try {
        $value = [System.IO.File]::ReadAllText($Path) | ConvertFrom-Json
        foreach ($field in $Fields) { $value = $value.$field }
        $value
    } catch { $null }
}

# Always written anew: the installer lifts a mark that is older than its own start.
function Write-UninstalledMark([string]$Dir) {
    [System.IO.Directory]::CreateDirectory($Dir) | Out-Null
    $temp = Join-Path $Dir "uninstalled.json.$PID.tmp"
    $at = [datetime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ', [cultureinfo]::InvariantCulture)
    [System.IO.File]::WriteAllText($temp, "{`"v`":1,`"at`":`"$at`"}`n")
    [System.IO.File]::Move($temp, (Join-Path $Dir 'uninstalled.json'), $true)
}

function Remove-PendingRequest([string]$Dir) {
    $requests = Join-Path $Dir 'requests'
    if (-not (Test-Path -LiteralPath $requests -PathType Container)) { return }
    Get-ChildItem -LiteralPath $requests -File -Force | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force }
}

# Read-LockOwner <lock> - @{ Pid; Token }, or $null when the lock cannot be read.
function Read-LockOwner([string]$Lock) {
    try {
        $lockData = [System.IO.File]::ReadAllText($Lock) | ConvertFrom-Json
        if ($lockData.pid -isnot [long] -or $lockData.pid -le 0 -or $lockData.token -isnot [string] -or -not $lockData.token) { return $null }
        @{ Pid = [int]$lockData.pid; Token = $lockData.token }
    } catch { $null }
}

# Wait-ChangeLock <lock> <seconds> - $true once the first owner seen is gone, $false when it, or a lock that cannot be
# read, is still there at the limit. A later owner starts after the mark and sees it, so it is not waited for.
function Wait-ChangeLock([string]$Lock, [int]$Seconds) {
    $first = $null
    $said = $false
    $watch = [System.Diagnostics.Stopwatch]::StartNew()
    while ([System.IO.File]::Exists($Lock)) {
        $owner = Read-LockOwner $Lock
        if (-not $first) { $first = $owner }
        if ($owner -and $owner.Token -cne $first.Token) { return $true }
        if ($first -and -not (Get-Process -Id $first.Pid -ErrorAction SilentlyContinue)) { return $true }
        if ($watch.Elapsed.TotalSeconds -ge $Seconds) { return $false }
        if (-not $said) {
            Write-Host "Waiting for a process that is changing the cron jobs timers ($Seconds s at most)..."
            $said = $true
        }
        Start-Sleep -Milliseconds 200
    }
    $true
}

# Get-LeftTimer - the logical names still registered; every name when the scheduler cannot be asked.
function Get-LeftTimer {
    $lines = @(& $scheduleScript list)
    if ($LASTEXITCODE -ne 0) { return @($taskNames.Keys) }
    $lines | Where-Object { $_ -clike "TIMER=${scheduler}:*" } | ForEach-Object { $_.Substring("TIMER=${scheduler}:".Length) }
}

function Invoke-Uninstall([int]$Seconds) {
    $dir = Get-CronJobsDir
    $problems = @()
    Write-Host '=== Removing the cron jobs timers ==='
    try { Write-UninstalledMark $dir } catch {
        $problems += "The uninstalled mark could not be written in $dir ($($_.Exception.Message)), so a timer may be registered again. Fix the cause and run uninstall.ps1 again."
    }
    try { Remove-PendingRequest $dir } catch {
        $problems += "The requests in $dir could not be removed ($($_.Exception.Message)). Fix the cause and run uninstall.ps1 again."
    }
    if (-not (Wait-ChangeLock (Join-Path $dir 'change.lock') $Seconds)) {
        $problems += "$(Join-Path $dir 'change.lock') is still held or cannot be read, so a timer may be registered again. Run uninstall.ps1 again."
    }

    & $scheduleScript release | Where-Object { $_ -cnotlike 'LEFTOVER=*' } | Out-Host
    $released = $LASTEXITCODE -eq 0
    $left = @(Get-LeftTimer)
    foreach ($name in $left) {
        $problems += "The scheduled task $($taskNames[$name]) is still there, or could not be checked. Remove it with: Unregister-ScheduledTask -TaskName '$($taskNames[$name])' -TaskPath '\' -Confirm:`$false"
    }
    if (-not $released -and $left.Count -eq 0) { $problems += 'The removal reported the failure above. Fix the cause and run uninstall.ps1 again.' }

    $own = Read-JsonField (Join-Path $dir 'pc-identifier.json') 'id'
    if ($own -and (Read-JsonField (Join-Path $dir 'last-read.json') 'record', 'pc') -ceq $own) {
        Write-Host ''
        Write-Host 'This PC is still the repo primary host in the shared record. Run /pm-promote on another PC to measure there.'
    }

    Write-Host ''
    Write-Host '=== Left by install.ps1, not removed here (step | what stays | how to remove it) ==='
    $list = Join-Path $PSScriptRoot 'install' 'uninstall-leftovers.txt'
    try {
        [System.IO.File]::ReadAllLines($list) | Where-Object { $_.Trim() -and $_ -notmatch '^\s*#' } | ForEach-Object { Write-Host $_ }
    } catch { Write-Warning "Cannot read ${list}: $($_.Exception.Message)" }

    Write-Host ''
    if ($problems.Count -eq 0) {
        Write-Host 'The cron jobs timers are removed.'
        return
    }
    $script:exitCode = 1
    foreach ($problem in $problems) { Write-Host $problem -ForegroundColor Red }
}

if ($MyInvocation.InvocationName -ne '.') {
    if ($IsWindows -eq $false) {
        Write-Host 'Error: uninstall.ps1 must not run on Linux/macOS. Use uninstall.sh instead.' -ForegroundColor Red
        exit 1
    }
    $exitCode = 0
    Invoke-Uninstall $WaitSeconds
    exit $exitCode
}
