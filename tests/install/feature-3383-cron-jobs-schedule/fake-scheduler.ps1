# In-memory Task Scheduler for the #3383 / #3228 Pester files; dot-source from BeforeAll, never run on its own.
# Safety: this PC may hold a live nightly task, so three layers keep every run away from it.
#   1. Install-CronFakeCommand shadows each ScheduledTasks command and schtasks with a function that throws.
#   2. Enable-CronFakeMock puts a Pester Mock over each shadow; only the Mock reaches the task table.
#   3. Copy-CronGuarded refuses a missing source or a way around 1 and 2, and writes a copy that throws before its
#      first statement unless the fake is active in its own process, so an escaped child shell fails too.
# Tests run the guarded copies only, never the checkout's scripts.

$global:CronFakeLib = $PSCommandPath
$global:CronFakeUsed = 'Get-ScheduledTask', 'Register-ScheduledTask', 'Unregister-ScheduledTask', 'New-ScheduledTask',
    'New-ScheduledTaskAction', 'New-ScheduledTaskTrigger', 'New-ScheduledTaskSettingsSet', 'New-ScheduledTaskPrincipal'
$global:CronFakeRefused = 'Set-ScheduledTask', 'Enable-ScheduledTask', 'Disable-ScheduledTask', 'Start-ScheduledTask',
    'Stop-ScheduledTask', 'Export-ScheduledTask', 'Get-ScheduledTaskInfo', 'Get-ClusteredScheduledTask', 'schtasks', 'schtasks.exe'

function global:Reset-CronFake {
    # Register: ok | throw | noop | disabled. Unregister: name -> refuse | throw-but-gone | silent-stay.
    $global:CronFake = @{ Tasks = [ordered]@{}; Calls = [System.Collections.Generic.List[string]]::new()
        Faults = [System.Collections.Generic.List[string]]::new(); Register = 'ok'; Unregister = @{}
        QueryFails = $false; OnRegister = $null; OnUnregister = $null; Direct = $false; Registered = $null }
}

function global:New-CronFakeTask([string]$Name, [string[]]$Times = @('03:00'), [string]$State = 'Ready',
    [bool[]]$TriggerEnabled = @(), [string]$Execute = 'C:\fixture\node.exe', [string]$Arguments = '"C:\fixture\bin\nightly-jobs"') {
    $triggers = @(for ($i = 0; $i -lt $Times.Count; $i++) {
            [pscustomobject]@{ StartBoundary = "2026-01-02T$($Times[$i]):00"; DaysInterval = 1
                Enabled = if ($i -lt $TriggerEnabled.Count) { $TriggerEnabled[$i] } else { $true } }
        })
    [pscustomobject]@{ TaskName = $Name; TaskPath = '\'; State = $State; Description = ''; Triggers = $triggers
        Actions = @([pscustomobject]@{ Execute = $Execute; Arguments = $Arguments; WorkingDirectory = '' })
        Settings = [pscustomobject]@{ Enabled = ($State -ne 'Disabled'); StartWhenAvailable = $true } }
}

function global:Add-CronFakeTask { $t = New-CronFakeTask @args; $global:CronFake.Tasks[$t.TaskName] = $t }

function global:New-CronFakeError([string]$Message, [string]$Category, [string]$Id) {
    [System.Management.Automation.ErrorRecord]::new([System.Exception]::new($Message), $Id, $Category, $null)
}

