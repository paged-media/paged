// @feat: image.object-model
//
// paged.image's object model (ADR 323) on the REAL plugin and the REAL
// engines: the bundle booted in the SDK's headless host (published
// canvas-wasm in Node) with its own built image wasm for the CPU
// codec. Every property is set through `host.objects` and read back the
// same way; each write is one engine undo step; a 10-op batch is held to
// a count budget. No GPU is involved — the object model does not need
// one (a stack whose composite is not the identity is stored `pending`).
//
// REQUIRE_REAL_WASM=1 turns a missing artifact into a failure (the
// wasm-exec convention).

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeAll, describe, expect, it } from "bun:test";
import {
  createHeadlessHost,
  defineBundle,
  type HeadlessHost,
  silentConsole as silent,
} from "@paged-media/plugin-sdk";
import type { BundleHost, PluginManifest } from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import { imageBundle } from "../src/index";
import { bootEngine, type ImageEngine } from "../src/engine";
import type { FrameOp } from "../src/object-engine";
import manifestJson from "../manifest.json";
import { contributeImageObjectModel } from "../src/object-model/contribute";
import { IMAGE_PANEL_FIELDS } from "../src/panels/properties-panel";
import { sha256Hex } from "@paged-media/helpers";
import { minimalIdml } from "./fixtures/minimal-idml";
import results from "./fixtures/object-results.json";

// The engine is this package's own @paged-media/canvas-wasm devDependency.
// Without an anchor the headless harness resolves it from plugin-sdk's
// install location, which in the root Bun workspace is whichever version the
// store hoists, not the one this package pins.
const ENGINE_ANCHOR = fileURLToPath(new URL(".", import.meta.url));

const HERE = dirname(fileURLToPath(import.meta.url));
const built = existsSync(join(HERE, "..", "wasm", "image_js_bg.wasm"));
if (process.env.REQUIRE_REAL_WASM === "1" && !built) {
  throw new Error(
    "REQUIRE_REAL_WASM=1 but glue/wasm/image_js_bg.wasm is missing",
  );
}
const lane = built ? describe : describe.skip;

const P = "plugin:media.paged.image";
const FRAME = "urect";
const value = (v: unknown) => ({ kind: "value", value: v });

let engine: ImageEngine;
beforeAll(async () => {
  if (built) engine = await bootEngine();
});

let live: HeadlessHost | null = null;
afterEach(() => {
  live?.dispose();
  live = null;
});

/** A W×H straight-RGBA8 image of one colour. */
const solid = (
  w: number,
  h: number,
  rgba: [number, number, number, number],
) => {
  const px = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) px.set(rgba, i * 4);
  return px;
};
const png = (w: number, h: number, rgba: [number, number, number, number]) =>
  engine.encode(solid(w, h, rgba), w, h, "png");
