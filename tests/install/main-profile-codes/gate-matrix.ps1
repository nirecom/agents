# Fragment of tests/install/main-profile-codes.Tests.ps1 (Pattern A split): dot-sourced inside its
# Describe 'SESSION_SYNC gate (profile-snippet.ps1)' during discovery, so these Contexts use that
# Describe's BeforeAll helpers (New-MirrorSandbox, Invoke-MirrorProfile, ...) and its BeforeEach
# Start-Process / Write-Host mocks. No case markers here.

    Context "Startup auto-fetch" {
        # Table-driven over the whole value domain: shipped default (unset),
        # both recognized values, a case variant, an unrecognized value, and an
        # unreadable config. Only an explicit, readable `on` may let it run.
        It "SESSION_SYNC=<label> -> auto-fetch <expectText> (<why>)" -ForEach @(
            @{ label = 'off';         value = 'off';   brokenNode = $false; expect = $false; expectText = 'stays silent'; why = 'explicit off' }
            @{ label = '(unset)';     value = $null;   brokenNode = $false; expect = $false; expectText = 'stays silent'; why = 'shipped default is off' }
            @{ label = 'maybe+nonode'; value = 'maybe'; brokenNode = $true;  expect = $false; expectText = 'stays silent'; why = 'unreadable config, fail-safe off' }
            @{ label = 'maybe';       value = 'maybe'; brokenNode = $false; expect = $false; expectText = 'stays silent'; why = 'unrecognized value, fail-safe off' }
            @{ label = 'on';          value = 'on';    brokenNode = $false; expect = $true;  expectText = 'runs';         why = 'explicit on' }
            @{ label = 'ON';          value = 'ON';    brokenNode = $false; expect = $true;  expectText = 'runs';         why = 'value match is case-insensitive' }
        ) {
            $script:Sandbox = New-MirrorSandbox -WithSessionRepo
            if ($null -eq $value) {
                Remove-Item Env:SESSION_SYNC -ErrorAction SilentlyContinue
            } else { $env:SESSION_SYNC = $value }
            if ($brokenNode) { $env:PATH = "$($script:Sandbox.NoNode);$env:PATH" }

            Invoke-MirrorProfile -Sandbox $script:Sandbox

            Test-StartupFetchRan | Should -Be $expect -Because $why
        }
    }

    Context "codes() auto-push" {
        # Same six rows as the startup-fetch matrix above. The two call sites are
        # symmetric members of one class (CPR-ORTH): a value that must not start the
        # fetch must not start the push either, so neither matrix may be the
        # shorter one — an unrecognized value with a *working* resolver and the
        # upper-case spelling are exactly where the two paths could diverge.
        It "SESSION_SYNC=<label> -> codes() push <expectText> (<why>)" -ForEach @(
            @{ label = 'off';          value = 'off';   brokenNode = $false; expect = $false; expectText = 'stays silent'; why = 'explicit off' }
            @{ label = '(unset)';      value = $null;   brokenNode = $false; expect = $false; expectText = 'stays silent'; why = 'shipped default is off' }
            @{ label = 'maybe+nonode'; value = 'maybe'; brokenNode = $true;  expect = $false; expectText = 'stays silent'; why = 'unreadable config, fail-safe off' }
            @{ label = 'maybe';        value = 'maybe'; brokenNode = $false; expect = $false; expectText = 'stays silent'; why = 'unrecognized value with a working resolver, fail-safe off' }
            @{ label = 'on';           value = 'on';    brokenNode = $false; expect = $true;  expectText = 'runs';         why = 'explicit on' }
            @{ label = 'ON';           value = 'ON';    brokenNode = $false; expect = $true;  expectText = 'runs';         why = 'value match is case-insensitive' }
        ) {
            $script:Sandbox = New-MirrorSandbox
            if ($null -eq $value) {
                Remove-Item Env:SESSION_SYNC -ErrorAction SilentlyContinue
            } else { $env:SESSION_SYNC = $value }
            if ($brokenNode) { $env:PATH = "$($script:Sandbox.NoNode);$env:PATH" }

            Invoke-MirrorProfile -Sandbox $script:Sandbox -InvokeCodes

            Test-CodesPushWired | Should -Be $expect -Because $why
        }

        It "gate ON preserves the codes() push invocation (push -Quiet)" {
            # Guards against a gate rewrite that silently changes the arguments
            # the sync script is called with.
            $script:Sandbox = New-MirrorSandbox
            $env:SESSION_SYNC = 'on'

            Invoke-MirrorProfile -Sandbox $script:Sandbox -InvokeCodes

            $joined = Get-CodesLaunchArgs
            $joined | Should -Not -BeNullOrEmpty
            $joined | Should -Match "session-sync\.ps1'?\s+push" `
                -Because "the push subcommand must survive the gate"
            $joined | Should -Match '-Quiet' `
                -Because "the push must stay quiet in the background launch"
        }

        It "wait-vscode-window runs before the session-sync push in the constructed command (ordering)" {
            # C3: the existing static test only checks that both tokens are
            # present somewhere in the codes function body (regex presence),
            # which an implementation that fires the push before the wait
            # would still pass. This asserts the actual order of the two
            # sub-invocations inside the one constructed -Command string
            # handed to the mocked Start-Process.
            $script:Sandbox = New-MirrorSandbox
            $env:SESSION_SYNC = 'on'

            Invoke-MirrorProfile -Sandbox $script:Sandbox -InvokeCodes

            $joined = Get-CodesLaunchArgs
            $joined | Should -Not -BeNullOrEmpty

            $waitIdx = $joined.IndexOf('wait-vscode-window')
            $pushIdx = $joined.IndexOf('session-sync')
            $waitIdx | Should -BeGreaterThan -1 -Because "wait-vscode-window.ps1 must be invoked"
            $pushIdx | Should -BeGreaterThan -1 -Because "session-sync.ps1 push must be invoked"
            $waitIdx | Should -BeLessThan $pushIdx `
                -Because "the wait must genuinely precede the push in the constructed command, not merely both appear somewhere in it"
        }

        It "re-sourcing the snippet re-evaluates the gate" {
            # The snippet advertises itself as idempotent and safe to source
            # twice. A gate that caches its verdict in a script-scoped variable
            # would keep the first answer forever, so flipping the toggle
            # between two loads must change the outcome.
            $script:Sandbox = New-MirrorSandbox
            $env:SESSION_SYNC = 'off'
            Invoke-MirrorProfile -Sandbox $script:Sandbox -InvokeCodes
            Test-CodesPushWired | Should -BeFalse `
                -Because "the first load sees the toggle off"

            $global:StartProcessCalls.Clear()
            $env:SESSION_SYNC = 'on'
            Invoke-MirrorProfile -Sandbox $script:Sandbox -InvokeCodes
            Test-CodesPushWired | Should -BeTrue `
                -Because "the second load must re-read the toggle, not reuse a cached verdict"
        }

        It "gate OFF still defines codes() and still launches VS Code" {
            # Orthogonality: the toggle gates the sync side effect only, never
            # the codes command itself.
            $script:Sandbox = New-MirrorSandbox
            $env:SESSION_SYNC = 'off'

            Invoke-MirrorProfile -Sandbox $script:Sandbox -InvokeCodes

            $joined = Get-CodesLaunchArgs
            $joined | Should -Not -BeNullOrEmpty `
                -Because "codes must still launch VS Code when sync is off"
            $joined | Should -Match 'code\.cmd\s+--new-window'
            $joined | Should -Not -Match 'session-sync\.ps1'
        }
    }

    Context "vscode-cc-repair auto-repair (codes())" {
        # The extension-patch/prune tool is invoked synchronously in the parent
        # process before Start-Process launches code.cmd, so its call marker file
        # must exist by the time Invoke-MirrorProfile returns.
        It "invokes vscode-cc-repair with --prune-stub-sessions before launching VS Code" {
            $script:Sandbox = New-MirrorSandbox -WithRepairStub

            Invoke-MirrorProfile -Sandbox $script:Sandbox -InvokeCodes

            Test-Path $script:Sandbox.RepairCalls | Should -BeTrue `
                -Because "codes must invoke bin/vscode-cc-repair"
            Get-Content $script:Sandbox.RepairCalls -Raw | Should -Match '--prune-stub-sessions' `
                -Because "the prune pass must be requested"
            Get-CodesLaunchArgs | Should -Not -BeNullOrEmpty `
                -Because "the repair call must not prevent the VS Code launch"
        }

        It "still launches VS Code when bin/vscode-cc-repair is absent" {
            $script:Sandbox = New-MirrorSandbox

            { Invoke-MirrorProfile -Sandbox $script:Sandbox -InvokeCodes } | Should -Not -Throw `
                -Because "an absent repair tool must be a silent no-op"
            Get-CodesLaunchArgs | Should -Not -BeNullOrEmpty
        }

        It "still launches VS Code when vscode-cc-repair fails (best-effort)" {
            $script:Sandbox = New-MirrorSandbox -FailingRepairStub

            { Invoke-MirrorProfile -Sandbox $script:Sandbox -InvokeCodes } | Should -Not -Throw `
                -Because "a repair failure must never block the codes launch"
            Test-Path $script:Sandbox.RepairCalls | Should -BeTrue `
                -Because "sanity: the failing stub actually ran"
            Get-CodesLaunchArgs | Should -Not -BeNullOrEmpty
        }
    }
