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

// The cells of a sheet with everything a pointer and the keys do to them.

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

import { useStrings } from "@paged-media/strings";

import { FieldTextarea } from "@paged-media/panel-kit";
import type { FrameSurfaceProps } from "@paged-media/plugin-api";

import {
  COL_HEADING_HEIGHT_PT,
  applyCompletion,
  colAt,
  completionTokenAt,
  hitCell,
  rowAt,
  matchFunctions,
  a1OfRange,
  MAX_COL,
  MAX_ROW,
  a1OfCell,
  rowHeadingWidthPt,
  type FunctionEntry,
  type GridScene,
  type GridSelection,
} from "../../../sheet-host-model/src";
import { SURFACE } from "../messages";
import { AccessibleGrid, accessibleGridOf } from "./accessible-grid";
import { FrameCells, frameCanvas } from "./frame-cells";
import { CellChrome } from "./cell-chrome";
import { cycleAbsolute, refEndingAt, refInsertable } from "./formula-refs";
import { boundaryNear, cellRect, trackAt } from "./grid-geometry";
import { OverlayScrollbars } from "./overlay-scrollbars";
import {
  EDITOR_FONT_PT,
  useSessionView,
  type CellsProps,
  type FrameSurfaceSession,
  type SurfaceLink,
  editors,
  IS_MAC,
} from "./surface-link";

import type { WorksheetUi } from "./worksheet-ui";

/** How near the corner of a cell a click is on its comment's mark. */
const MARKER_PT = 7;

/** How far the whole cells of a window reach inside a `w × h` pt cell
 *  area, as "w,h" (a partly shown last column or row does not count). */
export function wholeCellsPt(scene: GridScene, w: number, h: number): string {
  const fit = (offsets: number[], room: number) => {
    let last = 0;
    for (const o of offsets) if (o <= room + 0.01) last = o;
    return last;
  };
  return `${fit(scene.viewport.xOffsets, w)},${fit(scene.viewport.yOffsets, h)}`;
}

/** The columns or rows selected whole that `at` is one of. */
function wholeTracks(
  axis: "col" | "row",
  at: number,
  areas: readonly GridSelection[],
): [number, number] | null {
  for (const a of areas) {
    const [whole, first, count] =
      axis === "col"
        ? [a.rows > MAX_ROW, a.anchorCol, a.cols]
        : [a.cols > MAX_COL, a.anchorRow, a.rows];
    if (whole && at >= first && at < first + count)
      return [first, first + count - 1];
  }
  return null;
}

/** The tracks a heading's edge at `at` sizes: all that are selected when it
 *  is one of them and they are selected whole, else itself. */
const tracksOf = (...[axis, at, areas]: Parameters<typeof wholeTracks>) =>
  wholeTracks(axis, at, areas) ?? ([at, at] as const);

/** How long a window has rested when its cells are read for what is read
 *  aloud, in milliseconds. */
const RESTED_MS = 120;

/** A worksheet's scene says where its cells are; what they show is read when
 *  the window rests. */
function useRestedCells(
  session: FrameSurfaceSession,
  scene: GridScene | null,
  on: boolean,
): GridScene | null {
  const [cells, setCells] = useState<GridScene | null>(null);
  const where = useRef("");
  useEffect(() => {
    if (!on || !scene) return;
    const { frozenRows = 0, frozenCols = 0, ...vp } = scene.viewport;
    const at = [
      vp.firstRow,
      vp.firstCol,
      vp.yOffsets[frozenRows + 1],
      vp.xOffsets[frozenCols + 1],
    ].join();
    const moved = where.current !== at;
    where.current = at;
    const read = () => setCells(session.worksheetCells());
    const timer = setTimeout(read, moved ? RESTED_MS : 0);
    return () => clearTimeout(timer);
  }, [session, scene, on]);
  return cells;
}

/** The font the cell being typed into has. */
function fontOf(session: FrameSurfaceSession) {
  const style = session.styleAtTarget();
  if (!style) return null;
  const size = style.fontSize ?? EDITOR_FONT_PT;
  const look = `${style.italic ? "italic " : ""}${style.bold ? "bold " : ""}`;
  // Carlito stands in for Calibri, as it does in the cells.
  const face = style.fontName ? `"${style.fontName}", Carlito, ` : "";
  return { size, css: `${look}${size}px ${face}sans-serif` };
}

