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

// The Fill and stroke picker, `paged.color` (Direct Layout 19.01, 19.05,
// 19.06, 19.07; editor ADR 1248). The destination comes first: the shell's
// `ColorDestinationBar`, the line the Swatches browser and the rail share,
// names where a colour goes (the text or its frame, fill or stroke, or with
// nothing selected an explicit New object default). Three tabs pick what
// goes there:
//
//   · Color — the mixer (CMYK/RGB/Lab/HSB/Gray channels, hex, gamut
//     warning, tint). Apply creates an UNNAMED swatch from the mix and
//     applies its ref to the destination, the same object-model write a
//     swatch pick takes; Add to Swatches names it (`createSwatch`) and
//     applies nothing. With nothing selected and no default chosen, Apply
//     is not offered: the destination line says why.
//   · Harmony (19.05; was the Color wheel panel, `paged.color-wheel`):
//     `harmony-tab.tsx`.
//   · Gradients (19.07; was the Gradients panel, `paged.gradients`), with a
//     gradient's shared definition behind Edit gradient… (19.06; was the
//     Gradient options panel, `paged.gradient-options`): `gradients-tab.tsx`
//     and `gradient-definition.tsx`.
//
// Color, Stroke and Swatches are dock tabs of the first paint, so Harmony
// and Gradients load the first time one opens: `lazyPart()` under a Suspense
// boundary that is there from the first paint, the switch a transition (the
// current tab stays until the next has loaded). Once open, a tab stays
// mounted while hidden and keeps its state.
//
// WP4.10 — over an edit context whose colours are its own (paged.image's
// foreground and background), the Color tab is two wells and the mixer on
// the active one, every commit written to the owner as an RGB colour; no
// document swatch is minted for it.
//
// WP7.2 — the PAINT TARGET (shell `tools/paint-target.ts`). While a tool
// has coloured parts of an object selected (the Mesh tool's mesh points,
// the Gradient tool's freeform points) it sets a target in the editor's
// scope; the mixer's Apply then colours those parts through
// `target.apply` (one mutation, one undo step) instead of the destination.

import {
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
} from "react";

import {
  CatalogRegistryProvider,
  type ColorDestination,
  ColorDestinationBar,
  CompositionRenderer,
  lazyPart,
  type PaintColor,
  type PaintTarget,
  type ProvidedProperty,
  useBindingProviderHost,
  useCanvasClient,
  useColorDestination,
  useDocumentMeta,
  usePaintTarget,
  useProviderProperty,
  writeSelectionProperty,
} from "@paged-media/shell";
import { Tab, TabList, TabPanel } from "@paged-media/panel-kit";
import { ColorMixer, hexToRgb, type MixerValue } from "@paged-media/ui";
import type {
  ColorPreview,
  SwatchColorSpec,
  SwatchSpec,
  Value,
} from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";

import { appCatalogRegistry } from "../catalog-registry";
import { colorComposition } from "./color.composition";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.colorPanel", {
  tabs: "Fill and stroke picker",
  colorTab: "Color",
  harmonyTab: "Harmony",
  gradientsTab: "Gradients",
  newSwatch: "New swatch",
  fillWell: "Fill",
  strokeWell: "Stroke",
  rawWells:
    "The fill and stroke wells are this content's own colors (in an image: the foreground and background). A swatch click sets the fill, Alt-click the stroke.",
  paintTarget: "Apply colors the selection: {target}.",
  loading: "Loading…",
});

const HarmonyTab = lazyPart(() =>
  import("./harmony-tab").then((m) => ({ default: m.HarmonyTab })),
);
const GradientsTab = lazyPart(() =>
  import("./gradients-tab").then((m) => ({ default: m.GradientsTab })),
);

export type PickerTab = "color" | "harmony" | "gradients";
const TABS: readonly PickerTab[] = ["color", "harmony", "gradients"];
const TAB_LABEL = {
  color: M.colorTab,
  harmony: M.harmonyTab,
  gradients: M.gradientsTab,
} as const;

/** The mixer's colour as a paint-target colour: the tint folded into the
 *  ink channels (CMYK, Gray), which is what a tint of them is. */
export function mixerToPaint(v: MixerValue): PaintColor {
  const tint = v.tint < 100 ? Math.max(0, v.tint) / 100 : 1;
  const inked = v.space === "CMYK" || v.space === "Gray";
  return {
    space: v.space,
    value: v.value.map((c) => (inked ? c * tint : c)),
  };
}

/** The current selection, as a provider target (module-level: the hook
 *  keys on it). */
