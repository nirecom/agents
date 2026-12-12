# Fragment of tests/install/feature-3228-nightly-jobs-schedule.Tests.ps1 (Pattern A split): dot-sourced inside its
# Describe 'nightly-jobs-schedule' during discovery, so these Contexts use that file's BeforeAll / BeforeEach mocks
# (the in-memory task table $global:SchedTest3228, Invoke-Sched3228, $script:Old / $script:New). No case markers here.

# #2488 (detail plan, installer step): Resolve-NightlyBash runs `bin/nightly-jobs --resolve-bash` right after node
# resolves and before any task is touched; the action's -Argument becomes `"<cli>" --bash "<bash>"`.
# -Uninstall never resolves bash.
Context 'bash resolution (#2488)' {
    It 'the action Argument passes --bash with the quoted NIGHTLY_JOBS_BASH path' {
        $r = Invoke-Sched3228
        $r.Failed | Should -BeFalse -Because $r.Text
        $want = ('--bash "' + $env:NIGHTLY_JOBS_BASH + '"').Replace('\', '/').ToLowerInvariant()
        $actions = @($global:SchedTest3228.Actions | ForEach-Object { $_.Replace('\', '/').ToLowerInvariant() })
        $actions | Should -HaveCount 1
        $actions[0].Contains($want) | Should -BeTrue -Because "the action is [$($actions[0])], want [$want]"
    }

    It 'an unresolvable NIGHTLY_JOBS_BASH fails before touching any task' {
        $global:SchedTest3228.Tasks[$script:Old] = [pscustomobject]@{ TaskName = $script:Old }
        $env:NIGHTLY_JOBS_BASH = Join-Path $TestDrive 'no-such-bash.exe'
        $r = Invoke-Sched3228
        $r.Failed | Should -BeTrue -Because 'no bash could be resolved'
        $r.Text | Should -Match 'NIGHTLY_JOBS_BASH'
        Should -Invoke Unregister-ScheduledTask -Scope It -Times 0 -Exactly
        Should -Invoke Register-ScheduledTask -Scope It -Times 0 -Exactly
        $global:SchedTest3228.Tasks.ContainsKey($script:Old) | Should -BeTrue -Because 'the old task is removed only after bash resolves'
        $global:SchedTest3228.Tasks.ContainsKey($script:New) | Should -BeFalse
    }

    It '-Uninstall with an unresolvable NIGHTLY_JOBS_BASH still removes the tasks' {
        $global:SchedTest3228.Tasks[$script:New] = [pscustomobject]@{ TaskName = $script:New }
        $global:SchedTest3228.Tasks[$script:Old] = [pscustomobject]@{ TaskName = $script:Old }
        $env:NIGHTLY_JOBS_BASH = Join-Path $TestDrive 'no-such-bash.exe'
        $r = Invoke-Sched3228 -Uninstall
        $r.Failed | Should -BeFalse -Because $r.Text
        $global:SchedTest3228.Tasks.Count | Should -Be 0
    }
}

# #3228 p3-11: a relative NIGHTLY_JOBS_NODE is refused with "NIGHTLY_JOBS_NODE '<v>' is not an absolute path." and a
# way out (an absolute path, or unset it), before the existence check; no task is touched and no marker is written.
Context 'relative NIGHTLY_JOBS_NODE (#3228 p3-11)' {
    It 'a relative NIGHTLY_JOBS_NODE that resolves to a real node from the current location is still refused first' {
        $global:SchedTest3228.Tasks[$script:Old] = [pscustomobject]@{ TaskName = $script:Old }
        $rel = Join-Path $TestDrive 'rel'
        New-Item -ItemType Directory -Path $rel -Force | Out-Null
        $leaf = Split-Path -Leaf $script:RealNode
        try { New-Item -ItemType HardLink -Path (Join-Path $rel $leaf) -Target $script:RealNode -ErrorAction Stop | Out-Null }
        catch { Copy-Item -LiteralPath $script:RealNode -Destination (Join-Path $rel $leaf) }
        $value = Join-Path 'rel' $leaf
        $env:NIGHTLY_JOBS_NODE = $value
        Push-Location -LiteralPath $TestDrive
        try { $r = Invoke-Sched3228 } finally { Pop-Location }
        $r.Failed | Should -BeTrue -Because 'a relative NIGHTLY_JOBS_NODE is refused'
        $r.Text | Should -Match ([regex]::Escape("NIGHTLY_JOBS_NODE '$value' is not an absolute path."))
        $r.Text | Should -Match 'absolute path'
        $r.Text | Should -Match '[Uu]nset'
        $r.Text | Should -Not -Match 'does not (exist|run)' -Because 'the absolute-path check comes before the existence check'
        Should -Invoke Unregister-ScheduledTask -Scope It -Times 0 -Exactly
        Should -Invoke Register-ScheduledTask -Scope It -Times 0 -Exactly
        $global:SchedTest3228.Tasks.ContainsKey($script:Old) | Should -BeTrue
        $global:SchedTest3228.Tasks.ContainsKey($script:New) | Should -BeFalse
        Test-Path -LiteralPath (Join-Path $env:AGENTS_STATE_DIR 'logs' 'nightly-install.json') | Should -BeFalse
    }

    It 'a bare node name is relative too and gets the same message' {
        $env:NIGHTLY_JOBS_NODE = 'node'
        $r = Invoke-Sched3228
        $r.Failed | Should -BeTrue
        $r.Text | Should -Match ([regex]::Escape("NIGHTLY_JOBS_NODE 'node' is not an absolute path."))
        Should -Invoke Register-ScheduledTask -Scope It -Times 0 -Exactly
    }

    It 'an absolute NIGHTLY_JOBS_NODE is not refused by the check (counterpart)' {
        $r = Invoke-Sched3228
        $r.Failed | Should -BeFalse -Because $r.Text
        $r.Text | Should -Not -Match 'is not an absolute path'
        @($global:SchedTest3228.Tasks.Keys) | Should -Be @($script:New)
    }
}
