# cron-jobs-schedule.ps1 - list, register and release the cron jobs tasks of Task Scheduler (#3228, #3383)
# Usage: cron-jobs-schedule.ps1 list
#        cron-jobs-schedule.ps1 register --name <name> --times <H:MM;H:MM> [--node <path>] [--bash <path>] [--timer <name>]
#        cron-jobs-schedule.ps1 release [--keep task-scheduler:<name>] [--timer <name>]
# Exit: 0 done / 1 failed, or a timer stays / 2 wrong arguments, nothing changed / 3 list could not ask the scheduler.
# Names are logical ($taskNames maps them); --timer is the task that started this process, removed last.
# The task runs bin/cron-jobs of the checkout this script lies in. Only register needs node.
# Dot-sourced, it only defines its functions. POSIX counterpart: install/linux/cron-jobs-schedule.sh.

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib' 'stable-node.ps1')

$scheduler = 'task-scheduler'
$cronJobsRoot = (Resolve-Path (Join-Path $PSScriptRoot '..' '..')).Path
$taskNames = [ordered]@{ 'cron-jobs' = 'agents-cron-jobs' }
$markerFiles = @('cron-jobs-install.json')
# --- BEGIN temporary: nightly-jobs, audit-test-debt → cron-jobs migration added 2026-12-31 ---
# deletion-condition: on every PC, `list` shows no nightly-jobs or audit-test-debt timer and no nightly-install.json remains
$taskNames['nightly-jobs'] = 'agents-nightly-jobs'
$taskNames['audit-test-debt'] = 'audit-test-debt'
$markerFiles += 'nightly-install.json'
# --- END temporary: nightly-jobs, audit-test-debt → cron-jobs migration ---

function Write-ScheduleError([string]$Message) { Write-Error -Message $Message -ErrorAction Continue }

function Get-AgentsStateHome {
    Join-Path $(if ($env:USERPROFILE) { $env:USERPROFILE } else { $HOME }) '.agents'
}

function Get-CronJobsDir { Join-Path (Get-AgentsStateHome) 'cron-jobs' }

# A mark that cannot be looked up counts as present, so nothing is registered on a guess.
function Test-UninstalledMark {
    try { Test-Path -LiteralPath (Join-Path (Get-CronJobsDir) 'uninstalled.json') -ErrorAction Stop } catch { $true }
}

function Get-InstallMarkerPath {
    $dirs = @(Join-Path (Get-AgentsStateHome) 'logs')
    if ($env:AGENTS_STATE_DIR) { $dirs += Join-Path ($env:AGENTS_STATE_DIR -replace '^/([A-Za-z])(?=/|$)', '$1:') 'logs' }
    foreach ($dir in $dirs) { foreach ($file in $markerFiles) { Join-Path $dir $file } }
}

function Get-TaskTimeText($Task) {
    try {
        $triggers = @($Task.Triggers | Where-Object { $_ })
        $on = @($triggers | Where-Object { $_.Enabled })
        if ($on.Count -gt 0) { $triggers = $on }
        if ($triggers.Count -eq 0) { return '?' }
        @($triggers | ForEach-Object {
                $at = [datetime]::Parse($_.StartBoundary, [cultureinfo]::InvariantCulture)
                '{0}:{1:00}' -f $at.Hour, $at.Minute
            }) -join ';'
    } catch { '?' }
}

