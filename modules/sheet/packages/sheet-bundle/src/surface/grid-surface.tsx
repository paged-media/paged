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
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

import { FieldTextarea } from "@paged-media/panel-kit";
import type { FrameSurfaceProps } from "@paged-media/plugin-api";

import {
  DEFAULT_HEADING_STYLE,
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
  paintGridScene,
  rowHeadingWidthPt,
  type FunctionEntry,
  type GridScene,
} from "../../../sheet-host-model/src";
import { AccessibleGrid, accessibleGridOf } from "./accessible-grid";
import { CellChrome } from "./cell-chrome";
import { useDocStyleLooks, withDocumentStyles } from "./doc-style-looks";
import {
  DOCUMENT_DEFAULT_SIZE_PT,
  withSwatchColors,
  useSwatchColors,
  useDocumentTextDefault,
  useDocumentFaces,
} from "./document-faces";
import {
  REF_COLORS,
  cycleAbsolute,
  formulaRefs,
  refEndingAt,
  refInsertable,
} from "./formula-refs";
import { boundaryNear, cellRect, rangeRect, trackAt } from "./grid-geometry";
import { OverlayScrollbars } from "./overlay-scrollbars";
import { usePictureImages } from "./picture-images";
import {
  EDITOR_FONT_PT,
  useSessionView,
  type SurfaceLink,
  editors,
} from "./surface-link";

/** Points per xlsx width character (the page lowering's constant). */
const CHAR_TO_PT = 5.25;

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

