# Tests: profile-snippet.ps1, bin/get-config-var.ps1
# Tags: profile-snippet, session-sync, toggle, pwsh-required, scope:common, subprocess
# Tests for the codes function in profile-snippet.ps1
# Verifies that codes uses Start-Process (not Start-Job) for terminal independence
# Pattern A split: each Describe below keeps its setup here and dot-sources its Contexts
# from tests/install/main-profile-codes/ during discovery.

BeforeDiscovery {
    $script:CanRunSubprocessTests = (
        $IsWindows -and
        (Get-Command pwsh -ErrorAction SilentlyContinue) -and
        (Get-Command git  -ErrorAction SilentlyContinue)
    )
}

BeforeAll {
    $AgentsDir = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
    $ProfileScript = Join-Path $AgentsDir "profile-snippet.ps1"
    $script:ProfileContent = Get-Content $ProfileScript -Raw
    $LaunchScript = Join-Path $AgentsDir "bin\codes-launch.ps1"
    $script:LaunchContent = Get-Content $LaunchScript -Raw
}

Describe "codes function (profile-snippet.ps1)" -Tag 'target:profile-snippet.ps1' {
    . (Join-Path $PSScriptRoot 'main-profile-codes' 'static-launch.ps1')
}

# ---------------------------------------------------------------------------
# SESSION_SYNC gate: pwsh half of the contract in
# tests/fix-1225-profile-snippet-guards/session-sync-gate.sh (CPR-ORTH twin;
# value domain mirrors TC13-TC21 there). Gates only the two automatic call
# sites (startup auto-fetch, codes() auto-push); fail-safe OFF; manual CLI is
# NOT gated (tests/bin/main-session-sync.Tests.ps1). TL3 gap (real profile load,
# real VS Code/git/pwsh, PS5.1 vs pwsh7): see tests/install/main-profile-codes-subprocess.Tests.ps1
# and bin/check-verification-gate.sh (pwsh-required).
# ---------------------------------------------------------------------------
Describe "SESSION_SYNC gate (profile-snippet.ps1)" -Tag 'target:profile-snippet.ps1' -Skip:(-not (Get-Command git -ErrorAction SilentlyContinue)) {
    BeforeAll {
        # Build a throwaway copy of the agents tree. profile-snippet.ps1 pins
        # $env:AGENTS_MAIN_ROOT to $PSScriptRoot, so the only way to keep the
        # gate reading a controlled config is to run a copy of the snippet.
        # No .env is written: hooks/lib/load-env.js short-circuits on
        # AGENTS_MAIN_ROOT and a missing .env is a silent no-op, which leaves
        # the process environment as the single SESSION_SYNC source.
        function New-MirrorSandbox {
            param([switch]$WithSessionRepo, [switch]$NoopConfigVar, [switch]$WithRepairStub, [switch]$FailingRepairStub)

            $root   = Join-Path $env:TEMP "profile-gate-$(Get-Random)"
            $mirror = Join-Path $root "agents"
            $sbHome = Join-Path $root "home"
            $noNode = Join-Path $root "nonode"

            foreach ($d in @(
                (Join-Path $mirror "bin"),
                (Join-Path $mirror "hooks"),
                (Join-Path $mirror "install\win"),
                (Join-Path $sbHome ".claude"),
                $noNode)) {
                New-Item -ItemType Directory -Path $d -Force | Out-Null
            }

            Copy-Item (Join-Path $AgentsDir "profile-snippet.ps1") (Join-Path $mirror "profile-snippet.ps1")
            Copy-Item (Join-Path $AgentsDir "bin\get-config-var.ps1") (Join-Path $mirror "bin\get-config-var.ps1")
            Copy-Item (Join-Path $AgentsDir "bin\codes-launch.ps1") (Join-Path $mirror "bin\codes-launch.ps1")
            foreach ($sub in "hooks\lib", "hooks\workflow-state") { Copy-Item (Join-Path $AgentsDir $sub) (Join-Path $mirror $sub) -Recurse -Force }  # config-flag.js requires ../workflow-state/plan-step-table
            if ($NoopConfigVar) {
                # Models a zero-byte/truncated get-config-var.ps1: the call
                # site does `& $_getCfg ...` and this stub returns without
                # setting $LASTEXITCODE and without throwing, so any stale
                # value left over from an earlier command survives the call
                # untouched — exactly the M1 vulnerability scenario.
                Set-Content -Path (Join-Path $mirror "bin\get-config-var.ps1") `
                    -Value '# no-op stub: intentionally does not set $LASTEXITCODE'
            }

            # Recording stubs. Under Mock Start-Process these are never actually
            # executed; they exist so an implementation that probes for them
            # (Test-Path guards) sees the same shape as a real install.
            Set-Content -Path (Join-Path $mirror "bin\session-sync.ps1") -Value @(
                '$callFile = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) "session-sync.calls"'
                'Add-Content -Path $callFile -Value ("was-called " + ($args -join " "))')
            Set-Content -Path (Join-Path $mirror "bin\wait-vscode-window.ps1") -Value '# no-op stub'
            Set-Content -Path (Join-Path $mirror "install\win\dotfileslink.ps1") -Value '# no-op stub'

            # A `node` that always fails, used to model an unreadable config.
            Set-Content -Path (Join-Path $noNode "node.cmd") -Value @(
                '@echo off', 'echo node: simulated failure 1>&2', 'exit /b 127')

            if ($WithSessionRepo) {
                New-Item -ItemType Directory -Path (Join-Path $sbHome ".claude\projects\.git") -Force | Out-Null
            }

            $repairCalls = Join-Path $root "repair.calls"
            if ($WithRepairStub -or $FailingRepairStub) {
                $repairCallsJs = $repairCalls -replace '\\', '/'
                # Extensionless file: `node <path>` loads it directly, same shape
                # as the real bin/vscode-cc-repair directory entrypoint.
                $exitLine = if ($FailingRepairStub) { "process.exit(1);" } else { "" }
                Set-Content -Path (Join-Path $mirror "bin\vscode-cc-repair") -Value @(
                    "const fs = require('fs');"
                    "fs.appendFileSync('$repairCallsJs', 'was-called ' + process.argv.slice(2).join(' ') + `"``n`");"
                    $exitLine)
            }

            @{ Root = $root; Mirror = $mirror; Home = $sbHome; NoNode = $noNode; RepairCalls = $repairCalls }
        }

        # Dot-source the mirrored snippet with $HOME pointed at the sandbox.
        # $HOME is ReadOnly+AllScope in Windows PowerShell, so it cannot be
        # shadowed in a child scope — it has to be overridden globally, and
        # AfterEach restores the saved value.
        function Invoke-MirrorProfile {
            param(
                [Parameter(Mandatory)]$Sandbox,
                [switch]$InvokeCodes,
                [string[]]$CodesArgs,
                [switch]$NoCodesArgs
            )
            Set-Variable -Name HOME -Value $Sandbox.Home -Scope Global -Force
            . (Join-Path $Sandbox.Mirror "profile-snippet.ps1")
            if ($InvokeCodes) {
                if ($NoCodesArgs) { codes }
                elseif ($CodesArgs) { codes @CodesArgs }
                else { codes $Sandbox.Home }
            }
        }

        function Test-StartupFetchRan {
            foreach ($c in $global:StartProcessCalls) {
                if ($c.FilePath -eq 'git' -and (($c.ArgumentList -join ' ') -match 'fetch')) { return $true }
            }
            # Second signal: an implementation that swaps the launch mechanism
            # but keeps the banner still counts as "the automatic path ran".
            foreach ($l in $global:HostLines) {
                if ($l -match 'git fetch Claude session sync') { return $true }
            }
            return $false
        }

        function Get-CodesLaunchArgs {
            foreach ($c in $global:StartProcessCalls) {
                $joined = $c.ArgumentList -join ' '
                if ($joined -match 'code\.cmd') { return $joined }
            }
            return $null
        }

        function Test-CodesPushWired {
            $joined = Get-CodesLaunchArgs
            return ($null -ne $joined -and $joined -match 'session-sync\.ps1')
        }
    }

    BeforeEach {
        $script:SavedSessionSync   = $env:SESSION_SYNC
        $script:SavedAgentsMainRoot     = $env:AGENTS_MAIN_ROOT
        $script:SavedPath          = $env:PATH
        $script:SavedHome          = $HOME
        $script:SavedHomeOptions   = (Get-Variable HOME).Options
        $global:StartProcessCalls  = [System.Collections.ArrayList]::new()
        $global:HostLines          = [System.Collections.ArrayList]::new()
        $script:Sandbox = $null; $script:SavedClaudeCode = $env:CLAUDECODE; Remove-Item Env:CLAUDECODE -ErrorAction SilentlyContinue  # inherited CLAUDECODE + redirected output trips the snippet's CC-shell skip
        Mock Start-Process {
            [void]$global:StartProcessCalls.Add([pscustomobject]@{
                FilePath     = $FilePath
                ArgumentList = @($ArgumentList)
            })
            # Stand-in process object: WaitForExit() succeeds and ExitCode is
            # non-zero so the snippet never falls through to a real git merge.
            [pscustomobject]@{ ExitCode = 1 } |
                Add-Member -MemberType ScriptMethod -Name WaitForExit -Value { param($ms) $true } -PassThru |
                Add-Member -MemberType ScriptMethod -Name Kill -Value { } -PassThru
        }
        Mock Write-Host { [void]$global:HostLines.Add(($Object -join ' ')) }
    }

    AfterEach {
        if ($null -eq $script:SavedSessionSync) { Remove-Item Env:SESSION_SYNC -ErrorAction SilentlyContinue } else { $env:SESSION_SYNC = $script:SavedSessionSync }
        if ($null -eq $script:SavedAgentsMainRoot) { Remove-Item Env:AGENTS_MAIN_ROOT -ErrorAction SilentlyContinue } else { $env:AGENTS_MAIN_ROOT = $script:SavedAgentsMainRoot }
        if ($null -ne $script:SavedClaudeCode) { $env:CLAUDECODE = $script:SavedClaudeCode }
        $env:PATH = $script:SavedPath
        Set-Variable -Name HOME -Value $script:SavedHome -Scope Global -Force `
            -Option $script:SavedHomeOptions
        if ($script:Sandbox) {
            Remove-Item -Recurse -Force $script:Sandbox.Root -ErrorAction SilentlyContinue
        }
    }

    . (Join-Path $PSScriptRoot 'main-profile-codes' 'gate-matrix.ps1')
    . (Join-Path $PSScriptRoot 'main-profile-codes' 'gate-security.ps1')
}

# Real-child-process twin of the codes() auto-push Context above: no Start-Process mock, the
# launched command string really runs. Helpers: tests/lib/profile-codes-subprocess-common.ps1.
Describe "SESSION_SYNC gate on codes() auto-push in a real child process" -Tag 'target:profile-snippet.ps1' -Skip:(-not $script:CanRunSubprocessTests) {
    BeforeAll {
        $script:AgentsDir = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
        . (Join-Path $PSScriptRoot "..\lib\profile-codes-subprocess-common.ps1")
    }

    BeforeEach { Save-SubprocTestEnv }
    AfterEach { Restore-SubprocTestEnv }

    . (Join-Path $PSScriptRoot 'main-profile-codes' 'subprocess-push.ps1')
}
