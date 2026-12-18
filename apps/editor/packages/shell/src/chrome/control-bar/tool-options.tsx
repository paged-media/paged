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

// The tool in hand's OPTIONS on the Direct Layout control bar (editor ADR
// 1255; extensions ADR 348, amendments 2 and 3): each field of the tool's
// `options` is a control of the bar in the tool's context
// (`paged.layout.tool:<id>`), so it is allocated, moved into More, pinned
// and found by search like every other control, and it is the same control
// the rail's double-click popover and Settings ▸ Tool options draw
// (`ToolOptionControl`), over the same store. A field shows only while its
// `when` holds (the star inset while Star is on), a readout is text the
// tool writes, a field's presets are a list beside it, and Reset returns
// the tool's options to their defaults. A built-in or a bundle's tool gets
// this without a line of bar code.

import { useStrings } from "@paged-media/strings";
import { createElement, useEffect, useSyncExternalStore } from "react";

import type {
  ControlContribution,
  ControlGroupContribution,
  ControlType,
} from "@paged-media/plugin-api";

import type { ToolContribution } from "../../registries/tool";
import { useRegistries } from "../../state/registries-context";
import { useRegistryView } from "../../state/live";
import { useOptionalTool } from "../../state/tool-context";
import { useToolSettings } from "../../state/tool-settings-context";
import {
  shownToolOptions,
  type ToolOptionField,
  type ToolSettings,
} from "../../tools/tool-options";
import { ToolOptionControl } from "../tool-option-control";
import { TOOL_OPTIONS } from "../messages";
import { toolContext } from "./contexts";

/** The id prefix of a tool's option controls and their group. */
export const TOOL_OPTION_PREFIX = "paged.toolOption.";

/** The id of a tool's options group. */
export const toolOptionGroupId = (toolId: string): string =>
  `${TOOL_OPTION_PREFIX}${toolId}`;

/** The id of one option's control: by its settings namespace and key, so
 *  the Polygon and Polygon Frame tools, which share one set, pin alike. */
export const toolOptionControlId = (settingsId: string, key: string): string =>
  `${TOOL_OPTION_PREFIX}${settingsId}.${key}`;

const TYPE: Record<ToolOptionField["kind"], ControlType> = {
  number: "number",
  toggle: "toggle",
  select: "select",
};

function widthOf(field: ToolOptionField): number {
  const base =
    field.readout === true
      ? 72
      : field.kind === "number"
        ? 72 + (field.unit ? 20 : 0)
        : field.kind === "toggle"
          ? 32
          : 120;
  return base + ((field.preset?.length ?? 0) > 0 ? 96 : 0);
}

/**
 * The group and controls of `tool`'s options with these values (pure): one
 * control per field that shows, in the spec's order, and Reset when the
 * tool has a field the user sets. A tool with no options has none.
 */
export function toolOptionContributions(
  tool: Pick<ToolContribution, "id" | "title" | "options">,
  values: Readonly<ToolSettings>,
  words: { reset: string },
): { group: ControlGroupContribution; controls: ControlContribution[] } | null {
  const spec = tool.options;
  if (!spec || spec.fields.length === 0) return null;
  const contexts = [toolContext(tool.id)];
  const shown = shownToolOptions(spec, values);
  const onlyReadouts = spec.fields.every((f) => f.readout === true);
  const group: ControlGroupContribution = {
    id: toolOptionGroupId(tool.id),
    label: tool.title,
    contexts,
    order: 10,
    priority: onlyReadouts ? 80 : 70,
    // A readout is what the tool is FOR (the measure's distance): it stays.
    collapse: onlyReadouts ? "never" : "label",
  };
  const controls: ControlContribution[] = shown.map((field) => ({
    id: toolOptionControlId(spec.toolId, field.key),
    label: field.label,
    contexts,
    group: group.id,
    type: field.readout === true ? "readout" : TYPE[field.kind],
    unitPolicy: field.kind === "number" && field.unit ? "fixed" : "none",
    minWidth: widthOf(field),
    priority: field.readout === true ? 80 : 60,
    render: () =>
      createElement(ToolOptionControl, {
        toolId: spec.toolId,
        field,
        bare: true,
      }),
  }));
  if (!onlyReadouts)
    controls.push({
      id: toolOptionControlId(spec.toolId, "reset"),
      label: words.reset,
      contexts,
      group: group.id,
      type: "action",
      minWidth: 56,
      priority: 30,
      render: () =>
        createElement(ResetToolOptions, { settingsId: spec.toolId }),
    });
  return { group, controls };
}

/** Reset: the tool's options read as their defaults again. */
export function ResetToolOptions({ settingsId }: { settingsId: string }) {
  const strings = useStrings();
  const settings = useToolSettings();
  return (
    <button
      type="button"
      data-tool-option-reset={settingsId}
      title={strings.t(TOOL_OPTIONS.resetTitle)}
      onClick={() => settings.reset(settingsId)}
      style={resetStyle}
    >
      {strings.t(TOOL_OPTIONS.reset)}
    </button>
  );
}

/** The fields of the tool in hand that show now, as a key: the
 *  registration below changes only when it does. */
function useShownKey(tool: ToolContribution | undefined): string {
  const settings = useToolSettings();
  const spec = tool?.options;
  return useSyncExternalStore(
    (onChange) => (spec ? settings.subscribe(spec.toolId, onChange) : noop),
    () =>
      spec
        ? shownToolOptions(spec, settings.get(spec.toolId))
            .map((f) => f.key)
            .join(",")
        : "",
  );
}

const noop = () => () => {};

/**
 * While the bar is mounted, the tool in hand's options are controls of its
 * context. Registered for the tool in hand only, and again when the fields
 * that show change (Star switched on shows the inset).
 */
export function useToolOptionControls(): void {
  const registries = useRegistries();
  const strings = useStrings();
  const settings = useToolSettings();
  const toolId = useOptionalTool()?.effectiveTool ?? null;
  const tools = useRegistryView(registries.tools);
  const tool = toolId ? tools.get(toolId) : undefined;
  const shown = useShownKey(tool);
  const reset = strings.t(TOOL_OPTIONS.reset);
  useEffect(() => {
    if (!tool?.options) return;
    const made = toolOptionContributions(
      tool,
      settings.get(tool.options.toolId),
      { reset },
    );
    // A second bar of the same editor finds them registered: one set.
    if (!made || registries.controlGroups.get(made.group.id)) return;
    const disposables = [
      registries.controlGroups.register(made.group),
      ...made.controls.map((c) => registries.controls.register(c)),
    ];
    return () => {
      for (const d of disposables) d.dispose();
    };
    // `shown` re-registers when the fields that show change; the values
    // themselves are read by each field.
  }, [tool, shown, reset, settings, registries]);
}

const resetStyle: React.CSSProperties = {
  height: 26,
  padding: "0 8px",
  border: "1px solid var(--chrome-divider)",
  borderRadius: "var(--radius-sm)",
  background: "transparent",
  color: "var(--pg-fg)",
  fontSize: 12,
  cursor: "pointer",
};
