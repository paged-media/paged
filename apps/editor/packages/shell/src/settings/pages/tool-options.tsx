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

// Settings ▸ Tool options (Direct Layout ST, the brief's 12.12): the one
// set of tool options the rail's double-click popover and the contextual
// bar show, chosen by the tool that owns them. A settings key several
// tools read (Polygon and Polygon frame share `paged.tool.polygon`) is one
// set: the page names the tools that use it too. A number says the range
// it takes. The options shape the next object a tool draws, never one
// already on the page, and Reset this tool returns the set to the
// defaults its tools declare (six sides, the star off). The values last
// for the session, as the popover's always did.

import { useState, useSyncExternalStore } from "react";
import { defineMessages, useStrings } from "@paged-media/strings";
import { KitSelect } from "@paged-media/ui";

import { ToolOptionsFields } from "../../chrome/tool-option-control";
import type { ToolContribution } from "../../registries/tool";
import { useRegistries } from "../../state/registries-context";
import { useRegistryView } from "../../state/live";
import { useOptionalTool } from "../../state/tool-context";
import { useToolSettings } from "../../state/tool-settings-context";
import {
  editableToolOptions,
  type ToolOptionsSpec,
} from "../../tools/tool-options";
import { PageNote, PageSection } from "../rows";

export const TOOL_OPTIONS_PAGE = defineMessages("settings.toolOptions", {
  tool: "Tool",
  allowed: "Allowed: {range}",
  shared: "Also uses these options",
  sharesNext: "{tool} · Shares the next shape's settings",
  unchanged:
    "Existing objects stay unchanged. Choose an object on the page to edit its shape.",
  session: "These options shape the next object you draw, for this session.",
  reset: "Reset this tool",
  none: "No tool here has options.",
});

/** One set of options: its settings key, its spec, the tool that names
 *  it and every tool that reads it. */
interface OptionSet {
  key: string;
  spec: ToolOptionsSpec;
  owner: ToolContribution;
  users: readonly ToolContribution[];
}

/** The option sets of `tools`, in rail order, one per settings key. */
export function optionSetsOf(
  tools: readonly ToolContribution[],
): readonly OptionSet[] {
  const sets = new Map<string, ToolContribution[]>();
  for (const tool of tools) {
    // A tool whose options are all readouts (the Measure's) has nothing
    // to set (editor ADR 1255).
    if (!tool.options || editableToolOptions(tool.options).length === 0)
      continue;
    const users = sets.get(tool.options.toolId) ?? [];
    users.push(tool);
    sets.set(tool.options.toolId, users);
  }
  return [...sets].map(([key, users]) => {
    const owner = users.find((t) => t.id === key) ?? users[0]!;
    const spec = owner.options!;
    return {
      key,
      spec: { ...spec, fields: editableToolOptions(spec) },
      owner,
      users,
    };
  });
}

const num = (n: number) => String(Number(n.toFixed(4)));

export function ToolOptionsPage() {
  const strings = useStrings();
  const t = strings.t;
  const registries = useRegistries();
  const tools = useRegistryView(registries.tools).list();
  const settings = useToolSettings();
  const active = useOptionalTool()?.effectiveTool;
  const sets = optionSetsOf(tools);
  const inHand = sets.find((s) => s.users.some((u) => u.id === active));
  const [picked, setPicked] = useState<string | null>(null);
  const set =
    sets.find((s) => s.key === picked) ?? inHand ?? sets[0] ?? undefined;
  // How many options differ from their defaults, read again as they
  // change: Reset is offered only then (a module that seeds its defaults
  // into the store has changed nothing).
  const key = set?.key ?? "";
  const changed = useSyncExternalStore(
    (onChange) => settings.subscribe(key, onChange),
    () => {
      const stored = settings.storedOf(key);
      const defaults = settings.defaultsOf(key);
      return Object.keys(stored).filter((k) => stored[k] !== defaults[k])
        .length;
    },
  );
  if (!set) return <PageNote>{t(TOOL_OPTIONS_PAGE.none)}</PageNote>;
  const others = set.users.filter((u) => u !== set.owner);
  return (
    <div data-tool-options-page={set.key}>
      <label style={rowStyle}>
        <span>{t(TOOL_OPTIONS_PAGE.tool)}</span>
        <span style={{ width: 180 }}>
          <KitSelect
            data-tool-options-tool=""
            aria-label={t(TOOL_OPTIONS_PAGE.tool)}
            value={set.key}
            onChange={(e) => setPicked(e.target.value)}
          >
            {sets.map((s) => (
              <option key={s.key} value={s.key}>
                {s.owner.title}
              </option>
            ))}
          </KitSelect>
        </span>
      </label>
      <div style={fieldsStyle} data-tool-options={set.key}>
        <ToolOptionsFields spec={set.spec} />
      </div>
      {set.spec.fields.map((field) =>
        field.kind === "number" &&
        field.min !== undefined &&
        field.max !== undefined ? (
          <div
            key={field.key}
            data-tool-option-range={field.key}
            style={hintStyle}
          >
            {field.label} ·{" "}
            {t(TOOL_OPTIONS_PAGE.allowed, {
              range: `${num(field.min)}–${num(field.max)}${field.unit ?? ""}`,
            })}
          </div>
        ) : null,
      )}
      {others.length > 0 && (
        <>
          <PageSection title={t(TOOL_OPTIONS_PAGE.shared)} />
          <ul style={listStyle} data-tool-options-shared="">
            {others.map((u) => (
              <li key={u.id} data-tool-options-user={u.id}>
                {t(TOOL_OPTIONS_PAGE.sharesNext, { tool: u.title })}
              </li>
            ))}
          </ul>
        </>
      )}
      <PageNote>
        <span data-tool-options-note="">
          {t(TOOL_OPTIONS_PAGE.unchanged)} {t(TOOL_OPTIONS_PAGE.session)}
        </span>
      </PageNote>
      <button
        type="button"
        data-tool-options-reset={set.key}
        disabled={changed === 0}
        onClick={() => settings.reset(set.key)}
        className="pg-outline-button"
        style={{ marginTop: 12 }}
      >
        {t(TOOL_OPTIONS_PAGE.reset)}
      </button>
    </div>
  );
}

const rowStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  padding: "8px 0",
} as const;

const fieldsStyle = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding: "8px 0",
} as const;

const hintStyle = {
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-text-secondary)",
} as const;

const listStyle = { margin: 0, paddingLeft: 16 } as const;
