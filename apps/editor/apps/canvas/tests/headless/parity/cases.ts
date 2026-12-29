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

// The parity CASES: one row per catalog operation the suite performs, with
// the wire arguments that apply it to the parity fixture, the setup that
// makes it applicable (a hyperlink before deleteHyperlink), and the Boa
// call the scripting surface names it with. A catalog operation with no
// row here is a row of the matrix all the same ("no case yet"), so the
// table can only shrink the unknown, never hide it.
//
// Arguments are the WIRE's (`Mutation` args): the reference door, every
// generic door (`document.mutate`, `paged.batch`, `editor.mutate`) and
// every typed door (`core.<op>` through host.objects, paged.invoke, the
// typed-command dialog, `paged invoke`) takes them as they are. The Boa
// named function has its own positional signature (`boa`), with element
// ids as addresses (`rectangle:ufr1`), as the bridge parses them.

import type { ModelDump } from "@paged-media/test-kit/headless";

import { P } from "./fixture";

type Args = Record<string, unknown>;
type Mut = { op: string; args: Args };

export interface ParityCase {
  /** The catalog operation (the `Mutation` op). */
  op: string;
  /** A second case of the same op (`createGroup/three`). */
  variant?: string;
  /** Wire mutations applied before the case, on every surface alike (the
   *  precondition is fixture + setup); a function reads what the steps
   *  before it minted. */
  setup?: Array<Mut | ((pre: ModelDump) => Mut)>;
  /** The wire args; a function reads ids the setup minted off the
   *  precondition's dump. */
  args: Args | ((pre: ModelDump) => Args);
  /** The op reads where its text was set (Release stands an object where
   *  its line drew it): every surface sets the text in the editor's face,
   *  which the suite otherwise leaves out. */
  fonts?: true;
  /** The Boa named-function call (an expression; its value is logged). */
  boa?: (args: Args) => string;
  /** The Boa function `boa` calls, when it is not named as the op
   *  (`deleteFrame` → `paged.deleteElement`). */
  boaName?: string;
  /** An editor command that performs the same edit from a selection
   *  (`paged.object.group`), with the selection it needs. */
  command?: { id: string; select: Array<{ kind: string; id: string }> };
  /** The session's role for the setup and every door (the editor's when
   *  absent): `author` for a case whose setup writes a template policy,
   *  which only the template's author may (engine ADR 1000). */
  role?: "author";
}

const E = (kind: string, id: string) => ({ kind, id });
const A = (kind: string, id: string) => `${kind}:${id}`;
const q = (v: unknown) => JSON.stringify(v);

/** The master a page of the precondition applies (its `pages` row's). */
function pageMaster(pre: ModelDump, pageId: string): string | null {
  const pages = (pre.collections["pages"] ?? []) as Array<{
    selfId: string;
    appliedMaster?: string | null;
  }>;
  return pages.find((p) => p.selfId === pageId)?.appliedMaster ?? null;
}

/** The `selfId` (or `id`) of a collection's first / last item. */
function itemId(pre: ModelDump, collection: string, at = 0): string {
  const items = (pre.collections[collection] ?? []) as Array<
    Record<string, unknown>
  >;
  const item = at < 0 ? items[items.length + at] : items[at];
  const id = item?.["selfId"] ?? item?.["id"];
  if (typeof id !== "string")
    throw new Error(
      `parity case: no ${collection}[${at}] in the precondition (${q(items).slice(0, 200)})`,
    );
  return id;
}

/** The first address `*` lists with this prefix. */
function addressId(pre: ModelDump, prefix: string): string {
  const a = pre.addresses.find((x) => x.startsWith(`${prefix}:`));
  if (!a)
    throw new Error(`parity case: no ${prefix}: address in the precondition`);
  return a.slice(prefix.length + 1);
}

/** The id of a `prefix:` address the fixture did not have (one the setup
 *  minted). */
function mintedId(pre: ModelDump, prefix: string): string {
  const known = new Set<string>(Object.values(P));
  const a = pre.addresses.find(
    (x) => x.startsWith(`${prefix}:`) && !known.has(x.slice(prefix.length + 1)),
  );
  if (!a) throw new Error(`parity case: the setup minted no ${prefix}:`);
  return a.slice(prefix.length + 1);
}

const square = (x: number, y: number, s: number) =>
  [
    [x, y],
    [x + s, y],
    [x + s, y + s],
    [x, y + s],
  ].map(([ax, ay]) => ({
    anchor: [ax, ay],
    left: [ax, ay],
    right: [ax, ay],
  }));

/** A plugin label's value: the versioned JSON envelope the engine takes. */
const LABEL = JSON.stringify({ v: 1, data: { note: "parity" } });

/** Three items an operation takes as one set: a frame, a path and a group. */
const ITEM_SET = [
  E("rectangle", P.frame),
  E("polygon", P.open),
  E("group", P.group),
];
const ITEM_SET_ADDRESSES = JSON.stringify(
  ITEM_SET.map((id) => A(id.kind, id.id)),
);

const SWATCH = {
  selfId: "Color/Parity",
  name: "Parity",
  space: "CMYK",
  value: [0, 100, 100, 0],
};
const GRADIENT = {
  selfId: "Gradient/Parity",
  name: "Parity ramp",
  kind: "Linear",
  stops: [
    { stopColor: "Color/Black", locationPct: 0 },
    { stopColor: "Color/Gray", locationPct: 100 },
  ],
};
const TABLE_SETUP: Mut = {
  op: "insertTable",
  args: { storyId: P.story, rows: 3, cols: 2 },
};
const tableArgs = (pre: ModelDump, extra: Args = {}): Args => ({
  storyId: P.story,
  tableId: addressId(pre, "table"),
  ...extra,
});
const EMPTY_TEXT_FRAME: Mut = {
  op: "insertTextFrame",
  args: { pageId: P.page, bounds: [500, 72, 560, 200] },
};
const LAYER_SETUP: Mut = {
  op: "layerInsert",
  args: { position: 0, name: "Parity layer" },
};
const layerId = (pre: ModelDump) => itemId(pre, "layers");
/** A 24 × 36 px picture placed in the apart frame (a data URI, so its
 *  size is known on every surface). */
const PICTURE_SETUP: Mut = {
  op: "placeImage",
  args: {
    elementId: P.apart,
    uri: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABgAAAAkCAIAAAAcrW15AAAAJklEQVR42mM4oaFBFcQwatCoQaMGjRo0atCoQaMGjRo0atBIMQgAxJ+xLn2WyvAAAAAASUVORK5CYII=",
  },
};
const ARTICLE_SETUP: Mut = {
  op: "createArticle",
  args: { name: "Lead", members: [P.frame, P.textFrame] },
};
/** A run that asks for a face no font answers (engine ADR 1394). */
const MISSING_FONT: Mut = {
  op: "set",
  args: {
    address: `storyRange:${P.story}@0..5`,
    path: "characterFontFamily",
    value: { type: "text", value: "Nowhere Grotesk" },
  },
};

