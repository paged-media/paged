# Capability register

Before writing a helper, look here. A capability has **one owner**: the lowest layer that
serves every consumer (docs/adr/PM-0017: the built-in modules are part of the core, one build).
A second copy is a bug unless an ADR records why (Excel and PowerPoint chart profiles are the
example).

**Differences belong at the format boundary.** Adobe and Microsoft products behave differently, and
paged keeps those differences, but in the import and export adapters (the IDML, PSD, AI, PDF,
DOCX, PPTX and XLSX readers and writers), which map each format onto and off the one engine model.
The tools, the model, the maths and the panels exist once: a PowerPoint preset, a Word shape and an
Illustrator path are edited with the same host tools; a Photoshop adjustment layer, a Word picture
correction and a CSS filter are the same engine operations. A module keeps only its domain
workflow (the formula engine, the slide show, Data Merge, retouching).

`tooling/single-owner.json` is the machine-readable half: `bun tooling/js/single-owner.mjs`
fails on a new copy of a capability outside its owner, and on a baseline entry whose copy is
gone (run `--write`, so the baseline only shrinks). Closing a duplicate means moving the copy
to the owner, then regenerating the baseline in the same commit.

| Layer                      | What lives there                              |
| -------------------------- | --------------------------------------------- |
| L1 engine model and render | anything visible on a page item               |
| L2 engine crate            | pure, generic Rust                            |
| `platform/shared`          | format-family code (OOXML, DrawingML, ODF)    |
| L3 host and door           | tools and panels that act on any item         |
| L4 module                  | a domain workflow, the oracle's own semantics |

Status: **done**, **partial**, **open**. A row is only done when the ratchet has no baseline for it.

## Enforced by the ratchet

Counts as of 2026-11-11. The rules match every spelling found in the tree (Rust digit separators,
case, `match`-form escapers); before that, several rows read "0 (done)" while copies remained.
Copies in tests and generators count: they are baselined, and move to the owner when the code
they test does.

