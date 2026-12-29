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

// Editor-ops — the three matrix-transform TOOLS (Rotate, Scale,
// Shear), which are the same handler with a different `GestureType`.
//
// Unlike the drawing tools these drive a WORKER gesture: pointer-down
// on the canvas begins the gesture against the current selection with
// the pointer position as the ANCHOR; moves stream doc-space deltas
// through the SAB hot path; pointer-up commits (one undo step). Shift
// snaps engine-side (15° tangents for Shear, 15° steps for Rotate).
//
// PIVOT — by default the engine derives it from the union centroid of
// the gesture's snapshots (`begin_gesture` → `pivot_spread`), and treats
// the anchor as "where the pointer was when the drag started", so a
// drag anywhere rotates/scales the SELECTION about its own centre.
// A CLICK (no drag) moves the pivot there instead — InDesign's and
// Illustrator's click-to-set reference point — and the next drag sends
// it as the anchor's `pivotInPage` (protocol 66, RFI C-67). The pivot is
// forgotten when the selection changes, on Escape and when the tool is
// switched away (not on a spring-load suspend). An engine older than 66
// ignores the field and pivots about the centroid as before — the
// marker then promises more than the engine does, which is why the
// field is only sent, never assumed.
//
// Rotate / Scale were reachable before this only through the selection
// chrome (the rotate handle, Cmd+drag on a resize handle) and the
// Object/Transform panel's numeric fields — the rail entries were
// inert. Same engine arms, now also reachable as tools.
//
// Direct Layout 10.04 (editor ADR 1255): while a drag turns, scales or
// slants the selection, the pivot is marked and the change is read at it —
// the angle, the size or the skew before the drag and after it
// (`pivot-readout.ts`, the engine's arithmetic). Escape or a release takes
// the readout away with the drag.
//
// Mirrors ViewportCanvas's begin/buffer/flush dance: pointermoves that
// arrive before `beginGesture` resolves are buffered into
// `pendingDelta` and flushed when the handle lands; a pointer-up
// before then cancels as soon as the handle arrives so worker state
// stays clean.

import type { GestureHint, GestureHintState } from "@paged-media/plugin-api";
import type {
  CanvasPointerEvent,
  GestureHandler,
  PagedEditor,
} from "@paged-media/shell";

import type { ElementId, GestureType } from "@paged-media/client";
import {
  documentUnitStore,
  layoutPageRects,
  scopeOf,
  TRANSFORM_MEMORY,
} from "@paged-media/shell";
import { t } from "@paged-media/strings";
import { formatLength, type LengthUnit } from "@paged-media/ui";

import {
  linearChange,
  selectionCentre,
  snapBypassHeld,
  transformBounds,
  type Affine,
  type Linear,
} from "@paged-media/helpers";

import { PIVOT_READOUT } from "../feedback-messages";
import {
  decomposeLinear,
  pivotChange,
  type PivotKind,
  type PivotSession,
} from "./pivot-readout";
import { CLICK_DRAG_THRESHOLD_PX, pxToPt } from "./shared";

/** The matrix-transform gesture arms this factory can drive. All three
 *  take an anchor and commit a single `SetProperty{FrameTransform}`. */
export type TransformGestureKind = "rotate" | "scale" | "shear";

/** Prebuilt `GestureType` literals. Indexing this (rather than
 *  spreading `{ kind }`) keeps the value a DISCRIMINATED union member,
 *  which `{ kind: "rotate" | "scale" | "shear" }` is not. */
const GESTURE_SPEC = {
  rotate: { kind: "rotate" },
  scale: { kind: "scale" },
  shear: { kind: "shear" },
} as const;

/** A click-set pivot: the page it was set on, the point in that
 *  page's space, and the selection it was set for. */
interface Pivot {
  pageId: string;
  point: [number, number];
  selectionKey: string;
}

/** Half-size of the pivot marker, page pt. */
const PIVOT_MARKER_PT = 4;

