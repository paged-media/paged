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

// The drawing as a document of its own (draw ADR 385): what New, Open and
// Save ask of the bundle, over a small fake of its host. In the browser:
// tests/journey/focused/solo-draw.journey.spec.ts of the editor.

import { describe, expect, it } from "bun:test";

import type { BundleHost } from "@paged-media/plugin-api";
import { zip } from "@paged-media/helpers";

import {
  drawingFormats,
  drawingKind,
  isDrawingProject,
  newDrawingForm,
  newDrawingOf,
} from "../src/document/drawing-kind";

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder().decode(b);

/** A Paged project with these spreads. */
const project = (...spreads: string[]) =>
  zip([
    [
      "MasterSpreads/MasterSpread_a.xml",
      bytes('<Page/><Page/><TextFrame NextTextFrame="x"/>'),
    ],
    ...spreads.map((xml, i): [string, Uint8Array] => [
      `Spreads/Spread_${i}.xml`,
      bytes(xml),
    ]),
  ]);
const BOARD = '<Spread><Page Self="p"/><Rectangle/></Spread>';

function setUp() {
  const fake = {
    opened: [] as string[],
    created: [] as unknown[],
    mutated: [] as unknown[],
    ran: [] as string[],
    invoked: [] as unknown[],
    refusal: null as Error | null,
    importRefusal: null as Error | null,
    arranges: true,
  };
  const host = {
    log: { warn() {} },
    editor: {
      registries: {
        commands: { invoke: async (id: string) => void fake.ran.push(id) },
      },
    },
    document: {
      mutate: async (m: unknown) => {
        fake.mutated.push(m);
        return fake.arranges
          ? { applied: true }
          : { applied: false, error: "no room" };
      },
    },
    documents: { exportPaged: async () => bytes("saved") },
    nativeDocument: {
      async open(b: Uint8Array) {
        if (fake.refusal) throw fake.refusal;
        fake.opened.push(text(b));
      },
      async create(options: unknown, fill: () => Promise<void>) {
        await fill();
        fake.created.push(options);
      },
    },
    objects: {
      async invoke(id: string, args: { name: string }) {
        if (fake.importRefusal) throw fake.importRefusal;
        fake.invoked.push([id, args.name]);
      },
    },
  } as unknown as BundleHost;
  return { fake, kind: drawingKind(host) };
}

const file = (name: string, content: Uint8Array = bytes(name)) => ({
  name,
  bytes: content,
  mimeType: "",
});

describe("which project is a drawing", () => {
  it("is the kind the application names", () => {
    expect(setUp().kind.id).toBe("media.paged.draw.documentKind.drawing");
  });

  it("pages that stand alone are artboards, whatever the masters hold", async () => {
    expect(await isDrawingProject(project(BOARD, BOARD))).toBe(true);
    expect(
      await isDrawingProject(project('<Page/><TextFrame NextTextFrame="n"/>')),
    ).toBe(true);
  });

  it("facing pages or threaded text are a publication's", async () => {
    expect(await isDrawingProject(project(BOARD, "<Page /><Page />"))).toBe(
      false,
    );
    expect(
      await isDrawingProject(project('<Page/><TextFrame NextTextFrame="u1"/>')),
    ).toBe(false);
  });

  it("what is no project is told apart from a publication", async () => {
    expect(await isDrawingProject(bytes("GIF89a"))).toBeNull();
    expect(
      await isDrawingProject(zip([["word/document.xml", bytes("")]])),
    ).toBe(null);
  });
});

