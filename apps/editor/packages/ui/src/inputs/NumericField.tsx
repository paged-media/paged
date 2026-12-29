/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// THE ONE NUMERIC FIELD (the interaction spec's UXI-PNL-002, PNL-005,
// PNL-008 to PNL-011; the strategy's §5.2 field contract; the Direct Layout
// brief's §04 numeric rules and studies 11.13 to 11.16). Every number a user
// types or scrubs in the editor goes through here: NumberInput, LengthInput,
// BoundsInput and SmartDialMicro are thin wrappers, the catalogue's leaves
// and the control bar's fields render it, and plugins get it as
// `host.widgets.NumericField`.
//
//   · It is a `spinbutton`: its value, bounds and the value in words
//     (`aria-valuetext`: "112.05 pt", "Mixed") are in the markup.
//   · Typing reads ONE grammar (`./expression`): units, + − × ÷, brackets,
//     relative "+=5 mm" / "*110%", mixed units resolved to the field's
//     unit, a decimal comma or point in every locale, no thousands
//     grouping (editor ADR 1248). The Unicode minus is read and shown,
//     and a number is written with the UI locale's decimal separator
//     ("1,125 in" in German). A pasted number a reader of the locale could
//     take as thousands ("1.250" in German) reads as a decimal and the
//     field offers the other reading before it applies (Direct Layout
//     12.14).
//   · A value keeps its full precision until it is shown (editor ADR 1216,
//     amended by ADR 1248): a typed "1 in + 12 mm" commits exactly
//     37.4 mm; the shown digits are the field's precision, and more while
//     the value has them up to its finest step (Alt: a tenth of `step`), so
//     a fine increment is never rounded away on screen.
//   · Enter or blur commits; Escape restores what was there. While an input
//     method composes, Enter and Escape are the composition's.
//   · A value that is not one says why: `aria-invalid`, an inline message
//     (invalid syntax, out of range, divide by zero, a unit the field cannot
//     take) and "Restore x", which puts the last valid value back.
//   · An arrow key steps from the stored value (Shift ×10, Alt ×0.1); the
//     steps of one burst share a coalesce key, so the owner writes them as
//     one undo step.
//   · Scrubbing the label (Shift fine, Alt coarse) previews live through
//     `onPreview` and commits ONCE on release: one scrub is one undo step.
//     Every preview and the commit of a scrub carry one `coalesceKey`; the
//     binding sends it with each write (engine ADR 1304: one key, one undo
//     step). Without `onPreview` the field shows the scrubbed number and
//     commits on release only.
//   · A mixed selection reads "Mixed", never 0 or the first object's
//     value; a relative entry then applies to each object
//     (`onCommitRelative`). With `targets` the field previews an entry
//     before it commits: how many objects change, each one's value before
//     and after, which locked ones it skips, and it refuses the entry when
//     any result would be out of range. An explicit relative-entry mode
//     reads a bare number as a change ("5" is "+=5").
//   · Its state beside the value (`state`: inherited, local, bound,
//     unavailable, locked, mixed; panel-kit's `FieldValueState`) is shown
//     and said; a local override offers its reset (`onReset`).
//   · Typed text not yet committed is a draft (the Direct Layout brief's
//     ch32 states): the saved value shows beside it until Enter applies
//     it or Escape cancels it. When the value changes elsewhere while a
//     draft is typed (another view, a script, an undo), the field shows
//     the original, the incoming value and the draft, and Enter does not
//     overwrite the incoming one: the user keeps theirs or takes the
//     incoming one, and leaving the field keeps both until then.
//   · A scrub names its change beside the handle ("112 pt → 106 pt") in a
//     layer of its own, so the row does not move; it holds the pointer
//     until it ends, and a lost capture cancels it like Escape.

import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import {
  keepFieldKeys,
  FIELD_STATE,
  fieldStateText,
  isFieldStateReadOnly,
  useFieldName,
  type FieldValueState,
} from "@paged-media/panel-kit";
import { useScrubGesture } from "../gestures/use-scrub-gesture";
import { Icon } from "../icons";
import { useStrings, type Strings } from "@paged-media/strings";

import { INPUT } from "../messages";
import { unitDigits, useDocumentUnit } from "./document-unit";
import {
  ambiguousReadings,
  applyRelative,
  decimalSeparator,
  parseNumericExpression,
  type NumericParseError,
  type RelativeEdit,
} from "./expression";
import { POINTS_PER_UNIT, type LengthUnit } from "./units";

/** What produced a value the field hands its owner. */
export interface NumericCommitMeta {
  /** `type`: Enter or blur; `scrub`: a scrub's preview or its release;
   *  `step`: an arrow key. */
  source: "type" | "scrub" | "step";
  /** The key every preview and the commit of ONE scrub share, and every
   *  step of one burst of arrow keys, so the owner can make them one undo
   *  step; null for a typed commit. */
  coalesceKey: string | null;
  /** The relative entry typed ("+=5 mm"), when there was one. */
  relative: RelativeEdit | null;
  /** The ids of the `targets` the entry leaves alone because they are
   *  locked (the preview named them). */
  skipped?: readonly string[];
}

/** One object a commit writes, for the preview of an entry over several
 *  (`NumericFieldProps.targets`). */
export interface NumericTarget {
  id: string;
  /** Its name in the preview ("Fold", "Paper fold"). */
  name: string;
  /** Its own value, in the field's value unit (points for a length); null
   *  where it has none. */
  value: number | null;
  /** It is locked and the entry skips it: what holds it ("Folio layer"),
   *  or true. */
  locked?: string | boolean | null;
}