const SELECTION = { kind: "selection", scope: "element" } as const;

/** A provider's RAW colour answer for a well (`swatchColor`), or null —
 *  the edit context's colour is not a document swatch (WP4.10). */
function rawColour(p: ProvidedProperty): SwatchColorSpec | null {
  if (p.source !== "provider" || p.read.kind !== "value") return null;
  const v = p.read.value as Value;
  return v.type === "swatchColor" ? v.value : null;
}

/** What the picker writes to, in one word (`data-target`). */
function targetWord(
  destination: ColorDestination,
  paintTarget: PaintTarget | null,
  raw: boolean,
): string {
  if (paintTarget) return "paint-target";
  if (raw) return "edit-context";
  if (
    destination.target === "defaultFill" ||
    destination.target === "defaultStroke"
  )
    return "document-default";
  return destination.context === "none" ? "none" : "selection";
}

export function ColorPanel() {
  const strings = useStrings();
  const fillOwn = useProviderProperty("frameFillColor", SELECTION);
  const strokeOwn = useProviderProperty("frameStrokeColor", SELECTION);
  const rawFill = rawColour(fillOwn);
  const destination = useColorDestination();
  const paintTarget = usePaintTarget();
  const [tab, setTab] = useState<PickerTab>("color");
  // The lazy tabs mount the first time they open and then stay.
  const [opened, setOpened] = useState<ReadonlySet<PickerTab>>(
    () => new Set<PickerTab>(["color"]),
  );
  const [, startTransition] = useTransition();
  const choose = (next: PickerTab) =>
    startTransition(() => {
      setTab(next);
      setOpened((prev) => (prev.has(next) ? prev : new Set([...prev, next])));
    });

  // After a save or an apply in a tab, the focus goes back to the
  // destination's active control (Direct Layout 19.05).
  const rootRef = useRef<HTMLDivElement | null>(null);
  const returnFocus = () => {
    const root = rootRef.current;
    const control =
      root?.querySelector<HTMLElement>(
        '[data-color-destination-bar] [aria-pressed="true"][data-color-destination="fill"], [data-color-destination-bar] [aria-pressed="true"][data-color-destination="stroke"]',
      ) ?? root?.querySelector<HTMLElement>('[role="tab"][aria-selected]');
    control?.focus();
  };

  const tabId = (t: PickerTab) => `color-picker-tab-${t}`;
  return (
    <div
      ref={rootRef}
      className="p-3 flex flex-col gap-3"
      data-color-panel="ready"
      data-color-picker-tab={tab}
      data-target={targetWord(destination, paintTarget, rawFill !== null)}
    >
      {rawFill === null && <ColorDestinationBar destination={destination} />}
      <TabList
        label={strings.t(M.tabs)}
        className="flex gap-1"
        data-color-picker-tabs=""
      >
        {TABS.map((t) => (
          <Tab
            key={t}
            id={tabId(t)}
            selected={tab === t}
            data-color-picker-tab-button={t}
            onClick={() => choose(t)}
            className="text-xs px-2 py-1 rounded border-0 cursor-pointer"
            style={{
              background: tab === t ? "var(--pg-selected-ref)" : "transparent",
              color:
                tab === t
                  ? "var(--pg-selected-ref-fg)"
                  : "var(--pg-text-primary)",
            }}
          >
            {strings.t(TAB_LABEL[t])}
          </Tab>
        ))}
      </TabList>
      <TabPanel
        selected={tab === "color"}
        labelledBy={tabId("color")}
        data-color-picker-view="color"
      >
        {rawFill ? (
          <RawColourWells fill={rawFill} stroke={rawColour(strokeOwn)} />
        ) : (
          <DocumentColourMixer
            destination={destination}
            paintTarget={paintTarget}
          />
        )}
      </TabPanel>
      <Suspense
        fallback={
          <div className="text-xs" data-panel-loading="" aria-busy="true">
            {strings.t(M.loading)}
          </div>
        }
      >
        {opened.has("harmony") && (
          <TabPanel
            selected={tab === "harmony"}
            labelledBy={tabId("harmony")}
            data-color-picker-view="harmony"
          >
            <HarmonyTab
              destination={destination}
              ownColours={rawFill !== null}
              returnFocus={returnFocus}
            />
          </TabPanel>
        )}
        {opened.has("gradients") && (
          <TabPanel
            selected={tab === "gradients"}
            labelledBy={tabId("gradients")}
            data-color-picker-view="gradients"
          >
            <GradientsTab
              destination={destination}
              ownColours={rawFill !== null}
            />
          </TabPanel>
        )}
      </Suspense>
    </div>
  );
}