const selectionKeyOf = (
  ids: readonly { kind: string; id: unknown }[],
): string => ids.map((id) => `${id.kind}:${String(id.id)}`).join("|");

/** The anchor a gesture begins with: a page and the press in its space. */
interface Anchor {
  pageId: string;
  pointInPage: [number, number];
}

/**
 * The anchor for a press OFF every page (on the pasteboard): the press
 * named in the space of the page the selection sits on (the first page
 * when its geometry names none). InDesign's Rotate / Scale / Shear take
 * the drag anywhere, and the engine measures the drag about the
 * selection's pivot, so only the page the point is spoken in matters
 * (GT-4). Pages are laid out as the canvas lays them out
 * (`layoutPageRects`).
 */
export async function pasteboardAnchor(
  paged: PagedEditor,
  targets: readonly { kind: string; id: unknown }[],
  docPoint: readonly [number, number],
): Promise<Anchor | null> {
  const [geometry, pages] = await Promise.all([
    paged.client
      .elementGeometry(targets.slice() as never)
      .catch(() => [] as { pageId?: string | null }[]),
    paged.client.collection<{
      selfId: string;
      sizePt: [number, number];
      canvasOriginPt?: [number, number] | null;
    }>("pages"),
  ]);
  // Engine ADR 1011 — each page at its place on the canvas.
  const origins = pages.every((p) => p.canvasOriginPt)
    ? pages.map((p) => p.canvasOriginPt as [number, number])
    : null;
  const rects = layoutPageRects(
    pages.map((p) => p.sizePt),
    origins,
  );
  const pageId =
    (geometry as { pageId?: string | null }[]).find((g) => g?.pageId)?.pageId ??
    pages[0]?.selfId;
  const i = pages.findIndex((p) => p.selfId === pageId);
  const rect = rects[i];
  if (!pageId || !rect) return null;
  return { pageId, pointInPage: [docPoint[0] - rect.x, docPoint[1] - rect.y] };
}

/** The first target's `itemTransform` now (page space; its linear part is
 *  the same as the stored one's), or null when nothing answers. */
async function itemTransformOf(
  paged: PagedEditor,
  target: { kind: string; id: unknown } | undefined,
): Promise<Affine | null> {
  if (!target) return null;
  const rows = await paged.client
    .elementGeometry([target] as never)
    .catch(() => []);
  const m = (
    rows[0] as { itemTransform?: readonly number[] | null } | undefined
  )?.itemTransform;
  return m && m.length === 6 ? (m as unknown as Affine) : null;
}

/**
 * Transform Again's memory. The engine commits a tool drag on its own and
 * reports no angle or factor, so what the drag did is read back: the linear
 * part of the first target's transform change (a rotate, scale or shear
 * about any pivot has the same one for every target it moved). A drag that
 * changed nothing records nothing.
 */
export async function recordTransformOf(
  paged: PagedEditor,
  target: { kind: string; id: unknown } | undefined,
  before: Promise<Affine | null>,
): Promise<void> {
  const linear = linearChange(
    await before,
    await itemTransformOf(paged, target),
  );
  if (linear)
    scopeOf(paged)
      .get(TRANSFORM_MEMORY)
      .remember({ kind: "linear", linear, copy: false });
}

/** Modifier state a worker gesture update carries. */
export interface WorkerGestureModifiers {
  shift: boolean;
  alt: boolean;
  /** The snapping bypass is held (editor ADR 1226). */
  disableSnap: boolean;
}

/** A pointer event's modifiers as a worker gesture reads them. */
export const gestureModifiers = ({
  modifiers: m,
}: CanvasPointerEvent): WorkerGestureModifiers => ({
  shift: m.shift,
  alt: m.alt,
  disableSnap: snapBypassHeld(m),
});

