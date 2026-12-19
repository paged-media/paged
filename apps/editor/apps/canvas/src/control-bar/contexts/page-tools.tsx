/*
 * This file is part of paged (https://paged.media).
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

// The Page and Artboard tools' bars (CB-2c, studies 09.04 and 09.05;
// editor ADR 1255): the controls that read and write the document, beside
// the tools' own options (the page's folio, the board's name, Snap to
// boards), which the shell draws from the tools' specs.
//
//   Page tool      Preset, Width and Height of the page the tool acts on,
//                  its Master, Insert after (what Alt-click does) and
//                  Margins (Layout ▸ Margins and columns). The page is
//                  the tool's target (`pageToolOf`): the one it identified
//                  when it was taken up, or the one last clicked. While a
//                  number is typed here the tool keeps that page
//                  highlighted, and the bar brings it into view.
//   Artboard tool  X, Y and the size of the selected board (the Artboard
//                  tool's and the Artboards panel's selection), and what
//                  Alt-drag does.
//
// Every write is the one the tool's gesture sends for the same change
// (`resizePageMutation`, `insertPageAfterMutation`, `placeArtboardMutation`,
// `resizeArtboardMutation`): one implementation, one undo step each.

import type { ReactNode } from "react";
import { useSyncExternalStore } from "react";

import {
  useCanvasClient,
  useCollection,
  useDocument,
  useRegistries,
  type ControlContribution,
  type ControlGroupContribution,
} from "@paged-media/shell";
import { toolContext } from "@paged-media/shell/control-bar-ui";
import { defineMessages, t, useStrings } from "@paged-media/strings";
import {
  ARTBOARD_TOOL_ID,
  PAGE_PRESETS,
  PAGE_TOOL_ID,
  artboardSelectionOf,
  artboardsOf,
  insertPageAfterMutation,
  pageFolio,
  pagePresetOf,
  pageToolOf,
  placeArtboardMutation,
  presetSize,
  resizeArtboardMutation,
  resizePageMutation,
  type PageSummaryLike,
  type PageToolSummary,
} from "@paged-media/tools";

import { PAGED_LAYOUT_MARGINS_COLUMNS } from "../../app/publication-setup/publication-setup-command";
import { usePageReadout } from "../../cockpit/control-bar";
import {
  masterText,
  splitMasterLabel,
} from "../../panels/pages/module/page-map";
import { NumField } from "../fields";
import { BarButton, BarChoice, BarReadout } from "./kit";
import { barContribution, type BarContribution } from "./types";

export const PT = defineMessages("app.pageToolBar", {
  pageSize: "Page size",
  preset: "Preset",
  presetTitle: "Paper size of page {page}",
  custom: "Custom",
  width: "Width",
  height: "Height",
  widthTitle: "Width of page {page}",
  heightTitle: "Height of page {page}",
  master: "Master",
  masterTitle: "Master of page {page}",
  none: "None",
  pages: "Pages",
  altClick: "Alt-click",
  insertAfter: "Insert after",
  insertAfterTitle:
    "Insert a page after page {page} (Alt-click a page does the same)",
  options: "Options",
  margins: "Margins",
  marginsTitle: "Margins and columns",
  board: "Artboard",
  boardX: "X of the board on the canvas",
  boardY: "Y of the board on the canvas",
  size: "Size",
  boardWidth: "Width of the board",
  boardHeight: "Height of the board",
  altDrag: "Alt-drag",
  duplicate: "Duplicate",
  duplicateTitle: "Alt-drag a board to place a copy of it where you drop it",
});

const PAGE = [toolContext(PAGE_TOOL_ID)] as const;
const ARTBOARD = [toolContext(ARTBOARD_TOOL_ID)] as const;

/** The master choice that removes the page's master. */
const NO_MASTER = "__none__";

interface MasterRow {
  selfId: string;
  label: string;
}

/** Send one write; a refusal leaves the document as it was. */
function useWrite() {
  const client = useCanvasClient();
  return (mutation: unknown) =>
    void client.mutate(mutation as never).catch(() => null);
}

// ── Page tool ─────────────────────────────────────────────────────────

/** The page the Page tool acts on, as the pages collection reads it. */
function usePageTarget() {
  const client = useCanvasClient();
  const store = pageToolOf(client);
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  const pages = useCollection<PageToolSummary>("pages") ?? [];
  const at = state.target
    ? pages.findIndex((p) => p.selfId === state.target)
    : -1;
  const page = at >= 0 ? pages[at]! : null;
  return { store, page, folio: page ? pageFolio(page, at) : "" };
}

/** Brings a page into view when it is not the one the view is on. */
function useKeepInView() {
  const readout = usePageReadout();
  const { handle } = useDocument();
  return (pageId: string) => {
    const i = handle ? handle.pageIds.findIndex((id) => id === pageId) : -1;
    if (readout && i >= 0 && readout.current !== i) readout.go(i);
  };
}

