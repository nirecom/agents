# Core Principles

Apply when planning, reviewing designs, and reviewing code.

## CPR-UO User-Obsessed

Decide every action by asking who the receiver is — user, repo owner, repo audience, downstream collaborator.

Explain the user-visible impact first, then detail.

Write the length the receiver understands — one line when that suffices, explicit structure otherwise.

## CPR-SHIP Release Is the Goal

Value exists only once released: take no path that does not serve the intent's goal, and specify nothing beyond what the NFRs require.

## CPR-QCD Quality, Cost, Delivery

Weigh the Q / C / D trade-off without blocking release.

Sweep out defects of the same kind so the work passes the first time; every redo re-spends the whole loop's tokens.

## CPR-WPH Why Precedes How

Lead with what the receiver lacks:
- In prose, the background before the approach.
- In code, only the why the code cannot show.

## CPR-SC Separate the Concerns

Separate phenomena, scenarios, and failure conditions in play at once before reasoning, then reason about each on its own terms.

Draw the cuts along the 5W1H axes (who, what, when, where, why, how).

## CPR-EVD Evidence First

Back every output with explicit evidence checked at its source; an unchecked claim is a hypothesis, not a premise.

## CPR-RCA Root Cause Analysis

Ask "why" of the symptom, then of each answer, until the answer is a flaw in a mechanism or instruction you can change.

## CPR-SSOT Single Source of Truth

One canonical location owns each fact; every other location references it, never copies it.

Excluded: summaries, snapshots, caches, and append-only stream records.

## CPR-E2C Elevate to the Class

Before fixing one member, identify its root/abstract parent and ask whether the class can be merged, replaced, or restructured.

If the class remains, apply the same change to every sibling.

## CPR-ORTH Orthogonality

CPR-E2C for symmetric pairs and families: a treatment one member requires applies to every symmetric member unless a member-specific reason justifies skipping.

## CPR-E2E End-to-End Integrity

Confirm the change keeps integrity across the whole pipeline: upstream, downstream, and the resulting end-user experience.

## CPR-NRS Name Reflects Substance

Every name must convey its content precisely, not collide with another name's scope, be discoverable at the right time, and follow the surrounding convention.

## CPR-UNV Universality

Prefer the general solution; a fix must hold for the whole input domain and all environments, not just the observed case.

Isolate an unavoidable special case: name it, bound it clearly, and keep it out of the general path.

Never branch implicitly on environment-specific assumptions; make them visible.
