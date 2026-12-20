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

// What every view of the Pages module reads and does the same way: the
// page map, the viewed page (where the camera is, shown with an eye), the
// page selection (the pages picked, shown with a page) and the NAMED page
// the verbs act on, a pick, and the first heading on each page (its
// title in the list).

import {
  pickPage,
  useCurrentPage,
  useDocument,
  useEditorScope,
  usePageSelection,
  type PagePick,
} from "@paged-media/shell";

import { headingsOf } from "../page-headings";
import { usePageCamera, type PageCamera } from "./page-camera";
import type { MapPage, MapSpread, PageMap } from "./page-map";
import { namedTarget } from "./page-verbs";

export interface PagesModuleState {
  readonly map: PageMap;
  /** The document's page ids, in order. */
  readonly order: readonly string[];
  /** The page in view, null without pages. */
  readonly viewed: MapPage | null;
  /** The spread in view. */
  readonly viewedSpread: MapSpread | null;
  /** The page selection, in document order. */
  readonly picked: readonly string[];
  /** The page the verbs act on: the last page picked, else the viewed. */
  readonly target: MapPage | null;
  readonly camera: PageCamera;
  /** A click on a page: a plain one picks it and fits it; Shift and
   *  Cmd/Ctrl pick without moving the camera. */
  pick(id: string, how: PagePick): void;
  /** The page's first heading, "" when it has none. */
  titleOf(page: MapPage): string;
}

/** How a click picks: Shift extends, Cmd/Ctrl toggles, else replaces. */
export function pickOf(e: {
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
}): PagePick {
  return e.shiftKey ? "extend" : e.metaKey || e.ctrlKey ? "toggle" : "replace";
}

export function usePagesModuleState(map: PageMap): PagesModuleState {
  const scope = useEditorScope();
  const { resolution } = useDocument();
  const picked = usePageSelection();
  const current = useCurrentPage();
  const camera = usePageCamera();
  const order = map.pages.map((p) => p.id);
  const viewed = current.pageId
    ? (map.page.get(String(current.pageId)) ?? null)
    : null;
  const viewedSpread = viewed
    ? (map.spreads.find((s) => s.pages.some((p) => p.id === viewed.id)) ?? null)
    : null;
  const targetId = namedTarget(picked, viewed?.id ?? null);
  const headings = resolution ? headingsOf(resolution.numbering, order) : [];
  const titles = new Map<number, string>();
  for (const h of headings)
    if (!titles.has(h.pageIndex) && h.text.trim() !== "")
      titles.set(h.pageIndex, h.text.trim());
  return {
    map,
    order,
    viewed,
    viewedSpread,
    picked,
    target: targetId ? (map.page.get(targetId) ?? null) : null,
    camera,
    pick(id, how) {
      pickPage(scope, id, how, order);
      if (how === "replace") camera.fit([id], "fitPage");
    },
    titleOf: (page) => titles.get(page.position - 1) ?? "",
  };
}