export interface NumericFieldProps {
  /** The value: in points for a `length` field, else in the field's own
   *  unit. Null: no value (mixed, unset, or nothing to read). */
  value: number | null;
  /** The targets disagree: the field reads "Mixed" (UXI-PNL-008). */
  mixed?: boolean;
  /** A length: shown in `unit` (default: the document unit, ADR 245),
   *  read and committed in points. */
  length?: boolean;
  /** A length field's display unit. Default: the document unit. */
  unit?: LengthUnit;
  /** A non-length field's suffix ("%", "°"), shown after the number and
   *  accepted as typed. For a length field it overrides the shown unit
   *  text. */
  suffix?: string;
  /** Show the unit or suffix (default true). */
  showUnit?: boolean;
  /** Bounds, in the value's unit (points for a length). A typed value
   *  outside them is refused with a message; a scrub clamps. */
  min?: number;
  max?: number;
  /** Shown units per scrubbed pixel and per arrow key. Default 1. */
  step?: number;
  /** Decimal places shown (at least; a finer value shows more, up to the
   *  digits of a tenth of `step`). Default: the unit's digits for a
   *  length, 2. */
  precision?: number;
  /** Text on the scrub handle ("X", "W"). */
  label?: string;
  /** A glyph on the scrub handle instead of `label`. */
  icon?: string;
  /** Mono text inside the field before the value ("gutter"). */
  prefix?: string;
  /** A read-only text instead of the value (a seam's placeholder). */
  displayText?: string;
  /** The name of an unset value ("Auto"), shown while `value` is null;
   *  the field stays editable. */
  unsetText?: string;
  /** Placeholder while empty (the control bar's "Auto"). */
  placeholder?: string;
  disabled?: boolean;
  /** Shown, focusable, not editable (a value with no write path). */
  readOnly?: boolean;
  /** The value comes from data (UXI-PNL-011): `true`, or the source's
   *  name. */
  bound?: boolean | string;
  /** How the value stands beside the value itself (Direct Layout §3):
   *  inherited from a source, a local override, bound to a record,
   *  unavailable for a reason, locked by an owner, or mixed over a count
   *  of values. Unavailable and locked make the field read-only. */
  state?: FieldValueState;
  /** Remove a local override (the `local` state): the field shows a reset
   *  that calls this. The owner clears the property; it does not write a
   *  copy of the inherited value. */
  onReset?: () => void;
  /** The objects a commit writes, each with its own value: the field
   *  previews an entry over them before it commits (how many change, each
   *  one before and after, the locked ones it skips) and refuses one whose
   *  result is out of range for any of them. */
  targets?: readonly NumericTarget[];
  /** Offer the explicit relative-entry mode (a toggle in the field: a bare
   *  number then changes each value by that amount). Default: when
   *  `targets` names more than one object. */
  relativeToggle?: boolean;
  /** `panel`: the kit's metric field (h28, the label a chip). `bar`: the
   *  control bar's compact label · value · unit. `inline`: a bare value and
   *  unit in a row of text (the smart dial's value). */
  variant?: "panel" | "bar" | "inline";
  /** Focus the field when it mounts (a click-to-edit value). */
  autoFocus?: boolean;
  /** Editing ended: committed, refused and restored, or Escape. */
  onEditEnd?: () => void;
  /** The draft this property has in another view of it (the bar, the
   *  inspector, a popover: one draft per property and target, the shell's
   *  `field-draft.ts`), or null. Shown while this field is not being
   *  edited; focusing the field takes it up, so Enter here commits it. */
  draft?: string | null;
  /** The field's typed text, as the shared draft (null: none, after a
   *  commit, Escape or Restore), and the saved value's text it began
   *  from. */
  onDraft?: (text: string | null, saved?: string) => void;
  /** The shown number's text, when not editing (a signed "+15"). */
  format?: (shown: number) => string;
  /** A committed value (Enter, blur, a scrub's release, an arrow step). */
  onCommit?: (value: number, meta: NumericCommitMeta) => void;
  /** A live value while scrubbing. The owner previews it, keyed by
   *  `meta.coalesceKey`, and the commit that follows closes the preview. */
  onPreview?: (value: number, meta: NumericCommitMeta) => void;
  /** A scrub that previewed ended without a new value (Escape, or released
   *  where it started): put back what was there. */
  onCancelPreview?: (meta: NumericCommitMeta) => void;
  /** A relative entry where the field has no single value (a mixed
   *  selection), or over several `targets`: apply it to each target's own
   *  value. The operand is in the value's unit (points for an added
   *  length). Without it a relative entry over a mixed value is refused
   *  with a message. */
  onCommitRelative?: (edit: RelativeEdit, meta: NumericCommitMeta) => void;
  /** An arrow step as a relative write (by `delta`, in the value's unit),
   *  where an absolute commit would race a re-read (a move). `meta`
   *  carries the burst's coalesce key. */
  onStep?: (delta: number, meta: NumericCommitMeta) => void;
  /** Every live change: a valid typed edit, a scrub update, a commit. */
  onChange?: (value: number) => void;
  /** A custom reader of typed text (in shown units); null when it is not a
   *  value. Default: the expression parser. */
  parse?: (text: string) => number | null;
  className?: string;
  style?: CSSProperties;
  title?: string;
  "aria-label"?: string;
  /** `data-*` attributes for the field's root. */
  dataAttributes?: Readonly<Record<string, string | undefined>>;
  /** `data-*` attributes for the `<input>` itself (a test hook a spec
   *  fills). */
  inputAttributes?: Readonly<Record<string, string | undefined>>;
  /** A field that may be empty: committing empty text calls this (a
   *  custom angle cleared back to none). Without it empty text restores. */
  onClear?: () => void;
}

/** The minus a field shows (U+2212); the parser reads it and the hyphen. */
const MINUS = "\u2212";

/** How long after an arrow step the next one still joins its burst (one
 *  undo step), in milliseconds. */
export const STEP_BURST_MS = 1000;

/** `v` rounded to `digits` places, as the field writes it: no "-0", the
 *  Unicode minus, `decimal` as the decimal separator (the UI locale's). */
export function formatNumber(
  v: number,
  digits: number,
  decimal: "." | "," = ".",
): string {
  const factor = Math.pow(10, digits);
  const n = Math.round(v * factor) / factor;
  let text = String(Object.is(n, -0) ? 0 : n);
  if (decimal !== ".") text = text.replace(".", decimal);
  return text.startsWith("-") ? MINUS + text.slice(1) : text;
}

/** The decimal places of `n` (`0.05` → 2), at twelve significant digits. */
function decimalsOf(n: number): number {
  const text = Number(Math.abs(n).toPrecision(12)).toExponential();
  const [mantissa = "", exponent = "0"] = text.split("e");
  const places = (mantissa.split(".")[1]?.length ?? 0) - Number(exponent);
  return Math.max(0, places);
}

/** The places `v` shows: `precision`, and more while `v` has them, up to
 *  the places of the field's finest step (Alt: a tenth of `step`), so a
 *  fine increment is never rounded away on screen ("112.05 pt" after
 *  Alt+↑ by 0.5 pt in a one-place field). Never fewer than `precision`; a
 *  whole-number field (`precision` 0: a colour channel, a count) stays
 *  whole. */
export function adaptiveDigits(
  v: number,
  precision: number,
  step: number,
): number {
  if (precision <= 0) return 0;
  const most = Math.max(precision, decimalsOf(step / 10));
  let d = precision;
  const close = (digits: number) => {
    const f = Math.pow(10, digits);
    return (
      Math.abs(Math.round(v * f) / f - v) <= 1e-9 * Math.max(1, Math.abs(v))
    );
  };
  while (d < most && !close(d)) d++;
  return d;
}

/** The words for a refused value. */
export function numericErrorText(
  strings: Strings,
  error: NumericParseError,
  shown: (n: number) => string = String,
): string {
  switch (error.kind) {
    case "unit":
      return strings.t(INPUT.unsupportedUnit, { unit: error.unit });
    case "range":
      if (error.divideByZero)
        return error.min !== undefined && error.max !== undefined
          ? strings.t(INPUT.divideByZeroRange, {
              min: shown(error.min),
              max: shown(error.max),
            })
          : strings.t(INPUT.divideByZero);
      if (!Number.isFinite(error.value)) return strings.t(INPUT.notFinite);
      if (error.min !== undefined && error.max !== undefined)
        return strings.t(INPUT.outOfRange, {
          min: shown(error.min),
          max: shown(error.max),
        });
      if (error.min !== undefined)
        return strings.t(INPUT.atLeast, { min: shown(error.min) });
      if (error.max !== undefined)
        return strings.t(INPUT.atMost, { max: shown(error.max) });
      return strings.t(INPUT.notFinite);
    case "syntax":
      if (error.reason === "unclosed") return strings.t(INPUT.unclosed);
      if (error.reason === "needsValue") return strings.t(INPUT.needsValue);
      return strings.t(INPUT.invalidSyntax);
  }
}

/** What an entry over `targets` does to each (the field's preview). Values
 *  are in the value's unit. */
export interface TargetPreview {
  /** The targets the entry writes, with their values before and after. */
  rows: readonly {
    id: string;
    name: string;
    before: number | null;
    after: number | null;
  }[];
  /** The locked targets it leaves alone. */
  skipped: readonly { id: string; name: string }[];
  /** How many of `rows` change. */
  changes: number;
  /** The first target whose result would be out of range or not finite:
   *  the entry is refused. */
  invalid: { name: string; value: number } | null;
}

/** The preview of applying `next` (each target's value → its new one) to
 *  `targets` within `min`…`max`. Pure. */
export function previewTargets(
  targets: readonly NumericTarget[],
  next: (current: number) => number,
  min?: number,
  max?: number,
): TargetPreview {
  const rows: TargetPreview["rows"][number][] = [];
  const skipped: { id: string; name: string }[] = [];
  let changes = 0;
  let invalid: TargetPreview["invalid"] = null;
  for (const t of targets) {
    if (t.locked) {
      skipped.push({ id: t.id, name: t.name });
      continue;
    }
    const after = t.value === null ? null : next(t.value);
    if (
      after !== null &&
      invalid === null &&
      (!Number.isFinite(after) ||
        (min !== undefined && after < min - 1e-9) ||
        (max !== undefined && after > max + 1e-9))
    )
      invalid = { name: t.name, value: after };
    if (
      after !== null &&
      (t.value === null || Math.abs(after - t.value) > 1e-9)
    )
      changes++;
    rows.push({ id: t.id, name: t.name, before: t.value, after });
  }
  return { rows, skipped, changes, invalid };
}