export interface GridSurfaceProps extends FrameSurfaceProps {
  link: SurfaceLink;
  /** The grid is a worksheet, which is no frame of a page and has no way
   *  out. */
  worksheet?: {
    /** What draws its cells. */
    Cells: ComponentType<CellsProps>;
    /** A right-click says what its menu is for. */
    aim(part: "cells" | "rows" | "columns" | "object"): void;
    /** Whether the cells may take the keys as the sheet opens. */
    focusable(): boolean;
    /** Takes what finds the cell at a point of the window; the returned call
     *  takes it back. */
    finds: WorksheetUi["finds"];
  };
}

export function SheetFrameSurfaceView({
  link,
  worksheet,
  ...props
}: GridSurfaceProps) {
  const { t } = useStrings();
  const session = link.session;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const standsAlone = worksheet !== undefined;
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const [scene, setScene] = useState<GridScene | null>(null);
  const edit = useSessionView(session, () => session.cellEditState());
  const font = useSessionView(session, () =>
    session.cellEditState() ? fontOf(session) : null,
  );
  // The accessible grid's state: the active cell, the selected areas and
  // the sheet's name (accessible-grid.tsx).
  const gridId = useId();
  const cellsView = useSessionView(session, () => {
    const st = session.state();
    return {
      active: session.activeCell(),
      areas: session.selectionAreas(),
      sheet: session.sheets().find((x) => x.id === st.activeSheet)?.name,
    };
  });
  // Sheet ADR 517 — what sits on the cells: the active cell's input
  // message and list, the AutoFilter's buttons, the invalid-data circles.
  const data = useSessionView(session, () => ({
    prompt: session.cellPrompt(),
    listOpen: session.validationListOpen(),
    filter: session.filterButtons(),
    circles: session.invalidCircles(),
  }));
  const [listIndex, setListIndex] = useState(0);
  const [completion, setCompletion] = useState<{
    items: FunctionEntry[];
    index: number;
  } | null>(null);
  const composing = useRef(false);
  const gesture = useRef<
    | { kind: "cells" }
    | {
        kind: "ref";
        start: number;
        end: number;
        anchor: { row: number; col: number };
      }
    | {
        kind: "resize-col";
        index: number;
        col: number;
        from: number;
        startPt: number;
        widthPt: number;
      }
    | {
        kind: "resize-row";
        index: number;
        row: number;
        from: number;
        startPt: number;
        heightPt: number;
      }
    | { kind: "heading-col"; anchor: number }
    | { kind: "heading-row"; anchor: number }
    | { kind: "object" }
    | null
  >(null);
  const [cursor, setCursor] = useState("cell");
  const lastDrag = useRef<[number, number] | null>(null);
  const autoScroll = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopAutoScroll = () => {
    if (autoScroll.current !== null) clearInterval(autoScroll.current);
    autoScroll.current = null;
  };
  useEffect(() => stopAutoScroll, []);
  // Entering: the grid fades in over the page's table (180 ms; none with
  // reduced motion), so the switch from page to grid is not a jump.
  useEffect(() => {
    const el = rootRef.current;
    if (standsAlone || !el || typeof el.animate !== "function") return;
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;
    el.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 180,
      easing: "ease-out",
    });
  }, [standsAlone]);
  const [resizeGhost, setResizeGhost] = useState<{
    axis: "col" | "row";
    at: number;
  } | null>(null);
  // The engine draws the lines on whole pixels, headings too.
  const screen = window.devicePixelRatio || 1;
  const density = standsAlone
    ? screen
    : frameCanvas(props.widthPt, props.heightPt, props.pxPerPt, screen).dpr;
  const scale = props.pxPerPt * density;
  const onPixels = (pt: number) => Math.round(pt * scale) / scale;
  // A heading's edge is as wide to the pointer at every zoom.
  const grab = standsAlone ? 4 / props.pxPerPt : undefined;
  const headW = onPixels(rowHeadingWidthPt(scene?.viewport.firstRow ?? 0));
  const headH = onPixels(COL_HEADING_HEIGHT_PT);

  useEffect(() => {
    const area = { wPt: props.widthPt - headW, hPt: props.heightPt - headH };
    return standsAlone
      ? session.showWorksheet(setScene, area)
      : session.attachFrameSurface(setScene, area);
  }, [session, standsAlone, props.widthPt, props.heightPt, headW, headH]);
  const rested = useRestedCells(session, scene, standsAlone);

  useEffect(() => {
    const el = editorRef.current;
    if (el) editors.set(link, el);
    if (!worksheet || worksheet.focusable()) el?.focus({ preventScroll: true });
    return () => {
      if (editors.get(link) === el) editors.delete(link);
    };
  }, [link, worksheet]);

  // The text field follows the open edit (the formula bar may change it).
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    const text = edit?.text ?? "";
    if (el.value !== text) el.value = text;
    // (The suggestion list only shows while an edit is open.)
  }, [edit]);

  // ── pointer ─────────────────────────────────────────────────────────

  const contentPoint = (clientX: number, clientY: number) =>
    props.toContentPt(clientX, clientY);

  const cellAt = (clientX: number, clientY: number) => {
    const p = contentPoint(clientX, clientY);
    return p && scene && hitCell(scene, p[0] - headW, p[1] - headH);
  };
  const finding = useRef(cellAt);
  useEffect(() => {
    finding.current = cellAt;
  });
  const finds = worksheet?.finds;
  useEffect(() => finds?.((x, y) => finding.current(x, y)), [finds]);

  const insertRef = (
    row: number,
    col: number,
    extend?: { row: number; col: number },
  ) => {
    const el = editorRef.current;
    if (!el || !edit) return;
    const text = el.value;
    const g = gesture.current;
    let start: number;
    let end: number;
    if (g && g.kind === "ref") {
      start = g.start;
      end = g.end;
    } else {
      const caret = el.selectionEnd ?? text.length;
      const prior = refEndingAt(text, caret);
      start = prior ? prior.start : caret;
      end = caret;
    }
    const anchor = extend ?? { row, col };
    const ref = a1OfRange(
      Math.min(anchor.row, row),
      Math.min(anchor.col, col),
      Math.max(anchor.row, row),
      Math.max(anchor.col, col),
    );
    const next = text.slice(0, start) + ref + text.slice(end);
    el.value = next;
    const caret = start + ref.length;
    el.setSelectionRange(caret, caret);
    session.setCellEditText(next);
    gesture.current = { kind: "ref", start, end: caret, anchor };
  };

  /** Select a whole column or row, or from the active one to it. */
  const selectTrack = (axis: "col" | "row", at: number, extend = false) => {
    if (edit) session.commitCellEdit();
    if (axis === "col") {
      if (!extend) session.selectCell(0, at);
      session.extendSelection(MAX_ROW, at);
    } else {
      if (!extend) session.selectCell(at, 0);
      session.extendSelection(at, MAX_COL);
    }
  };

  /** A right-click: its menu is for the cells, or for the columns or rows
   *  whose headings it is on, which it selects. */
  const aim = (e: React.PointerEvent) => {
    const p = contentPoint(e.clientX, e.clientY);
    if (!worksheet || !p || !scene) return;
    const [x, y] = p;
    if (session.objectCursor(x, y) !== null) {
      if (edit && !session.commitCellEdit()) return;
      session.objectDown(x, y);
      session.objectUp(true);
      return worksheet.aim("object");
    }
    const axis =
      y < headH && x >= headW ? "col" : x < headW && y >= headH ? "row" : null;
    worksheet.aim(
      axis === null ? "cells" : axis === "col" ? "columns" : "rows",
    );
    if (!axis) return;
    const vp = scene.viewport;
    const i =
      axis === "col"
        ? trackAt(vp.xOffsets, x - headW)
        : trackAt(vp.yOffsets, y - headH);
    if (i < 0) return;
    const at = axis === "col" ? colAt(vp, i) : rowAt(vp, i);
    if (!wholeTracks(axis, at, session.selectionAreas())) selectTrack(axis, at);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 2 || (e.ctrlKey && IS_MAC)) return aim(e);
    if (e.button !== 0) return;
    e.preventDefault(); // keep the caret in the cell editor
    editorRef.current?.focus({ preventScroll: true });
    const p = contentPoint(e.clientX, e.clientY);
    if (!p || !scene) return;
    const [x, y] = p;
    const vp = scene.viewport;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    // The select-all corner.
    if (x < headW && y < headH) {
      if (edit) session.commitCellEdit();
      session.selectCell(0, 0);
      session.extendSelection(MAX_ROW, MAX_COL);
      return;
    }
    // Column headings: a border resizes, a heading selects its column.
    if (y < headH) {
      const b = boundaryNear(vp.xOffsets, x - headW, grab);
      if (b > 0) {
        gesture.current = {
          kind: "resize-col",
          index: b - 1,
          col: colAt(vp, b - 1),
          from: vp.xOffsets[b - 1]!,
          startPt: x,
          widthPt: vp.xOffsets[b]! - vp.xOffsets[b - 1]!,
        };
        setResizeGhost({ axis: "col", at: headW + vp.xOffsets[b]! });
        return;
      }
      const i = trackAt(vp.xOffsets, x - headW);
      if (i < 0) return;
      const col = colAt(vp, i);
      const active = session.activeCell();
      selectTrack("col", col, e.shiftKey && active !== null);
      gesture.current = {
        kind: "heading-col",
        anchor: e.shiftKey && active ? active.col : col,
      };
      return;
    }
    // Row headings likewise.
    if (x < headW) {
      const b = boundaryNear(vp.yOffsets, y - headH, grab);
      if (b > 0) {
        gesture.current = {
          kind: "resize-row",
          index: b - 1,
          row: rowAt(vp, b - 1),
          from: vp.yOffsets[b - 1]!,
          startPt: y,
          heightPt: vp.yOffsets[b]! - vp.yOffsets[b - 1]!,
        };
        setResizeGhost({ axis: "row", at: headH + vp.yOffsets[b]! });
        return;
      }
      const i = trackAt(vp.yOffsets, y - headH);
      if (i < 0) return;
      const row = rowAt(vp, i);
      const active = session.activeCell();
      selectTrack("row", row, e.shiftKey && active !== null);
      gesture.current = {
        kind: "heading-row",
        anchor: e.shiftKey && active ? active.row : row,
      };
      return;
    }
    const cx = x - headW;
    const cy = y - headH;
    // A formula being typed: a click puts the cell's reference in it.
    const el = editorRef.current;
    if (
      edit &&
      el &&
      edit.text.startsWith("=") &&
      refInsertable(el.value, el.selectionEnd ?? el.value.length)
    ) {
      const hit = hitCell(scene, cx, cy);
      if (hit) {
        gesture.current = null;
        insertRef(hit.row, hit.col);
        return;
      }
    }
    if (standsAlone && session.objectCursor(x, y) !== null) {
      // An entry the cell refuses keeps the person there.
      if (edit && !session.commitCellEdit()) return;
      session.objectDown(x, y);
      gesture.current = { kind: "object" };
      return;
    }
    if (standsAlone) session.selectObject(null);
    gesture.current = { kind: "cells" };
    // Excel: Ctrl (Option on a Mac) while dragging the border copies.
    session.pointerDownInFrame(cx, cy, {
      shift: e.shiftKey,
      copy: e.ctrlKey || e.altKey,
      // Ctrl-click (Cmd-click on a Mac) adds an area.
      add: e.metaKey || (e.ctrlKey && !e.altKey),
    });
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    const p = contentPoint(e.clientX, e.clientY);
    if (!g && p && scene && p[0] >= headW && p[1] >= headH) {
      // The pointer says what a press would grab (Excel's move grip on
      // the selection border, the fill handle's crosshair).
      const object = standsAlone ? session.objectCursor(...p) : null;
      const grab = session.grabAt(p[0] - headW, p[1] - headH);
      const next =
        object ??
        (grab === "move" ? "move" : grab === "fill" ? "crosshair" : "cell");
      if (next !== cursor) setCursor(next);
    }
    if (!g && p && scene && standsAlone && (p[0] < headW || p[1] < headH)) {
      const { xOffsets, yOffsets } = scene.viewport;
      const edge =
        p[1] < headH && p[0] >= headW
          ? boundaryNear(xOffsets, p[0] - headW, grab) > 0 && "col-resize"
          : p[1] >= headH &&
            boundaryNear(yOffsets, p[1] - headH, grab) > 0 &&
            "row-resize";
      if (cursor !== (edge || "default")) setCursor(edge || "default");
    }
    if (!g || !p || !scene) return;
    const [x, y] = p;
    if (g.kind === "object") return session.objectMove(x, y, e.shiftKey);
    const vp = scene.viewport;
    if (g.kind === "resize-col") {
      setResizeGhost({ axis: "col", at: Math.max(headW + g.from + 2, x) });
      return;
    }
    if (g.kind === "resize-row") {
      setResizeGhost({ axis: "row", at: Math.max(headH + g.from + 2, y) });
      return;
    }
    if (g.kind === "heading-col") {
      const i = trackAt(vp.xOffsets, x - headW);
      if (i >= 0) {
        session.selectCell(0, g.anchor);
        session.extendSelection(MAX_ROW, colAt(vp, i));
      }
      return;
    }
    if (g.kind === "heading-row") {
      const i = trackAt(vp.yOffsets, y - headH);
      if (i >= 0) {
        session.selectCell(g.anchor, 0);
        session.extendSelection(rowAt(vp, i), MAX_COL);
      }
      return;
    }
    if (g.kind === "ref") {
      const hit = hitCell(scene, x - headW, y - headH);
      if (hit) insertRef(hit.row, hit.col, g.anchor);
      return;
    }
    session.pointerMoveInFrame(x - headW, y - headH);
    // Past the cell area's edge the window keeps scrolling while the
    // pointer stays there (Excel's auto-scroll).
    lastDrag.current = [x - headW, y - headH];
    const outside =
      x - headW < 0 || y - headH < 0 || x > props.widthPt || y > props.heightPt;
    if (outside && autoScroll.current === null) {
      autoScroll.current = setInterval(() => {
        const at = lastDrag.current;
        if (!at || gesture.current?.kind !== "cells") return;
        session.pointerMoveInFrame(at[0], at[1]);
      }, 70);
    } else if (!outside) stopAutoScroll();
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    gesture.current = null;
    stopAutoScroll();
    if (!g) return;
    const p = contentPoint(e.clientX, e.clientY);
    if (g.kind === "resize-col") {
      setResizeGhost(null);
      if (!p) return;
      const widthPt = Math.max(2, p[0] - headW - g.from);
      const at = tracksOf("col", g.col, session.selectionAreas());
      session.sizeTracks("col", ...at, widthPt);
      return;
    }
    if (g.kind === "resize-row") {
      setResizeGhost(null);
      if (!p) return;
      const heightPt = Math.max(2, p[1] - headH - g.from);
      const at = tracksOf("row", g.row, session.selectionAreas());
      session.sizeTracks("row", ...at, heightPt);
      return;
    }
    if (g.kind === "object") session.objectUp();
    if (g.kind !== "cells" || !p) return;
    session.pointerUpInFrame(p[0] - headW, p[1] - headH);
    if (standsAlone && scene && onMarker(scene, p[0] - headW, p[1] - headH))
      session.openDataCard({ kind: "comment" });
  };

  /** Whether a click is on the mark of the active cell's comment or note. */
  const onMarker = (on: GridScene, x: number, y: number): boolean => {
    const at = session.activeCell();
    const box = at && cellRect(on, at.row, at.col);
    if (!box || x > box[2] || x < box[2] - MARKER_PT) return false;
    if (y < box[1] || y > box[1] + MARKER_PT) return false;
    return !!(session.cellComments?.thread() ?? session.cellComments?.note());
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const p = contentPoint(e.clientX, e.clientY);
    if (!p || !scene) return;
    const [x, y] = p;
    const vp = scene.viewport;
    // A double-click on a heading's edge fits the column or row to what it
    // shows.
    const fit = (axis: "col" | "row", track: number) => {
      const at = tracksOf(axis, track, session.selectionAreas());
      void session.autoFit(axis, ...at);
    };
    if (y < headH && x >= headW) {
      const b = boundaryNear(vp.xOffsets, x - headW, grab);
      if (b > 0) fit("col", colAt(vp, b - 1));
      return;
    }
    if (x < headW && y >= headH) {
      const b = boundaryNear(vp.yOffsets, y - headH, grab);
      if (b > 0) fit("row", rowAt(vp, b - 1));
      return;
    }
    if (x < headW || y < headH) return;
    if (standsAlone && session.objectCursor(x, y) !== null) return;
    // A double-click on a cell edits it in place, from its input.
    if (!edit) session.beginCellEdit(null, "edit");
    requestAnimationFrame(() => {
      const el = editorRef.current;
      if (el) el.setSelectionRange(el.value.length, el.value.length);
    });
  };

  // ── keys and text ───────────────────────────────────────────────────

  const updateCompletion = (text: string, caret: number) => {
    if (!text.startsWith("=")) return setCompletion(null);
    const token = completionTokenAt(text, caret);
    if (token.text.length === 0 || /[0-9$]/.test(token.text[0]!))
      return setCompletion(null);
    const items = matchFunctions(session.functionList(), token.text).slice(
      0,
      8,
    );
    setCompletion(items.length > 0 ? { items, index: 0 } : null);
  };

  const acceptCompletion = (name: string) => {
    const el = editorRef.current;
    if (!el) return;
    const token = completionTokenAt(
      el.value,
      el.selectionEnd ?? el.value.length,
    );
    const { value, caret } = applyCompletion(el.value, token, name);
    el.value = value;
    el.setSelectionRange(caret, caret);
    session.setCellEditText(value);
    setCompletion(null);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (composing.current || e.nativeEvent.isComposing) return;
    const el = e.currentTarget;
    const open = session.cellEditState();
    // An open validation list owns the arrows, Enter and Esc.
    const listItems = data.listOpen ? (data.prompt?.items ?? null) : null;
    if (!open && listItems && listItems.length > 0) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const n = listItems.length;
        setListIndex((listIndex + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        session.chooseListItem(
          listItems[Math.min(listIndex, listItems.length - 1)]!,
        );
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        session.openCellDropdown(false);
        return;
      }
    }
    // The suggestion list owns the arrows, Tab and Enter while it shows.
    if (open && completion) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const n = completion.items.length;
        const d = e.key === "ArrowDown" ? 1 : n - 1;
        setCompletion({ ...completion, index: (completion.index + d) % n });
        return;
      }
      if (e.key === "Tab" || e.key === "Enter") {
        e.preventDefault();
        acceptCompletion(completion.items[completion.index]!.name);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setCompletion(null);
        return;
      }
    }
    if (open) {
      // F4 cycles $ in the reference at the caret.
      if (e.key === "F4") {
        e.preventDefault();
        const r = cycleAbsolute(el.value, el.selectionEnd ?? el.value.length);
        if (r) {
          el.value = r.text;
          el.setSelectionRange(r.caret, r.caret);
          session.setCellEditText(r.text);
        }
        return;
      }
      // Alt+Enter is a line break inside the cell.
      if (e.key === "Enter" && e.altKey) {
        e.preventDefault();
        const s = el.selectionStart ?? el.value.length;
        const t =
          el.value.slice(0, s) + "\n" + el.value.slice(el.selectionEnd ?? s);
        el.value = t;
        el.setSelectionRange(s + 1, s + 1);
        session.setCellEditText(t);
        return;
      }
      // In "edit" mode (F2, a double-click) the arrows move the caret.
      const caretKey =
        open.mode === "edit" &&
        [
          "ArrowLeft",
          "ArrowRight",
          "ArrowUp",
          "ArrowDown",
          "Home",
          "End",
        ].includes(e.key);
      const commitKey = [
        "Enter",
        "Tab",
        "Escape",
        "ArrowLeft",
        "ArrowRight",
        "ArrowUp",
        "ArrowDown",
      ].includes(e.key);
      if (caretKey || !commitKey) {
        // Ordinary typing and caret moves are the text field's.
        if (e.key.length !== 1 || !(e.metaKey || e.ctrlKey)) return;
      }
      session.setCellEditText(el.value);
      gesture.current = null;
      if (session.handleGridKey(e)) e.preventDefault();
      return;
    }
    // No edit open: Esc gives up a cut, then it leaves full screen, else
    // the frame (Excel's second Esc; one level per press).
    if (e.key === "Escape") {
      e.preventDefault();
      if (session.handleGridKey(e) || standsAlone) return;
      if (props.presentation === "fullscreen")
        props.requestPresentation("frame");
      else props.exit({ commit: true });
      return;
    }
    // A printable key starts an edit through the text field (input event).
    if (standsAlone && session.selectedObject()) {
      if (session.handleGridKey(e)) e.preventDefault();
      return;
    }
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) return;
    if (e.key === "F2" && !e.shiftKey) {
      e.preventDefault();
      session.beginCellEdit(null, "edit");
      requestAnimationFrame(() => {
        const t = editorRef.current;
        if (t) t.setSelectionRange(t.value.length, t.value.length);
      });
      return;
    }
    if (session.handleGridKey(e)) e.preventDefault();
  };

  const onInput = (e: React.FormEvent<HTMLTextAreaElement>) => {
    if (composing.current) return;
    const el = e.currentTarget;
    if (session.cellEditState()) session.setCellEditText(el.value);
    // A refused edit (a locked cell) leaves nothing typed behind.
    else if (!session.beginCellEdit(el.value, "enter")) el.value = "";
    updateCompletion(el.value, el.selectionEnd ?? el.value.length);
  };

  // ── layout ──────────────────────────────────────────────────────────

  const active = edit ?? cellsView.active;
  const rect = scene && active ? cellRect(scene, active.row, active.col) : null;
  const read = standsAlone ? rested : scene;
  const cells = read
    ? accessibleGridOf(read, gridId, cellsView.active, cellsView.areas)
    : null;
  const lines = edit ? edit.text.split("\n").length : 1;
  const fontPt = font?.size ?? EDITOR_FONT_PT;
  const editorStyle: CSSProperties = rect
    ? {
        position: "absolute",
        left: headW + rect[0],
        top: headH + rect[1],
        width: edit
          ? Math.max(
              rect[2] - rect[0],
              (Math.max(...edit.text.split("\n").map((l) => l.length)) + 1) *
                fontPt *
                0.6,
            )
          : 1,
        minHeight: edit ? rect[3] - rect[1] : 1,
        maxWidth: "none",
        borderRadius: 0,
        // As high as its lines: a panel's fields have a height of their own.
        height: edit ? "auto" : 1,
        opacity: edit ? 1 : 0,
        // The cells begin their text 2.25 points in.
        padding: "1px 0.75px",
        margin: 0,
        border: edit ? "1.5px solid #2b6cb0" : "none",
        boxSizing: "border-box",
        // The line height is the shorthand's: beside it, React would lose it
        // as the font changes.
        font: (font?.css ?? `${EDITOR_FONT_PT}px sans-serif`).replace(
          "px ",
          lines > 1 ? "px/1.2 " : `px/${rect[3] - rect[1] - 3}px `,
        ),
        color: "#1a1a1a",
        background: "#ffffff",
        resize: "none",
        overflow: "hidden",
        outline: "none",
        whiteSpace: "pre",
        caretColor: edit ? "#1a1a1a" : "transparent",
      }
    : {
        position: "absolute",
        left: 0,
        top: 0,
        width: 1,
        height: 1,
        opacity: 0,
        padding: 0,
        border: "none",
      };

  const shown = {
    session,
    headW,
    headH,
    widthPt: props.widthPt,
    heightPt: props.heightPt,
    pxPerPt: props.pxPerPt,
    presentation: props.presentation,
    frameBoxPt: props.frameBoxPt,
    edit,
    guide: resizeGhost,
    circles: data.circles,
    filter: data.filter,
  } satisfies Omit<CellsProps, "scene">;

  return (
    <div
      ref={rootRef}
      // The cells' grid is the accessible grid below; this is the surface
      // around it (the canvas, the cell editor, the cell's buttons).
      role="group"
      aria-label={t(SURFACE.sheet)}
      data-testid="sheet-frame-surface"
      // The heading strips, pt (tests line the cells up with the page).
      data-heading-pt={`${headW},${headH}`}
      // The whole cells the window shows, pt from the cells' corner.
      data-cells-pt={
        scene
          ? wholeCellsPt(scene, props.widthPt - headW, props.heightPt - headH)
          : undefined
      }
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        cursor,
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onDoubleClick={onDoubleClick}
      onContextMenu={(e) => {
        // The host opens the menu; like Excel, a right-click outside the
        // selection first selects the cell under the pointer.
        const p = props.toContentPt(e.clientX, e.clientY);
        if (!p || p[0] < headW || p[1] < headH) return;
        if (standsAlone && session.objectCursor(...p) !== null) return;
        const hit = cellAt(e.clientX, e.clientY);
        const sel = session.state().gridSelection;
        const inside =
          hit &&
          sel &&
          hit.row >= sel.anchorRow &&
          hit.row < sel.anchorRow + sel.rows &&
          hit.col >= sel.anchorCol &&
          hit.col < sel.anchorCol + sel.cols;
        if (hit && !inside) {
          if (session.cellEditState()) session.commitCellEdit();
          session.selectCell(hit.row, hit.col);
        }
      }}
      onWheel={(e) => {
        if (e.ctrlKey || e.metaKey) return; // the canvas zooms
        // deltaMode 0 = pixels: screen pixels to content points.
        const k = e.deltaMode === 0 ? 1 / Math.max(props.pxPerPt, 0.01) : 15;
        const dx = e.shiftKey && e.deltaX === 0 ? e.deltaY * k : e.deltaX * k;
        const dy = e.shiftKey && e.deltaX === 0 ? 0 : e.deltaY * k;
        // Used: the grid scrolled, the canvas stays put. Declined (the
        // window is at that edge): the wheel goes on to the canvas.
        if (session.wheelInFrame(dx, dy)) e.stopPropagation();
      }}
    >
      {scene && worksheet ? (
        <worksheet.Cells {...shown} scene={scene} />
      ) : scene ? (
        <FrameCells {...shown} scene={scene} link={link} />
      ) : null}
      {cells ? (
        <AccessibleGrid
          id={gridId}
          label={cellsView.sheet ?? t(SURFACE.sheet)}
          model={cells}
        />
      ) : null}
      {scene ? (
        <OverlayScrollbars
          session={session}
          scene={scene}
          left={headW}
          top={headH}
          widthPt={props.widthPt}
          heightPt={props.heightPt}
        />
      ) : null}
      <FieldTextarea
        ref={editorRef}
        data-testid="sheet-cell-editor"
        // Focus comes back here when a menu or a dialog closes.
        data-document-field={standsAlone ? "" : undefined}
        aria-label={
          edit
            ? t(SURFACE.cellAt, { address: a1OfCell(edit.row, edit.col) })
            : t(SURFACE.cell)
        }
        // The field controls the accessible grid and names its active cell
        // while no edit is open; an open edit is read as the text typed.
        aria-controls={cells ? gridId : undefined}
        aria-activedescendant={
          !edit && cells?.activeId ? cells.activeId : undefined
        }
        spellCheck={false}
        autoComplete="off"
        rows={lines}
        style={editorStyle}
        onKeyDown={onKeyDown}
        onInput={onInput}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={(e) => {
          composing.current = false;
          onInput(e as unknown as React.FormEvent<HTMLTextAreaElement>);
        }}
        onSelect={(e) => {
          const el = e.currentTarget;
          if (session.cellEditState())
            updateCompletion(el.value, el.selectionEnd ?? el.value.length);
        }}
      />
      {edit && completion && rect ? (
        <ul
          data-testid="sheet-completions"
          role="listbox"
          style={{
            position: "absolute",
            left: headW + rect[0],
            top: headH + rect[3] + 2,
            margin: 0,
            padding: 2,
            listStyle: "none",
            background: "#ffffff",
            border: "1px solid #c9c9c4",
            boxShadow: "0 2px 6px rgba(0,0,0,0.18)",
            font: `${EDITOR_FONT_PT - 1}px sans-serif`,
            minWidth: 120,
            zIndex: 2,
          }}
        >
          {completion.items.map((f, i) => (
            <li
              key={f.name}
              role="option"
              aria-selected={i === completion.index}
              style={{
                padding: "1px 6px",
                background: i === completion.index ? "#dfe7f1" : "transparent",
                color: "#1a1a1a",
              }}
              onPointerDown={(ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                acceptCompletion(f.name);
              }}
            >
              {f.name}
            </li>
          ))}
        </ul>
      ) : null}
      <CellChrome
        session={session}
        scene={scene}
        headW={headW}
        headH={headH}
        active={active}
        editing={edit !== null}
        prompt={data.prompt}
        listOpen={data.listOpen}
        listIndex={listIndex}
        filter={data.filter}
        onListOpen={() => setListIndex(0)}
        focusEditor={() => editorRef.current?.focus({ preventScroll: true })}
      />
    </div>
  );
}
