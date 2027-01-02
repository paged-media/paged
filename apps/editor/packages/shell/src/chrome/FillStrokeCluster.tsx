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

import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import { t, useStrings } from "@paged-media/strings";

import type {
  GradientSummary,
  SwatchSummary,
  Value,
} from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";
import { newObjectPaint, rgbToHex } from "@paged-media/helpers";

import { Icon } from "../icons";
import { useCanvasClient } from "../state/canvas-client-context";
import { rampCss, type RampStop } from "../color/GradientRamp";
import { sendAsOne, useBindings } from "../catalog/binding-hook";
import { useRegistries } from "../state/registries-context";
import { useRegistryView } from "../state/live";
import { useChromeRegions } from "../state/chrome-regions";
import { useSessionRole } from "../state/session-role";
import { VIEW_TOOL_IDS } from "../state/tool-context";
import {
  useFormattingAffects,
  type FillStrokeWell,
} from "../state/formatting-affects-context";
import { contentSelectionInactive } from "../state/commands/tool-commands";
import { IconButton, LoadFailed } from "@paged-media/panel-kit";
import { FILL_STROKE } from "./messages";
import { flyoutPlacement } from "./rail/RailTooltip";
import { SLOT } from "./rail/styles";
import { usePortalContainer } from "../state/editor-root";
import { useCollectionRead } from "../catalog/use-collection";
import { useEscapeHandler } from "../interaction/escape-arbiter";
import { SwatchChooser } from "../color/swatch-chooser";
import { COLOR } from "../color/messages";
import {
  NO_PAINT,
  useNormalGraphicsFramePaint,
} from "../color/new-object-paint";

// Concept 1 (T3) — the fill/stroke/apply foot cluster. NOT a tool: a
// small composition over Concept 2's colour model. The wells read +
// write `frameFillColor` / `frameStrokeColor` through the SAME path
// the Color / Swatches panels use (`useBindings` → `setElementProperty`),
// so there is zero bespoke colour code here.
//
// Editor-ops (protocol v24) — the two formerly blocked-on-core seams
// are live:
//   - with NOTHING selected the wells show what the next drawn shape
//     wears (`color/new-object-paint.ts`): the DOCUMENT defaults
//     (`setDocumentDefaults`, whole-triple, one undo step; new shapes
//     pick them up engine-side), and for one the document does not name,
//     the drawing tools' paint. They are written only once New object
//     default is chosen (Direct Layout ch32 "No target": creating
//     defaults is an explicit scope, as in the Swatches' destination
//     line); until then nothing is written and the cluster says why. The
//     choice lapses as soon as something is selected again;
//   - `[gradient]` applies the last-used (else the document's first)
//     `Gradient/<id>` ref through the SAME colorRef path a swatch
//     takes (IDML's FillColor accepts either).

const NONE: Value = { type: "colorRef", value: null };

/** The document-default triple, mirrored from `documentMeta`. */
interface DocDefaults {
  fill: string | null;
  stroke: string | null;
  weight: number | null;
}

function colorRef(id: string | null): Value {
  return { type: "colorRef", value: id };
}

function unwrapColorRef(v: Value | null): string | null {
  if (!v || v.type !== "colorRef") return null;
  return (v.value as string | null) ?? null;
}

/** A color a module mixes itself (a picture's foreground), as the wells
 *  draw it; null for a swatch. */
function mixedHex(v: Value | null): string | null {
  if (v?.type !== "swatchColor") return null;
  const { space, value } = v.value as {
    space: string;
    value: readonly number[];
  };
  return space.toUpperCase() === "RGB" && value.length === 3
    ? rgbToHex(value)
    : null;
}

/**
 * The wells at the foot of the tool rail. They colour what the rail's
 * tools select and make (the selection, or the defaults of what is drawn
 * next), so they follow the profile's rail, not the session's role: a rail
 * that offers only the tools you look with (a viewer's Hand and Zoom) has
 * nothing for them to colour, even when a host lets the session write (the
 * docs' scripting lab), and they are not drawn (editor ADR 274, amendment
 * of 2026-11-18). The rail is told, so it rules off no empty foot.
 */
