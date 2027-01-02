# Fragment of tests/install/feature-3228-cron-jobs-schedule.Tests.ps1 (Pattern A split): dot-sourced inside its
# Describe 'cron-jobs-schedule' during discovery, so these Contexts use that file's BeforeAll / BeforeEach
# (the in-memory task table, Invoke-Register3228, $script:Old / $script:New). No case markers here.

# #2488: without --bash, `bin/cron-jobs resolve-bash` runs right after node resolves and before any task is touched.
# release never resolves bash.
Context 'bash resolution (#2488)' {
    It 'the action passes --bash with the CRON_JOBS_BASH path, its blank kept' {
        $r = Invoke-Register3228
        $r.Code | Should -Be 0 -Because $r.Text
        $script:Box.Bash | Should -Match ' ' -Because 'fixture'
        $line = @($global:CronFake.Registered.Actions)[0].Arguments.Replace('\', '/').ToLowerInvariant()
        $want = ('--bash "' + $script:Box.Bash + '"').Replace('\', '/').ToLowerInvariant()
        $line.Contains($want) | Should -BeTrue -Because "the action is [$line], want [$want]"
    }

    It 'an unresolvable CRON_JOBS_BASH fails before touching any task' {
        Add-CronFakeTask $script:Old
        $env:CRON_JOBS_BASH = Join-Path $script:Box.Root 'no-such-bash.exe'
        Assert-Untouched3228 (Invoke-Register3228) 'CRON_JOBS_BASH'
    }

    It 'release with an unresolvable CRON_JOBS_BASH still removes the tasks' {
        Add-CronFakeTask $script:New
        Add-CronFakeTask $script:Old
        $env:CRON_JOBS_BASH = Join-Path $script:Box.Root 'no-such-bash.exe'
        $r = Invoke-Sched3228 @('release')
        $r.Code | Should -Be 0 -Because $r.Text
        $global:CronFake.Tasks.Count | Should -Be 0
    }
}

# #3228 p3-11: a relative CRON_JOBS_NODE is refused with "CRON_JOBS_NODE '<v>' is not an absolute path." and a way out
# (an absolute path, or unset it), before the existence check; no task is touched.
Context 'relative CRON_JOBS_NODE (#3228 p3-11)' {
    It 'one that resolves to a real node from the current location is still refused first' {
        Add-CronFakeTask $script:Old
        Add-Node3228 (Join-Path $script:Box.Root 'rel') | Out-Null
        $value = Join-Path 'rel' 'node.exe'
        $env:CRON_JOBS_NODE = $value
        Push-Location -LiteralPath $script:Box.Root
        try { $r = Invoke-Register3228 } finally { Pop-Location }
        Assert-Untouched3228 $r ([regex]::Escape("CRON_JOBS_NODE '$value' is not an absolute path."))
        $r.Text | Should -Match '[Uu]nset'
        $r.Text | Should -Not -Match 'does not (exist|run)' -Because 'the absolute-path check comes before the existence check'
    }

    It 'a bare node name is relative too and gets the same message' {
        Add-CronFakeTask $script:Old
        $env:CRON_JOBS_NODE = 'node'
        Assert-Untouched3228 (Invoke-Register3228) ([regex]::Escape("CRON_JOBS_NODE 'node' is not an absolute path."))
    }

    It 'an absolute CRON_JOBS_NODE is not refused by the check (counterpart)' {
        $r = Invoke-Register3228
        $r.Code | Should -Be 0 -Because $r.Text
        $r.Text | Should -Not -Match 'is not an absolute path'
        @($global:CronFake.Tasks.Keys) | Should -Be @($script:New)
    }
}
