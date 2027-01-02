# Architecture decision records

An ADR records one load-bearing decision that has already been made: what was decided, what
in the code shows it, and what it obliges other code to do. It is a record, not a proposal.
When the code stops matching a record, the body is left as it is and a dated amendment is
added at the end.

ADR numbers are unique across the paged-media repositories, so a number names the same
record wherever it is cited. New records in this repository use 500–549. Record 016 predates
that scheme and keeps its number. Records 500–509 were written on 2026-10-02 from the code as
it stood, for decisions made earlier; their status says so.

| ADR | Title | Status |
|---|---|---|
| [016](016-chart-engine-plotters-chartgeometry.md) | The chart engine: plotters + a custom `DrawingBackend` → frozen `ChartGeometry` IR | Accepted (amended 2026-10-02, 2026-10-19, 2026-10-23) |
| [500](500-own-calculation-engine.md) | The calculation engine is own-built and clean-room | Accepted, recorded retroactively 2026-10-02 |
| [501](501-f64-numbers.md) | Numbers are f64 because Excel's are; exact decimal stays behind a seam | Accepted, recorded retroactively 2026-10-02 |
| [502](502-recalculation-and-spill.md) | Recalculation: a range-keyed graph, deterministic order, spill by fixpoint | Accepted, recorded retroactively 2026-10-02 (amended 2026-10-15, 2026-10-22) |
| [503](503-xlsx-patched-not-regenerated.md) | XLSX is patched, never regenerated | Accepted, recorded retroactively 2026-10-02; amended 2026-10-22 (worksheets patched row by row), 2026-10-23 (chart parts patched or generated, ADR 519) |
| [504](504-publishing-first-scope.md) | Publishing-first scope: pivots, validation and macros are preserved and never interpreted | Accepted, recorded retroactively 2026-10-02; amended 2026-10-23 by 517 |
| [505](505-native-table-and-edit-grid.md) | A sheet on the page is a native table; editing happens in a scene-layer grid | Accepted, recorded retroactively 2026-10-02 |
| [506](506-workbook-in-a-container-part.md) | The workbook is stored whole in a container part | Accepted, recorded retroactively 2026-10-02 |
| [507](507-golden-corpora-coverage-gate.md) | Verification: authored goldens tied to the registry by a coverage gate | Accepted, recorded retroactively 2026-10-02 |
| [508](508-content-addressed-swatches.md) | Workbook colours become swatches at content-addressed ids | Accepted, recorded retroactively 2026-10-02 |
| [509](509-excel-first-dialect.md) | Excel-first formula dialect; locales are data | Accepted, recorded retroactively 2026-10-02 (amended 2026-10-22) |
| [510](510-excel-inside-the-frame.md) | Excel inside the frame: a sheet frame is a window onto the sheet | Accepted 2026-10-22; amends 505 |
| [511](511-typed-entry-is-excels.md) | A typed cell entry is stored the way Excel stores it | Accepted 2026-10-22; amended 2027-01-02 |
| [512](512-range-accelerators.md) | Range accelerators: per-recalc column snapshots, anchored prefixes, exact-match indexes | Accepted 2026-10-22 |
| [513](513-calc-model-amendment.md) | The calculation model: the W1.0 amendment of the frozen types, spill of any array, `@`, 3D references, named LAMBDA, short-circuit, 15 digits, manual calculation | Accepted 2026-10-22; amends 502, 509 |
| [514](514-circular-references.md) | Circular references: a cycle member keeps its last value | Accepted 2026-10-22; supersedes 502's `#REF!` |
| [515](515-structural-edits-shift-preserved-content.md) | A row or column insert or delete shifts the preserved content | Accepted 2026-10-22; extends 503 |
| [516](516-function-library-w3.md) | The function library towards Excel's full set: recorded expected values, numeric agreement, the document-name amendment | Accepted 2026-10-23; extends 507 |
| [517](517-interactive-workbook-features.md) | Validation, what-if, external links, outline and protection are interpreted; pivots stay preserved | Accepted 2026-10-23; amends 504 |
| [518](518-cell-visual-model-and-colour-references.md) | The cell visual model: colour and text-style references, one resolver | Accepted 2026-10-23; amends the frozen style types, extends 503, 508 |
| [519](519-charts-excel-parity.md) | Charts as Excel draws them: plots, every kind, style roles, written back | Accepted 2026-10-23; amends 016, 503 |
| [520](520-document-styles-in-the-frame.md) | The document's styles inside the sheet frame: host panels assign them, the grid draws them | Accepted 2026-10-23 |
| [521](521-files-and-formula-dialect.md) | Files and the formula dialect: macro workbooks, templates, ODS read, CSV export, R1C1 and localized function names | Accepted 2026-10-23; amended 2027-01-02; amends 509 |
| [522](522-placement-views-print-areas-and-chart-delete.md) | Placement kinds: a frame's view and sizing, print areas of several ranges, a deleted chart leaves the file | Accepted 2026-10-23; extends 510, 503 |
| [523](523-conditional-formatting-evaluated-in-the-engine.md) | Conditional formatting: one model, evaluated in the calc engine, drawn the same on both surfaces | Accepted 2026-10-23; amends the frozen types |
| [524](524-excel-named-styles-map-to-document-styles.md) | Excel named styles map to the document's styles: the switch, the mapping table, one fold in the engine | Accepted 2026-10-23 |
| [525](525-document-chart-styles.md) | Document chart styles: roles, a colour-group palette, a workbook default | Accepted 2026-10-23; extends 503, 518, 519, 520 |
| [526](526-hyperlinks-notes-and-pictures.md) | Hyperlinks, notes and pictures: authored by splice, drawn on both surfaces | Accepted 2026-10-24; extends 510, 517; decision 3 amended by 528 |
| [527](527-chart-effects-through-the-shared-drawingml-mapper.md) | Chart gradients and effects onto native items, through the shared DrawingML mapper | Accepted 2026-10-28; extends 519, 525; note 2026-10-29 (the lowering kit, extensions ADR 347) |
| [528](528-threaded-comments-read-and-written-with-their-notes.md) | Threaded comments: read and written together with their legacy notes | Accepted 2026-11-01; amends 526 |
| [529](529-picture-frames-take-crop-and-the-filter-stack.md) | Picture frames take the crop (`a:srcRect`) and the engine's filter stack | Accepted 2026-11-08; extends 526, 527 |
| [530](530-shapes-on-the-page-through-the-shared-geometry-and-mapper.md) | Drawing shapes on the page, through the shared geometry and mapper | Accepted 2026-11-08; extends 526, 527 |
| [531](531-item-hyperlinks-on-the-engines-hyperlink-model.md) | Item hyperlinks: a picture's or shape's click action is the engine's link | Accepted 2026-11-08; extends 526, 530 |
| [532](532-editing-cells-is-a-named-level-with-a-publication-preview.md) | Editing cells is a named level (Frame · Edit cells), left by Done, with a publication preview of the selection | Accepted 2026-11-14; extends 510, 024 |
| [533](533-text-compares-case-insensitively-in-every-script.md) | Text compares case-insensitively in every script, through three folds (names, wide, full), and orders by Excel's collation (the root collation over the full fold, amended 2026-11-30); the Excel differences that remain | Accepted 2026-11-28, amended 2026-11-30; amends the frozen `sheet-core` |
| [534](534-a-workbook-writes-page-refresh-is-part-of-its-undo-step.md) | A workbook write's page refresh is part of its undo step: the refresh joins the write's step (engine ADR 1004), one refresh is one step, and a refresh never writes after an undo | Accepted 2026-12-01; amends the Wave 4 refresh; amended 2026-12-01 (the refreshes other document changes provoke join their steps) and 2026-12-07 (an undo that overtakes a write) |
| [535](535-a-dataset-snapshot-keeps-its-source-and-base-with-the-workbook.md) | A dataset snapshot keeps its source and its comparison base with the workbook (`dataset.json`), and an update is compared typed in the engine (`snapshot_base`, `diff_snapshot`) | Accepted 2026-12-18; extends 506 |
| [536](536-a-table-longer-than-its-page-continues-on-pages-the-engine-adds.md) | A table longer than its page continues on pages the engine adds (engine ADR 026), instead of running off the page | Accepted 2026-12-28; amends 510 |
| [537](537-a-workbooks-page-is-written-by-rust.md) | What a workbook writes on a page is worked out in Rust (`sheet-file`), for every surface | Accepted 2026-12-30; amends 016, 505, 508, 518, 522, 526, 527, 529, 530, 531, 536 |
| [538](538-a-workbook-opens-is-placed-and-written-on-every-surface.md) | A workbook opens, is placed and is written on every surface | Accepted 2026-12-30; amended 2027-01-02 |
| [539](539-the-workbooks-objects-and-commands-are-rust.md) | The workbook's objects and commands are Rust | Accepted 2026-12-30 |
| [540](540-what-is-drawn-with-a-table-carries-its-mark.md) | What is drawn with a table carries its mark | Accepted 2026-12-30 |
| [541](541-a-formula-cell-has-one-value.md) | A formula cell has one value, on the page and in data | Accepted 2026-12-30 |
| [542](542-a-text-typed-into-a-placed-table-stays.md) | A text typed into a placed table stays until the workbook's own value changes | Accepted 2026-12-30 |
| [543](543-what-is-placed-stays-with-its-workbook.md) | What is placed stays with its workbook until it is relinked | Accepted 2027-01-01 |
| [544](544-sheets-and-column-widths.md) | Sheets are moved and copied in the file; column widths are Excel's; a worksheet is a surface | Accepted 2027-01-02 |
| [545](545-a-workbook-of-its-own-has-one-history.md) | A workbook of its own has one history | Accepted 2027-01-02 |
| [546](546-the-worksheet-of-an-application.md) | The worksheet of an application is the sheet itself, drawn by the engine | Accepted 2027-01-02 |
| [547](547-objects-are-edited-in-the-drawing-part.md) | What lies on a sheet is changed in its drawing part | Accepted 2027-01-02 |
| [548](548-a-printed-page-is-a-scene.md) | A printed page is a scene, and the tracks alone divide a sheet into pages | Accepted 2027-01-02 |
| [551](551-cells-are-changed-as-in-excel.md) | Cells are changed as in Excel | Accepted 2027-01-02 |

The measured comparison behind ADR 501 is [`DECIMAL-SPIKE.md`](../../DECIMAL-SPIKE.md) at the
repo root. Decisions made in other repositories that this plugin's code rests on are listed
in [`../README.md`](../README.md).
