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

// Direct Layout 18.22 (ADR 1248) — the Stroke panel's body, shared by the
// panel and the Properties inspector's Stroke section. A sample of the
// line leads: at its actual weight and magnified, with its dash, and a
// badge that says whether the path is open or closed. Then weight, colour
// and the rest of the stroke's rows (`strokeComposition`), the one dash
// editor (`dash-editor.tsx`), the gap's colour and tint only while the line
// is dashed, and the arrowheads only on an open path: core paints them
// there and nowhere else, so a closed path never offers them.

import {
  CompositionRenderer,
  useObjectBinding,
  useSelection,
} from "@paged-media/shell";
import { dashPairsFromLengths } from "@paged-media/helpers";
import { defineMessages, useStrings } from "@paged-media/strings";

import { num, text } from "../geometry/object-shape-section";
import { useShapeFacts } from "../inspector/shape-suggestions-section";
import { DashEditor, lengthsOf } from "./dash-editor";
import {
  strokeArrowsComposition,
  strokeComposition,
  strokeGapComposition,
} from "./stroke.composition";

const M = defineMessages("app.strokeBody", {
  sample: "Stroke sample",
  open: "Open path",
  closed: "Closed path",
  none: "No stroke",
});

const B = {
  weight: { path: "frameStrokeWeight", scope: "element" as const },
  type: { path: "frameStrokeType", scope: "element" as const },
  dash: { path: "frameStrokeDashArray", scope: "element" as const },
  color: { path: "frameStrokeColor", scope: "element" as const },
};

/** How the selection's stroke is dashed: by a dash array, or by a
 *  built-in stroke style other than Solid. Mixed reads as dashed, so the
 *  gap stays editable for the items that have one. */
function isDashed(
  lengths: readonly number[] | null,
  mixed: boolean,
  style: string | null,
): boolean {
  if (mixed) return true;
  if (lengths && lengths.length > 0) return true;
  return style !== null && style !== "" && !style.endsWith("/Solid");
}

export function StrokeBody() {
  const strings = useStrings();
  const { elementSelection } = useSelection();
  const weight = useObjectBinding(B.weight);
  const type = useObjectBinding(B.type);
  const dash = useObjectBinding(B.dash);
  const color = useObjectBinding(B.color);
  const one = elementSelection.length === 1 ? elementSelection[0]! : null;
  const facts = useShapeFacts(one);

  const lengths = lengthsOf(dash);
  const dashed = isDashed(
    lengths,
    dash.state.state === "mixed",
    text(type.value),
  );
  // Open: a line, or a path with an open subpath. Several items are open
  // only when each is a line (the facts read one path).
  const open =
    one !== null
      ? one.kind === "graphicLine" ||
        (facts?.subpathOpen?.some(Boolean) ?? false)
      : elementSelection.length > 0 &&
        elementSelection.every((e) => e.kind === "graphicLine");
  const pt = num(weight.value);
  const noStroke = text(color.value) === "Swatch/None";

  return (
    <div className="flex flex-col" data-stroke-body="">
      <StrokeSample
        weight={pt}
        lengths={dashed ? (lengths ?? []) : []}
        label={strings.t(M.sample)}
      >
        {elementSelection.length > 0 && (
          <span
            data-badge=""
            data-stroke-path={open ? "open" : "closed"}
            className="rounded-[4px] px-1.5 py-[1px] text-badge"
            style={{
              background: "var(--pg-muted)",
              color: "var(--pg-muted-fg)",
            }}
          >
            {noStroke ? strings.t(M.none) : strings.t(open ? M.open : M.closed)}
          </span>
        )}
      </StrokeSample>
      <CompositionRenderer composition={strokeComposition(strings)} />
      <DashEditor />
      {dashed && (
        <div data-stroke-gap="">
          <CompositionRenderer composition={strokeGapComposition(strings)} />
        </div>
      )}
      {open && (
        <div data-stroke-arrows="">
          <CompositionRenderer composition={strokeArrowsComposition(strings)} />
        </div>
      )}
    </div>
  );
}

/** The line at its actual weight, then four times magnified, with its
 *  dash (points as CSS pixels at 96 per inch). */
function StrokeSample({
  weight,
  lengths,
  label,
  children,
}: {
  weight: number | null;
  lengths: readonly number[];
  label: string;
  children?: React.ReactNode;
}) {
  const px = (pt: number) => (pt * 96) / 72;
  const w = weight ?? 0;
  const pairs = dashPairsFromLengths(lengths.length > 0 ? [...lengths] : null);
  const dashArray = (scale: number) =>
    pairs
      ? pairs.pairs
          .flatMap((p) => [p.dash, p.gap])
          .map((v) => px(v) * scale)
          .join(" ")
      : undefined;
  const magnified = Math.min(4, 14 / Math.max(px(w), 0.5));
  return (
    <div
      className="flex items-center gap-2 pb-2"
      data-stroke-sample=""
      data-stroke-sample-weight={weight ?? ""}
      role="img"
      aria-label={label}
    >
      <svg width="56" height="18" aria-hidden>
        {w > 0 && (
          <line
            x1="2"
            y1="9"
            x2="54"
            y2="9"
            stroke="currentColor"
            strokeWidth={px(w)}
            strokeDasharray={dashArray(1)}
          />
        )}
      </svg>
      <svg width="72" height="18" aria-hidden>
        {w > 0 && (
          <line
            x1="2"
            y1="9"
            x2="70"
            y2="9"
            stroke="currentColor"
            strokeWidth={Math.min(16, px(w) * magnified)}
            strokeDasharray={dashArray(magnified)}
          />
        )}
      </svg>
      <span className="ml-auto">{children}</span>
    </div>
  );
}
