# Changelog

Notable changes to Paged: the engine, the built-in modules, the editor, the server and the
four npm packages (`@paged-media/paged`, `@paged-media/viewer`, `@paged-media/editor`,
`@paged-media/plugin-sdk`), which share one version.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions are
`0.<protocol>.<patch>`: the minor is the engine's wire protocol
([PM-0008](docs/adr/PM-0008-npm-packages-and-release.md)).

Releases before this file was started are described in the
[GitHub releases](https://github.com/paged-media/paged/releases); their history is not
repeated here.

## [Unreleased]

### Added

- **Viewer:** two-finger pinch zoom and one-finger pan on touch screens (`input.pinchZoom`);
  `viewer.resize()` and `viewer.registerFont()`; `contentBounds`; a camelCase session
  surface (`ViewerSessionApi`, `adaptSession`), which `createViewer` accepts beside the
  wasm's own names.
- **Viewer:** the layout `"spreads"` lays the pages of a spread side by side. The default
  stays one page under the other.
- **Viewer:** the `loaded` event carries `warnings` (an effect the viewer draws without);
  the error codes `ENGINE_FAILED` (fatal, sent once) and `DISPOSED`.
- **Preflight:** a document is checked against a printer's specification (output intent, bleed
  and the art that fills it, safety margin, resolution, ink limit, thin lines): the profile
  `print` of `paged preflight` with `--spec` and `--strict`, and "Print check" in the editor,
  whose findings Publication health lists. The publication contract's bleed, output intent and
  resolution are the specification when it names them.
  `paged preflight FILE.pdf` reads a finished PDF back.
- **PDF export:** the profile `print-coated` (PDF/X-4, PSO Coated v3, 3 mm of bleed, 300 ppi),
  and the editor's preset for coated paper.
- **Extension SDK:** a README for `@paged-media/plugin-sdk`; `explainApiMismatch` and
  `API_GENERATION_RANGE`; the API version reference
  (`platform/extensions/docs/reference/api-version.md`).
- **`@paged-media/paged`:** `THIRD-PARTY-NOTICES.md`, the Rust crates in the engine wasm
  with their licence texts, generated when the package is assembled.
- **Engine:** a golden native part per format version; a sweep that runs every mutation
  through apply, undo and redo with a scene integrity check.
- **Sheet:** a formula depth limit.
- `SECURITY.md`, this changelog, and a record of the prebuilt PDFium binary
  (`modules/publish/packages/pdf-bundle/bin/PDFIUM.md`).

### Changed

- **PDF export:** about three times faster from the command line on a document with photographs
  (one layout instead of two, pictures compressed on several cores), and a picture placed several
  times is stored once.
- **Command line:** `paged render --all` takes about half the time: pages are compressed and written
  while the next ones are drawn.
- **Engine:** in a long document with photographs, typing and moving a frame take about half the time, a
  style change and a batch of edits a third less, and opening it natively 40 % less. An IDML export of it
  is a third faster.
- **Editor:** exporting a job that was just checked hands over the checked PDF instead of writing it
  again. The press preset no longer takes whichever profile is registered first.
- **Extension SDK:** `API_VERSION` is `0.<generation>.<revision>` and moves with the
  contract (it was `0.2.0` throughout). A manifest's `"^0.2"` loads as before;
  `"^0.2.<n>"` is refused by a host older than revision `n`, and the refusal says which
  side has to move.
- **Extension SDK:** `@types/react` is an optional peer dependency (`>=19.3`), no longer a
  dependency. A TypeScript project installs it itself; `paged-plugin init` adds it to the
  extension it writes.
- **Extension SDK:** `paged-plugin modules-upload` exits 1 when an artifact is not hosted
  and no token is set, where it exited 0 having uploaded nothing.
- **Command line:** plugin bundles load only on request (`--plugins a,b`, `--plugins auto`
  or `PAGED_PLUGINS`), no longer from whatever is installed in the current directory.
  Saves are atomic, and JSON output carries no stack traces.
- **Viewer:** the viewer follows the canvas's size and the device pixel ratio and presents
  again; pages are placed at their x origin, so the pages of a spread sit side by side.
- **Editor:** the pages of a spread sit side by side on the canvas and meet at the spine. The
  rulers count from the spread in view, in the unit chosen in Settings, and a guide dragged
  out of one lands where the ruler says.
- **Editor:** keyboard shortcuts resolve by keyboard layout; the locale follows the
  browser; a panel or dialog that fails no longer takes the editor with it; a refused
  mutation is reported.
- **Editor:** plainer words. One name for one thing in menus and dialogs (Document setup…, All
  panels…, Keyboard shortcuts); panels no longer speak of the engine or show controls that
  cannot work yet; dialog buttons name their action instead of OK; technical error text stands
  behind Details; readouts follow the language's decimal separator.
- **Sheet:** the entry alert, Data validation, Filter, Sort, Goal Seek, New comment and Paste
  special are translated, with Paged's own wording.
- **Sheet:** a non-finite result is `#NUM!`; names and case folding work in every script;
  F4 leaves function names alone.
- **Editor:** the first save of a document asks where it goes; a document opened from the
  browser library saves there without a download. Files are named after the document's title.
  Cmd/Ctrl+Shift+S saves a copy (it exported IDML), and Ctrl+Y redoes (it switched to Outline
  view, which keeps ⌘Y).
- **Editor:** a press outside Settings keeps the changes; Escape and Revert changes put them
  back. Removing a checkpoint, a layout variant or a recorded action asks first. A message
  that offers Undo or a next step stays 12 seconds.

### Deprecated