# Invoke-CronFake <command> <bound parameters> - one scheduler command over the task table. An error is thrown unless
# the caller bound a quieter -ErrorAction; then it is written, as the real commands do.
function global:Invoke-CronFake([string]$Command, $Bound) {
    $s = $global:CronFake
    $get = { param($n) if ($Bound.ContainsKey($n)) { $Bound[$n] } }
    $names = @(& $get 'TaskName') + @(@(& $get 'InputObject') | Where-Object { $_ -and $_.PSObject.Properties['TaskName'] } |
            ForEach-Object { $_.TaskName }) | Where-Object { $_ } | Select-Object -Unique
    $names = @($names)
    $raise = {
        param($record)
        $ea = [string](& $get 'ErrorAction')
        if ($ea -and $ea -ne 'Stop') { if ($ea -ne 'Ignore') { Write-Error -ErrorRecord $record -ErrorAction $ea } } else { throw $record }
    }
    $denied = New-CronFakeError 'Access is denied.' 'PermissionDenied' "HRESULT 0x80070005,$Command"
    switch ($Command) {
        'New-ScheduledTaskAction' {
            return [pscustomobject]@{ Execute = [string](& $get 'Execute'); Arguments = [string](& $get 'Argument')
                WorkingDirectory = [string](& $get 'WorkingDirectory') }
        }
        'New-ScheduledTaskTrigger' {
            if (-not (& $get 'Daily') -or -not (& $get 'At')) { $s.Faults.Add('a trigger that is not -Daily -At'); throw 'fake: a trigger needs -Daily -At' }
            return [pscustomobject]@{ StartBoundary = ([datetime](& $get 'At')).ToString('yyyy-MM-ddTHH:mm:sszzz'); DaysInterval = 1; Enabled = $true }
        }
        'New-ScheduledTaskSettingsSet' {
            return [pscustomobject]@{ Enabled = -not (& $get 'Disable'); StartWhenAvailable = [bool](& $get 'StartWhenAvailable') }
        }
        'New-ScheduledTaskPrincipal' { return [pscustomobject]@{ UserId = [string](& $get 'UserId') } }
        'New-ScheduledTask' {
            return [pscustomobject]@{ Actions = @(& $get 'Action'); Triggers = @(& $get 'Trigger'); Settings = & $get 'Settings' }
        }
        'Get-ScheduledTask' {
            if ($s.QueryFails) { & $raise $denied; return }
            if ($names.Count -eq 0) { return @($s.Tasks.Values) }
            foreach ($n in $names) {
                $hit = @($s.Tasks.Values | Where-Object { $_.TaskName -like $n })
                if ($hit.Count -gt 0) { $hit } elseif ($n -notmatch '[*?]') {
                    & $raise (New-CronFakeError "No MSFT_ScheduledTask objects found with property 'TaskName' equal to '$n'." 'ObjectNotFound' "CmdletizationQuery_NotFound_TaskName,$Command")
                }
            }
            return
        }
        'Register-ScheduledTask' {
            $n = [string]$names[0]
            $s.Calls.Add("register $n")
            if ($s.OnRegister) { & $s.OnRegister $n }
            if ($s.Register -eq 'throw') { & $raise $denied; return }
            if ($s.Tasks.Contains($n) -and -not (& $get 'Force')) { $s.Faults.Add("register over $n without -Force"); throw "Cannot create a file when that file already exists: $n" }
            if ($s.Register -eq 'noop') { return }
            $from = & $get 'InputObject'
            $task = New-CronFakeTask $n
            $task.Settings.StartWhenAvailable = $false   # as in Windows, unless the caller's -Settings turns it on
            $task.Triggers = if ($from) { @($from.Triggers) } else { @(& $get 'Trigger') }
            $task.Actions = if ($from) { @($from.Actions) } else { @(& $get 'Action') }
            $settings = if ($from) { $from.Settings } else { & $get 'Settings' }
            if ($settings) { $task.Settings = $settings }
            if ($s.Register -eq 'disabled') { $task.State = 'Disabled'; $task.Settings.Enabled = $false }
            $s.Tasks[$n] = $task
            $s.Registered = $task
            return $task
        }
        'Unregister-ScheduledTask' {
            if (-not $Bound.ContainsKey('Confirm') -or $Bound['Confirm']) { $s.Faults.Add('unregister without -Confirm:$false') }
            foreach ($n in $names) {
                $s.Calls.Add("unregister $n")
                if ($s.OnUnregister) { & $s.OnUnregister $n }
                $mode = [string]$s.Unregister[$n]
                if (-not $s.Tasks.Contains($n)) {
                    & $raise (New-CronFakeError "No MSFT_ScheduledTask objects found with property 'TaskName' equal to '$n'." 'ObjectNotFound' "CmdletizationQuery_NotFound_TaskName,$Command")
                    continue
                }
                if ($mode -notin 'refuse', 'silent-stay') { $s.Tasks.Remove($n) }
                if ($mode -in 'refuse', 'throw-but-gone') { & $raise $denied }
            }
            return
        }
    }
    $s.Faults.Add("unexpected command $Command")
    throw "fake: $Command is not part of the contract"
}

