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

import { useSyncExternalStore, type ReactNode } from "react";

import type { PageId } from "@paged-media/client";
import { defineMessages, t } from "@paged-media/strings";

import { useCollection } from "../catalog/use-collection";
import {
  boxAround,
  pageNeighbours,
  spreadOnCanvas,
} from "../cockpit/canvas-frame/page-layout";
import type { OverlayContribution, OverlayProps } from "../registries/overlay";
import { useDocument } from "../state/document-context";
import { getViewToggle, subscribeViewToggles } from "../state/view-toggles";
import { useCamera } from "../state/camera-context";
import { useEditorScope } from "../state/editor-scope";
import { capitalise } from "../state/page-noun";
import { usePageWords } from "../state/page-words";
import { zoomTier } from "../state/semantic-zoom";
import { proofBox, type PageBleed } from "./proof-surface";

const M = defineMessages("shell.pageDecorations", {
  caption: "Page {n}",
  /** Under the noun the document declares for its pages (extensions ADR
   *  1111): "Slide 3". */
  captionNamed: "{noun} {n}",
  /** A page that is an artboard with a name of its own. */
  captionBoard: "Page {n}, {name}",
});

/** A caption's baseline under its page, CSS px: its 11 px type hangs from
 *  about 3 px under the edge to about 14 px (the descender of "Page"). */
export const CAPTION_BASELINE_PX = 11;

/** The pasteboard a caption needs under its page, CSS px: its own 14 px
 *  and 8 px clear of the page below, more than twice its 3 px from its
 *  own page, so it reads as the caption of the page above it and never
 *  of the next one. */
export const CAPTION_ROOM_PX = 22;

interface CaptionRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Where page `i`'s caption goes (editor ADR "Page lenses and semantic
 * zoom", UX audit F-57): close under the page while `CAPTION_ROOM_PX` of
 * pasteboard is free below it at `scale`, else beside its top corner,
 * outside the page, so it never lies on another page's content (the 24 pt
 * between two spreads are 2 px at 10 %): its left side, or its right one
 * when a facing page touches the left. A page between two others has no
 * side of its own, and no caption there.
 */
export function captionPlace(
  rects: ReadonlyArray<CaptionRect>,
  i: number,
  scale: number,
): "below" | "side" | "right" | null {
  const r = rects[i];
  if (!r) return "below";
  const bottom = r.y + r.h;
  let room = Infinity;
  rects.forEach((q, j) => {
    if (j === i) return;
    const overlapsX = q.x < r.x + r.w && q.x + q.w > r.x;
    if (overlapsX && q.y >= bottom) room = Math.min(room, q.y - bottom);
  });
  if (room * scale >= CAPTION_ROOM_PX) return "below";
  const beside = pageNeighbours(rects, i);
  if (!beside.left) return "side";
  return beside.right ? null : "right";
}

/** A caption beside its page starts this far from it, CSS px. */
const CAPTION_GAP_PX = 8;
/** A character of the caption's 11 px type at its widest, CSS px. */
const CAPTION_CHAR_PX = 6.5;

/**
 * What of a caption beside a page fits the `room` between the page and the
 * viewport's edge (CSS px): the words, the number alone (a phone fits a page
 * to its width, with 40 px at each side), or nothing. A caption is never
 * cut.
 */
export function captionThatFits(
  words: string,
  number: number,
  room: number,
): string | null {
  for (const text of [words, String(number)])
    if (CAPTION_GAP_PX + text.length * CAPTION_CHAR_PX <= room) return text;
  return null;
}

/** The arm of a bleed corner, CSS px. */
const BLEED_CORNER_PX = 14;

/**
 * The corners of each spread's bleed, as one path: how far artwork has to
 * run past the trim. The pages of a spread that touch share one outline; a
 * spread whose pages have no bleed has none.
 */
export function bleedCorners(
  rects: ReadonlyArray<CaptionRect>,
  bleeds: ReadonlyArray<PageBleed | undefined>,
  scale: number,
): string {
  const arm = BLEED_CORNER_PX / scale;
  const out: string[] = [];
  for (let i = 0; i < rects.length;) {
    const pages = spreadOnCanvas(rects, i);
    const trim = boxAround(pages.map((p) => rects[p]!))!;
    const box = boxAround(
      pages.map((p) =>
        proofBox(rects[p]!, bleeds[p], true, pageNeighbours(rects, p)),
      ),
    )!;
    i += pages.length;
    if (box.w - trim.w < 0.01 && box.h - trim.h < 0.01) continue;
    const [x1, y1] = [box.x + box.w, box.y + box.h];
    out.push(
      `M ${box.x} ${box.y + arm} V ${box.y} h ${arm}`,
      `M ${x1 - arm} ${box.y} H ${x1} v ${arm}`,
      `M ${x1} ${y1 - arm} V ${y1} h ${-arm}`,
      `M ${box.x + arm} ${y1} H ${box.x} v ${-arm}`,
    );
  }
  return out.join(" ");
}

/**
 * Per-page labels: "Page N" caption under the page (or beside it, when
 * zoomed too far out for the gap below), plus heading-
 * anchor badges (Tier 3 resolution data). The caption count comes
 * from the registry's `pageRects` map; anchor badges come from the
 * resolution table on DocumentContext, and only when View ▸ Show
 * heading anchors asks for them — they are a diagnostic of the
 * resolver, not chrome every document with a heading should wear. With
 * them the corners of each spread's bleed, except in an overview.
 */
