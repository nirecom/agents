# Fragment of feature-3228-cron-jobs-schedule.Tests.ps1: dot-sourced inside its Describe during discovery, so this
# Context uses that file's BeforeAll helpers and BeforeEach mocks.
# The uninstalled mark is ~/.agents/cron-jobs/uninstalled.json; uninstall may write it at any point of a register.

Context 'the uninstalled mark' {
    It 'written before register (<case>): nothing is registered, exit 1' -ForEach @(
        @{ case = 'readable'; text = '{"v":1,"at":"2026-01-02T03:04:05.000Z"}' }
        @{ case = 'broken'; text = '{"v":1,' }
        @{ case = 'empty'; text = '' }
        @{ case = 'an unknown version'; text = '{"v":9}' }
    ) {
        Write-CronSandboxFile (Get-CronSandboxPcFile 'uninstalled.json') $text
        $r = Invoke-Register
        $r.Code | Should -Be 1 -Because $r.Text
        Get-Call 'register' | Should -BeNullOrEmpty
        [System.IO.File]::ReadAllText((Get-CronSandboxPcFile 'uninstalled.json')) | Should -BeExactly $text -Because 'only the installer takes the mark away'
    }

    It 'written while the scheduler registers (<case>): every timer and marker goes, exit 1' -ForEach @(
        @{ case = 'the call succeeds'; mode = 'ok' }
        @{ case = 'the call fails'; mode = 'throw' }
        @{ case = 'the task ends up disabled'; mode = 'disabled' }
    ) {
        Add-CronFakeTask 'agents-nightly-jobs'
        Add-Marker | Out-Null
        $global:CronFake.Register = $mode
        $global:CronFake.OnRegister = { Write-CronSandboxMark }
        $r = Invoke-Register
        $r.Code | Should -Be 1 -Because $r.Text
        Get-Call 'register' | Should -HaveCount 1
        Get-Task | Should -BeNullOrEmpty
        Assert-NoMarker
    }

    It 'with --timer, the caller''s task still goes last' {
        Add-CronFakeTask 'agents-nightly-jobs'
        $global:CronFake.OnRegister = { Write-CronSandboxMark }
        (Invoke-Register -More '--timer', 'nightly-jobs').Code | Should -Be 1
        Get-Task | Should -BeNullOrEmpty
        @(Get-Call 'unregister')[-1] | Should -Be 'unregister agents-nightly-jobs'
    }

    It 'a task that cannot be taken back is named' {
        $global:CronFake.Unregister['agents-cron-jobs'] = 'refuse'
        $global:CronFake.OnRegister = { Write-CronSandboxMark }
        $r = Invoke-Register
        $r.Code | Should -Be 1 -Because $r.Text
        $r.Lines | Should -Contain 'LEFTOVER=task-scheduler:cron-jobs'
    }

    It 'list and release work with the mark there, and leave it' {
        Write-CronSandboxMark
        Add-CronFakeTask 'agents-cron-jobs'
        (Read-List (Invoke-Schedule list)).Count | Should -Be 1
        (Invoke-Schedule release).Code | Should -Be 0
        Get-Task | Should -BeNullOrEmpty
        Test-Path -LiteralPath (Get-CronSandboxPcFile 'uninstalled.json') | Should -BeTrue
    }

    It 'the node that called register is killed: the script itself takes the timer back' {
        $dir = Join-Path $script:Box.Root 'child'
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        Set-Content -LiteralPath (Join-Path $dir 'tasks.txt') -Value 'agents-nightly-jobs'
        $tree = Join-Path $dir 'main checkout'
        New-CronSandboxTree $script:Checkout $tree -ChildDir $dir
        # A killed node takes its direct child along (libuv's kill-on-close job) and the store pwsh does not run without
        # a console, so node starts a .cmd and the script runs below it, outside that job.
        $js = Join-Path $dir 'caller.js'
        Set-Content -LiteralPath $js -Value @'
require("child_process").spawn(process.env.ComSpec, ["/d", "/c", ".\\call.cmd"], { cwd: __dirname, stdio: "ignore", windowsHide: true });
setTimeout(() => process.exit(1), 60000);
'@
        Set-Content -LiteralPath (Join-Path $dir 'call.cmd') -Value '@"%T_PWSH%" -NoProfile -NonInteractive -File "%T_SCRIPT%" register --name cron-jobs --times 3:00 --node "%T_NODE%" --bash "%T_BASH%" >out.txt 2>&1'
        # Wait-Until <seconds> <condition> - true once the condition holds.
        $wait = { param($Seconds, $Condition) $w = [Diagnostics.Stopwatch]::StartNew(); while (-not (& $Condition)) { if ($w.Elapsed.TotalSeconds -gt $Seconds) { return $false }; Start-Sleep -Milliseconds 50 }; $true }
        $psi = [System.Diagnostics.ProcessStartInfo]::new($script:Box.Node)
        $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
        $psi.ArgumentList.Add($js)
        $psi.Environment['ComSpec'] = Join-Path $env:SystemRoot 'System32' 'cmd.exe'
        $psi.Environment['USERPROFILE'] = $script:Box.Saved['USERPROFILE']   # see Start-CronFakeChild
        $psi.Environment['T_PWSH'] = (Get-Process -Id $PID).Path
        $psi.Environment['T_SCRIPT'] = Join-Path $tree 'install' 'win' 'cron-jobs-schedule.ps1'
        $psi.Environment['T_NODE'] = $script:Box.Node
        $psi.Environment['T_BASH'] = $script:Box.Bash
        $node = [System.Diagnostics.Process]::Start($psi)
        $child = $null
        try {
            $reached = & $wait 45 { Test-Path -LiteralPath (Join-Path $dir 'registering') }
            $reached | Should -BeTrue -Because "the script reaches the scheduler call; its output: $(Get-Content -LiteralPath (Join-Path $dir 'out.txt') -Raw -ErrorAction SilentlyContinue)"
            $child = [System.Diagnostics.Process]::GetProcessById([int](Get-Content -LiteralPath (Join-Path $dir 'pid')))
            $node.Kill()
            $node.WaitForExit(10000) | Should -BeTrue
            $child.WaitForExit(500) | Should -BeFalse -Because 'the script outlives its caller here'
            Write-CronSandboxMark
            Set-Content -LiteralPath (Join-Path $dir 'go') -Value ''
            $child.WaitForExit(45000) | Should -BeTrue
            $calls = @(Get-Content -LiteralPath (Join-Path $dir 'calls.txt'))
            $calls[0] | Should -Be 'register agents-cron-jobs'
            $calls | Should -Contain 'unregister agents-cron-jobs'
            $calls | Should -Contain 'unregister agents-nightly-jobs'
        } finally {
            foreach ($p in $node, $child) { if ($p -and -not $p.HasExited) { $p.Kill($true) } }
        }
    }
}
