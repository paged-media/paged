# ADR 1387 — Kept text is an override in the recipe, keyed by its record, reviewed when the data changes

- **Status:** Accepted 2026-12-13.
- **Scope:** `paged-data-session` (`core::overrides`: `Override`, `OnSourceChange`,
  `OverrideState`, `DataSession::set_override_at`, `clear_override_at`, `override_at`,
  `override_state`; `DocumentPayload::overrides`; `labels::restore_from_labels` reads it from the
  document's recipe), `paged-host` (`data::set_override`, `OverrideSpec`; the apply's
  `overrideConflict`), `paged-preflight` (`data.override.conflict`), `paged-host-api`
  (`DocumentHost::data_override`, `DataOverrideOptions`), `paged-script` (`paged.dataOverride`,
  `doc.dataOverride`), `paged-cli` (`paged data override`), data-js (`set_override_at`,
  `clear_override_at`, `override_state`); plug-ins reach it through `host.model` (a write).
  Named by [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md)
  (D1: overrides keyed by record); the data module's Keep mine
  ([data ADR 570](../../../../modules/data/docs/adr/570-a-refresh-is-reviewed-before-it-is-committed.md))
  is one.

## Context

A title too long for its card was fixed by editing the text in the document. The next apply,
the headless run and the production run wrote the data's title over it again: the fix lived in
one editor's document, not in the publication's recipe. Pinning a binding kept its text for
every record and was not saved. The briefing behind PM-0023 asks for its milestone that "an
overflowing title fixed by a keyed override" be handed to a worker.

## Decision

1. **An override is part of the recipe.** It names a binding, the record it stands for (by the
   record's key when its query names key fields; without one it stands for every record), the
   text to write and the data's value when it was made (`source`), and what a change of that
   value does (`onSourceChange`). It is saved in the document payload (`overrides`) and so in the
   document's data label: the editor, the headless apply, the candidate and the production run
   read it alike.
2. **The engine resolves it.** A variable binding resolved at a record with an override writes the
   override's text. Another record, or a record that took the key's old position, does not inherit
   it: the key decides.
3. **A changed source is a decision, not a silent overwrite.** When the data's value differs from
   `source`, `review` (the default) leaves the binding unwritten, and the apply reports it as
   failed with the code `overrideConflict` (the preflight finding `data.override.conflict`, an
   error: a strict run or a production run is withheld and says why); `keep` writes the
   override; `follow` writes the data's value.
4. **One operation sets and clears it.** `paged data override DOC --binding B (--value TEXT |
   --clear) [--key FIELD=VALUE | --record N] [--on-source-change POLICY] -o OUT`, a script's
   `doc.dataOverride(options)` and `host.model` set it at the record the run names (else where
   the binding is placed), against the data the run is given, and write the recipe's overrides
   into the document's label in one undo step. A document whose recipe lives only in its items'
   labels gets a document label holding them.

## Consequences

- The milestone is a test (`publication_fixture.rs`): the long title of P-101 overflows and
  withholds the production run; a shorter text kept for P-101 is released; when the supplier
  renames P-101 again, the run is withheld with `data.override.conflict`.
- The data module's Keep mine sets an override against the incoming value, and Use the new value
  clears it (data ADR 570); a later review asks again once the data changed.
- A binding that shows many records (a flow, a table) keeps its text per record in a later
  revision; this record covers a variable binding at the record it is placed at.
