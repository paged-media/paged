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
//   - New / Duplicate / Delete, Move earlier / later (the page order,
//     `movePage`);
//   - Artboard options for the selected board: its name (page metadata,
//     `x-paged:paged.artboard`), its size (presets, width / height,
//     orientation — `resizePage`, the board's top-left staying put);
//   - Rearrange all: a grid of N columns with a spacing, previewed on the
//     board map first (Direct Layout 18.04): the proposed outlines over the
//     boards as they are, with the artwork shown moving with its board or
//     staying, and nothing written until Rearrange, one batch of
//     `placePage`s (one undo step). Cancel leaves every board where it was.
//     The engine places a page's content relative to its board, so the
//     artwork always moves with it: "Move artwork with boards" off is a
//     preview the engine cannot apply, and says so;
//   - Export per artboard: each board one PNG or PDF file named after it.
//
// Every write is one undo step.

import { useState, useSyncExternalStore } from "react";

import { Checkbox, color } from "@paged-media/panel-kit";

import {
  ListRows,
  PanelToolbar,
  ToolbarBtn,
  useCamera,
  useCanvasClient,
  useCollection,
  useDocument,
} from "@paged-media/shell";
import {
  ARTBOARD_PRESETS,
  artboardFileName,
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

import { downloadBytes } from "../../document/shell-file-saver";
import { useLookup } from "../../document/use-engine-read";
import { fitCamera, layoutPages } from "../../ui/layout";
import { useAnimatedCamera } from "../../ui/useAnimatedCamera";
import { runImageExport } from "../output/export-targets";

export const M = defineMessages("app.artboardsPanel", {
  loading: "Loading artboards…",
  empty: "No artboards.",
  defaultName: "Artboard {n}",
  newArtboard: "New artboard",
  duplicate: "Duplicate artboard",
  delete: "Delete artboard",
  selectFirst: "{action} (select one first)",
  moveEarlier: "Move artboard earlier",
  moveLater: "Move artboard later",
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
  export: "Export artboards",
  format: "Format",
  exportSelected: "Export selected",
  exportAll: "Export all",
  exported: "{n} file(s) exported",
  exportFailed: "Export failed: {message}",
});

/** The board list, the selection and the camera helpers the panel uses. */
function useArtboards() {
  const strings = useStrings();
  const items = useCollection<PageSummaryLike>("pages");
  const boards =
    items === null
      ? null
      : artboardsOf(items, (n) => strings.t(M.defaultName, { n }));
  return boards;
}

export function ArtboardsPanel() {
  const strings = useStrings();
  const client = useCanvasClient();
  const boards = useArtboards();
  const unit = useDocumentUnit();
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
  const [format, setFormat] = useState<"png" | "pdf">("png");
  const [status, setStatus] = useState<string | null>(null);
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

  const selectCreated = (reply: unknown) => {
    const r = reply as {
      kind?: string;
      payload?: { createdPages?: string[] };
    } | null;
    const created =
      r?.kind === "mutationApplied" && r.payload?.createdPages?.[0];
    if (created) selection.set(created);
  };

  const onNew = () =>
    void write({
      op: "insertPage",
      args: {
        afterPageId: (selected ?? boards[boards.length - 1])?.pageId ?? null,
        masterId: null,
      },
    }).then(selectCreated);
  const onDuplicate = selected
    ? () =>
        void write({
          op: "duplicatePage",
          args: { page: selected.pageId },
        }).then(selectCreated)
    : undefined;
  const onDelete = selected
    ? () => {
        selection.set(null);
        void write({ op: "deletePage", args: { pageId: selected.pageId } });
      }
    : undefined;
  const move = (after: Artboard | null) =>
    selected &&
    void write({
      op: "movePage",
      args: {
        page: selected.pageId,
        ...(after ? { after: after.pageId } : {}),
      },
    });
  const onMoveUp =
    at > 0 ? () => move(at >= 2 ? boards[at - 2] : null) : undefined;
  const onMoveDown =
    at >= 0 && at < boards.length - 1 ? () => move(boards[at + 1]) : undefined;

  const resizeTo = (b: Artboard, w: number, h: number) => {
    void write(resizeArtboardMutation(b, { x: b.x, y: b.y, w, h }));
  };

  // The export runs outside the component (editor ADR 229: a `try` with
  // conditionals keeps the component uncompiled); the outcome comes back.
  const exportBoards = (list: readonly Artboard[]) => {
    setStatus(null);
    void exportArtboards(client, boards, list, format).then(
      (files) => setStatus(strings.t(M.exported, { n: files })),
      (err: unknown) =>
        setStatus(
          strings.t(M.exportFailed, {
            message: err instanceof Error ? err.message : String(err),
          }),
        ),
    );
  };

  const label = (action: string, enabled: boolean) =>
    enabled ? action : strings.t(M.selectFirst, { action });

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
          label={strings.t(M.newArtboard)}
          onClick={onNew}
        />
        <ToolbarBtn
          icon="ui-component"
          testId="artboard-duplicate"
          label={label(strings.t(M.duplicate), Boolean(onDuplicate))}
          onClick={onDuplicate}
        />
        <ToolbarBtn
          icon="ui-x"
          testId="artboard-delete"
          label={label(strings.t(M.delete), Boolean(onDelete))}
          onClick={onDelete}
        />
        <ToolbarBtn
          icon="ui-chevron-left"
          testId="artboard-earlier"
          label={label(strings.t(M.moveEarlier), Boolean(onMoveUp))}
          onClick={onMoveUp}
        />
        <ToolbarBtn
          icon="ui-chevron-right"
          testId="artboard-later"
          label={label(strings.t(M.moveLater), Boolean(onMoveDown))}
          onClick={onMoveDown}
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
              strings.t(M.boardOnMap, { name: b.name, page: b.index })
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
              secondary: strings.t(M.boardSummary, {
                page: b.index,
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
      <section
        className="flex flex-col gap-2 px-[14px] py-2"
        data-artboard-export
        aria-label={strings.t(M.export)}
      >
        <div className="pg-panel-heading">{strings.t(M.export)}</div>
        <label className="pg-field">
          <span className="pg-field-name">{strings.t(M.format)}</span>
          <KitSelect
            aria-label={strings.t(M.format)}
            data-artboard-export-format
            value={format}
            onChange={(e) =>
              setFormat(e.target.value === "pdf" ? "pdf" : "png")
            }
          >
            <option value="png">PNG</option>
            <option value="pdf">PDF</option>
          </KitSelect>
        </label>
        <div className="flex gap-2">
          <button
            type="button"
            data-artboard-export-selected
            disabled={!selected}
            className="pg-outline-button flex-1"
            onClick={() => selected && void exportBoards([selected])}
          >
            {strings.t(M.exportSelected)}
          </button>
          <button
            type="button"
            data-artboard-export-all
            disabled={boards.length === 0}
            className="pg-outline-button flex-1"
            onClick={() => void exportBoards(boards)}
          >
            {strings.t(M.exportAll)}
          </button>
        </div>
        {status ? (
          <div
            className="pg-ui-xs text-muted-foreground"
            data-artboard-export-status
          >
            {status}
          </div>
        ) : null}
      </section>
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

/** Export `list` of `boards` as PNG (one file each, through the image
 *  export) or PDF (one page each); the number of files written. */
async function exportArtboards(
  client: ReturnType<typeof useCanvasClient>,
  boards: readonly Artboard[],
  list: readonly Artboard[],
  format: "png" | "pdf",
): Promise<number> {
  if (format === "png") {
    const r = await runImageExport(client, {
      pageIds: boards.map((b) => b.pageId),
      pageSizesPt: boards.map((b): [number, number] => [b.w, b.h]),
      settings: {
        format: "png",
        dpi: 150,
        quality: 0.92,
        scope: "range",
        range: list.map((b) => String(boards.indexOf(b) + 1)).join(","),
      },
      pageNames: boards.map((b) => b.name),
    });
    return r.files;
  }
  const taken = new Set<string>();
  let files = 0;
  for (const b of list) {
    const i = boards.indexOf(b);
    const { bytes } = await client.exportPdf({
      pageFrom: i,
      pageTo: i,
      title: b.name,
    });
    downloadBytes(
      bytes,
      artboardFileName(b.name, "pdf", taken),
      "application/pdf",
    );
    files += 1;
  }
  return files;
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.5;
}
