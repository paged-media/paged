# ADR 574 — A template is a document, its pages are a result

- **Status:** Accepted, 2027-01-02.
- **Scope:** `packages/data-bundle/src/application/`, `activate.ts`, `session.ts` (`keepAsStep`), `persist.ts`. Builds on
  ADR [567](567-the-merge-is-the-engines.md) and [572](572-the-records-in-use-are-one-snapshot.md), and on the
  editor's ADR [1271](../../../../apps/editor/docs/adr/1271-an-application-that-begins-with-a-choice.md).

## Context

In a publication the records go into the document that is open: a merge adds pages to it, a refresh writes
over what was placed. That is right where the publication is the result. In an application for templates
it is wrong: the document is the template, it is used again with other data, and a merge that consumed it
or a refresh that filled it would destroy what the person came to keep.

## Decision

1. **The module's document kind is a template** (`media.paged.data.documentKind.template`): a few pages with
   `<<fields>>`, its queries and bindings, and the data that fills them. It is kept as a Paged project. An
   IDML document opens into it and is not written back.
2. **It begins with two choices in their order**: a template (two samples, a blank page, or a file), then the
   data. A template opened without data shows the second choice again.
3. **The pages are made in a copy of the template that is never shown** (`host.documents.withCopy`). Preview
   fills the copy with one record, Generate with all of them. The centre shows pictures of the copy's
   pages. The template has no undo step of it, no mark and no change.
4. **The pages leave as files of their own**: a Paged project, a PDF, or print. The project holds no records,
   no queries and no label of the module, so it can be handed on.
5. **Pages already made are kept until new ones are asked for.** After a change of the template or the data
   they are marked as the ones from before, and so they are when making new ones fails: that copy is thrown
   away, and the pages from before are not handed out for the new ones.
6. **New data is one step of the document** (`keepAsStep`), named for what was done, and one undo takes it
   back. It changes what the template is filled with and nothing on its pages. Data that could not be put
   into the document is not taken for saved: the save is refused and the next one tries again.
7. **Which column fills a field of another name is kept in the query** (`records.ts`):
   `SELECT *, "title" AS "name" FROM products`. The full editor and `paged data merge` read the same query, so
   they fill the same fields. Names that differ only in letter case, spaces or signs are matched without
   asking. A query somebody wrote is never rewritten.
8. **Text fields of one page are repeated, everything else is filled once.** The first page with fields is the
   one repeated, and the person is told when others have fields too. Bound tables, pictures and barcodes are
   placed in the copy with the data as it is. A template whose own fields (ADR
   [560](560-template-fields-are-binding-targets.md)) are bound makes a catalogue.
9. **In every other host the module is as before.** The kind does nothing there. Its five commands are
   registered and decline, as those of the other applications.

## Consequences

- The merge, the catalogue and the writers are the ones a publication uses. The application adds no way of
  its own to fill a template.
- How many records stand on a page, their spacing and whether empty lines close up are chosen for each
  session and not kept with the template.
- A merge keeps the looks inside a text of the template (engine ADR 1350, amendment of 2027-01-02). The samples
  still use one frame for each style, so that each part of a card can be moved on its own.
- Bindings to data from the network are fetched again for a copy only where the person has already allowed
  the origin.

## Evidence

- `packages/data-bundle/test/application.spec.ts`, and over the engines
  `test/headless/application{.headless.test,-commands.spec}.ts`.
- In the browser: `apps/editor/apps/canvas/tests/journey/focused/solo-data.journey.spec.ts`.
