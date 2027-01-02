// Data Merge (campaign Wave 5; engine ADR 1350). The merge is the engine's:
// `doc.dataMerge({ records }, options)` on paged's object model (`host.model`,
// one `paged.*` run) reads the record TEMPLATE off its page, lays the records
// out with paged.data's planner (InDesign's Single / Multiple Record layout,
// verified against the recordings in conformance/indesign-merge), writes the
// pages, frames, text, formatting, images and labels as ONE batch (one undo
// step) and measures every merged text for overset. The command line
// (`paged data merge`), scripts and the servers merge through the same
// function (`paged-merge`), so there is one implementation.
//
// What stays here: handing the engine the query's records (data-js's
// `merge_records`) and the session's choices (the template page, the image
// placeholders, the labels and the mutations that clear an earlier run of the
// merge), and turning the engine's report into this bundle's `MergeResult`.
// The measure of placed text (data ADR 564: `storyFont`, `storyFaces`,
// `measureWords`) is the issues lane's, beside it.

// The templates an application of data templates can begin with (data ADR 574),
// made here with the engine's own operations: pages with `<<field>>` in them
// for the columns of the sample products, and an empty page. What is on them
// is a person's to change.

import type {
  BundleHost,
  Mutation,
  MutationInput,
  NewDocumentPages,
  PageId,
} from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

const M = defineMessages("data.sampleTemplates", {
  cards: "Price cards",
  cardsNote: "Many records on a page",
  sheets: "Product sheets",
  sheetsNote: "A page for each record",
  blank: "Blank page",
  blankNote: "Put your own fields on it",
  name: "Product name",
  price: "Price",
  detail: "Detail",
  accent: "Accent",
  tint: "Card",
  article: "Article {field}",
});

export const TEMPLATES = ["cards", "sheets", "blank"] as const;
export type TemplateId = (typeof TEMPLATES)[number];

export const templateWords = (id: TemplateId): { name: string; note: string } =>
  ({
    cards: { name: t(M.cards), note: t(M.cardsNote) },
    sheets: { name: t(M.sheets), note: t(M.sheetsNote) },
    blank: { name: t(M.blank), note: t(M.blankNote) },
  })[id];

type Box = [top: number, left: number, bottom: number, right: number];
type Style = "name" | "price" | "detail";

/** One text in one style: a merge gives a frame one look (data ADR 567). */
interface TextBox {
  bounds: Box;
  style: Style;
  text: string;
  /** A band of the light color behind it. */
  band?: boolean;
}

interface Design {
  pages: NewDocumentPages;
  sizes: Record<Style, number>;
  /** A bar of the accent color. */
  bar?: Box;
  texts: TextBox[];
}

/** A4 and A5 in points, rounded as the editor's own presets are. */
const A4 = [595.28, 841.89] as const;
const A5 = [419.53, 595.28] as const;

const designs = (): Record<TemplateId, Design> => {
  const article = t(M.article, { field: "<<sku>>" });
  return {
    cards: {
      pages: { size: A4, margin: 36 },
      sizes: { name: 18, price: 26, detail: 10 },
      // Two beside each other between the margins, five below each other: the
      // white to the right and below is the card's own.
      texts: [
        {
          bounds: [36, 36, 58, 285],
          style: "detail",
          text: "<<category>>",
          band: true,
        },
        { bounds: [66, 44, 92, 297.6], style: "name", text: "<<name>>" },
        { bounds: [94, 44, 128, 297.6], style: "price", text: "<<price>>" },
        { bounds: [130, 44, 184, 297.6], style: "detail", text: article },
      ],
    },
    sheets: {
      pages: { size: A5, margin: 40 },
      sizes: { name: 34, price: 44, detail: 13 },
      bar: [0, 0, 16, A5[0]],
      texts: [
        {
          bounds: [72, 40, 92, A5[0] - 40],
          style: "detail",
          text: "<<category>>",
        },
        {
          bounds: [96, 40, 300, A5[0] - 40],
          style: "name",
          text: "<<name>>",
        },
        { bounds: [440, 40, 460, A5[0] - 40], style: "detail", text: article },
        {
          bounds: [462, 40, 555, A5[0] - 40],
          style: "price",
          text: "<<price>>",
        },
      ],
    },
    blank: {
      pages: { size: A4, margin: 36 },
      sizes: { name: 18, price: 26, detail: 10 },
      texts: [],
    },
  };
};

