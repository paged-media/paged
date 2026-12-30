# ADR 602 — Save-back is a byte-level splice into the original file, never a regeneration

- **Status:** Accepted. Recorded retroactively on 2026-10-02 from the code at `76e1d06`. Amended by [ADR 631](631-a-word-file-is-a-whole-document.md): paragraphs typed or removed find their place before the splice.
- **Scope:** `docx-export`, `docx-js/src/core.rs`, the exporter in `packages/doc-bundle/src/activate.ts`

## Context

A Word file becomes native content ([ADR 600](600-docx-lowered-onto-native-model.md)), so
edits happen in the host's document and must be projected back on save. Two written rules
constrain how. Preservation: "Paged never destroys a document." (`CLAUDE.md:73-76`), which
the concept paper turns into "Edits patch, they don't rewrite." (`docs/concept.md:450`,
section 10). Size: the first call into the `ooxmlsdk` serializer
"links the whole WML write codegen" and exceeds the wasm budget (`scripts/build-wasm.sh:23-26`).

The plugin also has to learn what was edited. The host's whole-document read returns
"opaque core-native bytes this isolation-clean plugin cannot diff"
(`docx-js/src/core.rs:139`). A structured read of one story, `host.document.storyContent`,
was added to the host for this (`docs/status.md:319-324`, `:211-217`).

## Decision

The original `.docx` is kept and patched. Only the main document part (`word/document.xml`)
is changed, and in it only the byte ranges of the elements that changed. What changed is
found at save time by reading the stories back from the host and comparing them with a fresh
lowering of the kept source.

- At import, each paragraph, run and table-cell paragraph records its ordinal in the source
  XML. `build_bindings` maps lowered `(block, run)` coordinates to those ordinals.
- The exporter reads every story with `storyContent`, merges the per-section stories into
  one body and hands it to the engine with the kept source bytes. The engine lowers the
  source again as the baseline, overlays the read-back text and character style tokens, and
  diffs the two lowerings into an `EditSet`.
- Runs are compared by resolved formatting, because synthesized style ids renumber between
  lowerings. Blocks and table rows are aligned by a longest common subsequence over an
  identity key. A synthesized style goes back as direct `<w:rPr>` or `<w:pPr>`,
  "so Word gets no synthetic-style clutter" (`docs/status.md:188`).
- In the patcher, "quick-xml is used ONLY as a locator" (`docx-export/src/splice.rs:19`):
  one streaming pass finds the ranges, hand-rendered fragments fill them, every other byte
  is copied. `OpcPackage` writes all other parts from their stored bytes. The wasm build
  fails if `docx-export/src` calls `serialize_root(`, `.write_to(` or `.to_xml(`.
- An edit the patcher cannot place is skipped and named; the list reaches the host's
  diagnostics under `media.paged.doc/save-back`. Without the read door, without a story id,
  or on an error, the exporter returns the source bytes unchanged.

## Evidence

- `docx-export/src/lib.rs:19-27`, `:49-61`, `:298-316` — the contract of `apply_edits`, the
  skip list, and that only the main part is replaced, and only if its bytes changed
- `docx-export/src/splice.rs:19-24`, `scripts/build-wasm.sh:23-31` — the locator; the ban
- `docx-export/src/bindings.rs:19-42`, `docx-core/src/lib.rs:100`, `:129`, `:192`, `:305` —
  the provenance map and the ordinals recorded at import
- `docx-export/src/overlay.rs:19-27`, `:96-140`, `docx-export/src/diff.rs:19-28`, `:43-47` —
  overlay, comparison by resolved formatting, alignment by identity
- `docx-js/src/core.rs:125-161` — `save_verbatim`, `save_edited`, `save_edited_from_content`
- `packages/doc-bundle/src/activate.ts:142-189` — the exporter and its fallbacks
- `docx-conformance/tests/it/save_back.rs:19-24`, `:120-131` — what the tests of the patcher
  assert: the targets changed, every other part and untouched subtree byte-identical

## Alternatives considered

Serialising through the typed DOM: `serialize_root` exists
([ADR 601](601-own-package-container.md)) and the build guard forbids it here. Tracking
edits instead of reading back: the concept paper planned a back-reference on each native
node and a stored `bindings.json` (`docs/concept.md:166-169` in section 4.3, `:326` in
section 6); neither was built, the bindings are rebuilt from the kept source on every load
(`docx-js/src/core.rs:59-71`).
Pairing blocks and rows by index shipped first and kept the wrong `<w:p>` or `<w:tr>` node
after a deletion in the middle; identity alignment replaced it (`docs/status.md:462-498`).