- **Viewer:** the snake_case members of `ViewerSessionLike` (`register_font`, `page_count`,
  `set_page`, `page_layout`, `render_to_canvas_main`, `render_page_to_bytes`) for direct
  calls; use `adaptSession(session)` or the viewer's methods. They stay for as long as the
  wasm exports them.
- **Extension SDK:** `host.editor`, the raw editor handle, is tagged `@deprecated`: it is
  not part of the contract an extension can build on.

### Fixed

- **PDF export:** a gradient between CMYK swatches, and the CMYK and gray colours of a placed PDF,
  are written in their own inks: black text and black ramps print on the black plate alone. They
  went out as RGB.
- **Placed PDF:** gradients, multiplied and masked objects and one-bit pictures (stencils) are drawn;
  they came out in flat grey, unblended, whole or not at all. What the engine still cannot draw is
  reported.
- **PDF/X-1a, X-3:** flattening no longer changes how much an opacity mask hides.
- **PDF export:** a translucent colour of a placed PDF or SVG keeps its opacity (it was painted
  solid); a gradient feather fades its object instead of painting white over it, and a feathered
  object's fill no longer shows through its stroke.
- **Effects:** satin moves its copies by the full distance, as InDesign does.
- **IDML export:** a document whose hidden conditional text, note or tracked deletion holds a
  footnote is exported; the export failed.
- **PDF export:** text in any weight of a variable font is embedded, searchable text; every weight
  but the font's default was written as outlines. A font with CFF2 outlines no longer stops the
  export.
- **Engine:** drop caps, footnotes, text on a path and ruby in a variable font are drawn in the
  weight they are set in. SVG text says its weight.
- **Command line:** `paged export book.idml -o book.idml` no longer replaces the document with a
  PDF: the format is the one the output's name says.
- **PDF export:** a gradient on any shape but a plain rectangle (a polygon, a placed SVG) lies where
  the canvas draws it; it was written far off the page, so the shape came out flat or missing.
- **PDF/X:** the output intent names its printing condition, and PDF/X-4 carries no annotation.
- **Engine:** a saved document opens with the rendering intent and black point it was saved with;
  undoing a deletion puts bookmarks and tags back where they were; a failed batch keeps the redo
  steps; an equation left out of an IDML export is reported; numbers and nesting no file should
  hold no longer hang or crash an import.
- **Viewer:** a canvas without a CSS size no longer doubles at every resize on a high-density
  screen; a hidden one is drawn when it shows; bleed and pasteboard art stays in view at the
  viewport's edge; pictures are decoded for the zoom; a lost GPU can be asked for again; a
  disposed or reloaded viewer gives back its GPU memory and decoded pictures; a crash of the
  engine is one fatal error instead of an exception per frame.
- **Editor:** a file that cannot be read, and a new document that cannot be made, are reported
  and leave the open document as it was. The PDF export counts the default font.
  An editor that crashes shows what is kept of the work and a way on, not a stack trace; an
  engine that never started says so. A file dropped beside the canvas no longer leaves the page.
- **Editor:** without WebGPU the canvas draws text as sharply as with it. Each page is drawn
  as wide as it is on screen, after a quick first picture, once the zoom has held. An edit
  keeps the old picture until the new one is ready, so the page never blanks. Page names on
  the canvas sit close to their own page and no longer read as the next spread's. With
  objects selected, the breadcrumb names the page they are on ("Page 7 › 1 object"), not the
  page in view.
- **Viewer:** a `load` that resolves after `dispose()`, or after a later `load` started, no
  longer touches the session; overlapping loads bind the canvas once.
- **Engine:** a native part that cannot be read is refused or reported, never silently
  replaced; undo keeps its record when a replay fails; 18 mutation cases found by the
  sweep (table lines, layer removal, sections, text on a path, endnotes, flags and effect
  bags).
- **IDML:** references are decoded once on import and escaped once on export; edited
  swatches are written; a vertical guide on a right-hand page lies where InDesign has it.
- **Engine and editor:** the OpenType chips and controls (`characterOtfFeatures`) set the
  run's OpenType features, which print and export as `OTF*` attributes; they were stored and
  changed nothing. A value of `+tag` / `-tag` changes one feature and keeps the rest.
- **Engine and editor:** an item dragged onto another spread belongs to that spread, one undo
  back; a guide of the spread (IDML `FitToPage="false"`) is read, written, drawn and snapped
  to across the spread, and Cmd/Ctrl at the drop makes one; on the CPU lane the pages of a
  spread meet at the spine without a seam, in a turned view too.
- **Image and editor:** entering a picture's image editor ("Edit image", "Edit pixels") no
  longer marks the document as changed or adds an undo step; the frame is marked as the
  image editor's only when its pixels are applied. The Layers and Swatches panels name the
  context whose list they show ("Image layers"), not the module's id.
- **Editor:** a restored checkpoint is discarded only after the new one is written;
  library saves hold a lock across tabs; an engine trap is fatal instead of leaving a
  half-working editor.
- **`@paged-media/paged`:** the README's code fences and its description of plugin loading.

### Security

- **Parsers:** limits on counts, spans, nesting and dimensions read from a file (charts,
  slide and Word tables, the OOXML tree, PSD, PostScript, DXF, data expressions, image
  layers).
- **IDML:** package reads have a budget, and link names cannot leave the package.
- **ML host:** a per-launch token is required, and no program path is taken over HTTP.
- **Server:** sealing uses a random nonce; OAuth asks for consent and matches redirect
  URIs exactly; repository writes need membership.
- **Web module:** the sanitizer repeats to a fixed point, and the preview has a Content
  Security Policy.
- **Releases:** deploys wait for the commit's checks, and workflow actions are pinned by
  commit.

[Unreleased]: https://github.com/paged-media/paged/commits/main
