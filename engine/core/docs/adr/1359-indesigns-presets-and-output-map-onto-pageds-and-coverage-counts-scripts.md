# ADR 1359 — InDesign's presets and output map onto paged's; coverage counts scripts

- **Status:** Accepted 2026-12-08. Amends
  [ADR 1320](1320-the-indesign-object-model-is-described-generated-and-measured.md) (the census
  keeps per-script rows; the scripts covered, of all and of the server's) and
  [ADR 1327](1327-indesign-documents-are-pageds-own-objects.md) (the PDF presets were a name
  table onto paged's profiles).
- **Scope:** Phase 4, adapter track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md):
  `paged-compat-ids-dom` (`dom/classes/`: PDFExportPreference, PDFExportPreset, Application's
  `importFile`; `dom/enums/`: AcrobatCompatibility, PDFXStandards, PDFColorSpace, Sampling,
  BitmapCompression, CompressionQuality, MonoBitmapCompression, ExportPresetFormat, every
  number recorded from InDesign 20.0.1; `src/dom/presets.rs`, `src/dom/joboptions.rs`,
  `src/dom/export.rs`; JPEGExportPreference, PNGExportPreference, DocumentPreset,
  DocumentPreference's setup, `src/dom/images.rs`, `src/dom/setup.rs`, `src/dom/scripts.rs`,
  `src/uxp/storage.rs`), `paged-host` (an image's pixel size), `paged-ps` (`syntax`),
  `paged-compat-ids-census` and dom-gen (the
  coverage counts, `dom/desktop-only.toml`), the conformance cases (`corpus/ids-scripts/`),
  the presets lane (`tests/conformance/presets.rs`,
  `tooling/oracle/indesign/pdfx/run-presets.sh`), `docs/reference/ids-dom.json`,
  `ids-census.json`, `ids-conformance.json`.

## Context

ADR 1327 named InDesign's six built-in PDF presets and mapped each onto one of paged's export
profiles; `app.pdfExportPreferences` had only `pageRange`. A script that reads a preset's
settings, changes the preferences, or brings its own preset as a `.joboptions` file had
nothing to run on, and ADR 1355 gave paged's PDF export the options such settings need.

The census's weighted coverage (ADR 1344) counts member uses. It does not say how many scripts
would run whole, and it mixes in what only the desktop application has (dialogs, the
selection, the active window), which no server script can use.

## Decision

### PDF presets and preferences

1. **One mapping.** `PDFExportPreference` describes InDesign's settings (44 members; the
   defaults are [High Quality Print]'s, which InDesign's own preferences start from).
   `presets::options` maps a set of their values onto paged's PDF export options (ADR 1355)
   and is the only place that does: a built-in preset, a session preset and
   `app.pdfExportPreferences` all export through it.
   - The PDF/X level chooses the profile: none `standard`, PDF/X-1a:2001 `print-x1a`,
     PDF/X-3:2002 `print-x3`, PDF/X-4 `print`. A built-in preset starts from the profile of
     paged's with the same settings (`proof`, `press`, `small`, and the three PDF/X ones).
   - A plain PDF's `acrobatCompatibility` sets `pdfVersion` (Acrobat 5 1.4, 6 1.5, 7 1.6, 8
     1.7; Acrobat 4's PDF 1.3 holds no transparency and writes 1.4); `pdfColorSpace` CMYK
     converts to the output intent, RGB keeps the numbers.
   - The pictures' sampling, target and threshold by kind, the colour compression (automatic,
     JPEG, ZIP; none writes ZIP) and its quality (minimum 25, low 50, medium 65, high 80,
     maximum 95), `subsetFontsBelow`, each printer's mark and its offset, the bleed (the
     document's, or the four lengths), the slug, bookmarks, hyperlinks, the tagged structure
     and the output condition map onto the options of the same meaning.
2. **Refused, not dropped.** What paged's export cannot honour is refused as `unsupported`,
   naming the member: the 2003 PDF/X levels, a grey colour space, JPEG 2000, bleed marks,
   reader spreads, guides and grids, nonprinting objects, the removal of a built-in preset.
   The members paged has no setting for (the greyscale and monochrome compressions, layers,
   thumbnails, optimisation, text and line-art compression, cropping pictures to their frames,
   the output condition's name) are kept and read back.
3. **Lengths.** The preferences' and presets' lengths are kept in points and read and written in
   the script's unit (`measurementUnit`; points under `AUTO_VALUE`, which has no document's
   rulers here).
4. **Names.** A built-in preset answers its English name and the name the recording host's
   German InDesign gives it (InDesign translates them; the PDF/X presets keep theirs).

### `.joboptions`

