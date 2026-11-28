# ADR 726 — A duplicated slide owns its parts

- **Status:** Accepted 2026-11-29.
- **Scope:** `pptx-export` (`src/owned.rs`, `src/lib.rs`), `pptx-export/tests/support/package_check.rs`,
  the open-check lane (`pptx-export/tests/ppt_opencheck.rs`, `scripts/ppt-opencheck.sh`)

## Context

A slide the document holds twice is written as a second slide part (ADR 704, ADR 711). The second
part was written with its source's relationships: the copy of a slide with a chart named the
source's chart part, the copy of a slide with a SmartArt diagram named the source's five diagram
parts. PowerPoint 16.115 loads such a deck once and then refuses every later open (error -9074);
the open-check lane recorded both cases as refused.

What PowerPoint itself does was observed by having PowerPoint 16.115 paste a copy of the first
slide into five fixture decks (`charts`, `smartart`, `text`, `media`, `comments`) and into one
probe deck (the `tables` fixture with a tags part and an embedded workbook object added to its
first slide), and reading the packages it saved. The copy was made with the scripting
dictionary's `copy object` and `paste object`; the Duplicate Slide menu command could not be
driven on the recording machine.

| Part of the source slide | In PowerPoint's copy |
|---|---|
| chart (`/chart`) | its own part, the next free `chartN.xml`, the same bytes |
| the chart's embedded workbook (the chart's `/package`) | its own part, the next free number on the source's file name, the same bytes |
| diagram data, layout, quick style, colours, drawing | five parts of its own, the next free number each, the same bytes |
| notes slide | its own part, naming the copy as its slide; the notes master is shared |
| comments (modern) | its own part |
| tags (`/tags`) | its own part, the next free `tagN.xml` |
| slide layout | shared |
| pictures, video, audio (`/image`, `/media`, `/video`, `/audio`) | shared |
| an embedded object's file (the slide's `/package`) | shared |

## Decision

1. **A duplicate gets its own copy of every part PowerPoint holds to one slide.** After the slides
   and the edited charts are written, `owned::give_duplicates_their_own` walks the written slides.
   A duplicate that names a chart (`/chart`, `/chartEx`), a diagram part or a tags part another
   written slide also names is given a copy under the next free name beside the source, and its
   relationship is pointed at the copy. The notes slide and the comments part were already written
   per slide and stay where they are (`lib.rs`).
2. **A copied part takes what it depends on.** Every part a copied part names is copied with it
   and the copy's relationships point at the copies: a chart's embedded workbook, and its style,
   colours, user shapes and theme override when it has them. Pictures, media, fonts, links and the
   deck's layouts, masters and themes are not copied.
3. **A copy has its source's content type.** A source with an `Override` gets one for the copy; a
   source typed by its extension's `Default` needs none.
4. **What PowerPoint shares stays shared:** layouts, masters, themes, pictures, media and the file
   of an embedded object.
5. **A shared owned part is a fault of a written deck.** The package check reports a chart, a
   diagram part, a notes slide or a comments part under two slides, and an embedded workbook under
   two charts (`… shared by … and …`); every deck the tests write goes through it.

## Consequences

- The open-check lane's `duplicate-chart-slide` and `duplicate-diagram-slide` open in PowerPoint
  16.115 twice in a row with no prompt; the lane has no refused case left, and all eight written
  decks gate.
- A chart whose data the document edited is copied as it is written, so the duplicate's chart
  carries the edit. In the editor the two slides still show one chart (status, Live charts).
- Not observed, and decided by likeness: `/chartEx` is treated as `/chart`. Not observed and left
  as they were (shared): an OLE object stored as `/oleObject`, an ActiveX control, a legacy VML
  drawing.
- Tests: `pptx-export/tests/ppt_opencheck.rs` (the copies and their content types; tags copied
  and an embedded file shared; the package check's self-test on a shared chart, diagram, notes
  slide and workbook).