/** Text typed in the relative-entry mode, as the parser reads it: a bare
 *  "5" is "+=5" and "−5" is "-=5"; a relative entry stays as typed. */
export function asRelativeEntry(raw: string): string {
  const t = raw.trim();
  if (t === "" || /^([-+*/×÷−]=|[*/×÷])/.test(t)) return t;
  const signed = /^([+\-−])\s*(.*)$/.exec(t);
  if (signed) return `${signed[1] === "+" ? "+" : "-"}=${signed[2]}`;
  return `+=${t}`;
}

/** Two shown values are the same value (null only matches null). */
function sameShown(a: number | null, b: number | null): boolean {
  return a === null || b === null ? a === b : Math.abs(a - b) < 1e-9;
}

/** The outcome of reading the typed text. */
type Read =
  | { ok: true; shown: number | null; relative: RelativeEdit | null }
  | { ok: false; error: NumericParseError };

export function NumericField(props: NumericFieldProps) {
  // Named by its row's label when the caller gives it no name (ADR 233).
  const named = useFieldName(props);
  const strings = useStrings();
  const docUnit = useDocumentUnit();
  const {
    value,
    length = false,
    suffix,
    showUnit = true,
    step = 1,
    label = "",
    icon,
    prefix,
    unsetText,
    placeholder,
    disabled = false,
    bound,
    targets,
    variant = "panel",
    className = "",
  } = props;
  const fieldState = props.state;
  const mixed = props.mixed === true || fieldState?.state === "mixed";
  const displayText =
    props.displayText ??
    (fieldState?.state === "unavailable"
      ? strings.t(INPUT.unavailable)
      : undefined);

  const unit: LengthUnit | null = length ? (props.unit ?? docUnit) : null;
  // Points per shown unit; 1 for a field that is not a length.
  const per = unit ? POINTS_PER_UNIT[unit] : 1;
  const precision = props.precision ?? (unit ? unitDigits(unit) : 2);
  const unitText = suffix ?? unit ?? "";
  const shownMin = props.min === undefined ? undefined : props.min / per;
  const shownMax = props.max === undefined ? undefined : props.max / per;
  const shownValue = value === null ? null : value / per;
  const readOnly =
    displayText != null ||
    props.readOnly === true ||
    isFieldStateReadOnly(fieldState);
  const offersRelative =
    !readOnly &&
    (props.relativeToggle ?? (targets !== undefined && targets.length > 1));

  /** A shown number as text, at the places it needs, with the locale's
   *  decimal separator. */
  const decimal = decimalSeparator(strings.locale);
  const fmt = (v: number) =>
    formatNumber(v, adaptiveDigits(v, precision, step), decimal);
  const display = (v: number | null): string => {
    if (displayText != null) return displayText;
    if (v === null) {
      if (mixed) return strings.t(INPUT.mixed);
      return unsetText ?? "—";
    }
    const n = props.format ? props.format(v) : fmt(v);
    return variant === "panel" && showUnit && unitText ? `${n} ${unitText}` : n;
  };
  /** A shown number with its unit, for messages and the preview. */
  const withUnit = (n: number) => (unitText ? `${fmt(n)} ${unitText}` : fmt(n));
  /** A change with its sign and unit ("+6 pt", "−6 pt"). */
  const signedWithUnit = (n: number) =>
    n > 0 ? `+${withUnit(n)}` : withUnit(n);

  const [text, setText] = useState<string>(() => display(shownValue));
  const [error, setError] = useState<NumericParseError | null>(null);
  // Edited since focus: only typed text commits on blur (a step already
  // wrote itself, and the same value twice is a junk undo step).
  const [dirty, setDirty] = useState(false);
  // The value the draft began from (shown units; null: none): the saved
  // value shown beside the draft, and the original of a conflict.
  const [draftFrom, setDraftFrom] = useState<number | null>(null);
  // The values this field handed its owner live while the draft was typed
  // (`onChange`): an owner that follows them changed nothing elsewhere.
  const [echoes, setEchoes] = useState<readonly number[]>([]);
  // The value a scrub began from, for its readout.
  const [scrubFrom, setScrubFrom] = useState<number | null>(null);
  // The explicit relative-entry mode (a bare number is a change).
  const [relativeMode, setRelativeMode] = useState(false);
  // A pasted number with two readings, offered until the text is settled
  // or typed in (Direct Layout 12.14); the input's next change is the
  // paste's when `pastedRef` is set.
  const [ambiguous, setAmbiguous] = useState<{
    decimal: string;
    grouped: string;
  } | null>(null);
  const pastedRef = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLElement | null>(null);
  const errorId = useId();
  const stateId = useId();
  const previewId = useId();
  const draftId = useId();
  const fieldId = useId();
  // The scrub in progress: its coalesce key and whether it previewed.
  const scrubRef = useRef<{
    key: string;
    previewed: boolean;
    from: number;
    moved: boolean;
  } | null>(null);
  // The last press of the handle dragged the value: its click is the
  // drag's end, not a click on the label.
  const scrubMovedRef = useRef(false);
  const scrubCount = useRef(0);
  // The burst of arrow steps in progress: one coalesce key until the field
  // is left, typed in, settled, or idle for STEP_BURST_MS.
  const burstRef = useRef<{
    key: string;
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const burstCount = useRef(0);
  // Enter and Escape blur the field after settling it themselves; the blur
  // they cause must not commit a second time (or commit what Escape put
  // back: the handler's closure still holds the typed text).
  const settledRef = useRef(false);
  // The value editing started from (or last committed): a typed value equal
  // to it is no change. Not the live `value`: an owner that follows
  // `onChange` while the user types has already moved it.
  const baseRef = useRef<number | null>(null);
  // The last arrow step: the value the field had when it was taken and the
  // value it stepped to, at full precision. A second press that lands
  // before the owner's re-read steps on from it.
  const stepRef = useRef<{ from: number | null; to: number } | null>(null);
  // The last value this field wrote (a typed commit, a step, a scrub's
  // release): its re-read is no change from elsewhere for the next draft.
  const lastWriteRef = useRef<number | null>(null);

  const endBurst = () => {
    const burst = burstRef.current;
    if (burst?.timer) clearTimeout(burst.timer);
    burstRef.current = null;
  };
  const burstKey = (): string => {
    let burst = burstRef.current;
    if (!burst) {
      burstCount.current += 1;
      burst = {
        key: `numeric:${fieldId}:steps:${burstCount.current}`,
        timer: null,
      };
      burstRef.current = burst;
    }
    if (burst.timer) clearTimeout(burst.timer);
    burst.timer = setTimeout(endBurst, STEP_BURST_MS);
    return burst.key;
  };
  useEffect(
    () => () => {
      const burst = burstRef.current;
      if (burst?.timer) clearTimeout(burst.timer);
    },
    [],
  );

  // A new value (or a new way of showing it) re-syncs the text unless the
  // user is typing in the field.
  // Another view's draft of the same property shows here until it is
  // committed or restored.
  const sharedDraft = props.draft ?? null;
  const syncText = useEffectEvent(() => {
    // A draft held through a conflict stays until the user resolves it.
    if (document.activeElement !== inputRef.current && !dirty) {
      setText(sharedDraft ?? display(shownValue));
      setError(null);
    }
  });
  useEffect(() => {
    syncText();
  }, [
    value,
    mixed,
    unit,
    suffix,
    displayText,
    unsetText,
    strings.locale,
    sharedDraft,
  ]);
  /** The draft is settled (committed, restored, refused and put back). */
  const dropDraft = () => {
    if (sharedDraft !== null || dirty) props.onDraft?.(null);
  };
  /** A draft begins: the value it began from, and no echoes yet. */
  const beginDraft = () => {
    setDraftFrom(shownValue);
    const last = lastWriteRef.current;
    setEchoes(last === null ? [] : [last]);
  };
  // The value changed elsewhere while a draft was typed: neither the value
  // the draft began from nor one this field handed its owner itself.
  const conflict =
    dirty &&
    !mixed &&
    !readOnly &&
    !sameShown(shownValue, draftFrom) &&
    !echoes.some((v) => sameShown(v, shownValue))
      ? { original: draftFrom, incoming: shownValue }
      : null;

  const canonical = (shown: number) => shown * per;
  /** A relative entry in the value's unit: an added length in points. */
  const canonicalEdit = (edit: RelativeEdit): RelativeEdit =>
    (edit.op === "+" || edit.op === "-") && !edit.percent
      ? { ...edit, operand: edit.operand * per }
      : edit;
  const skippedIds = targets?.filter((t) => t.locked).map((t) => t.id);
  const meta = (
    source: NumericCommitMeta["source"],
    relative: RelativeEdit | null = null,
  ): NumericCommitMeta => ({
    source,
    coalesceKey:
      source === "scrub"
        ? (scrubRef.current?.key ?? null)
        : source === "step"
          ? burstKey()
          : null,
    relative,
    ...(skippedIds && skippedIds.length > 0 ? { skipped: skippedIds } : {}),
  });

  const scrubbable =
    !disabled &&
    !readOnly &&
    !mixed &&
    (props.onCommit != null || props.onChange != null);
  const scrub = useScrubGesture({
    initial: shownValue ?? 0,
    step,
    min: shownMin,
    max: shownMax,
    precision,
    onUpdate: (next, phase) => {
      if (phase === "begin") {
        endBurst();
        scrubCount.current += 1;
        scrubRef.current = {
          key: `numeric:${fieldId}:${scrubCount.current}`,
          previewed: false,
          from: next,
          moved: false,
        };
        setScrubFrom(shownValue);
      }
      setText(display(next));
      if (phase === "revert") return;
      const session = scrubRef.current;
      if (phase === "update" && session && next !== session.from)
        session.moved = true;
      if (phase === "update" && props.onPreview && session) {
        session.previewed = true;
        props.onPreview(canonical(next), meta("scrub"));
      }
      if (phase === "update") props.onChange?.(canonical(next));
    },
    onEnd: (outcome, next, initial) => {
      const session = scrubRef.current;
      if (outcome === "commit" && next !== initial) {
        lastWriteRef.current = next;
        props.onCommit?.(canonical(next), meta("scrub"));
        props.onChange?.(canonical(next));
      } else if (session?.previewed) {
        props.onCancelPreview?.(meta("scrub"));
      }
      if (outcome === "cancel") setText(display(shownValue));
      scrubMovedRef.current = session?.moved ?? false;
      scrubRef.current = null;
    },
  });

  const read = (raw: string): Read => {
    if (props.parse) {
      const n = props.parse(raw);
      if (n === null || !Number.isFinite(n))
        return {
          ok: false,
          error: { kind: "syntax", at: 0, reason: "unexpected" },
        };
      if (
        (shownMin !== undefined && n < shownMin) ||
        (shownMax !== undefined && n > shownMax)
      )
        return {
          ok: false,
          error: { kind: "range", value: n, min: shownMin, max: shownMax },
        };
      return { ok: true, shown: n, relative: null };
    }
    const r = parseNumericExpression(
      relativeMode ? asRelativeEntry(raw) : raw,
      {
        unit: unit ?? suffix ?? null,
        current: mixed ? null : shownValue,
        min: shownMin,
        max: shownMax,
      },
    );
    if (!r.ok) return r;
    if (r.value === null && !props.onCommitRelative)
      return {
        ok: false,
        error: { kind: "syntax", at: 0, reason: "needsValue" },
      };
    return { ok: true, shown: r.value, relative: r.relative };
  };

  /** The preview of the typed text over `targets`, when there is one to
   *  show: an entry over several objects, a relative one, or one that
   *  skips a locked object. */
  const previewOf = (r: Read): TargetPreview | null => {
    if (!targets || targets.length === 0 || !r.ok) return null;
    const several = targets.length > 1 || targets.some((t) => t.locked);
    if (r.relative === null && !several) return null;
    const edit = r.relative ? canonicalEdit(r.relative) : null;
    const absolute = r.shown === null ? null : canonical(r.shown);
    const next = (current: number) =>
      edit && (several || absolute === null)
        ? applyRelative(edit, current)
        : (absolute ?? current);
    return previewTargets(targets, next, props.min, props.max);
  };

  /** Commit the typed text; false when it is refused (the field keeps it
   *  and says why). A draft whose value changed elsewhere is not committed
   *  over the incoming value unless the user chose to keep it (`force`). */
  const commitText = (raw: string = text, force = false): boolean => {
    if (readOnly) return true;
    if (conflict && !force) return false;
    setAmbiguous(null);
    if (raw.trim() === "" && dirty && props.onClear) {
      setError(null);
      setDirty(false);
      dropDraft();
      if (shownValue !== null) props.onClear();
      return true;
    }
    if (raw.trim() === "" || !dirty) {
      setText(display(shownValue));
      setError(null);
      setDirty(false);
      dropDraft();
      return true;
    }
    const r = read(raw);
    if (!r.ok) {
      setError(r.error);
      return false;
    }
    const preview = previewOf(r);
    if (preview?.invalid) {
      setError({
        kind: "range",
        value: preview.invalid.value / per,
        min: shownMin,
        max: shownMax,
      });
      return false;
    }
    setError(null);
    setDirty(false);
    dropDraft();
    // A relative entry over several objects (or a mixed selection): each
    // target its own value, in one write.
    const perTarget =
      r.relative !== null &&
      props.onCommitRelative !== undefined &&
      (r.shown === null || (targets !== undefined && targets.length > 1));
    if (perTarget && r.relative) {
      const edit = canonicalEdit(r.relative);
      props.onCommitRelative?.(edit, meta("type", edit));
      setText(display(shownValue));
      return true;
    }
    if (r.shown === null) {
      setText(display(shownValue));
      return true;
    }
    // Full precision: the shown digits never become the committed value.
    const v = r.shown;
    setText(display(v));
    const base = baseRef.current ?? shownValue;
    if (base !== null && Math.abs(v - base) < 1e-9) return true;
    baseRef.current = v;
    props.onChange?.(canonical(v));
    lastWriteRef.current = v;
    props.onCommit?.(canonical(v), meta("type", r.relative));
    return true;
  };

  /** Put the last valid value back into the field being edited ("Restore
   *  x", Escape keeps doing it and leaves). */
  const restore = () => {
    const raw = shownValue === null ? "" : fmt(shownValue);
    setText(raw);
    setAmbiguous(null);
    setError(null);
    setDirty(false);
    dropDraft();
    const el = inputRef.current;
    if (el) {
      el.value = raw;
      el.focus();
      el.select();
    }
  };

  /** Resolve a conflict with the draft: write it over the incoming value
   *  (one commit), and keep the focus in the field. */
  const keepDraft = () => {
    if (!commitText(text, true)) return;
    inputRef.current?.focus();
  };

  const stepBy = (
    e: { readonly shiftKey: boolean; readonly altKey: boolean },
    dir: 1 | -1,
  ) => {
    const scale = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    const delta = step * scale * dir;
    if (mixed || shownValue === null) {
      if (!props.onCommitRelative || !mixed) return;
      const edit = canonicalEdit({ op: "+", operand: delta, percent: false });
      props.onCommitRelative(edit, meta("step", edit));
      return;
    }
    // A step starts from the canonical value, never from the shown text
    // (editor ADR 1248, Direct Layout R03): the text is rounded, so a step
    // from it moved the stored width by the rounding too, and "8.268 in"
    // re-read in a comma locale was once 8268. Typed text not yet committed
    // is the base when there is some; a second press before the owner's
    // re-read steps on from the first.
    const typed = dirty ? read(text) : null;
    // Within a burst the next press steps on from the last one, whatever
    // the owner has re-read so far (its writes land one by one: a re-read
    // of the first step's value must not undo the second).
    const last = stepRef.current;
    const inBurst = burstRef.current !== null;
    const base =
      typed?.ok && typed.shown !== null
        ? typed.shown
        : last && (inBurst || last.from === value)
          ? last.to
          : shownValue;
    let next = base + delta;
    if (shownMin !== undefined) next = Math.max(shownMin, next);
    if (shownMax !== undefined) next = Math.min(shownMax, next);
    // Full precision: twelve significant digits drop the binary noise of
    // the addition and keep far more than any field shows.
    next = Number(next.toPrecision(12));
    stepRef.current = { from: value, to: next };
    lastWriteRef.current = next;
    setText(fmt(next));
    setDirty(false);
    setError(null);
    const stepMeta = meta("step");
    if (props.onStep) props.onStep(canonical(next) - canonical(base), stepMeta);
    else {
      props.onChange?.(canonical(next));
      props.onCommit?.(canonical(next), stepMeta);
    }
  };

  const steppable =
    !readOnly &&
    !disabled &&
    !!(
      props.onCommit ||
      props.onChange ||
      props.onStep ||
      props.onCommitRelative
    );

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // An input method composing text owns its keys: Enter completes the
    // composition, it does not commit (nor Escape restore, nor an arrow
    // step). Tool shortcuts stay out of it too.
    if (e.nativeEvent.isComposing || e.keyCode === 229) {
      e.stopPropagation();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      endBurst();
      if (commitText()) {
        settledRef.current = true;
        inputRef.current?.blur();
        props.onEditEnd?.();
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      endBurst();
      setText(display(shownValue));
      setAmbiguous(null);
      setError(null);
      setDirty(false);
      dropDraft();
      settledRef.current = true;
      inputRef.current?.blur();
      props.onEditEnd?.();
    } else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && steppable) {
      e.preventDefault();
      stepBy(e, e.key === "ArrowUp" ? 1 : -1);
    }
    // Tool shortcuts must not fire while typing in a field.
    keepFieldKeys(e);
  };

  /** Focus left the field (its input and its own controls: Restore, the
   *  relative toggle, the reset): settle the typed text. */
  const onFocusOut = (e: FocusEvent<HTMLElement>) => {
    const to = e.relatedTarget as Node | null;
    if (to && rootRef.current?.contains(to)) return;
    endBurst();
    if (settledRef.current) {
      settledRef.current = false;
      return;
    }
    if (readOnly) return;
    // Leaving a conflict keeps the draft and the incoming value both,
    // until the user keeps one.
    if (conflict) {
      props.onEditEnd?.();
      return;
    }
    if (!commitText()) {
      // Leaving with a refused value puts back what was there.
      setText(display(shownValue));
      setError(null);
      setDirty(false);
      dropDraft();
    }
    props.onEditEnd?.();
  };

  const kind =
    displayText != null && fieldState?.state !== "unavailable"
      ? "display"
      : fieldState && fieldState.state !== "mixed"
        ? fieldState.state
        : value !== null
          ? "value"
          : mixed
            ? "mixed"
            : unsetText != null
              ? "unset"
              : "none";
  const muted =
    readOnly ||
    (value === null && !mixed && unsetText == null) ||
    // On the bar and in a panel a value is a value: the mark beside it or
    // its label says when it is local.
    (variant === "inline" && (mixed || fieldState?.state === "inherited"));
  const errorText = error
    ? numericErrorText(strings, error, (n) => withUnit(n))
    : null;
  const boundTitle =
    typeof bound === "string"
      ? strings.t(INPUT.boundTo, { source: bound })
      : strings.t(INPUT.boundToData);
  const stateText = fieldState ? fieldStateText(strings, fieldState) : null;

  // The preview of what the typed text does (dirty text over targets), and
  // the hint for a signed absolute value where a change may have been
  // meant.
  const typedRead = dirty && !readOnly ? read(text) : null;
  const preview = typedRead ? previewOf(typedRead) : null;
  const signedHint =
    typedRead?.ok &&
    typedRead.relative === null &&
    typedRead.shown !== null &&
    !relativeMode &&
    !preview &&
    shownValue !== null &&
    (shownMin === undefined || shownMin < 0) &&
    /^\s*[+\-−]\s*[\d.,(]/.test(text)
      ? strings.t(INPUT.signedHint, {
          value: withUnit(typedRead.shown),
          example: `${/^\s*\+/.test(text) ? "+" : "-"}=${text.trim().replace(/^[+\-−]\s*/, "")}`,
        })
      : null;

  const valueText =
    displayText != null
      ? displayText
      : value === null
        ? mixed
          ? fieldState?.state === "mixed" && (fieldState.count ?? 0) > 1
            ? stateText!
            : strings.t(INPUT.mixed)
          : (unsetText ?? "")
        : withUnit(shownValue!);
  const describers: string[] = [];
  if (error) describers.push(errorId);
  if (stateText) describers.push(stateId);
  if (preview || signedHint) describers.push(previewId);
  // The saved value beside a draft (typed here, or held for this target
  // in another view), or the conflict: one of the two.
  // An ambiguous paste's two readings take the draft note's place; a
  // conflict outranks both.
  const offerReadings =
    ambiguous !== null && dirty && !errorText && conflict === null;
  const draftNote =
    !readOnly &&
    (dirty || sharedDraft !== null) &&
    !errorText &&
    !(preview || signedHint) &&
    !offerReadings;
  if (draftNote) describers.push(draftId);
  const describedBy = describers.length > 0 ? describers.join(" ") : undefined;

  const input = (
    <input
      {...props.inputAttributes}
      ref={inputRef}
      type="text"
      role="spinbutton"
      inputMode="decimal"
      value={text}
      disabled={disabled}
      readOnly={readOnly}
      placeholder={placeholder}
      aria-label={named["aria-label"] ?? props.title}
      aria-labelledby={named["aria-labelledby"]}
      aria-valuenow={shownValue === null ? undefined : shownValue}
      aria-valuemin={shownMin}
      aria-valuemax={shownMax}
      aria-valuetext={valueText || undefined}
      aria-readonly={readOnly || undefined}
      aria-invalid={error ? true : undefined}
      aria-describedby={describedBy}
      className={
        variant === "panel"
          ? "bg-transparent outline-none disabled:text-muted-foreground"
          : undefined
      }
      autoFocus={props.autoFocus}
      style={
        variant === "panel"
          ? {
              ...barInput,
              flex: "1 1 0",
              minWidth: 0,
              height: "100%",
              fontSize: PANEL_FONT,
              color: muted ? "var(--pg-muted-fg)" : undefined,
            }
          : {
              ...(variant === "bar"
                ? { ...barInput, width: `calc(${barWidth(text)}ch + 2px)` }
                : inlineInput),
              color: muted ? "var(--pg-muted-fg)" : "var(--pg-fg)",
            }
      }
      onFocus={(e) => {
        if (readOnly || disabled) return;
        // The number for editing, selected so typing REPLACES it. Written
        // to the element synchronously: the state update alone lands after
        // the browser placed the caret ("36" into "12 pt" made 1236).
        // Coming back from Restore or the relative toggle keeps the draft.
        const from = e.relatedTarget as Node | null;
        if (from && rootRef.current?.contains(from)) return;
        const raw = shownValue === null ? "" : fmt(shownValue);
        baseRef.current = shownValue;
        // Another view's draft is taken up: one draft, committed here or
        // there.
        const text = sharedDraft ?? raw;
        setText(text);
        setDirty(sharedDraft !== null);
        if (sharedDraft !== null) beginDraft();
        e.currentTarget.value = text;
        e.currentTarget.select();
      }}
      onPaste={() => {
        pastedRef.current = true;
      }}
      onChange={(e) => {
        setText(e.target.value);
        if (!dirty) beginDraft();
        setDirty(true);
        // A paste whose number reads two ways offers both; typing on
        // takes the offer away.
        const pasted = pastedRef.current;
        pastedRef.current = false;
        setAmbiguous(
          pasted && !relativeMode
            ? ambiguousReadings(e.target.value, decimal)
            : null,
        );
        props.onDraft?.(
          e.target.value,
          display(dirty ? draftFrom : shownValue),
        );
        endBurst();
        // Typed text is the next step's base, not the last step.
        stepRef.current = null;
        if (error) setError(null);
        // Live update when the partial text already reads as a value.
        if (e.target.value.trim() === "" && props.onClear) props.onClear();
        else if (props.onChange) {
          const r = read(e.target.value);
          if (r.ok && r.shown !== null) {
            const shown = r.shown;
            props.onChange(canonical(shown));
            setEchoes((was) => [...was, shown]);
          }
        }
      }}
      onKeyDown={onKeyDown}
    />
  );

  // The bar draws its labels over the fields: there the steppers take the
  // drag (BarSteppers).
  const handle = (variant === "bar" ? label : icon || label) && (
    <span
      ref={scrubbable ? scrub.bind : undefined}
      data-scrub-handle=""
      className={variant === "panel" ? "select-none rounded-[3px]" : undefined}
      aria-hidden="true"
      data-pressed={scrub.isScrubbing ? "" : undefined}
      // The handle is the field's label: a click that did not drag puts
      // the focus in the field, its value selected for typing.
      onClick={() => {
        if (scrubMovedRef.current) {
          scrubMovedRef.current = false;
          return;
        }
        const el = inputRef.current;
        if (!el || disabled) return;
        el.focus();
        el.select();
      }}
      title={scrubbable ? strings.t(INPUT.dragToAdjust) : undefined}
      style={{
        ...(variant === "inline" ? {} : barLabel),
        ...(variant === "panel" ? panelHandle : {}),
        touchAction: "none",
        cursor: scrubbable ? "ew-resize" : "default",
        // Pressed while it scrubs: a solid target.
        ...(scrub.isScrubbing ? pressedHandle : {}),
      }}
    >
      {icon ? <Icon name={icon} size={13} /> : label}
    </span>
  );

  const badge = bound ? (
    <span
      data-badge="bound"
      title={boundTitle}
      className="inline-flex items-center pl-[5px]"
      style={{ color: "var(--pg-primary)" }}
    >
      <Icon name="ui-database" size={10} />
    </span>
  ) : null;

  // The state's mark beside the value, and its words for assistive
  // technology (the field's description).
  const stateMark =
    fieldState && stateText ? (
      <>
        {fieldState.state === "locked" ? (
          <span
            data-badge="locked"
            title={stateText}
            className="inline-flex items-center px-[4px]"
            style={{ color: "var(--pg-muted-fg)" }}
            aria-hidden="true"
          >
            <Icon name="ui-lock" size={10} />
          </span>
        ) : fieldState.state === "local" && variant === "bar" ? null /* the
          bar says it in the field's label row */ : fieldState.state ===
          "local" ? (
          <span
            data-badge="local"
            title={stateText}
            className="inline-flex items-center px-[3px]"
            style={{ color: "var(--pg-primary)" }}
            aria-hidden="true"
          >
            <Icon name="ui-dot" size={10} />
          </span>
        ) : fieldState.state === "bound" && !bound ? (
          <span
            data-badge="bound"
            title={stateText}
            className="inline-flex items-center pl-[5px]"
            style={{ color: "var(--pg-primary)" }}
            aria-hidden="true"
          >
            <Icon name="ui-database" size={10} />
          </span>
        ) : fieldState.state === "mixed" && (fieldState.count ?? 0) > 1 ? (
          // Mixed, and over how many values (Direct Layout ch32 "Mixed").
          <span
            data-badge="mixed"
            title={stateText}
            className="inline-flex items-center px-[4px] text-[10px]"
            style={{
              color: "var(--pg-muted-fg)",
              fontVariantNumeric: "tabular-nums",
            }}
            aria-hidden="true"
          >
            {fieldState.count}
          </span>
        ) : null}
        <span id={stateId} className="sr-only" data-field-state-text="">
          {stateText}
        </span>
      </>
    ) : null;
  const reveal =
    (fieldState?.state === "inherited" || fieldState?.state === "bound") &&
    // The bar's group has a way to its panel, and the panel's field this.
    variant !== "bar" &&
    fieldState.reveal ? (
      // The definition the value comes from, shown without applying it.
      <button
        type="button"
        data-field-reveal=""
        aria-label={strings.t(FIELD_STATE.reveal, {
          source: fieldState.source,
        })}
        title={strings.t(FIELD_STATE.reveal, {
          source: fieldState.source,
        })}
        className={`inline-flex items-center px-[4px] bg-transparent${
          variant === "panel"
            ? " opacity-0 group-hover/field:opacity-100 group-focus-within/field:opacity-100 [@media(pointer:coarse)]:opacity-100"
            : ""
        }`}
        style={{ color: "var(--pg-link)", border: "none" }}
        onMouseDown={(e) => e.preventDefault()}
        onClick={fieldState.reveal}
      >
        <Icon name="ui-detail" size={11} />
      </button>
    ) : null;
  const reset =
    fieldState?.state === "local" && props.onReset && !readOnly ? (
      <button
        type="button"
        data-numeric-reset=""
        aria-label={
          fieldState.inherited !== undefined
            ? strings.t(FIELD_STATE.resetTo, { value: fieldState.inherited })
            : strings.t(FIELD_STATE.reset)
        }
        title={
          fieldState.inherited !== undefined
            ? strings.t(FIELD_STATE.resetTo, { value: fieldState.inherited })
            : strings.t(FIELD_STATE.reset)
        }
        disabled={disabled}
        className="inline-flex items-center px-[4px] bg-transparent"
        style={{ color: "var(--pg-muted-fg)", border: "none" }}
        onClick={() => props.onReset?.()}
      >
        <Icon name="ui-return" size={11} />
      </button>
    ) : null;
  const toggle = offersRelative ? (
    <button
      type="button"
      data-numeric-relative-toggle=""
      aria-pressed={relativeMode}
      aria-label={strings.t(INPUT.relativeEntry)}
      title={
        relativeMode
          ? strings.t(INPUT.relativeEntryOn)
          : strings.t(INPUT.relativeEntry)
      }
      disabled={disabled}
      className="inline-flex items-center px-[5px] bg-transparent text-[11px]"
      style={{
        border: "none",
        color: relativeMode ? "var(--pg-primary)" : "var(--pg-muted-fg)",
        fontFamily: "var(--font-mono)",
      }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        setRelativeMode(!relativeMode);
        inputRef.current?.focus();
      }}
    >
      Δ
    </button>
  ) : null;

  const floating: CSSProperties = {
    position: "absolute",
    top: "100%",
    left: 0,
    zIndex: 20,
    marginTop: 2,
    padding: "2px 6px",
    borderRadius: "var(--radius-sm)",
    background: "var(--pg-bg)",
  };
  const message = errorText ? (
    <span
      data-numeric-message=""
      className="text-[10.5px] inline-flex items-center gap-2"
      style={{
        ...floating,
        whiteSpace: "nowrap",
        border: "1px solid var(--status-error)",
        color: "var(--status-error)",
      }}
    >
      <span id={errorId} role="alert" data-numeric-error={error?.kind}>
        {errorText}
      </span>
      {shownValue !== null && !mixed ? (
        <button
          type="button"
          data-numeric-restore=""
          className="underline bg-transparent"
          style={{ border: "none", color: "var(--pg-fg)", padding: 0 }}
          // The field keeps focus: the draft is replaced, not left.
          onMouseDown={(e) => e.preventDefault()}
          onClick={restore}
        >
          {strings.t(INPUT.restore, { value: withUnit(shownValue) })}
        </button>
      ) : null}
    </span>
  ) : null;

  /** Commit one reading of an ambiguous paste; the field keeps focus. */
  const choose = (reading: string) => {
    setText(reading);
    commitText(reading);
  };
  const readingText = (reading: string) => {
    const r = read(reading);
    return r.ok && r.shown !== null ? withUnit(r.shown) : reading;
  };
  const readings =
    ambiguous && offerReadings ? (
      <span
        data-numeric-paste-readings=""
        role="group"
        aria-label={strings.t(INPUT.pasteReading)}
        className="text-[10.5px] inline-flex items-center gap-2"
        style={{
          ...floating,
          whiteSpace: "nowrap",
          border: "1px solid var(--pg-border)",
          color: "var(--pg-fg)",
        }}
      >
        <span>{strings.t(INPUT.pasteReading)}</span>
        {(["decimal", "grouped"] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            data-numeric-paste-reading={kind}
            // Enter takes the decimal reading.
            aria-pressed={kind === "decimal"}
            className="underline bg-transparent"
            style={{
              border: "none",
              padding: 0,
              color: "var(--pg-fg)",
              fontWeight: kind === "decimal" ? 600 : undefined,
            }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(ambiguous[kind])}
          >
            {readingText(ambiguous[kind])}
          </button>
        ))}
      </span>
    ) : null;

  // A draft's note: the saved value it began from, with Enter and Escape;
  // or, when the value changed elsewhere meanwhile, the original, the
  // incoming value and the draft, with the two ways out.
  const typedShown = typedRead?.ok ? typedRead.shown : null;
  const shownOrNone = (v: number | null) =>
    v === null ? (mixed ? strings.t(INPUT.mixed) : "—") : withUnit(v);
  const draftBox = !draftNote ? null : conflict ? (
    <span
      id={draftId}
      data-numeric-conflict=""
      className="text-[10.5px]"
      style={{
        ...floating,
        display: "block",
        minWidth: "100%",
        whiteSpace: "nowrap",
        border: "1px solid var(--status-warning, var(--pg-border))",
        color: "var(--pg-fg)",
      }}
    >
      <span role="alert" style={{ display: "block", fontWeight: 600 }}>
        {strings.t(INPUT.conflict)}
      </span>
      <span data-numeric-conflict-original="" style={{ display: "block" }}>
        {strings.t(INPUT.conflictOriginal, {
          value: shownOrNone(conflict.original),
        })}
      </span>
      <span data-numeric-conflict-incoming="" style={{ display: "block" }}>
        {strings.t(INPUT.conflictIncoming, {
          value: shownOrNone(conflict.incoming),
        })}
      </span>
      <span data-numeric-conflict-draft="" style={{ display: "block" }}>
        {strings.t(INPUT.conflictDraft, { value: text.trim() })}
      </span>
      <span style={{ display: "flex", gap: 10, marginTop: 2 }}>
        <button
          type="button"
          data-numeric-keep-draft=""
          className="underline bg-transparent"
          style={{ border: "none", color: "var(--pg-fg)", padding: 0 }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={keepDraft}
        >
          {strings.t(INPUT.keepDraft, {
            value: typedShown === null ? text.trim() : withUnit(typedShown),
          })}
        </button>
        <button
          type="button"
          data-numeric-take-incoming=""
          className="underline bg-transparent"
          style={{ border: "none", color: "var(--pg-fg)", padding: 0 }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={restore}
        >
          {strings.t(INPUT.takeIncoming, {
            value: shownOrNone(conflict.incoming),
          })}
        </button>
      </span>
    </span>
  ) : (
    <span
      id={draftId}
      data-numeric-saved=""
      className="text-[10.5px]"
      style={{
        ...floating,
        whiteSpace: "nowrap",
        border: "1px solid var(--pg-border)",
        color: "var(--pg-muted-fg)",
      }}
    >
      {strings.t(INPUT.savedDraft, {
        value: shownOrNone(dirty ? draftFrom : shownValue),
      })}
    </span>
  );

  const previewBox =
    !errorText && !readings && (preview || signedHint) ? (
      <span
        id={previewId}
        data-numeric-preview=""
        className="text-[10.5px]"
        style={{
          ...floating,
          display: "block",
          minWidth: "100%",
          whiteSpace: "nowrap",
          border: "1px solid var(--pg-border)",
          color: "var(--pg-fg)",
        }}
      >
        {signedHint ? (
          <span data-numeric-signed-hint="">{signedHint}</span>
        ) : preview ? (
          <>
            <span data-numeric-preview-count={preview.changes}>
              {preview.changes > 0
                ? strings.t(INPUT.previewChange, { count: preview.changes })
                : strings.t(INPUT.previewNone)}
            </span>
            {preview.rows.map((row) => (
              <span
                key={row.id}
                data-numeric-preview-row={row.id}
                style={{ display: "block" }}
              >
                {row.name} ·{" "}
                {row.before === null ? "—" : withUnit(row.before / per)} →{" "}
                {row.after === null ? "—" : withUnit(row.after / per)}
              </span>
            ))}
            {preview.skipped.length > 0 ? (
              <span
                data-numeric-preview-skipped=""
                style={{ display: "block" }}
              >
                {strings.t(INPUT.previewSkipped, {
                  names: preview.skipped.map((t) => t.name).join(", "),
                })}
              </span>
            ) : null}
            {preview.invalid ? (
              <span
                data-numeric-preview-invalid=""
                style={{ display: "block", color: "var(--status-error)" }}
              >
                {strings.t(INPUT.previewInvalid, {
                  name: preview.invalid.name,
                  value: withUnit(preview.invalid.value / per),
                })}
              </span>
            ) : null}
          </>
        ) : null}
      </span>
    ) : null;

  const rootData = {
    "data-numeric-field": variant,
    "data-field-state": kind,
    "data-mixed":
      mixed || (value === null && displayText == null && unsetText == null)
        ? ""
        : undefined,
    "data-invalid": error ? "" : undefined,
    // A draft (typed text not yet committed, or a refused entry) is the
    // field's: the first Escape restores it, and the popover or dialog
    // around the field stays open (the editor's Escape guard reads this).
    "data-field-draft": dirty || error ? "" : undefined,
    // The value changed elsewhere under the draft (original, incoming and
    // draft are shown; the user keeps one).
    "data-field-conflict": conflict ? "" : undefined,
    // Showing the draft another view of this property holds.
    "data-draft-elsewhere": sharedDraft !== null && !dirty ? "" : undefined,
    "data-bound": bound || fieldState?.state === "bound" ? "" : undefined,
    "data-scrubbing": scrub.isScrubbing ? "" : undefined,
    "data-relative": relativeMode ? "" : undefined,
    "data-disabled": disabled || undefined,
    ...props.dataAttributes,
  };
  const rootTitle = props.title ?? stateText ?? undefined;

  const live = scrub.isScrubbing ? (
    <>
      <span className="sr-only" aria-live="polite">
        {strings.t(INPUT.scrubbing, { value: fmt(scrub.value) })}
      </span>
      {scrubFrom !== null ? (
        // The change beside the handle, in a layer of its own: the row
        // keeps its layout while the scrub runs.
        <span
          data-scrub-readout=""
          aria-hidden="true"
          className="text-[10.5px]"
          style={scrubReadout}
        >
          {strings.t(INPUT.scrubChange, {
            from: withUnit(scrubFrom),
            to: withUnit(scrub.value),
            delta: signedWithUnit(scrub.value - scrubFrom),
          })}
        </span>
      ) : null}
    </>
  ) : null;

  if (variant === "inline") {
    return (
      <span
        {...rootData}
        ref={(el) => {
          rootRef.current = el;
        }}
        title={rootTitle}
        className={`relative inline-flex items-baseline gap-[2px] ${className}`}
        style={props.style}
        onBlur={onFocusOut}
      >
        {badge}
        {stateMark}
        {reveal}
        {input}
        {showUnit && unitText ? (
          <span
            className="text-[10px]"
            style={{ color: "var(--pg-muted-fg)" }}
            data-numeric-unit
          >
            {unitText}
          </span>
        ) : null}
        {reset}
        {message}
        {readings}
        {previewBox}
        {draftBox}
        {live}
      </span>
    );
  }

  if (variant === "bar") {
    return (
      <label
        title={rootTitle}
        {...rootData}
        ref={(el) => {
          rootRef.current = el;
        }}
        style={{
          ...barBox,
          // One shorthand: React clears a longhand beside it.
          border: `1px solid var(${error ? "--status-error" : "--pg-field-outline"})`,
          minWidth: props.length ? 108 : 88,
          position: "relative",
          // Nothing to read is said in the muted text colour (4.5:1 in every
          // theme), never by fading the field.
          ...(value === null && !placeholder && !mixed
            ? { color: "var(--pg-muted-fg)" }
            : {}),
          ...props.style,
        }}
        onBlur={onFocusOut}
      >
        {handle}
        {badge}
        {stateMark}
        {input}
        {showUnit && unitText ? (
          <span style={barUnit} data-numeric-unit>
            {unitText}
          </span>
        ) : null}
        {toggle}
        {reset}
        <span style={barSpring} />
        {steppable ? (
          <BarSteppers
            onPress={(e, dir) => {
              // The click that ends a scrub that moved steps nothing.
              if (scrubMovedRef.current) scrubMovedRef.current = false;
              else stepBy(e, dir);
            }}
            scrub={scrubbable && !handle ? scrub.bind : undefined}
            scrubbing={scrub.isScrubbing}
            title={scrubbable ? strings.t(INPUT.dragToAdjust) : undefined}
          />
        ) : null}
        {message}
        {readings}
        {previewBox}
        {draftBox}
        {live}
      </label>
    );
  }

  return (
    <div
      {...rootData}
      ref={(el) => {
        rootRef.current = el;
      }}
      title={rootTitle}
      className={`group/field min-w-0 max-w-full ${className}`}
      style={{
        ...barBox,
        ...panelBox,
        border: `1px solid var(${error ? "--status-error" : "--pg-field-outline"})`,
        ...props.style,
      }}
      onBlur={onFocusOut}
    >
      {handle}
      {badge}
      {stateMark}
      {prefix && (
        <span
          className="inline-flex items-center select-none whitespace-nowrap"
          style={{ ...barLabel, fontSize: PANEL_FONT }}
          aria-hidden="true"
        >
          {prefix}
        </span>
      )}
      <span style={panelRow}>
        <span
          style={{
            ...panelValue,
            flexBasis: `calc(${barWidth(text)}ch + ${
              [reveal, toggle, reset].filter(Boolean).length * 19
            }px)`,
          }}
        >
          {input}
          {reveal}
          {toggle}
          {reset}
        </span>
        {steppable ? (
          <BarSteppers
            onPress={(e, dir) => {
              // The click that ends a scrub that moved steps nothing.
              if (scrubMovedRef.current) scrubMovedRef.current = false;
              else stepBy(e, dir);
            }}
            scrub={scrubbable && !handle ? scrub.bind : undefined}
            scrubbing={scrub.isScrubbing}
            title={scrubbable ? strings.t(INPUT.dragToAdjust) : undefined}
          />
        ) : null}
      </span>
      {message}
      {readings}
      {previewBox}
      {draftBox}
      {live}
    </div>
  );
}

/** The steppers at a field's end, for the pointer alone (the keys are
 *  the named way, so these say nothing to assistive technology): a press
 *  steps, as ↑ and ↓ do, and a drag scrubs. The focus stays where it is. */
function BarSteppers({
  onPress,
  scrub,
  scrubbing,
  title,
}: {
  onPress: (
    e: { readonly shiftKey: boolean; readonly altKey: boolean },
    dir: 1 | -1,
  ) => void;
  scrub: ((el: HTMLElement | null) => void) | undefined;
  scrubbing: boolean;
  title: string | undefined;
}) {
  return (
    <span
      aria-hidden="true"
      ref={scrub}
      data-scrub-handle={scrub ? "" : undefined}
      data-pressed={scrubbing ? "" : undefined}
      data-numeric-steppers=""
      title={title}
      style={{
        ...barSteppers,
        ...(scrub ? { touchAction: "none", cursor: "ew-resize" } : {}),
        ...(scrubbing ? pressedHandle : {}),
      }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        // The field is a label: without this the click would focus its input.
        e.preventDefault();
        const part = (e.target as Element).closest("[data-numeric-step]");
        if (part)
          onPress(e, part.getAttribute("data-numeric-step") === "up" ? 1 : -1);
      }}
    >
      {(["up", "down"] as const).map((dir) => (
        <span key={dir} data-numeric-step={dir} style={barStepper}>
          <Icon
            name={dir === "up" ? "ui-chevron-up" : "ui-chevron-down"}
            size={9}
          />
        </span>
      ))}
    </span>
  );
}