## Consequences

Parts other than the main document cannot be changed on save: headers, footers, notes and
styles go back as they came. With the read door a save without edits is rewritten through
`OpcPackage`: every part is byte-identical, the ZIP itself is not.

The live path is narrower than the patcher. The overlay starts from a copy of the baseline
lowering and walks the baseline's blocks in order: each paragraph block takes the next
read-back paragraphs by position and receives only their run text and character style
tokens; table blocks are stepped over; the read-back paragraph style is parsed and not
applied (`docx-export/src/overlay.rs:96-140`). The overlay has no code that adds or removes a
block, does not read read-back paragraphs beyond those the baseline's blocks take, and
reports nothing. The edited lowering therefore always has the baseline's blocks, paragraph
styles and tables. No test of this path adds or removes a paragraph in the read-back.
Paragraph insert and delete, paragraph formatting, and table cell, row and column edits are
tested only through an `EditSet` or an edited lowering built by hand
(`docx-conformance/tests/it/save_back.rs`).

Save-back works only in the session that imported the file: the exporter uses the bytes held
in memory for the last import and returns `null` without one
(`packages/doc-bundle/src/activate.ts:45-59`, `:146`); the stored source part is written and
never read ([ADR 603](603-two-entry-points.md)). The baseline must be lowered at save as it
was at import (`packages/doc-bundle/src/engine.ts:93-99`).

## Amendment 2026-10-24 — content the canvas does not show

Wave W0 of the Word-parity program made the import show tracked changes as
accepted, keep content-control content, and leave hidden runs out (see
`docs/status.md`, "W0"). Those runs and paragraphs sit on XML paths the
patcher does not address, or are not on the canvas at all. The splice gains
these rules:

- **Locked runs.** A run inside `w:ins` / `w:moveTo` (`RunSource::Tracked`)
  or inside a run-level content control (`RunSource::ContentControl`), and
  every run of a paragraph inside a block, row or cell content control, binds
  as `RunBinding::Locked`. An edit reaching one is refused, and so is every
  other run-level edit of the same paragraph: the canvas text is one edit, and
  applying part of it would leave Word's paragraph saying something neither
  the source nor the canvas says.
- **Held paragraphs** (`docx_core::ParagraphHeld`). A paragraph inside a
  content control is not addressed at all: no delete, format, insert-after or
  run insert. Deleting a paragraph that holds runs the canvas does not show
  (tracked deletions, hidden runs) is refused. Rewriting a `w:pPr` that
  records a tracked change (`w:pPrChange`, a mark's insertion or deletion) is
  refused, because the rewrite would drop it.
- **Tables with row or cell content controls** refuse row and column edits:
  the patcher's `<w:tr>` / `<w:tc>` ordinals skip the controlled ones.
- **Unseen runs keep their ordinals.** A hidden direct run, and a deleted run
  (not a direct child), never shift the ordinals of the runs around them, so
  edits beside them land on their own `<w:r>`. Their bytes are never
  addressed and survive every edit except the deletion of their whole
  paragraph, which is refused.
- **The locator counts what the import counts**: body runs, wrappers and
  `w:pPr` only as direct children of `body › p`; wrapper runs only as direct
  children of such a wrapper; cell runs only under `tc › p`; addressable tables
  only at body level (`body › (sdt › sdtContent)*`), with no table open around
  them. Empty `<w:r/>`, `<w:hyperlink/>` and `<w:fldSimple/>` count. A target
  the pass never meets joins the refusal ledger.

The zero-edit save stays byte-identical per part. Every refusal is named in the
ledger and reaches the host's diagnostics as before.

## Amendment 2026-10-24 (W1) — see ADR 610

[ADR 610](610-save-back-across-sessions-and-new-parts.md) makes `styles.xml` a splice
target, applies the paragraph style read back, keeps atomic run content inside an edited
run's text in place, and records that save-back works across sessions through the stored
source part. The "Consequences" above that say otherwise are superseded there.

## Amendment 2026-12-18 — the export line beside the filename (Direct Layout 26.01)

The Document outline says what Word export will do in its sticky header, beside the filename, so it
stays in view while the outline scrolls: "Your edits are written back into the .docx when you export
it." when the text was captured, and "Word export keeps the original text. Save a Paged copy to keep
your edits." (with Save a copy, `documents.exportPaged` through `shell.saveFile@1`) when it was not.
An export that falls back to the original bytes — no captured text, or a save-back that failed —
also says so as a notification at export. Headings that repeat their words are labelled by
occurrence ("Fold tests · Second occurrence"), Find a heading filters them, a shown heading names the
printed folio it landed on, and Styles and colors and Import details are folds behind their counts.
A heading with direct formatting (a "docx direct format" style based on a heading style) counts as
that heading.

The study's acceptance asks for the "keeps the original text" warning while navigating to a
heading. The two cannot hold at once: the warning means the document's text was not captured into a
story, and heading navigation reveals text in that story; a save-back failure is known only at
export. `test/panels/outline-occurrence.dom.test.tsx` holds the rest on the real engine.

## Amendment 2026-12-18 — a heading is found across the document's sections

A standalone document has one story per Word section, and the outline counts a heading's occurrences
across the whole document; going to a heading searched the first section's story only, so a heading
in a later section was not found. It now searches every section's story in order
(`headingRangeIn`, `panels/outline-model.ts`) and reveals the range in the story that holds it.
`test/panels/outline-sections.dom.test.tsx` holds it on the real engine.

The study's acceptance was examined again for a reading where the "keeps the original text" warning
and a heading jump hold together, such as loading the heading's story on demand. None exists. The
panel shows the warning exactly when it holds no story of the document, which happens in three ways:
the placement was refused (no frame); the sequential placement found no story under its frame and
poured nothing (`place.ts`, `resolveStoryId`); or the one-batch placement minted no story id. In the
first two the heading's text is not on the canvas, so there is nothing to go to. In the third the
frame holds the text and the label, and export reads the label's sections (`discoverDocs`, then
`exportState`), so the edits are written back: a story found on demand is the one export saves, and
the true line is "Your edits are written back", not the warning. A save-back that fails is known only
when the export runs. DL-26.01 stays unclaimed.

