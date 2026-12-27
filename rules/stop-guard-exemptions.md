# Stop Guard Quiet Layer

Keep the C4 premature-stop guard quiet during long-running work in this session.
This never bypasses enforcement.

- When long-running work that no delegated step covers starts, emit `<<WORKFLOW_NEXT_STEP_PAUSE: {reason}>>`.
- When it ends, emit `<<WORKFLOW_NEXT_STEP_RESUME: {reason}>>` yourself.
  - The marker's 4h expiry is only a backstop.
- Declare nothing while `write_code` or a step on the allow-list of `hooks/lib/step-in-flight-policy.js` is in flight.

Which condition silences what: `EXEMPTION_MATRIX` in `hooks/lib/stop-exemption-policy.js`.
