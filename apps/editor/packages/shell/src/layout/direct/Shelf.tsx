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

// The Direct Layout bottom shelf (brief ch03, about 40 px closed):
//
//   Preflight · Links · Data · Find results | ‹ page / total › | Fit ▾ zoom · full screen | All panels
//
// It stands under the canvas and the right dock; All panels under that
// dock, at its width, with the button that hides and shows it. Its drawers open upward over the work area, so a long list or a
// comparison does not replace the spread; one is open at a time, Escape
// or its button closes it. A drawer shows its registered panel through
// PanelHost; one the editor does not offer has no button. Preflight's
// button carries the publication's state (its errors, else its warnings,
// else "No issues").
//
// "All panels" is a plain list for now: choosing a panel opens it in its
// group, or as a temporary tab (direct-layout-state.tsx). The searchable
// picker with locations is SH-2's.

import { useStrings } from "@paged-media/strings";
import {
  Fragment,
  useEffect,
  useId,
  useState,
  type CSSProperties,
} from "react";

import { FOCUS_WORKSPACE_COMMAND } from "../../cockpit/focus-workspace";
import { PanelHost } from "../../cockpit/PanelHost";
import { ZOOM } from "../../chrome/messages";
import { ZoomControl } from "../../chrome/ZoomControl";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { openPanelPicker } from "../../chrome/PanelPicker";
import { Icon } from "../../icons";
import { useChromeRegions } from "../../state/chrome-regions";
import { useNavigationHistoryState } from "../../state/camera-context";
import { useEditorScope } from "../../state/editor-scope";
import { useRegistryView } from "../../state/live";
import { useDocumentMeta } from "../../catalog/use-collection";
import { useCheckView } from "../../state/check-results";
import { pagesWords } from "../../chrome/checks/check-words";
import { useRegistries } from "../../state/registries-context";
import { useOptionalDocument } from "../../state/document-context";
import {
  PAGE_SELECTION,
  pageRange,
  pagesPhrase,
  usePageSelection,
} from "../../state/page-selection";
import { useCurrentPage } from "../../state/use-current-page";
import { useViewedSpread } from "../../state/viewed-spread";
import { checkStatusOf, STATUS } from "./check-status";
import { SHELF_DRAWERS, type ShelfDrawerId } from "./composition";
import { useDirectLayout } from "./direct-layout-state";
import { dockCollapseId, dockWidth } from "./layout-model";
import { LocationsButton } from "./LocationsPopover";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover";
import { DL } from "./messages";

const FIT_COMMANDS: readonly (readonly [string, string])[] = [
  [ZOOM.fitPage, "paged.view.fitPage"],
  [ZOOM.fitSpread, "paged.view.fitSpread"],
  [ZOOM.fitSelection, "paged.view.fitSelection"],
  [ZOOM.fitDocument, "paged.view.zoomFit"],
];

const DRAWER_ICON: Record<ShelfDrawerId, string> = {
  preflight: "ui-shield",
  links: "ui-linked",
  data: "ui-database",
  find: "ui-search",
};

