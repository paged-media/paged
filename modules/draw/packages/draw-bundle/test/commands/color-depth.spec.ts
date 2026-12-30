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

// RECOLOR ARTWORK and the IMAGE TRACE presets / re-trace (WP6.5, WP6.6) with
// NO ENGINE: what each command decides and sends. What a recolour does is the
// engine's own test (`paged-canvas`, `tests/it/colors.rs`).

import { describe, expect, it } from "bun:test";

import type { ElementId, Mutation } from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import {
  presetMatching,
  recolorSettingsFrom,
  tracePresetFrom,
  tracePresetOptions,
  traceOptionsFrom,
  RECOLOR_PANEL_ID,
  TRACE_DEFAULTS,
  TRACE_PRESET_IDS,
} from "../../src";
import { pngBytes } from "../fixtures/build-idml";
import { ringPixels } from "../fixtures/corpus";
import { pngDecodeImage } from "../headless/png-decoder";
import { rectEl, unitRig, type FakeElement } from "./unit-kit";

const C = "media.paged.draw.command";
const A = { kind: "polygon", id: "ua" } as ElementId;

const ops = (sent: Mutation[], op: string) =>
  sent.filter((m) => m.op === op) as {
    op: string;
    args: Record<string, unknown>;
  }[];

describe("paged.draw commands, no engine — Recolor Artwork", () => {
  const rig = (selection: ElementId[]) =>
    unitRig([rectEl("polygon", "ua", [100, 100, 200, 200])], {
      selection,
      shell: true,
    });

  it("the command is one operation with the settings of its payload", async () => {
    covers("command:media.paged.draw.command.recolorArtwork");
    const r = rig([A]);
    await r.run(`${C}.recolorArtwork`, { mode: "reduce", count: 3 });
    expect(r.sent()).toMatchObject([
      {
        op: "recolorArtwork",
        args: { items: [A], settings: { way: "reduce", count: 3 } },
      },
    ]);
  });

  it("with nothing selected it sends nothing", async () => {
    const r = rig([]);
    await r.run(`${C}.recolorArtwork`, {});
    expect(r.sent()).toEqual([]);
  });

  it("the “…” row raises the Recolor Artwork panel and writes nothing", async () => {
    covers("command:media.paged.draw.command.recolorArtworkOptions");
    const r = rig([A]);
    await r.run(`${C}.recolorArtworkOptions`);
    expect(r.opened).toEqual([RECOLOR_PANEL_ID]);
    expect(r.sent()).toEqual([]);
  });

  it("the settings come from a payload: a record or a list of pairs, a rule by its name", () => {
    expect(
      recolorSettingsFrom({ map: [{ from: "a", to: "#fff" }] }),
    ).toMatchObject({ map: [{ from: "a", to: "#ffffff" }] });
    expect(recolorSettingsFrom({ map: { a: "#fff" } })).toMatchObject({
      map: [{ from: "a", to: "#ffffff" }],
    });
    expect(recolorSettingsFrom({ mode: "reduce", count: 2 }).count).toBe(2);
    expect(recolorSettingsFrom({ rule: "nope" }).rule).toBeUndefined();
  });
});

describe("Image Trace presets (WP6.6) — the mapping", () => {
  it("every preset is a full option set; the named ones map to their modes", () => {
    for (const id of TRACE_PRESET_IDS) {
      const o = tracePresetOptions(id);
      expect(Object.keys(o).sort()).toEqual(Object.keys(TRACE_DEFAULTS).sort());
      expect(presetMatching(o)).toBe(id);
    }
    expect(tracePresetOptions("lineArt").mode).toBe("centerline");
    expect(tracePresetOptions("technicalDrawing")).toMatchObject({
      mode: "centerline",
      pathMode: "polygon",
    });
    expect(tracePresetOptions("colors3").maxColors).toBe(3);
    expect(tracePresetOptions("colors6").maxColors).toBe(6);
    expect(tracePresetOptions("colors16").maxColors).toBe(16);
    expect(tracePresetOptions("shadesOfGray")).toMatchObject({
      grayscale: true,
      maxColors: 8,
    });
    expect(tracePresetOptions("silhouettes").mode).toBe("bw");
    expect(tracePresetOptions("highFidelityPhoto").colorPrecision).toBe(8);
    expect(tracePresetOptions("default")).toEqual(TRACE_DEFAULTS);
  });

  it("a payload's preset is the base its other keys override", () => {
    const o = traceOptionsFrom({ preset: "colors6", maxColors: 5 });
    expect(o.maxColors).toBe(5);
    expect(o.colorPrecision).toBe(8);
    expect(tracePresetFrom({ preset: "colors6" })).toBe("colors6");
    expect(tracePresetFrom({ preset: "x" })).toBeNull();
    expect(presetMatching(o)).toBeNull();
    // Without a preset the record's options are the base (a re-trace).
    expect(
      traceOptionsFrom({ filterSpeckle: 9 }, tracePresetOptions("lineArt"))
        .mode,
    ).toBe("centerline");
  });
});

