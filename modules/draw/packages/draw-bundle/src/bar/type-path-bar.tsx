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

// DIRECT LAYOUT 09.43 — type on a path from the bar, while the Type on a
// Path tool is in hand: the Story that will run (one with no frame — the
// engine flows only such a story), the Destination (the selected path,
// or why it cannot take one), the Text (its words), the Position of the
// glyphs on the path and the reading direction, then Preview (the path
// outlined with an arrow the way the text will read; nothing written),
// Cancel (the preview gone, the story still free) and Attach story (one
// undo step).

import type {
  BundleHost,
  ControlContribution,
  ElementId,
  ToolPreviewShape,
} from "@paged-media/plugin-api";
import { BarButton, BarReadout, BarSegments } from "@paged-media/panel-kit";
import { t } from "@paged-media/strings";
import { useEffect } from "react";

import {
  applyAttachTextToPath,
  attachableStories,
  getTextOnPathStory,
  setTextOnPathStory,
  textOnPathOf,
  type FlipPathEffect,
  type PathTypeAlignment,
} from "../commands/text-on-path";
import { pathHostRefusal } from "../handlers/text-on-path";
import { linkIndex } from "../link-index";
import { TEXT_ON_PATH_TOOL_IDS } from "../tools";
import { BAR } from "./messages";
import {
  createBarStore,
  createLiveRead,
  selectionNow,
  useBarStore,
  watchSelectionAndDocument,
  type BarStore,
  type LiveRead,
} from "./store";

export type PathPosition = "above" | "center" | "below";

/** Where the glyphs sit: on the path (above it), centred on it, or hung
 *  below it. */
export const POSITION_ALIGNMENT: Record<PathPosition, PathTypeAlignment> = {
  above: "BaselinePathType",
  center: "CenterPathType",
  below: "AscenderPathType",
};

export interface TypePathReading {
  /** The free stories, then those in text frames (`framed`), which move
   *  onto the path and leave their frames an empty story. */
  stories: readonly {
    id: string;
    label: string;
    words: number;
    framed: boolean;
  }[];
  /** The story Attach would run: the chosen one, or the only free one. */
  storyId: string | null;
  destination: {
    id: ElementId;
    name: string;
    /** Why it cannot take the story, or null. */
    refusal: string | null;
    /** Its outline, page space, for the preview. */
    outline: ToolPreviewShape | null;
  } | null;
}

export interface TypePathBar {
  target: LiveRead<TypePathReading>;
  position: BarStore<PathPosition>;
  flip: BarStore<FlipPathEffect>;
  preview: BarStore<boolean>;
}

const words = (text: string) =>
  text.split(/\s+/).filter((w) => w.length > 0).length;

async function storyText(host: BundleHost, id: string): Promise<string> {
  try {
    const content = await host.document.storyContent(id);
    return (content?.paragraphs ?? [])
      .map((p) => p.runs.map((r) => r.text).join(""))
      .join("\n");
  } catch {
    return "";
  }
}

async function readDestination(
  host: BundleHost,
): Promise<TypePathReading["destination"]> {
  const id = selectionNow(host)[0];
  if (!id) return null;
  let refusal = pathHostRefusal(id.kind) ? t(BAR.ineligible) : null;
  if (!refusal && textOnPathOf(await linkIndex(host).envelopeOf(id)))
    refusal = t(BAR.carriesText);
  const props = await host.document.elementProperties(id).catch(() => null);
  const table = refusal
    ? null
    : await host.document.pathAnchors(id).catch(() => null);
  const outline: ToolPreviewShape | null =
    table?.pageId && table.anchors.length > 1
      ? {
          pageId: table.pageId,
          anchors: table.anchors.map((a) => ({
            anchor: [a.anchor[0], a.anchor[1]] as [number, number],
            left: [a.left[0], a.left[1]] as [number, number],
            right: [a.right[0], a.right[1]] as [number, number],
          })),
          close: false,
        }
      : null;
  return {
    id,
    name: props?.name ?? `${props?.kind ?? id.kind} ${String(id.id)}`,
    refusal,
    outline,
  };
}

