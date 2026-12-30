# ADR 729 — A deck is edited without an editor

- **Status:** Accepted 2026-12-30.
- **Scope:** `slide-model` (new), `slide-js`, `packages/slide-bundle` (`src/model.ts` and what calls
  it), `paged-host` (`src/modules/slide.rs`). On PM-0026, engine ADR 1580 (a deck's operations) and
  1582 (the protocol), and ADR 728 (the file). Amends ADR 703, 712, 717, 718 and 720: where their rules are kept.

## Context

The deck, slide, layout and placeholder objects and their commands were TypeScript in the bundle.
They read the labels, worked out what to write and sent it, and a panel often did the same once more
on its own path. `paged`, scripts, the MCP server, jobs and the server had the objects' names and no
handlers.

## Decision

1. **`slide-model` is the one reading of a deck and the one planner.** It takes what is asked (get,
   list, write objects, or run a command) and answers one of four things: what it needs to read of the
   document, the operations to send with what to answer after them, a value, or a refusal with its
   code. It holds no document and sends nothing, so it does not know who runs it.
2. **Two hosts drive it.** The bundle through `slide-js` (`src/model.ts`, `DeckModel`), and
   `paged-host`'s module registry directly. Both read through the engine's public reads and send its
   operations. What a command changes is one engine operation wherever there is one.
3. **Panels ask the same model** that the commands ask. There is no second path from a panel to the
   document: the Slides, Notes, Themes, Animations, SmartArt, Shapes, Icons and Custom Shows panels,
   the sorter and the Slide Master view call commands, or read what a command answers.
4. **What stays in TypeScript** is what a person sees or holds: panels, handles, pickers, the show and
   its presenter view, the video recorder, the chart grid, the format painter's clipboard, and the
   pages a PDF is drawn from. The commands that open one of these say so natively, with the reason
   (`engine/core/docs/reference/module-commands.json`).
5. **`renameCustomShow`** is a command. Renaming a show was only in its panel. It refuses a name
   another show has.

## Consequences

What a user can notice:

- A layout change, a reset or a theme that changes nothing leaves no undo step, and so does moving a
  slide to where it is.
- A refusal says the engine's or the model's reason instead of "could not be inserted".
- The Slides panel's Duplicate puts the copy after its source, as the command did.
- A comment, a reply, a section and an author get an id in PowerPoint's form that is made from their
  content, so the same edit of the same deck gives the same file.
- An empty comment is refused, and so is a PDF resolution outside 1 to 1200 dpi.
- A slide asked for just before another document is shown is made in the deck it was asked for.

A picture PowerPoint cannot hold as it is goes with a rendering of exactly its frame, on every surface: the frame
may hang over the slide's edge or show an empty margin, and PowerPoint stretches the rendering over the frame. The
editor cut it to what was drawn, the command line to the slide.

On a native surface a movie without a player gets the engine's default size and a grey poster. The paper
of a PDF with several slides a page is Letter unless the caller names one, in the editor's scripts too;
only the export dialog starts with the paper of the person's region.

Moving an older deck's comments out of the module's part and its presets out of their labels is still
the editor's, on open.