describe("paged.draw commands, no engine — Image Trace options and Re-trace", () => {
  const IMAGE = { kind: "rectangle", id: "uimg" } as ElementId;
  const PNG = pngBytes(48, 48, ringPixels(48));
  const image: FakeElement = rectEl("rectangle", "uimg", [100, 100, 196, 196]);
  const bytesReply = (m: { kind: string }) =>
    m.kind === "requestPlacedAssetBytes"
      ? {
          kind: "placedAssetBytes",
          payload: {
            elementId: "uimg",
            found: true,
            uri: "file:ring-48.png",
            width: 48,
            height: 48,
            encoded: Array.from(PNG),
          },
        }
      : undefined;

  it("the “…” row raises the Image Trace panel and writes nothing", async () => {
    covers("command:media.paged.draw.command.imageTraceOptions");
    const r = unitRig([image], { selection: [IMAGE], shell: true });
    await r.run(`${C}.imageTraceOptions`);
    expect(r.opened).toEqual(["media.paged.draw.panel.imageTrace"]);
    expect(r.sent()).toEqual([]);
  });

  it("Re-trace refuses an image that was never traced, and replaces a trace in ONE batch", async () => {
    covers("command:media.paged.draw.command.retraceImage");
    {
      const r = unitRig([image], {
        selection: [IMAGE],
        decodeImage: pngDecodeImage,
        reply: bytesReply as never,
      });
      const geometry = r.fake.editor.client.elementGeometry.bind(
        r.fake.editor.client,
      );
      (r.fake.editor.client as { elementGeometry: unknown }).elementGeometry =
        async (ids: ElementId[]) =>
          (await geometry(ids)).map((g) => ({ ...g, hasImage: true }));
      await r.run(`${C}.retraceImage`);
      expect(r.sent()).toEqual([]);
      expect(r.logs.join("\n")).toContain("has not been traced yet");
      await r.run(`${C}.imageTrace`, { preset: "blackAndWhiteLogo" });
      expect(r.steps()).toBe(1);
      r.reset();
      r.fake.setSelection([IMAGE]);
      // The fake keeps no paint, so nothing shows the trace is untouched:
      // it is not replaced unasked (ADR 377).
      await r.run(`${C}.retraceImage`, { preset: "lineArt" });
      expect(r.sent()).toEqual([]);
      await r.run(`${C}.retraceImage`, {
        preset: "lineArt",
        replaceEdited: true,
      });
      expect(r.steps()).toBe(1);
      expect(r.sent()).toHaveLength(1);
      const leaves = r.leaves();
      expect(ops(leaves, "insertPath").length).toBeGreaterThan(0);
      expect(ops(leaves, "deleteFrame").length).toBeGreaterThan(0);
      // Centreline strokes (the ring is a drawn LOOP, so its one stroke is
      // closed): a stroke weight, and no fill.
      const writes = ops(leaves, "setElementProperty");
      expect(writes.some((w) => w.args.path === "frameStrokeWeight")).toBe(
        true,
      );
      expect(
        writes
          .filter((w) => w.args.path === "frameFillColor")
          .every((w) => (w.args.value as { value: unknown }).value === null),
      ).toBe(true);
    }
  });
});
