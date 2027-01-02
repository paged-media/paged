# ADR 1586 — A module's pages are printed from their scenes

- **Status:** Accepted 2027-01-02. Extends ADR 1584.
- **Scope:** `paged-view-scene` (`place_scaled`, the version of the bytes), `paged-renderer/src/view_scene.rs`
  (`paint_for_file`), `paged-export-pdf` (`ExportSession::add_page`), `paged-canvas/src/view_print.rs`, the
  `…ViewPdf…` doors of `paged-canvas-wasm`, and their halves in the editor's client and worker.

## Context

A worksheet prints pages that are in no document. A module could lower them to a document and export that, but then a printed
page and the worksheet on the screen would be drawn by two codes, and a sheet of a hundred thousand rows would be laid out
twice. A module already describes what a surface shows as a view scene (ADR 1584).

## Decision

1. **A printed page is a view scene as large as the paper**, in points. The preview draws it on the view surface; the PDF is
   written from the same scene by the same painter.
2. **Pages come one at a time.** `beginViewPdf`, `addViewPdfPage` for each page, `finishViewPdf`. A page is painted, written
   and let go before the next is taken, so a long print holds the file, its fonts and its pictures. No page count is asked
   for at the start.
3. **Text stays text.** The painter can name the glyphs, faces and characters of its text beside the display list, as the
   document build does, and the exporter embeds the faces. A variable face is embedded at the weight the text has. A stand-in
   face is embedded as itself.
4. **A page waits for what it lacks.** `addViewPdfPage` answers `false` when a page shows a picture or is set in a stand-in
   that is not here, and names both. The worker asks the host once for each and adds the page again. What cannot be had is
   left out (a picture) or set in the first face (text), and the finished print names the missing faces and the ones that may
   not be embedded.
   A native host has everything at hand: it gives the writer the scene itself, the faces its document is set in and the
   pictures (`ViewPrint::add_beside`), and no page waits. The SDK's headless host calls the same doors as the worker.
5. **The colours are sRGB**, tagged as such. A print has no output intent and no CMYK.
6. **The scene's bytes carry a version.** The engine and a module are two wasm files that can be of different builds. A scene
   of another version is refused with both versions named. A test holds the bytes of the current version, so a change to them
   cannot be made without raising it.

## Consequences

- The print needs no GPU and no document.
- The engine makes one such PDF at a time; starting another ends the first.
- Links, bookmarks and a tagged structure are not in a print: a scene has none of them.

## Evidence

`paged-canvas/src/view_print.rs` (the file is read back: its page size, its text, two weights as two fonts, a picture of two
pages once), `paged-renderer/src/view_scene.rs`, `paged-view-scene/src/{place,wire}.rs`, and
`apps/editor/apps/canvas/test/unit/client/view-pdf.test.ts`.
