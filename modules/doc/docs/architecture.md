# Architecture

How the `paged.doc` plugin is built: Microsoft Word documents (`.docx`, `.dotx`) as content
in a page-layout editor. The reason
behind each choice is in an ADR under [`adr/`](adr/README.md), linked where it applies.

## Crates and packages

The crates sit at the module's root, not under `crates/`; the two TypeScript packages are under
`packages/`. The list after the table gives the dependency direction.

| Crate or package          | What it owns                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `paged-ooxml`             | `platform/shared/ooxml`, shared with slide and sheet (ADR 607). The format-mechanical OOXML layer; nothing in it is Word-specific. `OpcPackage` reads a package within a 1 GiB uncompressed budget into an ordered list of parts, stored decompressed, and writes it back with every untouched part's bytes unchanged. Beside it: the content-type table, the relationship graph, and (feature `dom`) `parse_root`, the bridge to the typed part tree of the third-party crate `ooxmlsdk`. |
| `docx-core`               | Plain serde structs for what the plugin reads of a Word document: body blocks (paragraphs, runs, tables), the style catalogue, sections, notes, headers and footers, pictures. Lengths stay in Word's units. Depends on `serde` only.                                                                                                                                                                                                                                                      |
| `docx-import`             | `.docx` bytes to `docx-core`. Finds the main document, styles, numbering, settings, footnote, endnote, header and footer parts through the relationship graph, parses them with `ooxmlsdk`, and records where each paragraph and run came from in the source XML.                                                                                                                                                                                                                          |
| `docx-lower`              | A pure function from `docx-core` to `LoweredDoc` (`docx-lower/src/ir.rs`): swatches, a style catalogue ordered parents first, one story of blocks, the geometry of every section, diagnostics. `sections.rs` decides which Word sections share a native story; `line_height.rs` holds Word's line height per typeface.                                                                                                                                                                     |
| `docx-export`             | Save-back: the provenance map (`bindings.rs`), the line-up of the document's paragraphs with the file's (`lineup.rs`), the overlay of the document's text onto the lowering (`overlay.rs`), the differ (`diff.rs`) and the byte patcher (`splice.rs`, `rpr.rs`).                                                                                                                                                                                                                           |
| `docx-skeleton`           | Builds the native document with the engine's model crates (`paged-model`, `paged-scene`): pages, masters, styles, stories with their tables, pictures, fields and notes (`body`, `catalog`, `look`), ADR 606 and 631.                                                                                                                                                                                                                                                                      |
| `doc-file`                | The one door for every surface (ADR 631): a Word, RTF or OpenDocument file to a whole `.paged` container (`open`), to page items (`place`) or to text (`text_copy`), and a Word file from such a container (`export`).                                                                                                                                                                                                                                                                     |
| `doc-model`               | The document's objects and commands (ADR 632): what to read, which operations to send, what to answer, for the bundle and `paged-host`.                                                                                                                                                                                                                                                                                                                                                    |
| `docx-js`                 | The one `cdylib`: a forwarding wasm surface over `doc-file` and `doc-model`.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `docx-conformance`        | Test-only: builders that assemble `.docx` packages in memory, the recorded answers of Microsoft Word (`fixtures/*.word.json`), and the integration tests.                                                                                                                                                                                                                                                                                                                                  |
| `packages/doc-host-model` | `@paged-media/doc-host-model`, private: a hand-written copy of the IR types (`src/lowered.ts`), for the outline panel.                                                                                                                                                                                                                                                                                                                                                                     |
| `packages/doc-bundle`     | `@paged-media/doc`. The manifest, `activate(host)`, the engine facade, the importers and exporter, the Word editing chrome, the object model and the outline panel. The only package that touches the host.                                                                                                                                                                                                                                                                                |