export function SheetFrameSurfaceView({
  link,
  ...props
}: FrameSurfaceProps & { link: SurfaceLink }) {
  const session = link.session;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const [rawScene, setScene] = useState<GridScene | null>(null);
  const textDefault = useDocumentTextDefault(session);
  // ADR 524 — cells in document styles draw in those styles' looks.
  const docLooks = useDocStyleLooks(session, rawScene);
  const scene = useMemo(
    () => (rawScene ? withDocumentStyles(rawScene, docLooks) : null),
    [rawScene, docLooks],
  );
  const swatchColors = useSwatchColors(session, scene);
  const facesLoaded = useDocumentFaces(
    session,
    scene,
    textDefault?.family ?? null,
  );
  const edit = useSessionView(session, () => session.cellEditState());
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
    | null
  >(null);
  const [cursor, setCursor] = useState<"cell" | "move" | "crosshair">("cell");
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
    if (!el || typeof el.animate !== "function") return;
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;
    el.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 180,
      easing: "ease-out",
    });
  }, []);
  const [resizeGhost, setResizeGhost] = useState<{
    axis: "col" | "row";
    at: number;
  } | null>(null);
  const headW = rowHeadingWidthPt(scene?.viewport.firstRow ?? 0);
  const headH = DEFAULT_HEADING_STYLE.colHeightPt;

  useEffect(
    () =>
      session.attachFrameSurface(setScene, {
        wPt: props.widthPt - headW,
        hPt: props.heightPt - headH,
      }),
    [session, props.widthPt, props.heightPt, headW, headH],
  );

  useEffect(() => {
    const el = editorRef.current;
    if (el) editors.set(link, el);
    el?.focus({ preventScroll: true });
    return () => {
      if (editors.get(link) === el) editors.delete(link);
    };
  }, [link]);

  // The text field follows the open edit (the formula bar may change it).
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    const text = edit?.text ?? "";
    if (el.value !== text) el.value = text;
    // (The suggestion list only shows while an edit is open.)
  }, [edit]);

  // W2.3 — the pictures' decoded images (a repaint when one arrives).
  const pictures = usePictureImages(
    scene,
    session.pictureBytes,
    session.adjustPicture,
  );

  // The grid, at screen resolution, and the formula's reference boxes.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    // (Repainted when a document face arrives: `facesLoaded` moves.)
    if (!canvas || !scene || facesLoaded < 0) return;
    const dpr =
      typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const scale = Math.min(props.pxPerPt * dpr, 8);
    const w = Math.max(1, Math.ceil(props.widthPt * scale));
    const h = Math.max(1, Math.ceil(props.heightPt * scale));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    paintGridScene(ctx, withSwatchColors(scene, swatchColors), {
      // P7 — un-styled cells in the face the page prints them in. A
      // document whose basic paragraph style sets no size composes at the
      // engine's default, 12 pt (InDesign's).
      grid: {
        ...(textDefault
          ? { fontFamily: `"${textDefault.family}", sans-serif` }
          : {}),
        fontSizePt: textDefault?.sizePt ?? DOCUMENT_DEFAULT_SIZE_PT,
      },
      headings: true,
      rowHeadingWidthPt: headW,
      widthPt: props.widthPt,
      heightPt: props.heightPt,
      pictureImage: pictures.imageOf,
    });
    // The other areas of a multi-area selection (the current one is the
    // scene's own selection).
    const areas = session.selectionAreas();
    if (areas.length > 1) {
      ctx.save();
      ctx.translate(headW, headH);
      for (const a of areas.slice(0, -1)) {
        const box = rangeRect(
          scene,
          a.anchorRow,
          a.anchorCol,
          a.anchorRow + a.rows - 1,
          a.anchorCol + a.cols - 1,
        );
        if (!box) continue;
        ctx.fillStyle = "rgba(31, 79, 138, 0.14)";
        ctx.fillRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
        ctx.strokeStyle = "rgba(31, 79, 138, 0.8)";
        ctx.lineWidth = 1;
        ctx.strokeRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
      }
      ctx.restore();
    }
    // Excel colours each reference of the formula being typed.
    if (edit?.text.startsWith("=")) {
      ctx.save();
      ctx.translate(headW, headH);
      for (const r of formulaRefs(edit.text)) {
        const box = rangeRect(scene, r.top, r.left, r.bottom, r.right);
        if (!box) continue;
        const color = REF_COLORS[r.color]!;
        ctx.fillStyle = `${color}22`;
        ctx.fillRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.25;
        ctx.strokeRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
      }
      ctx.restore();
    }
    // Circle invalid data: a red ellipse around each cell breaking its rule.
    if (data.circles && data.circles.length > 0) {
      ctx.save();
      ctx.translate(headW, headH);
      ctx.strokeStyle = "#d62020";
      ctx.lineWidth = 1.25;
      for (const c of data.circles) {
        const box = cellRect(scene, c.row, c.col);
        if (!box) continue;
        const rx = (box[2] - box[0]) / 2 + 2;
        const ry = (box[3] - box[1]) / 2 + 1.5;
        ctx.beginPath();
        ctx.ellipse(
          box[0] + rx - 2,
          box[1] + ry - 1.5,
          rx,
          ry,
          0,
          0,
          2 * Math.PI,
        );
        ctx.stroke();
      }
      ctx.restore();
    }
    // Full screen shows more than the frame: a dashed outline marks the
    // frame-sized window that lands on the page when the frame is left.
    if (props.presentation === "fullscreen") {
      ctx.save();
      ctx.strokeStyle = "#2b6cb0";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      // Where the page window lands on leaving (one per chain frame); a
      // frame that is no window keeps the frame-sized box at the origin.
      const windows = session.pageWindowsOnLeave();
      if (windows.length === 0) {
        ctx.strokeRect(
          headW,
          headH,
          props.frameBoxPt.widthPt,
          props.frameBoxPt.heightPt,
        );
      } else {
        ctx.translate(headW, headH);
        for (const w of windows) {
          const box = rangeRect(scene, w.top, w.left, w.bottom, w.right);
          if (box)
            ctx.strokeRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
        }
      }
      ctx.restore();
    }
    if (resizeGhost) {
      ctx.strokeStyle = "#2b6cb0";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      if (resizeGhost.axis === "col") {
        ctx.moveTo(resizeGhost.at, 0);
        ctx.lineTo(resizeGhost.at, props.heightPt);
      } else {
        ctx.moveTo(0, resizeGhost.at);
        ctx.lineTo(props.widthPt, resizeGhost.at);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [
    scene,
    pictures,
    headH,
    props.presentation,
    props.frameBoxPt.widthPt,
    props.frameBoxPt.heightPt,
    props.pxPerPt,
    props.widthPt,
    props.heightPt,
    headW,
    edit?.text,
    resizeGhost,
    data.circles,
    facesLoaded,
    textDefault,
    swatchColors,
    session,
  ]);

  // ── pointer ─────────────────────────────────────────────────────────

  const contentPoint = (clientX: number, clientY: number) =>
    props.toContentPt(clientX, clientY);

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

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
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
      const b = boundaryNear(vp.xOffsets, x - headW);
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
      if (edit) session.commitCellEdit();
      const col = colAt(vp, i);
      const active = session.activeCell();
      if (e.shiftKey && active) {
        session.extendSelection(MAX_ROW, col);
      } else {
        session.selectCell(0, col);
        session.extendSelection(MAX_ROW, col);
      }
      gesture.current = {
        kind: "heading-col",
        anchor: e.shiftKey && active ? active.col : col,
      };
      return;
    }
    // Row headings likewise.
    if (x < headW) {
      const b = boundaryNear(vp.yOffsets, y - headH);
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
      if (edit) session.commitCellEdit();
      const row = rowAt(vp, i);
      const active = session.activeCell();
      if (e.shiftKey && active) {
        session.extendSelection(row, MAX_COL);
      } else {
        session.selectCell(row, 0);
        session.extendSelection(row, MAX_COL);
      }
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
      const grab = session.grabAt(p[0] - headW, p[1] - headH);
      const next =
        grab === "move" ? "move" : grab === "fill" ? "crosshair" : "cell";
      if (next !== cursor) setCursor(next);
    }
    if (!g || !p || !scene) return;
    const [x, y] = p;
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
      session.selectCell(0, g.col);
      session.setColumnWidth(Math.round((widthPt / CHAR_TO_PT) * 100) / 100);
      return;
    }
    if (g.kind === "resize-row") {
      setResizeGhost(null);
      if (!p) return;
      const heightPt = Math.max(2, p[1] - headH - g.from);
      session.selectCell(g.row, 0);
      session.setRowHeight(Math.round(heightPt * 4) / 4);
      return;
    }
    if (g.kind === "cells" && p)
      session.pointerUpInFrame(p[0] - headW, p[1] - headH);
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const p = contentPoint(e.clientX, e.clientY);
    if (!p || !scene) return;
    const [x, y] = p;
    const vp = scene.viewport;
    // A double-click on a column heading's border fits the column to its
    // widest visible text.
    if (y < headH && x >= headW) {
      const b = boundaryNear(vp.xOffsets, x - headW);
      if (b > 0) {
        const col = colAt(vp, b - 1);
        const ctx = canvasRef.current?.getContext("2d");
        let widest = 0;
        if (ctx) {
          ctx.font = `${EDITOR_FONT_PT}px sans-serif`;
          for (const c of scene.cells) {
            if (c.col === col)
              widest = Math.max(widest, ctx.measureText(c.text).width);
          }
        }
        session.selectCell(0, col);
        session.setColumnWidth(
          widest > 0
            ? Math.round(((widest + 8) / CHAR_TO_PT) * 100) / 100
            : null,
        );
      }
      return;
    }
    if (x < headW || y < headH) return;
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
    // No edit open: Esc leaves full screen, else the frame (Excel's
    // second Esc; one level per press).
    if (e.key === "Escape") {
      e.preventDefault();
      if (props.presentation === "fullscreen")
        props.requestPresentation("frame");
      else props.exit({ commit: true });
      return;
    }
    // A printable key starts an edit through the text field (input event).
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) return;
    if (e.key === "F2") {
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

  const active = edit ?? session.activeCell();
  const rect = scene && active ? cellRect(scene, active.row, active.col) : null;
  const cells = scene
    ? accessibleGridOf(scene, gridId, cellsView.active, cellsView.areas)
    : null;
  const editorStyle: CSSProperties = rect
    ? {
        position: "absolute",
        left: headW + rect[0],
        top: headH + rect[1],
        width: edit
          ? Math.max(
              rect[2] - rect[0],
              (edit.text.length + 1) * EDITOR_FONT_PT * 0.6,
            )
          : 1,
        minHeight: edit ? rect[3] - rect[1] : 1,
        height: edit ? undefined : 1,
        opacity: edit ? 1 : 0,
        padding: "1px 3px",
        margin: 0,
        border: edit ? "1.5px solid #2b6cb0" : "none",
        boxSizing: "border-box",
        font: `${EDITOR_FONT_PT}px sans-serif`,
        lineHeight: `${rect[3] - rect[1] - 3}px`,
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

  return (
    <div
      ref={rootRef}
      // The cells' grid is the accessible grid below; this is the surface
      // around it (the canvas, the cell editor, the cell's buttons).
      role="group"
      aria-label="Sheet"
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
        if (!p || !scene || p[0] < headW || p[1] < headH) return;
        const hit = hitCell(scene, p[0] - headW, p[1] - headH);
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
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        style={{
          display: "block",
          width: props.widthPt,
          height: props.heightPt,
        }}
      />
      {cells ? (
        <AccessibleGrid
          id={gridId}
          label={cellsView.sheet ?? "Sheet"}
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
        aria-label={edit ? `Cell ${a1OfCell(edit.row, edit.col)}` : "Cell"}
        // The field controls the accessible grid and names its active cell
        // while no edit is open; an open edit is read as the text typed.
        aria-controls={cells ? gridId : undefined}
        aria-activedescendant={
          !edit && cells?.activeId ? cells.activeId : undefined
        }
        spellCheck={false}
        autoComplete="off"
        rows={1}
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
