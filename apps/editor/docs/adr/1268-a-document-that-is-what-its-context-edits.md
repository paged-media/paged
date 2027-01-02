# ADR 1268 — A document that is what its context edits

- **Status:** Accepted 2027-01-02. Amends [ADR 1265](1265-a-profile-names-an-application.md),
  [ADR 1266](1266-a-document-kind-owns-the-files.md) and [ADR 1214](1214-one-way-out-of-a-context.md).
- **Scope:** `platform/extensions/packages/plugin-api` (`host-files.ts`, `context-exit.ts`,
  `binding-provider.ts`, `editor.ts`), `packages/shell/src/state/{edit-context-store,kind-save-questions}.ts`,
  `state/commands/application-files.ts`, `chrome/file-dialogs/KindNewQuestion.tsx`,
  `chrome/rail/`, `layout/direct/`, `apps/canvas/src/solo/image.ts`.

## Context

A picture's pixels are edited in a context of its frame: entered by a double-click, left by Escape, with
a question when its work is unfinished. In a picture editor there is nothing to leave it for. The page
and the frame are only where the engine keeps the picture. What an application of pictures lacked:

- New could not ask anything. Its size, its resolution and its background are what a picture is.
- Escape, Enter and a click outside left the pixels, or asked about them.
- The Layers panel had a current layer of its own, and the brush painted on the module's.
- Without a GPU the brushes stood in the rail, and did nothing.
- The panels lay where the publishing workspaces have them.

## Decision

1. **A kind says what New asks** (`DocumentKindContribution.newForm`): a title, number and choice fields,
   presets, and a `check` that says a note or a problem (lengths and their unit:
   [ADR 1269](1269-an-application-of-drawings.md)). The editor shows the form in its own dialog, before the question about unsaved work, and gives
   `newDocument` the answers. The launch, a host and a script that brings the answers are not asked. The
   last answers of the session come back in the form.
2. **An edit context can stay** (`enterEditContext(type, id, { stays: true })`). The document is what it
   edits, so only the document's own going ends it. Every other way out reads as kept. Escape and Enter go
   to the tool in hand. Its unfinished work is the document's unsaved work, and the document's question is
   the only one. The breadcrumb, the page's name, the object readout of the bar and the page's choices in
   the Layers panel are not shown.
3. **A provider can have a current row** (`provides.currentRows`, `chooseRow`, `bindings.currentRow@1`). The
   panel shows the row the provider marks as `current` and passes a choice on. This is no edit and no undo
   step.
4. **A tool can say why it does not run here** (`ToolContribution.unavailable`, extensions ADR 348,
   amendment 9). It stays in the rail, disabled, with the reason in its name and its tooltip. It has no
   command and no key, and a slot shows a member that runs.
5. **A kind learns that its document came back from a crash** (`adopted`), and does what it does with a file
   it opened. Where it cannot, the pages stay.
6. **An application says which panels its docks open with** (`ApplicationSpec.docks`: `"closed"`, or the
   groups of panel ids of each side). What a person moved afterwards is theirs, as in every workspace.
   Likewise `exports` are the rows of the header's Export button, and `actions` are buttons of their own
   before it, each a command under the name it has there: a presentation's *Present*.
   The editor's control bar stays, less what the application has no use for: a profile's features take a
   control off it by its id or its group's (`"control:paged.layout.leading": false`), and the strip of a
   tool's keys off the canvas (`"chrome:modifier-hints": false`).
7. **A document the engine took and the module cannot go on with is closed.** What is on screen is then
   neither the old document nor the new one. The editor says that none is open, and shows the
   application's start screen. An editor never reports such a file as open.

## Consequences

All members are optional. A profile without an application, and a host that keeps `.paged` files
(`files: "paged"`), have the contexts as before: there a picture stands on a page, and its pixels are
entered and left.

## Evidence

`packages/shell/test/state/edit-context-store.test.ts`, `test/chrome/kind-new-question.dom.test.tsx`,
`test/chrome/rail/`, `test/direct-layout/layout-model.test.ts`; `apps/canvas/test/unit/app/application-pages.test.ts`,
`test/panels/picture-layers.dom.test.tsx`; in the browser
`tests/journey/focused/solo-image{,-cpu}.journey.spec.ts`.

## Related

- image [ADR 498](../../../../modules/image/docs/adr/498-a-picture-is-a-document.md)
- [ADR 1267](1267-an-applications-document-in-the-engine.md)
