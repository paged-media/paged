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
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// THE LAYER GRAPH's glue: the engine facade's layer wire, the session's
// stack lifecycle over the REAL image-js wasm (no navigator.gpu in Node,
// which is exactly the interesting case — a one-layer document and an
// empty added layer both fold trivially and need no device). The
// panel's Layers palette and its SCOPE NOTE are layers-section.dom.test.tsx.
//
// What is NOT here: composited pixels. Every blend is a WGSL dispatch,
// so the pixel proofs live in Rust (image-engine/src/layers.rs's device
// tests) and the undo proofs in image-graph's journal suite.

import { describe, expect, it } from "bun:test";

import { createBundleHost } from "@paged-media/plugin-sdk";
import type { PluginManifest } from "@paged-media/plugin-api";

import manifestJson from "@paged-media/image-manifest/manifest.json";

import {
  EMPTY_LAYER_STACK,
  wrapEngine,
  type ImageWasmModule,
} from "../src/engine";
import { createImageSession } from "../src/session";
import {
  makeFakeEditor,
  mapBacking,
  psdBytes,
  shellStub,
  silentConsole,
} from "./helpers";

function makeHost(fake: ReturnType<typeof makeFakeEditor>) {
  return createBundleHost(() => fake.editor, manifestJson as PluginManifest, {
    console: silentConsole,
    storage: mapBacking(),
    shell: shellStub(),
  });
}

// ── the engine facade's layer wire ───────────────────────────────────

describe("the engine facade's layer doors", () => {
  function fakeWasm() {
    const calls: Array<{ fn: string; args: unknown[] }> = [];
    let list =
      '{"active":1,"layers":[' +
      '{"index":0,"id":1,"name":"Background","visible":true,"locked":false,"opacity":1,"blend":"normal"},' +
      '{"index":1,"id":2,"name":"Pa\\"int","visible":false,"locked":true,"opacity":0.5,"blend":"multiply"}' +
      "]}";
    let history = "null";
    const engine = wrapEngine({
      layers_list: () => list,
      layers_history: () => history,
      layers_open: (...args: unknown[]) => calls.push({ fn: "open", args }),
      layers_add: (...args: unknown[]) => {
        calls.push({ fn: "add", args });
        return 1;
      },
      layers_set_blend: (...args: unknown[]) =>
        calls.push({ fn: "blend", args }),
      layers_undo: async () => "Paint",
    } as unknown as ImageWasmModule);
    return {
      engine,
      calls,
      setList: (v: string) => {
        list = v;
      },
      setHistory: (v: string) => {
        history = v;
      },
    };
  }

  it("maps the stack JSON, escaping and all, BOTTOM-first", () => {
    const { engine } = fakeWasm();
    const s = engine.layers();
    expect(s.active).toBe(1);
    expect(s.layers).toHaveLength(2);
    expect(s.layers[0]).toEqual({
      index: 0,
      id: 1,
      name: "Background",
      visible: true,
      locked: false,
      opacity: 1,
      blend: "normal",
    });
    // The engine escapes names into the JSON; a quote survives intact.
    expect(s.layers[1].name).toBe('Pa"int');
    expect(s.layers[1]).toMatchObject({
      visible: false,
      locked: true,
      opacity: 0.5,
    });
  });

  it("an empty stack reads as the shared EMPTY constant, never undefined", () => {
    const { engine, setList } = fakeWasm();
    setList('{"active":-1,"layers":[]}');
    expect(engine.layers()).toBe(EMPTY_LAYER_STACK);
  });

  it("the history readout is null before a stack is open, and typed after", () => {
    const { engine, setHistory } = fakeWasm();
    expect(engine.layersHistory()).toBeNull();
    setHistory(
      '{"canUndo":true,"canRedo":false,"depth":2,"redoDepth":0,"bytes":1024,' +
        '"maxBytes":268435456,"maxEntries":32,"dropped":3,"generation":7,' +
        '"undoLabel":"Paint","redoLabel":null}',
    );
    expect(engine.layersHistory()).toEqual({
      canUndo: true,
      canRedo: false,
      depth: 2,
      redoDepth: 0,
      bytes: 1024,
      maxBytes: 268435456,
      maxEntries: 32,
      dropped: 3,
      generation: 7,
      undoLabel: "Paint",
      redoLabel: null,
    });
  });

  it("forwards the mutations verbatim", async () => {
    const { engine, calls } = fakeWasm();
    engine.layersOpen(4);
    engine.layerAdd("Paint");
    engine.layerSetBlend(1, "multiply");
    expect(calls).toEqual([
      { fn: "open", args: [4] },
      { fn: "add", args: ["Paint"] },
      { fn: "blend", args: [1, "multiply"] },
    ]);
    expect(await engine.layersUndo()).toBe("Paint");
  });
});

// ── the session, over the REAL engine wasm ───────────────────────────

