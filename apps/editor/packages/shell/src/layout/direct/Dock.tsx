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
// strip of the panels it holds, with "+" (add a panel to the group), the
// pin (keep the shown panel open) and "⋯" (Close). The shown panel
// renders through the panel registry (PanelHost), so a group shows what
// the cockpit's docks show; a tab whose panel is not registered (a plugin
// that did not load, a panel this editor's features leave out) is not
// drawn, and stays in the stored layout.
//
// Every tab's panel stays mounted in a hidden <Activity> (ADR 240), as in
// the cockpit's right dock: switching tabs reveals a panel instead of
// mounting it again.
//
// The strip is an ARIA tablist (ADR 259): one tab stop, the arrows, Home
// and End move to and show a neighbour, Delete closes the tab.
//
// Responsive allocation, docking by drag or keyboard and "Move panel…"
// are SH-2's (editor ADR 1251).

import { useStrings } from "@paged-media/strings";
import {
  Activity,
  useEffect,
  useId,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";

import { DOCK_MAX_PX } from "../../cockpit/dock-sizing";
import { DockSplitter } from "../../cockpit/DockSplitter";
import { PanelHost } from "../../cockpit/PanelHost";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { Icon } from "../../icons";
import type { PanelContribution } from "../../registries/panel";
import { useRegistryView } from "../../state/live";
import { useRegistries } from "../../state/registries-context";
import { DEFAULT_DOCK_WIDTH, type DockSide } from "./composition";
import { useDirectLayout } from "./direct-layout-state";
import { dockWidth, type LayoutGroup, locate } from "./layout-model";
import { DL } from "./messages";

/** The panels a group may show: registered and offered by the features. */
function usePanelsShown() {
  const registries = useRegistries();
  const panels = useRegistryView(registries.panels);
  const features = useRegistryView(registries.features);
  return {
    panels,
    shows: (id: string) =>
      panels.get(id) !== undefined && features.allows("panel", id),
    /** Panels a user may add: offered, not developer-only, not already
     *  in the workspace. */
    addable: (open: (id: string) => boolean): PanelContribution[] =>
      panels
        .list()
        .filter(
          (p) => !p.devOnly && features.allows("panel", p.id) && !open(p.id),
        )
        .sort((a, b) => a.title.localeCompare(b.title)),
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
  const { workspace, resizeDock } = useDirectLayout();
  const { shows } = usePanelsShown();
  const dock = workspace.docks[side];
  const groups = (dock?.groups ?? []).filter((g) =>
    g.tabs.some((t) => shows(t.id)),
  );
  const width = dockWidth(workspace, side);
  const domId = `${useId()}-${side}-dock`;
  if (groups.length === 0) return null;
  const label = strings.t(side === "left" ? DL.leftDock : DL.rightDock);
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
  return (
    <>
      {side === "right" && !hidden && splitter}
      <aside
        id={domId}
        aria-label={label}
        data-dl-region={side === "left" ? "left-dock" : "right-dock"}
        style={{ ...dockStyle, width, display: hidden ? "none" : "flex" }}
      >
        {groups.map((g) => (
          <PanelGroup key={g.id} group={g} stripHidden={stripHidden} />
        ))}
      </aside>
      {side === "left" && !hidden && splitter}
    </>
  );
}

function PanelGroup({
  group,
  stripHidden,
}: {
  group: LayoutGroup;
  stripHidden: boolean;
}) {
  const { shows, panels } = usePanelsShown();
  const tabs = group.tabs.filter((t) => shows(t.id));
  const active =
    group.active !== null && tabs.some((t) => t.id === group.active)
      ? group.active
      : (tabs[0]?.id ?? null);
  const ids = useId();
  const tabDomId = (id: string) => `${ids}-tab-${id}`;
  const panelDomId = (id: string) => `${ids}-panel-${id}`;
  const height = tabs.find((t) => t.id === active)?.height ?? null;
  return (
    <section
      data-dl-group={group.id}
      aria-label={panels.get(active ?? "")?.title}
      style={{
        ...groupStyle,
        flex: height === null ? "1 1 0" : `0 0 ${height}px`,
      }}
    >
      {!stripHidden && (
        <GroupHeader
          group={group}
          tabs={tabs.map((t) => t.id)}
          active={active}
          tabDomId={tabDomId}
          panelDomId={panelDomId}
        />
      )}
      <div style={contentStyle}>
        {tabs.map((t) => (
          <Activity
            key={t.id}
            mode={t.id === active ? "visible" : "hidden"}
            name={t.id}
          >
            <div
              role={stripHidden ? undefined : "tabpanel"}
              id={panelDomId(t.id)}
              aria-labelledby={stripHidden ? undefined : tabDomId(t.id)}
              data-dl-id={t.id}
              data-dl-content=""
              style={panelStyle}
            >
              <PanelHost id={t.id} />
            </div>
          </Activity>
        ))}
      </div>
    </section>
  );
}

export function GroupHeader({
  group,
  tabs,
  active,
  tabDomId,
  panelDomId,
}: {
  group: LayoutGroup;
  /** The tabs drawn (registered and offered), in order. */
  tabs: readonly string[];
  active: string | null;
  tabDomId: (id: string) => string;
  panelDomId: (id: string) => string;
}) {
  const strings = useStrings();
  const layout = useDirectLayout();
  const { panels, addable } = usePanelsShown();
  const [stripEl, setStripEl] = useState<HTMLDivElement | null>(null);
  const title = (id: string) => panels.get(id)?.title ?? id;
  const activeTab = group.tabs.find((t) => t.id === active);
  const pinned = activeTab?.pinned === true;

  // A change of the arrangement asks for the focus on a tab (the one shown
  // after a close, the one added): it lands on that tab in this strip.
  const request = layout.focusRequest;
  useEffect(() => {
    if (!request || !stripEl) return;
    const target = stripEl.querySelector<HTMLElement>(
      `[data-dl-tab="${CSS.escape(request.tabId)}"]`,
    );
    target?.focus();
  }, [request, stripEl]);

  const focusTab = (id: string) => {
    layout.activate(id);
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
  const candidates = addable((id) => locate(layout.workspace, id) !== null);

  return (
    <div data-dl-group-header style={headerStyle}>
      <div
        ref={setStripEl}
        role="tablist"
        aria-label={strings.t(DL.groupTabs)}
        onKeyDown={onKeyDown}
        style={stripStyle}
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
              title={title(id)}
              onClick={() => layout.activate(id)}
              style={tabStyle(on)}
            >
              <span style={tabLabelStyle}>{title(id)}</span>
            </button>
          );
        })}
      </div>
      <div style={toolsStyle}>
        <DropdownMenu>
          <DropdownMenuTrigger
            data-dl-add-panel
            aria-label={strings.t(DL.addPanel)}
            title={strings.t(DL.addPanel)}
            style={iconButtonStyle}
          >
            <Icon name="ui-plus" size={14} />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            sideOffset={4}
            style={{ maxHeight: 360, overflowY: "auto" }}
          >
            <DropdownMenuLabel>
              {strings.t(DL.addPanelHeading)}
            </DropdownMenuLabel>
            {candidates.length === 0 ? (
              <DropdownMenuItem disabled>
                {strings.t(DL.noPanelToAdd)}
              </DropdownMenuItem>
            ) : (
              candidates.map((p) => (
                <DropdownMenuItem
                  key={p.id}
                  data-dl-add={p.id}
                  onSelect={() => layout.add(group.id, p.id)}
                >
                  {p.title}
                </DropdownMenuItem>
              ))
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {active !== null && (
          <button
            type="button"
            data-dl-pin
            aria-pressed={pinned}
            aria-label={strings.t(DL.keepOpen)}
            title={strings.t(DL.keepOpen)}
            onClick={() => layout.togglePin(active)}
            style={{
              ...iconButtonStyle,
              color: pinned
                ? "var(--pg-text-primary)"
                : "var(--pg-text-secondary)",
            }}
          >
            <Icon name="ui-pin" size={14} />
          </button>
        )}
        {active !== null && (
          <DropdownMenu>
            <DropdownMenuTrigger
              data-dl-group-more
              aria-label={strings.t(DL.moreActions, { panel: title(active) })}
              title={strings.t(DL.moreActions, { panel: title(active) })}
              style={iconButtonStyle}
            >
              <Icon name="ui-dots" size={14} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={4}>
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
  flexShrink: 0,
  flexDirection: "column",
  gap: "var(--density-dock-gutter)",
  padding: "var(--density-dock-gutter)",
  minHeight: 0,
  background: "var(--pg-dock-bed)",
  overflow: "hidden",
};

const groupStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  background: "var(--pg-panel)",
  border: "1px solid var(--pg-group-perimeter)",
  borderRadius: "var(--density-panel-radius)",
  boxShadow: "var(--shadow-contact)",
  overflow: "hidden",
};

const headerStyle: CSSProperties = {
  display: "flex",
  alignItems: "stretch",
  flexShrink: 0,
  height: "var(--density-panel-header-h)",
  background: "var(--pg-panel-header)",
  borderBottom: "1px solid var(--pg-group-perimeter)",
};

const stripStyle: CSSProperties = {
  display: "flex",
  alignItems: "stretch",
  flex: 1,
  minWidth: 0,
  overflowX: "auto",
  scrollbarWidth: "none",
};

function tabStyle(on: boolean): CSSProperties {
  return {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    minWidth: 0,
    maxWidth: on ? "none" : 140,
    flexShrink: on ? 0 : 1,
    padding: "0 10px",
    border: "none",
    // The active tab: its words in the primary text role over a 2 px
    // underline; no bevel, no fill.
    boxShadow: on ? "inset 0 -2px 0 var(--pg-text-primary)" : "none",
    background: "transparent",
    color: on ? "var(--pg-text-primary)" : "var(--pg-text-secondary)",
    fontFamily: "var(--font-sans)",
    fontSize: 12.5,
    fontWeight: on ? 600 : 400,
    cursor: "pointer",
  };
}

const tabLabelStyle: CSSProperties = {
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const toolsStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 2,
  padding: "0 4px",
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
  flex: 1,
  minHeight: 0,
  overflow: "auto",
  color: "var(--pg-text-primary)",
};
