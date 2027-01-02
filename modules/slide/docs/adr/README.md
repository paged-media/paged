# Decision records — paged.slide

Range 700–749.

| ADR | Title | Status |
|---|---|---|
| [700](700-pptx-opens-as-a-generated-idml-package.md) | A PPTX opens as a generated IDML package, with inheritance resolved at import | Accepted 2026-10-05; amended 2026-10-19 (ADR 708), 2026-10-29 (ADR 712) |
| [701](701-paged-ooxml-is-vendored.md) | `paged-ooxml` is vendored from the Word plugin until it is published | Superseded 2026-10-19 by doc ADR 607 |
| [702](702-drawingml-is-read-as-an-element-tree.md) | PresentationML and DrawingML are read as an element tree | Accepted 2026-10-05 |
| [703](703-slide-data-storage.md) | Where slide-only data lives | Accepted 2026-10-05; amended 2026-10-29 (ADR 713), 2026-12-29 (ADR 728) |
| [704](704-pptx-export-regenerates-slides.md) | PPTX export regenerates slides and carries masters, layouts and themes | Accepted 2026-10-05; amended 2026-10-24 (ADR 711), 2026-10-29 (ADR 712), 2026-11-29 (ADR 726) |
| [705](705-powerpoint-is-the-oracle.md) | PowerPoint is the oracle | Accepted 2026-10-05 |
| [706](706-transitions-run-on-webgpu-with-gl-transitions.md) | Slide transitions run on WebGPU, using the gl-transitions shader collection | Accepted 2026-10-05; amended 2026-10-25 (ADR 721) |
| [707](707-embedded-fonts-are-decoded-and-given-to-the-document.md) | A deck's embedded fonts are decoded here and given to the document within their licences | Accepted 2026-10-14; amended 2026-12-29 (ADR 728) |
| [708](708-a-deck-is-built-as-a-native-document.md) | A deck is built as a native document with the engine's model crates | Accepted 2026-10-19 |
| [709](709-one-drawingml-chart-reader.md) | One DrawingML chart reader and model for paged.slide and paged.sheet; the layouts stay per module | Accepted 2026-10-19 |
| [710](710-chart-labels-are-formatted-by-sheet-format.md) | Chart labels are formatted by sheet-format | Accepted 2026-10-19 |
| [711](711-powerpoint-parity-program.md) | The PowerPoint parity program; export keeps untouched slides byte for byte | Accepted 2026-10-24; amended 2026-10-25 (ADR 717), 2026-10-29 (ADR 713), 2026-12-29 (ADR 728); comment model superseded in part 2026-11-01 (engine ADR 1055) |
| [712](712-two-level-masters-and-placeholders-as-overrides.md) | Two-level masters, every layout, placeholders as overrides; the Slide Master view; masters and layouts written back | Accepted 2026-10-29; amended 2026-12-18 (picture placeholders stay placeholders) |
| [713](713-live-theme.md) | Live theme: theme colours as swatches by key, theme fonts on the root styles, one mutation per theme | Accepted 2026-10-29 |
| [714](714-timeline-model-and-full-effect-set.md) | Timeline model and full effect set: the timing as a tree, a Rust player, layers composited on WebGPU, presets from PowerPoint | Accepted 2026-10-28; amended 2026-10-30 (motion paths on the canvas) |
| [715](715-live-charts-via-paged-sheet.md) | Live charts via paged.sheet: the chart's workbook in the slide wasm, slide-chart for the kinds it lays out, paged.sheet for the rest | Accepted 2026-10-25 |
| [716](716-slide-show-and-presenter-view.md) | Slide show and presenter view: one presentation in three roles, PowerPoint's keys, the slide sorter as a module view | Accepted 2026-10-25 |
| [717](717-live-presets-and-connectors.md) | Live presets and connectors | Accepted 2026-10-25; amended 2026-10-28 (pictures, format painter, SmartArt text), 2026-11-09 (adjust handles; SmartArt text turns), 2026-11-11 (the live preset is the engine's, engine ADR 1096); pictures amended by ADR 723 |
| [718](718-media.md) | Media: video and audio imported, played in the show, inserted, exported to PowerPoint and into the MP4 | Accepted 2026-10-30 |
| [719](719-document-styles.md) | Document styles: placeholders, table styles and shape styles as the document's styles | Accepted 2026-10-29 |
| [720](720-output-formats-including-mp4.md) | Output formats, including MP4: .potx, PDF handouts and notes pages, the outline, video; sections and custom shows | Accepted 2026-10-28 |
| [721](721-transitions-and-shader-effects-are-pure-webgpu-wgsl.md) | Transitions and shader effects are pure WebGPU/WGSL | Accepted 2026-10-25 |
| [722](722-one-drawingml-paint-and-effect-mapper.md) | One DrawingML paint and effect reader (`paged_ooxml::drawingml`), one mapper onto the engine (`dml-native`) | Accepted 2026-10-25, amended 2026-10-28 |
| [723](723-effects-parity-and-pictures.md) | Effects parity and pictures: bevels as the engine's bevel, patterns as tile pictures from PowerPoint's own cells, WebP/TGA/ICO/QOI written as PNG, the Format Painter | Accepted 2026-10-30 |
| [724](724-autofit-and-chart-data-reach-audit.md) | Autofit and chart-data editing: the W7 reach audit (autofit built since on the engine's shrink-to-fit, engine ADR 1061; chart data on paged.sheet's grid through the workbook door, extensions ADR 1102) | Accepted 2026-11-08; amended 2026-11-09 (twice) |
| [725](725-a-deck-names-its-slides.md) | A deck names its slides (the deck context's `pageNoun`, extensions ADR 1110), and a slide's actions stay on the slide in view, under the pointer or with the keyboard (F-47) | Accepted 2026-11-14 |
| [726](726-a-duplicated-slide-owns-its-parts.md) | A duplicated slide owns its parts: its chart with the workbook, its diagram parts and its tags are copied as PowerPoint copies them; a shared one is a fault of a written deck | Accepted 2026-11-29 |
| [727](727-the-deck-has-a-control-bar.md) | The deck has a control bar: the slide in view, its layout, its transition (one slide's, one step) and a preview of it that starts on the slide before and comes back | Accepted 2026-12-18 |
| [728](728-a-deck-is-a-whole-document.md) | A PowerPoint file as a whole Paged document, and back: one crate, `slide-file`, for the editor and every other surface | Accepted 2026-12-29 |
| [729](729-a-deck-is-edited-without-an-editor.md) | A deck is edited without an editor: one planner, `slide-model`, for the bundle's commands and panels and for every native surface | Accepted 2026-12-30 |
| [730](730-a-deck-of-its-own.md) | A deck of its own: a blank deck made in Rust, a document kind for the Slide application, empty text placeholders kept, a failed save that says so, Enter into a text | Accepted 2027-01-02 |
| [731](731-an-empty-placeholder-says-what-goes-in-it.md) | An empty placeholder says what goes in it: the prompts of a slide, read by `slide-model`, drawn over the slide by the application and part of no file | Accepted 2027-01-02 |