| Capability                     | Owner                                                                                                                                                                                                                                                                                                                                                                             | Copies outside it (baseline)                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| XML escaping                   | `paged_fmt::xml` (`escape_text`, `escape_attr`, `escape_attr_with`); `paged_ooxml::xml` re-exports it; `@paged-media/helpers` `escapeXmlText` / `escapeXmlAttr`                                                                                                                                                                                                                   | 0 (done): a format's difference is an `AttrEscape` setting chosen at its writer (IDML: `'` and whitespace as references; SVG drops control characters; DXF writes them as spaces; data sets escape `'`)                                                                                                                                                                                                                                                                     |
| `[Content_Types].xml`          | `paged-ooxml` `content_types`                                                                                                                                                                                                                                                                                                                                                     | 0 (done, 2026-12-30): every writer moved; the packages thirteen reader tests write by hand are the reader's independent input (the rule's `allow`)                                                                                                                                                                                                                                                                                                                          |
| Roman and alphabetic numbering | `paged-model` `roman` / `alpha` / `repeated_letters`                                                                                                                                                                                                                                                                                                                              | 0 (done): `docx-core` note numbers call `roman` and `repeated_letters` (Word's AA, BB)                                                                                                                                                                                                                                                                                                                                                                                      |
| sRGB transfer                  | `paged-colour-math` (f64 and the `_f32` pair); `paged-color::math` re-exports the f32 pair; `@paged-media/helpers` `srgbToLinear` / `linearToSrgb` (TS)                                                                                                                                                                                                                           | 0 (done); the WGSL sources are allowed. `paged-color`'s Lab keeps a negative (out-of-gamut) channel's sign before calling the shared curve                                                                                                                                                                                                                                                                                                                                  |
| Blend modes                    | `paged-blend` (`compose_twin::Blend` is now `paged_blend::BlendMode`; the formulas in `formulas`)                                                                                                                                                                                                                                                                                 | 0 (done); the wire vocabularies `SceneBlendMode` and `web-render`'s two mirrors, and the ABR wrapper, are allowed. `paged-gpu`'s SVG `feBlend` calls `paged_blend::formulas`, colour burn in the W3C order (`b_color_burn_w3c`)                                                                                                                                                                                                                                             |
| FNV hash                       | `@paged-media/helpers` `fnv1a32` / `fnv1a32Utf16` (TS); `paged_pixel` `fnv1a_64`, `fnv1a_32`, `Fnv1a64` (Rust)                                                                                                                                                                                                                                                                    | 0 (done); mixers that are not FNV-1a (a word hash, the CLI's combined digest, a glyph-id subset tag, the inspect lanes, two GUID mixers) use `paged_pixel`'s constants; two Playwright `page.evaluate` bodies are allowed                                                                                                                                                                                                                                                   |
| CRC-32                         | `crc32fast` (Rust), `@paged-media/helpers` `crc32` (TS)                                                                                                                                                                                                                                                                                                                           | 0 (done, 2026-12-30)                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Base64                         | `base64` crate, `platform/shared/helpers`                                                                                                                                                                                                                                                                                                                                         | 0 (done, 2026-12-30): Playwright `page.evaluate` bodies and the plugin-sdk's own `bytes.ts` (the public SDK cannot import helpers) are the rule's `allow`                                                                                                                                                                                                                                                                                                                   |
| Bézier kappa                   | `paged_geom::KAPPA` / `KAPPA_F32`, `paged_geom::oval_anchors`; `@paged-media/helpers` geometry                                                                                                                                                                                                                                                                                    | 0 (done): `docx-lower`'s oval head takes `KAPPA_F32` (2026-11-11). `paged-model`'s live shapes are allowed (below `paged-geom`)                                                                                                                                                                                                                                                                                                                                             |
| Affine product                 | `paged_model::affine` (as `paged_geom::affine`) / `paged_geom::affine64`                                                                                                                                                                                                                                                                                                          | 0 (done): `compose_matrix` in `idml-import` and `idml-export` and `clip_groups` call `affine::multiply`                                                                                                                                                                                                                                                                                                                                                                     |
| Affine product (TS)            | `@paged-media/helpers` `transform` (`compose`, `invert`, `apply`); `vector-geometry` `applyAffine` / `composeAffine` delegate                                                                                                                                                                                                                                                     | 0 (done, 2026-12-30): the test fixtures and the two e2e specs use helpers too                                                                                                                                                                                                                                                                                                                                                                                               |
| Arc to cubics                  | `paged_geom::ellipse` (`arc_handle`, `arc_split`, `arc_cubics`)                                                                                                                                                                                                                                                                                                                   | 0 (done): `dml-geom`, `slide-chart`, `draw-dxf`, renderer ruby; `paged-model` live shapes are allowed (below `paged-geom`)                                                                                                                                                                                                                                                                                                                                                  |
| PNG encode                     | `paged_raster::encode` / `encode_rgba8_png`                                                                                                                                                                                                                                                                                                                                       | 0 (done): snapshot, GPU surface, introspect. Allowed: decoder tests that encode their input with zune-png. `pptx-core`'s minimal PNG writer stays (the slide crates may not link `paged-raster`); its CRC is `crc32fast`                                                                                                                                                                                                                                                    |
| Resample                       | `paged-resample` (premultiplied; bilinear, Lanczos-3, Catmull-Rom)                                                                                                                                                                                                                                                                                                                | 0 (done): `paged-export-pdf` downsampling (Catmull-Rom), `paged-raster` `decode_rgba8_at` (bilinear)                                                                                                                                                                                                                                                                                                                                                                        |
| Four-point homography          | `vector-geometry` `warp/homography.ts` and the plugin-sdk `transform-box.ts` (the public SDK cannot import platform/shared, and the shared packages do not load the SDK at run time: a worker or a Node test would pull the contract in), `paged-warp` (Rust)                                                                                                                     | 2 (open): `image-engine` smart objects, an image test. The three solves are held to the same numbers (`vector-geometry/test/warp/homography-parity.spec.ts`, `paged-warp/tests/ts_parity.rs`)                                                                                                                                                                                                                                                                               |
| Star and polygon anchors       | `vector-geometry` `star.ts` (`unitLivePolygon`, `starAnchors`, `polygonAnchors`, the star insert), mirror of `paged_model::live_shape`                                                                                                                                                                                                                                            | 0 (done, 2026-11-11): helpers' `star.ts` is gone and the host Polygon tool draws through `unitLivePolygon`; two DOM specs that compute expected points on their own are allowed                                                                                                                                                                                                                                                                                             |
| Colour input                   | panel-kit `ColorInput` (the host `ColorPicker` behind `setHostColorPicker`, a chip and popover when `compact`) / `widgets.ColorPicker`                                                                                                                                                                                                                                            | 0 (done, 2026-11-11): the gradient editor, picture adjustments, theme and view preferences panels, sheet's border colour and data cards, and image's sections all use it                                                                                                                                                                                                                                                                                                    |
| PDF export loop                | plugin-sdk `exportPdfSession` (`host.documents.exportPdf`, the headless harness); the editor client's `exportPdf` beneath the contract                                                                                                                                                                                                                                            | 0 (done, 2026-11-11): paged.publish and the draw and pdf conformance specs export through the door                                                                                                                                                                                                                                                                                                                                                                          |
| Puppet Warp, Liquify           | `paged-warp` (`mesh` outline triangulation, `puppet::solve` / `solve_with`, `liquify` step, `point_map` brush moves shared with the raster tools), under the operations `liquifyPaths` and `puppetWarp` (engine ADR 1556); the preview during a drag runs the same crate through draw's wasm (`trace-js` `warp.rs`, `draw-bundle` `warp-kernel.ts`) as vector-tools' `WarpKernel` | 0 (done, 2026-11-11): the TypeScript Igarashi solver, triangulation and Liquify kernels are deleted; since 2026-12-30 the refit at the end of a drag is the engine's too                                                                                                                                                                                                                                                                                                    |
| Loss report                    | `paged-loss` (`LossEntry`, `LossSeverity`, `LossReport`, `LossLog`; engine ADR 1097), re-exported as `paged_model::report`; the contract's `LossEntry` / `LossSeverity` are generated from it (`wire.d.ts`); SDK `lossDiagnostics` onto the diagnostics channel                                                                                                                   | 6 (open): the DrawingML mapper's sentence losses (`docx-lower` ir, `sheet-chart` ×2, `sheet-js` ×2, `web-render` effects). Done 2026-11-11 (5 before: `paged-svg` `SvgNote`, `draw-dxf` `Note`, the draw bundle's `InterchangeNote`, `pdf-import` `Loss`, `paged-psd-fx` `StyleLoss`); `docx-lower` `Diagnostic` (and its TS twin), `paged-export-pdf` findings and `web-render` counters map onto it too; paged.slide (`pptx.*` codes) and `paged-ps` (`eps.*`) 2026-11-12 |
| Layer styles (effect stack)    | `paged-layer-fx` (engine ADR 1099): the plan and the kernel dispatches of a layer style's effects over the effect stack's layer-style entries (`paged_model::layer_style`), on paged.image's GPU fold and on the CPU device (paged.image's CPU fold, the engine renderer); the PSD boundary is `paged-psd-fx` (lossless both ways; `place` puts a PSD's layers on a page)         | 0 (rule `layer-style-evaluator`, empty baseline): paged.image's own plan and effect bodies (`image-engine` `layers/styles.rs`) and `paged-psd`'s contour and gradient tables deleted 2026-11-12                                                                                                                                                                                                                                                                             |
| A1 column letters              | `sheet_core::refs` (`col_to_a1`, `a1_to_col`, `parse_a1`, `format_a1`; `sheet_xlsx::minimal::a1` and sheet-js `a1_of` call it); `sheet-host-model` `a1.ts` (TS); `paged_model::alpha`, the engine's list numbering and the same bijective base-26, held equal to `col_to_a1` over every column by a sheet-js test                                                                 | 0 (done, 2026-12-30): the showcase driver reads and names cells with `sheet-host-model`. `sheet-parser`'s dialect, `sheet-xlsx` `minimal::col_name`, sheet-js `a1_of`, the private `a1` wrappers of `sheet-xlsx` and the sheet test helpers call sheet-core                                                                                                                                                                                                                 |
| Polyline point reduction (RDP) | `vector-geometry` `simplifyRdp` / `simplifyRdpIndices` (TS: Pencil, Knife, Shaper, Smooth); `paged_geom::kurbo_kernel::rdp_kept` (Rust: `simplify_path`, the centre lines of `paged-trace`)                                                                                                                                                                                       | 0 (done, 2026-12-30). The metrics differ: the TS one measures to the chord segment, the Rust one to the infinite line                                                                                                                                                                                                                                                                                                                                                       |
| Curve fit at a tolerance       | `vector-geometry` `simplify-fit` (`fitCubics`, `simplifyContour`, `simplifyAnchorTable`: Schneider's fit between kept corners)                                                                                                                                                                                                                                                    | 0 (rule `curve-fit-tolerance`, 2026-11-29); `envelope.ts` `fitCubicEnds` is not a copy (one cubic with free inner handles, no tolerance, no split)                                                                                                                                                                                                                                                                                                                          |
| Refusal from Debug text        | none yet: read the typed `WorkerError` (`notPermitted` with `details.permission` and `details.target`; a batch child keeps it typed since engine ADR 1001)                                                                                                                                                                                                                        | 4 (open, 2026-11-29): data's `catalogue.ts` and `template-fields.ts`, doc's and slide's `template-fields.ts` match `NotPermitted { permission: … }` with a regular expression, each beside a JSON fallback; one reader in `platform/shared` replaces the four (panel-kit's `refusalText` reads the kinds but not the permission and target)                                                                                                                                 |
| Layer manifest (PGIL)          | `image-engine` `layers_persist.rs` (`LayerStack::export` / `import`: the version, the layout, the migrations)                                                                                                                                                                                                                                                                     | 0 (rule `layer-manifest-codec`): the object model reads and writes a stored stack with the engine too (image ADR 497)                                                                                                                                                                                                                                                                                                                                                       |
| CSV and TSV reading            | `paged_fmt::delimited` (`records`, `separator`: RFC 4180, a byte-order mark dropped, the separator found); `@paged-media/helpers` `delimitedRows` / `clipboardRows` / `clipboardText` (TS), held to the same cases (`test/delimited.json`)                                                                                                                                        | 0 (rule `csv-reader`, done 2026-12-30): the data store (which read with the `csv` crate; the test holds the reader to it over every text of up to seven of the characters that matter), the data merge source reader, sheet's import with its own delimiter guess, the two readers of pasted TSV, which split a quoted cell with a line end in it, and four in tests and scripts                                                                                            |
| Preflight                      | `paged-preflight` (`paged.preflight`, `paged preflight`)                                                                                                                                                                                                                                                                                                                          | 0 (rule `preflight-rules`, done 2026-12-29, engine ADR 1533): the Export check, the layout check, Publication health, the page lenses, the Document Map, the review inspectors, the Links panel, the publication contract and paged.publish's `preflight` read the engine's findings                                                                                                                                                                                        |
| PDF export profiles            | `paged_host_api::profiles` (`paged.exportProfiles`) and `PdfExportOptions::default`                                                                                                                                                                                                                                                                                               | 0 (rule `pdf-presets`, done 2026-12-30): the Export PDF form starts from the engine's `print` profile (`PRINT_FORM`), the contract check and the Export Center judge that form, and publish's command takes its defaults from its schema, held to the engine's by a test                                                                                                                                                                                                    |
| Find and replace               | `paged-canvas` `find.rs` (`paged.find`, `paged.findReplace`)                                                                                                                                                                                                                                                                                                                      | 0 (rule `find-replace`, done 2026-12-29): the editor sends queries and hit lists                                                                                                                                                                                                                                                                                                                                                                                            |
| Align, distribute, space       | `paged-canvas` `item_ops.rs` (`paged.alignItems`)                                                                                                                                                                                                                                                                                                                                 | 0 (rule `alignment-arithmetic`, done 2026-12-29, engine ADR 1528): panels, scripts and the command line name the operation                                                                                                                                                                                                                                                                                                                                                  |
| Length units                   | `paged_fmt::units` (Rust; `paged_script::object_model::UNITS` is its table), `@paged-media/helpers` `PT_PER_UNIT` / `PT_PER_MM` / `parseLength` (TS)                                                                                                                                                                                                                              | 0 (rule `length-units`, done 2026-12-30)                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Calendar                       | `paged_fmt::calendar` (`days_from_civil`, `civil_from_days`, `utc` for a clock in milliseconds)                                                                                                                                                                                                                                                                                   | 0 (rule `calendar-arithmetic`, done 2026-12-30)                                                                                                                                                                                                                                                                                                                                                                                                                             |
| EPS bounding box               | `paged_sniff::dsc` (`paged-ps` re-exports it)                                                                                                                                                                                                                                                                                                                                     | 0 (rule `eps-bounding-box`, done 2026-12-30)                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Placeable pictures             | `paged_sniff::picture` (`PICTURE_FORMATS`: which files are pictures, and how each is placed), asked of the bytes; `paged_canvas::picture` reads a picture's size and opens one as a document; the catalogue's `pictureFormats` and the SDK's `PICTURE_FORMATS` are generated from it (engine ADR 1537)                                                                            | 0 (2026-12-30; it was in eleven places, by file name)                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Page lists                     | `paged_host::render::parse_page_list`; `@paged-media/helpers` `parsePageList` / `pageSpan` for a field that answers while someone types, held to the same cases (`test/page-lists.json`)                                                                                                                                                                                          | 0 (rule `page-list`, done 2026-12-30): the image export's range field and publish's `pages` read through it, so `7-3` and a page past the end are refused in the editor as on the command line                                                                                                                                                                                                                                                                              |

## Landed (do not redo)

- **Table lowering (2026-11-11):** one native-table op scaffold, the plugin-sdk lowering kit's
  `lowering-table.ts` (`nativeTableInsertOp`, `nativeTableCellId`, `nativeCellTextOp`,
  `nativeCellPropertyOp`, `nativeCellSpanOp`, `nativeRowHeightOp`, and the tab-text fallback
  `nativeTabTextFrameOps`), beside `nativeSwatchMintOps`. Doc's table mutations (`buildTableInsert`, `buildTableCells`, nested tables) and data's lowering
  build through it; the ops are unchanged. `insertTable`'s `word` is model properties, not a Word branch in
  a module: it maps one to one onto `paged_model::Table::word` (`WordTableLayout`: indent, autofit,
  preferred table and cell widths, rows that do not split), only doc's lowering sets it, and the renderer
  reads it as properties (its presence turns on row splitting and autofit). Sheet's minted cell styles are
  gone (2026-11-12, engine ADR 1098, sheet ADR 518 amendment): `sheet_file::page::cell_text` writes a cell's face,
  size, colour, alignment, indent and repeat-fill tab as direct properties on the cell-qualified
  `storyRange`. Doc sets Word's direct formatting the same way everywhere it writes through the mutation
  door (2026-11-12, doc ADR 600 amendments): the Word style a synthesized `docx-auto-*` style stands on,
  then its properties. One rule, `docx_skeleton::body::paragraph_plan`. Since
  2026-12-30 every Word document is built natively by the crate every surface links (doc ADR 631); the
  pour and the placement batch are deleted.
- **Tables, swatches and text properties as operations, in Rust (2026-12-30):** `dml_native::ops` is the
  lowering kit's Rust twin (held to the same `lowering-corpus.json`). `sheet_file::page` writes a
  placed range, its refresh, a chain and a chart through it, for the editor and the host alike
  (sheet ADR 537); sheet's TypeScript translators are deleted.
- **Consolidation pass 2, Rust (2026-11-11):** the oval outline is `paged_geom::oval_anchors`
  (`paged-mutate` re-exports it; IDML writers, snapping, the generators); `slide-resolve` and
  `sheet-js` place shapes through `dml_geom::place` (`Space`, `orient`); the layer colour adjustment's
  HSL is `paged_kernels::cpu::rgb_to_hsl` / `hsl_to_rgb`; OCF packages written from scratch (the blank
  IDML, `.paged`, the generator, the repository projection) go through `paged_ocf::OcfZip` (the
  `idml-export` rewrite raw-copies its source and keeps that layout); the embedded-font sniff and the
  `fsType` table are `pptx-fonts` (`Embedding`, `is_sfnt`, `sfnt_fs_type`), which `paged_ooxml::fonts`
  maps onto `FaceUse`; `web-render`'s `data:` URLs and `sheet-js`'s writer use the `base64` crate.
- **Comments** (engine ADR 1055): one model for every module. Document threads with item, page,
  region and cell anchors; people; tasks, reactions, review state; source blobs; derived
  orphaning; the host Comments panel and canvas pins; slide comments on engine threads; PDF
  comment annotations out (`paged export --comments`) and in (`paged comments`, `paged-pdf-annots`; the PDF
  bundle imports them into the opened document, 2026-11-02), and an unedited imported annotation written back from
  its kept dictionary on the thread's page and point (engine ADR 1055 amendment, 2026-11-08). Oracles: PowerPoint opens the exported slide comments and
  re-saves them with every comment, reply and the resolved state intact; Word's review round trip is recorded in
  `modules/doc/docx-conformance/fixtures/review.word.json`. Excel threaded comments are read and written in
  `sheet-xlsx` (sheet ADR 528) and projected into the engine threads as cell anchors; Excel opens and keeps what
  the panel's reply, edit and resolve produce. Open: starting a thread from the panel on a cell, plain notes as
  threads, Word mentions (Word's own scripting makes none, so no marker is proven), IDML notes. The `comments@1` door is done (`plugin-sdk/src/doors-comments.ts`). Word's `people.xml` and `commentsExtensible.xml` (exact UTC dates) are read and
  written (doc ADR 622); Word opens what paged saves with no repair prompt.
- **OOXML foundation:** one DrawingML theme reader (`paged-ooxml::drawingml::theme`) for sheet
  and doc; content-type and relationship writers (`render`, `patch`) in doc, slide and sheet
  exporters; HSL through `paged_ooxml::colour`; `paged_store::package::read_document` for
  exporters reading a `.paged`.
- **Numbering:** `paged_model::roman` / `alpha`; slide PowerPoint schemes and start values map
  to the engine's numbering format, expression and start.
- **Blend:** `paged-blend`, 27 modes (ADR 1034). **Geometry:** `paged-geom`. **Vector effects:**
  `paged-vector-fx` (ADR 1042, 1053). **Paint v2, pattern, mesh:** ADR 1007, 1041, 1048 exist in
  `paged-model`.
- **Host:** Free Transform, History, Appearance, Effects and Transparency panels, view modes,
  asset export, vector clipboard, Data panel and bind popover, handle and transform-box doors.

## Open, by domain

### Colour

sRGB and linear light: one curve, `paged-colour-math` (`paged-color::math` re-exports the f32 pair;
the ratchet rule is empty). Open: naive CMYK, HSB and ΔE copies in `slide-anim`, `image-conformance`
and the image kernels. Office tint:
one function in `paged-colour-math` (f64; `paged-ooxml::colour` re-exports it, engine ADR 1056), wrappers in
sheet-chart, sheet-format and docx-core. `paged-colour-math` also owns the DrawingML colour-transform chain
(`transform`: lumMod, satOff, tint, shade, alpha …) and `Rgba`, proved bit-identical to the former
`paged-ooxml` code by `tests/oracle.rs`; the `srgb-transfer` single-owner rule baselines the other copies.
The default Office palette is `paged_ooxml::drawingml::theme::OFFICE` (single-owner rule `office-theme-palette`; sheet-chart and sheet-xlsx take it from there; engine ADR 1057 moves the presets into `paged_model::theme::presets`). TS colour: DONE 2026-11-11. HSB, HSL, Lab (one function, `white` D65 or D50) and the harmony rules are `platform/shared/helpers` (`colour.ts`); `vector-geometry` re-exports them beside its k-means, the host `ui` colour fields wrap them in 0..100 units, the Info panel's Lab is `rgbToLab(…, "D50")`, and the Color Wheel's harmonies are the Color Guide's (`harmonyOf`, eight rules, base first), so the two agree. Hex parsing in the gradient editor, swatch row, mesh target, slide show effects and image dialogs is helpers' `hexToRgb`; the public SDK keeps its own (`lowering.ts`).

### Raster, kernels, blend

Blend enums: one, `paged_blend::BlendMode` (the image twin's `Blend` is that type; `compose_twin::from_kernel_id`
resolves `compose.<id>`). Allowed with a reason: the camelCase wire enum `SceneBlendMode` in `scene_layer.rs`,
`web-render`'s two mirrors of it, and the ABR wrapper in `paged-psd` (it adds ABR-only texture modes). Kernel
definitions (engine ADR 1013): the model (`KernelDef` and its types), the `kernel_family!` macro, the ABI assembler (`abi`), the reference prelude and the `conv`, point-op (`linear`, `arithmetic`, `cast`, `boolean`, `relational`, `minmax`, `band`, `adjust`) and `adjust_ext`, `develop`, `compose`, `select`, `stylize`, `gallery` and `blurgal` families are in
`paged-kernels` (`image-kernels` re-exports them; its `reference` / `cpu` features forward to `paged-kernels`); the families only paged.image runs (~10k lines in `image-kernels/families`: gen, geom, warp, morph, resample, render, style, distort, pixelate, gallery_ext) stay, by the
rule in the record, each behind the registry gate and the conformance goldens. Decoders: `paged-export-pdf/image.rs` decodes an encoded-only image through
`paged_raster::decode_rgba8_at_with` (a TIFF or PSD converts through its profile; PNG, WebP and the other
`image` formats are byte-identical to before), and the web bake's PNG writer is `web_render::bake`'s. Not routed, with reasons: the renderer's
`image_decode.rs` keeps `jpeg-decoder` for the DCT-scaled decode of oversized JPEGs (`paged-raster` has no
DCT scaling) and `image::load_from_memory` as the fallback for a file `paged-raster` could not read (HDR);
`pdf-import`'s `encode::png` writes through the `png` crate, whose bytes differ from `paged-raster`'s encoder
for the same pixels, so a move needs a stated reason to change the embedded bytes. `paged-psd-fx`'s adjustment map is paged.image's PSD boundary for adjustment layers (engine ADR 1037, amendment
2026-11-11 (2)), and its layer-style map is the PSD boundary for layer styles, lossless both ways
(`map_layer_style` / `unmap_layer_style`, engine ADR 1099). Layer styles (plan P3.6, done 2026-11-12, engine ADR
1099): ONE evaluator, `paged-layer-fx`, over the effect stack, which carries every layer-style parameter as optional
fields absent on InDesign's (`paged_model::layer_style`; the `LayerStyle` convention, further instances, the
`patternOverlay` kind). Its plan places the effects and its draw issues the `style.*` / `gen.*` / `compose.*` kernel
dispatches (the families moved to `paged-kernels`, their twins shipped under `cpu`) on a device: paged.image's GPU
fold (its own plan and effect bodies deleted; renders byte-identical to before on all 66 Photoshop goldens), the CPU
device of paged.image's CPU fold (which now composites styles without a GPU, held to the same Photoshop table) and of
the engine renderer (`paged-renderer` `module::layer_style`: a frame's layer-style entries drawn from its picture's
alpha). Single-owner rule `layer-style-evaluator` (empty baseline). "Place PSD layers as frames"
(`paged_psd_fx::place`, `RequestPsdLayersPlace`, `document.placePsdLayers@1`, `paged place --layers`, paged.image's
Layer ▸ Place Layers as Frames) is its consumer on the page.
`paged-composition-render` had no consumer and was deleted.
CPU blurs (engine ADR 1013, amendment "Blur"): `paged_kernels::blur` owns the `u8` Gaussians and the box pass with an
explicit `Edge` and `Round`; the effects lane's RGBA and mask Gaussians, the SVG filter's Gaussian and box pass, the
compose masks' box passes and image-gpu's selection feather moved onto it, bit-exact against the old bodies. Allowed,
with reasons in the record: the f32 image-pipeline twin `cpu::gaussian_weights` (already here; other weights),
image-engine Refine Edge's f32 `gaussian`, `psd_vector_mask`'s f32 box feather, the `style::blur` reference twin, and the GPU
blurs (Vello's layer blur, the `conv` and `style` WGSL).
Polygon coverage (engine ADR 1013, amendment "Coverage"): `paged_kernels::coverage::polygons` owns the analytic
four-sub-scanline scan; the lasso (`image-gpu` `SelectionCoverage::rasterize_polygon`) and the region filter's
`rasterize_polygons` call it (one body, bit-exact against the old one), and `masking.rs`' point-sampled
`rasterize_nonzero` (dead outside its own test) is deleted. Allowed, with reasons in the record: `psd_vector_mask`'s
17 × 15-sample scan with the component booleans (fitted to Photoshop's vector masks), the compose masks' binary
one-sample fill (the InDesign effects' masks and PDF stamps), raster type's `ab_glyph_rasterizer` (signed-area
accumulation; its goldens are its own), and vello_cpu for page paths.

### Geometry and vector

Fixed-step f32 flattening is `paged_geom::flatten` (`cubic_point_f64` for the engine crates that measure in double, `paged-canvas` group extents) (renderer stroke/placed-SVG/text-path, compose
mask/dash-fit, text frame shapes; bit-identical, tested against the old copies). Left: `winding.rs`
(`paged-model` sits below `paged-geom`), `image-engine` masking (no engine geometry dependency in the
image bundle) and the tolerance-driven ones (`psd_vector_mask`, kurbo in `paged-ps`). Kappa:
`paged_geom::KAPPA` / `KAPPA_F32`, and `KAPPA` from `@paged-media/helpers` in TypeScript (the full-precision
specs import it; the `paged-gen` samples and the specs that pin a truncated literal stay, allowed).
The TS sRGB curve is `srgbToLinear` / `linearToSrgb` there (four editor and draw copies removed);
`paged-gpu`'s filter tables use `paged_colour_math`; the image conformance twin uses `paged_color::math`.
The f64 samplers of `winding.rs`, `draw-trace`, `slide-anim` and `image-engine` stay (allowed: those crates sit
below or beside `paged-geom`). The IDML
`[f32;6]` product and point map are `paged_geom::affine` (`paged-mutate`, `paged-canvas`, the
renderer); the f64 affine (`[f64;6]`: slide-resolve, pptx-export's `geom`, `dml-geom::live`, `slide-native`, draw-dxf) is `paged_geom::affine64`, product, point map and the inverse (one singularity rule, `|det| < 1e-12`), bit-identical and tested against each old copy (single-owner rule `affine-product`). The f32 inverse's arithmetic is `paged_geom::affine::invert_if` (`paged-mutate`, `idml-export`, `paged-canvas` hit test, `paged-compose`'s `Transform::inverse`); each caller keeps its own singularity test (`|det| < 1e-9`, `< 1e-12`, zero or non-finite), since unifying them would change which matrices invert (single-owner rule `affine-inverse`). Open: `slide-native`'s pattern-tile inverse, which solves the translation in another arrangement (not bit-identical, so left). The `Affine` of
`paged-svg` and `Transform` of `paged-compose` keep their types but their product and point map call
`paged_geom::affine`.
Drawing operations (done, 2026-12-30; engine ADR 1550, draw ADR 379): cutting, erasing, joining,
reshaping and compound paths and the Shape Builder's plan are `paged-vector-ops`, reached as wire
operations and script functions; paged.draw sends them and keeps gestures, handles and panels.
Repeats, patterns, blends and objects on a path (engine ADR 1551, draw ADR 380) are made, updated and
released by `paged-canvas` `model/vector_ops/recipes*` with the placing of `paged-vector-ops`; every
surface sees through the lookup `recipes` which are out of date, the editor only decides when to update.
Live paint, envelopes and perspective (engine ADRs 1552 to 1554, draw ADR 381), new shapes, brush strokes,
Liquify and Puppet Warp, the Symbolism tools, recolouring and graphic styles (engine ADRs 1555 to 1559,
draw ADR 382) are operations the same way. The colour rules of recolouring are `paged_color::harmony`, for
documents and for an SVG file; the harmony wheel angles are also in `vector-geometry` `color-harmony.ts`,
for the Color Guide.
Image Trace is `paged-trace` under the operation `traceImage` (engine ADR 1560, draw ADR 383); the module's
worker runs the same kernel and hands its paths in. Brushes and width profiles are the operations of engine
ADR 1561, their library is the lookup `brushes`.
`modules/draw/docs/engine-operations.md` lists every command, tool and object kind with who does the
work. `paged-host` `modules/draw.rs` answers the module's typed commands and objects without an editor (draw
ADR 384); the ones only an editor runs, with the reason, are in
`engine/core/docs/reference/module-commands.json`.
Brush and along-path (done, 2026-11-12): draw has no TypeScript brush: the operation `applyBrush` writes the `brush` and `widthProfile` entries (since 2026-12-30) and `paged_vector_fx::stroke_style` draws them (the panel has no preview of its own). The arc-length walk, `vector-geometry`'s `along-path` (`measureAnchorRun`, `pointAtFraction`, `distributeAlongPath`), stays TypeScript for the Width tool's preview on a drag (the recipes measure in `paged-vector-ops::along` since 2026-12-30), and it is pinned to `paged_geom::trim` (`run_length`, `point_along`) by the same engine-written fixture, to 2e-3 of a run's length (it flattens into 24 chords per segment). Width and envelope (2026-11-11): the
Width and Envelope Mesh tools preview in TypeScript (a pointer move cannot wait for the engine), so
`vector-geometry`'s `widthFactorAt`, `normalizeWidthPoints` and `envelopePoint` are preview twins pinned to
`paged_model` `WidthProfileParams` and `paged_vector_fx::envelope::envelope_point` by one engine-written
fixture (`paged-vector-fx/tests/it/ts_twins.rs`, `vector-geometry/test/vector-fx-parity.spec.ts`).
`appearance-bake.ts` is deleted (2026-11-11, draw ADR 354 amendment): every host has `document.appearance@1`
(a static SDK feature), the engine bakes several fills and strokes at its IDML boundary, and the engine's
`convertAppearances` turns older documents' stacks and group bakes into the native form (ADR 1559). `dml-native` adopts paint v2 where the
module's items are the engine's own (paged.slide, `Mapper::alpha_stops` / `pattern_swatches`): a gradient
whose stops differ in alpha keeps it as the swatch's opacity stops (ADR 1007; no gradient feather rides
on the item, and a gradient stroke fades too), and an opaque `a:pattFill` as a stroke's pattern swatch
(ADR 1041; the 8 x 8 pt cell as vector items). Open: the doc and sheet lane (`NativeFx` onto the wire,
TypeScript lowerings) still carries the feather and the two-colour mix until its lowerings take opacity
stops and pattern swatches; slide's pattern fill stays a picture of PowerPoint-measured tiles (an engine
pattern would need the slide-grid phase through `pattern_transform` per frame and would move the
goldens); a translucent pattern has no swatch (a tile item paints a colour without alpha). `a:clrChange`
is the filter stack's `colorReplace` (engine ADR 1037, amendment 2026-11-11).
Picture corrections and crop (engine ADR 1037, amendment 2026-11-11): one model, `paged_model::RasterOp`, for a
Word, PowerPoint and Excel picture correction and a CSS `filter:` on a web picture; DrawingML's reader and writer
are `dml-native` (`Mapper::picture_at`, `picture::effects_of` / `splice_blip`, used by slide, doc and pptx/docx
export), CSS's is `web_render::bake::filters`. The crop is `dml_native::crop` (forward for doc, slide,
sheet; inverse for docx-export and pptx-export; single-owner rule `drawingml-crop`, its baseline the tests that
restate the OOXML definition). sheet-xlsx keeps drawings byte for byte and edits no picture, so it writes none.
The stack's evaluator is `paged-image-adjust` (renderer, sheet's in-frame grid, image's `actions@1` `adjust`).
One adjustment model (2026-11-11): `RasterOp` is the superset of Photoshop's adjustment layers (Levels with its
channel records, per-channel Curves, Exposure with offset and gamma, Vibrance, Color Balance, Photo Filter,
Selective Color, Gradient Map, Color Lookup carrying its cube, Develop, white balance); paged.image's adjustment
layers hold RasterOps (`image-engine` `layers::adjust_ops`, its typed model deleted, older documents migrate on open);
Photoshop's blocks map onto and off them in `paged_psd_fx::adjustment` (single-owner rule `psd-adjustment-encoding`);
Photoshop's 8-bit tables are `paged_image_adjust::tables` (rule `photoshop-adjustment-tables`). The image module's
GPU fold keeps its kernels and is pinned to `paged-image-adjust` per kind (`parity_tests`, within 1 level); the
Develop, Color Lookup and Selective Color kernels gained shipped CPU twins for it.
`a:custGeom` / `a:xfrm` writer and the placement maths: `dml-geom::place` (`Xfrm`, `Placed`, `Space`, `xfrm_xml`, `cust_geom`; `pptx-export`'s `geom` re-exports it, `pptx-core::Xfrm` is the same type), for doc and sheet writers too. Pie wedge ×3: examined, left open, they are not copies of one another: `slide-chart`'s `outline` (slide-resolve's and doc's charts, doc ADR 628) builds clockwise-from-12-o'clock `SubPath`s with arcs split at 90° by `ceil(|sweep|/90)`, `sheet-chart` emits a `Primitive::Wedge` that its TypeScript page lowering flattens at 6° steps, and the engine's `pie_anchors` is f32, counter-clockwise from 3 o'clock with a `ceil(sweep/(pi/2) - 1e-9)` split; a shared primitive would move anchors in the last bits and the slide goldens with them, and sheet's would turn from a polygon into arcs (re-examined 2026-11-11, still open). Chart label width: one owner, `dml_chart::measure` (2026-11-11), with the two Office profiles kept apart on purpose: Excel's one advance per character (`EXCEL_ADVANCE_EM`, `sheet-chart`'s geometry and its plotters backend, which had a second copy of the constant) and PowerPoint's digit / separator / letter weights (`slide-chart`, doc's charts). Office automatic series colours: one table, `dml_chart::auto` (2026-11-11): `sheet-chart` (style column 1) and `slide-chart` both had their own, a six-tier cycle and a three-tier cycle, and PowerPoint (16, macOS) draws neither: measured on charts with 5 to 60 series and no paint, it spreads `n / 6 + 1` linear-light shade and tint tiers of each accent over the series (six series are already all a 76 % shade). Excel was not re-checked (its probe was blocked by a dialog); PowerPoint draws Excel's chart engine. Default Office palette and theme readers: `pptx-import` and `slide-resolve` re-examined 2026-11-08 (see the OOXML foundation row): fonts and `SLOTS` shared, the colour reader kept for the unresolved `Color` the goldens rest on.
Line ends (2026-11-09): a stroke shortened under its heads, along its curve, is `paged_geom::trim::trim_run` (engine ADR 1093): the renderer cuts the engine's own line ends with it (IDML, and paged.slide's DrawingML heads through `dml-native`) and Office's heads, paged.doc's included (since 2026-11-12 a Word shape's heads are its anchored frame's own, engine ADR 1093 amendment 3; doc draws none). Office's head geometry (the `sm` / `med` / `lg` sizes, the 2 pt sizing minimum, the `stealth` notch, the `arrow`'s two strokes, the stroke's inset) is the engine's, `paged_preset_geom::heads` (engine ADR 1093, amendment 2; it moved from `docx-lower` to `dml_geom::heads` and then down): the model's line ends carry an Office head (`start_office_head` / `end_office_head`, `paged_model::OfficeLineEnd`) the renderer draws and cuts the line under; `dml_geom::heads` keeps the DrawingML mapping (`office_end`, `line_end`) only; `AnchoredFrame` carries the same two heads.
Office preset shapes (engine ADR 1096, accepted 2026-11-11 with option 2): the preset programs are the engine's. `paged-preset-geom` (L2) holds the 187 Annex D programs as a table compiled at build time (no XML text or reader in any wasm), the one evaluator of guide formulas and paths, adjust handles, connection sites and the live arithmetic (refit, handle drag, connector routing); single-owner rule `preset-guide-formulas`. `dml-geom` keeps the DrawingML side (`read`, `place`, `heads`) and re-exports the evaluator, so slide, doc and sheet call it unchanged; its `the_table_is_annex_d` test holds the table to the XML for every preset. The model's live shape is `Polygon::preset` (`paged_model::live_shape::PresetShape`; `AnchoredFrame::preset` for Word's anchored shapes), refitted, adjusted, dragged and routed by `paged-mutate` (`frameShapePreset`, `frameShapePresetAdjust`, `frameShapePresetHandle`, the follow after a move or resize) through `paged_preset_geom::model`. The pptx, docx and xlsx adapters map `a:prstGeom` + `a:avLst` (and slide's glue, the line ends) onto the fields and back; slide's metadata-label mechanism (`slide-native` `live` follow, `live-presets.ts`, `adjust-handles.ts`) is gone, with a one-time lift of old documents (`slide_native::migrate`); sheet's `page::shapes` keeps a shape across refreshes; the host's live-shape overlay draws every module's preset handles. Since amendment 1 (2026-11-12): a shaded face (`darken`, `lighten` … paths) is part of the preset, painted by the renderer from the live preset (`paged_preset_geom::model::contour_paints`, `ContourFill::shade_srgb`, PowerPoint's sRGB shades; `module::fill_paint_shaded`; single-owner rule `preset-face-shade`), so sheet's `can` / `cube` are live and slide and doc paint their shaded faces; a Word shape's anchored frame is resized by `frameBounds` with its preset refitted (`preset_shape::apply_anchored_bounds`) and docx-export writes the new size (`wp:extent`, `a:xfrm/a:ext`); the sheet session writes the page's presets into the workbook (`writeShapePresets`) after foreign document changes and before a save, so every xlsx save carries them. Open: the slide lift writes one undo step (the host has no write outside the undo history).
Path simplify (examined and merged 2026-11-29): RDP point reduction and Simplify are different capabilities. RDP
(`vector-geometry` `rdp.ts`) thins the freehand samples of the Pencil, Knife, Brush and Shaper. Simplify has one
implementation, the engine's `simplifyPath` op (`paged_geom::kurbo_kernel::simplify_path_with_corners`: anchors at
least as sharp as the corner angle stay corners, the runs between them are refitted by kurbo; at corner angle 0 it is
`simplify_path`). Draw's Apply sends that op with its `cornerAngle`, and its preview asks the engine's dry run
(engine ADR 1310) for the same mutation, so the preview is what Apply writes. Scripts reach the same op as
`paged.simplifyPath(elemId, tolerance, cornerAngle?)`. `vector-geometry` `simplify-fit.ts`
(Schneider's fit) is left to the warp tools' refit after a drag. Rules `rdp-polyline` and `curve-fit-tolerance`.
Draw's TS geometry and vector-tool machines moved to `platform/shared/vector-geometry` and `platform/shared/vector-tools` (C15), so the host `tools` package and draw both import shared packages; draw keeps only its Illustrator workflows in `draw-bundle`.

### Text and fonts

`image-engine` keeps its own harfrust + skrifa shaping and outlines beside `paged-text`: raster type
does not take `paged-text` (it would pull the model and composer into the image wasm, and its
1/64 pt advance rounding is not pixel-identical); the fontations stack is pinned once in the
engine workspace (engine ADR 1058). `pptx-fonts` and `paged-fmt` now live at L2 (`engine/core/crates/pptx-fonts`, `engine/core/crates/paged-fmt`).
Number and date formats: `paged-numfmt` out of `sheet-format`. Embedded-font hand-off (TS,
2026-11-11): `@paged-media/helpers` `giveEmbeddedFonts` / `usableFaces`, used by paged.doc and paged.slide (each
keeps only its diagnostics wording); the dead no-door path (`assets.documentFont@1` is a static SDK feature) is gone.

### Office / OOXML / ODF

Hand-written relationships remain in sheet links and chart_write; `sheet-xlsx` keeps its own
`opc.rs` and `rels.rs`. Theme: one DrawingML reader (`paged-ooxml::drawingml::theme`) and one lowering
onto the engine's `Document.theme` (`dml-native::theme`: the part, the wire form a module's IR carries,
the swatch convention). Slide, doc and sheet use both; doc and sheet send `setTheme` on open and their
theme-coloured swatches follow a slot (engine ADR 1056, slice 4). `pptx-import` reads the font
scheme through the shared reader and keeps its own colour reader (its model holds each slot as an
unresolved `Color`, base and transforms, where the shared `Theme` holds resolved `Rgba` and drops a system
colour without `lastClr`; moving it would change the model, the serialised form and the resolver's input, and
the PowerPoint-verified slide goldens with them, so it stays, with the format scheme for slide's resolver and
slots outside the twelve); `slide-resolve` has no XML reader of a theme (`ThemeIr::of` projects the model, and
`rewrite_theme_xml` splices a part's text), takes `SLOTS` from the shared module, and keeps its key/variant
logic. Decided 2026-11-08. The format scheme is not modelled (ADR 1056,
Amendment 1).
Themes in IDML (engine ADR 1057, built): plain swatches for InDesign, the theme in the document label `x-paged:core.theme`, \"create theme from swatches\", font references on styles, presets owned by `paged_model::theme::presets`.
Writable XML tree: the one writable tree (`XNode`) now lives in `paged_ooxml::tree` (W5; `sheet-xlsx` re-exports it). The other three are not copies of it: `docx-odt`'s `El` is a read-only ODF tree with mixed text, `pptx-export`'s `El` and `docx-export/splice.rs` are byte locators that tolerate malformed text (`paged_ooxml::splice` reports it), so they stay. Minimal `.xlsx` writer: DONE (W5), one `sheet_xlsx::minimal` (package, A1 addressing, inline-string cell) used by `slide-sheet`, `sheet-js` csv and ods. ODF layer
shared between `docx-odt` and `ods.rs`. docProps: DONE (W5, `paged_ooxml::docprops`, PM-0018): read once, kept as document properties (`DocxDocument`, `Presentation`/`Deck`, `XlsxDocument::properties`) and carried into the engine document as the label `x-paged:core.docprops` for doc and slide; sheet has no engine document, a host reads `XlsxDocument::properties`. The parts themselves are untouched on save.

Equations (engine ADR 1090, slices 1 and 2 built): `paged-math` is the neutral math tree and its TeX-rule layout
(fractions, scripts, radicals, n-ary operators, delimiters, matrices, accents) onto glyph runs, rules and strokes
through a `MathMetrics` seam; `paged_ooxml::omml` is the one OMML reader for doc and slide (`m:oMath`,
`m:oMathPara`, transitional and strict; `in_part` for an importer's walk). The model holds an equation as an
inline object of its paragraph (`Paragraph.equations`); the renderer's one metrics adapter and paint are
`paged-renderer` `pipeline/equations.rs` (math face, OpenType `MATH` constants, the math alphabet
`paged_math::alphabet`); doc imports through the native builder, slide through `pptx-import` (the choice of an
equation's alternate content) and `slide-native`. Table cells set and draw their equations as the body does
(ADR 1090 amendment 2). Compared with Word (ADR 1090 amendment 3): sizes and shapes match. Open: a wire door, display
n-ary operators (Word uses the face's display variant, about twice the text's height), a math face that is not face 0 of
a font collection, an equation's depth in a table cell. Text envelope (engine ADR 1091, slices 1 and 2 built): `paged_ooxml::drawingml::textwarp` reads `a:bodyPr/a:prstTxWarp` (41 presets, families,
adjusts) for doc, slide and sheet; `paged_warp::textshape` is the one set of preset guides; the frame's `text_warp` is bent by the
renderer's one pass (`pipeline/text_warp.rs`) over the text's outlines; doc and slide import it. A turned frame bends in its own upright space and
turns its text with it, an anchored frame (a Word text box, SmartArt text) included (engine ADR 1091 amendment 2, ADR 1050 amendment 2026-11-09;
equations turn with their line, ADR 1090 amendment 3). Compared with Word (ADR 1091
amendment 3): the filling presets match. Open: arches and circles (Word keeps the text's size along the arc), a box that fits its
text (`spAutoFit`) before the warp, write-back, handles.

Oracle comparisons of 2026-11-09 (Word, PowerPoint and Excel 16 for macOS), open items they left: an inline object after a
paragraph's last character is anchored before it (doc ADR 627 amendment 3); Word's 10 pt space after for a styles part without
`w:pPrDefault` (same); chart parts without `c:spPr` draw light grey gridlines and no axis lines or tick marks where Office draws
black ones with tick marks (doc ADR 628 amendment 2); a SmartArt without a saved drawing is not drawn (doc ADR 629); `pptx-export`
writes a shrunk body's stored fit, not the one the renderer chose after an edit, and PowerPoint draws the stored one (slide ADR 724
amendment 2); Acrobat was not available for the PDF comment check (engine ADR 1055, amendment 2026-11-09).
ML: the first action over the ML doors is `media.paged.image/remove-background` (extensions ADR 1100, Amendment 1; tested on the fake
provider); `apps/ml-host` runs a user-installed matting runner (`matting` job, Amendment 2), which `mlHostProvider` serves as
`ml.matting@1` while the host's health lists it. Tier-A matting models are open.
Oracle scripts live in `tooling/oracle/` (one place for the InDesign,
Illustrator, Photoshop, Word, PowerPoint and Excel runners; windowless only).

### Slide and Word: what runs without an editor (PM-0026)

The list of every command and kind, checked by a test, is
`engine/core/docs/reference/module-commands.json`; the reason of an editor-only command is there too.
This table says who owns each group. Names are without the module's prefix.

| Owner                                         | Slide                                                                                                                                                                                                                        | Word                                                                                                                                                                                |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Engine operation (engine ADR 1580, 1581)      | new, duplicate and reset slide, change layout, insert placeholder and its style, sections (add, rename, delete), apply theme, SmartArt text, insert video and audio: the command plans one operation                         | `insertBreak`, `setPageSetup`, `setSectionHeaders`: the editor's break, page setup and header commands send them                                                                    |
| Module crate, on every host (engine ADR 1582) | `slide-model`: the four kinds, animations, comments, custom shows, layouts (rename, preserve, delete), move a section, theme references, SmartArt points, shapes, pictures and icons; `slide-file`: PPTX, POTX, PDF, outline | `doc-model`: the four kinds, `placeDoc`, `pasteRtf`, `fillMergeFields`, Track Changes and its views, accept, reject, reply, resolve, delete; `doc-file`: `exportDocx`, `saveAsDocx` |
| Already core                                  | an item's properties, which copy and paste format read and set                                                                                                                                                               | the look of a range of text, styles, lists, notes, fields, bookmarks, tables of contents, new comments: `word.*` are Word's names for them at the selection                         |
| Editor only                                   | the slide show, presenter view and previews, the slide sorter and the other views, the painter's memory, `importPptx`, `exportVideo` (the browser's encoder)                                                                 | every command on the selection or the caret, going to a change or comment, entering a header, the Story view and map, the dialogs                                                   |

Open: the template field kinds of both modules (a form's placeholders, hidden slides and named
paragraphs) are answered in TypeScript only, so a form is filled in the editor or by `paged-node`;
the outline panel reads a paragraph's heading level itself (`panels/outline-model.ts`).

### Lowering

`docx-lower` keeps a plugin-local IR and lowers through TS host commands; the target is Rust
building `paged_model` directly, as slide does (doc ADR 625: a seven-slice plan, the IR retires
slice by slice, the old path stays until the last). Built so far in `docx_skeleton::body` (each proven
against the old pour on the real engine: same text, page count and per-paragraph geometry, same unedited
export): body paragraphs and runs with direct formatting as the model's own fields instead of
`docx-auto-*` styles, lists, drop caps, plain tables (spans, insets, borders, shading, Word layout),
inline and floating pictures with crop and DrawingML looks (shadows, glows, gradients, effect stacks, a hand
port of the lowering kit's translator), text boxes with their looks, live fields and hyperlinks, footnotes
and endnotes (the endnote story and its page), comments and tracked changes, bookmarks, nested tables, breaks
inside a paragraph, headers and footers. They open as a prefilled skeleton when the whole body is native
(`NATIVE_BODY.enabled`, on); no `paged-mutate` is linked into the doc wasm. Still the old pour (the whole
document, never half): content controls, hyperlinked or reviewed fields, an endnote in a table cell. Sheet and
data each have their own lowering. Swatch mints (2026-11-11): one rule, the SDK lowering kit's
`nativeSwatchMintOps` (beside `nativeGradientMintOps`; read the ids first, mint only what is absent, nothing
when the read failed), used by sheet's palette, doc's style swatches, web's bake and data's property colours;
the kit's `nativeHexRgb` is the SDK's hex reader; helpers' `hexToRgb` is its twin, held equal by a test (the shared packages do not load the SDK at run time).

### Charts, data, scripting, PDF

Doc's charts (doc ADR 628) are read by `dml-chart` into slide's chart model and drawn from their cached values by
`slide-chart` (one layout for PowerPoint and Word), as anchored groups; the sheet engine is not linked (doc edits no chart
data yet). The doc wasm's ceiling went to 9 MiB for charts and SmartArt (doc ADR 627 amendment); it links `dml-geom` (doc ADR 629). Slide edits chart data on paged.sheet's
grid and engine through the workbook door (extensions ADR 1102, slide ADR 724 amendment 1; slide's own grid is deleted); the
sheet crates linked into the slide wasm (`slide-sheet`) remain only as the reader, recalculator and writer of chart workbooks. `paged-data-xlsx` reads through `sheet-xlsx` (calamine deleted, W5); CSV ×2 (open: `paged-data-store` links turso and parquet, which `sheet-js` must not; the owner has to be a small leaf crate, and the two readers differ on blank lines, delimiter sniffing and `|`, so it is not a bit-identical swap); two Boa
sandboxes; `data-script` and `data-cli` are folded (W9, engine ADR 1059): `paged-action`'s `js::sandbox_context` is the one Boa sandbox (paged-script uses it too), the script surface and the batch runner are modules of `paged-data-session`, and `paged data batch` replaces the `paged-data-batch` binary. PDF read: the two hayro devices (placed PDF, pdf-import) stay two (different targets) and share `paged-pdf-page` for page box geometry and blend modes (engine ADR 1058, W9); blank IDML / OCF zip writers ×5.

### Host tools and panels (TS)

Module copies to delete or move to the host: draw's gradient annotator and stop machine,
appearance stack, opacity mask, pathfinder, reflect and transform again, live corners and star,
fill/stroke panels, measure, copy appearance, graphic default paint, colour guide, SVG import;
doc's text-format verbs; sheet's format fallback; image's history list and `type="color"` inputs;
slide's adjust handles on `contribute.overlay`; doc's word count.

Status (draw items, one line each; updated as they land):

- Opacity mask: DONE 2026-11-01. The Transparency panel (`transparency-panel.tsx`) and the
  core commands `applyOpacityMask` / `releaseOpacityMask` (Object > Opacity mask) cover make,
  release, mode, clip, invert and edit-mask, and read the relation from the object model
  (`opacityMask`), so draw's metadata stamp (`data.opacityMask`, only ever read by draw) is
  gone with its writer; a stale stamp in an old document is inert. Draw's command ids and
  its Draw > Opacity mask menu left through the deprecation window (`deprecated-ids.json`).
- Graphic default paint: MERGED 2026-11-01. The decision (document defaults win, else the
  document's `[Normal Graphics Frame]`, else InDesign's 1 pt black stroke) and the batch
  builders (`resolveGraphicPaint`, `graphicPaintFromStyle`, `withGraphicPaint`) are one
  implementation in `platform/shared/helpers`. The editor's tools and draw's tools each keep
  only their two reads (client / `BundleHost`), which cannot be shared.
- Pathfinder: MERGED 2026-11-01. The host declares `paged.pathfinder.*` (all ten verbs,
  `pathfinder-commands.ts`), with Object > Pathfinder menu entries and palette rows; the panel's
  buttons run the same two functions. Draw's ten commands, its Draw > Pathfinder menu and its
  strings are gone (ids left through the deprecation window); what stays in draw is what its
  other tools build on (`pathfinderMutationFor`, the paint-order readers, the faces builder).
  Neither side had keybindings. After a success the shape modes leave the kept object selected
  and the region verbs clear the selection (draw's behaviour, now the host's).
- Gradient annotator and stop machine: DONE 2026-11-02. The host Gradient tool (linear mode) now
  shows the selected object's gradient axis with a diamond marker at every stop
  (`handlers/gradient-annotation.ts`); a press on a marker grabs that stop, it slides along the axis
  between its neighbours, and the release writes one `editGradient` (one undo step, every other stop
  field kept; the spec of a moved stop is shared in `platform/shared/helpers`). A press elsewhere is
  the axis drag as before, Esc cancels. The line is drawn from the frame's centre and the gradient
  is a swatch (every object using it changes), as draw's note said. Draw's tool, handler, specs and
  the axis builder are gone (tool id left through the deprecation window). The stop machine stays
  in `@paged-media/vector-tools`. The annotation's gesture tests run on the fake client; the
  canvas behaviour is covered by the gradient e2e (now on the host tool).
- Appearance stack: MERGED 2026-11-01. The host declares `paged.appearance.*` (Add fill, Add
  stroke, Clear, Remove layer, Move layer; `appearance-commands.ts`) over the panel's own list
  functions, with Object > Appearance entries for the first three and draw's payload addressing.
  Draw's five commands, their menu entries, typed twins, strings and the native list functions
  that duplicated the panel's are gone (draw ADR 367 amended). Kept in draw: the stack model, the
  conversion and migration of old metadata stacks, the group bake and release, the graphic styles.
- Reflect / Transform again: MERGED 2026-11-02. The host declares `paged.transform.reflectHorizontal`,
  `reflectVertical`, `reflectOptions` (a dialog: axis angle, optional page-space axis point, Copy)
  and `again` (`reflect-commands.ts`, `panels/geometry/reflect-dialog.tsx`), with Object > Transform
  entries. They write through Transform Each's door (`R ∘ M` for an item, `setGroupTransform` in
  the parent frame for a group, one batch; Copy is `core.duplicateElements` first). The matrix
  algebra and the session's last-transform record are one implementation in
  `platform/shared/helpers` (`transform`); the host's Rotate, Scale and Shear tools record the
  linear part of what a drag did, so Transform again repeats those as well (draw's repeated only
  its own reflects). Draw's three commands, Reflect…, its Draw > Transform menu, typed twins,
  Path Options Reflect section, Reflect tool and `ReflectMachine` are gone (ids left through the
  deprecation window; draw ADR 359 amended). Not carried over: the tool's interactive axis (click
  for the axis point, drag to turn it, Alt+click for the options). The dialog types the same
  angle and point; a tool would need the host's tools to run a command.
- Live corners: MERGED 2026-11-01. The host declares `paged.corners.*` (Rounded, Inverse rounded,
  Bevel, Fancy, None; `corner-commands.ts`) with Object > Corners entries; the eight writes are
  one shared builder in `platform/shared/helpers` (`cornerPresetOps`) that the host's polygon
  corner widgets also use. Draw's five commands and Draw > Corners menu are gone (ids left through the
  deprecation window). The `liveCorners` metadata marker the commands stamped was never read;
  a stale one is inert (the InDesign round-trip recordings still echo it, see the case).
- Corner radius: DONE 2026-11-11. One on-canvas corner control, the host's live-shape widgets
  (`live-shape-handles.tsx`, editor ADR 310 amended): a rectangle's and a text frame's corners one by
  one, any closed polygon's corners together (the renderer's rule, `@paged-media/vector-tools`
  `polygon-corners.ts`). Draw's Corner Radius tool, handler and the box half of its machine are gone
  (id through the deprecation window; draw ADR 359 amended). 2026-11-12: the corner widgets also show
  in path-edit mode, under Direct Selection, which every context keeps; before, a context without
  the Selection tool (sheet, web, data, image, draw) could not reach them (editor ADR 310 amended).
  The every-context e2e (`HPX-P2-*`) rounds, distorts, samples and inserts references in each module
  context without leaving it.
