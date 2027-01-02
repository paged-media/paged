/*
 * This file is part of paged (https://paged.media).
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

// Host-provided panel WIDGETS (paged.web W-04, paged.draw-adjacent).
//
// Some panel controls are heavier than a styled <input> and must be
// owned by the HOST, not bundled per plugin: the host controls the
// dependency (one code editor across every scripting-adjacent plugin),
// guarantees a consistent look, and can swap the implementation
// without touching a bundle. The first such widget is `codeEditor`
// (a line-numbered, syntax-highlighted, diagnostics-gutter source
// editor — the source panel's HTML/CSS lanes).
//
// Type-only, like the rest of plugin-api: the WIDGET COMPONENT itself
// is a value the host injects at `loadBundle` time and reaches the
// bundle through `host.widgets`. A bundle imports only the PROPS types
// from here; if the host provides no widget surface, `host.widgets`
// degrades to a plain-textarea fallback (probe with
// `host.supports("widgets.codeEditor@1")`).

import type { ComponentType, ReactNode } from "react";

import type { Address, PropertyPathName, Selector } from "./object-model.js";
import type {
  PropertyFieldOption,
  PropertyFieldStyle,
  PropertyListPresentation,
  PropertySubField,
} from "./panel-schema.js";

/** Languages the host code editor highlights. `text` = no
 *  highlighting (line numbers + gutter only). Additive: a host MAY
 *  accept more, but only these are contract-guaranteed. */
export type CodeEditorLanguage = "html" | "css" | "text";

/** A per-line marker rendered in the editor's diagnostics gutter and,
 *  where the host supports it, as an inline squiggle. Structurally a
 *  subset of `Diagnostic` (host.ts) — `line` is 1-based. */
export interface CodeEditorDiagnostic {
  severity: "error" | "warning" | "info";
  message: string;
  /** 1-based line the marker attaches to. Out-of-range = clamped. */
  line: number;
  /** 1-based column where the problem starts on `line`, when the source
   *  knows it: activating the diagnostic selects from there. Absent, it
   *  selects the line's text. */
  column?: number;
  /** How many characters from `column` the problem spans (default 1). */
  length?: number;
}

/**
 * Props the host code-editor widget accepts. Controlled: the bundle
 * owns `value` and applies `onChange`. The widget never mutates the
 * document — it is a pure text surface (the panel persists through
 * `host.document`/`host.storage` as it already does for a textarea).
 */
export interface CodeEditorProps {
  value: string;
  onChange(next: string): void;
  /** Syntax-highlight language; default `"text"`. */
  language?: CodeEditorLanguage;
  /** Per-line markers (squiggles + gutter dots). */
  diagnostics?: readonly CodeEditorDiagnostic[];
  /** Non-editable view (still highlighted + line-numbered). */
  readOnly?: boolean;
  /** Min editor height in CSS px (the widget grows with content). */
  minHeight?: number;
  /** Take the height of what it stands in, which `minHeight` then does not
   *  set: an editor that is its panel. */
  fill?: boolean;
  /** Shown while the text is empty. */
  placeholder?: string;
  /** Accessible label / test hook passthrough (`data-*` is host'd). */
  ariaLabel?: string;
}

/**
 * The widget catalog the host injects. Members are React component
 * TYPES (the knowingly-non-clonable exit, same class as panel
 * components): they live in the host's UI package and
 * are handed to in-process bundles. Across the future isolate boundary
 * a widget is addressed by a serializable descriptor instead; that is
 * a second `WidgetSurface` implementation, not a contract change.
 */
