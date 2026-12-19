# ADR 1500 — An anchored object mirrors on a right-hand page and can be released; a tagged PDF reads in the articles' order; a document's declared fonts

- **Status:** Accepted 2026-12-19.
- **Scope:** protocol 93, with ADR 1397 (no bump of its own). `paged-renderer` (`pipeline/anchored.rs`,
  `pipeline/anchored_place.rs`: the custom position's X offset and Relative to Spine; the placed
  boxes `BuiltPage::anchored_boxes`), `paged-mutate` (`Operation::ReleaseAnchoredFrame`,
  `apply/release_anchored.rs`), `paged-wire` (`Mutation::ReleaseAnchoredFrame`), `paged-canvas`
  (its translation, the anchored object's geometry, the lookup `declaredFonts`, the export
  option), `idml-import` (`fonts_xml`: `Resources/Fonts.xml`), `paged-export-pdf`
  (`ExportOptions::articles`, the structure tree), `paged-host-api` and `paged-cli` (the PDF
  option), `paged-script` (`paged.releaseAnchoredFrame`), `paged-introspect` (the catalog),
  `modules/doc` (`docx-lower`: a Word float's horizontal offset). Builds on
  [ADR 1394](1394-protocol-92-edits-and-reads-for-the-direct-layout-panels.md) (`anchorFrame`,
  the articles' edits) and [ADR 182](182-tagged-pdf.md) (Create Tagged PDF).

## Context

The Direct Layout studies of the anchored object (18.02), articles (20.01) and fonts (17.07)
found four things the engine did not do.

- A custom-positioned anchored object stood at the anchor plus its X offset whatever its
  alignment, and `spine_relative` was read and not used. Asked of InDesign 2025 (a 50 × 30 pt
  rectangle anchored in a 300 pt column of a facing document, `spine3` probe): the X offset runs
  away from the reference point's aligned edge — a left-aligned object stands X to the LEFT of
  its reference, a right-aligned or centred one X to the right — and with Relative to Spine the
  stored settings are a left-hand page's: on a right-hand page the anchor point mirrors (left ↔
  right) and so does the alignment, so a left-aligned object 4 mm out from its column stands
  4 mm right of the column's right edge there. A centred object keeps +X and mirrors its corner
  only. A single-sided document never mirrors. `anchored.idml` page 3 shows it: InDesign places
  the frame at the anchor's x − 24 pt; the engine put it at x + 24.
- An anchored object could be made from a page item (`anchorFrame`) but not given back to the
  page: InDesign's Object ▸ Anchored Object ▸ Release.
- Tagged PDF wrote one Article holding every story in document order. InDesign's Articles panel
  has "Use for Reading Order in Tagged PDF": the structure follows the articles.
- The Fonts panel lists the faces the text uses. The fonts a document declares
  (`Resources/Fonts.xml`, each family's fonts with their PostScript names and the status
  InDesign saved) were not read, so a face the document names and no text uses could not be
  shown.

## Decision

1. **The X offset and the spine.** `Horizontal::of(setting, recto)` (`anchored_place.rs`)
   resolves a custom position's horizontal settings: with `spine_relative` on a right-hand page
   of a facing document (`facing_pages != Some(false)`; a page is right-hand when its binding
   edge is on its left) the anchor point and the alignment mirror; the offset is `−X` for a
   left-aligned object and `+X` otherwise. The anchor's x is the anchor character's own x on its
   line (the line's clusters), no longer the paragraph's origin. A Word float's horizontal
   offset, which runs the other way, is negated where `docx-lower` lowers it (the canonical model
   follows IDML).
2. **Where an anchored object stands.** A built page records each anchored object it placed,
   `AnchoredBox { self_id, rect }` (page-local `[x, y, w, h]`), carried through the body-story
   emission cache and rolled back with a footnote reset. `elementGeometry` answers for an
   anchored object from it, so a panel, a test or a script reads where it is drawn.
3. **Release.** `releaseAnchoredFrame { frameId }` (`frameId`: a bare id or a `kind:id`
   address) makes an anchored object a page item on the spread it is drawn on, where it is drawn:
   its size and every property the page item and the anchored frame share by name (fill,
   stroke, effects, object style, picture and its transform, fitting, corners, text wrap and, for
   a text frame, its story and insets). The marker leaves the text. It is `RemoveAnchoredFrame`
   then `InsertNode` of the captured item, one undo step whose inverse is theirs in reverse.
   Refused for an object not on a page (its text overset, or set in no face: a session without
   one sets no text), for a member of an anchored group, and for an id that is no anchored
   object. Script: `paged.releaseAnchoredFrame(frameId)`. The surface parity suite, which runs
   without a face, sets this case's text in the editor's (`ParityCase.fonts`).
4. **Articles as the reading order.** `ExportPdfWireOptions.articlesReadingOrder` (with
   `tagged`; `PdfExportOptions.articlesReadingOrder` on the host, `--articles-reading-order` on
   the CLI) writes the structure in the document's articles: an `Article` element per article
   (its `/T` the article's name) holding its members in order — a text frame's story as its
   `Story`, placed once at its first member, a graphic as a `Figure` whose `/Alt` is the item's
   name — then one `Article` of the stories no article holds. Off, the structure is as before:
   one `Article` of every story in document order. (`paged_export_pdf::PdfArticle`; the canvas
   maps members to story ordinals, the structure key's `story`.)
5. **Declared fonts.** `idml_import::fonts_xml::parse_fonts_part` reads `Resources/Fonts.xml`
   (each `FontFamily`'s `Font`: family, style, PostScript name, status, type; composite fonts are
   not fonts). The lookup `declaredFonts` answers them in the file's order with `available`:
   whether this editor has the family (a registered face, the default face's family, or the
   asset source). A document with no font list declares none. It rides every lookup door
   (`requestLookup`, `paged.lookup`, `paged read lookup`, `host.document.lookup`).

## Consequences

- Anchored objects placed relative to the spine move on right-hand pages, and every
  left-aligned custom object moves by twice its X offset: InDesign's places. A `.docx` float is
  placed where it was.
- A figure in an article is a structure element without marked content: the picture's drawing is
  not yet tagged, so a reader announces the figure by its alternate text where it stands in the
  reading order.
- `declaredFonts` reads the document's file; a font added in paged is not in it until a save
  writes one.