export function createTypePathBar(host: BundleHost): TypePathBar {
  const target = createLiveRead<TypePathReading>(
    { stories: [], storyId: null, destination: null },
    async () => {
      const offered = await attachableStories(host);
      const stories = await Promise.all(
        offered.map(async ({ story: s, framed }) => {
          const text = await storyText(host, s.selfId);
          const label = text.trim().slice(0, 32) || s.selfId;
          return { id: s.selfId, label, words: words(text), framed };
        }),
      );
      const pending = getTextOnPathStory();
      const free = stories.filter((s) => !s.framed);
      const storyId =
        pending && stories.some((s) => s.id === pending)
          ? pending
          : free.length === 1
            ? free[0]!.id
            : null;
      return { stories, storyId, destination: await readDestination(host) };
    },
    (changed) => watchSelectionAndDocument(host, changed),
  );
  return {
    target,
    position: createBarStore<PathPosition>("above"),
    flip: createBarStore<FlipPathEffect>("NotFlipped"),
    preview: createBarStore(false),
  };
}

/** The preview's shapes: the destination outline and an arrow at its
 *  start pointing the way the text will read. */
export function previewShapes(
  outline: ToolPreviewShape,
  flip: FlipPathEffect,
): ToolPreviewShape[] {
  if (!("anchors" in outline)) return [outline];
  const pts = outline.anchors.map((a) => a.anchor);
  const order = flip === "Flipped" ? [...pts].reverse() : pts;
  const [a, b] = [order[0]!, order[1]!];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const [ux, uy] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const tip: [number, number] = [a[0] + ux * 18, a[1] + uy * 18];
  const wing = (s: number): [number, number] => [
    tip[0] - ux * 6 - uy * 4 * s,
    tip[1] - uy * 6 + ux * 4 * s,
  ];
  const at = (p: [number, number]) => ({ anchor: p, left: p, right: p });
  return [
    { ...outline, dashed: true },
    {
      pageId: outline.pageId,
      anchors: [at(a), at(tip), at(wing(1)), at(tip), at(wing(-1))],
      close: false,
    },
  ];
}

/** Attach the story to the destination: one undo step. */
export async function attachFromBar(
  host: BundleHost,
  bar: TypePathBar,
): Promise<boolean> {
  const read = bar.target.get();
  if (!read.storyId || !read.destination || read.destination.refusal)
    return false;
  const ref = await applyAttachTextToPath(host, {
    elementId: read.destination.id,
    storyId: read.storyId,
    pathTypeAlignment: POSITION_ALIGNMENT[bar.position.get()],
    flipPathEffect: bar.flip.get(),
  });
  bar.preview.set(false);
  bar.target.refresh();
  return ref !== null;
}

function StoryChooser({ host, bar }: { host: BundleHost; bar: TypePathBar }) {
  const read = useBarStore(bar.target);
  const { Select } = host.widgets;
  if (read.stories.length === 0)
    return (
      <BarReadout
        id="typePath.story"
        text={t(BAR.storyNone)}
        title={t(BAR.storyNoneTitle)}
      />
    );
  return (
    <span data-draw-bar-field="typePath.story">
      <Select
        value={read.storyId}
        options={read.stories.map((s) => ({
          value: s.id,
          label: s.framed ? t(BAR.storyFramed, { text: s.label }) : s.label,
        }))}
        ariaLabel={t(BAR.story)}
        onChange={(id) => {
          setTextOnPathStory(id);
          bar.target.refresh();
        }}
      />
    </span>
  );
}

function Destination({ bar }: { bar: TypePathBar }) {
  const read = useBarStore(bar.target);
  const d = read.destination;
  return (
    <BarReadout
      id="typePath.destination"
      text={d ? d.name : t(BAR.destinationNone)}
      tone={d?.refusal ? "warn" : undefined}
      title={d?.refusal ?? undefined}
    />
  );
}

