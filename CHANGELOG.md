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

- **Every surface:** Word (`.docx`, `.dotx`, `.docm`, `.dotm`), RTF, OpenDocument text (`.odt`, `.ott`),
  PowerPoint (`.pptx`, `.potx`, `.ppsx`), PDF and Illustrator files open on the command line, in scripts, jobs,
  `POST /run` and MCP as they do in the editor, told by their content. A Word or PowerPoint document is
  written back into the file it came from; one nobody edited comes back byte for byte. A template opens
  untitled. What could not be read is in the report.
- **Every surface:** Excel (`.xlsx`, `.xlsm`, `.xltx`, `.xltm`), OpenDocument (`.ods`, `.ots`), CSV and TSV files open as
  documents, with the first sheet on the pages and the whole workbook kept. `paged place` puts cells (`--sheet`,
  `--range`) or a chart (`--chart`) into a frame's place. The workbook is written back as `.xlsx`, `.xlsm`, `.csv` or
  `.tsv`; one nobody edited comes back byte for byte.
- **Every surface:** web frames show their HTML and CSS in every PDF, image, SVG, digest and check the command
  line, scripts, jobs, `POST /run` and MCP make, as in the editor. Drawing them does not change the document, and
  nothing is loaded from a network; what a frame lacks is said. `paged bake`, `frame.bake()` and
  `paged.bakeWebFrame` turn a web frame into page items.
- **Every surface:** a script, a job, `POST /run`, MCP and the command line read and write web frames
  (`media.paged.web/webFrame`, `templateVar`, `cssVar`) and run their commands, and inspect a PDF, place a page of
  it as artwork and convert a placed one (`media.paged.pdf`), with the editor's arguments, answers and refusals.
- **Every surface:** an HTML file opens as a document, on pages of its `@page` size or A4, and `paged place`
  puts one into a frame. Pictures, stylesheets and fonts beside the file are stored with it.
- **Every surface:** the image actions (convert, crop, resize, fit, adjust, greyscale, sharpen, info) run in
  scripts and jobs, on the command line and over MCP, and so do the steps of a picture column in `paged data
apply`, a merge and a publication. Removing a background still needs the editor.
- **Every surface:** the layers, masks, adjustments and smart objects of a placed picture are read and written by
  address, with the picture, the layers and the undo step the editor makes. What needs the graphics processor
  (Develop, Dissolve) is refused with the reason.
- **Every surface:** a slide deck is edited in scripts, jobs, `POST /run`, MCP and on the command line as in the
  editor: slides, layouts, sections, placeholders, themes and SmartArt text. So are a text's breaks, a page's size,
  margins and columns with its text, and a Word section's headers and footers; movies and sounds go on a page.
- **Command line:** `paged place` puts a Word, RTF or OpenDocument file into a frame's place, with the fonts it
  embeds. A document with text is written as a new Word file (`-o x.docx`).
- **Every surface:** a picture is known by its content, whatever its name: JPEG, PNG, TIFF, Photoshop, PDF,
  Illustrator, EPS, SVG, DXF, WebP, AVIF, JPEG XL, GIF, BMP, DNG, OpenEXR, HDR, TGA, QOI and ICO. Opened, it is a
  document of its size, never written over. `paged place` takes them all; `--page` picks a PDF's page, and
  `--artwork` turns a PDF page or an EPS into editable items.
