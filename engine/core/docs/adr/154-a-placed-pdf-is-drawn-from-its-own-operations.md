# ADR 154 — A placed PDF is drawn from its own drawing operations

- **Status:** Accepted 2026-10-14; amended 2026-10-24 (even-odd, [ADR 1006](1006-fill-rule-is-a-native-property.md)).
- **Scope:**
  - `paged-renderer`: `pipeline/placed_pdf.rs` (the interpreter device), `pipeline/images.rs`
    (`Placed::{Raster, Pdf}`), a `hayro-interpret` dependency.
  - `paged-gen`: `PdfPlacement` and the `<PDF>` writer, the `placed-pdf` sample and its
    `placed-pdf-Links/placed-art.pdf` asset.
  - The workspace's declared `rust-version` (1.80 → 1.92).
  - plugin-publish `idml-import`: a `<PDF>`, `<EPS>` or `<ImportedPage>` keeps its own
    `ItemTransform`, as an `<Image>` does.
  - No wire or protocol change.

## Context

A placed PDF drew nothing. The image pipeline decoded rasters only, so a frame holding a PDF fell
back to its own fill. The corpus has 41 placed PDFs in 5 documents, most of them Illustrator
`.ai` files (which are PDF-compatible), and 3 EPS.

A placed PDF reaches the engine two ways:
- linked, through a `<Link LinkResourceURI>` the asset resolver can open;
- embedded, as a `<PDF><Contents>` base64 payload (the importer's `has_inline_pdf`).

The importer also dropped the `ItemTransform` of every placed graphic that was not an `<Image>`,
so even a drawn PDF would have stood at the frame's origin at 100 %.

## The question to InDesign

`placed-pdf` (a `paged-gen` sample) places one 200 × 120 pt page of vector art four times on an
A4 page:
1. at 100 %, in a frame its own size;
2. at 50 %, in a 100 × 60 frame;
3. at 100 %, in a frame rotated 30°;
4. at 100 %, in a 120 × 80 frame that crops it, the art offset by (−40, −20).

The art (`make-placed-art.py`) holds the operations Illustrator writes most: a DeviceCMYK and a
DeviceRGB fill, a dashed stroke, a Bézier fill, a clipped rectangle, and a 50 % fill opacity
from an ExtGState. InDesign 20.0.1 exported the page with the link at
`/tmp/paged-placed-art/placed-art.pdf`.

## Decision

**Interpret, don't rasterise.**
- `hayro-interpret` 0.8 (Apache-2.0 OR MIT, pure Rust, builds for wasm32) walks the placed page
  and hands each operation to `ListDevice`, which writes it into the page's display list under
  the placement's transform:
  - paths become `FillPath` / `StrokePath`, with the stroke's width, cap, join, miter limit and
    dash;
  - clips become `PushClip` / `PopClip`;
  - transparency groups become `BeginBlendGroup` with their opacity and blend mode;
  - images become `Image` with decoded RGBA (and their soft-mask alpha);
  - glyph runs become their outlines, filled or stroked as their text render mode says.
- The placement therefore stays vector: on the CPU rasterizer, on Vello and in the PDF export.
  There is no resolution to choose and nothing to cache per zoom level.

**Placement.**
- The page's box (`render_dimensions`) is the placed graphic's natural size, as an image's pixel
  size is.
- The `<PDF>` element's `ItemTransform` maps the page's top-left-origin points into the frame,
  through the same path an `<Image>` takes, so scale, rotation, the frame's own transform and
  the frame's clip all apply unchanged.
- Bytes are recognised as PDF by `%PDF-` within their first KB (an Illustrator file may carry a
  header before it). Anything else still goes to the raster decoder.

**Colour.** hayro hands colours over converted to sRGB; the device takes them into linear light,
which the display list composites in.

**Cost in the browser.** Measured on the SDK wasm (`paged-sdk --features gpu`, wasm32 release,
`wasm-opt -Oz`, brotli q11), 2026-10-14:

| Build | `-Oz` | brotli |
|---|---|---|
| without hayro (main) | 9.91 MB | 2.95 MB |
| hayro with its base-14 fonts and CMaps | 13.25 MB | 4.01 MB |
| hayro without them (shipped) | 12.52 MB | 3.49 MB |

- The embedded fonts and predefined CMaps cost as much again as the interpreter, so they are
  native-only: `paged-renderer` takes `hayro-interpret` with no default features and adds
  `embed-fonts` / `embed-cmaps` for non-wasm targets only.
- In the browser, a placed PDF that names a base-14 font without embedding it, or a CID font
  through a predefined CMap, draws no text for those runs. Illustrator embeds or outlines its
  fonts, so the corpus placements are unaffected.
- The image decoders (JPEG 2000, JBIG2, CCITT) come with the interpreter and cannot be left out.
- The canvas wasm grows by about the same amount. Both stay well inside the editor's app-wide
  wasm budget.

**Toolchain.** hayro needs Rust 1.92. The toolchain is pinned at 1.94.1, so only the
workspace's declared `rust-version` moves (1.80 → 1.92). No crate is published to crates.io,
so nothing downstream reads it.

## Result

`placed-pdf` against InDesign's PDF: mean ΔE 0.111, p99 2.24, SSIM 0.9989, ink 1.66. All four
placements land where InDesign puts them; what remains is edge antialiasing. The export lane
(`export-diff.sh`) measures 0.011.

## Not yet

Each of these is drawn as stated, and recorded in `status.md`:
- ~~**CMYK goes through hayro's RGB conversion**, not the document's CMYK profile, so a placed
  CMYK colour can differ from the same colour set in the document. Needs component access from
  the interpreter.~~ Closed 2026-12-25 for fills, strokes and text, see the amendment below.
- ~~**Even-odd fills and clips (`f*`, `W*`) are filled non-zero.**~~ Closed 2026-10-24, see the
  amendment below.
- **Patterns and shadings paint mid-grey.** Since 2026-12-25 only tiling patterns, meshes,
  function-based shadings and radial shadings between circles of different centres, and the frame
  reports it.
- ~~**Soft masks on transparency groups are ignored**; the group's opacity and blend apply.~~ Closed
  2026-12-25, but for a mask with a light backdrop or a transfer function, which is reported.
- **Type 3 glyphs are skipped**, and reported since 2026-12-25. ~~Stencil images (`ImageMask`)
  too.~~ Drawn since then.
- **The first page is drawn.** `PDFAttribute@PageNumber` and `@PDFCrop` are not read; the page's
  crop box is used.
- **EPS is not interpreted.** An Illustrator EPS that carries PDF-compatible data could take
  this path later (plan item D-11b).

## Amendment — 2026-10-24: `f*` and `W*` are even-odd

[ADR 1006](1006-fill-rule-is-a-native-property.md) gives the display list a fill rule per
path. `ListDevice` sets it from hayro's: a path drawn `f*` or `B*` fills even-odd (its stroke,
if any, ignores the rule), and a `W*` clip clips even-odd, on both rasterizers and in the PDF
export (`f*`, `W* n`). A compound path whose subpaths wind the same way keeps its holes
(`placed_pdf_page.rs`, `a_placed_pdf_fills_and_clips_even_odd__feat__frames_paths_fill_rule_even_odd`).