function TextCount({ bar }: { bar: TypePathBar }) {
  const read = useBarStore(bar.target);
  const story = read.stories.find((s) => s.id === read.storyId);
  return (
    <BarReadout
      id="typePath.text"
      text={story ? t(BAR.words, { count: story.words }) : "—"}
    />
  );
}

function Position({ bar }: { bar: TypePathBar }) {
  const position = useBarStore(bar.position);
  return (
    <BarSegments
      id="typePath.position"
      label={t(BAR.position)}
      value={position}
      options={[
        { value: "above", label: t(BAR.above) },
        { value: "center", label: t(BAR.center) },
        { value: "below", label: t(BAR.below) },
      ]}
      onChange={(v) => bar.position.set(v)}
    />
  );
}

function Direction({ bar }: { bar: TypePathBar }) {
  const flip = useBarStore(bar.flip);
  return (
    <BarSegments
      id="typePath.flip"
      label={t(BAR.flip)}
      value={flip}
      options={[
        { value: "NotFlipped", label: t(BAR.forward) },
        { value: "Flipped", label: t(BAR.reversed) },
      ]}
      onChange={(v) => bar.flip.set(v)}
    />
  );
}

function Actions({ host, bar }: { host: BundleHost; bar: TypePathBar }) {
  const read = useBarStore(bar.target);
  const previewing = useBarStore(bar.preview);
  const flip = useBarStore(bar.flip);
  const outline = read.destination?.outline ?? null;
  useEffect(() => {
    if (!previewing || !outline) return;
    const layer = host.overlay.layer();
    layer.set(previewShapes(outline, flip));
    return () => layer.dispose();
  }, [host, previewing, outline, flip]);
  const blocked = !read.storyId
    ? t(BAR.storyNone)
    : !read.destination
      ? t(BAR.destinationNone)
      : read.destination.refusal;
  return (
    <span style={{ display: "inline-flex", gap: 4 }}>
      {previewing ? (
        <BarButton
          id="typePath.cancel"
          label={t(BAR.cancelPreview)}
          onClick={() => bar.preview.set(false)}
        />
      ) : (
        <BarButton
          id="typePath.preview"
          label={t(BAR.previewAttach)}
          unavailable={blocked}
          onClick={() => bar.preview.set(true)}
        />
      )}
      <BarButton
        id="typePath.attach"
        label={t(BAR.attach)}
        unavailable={blocked}
        onClick={() => void attachFromBar(host, bar)}
      />
    </span>
  );
}

export const TYPE_PATH_GROUP = "media.paged.draw.bar.typePath";

export function typePathControls(
  host: BundleHost,
  bar: TypePathBar,
): ControlContribution[] {
  const base = {
    contexts: TEXT_ON_PATH_TOOL_IDS.map((id) => `paged.layout.tool:${id}`),
    group: TYPE_PATH_GROUP,
    type: "custom" as const,
  };
  const id = (k: string) => `media.paged.draw.bar.typePath.${k}`;
  return [
    {
      ...base,
      id: id("story"),
      label: t(BAR.story),
      minWidth: 140,
      priority: 95,
      render: () => <StoryChooser host={host} bar={bar} />,
    },
    {
      ...base,
      id: id("destination"),
      label: t(BAR.destination),
      minWidth: 100,
      priority: 90,
      render: () => <Destination bar={bar} />,
    },
    {
      ...base,
      id: id("text"),
      label: t(BAR.text),
      minWidth: 72,
      priority: 60,
      render: () => <TextCount bar={bar} />,
    },
    {
      ...base,
      id: id("position"),
      label: t(BAR.position),
      minWidth: 180,
      priority: 70,
      render: () => <Position bar={bar} />,
    },
    {
      ...base,
      id: id("flip"),
      label: t(BAR.flip),
      minWidth: 160,
      priority: 50,
      render: () => <Direction bar={bar} />,
    },
    {
      ...base,
      id: id("action"),
      label: t(BAR.action),
      minWidth: 160,
      priority: 85,
      render: () => <Actions host={host} bar={bar} />,
    },
  ];
}
