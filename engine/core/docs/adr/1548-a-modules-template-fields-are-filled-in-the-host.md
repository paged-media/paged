# 1548: A module's template fields are filled in the host

- Status: Accepted 2026-12-31
- Applies: PM-0026 (one implementation per capability), ADR 1001 (template roles), ADR 1002 (tagged documents as
  templates), ADR 1539 (the modules' registry in the host), extensions ADR 335 (template field kinds)

## Context

A template's field is the engine's own (a text, an alternate, a picture) or a module's: a paragraph or merge field of
a placed Word document, a cell of a workbook, a slide's placeholder, an image layer, a data record. The modules' kinds
were read and written by their JavaScript only. `paged template` listed such a field with no value and refused to
fill it, scripts, MCP and `serve` the same, and `paged-node template` loaded eight bundles to do it.

## Decision

1. **A module offers its kinds in the host.** `Module::fields()` names each one's control, what it grants a filler, a
   reader and a writer (`paged-host/src/modules/<module>/fields.rs`); the ids and titles are the bundle's, from the
   register. All 23 kinds of the eight modules are there. `paged template kinds` and `paged.templateFieldKinds()` list
   them.
2. **`paged_host::template` fills both sorts.** One call takes values for the engine's fields and the modules'. It is one
   undo step, all of it or nothing, in the order of the template's fields. Every surface fills through it: `paged
   template`, `paged.fillTemplate`, `/run`, `paged session`, MCP, jobs.
3. **A value is written as a filler.** The writer uses the module's objects and commands, so the template's grants and
   the document's locks decide as they do for a person. What is refused says so in the editor's words.
4. **`paged template check` compares three things** with the template refilled: each page as it is drawn, the document
   as a whole, and the modules' objects. What only counts writes (`Module::counts()`: a revision, a content version)
   is left out, so a form that was filled three times is a submission like one filled once.
5. **A tagged document becomes a template natively**: `paged template ingest` and `paged.openAsTemplate()`.
6. **`paged-node template` needs its plug-ins only for a field kind of a plug-in that is not one of the modules.**

The fields of every kind are filled with the same values in the editor and in `paged`, and what they then say, the
problems and the saved documents are compared (`tests/headless/surface-fields.test.ts` of the editor).

## Consequences

- **One difference is meant.** A web value with which the content no longer fits its frame is refused natively and
  nothing is kept. The editor keeps it and says that the content no longer fits: a person sees the frame and can go
  on.
- The comparison found faults that both sides had, or one:
  - **A batch refused half way counted as written.** It took its first children back and left the document's step
    count raised, so a data write that then took "its" steps back undid the step made before it. The count goes back with
    the batch, and `CanvasModel::take_back_since` is the one way to take a failed write back; it leaves nothing to redo.
  - An empty value took a Word merge field out of the Word model, so it could never be filled again. The field stays.
  - A cell that held a number and was then emptied kept the number's alignment.
  - Data asked for while a document's own data was still being read back made the document's tables unknown until it was
    opened again. A data field's value and its pin are one undo step.
  - A record chosen in a data record's field was forgotten by the bindings of a property or a visibility, so what the
    document said about them named the first record again. It is noted before the write now, for every binding alike.
- In a script inside the editor a module's field still reads as null and is not filled: that script has the engine and
  no document host (ADR 1323).
