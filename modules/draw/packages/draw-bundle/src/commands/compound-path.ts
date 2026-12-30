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

// COMPOUND PATHS: the engine's `makeCompoundPath` and `releaseCompoundPath`
// (engine ADR 1550), one undo step each. The readers below give the recipes
// that still compute their artwork here an element's contours on its page.

import type {
  BundleHost,
  Disposable,
  ElementId,
  Mutation,
  PathAnchorSpec,
} from "@paged-media/plugin-api";
import {
  applyAffine,
  type Affine,
  type AnchorTable,
  type AnchorTriple,
} from "@paged-media/vector-geometry";

import { pageOriginOf, type PageOrigin } from "../page-origin";
import { draw } from "./drawing";
import { supportsPathOps } from "./path-ops";

import { registerCommand } from "../command-registry";
import { defineMessages } from "@paged-media/strings";
import { hostHere } from "../open-document";

/** Command titles, message keys `registerCommand` reads in the editor's locale. */
const M = defineMessages("draw.compoundPath", {
  make: "Path: Make compound path",
  release: "Path: Release compound path",
});
export const COMPOUND_PATH_COMMAND_CATEGORY = "Path";

export const MAKE_COMPOUND_PATH_COMMAND_ID =
  "media.paged.draw.command.makeCompoundPath";
export const RELEASE_COMPOUND_PATH_COMMAND_ID =
  "media.paged.draw.command.releaseCompoundPath";

/** The contributed command ids, in registration order. */
export const COMPOUND_PATH_COMMAND_IDS = [
  MAKE_COMPOUND_PATH_COMMAND_ID,
  RELEASE_COMPOUND_PATH_COMMAND_ID,
];

// ------------------------------------------------------- wire builders
// Exported so the conformance spec asserts the EXACT wire shape the live
// commands emit (no second copy to drift from).

const specOf = (a: AnchorTriple): PathAnchorSpec => ({
  anchor: [a.anchor[0], a.anchor[1]],
  left: [a.left[0], a.left[1]],
  right: [a.right[0], a.right[1]],
});

/** `setElementProperty{ framePath }` — the whole-anchor-table replace
 *  door, contour boundaries included. */
export function framePathMutationFor(
  elementId: ElementId,
  table: AnchorTable,
): Mutation {
  return {
    op: "setElementProperty",
    args: {
      elementId,
      path: "framePath",
      value: {
        type: "framePath",
        value: {
          anchors: table.anchors.map(specOf),
          subpathStarts: [...table.subpathStarts],
        },
      },
    },
  };
}

/** The paint a released piece inherits from the element it came out of
 *  (Illustrator gives every released piece the compound's appearance). */
export interface CompoundPaint {
  fill: string | null;
  stroke: string | null;
  weight: number | null;
}

// ------------------------------------------------------ geometry reads

/** One selected element's contours, lifted into PAGE space (each
 *  element carries its own `ItemTransform`, so a merge has to agree on
 *  a space before it concatenates anything). */
export interface CompoundSource {
  id: ElementId;
  pageId: string;
  /** PAGE-space contours. */
  table: AnchorTable;
  /** The element's own transform as the geometry door reads it, page
   *  space (null = identity) — the survivor's is what page space is
   *  mapped BACK through on the write. */
  itemTransform: Affine | null;
  /** The page's origin in its spread, from the same read (`[0, 0]` on an
   *  engine that reports none). A NEW path that `framePath` re-tables
   *  needs its page-space table moved by it (`../page-origin.ts`). */
  pageOrigin: PageOrigin;
}

const toPage = (
  m: Affine | null,
  p: readonly [number, number],
): [number, number] =>
  m ? (applyAffine(m, p[0], p[1]) as [number, number]) : [p[0], p[1]];

/** Read `id`'s contours in PAGE space. Path-bearing elements come
 *  through `pathAnchors`; a BOUNDS-ONLY element (an IDML `<Rectangle>` /
 *  `<Oval>` with no `<PathGeometry>`) falls back to its four
 *  `elementGeometry` corners as one closed contour — the same fallback
 *  the appearance bake uses. Null = no readable geometry. */
