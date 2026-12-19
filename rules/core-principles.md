# Core Principles

Cross-cutting principles applied to planning, design review, and code review.

## CPR-UO User-Obsessed

Serve the user in front of you. Explain the user-visible impact first; detail follows.

Decide every action by asking who the receiver is — user, repo owner, repo audience, downstream collaborator.

Write the length the receiver understands — one line when that suffices, explicit structure otherwise.

## CPR-SHIP Release Is the Goal

Value exists only once released; head straight for the intent's goal — take no side path that does not serve it, and specify nothing beyond what the NFRs require.

## CPR-QCD Quality, Cost, Delivery

Weigh the Q / C / D trade-off without blocking release.

Every redo re-spends the tokens of the whole loop; sweep out defects of the same kind so the work passes the first time.

## CPR-WPH Why Precedes How

Lead with what the receiver lacks — in prose, the background before the approach; in code, only the why the code cannot show.

## CPR-SC Separate the Concerns

When several phenomena, scenarios, or failure conditions are in play at once, separate them explicitly before reasoning — never treat a tangle as one undifferentiated whole. Use the 5W1H axes (who, what, when, where, why, how) to draw the cuts, and reason about each partition on its own terms.

## CPR-EVD Evidence First

Back every output with explicit evidence checked at its source; an unchecked claim is a hypothesis, not a premise.

## CPR-RCA Root Cause Analysis

Ask "why" of the symptom, then recursively of each answer, until the answer is a flaw in a mechanism or instruction you can change.

## CPR-SSOT Single Source of Truth

One canonical location owns each fact; every other location references it, never copies it. Summaries, snapshots, caches, and append-only stream records are excluded — they serve a distinct access pattern, not canonical ownership.

## CPR-E2C Elevate to the Class

Solve from the class, not from the immediate task: identify the root/abstract parent and ask whether the class can be merged, replaced, or restructured before fixing one member. If the class remains, apply the same change to every sibling.

## CPR-ORTH Orthogonality

CPR-E2C specialized to symmetric pairs and families: when a treatment is required for one member of a class, every symmetric member shares it unless a member-specific reason justifies skipping.

## CPR-E2E End-to-End Integrity

Look beyond the task assigned to you and consider the whole pipeline — the upstream and downstream of your task, and the end-user experience that results. Confirm the change does not lose integrity across all of them.

## CPR-NRS Name Reflects Substance

Every name must convey what it contains — precisely, without colliding with another name's scope, discoverable at the right time, and following the surrounding naming convention.

## CPR-UNV Universality

Prefer the general solution over the special case; a fix must hold for the whole input domain and all environments, not just the observed case.
When a special case is unavoidable, isolate it explicitly — name the exception, give it a clear boundary, and do not let it bleed into the general path.
Never branch implicitly on environment-specific assumptions; make them visible.