/** While a field inside has focus, the target is being edited: the tool
 *  keeps it highlighted, and the view keeps it in sight (09.04). */
function EditsTarget({ children }: { children: ReactNode }) {
  const { store, page } = usePageTarget();
  const keepInView = useKeepInView();
  return (
    <span
      style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
      onFocus={() => {
        store.set({ editing: true });
        if (page) keepInView(page.selfId);
      }}
      onBlur={() => store.set({ editing: false })}
    >
      {children}
    </span>
  );
}

function PagePreset() {
  const strings = useStrings();
  const { page, folio } = usePageTarget();
  const write = useWrite();
  const w = page ? Number(page.sizePt[0]) : 0;
  const h = page ? Number(page.sizePt[1]) : 0;
  const options = PAGE_PRESETS.map((p) => [p.id, p.label] as const);
  return (
    <EditsTarget>
      <BarChoice
        testId="page-preset"
        label={strings.t(PT.presetTitle, { page: folio })}
        value={page ? pagePresetOf(w, h) : null}
        options={options}
        placeholder={page ? strings.t(PT.custom) : "—"}
        disabled={!page}
        onChange={(id) => {
          const size = page ? presetSize(id, w, h) : null;
          if (page && size) write(resizePageMutation(page, size[0], size[1]));
        }}
      />
    </EditsTarget>
  );
}

function PageSide({ axis }: { axis: "w" | "h" }) {
  const strings = useStrings();
  const { page, folio } = usePageTarget();
  const write = useWrite();
  const w = page ? Number(page.sizePt[0]) : null;
  const h = page ? Number(page.sizePt[1]) : null;
  const commit =
    page && w !== null && h !== null
      ? (n: number) =>
          write(
            resizePageMutation(
              page,
              axis === "w" ? n : w,
              axis === "h" ? n : h,
            ),
          )
      : null;
  return (
    <EditsTarget>
      <NumField
        label={strings.t(axis === "w" ? PT.width : PT.height)}
        title={strings.t(axis === "w" ? PT.widthTitle : PT.heightTitle, {
          page: folio,
        })}
        value={axis === "w" ? w : h}
        unit="pt"
        length
        bareLabel
        min={1}
        testId={axis === "w" ? "page-width" : "page-height"}
        onCommit={commit}
      />
    </EditsTarget>
  );
}

function PageWidth() {
  return <PageSide axis="w" />;
}

function PageHeight() {
  return <PageSide axis="h" />;
}

function PageMaster() {
  const strings = useStrings();
  const { page, folio } = usePageTarget();
  const write = useWrite();
  const masters = useCollection<MasterRow>("masterPages") ?? [];
  const options: Array<readonly [string, string]> = [
    [NO_MASTER, strings.t(PT.none)],
    ...masters.map(
      (m) => [m.selfId, masterText(splitMasterLabel(m.label))] as const,
    ),
  ];
  return (
    <BarChoice
      testId="page-master"
      label={strings.t(PT.masterTitle, { page: folio })}
      value={page ? (page.appliedMaster ?? NO_MASTER) : null}
      options={options}
      disabled={!page}
      onChange={(id) => {
        if (!page) return;
        write({
          op: "applyMasterToPage",
          args: { page: page.selfId, master: id === NO_MASTER ? null : id },
        });
      }}
    />
  );
}

function InsertAfter() {
  const strings = useStrings();
  const { page, folio } = usePageTarget();
  const write = useWrite();
  return (
    <BarButton
      testId="page-insert-after"
      title={strings.t(PT.insertAfterTitle, { page: folio })}
      disabled={!page}
      onClick={() => {
        if (page) write(insertPageAfterMutation(page.selfId));
      }}
    >
      {strings.t(PT.insertAfter)}
    </BarButton>
  );
}

function Margins() {
  const strings = useStrings();
  const registries = useRegistries();
  return (
    <BarButton
      testId="page-margins"
      title={strings.t(PT.marginsTitle)}
      onClick={() =>
        void registries.commands
          .invoke(PAGED_LAYOUT_MARGINS_COLUMNS)
          .catch(() => {})
      }
    >
      {strings.t(PT.margins)}
    </BarButton>
  );
}

// ── Artboard tool ─────────────────────────────────────────────────────

/** The selected board (the Artboard tool's and the Artboards panel's). */
function useSelectedBoard() {
  const client = useCanvasClient();
  const selection = artboardSelectionOf(client);
  const id = useSyncExternalStore(
    selection.subscribe,
    selection.get,
    selection.get,
  );
  const pages = useCollection<PageSummaryLike>("pages") ?? [];
  return artboardsOf(pages, String).find((b) => b.pageId === id) ?? null;
}