export interface WidgetSurface {
  /** The line-numbered, syntax-highlighting, diagnostics-gutter source
   *  editor. Always present: a plain-textarea fallback stands in when
   *  the host app injects no real widget catalog. */
  readonly CodeEditor: ComponentType<CodeEditorProps>;
  /** The host's colour picker (the same mixer the host's own colour UI
   *  uses). It edits a value the BUNDLE owns — it never writes the
   *  document or adds a swatch. Always present: an
   *  `<input type="color">` fallback stands in when the host injects
   *  none (probe `host.supports("widgets.colorPicker@1")`). */
  readonly ColorPicker: ComponentType<ColorPickerProps>;
  /** ADR 323 — the host's ONE schema-driven property field, for bundles
   *  that render their own React panel: the same field a schema panel's
   *  `{ field: "property" }` row renders (widget from the schema row,
   *  reads/writes through `host.objects`, one undo step per commit, "Bind
   *  to data…" and the bound badge). OPTIONAL: absent on a host without
   *  an object-model UI — probe the member (or
   *  `host.supports("widgets.propertyField@1")`) and keep your own control
   *  as the fallback. */
  readonly PropertyField?: ComponentType<PropertyFieldProps>;
  /** The host's ONE NUMERIC FIELD (editor ADR on the one numeric field;
   *  the interaction spec's UXI-PNL-002): the field every host panel types
   *  numbers into, so a plugin's numbers behave as the host's do. Units
   *  and expressions ("10 mm + 2 pt", "+=5", "*110%"), the UI locale's
   *  decimal comma, "Mixed" for a mixed selection (never 0), an inline
   *  message for a refused value (invalid, out of range, a unit the field
   *  cannot take), Enter / blur commits and Escape restores, a scrub of the
   *  label previews live and commits ONCE on release (one undo step), and
   *  the bound badge. It edits a value the BUNDLE owns: the bundle writes
   *  the committed value through its own door. Always present: a plain
   *  decimal text field stands in when the host injects none (probe
   *  `host.supports("widgets.numericField@1")`). */
  readonly NumericField: ComponentType<NumericFieldProps>;
  /** The host's checkbox (Direct Layout 11.07): on, off or Mixed, said in
   *  words; one press from Mixed sets on; the whole label is the hit
   *  target; "Show differences" lists each target's own value. It edits a
   *  value the BUNDLE owns. Always present: a native checkbox stands in
   *  when the host injects none (probe `host.supports("widgets.checkbox@1")`). */
  readonly Checkbox: ComponentType<CheckboxProps>;
  /** The host's choice of one from a short list (Direct Layout 11.05): a
   *  native select with readable labels, the identifier kept in each
   *  option's details, "Mixed" where the targets disagree, and a value
   *  that is none of the options shown as itself until another is chosen
   *  (never snapped to the first option). Always present: a plain native
   *  select stands in when the host injects none (probe
   *  `host.supports("widgets.select@1")`). */
  readonly Select: ComponentType<SelectProps>;
  /** The host's slider paired with its number (Direct Layout 11.20): one
   *  draft both show, a drag previewed under one coalesce key and
   *  committed once on release, a typed number committed once, Escape
   *  during a drag puts the value back. Always present: a plain range
   *  input that commits when it is let go stands in when the host injects
   *  none (probe `host.supports("widgets.slider@1")`). */
  readonly Slider: ComponentType<SliderProps>;
  /** ADR 323 — the field CHROME without a widget, around a control the
   *  bundle keeps on purpose (a curve editor, a gradient strip): the
   *  host's verdict hooks, "Bind to data…" on right-click and the badges.
   *  The bundle's control still writes through its own door; the frame
   *  only names the object property it edits. OPTIONAL like
   *  `PropertyField`. */
  readonly PropertyFrame?: ComponentType<PropertyFrameProps>;
}

/** Which object(s) a React property field edits: the selection (scoped to
 *  `kind` when given), a selector, or explicit addresses. (A schema row
 *  can also name a published binding; a React panel has its state at hand
 *  and passes the addresses.) */
export type PropertyFieldTarget =
  "selection" | Selector | { addresses: readonly Address[] };