/**
 * WP4.10 — the Color tab over an edit context whose colours are its own
 * (paged.image's foreground / background): two wells, the mixer on the
 * active one, every commit written to the owner as an RGB colour. A CMYK
 * or Lab edit is resolved through the document's colour management
 * (`colorCompute`) to the RGB the owner stores; no document swatch is
 * minted for it, because the colour is not the document's.
 */
function RawColourWells({
  fill,
  stroke,
}: {
  fill: SwatchColorSpec;
  stroke: SwatchColorSpec | null;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const host = useBindingProviderHost();
  const [well, setWell] = useState<"fill" | "stroke">("fill");
  const current = well === "stroke" && stroke ? stroke : fill;
  const seed = JSON.stringify(current);
  const [mix, setMix] = useState<{ seed: string; value: MixerValue }>(() => ({
    seed,
    value: specToMixer(current),
  }));
  // Follow the owner when its colour changed elsewhere (a sample, a swap).
  const shown = mix.seed === seed ? mix.value : specToMixer(current);

  const write = async (v: MixerValue) => {
    if (!host) return;
    let rgb: number[] | null = v.space === "RGB" ? v.value : null;
    if (!rgb) {
      const c = await client.colorCompute({
        space: v.space,
        value: v.value,
        tint: v.tint < 100 ? v.tint : null,
      });
      rgb = hexToRgb(c.rgbHex);
    }
    if (!rgb) return;
    await writeSelectionProperty(
      host,
      well === "fill" ? "frameFillColor" : "frameStrokeColor",
      "element",
      {
        type: "swatchColor",
        value: { space: "RGB", value: rgb.map(Math.round), model: "Process" },
      } as Value,
    );
  };

  const chip = (c: SwatchColorSpec | null) =>
    c && c.space.toUpperCase() === "RGB"
      ? `rgb(${c.value.slice(0, 3).join(",")})`
      : "transparent";

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2" role="group">
        {(["fill", "stroke"] as const).map((w) => (
          <button
            key={w}
            type="button"
            data-color-well={w}
            aria-pressed={well === w}
            disabled={w === "stroke" && !stroke}
            onClick={() => setWell(w)}
            className="flex items-center gap-1 text-xs px-2 py-1 rounded border border-input"
            style={{
              background: well === w ? "var(--chrome-slot-active)" : undefined,
            }}
          >
            <span
              className="inline-block w-4 h-4 rounded border border-input"
              style={{ background: chip(w === "fill" ? fill : stroke) }}
              data-color-well-chip={w}
            />
            {strings.t(w === "fill" ? M.fillWell : M.strokeWell)}
          </button>
        ))}
      </div>
      <ColorMixer
        value={shown}
        showTint={false}
        onChange={(next) => setMix({ seed, value: next })}
        onCommit={(next) => {
          setMix({ seed, value: next });
          void write(next);
        }}
      />
      <div
        className="text-[11px]"
        style={{ color: "var(--pg-muted-fg)" }}
        data-color-raw-note
      >
        {strings.t(M.rawWells)}
      </div>
    </div>
  );
}

function specToMixer(c: SwatchColorSpec): MixerValue {
  const space = c.space.toUpperCase();
  return {
    space:
      space === "CMYK"
        ? "CMYK"
        : space === "LAB"
          ? "LAB"
          : space === "GRAY"
            ? "Gray"
            : "RGB",
    value: [...c.value],
    tint: 100,
  };
}

/** The Color tab over the document's colours: the Fill and Tint fields,
 *  the mixer, and the destination's colour as the engine resolves it. */
