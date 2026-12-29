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

// The control bar with Free Transform in hand (CB-2a, study 09.11): the
// box's mode, the pivot (the editor's one reference point, ADR 1254), the
// proportions (the reference point's W/H link, the inspector's too), and
// a Scale, a Rotate and a Shear by amount. An amount entered is SHOWN on
// the page, the engine's own arm begun and held, before anything is
// changed; Apply makes it (one undo step) and Cancel puts the artwork back.
// An applied amount is relative: its field reads the identity again
// (100 %, 0°), and the amount just made is announced beside it, so the
// tool reopened never applies it a second time.

import {
  createValueStore,
  documentScoped,
  useCanvasClient,
  useEscapeHandler,
  useReferencePoint,
  useScoped,
  useLiveGeometry,
  useSelection,
  useToolSettings,
  type ControlContribution,
  type ControlGroupContribution,
  type ValueStore,
} from "@paged-media/shell";
import { toolContext } from "@paged-media/shell/control-bar-ui";
import { t, useStrings, type Strings } from "@paged-media/strings";
import {
  BOX_MODES,
  FREE_TRANSFORM_TOOL_ID,
  freeTransformBoxOf,
  originPointOf,
  previewTransform,
  type TransformAmount,
  type TransformArmClient,
  type TransformPreview,
} from "@paged-media/tools";
import { useEffect, useSyncExternalStore } from "react";

import { NumField } from "../fields";
import { LinkControl, OriginControl } from "../geometry";
import { BarButton, BarChoice } from "./kit";
import { HC, OB } from "./messages";
import { barContribution, type BarContribution } from "./types";

const FREE_TRANSFORM = [toolContext(FREE_TRANSFORM_TOOL_ID)] as const;

interface NumericState {
  /** The amount on show, not yet applied. */
  pending: TransformAmount | null;
  /** The amount last applied: announced beside its field. */
  applied: TransformAmount | null;
}

/** One editor's numeric Free Transform: the amount on show and the engine
 *  arm that shows it. Its steps run one after another. */
export interface FreeTransformNumeric {
  readonly store: ValueStore<NumericState>;
  show(
    client: TransformArmClient,
    box: Parameters<typeof previewTransform>[1],
    pivot: readonly [number, number],
    amount: TransformAmount,
  ): Promise<void>;
  apply(): Promise<void>;
  discard(): Promise<void>;
}

export function createFreeTransformNumeric(): FreeTransformNumeric {
  const store = createValueStore<NumericState>({
    pending: null,
    applied: null,
  });
  let preview: TransformPreview | null = null;
  let queue: Promise<void> = Promise.resolve();
  const step = (work: () => Promise<void>) => {
    queue = queue.then(work).catch(() => {
      preview = null;
      store.set({ ...store.get(), pending: null });
    });
    return queue;
  };
  return {
    store,
    show: (client, box, pivot, amount) =>
      step(async () => {
        if (preview && (await preview.update(amount))) {
          store.set({ ...store.get(), pending: amount });
          return;
        }
        await preview?.cancel();
        preview = await previewTransform(client, box, pivot, amount);
        store.set({ ...store.get(), pending: preview ? amount : null });
      }),
    apply: () =>
      step(async () => {
        const amount = store.get().pending;
        if (!preview || !amount) return;
        const open = preview;
        preview = null;
        await open.commit();
        store.set({ pending: null, applied: amount });
      }),
    discard: () =>
      step(async () => {
        const open = preview;
        preview = null;
        await open?.cancel();
        store.set({ ...store.get(), pending: null });
      }),
  };
}

const FT_NUMERIC = documentScoped<FreeTransformNumeric>(
  "paged.freeTransform.numeric",
  () => createFreeTransformNumeric(),
);

function useNumeric() {
  const numeric = useScoped(FT_NUMERIC);
  const state = useSyncExternalStore(
    numeric.store.subscribe,
    numeric.store.get,
  );
  return { numeric, state };
}

