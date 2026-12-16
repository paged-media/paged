# ADR 570 — A refresh is reviewed before it is committed

- **Status:** Accepted 2026-12-13. Reserved by
  [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md).
  Amends [ADR 553](553-non-destructive-refresh.md) (a decision is saved; a change can wait).
- **Scope:** `data-bundle/src/refresh-review.ts` (`reviewRefresh`, `commitRefresh`, and
  `refreshFields`, moved out of `session.ts`), `src/panels/refresh-review.tsx` (Review refresh in
  the Bindings panel, in place of Refresh fields); Keep mine is the engine's override
  ([engine ADR 1387](../../../../engine/core/docs/adr/1387-kept-text-is-an-override-keyed-by-record.md)).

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
3. **Keep mine is an override.** It keeps the field's text for the record the binding shows (by
   the record's key when its query names one) against the data's value now, in the recipe the
   document saves (engine ADR 1387), so the headless apply and the production run write it too.
   A later review marks the field as kept; once the data changed it is asked again, starting as
   Keep mine, and the text stays until it is decided. Use the new value clears the override.
4. The refresh without a review (`refreshFields`, scripts and older callers) writes what the
   engine resolves, kept text included, and leaves edited and pinned bindings as before.

## Consequences

- A kept text whose data changed since withholds a strict or production run with
  `data.override.conflict` (engine ADR 1387) until someone decides.
- Kept text per record for a binding that shows many records (a flow, a table): since 2026-12-16,
  see [data ADR 571](571-repeat-with-data.md)'s amendment of that date and engine ADR 1387's.

## Amendment (2026-12-17): a kept text ends when the user replaces it

A text kept by Keep mine was saved until a review accepted the source. Applying a data set
([ADR 557](557-variables-and-data-sets.md)) replaced the text in the document and left the saved one,
so the next pass that resolved the field wrote the earlier text over the data set's. Now applying a
data set drops the text kept for the record each written field shows, and so does Accept source. The
next review asks about the new text.
