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

// The Pathfinder's Combine tab (Direct Layout 18.19, paged.draw ADR 370):
// the selected paths, front to back by their real stacking order, with the
// front path's name and fill; four primary results shown on the actual
// shapes; and the other operations as a gallery below.
//
// A primary result is chosen first: the engine's dry run of the very write
// (`client.preview`, engine ADR 1310) is drawn on the canvas and read back
// into the panel (what stays, what goes, the shape that results), and the
// panel names the surviving style. Every result keeps the FRONT path: it
// holds the result in its own paint, so Subtract is front − back. A change
// of the stacking order runs the preview again; Apply sends the write (one
// undo step), Cancel takes the preview away and changes nothing.

import { useEffect, useState } from "react";

import {
  onDocumentChange,
  type ElementId,
  type PathfinderKind,
  type PreviewReport,
} from "@paged-media/client";
import { StatusLine } from "@paged-media/panel-kit";
import {
  Icon,
  itemKey,
  useCanvasClient,
  useOptionalOverlaySignals,
  useSelection,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";

import {
  paintOrder,
  regionVerbMutation,
  runRegionVerb,
  runShapeMode,
  shapeModeMutation,
  topToBottom,
  type PathfinderRegionVerb,
} from "../../commands/pathfinder-commands";
import {
  operandPreview,
  resultPreview,
  specialRole,
  type OperandBox,
  type PathfinderOp,
} from "./pathfinder-preview";

const M = defineMessages("app.pathfinderCombine", {
  front: "Front",
  back: "Back",
  behind: "Behind",
  noFill: "no fill",
  result: "Result",
  union: "Union",
  unionWhat: "Both shapes",
  subtract: "Subtract",
  subtractWhat: "Front − back",
  intersect: "Intersect",
  intersectWhat: "Overlap",
  exclude: "Exclude",
  excludeWhat: "Outer areas",
  keeps: "Keeps the front path’s {fill} fill.",
  keepsNoFill: "Keeps the front path’s style; it has no fill.",
  more: "More operations",
  moreWhat: "Divide, trim…",
  cancel: "Cancel",
  selectTwo: "Select 2 or more frames to combine.",
  noPreview: "No preview: {reason}. The button applies on click.",
  galleryHint:
    "{count, plural, one {# object} other {# objects}} · point at an operation to preview it on the canvas; a click applies it as one undo step.",
  divide: "Divide",
  divideHint: "Every overlapping area becomes its own object (Divide)",
  trim: "Trim",
  trimHint: "Clip each object to the part nothing above it covers (Trim)",
  merge: "Merge",
  mergeHint: "Trim, then combine objects that share a fill (Merge)",
  crop: "Crop",
  cropHint: "Keep only what falls inside the frontmost object (Crop)",
  outline: "Outline",
  outlineHint: "Turn fills into stroked lines along every edge (Outline)",
  minusBack: "Minus back",
  minusBackHint: "The frontmost object minus everything behind it (Minus back)",
  roleResult: "Keeps the result",
  roleKept: "Kept",
  roleCutter: "Cuts the others",
});

/** The overlay layer the preview is drawn on. */
const PREVIEW_LAYER = "paged.pathfinder.operands";

const RESULTS: { kind: PathfinderKind; label: string; what: string }[] = [
  { kind: "union", label: M.union, what: M.unionWhat },
  { kind: "subtract", label: M.subtract, what: M.subtractWhat },
  { kind: "intersect", label: M.intersect, what: M.intersectWhat },
  { kind: "exclude", label: M.exclude, what: M.excludeWhat },
];

const GALLERY: {
  verb: PathfinderRegionVerb;
  icon: string;
  label: string;
  hint: string;
}[] = [
  {
    verb: "pathfinderDivide",
    icon: "ui-grid",
    label: M.divide,
    hint: M.divideHint,
  },
  {
    verb: "pathfinderTrim",
    icon: "tool-scissors",
    label: M.trim,
    hint: M.trimHint,
  },
  {
    verb: "pathfinderMerge",
    icon: "ui-component",
    label: M.merge,
    hint: M.mergeHint,
  },
  {
    verb: "pathfinderCrop",
    icon: "tool-crop",
    label: M.crop,
    hint: M.cropHint,
  },
  {
    verb: "pathfinderOutline",
    icon: "panel-outline",
    label: M.outline,
    hint: M.outlineHint,
  },
  {
    verb: "pathfinderMinusBack",
    icon: "tool-marquee-rect",
    label: M.minusBack,
    hint: M.minusBackHint,
  },
];

const TILE_CLASS =
  "flex flex-col items-center gap-[5px] rounded-[7px] border border-input " +
  "bg-background px-1 py-[9px] hover:bg-muted/60 disabled:opacity-50";

/** One operand: front first. */
interface Operand {
  id: ElementId;
  name: string | null;
  /** Its fill's swatch name, or null with none. */
  fill: string | null;
}

/** A fill's swatch name: the swatch's own name by its id, else the id
 *  without its kind (`Color/Paper` → Paper); null with no fill. */
function swatchName(
  raw: unknown,
  names: ReadonlyMap<string, string>,
): string | null {
  let v = raw;
  // A read answers `{kind, value}`; a value may be `{type, value}`.
  for (let i = 0; i < 2 && v && typeof v === "object" && "value" in v; i++)
    v = (v as { value: unknown }).value;
  if (typeof v !== "string" || v === "" || /\/None$|^None$/.test(v))
    return null;
  return names.get(v) ?? v.replace(/^[A-Za-z]+\//, "");
}

/** What the panel reads back from a preview: the path kept, the paths
 *  consumed and the kept path's resulting box. */
interface PreviewSummary {
  /** The result and the operand order it was made for. */
  op?: PathfinderOp;
  order?: string;
  kept: string;
  removed: string[];
  /** `[top, left, bottom, right]` of the result, page-local pt, rounded. */
  bounds: number[] | null;
  refused: string | null;
}

function summary(
  report: PreviewReport | null,
  kept: ElementId,
): PreviewSummary {
  const g = report?.geometry.find((x) => itemKey(x.id) === itemKey(kept));
  return {
    kept: itemKey(kept),
    removed: (report?.removed ?? []).map(itemKey),
    bounds: g?.bounds ? g.bounds.map((v) => Math.round(v)) : null,
    refused: report?.applied ? null : (report?.refused ?? "—"),
  };
}

/** The Combine tab over the selection. */
export function PathfinderCombine() {
  const strings = useStrings();
  const client = useCanvasClient();
  const signals = useOptionalOverlaySignals();
  const { elementSelection, setElementSelection } = useSelection();
  const enabled = elementSelection.length >= 2;
  const [operands, setOperands] = useState<readonly Operand[]>([]);
  const [chosen, setChosen] = useState<PathfinderKind | null>(null);
  /** The gallery operation pointed at (hover or focus), previewed in
   *  place of the chosen result while it is. */
  const [pointing, setPointing] = useState<PathfinderRegionVerb | null>(null);
  const [shown, setShown] = useState<PreviewSummary | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [noPreview, setNoPreview] = useState<{
    op: PathfinderOp;
    reason: string | null;
  } | null>(null);
  const [revision, setRevision] = useState(0);

  // Any change of the document (the stacking order among it) is read again.
  useEffect(
    () => onDocumentChange(client, () => setRevision((r) => r + 1)),
    [client],
  );

  // The operands, front to back, with their names and fills.
  const selectionKey = JSON.stringify(elementSelection);
  useEffect(() => {
    const ids = JSON.parse(selectionKey) as ElementId[];
    if (ids.length < 2) return;
    let live = true;
    void (async () => {
      const tree = await client.sceneTree().catch(() => []);
      const ordered = topToBottom(ids, paintOrder(tree));
      const props = await Promise.all(
        ordered.map((id) => client.elementProperties(id).catch(() => null)),
      );
      const swatches = (await client
        .collection("swatches")
        .catch(() => [])) as Array<{ selfId?: string; name?: string | null }>;
      const swatchNames = new Map(
        swatches.flatMap((w) =>
          w.selfId && w.name ? [[w.selfId, w.name]] : [],
        ),
      );
      if (!live) return;
      setOperands(
        ordered.map((id, i) => {
          const entry = (path: string) =>
            props[i]?.entries.find((e) => (e.path as string) === path)?.value;
          const name = entry("itemName") as { value?: unknown } | undefined;
          return {
            id,
            name:
              typeof name?.value === "string" && name.value !== ""
                ? name.value
                : null,
            fill: swatchName(entry("frameFillColor"), swatchNames),
          };
        }),
      );
    })();
    return () => {
      live = false;
    };
  }, [client, selectionKey, revision]);

  // Operands of an earlier selection are not shown for a smaller one.
  const listed = enabled ? operands : [];
  const ordered = listed.map((o) => o.id);
  const orderKey = JSON.stringify(ordered);

  // The operation in view: the one pointed at, else the chosen result.
  const op: PathfinderOp | null = enabled ? (pointing ?? chosen) : null;
  const resultLabel = strings.t(M.result);
  const roleLabels = {
    result: strings.t(M.roleResult),
    kept: strings.t(M.roleKept),
    cutter: strings.t(M.roleCutter),
  };
  const roleKey = JSON.stringify(roleLabels);
  const setLayer = signals?.setOverlayLayer;
  const removeLayer = signals?.removeOverlayLayer;

  // Draw what `op` makes over the operands (front first): the engine's dry
  // run of the very write, or, where it refuses, which object plays which
  // part. Run again whenever the operands, their order or the document
  // change, so a reversed stacking order changes the preview at once.
  useEffect(() => {
    const ids = JSON.parse(orderKey) as ElementId[];
    if (!op || ids.length < 2) {
      removeLayer?.(PREVIEW_LAYER);
      return;
    }
    const roles = JSON.parse(roleKey) as typeof roleLabels;
    let live = true;
    void (async () => {
      const geometry = await client.elementGeometry(ids).catch(() => []);
      const boxes: OperandBox[] = ids.flatMap((id) => {
        const g = geometry.find((x) => itemKey(x.id) === itemKey(id));
        return g?.pageId && g.bounds
          ? [{ id, pageId: g.pageId, bounds: g.bounds }]
          : [];
      });
      const isMode =
        op === "union" ||
        op === "intersect" ||
        op === "subtract" ||
        op === "exclude";
      const mutation = isMode
        ? shapeModeMutation(ids, op)
        : regionVerbMutation(ids, op);
      const report = mutation
        ? await client.preview({ mutation, items: ids }).catch(() => null)
        : null;
      if (!live) return;
      if (isMode)
        setShown({ ...summary(report, ids[0]!), op, order: orderKey });
      if (report?.applied) {
        setNoPreview(null);
        setLayer?.(
          PREVIEW_LAYER,
          resultPreview(report, boxes, resultLabel) as never,
        );
        return;
      }
      setNoPreview({ op, reason: report?.refused ?? null });
      const role = specialRole(op)?.role ?? null;
      setLayer?.(
        PREVIEW_LAYER,
        operandPreview(
          op,
          boxes,
          ids[0] ?? null,
          role ? roles[role] : null,
        ) as never,
      );
    })();
    return () => {
      live = false;
    };
  }, [
    op,
    orderKey,
    revision,
    client,
    setLayer,
    removeLayer,
    resultLabel,
    roleKey,
  ]);

  // The preview goes with the panel. The remover is stable; the signals
  // object itself changes with every overlay update.
  useEffect(
    () => () => {
      removeLayer?.(PREVIEW_LAYER);
    },
    [removeLayer],
  );

  // A click acts on the live selection, not on the operand list: the list
  // is read back asynchronously (names and fills of every operand), so
  // just after a selection changes it is still empty or still the earlier
  // selection's. The runs order the selection by real stacking themselves.
  const deps = {
    client,
    getSelection: () => elementSelection as ElementId[],
    setSelection: async (ids: ElementId[]) => {
      const applied = await client.setElementSelection(ids, "replace");
      setElementSelection(applied);
    },
  };

  const cancel = () => setChosen(null);
  const apply = async () => {
    if (!chosen) return;
    const label = strings.t(RESULTS.find((r) => r.kind === chosen)!.label);
    setChosen(null);
    setStatus(null);
    setStatus(await runShapeMode(deps, chosen, label));
  };
  const runRegion = async (verb: PathfinderRegionVerb, label: string) => {
    if (!enabled) return;
    setStatus(null);
    setStatus(await runRegionVerb(deps, verb, label));
  };

  const front = listed[0] ?? null;
  const fill = front?.fill ?? null;
  const chosenDef = RESULTS.find((r) => r.kind === chosen) ?? null;

  return (
    <div className="flex flex-col gap-2" data-pathfinder-combine="">
      {enabled ? (
        <ol
          className="m-0 p-0 flex flex-col gap-[3px] text-xs"
          style={{ listStyle: "none" }}
          data-pathfinder-operands=""
        >
          {listed.map((o, i) => {
            const role =
              i === 0 ? "front" : i === listed.length - 1 ? "back" : "behind";
            return (
              <li
                key={itemKey(o.id)}
                data-pathfinder-operand={role}
                data-pathfinder-operand-id={itemKey(o.id)}
                className="flex gap-2"
              >
                <span className="font-semibold" style={{ minWidth: 42 }}>
                  {strings.t(
                    role === "front"
                      ? M.front
                      : role === "back"
                        ? M.back
                        : M.behind,
                  )}
                </span>
                <span>{o.name ?? itemKey(o.id).split(":")[0]}</span>
                <span className="text-muted-foreground">
                  {o.fill ?? strings.t(M.noFill)}
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="text-xs text-muted-foreground" data-pathfinder-hint>
          {strings.t(M.selectTwo)}
        </div>
      )}
      <div className="pg-label">{strings.t(M.result)}</div>
      <div
        className="grid grid-cols-2 gap-[6px]"
        role="radiogroup"
        aria-label={strings.t(M.result)}
      >
        {RESULTS.map((r) => (
          <button
            type="button"
            key={r.kind}
            role="radio"
            aria-checked={chosen === r.kind}
            data-pathfinder-kind={r.kind}
            data-previews-result=""
            disabled={!enabled}
            className={TILE_CLASS}
            style={
              chosen === r.kind
                ? {
                    borderColor: "var(--pg-focus)",
                    background: "var(--pg-selected-ref)",
                  }
                : undefined
            }
            onClick={() => setChosen(chosen === r.kind ? null : r.kind)}
          >
            <span className="text-[11px] font-semibold">
              {strings.t(r.label)}
            </span>
            <span className="text-[10px] text-muted-foreground">
              {strings.t(r.what)}
            </span>
          </button>
        ))}
      </div>
      {chosen && front ? (
        <div
          className="text-xs"
          data-pathfinder-survivor={front.fill ?? ""}
          style={{ lineHeight: 1.5 }}
        >
          {fill ? strings.t(M.keeps, { fill }) : strings.t(M.keepsNoFill)}
        </div>
      ) : null}
      {chosen && shown?.op === chosen && shown.order === orderKey ? (
        <div
          hidden
          data-pathfinder-preview={chosen}
          data-pathfinder-kept={shown.kept}
          data-pathfinder-removed={shown.removed.join(" ")}
          data-pathfinder-shape={JSON.stringify(shown.bounds)}
          data-pathfinder-refused={shown.refused ?? undefined}
        />
      ) : null}
      {noPreview !== null && noPreview.op === op ? (
        <div
          className="text-xs text-muted-foreground"
          data-pathfinder-no-preview
          data-applies-on-click=""
        >
          {strings.t(M.noPreview, { reason: noPreview.reason ?? "—" })}
        </div>
      ) : null}
      <div className="flex gap-2 justify-end">
        <button
          type="button"
          className="text-xs border border-input rounded px-2 py-1 disabled:opacity-50"
          data-pathfinder-cancel=""
          disabled={!chosen}
          onClick={cancel}
        >
          {strings.t(M.cancel)}
        </button>
        <button
          type="button"
          className="text-xs border border-input rounded px-2 py-1 disabled:opacity-50"
          data-pathfinder-apply={chosen ?? ""}
          disabled={!chosen || !enabled}
          style={
            chosen
              ? {
                  background: "var(--pg-focus)",
                  color: "var(--pg-tool-active-fg)",
                  borderColor: "var(--pg-focus)",
                }
              : undefined
          }
          onClick={() => void apply()}
        >
          {strings.t(chosenDef?.label ?? M.subtract)}
        </button>
      </div>
      <StatusLine tone="warn" attr="data-pathfinder-error">
        {status}
      </StatusLine>
      <div className="pg-label pt-1 border-t border-input">
        {strings.t(M.more)}{" "}
        <span className="text-muted-foreground normal-case">
          · {strings.t(M.moreWhat)}
        </span>
      </div>
      <div
        className="grid grid-cols-3 gap-[6px]"
        role="group"
        aria-label={strings.t(M.more)}
        data-pathfinder-gallery=""
      >
        {GALLERY.map((btn) => (
          <button
            type="button"
            key={btn.verb}
            data-pathfinder-verb={btn.verb}
            data-previews-result=""
            disabled={!enabled}
            title={strings.t(btn.hint)}
            className={TILE_CLASS}
            onPointerEnter={() => setPointing(btn.verb)}
            onPointerLeave={() => setPointing(null)}
            onFocus={() => setPointing(btn.verb)}
            onBlur={() => setPointing(null)}
            onClick={() => {
              setPointing(null);
              setChosen(null);
              void runRegion(btn.verb, strings.t(btn.label));
            }}
          >
            <Icon
              name={btn.icon}
              size={17}
              style={{ color: "var(--pg-muted-fg)" }}
            />
            <span className="text-[9.5px]" style={{ color: "var(--pg-fg)" }}>
              {strings.t(btn.label)}
            </span>
          </button>
        ))}
      </div>
      {enabled ? (
        <div className="text-xs text-muted-foreground" data-pathfinder-applies>
          {strings.t(M.galleryHint, { count: elementSelection.length })}
        </div>
      ) : null}
    </div>
  );
}
