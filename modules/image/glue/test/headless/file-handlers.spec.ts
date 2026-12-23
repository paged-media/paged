// paged.image's FILE HANDLERS on the headless host: the raster importer
// (File ▸ Open / drop routes PSD, PNG and JPEG bytes here) and the three
// exporters (the Export Center pulls bytes from them), each through its
// REGISTERED contribution, over files built in code: the engine's own PNG
// and JPEG encodes and the hand-assembled 2×1 PSD of helpers.ts.
//
// Every exporter is asserted on the bytes it hands over (the format's
// magic, a decode back to the pixels) and on what it does with nothing to
// export (null: the Export Center's honest empty result), and round-trips
// through the importer.

import { fileURLToPath } from "node:url";

import { describe, expect, it, spyOn } from "bun:test";

import type {
  ExporterContribution,
  ImporterContribution,
} from "@paged-media/plugin-api";
import { createHeadlessHost } from "@paged-media/plugin-sdk";
import { covers } from "@paged-media/test-kit";

import { imageBundle } from "../../src";
import { bootEngine } from "../../src/engine";
import { RASTER_IMPORT_EXTENSIONS } from "../../src/activate";
import { lastSession } from "../bundle-session";
import {
  at,
  BLUE,
  C,
  decoded,
  FRAME,
  quiesce,
  RED,
  sourcePixels,
  twoColourPng,
} from "../command-kit";
import { minimalIdml } from "../fixtures/minimal-idml";
import { psdBytes, silentConsole } from "../helpers";

const ENGINE_ANCHOR = fileURLToPath(new URL("..", import.meta.url));

async function host() {
  const h = await createHeadlessHost({
    resolveFrom: ENGINE_ANCHOR,
    console: silentConsole,
  });
  await h.load(minimalIdml());
  h.loadBundle(imageBundle);
  const session = lastSession();
  const importer = h.importersContributed()[0] as ImporterContribution;
  const exporter = (id: string) =>
    h
      .exportersContributed()
      .find(
        (e) => e.id === `media.paged.image.exporter.${id}`,
      ) as ExporterContribution;
  const open = async (name: string, bytes: Uint8Array, mimeType: string) => {
    await importer.import({ name, bytes, mimeType });
    await quiesce(session);
  };
  const run = async (id: string) => {
    const c = h.contributions.find((x) => x.kind === "command" && x.id === id);
    await (c!.value as { handler: (p: unknown) => unknown }).handler(null);
    await quiesce(session);
  };
  return { h, session, importer, exporter, open, run };
}

describe("the raster importer", () => {
  it("opens PNG, PSD and JPEG bytes into the session; into a selected empty frame it places the image as one document undo step", async () => {
    covers("importer:media.paged.image.importer.raster");
    const k = await host();
    expect(k.importer.extensions).toEqual([...RASTER_IMPORT_EXTENSIONS]);
    for (const ext of [".tif", ".webp", ".gif", ".bmp", ".avif", ".jxl"])
      expect(k.importer.extensions).toContain(ext);
    // Nothing selected: the file opens in the panel's session, bound to
    // no frame (Commit has nowhere to go and says so).
    await k.open("two.png", await twoColourPng(), "image/png");
    const s = k.session.state();
    expect([s.source?.width, s.source?.height, s.source?.origin]).toEqual([
      4,
      2,
      "import",
    ]);
    expect(s.source?.elementId).toBeNull();
    expect(at(await sourcePixels(k.session), 0, 0)).toEqual([...RED]);
    // A PSD opens as a PSD session (its records kept for the re-emit).
    await k.open("tiny.psd", psdBytes(), "image/vnd.adobe.photoshop");
    expect(k.session.state().psd?.name).toBe("tiny.psd");
    expect(k.session.state().source?.width).toBe(2);
    // A JPEG decodes (lossy: the red is within a step or two).
    const jpeg = (await k.exporter("jpeg").export()) ?? null;
    expect(jpeg).not.toBeNull();
    await k.open("photo.jpg", jpeg!.bytes, "image/jpeg");
    expect(k.session.state().source?.width).toBe(2);
    // Into the selected EMPTY frame: placed in it, layers stored, and the
    // document's undo takes the placement back.
    await k.h.host.selection.set([{ kind: "rectangle", id: FRAME } as never]);
    await k.open("two.png", await twoColourPng(), "image/png");
    expect(k.session.state().source?.elementId).toBe(FRAME);
    const placed = await k.h.host.assets.getPlacedImage(FRAME);
    expect(at(await decoded(placed!.bytes), 3, 0)).toEqual([...BLUE]);
    await k.h.host.document.undo();
    expect(await k.h.host.assets.getPlacedImage(FRAME)).toBeNull();
    k.h.dispose();
  });
});