export function Shelf() {
  const strings = useStrings();
  const registries = useRegistries();
  const panels = useRegistryView(registries.panels);
  const features = useRegistryView(registries.features);
  const [open, setOpen] = useState<ShelfDrawerId | null>(null);
  const ids = useId();
  const drawers = SHELF_DRAWERS.filter(
    (d) =>
      panels.get(d.panel) !== undefined && features.allows("panel", d.panel),
  );
  const openDrawer = drawers.find((d) => d.id === open);
  const drawerDomId = `${ids}-drawer`;
  return (
    <footer
      data-dl-region="shelf"
      aria-label={strings.t(DL.shelf)}
      style={shelfStyle}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open !== null) {
          e.stopPropagation();
          setOpen(null);
        }
      }}
    >
      {openDrawer && (
        <section
          id={drawerDomId}
          data-dl-drawer={openDrawer.id}
          aria-label={panels.get(openDrawer.panel)?.title}
          style={drawerStyle}
        >
          <div style={drawerHeaderStyle}>
            <span style={{ fontWeight: 600 }}>
              {panels.get(openDrawer.panel)?.title}
            </span>
            <span style={{ flex: 1 }} />
            <button
              type="button"
              aria-label={strings.t(DL.closeDrawer, {
                panel: panels.get(openDrawer.panel)?.title ?? "",
              })}
              onClick={() => setOpen(null)}
              style={iconButtonStyle}
            >
              <Icon name="ui-x" size={14} />
            </button>
          </div>
          <div
            data-dl-id={openDrawer.panel}
            data-dl-content=""
            style={drawerBodyStyle}
          >
            <PanelHost id={openDrawer.panel} />
          </div>
        </section>
      )}
      <div style={shelfRowStyle}>
        <div className="pg-shelf" style={workRowStyle}>
          <div role="group" style={clusterStyle}>
            {drawers.map((d, i) => (
              <Fragment key={d.id}>
                {i > 0 && <span style={dividerStyle} aria-hidden />}
                <button
                  type="button"
                  data-dl-shelf-drawer={d.id}
                  data-dl-id={d.panel}
                  aria-expanded={open === d.id}
                  aria-controls={open === d.id ? drawerDomId : undefined}
                  onClick={() => setOpen(open === d.id ? null : d.id)}
                  title={panels.get(d.panel)?.title}
                  style={shelfButtonStyle(open === d.id)}
                >
                  {d.id === "preflight" ? (
                    <PreflightMark />
                  ) : (
                    <Icon name={DRAWER_ICON[d.id]} size={16} />
                  )}
                  <span className="pg-shelf-word">
                    {panels.get(d.panel)?.title}
                  </span>
                  {d.id === "preflight" && <PreflightState />}
                </button>
              </Fragment>
            ))}
          </div>
          <span style={{ flex: "1 0 0" }} />
          <PageNavigator />
          <LocationsButton />
          <span style={dividerStyle} aria-hidden />
          <FitMenu />
          <OverviewPopover />
          <span style={dividerStyle} aria-hidden />
          <ZoomControl side="top" quiet />
          <FullScreenButton />
        </div>
        <AllPanels />
      </div>
    </footer>
  );
}

/** Preflight's mark: a tick on green once a check is clear, the shield
 *  until then. */
function PreflightMark() {
  const view = useCheckView("layout");
  if (checkStatusOf(view, view.result?.at ?? 0).tone !== "clear")
    return <Icon name="ui-shield" size={16} />;
  return (
    <span aria-hidden style={tickStyle}>
      <Icon name="ui-check" size={12} />
    </span>
  );
}

/** The layout checks' state, on Preflight's button (the brief's 07.11):
 *  the last completed check, its coverage, revision and age; "Changed
 *  since check" from the moment an edit lands until a check of the new
 *  revision completes; the previous result kept and labelled; and never a
 *  claim about an exported PDF. */
