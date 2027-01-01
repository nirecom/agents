# Fragment of feature-3228-cron-jobs-schedule.Tests.ps1: dot-sourced inside its Describe during discovery, so this
# Context uses that file's BeforeAll helpers and BeforeEach mocks.

Context 'release' {
    BeforeEach {
        Add-CronFakeTask 'agents-cron-jobs' -Times '03:00', '15:00'
        Add-CronFakeTask 'agents-nightly-jobs'
        Add-CronFakeTask 'audit-test-debt' -State 'Disabled'
        $script:Markers = Add-Marker
    }

    It 'removes every task, disabled ones too, and the four markers; a second run succeeds as well' {
        foreach ($i in 1, 2) {
            $r = Invoke-Schedule release
            $r.Code | Should -Be 0 -Because $r.Text
            $r.Text | Should -Not -MatchExactly 'LEFTOVER='
            Get-Task | Should -BeNullOrEmpty
            Assert-NoMarker
        }
    }

    It '--keep leaves that task and every marker' {
        $r = Invoke-Schedule release --keep 'task-scheduler:cron-jobs'
        $r.Code | Should -Be 0 -Because $r.Text
        Get-Task | Should -Be @('agents-cron-jobs')
        Assert-Marker $script:Markers
    }

    It '--timer <name> goes last, after the markers' -ForEach @(
        @{ name = 'cron-jobs'; real = 'agents-cron-jobs' }
        @{ name = 'nightly-jobs'; real = 'agents-nightly-jobs' }
        @{ name = 'audit-test-debt'; real = 'audit-test-debt' }
    ) {
        $global:CronFake.Seen = @{}
        $global:CronFake.OnUnregister = {
            param($n)
            if (-not $global:CronFake.Seen.Contains($n)) { $global:CronFake.Seen[$n] = @(Get-CronSandboxMarker | Where-Object { Test-Path -LiteralPath $_ }).Count }
        }
        $r = Invoke-Schedule release --timer $name
        $r.Code | Should -Be 0 -Because $r.Text
        @(Get-Call 'unregister')[-1] | Should -Be "unregister $real"
        foreach ($n in $global:CronFake.Seen.Keys) {
            $global:CronFake.Seen[$n] | Should -Be $(if ($n -eq $real) { 0 } else { 4 }) -Because "the markers go between the other tasks and $real, seen at $n"
        }
    }

    It '--keep and --timer together: the caller goes last and the markers stay' {
        $r = Invoke-Schedule release --keep 'task-scheduler:cron-jobs' --timer audit-test-debt
        $r.Code | Should -Be 0 -Because $r.Text
        Get-Call 'unregister' | Should -Be @('unregister agents-nightly-jobs', 'unregister audit-test-debt')
        Assert-Marker $script:Markers
    }

    It 'the last look decides: a removal that failed but left nothing is a success' {
        $global:CronFake.Unregister['agents-nightly-jobs'] = 'throw-but-gone'
        $r = Invoke-Schedule release
        $r.Code | Should -Be 0 -Because $r.Text
        Assert-NoMarker
    }

    It 'the last look decides: <case> is a leftover, exit 1, and the markers are written back' -ForEach @(
        @{ case = 'a refused removal'; mode = 'refuse' }
        @{ case = 'a removal that said yes and did nothing'; mode = 'silent-stay' }
    ) {
        $global:CronFake.Unregister['agents-cron-jobs'] = $mode
        $r = Invoke-Schedule release
        $r.Code | Should -Be 1 -Because $r.Text
        @($r.Lines | Where-Object { $_ -clike 'LEFTOVER=*' }) | Should -Be @('LEFTOVER=task-scheduler:cron-jobs')
        Get-Task | Should -Be @('agents-cron-jobs') -Because 'one failure does not stop the other removals'
        Assert-Marker $script:Markers
    }

    It 'the caller''s own task stays: exit 1 and the markers are written back' {
        $global:CronFake.Unregister['agents-nightly-jobs'] = 'refuse'
        $r = Invoke-Schedule release --timer nightly-jobs
        $r.Code | Should -Be 1 -Because $r.Text
        @($r.Lines | Where-Object { $_ -clike 'LEFTOVER=*' }) | Should -Be @('LEFTOVER=task-scheduler:nightly-jobs')
        Assert-Marker $script:Markers
    }

    It 'a marker that was never there is not made up when a task stays' {
        $gone = @($script:Markers.Keys)[0]
        Remove-Item -LiteralPath $gone
        $script:Markers.Remove($gone)
        $global:CronFake.Unregister['agents-cron-jobs'] = 'refuse'
        (Invoke-Schedule release).Code | Should -Be 1
        Test-Path -LiteralPath $gone | Should -BeFalse
        Assert-Marker $script:Markers
    }

    It 'a scheduler that cannot be asked: every name is tried all the same, exit 1' {
        $global:CronFake.QueryFails = $true
        $r = Invoke-Schedule release
        $r.Code | Should -Be 1 -Because $r.Text
        @(Get-Call 'unregister' | Sort-Object -Unique) |
            Should -Be @('unregister agents-cron-jobs', 'unregister agents-nightly-jobs', 'unregister audit-test-debt')
    }

    It 'nothing registered: exit 0, and a stale marker still goes' {
        foreach ($n in 'agents-cron-jobs', 'agents-nightly-jobs', 'audit-test-debt') { $global:CronFake.Tasks.Remove($n) }
        $r = Invoke-Schedule release
        $r.Code | Should -Be 0 -Because $r.Text
        Assert-NoMarker
    }
}
