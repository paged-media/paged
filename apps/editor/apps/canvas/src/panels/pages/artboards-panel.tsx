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

// Engine ADR 1011 — the Artboards panel. Every page is an artboard placed
// on the canvas; this lists them in page order and edits them:
//
//   - a row selects its board (the Artboard tool's selection) and takes
//     the camera there;
//   - New / Duplicate / Delete, Move earlier / later: the verbs of
//     `commands/artboards.ts` (the order never moves a board);
//   - Artboard options for the selected board: its name (`nameArtboard`),
//     its size (presets, width / height, orientation — `resizePage`, the
//     board's top-left staying put);
//   - Rearrange all: a grid of N columns with a spacing, previewed on the
//     board map first (Direct Layout 18.04): the proposed outlines over the
//     boards as they are, with the artwork shown moving with its board or
//     staying, and nothing written until Rearrange, one batch of
//     `placePage`s (one undo step). Cancel leaves every board where it was.
//     The engine places a page's content relative to its board, so the
//     artwork always moves with it: "Move artwork with boards" off is a
//     preview the engine cannot apply, and says so;
//   - Export artboards…: the dialog that writes the chosen ones.
//
// Every write is one undo step.

import { useState, useSyncExternalStore } from "react";

import { Checkbox, color } from "@paged-media/panel-kit";

import {
  ListRows,
  PanelToolbar,
  ToolbarBtn,
  useCamera,
  useCollection,
  useDeclaredPageNoun,
  useDocument,
  usePaged,
  useRegistries,
  useRegistryView,
} from "@paged-media/shell";
import {
  ARTBOARD_PRESETS,
  artboardSelectionOf,
  artboardsOf,
  renameArtboardMutation,
  resizeArtboardMutation,
  type Artboard,
  type PageSummaryLike,
} from "@paged-media/tools";
import {
  formatLengthPair,
  KitSelect,
  LengthInput,
  NumberInput,
  useDocumentUnit,
} from "@paged-media/ui";
import { defineMessages, useStrings } from "@paged-media/strings";
import { M as PANEL_TITLES } from "../panel-titles";

import {
  M as ARTBOARDS,
  ARTBOARD_COMMANDS,
  PAGED_ARTBOARD_EXPORT,
  type ArtboardVerb,
} from "../../commands/artboards";
import { useLookup } from "../../document/use-engine-read";
import { fitCamera, layoutPages } from "../../ui/layout";
import { useAnimatedCamera } from "../../ui/useAnimatedCamera";

export const M = defineMessages("app.artboardsPanel", {
  loading: "Loading artboards…",
  empty: "No artboards.",
  selectFirst: "{action} (select one first)",
  options: "Artboard options",
  name: "Name",
  preset: "Size",
  custom: "Custom",
  width: "Width",
  height: "Height",
  orientation: "Orientation",
  portrait: "Portrait",
  landscape: "Landscape",
  rearrange: "Rearrange all",
  boardSummary: "Page {page} · {size} · {orientation}",
  /** Where the document's pages are artboards and nothing else. */
  boardPlace: "{page} of {count} · {size} · {orientation}",
  map: "Artboard map",
  boardOnMap: "{name}, page {page}",
  preview: "Preview",
  previewNote: "Preview: nothing moves until Rearrange.",
  moveArtwork: "Move artwork with boards",
  artworkMoves: "The artwork moves with its board.",
  artworkGate:
    "Not available: a board's artwork is placed relative to the board, so it always moves with it.",
  cancel: "Cancel",
  columns: "Columns",
  spacing: "Spacing",
  rearrangeApply: "Rearrange",
});

/** The board list, the selection and the camera helpers the panel uses. */
function useArtboards() {
  const strings = useStrings();
  const items = useCollection<PageSummaryLike>("pages");
  const boards =
    items === null
      ? null
      : artboardsOf(items, (n) => strings.t(ARTBOARDS.defaultName, { n }));
  return boards;
}

