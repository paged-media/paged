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

// The frame and shape tools' bar (Direct Layout 09.29 and 10.03, editor ADR
// 1255), in the contexts of those tools in hand:
//
//   Frame      the three frame tools: Shape switches between them (one
//              control on all three bars), Content says the frame is drawn
//              empty, Ratio is what the drag keeps and Fitting the rule
//              the frame carries for a picture placed later. Ratio and
//              Fitting are the frame tools' shared options
//              (`paged.tool.frame`), so a switch of shape keeps them.
//              Fitting is on the Rectangle Frame tool's bar alone: only a
//              rectangle can hold the rule in the engine.
//   Next drag  the six frame and shape tools: what the next drag makes,
//              an empty frame or a painted shape, and its geometry.
//
// The polygon's sides and Star are the tools' own options (the shell's
// tool-option bar), one set for the Polygon and Polygon Frame tools.

import {
  useOptionalTool,
  useToolSettings,
  type ControlContribution,
  type ControlGroupContribution,
} from "@paged-media/shell";
import { toolContext } from "@paged-media/shell/control-bar-ui";
import { defineMessages, t, useStrings } from "@paged-media/strings";
import {
  FRAME_OPTION_DEFAULTS,
  FRAME_OPTIONS,
  FRAME_SETTINGS_ID,
  FRAME_TOOL_IDS,
  FRAMES_AND_SHAPES_TOOL_IDS,
  nextDragOf,
  nextDragWords,
  NEXT_DRAG,
  polygonOptionsOf,
  RECTANGLE_FRAME_TOOL_ID,
} from "@paged-media/tools";
import { Icon } from "@paged-media/ui";
import { useSyncExternalStore } from "react";

import { BarButton, BarChoice, BarReadout } from "./kit";
import { barContribution, type BarContribution } from "./types";

export const FT = defineMessages("app.frameTools", {
  frame: "Frame",
  shape: "Shape",
  rectangleFrame: "Rectangle frame",
  ellipseFrame: "Ellipse frame",
  polygonFrame: "Polygon frame",
  content: "Content",
  contentEmpty: "Empty",
  contentTitle:
    "The frame is drawn empty. A picture or text is placed into it later.",
  ratioTitle: "The proportions the drag keeps",
  fittingTitle:
    "How a picture placed into the frame later is fitted. Drawing the frame loads no picture.",
});

const FRAME_CONTEXTS = FRAME_TOOL_IDS.map(toolContext);
const RECTANGLE_FRAME_CONTEXT = [toolContext(RECTANGLE_FRAME_TOOL_ID)];
const FRAMES_AND_SHAPES_CONTEXTS = FRAMES_AND_SHAPES_TOOL_IDS.map(toolContext);

const SHAPE_WORDS = {
  "paged.tool.rectangleFrame": FT.rectangleFrame,
  "paged.tool.ellipseFrame": FT.ellipseFrame,
  "paged.tool.polygonFrame": FT.polygonFrame,
} as const;

const POLYGON_SETTINGS_ID = "paged.tool.polygon";

/** The tool in hand. */
function useToolInHand(): string | null {
  return useOptionalTool()?.effectiveTool ?? null;
}

/** One frame option's value, followed (its default while unset). */
function useFrameOption(key: keyof typeof FRAME_OPTION_DEFAULTS): string {
  const settings = useToolSettings();
  return useSyncExternalStore(
    (listener) => settings.subscribe(FRAME_SETTINGS_ID, listener),
    () =>
      String(
        settings.getValue(FRAME_SETTINGS_ID, key) ?? FRAME_OPTION_DEFAULTS[key],
      ),
  );
}

/** Which of the three frame tools is in hand: one choice switches the base
 *  tool between them, as the rail's flyout does. */
function FrameShape() {
  const strings = useStrings();
  const tools = useOptionalTool();
  const tool = tools?.effectiveTool ?? null;
  return (
    <span
      role="group"
      aria-label={strings.t(FT.shape)}
      data-control-field="frame-shape"
      style={{ display: "inline-flex", gap: 2 }}
    >
      {FRAME_TOOL_IDS.map((id) => {
        const label = strings.t(SHAPE_WORDS[id]);
        return (
          <BarButton
            key={id}
            testId={`frame-shape-${id.slice("paged.tool.".length)}`}
            title={label}
            pressed={tool === id}
            onClick={() => tools?.setBaseTool(id)}
          >
            <Icon name={`tool-${id.slice("paged.tool.".length)}`} size={16} />
            <span className="sr-only">{label}</span>
          </BarButton>
        );
      })}
    </span>
  );
}