/** How wide a field's text is, in figures (`ch`): a separator is
 *  about half of one. At least two, at most fourteen. */
function barWidth(text: string): number {
  let w = 0;
  for (const c of text) w += /[.,'’ \u00a0\u202f]/.test(c) ? 0.5 : 1;
  return Math.min(14, Math.max(2, w));
}

// A scrub's handle while it is pressed.
const pressedHandle: CSSProperties = {
  background: "var(--pg-tool-active)",
  color: "var(--pg-tool-active-fg)",
};

// The scrub's change, above the field and out of its layout.
const scrubReadout: CSSProperties = {
  position: "absolute",
  bottom: "100%",
  left: 0,
  zIndex: 21,
  marginBottom: 2,
  padding: "1px 6px",
  borderRadius: "var(--radius-sm)",
  whiteSpace: "nowrap",
  pointerEvents: "none",
  background: "var(--pg-fg)",
  color: "var(--pg-bg)",
};

// The field's geometry (Direct Layout §04), the control bar's
// (`variant="bar"`) and a panel's: the number and its unit together at the
// start, the steppers at the end.
const barBox: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 3,
  boxSizing: "border-box",
  height: "var(--bar-control-h, var(--density-control-h, 32px))",
  padding: "0 4px 0 8px",
  borderRadius: "var(--density-field-radius, 4px)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  flexShrink: 0,
  cursor: "text",
};

