# ADR 1270 — An application of web documents

- **Status:** Accepted 2027-01-02. Extends [ADR 1265](1265-a-profile-names-an-application.md),
  [ADR 1267](1267-an-applications-document-in-the-engine.md) and
  [ADR 1268](1268-a-document-that-is-what-its-context-edits.md).
- **Scope:** `apps/canvas/src/solo/{web,features,profiles}.ts`, `apps/canvas/src/plugins/plugin-{native-document,open-documents}.ts`,
  `packages/shell/src/{profile,layout/direct}/`, `packages/ui/src/code/CodeEditor.tsx`,
  `platform/extensions/packages/{plugin-api,plugin-sdk}` (`host-native-document.ts`, `open-documents.ts`, `widgets.ts`).

## Context

The preset `solo:web` was the full editor with fewer entries: a start page with no source on it, a rail
of drawing tools, panels for frames, and commands to thread them. An HTML document has none of these. Its
source is typed, and its pages are worked out.

Two things the web module needed could not be asked of a host. It could open a document from bytes, but
not make one with the pages it knows the size of. And it could flatten only the document on screen.

## Decision

1. **The application is a source beside its pages.** The source panel stands to the left, 520 px wide, the
   pages in the middle. They can be moved and enlarged and nothing on them can be selected
   (`canvas.preview`). There is no tool rail and no control bar.
2. **A profile says how wide a dock opens** (`ApplicationSpec.docks.width`). What a person sized is theirs.
3. **A solo profile can take a region away and set its canvas** (`regions`, `canvas` of a `SoloProfile`),
   as any profile can.
4. **What an editor of one content switches off is one list** (`solo/features.ts`, `NO_PAGE_OBJECTS`), used by the
   picture editor and by this one.
5. **A module can make a new document** (`host.nativeDocument.create(pages, fill)`,
   `document.createNative@1`, behind `document.openNative`). `fill` puts the content on the pages before the
   document is shown; it opens unmodified, with nothing to undo. If `fill` fails, the open document stays.
6. **A module can work on a copy** (`host.documents.withCopy(work)`, `documents.copy@1`, behind
   `documents.export`). `work` gets a host whose document is a copy of the one on screen. The copy is shown
   nowhere and is gone when `work` ends. What the module made of it leaves as bytes.
7. **The code editor of the plugin widgets can fill its panel and show a hint** (`fill`, `placeholder`). Its
   line numbers now stay beside their lines when long lines wrap.

## Consequences

`solo:web` no longer offers the panels and the tools of a page. Who wants an HTML frame on a page of a
publication has it in the full editor, where nothing changes.

## Evidence

`platform/extensions/packages/plugin-sdk/test/{document-copy,native-document-create}.spec.ts`,
`packages/shell/test/direct-layout/layout-model.test.ts`, `packages/shell/test/profile/profile.test.ts`; in the browser
`apps/canvas/tests/journey/focused/solo-web.journey.spec.ts`.

## Related

- web [ADR 422](../../../../modules/web/docs/adr/422-a-web-document-is-its-source.md)