/** One worker gesture in flight (`runWorkerGesture`). */
export interface WorkerGestureRun {
  /** Stream the CUMULATIVE doc-space delta since the press. */
  update(delta: [number, number], modifiers: WorkerGestureModifiers): void;
  /** Release: commit (one undo step) or cancel. Idempotent. */
  end(commit: boolean): void;
}

/** When the last run on a client has ended in the engine. */
const lastRun = new WeakMap<PagedEditor["client"], Promise<void>>();

/**
 * Begin a worker gesture and drive it to its end — the begin / buffer /
 * flush dance every matrix-transform tool shares (Rotate, Scale, Shear and
 * each arm of Free Transform): deltas that arrive before `beginGesture`
 * resolves are buffered and flushed when the handle lands; a release
 * before then commits (or cancels) as soon as it does, so worker state
 * stays clean. `anchor` may resolve to null (no page to name the press
 * on): the gesture then never begins. `onSettled` runs after the commit
 * or cancel reached the worker, with what is selected then (the selection
 * chrome is refreshed first).
 */
export function runWorkerGesture(
  paged: PagedEditor,
  targets: readonly { kind: string; id: unknown }[],
  spec: GestureType,
  anchor: Promise<Record<string, unknown> | null>,
  options: {
    label: string;
    modifiers: WorkerGestureModifiers;
    onSettled?: (committed: boolean, selection: readonly ElementId[]) => void;
    /** The engine refused it: one of the targets is locked. */
    onLocked?: () => void;
  },
): WorkerGestureRun {
  // The engine holds one gesture at a time, and a click's is let go only
  // once it has begun: a drag right after it waits for that.
  const before = lastRun.get(paged.client);
  let over = () => {};
  lastRun.set(paged.client, new Promise<void>((done) => (over = done)));

  let handle: number | null = null;
  let pendingDelta: [number, number] = [0, 0];
  let lastModifiers = options.modifiers;
  let abandoned = false;
  let commitOnResolve = false;
  let ended = false;

  const refreshSelectionChrome = async (
    copied: boolean,
  ): Promise<readonly ElementId[]> => {
    // The commit of an Alt-move selects its copies (engine ADR 1518): adding
    // nothing to the engine's selection answers it as it is.
    const ids = copied
      ? await paged.client.setElementSelection([], "add")
      : paged.selection.elementSelection;
    if (ids.length === 0) return ids;
    const items = await paged.client.elementGeometry(ids);
    if (copied) paged.selection.setElementSelection(ids);
    paged.selection.setElementGeometry(items);
    return ids;
  };
  const finish = (h: number, commit: boolean) => {
    const done = commit
      ? paged.client.commitGesture(h).then(() => undefined)
      : paged.client.cancelGesture(h).then(() => undefined);
    const copied = commit && spec.kind === "translate" && lastModifiers.alt;
    void done.catch(() => {}).then(over);
    void done
      .then(() =>
        refreshSelectionChrome(copied).catch(
          () => paged.selection.elementSelection,
        ),
      )
      .then((selection) => options.onSettled?.(commit, selection))
      .catch(() => {});
  };

  void anchor
    .then(async (a) => {
      await before;
      if (!a) throw new Error("no page to anchor the gesture on");
      return paged.client.beginGesture(
        targets.slice() as never,
        spec,
        a as never,
        options.modifiers,
      );
    })
    .then((h) => {
      if (abandoned) {
        // Released as a click (or Escape) before the worker confirmed.
        finish(h, false);
        return;
      }
      if (commitOnResolve) {
        // The drag finished before begin resolved: flush, then commit.
        void paged.client
          .updateGesture(h, pendingDelta, lastModifiers, "sab")
          .catch(() => {})
          .then(() => finish(h, true));
        return;
      }
      handle = h;
      const [dx, dy] = pendingDelta;
      if (dx !== 0 || dy !== 0) {
        void paged.client
          .updateGesture(h, pendingDelta, lastModifiers, "sab")
          .catch(() => {});
      }
    })
    .catch((err) => {
      // eslint-disable-next-line no-console
      console.warn(`${options.label} beginGesture failed:`, err);
      over();
      const held = !ended && !abandoned;
      ended = true;
      const cause = (err as { cause?: { kind?: unknown } } | null)?.cause;
      if (held && cause?.kind === "locked") options.onLocked?.();
    });

  return {
    update(delta, modifiers) {
      if (ended) return;
      lastModifiers = modifiers;
      if (handle === null) {
        pendingDelta = delta;
        return;
      }
      void paged.client
        .updateGesture(handle, delta, modifiers, "sab")
        .catch(() => {});
    },
    end(commit) {
      if (ended) return;
      ended = true;
      if (handle === null) {
        if (commit) commitOnResolve = true;
        else abandoned = true;
        return;
      }
      finish(handle, commit);
    },
  };
}