describe("what the person asked for (image ADR 490)", () => {
  const frame = { kind: "rectangle", id: FRAME } as never;
  const frames = async (k: Awaited<ReturnType<typeof host>>) =>
    (await k.h.host.document.collection<{ hostSelfId?: string }>("links")).map(
      (l) => l.hostSelfId,
    );

  it("open: with nothing selected the picture lands in a frame of its own", async () => {
    const k = await host();
    await k.importer.import({
      name: "two.png",
      bytes: await twoColourPng(),
      mimeType: "image/png",
      intent: "open",
    });
    const id = k.session.state().source?.elementId;
    expect(id).toBeTruthy();
    expect(id).not.toBe(FRAME);
    expect(await frames(k)).toContain(id!);
    expect(k.session.state().uncommitted).toBe(false);
    k.h.dispose();
  });

  it("place: into its target, whatever is selected", async () => {
    const k = await host();
    await k.h.host.selection.set([]);
    await k.importer.import({
      name: "two.png",
      bytes: await twoColourPng(),
      mimeType: "image/png",
      intent: "place",
      target: frame,
    });
    const placed = await k.h.host.assets.getPlacedImage(FRAME);
    expect(at(await decoded(placed!.bytes), 0, 0)).toEqual([...RED]);
    k.h.dispose();
  });

  it("replace: the frame shows the new picture, in one undo step, its box as it was", async () => {
    const k = await host();
    const place = (
      name: string,
      bytes: Uint8Array,
      intent: "place" | "replace",
    ) =>
      k.importer.import({ name, bytes, mimeType: "", intent, target: frame });
    await place("two.png", await twoColourPng(), "place");
    const box = await k.h.host.document.elementGeometry([frame]);
    const steps = (await k.h.host.document.undoLog()).undoLen;
    await place("tiny.psd", psdBytes(), "replace");
    const pixels = async () => {
      const e = await bootEngine();
      const placed = await k.h.host.assets.getPlacedImage(FRAME);
      const { handle, width, height } = e.decode(placed!.bytes);
      e.freeImage(handle);
      return [width, height];
    };
    expect(await pixels()).toEqual([2, 1]);
    expect(
      (await k.h.host.document.elementGeometry([frame]))[0]?.bounds,
    ).toEqual(box[0]?.bounds);
    expect((await k.h.host.document.undoLog()).undoLen).toBe(steps + 1);
    await k.h.host.document.undo();
    expect(await pixels()).toEqual([4, 2]);
    k.h.dispose();
  });

  it("a document that does not take the picture: the import fails, no frame is left, the image is still open", async () => {
    const k = await host();
    const before = (await k.h.host.document.tree()) as unknown;
    const commit = k.session.commitToDocument;
    k.session.commitToDocument = async () => false;
    await expect(
      k.importer.import({
        name: "two.png",
        bytes: await twoColourPng(),
        mimeType: "image/png",
        intent: "open",
      }),
    ).rejects.toThrow(/could not be put into the document/);
    expect(await k.h.host.document.tree()).toEqual(before as never);
    expect(k.session.state().source?.width).toBe(4);
    expect(k.session.state().source?.elementId).toBeNull();
    k.session.commitToDocument = commit;
    k.h.dispose();
  });
});

describe("Image ▸ New image… (image ADR 490)", () => {
  it("makes an image to paint in, placed at its printed size", async () => {
    covers("command:media.paged.image.command.newImage");
    const k = await host();
    await k.run(`${C}.newImage`);
    expect(k.session.state().dialog).toEqual({ kind: "newImage" });
    expect(
      await k.session.newImage({
        width: 300,
        height: 150,
        ppi: 300,
        color: "rgb",
        bits: 8,
        background: "white",
      }),
    ).toBe(true);
    const s = k.session.state();
    expect(s.dialog).toBeNull();
    expect([s.source?.width, s.source?.height, s.ppi]).toEqual([300, 150, 300]);
    expect(s.layers.layers.map((l) => [l.kind, l.locked])).toEqual([
      ["pixels", false],
    ]);
    expect(s.uncommitted).toBe(false);
    const id = { kind: "rectangle", id: s.source!.elementId! } as never;
    const [g] = await k.h.host.document.elementGeometry([id]);
    const [top, left, bottom, right] = g!.bounds as number[];
    expect(right! - left!).toBeCloseTo(72, 3);
    expect(bottom! - top!).toBeCloseTo(36, 3);
    expect(at(await sourcePixels(k.session), 0, 0)).toEqual([
      255, 255, 255, 255,
    ]);
    k.h.dispose();
  });

  it("takes the depth, the colour mode and a transparent background", async () => {
    const k = await host();
    expect(
      await k.session.newImage({
        width: 8,
        height: 4,
        ppi: 72,
        color: "cmyk",
        bits: 16,
        background: "transparent",
      }),
    ).toBe(true);
    expect(k.session.state().mode).toMatchObject({ bits: 16, color: "cmyk" });
    expect(at(await sourcePixels(k.session), 0, 0)[3]).toBe(0);
    k.h.dispose();
  });

  it("refuses a size no image has, and changes nothing", async () => {
    const k = await host();
    const before = (await k.h.host.document.undoLog()).undoLen;
    for (const [width, height] of [
      [0, 10],
      [30001, 10],
      [30000, 30000],
    ] as const)
      expect(
        await k.session.newImage({
          width,
          height,
          ppi: 72,
          color: "rgb",
          bits: 8,
          background: "white",
        }),
      ).toBe(false);
    expect(k.session.state().source).toBeNull();
    expect((await k.h.host.document.undoLog()).undoLen).toBe(before);
    k.h.dispose();
  });
});