/** Props of {@link WidgetSurface.PropertyField}. */
export interface PropertyFieldProps {
  address: PropertyFieldTarget;
  path: PropertyPathName;
  /** Qualified kind (`plugin:<id>/<kind>`) — see `PanelSchemaPropertyRow.kind`. */
  kind?: string;
  label?: string;
  style?: PropertyFieldStyle;
  options?: readonly PropertyFieldOption[];
  bindable?: boolean;
  disabled?: boolean;
  /** A struct-typed path: the fields shown (see
   *  `PanelSchemaPropertyRow.fields`). Needs
   *  `host.supports("widgets.propertyField.values@1")`. */
  fields?: readonly (string | PropertySubField)[];
  /** A list-typed path: item presentation and the offered edits (see
   *  `PanelSchemaPropertyRow.items`). Needs
   *  `host.supports("widgets.propertyField.values@1")`. */
  items?: PropertyListPresentation;
  /** Leaf chrome passthrough (placeholder, prefix, suffix, icon, …). */
  props?: Record<string, unknown>;
}

/** Props of {@link WidgetSurface.PropertyFrame}. */
export interface PropertyFrameProps {
  address: PropertyFieldTarget;
  path: PropertyPathName;
  kind?: string;
  bindable?: boolean;
  children: ReactNode;
}

/** A relative entry typed over a value ("+=5 mm", "*110%"): apply it to
 *  each target's own value. `operand` is in the field's value unit (points
 *  for an added length); `percent` marks "+=10%" (a tenth of the value). */
export interface NumericRelativeEdit {
  op: "+" | "-" | "*" | "/";
  operand: number;
  percent: boolean;
}

/** What produced a value {@link WidgetSurface.NumericField} hands over. */
export interface NumericFieldCommit {
  /** `type`: Enter or blur; `scrub`: a scrub's preview or release; `step`:
   *  an arrow key. */
  source: "type" | "scrub" | "step";
  /** Shared by every preview and the commit of ONE scrub: write them as
   *  one undo step (the bundle's own grouping; null outside a scrub). */
  coalesceKey: string | null;
  /** The relative entry typed, when there was one. */
  relative: NumericRelativeEdit | null;
}

/** How a field's value stands beside the value (Direct Layout §3, field
 *  semantics): `inherited` from `source` (a style, a default), a `local`
 *  override (of `inherited` from `source`, when known), `bound` to data
 *  (`source`, the current `record`), `unavailable` and why (not the same as
 *  mixed or locked), `locked` and by what (`owner`), or `mixed` over
 *  `count` targets. The host says it in words beside the value; `locked`
 *  and `unavailable` take no edit. */
export type FieldValueState =
  | { state: "inherited"; source: string }
  | { state: "local"; inherited?: string; source?: string }
  | { state: "bound"; source: string; record?: string }
  | { state: "unavailable"; reason: string }
  | { state: "locked"; owner: string }
  | { state: "mixed"; count?: number };

/** Props of {@link WidgetSurface.NumericField}. */
export interface NumericFieldProps {
  /** The value: in points for a `length` field, else in the field's own
   *  unit. Null: no value (unset, mixed, nothing to read). */
  value: number | null;
  /** The targets disagree: the field reads "Mixed". */
  mixed?: boolean;
  /** A length: shown in the document's unit (or `unit`), committed in
   *  points. */
  length?: boolean;
  /** A length field's display unit. */
  unit?: "pt" | "pc" | "px" | "mm" | "cm" | "in";
  /** A non-length field's suffix ("%", "°"), shown and accepted. */
  suffix?: string;
  /** Bounds, in the value's unit. A typed value outside them is refused
   *  with a message; a scrub clamps. */
  min?: number;
  max?: number;
  /** Shown units per scrubbed pixel and per arrow key. Default 1. */
  step?: number;
  /** Decimal places shown. */
  precision?: number;
  /** Text on the scrub handle ("W", "Radius"); without it the field does
   *  not scrub. */
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  /** The value comes from data: `true`, or the source's name. */
  bound?: boolean | string;
  /** The value's standing, said beside it (inherited, a local override,
   *  bound, unavailable, locked, mixed). `locked` and `unavailable` make
   *  the field read-only. */
  state?: FieldValueState;
  /** Reset a `local` override: the field offers it beside the state. The
   *  bundle removes the override (it does not write a copy of the
   *  inherited value). */
  onReset?(): void;
  /** A committed value: Enter, blur, a scrub's release, an arrow step. */
  onCommit?(value: number, commit: NumericFieldCommit): void;
  /** A live value while scrubbing (the commit that follows closes it). */
  onPreview?(value: number, commit: NumericFieldCommit): void;
  /** A scrub that previewed ended without a new value: put back what was
   *  there. */
  onCancelPreview?(commit: NumericFieldCommit): void;
  /** A relative entry over a mixed value: apply it per target. */
  onCommitRelative?(
    edit: NumericRelativeEdit,
    commit: NumericFieldCommit,
  ): void;
  /** A field that may be empty: committing empty text over a value calls
   *  this, and the bundle shows the value as null (a scale left blank, which
   *  keeps its action unavailable). Without it, empty text restores the
   *  value. */
  onClear?(): void;
  ariaLabel?: string;
}