- Star: MERGED 2026-11-02. The host declares `paged.insert.star` (`star-commands.ts`,
  `panels/geometry/star-dialog.tsx`): bare it opens a dialog (radius 1, radius 2, points, rotation), with a
  payload it inserts, centred on the page. The write is one implementation in
  `platform/shared/helpers` (`star`): a live star (`frameShapeSides` + `frameShapeStarInset`) only
  when upright and radius 2 < radius 1, else a plain path. The host Polygon tool has a Star option
  (default inset 50 % when none is set). Draw's Insert star command, its Path Options section, the
  Star tool, `StarMachine` and `starPath` are gone (ids left through the deprecation window; draw
  ADR 359 amended). Not carried over: the old tool's rotate-by-drag and click-for-dialog.
  Flare: KEEP (nothing like it in the host; draw's `Insert flare` and its section stay).
- Fill / stroke / dash: DONE 2026-11-02. The schema panels were already gone. The host Stroke panel
  now has a dash editor (`panels/appearance/dash-editor.tsx`): the four presets, a "Dashed line" switch that
  keeps the typed pairs, three dash/gap pairs, and a read-back that follows the selection with a
  note when a dash has more than three pairs; beside it the generic list field takes any run
  ("6, 3"). The model (pairs of an array and back, the preset runs, the one write) is shared in
  `platform/shared/helpers`. The four preset commands are `paged.stroke.dash*` (palette) and
  Object > Stroke > Dashes… raises the panel. Draw's `Dashes…` command, its Path Options "Stroke
  dashes" section and all its helpers are gone (ids left through the deprecation window). The dormant draw Stroke and Fill schema panels (never registered), their binding
  drivers and specs are deleted too.
- SVG import registration: KEEP, with the evidence for it (2026-11-02). There is one reader: the
  engine's (`requestSvgImport` / `exportSvg`, `paged-svg`). The host's File > Import / Export SVG
  commands (`svg-commands.ts`) and draw's `importer.svg` / `exporter.svg` registry doors both call that
  door and nothing else (draw ADR 364: the module's own TS reader and writer are deleted); AI and EPS
  go through paged.pdf's placement. What draw adds is the registration in the plugin registry
  (Place, drop, scripts and data bindings find importers there), and DXF, which the host does not
  have. Unifying the two entry points means a host importer registry the extension contract does
  not have; that is a contract change, not a duplicate to delete, so it is not done here.
- Colour guide: DONE 2026-11-02. The host Color Wheel panel has a Color Guide section: the
  selection's fill as the base (as the document shows it), a harmony rule menu, the harmony chips,
  and a row of variations per harmony colour (shades and tints, warm and cool, vivid and muted);
  a click paints the selection's fill through a swatch named for the hex (found or created, one
  batch), Alt-click its stroke. The maths is `@paged-media/vector-geometry`'s, shared with Recolor
  Artwork. Draw's panel and its `applyGuideColor` command are gone (ids left through the
  deprecation window; draw ADR 362 amended). Not verified locally: the section's DOM behaviour
  (no DOM test could run without wasm); the reads and the write are unit-tested. 2026-12-18
  (Direct Layout 19.05): the Color wheel panel is retired into the Fill and stroke picker
  (`paged.color`); the guide is its Harmony tab, its base the colour destination's colour or a typed
  hex, the points one radio group the arrow keys move in, with Copy, Apply and Save harmony as
  separate actions (`harmony-tab.tsx`, `harmony-model.ts`; a save under a group's name reuses the
  group and the swatches of the same colours). Tested over the engine in
  `test/panels/color-harmony.dom.test.tsx`.
