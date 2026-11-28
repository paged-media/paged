# paged.slide — status

> Status as of 2026-11-11, commit `9ea72df91`: the last time this page was brought up to date. The
> live, tested state of every capability is the capability record,
> [docs.paged.media/state](https://docs.paged.media/state/).

Read from the code on 2026-10-30.

## Built

- **Package reading.** `pptx-import` reads a `.pptx` into the `pptx-core` IR: slide size, slides in
  order, slide masters with their text styles and colour map, layouts, themes, shapes (shapes,
  pictures, groups, connectors, tables, chart and SmartArt references), text, backgrounds, speaker
  notes, transitions (with their original XML), animation timing (verbatim), sections, embedded font
  references, and every chart part (`chart::Chart`: plots, series with their cached values, axes,
  title, legend, data labels).
- **Inheritance** (`slide-resolve`, ADR 702). Theme → master → layout → slide, placeholders by
  `idx` then type (pictures included), list-level chains, theme fonts, colour transforms, style
  references, group spaces and `grpFill`, gradients (sorted stops, per-stop alpha), translucent
  paints as item opacity.
- **Geometry** (`platform/shared/dml-geom`, `slide-geom` here; ADR 717). All 187 ECMA-376 preset
  shapes and custom geometry, as Bézier outlines, with their 243 adjust handles and their
  connection sites.
- **Live presets and connectors** (ADR 717). A preset shape keeps its preset, adjust values, flips
  and box in its label. Resized in the editor, it is drawn again for its new box (a rounded
  rectangle keeps its corner radius), with its detail element and text frame. A connector glued
  to two shapes (`a:stCxn` / `a:endCxn`) is routed again when one of them moves. Both are written
  in the edit's undo step. The selected preset shows its adjust handles (a host handle set the
  host's Selection tool drags, extensions ADR 1103); a drag changes the adjust values (one undo
  step). Insert ▸ Shapes opens a Shapes panel with every preset, and
  the typed command `media.paged.slide.insertShape` inserts one; either way the shape is a live
  preset. Export writes a live preset as `a:prstGeom` with its `a:avLst`.
- **Charts** (`slide-chart`). Clustered, stacked and percent bars in both directions, lines
  (smoothed), areas, pies and doughnuts, gridlines, axis lines, tick and data labels, legends;
  Excel's automatic value scale; Office's default chart-style paints. Drawn as groups of native
  shapes.
- **Live charts** (ADR 715; `slide-sheet`, `charts.ts`). Each chart's workbook is paged.sheet's,
  linked into the slide wasm: the embedded workbook (`c:externalData`) read by `sheet-xlsx`, or
  one made from the chart's cached values in PowerPoint's sheet layout, the series bound to the
  cells by their formulas, formulas calculated by `sheet-calc`. Kept per chart as a container
  part. Double-click a chart (twice: group, then chart) to edit its data in the chart data
  sheet (the `slideChart` context's frame surface around paged.sheet's grid, opened through the
  workbook door, ADR 724 amendment 1: the bound cells tinted, sheet tabs, formula bar, full
  screen); leaving redraws every frame of the chart in one undo step, where the frame stands now,
  and an unedited chart writes nothing.
  `slide-chart` draws the 2-D bar, line, area, pie and doughnut charts from the live values;
  paged.sheet's chart engine draws every other kind (scatter, bubble, radar, stock, surface,
  3-D, the Office 2016 kinds). Export writes an edited chart's part (caches from the cells) and
  its workbook; a made workbook becomes the chart's embedded one. Untouched charts keep their
  bytes. The slide wasm is 4.94 MiB with the sheet engine (+2.1 MB).
- **Tables and table styles.** All 74 built-in table styles (eleven families, plain or per
  accent) and a deck's own styles, resolved cell by cell in PowerPoint's layer order and written
  as native table styles (region cell styles, alternating fills) with local values only where
  the native cascade differs. A table without a known style is drawn as No Style, Table Grid.
- **Live theme** (ADR 713). Theme colours are swatches by key: the slot through the colour map
  and the colour's transforms (`Color/accent1 lumMod60000 lumOff40000`, "Accent 1, Lighter
  40%"), so `clrMap`/`clrMapOvr` resolve as swatch aliasing and `phClr` takes its style
  reference's key. Import writes a "Theme" swatch group (the twelve slots and the colour picker's
  five tints of each of ten), the theme's major and minor fonts on the root paragraph styles
  `Title` and `Body` (runs in another theme font take the `Headings font` / `Body font`
  character style), and the theme in the deck label. The Design panel (Design ▸ Themes) shows the
  gallery: the deck's own theme, two themes read from OOXML packages in this repository (Office,
  Office 2007 – 2010), four of paged's own; each with four derived variants (as it is, Dark,
  Shifted, Muted). Browse for Themes… reads a `.thmx`, `.potx` or `.pptx`. Applying a theme or
  variant is one batch, one undo step: every theme swatch takes its key's colour (computed by the
  slide wasm), the root styles and theme-font styles take the fonts, the label names it. Typed
  commands list the themes, apply one and remap a reference. Export writes a theme swatch as
  `a:schemeClr` with its transforms and the masters' theme parts when the document's theme is not
  the deck's; slides that were not edited keep their bytes.
