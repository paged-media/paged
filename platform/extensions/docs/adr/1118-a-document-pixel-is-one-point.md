# ADR 1118 — A document pixel is one point

- **Status:** Accepted 2026-12-29.
- **Scope:** `plugin-sdk` (`parseLength`, the length rows of an object schema) and
  `platform/shared/helpers` (`parseLength`). Data expressions are not changed (data ADR 558).

## Context

`10px` had two meanings. The engine, scripts, `paged set` and the editor's number fields read it
as 10 pt, as InDesign does. The SDK's `parseLength` and the catalog's fields read it as a CSS
pixel, 7.5 pt. The same value typed in two panels gave two sizes.

## Decision

1. A length of the document reads `px` as one point, on every surface.
2. A CSS pixel (1/96 in) is for web content: `PT_PER_PX` and `PX_PER_PT` in the helpers, used by
   a web frame.
3. A data expression keeps 96 dpi for `px`: it reads the units of its sources.

## Consequences

- `10px` in a plug-in's length row or a catalog field is 10 pt; before, it was 7.5 pt.