- Measure: DONE 2026-11-02. The host has a Measure tool again (`paged.tool.measure`,
  `handlers/measure-tool.ts`, `shift+m`): drag to read a distance and an angle, the segment and its
  label as one preview that stays after the release, Esc clears, Shift snaps to 45 degrees, and the
  origin snaps to the nearest point on the path under the press (the hit-test's transform is reused,
  so no anchor table is read). It drives `MeasureMachine` from `@paged-media/vector-tools`. Draw's
  tool, handler, the raw nearest-point read, its readout binding (nothing read it) and specs are
  gone; the tool id leaves through the deprecation window.
- Scissors: DONE 2026-11-11. One tool, the host's (`paged.tool.scissors`, every context): any point,
  through the path's transform (`@paged-media/vector-tools` `applyScissorsAt`, also behind draw's
  `scissorsAt` command). Draw's "Scissors (any point)" tool and handler are gone (draw ADR 359 amended).
- Free Distort / Perspective: DONE 2026-11-11. The host's Free Transform writes the engine's live
  Free Distort (`paged-vector-fx` `free_distort`, the head `freeDistort` entry of the object effect
  stack; `liveDistortBatchFor`), not a rewritten path; both modes are the one projective map (the
  bilinear Free Distort is gone). Editor ADR 295 amended.
