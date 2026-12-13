# Tests: install/win/npm.ps1, install/lib/npm-engine-check.js
# Tags: installer, npm-update, scope:issue-specific, pwsh-required, TL2, test-lang-exception:e2e
# #3102: real npm.ps1 in a child pwsh -> real node + npm-engine-check.js; PATH-first stub npm supplies the range.
# Cases: range met -> npm install runs; range unmet -> skipped with a manual command; --pick selection; stale fnm multishell PATH entries (#3272). exit 0.
# TL3 gap: real npm/fnm, package-manager / non-writable prefix skips, a failing `npm install`, and the absence of the update notice.
# TL3 gap (#3272): a real fnm multishell dir and PATH; fnm / npm / codex are stubs, and install.ps1 itself is not run.
# Closest-to-action: bin/check-verification-gate.sh category: installer.

BeforeAll {
    . (Join-Path $PSScriptRoot '..' 'lib' 'harness.ps1')
    . (Join-Path $PSScriptRoot '..\lib\pester-process-helpers.ps1')
    $script:AgentsDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
    $script:NpmPs     = Join-Path $script:AgentsDir 'install\win\npm.ps1'

    # Run npm.ps1 with a stub npm that answers `root -g` / `prefix -g` with writable temp dirs
    # (<root>\npm exists, so the writability check passes) and `view` with $Range.
    function Invoke-NpmStep([string]$Label, [string]$Range) {
        $base   = Join-Path $TestDrive $Label
        $set    = New-InstallerStubSet -Base $base -Cli 'codex' -NoNpm
        $rootD  = Join-Path $base 'npm-root'
        $prefD  = Join-Path $base 'npm-prefix'
        New-Item -ItemType Directory -Path (Join-Path $rootD 'npm') -Force | Out-Null
        New-Item -ItemType Directory -Path (Join-Path $prefD 'bin') -Force | Out-Null
        if ($IsWindows) {
            # '>' in the range must be escaped (^>) or cmd turns it into a redirect.
            $rangeEsc = $Range -replace '>', '^>'
            New-CmdStub -Directory $set.Stub -Name 'npm' -Line @(
                '@echo off'
                "echo npm %* >> `"$($set.Log)`""
                'if "%1"=="root" goto root'
                'if "%1"=="prefix" goto prefix'
                'if "%1"=="view" goto view'
                'exit /b 0'
                ':root'
                "echo $rootD"
                'exit /b 0'
                ':prefix'
                "echo $prefD"
                'exit /b 0'
                ':view'
                "echo $rangeEsc"
                'exit /b 0'
            ) | Out-Null
        } else {
            New-ShStub -Directory $set.Stub -Name 'npm' -Line @(
                "echo `"npm `$@`" >> '$($set.Log)'"
                'case "$1" in'
                "  root) echo '$rootD' ;;"
                "  prefix) echo '$prefD' ;;"
                "  view) echo '$Range' ;;"
                'esac'
                'exit 0'
            ) | Out-Null
        }
        Invoke-StubbedInstaller -Installer $script:NpmPs -Set $set
    }

    # #3272: the shell starts on a stale fnm multishell entry (111_old, holds codex). npm.ps1 then
    # codex.ps1 run in one process, as install.ps1 runs them. With -Switch, `fnm env` moves to 222_new.
    # -Extra adds a second stale entry plus empty, bare and malformed entries ahead of them.
    # -FnmFails makes `fnm env` exit 1 with output that throws when evaluated.
    # -Twice runs npm.ps1 twice; each `fnm env` then adds a fresh entry shell<N> (N = 1, 2, ...).
    function Invoke-MultishellSteps([string]$Label, [switch]$Switch, [switch]$Extra, [switch]$FnmFails, [switch]$Twice) {
        $base = Join-Path $TestDrive $Label
        $old  = Join-Path $base 'fnm_multishells' '111_old'
        $new  = Join-Path $base 'fnm_multishells' '222_new'
        New-Item -ItemType Directory -Path $old, $new -Force | Out-Null
        $sep  = [IO.Path]::PathSeparator
        $fnm  = if ($Switch) { "`$env:FNM_MULTISHELL_PATH = `"$new`"; `$env:PATH = `"$new$sep`" + `$env:PATH" } else { '# noop' }
        if ($FnmFails) { $fnm = 'throw "fnm boom"' }
        if ($Twice) {
            $ms  = Join-Path $base 'fnm_multishells'
            $fnm = "`$env:FNM_TEST_SEQ = 1 + [int]`$env:FNM_TEST_SEQ; `$env:FNM_MULTISHELL_PATH = Join-Path `"$ms`" `"shell`$env:FNM_TEST_SEQ`"; `$env:PATH = `$env:FNM_MULTISHELL_PATH + `"$sep`" + `$env:PATH"
        }
        $set  = New-InstallerStubSet -Base $base -Cli 'claude' -FnmOutput $fnm -FnmExit ([int][bool]$FnmFails) -PrefixOut $new
        if ($IsWindows) {
            New-CmdStub -Directory $set.Stub -Name 'node' -Line @('@echo off', 'exit /b 0') | Out-Null
            New-CmdStub -Directory $old -Name 'codex' -Line @('@echo off', 'exit /b 0') | Out-Null
            $system = @(Join-Path $env:SystemRoot 'System32')
        } else {
            New-ShStub -Directory $set.Stub -Name 'node' -Line @('exit 0') | Out-Null
            New-ShStub -Directory $old -Name 'codex' -Line @('exit 0') | Out-Null
            $system = @('/usr/bin', '/bin')
        }
        $driver = Join-Path $base 'driver.ps1'
        $npmRuns = if ($Twice) { @("& '$($script:NpmPs)'", 'Write-Output "PATHMID=$env:PATH"', "& '$($script:NpmPs)'") } else { @("& '$($script:NpmPs)'") }
        Set-Content -LiteralPath $driver -Value (@('Write-Output "PATHBEFORE=$env:PATH"') + $npmRuns + @(
            'Write-Output "PATHAFTER=$env:PATH"'
            "& '$(Join-Path $script:AgentsDir 'install' 'win' 'codex.ps1')'"
        ))
        $older = Join-Path $base 'fnm_multishells' '000_older'
        $olderEntry = "$older$([IO.Path]::DirectorySeparatorChar)"
        $stale = if ($Extra) { New-Item -ItemType Directory -Path $older -Force | Out-Null; @('', 'C', '<>|bad', $old, $olderEntry) } else { @($old) }
        $path = @($set.Stub) + $stale + @((Split-Path -Parent (Get-Process -Id $PID).Path)) + $system -join $sep
        $r = Invoke-StubbedInstaller -Installer $driver -Set $set -Environment @{ PATH = $path; FNM_MULTISHELL_PATH = $old }
        # ANSI colour codes in a failure message would break Pester's XML report.
        $r.Output = $r.Output -replace '\x1b\[[0-9;]*m', ''
        $r | Add-Member -NotePropertyMembers @{ Old = $old; Older = $olderEntry; New = $new; Shells = (Join-Path $base 'fnm_multishells') } -PassThru
    }

    # The PATH the driver printed before and after npm.ps1, each as one string.
    function Get-PathLine($Result, [string]$Name) {
        $line = @(@($Result.Output -split "`r?`n") -like "$Name=*")[0]
        $line | Should -Not -BeNullOrEmpty -Because $Result.Output
        $line.Substring($Name.Length + 1)
    }
}

