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

// The paragraph a caret's tab stops belong to, and the text column it is
// set in (Direct Layout 17.14). The caret counts content units (UTF-8
// bytes, one per paragraph break); a story range counts characters, so
// the paragraph is addressed at the caret's character offset.
//
// The column (Direct Layout 17.14):
// tab stops are measured from its left edge, so the Tabs panel names it
// ("Column 2 of 2") and its ruler starts there. Read from the caret's
// frame: its bounds through its transform, its inset and its columns
// (equal widths, the gutter between). A rotated frame answers its
// axis-aligned box.

import type {
  CanvasClient,
  ContentSelection,
  ElementId,
  TabStopSpec,
  Value,
} from "@paged-media/client";
import { contentToChar, paragraphTexts } from "@paged-media/plugin-sdk";

import type { TabColumn } from "./tab-ruler-state";

const num = (v: Value | null | undefined): number | null =>
  v && (v.type === "length" || v.type === "number") && v.value !== null
    ? v.value
    : null;

/** The columns of a frame's text area: [left, width] each, page pt. */
export function columnsOf(
  left: number,
  width: number,
  count: number,
  gutter: number,
): Array<[number, number]> {
  const n = Math.max(1, Math.round(count));
  const w = (width - gutter * (n - 1)) / n;
  return Array.from({ length: n }, (_, i) => [left + i * (w + gutter), w]);
}

/** The column holding page-local `x`: the nearest when it is in a gutter. */
export function columnAt(
  columns: ReadonlyArray<[number, number]>,
  x: number,
): number {
  let best = 0;
  let distance = Infinity;
  columns.forEach(([l, w], i) => {
    const d = x < l ? l - x : x > l + w ? x - l - w : 0;
    if (d < distance) {
      distance = d;
      best = i;
    }
  });
  return best;
}

export async function readTabColumn(
  client: Pick<
    CanvasClient,
    "caretGeometry" | "elementGeometry" | "elementProperties"
  >,
  sel: ContentSelection,
): Promise<TabColumn | null> {
  const caret = await client.caretGeometry({ ...sel, end: sel.start });
  if (!caret?.frameId) return null;
  const frame: ElementId = { kind: "textFrame", id: caret.frameId };
  const [geometry, properties] = await Promise.all([
    client.elementGeometry([frame]),
    client.elementProperties(frame),
  ]);
  const item = geometry[0];
  if (!item) return null;
  const [top, left, bottom, right] = item.bounds;
  const [a, b, c, d, tx, ty] = item.itemTransform ?? [1, 0, 0, 1, 0, 0];
  const corners = [
    [left, top],
    [right, top],
    [left, bottom],
    [right, bottom],
  ].map(([x, y]) => [a * x + c * y + tx, b * x + d * y + ty]);
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const entry = (path: string) =>
    properties?.entries.find((e) => e.path === path)?.value ?? null;
  const inset = entry("frameInsetSpacing");
  const [it, il, , ir] = inset?.type === "bounds" ? inset.value : [0, 0, 0, 0];
  const count = num(entry("textFrameColumnCount")) ?? 1;
  const gutter = num(entry("textFrameColumnGutter")) ?? 12;
  const innerLeft = Math.min(...xs) + il;
  const innerWidth = Math.max(...xs) - Math.min(...xs) - il - ir;
  const columns = columnsOf(innerLeft, innerWidth, count, gutter);
  const index = columnAt(columns, caret.xPt);
  return {
    pageId: caret.pageId,
    frameId: caret.frameId,
    index: index + 1,
    count: columns.length,
    left: columns[index][0],
    width: columns[index][1],
    top: Math.min(...ys) + it,
  };
}

/** The caret's paragraph: where its stops are read and written. */
export interface CaretTabs {
  storyId: string;
  /** The caret as a story character offset. */
  char: number;
  stops: TabStopSpec[];
  /** Null when the column cannot be read (no frame: overset text). */
  column: TabColumn | null;
}

export async function readCaretTabs(
  client: Pick<
    CanvasClient,
    "send" | "caretGeometry" | "elementGeometry" | "elementProperties"
  >,
  sel: ContentSelection,
): Promise<CaretTabs> {
  const at = Math.min(sel.start, sel.end);
  const content = await client.send({
    kind: "requestStoryContent",
    payload: { storyId: sel.storyId },
  });
  if (content.kind !== "storyContentResult" || content.payload.content == null)
    throw new Error("the story cannot be read");
  const char = contentToChar(paragraphTexts(content.payload.content), at);
  const reply = await client.send({
    kind: "requestGet",
    payload: {
      address: `storyRange:${sel.storyId}@${char}..${char}`,
      path: "paragraphTabStops",
    },
  });
  if (reply.kind !== "propertyValue")
    throw new Error("the tab stops cannot be read");
  const value = reply.payload.value as Value | null;
  const stops = value?.type === "tabStops" ? value.value : [];
  const column = await readTabColumn(client, { ...sel, start: at, end: at })
    // An unreadable column leaves the stops editable, the ruler off.
    .catch(() => null);
  return { storyId: sel.storyId, char, stops, column };
}
