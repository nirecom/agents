# Survey Artifact Validity — Shared Contract

An artifact `<PLANS_DIR>/<session-id>-survey-{code|history}.md` is valid when the file exists and contains the string `## Verified Claims` anywhere.
Check it with the Read tool or `grep -qF "## Verified Claims" <artifact-path>`.
On an invalid artifact, emit `<<WORKFLOW_SURVEY_AGENT_FAILED: survey-{code|history}>>` and continue.
Never abort.
