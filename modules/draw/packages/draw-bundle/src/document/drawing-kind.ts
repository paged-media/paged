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

// The drawing as a document of its own (editor ADR 1269, draw ADR 385): New,
// Open and Save of an application whose files are drawings. A drawing is a
// Paged document whose pages are its artboards; what is here is how one
// begins, which files it can be read from, and what is no drawing.

import type {
  BundleHost,
  DocumentFormat,
  DocumentKindContribution,
  Mutation,
  NewDocumentAnswers,
  NewDocumentForm,
} from "@paged-media/plugin-api";
import { pageSize, unzip } from "@paged-media/helpers";
import { defineMessages, t } from "@paged-media/strings";

import { runHostCommand } from "../host-command";
import { bootInterchange } from "../interchange-wasm";

export const DRAWING_KIND_ID = "media.paged.draw.documentKind.drawing";

const KIND = defineMessages("draw.documentKind", {
  title: "Drawing",
  paged: "Paged drawing",
  svg: "SVG drawing",
  pdf: "PDF document",
  ai: "Illustrator drawing",
  dxf: "DXF drawing",
  newTitle: "New drawing",
  width: "Width",
  height: "Height",
  unit: "Units",
  boards: "Artboards",
  a4Landscape: "A4 landscape",
  a4: "A4",
  letter: "Letter",
  screen: "Screen",
  square: "Square",
  size: "{count, plural, one {One artboard} other {# artboards}}. As a picture each is {width} × {height} pixels at 1×.",
  publication:
    "it is a publication with facing pages or text that runs from frame to frame. Open it in the full Paged editor.",
  unreadable: "it is damaged, or it is no drawing of this kind",
  empty: "there is nothing in it that can be drawn",
});

export function drawingFormats(): readonly DocumentFormat[] {
  const read = (
    id: "svg" | "pdf" | "ai" | "dxf",
    mimeType: string,
    ...extensions: string[]
  ): DocumentFormat => ({
    id,
    label: t(KIND[id]),
    extensions: [`.${id}`, ...extensions],
    mimeType,
    save: false,
    template: false,
  });
  return [
    {
      id: "paged",
      label: t(KIND.paged),
      extensions: [".paged"],
      mimeType: "application/x-paged+zip",
    },
    read("svg", "image/svg+xml", ".svgz"),
    read("ai", "application/illustrator"),
    read("pdf", "application/pdf"),
    read("dxf", "image/vnd.dxf"),
  ];
}

// ── what New asks ───────────────────────────────────────────────────

const [A4_WIDTH, A4_HEIGHT] = pageSize("a4");
const PRESETS: ReadonlyArray<readonly [string, string, number, number]> = [
  ["a4Landscape", KIND.a4Landscape, A4_HEIGHT, A4_WIDTH],
  ["a4", KIND.a4, A4_WIDTH, A4_HEIGHT],
  ["letter", KIND.letter, ...pageSize("letter")],
  ["screen", KIND.screen, 1920, 1080],
  ["square", KIND.square, 1080, 1080],
];

/** A PDF page is at most 200 inches on a side. */
const MAX_SIDE_PT = 14_400;
const MAX_BOARDS = 100;
/** Between two artboards of a new drawing, pt. */
const SPACING_PT = 72;

/** The form's answers as the drawing is made from them; a missing or foreign
 *  one is the default. */
export function newDrawingOf(answers: NewDocumentAnswers = {}) {
  const between = (key: string, usual: number, most: number) => {
    const value = Number(answers[key]);
    return value >= 1 ? Math.min(value, most) : usual;
  };
  return {
    width: between("width", A4_HEIGHT, MAX_SIDE_PT),
    height: between("height", A4_WIDTH, MAX_SIDE_PT),
    boards: Math.round(between("boards", 1, MAX_BOARDS)),
  };
}

export function newDrawingForm(): NewDocumentForm {
  const usual = newDrawingOf();
  const side = { kind: "length", min: 1, max: MAX_SIDE_PT } as const;
  return {
    title: t(KIND.newTitle),
    presets: PRESETS.map(([id, label, width, height]) => ({
      id,
      label: t(label),
      answers: { width, height },
    })),
    fields: [
      { ...side, id: "width", label: t(KIND.width), value: usual.width },
      { ...side, id: "height", label: t(KIND.height), value: usual.height },
      { kind: "unit", id: "unit", label: t(KIND.unit) },
      {
        kind: "number",
        id: "boards",
        label: t(KIND.boards),
        value: usual.boards,
        min: 1,
        max: MAX_BOARDS,
      },
    ],
    check(answers) {
      const { width, height, boards } = newDrawingOf(answers);
      return {
        note: t(KIND.size, {
          count: boards,
          width: Math.round(width),
          height: Math.round(height),
        }),
      };
    },
  };
}

