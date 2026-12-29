# ADR 206 — A caret or text range reads the effective value, not the local override

- **Status:** Accepted 2026-10-20.
- **Scope:** `CanvasModel::story_range_properties` and `CanvasModel::element_read_properties`
  (`crates/paged-canvas/src/model.rs`); the reads of a `storyRange:` address that go through
  them: `RequestGet` (`virtual_set.rs`), and so `host.objects.get`, `paged get`, and `paged.get`
  (`crates/paged-script/src/lib.rs`). No wire shape changes.

## Context

With the text caret in a paragraph whose paragraph style sets 30 pt, the editor's control bar and
Properties panel showed 12 pt. The read of a story range collected each run's own attribute
(`CharacterRun::point_size`) and each paragraph's own attribute, which is `None` whenever the
value comes from a style. `Length(None)` reached the editor as `null`, and a `null` number field
shows the schema default, so every style-only size read as 12 pt. The same held for the font
family, leading, tracking, fill and every paragraph attribute (justification, indents, spacing,
keeps, rules, list settings).

The local-only read also got "mixed" wrong in both directions: a local 30 pt next to text that
inherits 30 pt read as mixed, and a range over two paragraphs styled 30 pt and 8.5 pt read as one
inherited `null`.

## Decision

1. **A read of a `storyRange:` path reports the value the text is set with.** For a character
   path it is the cascade the composer uses, `Document::resolved_run_attrs`: the run's own
   attribute, then its character style, then its nested style, then its paragraph style's
   based-on chain down to `[No paragraph style]`. For a paragraph path it is
   `Document::resolved_paragraph_attrs`: the paragraph's own attribute over its style's chain.
   InDesign's scripting DOM answers the same way: `insertionPoint.pointSize` is the size the text
   is set at.

2. **Mixed means the effective values differ.** The range's values are collapsed after the
   cascade, so a range is mixed exactly when its text is set in more than one way.

3. **The type size falls back to the renderer's default.** When nothing in the cascade names a
   size, the read answers the size the renderer sets the text at
   (`PipelineOptions::default_point_size`, 12 pt) rather than `null`, so an unstyled run and a
   12 pt run do not read as mixed. Other paths keep their unset spelling where unset is a value
   of its own: an unset leading is Auto (`Length(None)`), an unset string attribute reads `""`.

4. **The snapshot still reports what the range itself sets.** `RequestElementProperties` (and
   `paged.inspect`) answers the range's own attributes, `None` / `""` where it inherits. Its
   consumers copy formatting: the data merge copies a template story's overrides onto each merged
   copy, and an effective snapshot made it bake every style value in as a local override (the
   merge's mutation count went from 403 to 973, and the copies stopped following their styles).
   One question per door: a read asks "what is it", the snapshot "what is set here".

5. **The applied styles stay as named.** `appliedParagraphStyle` and `appliedCharacterStyle` read
   the style the text names in both.

## Consequences

- A read followed by a write of the same value turns an inherited value into a local override.
  That is what InDesign does when a value is typed into the control panel.
- The editor's `null` → schema-default fallback stays for paths that are still unset after the
  cascade.
- A caller that needs to know whether a range overrides its style uses the snapshot.

## Amendment 2026-12-29: the fill falls back to black

Decision 3 holds for the fill too. Text no level of its cascade paints is set in black (the
renderer's default, InDesign's `[No paragraph style]` fill, and what `explain` already answered),
but its read was `ColorRef(None)`, which a colour field shows as the swatch None beside black
text. A read now answers `Color/Black`; a local black next to inherited black is one colour, not
mixed. The snapshot (decision 4) still answers `None`: the range sets no fill.
Test: `crates/paged-canvas/tests/it/caret_reads_effective_attributes.rs`
(`unstyled_text_reads_the_black_it_is_set_in`).