function Get-TaskCommandText($Task) {
    try {
        $actions = @($Task.Actions | Where-Object { $_ })
        if ($actions.Count -ne 1 -or -not $actions[0].Execute) { return '?' }
        $exe = [string]$actions[0].Execute
        if ($exe -match '\s' -and $exe -notmatch '^"') { $exe = "`"$exe`"" }
        ("$exe $($actions[0].Arguments)" -replace '[\r\n]+', ' ').Trim()
    } catch { '?' }
}

# Get-CronJobsTimer <name> - State is loaded, disabled, absent, or unknown when the scheduler could not be asked.
function Get-CronJobsTimer([string]$Name) {
    $timer = [pscustomobject]@{ Name = $Name; State = 'absent'; Times = '?'; Command = '?'; Reason = '' }
    try {
        $task = Get-ScheduledTask -TaskName $taskNames[$Name] -TaskPath '\' -ErrorAction Stop | Select-Object -First 1
    } catch {
        if ($_.CategoryInfo.Category -ne 'ObjectNotFound') {
            $timer.State = 'unknown'
            $timer.Reason = "cannot ask Task Scheduler about '$($taskNames[$Name])': $($_.Exception.Message)"
        }
        return $timer
    }
    if (-not $task) { return $timer }
    $triggers = @($task.Triggers | Where-Object { $_ })
    $allOff = $triggers.Count -gt 0 -and @($triggers | Where-Object { $_.Enabled }).Count -eq 0
    $timer.State = if ("$($task.State)" -eq 'Disabled' -or $allOff) { 'disabled' } else { 'loaded' }
    $timer.Times = Get-TaskTimeText $task
    $timer.Command = Get-TaskCommandText $task
    $timer
}

function Invoke-ScheduleList {
    $script:exitCode = 0
    foreach ($name in @($taskNames.Keys)) {
        $timer = Get-CronJobsTimer $name
        if ($timer.State -eq 'unknown') {
            Write-ScheduleError $timer.Reason
            $script:exitCode = 3
        } elseif ($timer.State -ne 'absent') {
            "TIMER=${scheduler}:$name"
            "STATE=$($timer.State)"
            "TIMES=$($timer.Times)"
            "COMMAND=$($timer.Command)"
        }
    }
}

# IsPathRooted accepts 'C:rel' and '\rel', which still resolve against the current directory or drive.
function Test-AbsolutePath([string]$Path) {
    [System.IO.Path]::IsPathRooted($Path) -and $Path -notmatch '^[A-Za-z]:(?![\\/])' -and $Path -notmatch '^[\\/](?![\\/])'
}

function Resolve-CronJobsNode([string]$Node) {
    $source = '--node'
    if (-not $Node) { $source = 'CRON_JOBS_NODE'; $Node = [string]$env:CRON_JOBS_NODE }
    $wayOut = 'Set CRON_JOBS_NODE to the absolute path of node.exe, or unset it to use node on PATH.'
    if ($Node -and -not (Test-AbsolutePath $Node)) { throw "$source '$Node' is not an absolute path. $wayOut" }
    try { Resolve-StableNode $Node } catch { throw "No node for the cron jobs task: $($_.Exception.Message) $wayOut" }
}

# Without --bash, bin/cron-jobs resolve-bash decides (CRON_JOBS_BASH, else Git for Windows' bash) and names the ways out.
function Resolve-CronJobsBash([string]$Bash, [string]$Node) {
    if (-not $Bash) {
        $PSNativeCommandUseErrorActionPreference = $false
        $lines = @(& $Node (Join-Path $cronJobsRoot 'bin' 'cron-jobs') resolve-bash 2>&1 | ForEach-Object { "$_" } | Where-Object { $_ })
        if ($LASTEXITCODE -ne 0) { throw "Cannot resolve bash for the cron jobs task: $($lines -join ' ')" }
        if ($lines.Count -eq 0) { throw 'Cannot resolve bash for the cron jobs task: no path was printed. Set CRON_JOBS_BASH.' }
        $Bash = $lines[-1]
    }
    if (-not (Test-AbsolutePath $Bash) -or -not (Test-Path -LiteralPath $Bash -PathType Leaf)) {
        throw "bash '$Bash' for the cron jobs task is not the absolute path of a file. Set CRON_JOBS_BASH."
    }
    $Bash
}

# A trigger made by the cmdlet starts at a UTC instant, which drifts by an hour with daylight saving time; a start
# without an offset is a local time.
function New-CronJobsTrigger([string]$Time) {
    $at = [datetime]::Today + [timespan]::ParseExact($Time, 'h\:mm', [cultureinfo]::InvariantCulture)
    $trigger = New-ScheduledTaskTrigger -Daily -At $at
    $trigger.StartBoundary = $at.ToString('s', [cultureinfo]::InvariantCulture)
    $trigger
}

function Invoke-ScheduleRegister($Options) {
    $name = $Options['--name']
    $node = Resolve-CronJobsNode ([string]$Options['--node'])
    $bash = Resolve-CronJobsBash ([string]$Options['--bash']) $node
    $cli = Join-Path $cronJobsRoot 'bin' 'cron-jobs'
    $task = @{
        TaskName    = $taskNames[$name]
        Action      = New-ScheduledTaskAction -Execute $node -Argument "`"$cli`" run --timer $name --bash `"$bash`"" -WorkingDirectory $cronJobsRoot
        Trigger     = @($Options['--times'].Split(';') | ForEach-Object { New-CronJobsTrigger $_ })
        Settings    = New-ScheduledTaskSettingsSet -StartWhenAvailable
        Description = "Cron jobs: $cli"
    }
    if (Test-UninstalledMark) { throw 'Cron jobs are uninstalled on this PC; nothing was registered. Run install.ps1 to install them again.' }
    $failure = ''
    try { Register-ScheduledTask @task -Force -ErrorAction Stop | Out-Null } catch { $failure = $_.Exception.Message }
    if (Test-UninstalledMark) {
        Invoke-ScheduleRelease @{ '--timer' = $Options['--timer'] }
        $script:exitCode = 1
        Write-ScheduleError 'Cron jobs were uninstalled meanwhile; no timer was left on purpose.'
        return
    }
    if ($failure) { throw "Could not register the scheduled task '$($taskNames[$name])': $failure" }
    $timer = Get-CronJobsTimer $name
    if ($timer.State -ne 'loaded') { throw "The scheduled task '$($taskNames[$name])' is $($timer.State) after registering. $($timer.Reason)" }
    "Registered scheduled task: $($taskNames[$name]) at $($timer.Times) -> $($timer.Command)"
    $script:exitCode = 0
}

function Remove-CronJobsTask([string]$Name) {
    try {
        Unregister-ScheduledTask -TaskName $taskNames[$Name] -TaskPath '\' -Confirm:$false -ErrorAction Stop
    } catch {
        if ($_.CategoryInfo.Category -ne 'ObjectNotFound') {
            Write-ScheduleError "Removing the scheduled task '$($taskNames[$Name])' reported: $($_.Exception.Message)"
        }
    }
}

# Invoke-ScheduleRelease <options> - the look at the end decides, not what each removal reported.
function Invoke-ScheduleRelease($Options) {
    $keepAll = $Options.ContainsKey('--keep')
    $kept = if ($keepAll) { $Options['--keep'].Substring($scheduler.Length + 1) } else { '' }
    $own = [string]$Options['--timer']
    $targets = @($taskNames.Keys | Where-Object { $_ -cne $kept })
    foreach ($name in $targets) { if ($name -cne $own) { Remove-CronJobsTask $name } }

    $script:exitCode = 0
    $markers = [ordered]@{}
    if (-not $keepAll) {
        foreach ($path in Get-InstallMarkerPath) {
            try {
                if (-not (Test-Path -LiteralPath $path)) { continue }
                $bytes = [System.IO.File]::ReadAllBytes($path)
                [System.IO.File]::Delete($path)
                $markers[$path] = $bytes
            } catch {
                Write-ScheduleError "Could not remove the install marker ${path}: $($_.Exception.Message)"
                $script:exitCode = 1
            }
        }
    }
    if ($targets -ccontains $own) { Remove-CronJobsTask $own }

    $stays = $false
    foreach ($name in $targets) {
        $timer = Get-CronJobsTimer $name
        if ($timer.State -eq 'absent') { continue }
        $stays = $true
        if ($timer.State -eq 'unknown') { Write-ScheduleError $timer.Reason } else { "LEFTOVER=${scheduler}:$name" }
    }
    if (-not $stays) { return }
    $script:exitCode = 1
    foreach ($path in $markers.Keys) {
        try { [System.IO.File]::WriteAllBytes($path, $markers[$path]) } catch {
            Write-ScheduleError "Could not write back the install marker ${path}: $($_.Exception.Message)"
        }
    }
}

# Read-ScheduleOption <words> <allowed> - option -> value; an ArgumentException for anything the command does not take.
function Read-ScheduleOption([string[]]$Words, [string[]]$Allowed) {
    $options = @{}
    for ($i = 0; $i -lt $Words.Count; $i += 2) {
        $key = $Words[$i]
        if ($Allowed -cnotcontains $key) { throw [System.ArgumentException]::new("unknown argument '$key'") }
        if ($options.ContainsKey($key)) { throw [System.ArgumentException]::new("$key is given twice") }
        if ($i + 1 -ge $Words.Count -or -not $Words[$i + 1] -or $Words[$i + 1].StartsWith('--')) {
            throw [System.ArgumentException]::new("$key needs a value")
        }
        $options[$key] = $Words[$i + 1]
    }
    $names = @($taskNames.Keys)
    foreach ($key in '--name', '--timer') {
        if ($options.ContainsKey($key) -and $names -cnotcontains $options[$key]) {
            throw [System.ArgumentException]::new("$key '$($options[$key])' is not one of: $($names -join ', ')")
        }
    }
    if ($options.ContainsKey('--keep')) {
        $keepable = @($names | ForEach-Object { "${scheduler}:$_" })
        if ($keepable -cnotcontains $options['--keep']) {
            throw [System.ArgumentException]::new("--keep '$($options['--keep'])' is not one of: $($keepable -join ', ')")
        }
    }
    if ($options.ContainsKey('--times')) {
        foreach ($time in $options['--times'].Split(';')) {
            if ($time -notmatch '^([01]?[0-9]|2[0-3]):[0-5][0-9]\z') {
                throw [System.ArgumentException]::new("--times '$($options['--times'])' is not H:MM or H:MM;H:MM")
            }
        }
    }
    $options
}

function Invoke-CronJobsSchedule([string[]]$Words) {
    $command = if ($Words.Count -gt 0) { $Words[0] } else { '' }
    $rest = @($Words | Select-Object -Skip 1)
    switch -CaseSensitive ($command) {
        'list' {
            Read-ScheduleOption $rest @() | Out-Null
            Invoke-ScheduleList
        }
        'register' {
            $options = Read-ScheduleOption $rest @('--name', '--times', '--node', '--bash', '--timer')
            foreach ($key in '--name', '--times') {
                if (-not $options.ContainsKey($key)) { throw [System.ArgumentException]::new("register needs $key") }
            }
            Invoke-ScheduleRegister $options
        }
        'release' { Invoke-ScheduleRelease (Read-ScheduleOption $rest @('--keep', '--timer')) }
        default { throw [System.ArgumentException]::new("the command is list, register or release, not '$command'") }
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    $exitCode = 1
    try {
        Invoke-CronJobsSchedule @($args)
    } catch [System.ArgumentException] {
        Write-ScheduleError "cron-jobs-schedule: $($_.Exception.Message)"
        $exitCode = 2
    } catch {
        Write-ScheduleError $_.Exception.Message
        $exitCode = 1
    }
    exit $exitCode
}
