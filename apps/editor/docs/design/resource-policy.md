# The resource policy — enforced or report-only

November 2026. Status: **report-only**. This note records how the switch works and what stands
between the policy and enforcement.

## One source

The editor sends three content security policies. Two are enforced: the network wall
(`connect-src`, ADR 218) and Trusted Types (ADR 273). The third, the resource policy, bounds what
elements load (scripts, workers, styles, pictures, fonts, media, frames). Its value and its mode
live in one module, `apps/canvas/src/boot/network-policy.ts`:

- `RESOURCE_POLICY_ENFORCED` — the switch. `false` sends the policy as
  `Content-Security-Policy-Report-Only`; `true` as `Content-Security-Policy`.
- `RESOURCE_POLICY_HEADER` — the header name the switch gives.
- `resourcePolicy({ connect, dev })` — the value, for a build's `connect-src`.
- `rewriteHeaders(headers, connect)` — the build's rewrite of `_headers`.

Everything that sends the policy reads these:

| Where                                             | How it follows                                                                                                                                                                                            |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/canvas/public/_headers` (committed)         | `scripts/trusted-types.test.mjs` fails unless the file carries `resourcePolicy()` once, under `RESOURCE_POLICY_HEADER`, and under no other header                                                         |
| the build's output `_headers`                     | `vite.config.ts` `writeBundle` writes the wall's line and the resource policy's line (header name and value) from the module, with the build's `connect-src`                                              |
| the dev and preview servers                       | `vite.config.ts` sends `resourcePolicy()` under `RESOURCE_POLICY_HEADER`: always when enforced; while report-only, only when `PAGED_CSP_REPORT_LOG` is set (a report-only violation logs a console error) |
| `scripts/trusted-types.test.mjs` (the line count) | two enforced lines while report-only, three when enforced, computed from the switch                                                                                                                       |

Switching is one decision, `RESOURCE_POLICY_ENFORCED`. The committed `_headers` line changes its
header name in the same commit (the file stays readable and reviewable as shipped; the test fails
until it matches), and a build's output follows the module either way.

A build that admits data origins (`PAGED_DATA_ORIGINS`, `PAGED_SERVER_URL`) now writes them into
the resource policy's `connect-src` too. Enforced policies intersect, so a resource policy that
kept the floor would block the origins the wall admits.

## What was checked, and what is open

Checked against the sources (no browser run). "Built page" is the entry page as a production build
writes it: the source `index.html` plus one `<meta>` (the wall), module script and `modulepreload`
links and one stylesheet link, all same-origin, and no inline script.

| Directive                | Finding                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `script-src`             | Entry scripts are same-origin modules (`apps/canvas/index.html:35`, `embed.html:30`). Wasm is compiled by the glue (`'wasm-unsafe-eval'`). `new Function` is the demo runner's (`packages/shell/src/demo/runner.ts:60`, `session.ts:270`; `'unsafe-eval'`). `oauth-callback.html` now loads `oauth-callback.js`. No finding against the directive.                                        |
| `worker-src`             | Workers are constructed from the editor's own URLs (`packages/client/src/client.ts:679`, `apps/canvas/src/plugin-worker.ts:96`, `packages/shell/src/bundles/loader.ts:49`); the Trusted Types default policy admits own-origin, own blob and module-host URLs only. No finding.                                                                                                           |
| `style-src`              | The entry page's `<style>` (`index.html:8`), a created `<style>` (`packages/ui/src/code/CodeEditor.tsx:99`) and style attributes need `'unsafe-inline'`, which is there. No stylesheet from another origin was found.                                                                                                                                                                     |
| `img-src`                | **Open.** `measureImageRatio` loads a bound picture's `http(s)` URL through an `Image` (`modules/data/packages/data-bundle/src/panels/data-workflow.tsx:391`): any origin a data value names. A sample's cover is an `<img>` from the catalog's host (`apps/canvas/src/panels/empty-canvas.tsx:253`): the module host is now listed; a build's `VITE_SAMPLES_URL` on another host is not. |
| `media-src`              | **Open.** The slide show plays a linked medium from its URL (`modules/slide/packages/slide-bundle/src/show/media-player.ts:231`, `MediaRead.url`): any origin the document names.                                                                                                                                                                                                         |
| `font-src`               | Faces are registered from bytes (`modules/sheet/packages/sheet-bundle/src/surface/sheet-frame-surface.tsx:790`) or served from the editor's origin. No finding. Not confirmed in a browser.                                                                                                                                                                                               |
| `frame-src`              | Two frames: `embed.html` (`apps/canvas/src/demos/iframe.ts:38`) and the web preview's `srcdoc` (`modules/web/packages/web-bundle/src/panels/web-source-panel.tsx:1833`). **Open:** that a browser admits a `srcdoc` frame under `frame-src 'self'` and what the inherited policy does to the preview is browser behaviour, not readable from the sources.                                 |
| `connect-src`            | The wall, already enforced; the build writes the same list into both lines.                                                                                                                                                                                                                                                                                                               |
| `object-src`, `base-uri` | No `<object>`, `<embed>` or `<base>` in the sources.                                                                                                                                                                                                                                                                                                                                      |
| `form-action`            | The editor's forms carry no `action`; a submission that is not prevented goes to the page itself.                                                                                                                                                                                                                                                                                         |
| `default-src` (the rest) | **Open.** The presentation window is an `about:blank` popup (`packages/shell/src/registries/presentation.ts:238`) that inherits the policy; what a module draws into it was not traced. The Vite dev page under an enforced policy (`dev: true` adds `'unsafe-inline'` for the React refresh preamble) was not run.                                                                       |

## Before the switch

1. Decide what a bound picture and a linked medium on another origin should do: list origins at
   build time (as `PAGED_DATA_ORIGINS` does for requests), read them through the wall instead of
   an element, or accept that they do not load.
2. Collect reports the way ADR 273 did for Trusted Types: run the Playwright projects against the
   preview server with `PAGED_CSP_REPORT_LOG` set (the servers then send the report-only policy)
   and read the log; read the deployed site's `/api/csp-report` lines.
3. With no reports left, set `RESOURCE_POLICY_ENFORCED` to `true` and change the header name of
   the committed `_headers` line.
