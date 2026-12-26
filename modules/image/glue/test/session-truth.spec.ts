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

// What the session says about the open image is what it holds (image ADR
// 489): every edit counts as one, an adjustment is applied once, and a file
// handed out describes the image as it is now.

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { createBundleHost } from "@paged-media/plugin-sdk";
import type { PluginManifest } from "@paged-media/plugin-api";
import manifestJson from "@paged-media/image-manifest/manifest.json";

import { bootEngine } from "../src/engine";
import { createImageSession } from "../src/session";
import { png16 } from "./fixtures/png16";
import {
  layeredPsdBytes,
  makeFakeEditor,
  mapBacking,
  psdBytes,
  shellStub,
  silentConsole,
} from "./helpers";

const engine = await bootEngine();

function open(fake = makeFakeEditor()) {
  const saved: Uint8Array[] = [];
  const handle = createBundleHost(
    () => fake.editor,
    manifestJson as PluginManifest,
    {
      console: silentConsole,
      storage: mapBacking(),
      shell: {
        ...shellStub(),
        saveFile: async (o: { bytes: Uint8Array }) => {
          saved.push(o.bytes);
          return true;
        },
      },
    },
  );
  const session = createImageSession(handle.host);
  return {
    session,
    fake,
    saved,
    dispose() {
      session.dispose();
      handle.dispose();
    },
  };
}

/** A frame holding `bytes`, selected. */
function placed(bytes: Uint8Array) {
  const fake = makeFakeEditor();
  const id = { kind: "rectangle", id: "u1" };
  fake.placed.set("u1", bytes);
  fake.geometry.set("u1", {
    id,
    pageId: "pg1",
    bounds: [0, 0, 10, 20],
  } as never);
  fake.emitSelection([id as never]);
  return fake;
}

/** The layers a PSD's own records name. */
function records(bytes: Uint8Array) {
  const h = engine.psdOpen(bytes);
  try {
    return engine.psdLayers(h);
  } finally {
    engine.psdClose(h);
  }
}

/** The first pixel a file decodes to. */
function firstPixel(bytes: Uint8Array): number[] {
  const { handle } = engine.decode(bytes);
  try {
    return [...engine.tile(handle, 0, 0, 1, 1)];
  } finally {
    engine.freeImage(handle);
  }
}