# Install-CronFakeCommand - shadows every command; a shadow answers only in a child process that set Direct.
function global:Install-CronFakeCommand {
    $common = '[Parameter(Position = 0, ValueFromPipelineByPropertyName)][string[]]$TaskName, [Parameter(ValueFromPipelineByPropertyName)][string[]]$TaskPath'
    $params = @{
        'Get-ScheduledTask' = $common
        'Unregister-ScheduledTask' = "$common, [Parameter(ValueFromPipeline)]`$InputObject"
        'Register-ScheduledTask' = "$common, `$InputObject, `$Action, `$Trigger, `$Settings, `$Principal, `$Description, `$User, `$RunLevel, [switch]`$Force"
        'New-ScheduledTask' = '$Action, $Trigger, $Settings, $Principal, $Description'
        'New-ScheduledTaskAction' = '$Execute, $Argument, $WorkingDirectory, $Id'
        'New-ScheduledTaskTrigger' = '[switch]$Daily, [switch]$Once, [switch]$AtLogOn, $At, $DaysInterval, $RandomDelay'
        'New-ScheduledTaskSettingsSet' = '[switch]$StartWhenAvailable, [switch]$Disable, [switch]$AllowStartIfOnBatteries, [switch]$DontStopIfGoingOnBatteries, $MultipleInstances, $ExecutionTimeLimit'
        'New-ScheduledTaskPrincipal' = '$UserId, $LogonType, $RunLevel'
    }
    foreach ($n in $global:CronFakeUsed + $global:CronFakeRefused) {
        $p = if ($params.ContainsKey($n)) { $params[$n] } else { '[Parameter(ValueFromRemainingArguments)]$Rest' }
        $body = "[CmdletBinding(SupportsShouldProcess)]param($p) process { if (-not `$global:CronFake.Direct) { throw 'fake: $n is not mocked' }; Invoke-CronFake '$n' `$PSBoundParameters }"
        Set-Item -Path "function:global:$n" -Value ([scriptblock]::Create($body))
    }
}

# Enable-CronFakeMock - call from BeforeEach, after Reset-CronFake.
function global:Enable-CronFakeMock {
    foreach ($n in $global:CronFakeUsed + $global:CronFakeRefused) {
        Mock -CommandName $n -MockWith ([scriptblock]::Create("Invoke-CronFake '$n' `$PesterBoundParameters"))
    }
}

function global:Uninstall-CronFake {
    foreach ($n in $global:CronFakeUsed + $global:CronFakeRefused) { Remove-Item -LiteralPath "function:global:$n" -ErrorAction SilentlyContinue }
    Get-ChildItem -Path function: | Where-Object { $_.Name -match '-Cron(Fake|Guarded|Sandbox|Script)' } | Remove-Item -ErrorAction SilentlyContinue
    Remove-Variable -Name CronFake, CronFakeUsed, CronFakeRefused, CronFakeLib -Scope Global -ErrorAction SilentlyContinue
}

# Assert-CronFakeActive - the guard's body: throws when a scheduler command would reach anything but the fake.
function global:Assert-CronFakeActive {
    foreach ($n in $global:CronFakeUsed + $global:CronFakeRefused) {
        $c = Get-Command -Name $n -ErrorAction Stop | Select-Object -First 1
        $mocked = $c.CommandType -eq 'Alias' -and "$($c.Definition)" -like 'PesterMock*'
        $direct = $global:CronFake.Direct -and $c.CommandType -eq 'Function' -and -not $c.Source
        if (-not $mocked -and -not $direct) { throw "fake: $n is not faked in this process ($($c.CommandType) $($c.Source))" }
    }
}

