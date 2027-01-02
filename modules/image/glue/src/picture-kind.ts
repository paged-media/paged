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

// The picture as a document of its own (editor ADR 1266; image ADR 498): New,
// Open and Save of an application whose files are pictures. The engine makes a
// picture a page of its size, a pixel a point, and the session edits it there
// as it edits any placed one; what is here is how such a file begins, that
// the editor of its pixels is entered with it, and how it is written.

import type {
  BundleHost,
  DocumentFormat,
  DocumentKindContribution,
  ElementId,
  NewDocumentAnswers,
  NewDocumentForm,
  SceneTreeNode,
  SerializedDocument,
} from "@paged-media/plugin-api";
import { hostHere, unzip } from "@paged-media/helpers";
import { PIXEL_PICTURE_FORMATS } from "@paged-media/plugin-sdk";
import { defineMessages, formatFixed, t } from "@paged-media/strings";

import {
  MAX_MEGAPIXELS,
  MAX_SIDE,
  NEW_IMAGE_DEFAULTS,
  validSize,
  type NewImageOptions,
} from "./new-image";
import { markOwnPicture } from "./own-picture";
import { pageFollowsPicture } from "./page-follow";
import { noGpuFound } from "./picture-tools";
import { adjustmentsPending } from "./raster-context";
import { elementIdOf, type ImageSession } from "./session";
import { PSD_MAX_SIDE } from "./source-format";

export const PICTURE_KIND_ID = "media.paged.image.documentKind.picture";

const KIND = defineMessages("image.documentKind", {
  title: "Picture",
  psd: "Photoshop picture",
  psb: "Large Photoshop picture",
  project: "Paged project",
  format: "{format} picture",
  newTitle: "New picture",
  width: "Width",
  height: "Height",
  resolution: "Resolution",
  ppi: "ppi",
  background: "Background",
  white: "White",
  transparent: "Transparent",
  foreground: "Foreground color",
  screen: "Screen",
  square: "Square",
  photo: "Photo 15 × 10 cm",
  a4: "A4 at 300 ppi",
  size: "{width} × {height} px, {megapixels} megapixels. It prints {across} × {down} cm.",
  tooLarge:
    "A picture is at most {side} pixels on a side and {area} megapixels.",
  notPicture:
    "it is a publication with text or several objects, not one picture. Open it in the full Paged editor.",
  untitled: "Untitled",
  noPicture: "the file holds no picture",
  unreadable: "it is damaged, or it is no picture of this kind",
  notOpened: "its pixels could not be opened for editing",
  applyFilter: "Apply or cancel the open filter first",
  notInLayer: "the adjustments could not be put into a layer",
  flatLayers:
    "The separate layers and their settings: this file would hold the picture as one layer, in 8-bit RGB",
  patternFills: "Pattern fill layers: they become pixels",
  layerComps: "Layer comps",
  notWritten: "The picture could not be written as a Photoshop file.",
});

/** What an application of pictures opens and saves: a Photoshop file, or a
 *  Paged project, which holds all of it. The formats without layers are
 *  exports, and open as a picture to be saved in one of the two. */
export function pictureFormats(): readonly DocumentFormat[] {
  const layered = new Set(["psd", "psb"]);
  return [
    {
      id: "psd",
      label: t(KIND.psd),
      extensions: [".psd"],
      mimeType: "image/vnd.adobe.photoshop",
    },
    {
      id: "psb",
      label: t(KIND.psb),
      extensions: [".psb"],
      mimeType: "image/vnd.adobe.photoshop",
    },
    {
      id: "paged",
      label: t(KIND.project),
      extensions: [".paged"],
      mimeType: "application/x-paged+zip",
    },
    ...PIXEL_PICTURE_FORMATS.filter((f) => !layered.has(f.name)).map(
      (f): DocumentFormat => ({
        id: f.name,
        label: t(KIND.format, { format: f.label }),
        extensions: f.extensions
          .filter((e) => !layered.has(e))
          .map((e) => `.${e}`),
        mimeType: f.mediaTypes[0] ?? "",
        save: false,
        template: false,
      }),
    ),
  ];
}

// ── what New asks ───────────────────────────────────────────────────

const PRESETS = [
  ["screen", KIND.screen, { width: 1920, height: 1080, ppi: 72 }],
  ["square", KIND.square, { width: 2048, height: 2048, ppi: 72 }],
  ["photo", KIND.photo, { width: 1772, height: 1181, ppi: 300 }],
  ["a4", KIND.a4, { width: 2480, height: 3508, ppi: 300 }],
] as const;

const BACKGROUNDS: ReadonlyArray<
  [NewImageOptions["background"], (typeof KIND)[keyof typeof KIND]]
