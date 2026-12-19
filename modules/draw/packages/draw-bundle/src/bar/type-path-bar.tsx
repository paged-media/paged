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

import type { BundleHost, ControlContribution } from "@paged-media/plugin-api";
import { BarButton, BarReadout, BarSegments } from "@paged-media/panel-kit";
import { t } from "@paged-media/strings";

import { setTextOnPathStory } from "../commands/text-on-path";
import { TEXT_ON_PATH_TOOL_IDS } from "../tools";
import { attachTypePath, type TypePathState } from "../type-path";
import { BAR } from "./messages";
import { useBarStore } from "./store";

function StoryChooser({ host, bar }: { host: BundleHost; bar: TypePathState }) {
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
        }}
      />
    </span>
  );
}

function Destination({ bar }: { bar: TypePathState }) {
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

function TextCount({ bar }: { bar: TypePathState }) {
  const read = useBarStore(bar.target);
  const story = read.stories.find((s) => s.id === read.storyId);
  return (
    <BarReadout
      id="typePath.text"
      text={story ? t(BAR.words, { count: story.words }) : "—"}
    />
  );
}

function Position({ bar }: { bar: TypePathState }) {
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

function Direction({ bar }: { bar: TypePathState }) {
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

function Actions({ host, bar }: { host: BundleHost; bar: TypePathState }) {
  const read = useBarStore(bar.target);
  const previewing = useBarStore(bar.preview);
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
          onClick={() => bar.preview.set(null)}
        />
      ) : (
        <BarButton
          id="typePath.preview"
          label={t(BAR.previewAttach)}
          unavailable={blocked}
          onClick={() => bar.preview.set(read.destination?.id ?? null)}
        />
      )}
      <BarButton
        id="typePath.attach"
        label={t(BAR.attach)}
        unavailable={blocked}
        onClick={() => void attachTypePath(host, bar)}
      />
    </span>
  );
}

export const TYPE_PATH_GROUP = "media.paged.draw.bar.typePath";

export function typePathControls(
  host: BundleHost,
  bar: TypePathState,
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
