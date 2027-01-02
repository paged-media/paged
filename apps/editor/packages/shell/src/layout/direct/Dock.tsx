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

// A Direct Layout dock (brief ch07, 07.01): a column of panel groups on
// the dock bed. A group is a panel on the bed's gutter colour with the
// contact shadow on its perimeter; its header (GroupHeader) is the tab
// strip of the panels it holds, then "+" (add a panel to the group) and
// "⋯" (the group's panels when there are many, the shown panel's own
// commands, Move panel…, Collapse, Close). The
// pin (keep the shown panel open) shows while it holds; it and the collapse
// chevron otherwise come with the pointer or the focus. A group that is a
// labelled row begins with its chevron. The shown panel renders through
// the panel registry (PanelHost); a tab whose panel is not registered (a
// plugin that did not load, a panel this editor's features leave out) is
// not drawn, and stays in the stored layout.
//
// Every tab's panel stays mounted in a hidden <Activity> (ADR 240): switching tabs, collapsing a group or closing
// the dock hides a panel instead of unmounting it, so its settings and
// scroll survive (DL-07.01: a reopened tab keeps its width and settings).
// So do the panels only another workspace shows, once it has been on show:
// they wait, hidden, in their group (`parkedPanels`).
//
// The strip is an ARIA tablist (ADR 259): one tab stop, the arrows, Home
// and End move to and show a neighbour, Delete closes the tab. A tab is
// also a drag handle (DockDrag.tsx, DL-07.02).
//
// Between two open groups a separator resizes the upper one (a WAI-ARIA
// window splitter: its value is the group's height; the arrows, Shift for
// larger steps, Home and End to the bounds, Enter shares the height
// again); no group goes below its working minimum. Heights are stored in
// layout model v2, per tab.
//
// A group is a labelled row when the user collapsed it, or when the
// responsive allocator (allocator.ts) needed its height; a dock is a strip
// with a button when the user closed it, and a drawer over the canvas when
// the allocator needed its width. What the allocator hid comes back by
// itself when the room does (it is never stored).

