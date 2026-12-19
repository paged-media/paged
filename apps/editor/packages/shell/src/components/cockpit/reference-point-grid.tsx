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

// The 3×3 reference-point selector. `ReferencePointGrid` is the plain
// control; `SharedReferencePointGrid` is the editor's one reference point
// (state/reference-point.ts, editor ADR 1254): the bar, the inspector's
// Transform section, the Transform panel and the Free Transform tool all
// show and set the same origin through it. Arrow keys move between the
// cells as in any radio group.

import type { KeyboardEvent } from "react";
import { useStrings } from "@paged-media/strings";

import {
  isReferenceOrigin,
  useReferencePoint,
} from "../../state/reference-point";

import { REFERENCE_POINT as M } from "../messages";

/** The cells' names (message keys), row-major. */
const CELL_NAMES = [
  M.topLeft,
  M.top,
  M.topRight,
  M.left,
  M.center,
  M.right,
  M.bottomLeft,
  M.bottom,
  M.bottomRight,
] as const;

/** The mark's side in a cell of the control bar's grid, px. */
const BAR_MARK = 6;

/** Cell indices run row-major: 0 = top-left … 8 = bottom-right. */
export function ReferencePointGrid({
  value = 0,
  onChange,
  disabled,
  size = 12,
  bar = false,
}: {
  value?: number;
  onChange?: (index: number) => void;
  disabled?: boolean;
  /** A cell's side in px. */
  size?: number;
  /** The control bar's grid: the cells fill the field, so each is as large
   *  a target as its height allows, around a mark of 6 px. */
  bar?: boolean;
}) {
  const strings = useStrings();
  const inert = disabled || onChange == null;
  const markInset = bar ? (size - BAR_MARK) / 2 : 0;
  // Arrows move the choice inside the grid (a radio group's keys).
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (inert) return;
    const step: Record<string, number> = {
      ArrowLeft: value % 3 === 0 ? 0 : -1,
      ArrowRight: value % 3 === 2 ? 0 : 1,
      ArrowUp: value < 3 ? 0 : -3,
      ArrowDown: value > 5 ? 0 : 3,
    };
    const d = step[e.key];
    if (d === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    if (d === 0) return;
    const next = value + d;
    onChange?.(next);
    const cell = e.currentTarget.querySelector<HTMLButtonElement>(
      `[data-reference-cell="${next}"]`,
    );
    cell?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label={strings.t(M.label)}
      data-reference-point
      data-seam={inert ? "true" : undefined}
      data-reference-origin={value}
      onKeyDown={onKeyDown}
      style={{
        display: "inline-grid",
        gridTemplateColumns: `repeat(3, ${size}px)`,
        gridTemplateRows: `repeat(3, ${size}px)`,
        gap: bar ? 0 : 2,
        padding: bar ? 0 : 5,
        borderRadius: "var(--density-field-radius, 4px)",
        border: "1px solid var(--pg-field-outline)",
        background: "var(--pg-field)",
        opacity: inert ? 0.55 : 1,
      }}
    >
      {Array.from({ length: 9 }, (_, i) => {
        const on = i === value;
        return (
          <button
            key={i}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={strings.t(CELL_NAMES[i]!)}
            tabIndex={on ? 0 : -1}
            disabled={inert}
            data-reference-cell={i}
            onClick={() => onChange?.(i)}
            style={{
              width: size,
              height: size,
              padding: markInset,
              border: "none",
              background: "transparent",
              cursor: inert ? "default" : "pointer",
            }}
          >
            <span
              aria-hidden
              style={{
                display: "block",
                boxSizing: "border-box",
                width: "100%",
                height: "100%",
                borderRadius: 2,
                border: on
                  ? "1px solid var(--pg-primary)"
                  : `1px solid var(${bar ? "--pg-text-secondary" : "--chrome-divider"})`,
                background: on ? "var(--pg-primary)" : "transparent",
              }}
            />
          </button>
        );
      })}
    </div>
  );
}

/** The name of an origin as the grid says it ("Top left"). */
export function useOriginName(): (origin: number) => string {
  const strings = useStrings();
  return (origin) => strings.t(CELL_NAMES[origin] ?? M.topLeft);
}

/** The editor's one reference point, shown and set (editor ADR 1254). */
export function SharedReferencePointGrid({
  disabled,
  size,
  bar,
}: {
  disabled?: boolean;
  size?: number;
  bar?: boolean;
}) {
  const reference = useReferencePoint();
  return (
    <ReferencePointGrid
      value={reference.origin}
      disabled={disabled}
      size={size}
      bar={bar}
      onChange={(i) => {
        if (isReferenceOrigin(i)) reference.setOrigin(i);
      }}
    />
  );
}
