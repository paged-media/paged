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

// The picture as a document of its own (image ADR 498): what New, Open and
// Save ask of the bundle, over a small fake of it. In the browser:
// tests/journey/focused/solo-image.journey.spec.ts of the editor.

import { describe, expect, it } from "bun:test";

import type {
  BundleHost,
  DocumentKindContribution,
  ToolContribution,
} from "@paged-media/plugin-api";
import { zip } from "@paged-media/helpers";

import manifest from "../manifest.json" with { type: "json" };
import { ownPicture } from "../src/own-picture";
import {
  contributePictureKind,
  isPictureProject,
  layeredLosses,
  newPictureForm,
  newPictureOf,
  PICTURE_KIND_ID,
  pictureFormats,
  type PictureEditor,
} from "../src/picture-kind";
import { IDENTITY_PARAMS } from "../src/engine";
import { contributeWhereItRuns } from "../src/picture-tools";

const text = (b: Uint8Array) => new TextDecoder().decode(b);
const bytes = (s: string) => new TextEncoder().encode(s);
const file = (name: string, content: Uint8Array = bytes(name)) => ({
  name,
  bytes: content,
  mimeType: "",
});
const gone = { dispose() {} };

/** A Paged project of one page with `inside` on it. */
const project = (inside: string) =>
  zip([
    ["MasterSpreads/MasterSpread_a.xml", bytes("<Page/><TextFrame/>")],
    [
      "Spreads/Spread_a.xml",
      bytes(`<Spread><Page Self="p"/>${inside}</Spread>`),
    ],
  ]);

function setUp({ gpu = true, active = true, features = ALL } = {}) {
  const fake = {
    opened: [] as string[],
    entered: [] as unknown[],
    selected: [] as unknown[],
    made: [] as unknown[],
    status: "",
    layered: bytes("layered") as Uint8Array | null,
    flat: bytes("flat") as Uint8Array | null,
    refusal: null as Error | null,
    /** The image in the document's frame. */
    placed: true,
    enters: true,
    params: IDENTITY_PARAMS,
    dialog: null as { kind: string } | null,
    adjustmentLayers: 0,
    nameOfSource: "",
    side: 100,
  };
  const session = {
    state: () => ({
      source: { width: fake.side, height: 10, elementId: "r" },
      status: fake.status,
      layers: { layers: [], comps: [] },
      dialog: fake.dialog,
      typeEdit: null,
      busy: false,
      params: fake.params,
      editingAdjustment: null,
    }),
    onDidChange: () => gone,
    engineGpu: async () => gpu,
    psdExportBytes: async () =>
      fake.layered && { bytes: fake.layered, fileName: "a.psd" },
    flatPsdBytes: async () =>
      fake.flat && { bytes: fake.flat, fileName: "a.psd" },
    newImageFile: async (o: unknown) => (fake.made.push(o), bytes("new")),
    nameSource: (name: string) => void (fake.nameOfSource = name),
    addAdjustmentLayer: async () => {
      fake.params = IDENTITY_PARAMS;
      return ++fake.adjustmentLayers > 0;
    },
  };
  const kinds: DocumentKindContribution[] = [];
  const host = {
    supports: (f: string) => features.includes(f),
    log: { warn() {} },
    contribute: {
      documentKind(kind: DocumentKindContribution) {
        kinds.push(kind);
        return { active, ...gone };
      },
    },
    nativeDocument: {
      async open(b: Uint8Array) {
        if (fake.refusal) throw fake.refusal;
        fake.opened.push(text(b));
      },
    },
    documents: { exportPaged: async () => bytes("project") },
    document: {
      onDidOpen: () => gone,
      tree: async () => [
        {
          id: null,
          children: [
            { id: { kind: "group", id: "g" }, children: [] },
            { id: { kind: "rectangle", id: "r" } },
          ],
        },
      ],
    },
    assets: { getPlacedImage: async () => (fake.placed ? { uri: "a" } : null) },
    selection: {
      set: async (ids: unknown) => void fake.selected.push(ids),
    },
    transformBox: { active: () => null },
    shell: {
      async enterEditContext(...args: unknown[]) {
        if (!fake.enters) return false;
        fake.entered.push(args);
        return true;
      },
    },
  } as unknown as BundleHost;
  const handle = contributePictureKind(host, {
    session,
    taken: async () => undefined,
  } as unknown as PictureEditor);
  return { fake, host, session, handle, kind: kinds[0]! };
}