import { useStrings } from "@paged-media/strings";
import {
  Activity,
  useEffect,
  useId,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { DOCK_MAX_PX } from "../../cockpit/dock-sizing";
import { DockSplitter } from "../../cockpit/DockSplitter";
import { PanelHost } from "../../cockpit/PanelHost";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { openPanelPicker } from "../../chrome/PanelPicker";
import { Icon } from "../../icons";
import { useEditorScope } from "../../state/editor-scope";
import { useRegistryView } from "../../state/live";
import { useRegistries } from "../../state/registries-context";
import { SelectionShown } from "../../state/selection-context";
import {
  PanelMenuEntries,
  PanelMenuHost,
  type PanelMenuItem,
} from "../panel-menu";
import { groupMinHeight } from "./allocator";
import { DEFAULT_DOCK_WIDTH, groupRoom, type DockSide } from "./composition";
import { useDirectLayout } from "./direct-layout-state";
import { useDocking } from "./DockDrag";
import {
  dockCollapseId,
  dockWidth,
  groupHeight,
  parkedPanels,
  type LayoutGroup,
} from "./layout-model";
import { DL } from "./messages";
import { LockedPanel, LockGlyph, LockMenuItems } from "./PanelLock";

/** A group with more panels than this lists them in "⋯" too: its strip
 *  no longer shows every tab. */
const LISTED_ABOVE = 4;

/** Scroll `strip` (and nothing around it) until its shown tab is in view. */
function revealActiveTab(strip: HTMLElement): void {
  const tab = strip.querySelector('[role="tab"][aria-selected="true"]');
  if (!tab) return;
  const view = strip.getBoundingClientRect();
  const at = tab.getBoundingClientRect();
  if (at.left < view.left || at.width > view.width)
    strip.scrollLeft += at.left - view.left;
  else if (at.right > view.right) strip.scrollLeft += at.right - view.right;
}

/** The panels a group may show: registered and offered by the features. */
function usePanelsShown() {
  const registries = useRegistries();
  const panels = useRegistryView(registries.panels);
  const features = useRegistryView(registries.features);
  return {
    panels,
    shows: (id: string) =>
      panels.get(id) !== undefined && features.allows("panel", id),
  };
}

export interface DockProps {
  side: DockSide;
  /** The groups' tab strips are hidden (the `panel-rail` alias, editor
   *  ADR 274 amendment): each group shows its panel without tabs. */
  stripHidden?: boolean;
  /** Hidden by style (Tab hides the panels; the Focus workspace). */
  hidden?: boolean;
}

export function Dock({ side, stripHidden = false, hidden = false }: DockProps) {
  const strings = useStrings();
  const { workspace, layout, keptOpen, resizeDock, setClosed, keepOpen } =
    useDirectLayout();
  const { shows } = usePanelsShown();
  const docking = useDocking();
  const dragging = docking?.dragging != null;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const dock = workspace.docks[side];
  const groups = (dock?.groups ?? []).filter((g) =>
    g.tabs.some((t) => shows(t.id)),
  );
  const width = dockWidth(workspace, side);
  const domId = `${useId()}-${side}-dock`;
  const label = strings.t(side === "left" ? DL.leftDock : DL.rightDock);
  const id = dockCollapseId(side);
  const closed = layout.collapsed.includes(id);
  const drawer =
    !closed && layout.autoCollapsed.includes(id) && !keptOpen.includes(id);
  // A drawer closes when the room comes back or the dock is closed.
  if (!drawer && drawerOpen) setDrawerOpen(false);

  if (groups.length === 0) {
    // Nothing to show; while a tab is dragged the dock is a destination
    // all the same (the brief, ch03: a transient open destination).
    if (!dragging || hidden) return null;
    return (
      <aside
        data-dl-dock={side}
        data-dl-transient=""
        aria-label={label}
        style={transientStyle}
      >
        {strings.t(DL.dropHere, { side: label })}
      </aside>
    );
  }

  const splitter = (
    <DockSplitter
      dock={side}
      side={side === "left" ? "start" : "end"}
      width={width}
      max={DOCK_MAX_PX}
      label={label}
      controls={domId}
      defaultWidth={DEFAULT_DOCK_WIDTH[side]}
      onResize={(px) => resizeDock(side, px)}
    />
  );
  const column = (
    <DockColumn
      side={side}
      groups={groups}
      stripHidden={stripHidden}
      shown={!hidden && ((!closed && !drawer) || drawerOpen)}
    />
  );
  const region = side === "left" ? "left-dock" : "right-dock";

  // One tree whatever the dock's state, so its panels stay mounted (and
  // keep their own state) while it is closed or a drawer: a strip with the
  // dock's button when it is not docked, then the dock itself, docked,
  // over the canvas as an open drawer, or hidden. While a tab is dragged a
  // closed dock's strip is a destination (a new group at its end).
  const away = closed || drawer;
  const open = drawer && (drawerOpen || dragging);
  const docked = !away;
  return (
    <div
      style={{ ...stripHolderStyle, display: hidden ? "none" : "flex" }}
      data-dl-dock-state={closed ? "closed" : drawer ? "drawer" : undefined}
    >
      {away && (
        <div
          data-dl-dock={closed && dragging ? side : undefined}
          style={collapsedStripStyle(closed && dragging)}
        >
          <button
            type="button"
            data-dl-show-dock={side}
            aria-expanded={open}
            aria-controls={domId}
            aria-label={strings.t(DL.showDock, { dock: label })}
            title={strings.t(DL.showDock, { dock: label })}
            onClick={() => {
              if (closed) setClosed(id, false);
              else if (drawerOpen) setDrawerOpen(false);
              else setDrawerOpen(true);
            }}
            style={iconButtonStyle}
          >
            <Icon
              name={side === "left" ? "ui-dock-left" : "ui-dock-right"}
              size={16}
            />
          </button>
          {closed && dragging && (
            <span style={verticalLabelStyle}>
              {strings.t(DL.dropHere, { side: label })}
            </span>
          )}
        </div>
      )}
      {side === "right" && docked && splitter}
      <aside
        id={domId}
        aria-label={label}
        data-dl-region={region}
        data-dl-dock={docked || open ? side : undefined}
        data-dl-drawer-dock={drawer ? "" : undefined}
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) {
            e.stopPropagation();
            setDrawerOpen(false);
          }
        }}
        style={{
          ...dockStyle,
          width,
          display: !hidden && (docked || open) ? "flex" : "none",
          ...(open ? drawerStyle(side) : {}),
        }}
      >
        {column}
        {drawer && (
          <button
            type="button"
            data-dl-pin-dock={side}
            onClick={() => {
              keepOpen(id);
              setDrawerOpen(false);
            }}
            style={pinDockStyle}
          >
            <Icon name="ui-pin" size={14} />
            {strings.t(DL.keepDocked)}
          </button>
        )}
      </aside>
      {side === "left" && docked && splitter}
    </div>
  );
}

