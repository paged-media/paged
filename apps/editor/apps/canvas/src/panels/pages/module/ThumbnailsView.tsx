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

// Pages → Thumbnails (Direct Layout 15.01): the page map as miniatures,
// by section and spread, each page with its folio and its master's prefix.
// A click on a page fits that page; its spread's range label fits the
// spread. Shift and Cmd/Ctrl pick pages without moving the camera.
//
// The footer is Insert after [folio] and Append: the SAME commands as
// Layout ▸ Add page / Append page and the Insert-after key, so every route
// gives the same pages. Insert options say how many pages and with which
// master (the named page's by default). Before Insert after runs, a line
// marks where the pages go; after it, the new page is picked, revealed and
// its section kept open.

import { useLayoutEffect, useRef, useState } from "react";

import { Checkbox, color } from "@paged-media/panel-kit";
import { Icon, useDocument, useRegistries } from "@paged-media/shell";
import { KitSelect, NumberInput, SliderField } from "@paged-media/ui";

import {
  PAGED_INSERT_APPEND_PAGE,
  PAGED_INSERT_NEW_PAGE,
} from "../../../commands/insert/ids";
import {
  DELETE_PAGES,
  DeletePagesDialog,
  pinPages,
  type PagesPin,
} from "../delete-pages-dialog";
import { useHighlightedMaster } from "./master-highlight";
import { M } from "./messages";
import { usePageStrings } from "./page-words";
import { masterText, type MapPage, type MapSpread } from "./page-map";
import { pickOf, type PagesModuleState } from "./use-pages-module";
import { sectionTitle, groupBySection } from "./sections";
import * as s from "./styles";

export function ThumbnailsView({ state }: { state: PagesModuleState }) {
  const strings = usePageStrings();
  const { snapshots } = useDocument();
  const { map, picked, viewedSpread, target } = state;
  const [stored, setSize] = useState(55);
  // The slider's draft while it moves: the tiles follow it live.
  const [previewSize, setPreviewSize] = useState<number | null>(null);
  const size = previewSize ?? stored;
  const [grouped, setGrouped] = useState(true);
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
  const [previewInsert, setPreviewInsert] = useState(false);
  const highlighted = useHighlightedMaster();
  const listRef = useRef<HTMLDivElement | null>(null);

  // A page just picked (an insertion's new page among them) is revealed,
  // with its section open.
  const lastPicked = picked[picked.length - 1] ?? null;
  const lastSection = lastPicked
    ? (map.page.get(lastPicked)?.section ?? -1)
    : -1;
  if (lastSection >= 0 && collapsed.has(lastSection)) {
    const next = new Set(collapsed);
    next.delete(lastSection);
    setCollapsed(next);
  }
  useLayoutEffect(() => {
    if (!lastPicked) return;
    const tile = listRef.current?.querySelector<HTMLElement>(
      `[data-page-tile="${CSS.escape(lastPicked)}"]`,
    );
    tile?.scrollIntoView?.({ block: "nearest" });
  }, [lastPicked]);

  const width = Math.round((200 * size) / 100);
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

  const tile = (page: MapPage, count: number) => {
    const isPicked = picked.includes(page.id);
    const master = page.masterId ? map.master.get(page.masterId) : undefined;
    const [w, h] = page.sizePt;
    const tileW = Math.max(28, Math.round(width / Math.max(1, count)));
    const tileH = Math.round((tileW * h) / Math.max(1, w));
    const url = snapshots.get(page.id as never);
    const duplicate = map.pages.some(
      (o) => o.id !== page.id && o.folio === page.folio,
    );
    return (
      <div key={page.id} style={s.tileWrap}>
        <button
          type="button"
          data-page-tile={page.id}
          data-viewed={
            viewedSpread?.pages.some((p) => p.id === page.id) || undefined
          }
          data-master-use={
            highlighted !== null && page.masterId === highlighted
              ? ""
              : undefined
          }
          aria-pressed={isPicked}
          aria-label={strings.t(duplicate ? M.pageTilePhysical : M.pageTile, {
            folio: page.folio,
            position: page.position,
          })}
          onClick={(e) => state.pick(page.id, pickOf(e))}
          style={s.tile(
            tileW,
            tileH,
            isPicked,
            highlighted !== null && page.masterId === highlighted,
          )}
        >
          {url ? (
            <img src={url} alt="" style={s.tileImage} draggable={false} />
          ) : null}
          {master ? (
            <span
              data-page-master={master.id}
              title={strings.t(M.masterBadge, { master: masterText(master) })}
              style={s.masterBadge}
            >
              {master.prefix || master.name.slice(0, 1)}
            </span>
          ) : null}
        </button>
        <span className="pg-value" style={s.tileFolio}>
          {page.folio}
        </span>
        {previewInsert && target?.id === page.id ? (
          <span
            data-insert-line={page.id}
            role="note"
            aria-label={strings.t(M.insertLine, { folio: page.folio })}
            style={s.insertLine(tileH)}
          />
        ) : null}
      </div>
    );
  };

  return (
    <div data-pages-thumbnails style={s.viewColumn}>
      <div style={s.controlsRow}>
        <div style={{ ...s.sliderLabel, flex: 1, minWidth: 0 }}>
          <span>{strings.t(M.thumbnailSize)}</span>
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
        <Checkbox
          checked={grouped}
          onChange={setGrouped}
          label={strings.t(M.groupFacing)}
          inputProps={{ "data-group-facing": "" } as never}
        />
      </div>
      <div ref={listRef} data-pages-list style={s.scroller}>
        {groupBySection(units).map(({ section, spreads }) => {
          const open = !collapsed.has(section);
          const title = sectionTitle(strings, map, section);
          return (
            <section
              key={section}
              data-page-section={section}
              style={s.section}
            >
              {map.sections.length > 1 || map.sections[0]?.id ? (
                <button
                  type="button"
                  aria-expanded={open}
                  data-section-toggle={section}
                  onClick={() => {
                    const next = new Set(collapsed);
                    if (open) next.add(section);
                    else next.delete(section);
                    setCollapsed(next);
                  }}
                  style={s.sectionHeader}
                >
                  <Icon
                    name={open ? "ui-chevron-down" : "ui-chevron-right"}
                    size={12}
                  />
                  <span>{title}</span>
                </button>
              ) : null}
              {open
                ? spreads.map((spread) => (
                    <div
                      key={spread.id}
                      data-thumbnail-spread={spread.id}
                      style={s.spreadRow}
                    >
                      <div style={s.spreadPages}>
                        {spread.pages.map((p) => tile(p, spread.pages.length))}
                      </div>
                      <button
                        type="button"
                        data-spread-range={spread.id}
                        aria-label={strings.t(M.fitSpreadOf, {
                          range: spread.folios,
                        })}
                        onClick={() =>
                          state.camera.fit(
                            spread.pages.map((p) => p.id),
                            spread.pages.length > 1 ? "fitSpread" : "fitPage",
                          )
                        }
                        style={s.rangeLabel}
                      >
                        {spread.folios}
                      </button>
                    </div>
                  ))
                : null}
            </section>
          );
        })}
      </div>
      <InsertFooter state={state} onPreview={setPreviewInsert} />
    </div>
  );
}

