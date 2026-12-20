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

// The responsive allocator, live (allocator.ts; the brief, ch03): the
// Direct Layout body measures its own root, never the window, with a
// ResizeObserver, and hands the allocator what each region needs. What it
// answers hides into memory (`autoCollapsed` of the workspace state), never
// into the stored layout; what it stops hiding returns by itself.
//
// · The root's font size (large interface text), the density and the
//   rows as drawn go in; the browser's zoom is already in CSS px.
// · The bar's own allocation is the bar's (`chrome/control-bar/
//   bar-layout.ts`, editor ADR 1254): the mounted bar publishes its
//   required width and its allocator (`bar-allocation.ts`), and the step
//   that moves its groups to More asks that allocator; with no bar
//   mounted the bar hands in nothing.
// · The document row hands in its file switcher's widths (the document
//   tabs, editor ADR 1250): with one document there is nothing to condense.
// · Edit ▸ Settings ▸ "Adapt the workspace to the window" off: nothing is
//   hidden but what keeps the canvas at its floor (ADR 1208, amendment of
//   2026-12-18).

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { workspaceBarStoreOf } from "../../chrome/control-bar/bar-allocation";
import { useAdaptiveWorkspace } from "../../cockpit/adaptive-workspace";
import { TOUCH_TARGET_PX, useTouchSized } from "../../state/compact";
import { useDensity, type Density } from "../../state/density";
import { useDocumentSessions } from "../../state/documents/sessions";
import { useEditorScope } from "../../state/editor-scope";
import { useRegistryView } from "../../state/live";
import { useRegistries } from "../../state/registries-context";
import {
  allocateWorkspace,
  type Allocation,
  type AllocatorInput,
} from "./allocator";
import { groupRoom } from "./composition";
import { useDirectLayout } from "./direct-layout-state";
import { dockCollapseId, dockWidth, groupHeight } from "./layout-model";

/** The density presets' factors (ADR 1209, amendment of 2026-12-17). */
export const DENSITY_FACTOR: Readonly<Record<Density, number>> = {
  compact: 7 / 8,
  professional: 1,
  comfortable: 9 / 8,
};

/** The rows' heights at Standard density, when a row is there but not yet
 *  laid out (CSS px; the brief's 48, 76 and 40). */
const NOMINAL_ROWS = { header: 48, bar: 76, shelf: 40 };

/** The tool rail's width at Standard density (the brief's 54 px). */
export const NOMINAL_RAIL = 54;

/** The document row at Standard density (CSS px): the save state, the
 *  publication's readiness, Undo and Redo, Proof, and the space between
 *  them. The breadcrumb gives way to the tabs (globals.css). */
const DOCUMENT_ROW_CONTROLS = 430;

/** A document tab's least width, and the two buttons' beside the tabs (the
 *  list, and New document…). */
export const DOCUMENT_TAB_MIN_PX = 128;
export const DOCUMENT_LIST_PX = 72;

/** What a target for a coarse pointer adds (editor ADR 294). */
const TOUCH_EXTRA_PX = TOUCH_TARGET_PX - 28;

/** What the row needs with `count` documents open. For a coarse pointer a
 *  tab's cross is wider, and so are the save mark, Undo and Redo. */
export function documentRowWidths(
  count: number,
  factor: number,
  touch = false,
): AllocatorInput["documentRow"] {
  if (count < 2) return { controls: 0, tabsFull: 0, tabsCondensed: 0 };
  const extra = touch ? TOUCH_EXTRA_PX : 0;
  const tab = DOCUMENT_TAB_MIN_PX * factor + extra;
  const list = DOCUMENT_LIST_PX * factor;
  return {
    controls: DOCUMENT_ROW_CONTROLS * factor + 3 * extra,
    tabsFull: count * tab + list,
    tabsCondensed: tab + list,
    tab,
  };
}

/** What the allocator hides now (the bar's More, the file switcher). */
export function useWorkspaceAllocation(): Allocation {
  return useDirectLayout().allocation;
}

const heightOf = (root: Element, region: string, nominal: number): number => {
  const el = root.querySelector(`[data-dl-region="${region}"]`);
  if (!el) return 0;
  const h = el.getBoundingClientRect().height;
  return h > 0 ? h : nominal;
};

