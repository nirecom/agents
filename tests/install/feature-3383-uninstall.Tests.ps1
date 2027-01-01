# Tests: uninstall.ps1, install/uninstall-leftovers.txt
# Tags: TL2, scope:issue-specific, pwsh-required, installer, uninstall, scheduler, cron-jobs, install-marker
# Serial: several cases compare wall-clock time with -WaitSeconds
# #3383: write the mark, drop the requests, wait for the owner of change.lock, release, look again. The POSIX mirror
# is feature-3383-uninstall.sh. The two `lock` cases with a live owner use a real sleeping process.
# TL3 gap (what this test does NOT catch): the real Task Scheduler, and a real registering process that races it.
# Closest-to-action mitigation: run uninstall.ps1 on a Windows host, then install.ps1 again,
# checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: installer.

BeforeAll {
    . (Join-Path $PSScriptRoot '..' 'lib' 'harness.ps1')
    Enter-HarnessIsolation
    . (Join-Path $PSScriptRoot 'feature-3383-cron-jobs-schedule' 'fake-scheduler.ps1')
    . (Join-Path $PSScriptRoot 'feature-3383-cron-jobs-schedule' 'sandbox.ps1')
    Reset-CronFake
    Install-CronFakeCommand
    $script:Checkout = (Resolve-Path (Join-Path $PSScriptRoot '..' '..')).Path
    Enter-CronSandbox (Join-Path ([System.IO.Path]::GetTempPath()) ('uninst3383-' + [guid]::NewGuid().ToString('N')))
    $script:Box = $global:CronSandbox
    $script:Script = Join-Path $script:Box.Tree 'uninstall.ps1'
    # Kept, not thrown, so that every case below fails with the reason.
    $script:TreeError = ''
    try { New-CronSandboxTree $script:Checkout $script:Box.Tree -Uninstall } catch { $script:TreeError = "$_" }
    $script:Lock = Get-CronSandboxPcFile 'change.lock'
    $script:Mark = Get-CronSandboxPcFile 'uninstalled.json'

    # Invoke-Uninstall [seconds] - the default wait is far above what any case that must not wait takes.
    function script:Invoke-Uninstall([int]$Wait = 60) { Invoke-CronScript $script:Script @{ WaitSeconds = $Wait } }
    function script:Get-Task { @($global:CronFake.Tasks.Keys | Where-Object { $_ -ne 'other-task' }) }
    function script:New-LockText([int]$Id, [string]$Token = 't1') {
        "{`"pid`":$Id,`"start_ms`":$($script:StartMs),`"uptime_ms`":1000,`"token`":`"$Token`",`"at`":`"2026-01-02T03:04:05.000Z`"}"
    }
    # Start-Owner <seconds> - a live process to own the lock; stopped in AfterEach.
    function script:Start-Owner([int]$Seconds) {
        $psi = [System.Diagnostics.ProcessStartInfo]::new((Join-Path $env:SystemRoot 'System32' 'ping.exe'), "-n $($Seconds + 1) 127.0.0.1")
        $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true; $psi.RedirectStandardOutput = $true
        $p = [System.Diagnostics.Process]::Start($psi)
        $script:Owners.Add($p)
        $script:StartMs = ([DateTimeOffset]$p.StartTime).ToUnixTimeMilliseconds()
        $p
    }
    # Start-Later <seconds> <script> [args] - changes a file from another thread while uninstall waits.
    function script:Start-Later([double]$Seconds, [scriptblock]$Do, [object[]]$With) {
        $ps = [powershell]::Create()
        $null = $ps.AddScript("param(`$s, `$w) Start-Sleep -Milliseconds (`$s * 1000); & { $Do } @w").AddArgument($Seconds).AddArgument($With)
        $script:Laters.Add(@{ Ps = $ps; Async = $ps.BeginInvoke() })
    }
}
AfterAll {
    if (Get-Command Exit-CronSandbox -ErrorAction Ignore) { Exit-CronSandbox }
    if (Get-Command Uninstall-CronFake -ErrorAction Ignore) { Uninstall-CronFake }
    Exit-HarnessIsolation
}