function DocumentColourMixer({
  destination,
  paintTarget,
}: {
  destination: ColorDestination;
  paintTarget: PaintTarget | null;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const meta = useDocumentMeta();
  // The readout: the destination's colour, or with no destination the
  // document's default fill.
  const shownRef =
    destination.target !== null
      ? destination.value
      : (meta?.defaultFillColor ?? null);
  // Mixer state — local channel values being authored. Seeds from a
  // neutral default; deliberately NOT slaved to the selection's swatch
  // (the mixer authors a NEW colour; the readout below reflects the
  // applied one), so a draft survives a change of selection.
  const [mix, setMix] = useState<MixerValue>({
    space: "CMYK",
    value: [0, 0, 0, 100],
    tint: 100,
  });
  // The destination's write as it is when the swatch has been created: a
  // selection that changed meanwhile is the one the user sees.
  const applyRef = useRef(destination.apply);
  useLayoutEffect(() => {
    applyRef.current = destination.apply;
  });

  // Ephemeral apply: create an unnamed swatch from the channels and apply
  // its ref to the destination, through the same object-model write a
  // swatch pick takes (one batch over a multi-selection).
  const applyMix = (v: MixerValue) => {
    if (paintTarget) {
      void paintTarget.apply(mixerToPaint(v)).catch(() => {});
      return;
    }
    const spec: SwatchSpec = {
      selfId: null,
      name: null,
      space: v.space,
      value: [...v.value],
      model: "Process",
      alternateSpace: null,
      alternateValue: [],
      tint: v.tint < 100 ? v.tint : null,
      alpha: null,
    };
    void client
      .mutate({ op: "createSwatch", args: { spec } })
      .then(async () => {
        // The created swatch is the newest entry; resolve its id from the
        // collection (createSwatch doesn't echo createdId — swatches
        // aren't elements).
        const swatches = await client.collection<{ selfId: string }>(
          "swatches",
        );
        const last = swatches[swatches.length - 1];
        if (last) applyRef.current?.(last.selfId);
      })
      .catch(() => {});
  };

  const addSwatch = (spec: SwatchSpec) => {
    void client
      .mutate({
        op: "createSwatch",
        args: { spec: { ...spec, name: spec.name ?? strings.t(M.newSwatch) } },
      })
      .catch(() => {});
  };

  const canApply = paintTarget !== null || destination.apply !== null;
  return (
    <CatalogRegistryProvider registry={appCatalogRegistry()}>
      <div className="flex flex-col gap-3">
        {paintTarget ? (
          <div
            className="text-[11px]"
            style={{ color: "var(--pg-muted-fg)" }}
            data-paint-target={paintTarget.owner}
          >
            {strings.t(M.paintTarget, { target: paintTarget.label })}
          </div>
        ) : null}
        <CompositionRenderer composition={colorComposition(strings)} />
        {/* Concept 2 — the mixer (expert child; hybrid pattern). */}
        <div className="border-t border-input pt-3">
          <ColorMixer
            value={mix}
            onChange={setMix}
            onApply={canApply ? applyMix : undefined}
            onAddSwatch={addSwatch}
          />
        </div>
        <AppliedColour swatchId={shownRef} />
      </div>
    </CatalogRegistryProvider>
  );
}

/**
 * The applied colour's readout: the swatch the destination (or the
 * document default) names, as the engine resolves it. Read again on every
 * change of the document — a script or a gesture recolours the swatch as
 * surely as a panel does.
 */
export function AppliedColour({ swatchId }: { swatchId: string | null }) {
  const client = useCanvasClient();
  const [preview, setPreview] = useState<ColorPreview | null>(null);
  // No swatch, no readout (set while rendering, not from the effect).
  if (!swatchId && preview !== null) setPreview(null);
  useEffect(() => {
    if (!swatchId) return;
    let cancelled = false;
    const read = () =>
      void client.colorPreview(swatchId).then(
        (p) => {
          if (!cancelled) setPreview(p);
        },
        () => {
          // A gradient or an id the engine cannot preview has no readout.
          if (!cancelled) setPreview(null);
        },
      );
    read();
    const off = onDocumentChange(client, read);
    return () => {
      cancelled = true;
      off();
    };
  }, [client, swatchId]);
  if (!preview) return null;
  return (
    <div
      className="border-t border-input pt-3 flex flex-col gap-1 text-xs"
      data-color-preview
    >
      <div className="flex items-center gap-2">
        <span
          className="inline-block w-6 h-6 border border-input rounded"
          style={{ background: preview.rgbHex }}
          data-color-swatch
        />
        <span className="font-medium">{preview.name}</span>
        <span className="text-muted-foreground">{preview.model}</span>
      </div>
      <div className="grid grid-cols-[5rem_1fr] gap-x-2">
        <span className="text-muted-foreground">RGB</span>
        <span data-color-rgb>{preview.rgbHex}</span>
        {preview.cmyk ? (
          <>
            <span className="text-muted-foreground">CMYK</span>
            <span data-color-cmyk>
              {preview.cmyk.map((v) => `${v.toFixed(0)}%`).join(" / ")}
            </span>
          </>
        ) : (
          <>
            <span className="text-muted-foreground">CMYK</span>
            <span className="text-muted-foreground">—</span>
          </>
        )}
      </div>
    </div>
  );
}