Describe 'compatible-node-runs-npm-install' -Tag 'target:install/win/npm.ps1' {
    It 'range satisfied -> npm install -g npm@latest is called, exit 0' {
        $r = Invoke-NpmStep 'ok' '>=1.0.0'
        $r.ExitCode | Should -Be 0 -Because $r.Output
        @($r.Calls | Where-Object { $_ -match '^npm install -g npm@latest' }).Count | Should -BeGreaterThan 0 -Because ($r.Calls -join "`n")
    }
}

Describe 'pick-highest-version-of-major-satisfying-range' -Tag 'target:install/lib/npm-engine-check.js' {
    It '--pick prints the highest satisfying version of the major, exit 1 when none' {
        $check = Join-Path $script:AgentsDir 'install\lib\npm-engine-check.js'
        $out = @('v24.14.0', 'v24.15.0', 'v25.0.0') | & node $check --pick '^22.22.2 || ^24.15.0 || >=26.0.0' 24
        $LASTEXITCODE | Should -Be 0
        ($out | Out-String).Trim() | Should -Be '24.15.0'
        $none = @('v24.14.0', 'v24.14.1') | & node $check --pick '^24.15.0' 24
        $LASTEXITCODE | Should -Be 1
        ($none | Out-String).Trim() | Should -Be ''
    }
}