5. `app.importFile(ExportPresetFormat.PDF_EXPORT_PRESETS_FORMAT, file)` reads a `.joboptions`
   file into a session preset named after the file; `remove()` drops it. The file is read as
   PostScript syntax only, by `paged_ps::syntax` (paged-ps's scanner, nothing executed): the
   dictionary `setdistillerparams` takes, Distiller's keys (`CompatibilityLevel`,
   `CheckCompliance`, `PDFX1aCheck`/`PDFX3Check`, `PDFXOutputConditionIdentifier`, the
   pictures' `Downsample*`, `*Resolution`, `*DownsampleThreshold` as a multiple of the target,
   `*Filter`, `AutoFilter*`, the quality factor of `*ACSImageDict`/`*ImageDict`,
   `SubsetFonts`, `MaxSubsetPct`) and the Creative Suite and InDesign namespaces' settings
   among `OtherNamespaces` (the marks and their offset, the bleed, the colour conversion,
   bookmarks, hyperlinks, structure, slug, reader spreads, guides, nonprinting objects). A key
   with no member is left out. The other preset formats are refused. The test files are
   written for the tests.

### Images, document presets and scripts

6. **Images.** `exportFile(ExportFormat.JPG | PNG_FORMAT, file)` exports through paged's image
   export (ADR 1356) with `app.jpegExportPreferences` and `app.pngExportPreferences` at
   InDesign's defaults: the range or `pageString`, spreads, the resolution (1 to 2400, else
   30477), the bleed, RGB or grey, a transparent PNG background, JPEG's quality (low 75, medium
   78, high 94, maximum 99; PNG's is kept and changes nothing). Files are named as InDesign
   names them: the first at the path, the next `name2.jpg`, `name3.jpg`; a path without the
   extension gets it. InDesign rounds an image's pixel size, so paged's does too
   (`round(pt × dpi / 72)`). Refused: CMYK, no anti-aliasing, progressive JPEG, simulated
   overprint, a `pageString` that names no page (InDesign exports nothing).