const barLabel: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  fontSize: 13,
  color: "var(--pg-text-secondary)",
  whiteSpace: "nowrap",
};

const barInput: CSSProperties = {
  flex: "0 1 auto",
  minWidth: "2ch",
  border: "none",
  outline: "none",
  background: "transparent",
  fontFamily: "var(--font-value, var(--font-sans))",
  fontVariantNumeric: "tabular-nums",
  fontSize: 14,
  fontWeight: 500,
  lineHeight: "18px",
  textAlign: "start",
  padding: 0,
};

const barSpring: CSSProperties = { flex: "1 1 0" };

const barSteppers: CSSProperties = {
  display: "inline-flex",
  flexDirection: "column",
  flexShrink: 0,
  alignSelf: "stretch",
  color: "var(--pg-text-secondary)",
  cursor: "pointer",
};

const barStepper: CSSProperties = {
  display: "inline-flex",
  flex: 1,
  alignItems: "center",
  justifyContent: "center",
  width: 16,
};

// What a panel's field has of its own: it takes its row's width, and its
// text is the dock's.
const PANEL_FONT = "var(--dock-text, 13px)";

const panelBox: CSSProperties = {
  position: "relative",
  height: "var(--density-control-h, 32px)",
  flexShrink: 1,
};

// One line of the number (with its own buttons) and the steppers, which
// wrap out of sight where both do not fit: a narrow field keeps its number.
const panelRow: CSSProperties = {
  display: "flex",
  fontSize: PANEL_FONT,
  fontVariantNumeric: "tabular-nums",
  flex: "1 1 0",
  flexWrap: "wrap",
  alignItems: "center",
  minWidth: 0,
  height: "100%",
  overflow: "hidden",
};

const panelValue: CSSProperties = {
  display: "flex",
  flexGrow: 1,
  flexShrink: 1,
  alignItems: "center",
  minWidth: 0,
  height: "100%",
};

/** The label or glyph before a panel field's number. */
const panelHandle: CSSProperties = {
  height: "100%",
  paddingInline: "0 4px",
};

const inlineInput: CSSProperties = {
  width: 50,
  textAlign: "right",
  borderRadius: 5,
  border: "1px solid var(--pg-primary)",
  background: "var(--pg-bg)",
  outline: "none",
  padding: "1px 4px",
  fontFamily: "var(--font-mono)",
  fontSize: 12,
};

const barUnit: CSSProperties = {
  fontSize: 14,
  fontWeight: 500,
  color: "inherit",
};
