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

// GRAPHIC STYLES: the commands over the engine's operations (engine ADR 1559),
// through the real engine. What a style holds, how it follows and what a kind
// cannot take are the engine's own tests (`paged-canvas`,
// `tests/it/graphic_styles.rs`); here each command does its one step, answers
// what it should and says why it did not. [plugin-draw.graphic-styles]

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";
import { t } from "@paged-media/strings";
import { covers } from "@paged-media/test-kit";

import {
  appearancesOf,
  drawBundle,
  graphicStyleRowLabel,
  graphicStyles,
  GRAPHIC_STYLES_COMMAND_CATEGORY,
  GRAPHIC_STYLES_COMMAND_IDS,
  GRAPHIC_STYLES_NOTE,
  GRAPHIC_STYLES_PANEL_ID,
  objectStackMutation,
  readObjectStack,
} from "../../src";
import { packageWithSpread } from "../fixtures/build-idml";
import { poly, squareItem } from "../panels/panel-document";
import { layersMutation, layersOf } from "./layers";
import { openHost } from "./host";

const C = "media.paged.draw.command";
const A = poly("a");
const B = poly("b");
const DOC = () =>
  packageWithSpread(
    squareItem("a", 100, 100, 100) + squareItem("b", 300, 100, 100),
  );

describe("graphic styles [plugin-draw.graphic-styles]", () => {
  let h: HeadlessHost;
  beforeAll(async () => {
    h = await openHost();
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());
  beforeEach(async () => {
    await h.load(DOC());
    await h.host.selection.set([]);
  });

  const run = async (
    id: string,
    payload?: unknown,
    selection?: ElementId[],
  ): Promise<unknown> => {
    if (selection) await h.host.selection.set(selection);
    const command = h.contributions.find(
      (c) => c.kind === "command" && c.id === `${C}.${id}`,
    )!.value as { handler: (p: unknown, a: unknown) => Promise<unknown> };
    return command.handler(undefined, payload);
  };
  const steps = async () => (await h.host.document.undoLog()).undoLen;
  const link = async (id: ElementId) => {
    const [look] = await appearancesOf(h.host, [id]);
    return look?.style ? [look.style, look.changed ?? false] : null;
  };
  const kinds = async (id: ElementId) =>
    (await layersOf(h.host, id)).map((l) => l.kind);

  /** Give `id` a second stroke and a zig zag. */
  const dress = (id: ElementId) =>
    h.host.document.mutate({
      op: "batch",
      args: {
        ops: [
          layersMutation(id, [
            { kind: "frameFill" },
            { kind: "frameStroke" },
            { kind: "stroke", color: "Color/Black", weight: 6, opacityPct: 50 },
          ]),
          objectStackMutation(id, [
            { kind: "zigZag", enabled: true, size: 4, ridges: 3 },
          ]),
        ],
      },
    } as never);
  const weigh = (id: ElementId, value: number) =>
    h.host.document.mutate({
      op: "setElementProperty",
      args: {
        elementId: id,
        path: "frameStrokeWeight",
        value: { type: "length", value },
      },
    });

  it("registers its commands and the panel on the right", () => {
    const registered = h.contributions.filter(
      (c) =>
        c.kind === "command" &&
        (c.value as { category?: string }).category ===
          GRAPHIC_STYLES_COMMAND_CATEGORY,
    );
    expect(registered.map((c) => c.id)).toEqual(GRAPHIC_STYLES_COMMAND_IDS);
    const panel = h
      .panelsContributed()
      .find((p) => p.id === GRAPHIC_STYLES_PANEL_ID);
    expect(panel).toMatchObject({
      title: "Graphic styles",
      defaultDock: "right",
    });
  });

  it("save, apply, redefine, break link, rename and delete are one undo step each", async () => {
    await dress(A);
    const start = await steps();
    await run("saveGraphicStyle", { name: "Zig" }, [A]);
    const [style] = await graphicStyles(h.host);
    expect(style).toMatchObject({ name: "Zig", usedBy: [{ item: A }] });
    expect(await link(A)).toEqual([style!.id, false]);
    const styleId = style!.id;

    await run("applyGraphicStyle", { styleId }, [B]);
    expect(await steps()).toBe(start + 2);
    expect(await kinds(B)).toEqual(["frameFill", "frameStroke", "stroke"]);
    expect((await readObjectStack(h.host, B))!.map((e) => e.kind)).toEqual([
      "zigZag",
    ]);
    expect(await link(B)).toEqual([styleId, false]);

    // Edited directly: still linked, and told apart.
    await weigh(B, 9);
    expect(await link(B)).toEqual([styleId, true]);
    await run("redefineGraphicStyle", { styleId }, [B]);
    expect(await steps()).toBe(start + 4);
    expect(await link(A)).toEqual([styleId, false]);
    expect((await appearancesOf(h.host, [A]))[0]!.strokes).toMatchObject([
      { weight: 6, opacity: 50 },
    ]);

    await run("breakGraphicStyleLink", undefined, [B]);
    expect(await link(B)).toBeNull();
    expect(await kinds(B)).toEqual(["frameFill", "frameStroke", "stroke"]);

    await run("renameGraphicStyle", { styleId, name: "Zag" });
    expect((await graphicStyles(h.host))[0]!.name).toBe("Zag");
    await run("deleteGraphicStyle", { styleId });
    expect(await steps()).toBe(start + 7);
    expect(await graphicStyles(h.host)).toEqual([]);
    expect(await link(A)).toBeNull();
    expect(await kinds(A)).toEqual(["frameFill", "frameStroke", "stroke"]);

    // The library is undone with the rest.
    await h.host.document.undo();
    expect((await graphicStyles(h.host))[0]!.name).toBe("Zag");
    await h.host.document.undo();
    expect((await graphicStyles(h.host))[0]!.name).toBe("Zig");
  });

  it("export, import and merge", async () => {
    covers("command:media.paged.draw.command.exportGraphicStyles");
    covers("command:media.paged.draw.command.importGraphicStyles");
    covers("command:media.paged.draw.command.mergeGraphicStyles");
    await dress(A);
    await run("saveGraphicStyle", { name: "Zig" }, [A]);
    await run("saveGraphicStyle", { name: "Plain" }, [B]);
    const [zig, plain] = await graphicStyles(h.host);
    const text = (await run("exportGraphicStyles", {
      styles: [zig!.id],
      save: false,
    })) as string;
    expect(JSON.parse(text)).toMatchObject({ paged: "graphicStyles", v: 2 });

    const added = (await run("importGraphicStyles", {
      json: text,
    })) as string[];
    const names = (await graphicStyles(h.host)).map((s) => s.name);
    expect(names).toEqual(["Zig", "Plain", "Zig 2"]);
    expect(added).toEqual([(await graphicStyles(h.host))[2]!.id]);
    await expect(run("importGraphicStyles", { json: "{}" })).rejects.toThrow(
      /no file of graphic styles/,
    );

    const merged = await run("mergeGraphicStyles", {
      styles: [plain!.id, zig!.id],
    });
    const now = await graphicStyles(h.host);
    expect(now.at(-1)).toMatchObject({ id: merged, name: "Plain + Zig" });

    // Without a list, the styles the selection follows; one is not enough.
    await h.host.selection.set([A]);
    expect(await run("mergeGraphicStyles")).toBeNull();
    expect(await run("mergeGraphicStyles", undefined, [A, B])).not.toBeNull();
  });

  it("with nothing selected, no style named or an unknown one, nothing is written", async () => {
    const start = await steps();
    await run("saveGraphicStyle", {}, []);
    await run("breakGraphicStyleLink", undefined, []);
    await run("applyGraphicStyle", {}, [A]);
    await run("applyGraphicStyle", { styleId: "gs-404" }, [A]);
    await run("redefineGraphicStyle", { styleId: "gs-404" }, [A]);
    await run("renameGraphicStyle", { styleId: "gs-404", name: "x" });
    await run("deleteGraphicStyle", { styleId: "gs-404" });
    expect(await steps()).toBe(start);
  });

  it("a row says what the style paints and how many objects a redefine moves", () => {
    const paint = { color: "Color/Black" };
    expect(
      graphicStyleRowLabel({ fills: [paint, paint], strokes: [paint] }, 3),
    ).toBe("2 fills · 1 stroke · 3 linked");
    expect(graphicStyleRowLabel({ fills: [], strokes: [] }, 1)).toBe(
      "no fill or stroke · 1 linked",
    );
  });

  it("the panel's note says how the link works", () => {
    const note = t(GRAPHIC_STYLES_NOTE);
    for (const said of [
      "Redefine updates every linked object",
      "keeps the link and marks the object overridden",
      "the next Redefine replaces that change",
      "Break link keeps the look and drops the link",
      "The library is saved in the document",
      "Lines have no fill",
    ])
      expect(note).toContain(said);
  });
});