/** The groups of a dock, top to bottom, with a separator between two
 *  open ones. */
function DockColumn({
  side,
  groups,
  stripHidden,
  shown,
}: {
  side: DockSide;
  groups: readonly LayoutGroup[];
  stripHidden: boolean;
  /** Is the dock on show? The panels of one that is not follow nothing. */
  shown: boolean;
}) {
  const { layout, keptOpen, workspace, leftBehind } = useDirectLayout();
  const parked = parkedPanels(workspace, leftBehind, side);
  const isCollapsed = (g: LayoutGroup) =>
    layout.collapsed.includes(g.id) ||
    (layout.autoCollapsed.includes(g.id) && !keptOpen.includes(g.id));
  const items: ReactNode[] = [];
  groups.forEach((g, i) => {
    const collapsed = isCollapsed(g);
    const prev = groups[i - 1];
    if (prev && !collapsed && !isCollapsed(prev))
      items.push(
        <GroupSplitter key={`split-${g.id}`} upper={prev} lower={g} />,
      );
    items.push(
      <PanelGroup
        key={g.id}
        side={side}
        group={g}
        stripHidden={stripHidden}
        shown={shown}
        collapsed={collapsed}
        parked={parked.get(g.id)}
      />,
    );
  });
  // A group only another workspace has: its panels, hidden.
  for (const [id, panels] of parked)
    if (!groups.some((g) => g.id === id))
      items.push(
        <PanelGroup
          key={id}
          side={side}
          group={{ id, active: null, tabs: [] }}
          stripHidden
          shown={shown}
          collapsed={false}
          parked={panels}
        />,
      );
  return <>{items}</>;
}