/** One target's own value in {@link CheckboxProps.differences}. */
export interface CheckboxDifference {
  /** The target's name ("Lead", "Object 2"). */
  name: string;
  checked: boolean;
}

/** Props of {@link WidgetSurface.Checkbox}. */
export interface CheckboxProps {
  /** On, off, or `"mixed"`: the targets disagree. */
  checked: boolean | "mixed";
  /** The new value: from Mixed, `true`. */
  onChange?(next: boolean): void;
  /** The words beside the box; pressing them presses the box. */
  label: string;
  /** A line under the label. */
  description?: string;
  disabled?: boolean;
  /** Each target's own value, listed by "Show differences" while mixed. */
  differences?: readonly CheckboxDifference[];
}

/** One choice of {@link SelectProps.options}. */
export interface SelectOption {
  /** The identifier written ("FillProportionally"). */
  value: string;
  /** The words shown ("Fill frame proportionally"). */
  label: string;
  /** More about it, in the option's details. */
  description?: string;
  disabled?: boolean;
}

/** Props of {@link WidgetSurface.Select}. */
export interface SelectProps {
  /** The chosen identifier; null: none. A value that is none of the
   *  `options` (an imported setting this list does not know) is shown as
   *  itself and kept until another is chosen. */
  value: string | null;
  options: readonly SelectOption[];
  /** The targets disagree: the select reads "Mixed". */
  mixed?: boolean;
  /** A choice made; never called for "Mixed", nor when the list is only
   *  looked at and dismissed. */
  onChange?(next: string): void;
  disabled?: boolean;
  ariaLabel?: string;
}

/** Props of {@link WidgetSurface.Slider}. */
export interface SliderProps {
  /** The property's name: the slider's and its number's ("Shadow
   *  opacity"). */
  label: string;
  /** Null where there is none (Mixed). */
  value: number | null;
  min: number;
  max: number;
  /** Default 1. */
  step?: number;
  /** The unit after the number and in the slider's value text ("%"). */
  suffix?: string;
  /** Decimal places the number shows. Default 0. */
  precision?: number;
  mixed?: boolean;
  disabled?: boolean;
  /** Once per drag (on release) and once per typed value. */
  onCommit?(value: number, commit: NumericFieldCommit): void;
  /** Every position of a drag, under the drag's one coalesce key. */
  onPreview?(value: number, commit: NumericFieldCommit): void;
  /** A drag that previewed ended without a change (Escape, or let go
   *  where it started): put back what was there. */
  onCancelPreview?(commit: NumericFieldCommit): void;
}

/** Props of {@link WidgetSurface.ColorPicker}. Colours are sRGB hex. */
export interface ColorPickerProps {
  /** `#rrggbb`. */
  value: string;
  /** Every change while the user drags / types. */
  onChange(next: string): void;
  /** The settled value (pointer up, picker closed, Enter). */
  onCommit?(next: string): void;
  disabled?: boolean;
  ariaLabel?: string;
}