## Amendment 2026-12-18 — the export limits beside the filename

The amendment above leaves DL-26.01 unclaimed because its acceptance, read word for word, asks for
the "keeps the original text" warning while a heading is shown, and that warning holds only when no
story maps back. The study's design names what the warning is for: "keep export limits beside the
filename during navigation". The acceptance's "original-text warning" is read as that export-limits
line, the one place the panel says what Word export does with this document, which shows the
original-text warning whenever that is the case and the true limits otherwise.

- The line sits in the panel's sticky header, under the filename, as a group named "Saving back to
  Word" (`data-doc-export`). It always says what export writes back: "Your edits are written back
  into the .docx when you export it", or, where nothing on the canvas maps back, "Word export keeps
  the original text" with Save a copy.
- When edits are written back it also says what export keeps from the original instead: the
  import's notes drawn approximately here and those not shown here (`exportLimits`,
  `panels/outline-model.ts`; the splice writes neither from its stand-in), and that an edit Word
  cannot take is named in Activity and errors at export (`media.paged.doc/save-back`).
- In the original-text case the export says the same words through `host.notify`, unchanged.

`test/panels/outline-export-line.dom.test.tsx` claims DL-26.01: the second "Fold tests" heading
lands on page 6, the line stays the sticky first block of the scrolled panel, and a placement the
host refused shows the original-text warning there and at export.

## Amendment 2026-12-30 — the outline has no "original text" state

Every Word file is built by the engine's own reader (ADR 631), whose text is always mapped back, and a
refused placement leaves nothing in the document. No document on the canvas can therefore be one whose
export "keeps the original text", and the panel no longer says so: its line states what export writes
back and what it keeps from the original. A placement that is refused says that nothing changed. The
file is written back byte for byte where nothing in it was edited.

## Related

- [ADR 601](601-own-package-container.md), [ADR 600](600-docx-lowered-onto-native-model.md), [ADR 603](603-two-entry-points.md) — the container that carries untouched parts; the lowering that is diffed; where the source bytes come from
- [ADR 007](https://github.com/paged-media/core/blob/main/docs/adr/007-carry-through-rendering-honesty.md), [ADR 017](https://github.com/paged-media/plugin-sdk/blob/main/docs/adr/017-importer-exporter-door-shape.md), [ADR 315](https://github.com/paged-media/plugin-sdk/blob/main/docs/adr/315-isolation-contract.md) — carry-through; the exporter door; why the engine's model bytes are opaque to a plugin
- [ADR 503](https://github.com/paged-media/plugin-sheets/blob/main/docs/adr/503-xlsx-patched-not-regenerated.md), [ADR 652](https://github.com/paged-media/plugin-publish/blob/main/docs/adr/652-idml-save-back-patches.md) — the same rule for XLSX and for IDML