function PanelGroup({
  group,
  stripHidden,
  shown,
  collapsed,
  parked = [],
}: {
  side: DockSide;
  group: LayoutGroup;
  stripHidden: boolean;
  shown: boolean;
  collapsed: boolean;
  /** Panels another workspace shows here, kept mounted and hidden. */
  parked?: readonly string[];
}) {
  const { shows, panels } = usePanelsShown();
  const tabs = group.tabs.filter((t) => shows(t.id));
  const mounted = [...tabs.map((t) => t.id), ...parked.filter(shows)];
  const active =
    group.active !== null && tabs.some((t) => t.id === group.active)
      ? group.active
      : (tabs[0]?.id ?? null);
  const ids = useId();
  const tabDomId = (id: string) => `${ids}-tab-${id}`;
  const panelDomId = (id: string) => `${ids}-panel-${id}`;
  const height = groupHeight({ ...group, active });
  const room = groupRoom(group.id);
  // The shown panel's own entries of "⋯" (panel-kit's PanelMenu), read when
  // the menu opens.
  const [menus] = useState(() => new PanelMenus());
  return (
    <section
      // A group only another workspace has is no place in this one.
      data-dl-group={tabs.length > 0 ? group.id : undefined}
      data-dl-collapsed={collapsed || undefined}
      aria-label={panels.get(active ?? "")?.title}
      style={{
        ...groupStyle,
        ...(tabs.length === 0 ? { display: "none" } : {}),
        flex: collapsed
          ? "0 0 auto"
          : height === null
            ? `${room.share} ${room.share} ${room.height}px`
            : `0 1 ${height}px`,
        minHeight: collapsed ? undefined : minHeightOf({ ...group, active }),
      }}
    >
      {/* The tabs name the panels to the eye; a heading list names the one
          on show (ADR 259). */}
      {active !== null && (
        <h2 className="sr-only">{panels.get(active)?.title}</h2>
      )}
      {(!stripHidden || collapsed) && (
        <GroupHeader
          group={group}
          tabs={tabs.map((t) => t.id)}
          active={active}
          collapsed={collapsed}
          tabDomId={tabDomId}
          panelDomId={panelDomId}
          menus={menus}
        />
      )}
      <div style={{ ...contentStyle, display: collapsed ? "none" : "flex" }}>
        {mounted.map((id) => (
          <Activity
            key={id}
            mode={shown && id === active && !collapsed ? "visible" : "hidden"}
            name={id}
          >
            <div
              role={stripHidden ? undefined : "tabpanel"}
              id={panelDomId(id)}
              aria-labelledby={stripHidden ? undefined : tabDomId(id)}
              data-dl-id={id}
              data-dl-content=""
              style={panelStyle}
            >
              <SelectionShown shown={id === active && !collapsed}>
                <PanelMenuHost value={stripHidden ? null : menus.of(id)}>
                  <LockedPanel panelId={id}>
                    <PanelHost id={id} />
                  </LockedPanel>
                </PanelMenuHost>
              </SelectionShown>
            </div>
          </Activity>
        ))}
      </div>
    </section>
  );
}

/** The least height of an open group: what it needs to be worth showing,
 *  and for one the user sized what any group needs. */
const minHeightOf = (group: LayoutGroup): number =>
  groupMinHeight(
    1,
    1,
    groupHeight(group) === null ? groupRoom(group.id).min : undefined,
  );

/** What each panel of a group puts in the group's "⋯" while it shows. */
class PanelMenus {
  private readonly read = new Map<string, () => readonly PanelMenuItem[]>();
  private readonly hosts = new Map<
    string,
    (read: () => readonly PanelMenuItem[]) => () => void
  >();

  /** Where panel `id` offers its entries (one function per panel). */
  of(id: string): (read: () => readonly PanelMenuItem[]) => () => void {
    let host = this.hosts.get(id);
    if (!host) {
      host = (read) => {
        this.read.set(id, read);
        return () => {
          if (this.read.get(id) === read) this.read.delete(id);
        };
      };
      this.hosts.set(id, host);
    }
    return host;
  }

  items(id: string | null): readonly PanelMenuItem[] {
    return (id === null ? undefined : this.read.get(id)?.()) ?? [];
  }
}

