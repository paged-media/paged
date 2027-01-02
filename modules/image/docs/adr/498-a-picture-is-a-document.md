# ADR 498 — A picture is a document

- **Status:** Accepted 2027-01-02. Builds on [ADR 460](460-document-is-not-the-store.md),
  [478](478-psd-write-depth.md) and [492](492-an-export-keeps-the-layers-and-the-samples.md), and on editor
  ADRs 1265 to 1268.
- **Scope:** `glue/src/{picture-kind,picture-tools,picture-app,page-follow,ppi-history,own-picture,own-status}.ts(x)`,
  `glue/src/{session,raster-context,file-output,new-image}.ts`.

## Context

The picture editor was the page editor with parts removed. New made a page and placed a picture on it at
80 % of its width. Its pixels were entered from the frame. Save wrote the page. A command could say "image
created" when its pixels were never opened.

## Decision

1. **The bundle offers a document kind** (`media.paged.image.documentKind.picture`). New asks for width,
   height, resolution and background. Open takes every format the module reads. Both open the file with the
   engine, which makes a page of the picture's size, and enter the pixels at once. One image pixel is one
   unit of that page, so 100 % means the same at 72 and at 300 ppi. There is no second loader and no second
   writer.
2. **Entering is part of opening.** `newDocument` and `open` reject when the file holds no picture, when the
   context is refused or when the pixels do not decode, with the reason.
3. **The document is saved as a Photoshop file or as a Paged project.** PNG, JPEG, TIFF, WebP and the other
   flat formats open, and are exports. A PSD is written with its layers. What such a file does not hold
   (layer comps, a pattern fill as a fill) is said before it is written. Where a layer cannot be written at
   all, the flat picture is offered instead, and the question says so. Above 30,000 pixels a side the file
   is a PSB.
4. **What is seen is what is saved.** Adjustments of the panel that are in no layer yet become an adjustment
   layer, an open text or transform is ended. The preview of a filter is a question only the person can
   answer: Save says to apply or cancel it first.
5. **The page follows the picture.** A crop, a turn, Image size and their undo change the picture's size, and
   the page and the frame after it (`page-follow.ts`).
6. **The resolution is the print size**, and here a step of the history, between the edits before and after
   it (`ppi-history.ts`). It changes no pixel and no position. On a page it is not a step, as before: there
   the frame decides the print size.
7. **A `.paged` file with more than one picture in it is refused before it is opened**, with the words that
   it is a publication and belongs in the full editor.
8. **Tools have the keys of picture editors** (V, M, L, W, C, B, E, …), and names without "(raster)". On a
   page those letters belong to the page's tools. The tools whose every result is a GPU kernel's say "Needs
   WebGPU" where there is none. The selections, Crop, Remove, Content-Aware Move, the paths, shapes and type
   have a path of their own and stay (`picture-tools.ts`).

Everything that differs is asked of `ownPicture(host)`, settled once when the bundle activates. In the full
editor nothing of it is on.

## Consequences

- A project of one page with one picture frame opens in both editors.
- Paper shows through a transparent picture as white, not as a checkerboard.
- After everything is undone the status stays "Unsaved changes": the engine counts edits, not states.

## Evidence

`glue/test/{picture-kind,picture-app}.spec.ts`, `glue/test/ppi-history.test.ts`; in the browser the editor's
`tests/journey/focused/solo-image{,-cpu}.journey.spec.ts`.
