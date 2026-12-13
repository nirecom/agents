# Fragment of tests/install/main-profile-codes.Tests.ps1 (Pattern A split): dot-sourced inside its
# Describe 'SESSION_SYNC gate on codes() auto-push in a real child process' during discovery, so these
# Contexts use that Describe's BeforeAll (tests/lib/profile-codes-subprocess-common.ps1) and its
# BeforeEach / AfterEach env save. No Start-Process mock: what the real child pwsh launches (editor,
# window wait, push) is observed through recording stubs on PATH. No case markers here.

    Context "codes() auto-push through real child processes" {
        It "SESSION_SYNC=<label> -> push <expectText> (<why>)" -ForEach @(
            @{ label = 'off';          value = 'off';   brokenNode = $false; expect = $false; expectText = 'does not run'; why = 'explicit off' }
            @{ label = '(unset)';      value = $null;   brokenNode = $false; expect = $false; expectText = 'does not run'; why = 'shipped default is off' }
            @{ label = 'maybe+nonode'; value = 'maybe'; brokenNode = $true;  expect = $false; expectText = 'does not run'; why = 'unreadable config, fail-safe off' }
            @{ label = 'maybe';        value = 'maybe'; brokenNode = $false; expect = $false; expectText = 'does not run'; why = 'unrecognized value, fail-safe off' }
            @{ label = 'on';           value = 'on';    brokenNode = $false; expect = $true;  expectText = 'runs';         why = 'explicit on' }
            @{ label = 'ON';           value = 'ON';    brokenNode = $false; expect = $true;  expectText = 'runs';         why = 'value match is case-insensitive' }
        ) {
            # No git repo in HOME, so the startup fetch is out of the picture and
            # the only observable left is what codes() launches.
            $script:Sandbox = New-RealSandbox
            if ($null -eq $value) { Remove-Item Env:SESSION_SYNC -ErrorAction SilentlyContinue }
            else { $env:SESSION_SYNC = $value }
            $env:PATH = if ($brokenNode) { "$($script:Sandbox.NoNode);$($script:Sandbox.Stubs);$env:PATH" }
                        else { "$($script:Sandbox.Stubs);$env:PATH" }

            $result = Invoke-ChildProfile -Sandbox $script:Sandbox -CodesTarget $script:Sandbox.Home

            # The editor launch is unconditional, so it is both an orthogonality
            # assertion and the synchronization point: once it has landed, the
            # push (next in the same command string) has had its chance to run.
            $codeCalls = Join-Path $script:Sandbox.Calls "code.calls"
            (Wait-ForCallFile -Path $codeCalls) | Should -BeTrue `
                -Because "codes() must launch VS Code whatever the toggle says. Child output: $($result.Output)"

            $syncCalls = Join-Path $script:Sandbox.Calls "sync.calls"
            if ($expect) {
                (Wait-ForCallFile -Path $syncCalls) | Should -BeTrue -Because $why
                (Get-Content $syncCalls -Raw) | Should -Match 'push' `
                    -Because "the launched command must reach session-sync.ps1 with the push subcommand"
                (Get-Content $syncCalls -Raw) | Should -Match '-Quiet' `
                    -Because "quoting must survive the -Command string: -Quiet has to arrive as its own argument"
            } else {
                # The push follows the editor launch in the same command string (two
                # stub script calls, well under a second on the ON rows), so a short
                # grace after code.calls is enough to tell "blocked" from "slow".
                Start-Sleep -Milliseconds 1500
                (Test-Path $syncCalls) | Should -BeFalse -Because $why
            }
        }

        It "the launched command string is executable, not merely well-formed" {
            # The mocked Contexts assert on -ArgumentList text. This one proves the
            # same string actually runs: all three stages of the chain (editor,
            # window wait, push) must record.
            $script:Sandbox = New-RealSandbox
            $env:SESSION_SYNC = 'on'
            $env:PATH = "$($script:Sandbox.Stubs);$env:PATH"

            $result = Invoke-ChildProfile -Sandbox $script:Sandbox -CodesTarget $script:Sandbox.Home

            foreach ($stage in @('code.calls', 'wait.calls', 'sync.calls')) {
                (Wait-ForCallFile -Path (Join-Path $script:Sandbox.Calls $stage)) | Should -BeTrue `
                    -Because "stage $stage of the codes() chain never executed. Child output: $($result.Output)"
            }
        }
    }
