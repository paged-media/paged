# ADR 1216 — One numeric field

- **Status:** Accepted 2026-11-13. Amended 2026-12-17: no thousands grouping, and arrow steps start
  from the stored value (see ADR 1248). Amended 2026-12-17 again: full precision until display,
  the spinbutton, the Unicode minus, an input method's Enter, one undo step per burst of steps, a
  previewed relative entry, divide by zero with Restore, and the field's states (see ADR 1248).
  Amended 2026-12-18: a select over targets that differ says "Mixed", an option says what it does,
  and an imported value no option names is kept as itself (see the amendment).
  Amended 2026-12-18 again: the interaction states of the brief's chapter 32 (see the third
  amendment).
- **Scope:** `packages/ui/src/inputs/expression.ts` (new: the one parser),
  `inputs/NumericField.tsx` (new: the one field), `NumberInput`, `LengthInput`, `BoundsInput`
  and `SmartDialMicro` (thin wrappers over it), `inputs/document-unit.ts` (`parseLengthText`
  reads through the parser), `packages/shell/src/gestures/use-scrub-gesture.ts` (`onEnd`, the
  `revert` phase), `catalog/scrub-preview.ts` (new: a scrub as one undo step), `catalog/leaves.tsx`
  (`LengthLeaf`, `NumericScrubLeaf`), `catalog/render.tsx` and `catalog/binding-hook.ts`
  (`mixed`, `previewable`, `commitEach`, the coalesce key), `catalog/property-field.tsx` and
  `catalog/object-model.tsx`, the catalogue's `LeafProps.onCommit` options, the control bar's
  `NumField` (`apps/canvas/src/cockpit/control-bar.tsx`), the host panels that typed numbers
  into a raw `<input type="number">`, the contract's `host.widgets.NumericField`
  (`plugin-api` `widgets.ts`, `plugin-sdk` `widgets-fallback.tsx`, `widgets.numericField@1`) and
  its object writes' `coalesce` option (`ObjectWriteOptions`, `PagedClient.mutate`),
  and the single-owner rule `raw-number-input` (`tooling/single-owner.json`). `UXI-PNL-002`,
  `UXI-PNL-005`, `UXI-PNL-008` to `UXI-PNL-011` and `UXI-SEL-016` of the interaction
  specification ([ADR 1200](1200-the-interaction-contract-is-adopted.md)); the UX strategy's §5.2
  and §11.2; task FI1 of [`interaction-plan.md`](../../../../docs/archive/editor/interaction-plan.md). Amends
  [ADR 233](233-panel-controls-share-one-kit.md) and [ADR 245](245-one-document-unit.md). Closes
  the panel audit's open item "Shared primitives" (`../../../../docs/archive/editor/panel-audit-2026-10.md`).

## Context

