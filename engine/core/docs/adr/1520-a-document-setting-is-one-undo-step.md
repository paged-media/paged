# ADR 1520 — A document setting is one undo step, however it is written

- **Status:** Accepted 2026-12-29.
- **Scope:** `paged-canvas` (`model/apply.rs`, `model/history.rs`); no protocol change. Amends
  ADR 132.

## Context

Colour settings, the proof setup, an ink's settings, the standard-Lab switch and the document
defaults can be written by their own mutation or as a `Set` of a property. `Set` logged an undo
step (ADR 132) and the mutation did not. After the mutation, Undo took back the edit before it.
Inside a batch the defaults had a third log record of their own.

## Decision

1. Both spellings go through one write (`write_app_state`) and log one record: the setting as it
   was and as it is. Undo and redo write it back whole.
2. The batch's own record for the defaults is gone.
3. A setting a host opens a document with (the colour profile it was given) is part of opening it
   and leaves no step.
4. A write that leaves the setting as it was leaves no step.
5. The session's view of hidden text stays outside the history: it is a view, not a setting.

## Consequences

- A script or plug-in that writes a setting by its mutation finds one more step in the history.
- Turning the proof on from a mutation is undoable, as it already was from the editor's panels.
