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

// Editor ADR 310 — LIVE-SHAPE WIDGETS on the canvas (engine ADR 1047):
// Illustrator's on-object controls for the one selected shape.
//
//   rectangle  a widget inside each corner, on its diagonal at the
//              radius: drag = all four corners' radius (Shift: this one),
//              Alt-click = this corner's next type (rounded, inverse
//              rounded, bevel, inset, fancy)
//   text frame the rectangle's corner widgets (its corners render too)
//   polygon    a widget inside each corner the renderer rounds (both
//              edges straight, a closed contour), on its bisector at the
//              arc's centre: drag = the polygon's one radius (the
//              renderer reads one for an N-gon, so every corner follows),
//              Alt-click = the next corner type for all of them. A live
//              polygon also has a side widget right of its box: drag up
//              for more sides, down for fewer; and the star widget on the
//              first inner point: drag in or out for the star inset
//   oval       the pie widgets on the ellipse at the start and end
//              angles (both at three o'clock on a whole ellipse, the end
//              one on top): drag around the ellipse; Shift snaps to 15°
//   preset     (engine ADR 1096: an Office preset in any module — a
//              PowerPoint, Word or Excel shape) its adjust handles, yellow
//              as in Office: drag one and the engine solves the adjust
//              values (`frameShapePresetHandle`)
//
// The widgets live in the selection's own space: the pointer goes
// through the inverse of the item's transform, so a turned or scaled
// shape works. A drag previews (a dashed outline or the moving widget
// and its value) and commits ONE mutation on release — one undo step.
// The engine owns the shape; this file only asks it for the parameters
// (`elementProperties`) and writes them back.
//
// A host overlay rather than a bundle's `overlay.handles@1` set: the
// parameters are the engine's and the widgets work under the host's
// own selection tools (Selection and Direct Selection only — another
// tool's drag inside the shape must reach that tool) in every module's
// edit context. In path-edit mode (Direct Selection) only the corner
// widgets show, as Illustrator's Live Corners do: Direct Selection is on
// every context's rail, the Selection tool is not. Pointer events are taken on the widget itself (they stop
// propagation), the way the overlay contributions of the bundles do.

import { formatUpTo, t } from "@paged-media/strings";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { PointerEvent as ReactPointerEvent, ReactElement } from "react";

import type {
  CanvasClient,
  ElementGeometryItem,
  ElementId,
  Mutation,
  Value,
} from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";
import { cornerPresetOps, type CornerStyleToken } from "@paged-media/helpers";
import {
  useCanvasClient,
  useHeldPress,
  useItemPermission,
  useSelection,
  useTool,
  type OverlayContribution,
  type OverlayProps,
} from "@paged-media/shell";
import {
  CORNERS,
  affineScale,
  applyAffine,
  circleBoxOf,
  cornerRadiusAt,
  cornerWidgetPoint,
  ellipseAngleAt,
  ellipsePoint,
  inverseAffine,
  maxCornerRadius,
  nextCornerOption,
  normalizeEnd,
  normalizeStart,
  pieOutlinePath,
  polygonCornerMaxRadius,
  polygonCornerPreview,
  polygonCornerWidgetPoint,
  polygonCorners,
  polygonInCircle,
  polygonPath,
  polygonRadiusFromDrag,
  sidesFromDrag,
  sidesWidgetPoint,
  starInsetAt,
  type Box,
  type PolygonCorner,
  type PolygonShape,
  type Pt,
} from "@paged-media/tools";
import { STEP } from "../commands/step-names";

import { useWidgetDrag } from "./widget-drag";

export const LIVE_SHAPE_OVERLAY_ID = "paged.live-shape-handles";

/** The tools the widgets work under. */
const SELECTION_TOOLS: ReadonlySet<string> = new Set([
  "paged.tool.select",
  "paged.tool.directSelect",
]);

/** Screen px. A widget takes the press on its own target only: 12 px, the
 *  smallest a mouse target may be (`UXI-HND-001`), about its 7 px disc.
 *  A corner widget sits 20 px inside its corner, so the corner's resize
 *  square and the band between them stay the resize's and the move's
 *  (`UXI-HND-002`, `UXI-HND-004`; IC7): a press meant to move or resize
 *  near a corner does that, at any zoom. */