describe("edits that change no pixel", () => {
  it("a name and a lock are saved and come back", async () => {
    const fake = placed(await layeredPsdBytes(["Notes"]));
    const a = open(fake);
    expect(await a.session.ingestSelection()).toBe(true);
    expect(a.session.state().uncommitted).toBe(false);
    expect(a.session.setLayerName(1, "Ink")).toBe(true);
    expect(a.session.setLayerLocked(1, true)).toBe(true);
    expect(a.session.state().uncommitted).toBe(true);
    await a.session.settleEdits(false);
    expect(a.session.state().uncommitted).toBe(false);
    a.dispose();

    const b = open(fake);
    expect(await b.session.ingestSelection()).toBe(true);
    const row = b.session.state().layers.layers[1]!;
    expect([row.name, row.locked]).toEqual(["Ink", true]);
    b.dispose();
  });

  it("a save hears that the picture did not reach the document", async () => {
    const fake = placed(await layeredPsdBytes(["Notes"]));
    const k = open(fake);
    expect(await k.session.ingestSelection()).toBe(true);
    expect(k.session.setLayerName(1, "Ink")).toBe(true);
    const editor = fake.editor as unknown as {
      client: { mutate(m: unknown): Promise<unknown> };
    };
    const mutate = editor.client.mutate;
    editor.client.mutate = async () => {
      throw new Error("the frame is locked");
    };
    await expect(k.session.settleEdits(false)).rejects.toThrow(
      /frame is locked/,
    );
    expect(k.session.state().uncommitted).toBe(true);
    // The draft is still there: the next save takes it.
    editor.client.mutate = mutate;
    await k.session.settleEdits(false);
    expect(k.session.state().uncommitted).toBe(false);
    k.dispose();
  });

  it("a name reaches the PSD, and a second export is the same file", async () => {
    const k = open();
    expect(
      await k.session.importBytes("a.psd", await layeredPsdBytes(["Notes"])),
    ).toBe(true);
    expect(k.session.setLayerName(1, "Ink")).toBe(true);
    const out = (await k.session.psdExportBytes())!;
    expect(records(out.bytes).map((l) => l.name)).toEqual([
      "Background",
      "Ink",
    ]);
    const again = (await k.session.psdExportBytes())!;
    expect(Buffer.from(again.bytes).equals(Buffer.from(out.bytes))).toBe(true);
    k.dispose();
  });

  it("the resolution is an edit: saved with the picture, written to the PSD", async () => {
    const fake = placed(psdBytes());
    const a = open(fake);
    expect(await a.session.ingestSelection()).toBe(true);
    a.session.setResolution(144);
    expect(a.session.state().uncommitted).toBe(true);
    const psd = (await a.session.psdExportBytes())!;
    expect(engine.readPpi(psd.bytes)).toBe(144);
    expect(await a.session.commitToDocument()).toBe(true);
    a.dispose();
    const b = open(fake);
    expect(await b.session.ingestSelection()).toBe(true);
    expect(b.session.state().ppi).toBeCloseTo(144, 0);
    b.dispose();
  });

  it("selecting something is not an edit", async () => {
    const k = open();
    const bytes = await layeredPsdBytes(["Notes"]);
    expect(await k.session.importBytes("a.psd", bytes)).toBe(true);
    expect(k.session.selectAll()).toBe(true);
    k.session.setActiveLayer(0);
    expect(k.session.state().uncommitted).toBe(false);
    const out = (await k.session.psdExportBytes())!;
    expect(Buffer.from(out.bytes).equals(Buffer.from(bytes))).toBe(true);
    k.dispose();
  });

  it("the PSD section and the Layers panel edit the same layers", async () => {
    const k = open();
    expect(
      await k.session.importBytes("a.psd", await layeredPsdBytes(["Notes"])),
    ).toBe(true);
    expect(k.session.psdRenameLayer(1, "FromPsd")).toBe(true);
    expect(k.session.state().layers.layers[1]!.name).toBe("FromPsd");
    expect(await k.session.setLayerOpacity(1, 0.5)).toBe(true);
    const row = k.session.state().psd!.layers[1]!;
    expect([row.name, row.opacity]).toEqual(["FromPsd", 128]);
    const out = (await k.session.psdExportBytes())!;
    expect(records(out.bytes).map((l) => [l.name, l.opacity])).toEqual([
      ["Background", 255],
      ["FromPsd", 128],
    ]);
    k.dispose();
  });
});

describe("an adjustment is applied once", () => {
  const INVERTED = [245, 225, 205, 255];

  it("a new adjustment layer takes the panel's values with it", async () => {
    const k = open();
    expect(await k.session.importBytes("a.psd", psdBytes())).toBe(true);
    k.session.setParams({ invert: true });
    expect(await k.session.addAdjustmentLayer()).toBe(true);
    expect(k.session.state().params.invert).toBe(false);
    const png = async () =>
      firstPixel((await k.session.rasterExportBytes("png"))!.bytes);
    expect(await png()).toEqual(INVERTED);
    // Selecting the layer shows its values; they are not applied again.
    k.session.setActiveLayer(1);
    expect(k.session.state().params.invert).toBe(true);
    expect(await png()).toEqual(INVERTED);

    // Undo puts the values back in the panel, redo takes them out.
    await k.session.undo();
    expect(k.session.state().editingAdjustment).toBeNull();
    expect(k.session.state().params.invert).toBe(true);
    await k.session.redo();
    expect(k.session.state().params.invert).toBe(false);
    expect(await png()).toEqual(INVERTED);
    k.dispose();
  });

  it("a refused layer leaves the panel as it was", async () => {
    const k = open();
    expect(await k.session.importBytes("a.psd", psdBytes())).toBe(true);
    const params = k.session.state().params;
    expect(await k.session.addAdjustmentLayer()).toBe(false);
    expect(k.session.state().params).toEqual(params);
    expect(k.session.state().uncommitted).toBe(false);
    k.dispose();
  });
});

