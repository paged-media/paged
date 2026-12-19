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

// Pages → Thumbnails (Direct Layout 15.01 and §03): the spreads as facing
// miniatures, in as many columns as the dock has room for, each over its
// folios. The spread in view is a row of its own, tinted, with its heading
// and folios beside it; in a short dock (a laptop's) or one a column wide
// every spread reads that way. A click on a page fits that page; its spread's folios fit the
// spread. Shift and Cmd/Ctrl pick pages without moving the camera.
//
// The footer steps through the spreads, duplicates the one in view and
// opens Insert (InsertPages.tsx). After an insertion the new page is
// picked, revealed and its section kept open.

import {
  startTransition,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { useContainerHeight, useContainerWidth } from "@paged-media/panel-kit";
import { Icon, lazyPart, useDocument } from "@paged-media/shell";

import { DuplicateSpreadButton } from "./duplicate-spread";
import { useHighlightedMaster } from "./master-highlight";
import { M } from "./messages";
import { usePageStrings } from "./page-words";
import { masterText, type MapPage, type MapSpread } from "./page-map";
import {
  revealInSection,
  SectionedList,
  type SectionsState,
} from "./sectioned-list";
import { pickOf, type PagesModuleState } from "./use-pages-module";
import * as s from "./styles";

// The insert form loads the first time "+" asks for it: a transition, so the
// panel stays as it is until the form is there.
const InsertPages = lazyPart(() =>
  import("./InsertPages").then((m) => ({ default: m.InsertPages })),
);

/** A spread's width at the slider's 100 % (CSS px): one column of a dock of
 *  the default width. 55 %, where it starts, makes two. */
const FULL_SPREAD_PX = 172;

/** A view lower than this is a laptop's dock: one column of spreads, a
 *  little smaller, each with its heading. */
const SHORT_VIEW_PX = 340;
const SHORT_SCALE = 0.85;

/** The least gap between two columns. */
const COLUMN_GAP_PX = 12;

export function ThumbnailsView({
  state,
  sections,
  size,
  grouped,
}: {
  state: PagesModuleState;
  sections: SectionsState;
  /** The thumbnails' size in percent (the panel's ⋯ ▸ Thumbnail size). */
  size: number;
  /** Facing pages stand together; off, every page is on its own. */
  grouped: boolean;
}) {
  const { map, picked, viewed, viewedSpread } = state;
  const [previewInsert, setPreviewInsert] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<HTMLDivElement | null>(null);
  const shown = useRef<{ what: string; at: number } | null>(null);
  const room = useContainerWidth(listRef);
  const height = useContainerHeight(viewRef);
  const short = height !== null && height < SHORT_VIEW_PX;

  // A page just picked (an insertion's new page among them) is revealed,
  // with its section open.
  const lastPicked = picked[picked.length - 1] ?? null;
  const [revealed, setRevealed] = useState(lastPicked);
  if (revealed !== lastPicked) {
    setRevealed(lastPicked);
    if (lastPicked) sections.open(map.page.get(lastPicked)?.section ?? -1);
  }
  useLayoutEffect(() => {
    if (lastPicked)
      revealInSection(listRef.current, "data-page-tile", lastPicked);
  }, [lastPicked]);

  const width = Math.round(
    ((FULL_SPREAD_PX * size) / 100) * (short ? SHORT_SCALE : 1),
  );
  const columns = short
    ? 1
    : room === null
      ? 2
      : Math.max(
          1,
          Math.floor((room + COLUMN_GAP_PX) / (width + COLUMN_GAP_PX)),
        );
  const units: readonly MapSpread[] = grouped
    ? map.spreads
    : map.pages.map((p) => ({
        id: p.id,
        pages: [p],
        folios: p.folio,
        positions: String(p.position),
        section: p.section,
        items: null,
      }));
  const current = grouped ? viewedSpread?.id : viewed?.id;

  // The spread in view follows the canvas, unless the pointer or the focus
  // is in the list: what the user is on never moves away under them. A list
  // with a new height shows it whole again, unless the user has scrolled
  // since.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!current || !list) return;
    if (list.matches(":hover") || list.contains(document.activeElement)) return;
    const what = `${current} ${columns} ${short}`;
    if (shown.current?.what === what && shown.current.at !== list.scrollTop)
      return;
    revealInSection(list, "data-thumbnail-spread", current);
    shown.current = { what, at: list.scrollTop };
  }, [current, columns, short, height]);

  const facing = grouped && map.spreads.some((x) => x.pages.length > 1);
  return (
    <div ref={viewRef} data-pages-thumbnails style={s.viewColumn}>
      <SectionedList
        map={map}
        units={units}
        sections={sections}
        listRef={listRef}
        data={{ "data-pages-list": "" }}
      >
        {(spreads) => (
          <div style={s.spreadGrid(columns, short)}>
            {asRows(spreads, current, columns).map(({ spread, row }) => (
              <SpreadThumb
                key={spread.id}
                spread={spread}
                state={state}
                row={row}
                current={spread.id === current}
                width={width}
                short={short}
                facing={facing}
                insertLine={previewInsert}
              />
            ))}
          </div>
        )}
      </SectionedList>
      <SpreadFooter state={state} onPreview={setPreviewInsert} />
    </div>
  );
}