const WIDGET_PX = 7;
const HIT_PX = 12;
const CORNER_MIN_OFFSET_PX = 20;
const SIDES_OFFSET_PX = 16;
/** More corners than this (a dense star, a traced outline): no widgets. */
const MAX_POLYGON_CORNER_WIDGETS = 48;

/** The kinds with box corner widgets: the engine renders their corners. */
const BOX_KINDS: ReadonlySet<string> = new Set(["rectangle", "textFrame"]);

interface CornerState {
  option: string;
  radius: number;
}

/** What the widgets draw for the one selected shape. */
export interface LiveShapeState {
  id: ElementId;
  kind: "rectangle" | "oval" | "polygon";
  pageId: string;
  /** Inner `[top, left, bottom, right]`. */
  bounds: Box;
  /** Inner → page. */
  transform: readonly number[] | null;
  corners?: CornerState[];
  shape?: PolygonShape;
  /** A polygon's rounded-corner widgets: every corner the renderer
   *  rounds, with the one option and radius (the top-left slot, which is
   *  what the renderer reads for an N-gon). */
  polygonCorners?: { corners: PolygonCorner[]; option: string; radius: number };
  pie?: { start: number; end: number };
  /** Engine ADR 1096 — a live preset's name and its adjust handles in the
   *  item's own coordinates. */
  preset?: PresetHandles;
}

/** A live preset as the widgets need it. */
export interface PresetHandles {
  name: string;
  handles: { x: number; y: number; polar: boolean }[];
}

/** The live preset `frameShapePreset` reads (`""` when there is none). */
export function presetHandlesOf(text: string | null): PresetHandles | null {
  if (!text) return null;
  try {
    const v = JSON.parse(text) as {
      name?: unknown;
      handles?: { x?: unknown; y?: unknown; polar?: unknown }[];
    };
    if (typeof v.name !== "string") return null;
    const handles = (v.handles ?? []).flatMap((h) =>
      typeof h.x === "number" && typeof h.y === "number"
        ? [{ x: h.x, y: h.y, polar: h.polar === true }]
        : [],
    );
    return { name: v.name, handles };
  } catch {
    return null;
  }
}

/** The write a preset handle's drag commits: the engine solves the
 *  adjust values that put handle `index` at `at` (own coordinates). */
export function presetHandleMutation(
  s: LiveShapeState,
  index: number,
  at: Pt,
): Mutation {
  return setOp(s.id, "frameShapePresetHandle", {
    type: "pathPoint",
    value: { address: { index, role: "anchor" }, position: [at[0], at[1]] },
  } as Value);
}

/** The anchors `pathAnchors` reports, as far as the widgets read them. */
export interface AnchorRead {
  anchors: readonly {
    anchor: readonly [number, number];
    left: readonly [number, number];
    right: readonly [number, number];
  }[];
  subpathStarts: readonly number[];
  subpathOpen?: readonly boolean[];
}

type Entry = { path: string; value: Value | null };

function lengthOf(entries: readonly Entry[], path: string): number | null {
  const v = entries.find((e) => e.path === path)?.value as
    { type: string; value: number | null } | null | undefined;
  return v && v.type === "length" && typeof v.value === "number"
    ? v.value
    : null;
}

function textOf(entries: readonly Entry[], path: string): string | null {
  const v = entries.find((e) => e.path === path)?.value as
    { type: string; value: string } | null | undefined;
  return v && v.type === "text" ? v.value : null;
}

/** The state a shape's geometry and properties make, or null when it has
 *  no live widget (a polygon with no corner to round that is not a live
 *  one, another kind). `anchors` is a polygon's path (its own space). */
