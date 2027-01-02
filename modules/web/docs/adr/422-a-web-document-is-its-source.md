# ADR 422 — A web document is its source

- **Status:** Accepted, 2027-01-02.
- **Scope:** `packages/web-bundle/src/document/`, `activate.ts`, `auto-render.ts` (`redraw`). Builds on ADR
  [419](419-html-files-open-and-place-everywhere.md) and [421](421-the-pages-a-source-takes.md), and on
  the editor's ADR [1270](../../../../apps/editor/docs/adr/1270-an-application-of-web-documents.md).

## Context

In a publication an HTML source belongs to a frame a person drew. Its size, its thread and the page under
it are theirs to arrange. In an application for HTML there is nothing to arrange: the source is the
document, and the pages are what it comes to.

## Decision

1. **The module's document kind is one source on pages of its own**
   (`media.paged.web.documentKind.page`). Each page holds one frame inside its margin, the frames are one
   thread, and nothing else is on a page. It is kept as a Paged project. An `.html` file opens into it
   and is not written back.
2. **A project is checked before it is opened** (`isWebProject`): as many frames as pages, nothing else
   drawn, one source. Any other is refused, and the open document stays.
3. **The paper is the source's `@page` rule**, and nothing else says it. New asks for a size and a margin
   and writes them into the CSS it starts with.
4. **The pages follow the source in the step of its edit** (`web-document.ts`, `page-fit.ts`). After what
   was typed is in the document, the module asks how many pages it takes and adds, removes and resizes
   them with `{ amend: appliedSeq }`. One undo takes both back. After an undo or a redo nothing is added:
   the step has its pages.
5. **What is typed waits for a pause** (or for Save, an export, undo and Close, through `finishEdit`) and
   counts as unsaved work from the first key. What is typed without a pause is one undo step, and the
   HTML and the CSS never share one. A write that fails, whether refused or broken off, leaves the text
   typed and unsaved: the save is refused, the panel says why, and the next save tries again.
6. **Four actions, four names.** The pages are drawn as the source changes. "Draw the pages again" is for
   what changed outside it. "Show the browser preview" shows the page as a browser does, without pages,
   in the sandbox of ADR [408](408-no-page-javascript.md). "Export the HTML page" and the host's PDF
   export give files.
7. **Flattening never touches the source.** "Save a flattened copy" bakes every page in a copy of the
   document that is never shown (`host.documents.withCopy`), takes the web frames and their source out of
   it, and hands the copy over as a Paged project of page objects. The open document has no undo step of
   it, no mark and no change.
8. **The module's other contributions are not made there**: no insert, thread, bake or frame command, no
   control bar, no editing of text on the page. In every other host they are as before, and the kind
   does nothing there; its four commands are registered and decline, as those of the other applications.

## Consequences

- "Bake web frame to document" in a publication is unchanged: it adds native items beside the web frame
  in one undoable step, and the source stays.
- Text is edited in the source only. Typing on the page, as the full editor offers in a web frame, is left
  out: it would be a second caret in the same text.
- Scripts, event handlers and frames of an opened file are taken out as at every import, and the person is
  told.
- The pictures and the stylesheets a page names by a path are not read by Open. Import in a publication
  has no more.

## Evidence

- `packages/web-bundle/test/conformance/web-document.spec.ts`, over the document engine and the layout
  engine.
- In the browser: `apps/editor/apps/canvas/tests/journey/focused/solo-web.journey.spec.ts`.