/** How an applied amount is said. */
export function appliedText(
  strings: Pick<Strings, "t">,
  amount: TransformAmount,
): string {
  switch (amount.kind) {
    case "scale": {
      const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
      const said =
        amount.sx === amount.sy
          ? pct(amount.sx)
          : `${pct(amount.sx)} × ${pct(amount.sy)}`;
      return strings.t(OB.scaled, { amount: said });
    }
    case "rotate":
      return strings.t(OB.rotated, { amount: `${amount.degrees}°` });
    case "shear":
      return strings.t(OB.sheared, { amount: `${amount.degrees}°` });
  }
}

/** Show `amount` about the pivot; a no-op without placed items. */
function useShow() {
  const client = useCanvasClient();
  const placedGeometry = useLiveGeometry();
  const { origin } = useReferencePoint();
  const { numeric } = useNumeric();
  return (amount: TransformAmount) => {
    const box = freeTransformBoxOf(placedGeometry);
    if (!box) return;
    void numeric.show(client, box, originPointOf(box, origin), amount);
  };
}

/** The last applied amount of `kind`, said beside its field. */
function Announced({ kind }: { kind: TransformAmount["kind"] }) {
  const strings = useStrings();
  const { state } = useNumeric();
  const applied = state.applied?.kind === kind ? state.applied : null;
  return (
    <span
      role="status"
      aria-live="polite"
      data-ft-announce={kind}
      style={announceStyle}
    >
      {applied ? appliedText(strings, applied) : ""}
    </span>
  );
}

function ModeChoice() {
  const strings = useStrings();
  const settings = useToolSettings();
  const value = useSyncExternalStore(
    (onChange) => settings.subscribe(FREE_TRANSFORM_TOOL_ID, onChange),
    () => settings.getValue(FREE_TRANSFORM_TOOL_ID, "mode"),
  );
  const mode = typeof value === "string" ? value : "freeTransform";
  return (
    <BarChoice
      testId="ft-mode"
      label={strings.t(OB.mode)}
      value={mode as (typeof BOX_MODES)[number]}
      options={BOX_MODES.map((m) => [m, strings.t(MODE_LABEL[m])] as const)}
      onChange={(m) => settings.set(FREE_TRANSFORM_TOOL_ID, "mode", m)}
    />
  );
}

function Pivot() {
  const strings = useStrings();
  return (
    <span title={strings.t(OB.pivotTitle)} style={{ display: "inline-flex" }}>
      <OriginControl />
    </span>
  );
}

function Proportions() {
  const strings = useStrings();
  const { linked } = useReferencePoint();
  return (
    <span
      data-control-field="ft-proportions"
      data-locked={linked ? "" : undefined}
      title={strings.t(OB.proportionsTitle)}
      style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
    >
      <LinkControl />
      <span style={announceStyle}>
        {strings.t(linked ? OB.proportionsLocked : OB.proportionsFree)}
      </span>
    </span>
  );
}

function Scale() {
  const strings = useStrings();
  const { linked } = useReferencePoint();
  const { state } = useNumeric();
  const show = useShow();
  const pending = state.pending?.kind === "scale" ? state.pending : null;
  const sx = (pending?.sx ?? 1) * 100;
  const sy = (pending?.sy ?? 1) * 100;
  const field = (axis: "both" | "x" | "y", value: number, title: string) => (
    <NumField
      key={axis}
      bareLabel
      label={strings.t(OB.scale)}
      title={title}
      value={value}
      unit="%"
      min={1}
      max={10000}
      onCommit={(n) =>
        show({
          kind: "scale",
          sx: axis === "y" ? sx / 100 : n / 100,
          sy: axis === "x" ? sy / 100 : n / 100,
        })
      }
      testId={axis === "both" ? "ft-scale" : `ft-scale-${axis}`}
    />
  );
  return (
    <span style={rowStyle}>
      {linked
        ? field("both", sx, strings.t(OB.scaleTitle))
        : [
            field("x", sx, strings.t(OB.scaleX)),
            field("y", sy, strings.t(OB.scaleY)),
          ]}
      <Announced kind="scale" />
    </span>
  );
}

function Rotate() {
  const strings = useStrings();
  const { state } = useNumeric();
  const show = useShow();
  const pending = state.pending?.kind === "rotate" ? state.pending : null;
  return (
    <span style={rowStyle}>
      <NumField
        bareLabel
        label={strings.t(OB.rotate)}
        title={strings.t(OB.rotateTitle)}
        value={pending?.degrees ?? 0}
        unit="°"
        min={-360}
        max={360}
        onCommit={(n) => show({ kind: "rotate", degrees: n })}
        testId="ft-rotate"
      />
      <Announced kind="rotate" />
    </span>
  );
}