describe("a picture that does not decode", () => {
  it("fails the importer in words, the decoder's behind them; the open picture stays and no panel comes up", async () => {
    covers("importer:media.paged.image.importer.raster");
    const k = await host();
    const raise = spyOn(k.h.host.shell, "openPanel");
    await k.open("two.png", await twoColourPng(), "image/png");
    expect(raise).toHaveBeenCalledTimes(1);
    const failure = await k
      .open("damaged.png", new TextEncoder().encode("no picture"), "image/png")
      .then(
        () => null,
        (e: unknown) => e as Error,
      );
    expect(failure?.message).toBe(
      "the file is damaged or is not a picture Paged can read",
    );
    expect(String(failure?.cause)).toContain("Decode failed");
    expect(k.session.state().source?.name).toBe("two.png");
    expect(raise).toHaveBeenCalledTimes(1);
    k.h.dispose();
  });
});

describe("the exporters", () => {
  it("PSD: null with nothing open; a PNG gets a new PSD; a zero-edit export is byte-identical; an edited one carries the edit", async () => {
    covers("exporter:media.paged.image.exporter.psd");
    const k = await host();
    const psd = k.exporter("psd");
    expect(psd.extension).toBe(".psd");
    expect(await psd.export()).toBeNull();
    // A PNG is open: it is written into a new PSD (image ADR 492).
    await k.open("two.png", await twoColourPng(), "image/png");
    const made = (await psd.export())!;
    expect(made.fileName).toBe("two.psd");
    expect(at(await decoded(made.bytes), 0, 0)).toEqual(
      at(await decoded(await twoColourPng()), 0, 0),
    );
    await k.open("tiny.psd", psdBytes(), "image/vnd.adobe.photoshop");
    const untouched = (await psd.export())!;
    expect(untouched.fileName).toBe("tiny.psd");
    // §10.4, "Paged never destroys a PSD": no edit, the same bytes.
    expect(Array.from(untouched.bytes)).toEqual(Array.from(psdBytes()));
    await k.run(`${C}.flipHorizontal`);
    const edited = (await psd.export())!;
    expect(Array.from(edited.bytes.slice(0, 4))).toEqual([
      0x38, 0x42, 0x50, 0x53,
    ]);
    // The fixture's pixels are (10,30,50) then (20,40,60): flipped.
    const img = await decoded(edited.bytes);
    expect(at(img, 0, 0)).toEqual([20, 40, 60, 255]);
    k.h.dispose();
  });

  it("PNG: null with nothing open; the adjusted pixels, losslessly, and back through the importer", async () => {
    covers("exporter:media.paged.image.exporter.png");
    const k = await host();
    const png = k.exporter("png");
    expect([png.extension, png.mimeType]).toEqual([".png", "image/png"]);
    expect(await png.export()).toBeNull();
    await k.open("two.png", await twoColourPng(), "image/png");
    await k.run(`${C}.flipHorizontal`);
    const out = (await png.export())!;
    expect(out.fileName).toBe("two.png");
    expect(Array.from(out.bytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    const img = await decoded(out.bytes);
    expect([img.w, img.h]).toEqual([4, 2]);
    expect(at(img, 0, 0)).toEqual([...BLUE]);
    // Round trip: the exported file opens to the same pixels.
    await k.open("again.png", out.bytes, "image/png");
    expect((await sourcePixels(k.session)).px).toEqual(img.px);
    k.h.dispose();
  });

  it("JPEG: null with nothing open; a baseline JPEG of the pixels, which opens again", async () => {
    covers("exporter:media.paged.image.exporter.jpeg");
    const k = await host();
    const jpeg = k.exporter("jpeg");
    expect([jpeg.extension, jpeg.mimeType]).toEqual([".jpg", "image/jpeg"]);
    expect(await jpeg.export()).toBeNull();
    await k.open("two.png", await twoColourPng(), "image/png");
    const out = (await jpeg.export())!;
    expect(out.fileName).toBe("two.jpg");
    expect(Array.from(out.bytes.slice(0, 3))).toEqual([0xff, 0xd8, 0xff]);
    const img = await decoded(out.bytes);
    expect([img.w, img.h]).toEqual([4, 2]);
    // Lossy: the left pixel is still red, within a few levels.
    const [r, g, b] = at(img, 0, 0);
    expect(Math.abs(r! - 200)).toBeLessThan(16);
    expect(g!).toBeLessThan(16);
    expect(b!).toBeLessThan(16);
    await k.open("two.jpg", out.bytes, "image/jpeg");
    expect(k.session.state().source?.width).toBe(4);
    k.h.dispose();
  });
});
