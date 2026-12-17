# ADR 321 — The host lends its colour picker as a widget; it never writes the document

- **Status:** Accepted, 2026-10-04. Amended 2026-12-17: the same terms for a checkbox, a
  select and a slider, and the field states of the numeric field (below), see editor ADR 1248.
- **Scope:** `WidgetSurface.ColorPicker`, `ColorPickerProps`, the `<input type="color">`
  fallback in `packages/plugin-sdk/src/widgets-fallback.tsx`, the `widgets` option of
  `createBundleHost`, and the `widgets.colorPicker@1` flag.

## Context

Retouch and paint tools need a foreground colour. The host already has a colour mixer for
swatches and fills, but a plugin could not use it: `host.widgets` offered only a code
editor. The alternatives were for each plugin to ship its own picker, which gives the
product several pickers that behave differently, or to bind the plugin to the host's
Swatches and Color panels, where every pick would create or change a document swatch.

## Decision

- `WidgetSurface` gains `ColorPicker`, a component with `value` (`#rrggbb`), `onChange` for
  every change while the user drags, an optional `onCommit` for the settled value, and
  `disabled` / `ariaLabel`. It edits a value the bundle owns and holds no document state.
- The host injects its own mixer through `createBundleHost({ widgets })`. The option is now
  `Partial<WidgetSurface>` and is merged over the fallbacks member by member, so a host can
  inject one widget and keep the other's fallback.
- Without an injected picker the SDK renders a native `<input type="color">`: `onChange` on
  every pick, `onCommit` on blur. `widgets.colorPicker@1` is true only when the host
  injected one, and `widgets.codeEditor@1` likewise only when it injected a code editor.

## Consequences

- One picker across host and plugins, with no document side effects; a plugin that wants a
  swatch writes one through `document.mutate` as before.
- The fallback is plain but real, so a bundle written against the widget works headlessly
  and on an older host.
- `widgets.codeEditor@1` used to be true whenever any widget catalog was passed; it now
  means the code editor itself was passed.

## Amendment 2026-12-17: Checkbox, Select and Slider; the numeric field's states

Direct Layout's shared controls reach plugins on the same terms as the picker (editor ADR
1248; plugin-sdk and plugin-api 0.74.3-canary.156, API 0.2.600):

- `WidgetSurface` gains `Checkbox` (on, off or `"mixed"`, Mixed said in words, one press from
  Mixed sends `true`, "Show differences" over `differences`), `Select` (readable labels, the
  identifier in each option's details, "Mixed" shown but never offered, a value none of the
  options kept and shown until another is chosen) and `Slider` (a range paired with the one
  numeric field: one draft, a drag previewed under one coalesce key and committed once).
  Each edits a value the bundle owns and holds no document state.
- Each is always present: without an injected one the SDK renders the native control (a
  checkbox with the indeterminate mark, a select, a range that commits when let go), and
  `widgets.checkbox@1`, `widgets.select@1` and `widgets.slider@1` are true only when the host
  injected that member.
- `NumericFieldProps` gains `state` (`FieldValueState`: inherited, local, bound, unavailable,
  locked, mixed with a count) and `onReset`. The host says the state beside the value;
  `locked` and `unavailable` make the field read-only, in the fallback too. Both are
  optional, so a bundle that passes neither is unchanged.

## Related

- [ADR 305](305-doors-always-present.md) — always present, honest fallback, flag per backend.
- [ADR 313](313-no-react-at-load.md) — the fallback reaches React only at render time.
