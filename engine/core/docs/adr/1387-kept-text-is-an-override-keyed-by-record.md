# ADR 1387 — Kept text is an override in the recipe, keyed by its record, reviewed when the data changes

- **Status:** Accepted 2026-12-13.
- **Amended:** 2026-12-16 (text kept in one record of what shows many).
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

## Amendment (2026-12-16): text kept in one record of what shows many

The last consequence is met. An override may name a **field** (`Override.field`), and its `binding`
may then be what shows many records: a table's or a record flow's binding, a repeated group (ADR
1385) or the template page of a catalogue (data ADR 560). One override is one field of one record.

1. **The field is named as the user sees it:** a table's column by its header (else by its
   expression), a record flow's by its expression, a repeated group's by the query's column its
   `<<field>>` names, a catalogue's by the template field.
2. **The record is always named by its key.** What shows many records has no record of its own, so
   a query that names no key keeps no text and the refusal says so. A record that moves takes its
   text along; one that is gone takes it away; a neighbour never inherits it.
3. **The text stands wherever the data's would go.** The session puts it into a table's cells, a
   flow's records (behind the field's label) and a catalogue's plan (held to the template field's
   limits); the composition puts it into a copy before the copy is measured (`ComposeSpec::kept`),
   so the copy is as tall as the kept text. The copy's stamp keeps the data's key.
4. **A changed source leaves the kept text standing and is an error to review.** A binding that
   shows one record is left unwritten (decision 3); a table or a layout is written as a whole, so
   it is written with the kept text, and the apply reports a failed row with the code
   `overrideConflict`, the record's key and both values. A strict or production run is withheld.
   `follow` takes the data's value and `keep` the text, without a question, as before.
5. **The same operation sets and clears it:** `paged data override --binding NAME --field FIELD
   (--key FIELD=VALUE | --record N) (--value TEXT | --clear)`, `dataOverride({ field })`. A name
   that shows many records needs a field; a binding that shows one takes none.

A catalogue with a page per group of records shows no single record a page and keeps no text.
Text changed by hand in a copy, a cell or a record is not noticed: the next run writes the data's
(or the kept) text over it. Keeping it is a decision the user makes by name.

Tests: `paged-data-session` `overrides.rs` (all four, a reordered, renamed and removed record, the
values as written, the template's limits), `paged-cli` `repeat_group.rs`
(`a_copys_text_is_kept_for_its_record`), data-bundle `kept-texts.test.ts`.