/** The separator between two open groups: it resizes the upper one. */
function GroupSplitter({
  upper,
  lower,
}: {
  upper: LayoutGroup;
  lower: LayoutGroup;
}) {
  const strings = useStrings();
  const { resizeGroup } = useDirectLayout();
  const { panels } = usePanelsShown();
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  // What the two groups measure (before the first observation: 0). The
  // separator sits in a zero-height holder between them.
  const [measured, setMeasured] = useState({ upper: 0, lower: 0 });
  useEffect(() => {
    const holder = el?.parentElement;
    const above = holder?.previousElementSibling as HTMLElement | null;
    const below = holder?.nextElementSibling as HTMLElement | null;
    if (!above || !below || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const next = {
        upper: above.getBoundingClientRect().height,
        lower: below.getBoundingClientRect().height,
      };
      setMeasured((m) =>
        m.upper === next.upper && m.lower === next.lower ? m : next,
      );
    };
    const ro = new ResizeObserver(measure);
    ro.observe(above);
    ro.observe(below);
    return () => ro.disconnect();
  }, [el]);
  const min = groupMinHeight();
  const stored = groupHeight(upper);
  const now = Math.round(stored ?? measured.upper);
  const room = measured.upper + measured.lower;
  const max = Math.max(
    min,
    Math.round(room > 0 ? room - minHeightOf(lower) : 4000),
  );
  const [drag, setDrag] = useState<{ y: number; height: number } | null>(null);
  const clamp = (px: number) => Math.round(Math.max(min, Math.min(max, px)));
  const name = panels.get(upper.active ?? upper.tabs[0]?.id ?? "")?.title ?? "";
  return (
    <div style={splitterHolderStyle}>
      <div
        ref={setEl}
        role="separator"
        aria-orientation="horizontal"
        aria-label={strings.t(DL.resizeGroup, { panel: name })}
        aria-valuenow={Math.max(min, now)}
        aria-valuemin={min}
        aria-valuemax={max}
        tabIndex={0}
        data-dl-group-splitter={upper.id}
        data-dl-lower={lower.id}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture?.(e.pointerId);
          setDrag({ y: e.clientY, height: Math.max(min, now) });
        }}
        onPointerMove={(e) => {
          if (!drag) return;
          resizeGroup(upper.id, clamp(drag.height + e.clientY - drag.y));
        }}
        onPointerUp={() => setDrag(null)}
        onPointerCancel={() => setDrag(null)}
        onDoubleClick={() => resizeGroup(upper.id, null)}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 40 : 8;
          const base = Math.max(min, now);
          let next: number | null | undefined;
          if (e.key === "ArrowUp") next = clamp(base - step);
          else if (e.key === "ArrowDown") next = clamp(base + step);
          else if (e.key === "Home") next = min;
          else if (e.key === "End") next = max;
          else if (e.key === "Enter") next = null;
          if (next === undefined) return;
          e.preventDefault();
          e.stopPropagation();
          resizeGroup(upper.id, next);
        }}
        className="pg-dock-splitter"
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: -3,
          height: 6,
          cursor: "row-resize",
          touchAction: "none",
        }}
      />
    </div>
  );
}