> = [
  ["white", KIND.white],
  ["transparent", KIND.transparent],
  ["foreground", KIND.foreground],
];

const PPI_MAX = 9999;

/** The form's answers as the module makes an image from them; a missing or
 *  foreign one is the default. */
export function newPictureOf(
  answers: NewDocumentAnswers = {},
): Pick<NewImageOptions, "width" | "height" | "ppi" | "background"> {
  const number = (key: "width" | "height" | "ppi") => {
    const value = Math.round(Number(answers[key]));
    return value > 0 ? value : NEW_IMAGE_DEFAULTS[key];
  };
  return {
    width: number("width"),
    height: number("height"),
    ppi: Math.min(number("ppi"), PPI_MAX),
    background:
      BACKGROUNDS.find(([value]) => value === answers.background)?.[0] ??
      NEW_IMAGE_DEFAULTS.background,
  };
}

const centimetres = (px: number, ppi: number) =>
  formatFixed((px / ppi) * 2.54, 1);

export function newPictureForm(): NewDocumentForm {
  const { width, height, ppi, background } = NEW_IMAGE_DEFAULTS;
  const side = { kind: "number", min: 1, max: MAX_SIDE, unit: "px" } as const;
  return {
    title: t(KIND.newTitle),
    presets: PRESETS.map(([id, label, answers]) => ({
      id,
      label: t(label),
      answers,
    })),
    fields: [
      { ...side, id: "width", label: t(KIND.width), value: width },
      { ...side, id: "height", label: t(KIND.height), value: height },
      {
        kind: "number",
        id: "ppi",
        label: t(KIND.resolution),
        value: ppi,
        min: 1,
        max: PPI_MAX,
        unit: t(KIND.ppi),
      },
      {
        kind: "choice",
        id: "background",
        label: t(KIND.background),
        value: background,
        options: BACKGROUNDS.map(([value, label]) => ({
          value,
          label: t(label),
        })),
      },
    ],
    check(answers) {
      const o = newPictureOf(answers);
      if (!validSize(o.width, o.height))
        return {
          problem: t(KIND.tooLarge, { side: MAX_SIDE, area: MAX_MEGAPIXELS }),
        };
      return {
        note: t(KIND.size, {
          width: o.width,
          height: o.height,
          megapixels: formatFixed((o.width * o.height) / 1e6, 1),
          across: centimetres(o.width, o.ppi),
          down: centimetres(o.height, o.ppi),
        }),
      };
    },
  };
}

// ── the picture on its page ─────────────────────────────────────────

/** The page items of a tree, groups opened. */
const itemsOf = (nodes: readonly SceneTreeNode[]): SceneTreeNode[] =>
  nodes.flatMap((node) => {
    const element = node.id as ElementId | null | undefined;
    const inner = itemsOf(node.children ?? []);
    return element ? [node, ...inner] : inner;
  });

/** The frame that holds the document's picture: the first one that has an
 *  image. */
async function pictureFrame(host: BundleHost): Promise<ElementId | null> {
  for (const node of itemsOf(await host.document.tree())) {
    const id = elementIdOf(node.id);
    if (!id || (node.id as ElementId).kind !== "rectangle") continue;
    if (await host.assets.getPlacedImage(id)) return node.id as ElementId;
  }
  return null;
}

/** Is a Paged project one picture: a single page with a single frame on it?
 *  Read from the file, before anything is opened. */
export async function isPictureProject(bytes: Uint8Array): Promise<boolean> {
  let entries: Array<[string, Uint8Array]>;
  try {
    entries = await unzip(bytes);
  } catch {
    return false;
  }
  const text = new TextDecoder();
  const spreads = entries
    .filter(([path]) => /^Spreads\/.*\.xml$/.test(path))
    .map(([, xml]) => text.decode(xml))
    .join("\n");
  const count = (element: string) =>
    spreads.match(new RegExp(`<(?:${element})[\\s/>]`, "g"))?.length ?? 0;
  return (
    count("Page") === 1 &&
    count("Rectangle") === 1 &&
    count("Oval|Polygon|GraphicLine|TextFrame|Group") === 0
  );
}

// ── the kind ────────────────────────────────────────────────────────

/** Resolves once no edit of the picture is running. */
function quiet(session: ImageSession): Promise<void> {
  return new Promise((resolve) => {
    const sub = session.onDidChange(look);
    look();
    function look() {
      if (session.state().busy) return;
      // On the next turn: `onDidChange` has answered by then.
      queueMicrotask(() => sub.dispose());
      resolve();
    }
  });
}

/** What a Photoshop file with its layers does not hold of the picture. */
export function layeredLosses({
  layers,
}: Pick<ReturnType<ImageSession["state"]>, "layers">): string[] {
  const out: string[] = [];
  if (layers.layers.some((l) => l.fillKind === "pattern"))
    out.push(t(KIND.patternFills));
  if (layers.comps.length > 0) out.push(t(KIND.layerComps));
  return out;
}

