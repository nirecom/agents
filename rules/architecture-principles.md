---
paths:
  - ".on-demand-only/never-match"
---
<!-- injection: on-demand-only - auto-injection disabled; the owning skill Reads it explicitly. -->

# Architecture Principles

## ARP-EXBG Exit Before Gate

Give every guard and gate, in the change that arms it, an exit the user can take by explicit approval; never remove that exit to rely on an automated check alone.

## ARP-SLEFT Shift Left

Run each check at the earliest point that can decide it; keep the late gate as the backstop.
