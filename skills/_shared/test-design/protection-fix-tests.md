> Detail file of `skills/_shared/test-design.md`. Read it when the change involves a security boundary, a guard, or a classifier fix.

## Security / Protection Fix Test Patterns

Apply Patterns 1–3 to every protection fix (security boundary, input sanitization, access control), and Pattern 4 to a classifier or guard.

### Pattern 1 — Negative assertion

For rejected input, assert that the protected resource was NOT modified.
An exit code or error message alone is insufficient.
Example: a symlink fix asserts a non-zero exit AND an unchanged link target.

### Pattern 2 — Attack scenario structure

Structure the test so it FAILs against the unpatched code: reproduce the vulnerable state, run the action, assert the protected resource is unchanged.

### Pattern 3 — Paired gap (Skipped-Because)

Leave each scenario this layer cannot run (e.g. fault injection) as one comment next to the related test code, never delete it:

- `# SKIPPED: <scenario>`
- `# Because: <reason>`
- `# L3 gap: <what only the real environment would catch>`

### Pattern 4 — Classifier both-direction coverage

Apply **Classifier / guard cases** of `skills/_shared/test-design.md` `## Test Case Categories`.