export function GroupHeader({
  group,
  tabs,
  active,
  collapsed = false,
  tabDomId,
  panelDomId,
  menus,
}: {
  group: LayoutGroup;
  /** The tabs drawn (registered and offered), in order. */
  tabs: readonly string[];
  active: string | null;
  /** The group is a labelled row: its content is hidden. */
  collapsed?: boolean;
  tabDomId: (id: string) => string;
  panelDomId: (id: string) => string;
  /** The panels' own entries of "⋯". */
  menus?: PanelMenus;
}) {
  const strings = useStrings();
  const layout = useDirectLayout();
  const docking = useDocking();
  const { panels } = usePanelsShown();
  const scope = useEditorScope();
  const [stripEl, setStripEl] = useState<HTMLDivElement | null>(null);
  const title = (id: string) => panels.get(id)?.title ?? id;
  // Two tabs of one name beside each other keep their full names.
  const tabName = (id: string) => {
    const short = panels.get(id)?.tabTitle;
    if (short === undefined) return title(id);
    const alike = tabs.filter((t) => panels.get(t)?.tabTitle === short);
    return alike.length > 1 ? title(id) : short;
  };
  const activeTab = group.tabs.find((t) => t.id === active);
  const pinned = activeTab?.pinned === true;
  const [items, setItems] = useState<readonly PanelMenuItem[]>([]);

  // A change of the arrangement asks for the focus on a tab (the one shown
  // after a close, the one added or moved): it lands on that tab in this
  // strip.
  const request = layout.focusRequest;
  useEffect(() => {
    if (!request || !stripEl) return;
    const target = stripEl.querySelector<HTMLElement>(
      `[data-dl-tab="${CSS.escape(request.tabId)}"]`,
    );
    target?.focus();
  }, [request, stripEl]);

  // The shown tab stays in view: when another is shown, when the tabs
  // change, and when the strip is resized (or first gets a size).
  const order = tabs.join("|");
  useEffect(() => {
    if (!stripEl) return;
    revealActiveTab(stripEl);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => revealActiveTab(stripEl));
    ro.observe(stripEl);
    return () => ro.disconnect();
  }, [stripEl, active, order]);

  /** A tab of a labelled row opens its group as it shows. */
  const show = (id: string) => {
    if (collapsed) layout.setClosed(group.id, false);
    layout.activate(id);
  };
  const focusTab = (id: string) => {
    show(id);
    stripEl
      ?.querySelector<HTMLElement>(`[data-dl-tab="${CSS.escape(id)}"]`)
      ?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = active === null ? -1 : tabs.indexOf(active);
    if (i < 0) return;
    let next: string | undefined;
    if (e.key === "ArrowRight") next = tabs[(i + 1) % tabs.length];
    else if (e.key === "ArrowLeft")
      next = tabs[(i - 1 + tabs.length) % tabs.length];
    else if (e.key === "Home") next = tabs[0];
    else if (e.key === "End") next = tabs[tabs.length - 1];
    else if (e.key === "Delete" && active !== null) {
      e.preventDefault();
      layout.close(active);
      return;
    }
    if (next === undefined) return;
    e.preventDefault();
    focusTab(next);
  };
  // The group is named by the panel it shows, as its splitter and "⋯" are.
  const groupName = title(active ?? tabs[0] ?? "");
  const dockSide =
    (Object.entries(layout.workspace.docks).find(([, d]) =>
      d.groups.some((g) => g.id === group.id),
    )?.[0] as DockSide | undefined) ?? "right";

  const collapseLabel = strings.t(
    collapsed ? DL.expandGroup : DL.collapseGroup,
    { panel: groupName },
  );
  const collapse = (
    <button
      type="button"
      data-dl-collapse-group={group.id}
      aria-expanded={!collapsed}
      aria-label={collapseLabel}
      title={collapseLabel}
      onClick={() => layout.setClosed(group.id, !collapsed)}
      className="pg-dock-tool"
      data-quiet={collapsed ? undefined : "focus"}
    >
      <Icon
        name={collapsed ? "ui-chevron-right" : "ui-chevron-down"}
        size={14}
      />
    </button>
  );

  return (
    <div data-dl-group-header style={collapsed ? rowHeaderStyle : headerStyle}>
      {/* A labelled row opens from its start; an open group's tabs begin at
          the panel's inset, and its chevron waits with the tools. */}
      {collapsed && <span style={rowChevronStyle}>{collapse}</span>}
      <div
        ref={setStripEl}
        role="tablist"
        aria-label={strings.t(DL.groupTabs)}
        onKeyDown={onKeyDown}
        style={collapsed ? rowStripStyle : stripStyle}
      >
        {tabs.map((id) => {
          const on = id === active;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              id={tabDomId(id)}
              aria-selected={on}
              aria-controls={panelDomId(id)}
              tabIndex={on ? 0 : -1}
              data-dl-tab={id}
              data-dl-id={id}
              data-active={on || undefined}
              data-dl-moving={docking?.dragging === id || undefined}
              title={title(id)}
              onPointerDown={(e) => docking?.press(e, id)}
              onClick={() => {
                if (docking?.consumeClick()) return;
                show(id);
              }}
              className="pg-dock-tab"
            >
              <span className="pg-dock-tab-label">
                <span className="pg-dock-tab-name">{tabName(id)}</span>
                <LockGlyph panelId={id} />
              </span>
            </button>
          );
        })}
      </div>
      <div style={toolsStyle}>
        {!collapsed && collapse}
        {active !== null && (
          <button
            type="button"
            data-dl-pin
            aria-pressed={pinned}
            aria-label={strings.t(DL.keepOpen)}
            title={strings.t(DL.keepOpen)}
            onClick={() => layout.togglePin(active)}
            className="pg-dock-tool"
            data-quiet={pinned ? undefined : "hover"}
          >
            <Icon name="ui-pin" size={17} />
          </button>
        )}
        <button
          type="button"
          data-dl-add-panel
          aria-haspopup="dialog"
          aria-label={strings.t(DL.addPanel)}
          title={strings.t(DL.addPanel)}
          onClick={() => openPanelPicker(scope, group.id)}
          className="pg-dock-tool"
        >
          <Icon name="ui-plus" size={18} />
        </button>
        {active !== null && (
          <DropdownMenu
            onOpenChange={(open) => {
              if (open) setItems(collapsed ? [] : (menus?.items(active) ?? []));
            }}
          >
            <DropdownMenuTrigger
              data-dl-group-more
              aria-label={strings.t(DL.moreActions, { panel: title(active) })}
              title={strings.t(DL.moreActions, { panel: title(active) })}
              className="pg-dock-tool"
            >
              <Icon name="ui-dots" size={18} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={4}>
              {tabs.length > LISTED_ABOVE && (
                <>
                  <DropdownMenuLabel>
                    {strings.t(DL.groupTabs)}
                  </DropdownMenuLabel>
                  {tabs.map((id) => (
                    <DropdownMenuCheckboxItem
                      key={id}
                      data-dl-show-tab={id}
                      checked={id === active}
                      onSelect={() => show(id)}
                    >
                      {title(id)}
                    </DropdownMenuCheckboxItem>
                  ))}
                  <DropdownMenuSeparator />
                </>
              )}
              {items.length > 0 && (
                <>
                  <PanelMenuEntries items={items} />
                  <DropdownMenuSeparator />
                </>
              )}
              <LockMenuItems panelId={active} />
              <DropdownMenuItem
                data-dl-move={active}
                onSelect={() => layout.requestMove(active)}
              >
                {strings.t(DL.movePanel, { panel: title(active) })}
              </DropdownMenuItem>
              <DropdownMenuItem
                data-dl-collapse={group.id}
                onSelect={() => layout.setClosed(group.id, !collapsed)}
              >
                {collapseLabel}
              </DropdownMenuItem>
              {/* The pin's command too: under a coarse pointer the header
                  keeps only "+" and "⋯", so the tabs keep their room. */}
              {!collapsed && (
                <DropdownMenuCheckboxItem
                  data-dl-pin-item={active}
                  checked={pinned}
                  onSelect={() => layout.togglePin(active)}
                >
                  {strings.t(DL.keepOpen)}
                </DropdownMenuCheckboxItem>
              )}
              <DropdownMenuItem
                data-dl-hide-dock={dockSide}
                onSelect={() =>
                  layout.setClosed(dockCollapseId(dockSide), true)
                }
              >
                {strings.t(DL.hideDock, {
                  dock: strings.t(
                    dockSide === "left" ? DL.leftDock : DL.rightDock,
                  ),
                })}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                data-dl-close={active}
                onSelect={() => layout.close(active)}
              >
                {strings.t(DL.closePanel, { panel: title(active) })}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  );
}

