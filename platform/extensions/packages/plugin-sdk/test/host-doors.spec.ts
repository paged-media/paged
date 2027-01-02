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

// Host-door coverage for the read/no-op surfaces that had no dedicated
// spec: S-13 text measurement, K-5 shell file picker, W-04 widgets
// fallback, C-2 frame-chain read, C-1 scene-layer contribution. Each
// asserts the door's honest behaviour (estimate / empty / fallback /
// gated registration) so the plugin.api claim is certified.

import { describe, expect, it } from "bun:test";

import type { PluginManifest } from "@paged-media/plugin-api";

import { createBundleHost } from "../src";
import { makeFakeEditor } from "./fake-editor";

import { mapBacking, silentConsole as silent } from "../src/testing";
const manifest = (
  capabilities: PluginManifest["capabilities"] = {},
): PluginManifest => ({
  id: "media.paged.test",
  name: "test",
  version: "1.0.0",
  apiVersion: "^0.2",
  capabilities,
});

function makeHost(
  caps: PluginManifest["capabilities"] = {},
  opts: Record<string, unknown> = {},
) {
  return createBundleHost(() => makeFakeEditor().editor, manifest(caps), {
    console: silent,
    storage: mapBacking(),
    capabilityMode: "enforce",
    ...opts,
  });
}

