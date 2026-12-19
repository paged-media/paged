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

// Extensions ADR 348 amendment 3 (Direct Layout CB-2c) — a tool's options on
// the control bar: the shape `contribute.tool` checks (a condition, a
// readout and presets name fields the spec has), the readout door
// `host.tools.setReadout` and its probe, a family's note, and the gesture
// DSL's `hints()`, which asks a handler for the phase the input reached.

import { describe, expect, it } from "bun:test";

import type {
  GestureHandler,
  PluginManifest,
  ToolContribution,
  ToolOptionsSpec,
} from "@paged-media/plugin-api";

import { createBundleHost } from "../src/host-impl";
import { inMemoryToolSettings } from "../src/harness";
import { gestures } from "../src/gesture-driver";
import { createFakeEditor } from "../src/fake-editor";
import { isReadoutKey, toolOptionsProblem } from "../src/tool-option-doors";
import { makeFakeEditor } from "./fake-editor";
import { silentConsole as silent } from "../src/testing";

const MEASURE = "media.paged.test.tool.measure";

const MANIFEST: PluginManifest = {
  id: "media.paged.test",
  name: "test",
  version: "1.0.0",
  apiVersion: "^0.2",
  capabilities: { document: { read: "broad", write: "broad" } },
  contributes: { tools: [MEASURE] },
} as PluginManifest;

const spec = (fields: ToolOptionsSpec["fields"]): ToolOptionsSpec => ({
  toolId: MEASURE,
  fields,
});

const STAR_OPTIONS = spec([
  { kind: "number", key: "sides", label: "Sides" },
  { kind: "toggle", key: "star", label: "Star" },
  {
    kind: "number",
    key: "inset",
    label: "Inset",
    when: { key: "star", is: true },
    preset: [{ label: "Sharp", values: { inset: 60, sides: 5 } }],
  },
  { kind: "number", key: "distance", label: "Distance", readout: true },
]);

describe("toolOptionsProblem", () => {
  it("accepts a condition, presets and a readout on fields the spec has", () => {
    expect(toolOptionsProblem(STAR_OPTIONS)).toBeNull();
    expect(toolOptionsProblem(undefined)).toBeNull();
  });

  it("refuses a condition on a key the options do not have, or on the field itself", () => {
    expect(
      toolOptionsProblem(
        spec([
          {
            kind: "number",
            key: "inset",
            label: "Inset",
            when: { key: "star", is: true },
          },
        ]),
      ),
    ).toMatch(/depends on "star"/);
    expect(
      toolOptionsProblem(
        spec([
          {
            kind: "toggle",
            key: "star",
            label: "Star",
            when: { key: "star", is: true },
          },
        ]),
      ),
    ).toMatch(/itself/);
    expect(
      toolOptionsProblem(
        spec([
          { kind: "toggle", key: "star", label: "Star" },
          {
            kind: "number",
            key: "inset",
            label: "Inset",
            when: { key: "star", is: [] },
          },
        ]),
      ),
    ).toMatch(/no value/);
  });

  it("accepts a default of each kind, and refuses a select's default it does not offer (ADR 348, amendment 7)", () => {
    const shape = (value: string) =>
      spec([
        { kind: "number", key: "size", label: "Size", min: 1, default: 50 },
        { kind: "toggle", key: "star", label: "Star", default: true },
        {
          kind: "select",
          key: "shape",
          label: "Shape",
          options: [
            { value: "rect", label: "Rectangle" },
            { value: "oval", label: "Oval" },
          ],
          default: value,
        },
      ]);
    expect(toolOptionsProblem(shape("oval"))).toBeNull();
    expect(toolOptionsProblem(shape("star"))).toMatch(
      /defaults to "star", which it does not offer/,
    );
  });

  it("refuses a preset that writes an unknown key or a readout, and presets on a readout", () => {
    expect(
      toolOptionsProblem(
        spec([
          {
            kind: "number",
            key: "size",
            label: "Size",
            preset: [{ label: "A4", values: { size: 1, bleed: 3 } }],
          },
        ]),
      ),
    ).toMatch(/writes "bleed"/);
    expect(
      toolOptionsProblem(
        spec([
          { kind: "number", key: "d", label: "D", readout: true },
          {
            kind: "number",
            key: "size",
            label: "Size",
            preset: [{ label: "A4", values: { d: 1 } }],
          },
        ]),
      ),
    ).toMatch(/readout "d"/);
    expect(
      toolOptionsProblem(
        spec([
          {
            kind: "number",
            key: "d",
            label: "D",
            readout: true,
            preset: [{ label: "Zero", values: { d: 0 } }],
          },
        ]),
      ),
    ).toMatch(/cannot offer presets/);
  });

  it("refuses a repeated key", () => {
    expect(
      toolOptionsProblem(
        spec([
          { kind: "toggle", key: "a", label: "A" },
          { kind: "toggle", key: "a", label: "A again" },
        ]),
      ),
    ).toMatch(/repeated/);
  });
});

