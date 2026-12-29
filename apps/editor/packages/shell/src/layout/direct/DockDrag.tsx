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

// Docking by drag (the brief's 07.02, ch03 "Docking"): a tab is a drag
// handle. Pressing it does nothing visible; once the pointer has moved past
// a small threshold the drag starts:
//
// · the moving tab alone carries the floating shadow, and a ghost of its
//   name follows the pointer;
// · over a group's tab strip an insertion line marks the gap, over a group
//   a line marks the edge a new group would take, between groups or on
//   the bed below the last the same, and a label names the place ("Right ·
//   below Styles", "Right · Paragraph · after Text wrap");
// · a dock that holds no group, or one the user closed, opens a transient
//   drop strip while the drag lasts (the brief, ch03: a destination a dock
//   would hide is shown for the drag and closed when it ends);
// · Escape cancels and nothing changed (a gesture of the Escape arbiter,
//   editor ADR 1207, so the same press does nothing else); a drop is ONE
//   workspace undo step and the moved tab takes the focus. A drop that
//   would leave the tab where it is changes nothing.
//
// Where a tab can land is docking.ts's (pure); "Move panel…" offers the
// same places as a list (MovePanelDialog.tsx).

import { useStrings, type Strings } from "@paged-media/strings";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type PropsWithChildren,
} from "react";

import { useEscapeHandler } from "../../interaction/escape-arbiter";
import { useRegistryView } from "../../state/live";
import { useRegistries } from "../../state/registries-context";
import { useDirectLayout } from "./direct-layout-state";
import {
  dropTargetAt,
  toDestination,
  type DockGeometry,
  type DropPlace,
  type DropTarget,
  type GroupGeometry,
  type Rect,
} from "./docking";
import { DL } from "./messages";

/** How far the pointer moves before a press on a tab becomes a drag. */
export const DRAG_THRESHOLD_PX = 6;

interface DragState {
  readonly tabId: string;
  readonly x: number;
  readonly y: number;
  readonly target: DropTarget | null;
  readonly label: string | null;
}

interface DockingValue {
  /** The tab being dragged, or null. */
  readonly dragging: string | null;
  /** A pointer pressed a tab: it may become a drag. */
  press(e: ReactPointerEvent<HTMLElement>, tabId: string): void;
  /** The click after a drag belongs to the drag: true once, then false. */
  consumeClick(): boolean;
}

const DockingContext = createContext<DockingValue | null>(null);

const rectOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};

/** The docks as drawn under `root`: their groups, strips and tabs. */
export function readDockGeometry(root: Element): DockGeometry[] {
  return [...root.querySelectorAll("[data-dl-dock]")].map((dock) => ({
    side: dock.getAttribute("data-dl-dock") ?? "",
    rect: rectOf(dock),
    groups: [...dock.querySelectorAll("[data-dl-group]")].map(
      (g): GroupGeometry => {
        const header = g.querySelector("[data-dl-group-header]");
        return {
          id: g.getAttribute("data-dl-group") ?? "",
          rect: rectOf(g),
          header: header ? rectOf(header) : null,
          tabs: [...g.querySelectorAll("[data-dl-tab]")].map((t) => ({
            id: t.getAttribute("data-dl-tab") ?? "",
            rect: rectOf(t),
          })),
        };
      },
    ),
  }));
}

/** A place, worded: "Right · below Styles", "Right · Paragraph · after
 *  Text wrap". `groups` is the geometry (or any list of the drawn groups
 *  with their tabs), `moving` the dragged tab. */
export function describePlace(
  strings: Strings,
  place: DropPlace,
  groups: readonly { id: string; tabs: readonly { id: string }[] }[],
  moving: string,
  title: (id: string) => string,
): string {
  const side = strings.t(place.dock === "left" ? DL.sideLeft : DL.sideRight);
  const nameOf = (g: { tabs: readonly { id: string }[] } | undefined) =>
    g?.tabs[0] ? title(g.tabs[0].id) : "";
  if (place.kind === "tab") {
    const group = groups.find((g) => g.id === place.groupId);
    const tabs = (group?.tabs ?? []).map((t) => t.id);
    const end =
      place.before === null ? tabs.length : tabs.indexOf(place.before);
    const after = tabs.slice(0, Math.max(0, end)).filter((id) => id !== moving);
    const last = after[after.length - 1];
    return last === undefined
      ? strings.t(DL.dropFirst, { side, group: nameOf(group) })
      : strings.t(DL.dropAfter, {
          side,
          group: nameOf(group),
          tab: title(last),
        });
  }
  const i =
    place.before === null
      ? groups.length
      : groups.findIndex((g) => g.id === place.before);
  const above = groups[i - 1];
  const below = groups[i];
  if (above) return strings.t(DL.dropBelow, { side, group: nameOf(above) });
  if (below) return strings.t(DL.dropAbove, { side, group: nameOf(below) });
  return strings.t(DL.dropNewGroup, { side });
}