export async function compoundSourceOf(
  host: BundleHost,
  id: ElementId,
): Promise<CompoundSource | null> {
  const read = await host.document.pathAnchors(id).catch(() => null);
  if (read && read.anchors.length >= 2) {
    // C-23 — see appearance-bake: the combine inserts onto a page.
    if (!read.pageId) return null;
    const m = (read.itemTransform ?? null) as Affine | null;
    return {
      id,
      pageId: read.pageId,
      itemTransform: m,
      pageOrigin: pageOriginOf(read),
      table: {
        anchors: read.anchors.map((a) => ({
          anchor: toPage(m, a.anchor),
          left: toPage(m, a.left),
          right: toPage(m, a.right),
        })),
        subpathStarts: [...read.subpathStarts],
        subpathOpen: read.subpathOpen ? [...read.subpathOpen] : undefined,
      },
    };
  }
  const items = await host.document.elementGeometry([id]).catch(() => []);
  const item = items[0];
  if (!item) return null;
  // C-23 — pasteboard source: this path inserts onto a page.
  if (!item.pageId) return null;
  const [top, left, bottom, right] = item.bounds;
  const m = (item.itemTransform ?? null) as Affine | null;
  const corners: [number, number][] = [
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
  ];
  return {
    id,
    pageId: item.pageId,
    itemTransform: m,
    pageOrigin: pageOriginOf(item),
    table: {
      anchors: corners.map((c) => {
        const p = toPage(m, c);
        return {
          anchor: p,
          left: [...p] as [number, number],
          right: [...p] as [number, number],
        };
      }),
      subpathStarts: [0],
      subpathOpen: [false],
    },
  };
}

/** The element's frame paint — what a released piece inherits. */
export async function compoundPaintOf(
  host: BundleHost,
  id: ElementId,
): Promise<CompoundPaint> {
  const out: CompoundPaint = { fill: null, stroke: null, weight: null };
  try {
    const props = await host.document.elementProperties(id);
    for (const e of props?.entries ?? []) {
      const v = e.value;
      if (!v) continue;
      if (e.path === "frameFillColor" && v.type === "colorRef")
        out.fill = v.value;
      else if (e.path === "frameStrokeColor" && v.type === "colorRef") {
        out.stroke = v.value;
      } else if (e.path === "frameStrokeWeight" && v.type === "length") {
        out.weight = v.value;
      }
    }
  } catch {
    /* defaults stand */
  }
  return out;
}

// ---------------------------------------------------------- appliers

/** The selected paths a compound command takes. */
const paths = (host: BundleHost): ElementId[] =>
  host.selection.get().filter(supportsPathOps);

/** Make one compound path of the selected paths: the first selected stays,
 *  with its look, and the others go into it. How many contours it has, or
 *  null when none was made. */
export async function applyMakeCompoundPath(
  host: BundleHost,
): Promise<number | null> {
  host = hostHere(host);
  const items = paths(host);
  if (items.length < 2) return null;
  const r = await draw(host, { op: "makeCompoundPath", args: { items } });
  if (!r.done) {
    host.log.info(`${MAKE_COMPOUND_PATH_COMMAND_ID}: ${r.why}`);
    return null;
  }
  await host.selection.set([items[0]!]);
  const made = await host.document.pathAnchors(items[0]!);
  return made?.subpathStarts.length ?? null;
}

/** Make each contour of the selected compound paths a path of its own; the
 *  made ones, which are selected with the paths they came off. */
export async function applyReleaseCompoundPath(
  host: BundleHost,
): Promise<ElementId[]> {
  host = hostHere(host);
  const items = paths(host);
  if (items.length === 0) return [];
  const r = await draw(host, { op: "releaseCompoundPath", args: { items } });
  if (!r.done) {
    host.log.info(`${RELEASE_COMPOUND_PATH_COMMAND_ID}: ${r.why}`);
    return [];
  }
  await host.selection.set([...host.selection.get(), ...r.made]);
  return r.made;
}

/** Register Make / Release compound path (the dash-command pattern). */
export function contributeCompoundPathCommands(host: BundleHost): Disposable {
  const disposers = [
    registerCommand(host, {
      id: MAKE_COMPOUND_PATH_COMMAND_ID,
      title: M.make,
      category: COMPOUND_PATH_COMMAND_CATEGORY,
      handler: () => applyMakeCompoundPath(host).then(() => undefined),
    }),
    registerCommand(host, {
      id: RELEASE_COMPOUND_PATH_COMMAND_ID,
      title: M.release,
      category: COMPOUND_PATH_COMMAND_CATEGORY,
      handler: () => applyReleaseCompoundPath(host).then(() => undefined),
    }),
  ];
  return {
    dispose() {
      for (const d of disposers) d.dispose();
    },
  };
}
