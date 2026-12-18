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

// A slider paired with its number (Direct Layout 11.20): one property, one
// draft, two ways in. Both carry the property's name and unit ("Shadow
// opacity, 42 %"). Dragging the thumb (or its arrow keys) moves the number
// with it and previews every position under one coalesce key; releasing
// commits once, so a drag is one undo step. Typing in the number commits
// once too and moves the thumb. Escape during a drag puts the stored value
// back and commits nothing.

import { useId, useRef, useState } from "react";
import type { InputHTMLAttributes, KeyboardEvent } from "react";

import { NumericField, type NumericCommitMeta } from "./NumericField";

export interface SliderFieldProps {
  /** The property's name: the slider's and the number's ("Shadow
   *  opacity"). */
  label: string;
  /** The stored value; null where there is none (Mixed). */
  value: number | null;
  min: number;
  max: number;
  step?: number;
  /** The unit, after the number and in the slider's value text ("%"). */
  suffix?: string;
  /** Places the number shows. */
  precision?: number;
  mixed?: boolean;
  disabled?: boolean;
  onCommit?: (value: number, meta: NumericCommitMeta) => void;
  onPreview?: (value: number, meta: NumericCommitMeta) => void;
  onCancelPreview?: (meta: NumericCommitMeta) => void;
  /** Data attributes on the slider row. */
  dataAttributes?: Readonly<Record<string, string | undefined>>;
}

export interface SliderProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "value" | "defaultValue" | "onChange" | "min" | "max" | "step"
> {
  value: number;
  min: number;
  max: number;
  step?: number;
  /** The value in words ("125 %"), where the position is not the value
   *  itself (a zoom's logarithmic track). */
  valueText?: string;
  /** Every position the thumb moves to. */
  onChange: (value: number) => void;
}

/** The slider alone: the thumb of `SliderField`, for a value whose number
 *  is shown elsewhere (a zoom with its own percentage field) or that is
 *  read off what it moves (a calibration bar). The rest of its props go
 *  on the input. */
export function Slider({
  value,
  min,
  max,
  step,
  valueText,
  onChange,
  style,
  ...rest
}: SliderProps) {
  return (
    <input
      {...rest}
      type="range"
      data-slider-thumb=""
      min={min}
      max={max}
      step={step}
      value={value}
      aria-valuetext={valueText ?? rest["aria-valuetext"]}
      onChange={(e) => onChange(Number(e.target.value))}
      style={{ accentColor: "var(--pg-primary)", ...style }}
    />
  );
}

const DRAG_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
]);

export function SliderField(props: SliderFieldProps) {
  const {
    label,
    value,
    min,
    max,
    step = 1,
    suffix,
    precision = 0,
    disabled = false,
  } = props;
  const id = useId();
  // The one draft: the thumb's position while it moves, shown by the
  // number too; null when the stored value shows.
  const [draft, setDraft] = useState<number | null>(null);
  // The drag in progress: its coalesce key, from its first move to its
  // release, and the stored value it started from (previews change the
  // stored value while it runs).
  const dragRef = useRef<{ key: string; from: number | null } | null>(null);
  const drags = useRef(0);
  const shown = draft ?? value;
  const text = (v: number) =>
    `${v.toFixed(precision)}${suffix ? ` ${suffix}` : ""}`;

  const begin = () => {
    if (dragRef.current) return dragRef.current.key;
    drags.current += 1;
    dragRef.current = { key: `slider:${id}:${drags.current}`, from: value };
    return dragRef.current.key;
  };
  const move = (next: number) => {
    const key = begin();
    setDraft(next);
    props.onPreview?.(next, {
      source: "scrub",
      coalesceKey: key,
      relative: null,
    });
  };
  const release = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || draft === null) {
      setDraft(null);
      return;
    }
    const next = draft;
    setDraft(null);
    // Let go where it started: nothing changed, the previews go back.
    if (drag.from !== null && Math.abs(next - drag.from) < 1e-9) {
      props.onCancelPreview?.({
        source: "scrub",
        coalesceKey: drag.key,
        relative: null,
      });
      return;
    }
    props.onCommit?.(next, {
      source: "scrub",
      coalesceKey: drag.key,
      relative: null,
    });
  };
  const cancel = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    setDraft(null);
    if (drag)
      props.onCancelPreview?.({
        source: "scrub",
        coalesceKey: drag.key,
        relative: null,
      });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" && dragRef.current) {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  };
  const onKeyUp = (e: KeyboardEvent<HTMLInputElement>) => {
    if (DRAG_KEYS.has(e.key)) release();
  };

  return (
    <div
      data-slider-field=""
      data-dragging={draft !== null ? "" : undefined}
      {...props.dataAttributes}
      style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}
    >
      <Slider
        aria-label={label}
        valueText={shown === null ? undefined : text(shown)}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={shown ?? min}
        onChange={move}
        onPointerUp={release}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onBlur={release}
        style={{ flex: "1 1 auto", minWidth: 60 }}
      />
      <NumericField
        value={shown}
        mixed={props.mixed === true && draft === null}
        min={min}
        max={max}
        step={step}
        precision={precision}
        suffix={suffix}
        label=""
        disabled={disabled}
        aria-label={label}
        onCommit={(next, meta) => props.onCommit?.(next, meta)}
      />
    </div>
  );
}