/** Which spreads take a row of their own: the one in view, every one in a
 *  single column, and the one that would stand alone before it (a hole in
 *  the grid reads as a page that is missing). Pure. */
export function asRows(
  spreads: readonly MapSpread[],
  current: string | undefined,
  columns: number,
): { spread: MapSpread; row: boolean }[] {
  const at = spreads.findIndex((x) => x.id === current);
  return spreads.map((spread, i) => ({
    spread,
    row:
      columns === 1 ||
      i === at ||
      (at > 0 && columns === 2 && i === at - 1 && at % 2 === 1),
  }));
}

function SpreadThumb({
  spread,
  state,
  row,
  current,
  width,
  short,
  facing,
  insertLine,
}: {
  spread: MapSpread;
  state: PagesModuleState;
  /** A row of its own: its heading and folios beside it. */
  row: boolean;
  current: boolean;
  width: number;
  /** A low dock's closer rows. */
  short: boolean;
  /** The document has facing pages: a single page is half a spread. */
  facing: boolean;
  insertLine: boolean;
}) {
  const strings = usePageStrings();
  const { picked, target } = state;
  const heading = spread.pages.map((p) => state.titleOf(p)).find((t) => t);
  const count = spread.pages.length;
  const pageWidth = Math.min(facing ? width / 2 : width, width / count);
  // Its pages keep one scale: the tallest fits the column's width.
  const tallest = Math.max(
    ...spread.pages.map((p) => p.sizePt[1] / Math.max(1, p.sizePt[0])),
  );
  const tileW = Math.max(
    14,
    Math.floor(Math.min(pageWidth, width / Math.max(0.01, tallest))),
  );
  // The ring is the spread's while none of its pages is picked.
  const ringed = current && !spread.pages.some((p) => picked.includes(p.id));
  const range = (
    <button
      type="button"
      data-spread-range={spread.id}
      aria-label={strings.t(M.fitSpreadOf, {
        range: row && heading ? `${heading}, ${spread.folios}` : spread.folios,
      })}
      title={heading ? `${heading} · ${spread.folios}` : undefined}
      onClick={() =>
        state.camera.fit(
          spread.pages.map((p) => p.id),
          count > 1 ? "fitSpread" : "fitPage",
        )
      }
      className="pg-spread-words"
    >
      {row && heading ? (
        <>
          <span data-spread-heading="" className="pg-spread-heading">
            {heading}
          </span>{" "}
        </>
      ) : null}
      <span>{spread.folios}</span>
    </button>
  );
  return (
    <div
      data-thumbnail-spread={spread.id}
      data-viewed={current || undefined}
      className={row ? "pg-spread pg-panel-row" : "pg-spread"}
      style={row ? s.spreadRow(short) : s.spreadCell}
    >
      <div className="pg-spread-pages" data-ringed={ringed || undefined}>
        {spread.pages.map((page) => (
          <PageTile
            key={page.id}
            page={page}
            state={state}
            width={tileW}
            viewed={current}
            line={insertLine && target?.id === page.id}
          />
        ))}
      </div>
      {range}
    </div>
  );
}