- **Document styles** (ADR 719). Placeholders map to the paragraph styles `Title`, `Body`,
  `Body L1`–`L9` and `Other L1`–`L9` (the levels based on `Body`, each with its master text
  style's size, colour, alignment, indents and spacing); table styles to the native table and
  cell styles, whose fills name theme swatches; shape styles (`p:style`) to object styles named
  after their references, whose fill and line are theme swatches. The theme's references the
  document lost are shown as "N references missing · Remap" in the Design panel.
- **SmartArt.** Each diagram's drawing (the shapes PowerPoint laid out) becomes a group of
  native shapes; text boxes and style text colours as PowerPoint draws them.
- **SmartArt text pane** (ADR 717, amendment 2026-10-28). Import reads each diagram's data
  model: its text points by level and which drawing shape shows which. The Text Pane
  (Slide ▸ SmartArt text pane) lists the selected diagram's points. An edit writes the point's
  text into every shape that shows it, keeping its formatting, in one undo step. Typed commands
  read and set a point's text. Export writes the text back to new data and drawing parts of
  the slide. There is no layout engine: points are edited, not added or removed.
- **Pictures in every format** (ADR 717, amendment 2026-10-28). Insert ▸ Pictures… places a
  PNG, JPEG, GIF, BMP, TIFF, WebP, SVG, ICO, PSD, TGA, QOI, AVIF, JPEG XL, HDR, EXR, DNG or EPS
  file at its own size on the active slide (one undo step; typed command `insertPicture`).
  Export writes PNG, JPEG, GIF, BMP and TIFF as they are, with their content types. It decodes
  WebP, TGA, ICO and QOI itself and writes them as PNGs of their own pixels, the crop kept
  (ADR 723). It writes the formats that need the engine's decoders (PSD, AVIF, JPEG XL, HDR,
  OpenEXR, DNG, EPS) as a PNG of the frame, which the host renders (`render.element`).
- **SVG and icons.** Insert ▸ Icons… opens the Icons panel: sixteen icons drawn for paged
  (own work, CC0) and an SVG from a file; either is placed as an SVG, which the engine draws as
  vectors (ADR 723). Export
  writes it as PowerPoint does: `asvg:svgBlip` beside a PNG fallback the host renders at
  192 dpi. Import draws an `asvg:svgBlip` picture from its SVG.
- **The format painter.** Copy and Paste formatting (Slide menu; Ctrl/Cmd+Shift+C and
  Ctrl/Cmd+Shift+V in a deck; typed commands) copy a shape's fill, line, transparency and
  effects and its text's character and paragraph formatting onto the selected shapes or text,
  in one undo step. The Format Painter (Slide ▸ Format Painter) gives the formatting to the
  next shape clicked; invoked twice in quick succession it stays on until Esc (ADR 723).
- **Effects parity** (ADR 722, ADR 723). The outer and inner shadow, glow, soft edge, blur,
  fill overlay and reflection are the engine's effects. A top bevel seen from the front
  (`a:sp3d`) is the engine's inner bevel, written back as `a:sp3d` when edited. Each of the 54
  preset patterns is drawn as a picture of its tiles: the 8 × 8 cells read from PowerPoint's
  own PDF, on its 8 pt slide grid. The deck's `a:pattFill` is written back as it was. A
  shadow's perspective (scale, skew), a turned 3-D camera and a contour are drawn without that
  part and reported.
- **The native document** (`slide-native`, ADR 700, ADR 708). Built with the engine's model
  crates and opened as `.paged`, the same document the IDML package of before opened to. A
  master spread per slide master and one per layout based on it (ADR 712), a page per slide, every item, story and picture
  (pictures as image blobs); tables; text frames that grow from their anchored edge;
  PowerPoint's first baseline for percentage line spacing; unwrapped text; gradient feathers for
  translucent gradients; radial gradients centred where `a:fillToRect` puts them; slide numbers as
  page-number markers. A `normAutofit` body is the engine's shrink-to-fit (engine ADR 1061): the
  text keeps its written sizes, the saved `fontScale` / `lnSpcReduction` is the fit the engine
  starts from, and text that no longer fits after an edit is set smaller in PowerPoint's steps;
  export writes the fit back.
- **Slide state on pages.** Each slide's speaker notes, hidden flag and transition are written
  into its page's plugin metadata at import (`x-paged:media.paged.slide`), so they move,
  duplicate and undo with the slide (engine protocol 70).
- **Masters and layouts** (ADR 712, engine ADR 1026). Each slide master is a master spread and
  each of its layouts, used or not, a master spread based on it. Placeholders are layout items;
  a slide holds its own copies (engine overrides) and hides every placeholder of its layout. A
  layout hides the master's placeholders, and its art where it hides master shapes.
- **New slide from any layout** of any master: one undo step, the layout's placeholders copied
  and emptied (keeping their formatting), the footers left out. **Change Layout** (Slides panel,
  typed `changeLayout`) moves the slide's placeholders to the new layout's and adds the missing
  ones; **Reset Slide** (Slide menu) moves them back to their layout's places.
- **Slide Master view** (View ▸ Slide Master, a module view): the masters with their layouts as
  thumbnails; Insert Placeholder, delete a placeholder, Rename, Preserve, Delete an unused
  layout; a placeholder's text size and font style, which the slides that kept the layout's
  follow. Typed twins for each (`layouts`, `renameLayout`, `setPreserve`, `deleteLayout`,
  `insertPlaceholder`, `setPlaceholderStyle`, `changeLayout`, `command.slideMaster`,
  `command.resetSlide`). Export writes renamed layouts, the Preserve flag, a layout's edited
  shapes and placeholders (as differences), a placeholder's text style as its `a:lstStyle`, a
  deleted layout's removal and a slide's new layout; untouched masters and layouts keep their
  bytes. Shape click actions are also the engine's page-item hyperlinks.
