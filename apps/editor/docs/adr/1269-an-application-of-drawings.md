# ADR 1269 — An application of drawings

- **Status:** Accepted 2027-01-02. Amends [ADR 1265](1265-a-profile-names-an-application.md),
  [ADR 1266](1266-a-document-kind-owns-the-files.md) and
  [ADR 1268](1268-a-document-that-is-what-its-context-edits.md).
- **Scope:** `platform/extensions/packages/plugin-api` (`host-files.ts`, `editor.ts`),
  `packages/shell/src/state/{tool-work,page-words,replace-guard}.ts`, `chrome/control-bar/`,
  `chrome/file-dialogs/KindNewQuestion.tsx`, `apps/canvas/src/solo/draw.ts`,
  `apps/canvas/src/commands/artboards.ts`, `apps/canvas/src/asset-export/boards*.ts*`.

## Context

A drawing is pages in the editor's engine, and nobody who draws calls them pages. The Artboard tool and the
Artboards panel made, moved and sized artboards by mutations of their own, and the order could only be
changed by moving pages, which also moved the artboards on the canvas. No command exported some of them.

With nothing selected the control bar was about the page. The first thing a person wants to know in a
drawing is what the next shape will look like.

The points of a path between two clicks were on the screen only. Cmd+S wrote the file without them and said
"Saved".

## Decision

1. **What is done to an artboard is a command of every editor**: `paged.artboard.add`, `duplicate`, `delete`,
   `moveEarlier`, `moveLater` and `export`. The panel, the menus and a script run the same ones. They send
   the engine's operations `addArtboard`, `nameArtboard` and `orderArtboard`, beside `arrangeArtboards` and
   `resizeArtboard`, which scripts and `paged` have too. Each is one undo step.
2. **The place on the canvas and the place in the order are two things.** Moving an artboard keeps its turn.
   `orderArtboard` changes the turn and moves no artboard. Before the order changes, an artboard that has no
   place of its own gets the one it is shown at.
3. **Export of artboards** takes the ones chosen, in their order, each at its own size and cut at its edge: SVG
   and PNG a file each, PDF one file with a page each. What an SVG cannot hold as it is drawn is said in the
   dialog before the file is written.
4. **A document's pages go by their names.** Where its context has a noun for a page (ADR 1267), the row above
   the canvas, the line under each page, the foot of the window, Layers and the object tree say the
   artboard's name, or the noun and the number.
5. **An application says that the bar is about the next object** (`ApplicationSpec.newObjects`). With nothing
   selected the bar then shows its fill, stroke and weight. In an application an object's own value is not
   marked as deviating from a style.
6. **New can ask for lengths** (a field of the kind `length`) and for the unit they are shown in (`unit`). The
   answers are in points. The unit chosen becomes the editor's when the document is made. They take the place
   of `changed`, which no module used.
7. **What a tool holds between two clicks goes into the document first.** A tool says that it holds something
   (`GestureHandler.busy`) and puts it in (`finish`). Save, Save as, Export as PDF, Close, a switch to another
   document, New and Open ask for it before anything else. When the write does not happen, the save is
   refused, the person is told why, the path stays to be drawn on, and the next save tries again. A save
   also takes in what is typed in a field and not entered, and the person types on. While a path
   is being drawn the browser asks before the window closes. This holds in every editor. One point alone is
   no path and stays on the screen.

## Alternatives considered

Artboards as a model of the Draw module: rejected, because publications have them too, and a file would then
mean something else in each. Saving without the open path and keeping the document unsaved: rejected, because
the file would lack what the person sees.

## Consequences

A save ends the Pen's path, as Enter does. A click on its last point goes on with it. The Curvature tool keeps
its path when another tool is picked, as the Pen does; before, the points were lost.

## Evidence

`packages/shell/test/{chrome/kind-new-question.dom,state/page-selection}.test.ts*`, `packages/tools/test/pen-pencil-type-tools.test.ts`,
`apps/canvas/test/unit/app/application-pages.test.ts`, `test/shell/unsaved-changes-guard.dom.test.tsx`,
`test/panels/{artboards-panel,export-artboards}.dom.test.tsx`; in the browser
`tests/journey/focused/solo-draw.journey.spec.ts`.

## Related

- draw [ADR 385](../../../../modules/draw/docs/adr/385-a-drawing-is-a-document.md)
