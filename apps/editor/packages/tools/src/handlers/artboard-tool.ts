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

// Engine ADR 1011 — the Artboard tool (`shift+o`). Pages are artboards
// placed freely on the canvas.
//
//   - click a board       → select it (the Artboards panel follows)
//   - drag a board        → move it (`placePage`), its edges and centre
//                           snapping to the other boards' (Shift: one
//                           axis only)
//   - Alt-drag a board    → duplicate it there (`duplicatePage`, then the
//                           copy's `placePage` amended into the same undo
//                           step)
//   - drag a handle       → resize it, the content staying where it is
//                           on the canvas (`resizePage` + `placePage`,
//                           one batch)
//   - arrow keys          → nudge the selected board 1 pt (Shift: 10 pt)
//   - Delete / Backspace  → delete the selected board
//   - Escape              → cancel a drag, else deselect
//
// Every commit is ONE undo step. The board list is read from the `pages`
// collection (each page's `canvasOriginPt`, `sizePt`, `boundsPt`) on
// activation and after every commit.
//
// Direct Layout 09.05: before a press the tool shows what it would do —
// over a handle of the selected board, that handle and the edges it
// moves ("Resize"); over a board, its outline ("Move") — and an Alt-drag
// shows the new board where it would land, the original staying put. The
// bar's readout names the selected board; "Snap to boards" is the tool's
// option (on unless the user turns it off).

import type {
  CanvasPointerEvent,
  CursorSpec,
  GestureHandler,
  PagedEditor,
  ToolOptionField,
} from "@paged-media/shell";
import { t } from "@paged-media/strings";

import {
  artboardAt,
  artboardsOf,
  edgesOf,
  handleAt,
  handlePoint,
  HANDLE_IDS,
  placeArtboardMutation,
  resizeArtboardMutation,
  resizeRect,
  snapMove,
  type Artboard,
  type CanvasRect,
  type HandleId,
  type PageSummaryLike,
} from "../artboards/model";
import { artboardSelectionOf } from "../artboards/selection";
import { ARTBOARD_TOOL } from "../pages/messages";
import { CLICK_DRAG_THRESHOLD_PX, pxToPt } from "./shared";

export const ARTBOARD_TOOL_ID = "paged.tool.artboard";

/** Direct Layout 09.05 — the tool's options on the bar: the selected
 *  board's name (a readout the tool writes) and whether a moved or
 *  resized board snaps to the others. */
export const ARTBOARD_OPTION_FIELDS: ToolOptionField[] = [
  {
    kind: "select",
    key: "board",
    get label() {
      return t(ARTBOARD_TOOL.board);
    },
    options: [],
    readout: true,
  },
  {
    kind: "toggle",
    key: "snap",
    get label() {
      return t(ARTBOARD_TOOL.snap);
    },
  },
];

/** What the options read as while unset: snapping on. */
export const ARTBOARD_OPTION_DEFAULTS = { snap: true };

/** Handle half-size and grab tolerance, CSS px. */
const HANDLE_PX = 4;
const GRAB_PX = 7;
/** Snap tolerance, CSS px. */
const SNAP_PX = 6;

/** The resize cursor of each handle. */
const HANDLE_CURSOR: Record<HandleId, CursorSpec> = {
  nw: { kind: "css", token: "nwse-resize" },
  se: { kind: "css", token: "nwse-resize" },
  ne: { kind: "css", token: "nesw-resize" },
  sw: { kind: "css", token: "nesw-resize" },
  n: { kind: "css", token: "ns-resize" },
  s: { kind: "css", token: "ns-resize" },
  e: { kind: "css", token: "ew-resize" },
  w: { kind: "css", token: "ew-resize" },
};

/** What a press at a point would do: resize by a handle of the selected
 *  board, or move a board. */
type Part =
  | { kind: "handle"; board: Artboard; handle: HandleId }
  | { kind: "move"; board: Artboard };

type Drag =
  | {
      kind: "move";
      board: Artboard;
      start: [number, number];
      duplicate: boolean;
    }
  | {
      kind: "resize";
      board: Artboard;
      handle: HandleId;
      start: [number, number];
    };

type Reply = { kind: string; payload?: unknown };

function warnIfFailed(label: string) {
  return (reply: Reply) => {
    if (reply.kind === "mutationFailed") {
      // eslint-disable-next-line no-console
      console.warn(
        `${label} rejected by engine:`,
        JSON.stringify(reply.payload ?? null),
      );
    }
    return reply;
  };
}