export const PARITY_CASES: readonly ParityCase[] = [
  // ------------------------------------------------------------- text
  {
    op: "insertText",
    args: { storyId: P.story, offset: 5, text: " big" },
    boa: (a) => `paged.insertText(${q(a.storyId)}, ${a.offset}, ${q(a.text)})`,
  },
  {
    op: "deleteRange",
    args: { storyId: P.story, start: 0, end: 6 },
    boa: (a) => `paged.deleteRange(${q(a.storyId)}, ${a.start}, ${a.end})`,
  },
  {
    op: "applyStyle",
    setup: [
      {
        op: "createParagraphStyle",
        args: { selfId: "ParagraphStyle/Body", name: "Body" },
      },
    ],
    args: {
      storyId: P.story,
      start: 0,
      end: 5,
      style: "ParagraphStyle/Body",
      scope: "paragraph",
    },
    boa: (a) =>
      `paged.applyStyle(${q(a.storyId)}, ${a.start}, ${a.end}, ${q(a.style)})`,
  },
  {
    op: "insertField",
    args: { storyId: P.story, offset: 0, field: "pageNumber" },
    boa: (a) =>
      `paged.insertField(${q(a.storyId)}, ${a.offset}, ${q(a.field)})`,
  },
  {
    op: "insertAnchoredFrame",
    args: { storyId: P.story, offset: 3, width: 20, height: 10 },
    boa: (a) =>
      `paged.insertAnchoredFrame(${q(a.storyId)}, ${a.offset}, ${a.width}, ${a.height})`,
  },
  {
    op: "insertHyperlink",
    args: { storyId: P.story, start: 0, end: 5, url: "https://example.com" },
    boa: (a) =>
      `paged.insertHyperlink(${q(a.storyId)}, ${a.start}, ${a.end}, ${q(a.url)})`,
  },
  {
    op: "deleteHyperlink",
    setup: [
      {
        op: "insertHyperlink",
        args: {
          storyId: P.story,
          start: 0,
          end: 5,
          url: "https://example.com",
        },
      },
    ],
    args: (pre) => ({ hyperlinkId: itemId(pre, "hyperlinks") }),
    boa: (a) => `paged.deleteHyperlink(${q(a.hyperlinkId)})`,
  },
  {
    op: "editHyperlink",
    setup: [
      {
        op: "insertHyperlink",
        args: {
          storyId: P.story,
          start: 0,
          end: 5,
          url: "https://example.com",
        },
      },
    ],
    args: (pre) => ({
      hyperlinkId: itemId(pre, "hyperlinks"),
      name: "Renamed",
      url: "https://example.org",
    }),
    boa: (a) =>
      `paged.editHyperlink(${q(a.hyperlinkId)}, { name: ${q(a.name)}, url: ${q(a.url)} })`,
  },
  {
    op: "insertFootnote",
    args: { storyId: P.story, offset: 5, text: "A footnote." },
    boa: (a) =>
      `paged.insertFootnote(${q(a.storyId)}, ${a.offset}, ${q(a.text)})`,
  },
  {
    op: "deleteFootnote",
    setup: [
      {
        op: "insertFootnote",
        args: { storyId: P.story, offset: 5, text: "A footnote." },
      },
    ],
    args: (pre) => ({ storyId: P.story, footnoteId: itemId(pre, "footnotes") }),
    boa: (a) => `paged.deleteFootnote(${q(a.storyId)}, ${q(a.footnoteId)})`,
  },
  {
    op: "convertFootnoteToEndnote",
    setup: [
      {
        op: "insertFootnote",
        args: { storyId: P.story, offset: 5, text: "A footnote." },
      },
    ],
    args: (pre) => ({ storyId: P.story, footnoteId: itemId(pre, "footnotes") }),
    boa: (a) =>
      `paged.convertFootnoteToEndnote(${q(a.storyId)}, ${q(a.footnoteId)})`,
  },
  {
    op: "insertEndnote",
    args: { storyId: P.story, offset: 5, text: "An endnote." },
    boa: (a) =>
      `paged.insertEndnote(${q(a.storyId)}, ${a.offset}, ${q(a.text)})`,
  },
  {
    op: "deleteEndnote",
    setup: [
      {
        op: "insertEndnote",
        args: { storyId: P.story, offset: 5, text: "An endnote." },
      },
    ],
    args: (pre) => ({ endnoteId: itemId(pre, "endnotes") }),
    boa: (a) => `paged.deleteEndnote(${q(a.endnoteId)})`,
  },
  {
    op: "insertNote",
    args: { storyId: P.story, offset: 5, text: "Check this.", user: "QA" },
    boa: (a) =>
      `paged.insertNote(${q(a.storyId)}, ${a.offset}, ${q(a.text)}, ${q(a.user)})`,
  },
  {
    op: "editNote",
    setup: [
      {
        op: "insertNote",
        args: { storyId: P.story, offset: 5, text: "Check this." },
      },
    ],
    args: (pre) => ({ noteId: itemId(pre, "notes"), text: "Checked." }),
    boa: (a) => `paged.editNote(${q(a.noteId)}, ${q(a.text)})`,
  },
  {
    op: "deleteNote",
    setup: [
      {
        op: "insertNote",
        args: { storyId: P.story, offset: 5, text: "Check this." },
      },
    ],
    args: (pre) => ({ noteId: itemId(pre, "notes") }),
    boa: (a) => `paged.deleteNote(${q(a.noteId)})`,
  },
  {
    op: "convertNoteToText",
    setup: [
      {
        op: "insertNote",
        args: { storyId: P.story, offset: 5, text: "Check this." },
      },
    ],
    args: (pre) => ({ noteId: itemId(pre, "notes") }),
    boa: (a) => `paged.convertNoteToText(${q(a.noteId)})`,
  },
  {
    op: "setFieldValue",
    setup: [
      {
        op: "insertField",
        args: {
          storyId: P.story,
          offset: 0,
          field: { placeholder: { plugin: "test.parity", key: "k" } },
        },
      },
    ],
    args: { storyId: P.story, offset: 0, value: "filled" },
    boa: (a) =>
      `paged.setFieldValue(${q(a.storyId)}, ${a.offset}, ${q(a.value)})`,
  },
  {
    op: "generateIndex",
    args: { storyId: P.story },
    boa: (a) => `paged.generateIndex(${q(a.storyId)})`,
  },
  {
    op: "updateCrossReferences",
    args: {},
    boa: () => `paged.updateCrossReferences()`,
  },
  {
    op: "setFlowGrowRule",
    args: { storyId: P.story, grow: true, maxPages: 3 },
    boa: (a) =>
      `paged.setFlowGrowRule(${q(a.storyId)}, ${a.grow}, ${a.maxPages})`,
  },
  {
    op: "createTextVariable",
    args: { name: "Edition", contents: "First" },
    boa: (a) => `paged.createTextVariable(${q(a.name)}, ${q(a.contents)})`,
  },
  {
    op: "deleteTextVariable",
    setup: [
      {
        op: "createTextVariable",
        args: { name: "Edition", contents: "First" },
      },
    ],
    args: (pre) => ({ variableId: addressId(pre, "textVariable") }),
    boa: (a) => `paged.deleteTextVariable(${q(a.variableId)})`,
  },
  // -------------------------------------------------------- bookmarks
  {
    op: "createBookmark",
    args: { name: "Intro", page: P.page },
    boa: (a) => `paged.createBookmark(${q(a.name)}, { page: ${q(a.page)} })`,
  },
  {
    op: "deleteBookmark",
    setup: [{ op: "createBookmark", args: { name: "Intro", page: P.page } }],
    args: (pre) => ({ bookmarkId: itemId(pre, "bookmarks") }),
    boa: (a) => `paged.deleteBookmark(${q(a.bookmarkId)})`,
  },
  {
    op: "renameBookmark",
    setup: [{ op: "createBookmark", args: { name: "Intro", page: P.page } }],
    args: (pre) => ({ bookmarkId: itemId(pre, "bookmarks"), name: "Opening" }),
    boa: (a) => `paged.renameBookmark(${q(a.bookmarkId)}, ${q(a.name)})`,
  },
  {
    op: "moveBookmark",
    setup: [
      { op: "createBookmark", args: { name: "Intro", page: P.page } },
      { op: "createBookmark", args: { name: "Outro", page: P.page2 } },
    ],
    args: (pre) => ({ bookmarkId: itemId(pre, "bookmarks", -1), index: 0 }),
    boa: (a) => `paged.moveBookmark(${q(a.bookmarkId)}, null, ${a.index})`,
  },
  // Engine ADR 1394 — a bookmark re-aimed; articles.
  {
    op: "setBookmarkDestination",
    setup: [{ op: "createBookmark", args: { name: "Intro", page: P.page } }],
    args: (pre) => ({ bookmarkId: itemId(pre, "bookmarks"), page: P.page2 }),
    boa: (a) =>
      `paged.setBookmarkDestination(${q(a.bookmarkId)}, { page: ${q(a.page)} })`,
  },
  {
    op: "createArticle",
    args: { name: "Lead", members: [A("rectangle", P.frame), P.textFrame] },
    boa: (a) =>
      `paged.createArticle(${q(a.name)}, { members: ${q(a.members)} })`,
  },
  {
    op: "renameArticle",
    setup: [ARTICLE_SETUP],
    args: (pre) => ({ articleId: itemId(pre, "articles"), name: "Feature" }),
    boa: (a) => `paged.renameArticle(${q(a.articleId)}, ${q(a.name)})`,
  },
  {
    op: "deleteArticle",
    setup: [ARTICLE_SETUP],
    args: (pre) => ({ articleId: itemId(pre, "articles") }),
    boa: (a) => `paged.deleteArticle(${q(a.articleId)})`,
  },
  {
    op: "addArticleMember",
    setup: [ARTICLE_SETUP],
    args: (pre) => ({
      articleId: itemId(pre, "articles"),
      item: P.apart,
      index: 0,
    }),
    boa: (a) =>
      `paged.addArticleMember(${q(a.articleId)}, ${q(a.item)}, ${a.index})`,
  },
  {
    op: "removeArticleMember",
    setup: [ARTICLE_SETUP],
    args: (pre) => ({ articleId: itemId(pre, "articles"), item: P.frame }),
    boa: (a) => `paged.removeArticleMember(${q(a.articleId)}, ${q(a.item)})`,
  },
  {
    op: "moveArticleMember",
    setup: [ARTICLE_SETUP],
    args: (pre) => ({
      articleId: itemId(pre, "articles"),
      item: P.textFrame,
      index: 0,
    }),
    boa: (a) =>
      `paged.moveArticleMember(${q(a.articleId)}, ${q(a.item)}, ${a.index})`,
  },
  // ----------------------------------------------------------- frames
  {
    op: "insertFrame",
    args: { pageId: P.page, bounds: [500, 300, 560, 400] },
    boa: (a) => `paged.insertFrame(${q(a.pageId)}, ${q(a.bounds)})`,
  },
  {
    op: "insertTextFrame",
    args: { pageId: P.page, bounds: [500, 300, 560, 400] },
    boa: (a) => `paged.insertTextFrame(${q(a.pageId)}, ${q(a.bounds)})`,
  },
  {
    op: "insertOval",
    args: { pageId: P.page, bounds: [500, 300, 560, 400] },
    boa: (a) => `paged.insertOval(${q(a.pageId)}, ${q(a.bounds)})`,
  },
  // The Insert menu's commands place a default-sized item centred on the
  // page in view (the camera's: the fixture's first page), so their case
  // is the same op at those bounds.
  {
    op: "insertTextFrame",
    variant: "command",
    args: { pageId: P.page, bounds: [336, 186, 456, 426] },
    boa: (a) => `paged.insertTextFrame(${q(a.pageId)}, ${q(a.bounds)})`,
    command: { id: "paged.insert.textFrame", select: [] },
  },
  {
    op: "insertFrame",
    variant: "command",
    args: { pageId: P.page, bounds: [316, 226, 476, 386] },
    boa: (a) => `paged.insertFrame(${q(a.pageId)}, ${q(a.bounds)})`,
    command: { id: "paged.insert.rectangle", select: [] },
  },
  {
    op: "insertOval",
    variant: "command",
    args: { pageId: P.page, bounds: [316, 226, 476, 386] },
    boa: (a) => `paged.insertOval(${q(a.pageId)}, ${q(a.bounds)})`,
    command: { id: "paged.insert.ellipse", select: [] },
  },
  {
    op: "insertLine",
    args: { pageId: P.page, start: [300, 500], end: [400, 560] },
    boa: (a) => `paged.insertLine(${q(a.pageId)}, ${q(a.start)}, ${q(a.end)})`,
  },
  {
    op: "insertPath",
    args: { pageId: P.page, anchors: square(300, 500, 60), open: false },
    boa: (a) => `paged.insertPath(${q(a.pageId)}, ${q(a.anchors)}, ${a.open})`,
  },
  {
    op: "deleteFrame",
    args: { frameId: P.frame },
    boaName: "deleteElement",
    boa: () => `paged.deleteElement(${q(A("rectangle", P.frame))})`,
    command: { id: "paged.object.delete", select: [E("rectangle", P.frame)] },
  },
  {
    op: "moveFrame",
    args: { frameId: P.frame, transform: [1, 0, 0, 1, 10, 20] },
    boa: (a) => `paged.moveFrame(${q(a.frameId)}, ${q(a.transform)})`,
  },
  {
    op: "resizeFrame",
    args: { frameId: P.frame, bounds: [72, 72, 200, 300] },
    boa: (a) => `paged.resizeFrame(${q(a.frameId)}, ${q(a.bounds)})`,
  },
  {
    op: "linkFrames",
    setup: [EMPTY_TEXT_FRAME],
    args: (pre) => ({ from: P.textFrame, to: mintedId(pre, "textFrame") }),
    boa: (a) => `paged.linkFrames(${q(a.from)}, ${q(a.to)})`,
  },
  {
    op: "unlinkFrames",
    setup: [
      EMPTY_TEXT_FRAME,
      (pre) => ({
        op: "linkFrames",
        args: { from: P.textFrame, to: mintedId(pre, "textFrame") },
      }),
    ],
    args: { frame: P.textFrame },
    boa: (a) => `paged.unlinkFrames(${q(a.frame)})`,
  },
  {
    op: "placeImage",
    args: { elementId: P.apart, uri: "file:///parity/missing.png" },
    boa: (a) => `paged.placeImage(${q(a.elementId)}, ${q(a.uri)})`,
  },
  // Engine ADR 1308 — a picture's source replaced in one step (by URI here;
  // a picked file's bytes ride the binary lane).
  {
    op: "relinkImage",
    args: { elementId: P.apart, uri: "file:///parity/relinked.png" },
    boa: (a) => `paged.relinkImage(${q(a.elementId)}, ${q(a.uri)})`,
  },
  // Engine ADR 1397 — a frame emptied of its picture and kept; a fit as a
  // mutation of its own (the picture's size is known: a data URI).
  {
    op: "removePicture",
    setup: [PICTURE_SETUP],
    args: { elementId: P.apart },
    boa: (a) =>
      `paged.removePicture(${q(A("rectangle", String(a.elementId)))})`,
  },
  {
    op: "fitFrame",
    setup: [PICTURE_SETUP],
    args: { elementId: P.apart, fit: "Proportionally" },
    boa: (a) =>
      `paged.fitFrame(${q(A("rectangle", String(a.elementId)))}, ${q(a.fit)})`,
  },
  {
    op: "duplicateElements",
    args: { elementIds: [E("rectangle", P.frame)], offset: [10, 10] },
    boa: () =>
      `paged.duplicateElements([${q(A("rectangle", P.frame))}], 10, 10)`,
  },
  {
    op: "reorderElement",
    args: { elementId: E("rectangle", P.frame), to: "front" },
    boa: (a) =>
      `paged.reorderElement(${q(A("rectangle", P.frame))}, ${q(a.to)})`,
    command: {
      id: "paged.object.bringToFront",
      select: [E("rectangle", P.frame)],
    },
  },
  {
    op: "reorderElement",
    variant: "back",
    args: { elementId: E("textFrame", P.textFrame2), to: "back" },
    boa: (a) =>
      `paged.reorderElement(${q(A("textFrame", P.textFrame2))}, ${q(a.to)})`,
    command: {
      id: "paged.object.sendToBack",
      select: [E("textFrame", P.textFrame2)],
    },
  },
  // ------------------------------------ sets of items (engine ADR 1528)
  {
    op: "alignItems",
    args: { items: ITEM_SET, align: "right", to: "margins" },
    boa: () =>
      `paged.alignItems(${ITEM_SET_ADDRESSES}, "right", { to: "margins" })`,
  },
  {
    op: "alignItems",
    variant: "spaceH",
    args: {
      items: ITEM_SET,
      align: "spaceH",
      to: "keyObject",
      key: ITEM_SET[0],
      spacing: 9,
    },
    boa: () =>
      `paged.alignItems(${ITEM_SET_ADDRESSES}, "spaceH", { to: "keyObject", key: ${q(A("rectangle", P.frame))}, spacing: 9 })`,
  },
  {
    op: "transformItems",
    args: {
      items: ITEM_SET,
      change: { scale: [1.5, 0.5], rotate: 30, translate: [4, -6] },
      about: "CenterAnchor",
    },
    boa: (a) =>
      `paged.transformItems(${ITEM_SET_ADDRESSES}, ${q(a.change)}, { about: "CenterAnchor" })`,
  },
  {
    op: "transformItems",
    variant: "nudge",
    args: { items: [ITEM_SET[2]], change: { translate: [1, 0] } },
    boa: () =>
      `paged.transformItems([${q(A("group", P.group))}], { translate: [1, 0] })`,
    command: { id: "paged.object.nudgeRight", select: [E("group", P.group)] },
  },
  {
    op: "resizeItems",
    args: {
      items: [ITEM_SET[0], ITEM_SET[2]],
      width: 200,
      anchor: "BottomRightAnchor",
    },
    boa: () =>
      `paged.resizeItems([${q(A("rectangle", P.frame))}, ${q(A("group", P.group))}], { width: 200, anchor: "BottomRightAnchor" })`,
  },
  {
    op: "arrangeItems",
    args: { items: ITEM_SET, to: "front" },
    boa: () => `paged.arrangeItems(${ITEM_SET_ADDRESSES}, "front")`,
    command: { id: "paged.object.bringToFront", select: ITEM_SET },
  },
  {
    op: "deleteItems",
    args: { items: ITEM_SET },
    boa: () => `paged.deleteItems(${ITEM_SET_ADDRESSES})`,
    command: { id: "paged.object.delete", select: ITEM_SET },
  },
  // ------------------------------------- composite edits (engine ADR 1529)
  {
    op: "mergeCells",
    setup: [TABLE_SETUP],
    args: (pre) => ({
      tableId: addressId(pre, "table"),
      row: 0,
      col: 0,
      rows: 2,
      columns: 2,
      keep: "first",
    }),
    boa: (a) =>
      `paged.mergeCells(${q(a.tableId)}, 0, 0, 2, 2, { keep: "first" })`,
  },
  {
    op: "distributeColumns",
    setup: [
      TABLE_SETUP,
      (pre) => ({
        op: "setColumnWidth",
        args: tableArgs(pre, { col: 0, width: 40 }),
      }),
    ],
    args: (pre) => ({ tableId: addressId(pre, "table") }),
    boa: (a) => `paged.distributeColumns(${q(a.tableId)})`,
  },
  {
    op: "createCellStyleFrom",
    setup: [TABLE_SETUP],
    args: (pre) => {
      const cell = `cell:${addressId(pre, "table")}/0,0`;
      return { cell, name: "Head", applyTo: [cell] };
    },
    boa: (a) =>
      `paged.createCellStyleFrom(${q(a.cell)}, "Head", ${q(a.applyTo)})`,
  },
  {
    op: "createGuides",
    args: {
      page: P.page,
      rows: 2,
      rowGutter: 0,
      columns: 3,
      columnGutter: 12,
      fit: "page",
    },
    boa: () =>
      `paged.createGuides(${q(P.page)}, { rows: 2, columns: 3, columnGutter: 12, fit: "page" })`,
  },
  {
    op: "moveSwatchesToGroup",
    args: { swatches: ["Color/Gray"], newGroup: "Inks" },
    boa: () =>
      `paged.moveSwatchesToGroup(["Color/Gray"], { newGroup: "Inks" })`,
  },
  {
    op: "replaceMaster",
    setup: [
      {
        op: "createMaster",
        args: { master: "uB", name: "B", widthPt: 612, heightPt: 792 },
      },
      { op: "applyMasterToPage", args: { page: P.page2, master: "uB" } },
    ],
    args: { master: "uB", with: P.master, delete: true },
    boa: (a) => `paged.replaceMaster("uB", ${q(a.with)}, { delete: true })`,
  },
  {
    op: "makeClippingMask",
    args: { items: [E("rectangle", P.frame), E("polygon", P.quad)] },
    boa: () =>
      `paged.makeClippingMask([${q(A("rectangle", P.frame))}, ${q(A("polygon", P.quad))}])`,
    command: {
      id: "paged.object.makeClippingMask",
      select: [E("rectangle", P.frame), E("polygon", P.quad)],
    },
  },
  {
    op: "releaseClippingMask",
    setup: [
      {
        op: "createGroup",
        args: {
          memberIds: [E("rectangle", P.frame), E("polygon", P.quad)],
          clip: true,
        },
      },
    ],
    args: { items: [E("rectangle", P.frame)] },
    boa: () => `paged.releaseClippingMask([${q(A("rectangle", P.frame))}])`,
    command: {
      id: "paged.object.releaseClippingMask",
      select: [E("rectangle", P.frame)],
    },
  },
  {
    op: "clearOverrides",
    setup: [
      {
        op: "set",
        args: {
          address: `storyRange:${P.story}@0..5`,
          path: "characterFontSize",
          value: { type: "length", value: 33 },
        },
      },
    ],
    args: { address: `storyRange:${P.story}@0..5` },
    boa: (a) => `paged.clearOverrides(${q(a.address)})`,
  },
  {
    op: "insertPolygon",
    args: {
      pageId: P.page,
      bounds: [100, 300, 180, 380],
      sides: 5,
      starInset: 40,
    },
    boa: (a) => `paged.insertPolygon(${q(a.pageId)}, ${q(a.bounds)}, 5, 40)`,
  },
  {
    op: "editAnchors",
    args: {
      item: E("polygon", P.quad),
      anchors: [0, 2],
      edit: { move: [6, -4] },
    },
    boa: (a) =>
      `paged.editAnchors(${q(A("polygon", P.quad))}, [0, 2], ${q(a.edit)})`,
  },
  {
    op: "arrangeArtboards",
    args: { columns: 1, spacing: 24 },
    boa: () => `paged.arrangeArtboards(1, 24)`,
  },
  {
    op: "resizeArtboard",
    args: { page: P.page2, rect: [700, -10, 500, 600] },
    boa: (a) => `paged.resizeArtboard(${q(a.page)}, ${q(a.rect)})`,
  },
  {
    op: "setTemplateField",
    role: "author",
    args: {
      item: E("textFrame", P.textFrame),
      policy: { field: { name: "greeting", kind: "text", label: "Greeting" } },
    },
    boa: (a) =>
      `paged.setTemplateField(${q(A("textFrame", P.textFrame))}, ${q(a.policy)})`,
  },
  {
    op: "makeAlternates",
    role: "author",
    args: {
      items: [E("rectangle", P.frame), E("rectangle", P.overlap)],
      field: "cover",
    },
    boa: (a) =>
      `paged.makeAlternates([${q(A("rectangle", P.frame))}, ${q(A("rectangle", P.overlap))}], ${q(a.field)})`,
  },
  {
    op: "cutPathAt",
    args: {
      item: E("polygon", P.quad),
      point: [350, 301],
      page: P.page,
      tolerance: 2,
    },
    boa: (a) =>
      `paged.cutPathAt(${q(A("polygon", P.quad))}, [350, 301], { page: ${q(a.page)}, tolerance: 2 })`,
  },
  {
    op: "insertBarcode",
    role: "author",
    args: {
      pageId: P.page,
      symbology: "ean13",
      data: "4006381333931",
      center: [300, 600],
    },
    boa: (a) =>
      `paged.insertBarcode(${q(a.pageId)}, "ean13", ${q(a.data)}, { center: [300, 600] })`,
  },
  {
    op: "redefineStyle",
    setup: [
      {
        op: "createParagraphStyle",
        args: { selfId: "ParagraphStyle/lead", name: "Lead" },
      },
    ],
    args: {
      text: `storyRange:${P.story}@0..5`,
      style: "style:paragraph/ParagraphStyle/lead",
    },
    boa: (a) => `paged.redefineStyle(${q(a.text)}, ${q(a.style)})`,
  },
  {
    op: "createParagraphStyleFrom",
    role: "author",
    args: {
      text: `storyRange:${P.story}@0..5`,
      name: "Taken",
      apply: true,
    },
    boa: (a) =>
      `paged.createParagraphStyleFrom(${q(a.text)}, ${q(a.name)}, { apply: true })`,
  },
  {
    op: "formatText",
    args: {
      storyId: P.story,
      start: 1,
      end: 1,
      writes: [
        { path: "characterFontSize", value: { type: "length", value: 17 } },
      ],
    },
    boa: (a) =>
      `paged.formatText(${q(a.storyId)}, 1, 1, [{ path: "characterFontSize", value: 17 }])`,
  },
  // ----------------------------------------------------------- groups
  {
    op: "createGroup",
    args: { memberIds: [E("rectangle", P.frame), E("polygon", P.open)] },
    boa: () =>
      `paged.createGroup([${q(A("rectangle", P.frame))}, ${q(A("polygon", P.open))}])`,
    command: {
      id: "paged.object.group",
      select: [E("rectangle", P.frame), E("polygon", P.open)],
    },
  },
  {
    op: "dissolveGroup",
    args: { groupId: P.group },
    boa: (a) => `paged.dissolveGroup(${q(a.groupId)})`,
    command: { id: "paged.object.ungroup", select: [E("group", P.group)] },
  },
  {
    op: "setGroupTransform",
    args: { groupId: P.group, transform: [1, 0, 0, 1, 15, 5] },
  },
  {
    op: "pasteInto",
    args: {
      containerId: E("rectangle", P.overlap),
      childId: E("rectangle", P.frame),
    },
    boa: () =>
      `paged.pasteInto(${q(A("rectangle", P.overlap))}, ${q(A("rectangle", P.frame))})`,
  },
  {
    op: "releaseFrom",
    setup: [
      {
        op: "pasteInto",
        args: {
          containerId: E("rectangle", P.overlap),
          childId: E("rectangle", P.frame),
        },
      },
    ],
    args: { childId: E("rectangle", P.frame) },
    boa: () => `paged.releaseFrom(${q(A("rectangle", P.frame))})`,
  },
  {
    op: "applyOpacityMask",
    args: {
      targetId: E("rectangle", P.frame),
      maskId: E("rectangle", P.overlap),
    },
    boa: () =>
      `paged.applyOpacityMask(${q(A("rectangle", P.frame))}, ${q(A("rectangle", P.overlap))})`,
  },
  {
    op: "releaseOpacityMask",
    setup: [
      {
        op: "applyOpacityMask",
        args: {
          targetId: E("rectangle", P.frame),
          maskId: E("rectangle", P.overlap),
        },
      },
    ],
    args: { targetId: E("rectangle", P.frame) },
    boa: () => `paged.releaseOpacityMask(${q(A("rectangle", P.frame))})`,
  },
  {
    op: "attachTextToPath",
    args: { elementId: E("polygon", P.open), storyId: P.looseStory },
    boa: (a) =>
      `paged.attachTextToPath(${q(A("polygon", P.open))}, ${q(a.storyId)})`,
  },
  {
    op: "detachTextFromPath",
    setup: [
      {
        op: "attachTextToPath",
        args: { elementId: E("polygon", P.open), storyId: P.looseStory },
      },
    ],
    args: { elementId: E("polygon", P.open) },
    boa: () => `paged.detachTextFromPath(${q(A("polygon", P.open))})`,
  },
  // ------------------------------------------------------------ paths
  {
    op: "pathPointInsert",
    args: {
      elementId: E("polygon", P.open),
      index: 1,
      anchor: { anchor: [108, 650], left: [108, 650], right: [108, 650] },
    },
    boa: (a) =>
      `paged.pathPointInsert(${q(A("polygon", P.open))}, ${a.index}, ${q(a.anchor)})`,
  },
  {
    op: "pathPointRemove",
    args: { elementId: E("polygon", P.quad), index: 1 },
    boa: (a) => `paged.pathPointRemove(${q(A("polygon", P.quad))}, ${a.index})`,
  },
  {
    op: "pathPointCurveType",
    args: { elementId: E("polygon", P.open), index: 1, smooth: true },
    boa: (a) =>
      `paged.pathPointCurveType(${q(A("polygon", P.open))}, ${a.index}, ${a.smooth})`,
  },
  {
    op: "pathPointSet",
    args: {
      elementId: E("polygon", P.open),
      index: 1,
      role: "anchor",
      position: [150, 700],
    },
    boa: (a) =>
      `paged.pathPointSet(${q(A("polygon", P.open))}, ${a.index}, ${q(a.role)}, ${q(a.position)})`,
  },
  {
    op: "pathOpenAt",
    args: { elementId: E("polygon", P.quad), index: 2 },
    boa: (a) => `paged.pathOpenAt(${q(A("polygon", P.quad))}, ${a.index})`,
  },
  {
    op: "closePath",
    args: { elementId: E("polygon", P.open) },
    boa: () => `paged.closePath(${q(A("polygon", P.open))})`,
  },
  {
    op: "joinPaths",
    setup: [
      {
        op: "insertPath",
        args: {
          pageId: P.page,
          anchors: [
            { anchor: [216, 620], left: [216, 620], right: [216, 620] },
            { anchor: [300, 600], left: [300, 600], right: [300, 600] },
          ],
          open: true,
        },
      },
    ],
    args: (pre) => ({
      elementId: E("polygon", P.open),
      otherId: E("polygon", mintedId(pre, "polygon")),
    }),
    boa: (a) =>
      `paged.joinPaths(${q(A("polygon", P.open))}, ${q(A("polygon", (a.otherId as { id: string }).id))})`,
  },
  {
    op: "outlineStroke",
    args: {
      elementId: E("graphicLine", P.line),
      width: 4,
      cap: "butt",
      join: "miter",
      miterLimit: 4,
    },
    boa: (a) =>
      `paged.outlineStroke(${q(A("graphicLine", P.line))}, ${a.width}, ${q(a.cap)}, ${q(a.join)}, ${a.miterLimit})`,
  },
  {
    op: "offsetPath",
    args: {
      elementId: E("polygon", P.quad),
      delta: 5,
      join: "miter",
      miterLimit: 4,
    },
    boa: (a) =>
      `paged.offsetPath(${q(A("polygon", P.quad))}, ${a.delta}, ${q(a.join)}, ${a.miterLimit})`,
  },
  {
    op: "simplifyPath",
    args: { elementId: E("polygon", P.open), tolerance: 1 },
    boa: (a) =>
      `paged.simplifyPath(${q(A("polygon", P.open))}, ${a.tolerance})`,
  },
  {
    op: "pathfinderBoolean",
    args: {
      kept: E("rectangle", P.frame),
      others: [E("rectangle", P.overlap)],
      kind: "union",
    },
    boa: (a) =>
      `paged.pathfinderBoolean(${q(A("rectangle", P.frame))}, [${q(A("rectangle", P.overlap))}], ${q(a.kind)})`,
  },
  ...(
    [
      "pathfinderDivide",
      "pathfinderTrim",
      "pathfinderMerge",
      "pathfinderCrop",
      "pathfinderOutline",
      "pathfinderMinusBack",
    ] as const
  ).map((op): ParityCase => ({
    op,
    args: {
      elementIds: [E("rectangle", P.frame), E("rectangle", P.overlap)],
    },
    boa: () =>
      `paged.${op}([${q(A("rectangle", P.frame))}, ${q(A("rectangle", P.overlap))}])`,
  })),
  // ------------------------------------------------------------ pages
  {
    op: "insertPage",
    args: { afterPageId: P.page, masterId: null },
    boa: (a) => `paged.insertPage(${q(a.afterPageId)})`,
  },
  // Direct Layout 15.01: Add page inserts after the named page (here the
  // page in view) with that page's master. The script's insertPage takes
  // no master, so this case has no Boa call.
  {
    op: "insertPage",
    variant: "command",
    args: (pre) => ({
      afterPageId: P.page,
      masterId: pageMaster(pre, P.page),
    }),
    command: { id: "paged.insert.newPage", select: [] },
  },
  {
    op: "deletePage",
    variant: "current",
    args: { pageId: P.page },
    boa: (a) => `paged.deletePage(${q(a.pageId)})`,
    command: { id: "paged.insert.deletePage", select: [] },
  },
  {
    op: "deletePage",
    args: { pageId: P.page2 },
    boa: (a) => `paged.deletePage(${q(a.pageId)})`,
  },
  // Engine ADR 1312 — the pages laid out again as facing spreads; the
  // command without a payload turns them on (the fixture is single-sided).
  {
    op: "setFacingPages",
    args: { facing: true },
    boa: (a) => `paged.setFacingPages(${String(a.facing)})`,
    command: { id: "paged.insert.facingPages", select: [] },
  },
  {
    op: "duplicatePage",
    args: { page: P.page2 },
    boa: (a) => `paged.duplicatePage(${q(a.page)})`,
  },
  {
    // Engine ADR 1397 — a whole spread copied after itself.
    op: "duplicateSpread",
    args: { spread: P.spread },
    boa: (a) => `paged.duplicateSpread(${q(a.spread)})`,
  },
  {
    op: "resizePage",
    args: { pageId: P.page2, bounds: [0, 0, 600, 400] },
    boa: (a) => `paged.resizePage(${q(a.pageId)}, ${q(a.bounds)})`,
  },
  {
    op: "movePage",
    args: { page: P.page2, after: null },
    boa: (a) => `paged.movePage(${q(a.page)})`,
  },
  {
    // Engine ADR 1011 — a page (an artboard) placed on the canvas.
    op: "placePage",
    args: { page: P.page2, originPt: [900, 40] },
    boa: (a) => `paged.placePage(${q(a.page)}, ${q(a.originPt)})`,
  },
  {
    op: "applyMasterToPage",
    args: { page: P.page2, master: null },
    boa: (a) => `paged.applyMasterToPage(${q(a.page)})`,
  },
  {
    op: "createMaster",
    args: { master: "uB", name: "B", widthPt: 612, heightPt: 792 },
    boa: (a) =>
      `paged.createMaster(${q(a.master)}, { name: ${q(a.name)}, widthPt: ${a.widthPt}, heightPt: ${a.heightPt} })`,
  },
  {
    op: "renameMaster",
    args: { master: P.master, name: "Body" },
    boa: (a) => `paged.renameMaster(${q(a.master)}, ${q(a.name)})`,
  },
  {
    op: "deleteMaster",
    setup: [
      {
        op: "createMaster",
        args: { master: "uB", name: "B", widthPt: 612, heightPt: 792 },
      },
    ],
    args: { master: "uB" },
    boa: (a) => `paged.deleteMaster(${q(a.master)})`,
  },
  {
    op: "insertSection",
    args: { atPage: P.page2, prefix: "B-", startAt: 5 },
    boa: (a) =>
      `paged.insertSection(${q(a.atPage)}, { prefix: ${q(a.prefix)}, start: ${a.startAt} })`,
  },
  {
    op: "editSection",
    setup: [{ op: "insertSection", args: { atPage: P.page2, prefix: "B-" } }],
    args: (pre) => ({ sectionId: itemId(pre, "sections"), startAt: 9 }),
    boa: (a) => `paged.editSection(${q(a.sectionId)}, { start: ${a.startAt} })`,
  },
  {
    op: "deleteSection",
    setup: [{ op: "insertSection", args: { atPage: P.page2, prefix: "B-" } }],
    args: (pre) => ({ sectionId: itemId(pre, "sections") }),
    boa: (a) => `paged.deleteSection(${q(a.sectionId)})`,
  },
  // ----------------------------------------------------------- guides
  {
    op: "insertGuide",
    args: { spreadId: P.spread, orientation: "vertical", position: 100 },
    boa: (a) =>
      `paged.insertGuide(${q(a.spreadId)}, ${q(a.orientation)}, ${a.position})`,
  },
  {
    op: "moveGuide",
    setup: [
      {
        op: "insertGuide",
        args: { spreadId: P.spread, orientation: "vertical", position: 100 },
      },
    ],
    args: (pre) => ({ guideId: addressId(pre, "guide"), position: 140 }),
    boa: (a) => `paged.moveGuide(${q(a.guideId)}, ${a.position})`,
  },
  {
    op: "moveGuide",
    variant: "page",
    setup: [
      {
        op: "insertGuide",
        args: { spreadId: P.spread, orientation: "vertical", position: 100 },
      },
    ],
    args: (pre) => ({
      guideId: addressId(pre, "guide"),
      position: 140,
      page: P.page2,
    }),
    boa: (a) => `paged.moveGuide(${q(a.guideId)}, ${a.position}, ${q(a.page)})`,
  },
  {
    // Engine ADR 1398 — a guide's lock.
    op: "setGuideLocked",
    setup: [
      {
        op: "insertGuide",
        args: { spreadId: P.spread, orientation: "vertical", position: 90 },
      },
    ],
    args: (pre) => ({ guideId: addressId(pre, "guide"), locked: true }),
    boa: (a) => `paged.setGuideLocked(${q(a.guideId)}, ${a.locked})`,
  },
  {
    op: "deleteGuide",
    setup: [
      {
        op: "insertGuide",
        args: { spreadId: P.spread, orientation: "vertical", position: 100 },
      },
    ],
    args: (pre) => ({ guideId: addressId(pre, "guide") }),
    boa: (a) => `paged.deleteGuide(${q(a.guideId)})`,
  },
  // ----------------------------------------------------------- layers
  {
    op: "layerInsert",
    args: { position: 0, name: "Parity layer" },
    boa: (a) => `paged.layerInsert(${a.position}, ${q(a.name)})`,
  },
  {
    op: "layerRemove",
    setup: [
      LAYER_SETUP,
      { op: "layerInsert", args: { position: 1, name: "Second" } },
    ],
    args: (pre) => ({ layerId: layerId(pre) }),
    boa: (a) => `paged.layerRemove(${q(a.layerId)})`,
  },
  {
    op: "layerMove",
    setup: [
      LAYER_SETUP,
      { op: "layerInsert", args: { position: 1, name: "Second" } },
    ],
    args: (pre) => ({ layerId: layerId(pre), newIndex: 1 }),
    boa: (a) => `paged.layerMove(${q(a.layerId)}, ${a.newIndex})`,
  },
  {
    op: "layerSetVisible",
    setup: [LAYER_SETUP],
    args: (pre) => ({ layerId: layerId(pre), visible: false }),
    boa: (a) => `paged.layerSetVisible(${q(a.layerId)}, ${a.visible})`,
  },
  {
    op: "layerSetLocked",
    setup: [LAYER_SETUP],
    args: (pre) => ({ layerId: layerId(pre), locked: true }),
    boa: (a) => `paged.layerSetLocked(${q(a.layerId)}, ${a.locked})`,
  },
  {
    op: "layerSetPrintable",
    setup: [LAYER_SETUP],
    args: (pre) => ({ layerId: layerId(pre), printable: false }),
    boa: (a) => `paged.layerSetPrintable(${q(a.layerId)}, ${a.printable})`,
  },
  {
    op: "layerSetName",
    setup: [LAYER_SETUP],
    args: (pre) => ({ layerId: layerId(pre), name: "Renamed layer" }),
    boa: (a) => `paged.layerSetName(${q(a.layerId)}, ${q(a.name)})`,
  },
  // ---------------------------------------------------------- colours
  {
    op: "createSwatch",
    args: { spec: SWATCH },
    boa: (a) => `paged.createSwatch(${q(a.spec)})`,
  },
  {
    op: "editSwatch",
    setup: [{ op: "createSwatch", args: { spec: SWATCH } }],
    args: {
      swatchId: SWATCH.selfId,
      spec: { ...SWATCH, name: "Parity edited", value: [0, 50, 100, 0] },
    },
    boa: (a) => `paged.editSwatch(${q(a.swatchId)}, ${q(a.spec)})`,
  },
  {
    op: "deleteSwatch",
    setup: [{ op: "createSwatch", args: { spec: SWATCH } }],
    args: { swatchId: SWATCH.selfId },
    boa: (a) => `paged.deleteSwatch(${q(a.swatchId)})`,
  },
  {
    op: "createGradient",
    args: { spec: GRADIENT },
    boa: (a) => `paged.createGradient(${q(a.spec)})`,
  },
  {
    op: "editGradient",
    setup: [{ op: "createGradient", args: { spec: GRADIENT } }],
    args: {
      gradientId: GRADIENT.selfId,
      spec: { ...GRADIENT, kind: "Radial", name: "Parity radial" },
    },
    boa: (a) => `paged.editGradient(${q(a.gradientId)}, ${q(a.spec)})`,
  },
  {
    op: "deleteGradient",
    setup: [{ op: "createGradient", args: { spec: GRADIENT } }],
    args: { gradientId: GRADIENT.selfId },
    boa: (a) => `paged.deleteGradient(${q(a.gradientId)})`,
  },
  {
    op: "createColorGroup",
    args: {
      spec: {
        selfId: "ColorGroup/Parity",
        name: "Inks",
        members: ["Color/Gray"],
      },
    },
    boa: (a) => `paged.createColorGroup(${q(a.spec)})`,
  },
  {
    op: "editColorGroup",
    setup: [
      {
        op: "createColorGroup",
        args: {
          spec: {
            selfId: "ColorGroup/Parity",
            name: "Inks",
            members: ["Color/Gray"],
          },
        },
      },
    ],
    args: {
      groupId: "ColorGroup/Parity",
      spec: { name: "Spot inks", members: ["Color/Gray", "Color/Black"] },
    },
    boa: (a) => `paged.editColorGroup(${q(a.groupId)}, ${q(a.spec)})`,
  },
  {
    op: "deleteColorGroup",
    setup: [
      {
        op: "createColorGroup",
        args: {
          spec: {
            selfId: "ColorGroup/Parity",
            name: "Inks",
            members: ["Color/Gray"],
          },
        },
      },
    ],
    args: { groupId: "ColorGroup/Parity" },
    boa: (a) => `paged.deleteColorGroup(${q(a.groupId)})`,
  },
  {
    op: "setInkSetting",
    setup: [
      {
        op: "createSwatch",
        args: {
          spec: {
            selfId: "Color/Spot",
            name: "Spot",
            space: "CMYK",
            value: [100, 0, 0, 0],
            model: "Spot",
          },
        },
      },
    ],
    args: { spotId: "Color/Spot", convertToProcess: true },
    boa: (a) =>
      `paged.setInkSetting(${q(a.spotId)}, { convertToProcess: ${a.convertToProcess} })`,
  },
  {
    op: "setUseStandardLabForSpots",
    args: { enabled: true },
    boa: (a) => `paged.setUseStandardLabForSpots(${a.enabled})`,
  },
  {
    op: "setDocumentDefaults",
    args: { fillColor: "Color/Gray", strokeColor: null, strokeWeight: 2 },
    boa: (a) =>
      `paged.setDocumentDefaults({ fill: ${q(a.fillColor)}, weight: ${a.strokeWeight} })`,
  },
  {
    op: "setColorSettings",
    args: {
      cmykProfileName: null,
      rgbPolicy: null,
      intent: "Perceptual",
      bpc: false,
      // Engine ADR 1398 — "" is the working space's own.
      outputIntentProfileName: "",
    },
    boa: (a) =>
      `paged.setColorSettings({ intent: ${q(a.intent)}, bpc: ${a.bpc}, outputIntentProfileName: ${q(a.outputIntentProfileName)} })`,
  },
  {
    op: "setProofSetup",
    args: { profileName: null, simulatePaperWhite: true, intent: null },
    boa: (a) =>
      `paged.setProofSetup({ simulatePaperWhite: ${a.simulatePaperWhite} })`,
  },
  {
    // Engine ADR 1397 — the session's view of hidden text.
    op: "setHiddenTextView",
    args: { show: true },
    boa: (a) => `paged.setHiddenTextView(${String(a.show)})`,
  },
  // ----------------------------------------------------------- styles
  ...(["Paragraph", "Character", "Object", "Cell", "Table"] as const).flatMap(
    (family): ParityCase[] => {
      const selfId = `${family}Style/Parity`;
      const create: Mut = {
        op: `create${family}Style`,
        args: { selfId, name: "Parity" },
      };
      return [
        {
          op: `create${family}Style`,
          args: { selfId, name: "Parity" },
          boa: (a) =>
            `paged.create${family}Style({ id: ${q(a.selfId)}, name: ${q(a.name)} })`,
        },
        {
          op: `rename${family}Style`,
          setup: [create],
          args: { styleId: selfId, name: "Parity renamed" },
          boa: (a) =>
            `paged.rename${family}Style(${q(a.styleId)}, ${q(a.name)})`,
        },
        {
          op: `delete${family}Style`,
          setup: [create],
          args: { styleId: selfId },
          boa: (a) => `paged.delete${family}Style(${q(a.styleId)})`,
        },
      ];
    },
  ),
  {
    op: "setStyleProperty",
    setup: [
      {
        op: "createParagraphStyle",
        args: { selfId: "ParagraphStyle/Body", name: "Body" },
      },
    ],
    args: {
      collection: "paragraph",
      styleId: "ParagraphStyle/Body",
      path: "paragraphLeftIndent",
      value: { type: "length", value: 12 },
    },
    boa: (a) =>
      `paged.setStyleProperty(${q(a.collection)}, ${q(a.styleId)}, ${q(a.path)}, 12)`,
  },
  {
    op: "createNumberingList",
    args: { spec: { selfId: "NumberingList/Steps", name: "Steps" } },
    boa: (a) => `paged.createNumberingList(${q(a.spec)})`,
  },
  {
    op: "editNumberingList",
    setup: [
      {
        op: "createNumberingList",
        args: { spec: { selfId: "NumberingList/Steps", name: "Steps" } },
      },
    ],
    args: {
      listId: "NumberingList/Steps",
      spec: { name: "Steps", continueAcrossStories: true },
    },
    boa: (a) => `paged.editNumberingList(${q(a.listId)}, ${q(a.spec)})`,
  },
  {
    op: "deleteNumberingList",
    setup: [
      {
        op: "createNumberingList",
        args: { spec: { selfId: "NumberingList/Steps", name: "Steps" } },
      },
    ],
    args: { listId: "NumberingList/Steps" },
    boa: (a) => `paged.deleteNumberingList(${q(a.listId)})`,
  },
  // ----------------------------------------------------------- tables
  {
    op: "insertTable",
    args: { storyId: P.story, rows: 3, cols: 2 },
    boa: (a) =>
      `paged.insertTable(${q(a.storyId)}, { rows: ${a.rows}, cols: ${a.cols} })`,
  },
  ...(
    [
      [
        "deleteTable",
        {},
        (a: Args) => `paged.deleteTable(${q(a.storyId)}, ${q(a.tableId)})`,
      ],
      [
        "insertTableRow",
        { at: 1 },
        (a: Args) =>
          `paged.insertTableRow(${q(a.storyId)}, ${q(a.tableId)}, ${a.at})`,
      ],
      [
        "deleteTableRow",
        { at: 1 },
        (a: Args) =>
          `paged.deleteTableRow(${q(a.storyId)}, ${q(a.tableId)}, ${a.at})`,
      ],
      [
        "insertTableColumn",
        { at: 1 },
        (a: Args) =>
          `paged.insertTableColumn(${q(a.storyId)}, ${q(a.tableId)}, ${a.at})`,
      ],
      [
        "deleteTableColumn",
        { at: 1 },
        (a: Args) =>
          `paged.deleteTableColumn(${q(a.storyId)}, ${q(a.tableId)}, ${a.at})`,
      ],
      [
        "insertHeaderRow",
        {},
        (a: Args) => `paged.insertHeaderRow(${q(a.storyId)}, ${q(a.tableId)})`,
      ],
      [
        "insertFooterRow",
        {},
        (a: Args) => `paged.insertFooterRow(${q(a.storyId)}, ${q(a.tableId)})`,
      ],
      [
        "setRowHeight",
        { row: 0, height: 30 },
        (a: Args) =>
          `paged.setRowHeight(${q(a.storyId)}, ${q(a.tableId)}, ${a.row}, ${a.height})`,
      ],
      [
        "setColumnWidth",
        { col: 0, width: 90 },
        (a: Args) =>
          `paged.setColumnWidth(${q(a.storyId)}, ${q(a.tableId)}, ${a.col}, ${a.width})`,
      ],
      [
        "setCellSpan",
        { row: 0, col: 0, rowSpan: 1, columnSpan: 2 },
        (a: Args) =>
          `paged.setCellSpan(${q(a.storyId)}, ${q(a.tableId)}, ${a.row}, ${a.col}, ${a.rowSpan}, ${a.columnSpan})`,
      ],
    ] as const
  ).map(([op, extra, boa]): ParityCase => ({
    op,
    setup: [TABLE_SETUP],
    args: (pre) => tableArgs(pre, extra as Args),
    boa: boa as (a: Args) => string,
  })),
  {
    op: "removeHeaderRow",
    setup: [
      {
        op: "insertTable",
        args: { storyId: P.story, rows: 3, cols: 2, headerRows: 1 },
      },
    ],
    args: (pre) => tableArgs(pre),
    boa: (a) => `paged.removeHeaderRow(${q(a.storyId)}, ${q(a.tableId)})`,
  },
  {
    op: "removeFooterRow",
    setup: [
      {
        op: "insertTable",
        args: { storyId: P.story, rows: 3, cols: 2, footerRows: 1 },
      },
    ],
    args: (pre) => tableArgs(pre),
    boa: (a) => `paged.removeFooterRow(${q(a.storyId)}, ${q(a.tableId)})`,
  },
  // ------------------------------------------------- properties, labels
  {
    op: "set",
    args: {
      address: A("rectangle", P.frame),
      path: "frameBounds",
      value: { type: "bounds", value: [80, 80, 160, 240] },
    },
    boa: (a) => `paged.set(${q(a.address)}, ${q(a.path)}, [80, 80, 160, 240])`,
  },
  {
    // Engine ADR 1398 — an effect field on the stroke alone.
    op: "setTargetEffectProperty",
    args: {
      elementId: E("rectangle", P.frame),
      target: "stroke",
      path: "frameDropShadow",
      value: { type: "bool", value: true },
    },
    boaName: "setTargetEffect",
    boa: (a) =>
      `paged.setTargetEffect(${q(A("rectangle", P.frame))}, ${q(a.target)}, ${q(a.path)}, true)`,
  },
  {
    // Engine ADR 1398 — a frame onto a page of another spread.
    op: "moveFrameToPage",
    args: {
      frameId: P.apart,
      pageId: P.page2,
      transform: [1, 0, 0, 1, 24, 36],
    },
    boa: (a) =>
      `paged.moveFrameToPage(${q(a.frameId)}, ${q(a.pageId)}, ${q(a.transform)})`,
  },
  {
    // Engine ADR 1394 — Replace Font, the face asked for everywhere.
    op: "replaceFont",
    setup: [MISSING_FONT],
    args: { family: "Nowhere Grotesk", withFamily: "Inter" },
    boa: (a) =>
      `paged.replaceFont({ family: ${q(a.family)}, withFamily: ${q(a.withFamily)} })`,
  },
  {
    // Engine ADR 1394 — a style's export tag.
    op: "setStyleExportTag",
    setup: [
      {
        op: "createCharacterStyle",
        args: { selfId: "CharacterStyle/Parity", name: "Parity" },
      },
    ],
    args: {
      styleId: "CharacterStyle/Parity",
      exportType: "EPUB",
      tag: "em",
      class: "stress",
    },
    boa: (a) =>
      `paged.setStyleExportTag(${q(a.styleId)}, ${q(a.exportType)}, { tag: ${q(a.tag)}, class: ${q(a.class)} })`,
  },
  {
    // Engine ADR 1399 — an approved remedy put in force on a field's
    // further target: the second text frame, named, takes the field's
    // value, and the author approved two lines.
    op: "applyFieldRemedy",
    role: "author",
    setup: [
      {
        op: "setElementProperty",
        args: {
          elementId: E("textFrame", P.textFrame2),
          path: "itemName",
          value: { type: "text", value: "Parity back" },
        },
      },
      {
        op: "setPluginMetadata",
        args: {
          elementId: E("textFrame", P.textFrame),
          key: "x-paged:template",
          value: JSON.stringify({
            v: 1,
            data: {
              field: {
                name: "parityName",
                kind: "text",
                constraints: {
                  maxLines: 1,
                  remedies: [{ kind: "lines", lines: 2 }],
                },
                targets: [{ item: "Parity back", place: "Back" }],
              },
            },
          }),
        },
      },
    ],
    args: {
      field: "parityName",
      frameId: P.textFrame2,
      remedy: { kind: "lines", lines: 2 },
    },
    boa: (a) =>
      `paged.applyFieldRemedy(${q(a.field)}, ${q(a.frameId)}, ${q(a.remedy)})`,
  },
  {
    // Engine ADR 1394 — an existing frame anchored in a story.
    op: "anchorFrame",
    args: {
      frameId: A("rectangle", P.apart),
      storyId: P.story,
      offset: 5,
      position: "custom",
      xOffset: 12,
    },
    boa: (a) =>
      `paged.anchorFrame(${q(a.frameId)}, ${q(a.storyId)}, ${a.offset}, { position: ${q(a.position)}, xOffset: ${a.xOffset} })`,
  },
  {
    // Engine ADR 1500 — an anchored frame released onto its spread.
    op: "releaseAnchoredFrame",
    setup: [
      {
        op: "anchorFrame",
        args: {
          frameId: A("rectangle", P.apart),
          storyId: P.story,
          offset: 5,
          position: "custom",
          xOffset: 12,
        },
      },
    ],
    args: { frameId: A("rectangle", P.apart) },
    fonts: true,
    boa: (a) => `paged.releaseAnchoredFrame(${q(a.frameId)})`,
  },
  {
    // Engine ADR 1389 — the object's own value off, its styles' back.
    op: "clearProperty",
    setup: [
      {
        op: "set",
        args: {
          address: A("rectangle", P.frame),
          path: "frameFillColor",
          value: { type: "colorRef", value: "Color/Black" },
        },
      },
    ],
    args: { address: A("rectangle", P.frame), path: "frameFillColor" },
    boa: (a) => `paged.clearProperty(${q(a.address)}, ${q(a.path)})`,
  },
  {
    // Engine ADR 1389 — the text new frames start in, in the document.
    op: "setTextDefaults",
    args: {
      paragraphStyle: "ParagraphStyle/$ID/NormalParagraphStyle",
      pointSize: 11,
    },
    boa: (a) => `paged.setTextDefaults(${q(a)})`,
  },
  {
    op: "setElementProperty",
    args: {
      elementId: E("rectangle", P.frame),
      path: "frameBounds",
      value: { type: "bounds", value: [80, 80, 160, 240] },
    },
  },
  {
    op: "setPluginMetadata",
    args: {
      elementId: E("rectangle", P.frame),
      key: "x-paged:test.parity",
      value: LABEL,
    },
    boa: (a) =>
      `paged.setPluginMetadata(${q(A("rectangle", P.frame))}, ${q(a.key)}, ${q(a.value)})`,
  },
  {
    op: "setPageMetadata",
    args: { page: P.page, key: "x-paged:test.parity", value: LABEL },
    boa: (a) =>
      `paged.setPageMetadata(${q(a.page)}, ${q(a.key)}, ${q(a.value)})`,
  },
  {
    op: "setDocumentMetadata",
    args: { key: "x-paged:test.parity", value: LABEL },
    boa: (a) => `paged.setDocumentMetadata(${q(a.key)}, ${q(a.value)})`,
  },
  {
    op: "onMaster",
    args: {
      master: P.master,
      mutation: {
        op: "resizeFrame",
        args: { frameId: P.masterItem, bounds: [730, 72, 770, 560] },
      },
    },
    boa: (a) => `paged.onMaster(${q(a.master)}, ${q(a.mutation)})`,
  },
  {
    op: "batch",
    args: {
      ops: [
        { op: "deleteFrame", args: { frameId: P.frame } },
        { op: "deleteFrame", args: { frameId: P.apart } },
      ],
    },
    boa: (a) => `paged.batch(${q((a as { ops: unknown }).ops)})`,
  },
];

/** `op` or `op/variant`: the case's name in tests and the matrix. */
export const caseName = (c: ParityCase) =>
  c.variant ? `${c.op}/${c.variant}` : c.op;
