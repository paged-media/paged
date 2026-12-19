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

// A row of measurements that stacks when a value would clip (Direct
// Layout DL-11.01, "Inspector layout"): X and Y, Width and Height,
// Space before and Space after side by side while each cell can show its
// value whole ("-12.35 mm": the minus sign, the decimals, the unit), and
// one under the other when the dock is too narrow for that. The cells
// keep their order, in the DOM and for Tab, either way.
//
// The texts come from the caller (`texts`) or from the fields inside,
// which report what they show (`SectionValue`); the width from the grid
// itself (a ResizeObserver). The grid's width does not depend on its
// columns, so stacking never feeds back into the measure.

import * as React from "react";

import {
  SectionValues,
  SectionValuesScope,
  useEnclosingValues,
} from "./disclosure";

/** Pixels per character of a field's value (11.5 px mono, about 0.6 em). */
const CHAR_PX = 7;
/** A numeric cell's own width around its text: the scrub handle, the
 *  paddings, the border. */
const CELL_CHROME_PX = 50;

/** The width a field cell needs to show `chars` characters whole, with
 *  `chrome` pixels of its own around them. */
export function cellWidthFor(chars: number, chrome = CELL_CHROME_PX): number {
  return chars * CHAR_PX + chrome;
}

/** The content width of `ref`'s element, kept current by a
 *  ResizeObserver; null until it is measured (or where nothing measures).
 *  While the element is hidden it keeps the last width. */
export function useContainerWidth(
  ref: React.RefObject<HTMLElement | null>,
): number | null {
  return useContainerSide(ref, "width");
}

/** The content height of `ref`'s element, the same way. */
export function useContainerHeight(
  ref: React.RefObject<HTMLElement | null>,
): number | null {
  return useContainerSide(ref, "height");
}

function useContainerSide(
  ref: React.RefObject<HTMLElement | null>,
  side: "width" | "height",
): number | null {
  const [length, setLength] = React.useState<number | null>(null);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const last = entries[entries.length - 1];
      if (!last) return;
      const px = last.contentRect[side];
      // A hidden element measures 0: keep the last length until it shows.
      if (px > 0) setLength(px);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, side]);
  return length;
}

/** How many columns a grid `width` wide gives cells of `need` pixels:
 *  `columns`, or one when a cell would be narrower than its value. */
export function fieldColumns(
  columns: number,
  width: number | null,
  need: number,
  gap: number,
): number {
  if (columns <= 1 || width === null) return columns;
  const cell = (width - gap * (columns - 1)) / columns;
  return cell < need ? 1 : columns;
}

export type FieldGridProps = {
  /** Columns while every value fits (2 for a pair). */
  columns: number;
  /** The texts the cells show, where the fields do not report them. */
  texts?: ReadonlyArray<string>;
  /** Pixels between cells (default 8). */
  gap?: number;
  /** Pixels a cell adds around its text (default: a numeric field with
   *  a scrub handle; less for one with only a prefix). */
  chrome?: number;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
  [data: `data-${string}`]: string | undefined;
};

/** Fields side by side, one under the other when a value would clip. */
export function FieldGrid(props: FieldGridProps): React.ReactElement {
  const {
    columns,
    texts,
    gap = 8,
    chrome,
    className,
    style,
    children,
    ...data
  } = props;
  const ref = React.useRef<HTMLDivElement>(null);
  const width = useContainerWidth(ref);
  const parent = useEnclosingValues();
  const [values] = React.useState(() => new SectionValues(parent));
  const reported = React.useSyncExternalStore(
    values.subscribe,
    values.widest,
    values.widest,
  );
  let chars = reported;
  for (const t of texts ?? []) chars = Math.max(chars, t.length);
  const shown = fieldColumns(columns, width, cellWidthFor(chars, chrome), gap);
  return (
    <div
      {...data}
      ref={ref}
      className={className}
      data-field-grid=""
      data-stacked={shown < columns ? "" : undefined}
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(${shown}, minmax(0, 1fr))`,
        gap,
        ...style,
      }}
    >
      <SectionValuesScope values={values}>{children}</SectionValuesScope>
    </div>
  );
}
