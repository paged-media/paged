# ADR 1507 — Siblings in a group are grouped inside it

- **Status:** Accepted 2026-12-23. Extends [ADR 1010](1010-a-group-can-clip-and-be-pasted-in.md).
- **Scope:** `paged-mutate` (`apply_create_group`, `apply/nested.rs` `common_group`, `put_back`).

## Context

`createGroup` refused a member that was in a group already. A command that ends in a group (a repeat, a
pattern) therefore failed on artwork inside one.

## Decision

When every member is a direct member of one group, the new group is made inside that group, at the lowest
member's place. Members of two parents are still refused. So is the clipping path of a clip group: with
the path inside the new group, that group would be the top-most member and no path to clip with.

The inverse carries the members' places for a nested group too, so undo restores scattered members
exactly.

## Consequences

- No wire change: the op says the same, and is refused less often.