// ── what is a drawing ───────────────────────────────────────────────

/** Is a Paged project a drawing: each page stands alone, and no text runs
 *  from one frame to another? Read from the file, before anything opens.
 *  Null: it is no Paged project at all. */
export async function isDrawingProject(
  bytes: Uint8Array,
): Promise<boolean | null> {
  let entries: Array<[string, Uint8Array]>;
  try {
    entries = await unzip(bytes);
  } catch {
    return null;
  }
  const text = new TextDecoder();
  const spreads = entries
    .filter(([path]) => /^Spreads\/.*\.xml$/.test(path))
    .map(([, xml]) => text.decode(xml));
  if (spreads.length === 0) return null;
  return spreads.every(
    (xml) =>
      (xml.match(/<Page[\s/>]/g)?.length ?? 0) <= 1 &&
      !/\bNextTextFrame="(?!n")[^"]+"/.test(xml),
  );
}

/** The sentence of a typed command's refusal, without its code. */
const reasonOf = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^\w+:\s+/,
    "",
  );

const isAbort = (error: unknown): boolean =>
  error instanceof Error && error.name === "AbortError";

// ── the kind ────────────────────────────────────────────────────────

export function drawingKind(host: BundleHost): DocumentKindContribution {
  const hold = (tool: string) =>
    runHostCommand(host, `paged.tool.activate.paged.tool.${tool}`);

  async function replace(bytes: Uint8Array): Promise<void> {
    try {
      await host.nativeDocument.open(bytes);
    } catch (err) {
      // The open document was kept (an abort), which is no failure.
      if (isAbort(err)) throw err;
      throw new Error(t(KIND.unreadable), { cause: err });
    }
  }

  /** What is in a PDF, and an Illustrator file that holds one, becomes
   *  artwork: the PDF module reads it, every page an artboard. */
  async function readPdf(name: string, bytes: Uint8Array): Promise<void> {
    try {
      await host.objects.invoke("media.paged.pdf.importPdf", { bytes, name });
    } catch (err) {
      if (isAbort(err)) throw err;
      throw new Error(reasonOf(err), { cause: err });
    }
  }

  async function readDxf(bytes: Uint8Array): Promise<void> {
    let read;
    try {
      read = (await bootInterchange()).dxfToSvg(bytes);
    } catch (err) {
      throw new Error(t(KIND.unreadable), { cause: err });
    }
    if (read.report.items === 0) throw new Error(t(KIND.empty));
    await replace(new TextEncoder().encode(read.svg));
  }

  async function read(name: string, bytes: Uint8Array): Promise<void> {
    switch (/\.(\w+)$/.exec(name.toLowerCase())?.[1]) {
      case "pdf":
      case "ai":
        return readPdf(name, bytes);
      case "dxf":
        return readDxf(bytes);
      case "svg":
      case "svgz":
        return replace(bytes);
    }
    const drawing = await isDrawingProject(bytes);
    if (drawing === null) throw new Error(t(KIND.unreadable));
    if (!drawing) throw new Error(t(KIND.publication));
    return replace(bytes);
  }

  async function open(name: string, bytes: Uint8Array): Promise<void> {
    await read(name, bytes);
    await hold("select");
  }

  return {
    id: DRAWING_KIND_ID,
    title: t(KIND.title),
    formats: drawingFormats(),
    newForm: newDrawingForm,
    async newDocument(template, answers) {
      if (template) return open(template.name, template.bytes);
      const { width, height, boards } = newDrawingOf(answers);
      // Every board has its own place on the canvas from the start: another
      // place in the order moves none of them.
      const columns = boards <= 4 ? boards : Math.ceil(Math.sqrt(boards));
      await host.nativeDocument.create(
        { size: [width, height], count: boards },
        async () => {
          const placed = await host.document.mutate({
            op: "arrangeArtboards",
            args: { columns, spacing: SPACING_PT },
          } as Mutation);
          if (!placed.applied) throw new Error(String(placed.error));
        },
      );
      await hold("rectangle");
    },
    open: ({ name, bytes }) => open(name, bytes),
    // What is drawn is in the document; a path between two clicks the editor
    // puts in (editor ADR 1269).
    finishEdit: () => Promise.resolve(),
    serialize: async () => ({
      bytes: await host.documents.exportPaged(),
      losses: [],
    }),
  };
}
