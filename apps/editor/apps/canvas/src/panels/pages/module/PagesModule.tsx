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

// The Pages module (Direct Layout, PN-2; ADR 1248): ONE model of the
// document's pages, sections, spreads and masters (`page-map.ts`), with
// its views: Thumbnails (15.01), List (18.18), Spreads (18.21), Artboards
// (18.04) and Variants (18.10). It replaced the Navigator, Page list,
// Spreads and Outline panels; their ids are aliases of this one
// (`deprecated-ids.json`). The canvas filmstrip is the Thumbnails view's
// strip; in Direct Layout the left dock shows the module itself.
//
// Its first view is the brief's (§03): the section's name with the grid
// and list switch, the pages, and a quiet footer. The other views, the
// search, the thumbnails' size and grouping and Delete pages are in the
// panel's menu (the group's "⋯").
//
// The search finds a page by folio ("F–1"), by position ("+6"), a range
// ("6–9"), a section by its prefix and a heading by its words, and goes
// to the physical page it names.

import {
  startTransition,
  Suspense,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";

import { LoadFailed, Tab, TabList } from "@paged-media/panel-kit";
import {
  Deferred,
  Icon,
  lazyPart,
  PanelMenu,
  useDocument,
  useEditorScope,
  type PanelMenuItem,
} from "@paged-media/shell";
import { SliderField } from "@paged-media/ui";

import { ArtboardsPanel, VariantsPanel } from "../../lazy-panels";
import { DELETE_PAGES, pinPages, type PagesPin } from "../delete-pages-pin";
import { M } from "./messages";
import { usePageStrings } from "./page-words";
import { rememberFolios } from "./page-folios";
import { usePageMap, type PageMap } from "./page-map";
import { SectionHeading, useSections } from "./sectioned-list";
import * as s from "./styles";
import { ThumbnailsView } from "./ThumbnailsView";
import { usePagesModuleState } from "./use-pages-module";

// Thumbnails is the view the Pages tab opens at; the List (with its section
// form) and the Spreads map load the first time someone switches to them.
// The search and the Delete pages confirmation load when they are asked for.
// The views sit in one boundary that is there from the first paint, and a
// switch is a transition: the current view stays until the next has loaded.
const ListView = lazyPart(() =>
  import("./ListView").then((m) => ({ default: m.ListView })),
);
const SpreadsView = lazyPart(() =>
  import("./SpreadsView").then((m) => ({ default: m.SpreadsView })),
);
const PageSearch = lazyPart(() =>
  import("./page-search").then((m) => ({ default: m.PageSearch })),
);
const DeletePagesDialog = lazyPart(() =>
  import("../delete-pages-dialog").then((m) => ({
    default: m.DeletePagesDialog,
  })),
);

export type PagesView =
  "thumbnails" | "list" | "spreads" | "artboards" | "variants";

const VIEWS: readonly { view: PagesView; icon: string }[] = [
  { view: "thumbnails", icon: "ui-grid" },
  { view: "list", icon: "ui-list" },
  { view: "spreads", icon: "panel-spreads" },
  { view: "artboards", icon: "tool-artboard" },
  { view: "variants", icon: "ui-compare" },
];

/** The views the header switches between at once; the others are in the
 *  panel's menu, and one of them has its place here while it shows. */
const PINNED: readonly PagesView[] = ["thumbnails", "list"];

/** The views that show the page map (the search and the sections). */
const MAPPED: readonly PagesView[] = ["thumbnails", "list", "spreads"];

export function PagesModule({
  initialView = "thumbnails",
}: {
  initialView?: PagesView;
}) {
  const strings = usePageStrings();
  const { handle } = useDocument();
  const { map, error, retry } = usePageMap();
  const [view, setView] = useState<PagesView>(initialView);

  if (!handle) return <div style={s.empty}>{strings.t(M.noDocument)}</div>;
  if (error && !map)
    return (
      <LoadFailed
        message={strings.t(M.loadFailed)}
        detail={error}
        onRetry={retry}
      />
    );
  const show = (v: PagesView) => startTransition(() => setView(v));
  return (
    <div data-pages-module data-view={view} className="pg-panel">
      {error ? (
        <LoadFailed
          message={strings.t(M.loadFailed)}
          detail={error}
          onRetry={retry}
        />
      ) : null}
      {map ? (
        <MapViews map={map} view={view} onView={show} />
      ) : (
        <>
          <Header view={view} onView={show} heading={null} menu={null} />
          <div style={s.empty}>{strings.t(M.loading)}</div>
        </>
      )}
    </div>
  );
}

/** The panel's one header row: what the list shows at its start, how it
 *  shows it at its end. */
function Header({
  view,
  onView,
  heading,
  menu,
}: {
  view: PagesView;
  onView: (view: PagesView) => void;
  heading: ReactNode;
  menu: ReactNode;
}) {
  const strings = usePageStrings();
  const shown = VIEWS.filter((v) => PINNED.includes(v.view) || v.view === view);
  return (
    <div className="pg-panel-section">
      <div style={s.headerStart}>{heading}</div>
      <TabList
        label={strings.t(M.views)}
        activation="automatic"
        style={s.viewSwitch}
      >
        {shown.map((v) => (
          <Tab
            key={v.view}
            id={`pages-tab-${v.view}`}
            selected={view === v.view}
            data-pages-view={v.view}
            aria-label={strings.t(M[v.view])}
            title={strings.t(M[v.view])}
            onClick={() => onView(v.view)}
            className="pg-icon-button"
          >
            <Icon name={v.icon} size={18} />
          </Tab>
        ))}
      </TabList>
      {menu}
    </div>
  );
}

function MapViews({
  map,
  view,
  onView,
}: {
  map: PageMap;
  view: PagesView;
  onView: (view: PagesView) => void;
}) {
  const scope = useEditorScope();
  const strings = usePageStrings();
  const state = usePagesModuleState(map);
  const sections = useSections(map);
  const [searching, setSearching] = useState(false);
  const [sizing, setSizing] = useState(false);
  const [stored, setSize] = useState(55);
  // The slider's draft while it moves: the tiles follow it live.
  const [previewSize, setPreviewSize] = useState<number | null>(null);
  const [grouped, setGrouped] = useState(true);
  const [pin, setPin] = useState<PagesPin | null>(null);
  useLayoutEffect(() => {
    rememberFolios(scope, map.pages);
  }, [scope, map]);

  const mapped = MAPPED.includes(view);
  const thumbnails = view === "thumbnails";
  const { picked, order } = state;
  const items: PanelMenuItem[] = [
    ...VIEWS.map((v, i) => ({
      id: `view-${v.view}`,
      label: strings.t(M[v.view]),
      heading: i === 0 ? strings.t(M.views) : undefined,
      checked: view === v.view,
      radio: true,
      onSelect: () => onView(v.view),
      data: { "data-pages-view-item": v.view } as const,
    })),
    ...(mapped
      ? [
          {
            id: "search",
            label: strings.t(M.search),
            separator: true,
            checked: searching,
            onSelect: () => setSearching(!searching),
            data: { "data-pages-search-toggle": "" } as const,
          },
        ]
      : []),
    ...(thumbnails
      ? [
          {
            id: "size",
            label: strings.t(M.thumbnailSize),
            checked: sizing,
            onSelect: () => setSizing(!sizing),
            data: { "data-thumbnail-size-toggle": "" } as const,
          },
          {
            id: "grouped",
            label: strings.t(M.groupFacing),
            checked: grouped,
            onSelect: () => setGrouped(!grouped),
            data: { "data-group-facing": "" } as const,
          },
        ]
      : []),
    {
      id: "delete",
      label: strings.t(DELETE_PAGES.open),
      separator: true,
      unavailable:
        map.pages.length <= 1
          ? strings.t(DELETE_PAGES.keepOne)
          : picked.length === 0
            ? strings.t(M.pickFirst)
            : null,
      onSelect: () => setPin(pinPages(picked, order)),
      data: { "data-pages-delete": "" },
    },
  ];
  return (
    <>
      <Header
        view={view}
        onView={onView}
        heading={
          mapped ? (
            <SectionHeading
              map={map}
              section={sections.top}
              sections={sections}
            />
          ) : (
            <h3 className="pg-panel-heading" style={s.sectionName}>
              {strings.t(M[view])}
            </h3>
          )
        }
        menu={<PanelMenu label={strings.t(M.options)} items={items} />}
      />
      <div
        role="tabpanel"
        aria-labelledby={`pages-tab-${view}`}
        style={s.viewColumn}
      >
        {mapped && searching ? (
          <Deferred onFailed={() => setSearching(false)}>
            <PageSearch state={state} onClose={() => setSearching(false)} />
          </Deferred>
        ) : null}
        {thumbnails && sizing ? (
          <div style={s.sizeRow}>
            <span className="pg-field-name">{strings.t(M.thumbnailSize)}</span>
            <SliderField
              label={strings.t(M.thumbnailSize)}
              value={stored}
              min={25}
              max={100}
              step={5}
              suffix="%"
              dataAttributes={{ "data-thumbnail-size": "" }}
              onPreview={(v) => setPreviewSize(v)}
              onCancelPreview={() => setPreviewSize(null)}
              onCommit={(v) => {
                setPreviewSize(null);
                setSize(Math.min(100, Math.max(25, Math.round(v))));
              }}
            />
          </div>
        ) : null}
        <Suspense fallback={null}>
          {thumbnails ? (
            <ThumbnailsView
              state={state}
              sections={sections}
              size={previewSize ?? stored}
              grouped={grouped}
            />
          ) : null}
          {view === "list" ? (
            <ListView state={state} sections={sections} />
          ) : null}
          {view === "spreads" ? (
            <SpreadsView state={state} sections={sections} />
          ) : null}
          {view === "artboards" ? <ArtboardsPanel /> : null}
          {view === "variants" ? <VariantsPanel /> : null}
        </Suspense>
      </div>
      {pin ? (
        <Deferred onFailed={() => setPin(null)}>
          <DeletePagesDialog pin={pin} onClose={() => setPin(null)} />
        </Deferred>
      ) : null}
    </>
  );
}