/** The overlay layer of the pivot readout, and the label's offset from the
 *  pivot (screen px). */
export const PIVOT_READOUT_LAYER = "paged.tool.transform.readout";
const READOUT_OFFSET_PX = 10;

/** The readout's words for a drag at `delta`: "0° → 32°", "Skew 0° →
 *  15°", or the size before and after in the document's unit. */
export function pivotReadoutText(
  session: PivotSession,
  delta: readonly [number, number],
  shift: boolean,
  unit: LengthUnit,
): string {
  const change = pivotChange(session, delta, shift);
  if (change.kind === "scale") {
    const size = (v: readonly [number, number]) =>
      `${formatLength(v[0], unit)} × ${formatLength(v[1], unit)}`;
    return t(PIVOT_READOUT.size, {
      before: size(change.before),
      after: size(change.after),
    });
  }
  return t(
    change.kind === "rotate" ? PIVOT_READOUT.angle : PIVOT_READOUT.skew,
    {
      before: String(change.before),
      after: String(change.after),
    },
  );
}

/** The readout's session for a press: the pivot (the one the click set,
 *  else the centre of the box the selection covers, the engine's default),
 *  the press, and the first target's matrix and size. Null when the press
 *  has no page. */
export async function pivotSessionOf(
  paged: PagedEditor,
  kind: PivotKind,
  targets: readonly { kind: string; id: unknown }[],
  anchor: Promise<Record<string, unknown> | null>,
): Promise<(PivotSession & { pageId: string }) | null> {
  const [a, rows] = await Promise.all([
    anchor,
    paged.client.elementGeometry(targets.slice() as never).catch(() => []),
  ]);
  if (!a) return null;
  const pageId = a.pageId as string;
  const press = a.pointInPage as [number, number];
  const geometry = rows as {
    pageId?: string | null;
    bounds: [number, number, number, number];
    itemTransform?: readonly number[] | null;
  }[];
  const matrixOf = (m: readonly number[] | null | undefined): Affine | null =>
    m && m.length === 6 ? (m as unknown as Affine) : null;
  const boxes = geometry
    .filter((g) => !g.pageId || g.pageId === pageId)
    .map((g) => transformBounds(g.bounds, matrixOf(g.itemTransform)));
  const set = a.pivotInPage as [number, number] | undefined;
  const pivot = set ?? selectionCentre(boxes) ?? press;
  const first = geometry[0];
  const m = matrixOf(first?.itemTransform);
  const linear: Linear = m ? [m[0], m[1], m[2], m[3]] : [1, 0, 0, 1];
  const single = targets.length === 1 && first !== undefined;
  let size: [number, number] = [0, 0];
  if (single) {
    const [top, left, bottom, right] = first.bounds;
    const d = decomposeLinear(linear);
    size = [
      Math.abs(right - left) * d.scaleX,
      Math.abs(bottom - top) * d.scaleY,
    ];
  } else if (boxes.length > 0) {
    const top = Math.min(...boxes.map((b) => b[0]));
    const left = Math.min(...boxes.map((b) => b[1]));
    const bottom = Math.max(...boxes.map((b) => b[2]));
    const right = Math.max(...boxes.map((b) => b[3]));
    size = [right - left, bottom - top];
  }
  return { kind, pageId, pivot, anchor: press, linear, size, single };
}