const dataUrl = (bytes: Uint8Array) =>
  `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
const decode = (bytes: Uint8Array) => {
  const d = engine.decode(bytes);
  try {
    return {
      w: d.width,
      h: d.height,
      px: engine.tile(d.handle, 0, 0, d.width, d.height),
    };
  } finally {
    engine.freeImage(d.handle);
  }
};

/** A document with one 4×4 grey image placed in the rectangle `urect`. */
async function imageDoc(
  bundle = imageBundle,
  opts: { capabilityMode?: "warn" } = {},
) {
  const h = (live = await createHeadlessHost({
    resolveFrom: ENGINE_ANCHOR,
    console: silent,
    ...opts,
  }));
  await h.load(minimalIdml());
  h.loadBundle(bundle);
  const out = await h.host.document.mutate({
    op: "replaceImageBytes",
    args: {
      elementId: FRAME,
      bytes: Array.from(png(4, 4, [128, 128, 128, 255])),
    },
  } as never);
  expect(out.applied).toBe(true);
  return h;
}

const placedSha = async (h: HeadlessHost) =>
  sha256Hex((await h.host.assets.getPlacedImage(FRAME))!.bytes);

lane("the object model gives the native results", () => {
  // Written by image-engine/tests/it/object.rs from the native build.
  it("writes the same revisions and the same pictures, step by step", async () => {
    let picture = Uint8Array.from(Buffer.from(results.picture, "base64"));
    let frame = engine.openFrame(
      results.frame,
      picture,
      await sha256Hex(picture),
      "",
      null,
    );
    for (const step of results.steps) {
      const plan = await frame.plan(step.ops as unknown as FrameOp[]);
      picture = plan.picture as typeof picture;
      expect(await sha256Hex(picture)).toBe(step.picture);
      expect(plan.label).toBe(step.label);
      expect(plan.parts.at(-1)!.path).toBe(plan.frame.record!);
      frame.release();
      frame = plan.frame;
    }
    frame.release();
  });
});

lane("the object model on the real plugin, headless", () => {
  it("registers five kinds with schemas and a typed twin of every command", async () => {
    const h = await imageDoc();
    const kinds = (await h.objects.kinds())
      .filter((k) => k.owner === "media.paged.image")
      .map((k) => k.kind);
    expect(kinds).toEqual([
      `${P}/image`,
      `${P}/layer`,
      `${P}/mask`,
      `${P}/adjustment`,
      `${P}/smartObject`,
    ]);
    const adj = await h.objects.schema(`${P}/adjustment`);
    expect(adj.length).toBeGreaterThan(80);
    expect(adj.find((r) => r.path === "exposure.ev")).toMatchObject({
      type: { kind: "number" },
      default: 0,
    });
    const layer = await h.objects.schema(`${P}/layer`);
    expect(layer.find((r) => r.path === "blendMode")!.type).toMatchObject({
      kind: "enum",
    });
    expect(
      (await h.objects.commands()).filter(
        (c) => c.owner === "media.paged.image",
      ),
    ).toHaveLength(306); // 301 twins (Back to frame since the Image menu of Direct Layout, Default colors since the picture application) + replaceLayerPixels, cropImage, canvasSize, applyAdjustment, filterRegion
  });

  it("an unedited frame reads as its one Background layer", async () => {
    const h = await imageDoc();
    expect(await h.objects.query(`${P}/image`)).toEqual([
      `${P}/image/${FRAME}`,
    ]);
    expect(await h.objects.query(`${P}/layer`)).toEqual([
      `${P}/layer/${FRAME}/1`,
    ]);
    const L = `${P}/layer/${FRAME}/1`;
    expect(await h.objects.get(L, "name")).toEqual(value("Background"));
    expect(await h.objects.get(L, "opacity")).toEqual(value(100));
    expect(await h.objects.get(`${P}/image/${FRAME}`, "width")).toEqual(
      value(4),
    );
    expect(await h.objects.get(`${P}/image/${FRAME}`, "revision")).toEqual(
      value(0),
    );
    // Scoped by its frame, and selected by name.
    expect(
      await h.objects.query(
        `rectangle:${FRAME} > ${P}/layer[name="Background"]`,
      ),
    ).toEqual([L]);
  });

  it("set → get round-trips each layer property, one undo step each, and undo restores the frame", async () => {
    const h = await imageDoc();
    const L = `${P}/layer/${FRAME}/1`;
    const before = await placedSha(h);
    for (const [path, v] of [
      ["name", "Logo"],
      ["locked", true],
      ["blendMode", "screen"],
      ["opacity", 40],
      ["visible", false],
      ["clipped", true],
    ] as const) {
      const r = await h.objects.set(L, path, v);
      expect(r, path).toMatchObject({ applied: true, undoSteps: 1 });
      expect(await h.objects.get(L, path), path).toEqual(value(v));
    }
    expect(await h.objects.get(`${P}/image/${FRAME}`, "revision")).toEqual(
      value(6),
    );
    expect(await h.objects.query(`${P}/layer[name="Logo"]`)).toEqual([L]);
    // Six undos — one per write — land back on the untouched document.
    for (let i = 0; i < 6; i++) await h.host.document.undo();
    expect(await h.objects.get(L, "name")).toEqual(value("Background"));
    expect(await h.objects.get(L, "opacity")).toEqual(value(100));
    expect(await h.objects.get(`${P}/image/${FRAME}`, "revision")).toEqual(
      value(0),
    );
    expect(await placedSha(h)).toBe(before);
    // Redo walks forward again (the parts of every revision are kept).
    await h.host.document.redo();
    expect(await h.objects.get(L, "name")).toEqual(value("Logo"));
  });

  it("every write bakes its composite into the frame", async () => {
    const h = await imageDoc();
    const L = `${P}/layer/${FRAME}/1`;
    const image = `${P}/image/${FRAME}`;
    const before = await placedSha(h);
    const pixel = async () => {
      const shown = (await h.host.assets.getPlacedImage(FRAME))!.bytes;
      return Array.from(decode(shown).px.subarray(0, 4));
    };
    // Hidden: nothing contributes — a transparent canvas.
    await h.objects.set(L, "visible", false);
    expect(await pixel()).toEqual([0, 0, 0, 0]);
    await h.host.document.undo();
    expect(await placedSha(h)).toBe(before);
    // Half shown, and a layer that blends: composed without a GPU.
    await h.objects.set(L, "opacity", 40);
    expect(await pixel()).toEqual([128, 128, 128, 102]);
    await h.objects.set(L, "opacity", 100);
    await h.objects.batch([
      {
        op: "create",
        kind: `${P}/layer`,
        within: image,
        props: {
          pixelSource: dataUrl(png(4, 4, [128, 128, 128, 255])),
          blendMode: "multiply",
        },
      },
    ]);
    expect(await pixel()).toEqual([64, 64, 64, 255]);
    expect(await h.objects.get(image, "pending")).toEqual(value(false));
  });

  it("refuses values outside the schema, and read-only paths, without writing", async () => {
    const h = await imageDoc();
    const L = `${P}/layer/${FRAME}/1`;
    expect(await h.objects.set(L, "opacity", 140)).toMatchObject({
      applied: false,
      code: "invalidValue",
    });
    expect(await h.objects.set(L, "blendMode", "plasma")).toMatchObject({
      applied: false,
      code: "invalidValue",
    });
    expect(await h.objects.set(L, "kind", "smart")).toMatchObject({
      applied: false,
      code: "readOnly",
    });
    expect(
      await h.objects.set(`${P}/layer/${FRAME}/9`, "name", "x"),
    ).toMatchObject({ applied: false });
    expect(
      await h.objects.set(L, "pixelSource", "https://example.com/a.png"),
    ).toMatchObject({ applied: false });
    expect(await h.objects.get(`${P}/image/${FRAME}`, "revision")).toEqual(
      value(0),
    );
  });

  it("pixel replacement: bytes or a data: URL, placed as is and centred", async () => {
    covers("command:media.paged.image.command.replaceLayerPixels");
    const h = await imageDoc();
    const L = `${P}/layer/${FRAME}/1`;
    const red = dataUrl(png(2, 2, [255, 0, 0, 255]));
    expect(
      await h.objects.invoke("media.paged.image.command.replaceLayerPixels", {
        layer: L,
        source: red,
      }),
    ).toMatchObject({
      applied: true,
      undoSteps: 1,
    });
    expect(await h.objects.get(L, "bounds")).toEqual(value([1, 1, 3, 3]));
    expect(await h.objects.get(L, "pixelSource")).toEqual(value(red));
    // One plain layer: the frame shows exactly the replacement.
    const shown = decode((await h.host.assets.getPlacedImage(FRAME))!.bytes);
    expect(
      Array.from(shown.px.subarray((1 * 4 + 1) * 4, (1 * 4 + 1) * 4 + 4)),
    ).toEqual([255, 0, 0, 255]);
    expect(Array.from(shown.px.subarray(0, 4))).toEqual([0, 0, 0, 0]);
    // `content` takes bytes; reading it answers the layer as PNG.
    expect(
      await h.objects.set(L, "content", png(4, 4, [0, 0, 255, 255])),
    ).toMatchObject({ applied: true });
    const content = await h.objects.get(L, "content");
    expect(
      decode((content as { value: Uint8Array }).value).px.subarray(0, 4),
    ).toEqual(new Uint8Array([0, 0, 255, 255]));
    // A locked layer's pixels are locked.
    await h.objects.set(L, "locked", true);
    expect(await h.objects.set(L, "pixelSource", red)).toMatchObject({
      applied: false,
    });
  });

  it("layers, adjustment layers, masks and smart objects through batches and typed commands", async () => {
    const h = await imageDoc();
    const image = `${P}/image/${FRAME}`;
    expect(
      await h.objects.invoke("media.paged.image.command.addLayer", {
        image,
        name: "Text",
      }),
    ).toMatchObject({ undoSteps: 1 });
    expect(await h.objects.query(`${P}/layer`)).toEqual([
      `${P}/layer/${FRAME}/2`,
      `${P}/layer/${FRAME}/1`,
    ]);
    // An adjustment layer, created with its parameters in one batch.
    expect(
      await h.objects.batch([
        {
          op: "create",
          kind: `${P}/adjustment`,
          within: image,
          props: { "exposure.ev": 0.75, "posterize.enabled": true },
        },
      ]),
    ).toMatchObject({ applied: true, undoSteps: 1 });
    const A = `${P}/adjustment/${FRAME}/3`;
    expect(await h.objects.query(`${P}/adjustment`)).toEqual([A]);
    expect(await h.objects.get(A, "exposure.ev")).toEqual(value(0.75));
    expect(
      await h.objects.set(A, "hueSaturation.ranges[2][1]", -0.5),
    ).toMatchObject({ applied: true });
    expect(await h.objects.get(A, "hueSaturation.ranges[2][1]")).toEqual(
      value(-0.5),
    );
    expect(
      await h.objects.set(
        A,
        "curves.composite",
        Array.from({ length: 256 }, (_, i) => 255 - i),
      ),
    ).toMatchObject({ applied: true });
    expect(
      ((await h.objects.get(A, "curves.composite")) as { value: number[] })
        .value[0],
    ).toBe(255);
    // A hide-all mask on the background.
    const L1 = `${P}/layer/${FRAME}/1`;
    await h.objects.invoke("media.paged.image.command.addLayerMaskHideAll", {
      layer: L1,
    });
    const M = `${P}/mask/${FRAME}/1`;
    expect(await h.objects.get(L1, "hasMask")).toEqual(value(true));
    const mask = decode(
      ((await h.objects.get(M, "content")) as { value: Uint8Array }).value,
    );
    expect(Array.from(mask.px.subarray(0, 4))).toEqual([0, 0, 0, 255]);
    expect(await h.objects.set(M, "enabled", false)).toMatchObject({
      applied: true,
    });
    expect(await h.objects.get(M, "enabled")).toEqual(value(false));
    // Smart object: convert, then replace its contents.
    await h.objects.invoke("media.paged.image.command.convertLayerToSmart", {
      layer: L1,
    });
    const S = `${P}/smartObject/${FRAME}/1`;
    expect(await h.objects.get(L1, "kind")).toEqual(value("smart"));
    expect(await h.objects.get(S, "renderPending")).toEqual(value(false));
    expect(
      await h.objects.set(S, "source", dataUrl(png(6, 3, [0, 255, 0, 255]))),
    ).toMatchObject({ applied: true });
    expect(await h.objects.get(S, "sourceWidth")).toEqual(value(6));
    expect(await h.objects.get(S, "renderPending")).toEqual(value(false));
    // Delete a layer; the last one is refused.
    expect(
      await h.objects.batch([
        { op: "delete", address: `${P}/layer/${FRAME}/2` },
      ]),
    ).toMatchObject({ applied: true });
    expect(await h.objects.get(image, "layerCount")).toEqual(value(2));
  });

  it("every adjustment field of the properties panel writes through host.objects: one batch, one undo step", async () => {
    const h = await imageDoc();
    const image = `${P}/image/${FRAME}`;
    await h.objects.batch([
      { op: "create", kind: `${P}/adjustment`, within: image, props: {} },
    ]);
    const [A] = await h.objects.query(`${P}/adjustment`);
    const rows = await h.objects.schema(`${P}/adjustment`);
    const table = (k: number) =>
      Array.from({ length: 256 }, (_, i) => (i * k) % 256);
    const want = new Map<string, unknown>();
    for (const f of IMAGE_PANEL_FIELDS.filter((x) => x.kind === "adjustment")) {
      const t = rows.find((r) => r.path === f.path)!.type;
      want.set(
        f.path,
        t.kind === "bool"
          ? true
          : t.kind === "number"
            ? 0.25
            : f.path === "curves.composite"
              ? table(3)
              : [table(5), table(7), table(11)],
      );
    }
    expect(want.size).toBe(89);
    const out = await h.objects.batch(
      [...want].map(([path, v]) => ({
        op: "set" as const,
        address: A!,
        path,
        value: v,
      })),
    );
    expect(out).toMatchObject({ applied: true, undoSteps: 1 });
    for (const [path, v] of want)
      expect(await h.objects.get(A!, path), path).toEqual(value(v));
  });

  it("a Photoshop-style data set is one host.objects batch per record (visibility + pixel replacement)", async () => {
    const h = await imageDoc();
    const image = `${P}/image/${FRAME}`;
    await h.objects.invoke("media.paged.image.command.addLayer", {
      image,
      name: "Badge",
    });
    const records = [
      { badge: true, photo: dataUrl(png(4, 4, [255, 0, 0, 255])) },
      { badge: false, photo: dataUrl(png(4, 4, [0, 0, 255, 255])) },
    ];
    // What a Binding::Property lowers to (ADR 558, Wave 5): targets are
    // SELECTORS over names, resolved per apply — never stored addresses.
    const [badge] = await h.objects.query(`${P}/layer[name="Badge"]`);
    const [photo] = await h.objects.query(`${P}/layer[name="Background"]`);
    for (const r of records) {
      const res = await h.objects.batch([
        { op: "set", address: badge!, path: "visible", value: r.badge },
        { op: "set", address: photo!, path: "pixelSource", value: r.photo },
      ]);
      expect(res).toMatchObject({ applied: true, undoSteps: 1 });
      expect(await h.objects.get(badge!, "visible")).toEqual(value(r.badge));
      expect(await h.objects.get(photo!, "pixelSource")).toEqual(
        value(r.photo),
      );
    }
    // The second record hides the (empty) badge: one plain layer is left,
    // so the frame shows the record's photo.
    const shown = decode((await h.host.assets.getPlacedImage(FRAME))!.bytes);
    expect(Array.from(shown.px.subarray(0, 4))).toEqual([0, 0, 255, 255]);
  });

  it("the stored stack reopens from the document: a second session reads what the first wrote", async () => {
    // `warn`: the test drives the container export the bundle itself
    // never needs (and so does not declare).
    const h = await imageDoc(imageBundle, { capabilityMode: "warn" });
    const L = `${P}/layer/${FRAME}/1`;
    await h.objects.set(L, "name", "Kept");
    const bytes = await h.host.documents.exportPaged();
    const h2 = await createHeadlessHost({
      resolveFrom: ENGINE_ANCHOR,
      console: silent,
    });
    try {
      await h2.load(bytes);
      h2.loadBundle(imageBundle);
      expect(await h2.objects.get(L, "name")).toEqual(value("Kept"));
    } finally {
      h2.dispose();
    }
  });
});

/** The object model alone, under the same manifest, so its counters
 *  (and a part-write count) are reachable. */
async function omDoc() {
  const probe = {
    om: null as ReturnType<typeof contributeImageObjectModel> | null,
    partWrites: 0,
  };
  const bundle = defineBundle({
    manifest: manifestJson as PluginManifest,
    activate(host: BundleHost) {
      const write = host.parts.write.bind(host.parts);
      (host.parts as { write: typeof write }).write = (p, b) => (
        probe.partWrites++,
        write(p, b)
      );
      probe.om = contributeImageObjectModel(host, [], bootEngine);
      return {
        dispose: () => (
          probe.om?.objects.dispose(),
          probe.om?.handle.dispose()
        ),
      } as never;
    },
  });
  const h = await imageDoc(bundle);
  return { h, probe };
}

lane("SDK 0.2.43 contract fix-ups (DESIGN.md §21.8)", () => {
  it("one batch writing a layer AND an adjustment on one frame keeps both, in one planner call and one undo step", async () => {
    const { h, probe } = await omDoc();
    const image = `${P}/image/${FRAME}`;
    expect(
      await h.objects.batch([
        { op: "create", kind: `${P}/adjustment`, within: image },
      ]),
    ).toMatchObject({ applied: true });
    const L = `${P}/layer/${FRAME}/1`;
    const A = `${P}/adjustment/${FRAME}/2`;
    const c = probe.om!.objects.counters;
    const plans = c.plans;
    // Two kinds, one stack: planned per kind, the second plan would start
    // from the stack before the first and drop its change.
    expect(
      await h.objects.batch([
        { op: "set", address: L, path: "name", value: "Photo" },
        { op: "set", address: A, path: "exposure.ev", value: 1.25 },
        { op: "set", address: L, path: "opacity", value: 80 },
      ]),
    ).toMatchObject({ applied: true, undoSteps: 1 });
    expect(c.plans - plans).toBe(1);
    expect(await h.objects.get(L, "name")).toEqual(value("Photo"));
    expect(await h.objects.get(L, "opacity")).toEqual(value(80));
    expect(await h.objects.get(A, "exposure.ev")).toEqual(value(1.25));
    await h.host.document.undo();
    expect(await h.objects.get(L, "name")).toEqual(value("Background"));
    expect(await h.objects.get(A, "exposure.ev")).toEqual(value(0));
  });

  it("the frame's label is exactly x-paged:media.paged.image with a {v, data} envelope, hosted on the canonical item", async () => {
    const { h, probe } = await omDoc();
    const L = `${P}/layer/${FRAME}/1`;
    await h.objects.set(L, "name", "Labelled");
    const labels = await h.objects.get(`rectangle:${FRAME}`, "labels");
    expect(labels.kind).toBe("value");
    const map = (labels as { value: Record<string, string> }).value;
    expect(
      Object.keys(map).filter((k) => k.startsWith("x-paged:media.paged.image")),
    ).toEqual(["x-paged:media.paged.image"]);
    const env = JSON.parse(map["x-paged:media.paged.image"]!) as {
      v: number;
      data: { rev: number };
    };
    expect(env.v).toBeGreaterThanOrEqual(1);
    expect(env.data.rev).toBe(1);
    // hostOf answers the canonical address (async: the item kind comes
    // from the scene tree), never the `frame:` alias.
    const layerKind = probe.om!.objects.kinds.find((k) => k.kind === "layer")!;
    expect(await layerKind.hostOf(L)).toBe(`rectangle:${FRAME}`);
    expect(await layerKind.hostOf(`${P}/layer/nowhere/1`)).toBeNull();
  });

  it("page- and doc-scoped selectors reach the layers (resolved through hostOf)", async () => {
    const h = await imageDoc();
    const L = `${P}/layer/${FRAME}/1`;
    expect(await h.objects.query(`page:#1 > ${P}/layer`)).toEqual([L]);
    expect(
      await h.objects.query(`page:#1 > ${P}/layer[name="Background"]`),
    ).toEqual([L]);
    expect(await h.objects.query(`page:#1 > ${P}/image`)).toEqual([
      `${P}/image/${FRAME}`,
    ]);
    expect(await h.objects.query(`doc > ${P}/layer`)).toEqual([L]);
    expect(await h.objects.query(`page:#2 > ${P}/layer`)).toEqual([]);
  });

  it("getAll skips the heavy rows (pixels, pixel sources) unless asked for content", async () => {
    const h = await imageDoc();
    const L = `${P}/layer/${FRAME}/1`;
    const schema = await h.objects.schema(`${P}/layer`);
    expect(schema.find((r) => r.path === "pixelSource")!.heavy).toBe(true);
    expect(
      (await h.objects.schema(`${P}/smartObject`)).find(
        (r) => r.path === "source",
      )!.heavy,
    ).toBe(true);
    const light = await h.objects.getAll(L);
    expect(light["name"]).toEqual(value("Background"));
    expect("content" in light).toBe(false);
    expect("pixelSource" in light).toBe(false);
    const full = await h.objects.getAll(L, { content: true });
    expect(full["content"]!.kind).toBe("value");
    expect(full["pixelSource"]).toEqual({ kind: "absent" });
  });
});