export function useRailFillStrokeShown(): boolean {
  const registries = useRegistries();
  const tools = useRegistryView(registries.tools);
  const features = useRegistryView(registries.features);
  const chrome = useChromeRegions();
  const makes = tools
    .list()
    .some(
      (t) =>
        !VIEW_TOOL_IDS.includes(t.id) &&
        chrome.offersTool(t.id) &&
        features.allows("tool", t.id),
    );
  // Who may fill a template's fields or look at it paints nothing.
  const role = useSessionRole();
  const paints = role !== "filler" && role !== "viewer";
  return makes && paints && features.allows("chrome", "fill-stroke");
}

/** `compact` (the Direct Layout rail, the brief's §03): the two wells
 *  overlap with the swap at their corner, and the rest stands in the
 *  picker either opens. */
export function FillStrokeCluster({ compact = false }: { compact?: boolean }) {
  const portalContainer = usePortalContainer();
  const strings = useStrings();
  const { activeWell, setActiveWell, affects, toggleAffects } =
    useFormattingAffects();
  const affectsTarget =
    affects === "text"
      ? strings.t(FILL_STROKE.affectsText)
      : strings.t(FILL_STROKE.affectsContainer);

  // Fill path follows the J toggle (container frame vs. the text
  // inside it); stroke stays frame-level (text stroke isn't a path).
  // eslint-disable-next-line no-restricted-syntax -- handed to a hook that compares it (ADR 229)
  const fillBinding = useMemo(
    () =>
      affects === "text"
        ? {
            value: {
              kind: "selectionProperty" as const,
              scope: "content" as const,
              path: "characterFillColor" as const,
            },
          }
        : {
            value: {
              kind: "selectionProperty" as const,
              scope: "element" as const,
              path: "frameFillColor" as const,
            },
          },
    [affects],
  );
  // eslint-disable-next-line no-restricted-syntax -- handed to a hook that compares it (ADR 229)
  const strokeBinding = useMemo(
    () => ({
      value: {
        kind: "selectionProperty" as const,
        scope: "element" as const,
        path: "frameStrokeColor" as const,
      },
    }),
    [],
  );

  const fill = useBindings(fillBinding).value;
  const stroke = useBindings(strokeBinding).value;
  // Nothing to colour: the defaults are written only when chosen, and the
  // choice lapses with a new selection (set while rendering, React's
  // "storing information from previous renders").
  const noTarget = !fill.onCommit && !stroke.onCommit;
  const [editDefaults, setEditDefaults] = useState(false);
  const [sawNoTarget, setSawNoTarget] = useState(noTarget);
  if (sawNoTarget !== noTarget) {
    setSawNoTarget(noTarget);
    if (!noTarget) setEditDefaults(false);
  }

  // Editor-ops — document defaults (protocol v24). Loaded from
  // `documentMeta`, refreshed on every change of the document (the
  // `setDocumentDefaults` write itself replies `mutationApplied`).
  const client = useCanvasClient();
  const [docDefaults, setDocDefaults] = useState<DocDefaults | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      void client
        .documentMeta()
        .then((m) => {
          if (cancelled) return;
          setDocDefaults({
            fill: m.defaultFillColor ?? null,
            stroke: m.defaultStrokeColor ?? null,
            weight: m.defaultStrokeWeight ?? null,
          });
        })
        .catch(() => {});
    load();
    const off = onDocumentChange(client, load);
    return () => {
      cancelled = true;
      off();
    };
  }, [client]);

  // What the next drawn shape wears: the wells' face without a target.
  const framePaint = useNormalGraphicsFramePaint();
  const nextPaint =
    docDefaults &&
    newObjectPaint(
      {
        defaultFillColor: docDefaults.fill,
        defaultStrokeColor: docDefaults.stroke,
        defaultStrokeWeight: docDefaults.weight,
      },
      framePaint,
    );

  const writeDefault = (well: FillStrokeWell, ref: string | null) => {
    if (!editDefaults) return;
    const d = docDefaults ?? { fill: null, stroke: null, weight: null };
    const next: DocDefaults = { ...d, [well]: ref ?? NO_PAINT };
    setDocDefaults(next); // optimistic; the subscriber re-loads
    void client
      .mutate({
        op: "setDocumentDefaults",
        args: {
          fillColor: next.fill,
          strokeColor: next.stroke,
          strokeWeight: next.weight,
        },
      })
      .catch(() => {});
  };

  // Selection-backed value when a commit path exists; the next object's
  // paint otherwise (the wells are never inert).
  const fillRef = fill.onCommit
    ? unwrapColorRef(fill.value)
    : (nextPaint?.fill ?? null);
  const strokeRef = stroke.onCommit
    ? unwrapColorRef(stroke.value)
    : (nextPaint?.stroke ?? null);
  const fillMixed = mixedHex(fill.value);
  const strokeMixed = mixedHex(stroke.value);
  const fillHex = useColorHex(fillRef) ?? fillMixed;
  const strokeHex = useColorHex(strokeRef) ?? strokeMixed;

  // Remember the last solid colour / gradient applied, for the
  // `[colour]` / `[gradient]` buttons.
  // The gradient is state: the [gradient] chip renders its stops.
  const lastSolid = useRef<string | null>(null);
  const [lastGradient, setLastGradient] = useState<string | null>(null);
  if (fillRef?.startsWith("Gradient/") && fillRef !== lastGradient) {
    setLastGradient(fillRef);
  }
  useEffect(() => {
    if (fillRef && !fillRef.startsWith("Gradient/"))
      lastSolid.current = fillRef;
  }, [fillRef]);

  // Editor-ops — the gradient list backs the `[gradient]` button
  // (apply target fallback + enablement).
  const [gradients, setGradients] = useState<GradientSummary[]>([]);
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      void client
        .collection<GradientSummary>("gradients")
        .then((list) => {
          if (!cancelled) setGradients([...list]);
        })
        .catch(() => {});
    load();
    const off = onDocumentChange(client, load);
    return () => {
      cancelled = true;
      off();
    };
  }, [client]);

  // Concept 2 — faithful chip: the [gradient] button paints the
  // ACTUAL stops of its apply target (protocol 25's gradientDetail)
  // instead of a generic two-tone face.
  const [chipStops, setChipStops] = useState<RampStop[] | null>(null);
  const chipTarget = lastGradient ?? gradients[0]?.selfId ?? null;
  // No target, no stops (set while rendering: the effect below only
  // loads).
  if (!chipTarget && chipStops !== null) setChipStops(null);
  useEffect(() => {
    if (!chipTarget) return;
    let cancelled = false;
    void client
      .gradientDetail(chipTarget)
      .then((d) => {
        if (cancelled) return;
        setChipStops(
          d?.stops.map((s) => ({
            stopColorRef: s.stopColorRef,
            resolvedRgbHex: s.resolvedRgbHex,
            locationPct: s.locationPct,
            midpointPct: s.midpointPct ?? null,
          })) ?? null,
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [client, chipTarget, gradients]);

  const active = activeWell === "fill" ? fill : stroke;
  // A well writes the selection when one exists; the document defaults
  // only when New object default is chosen.
  const defaultsOpen = noTarget && editDefaults && docDefaults != null;
  const canApply = active.onCommit != null || defaultsOpen;

  const applyTo = (well: FillStrokeWell, id: string | null) => {
    const binding = well === "fill" ? fill : stroke;
    if (binding.onCommit) binding.onCommit(colorRef(id));
    else writeDefault(well, id);
  };
  const apply = (id: string | null) => applyTo(activeWell, id);

  const applyGradient = () => {
    const id = lastGradient ?? gradients[0]?.selfId ?? null;
    if (id) apply(id);
  };

  // Fill and stroke written together are one undo step (SH-205): both
  // halves go out as one batch when both bindings can plan their writes.
  const commitPair = (
    fillNext: Value | null,
    strokeNext: Value | null,
    label: string,
  ) => {
    if (fill.plan && stroke.plan) {
      sendAsOne(
        client,
        [
          ...(fillNext ? fill.plan(fillNext) : []),
          ...(strokeNext ? stroke.plan(strokeNext) : []),
        ],
        { label },
      );
      return;
    }
    if (fillNext) fill.onCommit?.(fillNext);
    if (strokeNext) stroke.onCommit?.(strokeNext);
  };

  const swap = () => {
    if (fill.onCommit && stroke.onCommit) {
      const fv = fill.value ?? NONE;
      const sv = stroke.value ?? NONE;
      commitPair(sv, fv, strings.t(FILL_STROKE.swap));
      return;
    }
    // No selection — swap the document defaults (single write), once
    // they are the chosen target.
    if (noTarget && editDefaults && docDefaults && nextPaint) {
      const next: DocDefaults = {
        ...docDefaults,
        fill: nextPaint.stroke ?? NO_PAINT,
        stroke: nextPaint.fill ?? NO_PAINT,
      };
      setDocDefaults(next);
      void client
        .mutate({
          op: "setDocumentDefaults",
          args: {
            fillColor: next.fill,
            strokeColor: next.stroke,
            strokeWeight: next.weight,
          },
        })
        .catch(() => {});
    }
  };

  // `D` default pair: no fill, black stroke (leaves stroke untouched
  // when the document has no Black swatch). Resolved lazily so a D
  // press right after document load doesn't race the swatches fetch.
  const blackId = useRef<string | null>(null);
  const resolveBlack = (): Promise<string | null> => {
    if (blackId.current) return Promise.resolve(blackId.current);
    return client.collection<SwatchSummary>("swatches").then(
      (list) => {
        blackId.current =
          list.find((s) => /black/i.test(s.name))?.selfId ?? null;
        return blackId.current;
      },
      // keep null — stroke stays untouched
      () => blackId.current,
    );
  };
  const prefetchBlack = useEffectEvent(() => void resolveBlack());
  useEffect(() => {
    prefetchBlack();
  }, [client]);

  const applyDefault = () => {
    void resolveBlack().then((black) => {
      if (fill.onCommit || stroke.onCommit) {
        commitPair(
          fill.onCommit ? NONE : null,
          black && stroke.onCommit ? colorRef(black) : null,
          strings.t(FILL_STROKE.default),
        );
        return;
      }
      if (!editDefaults) return;
      // No selection — one whole-triple defaults write (two
      // sequential `writeDefault`s would clobber each other's
      // optimistic state).
      const d = docDefaults ?? { fill: null, stroke: null, weight: null };
      const next: DocDefaults = {
        ...d,
        fill: NO_PAINT,
        stroke: black ?? d.stroke,
      };
      setDocDefaults(next);
      void client
        .mutate({
          op: "setDocumentDefaults",
          args: {
            fillColor: next.fill,
            strokeColor: next.stroke,
            strokeWeight: next.weight,
          },
        })
        .catch(() => {});
    });
  };

  // X / D / J chrome keys — registered HERE (not the tool class) so the
  // handlers close over the live bindings; text-suppressed like tool
  // shortcuts. Effect events keep the registered handlers current.
  const onSwap = useEffectEvent(() => swap());
  const onDefault = useEffectEvent(() => applyDefault());
  const onToggleAffects = useEffectEvent(() => toggleAffects());

  const registries = useRegistries();
  useEffect(() => {
    const disposables = [
      registries.commands.register({
        id: "paged.fillStroke.swap",
        title: t(FILL_STROKE.swap),
        category: "Color",
        handler: () => onSwap(),
      }),
      registries.commands.register({
        id: "paged.fillStroke.default",
        title: t(FILL_STROKE.default),
        category: "Color",
        handler: () => onDefault(),
      }),
      registries.commands.register({
        id: "paged.fillStroke.toggleAffects",
        title: t(FILL_STROKE.toggleAffects),
        category: "Color",
        handler: () => onToggleAffects(),
      }),
      registries.keybindings.register({
        key: "x",
        command: "paged.fillStroke.swap",
        when: contentSelectionInactive,
      }),
      registries.keybindings.register({
        key: "d",
        command: "paged.fillStroke.default",
        when: contentSelectionInactive,
      }),
      registries.keybindings.register({
        key: "j",
        command: "paged.fillStroke.toggleAffects",
        when: contentSelectionInactive,
      }),
    ];
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [registries]);

  const [picker, setPicker] = useState<
    ({ left: number } & ReturnType<typeof flyoutPlacement>) | null
  >(null);
  const fillWell = useRef<HTMLButtonElement | null>(null);

  const openPicker = (well: FillStrokeWell) => {
    setActiveWell(well);
    const rect = fillWell.current?.getBoundingClientRect();
    if (rect)
      setPicker({
        left: rect.right + 6,
        ...flyoutPlacement(rect, window.innerHeight),
      });
  };

  // Swap, the default pair, the last colour, gradient and None, and what
  // they colour: on the rail, or in the compact rail's picker.
  const actions = (
    <>
      {/* Swap (X) + default (D). */}
      <IconButton
        label={strings.t(FILL_STROKE.swap)}
        title={strings.t(FILL_STROKE.swapKey)}
        data-fs-swap
        disabled={noTarget && !defaultsOpen}
        onClick={swap}
        style={targetStyle}
      >
        <span style={markStyle}>⇄</span>
      </IconButton>
      <IconButton
        label={strings.t(FILL_STROKE.default)}
        title={strings.t(FILL_STROKE.defaultKey)}
        data-fs-default
        disabled={noTarget && !defaultsOpen}
        onClick={applyDefault}
        style={targetStyle}
      >
        <span style={markStyle}>▣</span>
      </IconButton>

      {/* Apply: [colour] · [gradient (disabled)] · [None]. */}
      <IconButton
        label={strings.t(FILL_STROKE.applyColor)}
        title={strings.t(FILL_STROKE.applyColor)}
        data-fs-apply-color
        disabled={!canApply}
        onClick={() => apply(lastSolid.current)}
        style={targetStyle}
      >
        <span
          style={{
            ...markStyle,
            background: "var(--chrome-menu-text)",
            color: "var(--elevated)",
          }}
        >
          ◼
        </span>
      </IconButton>
      <button
        type="button"
        title={
          gradients.length > 0
            ? strings.t(FILL_STROKE.applyGradient)
            : strings.t(FILL_STROKE.noGradients)
        }
        data-fs-apply-gradient
        disabled={!canApply || gradients.length === 0}
        onClick={applyGradient}
        style={targetStyle}
      >
        <span
          style={{
            ...markStyle,
            ...(gradients.length > 0
              ? {
                  background: chipStops
                    ? rampCss(chipStops)
                    : "linear-gradient(135deg, var(--chrome-slot-active), var(--chrome-divider))",
                }
              : { opacity: 0.4 }),
          }}
        />
      </button>
      <button
        type="button"
        title={strings.t(FILL_STROKE.applyNone)}
        data-fs-apply-none
        disabled={!canApply}
        onClick={() => apply(null)}
        style={targetStyle}
      >
        <NoneGlyph />
      </button>

      {/* J — formatting affects container vs. text. */}
      <IconButton
        label={strings.t(FILL_STROKE.affects, {
          target: affectsTarget,
        })}
        title={strings.t(FILL_STROKE.affectsKey, {
          target: affectsTarget,
        })}
        data-fs-affects={affects}
        onClick={toggleAffects}
        style={targetStyle}
      >
        <span
          style={{
            ...markStyle,
            ...(affects === "text"
              ? {
                  background: "var(--chrome-slot-active)",
                  color: "var(--chrome-icon-active)",
                }
              : {}),
          }}
        >
          {affects === "text" ? "T" : "□"}
        </span>
      </IconButton>
    </>
  );
  const defaultsToggle = noTarget && docDefaults != null && (
    <IconButton
      label={strings.t(COLOR.newObjectDefault)}
      title={strings.t(COLOR.newObjectDefault)}
      aria-pressed={editDefaults}
      data-fs-defaults={editDefaults ? "on" : "off"}
      onClick={() => setEditDefaults(!editDefaults)}
      style={targetStyle}
    >
      <span
        style={{
          ...markStyle,
          ...(editDefaults
            ? {
                background: "var(--pg-selected-ref)",
                color: "var(--pg-selected-ref-fg)",
              }
            : {}),
        }}
      >
        ✦
      </span>
    </IconButton>
  );
  const needsTarget = noTarget && docDefaults != null && !editDefaults;

  const pickerPortal =
    picker &&
    createPortal(
      <>
        <div
          style={{ position: "fixed", inset: 0, zIndex: 50 }}
          onClick={() => setPicker(null)}
          aria-hidden
        />
        <SwatchPicker
          style={{
            ...picker,
            position: "fixed",
            maxHeight: Math.min(
              compact ? COMPACT_PICKER_MAX_HEIGHT : PICKER_MAX_HEIGHT,
              picker.maxHeight,
            ),
            zIndex: 51,
          }}
          onPick={(id) => {
            apply(id);
            setPicker(null);
          }}
          onNone={() => {
            apply(null);
            setPicker(null);
          }}
          onClose={() => setPicker(null)}
        >
          {compact && (
            <>
              <div role="group" style={pickerActionsStyle}>
                {actions}
                {defaultsToggle}
              </div>
              {needsTarget && (
                <div style={pickerHintStyle}>
                  {strings.t(COLOR.defaultsHint)}
                </div>
              )}
            </>
          )}
        </SwatchPicker>
      </>,
      portalContainer ?? document.body,
    );

  const wells = (
    <>
      <Well
        ref={fillWell}
        kind="fill"
        hex={fillHex}
        isNone={fillRef === null && !fillMixed && !fill.mixed}
        mixed={fill.mixed === true}
        active={activeWell === "fill"}
        onOpen={() => openPicker("fill")}
        {...(compact ? { corner: "start", colours: affects } : {})}
      />
      <Well
        kind="stroke"
        hex={strokeHex}
        isNone={strokeRef === null && !strokeMixed && !stroke.mixed}
        mixed={stroke.mixed === true}
        active={activeWell === "stroke"}
        onOpen={() => openPicker("stroke")}
        ring
        {...(compact ? { corner: "end" } : {})}
      />
    </>
  );

  if (compact)
    return (
      <div
        style={compactStyle}
        data-fill-stroke-cluster="ready"
        data-fs-affects={affects}
      >
        {wells}
        <button
          type="button"
          aria-label={strings.t(FILL_STROKE.swap)}
          title={strings.t(FILL_STROKE.swapKey)}
          data-fs-swap="corner"
          disabled={noTarget && !defaultsOpen}
          onClick={swap}
          style={cornerSwapStyle}
        >
          <Icon name="ui-swap" size={12} />
        </button>
        {needsTarget && (
          <span role="note" data-fs-no-target="" style={srOnly}>
            {strings.t(COLOR.defaultsHint)}
          </span>
        )}
        {pickerPortal}
      </div>
    );

  return (
    <div style={clusterStyle} data-fill-stroke-cluster="ready">
      {/* Fill, then stroke: each its own target, side by side where the
          rail has two columns. */}
      {wells}
      {actions}

      {/* Nothing selected: what the wells need, and the explicit choice
          of the defaults of the next object. */}
      {defaultsToggle}
      {needsTarget && (
        <div
          role="note"
          data-fs-no-target=""
          style={hintStyle}
          title={strings.t(COLOR.defaultsHint)}
        >
          <span aria-hidden="true">—</span>
          <span style={srOnly}>{strings.t(COLOR.defaultsHint)}</span>
        </div>
      )}
      {!canApply && docDefaults == null && (
        <div style={hintStyle} title={strings.t(FILL_STROKE.waiting)}>
          —
        </div>
      )}

      {pickerPortal}
    </div>
  );
}

function Well({
  kind,
  hex,
  isNone,
  mixed,
  active,
  onOpen,
  ring,
  corner,
  colours,
  ref,
}: {
  kind: FillStrokeWell;
  hex: string | null;
  isNone: boolean;
  /** Concept 2 — heterogeneous multi-selection: split-diagonal
   *  face, distinct from None's red slash. */
  mixed?: boolean;
  active: boolean;
  onOpen: () => void;
  ring?: boolean;
  /** Its corner of the compact cluster, where the two overlap. */
  corner?: "start" | "end";
  /** What a fill colours (J): the text's shows a T. */
  colours?: "container" | "text";
  ref?: Ref<HTMLButtonElement>;
}) {
  const strings = useStrings();
  return (
    <button
      ref={ref}
      type="button"
      data-well={kind}
      data-active={active ? "true" : "false"}
      title={
        kind === "fill"
          ? strings.t(FILL_STROKE.fillWell)
          : strings.t(FILL_STROKE.strokeWell)
      }
      onClick={onOpen}
      style={
        corner
          ? { ...targetStyle, ...cornerStyle(corner), zIndex: active ? 2 : 1 }
          : targetStyle
      }
      data-mixed={mixed || undefined}
    >
      <span
        style={{
          ...markStyle,
          position: "relative",
          width: corner ? 22 : 20,
          height: corner ? 22 : 20,
          border: active
            ? `2px solid var(${corner ? "--pg-text-primary" : "--chrome-slot-active"})`
            : `1px solid var(${corner ? "--pg-field-outline" : "--chrome-divider"})`,
          // Stroke well reads as a hollow square (ring); fill is
          // solid; a heterogeneous multi-selection reads as a
          // diagonal split (distinct from None's red slash).
          background: mixed
            ? "linear-gradient(135deg, var(--chrome-rail-bg) 47%, var(--chrome-divider) 47%, var(--chrome-divider) 53%, var(--chrome-rail-bg) 53%)"
            : isNone
              ? "var(--elevated)"
              : (hex ?? "var(--chrome-divider)"),
          // The stroke well's "hollow square" — the hole shows the
          // rail through it, so it must track the chrome surface.
          boxShadow: ring ? "inset 0 0 0 4px var(--chrome-rail-bg)" : undefined,
        }}
      >
        {isNone && !mixed && <NoneOverlay />}
        {colours === "text" && (
          <span aria-hidden style={textMarkStyle}>
            T
          </span>
        )}
      </span>
    </button>
  );
}

function useColorHex(ref: string | null): string | null {
  const client = useCanvasClient();
  const [hex, setHex] = useState<string | null>(null);
  // No colour, no swatch (set while rendering: the effect below only
  // loads).
  if (!ref && hex !== null) setHex(null);
  useEffect(() => {
    if (!ref) return;
    let cancelled = false;
    const load = () =>
      void client
        .colorPreview(ref)
        .then((p) => {
          if (!cancelled) setHex(p?.rgbHex ?? null);
        })
        .catch(() => {
          if (!cancelled) setHex(null);
        });
    load();
    const off = onDocumentChange(client, load);
    return () => {
      cancelled = true;
      off();
    };
  }, [client, ref]);
  return hex;
}

/** The wells' swatch picker: the one swatch chooser (Direct Layout
 *  19.10; `color/swatch-chooser.tsx`), as a searchable grid with None
 *  first. Escape closes it through the arbiter. */
function SwatchPicker({
  style,
  onPick,
  onNone,
  onClose,
  children,
}: {
  style?: CSSProperties;
  onPick: (id: string) => void;
  onNone: () => void;
  onClose: () => void;
  /** Above the search: the compact rail's other actions. */
  children?: ReactNode;
}) {
  const strings = useStrings();
  const read = useCollectionRead<SwatchSummary>("swatches");
  const [query, setQuery] = useState("");
  useEscapeHandler({
    id: "paged.fillStroke.picker",
    tier: "layer",
    isActive: () => true,
    resolve: onClose,
  });
  return (
    <div
      style={{ ...pickerStyle, ...style }}
      data-swatch-picker={read.items ? "ready" : "loading"}
    >
      {children}
      <input
        type="search"
        autoFocus
        value={query}
        placeholder={strings.t(COLOR.find)}
        aria-label={strings.t(COLOR.find)}
        data-swatch-picker-search=""
        onChange={(e) => setQuery(e.target.value)}
        style={searchStyle}
      />
      {read.error !== null ? (
        <LoadFailed
          message={strings.t(COLOR.empty)}
          detail={read.error}
          onRetry={read.retry}
        />
      ) : (
        <SwatchChooser
          view="grid"
          none
          swatches={read.items ?? []}
          query={query}
          onPick={(id) => (id === null ? onNone() : onPick(id))}
        />
      )}
    </div>
  );
}

function NoneOverlay() {
  return (
    <svg viewBox="0 0 20 20" width="100%" height="100%" aria-hidden>
      <line
        x1={3}
        y1={17}
        x2={17}
        y2={3}
        stroke="var(--pg-destructive)"
        strokeWidth={1.6}
      />
    </svg>
  );
}
function NoneGlyph() {
  return (
    <svg viewBox="0 0 16 16" width={18} height={18} aria-hidden>
      <rect
        x={1.5}
        y={1.5}
        width={13}
        height={13}
        rx={2}
        fill="none"
        stroke="var(--chrome-divider)"
      />
      <line
        x1={3}
        y1={13}
        x2={13}
        y2={3}
        stroke="var(--pg-destructive)"
        strokeWidth={1.4}
      />
    </svg>
  );
}

// As many columns of targets as the rail has room for: one, or two.
const clusterStyle: CSSProperties = {
  justifySelf: "stretch",
  display: "grid",
  gridTemplateColumns: `repeat(auto-fit, ${SLOT})`,
  columnGap: 2,
  justifyContent: "center",
  justifyItems: "center",
};

const WELL_OFFSET = 16;

/** The two wells over each other: the second begins where the first's
 *  middle ends, so each keeps its own middle. Touch-sized, they stand one
 *  below the other, for the rail is no wider than one, and the swap in the
 *  corner they leave free goes (globals.css). */
const compactStyle: CSSProperties = {
  position: "relative",
  width: `calc(${SLOT} + ${WELL_OFFSET}px)`,
  height: `calc(${SLOT} * 1.58)`,
  maxWidth: "100%",
};

const cornerStyle = (corner: "start" | "end"): CSSProperties => ({
  position: "absolute",
  ...(corner === "start" ? { left: 0, top: 0 } : { right: 0, bottom: 0 }),
});

/** The swap mark at the wells' free corner. A small target: X does the
 *  same, and so does the full-sized one in the wells' picker. */
const cornerSwapStyle: CSSProperties = {
  position: "absolute",
  right: 0,
  top: 0,
  width: WELL_OFFSET,
  height: WELL_OFFSET,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 0,
  border: "none",
  borderRadius: 3,
  background: "transparent",
  color: "var(--pg-text-secondary)",
  cursor: "pointer",
};

const textMarkStyle: CSSProperties = {
  position: "absolute",
  left: -4,
  top: -4,
  width: 11,
  height: 11,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: 2,
  background: "var(--pg-panel)",
  color: "var(--pg-text-primary)",
  fontSize: "var(--dock-text-2)",
  fontWeight: 600,
};

const pickerActionsStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 2,
};

const pickerHintStyle: CSSProperties = {
  fontSize: "var(--dock-text-2)",
  lineHeight: 1.35,
  color: "var(--pg-text-secondary)",
};

/** What the pointer presses: a slot of the rail, its mark in the middle
 *  (the brief's §04: keep the glyph inside a larger hit area). */
const targetStyle: CSSProperties = {
  width: SLOT,
  height: SLOT,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  border: "none",
  borderRadius: 5,
  background: "transparent",
  color: "var(--chrome-menu-text)",
  cursor: "pointer",
  padding: 0,
};

const markStyle: CSSProperties = {
  width: 18,
  height: 18,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
  boxSizing: "border-box",
  border: "1px solid var(--chrome-divider)",
  borderRadius: 3,
  background: "var(--elevated)",
  fontSize: "var(--dock-text-2)",
  lineHeight: 1,
};

const hintStyle: CSSProperties = {
  fontSize: "var(--dock-text-2)",
  opacity: 0.5,
};

/** Words for assistive technology only (the hint's sentence). */
const srOnly: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
};

const PICKER_MAX_HEIGHT = 280;
/** With the compact rail's actions above the search. */
const COMPACT_PICKER_MAX_HEIGHT = 340;

const pickerStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  padding: 8,
  width: 196,
  overflowY: "auto",
  borderRadius: 6,
  border: "1px solid var(--chrome-divider)",
  background: "var(--elevated)",
  boxShadow: "var(--shadow-pop)",
};

const searchStyle: CSSProperties = {
  height: 26,
  padding: "0 6px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: 4,
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  fontSize: "var(--dock-text)",
};