describe("the layer session (real engine wasm, no GPU in Node)", () => {
  async function ingest() {
    const fake = makeFakeEditor();
    fake.placed.set("u1", psdBytes());
    fake.geometry.set("u1", {
      id: { kind: "rectangle", id: "u1" } as never,
      pageId: "pg1",
      bounds: [0, 0, 100, 200],
    });
    fake.emitSelection([{ kind: "rectangle", id: "u1" }]);
    const handle = makeHost(fake);
    const session = createImageSession(handle.host);
    expect(await session.ingestSelection()).toBe(true);
    return { fake, handle, session };
  }

  it("an ingest opens a one-layer stack — so painting always lands in a layer", async () => {
    const { handle, session } = await ingest();
    const s = session.state();
    expect(s.layers.layers).toHaveLength(1);
    expect(s.layers.active).toBe(0);
    expect(s.layers.layers[0]).toMatchObject({
      name: "Background",
      visible: true,
      locked: false,
      opacity: 1,
      blend: "normal",
    });
    // …and its history starts empty, with the BOUND already stated.
    expect(s.history).toMatchObject({
      canUndo: false,
      canRedo: false,
      depth: 0,
      dropped: 0,
      maxEntries: 32,
      maxBytes: 256 * 1024 * 1024,
    });
    handle.dispose();
  });

  it("adding an empty layer needs no GPU (the fold skips it, exactly)", async () => {
    // A fully transparent layer is the identity for every blend mode, so
    // the composite stays trivial — which is what keeps "add a layer"
    // working in a realm with no device instead of failing at it.
    const { handle, session } = await ingest();
    expect(await session.addLayer("Paint")).toBe(true);
    const s = session.state();
    expect(s.layers.layers.map((l) => l.name)).toEqual(["Background", "Paint"]);
    expect(s.layers.active).toBe(1);
    expect(s.status).toContain("Paint");
    expect(s.gpu).toBe(false);
    handle.dispose();
  });

  it("layer properties round-trip through the engine, and a bad blend is refused", async () => {
    const { handle, session } = await ingest();
    await session.addLayer("Paint");
    expect(await session.setLayerOpacity(1, 0.25)).toBe(true);
    expect(session.state().layers.layers[1].opacity).toBeCloseTo(0.25, 5);
    expect(await session.setLayerBlend(1, "multiply")).toBe(true);
    expect(session.state().layers.layers[1].blend).toBe("multiply");
    expect(session.setLayerLocked(1, true)).toBe(true);
    expect(session.state().layers.layers[1].locked).toBe(true);
    // An unregistered mode is a clean refusal carrying the engine's own
    // reason — never a silent fall back to normal.
    expect(await session.setLayerBlend(1, "not-a-mode")).toBe(false);
    expect(session.state().status).toContain("not-a-mode");
    expect(session.state().layers.layers[1].blend).toBe("multiply");
    handle.dispose();
  });

  it("the last layer cannot be removed, and a removal is one undo step", async () => {
    const { handle, session } = await ingest();
    expect(await session.removeLayer(0)).toBe(false);
    expect(session.state().status).toContain("only layer");
    await session.addLayer("Paint");
    expect(await session.removeLayer(1)).toBe(true);
    expect(session.state().layers.layers).toHaveLength(1);
    expect(session.state().status).toContain("Undo brings it back");
    expect(session.state().history).toMatchObject({ canUndo: true });
    expect(session.state().history?.undoLabel).toBe("Delete layer");
    handle.dispose();
  });

  it("reordering moves the layer and carries the active selection with it", async () => {
    const { handle, session } = await ingest();
    await session.addLayer("Paint");
    expect(await session.reorderLayer(1, 0)).toBe(true);
    const s = session.state();
    expect(s.layers.layers.map((l) => l.name)).toEqual(["Paint", "Background"]);
    expect(s.layers.active).toBe(0);
    handle.dispose();
  });

  it("undo with an empty journal says so instead of pretending", async () => {
    const { handle, session } = await ingest();
    expect(await session.undo()).toBe(false);
    expect(session.state().status).toContain("Nothing to undo");
    expect(await session.redo()).toBe(false);
    expect(session.state().status).toContain("Nothing to redo");
    handle.dispose();
  });

  it("baking at identity is refused with the engine's reason", async () => {
    const { handle, session } = await ingest();
    expect(await session.bakeAdjustToLayer()).toBe(false);
    expect(session.state().status).toContain("identity");
    handle.dispose();
  });

  it("a PSD with no layer records keeps the flatten AND says why", async () => {
    // The test PSD is a flat composite with no layer section, so the
    // layered import declines — and the panel is told, rather than the
    // flatten happening silently.
    const { handle, session } = await ingest();
    expect(session.state().layersNote).toContain("declined");
    expect(session.state().layersNote).toContain("no layer records");
    expect(session.state().layers.layers).toHaveLength(1);
    handle.dispose();
  });

  it("disposing closes the stack with the source", async () => {
    const { handle, session } = await ingest();
    session.dispose();
    expect(session.state().layers).toBe(EMPTY_LAYER_STACK);
    expect(session.state().history).toBeNull();
    handle.dispose();
  });
});