/** What the kind asks of the bundle it belongs to. */
export interface PictureEditor {
  session: ImageSession;
  /** Settles once the picture its context was entered on is taken in. */
  taken(): Promise<unknown>;
}

const tooLargeForPsd = ({ session }: PictureEditor): boolean => {
  const { source } = session.state();
  return !!source && Math.max(source.width, source.height) > PSD_MAX_SIDE;
};

function pictureKind(
  host: BundleHost,
  editor: PictureEditor,
): DocumentKindContribution {
  const { session } = editor;

  /** Edit the pixels of the picture that is on screen: that is what the
   *  document is, until another takes its place. */
  async function enter(name = t(KIND.untitled)): Promise<void> {
    const here = hostHere(host);
    const frame = await pictureFrame(here);
    if (!frame) throw new Error(t(KIND.noPicture));
    await here.selection.set([frame]);
    const gpu = await session.engineGpu();
    if (!gpu) noGpuFound(host);
    const entered = await host.shell.enterEditContext("rasterImage", frame, {
      stays: true,
      // A tool that changes nothing until it is dragged.
      tool: `media.paged.image.tool.${gpu ? "move" : "marqueeRect"}`,
    });
    await editor.taken();
    const { source, status } = session.state();
    if (!entered || source?.elementId !== elementIdOf(frame))
      throw new Error((entered && status) || t(KIND.notOpened));
    // Not the address the engine gives the picture's bytes.
    session.nameSource(name);
  }

  async function show(bytes: Uint8Array, name?: string): Promise<void> {
    try {
      await host.nativeDocument.open(bytes);
    } catch (err) {
      // The open document was kept (an abort), which is no failure.
      if (err instanceof Error && err.name === "AbortError") throw err;
      throw new Error(t(KIND.unreadable), { cause: err });
    }
    await enter(name);
  }

  async function photoshop(): Promise<SerializedDocument> {
    const layered = await session.psdExportBytes();
    if (layered)
      return { bytes: layered.bytes, losses: layeredLosses(session.state()) };
    // The layers cannot be written: the picture as it shows can, and the
    // person is asked before it is.
    const reason = session.state().status;
    const flat = await session.flatPsdBytes();
    if (!flat) throw new Error(reason || t(KIND.notWritten));
    return {
      bytes: flat.bytes,
      losses: [t(KIND.flatLayers), ...(reason ? [reason] : [])],
    };
  }

  return {
    id: PICTURE_KIND_ID,
    title: t(KIND.title),
    formats: pictureFormats(),
    savesAs: (format) =>
      format === "paged" || (format === "psb") === tooLargeForPsd(editor),
    newForm: newPictureForm,
    async newDocument(template, answers) {
      if (template) return show(template.bytes);
      return show(await session.newImageFile(newPictureOf(answers)));
    },
    async open({ name, bytes }) {
      if (/\.paged$/i.test(name) && !(await isPictureProject(bytes)))
        throw new Error(t(KIND.notPicture));
      return show(bytes, name);
    },
    adopted: () => enter(),
    // What is seen is what is saved: the panel's adjustments go into a layer
    // of their own, a text and a transform that are open are ended. A filter's
    // preview is the person's to decide.
    async finishEdit() {
      const { dialog, typeEdit } = session.state();
      if (dialog?.kind === "filter") throw new Error(t(KIND.applyFilter));
      if (typeEdit) session.endTypeEdit();
      host.transformBox.active()?.commit();
      await quiet(session);
      if (adjustmentsPending(session) && !(await session.addAdjustmentLayer()))
        throw new Error(session.state().status || t(KIND.notInLayer));
    },
    async serialize(format) {
      if (format === "paged")
        return { bytes: await host.documents.exportPaged(), losses: [] };
      return photoshop();
    },
    savedAs: (name) => session.nameSource(name),
  };
}

/** Offer the kind. `active`: this editor is an application of pictures. */
export function contributePictureKind(
  host: BundleHost,
  editor: PictureEditor,
): { active: boolean; dispose(): void } {
  if (
    !host.supports("contribute.documentKind@1") ||
    !host.supports("document.openNative@1") ||
    !host.supports("shell.enterEditContext@1")
  )
    return { active: false, dispose() {} };
  const registered = host.contribute.documentKind(pictureKind(host, editor));
  const { active } = registered;
  if (active) markOwnPicture(host, editor.session);
  const following = active ? pageFollowsPicture(host, editor.session) : null;
  return {
    active,
    dispose() {
      following?.dispose();
      registered.dispose();
    },
  };
}