- **Slides and Notes panels** (M3, first part). A sorter with a thumbnail per slide from the
  engine's renderer: click to go to the slide, drag to reorder, duplicate, delete, hide from the
  slideshow, each one undo step. A notes panel edits the active slide's speaker notes.
- **Palette commands and menus** (`src/commands.ts`, `src/menu.ts`). The user's verbs as
  palette commands (category Slide) with a menu entry each: File ▸ Open PowerPoint deck… (the
  importer, through the host's file picker) and File ▸ Export PowerPoint deck… (the exporter,
  through the host's file saver), and New slide, Duplicate slide, Delete slide, Move slide up and
  Move slide down under Plugins ▸ Slide. Each is offered only where it applies (a deck open, a
  slide active, more than one slide to delete, a neighbour to pass) and acts on the active slide;
  New and Duplicate run the typed commands, so the palette, a script and the Node CLI make the
  same slide; each is one undo step. A bare invoke that cannot act logs why and does nothing.
  Each slide verb has a key, a Cmd chord with its Ctrl twin (`SLIDE_KEYBINDINGS`): Option+Cmd+N
  new slide, Option+Shift+Cmd+N duplicate, Option+Cmd+Backspace delete, Cmd+Up and Cmd+Down
  move (PowerPoint's own; its Cmd+Shift+N and Cmd+D are the browser's new window and the
  editor's Place). A key is offered where its command is and no text caret is active; the
  editor's keybinding test holds the chords free of its own.
- **Comments** (ADR 711, amendment 2026-10-25). PowerPoint's threaded comments (text, author,
  date, status, replies, a position or a shape anchor) and its legacy comments are imported per
  slide into the document's comment model (engine ADR 1055): a thread anchored to its page or,
  for a shape comment, to `shape:<cNvPr id>`, keeping PowerPoint's own comment as its source. The
  host's Comments panel lists them (reply, resolve and reopen, delete) and the canvas marks open
  threads with a pin; comments undo and save with the document, and an older deck's container
  part `comments/comments.json` is read once and emptied. The engine's comment operations add,
  reply to, resolve and delete comments. Export writes a
  slide's comments back as one modern comment part when they changed (legacy ones converted),
  extends `ppt/authors.xml`, and keeps the bytes of every slide whose comments did not change.
- **The slide profile and Normal-view keys** (editor ADR 307). `?solo=paged.slide` opens the
  editor as a presentation program: the Slides rail on the left, the slide at the deck's size,
  Slide, Transition, Placeholder, Deck, Comments and Notes in the right dock. A deck holds the
  `slideDeck` document context, and PowerPoint's keys are scoped to it: Cmd/Ctrl+M new slide,
  Cmd/Ctrl+D duplicate slide while nothing is selected, PageUp and PageDown the previous and
  next slide; Delete on a focused thumbnail deletes its slide. Previous slide, Next slide and New
  comment are palette commands with typed twins and Slide menu entries.

- **Slide show and presenter view** (ADR 716). Slide Show ▸ From Beginning (F5) and From Current
  Slide (Shift+F5) fill the screen (extensions ADR 345): PowerPoint's keys (next, previous, a
  number and Enter, black and white screens, Home/End, the slide grid, laser, pen, erase, Esc),
  hidden slides skipped, automatic advance from the slides' timings, an end screen, loop on
  request; the editor goes back to the slide the show ended on. Presenter View (Alt+F5) keeps a
  console in the editor's window (the slide up, the next slide, notes with zoom, timer, clock,
  slide x of y, grid, black screen) and opens the audience in a window of its own, synced over a
  BroadcastChannel; without a second window it runs alone. Rehearse Timings writes each slide's
  time into its transition in one undo step. Frames are the engine's page layers (extensions
  ADR 346), prefetched, drawn without the editor's substituted-font highlight. Transitions play
  through the WGSL shader library (ADR 721) on WebGPU, with the deck's effect options; without
  WebGPU the show cuts and says so once.
- **Slide Sorter** (View ▸ Slide Sorter, ADR 716): a module view in place of the canvas;
  select, Shift/Cmd+click, drag to move the selection, hide, set the transition, double-click to
  open a slide.