// ── visuals: theme roles and density variables only ──────────────────

const dockStyle: CSSProperties = {
  position: "relative",
  flexShrink: 0,
  flexDirection: "column",
  gap: "var(--density-dock-gutter)",
  padding: "var(--density-dock-gutter)",
  minHeight: 0,
  background: "var(--pg-dock-bed)",
  // Groups kept open (or all of them, where the workspace does not adapt)
  // can need more height than a short window has: the dock scrolls then.
  overflowX: "hidden",
  overflowY: "auto",
};

/** In the middle of the one gutter between two groups: it takes back the
 *  column's gap on its other side. */
const splitterHolderStyle: CSSProperties = {
  position: "relative",
  height: 0,
  flexShrink: 0,
  marginBlock: "calc(var(--density-dock-gutter) / -2)",
  zIndex: 5,
};

const groupStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  background: "var(--pg-panel)",
  border: "1px solid var(--pg-group-perimeter)",
  borderRadius: "var(--density-panel-radius)",
  boxShadow: "var(--shadow-contact)",
  // Clipped, never scrolled: bringing a control into view scrolls the
  // panel's own content, not the group's tabs out of sight.
  overflow: "clip",
};

const headerStyle: CSSProperties = {
  display: "flex",
  alignItems: "stretch",
  flexShrink: 0,
  height: "var(--density-panel-header-h)",
  background: "var(--pg-panel-header)",
  borderBottom: "1px solid var(--pg-group-perimeter)",
};

