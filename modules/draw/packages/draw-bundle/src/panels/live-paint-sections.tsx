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

// The Live paint panel's EDGES, GAPS and QUESTIONS (draw ADR 378): the
// stroke Shift paints edges with, a group's painted edges, its gap size with
// the gaps it bridges, and what an update has to ask.

import type {
  BundleHost,
  SwatchSummary,
  ToolPreviewShape,
} from "@paged-media/plugin-api";
import { color, FieldSelect, font } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";
import * as React from "react";

import { applySelectLivePaintFaces } from "../commands/live-paint";
import { paintLivePaintEdges } from "../commands/live-paint-edges";
import {
  applyCloseLivePaintGap,
  applySetLivePaintGapSize,
} from "../commands/live-paint-gaps";
import {
  livePaintEdgeOutline,
  livePaintGapMarks,
} from "../commands/live-paint-preview";
import type { LivePaintRecipe } from "../commands/live-paint-recipe";
import type { LivePaintRegionList } from "../commands/live-paint-regions";
import type { LivePaintQuestion } from "../commands/live-paint-succession";
import { applyRegenerateLivePaint } from "../commands/live-paint-update";
import { getLivePaintStroke, setLivePaintStroke } from "../handlers/live-paint";
import { NumberRow } from "./panel-parts";

const M = defineMessages("draw.livePaintEdges", {
  edgeStroke: "Edge stroke",
  edgeStrokeHint:
    "Hold Shift with the Live Paint Bucket to paint an edge: the part of a path between two crossings",
  weight: "Edge weight",
  noPaint: "None",
  edge: "Edge {n} · {stroke} · {weight} pt",
  select: "Select",
  selectHint: "Select this edge's stroke",
  remove: "Remove stroke",
  gapSize: "Close gaps up to",
  gapSizeHint:
    "A gap no wider than this counts as closed, so its region can be filled. The paths stay as they are.",
  bridged:
    "{count, plural, one {# gap is treated as closed.} other {# gaps are treated as closed.}}",
  closeGaps: "Close in the paths",
  closeGapsHint:
    "Close these gaps for good by joining or moving the ends of the open paths; Undo brings the gaps back",
  closeGap: "Close gap",
  closeGapHint: "Close this gap for good in its path",
  questions: "Before the update, decide what happens to these:",
  splitFace: "A region filled with {paint} is now {count} regions.",
  splitEdge: "An edge painted with {paint} is now {count} edges.",
  mergedFace: "Regions with different fills are now one region.",
  mergedEdge: "Edges with different strokes are now one edge.",
  paintAll: "Paint every part",
  paintNone: "Leave empty",
  later: "Decide later",
  noFill: "No fill",
  update: "Update",
  cancel: "Cancel",
});

const row: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "3px 0",
  font: `12px ${font.sans}`,
};
const button: React.CSSProperties = {
  border: "none",
  background: "none",
  cursor: "pointer",
  padding: "0 3px",
  font: `12px ${font.sans}`,
  color: color.fg,
};

type Run = (action: () => Promise<unknown>) => Promise<unknown>;

/** Draw `shapes` on the page while there are any. They travel as JSON, so
 *  the layer changes when they do, not on every render. */
export function useMarks(
  host: BundleHost,
  shapes: readonly ToolPreviewShape[],
): void {
  const json = shapes.length > 0 ? JSON.stringify(shapes) : null;
  React.useEffect(() => {
    if (!json) return;
    const layer = host.overlay.layer();
    layer.set(JSON.parse(json) as ToolPreviewShape[]);
    return () => layer.dispose();
  }, [host, json]);
}