Numbers were typed into six components (NumberInput, LengthInput, BoundsInput, SmartDialMicro,
the catalogue's leaves, the control bar's NumField) and 41 raw `<input type="number">` fields,
each with its own reading of the text. ADR 245 gave lengths one unit parser for single values;
nothing read an expression, a relative change or a mixed unit. A mixed selection showed an
em-dash in some fields and the first object's value in others. A scrub sent nothing until the
release (no preview) or, where a panel listened to every change, one undo step per pixel. Out of
range values were clamped without a word. Plugins typed numbers into their own inputs, so a
plugin panel's numbers behaved unlike the host's (the panel audit's open "shared primitives").

## Decision

1. **One parser** (`expression.ts`) reads every typed number: units (pt, pc and `p`, px, mm,
   cm, in and `"`, and InDesign's `6p3`), + − × ÷ (and `*` `/`), brackets, and relative entries
   (`+=5 mm`, `-=2`, `*=1.1`, a leading factor `*110%`). Values carry a dimension, so mixed
   units resolve to the field's unit the same way every time: in a length field a bare number
   beside a length is in the field's unit, a length times a number is a length, a length over a
   length a ratio, and a length times a length is refused. The UI locale's decimal comma is
   read (German `12,5`, `1.000,5`); in English a comma groups thousands (`1,000`) and any other
   comma is still a decimal (ADR 245). Errors are typed: `syntax`, `range` (outside the field's
   bounds, or not finite) and `unit` (a unit the field cannot take).
2. **One field** (`NumericField`) is the only numeric input. Enter or blur commits once;
   Escape restores; a refused value keeps the text, sets `aria-invalid` and shows an inline
   message in words (`role="alert"`), and leaving the field puts the value back. A mixed
   selection reads "Mixed" (never 0 or a first value; no value reads the em-dash, an unset
   value its name). ↑/↓ step by the field's step (Shift ×10, Alt ×0.1). A data-bound value
   shows the bound badge in the field.
3. **A scrub is one undo step with a live preview.** The label or glyph chip scrubs (Shift
   fine, Alt coarse). Each value goes to `onPreview` and the release to one `onCommit`, all
   carrying one `coalesceKey`; a scrub cancelled (Escape through the Escape arbiter, ADR 1207,
   or a lost pointer) or released where it began calls `onCancelPreview`. The catalogue's
   leaves preview a write that goes through core: every preview and the release carry the
   scrub's key to the engine (`mutate(op, { coalesce })`, [engine ADR
   1304](../../../../engine/core/docs/adr/1304-writes-with-one-coalesce-key-are-one-undo-step.md),
   protocol 80), so the run is one step; the release ends it (`endCoalesce`), and a cancel ends it
   and undoes its one step (`scrub-preview.ts`). The binding lane passes the key to the client;
   the object model's writes take it as `coalesce` (`objects.set` / `objects.batch`, through
   plugin-sdk's object registry). A write from an edit context commits on release only.
4. **A relative entry over a mixed selection applies to each object** (`onCommitRelative`):
   the binding's `commitEach` gives every selected object its own value in one batch, one undo
   step ("+=5 mm" makes each wider by 5 mm, "*110%" scales each). Without a per-object write
   the field refuses the entry and says why.
5. **Every numeric surface is the field.** NumberInput, LengthInput, BoundsInput and
   SmartDialMicro keep their props as thin wrappers; `LengthLeaf` and `NumericScrubLeaf` gain
   the preview, Mixed, the badge and relative writes; the control bar's fields are the field's
   `bar` variant (and now scrub on their label); the host panels' raw number inputs (data asset
   parameters, gradient stops, picture adjustments, table insets and strokes, the template
   form's numbers, the view preferences, the tool options) are the field. A new raw
   `<input type="number">` fails the single-owner rule `raw-number-input`; its baseline is the
   modules' copies (moved by track CM5) and the standalone devtools inspector.
6. **Plugins get the field** as `host.widgets.NumericField`
   (`widgets.numericField@1`, plugin-sdk and plugin-api 0.74.3-canary.100): the same props and
   commit meta, the plugin writing through its own door; `objects.set` and `objects.batch`
   take the scrub's `coalesceKey` as `{ coalesce }`, so a plugin's scrub is one undo step too.
   Without the host's field the SDK's fallback is a plain decimal text field.

## Consequences

- ADR 233's kit gains its numeric member; ADR 245's parser becomes the length door of the one
  parser (`parseLengthText` keeps its signature and results).
- An out-of-range value typed into a field is now refused with a message instead of clamped
  (a scrub still clamps). A typed value is committed at the field's shown precision.
