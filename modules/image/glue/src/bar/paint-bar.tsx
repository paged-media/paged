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

// The painting bars (Direct Layout 09.51, 09.52, 09.54, 09.55), after the
// image's Target (which leads every image bar):
//
//   · 09.51 the brush family's Preset, from the Brush Presets library;
//     choosing one sets the tip and paints nothing.
//   · 09.52 on a layer mask, the Effect: Reveal (white) or Conceal
//     (black), the paint a gray level, since a mask takes no colour.
//   · 09.54 the Clone Stamp and Healing Brush's Source (one of five), its
//     Offset and Aligned; with no source the bar says how to set one, and
//     the stroke paints nothing until it is set.
//   · 09.55 the toning and detail tools: the Action is named for what the
//     tool does, and only that tool's fields follow — Range and Exposure
//     for Dodge and Burn, the Sponge's Mode and Flow, Blur and Sharpen's
//     Strength (the brush's flow), never another tool's.

import type {
  BundleHost,
  ControlContribution,
  ControlGroupContribution,
  ControlProps,
} from "@paged-media/plugin-api";
import { BarButton, BarReadout, BarSegments } from "@paged-media/panel-kit";
import { t } from "@paged-media/strings";

import type { ToneRange } from "../engine";
import { CLONE_SOURCE_COUNT } from "../retouch";
import type { ImageSession } from "../session";
import {
  activeLayer,
  follow,
  type Followed,
  Percent,
  toolContext,
  useFollowed,
} from "./kit";
import { IMG_BAR } from "./messages";

const G = {
  preset: "media.paged.image.bar.preset",
  mask: "media.paged.image.bar.mask",
  clone: "media.paged.image.bar.clone",
  retouch: "media.paged.image.bar.retouch",
} as const;
const id = (k: string) => `media.paged.image.bar.${k}`;

/** The tools a brush preset shapes. */
export const PRESET_TOOLS = [
  "brush",
  "pencil",
  "eraser",
  "mixerBrush",
] as const;
/** The tools whose paint becomes a gray level on a mask. */
export const MASK_PAINT_TOOLS = ["brush", "pencil"] as const;
export const CLONE_TOOLS = ["clone", "heal"] as const;
export const TONE_TOOLS = [
  "dodge",
  "burn",
  "sponge",
  "blur",
  "sharpen",
] as const;

// ─────────────────────────────────────────────────────── 09.51 preset

interface PresetReading {
  presets: { id: string; name: string }[];
  active: string | null;
}

function PresetChooser({
  host,
  session,
  reading,
}: {
  host: BundleHost;
  session: ImageSession;
  reading: Followed<PresetReading>;
}) {
  const { presets, active } = useFollowed(reading);
  const { Select } = host.widgets;
  return (
    <span data-image-bar-field="preset">
      <Select
        value={active ?? ""}
        options={[
          ...(active === null
            ? [{ value: "", label: t(IMG_BAR.presetCustom) }]
            : []),
          ...presets.map((p) => ({ value: p.id, label: p.name })),
        ]}
        ariaLabel={t(IMG_BAR.preset)}
        onChange={(next) => {
          if (next !== "") session.applyUserPreset(next);
        }}
      />
    </span>
  );
}

// ───────────────────────────────────────────────────────── 09.52 mask

/** The gray level the mask receives from the foreground (its luma). */
export function maskGray(fg: readonly number[]): number {
  const [r = 0, g = 0, b = 0] = fg;
  // Weights in thousandths, so an even gray is its own level exactly.
  return Math.round(((299 * r + 587 * g + 114 * b) / 1000) * 255);
}

const hex2 = (n: number) => n.toString(16).padStart(2, "0").toUpperCase();

export function maskEffect(session: ImageSession): {
  onMask: boolean;
  gray: number;
} {
  const layers = session.state().layers;
  const onMask =
    layers.editTarget === "mask" && !!activeLayer(session)?.hasMask;
  return { onMask, gray: maskGray(session.state().colors.fg) };
}

function MaskEffect({
  session,
  effect,
}: {
  session: ImageSession;
  effect: Followed<ReturnType<typeof maskEffect>>;
}) {
  const now = useFollowed(effect);
  if (!now.onMask)
    return (
      <BarReadout
        id="image.mask.effect"
        text={t(IMG_BAR.maskOnly)}
        title={t(IMG_BAR.maskOnlyTitle)}
      />
    );
  const gray = `#${hex2(now.gray).repeat(3)}`;
  const value = now.gray === 255 ? "reveal" : now.gray === 0 ? "conceal" : "";
  return (
    <span
      data-image-bar-field="mask.effect"
      data-gray={gray}
      style={{ display: "inline-flex", gap: 4, alignItems: "center" }}
    >
      <BarSegments
        id="image.mask.effect"
        label={t(IMG_BAR.effect)}
        value={value}
        options={[
          { value: "reveal", label: t(IMG_BAR.reveal) },
          { value: "conceal", label: t(IMG_BAR.conceal) },
        ]}
        onChange={(v) =>
          session.setForeground(v === "reveal" ? [1, 1, 1, 1] : [0, 0, 0, 1])
        }
      />
      <BarReadout
        id="image.mask.gray"
        text={value === "" ? t(IMG_BAR.partly, { gray }) : gray}
      />
    </span>
  );
}