function PageDecorationsRender(props: OverlayProps) {
  const { resolution } = useDocument();
  const scope = useEditorScope();
  const { noun, nameOf } = usePageWords();
  const showAnchors = useSyncExternalStore(
    (l) => subscribeViewToggles(scope, l),
    () => getViewToggle(scope, "headingAnchors"),
  );
  // Captions and badges are editing chrome: the overlay host hides them
  // in a proof (state/editing-aids.ts).
  const inv = 1 / props.camera.scale;
  const out: ReactNode[] = [];
  const pages = useCollection<PageBleed>("pages");
  const { viewportSize } = useCamera();

  const rects = [...props.pageRects.values()];
  if (pages && zoomTier(props.camera.scale) !== "overview") {
    const byId = new Map(pages.map((p) => [p.selfId, p]));
    const bleeds = [...props.pageRects.keys()].map((id) => byId.get(`${id}`));
    const d = bleedCorners(rects, bleeds, props.camera.scale);
    if (d) {
      out.push(
        <path
          key="bleed"
          data-bleed-corners=""
          d={d}
          fill="none"
          style={{ stroke: "var(--pg-muted-fg)" }}
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />,
      );
    }
  }
  let i = 0;
  for (const [pageId, r] of props.pageRects) {
    const place = captionPlace(rects, i, props.camera.scale);
    if (!place) {
      i += 1;
      continue;
    }
    const below = place === "below";
    const { x, anchor } = {
      below: { x: r.x + r.w / 2, anchor: "middle" as const },
      side: { x: r.x - CAPTION_GAP_PX * inv, anchor: "end" as const },
      right: {
        x: r.x + r.w + CAPTION_GAP_PX * inv,
        anchor: "start" as const,
      },
    }[place];
    const name = nameOf(`${pageId}`);
    const words = noun
      ? (name ?? t(M.captionNamed, { noun: capitalise(noun.one), n: i + 1 }))
      : name
        ? t(M.captionBoard, { n: i + 1, name })
        : t(M.caption, { n: i + 1 });
    // On an upright view: a turned page has its margins elsewhere.
    const { scale, tx, rotation } = props.camera;
    const text =
      below || rotation || !(viewportSize[0] > 0)
        ? words
        : captionThatFits(
            words,
            i + 1,
            place === "side"
              ? r.x * scale + tx
              : viewportSize[0] - (r.x + r.w) * scale - tx,
          );
    if (text === null) {
      i += 1;
      continue;
    }
    const y = r.y + (below ? r.h : 0) + CAPTION_BASELINE_PX * inv;
    out.push(
      <g
        key={`caption:${pageId}`}
        data-page-caption={i + 1}
        data-caption-place={place}
        transform={`translate(${x}, ${y}) scale(${inv})`}
      >
        <text
          textAnchor={anchor}
          fontSize={11}
          fontFamily="var(--font-sans)"
          fill="var(--canvas-surround-fg)"
        >
          {text}
        </text>
      </g>,
    );
    i += 1;
  }

  if (resolution && showAnchors) {
    out.push(...renderAnchorBadges(resolution, props, inv));
  }

  return <>{out}</>;
}

function renderAnchorBadges(
  resolution: NonNullable<ReturnType<typeof useDocument>["resolution"]>,
  props: OverlayProps,
  inv: number,
): ReactNode[] {
  type Entry = {
    anchorId: string;
    text: string;
    level: number;
    pageNumber: number;
  };
  const byPage = new Map<PageId, Entry[]>();
  for (const [anchorId, pos] of Object.entries(resolution.numbering)) {
    if (!pos.pageId) continue;
    const list = byPage.get(pos.pageId) ?? [];
    list.push({
      anchorId,
      text: pos.text ?? "",
      level: pos.level ?? 0,
      pageNumber: pos.pageNumber,
    });
    byPage.set(pos.pageId, list);
  }

  const badges: ReactNode[] = [];
  for (const [pageId, anchors] of byPage) {
    const r = props.pageRects.get(pageId);
    if (!r) continue;
    anchors.sort((a, b) => a.level - b.level);
    anchors.forEach((a, i) => {
      const cx = r.x + 8 * inv;
      const cy = r.y + (12 + i * 22) * inv;
      const trimmed = a.text.length > 28 ? `${a.text.slice(0, 27)}…` : a.text;
      const label = `${a.pageNumber} — ${trimmed}`;
      const labelWidthPx = 8 + label.length * 6.0;
      badges.push(
        <g
          key={`badge:${pageId}:${a.anchorId}`}
          data-anchor-badge={a.anchorId}
          transform={`translate(${cx}, ${cy}) scale(${inv})`}
        >
          <rect
            x={0}
            y={-9}
            width={labelWidthPx}
            height={16}
            rx={3}
            fill="var(--status-approved)"
            fillOpacity="0.92"
          />
          <text
            x={4}
            y={3}
            fontSize={10}
            fontFamily="var(--font-sans)"
            fill="white"
          >
            {label}
          </text>
        </g>,
      );
    });
  }
  return badges;
}

export const pageDecorationsContribution: OverlayContribution = {
  id: "paged.page-decorations",
  render: PageDecorationsRender,
  z: 50,
};