- Eyedropper: DONE 2026-11-11. One tool, the host's (`paged.tool.eyedropper`, every context), with a
  Sample size option (Photoshop's point and N×N averages; the window and the premultiplied mean are
  `@paged-media/helpers` `sampleWindow` / `averageRgba8`, which paged.image's layers use too) and a
  target door: the binding provider's eyedropper lane (`takeEyedropperSample`, extensions ADR 1104,
  contract canary 89). paged.image's colour provider is the first target (its foreground, Alt the
  background, sampled from its own layers); its Eyedropper tool, gesture and options are gone (id
  through the deprecation window) and the Color Sampler, Ruler, Count and Note sit in the host
  Eyedropper's flyout.
- Slide motion path: DONE 2026-11-11. The motion-path editor's presses go through the host's
  `DirectSelectMachine` (`@paged-media/vector-tools`) over the path as an anchor table; its own
  move-handle code is gone. The storage stays slide's (slide ADR 714 amended).
- Reference inserts: DONE 2026-11-11. Footnotes, endnotes, destinations (Word's bookmarks),
  cross-references and index entries are host commands (`paged.insert.*`, editor ADR 315) with Type menu
  rows and forms in the host Cross-References and Index panels, over one shared insert
  (`@paged-media/helpers` `insertReference`); paged.doc's Word-styled References dialogs call them
  (doc ADR 612 amended).
- Copy appearance: DONE 2026-11-02. The host Eyedropper has a `mode` option (Pixel, as before,
  and Object appearance): click an element, its fill colour and tint, stroke colour and weight and
  opacity land on the selection in one batch, each target written only what its own snapshot
  exposes; Alt+click samples only. This is exactly what draw's tool sampled (typed properties; it
  never copied effects, which an earlier note here got wrong). The sampling and the write are
  shared in `platform/shared/helpers` (`sampled-style`). Draw's tool, its `shift+d` key and its
  feature id are gone (draw ADR 359 amended).