Describe 'uninstall.ps1' -Tag 'target:uninstall.ps1' {
    BeforeEach {
        $script:Owners = [System.Collections.Generic.List[object]]::new()
        $script:Laters = [System.Collections.Generic.List[object]]::new()
        $script:StartMs = 1
        if ($script:TreeError) { throw $script:TreeError }
        Reset-CronFake
        Enable-CronFakeMock
        Reset-CronSandbox
        Add-CronFakeTask 'other-task' -Times '09:30'
        Add-CronFakeTask 'agents-cron-jobs' -Times '03:00', '15:00'
        Add-CronFakeTask 'agents-nightly-jobs' -State 'Disabled'
        Add-CronFakeTask 'audit-test-debt' -TriggerEnabled $false
    }
    AfterEach {
        foreach ($l in $script:Laters) { $l.Ps.Stop(); $l.Ps.Dispose() }
        foreach ($p in $script:Owners) { if (-not $p.HasExited) { $p.Kill() }; $p.Dispose() }
        if (-not $script:TreeError) {
            $global:CronFake.Faults | Should -BeNullOrEmpty
            $global:CronFake.Tasks.Contains('other-task') | Should -BeTrue -Because 'a task of someone else is never touched'
            Test-Path -LiteralPath $script:Box.ToolLog | Should -BeFalse -Because 'uninstall needs no node and no child shell'
        }
    }

    It 'without node: every timer (disabled ones too), marker and request goes, and the mark is written' {
        foreach ($p in Get-CronSandboxMarker) { Write-CronSandboxFile $p '{"v":1}' }
        foreach ($f in '1767323045000-aa.json', '1767323045001-bb.pending.json') { Write-CronSandboxFile (Get-CronSandboxPcFile "requests/$f") '{"v":1,"op":"init"}' }
        $r = Invoke-Uninstall
        $r.Code | Should -Be 0 -Because $r.Text
        Get-Task | Should -BeNullOrEmpty
        foreach ($p in Get-CronSandboxMarker) { Test-Path -LiteralPath $p | Should -BeFalse -Because $p }
        @(Get-ChildItem -LiteralPath (Get-CronSandboxPcFile 'requests') -Filter '*.json' -ErrorAction SilentlyContinue) | Should -BeNullOrEmpty
        $raw = [System.IO.File]::ReadAllText($script:Mark)
        ($raw | ConvertFrom-Json).v | Should -Be 1
        # ConvertFrom-Json turns the date into a [datetime], so the text is checked.
        $raw | Should -Match '"at"\s*:\s*"\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)"'
        $r.Seconds | Should -BeLessThan 30 -Because 'no lock means no wait'
    }

    It 'the mark is there and the requests are gone before the first timer is removed' {
        Write-CronSandboxFile (Get-CronSandboxPcFile 'requests/1-a.json') '{"v":1}'
        $global:CronFake.Seen = $null
        $global:CronFake.OnUnregister = {
            if (-not $global:CronFake.Seen) {
                $global:CronFake.Seen = "mark=$(Test-Path -LiteralPath (Get-CronSandboxPcFile 'uninstalled.json')) request=$(Test-Path -LiteralPath (Get-CronSandboxPcFile 'requests/1-a.json'))"
            }
        }
        (Invoke-Uninstall).Code | Should -Be 0
        $global:CronFake.Seen | Should -Be 'mark=True request=False'
    }

    It 'a second run succeeds as well' {
        (Invoke-Uninstall).Code | Should -Be 0
        $r = Invoke-Uninstall
        $r.Code | Should -Be 0 -Because $r.Text
    }

    It 'the lock owner ends within the wait: exit 0, and nothing is removed before that' {
        $owner = Start-Owner 3
        Write-CronSandboxFile $script:Lock (New-LockText $owner.Id)
        $global:CronFake.Owner = $owner
        $global:CronFake.Early = $false
        $global:CronFake.OnUnregister = { if (-not $global:CronFake.Owner.HasExited) { $global:CronFake.Early = $true } }
        $r = Invoke-Uninstall
        $r.Code | Should -Be 0 -Because $r.Text
        $global:CronFake.Early | Should -BeFalse
        $r.Seconds | Should -BeLessThan 40 -Because 'the wait ends with the owner, not at its limit'
        Get-Task | Should -BeNullOrEmpty
    }

    It 'without -WaitSeconds, the default wait lets a live lock owner end first: exit 0' {
        $owner = Start-Owner 110
        Write-CronSandboxFile $script:Lock (New-LockText $owner.Id)
        $global:CronFake.Owner = $owner
        $global:CronFake.Alive = [System.Collections.Generic.List[bool]]::new()
        $global:CronFake.OnUnregister = { $global:CronFake.Alive.Add(-not $global:CronFake.Owner.HasExited) }
        # The owner lives until a while after the mark, so it is alive when the wait starts, however slow this PC is.
        Start-Later 0 { param($mark, $id) while (-not [System.IO.File]::Exists($mark)) { Start-Sleep -Milliseconds 50 }; Start-Sleep -Seconds 3; Stop-Process -Id $id -Force } @($script:Mark, $owner.Id)
        $r = Invoke-CronScript $script:Script
        $r.Code | Should -Be 0 -Because $r.Text
        $global:CronFake.Alive | Should -Not -BeNullOrEmpty
        $global:CronFake.Alive | Should -Not -Contain $true -Because 'no timer is removed while the owner lives'
        Get-Task | Should -BeNullOrEmpty
    }

    It 'the lock owner is already dead: no wait' {
        $owner = Start-Owner 60
        $id = $owner.Id
        $owner.Kill(); $owner.WaitForExit()
        Write-CronSandboxFile $script:Lock (New-LockText $id)
        $r = Invoke-Uninstall
        $r.Code | Should -Be 0 -Because $r.Text
        $r.Seconds | Should -BeLessThan 30
    }

    It 'the lock owner does not end: the timers go all the same, exit 1, and the user is told to run it again' {
        $owner = Start-Owner 60
        $text = New-LockText $owner.Id
        Write-CronSandboxFile $script:Lock $text
        $r = Invoke-Uninstall 2
        $r.Code | Should -Be 1 -Because $r.Text
        $r.Text | Should -Match '(?i)uninstall.*again|again.*uninstall'
        $r.Seconds | Should -BeGreaterThan 1.5
        $r.Seconds | Should -BeLessThan 30
        Get-Task | Should -BeNullOrEmpty
        $owner.HasExited | Should -BeFalse -Because 'the owner is waited for, not stopped'
        [System.IO.File]::ReadAllText($script:Lock) | Should -BeExactly $text
    }

    It 'another owner takes the lock during the wait: goes on at once, exit 0' {
        $owner = Start-Owner 90
        Write-CronSandboxFile $script:Lock (New-LockText $owner.Id 't1')
        Start-Later 1 { param($p, $t) [System.IO.File]::WriteAllText($p, $t) } @($script:Lock, (New-LockText $owner.Id 't2'))
        $r = Invoke-Uninstall
        $r.Code | Should -Be 0 -Because $r.Text
        $r.Seconds | Should -BeLessThan 40
    }

    It 'the lock goes away during the wait: exit 0' {
        $owner = Start-Owner 90
        Write-CronSandboxFile $script:Lock (New-LockText $owner.Id)
        Start-Later 1 { param($p) [System.IO.File]::Delete($p) } @($script:Lock)
        $r = Invoke-Uninstall
        $r.Code | Should -Be 0 -Because $r.Text
        $r.Seconds | Should -BeLessThan 40
    }

    It 'a broken lock that stays (<case>): the timers go, exit 1, and the user is told to run it again' -ForEach @(
        @{ case = 'cut off'; text = '{"pid":12' }
        @{ case = 'empty'; text = '' }
        @{ case = 'no pid'; text = '{"token":"t1"}' }
    ) {
        Write-CronSandboxFile $script:Lock $text
        $r = Invoke-Uninstall 2
        $r.Code | Should -Be 1 -Because $r.Text
        $r.Text | Should -Match '(?i)uninstall.*again|again.*uninstall'
        Get-Task | Should -BeNullOrEmpty
        [System.IO.File]::ReadAllText($script:Lock) | Should -BeExactly $text -Because 'a lock that cannot be read is not taken'
    }

    It 'a broken lock that goes away during the wait: exit 0' {
        Write-CronSandboxFile $script:Lock '{"pid":12'
        Start-Later 1 { param($p) [System.IO.File]::Delete($p) } @($script:Lock)
        $r = Invoke-Uninstall
        $r.Code | Should -Be 0 -Because $r.Text
        $r.Seconds | Should -BeLessThan 40
    }

    It 'a runner at work is neither waited for nor stopped' {
        $runner = Start-Owner 90
        $lock = Get-CronSandboxPcFile 'runner.lock'
        Write-CronSandboxFile $lock (New-LockText $runner.Id)
        $r = Invoke-Uninstall
        $r.Code | Should -Be 0 -Because $r.Text
        $r.Seconds | Should -BeLessThan 40
        $runner.HasExited | Should -BeFalse
        Test-Path -LiteralPath $lock | Should -BeTrue
        Get-Task | Should -BeNullOrEmpty
    }

    . (Join-Path $PSScriptRoot 'feature-3383-uninstall' 'leftover-timers.ps1')

    It 'a mark that cannot be written is not a success' {
        # A file where the directory has to be.
        Write-CronSandboxFile (Join-Path $script:Box.Home '.agents' 'cron-jobs') 'x'
        (Invoke-Uninstall 2).Code | Should -Not -Be 0
    }

    It 'the PC the shared record names (<case>): /pm-promote is <shown>, and the record copy stays' -ForEach @(
        @{ case = 'this PC'; pc = 'pc-own'; own = '{"v":1,"id":"pc-own"}'; shown = 'shown' }
        @{ case = 'another PC'; pc = 'pc-far'; own = '{"v":1,"id":"pc-own"}'; shown = 'not shown' }
        @{ case = 'this PC has no identifier'; pc = 'pc-far'; own = $null; shown = 'not shown' }
        @{ case = 'an empty record'; pc = $null; own = '{"v":1,"id":"pc-own"}'; shown = 'not shown' }
        @{ case = 'a broken record copy'; pc = 'broken'; own = '{"v":1,"id":"pc-own"}'; shown = 'not shown' }
    ) {
        $text = switch ($pc) {
            'broken' { '{"v":1,' }
            { -not $_ } { '{"v":1,"repo":"o/r","state":"empty","record":null,"read_at":"2026-01-02T03:04:05Z"}' }
            default { "{`"v`":1,`"repo`":`"o/r`",`"state`":`"record`",`"record`":{`"v`":1,`"pc`":`"$pc`",`"pm`":`"p1`",`"at`":`"2026-01-02T03:04:05Z`"},`"read_at`":`"2026-01-02T03:04:05Z`"}" }
        }
        $file = Get-CronSandboxPcFile 'last-read.json'
        Write-CronSandboxFile $file $text
        if ($own) { Write-CronSandboxFile (Get-CronSandboxPcFile 'pc-identifier.json') $own }
        $r = Invoke-Uninstall
        $r.Code | Should -Be 0 -Because $r.Text
        ($r.Text -match '/pm-promote') | Should -Be ($shown -eq 'shown') -Because $r.Text
        [System.IO.File]::ReadAllText($file) | Should -BeExactly $text
    }

    It 'dot-sourced, it defines its functions and does nothing' {
        $r = Invoke-CronScript (& {
                $f = Join-Path $script:Box.Tree 'load.ps1'
                Set-Content -LiteralPath $f -Value ". '$($script:Script.Replace("'", "''"))'"
                $f
            })
        $r.Code | Should -Be 0 -Because $r.Text
        Test-Path -LiteralPath $script:Mark | Should -BeFalse
        $global:CronFake.Calls | Should -BeNullOrEmpty
    }

    It 'shows every line of the leftovers list' {
        $r = Invoke-Uninstall
        $r.Code | Should -Be 0 -Because $r.Text
        $list = @(Get-Content -LiteralPath (Join-Path $script:Checkout 'install' 'uninstall-leftovers.txt') | Where-Object { $_ -match '^[^#].*\|' })
        $list | Should -Not -BeNullOrEmpty
        foreach ($line in $list) {
            foreach ($part in $line.Split('|')) { $r.Text.Contains($part.Trim()) | Should -BeTrue -Because "the output shows [$($part.Trim())]" }
        }
    }
}

