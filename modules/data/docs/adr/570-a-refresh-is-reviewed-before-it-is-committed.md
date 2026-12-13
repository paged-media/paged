# ADR 570 — A refresh is reviewed before it is committed

- **Status:** Accepted 2026-12-13. Reserved by
  [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md).
  Amends [ADR 553](553-non-destructive-refresh.md) (a decision is saved; a change can wait).
- **Scope:** `data-bundle/src/refresh-review.ts` (`reviewRefresh`, `commitRefresh`, and
  `refreshFields`, moved out of `session.ts`), `src/panels/refresh-review.tsx` (Review refresh in
  the Bindings panel, in place of Refresh fields), `src/persist.ts` (the session part's `kept`).

## Context

Refresh fields wrote every changed field at once; what changed was told afterwards ("What
changed?", the row diff), and the only way to keep a field's text was to pin its binding, which
ADR 553 does not save. A supplier's update that reworded one title among a hundred prices was
taken or refused whole, and a refusal was forgotten when the document was reopened.

## Decision

1. **The review is a read.** For each bound field the session says what it shows and what the
   data now says (the engine's `preview_display`, which re-links nothing) and the binding's
   sync state. Fields that would not change are not listed. Nothing is written.
2. **Each change is decided.** Use the new value, Keep mine or Later. A field edited in the
   document or pinned starts as Keep mine; the others as the new value. Apply writes the accepted
   values in one step (an edited or pinned binding takes its source again, as the sync review's
   Use source does) and leaves the deferred ones for the next review.
3. **Keep mine is remembered against what came in.** The session keeps, per binding, the
   incoming value its user kept their text against, and saves it with the document (the session
   part's `kept`). A later review marks the field as kept before, and a refresh without review
   leaves it, until the source changes: then it is asked again.
4. The refresh without a review (`refreshFields`, scripts and older callers) writes every changed
   field but those kept against what comes in, and leaves edited and pinned bindings as before.

## Consequences

- A decision is kept by binding and value; by record key and slot, for a binding that shows many
  records, is the keyed override PM-0023 lists, still to come, as is a strict unattended run
  ending as `reviewRequired` when a kept field's source has changed.