export function liveShapeStateOf(
  item: ElementGeometryItem,
  entries: readonly Entry[],
  anchors?: AnchorRead | null,
): LiveShapeState | null {
  const kind = item.id.kind;
  if (!item.pageId) return null;
  const base = {
    id: item.id as ElementId,
    pageId: item.pageId,
    bounds: item.bounds as unknown as Box,
    transform: (item.itemTransform ?? null) as readonly number[] | null,
  };
  // Engine ADR 1096 — a live preset (a page path, or a Word shape anchored
  // in text, which reads as a rectangle) shows its adjust handles.
  const preset = presetHandlesOf(textOf(entries, "frameShapePreset"));
  if (preset && (kind === "polygon" || kind === "rectangle")) {
    return { ...base, kind, preset };
  }
  if (BOX_KINDS.has(kind)) {
    return {
      ...base,
      kind: "rectangle",
      corners: CORNERS.map((c) => ({
        option: textOf(entries, `frameCornerOption${c.suffix}`) || "None",
        radius: lengthOf(entries, `frameCornerRadius${c.suffix}`) ?? 12,
      })),
    };
  }
  if (kind === "polygon") {
    const sides = lengthOf(entries, "frameShapeSides");
    const corners = anchors
      ? polygonCorners({
          anchors: anchors.anchors as never,
          subpathStarts: [...anchors.subpathStarts],
          subpathOpen: anchors.subpathOpen ? [...anchors.subpathOpen] : [],
        })
      : [];
    if (sides === null && corners.length === 0) return null;
    return {
      ...base,
      kind,
      ...(sides === null
        ? {}
        : {
            shape: {
              sides,
              starInset: lengthOf(entries, "frameShapeStarInset") ?? 0,
            },
          }),
      ...(corners.length > 0 && corners.length <= MAX_POLYGON_CORNER_WIDGETS
        ? {
            polygonCorners: {
              corners,
              option: textOf(entries, "frameCornerOptionTopLeft") || "None",
              radius: lengthOf(entries, "frameCornerRadiusTopLeft") ?? 0,
            },
          }
        : {}),
    };
  }
  if (kind === "oval") {
    return {
      ...base,
      kind,
      pie: {
        start: lengthOf(entries, "frameShapePieStart") ?? 0,
        end: lengthOf(entries, "frameShapePieEnd") ?? 360,
      },
    };
  }
  return null;
}

/** The selected shape's state, kept current across selection and
 *  document changes (a late reply never overwrites a newer one). */
class LiveShapeModel {
  private state: LiveShapeState | null = null;
  private readonly listeners = new Set<() => void>();
  private selected: ElementId | null = null;
  private run = 0;
  /** While a drag is in flight the model holds still. */
  private dragging = false;

  constructor(private readonly client: CanvasClient) {}

  snapshot = (): LiveShapeState | null => this.state;
  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  private set(next: LiveShapeState | null) {
    this.state = next;
    for (const l of this.listeners) l();
  }

  attach(): () => void {
    const off = onDocumentChange(this.client, () => void this.refresh());
    return off;
  }

  select(id: ElementId | null) {
    const same =
      id === this.selected ||
      (id &&
        this.selected &&
        id.kind === this.selected.kind &&
        id.id === this.selected.id);
    this.selected = id;
    if (!same) void this.refresh();
  }

