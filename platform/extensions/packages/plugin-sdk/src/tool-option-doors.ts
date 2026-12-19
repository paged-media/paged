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

// A tool's OPTIONS on the control bar (extensions ADR 348, amendments 2 and
// 3; Direct Layout C1 and CB-2c): the shape `contribute.tool` checks before
// it registers a tool whose options name a condition (`when`), a readout or
// presets, and the readout door's check. The host shows a field only while
// its `when` holds, draws a readout read-only, and offers presets beside the
// field; a condition on a key the spec does not have would hide a field
// forever, and a preset that writes a readout or an unknown key would set
// what the user never chose.

import type {
  Disposable,
  ToolContribution,
  ToolOptionField,
  ToolOptionsSpec,
  ToolSettingValue,
  ToolsSurface,
} from "@paged-media/plugin-api";

import { toDisposable, type DisposableStore } from "./disposables.js";

/** The host's tool-options store: the values its tool-options UI holds per
 *  tool id, a change subscription, and the readouts' write. */
export interface ToolSettingsBackend {
  get(toolId: string): Record<string, ToolSettingValue>;
  subscribe(toolId: string, listener: () => void): () => void;
  /** Write one value (extensions ADR 348, amendment 3): the readout door,
   *  `host.tools.setReadout`, writes through it. Absent: readouts do
   *  nothing and `supports("tools.readouts@1")` is false. */
  set?(toolId: string, key: string, value: ToolSettingValue): void;
}

/** What is wrong with a tool's options, or null. */
export function toolOptionsProblem(
  spec: ToolOptionsSpec | undefined,
): string | null {
  if (!spec) return null;
  if (typeof spec.toolId !== "string" || spec.toolId === "")
    return "options need a toolId (the settings namespace)";
  const byKey = new Map<string, ToolOptionField>();
  for (const field of spec.fields) {
    if (typeof field.key !== "string" || field.key === "")
      return "an option field needs a key";
    if (byKey.has(field.key)) return `option key "${field.key}" is repeated`;
    byKey.set(field.key, field);
  }
  for (const field of spec.fields) {
    const when = field.when;
    if (when) {
      if (when.key === field.key)
        return `option "${field.key}" cannot depend on itself`;
      if (!byKey.has(when.key))
        return `option "${field.key}" depends on "${when.key}", which the options do not have`;
      const values = Array.isArray(when.is) ? when.is : [when.is];
      if (values.length === 0)
        return `option "${field.key}" depends on no value of "${when.key}"`;
    }
    if (field.readout && field.preset && field.preset.length > 0)
      return `readout "${field.key}" cannot offer presets`;
    if (
      field.kind === "select" &&
      field.default !== undefined &&
      !field.options.some((o) => o.value === field.default)
    )
      return `option "${field.key}" defaults to "${field.default}", which it does not offer`;
    for (const preset of field.preset ?? []) {
      if (typeof preset.label !== "string" || preset.label.trim() === "")
        return `a preset of "${field.key}" needs a label`;
      for (const key of Object.keys(preset.values)) {
        const target = byKey.get(key);
        if (!target)
          return `preset "${preset.label}" writes "${key}", which the options do not have`;
        if (target.readout)
          return `preset "${preset.label}" writes the readout "${key}"`;
      }
    }
  }
  return null;
}

/** Whether `key` is a readout of an options spec named `toolId` among
 *  `tools` (the registry's): the one key the readout door may write. */
export function isReadoutKey(
  tools: readonly Pick<ToolContribution, "options">[],
  toolId: string,
  key: string,
): boolean {
  return tools.some(
    (t) =>
      t.options?.toolId === toolId &&
      t.options.fields.some((f) => f.key === key && f.readout === true),
  );
}

/**
 * One bundle host's tool doors: the check `contribute.tool` runs, the
 * bundle's own tools (what the readout door writes for), and the `tools`
 * surface. Namespaced like every tool id: a bundle cannot read another
 * plugin's tool state, and a readout key the options do not declare
 * `readout` is refused, so the door never sets an option the user chose.
 */
export function createToolDoors(
  backend: ToolSettingsBackend | undefined,
  store: DisposableStore,
) {
  const own: ToolContribution[] = [];
  return {
    /** Throws when `c`'s options name a field they do not have. */
    check(c: ToolContribution): void {
      const problem = toolOptionsProblem(c.options);
      if (problem)
        throw new Error(`plugin-api: contribute.tool("${c.id}") — ${problem}`);
    },
    /** `c` is one of the bundle's tools while `registration` lives. */
    track(c: ToolContribution, registration: Disposable): Disposable {
      own.push(c);
      return toDisposable(() => {
        const at = own.indexOf(c);
        if (at >= 0) own.splice(at, 1);
        registration.dispose();
      });
    },
    /** The `tools` surface; `assertNamespaced` refuses a foreign id. */
    surface(
      assertNamespaced: (id: string, kind: string) => void,
    ): ToolsSurface {
      return {
        settings(toolId) {
          assertNamespaced(toolId, "tools.settings tool");
          return { ...(backend?.get(toolId) ?? {}) };
        },
        onDidChangeSettings(toolId, listener) {
          assertNamespaced(toolId, "tools.onDidChangeSettings tool");
          if (!backend) return store.add(toDisposable(() => {}));
          const off = backend.subscribe(toolId, () =>
            listener({ ...backend.get(toolId) }),
          );
          return store.add(toDisposable(off));
        },
        setReadout(toolId, key, value) {
          assertNamespaced(toolId, "tools.setReadout tool");
          if (!isReadoutKey(own, toolId, key))
            throw new Error(
              `plugin-api: tools.setReadout("${toolId}", "${key}") — the ` +
                `tool's options declare no readout "${key}"`,
            );
          backend?.set?.(toolId, key, value);
        },
      };
    },
  };
}