- **The importer** (`packages/slide-bundle`, `@paged-media/slide`). File ▸ Open of `.pptx`,
  `.ppsx` and `.potx`: one wasm call (`importPptx`; `slide_js_bg.wasm` is 6.64 MiB (release, 2026-10-30), with paged.sheet's workbook engine for live charts and the WebP decoder) returns the package and a report; the host opens the package, and the source deck and the report are kept as container
  parts.
- **Embedded fonts** (ADR 707). `pptx-fonts` decodes the faces PowerPoint embeds: Embedded
  OpenType (all three header versions, XOR obfuscation) and MicroType Express (LZCOMP and the
  Compact Table Format: `glyf` with its glyph programs, `loca`, `cvt `, `hdmx`, `VDMX`), or a
  bare OpenType part. The licence decides first: installable and editable faces are decoded and
  given to the deck's document through the host's document-font door once it is open (a font the
  machine has wins); preview-and-print, restricted and bitmap-only faces are not used, and the
  import names each with the reason. A deck document opened again gets its faces back from the
  source deck it keeps.
- **PPTX export** (M4; `pptx-export`, ADR 704, ADR 711). File ▸ Export as PowerPoint writes the
  deck from the original the importer kept and the document itself (the host's `.paged`
  serialization):
  - **Slides:** in page order. A duplicated slide gets a slide part of its own. A deleted slide
    is dropped with its relationships and notes. Hidden flags and speaker notes are written; a
    notes slide is created from the notes master when a slide gains notes. Sections stay
    contiguous.
  - **Byte identity per slide:** a slide the document did not change keeps its part, its
    relationships and its notes byte for byte, and an unedited document exports the original
    file.
  - **An edited slide** is its original XML with only the edited shapes rewritten, and only the
    edited parts of each:
    - placement (in its group's space), outline (a live preset is written as `a:prstGeom` with
      its adjust values and box, ADR 717; a reshaped one becomes custom geometry), fill and line;
    - text, paragraph by paragraph: an unchanged paragraph keeps its XML, a changed one is
      written as differences from the shape's inherited defaults (list level from `Body Ln`,
      bullets, runs' font, size, bold, italic, underline, colour as a theme colour while it still
      is one, hyperlinks);
    - a picture's crop or image, a table's cell text, column widths and row heights.
  - **Shapes made in the editor** are written whole (shapes, text boxes, ovals, lines, pictures,
    groups); deleted shapes are dropped. Shapes the document never drew (hidden ones, OLE
    objects, content parts) keep their place.
  - **Slides made in the editor** become new slide parts on their layout. Their placeholders are
    written as differences from the layout's.
  - **Links:** text hyperlinks (URL, slide, show action) and shape click actions round-trip, and
    a link to a deleted slide is removed with its relationship.
  - **Reporting:** what cannot round-trip yet is listed in the export's diagnostics, one line per
    shape (see Not built yet). A host that cannot serialize the document gets the deck's slides
    as they were, and the edited pages are reported.
- **Links on import.** A run's `a:hlinkClick` becomes the engine's text hyperlink: a URL, the
  page of the slide it jumps to, or the show action as a `ppaction://` URL. A shape's click
  action is kept in its item metadata, along with its shape key, placeholder and preset.
- **Transition shaders** (ADR 721; `src/show/shaders`). Every PowerPoint transition is a WGSL
  shader over the two slide images: the 20 ECMA-376 effects, the 19 of PowerPoint 2010, the 12
  `p15:prstTrans` presets, with random choosing from a pool and morph playing as a cross-fade.
  One prelude declares the bindings and the `Uniforms` block, and `manifest.json` maps each
  PowerPoint id and its attributes to a shader and its parameters. `createTransitionRenderer`
  draws on the caller's WebGPU device, with lazy pipelines and ping-pong passes. Nine effects are
  marked as 2.5D approximations in the manifest: vortex, honeycomb, ferris, prestige, fracture,
  crush, airplane, origami and drape. Checked by naga (`slide-shaders`) and by the bun tests, and
  in Chrome by `tests/gpu`: every shader compiles with Tint, progress 0 and 1 reproduce the
  slides, golden frames hold at 0.25, 0.5 and 0.75, and every transition takes under 1 ms of
  GPU time per 1080p frame on an M3 Max (most take under 0.2 ms). The show runtime that plays
  them is the next part of M5.
- **Animations** (ADR 714). A slide's `p:timing` is read as a tree (`pptx_core::anim`: par /
  seq / excl, every behaviour, conditions, triggers, builds by paragraph; what the model does not
  know is kept as XML) and rides its page label with each shape named by its page item and shape
  key. Export keeps an unchanged timing's bytes, writes an edited one with the slide's written
  shape ids, drops (and reports) effects whose shape is gone, and removes `p:timing` when no
  effect is left. The player (`slide-anim`, `AnimPlayer` in the wasm) evaluates the tree from
  the clicks and shape clicks: PowerPoint's formulas and key points, motion paths, scale,
  rotation, colour, filters, repeat, auto-reverse, acceleration, seeking on the next click. The
  preset table is PowerPoint's own (the `animations` fixture: every effect its dictionary
  offers, every direction, every exit twin). In the show an animated slide is its background
  plus a layer per animated item (paragraph layers for builds by paragraph, extensions ADR 346
  C4), composited each frame by one WGSL shader with PowerPoint's 15 filters on WebGPU (Canvas2D
  without it); clicks play builds before the slide advances, back undoes one, a trigger shape's
  click plays its sequence. The Animations pane adds any preset to the selected shape (by
  paragraph on request), lists the effects with a timeline (drag to retime and reorder) and
  edits direction, start, duration, delay, repeat, rewind and trigger; Preview plays the slide
  over the canvas; the Animation Painter copies a shape's effects. A picked motion path is
  shown on the slide and edited with Bézier handles (an anchor with its handles, a handle
  alone; a double-click adds or deletes a point), one undo step, written back as `p:animMotion path`; Auto-reverse and Lock the path
  are effect options (ADR 714, amendment 2026-10-30). Typed commands add, remove,
  retime, move, list and preview animations.
