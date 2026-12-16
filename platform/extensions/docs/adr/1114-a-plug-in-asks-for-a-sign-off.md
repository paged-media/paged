# ADR 1114 — A plug-in asks for a sign-off; a person gives it (`host.publication`)

- **Status:** Accepted 2026-12-16.
- **Scope:** `packages/plugin-api/src/publication.ts` (`PublicationSurface`, `SignOffRequest`,
  `SignOffResult`, `PublicationCapability`), the manifest, its schema and the CLI's validator
  (`capabilities.publication.signOff`); `packages/plugin-sdk/src/doors-publication.ts`
  (`createPublicationSurface`, `PublicationBackend`), and `doors-documents.ts`, the documents
  door moved out of `host-impl.ts` unchanged. plugin-sdk and plugin-api move to
  0.74.3-canary.154, `API_VERSION` to 0.2.598. Carries out decision 7 of
  [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md).

## Context

The data workspace prepares a publication and checks it, and had to send the person to another
panel to approve it. A plug-in cannot write the contract's label (it is not its own), and should
not: an approval is a person's.

## Decision

1. **The door asks.** `host.publication.signOff(request?)` has the host put the question to the
   person. A plug-in may suggest the release's name and a note, and say how many issues its data
   run found. It cannot give the name that signs: an unknown field does not pass.
2. **Declared and named.** It needs `capabilities.publication.signOff`; the host is told who asks
   from the manifest.
3. **The answer is whole.** Signed (`approved` or `awaitingSecond`, by whom, the release or null,
   what was not checked, which errors the contract does not ask about), or not signed: `declined`,
   `noContract`, `blocked` with the reasons.
4. **`supports("publication.signOff@1")`** says the host has someone to ask. Without one (the
   headless harness, the Node command line) the call rejects. There is no headless fallback: a
   script signs with `doc.signOff`, under the name its caller gives.
5. `host.model` offers no `signOff`: the engine refuses it in a run that acts for a plug-in
   (engine ADR 1388).