/** What Shift paints an edge with. */
export const EdgeStrokeRow: React.FC<{
  host: BundleHost;
  swatches: readonly SwatchSummary[];
}> = ({ host, swatches }) => {
  const s = useStrings();
  const [paint, setPaint] = React.useState(getLivePaintStroke);
  const set = (next: typeof paint) => {
    setPaint(next);
    setLivePaintStroke(next);
  };
  return (
    <div title={s.t(M.edgeStrokeHint)}>
      <div style={row}>
        <span style={{ flex: 1 }}>{s.t(M.edgeStroke)}</span>
        <FieldSelect
          style={{ font: `12px ${font.sans}` }}
          aria-label={s.t(M.edgeStroke)}
          data-draw-live-paint-stroke
          value={paint.stroke ?? ""}
          onChange={(e) => set({ ...paint, stroke: e.target.value || null })}
        >
          <option value="">{s.t(M.noPaint)}</option>
          {swatches.map((sw) => (
            <option key={sw.selfId} value={sw.selfId}>
              {sw.name}
            </option>
          ))}
        </FieldSelect>
      </div>
      <NumberRow
        host={host}
        label={s.t(M.weight)}
        value={paint.weight}
        min={0.01}
        suffix="pt"
        attr={["data-draw-live-paint-field", "weight"]}
        onCommit={(weight) => set({ ...paint, weight })}
      />
    </div>
  );
};

/** A group's gap size, and the gaps it bridges. */
export const GapSizeRow: React.FC<{
  host: BundleHost;
  group: LivePaintRecipe;
  list: LivePaintRegionList | undefined;
  run: Run;
}> = ({ host, group, list, run }) => {
  const s = useStrings();
  const bridged = list?.bridged ?? [];
  const [shown, setShown] = React.useState(false);
  useMarks(
    host,
    shown && list
      ? bridged.flatMap((g) => livePaintGapMarks(g, list.pageId))
      : [],
  );
  return (
    <>
      <div title={s.t(M.gapSizeHint)}>
        <NumberRow
          host={host}
          label={s.t(M.gapSize)}
          value={group.gapSize ?? 0}
          min={0}
          suffix="pt"
          attr={["data-draw-live-paint-field", "gapSize"]}
          onCommit={(size) =>
            void run(() =>
              applySetLivePaintGapSize(host, { groupId: group.id, size }),
            )
          }
        />
      </div>
      {bridged.length > 0 ? (
        <div style={row} data-draw-live-paint-bridged={bridged.length}>
          <span style={{ flex: 1 }}>
            {s.t(M.bridged, { count: bridged.length })}
          </span>
          <button
            type="button"
            style={button}
            title={s.t(M.closeGapsHint)}
            data-draw-live-paint-close-gaps
            onPointerEnter={() => setShown(true)}
            onPointerLeave={() => setShown(false)}
            onFocus={() => setShown(true)}
            onBlur={() => setShown(false)}
            onClick={() =>
              void run(() =>
                applyCloseLivePaintGap(host, { groupId: group.id }),
              )
            }
          >
            {s.t(M.closeGaps)}
          </button>
        </div>
      ) : null}
    </>
  );
};

/** Close the gaps of one open region, beside its Show edge. */
export const CloseGapButton: React.FC<{
  host: BundleHost;
  groupId: string;
  gaps: readonly string[];
  run: Run;
}> = ({ host, groupId, gaps, run }) => {
  const s = useStrings();
  return (
    <button
      type="button"
      style={button}
      title={s.t(M.closeGapHint)}
      data-draw-live-paint-close-gap
      onClick={() =>
        void run(async () => {
          for (const gap of gaps)
            await applyCloseLivePaintGap(host, { groupId, gap });
        })
      }
    >
      {s.t(M.closeGap)}
    </button>
  );
};

