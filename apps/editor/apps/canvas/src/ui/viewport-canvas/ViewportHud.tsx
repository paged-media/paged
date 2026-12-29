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

// The developer readout over the canvas (`?debug=hud`): renderer, fps,
// layout cache, camera and the last hit.

import type {
  Camera,
  LayoutCacheStats,
  PageId,
  RunningHeader,
} from "@paged-media/client";
import { currentPageIndex, type SelectionState } from "@paged-media/shell";

import type { PageRect } from "../layout";

export function ViewportHud(props: {
  camera: Camera;
  pageCount: number;
  pageIds: ReadonlyArray<PageId>;
  pageRects: ReadonlyArray<PageRect>;
  selection: SelectionState | null;
  fps: number;
  gpuActive: boolean | null;
  anchorCount: number;
  footnoteCount: number;
  runningHeaders: ReadonlyArray<RunningHeader>;
  layoutCacheStats: LayoutCacheStats | null;
  /** The measured viewport, CSS px. */
  viewportSize: readonly [number, number];
}) {
  const sel = props.selection;
  const gpuBadge =
    props.gpuActive === null
      ? { label: "…", color: "var(--status-draft)" }
      : props.gpuActive
        ? { label: "GPU", color: "var(--status-approved)" }
        : { label: "CPU", color: "var(--status-review)" };
  const fpsColor =
    props.fps === 0
      ? "var(--status-draft)"
      : props.fps >= 55
        ? "var(--status-approved)"
        : props.fps >= 30
          ? "var(--status-review)"
          : "var(--status-error)";
  return (
    // data-viewport-hud: the films (tests/films) hide this readout by it.
    <div style={hudStyle} data-viewport-hud="">
      <span style={{ color: gpuBadge.color, fontWeight: 600 }}>
        {gpuBadge.label}
      </span>
      {props.fps > 0 && (
        <span style={{ color: fpsColor }}>{props.fps} fps</span>
      )}
      <span>{props.pageCount} pages</span>
      {props.layoutCacheStats &&
        props.layoutCacheStats.hits + props.layoutCacheStats.misses > 0 && (
          <CacheBadge stats={props.layoutCacheStats} />
        )}
      {props.anchorCount > 0 && (
        <span style={{ color: "var(--status-approved)" }}>
          {props.anchorCount} anchors
        </span>
      )}
      {props.footnoteCount > 0 && (
        <span style={{ color: "var(--status-progress)" }}>
          {props.footnoteCount} fn
        </span>
      )}
      {(() => {
        // The running header of the current page (the one shell rule,
        // `state/current-page.ts`) — a "where am I" anchor for long
        // documents.
        const currentIdx = Math.max(
          0,
          currentPageIndex(props.pageRects, props.camera, props.viewportSize),
        );
        const header = props.runningHeaders[currentIdx];
        if (header?.text) {
          const truncated =
            header.text.length > 24
              ? `${header.text.slice(0, 23)}…`
              : header.text;
          return (
            <span style={{ color: "var(--status-review)" }}>§ {truncated}</span>
          );
        }
        return null;
      })()}
      <span>{(props.camera.scale * 100).toFixed(0)}%</span>
      <span>
        {props.camera.tx.toFixed(0)}, {props.camera.ty.toFixed(0)}
      </span>
      {sel && (
        <span style={hudSelStyle}>
          {sel.hit.frameId
            ? `frame ${sel.hit.frameId}`
            : `page ${sel.pageId} (no frame)`}
        </span>
      )}
    </div>
  );
}

/**
 * Phase 4 Step 2 — visualise the per-paragraph layout cache win.
 *
 * Shows `hits/total` for the most recent mutation/undo/redo rebuild.
 * Green when ≥ 90% of paragraphs hit (typing-class edit), amber
 * 50-89% (style change or larger), red below 50% (cold or
 * thrashed cache).
 */
function CacheBadge(props: { stats: LayoutCacheStats }) {
  const total = props.stats.hits + props.stats.misses;
  if (total === 0) return null;
  const ratio = props.stats.hits / total;
  const color =
    ratio >= 0.9
      ? "var(--status-approved)"
      : ratio >= 0.5
        ? "var(--status-review)"
        : "var(--status-error)";
  const pct = Math.round(ratio * 100);
  const ms = props.stats.rebuildMs;
  // AC-E-1 budget — 32 ms per typed character. Green under, amber close,
  // red over.
  const msColor =
    ms <= 16
      ? "var(--status-approved)"
      : ms <= 32
        ? "var(--status-review)"
        : "var(--status-error)";
  return (
    <>
      <span
        style={{ color }}
        title={`layout cache: ${props.stats.hits} hits / ${props.stats.misses} misses (${props.stats.len} entries)`}
      >
        cache {pct}% ({props.stats.hits}/{total})
      </span>
      <span
        style={{ color: msColor }}
        title="last rebuild wall-clock; AC-E-1 budget = 32 ms"
      >
        {ms.toFixed(1)} ms
      </span>
    </>
  );
}

// Floating UI per the design system: an elevated surface with a
// hairline border (theme-aware, so the status tokens keep contrast
// in BOTH themes — the old dark glass washed them out on light).
const hudStyle: React.CSSProperties = {
  position: "absolute",
  bottom: 8,
  right: 8,
  display: "flex",
  gap: 12,
  background: "var(--elevated)",
  color: "var(--fg)",
  border: "1px solid var(--border)",
  padding: "4px 10px",
  borderRadius: 4,
  fontFamily: "var(--font-mono)",
  fontSize: "var(--dock-text-2)",
  pointerEvents: "none",
};

const hudSelStyle: React.CSSProperties = {
  color: "var(--status-review)", // amber — highlights the click result
};
