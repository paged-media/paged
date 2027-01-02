# ADR 1271 — An application that begins with a choice

- **Status:** Accepted 2027-01-02. Extends [ADR 1266](1266-a-document-kind-owns-the-files.md) and
  [ADR 1270](1270-an-application-of-web-documents.md).
- **Scope:** `apps/canvas/src/solo/{data,profiles}.ts`, `packages/shell/src/cockpit/ApplicationStart.tsx`,
  `packages/shell/src/state/documents/document-kind.ts`, `platform/extensions/packages/plugin-api/src/host-files.ts`.

## Context

The preset `solo:data` opened on an empty Letter page beside a panel of sources, queries and bindings. A
person who wants pages from a list has neither a template nor data on that screen, and is not told that
both are needed, or in which order.

Every other application starts with a new document (ADR 1266). Here a blank page is the one document
nobody asked for: what is made depends on the template, and the template is a choice.

## Decision

1. **A document kind can bring its own start** (`DocumentKindContribution.start`). It stands in the centre
   while no document is open, in the place of the host's start screen. The host hands it two actions: New
   with the answers given there, so New does not ask again, and Open.
2. **An editor whose kind has a start makes no document when it boots.** Close leads back to it, as it
   leads to the host's start screen elsewhere.
3. **The application is a panel of steps beside the centre.** The panel stands to the left, 420 px wide:
   Data, Bindings, Preview, Generate. The centre shows the template, or the pages made of it. What the
   steps do is the data module's (data ADR [574](../../../../modules/data/docs/adr/574-a-template-is-a-document-its-pages-are-a-result.md)).
4. **It keeps what a template is made with, and little else.** Select, text, a box, the hand and the zoom
   in the rail; Insert and Arrange in the menus; the panels that style text and objects, closed until they
   are asked for. No page tools, no threading, no publication setup.
5. **Nothing that writes records into the template is offered** (`DATA_FEATURES`): merging, repeating,
   placing bindings and applying a data set belong to a publication. Export and Print act on the pages made.

## Consequences

- `solo:data` has no document and no page until a template is chosen. An embedding that hands it a file
  opens that file.
- The commands switched off stay in the full editor, where nothing changes.

## Evidence

`apps/canvas/test/shell/application-shell.dom.test.tsx`, `apps/canvas/test/unit/app/application-files.test.ts`; in the browser
`apps/canvas/tests/journey/focused/solo-data.journey.spec.ts`.
