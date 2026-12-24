# ADR 1257 — An unsupported browser is told so

**Status:** accepted (2026-12-24). **Scope:** `apps/canvas/src/boot/unsupported-page.ts`,
`apps/canvas/src/entry.tsx`, `apps/canvas/index.html`.

## Context

The engine shares memory with its worker and draws from there. A page that is not cross-origin
isolated has no `SharedArrayBuffer`: the worker stops as it starts, and no document opens. The
page logged a banner to the console and mounted the editor anyway, so its menus, panels and New
document looked ready and did nothing. Safari is always in that state: WebKit does not implement
`Cross-Origin-Embedder-Policy: credentialless`, which the editor is served with so that other
sites can embed it.

## Decision

1. **The page asks before it mounts.** `unsupportedReason()` reads isolation and
   `OffscreenCanvas`. With a reason, the page shows it in the reader's language and mounts no
   editor.
2. **Two reasons.** The browser cannot run Paged: the page names Chrome, Edge and Firefox on a
   computer. Or the browser could, and the server does not send the headers: the page lists them
   for whoever runs the server. WebKit without isolation counts as the first.
3. **The page's entry only.** An embedded editor refuses through `assertEmbeddable`, whose error
   goes to the host. `mountEditor` keeps the console banner.
4. **Something shows from the first byte.** `index.html` carries the product's name until the
   editor mounts and a line for a browser without JavaScript, and the empty canvas says the
   engine is starting until it answers.

## Consequences

Safari support needs another header (`require-corp`) on the editor's own page and a proof that
embedding still works; then its reason goes away by itself, since only what is missing counts.

## Tests

`test/unit/unsupported-page.dom.test.ts`, `tests/worker-boot.spec.ts` (the header taken away).
