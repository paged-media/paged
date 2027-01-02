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

// The plain-textarea CodeEditor fallback — what `host.widgets`
// resolves to when the host APP injects no real widget catalog
// (headless hosts, tests, an editor that hasn't wired the UI package).
// Honest, not fake-interactive: no line numbers, no highlighting, no
// gutter — exactly the W-04 starting point — but the SAME PROPS
// contract, so a bundle authors against `host.widgets.CodeEditor`
// once and transparently gains the rich editor where the host
// provides it.
//
// React is an OPTIONAL peer of plugin-sdk (`peerDependenciesMeta`), and it
// has to be optional at RUNTIME too, not just in the manifest: host-impl
// imports this module for the fallback widget and index re-exports
// host-impl, so anything React-shaped here is on the React-free loader
// path. `react-optional.ts` owns that resolution — and owns the record of
// the TWO breakages (a static import; then a top-level await) it has to
// keep fixed at once. A host that renders this fallback has React by
// construction; a headless consumer never reaches the render path, and if
// one somehow does it gets a named seam rather than a crash.

import type {
  CheckboxProps,
  CodeEditorProps,
  ColorPickerProps,
  NumericFieldProps,
  SelectProps,
  SliderProps,
  WidgetSurface,
} from "@paged-media/plugin-api";

import { type CreateElement, requireCreateElement } from "./react-optional.js";

function TextareaCodeEditor(props: CodeEditorProps): ReturnType<CreateElement> {
  const createElement = requireCreateElement(
    "plugin-sdk: host.widgets.CodeEditor fell back to the built-in textarea, " +
      "but React is not installed. Install react, or inject a widget catalog " +
      "via createBundleHost({ widgets }).",
  );
  return createElement("textarea", {
    value: props.value,
    readOnly: props.readOnly,
    spellCheck: false,
    "aria-label": props.ariaLabel,
    placeholder: props.placeholder,
    "data-code-editor-fallback": props.language ?? "text",
    onChange: (e: { target: { value: string } }) =>
      props.onChange(e.target.value),
    style: {
      width: "100%",
      ...(props.fill
        ? { height: "100%", resize: "none" }
        : { minHeight: props.minHeight ?? 96, resize: "vertical" }),
      font: "12px/1.5 var(--font-mono, monospace)",
      color: "var(--pg-fg)",
      background: "var(--pg-bg)",
      border: "1px solid var(--pg-border)",
      borderRadius: "var(--radius-sm, 4px)",
      padding: "var(--space-2, 8px)",
      boxSizing: "border-box",
    },
  });
}

/** The native colour input — the honest fallback when the host injects
 *  no picker. React's `onChange` on an `<input type="color">` fires on
 *  every pick (it listens to the DOM `input` event), so it feeds
 *  `onChange`; the value the picker settles on is reported on blur as
 *  `onCommit`. */
function NativeColorPicker(props: ColorPickerProps): ReturnType<CreateElement> {
  const createElement = requireCreateElement(
    "plugin-sdk: host.widgets.ColorPicker fell back to <input type=color>, " +
      "but React is not installed. Install react, or inject a widget catalog " +
      "via createBundleHost({ widgets }).",
  );
  return createElement("input", {
    type: "color",
    value: props.value,
    disabled: props.disabled,
    "aria-label": props.ariaLabel,
    "data-color-picker-fallback": "native",
    onChange: (e: { currentTarget: { value: string } }) =>
      props.onChange(e.currentTarget.value),
    onBlur: (e: { currentTarget: { value: string } }) =>
      props.onCommit?.(e.currentTarget.value),
    style: {
      width: 40,
      height: 24,
      padding: 0,
      border: "1px solid var(--pg-border)",
      borderRadius: "var(--radius-sm, 4px)",
      background: "var(--pg-bg)",
    },
  });
}

/** The plain decimal field — the honest fallback when the host injects no
 *  numeric field: a text field that reads a number (a decimal comma too)
 *  and commits it on blur or Enter, uncontrolled, keyed by the value so a
 *  new value reseeds it. No units, expressions or scrub: those are the
 *  host's (`widgets.numericField@1`). */
function PlainNumericField(
  props: NumericFieldProps,
): ReturnType<CreateElement> {
  const createElement = requireCreateElement(
    "plugin-sdk: host.widgets.NumericField fell back to a plain text field, " +
      "but React is not installed. Install react, or inject a widget catalog " +
      "via createBundleHost({ widgets }).",
  );
  // A locked or unavailable value shows and takes no edit.
  const readOnly =
    props.state?.state === "locked" || props.state?.state === "unavailable";
  const commit = (raw: string) => {
    if (readOnly) return;
    if (raw.trim() === "" && props.onClear) {
      if (props.value !== null) props.onClear();
      return;
    }
    const n = Number(raw.trim().replace(",", "."));
    if (raw.trim() === "" || !Number.isFinite(n) || n === props.value) return;
    if (props.min !== undefined && n < props.min) return;
    if (props.max !== undefined && n > props.max) return;
    props.onCommit?.(n, { source: "type", coalesceKey: null, relative: null });
  };
  return createElement("input", {
    key: String(props.value),
    type: "text",
    inputMode: "decimal",
    defaultValue: props.value === null ? "" : String(props.value),
    placeholder: props.mixed ? "—" : props.placeholder,
    disabled: props.disabled,
    readOnly,
    "aria-label": props.ariaLabel,
    "data-numeric-field-fallback": "plain",
    "data-field-state": props.state?.state,
    onBlur: (e: { currentTarget: { value: string } }) =>
      commit(e.currentTarget.value),
    onKeyDown: (e: { key: string; currentTarget: { value: string } }) => {
      if (e.key === "Enter") commit(e.currentTarget.value);
    },
    style: {
      width: 80,
      height: 24,
      padding: "0 6px",
      font: "12px var(--font-mono, monospace)",
      color: "var(--pg-fg)",
      background: "var(--pg-bg)",
      border: "1px solid var(--pg-border)",
      borderRadius: "var(--radius-sm, 4px)",
    },
  });
}

