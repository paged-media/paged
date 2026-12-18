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

// Extensions ADR 348 amendment 2 (Direct Layout C1) — the control-bar
// controls: contribute.control and contribute.controlGroup, their contexts
// (the host's layout contexts or the bundle's own edit contexts), their
// shape, the probes, the harness's record, and the new optional fields of
// a tool, a tool option and a gesture handler.

import { describe, expect, it } from "bun:test";

import type {
  ControlContribution,
  ControlGroupContribution,
  EditContextContribution,
  GestureHandler,
  PluginManifest,
  ToolContribution,
  ToolOptionField,
} from "@paged-media/plugin-api";

import {
  controlShapeProblem,
  createBundleHost,
  HOST_LAYOUT_CONTEXT,
} from "../src/host-impl";
import { contributeEditContext } from "../src/edit-context";
import { createHeadlessHost } from "../src/harness";
import { makeFakeEditor } from "./fake-editor";
import { silentConsole as silent } from "../src/testing";

const MANIFEST: PluginManifest = {
  id: "media.paged.test",
  name: "test",
  version: "1.0.0",
  apiVersion: "^0.2",
  capabilities: { document: { read: "broad", write: "broad" } },
  contributes: {
    editContexts: [{ type: "maskEdit", entry: "doubleClick" }],
  },
} as PluginManifest;

const maskContext: EditContextContribution = {
  type: "maskEdit",
  entry: "doubleClick",
  matches: () => true,
};

function withRegistries() {
  const fake = makeFakeEditor();
  const controls: ControlContribution[] = [];
  const groups: ControlGroupContribution[] = [];
  const regs = fake.editor.registries as unknown as Record<string, unknown>;
  const recording = <T>(into: T[]) => ({
    register(c: T) {
      into.push(c);
      return {
        dispose() {
          into.splice(into.indexOf(c), 1);
        },
      };
    },
  });
  regs.controls = recording(controls);
  regs.controlGroups = recording(groups);
  return { fake, controls, groups };
}

const fractions: ControlContribution = {
  id: "media.paged.test.fractions",
  label: "Fractions",
  contexts: ["paged.layout.text"],
  group: "media.paged.test.opentype",
  property: "characterOtfFeatures",
  type: "toggle",
  priority: 0,
  aliases: ["1/2"],
  expandedSurface: { panel: "paged.character", section: "OpenType" },
};

const opentype: ControlGroupContribution = {
  id: "media.paged.test.opentype",
  label: "OpenType",
  contexts: ["paged.layout.text"],
  priority: 30,
  collapse: "more",
  detail: { panel: "paged.character", section: "OpenType" },
  compact: { hides: ["media.paged.test.fractions"] },
};

