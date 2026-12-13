# Tests: profile-snippet.ps1, bin/get-config-var.ps1
# Tags: profile-snippet, session-sync, toggle, pwsh-required, subprocess, scope:common
#
# Real-process companion to tests/install/main-profile-codes.Tests.ps1 (which mocks
# Start-Process): a real child pwsh and real git repos, so fetch and merge are observed
# as side effects. The codes() auto-push half lives in main-profile-codes.Tests.ps1
# (fragment main-profile-codes/subprocess-push.ps1).
#
# TL3 gap (real .env/$PROFILE load, real VS Code/session-sync.ps1, PS5.1 host):
# see bin/check-verification-gate.sh category pwsh-required.

BeforeDiscovery {
    $script:CanRunSubprocessTests = (
        $IsWindows -and
        (Get-Command pwsh -ErrorAction SilentlyContinue) -and
        (Get-Command git  -ErrorAction SilentlyContinue)
    )
}

Describe "SESSION_SYNC gate in a real child process (profile-snippet.ps1)" -Skip:(-not $script:CanRunSubprocessTests) {
    BeforeAll {
        $script:AgentsDir = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
        . (Join-Path $PSScriptRoot "..\lib\profile-codes-subprocess-common.ps1")
    }

    BeforeEach { Save-SubprocTestEnv }
    AfterEach { Restore-SubprocTestEnv }

    Context "Startup auto-fetch against a real repository" {
        # Same value domain as the bash side (TC16d-TC16i in
        # tests/fix-1225-profile-snippet-guards/session-sync-gate.sh) — the two
        # snippets are symmetric members of one class (CPR-ORTH).
        It "SESSION_SYNC=<label> -> fetch and merge <expectText> (<why>)" -ForEach @(
            @{ label = 'off';           value = 'off';   brokenNode = $false; expect = $false; expectText = 'do not run'; why = 'explicit off' }
            @{ label = '(unset)';       value = $null;   brokenNode = $false; expect = $false; expectText = 'do not run'; why = 'shipped default is off' }
            @{ label = 'maybe+nonode';  value = 'maybe'; brokenNode = $true;  expect = $false; expectText = 'do not run'; why = 'unreadable config, fail-safe off' }
            @{ label = 'maybe';         value = 'maybe'; brokenNode = $false; expect = $false; expectText = 'do not run'; why = 'unrecognized value, fail-safe off' }
            @{ label = 'on';            value = 'on';    brokenNode = $false; expect = $true;  expectText = 'both run';   why = 'explicit on' }
            @{ label = 'ON';            value = 'ON';    brokenNode = $false; expect = $true;  expectText = 'both run';   why = 'value match is case-insensitive' }
        ) {
            $script:Sandbox = New-RealSandbox -WithGitRepo
            if ($null -eq $value) { Remove-Item Env:SESSION_SYNC -ErrorAction SilentlyContinue }
            else { $env:SESSION_SYNC = $value }
            $env:PATH = if ($brokenNode) { "$($script:Sandbox.NoNode);$($script:Sandbox.Stubs);$env:PATH" }
                        else { "$($script:Sandbox.Stubs);$env:PATH" }

            $result = Invoke-ChildProfile -Sandbox $script:Sandbox

            # bin/session-sync-engine (#2934) fetches with --no-write-fetch-head into
            # refs/remotes/origin/main and integrates in a detached child, so the fetch
            # signal is that ref reaching the remote tip; the integration commits a sync
            # commit on top, so the merge signal is the remote tip becoming an ancestor of HEAD.
            $o = (git -C $script:Sandbox.Projects rev-parse 'refs/remotes/origin/main' 2>$null)
            $fetched = ($null -ne $o -and "$o".Trim() -eq $script:Sandbox.RemoteHead)
            $isMerged = { git -C $script:Sandbox.Projects merge-base --is-ancestor $script:Sandbox.RemoteHead HEAD 2>$null; $LASTEXITCODE -eq 0 }
            $merged  = & $isMerged
            if ($expect) {
                # Poll only on the ON rows; the detached integration lands in about a second.
                $deadline = (Get-Date).AddSeconds(8)
                while (-not $merged -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 200; $merged = & $isMerged }
            }

            $fetched | Should -Be $expect -Because "$why — git fetch must run only on an explicit, readable on. Child output: $($result.Output)"
            $merged  | Should -Be $expect -Because "$why — the integration must not be reached when the gate is off. Child output: $($result.Output)"
        }

        It "gate OFF leaves the rest of the profile working" {
            # Orthogonality: the toggle gates the fetch, never the snippet. The
            # codes function must still be defined after an OFF load.
            $script:Sandbox = New-RealSandbox -WithGitRepo
            $env:SESSION_SYNC = 'off'
            $env:PATH = "$($script:Sandbox.Stubs);$env:PATH"

            $driverProbe = Join-Path $script:Sandbox.Root "probe.ps1"
            Set-Content -Path $driverProbe -Value @(
                "Set-Variable -Name HOME -Value '$($script:Sandbox.Home)' -Scope Global -Force"
                ". '$($script:Sandbox.Mirror)\profile-snippet.ps1'"
                'if (Get-Command codes -CommandType Function -ErrorAction SilentlyContinue) { "codes-defined" }')
            $out = pwsh -NoProfile -NonInteractive -File $driverProbe 2>&1 | Out-String

            $out | Should -Match 'codes-defined' `
                -Because "an off toggle must not stop the snippet from defining codes()"
        }
    }
}