/** A labelled row: nothing stands under it to be divided from. */
const rowHeaderStyle: CSSProperties = { ...headerStyle, borderBottom: "none" };

const stripStyle: CSSProperties = {
  display: "flex",
  alignItems: "stretch",
  flex: 1,
  minWidth: 0,
  // The first tab's words stand at the panel's inset (a tab pads by 10 px).
  paddingInlineStart: "calc(var(--density-pad, 12px) - 10px)",
  overflowX: "auto",
  scrollbarWidth: "none",
};

const rowStripStyle: CSSProperties = { ...stripStyle, paddingInlineStart: 0 };

// No overlap with the first tab: a tab over its edge left less than a
// target's 24 px of it to press (WCAG 2.5.8, axe's target-size).
const rowChevronStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  paddingInlineStart: 6,
};

const toolsStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  paddingInline: "2px 6px",
  flexShrink: 0,
};

const iconButtonStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 24,
  height: 24,
  padding: 0,
  border: "none",
  borderRadius: "var(--density-field-radius)",
  background: "transparent",
  color: "var(--pg-text-secondary)",
  cursor: "pointer",
};

const contentStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
};

const panelStyle: CSSProperties = {
  // What a panel places absolutely scrolls with it.
  position: "relative",
  flex: 1,
  minHeight: 0,
  overflow: "auto",
  // A field the focus scrolls to keeps its whole ring in view.
  scrollPaddingBlock: 8,
  color: "var(--pg-text-primary)",
  // The one base size of a dock's panels (the brief, §04): what a panel
  // does not size is this, never the page's 16 px.
  fontFamily: "var(--font-sans)",
  fontSize: "var(--dock-text, 14px)",
  lineHeight: 18 / 14,
};

const transientStyle: CSSProperties = {
  flexShrink: 0,
  width: 120,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 8,
  textAlign: "center",
  background: "var(--pg-dock-bed)",
  border: "1px dashed var(--pg-focus)",
  color: "var(--pg-text-secondary)",
  fontSize: "var(--dock-text-2)",
};

const stripHolderStyle: CSSProperties = {
  position: "relative",
  flexShrink: 0,
  minHeight: 0,
};

function collapsedStripStyle(destination: boolean): CSSProperties {
  return {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 8,
    width: destination ? 120 : 32,
    paddingTop: 6,
    background: "var(--pg-dock-bed)",
    border: destination ? "1px dashed var(--pg-focus)" : "none",
  };
}

const verticalLabelStyle: CSSProperties = {
  padding: "0 8px",
  textAlign: "center",
  color: "var(--pg-text-secondary)",
  fontSize: "var(--dock-text-2)",
};

function drawerStyle(side: DockSide): CSSProperties {
  return {
    position: "absolute",
    top: 0,
    bottom: 0,
    ...(side === "left" ? { left: "100%" } : { right: "100%" }),
    zIndex: 30,
    boxShadow: "var(--shadow-floating)",
  };
}

const pinDockStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 6,
  flexShrink: 0,
  height: 28,
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius)",
  background: "var(--pg-panel)",
  color: "var(--pg-text-primary)",
  fontFamily: "var(--font-sans)",
  fontSize: "var(--dock-text)",
  cursor: "pointer",
};