// ──────────────────────────────────────────────────── 09.54 clone source

export function cloneReading(session: ImageSession) {
  const cs = session.state().retouch.cloneSource;
  const slot = cs.slots[cs.active];
  const anchored = !!slot?.anchor;
  // A typed offset is target − source; the carried one is the engine's
  // source − target.
  const offset: [number, number] | null = slot?.offset
    ? slot.offset
    : cs.carried
      ? [-cs.carried[0], -cs.carried[1]]
      : null;
  return {
    active: cs.active,
    anchored,
    slots: cs.slots.map((s) => !!s.anchor),
    offset,
    aligned: session.state().cloneSource?.aligned ?? true,
  };
}

type CloneReading = Followed<ReturnType<typeof cloneReading>>;

function CloneSource({
  host,
  session,
  clone,
}: {
  host: BundleHost;
  session: ImageSession;
  clone: CloneReading;
}) {
  const now = useFollowed(clone);
  const { Select } = host.widgets;
  return (
    <span
      data-image-bar-field="clone.source"
      data-anchored={now.anchored ? "" : undefined}
      style={{ display: "inline-flex", gap: 4, alignItems: "center" }}
    >
      <Select
        value={String(now.active)}
        options={Array.from({ length: CLONE_SOURCE_COUNT }, (_, i) => ({
          value: String(i),
          label: t(now.slots[i] ? IMG_BAR.sample : IMG_BAR.sampleEmpty, {
            n: i + 1,
          }),
        }))}
        ariaLabel={t(IMG_BAR.source)}
        onChange={(v) => session.selectCloneSource(Number(v))}
      />
      {now.anchored ? null : (
        <>
          <BarReadout
            id="image.clone.noSource"
            tone="warn"
            text={t(IMG_BAR.noSource)}
          />
          <BarButton
            id="image.clone.setSource"
            label={t(IMG_BAR.setSource)}
            onClick={() => session.armCloneSource(true)}
          />
        </>
      )}
    </span>
  );
}

function CloneOffset({ clone }: { clone: CloneReading }) {
  const now = useFollowed(clone);
  return (
    <BarReadout
      id="image.clone.offset"
      text={
        now.offset
          ? t(IMG_BAR.offsetOf, {
              x: Math.round(now.offset[0]),
              y: Math.round(now.offset[1]),
            })
          : t(IMG_BAR.offsetFirst)
      }
    />
  );
}

function CloneAligned({
  session,
  clone,
}: {
  session: ImageSession;
  clone: CloneReading;
}) {
  const now = useFollowed(clone);
  return (
    <BarSegments
      id="image.clone.aligned"
      label={t(IMG_BAR.aligned)}
      value={now.aligned ? "on" : "off"}
      options={[
        { value: "on", label: t(IMG_BAR.on) },
        { value: "off", label: t(IMG_BAR.off) },
      ]}
      onChange={(v) => session.setCloneAligned(v === "on")}
    />
  );
}

// ──────────────────────────────────────────────────── 09.55 retouching

const ACTION: Record<(typeof TONE_TOOLS)[number], keyof typeof IMG_BAR> = {
  dodge: "lighten",
  burn: "darken",
  sponge: "saturation",
  blur: "soften",
  sharpen: "detail",
};

/** The action a toning or detail tool performs, by its bar context. */
export function toneAction(context: string): string {
  const which = TONE_TOOLS.find((k) => context === toolContext(k)) ?? "dodge";
  return t(IMG_BAR[ACTION[which]]);
}

function ToneRangeControl({
  session,
  tone,
}: {
  session: ImageSession;
  tone: Followed<{ range: ToneRange; saturate: boolean }>;
}) {
  const { range } = useFollowed(tone);
  return (
    <BarSegments<ToneRange>
      id="image.tone.range"
      label={t(IMG_BAR.range)}
      value={range}
      options={[
        { value: "shadows", label: t(IMG_BAR.shadows) },
        { value: "midtones", label: t(IMG_BAR.midtones) },
        { value: "highlights", label: t(IMG_BAR.highlights) },
      ]}
      onChange={(next) => session.setTone({ range: next })}
    />
  );
}

function SpongeMode({
  session,
  tone,
}: {
  session: ImageSession;
  tone: Followed<{ range: ToneRange; saturate: boolean }>;
}) {
  const { saturate } = useFollowed(tone);
  return (
    <BarSegments
      id="image.tone.sponge"
      label={t(IMG_BAR.sponge)}
      value={saturate ? "saturate" : "desaturate"}
      options={[
        { value: "saturate", label: t(IMG_BAR.saturate) },
        { value: "desaturate", label: t(IMG_BAR.desaturate) },
      ]}
      onChange={(v) => session.setTone({ saturate: v === "saturate" })}
    />
  );
}

