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

// A narrow editor's menu bar (the Direct Layout brief's main header and
// its chapter 33: "Consolidate low-priority menu roots into a visible More
// menu before clipping"; "A narrow editor nests complete menus under More
// or Menu in the same order"). When the menus no longer fit their zone of
// the header, the bar keeps its first six menus and nests the rest, whole,
// under More; when that does not fit either, every menu sits under Menu. A
// contextual menu (Draw, Image) stays on the bar beside More, as the
// active editor's; under Menu it follows the others. Measured, not set by
// a width: German labels and enlarged text need the room they take.

import {
  useEffect,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
} from "react";

import { defineMessages } from "@paged-media/strings";

import {
  createValueStore,
  scoped,
  useEditorScope,
} from "../../state/editor-scope";
import type { MenuNode } from "./tree";

defineMessages("menu", {
  More: "More",
  Menu: "Menu",
});

/** How much of the bar fits: all of it, six menus and More, or Menu. */
export type MenuBarFit = "full" | "more" | "menu";

/** The menus the bar keeps beside More, in the bar's order. */
export const KEPT_BESIDE_MORE = 6;

/** One step narrower. */
export const narrower = (fit: MenuBarFit): MenuBarFit =>
  fit === "full" ? "more" : "menu";

type Menu = readonly [string, MenuNode[]];

const nested = (menus: readonly Menu[]): MenuNode[] =>
  menus.map(([label, nodes], i) => ({
    type: "submenu",
    label,
    children: nodes,
    order: i,
    group: "menus",
  }));

/** The bar's menus for `fit`: the core menus and the contextual ones,
 *  with those that do not fit nested, whole and in order. */
export function fitMenus(
  core: readonly Menu[],
  context: readonly Menu[],
  fit: MenuBarFit,
): { core: Menu[]; context: Menu[] } {
  if (fit === "full" || core.length + context.length <= 1)
    return { core: [...core], context: [...context] };
  if (fit === "menu")
    return { core: [["Menu", nested([...core, ...context])]], context: [] };
  if (core.length <= KEPT_BESIDE_MORE)
    return { core: [...core], context: [...context] };
  return {
    core: [
      ...core.slice(0, KEPT_BESIDE_MORE),
      ["More", nested(core.slice(KEPT_BESIDE_MORE))],
    ],
    context: [...context],
  };
}

/** Whether the bar's zone (the header's scroll box around it) clips it. */
const clipped = (zone: Element | null | undefined): boolean =>
  !!zone && zone.scrollWidth > zone.clientWidth + 1;

/** How much of each editor's bar fits: the bar measures it, the header's
 *  zone around the bar reads it. */
const BAR_FIT = scoped("menuBarFit", () =>
  createValueStore<MenuBarFit>("full"),
);

/**
 * How much of the bar fits, measured as the editor, the bar or its zone
 * resize: a zone that clips the bar nests one more step; an editor grown
 * wider than where it last nested tries the whole bar again (and nests
 * again if it must).
 */
export function useMenuBarFit(
  bar: HTMLElement | null,
  root: Element | null,
): MenuBarFit {
  const store = useEditorScope().get(BAR_FIT);
  const fit = useSyncExternalStore(store.subscribe, store.get, store.get);
  // The editor's width when the bar last nested a step.
  const nestedAtRef = useRef(Number.POSITIVE_INFINITY);
  useEffect(() => {
    if (!root || !bar || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const now = store.get();
      const width = root.getBoundingClientRect().width;
      if (clipped(bar.parentElement)) {
        if (now === "menu") return;
        nestedAtRef.current = width;
        store.set(narrower(now));
      } else if (now !== "full" && width > nestedAtRef.current) {
        nestedAtRef.current = Number.POSITIVE_INFINITY;
        store.set("full");
      }
    });
    observer.observe(root);
    observer.observe(bar);
    if (bar.parentElement) observer.observe(bar.parentElement);
    return () => observer.disconnect();
  }, [bar, root, store]);
  return fit;
}

/** The style of the header's zone around the bar, and of the header
 *  column that holds it: under Menu each keeps its content's width (the
 *  one trigger's), so a crowded header gives its room to the others first,
 *  never the whole menu away. (Above Menu they shrink, so the zone can
 *  clip the bar and the bar nest a step.) */
export function useMenuBarZoneStyle(base: CSSProperties): CSSProperties {
  const store = useEditorScope().get(BAR_FIT);
  const fit = useSyncExternalStore(store.subscribe, store.get, store.get);
  return fit === "menu" ? { ...base, minWidth: "max-content" } : base;
}