describe("contribute.tool and host.tools.setReadout", () => {
  const measure: ToolContribution = {
    id: MEASURE,
    title: "Measure",
    icon: "tool-measure",
    group: "measure",
    section: "modNav",
    family: "Inspect",
    familyHint: "Shift snaps to 45°.",
    options: STAR_OPTIONS,
  };

  it("registers a tool whose options are sound, with its family's note", () => {
    const fake = makeFakeEditor();
    const { host } = createBundleHost(() => fake.editor, MANIFEST, {
      console: silent,
    });
    host.contribute.tool(measure);
    const registered = fake.tools.get(MEASURE) as ToolContribution | undefined;
    expect(registered?.familyHint).toBe("Shift snaps to 45°.");
    expect(registered?.options?.fields[2]?.when).toEqual({
      key: "star",
      is: true,
    });
  });

  it("refuses a tool whose condition names a key its options do not have", () => {
    const fake = makeFakeEditor();
    const { host } = createBundleHost(() => fake.editor, MANIFEST, {
      console: silent,
    });
    expect(() =>
      host.contribute.tool({
        ...measure,
        options: spec([
          {
            kind: "number",
            key: "inset",
            label: "Inset",
            when: { key: "star", is: true },
          },
        ]),
      }),
    ).toThrow(/contribute.tool\("media.paged.test.tool.measure"\) — .*star/);
    expect(
      fake.tools.get(MEASURE) as ToolContribution | undefined,
    ).toBeUndefined();
  });

  it("writes a readout through the host's store, and only a readout", () => {
    const fake = makeFakeEditor();
    const settings = inMemoryToolSettings();
    const { host } = createBundleHost(() => fake.editor, MANIFEST, {
      console: silent,
      toolSettings: settings,
    });
    expect(host.supports("tools.readouts@1")).toBe(true);
    host.contribute.tool(measure);
    const seen: unknown[] = [];
    host.tools.onDidChangeSettings(MEASURE, (s) => seen.push(s));
    host.tools.setReadout(MEASURE, "distance", 12);
    expect(host.tools.settings(MEASURE)).toEqual({ distance: 12 });
    expect(seen).toEqual([{ distance: 12 }]);
    // An option the user chooses is not the tool's to write.
    expect(() => host.tools.setReadout(MEASURE, "sides", 8)).toThrow(
      /declare no readout "sides"/,
    );
    expect(host.tools.settings(MEASURE)).toEqual({ distance: 12 });
    // Another plugin's tool is not this bundle's to write.
    expect(() =>
      host.tools.setReadout("media.paged.draw.tool.pen", "distance", 1),
    ).toThrow(/namespaced/);
  });

  it("does nothing without a store that writes, and says so in the probe", () => {
    const fake = makeFakeEditor();
    const read = inMemoryToolSettings();
    const { host } = createBundleHost(() => fake.editor, MANIFEST, {
      console: silent,
      toolSettings: { get: read.get, subscribe: read.subscribe },
    });
    expect(host.supports("tools.settings@1")).toBe(true);
    expect(host.supports("tools.readouts@1")).toBe(false);
    host.contribute.tool(measure);
    host.tools.setReadout(MEASURE, "distance", 12);
    expect(host.tools.settings(MEASURE)).toEqual({});
  });

  it("isReadoutKey reads the registry's options", () => {
    expect(isReadoutKey([measure], MEASURE, "distance")).toBe(true);
    expect(isReadoutKey([measure], MEASURE, "inset")).toBe(false);
    expect(isReadoutKey([measure], "media.paged.test.other", "distance")).toBe(
      false,
    );
  });
});

describe("the gesture DSL's hints()", () => {
  /** A handler whose instructions follow the phase it is told. */
  const phased = (): GestureHandler => ({
    onActivate() {},
    onDeactivate() {},
    onPointerDown() {},
    onPointerMove() {},
    onPointerUp() {},
    hints: ({ phase, modifiers }) =>
      phase === "dragging"
        ? [
            {
              label: modifiers.includes("shift")
                ? "Release to place a square"
                : "Shift keeps proportions",
              keys: ["shift"],
            },
          ]
        : phase === "pressed"
          ? [{ label: "Drag to size" }]
          : [{ label: "Click a frame or draw one" }],
  });

  it("asks the handler for the phase the input reached and the keys held", async () => {
    const g = gestures(createFakeEditor());
    g.tool(phased);
    expect((await g.hints()).hints.map((h) => h.label)).toEqual([
      "Click a frame or draw one",
    ]);
    g.down([100, 100]);
    expect((await g.hints()).state.phase).toBe("pressed");
    expect((await g.hints()).hints[0]?.label).toBe("Drag to size");
    g.move([180, 160], { mods: ["shift"] });
    const dragging = await g.hints();
    expect(dragging.state).toEqual({ phase: "dragging", modifiers: ["shift"] });
    expect(dragging.hints[0]?.label).toBe("Release to place a square");
    g.up([180, 160], { mods: ["cmd"] });
    const after = await g.hints();
    expect(after.state).toEqual({ phase: "hover", modifiers: ["primary"] });
  });

  it("answers no hints for a handler that gives none", async () => {
    const g = gestures(createFakeEditor());
    g.tool({
      onActivate() {},
      onDeactivate() {},
      onPointerDown() {},
      onPointerMove() {},
      onPointerUp() {},
    });
    expect((await g.hints()).hints).toEqual([]);
  });
});