const ALL = [
  "contribute.documentKind@1",
  "document.openNative@1",
  "shell.enterEditContext@1",
];

describe("what the application opens and saves", () => {
  it("saves a Photoshop picture or a project, and opens every picture", () => {
    const formats = pictureFormats();
    expect(
      formats.filter((f) => f.save !== false).flatMap((f) => f.extensions),
    ).toEqual([".psd", ".psb", ".paged"]);
    const opens = formats.flatMap((f) => f.extensions);
    for (const e of [".png", ".jpg", ".tif", ".webp"])
      expect(opens).toContain(e);
    expect(new Set(opens).size).toBe(opens.length);
  });

  it("is the kind the manifest declares", () => {
    expect(setUp().kind.id).toBe(PICTURE_KIND_ID);
    expect(PICTURE_KIND_ID).toBe("media.paged.image.documentKind.picture");
    expect(manifest.contributes.documentKinds).toEqual([PICTURE_KIND_ID]);
  });

  it("is no kind for a host that cannot hold a context open", () => {
    const { handle, kind } = setUp({ features: ALL.slice(0, 2) });
    expect(handle.active).toBe(false);
    expect(kind).toBeUndefined();
  });

  it("marks the module only where the application is one of pictures", () => {
    const own = setUp();
    expect(ownPicture(own.host) && ownPicture(own.session)).toBe(true);
    const full = setUp({ active: false });
    expect(ownPicture(full.host) || ownPicture(full.session)).toBe(false);
  });
});

describe("New", () => {
  const form = newPictureForm();

  it("begins with the values it makes a picture from", () => {
    const own = Object.fromEntries(
      form.fields.flatMap((f) => ("value" in f ? [[f.id, f.value]] : [])),
    );
    expect(newPictureOf(own)).toEqual(newPictureOf());
  });

  it("says how large the picture prints, and when it is too large", () => {
    const a = { width: 300, height: 600, ppi: 300, background: "white" };
    expect(form.check!(a).note).toContain("2.5 × 5.1 cm");
    expect(form.check!({ ...a, ppi: 72 }).note).toContain("10.6 × 21.2 cm");
    expect(
      form.check!({ ...a, width: 29_000, height: 29_000 }).problem,
    ).toMatch(/megapixels/);
  });

  it("makes the picture it was asked for and is in its pixels", async () => {
    const { fake, kind } = setUp();
    await kind.newDocument(undefined, {
      width: 200,
      height: 100,
      ppi: 72,
      background: "transparent",
    });
    expect(fake.made).toEqual([
      { width: 200, height: 100, ppi: 72, background: "transparent" },
    ]);
    expect(fake.opened).toEqual(["new"]);
    expect(fake.entered).toEqual([
      [
        "rasterImage",
        { kind: "rectangle", id: "r" },
        { stays: true, tool: "media.paged.image.tool.move" },
      ],
    ]);
  });

  it("takes foreign answers for its defaults", () => {
    expect(
      newPictureOf({ width: -4, height: Number.NaN, background: "red" }),
    ).toEqual(newPictureOf());
  });
});

