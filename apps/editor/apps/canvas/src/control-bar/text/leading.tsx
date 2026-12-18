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

// Leading on the text bar, with its baseline bracket (study 09.17): while
// the leading field holds the focus, the canvas shows the distance it sets
// — a bracket from the baseline of the line before to the baseline of the
// first selected line — with the leading the text would have without its
// own ("Inherited 112 pt") when the value is a local override, so the
// change is seen where it lands. The field is the shell's bar field over
// the inspector's door and draft (`BarPropertyField`); the bracket is an
// overlay contribution registered only while the field is focused, its
// lines the engine's line evidence of the selection's story range.

import { useEffect, useState, type ComponentType } from "react";
import {
  onDocumentChange,
  type LineEvidence,
  type PageId,
} from "@paged-media/client";
import {
  useCanvasClient,
  useContentSelection,
  useObjectField,
  usePropertyProvenance,
  useRegistries,
  useStoryRange,
  type ControlContribution,
  type OverlayProps,
} from "@paged-media/shell";
import { BarPropertyField } from "@paged-media/shell/control-bar-ui";
import { useStrings } from "@paged-media/strings";

import { TEXT } from "./messages";

export const BASELINE_BRACKET_OVERLAY = "paged.layout.baselineBracket";

/** The two baselines a bracket spans: the first selected line and the
 *  line before it in the same frame; else, for a selection that starts a
 *  frame, its first two lines. Null with fewer than two lines. */
export function bracketLines(
  lines: readonly LineEvidence[],
  range: readonly [number, number],
): { from: LineEvidence; to: LineEvidence } | null {
  const [start, end] = range;
  const touches = (l: LineEvidence) =>
    l.end > start && l.start < Math.max(end, start + 1);
  const i = lines.findIndex(touches);
  if (i < 0) return null;
  const line = lines[i]!;
  const before = lines[i - 1];
  if (
    before &&
    before.frameId === line.frameId &&
    before.pageId === line.pageId
  )
    return { from: before, to: line };
  const after = lines[i + 1];
  if (after && after.frameId === line.frameId && after.pageId === line.pageId)
    return { from: line, to: after };
  return null;
}

/** The lines of the selection's story, read while the bracket shows. */
function useSelectionLines(): {
  lines: readonly LineEvidence[];
  range: readonly [number, number];
} | null {
  const client = useCanvasClient();
  const { contentSelection } = useContentSelection();
  const range = useStoryRange(contentSelection);
  const story = range?.id.story_id ?? null;
  const [lines, setLines] = useState<{
    story: string;
    lines: readonly LineEvidence[];
  } | null>(null);
  useEffect(() => {
    if (!story) return;
    let live = true;
    const read = () =>
      void client
        .lineEvidence({ story })
        .then((r) => {
          if (live) setLines({ story, lines: r.lines });
        })
        .catch(() => {
          if (live) setLines({ story, lines: [] });
        });
    read();
    const off = onDocumentChange(client, read);
    return () => {
      live = false;
      off();
    };
  }, [client, story]);
  if (!range || !lines || lines.story !== story) return null;
  return { lines: lines.lines, range: [range.id.start, range.id.end] };
}

/** The bracket, in page space. `label` names the leading it shows. */
function bracketRender(label: string): ComponentType<OverlayProps> {
  return function BaselineBracket(props: OverlayProps) {
    const read = useSelectionLines();
    const pair = read ? bracketLines(read.lines, read.range) : null;
    const page = pair
      ? props.pageRects.get(pair.to.pageId as PageId)
      : undefined;
    if (!pair || !page) return null;
    const k = 1 / props.camera.scale;
    const x = page.x + Math.min(pair.from.left, pair.to.left) - 6 * k;
    const y0 = page.y + pair.from.baseline;
    const y1 = page.y + pair.to.baseline;
    const tick = 4 * k;
    return (
      <g
        data-baseline-bracket=""
        data-bracket-from={pair.from.baseline}
        data-bracket-to={pair.to.baseline}
        pointerEvents="none"
      >
        <path
          d={`M ${x + tick} ${y0} H ${x} V ${y1} H ${x + tick}`}
          fill="none"
          stroke="var(--overlay-target)"
          strokeWidth={1.25 * k}
        />
        <text
          data-bracket-label=""
          x={x - 4 * k}
          y={(y0 + y1) / 2}
          fontSize={10 * k}
          textAnchor="end"
          dominantBaseline="middle"
          fill="var(--overlay-target)"
        >
          {label}
        </text>
      </g>
    );
  };
}

/** The leading field; while it is focused, the bracket on the canvas. */
export function LeadingField(props: {
  control: ControlContribution;
  context: string;
  placement: "bar" | "more";
}) {
  const strings = useStrings();
  const registries = useRegistries();
  const [focused, setFocused] = useState(false);
  const field = useObjectField({
    path: "characterLeading",
    scope: "content",
  });
  const provenance = usePropertyProvenance("characterLeading", {
    addresses: field.addresses,
    scope: "content",
  });
  const standing = provenance?.standing ?? null;
  const shown = (v: unknown) => {
    const n =
      typeof v === "number"
        ? v
        : v && typeof v === "object" && "value" in v
          ? (v as { value: unknown }).value
          : null;
    return typeof n === "number"
      ? `${Math.round(n * 100) / 100} pt`
      : strings.t(TEXT.leadingAuto);
  };
  const current = "value" in field.state ? field.state.value : null;
  const label =
    standing?.kind === "local"
      ? strings.t(TEXT.bracketInherited, { value: shown(standing.inherited) })
      : shown(current);
  const overlays = registries.overlays;
  useEffect(() => {
    if (!focused) return;
    const reg = overlays.register({
      id: BASELINE_BRACKET_OVERLAY,
      render: bracketRender(label),
      // Over the text, under the selection chrome (200).
      z: 150,
    });
    return () => reg.dispose();
  }, [focused, overlays, label]);
  return (
    <span
      data-leading-field=""
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setFocused(false);
      }}
      style={{ display: "contents" }}
    >
      <BarPropertyField
        control={props.control}
        context={props.context}
        placement={props.placement}
      />
    </span>
  );
}
