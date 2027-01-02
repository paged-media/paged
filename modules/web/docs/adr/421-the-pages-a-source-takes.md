# ADR 421 — The pages a source takes are worked out in one place

- **Status:** Accepted, 2027-01-02.
- **Scope:** `packages/web-render` (`sheet.rs`, `page_css.rs`, `bare_text.rs`, `flow.rs`),
  `packages/web-file` (`file.rs`, `draw.rs`). Extends ADR
  [419](419-html-files-open-and-place-everywhere.md).

## Context

An HTML file that opens as a document of its own has pages: their size, the margin around the frame on
each, and how many there are. All of it was decided in `web-file`, which the editor does not have.
The number was found by laying the file out on one page, two, four and so on, in a whole document
each time. An editor in which a person types has to ask again after every change.

## Decision

1. **The page of a source is `sheet::Sheet::of(css)`**: the size of its `@page` rule, else A4; a
   margin of 36 pt around the frame, or none where the source declares one, since the layout engine
   keeps a declared margin inside the frame (ADR [412](412-a-frame-is-a-page-box.md)). A size no page
   has is brought within 18 pt and 15,552 pt.
2. **The number of pages is `flow::pages_needed(html, size, root)`**: one pass through the same flow that
   draws the frames, with as many of them as the content takes, at most 1000. Frames at the end that
   show nothing but the background are not counted. Something that fits no page and cannot be cut ends
   the count on the page it stands on.
3. **The browser asks the same code**: `sheet` is a call of the small wasm, `web_flow_pages` an
   export of the layout engine's. `web-file` calls the crate.
4. **A source that shows the number of its pages** (`{{doc.pages}}`) is counted again with the number
   it got, three times at most.
5. **Text beside a block gets an element around it** before a flow is cut. CSS gives it an anonymous
   block, which the cut did not see.
6. **A source that is in a document already keeps its layout until it is written again.** Every envelope
   now says which rules its source is laid out by (`data.layout: 2`). One without the number was written
   before rule 5 and is laid out without it: in the editor, by the command line and in an export. Opening
   a document changes no page and leaves it unmodified. Any write of the source (an edit, an option, a
   frame threaded or unthreaded) writes the number, and its undo brings the former layout back.
7. **A source is written as a file by `import_html::html_file`**, which its reader reads back as the same
   source.

## Consequences

- Text that stands directly in the body, or beside a block inside another, now continues in the next
  frame of any threaded web frame, in the full editor too. Before, it stood whole in one frame, where
  it was cut off, and the others showed nothing of it.
- In publications that exist, this concerns only a source threaded through several frames that holds
  such text. Its pages stay as they are until the source is written again, and then show the text that
  was missing. A source in one frame, and one whose text stands in elements, is laid out as before.
- `page_css.rs` needs no layout engine, so the small wasm has it.

## Evidence

- `web-render/tests/pages_needed.rs`, `sheet.rs`, `source.rs`, `web-file/src/file.rs`.
- Without an editor, and for a document written before: `paged-host/tests/it/web_frames.rs`.