function BoardAxis({ axis }: { axis: "x" | "y" }) {
  const strings = useStrings();
  const board = useSelectedBoard();
  const write = useWrite();
  return (
    <NumField
      label={axis === "x" ? "X" : "Y"}
      title={strings.t(axis === "x" ? PT.boardX : PT.boardY)}
      value={board ? (axis === "x" ? board.x : board.y) : null}
      unit="pt"
      length
      bareLabel
      testId={axis === "x" ? "board-x" : "board-y"}
      onCommit={
        board
          ? (n) =>
              write(
                placeArtboardMutation(
                  board.pageId,
                  axis === "x" ? [n, board.y] : [board.x, n],
                ),
              )
          : null
      }
    />
  );
}

function BoardX() {
  return <BoardAxis axis="x" />;
}

function BoardY() {
  return <BoardAxis axis="y" />;
}

/** Width × height, the content staying where it is on the canvas. */
function BoardSize() {
  const strings = useStrings();
  const board = useSelectedBoard();
  const write = useWrite();
  const side = (axis: "w" | "h") => (
    <NumField
      label={strings.t(axis === "w" ? PT.width : PT.height)}
      title={strings.t(axis === "w" ? PT.boardWidth : PT.boardHeight)}
      value={board ? (axis === "w" ? board.w : board.h) : null}
      unit="pt"
      length
      bareLabel
      min={1}
      testId={axis === "w" ? "board-width" : "board-height"}
      onCommit={
        board
          ? (n) => {
              const m = resizeArtboardMutation(board, {
                x: board.x,
                y: board.y,
                w: axis === "w" ? n : board.w,
                h: axis === "h" ? n : board.h,
              });
              if (m) write(m);
            }
          : null
      }
    />
  );
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
      {side("w")}
      <span aria-hidden="true">×</span>
      {side("h")}
    </span>
  );
}

function AltDrag() {
  const strings = useStrings();
  return (
    <BarReadout testId="board-alt-drag" title={strings.t(PT.duplicateTitle)}>
      {strings.t(PT.duplicate)}
    </BarReadout>
  );
}

export function pageToolsContribution(): BarContribution {
  const { g, c } = barContribution();
  const groups: ControlGroupContribution[] = [
    g("pageToolSize", t(PT.pageSize), PAGE, 20, {
      priority: 75,
      collapse: "label",
      detail: { panel: "paged.pages" },
    }),
    g("pageToolMaster", t(PT.master), PAGE, 30, { priority: 60 }),
    g("pageToolPages", t(PT.pages), PAGE, 40, { priority: 55 }),
    g("artboardToolPlace", t(PT.board), ARTBOARD, 20, {
      priority: 75,
      collapse: "label",
      detail: { panel: "paged.artboards" },
    }),
    g("artboardToolDuplicate", t(PT.altDrag), ARTBOARD, 30, {
      priority: 40,
    }),
  ];
  const controls: ControlContribution[] = [
    c("pagePreset", "pageToolSize", t(PT.preset), PAGE, {
      type: "select",
      minWidth: 96,
      aliases: ["A4", "Letter", "paper"],
      render: PagePreset,
    }),
    c("pageWidth", "pageToolSize", t(PT.width), PAGE, {
      type: "length",
      minWidth: 88,
      render: PageWidth,
    }),
    c("pageHeight", "pageToolSize", t(PT.height), PAGE, {
      type: "length",
      minWidth: 88,
      render: PageHeight,
    }),
    c("pageMaster", "pageToolMaster", t(PT.master), PAGE, {
      type: "select",
      minWidth: 120,
      render: PageMaster,
    }),
    c("pageInsertAfter", "pageToolPages", t(PT.altClick), PAGE, {
      type: "action",
      minWidth: 88,
      aliases: [t(PT.insertAfter)],
      render: InsertAfter,
    }),
    c("pageMargins", "pageToolPages", t(PT.options), PAGE, {
      type: "action",
      command: PAGED_LAYOUT_MARGINS_COLUMNS,
      minWidth: 72,
      aliases: [t(PT.margins)],
      render: Margins,
    }),
    c("boardX", "artboardToolPlace", "X", ARTBOARD, {
      type: "length",
      minWidth: 88,
      render: BoardX,
    }),
    c("boardY", "artboardToolPlace", "Y", ARTBOARD, {
      type: "length",
      minWidth: 88,
      render: BoardY,
    }),
    c("boardSize", "artboardToolPlace", t(PT.size), ARTBOARD, {
      minWidth: 184,
      render: BoardSize,
    }),
    c("boardAltDrag", "artboardToolDuplicate", t(PT.altDrag), ARTBOARD, {
      type: "readout",
      minWidth: 72,
      render: AltDrag,
    }),
  ];
  return { groups, controls };
}