function PreflightState() {
  const strings = useStrings();
  const view = useCheckView("layout");
  const pageCount = useDocumentMeta()?.pageCount;
  // "checked 2 minutes ago" keeps time.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const status = checkStatusOf(view, Math.max(now, view.result?.at ?? 0));
  const result =
    status.errors > 0
      ? strings.t(STATUS.errors, { count: status.errors })
      : status.warnings > 0
        ? strings.t(STATUS.warnings, { count: status.warnings })
        : strings.t(STATUS.clear);
  // The status names the worst; the detail every one, so that an error
  // does not hide the warnings beside it.
  const counts =
    status.errors > 0 && status.warnings > 0
      ? `${result}, ${strings.t(STATUS.warnings, { count: status.warnings })}`
      : result;
  const text =
    status.tone === "unchecked"
      ? strings.t(STATUS.unchecked)
      : status.tone === "stale"
        ? strings.t(STATUS.stale)
        : status.tone === "failed"
          ? strings.t(STATUS.failed)
          : result;
  const when =
    status.minutesAgo === null
      ? null
      : status.minutesAgo < 1
        ? strings.t(STATUS.checkedNow)
        : status.minutesAgo < 60
          ? strings.t(STATUS.checkedMinutes, { count: status.minutesAgo })
          : strings.t(STATUS.checkedHours, {
              count: Math.floor(status.minutesAgo / 60),
            });
  // "Last completed check · Layout checks · 1 warning · Coverage · All 96
  // pages · Revision 48 · checked 2 minutes ago", then why it is stale and
  // what the PDF still needs.
  const current =
    status.tone !== "unchecked" &&
    status.tone !== "stale" &&
    status.tone !== "failed";
  const job = view.result?.job ?? view.job;
  const detail = [
    view.result
      ? [
          strings.t(STATUS.lastCompleted),
          strings.t(STATUS.layoutChecks),
          current ? counts : null,
          strings.t(STATUS.coverage, {
            pages: pagesWords(strings, job?.range ?? null, pageCount),
          }),
          status.revision !== null
            ? strings.t(STATUS.revision, { revision: status.revision })
            : null,
          when,
        ]
          .filter((part): part is string => part !== null)
          .join(" · ")
      : strings.t(STATUS.layoutChecks),
    status.tone === "stale"
      ? strings.t(STATUS.staleDetail, { revision: status.now ?? 0 })
      : null,
    status.tone === "stale" || status.tone === "failed"
      ? view.result
        ? strings.t(STATUS.previous, { result: counts })
        : null
      : null,
    view.failure && status.tone === "failed" ? view.failure.reason : null,
    strings.t(STATUS.pdf),
  ]
    .filter((line): line is string => line !== null && line !== "")
    .join(" ");
  const quiet =
    status.tone === "clear" ||
    status.tone === "unchecked" ||
    status.tone === "stale";
  return (
    <span
      data-dl-preflight={status.tone}
      data-dl-check-detail={detail}
      data-dl-check-revision={status.revision ?? undefined}
      title={detail}
      // What needs no one's attention is quiet, and the first to go in a
      // narrow shelf (globals.css).
      className={`pg-value ${quiet ? "pg-shelf-quiet" : ""}`}
      style={
        quiet
          ? {
              fontSize: "var(--dock-text-2)",
              color: "var(--pg-text-secondary)",
            }
          : {
              padding: "1px 6px",
              borderRadius: "var(--density-field-radius)",
              fontSize: "var(--dock-text)",
              background: "var(--pg-warning-bed)",
              color: "var(--pg-warning-fg)",
            }
      }
    >
      {text}
      <span style={visuallyHidden}>{` · ${detail}`}</span>
    </span>
  );
}

const visuallyHidden: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
};

/** ‹ current / total ›: the page in view, and the page commands. */
function PageNavigator() {
  const strings = useStrings();
  const commands = useRegistryView(useRegistries().commands);
  const page = useCurrentPage();
  const known = page.count > 0 && page.index >= 0;
  // The three concepts: the viewed spread (an eye) and the page selection
  // (a page) stand apart here; the object selection is the breadcrumb's.
  const viewed = useViewedSpread();
  const picked = usePageSelection();
  const order = (useOptionalDocument()?.handle?.pageIds ?? []).map(String);
  const step = (id: string, icon: string, disabled: boolean) => {
    const command = commands.get(id);
    if (!command) return null;
    return (
      <button
        type="button"
        data-dl-page-step={id}
        aria-label={command.title}
        title={command.title}
        disabled={disabled}
        onClick={() => void commands.invoke(id)}
        style={iconButtonStyle}
      >
        <Icon name={icon} size={14} />
      </button>
    );
  };
  return (
    <div role="group" data-dl-pages style={clusterStyle}>
      {step(
        "paged.view.previousPage",
        "ui-chevron-left",
        !known || page.index <= 0,
      )}
      <span
        className="pg-value"
        aria-live="polite"
        data-dl-viewed={known ? viewed.pageIds.join(" ") : undefined}
        title={
          known
            ? strings.t(DL.pageOf, {
                current: page.index + 1,
                total: page.count,
              })
            : undefined
        }
        style={pagesStyle}
      >
        {known ? (
          <>
            <Icon
              name="ui-eye"
              size={12}
              title={strings.t(PAGE_SELECTION.viewed, {
                pages: pagesPhrase(viewed.pageIds, order),
              })}
            />
            <span>
              {pageRange(viewed.pageIds, order) || page.index + 1}
              <span style={totalStyle}> / {page.count}</span>
            </span>
          </>
        ) : (
          strings.t(DL.noPages)
        )}
      </span>
      {step(
        "paged.view.nextPage",
        "ui-chevron-right",
        !known || page.index >= page.count - 1,
      )}
      {picked.length > 0 && (
        <span
          data-dl-page-selection={picked.join(" ")}
          className="pg-value"
          style={pickedStyle}
        >
          <Icon
            name="ui-page"
            size={12}
            title={strings.t(PAGE_SELECTION.selected, {
              pages: pagesPhrase(picked, order),
            })}
          />
          {pageRange(picked, order)}
        </span>
      )}
    </div>
  );
}