Describe 'incompatible-node-skips-with-manual-command' -Tag 'target:install/lib/npm-engine-check.js' {
    It 'range not satisfied -> no npm install, warning carries the manual command, exit 0' {
        $r = Invoke-NpmStep 'skip' '>=999.0.0'
        $r.ExitCode | Should -Be 0 -Because $r.Output
        @($r.Calls | Where-Object { $_ -match '^npm install' }).Count | Should -Be 0 -Because ($r.Calls -join "`n")
        $r.Output | Should -Match 'npm install -g npm@latest'
    }
}

Describe 'stale-fnm-multishell-entry-leaves-path' -Tag 'target:install/win/npm.ps1' {
    It 'codex only in the old entry -> codex.ps1 installs into the new Node' {
        $r = Invoke-MultishellSteps 'stale' -Switch
        $r.ExitCode | Should -Be 0 -Because $r.Output
        $r.Output | Should -Not -Match 'not under the npm global prefix'
        $r.NpmInstalled | Should -BeTrue -Because ($r.Output + "`n" + ($r.Calls -join "`n"))
    }

    It 'drops every stale entry and keeps the others, empty and malformed included, in order' {
        $r = Invoke-MultishellSteps 'mixed' -Switch -Extra
        $r.ExitCode | Should -Be 0 -Because $r.Output
        $sep = [IO.Path]::PathSeparator
        $before = @((Get-PathLine $r 'PATHBEFORE') -split $sep)
        # Fixture check: the child really started with both stale entries and the empty one.
        $before | Should -Contain $r.Old
        $before | Should -Contain $r.Older
        $before | Should -Contain ''
        $expected = @($r.New) + @($before | Where-Object { $_ -ne $r.Old -and $_ -ne $r.Older })
        Get-PathLine $r 'PATHAFTER' | Should -BeExactly ($expected -join $sep)
    }

    It 'fnm env fails -> PATH is exactly what it was' {
        $r = Invoke-MultishellSteps 'fnmfail' -FnmFails
        $r.ExitCode | Should -Be 0 -Because $r.Output
        $r.Output | Should -Match 'fnm env failed' -Because 'the stub must really have failed'
        Get-PathLine $r 'PATHAFTER' | Should -BeExactly (Get-PathLine $r 'PATHBEFORE')
    }

    It 'FNM_MULTISHELL_PATH unchanged -> the entry stays on PATH' {
        $r = Invoke-MultishellSteps 'unchanged'
        $r.ExitCode | Should -Be 0 -Because $r.Output
        $before = Get-PathLine $r 'PATHBEFORE'
        $before.Contains($r.Old) | Should -BeTrue -Because $before
        Get-PathLine $r 'PATHAFTER' | Should -BeExactly $before
    }

    It 'npm.ps1 twice in one session, a new entry each time -> only the latest entry stays' {
        $r = Invoke-MultishellSteps 'twice' -Twice
        $r.ExitCode | Should -Be 0 -Because $r.Output
        $sep = [IO.Path]::PathSeparator
        $shell1 = Join-Path $r.Shells 'shell1'
        $shell2 = Join-Path $r.Shells 'shell2'
        # Fixture check: the first run really left shell1 on PATH for the second run to drop.
        @((Get-PathLine $r 'PATHMID') -split $sep) | Should -Contain $shell1
        $after = @((Get-PathLine $r 'PATHAFTER') -split $sep)
        $after | Should -Contain $shell2
        $after | Should -Not -Contain $shell1
        $after | Should -Not -Contain $r.Old
        @($after | Where-Object { $_ -like "*fnm_multishells*" }).Count | Should -Be 1 -Because ($after -join "`n")
    }
}