- Format painter: DONE 2026-11-11. Slide's painter samples and writes a shape's look through the same
  `sampled-style` (now the whole look: fill, line, gradient, effects, blend, opacity; an off effect as
  its switch alone), so the host Eyedropper's object mode and the painter are one implementation. The
  text-run part stays slide's (runs live on story ranges and `text.format@1`, which no host painter
  writes; slide ADR 723 amended).
- Sheet format fallback: DONE 2026-11-03. The workbook panel's Format section no longer renders a
  second copy of number format, font, fill, alignment, wrap and iterative calculation on a host
  without the Sheet properties panel (`DuplicatedFormatRows`, its presets and 43 strings are gone).
  Those rows live in the Sheet properties panel (character and paragraph text formatting of cells
  there is the host's text provider); borders, merge, freeze and sizes stay in the section.
- Image history list and colour inputs: DONE 2026-11-03. The Layers section's step list
  (`data-image-history-list`) duplicated the host History panel, which already lists the image
  context's history with the snapshots (`context-history.ts`); the list, its three strings and the
  `onUndoTo` / `onRedoTo` props are gone (the Undo / Redo buttons and the memory readout stay).
  The snapshot section stays: taking, renaming and deleting snapshots and the History brush source
  have no host counterpart. All six remaining `type="color"` inputs (layer properties and stops,
  layer styles, channels and new spot colour, filter dialog) go through `ColorInput`
  (`panels/sections/color-input.tsx`): the host's `widgets.ColorPicker` when offered, the browser
  input otherwise.
- Doc word count: DONE 2026-11-03. The host Info panel has a Text section (Words, Characters;
  `info-panel.tsx`, arithmetic in `info-readouts.ts`): the document's totals over every story the
  engine reports, and the words of a selected range as "n of total". It serves any module's text.
  Doc's Words status item, its `word-count.ts`, the store's `words` and two strings are gone
  (status items are not feature ids, so no deprecation entry). Not carried over: the Word status
  bar line itself; the count now sits in Info.
- Doc text-format verbs: DONE 2026-11-03. The verbs' arithmetic and runner are one implementation
  in `platform/shared/helpers` (`text-format.ts`: bold / italic toggles, underline, strikethrough,
  sub / superscript, caps, size steps, the four alignments, indent steps, line spacing 1 / 1.5 / 2;
  `runTextVerb` over a `TextDoor`). The host declares `paged.text.*` (`text-format-commands.ts`) with
  Type > Format entries and palette rows, over the live content selection and the engine's
  story-range reads and writes (a caret formats the word around it; one batch, one undo step);
  slide text gets them in every context that has a text selection. Doc keeps the Word skin: its
  scoped keys, control bar (`home-group.tsx`) and command ids are unchanged and run the same
  `runTextVerb` through `host.text` (doc's own verb code and `format.ts` arithmetic are gone, its
  recording-host spec passes unchanged). No doc id was removed, so no deprecation entry. Kept in
  doc, not generic: the multilevel list presets (`lists.ts`: Word's `1. a. i.` / `1.1.1.`), styles,
  highlight, borders. Host key bindings: DONE 2026-11-08 (`TEXT_FORMAT_KEYBINDINGS`, each with its Cmd and
  Ctrl twin): Cmd/Ctrl+B bold, I italic, U underline, and InDesign's chords for the rest (Shift+L / C / R / J
  align, Shift+K all caps, Shift+H small caps, Shift+/ strikethrough, Shift+= superscript, Alt+Shift+= subscript,
  Shift+. and Shift+, the size steps; the indents and line spacings have no convention and no key). They are guarded
  on a text selection with no form field holding focus (the canvas text surface is not one: it handles only Cmd+Z,
  A, C, X and the arrows), so they never shadow the text input. A guarded binding beats an unguarded one on a
  chord, so Cmd+U underlines while text is selected and stays Smart Guides otherwise; a Word document's scoped
  Cmd+B / I / U (rank 100) still wins inside it. Slide's format painter: its paint part is the host's
  `sampled-style` since 2026-11-11 (above).
- PDF vectors dialog: DONE 2026-11-03. File > Import > PDF or AI as Vectors… is paged.pdf's now: a
  panel (`media.paged.pdf.panel.importVectors`, `vectors/import-panel.tsx`), the command
  `media.paged.pdf.command.importVectors` and the same menu row, all contributed by the bundle. The panel
  calls `inspectPdf` / `placeVectors` directly (the host dialog went through the two typed commands,
  which stay for scripts and the CLI) and picks the file with `host.shell.pickFile`. The host dialog,
  its DOM spec and its `app.pdfVectors.*` strings are gone; `paged.file.importPdfVectors` left through
  the deprecation window. Differences: a panel instead of a modal (it stays open after Place and always
  lists the report; "Start over" replaces Cancel).
- Slide adjust handles: DONE 2026-11-09. The handles are a host handle set (`overlay.handles@1`,
  extensions ADR 339) and the host's Selection tools route a press on one to the bundle
  (`set.onHostDrag`, `overlay.handles.hostDrag@1`, extensions ADR 1103): the bundle hears start, moves
  and one end and writes the drag in one mutation (one undo step). The preview outline is an overlay
  layer. `adjust-handles.tsx`'s `contribute.overlay` contribution, its DOM pointer code and its screen
  metrics are gone. Difference: the handles take the host's round handle look, not PowerPoint's yellow.
- Bind from the property field: PARTLY DONE 2026-11-03. The badge's "is this path bound" read no longer
  invokes `media.paged.data.propertyBindings`: `probeBound` asks the data door (`data@1`
  `bindings()`, the target an address or a selector resolved through `host.objects.query`), whichever
  bundle serves it (spec: `test/state/property-bound-probe.test.ts`). The bind popover already used
  `data@1` when a service is up. Still there: the no-service fallback that invokes
  `media.paged.data.bindProperty` (it opens paged.data's Bindings panel prefilled) in `object-field.tsx`
  and its typed args in `registries/command.ts`; with no data door nothing can bind, so it is dead
  weight to delete next, with the `BindNotice` command text.
- Path and shape tools in every context: DONE 2026-11-03. `CONTEXT_SHARED_TOOL_IDS` lists Pen, Direct
  Selection, Line, Rectangle, Ellipse and Polygon besides Free Transform; solo profiles keep the same list.
  The unit spec (`host-panels-every-context.test.ts`) and the parked e2e (`tests/host-panels-every-context.spec.ts`)
  are updated; the e2e was not run (suite parked).
- LossReport (C18): DONE 2026-11-11 (engine ADR 1097). The owner is the leaf crate `paged-loss`
  (`paged_model::report` re-exports it), so a format crate below the model answers with it too:
  `LossEntry { code, count, severity, pages?, message? }`, `LossSeverity` (`info`, `approximated`,
  `dropped`), `LossReport` and the counting trait `LossLog` (one row per code and message). The
  contract's `LossEntry` / `LossSeverity` are generated from it (`wire.d.ts`, via `SvgReport`); the SDK's
  `lossDiagnostics` / `lossRank` put entries on the diagnostics channel. Mapped, each with its own codes
  as data: `paged-svg` (`SvgReport { items, losses }`, `SvgNote` an alias), `draw-dxf` (`Report { items,
losses }`), `pdf-import` (`Loss` is `LossEntry`), `paged-psd-fx` (`StyleLoss` is `LossEntry`: the effect
  its code), `docx-lower` (`Diagnostic` is `LossEntry`, code `docx.tier0`…`4`; doc's TS twin is the
  contract type), `paged-pdf-annots`, `paged-export-pdf` (`ExportDiagnostic::loss`, `loss_report`) and
  `web-render` (`LowerReport::losses`), paged.slide (2026-11-12: every import, resolver, native-writer and
  export producer has its own `pptx.<area>.<what>` code and a severity, `pptx_core::loss`; a kept import
  report's sentences read as `pptx.legacy` entries in Rust and in the bundle's `readLosses`; the bundle
  shows them through `lossDiagnostics`) and `paged-ps` (`Report.unsupported` is `LossEntry`, codes
  `eps.<area>.<what>`), the IDML export (2026-11-12, protocol v78 rider: `IdmlExported.lost` is
  `LossEntry[]`, every producer of `idml_export_losses` names an `idml.<area>.<what>` code, a severity and
  its item in the new optional `LossEntry.items`; paged.publish's `exportIdml` diagnostics carry each
  entry's code, the SDK harness and the `paged` CLI's JSON carry the entries) and the DrawingML mapper
  (2026-11-12: `dml-native`'s `Mapper` / `Lowering` losses are entries, `dml.<area>.<what>`, and with them
  doc's, sheet's and web's lowered looks; 2026-11-13: its save direction too, `picture::effects_of` /
  `splice_blip` answer `dml.picture.*` entries that pptx-export records with their own codes and docx-export's
  save ledger names on each line). Not mapped, with reasons in ADR 1097: `paged-data-store`'s SQL
  diagnostic (not a loss), image-engine `LosslessShape` (a save-back classification) and the web bundle's
  linter findings (not losses). Single-owner rule `loss-report` (also: a `losses` / `lost` /
  `unsupported` / `not_exported` field of `Vec<String>`); its baseline is empty.

### W9 status (2026-11-08): PDF, scripting, data leftovers

- **Done:** one PDF page reader for the placed PDF and place-as-vectors (`paged-pdf-page`, engine ADR 1060); one
  Boa sandbox, `data-script` and `data-cli` folded into `paged-data-session`, `paged data batch` (engine ADR 1059).
- **Slide handout PDF (`slide-output/pdf.rs`): stays its own writer, for now.** It is 70 lines of object
  serialisation (classic xref, one Helvetica Type1 font, RGB Flate image XObjects) under the handout layouts, which
  stay in slide. `paged-export-pdf` is a display-list backend (subset CID fonts, ICC, PDF/X); moving the handouts
  onto it means building a display list of image and Helvetica text commands, and the bytes change (object order,
  font object, no `/Info` title string form), with no visible gain; the tests pin the structure, not a golden. The
  profitable change is the other way round: a `pdf-writer`-based `serialize` (the crate `paged-export-pdf` already
  builds on) would drop the hand-written xref, but it is a byte change for nothing the user sees. Open, not
  blocked. The host `ExportPdfDialog` and the bundle's `exportPdf` share the engine's `exportPdfBegin` options
  (`ExportPdfWireOptions`), and since 2026-11-11 the bundle exports through the host's door
  (`host.documents.exportPdf`) instead of its own session loop.
- **Illustrator graph data:** stays carried, data ADR 565 (no chart item in the engine, opaque payload, no charts
  in doc).
- **Barcode insert in doc and slide:** built (engine ADR 1092, editor ADR 314). The encoder was already an engine
  crate; it is now reachable as `paged.barcode(symbology, data, quietZone?)` on the script surface (a pure read,
  no protocol bump; catalog row and contract canary 79), and the host's `paged.insert.barcode` (dialog: data,
  symbology) draws it as grouped vector modules in one undo step, with `Object ▸ Insert barcode…` in every kind
  of document and German strings. The row is the host's, not a doc or slide bundle entry (a bundle entry names a
  command the bundle registered). No human-readable line under a 1D symbol; paged.data's bound barcode keeps
  `lower_barcode`. Wasm size impact is gated by core / ci, not measured locally.
