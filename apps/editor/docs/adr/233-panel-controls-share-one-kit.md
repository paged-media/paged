# ADR 233 — Panel controls share one kit: named by their row, refusals in words

- **Status:** Accepted 2026-10-19. Amended 2026-12-17: a destructive action asks with a stable
  confirmation, not a timed second click (see ADR 1248). Amended 2026-12-18: the kit's
  interaction states (see the second amendment).
- **Scope:** `platform/shared/panel-kit` (`@paged-media/panel-kit`, internal, docs/adr/PM-0002),
  the shell's label rows (`catalog/leaves.tsx`, `catalog/property-field.tsx`,
  `components/cockpit/kit.tsx`), the input primitives of `packages/ui`, and every editor and
  module panel that shows a confirm, a disclosure, a toggle segment, a glyph button, a refusal
  or a themed colour. The record, with the numbers:
  [`docs/archive/migration/shared-foundations.md`](../../../../docs/archive/migration/shared-foundations.md) (C10).

## Context

The editor's panels and the built-in modules' panels each carried their own small controls:
two second-click confirms (draw's button, sheet's keyed hook), eleven hand-written `<details>`
disclosures and three self-drawn ones, two debouncers, a refusal line per module, and colours
spelled as `var(--token, fallback)` with up to seven different fallbacks for one token. Several
names had no token behind them at all, so their dark fallback rendered in both themes, and two
were the shadcn HSL channels, which are not colours: five dialogs drew no border.

The surface conformance programme (ADR 227) found the same root under eighteen panel findings:
controls with no accessible name because the row's label was a plain span (PN-5 to PN-16, one
per primitive), toggle segments and tabs with no state (PN-2, PN-162, PN-213), a delete button
named "✕" (PN-155), and refusals shown as wire JSON or a Rust variant name (PN-4, PN-262).

## Decision

1. **One kit.** The shared controls live in `@paged-media/panel-kit`: `ConfirmButton` and the
   keyed `useConfirm`, `Disclosure` (the native `<details>`) and `About`, `useDisclosure` for a
   header a panel draws itself, `createDebouncer` and `useDebouncedValue`, `StatusLine`,
   `Refusal` and `useActionFeedback`, `IconButton`, `Segment`, `Tab`, and the field naming
   below. It is unstyled where the editor styles with Tailwind and carries the look where the
   modules style inline. Built-ins and the editor import it; `platform/extensions` cannot
   (`bun lint`).
2. **A row's label names the controls of the row.** A row gives its label an id and wraps its
   controls in `LabelledBy`; a control without a name of its own takes `aria-labelledby` from
   the nearest one (`useFieldName`). A field with no visible label is named after its row's
   title (`NamedAs`, as a fallback that yields to an enclosing row); a cluster cell adds its
   sublabel. `NumberInput`, `KitSelect`, the shell's `Input`, the toggle pill and the kit's
   `FieldSelect` / `FieldInput` / `FieldTextarea` read it, so one row fixes every control in
   it and one control fixes every row it is used in.
3. **State is in the markup.** A toggle segment is a `Segment` (`aria-pressed` beside
   `data-active`), a tab is a `Tab` (`role="tab"`, `aria-selected`), and a glyph button is an
   `IconButton` named in words (the glyph is hidden from the name).
4. **A refusal is a sentence.** Whatever reaches a panel (a log line with the command id in
   front, an Error, an engine error or its JSON inside a write result, a variant name like
   `Mutation::PathfinderBoolean`, a result code) goes through `refusalText` before it is shown.
   The command logs keep their detail; only what a user reads is worded.
5. **One fallback per token: the light theme's value.** The kit's `color`, `status`, `font`,
   `space`, `radius` and `chrome` constants name theme tokens with the `:root` value of
   `theme.css` as the fallback; a shell test holds the two equal and fails when the kit names a
   token the theme lacks. The editor always defines the tokens; the fallback is what another
   host, or a test, sees.

## Consequences

- Every built-in panel passes the reach basics (`registry.dom.test.tsx`), and the reach table
  is empty: a new unnamed control fails its panel's ratchet test instead of joining a list.
- The 42 generated reach expected-failures went with the table; each panel's ratchet test
  asserts no problem at all, so the lane asserts more with fewer tests (1,094 → 1,052).