7. **Document presets.** `app.documentPresets` (the built-in `[Default]`, also found as its
   German name) with `add`, `item` and `remove`; `documents.add(showingWindow, preset,
   withProperties)` maps onto paged's new document (ADR 1357) and, as InDesign does, ignores
   the preset when `withProperties` is given. `app.documentPreferences` and
   `app.marginPreferences` are session preferences; a document's preferences gain the page
   size (every page of the old size is resized), the orientation, the start page number, the
   page count, the intent, the bleed and slug offsets and `overprintBlack` (ADR 1357's row).
   Refused: a web or mobile intent, a primary text frame, margins in `withProperties`, the
   removal of the built-in preset.
8. **`doScript`.** A function receives `withArguments` as its one argument; source text and
   files get `arguments` holding `withArguments` as its one item. All four undo modes are accepted (the run stays one undo
   step per document; paged's steps carry no name, so `undoName` is dropped). AppleScript,
   Visual Basic and UXP script languages are refused; a value that is no enumerator raises
   30477, a missing file 48.
9. **UXP's `require`.** `require("uxp").storage` is `localFileSystem` over the job's sandbox
   (entries, files, folders, `formats`, `types`) and `require("os")` answers sandbox paths; one
   object per module per run. A UXP run settles its promises before it ends, a top-level
   `await` runs as the body of an async function, and a rejected top-level promise is the
   run's error. A module paged does not have raises InDesign's `Module not found` error and is
   counted; the pickers are refused.

### Coverage

10. **Scripts covered.** The census keeps, per script, the indices of the members it uses
   (without those its own source defines) and whether it uses ScriptUI or is compiled: no
   path, order or identifier. dom-gen counts the scripts every member of which is served
   (`scriptsCovered`), and of the scripts InDesign Server runs (`scriptsCoveredServer`).
11. **The desktop rule.** A script is a desktop script when it uses ScriptUI, is compiled
   (`.jsxbin`, unreadable), or uses a member `dom/desktop-only.toml` lists; each listed member
   cites Adobe's public documentation of InDesign Server's object model, which says the server
   has no active document, window or selection, no dialogs, menus or panels, and no copy and
   paste. A name another object of the server's model also has is not listed.
   `weightedMembersServer` is the weighted coverage over the members the server's scripts
   use. All four numbers are ratchets that only rise.

### Comparison

12. **The presets lane.** `export-presets.jsx` exports three documents (the conformance
   template, paged-gen's `transparency` and `images`) through each of the six presets, in
   InDesign (`run-presets.sh`) and in the adapter, the same calls on both. Both PDFs are drawn
   by poppler and compared page by page as the fidelity gate compares, and their metadata side
   by side; the recording (`tests/fixtures/presets-oracle.json`) keeps the metrics, the
   metadata and the digests, never InDesign's PDFs (the PDF/X ones embed Adobe's output-intent
   profile). The replay holds the page count, the PDF/X key, the output condition, the trim box
   and the tagging to InDesign's, and the pages below the bar to a falling ratchet.

## Consequences

- **The presets lane, recorded with InDesign 20.0.1:** 168 pages, 86 meet the bar and 82 do
  not (`BELOW`). The conformance template meets it on all six presets, and paged-gen's
  `transparency` on PDF/X-1a. Below it, in four groups, none of them loosened:
  - pages 6 to 14 of `images` on every preset (54). They place a picture
    (`photo.webp`) the lane does not put beside the documents: InDesign, with no stored
    preview in a generated document, draws the empty frame; paged stamps its missing-picture
    placeholder (30 % grey and a cross, drawn to match InDesign's PDFs of documents that do
    store one). The lane's set-up, and paged's placeholder where no preview is stored: the
    fidelity gate's reference of that fixture covers pages 1 to 5 only, so these pages are
    measured nowhere else;
  - `transparency` at Smallest File Size (11 of 12): paged keeps the rasters of effects at
    its own resolution and compression, where InDesign resamples them to the preset's 100
    ppi and compresses them as JPEG at low quality;
  - `transparency` at PDF/X-3 (8 of 12): paged's PDF/X-3 flattening differs from InDesign's,
    where its PDF/X-1a flattening now meets the bar on every page;
  - pages 4, 7 and 8 of `transparency` at High Quality Print, Press Quality and PDF/X-4
    (9): live transparency, which poppler composites slightly differently for paged's blend
    groups than for InDesign's (mean ΔE 0.1 to 0.22, p99 2.8 to 4.1).

  The page count, the PDF/X key, the trim box and the tagging agree with InDesign's on all 18
  exports; the output condition on the PDF/X ones. A plain PDF of paged's carries the host's
  CMYK profile as an output intent (`Custom`) where InDesign's has none, and paged's automatic
  compression keeps some pictures lossless that InDesign writes as JPEG.
- PDF/X-4 now also names itself in the Info dictionary (`GTS_PDFXVersion`), as InDesign's do.
- A printer's marks take InDesign's margin: crop marks 15 pt long, from the offset to the
  media box's edge, so the margin is the offset plus 15 pt whichever marks are on (paged's
  marks were 18 pt long with 6 pt more; measured on InDesign 20.0.1's PDFs at offsets of 6 pt,
  6 mm and 12 mm, with page information, registration marks and colour bars).
- **Conformance:** 52 public cases with Phase 3B's, 51 passing in every dimension; this phase's ten were
  recorded with InDesign 20.0.1. The one difference the ratchet records is the U+FEFF markers
  InDesign keeps around tagged text (`xml-import`'s state). InDesign's PDF of
  `pdf-export-preferences` embeds its CMYK working profile and is compared by existence until
  paged takes a profile inclusion policy (`includeICCProfiles`).
- **The UXP case waits.** `uxp-require` is in `corpus/ids-scripts-pending/`, out of the public
  set, until InDesign can record it; the adapter's own tests hold `require("uxp").storage` and
  `require("os")` meanwhile. The recorder's UXP lane (`run-script.sh` with a `.idjs`) starts a
  generated wrapper by `app.doScript(File, ScriptLanguage.UXPSCRIPT)` from ExtendScript, then
  waits for the file the wrapper writes through `localFileSystem`. With InDesign 20.0.1 the
  call returns but the file never comes: on two fresh launches, with the wrapper in the
  temporary folder and then under the home folder, with and without `withArguments`, with and
  without a Proxy around `require("uxp").script`. One plain UXP script started the same way
  did write its file once; after a UXP script set `app.scriptArgs` while an ExtendScript call
  was running, the two blocked each other and no UXP script ran again until InDesign was
  restarted. To reproduce: `bash tooling/oracle/indesign/scripting/run-script.sh
  <file>.idjs`, which answers "the UXP script wrote no result" after `--timeout`.
- **The recorder waits for InDesign to finish launching.** An ExtendScript call sent while
  InDesign was still starting made it quit (-609, the connection invalid); `run-script.sh` now
  asks `get version` until it answers twice in a row before it sends a script.
- **Coverage.** Merged with Phase 5 alone: `weightedMembers` 69.0 % (from 67.1 %),
  `weightedMembersServer` 80.1 %, `scriptsCovered` 27.3 % (218 of 798 scripts),
  `scriptsCoveredServer` 45.1 % (160 of 355). Merged with Phase 3B's text as well:
  `weightedMembers` 76.8 %, `weightedMembersServer` 86.8 %, `scriptsCovered` 35.0 % (279 of
  798) and `scriptsCoveredServer` 55.8 % (198 of 355). The phase aimed at 70 %. The members
  that keep most of the server's scripts out now are graphics (`graphicType`, `paths`,
  `pathPoints`), `layer`, `units`, the language's (`unload`, `addEventListener`) and UXP's
  `storage`.