export function createArtboardHandler(): GestureHandler {
  let paged: PagedEditor | null = null;
  let boards: Artboard[] = [];
  let drag: Drag | null = null;
  /** The rect the drag shows now (what the commit writes). */
  let live: CanvasRect | null = null;
  let guides: { x: number | null; y: number | null } = { x: null, y: null };
  let unsubscribe: (() => void) | null = null;
  /** What the pointer is over before a press. */
  let hover: Part | null = null;

  const selection = () => (paged ? artboardSelectionOf(paged.client) : null);
  const selected = (): Artboard | null => {
    const id = selection()?.get() ?? null;
    return boards.find((b) => b.pageId === id) ?? null;
  };

  const read = (): Promise<void> => {
    if (!paged) return Promise.resolve();
    return paged.client
      .collection<PageSummaryLike>("pages")
      .then((pages) => {
        // Unnamed boards show their page number on the canvas; the panel
        // gives them their (translated) default name.
        boards = artboardsOf(pages, (i) => String(i));
        publish();
        draw();
      })
      .catch(() => undefined);
  };

  /** Whether a moved or resized board snaps to the others (the tool's
   *  option; on unless turned off). */
  const snapping = () =>
    paged?.toolSettings.getValue(ARTBOARD_TOOL_ID, "snap") !== false;

  /** The bar's readout: the selected board's name. */
  const publish = () => {
    if (!paged) return;
    const b = selected();
    paged.toolSettings.set(
      ARTBOARD_TOOL_ID,
      "board",
      !b
        ? "—"
        : b.named
          ? b.name
          : t(ARTBOARD_TOOL.defaultName, { n: b.index }),
    );
  };

  /** What a press at `at` would do. */
  const partAt = (at: readonly [number, number]): Part | null => {
    if (!paged) return null;
    const sel = selected();
    const handle = sel ? handleAt(sel, at, pxToPt(paged, GRAB_PX)) : null;
    if (sel && handle) return { kind: "handle", board: sel, handle };
    const board = artboardAt(boards, at);
    return board ? { kind: "move", board } : null;
  };

  /** Alt-drag: the original stays outlined where it is, and the new board
   *  shows where it would land, dashed and named. */
  const drawDuplicate = (board: Artboard, r: CanvasRect) => {
    if (!paged) return;
    const l = r.x - board.x;
    const top = r.y - board.y;
    const corner = (x: number, y: number) => ({
      anchor: [x, y] as [number, number],
      left: [x, y] as [number, number],
      right: [x, y] as [number, number],
    });
    const shapes: Array<Record<string, unknown>> = [
      { pageId: board.pageId, rect: [0, 0, board.h, board.w] },
      {
        pageId: board.pageId,
        anchors: [
          corner(l, top),
          corner(l + r.w, top),
          corner(l + r.w, top + r.h),
          corner(l, top + r.h),
        ],
        close: true,
        dashed: true,
      },
      {
        kind: "text",
        pageId: board.pageId,
        x: l,
        y: top - pxToPt(paged, 6),
        text: t(ARTBOARD_TOOL.newBoard),
        background: true,
      },
    ];
    pushGuides(shapes, board);
    paged.overlaySignals.setToolPreviews(shapes as never);
  };

  const pushGuides = (
    shapes: Array<Record<string, unknown>>,
    board: Artboard,
  ) => {
    if (guides.x !== null) {
      const gx = guides.x - board.x;
      shapes.push({
        pageId: board.pageId,
        points: [
          [gx, -100000],
          [gx, 100000],
        ],
      });
    }
    if (guides.y !== null) {
      const gy = guides.y - board.y;
      shapes.push({
        pageId: board.pageId,
        points: [
          [-100000, gy],
          [100000, gy],
        ],
      });
    }
  };

  /** Before a press: the handle and the edges it would move, or the
   *  outline of the board it would move, and the word for it under the
   *  board. In the board's own page space. */
  const hoverShapes = (part: Part): Array<Record<string, unknown>> => {
    if (!paged) return [];
    const b = part.board;
    const shapes: Array<Record<string, unknown>> = [];
    if (part.kind === "handle") {
      const [hx, hy] = handlePoint(b, part.handle);
      shapes.push({
        kind: "handle",
        pageId: b.pageId,
        x: hx - b.x,
        y: hy - b.y,
        shape: "square",
        sizePx: HANDLE_PX * 3,
        active: true,
      });
      const e = edgesOf(part.handle);
      const edge = (points: Array<[number, number]>) =>
        shapes.push({ pageId: b.pageId, points });
      if (e.left)
        edge([
          [0, 0],
          [0, b.h],
        ]);
      if (e.right)
        edge([
          [b.w, 0],
          [b.w, b.h],
        ]);
      if (e.top)
        edge([
          [0, 0],
          [b.w, 0],
        ]);
      if (e.bottom)
        edge([
          [0, b.h],
          [b.w, b.h],
        ]);
    } else {
      shapes.push({ pageId: b.pageId, rect: [0, 0, b.h, b.w] });
    }
    shapes.push({
      kind: "text",
      pageId: b.pageId,
      x: 0,
      y: b.h + pxToPt(paged, 16),
      text: t(
        part.kind === "handle" ? ARTBOARD_TOOL.resize : ARTBOARD_TOOL.move,
      ),
      background: true,
    });
    return shapes;
  };

  /** The selected board's chrome, or the drag's rect, as tool previews in
   *  the board's own page space (the overlay shifts by its page rect). */
  const draw = () => {
    if (!paged) return;
    if (drag?.kind === "move" && drag.duplicate && live) {
      drawDuplicate(drag.board, live);
      return;
    }
    const board = drag?.board ?? selected();
    if (!board) {
      const shapes = hover ? hoverShapes(hover) : [];
      if (shapes.length > 0)
        paged.overlaySignals.setToolPreviews(shapes as never);
      else paged.overlaySignals.setToolPreview(null);
      return;
    }
    const r = live ?? board;
    const local = (x: number, y: number): [number, number] => [
      x - board.x,
      y - board.y,
    ];
    const [l, top] = local(r.x, r.y);
    const shapes: Array<Record<string, unknown>> = [
      { pageId: board.pageId, rect: [top, l, top + r.h, l + r.w] },
    ];
    const hs = pxToPt(paged, HANDLE_PX);
    shapes.push({
      pageId: board.pageId,
      cells: HANDLE_IDS.map((id) => {
        const [hx, hy] = local(...handlePoint(r, id));
        return [hy - hs, hx - hs, hy + hs, hx + hs];
      }),
    });
    const label = drag
      ? `${Math.round(r.w)} × ${Math.round(r.h)} pt`
      : board.name;
    shapes.push({
      kind: "text",
      pageId: board.pageId,
      x: l,
      y: top - pxToPt(paged, 6),
      text: label,
      background: Boolean(drag),
    });
    pushGuides(shapes, board);
    if (!drag && hover) shapes.push(...hoverShapes(hover));
    paged.overlaySignals.setToolPreviews(shapes as never);
  };

  const endDrag = () => {
    drag = null;
    live = null;
    guides = { x: null, y: null };
    draw();
  };

  const mutate = (mutation: Record<string, unknown>, label: string) => {
    if (!paged) return Promise.resolve(null);
    return paged.client
      .mutate(mutation as never)
      .then(warnIfFailed(label))
      .then((reply) => {
        void read();
        return reply;
      })
      .catch((err) => {
        // eslint-disable-next-line no-console
        console.warn(`${label} failed:`, err);
        return null;
      });
  };

  /** Alt-drag: the copy, then its place amended into the copy's step. */
  const duplicateTo = async (board: Artboard, at: [number, number]) => {
    if (!paged) return;
    const client = paged.client;
    const reply = (await client
      .mutate({ op: "duplicatePage", args: { page: board.pageId } })
      .then(warnIfFailed("duplicatePage"))
      .catch(() => null)) as Reply | null;
    if (!reply || reply.kind !== "mutationApplied") return;
    const payload = reply.payload as {
      appliedSeq?: number;
      createdPages?: string[];
    };
    const copy = payload.createdPages?.[0];
    if (!copy) return;
    const place = placeArtboardMutation(copy, at);
    const send = (kind: unknown) =>
      client.send(kind as never).catch(() => null) as Promise<Reply | null>;
    let amended =
      payload.appliedSeq !== undefined
        ? await send({
            kind: "amendMutation",
            payload: { appliedSeq: payload.appliedSeq, mutation: place },
          })
        : null;
    // Something took its own undo step in between (the engine refuses the
    // amend): the place becomes a step of its own rather than be lost.
    if (amended?.kind !== "mutationApplied") {
      amended = await send({ kind: "mutate", payload: place });
    }
    if (amended) warnIfFailed("placePage")(amended);
    if (amended?.kind === "mutationApplied") selection()?.set(copy);
    void read();
  };

  const others = (board: Artboard) =>
    boards.filter((b) => b.pageId !== board.pageId);

  return {
    onActivate(p) {
      paged = p;
      unsubscribe?.();
      unsubscribe = artboardSelectionOf(p.client).subscribe(() => {
        publish();
        draw();
      });
      void read();
    },
    onDeactivate(reason) {
      if (reason === "suspend") return;
      drag = null;
      live = null;
      hover = null;
      guides = { x: null, y: null };
      unsubscribe?.();
      unsubscribe = null;
      paged?.overlaySignals.setToolPreview(null);
    },
    onPointerDown(e: CanvasPointerEvent) {
      if (!paged || e.button !== 0) return;
      hover = null;
      const at = e.docPoint;
      const sel = selected();
      const grab = pxToPt(paged, GRAB_PX);
      const handle = sel ? handleAt(sel, at, grab) : null;
      if (sel && handle) {
        drag = { kind: "resize", board: sel, handle, start: [at[0], at[1]] };
        live = { x: sel.x, y: sel.y, w: sel.w, h: sel.h };
        draw();
        return;
      }
      let board = artboardAt(boards, at);
      // The pointer is over a page the list does not know yet (it was
      // read before the page came): take its place from the event.
      if (!board && e.pageId && e.pagePoint) {
        void read();
        board = {
          pageId: e.pageId,
          index: 0,
          name: "",
          named: false,
          x: at[0] - e.pagePoint[0],
          y: at[1] - e.pagePoint[1],
          w: 0,
          h: 0,
          bounds: null,
          placed: false,
        };
      }
      if (!board) {
        selection()?.set(null);
        return;
      }
      selection()?.set(board.pageId);
      drag = {
        kind: "move",
        board,
        start: [at[0], at[1]],
        duplicate: e.modifiers.alt,
      };
      draw();
    },
    onPointerMove(e: CanvasPointerEvent) {
      if (!paged) return;
      if (!drag) {
        // Before a press: what it would do here, move or resize.
        const next = partAt(e.docPoint);
        const same =
          next?.kind === hover?.kind &&
          next?.board.pageId === hover?.board.pageId &&
          (next?.kind !== "handle" ||
            (hover?.kind === "handle" && next.handle === hover.handle));
        if (same) return;
        hover = next;
        draw();
        return;
      }
      if (e.maxDelta <= CLICK_DRAG_THRESHOLD_PX) return;
      let dx = e.docPoint[0] - drag.start[0];
      let dy = e.docPoint[1] - drag.start[1];
      // Snapping off: no tolerance, so no edge pulls the board.
      const tol = snapping() ? pxToPt(paged, SNAP_PX) : -1;
      const b = drag.board;
      if (drag.kind === "move") {
        if (e.modifiers.shift) {
          if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
          else dx = 0;
        }
        const moved = { x: b.x + dx, y: b.y + dy, w: b.w, h: b.h };
        const snapped = snapMove(
          moved,
          drag.duplicate ? boards : others(b),
          tol,
        );
        // Shift keeps the locked axis exactly where it was.
        live = {
          ...snapped.rect,
          x: e.modifiers.shift && dx === 0 ? b.x : snapped.rect.x,
          y: e.modifiers.shift && dy === 0 ? b.y : snapped.rect.y,
        };
        guides = { x: snapped.guideX, y: snapped.guideY };
      } else {
        const snapped = resizeRect(b, drag.handle, dx, dy, others(b), tol);
        live = snapped.rect;
        guides = { x: snapped.guideX, y: snapped.guideY };
      }
      draw();
    },
    onPointerUp(e: CanvasPointerEvent) {
      if (!paged || !drag) return;
      const d = drag;
      const to = live;
      const wasDrag = e.maxDelta > CLICK_DRAG_THRESHOLD_PX && to !== null;
      endDrag();
      if (!wasDrag || !to) return;
      if (d.kind === "move") {
        if (to.x === d.board.x && to.y === d.board.y && !d.duplicate) return;
        if (d.duplicate) {
          void duplicateTo(d.board, [to.x, to.y]);
          return;
        }
        void mutate(
          placeArtboardMutation(d.board.pageId, [to.x, to.y]),
          "placePage",
        );
        return;
      }
      const m = resizeArtboardMutation(d.board, to);
      if (m) void mutate(m, "resizeArtboard");
    },
    onKey(e: KeyboardEvent) {
      if (!paged) return;
      if (e.key === "Escape") {
        // A drag ends with nothing written (an Alt-drag creates no board);
        // without one, the board is deselected.
        if (drag) endDrag();
        else selection()?.set(null);
        return;
      }
      const sel = selected();
      if (!sel || drag) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        selection()?.set(null);
        void mutate(
          { op: "deletePage", args: { pageId: sel.pageId } },
          "deletePage",
        );
        return;
      }
      const step = e.shiftKey ? 10 : 1;
      const nudge: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      };
      const by = nudge[e.key];
      if (by) {
        e.preventDefault?.();
        void mutate(
          placeArtboardMutation(sel.pageId, [sel.x + by[0], sel.y + by[1]]),
          "placePage",
        );
      }
    },
    cursorAt(e: CanvasPointerEvent): CursorSpec | undefined {
      const part = partAt(e.docPoint);
      if (!part) return undefined;
      return part.kind === "handle"
        ? HANDLE_CURSOR[part.handle]
        : { kind: "css", token: "move" };
    },
    modifierHints: [
      { keys: ["alt"], label: t(ARTBOARD_TOOL.duplicate) },
      { keys: ["shift"], label: t(ARTBOARD_TOOL.oneAxis) },
    ],
  };
}