- **Video and audio** (ADR 718, engine ADR 1027, extensions ADR 345, amendment 1). A picture with
  `a:videoFile` / `a:audioFile` opens as a movie or sound frame: the poster is its picture,
  the medium (`p14:media`'s part, or a link) a `paged/core/media/` part of the document, trim
  and fades from `p14:media`, volume, loop, hide while not playing and how it starts from the
  slide's timing (`p:video` / `p:audio`, the `mediacall` effect). The show and the audience
  window play each medium in a `<video>` / `<audio>` over its frame: at its build step or
  with the slide, else when it is clicked (a click plays and pauses), trimmed, looped, at its
  volume with its fades; leaving the slide stops it; a frame hidden while not playing is left
  out of the slide image. Insert ▸ Video… / Audio… (typed commands `insertVideo`,
  `insertAudio`) store the file in the document and place it with the video's first frame as
  its poster (a sound gets an icon), one undo step. Export keeps an unedited deck's bytes,
  writes an edited medium's trim, fades, volume, loop and hide, and writes a medium made in the
  editor as PowerPoint does (the media part byte for byte, its timing node, the main sequence
  that starts it on a slide without a timing). The video export draws a playing movie's
  pictures over its frame and mixes every playing medium's sound into an AAC (else Opus) track.
- **Files and output** (ADR 720, editor ADR 308). File ▸ Export… is a view in place of the
  canvas: PDF slides, handouts (1, 2, 3, 4, 6 or 9 a page; three with lines for notes) and notes
  pages, laid out by `slide-output` over the renderer's slide images (150 dpi; notes in
  Helvetica); the outline as RTF (Word's outline levels) or text, read from the document's title
  and body placeholders; Save as template (`.potx`, also File ▸ Save as template… and an
  exporter); a video (720p, 1080p or 4K at 24, 30 or 60 fps, each slide for its recorded time or
  the default seconds, transitions through the WGSL library) encoded with WebCodecs (H.264, else
  VP9) and muxed into MP4 by the bundle's own ISO-BMFF writer, with progress and Cancel. Opening a
  `.potx` makes an untitled presentation and says so. Typed commands run every export.
- **Sections** ride the label of their first slide: imported from `p14:sectionLst`, headed in the
  Slide Sorter (add at the selection, rename, move with their slides, remove), written back from
  the document. **Custom shows** ride the deck label by page: imported from `p:custShowLst`,
  edited in the Custom Shows panel (Slide Show ▸ Custom Shows…), played in their order, written
  back with the slides that are still there.
- **The PowerPoint oracle** (ADR 705). Scripts drive PowerPoint 16.113.3 to export PDF, per-shape
  geometry, first baselines and chart bars (`scripts/ppt-*`). Fixtures authored through PowerPoint:
  geometry, text, placeholders, motion, baselines.

## Verified

| What                                                                | Against                                                                                                                                                                                                                                                                                                                                | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shape geometry                                                      | PowerPoint's per-shape geometry, fixtures and corpus                                                                                                                                                                                                                                                                                   | 785 fixture and 1 530 corpus shapes within 1 pt (corpus lane run 2026-11-28, seven packs, with tables, charts, diagrams and rotated shapes counted; its bar is 95 %)                                                                                                                                                                                                                                                                                                                                             |
| First baseline and line pitch, percentage spacing                   | `baselines` fixture (5 fonts × 3 sizes × 4 spacings)                                                                                                                                                                                                                                                                                   | within the PDF's 0.96 pt quantum + 1 % of the size                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Chart bars                                                          | PowerPoint's PDF, 44 bars in 4 corpus charts                                                                                                                                                                                                                                                                                           | within 3 pt (label widths are not measured at import)                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Table styles                                                        | `tables` and `tablestyles` fixtures: 150 tables, all 74 built-in styles                                                                                                                                                                                                                                                                | every cell's fill within 4 RGB units, text weight and colour exact, every border by colour and width                                                                                                                                                                                                                                                                                                                                                                                                             |
| SmartArt                                                            | `smartart` fixture                                                                                                                                                                                                                                                                                                                     | every block within 1 pt, text colours exact                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Engine placement                                                    | the published canvas-wasm, headless, all five fixtures                                                                                                                                                                                                                                                                                 | a page per slide; every drawn item within 0.5 pt of the import                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Live charts                                                         | `charts` fixture (PowerPoint-saved: column, line, pie and scatter charts with workbooks, a column chart without one), Rust and headless on the real engine; corpus decks' 44 bars                                                                                                                                                      | workbooks read and made; a cell entered redraws the chart (one undo step) and exports; the exported deck re-imports with the same cells; an untouched deck exports its own bytes; slide-chart from the cells within 3 pt of every PowerPoint bar (paged.sheet's geometry: up to 19 pt off)                                                                                                                                                                                                                       |
| Edited charts open in PowerPoint                                    | PowerPoint 16.114.1 opening and saving as PDF the decks the Rust tests write (an edited embedded workbook; a made workbook embedded)                                                                                                                                                                                                   | no repair prompt; the edited values and series name drawn                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Export of slide order, duplicates, deletions, hidden slides, notes  | PowerPoint 16.113.3 opening the written decks (a fixture and a corpus deck)                                                                                                                                                                                                                                                            | opens without a repair prompt; every page pixel-identical to the expected original slide, in the planned order; notes read back by PowerPoint, line breaks kept                                                                                                                                                                                                                                                                                                                                                  |
| Written decks open in PowerPoint                                    | PowerPoint 16.115 opening eight written decks and the seven fixtures they are written from (`pptx-export/tests/ppt_opencheck.rs`, `scripts/ppt-opencheck.sh`; recording `slide-conformance/oracle/powerpoint/opencheck.tsv`, replayed against a hash of each written deck)                                                             | six open with no prompt (slides reordered, dropped, duplicated and hidden; notes made; a slide hidden; the first slide dropped; two decks with a slide written from the model after a move). **Two do not, an open writer fault:** a duplicated slide that holds a chart or a SmartArt diagram shares the chart part, or the diagram's data and drawing parts, with the slide it was copied from; PowerPoint loads the deck and then refuses the next file it is given. The package check names the shared parts |
| Written decks are sound packages                                    | every deck the export tests write, through `pptx-export/tests/support/package_check.rs` (shared with paged.doc)                                                                                                                                                                                                                        | every XML part parses; content types, relationship targets and used relationship ids are complete; each slide has its layout, master and theme; no slide, master, layout or shape id twice; no chart or diagram part on two slides. The 20 PowerPoint-saved fixture decks have no finding                                                                                                                                                                                                                        |
| Animated `tint`, `shade` and `scrgbClr` colours                     | the same colour elements as solid fills, exported by PowerPoint 16.115 as PDF (an animation's own frames cannot be recorded from PowerPoint)                                                                                                                                                                                           | six colours equal to PowerPoint's, as `slide-anim` reads them through the shared colour reader                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Embedded fonts, whole faces                                         | `fonts-full` fixture: PowerPoint embedding Lato (4 styles) and Gloria Hallelujah                                                                                                                                                                                                                                                       | every glyph's outline and program, every advance and every other table identical to the source fonts                                                                                                                                                                                                                                                                                                                                                                                                             |
| Embedded fonts, subsets                                             | `fonts` fixture: PowerPoint's default subsets, Caveat added                                                                                                                                                                                                                                                                            | every glyph a subset holds is the source's; each holds every character of the deck's text                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Embedded fonts in the wild                                          | 350 faces from 29 real-world decks (PowerPoint for Windows and Mac; TrueType and CFF; subsets and whole)                                                                                                                                                                                                                               | all decode and parse back; 12 faces matched to installed originals: 17 761 glyphs identical, `cvt `/`fpgm`/`prep`/`VDMX` identical, `hdmx` identical for every glyph a subset holds                                                                                                                                                                                                                                                                                                                              |
| Embedded fonts in the engine                                        | the published canvas-wasm and SDK 0.2.55-canary.0, headless                                                                                                                                                                                                                                                                            | before: every embedded family missing; after the faces go through the document-font door: none, each style served as the deck's face; File ▸ Open of the deck opens it with nothing missing                                                                                                                                                                                                                                                                                                                      |
| Export of an unedited deck                                          | four fixtures (Rust), the importer→exporter path headless and in the editor                                                                                                                                                                                                                                                            | byte-identical to the original                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Export, per-slide identity and regeneration (ADR 711)               | eight fixtures (Rust): the unedited document; moving the first, a middle and the last shape of every slide; hiding each slide                                                                                                                                                                                                          | unedited: the original bytes; each edit changes that slide part alone, and the shape reads back moved by exactly the edit, the same size                                                                                                                                                                                                                                                                                                                                                                         |
| Export of text, tables, new slides, new shapes, links               | fixtures (Rust) and the importer→editor→exporter path on the real engine, headless                                                                                                                                                                                                                                                     | rewritten text reads back with the level, alignment, indents, bullets, size, font, weight and colour import drew; edits, new slides and links read back as the document held them                                                                                                                                                                                                                                                                                                                                |
| Regenerated decks open in PowerPoint                                | PowerPoint 16 opening and saving as PDF the decks the Rust tests write (`PAGED_SLIDE_EXPORT_DIR`): text edit, resize, delete, table cell, new slide, new shape, text and slide links                                                                                                                                                   | all eight open without a repair prompt, with every slide; the edited cell, the new slide's placeholders (title, five list levels) drawn on its layout                                                                                                                                                                                                                                                                                                                                                            |
| Live presets and connectors (ADR 717, engine ADR 1096)              | the `connectors` fixture (PowerPoint moved a glued shape and resized a rounded rectangle on slide 2), Rust through the engine's mutations                                                                                                                                                                                              | our edit of slide 1 exports the same `a:xfrm` as PowerPoint's slide 2 for the moved shape, its three re-routed connectors and the rectangle (still `roundRect`, `adj` 30000), within 130 EMU; the engine refits and routes in the edit's own apply; the decks exported before the move opened in PowerPoint 16.114 without a repair prompt (to be checked again on the engine's presets)                                                                                                                         |
| Pictures in every format, SVG, SmartArt text (ADR 717, 2026-10-28)  | PowerPoint 16 opening and saving as PDF the decks the headless tests and `pptx-export/tests/smartart.rs` write: a PNG, JPEG, GIF, BMP, TIFF, WebP, PSD, TGA, QOI, ICO and SVG picture each; a SmartArt point edited in a shape of its own and in a shape of five                                                                       | all fourteen open without a repair prompt, with every slide; the SVG drawn from its `asvg:svgBlip`; the edited points' text drawn, the other points unchanged                                                                                                                                                                                                                                                                                                                                                    |
| Pictures, format painter, text pane on the real engine              | headless (canvas-wasm) and DOM tests                                                                                                                                                                                                                                                                                                   | each format inserted at its size and exported with its content type, the host-rendered PNGs written for the others; the painter's fill, line and text size in one undo step; a point's edit keeps the run's 55 pt and undoes in one step                                                                                                                                                                                                                                                                         |
| Comments, import                                                    | `comments` fixture (PowerPoint-saved: a thread with a reply, a resolved shape-anchored comment, a converted legacy one) and a legacy deck (Rust)                                                                                                                                                                                       | every comment's text, author, date, status, position (EMU and 1/8 pt confirmed by PowerPoint's own conversion), anchor and replies read                                                                                                                                                                                                                                                                                                                                                                          |
| Comments, export                                                    | Rust fixtures and the importer→editor→exporter path headless and in the editor (journey): unchanged; added, replied, resolved, deleted; duplicate; legacy; new slide                                                                                                                                                                   | unchanged: the original bytes; changed: only that slide's comment part and relationships, re-imported equal to what the document held                                                                                                                                                                                                                                                                                                                                                                            |
| Comment decks open in PowerPoint                                    | PowerPoint 16.113.3 opening and re-saving the six comment decks the Rust tests write                                                                                                                                                                                                                                                   | no repair prompt; the re-saved decks read back with the same comments (PowerPoint drops the milliseconds of the date)                                                                                                                                                                                                                                                                                                                                                                                            |
| Door, comments, theme, adjust decks open in PowerPoint (2026-11-09) | PowerPoint 16 for macOS opening, saving as PDF and re-saving the decks the bundle writes headless on the real engine: chart data edited through the workbook door, a modern-comment thread with a reply and a resolved one, the "Paper Dark" gallery theme, a dragged adjust handle, text added to a shrunk body                       | all five open without a repair prompt, every slide; the re-saves keep 9.25 in the chart cache, both threads, the reply and `status="resolved"`, the theme part, `adj` 39259; the shrunk body keeps the stored 40 % and runs past the slide (ADR 724 amendment 2)                                                                                                                                                                                                                                                 |
| Sections, custom shows, `.potx` (ADR 720)                           | PowerPoint 16 opening and saving as PDF the decks `pptx-export/tests/output.rs` writes; re-saving two as `.pptx`                                                                                                                                                                                                                       | no repair prompt, every slide; the re-saved decks keep both custom shows and both sections by name; the `.potx` opens as a new untitled presentation                                                                                                                                                                                                                                                                                                                                                             |
| MP4 video (ADR 720, editor ADR 308)                                 | Chromium's `<video>` (journey), bundled Chromium and Chrome with WebGPU                                                                                                                                                                                                                                                                | H.264 720p24, 89 frames: the duration the element reports within 0.1 s of the runner's, a frame decodes; the fade drawn on WebGPU in Chrome                                                                                                                                                                                                                                                                                                                                                                      |
| Video and audio (ADR 718)                                           | `media` fixture (PowerPoint-saved, self-made clip and tone), Rust and headless on the real engine; PowerPoint 16.114.1 opening and re-saving the exported decks                                                                                                                                                                        | imported with trim, volume, loop, hide and start; an unedited deck exports its bytes; an edited medium and media made in the editor (on slides with and without timing) open without a repair prompt and re-save with their media byte for byte                                                                                                                                                                                                                                                                  |
| Effects parity, pictures, Format Painter (ADR 723)                  | PowerPoint 16.114.3 opening and saving as PDF the decks the Rust and headless tests write (`PAGED_SLIDE_EXPORT_DIR`): the `patterns` deck with a moved shape; a bevel edited and one removed; a picture in each of PNG, JPEG, GIF, BMP, TIFF, WebP, TGA, QOI, ICO, PSD and SVG; an edited, locked motion path in the `animations` deck | all fifteen open without a repair prompt, with every slide                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Pattern cells                                                       | the `patterns` fixture: PowerPoint's PDF tiling patterns for all 54 presets (`tooling/oracle/office/powerpoint/ppt-pattern-probe.py`)                                                                                                                                                                                                  | the cells, the 1 pt bit and the 8 pt slide grid are PowerPoint's; the tile pictures match its cells bit for bit (the PDF's tiles are interpolated by the viewer)                                                                                                                                                                                                                                                                                                                                                 |
| Format Painter and motion paths in the editor                       | journeys `slide-effects` and `slide-motion-path` (bundled Chromium)                                                                                                                                                                                                                                                                    | a pattern kept through an edit; the painter gives the next shape clicked the source's shadow and turns off what the source has off; a motion path's end point dragged, written and undone; Lock the path written as `pathEditMode="fixed"`                                                                                                                                                                                                                                                                       |

Effects fixtures against PowerPoint's PDF (`scripts/fidelity-local.py --fixtures`, the engine's
CPU renderer; before = main at the start of ADR 723, after = this branch), median SSIM (worst
slide):