- Module session debounces (data's persist, sheet's persist and refresh, web's auto-render and
  in-frame edit, sheet's chain reflow) keep their own timers: they flush on save and dispose
  and take the host's timers, which a panel helper does not need to model.
- A visible change: the About notes of draw, image, sheet and web share one look, and the
  dialogs that named non-existent tokens follow the theme.

## Amendment 2026-11-13

[ADR 1216](1216-one-numeric-field.md) adds the kit's numeric member: one numeric field
(`packages/ui` `NumericField`, with `NumberInput`, `LengthInput`, `BoundsInput` and
`SmartDialMicro` as thin wrappers) reads every typed number through one parser, says why a value
is refused, reads "Mixed" for a mixed selection and makes a scrub one undo step. Plugins get it
as `host.widgets.NumericField`, which closes the panel audit's "shared primitives" item.

## Amendment 2026-12-17: a stable confirmation instead of a timed second click

Amended 2026-12-17 by the Direct Layout decisions, see [ADR 1248](1248-direct-layout-decisions.md)
(row ADR 233 §1) and the brief's study 11.34.

1. **The confirm step is a confirmation, not an armed button.** `ConfirmButton`'s first click no
   longer arms the button for four seconds (`CONFIRM_MS` and `ARMED_TITLE` are gone). It opens
   a confirmation beside the button (`ConfirmDialog`, `role="alertdialog"`): the question
   naming the target, what survives (`details`), Cancel and the destructive action. Focus
   starts on Cancel, the safe choice; Tab stays on the two; Escape or Cancel closes it and puts
   focus back on the button. It does not lapse. A second click on the button is no
   confirmation: only the confirmation's own button runs the action. The button carries
   `data-armed` and `aria-expanded` while it is open.
2. **It re-checks, and belongs to its target.** `recheck` is asked again when the action is
   confirmed (the same target, the same count); when it no longer holds the confirmation says
   why and nothing runs. `target` names what the action is about: when it changes the
   confirmation closes during that render and never runs against the new target.
3. **`useConfirm` keeps its keys.** `confirm(key, run, request?, from?)` opens `key`'s
   confirmation (asking again keeps it open), `dialogFor(key)` places it beside its button, and
   `useConfirm({ target })` closes it when the panel's target changes. Draw's Symbols and
   Graphic styles, data's record templates and sheet's Workbook and Datasets panels ask this
   way; the sheet's buttons keep their labels and say "Confirm delete" or "Confirm replace" on
   the confirmation's action.
4. **Tests.** `platform/shared/panel-kit/test/controls.dom.test.tsx` (`DL-11.34`: wait past
   four seconds, Escape, the show remains, a new selected show never inherits the pending
   confirmation; the re-check; one confirmation at a time), and the module panel tests that
   delete or replace.

## Amendment (2026-12-18): the kit's interaction states (Direct Layout §32)

Amended 2026-12-18 by the Direct Layout decisions, see [ADR 1248](1248-direct-layout-decisions.md):

1. **Destructive.** A confirmation's re-check may be asynchronous (its action is `aria-busy`
   while it runs). Layers' delete asks through the kit: the layer and its object count, Undo,
   Cancel first, identity and count read again before it runs; a count that cannot be read
   offers Retry and "Delete anyway".
2. **Temporarily disabled.** `IconButton` and `ConfirmButton` take `unavailable`: the button
   stays focusable, `aria-disabled`, described by the reason, and a press runs nothing.
3. **Collections.** `EmptyCollection` says what belongs in a list and offers one creation or
   import route (none for a browse-only role, which keeps browsing); `NoResults` keeps the
   query, names the filters and offers Clear filters, which returns the focus to the search;
   `offersSearch` keeps a search away until there are items. `LoadFailed` says that nothing in
   the document changed, and its Retry runs one read at a time. `useCollectionRead` numbers its
   reads, so an older answer that lands late is dropped, and keeps the last rows with their
   revision while a read runs.
4. **Selected.** A list of pickable rows (`ListRows`) is one tab stop, moved by the arrows,
   Home and End; the picked row is tinted and barred, the canvas selection's row is marked.
5. **Composition.** The collection filter, the panels' searches and a list rename leave Enter
   and Escape to an input method that is composing.
6. **Tests:** `platform/shared/panel-kit/test/states.dom.test.tsx`, and in the editor
   `apps/canvas/test/states/collection-states`, `collection-loading`, `action-destructive` and
   `action-temporarily-disabled` (`.dom.test.tsx`).