/** Overview and zoom from the footer (Direct Layout 18.14): the Navigator
 *  panel in a popover over the shelf, for a view zoomed in past the page.
 *  Escape, or a click outside, dismisses it and gives the focus back to its
 *  button. Absent when the editor does not register the panel. */
const OVERVIEW_PANEL = "paged.navigator";

function OverviewPopover() {
  const strings = useStrings();
  const registries = useRegistries();
  const panels = useRegistryView(registries.panels);
  const features = useRegistryView(registries.features);
  const [open, setOpen] = useState(false);
  if (!panels.get(OVERVIEW_PANEL) || !features.allows("panel", OVERVIEW_PANEL))
    return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        data-dl-overview={open ? "open" : "closed"}
        aria-label={strings.t(DL.overview)}
        title={strings.t(DL.overview)}
        style={shelfButtonStyle(open)}
      >
        <Icon name="panel-canvas" size={14} />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={4}
        data-dl-overview-popover=""
        aria-label={strings.t(DL.overview)}
        style={{ width: 232, padding: 0 }}
      >
        <PanelHost id={OVERVIEW_PANEL} />
      </PopoverContent>
    </Popover>
  );
}

/** The view before the last jump (the brief's ch03 laptop zoom). */
const BACK_COMMAND = "paged.view.navigateBack";

function FitMenu() {
  const strings = useStrings();
  const commands = useRegistryView(useRegistries().commands);
  const history = useNavigationHistoryState();
  const fits = FIT_COMMANDS.filter(([, id]) => commands.get(id));
  if (fits.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        data-dl-fit
        aria-label={strings.t(DL.fitOptions)}
        style={shelfButtonStyle(false)}
      >
        {strings.t(DL.fit)}
        <Icon name="ui-chevron-down" size={12} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" sideOffset={4}>
        {fits.map(([label, id]) => (
          <DropdownMenuItem
            key={id}
            data-dl-fit-item={id}
            onSelect={() => void commands.invoke(id)}
          >
            {strings.t(label)}
          </DropdownMenuItem>
        ))}
        {commands.get(BACK_COMMAND) && (
          <DropdownMenuItem
            data-dl-fit-item={BACK_COMMAND}
            disabled={history.back === 0}
            onSelect={() => void commands.invoke(BACK_COMMAND)}
          >
            {strings.t(DL.previousView)}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Full screen: the Focus workspace (only the canvas and the tool rail). */
function FullScreenButton() {
  const commands = useRegistryView(useRegistries().commands);
  const command = commands.get(FOCUS_WORKSPACE_COMMAND);
  if (!command) return null;
  return (
    <button
      type="button"
      data-dl-full-screen
      aria-label={command.title}
      title={command.title}
      onClick={() => void commands.invoke(FOCUS_WORKSPACE_COMMAND)}
      style={iconButtonStyle}
    >
      <Icon name="ui-expand" size={14} />
    </button>
  );
}

/** Every panel the editor offers, in the All panels picker (07.01), and the
 *  right dock's button: the foot of that dock, at its width while it is
 *  docked. */
function AllPanels() {
  const strings = useStrings();
  const scope = useEditorScope();
  const chrome = useChromeRegions();
  const { workspace, layout, keptOpen, setClosed } = useDirectLayout();
  const id = dockCollapseId("right");
  const dock = chrome.has("right");
  const closed = layout.collapsed.includes(id);
  const docked =
    dock &&
    !closed &&
    (!layout.autoCollapsed.includes(id) || keptOpen.includes(id));
  const toggle = strings.t(docked ? DL.hideDock : DL.showDock, {
    dock: strings.t(DL.rightDock),
  });
  return (
    <div
      role="group"
      data-dl-dock-foot={docked ? "docked" : "away"}
      style={{
        ...footStyle,
        ...(docked ? { width: dockWidth(workspace, "right") } : {}),
      }}
    >
      <button
        type="button"
        data-dl-all-panels
        aria-haspopup="dialog"
        title={strings.t(DL.allPanels)}
        onClick={() => openPanelPicker(scope, null)}
        style={{ ...shelfButtonStyle(false), fontWeight: 600 }}
      >
        <Icon name="ui-dock-right" size={16} />
        <span>{strings.t(DL.allPanels)}</span>
      </button>
      {docked && (
        <>
          <span style={{ flex: 1 }} />
          <button
            type="button"
            data-dl-hide-dock="right"
            aria-label={toggle}
            title={toggle}
            onClick={() => setClosed(id, true)}
            style={iconButtonStyle}
          >
            <Icon name="ui-chevrons-right" size={16} />
          </button>
        </>
      )}
    </div>
  );
}

// ── visuals: theme roles and density variables only ──────────────────

const shelfStyle: CSSProperties = {
  position: "relative",
  flexShrink: 0,
  height: "max(40px, calc(var(--target) + 8px))",
  background: "var(--pg-frame)",
  color: "var(--pg-text-primary)",
  borderTop: "1px solid var(--pg-group-perimeter)",
  fontSize: "var(--dock-text)",
};

// The controls' row, apart from the drawer.
const shelfRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "stretch",
  height: "100%",
  whiteSpace: "nowrap",
};

// What stands under the canvas: the container its narrow arrangement is
// measured by (globals.css, `.pg-shelf`).
const workRowStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  display: "flex",
  alignItems: "center",
  gap: 8,
  padding: "0 8px",
  // Touch-sized controls in a narrow editor: the row scrolls to the last.
  overflowX: "auto",
  overflowY: "hidden",
  scrollbarWidth: "none",
};

// What stands under the right dock.
const footStyle: CSSProperties = {
  flexShrink: 0,
  boxSizing: "border-box",
  display: "flex",
  alignItems: "center",
  padding: "0 8px",
  borderInlineStart: "1px solid var(--pg-group-perimeter)",
};

const tickStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 16,
  height: 16,
  borderRadius: "50%",
  background: "var(--pg-success-fg)",
  color: "var(--pg-success-bed)",
};

const pagesStyle: CSSProperties = {
  minWidth: 56,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 5,
  fontWeight: 600,
};

const totalStyle: CSSProperties = {
  fontWeight: 400,
  color: "var(--pg-text-secondary)",
};

const clusterStyle: CSSProperties = {
  display: "inline-flex",
  flexShrink: 0,
  alignItems: "center",
  gap: 2,
};

function shelfButtonStyle(on: boolean): CSSProperties {
  return {
    display: "inline-flex",
    flexShrink: 0,
    alignItems: "center",
    gap: 6,
    height: 28,
    padding: "0 8px",
    border: "none",
    borderRadius: "var(--density-field-radius)",
    boxShadow: on ? "inset 0 -2px 0 var(--pg-text-primary)" : "none",
    background: "transparent",
    color: "var(--pg-text-primary)",
    fontFamily: "var(--font-sans)",
    fontSize: "var(--dock-text)",
    fontWeight: on ? 600 : 500,
    cursor: "pointer",
  };
}

const iconButtonStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  // A narrow shelf drops words, never a control's width.
  flexShrink: 0,
  width: 26,
  height: 26,
  padding: 0,
  border: "none",
  borderRadius: "var(--density-field-radius)",
  background: "transparent",
  color: "var(--pg-text-primary)",
  cursor: "pointer",
};

