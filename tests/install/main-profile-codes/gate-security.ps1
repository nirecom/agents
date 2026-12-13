# Fragment of tests/install/main-profile-codes.Tests.ps1 (Pattern A split): dot-sourced inside its
# Describe 'SESSION_SYNC gate (profile-snippet.ps1)' during discovery, so these Contexts use that
# Describe's BeforeAll helpers (New-MirrorSandbox, Invoke-MirrorProfile, ...) and its BeforeEach
# Start-Process / Write-Host mocks. No case markers here.

    Context "Command-string injection (security)" {
        It "an attack payload with a single quote and a statement separator stays inside one properly-escaped quoted token" {
            # C1: the static regression test only checks that a `_codesQuote`
            # token exists somewhere in the source, which would still pass if
            # `_codesQuote` protected only one interpolation site while $args
            # or $name leaked in raw elsewhere. This drives an actual attack
            # payload through `codes` and inspects the real constructed
            # -Command string handed to the mocked Start-Process.
            $script:Sandbox = New-MirrorSandbox
            $payload = "test'; malicious-marker #"

            Invoke-MirrorProfile -Sandbox $script:Sandbox -InvokeCodes `
                -CodesArgs @($script:Sandbox.Home, $payload)

            $joined = Get-CodesLaunchArgs
            $joined | Should -Not -BeNullOrEmpty

            # Positive: the payload must appear exactly as `_codesQuote` would
            # produce it — wrapped in single quotes with every embedded quote
            # doubled — not interpolated raw.
            $expectedQuoted = "'" + ($payload -replace "'", "''") + "'"
            $expectedQuotedPattern = [regex]::Escape($expectedQuoted)
            $joined | Should -Match $expectedQuotedPattern `
                -Because "the payload must be wrapped in single quotes with every embedded ' doubled, not interpolated raw"

            # Negative: a bare (undoubled) quote immediately followed by the
            # statement separator would close the quoted token early and let
            # the rest of the payload run as a new statement in the hidden
            # child pwsh. This pattern must never appear.
            $joined | Should -Not -Match "test';\s*malicious-marker" `
                -Because "an undoubled quote before the separator would break out of the quoted token and execute the payload as a new statement"
        }
    }

    Context "Gateway env-var isolation (security, #2083)" {
        # ANTHROPIC_AUTH_TOKEN / ANTHROPIC_API_KEY are credentials that cross a
        # process boundary here: Start-Process inherits the caller's environment,
        # so a `codes` launched in a shell that earlier ran code-ccgw.ps1 would
        # silently hand the local-gateway credentials and CA bundle to VS Code.
        # Two halves of the same contract are asserted below — the child command
        # must clear them, and the caller's own process must be left untouched.
        It "clears the inherited gateway env vars in the child command before code.cmd runs" {
            $script:Sandbox = New-MirrorSandbox
            $env:SESSION_SYNC = 'off'
            $saved = @{
                Base   = $env:ANTHROPIC_BASE_URL
                Token  = $env:ANTHROPIC_AUTH_TOKEN
                Key    = $env:ANTHROPIC_API_KEY
                Certs  = $env:NODE_EXTRA_CA_CERTS
            }
            try {
                $env:ANTHROPIC_BASE_URL    = 'http://dummy-gateway.invalid:4000'
                $env:ANTHROPIC_AUTH_TOKEN  = 'dummy-token-2083'
                $env:ANTHROPIC_API_KEY     = 'dummy-key-2083'
                $env:NODE_EXTRA_CA_CERTS   = 'C:\dummy\ca.pem'

                Invoke-MirrorProfile -Sandbox $script:Sandbox -InvokeCodes

                $joined = Get-CodesLaunchArgs
                $joined | Should -Not -BeNullOrEmpty

                $anthropicIdx = $joined.IndexOf('Remove-Item Env:ANTHROPIC_*')
                $nodeCertsIdx = $joined.IndexOf('Remove-Item Env:NODE_EXTRA_CA_CERTS')
                $codeCmdIdx   = $joined.IndexOf('code.cmd')

                $anthropicIdx | Should -BeGreaterThan -1 `
                    -Because "the constructed child command must clear the inherited ANTHROPIC_* vars"
                $nodeCertsIdx | Should -BeGreaterThan -1 `
                    -Because "NODE_EXTRA_CA_CERTS is outside the ANTHROPIC_* wildcard and needs its own clear"
                $anthropicIdx | Should -BeLessThan $codeCmdIdx `
                    -Because "the clear must genuinely run before code.cmd in the one -Command string, not merely appear in it"
                $nodeCertsIdx | Should -BeLessThan $codeCmdIdx `
                    -Because "the CA-bundle clear must genuinely run before code.cmd"

                # The dummy values must never be baked into the child command:
                # the fix clears variable names, it does not forward values.
                $joined | Should -Not -Match 'dummy-token-2083' `
                    -Because "the auth token must not be interpolated into the child command string"
                $joined | Should -Not -Match 'dummy-key-2083' `
                    -Because "the API key must not be interpolated into the child command string"
            } finally {
                foreach ($pair in @(
                    @{ Name = 'ANTHROPIC_BASE_URL';   Value = $saved.Base },
                    @{ Name = 'ANTHROPIC_AUTH_TOKEN'; Value = $saved.Token },
                    @{ Name = 'ANTHROPIC_API_KEY';    Value = $saved.Key },
                    @{ Name = 'NODE_EXTRA_CA_CERTS';  Value = $saved.Certs })) {
                    if ($null -eq $pair.Value) {
                        Remove-Item "Env:$($pair.Name)" -ErrorAction SilentlyContinue
                    } else { Set-Item "Env:$($pair.Name)" -Value $pair.Value }
                }
            }
        }

        It "leaves the calling process's own gateway env vars untouched" {
            # The load-bearing regression guard. The rejected implementation
            # (`$env:ANTHROPIC_BASE_URL = $null` inside codes) would clear the
            # child correctly but, because `$env:` is process-scoped, would also
            # wipe the caller's interactive shell. This test process IS the
            # caller, so these assertions fail on that regression.
            $script:Sandbox = New-MirrorSandbox
            $env:SESSION_SYNC = 'off'
            $saved = @{
                Base   = $env:ANTHROPIC_BASE_URL
                Token  = $env:ANTHROPIC_AUTH_TOKEN
                Key    = $env:ANTHROPIC_API_KEY
                Certs  = $env:NODE_EXTRA_CA_CERTS
            }
            try {
                $env:ANTHROPIC_BASE_URL    = 'http://dummy-gateway.invalid:4000'
                $env:ANTHROPIC_AUTH_TOKEN  = 'dummy-token-2083'
                $env:ANTHROPIC_API_KEY     = 'dummy-key-2083'
                $env:NODE_EXTRA_CA_CERTS   = 'C:\dummy\ca.pem'

                Invoke-MirrorProfile -Sandbox $script:Sandbox -InvokeCodes

                # Sanity: the launch really happened, so the assertions below
                # are about a codes() that ran, not a no-op.
                Get-CodesLaunchArgs | Should -Not -BeNullOrEmpty

                $env:ANTHROPIC_BASE_URL | Should -BeExactly 'http://dummy-gateway.invalid:4000' `
                    -Because "codes must not mutate the caller's own environment"
                $env:ANTHROPIC_AUTH_TOKEN | Should -BeExactly 'dummy-token-2083' `
                    -Because "clearing the caller's credentials would break a code-ccgw session the user is still working in"
                $env:ANTHROPIC_API_KEY | Should -BeExactly 'dummy-key-2083' `
                    -Because "clearing the caller's credentials would break a code-ccgw session the user is still working in"
                $env:NODE_EXTRA_CA_CERTS | Should -BeExactly 'C:\dummy\ca.pem' `
                    -Because "the CA bundle belongs to the caller's shell and must survive a codes launch"
            } finally {
                foreach ($pair in @(
                    @{ Name = 'ANTHROPIC_BASE_URL';   Value = $saved.Base },
                    @{ Name = 'ANTHROPIC_AUTH_TOKEN'; Value = $saved.Token },
                    @{ Name = 'ANTHROPIC_API_KEY';    Value = $saved.Key },
                    @{ Name = 'NODE_EXTRA_CA_CERTS';  Value = $saved.Certs })) {
                    if ($null -eq $pair.Value) {
                        Remove-Item "Env:$($pair.Name)" -ErrorAction SilentlyContinue
                    } else { Set-Item "Env:$($pair.Name)" -Value $pair.Value }
                }
            }
        }

        It "clears the gateway env vars even when the session-sync gate is ON (orthogonality)" {
            # The clear is unconditional: it must not be entangled with the
            # SESSION_SYNC branch that appends the wait/push tail to $cmd.
            $script:Sandbox = New-MirrorSandbox
            $env:SESSION_SYNC = 'on'
            $savedBase = $env:ANTHROPIC_BASE_URL
            try {
                $env:ANTHROPIC_BASE_URL = 'http://dummy-gateway.invalid:4000'

                Invoke-MirrorProfile -Sandbox $script:Sandbox -InvokeCodes

                $joined = Get-CodesLaunchArgs
                $joined | Should -Not -BeNullOrEmpty
                $joined | Should -Match 'Remove-Item Env:ANTHROPIC_\*' `
                    -Because "the clear must not be gated on SESSION_SYNC"
                $joined | Should -Match 'Remove-Item Env:NODE_EXTRA_CA_CERTS' `
                    -Because "the clear must not be gated on SESSION_SYNC"
                $joined | Should -Match 'session-sync\.ps1' `
                    -Because "the gate-on push must still be wired alongside the clear"
                $env:ANTHROPIC_BASE_URL | Should -BeExactly 'http://dummy-gateway.invalid:4000' `
                    -Because "the caller's environment stays untouched on the gate-on path too"
            } finally {
                if ($null -eq $savedBase) {
                    Remove-Item Env:ANTHROPIC_BASE_URL -ErrorAction SilentlyContinue
                } else { $env:ANTHROPIC_BASE_URL = $savedBase }
            }
        }

        It "clears the gateway env vars even when none are set in the caller (idempotency)" {
            # -ErrorAction SilentlyContinue makes the clear a safe no-op when
            # the vars were never set — the overwhelmingly common case. A
            # conditional implementation that only emits the clear when it sees
            # the vars set at launch time would leave a shell that acquires them
            # later unprotected, so the clear must be unconditional.
            $script:Sandbox = New-MirrorSandbox
            $env:SESSION_SYNC = 'off'
            $saved = @{
                Base  = $env:ANTHROPIC_BASE_URL
                Certs = $env:NODE_EXTRA_CA_CERTS
            }
            try {
                Remove-Item Env:ANTHROPIC_BASE_URL -ErrorAction SilentlyContinue
                Remove-Item Env:NODE_EXTRA_CA_CERTS -ErrorAction SilentlyContinue

                { Invoke-MirrorProfile -Sandbox $script:Sandbox -InvokeCodes } |
                    Should -Not -Throw `
                    -Because "clearing unset variables must be a silent no-op"

                $joined = Get-CodesLaunchArgs
                $joined | Should -Not -BeNullOrEmpty
                $joined | Should -Match 'Remove-Item Env:ANTHROPIC_\* -ErrorAction SilentlyContinue' `
                    -Because "the clear is unconditional and must swallow the not-found error"
                $joined | Should -Match 'Remove-Item Env:NODE_EXTRA_CA_CERTS -ErrorAction SilentlyContinue' `
                    -Because "the clear is unconditional and must swallow the not-found error"
            } finally {
                if ($null -ne $saved.Base)  { $env:ANTHROPIC_BASE_URL = $saved.Base }
                if ($null -ne $saved.Certs) { $env:NODE_EXTRA_CA_CERTS = $saved.Certs }
            }
        }
    }

    Context "Stale LASTEXITCODE fail-open regression (security)" {
        It "a stale nonzero LASTEXITCODE before a no-op get-config-var.ps1 is not misread as SESSION_SYNC=on" {
            # C2: simulates the exact M1 vulnerability — a zero-byte/truncated
            # get-config-var.ps1 (modeled here as a no-op stub that returns
            # without setting $LASTEXITCODE and without throwing) combined
            # with a stale nonzero $LASTEXITCODE left by an unrelated earlier
            # command. Without the `$global:LASTEXITCODE = 0` reset immediately
            # before each `& $_getCfg` call, the stale 1 would be misread as
            # an "on" verdict for both automatic call sites.
            $script:Sandbox = New-MirrorSandbox -WithSessionRepo -NoopConfigVar
            Remove-Item Env:SESSION_SYNC -ErrorAction SilentlyContinue
            $savedLastExitCode = $global:LASTEXITCODE
            try {
                $global:LASTEXITCODE = 1

                Invoke-MirrorProfile -Sandbox $script:Sandbox -InvokeCodes

                Test-StartupFetchRan | Should -BeFalse `
                    -Because "a stale nonzero LASTEXITCODE must not be misread as SESSION_SYNC=on for the startup auto-fetch"
                Test-CodesPushWired | Should -BeFalse `
                    -Because "a stale nonzero LASTEXITCODE must not be misread as SESSION_SYNC=on for the codes() push"
            } finally {
                $global:LASTEXITCODE = $savedLastExitCode
            }
        }
    }

    Context "Zero-args edge case (executable)" {
        It "codes with no positional argument resolves the default target and still launches VS Code" {
            # C4: the static "args are joined with space" test only pattern-
            # matches the ForEach-Object/-join shape in the source; it never
            # actually calls `codes` with zero arguments. This drives the
            # real zero-args path end-to-end.
            $script:Sandbox = New-MirrorSandbox

            { Invoke-MirrorProfile -Sandbox $script:Sandbox -InvokeCodes -NoCodesArgs } |
                Should -Not -Throw `
                -Because "codes must resolve the default target '.' and launch even with no positional argument"

            $joined = Get-CodesLaunchArgs
            $joined | Should -Not -BeNullOrEmpty `
                -Because "the code.cmd launch must actually happen for the zero-args path, not merely avoid throwing"
            $joined | Should -Match 'code\.cmd\s+--new-window'
        }
    }