lane("what listens to a write", () => {
  it("reads the image the write leaves, also when its picture stays the same", async () => {
    const { h } = await omDoc();
    const L = `${P}/layer/${FRAME}/1`;
    expect(await h.objects.get(L, "hasMask")).toEqual(value(false));
    const heard: Promise<unknown>[] = [];
    const sub = h.objects.onDidChange(() =>
      heard.push(h.objects.get(L, "hasMask")),
    );
    await h.objects.invoke("media.paged.image.command.addLayerMask", {
      layer: L,
    });
    sub.dispose();
    expect(heard.length).toBeGreaterThan(0);
    expect(await heard.at(-1)).toEqual(value(true));
    h.dispose();
  });
});

lane("count budgets", () => {
  it("a 10-op batch is one engine mutation, one undo step, and a bounded number of reads", async () => {
    const { h, probe } = await omDoc();
    const om = probe.om;
    const image = `${P}/image/${FRAME}`;
    await h.objects.invoke("media.paged.image.command.addLayer", {
      image,
      name: "Two",
    });
    const A = `${P}/layer/${FRAME}/1`;
    const B = `${P}/layer/${FRAME}/2`;
    let changes = 0;
    const sub = h.host.document.onDidChange(() => changes++);
    const c = om!.objects.counters;
    const start = { ...c };
    probe.partWrites = 0;
    const ops = [
      ["name", "A"],
      ["opacity", 90],
      ["blendMode", "multiply"],
      ["locked", true],
      ["clipped", false],
    ].flatMap(([path, v]) => [
      { op: "set" as const, address: A, path: path as string, value: v },
      {
        op: "set" as const,
        address: B,
        path: path as string,
        value: path === "name" ? "B" : v,
      },
    ]);
    expect(ops).toHaveLength(10);
    expect(await h.objects.batch(ops)).toMatchObject({
      applied: true,
      undoSteps: 1,
    });
    sub.dispose();
    const spent = Object.fromEntries(
      Object.entries(c).map(([k, v]) => [
        k,
        v - start[k as keyof typeof start],
      ]),
    );
    // One commit, observed as one document change.
    expect(changes).toBe(1);
    // Reads: one tree; one placed-image read to re-validate the stack the
    // previous write left (the frame could have changed under it); no
    // stored-session read (that stack is cached under its marker).
    // One planner call for the whole batch (the plugin-level `batch`).
    expect(spent).toEqual({
      treeReads: 1,
      placedReads: 1,
      sessionReads: 0,
      plans: 1,
    });
    // Parts: the changed manifest + the record (unchanged pixels are
    // stored once, by content).
    expect(probe.partWrites).toBe(2);
    expect(await h.objects.get(B, "name")).toEqual(value("B"));
    await h.host.document.undo();
    expect(await h.objects.get(A, "name")).toEqual(value("Background"));
    expect(await h.objects.get(B, "name")).toEqual(value("Two"));
  });
});