describe("New", () => {
  it("asks for the size, the units and how many artboards", () => {
    const form = newDrawingForm();
    expect(form.fields.map((f) => [f.id, f.kind])).toEqual([
      ["width", "length"],
      ["height", "length"],
      ["unit", "unit"],
      ["boards", "number"],
    ]);
    expect(form.presets!.map((p) => p.id)).toEqual([
      "a4Landscape",
      "a4",
      "letter",
      "screen",
      "square",
    ]);
    expect(form.check!({ width: 100, height: 50, boards: 3 })).toEqual({
      note: "3 artboards. As a picture each is 100 × 50 pixels at 1×.",
    });
  });

  it("an answer that is none is the usual one; one too large is the largest", () => {
    const usual = newDrawingOf();
    expect(usual.boards).toBe(1);
    expect(usual.width).toBeGreaterThan(usual.height);
    expect(newDrawingOf({ width: "wide", height: -3, boards: 0 })).toEqual(
      usual,
    );
    expect(newDrawingOf({ width: 1e9, height: 1e9, boards: 1e9 })).toEqual({
      width: 14_400,
      height: 14_400,
      boards: 100,
    });
  });

  it("makes the artboards side by side, each with a place of its own, and hands over the rectangle tool", async () => {
    const { fake, kind } = setUp();
    await kind.newDocument(undefined, { width: 200, height: 100, boards: 3 });
    expect(fake.mutated).toEqual([
      { op: "arrangeArtboards", args: { columns: 3, spacing: 72 } },
    ]);
    expect(fake.created).toEqual([{ size: [200, 100], count: 3 }]);
    expect(fake.ran).toEqual(["paged.tool.activate.paged.tool.rectangle"]);
    await kind.newDocument(undefined, { boards: 9 });
    expect(fake.mutated[1]).toEqual({
      op: "arrangeArtboards",
      args: { columns: 3, spacing: 72 },
    });
  });

  it("artboards that cannot be placed make no drawing", async () => {
    const { fake, kind } = setUp();
    fake.arranges = false;
    await expect(kind.newDocument(undefined, {})).rejects.toThrow("no room");
    expect(fake.created).toEqual([]);
  });
});

describe("Open", () => {
  it("only a Paged drawing is saved under its own name", () => {
    expect(
      drawingFormats().map((f) => [f.extensions[0], f.save ?? true]),
    ).toEqual([
      [".paged", true],
      [".svg", false],
      [".ai", false],
      [".pdf", false],
      [".dxf", false],
    ]);
  });

  it("a drawing and an SVG replace the document; the select tool is at hand", async () => {
    const { fake, kind } = setUp();
    const drawing = project(BOARD);
    await kind.open(file("Poster.paged", drawing));
    await kind.open(file("Mark.SVG", bytes("<svg/>")));
    expect(fake.opened).toEqual([text(drawing), "<svg/>"]);
    expect(fake.ran).toEqual([
      "paged.tool.activate.paged.tool.select",
      "paged.tool.activate.paged.tool.select",
    ]);
  });

  it("a PDF, and an Illustrator file that holds one, is read by the PDF module", async () => {
    const { fake, kind } = setUp();
    await kind.open(file("a.pdf"));
    await kind.open(file("b.ai"));
    expect(fake.invoked).toEqual([
      ["media.paged.pdf.importPdf", "a.pdf"],
      ["media.paged.pdf.importPdf", "b.ai"],
    ]);
    fake.importRefusal = new Error("invalidArgument: it is locked");
    await expect(kind.open(file("c.pdf"))).rejects.toThrow(/^it is locked$/);
  });

  it("a publication, a damaged file and what is no drawing open nothing and say why", async () => {
    const { fake, kind } = setUp();
    await expect(
      kind.open(file("Book.paged", project("<Page/><Page/>"))),
    ).rejects.toThrow("Open it in the full Paged editor.");
    await expect(kind.open(file("Letter.docx"))).rejects.toThrow(
      "it is no drawing of this kind",
    );
    fake.refusal = new Error("bad zip");
    await expect(kind.open(file("x.svg"))).rejects.toThrow("it is damaged");
    expect(fake.opened).toEqual([]);
    expect(fake.ran).toEqual([]);
  });

  it("keeping the open drawing is no failure", async () => {
    const { fake, kind } = setUp();
    fake.refusal = new DOMException("kept", "AbortError");
    await expect(kind.open(file("x.svg"))).rejects.toBe(fake.refusal);
  });
});

it("Save writes the document as it stands", async () => {
  const { kind } = setUp();
  const saved = await kind.serialize!("paged");
  expect(text(saved.bytes)).toBe("saved");
  expect(saved.losses).toEqual([]);
});