- **CLI data verbs onto `data@1`:** open, and smaller than it looked. `data@1` has `query(sql)`, `bind` and
  `bindings`; it has no `importSource`, `merge`, `planBatch` or `apply`, which are most of `apps/cli/src/data.ts`.
  Only `previewQuery` (-> `query`, a different row shape and no `total`) and `defineProperty` (-> `bind`, property
  bindings only) have door equivalents. Moving them splits the verbs across two doors for two calls; do it together
  with `importSource`/`merge`/`apply` moving into the door.
- **Publish preflight-fix actions:** open. `media.paged.publish.preflight` answers findings; a fix is an
  `actions@1` step per finding kind, which needs the finding kinds to carry an addressable target first.

### Reach (gaps between modules)

- **doc:** recolour, chart data editing, SmartArt editing, OpenType features, equations. Charts: DONE from the cached values
  (doc ADR 628, `slide-chart`'s layout, anchored groups, in table cells too since its amendment 1; chart data editing is open; the workbook door, extensions ADR 1102, is the way slide took). SmartArt:
  DONE as drawn (doc ADR 629: the `dsp:drawing` Word saved, as an anchored group of shapes and text frames, in table cells too, a text box
  turned with its shape and by its own `dsp:txXfrm/@rot`, as in slide (slide ADR 717 amendment 2026-11-09); editing the
  diagram is open). Shapes: PARTLY DONE (doc ADR 627: non-text `wps:wsp` as anchored Rectangle frames drawn along their
  outline, every Annex D preset and every authored `a:custGeom` (guides, arcs) through `dml-geom` since doc ADR 629 and its amendment 4, `wps:style` completing
  the look; a shape's own text wrap is open). Embedded fonts: DONE (doc ADR 626: Word's obfuscated `.odttf` faces are unlocked, held to
  their `fsType` licence and given to the document-font door, as slide does; `paged_ooxml::fonts`
  serves doc's and slide's importers, while `pptx-fonts` keeps a second `fsType` table and sfnt
  sniffing, open). Drop caps are the engine's paragraph drop cap (doc ADR 624), checked
  against Word's render: a 2-line cap matches, a 3-line cap is +10 % tall and 2.1 pt wide, a following
  paragraph is not wrapped beside a cap taller than its own (known differences, in the note). Picture crop (`srcRect`) is done (doc ADR 623): the lowering sets
  the picture's placement on its anchored frame (`imageContentTransform`, engine ADR 1045's
  amendment of 2026-11-02), and Word's render matches the OOXML definition for all eight fixture
  pictures. A crop changed in the editor is written back as the picture's `a:srcRect` (inverse of the
  placement; unchanged crops stay byte-identical; a picture of unknown size, a metafile, is
  reported), in the body and in table cells; pictures in nested tables and in headers are not.