- **PDF:** a PDF opens as a document with threaded text, styles, master pages, pictures and comments, whatever
  its length. `--pdf-mode`, `--pdf-max-pages` and `--no-pdf-comments` (a script's `pdf` option) say how.
- **Every surface:** pages are drawn as WebP, TIFF, GIF, BMP, TGA, JPEG XL and SVG beside PNG and JPEG (`paged
render`, scripts, jobs, `/run`, MCP).
- **MCP:** tools for package, preflight, sign-off, data, template, links and fonts; a script there opens, saves,
  exports and packages files of the library, as on the command line.
- **Command line:** `paged library` pushes, pulls and clones documents of a paged.server; `--role` limits what
  `invoke`, `session` and `mcp` may change.
- **Engine:** align, distribute, transform each, transform again, resize, arrange, delete with groups, merge
  cells with their text, distribute columns, clear overrides, redefine a style, create guides and replace found
  text are operations every surface has (`paged ops`).
- **Alternative text** is a property of a page item (Object Options, scripts, IDML). A tagged PDF carries it.
- **Preflight:** the profile `design` checks a document's design constraints, small text, contrast and
  overrides; the editor's live check and `paged preflight` find the same.
- **PDF export:** a preset can be saved as a profile file the command line reads (`--profile <file>.json`).
- **A document carries its embedded fonts,** which go before the fonts installed on the machine.
- **Viewer:** says when the profile a document names is missing, and which effects it approximates.
- **Engine:** `splitPath` (`paged.splitPath`) cuts a path into complete copies of itself; `createGroup` groups
  siblings inside the group they are in.
- **Engine:** an SVG `<pattern>` is imported as a pattern swatch, on fills and strokes; it was dropped.
- **Draw:** what an SVG, DXF or EPS import or export could not carry is listed in the Compatibility
  report, under its own format.
- **Publish:** a page of a PDF or Illustrator file arrives as editable artwork, as the file itself, unchanged, or
  as pixels at a chosen resolution (File ▸ Import artwork).
- **Draw:** an Illustrator file of several artboards asks which one; it placed the first. paged.draw on its own
  has artboards, the mesh tool, type settings, preflight, separations and export.
- **Image:** Insert ▸ Documents and embeds ▸ New image… makes an image to paint in, with its size,
  resolution, color mode, depth and background.
- **Image:** a PSD with a Color Balance, Selective Color, Gradient Map, Brightness/Contrast, Photo Filter
  or tinted Black & White layer, or a group with a vector mask, opens with its layers. They are computed
  as Photoshop does, so a document that uses Color Balance, Selective Color, Gradient Map or Photo
  Filter looks different from before. Black & White has a tint.
- **Image:** a smart filter has a blend mode, and the filter mask of a smart object is painted with
  the brushes and fills, like a layer mask.
- **Extension SDK:** `ImportRequest.intent` and `target` tell an importer what the person asked
  for; a rejected `document.onWillSave` listener reaches the host.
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
- `SECURITY.md` and this changelog.

### Changed

- **`paged-node`:** the commands it shares with `paged` run the native binary; the JavaScript host remains for
  plug-ins, `run`, `ai` and `ml`. `apply` and `merge` are `paged data apply` and `paged data merge`; `mcp` is
  `paged mcp`; `--pdf-standard` is `--standard`; nothing is saved in place without `-o`.
- **Command line:** pages count from 1 in every page list. A file is written under the name of its format: an
  extension that contradicts `--format` is refused.
- **`POST /run`:** refuses an option it does not know.
- **Extension SDK:** 1 px is 1 pt in lengths, as everywhere else. Data expressions keep 96 px per inch.
- **Extension SDK:** `document.onDidChange` is silent about an operation that had nothing to do.
- **Editor:** the Export dialog lists the engine's PDF profiles. "Press" is the engine's (PDF 1.4, converted to
  the output intent); the former preset is "Print with marks".
- **Editor:** File ▸ Open of an Illustrator file opens it as a document. A PDF that cannot be read is refused
  with the reason; it no longer opens as page images on its own.
- **PDF:** a page placed as artwork has its text as paragraphs, not a frame per line; placed as pixels, it is
  transparent where the PDF paints nothing. The command `importPdf` has the modes `editable` and `image`.
- **Editor:** overset text is an error in the live check. A new document's setup is no undo step.
- **Image:** a layer edited by address, from a script or the properties panel, shows in its frame at once; without a
  graphics processor it stayed as it was until the image was opened. A smart object can be turned, flipped and
  cropped with its picture there.
- **Fonts:** text set in the stand-in face is reported on every surface.
- **A document's working profile** applies wherever it is opened, not only in the editor.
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

- **Engine:** an item with an opacity mask can be deleted, alone or in a group; its mask goes with it.
- **PDF:** a placed page converted to artwork stays where it was in a document from InDesign; it landed on
  another page. Text in a font the document lacks becomes outlines, as the report says.
- **Web frames:** baking a frame with several named flows puts each flow into its own frames.
- **Extension SDK:** a command's `bytes` can be given as base64 text, and a script gets a command's bytes as
  base64 text, as without an editor.
- **Scripts:** a sign-off without a date is dated today; it was dated 1970.
- **Command line:** `paged new` with facing pages swaps the inside and outside margins on left pages.
- **Data:** `paged data apply` says when an image column's actions were not applied.
- **Preflight:** exceptions of a publication contract count in `paged preflight` and in sign-off, not only in the
  editor's panel.
- **Package:** a picture found through `--link-folder` is collected.
- **Server:** `save_document` keeps to the branch the document was opened from; the engine image builds again.
- **Settings:** ink, color and proof settings undo through their own operations.
- **Word:** paragraphs typed or removed without change tracking are saved at their place; text typed into an
  empty paragraph is kept; removing a character format from rewritten text holds; a line end inside a run is a
  space.
- **PowerPoint:** a resolved comment with replies stays resolved.
- **Editor:** a PDF holds a CMYK picture's own inks while the picture is still open in the image editor, and
  open edits go into the document before the export; the PDF took the screen's RGB.
- **Image:** a type layer stays text when the canvas is turned, flipped or straightened, also in the
  headless canvas operations. A tool that stays in hand follows the turned picture. An edited Photoshop text keeps its rotation, kerning, OpenType features
  and glyph stroke in the file.
- **Image:** the PSD and layered TIFF exporters work for every image, not only one opened from a PSD,
  and refuse with the reason instead of flattening the layers.
- **Image:** exports with pending adjustments keep 16 bits, HDR images keep their values above white,
  and a PSD's own RGB profile stays with its pixels in every file written from it.
- **Image:** a CMYK picture stays CMYK in its frame after an edit, with its own inks, profile and
  resolution, and again after reopening. A commit with nothing edited leaves the placed file alone.
- **Draw:** Live Paint paints edges (Shift with the Bucket), fills a region despite small gaps (Close gaps
  up to) and closes a gap for good (Close gap). A fill goes under the strokes round it. After an edit
  each color moves to what its region became; where a region was split or two colors were joined, the
  panel asks and changes nothing before you answer.
- **Draw:** a traced image that was edited by hand is replaced only when you say so, also when its
  picture changes or the command runs. The Image trace panel offers Replace, Trace as copy and
  Keep edited, and shows the size the picture was traced at. A cropped picture is traced at the
  resolution of the crop, and only where the frame shows it.
- **Draw:** the copies of a repeat or a pattern, and the pieces of the Knife, the Path Eraser and Shape
  Builder, keep every fill, stroke and effect of their source, its opacity, its style and its place in
  the stack. What cannot be copied is named before anything changes. Shape Builder places a piece
  correctly when the shapes are turned or scaled differently, and artwork inside a group can be
  repeated.
- **Engine and Draw:** Pathfinder, Shape Builder, Live Paint and the region query combine moved,
  turned and scaled shapes where they are drawn; they used the stored paths and ignored the
  transforms.
- **Draw:** Create outlines converts a frame's own letters, also when frames lie over each other,
  and converts nothing when overset, stroked or threaded text would be lost.
- **Draw:** Recolor keeps a gradient's kind, midpoints and opacity, reaches every appearance
  layer, and leaves spot colors on their plates unless conversion is asked for.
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
- **IDML export:** a footnote added to text made in Paged is exported, with the text after it. The first save
  left the note out, and the next one wrote it over the words that followed. Files saved so are repaired.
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
- **Image:** a picture with a drop shadow, a glow, an overlay, a stroke or a satin effect no
  longer turns blank in Chrome. GPU work the browser refuses is never taken for a picture:
  the layers are composited without the GPU instead.
- **Image:** a layer's name or lock, a link, a path and the resolution are saved and exported;
  a new adjustment layer is applied once; Save writes the image as it is now, never bytes
  staged earlier; Cancel in a filter dialog leaves redo and the unsaved state as they were;
  the PSD section and the Layers panel edit the same layers.
- **Editor:** when a module cannot put its open work into the document (an image being edited,
  cells just typed), Save, Save a copy, the embedding API's `save()` and a switch to another
  tab ask what to do. They used to go on without it, and the header said "Saved".
- **Editor and Image:** a picture opened with a document open becomes a document of its own; it
  went into the image panel and nowhere else. Replacing a picture with a Photoshop file
  replaces it; it was only previewed. A picture the document does not take leaves no empty
  frame and says so.
- **Image:** a copy of a frame, and undo, keep a picture's layers however often it was saved to the
  document. Only revisions that nothing but undo reaches go, oldest first, once they take more than
  256 MB; before, everything older than eight went. An edit after an undo no longer writes over the
  revision it replaced. Problems says when a picture's stored layers are missing or damaged.
- **Extension SDK, CLI:** a container part that an item of the document names is not deleted.
- **Draw:** undo takes the settings of a repeat, blend, pattern, live paint group, path
  arrangement or graphic style back with the artwork, also after saving and reopening.
  Settings saved by a newer version of Paged, or damaged ones, are never written over; Problems
  names them.
- **Draw:** an SVG, DXF, Illustrator or EPS file that cannot be imported says so, with the
  reason; it was reported as imported.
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
- **Sheet:** what someone changes in a placed table while its refresh is under way counts: a header row added in that
  moment stays above the cells. A placed table on a page not yet drawn is found again after reopening.
- **Sheet:** a table that runs through linked frames keeps the rows of all of them when the document is opened
  again; it lost those after the first frame. One that does not fit its frames leaves rows out until it does,
  not one row per change.
- **Embedded editor:** Submit pressed right after the last value was typed submits; it asked for a second press.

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