describe("a file describes the image as it is now", () => {
  it("Save after a change writes the change, and equals a fresh export", async () => {
    const k = open();
    expect(
      await k.session.importBytes(
        "ramp.png",
        png16(2, 1, [1, 12345, 45678, 65535]),
      ),
    ).toBe(true);
    k.session.setResolution(72);
    expect(await k.session.applyToFile()).not.toBeNull();
    k.session.setResolution(300);
    expect(k.session.state().saveBack).toBeNull();
    expect(await k.session.saveToFile()).toBe(true);
    expect(engine.readPpi(k.saved[0]!)).toBeCloseTo(300, 0);
    const fresh = (await k.session.rasterExportBytes("png"))!;
    expect(Buffer.from(k.saved[0]!).equals(Buffer.from(fresh.bytes))).toBe(
      true,
    );
    k.dispose();
  });

  it("staged bytes are handed over as they are while nothing changed", async () => {
    const k = open();
    expect(await k.session.importBytes("a.psd", psdBytes())).toBe(true);
    const staged = (await k.session.applyToFile())!;
    expect(await k.session.saveToFile()).toBe(true);
    expect(k.saved[0]).toBe(staged.bytes);
    // A slider moved: they no longer describe what is shown.
    k.session.setParams({ invert: true });
    expect(k.session.state().saveBack).toBeNull();
    k.dispose();
  });

  it("a flattened save-back leaves the PSD's own layers for the next export", async () => {
    const bytes = await layeredPsdBytes(["Notes"]);
    const k = open();
    expect(await k.session.importBytes("a.psd", bytes)).toBe(true);
    const flat = (await k.session.applyToFile())!;
    expect(records(flat.bytes)).toHaveLength(1);
    const out = (await k.session.psdExportBytes())!;
    expect(Buffer.from(out.bytes).equals(Buffer.from(bytes))).toBe(true);
    k.dispose();
  });
});

/** Two 16-bit pixels that differ only below the eighth bit. */
const PNG16 = png16(2, 1, [30000, 200, 300, 65535]);

describe("a layered export needs no PSD to start from", () => {
  const names = (bytes: Uint8Array) => records(bytes).map((l) => l.name);

  it("a PNG with an added layer is written as a PSD and as a layered TIFF", async () => {
    const k = open();
    expect(await k.session.importBytes("shot.png", PNG16)).toBe(true);
    k.session.setResolution(144);
    expect(await k.session.addLayer("Notes")).toBe(true);
    const psd = (await k.session.psdExportBytes())!;
    expect(psd.fileName).toBe("shot.psd");
    expect(names(psd.bytes)).toEqual(["Background", "Notes"]);
    expect(engine.readPpi(psd.bytes)).toBe(144);
    // The layered TIFF writer takes 8-bit documents: refused, not reduced.
    expect(await k.session.layeredTiffExportBytes()).toBeNull();
    expect(k.session.state().status).toContain("16-bit");
    k.dispose();
  });

  it("a picture reopened from its frame keeps its layers in the PSD", async () => {
    const fake = placed(await layeredPsdBytes(["Notes"]));
    const a = open(fake);
    expect(await a.session.ingestSelection()).toBe(true);
    expect(a.session.setLayerName(1, "Ink")).toBe(true);
    expect(await a.session.commitToDocument()).toBe(true);
    a.dispose();
    const b = open(fake);
    expect(await b.session.ingestSelection()).toBe(true);
    const out = (await b.session.psdExportBytes())!;
    expect(names(out.bytes)).toEqual(["Background", "Ink"]);
    b.dispose();
  });

  it("a 16-bit PNG is saved back with 16 bits", async () => {
    const k = open();
    expect(await k.session.importBytes("deep.png", PNG16)).toBe(true);
    const back = (await k.session.applyToFile())!;
    // IHDR's bit depth.
    expect(back.bytes[24]).toBe(16);
    const { handle } = engine.decode(back.bytes);
    expect([...engine.imageSamples16(handle)].slice(0, 3)).toEqual([
      30000, 200, 300,
    ]);
    engine.freeImage(handle);
    k.dispose();
  });

  it("panel values that are in no layer refuse the export and flatten nothing", async () => {
    const k = open();
    const bytes = await layeredPsdBytes(["Notes"]);
    expect(await k.session.importBytes("a.psd", bytes)).toBe(true);
    k.session.setParams({ invert: true });
    expect(await k.session.psdExportBytes()).toBeNull();
    expect(k.session.state().status).toMatch(/in no layer yet/);
    k.dispose();
  });
});