/** What the tool says to do next, for the host's status area. */
function transformHints(
  kind: TransformGestureKind,
  state: GestureHintState,
): GestureHint[] {
  const drag = t(
    kind === "rotate"
      ? PIVOT_READOUT.rotateHint
      : kind === "scale"
        ? PIVOT_READOUT.scaleHint
        : PIVOT_READOUT.shearHint,
  );
  return state.phase === "dragging" || state.phase === "pressed"
    ? [{ label: drag, keys: ["shift"] }]
    : [{ label: drag, keys: ["shift"] }, { label: t(PIVOT_READOUT.pivotHint) }];
}

export function createTransformGestureHandler(
  kind: TransformGestureKind,
): GestureHandler {
  let paged: PagedEditor | null = null;
  let drag: { run: WorkerGestureRun; startDoc: [number, number] } | null = null;
  let pivot: Pivot | null = null;
  /** The page + point of the pointer-down, for a click to set the pivot. */
  let down: { pageId: string; point: [number, number] } | null = null;
  /** The pivot readout of the drag in progress: its session once read,
   *  and the drag as it last moved. */
  let readout: {
    session: (PivotSession & { pageId: string }) | null;
    delta: [number, number];
    shift: boolean;
    moved: boolean;
    locked: boolean;
  } | null = null;

  const paintReadout = () => {
    const r = readout;
    const signals = paged?.overlaySignals;
    if (!paged || !signals || !r?.session || !r.moved) return;
    const s = r.session;
    const unit = paged.scope ? documentUnitStore(paged.scope).get() : "pt";
    const off = pxToPt(paged, READOUT_OFFSET_PX);
    signals.setOverlayLayer?.(PIVOT_READOUT_LAYER, [
      {
        kind: "handle",
        pageId: s.pageId,
        x: s.pivot[0],
        y: s.pivot[1],
        shape: "centre",
      },
      {
        kind: "text",
        pageId: s.pageId,
        x: s.pivot[0] + off,
        y: s.pivot[1] - off,
        text: r.locked
          ? t(PIVOT_READOUT.locked)
          : pivotReadoutText(s, r.delta, r.shift, unit),
        size: 11,
        background: true,
      },
    ]);
  };

  const clearReadout = () => {
    if (!readout) return;
    readout = null;
    paged?.overlaySignals.removeOverlayLayer?.(PIVOT_READOUT_LAYER);
  };

  const showPivot = () => {
    if (!paged) return;
    if (!pivot) {
      paged.overlaySignals.setToolPreview(null);
      return;
    }
    const [x, y] = pivot.point;
    const r = PIVOT_MARKER_PT;
    paged.overlaySignals.setToolPreview({
      pageId: pivot.pageId,
      points: [
        [x, y - r],
        [x + r, y],
        [x, y + r],
        [x - r, y],
      ],
      close: true,
    });
  };

  const clearPivot = () => {
    if (!pivot) return;
    pivot = null;
    showPivot();
  };

  /** The pivot for a drag starting now, or null when there is none for
   *  this page and this selection. */
  const livePivot = (pageId: string): Pivot | null => {
    if (!pivot || !paged) return null;
    if (
      pivot.selectionKey !== selectionKeyOf(paged.selection.elementSelection)
    ) {
      clearPivot();
      return null;
    }
    return pivot.pageId === pageId ? pivot : null;
  };

  const cancel = () => {
    drag?.run.end(false);
    drag = null;
    clearReadout();
  };

  return {
    onActivate(p) {
      paged = p;
    },
    onDeactivate(reason) {
      // A spring-load suspend keeps the worker gesture alive — it
      // resumes when the override releases. A real switch cancels.
      if (reason === "suspend") return;
      cancel();
      clearPivot();
      down = null;
    },
    hints(state) {
      return transformHints(kind, state);
    },
    onPointerDown(e: CanvasPointerEvent) {
      if (!paged || e.button !== 0) return;
      // The selection as it is NOW (the editor handle is live, GM-2),
      // not the one the tool was picked with.
      const targets = paged.selection.elementSelection.slice();
      if (targets.length === 0) return;
      const onPage: Anchor | null =
        e.pageId && e.pagePoint
          ? { pageId: e.pageId, pointInPage: [e.pagePoint[0], e.pagePoint[1]] }
          : null;
      // A click sets the pivot only where a page can name it.
      down = onPage
        ? { pageId: onPage.pageId, point: onPage.pointInPage }
        : null;
      const editor = paged;
      const anchor = (
        onPage
          ? Promise.resolve(onPage)
          : pasteboardAnchor(editor, targets, e.docPoint)
      ).then((a) => {
        if (!a) return null;
        const set = livePivot(a.pageId);
        return {
          pageId: a.pageId,
          pointInPage: a.pointInPage,
          // Protocol 66 — ahead of the pinned wire type, hence the spread.
          ...(set ? { pivotInPage: set.point } : {}),
        };
      });
      const before = itemTransformOf(editor, targets[0]);
      clearReadout();
      const r: NonNullable<typeof readout> = {
        session: null,
        delta: [0, 0],
        shift: e.modifiers.shift,
        moved: false,
        locked: false,
      };
      readout = r;
      void pivotSessionOf(editor, kind, targets, anchor).then((session) => {
        if (readout !== r) return;
        r.session = session;
        paintReadout();
      });
      drag = {
        run: runWorkerGesture(editor, targets, GESTURE_SPEC[kind], anchor, {
          label: kind,
          modifiers: gestureModifiers(e),
          onSettled: (committed) => {
            if (committed) void recordTransformOf(editor, targets[0], before);
          },
          onLocked: () => {
            r.locked = true;
            if (readout === r) paintReadout();
          },
        }),
        startDoc: e.docPoint,
      };
    },
    onPointerMove(e: CanvasPointerEvent) {
      if (!paged || !drag) return;
      if (e.maxDelta <= CLICK_DRAG_THRESHOLD_PX) return;
      const delta: [number, number] = [
        e.docPoint[0] - drag.startDoc[0],
        e.docPoint[1] - drag.startDoc[1],
      ];
      drag.run.update(delta, gestureModifiers(e));
      if (readout) {
        readout.delta = delta;
        readout.shift = e.modifiers.shift;
        readout.moved = true;
        paintReadout();
      }
    },
    onPointerUp(e: CanvasPointerEvent) {
      const wasDrag = e.maxDelta > CLICK_DRAG_THRESHOLD_PX;
      // A click sets the pivot where it landed, for this selection.
      if (!wasDrag && down && paged) {
        pivot = {
          pageId: down.pageId,
          point: down.point,
          selectionKey: selectionKeyOf(paged.selection.elementSelection),
        };
        showPivot();
      }
      down = null;
      clearReadout();
      if (!drag) return;
      if (wasDrag) {
        // The release's own delta, in case no move carried it.
        drag.run.update(
          [e.docPoint[0] - drag.startDoc[0], e.docPoint[1] - drag.startDoc[1]],
          gestureModifiers(e),
        );
      }
      drag.run.end(wasDrag);
      drag = null;
    },
    onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        cancel();
        clearPivot();
      }
    },
  };
}

/** Rotate — drag rotates the selection about its centroid; Shift snaps
 *  to 15° steps engine-side. */
export function createRotateHandler(): GestureHandler {
  return createTransformGestureHandler("rotate");
}

/** Scale — drag scales the selection about its centroid; Shift keeps
 *  the aspect ratio engine-side. */
export function createScaleHandler(): GestureHandler {
  return createTransformGestureHandler("scale");
}