| Fixture  | 96 dpi before | 96 dpi after  | 144 dpi before | 144 dpi after |
| -------- | ------------- | ------------- | -------------- | ------------- |
| effects  | 0.955 (0.933) | 0.954 (0.932) | 0.958 (0.934)  | 0.962 (0.942) |
| patterns | 0.261 (0.242) | 0.245 (0.243) | 0.297 (0.255)  | 0.631 (0.613) |
| bevels   | 0.921 (0.895) | 0.920 (0.894) | 0.939 (0.916)  | 0.937 (0.911) |

A pattern's 1 pt cells score by pixel phase: at 96 dpi a bit is 1.33 px and both renderers
alias it differently, so only the 144 dpi column (2 px a bit) measures them. There, the slides
aligned within a pixel score 0.74–0.92. The bevels add the right effect, but whole-slide SSIM
does not move: the bands are narrow, and the engine shades them flat (ADR 723, Consequences).

Rendering against PowerPoint's PDF (local tool `scripts/fidelity-local.py`: the engine's CPU
renderer with the fonts PowerPoint used, 48 dpi, SSIM per slide):

| Corpus deck                  | Slides | Median SSIM | Worst slide |
| ---------------------------- | ------ | ----------- | ----------- |
| animation pitch deck         | 20     | 0.941       | 0.908       |
| black-pink business proposal | 20     | 0.917       | 0.878       |
| creative agency profile      | 20     | 0.939       | 0.900       |
| green minimalist proposal    | 20     | 0.882       | 0.818       |
| orange creative pitch deck   | 20     | 0.942       | 0.898       |
| white company profile        | 20     | 0.910       | 0.826       |
| white-lime education         | 4      | 0.995       | 0.995       |