- A cancelled scrub leaves its step in the redo history (the undo that put the document back).
- Tests: `apps/canvas/test/unit/fields/expression.test.ts` (property-style: hundreds of
  generated expressions in every unit pair, precedence, relative identities, both locales,
  every error kind), `numeric-field.dom.test.tsx` (one commit per scrub under one key,
  cancel, Escape, Enter's blur, steps, Mixed, relative entries, messages, the badge, German),
  `packages/shell/test/catalog/scrub-preview.test.ts`, plugin-sdk
  `test/numeric-field-widget.spec.ts`, and `tests/e2e/uxi-fields.spec.ts` (`UXI-PNL-005`,
  `-008`, `-009`, `-010` in the running editor, each asserting the document and the undo log).

## Amendment (2026-12-17): no grouping separators; steps start from the stored value

Amended 2026-12-17 by the Direct Layout decisions, see [ADR 1248](1248-direct-layout-decisions.md)
(row ADR 1216) and the brief's stop-release test R03.

1. **Numeric entry has no grouping separator.** Decision 1's reading of a separator as thousands
   is withdrawn: "8.268" typed in German read as 8268, and "8,268" pasted into an English editor
   did too. A number now has at most one separator, a point or a comma, and it is the decimal one
   in every UI locale: "8.268" and "8,268" are both 8.268, in de-AT and in en-US. A number with
   two separators ("1.000,5", "12,500.25") is a `syntax` error, so the field keeps the text and
   says why instead of guessing. The parser no longer takes the locale's separator
   (`ExpressionOptions.decimal` is gone); `decimalSeparator` still says what a locale writes.
2. **Why a comma is a decimal in English too, not refused.** The brief requires a dot decimal
   pasted into a German field to read as a decimal; reading a comma decimal in an English field
   the same way keeps one rule for both locales, which is what ADR 245 already did for
   "12,5 pt", and what the brief calls the pasted value, a comma decimal. With grouping gone a
   comma has no other meaning to compete with. The cost is that "1,000" meant as a thousand in
   English reads as 1; the field shows the committed value at once, so the reading is visible,
   and a number with both separators is refused rather than read.
3. **An arrow step starts from the stored value, at full precision.** Decision 2's ↑/↓ stepped
   from the field's shown text, which is rounded: the stored width moved by the rounding as well
   as the step, and a shown "8.268 in" re-read under a comma locale became 8268. A step now adds
   to the stored value, or to typed text not yet committed, or to the previous step when a second
   press lands before the owner re-reads; the result is kept to twelve significant digits (no
   rounding to the shown digits), so the stored width changes by exactly one step. A typed value
   is still committed at the field's shown precision (Consequences, above).
4. **Tests.** `apps/canvas/test/unit/fields/numeric-field.dom.test.tsx` (`DL-R03 — numeric entry
   never groups thousands`: A4's width in inches stepped in de-AT and en-US, pasted with either
   separator, two separators refused, two quick steps), and the rewritten locale block of
   `expression.test.ts`.

## Amendment (2026-12-17): full precision until display, and the Direct Layout numeric rules

Amended 2026-12-17 by the Direct Layout decisions, see [ADR 1248](1248-direct-layout-decisions.md)
(row ADR 1216, "Full precision until display, with adaptive digits", "an explicit relative-entry
mode with a preview") and the brief's studies 11.13 to 11.16.

1. **A typed value is committed as computed, not as shown.** The Consequences' "committed at the
   field's shown precision" and amendment 1's closing sentence are withdrawn: "12.345" in a
   one-place millimetre field commits 12.345 mm and shows "12.3 mm"; "1 in + 12 mm" commits
   37.4 mm exactly (to the engine's storage). Display rounding never becomes the stored value.
   A number shows the field's places, and more while it has them, up to the places of the
   field's finest step (Alt: a tenth of `step`): Alt+↑ by 0.5 pt from 112 pt shows "112.05 pt"
   in a two-place field, and in a one-place one (`adaptiveDigits`). A whole-number field
   (`precision` 0: a colour channel, a count) stays whole.
2. **The minus is U+2212.** A negative number shows "−3.125 mm"; the parser reads "−" as "-".
3. **The field is a spinbutton.** `role="spinbutton"` with `aria-valuenow` (absent while
   mixed), `aria-valuemin`/`-max` in the shown unit and `aria-valuetext` ("112 pt", "Mixed",
   "Mixed: 3 different values"). Tests that found the input by the `textbox` role find it by
   `spinbutton` now.
4. **An input method's Enter completes the composition.** A key while composing
   (`isComposing`, or key code 229) is the input method's: Enter does not commit, Escape does
   not restore, an arrow does not step.
5. **One burst of arrow steps is one undo step.** The steps of a burst (presses less than
   `STEP_BURST_MS`, one second, apart) share one coalesce key, `numeric:<field>:steps:<n>`;
   typing, Enter, Escape, a scrub, leaving the field or a pause ends the burst. The shell's
   preview committer sends each step at once under that key (`PreviewCommitter.step`), so the
   engine's coalescing (engine ADR 1304) makes the burst one undo step; within a burst a press
   steps on from the previous one, whatever the owner has re-read so far.
6. **A relative entry over several objects is previewed.** With `targets` (each object's id,
   name, value and lock), a typed entry shows, before Enter, how many objects change, each
   one's value before and after, and the locked ones it skips by name; a result out of range
   names the object and refuses the whole entry. The field offers an explicit relative-entry
   mode (a toggle, `relativeToggle`, offered by default over several objects) in which a bare number
   is a change ("5" is "+=5"). A signed absolute value says what it sets and how to type a
   change instead. `PropertyField` passes the targets (it reads `itemName` and `elementLocked`
   per object, `targetRows`) and its writes skip the locked ones.
7. **Divide by zero has its own message, and Restore.** "80 / 0" says "Cannot divide by zero.
   Enter a value from 0 % to 100 %." beside the field, once (`role="alert"`, referenced by
   `aria-describedby`); a range error names the bounds the same way. A "Restore 80 %" button
   beside the message puts the last valid value back and keeps focus in the field. While a
   draft or a refused entry is open the field carries `data-field-draft`; the editor's Escape
   guard (`useEditorEscapeGuard`) then leaves the popover or dialog around the field open, so
   the first Escape restores the draft and only the next one closes.
8. **The field shows its state beside its value** (panel-kit `FieldValueState`, Direct Layout
   §3): inherited from a source, a local override with a reset to the inherited value, bound,
   locked with its owner (read-only), unavailable with its reason (read-only, not "Mixed"), and
   mixed with a count of the values that differ.
9. **Tests.** `apps/canvas/test/unit/fields/numeric-field-direct-layout.dom.test.tsx` (each rule
   above on the field alone) and `apps/canvas/test/panels/numeric-fields-direct-layout.dom.test.tsx`
   against the engine: `DL-11.13` (one property in the bar, the inspector and an inline editor),
   `DL-11.14` (units in an expression, the document unit switched and back, pica notation),
   `DL-11.15` (+=0.25 pt over three strokes, one undo step, the locked one skipped) and
   `DL-11.16` (divide by zero inside a popover: one alert, Escape, the popover open, no undo
   step); `packages/shell/test/catalog/scrub-preview.test.ts` (a burst's steps).

## Amendment (2026-12-18): "Mixed" in a select, option descriptions, the value no option names

Amended 2026-12-18 by the Direct Layout decisions (ADR 1248, its row for this record: "Mixed" in
mixed dropdowns), Direct Layout 11.05:

1. **A select over targets that differ says "Mixed"**, in words and as its chosen entry, which
   cannot be picked. A select with no value (a kind that carries no such entry) keeps the
   em-dash. `PropertyField` passes `mixed` to the select leaf as it does to a numeric one.
2. **An option says what choosing it does.** A panel's option may carry a `description`
   (`FieldOption.description`, through `optionsFor` for an enum row); it is the option's title,
   and the chosen option's description stands under the select as its accessible description.
3. **A value no option names stays as it is.** An imported value outside the options is shown
   as itself, chosen, after the known options; opening and dismissing the menu, or picking it
   again, writes nothing. Only picking another option writes.
4. **Frame Fitting's method is such a select** (it was four segments, one of them `FitContent`,
   a value the engine does not have, so the segment never showed). It lists the seven members of
   core's `frameFittingType` enum, each with what it does.
   Amended 2026-12-19 (Direct Layout 18.07): the Frame Fitting panel calls it **Resize rule**
   and shows it under "When the frame changes" with Auto-fit, since that is when it acts on a
   placed picture (engine ADR 1397). Fitting now is apart from it: **Fit once** (Fill and crop or
   Fit whole image, drawn on the picture itself) and **Fit now** write the picture's placement
   with `fitFrame` and no rule. The focal point is dragged on the picture or picked in the
   nine-point grid, one value (`frameFittingReferencePoint`). The "Fill frame proportionally"
   button, which wrote the rule and moved nothing, is gone.
5. **Tests.** `apps/canvas/test/panels/frame-fitting-panel.dom.test.tsx` against the engine: the
   seven methods and their descriptions, "Mixed" over two frames, and `DL-11.05` (an imported
   value is shown and kept, and the first option stays unselected after the menu is dismissed).


## Amendment (2026-12-18): the locale's decimal separator, and both readings of an ambiguous paste

Amended 2026-12-18 by the Direct Layout study 12.14 (Numeric entry, Settings), which builds on
the amendment of 2026-12-17 above:

1. **A number is written with the UI locale's decimal separator.** The field showed "8.268 in"
   in German as in English; it now writes "8,268 in" in German (`decimalSeparator`, the runtime's
   answer per locale, asked once), in the field, its preview, its messages and its accessible
   value. Reading is unchanged: either separator is a decimal in every locale, so a value copied
   from a German field reads the same in an English one. Still no grouping.
2. **A pasted number with two readings offers both.** One separator, the one the locale groups
   thousands with, before exactly three digits ("1.250" in German, "1,250" in English) could be
   meant as a thousand. The field reads it as the decimal, as decision 1 of the amendment above
   says, and until the text is settled or typed in it offers both readings in words ("1,25 in" or
   "1250 in"): Enter takes the decimal one, a press the other. A number the locale writes that way
   itself ("1,250" in German), a leading zero ("0.125") or more or fewer digits offers nothing.
3. **Settings ▸ Numeric entry** is a practice field (the same field, the sample 9 pt) with what one
   step, a fine step (Alt, Option on a Mac: a tenth) and a large step (Shift: ten) give in the
   display unit, a word for mixed selections (relative edits), and the locale's decimal note. Its
   sample is not stored.
4. **Tests.** `apps/canvas/test/unit/fields/numeric-field.dom.test.tsx` (the R03 block reads
   German with the decimal comma; both readings offered in de-AT and en-US, none for a plain
   decimal or a leading zero) and `apps/canvas/test/panels/numeric-entry-settings.dom.test.tsx`
   (`DL-12.14`: in de-AT, X set to 9 pt, shown in inches, one Up at 1 in is "1,125 in" and 81 pt
   in the engine, one Undo is exactly 9 pt; the practice page in German).

## Amendment (2026-12-18): the field's interaction states (Direct Layout §32)

Amended 2026-12-18 by the Direct Layout decisions, see [ADR 1248](1248-direct-layout-decisions.md)
(the brief's chapter 32, the interaction state matrix):

1. **A draft knows what it replaces.** The shared draft (`catalog/field-draft.ts`) keeps the
   saved value it started from; while a field is dirty it shows "Saved: …" beside the pending
   value. A draft is keyed by its property and targets and never moves to another target.
2. **A change underneath is a conflict, not an overwrite.** When the stored value changes while
   a draft is open (another view, a script, an undo), the field holds the draft and shows the
   original, the incoming value and the draft; Enter and blur write nothing until the person
   chooses Apply (the draft) or Keep (the incoming value). `PropertyField`'s typed text field
   does the same and no longer replaces its draft with the shown value.
3. **An invalid typed value is said beside the field.** The typed text field shows its reason
   next to it, described by `aria-describedby` (not a title), keeps the text and writes
   nothing; correcting it keeps the caret.
4. **Composition comes first.** Enter and Escape while an input method composes complete the
   composition. `listenForEditorKeys` and `useEditorKeys` no longer hand composing keys to
   their listeners; one that must hear them asks with `hearComposition` (the Escape arbiter,
   [ADR 1207](1207-one-escape.md)).
5. **A scrub names its change.** The handle shows pressed, a "from → to" readout sits outside
   the row's layout while it drags, and a lost pointer capture cancels like Escape. A click on
   the label that does not drag puts the focus in the field.
6. **One focus ring.** The panel variant's inset ring is gone: the field's wrapper takes the
   shared two-pixel outer ring with its gap (`globals.css`), and the control bar leaves room so
   the ring is not clipped.
7. **Mixed says how many; a source can be shown.** "Mixed" carries its count (a checkbox: "2 of
   3 on"); an inherited or bound value offers to show its source ("Show Feature title") without
   applying anything.
8. **Tests** (`DL-S-…`): `apps/canvas/test/states/field-draft`, `field-entry`, `field-composition-keys`,
   `field-pointer`, `standing-mixed`, `standing-inherited-local` and `standing-read-only`
   (`.dom.test.tsx`), and `apps/canvas/tests/e2e/field-keyboard-focus.spec.ts` (the ring).