/** A group's painted edges; the one pointed at is marked on the page. */
export const PaintedEdges: React.FC<{
  host: BundleHost;
  group: LivePaintRecipe;
  list: LivePaintRegionList | undefined;
  swatchName: (id: string) => string;
  run: Run;
}> = ({ host, group, list, swatchName, run }) => {
  const s = useStrings();
  const [at, setAt] = React.useState<string | null>(null);
  const outline = list?.edges?.find((e) => e.id === at);
  useMarks(
    host,
    outline && list ? [livePaintEdgeOutline(outline, list.pageId)] : [],
  );
  return (
    <>
      {(group.edges ?? []).map((record, i) => (
        <div
          key={record.edge}
          style={row}
          tabIndex={0}
          data-draw-live-paint-edge={record.edge}
          onFocus={() => setAt(record.edge)}
          onBlur={() => setAt(null)}
          onPointerEnter={() => setAt(record.edge)}
          onPointerLeave={() => setAt(null)}
        >
          <span style={{ flex: 1 }}>
            {s.t(M.edge, {
              n: i + 1,
              stroke: swatchName(record.stroke),
              weight: record.weight,
            })}
          </span>
          <button
            type="button"
            style={button}
            title={s.t(M.selectHint)}
            data-draw-live-paint-edge-select
            onClick={() =>
              void run(() =>
                applySelectLivePaintFaces(host, {
                  groupId: group.id,
                  edges: [record.edge],
                }),
              )
            }
          >
            {s.t(M.select)}
          </button>
          <button
            type="button"
            style={button}
            data-draw-live-paint-edge-delete
            onClick={() =>
              void run(() =>
                paintLivePaintEdges(
                  host,
                  group,
                  [record.edge],
                  null,
                  record.weight,
                  "draw panel",
                ),
              )
            }
          >
            {s.t(M.remove)}
          </button>
        </div>
      ))}
    </>
  );
};

/** What an update has to ask, and the update with the answers. A question
 *  left at "Decide later" keeps its paint as it is. */
export const UpdateQuestions: React.FC<{
  host: BundleHost;
  groupId: string;
  questions: readonly LivePaintQuestion[];
  swatchName: (id: string) => string;
  run: Run;
  onDone: () => void;
}> = ({ host, groupId, questions, swatchName, run, onDone }) => {
  const s = useStrings();
  const [answers, setAnswers] = React.useState<Record<string, string>>({});
  const nameOf = (paint: string | null) =>
    paint === null ? s.t(M.noFill) : swatchName(paint);
  const textOf = (q: LivePaintQuestion) =>
    q.kind === "merged"
      ? s.t(q.target === "face" ? M.mergedFace : M.mergedEdge)
      : s.t(q.target === "face" ? M.splitFace : M.splitEdge, {
          paint: nameOf(q.paints[0] ?? null),
          count: q.to.length,
        });
  return (
    <div
      role="group"
      aria-label={s.t(M.questions)}
      style={{
        margin: "4px 0",
        padding: "4px 6px",
        borderLeft: `2px solid ${color.primary}`,
        background: color.muted,
        font: `12px ${font.sans}`,
      }}
      data-draw-live-paint-questions={questions.length}
    >
      <div>{s.t(M.questions)}</div>
      {questions.map((q) => (
        <label key={q.id} style={{ display: "block", padding: "4px 0" }}>
          <span style={{ display: "block" }}>{textOf(q)}</span>
          <FieldSelect
            data-draw-live-paint-question={q.id}
            value={answers[q.id] ?? ""}
            onChange={(e) => {
              const rest = Object.fromEntries(
                Object.entries(answers).filter(([id]) => id !== q.id),
              );
              const answer = e.target.value;
              setAnswers(answer ? { ...rest, [q.id]: answer } : rest);
            }}
          >
            <option value="">{s.t(M.later)}</option>
            {q.kind === "split" ? (
              <option value="all">{s.t(M.paintAll)}</option>
            ) : (
              q.paints
                .filter((p): p is string => p !== null)
                .map((p) => (
                  <option key={p} value={p}>
                    {nameOf(p)}
                  </option>
                ))
            )}
            <option value="none">{s.t(M.paintNone)}</option>
          </FieldSelect>
        </label>
      ))}
      <button
        type="button"
        style={button}
        data-draw-live-paint-questions-update
        onClick={() => {
          onDone();
          void run(() => applyRegenerateLivePaint(host, { groupId, answers }));
        }}
      >
        {s.t(M.update)}
      </button>
      <button type="button" style={button} onClick={onDone}>
        {s.t(M.cancel)}
      </button>
    </div>
  );
};
