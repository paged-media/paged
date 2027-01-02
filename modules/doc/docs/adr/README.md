# Architecture decision records

An ADR records one load-bearing decision that has already been made: what was decided, what
in the code shows it, and what it obliges other code to do. It is a record, not a proposal.
When the code stops matching a record, the body is left as it is and a dated amendment is
added at the end.

ADR numbers are unique across the paged-media repositories, so a number names the same
record wherever it is cited. New records in this repository use 600–649. Lower numbers
cited here belong to other repositories or predate that scheme. Records 600–604 were written
on 2026-10-02 from the code as it stood, for decisions made earlier; their status says so.

| ADR | Title | Status |
|---|---|---|
| [600](600-docx-lowered-onto-native-model.md) | DOCX is lowered onto the engine's native text and style model; there is no Word layout engine | Accepted, recorded retroactively 2026-10-02; amended 2026-10-24 (ADR 617) |
| [601](601-own-package-container.md) | The package container is the plugin's own; the OOXML library is used for typed reads only | Accepted, recorded retroactively 2026-10-02 |
| [602](602-save-back-is-a-byte-splice.md) | Save-back is a byte-level splice into the original file, never a regeneration | Accepted, recorded retroactively 2026-10-02; amended 2026-10-24 (W0, ADR 610) and 2026-12-18 (Direct Layout 26.01: the export line, headings across sections) |
| [603](603-two-entry-points.md) | Two entry points: Open opens the file as the document, Insert places it in a frame | Accepted, recorded retroactively 2026-10-02; amended 2026-10-19 (ADR 606) |
| [604](604-word-is-the-oracle.md) | Microsoft Word is the test oracle | Accepted, recorded retroactively 2026-10-02 |
| [605](605-object-model-and-merge-fields.md) | A placed Word document is an object model; merge fields bind through it | Accepted 2026-10-06 |
| [606](606-skeleton-is-a-native-document.md) | The standalone-open skeleton is a native document built with the engine's model crates | Accepted 2026-10-19 |
| [607](607-the-ooxml-foundation-is-shared.md) | The OOXML foundation is one shared crate, and every package read has a memory budget | Accepted 2026-10-19 |
| [608](608-word-inside-paged-the-editing-model.md) | Word inside paged: the editing model (amends 603: no frame surface) | Accepted 2026-10-24 |
| [609](609-styles-and-theme.md) | Styles and theme: theme colours as a "Word theme" swatch group, theme fonts resolved, references written back | Accepted 2026-10-24 |
| [610](610-save-back-across-sessions-and-new-parts.md) | Save-back across sessions and new parts (amends 602): reopen-then-splice, paragraph styles, styles.xml | Accepted 2026-10-24 |
| [611](611-headers-footers-and-notes-placed.md) | Headers, footers and notes placed: section masters named by the grow rule, notes at their references, in-place header/footer editing | Accepted 2026-10-28 |
| [612](612-fields-and-toc.md) | Fields and tables of contents: Word fields as engine fields, bookmarks as text anchors, Word's TOC entries live, F9 / Shift+F9 and the References panel | Accepted 2026-10-28 |
| [613](613-tracked-changes-and-comments.md) | Tracked changes and comments: Word's revisions as engine changes, comment threads over runs, review markup saved back as Word's (paragraphs written whole, the comment parts made when missing) | Accepted 2026-10-29; extended 2026-11-01 (622, engine 1055); amended 2026-12-18 (26.04; the control bar's Review, Save and Return, 09.60–09.61; Show hidden text as the session's view, engine 1397) |
| [616](616-files.md) | Files: templates as new documents, macros carried, RTF and OpenDocument read onto docx-core, .doc refused, "Save as .docx" | Accepted 2026-10-25 |
| [617](617-pagination-policy.md) | Pagination policy: Word's rules, the engine's first-fit composer | Accepted 2026-10-24, amended 2026-10-25 |
| [618](618-picture-looks-through-the-shared-drawingml-mapper.md) | Pictures' DrawingML looks (fill, outline, alpha, effects) read and lowered through the shared reader and mapper; carried in the IR, reported until anchored frames hold them (amends 606) | Accepted 2026-10-28 |
| [619](619-picture-looks-drawn-on-their-anchored-frames.md) | Pictures' looks drawn on their anchored frames: the pour binds each frame and writes its look through the lowering kit; colours and gradients as document swatches | Accepted 2026-10-29 |
| [620](620-right-to-left-and-east-asian-text.md) | Right-to-left and East Asian text: `w:bidi`, `w:rtl`, the East Asian and complex-script fonts and their size and weight on the engine's direction and script slots, written back where edited | Accepted 2026-10-30 |
| [621](621-word-headings-tag-a-pdf.md) | Word headings tag the PDF and give it an outline: `heading N` styles carry the PDF export tag (engine ADR 1054) | Accepted 2026-11-01 |
| [622](622-word-comment-identity-and-exact-dates.md) | Word comments carry an author identity (`people.xml`) and an exact UTC time (`commentsExtensible.xml`), read and written | Accepted 2026-11-01 |
| [623](623-a-cropped-picture-is-placed-in-its-anchored-frame.md) | A cropped picture is placed in its anchored frame: `a:srcRect` lowered to the picture's placement and set as `imageContentTransform` | Accepted 2026-11-02 |
| [624](624-word-drop-caps.md) | Word drop caps (the framed paragraph) fold into the following paragraph and lower to the engine's paragraph drop cap; the folded block is held on save-back | Accepted 2026-11-02 |
| [625](625-doc-builds-the-engine-model-in-rust.md) | Doc builds the engine's model in Rust and retires the plugin-local IR slice by slice; slice 1 builds body paragraphs with direct formatting as the model's own fields, with no invented named styles | Accepted 2026-11-02; slice 1 implemented, not yet wired |
| [626](626-word-embedded-fonts-reach-the-document.md) | A Word document's embedded fonts (obfuscated `.odttf` parts) are unlocked, held to their own licence and given to the document-font door; the font parts stay byte-identical on save | Accepted 2026-11-08 |
| [627](627-word-shapes-are-anchored-frames-along-their-outline.md) | Word's shapes without text (presets, literal custom geometry) are anchored Rectangle frames drawn along their outline, with `wps:style` completing the look; the engine's anchored frame holds the outline | Accepted 2026-11-08 |
| [628](628-word-charts-drawn-from-their-cached-values.md) | Word's charts are drawn from their cached values by paged.slide's chart layout as anchored groups of outlined frames and labels; the chart parts stay byte-identical on save; the doc wasm's ceiling is 9 MiB; amendment 1: a chart in a table cell is placed and drawn | Accepted 2026-11-08 |
| [629](629-word-smartart-drawn-from-the-saved-layout.md) | SmartArt is drawn from the layout Word saved (the `dsp:drawing` part) as an anchored group of shapes and text frames; shapes take every Annex D preset through `dml-geom`; the diagram parts stay byte-identical on save; amendment 2: a diagram in a table cell is placed and drawn | Accepted 2026-11-08 |
| [630](630-story-view-and-story-map.md) | Story view: the same story as continuous text in a module view, written through the engine (no second text model); Story Map: every story's thread by page, overset and unplaced stories first, a click goes to the frame; next overset story | Accepted 2026-11-14 |
| [631](631-a-word-file-is-a-whole-document.md) | A Word file as a whole Paged document, and back: one Rust door (`doc-file`) for every surface, every document built natively, paragraphs lined up before a save (completes 625) | Accepted 2026-12-30 |
| [632](632-a-word-document-is-edited-without-an-editor.md) | A Word document's objects and commands are the Rust crate `doc-model`, asked by the bundle and by `paged`; breaks, page setup and section headers are engine operations (amends 605, 611, 612, 613, 616) | Accepted 2026-12-30 |
| [633](633-a-word-document-of-its-own.md) | A Word document of its own: a blank document made in Rust, a document kind for the Doc application, paragraph formatting and lists saved into the Word file, a failed save that says so | Accepted 2027-01-02 |

Decisions made in other repositories that this plugin's code rests on are listed in
[`../README.md`](../README.md).

## Proposals

Four proposals concern this plugin: ADR 029, 033, 034 and 035. They are not published yet
and will be added here when they are accepted. Code comments in this repository cite them
by number; this is what each is about, as far as the code and
[`../status.md`](../status.md) show.

- **ADR 029**: standalone open. A Word document becomes the whole document, not content in
  a frame. The entry point as built is recorded in [ADR 603](603-two-entry-points.md); the
  measurements against the proposal's acceptance criterion are in
  [`../reference/acceptance-real-docx.md`](../reference/acceptance-real-docx.md).
- **ADR 033**: headers and footers. Accepted as built in [ADR 611](611-headers-footers-and-notes-placed.md):
  section masters in the skeleton, named by each story's grow rule.
- **ADR 034**: footnotes and endnotes. Accepted as built in [ADR 611](611-headers-footers-and-notes-placed.md):
  native notes at their references.
- **ADR 035**: floating drawings. Accepted as built in [ADR 614](614-floating-objects-and-content-controls.md): a floating
  picture is an anchored frame with its position and wrap.