describe("contribute.control / controlGroup", () => {
  it("register a host-context control and group through the host registries", () => {
    const { fake, controls, groups } = withRegistries();
    const { host } = createBundleHost(() => fake.editor, MANIFEST, {
      console: silent,
    });
    expect(host.supports("contribute.control@1")).toBe(true);
    expect(host.supports("contribute.controlGroup@1")).toBe(true);
    expect(host.supports("controlBar.controls@1")).toBe(true);
    const g = host.contribute.controlGroup(opentype);
    const c = host.contribute.control(fractions);
    expect(groups).toEqual([opentype]);
    expect(controls).toEqual([fractions]);
    c.dispose();
    g.dispose();
    expect(controls).toEqual([]);
    expect(groups).toEqual([]);
  });

  it("a control in the bundle's own edit context borrows its declaration", () => {
    const { fake, controls } = withRegistries();
    const { host } = createBundleHost(() => fake.editor, MANIFEST, {
      console: silent,
    });
    const brush: ControlContribution = {
      id: "media.paged.test.brush",
      label: "Brush",
      contexts: ["maskEdit"],
      group: "media.paged.test.mask",
      type: "custom",
      render: () => null,
    };
    expect(() => host.contribute.control(brush)).toThrow(
      /no such edit context/,
    );
    contributeEditContext(host, maskContext);
    host.contribute.control(brush);
    expect(controls.map((c) => c.id)).toEqual(["media.paged.test.brush"]);
  });

  it("refuse a foreign id, no context, a context of another bundle and a bad shape", () => {
    const { fake } = withRegistries();
    const { host } = createBundleHost(() => fake.editor, MANIFEST, {
      console: silent,
    });
    expect(() =>
      host.contribute.control({ ...fractions, id: "media.other.fractions" }),
    ).toThrow();
    expect(() =>
      host.contribute.control({ ...fractions, contexts: [] }),
    ).toThrow(/at least one context/);
    expect(() =>
      host.contribute.control({ ...fractions, contexts: ["wordDocument"] }),
    ).toThrow();
    expect(() =>
      host.contribute.control({ ...fractions, command: "paged.x" }),
    ).toThrow(/not both/);
    expect(() =>
      host.contribute.controlGroup({ ...opentype, label: " " }),
    ).toThrow(/needs a label/);
  });

  it("the shape rules: one door or a render; custom draws itself; an action runs a command", () => {
    const base = {
      id: "a.b.c",
      label: "C",
      contexts: [`${HOST_LAYOUT_CONTEXT}object`],
      group: "a.b",
    };
    expect(
      controlShapeProblem({ ...base, type: "number", property: "p" }),
    ).toBe(null);
    expect(controlShapeProblem({ ...base, type: "number" })).toMatch(
      /property, command or render/,
    );
    expect(
      controlShapeProblem({ ...base, type: "custom", property: "p" }),
    ).toMatch(/needs render/);
    expect(
      controlShapeProblem({ ...base, type: "action", render: () => null }),
    ).toBe(null);
    expect(
      controlShapeProblem({ ...base, type: "action", property: "p" }),
    ).toMatch(/needs a command/);
    expect(
      controlShapeProblem({ ...base, type: "dial" as "number", property: "p" }),
    ).toMatch(/unknown type/);
  });

  it("without registries they register nothing and the dynamic probe says so", () => {
    const fake = makeFakeEditor();
    const { host } = createBundleHost(() => fake.editor, MANIFEST, {
      console: silent,
    });
    expect(host.supports("controlBar.controls@1")).toBe(false);
    expect(() => host.contribute.control(fractions).dispose()).not.toThrow();
    expect(() =>
      host.contribute.controlGroup(opentype).dispose(),
    ).not.toThrow();
  });

  it("the headless harness records them", async () => {
    const { defineBundle } = await import("../src/define-bundle");
    const live = await createHeadlessHost({ console: silent });
    try {
      live.loadBundle(
        defineBundle({
          manifest: MANIFEST,
          activate(h) {
            expect(h.supports("controlBar.controls@1")).toBe(true);
            h.contribute.controlGroup(opentype);
            h.contribute.control(fractions);
            return { dispose() {} };
          },
        }),
      );
      expect(live.controlsContributed().map((c) => c.id)).toEqual([
        fractions.id,
      ]);
      expect(live.controlGroupsContributed().map((g) => g.id)).toEqual([
        opentype.id,
      ]);
    } finally {
      live.dispose();
    }
  });
});

describe("the tool, tool option and gesture fields of C1", () => {
  it("are optional and typed: a polygon's star inset shows only for stars, with presets and a readout", () => {
    const inset: ToolOptionField = {
      kind: "number",
      key: "inset",
      label: "Star inset",
      unit: "%",
      when: { key: "shape", is: "star" },
      preset: [{ label: "Sharp", values: { inset: 60, sides: 5 } }],
    };
    const distance: ToolOptionField = {
      kind: "number",
      key: "distance",
      label: "Distance",
      readout: true,
    };
    const tool: ToolContribution = {
      id: "media.paged.test.polygon",
      title: "Polygon",
      icon: "tool-polygon",
      group: "media.paged.test.shapes",
      section: "drawType",
      family: "Shape tools",
      subsection: "Polygons",
      hint: "Drag to draw a polygon; Shift keeps it regular",
      options: {
        toolId: "media.paged.test.polygon",
        fields: [inset, distance],
      },
    };
    expect(tool.options?.fields.map((f) => f.when?.key ?? null)).toEqual([
      "shape",
      null,
    ]);
    const handler: Pick<GestureHandler, "hints"> = {
      hints: (state) =>
        state.phase === "loaded"
          ? [{ label: "Click a frame or draw one" }, { label: "Esc to cancel" }]
          : state.modifiers.includes("shift")
            ? [{ label: "Keeps proportions", keys: ["shift"] }]
            : [],
    };
    expect(handler.hints?.({ phase: "loaded", modifiers: [] })).toHaveLength(2);
    expect(
      handler.hints?.({ phase: "dragging", modifiers: ["shift"] })?.[0]?.keys,
    ).toEqual(["shift"]);
  });
});