export function DockingProvider({ children }: PropsWithChildren) {
  const strings = useStrings();
  const layout = useDirectLayout();
  const panels = useRegistryView(useRegistries().panels);
  const [drag, setDrag] = useState<DragState | null>(null);
  const clickTaken = useRef(false);
  // The cancel of the drag in progress (null: none, or a press that has
  // not become a drag yet), for the Escape arbiter.
  const cancelDrag = useRef<(() => void) | null>(null);
  // The arrangement and the words of the latest render, for the window's
  // listeners of a drag in progress (written after render, ADR 229).
  const latest = useRef({ layout, strings });
  useLayoutEffect(() => {
    latest.current = { layout, strings };
  });

  const title = (id: string) => panels.get(id)?.title ?? id;

  const press = (e: ReactPointerEvent<HTMLElement>, tabId: string) => {
    if (e.button !== 0) return;
    const root = e.currentTarget.closest("[data-shell-body]") ?? document.body;
    const start = { x: e.clientX, y: e.clientY };
    let started = false;
    let target: DropTarget | null = null;
    let label: string | null = null;
    const update = (x: number, y: number) => {
      const docks = readDockGeometry(root);
      target = dropTargetAt({ x, y }, docks, tabId);
      const groups = docks.find((d) => d.side === target?.place.dock)?.groups;
      label = target
        ? describePlace(
            latest.current.strings,
            target.place,
            groups ?? [],
            tabId,
            title,
          )
        : null;
      setDrag({ tabId, x, y, target, label });
    };
    const onMove = (ev: PointerEvent) => {
      if (!started) {
        const dx = ev.clientX - start.x;
        const dy = ev.clientY - start.y;
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        started = true;
        cancelDrag.current = () => finish(false);
      }
      ev.preventDefault();
      update(ev.clientX, ev.clientY);
    };
    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onCancel, true);
      if (!started) return;
      cancelDrag.current = null;
      // The click that ends a drag is not a click on the tab.
      clickTaken.current = true;
      setTimeout(() => {
        clickTaken.current = false;
      }, 0);
      setDrag(null);
      if (!commit || !target) return;
      const { layout: live } = latest.current;
      const to = toDestination(live.workspace, target.place);
      if (to) live.moveTo(tabId, to, { announce: label ?? undefined });
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
  };

  // Escape belongs to a drag in progress: it restores, and the arbiter
  // lets nothing else act on the press.
  useEscapeHandler({
    id: "paged.workspace.dockDrag",
    tier: "gesture",
    isActive: () => cancelDrag.current !== null,
    resolve: () => cancelDrag.current?.(),
  });

  const value: DockingValue = {
    dragging: drag?.tabId ?? null,
    press,
    consumeClick: () => {
      const taken = clickTaken.current;
      clickTaken.current = false;
      return taken;
    },
  };
  return (
    <DockingContext.Provider value={value}>
      {children}
      {drag && <DropOverlay drag={drag} title={title(drag.tabId)} />}
    </DockingContext.Provider>
  );
}

function DropOverlay({ drag, title }: { drag: DragState; title: string }) {
  const line = drag.target?.line;
  return (
    <div aria-hidden data-dl-drop-overlay style={overlayStyle}>
      {line && (
        <div
          data-dl-drop-line
          style={{
            position: "fixed",
            left: line.x,
            top: line.y,
            width: line.w,
            height: line.h,
            background: "var(--pg-focus)",
            borderRadius: 1,
          }}
        />
      )}
      <div
        data-dl-drag-ghost
        style={{ ...ghostStyle, left: drag.x + 12, top: drag.y + 12 }}
      >
        <span style={{ fontWeight: 600 }}>{title}</span>
        {drag.label !== null && (
          <span data-dl-drop-label style={labelStyle}>
            {drag.label}
          </span>
        )}
      </div>
      {/* The place, for a screen reader, as it changes. */}
      <span role="status" style={visuallyHidden}>
        {drag.label ?? ""}
      </span>
    </div>
  );
}

/** The docking of the Direct Layout body this component is in, or null
 *  outside one (a group rendered on its own). */
export function useDocking(): DockingValue | null {
  return useContext(DockingContext);
}

const overlayStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 60,
  pointerEvents: "none",
};

const ghostStyle: CSSProperties = {
  position: "fixed",
  display: "flex",
  flexDirection: "column",
  gap: 2,
  padding: "6px 10px",
  borderRadius: "var(--density-panel-radius)",
  background: "var(--pg-panel)",
  border: "1px solid var(--pg-group-perimeter)",
  // The moving panel alone carries the floating shadow (07.02).
  boxShadow: "var(--shadow-floating)",
  color: "var(--pg-text-primary)",
  fontFamily: "var(--font-sans)",
  fontSize: "var(--dock-text)",
  whiteSpace: "nowrap",
};

const labelStyle: CSSProperties = {
  color: "var(--pg-link)",
  fontSize: "var(--dock-text-2)",
};

const visuallyHidden: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
};
