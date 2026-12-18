# ADR 417 — The web frame has a control bar: the draft's standing, Save, missing fonts and Back to frame

- **Status:** Accepted, 2026-12-18 (Direct Layout 09.69).
- **Scope:** `packages/web-bundle/src/bar/frame-bar.tsx` (the controls),
  `src/bar/frame-bar-model.ts` (what they show), `src/bar/save-requests.ts` (Save asked of the
  panel), `src/activate.ts` (the registration) and `src/panels/web-source-panel.tsx` (the editor
  takes a save request). On extensions ADR 348, amendment 2 (controls of the host's bar) and
  editor ADR 1254. No contract change; no engine change.

## Context

Inside a web frame's edit context the host's bar showed the generic context toolbar. Whether the
Web source panel held an unsaved draft, the save, a font the preview substitutes and the way back
were all in the panel. Direct Layout 09.69 puts them on the bar, with Back to frame keeping the
draft rather than saving or dropping it.

## Decision

1. **Three groups of the frame's context** (`webFrame`): Draft (Saved or Unsaved draft; Save to
   document; ↗ the Web source panel), Fonts (how many families the previewed source uses that the
   document has no font for, named in the warning's details; the panel's font lint, which says
   nothing without a font registry) and Frame (Back to frame).
2. **The standing is the panel's draft against the document.** The bar reads the draft store the
   panel keeps (`get`), and compares it with the source the document holds, so a draft equal to
   the saved source reads Saved. It follows the store through its `subscribe` where the store has
   one, else through its `track` calls.
3. **One save.** Save to document asks the source editor of that frame to run its own save (its
   refusal message, its Check offer) through a request channel keyed on the shared draft store; the
   bar opens the panel, and the request waits until an editor of the frame takes it. The bar never
   writes the source itself.
4. **Back to frame keeps the draft.** It leaves the context (`exitEditContext({ commit: true })`)
   without saving: the document and the canvas keep the saved source, the bar says "Draft kept"
   while there is one, and the panel starts from the draft when the frame is opened again.

## Consequences

- Evidence: `test/panels/frame-bar.dom.test.tsx` (DL-09.69), on the real engine and Blitz: a heading
  changed in the draft, Back to frame, no document change, the saved heading on the canvas, and the
  draft back in the panel and on the bar after reopening; the bar's Save as one write that the
  panel shows as saved; the missing-font warning.