export function paintBar(
  host: BundleHost,
  session: ImageSession,
): { groups: ControlGroupContribution[]; controls: ControlContribution[] } {
  const presetTools = PRESET_TOOLS.map(toolContext);
  const maskTools = MASK_PAINT_TOOLS.map(toolContext);
  const cloneTools = CLONE_TOOLS.map(toolContext);
  const tones = TONE_TOOLS.map(toolContext);
  const dodgeBurn = [toolContext("dodge"), toolContext("burn")];
  const exposure = follow(session, () => session.state().tone.exposure);
  const presets = follow(session, () => ({
    presets: session
      .state()
      .brushPresets.map((p) => ({ id: p.id, name: p.name })),
    active: session.state().brushPresetActive,
  }));
  const effect = follow(session, () => maskEffect(session));
  const clone = follow(session, () => cloneReading(session));
  const tone = follow(session, () => {
    const { range, saturate } = session.state().tone;
    return { range, saturate };
  });
  const flow = follow(session, () => session.state().brush.flow);
  const Exposure = () => (
    <Percent
      host={host}
      id="tone.exposure"
      label={t(IMG_BAR.exposure)}
      value={useFollowed(exposure)}
      onCommit={(v) => session.setTone({ exposure: v })}
    />
  );
  const Flow = ({ field, label }: { field: string; label: string }) => (
    <Percent
      host={host}
      id={field}
      label={label}
      value={useFollowed(flow)}
      onCommit={(v) => session.setBrushParams({ flow: v })}
    />
  );
  const group = (
    gid: string,
    label: string,
    contexts: string[],
  ): ControlGroupContribution => ({
    id: gid,
    label,
    contexts,
    order: 5,
    priority: 85,
  });
  return {
    groups: [
      group(G.preset, t(IMG_BAR.presetGroup), presetTools),
      { ...group(G.mask, t(IMG_BAR.maskGroup), maskTools), order: 4 },
      group(G.clone, t(IMG_BAR.cloneGroup), cloneTools),
      group(G.retouch, t(IMG_BAR.retouchGroup), tones),
    ],
    controls: [
      {
        id: id("preset"),
        label: t(IMG_BAR.preset),
        contexts: presetTools,
        group: G.preset,
        type: "custom",
        minWidth: 140,
        priority: 90,
        render: () => (
          <PresetChooser host={host} session={session} reading={presets} />
        ),
      },
      {
        id: id("mask.effect"),
        label: t(IMG_BAR.effect),
        contexts: maskTools,
        group: G.mask,
        type: "custom",
        minWidth: 160,
        priority: 90,
        render: () => <MaskEffect session={session} effect={effect} />,
      },
      {
        id: id("clone.source"),
        label: t(IMG_BAR.source),
        contexts: cloneTools,
        group: G.clone,
        type: "custom",
        minWidth: 120,
        priority: 95,
        render: () => (
          <CloneSource host={host} session={session} clone={clone} />
        ),
      },
      {
        id: id("clone.offset"),
        label: t(IMG_BAR.offset),
        contexts: cloneTools,
        group: G.clone,
        type: "custom",
        minWidth: 88,
        priority: 85,
        render: () => <CloneOffset clone={clone} />,
      },
      {
        id: id("clone.aligned"),
        label: t(IMG_BAR.aligned),
        contexts: cloneTools,
        group: G.clone,
        type: "custom",
        minWidth: 88,
        priority: 85,
        render: () => <CloneAligned session={session} clone={clone} />,
      },
      {
        id: id("tone.action"),
        label: t(IMG_BAR.action),
        contexts: tones,
        group: G.retouch,
        type: "custom",
        minWidth: 72,
        priority: 95,
        render: ({ context }: ControlProps) => (
          <BarReadout id="image.tone.action" text={toneAction(context)} />
        ),
      },
      {
        id: id("tone.range"),
        label: t(IMG_BAR.range),
        contexts: dodgeBurn,
        group: G.retouch,
        type: "custom",
        minWidth: 220,
        priority: 85,
        render: () => <ToneRangeControl session={session} tone={tone} />,
      },
      {
        id: id("tone.exposure"),
        label: t(IMG_BAR.exposure),
        contexts: dodgeBurn,
        group: G.retouch,
        type: "custom",
        minWidth: 64,
        priority: 85,
        render: () => <Exposure />,
      },
      {
        id: id("tone.sponge"),
        label: t(IMG_BAR.sponge),
        contexts: [toolContext("sponge")],
        group: G.retouch,
        type: "custom",
        minWidth: 180,
        priority: 85,
        render: () => <SpongeMode session={session} tone={tone} />,
      },
      {
        id: id("tone.flow"),
        label: t(IMG_BAR.flow),
        contexts: [toolContext("sponge")],
        group: G.retouch,
        type: "custom",
        minWidth: 64,
        priority: 80,
        render: () => <Flow field="tone.flow" label={t(IMG_BAR.flow)} />,
      },
      {
        id: id("tone.strength"),
        label: t(IMG_BAR.strength),
        contexts: [toolContext("blur"), toolContext("sharpen")],
        group: G.retouch,
        type: "custom",
        minWidth: 64,
        priority: 85,
        render: () => (
          <Flow field="tone.strength" label={t(IMG_BAR.strength)} />
        ),
      },
    ],
  };
}
