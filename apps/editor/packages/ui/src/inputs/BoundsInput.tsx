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

import { defineMessages, useStrings } from "@paged-media/strings";
import { useLayoutEffect, useRef, useState } from "react";

import { Icon } from "../icons";
import { INPUT } from "../messages";
import { LengthInput } from "./LengthInput";
import type { LengthUnit } from "./units";

const M = defineMessages("ui.bounds", {
  linkSides: "Link all four sides",
});

/** Below this width (px) the four-across row folds into two rows. */
export const BOUNDS_ROW_MIN_WIDTH = 200;

/** The physical edges, in wire order. */
const EDGES = ["top", "left", "bottom", "right"] as const;
type Bounds = [number, number, number, number];

export interface BoundsInputProps {
  /** Bounds in points as `[top, left, bottom, right]` (IDML wire shape). */
  valuePt: Bounds;
  /** Initial display unit for all four cells. */
  defaultUnit?: LengthUnit;
  /** Cell labels in wire order `[top, left, bottom, right]`. */
  labels?: [string, string, string, string];
  /** Grid shape: the classic 2×2 ("grid2") or the design system's
   * 4-across row ("row4" — gallery `bounds` control: compact cell,
   * tiny label below, no unit picker). A "row4" that is narrower than
   * `BOUNDS_ROW_MIN_WIDTH` folds into two rows, in the same order. */
  layout?: "grid2" | "row4";
  /** Offer the link toggle (default: for "row4", the insets, offsets
   *  and crops). Linked, a value typed into one side is written to all
   *  four, as one commit; turning the link on changes nothing by itself. */
  linkable?: boolean;
  /** Linked from the start (default false). */
  defaultLinked?: boolean;
  /** Fires on every change. */
  onChangePt: (value: Bounds) => void;
  /** Fires on Enter / blur / scrub commit. */
  onCommitPt?: (value: Bounds) => void;
  disabled?: boolean;
}

/** Whether the element is narrower than `min` px. A box that has not
 *  been laid out (width 0) is not narrow. */
function useNarrow(min: number) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = (width: number) => setNarrow(width > 0 && width < min);
    measure(el.getBoundingClientRect().width);
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry) measure(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [min]);
  return { ref, narrow };
}

/**
 * Inspector P1 — 4-cell length composite for a frame's
 * `[top, left, bottom, right]` bounds. Each cell is a
 * `LengthInput` (unit-aware + scrub-aware). The classic "grid2"
 * lays the cells out 2×2 with scrub-chip labels (the transform-
 * panel convention); "row4" is the kit's compact 4-across row
 * with the label under each cell (insets, offsets, crops).
 *
 * Each cell is named by its PHYSICAL edge in every arrangement (Direct
 * Layout 11.19): the four-across row, the two rows it folds into when
 * narrow, and a right-to-left interface, where the cells keep their
 * physical places (top, left, bottom, right are not start and end). The
 * wire order never changes.
 */
export function BoundsInput(props: BoundsInputProps) {
  const strings = useStrings();
  const {
    valuePt,
    defaultUnit,
    layout = "grid2",
    onChangePt,
    onCommitPt,
    disabled = false,
  } = props;
  const labels = props.labels ?? [
    strings.t(INPUT.topShort),
    strings.t(INPUT.leftShort),
    strings.t(INPUT.bottomShort),
    strings.t(INPUT.rightShort),
  ];
  const names = [
    strings.t(INPUT.top),
    strings.t(INPUT.left),
    strings.t(INPUT.bottom),
    strings.t(INPUT.right),
  ];
  const linkable = props.linkable ?? layout === "row4";
  const [linked, setLinked] = useState(props.defaultLinked === true);
  const { ref, narrow } = useNarrow(BOUNDS_ROW_MIN_WIDTH);
  const [top, left, bottom, right] = valuePt;

  const set = (idx: 0 | 1 | 2 | 3, next: number, commit: boolean) => {
    const out: Bounds =
      linkable && linked
        ? [next, next, next, next]
        : [top, left, bottom, right];
    out[idx] = next;
    onChangePt(out);
    if (commit) onCommitPt?.(out);
  };

  const link = linkable ? (
    <button
      type="button"
      aria-pressed={linked}
      aria-label={strings.t(M.linkSides)}
      title={strings.t(M.linkSides)}
      disabled={disabled}
      data-bounds-link={linked ? "on" : "off"}
      onClick={() => setLinked(!linked)}
      className="inline-flex h-[28px] w-[24px] shrink-0 items-center justify-center rounded-[6px] border border-input"
      style={{
        background: linked ? "var(--pg-muted)" : "transparent",
        color: linked ? "var(--pg-fg)" : "var(--pg-muted-fg)",
        cursor: disabled ? "default" : "pointer",
      }}
    >
      <Icon name="panel-links" size={13} />
    </button>
  ) : null;

  if (layout === "row4") {
    return (
      <div className="flex items-start gap-[5px]">
        <div
          ref={ref}
          // Physical edges: the cells keep their places in a right-to-left
          // interface.
          dir="ltr"
          className={`grid min-w-0 flex-1 ${narrow ? "grid-cols-2" : "grid-cols-4"} gap-[5px]`}
          data-bounds-input
          data-bounds-arrangement={narrow ? "rows" : "row"}
        >
          {([0, 1, 2, 3] as const).map((idx) => (
            <div key={EDGES[idx]} className="flex flex-col gap-0.5">
              <LengthInput
                valuePt={valuePt[idx]}
                defaultUnit={defaultUnit}
                showUnit={false}
                disabled={disabled}
                className="w-full text-center [&>input]:text-center [&>input]:px-1"
                onChangePt={(v) => set(idx, v, false)}
                onCommitPt={(v) => set(idx, v, true)}
                aria-label={names[idx]}
                inputAttributes={{ "data-bounds-edge": EDGES[idx] }}
              />
              <span
                aria-hidden="true"
                className="text-[length:var(--dock-text-2)] text-center text-muted-foreground select-none"
              >
                {labels[idx]}
              </span>
            </div>
          ))}
        </div>
        {link}
      </div>
    );
  }

  return (
    <div className="flex items-start gap-1">
      <div
        ref={ref}
        dir="ltr"
        className="grid min-w-0 flex-1 grid-cols-2 gap-1"
        data-bounds-input
        data-bounds-arrangement="rows"
      >
        {([0, 1, 2, 3] as const).map((idx) => (
          <LengthInput
            key={EDGES[idx]}
            valuePt={valuePt[idx]}
            defaultUnit={defaultUnit}
            label={labels[idx]}
            disabled={disabled}
            onChangePt={(v) => set(idx, v, false)}
            onCommitPt={(v) => set(idx, v, true)}
            aria-label={names[idx]}
            inputAttributes={{ "data-bounds-edge": EDGES[idx] }}
          />
        ))}
      </div>
      {link}
    </div>
  );
}