- `docx-import` depends on `paged-ooxml` and `docx-core`; `docx-lower` on `docx-core`;
  `docx-export` on `docx-core`, `docx-lower` and `paged-ooxml`; `docx-skeleton` on
  `docx-core`, `docx-lower` and the engine's `paged-model`, `paged-scene` and `paged-store`
  (path dependencies on `engine/core/crates`, built from the same commit, ADR 606);
  `doc-file` on all of them, `doc-model` on `doc-file` and the engine's `paged-module-model`, `docx-js` and the engine's `paged-host` on both. `paged-ooxml` and `docx-import` are the only crates that name an
  `ooxmlsdk` type.
- `docx-skeleton` and `doc-file` depend on engine crates; no crate depends on
  another plugin, and `Cargo.toml` has no git dependency. `deny.toml` denies unknown registries and git sources;
  the contract-import lint rule (`/bunfig.toml`, PM-0003) rejects any import in the packages' non-test
  source files that is outside the contract packages `@paged-media/plugin-api` and
  `@paged-media/plugin-sdk`, the internal shared packages (`platform/shared/*`), this repo's
  packages and `react`
  ([ADR 315](https://github.com/paged-media/paged/blob/main/platform/extensions/docs/adr/315-isolation-contract.md)).
- `doc-bundle` takes the two contract packages and `react` as peer dependencies and
  imports `doc-host-model` through the workspace; the editor builds both from source. The split into Rust semantics, a
  forwarding wasm class and a translating TypeScript package is the shape of
  [ADR 314](https://github.com/paged-media/paged/blob/main/platform/extensions/docs/adr/314-plugin-shape.md).
- Third-party Rust: `ooxmlsdk` 0.16 (feature `mce`), `zip` 9, `quick-xml` 0.41, `wasm-bindgen`
  0.2. `ooxmlsdk` comes from crates.io: the README and several comments call it "vendored",
  but there is no `vendor/` directory and no patch ([ADR 601](adr/601-own-package-container.md)).

## From a `.docx` to native content

```
.docx bytes  (.dotx, .docm, .rtf, .odt: made into one first, doc-file/src/files.rs)
   |  OpcPackage::read, parse_root                         paged-ooxml
   v
DocxDocument, retained package, provenance                 docx-import, docx-core
   |  lower_with(options)                                  docx-lower
   v
LoweredDoc                                                 the Word-side view, kept beside the document
   |  native document: pages, styles, stories, tables      docx-skeleton
   v
.paged container, or a snippet of page items               doc-file
   v
paged-host (command line, scripts, MCP, server)  |  docx-js -> packages/doc-bundle (editor)
```

- **Reading.** `OpcPackage::read` returns a named error for a legacy binary `.doc` or an
  RTF file before the zip reader runs. `parse_root` refuses XML nested deeper than 256
  elements before `ooxmlsdk`'s recursive parser sees it. An unreadable container or an
  unparseable main document is an error; any other part that fails to parse is skipped.
- **Lowering** ([ADR 600](adr/600-docx-lowered-onto-native-model.md)). The plugin has no
  layout engine and paints nothing. Every id in the IR is a complete native token
  (`ParagraphStyle/docx-…`, `CharacterStyle/docx-…`, `Color/docx-RRGGBB`) and every property
  value serialises as the host's value union. Direct formatting becomes a synthesized named
  style (`…/docx-auto-pN`, `…/docx-auto-cN`); document defaults become
  `ParagraphStyle/docx-Default`. Word's layout rules are written as native property values:
  breaks as `paragraphStartParagraph`, keep rules as the `paragraphKeep…` properties,
  first-fit line breaking as `paragraphComposer`, line spacing as `characterLeading`.
- **Document structure** ([ADR 611](adr/611-headers-footers-and-notes-placed.md),
  [ADR 612](adr/612-fields-and-toc.md)). On a standalone open, headers and footers sit on
  section masters the skeleton writes and the grow rules name, notes at their references,
  fields as live engine Word fields, bookmarks as text anchors, Word's TOC entries with live
  page numbers. An inserted document leaves headers, footers and notes unplaced. A floating
  picture is placed inline, without its position and wrap. `LoweredDoc.diagnostics` reports
  what is not placed.
- **The wasm boundary.** Bytes and JSON strings cross it, with no version number: a file in, a
  `.paged` container or a snippet with a report out; a container in, a Word file out.
  `packages/doc-bundle/src/engine.ts` imports the wasm-bindgen glue itself, not through the
  host's wasm loader, and boots the engine for one import or one export, then frees it.

## Two entry points

Both are in `packages/doc-bundle/src/activate.ts` (`open`, `place`) and end in `doc-file`
([ADR 603](adr/603-two-entry-points.md), [ADR 631](adr/631-a-word-file-is-a-whole-document.md)).

**Place.** The command `media.paged.doc.command.placeDoc` ("Place Word document…"), the
panel button and the menu entry `Object/Insert Word document…` pick a file. `doc-file` makes a
snippet of it: one text frame the size of the first section's text area with the whole story, the
first page's floats and text boxes, the styles, the Word file and its faces. The model's `placeDoc`
gives it to the page named, else the one in view, else the first, with `pasteElements`, one undo step. No page is added. On the
command line `paged place` puts the same items where a frame is.

**Open.** The importers `media.paged.doc.importer.docx` and `.odt` open the container `doc-file`
makes with `host.nativeDocument.open`, when the host has that door; otherwise they place the
document as above. The document has one spread, page, text frame and story per native story, with the
fixed ids `docx_sp{k}`, `docx_p{k}`, `docx_f{k}`, `docx_s{k}`; section masters with their headers and
footers; and a grow rule per story, by which the engine adds pages while a story oversets. Nothing is
written after the open.

A Word section that starts a page is a new story. A `continuous` or `nextColumn` section
joins the story before it when the native model can say what Word does there: other left
and right margins become paragraph indents, a column change becomes span or split columns
(`docx-lower/src/sections.rs`). The skeleton and the lowering call the same
`place_sections_with`, so their story indices agree. The page-growth design this rests on
is the subject of ADR 029, a proposal that is not published yet.

## Save-back

`doc_file::export` writes the Word file from the document's `.paged` form
([ADR 602](adr/602-save-back-is-a-byte-splice.md), [ADR 631](adr/631-a-word-file-is-a-whole-document.md)).
The exporter `media.paged.doc.exporter.docx` hands it the document on screen and the colours its
swatches show as.

- The label on the document's frame names the stored Word file and how it was lowered. That file is
  lowered again as the baseline; the stories, tables, masters, notes and styles are read from the
  model (`doc-file/src/read.rs`), as the plug-in host's story read gives them.
- The document's paragraphs are lined up with the file's (`lineup.rs`): by text, then by place
  between the ones found. Each paragraph then edits its own `<w:p>`, a new one is written beside its
  neighbour, a removed one taken out. Without added or removed paragraphs the pairing is by position.
- The overlay puts what the document holds onto the baseline (cells through `overlay_cells`); the
  differ compares the two lowerings into an `EditSet` in lowered `(block, run)` coordinates; those
  resolve through `DocxBindings` to source ordinals; the parts are patched.
- `splice.rs` uses `quick-xml` only to find byte ranges in one streaming pass and copies
  every byte outside them. The patched part goes into a clone of the retained package, and
  `OpcPackage::write` re-emits all other parts unchanged. The ZIP is written anew, so the
  guarantee is per part, not per file. `scripts/build-wasm.sh` fails if `docx-export/src`
  calls the `ooxmlsdk` serializer.
- An edit the patcher cannot place is skipped and named (`docx.save`); the bundle publishes the
  list under `media.paged.doc/save-back`. If the save fails, the editor exports the stored file as
  it is and says so.
- The overlay starts from a copy of the baseline lowering and walks its blocks in order:
  each paragraph block takes the next read-back paragraphs by position (one, plus one for
  each break that split it) and takes their runs: text, character style, and for a run the
  canvas formatted directly an edit style (`CharacterStyle/docx-edit-N`, based on its
  character style, holding the overrides); table blocks are stepped over. The differ and the patcher also handle
  paragraph insert and delete, paragraph properties, table-cell runs, rows and columns. A
  paragraph's runs, body or cell, are diffed character by character (`plan_runs` in
  `diff.rs`): each Word run is left alone, edited in place (text, and its look merged into its
  own `<w:rPr>` by `rpr::merge_rpr`), removed, or split into copies of itself
  (`SplitRun` / `SplitCellRun`, `splice::split_run`; a run holding more than text is not
  split). Cells are overlaid from their `text` and, where the engine has it, their styled
  `paragraphs` read (`overlay_cells`).
- Review markup ([ADR 613](adr/613-tracked-changes-and-comments.md), `docx-export/src/review.rs`).
  The overlay also carries each read-back run's review markup (change, format change,
  comments) and each paragraph's mark and property change. Before it, `review::prepare` lines
  the read-back paragraphs up with the blocks: a tracked paragraph mark inserted in paged folds
  two read-back paragraphs into one block, one removed takes a block's slot with that block
  unchanged. After it, `dirty_blocks` picks the body paragraphs whose review markup changed (or
  that hold some and were edited); the differ sees them as they were (`masked`). Before the run
  patcher, `write_paragraphs` writes each of them whole: its `<w:p>` start tag and `<w:pPr>` (the
  paragraph edit merged in, the mark's change and `w:pPrChange` rewritten), every run with the
  `<w:rPr>` of the Word run its text came from, wrapped in `w:ins` / `w:del`, its `w:rPrChange`
  kept or written, comment ranges and references where the read-back comments start and end,
  bookmarks in place; a join's second `<w:p>` is marked and removed after the run patcher
  (`remove_joined`). `save_comments` then rewrites `comments.xml`, `commentsExtended.xml` and
  `commentsIds.xml` from the read-back threads, keeping unchanged comments byte for byte and
  making missing parts with their relationship and content type. A paragraph holding a field,
  note, picture, link, content control, move or page break is refused and named.

## Objects and commands

The object kinds, and the commands that need no caret, are answered by `doc-model`
([ADR 632](adr/632-a-word-document-is-edited-without-an-editor.md)) over the shared module protocol
(engine ADR 1582): `src/model.ts` in the editor, `paged-host`'s `modules/doc.rs` everywhere else. It
finds the documents by their labels in the item tree, lowers the stored Word file, and finds where a
lowered block, run or cell is in the native text (`places.rs`; tables by what is in them,
`doc-file/src/tables.rs`). A write checks that the text there is still what the file says, patches the
file, and changes the text, the part and the label in one batch.

Breaks, page setup and the header and footer options are engine operations (engine ADR 1581). The
commands on a selection, the review chrome and the panels are the bundle's; `paged` says so when it is
asked for one.

## Where data is stored

- **In the document:** ordinary native content, plus a metadata envelope on one frame,
  `{ v: 1, data: { part, blocks, fileName, midPageColumns, tableParagraphs, carriesFonts } }`
  (and `sections` after an open). The object type `wordDocument` matches a frame whose `data.part` is
  a string. A placement's label names no stories: its text is the frame's own story.
- **As container parts** in the plug-in's namespace: the Word file (`sources/<sha256>.docx`); the
  faces the file embeds under `paged/core/fonts/`.
- **In memory, for the session:** which document was opened or placed last, and the lowering for the
  panel. A save needs neither, so it works in any session.

## Host doors

| Door                                                                                   | What the plugin uses it for                                                                                                 |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `host.contribute.panel`, `.command`, `.menu`                                           | the "Document outline" panel, one command, one menu entry (skipped when the host has no menu door)                          |
| `host.contribute.importer`, `.exporter`                                                | open a `.docx` or `.dotx`; save a `.docx`                                                                                   |
| `host.contribute.objectType`, `.editContext`                                           | the `wordDocument` type; its double-click edit context names the host's own tools `paged.tool.type` and `paged.tool.select` |
| `host.document.mutate`                                                                 | a placement (`pasteElements`), pasted RTF, and the Word chrome's own edits                                                  |
| `host.document.meta`, `.collection("pages")`, `.hitTest`                               | the page to place on; the story of the new frame                                                                            |
| `host.documents.exportPaged`, `host.document.swatchDisplay`                            | the document and the colours it shows, for the exporter                                                                     |
| `host.nativeDocument.open`                                                             | open a file as the document                                                                                                 |
| `host.parts.read`, `host.parts.write`                                                  | the stored file, for the object model                                                                                       |
| `host.diagnostics.set`                                                                 | what reading a file said (`media.paged.doc/file`), and the `/save-back` and `/embedded-fonts` keys                          |
| `host.shell.pickFile`, `.openPanel`, `host.selection.set`, `host.supports`, `host.log` | pick a file; open the panel; the panel's "Select" button; probing optional doors; logging                                   |
| `host.contribute.marginBand`, `.statusItem`, `.keybinding` (scoped)                    | doc ADR 613: the review balloons beside the page, the Track Changes status item, Cmd+Shift+E and Cmd+Alt+M                  |
| `host.document.collection("trackedChanges" / "comments")`, `host.viewport.revealText`  | the Review panel's and the band's changes and threads; Next / Previous select the change or comment                         |

The manifest declares `document` (read `broad`, write `scoped`,
`readNative`, `openNative`), `rendering` (`hitTest`), `editContext` (`wordDocument`),
`clipboard: "none"` and one wasm module, `bin/docx_js_bg.wasm`, with a `maxBytes`.

## Build and test

- `bash scripts/build-wasm.sh` builds `docx-js` for `wasm32-unknown-unknown` with the
  `wasm-doc` profile (release, with ooxmlsdk compiled for size), checks that the
  `wasm-bindgen` CLI equals the version in `Cargo.lock`, runs `wasm-bindgen --target web`
  into `packages/doc-bundle/bin/` (gitignored) and, if present, `wasm-opt -Oz`. It fails
  above 100 000 000 bytes and above the manifest's `maxBytes`.
  `.github/workflows/publish.yml` runs it, then `pnpm -r build`, then publishes
  `@paged-media/doc` under the `canary` tag unless that version exists.
- Rust lane: `.github/workflows/rust.yml` runs `cargo fmt --all --check`, clippy with
  warnings as errors, `cargo deny`, `cargo nextest run --workspace --profile ci` and the
  wasm build. Most tests are in `docx-conformance/tests/` and call the crates natively. The
  tests of layout rules read Word's recorded answers and need neither Word nor the host
  engine ([ADR 604](adr/604-word-is-the-oracle.md)). Two lanes over real Word files are
  ignored by default (`#[ignore = "corpus: docx"]`) and need the private corpus:
  `real_word_corpus.rs` and `poi_corpus.rs`. `PAGED_CORPUS_DIR=<corpus root> cargo nextest
run --profile corpus --run-ignored only` runs them (`docs/development/testing.md` at the
  repository root).
- TypeScript lane: `pnpm test` runs the import lint, then `bun test` in both packages;
  `.github/workflows/vitest.yml` adds a typecheck and a manifest check with the published
  `@paged-media/plugin-cli`. The unit tests use recording hosts and stub engines; the specs under
  `test/headless/` run the real engine and the module's wasm, which `scripts/build-wasm.sh` makes.
- The `scripts/word-*-probe.sh` scripts put the questions to desktop Microsoft Word on
  macOS; the fixtures record their output. `tooling/oracle/office/word/real-docx-acceptance.sh` needs an editor
  checkout; its results are [`reference/acceptance-real-docx.md`](reference/acceptance-real-docx.md).