  async refresh(): Promise<void> {
    const run = ++this.run;
    const id = this.selected;
    if (
      !id ||
      (!BOX_KINDS.has(id.kind) && id.kind !== "oval" && id.kind !== "polygon")
    ) {
      if (this.state) this.set(null);
      return;
    }
    try {
      const [items, props, anchors] = await Promise.all([
        this.client.elementGeometry([id]),
        this.client.elementProperties(id),
        id.kind === "polygon"
          ? this.client.pathAnchors(id).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (run !== this.run || this.dragging) return;
      const item = items[0];
      this.set(
        item && props
          ? liveShapeStateOf(
              item,
              props.entries as unknown as Entry[],
              anchors as unknown as AnchorRead | null,
            )
          : null,
      );
    } catch {
      if (run === this.run) this.set(null);
    }
  }

  /** A drag starts: hold still until it commits or is cancelled. */
  beginDrag() {
    this.dragging = true;
  }

  cancelDrag() {
    this.dragging = false;
  }

  async commit(mutation: Mutation): Promise<void> {
    this.dragging = false;
    await this.client.mutate(mutation);
    await this.refresh();
  }
}

const setOp = (elementId: ElementId, path: string, value: Value): Mutation =>
  ({ op: "setElementProperty", args: { elementId, path, value } }) as Mutation;
const len = (value: number): Value => ({ type: "length", value }) as Value;
const txt = (value: string): Value => ({ type: "text", value }) as Value;

/** The writes a corner-radius drag commits: the radius on the dragged
 *  corner (or all four), and a square corner turned round. */
export function cornerRadiusMutation(
  s: LiveShapeState,
  index: number,
  radius: number,
  only: boolean,
): Mutation {
  const ops: Mutation[] = [];
  CORNERS.forEach((c, i) => {
    if (only && i !== index) return;
    ops.push(setOp(s.id, `frameCornerRadius${c.suffix}`, len(radius)));
    if ((s.corners?.[i]?.option ?? "None") === "None" && radius > 0) {
      ops.push(
        setOp(s.id, `frameCornerOption${c.suffix}`, txt("RoundedCorner")),
      );
    }
  });
  return {
    op: "batch",
    args: { ops, label: t(STEP.corners) },
  } as Mutation;
}

/** Alt-click: the corner's next type. */
export function cornerCycleMutation(
  s: LiveShapeState,
  index: number,
): Mutation {
  const c = CORNERS[index]!;
  return setOp(
    s.id,
    `frameCornerOption${c.suffix}`,
    txt(nextCornerOption(s.corners?.[index]?.option ?? "None")),
  );
}

/** A polygon's corner drag: the one radius, written to all four slots the
 *  way the Corners presets write it, a square corner turned round. */
export function polygonCornerMutation(
  s: LiveShapeState,
  radius: number,
): Mutation {
  const option = s.polygonCorners?.option ?? "None";
  const style = (
    option === "None" ? "RoundedCorner" : option
  ) as CornerStyleToken;
  return {
    op: "batch",
    args: {
      ops: cornerPresetOps(s.id, style, radius),
      label: t(STEP.corners),
    },
  } as Mutation;
}

/** Alt-click on a polygon's corner: every corner's next type. */
export function polygonCornerCycleMutation(s: LiveShapeState): Mutation {
  const style = nextCornerOption(
    s.polygonCorners?.option ?? "None",
  ) as CornerStyleToken;
  return {
    op: "batch",
    args: {
      ops: cornerPresetOps(s.id, style, s.polygonCorners?.radius || 12),
      label: t(STEP.corners),
    },
  } as Mutation;
}

type DragKind =
  | { kind: "preset"; index: number }
  | { kind: "corner"; index: number }
  | { kind: "polygonCorner"; index: number }
  | { kind: "sides" }
  | { kind: "inset" }
  | { kind: "pieStart" }
  | { kind: "pieEnd" };

interface Preview {
  /** Inner-space outline (SVG path), drawn through the item transform. */
  d?: string;
  /** The widget's inner position while it is dragged. */
  at?: Pt;
  label?: string;
}

function LiveShapeHandlesRender(props: OverlayProps): ReactElement | null {
  const client = useCanvasClient();
  const { elementSelection, pathEditMode } = useSelection();
  // Only under the selection tools, as in Illustrator: another tool's
  // drag inside the shape (Free Transform, a drawing tool) must reach
  // that tool, and a corner widget sits up to 14 px inside the shape.
  const { effectiveTool } = useTool();
  const selecting = SELECTION_TOOLS.has(effectiveTool);
  const [model] = useState(() => new LiveShapeModel(client));
  const s = useSyncExternalStore(model.subscribe, model.snapshot, () => null);
  const [preview, setPreview] = useState<{
    drag: DragKind;
    p: Preview;
  } | null>(null);
  const startDrag = useWidgetDrag();
  // The dots stand where the object was committed: while it is moved,
  // resized or turned they would stay behind.
  const press = useHeldPress();
  // They reshape the object, as its resize handles do: for a template's
  // filler only where its author lets them (editor ADR 274).
  const permitted = useItemPermission("item.resize", elementSelection);
  const only = elementSelection.length === 1 ? elementSelection[0]! : null;
  const key = only ? `${only.kind}:${only.id}` : "";

  useEffect(() => model.attach(), [model]);
  useEffect(() => {
    model.select(only);
  }, [model, only]);

  // Path-edit mode (Direct Selection, or a double-click into the path) keeps
  // the CORNER widgets only, as Illustrator's Direct Selection shows Live
  // Corners: Direct Selection is on the rail of every edit context (ADR
  // 311), so a context that holds no Selection tool still reaches them.
  // The side, star, pie and preset widgets stay the Selection tool's.
  const cornersOnly = pathEditMode;
  if (
    !s ||
    !only ||
    !selecting ||
    !permitted ||
    press ||
    key !== `${s.id.kind}:${s.id.id}`
  ) {
    return <g data-live-shape-handles="" data-count={0} />;
  }
  const pr = props.pageRects.get(s.pageId);
  if (!pr) return <g data-live-shape-handles="" data-count={0} />;
  const scale = props.camera.scale || 1;
  // Screen px → the item's own units.
  const own = (px: number) => px / (scale * affineScale(s.transform));
  const toPage = (p: Pt): Pt => applyAffine(s.transform, p);

  const widgets: {
    id: string;
    at: Pt;
    drag: DragKind;
    shape: "round" | "diamond" | "preset";
    cursor: string;
  }[] = [];
  if (s.preset) {
    // An Office preset's adjust handles are the Selection tool's.
    if (!cornersOnly) {
      s.preset.handles.forEach((h, i) => {
        widgets.push({
          id: `preset-${i}`,
          at: [h.x, h.y],
          drag: { kind: "preset", index: i },
          shape: "preset",
          cursor: "default",
        });
      });
    }
  } else if (s.kind === "rectangle" && s.corners) {
    const box = s.bounds;
    // Too small on screen to tell four widgets apart: none.
    if (maxCornerRadius(box) > own(CORNER_MIN_OFFSET_PX * 1.5)) {
      s.corners.forEach((c, i) => {
        const r = c.option === "None" ? 0 : c.radius;
        widgets.push({
          id: `corner-${i}`,
          at: cornerWidgetPoint(box, i, r, own(CORNER_MIN_OFFSET_PX)),
          drag: { kind: "corner", index: i },
          shape: "round",
          cursor: "default",
        });
      });
    }
  } else if (s.kind === "polygon") {
    const pc = s.polygonCorners;
    if (pc) {
      const r = pc.option === "None" ? 0 : pc.radius;
      pc.corners.forEach((c, i) => {
        // Too tight on screen to drag apart from the vertex: no widget.
        if (polygonCornerMaxRadius(c) <= 0) return;
        if (Math.min(c.inLen, c.outLen) / 2 <= own(CORNER_MIN_OFFSET_PX * 1.5))
          return;
        widgets.push({
          id: `polygon-corner-${i}`,
          at: polygonCornerWidgetPoint(c, r, own(CORNER_MIN_OFFSET_PX)),
          drag: { kind: "polygonCorner", index: i },
          shape: "round",
          cursor: "default",
        });
      });
    }
  }
  if (cornersOnly) {
    // Path-edit mode: the corner widgets above only.
  } else if (s.kind === "polygon" && s.shape) {
    const circle = circleBoxOf(s.bounds, s.shape);
    widgets.push({
      id: "sides",
      at: sidesWidgetPoint(s.bounds, own(SIDES_OFFSET_PX)),
      drag: { kind: "sides" },
      shape: "diamond",
      cursor: "ns-resize",
    });
    // The first inner point (where it is, or would be at inset 0).
    const n = Math.round(s.shape.sides);
    const t = -Math.PI / 2 + Math.PI / n;
    const r = 1 - s.shape.starInset / 100;
    const [top, left, bottom, right] = circle;
    widgets.push({
      id: "inset",
      at: [
        (left + right) / 2 + ((right - left) / 2) * r * Math.cos(t),
        (top + bottom) / 2 + ((bottom - top) / 2) * r * Math.sin(t),
      ],
      drag: { kind: "inset" },
      shape: "round",
      cursor: "move",
    });
  } else if (s.kind === "oval" && s.pie) {
    widgets.push({
      id: "pie-start",
      at: ellipsePoint(s.bounds, s.pie.start),
      drag: { kind: "pieStart" },
      shape: "round",
      cursor: "move",
    });
    widgets.push({
      id: "pie-end",
      at: ellipsePoint(s.bounds, s.pie.end),
      drag: { kind: "pieEnd" },
      shape: "round",
      cursor: "move",
    });
  }

  const onDown = (drag: DragKind) => (e: ReactPointerEvent<SVGElement>) => {
    if (e.button !== 0) return;
    // Win the pointer before the canvas starts a move or a marquee.
    e.preventDefault();
    e.stopPropagation();
    const group = (e.currentTarget as SVGElement).closest(
      "g[data-live-shape-handles]",
    ) as SVGGraphicsElement | null;
    const svg = (e.currentTarget as SVGElement).ownerSVGElement;
    // Client px → the page's own pt (through the group's screen matrix,
    // which carries the camera and any view rotation).
    const toPagePoint = (cx: number, cy: number): Pt => {
      const ctm = group?.getScreenCTM?.();
      if (ctm) {
        const inv = ctm.inverse();
        return [
          inv.a * cx + inv.c * cy + inv.e,
          inv.b * cx + inv.d * cy + inv.f,
        ];
      }
      const box = svg?.getBoundingClientRect();
      return [
        (cx - (box?.left ?? 0) - props.camera.tx) / scale - pr.x,
        (cy - (box?.top ?? 0) - props.camera.ty) / scale - pr.y,
      ];
    };
    const toInner = (ev: { clientX: number; clientY: number }): Pt =>
      inverseAffine(s.transform, toPagePoint(ev.clientX, ev.clientY));
    const start = toPagePoint(e.clientX, e.clientY);
    const alt = e.altKey;
    let moved = false;
    let last: Mutation | null = null;

    const update = (ev: PointerEvent) => {
      const p = toInner(ev);
      const page = toPagePoint(ev.clientX, ev.clientY);
      const dyScreen = (page[1] - start[1]) * scale;
      if (Math.hypot(page[0] - start[0], page[1] - start[1]) * scale > 2) {
        moved = true;
      }
      if (!moved) return;
      const shift = ev.shiftKey;
      switch (drag.kind) {
        case "preset": {
          last = presetHandleMutation(s, drag.index, p);
          setPreview({ drag, p: { at: p } });
          break;
        }
        case "corner": {
          const r = cornerRadiusAt(s.bounds, drag.index, p);
          last = cornerRadiusMutation(s, drag.index, r, shift);
          setPreview({
            drag,
            p: {
              at: cornerWidgetPoint(
                s.bounds,
                drag.index,
                r,
                own(CORNER_MIN_OFFSET_PX),
              ),
              label: `${formatUpTo(r, 1)} pt`,
            },
          });
          break;
        }
        case "polygonCorner": {
          const c = s.polygonCorners!.corners[drag.index]!;
          const r = polygonRadiusFromDrag(c, p);
          last = polygonCornerMutation(s, r);
          const [a, v, b] = polygonCornerPreview(c, r);
          setPreview({
            drag,
            p: {
              d: `M${a![0]} ${a![1]} L${v![0]} ${v![1]} L${b![0]} ${b![1]}`,
              at: polygonCornerWidgetPoint(c, r, own(CORNER_MIN_OFFSET_PX)),
              label: `${formatUpTo(r, 1)} pt`,
            },
          });
          break;
        }
        case "sides": {
          const shape = s.shape!;
          const sides = sidesFromDrag(shape.sides, dyScreen / scale, scale);
          last = setOp(s.id, "frameShapeSides", len(sides));
          const next = { sides, starInset: shape.starInset };
          setPreview({
            drag,
            p: {
              d: polygonPath(
                polygonInCircle(circleBoxOf(s.bounds, shape), next),
              ),
              label: String(sides),
            },
          });
          break;
        }
        case "inset": {
          const shape = s.shape!;
          const circle = circleBoxOf(s.bounds, shape);
          const inset = starInsetAt(circle, p);
          last = setOp(s.id, "frameShapeStarInset", len(inset));
          const next = { sides: shape.sides, starInset: inset };
          setPreview({
            drag,
            p: {
              d: polygonPath(polygonInCircle(circle, next)),
              label: `${inset} %`,
            },
          });
          break;
        }
        case "pieStart":
        case "pieEnd": {
          let a = ellipseAngleAt(s.bounds, p);
          if (shift) a = Math.round(a / 15) * 15;
          const pie = s.pie!;
          const startA =
            drag.kind === "pieStart" ? normalizeStart(a) : pie.start;
          const endA =
            drag.kind === "pieEnd" ? normalizeEnd(a === 0 ? 360 : a) : pie.end;
          last = setOp(
            s.id,
            drag.kind === "pieStart"
              ? "frameShapePieStart"
              : "frameShapePieEnd",
            len(drag.kind === "pieStart" ? startA : endA),
          );
          setPreview({
            drag,
            p: {
              d: pieOutlinePath(s.bounds, startA, endA),
              at: ellipsePoint(s.bounds, a),
              label: `${formatUpTo(a, 1)}°`,
            },
          });
          break;
        }
      }
    };
    const finish = (commit: boolean) => {
      setPreview(null);
      if (commit && last) {
        void model.commit(last);
      } else if (commit && !moved && alt && drag.kind === "corner") {
        void model.commit(cornerCycleMutation(s, drag.index));
      } else if (commit && !moved && alt && drag.kind === "polygonCorner") {
        void model.commit(polygonCornerCycleMutation(s));
      } else {
        model.cancelDrag();
      }
    };
    if (startDrag(e, { kind: `shape-${drag.kind}`, move: update, end: finish }))
      model.beginDrag();
  };

  const m = s.transform;
  const matrix = m
    ? `matrix(${m[0]} ${m[1]} ${m[2]} ${m[3]} ${m[4]} ${m[5]})`
    : undefined;
  const inv = 1 / scale;
  return (
    <g
      data-live-shape-handles=""
      data-live-shape-kind={s.kind}
      data-count={widgets.length}
      transform={`translate(${pr.x} ${pr.y})`}
    >
      {preview?.p.d ? (
        <path
          d={preview.p.d}
          transform={matrix}
          fill="none"
          stroke="var(--overlay-selection, #1a73e8)"
          strokeWidth={1}
          strokeDasharray="4 3"
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
          data-live-shape-preview=""
        />
      ) : null}
      {widgets.map((w) => {
        const dragged =
          preview && JSON.stringify(preview.drag) === JSON.stringify(w.drag);
        const [x, y] = toPage(dragged && preview.p.at ? preview.p.at : w.at);
        const r = WIDGET_PX / 2;
        return (
          <g
            key={w.id}
            transform={`translate(${x} ${y}) scale(${inv})`}
            data-live-handle={w.id}
          >
            <circle
              r={HIT_PX / 2}
              fill="transparent"
              style={{ cursor: w.cursor, pointerEvents: "all" }}
              onPointerDown={onDown(w.drag)}
            />
            {w.shape === "preset" ? (
              <path
                d={`M0 ${-r - 1} L${r + 1} 0 L0 ${r + 1} L${-r - 1} 0 Z`}
                fill="#f5c400"
                stroke="#5c4a00"
                strokeWidth={1}
                pointerEvents="none"
                data-preset-handle=""
              />
            ) : w.shape === "diamond" ? (
              <path
                d={`M0 ${-r - 1} L${r + 1} 0 L0 ${r + 1} L${-r - 1} 0 Z`}
                fill="white"
                stroke="var(--overlay-selection, #1a73e8)"
                strokeWidth={1}
                pointerEvents="none"
              />
            ) : (
              <circle
                r={r}
                fill={dragged ? "var(--overlay-selection, #1a73e8)" : "white"}
                stroke="var(--overlay-selection, #1a73e8)"
                strokeWidth={1}
                pointerEvents="none"
              />
            )}
            {dragged && preview.p.label ? (
              <text
                x={10}
                y={-8}
                fontSize={11}
                fill="var(--overlay-selection, #1a73e8)"
                pointerEvents="none"
                data-live-shape-label=""
              >
                {preview.p.label}
              </text>
            ) : null}
          </g>
        );
      })}
    </g>
  );
}

/** The live-shape widgets (editor ADR 310): above the resize handles, so
 *  a corner widget near a resize square wins inside the shape. */
export const liveShapeHandlesContribution: OverlayContribution = {
  id: LIVE_SHAPE_OVERLAY_ID,
  render: LiveShapeHandlesRender,
  z: 320,
};