Describe 'uninstall-leftovers.txt' -Tag 'target:install/uninstall-leftovers.txt' {
    BeforeAll {
        $script:List = Join-Path $script:Checkout 'install' 'uninstall-leftovers.txt'
        $script:Rows = @(if (Test-Path -LiteralPath $script:List) {
                Get-Content -LiteralPath $script:List | Where-Object { $_.Trim() -and $_ -notmatch '^\s*#' } | ForEach-Object { , @($_.Split('|').Trim()) }
            })
        $script:Installer = Get-Content -LiteralPath (Join-Path $script:Checkout 'install.ps1') -Raw
    }
    BeforeEach { Test-Path -LiteralPath $script:List | Should -BeTrue -Because "not implemented: $script:List" }

    It 'every line is "step | what stays | how to remove it", none of them empty' {
        $script:Rows | Should -Not -BeNullOrEmpty
        foreach ($row in $script:Rows) {
            $row | Should -HaveCount 3 -Because ($row -join ' | ')
            $row | Should -Not -Contain '' -Because ($row -join ' | ')
        }
    }

    It 'every step of install.ps1 has a line' {
        $steps = @([regex]::Matches($script:Installer, '(?m)^\s*(?:Invoke-InstallStep|\$script:FailedSteps\s*\+=)\s+"([^"]+)"') | ForEach-Object { $_.Groups[1].Value } | Select-Object -Unique)
        $steps.Count | Should -BeGreaterThan 15 -Because 'the pattern still finds the steps'
        $steps | Should -Contain 'Recording the session environment'
        $known = @($script:Rows | ForEach-Object { $_[0] })
        @($steps | Where-Object { $known -cnotcontains $_ }) | Should -BeNullOrEmpty -Because 'each of these steps is missing from the list'
    }
}