function ShearBy() {
  const strings = useStrings();
  const { state } = useNumeric();
  const show = useShow();
  const pending = state.pending?.kind === "shear" ? state.pending : null;
  return (
    <span style={rowStyle}>
      <NumField
        bareLabel
        label={strings.t(OB.shearBy)}
        title={strings.t(OB.shearTitle)}
        value={pending?.degrees ?? 0}
        unit="°"
        min={-85}
        max={85}
        onCommit={(n) => show({ kind: "shear", degrees: n })}
        testId="ft-shear"
      />
      <Announced kind="shear" />
    </span>
  );
}

/** Apply or drop the amount on show. Escape drops it too; leaving the tool
 *  or the selection does, so nothing is applied behind the user's back. */
function Preview() {
  const strings = useStrings();
  const { numeric, state } = useNumeric();
  const { elementSelection } = useSelection();
  const open = state.pending !== null;
  const selectionKey = JSON.stringify(elementSelection);
  useEffect(() => {
    return () => void numeric.discard();
  }, [numeric, selectionKey]);
  useEscapeHandler({
    id: "paged.freeTransform.preview",
    tier: "transient",
    isActive: () => numeric.store.get().pending !== null,
    resolve: () => void numeric.discard(),
  });
  return (
    <span style={rowStyle} data-ft-preview={open ? "open" : "none"}>
      <BarButton
        testId="ft-apply"
        title={strings.t(OB.applyTitle)}
        keys="Enter"
        disabled={!open}
        onClick={() => void numeric.apply()}
      >
        ✓<span style={srOnly}>{strings.t(OB.apply)}</span>
      </BarButton>
      <BarButton
        testId="ft-discard"
        title={strings.t(OB.discardTitle)}
        keys="Escape"
        disabled={!open}
        onClick={() => void numeric.discard()}
      >
        ✗<span style={srOnly}>{strings.t(OB.discard)}</span>
      </BarButton>
    </span>
  );
}

const MODE_LABEL: Record<(typeof BOX_MODES)[number], string> = {
  freeTransform: OB.modeFreeTransform,
  constrain: OB.modeConstrain,
  freeDistort: OB.modeFreeDistort,
  perspective: OB.modePerspective,
};

export function freeTransformContribution(): BarContribution {
  const { g, c } = barContribution();
  const groups: ControlGroupContribution[] = [
    g("freeTransform", t(HC.freeTransform), FREE_TRANSFORM, 10, {
      collapse: "never",
      compact: { hides: ["paged.layout.ftMode"] },
    }),
  ];
  const controls: ControlContribution[] = [
    c("ftMode", "freeTransform", t(OB.mode), FREE_TRANSFORM, {
      minWidth: 120,
      render: ModeChoice,
    }),
    c("ftPivot", "freeTransform", t(OB.pivot), FREE_TRANSFORM, {
      minWidth: 40,
      render: Pivot,
    }),
    c("ftProportions", "freeTransform", t(OB.proportions), FREE_TRANSFORM, {
      minWidth: 72,
      render: Proportions,
    }),
    c("ftScale", "freeTransform", t(OB.scale), FREE_TRANSFORM, {
      minWidth: 80,
      render: Scale,
    }),
    c("ftRotate", "freeTransform", t(OB.rotate), FREE_TRANSFORM, {
      minWidth: 72,
      render: Rotate,
    }),
    c("ftShear", "freeTransform", t(OB.shearBy), FREE_TRANSFORM, {
      minWidth: 72,
      render: ShearBy,
    }),
    c("ftPreview", "freeTransform", t(OB.preview), FREE_TRANSFORM, {
      type: "action",
      minWidth: 64,
      render: Preview,
    }),
  ];
  return { groups, controls };
}

const rowStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
};

const announceStyle: React.CSSProperties = {
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-text-secondary)",
  whiteSpace: "nowrap",
};

const srOnly: React.CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
};
