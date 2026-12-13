# Fragment of tests/install/main-profile-codes.Tests.ps1 (Pattern A split): dot-sourced inside its
# Describe 'codes function (profile-snippet.ps1)' during discovery, so these Contexts read that file's
# top-level BeforeAll ($ProfileContent / $LaunchContent). No case markers here.

    Context "Normal cases" {
        It "delegates to bin\codes-launch.ps1 so launch-logic edits apply without re-sourcing the profile" {
            # codes-launch.ps1 is invoked via `&` (a script-file call), which re-reads the
            # file from disk on every invocation — unlike a dot-sourced function body,
            # which is cached in memory at shell startup. Routing the launch logic through
            # a delegated script file means edits take effect in already-open shells
            # immediately, with no need to re-source $PROFILE or open a new window.
            $codesBlock = ($ProfileContent -split 'function codes')[1] -split 'function ' | Select-Object -First 1
            $codesBlock | Should -Match 'codes-launch\.ps1' `
                -Because "codes must forward to the external script, not embed launch logic inline"
            $codesBlock | Should -Match '@args' `
                -Because "positional args must be forwarded verbatim to codes-launch.ps1"
        }

        It "uses Start-Process (not Start-Job)" {
            $LaunchContent | Should -Match 'Start-Process'
            $LaunchContent | Should -Not -Match 'Start-Job'
        }

        It "uses -WindowStyle Hidden for background execution" {
            $LaunchContent | Should -Match '-WindowStyle\s+Hidden'
        }

        It "includes code.cmd --new-window (without --wait)" {
            $LaunchContent | Should -Match 'code\.cmd\s+--new-window'
            # --wait should no longer be used (replaced by window polling)
            $codesBlock = $LaunchContent
            $codesBlock | Should -Not -Match 'code\.cmd[^;]*--wait'
        }

        It "calls wait-vscode-window.ps1 between code.cmd and session-sync push" {
            $codesBlock = $LaunchContent
            $codesBlock | Should -Match 'wait-vscode-window\.ps1' `
                -Because "window polling script must be called"
            $codesBlock | Should -Match 'syncScript.*push' `
                -Because "session-sync push must follow window polling"
        }

        It "clears ANTHROPIC_* and NODE_EXTRA_CA_CERTS in the child command before code.cmd (#2083)" {
            # A prior code-ccgw.ps1 call in the same shell session leaves
            # ANTHROPIC_*/NODE_EXTRA_CA_CERTS as process-scoped env vars, and
            # Start-Process inherits the caller's environment by default. The
            # clear must therefore be part of the command string handed to the
            # child pwsh, and must run before code.cmd is launched.
            $codesBlock = $LaunchContent

            $anthropicIdx = $codesBlock.IndexOf('Remove-Item Env:ANTHROPIC_*')
            $nodeCertsIdx = $codesBlock.IndexOf('Remove-Item Env:NODE_EXTRA_CA_CERTS')
            $codeCmdIdx   = $codesBlock.IndexOf('code.cmd --new-window')

            $anthropicIdx | Should -BeGreaterThan -1 `
                -Because "the ANTHROPIC_* wildcard clear must be present in the codes function"
            $nodeCertsIdx | Should -BeGreaterThan -1 `
                -Because "NODE_EXTRA_CA_CERTS is not covered by the ANTHROPIC_* wildcard and needs its own explicit clear"
            $codeCmdIdx | Should -BeGreaterThan -1 `
                -Because "the code.cmd launch must still be present"
            $anthropicIdx | Should -BeLessThan $codeCmdIdx `
                -Because "the ANTHROPIC_* clear must precede the code.cmd launch, not merely appear somewhere in the function"
            $nodeCertsIdx | Should -BeLessThan $codeCmdIdx `
                -Because "the NODE_EXTRA_CA_CERTS clear must precede the code.cmd launch"
        }

        It "does not clear the gateway env vars in the caller's own scope (`$env: is process-scoped)" {
            # The rejected fix was `$env:ANTHROPIC_BASE_URL = $null` inside
            # codes. `$env:` is process-scoped, not function-scoped, so that
            # would also wipe the vars from the user's interactive shell. The
            # clear must only ever appear as text inside the command string
            # built for the child pwsh.
            $codesBlock = $LaunchContent

            $codesBlock | Should -Not -Match '\$env:ANTHROPIC' `
                -Because "assigning/removing `$env:ANTHROPIC_* directly in codes would mutate the caller's shell, not just the child"
            $codesBlock | Should -Not -Match '\$env:NODE_EXTRA_CA_CERTS' `
                -Because "assigning/removing `$env:NODE_EXTRA_CA_CERTS directly in codes would mutate the caller's shell, not just the child"
        }

        It "resolves workspace name for title matching" {
            $codesBlock = $LaunchContent
            $codesBlock | Should -Match '\.code-workspace' `
                -Because "must handle .code-workspace files"
            $codesBlock | Should -Match 'Split-Path|GetFileNameWithoutExtension' `
                -Because "must extract workspace/folder name"
        }

        It "re-applies the vscode-cc-repair patch/prune before code.cmd launches" {
            # Every VS Code extension auto-upgrade overwrites the includeWorktrees
            # patch (bin/vscode-cc-repair), so `codes` must re-apply it before the
            # extension host loads, not merely reference it somewhere in the body.
            $codesBlock = $LaunchContent
            $repairIdx  = $codesBlock.IndexOf('vscode-cc-repair')
            $codeCmdIdx = $codesBlock.IndexOf('code.cmd --new-window')

            $repairIdx | Should -BeGreaterThan -1 `
                -Because "codes must invoke bin/vscode-cc-repair"
            $codeCmdIdx | Should -BeGreaterThan -1 `
                -Because "the code.cmd launch must still be present"
            $repairIdx | Should -BeLessThan $codeCmdIdx `
                -Because "the repair must genuinely precede code.cmd, not merely appear somewhere in the function"
            $codesBlock | Should -Match '--prune-stub-sessions' `
                -Because "the stub-session prune pass must be requested alongside the patch pass"
        }

        It "guards the vscode-cc-repair call with Test-Path and swallows failures (best-effort)" {
            # A stripped-down install without bin/vscode-cc-repair, or a repair
            # that fails (e.g. node missing, refused bundle), must never stop a
            # `codes` launch.
            $codesBlock = $LaunchContent
            $codesBlock | Should -Match 'Test-Path\s+\$_repairScript' `
                -Because "an absent vscode-cc-repair tool must not error out of codes"
            $codesBlock | Should -Match 'try\s*\{[^}]*\}\s*catch\s*\{\s*\}' `
                -Because "a repair failure must be swallowed, not thrown out of codes"
        }
    }

    Context "Edge cases" {
        It "args are joined with space (handles empty args without breaking)" {
            # Verify the per-arg transform + join pattern is used — empty args
            # produce empty string, not error. The join now runs over the
            # per-item quoting pipeline, not the raw $args array.
            $codesBlock = $LaunchContent
            $codesBlock | Should -Match '\$\w*[Aa]rgs\s*\|\s*ForEach-Object' -Because "each arg (`$args, or `$_effectiveArgs which defaults to '.') must be piped through a per-item transform before joining"
            $codesBlock | Should -Match '\)\s*-join\s+' `
                -Because "the transformed args are joined with space"
        }

        It "args are passed into the command string" {
            $codesBlock = $LaunchContent
            $codesBlock | Should -Match '\$codeArgs' -Because "codeArgs variable must be referenced in command"
        }

        It "embedded single quotes in args/name are escaped before reaching the command string (security)" {
            # Locks in the fix for the command-string-injection vulnerability:
            # a directory name or argument containing a single quote must not
            # be able to break out of its quoting and run arbitrary code in
            # the hidden child pwsh. A regression back to raw string
            # interpolation (e.g. "$args -join ' '" or bare "$name") must
            # fail this test.
            $codesBlock = $LaunchContent
            $LaunchContent | Should -Match '_codesQuote|-replace\s+"''"' `
                -Because "a quoting/escaping helper that doubles embedded single quotes must exist"
            $codesBlock | Should -Match '_codesQuote' `
                -Because "the codes function must route args and `$name through the quoting helper, not raw interpolation"
        }
    }