export function ArtboardsPanel() {
  const strings = useStrings();
  const paged = usePaged();
  const client = paged.client;
  const boards = useArtboards();
  const unit = useDocumentUnit();
  const noun = useDeclaredPageNoun();
  // What a menu entry does, a button does: a host that withholds the command
  // withholds both.
  const registries = useRegistries();
  const commands = useRegistryView(registries.commands);
  const { handle, snapshots } = useDocument();
  const { camera, setCamera, viewportSize } = useCamera();
  const animateCamera = useAnimatedCamera(camera, setCamera);
  const selection = artboardSelectionOf(client);
  const selectedId = useSyncExternalStore(
    selection.subscribe,
    selection.get,
    selection.get,
  );
  const [columns, setColumns] = useState(3);
  const [spacingPt, setSpacingPt] = useState(72);
  // The rearrangement under preview: nothing is written until Rearrange.
  const [previewing, setPreviewing] = useState(false);
  const [artworkMoves, setArtworkMoves] = useState(true);
  const proposed = useLookup(
    previewing ? { kind: "artboardGrid", columns, spacing: spacingPt } : null,
  ).value;

  if (boards === null) {
    return (
      <div
        className="p-3 text-note text-muted-foreground"
        data-artboards-panel="loading"
      >
        {strings.t(M.loading)}
      </div>
    );
  }

  const selected = boards.find((b) => b.pageId === selectedId) ?? null;
  const at = selected ? boards.indexOf(selected) : -1;

  const write = (mutation: unknown) =>
    client.mutate(mutation as never).catch(() => null);

  const select = (b: Artboard) => {
    selection.set(b.pageId);
    const [vw, vh] = viewportSize;
    if (vw < 10 || vh < 10 || !handle) return;
    const idx = handle.pageIds.indexOf(b.pageId);
    const rect = layoutPages(handle.pageSizesPt, handle.pageOriginsPt)[idx];
    if (rect) animateCamera(fitCamera(vw, vh, rect));
  };

  const offered = (id: string) =>
    commands.get(id) !== undefined && (commands.offered?.(id) ?? true);
  const run = (id: string) => () => void registries.commands.invoke(id);
  const verb = (v: ArtboardVerb) =>
    offered(ARTBOARD_COMMANDS[v]) ? run(ARTBOARD_COMMANDS[v]) : undefined;

  const resizeTo = (b: Artboard, w: number, h: number) => {
    void write(resizeArtboardMutation(b, { x: b.x, y: b.y, w, h }));
  };

  const button = (v: ArtboardVerb, enabled: boolean) => {
    const action = strings.t(ARTBOARDS[v]);
    return {
      label: selected ? action : strings.t(M.selectFirst, { action }),
      onClick: enabled ? verb(v) : undefined,
    };
  };

  const preset = selected
    ? (ARTBOARD_PRESETS.find(
        (p) =>
          (near(p.w, selected.w) && near(p.h, selected.h)) ||
          (near(p.h, selected.w) && near(p.w, selected.h)),
      )?.id ?? "custom")
    : "custom";
  const landscape = selected ? selected.w > selected.h : false;

  return (
    <div data-artboards-panel="ready">
      <PanelToolbar>
        <ToolbarBtn
          icon="ui-plus"
          testId="artboard-new"
          label={strings.t(ARTBOARDS.add)}
          onClick={verb("add")}
        />
        <ToolbarBtn
          icon="ui-component"
          testId="artboard-duplicate"
          {...button("duplicate", selected !== null)}
        />
        <ToolbarBtn
          icon="ui-x"
          testId="artboard-delete"
          {...button("delete", selected !== null && boards.length > 1)}
        />
        <ToolbarBtn
          icon="ui-chevron-left"
          testId="artboard-earlier"
          {...button("earlier", at > 0)}
        />
        <ToolbarBtn
          icon="ui-chevron-right"
          testId="artboard-later"
          {...button("later", at >= 0 && at < boards.length - 1)}
        />
      </PanelToolbar>
      {boards.length === 0 ? (
        <div
          className="p-3 text-note text-muted-foreground"
          data-empty-artboards
        >
          {strings.t(M.empty)}
        </div>
      ) : (
        <div data-artboard-list>
          <ArtboardMap
            boards={boards}
            proposed={
              proposed && new Map(proposed.map((p) => [p.page, p.originPt]))
            }
            artworkMoves={artworkMoves}
            selectedId={selectedId}
            snapshots={snapshots}
            label={(b) =>
              noun
                ? b.name
                : strings.t(M.boardOnMap, { name: b.name, page: b.index })
            }
            title={strings.t(M.map)}
            onSelect={select}
          />
          <ListRows
            label={strings.t(PANEL_TITLES.artboards)}
            rows={boards.map((b) => ({
              key: b.pageId,
              icon: "tool-artboard",
              primary: b.name,
              secondary: strings.t(noun ? M.boardPlace : M.boardSummary, {
                page: b.index,
                count: boards.length,
                size: formatLengthPair(b.w, b.h, unit),
                orientation: strings.t(b.w > b.h ? M.landscape : M.portrait),
              }),
              selected: b.pageId === selectedId,
              onClick: () => select(b),
            }))}
          />
        </div>
      )}
      {selected ? (
        <section
          className="flex flex-col gap-2 px-[14px] py-2"
          data-artboard-options={selected.pageId}
          aria-label={strings.t(M.options)}
        >
          <div className="pg-panel-heading">{strings.t(M.options)}</div>
          <label className="pg-field">
            <span className="pg-field-name">{strings.t(M.name)}</span>
            <input
              key={`${selected.pageId}:${selected.name}`}
              data-artboard-name
              className="pg-input flex-1"
              defaultValue={selected.named ? selected.name : ""}
              placeholder={selected.name}
              aria-label={strings.t(M.name)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              onBlur={(e) => {
                const next = e.currentTarget.value.trim();
                const was = selected.named ? selected.name : "";
                if (next !== was) {
                  void write(renameArtboardMutation(selected.pageId, next));
                }
              }}
            />
          </label>
          <label className="pg-field">
            <span className="pg-field-name">{strings.t(M.preset)}</span>
            <KitSelect
              aria-label={strings.t(M.preset)}
              data-artboard-preset
              value={preset}
              onChange={(e) => {
                const p = ARTBOARD_PRESETS.find((x) => x.id === e.target.value);
                if (!p) return;
                const [w, h] =
                  landscape === p.w > p.h || p.w === p.h
                    ? [p.w, p.h]
                    : [p.h, p.w];
                resizeTo(selected, w, h);
              }}
            >
              <option value="custom">{strings.t(M.custom)}</option>
              {ARTBOARD_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </KitSelect>
          </label>
          <div className="pg-field">
            <span className="pg-field-name">{strings.t(M.width)}</span>
            <span data-artboard-width className="flex-1">
              <LengthInput
                aria-label={strings.t(M.width)}
                valuePt={selected.w}
                min={1}
                onChangePt={() => {}}
                onCommitPt={(w) => resizeTo(selected, w, selected.h)}
              />
            </span>
          </div>
          <div className="pg-field">
            <span className="pg-field-name">{strings.t(M.height)}</span>
            <span data-artboard-height className="flex-1">
              <LengthInput
                aria-label={strings.t(M.height)}
                valuePt={selected.h}
                min={1}
                onChangePt={() => {}}
                onCommitPt={(h) => resizeTo(selected, selected.w, h)}
              />
            </span>
          </div>
          <div
            className="flex items-center gap-2 pg-ui-xs"
            role="group"
            aria-label={strings.t(M.orientation)}
          >
            <span className="w-20">{strings.t(M.orientation)}</span>
            {(["portrait", "landscape"] as const).map((o) => {
              const on = (o === "landscape") === landscape;
              return (
                <button
                  key={o}
                  type="button"
                  data-artboard-orientation={o}
                  aria-pressed={on}
                  className="pg-outline-button"
                  onClick={() => {
                    if (!on) resizeTo(selected, selected.h, selected.w);
                  }}
                >
                  {strings.t(o === "portrait" ? M.portrait : M.landscape)}
                </button>
              );
            })}
          </div>
        </section>
      ) : null}
      <section
        className="flex flex-col gap-2 px-[14px] py-2"
        data-artboard-rearrange
        aria-label={strings.t(M.rearrange)}
      >
        <div className="pg-panel-heading">{strings.t(M.rearrange)}</div>
        <div className="pg-field">
          <span className="pg-field-name">{strings.t(M.columns)}</span>
          <span data-artboard-columns className="flex-1">
            <NumberInput
              aria-label={strings.t(M.columns)}
              value={columns}
              min={1}
              max={50}
              precision={0}
              onChange={(v) => {
                setColumns(Math.max(1, Math.round(v)));
                setPreviewing(true);
              }}
            />
          </span>
        </div>
        <div className="pg-field">
          <span className="pg-field-name">{strings.t(M.spacing)}</span>
          <span data-artboard-spacing className="flex-1">
            <LengthInput
              aria-label={strings.t(M.spacing)}
              valuePt={spacingPt}
              min={0}
              onChangePt={(v) => {
                setSpacingPt(v);
                setPreviewing(true);
              }}
            />
          </span>
        </div>
        <Checkbox
          checked={artworkMoves}
          onChange={(on) => {
            setArtworkMoves(on);
            setPreviewing(true);
          }}
          label={strings.t(M.moveArtwork)}
          inputProps={{ "data-artboard-move-artwork": "" } as never}
        />
        <p
          className="pg-ui-xs text-muted-foreground"
          data-artboard-artwork-note
          role={artworkMoves ? undefined : "note"}
        >
          {strings.t(artworkMoves ? M.artworkMoves : M.artworkGate)}
        </p>
        {previewing ? (
          <p
            className="pg-ui-xs text-muted-foreground"
            data-artboard-preview-note
          >
            {strings.t(M.previewNote)}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-artboard-rearrange-preview
            disabled={boards.length === 0 || previewing}
            className="pg-outline-button"
            onClick={() => setPreviewing(true)}
          >
            {strings.t(M.preview)}
          </button>
          <button
            type="button"
            data-artboard-rearrange-cancel
            disabled={!previewing}
            className="pg-outline-button"
            onClick={() => {
              setPreviewing(false);
              setArtworkMoves(true);
              setColumns(3);
              setSpacingPt(72);
            }}
          >
            {strings.t(M.cancel)}
          </button>
          <button
            type="button"
            data-artboard-rearrange-apply
            disabled={boards.length === 0 || !artworkMoves}
            title={artworkMoves ? undefined : strings.t(M.artworkGate)}
            className="pg-outline-button pg-primary-button"
            onClick={() => {
              setPreviewing(false);
              void write({
                op: "arrangeArtboards",
                args: { columns, spacing: spacingPt },
              });
            }}
          >
            {strings.t(M.rearrangeApply)}
          </button>
        </div>
      </section>
      {offered(PAGED_ARTBOARD_EXPORT) ? (
        <section className="px-[14px] py-2">
          <button
            type="button"
            data-artboard-export
            disabled={boards.length === 0}
            className="pg-outline-button w-full"
            onClick={run(PAGED_ARTBOARD_EXPORT)}
          >
            {strings.t(ARTBOARDS.export)}
          </button>
        </section>
      ) : null}
    </div>
  );
}

/** The map's room, and the least a board's longer side is drawn at. */
const MAP_WIDTH_PX = 200;
const MAP_HEIGHT_PX = 140;
const MAP_BOARD_PX = 56;

/** The boards where they sit on the canvas, scaled to the panel, each
 *  with its artwork (the page's thumbnail) and page number. Under a
 *  rearrangement preview the proposed outlines are drawn over them, with
 *  the artwork inside them when it moves with its board, else left where
 *  it is. */
function ArtboardMap({
  boards,
  proposed,
  artworkMoves,
  selectedId,
  snapshots,
  label,
  title,
  onSelect,
}: {
  boards: readonly Artboard[];
  /** Each board's proposed place, by page. */
  proposed: ReadonlyMap<string, readonly [number, number]> | null | undefined;
  artworkMoves: boolean;
  selectedId: string | null;
  snapshots: ReadonlyMap<unknown, string>;
  label: (b: Artboard) => string;
  title: string;
  onSelect: (b: Artboard) => void;
}) {
  const boxes = boards.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h }));
  if (proposed)
    boards.forEach((b) => {
      const at = proposed.get(b.pageId);
      if (at) boxes.push({ x: at[0], y: at[1], w: b.w, h: b.h });
    });
  const x0 = Math.min(...boxes.map((r) => r.x));
  const y0 = Math.min(...boxes.map((r) => r.y));
  const x1 = Math.max(...boxes.map((r) => r.x + r.w));
  const y1 = Math.max(...boxes.map((r) => r.y + r.h));
  const pad = Math.max(...boards.map((b) => Math.max(b.w, b.h))) * 0.1;
  // The boards stay large enough to read and to press: a document of many
  // pages gets a map that scrolls, not one that shrinks to a strip.
  const width = x1 - x0 + 2 * pad;
  const height = y1 - y0 + 2 * pad;
  const side = Math.max(...boards.map((b) => Math.max(b.w, b.h)));
  const scale = Math.max(
    MAP_BOARD_PX / side,
    Math.min(MAP_WIDTH_PX / width, MAP_HEIGHT_PX / height),
  );
  // One pixel of the map in the document's points.
  const stroke = 1 / scale;
  const art = (b: Artboard, x: number, y: number) => {
    const url = snapshots.get(b.pageId);
    return url ? (
      <image
        href={url}
        x={x}
        y={y}
        width={b.w}
        height={b.h}
        preserveAspectRatio="none"
      />
    ) : null;
  };
  return (
    <div style={{ maxHeight: 200, overflow: "auto", padding: "4px 12px" }}>
      <svg
        data-artboard-map
        role="group"
        aria-label={title}
        viewBox={`${x0 - pad} ${y0 - pad} ${width} ${height}`}
        style={{
          width: width * scale,
          height: height * scale,
          display: "block",
          margin: "0 auto",
        }}
      >
        {boards.map((b) => {
          const moved = proposed?.get(b.pageId);
          return (
            <g key={b.pageId}>
              <rect
                data-map-board={b.pageId}
                role="button"
                aria-label={label(b)}
                tabIndex={0}
                x={b.x}
                y={b.y}
                width={b.w}
                height={b.h}
                fill="var(--paper, #fff)"
                stroke={
                  b.pageId === selectedId
                    ? "var(--pg-selected-ref, #2149d8)"
                    : "var(--pg-group-perimeter, #d4d4d8)"
                }
                strokeWidth={stroke * (b.pageId === selectedId ? 2 : 1)}
                onClick={() => onSelect(b)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect(b);
                  }
                }}
              />
              {!moved || !artworkMoves ? (
                <g data-map-artwork={b.pageId} pointerEvents="none">
                  {art(b, b.x, b.y)}
                </g>
              ) : null}
              <text
                x={b.x + stroke * 4}
                y={b.y + stroke * 14}
                fontSize={stroke * 12}
                fill={color.mutedFg}
                pointerEvents="none"
              >
                {b.index}
              </text>
              {moved ? (
                <g
                  data-preview-board={b.pageId}
                  data-at={`${moved[0]},${moved[1]}`}
                  pointerEvents="none"
                >
                  {artworkMoves ? art(b, moved[0], moved[1]) : null}
                  <rect
                    x={moved[0]}
                    y={moved[1]}
                    width={b.w}
                    height={b.h}
                    fill="none"
                    stroke="var(--pg-focus, #2149d8)"
                    strokeDasharray={`${stroke * 4} ${stroke * 3}`}
                    strokeWidth={stroke}
                  />
                </g>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.5;
}