- **sheet:** done (W7, sheet ADR 529 to 531): pictures keep their crop (`a:srcRect` as the frame's
  image placement) and picture corrections (`a:lum`, `a:duotone`, `a:grayscl`, `a:biLevel`, `a:hsl`,
  `a:blur` as the engine's filter stack, engine ADR 1037); `xdr:sp` / `xdr:cxnSp` shapes are read, their
  preset and custom outlines evaluated by `dml-geom` and their paint mapped by `dml-native`, and drawn
  as native paths over the placed table; a picture's or shape's `a:hlinkClick` is the engine's item
  hyperlink (`insertItemHyperlink`; cell links stay sheet's). Open, reported as losses: the text of a
  shape or text box, arrowheads, shapes in groups, the in-frame grid (draws no shapes; its
  pictures are cropped and corrected as on the page, engine ADR 1037), a rotated `xdr:pic`.
- **slide:** autofit DONE 2026-11-09: `normAutofit` is the engine's shrink-to-fit (engine ADR 1061): the
  text keeps its written sizes, the saved `fontScale` / `lnSpcReduction` is the fit the renderer starts
  from and it shrinks further when edited text no longer fits; `pptx-export` writes the fit back. Chart
  data editing: DONE 2026-11-09 on paged.sheet's grid and engine through the workbook door (extensions
  ADR 1102, slide ADR 724 amendment 1); `slide-sheet` stays linked to read, recalculate, draw and write
  chart workbooks, the cell entry left the slide wasm. Done and checked against PowerPoint:
  date and time fields (the 13 `datetimeN` types are engine date fields, written back as `a:fld`), bullet
  font/colour/size (the marker's character style, written back as `buFont`/`buClr`/`buSzPct`). Hyphenation off is
  right: PowerPoint does not hyphenate.
- **all:** path tools in every context (DONE 2026-11-03: `CONTEXT_SHARED_TOOL_IDS` adds Pen, Direct Selection, Line, Rectangle, Ellipse, Polygon; 2026-11-11: Rotate, Scale, Shear, Pencil, Smooth, Scissors, Gradient, Eyedropper and Measure too; editor ADR 311 amended);
  image filters as `actions@1` steps on any picture; barcode insert; ML service and door.

### Small helpers

ZIP (TS): DONE 2026-11-11. `@paged-media/helpers` `zip` / `zipAsync` (with `ocf`: `mimetype` first and
stored) and `unzip`; Data Merge's IDML export and paged.pdf's raster IDML fallback write through it (the
fallback no longer needs JSZip). Cubic Bézier evaluation and splitting (TS): `vector-geometry` `bernstein`,
`evalCubic`, `splitSegmentDeCasteljau`, used by the mesh grid, image warp preview and pen fitting, and slide's
motion path. PNG encode (TS): paged.pdf's page rasters encode through helpers' `encodePng` (no canvas).
Draw's image-trace decode: DONE 2026-11-11, the engine's decoder through the contract's decoded-pixels door
(`host.assets.decodeImage`, extensions ADR 1105; canvas-wasm `decodeImageDirect`); draw's browser decode is gone. Slide comments: the typed reply, resolve and delete verbs and the panel's
are thin calls to `comments@1`; a new slide comment is still written with its PowerPoint fields. FNV, CRC-32 and base64: see the ratchet table (`sheet-xlsx` protection uses `sha2` now). Loss and
diagnostic report shapes: one, `paged-loss` (C18 above, engine ADR 1097). Excel oracle
runner: DONE 2026-11-11, `tooling/oracle/office/excel` (`drive.sh`, the lanes' generators and readers); the
recordings and divergence lists stay beside the tests that replay them (`sheet-conformance/oracle/excel`).
PDF export loop: DONE 2026-11-11, one host door, `host.documents.exportPdf` (`documents.exportPdf@1`, editor
ADR 219 amendment) over the SDK's `exportPdfSession`, which the headless harness's `exportDocument("pdf")` runs
too; paged.publish's `exportPdf` and `preflight` and the draw and pdf conformance specs call it. The editor's
Export PDF dialog keeps `CanvasClient.exportPdf` beneath the plugin contract (single-owner rule
`pdf-export-loop`).

## The sheet module's commands and objects

What moved down and what stays the editor's (engine ADR 1540; sheet ADRs 537 to 543). Command by command with the
reason: [`module-commands.json`](../../engine/core/docs/reference/module-commands.json).

| What                                                                                                                                                                                                                                                 | On every surface                                             | Owner                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------- |
| `workbook`, `sheet`, `cell`, `range`, `namedRange`, `table`, `chart`                                                                                                                                                                                 | read and written by address, listed, created, deleted        | `sheet_file::objects`                             |
| `place`, `lowerToFrame`, `lowerChartToFrame`, `relink`, `newWorkbook`, `importXlsx`, `importOds`, `importCsv`, `exportCsv`, `exportPdf`                                                                                                              | yes, with the pages they make and their refresh              | `sheet_file::page`, `paged_host::workbook`        |
| `addSheet`, `duplicateSheet`, `moveSheet`, print areas, page setup and printed pages, charts, pictures and the other objects on a sheet, rows and columns, sizes, merging, borders, sorting, filling, clearing, finding, `deleteChart`, `toggleR1C1` | yes, naming the sheet and the cells                          | `sheet_file::objects::commands`                   |
| `cutSelection`, `toggleFilter`, `hideSelection`, `unhideSelection`, `groupSelection`, `ungroupSelection`, `circleInvalid`                                                                                                                            | no: they act on the cells selected in the grid, or mark them | `sheet-bundle`; the typed commands name the cells |
| `formatCells`, `pasteSpecial`, `dataValidation`, `goalSeek`, `newComment`                                                                                                                                                                            | no: each opens a card of the grid                            | `sheet-bundle`; cells and ranges take the values  |
| `publishDataset`, `unpublishDataset`, `sheetFromDataset`                                                                                                                                                                                             | no: an offer between the modules of an open editor           | `sheet-bundle`; a data source reads the workbook  |

The grid, its editing session, its painting and the panels stay in TypeScript.

## The data module's commands and objects

Engine ADR 1541, data ADR 573.

| What                                                                                                            | On every surface                                         | Owner                                          |
| --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------- |
| `source`, `query`, `binding`, `dataSet`, `variable`                                                             | read and written by address, listed, created, deleted    | `paged_data_session::held`, `paged_host::data` |
| `refresh`, `apply`, `previewQuery`, `checkExpression`, `refreshDiff`, `planBatch`, `previewRecordFlow`          | yes                                                      | `paged_data_session`                           |
| `defineSource`, `importSource`, `defineBinding`, `defineProperty`, `bindTemplateField`, `useRecords`, data sets | yes                                                      | the same                                       |
| `merge`, `repeat`, `repeatWithData`, `runCatalogue`                                                             | yes; a merge into a new document is the editor's         | `paged-merge`, `paged_host::data`              |
| `exportDataMergeTemplate`                                                                                       | yes, answering the file; `save: true` is the editor's    | `paged_data_session::datamerge`                |
| `bindProperty`                                                                                                  | no: it opens the Bindings panel, which asks what to bind | `data-bundle`; `defineProperty` binds at once  |

The connection forms, the query builder, the SQL editor and the record browser stay in TypeScript.

## The image module's commands and objects

What moved down and what stays the editor's (engine ADRs 1570, 1571; image ADRs 496, 497). The list itself,
command by command with the reason, is generated:
[`engine/core/docs/reference/module-commands.json`](../../engine/core/docs/reference/module-commands.json).

| What                                                                                              | On every surface                                          | Owner                            |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | -------------------------------- |
| `image`, `layer`, `mask`, `adjustment`, `smartObject`                                             | read and written by address, listed, created, deleted     | `image_engine::object`           |
| `addLayer`, `addLayerMask`, `addLayerMaskHideAll`, `convertLayerToSmart`, `replaceLayerPixels`    | yes                                                       | `image_engine::object::commands` |
| `rotateCw`, `rotateCcw`, `rotate180`, `flipHorizontal`, `flipVertical`, `cropImage`, `canvasSize` | yes; a turn or a flip that names no image is the editor's | the same                         |
| `applyAdjustment`, `filterRegion`                                                                 | yes; `selection: true` needs the editor's selection       | the same                         |
| the actions `info`, `convert`, `crop`, `resize`, `fit`, `adjust`, `greyscale`, `sharpen`          | yes                                                       | `image_engine::actions`          |
| the action `remove-background`                                                                    | needs a model, which only the editor offers               | glue `actions.ts`                |

The other 291 of the module's 305 commands take no arguments. They are entries of its menus, tools and panels and
act on the image open in the editor, so they stay there:

| Commands                                                                                         | Why they stay                                                | By address instead                                                                                                     |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| the filter dialogs (`filter…`), `median`, `average`, `solarize` and the like                     | a dialog, or the active layer and the live selection         | `filterRegion` for the adjustment paths (blur, sharpen, hue, levels, …); the Photoshop-only filters have no typed form |
| new adjustment and fill layers, `bakeAdjustToLayer`                                              | made for the panel that edits them next                      | a created `adjustment` with its parameters; fill layers have none                                                      |
| merge, stamp, flatten, align, distribute, link, layer via copy or cut, layer comps, layer styles | the active or the selected layers                            | the rows of `layer`; styles, merging and alignment have none                                                           |
| smart object contents, transform, relink, embed                                                  | a file dialog, or the contents open as an image of their own | `smartObject.source`                                                                                                   |
| selections, masks from selections, paths, vector masks, quick mask                               | the live selection                                           | `filterRegion`'s `mask`; `mask.content`                                                                                |
| color modes, proofing, image size, new image, trim, arbitrary rotation                           | the open image and its dialog                                | none                                                                                                                   |
| generative and model commands                                                                    | the editor's model services                                  | none                                                                                                                   |
| brushes, presets, patterns, history, undo and redo of the image editor                           | tool state of the open image                                 | the document's undo                                                                                                    |
| rulers, guides, slices, notes, counts                                                            | how the editor shows the image                               | none                                                                                                                   |
| export, save to file, apply to file, place the layers as frames                                  | a file the user picks                                        | `paged export`, the `convert` action, `paged place --layers`                                                           |

GPU-only kernels: Gradient Map, Selective Color, Color Lookup and the fill layers' generators run natively from the
scalar twins the conformance tests hold them to; Develop layers and Dissolve have none and are refused by name.

## What stays in each module (L4)

| Module  | Keeps                                                                                                                                                                   |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| draw    | path construction tools, shape builder, live paint, repeat, blend, symbolism, recolour, text on path, graphic styles, patterns, image trace, DXF, Flare                 |
| image   | brushes and dab engine, retouch, selection and masking, layers, smart objects, layered PSD/TIFF save, Photoshop-only filters, colour modes, raster type UI              |
| sheet   | the formula engine, grid surface and find, Excel chart profile, XLSX/ODS specifics, conditional formatting, protection                                                  |
| doc     | WordprocessingML model and import/export, Word layout quirks, the Word skin, RTF, content controls, save-back splice                                                    |
| slide   | PresentationML, the inheritance resolver, table styles, show and presenter view, animation and transitions, video output, handout layouts, the PowerPoint chart profile |
| data    | Data Merge, catalogues, record flow, record templates, sources, the `data@1` implementation, the SQL editor                                                             |
| web     | the source model, Blitz layout, CSS to native mapping, fragmentation, the source editor, baking, HTML files                                                             |
| publish | IDML adapters, the PDF reader (`pdf-import`: a whole document, a page as items), the import panel                                                                       |