/** Insert after [folio], Append, their options, and Delete pages…. */
function InsertFooter({
  state,
  onPreview,
}: {
  state: PagesModuleState;
  onPreview: (on: boolean) => void;
}) {
  const strings = usePageStrings();
  const { commands } = useRegistries();
  const { map, target, picked } = state;
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(1);
  // undefined: the named page's own master.
  const [master, setMaster] = useState<string | null | undefined>(undefined);
  const [pin, setPin] = useState<PagesPin | null>(null);
  const targetMaster = target?.masterId
    ? map.master.get(target.masterId)
    : undefined;
  const chosen =
    master === undefined
      ? targetMaster
      : master === null
        ? undefined
        : map.master.get(master);
  const masterWords = chosen ? masterText(chosen) : strings.t(M.noMaster);
  const payload = () => ({
    count,
    ...(master !== undefined ? { master } : {}),
  });
  const onePage = map.pages.length <= 1;
  // The footer deletes the pages picked; the List names one page instead.
  const deleteLabel = onePage
    ? strings.t(DELETE_PAGES.keepOne)
    : picked.length === 0
      ? strings.t(DELETE_PAGES.openFirst)
      : strings.t(DELETE_PAGES.open);
  return (
    <div data-pages-footer style={s.footer}>
      <details
        open={open}
        onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
        data-insert-options
      >
        <summary style={s.summary}>
          <span>{strings.t(M.insertOptions)}</span>
          <span className="pg-value" style={{ color: color.mutedFg }}>
            {strings.t(M.insertSummary, { count, master: masterWords })}
          </span>
        </summary>
        <div style={s.optionsGrid}>
          <label style={s.fieldLabel}>
            <span>{strings.t(M.insertCount)}</span>
            <NumberInput
              value={count}
              min={1}
              max={99}
              precision={0}
              inputAttributes={{ "data-insert-count": "" }}
              onChange={(v) =>
                setCount(Math.min(99, Math.max(1, Math.round(v))))
              }
            />
          </label>
          <label style={s.fieldLabel}>
            <span>{strings.t(M.insertMaster)}</span>
            <KitSelect
              data-insert-master
              value={master === undefined ? "" : (master ?? "none")}
              onChange={(e) => {
                const v = e.target.value;
                setMaster(v === "" ? undefined : v === "none" ? null : v);
              }}
            >
              <option value="">
                {targetMaster
                  ? masterText(targetMaster)
                  : strings.t(M.noMaster)}
              </option>
              {map.masters
                .filter((m) => m.id !== targetMaster?.id)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {masterText(m)}
                  </option>
                ))}
              <option value="none">{strings.t(M.noMaster)}</option>
            </KitSelect>
          </label>
        </div>
      </details>
      <div style={s.footerButtons}>
        <button
          type="button"
          data-pages-delete
          disabled={onePage || picked.length === 0}
          title={deleteLabel}
          aria-label={deleteLabel}
          onClick={() => setPin(pinPages(picked, state.order))}
          style={s.iconButton}
        >
          <Icon name="ui-trash" size={14} />
        </button>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          data-pages-append
          title={strings.t(M.appendTitle)}
          onClick={() =>
            void commands.invoke(PAGED_INSERT_APPEND_PAGE, payload())
          }
          style={s.secondaryButton}
        >
          {strings.t(M.append)}
        </button>
        <button
          type="button"
          data-pages-insert-after={target?.id ?? ""}
          disabled={!target}
          onPointerEnter={() => onPreview(true)}
          onPointerLeave={() => onPreview(false)}
          onFocus={() => onPreview(true)}
          onBlur={() => onPreview(false)}
          onClick={() => void commands.invoke(PAGED_INSERT_NEW_PAGE, payload())}
          style={s.primaryButton}
        >
          {strings.t(M.insertAfter, { folio: target?.folio ?? "" })}
        </button>
      </div>
      {pin ? (
        <DeletePagesDialog pin={pin} onClose={() => setPin(null)} />
      ) : null}
    </div>
  );
}