describe("a commit keeps the print intent (image ADR 493)", () => {
  const cmyk = new Uint8Array(
    readFileSync(
      new URL(
        "../../image-conformance/fixtures/photoshop/cmyk-stacks/normal-stack.psd",
        import.meta.url,
      ),
    ),
  );
  /** The frame's picture: a TIFF, separated (tag 262 = 5), with how many
   *  samples a pixel (tag 277). */
  const tiffTags = (b: Uint8Array) => {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const le = b[0] === 0x49;
    const ifd = v.getUint32(4, le);
    const tags = new Map<number, number>();
    for (let i = 0; i < v.getUint16(ifd, le); i++) {
      const at = ifd + 2 + i * 12;
      tags.set(v.getUint16(at, le), v.getUint16(at + 8, le));
    }
    return { photometric: tags.get(262), samples: tags.get(277) };
  };

  it("with nothing edited it writes nothing: the frame keeps the file", async () => {
    const fake = placed(cmyk);
    const k = open(fake);
    expect(await k.session.ingestSelection()).toBe(true);
    expect(await k.session.commitToDocument()).toBe(true);
    expect(k.session.state().status).toMatch(/Nothing has changed/);
    expect(fake.placed.get("u1")).toBe(cmyk);
    k.dispose();
  });

  it("a flat CMYK picture stays CMYK when it is edited", async () => {
    const fake = placed(
      new Uint8Array(
        readFileSync(
          new URL(
            "../../image-conformance/fixtures/photoshop/cmyk-stacks/patches.psd",
            import.meta.url,
          ),
        ),
      ),
    );
    const k = open(fake);
    expect(await k.session.ingestSelection()).toBe(true);
    expect(k.session.state().mode.color).toBe("cmyk");
    expect(k.session.setLayerName(0, "Ink")).toBe(true);
    expect(await k.session.commitToDocument()).toBe(true);
    k.dispose();
    const out = fake.placed.get("u1")!;
    expect(tiffTags(out)).toEqual({ photometric: 5, samples: 4 });
    expect(engine.readPpi(out)).toBe(72);
  });

  it("an edited CMYK picture is a CMYK TIFF in its frame, and again after reopening", async () => {
    const fake = placed(cmyk);
    const a = open(fake);
    expect(await a.session.ingestSelection()).toBe(true);
    const layers = a.session.state().layers.layers.length;
    expect(a.session.setLayerName(1, "Ink")).toBe(true);
    expect(await a.session.commitToDocument()).toBe(true);
    a.dispose();
    const first = fake.placed.get("u1")!;
    expect(tiffTags(first)).toEqual({ photometric: 5, samples: 4 });

    const b = open(fake);
    expect(await b.session.ingestSelection()).toBe(true);
    expect(b.session.state().layers.layers).toHaveLength(layers);
    expect(b.session.setLayerName(1, "Ink again")).toBe(true);
    expect(await b.session.commitToDocument()).toBe(true);
    b.dispose();
    // Only a name changed: the inks are the same, byte for byte.
    expect(Buffer.from(fake.placed.get("u1")!).equals(Buffer.from(first))).toBe(
      true,
    );
  });
});

describe("Photoshop's own files", () => {
  const dir = fileURLToPath(
    new URL("../../image-conformance/fixtures/photoshop/", import.meta.url),
  );
  const files = [...new Bun.Glob("**/*.{psd,psb}").scanSync({ cwd: dir })];

  it("an untouched one is written back byte for byte; a renamed layer is written or refused", async () => {
    expect(files.length).toBeGreaterThan(200);
    const changed: string[] = [];
    const lost: string[] = [];
    let written = 0;
    let refused = 0;
    for (const file of files.sort()) {
      const input = readFileSync(dir + file);
      const k = open();
      try {
        expect(await k.session.importBytes(file, Uint8Array.from(input))).toBe(
          true,
        );
        const same = await k.session.psdExportBytes();
        if (!same || !input.equals(Buffer.from(same.bytes))) changed.push(file);
        const top = k.session.state().layers.layers.length - 1;
        if (top < 1) continue;
        expect(k.session.setLayerName(top, "RENAMED")).toBe(true);
        const out = await k.session.psdExportBytes();
        if (out === null) {
          refused += 1;
          expect(k.session.state().status).toMatch(/not exported/);
        } else if (records(out.bytes).some((l) => l.name === "RENAMED")) {
          written += 1;
        } else lost.push(file);
      } finally {
        k.dispose();
      }
    }
    expect({ changed, lost }).toEqual({ changed: [], lost: [] });
    console.log(`${written} renames written, ${refused} refused`);
    expect(written).toBeGreaterThan(200);
  }, 120_000);
});
