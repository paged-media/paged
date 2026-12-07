# Architecture decision records

An ADR records one load-bearing decision that has already been made: what was decided, what
in the code shows it, and what it obliges other code to do. It is a record, not a proposal.
When the code stops matching a record, the body is left as it is and a dated amendment is
added at the end.

ADR numbers are unique across the paged-media repositories, so a number names the same
record wherever it is cited. New records in this repository use 1300–1399, from 2026-11-13
([PM-0020](../../../../docs/adr/PM-0020-engine-adr-range.md)); 1000–1099
([PM-0012](../../../../docs/adr/PM-0012-engine-adr-range.md)) is full, and its unused numbers
stay unused. 100–199 is full too, and the
records 200–209 written after it keep their numbers. The records below
100 predate that scheme and keep their numbers; the numbers missing between them belong to
other repositories. Records 100–124 were written on 2026-10-02 from the code as it stood,
for decisions made earlier; their status says so. Number 122 is reserved for a record that
is not written yet.

| ADR | Title | Status |
|---|---|---|
| [001](001-boa-over-quickjs.md) | Scripting runtime: Boa, reversing the QuickJS decision | Accepted (amended 2026-10-02) |
| [003](003-lcms2-color.md) | Color CMM: one CMM, tintbox, on every target (amended 2026-11-30; was lcms2 native, qcms on wasm) | Accepted |
| [004](004-kurbo-geometry-kernel.md) | Path geometry kernel: kurbo (booleans stay flo_curves) | Accepted (amended 2026-10-02) |
| [005](005-wire-recipe.md) | The wire recipe: every operation self-describing and invertible | Accepted (amended 2026-10-02) |
| [006](006-protocol-coupled-versioning.md) | Protocol-coupled package versioning (`0.<protocol>.<patch>`) | Accepted (amended 2026-10-02) |
| [007](007-carry-through-rendering-honesty.md) | Rendering & save-back honesty: parse-don't-fake, carry-through | Accepted (amended 2026-10-02) |
| [008](008-read-surfaces-first-class-wire-collections.md) | Read surfaces as first-class wire collections | Accepted (amended 2026-10-02) |
| [013](013-in-frame-scenelayer.md) | In-frame plugin rendering via `SceneLayer` (C-1) | Accepted (amended 2026-10-02) |
| [018](018-stage-b-gpu-texture-defer-record-only.md) | C-1 Stage B (shared GPUDevice + plugin GPUTexture): record-only deferral | Accepted (amended 2026-10-02) |
| [019](019-capability-catalog-one-contract.md) | Capability catalog: one generated contract, projected to every surface | Accepted (amended 2026-10-02) |
| [021](021-paged-native-document-model-idml-as-format.md) | Paged-native document model; IDML becomes an import/export format | Accepted (amended 2026-10-02) |
| [026](026-auto-growing-region-chains.md) | Auto-growing region chains: pages grow in core, at composition time | Accepted (amended 2026-10-02) |
| [027](027-incremental-flow-invalidation.md) | Incremental flow invalidation: a complete key, an early stop, and a digest that proves it | Accepted 2026-10-02 (amended 2026-10-02); implemented in part |
| [028](028-pagination-rules-are-engine-owned.md) | Pagination rules are engine-owned and shared by every format | Accepted (amended 2026-10-02) |
| [100](100-two-rasterisers-one-trait.md) | Two rasterisers behind one trait: Vello/WebGPU is the forward surface, tiny-skia the path of record | Accepted, recorded retroactively 2026-10-02; CPU lane superseded by 189 |
| [101](101-display-list-single-intermediate.md) | The display list is the single intermediate; a digest proves two builds produce the same scene | Accepted, recorded retroactively 2026-10-02 |
| [102](102-text-stack.md) | The text stack: harfrust shaping, total-fit line breaking, composers measured against InDesign | Accepted, recorded retroactively 2026-10-02 |
| [103](103-hyphenation-sources.md) | Hyphenation sources and their precedence | Accepted, recorded retroactively 2026-10-02 |
| [104](104-effects-follow-indesign-parameters.md) | Object effects are modelled on InDesign's parameters over one shared mask pipeline | Accepted, recorded retroactively 2026-10-02 |
| [105](105-fidelity-gate.md) | The fidelity gate: CPU raster against a raster of InDesign's own PDF, thresholds that only tighten | Accepted, recorded retroactively 2026-10-02 |
| [106](106-colour-resolved-at-build-time.md) | Colour is resolved to linear RGB at build time; CMYK channels and spot inks ride along | Accepted, recorded retroactively 2026-10-02 |
| [107](107-whole-document-build.md) | Layout is a pure whole-document build; a batch pays for one rebuild | Accepted, recorded retroactively 2026-10-02 |
| [108](108-plugin-raster-tiles.md) | Plugin raster content enters as tiles through the ordinary image lane | Accepted, recorded retroactively 2026-10-02 |
| [109](109-engine-does-no-io.md) | The engine does no I/O and ships no assets; the host registers fonts and profiles | Accepted, recorded retroactively 2026-10-02 |
| [110](110-one-undo-timeline.md) | One undo timeline, by pre-captured inverses | Accepted, recorded retroactively 2026-10-02 |
| [111](111-wire-vocabulary-leaf-crate.md) | The wire vocabulary is one leaf crate, split by feature | Accepted, recorded retroactively 2026-10-02 |
| [112](112-viewer-sdk-is-a-sibling.md) | The read-only viewer SDK is a sibling of the editor wasm, enforced by a dependency audit | Accepted, recorded retroactively 2026-10-02 |
| [113](113-one-typed-door.md) | One typed door drives every surface: wasm, CLI, session and scripts | Accepted, recorded retroactively 2026-10-02 |
| [114](114-interaction-lives-in-the-engine.md) | Interaction lives in the engine: hit testing, selection, gestures, snapping | Accepted, recorded retroactively 2026-10-02 |
| [115](115-worker-boundary-transports.md) | The worker boundary uses three transports | Accepted, recorded retroactively 2026-10-02 |
| [116](116-mutations-lowered-onto-operations.md) | Wire mutations are lowered onto invertible operations | Accepted, recorded retroactively 2026-10-02 |
| [117](117-story-local-text-offsets.md) | Text is addressed by story-local offsets: bytes for edits, characters for ranges | Accepted, recorded retroactively 2026-10-02 |
| [118](118-paged-file-is-a-valid-idml-package.md) | A `.paged` file is a ZIP that stays a valid IDML package | Accepted, recorded retroactively 2026-10-02 |
| [119](119-pdf-export-backend.md) | PDF export is a second backend over the display list | Accepted, recorded retroactively 2026-10-02 |
| [120](120-indesign-is-the-oracle.md) | InDesign is the oracle: a generator authors, InDesign answers, a diff gates | Accepted, recorded retroactively 2026-10-02 |
| [121](121-public-repo-builds-alone.md) | The public engine repo builds and gates without any private repo | Accepted, recorded retroactively 2026-10-02 |
| 122 | Dual licence, per-file header, one contributor agreement | Reserved (not yet written) |
| [123](123-viewer-ships-from-core.md) | The viewer ships from core | Accepted 2026-06-07, recorded here 2026-10-02 |
| [124](124-opacity-masks-native.md) | Opacity masks are a native construct; loss is reported on IDML export | Accepted, recorded retroactively 2026-10-02; amended 2026-10-29 (Clip and the mask's option rows, editor ADR 309) |
| [125](125-snapping-lives-in-the-engine.md) | Snapping lives in the engine | Accepted 2026-10-05; amendment 2 2026-11-13: a held target (acquire 4 px, release 6 px), the current zoom, a fixed ranking by target kind, named targets, margins and columns |
| [126](126-scene-text-in-its-own-face.md) | Scene-layer text draws in its own face | Accepted 2026-10-05 |
| [127](127-fields-and-document-labels-for-data.md) | Field offsets, typing at a field, document labels and delete undo | Accepted 2026-10-05 |
| [128](128-pages-a-merge-can-make.md) | Pages a merge can make: page handles, copied stories, margins | Accepted 2026-10-06 |
| [129](129-pages-and-masters-for-presentations.md) | Pages and masters for presentations: reorder, page labels, page links, snapshot masks, master editing | Accepted 2026-10-06 |
| [130](130-plugin-faces-shadows-and-batch-handles.md) | Scene-scoped faces, a drop shadow on every shape, handles on every batch lane | Accepted 2026-10-06 |
| [131](131-one-address-grammar-and-selectors.md) | One address grammar for every object, with selectors | Accepted 2026-10-06 |
| [132](132-typed-property-schemas-and-virtual-paths.md) | Typed property schemas, virtual paths and one `Set { address, path, value }` | Accepted 2026-10-06 |
| [133](133-locks-and-deletes-follow-indesign.md) | Locks, container deletes and emptied groups follow InDesign | Accepted 2026-10-12; amended 2026-11-29 (deleting a layer deletes its items) |
| [134](134-nested-styles-and-opentype-as-indesign-sets-them.md) | Nested styles and OpenType features as InDesign sets them | Accepted 2026-10-12 |
| [135](135-transparency-targets-and-effect-attributes.md) | Transparency per target, group isolation and knockout, and the effect attributes InDesign writes | Accepted 2026-10-13 |
| [136](136-tables-and-footnote-references-are-characters.md) | Tables and footnote references are characters of their line, and the footnote area sits as InDesign sets it | Accepted 2026-10-13 |
| [137](137-object-style-text-frame-options.md) | A text frame takes the options it does not state from its object style | Accepted 2026-10-13 |
| [138](138-positions-are-exact-sums.md) | A position is the exact sum of the advances before it, rounded once | Accepted 2026-10-13 |
| [139](139-jump-object-and-next-column-wraps.md) | Jump-object and next-column wraps, and how wrapped lines break | Accepted 2026-10-13 |
| [140](140-align-to-baseline-grid.md) | A paragraph aligned to the baseline grid stands each line on the next grid line | Accepted 2026-10-14 |
| [141](141-a-line-may-overrun-its-measure-by-a-sliver.md) | A line may overrun its measure by a sliver; the hyphenation zone does not widen the gaps | Accepted 2026-10-13 |
| [142](142-ragged-text-breaks-by-minimum-raggedness.md) | Ragged text breaks by minimum raggedness, and a line keeps its last word by a share of it | Accepted 2026-10-14 |
| [143](143-object-style-wrap-and-anchoring.md) | An item takes the text wrap and anchoring it leaves out from its object style | Accepted 2026-10-14 |
| [144](144-justified-text-prices-over-shrunk-lines.md) | Justified text prices an over-shrunk line instead of forbidding it | Accepted 2026-10-14 |
| [145](145-a-pages-number-comes-from-its-sections.md) | A page's number comes from its sections, not from `Page@Name` | Accepted 2026-10-14 |
| [146](146-the-gpu-lane-is-held-to-the-cpu-lane.md) | The GPU lane is held to the CPU lane | Accepted 2026-10-14 |
| [147](147-a-rotated-frames-gradient-default.md) | A rotated frame's gradient starts where InDesign puts it | Accepted 2026-10-14 |
| [148](148-dashes-are-laid-out-side-by-side.md) | Dashes are laid out side by side, as InDesign lays them out | Accepted 2026-10-14 |
| [149](149-corners-are-read-per-corner.md) | A frame's corners are read per corner, in InDesign's tokens | Accepted 2026-10-14 |
| [150](150-hashes-and-diamonds-are-marks-along-the-path.md) | Hashes and diamonds are marks along the path | Accepted 2026-10-14 |
| [151](151-which-side-text-wraps-to.md) | Which side text wraps to, and the contour it wraps round | Accepted 2026-10-14 |
| [152](152-a-cells-fill-tint.md) | A cell's fill tint, on the cell and from its style | Accepted 2026-10-14 |
| [153](153-a-paragraphs-line-setting.md) | A paragraph's line setting: auto leading, a lone word, the last line, balance, no break | Accepted 2026-10-14 |
| [154](154-a-placed-pdf-is-drawn-from-its-own-operations.md) | A placed PDF is drawn from its own drawing operations | Accepted 2026-10-14 (amended 2026-10-24) |
| [155](155-column-rules.md) | Column rules: where InDesign draws the rule between two columns | Accepted 2026-10-14 |
| [156](156-how-indesign-numbers-footnotes.md) | How InDesign numbers footnotes: per story, restarted by page, spread or section | Accepted 2026-10-15 |
| [157](157-every-page-numbering-style.md) | Every page-numbering style InDesign offers, formatted as InDesign formats it | Accepted 2026-10-15 |
| [158](158-how-indesign-numbers-a-multi-level-list.md) | How InDesign numbers a multi-level list | Accepted 2026-10-15 |
| [159](159-what-a-committed-change-reports.md) | What a committed change reports, and where a page sits | Accepted 2026-10-15 |
| [160](160-footnotes-in-columns.md) | Footnotes in a frame with columns: under each column, or across the frame | Accepted 2026-10-15 |
| [161](161-a-note-too-tall-for-its-frame.md) | A note too tall for its frame: continued in the next, or its reference moved on | Accepted 2026-10-15 |
| [162](162-the-documents-footnote-options-are-editable.md) | The document's footnote options are editable, and saved as InDesign writes them | Accepted 2026-10-15 |
| [163](163-footnotes-inserted-and-deleted.md) | Footnotes inserted and deleted, over the wire and through a save | Accepted 2026-10-16 |
| [164](164-hyperlinks-deleted-and-edited.md) | Hyperlinks deleted and edited, whatever made them | Accepted 2026-10-16 |
| [165](165-update-table-of-contents.md) | Update Table of Contents, as InDesign writes it | Accepted 2026-10-16 |
| [166](166-a-ruby-wider-than-its-base.md) | A ruby wider than its base, and kana at their proportional widths | Accepted 2026-10-16 |
| [167](167-japanese-lines-and-vertical-text.md) | Japanese lines, and vertical text as horizontal text turned | Accepted 2026-10-16 |
| [168](168-generate-index.md) | Generate Index, as InDesign writes it | Accepted 2026-10-16 |
| [169](169-update-cross-references.md) | Cross-references: a live page number, and Update Cross-References | Accepted 2026-10-16 |
| [170](170-endnotes-as-indesign-writes-them.md) | Endnotes, read and numbered as InDesign writes them | Accepted 2026-10-16 |
| [171](171-pdf-bookmarks.md) | PDF bookmarks, as InDesign exports them | Accepted 2026-10-16 |
| [172](172-editorial-notes.md) | Editorial notes, kept and edited as InDesign keeps them | Accepted 2026-10-16 (a note is a `note` thread, 1055) |
| [173](173-bookmarks-edited.md) | Bookmarks created, renamed, moved and deleted as InDesign does it | Accepted 2026-10-16 |
| [174](174-endnotes-inserted-and-deleted.md) | Endnotes inserted, deleted and converted from footnotes, as InDesign does it | Accepted 2026-10-17 |
| [175](175-table-row-start.md) | A table row starts where its Start Row option asks, as InDesign sets it | Accepted 2026-10-17 |
| [176](176-nested-tables.md) | A table nested in a cell is drawn as any table is, as InDesign draws it | Accepted 2026-10-17 |
| [177](177-table-rows-fit-the-text-area.md) | A frame holds the table rows its text area holds, strokes included | Accepted 2026-10-17 |
| [178](178-footnotes-grow-and-continue.md) | A growing story grows a page for its footnotes, and a note continues from where it stopped | Accepted 2026-10-17 |
| [179](179-chain-frames-of-different-widths.md) | Each frame of a chain sets its lines at its own measure | Accepted 2026-10-17 |
| [180](180-the-repository-is-the-document.md) | The repository is the document; a file is a projection | Accepted 2026-10-18 |
| [181](181-the-viewer-reads-paged-containers.md) | The viewer opens a `.paged` container from its model part, as the editor does | Accepted 2026-10-17 |
| [182](182-tagged-pdf.md) | Create Tagged PDF: stories and paragraphs as InDesign tags them | Accepted 2026-10-18 |
| [183](183-structural-export.md) | The IDML a save writes holds the document's structure as InDesign reads it | Accepted 2026-10-18 |
| [184](184-tracked-changes.md) | Tracked changes kept, accepted and rejected as InDesign keeps them | Accepted 2026-10-18 |
| [185](185-the-wasm-packages-are-workspace-packages.md) | The engine's wasm packages are workspace packages | Accepted 2026-10-18 |
| [186](186-a-mutation-names-the-pages-it-created.md) | A mutation names the pages it created | Accepted 2026-10-18 |
| [187](187-the-wire-describes-itself-as-json-schema.md) | The wire describes itself as JSON Schema | Accepted 2026-10-18 |
| [188](188-snapshots-draw-on-the-worker-gpu.md) | Snapshots draw on the worker's GPU, and a lost device is replaced | Accepted 2026-10-19 |
| [189](189-one-rendering-model.md) | One rendering model: Vello on the GPU, vello_cpu on the CPU | Accepted 2026-10-19 (amended 2026-10-19) |
| [190](190-a-placed-svg-draws-its-filters.md) | A placed SVG draws its filters | Accepted 2026-10-19 (amended 2026-10-20, 2026-10-24) |
| [191](191-a-group-transforms-about-its-box.md) | A group transforms about its box | Accepted 2026-10-19 |
| [192](192-a-reflection-reads-as-the-flip-with-the-smaller-turn.md) | A reflection reads as the flip with the smaller turn | Accepted 2026-10-19 |
| [193](193-page-item-snippets.md) | Page-item snippets: what Copy takes and Paste puts back | Accepted 2026-10-19; amendment 1 2026-11-13: the Alt-drag previews the copy it commits, the press's modifiers begin the gesture; amendment 2 2026-11-13: an Alt-drag copy is all or nothing (1302) |
| [194](194-deleting-a-style-moves-its-text-to-the-root-style.md) | Deleting a style moves its text to the root style | Accepted 2026-10-19 |
| [195](195-the-state-hash-covers-the-whole-model.md) | The state hash covers the whole model | Accepted 2026-10-19 |
| [196](196-fitting-alignment-takes-idml-anchor-names.md) | Fitting alignment takes IDML's anchor point names | Accepted 2026-10-19 |
| [197](197-undo-restores-the-model-exactly.md) | Undo restores the model exactly | Accepted 2026-10-19 |
| [198](198-a-link-that-resolves-to-nothing-is-missing.md) | A link that resolves to nothing is missing, however it was placed | Accepted 2026-10-20 |
| [199](199-a-changed-number-is-written-as-the-f32-it-is.md) | The IDML writer spells a changed number as the f32 it is | Accepted 2026-10-20 |
| [200](200-threading-returns-and-unset-margins.md) | Threading drops the target's empty story; "\r" is a paragraph return; an unset margin reads as laid out | Accepted 2026-10-20 (amended 2026-11-18: `deleteFrame { withStory }` takes the story the frame alone held) |
| [201](201-ascent-is-the-os2-typographic-ascender.md) | A face's ascent is its OS/2 typographic ascender | Accepted 2026-10-20 |
| [202](202-the-outer-cells-edges-are-the-table-border.md) | A table's outer cells' edges are its border | Accepted 2026-10-20 |
| [203](203-a-frames-effects-apply-to-its-picture.md) | A frame's feathers and interior effects apply to its picture | Accepted 2026-10-20 |
| [204](204-a-feather-fades-the-stroke-and-the-text.md) | A feather fades the frame's stroke and a text frame's text | Accepted 2026-10-20 |
| [205](205-a-snapshot-is-drawn-as-the-exports-draw-it.md) | A snapshot is drawn as the exports draw it; only the canvas shows its markers | Accepted 2026-10-20 |
| [206](206-a-text-read-reports-the-effective-value.md) | A caret or text range reads the effective value, not the local override | Accepted 2026-10-20 |
| [207](207-an-undecoded-link-is-not-a-missing-link.md) | An undecoded link is not a missing link | Accepted 2026-10-20 |
| [208](208-a-data-uri-carries-its-picture.md) | A data URI carries its picture; a picture in the text is a listed link | Accepted 2026-10-20 |
| [209](209-a-picture-is-sampled-in-image-space.md) | A picture is sampled in image space, not where the atlas put it | Accepted 2026-10-21 |
| [1000](1000-a-template-policy-lives-in-labels.md) | A template policy lives in labels, and operations are checked against it | Accepted 2026-10-22; amended 2026-10-23 (module fields), 2026-10-24 (styled values, alternates) |
| [1001](1001-the-session-has-a-role-and-refusals-are-typed.md) | The session has a role; permissions are checked at three doors; refusals are typed | Accepted 2026-10-22; amended 2026-10-24 (two more value kinds) |
| [1002](1002-xml-tags-carry-template-fields.md) | XML tags carry template fields, and the XML structure is written | Accepted 2026-10-23 |
| [1003](1003-a-placed-pdf-shows-the-page-the-document-names.md) | A placed PDF shows the page the document names | Accepted 2026-10-23 |
| [1004](1004-a-follow-up-write-can-join-the-step-that-provoked-it.md) | A follow-up write can join the undo step that provoked it | Accepted 2026-10-23 |
| [1005](1005-a-raster-is-read-by-paged-raster.md) | A raster is read by `paged-raster`, and a TIFF through `tiff` | Accepted 2026-10-24; note 2026-10-24 (the frame's intent, ADR 1032); note 2026-10-28 (the remaining codecs, ADR 1038) |
| [1006](1006-fill-rule-is-a-native-property.md) | The fill rule is a native property | Accepted 2026-10-24 |
| [1008](1008-an-items-effects-are-an-ordered-stack.md) | An item's effects are an ordered stack | Accepted 2026-10-25; note 2026-10-29 (the kinds described in the catalog, editor ADR 309; Photoshop styles mapped, ADR 1044); amended by 1099 (the layer-style convention, further instances, `patternOverlay`) |
| [1010](1010-a-group-can-clip-and-be-pasted-in.md) | A group can clip, and a group can be pasted into a frame | Accepted 2026-10-24 |
| [1011](1011-a-page-has-a-place-on-the-canvas.md) | A page has a place on the canvas (artboards) | Accepted 2026-10-25; amendment 1 2026-11-13: a marquee is a rectangle on the canvas, with a mode (intersect, contain) and a scope (document, group) |
| [1014](1014-bindings-live-in-labels-and-the-engine-applies-them.md) | Bindings live in labels, and the engine reads and applies them | Accepted 2026-10-24 |
| [1015](1015-paged-action-the-action-registry.md) | `paged-action`: the action registry, chains, the cache key, and actions in JavaScript | Accepted 2026-10-24; amended 2026-10-24 (`paged.actions.*`) |
| [1016](1016-word-first-fit-composer.md) | Word's first-fit is a composer of its own | Accepted 2026-10-24, amended 2026-10-25 |
| [1017](1017-styled-field-values-and-alternates.md) | A text field takes the styles and breaks its author allows; alternates choose a frame | Accepted 2026-10-24 |
| [1018](1018-word-paragraph-character-and-list-model.md) | Word's paragraph, character and list model: highlight, hidden text, underline kinds, double strike, direct shading and borders, list levels, based-on, Next Style | Accepted 2026-10-24 |
| [1019](1019-geometry-kernels-walk-the-arrangement.md) | The planar arrangement is a face walk; offsets and variable width work on whole paths | Accepted 2026-10-25 |
| [1020](1020-range-comments-with-threads.md) | Range comments with threads: a comment's range is the runs that name it (extends 172) | Accepted 2026-10-29 (a text range is one anchor of several, 1055) |
| [1021](1021-find-and-replace.md) | Find and replace: the caret space, Word's specials and wildcards on `regress`, Replace All as one undo step | Accepted 2026-10-24 |
| [1022](1022-word-document-structure.md) | Word document structure: section first / odd / even masters and odd/even starts (amends 026), Word fields and F9, creating tables of contents, cross-references, bookmarks and index markers | Accepted 2026-10-25 |
| [1025](1025-word-tables-split-rows-and-autofit.md) | Word tables: rows split across frames (`cantSplit` holds), autofit columns, indent, exact rows — behind a policy switch on the table | Accepted 2026-10-30 |
| [1026](1026-masters-based-on-masters.md) | Masters based on masters (four deep, cycles drawn once), override lists and Override on the wire, page items as hyperlink sources | Accepted 2026-10-29 |
| [1027](1027-movie-and-sound-items.md) | Movie and sound items: a frame whose poster the engine draws and whose medium a presentation plays | Accepted 2026-10-30 |
| [1030](1030-every-undo-step-has-a-name.md) | Every undo step has a name, and the timeline is readable | Accepted 2026-10-24 |
| [1031](1031-svg-in-and-out-through-paged-svg.md) | SVG in and out through `paged-svg` | Accepted 2026-10-24 |
| [1032](1032-one-cms-with-intents-and-bpc.md) | One colour API with explicit intents and black-point compensation on every backend | Accepted 2026-10-24 |
| [1033](1033-an-eps-is-drawn-from-its-postscript.md) | An EPS is drawn from its PostScript, by `paged-ps` | Accepted 2026-10-24 |
| [1034](1034-twenty-seven-blend-modes-defined-once.md) | Twenty-seven blend modes, defined once | Accepted 2026-10-24 |
| [1035](1035-a-snapshot-can-draw-a-story-the-document-does-not-hold.md) | A snapshot can draw a story the document does not hold | Accepted 2026-10-27 |
| [1036](1036-a-snippet-carries-opacity-masks-and-names.md) | A snippet carries its opacity masks and item names; an inline PDF is readable | Accepted 2026-10-27 |
| [1037](1037-an-image-frame-has-a-filter-stack.md) | An image frame has a filter stack, evaluated by the kernel twins `paged-kernels` shares with paged.image | Accepted 2026-10-28 |
| [1038](1038-the-remaining-codecs-and-the-layered-tiff.md) | The remaining codecs: GIF, BMP, TGA, JPEG XL and AVIF encode, HDR and OpenEXR floats, and the layered TIFF | Accepted 2026-10-28 |
| [1039](1039-a-symbol-is-drawn-by-its-instances.md) | A symbol is kept once and drawn by its instances: 9-slice, overrides, one PDF form, IDML through labels | Accepted 2026-10-28 |
| [1040](1040-word-change-tracking.md) | Word's change tracking: changes carried by what they changed, recorded while typing, accepted and rejected as each other's opposite, shown by the markup view (amends 184) | Accepted 2026-10-29 |
| [1041](1041-pattern-paint.md) | A pattern is a swatch: a tile of vector items, repeated as a cached raster and written as a PDF tiling pattern | Accepted 2026-10-29 |
| [1042](1042-live-vector-effects-are-stack-entries.md) | Live vector effects are entries of the effect stack: the build draws the effected outline, editing keeps the source, IDML bakes it | Accepted 2026-10-29 |
| [1043](1043-an-item-has-several-fills-and-strokes.md) | An item has several fills and strokes (native appearance), drawn as parts, baked to a group in IDML and restored from its label | Accepted 2026-10-29 |
| [1044](1044-a-photoshop-layer-style-maps-onto-the-effect-stack.md) | A Photoshop layer style maps onto the effect stack: `paged-psd-fx`, losses named | Accepted 2026-10-29; amended by 1099 (lossless both ways) |
| [1045](1045-an-anchored-frame-paints-as-a-free-frame.md) | An anchored frame paints as a free frame does: its look, its picture in its effects, IDML both ways | Accepted 2026-10-29 |
| [1046](1046-a-scene-layer-takes-its-frames-effects.md) | A scene layer takes its frame's opacity, blend mode and effects | Accepted 2026-10-30 |
| [1047](1047-live-shapes.md) | A polygon, a star and a pie stay live shapes: parameters on the item, the outline in IDML, the parameters in a label | Accepted 2026-10-30 |
| [1048](1048-gradient-mesh-and-freeform-gradient.md) | Gradient meshes and freeform gradients are native fills, drawn as a cached raster | Accepted 2026-10-29 |
| [1050](1050-anchored-floats-text-frames-and-objects-in-cells.md) | Anchored floats wrap, sit behind the text and keep clear of each other; anchored text frames; tables and objects in table cells | Accepted 2026-10-30 |
| [1051](1051-paragraph-direction-and-script-font-slots.md) | A paragraph's base direction (logical alignment, indents and tabs, UAX #9 at its level, mirrored right to left) and a run's direction and East Asian / complex-script font slots | Accepted 2026-10-30 |
| [1052](1052-content-controls.md) | Content controls: a range of runs that is a checkbox, drop-down, date or text field; one value set is one undo step | Accepted 2026-10-30 |
| [1053](1053-a-stroke-style-draws-the-stroke-along-the-path.md) | A stroke style draws the stroke along the path: width profiles and Art, Scatter, Pattern and Bristle brushes, the fill kept by a split, IDML baked | Accepted 2026-10-31 |
| [1054](1054-headings-tag-and-outline-a-pdf.md) | A paragraph style's PDF tag is settable and a PDF's outline can come from its headings | Accepted 2026-11-01 |
| [1055](1055-one-comment-model-for-every-module.md) | One comment model for every module: document-level threads with item, page, region and cell anchors, people, orphaning; compatible with Word, Excel, PowerPoint, InDesign and Acrobat (extends 172, 1020) | Accepted 2026-11-01 |
| [1056](1056-one-theme-model-for-every-module.md) | One theme model for every module: twelve colour slots and a font scheme on the document, the original part kept as a source; slices 1 and 2 built (model, encoding, slide import, `theme` collection, set operations) | Accepted 2026-11-01 |
| [1057](1057-a-theme-in-indesign-documents.md) | A theme in InDesign documents: plain swatches for InDesign, the theme in a document label, theme from swatches, font references on styles, presets defined once | Accepted 2026-11-02 |
| [1058](1058-one-font-stack-fontations-pinned-once.md) | Type layers stay on the fontations stack; the stack (harfrust, skrifa) is pinned once in the engine workspace |
| [1059](1059-one-boa-sandbox-and-the-data-scripts-folded.md) | One Boa sandbox (`paged_action::js::sandbox_context`); paged.data's batch runner and script surface are modules of `paged-data-session`, `paged data batch` replaces `paged-data-batch` (amends 1015) | Accepted 2026-11-08 |
| [1060](1060-one-pdf-page-reader.md) | One PDF page reader (`paged-pdf-page`) for the placed PDF and place-as-vectors: page box geometry and blend modes defined once | Accepted 2026-11-08 |
| [1061](1061-a-text-frame-shrinks-its-text-to-fit.md) | A text frame shrinks its text to fit (PowerPoint `normAutofit`): the story keeps its written sizes, the frame names the saved fit, the renderer steps down from it when the text no longer fits; off the wire | Accepted 2026-11-09 |
| [1090](1090-equations-are-a-math-tree-the-engine-sets.md) | Equations are a math tree the engine sets: `paged-math` (tree and TeX-rule layout over a metrics seam), the shared OMML reader in `paged-ooxml`; slice 1 built; amendment 1 the model, the render and the doc and slide import; amendment 2 equations in table cells | Accepted 2026-11-08 |
| [1091](1091-a-text-warp-is-an-envelope-over-the-outlines.md) | A text warp is an envelope over the text's outlines: the shared `prstTxWarp` reader (41 presets, families, adjusts) built, guide curves and the model next | Accepted 2026-11-08 |
| [1092](1092-paged-barcode-the-encoder-without-a-binding.md) | `paged.barcode`: the barcode encoder is reachable from the engine through the script surface, without a binding; the editor draws the symbol | Accepted 2026-11-08 |
| [1093](1093-a-line-stops-inside-its-line-ends.md) | A line stops inside its line ends: `paged_geom::trim` shortens the stroke along its curve under each head (IDML, slide, and doc's Office heads); InDesign's cut per head measured; amendment 2: Office's heads are a line end of the model (`OfficeLineEnd`), drawn by the renderer | Accepted 2026-11-09, amended 2026-11-11 |
| [1094](1094-a-page-over-200-inches-is-written-in-a-larger-user-unit.md) | A page over 200 inches is written in a larger user unit: `/UserUnit` (the smallest whole number), boxes, base CTM, marks and annotations scaled by it | Accepted 2026-11-10 |
| [1095](1095-a-non-printing-item-is-left-out-of-pdf-export.md) | A non-printing item is left out of PDF export: `PipelineOptions::omit_nonprinting`, set by the export build, hides `Nonprinting` items as hidden ones are hidden | Accepted 2026-11-10 |
| [1096](1096-an-office-preset-stays-a-live-shape.md) | An Office preset stays a live shape: the preset programs are the engine's (`paged-preset-geom`, Annex D compiled at build time); a preset live shape on the path item (name, adjust values, box, part, key, glued connector ends), refitted and routed by the engine with exact undo, its handles in the host overlay for every module; pptx, docx and xlsx map onto and off it | Accepted 2026-11-11 |
| [1097](1097-one-loss-report.md) | One loss report: the leaf crate `paged-loss` owns `LossEntry` / `LossSeverity` / `LossReport`; every adapter (SVG, DXF, PDF vectors, PSD styles, DOCX lowering, PDF export, web lowering) maps onto it with its own codes as data; the contract's types are generated from it; the SDK's `lossDiagnostics` is the one translation onto the diagnostics channel | Accepted 2026-11-11 |
| [1099](1099-a-layer-style-is-drawn-by-one-evaluator.md) | A layer style is drawn by one evaluator, from the effect stack: the stack carries every layer-style parameter (optional, absent on InDesign's), `paged-layer-fx` plans and draws the effects as kernel dispatches on a device (paged.image's GPU fold, the CPU device of its CPU fold and of the engine renderer), `paged-psd-fx` maps PSD styles onto and off the stack losslessly, and a PSD's layers are placed as frames (`document.placePsdLayers@1`) | Accepted 2026-11-12 |
| [1300](1300-a-gesture-holds-the-document.md) | A gesture holds the document: while one is active, every write, undo, redo and script from another door is refused whole with the typed `GestureInProgress`; the editor's client orders its own writes after its gesture (`whenGestureIdle`) | Accepted 2026-11-13 |
| [1301](1301-an-edit-scope-is-the-documents-own-nesting.md) | An edit scope is the document's own nesting: `RequestScopeContains` answers whether items lie in an element's subtree (group members, pasted-in children, a text frame's story and what is anchored in it), with the members and the document revision | Accepted 2026-11-13 |
| [1302](1302-a-copy-is-all-or-nothing-and-a-path-follows-its-box.md) | A copy is all or nothing, and a path follows its box: an Alt-drag copies across spreads spread by spread or is refused at the press with `duplicateRefused`; a resize of an item drawn from its path carries the path | Accepted 2026-11-13 |
| [1303](1303-a-press-is-one-call.md) | A press is one call: `BeginGestureAt` hit-tests, changes the selection and begins the gesture against one document state, answering the hit, the selection and the handle, or a marquee | Accepted 2026-11-13 |
| [1304](1304-writes-with-one-coalesce-key-are-one-undo-step.md) | Writes with one coalesce key are one undo step, until another key, no key, a gesture, an undo or `EndCoalesce` | Accepted 2026-11-13 |
| [1305](1305-an-opened-document-reports-its-losses.md) | An opened document reports its losses: `DocumentHandle.losses` (`idml.import.<what>`), and the client's `exportIdml` answers the export's | Accepted 2026-11-13 |
| [1306](1306-the-screen-reports-its-invisibles-and-draws-a-proof.md) | The screen reports its invisibles (`RequestHiddenCharacters`) and the frames' own baseline grids, hides nonprinting items and draws a proof as build options of the live pages, and both lanes draw a page to one screen extent | Accepted 2026-11-14 |
| [1307](1307-a-new-document-can-be-laid-out-in-facing-spreads.md) | A new document can be laid out in facing spreads: `NewBlankDocument` takes `pages` and `facingPages` (page 1 a right-hand page, then pairs; `FacingPages="true"`) | Accepted 2026-11-14 |
| [1308](1308-relinking-a-picture-keeps-its-frame-and-its-size.md) | Relinking a picture keeps its frame and its size: `relinkImage { elementId, uri, bytes? }`, one undo step | Accepted 2026-11-14 |
| [1309](1309-an-item-explains-itself-from-the-model.md) | An item explains itself from the model: `RequestExplain` answers, per text property, the level of the style cascade that wins and the levels it shadows, the lock and visibility reasons, the link, the bindings, the thread and overset, the object style, and what editing a style changes; what the document does not store is said so | Accepted 2026-11-14 |
| [1310](1310-a-composed-line-keeps-its-evidence.md) | A composed line keeps its evidence, and a write has a dry run: `LineLayout::composition` records the measure, natural width, ratio, hyphen, composer and grid shift on every build; `RequestLineEvidence` reads it with the spacing, the break, the hyphenation points and the tightness; `RequestPreview` applies any write to a sandbox copy of the document and answers what it would create, remove and leave, the document untouched | Accepted 2026-11-14 |
| [1311](1311-a-picture-is-decoded-at-the-size-it-is-shown.md) | A picture is decoded at the size it is shown, from one store with a budget: the decoded-picture store both lanes draw from (levels by the draw's device size, a JPEG at its DCT scale, 256 MiB LRU, the GPU's page scenes per scale octave), reported in `perfCounters` | Accepted 2026-11-14 |
| [1312](1312-facing-pages-on-an-existing-document.md) | Facing pages on an existing document: `setFacingPages` lays every page out again with its items, and a facing document's inserted, removed, moved or duplicated page keeps the pairs; undo through `RestoreSpreads`; a one-page master stays one page | Accepted 2026-11-14 (amended 2026-11-14) |
| [1313](1313-an-anchored-picture-has-an-embedded-lane.md) | An anchored picture has an embedded lane (drawn, saved as `<Contents>`, relinked by bytes), and an embedded picture is a link (`LinkSummary.embedded`, `inline:<id>`) | Accepted 2026-11-14 |
| [1314](1314-the-first-page-is-composed-first.md) | The first page is composed first: `LoadDocument.firstPages` answers a provisional document, `ComposeNext` composes the pages in view and then the whole document, which replaces every provisional page; the handle and every step say whether it is final | Accepted 2026-11-14 |
| [1315](1315-a-value-outside-an-enum-is-refused-and-says-what-it-takes.md) | A value outside an enum is refused, and the refusal says what the path takes: every enum row is closed but four open vocabularies (stroke types, kerning methods, text variable types, the RGB policy), a closed row's members are the tokens the engine holds, `paged.set` answers `false` with a warning naming them and `paged.batch` carries the reason; a raw write is refused where the model has no value for the token (amends 132) | Accepted 2026-11-18 |
| [1316](1316-an-object-styles-stroke-weight-reaches-its-items.md) | An object style's stroke weight reaches the items that apply it, as its stroke colour does; the item's own weight wins | Accepted 2026-11-18 |
| [1317](1317-paged-host-the-application-host-every-surface-uses.md) | `paged-host` is the application host every surface uses: the document session, opening with fonts and profiles, one link rule, place, export, render and package moved out of `paged-cli`; their options are serde structs defined once for the CLI's flags and a script's objects; one error type with a kind; notices to a sink; compatibility adapters (`paged-compat-*`) build on it | Accepted 2026-12-06 |
| [1318](1318-a-font-is-one-buffer-and-reloading-holds-no-more.md) | A font is one buffer, and loading a document again holds no more: `FontEntry.bytes` is shared `Bytes` from registry to font table, a face (or profile) registered again is not added again, the font-id memo is pruned per table build; 1000 reloads hold what one does | Accepted 2026-12-06 |
| [1319](1319-scripts-share-one-sandbox-and-reach-documents-through-a-generic-host.md) | Scripts share one sandbox and reach documents through a generic host: every runtime evaluates through `paged-action`'s sliced run, which also stops a busy loop on the host's wall clock; Boa's Annex B is on; `paged_script::plan` plans a write from a JSON value as `paged.set` does; `format_error` is public; `paged-host-api`'s `DocumentHost` (open, create, model, save, close, export, assets, fonts, export profiles, a sandboxed file system, a state slot per adapter) is paged's own, and adapters build on it (amends 001) | Accepted 2026-12-06 |
| [1320](1320-the-indesign-object-model-is-described-generated-and-measured.md) | The InDesign object model of the compatibility adapter is described in TOML (classes, enumerations with their number's provenance, errors), each member bound to paged's own object model, a catalog path, a selector, a host operation, the adapter's own resolver, a no-op, a constant or `unsupported`; `dom-gen` checks it against the catalog, writes the runtime's tables and `ids-dom.json`, and coverage is computed from the bindings; nothing unbound is silent | Accepted 2026-12-06 |
| [1321](1321-the-indesign-oracle-and-the-script-census.md) | The InDesign adapter is measured by a desktop oracle and a script census: `run-script.sh` runs a script in InDesign desktop and reports its result, console and error; the semantics probe records how InDesign's scripting behaves (`paged.ids-semantics/1`); `paged-compat-ids-census` counts the members openly licensed scripts use (`docs/reference/ids-census.json`, a name only from 3 scripts in 2 repositories) and the private lane counts the owner's | Accepted 2026-12-06 |
| [1322](1322-pageds-object-model-references-collections-every-item-units.md) | paged's object model in `paged.*` scripts: a kind's properties are the catalog's rows of its object kind, read and written by their paths; references carry their document and resolve on every access; collections are `paged.*` reads; `everyItem()` and `properties` write as one batch; values in the script's unit and origin; methods call `paged.*` functions; new rows (a frame's story, page, `frameText`, `overflows`; a story's frames; a page's spread and name) and a plain-text `label` kept as IDML's script label; `docs/reference/object-model.json` generated from the catalog; amendment 1: `paged.object` (a reference's JSON as the object again) and plug-ins hold the model (extensions ADR 1112) | Accepted 2026-12-06, amended 2026-12-06 |
| [1323](1323-scripts-open-save-and-export-documents-on-the-application-host.md) | Scripts open, save and export documents on the application host: `paged-script` evaluates sliced, one budget mechanism; `paged-host`'s `App` implements `DocumentHost` (several documents, a mounted sandbox, open/create/save/copy/close/export/render/package/place/fill through the command line's functions, paged's own export profiles), the option types defined once in `paged-host-api`; `paged.open` and the document lifecycle in `paged.*`; `paged script` on `App` with an optional DOC and `--mount`; the CLI ↔ scripting parity table and its byte-for-byte conformance tests | Accepted 2026-12-06 |
| [1324](1324-one-http-server-protocols-are-services.md) | One HTTP server: `paged-serve` is the only crate with HTTP code (hyper on tokio); a protocol is a `Service` of plain requests and responses; a connection keeps its identity and typed state slots; keep-alive, chunked bodies, `Expect: 100-continue`, HTTP/1.0, timeouts, limits, graceful shutdown and a JSON log line per request; instances are threads that own a document host behind a bounded queue, a panic rebuilds the host; `paged serve` is `engine-serve`'s `/run` as a service, `engine-serve` its alias | Accepted 2026-12-06 |
| [1325](1325-indesign-servers-soap-interface-is-a-service.md) | InDesign Server's SOAP interface is a service of the one server (`paged-compat-ids-soap`): a SOAP 1.1 document/literal codec on quick-xml with faults, our own WSDL, results typed from the scripting adapter's values, sessions bound to their connection with InDesign Server's error text, scripts run through the adapter's `run` on the instance's host; `paged ids serve`, `wsdl`, `run`; the adapter layer's dependency guard; which parts come from public documentation and which await a real server | Accepted 2026-12-06 |
| [1326](1326-extendscript-runs-as-extendscript-and-conformance-is-measured.md) | ExtendScript runs as ExtendScript, and conformance is measured against InDesign: `#include` through the sandbox with a line map back to the files (48 and 27 as InDesign raises them), triple quotes and `x \|\| y = z` rewritten line for line, ExtendScript's completion value; `$` member by member; `File`/`Folder` over the sandbox with ExtendScript's paths, encodings and line feeds; the engine's errors with ExtendScript's numbers, names and messages, also in a `catch` block; 15 cases recorded with InDesign (`corpus/ids-scripts`), replayed through pluggable runners on six dimensions and held to the ratchet `ids-conformance.json` | Accepted 2026-12-06 |
| [1327](1327-indesign-documents-are-pageds-own-objects.md) | InDesign's documents, pages, stories and text frames are paged's own objects: the adapter's run embeds paged's object model (`paged_script::embed_on_host`, no global) and maps InDesign's members onto it — `app.open`, documents, pages, spreads, stories, paragraphs, text frames, `save`, `close`, `exportFile` — keeping only InDesign's ids, specifiers, collection protocol, units, text spelling and preset names (High Quality Print onto `standard`); positions go through the item's transform and every paragraph of a style range is one (amends 1322); profiles defined once (amends 1323); `paged ids run --then`; errors 45, 30476, 30481, 30480, 29446, 90884, 90886, 90938; the ratchet at 15 of 15, the cases over SOAP and `paged ids run`, one job one PDF on four surfaces (amends 1320, 1326) | Accepted 2026-12-07 |
| [1328](1328-instances-run-in-supervised-processes.md) | Instances run in supervised processes, with sessions, time limits, an admin endpoint, logs and a home: a call is bytes a `Worker` answers, on a thread or in a child process (`paged internal-instance`, the default) its supervisor restarts after a panic, a crash or a call past the deadline; one dispatcher, sessions bound to an instance (`Sticky`), a port per instance; `--script-timeout` as the script's budget then the supervisor's deadline; the admin endpoint (HTTP and the line commands `ping`, `status`, `kill`); per-instance JSON event logs; the configuration home (`startup/`, `fonts/`, `profiles/`, `logs/`); persistent named engines in `paged-script`; `paged serve` has all of it (amends 1324) | Accepted 2026-12-06 |
| [1329](1329-indesign-servers-command-line-engines-and-uxp-map-onto-the-server.md) | InDesign Server's command line, persistent engines and UXP scripts map onto paged's server: the whole flag table (`flags::FLAGS`, `docs/automation/ids-flags.md`, a test that parses each documented flag; `-iorfile` refused, the undocumented and the inapplicable accepted with a notice), sessions bound to an instance, `-errorlist` kept on the instance, the home and its startup scripts, `#targetengine` onto named engines (`main` anew), UXP's `require("uxp").script.args` and `setResult` on the one object model (amends 1325) | Accepted 2026-12-06 |
| [1340](1340-page-items-are-collections-of-pageds-object-model-that-add.md) | Page items, groups, layers, masters, swatches and styles are collections of paged's object model that add: the kinds' collections (`textFrames`, `rectangles`, `ovals`, `polygons`, `graphicLines`, `groups`, `allFrames`) on pages, spreads, the document, layers, masters and groups; `add(properties)` through the `paged.*` function a collection names, the rest written in the same step; `itemByRange`; the derived rows `frame.spread` and `frame.group`; a reference row written by the object's id | Accepted 2026-12-07 |
| [1341](1341-an-item-transforms-and-fits-in-one-call.md) | An item transforms and fits in one call each: `paged.transformItem` (translate, moveTo, rotate, scale, shear, reflect, matrix about an anchor of the bounding box, of the item's own turned box, or a point; a group's members follow) and `paged.fitFrame` (`CanvasModel::fit_frame_mutation`, the engine's fitting, `FrameToContent`), the test host's `place`; `frame.transform`, `frame.fit` | Accepted 2026-12-07 |
| [1342](1342-the-document-has-rulers-units-origin-zero-point.md) | The document has rulers: `<ViewPreference>`'s units and ruler origin and the zero point are rows of the document, kept through IDML; units `ci`, `ag` and `ruler`; origins `spread` (the spread's top-left), `spine` and `ruler`; `frame.visibleBounds`; protocol 85 (amends 1322) | Accepted 2026-12-07 |
| [1343](1343-a-label-under-any-key-is-plain-text.md) | A label under any key but the plug-ins' `x-paged:` is plain text a script keeps on an item, a page or the document, as InDesign's `insertLabel` writes them (amends 1322) | Accepted 2026-12-07 |
| [1344](1344-indesigns-page-items-and-rulers-map-onto-pageds-model.md) | InDesign's page items, groups, layers, masters, swatches, styles, preferences and rulers map onto paged's model, keeping only InDesign's units, origins, orders, defaults and angle sense; eleven conformance cases recorded with InDesign 20.0.1 including the unit × ruler-origin matrix (26 of 26); the census's weighted coverage (`weightedMembers`, 65.5 %) computed by `dom-gen` and held as a ratchet (amends 1320, 1327) | Accepted 2026-12-07 |

Decisions made in other repositories that this engine's code rests on are listed in
[`../README.md`](../README.md).