function FrameContent() {
  const strings = useStrings();
  return (
    <BarReadout testId="frame-content" title={strings.t(FT.contentTitle)}>
      {strings.t(FT.contentEmpty)}
    </BarReadout>
  );
}

/** A frame option as a choice: the field's own options and words. */
function FrameOption({
  optionKey,
  title,
}: {
  optionKey: keyof typeof FRAME_OPTION_DEFAULTS;
  title: string;
}) {
  const settings = useToolSettings();
  const value = useFrameOption(optionKey);
  const field = FRAME_OPTIONS.fields.find((f) => f.key === optionKey)!;
  const options =
    field.kind === "select"
      ? field.options.map((o) => [o.value, o.label] as const)
      : [];
  return (
    <span title={title} style={{ display: "inline-flex" }}>
      <BarChoice
        testId={`frame-${optionKey}`}
        label={field.label}
        value={value}
        options={options}
        onChange={(next) => settings.set(FRAME_SETTINGS_ID, optionKey, next)}
      />
    </span>
  );
}

function FrameRatio() {
  const strings = useStrings();
  return <FrameOption optionKey="ratio" title={strings.t(FT.ratioTitle)} />;
}

function FrameFitting() {
  const strings = useStrings();
  return <FrameOption optionKey="fitting" title={strings.t(FT.fittingTitle)} />;
}

/** The polygon's sides and inset, followed, as `sides:inset`. */
function usePolygonOptions(): { sides: number; starInset: number } {
  const settings = useToolSettings();
  const key = useSyncExternalStore(
    (listener) => settings.subscribe(POLYGON_SETTINGS_ID, listener),
    () => {
      const o = polygonOptionsOf(settings);
      return `${o.sides}:${o.starInset}`;
    },
  );
  const [sides, starInset] = key.split(":").map(Number);
  return { sides: sides ?? 0, starInset: starInset ?? 0 };
}

/** What the next drag makes, from the tool in hand and its options. */
function NextDragReadout() {
  const tool = useToolInHand();
  const polygon = usePolygonOptions();
  const next = tool ? nextDragOf(tool, polygon) : null;
  return (
    <BarReadout testId="next-drag">
      <span data-next-drag={next ? `${next.kind}:${next.geometry}` : ""}>
        {next ? nextDragWords(next) : "—"}
      </span>
    </BarReadout>
  );
}

/** `hasFrames`: does this editor have the frame tools? Without them there is
 *  no empty frame to tell a painted shape from, and no next drag to say. */
export function frameToolsContribution(
  hasFrames: () => boolean,
): BarContribution {
  const { g, c } = barContribution();
  const groups: ControlGroupContribution[] = [
    g("frameTool", t(FT.frame), FRAME_CONTEXTS, 20, {
      priority: 75,
      collapse: "label",
    }),
    g("nextDrag", t(NEXT_DRAG.label), FRAMES_AND_SHAPES_CONTEXTS, 40, {
      priority: 55,
    }),
  ];
  const controls: ControlContribution[] = [
    c("frameShape", "frameTool", t(FT.shape), FRAME_CONTEXTS, {
      type: "select",
      minWidth: 96,
      priority: 80,
      aliases: ["rectangle", "ellipse", "circle", "polygon"],
      render: FrameShape,
    }),
    c("frameContent", "frameTool", t(FT.content), FRAME_CONTEXTS, {
      type: "readout",
      minWidth: 56,
      priority: 40,
      render: FrameContent,
    }),
    c(
      "frameRatio",
      "frameTool",
      FRAME_OPTIONS.fields[0]!.label,
      FRAME_CONTEXTS,
      {
        type: "select",
        minWidth: 72,
        priority: 70,
        aliases: ["aspect", "proportions"],
        render: FrameRatio,
      },
    ),
    c(
      "frameFitting",
      "frameTool",
      FRAME_OPTIONS.fields[1]!.label,
      RECTANGLE_FRAME_CONTEXT,
      {
        type: "select",
        minWidth: 120,
        priority: 65,
        aliases: ["fit", "crop", "fill"],
        render: FrameFitting,
      },
    ),
    c("nextDrag", "nextDrag", t(NEXT_DRAG.label), FRAMES_AND_SHAPES_CONTEXTS, {
      type: "readout",
      minWidth: 140,
      availability: () =>
        hasFrames()
          ? { available: true }
          : { available: false, reason: t(NEXT_DRAG.label) },
      render: NextDragReadout,
    }),
  ];
  return { groups, controls };
}