/** The native checkbox: Mixed is the indeterminate mark and
 *  `aria-checked="mixed"`, a press from Mixed sends `true`. No "Show
 *  differences": that is the host's (`widgets.checkbox@1`). */
function NativeCheckbox(props: CheckboxProps): ReturnType<CreateElement> {
  const createElement = requireCreateElement(
    "plugin-sdk: host.widgets.Checkbox fell back to a native checkbox, " +
      "but React is not installed. Install react, or inject a widget catalog " +
      "via createBundleHost({ widgets }).",
  );
  const mixed = props.checked === "mixed";
  return createElement(
    "label",
    { "data-checkbox-fallback": "native", style: { display: "flex", gap: 6 } },
    createElement("input", {
      type: "checkbox",
      checked: props.checked === true,
      disabled: props.disabled,
      "aria-checked": mixed ? "mixed" : undefined,
      ref: (el: { indeterminate: boolean } | null) => {
        if (el) el.indeterminate = mixed;
      },
      onChange: (e: { currentTarget: { checked: boolean } }) =>
        props.onChange?.(mixed ? true : e.currentTarget.checked),
    }),
    props.label,
  );
}

const MIXED_CHOICE = "\u0000mixed";
const NO_CHOICE = "\u0000none";

/** The native select: "—" for Mixed or no choice (neither is offered as
 *  a choice), and a value none of the options shown as itself, kept until
 *  another is chosen. Labels are the host's to translate
 *  (`widgets.select@1`). */
function NativeSelect(props: SelectProps): ReturnType<CreateElement> {
  const createElement = requireCreateElement(
    "plugin-sdk: host.widgets.Select fell back to a native select, " +
      "but React is not installed. Install react, or inject a widget catalog " +
      "via createBundleHost({ widgets }).",
  );
  const current = props.mixed
    ? MIXED_CHOICE
    : props.value === null
      ? NO_CHOICE
      : props.value;
  const unknown =
    !props.mixed &&
    props.value !== null &&
    !props.options.some((o) => o.value === props.value);
  const options = [
    current === MIXED_CHOICE || current === NO_CHOICE
      ? createElement(
          "option",
          { key: current, value: current, disabled: true },
          "—",
        )
      : null,
    ...props.options.map((o) =>
      createElement(
        "option",
        {
          key: o.value,
          value: o.value,
          disabled: o.disabled,
          title: o.description ? `${o.description} (${o.value})` : o.value,
        },
        o.label,
      ),
    ),
    unknown
      ? createElement(
          "option",
          { key: "unknown", value: props.value },
          props.value,
        )
      : null,
  ];
  return createElement(
    "select",
    {
      value: current,
      disabled: props.disabled,
      "aria-label": props.ariaLabel,
      "data-select-fallback": "native",
      onChange: (e: { currentTarget: { value: string } }) => {
        const next = e.currentTarget.value;
        if (next !== MIXED_CHOICE && next !== NO_CHOICE) props.onChange?.(next);
      },
    },
    ...options,
  );
}

/** A plain range input: commits the value it is let go at (pointer up, a
 *  key released, blur), uncontrolled and keyed by the value. No number
 *  beside it and no preview: those are the host's (`widgets.slider@1`). */
function NativeSlider(props: SliderProps): ReturnType<CreateElement> {
  const createElement = requireCreateElement(
    "plugin-sdk: host.widgets.Slider fell back to a native range input, " +
      "but React is not installed. Install react, or inject a widget catalog " +
      "via createBundleHost({ widgets }).",
  );
  const commit = (raw: string) => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n === props.value) return;
    props.onCommit?.(n, { source: "type", coalesceKey: null, relative: null });
  };
  const settle = (e: { currentTarget: { value: string } }) =>
    commit(e.currentTarget.value);
  return createElement("input", {
    key: String(props.value),
    type: "range",
    min: props.min,
    max: props.max,
    step: props.step ?? 1,
    defaultValue: props.value ?? props.min,
    disabled: props.disabled,
    "aria-label": props.label,
    "data-slider-fallback": "native",
    onPointerUp: settle,
    onKeyUp: settle,
    onBlur: settle,
  });
}

/** The default widget catalog: a textarea CodeEditor, a native colour
 *  input, a plain decimal field, a native checkbox, select and range. Each
 *  member is replaced by the one the host app injects through
 *  `createBundleHost({ widgets })`; members it omits keep the fallback. */
export const FALLBACK_WIDGETS: WidgetSurface = {
  CodeEditor: TextareaCodeEditor,
  ColorPicker: NativeColorPicker,
  NumericField: PlainNumericField,
  Checkbox: NativeCheckbox,
  Select: NativeSelect,
  Slider: NativeSlider,
};
