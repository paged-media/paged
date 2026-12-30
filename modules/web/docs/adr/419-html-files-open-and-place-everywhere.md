# ADR 419 — An HTML file opens and is placed on every surface

- **Status:** Accepted, 2026-12-30.
- **Scope:** `packages/web-file/src/file.rs`; `paged_sniff::office` (the file's kind),
  `paged_host_api::formats` (its row) and `paged-host` (`open`, `place`). Extends engine ADR 1535.

## Context

Only the editor's importer took an HTML file. It inserts it into the open document as one web frame.
A command that turns a file into a PDF has no open document, and an HTML file has no page size.

## Decision

1. **The kind is read from the content**, never from the name: a file that starts as an HTML document
   does, whatever it is called.
2. **Opened, the file is a document of its own.** Its pages have the size of the source's `@page`
   rule, else A4, with a margin of 36 pt where the source declares none; a declared margin is the
   layout engine's, which keeps it inside each frame (ADR [412](412-a-frame-is-a-page-box.md)). One
   web frame is threaded through as many pages as the content takes, at most 1000.
3. **Placed in a frame, it makes that frame a web frame**, in one undo step, replacing a source the
   frame held.
4. **The source is the one the editor's importer makes**: `<style>` becomes the CSS, the body the
   HTML, and what would run is taken out and said. The label and the part of a large source are the
   same too, so the editor edits such a frame as its own.
5. **Files the HTML names are taken from beside it** (pictures, stylesheets, fonts, and what a
   stylesheet names), not from above its folder and never from a network, and are stored in the
   document at `resources/<path>`. One that is missing is said.

## Consequences

- In the editor, File ▸ Open of an HTML file still inserts it into the open document; the native
  `open` makes a document. A surface with a document open gets the editor's result with `place`.
- Two files of the same name with other content cannot both be shown in one document, since a source
  names its files by path. The second one is shown in both frames, and that is said.