## Amendment — 2026-12-25: a placed colour keeps its inks, and more of the page is drawn

A placed page's colours reached the display list as sRGB, so a PDF export wrote them as RGB: black
text in a placed advertisement separated into all four inks. InDesign writes the placed file's
numbers.

- The vendored `hayro-interpret` gives a colour's DeviceCMYK or DeviceGray components
  (`vendor/hayro-interpret.patch`). Such a fill, stroke or glyph is a `Paint::Cmyk` with those
  inks, gray as black ink alone. CMYK is shown through the document's CMYK profile, as the
  document's own swatches are; gray is shown as it was.
- A paint's opacity (`/ca`, `/CA`) rides on the colour, and the exporter writes it.
- Still sRGB: a colour in an ICC-based, Separation, DeviceN or Lab space, and a placed page's
  pictures.

The same page drew other things wrong, silently:

- An object's own blend mode and soft mask (`/BM`, `/SMask` in its ExtGState) were ignored; a
  multiplied shadow covered what lay under it. Each such object is now a blend group, under a soft
  mask whose artwork is the mask's own operations.
- An axial shading is a linear ramp and a radial one a radial ramp, its function read at 65 points,
  in the shading's inks where it has some.
- A stencil image is its paint under the stencil as an alpha mask, so a black logo stays black ink.
- What is still left out raises `imageContentUnrenderable` on the frame, which the preflight
  lists as `images.unrenderable`.
- An opacity mask's artwork, whatever it comes from, is written as it shows and never as inks; the
  PDF/X-1a and X-3 flattener converted it with the page's colours and so changed how much it hides.

## Amendment, 2026-12-26: hayro 0.10

`hayro-interpret` 0.10 says a colour's space and components itself; the vendored patch adds only
`ColorSpace::is_device_cmyk` and `is_device_gray`. It also tells the device whether a transparency
group is isolated or a knockout group. The wasm builds compile the interpreter and hayro's fonts for
size (`[profile.wasm-release.package.hayro-*]`): the PDF import is 80 KB smaller and the introspect
module 57 KB, and placing a page as vectors takes 0.6% longer, measured over 22 pages with the same
output.

## Amendment, 2026-12-30: a run names its font

The PDF reader (publish ADR 661) walks a page through the same interpreter and names a run's font as
the PDF does. A run set in a font the file does not embed did not say which one it was: Arial and
Helvetica are drawn with one substitute. The vendored patch adds `GlyphRun::font`, the font's
dictionary. The drawing of a placed page is unchanged.