describe("Open", () => {
  it("enters the picture's pixels under the file's name", async () => {
    const { fake, kind } = setUp();
    await kind.open(file("cat.png"));
    expect(fake.opened).toEqual(["cat.png"]);
    expect(fake.selected).toEqual([[{ kind: "rectangle", id: "r" }]]);
    expect(fake.nameOfSource).toBe("cat.png");
  });

  it("reports what failed instead of an open picture", async () => {
    const entering = setUp();
    entering.fake.enters = false;
    await expect(entering.kind.open(file("a.png"))).rejects.toThrow(
      "its pixels could not be opened for editing",
    );
    const undecoded = setUp();
    undecoded.fake.status = "the decoder gave up";
    undecoded.session.state = ((state) => () => ({
      ...state(),
      source: null as never,
    }))(undecoded.session.state);
    await expect(undecoded.kind.open(file("a.png"))).rejects.toThrow(
      "the decoder gave up",
    );
    const empty = setUp();
    empty.fake.placed = false;
    await expect(empty.kind.open(file("a.png"))).rejects.toThrow(
      "the file holds no picture",
    );
    const damaged = setUp();
    damaged.fake.refusal = new Error("bad magic 0x00");
    await expect(damaged.kind.open(file("a.png"))).rejects.toThrow(
      "it is damaged, or it is no picture of this kind",
    );
    expect(damaged.fake.entered).toEqual([]);
  });

  it("takes a document that was kept for no failure", async () => {
    const { fake, kind } = setUp();
    fake.refusal = new DOMException("kept", "AbortError");
    await expect(kind.open(file("a.png"))).rejects.toThrow("kept");
  });

  it("refuses a publication before it opens it", async () => {
    const { fake, kind } = setUp();
    const open = (inside: string) =>
      kind.open(file("a.paged", project(inside)));
    await open("<Rectangle/>");
    expect(fake.opened).toHaveLength(1);
    for (const inside of [
      "",
      "<Rectangle/><TextFrame/>",
      "<Group><Rectangle/></Group>",
      "<Rectangle/><Rectangle/>",
      "<Rectangle/><Page/>",
    ])
      await expect(open(inside)).rejects.toThrow(/full Paged editor/);
    expect(fake.opened).toHaveLength(1);
    expect(await isPictureProject(bytes("no archive"))).toBe(false);
  });

  it("marks the tools that need a GPU where there is none", async () => {
    const { fake, host, kind } = setUp({ gpu: false });
    const contributed: ToolContribution[] = [];
    contributeWhereItRuns(
      host,
      { id: "media.paged.image.tool.brush" } as ToolContribution,
      (tool) => (contributed.push(tool), gone),
    );
    await kind.open(file("a.png"));
    await kind.open(file("b.png"));
    expect(contributed.map((c) => c.unavailable)).toEqual([
      undefined,
      "Needs WebGPU",
    ]);
    expect(fake.entered[0]).toMatchObject({
      2: { tool: "media.paged.image.tool.marqueeRect" },
    });
  });
});

describe("Save", () => {
  it("writes the layers, and the project whole", async () => {
    const { kind } = setUp();
    const psd = await kind.serialize("psd");
    expect([text(psd.bytes), psd.losses]).toEqual(["layered", []]);
    const paged = await kind.serialize("paged");
    expect([text(paged.bytes), paged.losses]).toEqual(["project", []]);
  });

  it("says what is lost where the layers cannot be written", async () => {
    const { fake, kind } = setUp();
    fake.layered = null;
    fake.status = "a Develop layer";
    const { bytes: written, losses } = await kind.serialize("psd");
    expect(text(written)).toBe("flat");
    expect(losses).toEqual([
      expect.stringContaining("one layer"),
      "a Develop layer",
    ]);
    fake.flat = null;
    await expect(kind.serialize("psd")).rejects.toThrow("a Develop layer");
  });

  it("names what a Photoshop file with its layers does not hold", () => {
    const of = (layers: object[], comps: object[]) =>
      layeredLosses({ layers: { layers, comps } } as never);
    expect(of([{ fillKind: "solid" }, { fillKind: null }], [])).toEqual([]);
    expect(of([{ fillKind: "pattern" }], [{}])).toEqual([
      "Pattern fill layers: they become pixels",
      "Layer comps",
    ]);
  });

  it("offers the large format to a large picture only", () => {
    const { fake, kind } = setUp();
    const offered = () =>
      ["psd", "psb", "paged"].filter((f) => kind.savesAs!(f));
    expect(offered()).toEqual(["psd", "paged"]);
    fake.side = 30_001;
    expect(offered()).toEqual(["psb", "paged"]);
  });

  it("puts pending adjustments into a layer, and waits for a filter", async () => {
    const { fake, kind } = setUp();
    await kind.finishEdit!();
    expect(fake.adjustmentLayers).toBe(0);
    fake.params = { ...IDENTITY_PARAMS, exposureEv: 1 };
    await kind.finishEdit!();
    expect(fake.adjustmentLayers).toBe(1);
    fake.dialog = { kind: "filter" };
    await expect(kind.finishEdit!()).rejects.toThrow("filter");
  });
});
