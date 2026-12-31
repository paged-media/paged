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

// RECOLOR ARTWORK and IMAGE TRACE (WP6.5, WP6.6) with NO ENGINE: what each
// command decides and sends. What they do is the engine's own test
// (`paged-canvas`, `tests/it/colors.rs` and `image_traces.rs`).

import { describe, expect, it } from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import {
  recolorSettingsFrom,
  traceSettingsFrom,
  RECOLOR_PANEL_ID,
} from "../../src";
import { rectEl, unitRig, type FakeElement } from "./unit-kit";

const C = "media.paged.draw.command";
const A = { kind: "polygon", id: "ua" } as ElementId;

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

describe("paged.draw commands, no engine — Image Trace", () => {
  const IMAGE = { kind: "rectangle", id: "uimg" } as ElementId;
  const image: FakeElement = rectEl("rectangle", "uimg", [100, 100, 196, 196]);
  const TRACED = {
    item: IMAGE,
    uri: "file:ring-48.png",
    settings: { mode: "bw", maxRegions: 1500 },
    live: false,
    changed: false,
    source: [48, 48],
    size: [48, 48],
    scale: 1,
    truncated: 0,
    regions: [{ kind: "polygon", id: "u9" }],
    edited: 0,
    removed: 0,
    unknown: 0,
    groupEdited: false,
  };
  /** A rig whose document answers the two lookups with these. */
  const rig = (traces: object[], refusal?: string) =>
    unitRig([image], {
      selection: [IMAGE],
      shell: true,
      lookups: {
        imageTraces: traces,
        tracePlan: {
          settings: {},
          item: IMAGE,
          ...(refusal ? { refusal } : {}),
        },
      },
    });

  it("the “…” row raises the Image Trace panel and writes nothing", async () => {
    covers("command:media.paged.draw.command.imageTraceOptions");
    const r = rig([]);
    await r.run(`${C}.imageTraceOptions`);
    expect(r.opened).toEqual(["media.paged.draw.panel.imageTrace"]);
    expect(r.sent()).toEqual([]);
  });

  it("a payload gives the settings it names and nothing else", () => {
    expect(
      traceSettingsFrom({ preset: "colors6", maxColors: 5, live: true }),
    ).toEqual({ preset: "colors6", maxColors: 5 });
    expect(traceSettingsFrom(undefined)).toEqual({});
  });

  it("Image Trace is one operation that keeps an older trace, from the default preset", async () => {
    covers("command:media.paged.draw.command.imageTrace");
    const r = rig([TRACED]);
    await r.run(`${C}.imageTrace`, { mode: "bw" });
    const args = {
      item: IMAGE,
      settings: { preset: "default", mode: "bw" },
      live: false,
      copy: true,
    };
    expect(r.sent()).toEqual([{ op: "traceImage", args }] as never);
  });

  it("a picture the plan refuses is not sent", async () => {
    const r = rig([], "traceImage: uimg: it has no picture that can be read");
    await r.run(`${C}.imageTrace`);
    expect(r.sent()).toEqual([]);
    expect(r.logs.join("\n")).toContain("no picture that can be read");
  });

  it("Re-trace refuses what was not traced, and an edited trace until it is asked for", async () => {
    covers("command:media.paged.draw.command.retraceImage");
    const none = rig([]);
    await none.run(`${C}.retraceImage`);
    expect(none.sent()).toEqual([]);
    expect(none.logs.join("\n")).toContain("not a traced image");

    const edited = rig([{ ...TRACED, edited: 1 }]);
    await edited.run(`${C}.retraceImage`, { preset: "lineArt" });
    expect(edited.sent()).toEqual([]);
    await edited.run(`${C}.retraceImage`, {
      preset: "lineArt",
      replaceEdited: true,
    });
    const args = {
      item: IMAGE,
      settings: { preset: "lineArt" },
      replaceEdited: true,
    };
    expect(edited.sent()).toEqual([{ op: "traceImage", args }] as never);
  });
});