# Copy-CronGuarded <from> <to> [-ChildDir <dir>] - the only way a script under test gets into a runnable place. With
# -ChildDir the copy loads the fake itself, for a run through a real `pwsh -File`; <dir> carries its records.
function global:Copy-CronGuarded([string]$From, [string]$To, [string]$ChildDir = '') {
    if (-not (Test-Path -LiteralPath $From -PathType Leaf)) { throw "not implemented: $From" }
    $tokens = $null; $errors = $null
    $ast = [System.Management.Automation.Language.Parser]::ParseFile($From, [ref]$tokens, [ref]$errors)
    if ($errors) { throw "$From does not parse: $($errors[0].Message)" }
    $code = @($tokens | Where-Object { $_.Kind -ne 'Comment' } | ForEach-Object { $_.Text }) -join ' '
    if ($code -match '(?i)schtasks|ScheduledTasks\\|Schedule\.Service|Import-Module|GetFolderPath|Remove-Item\s+\S*function:') {
        throw "$From uses '$($Matches[0])', which leaves the fake scheduler or the fake home"
    }
    $q = { param($v) "'" + $v.Replace("'", "''") + "'" }
    $guard = if ($ChildDir) { ". $(& $q $global:CronFakeLib); Start-CronFakeChild $(& $q $ChildDir)" }
    else { "if (-not (Get-Variable -Name CronFake -Scope Global -ErrorAction Ignore)) { throw 'fake: not active in this process' }" }
    $at = if ($ast.ParamBlock) { $ast.ParamBlock.Extent.EndOffset } else { 0 }
    $text = [System.IO.File]::ReadAllText($From)
    New-Item -ItemType Directory -Path (Split-Path -Parent $To) -Force | Out-Null
    [System.IO.File]::WriteAllText($To, $text.Substring(0, $at) + "`n$guard; Assert-CronFakeActive`n" + $text.Substring($at))
}

# Start-CronFakeChild <dir> - Direct mode for a child process. tasks.txt lists the starting tasks, calls.txt records each
# change in order. Registering writes `pid`, then `registering`, and waits for `go` (30 s at most) before the task is added.
function global:Start-CronFakeChild([string]$Dir) {
    Reset-CronFake
    Install-CronFakeCommand
    $global:CronFake.Direct = $true
    $global:CronFake.ChildDir = $Dir
    # Windows does not start a store pwsh ("Access is denied") under the fake USERPROFILE, so the caller starts it with
    # the real one and it is replaced here, before the script under test runs. HOME is the fake one from the start.
    if (-not $env:HOME) { throw 'fake: no HOME for the child' }
    $env:USERPROFILE = $env:HOME
    Set-Variable -Name HOME -Value $env:USERPROFILE -Scope Global -Force
    (Get-PSProvider FileSystem).Home = $env:USERPROFILE
    foreach ($n in @(Get-Content -LiteralPath (Join-Path $Dir 'tasks.txt') -ErrorAction SilentlyContinue)) { Add-CronFakeTask $n }
    $global:CronFake.OnRegister = {
        param($n)
        $d = $global:CronFake.ChildDir
        Set-Content -LiteralPath (Join-Path $d 'pid') -Value $PID
        Set-Content -LiteralPath (Join-Path $d 'registering') -Value $n
        $until = [datetime]::UtcNow.AddSeconds(30)
        while (-not (Test-Path -LiteralPath (Join-Path $d 'go')) -and [datetime]::UtcNow -lt $until) { Start-Sleep -Milliseconds 50 }
        Add-Content -LiteralPath (Join-Path $d 'calls.txt') -Value "register $n"
    }
    $global:CronFake.OnUnregister = { param($n) Add-Content -LiteralPath (Join-Path $global:CronFake.ChildDir 'calls.txt') -Value "unregister $n" }
}