function PageTile({
  page,
  state,
  width,
  viewed,
  line,
}: {
  page: MapPage;
  state: PagesModuleState;
  width: number;
  viewed: boolean;
  /** New pages go after this one. */
  line: boolean;
}) {
  const strings = usePageStrings();
  const { snapshots } = useDocument();
  const { map, picked } = state;
  const highlighted = useHighlightedMaster();
  const master = page.masterId ? map.master.get(page.masterId) : undefined;
  const masterUse = highlighted !== null && page.masterId === highlighted;
  const [w, h] = page.sizePt;
  const url = snapshots.get(page.id as never);
  const duplicate = map.pages.some(
    (o) => o.id !== page.id && o.folio === page.folio,
  );
  const masterWords = master
    ? strings.t(M.masterBadge, { master: masterText(master) })
    : undefined;
  return (
    <span style={s.tileWrap}>
      <button
        type="button"
        data-page-tile={page.id}
        data-viewed={viewed || undefined}
        data-master-use={masterUse ? "" : undefined}
        aria-pressed={picked.includes(page.id)}
        aria-label={strings.t(duplicate ? M.pageTilePhysical : M.pageTile, {
          folio: page.folio,
          position: page.position,
        })}
        title={masterWords}
        onClick={(e) => state.pick(page.id, pickOf(e))}
        className="pg-page-tile"
        style={{ width, height: Math.round((width * h) / Math.max(1, w)) }}
      >
        {url ? (
          <img src={url} alt="" style={s.tileImage} draggable={false} />
        ) : null}
        {master ? (
          <span data-page-master={master.id} className="pg-page-master">
            {master.prefix || master.name.slice(0, 1)}
          </span>
        ) : null}
      </button>
      {line ? (
        <span
          data-insert-line={page.id}
          role="note"
          aria-label={strings.t(M.insertLine, { folio: page.folio })}
          style={s.insertLine}
        />
      ) : null}
    </span>
  );
}

/** Previous and next spread, Duplicate spread and Insert. */
function SpreadFooter({
  state,
  onPreview,
}: {
  state: PagesModuleState;
  onPreview: (on: boolean) => void;
}) {
  const strings = usePageStrings();
  const formId = useId();
  const [inserting, setInserting] = useState(false);
  const { map, viewedSpread, camera } = state;
  const at = viewedSpread
    ? map.spreads.findIndex((x) => x.id === viewedSpread.id)
    : -1;
  const go = (to: MapSpread | undefined) => {
    if (!to) return;
    camera.fit(
      to.pages.map((p) => p.id),
      to.pages.length > 1 ? "fitSpread" : "fitPage",
    );
  };
  const step = (by: -1 | 1, label: string, icon: string) => {
    const to = at < 0 ? map.spreads[0] : map.spreads[at + by];
    return (
      <button
        type="button"
        data-pages-step={by < 0 ? "previous" : "next"}
        aria-label={label}
        title={label}
        disabled={!to}
        onClick={() => go(to)}
        className="pg-icon-button"
      >
        <Icon name={icon} size={18} />
      </button>
    );
  };
  return (
    <div data-pages-footer style={s.footerHolder}>
      {inserting ? (
        <InsertPages id={formId} state={state} onPreview={onPreview} />
      ) : null}
      <div className="pg-panel-foot">
        {step(-1, strings.t(M.previousSpread), "ui-chevron-left")}
        <span className="pg-panel-position" data-pages-position="">
          {strings.t(M.position, {
            range: viewedSpread?.folios ?? "–",
            count: map.pages.length,
          })}
        </span>
        {step(1, strings.t(M.nextSpread), "ui-chevron-right")}
        <span className="pg-panel-foot-end">
          {viewedSpread ? (
            <DuplicateSpreadButton
              spread={viewedSpread}
              order={state.order}
              above
            />
          ) : null}
          <button
            type="button"
            data-pages-add
            aria-label={strings.t(M.addPages)}
            title={strings.t(M.addPages)}
            aria-expanded={inserting}
            aria-controls={inserting ? formId : undefined}
            onClick={() => {
              startTransition(() => setInserting(!inserting));
              onPreview(false);
            }}
            className="pg-icon-button"
          >
            <Icon name="ui-plus" size={18} />
          </button>
        </span>
      </div>
    </div>
  );
}