// The page selection's mark: the picked pages' range beside the viewed
// spread, in the selection's reference colour.
const pickedStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  padding: "0 6px",
  marginLeft: 4,
  height: 20,
  borderRadius: "var(--density-field-radius)",
  boxShadow: "inset 0 0 0 1px var(--pg-selected-ref)",
  color: "var(--pg-text-primary)",
};

const dividerStyle: CSSProperties = {
  flexShrink: 0,
  width: 1,
  height: 18,
  background: "var(--pg-group-perimeter)",
};

const drawerStyle: CSSProperties = {
  position: "absolute",
  left: "var(--density-dock-gutter)",
  right: "var(--density-dock-gutter)",
  bottom: "calc(100% + var(--density-dock-gutter))",
  height: "min(42vh, 420px)",
  zIndex: 20,
  display: "flex",
  flexDirection: "column",
  background: "var(--pg-panel)",
  border: "1px solid var(--pg-group-perimeter)",
  borderRadius: "var(--density-panel-radius)",
  boxShadow: "var(--shadow-floating)",
  overflow: "hidden",
};

const drawerHeaderStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  flexShrink: 0,
  height: "var(--density-panel-header-h)",
  padding: "0 8px 0 12px",
  background: "var(--pg-panel-header)",
  borderBottom: "1px solid var(--pg-group-perimeter)",
};

const drawerBodyStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  overflow: "auto",
};
