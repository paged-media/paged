# ADR 662 — Artwork is placed by one rule on every surface

- **Status:** Accepted 2026-12-30.
- **Scope:** `crates/pdf-import/src/command.rs`, `placed-losses.json`, the wasm surface
  (`pdf_place_request_wasm`, `pdf_convert_request_wasm`), `packages/pdf-bundle/src/vectors/place.ts`,
  `engine/core/crates/paged-host/src/{link.rs,modules/pdf.rs}`. Extends
  [ADR 658](658-a-pdf-page-places-as-native-vectors.md) and
  [ADR 661](661-one-reader-for-every-pdf.md); applies engine ADR 1539.

## Context

The commands `inspectPdf`, `placeVectors` and `convertPlacedToVectors` needed the editor's bundle. The reader
was shared (ADR 661), but where a page goes, how a placed frame's page maps onto the document and what the
report says were TypeScript. `paged place --artwork` had rules of its own for the same page.

## Decision

1. **`pdf_import::command` decides.** `place_request` turns the command's arguments into the reader's
   request: the page, its box, the scale (100 %, or what fits the page) and the place (centred unless
   named). `convert_request` does it for a frame that shows a page. `answer` writes the result with its
   report. The bundle asks for the first two through the wasm; `paged-host` calls all three.
2. **`paged-host` pastes in one place** (`link::paste_pdf`), for `--artwork` and for the commands. Text in a
   font the document lacks is put in again as outlines, in the same undo step.
3. **Two commands are the editor's.** `importPdf` puts another document in its window; a program opens a file by
   its path. `choosePage` asks a person in its panel; `placeVectors` takes the page.
4. **One script proves it**: `test/parity/artwork.js` logs `artwork.log` in the editor's host and in `paged-host`.
5. **The report's English is held equal** between the bundle's catalogue, which has the translations, and
   `placed-losses.json`; the reader's test holds that file to every code it reports.

## What changed for the editor

- **Converting a frame in an InDesign document puts the artwork where the frame was.** The page's origin
  on its spread was subtracted from a transform that no longer contained it. In a document whose pages
  start at (0, 0) nothing showed; in an InDesign document the artwork landed on another page.
- **Text in a missing font becomes outlines, as the report says.** The second paste deleted the first one's group
  with a command that takes no group, so it was refused and the text stayed live.
- `elementId` and `pageId` may be addresses (`rectangle:u1`, `page:#2`); a page the document does not have is
  `invalidValue`.
- The refusal of a frame that shows no file speaks of the frame, which need not be selected.

## Consequences

- A script's bytes are base64 text on every surface (extensions ADR 329, amendment 1).
- Without a selection `convertPlacedToVectors` needs its `elementId`.
