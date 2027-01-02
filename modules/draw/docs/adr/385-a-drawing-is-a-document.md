# ADR 385 — A drawing is a document

- **Status:** Accepted 2027-01-02.
- **Scope:** `packages/draw-bundle/src/document/`, `manifest.json`. Uses editor ADRs
  [1266](../../../../apps/editor/docs/adr/1266-a-document-kind-owns-the-files.md),
  [1267](../../../../apps/editor/docs/adr/1267-an-applications-document-in-the-engine.md) and
  [1269](../../../../apps/editor/docs/adr/1269-an-application-of-drawings.md).

## Context

The module draws on the pages of a document that somebody else made. As an application of its own it has to
say what a drawing is, how one begins and which files it can be read from.

## Decision

1. **A drawing is a Paged document whose pages are its artboards** (`media.paged.draw.documentKind.drawing`).
   It is saved as `.paged` and has no format of its own. The module's recipes are in it as in any other.
2. **New asks for the size, the unit and how many artboards.** Every artboard has a place of its own on the
   canvas from the start, so that another order moves none. A new drawing starts with the rectangle tool, one
   that was opened with Select.
3. **SVG, DXF, PDF and Illustrator files are opened, not saved.** The engine reads SVG, DXF goes through
   the module's interchange kernel, and the PDF module turns the pages of a PDF into artwork, an artboard
   each. An Illustrator file is read from the PDF in it; one that holds none says so. What was read is a
   drawing without a file: Save asks for a name and never writes over the file it came from.
4. **A publication is no drawing.** A `.paged` file with facing pages, or with text that runs from one frame to
   another, is refused before anything opens, with the reason, and the open drawing stays. This application
   has no place where a person could see or change either.
5. **The artboard in view is at the foot of the window** when there are two or more, with the way to the one
   before and after, beside the zoom.

## Consequences

Illustrator files without a PDF, EPS and CDR are not opened. A drawing opened in the full editor is an
ordinary document, and its artboards are pages there.

## Evidence

`packages/draw-bundle/test/{drawing-kind.spec.ts,board-status.dom.test.tsx}`; in the browser
`apps/editor/apps/canvas/tests/journey/focused/solo-draw.journey.spec.ts`.
