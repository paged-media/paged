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

// The pieces a module's control-bar control draws (Direct Layout, editor
// ADR 1254): the host draws the label above each control and lays the
// controls out; a module's `render` draws the field part only, in the
// bar's compact height. Shared by the built-in modules so their bars read
// alike:
//
//   · `BarReadout`: a value the user reads and never edits ("5 points",
//     "Region 3 of 8"), an `<output>` with its words as its name;
//   · `BarStepper`: a value with a previous and a next button ("‹ Anchor
//     4 of 9 ›"), the way to choose one of several things from the
//     keyboard before anything is changed;
//   · `BarButton`: an action in words ("Convert", "Update this"), or
//     unavailable with its reason said;
//   · `BarSegments`: one of a few choices, pressed segments in a group.

import type * as React from "react";

import { IconButton, Segment } from "./controls";
import { color, font, radius, status } from "./tokens";

const fieldText: React.CSSProperties = {
  font: `var(--dock-text, 14px)/20px ${font.sans}`,
  color: color.fg,
  whiteSpace: "nowrap",
  minHeight: 20,
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
};

const buttonStyle: React.CSSProperties = {
  font: `var(--dock-text, 14px)/18px ${font.sans}`,
  padding: "0 8px",
  minHeight: 20,
  border: `1px solid ${color.border}`,
  borderRadius: radius.sm,
  background: color.bg,
  color: color.fg,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const stepStyle: React.CSSProperties = {
  ...buttonStyle,
  padding: "0 4px",
  minWidth: 20,
};

/** A value the bar shows and nobody edits here. `tone` colours a warning
 *  or a refusal; the words carry the meaning either way. */
export function BarReadout(props: {
  /** `data-bar-readout` (for tests and the host's search). */
  id: string;
  text: string;
  tone?: "warn" | "error" | "info";
  /** A longer sentence the readout is short for. */
  title?: string;
}): React.ReactElement {
  return (
    <output
      data-bar-readout={props.id}
      data-tone={props.tone}
      aria-live="polite"
      title={props.title}
      style={{
        ...fieldText,
        ...(props.tone ? { color: status[props.tone] } : {}),
      }}
    >
      {props.text}
    </output>
  );
}

/** A value with a previous and a next button. */
export function BarStepper(props: {
  id: string;
  text: string;
  previousLabel: string;
  nextLabel: string;
  onPrevious(): void;
  onNext(): void;
  /** Why it cannot step now (nothing to step through). */
  unavailable?: string | null;
}): React.ReactElement {
  return (
    <span data-bar-stepper={props.id} style={fieldText}>
      <IconButton
        label={props.previousLabel}
        data-bar-step="previous"
        unavailable={props.unavailable}
        onClick={props.onPrevious}
        style={stepStyle}
      >
        ‹
      </IconButton>
      <output data-bar-readout={props.id} aria-live="polite">
        {props.text}
      </output>
      <IconButton
        label={props.nextLabel}
        data-bar-step="next"
        unavailable={props.unavailable}
        onClick={props.onNext}
        style={stepStyle}
      >
        ›
      </IconButton>
    </span>
  );
}

/** An action in words. Unavailable, it stays a tab stop and says why. */
export function BarButton(props: {
  id: string;
  label: string;
  onClick(): void;
  unavailable?: string | null;
  /** Held down (Compare): pressed while the pointer or the key is down. */
  onRelease?(): void;
}): React.ReactElement {
  const off = props.unavailable != null && props.unavailable !== "";
  const hold = props.onRelease;
  return (
    <button
      type="button"
      data-bar-action={props.id}
      aria-disabled={off ? true : undefined}
      title={off ? `${props.label}: ${props.unavailable}` : undefined}
      data-unavailable={off ? "" : undefined}
      onClick={hold || off ? undefined : props.onClick}
      onPointerDown={hold && !off ? props.onClick : undefined}
      onPointerUp={hold && !off ? hold : undefined}
      onPointerLeave={hold && !off ? hold : undefined}
      onKeyDown={
        hold && !off
          ? (e) => {
              if ((e.key === " " || e.key === "Enter") && !e.repeat)
                props.onClick();
            }
          : undefined
      }
      onKeyUp={
        hold && !off
          ? (e) => {
              if (e.key === " " || e.key === "Enter") hold();
            }
          : undefined
      }
      style={{ ...buttonStyle, ...(off ? { color: color.mutedFg } : {}) }}
    >
      {props.label}
    </button>
  );
}

/** One of a few choices, in a group named by `label`. */
export function BarSegments<V extends string>(props: {
  id: string;
  label: string;
  value: V;
  options: readonly { value: V; label: string }[];
  onChange(value: V): void;
}): React.ReactElement {
  return (
    <span
      role="group"
      aria-label={props.label}
      data-bar-segments={props.id}
      style={{ ...fieldText, gap: 0 }}
    >
      {props.options.map((o) => (
        <Segment
          key={o.value}
          pressed={o.value === props.value}
          data-bar-segment={o.value}
          onClick={() => props.onChange(o.value)}
          style={{ ...buttonStyle, borderRadius: 0 }}
        >
          {o.label}
        </Segment>
      ))}
    </span>
  );
}