describe("host doors — measurement / picker / widgets / frame-chain / scene-layer", () => {
  // ── S-13 text measurement (plugin-platform.text-measurement) ────────
  it("text.measureString falls back to an estimate when no host shaper is wired", async () => {
    const { host } = makeHost();
    const m = await host.text.measureString("Helvetica", "Regular", "abcd", 12);
    // ~0.5em advance, 0.8em/0.2em asc/desc — the documented fallback.
    expect(m.advance).toBeCloseTo(4 * 12 * 0.5);
    expect(m.ascender).toBeCloseTo(12 * 0.8);
    expect(m.descender).toBeCloseTo(-12 * 0.2);
    expect(host.supports("text.measure@1")).toBe(false);
  });

  // ── K-5 shell file picker (plugin-platform.file-picker) ─────────────
  it("shell.pickFile resolves empty (honest no-op) when the host provides no picker", async () => {
    const { host } = makeHost();
    expect(await host.shell.pickFile()).toEqual([]);
    expect(host.supports("shell.pickFile@1")).toBe(false);
  });

  // ── W-04 widgets fallback (plugin-platform.host-widgets) ────────────
  it("host.widgets is the bundle-owned fallback when no widget surface is injected", () => {
    const { host } = makeHost();
    expect(host.supports("widgets.codeEditor@1")).toBe(false);
    expect(host.widgets).toBeDefined();
    // The fallback always provides a CodeEditor component (a plain textarea).
    expect(typeof host.widgets.CodeEditor).toBe("function");
  });

  // ── C-2 frame-chain read (plugin-platform.frame-chain-read) ─────────
  it("document.frameChain reads the chain (empty here) behind capabilities.document.read", async () => {
    const { host } = makeHost({ document: { read: "broad" } });
    expect(await host.document.frameChain("story-1")).toEqual([]);
  });

  it("document.dryRun tries a write on a copy and answers the report, a read (engine ADR 1382)", async () => {
    const fake = makeFakeEditor();
    const report = {
      applied: true,
      refused: null,
      created: [],
      removed: [],
      geometry: [],
      outlines: [],
      lines: null,
      revision: 7,
      overset: ["u12"],
      oversetBefore: [],
      pages: 1,
    };
    fake.onSend("requestPreview", () => ({
      kind: "previewed",
      payload: report,
    }));
    const host = (caps: PluginManifest["capabilities"]) =>
      createBundleHost(() => fake.editor, manifest(caps), {
        console: silent,
        storage: mapBacking(),
        capabilityMode: "enforce",
      }).host;
    const reader = host({ document: { read: "broad" } });
    expect(reader.supports("document.dryRun@1")).toBe(true);
    const mutation = { op: "batch", args: { ops: [] } } as never;
    expect(await reader.document.dryRun({ mutation, items: [] })).toEqual(
      report,
    );
    expect(fake.sent.at(-1)).toEqual({
      kind: "requestPreview",
      payload: { mutation, items: [] },
    });
    await expect(
      host({}).document.dryRun({ mutation, items: [] }),
    ).rejects.toThrow();
  });

  it("document.provenance reads where values come from, by path, a read (engine ADR 1389)", async () => {
    const fake = makeFakeEditor();
    const report = {
      items: [
        {
          address: "storyRange:u1@0..4",
          found: true,
          facts: [],
          styles: [],
          mixed: false,
          runs: [],
          unknown: [],
        },
      ],
      docId: "doc-1",
      revision: 3,
    };
    fake.onSend("requestProvenance", () => ({
      kind: "provenance",
      payload: report,
    }));
    const host = (caps: PluginManifest["capabilities"]) =>
      createBundleHost(() => fake.editor, manifest(caps), {
        console: silent,
        storage: mapBacking(),
        capabilityMode: "enforce",
      }).host;
    const reader = host({ document: { read: "broad" } });
    expect(reader.supports("document.provenance@1")).toBe(true);
    const query = {
      items: [{ address: "storyRange:u1@0..4", paths: ["characterFontSize"] }],
    };
    expect(await reader.document.provenance(query)).toEqual(report as never);
    expect(fake.sent.at(-1)).toEqual({
      kind: "requestProvenance",
      payload: query,
    });
    await expect(host({}).document.provenance(query)).rejects.toThrow();
  });

  it("document.lookup and pageDeleteConsequences are reads of the engine's answers (engine ADR 1390)", async () => {
    const fake = makeFakeEditor();
    const answer = {
      kind: "conditionUsage",
      answer: [
        {
          conditionId: "Condition/Print",
          name: "Print",
          visible: true,
          runs: 2,
          characters: 9,
          stories: ["u1"],
        },
      ],
    };
    const consequences = {
      pagesLeft: 3,
      textFrames: 1,
      threads: [
        {
          storyId: "u1",
          framesRemoved: 1,
          framesLeft: 1,
          continuesOnPage: 3,
          excerpt: "Annual report",
        },
      ],
      pictures: [],
      bookmarks: 0,
      hyperlinkDestinations: 1,
    };
    fake.onSend("requestLookup", () => ({ kind: "lookup", payload: answer }));
    fake.onSend("requestPageDeleteConsequences", () => ({
      kind: "pageDeleteConsequences",
      payload: consequences,
    }));
    const host = (caps: PluginManifest["capabilities"]) =>
      createBundleHost(() => fake.editor, manifest(caps), {
        console: silent,
        storage: mapBacking(),
        capabilityMode: "enforce",
      }).host;
    const reader = host({ document: { read: "broad" } });
    expect(reader.supports("document.lookup@1")).toBe(true);
    expect(reader.supports("document.pageDeleteConsequences@1")).toBe(true);
    expect(await reader.document.lookup({ kind: "conditionUsage" })).toEqual(
      answer as never,
    );
    expect(fake.sent.at(-1)).toEqual({
      kind: "requestLookup",
      payload: { kind: "conditionUsage" },
    });
    expect(await reader.document.pageDeleteConsequences(["p2"])).toEqual(
      consequences as never,
    );
    expect(fake.sent.at(-1)).toEqual({
      kind: "requestPageDeleteConsequences",
      payload: { pageIds: ["p2"] },
    });
    await expect(
      host({}).document.lookup({ kind: "conditionUsage" }),
    ).rejects.toThrow();
    await expect(
      host({}).document.pageDeleteConsequences(["p2"]),
    ).rejects.toThrow();
  });

  it("document.inkAt reads the inks at a point off the plate view, a read (engine ADR 1391)", async () => {
    const fake = makeFakeEditor();
    const reading = {
      pageId: "p1",
      point: [10, 20],
      plates: [{ inkId: "cyan", name: "Cyan", isSpot: false, tintPct: 40 }],
      totalPct: 40,
      unmeasuredPct: 0,
    };
    fake.onSend("requestInkAt", () => ({ kind: "inkAt", payload: reading }));
    const host = (caps: PluginManifest["capabilities"]) =>
      createBundleHost(() => fake.editor, manifest(caps), {
        console: silent,
        storage: mapBacking(),
        capabilityMode: "enforce",
      }).host;
    const reader = host({ document: { read: "broad" } });
    expect(reader.supports("document.inkAt@1")).toBe(true);
    expect(await reader.document.inkAt("p1", [10, 20])).toEqual(
      reading as never,
    );
    expect(fake.sent.at(-1)).toEqual({
      kind: "requestInkAt",
      payload: { pageId: "p1", point: [10, 20] },
    });
    await expect(host({}).document.inkAt("p1", [10, 20])).rejects.toThrow();
  });

  it("document.styleImpact answers the newest call; an older one resolves null (engine ADR 1389)", async () => {
    const fake = makeFakeEditor();
    const resolvers: Array<() => void> = [];
    fake.onSend("requestStyleImpact", (payload) => {
      const ticket = (payload as { ticket: number }).ticket;
      return new Promise((resolve) =>
        resolvers.push(() =>
          resolve({
            kind: "styleImpact",
            payload: { ticket, uses: 2 },
          } as never),
        ),
      ) as never;
    });
    const { host } = createBundleHost(
      () => fake.editor,
      manifest({ document: { read: "broad" } }),
      { console: silent, storage: mapBacking(), capabilityMode: "enforce" },
    );
    expect(host.supports("document.styleImpact@1")).toBe(true);
    const older = host.document.styleImpact({ style: "style:paragraph/Body" });
    const newer = host.document.styleImpact({
      style: "style:paragraph/Body",
      change: { path: "characterFontSize", value: 12 },
    });
    await Promise.resolve();
    await Promise.resolve();
    for (const r of resolvers) r();
    expect(await newer).toMatchObject({ ticket: 2, uses: 2 });
    expect(await older).toBeNull();
  });

  it("document.frameChain is gated — refused without capabilities.document.read", async () => {
    const { host } = makeHost();
    await expect(host.document.frameChain("story-1")).rejects.toThrow();
  });

  // ── DOC-03 structured story read (document.readStory@1) ────────────
  // Was a reserved throw "awaiting canvas-wasm v54"; the published wire has
  // carried requestStoryContent since then, and paged.doc's edited save-back
  // silently fell back to the unedited source because supports() said false.
  it("document.storyContent forwards requestStoryContent and is advertised", async () => {
    const fake = makeFakeEditor();
    const { host } = createBundleHost(
      () => fake.editor,
      manifest({ document: { read: "broad" } }),
      {
        console: silent,
        storage: mapBacking(),
        capabilityMode: "enforce",
      },
    );
    expect(host.supports("document.readStory@1")).toBe(true);
    // The fake engine does not answer the kind, so the honest result is null.
    expect(await host.document.storyContent("story-1")).toBeNull();
    expect(fake.sent).toContainEqual({
      kind: "requestStoryContent",
      payload: { storyId: "story-1" },
    });
  });

  it("document.storyContent is gated — refused without capabilities.document.read", async () => {
    const { host } = makeHost();
    await expect(host.document.storyContent("story-1")).rejects.toThrow();
  });

  // ── C-1 scene-layer contribution (plugin-platform.scene-layer) ──────
  it("contribute.sceneLayer registers behind capabilities.rendering ∋ sceneLayer", () => {
    const { host } = makeHost({ rendering: ["sceneLayer"] });
    const layer = host.contribute.sceneLayer();
    expect(layer).toBeDefined();
    layer.dispose();
  });

  it("contribute.sceneLayer is gated — refused without rendering ∋ sceneLayer", () => {
    const { host } = makeHost({ rendering: [] });
    expect(() => host.contribute.sceneLayer()).toThrow();
  });

  // ── a canvas the engine draws a bundle's frames on (engine ADR 1584) ──
  it("contribute.viewSurface passes the canvas to the editor and is let go with the bundle", async () => {
    const fake = makeFakeEditor();
    const opened: unknown[] = [];
    let disposed = 0;
    fake.editor.viewSurfaces = {
      open: (canvas, options) => {
        opened.push([canvas, options.width, options.height]);
        return {
          opened: Promise.resolve("ready"),
          draw: async () => true,
          retry: async () => true,
          dispose: () => void disposed++,
        };
      },
    };
    const { host, dispose } = createBundleHost(
      () => fake.editor,
      manifest({ rendering: ["viewSurface"] }),
      {
        console: silent,
        storage: mapBacking(),
        capabilityMode: "enforce",
      },
    );
    expect(host.supports("rendering.viewSurface@1")).toBe(true);
    const canvas = {} as OffscreenCanvas;
    const surface = host.contribute.viewSurface(canvas, {
      width: 800,
      height: 600,
      onLost: () => {},
    });
    expect(opened).toEqual([[canvas, 800, 600]]);
    expect(await surface.opened).toBe("ready");
    dispose();
    expect(disposed).toBe(1);
  });

  it("contribute.viewSurface without an engine that draws one says so", async () => {
    const { host } = makeHost({ rendering: ["viewSurface"] });
    expect(host.supports("rendering.viewSurface@1")).toBe(false);
    const options = { width: 1, height: 1, onLost: () => {} };
    const surface = host.contribute.viewSurface({} as OffscreenCanvas, options);
    expect(await surface.opened).toBe("engine");
    const none = makeHost({ rendering: [] }).host;
    expect(() =>
      none.contribute.viewSurface({} as OffscreenCanvas, options),
    ).toThrow();
  });

  it("contribute.viewPdf writes through the editor, and refuses without it", async () => {
    const fake = makeFakeEditor();
    const file = {
      bytes: new Uint8Array([37]),
      pages: 1,
      missingFaces: [],
      outlinedFaces: [],
    };
    let disposed = 0;
    const titles: unknown[] = [];
    fake.editor.viewSurfaces = {
      open: () => {
        throw new Error("no canvas is asked for");
      },
      pdf: (options) => {
        titles.push(options.title);
        return {
          add: async () => 1,
          finish: async () => file,
          dispose: () => void disposed++,
        };
      },
    };
    const { host, dispose } = createBundleHost(
      () => fake.editor,
      manifest({ rendering: ["viewSurface"] }),
      { console: silent, storage: mapBacking(), capabilityMode: "enforce" },
    );
    expect(host.supports("rendering.viewPdf@1")).toBe(true);
    const pdf = host.contribute.viewPdf({ title: "Sales" });
    expect(await pdf.add(new Uint8Array(1))).toBe(1);
    expect(await pdf.finish()).toBe(file);
    expect(titles).toEqual(["Sales"]);
    dispose();
    expect(disposed).toBe(1);

    const without = makeHost({ rendering: ["viewSurface"] }).host;
    expect(without.supports("rendering.viewPdf@1")).toBe(false);
    expect(without.contribute.viewPdf().finish()).rejects.toThrow("no PDF");
    const undeclared = makeHost({ rendering: [] }).host;
    expect(() => undeclared.contribute.viewPdf()).toThrow();
  });
});