These figures use an engine with master items painted in stacking order and radial gradients
placed by `GradientFillStart`; both ship in canvas-wasm 0.70.0.

## Open in M1

- **Fonts.** A deck's own fonts reach the document only when it embeds them. Fonts it names but
  does not embed must be on the machine; otherwise they render with substitutes. The green deck's
  Antonio is missing on the oracle machine too, and PowerPoint breaks its long title mid-word,
  which the engine does not.
- **Embedded fonts.** The bundle needs the document-font door (plugin-sdk ADR 328, published in
  0.2.55-canary.0); an editor pinned to an older SDK has no backend for it, and the import says
  the host cannot give the document the deck's fonts. On a host with `assets.documentFont@2`
  (plugin-sdk ADR 330) a face goes with its document, as editable embedding asks; on an older
  host it lives for the editing session, so another document opened later in that session can
  resolve it.
  Preview-and-print faces wait for a read-only view (the slideshow).
- **SmartArt layouts in fixtures.** PowerPoint draws a seeded diagram with its default layout
  only, so the fixture covers the drawing's lowering, not other layouts' shapes.
- **Editor wiring.** The editor loads the bundle on a branch, through a local link, and a
  journey opens a PowerPoint-authored deck there (ten 960 × 540 pt pages, the title slide drawn)
  and drives the Slides and Notes panels.
  It merges once `@paged-media/slide` is published: the first version by hand (trusted
  publishing cannot create a package), then the publish workflow takes over.