/** Measure `root` (the Direct body's element) and allocate the workspace
 *  into the workspace state (`allocation`, memory only). */
export function useAllocator(root: HTMLElement | null): void {
  const layout = useDirectLayout();
  const adaptive = useAdaptiveWorkspace();
  const density = DENSITY_FACTOR[useDensity()];
  const registries = useRegistries();
  const panels = useRegistryView(registries.panels);
  const features = useRegistryView(registries.features);
  const scope = useEditorScope();
  const documents = useDocumentSessions(scope).open.length;
  const touch = useTouchSized();
  // The bar's allocation (CB's call site): what the mounted bar published.
  const barStore = workspaceBarStoreOf(scope);
  const bar = useSyncExternalStore(
    barStore.subscribe,
    barStore.get,
    barStore.get,
  );
  const [size, setSize] = useState<readonly [number, number]>([0, 0]);

  useEffect(() => {
    if (!root) return;
    const measure = () => {
      const r = root.getBoundingClientRect();
      setSize((s) =>
        s[0] === r.width && s[1] === r.height ? s : [r.width, r.height],
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    return () => ro.disconnect();
  }, [root]);

  // The inputs of the latest render, for the measuring effect.
  const shows = (id: string) =>
    panels.get(id) !== undefined && features.allows("panel", id);
  const latest = useRef({ layout, shows, density });
  useLayoutEffect(() => {
    latest.current = { layout, shows, density };
  });

  const { workspace, keptOpen } = layout;
  const collapsed = layout.layout.collapsed;
  useEffect(() => {
    if (!root) return;
    const { layout: live, shows: drawn, density: d } = latest.current;
    const fontScale = (parseFloat(getComputedStyle(root).fontSize) || 16) / 16;
    const focused = document.activeElement;
    const docks = (["left", "right"] as const)
      .filter(
        (side) =>
          !live.layout.collapsed.includes(dockCollapseId(side)) &&
          (live.workspace.docks[side]?.groups ?? []).some((g) =>
            g.tabs.some((t) => drawn(t.id)),
          ),
      )
      .map((side) => ({
        side,
        width: dockWidth(live.workspace, side),
        keep: live.keptOpen.includes(dockCollapseId(side)),
        groups: (live.workspace.docks[side]?.groups ?? [])
          .filter(
            (g) =>
              g.tabs.some((t) => drawn(t.id)) &&
              !live.layout.collapsed.includes(g.id),
          )
          .map((g) => {
            const el = root.querySelector(
              `[data-dl-group="${CSS.escape(g.id)}"]`,
            );
            const shown = g.active ?? g.tabs[0]?.id;
            return {
              id: g.id,
              pinned: g.tabs.find((t) => t.id === shown)?.pinned === true,
              keep:
                live.keptOpen.includes(g.id) ||
                (focused !== null && el?.contains(focused) === true),
              // A group the user sized may be as low as any.
              min: groupHeight(g) === null ? groupRoom(g.id).min : undefined,
            };
          }),
      }));
    const next = allocateWorkspace({
      adaptive,
      width: size[0],
      height: size[1],
      fontScale,
      density: d,
      rows: {
        header: heightOf(root, "header", NOMINAL_ROWS.header * d),
        bar: heightOf(root, "bar", NOMINAL_ROWS.bar * d),
        shelf: heightOf(root, "shelf", NOMINAL_ROWS.shelf * d),
      },
      // With the form of a fill profile (editor ADR 294): the docks give
      // way to it as to the rail.
      railWidth:
        (root.querySelector('[data-dl-region="tool-rail"]')
          ? NOMINAL_RAIL * d
          : 0) +
        (root.querySelector("[data-form-column]")
          ? dockWidth(live.workspace, "form")
          : 0),
      docks,
      bar,
      documentRow: documentRowWidths(documents, d * fontScale, touch),
    });
    live.setAllocation(next);
  }, [
    root,
    size,
    adaptive,
    density,
    workspace,
    keptOpen,
    collapsed,
    bar,
    documents,
    touch,
  ]);
}