const ACCENT = "Color/DataAccent";
const TINT = "Color/DataTint";
const styleId = (style: Style) => `ParagraphStyle/Data ${style}`;
const COLOR: Record<Style, string | null> = {
  name: null,
  price: ACCENT,
  detail: null,
};

const utf8 = (text: string) => new TextEncoder().encode(text).length;

/** What the design puts on its page, as one change. */
function drawing({ sizes, bar, texts }: Design, page: PageId): Mutation[] {
  if (texts.length === 0) return [];
  const swatch = (selfId: string, name: string, rgb: number[]) => ({
    op: "createSwatch",
    args: { spec: { selfId, name, space: "RGB", value: rgb } },
  });
  const styles = (Object.keys(sizes) as Style[]).flatMap((style) => {
    const put = (path: string, value: unknown) => ({
      op: "setStyleProperty",
      args: { collection: "paragraph", styleId: styleId(style), path, value },
    });
    return [
      {
        op: "createParagraphStyle",
        args: { selfId: styleId(style), name: t(M[style]) },
      },
      put("characterFontSize", { type: "length", value: sizes[style] }),
      put("characterLeading", {
        type: "length",
        value: Math.round(sizes[style] * 1.2),
      }),
      ...(COLOR[style]
        ? [
            put("characterFillColor", {
              type: "colorRef",
              value: COLOR[style],
            }),
          ]
        : []),
    ];
  });
  const frames = texts.flatMap(({ bounds, style, text, band }, n) => {
    const handle = `text${n}`;
    const storyId = `$h:${handle}`;
    const element = { kind: "textFrame", id: storyId };
    const put = (path: string, value: unknown) => ({
      op: "setElementProperty",
      args: { elementId: element, path, value },
    });
    return [
      { op: "insertTextFrame", args: { pageId: page, bounds } },
      { op: "bindCreated", args: { handle } },
      { op: "insertText", args: { storyId, offset: 0, text } },
      {
        op: "applyStyle",
        args: {
          storyId,
          start: 0,
          end: utf8(text),
          style: styleId(style),
          scope: "paragraph",
        },
      },
      ...(band
        ? [
            put("frameFillColor", { type: "colorRef", value: TINT }),
            put("frameInsetSpacing", { type: "bounds", value: [5, 8, 5, 8] }),
          ]
        : []),
    ];
  });
  return [
    swatch(ACCENT, t(M.accent), [184, 64, 32]),
    swatch(TINT, t(M.tint), [246, 241, 233]),
    ...styles,
    ...(bar
      ? [
          { op: "insertFrame", args: { pageId: page, bounds: bar } },
          { op: "bindCreated", args: { handle: "bar" } },
          {
            op: "setElementProperty",
            args: {
              elementId: { kind: "rectangle", id: "$h:bar" },
              path: "frameFillColor",
              value: { type: "colorRef", value: ACCENT },
            },
          },
        ]
      : []),
    ...frames,
  ] as Mutation[];
}

/** Make the template `id` the open document. */
export function makeTemplate(host: BundleHost, id: TemplateId): Promise<void> {
  const design = designs()[id];
  return host.nativeDocument.create(design.pages, async () => {
    const [page] = await host.document.collection<{ selfId: PageId }>("pages");
    const ops = drawing(design, page!.selfId);
    if (ops.length === 0) return;
    const made = await host.document.mutate({
      op: "batch",
      args: { ops },
    } as MutationInput);
    if (!made.applied)
      throw new Error(
        typeof made.error === "string"
          ? made.error
          : JSON.stringify(made.error),
      );
  });
}