## Not built yet

- Masters and layouts (ADR 712): Insert Layout, Duplicate Layout and new slide masters; editing
  layout placeholders on the canvas (the view edits through its bar); deleting a slide master on
  export; a layout that paints its own background and shows master shapes holds a copy of the
  master's art. A placeholder Change Layout adds to an existing slide is exported as a plain
  shape, not a `p:ph`.
- Theme approximations (ADR 713): gradient stops, effect, bullet and pattern colours keep their
  values; only the Latin theme fonts are live; the variants are derived; a gallery theme keeps the
  deck's format scheme. Document styles (ADR 719): one set of placeholder styles per deck (the
  first master's); text and shapes keep their own values, so a style edit reaches new text, not
  existing paragraphs; object styles carry fill and line only, and export does not write
  `p:style` back.
- PPTX export of what the native model cannot say yet, or what export does not write yet:
  effect changes (shadow, opacity on its own), edits inside SmartArt other than its points'
  text (shapes, formatting, added or removed points), a chart's formatting
  (only its data is live), added, removed or
  merged table rows and columns, cell fills and borders, font styles other than bold and italic,
  edits to a plain colour swatch (its new colour does not mark its shapes edited; a theme
  slot's swatch is written into the theme part, ADR 713), a picture frame's
  reshaped outline, placeholders other than text ones on a slide made in the editor. Each is
  reported in the export's diagnostics, and the shape is written as the deck had it. A notes
  master for a deck that has none. Transitions, masters and layouts are still copied, not
  regenerated (later waves of ADR 711).
- Ink saved as annotations. Adding or deleting a motion path's points; a locked path is not
  kept in place when its shape moves. Animation approximations: ADR 714, Consequences.
- Live charts (ADR 715): a chart inside a PowerPoint group is drawn and its data exported, but
  not redrawn on the page after an edit; a duplicated slide's chart shares its chart part (an
  edit redraws both); the workbook edit itself is not on the undo stack (undo restores the old
  drawing); a chart's formatting is not editable; the data sheet edits values and formulas, not
  rows, columns or the series' ranges.
- Vector handouts and notes pages (they are 150 dpi images until the host offers a door for
  imposed PDF pages); notes text outside Windows-1252 in the PDF (printed as `?`); a video runner in a worker.
- Media (ADR 718): bookmarks, play across slides, a medium in a group, a replaced medium on
  export, an automatic start for a medium made in the editor on a slide that has animations
  (it plays when clicked); media that play only when clicked are not in the video export; an
  imported medium is kept twice (in the source deck and as its part).
